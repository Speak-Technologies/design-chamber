// QA of WP-W7 and WP-W8: a counter follows its section through a copy, what a hostile drawing can put in an export, and
// what a merge does when a checklist is ticked while the agent writes to it.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { copyItems, duplicateItems, pasteItems } from '../../../src/guest/whiteboard/clipboard.ts';
import { drawPage } from '../../../src/service/whiteboard/export/sheets.ts';
import { applyOps } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import { rebase, renameOp } from '../../../src/shared/board/rebase.ts';
import { darkLook, lightLook } from '../../../src/shared/board/scene/look.ts';
import { sceneToSvg, SVG_ATTRIBUTES, SVG_ELEMENTS } from '../../../src/shared/board/scene/svg-backend.ts';
import type { BoardFile, BoardItem } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { counterReading } from '../../../src/shared/board/widgets.ts';
import { duplicateOps } from '../../../src/ui/model/board/tools/item-ops.ts';
import { toggleTaskOps } from '../../../src/ui/model/board/widget-model.ts';

const board = (items: unknown[]): BoardFile => {
  const parsed = parseBoard(JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'p1', title: 'One', items }] }));
  assert.ok(parsed.ok, JSON.stringify(parsed));
  return parsed.board;
};
const VOTES = [
  { id: 'sec', type: 'section', title: 'Votes', x: 0, y: 0, w: 600, h: 400 },
  { id: 's1', type: 'sticky', x: 20, y: 60, w: 100, h: 100, in: 'sec' },
  { id: 'c1', type: 'widget', widget: 'counter', x: 300, y: 60, w: 240, h: 160, in: 'sec', section: 'sec' },
];
const jsonOf = (copy: ReturnType<typeof copyItems>): string => {
  assert.ok(copy.ok);
  return copy.copy.json;
};
const only = (items: readonly BoardItem[], what: (item: BoardItem) => boolean): BoardItem => {
  const found = items.filter(what);
  assert.equal(found.length, 1);
  return found[0] as BoardItem;
};

test('a section pasted with the counter that counts it: the copy counts the copy', () => {
  const from = board(VOTES);
  const copy = copyItems(from, ['sec'], null);
  const pasted = pasteItems(from, 'p1', jsonOf(copy), { at: { x: 1000, y: 0 } });
  assert.ok(pasted.ok);
  const after = applyOps(from, pasted.ops).board.pages[0]?.items ?? [];
  const section = only(after, (item) => item.type === 'section' && item.id !== 'sec');
  const counter = only(after, (item) => item.type === 'widget' && item.id !== 'c1') as BoardItem & { section?: string };
  assert.equal(counter.section, section.id);
});

test('a section duplicated with its counter: the copy counts the copy', () => {
  const from = board(VOTES);
  const made = duplicateItems(from, ['sec']);
  assert.ok(made.ok);
  const after = applyOps(from, made.ops).board.pages[0]?.items ?? [];
  const section = only(after, (item) => item.type === 'section' && item.id !== 'sec');
  const counter = only(after, (item) => item.type === 'widget' && item.id !== 'c1') as BoardItem & { section?: string };
  assert.equal(counter.section, section.id);
});

test('the duplicate tool: the copy counts the copy', () => {
  const page = board(VOTES).pages[0];
  assert.ok(page);
  const made = duplicateOps(page, ['sec'], { dx: 700, dy: 0 }, (id) => page.items.some((item) => item.id === id)) as { ops: { op: string; item?: Record<string, unknown> }[] };
  const added = made.ops.flatMap((op) => (op.item === undefined ? [] : [op.item]));
  assert.equal(added.find((item) => item.type === 'widget')?.section, added.find((item) => item.type === 'section')?.id);
});

test('pasted on another board, a counter still counts the section that came along', () => {
  const copy = copyItems(board(VOTES), ['sec'], null);
  const other = board([{ id: 'sec', type: 'sticky', x: 0, y: 0 }]);
  const pasted = pasteItems(other, 'p1', jsonOf(copy), { at: { x: 1000, y: 0 } });
  assert.ok(pasted.ok);
  const after = applyOps(other, pasted.ops).board.pages[0]?.items ?? [];
  assert.equal(counterReading(after, only(after, (item) => item.type === 'widget')).count, 1);
});

test('an add renamed in a merge takes the counters that count it along', () => {
  const op = renameOp(new Map([['sec', 'sec-2']]), { op: 'set', id: 'c1', props: { section: 'sec' } });
  assert.deepEqual(op, { op: 'set', id: 'c1', props: { section: 'sec-2' } });
});

