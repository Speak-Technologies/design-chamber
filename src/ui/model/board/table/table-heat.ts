// What the table options menu and the legend say about a table's heat colours (pure, no DOM): which line has them,
// the cells that are not numbers by name ("3 cells aren’t numbers", "B1, B3 and B5 are left without a colour."), the
// lowest and highest number, the cells that keep their own colour, and three colours of the scale (low, middle, high) for the legend's bar.

import { tableHeat, heatColors, notNumbersSentence, numberOfCell } from '../../../../shared/board/table/heat.ts';
import { cellText } from '../../../../shared/board/table/copy.ts';
import { cellFill } from '../../../../shared/board/table/fill.ts';
import type { BoardCell, BoardItem, TableItem } from '../../../../shared/board/schema.ts';
import type { Cell } from './table-edit.ts';

export type HeatScaleId = 'green-red' | 'red-green' | 'blue';

export type HeatFacts = {
  /** "Column B" or "Row 3". */
  line: string;
  scale: HeatScaleId;
  /** "3 cells aren’t numbers", or null when every filled cell is one. */
  notNumbers: string | null;
  /** The cells by name: "B1, B3 and B5 are left without a colour.", or null. */
  named: string | null;
  /** The lowest and highest number as shown, or null when the line has no number. */
  min: string | null;
  max: string | null;
  /** The heat line's cells with a colour of their own, which shows instead of the heat colour: "B2 keeps its own colour.", or null. */
  ownColour: string | null;
  /** Low, middle and high colours of the scale (`#rrggbb`), or none when the line has no number. */
  colors: string[];
};

/** The blue scale's colour (as the menu stores it). */
export const HEAT_BLUE = '#2f6fd6';

/** Names shown before "and N more". */
const NAMED_MAX = 4;

/** "A1", "AA10": a cell as a spreadsheet names it. */
export const cellName = (cell: Cell): string => {
  let n = cell.c + 1;
  let letters = '';
  while (n > 0) {
    const rest = (n - 1) % 26;
    letters = String.fromCharCode(65 + rest) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return `${letters}${cell.r + 1}`;
};

const listOf = (names: readonly string[]): string => {
  const shown = names.length > NAMED_MAX + 1 ? [...names.slice(0, NAMED_MAX), `${names.length - NAMED_MAX} more`] : [...names];
  return shown.length === 1 ? (shown[0] ?? '') : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
};

const numberWords = new Intl.NumberFormat('en', { maximumFractionDigits: 4 });

const scaleOf = (scale: unknown): HeatScaleId => {
  if (scale === 'red-green') return 'red-green';
  if (typeof scale === 'string' && scale.toLowerCase() === HEAT_BLUE) return 'blue';
  return 'green-red';
};

// A coloured blank (`{ "text": "", "fill": … }`) is still a blank.
const isBlank = (cell: BoardCell | undefined): boolean => cell === null || cell === undefined || cellText(cell).trim() === '';

/** The facts of a table's heat colours, or null when it has none. */
export const heatFacts = (item: BoardItem): HeatFacts | null => {
  if (item.type !== 'table') return null;
  const rows = Array.isArray(item.rows) ? (item.rows as BoardCell[][]) : [];
  const heat = tableHeat({ rows, ...(typeof item.heat === 'object' && item.heat !== null ? { heat: item.heat as TableItem['heat'] } : {}) });
  if (heat === null) return null;
  const cells: { cell: Cell; value: BoardCell | undefined }[] =
    heat.axis === 'row' ? (rows[heat.index] ?? []).map((value, c) => ({ cell: { r: heat.index, c }, value })) : rows.map((row, r) => ({ cell: { r, c: heat.index }, value: row[heat.index] }));
  const names = cells.filter(({ value }) => !isBlank(value) && numberOfCell(value) === null).map(({ cell }) => cellName(cell));
  const own = cells.filter(({ value }) => cellFill(value) !== null).map(({ cell }) => cellName(cell));
  const scale = typeof item.heat === 'object' && item.heat !== null ? (item.heat as { scale?: unknown }).scale : undefined;
  const ends = heat.min === null || heat.max === null ? [] : heatColors([0, 0.5, 1], typeof scale === 'string' ? scale : 'green-red').colors.filter((color): color is string => color !== null);
  return {
    line: heat.axis === 'row' ? `Row ${heat.index + 1}` : `Column ${cellName({ r: 0, c: heat.index }).replace(/\d+$/, '')}`,
    scale: scaleOf(scale),
    // The board's own apostrophe (’), as every sentence of the UI.
    notNumbers: notNumbersSentence(names.length)?.replace("'", '’') ?? null,
    named: names.length === 0 ? null : `${listOf(names)} ${names.length === 1 ? 'is' : 'are'} left without a colour.`,
    min: heat.min === null ? null : numberWords.format(heat.min),
    max: heat.max === null ? null : numberWords.format(heat.max),
    ownColour: own.length === 0 ? null : `${listOf(own)} ${own.length === 1 ? 'keeps its' : 'keep their'} own colour.`,
    colors: ends,
  };
};
