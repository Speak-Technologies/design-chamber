// A stroke as geometry: brushes and pressure, bounds with room for the line, the variable-width outline, the render
// plan, the highlighter's blend and draw order, and what a hostile stroke item does (nothing, without throwing).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { blendFor, BRUSHES, BRUSH_IDS, brushOf, clampWidth, inkLayerOf, maxWidth, opacityFor, widthAt } from '../../../src/shared/board/ink/brushes.ts';
import { distanceToPolyline } from '../../../src/shared/board/ink/hit.ts';
import { strokeOutline } from '../../../src/shared/board/ink/outline.ts';
import type { InkPoint } from '../../../src/shared/board/ink/points.ts';
import { drawOrder, readStroke, strokeBounds, strokeFrame, strokePadding, strokeRenderPlan } from '../../../src/shared/board/ink/stroke.ts';
import { commandsBounds } from '../../../src/shared/board/scene/shapes.ts';
import { handStroke, HOSTILE } from './ink-helpers.ts';

describe('brushes and pressure', () => {
  test('every brush has three growing widths, and an unknown brush is the pen', () => {
    for (const id of BRUSH_IDS) {
      const b = BRUSHES[id];
      assert.ok(b.widths.thin < b.widths.medium && b.widths.medium < b.widths.thick, id);
      assert.ok(b.floor > 0 && b.floor <= 1 && b.gain >= 1 && b.opacity > 0 && b.opacity <= 1, id);
    }
    assert.equal(brushOf('felt-tip').id, 'pen');
    assert.equal(brushOf(undefined).id, 'pen');
    assert.equal(brushOf('__proto__').id, 'pen');
  });

  test('0.5 pressure is the nominal width; light touch thins to the floor, never below it; hard presses grow up to the gain', () => {
    const brush = BRUSHES.brush;
    assert.equal(widthAt(brush, 8, 0.5), 8);
    assert.equal(widthAt(brush, 8, 0), 8 * brush.floor);
    assert.equal(widthAt(brush, 8, -5), 8 * brush.floor, 'a negative pressure is the floor, not below');
    assert.equal(widthAt(brush, 8, 1), 8 * brush.gain);
    assert.equal(widthAt(brush, 8, 99), 8 * brush.gain);
    assert.ok(widthAt(brush, 8, 0.25) > widthAt(brush, 8, 0) && widthAt(brush, 8, 0.25) < 8);
    assert.equal(widthAt(brush, 8, NaN), 8, 'no usable pressure draws at nominal width');
  });

  test('a brush without pressure keeps its width at every pressure', () => {
    for (const p of [0, 0.2, 0.5, 0.9, 1]) {
      assert.equal(widthAt(BRUSHES.marker, 14, p), 14);
      assert.equal(widthAt(BRUSHES.highlighter, 24, p), 24);
    }
  });

  test('widths are clamped to what the scene draws, and bad widths are the pen\'s medium', () => {
    assert.equal(clampWidth(0), 0.5);
    assert.equal(clampWidth(9999), 200);
    for (const bad of HOSTILE.filter((h) => typeof h !== 'number' || !Number.isFinite(h))) assert.equal(clampWidth(bad), 4);
    assert.equal(maxWidth(BRUSHES.brush, 10), 18);
  });

  test('the highlighter multiplies on a light board, draws plainly and stronger on a dark one, and sits under other brushes', () => {
    assert.equal(blendFor(BRUSHES.highlighter, 'light'), 'multiply');
    assert.equal(blendFor(BRUSHES.highlighter, 'dark'), 'source-over');
    assert.equal(blendFor(BRUSHES.pen, 'light'), 'source-over');
    assert.ok(opacityFor(BRUSHES.highlighter, 'dark') > opacityFor(BRUSHES.highlighter, 'light'));
    assert.equal(opacityFor(BRUSHES.pen, 'dark'), 1);
    assert.equal(inkLayerOf('highlighter'), 0);
    assert.equal(inkLayerOf('pen'), 1);
    const order = drawOrder([{ brush: 'pen', n: 1 }, { brush: 'highlighter', n: 2 }, { brush: 'marker', n: 3 }, { brush: 'highlighter', n: 4 }]);
    assert.deepEqual(order.map((s) => (s as { n: number }).n), [2, 4, 1, 3]);
  });
});

