// Disk-staged uploads (documentation/specs/phase-4-data-technical.md AD-D22, §11): a data file the guest sends in
// base64 chunks goes straight to `<root>/.chamber/uploads/<id>.part`, so a 50 MB file never sits in memory. One
// staging path, shared by every upload `purpose` (WP-D1d builds `data-file`; Phase 4 S1 adds `media`, a design system's
// picture, video or PDF);
// an upload without a purpose keeps the in-memory store of `uploads.ts`.
//
// The rules, each tested:
// - Contained and link-free: `<root>/.chamber` and its `uploads` folder must be real folders (a link or junction is
//   refused with nothing written), a `.part` is created with O_EXCL (never over a file, a link, a dangling link or a
//   FIFO), and every later open checks it is still that same file (device and inode) before a byte is written.
// - Bounded: `total` is checked against the purpose's cap before anything is made, every chunk against what was
//   announced, and only `DATA_UPLOADS_OPEN_MAX` uploads of a purpose are open at once, counted before the first await
//   so a flood of creates at once takes one slot.
// - Never stuck: an upload whose frame went away (the rail closed, the page crashed) stops sending. Once it has had no
//   chunk for `STAGED_QUIET_MS`, with none being written, a new upload of its purpose takes its slot: the old one is
//   dropped and its file removed, so its late chunks and its Add answer that it is gone. One that is still sending,
//   or whose finished file is being previewed, is never replaced.
// - Safe on retry: each chunk is written at its own offset after the file is cut back to what was accepted, so a
//   chunk sent again after a failed write leaves one copy of its bytes.
// - Never visible half-written: the file lives in the root's `.chamber`, which is never an item, until the consumer
//   moves it into place whole (`moveNoReplace`).
// - Cleaned up: Cancel (`DELETE /uploads/:id`), a failed chunk, the TTL and a sweep at start remove `.part` files;
//   a sweep only removes plain files with an upload's name, never through a link, never a folder.

import { randomBytes } from 'node:crypto';
import { constants, lstat, mkdir, open, readdir, unlink } from 'node:fs/promises';
import path from 'node:path';

import type { PutUploadChunkResponse } from '../shared/api.ts';
import {
  DATA_UPLOAD_FILE_MAX,
  DATA_UPLOADS_OPEN_MAX,
  MEDIA_STAGED_OPEN_MAX,
  SYSTEM_DOCUMENT_MAX_BYTES,
  SYSTEM_IMAGE_MAX_BYTES,
  SYSTEM_VIDEO_MAX_BYTES,
  UPLOAD_ID_PATTERN,
  UPLOAD_TTL_MS,
} from '../shared/limits.ts';
import type { Logger, ServiceContext } from './context.ts';
import { ApiError } from './http.ts';
import { makeRoot } from './root.ts';
import { isBase64Chunk } from './uploads.ts';

export type StagedPurpose = 'data-file' | 'media';

export const STAGED_BUSY = 'Another data file is still uploading. Wait a moment and try again.';
export const STAGED_MEDIA_BUSY = 'Other files are still uploading. Wait a moment and try again.';
export const STAGED_MEDIA_TOO_LARGE = `That file is larger than the ${SYSTEM_VIDEO_MAX_BYTES / (1024 * 1024)} MB Design Chamber takes for a video, PDF or picture.`;

/**
 * Bytes a purpose's file may have, how many of its uploads may be open at once, and its sentences. `media` (Phase 4
 * S1) is a design system's picture, video or PDF: the per-type caps (10 MB pictures, 32 MB video and PDF) are the
 * consumer's, by name and content, so this cap is the largest of them.
 */
const PURPOSES: Readonly<Record<StagedPurpose, { maxBytes: number; openMax: number; tooLarge: string; busy: string }>> = {
  'data-file': {
    maxBytes: DATA_UPLOAD_FILE_MAX,
    openMax: DATA_UPLOADS_OPEN_MAX,
    tooLarge: `That file is larger than the ${DATA_UPLOAD_FILE_MAX / (1024 * 1024)} MB a data source can be.`,
    busy: STAGED_BUSY,
  },
  media: {
    maxBytes: Math.max(SYSTEM_VIDEO_MAX_BYTES, SYSTEM_DOCUMENT_MAX_BYTES, SYSTEM_IMAGE_MAX_BYTES),
    openMax: MEDIA_STAGED_OPEN_MAX,
    tooLarge: STAGED_MEDIA_TOO_LARGE,
    busy: STAGED_MEDIA_BUSY,
  },
};

