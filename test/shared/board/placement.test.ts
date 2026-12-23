// Placement of items without a position (whiteboard technical design AD-6): determinism, each `arrange` rule,
// positioned siblings as obstacles, nested sections, growth of unsized sections, the page flow, and the property that
// nothing placed lands on anything else.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { BOARD_COORD_MAX } from '../../../src/shared/limits.ts';
import { applyOps } from '../../../src/shared/board/ops.ts';
import { placedPage } from '../../../src/shared/board/present.ts';
import { buildScene } from '../../../src/shared/board/scene/build.ts';
import { lightLook } from '../../../src/shared/board/scene/look.ts';
import {
  COLUMN_GAP,
  defaultSize,
  GRID_GAP,
  PAGE_FLOW_GAP,
  PAGE_FLOW_ROW_WIDTH,
  PAGE_FLOW_TOP_GAP,
  placementOps,
  placeMissing,
  ROW_GAP,
  SECTION_PADDING,
  SECTION_TITLE_BAND,
  type PlacedBox,
} from '../../../src/shared/board/placement.ts';
import type { BoardItem, BoardPage } from '../../../src/shared/board/schema.ts';
import { mapGeometry } from '../../../src/ui/model/board/mindmap/geometry.ts';
import { board, clone, page, parsed, randomBoard } from './helpers.ts';

const sticky = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id, type: 'sticky', text: id, ...extra });
const onlyPage = (items: Record<string, unknown>[]): BoardPage => parsed(board([page('p', items)])).pages[0] as BoardPage;
const at = (placement: Map<string, PlacedBox>, id: string): [number, number] => {
  const box = placement.get(id);
  assert.ok(box !== undefined, `${id} was placed`);
  return [box.x, box.y];
};

