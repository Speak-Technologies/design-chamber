// A whiteboard's pictures and videos in its `assets/` folder (documentation/specs/phase-4-whiteboard-technical.md
// AD-11, AD-12, §5 rows 8, 9, 12 to 14, §13).
//
// - **Add** (an upload's finish, a copy from another board): the staged file was checked by its bytes; here the board's
//   caps are checked again under the board's media lock, the same bytes already in `assets/` are reused (sha256 of
//   files of the same size), else the file gets a clean name that never replaces one (`cleanReferenceName` +
//   `uniqueReferenceName`, NFC and case folded) and moves in with `moveNoReplace` from the board's own staging folder
//   (same volume). Nothing in `assets/` is ever changed in place.
// - **Read**: by offset, at most `MEDIA_READ_CHUNK_BYTES`, `rel` by `isBoardMediaRel` then `resolvePlainTarget`, opened
//   without following a link, and only by its exact name on every disk (letter-case.ts); the first chunk re-checks what
//   the file is, so a file the agent swapped for HTML is never served. A gone file is a plain not-found.
// - **List**: media files with sizes, kinds and whether an item uses them; the sha256 is cached by inode, size and time.
// - **Clean up**: unused files only (the board must parse, so "unused" is known) to `<root>/.trash`, Undo for 30 s. A
//   file versions share by a hard link is read-only (AD-11): made writable only to move it, then read-only again.
// - **Copy** from another board under the root: read through a no-follow handle into this board's staging, checked by
//   its bytes, then added as above.
//
// Nothing here logs a file name or content: log lines carry the slug, counts and codes.

import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { lstat, mkdir, readdir, rm, rmdir } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';

import type { MediaAddResponse, MediaAsset, MediaChunkResponse, MediaCleanResponse, MediaCopyResponse, MediaListResponse, OkResponse } from '../../../shared/api.ts';
import { isBoardMediaRel, mediaFileName, mediaNameKey, usedMediaRels } from '../../../shared/board/media-rel.ts';
import { parseBoard } from '../../../shared/board/parse.ts';
import type { BoardFile } from '../../../shared/board/schema.ts';
import { BOARD_MEDIA_BYTES_MAX, BOARD_MEDIA_FILES_MAX, MEDIA_READ_CHUNK_BYTES, REFERENCE_UNDO_MS } from '../../../shared/limits.ts';
import type { ChangeHub, Logger, SelfWrites } from '../../context.ts';
import { ApiError } from '../../http.ts';
import { moveNoReplace, realUserFolder, resolveInside, resolvePlainTarget, samePath } from '../../paths.ts';
import { isReadOnly, setReadOnly } from '../../read-only.ts';
import { uniqueReferenceName } from '../../../shared/file-name.ts';
import { createLetterCase, type ReadNames } from '../letter-case.ts';
import { boardTextOf, mediaTotals, readBoardFile, type BoardTarget } from '../board-store.ts';
import { handleSource, mediaDisplayName, openNoFollow, sha256OfFile, sniffMedia, type MediaFacts } from './sniff.ts';

// ---- sentences ----

import { MEDIA_FOLDER_MESSAGE, MEDIA_GONE_MESSAGE, MEDIA_UNDO_GONE_MESSAGE, MEDIA_ASSETS_LINK_MESSAGE, MEDIA_BOARD_UNREADABLE_MESSAGE, MEDIA_BUSY_MESSAGE, MEDIA_KEEPS_APPEARING_MESSAGE, mediaTooManyFilesMessage, mediaOverBoardCapMessage } from '../../../shared/board/media-messages.ts';

export { MEDIA_GONE_MESSAGE, MEDIA_UNDO_GONE_MESSAGE, MEDIA_ASSETS_LINK_MESSAGE, MEDIA_BOARD_UNREADABLE_MESSAGE, MEDIA_BUSY_MESSAGE, MEDIA_KEEPS_APPEARING_MESSAGE, mediaTooManyFilesMessage, mediaOverBoardCapMessage };

