import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { applyOps, invertOps } from '../../../../src/shared/board/ops.ts';
import type { BoardFile, BoardItem, BoardOp, BoardPage } from '../../../../src/shared/board/schema.ts';
import { CONNECTORS, SHAPES, TOOLS } from '../../../../src/ui/whiteboard/chrome/toolbar-model.ts';
import { clickBox, containerFor, dragBox, newItemOps, nextSectionTitle, pageTaken, toolTable, type ToolItem } from '../../../../src/ui/model/board/tools/create.ts';
import { connectorOps, endJson, findConnectTarget, tooShortToKeep } from '../../../../src/ui/model/board/tools/connect.ts';
import { deleteOps, duplicateOps } from '../../../../src/ui/model/board/tools/item-ops.ts';
import { frameOffset } from '../../../../src/ui/model/board/mindmap/geometry.ts';
import { roundUnit } from '../../../../src/ui/model/board/geometry.ts';
import { applyStyleOps, DEFAULT_TOOL_STYLE, rememberStyle } from '../../../../src/ui/model/board/tools/style.ts';
import { parseKeyHint, toolKeyAction, toolKeyTable, type ToolKeyInput } from '../../../../src/ui/model/board/tools/tool-keys.ts';

const key = (over: Partial<ToolKeyInput>): ToolKeyInput => ({ key: '', code: '', shift: false, ctrl: false, meta: false, alt: false, typing: false, composing: false, repeat: false, ...over });

const tool = (id: string, type: string, x: number, y: number, w: number, h: number, z: number, extra: Partial<ToolItem> = {}): ToolItem => ({ id, type, frame: { x, y, w, h, rotation: 0 }, z, locked: false, parent: null, ...extra });

const page = (items: BoardItem[]): BoardPage => ({ id: 'p1', title: 'Page 1', items });
const file = (p: BoardPage): BoardFile => ({ schema: 'design-chamber/board@1', pages: [p] });
/** Apply ops to a one-page board and answer the page (what the doc does). */
const run = (p: BoardPage, ops: readonly BoardOp[]): BoardPage => {
  const result = applyOps(file(p), ops);
  assert.deepEqual(result.skipped, [], 'every operation applies');
  return result.board.pages[0] as BoardPage;
};

describe('tool letters (AD-18, from the toolbar table)', () => {
  test('the spec letters pick the W1 tools', () => {
    const pick = (k: string, shift = false) => toolKeyAction(key({ key: shift ? k.toUpperCase() : k, code: `Key${k.toUpperCase()}`, shift }));
    assert.deepEqual(pick('v'), { kind: 'tool', tool: 'select' });
    assert.deepEqual(pick('h'), { kind: 'tool', tool: 'hand' });
    assert.deepEqual(pick('t'), { kind: 'tool', tool: 'text' });
    assert.deepEqual(pick('s'), { kind: 'tool', tool: 'sticky' });
    assert.deepEqual(pick('f'), { kind: 'tool', tool: 'section' });
    assert.deepEqual(pick('r'), { kind: 'tool', tool: 'shape' }, 'R is the last shape used');
    assert.deepEqual(pick('r', true), { kind: 'tool', tool: 'shape', option: 'rounded' });
    assert.deepEqual(pick('o'), { kind: 'tool', tool: 'shape', option: 'ellipse' });
    assert.deepEqual(pick('d'), { kind: 'tool', tool: 'shape', option: 'diamond' });
    assert.deepEqual(pick('l'), { kind: 'tool', tool: 'connector', option: 'line' });
    assert.deepEqual(pick('l', true), { kind: 'tool', tool: 'connector', option: 'connector' });
    assert.deepEqual(pick('c'), { kind: 'tool', tool: 'comment' });
    assert.deepEqual(pick('a'), { kind: 'ask' });
    assert.deepEqual(pick('m'), { kind: 'tool', tool: 'mindmap' });
    assert.deepEqual(pick('p'), { kind: 'tool', tool: 'draw' });
    assert.deepEqual(pick('e'), { kind: 'tool', tool: 'eraser' });
    // N is not a tool letter, and Stickers has none (it opens its picker).
    for (const letter of ['n', 'g', 'k']) assert.equal(pick(letter), null, letter);
  });

  test('every key the toolbar names in a tooltip works, so the two never disagree', () => {
    for (const def of [...TOOLS, ...SHAPES, ...CONNECTORS]) {
      if (def.key === '') continue;
      const parsed = parseKeyHint(def.key);
      assert.ok(parsed, def.key);
      assert.ok(toolKeyTable().has(`${parsed.shift ? 'shift+' : ''}${parsed.letter}`), `${def.label} (${def.key})`);
    }
  });

  test('never while typing or composing, with a modifier, or on a held key', () => {
    assert.equal(toolKeyAction(key({ key: 's', code: 'KeyS', typing: true })), null);
    assert.equal(toolKeyAction(key({ key: 's', code: 'KeyS', composing: true })), null);
    assert.equal(toolKeyAction(key({ key: 's', code: 'KeyS', ctrl: true })), null);
    assert.equal(toolKeyAction(key({ key: 's', code: 'KeyS', meta: true })), null);
    assert.equal(toolKeyAction(key({ key: 's', code: 'KeyS', alt: true })), null);
    assert.equal(toolKeyAction(key({ key: 's', code: 'KeyS', repeat: true })), null);
  });

  test('a non-Latin layout falls back to the key’s place', () => {
    assert.deepEqual(toolKeyAction(key({ key: 'ы', code: 'KeyS' })), { kind: 'tool', tool: 'sticky' });
  });
});

