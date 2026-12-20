// The rows table's window (documentation/specs/phase-4-data-technical.md AD-D14, Show rows): which rows are drawn for a
// scroll position, which pages to ask the service for, and the caption. Only the rows in view (and a few either side)
// are ever in the DOM, so a 50,000-row dataset scrolls as smoothly as a 50-row one. Pure.

/** One row's height in CSS px (fixed: the window is worked out from it, never measured). */
export const ROW_HEIGHT = 32;
/** Rows drawn above and below the view. */
export const ROWS_OVERSCAN = 8;

export type RowsWindow = { first: number; last: number };

/** The rows to draw (`last` exclusive) for a scroll position and view height. */
export const rowsWindow = (input: { scrollTop: number; height: number; total: number; rowHeight?: number; overscan?: number }): RowsWindow => {
  const rowHeight = input.rowHeight ?? ROW_HEIGHT;
  const overscan = input.overscan ?? ROWS_OVERSCAN;
  const total = Math.max(0, Math.floor(input.total));
  if (total === 0) return { first: 0, last: 0 };
  const top = Math.max(0, input.scrollTop);
  const start = Math.min(total, Math.floor(top / rowHeight));
  const shown = Math.ceil(Math.max(0, input.height) / rowHeight);
  const first = Math.max(0, Math.min(start, total - 1) - overscan);
  const last = Math.min(total, start + shown + overscan);
  return { first, last: Math.max(first, last) };
};

/** Page numbers (of `pageSize` rows) the window touches and `have` does not hold, in order. */
export const pagesNeeded = (window: RowsWindow, pageSize: number, have: ReadonlySet<number>): number[] => {
  if (window.last <= window.first) return [];
  const out: number[] = [];
  for (let page = Math.floor(window.first / pageSize); page <= Math.floor((window.last - 1) / pageSize); page += 1) if (!have.has(page)) out.push(page);
  return out;
};

const count = (n: number, locale: string): string => {
  try {
    return new Intl.NumberFormat(locale).format(n);
  } catch {
    return new Intl.NumberFormat('en-US').format(n);
  }
};

/** "12 rows", or with a cap that holds back rows: "Showing the first 500 of 1,204 rows." */
export const rowsCaption = (total: number, cap: number | null, locale: string): string => {
  if (cap !== null && total > cap) return `Showing the first ${count(cap, locale)} of ${count(total, locale)} rows.`;
  return `${count(total, locale)} ${total === 1 ? 'row' : 'rows'}`;
};
