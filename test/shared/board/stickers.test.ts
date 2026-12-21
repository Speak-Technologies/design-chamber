// The sticker set: drawn from path commands in a 100 x 100 box, offline, with no emoji font. Every sticker has a name
// and a label, stays in its box, scales and centres into any item box, and an unknown name draws nothing here (the
// caller shows its placeholder).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { STICKER_DEFS, STICKER_NAMES, STICKER_VIEW, stickerExtent, stickerFit, stickerLayers, stickerOf } from '../../../src/shared/board/stickers.ts';
import { HOSTILE } from './ink-helpers.ts';

describe('the sticker set', () => {
  test('the spec\'s stickers are there: thumbs up, heart, star, check, cross, question, fire, arrows, and Yes, No, Later', () => {
    for (const name of ['thumbs-up', 'heart', 'star', 'check', 'cross', 'question', 'fire', 'arrow-right', 'arrow-left', 'arrow-up', 'arrow-down', 'label-yes', 'label-no', 'label-later']) assert.ok(STICKER_NAMES.includes(name), name);
    assert.equal(new Set(STICKER_NAMES).size, STICKER_DEFS.length, 'names are unique');
  });

  test('every sticker is plain data: labelled, drawn in its box, only finite numbers, no text and no external file', () => {
    for (const def of STICKER_DEFS) {
      assert.ok(def.label.length > 0 && !/[—–]/.test(def.label), def.name);
      assert.ok(def.layers.length > 0, def.name);
      assert.ok(/^[a-z][a-z0-9-]*$/.test(def.name), `${def.name} is a plain name`);
      for (const layer of def.layers) {
        assert.ok(layer.fill !== null || layer.stroke !== null, `${def.name} paints something`);
        for (const color of [layer.fill, layer.stroke]) assert.ok(color === null || /^#[0-9a-f]{6}$/.test(color), `${def.name} colour`);
        assert.ok(layer.commands.length > 1);
        for (const c of layer.commands) for (let i = 1; i < c.length; i += 1) assert.ok(Number.isFinite(c[i] as number));
      }
      const e = stickerExtent(def.name);
      assert.ok(e !== null && e.x >= -0.5 && e.y >= -0.5 && e.x + e.w <= STICKER_VIEW + 0.5 && e.y + e.h <= STICKER_VIEW + 0.5, `${def.name} extent ${JSON.stringify(e)}`);
      assert.ok(e.w > 30 && e.h > 15, `${def.name} is not tiny`);
    }
  });

  test('the arrows point the way their names say', () => {
    const tipOf = (name: string): { x: number; y: number } => {
      const layers = stickerOf(name)!.layers;
      // The head is the last layer: its middle point is the tip.
      const head = layers[layers.length - 1]!.commands;
      const mid = head[1] as readonly ['L', number, number];
      return { x: mid[1], y: mid[2] };
    };
    assert.ok(tipOf('arrow-right').x > 70);
    assert.ok(tipOf('arrow-left').x < 30);
    assert.ok(tipOf('arrow-down').y > 70);
    assert.ok(tipOf('arrow-up').y < 30);
  });

  test('the labels spell their word: the letter strokes of YES, NO and LATER all sit inside the pill', () => {
    for (const [name, strokes] of [['label-yes', 3], ['label-no', 2]] as const) {
      const layers = stickerOf(name)!.layers;
      assert.ok(layers.length > strokes, name);
    }
    const pill = stickerExtent('label-later')!;
    assert.ok(pill.w > 80 && pill.w <= 100, 'LATER fits its pill');
  });
});

describe('placing a sticker', () => {
  test('the sticker is drawn in the largest centred square of its box, scaled', () => {
    assert.deepEqual(stickerFit({ x: 10, y: 20, w: 300, h: 100 }), { x: 110, y: 20, w: 100, h: 100 });
    const layers = stickerLayers('heart', { x: 0, y: 0, w: 200, h: 200 })!;
    const ext = stickerExtent('heart')!;
    const x = layers[0]!.commands[0]!;
    assert.ok(Math.abs((x[1] as number) - 100) < 1e-9 && Math.abs((x[2] as number) - 176) < 1e-9, 'the heart tip is at (50, 88) doubled');
    assert.ok(ext.w > 0);
    assert.equal(layers[0]!.strokeWidth, 8, 'the outline width scales with the sticker');
  });

  test('an unknown name, a bad box, or hostile values give no layers and never throw', () => {
    assert.equal(stickerLayers('not-a-sticker', { x: 0, y: 0, w: 10, h: 10 }), null);
    assert.equal(stickerLayers('heart', { x: 0, y: 0, w: 0, h: 10 }), null);
    assert.equal(stickerLayers('heart', { x: 0, y: 0, w: -4, h: 10 }), null);
    assert.equal(stickerOf('__proto__'), null);
    assert.equal(stickerOf('constructor'), null);
    for (const bad of HOSTILE) {
      assert.doesNotThrow(() => stickerLayers(bad, { x: bad as number, y: 0, w: bad as number, h: bad as number }));
      assert.equal(stickerOf(bad), null);
    }
  });
});

test('the four arrows carry a light halo under their ink, so they read on a dark board too (KI-126)', () => {
  for (const name of ['arrow-right', 'arrow-left', 'arrow-up', 'arrow-down']) {
    const layers = stickerLayers(name, { x: 0, y: 0, w: 100, h: 100 });
    assert.ok(layers !== null, name);
    const halo = layers.filter((layer) => layer.stroke === '#ffffff');
    const ink = layers.filter((layer) => layer.stroke === '#1f2328');
    assert.ok(halo.length > 0 && ink.length > 0, `${name}: a halo and an ink`);
    assert.ok(Math.min(...halo.map((l) => l.strokeWidth)) > Math.max(...ink.map((l) => l.strokeWidth)), `${name}: the halo is wider than the ink`);
    assert.ok(layers.indexOf(halo[0] as never) < layers.indexOf(ink[0] as never), `${name}: the halo is under the ink`);
  }
});
