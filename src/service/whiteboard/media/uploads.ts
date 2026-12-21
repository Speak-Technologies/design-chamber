// Disk-backed media uploads for a whiteboard (documentation/specs/phase-4-whiteboard-technical.md AD-12 "Upload", §5
// rows 4 to 7, §12 item 12).
//
// - **Start** checks the request before any byte is kept: the name, the declared size against the cap its name
//   suggests, the board's media caps, the free space (`statfs`, the bytes plus 64 MB), and how many uploads are open
//   (at most `MEDIA_UPLOADS_OPEN_MAX`). Then it makes `<board>/.chamber/media-staging/<uploadId>.part` (a new file,
//   never one that is there, never through a link).
// - **Chunks** arrive in any order, up to 4 at once, each written at its own offset: index `n` covers
//   `[n * chunkBytes, n * chunkBytes + its size)`, every chunk exactly `chunkBytes` but the last. A chunk past the
//   count, of the wrong size, or not base64 is refused; the same chunk sent twice writes the same bytes again.
// - **Finish** needs every chunk. The staged bytes are checked by what they are (never the name or the declared
//   type), then moved into `assets/` (src/service/whiteboard/media/store.ts). A refusal removes the staged file. A
//   second finish of the same upload answers the first one's result.
// - **Cancel** removes the staged file; an unknown id answers ok.
// - **Sweeps**: an upload left `MEDIA_UPLOAD_TTL_MS` is dropped with its file, and the first time this run touches a
//   board its staging folder loses every `.part` no live upload owns (left by a service that stopped).
// A disk that fills mid-upload drops the upload and its file and says so in a plain sentence.

import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, rm, statfs } from 'node:fs/promises';
import path from 'node:path';

import type { MediaAddResponse, MediaUploadChunkResponse, MediaUploadStartResponse } from '../../../shared/api.ts';
import {
  BOARD_MEDIA_BYTES_MAX,
  BOARD_MEDIA_FILES_MAX,
  MEDIA_UPLOAD_CHUNK_BYTES,
  MEDIA_UPLOAD_ID_PATTERN,
  MEDIA_UPLOAD_TTL_MS,
  MEDIA_UPLOADS_OPEN_MAX,
} from '../../../shared/limits.ts';
import type { Logger } from '../../context.ts';
import { ApiError } from '../../http.ts';
import { CHAMBER_REFUSED, ensureChamberFolder, resolveInside, resolvePlainTarget } from '../../paths.ts';
import { BOARD_DISK_FULL_MESSAGE, BOARD_NOT_WRITABLE_MESSAGE, mediaTotals, type BoardTarget } from '../board-store.ts';
import { mediaDisplayName, sha256OfFile, sniffFile } from './sniff.ts';
import { mediaOverBoardCapMessage, mediaTooManyFilesMessage, type MediaStore } from './store.ts';

export const STAGING_SEGMENTS: readonly string[] = ['.chamber', 'media-staging'];
/** Free space kept on top of the file (AD-12). */
export const MEDIA_FREE_SPACE_MARGIN = 64 * 1024 * 1024;
/** Finished uploads whose answer is remembered for a repeated finish. */
const DONE_MAX = 200;
/** Root entries the start-up sweep looks at, and staged files one board's sweep looks at. */
const ROOT_SWEEP_ENTRIES_MAX = 5_000;
const STAGING_SWEEP_MAX = 1_000;
/** The longest name an upload may give (the saved name is cleaned and cut further). */
const UPLOAD_NAME_MAX = 1_024;

import { UPLOAD_GONE_MESSAGE, UPLOADS_BUSY_MESSAGE, UPLOAD_INCOMPLETE_MESSAGE, declaredCapRefusal } from '../../../shared/board/media-messages.ts';

