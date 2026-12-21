// Stage 2 of the Properties panel (WP-C5a; documentation/specs/phase-4-library-and-canvas.md "Properties panel",
// "Copy and paste properties", "Move and reorder elements", "Group, lock, flip"; technical AD-H2, AD-H4): contrast in
// words, token pickers, copy and paste the look, the part keys (flip, move, resize, copy, paste), moves and resizes.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { checkValue } from '../../src/shared/css-safe.ts';
import { FIELDS } from '../../src/ui/model/properties-model.ts';
import {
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
  tokensFromSystem,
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
    assert.deepEqual(contrastLineOf({ colour: black, fill: white, fillImage: false, fontPx: 16, weight: 400 }), { text: 'Good contrast (21 to 1)', tone: 'good' });
    const grey = { r: 150, g: 150, b: 150, a: 1 };
    const poor = contrastLineOf({ colour: grey, fill: white, fillImage: false, fontPx: 16, weight: 400 });
    assert.equal(poor?.tone, 'poor');
    assert.equal(poor?.text, 'Poor contrast (2.9 to 1). Aim for 4.5 or more.');
  });
  test('large text needs 3 to 1 (24 px, or 19 px and bold)', () => {
    const grey = { r: 130, g: 130, b: 130, a: 1 };
    assert.equal(contrastLineOf({ colour: grey, fill: white, fillImage: false, fontPx: 24, weight: 400 })?.tone, 'good');
    assert.equal(contrastLineOf({ colour: grey, fill: white, fillImage: false, fontPx: 19, weight: 700 })?.tone, 'good');
    assert.equal(contrastLineOf({ colour: grey, fill: white, fillImage: false, fontPx: 19, weight: 400 })?.tone, 'poor');
    const faint = { r: 200, g: 200, b: 200, a: 1 };
    assert.equal(contrastLineOf({ colour: faint, fill: white, fillImage: false, fontPx: 30, weight: 400 })?.text, 'Poor contrast (1.6 to 1). Aim for 3 or more.');
  });
  test('4.49 is never shown as 4.5 (floored), and is poor', () => {
    // #777 on white is 4.48 to 1.
    const line = contrastLineOf({ colour: { r: 119, g: 119, b: 119, a: 1 }, fill: white, fillImage: false, fontPx: 16, weight: 400 });
    assert.equal(line?.text, 'Poor contrast (4.4 to 1). Aim for 4.5 or more.');
  });
  test('a fill that is not opaque, a background image or a colour it can’t read: says so, no verdict', () => {
    assert.equal(contrastLineOf({ colour: black, fill: { r: 0, g: 0, b: 0, a: 0 }, fillImage: false, fontPx: 16, weight: 400 })?.tone, 'unknown');
    assert.equal(contrastLineOf({ colour: black, fill: null, fillImage: false, fontPx: 16, weight: 400 })?.tone, 'unknown');
    assert.equal(contrastLineOf({ colour: black, fill: white, fillImage: true, fontPx: 16, weight: 400 })?.tone, 'unknown');
    assert.equal(contrastLineOf({ colour: null, fill: white, fillImage: false, fontPx: 16, weight: 400 }), null);
  });
  test('see-through text is laid over the fill first', () => {
    const half = { r: 0, g: 0, b: 0, a: 0.5 };
    const line = contrastLineOf({ colour: half, fill: white, fillImage: false, fontPx: 16, weight: 400 });
    assert.equal(line?.text, 'Poor contrast (3.9 to 1). Aim for 4.5 or more.');
  });
});

describe('tokens', () => {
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
  test('an inline part takes its size from its text', () => {
    assert.ok(RESIZE_INLINE_TEXT.includes('inline-block'));
  });
});
