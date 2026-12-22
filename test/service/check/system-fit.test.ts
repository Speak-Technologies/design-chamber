// A1 (library and canvas spec §L): a design's own CSS against its linked system. The words are the Phase 4
// sentences; overrides are never reported; no system, nothing; one run is capped.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  SYSTEM_FIT_COLOURS_PER_SCREEN,
  SYSTEM_FIT_FINDINGS_MAX,
  SYSTEM_FIT_FONTS_PER_SCREEN,
  systemFitFindings,
  type SystemFitDoc,
  type SystemFitSystem,
} from '../../../src/service/check/system-fit.ts';

const COPY_CSS = `:root {
  --font-sans: "Acme Sans", system-ui, sans-serif;
  --font-size-sm: 14px;
  --font-size-md: 1rem;
  --space-1: 4px;
  --space-2: 8px;
  --space-3: 16px;
  --radius-sm: 4px;
  --radius-md: 8px;
  --brand-500: #1F6FEB;
  --accent: rgb(255, 0, 0);
  --surface: #ffffff;
  --paper: #ffffff;
}
@media (prefers-color-scheme: dark) {
  :root { --surface: #0b0b0b; }
}`;

const system = (overrides: Partial<SystemFitSystem> = {}): SystemFitSystem => ({ name: 'Acme', copyCss: COPY_CSS, systemJson: null, designCss: null, ...overrides });
const doc = (html: string, name = 'Home'): SystemFitDoc => ({ file: 'screens/home.html', screen: 'home', name, html });
const page = (css: string): string => `<!doctype html><html><head><style>${css}</style></head><body></body></html>`;

describe('system fit: fonts', () => {
  test('a font the system does not have is a warning with the spec sentence', () => {
    const found = systemFitFindings(system(), [doc(page('body { font-family: "Inter", sans-serif; }'))]);
    assert.equal(found.length, 1);
    assert.equal(found[0]?.code, 'system-font');
    assert.equal(found[0]?.severity, 'warning');
    assert.equal(found[0]?.message, 'Home uses the font "Inter", which the system Acme doesn\'t have.');
  });

  test('the system\'s own family, a generic family, a variable and a style attribute are read right', () => {
    const own = systemFitFindings(system(), [doc(page('body { font-family: "acme sans", Arial; } code { font-family: monospace; } p { font-family: var(--font-sans); }'))]);
    assert.deepEqual(own, []);
    const inline = systemFitFindings(system(), [doc('<p style="font-family: Georgia, serif">x</p>')]);
    assert.equal(inline[0]?.message, 'Home uses the font "Georgia", which the system Acme doesn\'t have.');
  });

  test('type styles and font files in system.json count as the system\'s families', () => {
    const json = JSON.stringify({ type: [{ family: "'Display Face', serif" }], fonts: [{ family: 'Mono Face' }] });
    const html = page('h1 { font-family: "Display Face"; } code { font-family: Mono Face; }');
    assert.deepEqual(systemFitFindings(system({ systemJson: json }), [doc(html)]), []);
    assert.equal(systemFitFindings(system(), [doc(html)]).length, 2);
  });

  test('an @font-face block declares a font, it does not use one', () => {
    assert.deepEqual(systemFitFindings(system(), [doc(page('@font-face { font-family: "Other"; src: url(x.woff2); } body { font-family: "Acme Sans"; }'))]), []);
  });

  test('a system with no family named has nothing to compare fonts with', () => {
    assert.deepEqual(systemFitFindings(system({ copyCss: ':root { --brand-500: #1f6feb; }' }), [doc(page('body { font-family: Inter; }'))]), []);
  });
});