describe('placeMissing: the arrange rules', () => {
  test('grid: left to right, then down, inside the section under its title', () => {
    const p = onlyPage([{ id: 's', type: 'section', x: 0, y: 0, w: 800, h: 600 }, ...['a', 'b', 'c', 'd'].map((id) => sticky(id, { in: 's' }))]);
    const placed = placeMissing(p);
    const left = SECTION_PADDING;
    const top = SECTION_TITLE_BAND;
    assert.deepEqual(at(placed, 'a'), [left, top]);
    assert.deepEqual(at(placed, 'b'), [left + 200 + GRID_GAP, top]);
    assert.deepEqual(at(placed, 'c'), [left + (200 + GRID_GAP) * 2, top]);
    assert.deepEqual(at(placed, 'd'), [left, top + 200 + GRID_GAP], 'the fourth would pass the section width');
    assert.equal(placed.has('s'), false, 'a sized section keeps its size');
  });

  test('row and column: one line in file order', () => {
    const row = placeMissing(onlyPage([{ id: 's', type: 'section', x: 0, y: 0, arrange: 'row' }, sticky('a', { in: 's' }), sticky('b', { in: 's' }), sticky('c', { in: 's' })]));
    assert.deepEqual([at(row, 'a'), at(row, 'b'), at(row, 'c')], [0, 1, 2].map((n) => [SECTION_PADDING + n * (200 + ROW_GAP), SECTION_TITLE_BAND]));
    const column = placeMissing(onlyPage([{ id: 's', type: 'section', x: 0, y: 0, arrange: 'column' }, sticky('a', { in: 's' }), sticky('b', { in: 's' })]));
    assert.deepEqual([at(column, 'a'), at(column, 'b')], [[SECTION_PADDING, SECTION_TITLE_BAND], [SECTION_PADDING, SECTION_TITLE_BAND + 200 + COLUMN_GAP]]);
  });

  test('flow-down and flow-right: ranks follow the connectors', () => {
    for (const arrange of ['flow-down', 'flow-right'] as const) {
      const placed = placeMissing(
        onlyPage([
          { id: 's', type: 'section', x: 0, y: 0, arrange },
          { id: 'c', type: 'shape', in: 's' },
          { id: 'a', type: 'shape', in: 's' },
          { id: 'b', type: 'shape', in: 's' },
          { id: 'ab', type: 'connector', from: { item: 'a' }, to: { item: 'b' } },
          { id: 'bc', type: 'connector', from: { item: 'b' }, to: { item: 'c' } },
          sticky('note', { in: 's' }),
        ]),
      );
      const axis = arrange === 'flow-down' ? 1 : 0;
      assert.ok(at(placed, 'a')[axis] < at(placed, 'b')[axis] && at(placed, 'b')[axis] < at(placed, 'c')[axis], arrange);
      const shapesBottom = Math.max(...['a', 'b', 'c'].map((id) => (placed.get(id)?.y ?? 0) + (placed.get(id)?.h ?? 0)));
      assert.ok(at(placed, 'note')[1] > shapesBottom, 'everything else goes below the flow');
    }
  });

  test('positioned siblings are obstacles', () => {
    const placed = placeMissing(onlyPage([{ id: 's', type: 'section', x: 0, y: 0, w: 800, h: 600 }, sticky('fixed', { in: 's', x: SECTION_PADDING, y: SECTION_TITLE_BAND }), sticky('a', { in: 's' })]));
    assert.deepEqual(at(placed, 'a'), [SECTION_PADDING + 200 + GRID_GAP, SECTION_TITLE_BAND]);
    // Anything else on the board in the way counts too, member or not.
    const other = placeMissing(onlyPage([{ id: 's', type: 'section', x: 0, y: 0, w: 800, h: 600 }, sticky('stranger', { x: SECTION_PADDING + 10, y: SECTION_TITLE_BAND + 10 }), sticky('a', { in: 's' })]));
    assert.deepEqual(at(other, 'a'), [SECTION_PADDING + 10 + 200 + GRID_GAP, SECTION_TITLE_BAND]);
  });

  test('nested sections: a row of grid sections, sizes known before the parent arranges them', () => {
    const placed = placeMissing(
      onlyPage([
        { id: 'deck', type: 'section', x: 0, y: 0, arrange: 'row' },
        { id: 's1', type: 'section', in: 'deck' },
        { id: 's2', type: 'section', in: 'deck' },
        ...Array.from({ length: 6 }, (_, n) => sticky(`a${n}`, { in: 's1' })),
        sticky('b0', { in: 's2' }),
      ]),
    );
    const s1 = placed.get('s1');
    const s2 = placed.get('s2');
    assert.ok(s1 !== undefined && s2 !== undefined);
    assert.equal(s1.y, s2.y, 'side by side');
    assert.ok(s2.x >= s1.x + s1.w + ROW_GAP);
    for (let n = 0; n < 6; n += 1) {
      const box = placed.get(`a${n}`);
      assert.ok(box !== undefined && box.x >= s1.x && box.y >= s1.y && box.x + box.w <= s1.x + s1.w && box.y + box.h <= s1.y + s1.h, `a${n} inside s1`);
    }
    const deck = placed.get('deck');
    assert.ok(deck !== undefined && deck.w >= s2.x + s2.w + SECTION_PADDING, 'the unsized deck grows to hold both');
  });

  describe('a section with a place, growing for new items beside what is not in it', () => {
    const cell = 200 + GRID_GAP;
    const top = SECTION_TITLE_BAND;
    /** Six stickies in two rows of three, as the grid leaves them. */
    const six = Array.from({ length: 6 }, (_, n) => sticky(`a${n}`, { in: 's', x: SECTION_PADDING + (n % 3) * cell, y: top + Math.floor(n / 3) * cell }));
    const below = sticky('below', { x: 0, y: 620, w: 800, h: 300 });
    const three = ['n0', 'n1', 'n2'].map((id) => sticky(id, { in: 's' }));
    const place = (section: Record<string, unknown>, ...rest: Record<string, unknown>[]): ReturnType<typeof placeMissing> => placeMissing(onlyPage([{ id: 's', type: 'section', x: 0, y: 0, ...section }, ...six, ...rest]));

    test('nothing in the way: the next row, as ever; something below: to the right, from the top, as tall as it was', () => {
      assert.deepEqual(at(place({}, ...three), 'n0'), [SECTION_PADDING, top + 2 * cell]);
      // Mutation: accept the first try whatever it covers.
      const beside = place({}, below, ...three);
      assert.deepEqual(['n0', 'n1', 'n2'].map((id) => at(beside, id)), [[712, top], [712 + cell, top], [712, top + cell]]);
      assert.deepEqual([beside.get('s')?.w, beside.get('s')?.h], [712 + cell + 200 + SECTION_PADDING, 600]);
      assert.equal(beside.has('below'), false, 'the neighbour is not touched');
      const column = place({ arrange: 'column' }, below, ...three);
      assert.deepEqual(['n0', 'n1', 'n2'].map((id) => at(column, id)), [[712, top], [712, top + cell], [712 + cell, top]], 'a column fills down first');
    });

    test('a stored width never gets items outside it: they go below, as they do with no room to the right (KI-521)', () => {
      const right = sticky('right', { x: 820, y: 0, w: 300, h: 600 });
      // Mutation: try the right whatever the width: n0 is at 712, outside the 800 stored.
      for (const placed of [place({ w: 800 }, below, ...three), place({}, below, right, ...three)]) assert.deepEqual(at(placed, 'n0'), [SECTION_PADDING, 620 + 300 + GRID_GAP]);
    });

    test('a neighbour counts as big as it has grown, and an item in a group of the section is the section’s own', () => {
      // Grown from 600 to 1,140 tall by its sticky, so its box ends at y 240, beside this section.
      const tall = [{ id: 'b', type: 'section', x: 1_100, y: -900 }, sticky('b1', { in: 'b', x: 1_190, y: 0 })];
      const four = [...three, sticky('n3', { in: 's' })];
      assert.deepEqual(at(place({}, below, ...four), 'n0'), [712, top]);
      // Mutation: take the neighbour's default height: the section goes 76 units under its edge.
      assert.deepEqual(at(place({}, below, ...four, ...tall), 'n0'), [SECTION_PADDING, 620 + 300 + GRID_GAP]);
      const grouped = place({}, { id: 'g', type: 'group', in: 's' }, sticky('g1', { in: 'g', x: SECTION_PADDING, y: top + 2 * cell }), ...three);
      assert.deepEqual(at(grouped, 'n0'), [SECTION_PADDING + cell, top + 2 * cell], 'the next free cell after it');
    });
  });

  test('an unsized section grows; a stored size that is too small stays', () => {
    const many = Array.from({ length: 12 }, (_, n) => sticky(`n${n}`, { in: 's' }));
    const grown = placeMissing(onlyPage([{ id: 's', type: 'section', x: 0, y: 0 }, ...many]));
    const box = grown.get('s');
    assert.ok(box !== undefined && box.h > defaultSize({ id: 's', type: 'section' } as BoardItem).h);
    // Its items' places saved (the editor's first edit): the same size. Mutation: count only items without a place.
    const saved = many.map((item) => ({ ...item, x: grown.get(String(item.id))?.x, y: grown.get(String(item.id))?.y }));
    assert.deepEqual(placeMissing(onlyPage([{ id: 's', type: 'section', x: 0, y: 0 }, ...saved])).get('s'), box);
    const small = placeMissing(onlyPage([{ id: 's', type: 'section', x: 0, y: 0, w: 300, h: 300 }, ...many]));
    assert.equal(small.has('s'), false);
    assert.equal(small.size, 12, 'its items are still placed');
  });
});

