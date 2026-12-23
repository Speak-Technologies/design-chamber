// Find and replace on the whiteboard, the pure part (WP-W5; documentation/specs/phase-4-whiteboard.md "Find"). The bar
// keeps one `FindQuery`, runs it with `runFind`, and shows what `countView` says. Stepping wraps; the camera goes where
// `matchCamera` says; a screen reader hears `announcement`; a replace is told in plain words by `replaceSummary`. The
// search itself is the shared contract (`src/shared/board/find.ts`); nothing here touches the DOM. Every sentence is for
// a person: sentence case, no em dash.

import { stepFind, firstMatchFrom, findText, type FindMatch, type FindOptions, type FindResult, type ReplaceResult } from '../../../shared/board/find.ts';
import type { BoardFile, BoardId } from '../../../shared/board/schema.ts';
import type { Rect } from '../../../shared/types.ts';
import { boxToScreen, clampBoardCamera, fitBoardBox, type Camera, type ViewSize } from './camera.ts';
import type { Box } from './geometry.ts';

export type FindScope = 'page' | 'all';

/** What the person typed and chose. It outlives the board changing under it. */
export type FindQuery = { text: string; matchCase: boolean; wholeWord: boolean; scope: FindScope };

export const DEFAULT_FIND: Readonly<FindQuery> = Object.freeze({ text: '', matchCase: false, wholeWord: false, scope: 'page' });

export const FIND_MORE_SENTENCE = 'More matches than shown. Narrow the search.';

/** A match is shown at this scale or bigger: a camera zoomed out further than this moves in to it. */
export const FIND_MIN_SCALE = 0.3;
/** Screen px kept clear around the match and the bar. */
const MARGIN = 24;

/** The options the shared search (and Replace) take for what the bar holds now: this page or every page. */
export const findOptions = (query: FindQuery, pageId: BoardId | null, boxes?: ReadonlyMap<BoardId, Rect>): FindOptions => ({
  matchCase: query.matchCase,
  wholeWord: query.wholeWord,
  ...(query.scope === 'page' && pageId !== null ? { page: pageId } : {}),
  ...(boxes === undefined ? {} : { boxes }),
});

/** The shared search, for what the bar holds now. An empty query, no board, or a page search with no page finds nothing. */
export const runFind = (board: BoardFile | null, query: FindQuery, pageId: BoardId | null, boxes?: ReadonlyMap<BoardId, Rect>): FindResult => {
  if (board === null || query.text === '') return { matches: [], more: false };
  if (query.scope === 'page' && pageId === null) return { matches: [], more: false };
  return findText(board, query.text, findOptions(query, pageId, boxes));
};

/** Enter (1) and Shift+Enter (-1): the next place, wrapping at both ends. Null with no matches. */
export const stepIndex = (count: number, current: number | null, direction: 1 | -1): number | null => stepFind(count, current, direction);

export type CountView = {
  /** "3 of 12", "No matches on this page." or nothing at all for an empty query. */
  text: string;
  /** A second sentence (the cap), or null. */
  note: string | null;
  kind: 'idle' | 'count' | 'none';
  /** Show "Search all pages" next to the sentence. */
  offerAll: boolean;
};

const matchWord = (n: number, more: boolean): string => `${n}${more ? '+' : ''} ${n === 1 && !more ? 'match' : 'matches'}`;

/** What the bar says about the results. `pageCount`: how many board pages there are (one page has no "all pages" to offer). */
export const countView = (query: FindQuery, run: FindResult, current: number | null, pageCount: number): CountView => {
  if (query.text === '') return { text: '', note: null, kind: 'idle', offerAll: false };
  const n = run.matches.length;
  if (n === 0) {
    const onThisPage = query.scope === 'page' && pageCount > 1;
    return { text: onThisPage ? 'No matches on this page.' : 'No matches.', note: null, kind: 'none', offerAll: onThisPage };
  }
  const note = run.more ? FIND_MORE_SENTENCE : null;
  const shown = current !== null && current >= 0 && current < n ? current : null;
  const text = shown === null ? matchWord(n, run.more) : `${shown + 1} of ${n}${run.more ? '+' : ''}`;
  return { text, note, kind: 'count', offerAll: false };
};

/** What a screen reader hears on every step. */
export const announcement = (run: FindResult, current: number | null, pageTitle: string | null): string => {
  const n = run.matches.length;
  if (n === 0 || current === null || current < 0 || current >= n) return 'No matches';
  const place = `Match ${current + 1} of ${n}${run.more ? ' or more' : ''}`;
  return pageTitle === null || pageTitle === '' ? place : `${place} on page ${pageTitle}`;
};

const sameMatch = (a: FindMatch, b: FindMatch): boolean => a.item === b.item && a.start === b.start && a.end === b.end && JSON.stringify(a.field) === JSON.stringify(b.field);