describe('creating items (one transaction, freeId, default sizes)', () => {
  test('a click makes the default size centred on the point', () => {
    assert.deepEqual(clickBox('sticky', { x: 100, y: 100 }), { x: 0, y: 0, w: 200, h: 200 });
    const shape = clickBox('shape', { x: 0, y: 0 }, 'ellipse');
    assert.ok(shape.w > 0 && shape.h > 0 && shape.x === -shape.w / 2);
  });

  test('a drag draws its box; Shift keeps it square; a tiny drag grows to the minimum away from the start', () => {
    const base = { start: { x: 0, y: 0 }, keepRatio: false, fromCenter: false, threshold: 0, grid: null, candidates: [] } as const;
    assert.deepEqual(dragBox({ ...base, kind: 'shape', now: { x: 120, y: 60 } }).box, { x: 0, y: 0, w: 120, h: 60 });
    assert.deepEqual(dragBox({ ...base, kind: 'shape', now: { x: 120, y: 60 }, keepRatio: true }).box, { x: 0, y: 0, w: 120, h: 120 });
    assert.deepEqual(dragBox({ ...base, kind: 'section', now: { x: -10, y: -10 } }).box, { x: -120, y: -80, w: 120, h: 80 });
    // A sticky is always square.
    const sticky = dragBox({ ...base, kind: 'sticky', now: { x: 300, y: 100 } }).box;
    assert.equal(sticky.w, sticky.h);
  });

  test('the dragged corner snaps to another item’s edge and shows a guide', () => {
    const { box, guides } = dragBox({ kind: 'shape', start: { x: 0, y: 0 }, now: { x: 197, y: 50 }, keepRatio: false, fromCenter: false, threshold: 6, grid: null, candidates: [{ x: 200, y: 300, w: 50, h: 50 }] });
    assert.equal(box.w, 200, 'the right edge snapped to x = 200');
    assert.ok(guides.length > 0);
  });

  test('newItemOps adds one item with a fresh id, the remembered style, inside the section under it', () => {
    const items: BoardItem[] = [{ id: 'sec', type: 'section', x: 0, y: 0, w: 600, h: 400, title: 'Ideas' }, { id: 'sticky_1', type: 'sticky', x: 900, y: 0 }];
    const p = page(items);
    const style = rememberStyle(DEFAULT_TOOL_STYLE, new Set(['sticky']), { color: 'pink' });
    const made = newItemOps({ kind: 'sticky', page: p, box: { x: 40, y: 40, w: 200, h: 200 }, dragged: false, style, items: [tool('sec', 'section', 0, 0, 600, 400, 0), tool('sticky_1', 'sticky', 900, 0, 200, 200, 1)], taken: pageTaken(p) });
    assert.equal(made.id, 'sticky_2');
    assert.equal(made.ops.length, 1);
    assert.deepEqual(made.item, { id: 'sticky_2', type: 'sticky', x: 40, y: 40, w: 200, h: 200, color: 'pink', in: 'sec' });
    const after = run(p, made.ops);
    assert.equal(after.items.length, 3);
    // One undo step takes it away again.
    const undo = invertOps(file(p), made.ops);
    assert.equal(run(after, undo).items.length, 2);
  });

  test('a section drawn around items takes them in and goes under them, in the same transaction', () => {
    const items: BoardItem[] = [
      { id: 'a', type: 'sticky', x: 100, y: 100, w: 100, h: 100 },
      { id: 'b', type: 'sticky', x: 300, y: 100, w: 100, h: 100, lock: true },
      { id: 'c', type: 'sticky', x: 900, y: 900, w: 100, h: 100 },
    ];
    const p = page(items);
    const list = [tool('a', 'sticky', 100, 100, 100, 100, 0), tool('b', 'sticky', 300, 100, 100, 100, 1, { locked: true }), tool('c', 'sticky', 900, 900, 100, 100, 2)];
    const made = newItemOps({ kind: 'section', page: p, box: { x: 50, y: 50, w: 400, h: 300 }, dragged: true, style: DEFAULT_TOOL_STYLE, items: list, taken: pageTaken(p) });
    assert.deepEqual(made.ops[0], { op: 'add', page: 'p1', item: { id: 'section_1', type: 'section', x: 50, y: 50, w: 400, h: 300, title: 'Section 1' }, index: 0 });
    assert.deepEqual(made.ops.slice(1), [{ op: 'set', id: 'a', props: { in: 'section_1' } }], 'the locked item and the one outside stay where they are');
    const after = run(p, made.ops);
    assert.equal(after.items[0]?.id, 'section_1');
  });

  test('section titles count on; sections nest no deeper than three', () => {
    assert.equal(nextSectionTitle(page([{ id: 's', type: 'section', title: 'Section 2' }])), 'Section 3');
    const list = [tool('s1', 'section', 0, 0, 1000, 1000, 0), tool('s2', 'section', 10, 10, 900, 900, 1, { parent: 's1' }), tool('s3', 'section', 20, 20, 800, 800, 2, { parent: 's2' })];
    const table = toolTable(list);
    assert.equal(containerFor(table, 'sticky', { x: 100, y: 100, w: 10, h: 10 }), 's3');
    assert.equal(containerFor(table, 'section', { x: 100, y: 100, w: 10, h: 10 }), null);
  });

  test('ids never clash with what the board has', () => {
    const p = page([{ id: 'shape_1', type: 'shape' }, { id: 'shape_2', type: 'shape' }]);
    const made = newItemOps({ kind: 'shape', shape: 'diamond', page: p, box: { x: 0, y: 0, w: 10, h: 10 }, dragged: true, style: DEFAULT_TOOL_STYLE, items: [], taken: (id) => pageTaken(p)(id) || id === 'shape_3' });
    assert.equal(made.id, 'shape_4');
    assert.equal(made.item.shape, 'diamond');
  });
});

