// An illustration on the board (WP-W7): the agent's paths drawn at their own size or stretched into the item's box,
// colours through the look, and a sentence in a placeholder for a drawing that can't be shown.
// Mutations that must turn it red: ignore `w`/`h`; draw the good paths of a broken drawing; keep the stroke width when
// stretching; let a string from the file into a primitive.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { defaultSize } from '../../../src/shared/board/placement.ts';
import { buildItem, type SceneItem, type ScenePrim } from '../../../src/shared/board/scene/build.ts';
import { ILLUSTRATION_BROKEN, ILLUSTRATION_EMPTY, ILLUSTRATION_HIDDEN } from '../../../src/shared/board/scene/illustration.ts';
import { lightLook } from '../../../src/shared/board/scene/look.ts';
import { sceneToSvg } from '../../../src/shared/board/scene/svg-backend.ts';
import type { BoardItem } from '../../../src/shared/board/schema.ts';
import { keepsAspect } from '../../../src/ui/model/board/view-items.ts';

const art = (paths: unknown[], extra: Record<string, unknown> = {}, layer: Record<string, unknown> = {}): BoardItem =>
  ({ id: 'art', type: 'illustration', x: 100, y: 200, layers: [{ name: 'one', visible: true, paths, ...layer }], ...extra }) as unknown as BoardItem;

const built = (item: BoardItem): SceneItem => {
  const node = buildItem(item, { look: lightLook, frameOf: () => undefined });
  assert.ok(node);
  return node;
};
const paths = (node: SceneItem): Extract<ScenePrim, { kind: 'path' }>[] => node.prims.filter((prim): prim is Extract<ScenePrim, { kind: 'path' }> => prim.kind === 'path');
const message = (node: SceneItem): string => {
  const prim = node.prims[0];
  assert.equal(prim?.kind, 'placeholder');
  return prim?.kind === 'placeholder' ? prim.label : '';
};

const SQUARE = { d: 'M0 0 L100 0 L100 50 Z', fill: 'yellow', stroke: 'blue', width: 4 };

test('without w and h a drawing is its own size, from the item position', () => {
  const node = built(art([{ d: 'M10 20 L60 20 L60 40 Z', fill: 'yellow' }]));
  assert.deepEqual(node.box, { x: 100, y: 200, w: 60, h: 40 });
  assert.deepEqual(paths(node)[0]?.commands, [['M', 110, 220], ['L', 160, 220], ['L', 160, 240], ['Z']]);
});

test('w and h stretch the drawing and its line width', () => {
  // The box is the points' box, so the line hangs over it by half its width, and the redrawn bounds reach that far.
  const natural = built(art([SQUARE]));
  assert.deepEqual(natural.box, { x: 100, y: 200, w: 100, h: 50 });
  assert.equal(natural.bounds.x, 100 - 2 - 2);
  const double = built(art([SQUARE], { w: 200, h: 100 }));
  const path = paths(double)[0];
  assert.equal(path?.stroke?.width, 8);
  assert.deepEqual(path?.commands[0], ['M', 100, 200]);
  assert.deepEqual(path?.commands[1], ['L', 300, 200]);
  assert.equal(double.bounds.x, 100 - 4 - 2);
});

test('one side given keeps the other in proportion', () => {
  const item = art([{ d: 'M0 0 L100 0 L100 50 Z' }], { w: 200 });
  assert.deepEqual(defaultSize(item), { w: 200, h: 100 });
  assert.equal(built(item).box.h, 100);
  assert.deepEqual(defaultSize(art([{ d: 'M0 0 L100 0 L100 50 Z' }], { h: 25 })), { w: 50, h: 25 });
});

test('paths left of and above the position still sit inside the box', () => {
  const node = built(art([{ d: 'M-20 -10 L20 10 Z' }]));
  assert.deepEqual(node.box, { x: 100, y: 200, w: 40, h: 20 });
  assert.deepEqual(paths(node)[0]?.commands[0], ['M', 100, 200]);
});

test('fills take the block colour of their name, lines and other colours the ink', () => {
  const node = built(art([{ d: 'M0 0 L9 9', fill: 'blue', stroke: 'blue' }, { d: 'M0 0 L9 9', fill: 'ink' }, { d: 'M0 0 L9 9', fill: '#123456' }]));
  const [first, second, third] = paths(node);
  assert.equal(first?.fill, lightLook.paint('blue', 'shape'));
  assert.equal(first?.stroke?.paint, lightLook.paint('blue', 'line'));
  assert.equal(second?.fill, lightLook.paint('ink', 'text'));
  assert.equal(third?.fill, '#123456');
});

test('only commands, fill and stroke leave the file, and no text of it reaches the picture', () => {
  const hostile = art([{ d: 'M0 0 L9 9', fill: 'yellow', onload: 'alert(1)', href: 'http://x.test/a.svg' }], {}, { name: '<script>alert(1)</script>' });
  const node = built(hostile);
  for (const path of paths(node)) assert.deepEqual(Object.keys(path).sort(), ['commands', 'fill', 'kind']);
  const svg = sceneToSvg({ page: 'p', items: [node], bounds: node.bounds, faces: [], unplaced: [] }, new Map(), new Map());
  assert.match(svg, /<path /);
  assert.doesNotMatch(svg, /script|onload|href|alert/);
});

test('a drawing with a path that can not be read, or one over a limit, is the placeholder with a sentence', () => {
  assert.equal(message(built(art([{ d: 'M0 0 L9 9' }, { d: 'javascript:alert(1)' }]))), ILLUSTRATION_BROKEN);
  const commands = `M0 0${' L1 1'.repeat(25_000)}`;
  assert.equal(message(built(art([{ d: commands }]))), ILLUSTRATION_BROKEN);
  assert.equal(message(built(art([{ d: 'M0 0 L1e99 0' }]))), ILLUSTRATION_BROKEN);
  const node = built(art([{ d: 'nonsense' }]));
  assert.deepEqual({ w: node.box.w, h: node.box.h }, { w: 240, h: 160 });
});

test('an empty drawing and a fully hidden one say which', () => {
  assert.equal(message(built(art([]))), ILLUSTRATION_EMPTY);
  assert.equal(message(built(art([SQUARE], {}, { visible: false }))), ILLUSTRATION_HIDDEN);
  assert.equal(message(built({ id: 'art', type: 'illustration', x: 0, y: 0 } as unknown as BoardItem)), ILLUSTRATION_BROKEN);
});

test('a corner resize keeps a drawing in proportion', () => {
  assert.equal(keepsAspect('illustration'), true);
  assert.equal(keepsAspect('shape'), false);
});
