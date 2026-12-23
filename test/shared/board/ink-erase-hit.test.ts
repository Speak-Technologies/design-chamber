// The eraser, stroke hit tests, and connector hit tests with curved routes: the eraser touches strokes and only
// strokes, a fast sweep cannot step over a thin line, radius and width decide the touch, a curved connector keeps its
// shape when both ends move together, and hostile numbers never hit and never throw.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { eraserRadius, eraseTargets, splitStroke } from '../../../src/shared/board/ink/erase.ts';
import { distanceToPolyline, distanceToRoute, hitConnector, hitStroke, pathHitsStroke, routeBounds, routePolyline, segmentDistance } from '../../../src/shared/board/ink/hit.ts';
import type { InkPoint } from '../../../src/shared/board/ink/points.ts';
import { routeConnector, routeItems } from '../../../src/shared/board/route.ts';
import type { BoardItem } from '../../../src/shared/board/schema.ts';
import { handStroke, HOSTILE } from './ink-helpers.ts';
import { page } from './helpers.ts';
import { int, rng } from './helpers.ts';

const stroke = (id: string, points: number[], extra: Record<string, unknown> = {}): BoardItem => ({ id, type: 'stroke', x: 0, y: 0, width: 4, brush: 'pen', points, ...extra }) as BoardItem;
const horizontal = stroke('h', [0, 100, 0.5, 200, 100, 0.5]);

describe('segment and polyline distance', () => {
  test('crossing segments are 0 apart, parallel ones are the gap, and a point is its distance', () => {
    assert.equal(segmentDistance({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 }), 0);
    assert.equal(segmentDistance({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 5 }, { x: 10, y: 5 }), 5);
    assert.equal(segmentDistance({ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 3, y: 4 }, { x: 3, y: 4 }), 5);
    assert.equal(distanceToPolyline({ x: 3, y: 4 }, [{ x: 0, y: 0 }]), 5);
    assert.equal(distanceToPolyline({ x: 3, y: 4 }, []), Infinity);
    assert.equal(distanceToPolyline({ x: NaN, y: 4 }, [{ x: 0, y: 0 }]), Infinity);
  });
});

describe('hitStroke', () => {
  test('a disc touches a stroke when its radius plus half the line width reaches the line', () => {
    // The line is 4 wide, so its edge is 2 from the centre line: a disc of radius 6 at 8 away touches it, radius 5 does not.
    assert.equal(hitStroke(horizontal, { x: 100, y: 108 }, 6), true);
    assert.equal(hitStroke(horizontal, { x: 100, y: 108 }, 5.9), false);
    assert.equal(hitStroke(horizontal, { x: 100, y: 102 }, 0), true, 'on the line itself');
    assert.equal(hitStroke(horizontal, { x: 300, y: 100 }, 5), false, 'beyond the end');
    assert.equal(hitStroke(horizontal, { x: 205, y: 100 }, 4), true, 'near the end');
  });

  test('a dot (two equal points) is hit like a disc', () => {
    const dot = stroke('d', [10, 10, 0.5, 10, 10, 0.5], { width: 10 });
    assert.equal(hitStroke(dot, { x: 14, y: 10 }, 0), true);
    assert.equal(hitStroke(dot, { x: 30, y: 10 }, 0), false);
  });

  test('bad numbers, a bad radius, and things that are not strokes never hit', () => {
    for (const bad of HOSTILE) {
      assert.equal(hitStroke(horizontal, { x: bad as number, y: bad as number }, 5), false);
      assert.doesNotThrow(() => hitStroke(horizontal, { x: 100, y: 100 }, bad as number));
      assert.doesNotThrow(() => pathHitsStroke(bad, [{ x: 1, y: 1 }], 5));
    }
    assert.equal(hitStroke({ id: 'x', type: 'sticky', x: 0, y: 0 }, { x: 0, y: 0 }, 50), false);
    assert.equal(hitStroke(horizontal, { x: 100, y: 105 }, -50), false, 'a negative radius is 0, not a bigger target');
  });
});

