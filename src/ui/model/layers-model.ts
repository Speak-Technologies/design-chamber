// The Layers panel's rules (WP-C5b UI; documentation/specs/phase-4-c5b-ui-contract.md, AD-H4): which rows show (collapse and
// filter), which of them are in the window of a long tree, what a key does on a row, how a row is named for the eye and for a
// screen reader, how the user's selection finds its row again after the file changes, and where to click on the board to
// select a row's element. Pure: no DOM, no service. The rows themselves come from `layersOf` (`src/shared/layers.ts`).

import { stripDisplayControls } from '../../shared/display-text.ts';
import type { LayerRow } from '../../shared/layers.ts';

/** Rows are 28 px tall, 44 px under a finger (the same row everywhere, so the window maths is one number). */
export const ROW_PX = 28;
export const ROW_TOUCH_PX = 44;
/** Rows drawn past each edge of the window, so a fast scroll or an arrow key never shows a gap. */
export const OVERSCAN = 8;
/** One level of depth, px. A deep tree stops indenting here so the names stay readable at 320 px. */
export const INDENT_PX = 14;
export const INDENT_MAX_LEVELS = 12;

export const LAYERS_COPY = {
  title: 'Layers',
  filterLabel: 'Filter layers',
  filterPlaceholder: 'Filter by tag, id or text',
  loading: 'Reading the screen’s elements…',
  empty: 'This screen has no elements yet. When the agent adds some, they are listed here.',
  noMatch: (text: string): string => `Nothing matches “${text}”.`,
  readFailed: 'Design Chamber couldn’t read this screen. Your edits are safe.',
  serviceDown: 'Design Chamber isn’t answering, so the layers can’t be listed. Check that it is running and try again.',
  retry: 'Try again',
  scriptMade: 'This part is made or moved by a script, so it can’t be edited here. Ask the agent.',
  hiddenNote: 'Hidden on screen only. Nothing is written to the design.',
  covered: 'This element is covered by another one, so it can’t be selected on the board. Its styles can still be changed from the Code tab.',
  notOnBoard: 'This element isn’t on the board right now. It may be hidden or off screen.',
  updated: 'The agent changed this screen. The list is up to date.',
  lockedBadge: 'Locked',
  lockedSentence: 'This part is locked. Unlock it to change it.',
  phone: 'On a phone the layers are for looking. Lock, group and delete are on a computer.',
  lockPage: 'Locking works on a canvas screen. A page can’t lock parts.',
} as const;

/** How a row reads in words: the tag with its id, then the part's own text. */
export const rowName = (row: LayerRow): string => {
  const id = row.id === null ? '' : stripDisplayControls(row.id);
  return id === '' ? row.tag : `${row.tag}#${id}`;
};

/** The row's words as they are shown: the page's own text can carry bidi overrides or NUL, which would reorder or break what is read. */
export const rowText = (row: LayerRow): string => stripDisplayControls(row.text);

/** What a screen reader hears for a row: name, text, and what it is. */
export const rowLabel = (row: LayerRow, state: { hidden: boolean; locked: boolean }): string => {
  const parts = [rowName(row)];
  const words = rowText(row);
  if (words !== '') parts.push(`“${words}”`);
  if (row.group) parts.push('group');
  if (row.slot !== null) parts.push(`picture slot ${row.slot}`);
  else if (row.media === 'picture') parts.push('picture');
  else if (row.media === 'video') parts.push('video');
  else if (row.media === 'svg') parts.push('drawing');
  if (state.hidden) parts.push('hidden');
  if (state.locked) parts.push('locked');
  return parts.join(', ');
};

export type VisibleRow = {
  row: LayerRow;
  /** The row has rows inside it (in the whole tree, not only those the filter keeps). */
  hasChildren: boolean;
  expanded: boolean;
  /** With a filter: this row matches itself (its ancestors are shown only to give it a place). */
  matches: boolean;
};

const matchesFilter = (row: LayerRow, needle: string): boolean =>
  rowName(row).toLowerCase().includes(needle) || rowText(row).toLowerCase().includes(needle) || stripDisplayControls(row.slot ?? '').toLowerCase().includes(needle) || (row.group && 'group'.includes(needle));

/**
 * The rows to draw, in order. No filter: a row shows unless an ancestor is collapsed. A filter: every row that matches, with the
 * ancestors that lead to it (shown open), whatever was collapsed. One pass; `rows` is in document order with its depth.
 */
