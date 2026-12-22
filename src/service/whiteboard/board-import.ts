// `dc board <whiteboard> import <file>` (W9): a Mermaid flowchart or mind map, or a Markdown outline, added to a board
// page. board.json is written the way a saved change is (board-store.ts): read bounded and never through a link,
// checked by the board's own rules before and after, and put in place only while it still holds the bytes that were
// read, so a save made meanwhile is never lost.
//
// It only adds. Items the board had without a position are first saved where the board already shows them (the view
// does the same when it opens a board), so the new shapes never push them somewhere else. This is the agent's own
// change, so nothing is recorded as the user's hand edit.

import path from 'node:path';

import { boardPlain } from '../../shared/board/check-rules.ts';
import { importText } from '../../shared/board/import/index.ts';
import { applyOps } from '../../shared/board/ops.ts';
import { parseBoard } from '../../shared/board/parse.ts';
import { placeMissing, placementOps } from '../../shared/board/placement.ts';
import type { BoardFile, BoardOp } from '../../shared/board/schema.ts';
import { serializeBoard } from '../../shared/board/serialize.ts';
import { BOARD_FILE, BOARD_FILE_BYTES_MAX, BOARD_MERMAID_CHARS_MAX } from '../../shared/limits.ts';
import { ApiError } from '../http.ts';
import { replaceFileIfHashUnchanged, resolvePlainTarget } from '../paths.ts';
import { readOwnFileBounded } from '../root.ts';
import {
  BOARD_BUSY_MESSAGE,
  BOARD_LINK_MESSAGE,
  BOARD_SAVE_REFUSED_MESSAGE,
  BOARD_SAVE_TOO_LARGE_MESSAGE,
  BOARD_TOO_LARGE_MESSAGE,
  BOARD_UNREADABLE_MESSAGE,
  boardTextOf,
  readBoardFile,
} from './board-store.ts';

export const BOARD_IMPORT_CHANGED_MESSAGE = 'The board changed while this was being imported, so nothing was written; run the command again.';
export const BOARD_IMPORT_NEWER_MESSAGE = 'This board was saved by a newer Design Chamber, so nothing was imported.';

/** Pauses before trying again when another program holds the file (Windows), as a saved change does. */
const BUSY_RETRY_MS: readonly number[] = [40, 80, 120];

export type BoardImportInput = {
  /** The whiteboard's folder, already resolved inside the designs root and checked to be a whiteboard. */
  dir: string;
  slug: string;
  /** The diagram or outline, as a full path. It is only read. */
  file: string;
  /** A board page id or title; null is the first page. */
  page: string | null;
};

/** `text` is what to print; `message` is the one sentence that says why nothing was written. */
export type BoardImportResult = { ok: true; text: string } | { ok: false; message: string };

const refuse = (message: string): BoardImportResult => ({ ok: false, message });

