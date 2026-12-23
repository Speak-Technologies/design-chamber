// The guard's rules for a board (documentation/specs/phase-5-watch.md, part 5): what the merge does when the agent had
// already read the user's edits, which `rebase` alone gets wrong.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { boardAdapter, boardEditOf, type BoardEdit } from '../../../src/service/guard/board-adapter.ts';
import { applyOps } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import type { BoardFile, BoardOp } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { BOARD_ITEMS_MAX } from '../../../src/shared/limits.ts';

type Obj = Record<string, unknown>;
const board = (...items: Obj[]): BoardFile => {
  const result = parseBoard(JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'Ideas', items }] }));
  assert.ok(result.ok);
  return result.board;
};
const note = (id: string, text: string, more: Obj = {}): Obj => ({ id, type: 'sticky', x: 0, y: 0, w: 200, h: 200, text, ...more });
const table = (rows: unknown[][]): Obj => ({ id: 'tb_1', type: 'table', x: 0, y: 0, rows });
let n = 0;
/** The user's saves in order, held; and the board they left. */
const hold = (start: BoardFile, ...saves: BoardOp[][]): { held: BoardEdit[]; now: BoardFile } => {
  let now = start;
  let held: BoardEdit[] = [];
  for (const ops of saves) {
    n += 1;
    const edit = boardEditOf(`e_${String(n).padStart(8, '0')}`, n, now, ops);
    if (edit !== null) held = boardAdapter.fold(held, edit);
    now = applyOps(now, ops).board;
  }
  return { held, now };
};
const merge = (theirs: BoardFile, held: BoardEdit[]) => {
  const result = boardAdapter.apply(serializeBoard(theirs), held);
  const text = result.text ?? serializeBoard(theirs);
  const after = parseBoard(text);
  assert.ok(after.ok);
  return { ...result, items: (after.board.pages[0]?.items ?? []) as unknown as Obj[] };
};
const rowsOf = (items: Obj[]): unknown => items.find((item) => item.id === 'tb_1')?.rows;

test('a note the user added and the agent then changed stays one note, with the user’s text', () => {
  const { held, now } = hold(board(), [{ op: 'add', page: 'pg_1', item: note('st_u', 'Mine') as never }]);
  const theirs = applyOps(now, [{ op: 'set', id: 'st_u', props: { text: 'Agent' } }, { op: 'add', page: 'pg_1', item: note('st_a', 'New') as never }]).board;
  const { items } = merge(theirs, held);
  assert.deepEqual(items.map((item) => [item.id, item.text]), [['st_u', 'Mine'], ['st_a', 'New']]);
});

test('an agent’s save that holds the user’s edits already writes nothing', () => {
  const { held, now } = hold(board(note('st_1', 'Was')), [{ op: 'set', id: 'st_1', props: { text: 'Mine' } }, { op: 'add', page: 'pg_1', item: note('st_u', 'Mine') as never }]);
  const { text, kept } = merge(applyOps(now, [{ op: 'add', page: 'pg_1', item: note('st_a', 'New') as never }]).board, held);
  assert.equal(text, null);
  assert.deepEqual(kept, []);
});

test('a row the user inserted is never inserted twice, whichever copy the agent saved from', () => {
  const start = board(table([['a', 'b'], ['c', 'd']]));
  const { held, now } = hold(start, [{ op: 'rows', id: 'tb_1', at: 1, insert: 1, remove: 0, data: [['mine', 'row']] }]);
  const want = [['a', 'b'], ['mine', 'row'], ['c', 'd']];
  assert.deepEqual(rowsOf(merge(applyOps(now, [{ op: 'add', page: 'pg_1', item: note('st_a', 'New') as never }]).board, held).items), want);
  assert.deepEqual(rowsOf(merge(applyOps(start, [{ op: 'add', page: 'pg_1', item: note('st_a', 'New') as never }]).board, held).items), want);
  const wrote = applyOps(now, [{ op: 'cells', id: 'tb_1', cells: [{ r: 1, c: 0, value: 'agent' }, { r: 2, c: 1, value: 'agent' }] }]).board;
  assert.deepEqual(rowsOf(merge(wrote, held).items), [['a', 'b'], ['mine', 'row'], ['c', 'agent']]);
});

test('a table that fits neither shape is lost, said, and left as the agent has it', () => {
  const { held } = hold(board(table([['a', 'b'], ['c', 'd']])), [{ op: 'rows', id: 'tb_1', at: 1, insert: 1, remove: 0 }]);
  const theirs = board(table([['x'], ['y'], ['z'], ['q'], ['w']]));
  const { items, lost } = merge(theirs, held);
  assert.deepEqual(rowsOf(items), [['x'], ['y'], ['z'], ['q'], ['w']]);
  assert.deepEqual(lost.map((one) => one.key), ['item:tb_1']);
});

test('what the agent added this turn and the user then removed stays removed', () => {
  const start = board(note('st_1', 'Was'));
  const first = hold(start, [{ op: 'set', id: 'st_1', props: { text: 'Mine' } }]);
  const withAgents = applyOps(first.now, [{ op: 'add', page: 'pg_1', item: note('st_a', 'New') as never }]).board;
  const edit = boardEditOf('e_removeagent', 99, withAgents, [{ op: 'remove', id: 'st_a' }]);
  assert.ok(edit !== null);
  const { items } = merge(withAgents, boardAdapter.fold(first.held, edit));
  assert.deepEqual(items.map((item) => item.id), ['st_1']);
});

