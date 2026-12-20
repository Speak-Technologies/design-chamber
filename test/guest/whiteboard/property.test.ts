// The promise of the open board, over 2,000 seeded runs (whiteboard technical AD-7 to AD-9): the user changes the
// board while the agent rewrites the file at random points (before a save arrives, between a save and its answer,
// in between), answers are lost, requests never arrive and time moves in random steps. At the end:
//   - every change the user made is in the file, or was replaced by a later change of the user's own, or was listed
//     to the user as a clash (with Use mine), or was saved first and then changed by the agent (the agent's right);
//   - the view shows exactly the file;
//   - every board the view was ever given passes the file's rules, and no change was ever "left out".
// Seeded: a failure names its seed and replays.
// Mutation that must turn it red: in `merge`, keep `pending` as it was instead of the rebased queue, or drop the
// queue on a stale save.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { GuestRequest } from '@openchamber/sdk';

import { applyOps } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import type { BoardFile, BoardOp } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { int, pick, randomBoard, randomOps, rng } from '../../shared/board/helpers.ts';
import { createRig, itemOf } from './rig.ts';

const SEEDS = 2_000;

type Tracked = {
  what: 'text' | 'place' | 'add' | 'remove';
  id: string;
  page: string;
  /** True when the board holds this change. */
  holds: (board: BoardFile) => boolean;
  /** A later change of the user's own replaced it. */
  replaced: boolean;
  /** It was in the file, and then the agent changed it. */
  agentAfterSave: boolean;
};

const isPatch = (request: GuestRequest): boolean => request.method === 'POST' && request.path.endsWith('/board/patch');

const pageOfItem = (board: BoardFile, id: string): string => board.pages.find((page) => page.items.some((item) => item.id === id))?.id ?? '';

/** What the runs met, so the test fails if it ever stops meeting it. */
const met = { changes: 0, inFile: 0, replaced: 0, clashed: 0, agentAfterSave: 0, stale: 0, lost: 0, dropped: 0, agentWrites: 0, notices: 0 };

