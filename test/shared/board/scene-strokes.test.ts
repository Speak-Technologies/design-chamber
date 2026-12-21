// Strokes in the scene: every renderer draws what the brush says (its width, opacity, ends and blend, a pressure
// outline for a pen that reported pressure), in the board's light or dark colours, with highlighters under the other
// strokes; a hostile stroke draws nothing and never throws; a busy board builds inside the frame budget.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { lookFor } from '../../../src/shared/board/scene/look.ts';
import { buildItem, buildScene, type ScenePrim } from '../../../src/shared/board/scene/build.ts';
import { sceneToSvg } from '../../../src/shared/board/scene/svg-backend.ts';
import type { BoardItem } from '../../../src/shared/board/schema.ts';
import { flatOf, handStroke, HOSTILE } from './ink-helpers.ts';
import { boardOf } from './scene-fixtures.ts';
import { finishStroke } from '../../../src/shared/board/ink/finish.ts';

const light = lookFor('light');
const dark = lookFor('dark');
const stroke = (id: string, extra: Record<string, unknown> = {}): BoardItem =>
  ({ id, type: 'stroke', x: 100, y: 100, w: 60, h: 10, width: 8, color: 'ink', points: [0, 0, 0.5, 30, 10, 0.5, 60, 0, 0.5], ...extra }) as BoardItem;
const ctx = (look = light) => ({ look, frameOf: () => undefined });
const pathOf = (item: BoardItem, look = light): Extract<ScenePrim, { kind: 'path' }> => {
  const prim = buildItem(item, ctx(look))?.prims[0];
  assert.ok(prim?.kind === 'path', 'a path');
  return prim;
};
const svgOf = (items: BoardItem[], look = light): string => sceneToSvg(buildScene(boardOf(items), 'pg_1', null, look), new Map(), new Map());

