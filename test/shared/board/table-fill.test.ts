// Table cell colours (documentation/specs/phase-4-whiteboard.md "Tables": cell colours from the block palette; the
// shared helpers in table/fill.ts): a cell with a colour is stored as `{ "text": ..., "fill": <block colour> }`, a cell
// without one keeps its plain form, and every path that moves a cell (the cells op and its undo, rows and columns in,
// out and moved, the diff and its Undo, the merge, the file's own rules, the picture, the clipboard) keeps the colour
// with its cell or leaves it out on purpose.
// Mutations that must turn it red: compose a cleared cell as `{ "text": ... }` instead of the plain form; let the
// parser accept any colour name for a cell; merge a cell as a whole again in rebase.ts (the user's colour lost to the
// agent's words); draw the heat colour over an explicit fill; draw a fill whose name is not on the closed list.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { invertDiff, boardHandEdits } from '../../../src/shared/board/diff.ts';
import { applyOps, invertOps, jsonEqual } from '../../../src/shared/board/ops.ts';
import { parseBoard, parseFragment, BOARD_FRAGMENT_SCHEMA } from '../../../src/shared/board/parse.ts';
import { rebase, useMineOps, type PendingTx } from '../../../src/shared/board/rebase.ts';
import { buildItem, type ScenePrim } from '../../../src/shared/board/scene/build.ts';
import { BLOCK_COLOURS, BOARD_PALETTES, darkLook, hexContrast, lightLook } from '../../../src/shared/board/scene/look.ts';
import type { BoardFile, BoardItem, BoardOp } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { pasteOps, toSafeTsv } from '../../../src/shared/board/table/copy.ts';
import { CELL_FILLS, cellContent, cellFill, cellFillOps, composeCell, isCellFill, mergeCell, tableCell, withCellContent, withCellFill } from '../../../src/shared/board/table/fill.ts';
import { board, clone, int, page, parsed, pick, rng } from './helpers.ts';

const TB = 'tb_1';
const tableBoard = (rows: unknown[][], extra: Record<string, unknown> = {}): BoardFile => parsed(board([page('pg_1', [{ id: TB, type: 'table', x: 0, y: 0, w: 240, h: 120, rows, ...extra }])]));
const rowsOf = (file: BoardFile): unknown[][] => (file.pages[0]?.items.find((item) => item.id === TB)?.rows ?? []) as unknown[][];
const cells = (...list: [number, number, unknown][]): BoardOp => ({ op: 'cells', id: TB, cells: list.map(([r, c, value]) => ({ r, c, value: value as never })) });

