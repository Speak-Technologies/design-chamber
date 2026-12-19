import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { PresentSequence } from '../../src/shared/present-sequence.ts';
import type { Comment, Viewport } from '../../src/shared/types.ts';
import {
  barHides,
  counterText,
  foldsPins,
  missingSizeNote,
  moveAnnouncement,
  otherSizeComments,
  pinsLabel,
  presentCamera,
  presentMenuEntries,
  presentOffReason,
  reconcileIndex,
  removedNotice,
  shownTitle,
  stageComments,
} from '../../src/ui/model/present-model.ts';

const LAPTOP: Viewport = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };
const PHONE: Viewport = { id: 'phone', label: 'Phone', width: 390, height: 844 };

const comment = (id: string, screen: string | null, viewport: string, status: Comment['status'] = 'open'): Comment =>
  ({ id, screen, viewport, status, body: id, created: '2026-01-01T00:00:00Z', anchor: { selector: 'h1', text: '', html: '', rect: { x: 0, y: 0, w: 1, h: 1 }, point: { x: 0.5, y: 0.5 } } }) as Comment;

describe('presentCamera: fit both ways, aspect kept, centred', () => {
  test('a laptop screen on a wide stage is held by its height', () => {
    const { camera, frameW, frameH } = presentCamera({ stageW: 1400, stageH: 700, viewport: LAPTOP, gutter: 24 });
    assert.equal(frameW, 1280);
    assert.equal(frameH, 800);
    assert.equal(camera.scale, (700 - 48) / 800);
    assert.equal(camera.y, (700 - 800 * camera.scale) / 2);
    assert.equal(camera.x, (1400 - 1280 * camera.scale) / 2);
  });
  test('a phone screen on a 320 px rail is held by its width', () => {
    const { camera } = presentCamera({ stageW: 320, stageH: 700, viewport: PHONE, gutter: 8 });
    assert.equal(camera.scale, (320 - 16) / 390);
  });
  test('it may grow past 100 % on a big stage, as slides do', () => {
    assert.ok(presentCamera({ stageW: 3000, stageH: 2000, viewport: PHONE, gutter: 24 }).camera.scale > 1);
  });
});

describe('the bar’s words', () => {
  test('counter, titles, notes and announcements', () => {
    assert.equal(counterText(2, 8), '3 / 8');
    assert.equal(shownTitle({ title: 'Pricing', letter: 'B' }, null), 'Pricing (B)');
    assert.equal(shownTitle({ title: 'Pricing', letter: null }, 'Shipping'), 'Shipping (linked)');
    assert.equal(missingSizeNote(0, 'Phone'), null);
    assert.equal(missingSizeNote(1, 'Phone'), "(1 screen isn't made at Phone)");
    assert.equal(missingSizeNote(2, 'Phone'), "(2 screens aren't made at Phone)");
    assert.equal(removedNotice('Payment'), 'Payment was removed.');
    assert.equal(moveAnnouncement({ index: 2, total: 8, title: 'Shipping', comments: 2, page: false }), 'Screen 3 of 8, Shipping, 2 comments');
    assert.equal(moveAnnouncement({ index: 0, total: 1, title: 'Pricing page', comments: 1, page: true }), 'Pricing page, 1 comment');
    assert.equal(moveAnnouncement({ index: 0, total: 3, title: 'Home', comments: 0, page: false }), 'Screen 1 of 3, Home, no comments');
    assert.equal(pinsLabel(0), 'Pins');
    assert.equal(pinsLabel(3), 'Pins · 3');
  });
  test('no em dash anywhere in what the bar says', () => {
    const said = [counterText(0, 1), missingSizeNote(2, 'Phone'), removedNotice('X'), moveAnnouncement({ index: 0, total: 2, title: 'A', comments: 2, page: false })];
    for (const text of said) assert.ok(!String(text).includes('—'));
  });
});

describe('stage comments', () => {
  const comments = [comment('a', 'home', 'laptop'), comment('b', 'home', 'phone'), comment('c', 'home', 'phone', 'sent'), comment('d', 'home', 'laptop', 'resolved'), comment('e', null, 'phone'), comment('f', 'about', 'phone')];
  test('a canvas screen shows its own open and sent pins at the size on show', () => {
    assert.deepEqual(stageComments(comments, 'home', 'laptop').map((entry) => entry.id), ['a']);
    assert.deepEqual(stageComments(comments, 'home', 'phone').map((entry) => entry.id), ['b', 'c']);
  });
  test('a page design shows every page comment, whatever size it was made at', () => {
    assert.deepEqual(stageComments(comments, null, 'laptop').map((entry) => entry.id), ['e']);
  });
  test('"N comments at <size>" names the size with the most', () => {
    assert.deepEqual(otherSizeComments(comments, 'home', 'laptop', [LAPTOP, PHONE]), { viewport: PHONE, text: '2 comments at Phone' });
    // The resolved one at Laptop does not count.
    assert.deepEqual(otherSizeComments(comments, 'home', 'phone', [LAPTOP, PHONE]), { viewport: LAPTOP, text: '1 comment at Laptop' });
    assert.equal(otherSizeComments(comments, 'about', 'phone', [LAPTOP, PHONE]), null);
    assert.equal(otherSizeComments(comments, null, 'laptop', [LAPTOP, PHONE]), null);
  });
});