describe('connectors (AD-17)', () => {
  const items = [tool('a', 'sticky', 0, 0, 100, 100, 0), tool('b', 'shape', 300, 0, 100, 100, 1), tool('sec', 'section', -500, -500, 2000, 2000, -1)];

  test('an end near an item snaps to it; near a side’s middle it keeps that side', () => {
    const auto = findConnectTarget({ x: 30, y: 30 }, items, 1);
    assert.equal(auto?.id, 'a');
    assert.equal(auto?.side, 'auto');
    const side = findConnectTarget({ x: 104, y: 52 }, items, 1);
    assert.equal(side?.side, 'right');
    assert.deepEqual(side?.point, { x: 100, y: 50 });
    assert.equal(side?.anchors.length, 4);
    // Out of reach: free. A section only near its edge.
    assert.equal(findConnectTarget({ x: 200, y: 300 }, items, 1), null);
    assert.equal(findConnectTarget({ x: -505, y: 0 }, items, 1)?.id, 'sec');
    // The reach is screen px: zoomed out it covers more board.
    assert.equal(findConnectTarget({ x: 150, y: 50 }, items, 0.2)?.id, 'a');
  });

  test('the item an end starts on is not a target for the other end', () => {
    assert.equal(findConnectTarget({ x: 50, y: 50 }, items, 1, 'a'), null);
  });

  test('ends: attached (auto or fixed) or free', () => {
    const a = findConnectTarget({ x: 30, y: 30 }, items, 1);
    const b = findConnectTarget({ x: 350, y: 1 }, items, 1);
    assert.ok(a && b);
    assert.deepEqual(endJson({ target: a }), { item: 'a' });
    assert.deepEqual(endJson({ target: b }), { item: 'b', side: 'top', at: 0.5 });
    assert.deepEqual(endJson({ point: { x: 1.004, y: 2 } }), { x: 1, y: 2 });
  });

  test('a drag that ends where it began makes no line', () => {
    const a = findConnectTarget({ x: 30, y: 30 }, items, 1);
    const b = findConnectTarget({ x: 350, y: 1 }, items, 1);
    assert.ok(a && b);
    // Still on the start item, or a stub's length from it: nothing. Past that, or on another item: a line.
    assert.equal(tooShortToKeep({ target: a }, { point: { x: 70, y: 70 } }), true);
    assert.equal(tooShortToKeep({ target: a }, { point: { x: 120, y: 50 } }), true);
    assert.equal(tooShortToKeep({ target: a }, { point: { x: 130, y: 50 } }), false);
    assert.equal(tooShortToKeep({ target: a }, { target: a }), true);
    assert.equal(tooShortToKeep({ target: a }, { target: b }), false);
    assert.equal(tooShortToKeep({ point: { x: 0, y: 0 } }, { point: { x: 10, y: 10 } }), true);
    assert.equal(tooShortToKeep({ point: { x: 0, y: 0 } }, { point: { x: 100, y: 0 } }), false);
  });

  test('the connector takes the last connector style and is one add', () => {
    const p = page([{ id: 'a', type: 'sticky', x: 0, y: 0 }, { id: 'b', type: 'sticky', x: 300, y: 0 }]);
    const style = rememberStyle(DEFAULT_TOOL_STYLE, new Set(['connector']), { lineStyle: 'dashed', headStart: 'circle' });
    const made = connectorOps(p, { target: { id: 'a', side: 'auto', at: 0.5, point: { x: 0, y: 0 }, anchors: [], frame: { x: 0, y: 0, w: 1, h: 1, rotation: 0 } } }, { point: { x: 500, y: 0 } }, style.connector, pageTaken(p));
    assert.deepEqual(made.item, { id: 'connector_1', type: 'connector', from: { item: 'a' }, to: { x: 500, y: 0 }, route: 'elbow', heads: { start: 'circle', end: 'arrow' }, line: { style: 'dashed' } });
    assert.equal(run(p, made.ops).items.length, 3);
    // A line is straight with no heads.
    assert.equal(DEFAULT_TOOL_STYLE.line.route, 'straight');
    assert.equal(DEFAULT_TOOL_STYLE.line.end, 'none');
  });
});

