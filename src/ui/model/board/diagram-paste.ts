// A diagram or outline pasted or dropped on a board (requirement spec "Import"; technical AD-24, W9). Pure: what a
// text looks like, the choices it gets, and what it becomes. The reading and the laying out are the importer's
// (src/shared/board/import, the same code `dc board <board> import` runs); nothing here parses a diagram again.
//
// Ordinary words must stay ordinary words, so this is stricter than the importer: a paste is offered only when it
// has the shape of a diagram (a real header and something under it) or of an outline (two or more headings or
// bullets that outweigh the plain lines). Anything else pastes as it always did.

import { BOARD_PASTE_LINES_MAX } from '../../../guest/whiteboard/clipboard.ts';
import { extentOf, importSource, importText, OTHER_DIAGRAMS, type ImportResult } from '../../../shared/board/import/index.ts';
import { readOutline } from '../../../shared/board/import/outline.ts';
import type { BoardFile, BoardId, BoardItem, BoardOp, BoardPage } from '../../../shared/board/schema.ts';
import { BOARD_COORD_MAX, BOARD_MERMAID_CHARS_MAX, BOARD_TEXT_MAX } from '../../../shared/limits.ts';
import type { Box, Point } from './geometry.ts';

export type DiagramKind = 'flowchart' | 'mindmap' | 'outline';
/** `unsupported`: a Mermaid diagram of a kind the board can't draw. */
export type DiagramOffer = DiagramKind | 'unsupported';
export type DiagramChoice = 'shapes' | 'mindmap' | 'stickies' | 'text';

/** The ways each kind can go on the board, the best first; the words as they are always come last. */
export const DIAGRAM_CHOICES: Readonly<Record<DiagramKind, readonly DiagramChoice[]>> = Object.freeze({
  flowchart: Object.freeze(['shapes', 'text'] as const),
  mindmap: Object.freeze(['mindmap', 'text'] as const),
  outline: Object.freeze(['mindmap', 'stickies', 'text'] as const),
});

export const DIAGRAM_WORDS: Readonly<Record<DiagramKind, string>> = Object.freeze({
  flowchart: 'This looks like a flowchart',
  mindmap: 'This looks like a mind map',
  outline: 'This looks like an outline',
});

export const CHOICE_WORDS: Readonly<Record<DiagramChoice, string>> = Object.freeze({
  shapes: 'Add as shapes and links',
  mindmap: 'Add as a mind map',
  stickies: 'Add as stickies in sections',
  text: 'Keep as text',
});

export const DIAGRAM_READ_ONLY = 'This board can’t be changed, so nothing was pasted.';
export const KEPT_AS_STICKY = 'It went on as a sticky note instead.';
export const TEXT_CUT = `Not all of that text fitted. A sticky note holds ${BOARD_TEXT_MAX.toLocaleString('en-US')} characters and one paste makes up to ${BOARD_PASTE_LINES_MAX} notes; your copy still has it all.`;

export const emptyFile = (name: string): string => `${name} is empty.`;
export const notADiagramFile = (name: string): string => `${name} has no diagram or outline in it, so nothing was added. A list with - or # makes one.`;
export const oneAtATime = (left: number): string => `One diagram or outline goes on at a time, so ${left === 1 ? 'the other file wasn’t' : `the other ${left} files weren’t`} added.`;

/** A file the importer reads, by its name. */
export const isDiagramFile = (name: string): boolean => /\.(mmd|mermaid|md|markdown)$/i.test(name);
/** A `.mmd` file says what it is: it goes straight on the board, with no menu. */
export const isMermaidFile = (name: string): boolean => /\.(mmd|mermaid)$/i.test(name);

// ---- detection ----

