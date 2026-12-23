// Content-addressed version snapshots (docs/SPEC.md §6.4, §4.9, §9.5).
//
//   .versions/index.json          { version:1, next, versions:[VersionEntry…] }  newest last
//   .versions/objects/<aa>/<sha>  raw file bytes, content-addressed
//
// Tracked set: every file under the design folder except `.versions/**`, `.chamber/**`,
// `.thumb.png` and macOS litter (`.DS_Store`, `._*`); `design.json` is stored with `comments`
// removed (comments live in state.json, which versions never touch). Snapshots: auto after a quiet period, on an agent turn, manual,
// and around restore (restore-point → write files → restored). Dedupe by tree hash; keep the
// newest VERSIONS_KEEP versions and GC unreferenced objects after pruning.
//
// Every mutation for one design runs on a per-slug promise chain: snapshot/restore interleave
// with each other and with the auto timer, never with themselves.
//
// Phase 2.5 (AD-3, §5.2): the same machinery serves design systems through a `VersionTarget`.
// `designVersionTarget` wraps the design store and hub 1:1 (no behaviour change for designs);
// `systems/versions.ts` builds the system target and a second instance. Keys are slugs for
// designs and system ids for systems; index safety, caps, GC and restore are shared, not copied.
//
// Phase 4 (Whiteboard AD-11): a target with `mediaRule: 'link'` (a whiteboard) keeps large media without copying it.
// A tracked picture or video under `assets/` of at least `MEDIA_LINK_MIN_BYTES` is hashed by streaming (never read
// whole) and stored as its object by, in order: a clone (copy on write), a hard link (the asset is then marked
// read-only so nothing changes the stored version in place), a copy within `BOARD_SNAPSHOT_MEDIA_COPY_MAX` per
// snapshot, else by reference (the hash in the file map, no object). Linked and cloned media count against
// `BOARD_MEDIA_BYTES_MAX` + 10 %, not the snapshot caps. Restore puts media back the same way, skips files whose hash
// already matches, clears the read-only mark before it replaces or removes a file, and reports media it can't bring
// back. The index format is unchanged: a by-reference entry is a file-map entry whose object is absent.

import { createHash, randomBytes } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { copyFile, link, lstat, mkdir, open, readdir, readFile, rename, rm, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  mergeServiceFields,
  normalizeServiceState,
  serializeJson,
  stripForVersion,
  DESIGN_JSON_FILE,
} from '../shared/design-json.ts';
import type { VersionHistoryState } from '../shared/api.ts';
import {
  BOARD_MEDIA_BYTES_MAX,
  BOARD_SNAPSHOT_MEDIA_COPY_MAX,
  MEDIA_LINK_MIN_BYTES,
  SHA256_PATTERN,
  SNAPSHOT_BYTES_MAX,
  SNAPSHOT_FILES_MAX,
  TURN_PROMOTE_AUTO_MS,
  TURN_SNAPSHOT_DEDUPE_MS,
  USER_EDIT_COALESCE_MS,
  VERSION_ID_PATTERN,
  VERSION_LABEL_MAX,
  VERSIONS_KEEP,
  VERSION_QUIET_MS,
} from '../shared/limits.ts';
import type {
  JsonObject,
  ServiceState,
  VersionEntry,
  VersionFileChange,
  VersionIndex,
  VersionReason,
  VersionSummary,
} from '../shared/types.ts';
import { ApiError } from './http.ts';
import type { ChangeHub, DesignStore, Logger, ServiceContext } from './context.ts';
import { RefBlocked, type FileSource } from './bundle.ts';
import { mediaKindByName } from '../shared/board/media-sniff.ts';
import { setReadOnly } from './read-only.ts';
import { DRAWINGS_FILE, holdsDrawings } from '../shared/drawings.ts';
import { designFileClass, type DesignFileClass } from '../shared/design-files.ts';
import { ensureArtifactStore, type ArtifactStore, type KnownItem } from './artifacts/store.ts';
import { atomicTempPath, foldsCase, readChamberText, renameWithRetry, resolveInside, resolvePlainTarget } from './paths.ts';
import { DESIGN_FILE_READ_MAX_BYTES } from './root.ts';
import { createDiskNames } from './whiteboard/letter-case.ts';
import {
  DAMAGED_KEEP_MAX,
  DAMAGED_KEEP_MS,
  damagedFileName,
  hashesMentioned,
  highestVersionNumber,
  historyStateOf,
  INDEX_READ_MAX_BYTES,
  isRestorable,
  isSafeRel,
  isMacMetadata,
  isTracked,
  parseDamagedFileName,
  parseIndexText,
  relsToRemoveOnRestore,
  VERSIONS_DIR,
  type DamageKind,
  type IndexHealth,
} from './versions-index.ts';

export { isTracked, VERSIONS_DIR };

const sha256 = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');

/** Tree hash of the empty tracked set (a design folder with no tracked files). */
export const EMPTY_TREE_HASH = sha256('');

// ---- tracked set ----

/**
 * Every tracked file under the design folder, `/`-separated and sorted.
 * Symlinks are skipped: their target may live outside the design and a snapshot must not
 * capture (or restore) escapes. A folder that can't be listed gives no files; `unreadable` hears of it (its rel, '' for
 * the design folder) unless it is simply gone.
 */
export const listTracked = async (designDir: string, tracked: (rel: string) => boolean = (rel) => isTracked(rel), unreadable?: (relDir: string) => void): Promise<string[]> => {
  const out: string[] = [];
  const walk = async (relDir: string): Promise<void> => {
    const fsDir = relDir === '' ? designDir : path.join(designDir, ...relDir.split('/'));
    const entries = await readdir(fsDir, { withFileTypes: true }).catch((error: unknown) => {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') unreadable?.(relDir);
      return [];
    });
    for (const entry of entries) {
      const rel = relDir === '' ? entry.name : `${relDir}/${entry.name}`;
      if (!tracked(rel)) continue;
      if (entry.isDirectory()) await walk(rel);
      else if (entry.isFile()) out.push(rel);
    }
  };
  await walk('');
  return out.sort();
};

export type VersionTree = {
  /** Tracked rel path → sha256 of the bytes stored for it (design.json: comments stripped). */
  files: Record<string, string>;
  /** design.json's stored bytes when they differ from the live file (comments stripped). */
  transformed: Map<string, Buffer>;
  /** Bytes of every tracked file but linked media. */
  bytes: number;
  treeHash: string;
  /** Media a `mediaRule: 'link'` target keeps by clone, link, copy or reference: rel → size. Empty otherwise. */
  linked?: Map<string, number>;
};

/** True for a tracked file a `mediaRule: 'link'` target keeps without a plain copy: a large picture or video in `assets/`. */
export const isLinkedMedia = (rel: string, size: number): boolean => {
  if (!rel.startsWith('assets/') || size < MEDIA_LINK_MIN_BYTES) return false;
  const kind = mediaKindByName(rel);
  return kind === 'picture' || kind === 'video' || kind === 'svg';
};

/** A by-reference media entry a restore may lack without blocking: the same rule without the size (no object to measure). */
const mayBeLinkedMedia = (rel: string): boolean => isLinkedMedia(rel, MEDIA_LINK_MIN_BYTES);

/** The sha256 of a file, streamed through a handle that refuses a final link; null when it can't be read. */
export const sha256OfFileStream = async (file: string): Promise<string | null> => {
  let handle;
  try {
    handle = await open(file, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  } catch {
    return null;
  }
  try {
    const hash = createHash('sha256');
    for await (const chunk of handle.createReadStream({ autoClose: false, start: 0 })) hash.update(chunk as Buffer);
    return hash.digest('hex');
  } catch {
    return null;
  } finally {
    await handle.close();
  }
};

const parseJsonObject = (text: string): JsonObject | null => {
  try {
    const value: unknown = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as JsonObject) : null;
  } catch {
    return null;
  }
};

/**
 * The bytes a version stores for a tracked file: design.json without its comments, re-serialised
 * (verbatim when it does not parse: an agent mid-write); every other file as it is.
 */
const storedBytesOf = (rel: string, raw: Buffer): Buffer => {
  if (rel !== DESIGN_JSON_FILE) return raw;
  const parsed = parseJsonObject(raw.toString('utf8'));
  return parsed === null ? raw : Buffer.from(serializeJson(stripForVersion(parsed)), 'utf8');
};

const asBuffer = (bytes: Uint8Array): Buffer => (Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));

/**
 * The hash a version records for a tracked file with these bytes: the sha256 of `storedBytesOf`,
 * which `computeTree` hashes too, so a hand edit's `afterTree` (§2.4) is built with exactly the
 * formula a later tree read uses.
 */
export const trackedHashOf = (rel: string, bytes: Uint8Array): string => sha256(storedBytesOf(rel, asBuffer(bytes)));

/** The tree hash of a tracked rel → hash map: `rel\0hash\n` lines in `listTracked`'s sorted order. */
export const treeHashOf = (files: Readonly<Record<string, string>>): string =>
  sha256(
    Object.keys(files)
      .sort()
      .map((rel) => `${rel}\u0000${files[rel] ?? ''}\n`)
      .join(''),
  );

/** The tree with other bytes for some files. Never changes `tree`, which is cached. */
const withFiles = (tree: VersionTree, instead: ReadonlyMap<string, Buffer> | undefined): VersionTree => {
  if (instead === undefined || instead.size === 0) return tree;
  const files = { ...tree.files };
  const transformed = new Map(tree.transformed);
  let { bytes } = tree;
  for (const [rel, raw] of instead) {
    const content = storedBytesOf(rel, raw);
    files[rel] = sha256(content);
    transformed.set(rel, content);
    bytes += content.length; // The replaced file's own size is not known here: at most one board counted twice against the cap.
  }
  return { ...tree, files, transformed, bytes, treeHash: treeHashOf(files) };
};

/**
 * Whether a tracked tree of `files` files and `bytes` stored bytes can be kept as a version: the one rule every
 * snapshot applies and a hand edit's growth check (`UserEditSteps.grows`) applies before it writes, so the two never
 * disagree.
 */
export const fitsInVersion = (files: number, bytes: number): boolean => files <= SNAPSHOT_FILES_MAX && bytes <= SNAPSHOT_BYTES_MAX;

/** The version caps in words, for a sentence: `100 MB`, `1,000 files`. */
export const VERSION_BYTES_WORDS = `${Math.round(SNAPSHOT_BYTES_MAX / (1024 * 1024))} MB`;
export const VERSION_FILES_WORDS = `${SNAPSHOT_FILES_MAX.toLocaleString('en-US')} files`;

