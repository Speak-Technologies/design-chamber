import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { applyOps } from '../../../src/shared/board/ops.ts';
import type { BoardFile, BoardItem, BoardPage } from '../../../src/shared/board/schema.ts';
import { BOARD_COORD_MAX, BOARD_ITEMS_MAX } from '../../../src/shared/limits.ts';
import { flowKey, freeSpot, nextInDirection, planFlowAdd, type Direction, type FlowItem, type FlowKeyInput } from '../../../src/ui/model/board/flow.ts';
import type { Box, Frame } from '../../../src/ui/model/board/geometry.ts';
import type { ToolItem } from '../../../src/ui/model/board/tools/create.ts';
import { DEFAULT_TOOL_STYLE } from '../../../src/ui/model/board/tools/style.ts';
import { capRefusal } from '../../../src/ui/whiteboard/editor/editor-model.ts';

const key = (over: Partial<FlowKeyInput>): FlowKeyInput => ({ key: 'ArrowRight', shift: false, ctrl: false, meta: false, alt: false, mac: false, repeat: false, ...over });
const box = (x: number, y: number, w = 200, h = 100): Box => ({ x, y, w, h });
const overlaps = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('the flow keys', () => {
  test('Ctrl+arrow adds, Alt+arrow goes, and Cmd is the key on a Mac', () => {
    for (const [name, direction] of [['ArrowUp', 'up'], ['ArrowRight', 'right'], ['ArrowDown', 'down'], ['ArrowLeft', 'left']] as const) {
      assert.deepEqual(flowKey(key({ key: name, ctrl: true })), { kind: 'add', direction });
      assert.deepEqual(flowKey(key({ key: name, alt: true })), { kind: 'go', direction });
    }
    assert.deepEqual(flowKey(key({ meta: true, mac: true })), { kind: 'add', direction: 'right' });
    assert.equal(flowKey(key({ ctrl: true, mac: true })), null);
    assert.equal(flowKey(key({ meta: true })), null);
  });

  test('plain arrows, other chords and other keys are left alone', () => {
    assert.equal(flowKey(key({})), null, 'a plain arrow nudges');
    assert.equal(flowKey(key({ shift: true })), null);
    assert.equal(flowKey(key({ ctrl: true, shift: true })), null);
    assert.equal(flowKey(key({ alt: true, shift: true })), null);
    assert.equal(flowKey(key({ ctrl: true, alt: true })), null, 'AltGr');
    assert.equal(flowKey(key({ key: 'd', ctrl: true })), null);
  });

  test('a held key adds once and keeps going', () => {
    assert.equal(flowKey(key({ ctrl: true, repeat: true })), null);
    assert.deepEqual(flowKey(key({ alt: true, repeat: true })), { kind: 'go', direction: 'right' });
  });
});

describe('the free spot', () => {
  const from = box(0, 0);
  const size = { w: 200, h: 100 };

  test('one gap of 100 away on each side, in line', () => {
    assert.deepEqual(freeSpot(from, size, 'right', []), box(300, 0));
    assert.deepEqual(freeSpot(from, size, 'left', []), box(-300, 0));
    assert.deepEqual(freeSpot(from, size, 'down', []), box(0, 200));
    assert.deepEqual(freeSpot(from, size, 'up', []), box(0, -200));
  });

  test('a taken place gives the free one nearest the centre line, and pressing again the next', () => {
    const first = freeSpot(from, size, 'right', []);
    const second = freeSpot(from, size, 'right', [first]);
    const third = freeSpot(from, size, 'right', [first, second]);
    assert.deepEqual(second, box(300, 200), 'a tie goes down');
    assert.deepEqual(third, box(300, -200));
    for (const a of [first, second, third]) for (const b of [first, second, third]) if (a !== b) assert.ok(!overlaps(a, b));
  });

  test('never lands on anything, however it is laid out', () => {
    const others = [box(250, -90, 40, 40), box(420, 30, 300, 500), box(310, -400, 80, 320)];
    for (const direction of ['up', 'right', 'down', 'left'] as const) {
      const spot = freeSpot(from, size, direction, others);
      for (const other of others) assert.ok(!overlaps(spot, other), `${direction} ${JSON.stringify(spot)}`);
    }
  });
});

