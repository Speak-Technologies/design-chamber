// A whiteboard's board.json: the read the editor opens with, and the patch that saves the user's changes
// (documentation/specs/phase-4-whiteboard-technical.md AD-5, AD-7, AD-9, §11, §13).
//
// board.json is the agent's file and the user's (through patches only). Everything read from it is untrusted:
//   - the read is bounded BEFORE any parse (`BOARD_FILE_BYTES_MAX`, checked on the open handle and again on the bytes
//     read, so a file that grows mid-read is still refused), never follows a link (`resolvePlainTarget`, then
//     O_NOFOLLOW where the platform has it) and refuses a folder; a file that does not parse (an agent mid-write) is a
//     state the editor shows, never a throw, and never something a patch writes over;
//   - a patch is a list of item operations (`parseOps`: strict keys, caps), never a file. It is applied to the file as
//     it is on disk only while that file still hashes to the patch's `base`; the result is parsed again and refused on
//     any fatal problem; the "Before your edits" version is taken FIRST (`versions.userEdit`); the bytes are recorded
//     as the service's own BEFORE they are written, then written by compare-and-swap on the base hash
//     (`replaceFileIfHashUnchanged`), so an agent's write that lands in between is never lost: the patch answers 409
//     `stale` and the editor rebases (src/shared/board/rebase.ts) and tries again.
//   - the change event says who wrote (`writer`) and what (`sha`), so the surface that saved ignores its own echo.
//
// Unknown keys and unknown item types travel through `parseBoard`, `applyOps` and `serializeBoard` unchanged.
// Nothing here logs board content: log lines carry the slug, counts and codes only.
//
// The same store keeps a canvas's `drawings.json` (src/service/drawings/store.ts): `BoardFileRules` says which file,
// what a missing one means, which changes a save may make and the sentences. Without it everything is a whiteboard's.

import { createHash, randomBytes } from 'node:crypto';
import { constants, lstat, mkdir, open, readdir } from 'node:fs/promises';
import path from 'node:path';

import type { BoardPatchResponse, BoardProblem as ApiBoardProblem, BoardReadResponse } from '../../shared/api.ts';
import { boardHandEdits } from '../../shared/board/diff.ts';
import { applyOps } from '../../shared/board/ops.ts';
import { parseBoard, parseOps, type BoardProblem, type ParseBoardResult } from '../../shared/board/parse.ts';
import { withSavedPlacement } from '../../shared/board/placement.ts';
import type { BoardFile, BoardOp } from '../../shared/board/schema.ts';
import { serializeBoard } from '../../shared/board/serialize.ts';
import {
  ARTIFACT_SUMMARY_READ_BYTES,
  BOARD_FILE,
  BOARD_FILE_BYTES_MAX,
  BOARD_MEDIA_FILES_MAX,
  BOARD_PATCH_MEMO_MS,
  BOARD_READ_INLINE_BYTES_MAX,
  BOARD_WRITER_ID_PATTERN,
  SHA256_PATTERN,
  UPLOAD_ID_PATTERN,
} from '../../shared/limits.ts';
import type { IsoDate, VersionEntry } from '../../shared/types.ts';
import type { ChangeHub, Logger, SelfWrites, ServiceContext, UploadStore } from '../context.ts';
import { ApiError } from '../http.ts';
import { replaceFileIfHashUnchanged, resolvePlainTarget, writeFileAtomic } from '../paths.ts';
import { splitChunks } from '../render-cache.ts';
import { recordOwnWrite } from '../self-writes.ts';
import { ensureArtifactVersions, toSummary, type VersionsService } from '../versions.ts';
import { appendBoardEdits, createBoardLedger, type BoardLedgerStore } from './ledger.ts';

// ---- the sentences (§11); the editor shows them after "Not saved: " ----

