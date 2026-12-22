// The open board against an agent whose new ids collide with the user's, over seeded runs (whiteboard technical AD-7
// to AD-10): user ops of every kind (n0_1, n1_1, ... the agent mints the same), Undo and Redo, the notice's actions
// (Undo the agent's change, Redo, Use mine, Put it back, dismiss), answers lost, requests that never arrive, and agent
// writes at any moment, and the board closed and opened again by a new view at any moment (its closing save meets
// the same trouble: answered, answer lost, or never arrived). For each seed:
//   - Undo right after a change gives the board back exactly, Redo gives the change back exactly, twice over (the
//     same values; a key Undo puts back may come back last among its item's keys, KI-110). The one thing they leave is
//     where items without a position were drawn, saved with the first change on their page (AD-6);
//   - every board the view is given parses, no notice action throws, and no save is answered other than 200 or 409;
//   - at the end everything is saved and the view is the file;
//   - then, with the agent quiet, what the view shows before the saves is exactly the file after them (nothing
//     doubled or lost by a lost answer, a dropped request or a close and open again), and a save number never
//     carries two different saves.
// Seeded: a failure names its seed and replays. DC_TWO_WRITER_SEEDS=5000 runs more (the default keeps `npm test` quick).
// Mutations that must turn it red: put back `column[r] ?? ''` in the `cols` insert (`ops.ts`), let `apply` take an
// op holding `undefined`, or clear the draft whenever the closing save lands (`closingSave` in `doc.ts`).

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { GuestRequest } from '@openchamber/sdk';

import { applyOps } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import { missingPlacementOps } from '../../../src/shared/board/placement.ts';
import type { BoardFile, BoardOp } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { int, pick, randomBoard, randomOps, rng } from '../../shared/board/helpers.ts';
import type { BoardDoc } from '../../../src/guest/whiteboard/doc.ts';
import { createRig, settle } from './rig.ts';

const SEEDS = Number(process.env.DC_TWO_WRITER_SEEDS ?? 300);

const isPatch = (request: GuestRequest): boolean => request.method === 'POST' && request.path.endsWith('/board/patch');
const ser = (board: BoardFile | null): string => (board === null ? 'null' : serializeBoard(board));
/** The board's values with every object's keys sorted, so two boards that differ only in key order are equal. */
const sorted = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(sorted) : value !== null && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted((value as Record<string, unknown>)[key])])) : value;
const same = (board: BoardFile | null): string => JSON.stringify(sorted(board));

/** `was` as Undo or Redo gives it back: a page the change was on keeps the places its items without a position were drawn at. */
const withPlaces = (was: BoardFile, now: BoardFile | null): string =>
  same(
    applyOps(
      was,
      was.pages.flatMap((page) => {
        const there = now?.pages.find((one) => one.id === page.id);
        return JSON.stringify(sorted(there)) === JSON.stringify(sorted(page)) ? [] : missingPlacementOps(page);
      }),
    ).board,
  );

const met = { applies: 0, undoChecks: 0, undos: 0, agent: 0, notices: 0, agentUndo: 0, agentRedo: 0, useMine: 0, lose: 0, drop: 0, stale: 0, quiet: 0, reopens: 0, quietReopens: 0 };