describe('reading and bounding a stroke item', () => {
  const item = { id: 'k', type: 'stroke', x: 100, y: 200, brush: 'brush', width: 10, color: 'ink', points: [0, 0, 0.5, 40, 30, 0.5] };

  test('points are placed by the item origin; a stroke that is not one, or has no point, reads as null', () => {
    const g = readStroke(item);
    assert.deepEqual(g?.points.map((p) => [p.x, p.y]), [[100, 200], [140, 230]]);
    assert.equal(g?.brush.id, 'brush');
    assert.equal(readStroke({ ...item, type: 'sticker' }), null);
    assert.equal(readStroke({ ...item, points: [] }), null);
    assert.equal(readStroke(null), null);
    assert.equal(readStroke([]), null);
    assert.equal(readStroke('stroke'), null);
  });

  test('bounds hold the points plus half the widest the line gets', () => {
    const box = strokeBounds(item);
    const pad = strokePadding(BRUSHES.brush, 10);
    assert.deepEqual(box, { x: 100 - pad, y: 200 - pad, w: 40 + pad * 2, h: 30 + pad * 2 });
    assert.ok(pad >= 10 * BRUSHES.brush.gain / 2);
  });

  test('strokeFrame puts x, y at the points\' top left and the points relative to it', () => {
    const frame = strokeFrame([{ x: 50.123, y: -20, p: 0.5 }, { x: 80, y: 10, p: 1 }]);
    assert.deepEqual(frame, { x: 50.12, y: -20, w: 30, h: 30, points: [0, 0, 0.5, 29.88, 30, 1] });
    assert.equal(strokeFrame([]), null);
    assert.equal(strokeFrame([{ x: 5, y: 5, p: 1 }])?.w, 1, 'a dot has at least a 1 unit box');
  });

  test('a hostile stroke item never throws and never draws outside the board', () => {
    for (const bad of HOSTILE) {
      const hostile = { id: bad, type: 'stroke', x: bad, y: bad, width: bad, brush: bad, color: bad, points: [bad, bad, bad, 0, 0, 0.5, 1, 1, bad] };
      assert.doesNotThrow(() => readStroke(hostile));
      assert.doesNotThrow(() => strokeBounds(hostile));
      assert.doesNotThrow(() => strokeRenderPlan(hostile));
    }
    const huge = strokeBounds({ id: 'h', type: 'stroke', x: 1e300, y: -1e300, width: 1e300, points: [0, 0, 0.5, 1e300, 1e300, 0.5] });
    assert.ok(huge !== null && Object.values(huge).every(Number.isFinite) && Math.abs(huge.x) < 5_000_000);
  });
});