export const BOARD_LINK_MESSAGE = "This board's file is a link, so Design Chamber can't open it here.";
export const BOARD_TOO_LARGE_MESSAGE = "This board's file is bigger than 5 MB, the most a board can hold.";
export const BOARD_MISSING_MESSAGE = 'The agent hasn’t written this board yet.';
export const BOARD_UNREADABLE_MESSAGE = "This board's file can't be read.";
export const BOARD_NEWER_MESSAGE = 'This board was saved by a newer Design Chamber, so it opens read only here.';
/** The file is not the one the change was made on (or can't be read): the editor fetches it, rebases and tries again. */
export const BOARD_STALE_MESSAGE = 'The board changed since your last save. Your changes are kept and saved on top of it.';
export const BOARD_BUSY_MESSAGE = 'Another program is using this file. Close it and try again.';
export const BOARD_SAVE_REFUSED_MESSAGE = "Design Chamber couldn't save that change. Nothing was saved.";
export const BOARD_SAVE_TOO_LARGE_MESSAGE = 'That change would make the board bigger than 5 MB, the most a board can hold. Nothing was saved.';
export const BOARD_DISK_FULL_MESSAGE = 'The disk is full.';
export const BOARD_NOT_WRITABLE_MESSAGE = "Design Chamber can't write to this folder.";
export const BOARD_SEQ_REUSED_MESSAGE = 'That save was already made with other changes. Reload the board and try again.';
export const BOARD_CHUNK_STALE_MESSAGE = 'The board changed while it was being read. Read it again.';

/** What differs between the files this store can keep: a whiteboard's board.json, or a canvas's drawings.json. */
export type BoardFileRules = {
  /** The file, directly inside the item's folder. */
  file: string;
  /** `null`: a missing file is the `missing` state and is never made. Else the text a missing one reads as; the first save makes the file. */
  empty: string | null;
  /** Whether the folder's `assets/` and `.chamber/board-facts.json` belong to this file. */
  ownsFolder: boolean;
  /**
   * The changes a save may make, asked after the file was found to be the one they were made on and before they are
   * applied; `now` is that file. Throws the refusal. Absent: any change `parseOps` takes.
   */
  check?: (board: BoardTarget, ops: readonly BoardOp[], now: BoardFile) => Promise<void>;
  /** Told of every good file that is read for a view, so `check` can know what the file held. */
  seen?: (board: BoardTarget, now: BoardFile) => void;
  /** The refusal of a save the caps cut short. `null`: what fits is saved, as a whiteboard does. */
  fullMessage: string | null;
  /** The refusal of a save that would leave the item too large to keep a version. Absent: not asked. */
  pastVersions?: (over: 'bytes' | 'files') => string;
  words: { missing: string; link: string; tooLarge: string; unreadable: string; newer: string; stale: string; saveRefused: string; saveTooLarge: string; seqReused: string; chunkStale: string };
};

export const WHITEBOARD_FILE_RULES: BoardFileRules = {
  file: BOARD_FILE,
  empty: null,
  ownsFolder: true,
  fullMessage: null,
  words: {
    missing: BOARD_MISSING_MESSAGE,
    link: BOARD_LINK_MESSAGE,
    tooLarge: BOARD_TOO_LARGE_MESSAGE,
    unreadable: BOARD_UNREADABLE_MESSAGE,
    newer: BOARD_NEWER_MESSAGE,
    stale: BOARD_STALE_MESSAGE,
    saveRefused: BOARD_SAVE_REFUSED_MESSAGE,
    saveTooLarge: BOARD_SAVE_TOO_LARGE_MESSAGE,
    seqReused: BOARD_SEQ_REUSED_MESSAGE,
    chunkStale: BOARD_CHUNK_STALE_MESSAGE,
  },
};

/** `<board>/.chamber/board-facts.json` (AD-3, AD-21): counts of a board too large for a summary read. */
export const BOARD_FACTS_SEGMENTS: readonly string[] = ['.chamber', 'board-facts.json'];
const BOARD_FACTS_MAX_BYTES = 4096;
/** Versions read, newest first, looking for the last board.json that parses (§8.2). */
export const LAST_GOOD_VERSIONS_MAX = 10;
/** Boards whose text is held for chunked reads (each at most 5 MB). */
const CHUNK_BOARDS_MAX = 3;
/** `(slug, writer, seq)` answers remembered at once. */
const MEMO_ENTRIES_MAX = 1000;
/** A CAS refused because another handle has the file open (Windows) is tried again after these pauses (AD-7). */
const BUSY_RETRY_MS: readonly number[] = [40, 80, 120];
/** Entries of `assets/` walked for the media totals, and how deep. */
const MEDIA_SCAN_ENTRIES_MAX = BOARD_MEDIA_FILES_MAX * 3;
const MEDIA_SCAN_DEPTH_MAX = 4;
const PROBLEMS_MAX = 50;

export const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// ---- the bounded read ----

export type BoardFileRead =
  | { kind: 'ok'; bytes: Buffer; sha: string; mtimeMs: number }
  | { kind: 'missing' }
  /** A link (the file, or a folder on the way), a folder, a device, or a path that leaves the board. */
  | { kind: 'link' }
  | { kind: 'too-large'; size: number }
  | { kind: 'unreadable' };

