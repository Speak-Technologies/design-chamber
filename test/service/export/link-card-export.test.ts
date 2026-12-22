// AD-C8: "Whole wall export draws the target's thumbnail." The export's input must carry the card, or the picture has a blank hole.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { arrangedWallOf, placeWall } from '../../../src/service/wall-geometry.ts';
import { LAYOUT_SCHEMA } from '../../../src/shared/layout-json.ts';
import type { DesignJson, Viewport } from '../../../src/shared/types.ts';

const LAPTOP: Viewport = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };
const design = { version: 1, kind: 'canvas', title: 'Shop', created: '2026-12-01T00:00:00.000Z', updated: '2026-12-01T00:00:00.000Z', screens: [{ id: 'home', title: 'Home', file: 'screens/home.html' }], viewports: [LAPTOP], tweaks: [], comments: [] } as unknown as DesignJson;

test('a whole wall picture gets the link card, not only the room it takes', () => {
  const input = arrangedWallOf(placeWall(design, { schema: LAYOUT_SCHEMA, notes: [{ id: 'link-1', kind: 'link', wall: 'main', x: 0, y: -1640, w: 1920, h: 1200, target: 'gentle' }] }), [LAPTOP]);
  assert.ok(input !== undefined);
  assert.ok(input.bounds.y <= -1640, 'the picture makes room for the card');
  assert.match(JSON.stringify(input), /"gentle"/, 'and says which design is drawn there');
});
