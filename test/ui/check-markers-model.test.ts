// Check findings as markers on the wall (documentation/specs/borrowed-features.md, item 5a): which findings get a marker,
// where it sits, what merges, and what is pinned to the edge of the surface.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { ChecksResponse } from '../../src/shared/api.ts';
import type { CheckFinding } from '../../src/shared/types.ts';
import { markersOf, placeMarkers, placedName, MARKER_GAP, MARKER_SIZE, type MarkerBoard } from '../../src/ui/model/check-markers-model.ts';

const finding = (over: Partial<CheckFinding> = {}): CheckFinding => ({ code: 'doc-title', severity: 'warning', message: 'No title.', file: 'screens/home.html', screen: 'home', viewport: null, ...over }) as CheckFinding;

const response = (statics: CheckFinding[], render: CheckFinding[] = [], state: ChecksResponse['render']['state'] = 'fresh'): ChecksResponse => ({
  static: { findings: statics, partial: false, at: '2026-01-01T00:00:00.000Z' },
  render: { state, at: null, artboards: 1, skipped: 0, findings: render },
  counts: { errors: 0, warnings: 0, notes: 0 },
  canRun: true,
  browser: true,
});

const board = (id: string, screen: string | null, viewport: string, x: number, y = 0): MarkerBoard => ({ id, screen, viewport, rect: { x, y, w: 1000, h: 800 }, scroll: { x: 0, y: 0 } });
const BOARDS = [board('home@laptop', 'home', 'laptop', 0), board('home@phone', 'home', 'phone', 1100), board('pricing@laptop', 'pricing', 'laptop', 2200)];
const nothing = new Map<string, null>();

describe('markersOf: which findings show and where', () => {
  test('errors and warnings show, notes never do', () => {
    const markers = markersOf(response([finding({ severity: 'error' }), finding({ severity: 'info' }), finding()]), BOARDS, nothing, false);
    assert.deepEqual(markers.flatMap((one) => one.findings.map((f) => f.severity)), ['error', 'warning']);
  });

  test('render findings show only while they count (fresh)', () => {
    const rendered = [finding({ code: 'contrast', message: 'Low.' })];
    assert.equal(markersOf(response([], rendered, 'fresh'), BOARDS, nothing, false).length, 1);
    assert.equal(markersOf(response([], rendered, 'stale'), BOARDS, nothing, false).length, 0);
  });

  test('a viewport picks that board; none takes the screen’s first board; an unshown viewport falls back to it', () => {
    const ids = (f: CheckFinding) => markersOf(response([f]), BOARDS, nothing, false).map((one) => one.board);
    assert.deepEqual(ids(finding({ viewport: 'phone' })), ['home@phone']);
    assert.deepEqual(ids(finding()), ['home@laptop']);
    assert.deepEqual(ids(finding({ viewport: 'tablet' })), ['home@laptop']);
  });

  test('a finding about the whole design, or on a screen that is not on this wall, has no marker', () => {
    assert.equal(markersOf(response([finding({ screen: null, file: 'design.json' })]), BOARDS, nothing, false).length, 0);
    assert.equal(markersOf(response([finding({ screen: 'elsewhere', file: 'screens/elsewhere.html' })]), BOARDS, nothing, false).length, 0);
  });

  test('a screen file that names no screen id is still put on its screen', () => {
    assert.deepEqual(markersOf(response([finding({ screen: null, file: 'screens/pricing.html' })]), BOARDS, nothing, false).map((one) => one.board), ['pricing@laptop']);
  });

  test('on a page, the page’s own findings sit on its board; ones about other files stay in the badge', () => {
    const page = [board('page@fill', null, 'fill', 0)];
    const on = (f: CheckFinding) => markersOf(response([f]), page, nothing, true).length;
    assert.equal(on(finding({ screen: null, file: 'index.html' })), 1);
    assert.equal(on(finding({ screen: null, file: 'styles.css', selector: '.x' })), 1);
    assert.equal(on(finding({ screen: null, file: 'design.json' })), 0);
  });

  test('findings on one element make one marker; a located element moves it to the element, scroll taken off', () => {
    const located = new Map([['home@laptop\n.hero', { x: 40, y: 500, w: 200, h: 50 }]]);
    const scrolled = [{ ...BOARDS[0]!, scroll: { x: 0, y: 100 } }, ...BOARDS.slice(1)];
    const markers = markersOf(response([finding({ selector: '.hero' }), finding({ selector: '.hero', severity: 'error' })]), scrolled, located, false);
    assert.equal(markers.length, 1);
    assert.equal(markers[0]?.severity, 'error');
    assert.deepEqual(markers[0]?.rect, { x: 40, y: 400, w: 200, h: 50 });
    assert.deepEqual(markers[0]?.findings.map((f) => f.severity), ['error', 'warning']);
  });

  test('an element that is not found sits at the board’s corner', () => {
    const [marker] = markersOf(response([finding({ selector: '.gone' })]), BOARDS, new Map([['home@laptop\n.gone', null]]), false);
    assert.equal(marker?.rect, null);
    assert.deepEqual(marker?.frame, BOARDS[0]?.rect);
  });

  test('markers come in board order', () => {
    const markers = markersOf(response([finding({ screen: 'pricing' }), finding({ screen: 'home' })]), BOARDS, nothing, false);
    assert.deepEqual(markers.map((one) => one.board), ['home@laptop', 'pricing@laptop']);
  });
});

