// The chrome colours and sizes the check's data document is drawn with (documentation/specs/phase-4-data-technical.md
// AD-D24 item 3, §17 chrome-tokens row): a closed list of names, every colour parsed and written back in one form,
// sizes as px numbers in a range, at most 2 KiB in all, and a stand-in set per scheme when the user's theme was never
// reported. The stand-ins are OpenChamber's default themes, the same values the visual harness's host sends.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import {
  CHROME_COLOUR_TOKENS,
  CHROME_SYNTAX_TOKENS,
  CHROME_TOKEN_NAMES,
  CHROME_TOKENS_BYTES_MAX,
  chromeTokensFromHost,
  DATA_CHECK_STAND_IN_TOKENS,
  paletteHostOf,
  parseChromeTokens,
  resolveChromeTokens,
} from '../../../src/shared/data/chrome-tokens.ts';
import { chartPalette } from '../../../src/shared/data/scene/palette.ts';

const HEX = /^#[0-9a-f]{6}([0-9a-f]{2})?$/;

describe('parseChromeTokens', () => {
  test('keeps only the closed list of names; anything else is dropped', () => {
    const parsed = parseChromeTokens({ background: '#101010', foreground: '#eeeeee', evil: '#ff0000', __proto__: { muted: '#000' }, 'font-family': 'Comic Sans' });
    assert.deepEqual(Object.keys(parsed).sort(), ['background', 'foreground']);
    for (const name of Object.keys(parsed)) assert.ok((CHROME_TOKEN_NAMES as readonly string[]).includes(name));
  });

  test('a value that is not a colour is refused, however it tries to break out of CSS', () => {
    const hostile = ['red; } body { background: url(x)', 'url(javascript:alert(1))', '#fff;}', 'expression(alert(1))', 'var(--x)', '</style><script>', 'red', 'currentcolor', '', '#ggg', 'rgb(1,2)', 42, null, {}, ['#fff']];
    for (const value of hostile) {
      const parsed = parseChromeTokens({ background: value });
      assert.equal(parsed.background, undefined, `refused: ${JSON.stringify(value)}`);
    }
  });

  test('a colour is written back as #rrggbb or #rrggbbaa, whatever form it came in', () => {
    const parsed = parseChromeTokens({ background: 'rgb(18, 15, 14)', border: '#242323BF', hover: 'rgba(255, 255, 255, 0.06)', primary: '#abc', muted: 'color(srgb 0.5 0.5 0.5)' });
    assert.equal(parsed.background, '#120f0e');
    assert.equal(parsed.border, '#242323bf');
    assert.equal(parsed.hover, '#ffffff0f');
    assert.equal(parsed.primary, '#aabbcc');
    assert.equal(parsed.muted, '#808080');
    for (const value of Object.values(parsed)) if (typeof value === 'string') assert.match(value, HEX);
  });

  test('sizes are px numbers in range only', () => {
    assert.deepEqual(parseChromeTokens({ fontSize: 14, radius: 7.875 }), { fontSize: 14, radius: 7.875 });
    for (const bad of ['14px', '1rem', -1, 0, 7, 33, Number.NaN, Number.POSITIVE_INFINITY, '14']) assert.equal(parseChromeTokens({ fontSize: bad }).fontSize, undefined, `font size ${String(bad)}`);
    for (const bad of ['9px', -0.5, 33, Number.NaN]) assert.equal(parseChromeTokens({ radius: bad }).radius, undefined, `radius ${String(bad)}`);
    assert.equal(parseChromeTokens({ radius: 0 }).radius, 0);
  });

  test('a long value, and a set over 2 KiB, are refused', () => {
    assert.equal(parseChromeTokens({ background: `rgb(1, 2, 3${' '.repeat(80)})` }).background, undefined);
    const big: Record<string, string> = { background: '#000000' };
    for (let i = 0; i < 200; i += 1) big[`junk${i}`] = '#ffffff';
    assert.ok(JSON.stringify(big).length > CHROME_TOKENS_BYTES_MAX);
    assert.deepEqual(parseChromeTokens(big), {});
    assert.deepEqual(parseChromeTokens('#000'), {});
    assert.deepEqual(parseChromeTokens(null), {});
    assert.deepEqual(parseChromeTokens([]), {});
  });
});