describe('the eraser', () => {
  const items: BoardItem[] = [
    stroke('near', [0, 0, 0.5, 100, 0, 0.5]),
    stroke('far', [0, 500, 0.5, 100, 500, 0.5]),
    stroke('locked', [0, 10, 0.5, 100, 10, 0.5], { lock: true }),
    { id: 'note', type: 'sticky', x: 0, y: 0, w: 200, h: 200, text: 'hi' } as BoardItem,
    { id: 'box', type: 'shape', x: 0, y: 0, w: 200, h: 200, shape: 'rect' } as BoardItem,
    { id: 'line', type: 'connector', from: { x: 0, y: 5 }, to: { x: 100, y: 5 } } as BoardItem,
    // Not a stroke, though it carries a points list: the eraser must go by type.
    { id: 'imposter', type: 'illustration', x: 0, y: 0, points: [0, 0, 0.5, 100, 0, 0.5], layers: [] } as unknown as BoardItem,
  ];

  test('names only the strokes it touches, never anything else, and skips what is locked', () => {
    assert.deepEqual(eraseTargets(items, [{ x: 50, y: 4 }], 8), ['near']);
    assert.deepEqual(eraseTargets(items, [{ x: 50, y: 250 }], 8), []);
  });

  test('a fast sweep with points far apart still finds the line it crossed', () => {
    const sweep = [{ x: 50, y: -100 }, { x: 50, y: 100 }];
    assert.deepEqual(eraseTargets(items, sweep, 3), ['near']);
    assert.equal(pathHitsStroke(items[0], [{ x: 50, y: -100 }, { x: 50, y: -50 }], 3), false, 'a sweep that stops short does not');
  });

  test('radius decides: just out of reach is not erased, just in reach is', () => {
    assert.deepEqual(eraseTargets(items, [{ x: 50, y: 12 }], 9.9), [], '4 wide line: reach is 9.9 + 2 = 11.9 < 12');
    assert.deepEqual(eraseTargets(items, [{ x: 50, y: 11 }], 9.9), ['near']);
  });

  test('duplicate ids are named once, a huge board is bounded, and bad input gives nothing', () => {
    assert.deepEqual(eraseTargets([items[0] as BoardItem, items[0] as BoardItem], [{ x: 1, y: 0 }], 5), ['near']);
    for (const bad of HOSTILE) {
      assert.doesNotThrow(() => eraseTargets(items, [{ x: bad as number, y: 0 }, { x: 0, y: bad as number }], bad as number));
      assert.doesNotThrow(() => eraseTargets(bad as never, [{ x: 0, y: 0 }], 5));
    }
    assert.deepEqual(eraseTargets(items, [], 5), []);
    assert.deepEqual(eraseTargets(items, [{ x: NaN, y: NaN }], 50), []);
  });

  test('the radius is wider for a finger than a mouse, and shrinks as the view zooms in', () => {
    assert.ok(eraserRadius(1, 'touch') > eraserRadius(1, 'pen'));
    assert.ok(eraserRadius(2) < eraserRadius(1));
    assert.equal(eraserRadius(NaN), eraserRadius(1));
    assert.ok(eraserRadius(1e-9) <= 200 && eraserRadius(1e9) >= 2);
  });

  test('a random sweep finds exactly the strokes whose line it passes within reach (1,000 seeds)', () => {
    for (let seed = 1; seed <= 1000; seed += 1) {
      const random = rng(seed);
      const line = handStroke(seed, int(random, 2, 25));
      const item = stroke('s', line.flatMap((p) => [p.x, p.y, p.p]), { width: 1 + random() * 10 });
      const path = [{ x: line[0]!.x + (random() - 0.5) * 60, y: line[0]!.y + (random() - 0.5) * 60 }];
      const radius = random() * 30;
      const reach = radius + ((item as { width: number }).width) / 2;
      const expected = distanceToPolyline(path[0]!, line) <= reach;
      assert.equal(pathHitsStroke(item, path, radius), expected, `seed ${seed}`);
    }
  });
});

describe('splitStroke (erase part of a stroke)', () => {
  const line: InkPoint[] = [0, 20, 40, 60, 80, 100].map((x) => ({ x, y: 0, p: 0.5 }));

  test('cuts the stroke where the disc passes and ends the pieces on its edge', () => {
    const pieces = splitStroke(line, { x: 50, y: 0 }, 12);
    assert.equal(pieces.length, 2);
    assert.equal(pieces[0]?.[pieces[0].length - 1]?.x, 38);
    assert.equal(pieces[1]?.[0]?.x, 62);
  });

  test('a disc that misses leaves it whole, one that covers it all leaves nothing, a line through a long segment is cut', () => {
    assert.deepEqual(splitStroke(line, { x: 50, y: 30 }, 12), [line]);
    assert.deepEqual(splitStroke(line, { x: 50, y: 0 }, 500), []);
    const two: InkPoint[] = [{ x: 0, y: 0, p: 0.5 }, { x: 100, y: 0, p: 0.5 }];
    const cut = splitStroke(two, { x: 50, y: 3 }, 10);
    assert.equal(cut.length, 2);
    assert.ok(cut.every((piece) => piece.length >= 2));
  });

  test('a zero or bad radius changes nothing, and pieces always keep two points or more', () => {
    assert.deepEqual(splitStroke(line, { x: 50, y: 0 }, 0), [line]);
    assert.deepEqual(splitStroke(line, { x: NaN, y: 0 }, 5), [line]);
    for (let seed = 1; seed <= 200; seed += 1) {
      const random = rng(seed);
      const points = handStroke(seed, 30);
      const pieces = splitStroke(points, { x: points[10]!.x + random() * 4, y: points[10]!.y }, 1 + random() * 20);
      assert.ok(pieces.every((piece) => piece.length >= 2 && piece.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))), `seed ${seed}`);
    }
  });
});

