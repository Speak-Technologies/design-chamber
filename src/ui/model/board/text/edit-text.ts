// Typing into the run model (WB AD-15). The editor's input field holds the plain text (blocks joined with "\n", the
// same string `runsToPlain` gives); each change the browser makes is read as one replaced range (`diffText`) and
// applied to the rich value here (`replaceRange`), so marks, block types and unknown keys survive typing. What is
// typed takes the marks of the character before it (never a link or a mention), or the marks the user switched on
// at the caret. Every inserted string is cleaned (`cleanText`: controls and bidi characters out) and the value is
// held to the caps (`clipRuns`). Pure.

import { BOARD_RUNS_MAX, BOARD_TEXT_MAX } from '../../../../shared/limits.ts';
import { cleanText, clipRuns, fromBlocks, runsToPlain, toBlocks, type RichMark } from '../../../../shared/board/rich-text.ts';
import type { BoardRichBlock, BoardRichRun, RichText } from '../../../../shared/board/schema.ts';

export type Marks = Partial<Record<RichMark, true>>;
export type Range = { start: number; end: number };

const MARK_KEYS: readonly RichMark[] = ['b', 'i', 'u', 's', 'code'];

const isHigh = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
const isLow = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

/** `at` moved off the middle of a surrogate pair (to its start). */
export const safeAt = (text: string, at: number): number => {
  const n = Math.max(0, Math.min(text.length, Number.isFinite(at) ? Math.trunc(at) : 0));
  return n > 0 && n < text.length && isHigh(text.charCodeAt(n - 1)) && isLow(text.charCodeAt(n)) ? n - 1 : n;
};

export type TextChange = { start: number; removed: number; inserted: string };

/**
 * The one range that changed from `before` to `after`, with the caret after the change at `caret` (it ends there for
 * typing, starts there for a forward delete). Ties between equal characters resolve towards the caret, so typing an
 * "a" before another "a" is read as an insert at the caret. Never splits a surrogate pair.
 */
export const diffText = (before: string, after: string, caret: number): TextChange | null => {
  if (before === after) return null;
  const c = Math.max(0, Math.min(after.length, caret));
  let start = 0;
  // What was typed ends at the caret, so it starts no later than the caret less what the value grew by.
  const maxStart = Math.max(0, Math.min(before.length, after.length, c - Math.max(0, after.length - before.length)));
  while (start < maxStart && before.charCodeAt(start) === after.charCodeAt(start)) start += 1;
  let endA = before.length;
  let endB = after.length;
  while (endA > start && endB > Math.max(start, c) && before.charCodeAt(endA - 1) === after.charCodeAt(endB - 1)) {
    endA -= 1;
    endB -= 1;
  }
  // Keep pairs whole on both sides of the change.
  if (start > 0 && isLow(after.charCodeAt(start)) && isHigh(after.charCodeAt(start - 1))) start -= 1;
  if (endB < after.length && isLow(after.charCodeAt(endB)) && isHigh(after.charCodeAt(endB - 1))) {
    endB += 1;
    endA += 1;
  }
  return { start, removed: Math.max(0, endA - start), inserted: after.slice(start, endB) };
};

// ---- runs ----

const runsOf = (block: BoardRichBlock): BoardRichRun[] => (Array.isArray(block.runs) ? block.runs.filter((run) => typeof run.t === 'string') : []);
const blockLength = (block: BoardRichBlock): number => runsOf(block).reduce((sum, run) => sum + run.t.length, 0);

const marksKey = (run: BoardRichRun): string =>
  JSON.stringify(
    Object.keys(run)
      .filter((key) => key !== 't')
      .sort()
      .map((key) => [key, run[key]]),
  );

const normalize = (runs: readonly BoardRichRun[]): BoardRichRun[] => {
  const out: BoardRichRun[] = [];
  for (const run of runs) {
    if (run.t === '') continue;
    const last = out[out.length - 1];
    if (last !== undefined && marksKey(last) === marksKey(run)) out[out.length - 1] = { ...last, t: last.t + run.t };
    else out.push(run);
  }
  return out;
};

/** The runs of [from, to) of a block's runs, cut at the edges (keys kept on both halves). */
const sliceRuns = (runs: readonly BoardRichRun[], from: number, to: number): BoardRichRun[] => {
  const out: BoardRichRun[] = [];
  let at = 0;
  for (const run of runs) {
    const s = at;
    const e = at + run.t.length;
    at = e;
    if (e <= from || s >= to) continue;
    out.push({ ...run, t: run.t.slice(Math.max(0, from - s), Math.min(run.t.length, to - s)) });
  }
  return out;
};

/** The marks of the character before `local` in a block (the first character's at the start of a block). */
const marksIn = (runs: readonly BoardRichRun[], local: number): Marks => {
  let at = 0;
  let found: BoardRichRun | undefined;
  for (const run of runs) {
    if (run.t.length === 0) continue;
    if (local === 0) {
      found = run;
      break;
    }
    if (local > at && local <= at + run.t.length) {
      found = run;
      break;
    }
    at += run.t.length;
  }
  const out: Marks = {};
  if (found === undefined) return out;
  for (const key of MARK_KEYS) if (found[key] === true) out[key] = true;
  return out;
};

/** Where `offset` of the whole value falls: the block and the offset inside it. */
const locate = (blocks: readonly BoardRichBlock[], offset: number): { index: number; local: number } => {
  let at = 0;
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];
    const length = block === undefined ? 0 : blockLength(block);
    if (offset <= at + length) return { index, local: Math.max(0, offset - at) };
    at += length + 1;
  }
  const last = blocks.length - 1;
  const block = blocks[last];
  return { index: Math.max(0, last), local: block === undefined ? 0 : blockLength(block) };
};

