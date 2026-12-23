// Note text on the wall (AD-C6): the agent's words in a note, sticky, section title or arrow label,
// parsed into DATA, never HTML. The host builds what it shows with `createElement` and `textContent`
// only, so a `<script>` in a note is a run of ordinary characters, and the only thing that can ever
// become a link is an address `noteLinkUrl` accepts (http or https, with a host).
//
// The grammar is small on purpose: paragraphs (a line break inside one is a `break` run), short flat
// lists (`- `, `* `, `+ `, `1. `, `1) `), and inside a line `**bold**`, `__bold__`, `*italic*`,
// `_italic_`, `` `code` `` and `[text](https://address)`. Anything else, HTML included, is text.
//
// Bounds: the source is cut to `NOTE_PARSE_MAX` characters before any work, so a 100 KB string costs
// the same as a 2 000 character one; at most `NOTE_BLOCKS_MAX` blocks, `NOTE_LIST_ITEMS_MAX` items in
// a list and `NOTE_RUNS_MAX` runs in all (past a cap the rest is dropped and `truncated` is true).
// Nesting is flat by construction: no nested lists, emphasis is two flags (bold, italic) and not a
// stack, code and link text hold no further markup. No recursion anywhere. Control, invisible and
// bidi characters are stripped (the layout reader's own rule), as are lone surrogates.

import { FLOW_NAME_FORBIDDEN } from './design-json.ts';
import { NOTE_TEXT_MAX } from './limits.ts';
import { noteLinkUrl } from './markdown-link.ts';
import type { NoteSize } from './types.ts';

export const NOTE_PARSE_MAX = NOTE_TEXT_MAX;
export const NOTE_BLOCKS_MAX = 40;
export const NOTE_LIST_ITEMS_MAX = 20;
export const NOTE_RUNS_MAX = 300;
/** The longest link text kept; a longer one is cut. */
export const NOTE_LINK_TEXT_MAX = 200;

export type NoteRun =
  | { kind: 'text'; text: string; bold?: true; italic?: true }
  | { kind: 'code'; text: string }
  | { kind: 'link'; text: string; url: string }
  | { kind: 'break' };

export type NoteBlock =
  | { kind: 'paragraph'; runs: NoteRun[] }
  | { kind: 'list'; ordered: boolean; items: NoteRun[][] };

export type NoteTree = { blocks: NoteBlock[]; truncated: boolean };

const FORBIDDEN = new RegExp(FLOW_NAME_FORBIDDEN.source, 'gu');
const LINE_ENDINGS = new RegExp('\\r\\n?|[\\u2028\\u2029\\u0085]', 'g');
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/** Line endings normalised, tabs to spaces, every control, invisible and bidi character and lone surrogate removed (the line break stays). */
export const cleanNoteText = (text: string): string =>
  text
    .replace(LINE_ENDINGS, '\n')
    .split('\n')
    .map((line) => line.replace(/\t/g, ' ').replace(LONE_SURROGATE, '').replace(FORBIDDEN, ''))
    .join('\n');

const LIST_ITEM = /^ {0,3}(?:([-*+])|(\d{1,9})[.)]) {1,4}(\S.*)$/;
const isWordChar = (ch: string | undefined): boolean => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

type Budget = { runs: number; truncated: boolean };

