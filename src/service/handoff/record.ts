// `.chamber/handoff.json` (documentation/specs/phase-3-technical.md AD-9, AD-12 B16-3, AD-13 B16-1): the
// last handoff of a design, written by the service only after a chat started from it
// (`POST /designs/:slug/handoff/started`) or after a bundle ZIP; Copy prompt alone records nothing.
//
//   { schema: 'design-chamber/handoff@1',
//     last: { at, projectDirectory, sessionId, promptSent?, versionId, files: { [rel]: sha256 } (≤ 2 000), bundlePath } | null }
//
// The file sits in `.chamber/` (never versioned, exported or watched). It is read with the containment
// and link rules (`resolvePlainTarget`), parsed field by field, and an unreadable one reads as no
// record. Writes are atomic and never recreate a deleted design folder.
//
// `createHandoffSessions` keeps each design's handoff chat in memory for the design index (B16-3: Work
// Status ranks a design first in its coding chat), refreshed by file size and mtime so an index refresh
// costs one stat per design.

import { lstat, mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { HANDOFF_FILE_HASHES_MAX, PROJECT_DIRECTORY_MAX, SESSION_ID_MAX, VERSION_ID_PATTERN } from '../../shared/limits.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import type { IsoDate } from '../../shared/types.ts';
import type { DesignStore } from '../context.ts';
import { ApiError } from '../http.ts';
import { chamberFolderOf, resolveInside, resolvePlainTarget, writeFileAtomic } from '../paths.ts';
import { isSafeRel } from '../versions-index.ts';

export const HANDOFF_SCHEMA = 'design-chamber/handoff@1';
const RECORD_FILE = 'handoff.json';
const RECORD_BYTES_MAX = 512 * 1024;
const BUNDLE_PATH_MAX = 4096;
const SHA256 = /^[0-9a-f]{64}$/;
export const DESIGN_GONE_SENTENCE = "This design isn't there any more.";

export type HandoffRecord = {
  at: IsoDate;
  projectDirectory: string | null;
  sessionId: string | null;
  /** The chat got the prompt (true), or was left empty (false); null without a chat or in an older record. */
  promptSent: boolean | null;
  versionId: string | null;
  /** Design-relative file → sha256 of what was handed off (B16-1). */
  files: Record<string, string>;
  bundlePath: string;
};

type Obj = Record<string, unknown>;
const isObject = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
/** Null, or text with no control, line-break or bidi character (the record is read back into the UI and the index). */
const textOrNull = (value: unknown, max: number): string | null | undefined =>
  value === null ? null : typeof value === 'string' && value.length > 0 && value.length <= max && stripDisplayControls(value) === value ? value : undefined;

/** The record's `last`, checked field by field; null for anything that is not one (a damaged file reads as no handoff). */
export const parseHandoffRecord = (raw: unknown): HandoffRecord | null => {
  if (!isObject(raw) || raw.schema !== HANDOFF_SCHEMA || !isObject(raw.last)) return null;
  const last = raw.last;
  const at = typeof last.at === 'string' && !Number.isNaN(Date.parse(last.at)) ? last.at : null;
  const projectDirectory = textOrNull(last.projectDirectory, PROJECT_DIRECTORY_MAX);
  const sessionId = textOrNull(last.sessionId, SESSION_ID_MAX);
  const versionId = last.versionId === null ? null : typeof last.versionId === 'string' && VERSION_ID_PATTERN.test(last.versionId) ? last.versionId : undefined;
  const bundlePath = typeof last.bundlePath === 'string' && last.bundlePath.length <= BUNDLE_PATH_MAX ? last.bundlePath : null;
  // Absent in records written before the field: unknown, never refused.
  const promptSent = last.promptSent === undefined || last.promptSent === null ? null : typeof last.promptSent === 'boolean' ? last.promptSent : undefined;
  if (promptSent === undefined || at === null || projectDirectory === undefined || sessionId === undefined || versionId === undefined || bundlePath === null || !isObject(last.files)) return null;
  const entries = Object.entries(last.files);
  if (entries.length > HANDOFF_FILE_HASHES_MAX) return null;
  const files: Record<string, string> = {};
  for (const [rel, hash] of entries) {
    if (!isSafeRel(rel) || typeof hash !== 'string' || !SHA256.test(hash)) return null;
    files[rel] = hash;
  }
  return { at, projectDirectory, sessionId, promptSent, versionId, files, bundlePath };
};

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;

/** The design's last handoff, or null (none, unreadable, a link, too large). Never throws for a bad file. */
export const readHandoffRecord = async (designDir: string): Promise<HandoffRecord | null> => {
  let file: string;
  try {
    file = await resolvePlainTarget(designDir, ['.chamber', RECORD_FILE], { allowAbsent: true });
  } catch {
    return null; // a link or an escape: not ours to read
  }
  try {
    const info = await stat(file);
    if (!info.isFile() || info.size > RECORD_BYTES_MAX) return null;
    return parseHandoffRecord(JSON.parse(await readFile(file, 'utf8')) as unknown);
  } catch {
    return null;
  }
};

/** `.chamber` of a design, made without recursion (a deleted design is never recreated), refused when it is not a folder. */
export const chamberDir = async (designDir: string): Promise<string> => {
  const chamber = await resolveInside(designDir, ['.chamber']);
  try {
    await mkdir(chamber);
  } catch (error) {
    if (codeOf(error) === 'ENOENT') throw new ApiError('not-found', DESIGN_GONE_SENTENCE);
    if (codeOf(error) !== 'EEXIST') throw error;
  }
  // The name itself, not the resolved path: a `.chamber` linked to a folder inside the design (its `assets/`) resolves
  // inside and would look like a plain folder, so the record and staging folders would land among the agent's files.
  if ((await chamberFolderOf(designDir)) !== 'folder') throw new ApiError('invalid', "This design's .chamber folder is a link, so Design Chamber can't write there.");
  return chamber;
};

export const writeHandoffRecord = async (designDir: string, record: HandoffRecord): Promise<void> => {
  const chamber = await chamberDir(designDir);
  const file = await resolveInside(designDir, ['.chamber', RECORD_FILE]);
  // Checked again after the folder is known: a link put in place of the record is never written through.
  const info = await lstat(file).catch(() => null);
  if (info !== null && !info.isFile()) throw new ApiError('invalid', "This design's handoff record is a link, so Design Chamber can't write it.");
  const files = Object.fromEntries(Object.entries(record.files).slice(0, HANDOFF_FILE_HASHES_MAX));
  const text = `${JSON.stringify({ schema: HANDOFF_SCHEMA, last: { ...record, files } }, null, 2)}\n`;
  await writeFileAtomic(path.join(chamber, RECORD_FILE), text, { createDirs: false });
};

// ---- the design index's view: slug → the handoff chat (B16-3) ----

export type HandoffSessions = {
  /** Read the records of these designs whose file changed since the last look; never throws. */
  load(slugs: readonly string[]): Promise<void>;
  get(slug: string): string | null;
  /** A record just written by the service: no need to wait for the next index refresh. */
  set(slug: string, sessionId: string | null): void;
  /** Called after `set` or a `load` that changed anything; answers the unsubscribe. */
  subscribe(listener: () => void): () => void;
};

type Cached = { size: number; mtimeMs: number; sessionId: string | null };

export const createHandoffSessions = (store: Pick<DesignStore, 'dir'>): HandoffSessions => {
  const cache = new Map<string, Cached>();
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };
  return {
    load: async (slugs) => {
      let changed = false;
      const wanted = new Set(slugs);
      for (const slug of [...cache.keys()]) {
        if (wanted.has(slug)) continue;
        cache.delete(slug);
        changed = true;
      }
      for (const slug of slugs) {
        try {
          const dir = await store.dir(slug);
          const file = await resolveInside(dir, ['.chamber', RECORD_FILE]);
          const info = await lstat(file).catch(() => null);
          const before = cache.get(slug);
          if (info === null || !info.isFile()) {
            if (before !== undefined && before.sessionId !== null) changed = true;
            cache.set(slug, { size: -1, mtimeMs: -1, sessionId: null });
            continue;
          }
          if (before !== undefined && before.size === info.size && before.mtimeMs === info.mtimeMs) continue;
          const sessionId = (await readHandoffRecord(dir))?.sessionId ?? null;
          if (before?.sessionId !== sessionId) changed = true;
          cache.set(slug, { size: info.size, mtimeMs: info.mtimeMs, sessionId });
        } catch {
          // A design that went away between the list and here: the next refresh drops it.
        }
      }
      if (changed) notify();
    },
    get: (slug) => cache.get(slug)?.sessionId ?? null,
    set: (slug, sessionId) => {
      // Size -1 makes the next `load` read the file again, so this never outlives what is on disk.
      cache.set(slug, { size: -1, mtimeMs: -1, sessionId });
      notify();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
};

const instances = new WeakMap<object, HandoffSessions>();

/** One registry per design store (the index and the routes share it). */
export const ensureHandoffSessions = (store: Pick<DesignStore, 'dir'>): HandoffSessions => {
  const existing = instances.get(store);
  if (existing !== undefined) return existing;
  const created = createHandoffSessions(store);
  instances.set(store, created);
  return created;
};
