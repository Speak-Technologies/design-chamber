// The chart palette (documentation/specs/phase-4-data-technical.md AD-D16, §17 palette row): series derived from the
// host theme pass 3:1 against both the page background and the card surface, in light and dark, on the visual
// harness's OpenChamber themes and on hostile ones; kept colours are 0.1 apart in OKLab (any seven series too); fewer than 4 host colours
// falls back to the Okabe-Ito set; a system's chart tokens win; text, muted, up and down reach 4.5:1; the window's
// CSS variables are fixed names.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { contrastRatio, parseCssColor, type Rgba } from '../../../../src/shared/color.ts';
import {
  chartPalette,
  HOST_SERIES_MIN,
  OKABE_ITO,
  oklabDistance,
  paletteCssVars,
  SERIES_MIN_CONTRAST,
  SERIES_MIN_DISTANCE,
  slotVar,
  TEXT_MIN_CONTRAST,
  type ChartPalette,
  type PaletteHostTokens,
} from '../../../../src/shared/data/scene/palette.ts';
import { HOST_THEMES, HOSTILE_THEMES } from './fixtures.ts';

const rgb = (hex: string): Rgba => {
  const c = parseCssColor(hex);
  assert.ok(c !== null, `not a colour: ${hex}`);
  return c;
};
const ratio = (fg: string, bg: string): number => contrastRatio(rgb(fg), [rgb(bg)]);
const hueOf = (c: string): number => {
  const { r, g, b } = rgb(c);
  return Math.round((Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180) / Math.PI);
};
/** The grounds a chart sits on: the page background and the card surface, made opaque. */
const groundsOf = (host: PaletteHostTokens, p: ChartPalette): string[] => {
  const bg = parseCssColor(host.background);
  return bg !== null && bg.a === 1 ? [host.background, p.surface] : [p.surface];
};

const assertReadable = (name: string, host: PaletteHostTokens, p: ChartPalette): void => {
  assert.equal(p.series.length, 8, `${name}: eight series`);
  for (const ground of groundsOf(host, p)) {
    p.series.forEach((c, i) => assert.ok(ratio(c, ground) >= SERIES_MIN_CONTRAST, `${name}: series ${i + 1} ${c} is ${ratio(c, ground).toFixed(2)}:1 on ${ground}`));
    for (const [slot, c] of [['text', p.text], ['muted', p.muted], ['up', p.up], ['down', p.down]] as const) {
      assert.ok(ratio(c, ground) >= TEXT_MIN_CONTRAST, `${name}: ${slot} ${c} is ${ratio(c, ground).toFixed(2)}:1 on ${ground}`);
    }
  }
};

