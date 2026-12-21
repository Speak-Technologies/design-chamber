// Table cell colours under the open board's promise (whiteboard technical AD-7 to AD-9), seeded: the user colours
// cells, clears colours and types into coloured cells while the agent rewrites the same table at random moments (cell
// words, cell colours, rows out), answers are lost and requests never arrive. At the end every colour and every word
// the user set is in the file, or was replaced by a later change of the user's own, or was saved and then changed by
// the agent, or the table was listed to the user as a clash (with Use mine); the view is the file and always parses.
// DC_SEEDS raises the run count (300 by default).
// Mutations that must turn it red: in rebase.ts, drop a cell the agent also changed without a clash; in mergeCell,
// take the colour from the merged board even when only the user changed it.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { GuestRequest } from '@openchamber/sdk';

import { applyOps } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import { BLOCK_COLOURS } from '../../../src/shared/board/scene/look.ts';
import type { BoardFile, BoardOp } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { cellContent, cellFill, cellFillOps, tableCell, withCellContent, type CellFill } from '../../../src/shared/board/table/fill.ts';
import type { JsonValue } from '../../../src/shared/types.ts';
import type { BoardDoc } from '../../../src/guest/whiteboard/doc.ts';
import { int, pick, rng } from '../../shared/board/helpers.ts';
import { createRig, itemOf, settle } from './rig.ts';

const SEEDS = Number(process.env.DC_SEEDS ?? 300);
const TB = 'tb_1';

type Tracked = { what: 'fill' | 'words'; r: number; c: number; holds: (board: BoardFile) => boolean; replaced: boolean; agentAfterSave: boolean };

const isPatch = (request: GuestRequest): boolean => request.method === 'POST' && request.path.endsWith('/board/patch');
const rowsOf = (board: BoardFile | null): unknown[][] => ((itemOf(board, TB)?.rows ?? []) as unknown[][]);

const startBoard = (seed: number): BoardFile => {
  const random = rng(seed);
  const rows = Array.from({ length: 3 }, () => Array.from({ length: 3 }, (): JsonValue => (random() < 0.3 ? { text: 'x', fill: pick(random, BLOCK_COLOURS) } : pick(random, ['a', 'b', 4, null]))));
  return { schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'Ideas', items: [{ id: TB, type: 'table', x: 0, y: 0, w: 360, h: 120, rows }, { id: 'st_1', type: 'sticky', x: 500, y: 0, text: 'note' }] }] };
};

const met = { changes: 0, inFile: 0, replaced: 0, agentAfterSave: 0, clashed: 0, agentWrites: 0 };

