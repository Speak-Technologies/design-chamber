// Heat maps on a table's row or column (documentation/specs/phase-4-whiteboard.md "Tables": numbers get a colour from
// low to high on a chosen scale; cells that are not numbers are left white and named). Pure.
//
// Scales (`heat.scale` in board.json): `green-red` (low green, high red), `red-green` (the other way), or one colour
// (`#rrggbb`, or a palette name the caller resolves) from a light tint to the full colour. An unknown scale reads as
// `green-red`, so an agent's typo still draws. The colours are `#rrggbb`, and the text colour on each is the caller's
// (`textOnHeat` answers dark or light by contrast).

import type { BoardCell, TableItem } from '../schema.ts';
import { runsToPlain } from '../rich-text.ts';
import { parseNumber } from './tsv.ts';

export type HeatResult = {
  /** One colour per cell of the line, null for a cell that is not a number. */
  colors: (string | null)[];
  min: number | null;
  max: number | null;
  /** Cells that are not numbers (blank cells are not counted). */
  notNumbers: number;
};

type Rgb = [number, number, number];

const hexOf = ([r, g, b]: Rgb): string => `#${[r, g, b].map((n) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0')).join('')}`;
const rgbOf = (hex: string): Rgb | null => {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  return match === null ? null : [parseInt(match[1] ?? '0', 16), parseInt(match[2] ?? '0', 16), parseInt(match[3] ?? '0', 16)];
};
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** The three stops spreadsheets use for a green-yellow-red scale. */
const GREEN: Rgb = [0x63, 0xbe, 0x7b];
const YELLOW: Rgb = [0xff, 0xeb, 0x84];
const RED: Rgb = [0xf8, 0x69, 0x6b];
const WHITE: Rgb = [0xff, 0xff, 0xff];
/** A one-colour scale starts at this much of the colour over white. */
const TINT_START = 0.12;

/** The stops of a scale, low first; null when it names a colour the caller could not resolve. */
const stopsOf = (scale: string, colorOf: (name: string) => string | null): Rgb[] => {
  if (scale === 'red-green') return [RED, YELLOW, GREEN];
  if (scale === 'green-red' || scale === '') return [GREEN, YELLOW, RED];
  const color = rgbOf(scale) ?? rgbOf(colorOf(scale) ?? '');
  if (color === null) return [GREEN, YELLOW, RED];
  return [mix(WHITE, color, TINT_START), color];
};

const along = (stops: readonly Rgb[], t: number): Rgb => {
  if (stops.length === 1) return stops[0] ?? WHITE;
  const span = Math.min(stops.length - 2, Math.floor(t * (stops.length - 1)));
  const local = t * (stops.length - 1) - span;
  return mix(stops[span] ?? WHITE, stops[span + 1] ?? WHITE, local);
};

/**
 * Where `value` sits from `min` (0) to `max` (1). Halved first when the span itself is past the largest number (±1e308
 * in one line), so it never comes out as Infinity or NaN; all equal is the middle.
 */
const positionOf = (value: number, min: number, max: number): number => {
  if (max === min) return 0.5;
  const span = max - min;
  const t = Number.isFinite(span) ? (value - min) / span : (value / 2 - min / 2) / (max / 2 - min / 2);
  return Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0.5;
};

/** The number in a stored cell, or null (blank, text, rich text that is not a number). */
export const numberOfCell = (cell: BoardCell | undefined): number | null => {
  if (cell === null || cell === undefined) return null;
  if (typeof cell === 'number') return Number.isFinite(cell) ? cell : null;
  if (typeof cell === 'string') return parseNumber(cell);
  return parseNumber(runsToPlain(cell.text));
};

const isBlank = (cell: BoardCell | undefined): boolean => cell === null || cell === undefined || (typeof cell === 'string' && cell.trim() === '');

/** Colours for a line of cells on `scale`; every number equal is the middle of the scale. */
export const heatColors = (cells: readonly (BoardCell | undefined)[], scale: string, options: { colorOf?: (name: string) => string | null } = {}): HeatResult => {
  const values = cells.map(numberOfCell);
  const numbers = values.filter((value): value is number => value !== null);
  const notNumbers = cells.filter((cell, n) => values[n] === null && !isBlank(cell)).length;
  if (numbers.length === 0) return { colors: values.map(() => null), min: null, max: null, notNumbers };
  const min = Math.min(...numbers);
  const max = Math.max(...numbers);
  const stops = stopsOf(scale, options.colorOf ?? (() => null));
  const colors = values.map((value) => (value === null ? null : hexOf(along(stops, positionOf(value, min, max)))));
  return { colors, min, max, notNumbers };
};

/** The heat map of a table as it stores it: the cells of its heat row or column, coloured; null when it has none. */
export const tableHeat = (table: Pick<TableItem, 'rows' | 'heat'>, options: { colorOf?: (name: string) => string | null } = {}): (HeatResult & { axis: 'row' | 'col'; index: number }) | null => {
  const heat = table.heat;
  if (heat === undefined || (heat.axis !== 'row' && heat.axis !== 'col') || !Number.isInteger(heat.index) || heat.index < 0) return null;
  const line = heat.axis === 'row' ? (table.rows[heat.index] ?? []) : table.rows.map((row) => row[heat.index]);
  return { ...heatColors(line, typeof heat.scale === 'string' ? heat.scale : 'green-red', options), axis: heat.axis, index: heat.index };
};

/** Dark or light text on a heat colour, whichever reads better (relative luminance). */
export const textOnHeat = (hex: string): 'dark' | 'light' => {
  const rgb = rgbOf(hex);
  if (rgb === null) return 'dark';
  const linear = rgb.map((n) => {
    const c = n / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
  return luminance > 0.4 ? 'dark' : 'light';
};

/** The menu's sentence for cells that are not numbers ("3 cells aren't numbers"); null when all are. */
export const notNumbersSentence = (count: number): string | null => (count === 0 ? null : count === 1 ? "1 cell isn't a number" : `${count} cells aren't numbers`);