export const isStagedPurpose = (value: unknown): value is StagedPurpose => typeof value === 'string' && Object.hasOwn(PURPOSES, value);

/** Base64 characters that decode to at most `bytes`. */
export const base64CharsFor = (bytes: number): number => Math.ceil(bytes / 3) * 4;

export const STAGING_FOLDER_REFUSED = "The designs folder's .chamber folder is a link or not a folder, so Design Chamber can't take files. Remove it and try again.";
export const STAGED_GONE = 'That upload is gone or has expired. Add the file again.';
/** An open upload with no chunk for this long, and none being written, has lost its frame: a new upload may take its slot. */
export const STAGED_QUIET_MS = 20_000;
export const STAGED_NOT_BASE64 = "This part of the file isn't valid base64. Add the file again.";
export const STAGED_CHANGED = 'The uploaded file was changed on disk while it was being added. Add the file again.';

/** A finished upload, ready for its consumer: the `.part` file, its size, and the inode it must still be. */
export type StagedFile = { id: string; purpose: StagedPurpose; file: string; size: number; dev: number; ino: number };

export type StagedUploads = {
  /** Mints an upload of `total` base64 characters for `purpose`. */
  create(total: number, purpose: StagedPurpose): Promise<string>;
  /** True when `id` is a staged upload (open, not expired). */
  has(id: string): boolean;
  /** Writes chunk `index` (in order); a bad chunk or an overflow drops the upload and its file. */
  put(id: string, index: number, data: string): Promise<PutUploadChunkResponse>;
  /** The finished file, without giving it up (the preview reads it). Throws `not-found` or `conflict` (incomplete). */
  peek(id: string, purpose: StagedPurpose): Promise<StagedFile>;
  /**
   * The finished file, given up by the store: the caller moves it into place, then calls `release` (which removes a
   * `.part` still there, so a refused or failed move leaves nothing behind).
   */
  claim(id: string, purpose: StagedPurpose): Promise<StagedFile & { release: () => Promise<void> }>;
  /** Cancel: drops the upload and removes its file. Unknown ids are fine. */
  discard(id: string): Promise<void>;
  /** Removes expired uploads, and at start every leftover `.part` of an earlier run. */
  sweep(all?: boolean): Promise<void>;
  /** Open uploads (tests). */
  openCount(): number;
};

export type StagedUploadsOptions = {
  root: () => string;
  log?: Logger;
  now?: () => number;
  randomId?: () => string;
};

type Entry = {
  id: string;
  purpose: StagedPurpose;
  total: number;
  received: number;
  count: number;
  /** Decoded bytes accepted so far: the file's length after the last good chunk. */
  bytes: number;
  created: number;
  file: string;
  dev: number;
  ino: number;
  /** One chunk at a time per upload. */
  queue: Promise<unknown>;
  gone: boolean;
  /** When its frame was last heard from: made, a chunk begun or written, a preview. */
  heard: number;
  /** Chunks sent and not yet answered: while any is, the upload is never replaced. */
  inFlight: number;
};

const PART_PATTERN = /^u_[A-Za-z0-9_-]{8,40}\.part$/;
const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;
const mintId = (): string => `u_${randomBytes(16).toString('base64url')}`;
const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;
/** What `open` with O_EXCL throws when the name is taken, for a name refused before or after it. */
const nameTaken = (file: string): NodeJS.ErrnoException => Object.assign(new Error(`EEXIST: file already exists, open '${file}'`), { code: 'EEXIST', path: file });

