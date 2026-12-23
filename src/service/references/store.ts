// A design's references (documentation/specs/phase-3-technical.md AD-15, §10, §14): list, add from an
// upload (or from bytes, for URL capture), note, preview, remove to the trash with Undo, and the
// ledger the next message to the linked chat carries.
//
// Containment: the design folder comes from the store (slug pattern, `resolveInside` under the root).
// Every file below it is reached with `resolveInside(designDir, ['references', name])` through
// `resolvePlainTarget`, so a link (the leaf, or `references/` itself) is never followed or written
// through; names from a body pass `isReferenceName` first, and a new file's name is made by
// `cleanReferenceName` (one segment, no separator). New files are written to a dot temp in the folder
// and published with `moveNoReplace`, so nothing already there is ever replaced. The only write
// outside the design folder is a removal into `<root>/.trash/<slug>-references-<stamp>/` (BRIEF rule:
// deletions go to the trash), resolved under the root the same way.
//
// Every change to one design's references runs under this module's per-design lock, counted from a
// fresh listing taken inside it. The record (`.chamber/references.json`) is written atomically.

import { randomBytes } from 'node:crypto';
import { constants as fsConstants, type Dirent } from 'node:fs';
import { lstat, mkdir, open, readdir, rm, rmdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { AddReferenceResponse, ReferencePreviewResponse, ReferencesResponse, ReferenceView, RemoveReferenceResponse } from '../../shared/api.ts';
import { REFERENCES_DIR } from '../../shared/design-files.ts';
import {
  REFERENCE_PDF_COUNT_BYTES_MAX,
  REFERENCE_PREVIEW_BYTES_MAX,
  REFERENCE_UNDO_MS,
  REFERENCES_BYTES_MAX,
  REFERENCES_FILES_MAX,
  REFERENCES_SCAN_MAX,
} from '../../shared/limits.ts';
import type { IsoDate } from '../../shared/types.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError } from '../http.ts';
import { atomicTempPath, moveNoReplace, realUserFolder, resolveInside, resolvePlainTarget, samePath, writeFileAtomic } from '../paths.ts';
import { displayName } from '../systems/assets.ts';
import {
  appendChange,
  clearTold,
  emptyRecord,
  namesMap,
  parseReferencesRecord,
  reconcile,
  serializeReferencesRecord,
  type LedgerEntry,
  type ReferenceInfo,
  type ReferenceSource,
  type ReferencesRecord,
} from './record.ts';
import { checkReference, checkReferenceMeta, cleanReferenceName, countPdfPages, GROUP_OF_TYPE, isReferenceName, matchesType, MIME_OF_TYPE, nameKey, referenceTypeOf, uniqueReferenceName } from './types.ts';

// ---- sentences (spec §10, §14) ----

export const DESIGN_GONE_MESSAGE = "This design isn't there any more.";
export const UNDO_GONE_MESSAGE = "That can't be undone any more.";
export const LINKED_FOLDER_MESSAGE = "This design's references folder is a link, so Design Chamber can't add to it.";
export const NOTE_SAVE_FAILED_MESSAGE = "Couldn't save the note. Try again.";
export const referenceGoneMessage = (name: string): string => `${displayName(name)} isn't in this design's references any more.`;

const RECORD_SEGMENTS = ['.chamber', 'references.json'] as const;
/** The record holds ≤ 2 000 names with ≤ 500-character notes and a 100-entry ledger: well under this. */
const RECORD_READ_MAX_BYTES = 4 * 1024 * 1024;
/** Tries at a new name when a file appears at the chosen one between the listing and the move. */
const NAME_ATTEMPTS = 3;

const errorCode = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;

// ---- reading the folder ----

type FolderFile = { name: string; bytes: number; mtime: IsoDate };
/** `absent`: no `references/` yet. `link`: it is a link or not a folder (never read or written through). */
export type FolderScan = { state: 'absent' | 'link' | 'ok'; files: FolderFile[]; complete: boolean };

/**
 * The plain files in `<designDir>/references/`, links not followed and not listed, dot and temp names
 * skipped, at most `REFERENCES_SCAN_MAX` entries looked at. `files` holds every plain file, of any
 * type: the caps count them all.
 */
export const scanReferences = async (designDir: string): Promise<FolderScan> => {
  const lexical = path.join(designDir, REFERENCES_DIR);
  const info = await lstat(lexical).catch((error: unknown) => {
    if (errorCode(error) === 'ENOENT') return null;
    throw error;
  });
  if (info === null) return { state: 'absent', files: [], complete: true };
  if (info.isSymbolicLink() || !info.isDirectory()) return { state: 'link', files: [], complete: true };
  const real = await resolveInside(designDir, [REFERENCES_DIR]);
  if (!samePath(real, lexical)) return { state: 'link', files: [], complete: true };
  let entries: Dirent[];
  try {
    entries = await readdir(lexical, { withFileTypes: true });
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return { state: 'absent', files: [], complete: true };
    throw error;
  }
  const files: FolderFile[] = [];
  const looked = entries.slice(0, REFERENCES_SCAN_MAX);
  for (const entry of looked) {
    // A Dirent of a link is never isFile(): links are not listed.
    if (!entry.isFile() || !isReferenceName(entry.name)) continue;
    const stat = await lstat(path.join(lexical, entry.name)).catch(() => null);
    if (stat === null || !stat.isFile()) continue;
    files.push({ name: entry.name, bytes: stat.size, mtime: stat.mtime.toISOString() });
  }
  return { state: 'ok', files, complete: entries.length <= REFERENCES_SCAN_MAX };
};

/** Every name in the folder (files, folders, links, temp names): what a new name must not clash with. */
const takenNames = async (designDir: string): Promise<string[]> => readdir(path.join(designDir, REFERENCES_DIR)).catch(() => []);

// ---- the record ----

/** The record, or empty when absent; `unreadable` when the file is there but not a record (or a link, or too large). */
export const readRecord = async (designDir: string): Promise<{ record: ReferencesRecord; unreadable: boolean }> => {
  let file: string;
  try {
    file = await resolvePlainTarget(designDir, [...RECORD_SEGMENTS]);
  } catch (error) {
    const code = errorCode(error);
    if (code === 'ENOENT' || code === 'ENOTDIR') return { record: emptyRecord(), unreadable: false };
    return { record: emptyRecord(), unreadable: true };
  }
  try {
    const handle = await open(file, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > RECORD_READ_MAX_BYTES) return { record: emptyRecord(), unreadable: true };
      const parsed = parseReferencesRecord((await handle.readFile()).toString('utf8'));
      return parsed === null ? { record: emptyRecord(), unreadable: true } : { record: parsed, unreadable: false };
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return { record: emptyRecord(), unreadable: false };
    return { record: emptyRecord(), unreadable: true };
  }
};

/** `.chamber/` as a real folder of this design (never a link), made when missing. */
const ensurePlainFolder = async (designDir: string, name: string, refusal: string): Promise<string> => {
  const lexical = path.join(designDir, name);
  try {
    await mkdir(lexical);
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') throw error;
  }
  const info = await lstat(lexical);
  const real = await resolveInside(designDir, [name]);
  if (!info.isDirectory() || info.isSymbolicLink() || !samePath(real, lexical)) throw new ApiError('invalid', refusal);
  return lexical;
};

const writeRecord = async (designDir: string, record: ReferencesRecord): Promise<void> => {
  await ensurePlainFolder(designDir, '.chamber', "This design's .chamber entry is not a normal folder, so Design Chamber can't save the reference notes.");
  const target = await resolvePlainTarget(designDir, [...RECORD_SEGMENTS], { allowAbsent: true });
  await writeFileAtomic(target, serializeReferencesRecord(record), { createDirs: false });
};

const onDiskOf = (scan: FolderScan): Map<string, IsoDate> => new Map(scan.files.map((file) => [file.name, file.mtime]));

// ---- views ----

const viewOf = (file: FolderFile, info: ReferenceInfo | undefined): ReferenceView | null => {
  const type = referenceTypeOf(file.name);
  if (type === null) return null; // a file of a type the folder doesn't take: counted, not shown
  return {
    name: file.name,
    path: `${REFERENCES_DIR}/${file.name}`,
    bytes: file.bytes,
    type,
    note: info?.note ?? '',
    source: info?.source ?? null,
    added: info?.added ?? file.mtime,
  };
};

const byAdded = (a: ReferenceView, b: ReferenceView): number => (a.added === b.added ? (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) : a.added < b.added ? -1 : 1);

/** What the drawer, `design_read` and the mention show: the folder as it is, with the record's notes on it. Read only. */
export const listReferenceViews = async (designDir: string): Promise<{ views: ReferenceView[]; totalBytes: number; scan: FolderScan }> => {
  const scan = await scanReferences(designDir);
  if (scan.state !== 'ok') return { views: [], totalBytes: 0, scan };
  const { record } = await readRecord(designDir);
  const views = scan.files.flatMap((file) => viewOf(file, Object.hasOwn(record.files, file.name) ? record.files[file.name] : undefined) ?? []).sort(byAdded);
  return { views, totalBytes: scan.files.reduce((sum, file) => sum + file.bytes, 0), scan };
};

// ---- the service ----

export type ReferencesService = {
  list(slug: string): Promise<ReferencesResponse>;
  /** `POST /designs/:slug/references`: the upload is taken once (it is gone whatever the answer). */
  add(slug: string, input: { uploadId: string; name: string; note: string }): Promise<AddReferenceResponse>;
  /** Bytes the service made itself (URL capture, AD-17), with their source. */
  addBytes(slug: string, input: { name: string; bytes: Uint8Array; note: string; source: ReferenceSource | null }): Promise<AddReferenceResponse>;
  setNote(slug: string, name: string, note: string): Promise<ReferencesResponse>;
  preview(slug: string, name: string): Promise<ReferencePreviewResponse>;
  remove(slug: string, name: string): Promise<RemoveReferenceResponse>;
  undo(slug: string, undoId: string): Promise<ReferencesResponse>;
  /** The ledger entries with `seq ≤ upTo` were delivered: drop them. Idempotent. */
  told(slug: string, upTo: number): Promise<void>;
  /** The record brought in line with the folder (written when it moved), and the ledger the next message carries. */
  pending(slug: string): Promise<LedgerEntry[]>;
};

export type ReferencesDeps = {
  now?: () => Date;
  /** Test seam for undo ids. */
  randomId?: () => string;
};

type Undo = { slug: string; root: string; folder: string; trashed: string; name: string; info: ReferenceInfo | null; before: LedgerEntry | null; removalSeq: number | null; until: number };

const stampOf = (date: Date): string => {
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
};

const reasonOf = (error: unknown): string => {
  const code = errorCode(error);
  if (code === 'EACCES' || code === 'EPERM') return "Design Chamber isn't allowed to move it";
  if (code === 'EBUSY') return 'another program is using it';
  if (code === 'ENOSPC') return 'the disk is full';
  if (code === 'EXDEV') return 'it is on another drive than the Designs folder';
  return error instanceof ApiError ? error.message.replace(/\.$/, '') : 'something went wrong';
};

export const createReferences = (ctx: ServiceContext, deps: ReferencesDeps = {}): ReferencesService => {
  const now = deps.now ?? ((): Date => new Date());
  const newUndoId = deps.randomId ?? ((): string => `ru_${randomBytes(9).toString('base64url')}`);
  const locks = new Map<string, Promise<unknown>>();
  const undos = new Map<string, Undo>();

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

  const designDir = async (slug: string): Promise<string> => {
    try {
      return await ctx.store.dir(slug);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'not-found') throw new ApiError('not-found', DESIGN_GONE_MESSAGE);
      throw error;
    }
  };

  const listOf = async (dir: string): Promise<ReferencesResponse> => {
    const { views, totalBytes } = await listReferenceViews(dir);
    return { references: views.slice(0, REFERENCES_FILES_MAX), more: Math.max(0, views.length - REFERENCES_FILES_MAX), totalBytes, folder: path.join(dir, REFERENCES_DIR) };
  };

  /** The record brought in line with `scan` (not written). An unreadable record is logged once per read: its notes are lost. */
  const recordFor = async (slug: string, dir: string, scan: FolderScan): Promise<{ record: ReferencesRecord; changed: boolean }> => {
    const read = await readRecord(dir);
    if (read.unreadable) ctx.log.warn('references.record-unreadable', { slug });
    if (scan.state === 'link') return { record: read.record, changed: read.unreadable };
    const reconciled = reconcile(read.record, onDiskOf(scan), scan.complete);
    return { record: reconciled.record, changed: reconciled.changed || read.unreadable };
  };

  const refused = (name: string, reason: string): AddReferenceResponse => ({ reference: null, refused: { name: displayName(name), reason } });

  /** One checked file into `references/` under a clean, unused name. Runs under the lock. */
  const addUnderLock = async (slug: string, input: { name: string; bytes: Uint8Array; note: string; source: ReferenceSource | null }): Promise<AddReferenceResponse> => {
    const dir = await designDir(slug);
    const scan = await scanReferences(dir);
    if (scan.state === 'link') return refused(input.name, LINKED_FOLDER_MESSAGE);
    const check = checkReference(input.name, input.bytes);
    if (!check.ok) return refused(input.name, check.reason);
    if (scan.files.length >= REFERENCES_FILES_MAX) return refused(input.name, `This design already has ${REFERENCES_FILES_MAX} references. Remove one to add another.`);
    const held = scan.files.reduce((sum, file) => sum + file.bytes, 0);
    if (held + input.bytes.length > REFERENCES_BYTES_MAX) return refused(input.name, `${displayName(input.name)} would take this design's references over 100 MB.`);

    const clean = cleanReferenceName(input.name);
    if (referenceTypeOf(clean) !== check.type) return refused(input.name, `${displayName(input.name)} isn't a picture, PDF or text file, so it wasn't added.`);
    await ensurePlainFolder(dir, REFERENCES_DIR, LINKED_FOLDER_MESSAGE);
    const taken = await takenNames(dir);
    let added: string | null = null;
    for (let attempt = 0; attempt < NAME_ATTEMPTS && added === null; attempt += 1) {
      const finalName = uniqueReferenceName(clean, taken);
      if (finalName === null) return refused(input.name, `There are already too many references called ${displayName(clean)}.`);
      const target = await resolvePlainTarget(dir, [REFERENCES_DIR, finalName], { allowAbsent: true });
      const tmp = atomicTempPath(target);
      try {
        await writeFile(tmp, input.bytes, { flag: 'wx' });
        const outcome = await moveNoReplace(tmp, target);
        if (outcome === 'busy') throw new ApiError('conflict', "Another program is using this design's references folder. Close it and try again.");
        if (outcome === 'moved') added = finalName;
        else taken.push(finalName); // `exists`: a file appeared at that name meanwhile; nothing of it was touched
      } finally {
        await rm(tmp, { force: true }).catch(() => undefined);
      }
    }
    if (added === null) throw new ApiError('conflict', "Files keep appearing in this design's references folder while Design Chamber adds one. Try again.");

    const at = now().toISOString();
    const info: ReferenceInfo = { note: input.note, source: input.source, added: at };
    try {
      // The listing was taken before the new file: bring the rest in line, then record this one as ours.
      const { record } = await recordFor(slug, dir, scan);
      const withFile: ReferencesRecord = { files: Object.assign(namesMap<ReferenceInfo>(), record.files, { [added]: info }), ledger: record.ledger };
      await writeRecord(dir, appendChange(withFile, 'added', added, input.note));
    } catch (error) {
      // The file is in place; the agent still hears of it (the next listing finds it unrecorded), only the note is lost.
      ctx.log.warn('references.record-write-failed', { slug, error: errorCode(error) ?? (error instanceof ApiError ? error.code : 'unknown') });
      info.note = '';
      info.added = at;
    }
    const stat = await lstat(path.join(dir, REFERENCES_DIR, added));
    const view = viewOf({ name: added, bytes: stat.size, mtime: stat.mtime.toISOString() }, info);
    // Safe: `added` was made from a name whose type checked (`referenceTypeOf(clean) === check.type`), and suffixes keep the extension.
    if (view === null) throw new Error('references: an added file has no type.');
    return { reference: view, refused: null };
  };

  const emit = (slug: string): void => {
    ctx.hub.emit({ slug, kind: 'references' });
  };

  const sweepUndos = (): void => {
    const at = now().getTime();
    for (const [id, undo] of undos) if (undo.until <= at) undos.delete(id);
  };

  return {
    async list(slug) {
      return listOf(await designDir(slug));
    },

    async add(slug, input) {
      await designDir(slug); // 404 before the upload is consumed
      // Refused by name before the bytes leave memory (they are dropped with the upload either way).
      const meta = checkReferenceMeta(input.name, 0);
      const bytes = ctx.uploads.takeBytes(input.uploadId);
      if (!meta.ok) return refused(input.name, meta.reason);
      const answer = await withLock(slug, () => addUnderLock(slug, { name: input.name, bytes, note: input.note, source: null }));
      if (answer.reference !== null) emit(slug);
      return answer;
    },

    async addBytes(slug, input) {
      const answer = await withLock(slug, () => addUnderLock(slug, input));
      if (answer.reference !== null) emit(slug);
      return answer;
    },

    async setNote(slug, name, note) {
      const answer = await withLock(slug, async () => {
        const dir = await designDir(slug);
        await resolvePlainTarget(dir, [REFERENCES_DIR, name]).catch((error: unknown) => {
          if (errorCode(error) === 'ENOENT' || errorCode(error) === 'ENOTDIR') throw new ApiError('not-found', referenceGoneMessage(name));
          throw error;
        });
        const scan = await scanReferences(dir);
        const { record, changed } = await recordFor(slug, dir, scan);
        const current = Object.hasOwn(record.files, name) ? record.files[name] : undefined;
        const info: ReferenceInfo = current ?? { note: '', source: null, added: now().toISOString() };
        if (info.note !== note || current === undefined || changed) {
          const next: ReferencesRecord = { files: Object.assign(namesMap<ReferenceInfo>(), record.files, { [name]: { ...info, note } }), ledger: record.ledger };
          try {
            await writeRecord(dir, info.note === note ? next : appendChange(next, 'note', name, note));
          } catch (error) {
            ctx.log.warn('references.note-write-failed', { slug, error: errorCode(error) ?? (error instanceof ApiError ? error.code : 'unknown') });
            throw new ApiError('internal', NOTE_SAVE_FAILED_MESSAGE);
          }
        }
        return listOf(dir);
      });
      emit(slug);
      return answer;
    },

    async preview(slug, name) {
      const dir = await designDir(slug);
      const type = referenceTypeOf(name);
      const file = await resolvePlainTarget(dir, [REFERENCES_DIR, name]).catch((error: unknown) => {
        if (errorCode(error) === 'ENOENT' || errorCode(error) === 'ENOTDIR') throw new ApiError('not-found', referenceGoneMessage(name));
        throw error;
      });
      if (type === null || type === 'md' || type === 'txt') return { dataUrl: null, pages: null };
      const cap = GROUP_OF_TYPE[type] === 'picture' ? REFERENCE_PREVIEW_BYTES_MAX : REFERENCE_PDF_COUNT_BYTES_MAX;
      const handle = await open(file, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0)).catch((error: unknown) => {
        if (errorCode(error) === 'ENOENT') throw new ApiError('not-found', referenceGoneMessage(name));
        throw error;
      });
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > cap) return { dataUrl: null, pages: null };
        const bytes = Buffer.alloc(stat.size);
        let filled = 0;
        while (filled < bytes.length) {
          const { bytesRead } = await handle.read(bytes, filled, bytes.length - filled, filled);
          if (bytesRead === 0) break;
          filled += bytesRead;
        }
        const read = bytes.subarray(0, filled);
        if (type === 'pdf') return { dataUrl: null, pages: matchesType('pdf', read) ? countPdfPages(read) : null };
        // A renamed or half-written picture is not offered as one (the drawer shows its icon).
        if (!matchesType(type, read)) return { dataUrl: null, pages: null };
        return { dataUrl: `data:${MIME_OF_TYPE[type]};base64,${read.toString('base64')}`, pages: null };
      } finally {
        await handle.close();
      }
    },

    async remove(slug, name) {
      const answer = await withLock(slug, async () => {
        const dir = await designDir(slug);
        const file = await resolvePlainTarget(dir, [REFERENCES_DIR, name]).catch((error: unknown) => {
          if (errorCode(error) === 'ENOENT' || errorCode(error) === 'ENOTDIR') throw new ApiError('not-found', referenceGoneMessage(name));
          throw error;
        });
        const root = ctx.settings.root();
        let trashed: { folder: string; target: string };
        try {
          const trashRoot = await resolveInside(root, ['.trash']);
          await mkdir(trashRoot, { recursive: true });
          const base = `${slug}-references-${stampOf(now())}`;
          let folderName = base;
          for (let suffix = 2; ; suffix += 1) {
            try {
              await mkdir(path.join(trashRoot, folderName));
              break;
            } catch (error) {
              if (errorCode(error) !== 'EEXIST' || suffix > 99) throw error;
              folderName = `${base}-${suffix}`;
            }
          }
          const folder = await resolveInside(root, ['.trash', folderName]);
          const target = path.join(folder, name);
          const outcome = await moveNoReplace(file, target);
          if (outcome !== 'moved') {
            await rmdir(folder).catch(() => undefined);
            throw new ApiError('conflict', outcome === 'busy' ? 'another program is using it' : 'the trash already holds a file of that name');
          }
          trashed = { folder, target };
        } catch (error) {
          ctx.log.warn('references.remove-failed', { slug, error: errorCode(error) ?? (error instanceof ApiError ? error.code : 'unknown') });
          throw new ApiError('internal', `Couldn't remove ${displayName(name)}: ${reasonOf(error)}.`);
        }

        const scan = await scanReferences(dir);
        const read = await readRecord(dir);
        const info = Object.hasOwn(read.record.files, name) ? (read.record.files[name] ?? null) : null;
        const before = read.record.ledger.entries.find((entry) => nameKey(entry.name) === nameKey(name)) ?? null;
        // The listing no longer has the file: reconcile drops it and writes the removal to the ledger.
        const { record } = await recordFor(slug, dir, scan);
        const removal = record.ledger.entries.find((entry) => entry.change === 'removed' && nameKey(entry.name) === nameKey(name)) ?? null;
        try {
          await writeRecord(dir, record);
        } catch (error) {
          // The file is in the trash; the next message still lists it as removed (the record has no file for it).
          ctx.log.warn('references.record-write-failed', { slug, error: errorCode(error) ?? (error instanceof ApiError ? error.code : 'unknown') });
        }
        const undoId = newUndoId();
        sweepUndos();
        undos.set(undoId, { slug, root, folder: trashed.folder, trashed: trashed.target, name, info, before, removalSeq: removal?.seq ?? null, until: now().getTime() + REFERENCE_UNDO_MS });
        return { undoId };
      });
      emit(slug);
      return answer;
    },

    async undo(slug, undoId) {
      sweepUndos();
      const undo = undos.get(undoId);
      if (undo === undefined || undo.slug !== slug || !samePath(undo.root, ctx.settings.root())) throw new ApiError('not-found', UNDO_GONE_MESSAGE);
      const answer = await withLock(slug, async () => {
        // Taken once: a second click finds nothing to undo.
        if (!undos.delete(undoId)) throw new ApiError('not-found', UNDO_GONE_MESSAGE);
        const dir = await designDir(slug);
        // The trashed file must still be the plain file this run moved into `<root>/.trash`.
        const trashed = await resolvePlainTarget(await realUserFolder(undo.root), ['.trash', path.basename(undo.folder), undo.name]).catch(() => null);
        if (trashed === null || !samePath(trashed, undo.trashed)) throw new ApiError('not-found', UNDO_GONE_MESSAGE);
        const scan = await scanReferences(dir);
        if (scan.state === 'link') throw new ApiError('invalid', LINKED_FOLDER_MESSAGE);
        await ensurePlainFolder(dir, REFERENCES_DIR, LINKED_FOLDER_MESSAGE);
        const taken = await takenNames(dir);
        let back: string | null = null;
        for (let attempt = 0; attempt < NAME_ATTEMPTS && back === null; attempt += 1) {
          const finalName = uniqueReferenceName(undo.name, taken);
          if (finalName === null) break;
          const target = await resolvePlainTarget(dir, [REFERENCES_DIR, finalName], { allowAbsent: true });
          const outcome = await moveNoReplace(trashed, target);
          if (outcome === 'busy') throw new ApiError('conflict', "Another program is using this design's references folder. Close it and try again.");
          if (outcome === 'moved') back = finalName;
          else taken.push(finalName);
        }
        if (back === null) throw new ApiError('conflict', "Couldn't put the reference back. Try again.");
        await rmdir(undo.folder).catch(() => undefined);

        // The ledger as if the removal had not happened (when the agent was not told of it yet).
        const { record } = await recordFor(slug, dir, scan);
        const info: ReferenceInfo = undo.info ?? { note: '', source: null, added: now().toISOString() };
        let next: ReferencesRecord = { files: Object.assign(namesMap<ReferenceInfo>(), record.files, { [back]: info }), ledger: record.ledger };
        const pending = next.ledger.entries.find((entry) => nameKey(entry.name) === nameKey(undo.name)) ?? null;
        const removalPending = pending !== null && pending.change === 'removed' && pending.seq === undo.removalSeq;
        if (back === undo.name && removalPending) {
          next = { files: next.files, ledger: { seq: next.ledger.seq, entries: next.ledger.entries.filter((entry) => entry !== pending) } };
          if (undo.before !== null) next = appendChange(next, undo.before.change, back, undo.before.note);
        } else if (back === undo.name && pending === null && undo.removalSeq !== null) {
          // The agent was told of the removal meanwhile: it hears the file is back.
          next = appendChange(next, 'added', back, info.note);
        } else if (back === undo.name && pending === null && undo.before !== null) {
          // The removal cancelled an addition it was never told of: that addition is pending again.
          next = appendChange(next, undo.before.change, back, undo.before.note);
        } else if (back !== undo.name) {
          next = appendChange(next, 'added', back, info.note);
        }
        try {
          await writeRecord(dir, next);
        } catch (error) {
          ctx.log.warn('references.record-write-failed', { slug, error: errorCode(error) ?? (error instanceof ApiError ? error.code : 'unknown') });
        }
        return listOf(dir);
      });
      emit(slug);
      return answer;
    },

    async told(slug, upTo) {
      await withLock(slug, async () => {
        const dir = await designDir(slug);
        const read = await readRecord(dir);
        if (read.unreadable) return;
        if (!read.record.ledger.entries.some((entry) => entry.seq <= upTo)) return;
        await writeRecord(dir, clearTold(read.record, upTo));
      });
    },

    async pending(slug) {
      return withLock(slug, async () => {
        const dir = await designDir(slug);
        const scan = await scanReferences(dir);
        const { record, changed } = await recordFor(slug, dir, scan);
        if (changed) {
          try {
            await writeRecord(dir, record);
          } catch (error) {
            // The block still lists what was found; the next message finds the same changes again.
            ctx.log.warn('references.record-write-failed', { slug, error: errorCode(error) ?? (error instanceof ApiError ? error.code : 'unknown') });
          }
        }
        return record.ledger.entries;
      });
    },
  };
};

const instances = new WeakMap<ServiceContext, ReferencesService>();

/** One references service per context (the routes and the prompt route share its lock and undo ids). */
export const ensureReferences = (ctx: ServiceContext, deps?: ReferencesDeps): ReferencesService => {
  const existing = instances.get(ctx);
  if (existing) return existing;
  const created = createReferences(ctx, deps);
  instances.set(ctx, created);
  return created;
};