export const visibleRows = (rows: readonly LayerRow[], collapsed: ReadonlySet<number>, filter: string): VisibleRow[] => {
  const needle = filter.trim().toLowerCase();
  const out: VisibleRow[] = [];
  if (needle === '') {
    // `skipBelow`: the depth of a collapsed row whose inside is being skipped.
    let skipBelow = Number.POSITIVE_INFINITY;
    for (const row of rows) {
      if (row.depth > skipBelow) continue;
      skipBelow = Number.POSITIVE_INFINITY;
      const closed = row.children > 0 && collapsed.has(row.index);
      out.push({ row, hasChildren: row.children > 0, expanded: row.children > 0 && !closed, matches: true });
      if (closed) skipBelow = row.depth;
    }
    return out;
  }
  // Walk back from each match to keep its ancestors: `keep[i]` is true for a match or a row with a match inside.
  const keep = new Array<boolean>(rows.length).fill(false);
  const self = new Array<boolean>(rows.length).fill(false);
  const stack: number[] = [];
  rows.forEach((row, at) => {
    while (stack.length > 0 && (rows[stack[stack.length - 1] ?? 0]?.depth ?? 0) >= row.depth) stack.pop();
    if (matchesFilter(row, needle)) {
      self[at] = true;
      keep[at] = true;
      for (const ancestor of stack) keep[ancestor] = true;
    }
    stack.push(at);
  });
  rows.forEach((row, at) => {
    if (keep[at]) out.push({ row, hasChildren: row.children > 0, expanded: row.children > 0, matches: self[at] === true });
  });
  return out;
};

/** The rows that make a window of the list: where to start, how many, and the empty space above and below. */
export type RowWindow = { start: number; end: number; padTop: number; padBottom: number };

export const windowOf = (total: number, scrollTop: number, viewportPx: number, rowPx: number): RowWindow => {
  if (total <= 0 || rowPx <= 0) return { start: 0, end: 0, padTop: 0, padBottom: 0 };
  const first = Math.max(0, Math.floor(scrollTop / rowPx) - OVERSCAN);
  const last = Math.min(total, Math.ceil((scrollTop + Math.max(viewportPx, rowPx)) / rowPx) + OVERSCAN);
  const start = Math.min(first, total);
  const end = Math.max(start, last);
  return { start, end, padTop: start * rowPx, padBottom: (total - end) * rowPx };
};

/** The scrollTop that brings row `at` fully into view with the least movement, or null when it already is. */
export const scrollToReveal = (at: number, scrollTop: number, viewportPx: number, rowPx: number): number | null => {
  const top = at * rowPx;
  const bottom = top + rowPx;
  if (top < scrollTop) return top;
  if (bottom > scrollTop + viewportPx) return Math.max(0, bottom - viewportPx);
  return null;
};

export type RowKeyAction =
  | { kind: 'focus'; to: number }
  | { kind: 'expand'; at: number }
  | { kind: 'collapse'; at: number }
  | { kind: 'select'; at: number }
  | { kind: 'none' };

/**
 * What a key does on the focused row `at` of the shown list (the tree pattern): Down and Up move; Right opens a closed row,
 * else goes to its first child; Left closes an open row, else goes to its parent; Home and End go to the ends; Enter and
 * Space select. F2 does nothing (a row never renames the DOM).
 */
export const rowKeyAction = (shown: readonly VisibleRow[], at: number, key: string): RowKeyAction => {
  const current = shown[at];
  if (current === undefined) return { kind: 'none' };
  switch (key) {
    case 'ArrowDown':
      return at + 1 < shown.length ? { kind: 'focus', to: at + 1 } : { kind: 'none' };
    case 'ArrowUp':
      return at > 0 ? { kind: 'focus', to: at - 1 } : { kind: 'none' };
    case 'Home':
      return { kind: 'focus', to: 0 };
    case 'End':
      return { kind: 'focus', to: shown.length - 1 };
    case 'ArrowRight': {
      if (current.hasChildren && !current.expanded) return { kind: 'expand', at };
      const next = shown[at + 1];
      return current.hasChildren && next !== undefined && next.row.depth > current.row.depth ? { kind: 'focus', to: at + 1 } : { kind: 'none' };
    }
    case 'ArrowLeft': {
      if (current.hasChildren && current.expanded) return { kind: 'collapse', at };
      for (let back = at - 1; back >= 0; back -= 1) {
        if ((shown[back]?.row.depth ?? 0) < current.row.depth) return { kind: 'focus', to: back };
      }
      return { kind: 'none' };
    }
    case 'Enter':
    case ' ':
      return { kind: 'select', at };
    default:
      return { kind: 'none' };
  }
};