/**
 * board.json's bytes, at most `maxBytes`, with their sha256. The size is checked on the open handle before a byte is
 * read and the read itself stops one byte past the cap. No link is followed and nothing here throws for a bad file.
 */
export const readBoardFile = async (dir: string, maxBytes: number = BOARD_FILE_BYTES_MAX, name: string = BOARD_FILE): Promise<BoardFileRead> => {
  let file: string;
  try {
    file = await resolvePlainTarget(dir, [name]);
  } catch (error) {
    const code = codeOf(error);
    if (code === 'ENOENT' || code === 'ENOTDIR') return { kind: 'missing' };
    // `resolvePlainTarget` refuses a link, a folder and a step out with an ApiError; any other failure is the disk's.
    return error instanceof ApiError ? { kind: 'link' } : { kind: 'unreadable' };
  }
  try {
    // O_NOFOLLOW (POSIX): a link swapped in after the check above is refused by the open itself.
    const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const info = await handle.stat();
      if (!info.isFile()) return { kind: 'link' };
      if (info.size > maxBytes) return { kind: 'too-large', size: info.size };
      const buffer = Buffer.alloc(Math.min(maxBytes, info.size) + 1);
      let filled = 0;
      while (filled < buffer.length) {
        const { bytesRead } = await handle.read(buffer, filled, buffer.length - filled, filled);
        if (bytesRead === 0) break;
        filled += bytesRead;
      }
      // It grew between the stat and the read: read to the cap to say which side of it the file is on.
      if (filled > info.size) {
        const rest = Buffer.alloc(maxBytes + 1 - filled);
        let more = 0;
        while (more < rest.length) {
          const { bytesRead } = await handle.read(rest, more, rest.length - more, filled + more);
          if (bytesRead === 0) break;
          more += bytesRead;
        }
        if (filled + more > maxBytes) return { kind: 'too-large', size: filled + more };
        const bytes = Buffer.concat([buffer.subarray(0, filled), rest.subarray(0, more)]);
        return { kind: 'ok', bytes, sha: sha256Of(bytes), mtimeMs: info.mtimeMs };
      }
      const bytes = buffer.subarray(0, filled);
      return { kind: 'ok', bytes, sha: sha256Of(bytes), mtimeMs: info.mtimeMs };
    } finally {
      await handle.close();
    }
  } catch (error) {
    const code = codeOf(error);
    if (code === 'ENOENT') return { kind: 'missing' };
    if (code === 'ELOOP' || code === 'EISDIR') return { kind: 'link' };
    return { kind: 'unreadable' };
  }
};

/** The bytes as text when they are UTF-8 (a round trip gives the same bytes), else null. */
export const boardTextOf = (bytes: Buffer): string | null => {
  const text = bytes.toString('utf8');
  return Buffer.from(text, 'utf8').equals(bytes) ? text : null;
};

/** A parse problem as routes answer it. */
const apiProblem = (problem: BoardProblem): ApiBoardProblem => ({
  level: problem.fatal ? 'error' : 'warning',
  code: problem.code,
  message: problem.message,
  id: problem.id ?? null,
  line: problem.line ?? null,
});

/** At most 50 problems, errors first, the fatal one leading. */
export const problemsOf = (parsed: ParseBoardResult): ApiBoardProblem[] => {
  const all = parsed.ok ? parsed.problems : [parsed.fatal, ...parsed.problems.filter((problem) => problem !== parsed.fatal)];
  const mapped = all.map(apiProblem);
  return [...mapped.filter((problem) => problem.level === 'error'), ...mapped.filter((problem) => problem.level === 'warning')].slice(0, PROBLEMS_MAX);
};

// ---- media totals and the facts file ----

/** Regular files under `assets/` (no link followed, bounded walk): what the editor shows as media used. */
export const mediaTotals = async (dir: string): Promise<{ bytes: number; files: number }> => {
  let bytes = 0;
  let files = 0;
  let seen = 0;
  const walk = async (folder: string, depth: number): Promise<void> => {
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (seen >= MEDIA_SCAN_ENTRIES_MAX) return;
      seen += 1;
      // A Dirent of a link is neither a file nor a folder here: links are never counted or entered.
      if (entry.isDirectory()) {
        if (depth < MEDIA_SCAN_DEPTH_MAX) await walk(path.join(folder, entry.name), depth + 1);
      } else if (entry.isFile()) {
        const info = await lstat(path.join(folder, entry.name)).catch(() => null);
        if (info !== null && info.isFile()) {
          bytes += info.size;
          files += 1;
        }
      }
    }
  };
  const assets = path.join(dir, 'assets');
  const info = await lstat(assets).catch(() => null);
  if (info !== null && info.isDirectory() && !info.isSymbolicLink()) await walk(assets, 1);
  return { bytes, files };
};