/** Words that start sentences as well as diagrams: these need a second line that only a diagram would have. */
const EVERYDAY_WORDS: ReadonlySet<string> = new Set(['journey', 'gantt', 'pie', 'timeline', 'kanban']);
const DIRECTIONS: ReadonlySet<string> = new Set(['TD', 'TB', 'BT', 'LR', 'RL']);
/** `graph`, `flowchart LR`, `graph TD; a-->b`. A direction is short, so "graph of sales" is not a header. */
const FLOW_HEADER = /^(?:graph|flowchart)(?:[ \t]+([^ \t;]{1,3}))?[ \t]*(;.*)?$/;
const LINK = /--[->.]|-\.-|==>|===|[A-Za-z0-9_][[({]/;

/** The header line of a Mermaid text and the lines under it, past blank lines, comments, settings and front matter. */
const headerOf = (text: string): { header: string; body: string[] } => {
  const lines = text.split('\n');
  const skip = (from: number): number => {
    let at = from;
    while (at < lines.length && ((lines[at] as string).trim() === '' || (lines[at] as string).trim().startsWith('%%'))) at += 1;
    return at;
  };
  let at = skip(0);
  if (lines[at]?.trim() === '---') {
    const close = lines.findIndex((line, n) => n > at && line.trim() === '---');
    if (close !== -1) at = skip(close + 1);
  }
  return { header: (lines[at] ?? '').trim(), body: lines.slice(at + 1).filter((line) => line.trim() !== '' && !line.trim().startsWith('%%')) };
};

const mermaidOffer = (text: string): DiagramOffer | null => {
  const { header, body } = headerOf(text);
  const flow = FLOW_HEADER.exec(header);
  if (flow !== null) {
    const [, direction, rest] = flow;
    const content = rest === undefined ? body : [rest.slice(1), ...body];
    if (content.every((line) => line.trim() === '')) return null;
    // A direction nobody has ("graph XY") is still a diagram when it has links: the importer says what is wrong.
    return (direction !== undefined && DIRECTIONS.has(direction)) || content.some((line) => LINK.test(line)) ? 'flowchart' : null;
  }
  const indented = body.some((line) => /^[ \t]/.test(line));
  if (header === 'mindmap') return indented ? 'mindmap' : null;
  const word = header.split(/[ \t;:]/)[0] ?? '';
  if (!OTHER_DIAGRAMS.has(word) || body.length === 0) return null;
  if (!EVERYDAY_WORDS.has(word)) return header.length <= word.length + 4 ? 'unsupported' : null;
  const mermaidLike = indented || body.some((line) => /^(?:title|section|dateFormat)[ \t]|^"/.test(line));
  return (header === word || /^pie (?:showData|title )/.test(header)) && mermaidLike ? 'unsupported' : null;
};

/** What a pasted text looks like, or null for ordinary words. Reads at most what the importer would take. */
export const detectDiagram = (input: string): DiagramOffer | null => {
  const text = importSource(input.slice(0, BOARD_MERMAID_CHARS_MAX + 1));
  if (text === '') return null;
  const mermaid = mermaidOffer(text);
  if (mermaid !== null) return mermaid;
  // A tab after the first word splits cells: that is a spreadsheet range, not a list.
  // Line by line: one pattern over the whole text would be quadratic on a long line.
  if (text.split('\n').some((line) => line.trimStart().includes('\t'))) return null;
  const outline = readOutline(text);
  return outline.ok && outline.marks >= 2 && outline.prose * 2 <= outline.marks ? 'outline' : null;
};

// ---- what it becomes ----

/** Kept clear round a diagram that goes where it was pasted. */
const CLEAR = 24;

const union = (boxes: readonly Box[]): Box | null => {
  if (boxes.length === 0) return null;
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return { x, y, w: Math.max(...boxes.map((box) => box.x + box.w)) - x, h: Math.max(...boxes.map((box) => box.y + box.h)) - y };
};

const boxesOf = (items: readonly BoardItem[]): Box[] => items.flatMap((item) => extentOf(item) ?? []);

/** The box round everything the ops add, or null when they add nothing with a place. */
export const addedBounds = (ops: readonly BoardOp[]): Box | null => union(boxesOf(ops.flatMap((op) => (op.op === 'add' ? [op.item as unknown as BoardItem] : []))));

/**
 * The new items moved so their middle is on `at`, when that is empty board. Over something that is there they stay
 * where the importer put them, under everything, so a paste never buries the user's work.
 */
const placedAt = (ops: BoardOp[], page: BoardPage, at: Point): BoardOp[] => {
  const whole = addedBounds(ops);
  if (whole === null) return ops;
  const dx = Math.round(at.x - (whole.x + whole.w / 2));
  const dy = Math.round(at.y - (whole.y + whole.h / 2));
  const target = { x: whole.x + dx - CLEAR, y: whole.y + dy - CLEAR, w: whole.w + CLEAR * 2, h: whole.h + CLEAR * 2 };
  if ([target.x, target.y, target.x + target.w, target.y + target.h].some((edge) => Math.abs(edge) > BOARD_COORD_MAX)) return ops;
  const taken = boxesOf(page.items).some((box) => box.x < target.x + target.w && target.x < box.x + box.w && box.y < target.y + target.h && target.y < box.y + box.h);
  if (taken) return ops;
  return ops.map((op) => {
    if (op.op !== 'add') return op;
    const { x, y } = op.item;
    return typeof x === 'number' && typeof y === 'number' ? { ...op, item: { ...op.item, x: x + dx, y: y + dy } } : op;
  });
};

/** The `add` ops for one choice, placed at `at` where there is room, or the importer's sentence saying why not. */
export const buildDiagram = (board: BoardFile, pageId: BoardId, text: string, choice: Exclude<DiagramChoice, 'text'>, at: Point): ImportResult => {
  const result = importText(text, { board, page: pageId, outlineAs: choice === 'stickies' ? 'stickies' : 'mindmap' });
  const page = board.pages.find((each) => each.id === pageId);
  return result.ok && page !== undefined ? { ...result, ops: placedAt(result.ops, page, at) } : result;
};