describe('the variable width outline', () => {
  const press = (n: number, p: (i: number) => number): InkPoint[] => Array.from({ length: n }, (_, i) => ({ x: i * 10, y: Math.sin(i / 3) * 12, p: p(i) }));

  test('a pressure line is thick where pressed and thin where light, and never thinner than the floor', () => {
    const points = press(30, (i) => (i < 15 ? 0.05 : 0.95));
    const out = strokeOutline(points, BRUSHES.brush, 10);
    const bounds = commandsBounds(out);
    assert.ok(bounds !== null && out[out.length - 1]?.[0] === 'Z');
    // The line's width near an x: twice the farthest an outline vertex there is from the centre line.
    const across = (x: number): number => {
      const near = out.filter((c) => c[0] !== 'Z' && Math.abs((c[1] as number) - x) < 25).map((c) => distanceToPolyline({ x: c[1] as number, y: c[2] as number }, points));
      return Math.max(...near) * 2;
    };
    assert.ok(across(280) > across(10) * 2, `heavy ${across(280)} vs light ${across(10)}`);
    assert.ok(across(40) >= BRUSHES.brush.floor * 10 * 0.9, 'the floor holds');
  });

  test('a single point is a round dot of the nominal width; no points is nothing', () => {
    const dot = strokeOutline([{ x: 5, y: 5, p: 0.5 }], BRUSHES.pen, 10);
    const b = commandsBounds(dot);
    assert.ok(b !== null && Math.abs(b.w - 10) < 0.5 && Math.abs(b.h - 10) < 0.5);
    assert.deepEqual(strokeOutline([], BRUSHES.pen, 10), []);
  });

  test('points on top of each other and a hairpin turn give finite numbers inside a bound', () => {
    const out = strokeOutline([{ x: 0, y: 0, p: 0.5 }, { x: 0, y: 0, p: 0.5 }, { x: 100, y: 0, p: 0.5 }, { x: 0, y: 0.001, p: 0.5 }], BRUSHES.pen, 8);
    for (const c of out) for (let i = 1; i < c.length; i += 1) assert.ok(Number.isFinite(c[i] as number));
    const b = commandsBounds(out);
    assert.ok(b !== null && b.x >= -20 && b.x + b.w <= 120);
  });

  test('every outline point lies within the padded bounds of its stroke item (200 seeds)', () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const points = handStroke(seed, 60);
      const item = { id: 's', type: 'stroke', x: 0, y: 0, brush: 'brush', width: 12, points: points.flatMap((p) => [p.x, p.y, p.p]) };
      const plan = strokeRenderPlan(item);
      const bounds = strokeBounds(item);
      assert.ok(plan !== null && bounds !== null && plan.bounds !== null);
      assert.equal(plan.kind, 'outline');
      assert.ok(plan.bounds.x >= bounds.x - 1e-6 && plan.bounds.y >= bounds.y - 1e-6 && plan.bounds.x + plan.bounds.w <= bounds.x + bounds.w + 1e-6 && plan.bounds.y + plan.bounds.h <= bounds.y + bounds.h + 1e-6, `seed ${seed}`);
    }
  });
});

describe('the render plan', () => {
  const base = { id: 's', type: 'stroke', x: 0, y: 0, width: 6, color: 'blue', points: [0, 0, 0.5, 30, 10, 0.5, 60, 0, 0.5] };

  test('a mouse stroke (no pressure) is a centre line at its width, whatever the brush', () => {
    for (const id of BRUSH_IDS) {
      const plan = strokeRenderPlan({ ...base, brush: id });
      assert.equal(plan?.kind, 'line', id);
      assert.deepEqual(plan?.commands, [['M', 0, 0], ['L', 30, 10], ['L', 60, 0]]);
      assert.equal(plan?.width, 6);
    }
  });

  test('a pen that reported pressure on a pressure brush is an outline; on the marker it stays a line', () => {
    const pressed = { ...base, points: [0, 0, 0.2, 30, 10, 0.9, 60, 0, 0.6] };
    assert.equal(strokeRenderPlan({ ...pressed, brush: 'brush' })?.kind, 'outline');
    assert.equal(strokeRenderPlan({ ...pressed, brush: 'marker' })?.kind, 'line');
    assert.equal(strokeRenderPlan({ ...pressed, brush: 'highlighter' })?.kind, 'line');
  });

  test('the plan carries the highlighter\'s blend for the scheme, its opacity and its layer', () => {
    const plan = strokeRenderPlan({ ...base, brush: 'highlighter' }, 'light');
    assert.deepEqual([plan?.blend, plan?.opacity, plan?.under], ['multiply', 0.35, true]);
    assert.equal(strokeRenderPlan({ ...base, brush: 'highlighter' }, 'dark')?.blend, 'source-over');
    assert.equal(strokeRenderPlan({ ...base, brush: 'crayon' })?.texture, true);
  });

  test('a line plan\'s bounds include half the width on every side', () => {
    const plan = strokeRenderPlan({ ...base, brush: 'pen' });
    assert.deepEqual(plan?.bounds, { x: -3, y: -3, w: 66, h: 16 });
  });
});