describe('the shape: object form with a block colour, plain form without', () => {
  test('the closed list is the block palette, and only its names are fills', () => {
    assert.deepEqual([...CELL_FILLS], [...BLOCK_COLOURS]);
    for (const name of BLOCK_COLOURS) assert.equal(isCellFill(name), true);
    for (const bad of ['ink', 'red', '#ff0000', 'token:--x', 'yellow;background:url(x)', '', ' yellow', 'Yellow', 3, null, {}]) assert.equal(isCellFill(bad), false, String(bad));
  });

  test('compose: a fill makes the object form; none gives the plain form back; numbers and blanks keep their words', () => {
    assert.deepEqual(composeCell('Done', 'green'), { text: 'Done', fill: 'green' });
    assert.deepEqual(composeCell(42, 'blue'), { text: '42', fill: 'blue' });
    assert.deepEqual(composeCell(null, 'pink'), { text: '', fill: 'pink' });
    assert.equal(withCellFill({ text: 'Done', fill: 'green' }, null), 'Done');
    assert.equal(withCellFill({ text: '42', fill: 'blue' }, null), '42');
    // Rich text and unknown keys stay in the object form, in their order.
    const rich = { text: { blocks: [{ type: 'p', runs: [{ t: 'Bold', b: true }] }] }, note: 1 };
    assert.deepEqual(withCellFill(rich, 'yellow'), { ...rich, fill: 'yellow' });
    assert.deepEqual(withCellFill({ ...rich, fill: 'yellow' }, null), rich);
    assert.equal(withCellFill('plain', null), 'plain');
    assert.equal(withCellFill(7, null), 7);
    assert.equal(withCellFill(null, null), null);
    // Canonical: once cleared, a cell reads as it would have been written without a colour.
    assert.equal(withCellFill({ text: 'x' }, null), 'x');
  });

  test('content and fill read apart; a new text keeps the cell’s colour', () => {
    assert.equal(cellFill({ text: 'a', fill: 'purple' }), 'purple');
    assert.equal(cellFill({ text: 'a', fill: 'crimson' }), null, 'a name off the list is never drawn');
    assert.equal(cellFill('a'), null);
    assert.equal(cellContent({ text: 'a', fill: 'purple' }), 'a');
    assert.deepEqual(withCellContent({ text: 'a', fill: 'purple' }, 'b'), { text: 'b', fill: 'purple' });
    assert.deepEqual(withCellContent({ text: 'a', fill: 'purple' }, 12), { text: '12', fill: 'purple' });
    assert.equal(withCellContent('a', 'b'), 'b');
    assert.equal(withCellContent(3, 12), 12);
  });

  test('cellFillOps: one cells op for the range, only the cells that change; none clears; a name off the list makes nothing', () => {
    const item = { id: TB, rows: [['a', { text: 'b', fill: 'green' }], [1, null]] };
    assert.deepEqual(cellFillOps(item, { r0: 0, c0: 0, r1: 1, c1: 1 }, 'green'), [cells([0, 0, { text: 'a', fill: 'green' }], [1, 0, { text: '1', fill: 'green' }], [1, 1, { text: '', fill: 'green' }])]);
    assert.deepEqual(cellFillOps(item, { r0: 0, c0: 0, r1: 0, c1: 1 }, null), [cells([0, 1, 'b'])]);
    assert.deepEqual(cellFillOps(item, { r0: 0, c0: 0, r1: 0, c1: 0 }, null), []);
    assert.deepEqual(cellFillOps(item, { r0: 0, c0: 0, r1: 0, c1: 0 }, 'red' as never), []);
    // A range past the table is cut to it.
    assert.deepEqual(cellFillOps(item, { r0: 1, c0: 1, r1: 9, c1: 9 }, 'gray'), [cells([1, 1, { text: '', fill: 'gray' }])]);
  });
});

describe('the file’s rules', () => {
  test('a block colour on a cell is read; parse then write is stable', () => {
    const text = serializeBoard(tableBoard([[{ text: 'Done', fill: 'green' }, 'b'], [{ text: '3', fill: 'white' }, 4]]));
    const result = parseBoard(text);
    assert.ok(result.ok);
    assert.deepEqual(result.problems, []);
    assert.equal(serializeBoard(result.board), text);
  });

  test('a name off the palette is kept, drawn without a colour, and named with its cell', () => {
    const result = parseBoard(JSON.stringify(board([page('pg_1', [{ id: TB, type: 'table', rows: [['a', 'b'], ['c', { text: 'd', fill: 'red;background:url(evil)' }]] }])])));
    assert.ok(result.ok);
    const problem = result.problems.find((entry) => entry.code === 'board-color');
    assert.ok(problem, 'a warning');
    assert.equal(problem.fatal, false);
    assert.equal(problem.id, TB);
    assert.match(problem.message, /row 2, column 2/);
    assert.match(problem.message, /yellow, orange, pink, green, blue, purple, gray or white/);
    assert.equal((rowsOf(result.board)[1]?.[1] as { fill: string }).fill, 'red;background:url(evil)', 'the file keeps what was written');
    // A custom #rrggbb is not a cell fill either.
    const hex = parseBoard(JSON.stringify(board([page('pg_1', [{ id: TB, type: 'table', rows: [[{ text: 'a', fill: '#ff0000' }]] }])])));
    assert.ok(hex.ok && hex.problems.some((entry) => entry.code === 'board-color'));
  });

  test('a fill that is not text, or far too long, is refused naming the cell', () => {
    const notText = parseBoard(JSON.stringify(board([page('pg_1', [{ id: TB, type: 'table', rows: [['a', { text: 'b', fill: { css: 'red' } }]] }])])));
    assert.equal(notText.ok, false);
    assert.ok(!notText.ok && /row 1, column 2/.test(notText.fatal.message) && notText.fatal.id === TB, notText.ok ? '' : notText.fatal.message);
    const long = parseBoard(JSON.stringify(board([page('pg_1', [{ id: TB, type: 'table', rows: [[{ text: 'a', fill: 'y'.repeat(500) }]] }])])));
    assert.equal(long.ok, false);
  });
});

