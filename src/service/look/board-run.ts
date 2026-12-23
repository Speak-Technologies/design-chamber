// One `dc look` of a whiteboard (documentation/specs/phase-4-whiteboard-technical.md AD-26, playbook C.3, PB-4a): the
// targets of board-plan.ts resolved against the board's own boxes, each part drawn from the adapter's trusted render
// (our own HTML around the board's SVG, served under `TRUSTED_DOCUMENT_CSP` unchanged, no script) in the check's
// offline browser, and saved as PNGs under `<dir>/.chamber/look/<runId>/`. It never writes check.json.
//
// Board text never reaches a path, a script or a selector: file names come from `createNamer` over ids that passed
// `BOARD_ID_PATTERN`, the page runs no script of the board's, and the only call into the page is a constant.

import type { LookPart } from '../../shared/artifact-types.ts';
import { pageLabel } from '../../shared/board/check-rules.ts';
import { CHECK_ARTBOARD_TIMEOUT_MS, LOOK_PICTURES_MAX, LOOK_RUN_BUDGET_MS, LOOK_TARGETS_MAX } from '../../shared/limits.ts';
import type { ArtifactAdapter } from '../artifacts/registry.ts';
import type { PlannedArtboard } from '../check/render.ts';
import { openCheckRun } from '../check/engine.ts';
import { ensureLookDir, removeLookRunDir, type CheckOwner } from '../check/output.ts';
import { FONTS_READY } from '../whiteboard/check.ts';
import { boardLookPart, planBoardLook, type BoardLookIndex } from './board-plan.ts';
import { finishRun, LookInterrupted, LookRefused, openSpace, runLoop, seenLines, type LookCommon, type LookResult, type Step } from './run.ts';
import {
  LOOK_BOARD_NO_BOARD_PAGE,
  LOOK_BOARD_OPTIONS,
  LOOK_TOO_MANY_TARGETS,
  lookBoardCapSentence,
  lookBoardNeedsBoardTarget,
  lookNoBrowserSentence,
  lookUnshippedSentence,
  type BoardWhat,
  type DesignWhat,
  type LookOptions,
  type OpenHint,
  boardWhatShort,
} from './targets.ts';

/** The look can't read board.json right now (the agent may be writing it). */
export const LOOK_BOARD_MID_WRITE = "board.json can't be read right now (it may be mid-write, or it has a problem). Run dc check to see which, then try again.";

export type BoardLookInput = LookCommon & {
  /** An existing, contained whiteboard folder. */
  dir: string;
  slug: string;
  /** The item's title (from artifact.json), for the first line of the answer. */
  title: string;
  adapter: Pick<ArtifactAdapter, 'renderTrusted' | 'lookIndex'>;
  targets: readonly DesignWhat[];
  options: LookOptions;
  open: OpenHint | null;
};

/** The whiteboard targets a call asked for, or the sentence that refuses it. No target means the first board page. */
export const boardTargetsOf = (input: { slug: string; targets: readonly DesignWhat[]; options: LookOptions; open: OpenHint | null; index: BoardLookIndex }): { ok: true; what: BoardWhat[] } | { ok: false; message: string } => {
  const { options, index } = input;
  if (options.size !== null || options.width !== null || options.from !== null || options.element !== null || options.frames !== null) return { ok: false, message: LOOK_BOARD_OPTIONS };
  if (input.targets.length > LOOK_TARGETS_MAX) return { ok: false, message: LOOK_TOO_MANY_TARGETS };
  const first = index.pages[0];
  if (first === undefined) return { ok: false, message: LOOK_BOARD_NO_BOARD_PAGE };
  if (input.targets.length === 0) return { ok: true, what: [{ kind: 'page', id: first.id }] };
  const what: BoardWhat[] = [];
  for (const target of input.targets) {
    if (target.kind === 'board') what.push(target.what);
    else if (target.kind === 'open') {
      const open = input.open;
      if (open === null || open.slug !== input.slug) return { ok: false, message: `The user doesn't have ${input.slug} open now. Name what to look at instead.` };
      // The page the user has open, when view.json names one of this board's pages; else the first.
      const named = open.screen !== null ? index.pages.find((page) => page.id === open.screen) : undefined;
      what.push({ kind: 'page', id: (named ?? first).id });
    } else return { ok: false, message: lookBoardNeedsBoardTarget() };
  }
  return { ok: true, what };
};