const run = async (seed: number): Promise<void> => {
  const random = rng(seed);
  const rig = createRig(randomBoard(seed, 8));
  const doc = await rig.open();
  const tracked: Tracked[] = [];
  const clashed = new Set<string>();
  let leftOut = false;
  let unique = 0;

  doc.subscribe((state) => {
    if (state.board !== null) {
      const parsed = parseBoard(serializeBoard(state.board));
      assert.ok(parsed.ok, `seed ${seed}: the view was given a board that breaks the rules: ${parsed.ok ? '' : parsed.fatal.message}`);
    }
    for (const notice of state.notices) {
      if (notice.kind === 'agent-change' || notice.kind === 'other-view') for (const clash of notice.clashes) clashed.add(clash.id);
      if (notice.kind === 'info' && /left out/.test(notice.text)) leftOut = true;
    }
  });

  const agentWrites = (step: number): void => {
    const parsed = parseBoard(rig.text());
    if (!parsed.ok) return;
    const next = applyOps(parsed.board, randomOps(parsed.board, seed * 1_000 + step, int(random, 1, 3), `ag${step}`)).board;
    const text = serializeBoard(next);
    if (text === rig.text() || !parseBoard(text).ok) return;
    for (const entry of tracked) if (entry.holds(parsed.board) && !entry.holds(next)) entry.agentAfterSave = true;
    met.agentWrites += 1;
    rig.agent(text);
  };

  const userChanges = (): void => {
    const board = doc.state().board;
    if (board === null) return;
    const items = board.pages.flatMap((page) => page.items.map((item) => ({ page: page.id, item })));
    const withText = items.filter((entry) => ['sticky', 'shape'].includes(entry.item.type));
    const roll = random();
    unique += 1;
    let op: BoardOp;
    let entry: Tracked;
    if (roll < 0.35 && withText.length > 0) {
      const target = pick(random, withText);
      const value = `user ${seed} ${unique}`;
      op = { op: 'set', id: target.item.id, props: { text: value } };
      entry = { what: 'text', id: target.item.id, page: target.page, holds: (b) => itemOf(b, target.item.id)?.text === value, replaced: false, agentAfterSave: false };
    } else if (roll < 0.6 && items.length > 0) {
      const target = pick(random, items);
      const x = 10_000 + unique * 7;
      const y = 20_000 + seed;
      op = { op: 'set', id: target.item.id, props: { x, y } };
      entry = { what: 'place', id: target.item.id, page: target.page, holds: (b) => itemOf(b, target.item.id)?.x === x && itemOf(b, target.item.id)?.y === y, replaced: false, agentAfterSave: false };
    } else if (roll < 0.85 || items.length === 0) {
      const page = pick(random, board.pages).id;
      const id = `u_${seed}_${unique}`;
      op = { op: 'add', page, item: { id, type: 'sticky', x: unique, y: unique, w: 200, h: 200, text: `added ${unique}` } };
      entry = { what: 'add', id, page, holds: (b) => itemOf(b, id) !== null, replaced: false, agentAfterSave: false };
    } else {
      const target = pick(random, items);
      op = { op: 'remove', id: target.item.id };
      entry = { what: 'remove', id: target.item.id, page: target.page, holds: (b) => itemOf(b, target.item.id) === null, replaced: false, agentAfterSave: false };
    }
    const outcome = doc.apply([op], 'A change');
    if (!outcome.ok || !outcome.changed) return;
    // The user's newer change to the same thing stands in for the older one; a removal stands in for everything on it.
    for (const older of tracked) if (older.id === entry.id && (entry.what === 'remove' || older.what === entry.what)) older.replaced = true;
    tracked.push(entry);
  };

  const steps = int(random, 6, 14);
  for (let step = 0; step < steps; step += 1) {
    const roll = random();
    if (roll < 0.45) userChanges();
    else if (roll < 0.62) agentWrites(step);
    else if (roll < 0.76) await rig.clock.advance(int(random, 0, 1_200));
    else if (roll < 0.86) await rig.deliver();
    else {
      // The next save meets trouble: the agent writes just before it arrives or just after it is made, the answer is
      // lost, or the request never arrives.
      const trouble = pick(random, ['before', 'after', 'lose', 'drop'] as const);
      let armed = true;
      rig.intercept = (request) => {
        if (!armed || !isPatch(request)) return undefined;
        armed = false;
        if (trouble === 'before') agentWrites(step);
        if (trouble === 'lose') met.lost += 1;
        if (trouble === 'drop') met.dropped += 1;
        return trouble === 'lose' || trouble === 'drop' ? trouble : undefined;
      };
      rig.between = (request) => {
        if (trouble !== 'after' || !isPatch(request)) return;
        rig.between = null;
        agentWrites(step + 500);
      };
    }
  }
  rig.intercept = null;
  rig.between = null;
  await rig.drain(doc, 300_000);

  const state = doc.state();
  assert.equal(state.pending, 0, `seed ${seed}: everything is saved in the end`);
  assert.deepEqual(state.save, { kind: 'saved' }, `seed ${seed}`);
  assert.equal(leftOut, false, `seed ${seed}: no change was left out of a merge`);
  const file = rig.file();
  assert.equal(state.board === null ? null : serializeBoard(state.board), rig.text(), `seed ${seed}: the view is the file`);
  // A number never carries two different saves, and the service never had to refuse one as "already made".
  const bodies = new Map<number, string>();
  for (const patch of rig.patches()) {
    const body = JSON.stringify([patch.ops ?? null, patch.uploadId ?? null]);
    assert.equal(bodies.get(patch.seq) ?? body, body, `seed ${seed}: save number ${patch.seq} was used for two different saves`);
    bodies.set(patch.seq, body);
  }
  for (const answer of rig.patchAnswers) assert.ok(answer.status === 200 || answer.status === 409, `seed ${seed}: a save was answered ${answer.status}: ${answer.message}`);
  met.stale += rig.patchAnswers.filter((answer) => answer.status === 409).length;
  met.notices += state.notices.filter((notice) => notice.kind === 'agent-change').length;
  for (const entry of tracked) {
    met.changes += 1;
    if (entry.holds(file)) met.inFile += 1;
    else if (entry.replaced) met.replaced += 1;
    else if (entry.agentAfterSave) met.agentAfterSave += 1;
    else met.clashed += 1;
    const kept = entry.holds(file) || entry.replaced || entry.agentAfterSave || clashed.has(entry.id) || clashed.has(entry.page) || clashed.has(pageOfItem(file, entry.id));
    assert.ok(kept, `seed ${seed}: the user's ${entry.what} on ${entry.id} is not in the file and was never listed as a clash`);
  }
  doc.dispose();
  assert.equal(rig.clock.pending(), 0, `seed ${seed}: no timer left`);
};

test(`${SEEDS} seeded runs of user changes against an agent that writes at any moment: nothing of the user's is lost unlisted, and the view always parses`, async () => {
  for (let seed = 1; seed <= SEEDS; seed += 1) await run(seed);
  // The runs really met what they are about (numbers far under what the seeds give today).
  assert.ok(met.changes > 4_000 && met.inFile > 2_000, JSON.stringify(met));
  assert.ok(met.agentWrites > 2_000 && met.notices > 500, JSON.stringify(met));
  assert.ok(met.stale > 200 && met.lost > 100 && met.dropped > 100, JSON.stringify(met));
  assert.ok(met.clashed > 100, JSON.stringify(met));
  if (process.env.DC_PROPERTY_STATS !== undefined) console.error(JSON.stringify(met));
});