/** One run; answers the first thing that went wrong, or null. */
const run = async (seed: number): Promise<string | null> => {
  const random = rng(seed * 104729 + 7);
  const start = randomBoard(seed, 8);
  if (!parseBoard(serializeBoard(start)).ok) return null;
  const rig = createRig(start);
  let problem: string | null = null;
  const fail = (text: string): void => {
    problem ??= text;
  };
  let views = 0;
  /** A new view of the board, under a writer of its own, as a frame that opens it does. */
  const openView = async (): Promise<BoardDoc> => {
    views += 1;
    const opened = await rig.open({ writer: `w_view${String(seed).padStart(6, '0')}x${views}` });
    opened.subscribe((state) => {
      if (state.board === null) return;
      const parsed = parseBoard(serializeBoard(state.board));
      if (!parsed.ok) fail(`the view was given a board that breaks the rules: ${parsed.fatal.message}`);
    });
    return opened;
  };
  let doc = await openView();
  /**
   * The board is closed (its closing save goes out, meeting whatever trouble is armed) and a new view opens it once
   * the closed view's draft is written. A view that opens while those draft writes are still queued can take in half
   * of them; that is older than the closing save and is a known issue, so it is not drawn here.
   */
  const reopen = async (): Promise<void> => {
    doc.dispose();
    await settle();
    doc = await openView();
    await rig.clock.advance(int(random, 0, 1_200));
  };
  let call = 0;
  /** Random ops whose new ids are n0_1, n1_1, n2_1, ... for both writers. */
  const ops = (board: BoardFile, who: 'us' | 'ag', count: number): BoardOp[] => {
    const s = seed * 1000 + (call += 1);
    return JSON.parse(JSON.stringify(randomOps(board, s, count, who)).replaceAll(`${who}_${s}_`, `n${int(random, 0, 2)}_`)) as BoardOp[];
  };
  const agentWrites = (): void => {
    const parsed = parseBoard(rig.text());
    if (!parsed.ok) return;
    const text = serializeBoard(applyOps(parsed.board, ops(parsed.board, 'ag', int(random, 1, 3))).board);
    if (text === rig.text() || !parseBoard(text).ok) return;
    met.agent += 1;
    rig.agent(text);
  };
  const userChanges = (checkUndo: boolean): void => {
    const board = doc.state().board;
    if (board === null) return;
    const change = ops(board, 'us', int(random, 1, 2));
    const outcome = doc.apply(change, 'A change');
    if (!outcome.ok || !outcome.changed) return;
    met.applies += 1;
    if (!checkUndo) return;
    const after = doc.state().board as BoardFile;
    met.undoChecks += 1;
    const what = JSON.stringify(change);
    for (let round = 1; round <= 2; round += 1) {
      if (!doc.undo() || same(doc.state().board) !== withPlaces(board, doc.state().board)) return fail(`Undo ${round} right after ${what} does not give the board back exactly`);
      if (!doc.redo() || same(doc.state().board) !== withPlaces(after, doc.state().board)) return fail(`Redo ${round} right after that Undo does not give ${what} back exactly`);
    }
  };
  const noticeAction = (): void => {
    const notices = doc.state().notices;
    if (notices.length === 0) return;
    const notice = pick(random, [...notices]);
    met.notices += 1;
    const roll = random();
    try {
      if (notice.kind === 'agent-change' && roll < 0.4) {
        met.agentUndo += 1;
        doc.undoAgentChange(notice.id, random() < 0.3 && notice.clashes.length > 0 ? [notice.clashes[0]?.id ?? ''] : undefined);
      } else if (notice.kind === 'agent-undone' && roll < 0.7) {
        met.agentRedo += 1;
        doc.redoAgentChange(notice.id);
      } else if ((notice.kind === 'agent-change' || notice.kind === 'other-view') && roll < 0.7) {
        met.useMine += 1;
        doc.useMine(notice.id, null);
      } else if (roll < 0.85) doc.putBack(notice.id);
      else doc.dismissNotice(notice.id);
    } catch (error) {
      fail(`a notice action throws: ${String(error)}`);
    }
  };
  /** The next save meets trouble: the agent writes just before or just after it, its answer is lost, or it never arrives. */
  const trouble = (withAgent: boolean): void => {
    const kind = pick(random, withAgent ? (['before', 'after', 'lose', 'drop'] as const) : (['lose', 'drop'] as const));
    let armed = true;
    rig.intercept = (request) => {
      if (!armed || !isPatch(request)) return undefined;
      armed = false;
      if (kind === 'before') agentWrites();
      if (kind === 'lose') met.lose += 1;
      if (kind === 'drop') met.drop += 1;
      return kind === 'lose' || kind === 'drop' ? kind : undefined;
    };
    rig.between = (request) => {
      if (kind !== 'after' || !isPatch(request)) return;
      rig.between = null;
      agentWrites();
    };
  };

  try {
    const steps = int(random, 8, 18);
    for (let step = 0; step < steps; step += 1) {
      const roll = random();
      if (roll < 0.36) userChanges(random() < 0.4);
      else if (roll < 0.5) agentWrites();
      else if (roll < 0.57) {
        if (doc.undo()) met.undos += 1;
      } else if (roll < 0.62) doc.redo();
      else if (roll < 0.72) noticeAction();
      else if (roll < 0.8) await rig.clock.advance(int(random, 0, 1_200));
      else if (roll < 0.86) await rig.deliver();
      else if (roll < 0.93) trouble(true);
      else {
        met.reopens += 1;
        await reopen();
      }
    }
    rig.intercept = null;
    rig.between = null;
    for (let round = 0; round < 3; round += 1) await rig.drain(doc, 300_000);
    const state = doc.state();
    if (state.pending !== 0 || state.save.kind !== 'saved') fail(`not everything is saved in the end: ${state.pending} pending, ${JSON.stringify(state.save)}`);
    else if (ser(state.board) !== rig.text()) fail('the view is not the file in the end');
    for (const answer of rig.patchAnswers) {
      if (answer.status === 409) met.stale += 1;
      else if (answer.status !== 200) fail(`a save was answered ${answer.status}: ${answer.message}`);
    }

    // The agent is quiet: what the view shows before the saves is exactly the file after them.
    if (problem === null) {
      met.quiet += 1;
      for (let step = 0; step < 6; step += 1) {
        const roll = random();
        if (roll < 0.5) userChanges(false);
        else if (roll < 0.62) doc.undo();
        else if (roll < 0.7) doc.redo();
        else if (roll < 0.85) trouble(false);
        else await rig.clock.advance(int(random, 0, 1_500));
      }
      const view = ser(doc.state().board);
      // Closed with that on screen: the closing save (answered, answer lost, or never arrived) and the draft between
      // them bring all of it back, once (the new view opens as `reopen` says).
      if (random() < 0.4) {
        met.quietReopens += 1;
        if (random() < 0.7) trouble(false);
        doc.dispose();
        await settle();
        rig.intercept = null;
        doc = await openView();
      }
      rig.intercept = null;
      for (let round = 0; round < 3; round += 1) await rig.drain(doc, 300_000);
      if (doc.state().pending !== 0) fail(`with the agent quiet, not everything is saved: ${JSON.stringify(doc.state().save)}`);
      else if (rig.text() !== view) fail('with the agent quiet, the file is not what the view showed (a change lost or doubled)');
      else if (ser(doc.state().board) !== view) fail('with the agent quiet, the view changed while saving');
      const bodies = new Map<string, string>();
      for (const patch of rig.patches()) {
        const body = JSON.stringify([patch.ops ?? null, patch.uploadId ?? null]);
        const key = `${patch.writer} ${patch.seq}`;
        if ((bodies.get(key) ?? body) !== body) fail(`save number ${patch.seq} carried two different saves`);
        bodies.set(key, body);
      }
    }
  } catch (error) {
    fail(`an exception: ${(error as Error).stack?.split('\n').slice(0, 4).join(' | ')}`);
  }
  doc.dispose();
  await settle(2);
  return problem;
};

test(`${SEEDS} seeded runs of an open board against an agent whose new ids collide with the user's: undo is exact, nothing is lost or doubled, and the view is the file`, async () => {
  for (let seed = 1; seed <= SEEDS; seed += 1) {
    const problem = await run(seed);
    assert.equal(problem, null, `seed ${seed}: ${problem}`);
  }
  // The runs really met what they are about (numbers well under what the seeds give today).
  assert.ok(met.applies > SEEDS * 4 && met.undoChecks > SEEDS && met.agent > SEEDS, JSON.stringify(met));
  assert.ok(met.notices > SEEDS / 10 && met.lose > SEEDS / 20 && met.drop > SEEDS / 20 && met.stale > SEEDS / 10, JSON.stringify(met));
  assert.ok(met.quiet > SEEDS * 0.9 && met.reopens > SEEDS / 2 && met.quietReopens > SEEDS / 4, JSON.stringify(met));
});
