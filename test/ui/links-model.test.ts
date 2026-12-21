// Link to..., Show links and Play from here (Phase 4 WP-C6 UI): the closed list of screens, the goto request, what a part's link is,
// the connector geometry and when Play moves the camera instead of swapping the frame.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { destinationsOf } from '../../src/shared/goto-edit.ts';
import { scanHtml } from '../../src/shared/source-edit.ts';
import type { ElementTarget, Screen } from '../../src/shared/types.ts';
import { arrowTurn, connectorOf, gotoRequest, linkChoices, linkLine, linkOf, linkOff, LINK_COPY, linkTitle, marksOf, partBox, playFromHereOff, playMoveTarget } from '../../src/ui/model/links-model.ts';

const screen = (id: string, title: string): Screen => ({ id, title, file: `screens/${id}.html` }) as Screen;
const screens = [screen('home', 'Home'), screen('pricing', 'Pricing'), screen('about', 'About')];
const target = { tag: 'button', id: null, text: 'Buy', sameIndex: 0, sameCount: 1, path: [] } as unknown as ElementTarget;

describe('the picker list', () => {
  test('every screen, in order, with this screen and the current link marked', () => {
    const choices = linkChoices(screens, 'home', 'pricing');
    assert.deepEqual(choices.map((c) => c.id), ['home', 'pricing', 'about']);
    assert.deepEqual(choices.map((c) => c.here), [true, false, false]);
    assert.deepEqual(choices.map((c) => c.current), [false, true, false]);
  });

  test('names are cleaned: no bidi controls, one line, capped, never empty', () => {
    assert.equal(linkTitle('Ho‮me\n  page', 'home'), 'Home page');
    assert.equal(linkTitle('‮  ', 'home'), 'home');
    assert.ok(linkTitle('x'.repeat(200), 'a').length <= 60);
  });

  test('the request names the screen, its base, the part and where it goes (null removes)', () => {
    assert.deepEqual(gotoRequest({ screen: 'home', base: 'b', target, to: 'pricing' }), { op: 'goto', screen: 'home', base: 'b', target, to: 'pricing' });
    assert.equal(gotoRequest({ screen: 'home', base: 'b', target, to: null }).to, null);
  });

  test('linking is off on a page, on an old version and on a phone, with the reason', () => {
    assert.equal(linkOff({ canvas: false, viewing: false, phone: false }), LINK_COPY.page);
    assert.equal(linkOff({ canvas: true, viewing: true, phone: true }), LINK_COPY.viewing);
    assert.equal(linkOff({ canvas: true, viewing: false, phone: true }), LINK_COPY.phone);
    assert.equal(linkOff({ canvas: true, viewing: false, phone: false }), null);
  });
});

describe('a part\'s link', () => {
  const html = '<body><button data-dc-goto="pricing">Buy</button><a href="about.html">x</a><a href="../screens/about.html">About</a><div data-dc-goto="gone">x</div><p>none</p></body>';
  const destinations = destinationsOf(scanHtml(html), 'screens/home.html', ['home', 'pricing', 'about']);
  const titleOf = (id: string): string => screens.find((s) => s.id === id)?.title ?? id;

  test('none, goto, href and gone are told apart by the part\'s selector', () => {
    const button = destinations.find((d) => d.kind === 'goto' && d.to === 'pricing');
    assert.deepEqual(linkOf(destinations, button?.selector ?? null), { kind: 'goto', to: 'pricing' });
    assert.deepEqual(linkOf(destinations, 'body > p:nth-of-type(1)'), { kind: 'none' });
    assert.deepEqual(linkOf(destinations, null), { kind: 'none' });
    const gone = destinations.find((d) => d.to === null);
    assert.deepEqual(linkOf(destinations, gone?.selector ?? null), { kind: 'gone' });
    const href = destinations.find((d) => d.kind === 'href');
    assert.equal(linkOf(destinations, href?.selector ?? null).kind, 'href');
  });

  test('the line under the picker says it in words', () => {
    assert.equal(linkLine({ kind: 'goto', to: 'pricing' }, titleOf), 'Links to Pricing.');
    assert.equal(linkLine({ kind: 'none' }, titleOf), LINK_COPY.none);
    assert.equal(linkLine({ kind: 'gone' }, titleOf), LINK_COPY.gone);
    assert.match(linkLine({ kind: 'href', to: 'about' }, titleOf), /only the agent can change it\. It goes to About\.$/);
  });

  test('Show links lists the links that lead somewhere, never a link to a screen that is gone', () => {
    const marks = marksOf('home', html, ['home', 'pricing', 'about']);
    assert.deepEqual(marks.map((m) => [m.kind, m.to]), [['goto', 'pricing'], ['href', 'about'], ['href', 'about']]);
    assert.ok(marks.every((m) => m.from === 'home' && m.to !== null));
    assert.ok(!marks.some((m) => m.to === 'gone'));
  });
});