describe('the next shape in a direction', () => {
  const item = (id: string, x: number, y: number, type = 'shape'): FlowItem => ({ id, type, box: box(x, y) });
  const link = (from: string, to: string) => ({ from, to });

  test('there and back on a 3 by 3 grid', () => {
    const grid: FlowItem[] = [];
    for (let r = 0; r < 3; r += 1) for (let c = 0; c < 3; c += 1) grid.push(item(`n${r}${c}`, c * 300, r * 200));
    const go = (from: string, direction: Direction) => nextInDirection(from, grid, [], direction);
    assert.equal(go('n11', 'right'), 'n12');
    assert.equal(go('n12', 'left'), 'n11');
    assert.equal(go('n11', 'down'), 'n21');
    assert.equal(go('n21', 'up'), 'n11');
    assert.equal(go('n00', 'right'), 'n01');
    assert.equal(go('n02', 'right'), null);
    assert.equal(go('n00', 'up'), null);
  });

  test('a branching chart: along the arrows, and between sisters', () => {
    const chart = [item('root', 0, 0), item('top', 300, -200), item('mid', 300, 0), item('low', 300, 200)];
    const arrows = [link('root', 'top'), link('root', 'mid'), link('root', 'low')];
    const go = (from: string, direction: Direction) => nextInDirection(from, chart, arrows, direction);
    assert.equal(go('root', 'right'), 'mid');
    assert.equal(go('mid', 'left'), 'root');
    assert.equal(go('mid', 'up'), 'top');
    assert.equal(go('top', 'down'), 'mid');
    assert.equal(go('mid', 'down'), 'low');
    assert.equal(go('low', 'left'), 'root');
  });

  test('connected ones come first, then other shapes and stickies only', () => {
    const items = [item('a', 0, 0), item('near', 260, 0, 'sticky'), item('far', 900, 0), item('pic', 0, 300, 'image'), item('words', -300, 0, 'text')];
    assert.equal(nextInDirection('a', items, [link('a', 'far')], 'right'), 'far');
    assert.equal(nextInDirection('a', items, [], 'right'), 'near');
    assert.equal(nextInDirection('a', items, [], 'down'), null, 'a picture that nothing connects is passed by');
    assert.equal(nextInDirection('a', items, [link('pic', 'a')], 'down'), 'pic');
    assert.equal(nextInDirection('a', items, [link('a', 'near')], 'left'), null);
  });
});

