// One `dc look` of a data page (documentation/specs/phase-4-agent-playbook.md C.3, PB-4b; data technical AD-D24): the
// dashboard, the whole story, one story step or one part, at 1,400 (default), 400 or 390 px and in light or dark,
// drawn by the data adapter's own trusted render (`check-adapter.ts`: the window's view plan as script-free HTML under
// `TRUSTED_DOCUMENT_CSP`), and saved as PNGs under `<dir>/.chamber/look/<runId>/`. It never writes check.json.
//
// What the page has (its story steps, its part ids) comes from the adapter's `lookParts`, read once at the start. The
// agent's text never reaches a path, a script or a selector: file names come from `createNamer` over fixed words,
// step numbers and ids that passed `DATA_ID_PATTERN`; the only calls into the page are constants.

import type { LookPart } from '../../shared/artifact-types.ts';
import { CHECK_ARTBOARD_TIMEOUT_MS, LOOK_PICTURES_MAX, LOOK_RUN_BUDGET_MS, LOOK_SIDE_MAX, LOOK_TARGETS_MAX } from '../../shared/limits.ts';
import type { ArtifactAdapter } from '../artifacts/registry.ts';
import type { PlannedArtboard } from '../check/render.ts';
import { openCheckRun } from '../check/engine.ts';
import { ensureLookDir, removeLookRunDir, type CheckOwner } from '../check/output.ts';
import { cutSections, DATA_LOOK_WIDTHS, DATA_MEASURE_EXPRESSION, dataLookPart, dataViewsRefusal, readMeasure, type DataLookWidth } from '../data/check-adapter.ts';
import { finishRun, LookInterrupted, LookRefused, openSpace, runLoop, seenLines, type LookCommon, type LookResult, type Step } from './run.ts';
import { dataWhatText, LOOK_DATA_OPTIONS, LOOK_DATA_WIDTH, LOOK_TOO_MANY_TARGETS, lookNoBrowserSentence, lookUnshippedSentence, nameList, type DataWhat, type DesignWhat, type LookOptions, type OpenHint } from './targets.ts';

/** The look can't read data.json right now (the agent may be writing it). */
export const LOOK_DATA_MID_WRITE = "data.json can't be read right now (it may be mid-write, or it has a problem). Run dc check to see which, then try again.";

/** What a data page has to look at, from the adapter's `lookParts`. */
export type DataLookIndex = { steps: number; parts: string[]; scheme: 'light' | 'dark' };

export type DataLookInput = LookCommon & {
  /** An existing, contained data page folder. */
  dir: string;
  slug: string;
  /** The item's title (from artifact.json), for the first line of the answer. */
  title: string;
  adapter: Pick<ArtifactAdapter, 'renderTrusted' | 'lookParts'>;
  targets: readonly DesignWhat[];
  options: LookOptions;
  open: OpenHint | null;
};

/** The page's steps, parts and scheme from the adapter's parts list. Pure. */
export const dataLookIndexOf = (parts: readonly LookPart[]): DataLookIndex => {
  let steps = 0;
  const ids: string[] = [];
  let scheme: 'light' | 'dark' = 'light';
  for (const part of parts) {
    if (part.view === 'dashboard' && part.scheme === 'dark') scheme = 'dark';
    if (part.view === 'step' && typeof part.step === 'number') steps = Math.max(steps, part.step);
    if (part.view === 'part' && typeof part.part === 'string') ids.push(part.part);
  }
  return { steps, parts: ids, scheme };
};

/**
 * The data targets a call asked for, or the sentence that refuses it. No target means the dashboard. `dashboard` and
 * `story` reach here as screen ids; a step past the page's story, a part it doesn't have and every design or board
 * target are refused with the data page's own sentence.
 */