test('one thing typed in ten times is one held edit, and comes back whole from held.json', () => {
  const { held } = hold(board(note('st_1', 'Was')), ...Array.from({ length: 10 }, (_, k): BoardOp[] => [{ op: 'set', id: 'st_1', props: { text: `Mine ${k}` } }]));
  assert.equal(held.length, 1);
  const { json, blob } = boardAdapter.toJson(held[0] as BoardEdit);
  assert.deepEqual(boardAdapter.fromJson(JSON.parse(JSON.stringify(json)), blob), held[0]);
  assert.equal(boardAdapter.fromJson({ ...json, ops: [{ op: 'set', id: 'st_1' }] }, blob), null);
  assert.equal(boardAdapter.fromJson({ ...json, id: '../x' }, blob), null);
});

test('only the two files are ever named', () => {
  for (const rel of ['board.json', 'drawings.json']) assert.equal(boardAdapter.names(rel), rel);
  for (const rel of ['../board.json', 'x/board.json', 'design.json', '/etc/passwd', '']) assert.equal(boardAdapter.names(rel), null);
});

const pages = (...list: [string, Obj[]][]): BoardFile => {
  const result = parseBoard(JSON.stringify({ schema: 'design-chamber/board@1', pages: list.map(([id, items]) => ({ id, title: `Page ${id}`, items })) }));
  assert.ok(result.ok);
  return result.board;
};
const placeOf = (text: string | null, id: string): string | undefined => {
  const after = parseBoard(text ?? '');
  return after.ok ? after.board.pages.find((page) => page.items.some((item) => item.id === id))?.id : undefined;
};

test('a note the user moved to another page and the agent deleted is back there; when that page is gone too the line names it', () => {
  const start = pages(['pg_1', [note('st_1', 'Moved')]], ['pg_2', []]);
  const { held } = hold(start, [{ op: 'move-to-page', id: 'st_1', page: 'pg_2' }]);
  const back = boardAdapter.apply(serializeBoard(pages(['pg_1', []], ['pg_2', []])), held);
  assert.equal(placeOf(back.text, 'st_1'), 'pg_2');
  assert.deepEqual(back.lost, []);
  assert.deepEqual(back.kept.map((one) => one.what.words), ['Moved']);
  const gone = boardAdapter.apply(serializeBoard(pages(['pg_1', []])), held);
  assert.deepEqual(gone.lost.map((one) => [one.key, one.what.where, one.what.words]), [['item:st_1', 'Page pg_2', 'Moved']]);
});

test('on a full board the line about a note that found no room says which one', () => {
  const many = (from: number, count: number): Obj[] => Array.from({ length: count }, (_, k) => note(`st_${from + k}`, 'Agent'));
  const { held } = hold(pages(['pg_1', many(0, 10)]), [{ op: 'add', page: 'pg_1', item: note('st_u', 'No room for me') as never }]);
  const { text, lost } = boardAdapter.apply(serializeBoard(pages(['pg_1', many(0, BOARD_ITEMS_MAX)])), held);
  assert.equal(text, null);
  assert.deepEqual(lost.map((one) => one.what), [{ kind: 'item', where: 'Page pg_1', words: 'No room for me' }]);
});

test('what went with a page is named, and everything held can be named with no file at all', () => {
  const before = serializeBoard(pages(['pg_1', []], ['pg_2', [note('st_u', 'Mine')]]));
  assert.deepEqual(boardAdapter.gone(before, serializeBoard(pages(['pg_1', []]))), ['page:pg_2', 'item:st_u']);
  const { held } = hold(board(note('st_1', 'Was')), [{ op: 'remove', id: 'st_1' }, { op: 'add', page: 'pg_1', item: note('st_u', 'Mine') as never }]);
  assert.deepEqual(boardAdapter.lose(held).map((one) => one.what.words), ['Was', 'Mine']);
});

test('a page move that is in the agent’s file already is not made again at every save; a bring to front still is', () => {
  const start = pages(['pg_1', [note('st_1', 'Moved'), note('st_2', 'Front'), note('st_3', 'Last')]], ['pg_2', [note('st_4', 'There')]]);
  const more = (at: BoardFile, id: string): BoardFile => applyOps(at, [{ op: 'add', page: 'pg_2', item: note(id, 'New') as never }]).board;
  const order = (at: string | null, page: number): string[] => {
    const after = parseBoard(at ?? '');
    return after.ok ? (after.board.pages[page]?.items ?? []).map((item) => item.id as string) : [];
  };
  const moved = hold(start, [{ op: 'move-to-page', id: 'st_1', page: 'pg_2' }]);
  let now = moved.now;
  for (const id of ['st_a', 'st_b', 'st_c']) {
    now = more(now, id);
    assert.equal(boardAdapter.apply(serializeBoard(now), moved.held).text, null, id);
  }
  // From the copy before the move, the move is made.
  assert.equal(placeOf(boardAdapter.apply(serializeBoard(more(start, 'st_a')), moved.held).text, 'st_1'), 'pg_2');

  const front = hold(start, [{ op: 'move-to-page', id: 'st_1', page: 'pg_2' }], [{ op: 'z', id: 'st_2', index: 1 }]);
  assert.deepEqual(order(serializeBoard(front.now), 0), ['st_3', 'st_2']);
  const old = applyOps(start, [{ op: 'move-to-page', id: 'st_1', page: 'pg_2' }]).board;
  assert.deepEqual(order(boardAdapter.apply(serializeBoard(more(old, 'st_a')), front.held).text, 0), ['st_3', 'st_2']);
});
