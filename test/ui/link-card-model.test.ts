// Link cards (documentation/features/free-canvas.md "Link cards", technical AD-C8): what a card's target is, that a hostile
// or missing target never turns into anything else, that only a page runs (so designs that link each other stop after one
// level), which cards may hold a frame, what the picker offers, where a new card goes, and that the card draws agent pages
// only through the artboard frame.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { ARTBOARD_SANDBOX } from '../../src/guest/frame-doc.ts';
import { applyLayoutPatch, checkPatch, parseLayoutValue } from '../../src/shared/layout-json.ts';
import { LINK_CARDS_MAX, WORLD_HALF } from '../../src/shared/limits.ts';
import type { ArtifactSummary } from '../../src/shared/api.ts';
import type { FrameToPageMessage } from '../../src/shared/bridge-protocol.ts';
import type { DesignSummary, Viewport } from '../../src/shared/types.ts';
import {
  addLinkOp,
  LINK_LIVE_MIN_PX,
  linkFrameInput,
  linkFrameLayout,
  linkLiveBudget,
  linkLiveKeys,
  linkName,
  linkRuns,
  linkTargetOf,
  linkTitle,
  linkViewport,
  newLinkBox,
  pickableDesigns,
} from '../../src/ui/model/link-card-model.ts';

const LAPTOP: Viewport = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };
const PHONE: Viewport = { id: 'phone', label: 'Phone', width: 390, height: 844 };

const design = (slug: string, extra: Partial<DesignSummary> = {}): DesignSummary =>
  ({ slug, title: slug, kind: 'page', updated: '2026-01-01T00:00:00.000Z', pending: false, viewports: [LAPTOP], ...extra }) as DesignSummary; // Safe: the model reads only these.

const list = (designs: DesignSummary[], artifacts: ArtifactSummary[] = []) => ({ designs, artifacts });

/** A layout.json with one link note whose target is `target`. */
const layoutWith = (target: unknown) => parseLayoutValue({ schema: 'design-chamber/layout@1', notes: [{ id: 'link-1', kind: 'link', wall: 'main', x: 0, y: 0, w: 640, h: 480, target }] });

describe('link card targets', () => {
  test('loading until the list is read, then the design, or missing', () => {
    assert.equal(linkTargetOf(null, 'pricing').state, 'loading');
    const known = list([design('pricing', { title: 'Pricing page' })]);
    assert.equal(linkTargetOf(known, 'pricing').state, 'ok');
    assert.equal(linkTargetOf(known, 'gone').state, 'missing');
    assert.equal(linkTitle('gone', linkTargetOf(known, 'gone')), 'gone');
    assert.match(linkName('gone', linkTargetOf(known, 'gone')), /isn’t there any more/);
    assert.equal(linkName('pricing', linkTargetOf(known, 'pricing')), 'Link card: Pricing page, page');
  });

  test('a folder name that is an object property is only a name', () => {
    assert.equal(linkTargetOf(list([]), 'constructor').state, 'missing');
    assert.equal(linkTargetOf(list([design('constructor')]), 'constructor').state, 'ok');
  });

  test('an item that is no page or canvas is never drawn', () => {
    const other = { slug: 'sales-board', title: null } as unknown as ArtifactSummary; // Safe: only the slug and title are read.
    const found = linkTargetOf(list([], [other]), 'sales-board');
    assert.deepEqual(found, { state: 'unsupported', title: 'sales-board' });
    assert.equal(linkRuns(found), false);
  });

  test('a hostile target never reaches a card: layout.json drops the note', () => {
    for (const target of ['https://evil.example/', '//evil.example', 'javascript:alert(1)', 'data:text/html,<b>', '../secrets', 'a/b', 'C:\\x', '.versions', '__proto__', 'UPPER', '', 7, null, ['pricing'], { slug: 'pricing' }, 'a'.repeat(64)]) {
      const parsed = layoutWith(target);
      assert.equal(parsed.state, 'ok');
      assert.deepEqual(parsed.state === 'ok' ? parsed.layout.notes ?? [] : null, [], `target ${JSON.stringify(target)} was kept`);
    }
    const good = layoutWith('pricing-page');
    assert.equal(good.state === 'ok' ? good.layout.notes?.length : 0, 1);
    // Were one to get here all the same, it matches nothing and runs nothing.
    assert.equal(linkRuns(linkTargetOf(list([design('pricing-page')]), '../pricing-page')), false);
  });
});