describe('the bar’s layout', () => {
  test('Pins folds into ⋯ only on a rail under 320 px', () => {
    assert.equal(foldsPins('rail', 319), true);
    assert.equal(foldsPins('rail', 320), false);
    assert.equal(foldsPins('page', 200), false);
    assert.equal(foldsPins('rail', 0), false);
  });
  test('only the page’s bar hides, and never while it is in use', () => {
    const idle = { surface: 'page' as const, idle: true, focusInside: false, menuOpen: false, cardOpen: false, armed: false, hovered: false };
    assert.equal(barHides(idle), true);
    assert.equal(barHides({ ...idle, surface: 'rail' }), false);
    assert.equal(barHides({ ...idle, idle: false }), false);
    for (const key of ['focusInside', 'menuOpen', 'cardOpen', 'armed', 'hovered'] as const) assert.equal(barHides({ ...idle, [key]: true }), false, key);
  });
  test('the rail’s ⋯ carries the sizes, directions, Comment and full screen; the page’s only what is not in its bar', () => {
    const base = { viewports: [LAPTOP, PHONE], viewport: 'phone', canvas: true, hasDirections: true, includeDirections: false, pinsFolded: false, pinsShown: true, comment: true, fullscreen: false, inFullscreen: false };
    const ids = (entries: ReturnType<typeof presentMenuEntries>) => entries.map((entry) => ('id' in entry ? entry.id : '-'));
    assert.deepEqual(ids(presentMenuEntries({ ...base, surface: 'rail' })), ['size:laptop', 'size:phone', 'directions', 'comment']);
    assert.deepEqual(ids(presentMenuEntries({ ...base, surface: 'rail', pinsFolded: true, fullscreen: true })), ['pins', 'size:laptop', 'size:phone', 'directions', 'comment', 'fullscreen']);
    assert.deepEqual(ids(presentMenuEntries({ ...base, surface: 'page' })), ['directions']);
    assert.deepEqual(ids(presentMenuEntries({ ...base, surface: 'rail', comment: false, hasDirections: false })), ['size:laptop', 'size:phone']);
  });
});

describe('following the agent', () => {
  const seq = (...screens: string[]): PresentSequence => ({ steps: screens.map((screen) => ({ screen, file: `screens/${screen}.html`, title: screen, letter: null })), viewport: LAPTOP, skipped: { unwritten: [], missingSize: [] } });
  test('the same screen at its new place', () => {
    assert.deepEqual(reconcileIndex({ screen: 'c', index: 2 }, seq('new', 'a', 'b', 'c')), { index: 3, removed: false, empty: false });
  });
  test('the screen on stage was removed: the next one takes its place, or the last', () => {
    assert.deepEqual(reconcileIndex({ screen: 'b', index: 1 }, seq('a', 'c')), { index: 1, removed: true, empty: false });
    assert.deepEqual(reconcileIndex({ screen: 'c', index: 2 }, seq('a', 'b')), { index: 1, removed: true, empty: false });
  });
  test('nothing left to show', () => {
    assert.equal(reconcileIndex({ screen: 'a', index: 0 }, seq()).empty, true);
  });
  test('Present is off with its reason until a screen is written', () => {
    const design = { kind: 'canvas', title: 'Shop', screens: [{ id: 'home', title: 'Home', file: 'screens/home.html' }], viewports: [LAPTOP] } as const;
    const unwritten = { design, files: { screens: { home: { exists: false } } } } as unknown as Parameters<typeof presentOffReason>[0];
    const written = { design, files: { screens: { home: { exists: true } } } } as unknown as Parameters<typeof presentOffReason>[0];
    assert.equal(presentOffReason(unwritten, { viewport: 'laptop', includeDirections: false }), 'Nothing to present yet.');
    assert.equal(presentOffReason(written, { viewport: 'laptop', includeDirections: false }), null);
    assert.equal(presentOffReason(written, null), 'Nothing to present yet.');
  });
});