/**
 * Hash (and prepare the stored bytes of) every tracked file. With `linkMedia`, large media (`isLinkedMedia`) is hashed
 * by streaming and listed in `linked` instead of counted in `bytes`.
 */
export const computeTree = async (designDir: string, tracked?: (rel: string) => boolean, options: { linkMedia?: boolean } = {}): Promise<VersionTree> => {
  const rels = await listTracked(designDir, tracked);
  const files: Record<string, string> = {};
  const transformed = new Map<string, Buffer>();
  const linked = new Map<string, number>();
  let bytes = 0;
  for (const rel of rels) {
    const file = path.join(designDir, ...rel.split('/'));
    if (options.linkMedia === true) {
      const info = await lstat(file).catch(() => null);
      if (info === null) continue;
      if (info.isFile() && isLinkedMedia(rel, info.size)) {
        const hash = await sha256OfFileStream(file);
        if (hash === null) continue; // vanished mid-walk
        files[rel] = hash; // media is stored as it is: the same formula as `trackedHashOf`
        linked.set(rel, info.size);
        continue;
      }
    }
    const raw = await readFile(file).catch(() => null);
    if (raw === null) continue; // vanished mid-walk: not part of the tree
    const content = storedBytesOf(rel, raw);
    // design.json is always kept as its stored bytes, transformed or not (snapshots write them).
    if (rel === DESIGN_JSON_FILE) transformed.set(rel, content);
    files[rel] = sha256(content); // = trackedHashOf(rel, raw), without parsing design.json twice
    bytes += content.length;
  }
  return { files, transformed, bytes, treeHash: treeHashOf(files), linked };
};

// ---- index and objects ----

/** What a version history belongs to: a design (slug), a design system (id), Phase 2.5 AD-3, or an item of a new type (Phase 4 C2). */
export type VersionTargetKind = 'design' | 'system' | 'artifact';

/**
 * The sentences that name what the history belongs to. The design wording is exactly what every
 * design answer has always said; a system says "design system" in the same sentences.
 */
type VersionsCopy = {
  readFailed: string;
  unsupported: string;
  restorePointTooLarge: string;
  torn: string;
  versionFirstTooLarge: string;
  /** A board whose pictures and videos are over the media cap a version may link (AD-11). */
  restorePointMediaTooLarge: string;
  versionFirstMediaTooLarge: string;
  versionFirstUnsupported: string;
  versionFirstUnreadable: string;
};

const SNAPSHOT_CAPS_TEXT = `more than ${VERSION_FILES_WORDS} or ${VERSION_BYTES_WORDS}`;

/** Linked media a version takes at most: the board's media cap and 10 %. */
const LINKED_MEDIA_MAX = BOARD_MEDIA_BYTES_MAX * 1.1;
const MEDIA_CAPS_TEXT = `more than ${Math.round(LINKED_MEDIA_MAX / (1024 * 1024))} MB`;

const copyFor = (kind: VersionTargetKind): VersionsCopy => {
  const noun = kind === 'design' ? 'design' : kind === 'artifact' ? 'item' : 'design system';
  return {
    /** Shown to the user as the service `message` (phase-0 spec, 0a). */
    readFailed: `Design Chamber could not read this ${noun}'s version history right now. Try again in a moment.`,
    unsupported: `This ${noun}'s version history was saved by a newer version of Design Chamber. Update the extension to save or restore versions here.`,
    restorePointTooLarge: `This ${noun} is too large to keep a restore point (${SNAPSHOT_CAPS_TEXT}), so restoring now would lose your current files. Nothing was changed. Remove files you no longer need, or copy the ${noun} folder somewhere safe, then try again.`,
    torn: `The ${noun} changed while Design Chamber was saving it. Try again.`,
    versionFirstTooLarge: `This ${noun} is too large to keep a version (${SNAPSHOT_CAPS_TEXT}).`,
    restorePointMediaTooLarge: `This board's pictures and videos come to ${MEDIA_CAPS_TEXT}, too much to keep a restore point, so restoring now would lose your current files. Nothing was changed. Clean up unused pictures and videos, then try again.`,
    versionFirstMediaTooLarge: `This board's pictures and videos come to ${MEDIA_CAPS_TEXT}, too much to keep a version. Clean up unused pictures and videos.`,
    versionFirstUnsupported: `This ${noun}'s versions were saved by a newer Design Chamber.`,
    versionFirstUnreadable: `Design Chamber could not read this ${noun}'s version history right now.`,
  };
};

const SET_ASIDE_FAILED = 'Design Chamber could not set the damaged version list aside, so it saved nothing. Try again in a moment.';
const RESTORE_WOULD_DROP_COMMENTS = "This version's design.json is damaged, so restoring it would lose your comments. Nothing was changed.";

const INDEX_NAME = 'index.json';
const BACKUP_NAME = 'index.bak.json';

/** Why a snapshot was refused before anything was written (Phase 2 §2.4). */
export type SnapshotRefusal = 'too-large' | 'media-too-large' | 'unsupported' | 'unreadable' | 'torn';

/**
 * A snapshot refusal, typed. Code and message are exactly what each refusal has always answered
 * (restore wording included), so the restore route and its tests are unchanged; only `userEdit`
 * reads `refusal`, to answer a hand edit with its own sentence (§2.8).
 */
export class SnapshotRefusedError extends ApiError {
  readonly refusal: SnapshotRefusal;

  constructor(code: ApiError['code'], message: string, refusal: SnapshotRefusal) {
    super(code, message);
    this.refusal = refusal;
  }
}

/** The prefix of every "version first" refusal a hand edit answers (§2.8). */
const VERSION_FIRST_FAILED = "Couldn't save a version first, so nothing was changed.";

/** The hand edit's answer for a refused "Before your edits" version; `torn` is the op's own stale sentence. */
const userEditRefusal = (error: SnapshotRefusedError, staleMessage: string, copy: VersionsCopy): ApiError => {
  switch (error.refusal) {
    case 'too-large':
      return new ApiError('invalid', `${VERSION_FIRST_FAILED} ${copy.versionFirstTooLarge}`);
    case 'media-too-large':
      return new ApiError('invalid', `${VERSION_FIRST_FAILED} ${copy.versionFirstMediaTooLarge}`);
    case 'unsupported':
      return new ApiError('invalid', `${VERSION_FIRST_FAILED} ${copy.versionFirstUnsupported}`);
    case 'unreadable':
      return new ApiError('invalid', `${VERSION_FIRST_FAILED} ${copy.versionFirstUnreadable}`);
    case 'torn':
      // The agent is writing: the same refusal as a stale file, with the same way back.
      return new ApiError('stale', staleMessage);
  }
};

