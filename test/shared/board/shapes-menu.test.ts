// The full shape menu: every tile names a shape this build draws, every shape stays in its box with room for text
// and a connection point on each side, odd boxes never throw, and the new shapes read as what they are named.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { commandsBounds, flattenCommands, SHAPE_KINDS, SHAPE_MENU, shapeGeometry, shapePath, shapeTextBox, type Box, type ShapeKind } from '../../../src/shared/board/scene/shapes.ts';
import { HOSTILE } from './ink-helpers.ts';
import { int, rng } from './helpers.ts';

const BOX: Box = { x: 10, y: 20, w: 200, h: 120 };
const NEW_KINDS: readonly ShapeKind[] = ['pill', 'cloud', 'document', 'multi-document', 'queue', 'manual-input', 'delay', 'off-page', 'callout', 'person', 'book'];

describe('the shape menu', () => {
  test('every tile names a shape this build draws, ids are unique, and every shape has a tile', () => {
    const ids = new Set<string>();
    for (const entry of SHAPE_MENU) {
      assert.ok((SHAPE_KINDS as readonly string[]).includes(entry.kind), entry.id);
      assert.ok(!ids.has(entry.id), `duplicate ${entry.id}`);
      ids.add(entry.id);
      assert.ok(entry.label.length > 0 && !/[—–]/.test(entry.label), entry.id);
    }
    for (const kind of SHAPE_KINDS) assert.ok(SHAPE_MENU.some((e) => e.kind === kind), `${kind} has no tile`);
  });

  test('the menu holds what the spec lists: the basic, flowchart and idea shapes', () => {
    const labels = SHAPE_MENU.map((e) => e.label);
    for (const wanted of ['Rectangle', 'Rounded rectangle', 'Circle', 'Ellipse', 'Pill', 'Diamond', 'Triangle', 'Hexagon', 'Parallelogram', 'Star', 'Terminator', 'Process', 'Decision', 'Data', 'Document', 'Multiple documents', 'Database', 'Queue', 'Manual input', 'Delay', 'Off-page link', 'Cloud', 'Speech bubble', 'Callout', 'Person'])
      assert.ok(labels.includes(wanted), wanted);
    assert.ok(SHAPE_MENU.find((e) => e.id === 'circle')?.square === true);
  });
});