const AREA = { w: 1200, h: 800 };
const at = (camera: { x: number; y: number; scale: number }, statics: CheckFinding[], boards = BOARDS, obstacles: { x: number; y: number; w: number; h: number }[] = []) => placeMarkers(markersOf(response(statics), boards, nothing, false), camera, AREA, obstacles);

describe('placeMarkers: corner, merge and edge pins', () => {
  test('an on-screen marker sits at the top right corner of its box, kept inside the surface', () => {
    const [placed] = at({ x: 100, y: 100, scale: 0.5 }, [finding()]);
    assert.deepEqual({ x: placed?.x, y: placed?.y, edge: placed?.edge, count: placed?.count }, { x: 600, y: 100, edge: false, count: 1 });
  });

  test('markers closer than 24 px merge into one with the worst severity and every finding', () => {
    // Zoomed far out both boards' corners are 11 px apart.
    const placed = at({ x: 100, y: 100, scale: 0.01 }, [finding({ viewport: 'laptop' }), finding({ viewport: 'phone', severity: 'error' })]);
    assert.equal(placed.length, 1);
    assert.equal(placed[0]?.severity, 'error');
    assert.equal(placed[0]?.count, 2);
    assert.equal(placed[0]?.findings[0]?.severity, 'error');
  });

  test('markers 24 px or more apart stay apart', () => {
    assert.equal(at({ x: 0, y: 300, scale: 0.1 }, [finding({ viewport: 'laptop' }), finding({ viewport: 'phone' })]).length, 2);
  });

  test('every counted finding is reachable at any zoom, merged or pinned', () => {
    const findings = [finding(), finding({ viewport: 'phone', severity: 'error' }), finding({ screen: 'pricing' }), finding({ screen: 'pricing', selector: '.a' })];
    for (const camera of [{ x: 0, y: 0, scale: 0.02 }, { x: 0, y: 0, scale: 0.3 }, { x: -9000, y: -9000, scale: 4 }, { x: 5000, y: 100, scale: 1 }]) {
      const placed = at(camera, findings);
      assert.equal(placed.reduce((sum, one) => sum + one.count, 0), findings.length, JSON.stringify(camera));
      for (const one of placed) assert.ok(one.x >= 0 && one.y >= 0 && one.x <= AREA.w && one.y <= AREA.h, `inside at ${JSON.stringify(camera)}`);
    }
  });

  test('a marker off screen is pinned to the edge in its direction', () => {
    const [right] = at({ x: 5000, y: 100, scale: 1 }, [finding()]);
    assert.equal(right?.edge, true);
    assert.ok((right?.x ?? 0) > AREA.w - MARKER_SIZE * 2, 'at the right edge');
    assert.ok((right?.direction?.x ?? 0) > 0.9);
    const [up] = at({ x: 0, y: -5000, scale: 1 }, [finding()]);
    assert.ok((up?.y ?? AREA.h) < MARKER_SIZE * 2, 'at the top edge');
    assert.ok((up?.direction?.y ?? 0) < -0.5);
  });

  test('an edge pin leads with the nearest finding of the worst severity', () => {
    const far = [board('a', 'home', 'laptop', 30_000), board('b', 'pricing', 'laptop', 20_000)];
    const placed = at({ x: 0, y: 0, scale: 1 }, [finding({ severity: 'error' }), finding({ screen: 'pricing', severity: 'error' })], far);
    assert.equal(placed.length, 1);
    assert.equal(placed[0]?.targets[0]?.board, 'b');
  });

  test('a marker is kept clear of the toolbar and minimap', () => {
    const minimap = { x: AREA.w - 200, y: 0, w: 200, h: 180 };
    const [placed] = at({ x: 100, y: 40, scale: 1 }, [finding()], [board('a', 'home', 'laptop', 0)], [minimap]);
    assert.ok(placed !== undefined);
    const clear = placed.x + MARKER_SIZE / 2 <= minimap.x || placed.y - MARKER_SIZE / 2 >= minimap.y + minimap.h || placed.x - MARKER_SIZE / 2 >= minimap.x + minimap.w;
    assert.ok(clear, `${placed.x},${placed.y} is under the minimap`);
  });
});