const errorCode = (error: unknown): string | undefined => (error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined);
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * The contained `.versions` folder: a `.versions` link that leaves the design is refused (`bad-path`), and so is one
 * that stays inside it (to the design's own `assets/`, say) or a `.versions` that is not a folder, so no index or
 * object is ever written over a file the agent made.
 */
const versionsDirOf = async (designDir: string): Promise<string> => {
  // lstat first: a `.versions` link that loops would make the realpath below fail with ELOOP instead of the sentence.
  await assertRealFolder(path.join(designDir, VERSIONS_DIR));
  return resolveInside(designDir, [VERSIONS_DIR]);
};

/** Every refusal under `.versions` (the folder, `objects`, a bucket, an object, index.json): one plain sentence. */
export const VERSIONS_NOT_A_FOLDER_MESSAGE = "This folder's .versions is not a normal folder, so Design Chamber can't keep versions there. Ask the agent to remove it.";
const versionsRefused = (): ApiError => new ApiError('bad-path', VERSIONS_NOT_A_FOLDER_MESSAGE);

/** lstat, null when the entry is missing; a step that is a file or a looping link (ENOTDIR, ELOOP) is the `.versions` refusal. */
const lstatOrNull = async (target: string): Promise<Awaited<ReturnType<typeof lstat>> | null> => {
  try {
    return await lstat(target);
  } catch (error) {
    const code = errorCode(error);
    if (code === 'ENOENT') return null;
    if (code === 'ENOTDIR' || code === 'ELOOP') throw versionsRefused();
    throw error;
  }
};

/** True when `folder` is there as a real folder, false when it is missing; a link (a junction) or a file there is refused. */
const assertRealFolder = async (folder: string): Promise<boolean> => {
  const info = await lstatOrNull(folder);
  if (info === null) return false;
  if (info.isSymbolicLink() || !info.isDirectory()) throw versionsRefused();
  return true;
};

/** `folder` made when missing (never recursively: a removed design is never made again), then checked as a real folder. */
const ensureRealFolder = async (folder: string): Promise<void> => {
  if (await assertRealFolder(folder)) return;
  await mkdir(folder).catch((error: unknown) => {
    if (errorCode(error) !== 'EEXIST') throw error;
  });
  if (!(await assertRealFolder(folder))) throw versionsRefused();
};

/**
 * A stored object's path when `objects/`, its bucket and the object are all real (folders and a plain file): never
 * read through a link the agent planted below `.versions` (outside the root, another item's objects, the item's own
 * assets). Null when it is missing; the refusal when any step is a link or not what it should be.
 */
const objectFile = async (versionsDir: string, hash: string): Promise<string | null> => {
  const objects = path.join(versionsDir, 'objects');
  const bucket = path.join(objects, hash.slice(0, 2));
  if (!(await assertRealFolder(objects)) || !(await assertRealFolder(bucket))) return null;
  const file = path.join(bucket, hash);
  const info = await lstatOrNull(file);
  if (info === null) return null;
  if (!info.isFile()) throw versionsRefused();
  return file;
};

const DAMAGED_VERSION_MESSAGE = 'This version is damaged (a stored file is gone) and cannot be restored.';

/** A stored object's bytes for a restore: a missing one is the damaged sentence, a linked one the `.versions` sentence. */
const readObject = async (versionsDir: string, hash: string): Promise<Buffer> => {
  const file = await objectFile(versionsDir, hash);
  if (file === null) throw new ApiError('invalid', DAMAGED_VERSION_MESSAGE);
  return readFile(file);
};

/** A plain file's text; null when it is missing or is not a plain file (a link is never followed). */
const readPlainText = async (file: string): Promise<string | null> => {
  const info = await lstat(file).catch((error: unknown) => {
    if (errorCode(error) === 'ENOENT') return null;
    throw error;
  });
  return info?.isFile() === true ? readFile(file, 'utf8') : null;
};

type CappedRead = { kind: 'missing' } | { kind: 'oversize' } | { kind: 'bytes'; bytes: Buffer };

/** Reads a small regular file. ENOENT is `missing`; every other failure (EBUSY, EISDIR, EIO…) throws. */
const readCapped = async (file: string): Promise<CappedRead> => {
  const info = await lstat(file).catch((error: unknown) => {
    if (errorCode(error) === 'ENOENT') return null;
    throw error;
  });
  if (info === null) return { kind: 'missing' };
  // A link (to another item's index.json, say) is never read: the `.versions` sentence, never a guess at its bytes.
  if (info.isSymbolicLink()) throw versionsRefused();
  if (!info.isFile()) throw new Error(`${path.basename(file)} is not a regular file`);
  if (info.size > INDEX_READ_MAX_BYTES) return { kind: 'oversize' };
  try {
    return { kind: 'bytes', bytes: await readFile(file) };
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return { kind: 'missing' }; // removed between stat and read
    throw error;
  }
};

export type LoadedIndex = {
  index: VersionIndex;
  health: IndexHealth;
  /** Set when the next commit must keep the old index.json aside first; cleared once it has. */
  setAside: DamageKind | null;
  /** `reset` from a missing index: every object found, written into the note. */
  orphans: string[] | null;
  damaged: { name: string; at: number; kind: DamageKind }[];
};

const emptyIndex = (next = 1): VersionIndex => ({ version: 1, next, versions: [] });

const listObjectHashes = async (versionsDir: string): Promise<string[]> => {
  const hashes: string[] = [];
  const objects = path.join(versionsDir, 'objects');
  // Only real folders are walked: `objects` or a bucket that is a link (or a file) lists nothing.
  if (!(await isRealFolder(objects))) return hashes;
  const buckets = await readdir(objects, { withFileTypes: true }).catch((error: unknown) => {
    if (errorCode(error) === 'ENOENT') return [];
    throw error;
  });
  for (const bucket of buckets) {
    if (!bucket.isDirectory() || !(await isRealFolder(path.join(objects, bucket.name)))) continue;
    for (const name of await readdir(path.join(objects, bucket.name))) if (SHA256_PATTERN.test(name)) hashes.push(name);
  }
  return hashes;
};

/** A real folder (no link, no junction, no file), checked with lstat; never throws. */
const isRealFolder = async (folder: string): Promise<boolean> => {
  const info = await lstat(folder).catch(() => null);
  return info !== null && info.isDirectory() && !info.isSymbolicLink();
};

const listDamaged = async (versionsDir: string): Promise<LoadedIndex['damaged']> => {
  const names = await readdir(versionsDir).catch((error: unknown) => {
    if (errorCode(error) === 'ENOENT') return [];
    throw error;
  });
  const out: LoadedIndex['damaged'] = [];
  for (const name of names) {
    const parsed = parseDamagedFileName(name);
    if (parsed !== null) out.push({ name, ...parsed });
  }
  return out;
};

/**
 * Read-only: reports what is on disk and what the next commit must do about it. A missing index
 * is a new design; a damaged one is repaired from the backup or reset, never silently emptied;
 * a read error other than "missing" is an error, not an empty list.
 */
const loadIndex = async (designDir: string, env: Env): Promise<LoadedIndex> => {
  const { log } = env;
  const versionsDir = await versionsDirOf(designDir);
  const fail = (error: unknown): never => {
    // A link below `.versions` answers its own sentence; anything else is a read failure.
    if (error instanceof ApiError) throw error;
    log.warn('versions.read-failed', { design: designDir, error: messageOf(error) });
    throw new ApiError('internal', env.copy.readFailed);
  };
  const read = (name: string): Promise<CappedRead> => readCapped(path.join(versionsDir, name)).catch(fail);
  const damaged = await listDamaged(versionsDir).catch(fail);
  const loaded = (index: VersionIndex, health: IndexHealth, setAside: DamageKind | null = null, orphans: string[] | null = null): LoadedIndex => ({ index, health, setAside, orphans, damaged });

  const current = await read(INDEX_NAME);
  let damagedText = '';
  if (current.kind === 'bytes') {
    damagedText = current.bytes.toString('utf8');
    const parsed = parseIndexText(damagedText);
    if (parsed.kind === 'unsupported') return loaded(emptyIndex(), 'unsupported');
    if (parsed.kind === 'ok') {
      if (parsed.dropped === 0) return loaded(parsed.index, 'ok');
      log.warn('versions.index-entries-dropped', { design: designDir, dropped: parsed.dropped });
      return loaded(parsed.index, 'repaired', 'entries');
    }
  }
  // index.json is missing, unreadable or too large to read: the backup is the way back.
  const backup = await read(BACKUP_NAME);
  const backupParse = backup.kind === 'bytes' ? parseIndexText(backup.bytes.toString('utf8')) : null;
  if (backupParse?.kind === 'unsupported') return loaded(emptyIndex(), 'unsupported');
  if (backupParse?.kind === 'ok') {
    // Ids never repeat old ones (comments record `sentInVersion` numbers).
    const next = Math.max(backupParse.index.next, highestVersionNumber(damagedText) + 1);
    log.warn('versions.index-recovered', { design: designDir });
    return loaded({ ...backupParse.index, next }, 'recovered', 'recovered');
  }
  // Every reset records the objects on disk: the damaged text may name none of them ({}, an empty
  // file), so naming them is what keeps the old files, as the drawer's notice promises.
  const orphans = await listObjectHashes(versionsDir).catch(fail);
  if (current.kind === 'missing') {
    if (orphans.length === 0) return loaded(emptyIndex(), 'ok'); // a new design
    log.warn('versions.index-reset', { design: designDir, objects: orphans.length });
    return loaded(emptyIndex(), 'reset', 'reset', orphans);
  }
  log.warn('versions.index-reset', { design: designDir, objects: orphans.length });
  return loaded(emptyIndex(Math.max(1, highestVersionNumber(damagedText) + 1)), 'reset', 'reset', orphans);
};

const writeAtomic = async (target: string, bytes: Uint8Array | string): Promise<void> => {
  const tmp = atomicTempPath(target);
  try {
    await writeFile(tmp, bytes);
    await rename(tmp, target);
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw error;
  }
};

type Env = { log: Logger; now: () => number; copy: VersionsCopy };

/**
 * Moves the damaged index.json to `index.damaged-…` (or writes a note when there is none), so
 * no write ever replaces bytes the service did not create. A reset also writes a note naming
 * every stored object, because the damaged text may name none of them. A Windows lock on the
 * rename falls back to a copy. Both failing aborts the commit before the index is written.
 */
const setAsideDamaged = async (versionsDir: string, loaded: LoadedIndex, env: Env): Promise<void> => {
  const kind = loaded.setAside;
  if (kind === null) return;
  const source = path.join(versionsDir, INDEX_NAME);
  const nameFor = (): string => path.join(versionsDir, damagedFileName(new Date(env.now()), kind, randomBytes(2).toString('hex')));
  try {
    // The note first: a crash between the two leaves a note and a damaged index, both harmless.
    if (kind === 'reset') await writeAtomic(nameFor(), `${JSON.stringify({ orphans: loaded.orphans ?? [] })}\n`);
    const target = nameFor();
    await rename(source, target).catch(async (error: unknown) => {
      const code = errorCode(error);
      if (code === 'ENOENT') {
        if (kind !== 'reset') await writeAtomic(target, '{}\n'); // nothing to move; the note marks the recovery
      } else if (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') {
        const copy = await readCapped(source);
        if (copy.kind !== 'bytes') throw error;
        await writeAtomic(target, copy.bytes);
      } else {
        throw error;
      }
    });
  } catch (error) {
    env.log.warn('versions.set-aside-failed', { design: path.dirname(versionsDir), error: messageOf(error) });
    throw new ApiError('internal', SET_ASIDE_FAILED);
  }
  loaded.setAside = null; // a second commit in the same operation does not repeat it
};

/** Chain only: every index write goes through here. Damaged bytes are set aside first, the backup follows the index. */
const commitIndex = async (designDir: string, loaded: LoadedIndex, index: VersionIndex, env: Env): Promise<void> => {
  if (loaded.health === 'unsupported') throw new ApiError('invalid', env.copy.unsupported);
  const versionsDir = await versionsDirOf(designDir);
  await ensureRealFolder(versionsDir);
  await setAsideDamaged(versionsDir, loaded, env);
  const bytes = serializeJson(index as unknown as JsonObject); // Safe: VersionIndex is plain JSON.
  await writeAtomic(path.join(versionsDir, INDEX_NAME), bytes);
  await writeAtomic(path.join(versionsDir, BACKUP_NAME), bytes).catch((error: unknown) => env.log.warn('versions.backup-failed', { design: designDir, error: messageOf(error) }));
};

const putObject = async (versionsDir: string, hash: string, bytes: Buffer): Promise<void> => {
  // Every folder on the way is made here when missing and must be real: a link at `.versions`, `objects` or the
  // bucket (outside the root, another item's objects, the item's own assets) is refused before anything is written.
  const bucket = path.join(versionsDir, 'objects', hash.slice(0, 2));
  for (const folder of [versionsDir, path.dirname(bucket), bucket]) await ensureRealFolder(folder);
  const target = path.join(bucket, hash);
  const existing = await lstatOrNull(target);
  if (existing?.isFile() === true) return; // content-addressed and immutable
  if (existing !== null) throw versionsRefused(); // a link or a folder in the object's place
  await writeAtomic(target, bytes);
};

/** The filesystem calls media objects are placed with (AD-11); injectable so each disk kind is testable. */
export type MediaObjectOps = {
  /** A copy-on-write clone, failing where the disk can't clone (never a plain copy). */
  clone(src: string, dest: string): Promise<void>;
  link(src: string, dest: string): Promise<void>;
  copy(src: string, dest: string): Promise<void>;
};

export const defaultMediaObjectOps: MediaObjectOps = {
  clone: (src, dest) => copyFile(src, dest, fsConstants.COPYFILE_FICLONE_FORCE | fsConstants.COPYFILE_EXCL),
  link: (src, dest) => link(src, dest),
  copy: (src, dest) => copyFile(src, dest, fsConstants.COPYFILE_EXCL),
};

export type MediaPlacement = 'exists' | 'clone' | 'link' | 'copy' | 'reference';

/** Makes a read-only file writable again before it is replaced or removed (restore); absent or not a plain file is fine. */
const makeWritable = async (file: string, own: string | null): Promise<void> => {
  // POSIX renames over and removes a read-only file as it is: nothing to change, so nothing outside can change.
  if (process.platform !== 'win32') return;
  // Windows refuses both. A file with other links is made writable only when its one other link is our own object:
  // an asset that is a hard link to a file outside the designs folder is left as it is (the replace then says so).
  const info = await lstat(file).catch(() => null);
  if (info === null || !info.isFile()) return;
  if (info.nlink > 1) {
    const object = own === null ? null : await lstat(own).catch(() => null);
    if (object === null || info.nlink !== 2 || object.ino !== info.ino || object.dev !== info.dev) return;
  }
  await setReadOnly(file, false);
};

/**
 * The renames that give a restored file the letter case its version lists, outermost step first. A disk that ignores
 * case (Windows, macOS) keeps the current name when `assets/photo.png` is written over `assets/Photo.png`, and a board
 * reads its media by exact name only.
 */
export const letterCaseRenames = (rel: string, onDisk: string): { from: string; to: string }[] => {
  const wanted = rel.split('/');
  const actual = onDisk.split('/');
  if (rel === onDisk || rel.toLowerCase() !== onDisk.toLowerCase() || wanted.length !== actual.length) return [];
  return wanted.flatMap((step, at) => {
    const above = wanted.slice(0, at);
    const now = actual[at] ?? step;
    return now === step ? [] : [{ from: [...above, now].join('/'), to: [...above, step].join('/') }];
  });
};

/**
 * Runs one restore's letter case renames, a file's `letterCaseRenames` at a time. A step that was refused is not tried
 * again, and a later file that needs it is left as it is: a folder Windows holds open would refuse it for every file
 * below, each time only after all of `renameWithRetry`'s waits.
 */
export const createCaseRenamer = (renameStep: (from: string, to: string) => Promise<void>): ((steps: readonly { from: string; to: string }[]) => Promise<void>) => {
  const refused = new Set<string>();
  return async (steps) => {
    for (const { from, to } of steps) {
      const step = `${from}\0${to}`;
      if (refused.has(step)) return;
      await renameStep(from, to).catch((error: unknown) => {
        refused.add(step);
        throw error;
      });
    }
  };
};

/**
 * One large media file into `.versions/objects/<aa>/<sha>` without copying when the disk allows: a clone, else a hard
 * link (the asset, and so the object, made read-only), else a copy while `budget.copyLeft` allows, else nothing (by
 * reference). Every folder on the way must be real, as for `putObject`. The caller verifies the object's hash.
 */
const placeMediaObject = async (versionsDir: string, hash: string, src: string, size: number, budget: { copyLeft: number }, ops: MediaObjectOps): Promise<MediaPlacement> => {
  const bucket = path.join(versionsDir, 'objects', hash.slice(0, 2));
  for (const folder of [versionsDir, path.dirname(bucket), bucket]) await ensureRealFolder(folder);
  const target = path.join(bucket, hash);
  const existing = await lstatOrNull(target);
  if (existing?.isFile() === true) return 'exists'; // content-addressed and immutable
  if (existing !== null) throw versionsRefused();
  const tmp = atomicTempPath(target);
  try {
    await ops.clone(src, tmp);
    await rename(tmp, target);
    return 'clone';
  } catch {
    await rm(tmp, { force: true }).catch(() => undefined);
  }
  let linked = false;
  // An asset with other links already (a hard link to a file outside the designs folder, say) is never linked and
  // marked read-only: that would change the other file. It is copied instead.
  const source = await lstat(src).catch(() => null);
  if (source !== null && source.isFile() && source.nlink === 1) {
    try {
      await ops.link(src, target);
      linked = true;
    } catch (error) {
      if (errorCode(error) === 'EEXIST') return 'exists';
    }
  }
  if (linked) {
    // The object shares the asset's inode: nothing may change it in place, or the stored version changes too. Marked
    // through a handle that refuses a link (an asset swapped for a link to a file outside is never changed); what is
    // not a plain file there is dropped, and the copy below is tried instead.
    if (await setReadOnly(target, true).catch(() => false)) return 'link';
    await unlink(target).catch(() => undefined);
  }
  if (size > budget.copyLeft) return 'reference';
  try {
    await ops.copy(src, tmp);
    await rename(tmp, target);
    budget.copyLeft -= size;
    return 'copy';
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined);
    // A disk that can't take the copy keeps the version by reference rather than failing it.
    if (errorCode(error) === 'ENOSPC' || errorCode(error) === 'EDQUOT') return 'reference';
    throw error;
  }
};

