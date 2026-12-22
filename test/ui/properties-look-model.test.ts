// Stage 2 of the Properties panel (WP-C5a; documentation/specs/phase-4-library-and-canvas.md "Properties panel",
// "Copy and paste properties", "Move and reorder elements", "Group, lock, flip"; technical AD-H2, AD-H4): contrast in
// words, token pickers, copy and paste the look, the part keys (flip, move, resize, copy, paste), moves and resizes.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { checkValue } from '../../src/shared/css-safe.ts';
import { FIELDS, rgbaOf } from '../../src/ui/model/properties-model.ts';
import {
  boxFromRect,
  CONTRAST_IMAGE_TEXT,
  CONTRAST_PAGE_TEXT,
  CONTRAST_TEXT_UNREADABLE,
  readableColour,
  turnedOrScaled,
  typedEffects,
  withoutErrors,
  CONTRAST_UNKNOWN_TEXT,
  CONTRAST_UNREADABLE_TEXT,
  contrastLineOf,
  copyLook,
  LOOK_PROPS,
  moveModeOf,
  NOTHING_COPIED_TEXT,
  nudgedPx,
  partKeyAction,
  pasteLook,
  RESIZE_INLINE_TEXT,
  RESIZE_MAX,
  resizeBy,
  sameTokenOf,
  STATIC_MOVE_TEXT,
  tokenRef,
  tokensFor,
  tokensFromDesign,
  tokensFromSystem,
  clearOfSheet,
  handlesFor,
  swappedTarget,
  type PanelToken,
} from '../../src/ui/model/properties-look-model.ts';

const spec = (write: string) => {
  const found = FIELDS.find((one) => one.write === write);
  assert.ok(found, write);
  return found;
};

const TOKENS: PanelToken[] = [
  { name: '--brand', value: '#2f6f6a', kind: 'colour' },
  { name: '--text', value: '#1d2423', kind: 'colour' },
  { name: '--space-4', value: '16px', kind: 'spacing' },
  { name: '--radius-md', value: '10px', kind: 'radius' },
  { name: '--font-body', value: 'Inter, sans-serif', kind: 'type' },
];

describe('contrast in words', () => {
  const black = { r: 0, g: 0, b: 0, a: 1 };
  const white = { r: 255, g: 255, b: 255, a: 1 };
  test('good and poor, with the ratio floored to one decimal and the aim named', () => {
    assert.deepEqual(contrastLineOf({ colour: black, ownFill: '#ffffff', backdrop: null, fillImage: false, fontPx: 16, weight: 400 }), { text: 'Good contrast (21 to 1)', tone: 'good' });
    const grey = { r: 150, g: 150, b: 150, a: 1 };
    const poor = contrastLineOf({ colour: grey, ownFill: '#ffffff', backdrop: null, fillImage: false, fontPx: 16, weight: 400 });
    assert.equal(poor?.tone, 'poor');
    assert.equal(poor?.text, 'Poor contrast (2.9 to 1). Aim for 4.5 or more.');
  });
  test('large text needs 3 to 1 (24 px, or 19 px and bold)', () => {
    const grey = { r: 130, g: 130, b: 130, a: 1 };
    assert.equal(contrastLineOf({ colour: grey, ownFill: '#ffffff', backdrop: null, fillImage: false, fontPx: 24, weight: 400 })?.tone, 'good');
    assert.equal(contrastLineOf({ colour: grey, ownFill: '#ffffff', backdrop: null, fillImage: false, fontPx: 19, weight: 700 })?.tone, 'good');
    assert.equal(contrastLineOf({ colour: grey, ownFill: '#ffffff', backdrop: null, fillImage: false, fontPx: 19, weight: 400 })?.tone, 'poor');
    const faint = { r: 200, g: 200, b: 200, a: 1 };
    assert.equal(contrastLineOf({ colour: faint, ownFill: '#ffffff', backdrop: null, fillImage: false, fontPx: 30, weight: 400 })?.text, 'Poor contrast (1.6 to 1). Aim for 3 or more.');
  });
  test('4.49 is never shown as 4.5 (floored), and is poor', () => {
    // #777 on white is 4.48 to 1.
    const line = contrastLineOf({ colour: { r: 119, g: 119, b: 119, a: 1 }, ownFill: '#ffffff', backdrop: null, fillImage: false, fontPx: 16, weight: 400 });
    assert.equal(line?.text, 'Poor contrast (4.4 to 1). Aim for 4.5 or more.');
  });
  test('a fill that is not opaque, a background image or a colour it can’t read: says so, no verdict', () => {
    assert.equal(contrastLineOf({ colour: black, ownFill: 'rgba(0, 0, 0, 0)', backdrop: null, fillImage: false, fontPx: 16, weight: 400 })?.tone, 'unknown');
    assert.equal(contrastLineOf({ colour: black, ownFill: 'url(x.png)', backdrop: null, fillImage: false, fontPx: 16, weight: 400 })?.tone, 'unknown');
    assert.equal(contrastLineOf({ colour: black, ownFill: '#ffffff', backdrop: null, fillImage: true, fontPx: 16, weight: 400 })?.tone, 'unknown');
    assert.deepEqual(contrastLineOf({ colour: null, ownFill: '#ffffff', backdrop: null, fillImage: false, fontPx: 16, weight: 400 }), { text: CONTRAST_TEXT_UNREADABLE, tone: 'unknown' });
  });
  test('see-through text is laid over the fill first', () => {
    const half = { r: 0, g: 0, b: 0, a: 0.5 };
    const line = contrastLineOf({ colour: half, ownFill: '#ffffff', backdrop: null, fillImage: false, fontPx: 16, weight: 400 });
    assert.equal(line?.text, 'Poor contrast (3.9 to 1). Aim for 4.5 or more.');
  });
});