describe('delete and duplicate (one transaction each)', () => {
  const p = page([
    { id: 's', type: 'section', x: 0, y: 0, w: 500, h: 500 },
    { id: 'a', type: 'sticky', x: 10, y: 10, in: 's', text: 'hi' },
    { id: 'b', type: 'sticky', x: 300, y: 10, in: 's' },
    { id: 'c', type: 'connector', from: { item: 'a' }, to: { item: 'b' } },
    { id: 'd', type: 'connector', from: { item: 'a' }, to: { x: 900, y: 900 } },
    { id: 'z', type: 'sticky', x: 900, y: 0, lock: true },
  ]);

  test('deleting a section deletes what it holds; connectors stay; a locked item is kept', () => {
    const ops = deleteOps(p, ['s', 'z']);
    assert.deepEqual(ops, [{ op: 'remove', id: 'b' }, { op: 'remove', id: 'a' }, { op: 'remove', id: 's' }]);
    const after = run(p, ops);
    assert.deepEqual(after.items.map((i) => i.id), ['c', 'd', 'z']);
    // Undo puts them back in their places.
    assert.deepEqual(run(after, invertOps(file(p), ops)).items.map((i) => i.id), p.items.map((i) => i.id));
  });

  test('a locked item inside a deleted section stays, moved out to the container that stays', () => {
    const nested = page([
      { id: 'outer', type: 'section', x: 0, y: 0, w: 900, h: 900 },
      { id: 'inner', type: 'section', x: 10, y: 10, w: 500, h: 500, in: 'outer' },
      { id: 'keep', type: 'sticky', x: 20, y: 20, in: 'inner', lock: true },
      { id: 'go', type: 'sticky', x: 300, y: 20, in: 'inner' },
    ]);
    const ops = deleteOps(nested, ['inner']);
    assert.deepEqual(ops, [{ op: 'set', id: 'keep', props: { in: 'outer' } }, { op: 'remove', id: 'go' }, { op: 'remove', id: 'inner' }]);
    assert.deepEqual(deleteOps(nested, ['outer'])[0], { op: 'set', id: 'keep', props: { in: null } });
    const after = run(nested, deleteOps(nested, ['outer']));
    assert.deepEqual(after.items.map((i) => [i.id, i.in ?? null]), [['keep', null]]);
  });

  test('deleting an item frees the connector ends on it where they were drawn, undone in one step', () => {
    const tips: Record<string, { from: { x: number; y: number }; to: { x: number; y: number } }> = { c: { from: { x: 58, y: 34 }, to: { x: 300, y: 34 } }, d: { from: { x: 58, y: 34 }, to: { x: 900, y: 900 } } };
    const ops = deleteOps(p, ['a'], (connector, end) => tips[connector.id]?.[end] ?? null);
    assert.deepEqual(ops, [
      { op: 'set', id: 'c', props: { from: { x: 58, y: 34 } } },
      { op: 'set', id: 'd', props: { from: { x: 58, y: 34 } } },
      { op: 'remove', id: 'a' },
    ]);
    const after = run(p, ops);
    assert.deepEqual(run(after, invertOps(file(p), ops)).items, p.items);
  });

  test('duplicating keeps a section’s contents inside the copy and joins copied connectors to the copies', () => {
    const taken = pageTaken(p);
    const result = duplicateOps(p, ['s', 'c', 'd'], { dx: 24, dy: 24 }, taken);
    const added = result.ops.map((op) => (op.op === 'add' ? op.item : null));
    const copyOf = (type: string, n = 0) => added.filter((item) => item?.type === type)[n];
    const section = copyOf('section');
    assert.equal(section?.x, 24);
    assert.ok(added.filter((item) => item?.type === 'sticky').every((item) => item?.in === section?.id));
    const joined = added.find((item) => item?.type === 'connector' && (item.to as { item?: string }).item !== undefined);
    assert.ok(joined && (joined.from as { item: string }).item !== 'a' && (joined.to as { item: string }).item !== 'b');
    const half = added.find((item) => item?.type === 'connector' && (item.to as { x?: number }).x !== undefined);
    assert.deepEqual(half?.to, { x: 924, y: 924 }, 'a free end moves with the copy');
    assert.equal(new Set(added.map((item) => item?.id)).size, added.length);
    assert.ok(added.every((item) => !taken(String(item?.id))));
    assert.equal(run(p, result.ops).items.length, p.items.length + added.length);
    assert.deepEqual(result.ids.length, 3, 'the copies of what was selected');
  });

  test('the copy of an item without a position starts from where the item is drawn, a mind map from its central topic', () => {
    const map = { id: 'mm', type: 'mindmap', layout: 'both', root: { id: 't', text: 'Plan', children: [{ id: 't1', text: 'One' }, { id: 't2', text: 'Two' }] } } as unknown as BoardItem;
    const unplaced = page([{ id: 'sec', type: 'section' }, { id: 'a', type: 'sticky', in: 'sec' }, map, { id: 'far', type: 'sticky', x: 5, y: 6 }]);
    const drawn: Record<string, { x: number; y: number }> = { sec: { x: 100, y: 200 }, a: { x: 140, y: 256 }, mm: { x: 1000, y: 2000 }, far: { x: -1, y: -1 } };
    const result = duplicateOps(unplaced, ['sec', 'mm', 'far'], { dx: 24, dy: 30 }, pageTaken(unplaced), (id) => drawn[id]);
    const copies = result.ops.flatMap((op) => (op.op === 'add' ? [op.item] : []));
    // Mutation: leave out `frameOffset`: the map's copy is off by the width of its left branches.
    const from = frameOffset(map);
    assert.ok(from.x < 0, 'branches on the left');
    assert.deepEqual(
      copies.map((item) => [item.type, item.x, item.y]),
      [['section', 124, 230], ['sticky', 164, 286], ['mindmap', roundUnit(1024 - from.x), roundUnit(2030 - from.y)], ['sticky', 29, 36]],
      'an item with a position is copied from it, not from its frame',
    );
    assert.equal(copies[0]?.w, undefined, 'a copied section still grows');
  });
});