/** The sentence a restore answers when by-reference media it needed is gone (AD-11). */
export const missingMediaMessage = (rels: readonly string[]): string => {
  const videos = rels.filter((rel) => mediaKindByName(rel) === 'video').length;
  const pictures = rels.length - videos;
  const what =
    videos === 0 ? (pictures === 1 ? '1 picture' : `${pictures} pictures`) : pictures === 0 ? (videos === 1 ? '1 video' : `${videos} videos`) : `${rels.length} pictures and videos`;
  return `${what} in this version ${rels.length === 1 ? 'was' : 'were'} changed or deleted since, so ${rels.length === 1 ? "it couldn't" : "they couldn't"} be brought back.`;
};

/**
 * Delete objects nothing keeps any more (run after pruning, inside the slug's chain). "Kept" is
 * the live index, the backup, and every damaged copy still within its time and count limit; the
 * copies are scanned for hashes as plain text, so a truncated file still protects what it names.
 * A kept file that cannot be read, or is too large to read, skips the run: nothing is deleted on a guess.
 */
const collectGarbage = async (designDir: string, versionsDir: string, index: VersionIndex, env: Env): Promise<void> => {
  const { log } = env;
  let listed: LoadedIndex['damaged'];
  try {
    listed = await listDamaged(versionsDir);
  } catch (error) {
    // Without the list there is no knowing what the damaged copies protect: delete nothing.
    log.warn('versions.gc-skipped', { design: designDir, file: '.versions', error: messageOf(error) });
    return;
  }
  const damaged = listed.sort((a, b) => b.at - a.at || (a.name < b.name ? 1 : -1));
  const kept: string[] = [];
  const now = env.now();
  for (const [position, item] of damaged.entries()) {
    if (position < DAMAGED_KEEP_MAX && now - item.at < DAMAGED_KEEP_MS) kept.push(item.name);
    else await unlink(path.join(versionsDir, item.name)).catch((error: unknown) => log.warn('versions.gc-failed', { object: item.name, error: messageOf(error) }));
  }

  const protectedHashes = new Set<string>();
  for (const entry of index.versions) for (const hash of Object.values(entry.files)) protectedHashes.add(hash);
  for (const name of [BACKUP_NAME, ...kept]) {
    let read: CappedRead;
    try {
      read = await readCapped(path.join(versionsDir, name));
    } catch (error) {
      log.warn('versions.gc-skipped', { design: designDir, file: name, error: messageOf(error) });
      return;
    }
    if (read.kind === 'oversize') {
      log.warn('versions.gc-skipped', { design: designDir, file: name, error: 'too large to scan' });
      return;
    }
    if (read.kind === 'bytes') for (const hash of hashesMentioned(read.bytes.toString('utf8'))) protectedHashes.add(hash);
  }

  const objectsDir = path.join(versionsDir, 'objects');
  // Only real folders are emptied: `objects` or a bucket that is a link (to another item's objects, outside the root)
  // is skipped, so nothing there is ever deleted. Checked again right before each bucket is walked.
  if (!(await isRealFolder(objectsDir))) {
    log.warn('versions.gc-skipped', { design: designDir, file: '.versions/objects', error: 'not a real folder' });
    return;
  }
  const buckets = await readdir(objectsDir, { withFileTypes: true }).catch(() => []);
  for (const bucket of buckets) {
    if (!bucket.isDirectory() || !/^[0-9a-f]{2}$/.test(bucket.name)) continue;
    const bucketDir = path.join(objectsDir, bucket.name);
    if (!(await isRealFolder(objectsDir)) || !(await isRealFolder(bucketDir))) continue;
    const names = await readdir(bucketDir).catch(() => []);
    for (const name of names) {
      if (!SHA256_PATTERN.test(name)) continue; // never delete a file we cannot identify
      if (protectedHashes.has(name)) continue;
      // unlink removes a link itself, never what it points at.
      await unlink(path.join(bucketDir, name)).catch((error: unknown) => log.warn('versions.gc-failed', { object: name, error: messageOf(error) }));
    }
    // rmdir removes only an empty real folder (a link there fails and is left).
    const left = await readdir(bucketDir).catch(() => []);
    if (left.length === 0) await rmdir(bucketDir).catch(() => undefined);
  }
};

// ---- summaries ----

export const toSummary = (entry: VersionEntry): VersionSummary => {
  const { files, ...rest } = entry;
  return { ...rest, fileCount: Object.keys(files).length };
};

// ---- version file source (render reads a snapshot through it) ----

const validateRel = (rel: string): void => {
  if (!isSafeRel(rel)) throw new RefBlocked(rel);
};

export const createVersionFileSource = (designDir: string, files: Record<string, string>): FileSource => ({
  root: designDir,
  async read(rel) {
    validateRel(rel);
    const hash = files[rel];
    if (hash === undefined || !SHA256_PATTERN.test(hash)) return null;
    const file = await objectFile(await versionsDirOf(designDir), hash).catch(() => null);
    const bytes = file === null ? null : await readFile(file).catch(() => null);
    if (bytes === null) return null;
    return { bytes, size: bytes.length, mtimeMs: 0 };
  },
  async stat(rel) {
    validateRel(rel);
    const hash = files[rel];
    if (hash === undefined || !SHA256_PATTERN.test(hash)) return null;
    const file = await objectFile(await versionsDirOf(designDir), hash).catch(() => null);
    const info = file === null ? null : await stat(file).catch(() => null);
    return info === null ? null : { size: info.size, mtimeMs: info.mtimeMs };
  },
});

// ---- the service ----

export type SnapshotOptions = {
  sessionId?: string | null;
  label?: string;
  /** Tracked files kept with these bytes instead of the disk's: what the user saved and someone has written over since. */
  instead?: ReadonlyMap<string, Buffer>;
  /** A version that can't be kept (the folder is too large) throws instead of answering null. */
  required?: boolean;
};

