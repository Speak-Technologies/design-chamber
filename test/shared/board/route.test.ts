// Connector routes (whiteboard technical design AD-17): straight lines clipped at the outline, curves along the side
// normals, elbow routes that go around grown obstacles, the obstacle cap, the fallback after the expansion cap, and
// determinism.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  createRouter,
  outlineExit,
  readEnd,
  routeConnector,
  routeItems,
  routeObstacles,
  ROUTE_CURVE_SHARE,
  ROUTE_LANE_STEP,
  ROUTE_OBSTACLE_GROWTH,
  ROUTE_OBSTACLES_MAX,
} from '../../../src/shared/board/route.ts';
import type { BoardItem, BoardPage } from '../../../src/shared/board/schema.ts';
import type { Point } from '../../../src/shared/board/scene/shapes.ts';
import { board, int, page, parsed, rng } from './helpers.ts';

const shape = (id: string, x: number, y: number, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id, type: 'shape', shape: 'rect', x, y, w: 100, h: 60, ...extra });
const connector = (from: unknown, to: unknown, route: string): BoardItem => ({ id: 'c', type: 'connector', from, to, route }) as unknown as BoardItem;
const pageOf = (items: Record<string, unknown>[]): BoardPage => parsed(board([page('p', items)])).pages[0] as BoardPage;
const route = (items: Record<string, unknown>[], from: unknown, to: unknown, kind: string, limits = {}) => {
  const map = routeItems(pageOf(items));
  return routeConnector(connector(from, to, kind), map, map.values(), {}, limits);
};

type Box = { x: number; y: number; w: number; h: number };
const crosses = (p: Point, q: Point, box: Box): boolean => {
  if (p.y === q.y) return p.y > box.y && p.y < box.y + box.h && Math.max(p.x, q.x) > box.x && Math.min(p.x, q.x) < box.x + box.w;
  return p.x > box.x && p.x < box.x + box.w && Math.max(p.y, q.y) > box.y && Math.min(p.y, q.y) < box.y + box.h;
};
const grown = (box: Box, by: number): Box => ({ x: box.x - by, y: box.y - by, w: box.w + by * 2, h: box.h + by * 2 });
const orthogonal = (points: Point[]): boolean => points.every((p, i) => i === 0 || p.x === (points[i - 1] as Point).x || p.y === (points[i - 1] as Point).y);

describe('lanes', () => {
  const items = [shape('a', 0, 0), shape('wall', 40, 400, { w: 200, h: 200 }), shape('b', 0, 1000)];
  const laned = (lane: unknown): Point[] => {
    const only = pageOf(items);
    return createRouter(only)({ ...connector({ item: 'a', side: 'right' }, { item: 'b', side: 'right' }, 'elbow'), ...(lane === undefined ? {} : { lane }) } as BoardItem, { x: 0, y: 0 }, { x: 0, y: 0 }).points;
  };
  const outermost = (points: readonly Point[]): number => Math.max(...points.map((p) => p.x));

  test('each lane passes the shapes one step further out, still at right angles', () => {
    for (let lane = 0; lane <= 7; lane += 1) {
      const points = laned(lane);
      assert.equal(outermost(points), 240 + ROUTE_OBSTACLE_GROWTH + lane * ROUTE_LANE_STEP, `lane ${lane}`);
      assert.ok(orthogonal(points));
      assert.deepEqual([points[0], points[points.length - 1]], [{ x: 100, y: 30 }, { x: 100, y: 1030 }]);
    }
  });

  test('without a lane, or with one that is no lane, the line is the usual one; a huge one stops at the last lane', () => {
    for (const lane of [undefined, 0, -3, Number.NaN, '2', null, {}]) assert.deepEqual(laned(lane), laned(0));
    assert.deepEqual(laned(1e9), laned(7));
  });

  test('a lane wider than the room at an end still goes round the shape beside it', () => {
    const near = [shape('a', 0, 0), shape('beside', 150, 0), shape('b', 400, 0)];
    const map = routeItems(pageOf(near));
    const { points } = routeConnector({ ...connector({ item: 'a', side: 'right' }, { item: 'b', side: 'left' }, 'elbow'), lane: 5 } as unknown as BoardItem, map);
    assert.ok(points.every((p, i) => i === 0 || !crosses(points[i - 1] as Point, p, { x: 150, y: 0, w: 100, h: 60 })));
  });
});

