// The whiteboard's rich text model (documentation/specs/phase-4-whiteboard-technical.md AD-15): marks, blocks,
// Markdown shortcuts, plain text, clipping and the one link rule. Pure, no DOM: the text editor reads its DOM into
// this model and back, the scene builder and the parser use it, and so does the service.
//
// Offsets are UTF-16 code units in the plain text of the whole value, where blocks are joined with "\n" (the same
// string `runsToPlain` answers). An offset inside a surrogate pair is moved to the start of the pair, so no edit ever
// splits a character. Unknown keys on runs and blocks are kept: a run that is split keeps its keys on both halves, and
// two runs are merged only when every key but `t` is the same.

import { BOARD_ID_PATTERN, BOARD_RUNS_MAX, BOARD_TEXT_MAX } from '../limits.ts';
import { BOARD_RICH_BLOCK_TYPES, type BoardRichBlock, type BoardRichBlockType, type BoardRichRun, type RichText } from './schema.ts';

/** The marks a run can carry besides a link. */
export const RICH_MARKS = Object.freeze(['b', 'i', 'u', 's', 'code'] as const);
export type RichMark = (typeof RICH_MARKS)[number];

export type RichRange = { start: number; end: number };

/** The longest link the board keeps as a link; longer stays text. */
export const BOARD_LINK_MAX = 2_048;

/** Indent of a list block, 0 to this. */
export const RICH_INDENT_MAX = 4;

// ---- links (§12 item 3) ----

