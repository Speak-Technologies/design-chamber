import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { PresentSequence } from '../../src/shared/present-sequence.ts';
import type { Comment, Viewport } from '../../src/shared/types.ts';
import {
  swipeOf,
  barHides,
  commentArmedHint,
  counterText,
  foldsPins,
  missingSizeNote,
  moveAnnouncement,
  noScreenNotice,
  otherSizeAction,
  otherSizeComments,
  paintKeepingKeys,
  pinsLabel,
  presentCamera,
  presentMenuEntries,
  presentNeighbours,
  presentOffReason,
  presentPreloadCount,
  reconcileIndex,
  removedNotice,
  shownStepIndex,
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
    assert.equal(missingSizeNote(1, 'Phone'), "(1 screen isn’t made at Phone)");
    assert.equal(missingSizeNote(2, 'Phone'), "(2 screens aren’t made at Phone)");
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

describe('moving without a blank: which screens wait loaded beside the stage', () => {
  test('the next and the previous, the next first, two at most', () => {
    const screens = ['home', 'pricing', 'checkout', 'done'];
    assert.deepEqual(presentNeighbours(screens, 1, 2), ['checkout', 'home']);
    assert.deepEqual(presentNeighbours(screens, 0, 2), ['pricing']);
    assert.deepEqual(presentNeighbours(screens, 3, 2), ['checkout']);
    assert.deepEqual(presentNeighbours(screens, 1, 1), ['checkout']);
    assert.deepEqual(presentNeighbours(screens, 1, 0), []);
  });
  test('no repeats, never the screen on stage, never a page entry', () => {
    // The same screen twice (a sequence that repeats one) is loaded once, and never the one already on stage.
    assert.deepEqual(presentNeighbours(['a', 'b', 'b', 'a'], 1, 2), ['a']);
    assert.deepEqual(presentNeighbours(['a', 'b', 'a'], 1, 2), ['a']);
    assert.deepEqual(presentNeighbours([null], 0, 2), []);
    assert.deepEqual(presentNeighbours([], 0, 2), []);
  });
  test('within the live budget: the page, the rail and a phone (4 live: the stage and two spares) keep two, a budget of 2 one, never below none', () => {
    assert.equal(presentPreloadCount(12), 2);
    assert.equal(presentPreloadCount(4), 2);
    assert.equal(presentPreloadCount(2), 1);
    assert.equal(presentPreloadCount(1), 0);
    assert.equal(presentPreloadCount(0), 0);
  });
});

describe('the bar and the hint in words a touch screen can follow', () => {
  test('a touch screen is told to tap, and how to cancel without Esc', () => {
    assert.equal(commentArmedHint(false), 'Click what the comment is about. Esc cancels.');
    assert.equal(commentArmedHint(true), 'Tap what the comment is about. Tap outside the screen to cancel.');
  });
  test('the other size reads as an action', () => {
    assert.equal(otherSizeAction('2 comments at Laptop'), 'Show 2 comments at Laptop');
  });
});

describe('the bar follows the picture', () => {
  const screens = ['a', 'b', 'c', 'd'];
  test('while the old screen is still on stage the counter stays on it; once the new one is shown it moves', () => {
    assert.equal(shownStepIndex(screens, 2, 'a'), 0, 'a held key ran to c, the picture is still a');
    assert.equal(shownStepIndex(screens, 2, 'b'), 1);
    assert.equal(shownStepIndex(screens, 2, 'c'), 2);
  });
  test('a screen the sequence does not have, or a stage that cannot say, leaves the target', () => {
    assert.equal(shownStepIndex(screens, 2, 'zzz'), 2);
    assert.equal(shownStepIndex(screens, 2, undefined), 2);
    assert.equal(shownStepIndex(screens, 2, null), 2);
    assert.equal(shownStepIndex([null], 0, null), 0, 'a page design has one stage');
  });
  test('"There is no screen 9." says the number the user typed', () => {
    assert.equal(noScreenNotice(9), 'There is no screen 9.');
    assert.equal(noScreenNotice(0), 'There is no screen 0.');
  });
});

test('a swipe is a long, quick, mostly sideways press: left is next, right is previous', () => {
  assert.equal(swipeOf(-90, 5, 200), 'next');
  assert.equal(swipeOf(90, -5, 200), 'previous');
  assert.equal(swipeOf(-10, 0, 200), null);
  assert.equal(swipeOf(-90, 80, 200), null);
  assert.equal(swipeOf(-90, 5, 5_000), null);
});

describe('Present’s bar keeps the keys', () => {
  /** A focused button, Present's box and the bar holding the button, as far as the rule reads them. */
  const scene = (inBar: boolean) => {
    const held = { disabled: false, hidden: false, closest: (selector: string) => (selector === '[hidden]' && held.hidden ? held : null) };
    let focused = 0;
    const home = { ownerDocument: { activeElement: held }, focus: () => void (focused += 1) } as unknown as HTMLElement;
    const bar = { contains: (node: unknown) => inBar && node === held };
    return { held, home, bar, focused: () => focused };
  };

  test('a button turned off while it holds the focus hands the focus to Present', () => {
    const s = scene(true);
    paintKeepingKeys(s.bar, s.home, () => void (s.held.disabled = true));
    assert.equal(s.focused(), 1);
  });

  test('a button hidden while it holds the focus hands it over too', () => {
    const s = scene(true);
    paintKeepingKeys(s.bar, s.home, () => void (s.held.hidden = true));
    assert.equal(s.focused(), 1);
  });

  test('a button still on, or one outside the bar, keeps the focus', () => {
    const on = scene(true);
    paintKeepingKeys(on.bar, on.home, () => undefined);
    assert.equal(on.focused(), 0);
    const outside = scene(false);
    paintKeepingKeys(outside.bar, outside.home, () => void (outside.held.disabled = true));
    assert.equal(outside.focused(), 0);
  });
});