describe('straight and curved', () => {
  test('a straight line between two boxes runs between their facing edges', () => {
    const { points, curved } = route([shape('a', 0, 0), shape('b', 300, 0)], { item: 'a' }, { item: 'b' }, 'straight');
    assert.equal(curved, false);
    assert.deepEqual(points, [
      { x: 100, y: 30 },
      { x: 300, y: 30 },
    ]);
  });

  test('ellipses, diamonds and rounded corners clip at their outline', () => {
    const ellipse = { x: 0, y: 0, w: 200, h: 100, shape: 'ellipse' };
    const p = outlineExit(ellipse, { x: 400, y: 300 });
    assert.ok(Math.abs(((p.x - 100) / 100) ** 2 + ((p.y - 50) / 50) ** 2 - 1) < 1e-9);
    const diamond = { x: 0, y: 0, w: 200, h: 100, shape: 'diamond' };
    const d = outlineExit(diamond, { x: 300, y: 250 });
    assert.ok(Math.abs(Math.abs(d.x - 100) / 100 + Math.abs(d.y - 50) / 50 - 1) < 1e-9);
    // A rounded corner sits inside the box corner.
    const rounded = outlineExit({ x: 0, y: 0, w: 100, h: 100, shape: 'rounded' }, { x: 1000, y: 1000 });
    assert.ok(rounded.x < 100 && rounded.y < 100 && rounded.x > 90);
    const square = outlineExit({ x: 0, y: 0, w: 100, h: 100, shape: 'rect' }, { x: 1000, y: 1000 });
    assert.deepEqual(square, { x: 100, y: 100 });
  });

  test('a fixed side keeps its point; a free end is a point', () => {
    const { points } = route([shape('a', 0, 0)], { item: 'a', side: 'bottom', at: 0.25 }, { x: 500, y: 500 }, 'straight');
    assert.deepEqual(points, [
      { x: 25, y: 60 },
      { x: 500, y: 500 },
    ]);
  });

  test('a curve puts its control points along each side normal at 0.4 x the distance', () => {
    const { points, curved } = route([shape('a', 0, 0), shape('b', 400, 0)], { item: 'a' }, { item: 'b' }, 'curved');
    assert.equal(curved, true);
    const reach = 300 * ROUTE_CURVE_SHARE;
    assert.deepEqual(points, [
      { x: 100, y: 30 },
      { x: 100 + reach, y: 30 },
      { x: 400 - reach, y: 30 },
      { x: 400, y: 30 },
    ]);
  });

  test('a lost end sits at the hint, else next to the other end', () => {
    const map = routeItems(pageOf([shape('a', 0, 0)]));
    const hinted = routeConnector(connector({ item: 'a' }, { item: 'gone' }, 'straight'), map, map.values(), { to: { x: 900, y: 900 } });
    assert.deepEqual(hinted.points.at(-1), { x: 900, y: 900 });
    const loose = routeConnector(connector({ item: 'a' }, { item: 'gone' }, 'straight'), map);
    assert.deepEqual(loose.points.at(-1), { x: 130, y: 30 });
  });
});