/** The runs of one line. Linear in the line: a closer that is missing once is remembered as missing. */
const parseInline = (line: string, budget: Budget): NoteRun[] => {
  const runs: NoteRun[] = [];
  let bold = false;
  let italic = false;
  let buffer = '';
  const missing = new Set<string>();

  const room = (): boolean => {
    if (budget.runs >= NOTE_RUNS_MAX) {
      budget.truncated = true;
      return false;
    }
    return true;
  };
  const push = (run: NoteRun): void => {
    if (room()) {
      runs.push(run);
      budget.runs += 1;
    }
  };
  const flush = (): void => {
    if (buffer === '') return;
    const run: NoteRun = { kind: 'text', text: buffer };
    if (bold) run.bold = true;
    if (italic) run.italic = true;
    buffer = '';
    push(run);
  };
  const find = (needle: string, from: number): number => {
    if (missing.has(needle)) return -1;
    const at = line.indexOf(needle, from);
    if (at === -1) missing.add(needle);
    return at;
  };

  let i = 0;
  while (i < line.length) {
    if (budget.runs >= NOTE_RUNS_MAX) {
      budget.truncated = true;
      break;
    }
    const ch = line[i] ?? '';
    const next = line[i + 1];

    if (ch === '`') {
      const end = find('`', i + 1);
      if (end > i + 1) {
        flush();
        push({ kind: 'code', text: line.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    } else if (ch === '[') {
      const close = find('](', i + 1);
      const end = close === -1 ? -1 : find(')', close + 2);
      if (close > i + 1 && end > close + 2) {
        const url = noteLinkUrl(line.slice(close + 2, end));
        if (url !== null) {
          flush();
          push({ kind: 'link', text: line.slice(i + 1, close).slice(0, NOTE_LINK_TEXT_MAX), url });
          i = end + 1;
          continue;
        }
      }
    } else if ((ch === '*' || ch === '_') && next === ch) {
      const flagOn: boolean = bold;
      const opens = !flagOn && line[i + 2] !== undefined && line[i + 2] !== ' ' && (ch === '*' || !isWordChar(line[i - 1]));
      const closes = flagOn && line[i - 1] !== ' ' && (ch === '*' || !isWordChar(line[i + 2]));
      if (closes || (opens && find(ch + ch, i + 2) > i + 2)) {
        flush();
        bold = !flagOn;
        i += 2;
        continue;
      }
      buffer += ch + ch;
      i += 2;
      continue;
    } else if (ch === '*' || ch === '_') {
      const opens = !italic && next !== undefined && next !== ' ' && next !== ch && (ch === '*' || !isWordChar(line[i - 1]));
      const closes = italic && line[i - 1] !== ' ' && (ch === '*' || !isWordChar(next));
      if (closes || (opens && find(ch, i + 1) > i + 1)) {
        flush();
        italic = !italic;
        i += 1;
        continue;
      }
    }
    buffer += ch;
    i += 1;
  }
  flush();
  return runs;
};

/** Paragraph lines joined by `break` runs. */
const paragraphRuns = (lines: string[], budget: Budget): NoteRun[] => {
  const runs: NoteRun[] = [];
  lines.forEach((line, index) => {
    if (index > 0 && budget.runs < NOTE_RUNS_MAX) {
      runs.push({ kind: 'break' });
      budget.runs += 1;
    }
    runs.push(...parseInline(line.trim(), budget));
  });
  return runs;
};

/** A note's text as a block tree: data only, bounded, never HTML. `text` that is not a string gives no blocks. */
export const parseNoteText = (text: string): NoteTree => {
  const tree: NoteTree = { blocks: [], truncated: false };
  if (typeof text !== 'string') return tree;
  if (text.length > NOTE_PARSE_MAX) tree.truncated = true;
  const lines = cleanNoteText(text.slice(0, NOTE_PARSE_MAX)).split('\n');
  const budget: Budget = { runs: 0, truncated: false };

  let para: string[] = [];
  let list: { ordered: boolean; items: NoteRun[][] } | null = null;

  const room = (): boolean => {
    if (tree.blocks.length >= NOTE_BLOCKS_MAX) {
      tree.truncated = true;
      return false;
    }
    return true;
  };
  const endPara = (): void => {
    if (para.length > 0 && room()) tree.blocks.push({ kind: 'paragraph', runs: paragraphRuns(para, budget) });
    para = [];
  };
  const endList = (): void => {
    if (list !== null && room()) tree.blocks.push({ kind: 'list', ordered: list.ordered, items: list.items });
    list = null;
  };

  for (const line of lines) {
    if (tree.blocks.length >= NOTE_BLOCKS_MAX || budget.runs >= NOTE_RUNS_MAX) {
      tree.truncated = true;
      break;
    }
    if (line.trim() === '') {
      endPara();
      endList();
      continue;
    }
    const item = LIST_ITEM.exec(line);
    if (item !== null) {
      endPara();
      const ordered = item[2] !== undefined;
      if (list !== null && list.ordered !== ordered) endList();
      list ??= { ordered, items: [] };
      if (list.items.length < NOTE_LIST_ITEMS_MAX) {
        list.items.push(parseInline((item[3] ?? '').trim(), budget));
      } else tree.truncated = true;
      continue;
    }
    endList();
    para.push(line);
  }
  endPara();
  endList();
  if (budget.truncated) tree.truncated = true;
  return tree;
};

/** A note's text on the wall, world px: a sticky's is a share of its width, a note's follows its size. */
export const NOTE_SIZE_PX: Readonly<Record<NoteSize, number>> = { h1: 64, h2: 48, h3: 36, body: 28 };
export const STICKY_TEXT_SHARE = 0.09;
export const stickyTextPx = (width: number): number => Math.max(12, Math.round(width * STICKY_TEXT_SHARE));

const runWords = (runs: readonly NoteRun[]): string => runs.map((run) => (run.kind === 'break' ? '\n' : run.text)).join('');
/** The words of a note as they read, without the marks that format them: a line per paragraph, list item and line break. */
export const notePlainText = (text: string): string =>
  parseNoteText(text).blocks.map((block) => (block.kind === 'paragraph' ? runWords(block.runs) : block.items.map((item, index) => `${block.ordered ? `${index + 1}.` : '\u2022'} ${runWords(item)}`).join('\n'))).join('\n');