describe('placeMarkers: an edge pin and a marker on screen never share a spot', () => {
  // The first screen's corner is at the right edge, half way down; the second is far off to the right, so its pin lands there.
  const boards = [board('near', 'home', 'laptop', 200, 400), board('far', 'pricing', 'laptop', 5000, 0)];
  const statics = [finding(), finding({ screen: 'pricing', severity: 'error' })];
  const apart = (placed: { x: number; y: number }[]) => placed.every((one, i) => placed.slice(i + 1).every((other) => Math.hypot(one.x - other.x, one.y - other.y) >= MARKER_GAP));

  test('the pin moves clear of the marker', () => {
    const placed = at({ x: 0, y: 0, scale: 1 }, statics, boards);
    assert.deepEqual(placed.map((one) => [one.edge, one.count]), [[false, 1], [true, 1]]);
    assert.ok(apart(placed), JSON.stringify(placed.map((one) => [one.x, one.y])));
  });

  test('with nowhere to move to, the two become one marker', () => {
    const chrome = [{ x: 1100, y: 340, w: 60, h: 120 }, { x: 1140, y: 300, w: 60, h: 70 }, { x: 1140, y: 430, w: 60, h: 70 }];
    const placed = at({ x: 0, y: 0, scale: 1 }, statics, boards, chrome);
    assert.deepEqual(placed.map((one) => [one.edge, one.count, one.severity, one.targets.map((t) => t.board)]), [[false, 2, 'error', ['near', 'far']]]);
    assert.equal(placed[0]?.findings[0]?.severity, 'error');
  });
});

describe('placedName', () => {
  test('says severity, count and the first sentence; an edge pin says it is off screen', () => {
    const [one] = at({ x: 100, y: 100, scale: 0.5 }, [finding({ severity: 'error', message: 'Missing picture.' })]);
    assert.equal(placedName(one!), '1 error: Missing picture.');
    const [pin] = at({ x: 5000, y: 100, scale: 1 }, [finding(), finding({ message: 'Other.' })]);
    assert.equal(placedName(pin!), 'Off screen, 2 warnings: No title.');
  });
});

test('a marker in the corner between the minimap and the bottom row moves clear of both', () => {
  const area = { w: 474, h: 546 };
  const minimap = { x: 302, y: 385, w: 160, h: 98 };
  const row = { x: 10, y: 493, w: 454, h: 46 };
  // The finding is on a board below the surface to the right, so its pin lands in the bottom right corner.
  const placed = placeMarkers(markersOf(response([finding()]), [board('home@laptop', 'home', 'laptop', 5000, 5600)], nothing, false), { x: 0, y: 0, scale: 1 }, area, [minimap, row]);
  assert.equal(placed.length, 1);
  const half = MARKER_SIZE / 2;
  for (const one of placed) {
    assert.ok(one.x >= half && one.x <= area.w - half && one.y >= half && one.y <= area.h - half, 'on the surface');
    for (const box of [minimap, row]) assert.ok(one.x + half <= box.x || one.x - half >= box.x + box.w || one.y + half <= box.y || one.y - half >= box.y + box.h, `clear of ${JSON.stringify(box)} (${one.x}, ${one.y})`);
  }
});
