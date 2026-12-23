// The words and rules of the held rows review (documentation/specs/phase-5-data-plan.md T18): rows that came from
// another query than the approved one wait here. Both queries are shown line by line and the lines that differ are
// marked with a sign, so the difference never rests on colour. Pure: no DOM.

import type { ApprovalView } from '../../shared/api.ts';
import { projectPieces, queryRows, type Piece, type QueryRow } from './data-approval-model.ts';
import { plural } from './format.ts';

export type DiffRow = { row: QueryRow; differs: boolean };

/** Past this many cell comparisons the middle is marked whole instead of matched line by line. */
const LCS_MAX = 4_000_000;

/** Which lines of `left` and of `right` are not in the other, matched in order. */
export const changedLines = (left: string, right: string): { left: Set<number>; right: Set<number> } => {
  const a = left.split('\n');
  const b = right.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const n = endA - start;
  const m = endB - start;
  const out = { left: new Set<number>(), right: new Set<number>() };
  const keptA = new Set<number>();
  const keptB = new Set<number>();
  if (n > 0 && m > 0 && n * m <= LCS_MAX) {
    // Longest common run of lines, from the end, so the walk below goes forwards.
    const table = new Uint32Array((n + 1) * (m + 1));
    const at = (i: number, j: number): number => i * (m + 1) + j;
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) table[at(i, j)] = a[start + i] === b[start + j] ? (table[at(i + 1, j + 1)] ?? 0) + 1 : Math.max(table[at(i + 1, j)] ?? 0, table[at(i, j + 1)] ?? 0);
    }
    for (let i = 0, j = 0; i < n && j < m; ) {
      if (a[start + i] === b[start + j]) {
        keptA.add(start + i);
        keptB.add(start + j);
        i += 1;
        j += 1;
      } else if ((table[at(i + 1, j)] ?? 0) >= (table[at(i, j + 1)] ?? 0)) i += 1;
      else j += 1;
    }
  }
  for (let i = start; i < endA; i += 1) if (!keptA.has(i)) out.left.add(i + 1);
  for (let j = start; j < endB; j += 1) if (!keptB.has(j)) out.right.add(j + 1);
  return out;
};

/** A text in numbered rows, each marked when it has a line the other text lacks. */
export const diffRows = (text: string, changed: ReadonlySet<number>): DiffRow[] =>
  queryRows(text).map((row) => {
    const last = row.kind === 'blank' ? row.n + row.count - 1 : row.n;
    let differs = false;
    for (let line = row.n; line <= last; line += 1) if (changed.has(line)) differs = true;
    return { row, differs };
  });

export const HELD_TITLE = 'Review the new rows';
export const HELD_USE = 'Use these rows';
export const HELD_DISCARD = 'Discard';
export const HELD_AGAIN = 'Review again';
export const HELD_NONE = 'There are no held rows for this source any more.';
export const HELD_CHANGED_OPEN = 'The held rows changed while you were reviewing them. Read them again.';
export const HELD_APPROVAL_CHANGED = 'This source’s approval changed while you were reviewing the rows. Read them again.';
export const PAGE_QUERY_LABEL = 'The query on this page';
export const ROWS_QUERY_LABEL = 'The query the new rows came from';
export const DIFF_KEY = 'Lines marked − are only in the query on this page. Lines marked + are only in the rows’ query.';

export type HeldView = {
  summary: string;
  /** Null when the rows named no query. */
  compare: { page: DiffRow[]; rows: DiffRow[]; differs: boolean } | null;
  /** What the two texts mean when there is nothing to mark. */
  note: string | null;
  /** What Use these rows does to the approval. */
  effect: string;
  /** Using them also approves the query on this page, so its end has to be read first. */
  approves: boolean;
  /** Where that query would run, when it is approved with the rows. */
  project: Piece[] | null;
};

/** `when`: "12 min ago", or ''. Null when the source has no held rows. */
export const heldView = (view: ApprovalView, when: string): HeldView | null => {
  const held = view.held;
  if (held === null) return null;
  const same = held.hash === view.hash;
  const summary = `${plural(held.count, 'new row')} arrived${when === '' ? '' : ` ${when}`} and ${held.count === 1 ? 'is' : 'are'} held back. The page still shows the old rows.`;
  const changed = changedLines(view.text, held.text);
  const compare = held.text === '' ? null : { page: diffRows(view.text, changed.left), rows: diffRows(held.text, changed.right), differs: changed.left.size + changed.right.size > 0 };
  const note =
    compare === null
      ? 'The rows don’t say which query they came from.'
      : compare.differs
        ? null
        : 'The words are the same. The rows were made with other values, another tool or other limits than the ones you approved.';
  // A query that can't be shown word for word is never approved, so its rows are only used.
  const approves = same && view.state !== 'approved' && view.refused === null;
  const effect = approves ? 'Using these rows also approves the query on this page.' : same ? 'Using these rows replaces the ones on the page.' : 'Using these rows doesn’t approve their query. The next refresh runs the one on this page.';
  return { summary, compare, note, effect, approves, project: approves ? projectPieces(view) : null };
};