export { UPLOAD_GONE_MESSAGE, UPLOADS_BUSY_MESSAGE, UPLOAD_INCOMPLETE_MESSAGE, declaredCapRefusal };
export const STAGING_LINK_MESSAGE = "This board's .chamber folder is a link, so Design Chamber can't add files to it.";
export const noSpaceMessage = (name: string): string => `There isn't enough free space on this disk to add ${mediaDisplayName(name)}.`;

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;
const isDiskFull = (error: unknown): boolean => codeOf(error) === 'ENOSPC' || codeOf(error) === 'EDQUOT';
const isNotWritable = (error: unknown): boolean => codeOf(error) === 'EACCES' || codeOf(error) === 'EPERM' || codeOf(error) === 'EROFS';
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** `<board>/.chamber/media-staging/<uploadId>.part`, the id checked by its pattern before any join. */
export const mediaUploadPath = (dir: string, uploadId: string): Promise<string> => {
  if (!MEDIA_UPLOAD_ID_PATTERN.test(uploadId)) throw new ApiError('bad-request', 'That is not an upload id.');
  return resolvePlainTarget(dir, [...STAGING_SEGMENTS, `${uploadId}.part`], { allowAbsent: true });
};

type Upload = {
  id: string;
  slug: string;
  dir: string;
  name: string;
  bytes: number;
  chunks: number;
  /** The staged file, once made (null while the start is still checking). */
  file: string | null;
  touched: number;
  received: Set<number>;
  /** Chunk writes in flight (a finish waits for none). */
  writing: number;
  finish: Promise<MediaAddResponse> | null;
};

export type MediaUploads = {
  start(board: BoardTarget, body: unknown): Promise<MediaUploadStartResponse>;
  chunk(board: BoardTarget, uploadId: string, index: string, body: unknown): Promise<MediaUploadChunkResponse>;
  finish(board: BoardTarget, uploadId: string): Promise<MediaAddResponse>;
  cancel(board: BoardTarget, uploadId: string): Promise<void>;
  /** A fresh staging path in the board for a copy (the file is not made). */
  stagePath(board: BoardTarget): Promise<string>;
  /** Live uploads (tests and the restart sweep). */
  readonly open: number;
  /** Drops uploads idle past `MEDIA_UPLOAD_TTL_MS` (every media route asks; the map holds at most 4). */
  expire(): Promise<void>;
  /** The start-up sweep of every board's staging folder; never throws. */
  sweepAtStart(root: string, boardOf: (slug: string) => Promise<string | null>): Promise<void>;
};

export type MediaUploadsDeps = {
  store: MediaStore;
  log: Logger;
  /** Test seams. */
  now?: () => number;
  randomId?: () => string;
  freeBytes?: (dir: string) => Promise<number>;
  chunkBytes?: number;
  /** Writes `bytes` at `offset` of an existing staged file (no link followed). */
  writeAt?: (file: string, offset: number, bytes: Uint8Array) => Promise<void>;
};

const defaultWriteAt = async (file: string, offset: number, bytes: Uint8Array): Promise<void> => {
  const handle = await open(file, constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    let written = 0;
    while (written < bytes.length) {
      const { bytesWritten } = await handle.write(bytes, written, bytes.length - written, offset + written);
      written += bytesWritten;
    }
  } finally {
    await handle.close();
  }
};

const defaultFreeBytes = async (dir: string): Promise<number> => {
  const info = await statfs(dir);
  return Number(info.bavail) * Number(info.bsize);
};