describe('placeMissing: the page flow and the rules around it', () => {
  test('loose items go in rows under the content, from its left edge', () => {
    const p = onlyPage([sticky('placed', { x: -300, y: 100, w: 100, h: 100 }), ...Array.from({ length: 8 }, (_, n) => sticky(`l${n}`))]);
    const placed = placeMissing(p);
    assert.deepEqual(at(placed, 'l0'), [-300, 200 + PAGE_FLOW_TOP_GAP]);
    for (const box of placed.values()) assert.ok(box.x + box.w <= -300 + PAGE_FLOW_ROW_WIDTH || box.x === -300);
    assert.ok(at(placed, 'l7')[1] > at(placed, 'l0')[1], 'rows wrap');
  });

  test('connectors, groups and mind-map topics are not placed; positioned items never move', () => {
    const placed = placeMissing(onlyPage([sticky('a'), { id: 'c', type: 'connector', from: { item: 'a' }, to: { x: 0, y: 0 } }, { id: 'g', type: 'group' }, sticky('b', { x: 5, y: 5 })]));
    assert.deepEqual([...placed.keys()], ['a']);
  });

  test('a loop of `in` leaves those items loose instead of stuck', () => {
    // The parser refuses this file; placement still copes with a page built without it.
    const p = page('p', [{ id: 'x', type: 'section', in: 'y' }, { id: 'y', type: 'section', in: 'x' }, sticky('k', { in: 'x' })]);
    const placed = placeMissing(p);
    assert.deepEqual([...placed.keys()].sort(), ['k', 'x', 'y']);
  });

  test('the same page always gives the same placement, and the order is file order', () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const p = parsed(randomBoard(seed, 40)).pages[0] as BoardPage;
      const first = JSON.stringify([...placeMissing(p)]);
      for (let run = 0; run < 100; run += 1) assert.equal(JSON.stringify([...placeMissing(clone(p))]), first, `seed ${seed}`);
    }
    const forward = placeMissing(onlyPage([sticky('z1'), sticky('a1')]));
    assert.ok(at(forward, 'z1')[0] < at(forward, 'a1')[0], 'file order, not id order');
  });

  test('placementOps writes positions, and sizes only where they were missing; the result needs no more placing', () => {
    const b = parsed(board([page('p', [sticky('a', { w: 120 }), { id: 's', type: 'section', x: 0, y: 0 }, sticky('k', { in: 's' })])]));
    const p = b.pages[0] as BoardPage;
    const ops = placementOps(p, placeMissing(p));
    assert.deepEqual(ops.find((op) => op.op === 'set' && op.id === 'a'), { op: 'set', id: 'a', props: { x: 0, y: 0 + 600 + PAGE_FLOW_TOP_GAP, h: 200 } });
    const done = applyOps(b, ops).board.pages[0] as BoardPage;
    assert.equal(placeMissing(done).size, 0);
  });

  test('far coordinates stay inside the board', () => {
    const placed = placeMissing(onlyPage([sticky('edge', { x: 0, y: BOARD_COORD_MAX - 10 }), sticky('a')]));
    assert.ok((placed.get('a')?.y ?? Infinity) <= BOARD_COORD_MAX);
  });

  test('3,000 loose items place quickly', () => {
    const p = onlyPage(Array.from({ length: 3_000 }, (_, n) => sticky(`s${n}`)));
    const start = performance.now();
    assert.equal(placeMissing(p).size, 3_000);
    assert.ok(performance.now() - start < 3_000);
  });
});