describe('style changes (applyStyleOps)', () => {
  const items: BoardItem[] = [
    { id: 'sh', type: 'shape', shape: 'rect', color: 'blue', line: { color: 'ink', extra: 1 } },
    { id: 'cn', type: 'connector', from: { x: 0, y: 0 }, to: { x: 1, y: 1 }, line: { color: 'ink', keep: true } },
    { id: 'st', type: 'sticky', color: 'yellow' },
    { id: 'lk', type: 'sticky', color: 'yellow', lock: true },
  ];

  test('one set per item with every key the change touches; locked items untouched; same value no op', () => {
    const ops = applyStyleOps(items, { color: 'pink' });
    assert.deepEqual(
      ops.map((op) => (op.op === 'set' ? op.id : '')),
      ['sh', 'cn', 'st'],
    );
    assert.deepEqual(applyStyleOps(items, { color: 'yellow' }).map((op) => (op.op === 'set' ? op.id : '')), ['sh', 'cn']);
  });

  test('a connector’s colour and weight fold into one line value, keeping its other keys', () => {
    const ops = applyStyleOps([items[1] as BoardItem], { color: 'blue', weight: 4, headEnd: 'filled', route: 'straight' });
    assert.deepEqual(ops, [{ op: 'set', id: 'cn', props: { line: { color: 'blue', keep: true, weight: 4 }, heads: { end: 'filled' }, route: 'straight' } }]);
  });

  test('shape fill, kind and vertical alignment; nothing a type does not take', () => {
    const ops = applyStyleOps(items, { fill: 'outline', shape: 'diamond', valign: 'top' });
    assert.deepEqual(ops, [{ op: 'set', id: 'sh', props: { fill: 'outline', shape: 'diamond', valign: 'top' } }]);
    assert.deepEqual(applyStyleOps(items, { shape: 'star' as never }), [], 'a shape W1 does not draw is not offered');
  });
});