/** A new board for a folder that has only its artifact.json yet. */
const emptyBoard = (): BoardFile => ({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_main', title: 'Page 1', items: [] }] });

const added = (ops: readonly BoardOp[]): string => {
  const count = new Map<string, number>();
  let topics = 0;
  for (const op of ops) {
    if (op.op !== 'add') continue;
    const item = op.item as unknown as { type: string; root?: unknown };
    count.set(item.type, (count.get(item.type) ?? 0) + 1);
    if (item.type === 'mindmap') topics += JSON.stringify(item.root).split('"id":').length - 1;
  }
  if (count.has('mindmap')) return `a mind map with ${topics} ${topics === 1 ? 'topic' : 'topics'}`;
  const words: [string, string, string][] = [['shape', 'shape', 'shapes'], ['section', 'section', 'sections'], ['connector', 'link', 'links']];
  return words.flatMap(([type, one, many]) => (count.has(type) ? [`${count.get(type) ?? 0} ${count.get(type) === 1 ? one : many}`] : [])).join(', ');
};

export const importIntoBoard = async (input: BoardImportInput, deps: { replaceFile?: typeof replaceFileIfHashUnchanged } = {}): Promise<BoardImportResult> => {
  const replaceFile = deps.replaceFile ?? replaceFileIfHashUnchanged;
  const name = path.basename(input.file);

  // Four bytes a character at most: the character cap itself is the importer's.
  const source = await readOwnFileBounded(input.file, BOARD_MERMAID_CHARS_MAX * 4);
  if (source.kind === 'absent') return refuse(`There is no file at ${input.file}, so nothing was imported.`);
  if (source.kind !== 'ok') return refuse(`${name} wasn't imported: it is not a plain file, or it is too big.`);

  let target: string;
  try {
    target = await resolvePlainTarget(input.dir, [BOARD_FILE], { allowAbsent: true });
  } catch (error) {
    if (error instanceof ApiError) return refuse(BOARD_LINK_MESSAGE);
    return refuse(BOARD_UNREADABLE_MESSAGE);
  }
  const read = await readBoardFile(input.dir);
  if (read.kind === 'link') return refuse(BOARD_LINK_MESSAGE);
  if (read.kind === 'too-large') return refuse(BOARD_TOO_LARGE_MESSAGE);
  if (read.kind === 'unreadable') return refuse(BOARD_UNREADABLE_MESSAGE);

  let board = emptyBoard();
  if (read.kind === 'ok') {
    const text = boardTextOf(read.bytes);
    if (text === null) return refuse('Nothing was imported because board.json is not UTF-8 text.');
    const parsed = parseBoard(text);
    if (!parsed.ok) return refuse(`Nothing was imported because board.json has a mistake to fix first: ${parsed.fatal.message}`);
    if (parsed.readOnly) return refuse(BOARD_IMPORT_NEWER_MESSAGE);
    board = parsed.board;
  }

  const page = input.page === null ? board.pages[0] : (board.pages.find((each) => each.id === input.page) ?? board.pages.find((each) => each.title === input.page));
  if (page === undefined) return refuse(input.page === null ? 'This board has no page to import onto, so nothing was imported.' : `This board has no page called "${input.page}", so nothing was imported.`);

  const placed = applyOps(board, placementOps(page, placeMissing(page)));
  if (placed.skipped.length > 0) return refuse(BOARD_SAVE_REFUSED_MESSAGE);
  const result = importText(source.text, { board: placed.board, page: page.id });
  if (!result.ok) return refuse(result.message);
  const after = applyOps(placed.board, result.ops);
  if (after.skipped.length > 0) return refuse(BOARD_SAVE_REFUSED_MESSAGE);

  const next = serializeBoard(after.board);
  const bytes = Buffer.from(next, 'utf8');
  if (bytes.byteLength > BOARD_FILE_BYTES_MAX) return refuse(BOARD_SAVE_TOO_LARGE_MESSAGE);
  // Read back by the same rules as any board file: a fatal problem and nothing is written.
  if (!parseBoard(next).ok) return refuse(BOARD_SAVE_REFUSED_MESSAGE);

  try {
    for (let attempt = 0; ; attempt += 1) {
      const outcome = await replaceFile(target, read.kind === 'ok' ? read.sha : null, bytes);
      if (outcome === 'replaced') break;
      if (outcome === 'changed') return refuse(BOARD_IMPORT_CHANGED_MESSAGE);
      const pause = BUSY_RETRY_MS[attempt];
      if (pause === undefined) return refuse(BOARD_BUSY_MESSAGE);
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
  } catch (error) {
    return refuse(`Nothing was imported because the board couldn't be written (${(error as NodeJS.ErrnoException).code ?? 'error'}).`);
  }

  const lines = [`Added ${added(result.ops)} to page "${boardPlain(page.title)}" of ${input.slug}. Check it with: dc check ${input.slug}`, ...result.notes];
  return { ok: true, text: `${lines.join('\n')}\n` };
};
