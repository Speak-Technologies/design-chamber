// Connectors meet the OUTLINE of every shape, not its box: pill, cloud, triangle, star, person and the rest. A moved
// or resized shape keeps its connector on the new outline, curved and elbow routes stay total and finite on hostile
// numbers (1,000 seeds), and nothing leaves the board's coordinate limit.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { pointSegmentDistance } from '../../../src/shared/board/ink/points.ts';
import { outlineExit, routeConnector, routeItems, sideAnchor } from '../../../src/shared/board/route.ts';
import { flattenCommands, hasCustomOutline, SHAPE_KINDS, shapePath, shapeSidePoint, shapeOutlineExit, type Box, type Point } from '../../../src/shared/board/scene/shapes.ts';
import type { BoardItem } from '../../../src/shared/board/schema.ts';
import { BOARD_COORD_MAX } from '../../../src/shared/limits.ts';
import { HOSTILE } from './ink-helpers.ts';
import { int, page, pick, rng } from './helpers.ts';

const CUSTOM = SHAPE_KINDS.filter((k) => hasCustomOutline(k));
const BOX: Box = { x: 100, y: 200, w: 200, h: 120 };

/** The distance from a point to the drawn outline (every subpath of the shape's path). */
const outlineDistance = (kind: string, box: Box, p: Point): number => {
  let best = Infinity;
  for (const ring of flattenCommands(shapePath(kind, box))) for (let i = 1; i < ring.length; i += 1) best = Math.min(best, pointSegmentDistance(p, ring[i - 1] as Point, ring[i] as Point));
  return best;
};
const itemsOf = (list: Record<string, unknown>[]) => routeItems(page('p', list));
const shape = (id: string, kind: string, box: Box, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id, type: 'shape', shape: kind, ...box, ...extra });
const conn = (route: string, from: unknown, to: unknown): BoardItem => ({ id: 'c', type: 'connector', route, from, to }) as BoardItem;

describe('which shapes have an outline of their own', () => {
  test('rect, rounded, ellipse and diamond keep their formulas; the rest of the menu is custom; unknown kinds are boxes', () => {
    for (const kind of ['rect', 'rounded', 'ellipse', 'diamond']) assert.equal(hasCustomOutline(kind), false, kind);
    for (const kind of ['pill', 'cloud', 'triangle', 'star', 'person', 'cylinder', 'speech', 'hexagon', 'document']) assert.equal(hasCustomOutline(kind), true, kind);
    for (const bad of [...HOSTILE, 'banana', '__proto__']) assert.equal(hasCustomOutline(bad), false);
  });
});

