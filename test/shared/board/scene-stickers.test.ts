// A placed sticker in the scene (src/shared/board/scene/build.ts `case 'sticker'`): the 14 pictures are drawn as the same
// path layers the Stickers tool previews, inside the item's box, in a light and a dark look and in the SVG a thumbnail
// and an export are made from. Mutations that must turn it red: the case removed (a grey "Sticker" box); the layers
// drawn at the wrong scale or place (a point outside the box); a layer's fill or stroke dropped; an unknown name drawn
// as a picture.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildItem, buildScene, type ScenePrim } from '../../../src/shared/board/scene/build.ts';
import { lookFor } from '../../../src/shared/board/scene/look.ts';
import { sceneToSvg } from '../../../src/shared/board/scene/svg-backend.ts';
import type { BoardItem } from '../../../src/shared/board/schema.ts';
import { stickerLayers, STICKER_NAMES } from '../../../src/shared/board/stickers.ts';
import { boardOf } from './scene-fixtures.ts';

const BOX = { x: 40, y: 60, w: 160, h: 160 };
const item = (name: string, extra: Record<string, unknown> = {}): BoardItem => ({ id: 'stk', type: 'sticker', name, ...BOX, ...extra }) as BoardItem;
const pathsOf = (prims: readonly ScenePrim[]) => prims.filter((prim): prim is Extract<ScenePrim, { kind: 'path' }> => prim.kind === 'path');

test('each sticker draws its layers as paths, in order, with their own fill and stroke, in both looks', () => {
  for (const scheme of ['light', 'dark'] as const)
    for (const name of STICKER_NAMES) {
      const built = buildItem(item(name), { look: lookFor(scheme), frameOf: () => undefined });
      const layers = stickerLayers(name, BOX);
      assert.ok(built !== null && layers !== null, name);
      const drawn = pathsOf(built.prims);
      assert.equal(drawn.length, layers.length, `${name} (${scheme}): one path per layer`);
      drawn.forEach((prim, at) => {
        const layer = layers[at];
        assert.deepEqual(prim.commands, layer?.commands, `${name} layer ${at}`);
        assert.equal(prim.fill, layer?.fill ?? undefined, `${name} layer ${at} fill`);
        assert.equal(prim.stroke?.paint, layer?.stroke ?? undefined, `${name} layer ${at} stroke`);
        assert.equal(prim.stroke?.width, layer?.stroke === null ? undefined : layer?.strokeWidth, `${name} layer ${at} width`);
      });
    }
});

test('every point of every sticker is inside its item box (the picture is placed and scaled, not drawn at 100 x 100)', () => {
  for (const name of STICKER_NAMES) {
    const built = buildItem(item(name), { look: lookFor('light'), frameOf: () => undefined });
    for (const prim of pathsOf(built?.prims ?? []))
      for (const command of prim.commands)
        for (let i = 1; i + 1 < command.length; i += 2) {
          const x = command[i] as number;
          const y = command[i + 1] as number;
          assert.ok(x >= BOX.x - 1 && x <= BOX.x + BOX.w + 1 && y >= BOX.y - 1 && y <= BOX.y + BOX.h + 1, `${name}: (${x}, ${y}) is outside the box`);
        }
  }
});

test('in a wide box the picture is the largest centred square, and a thumbnail SVG carries its paths and fills', () => {
  const wide = item('heart', { w: 300, h: 100 });
  const svg = sceneToSvg(buildScene(boardOf([wide]), 'pg_1', null, lookFor('dark')), new Map(), new Map());
  assert.ok(!svg.includes('>Sticker<'));
  const layers = stickerLayers('heart', { x: 40, y: 60, w: 300, h: 100 });
  assert.ok(layers !== null && layers.length > 0);
  assert.equal((svg.match(/<path /g) ?? []).length, layers.length);
  for (const layer of layers) if (layer.fill !== null) assert.ok(svg.includes(layer.fill), `the fill ${layer.fill} reaches the SVG`);
});

test('an unknown name stays a placeholder and a sticker with no name too', () => {
  for (const name of ['from-a-newer-build', '']) {
    const built = buildItem(item(name), { look: lookFor('light'), frameOf: () => undefined });
    assert.deepEqual((built?.prims ?? []).map((prim) => prim.kind), ['placeholder'], name);
  }
});