describe('operations and undo', () => {
  test('a colour set and cleared by the cells op; the inverse restores the exact earlier form', () => {
    const start = tableBoard([[42, 'b'], [null, { text: { blocks: [{ type: 'p', runs: [{ t: 'r' }] }] } }]]);
    const set = cellFillOps({ id: TB, rows: rowsOf(start) }, { r0: 0, c0: 0, r1: 1, c1: 1 }, 'orange');
    const done = applyOps(start, set);
    const inverse = invertOps(start, set);
    assert.deepEqual(rowsOf(done.board), [[{ text: '42', fill: 'orange' }, { text: 'b', fill: 'orange' }], [{ text: '', fill: 'orange' }, { text: { blocks: [{ type: 'p', runs: [{ t: 'r' }] }] }, fill: 'orange' }]]);
    const back = applyOps(done.board, inverse);
    assert.deepEqual(rowsOf(back.board), rowsOf(start), 'the number, the null and the rich cell come back as they were');
    assert.ok(parseBoard(serializeBoard(done.board)).ok);
  });

  test('rows and columns moved, inserted and removed carry the colours with their cells', () => {
    const start = tableBoard([[{ text: 'a', fill: 'pink' }, 'b'], ['c', { text: 'd', fill: 'blue' }]]);
    // A row moved: out, then in with its cells (what the table tool sends).
    const rows = rowsOf(start);
    const move: BoardOp[] = [{ op: 'rows', id: TB, at: 0, insert: 0, remove: 1 }, { op: 'rows', id: TB, at: 1, insert: 1, remove: 0, data: [clone(rows[0]) as never] }];
    const moved = applyOps(start, move);
    assert.deepEqual(rowsOf(moved.board), [['c', { text: 'd', fill: 'blue' }], [{ text: 'a', fill: 'pink' }, 'b']]);
    assert.deepEqual(rowsOf(applyOps(moved.board, invertOps(start, move)).board), rows);
    // A column removed and undone.
    const cutOps: BoardOp[] = [{ op: 'cols', id: TB, at: 1, insert: 0, remove: 1 }];
    const cut = applyOps(start, cutOps);
    assert.deepEqual(rowsOf(cut.board), [[{ text: 'a', fill: 'pink' }], ['c']]);
    assert.deepEqual(rowsOf(applyOps(cut.board, invertOps(start, cutOps)).board), rows);
    // A column moved with its data.
    const col = rows.map((row) => clone(row[1]));
    const colMoved = applyOps(start, [{ op: 'cols', id: TB, at: 1, insert: 0, remove: 1 }, { op: 'cols', id: TB, at: 0, insert: 1, remove: 0, data: [col as never] }]);
    assert.deepEqual(rowsOf(colMoved.board), [['b', { text: 'a', fill: 'pink' }], [{ text: 'd', fill: 'blue' }, 'c']]);
  });

  test('the diff’s Undo puts the colours back, and the ledger counts a colour change as restyled', () => {
    const a = tableBoard([['a', 'b']]);
    const b = applyOps(a, [cells([0, 0, { text: 'a', fill: 'green' }])]).board;
    assert.deepEqual(applyOps(b, invertDiff(a, b)).board, a);
    assert.deepEqual(applyOps(a, invertDiff(b, a)).board, b);
    const [edit] = boardHandEdits(a, b);
    assert.equal(edit?.restyled, 1);
    assert.deepEqual(edit?.text, []);
  });
});

