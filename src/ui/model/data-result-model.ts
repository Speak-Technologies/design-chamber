// A part's computed result read for the window (documentation/specs/phase-4-data-technical.md AD-D2, AD-D7). The
// readers (`sceneInputOf`, `textNodesOf`, `resultNotes`, `readFormat`) live in `src/shared/data/result-read.ts`, so the
// check's document reads a result exactly as the window does; this module re-exports them and adds the screen reader's
// table of a part's numbers. Pure. Never throws.

import { formatValue, formatX, type FormatOptions } from '../../shared/data/scene/format.ts';
import type { SceneInput } from '../../shared/data/scene/types.ts';

export { readFormat, resultNotes, sceneInputOf, textNodesOf } from '../../shared/data/result-read.ts';

/** Rows a screen reader's table holds before the rest are only counted. */
export const FALLBACK_ROWS_MAX = 50;

export type FallbackTable = { head: string[]; rows: string[][]; more: number };

/**
 * The part's numbers as a plain table, for a screen reader (the drawing is an image to it): a chart's x values down
 * the side and one column per series, a donut's slices, a table's own rows. A headline number needs none (its value
 * is a button with its words). At most `FALLBACK_ROWS_MAX` rows; `more` counts the rest.
 */
export const fallbackTable = (input: SceneInput, opts: FormatOptions): FallbackTable | null => {
  switch (input.kind) {
    case 'chart': {
      const total = input.x.values.length;
      const rows = input.x.values.slice(0, FALLBACK_ROWS_MAX).map((x, i) => [formatX(x, input.x.format, opts), ...input.series.map((s) => formatValue(s.values[i] ?? null, s.axis === 'right' && input.y2 ? input.y2.format : input.y.format, opts))]);
      return { head: [input.x.label || 'Value', ...input.series.map((s, i) => s.name || `Series ${i + 1}`)], rows, more: Math.max(0, total - FALLBACK_ROWS_MAX) };
    }
    case 'donut': {
      const rows = input.slices.slice(0, FALLBACK_ROWS_MAX).map((s) => [s.label, formatValue(s.value, input.format, opts)]);
      if (typeof input.other === 'number') rows.push(['Other', formatValue(input.other, input.format, opts)]);
      return { head: ['Slice', 'Value'], rows, more: Math.max(0, input.slices.length - FALLBACK_ROWS_MAX) };
    }
    case 'table': {
      const rows = input.rows.slice(0, FALLBACK_ROWS_MAX).map((r) => input.columns.map((c, i) => formatValue(r.cells[i] ?? null, c.format, opts)));
      const total = input.total ?? input.rows.length;
      return { head: input.columns.map((c) => c.label || c.name), rows, more: Math.max(0, total - rows.length) };
    }
    default:
      return null;
  }
};
