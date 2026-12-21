// What a paste on the board becomes when the clipboard holds files and words together (pure, no DOM).
//
// Desktop Excel, LibreOffice and Numbers put copied cells on the clipboard three ways at once: tab-separated text, an
// HTML table and a picture of the cells. The cells are what the user copied, so they win over the picture:
// - two or more cells (tab-separated text, or an HTML table) make a table;
// - one cell is pasted as text (a single word is text, not a one-cell table or a picture of it);
// - no cells: the files are uploaded (a screenshot, copied pictures, a picture with its file name as text).
// Without files nothing changes here: the text paste already makes a table of tab-separated text.
//
// The HTML is read as text by a small scanner, never parsed into a document: only the words of `td` and `th` cells
// come out, entities decoded, and `script`, `style` and comments are skipped whole. No markup reaches the page.

import type { BoardOp } from '../../../../shared/board/schema.ts';
import { looksLikeTsv, parseTsv, type TableGrid } from '../../../../shared/board/table/tsv.ts';

export type PasteChoice = { kind: 'table'; grid: TableGrid } | { kind: 'text'; text: string } | { kind: 'files' } | { kind: 'other' };

/** HTML read at most (a table at its caps is far smaller). */
const HTML_READ_MAX = 4_000_000;

const NAMED: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

const decode = (text: string): string =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (whole, name: string) => {
    const lower = name.toLowerCase();
    if (lower.startsWith('#x') || lower.startsWith('#')) {
      const code = lower.startsWith('#x') ? Number.parseInt(lower.slice(2), 16) : Number.parseInt(lower.slice(1), 10);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : '';
    }
    return NAMED[lower] ?? whole;
  });

/** A cell's text: runs of white space as one space (a no-break space kept), trimmed. */
const cellWords = (raw: string): string => decode(raw.replace(/[ \t\r\n\f]+/g, ' ')).trim();

/** A spreadsheet cell's TSV form, quoted when it holds a tab, a line break or a quote. */
const tsvCell = (text: string): string => (/[\t\n\r"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);

/**
 * The first HTML table's cells as a grid, or null when there is none (or it has no cell). `colspan` keeps the columns
 * lined up with empty cells. The caps are the table's own (through the TSV reader).
 */
export const htmlTableGrid = (html: string): TableGrid | null => {
  const source = html.length > HTML_READ_MAX ? html.slice(0, HTML_READ_MAX) : html;
  const start = source.search(/<table[\s>]/i);
  if (start === -1) return null;
  const rows: string[][] = [];
  let row: string[] | null = null;
  let cell: { text: string; span: number } | null = null;
  const closeCell = (): void => {
    if (cell === null || row === null) return;
    row.push(cellWords(cell.text));
    for (let n = 1; n < cell.span; n += 1) row.push('');
    cell = null;
  };
  const closeRow = (): void => {
    closeCell();
    if (row !== null && row.length > 0) rows.push(row);
    row = null;
  };
  const tag = /<!--[\s\S]*?(?:-->|$)|<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)|<(\/?)([a-z][a-z0-9]*)\b([^>]*)>/gi;
  let at = start;
  tag.lastIndex = start;
  for (let found = tag.exec(source); found !== null; found = tag.exec(source)) {
    if (cell !== null) cell.text += source.slice(at, found.index);
    at = found.index + found[0].length;
    const name = (found[3] ?? '').toLowerCase();
    if (name === '') continue;
    const closing = found[2] === '/';
    if (name === 'table' && closing) break;
    if (name === 'tr') {
      closeRow();
      if (!closing) row = [];
    } else if (name === 'td' || name === 'th') {
      closeCell();
      if (!closing) {
        if (row === null) row = [];
        const span = /\bcolspan\s*=\s*["']?(\d+)/i.exec(found[4] ?? '');
        cell = { text: '', span: Math.max(1, Math.min(30, Number(span?.[1] ?? '1') || 1)) };
      }
    } else if (name === 'br' && cell !== null) cell.text += ' ';
  }
  closeRow();
  if (rows.length === 0) return null;
  return parseTsv(`${rows.map((one) => one.map(tsvCell).join('\t')).join('\n')}\n`);
};

const cellCount = (grid: TableGrid): number => grid.rows.reduce((sum, row) => sum + row.length, 0);

/** What a paste with `files` files and these words becomes (see the head of this file). */
export const pasteChoice = (clip: { plain: string; html: string; files: number }): PasteChoice => {
  if (clip.files === 0) return { kind: 'other' };
  const fromHtml = clip.html.includes('<') ? htmlTableGrid(clip.html) : null;
  if (looksLikeTsv(clip.plain)) {
    const grid = parseTsv(clip.plain);
    if (cellCount(grid) >= 2) return { kind: 'table', grid };
  }
  if (fromHtml !== null) {
    if (cellCount(fromHtml) >= 2) return { kind: 'table', grid: fromHtml };
    const words = clip.plain.trim() !== '' ? clip.plain.replace(/\r?\n$/, '').trim() : (fromHtml.rows[0]?.[0] ?? '');
    return { kind: 'text', text: words };
  }
  return { kind: 'files' };
};

/** `assets/name-2.ext`, `-3` and so on: the first path `has` does not know. */
const freeRel = (rel: string, has: (rel: string) => boolean): string => {
  const dot = rel.lastIndexOf('.');
  const stem = dot > rel.lastIndexOf('/') ? rel.slice(0, dot) : rel;
  const ext = dot > rel.lastIndexOf('/') ? rel.slice(dot) : '';
  for (let n = 2; n < 10_000; n += 1) {
    const next = `${stem}-${n}${ext}`;
    if (!has(next)) return next;
  }
  return rel;
};

/**
 * The paste's ops with each picture’s and video’s file pointed at its copy in this board (`brought`: the other board’s
 * path to this board’s). A file that could not be brought (`missing`) keeps its path when this board has no file
 * there, so it shows as missing; when this board has a different file under that name, it gets a path no file has,
 * so it never shows that file instead.
 */
export const retargetMedia = (ops: readonly BoardOp[], brought: ReadonlyMap<string, string>, missing: ReadonlySet<string>, has: (rel: string) => boolean): BoardOp[] => {
  const kept = new Map<string, string>();
  const target = (rel: string): string => {
    const moved = brought.get(rel);
    if (moved !== undefined) return moved;
    if (!missing.has(rel) || !has(rel)) return rel;
    const free = kept.get(rel) ?? freeRel(rel, has);
    kept.set(rel, free);
    return free;
  };
  return ops.map((op) => {
    if (op.op !== 'add' || (op.item.type !== 'image' && op.item.type !== 'video') || typeof op.item.src !== 'string') return op;
    const src = target(op.item.src);
    return src === op.item.src ? op : { ...op, item: { ...op.item, src } };
  });
};

/** Said when some files of a paste from another board could not be brought; null when all came. */
export const notBroughtSentence = (names: readonly string[]): string | null => {
  if (names.length === 0) return null;
  const shown = names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more files`] : [...names];
  const list = shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
  return `${list} couldn’t be brought from the other board, so ${names.length === 1 ? 'it shows' : 'they show'} as missing.`;
};