/** A real folder (not a link, not a junction, not a file), or null when it is not there. Throws when it is something else. */
const plainFolder = async (folder: string): Promise<boolean> => {
  const info = await lstat(folder).catch((error: unknown) => {
    if (codeOf(error) === 'ENOENT') return null;
    throw error;
  });
  if (info === null) return false;
  if (info.isSymbolicLink() || !info.isDirectory()) throw new ApiError('invalid', STAGING_FOLDER_REFUSED);
  return true;
};

export const createStagedUploads = (options: StagedUploadsOptions): StagedUploads => {
  const now = options.now ?? Date.now;
  const newId = options.randomId ?? mintId;
  const entries = new Map<string, Entry>();
  /** Creates of each purpose past the slot check and not yet in `entries`. */
  const pending = new Map<StagedPurpose, number>();

  /**
   * `<root>/.chamber/uploads`, made when absent, and the root with them (a new user's first file comes before any
   * design); refused through any link.
   */
  const stagingFolder = async (make: boolean): Promise<string | null> => {
    const root = options.root();
    const chamber = path.join(root, '.chamber');
    const uploads = path.join(chamber, 'uploads');
    if (make) await makeRoot(root);
    if (!(await plainFolder(chamber))) {
      if (!make) return null;
      await mkdir(chamber).catch((error: unknown) => {
        if (codeOf(error) !== 'EEXIST') throw error;
      });
      if (!(await plainFolder(chamber))) throw new ApiError('internal', STAGING_FOLDER_REFUSED);
    }
    if (!(await plainFolder(uploads))) {
      if (!make) return null;
      await mkdir(uploads).catch((error: unknown) => {
        if (codeOf(error) !== 'EEXIST') throw error;
      });
      if (!(await plainFolder(uploads))) throw new ApiError('internal', STAGING_FOLDER_REFUSED);
    }
    return uploads;
  };

  /**
   * Removes `file` only when it is still the plain file the store made (same device and inode), its folders still
   * real folders: a link swapped in for `.chamber`, `uploads` or the `.part` is never followed to remove anything.
   */
  const removeOwn = async (file: string, dev: number, ino: number): Promise<void> => {
    try {
      const folder = path.dirname(file);
      if (!(await plainFolder(path.dirname(folder))) || !(await plainFolder(folder))) return;
      const info = await lstat(file);
      if (!info.isFile() || info.dev !== dev || info.ino !== ino) return;
      await unlink(file);
    } catch (error) {
      if (codeOf(error) !== 'ENOENT' && !(error instanceof ApiError)) options.log?.warn(`A staged upload could not be removed (${codeOf(error) ?? 'error'}).`);
    }
  };

  const drop = async (entry: Entry): Promise<void> => {
    entry.gone = true;
    entries.delete(entry.id);
    await removeOwn(entry.file, entry.dev, entry.ino);
  };

  const sweepExpired = async (): Promise<void> => {
    const cutoff = now() - UPLOAD_TTL_MS;
    const expired = [...entries.values()].filter((entry) => entry.created < cutoff);
    for (const entry of expired) await drop(entry);
  };

  const need = async (id: string): Promise<Entry> => {
    await sweepExpired();
    const entry = UPLOAD_ID_PATTERN.test(id) ? entries.get(id) : undefined;
    if (entry === undefined) throw new ApiError('not-found', STAGED_GONE);
    return entry;
  };

  /** Opens the entry's file for `flags`, refusing anything but the very file the store made. */
  const openOwn = async (entry: Entry, flags: number) => {
    let handle;
    try {
      handle = await open(entry.file, flags | NO_FOLLOW | (constants.O_NONBLOCK ?? 0));
    } catch (error) {
      if (codeOf(error) === 'ENOENT' || codeOf(error) === 'ELOOP' || codeOf(error) === 'ENXIO' || codeOf(error) === 'EMLINK') throw new ApiError('conflict', STAGED_CHANGED);
      throw error;
    }
    const info = await handle.stat();
    if (!info.isFile() || info.dev !== entry.dev || info.ino !== entry.ino) {
      await handle.close();
      throw new ApiError('conflict', STAGED_CHANGED);
    }
    return handle;
  };

  const finished = async (id: string, purpose: StagedPurpose): Promise<Entry> => {
    const entry = await need(id);
    if (entry.purpose !== purpose) throw new ApiError('conflict', 'That upload was made for something else. Add the file again.');
    await entry.queue.catch(() => undefined);
    if (entry.gone) throw new ApiError('not-found', STAGED_GONE);
    if (entry.received !== entry.total) throw new ApiError('conflict', `The file is not all here yet (${entry.received} of ${entry.total} characters).`);
    // The file must still be what the store wrote: same inode, same length.
    const handle = await openOwn(entry, constants.O_RDONLY);
    try {
      const info = await handle.stat();
      if (info.size !== entry.bytes) throw new ApiError('conflict', STAGED_CHANGED);
    } finally {
      await handle.close();
    }
    return entry;
  };

  /** Chunk `index` of `entry`, written after the chunks before it (one at a time per upload). */
  const writeChunk = (entry: Entry, index: number, data: string): Promise<PutUploadChunkResponse> => {
    const run = async (): Promise<PutUploadChunkResponse> => {
      if (entry.gone) throw new ApiError('not-found', STAGED_GONE);
      if (!Number.isInteger(index) || index < 0) throw new ApiError('bad-request', 'The chunk number must be a whole number starting at 0.');
      if (index !== entry.count) throw new ApiError('conflict', `Chunks must arrive in order: this upload waits for chunk ${entry.count}, not ${index}.`);
      if (entry.received + data.length > entry.total) {
        await drop(entry);
        throw new ApiError('too-large', 'This upload has received more than it announced. Add the file again.');
      }
      const last = entry.received + data.length === entry.total;
      if (!isBase64Chunk(data, last)) {
        await drop(entry);
        throw new ApiError('bad-request', STAGED_NOT_BASE64);
      }
      const bytes = Buffer.from(data, 'base64');
      const handle = await openOwn(entry, constants.O_WRONLY);
      try {
        // Cut back to what was accepted, then write at that offset: a chunk sent again after a failed write is
        // written once, never appended twice.
        await handle.truncate(entry.bytes);
        let written = 0;
        while (written < bytes.length) {
          const { bytesWritten } = await handle.write(bytes, written, bytes.length - written, entry.bytes + written);
          written += bytesWritten;
        }
        if (last) await handle.sync();
      } finally {
        await handle.close();
      }
      entry.bytes += bytes.length;
      entry.received += data.length;
      entry.count += 1;
      return { received: entry.received, complete: entry.received === entry.total };
    };
    const result = entry.queue.then(run, run);
    entry.queue = result.catch(() => undefined);
    return result;
  };

  const asFile = (entry: Entry): StagedFile => ({ id: entry.id, purpose: entry.purpose, file: entry.file, size: entry.bytes, dev: entry.dev, ino: entry.ino });

  return {
    async create(total, purpose) {
      await sweepExpired();
      const rules = PURPOSES[purpose];
      if (!Number.isInteger(total) || total < 0) throw new ApiError('bad-request', 'The upload size must be a whole number of characters.');
      if (total === 0) throw new ApiError('bad-request', 'This file is empty, so there is nothing to add.');
      if (total > base64CharsFor(rules.maxBytes)) throw new ApiError('too-large', rules.tooLarge);
      // From here to the reservation nothing awaits, so creates at once are counted one by one.
      const mine = [...entries.values()].filter((entry) => entry.purpose === purpose);
      const reserved = pending.get(purpose) ?? 0;
      let replaced: Promise<void>[] = [];
      if (mine.length + reserved >= rules.openMax) {
        const quiet = mine.filter((entry) => entry.inFlight === 0 && now() - entry.heard >= STAGED_QUIET_MS).sort((a, b) => a.heard - b.heard);
        const over = mine.length + reserved - rules.openMax + 1;
        if (quiet.length < over) throw new ApiError('conflict', rules.busy);
        // `drop` marks it gone and forgets it before its first await, so the slot is free at once.
        replaced = quiet.slice(0, over).map(drop);
      }
      pending.set(purpose, reserved + 1);
      try {
        await Promise.all(replaced);
        const folder = await stagingFolder(true);
        if (folder === null) throw new ApiError('internal', STAGING_FOLDER_REFUSED);
        const id = newId();
        if (!UPLOAD_ID_PATTERN.test(id)) throw new ApiError('internal', 'Design Chamber made a bad upload id.');
        const file = path.join(folder, `${id}.part`);
        // Windows has no O_NOFOLLOW, and its O_EXCL (CREATE_NEW) goes through a dangling link to make the file it
        // points at, so anything already at the name is refused here first, on every system.
        if ((await lstat(file).catch((error: unknown) => (codeOf(error) === 'ENOENT' ? null : Promise.reject(error)))) !== null) throw nameTaken(file);
        // O_EXCL: never over anything already at the name (a file, a link, a dangling link, a FIFO).
        const handle = await open(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NO_FOLLOW, 0o600);
        let info;
        try {
          info = await handle.stat();
        } finally {
          await handle.close();
        }
        // A link put at the name between that look and the open (Windows) leaves the name not this file: refused.
        const named = await lstat(file).catch(() => null);
        if (named === null || !named.isFile() || named.dev !== info.dev || named.ino !== info.ino) throw nameTaken(file);
        entries.set(id, { id, purpose, total, received: 0, count: 0, bytes: 0, created: now(), file, dev: info.dev, ino: info.ino, queue: Promise.resolve(), gone: false, heard: now(), inFlight: 0 });
        return id;
      } finally {
        pending.set(purpose, (pending.get(purpose) ?? 1) - 1);
      }
    },

    has: (id) => entries.has(id) && (entries.get(id)?.created ?? 0) >= now() - UPLOAD_TTL_MS,

    async put(id, index, data) {
      // Counted before the first await: a chunk that has arrived keeps its upload from being replaced meanwhile.
      const arrived = UPLOAD_ID_PATTERN.test(id) ? entries.get(id) : undefined;
      if (arrived !== undefined) {
        arrived.inFlight += 1;
        arrived.heard = now();
      }
      try {
        return await writeChunk(await need(id), index, data);
      } finally {
        if (arrived !== undefined) {
          arrived.inFlight -= 1;
          arrived.heard = now();
        }
      }
    },

    async peek(id, purpose) {
      const entry = await finished(id, purpose);
      // A preview means its frame is still there.
      entry.heard = now();
      return asFile(entry);
    },

    async claim(id, purpose) {
      const entry = await finished(id, purpose);
      entry.gone = true;
      entries.delete(id);
      return { ...asFile(entry), release: () => removeOwn(entry.file, entry.dev, entry.ino) };
    },

    async discard(id) {
      await sweepExpired();
      const entry = entries.get(id);
      if (entry === undefined) return;
      await entry.queue.catch(() => undefined);
      await drop(entry);
    },

    async sweep(all = false) {
      await sweepExpired();
      if (!all) return;
      let folder: string | null;
      try {
        folder = await stagingFolder(false);
      } catch {
        // A link where the staging folder should be: nothing is read or removed through it.
        return;
      }
      if (folder === null) return;
      const names = await readdir(folder).catch(() => [] as string[]);
      const own = new Set([...entries.values()].map((entry) => path.basename(entry.file)));
      for (const name of names) {
        if (!PART_PATTERN.test(name) || own.has(name)) continue;
        const file = path.join(folder, name);
        const info = await lstat(file).catch(() => null);
        if (info === null || !info.isFile()) continue;
        await removeOwn(file, info.dev, info.ino);
      }
    },

    openCount: () => entries.size,
  };
};

const byContext = new WeakMap<ServiceContext, StagedUploads>();

/** The one staged-upload store of a service, made on first use; leftovers of an earlier run are swept then. */
export const ensureStagedUploads = (ctx: ServiceContext): StagedUploads => {
  let staged = byContext.get(ctx);
  if (staged === undefined) {
    staged = createStagedUploads({ root: () => ctx.settings.root(), log: ctx.log });
    byContext.set(ctx, staged);
    void staged.sweep(true).catch(() => undefined);
  }
  return staged;
};

/** Test seam: a context's store, made with these options (a clock, ids). */
export const useStagedUploads = (ctx: ServiceContext, staged: StagedUploads): void => {
  byContext.set(ctx, staged);
};