/**
 * The version reasons a hand edit takes (Phase 2 §2.1), and the copy-on-link writes (Phase 2.5 §5.4):
 * `system-change` / `system-update` are always their own version, like `keep-direction` (only
 * `user-edit` coalesces).
 */
export type UserEditReason = Extract<VersionReason, 'user-edit' | 'keep-direction' | 'system-change' | 'system-update' | 'resync' | 'repo-read'>;

/** A design-relative file a hand edit left: its new bytes, or `null` when it removed or moved it away. */
export type WrittenFile = readonly [rel: string, bytes: Uint8Array | null];

export type UserEditSteps<P, R> = {
  /** The op's stale sentence, answered when the version cannot be saved because the design keeps changing (§2.8 `torn`). */
  staleMessage: string;
  /** A version of its own, also within `USER_EDIT_COALESCE_MS` of the last hand edit: this one takes the user's own words away. */
  ownVersion?: true;
  /** Reads, stale checks and plans; writes nothing. A throw here takes no version. */
  precheck: () => Promise<P>;
  /**
   * Runs after the version; `preTree` is the tree the edit started from, `version` the version just
   * taken (null when coalesced; the copy-on-link names it in COPY.json, Phase 2.5 §2.6). Reports every file it left.
   * `how.unversioned`: no version was taken because the folder is too large to keep one (only with `tooLarge: 'proceed'`).
   */
  apply: (plan: P, preTree: VersionTree, version: VersionEntry | null, how?: { unversioned: boolean }) => Promise<{ response: R; written: readonly WrittenFile[] }>;
  /**
   * Phase 4 S2, a system's Move to trash and the Undo of one only: a version refused because the folder is over the
   * snapshot caps does not stop the edit; `apply` runs with no version and `how.unversioned`, and must keep its own way
   * back (Undo, or the trash). `'proceed'` always; a function decides from the precheck's plan (the Undo of a move).
   * Absent, or the function says no: the refusal answers its "Couldn't save a version first" sentence, as for every
   * other hand edit.
   */
  tooLarge?: 'proceed' | ((plan: P) => boolean);
  /**
   * The files the planned edit writes, with their new bytes, and its refusal when the design would then be too large
   * to keep a version (`fitsInVersion`): `over` says which cap. Checked on the tree the version is taken from, before
   * the version and before anything is written, so an edit can never leave a design whose next hand edit and Undo
   * are refused. A tree already past the cap is left to the version's own refusal. Absent: no growth check.
   */
  grows?: (plan: P) => { files: readonly (readonly [rel: string, bytes: Uint8Array])[]; refusal: (over: 'bytes' | 'files') => string };
};

export type UserEditResult<R> = {
  /** The "Before your edits" version (or the newest one, when it already held these files); `null` when coalesced. */
  version: VersionEntry | null;
  coalesced: boolean;
  response: R;
};

export type VersionsService = {
  /** Brand so `ensureVersionsService` recognises an already-wired instance. */
  __dcVersionsService?: true;
  /** `history` is set when the version list was repaired, recovered, reset or written by a newer build. */
  list(slug: string): Promise<{ versions: VersionSummary[]; currentTreeHash: string; dirty: boolean; history?: VersionHistoryState }>;
  /** `reason` is already validated ('turn' | 'manual'). `null` = nothing changed. */
  create(slug: string, reason: 'turn' | 'manual', options?: SnapshotOptions): Promise<VersionSummary | null>;
  snapshot(slug: string, reason: VersionReason, options?: SnapshotOptions): Promise<VersionEntry | null>;
  turn(sessionId: string): Promise<{ slug: string; id: string }[]>;
  diff(slug: string, vid: string, against: string): Promise<{ files: { path: string; change: VersionFileChange }[] }>;
  restore(slug: string, vid: string): Promise<{ restorePoint: VersionSummary | null; restored: VersionSummary; before: VersionSummary; missingMedia?: { count: number; message: string } }>;
  /** The snapshot's entry and a FileSource over its objects (the render service reads versions through it). */
  readTree(slug: string, vid: string): Promise<{ entry: VersionEntry; source: FileSource }>;
  /**
   * One hand edit on the slug's chain (Phase 2 §2.4): `precheck`, then a version first (skipped
   * when coalesced, AD-4), then `apply`. A refused version answers its §2.8 sentence and writes nothing.
   */
  userEdit<P, R>(slug: string, reason: UserEditReason, steps: UserEditSteps<P, R>): Promise<UserEditResult<R>>;
  /** True when an auto-snapshot timer is pending (tests). */
  autoPending(slug: string): boolean;
};

/** A content change the target reports: new files to snapshot after the quiet period, a removed key, or a root change. */
export type VersionTargetChange = { type: 'content'; key: string } | { type: 'removed'; key: string } | { type: 'reset' };

/**
 * What the versions machinery needs from the owner of the folders it keeps history for
 * (Phase 2.5 §5.2, AD-3). Keys are design slugs or system ids; `dir` does the containment.
 */
export type VersionTarget = {
  kind: VersionTargetKind;
  /** The contained folder of an existing key; throws the owner's `bad-slug` / `not-found` answer. */
  dir(key: string): Promise<string>;
  /** Every key with its linked chat, for turn snapshots. */
  list(): Promise<{ key: string; sessionId: string | null }[]>;
  /** The chat a snapshot records when the caller names none; null when unknown. Never throws. */
  sessionId(key: string): Promise<string | null>;
  /** The live comments and service fields a restore grafts onto design.json; null when the target has no design.json (systems). */
  liveState(key: string): Promise<ServiceState | null>;
  /** Announce a changed version list or restored files. */
  emit(key: string, change: 'versions' | 'files'): void;
  onContentChange(listener: (change: VersionTargetChange) => void): () => void;
  /**
   * The key's mutation chain. Absent: the service's own per-key chain. A target that shares its
   * owner's lock (systems: `withLock`) must not take that lock again from inside a chained step.
   */
  chain?<T>(key: string, fn: () => Promise<T>): Promise<T>;
  /**
   * A file the user made on top of the design: a restore never deletes it, and while `holds` is true for its text it does not
   * replace it either. Absent: none.
   */
  keptOnRestore?: { rel: string; holds: (text: string) => boolean };
  /** Runs after a restore's chain step resolved (outside the chain); a failure is logged, never answered. */
  afterRestore?(key: string): Promise<void>;
  /**
   * Phase 4 C2: the file classes of a key's folder. Absent: `designFileClass`. The tracked set is the files it
   * calls `design`, minus macOS litter, so `.chamber/**` (artifact-state.json included) is never versioned.
   */
  fileClass?(key: string): Promise<(rel: string, foldsCase: boolean) => DesignFileClass>;
  /** Phase 4 C2 (Whiteboard AD-11): keep large media by link instead of by copy. Absent: today's behaviour. */
  mediaRule?: 'link';
  /** The same, per key, for a target that serves several types (the artifact target: the item's adapter decides). */
  mediaRuleOf?(key: string): Promise<'link' | null>;
};

/** The design target: today's store and hub calls, 1:1 (no behaviour change for designs). */
export const designVersionTarget = (store: DesignStore, hub: ChangeHub): VersionTarget => ({
  kind: 'design',
  keptOnRestore: { rel: DRAWINGS_FILE, holds: holdsDrawings },
  dir: (slug) => store.dir(slug),
  list: async () => (await store.list()).map((design) => ({ key: design.slug, sessionId: design.sessionId })),
  sessionId: async (slug) => {
    const record = await store.get(slug).catch(() => null);
    return record?.design.sessionId ?? null;
  },
  liveState: async (slug) => (await store.get(slug)).state,
  emit: (slug, change) => {
    hub.emit({ slug, kind: change });
  },
  onContentChange: (listener) =>
    hub.subscribe((event) => {
      if (event.kind === 'root') return listener({ type: 'reset' });
      const slug = event.slug;
      if (slug === null) return;
      if (event.kind === 'removed') return listener({ type: 'removed', key: slug });
      if (event.kind !== 'files' && event.kind !== 'design' && event.kind !== 'added') return;
      listener({ type: 'content', key: slug });
      // Items of other types share the hub: what is not a design's folder is dropped again before its quiet
      // period ends (a design is scheduled at once, as before).
      store.dir(slug).catch(() => listener({ type: 'removed', key: slug }));
    }),
});

/**
 * Phase 4 C2: an item of a new type. Its folder comes through the artifact store (classified first: an unknown
 * item answers 409 and is never versioned), its tracked files through its adapter's `fileClass`; it has no
 * design.json, so a restore writes every file as stored and never touches `.chamber/artifact-state.json`.
 */
export const artifactVersionTarget = (store: ArtifactStore, hub: ChangeHub): VersionTarget => {
  const known = async (slug: string): Promise<KnownItem> => {
    const item = await store.assertKnownType(slug);
    if (item.as !== 'artifact') throw new ApiError('not-found', 'That design does not exist.');
    if (item.spec.capabilities.versions === 'none') throw new ApiError('conflict', `${item.spec.name.many} don't keep versions.`);
    return item;
  };
  return {
    kind: 'artifact',
    dir: async (slug) => (await known(slug)).dir,
    list: async () => {
      const out: { key: string; sessionId: string | null }[] = [];
      for (const summary of await store.list()) {
        if (summary.type === 'unknown') continue;
        const spec = store.registry.types.find((one) => one.id === summary.type);
        if (spec !== undefined && spec.capabilities.versions === 'turn+manual') out.push({ key: summary.slug, sessionId: summary.sessionId });
      }
      return out;
    },
    sessionId: async (slug) => {
      const summary = await store.summary(slug).catch(() => null);
      return summary === null || summary.type === 'unknown' ? null : summary.sessionId;
    },
    liveState: async () => null,
    emit: (slug, change) => {
      hub.emit({ slug, kind: change });
    },
    onContentChange: (listener) =>
      hub.subscribe((event) => {
        if (event.kind === 'root') return listener({ type: 'reset' });
        const slug = event.slug;
        if (slug === null) return;
        if (event.kind === 'removed') return listener({ type: 'removed', key: slug });
        if (event.kind !== 'files' && event.kind !== 'design' && event.kind !== 'added') return;
        // Designs share the hub: only a known item of a new type is this target's.
        store.locate(slug).then(
          (located) => {
            if (located.folder.as === 'artifact') listener({ type: 'content', key: slug });
          },
          () => undefined,
        );
      }),
    fileClass: async (slug) => (await known(slug)).adapter.fileClass ?? designFileClass,
    mediaRuleOf: async (slug) => (await known(slug)).adapter.versions?.mediaRule ?? null,
  };
};