/** The marks typing at `offset` would take: those of the character before it, never a link or a mention. */
export const marksAt = (text: RichText, offset: number): Marks => {
  const blocks = toBlocks(text);
  if (blocks.length === 0) return {};
  const { index, local } = locate(blocks, offset);
  const block = blocks[index];
  return block === undefined ? {} : marksIn(runsOf(block), local);
};

/** A new block made by a line break inside `like`: the same list type (a checklist item starts unchecked), no unknown keys. */
const splitBlock = (like: BoardRichBlock): BoardRichBlock => {
  const next: BoardRichBlock = { type: like.type, runs: [] };
  if (like.type === 'check') next.checked = false;
  if (typeof like.indent === 'number' && like.type !== 'p') next.indent = like.indent;
  return next;
};

/**
 * `range` of the value replaced by `inserted` (cleaned first), which takes `marks`. A "\n" in `inserted` starts a new
 * block of the same type as the one it splits. Blocks the range spans are joined into the first one.
 */
export const replaceRange = (text: RichText, range: Range, inserted: string, marks: Marks): RichText => {
  const blocks = toBlocks(text);
  if (blocks.length === 0) blocks.push({ type: 'p', runs: [] });
  const plain = runsToPlain(text);
  const a = safeAt(plain, Math.min(range.start, range.end));
  const b = safeAt(plain, Math.max(range.start, range.end));
  const from = locate(blocks, a);
  const to = locate(blocks, b);
  const first = blocks[from.index] ?? { type: 'p', runs: [] };
  const last = blocks[to.index] ?? first;
  const head = sliceRuns(runsOf(first), 0, from.local);
  const tail = sliceRuns(runsOf(last), to.local, Number.MAX_SAFE_INTEGER);
  const pieces = cleanText(inserted).split('\n');
  const run = (t: string): BoardRichRun => ({ t, ...marks });
  const made: BoardRichBlock[] = [];
  pieces.forEach((piece, n) => {
    const shape = n === 0 ? first : splitBlock(first);
    const before = n === 0 ? head : [];
    const after = n === pieces.length - 1 ? tail : [];
    made.push({ ...shape, runs: normalize([...before, run(piece), ...after]) });
  });
  const next = [...blocks.slice(0, from.index), ...made, ...blocks.slice(to.index + 1)];
  return fromBlocks(next, text);
};

/** A typed change applied: the changed range from `diffText`, the marks typing takes at its start (or `pending`). */
export const applyChange = (text: RichText, change: TextChange, pending: Marks | null): RichText => {
  const marks = pending ?? marksAt(text, change.start);
  return replaceRange(text, { start: change.start, end: change.start + change.removed }, change.inserted, change.inserted === '' ? {} : marks);
};

/** The block a caret is in: its index and type (for Enter on an empty list item, and the list buttons). */
export const blockAt = (text: RichText, offset: number): { index: number; block: BoardRichBlock | null; empty: boolean } => {
  const blocks = toBlocks(text);
  const { index } = locate(blocks, offset);
  const block = blocks[index] ?? null;
  return { index, block, empty: block === null || blockLength(block) === 0 };
};

/** The block at `index` turned into a paragraph (Enter or Backspace on an empty list item ends the list). */
export const endListAt = (text: RichText, index: number): RichText => {
  const blocks = toBlocks(text);
  const block = blocks[index];
  if (block === undefined || block.type === 'p') return text;
  const next = blocks.slice();
  next[index] = { type: 'p', runs: runsOf(block) };
  return fromBlocks(next, text);
};

export type Capped = { text: RichText; clipped: boolean };

/** The value held to the caps: at most `BOARD_TEXT_MAX` characters and `BOARD_RUNS_MAX` runs. */
export const capText = (text: RichText, max: number = BOARD_TEXT_MAX): Capped => {
  const clipped = clipRuns(text, max, BOARD_RUNS_MAX);
  return { text: clipped, clipped: clipped !== text && JSON.stringify(clipped) !== JSON.stringify(text) };
};

/** A one-line value (a section title, a connector label): cleaned, line breaks as spaces, at most `max` characters. */
export const capLine = (value: string, max: number): { text: string; clipped: boolean } => {
  const flat = cleanText(value).replace(/[\r\n\t]+/g, ' ');
  if (flat.length <= max) return { text: flat, clipped: false };
  return { text: flat.slice(0, safeAt(flat, max)), clipped: true };
};

/** True when the value has no text at all (only empty paragraphs). */
export const isBlank = (text: RichText | undefined): boolean => text === undefined || runsToPlain(text).trim() === '';

/** The marks every character of a range has (a collapsed range: the marks typing there takes). */
export const marksOver = (text: RichText, range: Range): Marks => {
  if (range.start === range.end) return marksAt(text, range.start);
  const blocks = toBlocks(text);
  const out: Marks = { b: true, i: true, u: true, s: true, code: true };
  let any = false;
  let at = 0;
  for (const block of blocks) {
    for (const run of runsOf(block)) {
      const s = at;
      at += run.t.length;
      if (at <= range.start || s >= range.end || run.t.length === 0) continue;
      any = true;
      for (const key of MARK_KEYS) if (run[key] !== true) delete out[key];
    }
    at += 1;
  }
  return any ? out : {};
};

/** The link on the character before `offset`, when it has one. */
export const linkAt = (text: RichText, offset: number): string | null => {
  const blocks = toBlocks(text);
  const { index, local } = locate(blocks, offset);
  let at = 0;
  for (const run of runsOf(blocks[index] ?? { type: 'p', runs: [] })) {
    if (local > at && local <= at + run.t.length) return typeof run.link === 'string' ? run.link : null;
    at += run.t.length;
  }
  return null;
};