describe('chromeTokensFromHost', () => {
  test('takes the SDK host tokens as the guest gets them: rem sizes in px against the root size', () => {
    const tokens = chromeTokensFromHost({ background: '#120f0e', foreground: '#dbd7cc', radius: '0.5625rem', fontSize: '0.875rem', font: 'Inter', mono: 'x' });
    assert.equal(tokens.fontSize, 14);
    assert.equal(tokens.radius, 7.875);
    assert.equal(tokens.background, '#120f0e');
    assert.equal(Object.hasOwn(tokens, 'font'), false);
    assert.equal(chromeTokensFromHost({ radius: '9px' }).radius, 9);
    assert.equal(chromeTokensFromHost({}).fontSize, 14, 'the SDK default root size is 0.875rem');
    assert.deepEqual(chromeTokensFromHost(null), {});
  });
});

describe('the stand-in sets', () => {
  test('both schemes have every colour and size, each a parsed value', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const set = DATA_CHECK_STAND_IN_TOKENS[scheme];
      for (const name of CHROME_COLOUR_TOKENS) assert.match(set[name], HEX, `${scheme} ${name}`);
      assert.deepEqual(parseChromeTokens(set), set, `${scheme} survives its own parse`);
      assert.equal(set.fontSize, 14);
    }
  });

  test('they are OpenChamber’s default themes, the values the visual harness host sends', () => {
    const host = readFileSync(new URL('../../ui/visual/host.html', import.meta.url), 'utf8');
    for (const scheme of ['light', 'dark'] as const) {
      const line = new RegExp(`^\\s*${scheme}: (\\{[^\\n]*\\}),?$`, 'm').exec(host)?.[1];
      assert.ok(line, `host.html THEMES.${scheme}`);
      const theme = JSON.parse(line.replace(/(\w+):/g, '"$1":').replace(/'/g, '"')) as Record<string, string>;
      const set = DATA_CHECK_STAND_IN_TOKENS[scheme];
      for (const name of CHROME_COLOUR_TOKENS) assert.equal(set[name], theme[name]?.toLowerCase(), `${scheme} ${name}`);
    }
  });

  test('resolveChromeTokens: no saved theme, or one without its grounds, is the stand-in; a saved one fills its gaps from it', () => {
    const none = resolveChromeTokens('dark', undefined);
    assert.equal(none.standIn, true);
    assert.deepEqual(none.tokens, DATA_CHECK_STAND_IN_TOKENS.dark);
    assert.equal(resolveChromeTokens('light', { foreground: '#000000' }).standIn, true);
    const saved = resolveChromeTokens('light', { background: '#ffffff', foreground: '#111111', primary: 'nonsense' });
    assert.equal(saved.standIn, false);
    assert.equal(saved.tokens.background, '#ffffff');
    assert.equal(saved.tokens.foreground, '#111111');
    assert.equal(saved.tokens.primary, DATA_CHECK_STAND_IN_TOKENS.light.primary);
  });
});

describe('paletteHostOf', () => {
  test('the chart palette from chrome tokens equals the one the window works out from the same host theme', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const set = DATA_CHECK_STAND_IN_TOKENS[scheme];
      const fromChrome = chartPalette({ system: null, host: paletteHostOf(set), scheme });
      const fromHost = chartPalette({ system: null, host: { ...set }, scheme });
      assert.deepEqual(fromChrome, fromHost);
    }
  });

  test('syntax colours reach the palette when the theme has them', () => {
    const set = { ...DATA_CHECK_STAND_IN_TOKENS.dark, syntaxKeyword: '#c792ea', syntaxString: '#c3e88d' };
    const host = paletteHostOf(set);
    assert.equal(host.syntaxKeyword, '#c792ea');
    assert.equal(host.syntaxString, '#c3e88d');
    assert.ok(CHROME_SYNTAX_TOKENS.includes('syntaxKeyword'));
  });
});