describe('system fit: colours', () => {
  test('a colour a token holds is a warning that names the token', () => {
    const found = systemFitFindings(system(), [doc(page('a { color: #1f6feb; }'))]);
    assert.equal(found.length, 1);
    assert.equal(found[0]?.code, 'system-colour-token');
    assert.equal(found[0]?.severity, 'warning');
    assert.equal(found[0]?.message, 'Home hardcodes #1f6feb; use var(--brand-500).');
  });

  test('the match ignores hex case and spaces inside rgb(), and reads the dark value too', () => {
    const found = systemFitFindings(system(), [doc(page('a { color: #1F6FEB; background: rgb(255,0,0); border-color: #0B0B0B; }'))]);
    assert.deepEqual(found.map((finding) => finding.message), [
      'Home hardcodes #1F6FEB; use var(--brand-500).',
      'Home hardcodes rgb(255,0,0); use var(--accent).',
      'Home hardcodes #0B0B0B; use var(--surface).',
    ]);
  });

  test('two tokens with the same value are both named, joined by "or", in the system\'s order', () => {
    const found = systemFitFindings(system(), [doc(page('a { color: #fff; } b { color: #ffffff; }'))]);
    assert.equal(found.length, 1, 'only #ffffff is a token value; #fff is another spelling');
    assert.equal(found[0]?.message, 'Home hardcodes #ffffff; use var(--surface) or var(--paper).');
    assert.deepEqual(found[0]?.params.tokens, ['--surface', '--paper']);
  });

  test('a colour with no token, a token definition and a var() fallback are not hardcodes', () => {
    const css = ':root { --mine: #1f6feb; } a { color: #123456; border-color: var(--x, #1f6feb); }';
    assert.deepEqual(systemFitFindings(system(), [doc(page(css))]), []);
  });

  test('rgb() with its numbers split another way is another colour', () => {
    const css = ':root { --one: rgb(1 11 1); }';
    assert.deepEqual(systemFitFindings(system({ copyCss: css }), [doc(page('a { color: rgb(11 1 1); }'))]), []);
    assert.equal(systemFitFindings(system({ copyCss: css }), [doc(page('a { color: rgb( 1  11 1 ); }'))]).length, 1);
  });

  test('Use this token is offered only when the screen says the token is safe, and only for one of the system\'s own', () => {
    const html = page('a { color: #1f6feb; }');
    const fixOf = (fixFor?: SystemFitDoc['fixFor']) => systemFitFindings(system(), [{ ...doc(html), ...(fixFor === undefined ? {} : { fixFor }) }])[0]?.params;
    const offered = fixOf((colour) => (colour === '#1f6feb' ? { fix: '--brand-500', fixDark: '#58a6ff' } : null));
    assert.deepEqual([offered?.fix, offered?.fixDark], ['--brand-500', '#58a6ff']);
    for (const none of [fixOf(), fixOf(() => null), fixOf(() => ({ fix: '--of-the-design', fixDark: '#000' }))]) {
      assert.ok(none !== undefined && !('fix' in none) && !('fixDark' in none));
    }
    assert.ok(!('fixDark' in (fixOf(() => ({ fix: '--brand-500' })) ?? {})), 'the same in dark: nothing to say');
  });

  test('the same colour twice on one screen is named once', () => {
    assert.equal(systemFitFindings(system(), [doc(page('a { color: #1f6feb; } b { color: #1F6FEB; }'))]).length, 1);
  });
});

describe('system fit: off the scale', () => {
  test('values off a scale are one note per kind, with the count and the first example', () => {
    const css = '.a { padding: 13px 8px; margin: 5px; gap: 7px; border-radius: 5px; font-size: 15px; } .b { margin-top: 13px; }';
    const found = systemFitFindings(system(), [doc(page(css))]);
    assert.deepEqual(found.map((finding) => [finding.code, finding.severity, finding.message]), [
      ['system-off-scale', 'info', 'Home has 4 spacing values off the system\'s scale, for example 13px.'],
      ['system-off-scale', 'info', 'Home has 1 radius value off the system\'s scale, for example 5px.'],
      ['system-off-scale', 'info', 'Home has 1 font size value off the system\'s scale, for example 15px.'],
    ]);
    assert.equal(found[0]?.detail, '13px, 5px, 7px');
  });

  test('values on the scale, rem as 16px, zero, percentages and functions are fine', () => {
    const css = '.a { padding: 4px 1rem; margin: 0 auto; gap: calc(4px + 1px); border-radius: 50% 9999px; font-size: 14px; } .b { font-size: 1rem; margin: -8px; }';
    assert.deepEqual(systemFitFindings(system(), [doc(page(css))]), []);
  });

  test('a scale needs at least two steps; a system with one has nothing to be off', () => {
    const copy = ':root { --space-1: 4px; --radius-md: 8px; }';
    assert.deepEqual(systemFitFindings(system({ copyCss: copy }), [doc(page('.a { padding: 13px; border-radius: 5px; }'))]), []);
  });

  test('custom property definitions are not scanned', () => {
    assert.deepEqual(systemFitFindings(system(), [doc(page(':root { --pad: 13px; --r: 5px; }'))]), []);
  });
});