export type VersionsDeps = {
  /** The design store: the design target is built from it and `hub`. Give exactly one of `store` and `target`. */
  store?: DesignStore;
  /** Any other target (Phase 2.5: systems). */
  target?: VersionTarget;
  hub: ChangeHub;
  log: Logger;
  onDispose: (fn: () => void | Promise<void>) => void;
  /** Auto-snapshot quiet period; `VERSION_QUIET_MS` outside tests. */
  quietMs?: number;
  /** Clock for damaged-copy names and expiry (test seam); `Date.now` outside tests. */
  now?: () => number;
  /** How media objects are placed (test seam for disks that can't clone or link). */
  mediaOps?: MediaObjectOps;
};

export const createVersionsService = (deps: VersionsDeps): VersionsService => {
  const { log } = deps;
  if ((deps.store === undefined) === (deps.target === undefined)) throw new Error('createVersionsService takes exactly one of store and target.');
  // Safe: exactly one of the two is set (checked above).
  const target: VersionTarget = deps.target ?? designVersionTarget(deps.store as DesignStore, deps.hub);
  const quietMs = deps.quietMs ?? VERSION_QUIET_MS;
  const env: Env = { log, now: deps.now ?? Date.now, copy: copyFor(target.kind) };
  const { copy } = env;
  const mediaOps = deps.mediaOps ?? defaultMediaObjectOps;
  /** The key's media rule: the target's own, else its per-key answer. A failure reads as none (plain copies). */
  const linksMedia = async (key: string): Promise<boolean> =>
    target.mediaRule === 'link' || (target.mediaRuleOf !== undefined && (await target.mediaRuleOf(key).catch(() => null)) === 'link');
  /** Log fields naming the key: `slug` for a design (as always), `system` for a system. */
  const who = (key: string): Record<string, string> => (target.kind === 'system' ? { system: key } : { slug: key });

  // A newer build's index is logged once per design per run, not on every auto snapshot or turn.
  const unsupportedLogged = new Set<string>();
  const warnFailure = (event: string, slug: string, error: unknown): void => {
    if (error instanceof ApiError && error.message === copy.unsupported) {
      if (unsupportedLogged.has(slug)) return;
      unsupportedLogged.add(slug);
      log.warn('versions.unsupported', who(slug));
      return;
    }
    log.warn(event, { ...who(slug), error: messageOf(error) });
  };

  /** The index for a read that cannot continue on a newer build's index (diff, readTree, restore). */
  const readableIndex = async (designDir: string): Promise<LoadedIndex> => {
    const loaded = await loadIndex(designDir, env);
    if (loaded.health === 'unsupported') throw new SnapshotRefusedError('invalid', copy.unsupported, 'unsupported');
    return loaded;
  };

  /**
   * The index and the contained `.versions` folder for a snapshot, before any object is written:
   * a read error or a `.versions` link out of the design is the `unreadable` refusal (same code
   * and message as before). A raw filesystem error is not a refusal and propagates.
   */
  const snapshotIndex = async (designDir: string): Promise<{ loaded: LoadedIndex; versionsDir: string }> => {
    try {
      return { loaded: await readableIndex(designDir), versionsDir: await versionsDirOf(designDir) };
    } catch (error) {
      if (error instanceof ApiError && !(error instanceof SnapshotRefusedError)) throw new SnapshotRefusedError(error.code, error.message, 'unreadable');
      throw error;
    }
  };

  // Per-slug mutation chain (the target's own, when it has one).
  const chains = new Map<string, Promise<unknown>>();
  const ownChain = <T>(slug: string, fn: () => Promise<T>): Promise<T> => {
    const previous = chains.get(slug) ?? Promise.resolve();
    const run = previous.then(fn, fn);
    chains.set(slug, run.then(
      () => undefined,
      () => undefined,
    ));
    return run;
  };
  const chained = <T>(slug: string, fn: () => Promise<T>): Promise<T> => (target.chain ? target.chain(slug, fn) : ownChain(slug, fn));

  // Tree cache: fingerprint = rel → size+mtime (stat only), so repeated lists/diffs are cheap.
  const treeCache = new Map<string, { fingerprint: string; tree: VersionTree }>();
  /** The tracked-file rule of a key: the target's file classes when it has its own (Phase 4 C2), else `isTracked`. */
  const trackedOf = async (key: string): Promise<(rel: string) => boolean> => {
    if (target.fileClass === undefined) return (rel) => isTracked(rel);
    const classOf = await target.fileClass(key);
    const folds = foldsCase();
    return (rel) => classOf(rel, folds) === 'design' && !isMacMetadata(rel.slice(rel.lastIndexOf('/') + 1));
  };
  const treeOf = async (slug: string, designDir: string): Promise<VersionTree> => {
    const rels = await listTracked(designDir, await trackedOf(slug));
    const linkMedia = await linksMedia(slug);
    // The size-and-time fingerprint keeps media from being hashed again on every snapshot (AD-11).
    const stats: string[] = [linkMedia ? 'link' : 'copy'];
    for (const rel of rels) {
      const info = await stat(path.join(designDir, ...rel.split('/'))).catch(() => null);
      stats.push(`${rel}:${info?.size ?? -1}:${info?.mtimeMs ?? -1}`);
    }
    const fingerprint = stats.join('|');
    const cached = treeCache.get(slug);
    if (cached && cached.fingerprint === fingerprint) return cached.tree;
    const tree = await computeTree(designDir, await trackedOf(slug), { linkMedia });
    treeCache.set(slug, { fingerprint, tree });
    return tree;
  };

  const readState = async (designDir: string): Promise<ReturnType<typeof normalizeServiceState>> => {
    // Only a plain state.json in a real `.chamber`: a link there (outside the root, another design) reads as none.
    const text = await readChamberText(designDir, 'state.json', DESIGN_FILE_READ_MAX_BYTES);
    if (text === null) return null;
    const parsed: unknown = parseJsonObject(text);
    return parsed === null ? null : normalizeServiceState(parsed);
  };

  /**
   * `keep`: a version id pruning must skip (the target of a running restore, so its objects
   * survive GC). `required`: an over-cap tree throws instead of being skipped (a restore
   * point that cannot be stored must stop the restore).
   */
  const snapshotNow = async (
    slug: string,
    reason: VersionReason,
    options: SnapshotOptions & { keep?: string },
  ): Promise<VersionEntry | null> => {
    const designDir = await target.dir(slug);
    // Before any object is written: a newer build's index, a read error or a link out of the
    // design refuses the snapshot while nothing has changed on disk.
    const { loaded, versionsDir } = await snapshotIndex(designDir);
    // Two attempts: a file rewritten between hashing and storing its object would corrupt the
    // snapshot, so every object is hash-verified and the whole snapshot redone on a mismatch.
    let tree: VersionTree | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      tree = withFiles(await treeOf(slug, designDir), options.instead);
      const linked = tree.linked ?? new Map<string, number>();
      // Linked media counts against the board's media cap (+10 %), not the snapshot caps (AD-11).
      const fileCount = Object.keys(tree.files).length - linked.size;
      let linkedBytes = 0;
      for (const size of linked.values()) linkedBytes += size;
      const overCaps = !fitsInVersion(fileCount, tree.bytes);
      if (overCaps || linkedBytes > LINKED_MEDIA_MAX) {
        // Over either cap no version is kept at all (board.json included): a version without its media would restore a
        // board whose pictures are gone. The sentence names the cap that was passed.
        log.warn('versions.snapshot-skipped', { ...who(slug), reason, fileCount, bytes: tree.bytes, mediaBytes: linkedBytes });
        if (options.required === true) {
          throw overCaps
            ? new SnapshotRefusedError('invalid', copy.restorePointTooLarge, 'too-large')
            : new SnapshotRefusedError('invalid', copy.restorePointMediaTooLarge, 'media-too-large');
        }
        return null;
      }
      // Copied media shares the snapshot's byte cap with the other files and never passes its own 100 MB.
      const budget = { copyLeft: Math.max(0, Math.min(BOARD_SNAPSHOT_MEDIA_COPY_MAX, SNAPSHOT_BYTES_MAX - tree.bytes)) };
      let byReference = 0;
      let torn = false;
      for (const [rel, hash] of Object.entries(tree.files)) {
        const size = linked.get(rel);
        if (size !== undefined) {
          const placed = await placeMediaObject(versionsDir, hash, path.join(designDir, ...rel.split('/')), size, budget, mediaOps);
          if (placed === 'reference') byReference += 1;
          else if (placed !== 'exists') {
            // Every object is verified by streaming: a file changed between hashing and placing tears the snapshot.
            const object = path.join(versionsDir, 'objects', hash.slice(0, 2), hash);
            if ((await sha256OfFileStream(object)) !== hash) {
              await makeWritable(object, object).catch(() => undefined);
              await unlink(object).catch(() => undefined);
              torn = true;
              break;
            }
          }
          continue;
        }
        const content = tree.transformed.get(rel) ?? (await readFile(path.join(designDir, ...rel.split('/'))).catch(() => null));
        if (content === null || sha256(content) !== hash) {
          torn = true;
          break;
        }
        await putObject(versionsDir, hash, content);
      }
      if (!torn && byReference > 0) log.warn('versions.media-by-reference', { ...who(slug), files: byReference });
      if (!torn) break;
      treeCache.delete(slug);
      tree = null;
    }
    if (tree === null) throw new SnapshotRefusedError('conflict', copy.torn, 'torn');

    const index = loaded.index;
    const latest = index.versions[index.versions.length - 1];
    if (latest && latest.treeHash === tree.treeHash) {
      // The quiet-period auto snapshot often lands before the turn ends with the same files:
      // that version is the turn's result, so it becomes the "After agent turn" version.
      const recent = Date.now() - Date.parse(latest.created) <= TURN_PROMOTE_AUTO_MS;
      if (reason !== 'turn' || latest.reason !== 'auto' || !recent) return null; // dedupe by tree hash
      latest.reason = 'turn';
      latest.sessionId = options.sessionId ?? latest.sessionId;
      await commitIndex(designDir, loaded, index, env);
      target.emit(slug, 'versions');
      return latest;
    }

    const recorded = await target.sessionId(slug);
    const sessionId = options.sessionId ?? recorded;

    const n = Math.max(index.next, (latest?.n ?? 0) + 1);
    const entry: VersionEntry = {
      id: `v${n}`,
      n,
      created: new Date().toISOString(),
      reason,
      sessionId,
      treeHash: tree.treeHash,
      files: tree.files,
      bytes: tree.bytes,
      ...(options.label !== undefined ? { label: options.label.slice(0, VERSION_LABEL_MAX) } : {}),
    };
    index.versions.push(entry);
    index.next = n + 1;
    for (let excess = index.versions.length - VERSIONS_KEEP; excess > 0; excess -= 1) {
      const oldest = index.versions.findIndex((candidate) => candidate.id !== options.keep);
      if (oldest === -1) break;
      index.versions.splice(oldest, 1);
    }
    await commitIndex(designDir, loaded, index, env);
    await collectGarbage(designDir, versionsDir, index, env);
    treeCache.delete(slug);
    target.emit(slug, 'versions');
    return entry;
  };

  const findEntry = (index: VersionIndex, vid: string): VersionEntry => {
    const entry = index.versions.find((candidate) => candidate.id === vid);
    if (!entry) throw new ApiError('not-found', 'That version does not exist any more.');
    return entry;
  };

  const restoreNow = async (
    slug: string,
    vid: string,
  ): Promise<{ restorePoint: VersionSummary | null; restored: VersionSummary; before: VersionSummary; missingMedia?: { count: number; message: string } }> => {
    if (!VERSION_ID_PATTERN.test(vid)) throw new ApiError('bad-request', 'That is not a version id.');
    const designDir = await target.dir(slug);
    const { index } = await readableIndex(designDir);
    const versionsDir = await versionsDirOf(designDir);
    const wanted = findEntry(index, vid);
    // Only the design's own files go back (AD-8): an older version's `references/` or `handoff/`
    // entries are neither written nor needed, so a missing object there does not block the restore.
    const caseFolds = foldsCase();
    const kept = target.keptOnRestore;
    const isKept = (rel: string): boolean => kept !== undefined && (caseFolds ? rel.toLowerCase() : rel) === kept.rel;
    const keptText = kept === undefined ? null : await readPlainText(path.join(designDir, kept.rel));
    const keepNow = keptText !== null && kept?.holds(keptText) === true;
    const restoring = Object.entries(wanted.files).filter(([rel]) => isRestorable(rel, caseFolds) && !(keepNow && isKept(rel)));
    const linkMedia = await linksMedia(slug);

    // Every object must exist before anything is written, but media a `mediaRule: 'link'` target kept by reference
    // (AD-11): that is brought back from the file still in place, or reported as gone.
    // Never through a link below `.versions`: a linked object or bucket is the `.versions` sentence.
    const byReference = new Set<string>();
    for (const [rel, hash] of restoring) {
      if ((await objectFile(versionsDir, hash)) !== null) continue;
      if (linkMedia && mayBeLinkedMedia(rel)) byReference.add(rel);
      else throw new ApiError('invalid', DAMAGED_VERSION_MESSAGE);
    }

    // Prepare design.json in memory, before the restore point and every write, so a refusal
    // changes nothing. The store's state is the resolved one (state.json, or rebuilt from the
    // live design.json when state.json is missing or damaged), so comments are never lost.
    // A target without a design.json (a system: `liveState` null) writes every file as stored.
    const liveState = await target.liveState(slug);
    let designBytes: Buffer | null = null;
    if (liveState !== null) {
      const stateOnDisk = (await readState(designDir)) !== null;
      const designHash = wanted.files[DESIGN_JSON_FILE];
      if (designHash !== undefined) {
        const stored = await readObject(versionsDir, designHash);
        const parsed = parseJsonObject(stored.toString('utf8'));
        if (parsed !== null) {
          // Keep the CURRENT service-owned fields and comments (§6.4: restore never touches
          // comments or sessionId). `updated` is not bumped: the tree hash must stay the
          // version's, so no phantom "dirty" state after restore.
          if (stateOnDisk) designBytes = Buffer.from(serializeJson(mergeServiceFields(parsed, liveState)), 'utf8');
          // No state.json (an agent-made design): the live comments live only in design.json, so
          // graft just those. A full merge would append fields the version never had and change its tree hash.
          else if (liveState.comments.length > 0) designBytes = Buffer.from(serializeJson({ ...parsed, comments: mergeServiceFields({}, liveState).comments ?? [] }), 'utf8');
          else designBytes = stored;
        } else if (!stateOnDisk && liveState.comments.length > 0) {
          throw new ApiError('invalid', RESTORE_WOULD_DROP_COMMENTS);
        } else {
          designBytes = stored; // state.json (if any) keeps the comments and the store re-mirrors them
        }
      }
    }

    const current = await treeOf(slug, designDir);
    const latest = index.versions[index.versions.length - 1];
    let restorePoint: VersionEntry | null = null;
    if (!latest || latest.treeHash !== current.treeHash) {
      // `keep`: with a full history the restore point would otherwise prune (and GC) the very
      // version being restored. `required`: no restore point → refuse before writing anything.
      restorePoint = await snapshotNow(slug, 'restore-point', { keep: wanted.id, required: true });
    }

    const missing: string[] = [];
    // Where the disk ignores case, the file at a name may be listed in other letters.
    const currentByFold = new Map(linkMedia && caseFolds ? Object.entries(current.files).map(([rel, hash]) => [rel.toLowerCase(), hash]) : []);
    /** Where the file now in the board would be kept if a version holds it (only looked at, never followed). */
    const ownObject = (rel: string): string | null => {
      const held = current.files[rel] ?? currentByFold.get(rel.toLowerCase());
      return held === undefined ? null : path.join(versionsDir, 'objects', held.slice(0, 2), held);
    };
    for (const [rel, hash] of restoring) {
      const destination = await resolveInside(designDir, rel.split('/'));
      if (linkMedia) {
        // A file whose bytes already match stays as it is (a 100 MB video is not written again).
        if (rel !== DESIGN_JSON_FILE && current.files[rel] === hash) continue;
        if (byReference.has(rel)) {
          missing.push(rel);
          continue;
        }
        const object = await objectFile(versionsDir, hash);
        const info = object === null ? null : await lstat(object);
        if (object !== null && info !== null && isLinkedMedia(rel, info.size)) {
          await mkdir(path.dirname(destination), { recursive: true });
          await makeWritable(destination, ownObject(rel));
          const tmp = atomicTempPath(destination);
          try {
            await mediaOps.clone(object, tmp).catch(async () => {
              await rm(tmp, { force: true }).catch(() => undefined);
              try {
                await mediaOps.link(object, tmp);
                // Back in the board as a link to the object: read-only, as a snapshot's link leaves it.
                if (!(await setReadOnly(tmp, true))) throw new Error('not a plain file');
              } catch {
                await rm(tmp, { force: true }).catch(() => undefined);
                await mediaOps.copy(object, tmp);
              }
            });
            await rename(tmp, destination);
            // A rename onto another link of the same file does nothing and leaves `tmp` behind.
            await rm(tmp, { force: true }).catch(() => undefined);
          } catch (error) {
            await rm(tmp, { force: true }).catch(() => undefined);
            throw error;
          }
          continue;
        }
        await makeWritable(destination, ownObject(rel));
      }
      const bytes = rel === DESIGN_JSON_FILE && designBytes !== null ? designBytes : await readObject(versionsDir, hash);
      await mkdir(path.dirname(destination), { recursive: true });
      await writeAtomic(destination, bytes);
    }
    if (linkMedia && caseFolds) {
      const diskName = createDiskNames(designDir);
      const renameCase = createCaseRenamer((from, to) => renameWithRetry(path.join(designDir, ...from.split('/')), path.join(designDir, ...to.split('/'))));
      for (const [rel] of restoring) {
        // Only a plain file reached without a link is renamed; one by reference that is gone is not there at all.
        if ((await resolvePlainTarget(designDir, rel.split('/')).catch(() => null)) === null) continue;
        try {
          await renameCase(letterCaseRenames(rel, (await diskName(rel)) ?? rel));
        } catch (error) {
          // The bytes are back either way: the board's check names the file and its letter case.
          log.warn('versions.restore-name-failed', { ...who(slug), error: messageOf(error) });
        }
      }
    }
    // Delete tracked files the version does not have (restore removes what was added since). The
    // current tree is tracked files only, so `references/` and `handoff/` are never deleted.
    for (const rel of relsToRemoveOnRestore(Object.keys(current.files), Object.keys(wanted.files), caseFolds)) {
      if (isKept(rel)) continue;
      const file = await resolveInside(designDir, rel.split('/'));
      // A read-only file (one versions share) is made writable first: Windows refuses to delete it otherwise.
      if (linkMedia) await makeWritable(file, ownObject(rel)).catch(() => undefined);
      await rm(file, { force: true });
    }
    treeCache.delete(slug);
    target.emit(slug, 'files');

    // The restore itself is done; a torn 'restored' snapshot must not fail the route (the
    // auto timer records it seconds later).
    const restored =
      (await snapshotNow(slug, 'restored', {}).catch((error: unknown) => {
        log.warn('versions.restored-snapshot-failed', { ...who(slug), error: messageOf(error) });
        return null;
      })) ?? (await loadIndex(designDir, env)).index.versions.at(-1);
    if (!restored) throw new ApiError('internal', 'The version was restored, but Design Chamber could not record the snapshot.');
    // No restore point means the files already matched the newest version, which then holds the state from before.
    const before = restorePoint ?? latest;
    if (!before) throw new ApiError('internal', 'The version was restored, but Design Chamber could not find the state it replaced.');
    if (missing.length > 0) log.warn('versions.media-missing-on-restore', { ...who(slug), files: missing.length });
    return {
      restorePoint: restorePoint ? toSummary(restorePoint) : null,
      restored: toSummary(restored),
      before: toSummary(before),
      ...(missing.length > 0 ? { missingMedia: { count: missing.length, message: missingMediaMessage(missing) } } : {}),
    };
  };

  /**
   * The tree as the planned writes would leave it, measured exactly as `computeTree` measures (stored bytes: a
   * file's own size, design.json's without comments), and the edit's refusal when it grows past `fitsInVersion`.
   */
  const checkGrowth = async (slug: string, designDir: string, tree: VersionTree, growth: ReturnType<NonNullable<UserEditSteps<unknown, unknown>['grows']>>): Promise<void> => {
    // Already past the cap (the agent wrote it so): the version first answers its own sentence, as it always has.
    if (!fitsInVersion(Object.keys(tree.files).length, tree.bytes)) return;
    const tracked = await trackedOf(slug);
    let files = Object.keys(tree.files).length;
    let bytes = tree.bytes;
    // A file written twice counts once, with its last bytes.
    for (const [rel, next] of new Map(growth.files)) {
      if (!tracked(rel)) continue;
      if (tree.files[rel] === undefined) files += 1;
      else if (rel === DESIGN_JSON_FILE) bytes -= tree.transformed.get(rel)?.length ?? 0;
      else bytes -= (await stat(path.join(designDir, ...rel.split('/'))).catch(() => null))?.size ?? 0;
      bytes += storedBytesOf(rel, asBuffer(next)).length;
    }
    if (fitsInVersion(files, bytes)) return;
    throw new ApiError('too-large', growth.refusal(files > SNAPSHOT_FILES_MAX ? 'files' : 'bytes'));
  };

  // Hand-edit coalescing (Phase 2 §2.4, AD-4), memory only: the tree the slug's last hand edit
  // left and when. A restart forgets it, so the next edit takes a version (the safe side).
  const coalesce = new Map<string, { afterTree: string; at: number }>();

  const userEditNow = async <P, R>(slug: string, reason: UserEditReason, steps: UserEditSteps<P, R>): Promise<UserEditResult<R>> => {
    const plan = await steps.precheck();
    const designDir = await target.dir(slug);
    const tree = await treeOf(slug, designDir);
    if (steps.grows !== undefined) await checkGrowth(slug, designDir, tree, steps.grows(plan));
    const last = coalesce.get(slug);
    let version: VersionEntry | null = null;
    let coalesced = false;
    let unversioned = false;
    if (reason === 'user-edit' && steps.ownVersion !== true && last !== undefined && env.now() - last.at <= USER_EDIT_COALESCE_MS && last.afterTree === tree.treeHash) {
      coalesced = true;
    } else {
      try {
        version = (await snapshotNow(slug, reason, { required: true })) ?? (await loadIndex(designDir, env)).index.versions.at(-1) ?? null;
      } catch (error) {
        const proceed = steps.tooLarge === 'proceed' || (typeof steps.tooLarge === 'function' && steps.tooLarge(plan));
        if (error instanceof SnapshotRefusedError && error.refusal === 'too-large' && proceed) unversioned = true;
        else if (error instanceof SnapshotRefusedError) throw userEditRefusal(error, steps.staleMessage, copy);
        else throw error;
      }
    }
    let applied: Awaited<ReturnType<UserEditSteps<P, R>['apply']>>;
    try {
      applied = await steps.apply(plan, tree, version, { unversioned });
    } catch (error) {
      // The version taken stays (it holds the files as they were). What the failed apply left is
      // unknown, so the next hand edit must not coalesce with it.
      treeCache.delete(slug);
      coalesce.delete(slug);
      throw error;
    }
    treeCache.delete(slug);
    if (unversioned) {
      // No version holds what this edit changed, so the next edit must try for its own and never fold into this one.
      coalesce.delete(slug);
    } else if (reason === 'user-edit') {
      // Never re-read from disk: the pre-apply tree with only this edit's writes swapped in, so a
      // write by anyone else after `treeOf` (the agent, to any file) makes the next edit's tree
      // differ, and that edit takes its own version holding it.
      const files: Record<string, string> = { ...tree.files };
      for (const [rel, bytes] of applied.written) {
        if (!isTracked(rel)) continue;
        if (bytes === null) delete files[rel];
        else files[rel] = trackedHashOf(rel, bytes);
      }
      coalesce.set(slug, { afterTree: treeHashOf(files), at: env.now() });
    } else {
      coalesce.delete(slug); // keep-direction: the next hand edit takes its own version
    }
    return { version, coalesced, response: applied.response };
  };

  // Turn-snapshot dedupe across frames (§10.6): one run per session per TURN_SNAPSHOT_DEDUPE_MS.
  const turnCache = new Map<string, { at: number; result: { slug: string; id: string }[] }>();

  // Auto snapshots: hub content events restart a quiet-period timer per slug.
  const autoTimers = new Map<string, NodeJS.Timeout>();
  const cancelAuto = (slug: string): void => {
    const timer = autoTimers.get(slug);
    if (timer) clearTimeout(timer);
    autoTimers.delete(slug);
  };
  const scheduleAuto = (slug: string): void => {
    cancelAuto(slug);
    autoTimers.set(
      slug,
      setTimeout(() => {
        autoTimers.delete(slug);
        void service.snapshot(slug, 'auto').catch((error: unknown) => {
          // A design removed mid-quiet-period is normal; anything else is worth a log line.
          if (error instanceof ApiError && error.code === 'not-found') return;
          warnFailure('versions.auto-failed', slug, error);
        });
      }, quietMs),
    );
  };
  const unsubscribe = target.onContentChange((change) => {
    if (change.type === 'reset') {
      for (const slug of [...autoTimers.keys()]) cancelAuto(slug);
      treeCache.clear();
      coalesce.clear();
      return;
    }
    if (change.type === 'content') scheduleAuto(change.key);
    else {
      cancelAuto(change.key);
      treeCache.delete(change.key);
      coalesce.delete(change.key);
    }
  });
  deps.onDispose(() => {
    unsubscribe();
    for (const slug of [...autoTimers.keys()]) cancelAuto(slug);
  });

  const service: VersionsService = {
    __dcVersionsService: true,

    async list(slug) {
      const designDir = await target.dir(slug);
      const { index, health, damaged } = await loadIndex(designDir, env);
      const tree = await treeOf(slug, designDir);
      const latest = index.versions[index.versions.length - 1];
      const dirty = latest ? latest.treeHash !== tree.treeHash : tree.treeHash !== EMPTY_TREE_HASH;
      // Expired copies stay on disk until the next snapshot's cleanup; they no longer count.
      const history = historyStateOf(health, damaged.filter((item) => env.now() - item.at < DAMAGED_KEEP_MS));
      return {
        versions: [...index.versions].reverse().map(toSummary),
        currentTreeHash: tree.treeHash,
        dirty,
        ...(history !== null ? { history } : {}),
      };
    },

    create: (slug, reason, options) => chained(slug, async () => toSummaryOrNull(await snapshotNow(slug, reason, options ?? {}))),

    snapshot: (slug, reason, options) => chained(slug, () => snapshotNow(slug, reason, options ?? {})),

    async turn(sessionId) {
      const now = Date.now();
      const cached = turnCache.get(sessionId);
      if (cached && now - cached.at < TURN_SNAPSHOT_DEDUPE_MS) return cached.result;
      const keys = await target.list();
      const created: { slug: string; id: string }[] = [];
      for (const item of keys) {
        if (item.sessionId !== sessionId) continue;
        const entry = await service.snapshot(item.key, 'turn', { sessionId }).catch((error: unknown) => {
          warnFailure('versions.turn-failed', item.key, error);
          return null;
        });
        if (entry) created.push({ slug: item.key, id: entry.id });
      }
      if (turnCache.size > 1000) turnCache.clear(); // bounded; sessions are few
      turnCache.set(sessionId, { at: now, result: created });
      return created;
    },

    async diff(slug, vid, against) {
      if (!VERSION_ID_PATTERN.test(vid)) throw new ApiError('bad-request', 'That is not a version id.');
      const designDir = await target.dir(slug);
      const { index } = await readableIndex(designDir);
      const a = findEntry(index, vid).files;
      let b: Record<string, string>;
      if (against === 'current') b = (await treeOf(slug, designDir)).files;
      else {
        if (!VERSION_ID_PATTERN.test(against)) throw new ApiError('bad-request', 'That is not a version id.');
        b = findEntry(index, against).files;
      }
      const paths = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
      const files: { path: string; change: VersionFileChange }[] = [];
      for (const p of paths) {
        const left = a[p];
        const right = b[p];
        if (left === undefined && right !== undefined) files.push({ path: p, change: 'added' });
        else if (left !== undefined && right === undefined) files.push({ path: p, change: 'removed' });
        else if (left !== right) files.push({ path: p, change: 'modified' });
      }
      return { files };
    },

    restore: async (slug, vid) => {
      const result = await chained(slug, () => restoreNow(slug, vid));
      // Outside the chain: a target whose chain is its owner's lock takes that lock again here (systems: the revision bump).
      if (target.afterRestore) await target.afterRestore(slug).catch((error: unknown) => log.warn('versions.after-restore-failed', { ...who(slug), error: messageOf(error) }));
      return result;
    },

    async readTree(slug, vid) {
      if (!VERSION_ID_PATTERN.test(vid)) throw new ApiError('bad-request', 'That is not a version id.');
      const designDir = await target.dir(slug);
      const { index } = await readableIndex(designDir);
      const entry = findEntry(index, vid);
      return { entry, source: createVersionFileSource(designDir, entry.files) };
    },

    userEdit: (slug, reason, steps) => chained(slug, () => userEditNow(slug, reason, steps)),

    autoPending: (slug) => autoTimers.has(slug),
  };
  return service;
};