const PAGE_OR_ITEM_LINK = /^#(page|item):([A-Za-z0-9_-]{1,64})$/;
// Whitespace, controls and bidi characters never belong in a link the board opens.
const LINK_UNSAFE_CHARS = /[\s\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/u;

/**
 * `href` when it is a link the board may open: `#page:<id>`, `#item:<id>`, or an `http:` / `https:` address with a
 * host and no user name or password in it. Anything else (`javascript:`, `data:`, `file:`, `blob:`, relative paths,
 * hidden characters) answers null and stays text.
 */
export const safeLink = (href: unknown): string | null => {
  if (typeof href !== 'string' || href.length === 0 || href.length > BOARD_LINK_MAX) return null;
  if (LINK_UNSAFE_CHARS.test(href)) return null;
  const local = PAGE_OR_ITEM_LINK.exec(href);
  if (local !== null) return BOARD_ID_PATTERN.test(local[2] ?? '') ? href : null;
  if (!/^https?:\/\//i.test(href)) return null;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.hostname === '' || url.username !== '' || url.password !== '') return null;
  return href;
};

/** The page or item a `#page:` / `#item:` link names, else null. */
export const localLinkTarget = (href: string): { kind: 'page' | 'item'; id: string } | null => {
  const match = PAGE_OR_ITEM_LINK.exec(href);
  if (match === null) return null;
  return { kind: match[1] === 'page' ? 'page' : 'item', id: match[2] ?? '' };
};

// ---- text cleaning ----

// C0 except tab and line feed, DEL, C1, the line and paragraph separators and every bidi control.
const TEXT_CONTROLS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;
const TEXT_CONTROLS_TEST = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;

/** True when `text` holds a character `cleanText` would remove. */
export const hasTextControls = (text: string): boolean => TEXT_CONTROLS_TEST.test(text);

/** `text` without controls and bidi characters, keeping line breaks and tabs (board text is multi-line). */
export const cleanText = (text: string): string => text.replace(TEXT_CONTROLS, '');

// ---- reading ----

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const runText = (run: unknown): string => (isRecord(run) && typeof run.t === 'string' ? run.t : '');

const blockRuns = (block: unknown): unknown[] => (isRecord(block) && Array.isArray(block.runs) ? block.runs : []);

const blockText = (block: unknown): string => {
  let out = '';
  for (const run of blockRuns(block)) out += runText(run);
  return out;
};

/** The blocks of a value; a plain string is one `p` block per line. A value of the wrong shape reads as no text. */
export const toBlocks = (text: RichText | unknown): BoardRichBlock[] => {
  if (typeof text === 'string') return text.split('\n').map((line) => ({ type: 'p', runs: line === '' ? [] : [{ t: line }] }));
  if (isRecord(text) && Array.isArray(text.blocks)) return text.blocks.filter(isRecord) as BoardRichBlock[];
  return [];
};

/** The plain text: blocks joined with "\n", marks dropped. A plain string answers itself. */
export const runsToPlain = (text: RichText | unknown): string => {
  if (typeof text === 'string') return text;
  if (!isRecord(text) || !Array.isArray(text.blocks)) return '';
  const parts: string[] = [];
  for (const block of text.blocks) parts.push(blockText(block));
  return parts.join('\n');
};

/** True when the value has nothing a plain string cannot hold (every block a `p`, no marks, no extra keys). */
const isPlainShape = (blocks: readonly BoardRichBlock[]): boolean =>
  blocks.every((block) => Object.keys(block).every((key) => key === 'type' || key === 'runs') && block.type === 'p' && block.runs.every((run) => Object.keys(run).every((key) => key === 't')));

/** Back to the stored form: a plain string when nothing needs blocks, else `{ blocks }` (keeping the value's other keys). */
export const fromBlocks = (blocks: BoardRichBlock[], like?: RichText): RichText => {
  const extraKeys = isRecord(like) && Object.keys(like).some((key) => key !== 'blocks');
  if (isPlainShape(blocks) && !extraKeys) return blocks.map(blockText).join('\n');
  const rest = isRecord(like) ? Object.entries(like).filter(([key]) => key !== 'blocks') : [];
  return Object.fromEntries([['blocks', blocks], ...rest]) as RichText;
};

// ---- offsets ----

const isHigh = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
const isLow = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

/** `offset` clamped into `text` and moved off the middle of a surrogate pair. */
const safeOffset = (text: string, offset: number): number => {
  const at = Math.max(0, Math.min(text.length, Number.isFinite(offset) ? Math.trunc(offset) : 0));
  if (at > 0 && at < text.length && isHigh(text.charCodeAt(at - 1)) && isLow(text.charCodeAt(at))) return at - 1;
  return at;
};

type BlockSpan = { index: number; start: number; end: number };

/** Each block's start and end in the joined plain text. */
const spans = (blocks: readonly BoardRichBlock[]): BlockSpan[] => {
  const out: BlockSpan[] = [];
  let at = 0;
  blocks.forEach((block, index) => {
    const length = blockText(block).length;
    out.push({ index, start: at, end: at + length });
    at += length + 1;
  });
  return out;
};

const normalRange = (plain: string, range: RichRange): RichRange => {
  const a = safeOffset(plain, range.start);
  const b = safeOffset(plain, range.end);
  return a <= b ? { start: a, end: b } : { start: b, end: a };
};

/** The blocks a range touches; a collapsed range touches the block holding it. */
const touched = (blocks: readonly BoardRichBlock[], range: RichRange): BlockSpan[] => {
  const all = spans(blocks);
  if (range.start === range.end) {
    const hit = all.find((span) => range.start >= span.start && range.start <= span.end);
    return hit === undefined ? [] : [hit];
  }
  return all.filter((span) => span.end > range.start && span.start < range.end);
};

// ---- runs ----

const marksKey = (run: BoardRichRun): string =>
  JSON.stringify(
    Object.keys(run)
      .filter((key) => key !== 't')
      .sort()
      .map((key) => [key, run[key]]),
  );

/** Adjacent runs with the same keys merged, empty runs dropped. */
const normalizeRuns = (runs: readonly BoardRichRun[]): BoardRichRun[] => {
  const out: BoardRichRun[] = [];
  for (const run of runs) {
    if (run.t === '') continue;
    const last = out[out.length - 1];
    if (last !== undefined && marksKey(last) === marksKey(run)) out[out.length - 1] = { ...last, t: last.t + run.t };
    else out.push(run);
  }
  return out;
};

/** The runs split so that `from` and `to` (block-local) fall on run edges. */
const splitAt = (runs: readonly BoardRichRun[], from: number, to: number): BoardRichRun[] => {
  const out: BoardRichRun[] = [];
  let at = 0;
  for (const run of runs) {
    const t = typeof run.t === 'string' ? run.t : '';
    const cuts = [0, t.length];
    for (const cut of [from - at, to - at]) if (cut > 0 && cut < t.length) cuts.push(safeOffset(t, cut));
    const sorted = [...new Set(cuts)].sort((a, b) => a - b);
    for (let n = 0; n + 1 < sorted.length; n += 1) out.push({ ...run, t: t.slice(sorted[n], sorted[n + 1]) });
    at += t.length;
  }
  return out;
};

/** Calls `edit` on each run wholly inside [from, to) of the block, after splitting at the edges. */
const editRuns = (block: BoardRichBlock, from: number, to: number, edit: (run: BoardRichRun) => BoardRichRun): BoardRichBlock => {
  const split = splitAt(Array.isArray(block.runs) ? block.runs : [], from, to);
  let at = 0;
  const runs = split.map((run) => {
    const start = at;
    at += run.t.length;
    return start >= from && at <= to && run.t.length > 0 ? edit(run) : run;
  });
  return { ...block, runs: normalizeRuns(runs) };
};

const withoutKey = <T extends Record<string, unknown>>(value: T, key: string): T =>
  Object.fromEntries(Object.entries(value).filter(([name]) => name !== key)) as T;

const withKey = <T extends Record<string, unknown>>(value: T, key: string, next: unknown): T => {
  const entries = Object.entries(value);
  const index = entries.findIndex(([name]) => name === key);
  if (index === -1) entries.push([key, next]);
  else entries[index] = [key, next];
  return Object.fromEntries(entries) as T;
};

const mapRange = (text: RichText, range: RichRange, edit: (run: BoardRichRun) => BoardRichRun): RichText => {
  const blocks = toBlocks(text);
  const plain = runsToPlain(text);
  const { start, end } = normalRange(plain, range);
  if (start === end) return text;
  const next = blocks.slice();
  for (const span of spans(blocks)) {
    if (span.end <= start || span.start >= end) continue;
    const from = Math.max(start, span.start) - span.start;
    const to = Math.min(end, span.end) - span.start;
    const block = next[span.index];
    if (block !== undefined) next[span.index] = editRuns(block, from, to, edit);
  }
  return fromBlocks(next, text);
};

/** True when every character in the range carries `mark` (a collapsed range: never). */
export const hasMark = (text: RichText, range: RichRange, mark: RichMark): boolean => {
  const blocks = toBlocks(text);
  const { start, end } = normalRange(runsToPlain(text), range);
  if (start === end) return false;
  let any = false;
  for (const span of spans(blocks)) {
    if (span.end <= start || span.start >= end) continue;
    let at = span.start;
    for (const run of blockRuns(blocks[span.index])) {
      const t = runText(run);
      const runStart = at;
      at += t.length;
      if (at <= start || runStart >= end || t.length === 0) continue;
      any = true;
      if (!isRecord(run) || run[mark] !== true) return false;
    }
  }
  return any;
};

/** The range with `mark` set (on) or cleared (off). A collapsed range changes nothing. */
export const applyMark = (text: RichText, range: RichRange, mark: RichMark, on: boolean): RichText =>
  mapRange(text, range, (run) => (on ? withKey(run, mark, true) : withoutKey(run, mark)));

/** Ctrl/Cmd+B and friends: clear the mark when the whole range has it, else set it. */
export const toggleMark = (text: RichText, range: RichRange, mark: RichMark): RichText => applyMark(text, range, mark, !hasMark(text, range, mark));

/** The range linked to `href`, or unlinked with null. An unsafe link changes nothing and answers null. */
export const setLink = (text: RichText, range: RichRange, href: string | null): RichText | null => {
  if (href === null) return mapRange(text, range, (run) => withoutKey(run, 'link'));
  const safe = safeLink(href);
  if (safe === null) return null;
  return mapRange(text, range, (run) => withKey(run, 'link', safe));
};

// ---- blocks ----

const asType = (block: BoardRichBlock, type: BoardRichBlockType): BoardRichBlock => {
  let next = withKey(block, 'type', type);
  if (type === 'check') {
    if (typeof next.checked !== 'boolean') next = withKey(next, 'checked', false);
  } else next = withoutKey(next, 'checked');
  if (type === 'p') next = withoutKey(next, 'indent');
  return next;
};

/** The blocks the range touches turned into `type`, or back into paragraphs when they all are that type already. */
export const toggleBlock = (text: RichText, range: RichRange, type: BoardRichBlockType): RichText => {
  if (!BOARD_RICH_BLOCK_TYPES.includes(type)) return text;
  const blocks = toBlocks(text);
  const plain = runsToPlain(text);
  const hit = touched(blocks, normalRange(plain, range));
  if (hit.length === 0) return text;
  const all = hit.every((span) => blocks[span.index]?.type === type);
  const next = blocks.slice();
  for (const span of hit) {
    const block = next[span.index];
    if (block !== undefined) next[span.index] = asType(block, all ? 'p' : type);
  }
  return fromBlocks(next, text);
};

/** The indent of the touched list blocks moved by `delta`, within 0 to `RICH_INDENT_MAX`; paragraphs keep none. */
export const indentBlocks = (text: RichText, range: RichRange, delta: number): RichText => {
  const blocks = toBlocks(text);
  const hit = touched(blocks, normalRange(runsToPlain(text), range));
  const next = blocks.slice();
  let changed = false;
  for (const span of hit) {
    const block = next[span.index];
    if (block === undefined || block.type === 'p') continue;
    const current = typeof block.indent === 'number' ? block.indent : 0;
    const indent = Math.max(0, Math.min(RICH_INDENT_MAX, current + Math.trunc(delta)));
    if (indent === current) continue;
    next[span.index] = indent === 0 ? withoutKey(block, 'indent') : withKey(block, 'indent', indent);
    changed = true;
  }
  return changed ? fromBlocks(next, text) : text;
};

/** Removes block-local [from, to) from a block's runs. */
const deleteInBlock = (block: BoardRichBlock, from: number, to: number): BoardRichBlock => {
  const split = splitAt(Array.isArray(block.runs) ? block.runs : [], from, to);
  let at = 0;
  const runs = split.filter((run) => {
    const start = at;
    at += run.t.length;
    return !(start >= from && at <= to);
  });
  return { ...block, runs: normalizeRuns(runs) };
};

const BLOCK_SHORTCUTS: readonly { pattern: RegExp; type: BoardRichBlockType; checked?: boolean }[] = [
  { pattern: /^[-*] $/, type: 'li' },
  { pattern: /^\d{1,3}\. $/, type: 'oli' },
  { pattern: /^\[ ?\] $/, type: 'check', checked: false },
  { pattern: /^\[[xX]\] $/, type: 'check', checked: true },
];

const INLINE_SHORTCUTS: readonly { pattern: RegExp; mark: RichMark; fence: number }[] = [
  { pattern: /\*\*([^*\n]+)\*\*$/, mark: 'b', fence: 2 },
  { pattern: /`([^`\n]+)`$/, mark: 'code', fence: 1 },
];

/**
 * The Markdown shortcut that typing just completed at `caret`, applied: `- `, `* `, `1. `, `[] `, `[x] ` at the start of
 * a paragraph make it a list or checklist block; `**text**` and `` `text` `` right before the caret become bold and
 * code. Answers the new value and caret, or null when the text before the caret is no shortcut.
 */
export const markdownShortcut = (text: RichText, caret: number): { text: RichText; caret: number } | null => {
  const blocks = toBlocks(text);
  const plain = runsToPlain(text);
  const at = safeOffset(plain, caret);
  const span = touched(blocks, { start: at, end: at })[0];
  const block = span === undefined ? undefined : blocks[span.index];
  if (span === undefined || block === undefined) return null;
  const local = at - span.start;
  const before = blockText(block).slice(0, local);
  const like = text;
  if (block.type === 'p') {
    for (const shortcut of BLOCK_SHORTCUTS) {
      if (!shortcut.pattern.test(before)) continue;
      let next = asType(deleteInBlock(block, 0, before.length), shortcut.type);
      if (shortcut.checked !== undefined) next = withKey(next, 'checked', shortcut.checked);
      const all = blocks.slice();
      all[span.index] = next;
      return { text: fromBlocks(all, like), caret: at - before.length };
    }
  }
  for (const shortcut of INLINE_SHORTCUTS) {
    const match = shortcut.pattern.exec(before);
    if (match === null || match[1] === undefined) continue;
    const inner = match[1];
    const openAt = local - match[0].length;
    // Drop the closing fence first so the opening fence's offsets stay put.
    let next = deleteInBlock(block, local - shortcut.fence, local);
    next = deleteInBlock(next, openAt, openAt + shortcut.fence);
    next = editRuns(next, openAt, openAt + inner.length, (run) => withKey(run, shortcut.mark, true));
    const all = blocks.slice();
    all[span.index] = next;
    return { text: fromBlocks(all, like), caret: at - shortcut.fence * 2 };
  }
  return null;
};

/**
 * The value cut to at most `maxChars` characters of text and `maxRuns` runs (defaults: the board's caps), never inside
 * a surrogate pair. Line breaks between blocks count as one character each. Unchanged when it already fits.
 */
export const clipRuns = (text: RichText, maxChars: number = BOARD_TEXT_MAX, maxRuns: number = BOARD_RUNS_MAX): RichText => {
  const chars = Math.max(0, Math.trunc(maxChars));
  const runsCap = Math.max(0, Math.trunc(maxRuns));
  if (typeof text === 'string') return text.length <= chars ? text : text.slice(0, safeOffset(text, chars));
  const size = textSize(text);
  if (size.chars <= chars && size.runs <= runsCap) return text;
  const blocks = toBlocks(text);
  const out: BoardRichBlock[] = [];
  let left = chars;
  let runsLeft = runsCap;
  for (const block of blocks) {
    if (out.length > 0) {
      if (left <= 0) break;
      left -= 1;
    }
    const runs: BoardRichRun[] = [];
    for (const run of Array.isArray(block.runs) ? block.runs : []) {
      if (runsLeft <= 0 || left <= 0) break;
      const t = typeof run.t === 'string' ? run.t : '';
      const cut = t.length <= left ? t : t.slice(0, safeOffset(t, left));
      runs.push(cut === t ? run : { ...run, t: cut });
      left -= cut.length;
      runsLeft -= 1;
    }
    out.push({ ...block, runs });
    if (runsLeft <= 0 || left <= 0) break;
  }
  return fromBlocks(out, text);
};

/** Characters and runs a value holds (blocks count their joining line breaks), for the caps. */
export const textSize = (text: RichText | unknown): { chars: number; runs: number } => {
  if (typeof text === 'string') return { chars: text.length, runs: 0 };
  const blocks = toBlocks(text);
  let chars = Math.max(0, blocks.length - 1);
  let runs = 0;
  for (const block of blocks) {
    for (const run of blockRuns(block)) {
      chars += runText(run).length;
      runs += 1;
    }
  }
  return { chars, runs };
};