// ---- the property: nothing placed lands on anything else ----

type Rect = { x: number; y: number; w: number; h: number };
const overlap = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** A positioned text item's drawn box, from the scene. */
const drawnText = (item: BoardItem): Rect => buildScene({ schema: 'design-chamber/board@1', pages: [{ id: 'p', title: 'p', items: [item] }] }, 'p', null, lightLook).items[0]?.box as Rect;

describe('placeMissing: property over seeded random boards', () => {
  test('placed items never overlap positioned items or each other, except their own sections', () => {
    const SEEDS = Number(process.env.DC_SEEDS ?? 300);
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const b = parsed(randomBoard(seed, 40));
      for (const p of b.pages) {
        const placed = placeMissing(p);
        const byId = new Map(p.items.map((item) => [item.id, item]));
        const ancestorsOf = (id: string): Set<string> => {
          const out = new Set<string>();
          for (let at = byId.get(id)?.in; typeof at === 'string' && !out.has(at); at = byId.get(at)?.in) out.add(at);
          return out;
        };
        const boxes: { id: string; box: Rect; placed: boolean }[] = [];
        for (const item of p.items) {
          if (item.type === 'connector' || item.type === 'group') continue;
          const box = placed.get(item.id);
          const isPlaced = box !== undefined && (typeof item.x !== 'number' || typeof item.y !== 'number');
          // A map is where it is drawn, which is not the box from its x and y.
          if (item.type === 'mindmap' && (isPlaced || (typeof item.x === 'number' && typeof item.y === 'number'))) boxes.push({ id: item.id, box: drawnMap(p, placed, item.id), placed: isPlaced });
          // Text is where it is drawn too: its words, not its stored size.
          else if (item.type === 'text' && typeof item.x === 'number' && typeof item.y === 'number') boxes.push({ id: item.id, box: drawnText(item), placed: false });
          else if (isPlaced) boxes.push({ id: item.id, box, placed: true });
          else if (typeof item.x === 'number' && typeof item.y === 'number') {
            const size = defaultSize(item);
            boxes.push({ id: item.id, box: { x: item.x, y: item.y, w: typeof item.w === 'number' ? item.w : size.w, h: typeof item.h === 'number' ? item.h : size.h }, placed: false });
          }
        }
        for (const one of boxes) {
          if (!one.placed) continue;
          const mine = ancestorsOf(one.id);
          for (const other of boxes) {
            if (other.id === one.id || mine.has(other.id) || ancestorsOf(other.id).has(one.id)) continue;
            // Two positioned items may overlap; that is the file's choice, not ours.
            assert.ok(!overlap(one.box, other.box), `seed ${seed}: ${one.id} ${JSON.stringify(one.box)} on ${other.id} ${JSON.stringify(other.box)}`);
          }
        }
      }
    }
  });
});

