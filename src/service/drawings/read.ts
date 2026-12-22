// `drawings.json` read for what comes after the wall: pictures, `dc read`, the ask prompt and the check
// (documentation/specs/rail-parity-and-canvas-tools.md, Part T). Read only, bounded, never through a link. The file
// is agent-written, so it goes through the board parser like any board, and a file that can't be read is an answer,
// never a throw. The editor's own read and save are in store.ts.

import { parseBoard, type BoardProblem } from '../../shared/board/parse.ts';
import type { BoardFile } from '../../shared/board/schema.ts';
import { BOARD_FILE_BYTES_MAX, DRAWINGS_FILE } from '../../shared/limits.ts';
import { readPlainBounded } from '../root.ts';

export type DrawingsRead =
  | { state: 'none' }
  | { state: 'unreadable'; problem: string }
  | { state: 'ok'; file: BoardFile; problems: readonly BoardProblem[] };

const NOT_PLAIN = "drawings.json is a link, not a plain file, or over 5 MB";

export const parseDrawingsText = (text: string): DrawingsRead => {
  const parsed = parseBoard(text);
  return parsed.ok ? { state: 'ok', file: parsed.board, problems: parsed.problems } : { state: 'unreadable', problem: parsed.fatal.message };
};

/** From a design folder. */
export const readDrawingsFile = async (dir: string): Promise<DrawingsRead> => {
  const read = await readPlainBounded(dir, [DRAWINGS_FILE], BOARD_FILE_BYTES_MAX).catch(() => ({ kind: 'refused' as const }));
  if (read.kind === 'absent') return { state: 'none' };
  return read.kind === 'ok' ? parseDrawingsText(read.text) : { state: 'unreadable', problem: NOT_PLAIN };
};

/** From a design's file source (live or a version). */
export const readDrawingsFrom = async (source: { read(rel: string): Promise<{ bytes: Buffer } | null>; stat?(rel: string): Promise<{ size: number } | null> }): Promise<DrawingsRead> => {
  const size = (await source.stat?.(DRAWINGS_FILE).catch(() => null))?.size ?? null;
  if (size !== null && size > BOARD_FILE_BYTES_MAX) return { state: 'unreadable', problem: NOT_PLAIN };
  const file = await source.read(DRAWINGS_FILE).catch(() => null);
  if (file === null) return { state: 'none' };
  return file.bytes.length > BOARD_FILE_BYTES_MAX ? { state: 'unreadable', problem: NOT_PLAIN } : parseDrawingsText(file.bytes.toString('utf8'));
};
