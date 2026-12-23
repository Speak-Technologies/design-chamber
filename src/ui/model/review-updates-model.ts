// What the Review updates sheet shows and sends (Phase 4 WP-S-C, library and canvas design §L A5): the designs that
// are on an older revision of a system, a tick for each, the requests that update the ticked ones a few at a time (so
// the sheet can show real progress and, if one request fails, knows exactly which designs were done), and the
// sentences for the ways it can end. Pure: no DOM, no host calls. The service has the last word (it versions each
// design first, skips one that changed since the plan, and refuses an Undo for one that changed since the update).

import type { ReviewUpdateResult, ReviewUpdatesBody, ReviewUpdatesView } from '../../shared/api.ts';
import { plural } from './format.ts';

export type ReviewRow = ReviewUpdatesView['rows'][number];

/**
 * What a row may also carry once the service settles it (counts for the plain-words line). Read defensively: a row
 * without them says which revision it was made from instead.
 */
type RowFacts = { changes?: number; kept?: number };

// ---------------------------------------------------------------- sentences

export const NOTHING_TICKED_REASON = 'Tick at least one design.';
export const KEPT_LINE = 'Each design is saved as a version first. Values you set in a design stay as they are.';
export const EMPTY_SENTENCE = 'Every design is up to date with this system.';
export const EMPTY_HINT = 'When the system changes, designs made from an older version of it are listed here.';
export const UNDO_LASTS = 'Undo lasts 30 minutes or until Design Chamber restarts.';
export const STOPPED_HINT = 'These weren’t changed. Open Review updates again to update them.';
export const NONE_UPDATED = 'No designs were updated.';
/** How many designs go in one request. Small enough that the bar moves and a failure names who was done. */
export const REVIEW_CHUNK = 5;
/** How long the notice with Undo stays up after the sheet is closed (the service keeps the batch for 30 minutes). */
export const REVIEW_NOTICE_MS = 300_000;

export const sheetTitle = (system: string): string => `Review updates for ${system}`;
export const sheetSubtitle = (system: string): string => `Bring designs made from an older ${system} up to date.`;
export const loadingLabel = (system: string): string => `Checking which designs use an older ${system}…`;

/** The menu entry's words: "Review updates (5 designs)". */
export const reviewLabel = (count: number): string => `Review updates (${plural(count, 'design')})`;

/** The designs the plan covers: the rows and the ones the service did not list. */
export const reviewCount = (view: ReviewUpdatesView): number => view.rows.length + view.more;

export const moreSentence = (more: number): string =>
  more <= 0 ? '' : `${plural(more, 'more design')} ${more === 1 ? 'isn’t' : 'aren’t'} listed here. Update these, then open Review updates again.`;

export type ReviewEntry = { id: 'review-updates'; label: string; disabled?: true; reason?: string };

/** The system page's menu entry: none when nothing is out of date (or not known), and off with its reason while the page can't take it. */
export const reviewEntry = (facts: { count: number | null; viewing: boolean; dirty: boolean; viewingReason: string }): ReviewEntry | null => {
  if (facts.count === null || facts.count <= 0) return null;
  const label = reviewLabel(facts.count);
  const reason = facts.viewing ? facts.viewingReason : facts.dirty ? 'Save or discard your changes first.' : null;
  return reason === null ? { id: 'review-updates', label } : { id: 'review-updates', label, disabled: true, reason };
};

// ---------------------------------------------------------------- the rows in plain words

const factsOf = (row: ReviewRow): RowFacts => row as ReviewRow & RowFacts;

/**
 * What updating this design changes: "12 tokens change, 2 overrides kept." when the service says; null when it does not
 * (the row then only says where the design stands, `fromLine`).
 */
export const changeSentence = (row: ReviewRow): string | null => {
  const { changes, kept } = factsOf(row);
  if (typeof changes !== 'number') return null;
  const parts: string[] = [changes === 0 ? 'No token values change' : `${plural(changes, 'token')} ${changes === 1 ? 'changes' : 'change'}`];
  if (typeof kept === 'number' && kept > 0) parts.push(`${plural(kept, 'override')} kept`);
  return `${parts.join(', ')}.`;
};

/** "On revision 2. The system is at 5." (a design with no recorded revision says so). */
export const fromLine = (row: ReviewRow, systemRevision: number): string =>
  row.revision === null ? `No revision recorded. The system is at ${systemRevision}.` : `On revision ${row.revision}. The system is at ${systemRevision}.`;

/** One accessible name for a row's tick: the design's title and what happens. */
export const rowLabel = (row: ReviewRow): string => (row.title.trim() === '' ? row.slug : row.title);

// ---------------------------------------------------------------- ticks