describe('elbow', () => {
  test('goes around an obstacle with the grown clearance, orthogonally, end to end', () => {
    const wall = { id: 'w', type: 'shape', x: 180, y: -200, w: 40, h: 460 };
    const { points } = route([shape('a', 0, 0), shape('b', 300, 0), wall], { item: 'a' }, { item: 'b' }, 'elbow');
    assert.ok(orthogonal(points), JSON.stringify(points));
    assert.ok(points.length >= 4);
    const box = grown({ x: 180, y: -200, w: 40, h: 460 }, ROUTE_OBSTACLE_GROWTH);
    for (let i = 1; i < points.length; i += 1) assert.ok(!crosses(points[i - 1] as Point, points[i] as Point, box), `segment ${i} keeps ${ROUTE_OBSTACLE_GROWTH} clear: ${JSON.stringify(points)}`);
    // It starts and ends on the end items' sides.
    const first = points[0] as Point;
    const last = points.at(-1) as Point;
    assert.ok(first.x === 50 || first.y === 0 || first.y === 60 || first.x === 100);
    assert.ok(last.x === 350 || last.y === 0 || last.y === 60 || last.x === 300);
  });

  test('with nothing in the way it is a clean straight or 3-segment line between facing sides', () => {
    const { points } = route([shape('a', 0, 0), shape('b', 300, 200)], { item: 'a' }, { item: 'b' }, 'elbow');
    assert.ok(orthogonal(points));
    assert.ok(points.length <= 4, JSON.stringify(points));
    const level = route([shape('a', 0, 0), shape('b', 300, 0)], { item: 'a' }, { item: 'b' }, 'elbow');
    assert.deepEqual(level.points, [
      { x: 100, y: 30 },
      { x: 300, y: 30 },
    ]);
  });

  test('the sections either end sits in are not obstacles', () => {
    const items = [{ id: 's', type: 'section', x: -100, y: -100, w: 600, h: 300 }, shape('a', 0, 0, { in: 's' }), shape('b', 300, 0, { in: 's' })];
    assert.deepEqual(route(items, { item: 'a' }, { item: 'b' }, 'elbow').points, [
      { x: 100, y: 30 },
      { x: 300, y: 30 },
    ]);
  });

  test('a section an end belongs to is not an obstacle even where it does not cover the end', () => {
    // Both ends name the section with `in` but sit outside it; it stands between them like a wall.
    const items = [{ id: 's', type: 'section', x: 150, y: -300, w: 100, h: 700 }, shape('a', 0, 0, { in: 's' }), shape('b', 400, 0, { in: 's' })];
    assert.deepEqual(route(items, { item: 'a' }, { item: 'b' }, 'elbow').points, [
      { x: 100, y: 30 },
      { x: 400, y: 30 },
    ]);
    const stranger = [{ id: 's', type: 'section', x: 150, y: -300, w: 100, h: 700 }, shape('a', 0, 0), shape('b', 400, 0)];
    assert.ok(route(stranger, { item: 'a' }, { item: 'b' }, 'elbow').points.length > 2, 'any other section is gone around');
  });

  test('at most the 40 nearest obstacles, each grown by 16', () => {
    const items: Record<string, unknown>[] = [shape('a', 0, 0), shape('b', 2000, 0)];
    for (let n = 0; n < 100; n += 1) items.push({ id: `o${n}`, type: 'sticky', x: 150 + n * 17, y: 120 + (n % 5) * 20, w: 10, h: 10 });
    const map = routeItems(pageOf(items));
    const chosen = routeObstacles(readEnd({ item: 'a' }, map, undefined), readEnd({ item: 'b' }, map, undefined), map, map.values());
    assert.equal(chosen.length, ROUTE_OBSTACLES_MAX);
    for (const box of chosen) assert.equal(box.w, 10 + ROUTE_OBSTACLE_GROWTH * 2);
  });

  test('falls back to the plain 3-segment elbow past the expansion cap', () => {
    const wall = { id: 'w', type: 'shape', x: 180, y: -200, w: 40, h: 460 };
    const items = [shape('a', 0, 0), shape('b', 300, 100), wall];
    const capped = route(items, { item: 'a' }, { item: 'b' }, 'elbow', { expansions: 1 });
    assert.deepEqual(capped.points, [
      { x: 100, y: 30 },
      { x: 200, y: 30 },
      { x: 200, y: 130 },
      { x: 300, y: 130 },
    ]);
    assert.notDeepEqual(route(items, { item: 'a' }, { item: 'b' }, 'elbow').points, capped.points, 'the full search goes around');
  });

  test('an end boxed in on every side falls back instead of hanging', () => {
    const ring = [
      { id: 'n', type: 'shape', x: -200, y: -200, w: 500, h: 40 },
      { id: 's', type: 'shape', x: -200, y: 220, w: 500, h: 40 },
      { id: 'w', type: 'shape', x: -200, y: -200, w: 40, h: 460 },
      { id: 'e', type: 'shape', x: 260, y: -200, w: 40, h: 460 },
    ];
    const start = performance.now();
    const { points } = route([shape('a', 0, 0), shape('b', 800, 0), ...ring], { item: 'a' }, { item: 'b' }, 'elbow');
    assert.ok(performance.now() - start < 500);
    assert.equal(points.length <= 4, true);
  });

  test('random boards: orthogonal, clear of every chosen obstacle unless it fell back, deterministic', () => {
    for (let seed = 1; seed <= 150; seed += 1) {
      const random = rng(seed);
      const items: Record<string, unknown>[] = [shape('a', int(random, -600, 600), int(random, -600, 600)), shape('b', int(random, -600, 600), int(random, -600, 600))];
      for (let n = 0; n < int(random, 0, 30); n += 1) items.push({ id: `o${n}`, type: 'sticky', x: int(random, -800, 800), y: int(random, -800, 800), w: int(random, 20, 200), h: int(random, 20, 200) });
      const map = routeItems(pageOf(items));
      const c = connector({ item: 'a' }, { item: 'b' }, 'elbow');
      const result = routeConnector(c, map);
      assert.ok(orthogonal(result.points), `seed ${seed}`);
      assert.deepEqual(routeConnector(c, map), result, `seed ${seed}: deterministic`);
      const capped = routeConnector(c, map, map.values(), {}, { expansions: 0 });
      if (JSON.stringify(capped.points) === JSON.stringify(result.points)) continue;
      const blocks = routeObstacles(readEnd({ item: 'a' }, map, undefined), readEnd({ item: 'b' }, map, undefined), map, map.values());
      for (let i = 1; i < result.points.length; i += 1) {
        for (const box of blocks) assert.ok(!crosses(result.points[i - 1] as Point, result.points[i] as Point, box), `seed ${seed}`);
      }
    }
  });
});