describe('connectors', () => {
  const part = { x: 100, y: 100, w: 80, h: 40 };

  test('a board to the right is reached from the part\'s right edge, arriving on its left side', () => {
    const c = connectorOf(part, { x: 600, y: 0, w: 400, h: 800 }, false);
    assert.deepEqual(c.start, { x: 180, y: 120 });
    assert.equal(c.end.side, 'left');
    assert.equal(c.end.x, 600);
    assert.match(c.d, /^M 180 120 C /);
  });

  test('a board to the left leaves from the left edge and arrives on its right side', () => {
    const c = connectorOf({ x: 900, y: 100, w: 80, h: 40 }, { x: 0, y: 0, w: 400, h: 800 }, false);
    assert.equal(c.start.x, 900);
    assert.equal(c.end.side, 'right');
    assert.equal(c.end.x, 400);
  });

  test('a board straight below or above is reached top or bottom', () => {
    const below = connectorOf({ x: 100, y: 100, w: 80, h: 40 }, { x: 0, y: 1000, w: 400, h: 800 }, false);
    assert.equal(below.end.side, 'top');
    assert.equal(below.end.y, 1000);
    const above = connectorOf({ x: 100, y: 1500, w: 80, h: 40 }, { x: 0, y: 0, w: 400, h: 800 }, false);
    assert.equal(above.end.side, 'bottom');
    assert.equal(above.end.y, 800);
  });

  test('the end stays on the board whatever the numbers are', () => {
    const board = { x: 600, y: 0, w: 400, h: 50 };
    const c = connectorOf({ x: 0, y: 5000, w: 10, h: 10 }, board, false);
    assert.ok(c.end.y >= board.y && c.end.y <= board.y + board.h);
    assert.ok(!c.d.includes('NaN'));
  });

  test('a link to the part\'s own screen loops out of the part', () => {
    const c = connectorOf(part, { x: 0, y: 0, w: 400, h: 800 }, true);
    assert.equal(c.start.x, 180);
    assert.equal(c.end.side, 'right');
    assert.ok(!c.d.includes('NaN'));
  });

  test('a part is placed in world px: scrolled away, kept inside the board', () => {
    const board = { x: 1000, y: 200, w: 400, h: 800 };
    assert.deepEqual(partBox(board, { x: 10, y: 300, w: 100, h: 50 }, { x: 0, y: 100 }), { x: 1010, y: 400, w: 100, h: 50 });
    const off = partBox(board, { x: 10, y: 5000, w: 100, h: 50 }, { x: 0, y: 0 });
    assert.ok(off.y >= board.y && off.y < board.y + board.h);
    const wide = partBox(board, { x: 300, y: 10, w: 900, h: 50 }, { x: 0, y: 0 });
    assert.ok(wide.x + wide.w <= board.x + board.w);
  });

  test('the arrowhead turns into the side it arrives at', () => {
    assert.deepEqual(['left', 'right', 'top', 'bottom'].map((s) => arrowTurn(s as 'left')), [0, 180, 90, 270]);
  });
});

describe('Play from here', () => {
  const onWall = new Set(['home', 'pricing']);
  test('a link to a screen on the open wall moves the camera on the full-screen page', () => {
    assert.equal(playMoveTarget({ href: 'screens/pricing.html', screens, onWall, compact: false }), 'pricing');
  });
  test('a screen on another wall, an unknown link or the rail swaps the frame as today', () => {
    assert.equal(playMoveTarget({ href: 'screens/about.html', screens, onWall, compact: false }), null);
    assert.equal(playMoveTarget({ href: 'screens/nope.html', screens, onWall, compact: false }), null);
    assert.equal(playMoveTarget({ href: 'screens/pricing.html', screens, onWall, compact: true }), null);
  });
  test('it is off for an unwritten screen and on an old version', () => {
    assert.equal(playFromHereOff({ hasFile: false, viewing: false }), LINK_COPY.playOff);
    assert.equal(playFromHereOff({ hasFile: true, viewing: true }), LINK_COPY.viewing);
    assert.equal(playFromHereOff({ hasFile: true, viewing: false }), null);
  });
});