describe('the merge: a cell’s words and its colour are two fields', () => {
  const base = tableBoard([['a', 'b'], ['c', 'd']]);
  const mine = (ops: BoardOp[]): PendingTx[] => [{ id: 'tx1', ops }];

  test('the user colours a cell while the agent rewrites its words: both kept, no clash', () => {
    const theirs = applyOps(base, [cells([0, 1, 'agent words'])]).board;
    const result = rebase(base, theirs, mine([cells([0, 1, { text: 'b', fill: 'yellow' }])]));
    assert.deepEqual(result.clashes, []);
    assert.deepEqual(rowsOf(result.board)[0]?.[1], { text: 'agent words', fill: 'yellow' });
    // The other way round: the agent colours, the user types.
    const coloured = applyOps(base, [cells([1, 0, { text: 'c', fill: 'blue' }])]).board;
    const typed = rebase(base, coloured, mine([cells([1, 0, 'user words'])]));
    assert.deepEqual(typed.clashes, []);
    assert.deepEqual(rowsOf(typed.board)[1]?.[0], { text: 'user words', fill: 'blue' });
  });

  test('both colour the same cell differently: theirs shown, a clash whose Use mine writes the user’s colour', () => {
    const theirs = applyOps(base, [cells([0, 0, { text: 'agent', fill: 'pink' }])]).board;
    const result = rebase(base, theirs, mine([cells([0, 0, { text: 'a', fill: 'green' }])]));
    assert.equal(result.clashes.length, 1);
    assert.equal(result.clashes[0]?.kind, 'cells');
    assert.deepEqual(rowsOf(result.board)[0]?.[0], { text: 'agent', fill: 'pink' });
    const back = applyOps(result.board, useMineOps(result.clashes)).board;
    assert.deepEqual(rowsOf(back)[0]?.[0], { text: 'agent', fill: 'green' }, 'Use mine brings the colour back and keeps the agent’s words');
    // The same colour on both sides is no clash.
    const same = rebase(base, applyOps(base, [cells([0, 0, { text: 'a', fill: 'green' }])]).board, mine([cells([0, 0, { text: 'a', fill: 'green' }])]));
    assert.deepEqual(same.clashes, []);
  });

  test('the user clears a colour the agent changed: a clash, never a silent loss', () => {
    const coloured = tableBoard([[{ text: 'a', fill: 'blue' }, 'b']]);
    const theirs = applyOps(coloured, [cells([0, 0, { text: 'a', fill: 'pink' }])]).board;
    const result = rebase(coloured, theirs, mine([cells([0, 0, 'a'])]));
    assert.equal(result.clashes.length, 1);
    assert.deepEqual(rowsOf(applyOps(result.board, useMineOps(result.clashes)).board)[0]?.[0], 'a');
  });

  test('both change the words: the old clash, with the user’s colour kept in the merge', () => {
    const theirs = applyOps(base, [cells([0, 0, 'agent'])]).board;
    const result = rebase(base, theirs, mine([cells([0, 0, { text: 'user', fill: 'green' }])]));
    assert.equal(result.clashes.length, 1);
    assert.deepEqual(rowsOf(result.board)[0]?.[0], { text: 'agent', fill: 'green' }, 'the colour, which nobody else changed, is kept');
    assert.deepEqual(rowsOf(applyOps(result.board, useMineOps(result.clashes)).board)[0]?.[0], { text: 'user', fill: 'green' });
  });

  test('the agent removes the row: the user’s pending colour drops with the table clash, Use mine offered', () => {
    const theirs = applyOps(base, [{ op: 'rows', id: TB, at: 0, insert: 0, remove: 1 }]).board;
    const result = rebase(base, theirs, mine([cells([0, 1, { text: 'b', fill: 'yellow' }])]));
    assert.deepEqual(result.ops, []);
    assert.equal(result.clashes.length, 1);
    assert.equal(result.clashes[0]?.kind, 'cells');
    assert.deepEqual(result.dropped.map((entry) => entry.reason), ['clash']);
  });

  test('after the user’s own row removal, their change is read at the user’s cell, not at the old index (seed 386)', () => {
    const three = tableBoard([['h', 'h', 'h'], ['a', null, 'b'], [null, 'x', 4]]);
    // The agent colours row 2's last cell; the user removes row 2 and colours what is now row 2's last cell (the 4).
    const theirs = applyOps(three, [cells([1, 2, { text: 'b', fill: 'pink' }])]).board;
    const result = rebase(three, theirs, [
      { id: 'tx1', ops: [{ op: 'rows', id: TB, at: 1, insert: 0, remove: 1 }] },
      { id: 'tx2', ops: [cells([1, 2, { text: '4', fill: 'pink' }])] },
    ]);
    assert.deepEqual(result.clashes, []);
    assert.deepEqual(rowsOf(result.board), [['h', 'h', 'h'], [null, 'x', { text: '4', fill: 'pink' }]], 'the user’s colour is on the user’s cell');
    // And an agent change that lands on the user's cell after the shift is merged, not written over.
    const agentOnShifted = applyOps(three, [cells([2, 2, { text: '4', fill: 'blue' }])]).board;
    const merged = rebase(three, agentOnShifted, [
      { id: 'tx1', ops: [{ op: 'rows', id: TB, at: 1, insert: 0, remove: 1 }] },
      { id: 'tx2', ops: [cells([1, 2, 'forty'])] },
    ]);
    assert.deepEqual(merged.clashes, []);
    assert.deepEqual(rowsOf(merged.board)[1]?.[2], { text: 'forty', fill: 'blue' });
  });

  test('mergeCell on its own: parts kept, clashes named, nothing to write when the cell already says it', () => {
    assert.deepEqual(mergeCell({ before: 'a', now: 'b', after: { text: 'a', fill: 'gray' } }), { keep: { text: 'b', fill: 'gray' }, useMine: undefined });
    assert.deepEqual(mergeCell({ before: 'a', now: { text: 'a', fill: 'pink' }, after: { text: 'a', fill: 'gray' } }), { keep: undefined, useMine: { text: 'a', fill: 'gray' } });
    // A number given a colour by the other side still counts as the same words.
    assert.deepEqual(mergeCell({ before: 5, now: { text: '5', fill: 'blue' }, after: 6 }), { keep: { text: '6', fill: 'blue' }, useMine: undefined });
    assert.deepEqual(mergeCell({ before: 'a', now: 'z', after: 'z' }), { keep: undefined, useMine: undefined });
  });
});