export const dataTargetsOf = (input: { slug: string; targets: readonly DesignWhat[]; options: LookOptions; open: OpenHint | null; index: DataLookIndex }): { ok: true; what: DataWhat[]; width: DataLookWidth } | { ok: false; message: string } => {
  const { options, index } = input;
  if (options.size !== null || options.from !== null || options.element !== null || options.frames !== null) return { ok: false, message: LOOK_DATA_OPTIONS };
  const width = options.width ?? DATA_LOOK_WIDTHS[0];
  if (!(DATA_LOOK_WIDTHS as readonly number[]).includes(width)) return { ok: false, message: LOOK_DATA_WIDTH };
  if (input.targets.length > LOOK_TARGETS_MAX) return { ok: false, message: LOOK_TOO_MANY_TARGETS };
  if (input.targets.length === 0) return { ok: true, what: [{ kind: 'dashboard' }], width: width as DataLookWidth };
  const what: DataWhat[] = [];
  for (const target of input.targets) {
    let one: DataWhat | null = null;
    if (target.kind === 'data') one = target.what;
    else if (target.kind === 'screen' && (target.id === 'dashboard' || target.id === 'story')) one = { kind: target.id };
    else if (target.kind === 'page') one = { kind: 'dashboard' };
    else if (target.kind === 'open') {
      if (input.open === null || input.open.slug !== input.slug) return { ok: false, message: `The user doesn't have ${input.slug} open now. Name what to look at instead.` };
      // The window shows the dashboard; a story step it names (`step-<n>`) when it reports one.
      const step = input.open.screen === null ? null : /^step-([1-9][0-9]?)$/.exec(input.open.screen);
      one = step !== null && Number(step[1]) <= index.steps ? { kind: 'step', step: Number(step[1]) } : { kind: 'dashboard' };
    }
    if (one === null) return { ok: false, message: dataViewsRefusal(index.steps) };
    if ((one.kind === 'story' && index.steps === 0) || (one.kind === 'step' && one.step > index.steps)) return { ok: false, message: dataViewsRefusal(index.steps) };
    if (one.kind === 'part' && !index.parts.includes(one.id)) {
      const known = index.parts.slice(0, 8).map((id) => `part:${id}`);
      return { ok: false, message: known.length === 0 ? 'This data page has no parts yet, so there is no part to look at.' : `This data page has no part ${one.id}. Its parts: ${nameList(known)}${index.parts.length > 8 ? ' and more' : ''}.` };
    }
    what.push(one);
  }
  return { ok: true, what, width: width as DataLookWidth };
};

const widthWords = (width: DataLookWidth): string => (width === 1400 ? 'full width, 1,400 px' : width === 400 ? 'beside the chat, 400 px' : 'phone, 390 px');

