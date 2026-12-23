// Three rules for connector ends: an end on a turned item meets the outline the user sees, a right-angle line
// between two items that are close takes a plain one or two corner way, and an arrow tip stops just short of the
// item it points at.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { routeConnector, routeItems } from '../../../src/shared/board/route.ts';
import type { BoardItem, BoardPage } from '../../../src/shared/board/schema.ts';
import { arrowGap, gapTips } from '../../../src/shared/board/scene/shapes.ts';
import { board, page, parsed } from './helpers.ts';

const shape = (id: string, x: number, y: number, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id, type: 'shape', shape: 'rect', x, y, w: 100, h: 60, ...extra });
const route = (items: Record<string, unknown>[], from: unknown, to: unknown, kind: string, more: Record<string, unknown> = {}) => {
  const map = routeItems(parsed(board([page('p', items)])).pages[0] as BoardPage);
  return routeConnector({ id: 'c', type: 'connector', from, to, route: kind, ...more } as unknown as BoardItem, map, map.values()).points;
};
const round = (points: readonly { x: number; y: number }[]) => points.map((p) => [Math.round(p.x), Math.round(p.y)]);

describe('a turned item', () => {
  // 100 x 60 turned a quarter: it is seen as 60 x 100, from x 20 to 80 and y -20 to 80.
  const items = [shape('a', 0, 0, { rotation: 90 })];

  test('a side kept by the end is where that side is drawn', () => {
    assert.deepEqual(round(route(items, { item: 'a', side: 'right' }, { x: 300, y: 300 }, 'straight'))[0], [50, 80]);
  });

  test('an end with no side leaves the drawn outline', () => {
    assert.deepEqual(round(route(items, { item: 'a' }, { x: 400, y: 30 }, 'straight'))[0], [80, 30]);
  });

  test('a right-angle line starts there too and stays right-angled', () => {
    const points = route(items, { item: 'a', side: 'right' }, { x: 300, y: 300 }, 'elbow');
    assert.deepEqual(round(points)[0], [50, 80]);
    assert.ok(points.every((p, i) => i === 0 || Math.abs(p.x - points[i - 1]!.x) < 1e-6 || Math.abs(p.y - points[i - 1]!.y) < 1e-6), JSON.stringify(points));
  });
});

describe('a right-angle line between items that are close', () => {
  test('facing sides are joined by one step half way, not by a way round', () => {
    const points = route([shape('a', 0, 0), shape('b', 144, 50)], { item: 'a', side: 'right' }, { item: 'b', side: 'left' }, 'elbow');
    assert.deepEqual(round(points), [[100, 30], [122, 30], [122, 80], [144, 80]]);
  });

  test('when the gap is tight the end with the arrowhead gets the longer leg', () => {
    const points = route([shape('a', 0, 0), shape('b', 132, 50)], { item: 'a', side: 'right' }, { item: 'b', side: 'left' }, 'elbow');
    assert.equal(points.length, 4);
    assert.ok(points[3]!.x - points[2]!.x >= 20.75, JSON.stringify(points));
  });

  test('a thicker line needs longer legs, so the same gap is not plain for it', () => {
    const items = [shape('a', 0, 0), shape('b', 132, 50)];
    const thick = route(items, { item: 'a', side: 'right' }, { item: 'b', side: 'left' }, 'elbow', { line: { weight: 4 } });
    assert.notDeepEqual(round(thick), round(route(items, { item: 'a', side: 'right' }, { item: 'b', side: 'left' }, 'elbow')));
  });

  test('a shape in the way still sends the line round it', () => {
    const wall = shape('w', 160, -100, { w: 40, h: 300 });
    const points = route([shape('a', 0, 0), shape('b', 300, 0), wall], { item: 'a', side: 'right' }, { item: 'b', side: 'left' }, 'elbow');
    assert.ok(points.some((p) => p.y < -100 || p.y > 200), JSON.stringify(points));
  });
});

describe('the gap before an arrow tip', () => {
  test('only an end on an item with a head stops short, by a few units along its last stretch', () => {
    const points = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 100 }];
    gapTips(points, [false, true], arrowGap(2.5));
    assert.deepEqual(points, [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 100 - 5.25 }]);
  });

  test('a stretch too short to shorten is left alone', () => {
    const points = [{ x: 0, y: 0 }, { x: 6, y: 0 }];
    gapTips(points, [true, true], 5.25);
    assert.deepEqual(points, [{ x: 0, y: 0 }, { x: 6, y: 0 }]);
  });
});