/** The row an element is, by its `highlight` path (the frame's report of what is selected, written the same way). */
export const rowIndexForSelector = (shown: readonly VisibleRow[], selector: string | null): number => (selector === null ? -1 : shown.findIndex((entry) => entry.row.selector === selector));

/** The ancestors of row `index` (scan indexes), outermost first, so a selection can open the way to its row. */
export const ancestorsOf = (rows: readonly LayerRow[], index: number): number[] => {
  const at = rows.findIndex((row) => row.index === index);
  if (at < 0) return [];
  const out: number[] = [];
  let depth = rows[at]?.depth ?? 0;
  for (let back = at - 1; back >= 0 && depth > 0; back -= 1) {
    const row = rows[back];
    if (row !== undefined && row.depth < depth) {
      out.unshift(row.index);
      depth = row.depth;
    }
  }
  return out;
};

/**
 * Keep what the user had open after the file changed: the collapsed set is keyed by the row's path selector (a scan index shifts
 * when the agent adds a part above), so it is turned back into indexes for the new rows.
 */
export const collapsedIndexes = (rows: readonly LayerRow[], collapsedSelectors: ReadonlySet<string>): Set<number> => {
  const out = new Set<number>();
  for (const row of rows) if (row.selector !== null && collapsedSelectors.has(row.selector)) out.add(row.index);
  return out;
};

/** A cheap fingerprint of a tree: equal when nothing the panel draws changed (the agent saved a style, not the structure). */
export const treeKey = (rows: readonly LayerRow[]): string => {
  let key = `${rows.length}`;
  for (const row of rows) key += `|${row.depth}${row.tag}${row.id ?? ''}${row.text}${row.group ? 'g' : ''}${row.slot ?? ''}${row.media ?? ''}`;
  return key;
};

/** Frame points to try, in order, for a click that lands on this element itself (not on a child drawn over it). Document px. */
export const probePoints = (rect: { x: number; y: number; w: number; h: number }): { x: number; y: number }[] => {
  if (rect.w <= 0 || rect.h <= 0) return [];
  const pad = (side: number): number => Math.min(3, Math.max(0, side / 2 - 0.5));
  const px = pad(rect.w);
  const py = pad(rect.h);
  const at = (fx: number, fy: number): { x: number; y: number } => ({ x: Math.round(rect.x + rect.w * fx), y: Math.round(rect.y + rect.h * fy) });
  const inset = (x: number, y: number): { x: number; y: number } => ({ x: Math.round(x), y: Math.round(y) });
  return [
    at(0.5, 0.5),
    inset(rect.x + px, rect.y + py),
    inset(rect.x + rect.w - px, rect.y + py),
    inset(rect.x + px, rect.y + rect.h - py),
    inset(rect.x + rect.w - px, rect.y + rect.h - py),
    at(0.5, 0.1),
    at(0.5, 0.9),
    at(0.1, 0.5),
    at(0.9, 0.5),
  ];
};

/** A hit is this row's element when its box is the row's box (within a pixel): the frame's own selectors are not the row's path. */
export const sameBox = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean =>
  Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && Math.abs(a.w - b.w) <= 1 && Math.abs(a.h - b.h) <= 1;

/** Locked parts by path selector, for one screen: the layout's element locks written by this panel. */
export const lockedSelectors = (locks: readonly { screen: string; anchor: { selector: string } }[] | undefined, screen: string | null): Set<string> => {
  const out = new Set<string>();
  if (screen === null) return out;
  for (const lock of locks ?? []) if (lock.screen === screen) out.add(lock.anchor.selector);
  return out;
};

/** The store rejects with a `ServiceError`; anything else still gets a sentence. */
export const describeError = (error: unknown): { code: string; message: string; status: number | null } => {
  if (typeof error === 'object' && error !== null && 'code' in error && 'message' in error) {
    const status = 'status' in error && typeof error.status === 'number' ? error.status : null;
    return { code: String(error.code), message: String(error.message), status };
  }
  return { code: 'unknown', message: 'Something unexpected happened. Try again.', status: null };
};