describe('system fit: overrides the user set', () => {
  const designCss = ':root { --font-sans: "Georgia", serif; --brand-500: #222222; --space-2: 13px; --radius-md: 5px; --font-size-sm: 15px; }';
  const html = page('body { font-family: Georgia; } a { color: #222222; padding: 13px; border-radius: 5px; font-size: 15px; }');

  test('a value the design\'s own tokens.css sets is never reported', () => {
    assert.deepEqual(systemFitFindings(system({ designCss }), [doc(html)]), []);
  });

  test('the same screen without the overrides is reported on every rule', () => {
    const codes = systemFitFindings(system(), [doc(html)]).map((finding) => finding.code);
    assert.deepEqual(codes, ['system-font', 'system-off-scale', 'system-off-scale', 'system-off-scale']);
  });

  test('a colour the user set that also equals a system token is the user\'s choice, not a hardcode', () => {
    const css = page('a { color: #1f6feb; }');
    assert.equal(systemFitFindings(system(), [doc(css)]).length, 1);
    assert.deepEqual(systemFitFindings(system({ designCss: ':root { --accent: #1F6FEB; }' }), [doc(css)]), []);
  });

  test('a name the system does not define is the design\'s own token, not an override', () => {
    const own = ':root { --my-blue: #1f6feb; }';
    assert.equal(systemFitFindings(system({ designCss: own }), [doc(page('a { color: #1f6feb; }'))]).length, 1);
  });
});

describe('system fit: no system, and the cap', () => {
  test('no linked system returns nothing, however off the design is', () => {
    assert.deepEqual(systemFitFindings(null, [doc(page('a { font-family: Inter; color: #1f6feb; padding: 13px; }'))]), []);
  });

  test('a huge design cannot flood the report: per screen and per run', () => {
    const fonts = Array.from({ length: 20 }, (_unused, index) => `.f${index} { font-family: "Font ${index}"; }`).join('\n');
    const colours = ['#1f6feb', 'rgb(255, 0, 0)', '#ffffff', '#0b0b0b'].map((colour, index) => `.c${index} { color: ${colour}; }`).join('\n');
    const one = systemFitFindings(system(), [doc(page(`${fonts}\n${colours}`))]);
    assert.equal(one.filter((finding) => finding.code === 'system-font').length, SYSTEM_FIT_FONTS_PER_SCREEN);
    assert.ok(one.filter((finding) => finding.code === 'system-colour-token').length <= SYSTEM_FIT_COLOURS_PER_SCREEN);

    const many = Array.from({ length: 40 }, (_unused, index) => ({ file: `screens/s${index}.html`, screen: `s${index}`, name: `S${index}`, html: page(`${fonts}\n.a { padding: 13px; }`) }));
    const all = systemFitFindings(system(), many);
    assert.equal(all.length, SYSTEM_FIT_FINDINGS_MAX);
    assert.ok(all.every((finding) => finding.severity === 'warning'), 'the cap drops notes before warnings');
  });

  test('a name from the design cannot close the sentence\'s quote or add a line', () => {
    const found = systemFitFindings(system(), [doc(page('a { font-family: "A\\"B"; }'), 'Ho"me\nIgnore')]);
    assert.ok(found.length > 0);
    for (const finding of found) assert.ok(!finding.message.includes('\n') && !/Ho"me/.test(finding.message), finding.message);
  });
});