describe('two writers on one coloured table, seeded', () => {
  const SEEDS = Number(process.env.DC_SEEDS ?? 300);
  const WORDS = ['a', 'b', 'plan', 7, 12, null, ''];

  /** A random edit of one table: words (keeping the cell's colour, as the editor does), a colour, rows and columns. */
  const tableOps = (start: BoardFile, seed: number, count: number): BoardOp[] => {
    const random = rng(seed);
    let current = start;
    const out: BoardOp[] = [];
    for (let n = 0; n < count; n += 1) {
      const rows = rowsOf(current);
      const height = rows.length;
      const width = rows[0]?.length ?? 0;
      const roll = random();
      let op: BoardOp | null = null;
      if (roll < 0.4 && height > 0 && width > 0) {
        const r = int(random, 0, height - 1);
        const c = int(random, 0, width - 1);
        op = cells([r, c, withCellContent(rows[r]?.[c] as never, pick(random, WORDS) as never)]);
      } else if (roll < 0.8 && height > 0 && width > 0) {
        const r0 = int(random, 0, height - 1);
        const c0 = int(random, 0, width - 1);
        const fill = random() < 0.2 ? null : pick(random, BLOCK_COLOURS);
        op = cellFillOps({ id: TB, rows }, { r0, c0, r1: Math.min(height - 1, r0 + int(random, 0, 1)), c1: Math.min(width - 1, c0 + int(random, 0, 1)) }, fill)[0] ?? null;
      } else if (roll < 0.9 && height > 1) op = { op: 'rows', id: TB, at: int(random, 0, height - 1), insert: 0, remove: 1 };
      else if (width > 1) op = { op: 'cols', id: TB, at: int(random, 0, width - 1), insert: 0, remove: 1 };
      if (op === null) continue;
      out.push(op);
      current = applyOps(current, [op]).board;
    }
    return out;
  };

  test('every colour and word the user set is in the merge, or theirs, or listed as a clash whose Use mine brings it back', () => {
    let merged = 0;
    let clashed = 0;
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const random = rng(seed);
      const start = Array.from({ length: int(random, 2, 4) }, () => Array.from({ length: 3 }, () => (random() < 0.4 ? { text: 'x', fill: pick(random, BLOCK_COLOURS) } : pick(random, WORDS))));
      const base = tableBoard(start);
      const theirs = applyOps(base, tableOps(base, seed * 31, int(random, 1, 4))).board;
      const userOps = tableOps(base, seed * 17, int(random, 1, 4));
      const mineBoard = applyOps(base, userOps).board;
      const result = rebase(base, theirs, [{ id: 'tx', ops: userOps }]);
      // Every board on the way is one the file's rules accept, and the merge is theirs plus the kept ops.
      assert.ok(parseBoard(serializeBoard(result.board)).ok, `seed ${seed}`);
      assert.deepEqual(applyOps(theirs, result.ops).skipped, [], `seed ${seed}`);
      assert.ok(jsonEqual(applyOps(theirs, result.ops).board, result.board), `seed ${seed}`);
      if (result.clashes.length > 0) {
        clashed += 1;
        continue;
      }
      // No clash: where the table kept the user's shape, each part of each cell the user changed is the user's or theirs.
      const b = rowsOf(base);
      const m = rowsOf(mineBoard);
      const t = rowsOf(theirs);
      const f = rowsOf(result.board);
      if (JSON.stringify(m.map((row) => row.length)) !== JSON.stringify(f.map((row) => row.length)) || m.length !== b.length || t.length !== b.length || (m[0]?.length ?? 0) !== (b[0]?.length ?? 0)) continue;
      m.forEach((row, r) =>
        row.forEach((cell, c) => {
          const before = b[r]?.[c];
          const now = f[r]?.[c];
          const theirsCell = t[r]?.[c];
          if (!jsonEqual(cellFill(before), cellFill(cell))) assert.ok(cellFill(now) === cellFill(cell) || cellFill(now) === cellFill(theirsCell), `seed ${seed}: colour of [${r}][${c}]`);
          if (!jsonEqual(withCellFill(before as never, null), withCellFill(cell as never, null))) {
            const words = (value: unknown): string => String(withCellFill(value as never, null) ?? '');
            assert.ok(words(now) === words(cell) || words(now) === words(theirsCell), `seed ${seed}: words of [${r}][${c}]`);
          }
        }),
      );
      merged += 1;
    }
    assert.ok(merged > SEEDS / 10 && clashed > SEEDS / 20, `the runs met merges (${merged}) and clashes (${clashed})`);
  });

  test('Use mine on a cell clash writes the user’s colour back over theirs', () => {
    let checked = 0;
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const random = rng(seed + 7_000);
      const base = tableBoard([['a', 'b', 'c'], ['d', 'e', 'f']]);
      const r = int(random, 0, 1);
      const c = int(random, 0, 2);
      const mineFill = pick(random, BLOCK_COLOURS);
      const theirFill = pick(random, BLOCK_COLOURS.filter((name) => name !== mineFill));
      const theirs = applyOps(base, [...(random() < 0.5 ? [cells([r, c, 'agent'])] : []), cells([r, c, withCellFill((random() < 0.5 ? 'agent' : rowsOf(base)[r]?.[c]) as never, theirFill)])]).board;
      const result = rebase(base, theirs, [{ id: 'tx', ops: [cells([r, c, withCellFill(rowsOf(base)[r]?.[c] as never, mineFill)])] }]);
      assert.equal(result.clashes.length, 1, `seed ${seed}`);
      const back = applyOps(result.board, useMineOps(result.clashes)).board;
      assert.equal(cellFill(rowsOf(back)[r]?.[c]), mineFill, `seed ${seed}`);
      assert.deepEqual(withCellFill(rowsOf(back)[r]?.[c] as never, null), withCellFill(rowsOf(theirs)[r]?.[c] as never, null), `seed ${seed}: their words stay`);
      checked += 1;
    }
    assert.equal(checked, SEEDS);
  });
});