describe('host-derived series (rule 2)', () => {
  test('OpenChamber light: warning sits too close to success (two olive greens) and error to primary, so the built-in set is used, the same hues as dark', () => {
    const host = HOST_THEMES.light;
    const p = chartPalette({ host, scheme: 'light' });
    assert.equal(p.source, 'fallback');
    assertReadable('light', host, p);
    assert.equal(p.surface, host.elevated);
    const dark = chartPalette({ host: HOST_THEMES.dark, scheme: 'dark' });
    for (const i of [0, 1, 2]) assert.ok(Math.abs(hueOf(p.series[i] ?? '') - hueOf(dark.series[i] ?? '')) <= 20, `series ${i + 1} keeps its hue across schemes`);
  });

  test('OpenChamber dark without syntax colours: warning and error sit too close to the orange primary, so the built-in set is used', () => {
    const host = HOST_THEMES.dark;
    const p = chartPalette({ host, scheme: 'dark' });
    assert.equal(p.source, 'fallback');
    assertReadable('dark', host, p);
  });

  test('OpenChamber dark with syntax colours: derived from the host', () => {
    const host: PaletteHostTokens = { ...HOST_THEMES.dark, syntaxKeyword: '#c586c0', syntaxString: '#ce9178', syntaxNumber: '#b5cea8', syntaxFunction: '#dcdcaa', syntaxType: '#4ec9b0' };
    const p = chartPalette({ host, scheme: 'dark' });
    assert.equal(p.source, 'host');
    assert.equal(p.series[0], host.primary);
    assertReadable('dark with syntax', host, p);
  });

  test('kept host colours are at least 0.08 apart in OKLab', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const p = chartPalette({ host: HOST_THEMES[scheme], scheme });
      const kept = p.series.slice(0, HOST_SERIES_MIN);
      for (let i = 0; i < kept.length; i += 1) for (let j = 0; j < i; j += 1) assert.ok(oklabDistance(rgb(kept[i] ?? ''), rgb(kept[j] ?? '')) >= SERIES_MIN_DISTANCE);
    }
  });

  test('any seven series are told apart: every pair at least 0.1 apart in OKLab, light and dark', () => {
    assert.ok(SERIES_MIN_DISTANCE >= 0.1);
    const cases: [string, PaletteHostTokens | null, 'light' | 'dark'][] = [
      ['OpenChamber light', HOST_THEMES.light, 'light'],
      ['OpenChamber dark', HOST_THEMES.dark, 'dark'],
      ['white', { background: '#ffffff', foreground: '#111111', muted: '#555555' }, 'light'],
      ['black', { background: '#000000', foreground: '#eeeeee', muted: '#aaaaaa' }, 'dark'],
      ['no host, light', null, 'light'],
      ['no host, dark', null, 'dark'],
      ['pastel light', HOSTILE_THEMES.pastelLight?.host ?? null, 'light'],
    ];
    for (const [name, host, scheme] of cases) {
      const seven = chartPalette({ host, scheme }).series.slice(0, 7);
      for (let i = 0; i < seven.length; i += 1) {
        for (let j = 0; j < i; j += 1) {
          const d = oklabDistance(rgb(seven[i] ?? ''), rgb(seven[j] ?? ''));
          assert.ok(d >= SERIES_MIN_DISTANCE - 1e-9, `${name}: series ${j + 1} ${seven[j]} and ${i + 1} ${seven[i]} are ${d.toFixed(3)} apart`);
        }
      }
    }
  });

  test('a host colour under 3:1 is skipped, not used', () => {
    const host = { ...HOST_THEMES.light, primary: '#f0e0d0' };
    const p = chartPalette({ host, scheme: 'light' });
    assert.ok(!p.series.includes('#f0e0d0'));
    assertReadable('light without primary', host, p);
  });
});

describe('built-in colour-blind-safe set (rule 3)', () => {
  for (const [name, theme] of Object.entries(HOSTILE_THEMES)) {
    test(`${name}: fewer than ${HOST_SERIES_MIN} usable host colours, still readable`, () => {
      const p = chartPalette({ host: theme.host, scheme: theme.scheme });
      assert.equal(p.source, 'fallback');
      assertReadable(name, theme.host, p);
    });
  }

  test('keeps Okabe-Ito order on white, the yellow last: darkened to 3:1 it turns olive beside the orange', () => {
    const p = chartPalette({ host: { background: '#ffffff', foreground: '#111111', muted: '#555555' }, scheme: 'light' });
    assert.equal(p.source, 'fallback');
    // Orange, sky blue and yellow are too light for white and are darkened; blue passes as it is; vermillion is
    // darkened a little more to sit 0.1 from the orange.
    assert.equal(p.series[3], OKABE_ITO[4]);
    const order = [0, 1, 2, 4, 5, 6, 7, 3];
    p.series.forEach((c, i) => assert.ok(Math.abs(hueOf(c) - hueOf(OKABE_ITO[order[i] ?? 0] ?? '')) <= 20, `slot ${i + 1} keeps the hue of Okabe-Ito ${(order[i] ?? 0) + 1}`));
  });

  test('on black the set keeps its Okabe-Ito order as it is', () => {
    const p = chartPalette({ host: { background: '#000000', foreground: '#eeeeee', muted: '#aaaaaa' }, scheme: 'dark' });
    assert.deepEqual(p.series.slice(0, 7), OKABE_ITO.slice(0, 7));
  });

  test('every grey ground from black to white: the fallback set passes 3:1', () => {
    for (let v = 0; v <= 255; v += 5) {
      const hex = `#${v.toString(16).padStart(2, '0').repeat(3)}`;
      for (const scheme of ['light', 'dark'] as const) {
        const host = { background: hex, foreground: '#808080', muted: '#808080' };
        const p = chartPalette({ host, scheme });
        p.series.forEach((c) => assert.ok(ratio(c, hex) >= SERIES_MIN_CONTRAST, `${c} on ${hex}`));
      }
    }
  });
});

