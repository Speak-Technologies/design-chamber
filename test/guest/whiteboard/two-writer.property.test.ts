// The open board against an agent whose new ids collide with the user's, over seeded runs (whiteboard technical AD-7
// to AD-10): user ops of every kind (n0_1, n1_1, ... the agent mints the same), Undo and Redo, the notice's actions
// (Undo the agent's change, Redo, Use mine, Put it back, dismiss), answers lost, requests that never arrive, and agent
// writes at any moment. For each seed:
//   - Undo right after a change gives the board back exactly, Redo gives the change back exactly, twice over;
//   - every board the view is given parses, no notice action throws, and no save is answered other than 200 or 409;
//   - at the end everything is saved and the view is the file;
//   - then, with the agent quiet, what the view shows before the saves is exactly the file after them (nothing
//     doubled or lost by a lost answer or a dropped request), and a save number never carries two different saves.
// Seeded: a failure names its seed and replays. DC_TWO_WRITER_SEEDS=5000 runs more (the default keeps `npm test` quick).
// Mutations that must turn it red: put back `column[r] ?? ''` in the `cols` insert (`ops.ts`), or let `apply` take an
// op holding `undefined`.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { GuestRequest } from '@openchamber/sdk';

import { applyOps } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import type { BoardFile, BoardOp } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { int, pick, randomBoard, randomOps, rng } from '../../shared/board/helpers.ts';
import { createRig, settle } from './rig.ts';

const SEEDS = Number(process.env.DC_TWO_WRITER_SEEDS ?? 300);

const isPatch = (request: GuestRequest): boolean => request.method === 'POST' && request.path.endsWith('/board/patch');
const ser = (board: BoardFile | null): string => (board === null ? 'null' : serializeBoard(board));

const met = { applies: 0, undoChecks: 0, undos: 0, agent: 0, notices: 0, agentUndo: 0, agentRedo: 0, useMine: 0, lose: 0, drop: 0, stale: 0, quiet: 0 };

/** One run; answers the first thing that went wrong, or null. */
const run = async (seed: number): Promise<string | null> => {
  const random = rng(seed * 104729 + 7);
  const start = randomBoard(seed, 8);
  if (!parseBoard(serializeBoard(start)).ok) return null;
  const rig = createRig(start);
  const doc = await rig.open();
  let problem: string | null = null;
  const fail = (text: string): void => {
    problem ??= text;
  };
  doc.subscribe((state) => {
    if (state.board === null) return;
    const parsed = parseBoard(serializeBoard(state.board));
    if (!parsed.ok) fail(`the view was given a board that breaks the rules: ${parsed.fatal.message}`);
  });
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
    const before = ser(board);
    const outcome = doc.apply(change, 'A change');
    if (!outcome.ok || !outcome.changed) return;
    met.applies += 1;
    if (!checkUndo) return;
    const after = ser(doc.state().board);
    met.undoChecks += 1;
    const what = JSON.stringify(change);
    for (let round = 1; round <= 2; round += 1) {
      if (!doc.undo() || ser(doc.state().board) !== before) return fail(`Undo ${round} right after ${what} does not give the board back exactly`);
      if (!doc.redo() || ser(doc.state().board) !== after) return fail(`Redo ${round} right after that Undo does not give ${what} back exactly`);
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
      else if (roll < 0.82) await rig.clock.advance(int(random, 0, 1_200));
      else if (roll < 0.9) await rig.deliver();
      else trouble(true);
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
  assert.ok(met.quiet > SEEDS * 0.9, JSON.stringify(met));
});