export const runDataLook = async (input: DataLookInput): Promise<LookResult> => {
  const started = Date.now();
  const { dir, slug } = input;
  const { renderTrusted, lookParts } = input.adapter;
  if (renderTrusted === undefined || lookParts === undefined) throw new LookRefused(lookUnshippedSentence('data page'));
  const signal = input.signal ?? new AbortController().signal;
  // data.json is read once, at the start: a file the agent is writing right now is "try again".
  const listed = await lookParts(dir, signal).catch(() => null);
  if (listed === null) throw new LookRefused(LOOK_DATA_MID_WRITE);
  const index = dataLookIndexOf(listed);
  const asked = dataTargetsOf({ slug, targets: input.targets, options: input.options, open: input.open, index });
  if (!asked.ok) throw new LookRefused(asked.message);
  if (input.browserPath === null) throw new LookRefused(lookNoBrowserSentence(`dc check ${slug}`));

  const owner: CheckOwner = "This design's";
  const scheme = input.options.scheme ?? index.scheme;
  const width = asked.width;
  const notes = new Set<string>();

  // One job per view, in the order asked; `story` is each step. At most `LOOK_PICTURES_MAX` views (each view's sections
  // count against the same budget when they are saved).
  const jobs: { part: LookPart; text: string; words: string; stem: string[] }[] = [];
  const views: { what: DataWhat; text: string }[] = [];
  for (const what of asked.what) {
    if (what.kind === 'story') for (let step = 1; step <= index.steps; step += 1) views.push({ what: { kind: 'step', step }, text: 'story' });
    else views.push({ what, text: dataWhatText(what) });
  }
  const seen = new Set<string>();
  const dropped: string[] = [];
  for (const view of views) {
    const key = dataWhatText(view.what);
    if (seen.has(key)) continue;
    seen.add(key);
    if (jobs.length >= LOOK_PICTURES_MAX) {
      dropped.push(key);
      continue;
    }
    const w = view.what;
    const part = w.kind === 'step' ? dataLookPart({ view: 'step', step: w.step, width, scheme, sections: 1, measure: false, plan: '' }) : w.kind === 'part' ? dataLookPart({ view: 'part', part: w.id, width, scheme, sections: 1, measure: false, plan: '' }) : dataLookPart({ view: 'dashboard', width, scheme, sections: 1, measure: false, plan: '' });
    const words = w.kind === 'step' ? `story step ${w.step}` : w.kind === 'part' ? `part ${w.id}` : 'dashboard';
    const stem = w.kind === 'step' ? ['step', String(w.step)] : w.kind === 'part' ? ['part', w.id] : ['dashboard'];
    jobs.push({ part, text: view.text, words, stem: [...stem, String(width)] });
  }
  if (dropped.length > 0) notes.add(`Showing ${LOOK_PICTURES_MAX} views. Not pictured: ${nameList(dropped)}. Look at them in another call.`);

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
        const drawnWidth = Math.max(1, Math.min(Math.round(drawn.width), 4096));
        const height = Math.max(1, Math.min(Math.round(drawn.height), 16_384));
        const deviceScale = drawn.scale === 2 ? 2 : 1;
        const file = `part-${at + 1}`;
        documents.set(file, drawn.html);
        const label = `${job.words}, ${widthWords(width)}${scheme === 'dark' ? ', dark' : ''}`;
        steps.push({
          art: { file, screen: `look-${at + 1}`, viewport: { id: 'part', label, width: drawnWidth, height }, ...(deviceScale === 2 ? { scale: 2 } : {}), ...(scheme === 'dark' ? { scheme: 'dark' as const } : {}) },
          step: {
            label,
            planned: 1,
            inspect: async (page) => {
              // Sections cut between rows, each within 1,600 device px; a row taller than that shows its top.
              const measure = readMeasure(await page.evaluate(DATA_MEASURE_EXPRESSION, { awaitPromise: false }));
              const docHeight = measure?.height ?? height;
              const rows = new Map<number, { top: number; bottom: number }>();
              for (const one of measure?.parts ?? []) {
                const known = rows.get(one.row);
                const top = one.box.y;
                const bottom = one.box.y + one.box.h;
                rows.set(one.row, known === undefined ? { top, bottom } : { top: Math.min(known.top, top), bottom: Math.max(known.bottom, bottom) });
              }
              const ordered = [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, row]) => row);
              const cut = cutSections(ordered, docHeight, Math.floor(LOOK_SIDE_MAX / deviceScale), LOOK_PICTURES_MAX);
              for (const [n, section] of cut.sections.entries()) {
                if (!space.budget.take()) return;
                const bytes = await page.capture({ x: 0, y: section.y, width: drawnWidth, height: section.height, beyond: true });
                const name = space.name([...job.stem, ...(scheme === 'dark' ? ['dark'] : []), ...(cut.sections.length > 1 ? [`s${n + 1}`] : [])]);
                await space.save(name, bytes, {
                  target: job.text,
                  viewport: null,
                  from: section.y,
                  to: section.y + section.height,
                  frame: null,
                  shows: `${label}${cut.sections.length > 1 ? `, section ${n + 1} of ${cut.sections.length}` : ''}, y ${section.y} to ${section.y + section.height}`,
                });
              }
              if (cut.tall.length > 0) notes.add(`A row of ${job.words} is taller than one picture, so only its top is shown. Look at its parts one at a time with part:<id>.`);
            },
          },
        });
      } catch {
        if (signal.aborted) throw new LookInterrupted();
        notDrawn.push(job.words);
      }
    }
    if (notDrawn.length > 0) notes.add(`Couldn't draw ${notDrawn.slice(0, 5).join(', ')}${notDrawn.length > 5 ? ` and ${notDrawn.length - 5} more` : ''}.`);

    const loop = await runLoop(
      {
        ...input,
        dir,
        workDir: work.workDir,
        steps,
        // Design Chamber's own markup, never the page's: served as a trusted document (the check's CSP, unchanged).
        loadDocument: async (file) => {
          const html = documents.get(file);
          return html === undefined ? { ok: false, reason: 'missing' } : { ok: true, html, trusted: true };
        },
        artboardMs: input.budgets?.artboardMs ?? CHECK_ARTBOARD_TIMEOUT_MS,
        reserveMs: 0,
      },
      started,
    );
    const { seen: seenNow, notes: drawNotes } = seenLines(loop.outcome.findings, loop.labelOf);
    for (const note of drawNotes) notes.add(note);
    const endNotes = await finishRun({ dir, owner, space, outcome: loop.outcome, notPictured: loop.planned, runMs: input.budgets?.runMs ?? LOOK_RUN_BUDGET_MS, ...(input.signal ? { signal: input.signal } : {}), nowMs: input.now().getTime() });
    return { title: input.title, what: 'data', pictures: space.pictures, seen: seenNow, notes: [...notes, ...endNotes], next: [], runDir: space.pictures.length > 0 ? space.runDir : null };
  } catch (error) {
    // Nothing half-done is kept: a run folder with no picture in it goes (through real folders only).
    if (space.pictures.length === 0) await removeLookRunDir(dir, space.runId);
    throw error;
  } finally {
    await work.close();
  }
};
