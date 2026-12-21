// Placement of items without a position (whiteboard technical design AD-6): determinism, each `arrange` rule,
// positioned siblings as obstacles, nested sections, growth of unsized sections, the page flow, and the property that
// nothing placed lands on anything else.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { BOARD_COORD_MAX } from '../../../src/shared/limits.ts';
import { applyOps } from '../../../src/shared/board/ops.ts';
import {
  COLUMN_GAP,
  defaultSize,
  GRID_GAP,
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

  test('an unsized section grows; a stored size that is too small stays', () => {
    const many = Array.from({ length: 12 }, (_, n) => sticky(`n${n}`, { in: 's' }));
    const grown = placeMissing(onlyPage([{ id: 's', type: 'section', x: 0, y: 0 }, ...many]));
    const box = grown.get('s');
    assert.ok(box !== undefined && box.h > defaultSize({ id: 's', type: 'section' } as BoardItem).h);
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
          if (isPlaced) boxes.push({ id: item.id, box, placed: true });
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