describe('a stroke is drawn as its brush says', () => {
  test('a mouse stroke is the centre line at its width with round ends; no brush is the pen', () => {
    const p = pathOf(stroke('a'));
    assert.deepEqual(p.commands, [['M', 100, 100], ['L', 130, 110], ['L', 160, 100]]);
    assert.equal(p.stroke?.width, 8);
    assert.equal(p.stroke?.cap, 'round');
    assert.equal(p.fill, undefined);
    assert.equal(p.blend, undefined);
  });

  test('the marker and the highlighter have flat ends; the crayon is a little see-through', () => {
    assert.equal(pathOf(stroke('m', { brush: 'marker' })).stroke?.cap, 'butt');
    assert.equal(pathOf(stroke('h', { brush: 'highlighter' })).stroke?.cap, 'butt');
    assert.match(pathOf(stroke('c', { brush: 'crayon' })).stroke?.paint ?? '', /^#[0-9a-f]{6}eb$/, '0.92 opacity is alpha eb');
    assert.match(pathOf(stroke('p', { brush: 'pen' })).stroke?.paint ?? '', /^#[0-9a-f]{6}$/, 'opaque stays plain');
    assert.match(svgOf([stroke('m', { brush: 'marker' })]), /stroke-linecap="butt"/);
  });

  test('the highlighter is see-through, takes block colours, and multiplies on a light board only', () => {
    const l = pathOf(stroke('h', { brush: 'highlighter', color: 'yellow' }), light);
    const d = pathOf(stroke('h', { brush: 'highlighter', color: 'yellow' }), dark);
    assert.match(l.stroke?.paint ?? '', /^#[0-9a-f]{6}59$/, '0.35 opacity');
    assert.match(d.stroke?.paint ?? '', /^#[0-9a-f]{6}80$/, 'a little stronger on dark');
    assert.equal(l.blend, 'multiply');
    assert.equal(d.blend, undefined);
    assert.notEqual(l.stroke?.paint, d.stroke?.paint, 'the colour follows the scheme');
    assert.match(pathOf(stroke('h2', { brush: 'highlighter', color: undefined }), light).stroke?.paint ?? '', /59$/, 'a highlighter with no colour is yellow, not grey ink');
  });

  test('ink is near-black on a light board and near-white on a dark one', () => {
    assert.notEqual(pathOf(stroke('i'), light).stroke?.paint, pathOf(stroke('i'), dark).stroke?.paint);
    assert.equal(pathOf(stroke('i'), light).stroke?.paint, light.paint('ink', 'stroke'));
    assert.equal(pathOf(stroke('i', { color: '#336699' }), dark).stroke?.paint, '#336699');
  });

  test('a pen that reported pressure on the brush draws a filled outline, with the item box around it', () => {
    const pressed = stroke('b', { brush: 'brush', points: [0, 0, 0.2, 30, 10, 0.9, 60, 0, 0.6] });
    const node = buildItem(pressed, ctx())!;
    const p = node.prims[0];
    assert.ok(p?.kind === 'path' && p.fill !== undefined && p.stroke === undefined);
    assert.equal(p.commands[p.commands.length - 1]?.[0], 'Z');
    assert.ok(node.box.w > 60 && node.box.h > 10, 'the box includes the line width');
    assert.match(svgOf([pressed]), /<path d="M[^"]+Z" fill="#[0-9a-f]{6}"\/>/);
    // The marker ignores pressure.
    assert.equal(pathOf({ ...pressed, brush: 'marker' } as BoardItem).stroke?.width, 8);
  });

  test('the item box holds the drawn line, width included', () => {
    const node = buildItem(stroke('a', { width: 10 }), ctx())!;
    assert.deepEqual(node.box, { x: 95, y: 95, w: 70, h: 20 });
  });

  test('a stroke with no usable point, or hostile numbers, draws nothing and never throws', () => {
    assert.deepEqual(buildItem(stroke('e', { points: [] }), ctx())?.prims, []);
    for (const bad of HOSTILE) {
      const hostile = stroke('x', { x: bad, y: bad, width: bad, brush: bad, color: bad, points: [bad, bad, bad, 5, 5, bad] });
      assert.doesNotThrow(() => buildItem(hostile, ctx()));
      assert.doesNotThrow(() => svgOf([hostile]));
    }
  });
});

describe('draw order', () => {
  test('highlighters are drawn under the other strokes, in their slots; everything else keeps its place', () => {
    const items = [
      stroke('pen1'),
      { id: 'note', type: 'sticky', x: 0, y: 0, w: 100, h: 100, text: 'x' } as BoardItem,
      stroke('hl1', { brush: 'highlighter', color: 'yellow' }),
      stroke('pen2', { brush: 'marker' }),
      stroke('hl2', { brush: 'highlighter', color: 'blue' }),
    ];
    const ids = buildScene(boardOf(items), 'pg_1', null, light).items.map((i) => i.id);
    assert.deepEqual(ids, ['hl1', 'note', 'hl2', 'pen1', 'pen2']);
  });

  test('with only highlighters, or none, the file order stands', () => {
    const only = [stroke('a', { brush: 'highlighter' }), stroke('b', { brush: 'highlighter' })];
    assert.deepEqual(buildScene(boardOf(only), 'pg_1', null, light).items.map((i) => i.id), ['a', 'b']);
    const plain = [stroke('a'), stroke('b', { brush: 'brush' })];
    assert.deepEqual(buildScene(boardOf(plain), 'pg_1', null, light).items.map((i) => i.id), ['a', 'b']);
  });

  test('the order holds in a region query too, and a hostile brush name is the pen', () => {
    const items = [stroke('p'), stroke('h', { brush: 'highlighter' }), stroke('q', { brush: '__proto__' })];
    assert.deepEqual(buildScene(boardOf(items), 'pg_1', { x: 0, y: 0, w: 500, h: 500 }, light).items.map((i) => i.id), ['h', 'p', 'q']);
  });
});

describe('speed', () => {
  test('2,000 strokes and 500 shapes: the visible part builds inside a frame, the whole page inside a second', () => {
    const items: BoardItem[] = [];
    for (let i = 0; i < 2000; i += 1) {
      const points = finishStroke(flatOf(handStroke(i + 1, 400, i % 3 === 0)), { zoom: 1 }).points;
      const ox = (i % 50) * 400;
      const oy = Math.floor(i / 50) * 400;
      items.push({ id: `k${i}`, type: 'stroke', x: ox, y: oy, w: 300, h: 300, brush: ['pen', 'brush', 'marker', 'highlighter', 'crayon'][i % 5], width: 6, color: 'ink', points: points.flatMap((p) => [p.x % 300, p.y % 300, p.p]) } as BoardItem);
    }
    for (let i = 0; i < 500; i += 1) items.push({ id: `s${i}`, type: 'shape', shape: ['rect', 'cloud', 'star', 'person', 'cylinder'][i % 5], x: (i % 25) * 800, y: Math.floor(i / 25) * 800, w: 160, h: 100 } as BoardItem);
    const board = boardOf(items);
    const region = { x: 0, y: 0, w: 8000, h: 4000 };
    const time = (f: () => unknown): number => {
      const t = performance.now();
      f();
      return performance.now() - t;
    };
    for (let i = 0; i < 3; i += 1) buildScene(board, 'pg_1', region, light);
    const visible = Math.min(...[0, 1, 2, 3, 4].map(() => time(() => buildScene(board, 'pg_1', region, light))));
    const whole = time(() => buildScene(board, 'pg_1', null, light));
    process.stderr.write(`scene: visible region (about ${buildScene(board, 'pg_1', region, light).items.length} items) ${visible.toFixed(1)} ms, whole 2,500 items ${whole.toFixed(0)} ms\n`);
    assert.ok(visible < 33, `visible ${visible} ms`);
    assert.ok(whole < 1000, `whole ${whole} ms`);
  });
});