describe('createRouter', () => {
  test('gives the scene hook the same route as routeConnector over the whole page', () => {
    const p = pageOf([shape('a', 0, 0), shape('b', 300, 0), { id: 'w', type: 'shape', x: 180, y: -200, w: 40, h: 460 }, { id: 'far', type: 'sticky', x: 90_000, y: 90_000 }]);
    const hook = createRouter(p);
    const c = connector({ item: 'a' }, { item: 'b' }, 'elbow');
    const map = routeItems(p);
    assert.deepEqual(hook(c, { x: 0, y: 0 }, { x: 0, y: 0 }), routeConnector(c, map));
  });

  test('strokes are not obstacles; prototype-named ids are ordinary', () => {
    const map = routeItems(pageOf([shape('__proto__', 0, 0), shape('b', 300, 0), { id: 'ink', type: 'stroke', x: 180, y: -200, points: [0, 0, 0.5, 40, 460, 0.5] }]));
    assert.equal(map.get('ink')?.obstacle, false);
    const result = routeConnector(connector({ item: '__proto__' }, { item: 'b' }, 'elbow'), map);
    assert.equal(result.points.length, 2);
  });
});

describe('elbows read cleanly', () => {
  const segments = (points: readonly Point[]): number[] => points.slice(1).map((p, i) => Math.abs(p.x - (points[i] as Point).x) + Math.abs(p.y - (points[i] as Point).y));
  const boxAt = (id: string, x: number, y: number, w: number, h: number): Record<string, unknown> => ({ id, type: 'shape', shape: 'rect', x, y, w, h });

  test('a jog between two facing sides sits in the middle, not right before the arrowhead', () => {
    // A table's top to a section's bottom, 20 apart sideways.
    const items = [boxAt('table', 40, 400, 360, 120), boxAt('section', 100, 0, 200, 200)];
    const points = route(items, { item: 'table', side: 'top' }, { item: 'section', side: 'bottom' }, 'elbow').points;
    assert.ok(orthogonal([...points]));
    assert.equal(points.length, 4, JSON.stringify(points));
    assert.equal((points[1] as Point).y, 300, JSON.stringify(points));
  });

  test('a free end a few units off the line still ends pointing the way the line came', () => {
    const items = [boxAt('a', 0, 0, 100, 100)];
    for (const dy of [4, -4, 0]) {
      const points = route(items, { item: 'a', side: 'right' }, { x: 500, y: 50 + dy }, 'elbow').points;
      const n = points.length;
      assert.equal((points[n - 2] as Point).y, (points[n - 1] as Point).y, `dy ${dy}: ${JSON.stringify(points)}`);
      assert.ok((segments(points)[n - 2] as number) >= 24, `dy ${dy}: the last stretch is long enough for the head`);
    }
  });

  test('an auto end keeps the side that faces the other end while either way is as short', () => {
    const items = [boxAt('a', 0, 0, 200, 200)];
    // Mostly to the right, a little below: the line leaves from the right, not the bottom.
    for (const to of [{ x: 340, y: 160 }, { x: 420, y: 230 }, { x: 600, y: 300 }]) {
      const points = route(items, { item: 'a' }, to, 'elbow').points;
      assert.deepEqual(points[0], { x: 200, y: 100 }, `${JSON.stringify(to)}: ${JSON.stringify(points)}`);
    }
  });
});