/** Every design starts ticked (the user chose to review; the way out is unticking, never a surprise write). */
export const defaultTicks = (view: ReviewUpdatesView): ReadonlySet<string> => new Set(view.rows.map((row) => row.slug));

export const setTick = (ticks: ReadonlySet<string>, slug: string, on: boolean): ReadonlySet<string> => {
  const next = new Set(ticks);
  if (on) next.add(slug);
  else next.delete(slug);
  return next;
};

export type TickState = 'all' | 'some' | 'none';
export const tickState = (ticks: ReadonlySet<string>, rows: readonly ReviewRow[]): TickState => {
  const on = rows.filter((row) => ticks.has(row.slug)).length;
  return on === 0 ? 'none' : on === rows.length ? 'all' : 'some';
};
export const allToggleLabel = (state: TickState): string => (state === 'all' ? 'Untick all' : 'Tick all');
export const setAll = (rows: readonly ReviewRow[], on: boolean): ReadonlySet<string> => new Set(on ? rows.map((row) => row.slug) : []);

/** The ticked slugs, in the order the sheet lists them. */
export const pickedSlugs = (ticks: ReadonlySet<string>, rows: readonly ReviewRow[]): string[] => rows.filter((row) => ticks.has(row.slug)).map((row) => row.slug);

/** The foot's line and the button's words: "3 of 5 ticked" with "Update 3 designs", or why the button is off. */
export const selectionLine = (picked: number, total: number): { text: string; button: string; canApply: boolean } =>
  picked === 0
    ? { text: NOTHING_TICKED_REASON, button: 'Update designs', canApply: false }
    : { text: `${picked} of ${plural(total, 'design')} ticked.`, button: `Update ${plural(picked, 'design')}`, canApply: true };

// ---------------------------------------------------------------- the requests

export const chunksOf = <T>(items: readonly T[], size: number = REVIEW_CHUNK): T[][] => {
  const out: T[][] = [];
  for (let at = 0; at < items.length; at += size) out.push(items.slice(at, at + size));
  return out;
};

/** The request bodies, one per chunk, all against the revision the user reviewed. */
export const applyBodies = (revision: number, slugs: readonly string[]): ReviewUpdatesBody[] => chunksOf(slugs).map((chunk) => ({ revision, slugs: chunk }));

export const runningSentence = (total: number): string => `Updating ${plural(total, 'design')}…`;
export const progressLabel = (done: number, total: number): string => `${done} of ${total} done`;

// ---------------------------------------------------------------- the outcome

export type Outcome = { updated: string[]; skipped: Array<{ slug: string; reason: string }> };

export const NO_REASON = 'It was skipped.';
export const skipReason = (result: ReviewUpdateResult): string => {
  const reason = (result.reason ?? '').trim();
  return reason === '' ? NO_REASON : reason;
};

/** Fold results (from every request) into who was updated and who was skipped with why. A slug seen twice counts once, the last word wins. */
export const outcomeOf = (results: readonly ReviewUpdateResult[]): Outcome => {
  const last = new Map<string, ReviewUpdateResult>();
  for (const result of results) last.set(result.slug, result);
  const out: Outcome = { updated: [], skipped: [] };
  for (const result of last.values()) {
    if (result.state === 'updated') out.updated.push(result.slug);
    else out.skipped.push({ slug: result.slug, reason: skipReason(result) });
  }
  return out;
};

/** "Updated 4 designs. 1 skipped." / "No designs were updated. 2 skipped." */
export const resultSentence = (outcome: Outcome): string => {
  const head = outcome.updated.length === 0 ? NONE_UPDATED : `Updated ${plural(outcome.updated.length, 'design')}.`;
  return outcome.skipped.length === 0 ? head : `${head} ${outcome.skipped.length} skipped.`;
};

/** "Put back 4 designs." / "Put back 3 designs. 1 couldn’t be put back." (an undo result of `updated` means that design is back as it was). */
export const undoSentence = (outcome: Outcome): string => {
  const head = outcome.updated.length === 0 ? 'No designs were put back.' : `Put back ${plural(outcome.updated.length, 'design')}.`;
  return outcome.skipped.length === 0 ? head : `${head} ${outcome.skipped.length} couldn’t be put back.`;
};

/** A request failed after some designs were done: those stay done, the rest are named by count. */
export const stoppedSentence = (done: number, total: number, message: string): string =>
  `${done === 0 ? 'Nothing was updated' : `Updated ${done} of ${plural(total, 'design')}`}. ${message}`.trim();

/** A title for a slug, falling back to the slug itself when the plan did not list it. */
export const titleOf = (rows: readonly ReviewRow[], slug: string): string => {
  const row = rows.find((one) => one.slug === slug);
  return row === undefined ? slug : rowLabel(row);
};