const ASSETS = 'assets';
/** Tries at a free name before giving up (a file keeps appearing at the name picked). */
const NAME_ATTEMPTS = 3;
/** Entries walked in `assets/` (files and folders), and how deep (`assets/a/b/c.png`). */
const WALK_ENTRIES_MAX = BOARD_MEDIA_FILES_MAX * 3;
const WALK_DEPTH_MAX = 3;
/** File facts remembered by inode, size and time. */
const FACTS_CACHE_MAX = 4_000;
/** Rels one clean-up or one copy takes. */
export const MEDIA_RELS_MAX = BOARD_MEDIA_FILES_MAX;

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;
const isGone = (error: unknown): boolean => codeOf(error) === 'ENOENT' || codeOf(error) === 'ENOTDIR';

export { mediaFileName };

export { usedMediaRels };

type FileFacts = { facts: MediaFacts; sha: string };
type Located = { file: string; size: number; key: string };
type Undo = { slug: string; dir: string; root: string; folder: string; moved: { rel: string; trashed: string; readOnly: boolean }[]; until: number };

export type MediaStore = {
  /** Moves a checked staged file into `assets/`, or reuses the same bytes already there. Takes the board's media lock. */
  add(board: BoardTarget, input: { staged: string; name: string; facts: MediaFacts; sha: string }): Promise<MediaAddResponse>;
  list(board: BoardTarget): Promise<MediaListResponse>;
  read(board: BoardTarget, query: URLSearchParams): Promise<MediaChunkResponse>;
  /** A media file's facts (checked by its bytes) and sha, for previews and posters. Not-found when gone. */
  describe(board: BoardTarget, rel: string): Promise<FileFacts & { size: number }>;
  clean(board: BoardTarget, body: unknown): Promise<MediaCleanResponse>;
  undo(board: BoardTarget, body: unknown): Promise<OkResponse>;
  /** `stage` makes a staging path in the target board for one copied file (the uploads' staging folder). */
  copy(board: BoardTarget, from: BoardTarget, body: unknown, stage: (board: BoardTarget) => Promise<string>): Promise<MediaCopyResponse>;
  /** Runs `fn` under the board's media lock (adds, clean-up and undo never interleave). */
  withLock<T>(slug: string, fn: () => Promise<T>): Promise<T>;
};

export type MediaStoreDeps = {
  hub: Pick<ChangeHub, 'emit'>;
  selfWrites: Pick<SelfWrites, 'record'>;
  log: Logger;
  root: () => string;
  /** Test seams. */
  now?: () => number;
  randomId?: () => string;
  move?: typeof moveNoReplace;
  /** A folder's entry names, as a disk that ignores letter case lists them. */
  readNames?: ReadNames;
};

const stampOf = (ms: number): string => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');

const strictBody = (body: unknown, keys: readonly string[], message: string): Record<string, unknown> => {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new ApiError('bad-request', message);
  const record = body as Record<string, unknown>;
  if (Object.keys(record).some((key) => !keys.includes(key))) throw new ApiError('bad-request', message);
  return record;
};

const relsOf = (value: unknown, message: string): string[] => {
  if (!Array.isArray(value) || value.length === 0 || value.length > MEDIA_RELS_MAX) throw new ApiError('bad-request', message);
  const rels: string[] = [];
  for (const rel of value) {
    if (!isBoardMediaRel(rel)) throw new ApiError('bad-request', 'That is not a picture or video in this board.');
    rels.push(rel);
  }
  return [...new Set(rels)];
};

const wholeNumber = (raw: string | null): number | null => (raw !== null && /^[0-9]{1,15}$/.test(raw) ? Number(raw) : null);

