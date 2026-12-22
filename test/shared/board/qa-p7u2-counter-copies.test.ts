// QA round 2 of the widgets fix: every way a counter and the section it counts are copied, and what a merge renames.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { copyItems, pasteItems } from '../../../src/guest/whiteboard/clipboard.ts';
import { templateFragment } from '../../../src/service/whiteboard/templates.ts';
import { applyOps } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import { rebase, renameOp } from '../../../src/shared/board/rebase.ts';
import type { BoardFile, BoardItem, BoardOp } from '../../../src/shared/board/schema.ts';
import { counterReading } from '../../../src/shared/board/widgets.ts';
import { duplicateOps } from '../../../src/ui/model/board/tools/item-ops.ts';

const board = (items: unknown[]): BoardFile => {
  const parsed = parseBoard(JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'p1', title: 'One', items }] }));
  assert.ok(parsed.ok, JSON.stringify(parsed));
  return parsed.board;
};
const itemsOf = (file: BoardFile): readonly BoardItem[] => file.pages[0]?.items ?? [];
const field = (item: BoardItem | undefined, key: string): unknown => (item as unknown as Record<string, unknown> | undefined)?.[key];
const counter = (id: string, section: string, inside?: string): object => ({ id, type: 'widget', widget: 'counter', x: 300, y: 60, w: 240, h: 160, section, ...(inside === undefined ? {} : { in: inside }) });
const note = (id: string, inside: string): object => ({ id, type: 'sticky', x: 20, y: 60, w: 100, h: 100, in: inside });
const section = (id: string, inside?: string): object => ({ id, type: 'section', title: id, x: 0, y: 0, w: 600, h: 400, ...(inside === undefined ? {} : { in: inside }) });
// `below` counts the outer one from behind it (lower in the stack); `outer` and `inner` hold a counter each, crossed.
const NESTED = [counter('below', 'outer'), section('outer'), section('inner', 'outer'), note('n1', 'outer'), note('n2', 'inner'), counter('cOut', 'inner', 'outer'), counter('cIn', 'outer', 'inner')];
const paste = (to: BoardFile, from: BoardFile, ids: string[], via: (json: string) => string = (json) => json): { board: BoardFile; ops: BoardOp[] } => {
  const copy = copyItems(from, ids, null);
  assert.ok(copy.ok);
  const made = pasteItems(to, 'p1', via(copy.copy.json), { at: { x: 2000, y: 0 } });
  assert.ok(made.ok);
  return { board: applyOps(to, made.ops).board, ops: made.ops };
};
const read = (file: BoardFile, items: readonly BoardItem[]): number[] => items.filter((item) => item.type === 'widget').map((item) => counterReading(itemsOf(file), item).count);
const fresh = (before: BoardFile, after: BoardFile): BoardItem[] => itemsOf(after).filter((item) => !itemsOf(before).some((old) => old.id === item.id));
/** Removes the copies' notes: only a counter of the copy may change. */
const emptied = (file: BoardFile, copies: BoardItem[]): BoardFile => applyOps(file, copies.filter((item) => item.type === 'sticky').map((item) => ({ op: 'remove', id: item.id }))).board;

test('nested sections with crossed counters: pasted twice, across boards, as a template, and duplicated', () => {
  const from = board(NESTED);
  const elsewhere = board([section('outer'), note('n1', 'outer'), section('inner')]);
  const template = (json: string): string => JSON.stringify(templateFragment(JSON.parse(json)));
  for (const [to, via] of [[from, undefined], [elsewhere, undefined], [from, template], [elsewhere, template]] as const) {
    const one = paste(to, from, ['below', 'outer'], via);
    const two = paste(one.board, from, ['below', 'outer'], via);
    const first = fresh(to, one.board);
    const second = fresh(one.board, two.board);
    assert.deepEqual(read(two.board, first), [2, 1, 2]);
    assert.deepEqual(read(two.board, second), [2, 1, 2]);
    const cut = emptied(two.board, second);
    assert.deepEqual(read(cut, second), [0, 0, 0]);
    assert.deepEqual(read(cut, first), [2, 1, 2]);
  }
  const page = from.pages[0];
  assert.ok(page);
  const after = applyOps(from, duplicateOps(page, ['below', 'outer'], { dx: 9, dy: 9 }, (id) => page.items.some((item) => item.id === id)).ops).board;
  const copies = fresh(from, after);
  assert.deepEqual(read(emptied(after, copies), copies), [0, 0, 0]);
  assert.deepEqual(read(emptied(after, copies), itemsOf(from)), [2, 1, 2]);
});

test('a copy of a copy, and a counter or an inner section copied alone', () => {
  const from = board(NESTED);
  const one = paste(from, from, ['outer']);
  const outer = fresh(from, one.board).find((item) => item.type === 'section' && item.in === undefined);
  assert.ok(outer);
  const two = paste(one.board, one.board, [outer.id]);
  const last = fresh(one.board, two.board);
  assert.deepEqual(read(emptied(two.board, last), last), [0, 0]);
  assert.equal(field(fresh(from, paste(from, from, ['cOut']).board)[0], 'section'), 'inner');
  // The inner section alone: its counter counts the outer one, which stayed.
  assert.equal(field(fresh(from, paste(from, from, ['inner']).board).find((item) => item.type === 'widget'), 'section'), 'outer');
});

test('two people paste the same section at once: mine counts mine, theirs counts theirs, and saving again adds nothing', () => {
  const base = board(NESTED);
  const mine = paste(base, base, ['outer']);
  const theirs = applyOps(paste(base, base, ['outer']).board, [{ op: 'set', id: fresh(base, mine.board)[0]?.id ?? '', props: { x: 5 } }, ...fresh(base, mine.board).slice(1).map((item): BoardOp => ({ op: 'set', id: item.id, props: { x: 5 } }))]).board;
  const merged = rebase(base, theirs, [{ id: 't', ops: mine.ops }]);
  assert.equal(merged.renamed.length, 6);
  const copies = fresh(theirs, merged.board);
  assert.deepEqual(read(emptied(merged.board, copies), copies), [0, 0]);
  assert.deepEqual(read(emptied(merged.board, copies), fresh(base, theirs)), [1, 2].sort());
  assert.deepEqual(rebase(base, merged.board, [{ id: 't', ops: mine.ops }]).ops, []);
});

test('a merge rename leaves an unknown widget and a section the user did not add alone', () => {
  const map = new Map([['a', 'a-2']]);
  const add = (item: object): unknown => {
    const op = renameOp(map, { op: 'add', page: 'p1', item: item as never });
    return op.op === 'add' ? op.item.section : null;
  };
  assert.equal(add({ id: 'w', type: 'widget', widget: 'poll', section: 'a' }), 'a');
  assert.equal(add({ id: 'w', type: 'widget', section: 'a' }), 'a');
  assert.equal(add({ id: 'w', type: 'widget', widget: 'counter', section: 'b' }), 'b');
  assert.equal(add({ id: 'w', type: 'widget', widget: 'counter', section: { a: 1 } as never })?.constructor, Object);

});