describe('design system series (rule 1)', () => {
  test('a system with chart tokens wins, with its dark values in dark', () => {
    const system = [
      { name: '--chart-2', light: '#2e7d32', dark: '#81c784' },
      { name: '--chart-1', light: '#1565c0', dark: '#90caf9' },
      { name: '--success', light: '#1b5e20', dark: '#a5d6a7' },
      { name: '--color-error', light: '#b71c1c', dark: null },
    ];
    const light = chartPalette({ system, host: HOST_THEMES.light, scheme: 'light' });
    assert.equal(light.source, 'system');
    assert.deepEqual(light.series.slice(0, 2), ['#1565c0', '#2e7d32']);
    assert.equal(light.up, '#1b5e20');
    assert.equal(light.down, '#b71c1c');
    const dark = chartPalette({ system, host: HOST_THEMES.dark, scheme: 'dark' });
    assert.deepEqual(dark.series.slice(0, 2), ['#90caf9', '#81c784']);
    assertReadable('system light', HOST_THEMES.light, light);
    assertReadable('system dark', HOST_THEMES.dark, dark);
  });

  test('a system colour too light for the ground keeps its hue and is moved to 3:1', () => {
    const p = chartPalette({ system: [{ name: '--series-1', light: '#ffeb3b', dark: null }], host: HOST_THEMES.light, scheme: 'light' });
    assert.notEqual(p.series[0], '#ffeb3b');
    assertReadable('pale system', HOST_THEMES.light, p);
  });

  test('every name pattern is read; other names and bad values are ignored', () => {
    for (const name of ['--chart-1', '--series-1', '--data-1', '--color-chart-1']) {
      assert.equal(chartPalette({ system: [{ name, light: '#123456', dark: null }], host: HOST_THEMES.light, scheme: 'light' }).series[0], '#123456');
    }
    for (const system of [[{ name: '--brand', light: '#123456', dark: null }], [{ name: '--chart-1', light: 'url(javascript:x)', dark: null }], [{ name: '--chart-99', light: '#123456', dark: null }]]) {
      assert.notEqual(chartPalette({ system, host: HOST_THEMES.light, scheme: 'light' }).source, 'system');
    }
  });
});

describe('slots in the window', () => {
  test('fixed variable names, values from the palette', () => {
    const p = chartPalette({ host: HOST_THEMES.dark, scheme: 'dark' });
    const vars = paletteCssVars(p);
    assert.equal(vars.length, 15);
    assert.deepEqual(vars[0], ['--dc-series-1', p.series[0]]);
    assert.ok(vars.every(([name, value]) => /^--dc-(series-[1-8]|chart-[a-z]+)$/.test(name) && /^#[0-9a-f]{6}$/.test(value)));
    assert.equal(slotVar('series-3'), 'var(--dc-series-3)');
    assert.equal(slotVar('muted'), 'var(--dc-chart-muted)');
  });

  test('the same tokens always give the same palette', () => {
    assert.deepEqual(chartPalette({ host: HOST_THEMES.light, scheme: 'light' }), chartPalette({ host: { ...HOST_THEMES.light }, scheme: 'light' }));
  });

  test('no host at all: a stand-in, still readable', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const p = chartPalette({ host: null, scheme });
      assert.equal(p.series.length, 8);
      p.series.forEach((c) => assert.ok(ratio(c, p.surface) >= SERIES_MIN_CONTRAST));
    }
  });
});