export const createMediaUploads = (deps: MediaUploadsDeps): MediaUploads => {
  const { store, log } = deps;
  const now = deps.now ?? Date.now;
  const newId = deps.randomId ?? ((): string => `mu_${randomBytes(18).toString('base64url')}`);
  const freeBytes = deps.freeBytes ?? defaultFreeBytes;
  const chunkBytes = deps.chunkBytes ?? MEDIA_UPLOAD_CHUNK_BYTES;
  const writeAt = deps.writeAt ?? defaultWriteAt;
  const uploads = new Map<string, Upload>();
  /** Finished uploads' answers, oldest first. */
  const done = new Map<string, { slug: string; answer: Promise<MediaAddResponse> }>();
  /** Boards whose staging folder this run has swept once. */
  const swept = new Set<string>();

  const drop = async (upload: Upload): Promise<void> => {
    uploads.delete(upload.id);
    if (upload.file !== null) await rm(upload.file, { force: true }).catch(() => undefined);
  };

  const expire = async (): Promise<void> => {
    const at = now();
    for (const upload of [...uploads.values()]) {
      if (upload.finish === null && upload.writing === 0 && at - upload.touched > MEDIA_UPLOAD_TTL_MS) await drop(upload);
    }
  };

  /** `.chamber/media-staging/` as a real folder, made when absent; never through a link. */
  const stagingOf = async (dir: string): Promise<string> => {
    try {
      await ensureChamberFolder(dir);
    } catch (error) {
      if (error instanceof Error && error.message === CHAMBER_REFUSED) throw new ApiError('invalid', STAGING_LINK_MESSAGE);
      throw error;
    }
    const folder = path.join(dir, ...STAGING_SEGMENTS);
    const info = await lstat(folder).catch(() => null);
    if (info === null) {
      await mkdir(folder).catch((error: unknown) => {
        if (codeOf(error) !== 'EEXIST') throw error;
      });
    }
    const again = await lstat(folder);
    if (!again.isDirectory() || again.isSymbolicLink()) throw new ApiError('invalid', STAGING_LINK_MESSAGE);
    await resolveInside(dir, STAGING_SEGMENTS);
    return folder;
  };

  /** Once per board per run: staged files no live upload owns are what a stopped service left. Only our names. */
  const sweepBoard = async (dir: string): Promise<void> => {
    if (swept.has(dir)) return;
    swept.add(dir);
    const folder = path.join(dir, ...STAGING_SEGMENTS);
    // Each step a real folder (`.chamber`, then `media-staging`): a link anywhere on the way is never entered.
    for (let step = 1; step <= STAGING_SEGMENTS.length; step += 1) {
      const info = await lstat(path.join(dir, ...STAGING_SEGMENTS.slice(0, step))).catch(() => null);
      if (info === null || !info.isDirectory() || info.isSymbolicLink()) return;
    }
    const live = new Set([...uploads.values()].map((upload) => `${upload.id}.part`));
    for (const name of (await readdir(folder).catch(() => [] as string[])).slice(0, STAGING_SWEEP_MAX)) {
      const id = name.endsWith('.part') ? name.slice(0, -'.part'.length) : '';
      if (!MEDIA_UPLOAD_ID_PATTERN.test(id) || live.has(name)) continue;
      const file = await resolvePlainTarget(dir, [...STAGING_SEGMENTS, name]).catch(() => null);
      // Asked again just before: an upload started while this sweep ran owns its file.
      if (file !== null && !uploads.has(id)) await rm(file, { force: true }).catch(() => undefined);
    }
  };

  /**
   * At service start: every board under the root that has a staging folder is swept once (what a stopped service
   * left). Bounded: at most `ROOT_SWEEP_ENTRIES_MAX` root entries, only real folders (a link is never entered), and only
   * those `boardOf` confirms are whiteboards this build knows (a newer build's folder is never touched).
   */
  const sweepRoot = async (root: string, boardOf: (slug: string) => Promise<string | null>): Promise<void> => {
    const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
    for (const entry of entries.slice(0, ROOT_SWEEP_ENTRIES_MAX)) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      // Only a board that has a staging folder is looked up (a cheap stat; `sweepBoard` checks every step again).
      const staging = await lstat(path.join(root, entry.name, ...STAGING_SEGMENTS)).catch(() => null);
      if (staging === null || !staging.isDirectory()) continue;
      const dir = await boardOf(entry.name).catch(() => null);
      if (dir !== null) await sweepBoard(dir).catch(() => undefined);
    }
  };

  const uploadOf = (board: BoardTarget, uploadId: string): Upload & { file: string } => {
    if (!MEDIA_UPLOAD_ID_PATTERN.test(uploadId)) throw new ApiError('bad-request', 'That is not an upload id.');
    const upload = uploads.get(uploadId);
    // Another board's upload is never reachable through this board's route, nor one whose start hasn't answered.
    if (upload === undefined || upload.slug !== board.slug || upload.dir !== board.dir || upload.file === null) throw new ApiError('not-found', UPLOAD_GONE_MESSAGE);
    return upload as Upload & { file: string };
  };

  const sizeOf = (upload: Upload, index: number): number => (index === upload.chunks - 1 ? upload.bytes - index * chunkBytes : chunkBytes);

  return {
    get open() {
      return uploads.size;
    },

    expire,

    sweepAtStart: (root, boardOf) => sweepRoot(root, boardOf).catch((error: unknown) => log.warn('board.media-sweep-failed', { code: codeOf(error) ?? 'error' })),

    async start(board, body) {
      if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new ApiError('bad-request', 'The upload request is not valid.');
      const record = body as Record<string, unknown>;
      if (Object.keys(record).some((key) => key !== 'name' && key !== 'bytes')) throw new ApiError('bad-request', 'The upload request is not valid.');
      const { name, bytes } = record;
      if (typeof name !== 'string' || name.trim() === '' || name.length > UPLOAD_NAME_MAX || name.includes('\0')) throw new ApiError('bad-request', 'The file has no name Design Chamber can use.');
      if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 1) throw new ApiError('bad-request', `${mediaDisplayName(name)} is empty.`);
      const capped = declaredCapRefusal(name, bytes);
      if (capped !== null) throw new ApiError('invalid', capped);
      await expire();
      // The slot is taken in the same turn as the check (no await between them), so starts sent at once never open
      // more than the cap; every refusal below gives it back.
      if (uploads.size >= MEDIA_UPLOADS_OPEN_MAX) throw new ApiError('conflict', UPLOADS_BUSY_MESSAGE);
      const id = newId();
      const chunks = Math.ceil(bytes / chunkBytes);
      const upload: Upload = { id, slug: board.slug, dir: board.dir, name, bytes, chunks, file: null, touched: now(), received: new Set(), writing: 0, finish: null };
      uploads.set(id, upload);
      try {
        await sweepBoard(board.dir);
        const totals = await mediaTotals(board.dir);
        if (totals.files + 1 > BOARD_MEDIA_FILES_MAX) throw new ApiError('invalid', mediaTooManyFilesMessage());
        if (totals.bytes + bytes > BOARD_MEDIA_BYTES_MAX) throw new ApiError('invalid', mediaOverBoardCapMessage(name));
        const free = await freeBytes(board.dir).catch(() => Number.POSITIVE_INFINITY);
        if (free < bytes + MEDIA_FREE_SPACE_MARGIN) throw new ApiError('invalid', noSpaceMessage(name));
        await stagingOf(board.dir);
        const file = await mediaUploadPath(board.dir, id);
        // A new file only: `wx` refuses one that is there (and a link there), O_NOFOLLOW refuses a link on the way in.
        const handle = await open(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
        upload.file = file;
        try {
          await handle.truncate(bytes);
        } finally {
          await handle.close();
        }
      } catch (error) {
        await drop(upload);
        if (isDiskFull(error)) throw new ApiError('invalid', BOARD_DISK_FULL_MESSAGE);
        if (isNotWritable(error)) throw new ApiError('invalid', BOARD_NOT_WRITABLE_MESSAGE);
        throw error;
      }
      return { uploadId: id, chunkBytes, chunks };
    },

    async chunk(board, uploadId, rawIndex, body) {
      const upload = uploadOf(board, uploadId);
      if (upload.finish !== null) throw new ApiError('conflict', 'This upload is already finished.');
      if (!/^[0-9]{1,9}$/.test(rawIndex)) throw new ApiError('bad-request', 'That is not a part number.');
      const index = Number(rawIndex);
      if (index >= upload.chunks) throw new ApiError('bad-request', 'That part of the upload is out of range.');
      if (typeof body !== 'object' || body === null || Array.isArray(body) || Object.keys(body).some((key) => key !== 'data')) throw new ApiError('bad-request', 'The upload part is not valid.');
      const data = (body as { data?: unknown }).data;
      const want = sizeOf(upload, index);
      if (typeof data !== 'string' || data.length > Math.ceil(want / 3) * 4 || data.length % 4 !== 0 || !BASE64.test(data)) throw new ApiError('bad-request', 'The upload part is not valid.');
      const bytes = Buffer.from(data, 'base64');
      if (bytes.length !== want) throw new ApiError('bad-request', 'That part of the upload is the wrong size.');
      upload.touched = now();
      upload.writing += 1;
      try {
        await writeAt(upload.file, index * chunkBytes, bytes);
      } catch (error) {
        upload.writing -= 1;
        if (codeOf(error) === 'ENOENT') {
          uploads.delete(upload.id);
          throw new ApiError('not-found', UPLOAD_GONE_MESSAGE);
        }
        if (isDiskFull(error)) {
          await drop(upload);
          log.warn('board.media-upload-disk-full', { slug: board.slug });
          throw new ApiError('invalid', BOARD_DISK_FULL_MESSAGE);
        }
        throw error;
      }
      upload.writing -= 1;
      upload.received.add(index);
      return { received: upload.received.size };
    },

    async finish(board, uploadId) {
      if (!MEDIA_UPLOAD_ID_PATTERN.test(uploadId)) throw new ApiError('bad-request', 'That is not an upload id.');
      const finished = done.get(uploadId);
      if (finished !== undefined && finished.slug === board.slug) return finished.answer;
      const upload = uploadOf(board, uploadId);
      if (upload.finish !== null) return upload.finish;
      if (upload.received.size !== upload.chunks || upload.writing > 0) throw new ApiError('conflict', UPLOAD_INCOMPLETE_MESSAGE);
      const run = (async (): Promise<MediaAddResponse> => {
        try {
          const sniffed = await sniffFile(upload.file, upload.name);
          if (sniffed.size !== upload.bytes) return { asset: null, refused: { name: mediaDisplayName(upload.name), reason: UPLOAD_INCOMPLETE_MESSAGE } };
          if (!sniffed.ok) return { asset: null, refused: { name: mediaDisplayName(upload.name), reason: sniffed.reason } };
          const sha = await sha256OfFile(upload.file);
          return await store.add(board, { staged: upload.file, name: upload.name, facts: sniffed.facts, sha });
        } catch (error) {
          if (isDiskFull(error)) throw new ApiError('invalid', BOARD_DISK_FULL_MESSAGE);
          if (isNotWritable(error)) throw new ApiError('invalid', BOARD_NOT_WRITABLE_MESSAGE);
          throw error;
        } finally {
          // Moved into `assets/`, or refused: the staged file goes either way.
          await drop(upload);
        }
      })();
      upload.finish = run;
      done.set(uploadId, { slug: board.slug, answer: run });
      // Only a finish that answered is remembered: after a failure the guest uploads again.
      run.catch(() => done.delete(uploadId));
      while (done.size > DONE_MAX) {
        const oldest = done.keys().next().value;
        if (oldest === undefined) break;
        done.delete(oldest);
      }
      return run;
    },

    async cancel(board, uploadId) {
      if (!MEDIA_UPLOAD_ID_PATTERN.test(uploadId)) throw new ApiError('bad-request', 'That is not an upload id.');
      const upload = uploads.get(uploadId);
      // Idempotent: unknown, another board's, or already finishing (it ends on its own) all answer ok.
      if (upload === undefined || upload.slug !== board.slug || upload.finish !== null) return;
      await drop(upload);
    },

    async stagePath(board) {
      await sweepBoard(board.dir);
      await stagingOf(board.dir);
      return mediaUploadPath(board.dir, newId());
    },
  };
};