export const runBoardLook = async (input: BoardLookInput): Promise<LookResult> => {
  const started = Date.now();
  const { dir, slug } = input;
  const { renderTrusted, lookIndex } = input.adapter;
  if (renderTrusted === undefined || lookIndex === undefined) throw new LookRefused(lookUnshippedSentence('whiteboard'));
  const signal = input.signal ?? new AbortController().signal;
  // board.json is read once, at the start: a file the agent is writing right now is "try again".
  const index = await lookIndex(dir, signal).catch(() => null);
  if (index === null) throw new LookRefused(LOOK_BOARD_MID_WRITE);
  const asked = boardTargetsOf({ slug, targets: input.targets, options: input.options, open: input.open, index });
  if (!asked.ok) throw new LookRefused(asked.message);
  const planned = planBoardLook(index, asked.what);
  if (!planned.ok) throw new LookRefused(planned.message);
  if (input.browserPath === null) throw new LookRefused(lookNoBrowserSentence(`dc check ${slug}`));

  const owner: CheckOwner = "This design's";
  const scheme = input.options.scheme === 'dark' ? 'dark' : 'light';
  const notes = new Set<string>();

  // The parts to draw, in the order asked, at most `LOOK_PICTURES_MAX` across the call. A target's own notes ("Showing 6
  // of N parts") are said only when at least one of its pictures is drawn; each target that lost a picture is named.
  const jobs: { part: LookPart; text: string; words: string; stem: string[]; pageIndex: number; tile: number | null; total: number; scale: number }[] = [];
  const dropped: string[] = [];
  for (const target of planned.targets) {
    let made = 0;
    let lost = false;
    for (const picture of target.pictures) {
      if (jobs.length >= LOOK_PICTURES_MAX) {
        lost = true;
        continue;
      }
      jobs.push({ part: boardLookPart(target, picture, jobs.length + 1, scheme), text: target.text, words: target.words, stem: target.stem, pageIndex: target.pageIndex, tile: picture.tile, total: target.total, scale: picture.scale });
      made += 1;
    }
    if (made > 0) for (const note of target.notes) notes.add(note);
    if (lost) dropped.push(boardWhatShort(target.what));
  }
  if (dropped.length > 0) notes.add(lookBoardCapSentence(dropped));

  await ensureLookDir(dir, owner);
  const work = await openCheckRun(dir, { now: input.now, platform: input.platform, ...(input.tmpdir !== undefined ? { tmpdir: input.tmpdir } : {}), withRunDir: false, owner });
  const space = await openSpace(dir, input.now(), owner).catch(async (error: unknown) => {
    await work.close();
    throw error;
  });
  try {
    const documents = new Map<string, string>();
    const steps: { art: PlannedArtboard; step: Step }[] = [];
    const notDrawn: string[] = [];
    for (const [at, job] of jobs.entries()) {
      try {
        const drawn = await renderTrusted(dir, signal, job.part);
        const width = Math.max(1, Math.min(Math.round(drawn.width), 4096));
        const height = Math.max(1, Math.min(Math.round(drawn.height), 16_384));
        const file = `part-${at + 1}`;
        documents.set(file, drawn.html);
        const label = `${pageLabel(job.pageIndex)}, ${job.words}`;
        steps.push({
          art: { file, screen: `look-${at + 1}`, viewport: { id: 'part', label, width, height }, ...(scheme === 'dark' ? { scheme: 'dark' as const } : {}) },
          step: {
            label,
            planned: 1,
            inspect: async (page) => {
              if (!space.budget.take()) return;
              // The embedded faces must be in before the picture is taken (the page runs no script of its own).
              await page.evaluate(FONTS_READY, { awaitPromise: true });
              const bytes = await page.capture({ x: 0, y: 0, width, height });
              const name = space.name([...job.stem, ...(scheme === 'dark' ? ['dark'] : []), ...(job.tile === null ? [] : [`t${job.tile}`])]);
              const percent = `${Math.round(job.scale * 100)}%`;
              await space.save(name, bytes, {
                target: job.text,
                viewport: null,
                from: null,
                to: null,
                frame: null,
                shows: `${label}${job.tile === null ? '' : `, part ${job.tile} of ${job.total}`}${scheme === 'dark' ? ', dark' : ''}, at ${percent}, ${width} by ${height} px`,
              });
            },
          },
        });
      } catch {
        if (signal.aborted) throw new LookInterrupted();
        notDrawn.push(`${job.text}${job.tile === null ? '' : ` part ${job.tile}`}`);
      }
    }
    if (notDrawn.length > 0) notes.add(`Couldn't draw ${notDrawn.slice(0, 5).join(', ')}${notDrawn.length > 5 ? ` and ${notDrawn.length - 5} more` : ''}.`);

    const loop = await runLoop(
      {
        ...input,
        dir,
        workDir: work.workDir,
        steps,
        // Design Chamber's own markup, never the board's: served as a trusted document (the check's CSP, unchanged).
        loadDocument: async (file) => {
          const html = documents.get(file);
          return html === undefined ? { ok: false, reason: 'missing' } : { ok: true, html, trusted: true };
        },
        artboardMs: input.budgets?.artboardMs ?? CHECK_ARTBOARD_TIMEOUT_MS,
        reserveMs: 0,
      },
      started,
    );
    const { seen, notes: drawNotes } = seenLines(loop.outcome.findings, loop.labelOf);
    for (const note of drawNotes) notes.add(note);
    const order = new Map(planned.targets.map((target, at) => [target.text, at] as const));
    space.pictures.sort((a, b) => (order.get(a.target) ?? 0) - (order.get(b.target) ?? 0));
    const endNotes = await finishRun({ dir, owner, space, outcome: loop.outcome, notPictured: loop.planned, runMs: input.budgets?.runMs ?? LOOK_RUN_BUDGET_MS, ...(input.signal ? { signal: input.signal } : {}), nowMs: input.now().getTime() });
    return { title: input.title, what: 'whiteboard', pictures: space.pictures, seen, notes: [...notes, ...endNotes], next: [], runDir: space.pictures.length > 0 ? space.runDir : null };
  } catch (error) {
    // Nothing half-done is kept: a run folder with no picture in it goes.
    // Through real folders only: `.chamber` may have been swapped for a link while the run was going.
    if (space.pictures.length === 0) await removeLookRunDir(dir, space.runId);
    throw error;
  } finally {
    await work.close();
  }
};