describe('curved connectors: route, hit test and stability', () => {
  const items = (dx: number, dy: number): BoardItem[] => [
    { id: 'a', type: 'shape', shape: 'rounded', x: 0 + dx, y: 0 + dy, w: 120, h: 80 } as BoardItem,
    { id: 'b', type: 'shape', shape: 'ellipse', x: 400 + dx, y: 200 + dy, w: 120, h: 80 } as BoardItem,
  ];
  const connector = { id: 'c', type: 'connector', route: 'curved', from: { item: 'a', side: 'right' }, to: { item: 'b', side: 'left' } } as BoardItem;
  const routeOf = (dx: number, dy: number, which: BoardItem = connector) => {
    const list = items(dx, dy);
    return routeConnector(which, routeItems(page('p', list as unknown as Record<string, unknown>[])));
  };

  test('a curve is one cubic from the right side of one item to the left side of the other, and is hit near its middle, not far from it', () => {
    const route = routeOf(0, 0);
    assert.equal(route.curved, true);
    assert.equal(route.points.length, 4);
    const samples = routePolyline(route);
    const mid = samples[Math.floor(samples.length / 2)]!;
    assert.equal(hitConnector(route, mid, 6), true);
    assert.equal(hitConnector(route, { x: mid.x + 80, y: mid.y - 80 }, 6), false);
    assert.equal(hitConnector(route, mid, -1), false);
    assert.equal(hitConnector(route, mid, NaN), false);
    assert.ok(distanceToRoute(route, route.points[0]!) < 1e-9);
  });

  test('the curve keeps its shape when both items move together, and follows when one moves', () => {
    const base = routeOf(0, 0);
    const moved = routeOf(300, -120);
    base.points.forEach((p, i) => {
      assert.ok(Math.abs((moved.points[i]?.x ?? NaN) - (p.x + 300)) < 1e-9 && Math.abs((moved.points[i]?.y ?? NaN) - (p.y - 120)) < 1e-9, `point ${i}`);
    });
    const list = items(0, 0);
    list[1] = { ...list[1]!, y: 500 } as BoardItem;
    const follow = routeConnector(connector, routeItems(page('p', list as unknown as Record<string, unknown>[])));
    assert.notDeepEqual(follow.points[3], base.points[3]);
    assert.ok(Math.abs((follow.points[3]?.y ?? 0) - 540) < 1e-6, 'the end follows the item');
  });

  test('bounds are tight to the drawn curve and straight and elbow routes are hit too', () => {
    const route = routeOf(0, 0);
    const box = routeBounds(route)!;
    assert.ok(box.w > 0 && box.h > 0 && box.x >= route.points[0]!.x - 1e-9);
    for (const kind of ['straight', 'elbow']) {
      const r = routeOf(0, 0, { ...connector, route: kind } as BoardItem);
      const mid = routePolyline(r)[Math.floor(routePolyline(r).length / 2)]!;
      assert.equal(hitConnector(r, mid, 2), true, kind);
    }
  });

  test('hostile ends, missing items and NaN positions give a finite route and never throw', () => {
    for (const bad of HOSTILE) {
      const broken = { id: 'c', type: 'connector', route: 'curved', from: { item: 'nope', side: bad }, to: { x: bad, y: bad } } as unknown as BoardItem;
      const weird = [{ id: 'a', type: 'shape', x: bad, y: bad, w: bad, h: bad }] as unknown as Record<string, unknown>[];
      assert.doesNotThrow(() => {
        const r = routeConnector(broken, routeItems(page('p', weird)));
        assert.ok(r.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
        hitConnector(r, { x: 0, y: 0 }, 5);
      });
    }
  });
});