describe('links between designs stop after one level', () => {
  test('a canvas target shows its picture and never runs, so two canvases linking each other draw no wall', () => {
    const both = list([design('a', { kind: 'canvas' }), design('b', { kind: 'canvas' })]);
    assert.equal(linkRuns(linkTargetOf(both, 'a')), false);
    assert.equal(linkRuns(linkTargetOf(both, 'b')), false);
  });

  test('a page runs; a page the agent has not written yet does not', () => {
    assert.equal(linkRuns(linkTargetOf(list([design('p')]), 'p')), true);
    assert.equal(linkRuns(linkTargetOf(list([design('p', { pending: true })]), 'p')), false);
  });

  test('the card draws a target only with the artboard frame or a thumbnail, and reads no target layout', () => {
    assert.equal(ARTBOARD_SANDBOX, 'allow-scripts');
    const source = readFileSync(new URL('../../src/ui/wall/link-card.ts', import.meta.url), 'utf8');
    assert.match(source, /createFrameSlot\(/);
    assert.doesNotMatch(source, /h\('iframe'|createElement|allow-same-origin'|innerHTML/);
    // No detail, layout or wall of the target: nothing that could put its cards on this wall.
    assert.doesNotMatch(source, /loadDesign|createWall|createNotesLayer|GET \/designs\/:slug/);
    // One listener, and what it may hear is decided in `linkFrameInput` alone; nothing is sent to the page.
    assert.equal(source.match(/\.channel\.subscribe\(/g)?.length, 1);
    assert.match(source, /linkFrameInput\(message,/);
    assert.doesNotMatch(source, /message\.type|\.post\(/);
  });
});

describe('what a card’s page may say', () => {
  const open = { input: true, focused: true };
  const wheel = { type: 'wheel', deltaX: 0, deltaY: 60, x: 3, y: 4, ctrl: true } as FrameToPageMessage;
  const key = (extra: object = {}) => ({ type: 'key', key: '+', ctrl: false, meta: false, shift: false, ...extra }) as FrameToPageMessage;

  test('Ctrl+wheel zooms and a wall key is passed on', () => {
    assert.deepEqual(linkFrameInput(wheel, open), { type: 'zoom', x: 3, y: 4, deltaY: 60 });
    assert.deepEqual(linkFrameInput(key(), open), { type: 'key', key: '+', shift: false });
  });

  test('in Edit, where a card’s page takes no input, it is deaf', () => {
    for (const message of [wheel, key()]) assert.equal(linkFrameInput(message, { input: false, focused: true }), null);
  });

  test('a key counts only from a card the user is in, without Ctrl or ⌘, and never Space', () => {
    assert.equal(linkFrameInput(key(), { input: true, focused: false }), null);
    for (const extra of [{ ctrl: true }, { meta: true }, { key: ' ' }]) assert.equal(linkFrameInput(key(extra), open), null, JSON.stringify(extra));
    assert.equal(linkFrameInput({ ...wheel, ctrl: false } as FrameToPageMessage, open), null);
  });

  test('everything else a page can send is dropped', () => {
    for (const type of ['navigate', 'open-external', 'storage-batch', 'drag-files', 'hit', 'ready', 'size', 'anchors', 'pick', 'present', 'contextmenu']) {
      assert.equal(linkFrameInput({ type } as unknown as FrameToPageMessage, open), null, type); // Safe: only the type is read.
    }
  });
});

describe('running frames', () => {
  const card = (key: string, x: number, w = 640) => ({ key, box: { x, y: 0, w, h: 480 } });
  const surface = { w: 1400, h: 900 };

  test('only cards large enough and in view run, within the budget', () => {
    const cards = [card('l:near', 0), card('l:next', 700), card('l:far', 100_000), card('l:small', 0, 200)];
    assert.deepEqual([...linkLiveKeys(cards, { x: 0, y: 0, scale: 1 }, surface, 4)].sort(), ['l:near', 'l:next', 'l:small']);
    assert.equal(linkLiveKeys(cards, { x: 0, y: 0, scale: 1 }, surface, 1).size, 1);
    assert.equal(linkLiveKeys(cards, { x: 0, y: 0, scale: (LINK_LIVE_MIN_PX - 1) / 640 }, surface, 4).size, 0);
    assert.equal(linkLiveKeys(cards, { x: 0, y: 0, scale: 1 }, { w: 0, h: 0 }, 4).size, 0);
  });

  test('cards take a quarter of the artboard budget, and at least one', () => {
    assert.equal(linkLiveBudget(16), 4);
    assert.equal(linkLiveBudget(6), 1);
    assert.equal(linkLiveBudget(1), 1);
  });

  test('the page is laid out at its own width and scaled to the card', () => {
    assert.deepEqual(linkViewport([PHONE, LAPTOP]), { width: 390, height: 844 });
    assert.deepEqual(linkViewport([]), { width: 1280, height: 800 });
    assert.deepEqual(linkFrameLayout({ w: 640, h: 400 }, { width: 1280 }), { width: 1280, height: 800, scale: 0.5 });
  });
});

describe('adding a card', () => {
  const all = list([design('me'), design('old', { title: 'Old page', updated: '2025-01-01T00:00:00.000Z' }), design('wall', { title: 'Onboarding', kind: 'canvas', updated: '2026-02-01T00:00:00.000Z' })]);

  test('the picker offers every other design, newest first, by title or folder name', () => {
    assert.deepEqual(pickableDesigns(all, 'me', '').map((one) => one.slug), ['wall', 'old']);
    assert.deepEqual(pickableDesigns(all, 'me', ' ONBOARD ').map((one) => one.slug), ['wall']);
    assert.deepEqual(pickableDesigns(all, 'me', 'old').map((one) => one.slug), ['old']);
    assert.deepEqual(pickableDesigns(all, 'me', 'nothing'), []);
  });

  test('a new card is on the grid, inside the world and large enough to read', () => {
    for (const [viewports, scale] of [[[LAPTOP], 1], [[PHONE], 0.1], [[], 0.02]] as const) {
      const box = newLinkBox(viewports, { x: 13, y: -7 }, scale);
      for (const value of Object.values(box)) assert.equal(Math.abs(value % 8), 0);
      assert.ok(box.w * scale >= LINK_LIVE_MIN_PX || box.w >= 6000, `${box.w} at ${scale}`);
      assert.ok(box.x >= -WORLD_HALF && box.x + box.w <= WORLD_HALF);
    }
    const phone = newLinkBox([PHONE], { x: 0, y: 0 }, 1);
    assert.ok(phone.h > phone.w, 'a phone page gets a tall card');
    const edge = newLinkBox([LAPTOP], { x: WORLD_HALF, y: WORLD_HALF }, 1);
    assert.ok(edge.x + edge.w <= WORLD_HALF && edge.y + edge.h <= WORLD_HALF);
  });

  test('the op it saves is one the layout accepts and reads back', () => {
    const op = addLinkOp('link-1', 'main', { x: 8, y: 16, w: 640, h: 400 }, 'pricing-page');
    const applied = applyLayoutPatch(null, checkPatch([op]));
    const parsed = parseLayoutValue(applied.raw);
    assert.equal(parsed.state, 'ok');
    assert.deepEqual(parsed.state === 'ok' ? parsed.layout.notes : null, [{ id: 'link-1', kind: 'link', wall: 'main', x: 8, y: 16, w: 640, h: 400, target: 'pricing-page' }]);
    assert.ok(LINK_CARDS_MAX > 0);
  });
});