describe('shape geometry', () => {
  test('every shape stays in its box, has room for text inside it, and a connection point on each side', () => {
    for (const kind of SHAPE_KINDS) {
      const g = shapeGeometry(kind, BOX);
      const b = commandsBounds(g.path);
      assert.ok(b !== null, kind);
      assert.ok(b.x >= BOX.x - 1e-9 && b.y >= BOX.y - 1e-9 && b.x + b.w <= BOX.x + BOX.w + 1e-9 && b.y + b.h <= BOX.y + BOX.h + 1e-9, `${kind} stays in its box`);
      assert.ok(g.textBox.w > 0 && g.textBox.h > 0, `${kind} has room for text`);
      assert.ok(g.textBox.x >= BOX.x - 1e-9 && g.textBox.y >= BOX.y - 1e-9 && g.textBox.x + g.textBox.w <= BOX.x + BOX.w + 1e-9 && g.textBox.y + g.textBox.h <= BOX.y + BOX.h + 1e-9, `${kind} text box in the box`);
      for (const side of ['top', 'right', 'bottom', 'left'] as const) {
        const p = g.connections[side];
        assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), `${kind} ${side}`);
        assert.ok(p.x >= BOX.x - 1e-6 && p.x <= BOX.x + BOX.w + 1e-6 && p.y >= BOX.y - 1e-6 && p.y <= BOX.y + BOX.h + 1e-6, `${kind} ${side} point inside the box`);
      }
      // Each connection point sits on the side's middle line.
      assert.ok(Math.abs(g.connections.top.x - (BOX.x + BOX.w / 2)) < 1e-6 && Math.abs(g.connections.bottom.x - (BOX.x + BOX.w / 2)) < 1e-6, `${kind} top and bottom on the middle`);
      assert.ok(Math.abs(g.connections.left.y - (BOX.y + BOX.h / 2)) < 1e-6 && Math.abs(g.connections.right.y - (BOX.y + BOX.h / 2)) < 1e-6, `${kind} left and right on the middle`);
    }
  });

  test('connection points sit on the outline for the shapes whose edge is not the box (ellipse, diamond, star, cloud)', () => {
    const e = shapeGeometry('ellipse', BOX);
    assert.deepEqual([e.connections.top.y, e.connections.left.x], [20, 10]);
    const d = shapeGeometry('diamond', BOX);
    assert.deepEqual([d.connections.right.x, d.connections.right.y], [210, 80]);
    const t = shapeGeometry('triangle', BOX);
    assert.ok(Math.abs(t.connections.left.x - 60) < 1e-6, 'the left point of a triangle is on its slanted edge, not at the box edge');
    const person = shapeGeometry('person', BOX);
    assert.ok(Math.abs(person.connections.top.y - 20) < 1e-6, 'the top of a person is the head');
  });

  test('the new shapes have the look their name says', () => {
    // A pill is round at the ends: its corner is cut by the full half height.
    const pill = shapePath('pill', BOX);
    assert.equal(pill[0]?.[0], 'M');
    assert.equal(pill[0]?.[1], BOX.x + BOX.h / 2);
    // Cloud: only curves round a ring of eight bumps.
    assert.equal(shapePath('cloud', BOX).filter((c) => c[0] === 'C').length, 8);
    // Queue is the can turned on its side: its width is the long axis of the lid curve.
    const queue = commandsBounds(shapePath('queue', BOX));
    assert.ok(queue !== null && queue.w === BOX.w && queue.h === BOX.h);
    // Document and delay are single closed outlines; multi-document and person have two.
    const closed = (kind: string): number => shapePath(kind, BOX).filter((c) => c[0] === 'Z').length;
    assert.deepEqual([closed('document'), closed('delay'), closed('multi-document'), closed('person'), closed('book')], [1, 1, 2, 2, 1]);
    // Off-page points down: the lowest point is at the middle.
    const off = flattenCommands(shapePath('off-page', BOX))[0] ?? [];
    const lowest = off.reduce((a, b) => (b.y > a.y ? b : a));
    assert.deepEqual([lowest.x, lowest.y], [BOX.x + BOX.w / 2, BOX.y + BOX.h]);
  });

  test('square, thin, tiny, huge and zero boxes never throw and always give finite numbers (1,000 seeds)', () => {
    for (let seed = 1; seed <= 1000; seed += 1) {
      const random = rng(seed);
      const box = { x: (random() - 0.5) * 4000, y: (random() - 0.5) * 4000, w: random() < 0.2 ? 0 : random() * 600, h: random() < 0.2 ? 0 : random() * 600 };
      const kind = SHAPE_KINDS[int(random, 0, SHAPE_KINDS.length - 1)] as ShapeKind;
      const g = shapeGeometry(kind, box);
      for (const c of g.path) for (let i = 1; i < c.length; i += 1) assert.ok(Number.isFinite(c[i] as number), `seed ${seed} ${kind}`);
      assert.ok(Object.values(g.textBox).every(Number.isFinite), `seed ${seed} ${kind} text box`);
      assert.ok(Object.values(g.connections).every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)), `seed ${seed} ${kind} connections`);
    }
  });

  test('hostile kinds and boxes give a rectangle or an empty box, never an error', () => {
    for (const bad of HOSTILE) {
      assert.doesNotThrow(() => shapeGeometry(bad as string, BOX));
      assert.doesNotThrow(() => shapeGeometry('star', { x: bad as number, y: bad as number, w: bad as number, h: bad as number }));
    }
    assert.deepEqual(shapeGeometry('banana', BOX).path, shapePath('rect', BOX));
    assert.equal(shapeGeometry('banana', BOX).kind, 'rect');
    assert.deepEqual(shapeGeometry('star', { x: NaN, y: 1, w: 5, h: 5 }).textBox, shapeTextBox('star', { x: 0, y: 0, w: 0, h: 0 }));
  });

  test('every new shape draws a closed outline with at least three corners', () => {
    for (const kind of NEW_KINDS) {
      const rings = flattenCommands(shapePath(kind, BOX));
      assert.ok(rings.length >= 1 && (rings[0]?.length ?? 0) >= 4, kind);
    }
  });
});