const run = async (seed: number): Promise<void> => {
  const random = rng(seed);
  const rig = createRig(startBoard(seed));
  const tracked: Tracked[] = [];
  const clashed = new Set<string>();
  let unique = 0;
  const watch = (state: ReturnType<BoardDoc['state']>): void => {
    if (state.board !== null) {
      const parsed = parseBoard(serializeBoard(state.board));
      assert.ok(parsed.ok, `seed ${seed}: the view was given a board that breaks the rules`);
    }
    for (const notice of state.notices) if (notice.kind === 'agent-change' || notice.kind === 'other-view') for (const clash of notice.clashes) clashed.add(clash.id);
  };
  const doc = await rig.open({ writer: 'w_tablefill01' });
  doc.subscribe(watch);

  const agentWrites = (step: number): void => {
    const parsed = parseBoard(rig.text());
    if (!parsed.ok) return;
    const rows = rowsOf(parsed.board);
    const height = rows.length;
    const width = rows[0]?.length ?? 0;
    if (height === 0 || width === 0) return;
    const roll = random();
    const r = int(random, 0, height - 1);
    const c = int(random, 0, width - 1);
    let op: BoardOp;
    if (roll < 0.45) op = { op: 'cells', id: TB, cells: [{ r, c, value: withCellContent(rows[r]?.[c], `agent ${step}`) }] };
    else if (roll < 0.85) op = cellFillOps({ id: TB, rows }, { r0: r, c0: c, r1: r, c1: c }, random() < 0.2 ? null : pick(random, BLOCK_COLOURS))[0] ?? { op: 'set', id: 'st_1', props: { text: `agent ${step}` } };
    else if (height > 1) op = { op: 'rows', id: TB, at: r, insert: 0, remove: 1 };
    else op = { op: 'set', id: 'st_1', props: { text: `agent ${step}` } };
    const next = applyOps(parsed.board, [op]).board;
    const text = serializeBoard(next);
    if (text === rig.text() || !parseBoard(text).ok) return;
    for (const entry of tracked) if (entry.holds(parsed.board) && !entry.holds(next)) entry.agentAfterSave = true;
    met.agentWrites += 1;
    rig.agent(text);
  };

  const userChanges = (): void => {
    const board = doc.state().board;
    const rows = rowsOf(board);
    const height = rows.length;
    const width = rows[0]?.length ?? 0;
    if (board === null || height === 0 || width === 0) return;
    const r = int(random, 0, height - 1);
    const c = int(random, 0, width - 1);
    unique += 1;
    const roll = random();
    let ops: BoardOp[];
    let entry: Tracked | null;
    if (roll < 0.5) {
      const fill: CellFill | null = random() < 0.2 ? null : pick(random, BLOCK_COLOURS);
      ops = cellFillOps({ id: TB, rows }, { r0: r, c0: c, r1: r, c1: c }, fill);
      entry = { what: 'fill', r, c, holds: (b) => cellFill(tableCell(itemOf(b, TB), r, c)) === fill, replaced: false, agentAfterSave: false };
    } else if (roll < 0.9) {
      const words = `user ${seed} ${unique}`;
      ops = [{ op: 'cells', id: TB, cells: [{ r, c, value: withCellContent(rows[r]?.[c], words) }] }];
      entry = { what: 'words', r, c, holds: (b) => cellContent(tableCell(itemOf(b, TB), r, c)) === words, replaced: false, agentAfterSave: false };
    } else if (height > 1) {
      ops = [{ op: 'rows', id: TB, at: r, insert: 0, remove: 1 }];
      entry = null;
    } else return;
    if (ops.length === 0) return;
    const outcome = doc.apply(ops, 'A change');
    if (!outcome.ok || !outcome.changed) return;
    // The user's own later change to the same part of the same cell stands in for the older one; a row out moves every
    // cell under it, so it stands in for everything before it.
    for (const older of tracked) if (entry === null || (older.r === entry.r && older.c === entry.c && older.what === entry.what)) older.replaced = true;
    if (entry !== null) tracked.push(entry);
  };

  const steps = int(random, 6, 14);
  for (let step = 0; step < steps; step += 1) {
    const roll = random();
    if (roll < 0.45) userChanges();
    else if (roll < 0.65) agentWrites(step);
    else if (roll < 0.78) await rig.clock.advance(int(random, 0, 1_200));
    else if (roll < 0.88) await rig.deliver();
    else {
      const trouble = pick(random, ['before', 'after', 'lose', 'drop'] as const);
      let armed = true;
      rig.intercept = (request) => {
        if (!armed || !isPatch(request)) return undefined;
        armed = false;
        if (trouble === 'before') agentWrites(step);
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
  for (let round = 0; round < 3; round += 1) await rig.drain(doc, 300_000);

  const file = rig.file();
  const state = doc.state();
  assert.equal(state.pending, 0, `seed ${seed}: everything is saved in the end`);
  assert.equal(state.board === null ? null : serializeBoard(state.board), rig.text(), `seed ${seed}: the view is the file`);
  for (const entry of tracked) {
    met.changes += 1;
    if (entry.holds(file)) met.inFile += 1;
    else if (entry.replaced) met.replaced += 1;
    else if (entry.agentAfterSave) met.agentAfterSave += 1;
    else met.clashed += 1;
    const kept = entry.holds(file) || entry.replaced || entry.agentAfterSave || clashed.has(TB);
    assert.ok(kept, `seed ${seed}: the user's ${entry.what} on [${entry.r}][${entry.c}] is not in the file and was never listed as a clash`);
  }
  doc.dispose();
  await settle();
  assert.equal(rig.clock.pending(), 0, `seed ${seed}: no timer left`);
};

test(`${SEEDS} seeded runs of table colours and words against an agent writing the same table: nothing of the user's is lost unlisted`, async () => {
  for (let seed = 1; seed <= SEEDS; seed += 1) await run(seed);
  assert.ok(met.changes > SEEDS && met.inFile > SEEDS / 2 && met.agentWrites > SEEDS / 2, JSON.stringify(met));
  assert.ok(met.clashed > 0 && met.agentAfterSave > 0, JSON.stringify(met));
  if (process.env.DC_PROPERTY_STATS !== undefined) console.error(JSON.stringify(met));
});
