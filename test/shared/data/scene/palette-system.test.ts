// A page's design system copy as the palette's input (documentation/specs/phase-4-data-technical.md AD-D16 rule 1,
// WP-D6): `systemTokensOfCss` reads `system/tokens.css` into palette tokens with a light and a dark value, and
// `chartPalette` draws the series from them per scheme, each passing 3:1 on the host's grounds, falling back to the
// host theme (rule 2) when the file holds no chart colours.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { contrastRatio, parseCssColor } from '../../../../src/shared/color.ts';
import { chartPalette, SERIES_MIN_CONTRAST, systemTokensOfCss, SYSTEM_CSS_READ_MAX } from '../../../../src/shared/data/scene/palette.ts';
import { HOST_THEMES } from './fixtures.ts';

const CSS = `
:root {
  --chart-1: #1d4ed8;
  --chart-2: #b45309;
  --chart-3: #047857;
  --chart-4: #be123c;
  --chart-5: #6d28d9;
  --success: #15803d;
  --error: #b91c1c;
  --brand: #0f172a;
}
@media (prefers-color-scheme: dark) {
  :root {
    --chart-1: #93c5fd;
    --chart-2: #fcd34d;
    --chart-3: #6ee7b7;
    --chart-4: #fda4af;
    --chart-5: #c4b5fd;
  }
}
`;

const ratio = (a: string, b: string): number => {
  const fg = parseCssColor(a);
  const bg = parseCssColor(b);
  assert.ok(fg !== null && bg !== null);
  return contrastRatio(fg, [bg]);
};

describe('systemTokensOfCss', () => {
  test('reads each custom property with its light and its dark value', () => {
    const tokens = systemTokensOfCss(CSS);
    const one = tokens.find((t) => t.name === '--chart-1');
    assert.deepEqual(one, { name: '--chart-1', light: '#1d4ed8', dark: '#93c5fd' });
    assert.deepEqual(tokens.find((t) => t.name === '--brand'), { name: '--brand', light: '#0f172a', dark: null });
  });

  test('no file, an empty one and text that is not css give no tokens', () => {
    assert.deepEqual(systemTokensOfCss(null), []);
    assert.deepEqual(systemTokensOfCss(undefined), []);
    assert.deepEqual(systemTokensOfCss(''), []);
    assert.deepEqual(systemTokensOfCss('not css at all {{{'), []);
  });

  test('a huge file is read only as far as the cap, and never throws', () => {
    const big = `:root { --chart-1: #123456; }\n${'/* pad */\n'.repeat(Math.ceil(SYSTEM_CSS_READ_MAX / 10) + 10)}:root { --chart-9: #654321; }`;
    const tokens = systemTokensOfCss(big);
    assert.ok(tokens.some((t) => t.name === '--chart-1'));
    assert.ok(!tokens.some((t) => t.name === '--chart-9'), 'past the cap is not read');
  });
});

describe('the palette from a system copy, per scheme', () => {
  test('light uses the light values and dark the dark ones, each readable on its own host grounds', () => {
    const system = systemTokensOfCss(CSS);
    const light = chartPalette({ system, host: HOST_THEMES.light, scheme: 'light' });
    const dark = chartPalette({ system, host: HOST_THEMES.dark, scheme: 'dark' });
    assert.equal(light.source, 'system');
    assert.equal(dark.source, 'system');
    assert.notDeepEqual(light.series.slice(0, 5), dark.series.slice(0, 5), 'the two schemes draw different colours');
    for (const [name, palette, host] of [['light', light, HOST_THEMES.light], ['dark', dark, HOST_THEMES.dark]] as const) {
      for (const ground of [host.background, palette.surface]) {
        palette.series.forEach((c, i) => assert.ok(ratio(c, ground) >= SERIES_MIN_CONTRAST, `${name}: series ${i + 1} ${c} on ${ground}`));
      }
    }
    // The system's own chart colour 1 is kept when it already reads (dark: a pale blue on a dark ground).
    assert.equal(dark.series[0], '#93c5fd');
  });

  test('up and down start from the system’s success and error tokens, moved only as far as 4.5:1 needs', () => {
    const system = systemTokensOfCss(CSS);
    const light = chartPalette({ system, host: HOST_THEMES.light, scheme: 'light' });
    const hostOnly = chartPalette({ host: HOST_THEMES.light, scheme: 'light' });
    assert.notEqual(light.up, hostOnly.up, 'up is the system’s green, not the host’s');
    assert.notEqual(light.down, hostOnly.down, 'down is the system’s red, not the host’s');
    for (const colour of [light.up, light.down]) assert.ok(ratio(colour, light.surface) >= 4.5);
    // The system’s green is #15803d: the result stays that green (its channels barely move).
    const up = parseCssColor(light.up);
    const sys = parseCssColor('#15803d');
    assert.ok(up !== null && sys !== null && Math.abs(up.g - sys.g) <= 8 && Math.abs(up.r - sys.r) <= 8);
  });

  test('a system with no chart colours leaves the host theme to draw them (rule 2)', () => {
    const system = systemTokensOfCss(':root { --brand: #0f172a; --radius: 8px; }');
    const p = chartPalette({ system, host: HOST_THEMES.dark, scheme: 'dark' });
    assert.notEqual(p.source, 'system');
  });
});