describe('placeMissing: hostile item types', () => {
  test('a type named like an Object.prototype member takes the unknown-type size, never a non-finite box', () => {
    for (const type of ['constructor', 'toString', 'valueOf', 'hasOwnProperty']) {
      const p = onlyPage([{ id: 'odd', type }, sticky('a'), sticky('b')]);
      assert.deepEqual(defaultSize(p.items[0] as BoardItem), { w: 240, h: 160 }, `${type}: the unknown-type size`);
      const placed = placeMissing(p);
      assert.deepEqual([...placed.keys()].sort(), ['a', 'b', 'odd']);
      for (const [id, box] of placed) for (const value of [box.x, box.y, box.w, box.h]) assert.ok(Number.isFinite(value), `${type}: ${id} has a finite box`);
      const odd = placed.get('odd');
      assert.deepEqual([odd?.w, odd?.h], [240, 160]);
      const ops = placementOps(p, placed);
      assert.equal(ops.length, 3);
      for (const op of ops) if (op.op === 'set') for (const value of Object.values(op.props)) assert.ok(typeof value === 'number' && Number.isFinite(value), `${type}: every placement number is finite`);
    }
  });
});

// ---- mind maps: the room they are drawn in, which reaches left of and above the central topic ----

const branches = (names: readonly string[]): Record<string, unknown>[] => names.map((name) => ({ id: `t_${name}`, text: name, children: [{ id: `t_${name}_1`, text: `${name} first` }, { id: `t_${name}_2`, text: `${name} second` }] }));
const mindmap = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id, type: 'mindmap', layout: 'both', root: { id: `${id}_root`, text: 'Launch', children: branches(['people', 'product', 'risks']) }, ...extra });