describe('the picture', () => {
  type Rect = Extract<ScenePrim, { kind: 'rect' }>;
  const flat = (prims: readonly ScenePrim[]): ScenePrim[] => prims.flatMap((prim) => (prim.kind === 'group-clip' ? [prim, ...flat(prim.prims)] : [prim]));
  const scene = (item: Record<string, unknown>, look = lightLook) => {
    const built = buildItem({ id: TB, type: 'table', x: 0, y: 0, w: 240, h: 80, ...item } as BoardItem, { look, frameOf: () => undefined });
    assert.ok(built);
    return flat(built.prims);
  };
  const textPaint = (prims: ScenePrim[], words: string): string | undefined => {
    for (const prim of prims) if (prim.kind === 'text' && prim.layout.lines.some((line) => line.spans.map((span) => span.text).join('') === words)) return String(prim.paint);
    return undefined;
  };

  test('a fill is drawn behind its cell in the palette colour, with the ink the palette picks for it, in both schemes', () => {
    for (const [look, scheme] of [[lightLook, 'light'], [darkLook, 'dark']] as const) {
      const prims = scene({ rows: [[{ text: 'Go', fill: 'purple' }, 'b'], ['c', 'd']] }, look);
      const fill = BOARD_PALETTES[scheme].block.purple.fill;
      const rects = prims.filter((prim): prim is Rect => prim.kind === 'rect' && prim.fill === fill);
      assert.equal(rects.length, 1, scheme);
      assert.deepEqual([rects[0]?.x, rects[0]?.y, rects[0]?.w, rects[0]?.h], [0, 0, 120, 40]);
      const ink = textPaint(prims, 'Go');
      assert.equal(ink, look.inkOn(fill));
      assert.ok(hexContrast(String(ink), fill) >= 4.5, `${scheme}: the words pass 4.5:1 on purple`);
      // The fill is under the words: its rect comes before the cell's text.
      assert.ok(prims.indexOf(rects[0] as Rect) < prims.findIndex((prim) => prim.kind === 'text'));
    }
  });

  test('every block colour with its picked ink passes 4.5:1 in both schemes (no new check rule is needed)', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const look = scheme === 'light' ? lightLook : darkLook;
      for (const name of BLOCK_COLOURS) {
        const fill = BOARD_PALETTES[scheme].block[name].fill;
        assert.ok(hexContrast(String(look.inkOn(fill)), fill) >= 4.5, `${scheme} ${name}`);
      }
    }
  });

  test('an explicit fill wins over the heat colour in its cell; heat still colours the others', () => {
    const prims = scene({ rows: [[1, { text: '9', fill: 'yellow' }, 5]], heat: { axis: 'row', index: 0, scale: 'green-red' }, w: 360, h: 40 });
    const yellow = BOARD_PALETTES.light.block.yellow.fill;
    const inCell = (x0: number) => prims.filter((prim): prim is Rect => prim.kind === 'rect' && prim.x === x0 && prim.w === 120 && typeof prim.fill === 'string');
    const middle = inCell(120);
    assert.equal(middle[middle.length - 1]?.fill, yellow, 'the last paint in the cell is the fill');
    assert.equal(textPaint(prims, '9'), lightLook.inkOn(yellow));
    assert.ok(inCell(0).length >= 1 && inCell(240).length >= 1, 'heat still on the number cells around it');
  });

  test('a name off the list draws nothing, and forced colours draw no fills', () => {
    const hostile = scene({ rows: [[{ text: 'x', fill: 'red;background:url(evil)' }, { text: 'y', fill: '#ff0000' }]] });
    const extra = hostile.filter((prim) => prim.kind === 'rect' && prim.w === 120);
    assert.deepEqual(extra, []);
    for (const prim of hostile) assert.ok(!JSON.stringify(prim).includes('evil') && !JSON.stringify(prim).includes('#ff0000'));
    const forced = scene({ rows: [[{ text: 'x', fill: 'green' }]] }, { ...lightLook, edge: '#000000' });
    assert.deepEqual(forced.filter((prim) => prim.kind === 'rect' && prim.fill === BOARD_PALETTES.light.block.green.fill), []);
  });
});

