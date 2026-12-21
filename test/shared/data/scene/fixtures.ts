// Fixtures for the data scene tests. The two host themes are the visual harness's OpenChamber light and dark tokens
// (test/ui/visual/host.html `THEMES`), so the palette is proved on the same colours the screenshots use. The hostile
// themes are made up to push each palette rule.

import type { PaletteHostTokens } from '../../../../src/shared/data/scene/palette.ts';
import type { ChartInput, DonutInput, NumberInput, TableInput } from '../../../../src/shared/data/scene/types.ts';

export const HOST_THEMES: Readonly<Record<'light' | 'dark', PaletteHostTokens>> = {
  dark: {
    background: '#120f0e',
    elevated: '#1b1918',
    foreground: '#dbd7cc',
    muted: '#949187',
    border: '#242323bf',
    primary: '#da7c47',
    successText: '#8fc366',
    errorText: '#ee7a6a',
    success: '#76ad4f',
    warning: '#c67f13',
    error: '#da5b4a',
    info: '#479fe6',
  },
  light: {
    background: '#fdfcfa',
    elevated: '#f3f2f0',
    foreground: '#44443d',
    muted: '#696960',
    border: '#e5e1debf',
    primary: '#b35017',
    successText: '#517734',
    errorText: '#b7493f',
    success: '#517734',
    warning: '#886914',
    error: '#b7493f',
    info: '#2c6ebd',
  },
};

/** Themes that push the rules: washed-out status colours, a mid-grey ground, near-identical hues, unreadable tokens. */
export const HOSTILE_THEMES: Readonly<Record<string, { scheme: 'light' | 'dark'; host: PaletteHostTokens }>> = {
  pastelLight: { scheme: 'light', host: { background: '#ffffff', elevated: '#fafafa', foreground: '#999999', muted: '#cccccc', primary: '#ffe0e0', info: '#e0f0ff', success: '#e0ffe0', warning: '#fff8d0', error: '#ffd0d0' } },
  darkMuddy: { scheme: 'dark', host: { background: '#000000', elevated: '#111111', foreground: '#333333', muted: '#222222', primary: '#202040', info: '#102030', success: '#103010', warning: '#302010', error: '#301010' } },
  midGrey: { scheme: 'light', host: { background: '#777777', elevated: '#7a7a7a', foreground: '#808080', muted: '#7f7f7f', primary: '#787878', info: '#7b7b7b' } },
  sameHue: { scheme: 'light', host: { background: '#ffffff', foreground: '#111111', muted: '#555555', primary: '#1f5bbd', info: '#1f5cbe', success: '#1f5dbf', warning: '#2060c0', error: '#1e5aba' } },
  garbage: { scheme: 'dark', host: { background: 'not a colour', elevated: 'url(x)', foreground: 'red; } body {', muted: 'var(--x)', primary: 'oklch(0.7 0.1 30)' } },
};

export const LONG = 'Revenue by region and channel for the whole of the last financial year, including returns';

export const barInput = (over: Partial<ChartInput> = {}): ChartInput => ({
  kind: 'chart',
  part: 'revenue',
  title: 'Revenue by month',
  summary: 'Revenue rose in spring.',
  chart: 'bar',
  x: { label: 'Month', format: { type: 'text' }, values: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'] },
  series: [{ name: 'Revenue', values: [120, 340, 560, null, 410, -80] }],
  y: { label: 'Revenue', format: { type: 'money', currency: 'EUR' } },
  ...over,
});

export const lineInput = (over: Partial<ChartInput> = {}): ChartInput => ({
  kind: 'chart',
  part: 'orders',
  title: 'Orders by day',
  chart: 'line',
  // 2026-01-01 is day 20454.
  x: { format: { type: 'date' }, values: Array.from({ length: 60 }, (_, i) => 20454 + i) },
  series: [
    { name: 'EU', values: Array.from({ length: 60 }, (_, i) => 100 + Math.round(30 * Math.sin(i / 5))) },
    { name: 'US', values: Array.from({ length: 60 }, (_, i) => (i === 10 ? null : 80 + i)) },
  ],
  y: { format: { type: 'number' } },
  ...over,
});

export const numberInput = (over: Partial<NumberInput> = {}): NumberInput => ({
  kind: 'number',
  part: 'total',
  title: 'Revenue',
  value: 1234567.891,
  format: { type: 'money', currency: 'EUR' },
  compare: { value: 1100000, label: 'last month', goodWhen: 'up' },
  target: { value: 1500000, label: 'Target' },
  sparkline: { values: [1, 3, 2, 5, null, 6, 8] },
  ...over,
});

export const donutInput = (over: Partial<DonutInput> = {}): DonutInput => ({
  kind: 'donut',
  part: 'share',
  title: 'Paid share by plan',
  slices: [
    { label: 'Team', value: 40 },
    { label: 'Pro', value: 35 },
    { label: 'Free', value: 0 },
    { label: 'Old', value: -5 },
    { label: 'Business', value: 25 },
  ],
  format: { type: 'number' },
  ...over,
});

export const tableInput = (over: Partial<TableInput> = {}): TableInput => ({
  kind: 'table',
  part: 'customers',
  title: 'Top customers',
  columns: [
    { name: 'name', label: 'Customer', format: { type: 'text' } },
    { name: 'revenue', label: 'Revenue', format: { type: 'money', currency: 'USD' }, scale: 'up-good' },
    { name: 'share', label: 'Share', format: { type: 'percent' } },
    { name: 'since', label: 'Since', format: { type: 'date' } },
  ],
  rows: [
    { id: 'r1', cells: ['Acme', 1200.5, 0.42, 20454] },
    { id: 'r2', cells: [LONG, 800, 0.28, 19000] },
    { id: 'r3', cells: ['Globex', null, null, null] },
  ],
  total: 1204,
  ...over,
});