describe('contrast over the fills behind the part (the frame’s backdrop list)', () => {
  const black = { r: 0, g: 0, b: 0, a: 1 };
  const line = (ownFill: string, backdrop: string[] | null, colour = black) => contrastLineOf({ colour, ownFill, backdrop, fillImage: false, fontPx: 16, weight: 400 });
  test('a see-through part on a coloured section is measured against the section', () => {
    // #1d2423-ish text on a teal section through a transparent div: the section's colour decides.
    assert.equal(line('rgba(0, 0, 0, 0)', ['rgba(0, 0, 0, 0)', 'rgb(47, 111, 106)'])?.text, 'Poor contrast (3.6 to 1). Aim for 4.5 or more.');
    assert.equal(line('rgba(0, 0, 0, 0)', ['rgba(0, 0, 0, 0)', 'rgb(47, 111, 106)'], { r: 255, g: 255, b: 255, a: 1 })?.text, 'Good contrast (5.8 to 1)');
  });
  test('half see-through layers are laid over the first opaque one, in order', () => {
    // 50 % black over white is rgb(127.5…): white text on it is 3.9 to 1 (worked out apart from the code).
    assert.equal(line('rgba(0, 0, 0, 0.5)', ['rgba(0, 0, 0, 0.5)', 'rgb(255, 255, 255)'], { r: 255, g: 255, b: 255, a: 1 })?.text, 'Poor contrast (3.9 to 1). Aim for 4.5 or more.');
    // Two layers: 50 % white over 50 % black over white is lighter than the black layer alone.
    const two = line('rgba(255, 255, 255, 0.5)', ['rgba(255, 255, 255, 0.5)', 'rgba(0, 0, 0, 0.5)', 'rgb(255, 255, 255)']);
    assert.equal(two?.text, 'Good contrast (11.4 to 1)');
    // Layers past the first opaque one are covered and change nothing, even one that isn't a plain colour.
    assert.equal(line('rgba(0, 0, 0, 0)', ['rgba(0, 0, 0, 0)', '#ffffff', 'url(x)'])?.tone, 'good');
    assert.deepEqual(line('rgba(0, 0, 0, 0)', ['rgba(0, 0, 0, 0)', '#ffffff', '#000000']), line('#ffffff', null));
  });
  test('the part’s own fill as typed now replaces the one the frame read', () => {
    assert.equal(line('#000000', ['rgba(0, 0, 0, 0)', '#ffffff'])?.text, 'Poor contrast (1 to 1). Aim for 4.5 or more.');
    assert.equal(line('', ['rgba(0, 0, 0, 0)', '#ffffff'])?.tone, 'good');
  });
  test('no opaque fill anywhere: the page background, and never a number', () => {
    const none = line('rgba(0, 0, 0, 0)', ['rgba(0, 0, 0, 0)', 'rgba(255, 0, 0, 0.2)']);
    assert.deepEqual(none, { text: CONTRAST_PAGE_TEXT, tone: 'unknown' });
    assert.ok(!/\d/.test(none?.text ?? ''));
    assert.deepEqual(line('rgba(0, 0, 0, 0)', []), { text: CONTRAST_PAGE_TEXT, tone: 'unknown' });
    // A frame that sent no list: only the part's own fill is known, as before.
    assert.deepEqual(line('rgba(0, 0, 0, 0)', null), { text: CONTRAST_UNKNOWN_TEXT, tone: 'unknown' });
  });
  test('at most 16 entries are read: an opaque 17th is not trusted', () => {
    const clear = Array.from({ length: 16 }, () => 'rgba(0, 0, 0, 0)');
    assert.deepEqual(line('rgba(0, 0, 0, 0)', [...clear, '#ffffff']), { text: CONTRAST_PAGE_TEXT, tone: 'unknown' });
    assert.equal(line('rgba(0, 0, 0, 0)', [...clear.slice(1), '#ffffff'])?.tone, 'good');
  });
  test('a fill that can’t be read, or text with nothing of its colour left: no number', () => {
    const black = { r: 0, g: 0, b: 0, a: 1 };
    assert.deepEqual(contrastLineOf({ colour: black, ownFill: null, backdrop: ['rgb(255, 255, 255)'], fillImage: false, fontPx: 16, weight: 400 }), { text: CONTRAST_UNREADABLE_TEXT, tone: 'unknown' });
    assert.deepEqual(contrastLineOf({ colour: { r: 0, g: 0, b: 0, a: 0 }, ownFill: 'rgb(255, 255, 255)', backdrop: null, fillImage: false, fontPx: 16, weight: 400 }), { text: CONTRAST_IMAGE_TEXT, tone: 'unknown' });
  });
  test('a picture, gradient or blend the frame saw behind the text: no number, whatever the colours say', () => {
    // White text in a section with a dark gradient on a white body: the colours alone would say 1 to 1.
    const white = { r: 255, g: 255, b: 255, a: 1 };
    const flagged = contrastLineOf({ colour: white, ownFill: 'rgba(0, 0, 0, 0)', backdrop: ['rgba(0, 0, 0, 0)', 'rgb(255, 255, 255)'], backdropImage: true, fillImage: false, fontPx: 16, weight: 400 });
    assert.deepEqual(flagged, { text: CONTRAST_IMAGE_TEXT, tone: 'unknown' });
    assert.ok(!/\d/.test(flagged?.text ?? ''));
    // The same colours with no flag are measured.
    assert.equal(contrastLineOf({ colour: black, ownFill: 'rgba(0, 0, 0, 0)', backdrop: ['rgba(0, 0, 0, 0)', 'rgb(255, 255, 255)'], backdropImage: false, fillImage: false, fontPx: 16, weight: 400 })?.text, 'Good contrast (21 to 1)');
  });
  test('a hostile or unreadable colour anywhere in the list: can’t be measured, no number', () => {
    for (const bad of ['url(javascript:alert(1))', 'red; background: url(x)', 'rgb(1e999, 0, 0)', 'rgb(0 0 0 / 2)', `#${'f'.repeat(300)}`, 'expression(alert(1))']) {
      assert.deepEqual(line('rgba(0, 0, 0, 0)', ['rgba(0, 0, 0, 0)', bad, '#ffffff']), { text: CONTRAST_UNREADABLE_TEXT, tone: 'unknown' }, bad);
    }
  });
});

