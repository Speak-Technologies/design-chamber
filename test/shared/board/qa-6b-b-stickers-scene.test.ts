// QA round 3 (PR 6b, part B) regression: a sticker the Stickers tool places is drawn on the board as its picture.
// At 309586f2 `buildItem` has no `sticker` case, so every sticker (a heart included) is drawn as the grey placeholder
// box labelled "Sticker" on the board, in thumbnails, exports and `dc look`. The feature doc says only "a sticker
// name this build doesn't know shows as a placeholder".

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildItem, buildScene } from '../../../src/shared/board/scene/build.ts';
import { lookFor } from '../../../src/shared/board/scene/look.ts';
import { sceneToSvg } from '../../../src/shared/board/scene/svg-backend.ts';
import type { BoardItem } from '../../../src/shared/board/schema.ts';
import { STICKER_NAMES } from '../../../src/shared/board/stickers.ts';
import { boardOf } from './scene-fixtures.ts';

const sticker = (name: string): BoardItem => ({ id: 'stk', type: 'sticker', name, x: 40, y: 40, w: 120, h: 120 }) as BoardItem;
const kinds = (name: string, scheme: 'light' | 'dark'): string[] => (buildItem(sticker(name), { look: lookFor(scheme), frameOf: () => undefined })?.prims ?? []).map((prim) => prim.kind);

test('every sticker of the set is drawn as its picture, never as the "Sticker" placeholder (light and dark)', () => {
  assert.equal(STICKER_NAMES.length, 14);
  for (const scheme of ['light', 'dark'] as const)
    for (const name of STICKER_NAMES) {
      const drawn = kinds(name, scheme);
      assert.ok(!drawn.includes('placeholder'), `${name} (${scheme}) is drawn as a placeholder box`);
      assert.ok(drawn.includes('path'), `${name} (${scheme}) draws no path`);
    }
});

test('the picture reaches the SVG every thumbnail and export is made from, inside the item box', () => {
  const svg = sceneToSvg(buildScene(boardOf([sticker('heart')]), 'pg_1', null, lookFor('light')), new Map(), new Map());
  assert.ok(!svg.includes('>Sticker<'), 'the SVG shows the word "Sticker" instead of the heart');
  assert.ok(/<path /.test(svg), 'the SVG has no path for the heart');
});

test('a sticker name this build does not know is still a placeholder, and nothing of the name is used as a path', () => {
  for (const name of ['from-a-newer-build', '../../etc/passwd', 'assets/x.svg', '__proto__', 'constructor']) {
    assert.deepEqual(kinds(name, 'light'), ['placeholder'], name);
  }
});