export type BoardFacts = { sha: string; size: number; mtimeMs: number; pages: number; items: number; media: { bytes: number; files: number } };

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** `.chamber/board-facts.json` as far as it validates (service-written, but anything in the folder can write it). */
export const readBoardFacts = async (dir: string): Promise<BoardFacts | null> => {
  try {
    const file = await resolvePlainTarget(dir, BOARD_FACTS_SEGMENTS);
    const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size > BOARD_FACTS_MAX_BYTES) return null;
      const raw = JSON.parse((await handle.readFile()).toString('utf8')) as unknown;
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
      const { sha, size, mtimeMs, pages, items, media } = raw as Record<string, unknown>;
      if (typeof sha !== 'string' || !SHA256_PATTERN.test(sha) || !isCount(size) || !isCount(mtimeMs) || !isCount(pages) || !isCount(items)) return null;
      const m = typeof media === 'object' && media !== null ? (media as Record<string, unknown>) : {};
      return { sha, size, mtimeMs, pages, items, media: { bytes: isCount(m.bytes) ? m.bytes : 0, files: isCount(m.files) ? m.files : 0 } };
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
};

/** Written after a validated read or write of a board too large for a summary read. `.chamber` is never made recursively. */
const writeBoardFacts = async (dir: string, facts: BoardFacts): Promise<void> => {
  const chamber = path.join(dir, '.chamber');
  const info = await lstat(chamber).catch(() => null);
  if (info === null) {
    await mkdir(chamber).catch((error: unknown) => {
      if (codeOf(error) !== 'EEXIST') throw error;
    });
  } else if (!info.isDirectory() || info.isSymbolicLink()) return;
  const target = await resolvePlainTarget(dir, BOARD_FACTS_SEGMENTS, { allowAbsent: true });
  await writeFileAtomic(target, `${JSON.stringify(facts)}\n`, { createDirs: false });
};

// ---- the patch body ----

export type BoardPatchInput = { base: string; writer: string; seq: number; ops: unknown[] | null; uploadId: string | null };

const PATCH_KEYS: ReadonlySet<string> = new Set(['base', 'writer', 'seq', 'ops', 'uploadId']);

/** The shape of a patch request: strict keys, the base hash, the writer id, the sequence number, ops or an upload (never both). */
export const parseBoardPatchBody = (body: unknown): BoardPatchInput => {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new ApiError('bad-request', 'The save request is not valid.');
  const record = body as Record<string, unknown>;
  const extra = Object.keys(record).find((key) => !PATCH_KEYS.has(key));
  if (extra !== undefined) throw new ApiError('bad-request', "The save request has a field Design Chamber doesn't know.");
  const { base, writer, seq, ops, uploadId } = record;
  if (typeof base !== 'string' || !SHA256_PATTERN.test(base)) throw new ApiError('bad-request', 'The save request does not say which board it was made on.');
  if (typeof writer !== 'string' || !BOARD_WRITER_ID_PATTERN.test(writer)) throw new ApiError('bad-request', 'The save request does not say which view made it.');
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) throw new ApiError('bad-request', 'The save request has no valid number.');
  if ((ops === undefined) === (uploadId === undefined)) throw new ApiError('bad-request', 'Send the changes or an upload of them, not both.');
  if (ops !== undefined) {
    if (!Array.isArray(ops)) throw new ApiError('bad-request', 'The change list must be a list.');
    return { base, writer, seq, ops, uploadId: null };
  }
  if (typeof uploadId !== 'string' || !UPLOAD_ID_PATTERN.test(uploadId)) throw new ApiError('bad-request', 'The upload id is not valid.');
  return { base, writer, seq, ops: null, uploadId };
};

// ---- the store ----

/** The whiteboard a route resolved: its folder is contained and its type checked (`assertWhiteboard`). */
export type BoardTarget = { slug: string; dir: string };

