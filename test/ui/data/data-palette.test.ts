// The data page's chart colours (WP-D8 UI): the page answers `systemTokensCss` when its folder holds a copy of a design
// system's tokens, and the palette follows it; without one the host theme and the colour-blind-safe fallback stay as
// they were. A page change or a theme switch gives the next palette without a query.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { chartPalette } from '../../../src/shared/data/scene/palette.ts';
import { dataPaletteOf } from '../../../src/ui/model/data-view-model.ts';
import { HOST_THEMES } from '../../shared/data/scene/fixtures.ts';

const TOKENS = `:root { --chart-1: #0b6e4f; --chart-2: #8f2d56; --chart-3: #1d4e89; --chart-4: #b5651d; --chart-5: #5b5f97; --chart-6: #2a9d8f; --chart-7: #6a4c93; --chart-8: #7a7a00; }
@media (prefers-color-scheme: dark) { :root { --chart-1: #60d3a8; --chart-2: #e68db0; --chart-3: #7fb2ee; --chart-4: #f0a868; --chart-5: #a5a9e8; --chart-6: #6fd6c9; --chart-7: #b79ce0; --chart-8: #d4d46a; } }`;

describe('the data page palette', () => {
  test('a page with a system copy uses its series, in light and dark', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const palette = dataPaletteOf({ hostTokens: HOST_THEMES[scheme], dark: scheme === 'dark', systemTokensCss: TOKENS });
      assert.equal(palette.source, 'system', scheme);
      assert.equal(palette.scheme, scheme);
      assert.equal(palette.series.length, 8);
    }
    const light = dataPaletteOf({ hostTokens: HOST_THEMES.light, dark: false, systemTokensCss: TOKENS });
    const dark = dataPaletteOf({ hostTokens: HOST_THEMES.dark, dark: true, systemTokensCss: TOKENS });
    assert.notDeepEqual(light.series, dark.series);
  });

  test('a page without one (no field, null, empty or text with no tokens) is the host theme, as before', () => {
    const before = chartPalette({ system: null, host: HOST_THEMES.dark, scheme: 'dark' });
    for (const systemTokensCss of [undefined, null, '', 'body { color: red }', ':root { --brand: #123456; }']) {
      const palette = dataPaletteOf({ hostTokens: HOST_THEMES.dark, dark: true, systemTokensCss });
      assert.notEqual(palette.source, 'system', String(systemTokensCss));
      assert.deepEqual(palette, before, String(systemTokensCss));
    }
  });

  test('no host tokens and no system: the built-in set, never a throw', () => {
    const palette = dataPaletteOf({ hostTokens: undefined, dark: false, systemTokensCss: undefined });
    assert.equal(palette.source, 'fallback');
    assert.equal(palette.series.length, 8);
  });

  test('a page change from a copy to none, and back, gives each palette without help from the last', () => {
    const base = { hostTokens: HOST_THEMES.light, dark: false } as const;
    const withSystem = dataPaletteOf({ ...base, systemTokensCss: TOKENS });
    const without = dataPaletteOf({ ...base, systemTokensCss: undefined });
    const again = dataPaletteOf({ ...base, systemTokensCss: TOKENS });
    assert.equal(withSystem.source, 'system');
    assert.notEqual(without.source, 'system');
    assert.deepEqual(again, withSystem);
  });

  test('a theme switch repaints from the same tokens: only the scheme changes the answer', () => {
    const a = dataPaletteOf({ hostTokens: HOST_THEMES.light, dark: false, systemTokensCss: TOKENS });
    const b = dataPaletteOf({ hostTokens: HOST_THEMES.dark, dark: true, systemTokensCss: TOKENS });
    assert.equal(a.scheme, 'light');
    assert.equal(b.scheme, 'dark');
    assert.equal(a.source, b.source);
  });

  test('a non-string field from a bad answer is treated as no copy', () => {
    for (const systemTokensCss of [42, {}, [], true] as unknown[]) {
      const palette = dataPaletteOf({ hostTokens: HOST_THEMES.light, dark: false, systemTokensCss: systemTokensCss as string });
      assert.notEqual(palette.source, 'system');
    }
  });
});
