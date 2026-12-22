// What a canvas's drawings.json held in one of its versions, for showing that version with its own drawings, read only
// (documentation/features/canvas-drawing.md, "Old versions"). The answer has the shape of the live file's, so the view
// reads both with one client. Nothing is held between the read and its chunks: a version never changes, so a chunk is
// cut again from the same bytes. The bytes come through the versions service, which checks each object's sha256.

import { parseBoard } from '../../shared/board/parse.ts';
import type { BoardReadResponse } from '../../shared/api.ts';
import { DRAWINGS_FILE } from '../../shared/drawings.ts';
import { BOARD_FILE_BYTES_MAX, BOARD_READ_INLINE_BYTES_MAX } from '../../shared/limits.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError } from '../http.ts';
import { splitChunks } from '../render-cache.ts';
import { ensureVersionsService } from '../versions.ts';
import { boardTextOf, sha256Of } from '../whiteboard/board-store.ts';
import { DRAWINGS_CHUNK_STALE_MESSAGE, DRAWINGS_TOO_LARGE_MESSAGE, DRAWINGS_UNREADABLE_MESSAGE } from './store.ts';

type VersionFile = { kind: 'missing' } | { kind: 'too-large'; size: number } | { kind: 'ok'; bytes: Buffer };

const fileAt = async (ctx: ServiceContext, slug: string, vid: string): Promise<VersionFile> => {
  const { source } = await ensureVersionsService(ctx).readTree(slug, vid);
  const size = (await source.stat?.(DRAWINGS_FILE))?.size ?? null;
  if (size !== null && size > BOARD_FILE_BYTES_MAX) return { kind: 'too-large', size };
  const file = await source.read(DRAWINGS_FILE);
  return file === null ? { kind: 'missing' } : { kind: 'ok', bytes: Buffer.from(file.bytes) };
};

export const readDrawingsAt = async (ctx: ServiceContext, slug: string, vid: string): Promise<BoardReadResponse> => {
  const none = { sha: null, bytes: 0, text: null, chunk: null, problems: [], lastGood: null, media: { bytes: 0, files: 0 }, comments: [] };
  const problem = (code: string, message: string) => [{ level: 'error' as const, code, message, id: null, line: null }];
  const file = await fileAt(ctx, slug, vid);
  if (file.kind === 'missing') return { ...none, state: 'missing' };
  if (file.kind === 'too-large') return { ...none, state: 'too-large', bytes: file.size, problems: problem('board-too-big', DRAWINGS_TOO_LARGE_MESSAGE) };
  const sha = sha256Of(file.bytes);
  const bytes = file.bytes.byteLength;
  const text = boardTextOf(file.bytes);
  const parsed = text === null ? null : parseBoard(text);
  if (text === null || parsed === null || !parsed.ok) return { ...none, state: 'invalid', sha, bytes, problems: problem('board-unreadable', DRAWINGS_UNREADABLE_MESSAGE) };
  const inline = bytes <= BOARD_READ_INLINE_BYTES_MAX;
  return { ...none, state: parsed.readOnly ? 'newer' : 'ok', sha, bytes, text: inline ? text : null, chunk: inline ? null : { key: sha, count: splitChunks(text).length } };
};

export const drawingsChunkAt = async (ctx: ServiceContext, slug: string, vid: string, key: string, n: number): Promise<string> => {
  const file = await fileAt(ctx, slug, vid);
  const text = file.kind === 'ok' && sha256Of(file.bytes) === key ? boardTextOf(file.bytes) : null;
  const part = text === null ? undefined : splitChunks(text)[n];
  if (part === undefined) throw new ApiError('stale', DRAWINGS_CHUNK_STALE_MESSAGE);
  return part;
};