export const createMediaStore = (deps: MediaStoreDeps): MediaStore => {
  const { hub, selfWrites, log } = deps;
  const now = deps.now ?? Date.now;
  const newUndoId = deps.randomId ?? ((): string => `mc_${randomBytes(12).toString('base64url')}`);
  const move = deps.move ?? moveNoReplace;
  const locks = new Map<string, Promise<unknown>>();
  const undos = new Map<string, Undo>();
  const factsCache = new Map<string, FileFacts>();

  const withLock = async <T>(slug: string, fn: () => Promise<T>): Promise<T> => {
    const previous = locks.get(slug) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(fn);
    const tail = run.catch(() => undefined);
    locks.set(slug, tail);
    try {
      return await run;
    } finally {
      if (locks.get(slug) === tail) locks.delete(slug);
    }
  };

  /** The rel as a plain file inside the board: not-found when gone, the link sentence for a link. */
  const locate = async (board: BoardTarget, rel: string): Promise<Located> => {
    let file: string;
    try {
      file = await resolvePlainTarget(board.dir, rel.split('/'));
    } catch (error) {
      if (isGone(error)) throw new ApiError('not-found', MEDIA_GONE_MESSAGE(rel));
      // Refused as not a plain file: a folder there is said to be one (a link keeps the link sentence).
      if (error instanceof ApiError && error.code === 'invalid') {
        const there = await lstat(path.join(board.dir, ...rel.split('/'))).catch(() => null);
        if (there?.isDirectory() === true) throw new ApiError('invalid', MEDIA_FOLDER_MESSAGE(rel));
      }
      throw error;
    }
    const info = await lstat(file).catch((error: unknown) => {
      if (isGone(error)) throw new ApiError('not-found', MEDIA_GONE_MESSAGE(rel));
      throw error;
    });
    return { file, size: info.size, key: `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}` };
  };

  /**
   * `locate` for a rel a request or a board names (the store's own listing names files as they are): a file there only
   * in another letter case is gone, also on a disk that ignores case (Windows, macOS), as the board's check says.
   */
  const locateAsked = async (board: BoardTarget, rel: string): Promise<Located> => {
    const located = await locate(board, rel);
    if ((await createLetterCase(board.dir, deps.readNames)(rel)) === 'case') throw new ApiError('not-found', MEDIA_GONE_MESSAGE(rel));
    return located;
  };

  /** What a located file is and its sha256, from the cache when the file is unchanged. Null when it is not media. */
  const factsOf = async (located: Located, name: string): Promise<FileFacts | null> => {
    const known = factsCache.get(located.key);
    if (known !== undefined) return known;
    const handle = await openNoFollow(located.file);
    let sniffed;
    try {
      const info = await handle.stat();
      if (!info.isFile()) return null;
      sniffed = await sniffMedia(handleSource(handle, info.size), name);
    } finally {
      await handle.close();
    }
    if (!sniffed.ok) return null;
    const entry: FileFacts = { facts: sniffed.facts, sha: await sha256OfFile(located.file) };
    factsCache.set(located.key, entry);
    while (factsCache.size > FACTS_CACHE_MAX) {
      const oldest = factsCache.keys().next().value;
      if (oldest === undefined) break;
      factsCache.delete(oldest);
    }
    return entry;
  };

  /** Plain files under `assets/` (bounded walk, no link entered), as rels with sizes. */
  const walkAssets = async (dir: string): Promise<{ rel: string; size: number }[]> => {
    const out: { rel: string; size: number }[] = [];
    let seen = 0;
    const walk = async (folder: string, prefix: string, depth: number): Promise<void> => {
      const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if ((seen += 1) > WALK_ENTRIES_MAX) return;
        const rel = `${prefix}/${entry.name}`;
        if (entry.isDirectory()) {
          if (depth < WALK_DEPTH_MAX) await walk(path.join(folder, entry.name), rel, depth + 1);
        } else if (entry.isFile() && isBoardMediaRel(rel)) {
          const info = await lstat(path.join(folder, entry.name)).catch(() => null);
          if (info !== null && info.isFile()) out.push({ rel, size: info.size });
        }
      }
    };
    const info = await lstat(path.join(dir, ASSETS)).catch(() => null);
    if (info !== null && info.isDirectory() && !info.isSymbolicLink()) await walk(path.join(dir, ASSETS), ASSETS, 1);
    return out;
  };

  /** `assets/` as a real folder, made when absent (never recursively, never through a link). */
  const ensureAssets = async (dir: string): Promise<string> => {
    const folder = path.join(dir, ASSETS);
    const info = await lstat(folder).catch(() => null);
    if (info === null) {
      await mkdir(folder).catch((error: unknown) => {
        if (codeOf(error) !== 'EEXIST') throw error;
      });
    }
    const again = await lstat(folder);
    if (!again.isDirectory() || again.isSymbolicLink()) throw new ApiError('invalid', MEDIA_ASSETS_LINK_MESSAGE);
    // The realpath must be the lexical path: a junction on Windows reads as a folder to lstat.
    const real = await resolveInside(dir, [ASSETS]);
    if (!samePath(real, path.resolve(folder))) throw new ApiError('invalid', MEDIA_ASSETS_LINK_MESSAGE);
    return folder;
  };

  const assetOf = (rel: string, size: number, entry: FileFacts, reused: boolean): MediaAsset => ({
    rel,
    sha: entry.sha,
    bytes: size,
    kind: entry.facts.kind,
    type: entry.facts.type,
    width: entry.facts.width,
    height: entry.facts.height,
    seconds: entry.facts.seconds,
    codec: entry.facts.codec,
    reused,
  });

  const refusedOf = (name: string, reason: string): MediaAddResponse => ({ asset: null, refused: { name: mediaDisplayName(name), reason } });

  const addUnderLock = async (board: BoardTarget, input: { staged: string; name: string; facts: MediaFacts; sha: string }): Promise<MediaAddResponse> => {
    const staged = await lstat(input.staged);
    const size = staged.size;
    // The same bytes already in `assets/` are reused, never stored twice.
    const files = await walkAssets(board.dir);
    for (const candidate of files) {
      if (candidate.size !== size) continue;
      const located = await locate(board, candidate.rel).catch(() => null);
      const known = located === null ? null : await factsOf(located, candidate.rel).catch(() => null);
      if (known !== null && known.sha === input.sha) return { asset: assetOf(candidate.rel, size, known, true), refused: null };
    }
    const totals = await mediaTotals(board.dir);
    if (totals.files + 1 > BOARD_MEDIA_FILES_MAX) return refusedOf(input.name, mediaTooManyFilesMessage());
    if (totals.bytes + size > BOARD_MEDIA_BYTES_MAX) return refusedOf(input.name, mediaOverBoardCapMessage(input.name));

    const folder = await ensureAssets(board.dir);
    const clean = mediaFileName(input.name, input.facts.type);
    const taken = await readdir(folder).catch(() => [] as string[]);
    for (let attempt = 0; attempt < NAME_ATTEMPTS; attempt += 1) {
      const finalName = uniqueReferenceName(clean, taken);
      if (finalName === null) return refusedOf(input.name, `There are already too many files called ${mediaDisplayName(clean)} in this board.`);
      const rel = `${ASSETS}/${finalName}`;
      if (!isBoardMediaRel(rel)) return refusedOf(input.name, `${mediaDisplayName(input.name)} has a name Design Chamber can't save. Rename it and try again.`);
      const target = await resolvePlainTarget(board.dir, [ASSETS, finalName], { allowAbsent: true });
      // Recorded before the move: the watcher may see the file the moment it lands, and must know it as ours.
      selfWrites.record(board.slug, rel, input.sha, null);
      const outcome = await move(input.staged, target);
      if (outcome === 'busy') throw new ApiError('conflict', MEDIA_BUSY_MESSAGE);
      if (outcome === 'exists') {
        taken.push(finalName); // a file appeared at that name meanwhile: nothing of it was touched
        continue;
      }
      const placed = await lstat(target);
      factsCache.set(`${placed.dev}:${placed.ino}:${placed.size}:${placed.mtimeMs}`, { facts: input.facts, sha: input.sha });
      hub.emit({ slug: board.slug, kind: 'files', files: [rel], origin: 'user' });
      return { asset: assetOf(rel, size, { facts: input.facts, sha: input.sha }, false), refused: null };
    }
    throw new ApiError('conflict', MEDIA_KEEPS_APPEARING_MESSAGE);
  };

  const describe: MediaStore['describe'] = async (board, rel) => {
    if (!isBoardMediaRel(rel, { allowEmbeds: true })) throw new ApiError('bad-request', 'That is not a picture or video in this board.');
    const located = await locateAsked(board, rel);
    const entry = await factsOf(located, rel);
    if (entry === null) throw new ApiError('invalid', `${mediaDisplayName(rel)} isn't a picture or video Design Chamber can show.`);
    return { ...entry, size: located.size };
  };

  const loadBoard = async (board: BoardTarget): Promise<BoardFile | null> => {
    const read = await readBoardFile(board.dir);
    if (read.kind !== 'ok') return null;
    const text = boardTextOf(read.bytes);
    const parsed = text === null ? null : parseBoard(text);
    return parsed !== null && parsed.ok ? parsed.board : null;
  };

  const sweepUndos = (): void => {
    const at = now();
    for (const [id, undo] of undos) if (undo.until <= at) undos.delete(id);
  };

  /** A fresh `<root>/.trash/<slug>-media-<stamp>[-n]/` folder, contained. */
  const trashFolder = async (root: string, slug: string): Promise<string> => {
    const trashRoot = await resolveInside(root, ['.trash']);
    await mkdir(trashRoot, { recursive: true });
    const base = `${slug}-media-${stampOf(now())}`;
    for (let suffix = 1; suffix < 100; suffix += 1) {
      const name = suffix === 1 ? base : `${base}-${suffix}`;
      try {
        await mkdir(path.join(trashRoot, name));
        return await resolveInside(root, ['.trash', name]);
      } catch (error) {
        if (codeOf(error) !== 'EEXIST') throw error;
      }
    }
    throw new ApiError('conflict', 'The trash has too many folders made this second. Try again.');
  };

  /** Writable for a move (a read-only file is one versions share by a hard link); answers whether it was read-only. */
  const unlockForMove = async (file: string): Promise<boolean> => {
    // POSIX moves a read-only file as it is (its mode goes with it), so nothing is changed there. Windows refuses to
    // remove one, so it is made writable for the move and marked again after.
    if (process.platform !== 'win32') return false;
    const readOnly = await isReadOnly(file);
    // Through a handle that refuses a link: a file swapped for one meanwhile is never changed, and the move refuses it.
    if (readOnly) await setReadOnly(file, false);
    return readOnly;
  };

  return {
    add: (board, input) => withLock(board.slug, () => addUnderLock(board, input)),

    async list(board) {
      const loaded = await loadBoard(board);
      const used = loaded === null ? null : usedMediaRels(loaded);
      const files: MediaListResponse['files'] = [];
      let bytes = 0;
      for (const file of await walkAssets(board.dir)) {
        bytes += file.size;
        const located = await locate(board, file.rel).catch(() => null);
        const entry = located === null ? null : await factsOf(located, file.rel).catch(() => null);
        if (entry === null) continue;
        // An unreadable board counts every file as used, so nothing is offered for clean-up.
        files.push({ ...assetOf(file.rel, file.size, entry, false), used: used === null || used.has(mediaNameKey(file.rel)) });
      }
      const totals = await mediaTotals(board.dir);
      return { files, bytes: Math.max(bytes, totals.bytes), limitBytes: BOARD_MEDIA_BYTES_MAX, limitFiles: BOARD_MEDIA_FILES_MAX };
    },

    async read(board, query) {
      const rel = query.get('rel');
      if (!isBoardMediaRel(rel, { allowEmbeds: true })) throw new ApiError('bad-request', 'That is not a picture or video in this board.');
      const offset = wholeNumber(query.get('offset'));
      const length = wholeNumber(query.get('length'));
      if (offset === null || length === null || length === 0 || length > MEDIA_READ_CHUNK_BYTES) throw new ApiError('bad-request', `Read a picture or video at most ${MEDIA_READ_CHUNK_BYTES / (1024 * 1024)} MB at a time.`);
      const located = await locateAsked(board, rel);
      if (offset > located.size) throw new ApiError('bad-request', 'That read starts past the end of the file.');
      // The first chunk checks again what the file is: one the agent swapped for something else is never served.
      const entry = offset === 0 || !factsCache.has(located.key) ? await factsOf(located, rel) : (factsCache.get(located.key) ?? null);
      if (entry === null) throw new ApiError('invalid', `${mediaDisplayName(rel)} isn't a picture or video Design Chamber can show.`);
      let handle;
      try {
        handle = await openNoFollow(located.file);
      } catch (error) {
        if (isGone(error)) throw new ApiError('not-found', MEDIA_GONE_MESSAGE(rel));
        if (codeOf(error) === 'ELOOP') throw new ApiError('invalid', MEDIA_GONE_MESSAGE(rel));
        throw error;
      }
      try {
        const info = await handle.stat();
        // Changed between the check and the open: the guest reads again from the start.
        if (`${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}` !== located.key) throw new ApiError('stale', 'The file changed while it was being read. Read it again.');
        const bytes = await handleSource(handle, info.size).read(offset, length);
        return { data: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64'), total: info.size, sha: entry.sha };
      } finally {
        await handle.close();
      }
    },

    describe,

    async clean(board, body) {
      const record = strictBody(body, ['rels'], 'The clean-up request is not valid.');
      const rels = relsOf(record.rels, 'Say which files to clean up.');
      return withLock(board.slug, async () => {
        const loaded = await loadBoard(board);
        if (loaded === null) throw new ApiError('conflict', MEDIA_BOARD_UNREADABLE_MESSAGE);
        const used = usedMediaRels(loaded);
        const root = deps.root();
        const moved: Undo['moved'] = [];
        let folder: string | null = null;
        try {
          for (const rel of rels) {
            if (used.has(mediaNameKey(rel))) continue; // a file an item shows is never cleaned up
            const located = await locateAsked(board, rel).catch((error: unknown) => {
              if (error instanceof ApiError && error.code === 'not-found') return null;
              throw error;
            });
            if (located === null) continue;
            folder ??= await trashFolder(root, board.slug);
            const target = path.join(folder, ...rel.split('/'));
            await mkdir(path.dirname(target), { recursive: true });
            const readOnly = await unlockForMove(located.file);
            const outcome = await move(located.file, target);
            if (outcome !== 'moved') {
              if (readOnly) await setReadOnly(located.file, true).catch(() => undefined);
              throw new ApiError('conflict', outcome === 'busy' ? MEDIA_BUSY_MESSAGE : 'The trash already holds a file of that name. Try again.');
            }
            if (readOnly) await setReadOnly(target, true).catch(() => undefined);
            selfWrites.record(board.slug, rel, null, null);
            moved.push({ rel, trashed: target, readOnly });
          }
        } catch (error) {
          log.warn('board.media-clean-failed', { slug: board.slug, moved: moved.length, code: error instanceof ApiError ? error.code : (codeOf(error) ?? 'error') });
          if (moved.length === 0) {
            if (folder !== null) await rm(folder, { recursive: true, force: true }).catch(() => undefined);
            throw error;
          }
        }
        if (moved.length > 0) hub.emit({ slug: board.slug, kind: 'files', files: moved.map((one) => one.rel), origin: 'user' });
        sweepUndos();
        const undoId = newUndoId();
        if (folder !== null) undos.set(undoId, { slug: board.slug, dir: board.dir, root, folder, moved, until: now() + REFERENCE_UNDO_MS });
        return { undoId, moved: moved.length };
      });
    },

    async undo(board, body) {
      const record = strictBody(body, ['undoId'], 'The undo request is not valid.');
      const undoId = record.undoId;
      if (typeof undoId !== 'string' || !/^mc_[A-Za-z0-9_-]{8,40}$/.test(undoId)) throw new ApiError('bad-request', 'That is not an undo id.');
      sweepUndos();
      const undo = undos.get(undoId);
      if (undo === undefined || undo.slug !== board.slug || !samePath(undo.root, deps.root())) throw new ApiError('not-found', MEDIA_UNDO_GONE_MESSAGE);
      return withLock(board.slug, async () => {
        // Taken once: a second click finds nothing to undo.
        if (!undos.delete(undoId)) throw new ApiError('not-found', MEDIA_UNDO_GONE_MESSAGE);
        let blocked = 0;
        const back: string[] = [];
        const root = await realUserFolder(undo.root);
        for (const one of undo.moved) {
          // The trashed file must still be the plain file this run moved there.
          const trashedRel = path.relative(root, one.trashed).split(path.sep);
          const trashed = await resolvePlainTarget(root, trashedRel).catch(() => null);
          if (trashed === null) {
            blocked += 1;
            continue;
          }
          const steps = one.rel.split('/');
          // `assets/` (and a sub-folder the file was in) made again if it went meanwhile, contained, never through a link.
          const parent = await ensureAssets(board.dir)
            .then(() => resolveInside(board.dir, steps.slice(0, -1)))
            .then(async (folder) => {
              await mkdir(folder, { recursive: true });
              return folder;
            })
            .catch(() => null);
          const target = parent === null ? null : await resolvePlainTarget(board.dir, steps, { allowAbsent: true }).catch(() => null);
          if (target === null) {
            blocked += 1;
            continue;
          }
          if (one.readOnly) await unlockForMove(trashed);
          const outcome = await move(trashed, target);
          if (outcome !== 'moved') {
            blocked += 1;
            if (one.readOnly) await setReadOnly(trashed, true).catch(() => undefined);
            continue;
          }
          if (one.readOnly) await setReadOnly(target, true).catch(() => undefined);
          back.push(one.rel);
        }
        await rmdir(undo.folder).catch(() => undefined); // only when empty; nested folders stay until the trash is emptied
        if (back.length > 0) hub.emit({ slug: board.slug, kind: 'files', files: back, origin: 'user' });
        if (blocked > 0) {
          const files = blocked === 1 ? '1 file' : `${blocked} files`;
          throw new ApiError('conflict', `${files} couldn't be put back: a file of the same name is there now, or it left the trash.`);
        }
        return { ok: true as const };
      });
    },

    async copy(board, from, body, stage) {
      const record = strictBody(body, ['fromSlug', 'rels'], 'The paste request is not valid.');
      const rels = relsOf(record.rels, 'Say which files to paste.');
      const answers: MediaCopyResponse = [];
      for (const rel of rels) {
        let staged: string | null = null;
        try {
          const located = await locateAsked(from, rel);
          const entry = await factsOf(located, rel);
          if (entry === null) {
            answers.push(refusedOf(rel, `${mediaDisplayName(rel)} isn't a picture or video Design Chamber can show.`));
            continue;
          }
          const into = await stage(board);
          staged = into;
          // Read through a handle that refuses a link, so a file swapped for a link after the check is never copied.
          const handle = await openNoFollow(located.file);
          try {
            // `autoClose: false`: the handle is closed here once, after the stream ends (closing it twice throws).
            await pipeline(handle.createReadStream({ autoClose: false, start: 0 }), createWriteStream(into, { flags: 'wx' }));
          } finally {
            await handle.close();
          }
          // The copy is checked by its own bytes: that is what lands in this board.
          const copied = await (async () => {
            const h = await openNoFollow(into);
            try {
              const info = await h.stat();
              return await sniffMedia(handleSource(h, info.size), rel);
            } finally {
              await h.close();
            }
          })();
          if (!copied.ok) {
            answers.push(refusedOf(rel, copied.reason));
            continue;
          }
          const sha = await sha256OfFile(into);
          answers.push(await withLock(board.slug, () => addUnderLock(board, { staged: into, name: path.posix.basename(rel), facts: copied.facts, sha })));
        } catch (error) {
          // One file that can't be copied (gone, a link, a folder, a full disk) is that file's answer; the rest go on,
          // so the files that already landed are reported, not lost behind an error.
          if (error instanceof ApiError && error.code === 'not-found') answers.push(refusedOf(rel, MEDIA_GONE_MESSAGE(rel)));
          else if (codeOf(error) === 'ENOSPC' || codeOf(error) === 'EDQUOT') answers.push(refusedOf(rel, 'The disk is full.'));
          else if (error instanceof ApiError) answers.push(refusedOf(rel, error.message));
          else {
            log.warn('board.media-copy-failed', { slug: board.slug, code: codeOf(error) ?? 'error' });
            answers.push(refusedOf(rel, `${mediaDisplayName(rel)} couldn't be copied. Try again.`));
          }
        } finally {
          if (staged !== null) await rm(staged, { force: true }).catch(() => undefined);
        }
      }
      return answers;
    },

    withLock,
  };
};