describe('a connector end meets the outline', () => {
  test('a side point of every custom shape is on its outline, for any position along the side', () => {
    for (const kind of CUSTOM) {
      const items = itemsOf([shape('s', kind, BOX)]);
      const item = items.get('s')!;
      for (const side of ['top', 'right', 'bottom', 'left'] as const) {
        for (const at of [0, 0.25, 0.5, 0.8, 1]) {
          const p = sideAnchor(item, side, at);
          assert.ok(outlineDistance(kind, BOX, p) < 1e-6, `${kind} ${side} ${at}: ${outlineDistance(kind, BOX, p)}`);
        }
      }
    }
  });

  test('a triangle is met on its slanted edge, not at the corner of its box', () => {
    const items = itemsOf([shape('t', 'triangle', BOX)]);
    const p = sideAnchor(items.get('t')!, 'left', 0.5);
    assert.ok(p.x > BOX.x + 40 && p.x < BOX.x + 60, `x ${p.x}`);
    assert.ok(Math.abs(p.y - 260) < 1e-6);
    const exit = outlineExit(items.get('t')!, { x: 0, y: 0 });
    assert.ok(outlineDistance('triangle', BOX, exit) < 1e-6 && !(exit.x === BOX.x && exit.y === BOX.y));
  });

  test('a straight line from a free point to any custom shape ends on the outline, whichever way it comes', () => {
    for (const kind of CUSTOM) {
      const items = itemsOf([shape('s', kind, BOX)]);
      for (const from of [{ x: 0, y: 0 }, { x: 600, y: 260 }, { x: 200, y: 700 }, { x: 200, y: -100 }, { x: 50, y: 400 }]) {
        const route = routeConnector(conn('straight', from, { item: 's' }), items);
        const end = route.points[route.points.length - 1]!;
        assert.ok(outlineDistance(kind, BOX, end) < 1e-6, `${kind} from ${JSON.stringify(from)}`);
      }
    }
  });

  test('curved and elbow ends are on the outline too, with a fixed side and with auto', () => {
    for (const kind of CUSTOM) {
      const other: Box = { x: 700, y: 500, w: 100, h: 80 };
      const items = itemsOf([shape('s', kind, BOX), shape('o', kind, other)]);
      for (const route of ['curved', 'elbow']) {
        for (const side of ['auto', 'right', 'bottom']) {
          const r = routeConnector(conn(route, { item: 's', side }, { item: 'o', side: 'left' }), items);
          assert.ok(outlineDistance(kind, BOX, r.points[0]!) < 1e-6, `${kind} ${route} ${side} start`);
          assert.ok(outlineDistance(kind, other, r.points[r.points.length - 1]!) < 1e-6, `${kind} ${route} ${side} end`);
        }
      }
    }
  });

  test('elbow segments stay square to the grid', () => {
    for (const kind of CUSTOM) {
      const items = itemsOf([shape('s', kind, BOX), shape('o', kind, { x: 700, y: 500, w: 100, h: 80 })]);
      const r = routeConnector(conn('elbow', { item: 's' }, { item: 'o' }), items);
      for (let i = 1; i < r.points.length; i += 1) assert.ok(r.points[i]!.x === r.points[i - 1]!.x || r.points[i]!.y === r.points[i - 1]!.y, `${kind} segment ${i}`);
    }
  });
});

describe('a moved or resized shape keeps its connector attached (1,000 seeds)', () => {
  test('the end is on the new outline after a move or a resize, and a move only translates the route', () => {
    for (let seed = 1; seed <= 1000; seed += 1) {
      const random = rng(seed);
      const kind = pick(random, CUSTOM);
      const box: Box = { x: (random() - 0.5) * 2000, y: (random() - 0.5) * 2000, w: 20 + random() * 400, h: 20 + random() * 300 };
      const route = pick(random, ['straight', 'curved', 'elbow']);
      const side = pick(random, ['auto', 'top', 'right', 'bottom', 'left']);
      const far = { x: box.x + 900 + random() * 500, y: box.y + (random() - 0.5) * 900 };
      const at = (b: Box): Point[] => routeConnector(conn(route, { item: 's', side, at: 0.2 + random() * 0}, far), itemsOf([shape('s', kind, b)])).points;
      const before = at(box);
      assert.ok(outlineDistance(kind, box, before[0]!) < 1e-6, `seed ${seed} ${kind} ${route} ${side}: start`);
      const dx = (random() - 0.5) * 800;
      const dy = (random() - 0.5) * 800;
      const moved = routeConnector(conn(route, { item: 's', side, at: 0.2 }, { x: far.x + dx, y: far.y + dy }), itemsOf([shape('s', kind, { ...box, x: box.x + dx, y: box.y + dy })])).points;
      const same = routeConnector(conn(route, { item: 's', side, at: 0.2 }, far), itemsOf([shape('s', kind, box)])).points;
      if (route !== 'elbow') same.forEach((p, i) => assert.ok(Math.hypot(moved[i]!.x - (p.x + dx), moved[i]!.y - (p.y + dy)) < 1e-6, `seed ${seed} ${kind} ${route}: translation point ${i}`));
      const resized: Box = { ...box, w: box.w * (0.5 + random()), h: box.h * (0.5 + random()) };
      const after = at(resized);
      assert.ok(outlineDistance(kind, resized, after[0]!) < 1e-6, `seed ${seed} ${kind} ${route} ${side}: after resize`);
    }
  });
});

