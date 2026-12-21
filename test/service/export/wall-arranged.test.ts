// The arranged Whole wall export (library and canvas AD-C2, build plan C1): a wall the user arranged is
// pictured as placed, from the same layout.json the page reads; one with nothing arranged is exactly
// today's rows; note text cannot become markup.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { WallBoardFill } from '../../../src/service/export/contracts.ts';
import { composeWallHtml, planWallExport, wallPictureSrc } from '../../../src/service/export/wall-compose.ts';
import { arrangedWallOf, placeWall } from '../../../src/service/wall-geometry.ts';
import { LAYOUT_SCHEMA } from '../../../src/shared/layout-json.ts';
import { WALL_EXPORT_PIXELS_MAX, WALL_EXPORT_SIDE_MAX } from '../../../src/shared/limits.ts';
import type { DesignJson, Screen, Viewport } from '../../../src/shared/types.ts';
import { boardKeyOf } from '../../../src/shared/wall-place.ts';
import { NO_CHOICES, planWall, wallRowPlans } from '../../../src/shared/wall-rows.ts';

const LAPTOP: Viewport = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };
const screen = (id: string, title: string): Screen => ({ id, title, file: `screens/${id}.html` });
const design = (over: Partial<DesignJson> = {}): DesignJson =>
  ({ version: 1, kind: 'canvas', title: 'Shop', created: '2026-12-01T00:00:00.000Z', updated: '2026-12-01T00:00:00.000Z', screens: [screen('home', 'Home'), screen('cart', 'Cart')], viewports: [LAPTOP], tweaks: [], comments: [], ...over }) as DesignJson;
const pictures = { fill: (_board: unknown, index: number): WallBoardFill => ({ kind: 'picture', src: wallPictureSrc(index) }) };
const rowsOf = (one: DesignJson) => wallRowPlans(one.screens, planWall(one.screens, one.viewports, NO_CHOICES));

test('nothing arranged: no arranged input, so the export is today\'s rows', () => {
  assert.equal(arrangedWallOf(placeWall(design(), null), [LAPTOP]), undefined);
  assert.equal(arrangedWallOf(placeWall(design(), { schema: LAYOUT_SCHEMA }), [LAPTOP]), undefined);
});

test('an arranged wall is pictured as placed, inside the caps', () => {
  const one = design();
  const arranged = arrangedWallOf(placeWall(one, { schema: LAYOUT_SCHEMA, boards: { [boardKeyOf('cart', 'laptop')]: { wall: 'main', x: -4000, y: 0 } } }), [LAPTOP]);
  assert.ok(arranged !== undefined);
  const plan = planWallExport({ title: one.title, rows: rowsOf(one), viewports: one.viewports, arranged });
  assert.ok(!('error' in plan));
  assert.ok(plan.width <= WALL_EXPORT_SIDE_MAX && plan.height <= WALL_EXPORT_SIDE_MAX && plan.width * plan.height <= WALL_EXPORT_PIXELS_MAX);
  const cart = plan.boards.find((board) => board.screen === 'cart');
  const home = plan.boards.find((board) => board.screen === 'home');
  assert.ok(cart !== undefined && home !== undefined);
  assert.ok(cart.box.x < home.box.x, 'cart was moved left of home');
  assert.equal(cart.box.y, home.box.y, 'both on the same line, as placed');
  const html = composeWallHtml(plan, pictures);
  assert.match(html, />Cart</);
  assert.match(html, />Home</);
});

test('note text stays text', () => {
  const one = design({ notes: [{ id: 'x', kind: 'note', text: '<img src=x onerror=alert(1)> ‮evil' }] });
  const arranged = arrangedWallOf(placeWall(one, null), [LAPTOP]);
  assert.ok(arranged !== undefined);
  const plan = planWallExport({ title: one.title, rows: rowsOf(one), viewports: one.viewports, arranged });
  assert.ok(!('error' in plan));
  const html = composeWallHtml(plan, pictures);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt; evil/);
  assert.doesNotMatch(html, /‮/);
});