test('a tick while the agent adds a task: nothing of the agent is lost, and the tick is a listed clash', () => {
  const list = { id: 'w', type: 'widget', widget: 'checklist', x: 0, y: 0, tasks: [{ text: 'a' }, { text: 'b' }] };
  const base = board([list]);
  const theirs = board([{ ...list, tasks: [...list.tasks, { text: 'c' }] }]);
  const item = base.pages[0]?.items[0];
  assert.ok(item);
  const merged = rebase(base, theirs, [{ id: 't', ops: toggleTaskOps(item, 0) }]);
  assert.deepEqual((merged.board.pages[0]?.items[0] as unknown as { tasks: unknown }).tasks, [...list.tasks, { text: 'c' }]);
  assert.equal(merged.clashes.length, 1);
  assert.deepEqual(merged.clashes[0]?.keys, ['tasks']);
});

test('an export draws the counter over the whole page, and a hostile drawing brings nothing but fixed tags and attributes', () => {
  const hostile = {
    id: 'art', type: 'illustration', x: 5, y: 5, class: 'x', style: 'background:url(http://x.test)', onclick: 'alert(1)',
    layers: [{ name: '"><script>alert(1)</script>', visible: true, style: 'x', recolor: 'blue', paths: [{ d: 'M0 0 L9 9', fill: 'yellow', stroke: '#ff0000', width: 3, href: 'javascript:1', filter: 'url(#x)', transform: 'scale(9)' }] }],
  };
  const file = board([...VOTES, hostile, { id: 'w', type: 'widget', widget: 'checklist', x: 0, y: 600, title: '<img src=x onerror=1>', tasks: [{ text: '</text><script>1</script>', done: true, onload: 'x' }] }]);
  for (const look of [lightLook, darkLook]) {
    const drawn = drawPage(file.pages[0] as never, look);
    assert.match(JSON.stringify(drawn.scene.items.find((node) => node.id === 'c1')?.prims), /"text":"1"/);
    const svg = sceneToSvg(drawn.scene, new Map(), new Map());
    const tags = [...svg.matchAll(/<([a-zA-Z]+)((?:\s+[\w:-]+="[^"]*")*)\s*\/?>/g)];
    for (const [, tag, attributes] of tags) {
      assert.ok((SVG_ELEMENTS as readonly string[]).includes(tag ?? ''), tag);
      for (const [, name] of (attributes ?? '').matchAll(/([\w:-]+)="/g)) assert.ok((SVG_ATTRIBUTES as readonly string[]).includes(name ?? ''), name);
    }
    assert.equal(svg.split('<').length - 1, tags.length + (svg.match(/<\//g) ?? []).length);
    assert.doesNotMatch(svg, /x\.test|javascript:|scale\(9\)/);
  }
});

test('a drawing with junk keys is moved, resized and undone with every key intact', () => {
  const art = { id: 'art', type: 'illustration', x: 5, y: 5, w: 20, h: 20, layers: [{ name: 'a', visible: true, z: { deep: [1] }, paths: [{ d: 'M0 0L9 9', note: 'kept' }] }], extra: 'kept' };
  const file = board([art]);
  const moved = applyOps(file, [{ op: 'set', id: 'art', props: { x: 50, w: 40 } }]).board;
  const back = applyOps(moved, [{ op: 'set', id: 'art', props: { x: 5, w: 20 } }]).board;
  const read = (b: BoardFile): unknown => (JSON.parse(serializeBoard(b)) as BoardFile).pages[0]?.items[0];
  assert.deepEqual(read(moved), { ...art, x: 50, w: 40 });
  assert.deepEqual(read(back), art);
});

test('a poll that is moved keeps the rest of its data', () => {
  const poll = { id: 'w', type: 'widget', widget: 'poll', x: 0, y: 0, options: [{ a: 1 }], tasks: 'x', seconds: -4, title: 9 };
  const moved = applyOps(board([poll]), [{ op: 'set', id: 'w', props: { x: 9 } }]);
  assert.deepEqual((JSON.parse(serializeBoard(moved.board)) as BoardFile).pages[0]?.items[0], { ...poll, x: 9 });
});

test('a sticker is counted and a text is not, each on its own', () => {
  const counter = VOTES[2] as unknown as BoardItem;
  const read = (type: string): number => counterReading([{ id: 'a', type } as unknown as BoardItem], { ...counter, section: undefined } as unknown as BoardItem).count;
  assert.deepEqual(['sticky', 'sticker', 'text', 'emoji', 'dot', 'stroke', 'widget'].map(read), [1, 1, 0, 0, 0, 0, 0]);
});