/** The map's drawn box once the page is placed, from the geometry the editor and the exports draw with. */
const drawnMap = (p: BoardPage, placed: Map<string, PlacedBox>, id: string): Rect => {
  const item = p.items.find((one) => one.id === id) as BoardItem;
  const box = placed.get(id);
  return mapGeometry(box === undefined ? item : { ...item, x: item.x ?? box.x, y: item.y ?? box.y }).bounds;
};
/** That box on whole board units: the size placement writes. */
const wholeSize = (map: Rect): [number, number] => [Math.ceil(map.x + map.w) - Math.floor(map.x), Math.ceil(map.y + map.h) - Math.floor(map.y)];

describe('placeMissing: mind maps', () => {
  test('an unplaced map takes its drawn room in the flow: nothing above or left of its central topic is covered', () => {
    for (const layout of ['both', 'right', 'down']) {
      const p = onlyPage([sticky('before'), mindmap('mm', { layout }), sticky('after')]);
      const placed = placeMissing(p);
      const map = drawnMap(p, placed, 'mm');
      for (const id of ['before', 'after']) assert.equal(overlap(map, placed.get(id) as Rect), false, `${layout}: ${id} is clear of the map`);
      assert.ok(Math.abs(map.y) < 1 && Math.abs(map.x - 200 - PAGE_FLOW_GAP) < 1, `${layout}: its drawn corner is the next free cell, not ${map.x}, ${map.y}`);
      const after = placed.get('after') as Rect;
      assert.ok(after.x >= map.x + map.w || after.y >= map.y + map.h, `${layout}: what follows starts past it`);
      assert.deepEqual([placed.get('mm')?.w, placed.get('mm')?.h], wholeSize(map), `${layout}: the size written is the drawn size`);
    }
  });

  test('a positioned map is in the way where it is drawn, not where its x and y are; a stored w and h do not size it', () => {
    const map = mindmap('mm', { x: 0, y: 0, w: 480, h: 320 });
    const drawn = drawnMap(onlyPage([map]), new Map(), 'mm');
    assert.ok(drawn.x < 0 && drawn.y < 0, 'the branches reach left of and above the central topic');
    // A section whose first cell is where the map's left branches are.
    const p = onlyPage([map, { id: 's', type: 'section', x: Math.floor(drawn.x) - SECTION_PADDING, y: Math.floor(drawn.y) - SECTION_TITLE_BAND, w: 2_000, h: 1_200 }, sticky('inside', { in: 's' })]);
    assert.equal(overlap(drawn, placeMissing(p).get('inside') as Rect), false);
    // A tall map reaches below where its x and y would suggest: a loose item goes under the drawn map.
    const tall = onlyPage([mindmap('tall', { x: 0, y: 0, root: { id: 'r', text: 'Tall', children: branches(Array.from({ length: 12 }, (_, n) => `b${n}`)) } }), sticky('loose')]);
    const box = drawnMap(tall, new Map(), 'tall');
    assert.deepEqual(at(placeMissing(tall), 'loose'), [Math.floor(box.x), Math.ceil(box.y + box.h) + PAGE_FLOW_TOP_GAP]);
  });

  test('a map in a section: the section grows to the drawn map, which stays inside it', () => {
    const p = onlyPage([{ id: 's', type: 'section' }, mindmap('mm', { in: 's' }), sticky('note', { in: 's' })]);
    const placed = placeMissing(p);
    const section = placed.get('s') as Rect;
    const map = drawnMap(p, placed, 'mm');
    assert.ok(map.x >= section.x + SECTION_PADDING && map.y >= section.y + SECTION_TITLE_BAND, 'inside, under the title');
    assert.ok(map.x + map.w <= section.x + section.w - SECTION_PADDING && map.y + map.h <= section.y + section.h - SECTION_PADDING, 'the section holds it');
    assert.equal(overlap(map, placed.get('note') as Rect), false);
  });

  test('the room kept is the drawn box for every kind of map, and a map with no topics is safe', () => {
    const long = { id: 'r', text: 'A very long central topic that wraps over several lines of the map because it says a lot '.repeat(40), children: [{ id: 'a', text: 'one', shape: 'pill', collapsed: true, children: [{ id: 'b', text: 'two' }] }] };
    for (const extra of [{}, { layout: 'down', topicShape: 'none' }, { layout: 'nonsense' }, { root: long }, { free: true, root: { id: 'r', text: 'Free', children: [{ id: 'a', text: 'far', x: -900, y: -700 }] } }, { root: null }]) {
      const p = onlyPage([sticky('before'), sticky('other')]);
      const withMap: BoardPage = { ...p, items: [...p.items, mindmap('mm', extra) as unknown as BoardItem] };
      const placed = placeMissing(withMap);
      const map = drawnMap(withMap, placed, 'mm');
      for (const id of ['before', 'other']) assert.equal(overlap(map, placed.get(id) as Rect), false, JSON.stringify(extra).slice(0, 80));
      assert.deepEqual([placed.get('mm')?.w, placed.get('mm')?.h], wholeSize(map), JSON.stringify(extra).slice(0, 80));
    }
  });
});