describe('a colour the contrast can read', () => {
  const parse = (text: string) => rgbaOf(text);
  const TOK: PanelToken[] = [{ name: '--text', value: '#1d2423', kind: 'colour' }, { name: '--gap', value: '16px', kind: 'spacing' }];
  test('a plain value is used as it is', () => {
    assert.equal(readableColour('#ff0000', { unchanged: false, computed: 'rgb(0, 0, 0)', current: null, tokens: TOK }, parse), '#ff0000');
  });
  test('a token the user just picked reads as the token’s value; a name that is no colour token reads as nothing', () => {
    assert.equal(readableColour('var(--text)', { unchanged: false, computed: 'rgb(0, 0, 0)', current: null, tokens: TOK }, parse), '#1d2423');
    assert.equal(readableColour('var(--gap)', { unchanged: false, computed: 'rgb(0, 0, 0)', current: null, tokens: TOK }, parse), null);
    assert.equal(readableColour('var(--nope)', { unchanged: false, computed: 'rgb(0, 0, 0)', current: null, tokens: TOK }, parse), null);
  });
  test('a value the file already has that isn’t plain reads as what the browser computed', () => {
    assert.equal(readableColour('var(--nope)', { unchanged: true, computed: 'rgb(1, 2, 3)', current: null, tokens: TOK }, parse), 'rgb(1, 2, 3)');
    assert.equal(readableColour('color-mix(in srgb, red, blue)', { unchanged: true, computed: 'garbage', current: null, tokens: TOK }, parse), null);
  });
  test('currentcolor is the text colour, never black', () => {
    assert.equal(readableColour('currentcolor', { unchanged: false, computed: 'rgb(0, 0, 0)', current: '#1d2423', tokens: TOK }, parse), '#1d2423');
    assert.equal(readableColour('currentColor', { unchanged: true, computed: 'rgb(9, 9, 9)', current: '#1d2423', tokens: TOK }, parse), 'rgb(9, 9, 9)');
    assert.equal(readableColour('currentcolor', { unchanged: false, computed: null, current: null, tokens: TOK }, parse), null);
  });
  test('a value the file already has is what the browser computed first, never the token list’s value', () => {
    // var(--text) unchanged, overridden in a dark scheme or a scoped rule: the frame's colour is the one painted.
    assert.equal(readableColour('var(--text)', { unchanged: true, computed: 'rgb(240, 240, 240)', current: null, tokens: TOK }, parse), 'rgb(240, 240, 240)');
    assert.equal(readableColour('#ff0000', { unchanged: true, computed: 'rgb(254, 0, 0)', current: null, tokens: TOK }, parse), 'rgb(254, 0, 0)');
    // Nothing the frame computed that reads: nothing, not the token's value.
    assert.equal(readableColour('var(--text)', { unchanged: true, computed: null, current: null, tokens: TOK }, parse), null);
  });
  test('currentcolor only as the whole value; a mix of it, a relative colour from it, light-dark() or a system colour typed: not plain', () => {
    const typed = (value: string) => readableColour(value, { unchanged: false, computed: 'rgb(0, 0, 0)', current: '#1d2423', tokens: TOK }, (text) => (/^#|^rgb/.test(text) ? rgbaOf(text) : { r: 0, g: 0, b: 0, a: 1 }));
    assert.equal(typed('  currentColor '), '#1d2423');
    assert.equal(typed('color-mix(in srgb, currentcolor 50%, white)'), null);
    assert.equal(typed('rgb(from currentcolor r g b / 50%)'), null);
    assert.equal(typed('oklch(from currentColor l c h)'), null);
    assert.equal(typed('light-dark(#ffffff, #000000)'), null);
    assert.equal(typed('CanvasText'), null);
    assert.equal(typed('canvas'), null);
    assert.equal(typed('AccentColor'), null);
    assert.equal(typed('var(--text, #000)'), null, 'a fallback inside var() is not the token alone');
  });
});

describe('effects typed on the part', () => {
  test('opacity below 1, a filter or an inset shadow: the contrast can’t be measured', () => {
    const plain = { opacity: '1', filter: 'none', shadow: 'none' };
    assert.equal(typedEffects(plain), false);
    assert.equal(typedEffects({ ...plain, opacity: '' }), false);
    assert.equal(typedEffects({ ...plain, shadow: '0 4px 12px rgba(0, 0, 0, 0.2)' }), false);
    assert.equal(typedEffects({ ...plain, opacity: '0.5' }), true);
    assert.equal(typedEffects({ ...plain, opacity: '40%' }), true);
    assert.equal(typedEffects({ ...plain, filter: 'blur(2px)' }), true);
    assert.equal(typedEffects({ ...plain, shadow: 'inset 0 0 0 999px rgba(0, 0, 0, 0.5)' }), true);
  });
});

describe('moving to another part with a value that can’t be used', () => {
  const field = (write: string, label: string, error: string | null, changed = true) => ({ spec: { write, label }, error, changed });
  test('the values that can be used stay to be written; the refused one goes back, and says why once', () => {
    const out = withoutErrors([field('color', 'Colour', null), field('font-size', 'Size', 'Use a size like 16px.')], { color: '#ff0000', 'font-size': 'banana' });
    assert.deepEqual(out.pending, { color: '#ff0000' });
    assert.equal(out.text, 'Size wasn’t saved. Use a size like 16px.');
  });
  test('several refused: named together', () => {
    const out = withoutErrors([field('font-size', 'Size', 'x'), field('gap', 'Gap', 'y'), field('opacity', 'Opacity', 'z')], { 'font-size': 'a', gap: 'b', opacity: 'c' });
    assert.deepEqual(out.pending, {});
    assert.equal(out.text, 'Size, Gap and Opacity weren’t saved. Their values can’t be used here.');
  });
  test('nothing refused: nothing changes', () => {
    const pending = { color: '#ff0000' };
    assert.deepEqual(withoutErrors([field('color', 'Colour', null), field('gap', 'Gap', 'y', false)], pending), { pending, text: null });
  });
});

describe('a part turned, flipped or scaled', () => {
  const plain = { rotate: 'none', scale: 'none', transformed: false, rect: { w: 200, h: 100 }, layoutSize: { w: 200, h: 100 } };
  test('as the file has it: no rotation, no scale, its box its untransformed size', () => {
    assert.equal(turnedOrScaled(plain), false);
    assert.equal(turnedOrScaled({ ...plain, rotate: '0deg', scale: '1' }), false);
    // A left border only, a bottom border and padding: the frame's size has them, so the box matches it.
    assert.equal(turnedOrScaled({ ...plain, rect: { w: 104, h: 19 }, layoutSize: { w: 104, h: 19 } }), false);
    assert.equal(turnedOrScaled({ ...plain, rect: { w: 114.4, h: 31 }, layoutSize: { w: 114, h: 31 } }), false, 'within a px and a half');
  });
  test('turned any way but 0, flipped or scaled (typed, or the frame says so here or around it): no handles', () => {
    assert.equal(turnedOrScaled({ ...plain, rotate: '90deg' }), true);
    assert.equal(turnedOrScaled({ ...plain, rotate: '180deg' }), true, 'half round: the box looks the same, the edges are the other way');
    assert.equal(turnedOrScaled({ ...plain, scale: '-1 1' }), true, 'a flip');
    assert.equal(turnedOrScaled({ ...plain, scale: '1.5' }), true);
    assert.equal(turnedOrScaled({ ...plain, transformed: true }), true);
  });
  test('a box the size does not explain, wider or taller (a zoom, a transform the frame could not name)', () => {
    assert.equal(turnedOrScaled({ ...plain, rect: { w: 100, h: 200 } }), true);
    assert.equal(turnedOrScaled({ ...plain, rect: { w: 260, h: 100 } }), true, 'the width alone');
    assert.equal(turnedOrScaled({ ...plain, rect: { w: 200, h: 150 } }), true, 'the height alone');
  });
  test('an older frame without the size or the flag leaves it to rotate and scale', () => {
    assert.equal(turnedOrScaled({ ...plain, layoutSize: null, rect: { w: 999, h: 1 }, transformed: undefined }), false);
    assert.equal(turnedOrScaled({ ...plain, rect: null }), false);
  });
});

describe('the part’s box from the frame', () => {
  test('a box the frame reported is used as it is, a zero side counts as 1 px so it can be grabbed', () => {
    assert.deepEqual(boxFromRect({ x: 10.5, y: -4, w: 200, h: 0 }), { x: 10.5, y: -4, w: 200, h: 1 });
  });
  test('anything else is no box: missing, not numbers, infinite, negative sizes, past a million', () => {
    for (const bad of [undefined, null, 'x', { x: 1, y: 2, w: 3 }, { x: Number.NaN, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: Number.POSITIVE_INFINITY, h: 1 }, { x: 0, y: 0, w: -1, h: 1 }, { x: 2_000_000, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: '5', h: 1 }]) {
      assert.equal(boxFromRect(bad), null, JSON.stringify(bad));
    }
  });
});

describe('the part after a swap', () => {
  const step = (tag: string, nth: number, of = 3) => ({ tag, nth, of, children: 0 });
  const target = (last: ReturnType<typeof step>) => ({ steps: [step('main', 0, 1), last], id: null, className: '', textHead: 'Card' });
  test('swapping with a neighbour of the same tag takes its place among that tag', () => {
    assert.deepEqual(swappedTarget(target(step('li', 1)), target(step('li', 0))), target(step('li', 0)));
    assert.deepEqual(swappedTarget(target(step('li', 1)), target(step('li', 2))), target(step('li', 2)));
  });
  test('a neighbour of another tag leaves its place among its own tag as it was', () => {
    assert.deepEqual(swappedTarget(target(step('li', 1)), target(step('p', 0))), target(step('li', 1)));
  });
  test('a neighbour under another parent, or no steps: unknown', () => {
    const other = { steps: [step('aside', 0, 1), step('li', 0)], id: null, className: '', textHead: '' };
    assert.equal(swappedTarget(target(step('li', 1)), other), null);
    assert.equal(swappedTarget({ steps: [], id: null, className: '', textHead: '' }, target(step('li', 0))), null);
  });
});

describe('which handles a part shows', () => {
  test('a part big on screen: all eight when placed, the right, bottom and corner ones in the flow', () => {
    assert.deepEqual(handlesFor({ w: 200, h: 120 }, 'all', 9), ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']);
    assert.deepEqual(handlesFor({ w: 200, h: 120 }, 'end', 9), ['e', 'se', 's']);
  });
  test('a side too short for three handles loses its middle one, so the corners never sit on top of it', () => {
    assert.deepEqual(handlesFor({ w: 200, h: 20 }, 'end', 9), ['se', 's']);
    assert.deepEqual(handlesFor({ w: 20, h: 200 }, 'all', 9), ['nw', 'ne', 'e', 'se', 'sw', 'w']);
    assert.deepEqual(handlesFor({ w: 10, h: 10 }, 'end', 9), ['se']);
  });
  test('a finger’s bigger targets need more room', () => {
    assert.deepEqual(handlesFor({ w: 200, h: 100 }, 'end', 44), ['se', 's']);
    assert.deepEqual(handlesFor({ w: 100, h: 200 }, 'end', 44), ['e', 'se']);
  });
});

describe('the part kept clear of the rail’s sheet', () => {
  test('a part under the sheet moves up by the overlap and a margin', () => {
    assert.equal(clearOfSheet({ top: 300, bottom: 500 }, { sheetTop: 400, viewTop: 0 }), 112);
  });
  test('a part already above the sheet stays', () => {
    assert.equal(clearOfSheet({ top: 100, bottom: 380 }, { sheetTop: 400, viewTop: 0 }), 0);
  });
  test('a tall part never has its top pushed off the view: it moves only as far as its top allows', () => {
    assert.equal(clearOfSheet({ top: 60, bottom: 700 }, { sheetTop: 400, viewTop: 0 }), 48);
    assert.equal(clearOfSheet({ top: 5, bottom: 700 }, { sheetTop: 400, viewTop: 0 }), 0);
  });
  test('numbers that are not finite move nothing', () => {
    assert.equal(clearOfSheet({ top: Number.NaN, bottom: 700 }, { sheetTop: 400, viewTop: 0 }), 0);
  });
});

describe('tokens', () => {
  test('the design’s own tokens.css when no system is linked: kinds read from the value and the name', () => {
    const list = tokensFromDesign(
      [
        { name: '--brand', value: '#2f6f6a' },
        { name: '--text', value: 'rgb(29, 36, 35)' },
        { name: '--space-4', value: '16px' },
        { name: '--radius-md', value: '10px' },
        { name: '--shadow-card', value: '0 1px 2px rgba(0, 0, 0, 0.2)' },
        { name: '--font-body', value: 'Inter, sans-serif' },
        { name: '--text-lg', value: '1.25rem' },
        { name: '--alias', value: 'var(--brand)' },
        { name: '--motion', value: '120ms ease' },
        { name: '--bad name', value: 'red' },
        { name: '--huge', value: 'x'.repeat(201) },
      ],
    );
    assert.deepEqual(list, [
      { name: '--brand', value: '#2f6f6a', kind: 'colour' },
      { name: '--text', value: 'rgb(29, 36, 35)', kind: 'colour' },
      { name: '--space-4', value: '16px', kind: 'spacing' },
      { name: '--radius-md', value: '10px', kind: 'radius' },
      { name: '--shadow-card', value: '0 1px 2px rgba(0, 0, 0, 0.2)', kind: 'shadow' },
      { name: '--font-body', value: 'Inter, sans-serif', kind: 'type' },
      { name: '--text-lg', value: '1.25rem', kind: 'type' },
    ]);
  });
  test('the linked system’s tokens, the design’s own values first, plain names and readable values only', () => {
    const list = tokensFromSystem(
      [
        { name: '--brand', section: 'colours', light: { text: '#2f6f6a', editable: 'ok' } },
        { name: '--brand-strong', section: 'colours', light: { text: 'var(--brand)', editable: 'formula' } },
        { name: '--space-4', section: 'spacing', light: { text: '16px', editable: 'ok' } },
        { name: '--bad name', section: 'colours', light: { text: 'red', editable: 'ok' } },
        { name: '--motion', section: 'motion', light: { text: '120ms', editable: 'ok' } },
        { name: '--gone', section: 'colours', light: null },
      ],
      [{ name: '--brand', value: '#123456' }],
    );
    assert.deepEqual(list, [
      { name: '--brand', value: '#123456', kind: 'colour' },
      { name: '--space-4', value: '16px', kind: 'spacing' },
    ]);
  });
  test('each field lists the tokens of its kind', () => {
    assert.deepEqual(tokensFor(spec('color'), TOKENS).map((one) => one.name), ['--brand', '--text']);
    assert.deepEqual(tokensFor(spec('padding-top'), TOKENS).map((one) => one.name), ['--space-4']);
    assert.deepEqual(tokensFor(spec('gap'), TOKENS).map((one) => one.name), ['--space-4']);
    assert.deepEqual(tokensFor(spec('border-radius'), TOKENS).map((one) => one.name), ['--radius-md']);
    assert.deepEqual(tokensFor(spec('font-family'), TOKENS).map((one) => one.name), ['--font-body']);
    // A font family is never offered for a size, nor a size for the font.
    const type = [...TOKENS, { name: '--text-lg', value: '1.25rem', kind: 'type' as const }, { name: '--weight-bold', value: '700', kind: 'type' as const }];
    assert.deepEqual(tokensFor(spec('font-size'), type).map((one) => one.name), ['--text-lg', '--weight-bold']);
    assert.deepEqual(tokensFor(spec('font-family'), type).map((one) => one.name), ['--font-body']);
    assert.deepEqual(tokensFor(spec('opacity'), TOKENS), []);
  });
  test('choosing one writes var(--name), which the service’s own check passes; a name that is not plain writes nothing', () => {
    assert.equal(tokenRef('--brand'), 'var(--brand)');
    assert.deepEqual(checkValue('var(--brand)', 'screens'), { ok: true });
    assert.equal(tokenRef('--a);background:url(x'), null);
    assert.equal(tokenRef('brand'), null);
  });
  test('a raw value equal to a token’s value is offered the token; a var() or another value is not', () => {
    const same = (value: string) => sameTokenOf(spec('color'), value, TOKENS)?.name ?? null;
    assert.equal(same('#2F6F6A'), '--brand');
    assert.equal(same('rgb(47, 111, 106)'), '--brand');
    assert.equal(same('#2f6f6b'), null);
    assert.equal(same('var(--text)'), null);
    assert.equal(sameTokenOf(spec('padding-top'), ' 16px ', TOKENS)?.name, '--space-4');
    assert.equal(sameTokenOf(spec('padding-top'), '#2f6f6a', TOKENS), null);
    // A value that already names a token is never offered another one, even an alias with the same words.
    assert.equal(sameTokenOf(spec('padding-top'), 'var(--space-4)', [...TOKENS, { name: '--gap', value: 'var(--space-4)', kind: 'spacing' }]), null);
  });
});

describe('copy and paste the look', () => {
  test('only the visual properties are copied (not text, position, size or links)', () => {
    const look = copyLook({ color: 'red', 'background-color': 'blue', 'font-size': '20px', width: '300px', left: '4px', display: 'flex', 'box-shadow': 'none' });
    assert.deepEqual(look, { color: 'red', 'background-color': 'blue', 'font-size': '20px', 'box-shadow': 'none' });
    for (const prop of ['width', 'height', 'left', 'top', 'position', 'display', 'margin-top', 'padding-top', 'rotate', 'scale']) assert.ok(!LOOK_PROPS.includes(prop), prop);
  });
  test('paste sets what differs, as one change; nothing copied or nothing new says so', () => {
    const initial = { color: 'black', 'background-color': 'blue', 'font-size': '16px' };
    const pasted = pasteLook({ color: 'red', 'background-color': 'blue', 'font-size': '20px' }, initial, {});
    assert.deepEqual(pasted, { ok: true, pending: { color: 'red', 'font-size': '20px' } });
    assert.deepEqual(pasteLook(null, initial, {}), { ok: false, text: NOTHING_COPIED_TEXT });
    const same = pasteLook({ color: 'black' }, initial, {});
    assert.equal(same.ok, false);
  });
  test('a pasted value the checks refuse is left out; values typed before stay', () => {
    const pasted = pasteLook({ color: 'red', 'background-image': 'url(https://evil.test/x.png)' }, { color: 'black', 'background-image': 'none' }, { 'font-size': '30px' });
    assert.deepEqual(pasted, { ok: true, pending: { 'font-size': '30px', color: 'red' } });
  });
});

describe('the part keys', () => {
  const press = (key: string, more: Partial<{ code: string; shift: boolean; alt: boolean; ctrl: boolean; meta: boolean }> = {}) =>
    partKeyAction({ key, code: more.code ?? '', shift: more.shift ?? false, alt: more.alt ?? false, ctrl: more.ctrl ?? false, meta: more.meta ?? false });
  test('Shift+H and Shift+V flip; plain H is the wall’s (the pan tool)', () => {
    assert.deepEqual(press('H', { code: 'KeyH', shift: true }), { kind: 'flip', axis: 'x' });
    assert.deepEqual(press('V', { code: 'KeyV', shift: true }), { kind: 'flip', axis: 'y' });
    assert.equal(press('h', { code: 'KeyH' }), null);
    assert.equal(press('H', { code: 'KeyH', shift: true, ctrl: true }), null);
  });
  test('Ctrl or ⌘ with Alt and C or V copy and paste the look, by key position (Alt changes the letter on a Mac)', () => {
    assert.deepEqual(press('ç', { code: 'KeyC', alt: true, meta: true }), { kind: 'copy' });
    assert.deepEqual(press('v', { code: 'KeyV', alt: true, ctrl: true }), { kind: 'paste' });
    assert.equal(press('c', { code: 'KeyC', ctrl: true }), null);
  });
  test('Alt+arrows move by 1 px, Alt+Shift+arrows resize by 1 px', () => {
    assert.deepEqual(press('ArrowLeft', { alt: true }), { kind: 'move', dx: -1, dy: 0 });
    assert.deepEqual(press('ArrowDown', { alt: true }), { kind: 'move', dx: 0, dy: 1 });
    assert.deepEqual(press('ArrowRight', { alt: true, shift: true }), { kind: 'resize', dw: 1, dh: 0 });
    assert.deepEqual(press('ArrowUp', { alt: true, shift: true }), { kind: 'resize', dw: 0, dh: -1 });
    assert.equal(press('ArrowLeft'), null);
    assert.equal(press('ArrowLeft', { alt: true, ctrl: true }), null);
  });
});

describe('moves', () => {
  test('inside flex or grid: swap; placed absolutely: by pixels; else the normal-flow sentence', () => {
    assert.equal(moveModeOf({ parentDisplay: 'flex', position: 'static' }), 'swap');
    assert.equal(moveModeOf({ parentDisplay: 'inline-grid', position: 'relative' }), 'swap');
    assert.equal(moveModeOf({ parentDisplay: 'flex', position: 'absolute' }), 'nudge');
    assert.equal(moveModeOf({ parentDisplay: 'block', position: 'fixed' }), 'nudge');
    assert.equal(moveModeOf({ parentDisplay: 'block', position: 'static' }), 'flow');
    assert.equal(moveModeOf({ parentDisplay: 'block', position: 'relative' }), 'flow');
    assert.ok(STATIC_MOVE_TEXT.startsWith('This part sits in the normal flow'));
  });
  test('a nudge keeps px; a value that is not px can’t be nudged', () => {
    assert.equal(nudgedPx('12px', 1), '13px');
    assert.equal(nudgedPx('0', -10), '-10px');
    assert.equal(nudgedPx('auto', 1), null);
    assert.equal(nudgedPx('10%', 1), null);
  });
});

describe('resizes', () => {
  const box = { width: 200, height: 100, left: 40, top: 20 };
  test('the right and bottom handles change the size; the left and top ones move the edge too', () => {
    assert.deepEqual(resizeBy('e', box, { dx: 30, dy: 99 }, false), { width: 230, height: 100, left: 40, top: 20 });
    assert.deepEqual(resizeBy('s', box, { dx: 99, dy: 15 }, false), { width: 200, height: 115, left: 40, top: 20 });
    assert.deepEqual(resizeBy('nw', box, { dx: 10, dy: 5 }, false), { width: 190, height: 95, left: 50, top: 25 });
    assert.deepEqual(resizeBy('w', box, { dx: -20, dy: 0 }, false), { width: 220, height: 100, left: 20, top: 20 });
  });
  test('clamped to 1 to 10,000 px; the left edge stops where the width does', () => {
    assert.deepEqual(resizeBy('e', box, { dx: -500, dy: 0 }, false), { width: 1, height: 100, left: 40, top: 20 });
    assert.deepEqual(resizeBy('w', box, { dx: 500, dy: 0 }, false), { width: 1, height: 100, left: 239, top: 20 });
    assert.equal(resizeBy('se', box, { dx: 50_000, dy: 50_000 }, false).width, RESIZE_MAX);
  });
  test('Shift keeps the ratio', () => {
    assert.deepEqual(resizeBy('se', box, { dx: 100, dy: 0 }, true), { width: 300, height: 150, left: 40, top: 20 });
    assert.deepEqual(resizeBy('e', box, { dx: -100, dy: 0 }, true), { width: 100, height: 50, left: 40, top: 20 });
    assert.deepEqual(resizeBy('nw', box, { dx: -100, dy: 0 }, true), { width: 300, height: 150, left: -60, top: -30 });
  });
  test('Shift keeps the ratio at the 10,000 px edge too: the larger side stops there and the other follows', () => {
    const big = { width: 5000, height: 2500, left: 0, top: 0 };
    assert.deepEqual(resizeBy('se', big, { dx: 20_000, dy: 0 }, true), { width: RESIZE_MAX, height: 5000, left: 0, top: 0 });
    const thin = { width: 100, height: 10, left: 0, top: 0 };
    assert.deepEqual(resizeBy('e', thin, { dx: -99.5, dy: 0 }, true), { width: 10, height: 1, left: 0, top: 0 });
  });
  test('an inline part takes its size from its text', () => {
    assert.ok(RESIZE_INLINE_TEXT.includes('inline-block'));
  });
});