/**
 * Where the current place lands after the board changed (the agent writes it while the bar is open): on the same words
 * if they are still there, else the first match in the same item, else the nearest place by number. With no earlier
 * place: the match at or after the selected item, else the first. `advance`: right after a Replace, a match that is
 * still there (the new words hold the query too) is stepped past so Replace never replaces the same place twice.
 */
export const keepCurrent = (prev: FindMatch | null, prevIndex: number | null, matches: readonly FindMatch[], selected: BoardId | null, advance: boolean): number | null => {
  const n = matches.length;
  if (n === 0) return null;
  if (prev === null) return firstMatchFrom(matches, selected);
  const same = matches.findIndex((m) => sameMatch(m, prev));
  if (same >= 0) return advance ? (same + 1) % n : same;
  const sameItem = matches.findIndex((m) => m.item === prev.item);
  if (sameItem >= 0) return sameItem;
  const at = prevIndex === null || prevIndex < 0 ? 0 : prevIndex;
  return Math.min(at, n - 1);
};

type Done = Extract<ReplaceResult, { ok: true }>;

const skippedSentence = (done: Done): string | null => {
  const parts: string[] = [];
  if (done.skippedLocked > 0) parts.push(`${done.skippedLocked} in ${done.skippedLocked === 1 ? 'a locked item' : 'locked items'}`);
  if (done.skippedChips > 0) parts.push(`${done.skippedChips} in ${done.skippedChips === 1 ? 'a mention' : 'mentions'}`);
  if (done.skippedTooLong > 0) parts.push(`${done.skippedTooLong} that would be too long`);
  const last = parts.pop();
  if (last === undefined) return null;
  return `Skipped ${parts.length === 0 ? last : `${parts.join(', ')} and ${last}`}.`;
};

/** The sentence after a replace, in plain words: what changed, then what was left alone and why. */
export const replaceSummary = (done: Done): string => {
  const skipped = skippedSentence(done);
  if (done.replaced === 0) return skipped === null ? 'Nothing to replace.' : `Nothing was replaced. ${skipped}`;
  const head = `Replaced ${done.replaced} in ${done.items} ${done.items === 1 ? 'item' : 'items'}.`;
  return skipped === null ? head : `${head} ${skipped}`;
};

export type Inset = { top: number; right: number; bottom: number; left: number };

/**
 * The camera that shows a match, or null when it is already in view, clear of the bar and readable. It never goes past
 * 100%. A match inside an item bigger than the view is shown from the item's top left (where a section's title and a
 * table's first cells are) at no less than `FIND_MIN_SCALE`. The match ends up in the middle of the free space.
 */
export const matchCamera = (box: Box, camera: Camera, view: ViewSize, inset: Inset): Camera | null => {
  const safe = { x: inset.left, y: inset.top, w: Math.max(1, view.width - inset.left - inset.right), h: Math.max(1, view.height - inset.top - inset.bottom) };
  const s = boxToScreen(camera, box);
  const inside = s.x >= safe.x + MARGIN && s.y >= safe.y + MARGIN && s.x + s.w <= safe.x + safe.w - MARGIN && s.y + s.h <= safe.y + safe.h - MARGIN;
  if (inside && camera.scale >= FIND_MIN_SCALE) return null;
  const pad = Math.min(MARGIN + 8, safe.w / 4, safe.h / 4);
  const show: Box = {
    x: box.x,
    y: box.y,
    w: Math.min(box.w, Math.max(1, (safe.w - pad * 2) / FIND_MIN_SCALE)),
    h: Math.min(box.h, Math.max(1, (safe.h - pad * 2) / FIND_MIN_SCALE)),
  };
  const fit = fitBoardBox(show, { width: safe.w, height: safe.h }, { padding: pad, maxScale: 1 });
  return clampBoardCamera({ x: fit.x + safe.x, y: fit.y + safe.y, scale: fit.scale });
};

/** For a row picked in the layers list: the box brought into view, zoomed out if it must be to fit, never in. Null when it is all in view. */
export const revealCamera = (box: Box, camera: Camera, view: ViewSize, inset: Inset): Camera | null => {
  const safe = { x: inset.left, y: inset.top, w: Math.max(1, view.width - inset.left - inset.right), h: Math.max(1, view.height - inset.top - inset.bottom) };
  const s = boxToScreen(camera, box);
  if (s.x >= safe.x && s.y >= safe.y && s.x + s.w <= safe.x + safe.w && s.y + s.h <= safe.y + safe.h) return null;
  const pad = Math.min(MARGIN + 8, safe.w / 4, safe.h / 4);
  const fit = fitBoardBox(box, { width: safe.w, height: safe.h }, { padding: pad, maxScale: Math.min(1, camera.scale) });
  return clampBoardCamera({ x: fit.x + safe.x, y: fit.y + safe.y, scale: fit.scale });
};