describe('placeMissing: text is as large as its words', () => {
  const words = 'Launch v2: plan and first ideas';
  const cases: [string, Record<string, unknown>][] = [
    ['an xl title', { text: words, size: 'xl' }],
    ['an xxl title', { text: words, size: 'xxl', font: 'serif' }],
    ['one long line', { text: `${words}, ${words}, ${words}` }],
    ['two lines', { text: `${words}\n${words}` }],
    ['a fixed width that wraps', { text: `${words} ${words}`, size: 'l', width: 'fixed', w: 200 }],
  ];
  test('the room kept is the box the text is drawn in, so what follows never lands on it', () => {
    for (const [name, text] of cases) {
      const placed = placedPage(onlyPage([{ id: 'tx', type: 'text', ...text }, sticky('next')]));
      const scene = buildScene({ schema: 'design-chamber/board@1', pages: [placed] }, placed.id, null, lightLook);
      const [title, next] = ['tx', 'next'].map((id) => scene.items.find((node) => node.id === id)?.box as Rect) as [Rect, Rect];
      assert.equal(overlap(title, next), false, `${name}: drawn ${Math.round(title.w)} by ${Math.round(title.h)}, the next item at ${next.x}, ${next.y}`);
      const room = placeMissing(onlyPage([{ id: 'tx', type: 'text', ...text }, sticky('next')])).get('tx') as PlacedBox;
      assert.deepEqual([room.w, room.h], [Math.ceil(title.w), Math.ceil(title.h)], name);
    }
  });
});

test('an item that has a position is never moved, and a page where everything has one is left alone', () => {
  for (let seed = 1; seed <= 200; seed += 1) {
    for (const p of randomBoard(seed).pages) {
      const items = [...p.items, { id: 'mm_at', type: 'mindmap', layout: 'both', x: 5, y: 5, root: { id: 't_at', text: 'Here', children: branches(['one', 'two']) } }] as BoardItem[];
      const placed = placeMissing({ ...p, items });
      for (const item of items) {
        if (typeof item.x !== 'number' || typeof item.y !== 'number') continue;
        const box = placed.get(item.id);
        // Only a section that grows is in the answer, and it stays where it is.
        if (box !== undefined) assert.deepEqual([item.type, box.x, box.y], ['section', item.x, item.y], `seed ${seed}, ${item.id}`);
      }
      const sized = items.map((item, n) => ({ x: n * 10, y: n * 7, ...item, ...(item.type === 'section' ? { w: 400, h: 300 } : {}) })) as BoardItem[];
      assert.equal(placeMissing({ ...p, items: sized }).size, 0, `seed ${seed}`);
    }
  }
});