export type BoardStore = {
  /** The board file's part of `GET /whiteboards/:slug/board`; the route adds the comments. */
  read(board: BoardTarget, options?: { lastGood?: boolean }): Promise<Omit<BoardReadResponse, 'comments'>>;
  /** One chunk of a board too large to answer inline. 409 `stale` when the key is no longer held. */
  chunk(board: BoardTarget, key: string, n: number): string;
  patch(board: BoardTarget, body: unknown): Promise<BoardPatchResponse>;
  /** The board as it is on disk, parsed, for prompts and reads that quote it. Never throws for a bad file. */
  load(board: BoardTarget): Promise<{ ok: true; board: BoardFile; sha: string } | { ok: false; state: Exclude<BoardReadResponse['state'], 'ok'> }>;
  readonly ledger: BoardLedgerStore;
};

export type BoardStoreDeps = {
  versions: VersionsService;
  selfWrites: Pick<SelfWrites, 'record' | 'forget'>;
  hub: Pick<ChangeHub, 'emit'>;
  uploads: Pick<UploadStore, 'take'>;
  log: Logger;
  ledger?: BoardLedgerStore;
  /** Told of each save that happened, with the board before it (the guard holds it while a turn runs). `save`: the file's sha256 before and after, and its bytes. Never throws. */
  note?: (slug: string, file: string, before: BoardFile, ops: readonly BoardOp[], save: { base: string; sha: string; bytes: Buffer }) => Promise<void>;
  /** Test seams. */
  now?: () => number;
  memoMs?: number;
  replaceFile?: typeof replaceFileIfHashUnchanged;
  /** Which file this store keeps and how; a whiteboard's by default. */
  rules?: BoardFileRules;
};

/** `was`: the sha256 the file must still have when it is replaced; null when it must still be missing. */
type PatchPlan = { file: string; was: string | null; bytes: Buffer; sha: string; before: BoardFile; after: BoardFile; unchanged: boolean };
type Memo = { at: number; digest: string; answer: Promise<BoardPatchResponse> };

/** A write failure as the sentence the editor shows (§11); anything else is rethrown as it is. */
const writeFailure = (error: unknown): unknown => {
  const code = codeOf(error);
  if (code === 'ENOSPC' || code === 'EDQUOT') return new ApiError('invalid', BOARD_DISK_FULL_MESSAGE);
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return new ApiError('invalid', BOARD_NOT_WRITABLE_MESSAGE);
  return error;
};

const stateOf = (read: Exclude<BoardFileRead, { kind: 'ok' }>): Exclude<BoardReadResponse['state'], 'ok' | 'newer'> =>
  read.kind === 'missing' ? 'missing' : read.kind === 'link' ? 'link' : read.kind === 'too-large' ? 'too-large' : 'invalid';

