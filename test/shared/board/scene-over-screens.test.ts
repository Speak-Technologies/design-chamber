// Words of a drawing with nothing behind them, over a canvas's screens (documentation/features/canvas-drawing.md): a
// screen can be light or dark whatever the app's theme is, so they get an edge in the opposite tone.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildItem, type ScenePrim, type SceneText } from '../../../src/shared/board/scene/build.ts';
import { darkLook, hexContrast, lightLook, overScreens } from '../../../src/shared/board/scene/look.ts';
import { sceneToSvg } from '../../../src/shared/board/scene/svg-backend.ts';
import type { BoardItem } from '../../../src/shared/board/schema.ts';

const shape = (fill: string): BoardItem => ({ id: 's', type: 'shape', shape: 'rect', x: 0, y: 0, w: 300, h: 200, color: 'terracotta', fill, text: 'Label' }) as BoardItem;
const words: BoardItem = { id: 't', type: 'text', x: 0, y: 0, w: 300, text: 'Words', color: 'terracotta', size: 'xl' } as BoardItem;
const texts = (prims: readonly ScenePrim[]): SceneText[] => prims.flatMap((prim) => (prim.kind === 'text' ? [prim] : prim.kind === 'group-clip' ? texts(prim.prims) : []));
const textOf = (item: BoardItem, look: typeof lightLook): SceneText => {
  const [found] = texts(buildItem(item, { look, frameOf: () => undefined })?.prims ?? []);
  assert.ok(found !== undefined);
  return found;
};

for (const [name, look] of [['light', lightLook], ['dark', darkLook]] as const) {
  test(`${name}: an outline's label and plain words read on a light and on a dark screen`, () => {
    for (const item of [shape('hollow'), words]) {
      const { paint, halo } = textOf(item, overScreens(look));
      assert.ok(halo !== undefined, 'they have an edge');
      assert.ok(hexContrast(paint, halo) >= 4.5, `the edge sets them apart (${hexContrast(paint, halo).toFixed(1)})`);
      for (const screen of ['#ffffff', '#111111']) assert.ok(Math.max(hexContrast(paint, screen), hexContrast(halo, screen)) >= 4.5, `on ${screen}`);
    }
  });
  test(`${name}: words on a fill of their own, and a whiteboard's, have none`, () => {
    for (const fill of ['fill', 'outline']) assert.equal(textOf(shape(fill), overScreens(look)).halo, undefined);
    assert.equal(textOf(shape('hollow'), look).halo, undefined);
    assert.equal(textOf(words, look).halo, undefined);
  });
}
void sceneToSvg;