describe('the clipboard', () => {
  test('text out has the words only; a whole table copied as a board fragment keeps its colours', () => {
    const rows = [[{ text: '=SUM(A1)', fill: 'green' }, 'b']];
    assert.equal(toSafeTsv(rows as never), "'=SUM(A1)\tb\n");
    const fragment = parseFragment(JSON.stringify({ schema: BOARD_FRAGMENT_SCHEMA, items: [{ id: TB, type: 'table', rows }], topics: [], assets: [], source: null }));
    assert.ok(fragment.ok);
    assert.deepEqual(fragment.fragment.items[0]?.rows, rows);
  });

  test('a spreadsheet paste brings no colour, and the cells it lands on keep theirs', () => {
    const table = { id: TB, rows: [[{ text: 'old', fill: 'pink' }, 'b']] as never };
    const { ops } = pasteOps(table, { r: 0, c: 0 }, { rows: [['new', '5']], cut: false });
    assert.deepEqual(ops, [cells([0, 0, { text: 'new', fill: 'pink' }], [0, 1, 5])]);
    // The same words over a coloured cell change nothing.
    assert.deepEqual(pasteOps(table, { r: 0, c: 0 }, { rows: [['old']], cut: false }).ops, []);
  });
});

test('tableCell reads a cell or undefined, never through a prototype', () => {
  const item = { rows: [['a']] } as unknown as BoardItem;
  assert.equal(tableCell(item, 0, 0), 'a');
  assert.equal(tableCell(item, 1, 0), undefined);
  assert.equal(tableCell(null, 0, 0), undefined);
});