export const createBoardStore = (deps: BoardStoreDeps): BoardStore => {
  const { versions, selfWrites, hub, uploads, log, note } = deps;
  const rules = deps.rules ?? WHITEBOARD_FILE_RULES;
  const { words, pastVersions } = rules;
  const ledger = deps.ledger ?? createBoardLedger({ log });
  const now = deps.now ?? Date.now;
  const memoMs = deps.memoMs ?? BOARD_PATCH_MEMO_MS;
  const replaceFile = deps.replaceFile ?? replaceFileIfHashUnchanged;
  /** Insertion order is age: the first key is the oldest. */
  const chunks = new Map<string, { key: string; parts: string[] }>();
  const memo = new Map<string, Memo>();

  const sweepMemo = (): void => {
    const at = now();
    for (const [key, entry] of memo) {
      if (at - entry.at > memoMs || memo.size > MEMO_ENTRIES_MAX) memo.delete(key);
      else break; // insertion order: the rest are newer
    }
  };

  /** The file as it is, or the empty one it stands for when it may be missing (`fresh`). */
  const readFileNow = async (dir: string): Promise<BoardFileRead & { fresh?: true }> => {
    const found = await readBoardFile(dir, BOARD_FILE_BYTES_MAX, rules.file);
    if (found.kind !== 'missing' || rules.empty === null) return found;
    const bytes = Buffer.from(rules.empty, 'utf8');
    return { kind: 'ok', bytes, sha: sha256Of(bytes), mtimeMs: 0, fresh: true };
  };

  /** The parser names the file it was written for; a problem of another file names that one. */
  const problemsHere = (parsed: ParseBoardResult): ApiBoardProblem[] => {
    const problems = problemsOf(parsed);
    return rules.file === BOARD_FILE ? problems : problems.map((problem) => ({ ...problem, message: problem.message.replaceAll(BOARD_FILE, rules.file) }));
  };

  const keepFacts = async (board: BoardTarget, facts: Omit<BoardFacts, 'media'>): Promise<void> => {
    if (!rules.ownsFolder) return;
    if (facts.size <= ARTIFACT_SUMMARY_READ_BYTES) return; // a summary reads such a board itself
    try {
      const known = await readBoardFacts(board.dir);
      if (known !== null && known.sha === facts.sha && known.size === facts.size && known.mtimeMs === facts.mtimeMs) return;
      await writeBoardFacts(board.dir, { ...facts, media: await mediaTotals(board.dir) });
    } catch (error) {
      log.warn('board.facts-not-saved', { slug: board.slug, code: codeOf(error) ?? 'error' });
    }
  };

  /** The newest version whose file parses, at most `LAST_GOOD_VERSIONS_MAX` read. */
  const lastGoodOf = async (board: BoardTarget): Promise<BoardReadResponse['lastGood']> => {
    try {
      const list = await versions.list(board.slug);
      const newestFirst = [...list.versions].sort((a, b) => b.n - a.n).slice(0, LAST_GOOD_VERSIONS_MAX);
      for (const version of newestFirst) {
        const { source } = await versions.readTree(board.slug, version.id);
        const file = await source.read(rules.file);
        if (file === null || file.bytes.byteLength > BOARD_FILE_BYTES_MAX) continue;
        const text = boardTextOf(Buffer.from(file.bytes));
        if (text !== null && parseBoard(text).ok) return { versionId: version.id, n: version.n, created: version.created };
      }
    } catch (error) {
      log.warn('board.last-good-failed', { slug: board.slug, code: error instanceof ApiError ? error.code : (codeOf(error) ?? 'error') });
    }
    return null;
  };

  const load: BoardStore['load'] = async (board) => {
    const read = await readFileNow(board.dir);
    if (read.kind !== 'ok') return { ok: false, state: stateOf(read) };
    const text = boardTextOf(read.bytes);
    const parsed = text === null ? null : parseBoard(text);
    if (parsed === null || !parsed.ok) return { ok: false, state: 'invalid' };
    return { ok: true, board: parsed.board, sha: read.sha };
  };

  const read: BoardStore['read'] = async (board, options = {}) => {
    const media = rules.ownsFolder ? await mediaTotals(board.dir) : { bytes: 0, files: 0 };
    const file = await readFileNow(board.dir);
    const lastGood = async (): Promise<BoardReadResponse['lastGood']> => (options.lastGood === true ? lastGoodOf(board) : null);
    if (file.kind !== 'ok') {
      const message = file.kind === 'missing' ? words.missing : file.kind === 'link' ? words.link : file.kind === 'too-large' ? words.tooLarge : words.unreadable;
      const code = file.kind === 'too-large' ? 'board-too-big' : file.kind === 'link' ? 'board-link-file' : file.kind === 'missing' ? 'board-missing' : 'board-unreadable';
      return {
        state: stateOf(file),
        sha: null,
        bytes: file.kind === 'too-large' ? file.size : 0,
        text: null,
        chunk: null,
        problems: file.kind === 'missing' ? [] : [{ level: 'error', code, message, id: null, line: null }],
        lastGood: await lastGood(),
        media,
      };
    }
    const bytes = file.bytes.byteLength;
    const text = boardTextOf(file.bytes);
    if (text === null) {
      const problem: ApiBoardProblem = { level: 'error', code: 'board-not-json', message: `${rules.file} is not UTF-8 text.`, id: null, line: null };
      return { state: 'invalid', sha: file.sha, bytes, text: null, chunk: null, problems: [problem], lastGood: await lastGood(), media };
    }
    const parsed = parseBoard(text);
    if (!parsed.ok) return { state: 'invalid', sha: file.sha, bytes, text: null, chunk: null, problems: problemsHere(parsed), lastGood: await lastGood(), media };
    rules.seen?.(board, parsed.board);
    void keepFacts(board, { sha: file.sha, size: bytes, mtimeMs: file.mtimeMs, pages: parsed.counts.pages, items: parsed.counts.items + parsed.counts.topics });
    let chunk: BoardReadResponse['chunk'] = null;
    if (bytes > BOARD_READ_INLINE_BYTES_MAX) {
      const parts = splitChunks(text);
      chunks.delete(board.slug);
      chunks.set(board.slug, { key: file.sha, parts });
      while (chunks.size > CHUNK_BOARDS_MAX) {
        const oldest = chunks.keys().next().value;
        if (oldest === undefined) break;
        chunks.delete(oldest);
      }
      chunk = { key: file.sha, count: parts.length };
    }
    return {
      state: parsed.readOnly ? 'newer' : 'ok',
      sha: file.sha,
      bytes,
      text: chunk === null ? text : null,
      chunk,
      problems: problemsHere(parsed),
      // A newer board shows read only as it is: there is nothing to fall back to.
      lastGood: null,
      media,
    };
  };

  const chunk: BoardStore['chunk'] = (board, key, n) => {
    const held = chunks.get(board.slug);
    const part = held !== undefined && held.key === key ? held.parts[n] : undefined;
    if (part === undefined) throw new ApiError('stale', words.chunkStale);
    return part;
  };

  /** Reads, checks and plans; writes nothing. Every refusal here leaves the file and the versions as they were. */
  const precheck = async (board: BoardTarget, base: string, ops: readonly BoardOp[]): Promise<PatchPlan> => {
    // A link, a folder or a step out is refused here with its sentence, before anything is read.
    let file: string;
    try {
      file = await resolvePlainTarget(board.dir, [rules.file], { allowAbsent: rules.empty !== null });
    } catch (error) {
      if (error instanceof ApiError) throw new ApiError('invalid', words.link);
      if (codeOf(error) === 'ENOENT' || codeOf(error) === 'ENOTDIR') throw new ApiError('stale', words.stale);
      throw error;
    }
    const current = await readFileNow(board.dir);
    if (current.kind === 'link') throw new ApiError('invalid', words.link);
    if (current.kind === 'too-large') throw new ApiError('invalid', words.tooLarge);
    // Missing, unreadable, or not the bytes the change was made on: the editor must fetch what is there.
    if (current.kind !== 'ok' || current.sha !== base) throw new ApiError('stale', words.stale);
    const text = boardTextOf(current.bytes);
    const parsed = text === null ? null : parseBoard(text);
    // A file that breaks the rules (an agent mid-write) is never written over: the editor shows its broken state.
    if (parsed === null || !parsed.ok) throw new ApiError('stale', words.stale);
    if (parsed.readOnly) throw new ApiError('conflict', words.newer);
    await rules.check?.(board, ops, parsed.board);
    const { board: after, skipped } = applyOps(parsed.board, ops);
    if (rules.fullMessage !== null && skipped.some((entry) => entry.reason === 'cap')) throw new ApiError('invalid', rules.fullMessage);
    const nextText = serializeBoard(after);
    const bytes = Buffer.from(nextText, 'utf8');
    if (bytes.byteLength > BOARD_FILE_BYTES_MAX) throw new ApiError('invalid', words.saveTooLarge);
    // The result is read back by the same rules as any board file: a fatal problem and nothing is saved.
    const check = parseBoard(nextText);
    if (!check.ok) {
      log.warn('board.patch-result-invalid', { slug: board.slug, code: check.fatal.code, ops: ops.length });
      throw new ApiError('invalid', words.saveRefused);
    }
    return { file, was: current.fresh === true ? null : current.sha, bytes, sha: sha256Of(bytes), before: parsed.board, after: check.board, unchanged: bytes.equals(current.bytes) };
  };

  const runPatch = async (board: BoardTarget, input: { base: string; writer: string }, ops: readonly BoardOp[]): Promise<BoardPatchResponse> => {
    const result = await versions.userEdit<PatchPlan, { plan: PatchPlan }>(board.slug, 'user-edit', {
      staleMessage: words.stale,
      precheck: () => precheck(board, input.base, ops),
      ...(pastVersions === undefined ? {} : { grows: (plan: PatchPlan) => ({ files: plan.unchanged ? [] : [[rules.file, plan.bytes] as const], refusal: pastVersions }) }),
      // Runs after the version is taken, so the file as it was is already kept.
      apply: async (plan) => {
        if (plan.unchanged) return { response: { plan }, written: [] };
        // Recorded BEFORE the write: the watcher may see the new bytes the moment the rename lands, and must find
        // them already known as the service's own (no "the agent changed" event for the user's own save).
        recordOwnWrite(selfWrites, board.slug, rules.file, plan.bytes);
        try {
          for (let attempt = 0; ; attempt += 1) {
            const outcome = await replaceFile(plan.file, plan.was, plan.bytes);
            if (outcome === 'replaced') break;
            if (outcome === 'changed') throw new ApiError('stale', words.stale);
            const pause = BUSY_RETRY_MS[attempt];
            if (pause === undefined) throw new ApiError('conflict', BOARD_BUSY_MESSAGE);
            await sleep(pause);
          }
        } catch (error) {
          // Nothing of ours is at that path: whatever is there now is someone else's and must raise its event.
          selfWrites.forget(board.slug, rules.file);
          throw writeFailure(error);
        }
        return { response: { plan }, written: [[rules.file, plan.bytes]] };
      },
    }).catch((error: unknown) => {
      // The "Before your edits" version is a write too: a full disk or a folder that can't be written says so in
      // its own sentence (422), never as an unexpected problem. A refusal of the service's own passes as it is.
      throw error instanceof ApiError ? error : writeFailure(error);
    });
    const { plan } = result.response;
    const version: VersionEntry | null = result.version;
    if (plan.unchanged) return { sha: input.base, version: version === null ? null : toSummary(version) };

    // The file is saved; what follows only describes it, so a failure here is logged and never fails the save.
    // First, held for the rest of the agent's turn, if one runs: its next save may be a moment away. Never throws.
    await note?.(board.slug, rules.file, plan.before, ops, { base: input.base, sha: plan.sha, bytes: plan.bytes });
    const at: IsoDate = new Date(now()).toISOString();
    try {
      const edits = boardHandEdits(withSavedPlacement(plan.before, ops), plan.after);
      if (edits.length > 0) await ledger.update(board.slug, board.dir, (file) => appendBoardEdits(file, edits, { at, editId: `e_${randomBytes(10).toString('hex')}` }));
    } catch (error) {
      log.warn('board.ledger-not-saved', { slug: board.slug, code: error instanceof ApiError ? error.code : (codeOf(error) ?? 'error') });
    }
    const counts = parseBoard(plan.bytes.toString('utf8'));
    if (counts.ok) {
      const info = await lstat(plan.file).catch(() => null);
      if (info !== null) await keepFacts(board, { sha: plan.sha, size: plan.bytes.byteLength, mtimeMs: info.mtimeMs, pages: counts.counts.pages, items: counts.counts.items + counts.counts.topics });
    }
    hub.emit({ slug: board.slug, kind: 'files', files: [rules.file], origin: 'user', writer: input.writer, sha: plan.sha });
    return { sha: plan.sha, version: version === null ? null : toSummary(version) };
  };

  const patch: BoardStore['patch'] = async (board, body) => {
    const input = parseBoardPatchBody(body);
    sweepMemo();
    const key = `${board.slug}\0${input.writer}\0${input.seq}`;
    const digest = input.ops !== null ? `o:${createHash('sha256').update(JSON.stringify(input.ops)).digest('hex')}` : `u:${input.uploadId ?? ''}`;
    const known = memo.get(key);
    if (known !== undefined) {
      // A retry of the same save answers what the first answered; the same number with other changes is a bug upstream.
      if (known.digest !== digest) throw new ApiError('bad-request', words.seqReused);
      return known.answer;
    }
    let raw: unknown = input.ops;
    if (input.uploadId !== null) {
      const text = uploads.take(input.uploadId);
      try {
        raw = JSON.parse(text) as unknown;
      } catch {
        throw new ApiError('bad-request', 'The uploaded changes are not valid.');
      }
    }
    const checked = parseOps(raw);
    if (!checked.ok) throw new ApiError('bad-request', checked.message);
    const answer = runPatch(board, input, checked.ops);
    const entry: Memo = { at: now(), digest, answer };
    memo.set(key, entry);
    // Only a save that happened is remembered: after a refusal the same number may be sent again.
    answer.catch(() => {
      if (memo.get(key) === entry) memo.delete(key);
    });
    return answer;
  };

  return { read, chunk, patch, load, ledger };
};

// ---- one store per composed service ----

const instances = new WeakMap<ServiceContext, BoardStore>();

export const ensureBoardStore = (ctx: ServiceContext): BoardStore => {
  const existing = instances.get(ctx);
  if (existing !== undefined) return existing;
  const created = createBoardStore({
    versions: ensureArtifactVersions(ctx),
    selfWrites: ctx.selfWrites,
    hub: ctx.hub,
    uploads: ctx.uploads,
    log: ctx.log,
    note: (...saved) => ctx.guard?.noteBoard(...saved) ?? Promise.resolve(),
  });
  instances.set(ctx, created);
  return created;
};