const toSummaryOrNull = (entry: VersionEntry | null): VersionSummary | null => (entry === null ? null : toSummary(entry));

// ---- wiring (routes and main.ts share one instance per context) ----

const instances = new WeakMap<ServiceContext, VersionsService>();

const artifactInstances = new WeakMap<ServiceContext, VersionsService>();

/** The versions of a context's new-type items (Phase 4 C2), created on first use. */
export const ensureArtifactVersions = (ctx: ServiceContext): VersionsService => {
  const existing = artifactInstances.get(ctx);
  if (existing) return existing;
  const created = createVersionsService({ target: artifactVersionTarget(ensureArtifactStore(ctx), ctx.hub), hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose });
  artifactInstances.set(ctx, created);
  return created;
};

/**
 * The versions service a slug's routes use: a page or canvas's, or a known new-type item's. An unknown item
 * answers 409 and a folder that is no item 404, before anything is read beyond the classification.
 */
export const versionsFor = async (ctx: ServiceContext, slug: string): Promise<VersionsService> => {
  const item = await ensureArtifactStore(ctx).assertKnownType(slug);
  return item.as === 'design' ? ensureVersionsService(ctx) : ensureArtifactVersions(ctx);
};

export const ensureVersionsService = (ctx: ServiceContext): VersionsService => {
  const existing = instances.get(ctx);
  if (existing) return existing;
  const created = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose });
  instances.set(ctx, created);
  return created;
};