describe('hostile numbers (1,000 seeds)', () => {
  test('every route kind is finite, inside the board, and never throws, with bad boxes, ends, kinds and sides', () => {
    const awful = [...HOSTILE, 0, -1, 1e9, -1e9, 0.0001];
    for (let seed = 1; seed <= 1000; seed += 1) {
      const random = rng(seed);
      const v = (sane: number): unknown => (random() < 0.3 ? pick(random, awful) : sane);
      const list = Array.from({ length: int(random, 0, 4) }, (_, i) => ({ id: `i${i}`, type: random() < 0.8 ? 'shape' : pick(random, ['sticky', 'stroke', 'text']), shape: random() < 0.8 ? pick(random, SHAPE_KINDS) : pick(random, awful), x: v(random() * 1000), y: v(random() * 1000), w: v(20 + random() * 300), h: v(20 + random() * 300), rotation: v(random() * 90) }));
      const end = (): unknown => (random() < 0.5 ? { item: random() < 0.85 ? `i${int(random, 0, 4)}` : pick(random, awful), side: random() < 0.7 ? pick(random, ['auto', 'top', 'right', 'bottom', 'left']) : pick(random, awful), at: v(random()) } : { x: v(random() * 1000), y: v(random() * 1000) });
      const items = itemsOf(list as Record<string, unknown>[]);
      for (const route of ['straight', 'curved', 'elbow', pick(random, awful)]) {
        const c = { id: 'c', type: 'connector', route, from: end(), to: random() < 0.1 ? pick(random, awful) : end() } as unknown as BoardItem;
        let r: ReturnType<typeof routeConnector> | undefined;
        assert.doesNotThrow(() => {
          r = routeConnector(c, items);
        }, `seed ${seed} ${String(route)}`);
        assert.ok(r !== undefined && r.points.length >= 2, `seed ${seed}: points`);
        for (const p of r!.points) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Math.abs(p.x) <= BOARD_COORD_MAX && Math.abs(p.y) <= BOARD_COORD_MAX, `seed ${seed} ${String(route)}: ${JSON.stringify(p)}`);
      }
    }
  });

  test('the shape helpers give null, not an error, for nothing to meet', () => {
    for (const bad of HOSTILE) {
      assert.doesNotThrow(() => shapeSidePoint(bad as string, BOX, 'top', 0.5));
      assert.doesNotThrow(() => shapeSidePoint('star', { x: bad as number, y: 0, w: bad as number, h: 10 }, 'left', bad as number));
      assert.doesNotThrow(() => shapeOutlineExit('star', BOX, { x: bad as number, y: bad as number }));
    }
    assert.equal(shapeSidePoint('star', { x: 0, y: 0, w: 0, h: 10 }, 'top', 0.5), null);
    assert.equal(shapeSidePoint('banana', BOX, 'top', 0.5), null);
    assert.equal(shapeOutlineExit('star', BOX, { x: NaN, y: 0 }), null);
  });
});

describe('speed', () => {
  test('routing 400 connectors to custom shapes takes well under a frame', () => {
    const list: Record<string, unknown>[] = [];
    for (let i = 0; i < 500; i += 1) list.push(shape(`s${i}`, CUSTOM[i % CUSTOM.length]!, { x: (i % 25) * 300, y: Math.floor(i / 25) * 300, w: 160, h: 100 }));
    const items = itemsOf(list);
    const connectors = Array.from({ length: 400 }, (_, i) => conn(['straight', 'curved'][i % 2]!, { item: `s${i}` }, { item: `s${i + 1}` }));
    for (const c of connectors) routeConnector(c, items);
    const t = performance.now();
    for (const c of connectors) routeConnector(c, items);
    const ms = performance.now() - t;
    process.stderr.write(`route: 400 straight and curved connectors to custom outlines ${ms.toFixed(1)} ms\n`);
    assert.ok(ms < 33, `${ms} ms`);
  });
});