describe('adding a connected shape', () => {
  const page = (items: BoardItem[]): BoardPage => ({ id: 'p1', title: 'Page 1', items });
  const tools = (items: BoardItem[]): ToolItem[] =>
    items.map((i, z) => ({ id: i.id, type: i.type, frame: { x: i.x ?? 0, y: i.y ?? 0, w: i.w ?? 0, h: i.h ?? 0, rotation: i.rotation ?? 0 }, z, locked: i.lock === true, parent: typeof i.in === 'string' ? i.in : null }));
  const sticky = { id: 'sticky_1', type: 'sticky', x: 0, y: 0, w: 200, h: 200, color: 'green', text: 'Start', lock: true, link: 'https://example.com' } as BoardItem;
  const add = (items: BoardItem[], source: string, direction: Direction = 'right') => {
    const all = tools(items);
    const frame = all.find((i) => i.id === source)?.frame as Frame;
    return planFlowAdd({ page: page(items), source, frame, items: all, direction, style: { ...DEFAULT_TOOL_STYLE.connector, route: 'elbow' }, taken: (id) => items.some((i) => i.id === id) });
  };
  const after = (items: BoardItem[], ops: Parameters<typeof applyOps>[1]): BoardItem[] => {
    const board: BoardFile = { schema: 'design-chamber/board@1', pages: [page(items)] };
    const result = applyOps(board, ops);
    assert.deepEqual(result.skipped, []);
    return (result.board.pages[0] as BoardPage).items;
  };

  test('one shape and one connector: same kind, size and colour, none of the words, lock or link', () => {
    const plan = add([sticky], 'sticky_1');
    assert.ok(plan.ok);
    const items = after([sticky], plan.ops);
    assert.equal(items.length, 3);
    assert.deepEqual(items[1], { id: plan.id, type: 'sticky', x: 300, y: 0, w: 200, h: 200, color: 'green' });
    assert.deepEqual(items[2], { id: 'connector_1', type: 'connector', from: { item: 'sticky_1', side: 'right', at: 0.5 }, to: { item: plan.id, side: 'left', at: 0.5 }, route: 'elbow', heads: { start: 'none', end: 'arrow' } });
    assert.deepEqual(sticky.text, 'Start', 'the source is not changed');
  });

  test('a shape keeps its kind and look; a picture gives a rounded shape at the usual size', () => {
    const shape = { id: 'shape_1', type: 'shape', shape: 'diamond', x: 0, y: 0, w: 160, h: 120, color: 'blue', fill: 'outline', text: 'Yes?' } as BoardItem;
    const made = add([shape], 'shape_1', 'down');
    assert.ok(made.ok);
    assert.deepEqual(after([shape], made.ops)[1], { id: made.id, type: 'shape', shape: 'diamond', x: 0, y: 220, w: 160, h: 120, color: 'blue', fill: 'outline' });
    const picture = { id: 'image_1', type: 'image', x: 0, y: 0, w: 640, h: 480, src: 'assets/a.png' } as BoardItem;
    const from = add([picture], 'image_1');
    assert.ok(from.ok);
    const next = after([picture], from.ops)[1] as BoardItem & { shape?: string };
    assert.equal(next.shape, 'rounded');
    assert.ok((next.w ?? 0) < 640);
  });

  test('it joins a section only when it fits inside, and the section round the source is not in the way', () => {
    const section = (w: number) => ({ id: 'section_1', type: 'section', x: -50, y: -50, w, h: 400 }) as BoardItem;
    const inner = { id: 'shape_1', type: 'shape', shape: 'rect', x: 0, y: 0, w: 100, h: 100, in: 'section_1' } as BoardItem;
    const fits = add([section(600), inner], 'shape_1');
    assert.ok(fits.ok);
    assert.equal((after([section(600), inner], fits.ops)[2] as BoardItem).in, 'section_1');
    const out = add([section(220), inner], 'shape_1');
    assert.ok(out.ok);
    const made = after([section(220), inner], out.ops)[2] as BoardItem;
    assert.equal(made.in, undefined);
    assert.equal(made.x, 200);
  });

  test('a turned source connects from the side that now faces that way', () => {
    const turned = { id: 'shape_1', type: 'shape', shape: 'rect', x: 0, y: 0, w: 200, h: 100, rotation: 90 } as BoardItem;
    const plan = add([turned], 'shape_1');
    assert.ok(plan.ok);
    const connector = after([turned], plan.ops)[2] as BoardItem & { from?: { side?: string } };
    assert.equal(connector.from?.side, 'top', 'turned a quarter, its top faces right');
    assert.equal((after([turned], plan.ops)[1] as BoardItem).x, 250, 'one gap past the outer box');
  });

  test('past the edge of the board is refused with a sentence', () => {
    const edge = { id: 'shape_1', type: 'shape', shape: 'rect', x: BOARD_COORD_MAX - 250, y: 0, w: 200, h: 100 } as BoardItem;
    assert.deepEqual(add([edge], 'shape_1'), { ok: false, message: 'There’s no room for a shape on that side. The board ends there.' });
  });

  test('a board with room for only one more takes neither', () => {
    const full = Array.from({ length: BOARD_ITEMS_MAX - 1 }, (_, i) => ({ id: `s${i}`, type: 'sticky', x: 0, y: i * 400, w: 200, h: 200 }) as BoardItem);
    const plan = add(full, 's0');
    assert.ok(plan.ok);
    assert.notEqual(capRefusal({ schema: 'design-chamber/board@1', pages: [page(full)] }, plan.ops), null);
  });
});
