// The designs store (docs/SPEC.md §9.3, §6.1–§6.3): everything the service knows about the
// design folders under the root — listing, reading, creating, patching, trashing, comments —
// and the two-writer merge that keeps `design.json` (agent-written) and `.chamber/state.json`
// (service-owned truth) consistent.
//
// Merge rule (§6.3): service-owned fields (version, kind, created, brief, sessionId,
// projectDirectory, preset, entry, comments) live in state.json; design.json carries a
// mirror. Service writes go state.json first, then the mirror (agent fields, unknown keys
// and key order preserved; skipped when the bytes are equal → no watch loop). When the
// watcher reports a design.json change, `reconcile` re-reads both files and re-merges the
// mirror if any service-owned field drifted — an agent overwrite that dropped the comments
// is restored. A design.json that fails to parse is NEVER written over (WP0 deviation 8);
// a missing one is created on the first service-side mutation (§6.1).
//
// Take-over (§6.3 P1–P5, documentation/specs/agent-guidance-and-pages.md §3.2): an agent may
// write the HTML before design.json. Then state.json is seeded `provisional` from the files
// (P1), comments on it stay in state.json and no design.json is invented (P3), and when the
// agent's design.json parses its values are adopted instead of overwritten (P2). A rename or
// link claims the folder for the user and ends the provisional phase (P4). While nothing is
// written and nobody commented, the agent may still switch the kind (P5).
//
// All writes are tmp+rename (`writeFileAtomic`); every path from a slug goes through
// `resolveInside`; per-slug locks serialise read-modify-write cycles.

import { createHash, randomBytes } from 'node:crypto';
import { lstat, mkdir, open, readdir, readFile, rename, stat } from 'node:fs/promises';
import path from 'node:path';

import type { CreateCommentBody, PatchCommentBody, PatchDesignBody } from '../shared/api.ts';
import {
  adoptAgentFields,
  applyServiceState,
  createDesignDocument,
  DESIGN_JSON_FILE,
  ENTRY_FILE,
  isIsoDate,
  mergeServiceFields,
  normalizeDesign,
  normalizeKind,
  normalizeServiceState,
  parseDesignJsonText,
  screenFileOf,
  serializeJson,
  serviceFieldsDiffer,
  serviceStateOf,
  type ServiceWrite,
} from '../shared/design-json.ts';
import {
  BRIEF_MAX,
  COMMENTS_MAX,
  FILE_PAGE_PATH_MAX,
  TITLE_MAX,
} from '../shared/limits.ts';
import type {
  Comment,
  DesignFiles,
  DesignJson,
  DesignKind,
  DesignSummary,
  DesignWarning,
  FileStatus,
  ImportedFrom,
  JsonObject,
  JsonValue,
  ServiceState,
  ThumbState,
} from '../shared/types.ts';
import { chipMarkerOf } from '../shared/agent/chip.ts';
import { COPY_DIR, COPY_JSON_FILE, COPY_JSON_MAX_BYTES, parseCopyRecordText } from '../shared/system-copy.ts';
import type { CopyRecord, SystemChoiceProblem } from '../shared/types.ts';
import { DESIGN_JSON_UNREADABLE_MESSAGE, NO_DESIGN_JSON_MESSAGE, PAGE_HAS_NO_SCREENS_MESSAGE, SCREEN_LIST_STALE_MESSAGE } from '../shared/screen-ops.ts';
import type { ChangeHub, DesignRecord, DesignStore, LinkIfUnlinkedOutcome, Logger, SettingsStore, ThumbnailService } from './context.ts';
import { ApiError } from './http.ts';
import {
  assertSlug,
  CHAMBER_REFUSED,
  ensureChamberFolder,
  isSlug,
  readChamberText,
  replaceFileIfUnchanged,
  resolveInside,
  resolvePlainTarget,
  slugify,
  uniqueSlug,
  writeFileAtomic,
} from './paths.ts';
import { createFolderClassifier, DESIGN_FILE_READ_MAX_BYTES, folderErrorSentence, isDirectory } from './root.ts';
import { ARTIFACT_TYPES, type ArtifactTypeSpec } from '../shared/artifact-types.ts';
import { notADesignError } from './artifacts/registry.ts';

/** `.chamber/state.json`, the service-owned truth (§6.3), as path segments under the design folder. */
const STATE_SEGMENTS: readonly string[] = ['.chamber', 'state.json'];

/** A design whose `.chamber` (or state.json) is a link or not a folder: nothing of its state is written, and the user hears why. */
export const CHAMBER_NOT_A_FOLDER_MESSAGE = "This design's .chamber is not a normal folder, so Design Chamber can't save its changes. Ask the agent to remove it.";

/**
 * A design's `system/COPY.json` (Phase 2.5 §2.7): `absent` when there is no copy, `invalid` when the
 * file is a link, a folder, over 64 KiB or not a record Design Chamber writes. Never follows a link:
 * `system` and `COPY.json` must both be real (lstat), so an agent-made link can't point the read away.
 */
export type CopyRecordRead = { kind: 'absent' } | { kind: 'invalid' } | { kind: 'ok'; record: CopyRecord; bytes: Buffer };

export const readCopyRecord = async (designDir: string): Promise<CopyRecordRead> => {
  const folder = await lstat(path.join(designDir, COPY_DIR)).catch(() => null);
  if (folder === null) return { kind: 'absent' };
  if (!folder.isDirectory()) return { kind: 'invalid' };
  return readCopyRecordIn(path.join(designDir, COPY_DIR));
};

/** `COPY.json` inside a copy folder (the live `system/` or a staged one), with the rules of `readCopyRecord`. */
export const readCopyRecordIn = async (copyDir: string): Promise<CopyRecordRead> => {
  const file = path.join(copyDir, COPY_JSON_FILE);
  const info = await lstat(file).catch(() => null);
  if (info === null) return { kind: 'absent' };
  if (!info.isFile() || info.size > COPY_JSON_MAX_BYTES) return { kind: 'invalid' };
  let bytes: Buffer;
  try {
    const handle = await open(file, 'r');
    try {
      const buffer = Buffer.alloc(COPY_JSON_MAX_BYTES + 1);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      if (bytesRead > COPY_JSON_MAX_BYTES) return { kind: 'invalid' };
      bytes = buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'absent' };
    throw error;
  }
  const record = parseCopyRecordText(bytes.toString('utf8'));
  return record === null ? { kind: 'invalid' } : { kind: 'ok', record, bytes };
};

/** The design warning for an agent `systemChoice` the service could not act on (§5.5); wording as the check's. */
const choiceProblemWarning = (problem: SystemChoiceProblem): DesignWarning => ({
  code: 'invalid-system-choice',
  field: 'systemChoice',
  message:
    problem.reason === 'draft'
      ? `design.json asks for the design system "${problem.value}", which isn't ready yet.`
      : problem.reason === 'unknown'
        ? `design.json asks for the design system "${problem.value}", which isn't a Ready system in this Designs folder.`
        : problem.reason === 'too-large'
          ? `design.json asks for the design system "${problem.value}", whose files are too large to copy into this design.`
          : `design.json asks for the design system "${problem.value}", but Design Chamber couldn't copy it. Choose it again with Change… on the design's system.`,
});

/**
 * state.json `importedFrom` (native-extras §5.1): a path of 1 to
 * `FILE_PAGE_PATH_MAX` characters with no control character, a lowercase sha256 and an ISO
 * time. Anything else reads as absent (an old or hand-edited state is never fatal).
 */
export const parseImportedFrom = (raw: unknown): ImportedFrom | null => {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const { path: from, sha256, at } = raw as Record<string, unknown>; // Safe: a non-array object, just checked.
  if (typeof from !== 'string' || from.length < 1 || from.length > FILE_PAGE_PATH_MAX || /[\u0000-\u001f\u007f]/.test(from)) return null;
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256) || !isIsoDate(at)) return null;
  return { path: from, sha256, at };
};

/** KI-30: the folders write failed (busy, disk full, refused, the file cap); the request waits for the next change. */
export const FOLDER_REQUEST_WRITE_FAILED = "Folders couldn't be saved just now, so the agent's request wasn't applied. It will try again the next time folders change.";

/** Phase 2.6 AD-16: `folderRequest` names no folder has (never created); the names are shown as text. */
const folderRequestWarning = (unknown: readonly string[]): DesignWarning => {
  const names = unknown.length <= 1 ? (unknown[0] ?? '') : `${unknown.slice(0, -1).join(', ')} and ${unknown[unknown.length - 1] ?? ''}`;
  return {
    code: 'folder-request-unknown',
    field: 'folderRequest',
    message:
      unknown.length <= 1
        ? `The agent asked to add this design to ${names}, but there's no folder with that name.`
        : `The agent asked to add this design to ${names}, but there are no folders with those names.`,
  };
};

/**
 * The screen list's stamp (Phase 2 §5.1): sha256 of the RAW `screens` value, not the normalised
 * one, so even an invalid entry the wall does not show counts as part of the list. A comment,
 * the title or `updated` changing does not move it.
 */
export const screensStampOf = (raw: JsonObject): string =>
  createHash('sha256').update(JSON.stringify(raw.screens ?? null), 'utf8').digest('hex');

/** The hash of the RAW `viewports` value (Phase 4 sizes, AD-C7): what a size edit read and what its undo guards. */
export const viewportsShaOf = (value: JsonValue | undefined): string =>
  createHash('sha256').update(JSON.stringify(value ?? null), 'utf8').digest('hex');

/**
 * design.json writes retried (with a growing pause) after an agent write or a Windows file lock.
 * Then the background mirror is left to reconcile; a user's screen write answers 409 (Phase 2 §5.1).
 */
const MIRROR_ATTEMPTS = 5;
const MIRROR_RETRY_MS = 25;

/** A user write that lost every attempt (§2.8): nothing was written, so the user may simply retry. */
export const DESIGN_JSON_BUSY_MESSAGE = 'Another program is using this file. Close it and try again.';

/** What one design.json attempt writes, from the text and parse it starts from; null leaves the file alone. */
type DesignJsonAttempt = (text: string | null, raw: JsonObject | null) => string | null;

type DesignJsonWriteOptions = {
  /** `log` for the background mirror (reconcile merges later); `throw` for a user's write, which must never answer success unwritten. */
  onGiveUp: 'log' | 'throw';
  /** Called with the exact bytes right before each rename attempt (the edit pipeline's self-write record). */
  beforeRename?: (bytes: Uint8Array) => void;
};

const fileStatus = async (file: string): Promise<FileStatus> => {
  try {
    const info = await stat(file);
    return { exists: info.isFile(), size: info.size, mtime: info.mtime.toISOString() };
  } catch {
    return { exists: false, size: 0, mtime: null };
  }
};

/** A design read from disk, including the raw file the mirror merge must preserve. */
type InternalRead = {
  record: DesignRecord;
  /** Parsed design.json object (`{}` when the file is missing), or null when unparseable. */
  raw: JsonObject | null;
  /** design.json text, or null when the file is missing. */
  designText: string | null;
  /** design.json normalised on its own, before state.json's fields go on top (what adoption reads). */
  agentDesign: DesignJson;
  /** False when state.json was missing or corrupt (state then comes from design.json). */
  stateFromDisk: boolean;
};

const timestampOf = (date: Date): string => {
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
};

/** A new comment id not in `existing` (designs here, new types in the artifact store). */
export const mintCommentId = (existing: ReadonlySet<string>): string => {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const id = `c_${randomBytes(6).toString('hex')}`;
    if (!existing.has(id)) return id;
  }
  // Unreachable in practice: 10 collisions in a 2^48 id space means a broken RNG.
  throw new ApiError('conflict', 'The comment could not be saved. Please try again.');
};

export type DesignStoreOptions = {
  settings: SettingsStore;
  log: Logger;
  /** When present, the store emits change events and subscribes for the §6.3 merge. */
  hub?: ChangeHub;
  /** WP2's cheap thumb state for list summaries; falls back to `unavailable` while unbuilt. */
  thumbnails?: Pick<ThumbnailService, 'peek'>;
  /** Test seam. */
  now?: () => Date;
  /** This build's type registry (Phase 4 §A.1); a test passes a copy with a type flipped to shipped. */
  types?: readonly Readonly<ArtifactTypeSpec>[];
};

/** The store plus `reconcile`, which the watcher path calls through the hub subscription. */
export type DesignStoreWithReconcile = DesignStore & { reconcile(slug: string): Promise<void> };

export const createDesignStore = (options: DesignStoreOptions): DesignStoreWithReconcile => {
  const { settings, log, hub } = options;
  const now = options.now ?? ((): Date => new Date());
  const types = options.types ?? ARTIFACT_TYPES;
  // Phase 4 §A.1: every slug folder is classified first. Only a page or canvas is this store's; an item of
  // another type (or a later one) answers 409 from every route that reaches it through here, before any read
  // beyond the classification and with nothing written.
  const classify = createFolderClassifier(types);
  const hooks = new Set<(record: DesignRecord) => Promise<void>>();
  /** List summaries keyed by a cheap stat fingerprint (§9.3 "cached by mtimes"). */
  const summaryCache = new Map<string, { key: string; summary: DesignSummary }>();
  /** Per-slug write serialisation: no read-modify-write without a lock. */
  const locks = new Map<string, Promise<unknown>>();
  settings.onRootChange(() => summaryCache.clear());

  const withLock = async <T>(slug: string, fn: () => Promise<T>): Promise<T> => {
    const prev = locks.get(slug) ?? Promise.resolve();
    // Assigned synchronously by the Promise constructor below, before the first await.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chain = prev.catch(() => undefined).then(() => gate);
    locks.set(slug, chain);
    await prev.catch(() => undefined);
    try {
      return await fn();
    } finally {
      release();
      if (locks.get(slug) === chain) locks.delete(slug);
    }
  };

  /** Contained, existing design folder for a slug. Throws `bad-slug` or `not-found`. */
  const designDir = async (slug: string): Promise<string> => {
    assertSlug(slug);
    const root = settings.root();
    if (!(await isDirectory(root))) throw new ApiError('not-found', 'That design does not exist.');
    const dir = await resolveInside(root, [slug]);
    // A slug-named folder that is not a design (the user's own) is never read or written into.
    if (!(await isDirectory(dir))) throw new ApiError('not-found', 'That design does not exist.');
    const folder = await classify(dir, slug);
    if (folder.as !== 'design') throw notADesignError(folder, types);
    return dir;
  };

  const readInternal = async (slug: string): Promise<InternalRead> => {
    const dir = await designDir(slug);
    const folderTime = (await stat(dir)).mtime.toISOString();

    // Never through a link: a `.chamber` or state.json the agent pointed elsewhere (outside the root, another
    // design) reads as no state.json, so another design's comments and kind are never taken for this one's.
    const stateText = await readChamberText(dir, 'state.json', DESIGN_FILE_READ_MAX_BYTES);
    let state: ServiceState | null = null;
    if (stateText !== null) {
      try {
        const rawState: unknown = JSON.parse(stateText);
        state = normalizeServiceState(rawState);
        // native-extras §5.1: kept through every later state write, which spreads this state.
        // Safe cast: a non-null state means rawState parsed to a plain object.
        const importedFrom = state === null ? null : parseImportedFrom((rawState as { importedFrom?: unknown }).importedFrom);
        if (state !== null && importedFrom !== null) state.importedFrom = importedFrom;
      } catch {
        state = null;
      }
      if (state === null) log.warn('store.state-unparseable', { slug, message: 'state.json is damaged; service fields are rebuilt from design.json.' });
    }

    const designText = await readFile(path.join(dir, DESIGN_JSON_FILE), 'utf8').catch(() => null);
    const entryStatus = await fileStatus(path.join(dir, ENTRY_FILE));
    // §6.1: a folder without design.json but with index.html is a page.
    const kind: DesignKind = state?.kind ?? (entryStatus.exists ? 'page' : 'canvas');
    const options = { fallbackTitle: slug, fallbackTime: folderTime };
    let parsed = parseDesignJsonText(designText ?? '{}', { ...options, kind });
    // No state yet: the agent's own valid kind beats the file-based guess, so a page whose
    // design.json lands before its index.html is adopted as a page, not turned into a canvas.
    const agentKind = state === null && designText !== null && parsed.raw !== null ? normalizeKind(parsed.raw.kind) : null;
    if (agentKind !== null && agentKind !== kind) parsed = parseDesignJsonText(designText ?? '{}', { ...options, kind: agentKind });
    const warnings: DesignWarning[] =
      designText === null
        ? [{ code: 'no-design-json', message: 'This design has no design.json yet. The agent may still be writing it.' }, ...parsed.warnings]
        : [...parsed.warnings];
    // §A.1: an artifact.json beside design.json is ignored, and the design says so (a cache hit after designDir).
    const folder = await classify(dir, slug);
    if (folder.as === 'design') warnings.push(...folder.warnings);

    const finalState = state ?? serviceStateOf(parsed.design);
    // Phase 2.5 §5.5: an agent choice the service could not act on reads as a design warning.
    if (finalState.systemChoiceProblem !== undefined) warnings.push(choiceProblemWarning(finalState.systemChoiceProblem));
    if (finalState.folderRequestProblem !== undefined) {
      const filing = finalState.folderRequestProblem;
      if (filing.waiting === true) {
        const message = filing.reason === 'write' ? FOLDER_REQUEST_WRITE_FAILED : "Folders couldn't load, so the agent's request wasn't applied.";
        warnings.push({ code: 'folder-request-waiting', field: 'folderRequest', message });
      } else {
        warnings.push(folderRequestWarning(filing.unknown));
      }
    }
    const design = applyServiceState(parsed.design, finalState);
    // P2 adopts the agent's own reading of design.json: a provisional kind is only a guess from
    // the files, so it must not decide the kind of a design.json that lists screens but no kind.
    const agentDesign = state?.provisional === true && designText !== null && parsed.raw !== null ? normalizeDesign(parsed.raw, options).design : parsed.design;

    const files: DesignFiles = { screens: {} };
    if (design.kind === 'page') files.entry = entryStatus;
    for (const screen of design.screens) {
      // Containment per reference: screen files are resolved inside the design folder, so a
      // junction/symlink under the design cannot point the stat at foreign files.
      const file = await resolveInside(dir, screenFileOf(screen.id).split('/')).catch(() => null);
      files.screens[screen.id] = file === null ? { exists: false, size: 0, mtime: null } : await fileStatus(file);
    }
    const pending = design.kind === 'page' ? !entryStatus.exists : !Object.values(files.screens).some((entry) => entry.exists);

    // Phase 2 §5.1: the screen-list stamp and the design.json health the detail answer carries.
    const designJson: DesignRecord['designJson'] = designText === null ? 'missing' : parsed.raw === null ? 'invalid' : 'ok';
    const screensStamp = designText === null || parsed.raw === null ? null : screensStampOf(parsed.raw);

    return {
      record: { slug, path: dir, design, state: finalState, extra: parsed.extra, pending, files, warnings, screensStamp, designJson },
      raw: parsed.raw,
      designText,
      agentDesign,
      stateFromDisk: state !== null,
    };
  };

  /** The agent-owned base for a minimal design.json the service creates (§6.1). */
  const agentPartOf = (design: DesignJson, updated: string): JsonObject => ({
    title: design.title,
    updated,
    // Safe: Viewport/Screen/DesignSystemStatus are plain JSON records by construction.
    viewports: design.viewports as unknown as JsonValue[],
    ...(design.kind === 'canvas' ? { screens: design.screens as unknown as JsonValue[] } : {}),
    designSystem: { confirmed: design.designSystem.confirmed },
  });

  /**
   * state.json first, then the design.json mirror (§6.3). `write` carries the service's own
   * agent-field writes (a user rename, the `updated` bump); `null` means reconcile mode:
   * rewrite only when a service-owned field actually differs, and never normalise formatting
   * otherwise — that is what keeps the watcher loop closed.
   */
  const writeStateAndMirror = async (
    slug: string,
    read: InternalRead,
    state: ServiceState,
    write: ServiceWrite | null,
    beforeRename?: (bytes: Uint8Array) => void,
  ): Promise<Uint8Array | null> => {
    await writeState(read.record.path, state);
    return writeMirror(slug, read, state, write, beforeRename);
  };

  /**
   * A design the user deleted outside the app (Finder, a script) while a reconcile or a mutation was in
   * flight must stay deleted: this may create `.chamber/`, never the design folder itself, or the delete
   * comes back as a folder holding only state.json. Gone = `not-found` (reconcile treats it as nothing to do).
   */
  const writeState = async (dir: string, state: ServiceState): Promise<void> => {
    // ENOENT means "gone" only when the design folder itself is missing. Windows also answers ENOENT
    // for a write under a `.chamber` that is a file, which is a broken design, not a deleted one.
    const goneOr = async (error: unknown): Promise<unknown> => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return error;
      const folderLeft = await stat(dir).then((s) => s.isDirectory(), () => false);
      return folderLeft ? error : new ApiError('not-found', 'That design does not exist.');
    };
    try {
      // Made only when it is not there, never recursively (ENOENT when the design folder is gone), and it must be
      // a real folder: a link to a folder outside the root or to another design's `.chamber` is never written through.
      await ensureChamberFolder(dir);
    } catch (error) {
      if (error instanceof Error && error.message === CHAMBER_REFUSED) throw new ApiError('invalid', CHAMBER_NOT_A_FOLDER_MESSAGE);
      throw await goneOr(error);
    }
    let target: string;
    try {
      // state.json itself must be a plain file (or absent): a link there is refused, not replaced.
      target = await resolvePlainTarget(dir, STATE_SEGMENTS, { allowAbsent: true });
    } catch (error) {
      // A link there (ApiError), or one that loops or a step that is a file (ELOOP, ENOTDIR): the plain sentence.
      if (error instanceof ApiError || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw new ApiError('invalid', CHAMBER_NOT_A_FOLDER_MESSAGE);
      throw await goneOr(error);
    }
    try {
      await writeFileAtomic(target, serializeJson(state as unknown as JsonValue), { createDirs: false }); // Safe: ServiceState is plain JSON.
    } catch (error) {
      throw await goneOr(error);
    }
  };

  /**
   * The one merge-and-retry loop every design.json write goes through (the mirror and the user's
   * screen writes). The agent may rewrite design.json at any moment: the file is replaced only
   * while it still holds the text the attempt was computed from; otherwise the attempt runs again
   * from the fresh text. Answers the bytes written, or null when an attempt left the file alone.
   */
  const replaceDesignJson = async (slug: string, read: InternalRead, attempt: DesignJsonAttempt, options: DesignJsonWriteOptions): Promise<Uint8Array | null> => {
    const designPath = path.join(read.record.path, DESIGN_JSON_FILE);
    let text = read.designText;
    let raw = read.raw;
    for (let tries = 0; tries < MIRROR_ATTEMPTS; tries += 1) {
      const next = attempt(text, raw);
      if (next === null) return null;
      const bytes = Buffer.from(next, 'utf8');
      options.beforeRename?.(bytes);
      if (await replaceFileIfUnchanged(designPath, text, next)) return bytes;
      await new Promise((resolve) => setTimeout(resolve, MIRROR_RETRY_MS * (tries + 1)));
      text = await readFile(designPath, 'utf8').catch(() => null);
      raw = text === null ? null : parseDesignJsonText(text, { kind: read.record.design.kind, fallbackTitle: slug, fallbackTime: read.record.design.created }).raw;
    }
    if (options.onGiveUp === 'throw') {
      log.warn('store.design-json-busy', { slug, message: 'design.json kept changing or stayed locked; the user write was refused.' });
      throw new ApiError('conflict', DESIGN_JSON_BUSY_MESSAGE);
    }
    // Still changing: the agent's file stays as it is; state.json holds the truth and the
    // watcher's reconcile merges it once the agent is done.
    log.warn('store.design-json-busy', { slug, message: 'design.json kept changing or stayed locked; the mirror is merged on the next change.' });
    return null;
  };

  /** The design.json half of `writeStateAndMirror` (state.json already written or unchanged). */
  const writeMirror = async (
    slug: string,
    read: InternalRead,
    state: ServiceState,
    write: ServiceWrite | null,
    beforeRename?: (bytes: Uint8Array) => void,
  ): Promise<Uint8Array | null> => {
    const written = await replaceDesignJson(
      slug,
      read,
      (text, raw) => {
        if (text === null) {
          // The file is missing: reconcile never invents one, and neither does a mutation on a
          // provisional design (P3: the agent's own design.json is on its way). Otherwise a
          // service-side mutation writes the minimal design.json (§6.1).
          if (write === null || state.provisional === true) return null;
          return serializeJson(mergeServiceFields(agentPartOf(read.record.design, write.updated ?? now().toISOString()), state, write));
        }
        if (raw === null) {
          // Unparseable: the agent may be mid-write. Never write over it (WP0 deviation 8);
          // state.json keeps the truth and the next watcher event retries.
          log.warn('store.design-json-unparseable', { slug, message: 'design.json is not valid JSON; the service left it alone.' });
          return null;
        }
        if (write === null && !serviceFieldsDiffer(raw, state)) return null;
        const bytes = serializeJson(mergeServiceFields(raw, state, write ?? {}));
        return bytes === text ? null : bytes; // equal bytes → skip → no watch loop
      },
      { onGiveUp: 'log', ...(beforeRename ? { beforeRename } : {}) },
    );
    if (written !== null && write === null) log.info('store.design-json-remerged', { slug, message: 'Service-owned fields were restored into design.json.' });
    return written;
  };

  const thumbOf = (slug: string): { state: ThumbState; key: string | null } => {
    try {
      return options.thumbnails?.peek(slug) ?? { state: 'unavailable', key: null };
    } catch {
      // WP2 not wired yet (main.ts placeholders throw): a missing thumb state is decorative,
      // the list must still answer.
      return { state: 'unavailable', key: null };
    }
  };

  const summaryOf = (record: DesignRecord): DesignSummary => ({
    slug: record.slug,
    kind: record.design.kind,
    title: record.design.title,
    created: record.design.created,
    updated: record.design.updated,
    pending: record.pending,
    screenCount: record.design.screens.length,
    viewports: record.design.viewports,
    sessionId: record.design.sessionId,
    projectDirectory: record.design.projectDirectory,
    openComments: record.design.comments.filter((comment) => comment.status === 'open').length,
    thumb: thumbOf(record.slug),
    warnings: record.warnings,
  });

  /** Cheap stat fingerprint deciding whether a cached summary is still valid. */
  const cacheKeyOf = async (dir: string): Promise<string> => {
    const parts: string[] = [];
    for (const relative of ['design.json', '.chamber/state.json', ENTRY_FILE, 'screens', 'assets', '.', `${COPY_DIR}/${COPY_JSON_FILE}`]) {
      const info = await stat(path.join(dir, relative)).catch(() => null);
      parts.push(info === null ? '-' : `${info.mtimeMs}:${info.size}`);
    }
    return parts.join('|');
  };

  const listCached = async (slug: string): Promise<DesignSummary> => {
    const dir = path.join(settings.root(), slug); // slug is pattern-validated above; stat only
    const key = await cacheKeyOf(dir);
    const cached = summaryCache.get(slug);
    if (cached !== undefined && cached.key === key) return { ...cached.summary, thumb: thumbOf(slug) };
    const read = await readInternal(slug);
    // Phase 2.5 §2.7: the copy's own line; `GET /designs` joins it with the systems index (name, state, update).
    const copy = await readCopyRecord(read.record.path).catch(() => ({ kind: 'invalid' as const }));
    const summary: DesignSummary = {
      ...summaryOf(read.record),
      system: copy.kind === 'ok' ? { id: copy.record.id, name: copy.record.name, revision: copy.record.revision, state: 'ok', updateAvailable: false } : null,
    };
    summaryCache.set(slug, { key, summary });
    return { ...summary, thumb: thumbOf(slug) };
  };

  const reconcile = async (slug: string): Promise<void> => {
    if (!isSlug(slug)) return;
    await withLock(slug, async () => {
      let read: InternalRead;
      try {
        read = await readInternal(slug);
      } catch (error) {
        // The folder vanished mid-event (deleted/trashed): nothing to merge. Not a page or canvas (a new
        // type, or a design.json naming another kind, §A.1): never this store's, so nothing is written.
        if (error instanceof ApiError && (error.code === 'not-found' || error.code === 'conflict')) return;
        throw error;
      }
      const state = resolveState(slug, read, true);
      try {
        // state.json is rewritten only when it changes: two reconciles of an unchanged folder
        // write nothing at all.
        if (!read.stateFromDisk || state !== read.record.state) await writeState(read.record.path, state);
        await writeMirror(slug, withState(read, state), state, null);
      } catch (error) {
        // The folder was deleted after it was read: nothing to merge, and nothing is written back.
        if (error instanceof ApiError && error.code === 'not-found') return;
        // `.chamber` (or state.json) is a link or not a folder: nothing is written until the agent removes it.
        if (error instanceof ApiError && error.message === CHAMBER_NOT_A_FOLDER_MESSAGE) {
          log.warn('store.chamber-refused', { slug, message: '.chamber is a link or not a folder; nothing was merged.' });
          return;
        }
        throw error;
      }
    });
  };

  const withState = (read: InternalRead, state: ServiceState): InternalRead =>
    state === read.record.state ? read : { ...read, record: { ...read.record, state } };

  /**
   * The state the files on disk call for (§6.3, P1/P2/P5); `read.record.state` itself when
   * nothing changes. `kindSwitch` (P5) runs on reconcile only: a comment or rename made on a
   * page is built on that page.
   */
  const resolveState = (slug: string, read: InternalRead, kindSwitch: boolean): ServiceState => {
    const { record } = read;
    // The agent's design.json, when it exists and parses (`raw` is `{}` for a missing file).
    const raw = read.designText === null ? null : read.raw;
    if (!read.stateFromDisk) {
      // state.json missing or corrupt. With a usable design.json that is the only source: adopt
      // its service-owned fields (comments included). Without one (missing, or mid-write) the
      // state is guessed from the files and stays provisional until the agent's file lands (P1).
      const seeded = serviceStateOf(record.design);
      return raw === null ? { ...seeded, provisional: true } : seeded;
    }
    if (raw === null || (record.state.provisional !== true && !kindSwitch)) return record.state;
    const adopted = adoptAgentFields({ state: record.state, raw, normalized: read.agentDesign, pending: record.pending });
    if (adopted === null) return record.state;
    if (record.state.provisional === true) {
      log.info('store.design-adopted', { slug, message: "The agent's design.json replaced the values guessed from its files." });
    } else {
      log.info('store.kind-switched', { slug, message: `The agent changed this design to a ${adopted.kind} before writing any screen.` });
    }
    return adopted;
  };

  /** A design read for a user mutation: provisional state seeded or adopted first (P1, P2). */
  const readSettled = async (slug: string): Promise<InternalRead> => {
    const read = await readInternal(slug);
    return withState(read, resolveState(slug, read, false));
  };

  if (hub !== undefined) {
    hub.subscribe((event) => {
      const slug = event.slug;
      if (slug === null || (event.kind !== 'design' && event.kind !== 'added')) return;
      reconcile(slug).catch((error) => {
        log.warn('store.reconcile-failed', { slug, error: error instanceof Error ? error.message : String(error) });
      });
    });
  }

  const store: DesignStoreWithReconcile = {
    async dir(slug) {
      return designDir(slug);
    },

    async list(filter) {
      const root = settings.root();
      const entries = await readdir(root, { withFileTypes: true }).catch((error: unknown) => {
        // A root that is not there yet lists as empty; one that refuses us (macOS privacy on
        // ~/Documents, a folder another user owns) says so instead of looking empty.
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'EPERM' || code === 'EACCES') throw new ApiError('bad-path', folderErrorSentence(error, root));
        return null;
      });
      if (entries === null) return [];
      const slugs = entries
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && isSlug(entry.name))
        .map((entry) => entry.name);
      const summaries: DesignSummary[] = [];
      for (const slug of slugs) {
        // The user's own folder, an item of another type, or a design.json naming another kind (§A.1): not listed here.
        if ((await classify(path.join(root, slug), slug)).as !== 'design') continue;
        try {
          summaries.push(await listCached(slug));
        } catch (error) {
          // One broken folder must not blank the whole list (loud in the log, graceful on screen).
          log.warn('store.list-entry-failed', { slug, error: error instanceof Error ? error.message : String(error) });
        }
      }
      const q = filter?.q?.trim().toLowerCase();
      return summaries
        .filter((summary) => (filter?.kind === undefined || summary.kind === filter.kind) && (q === undefined || q === '' || summary.title.toLowerCase().includes(q) || summary.slug.includes(q)))
        .sort((a, b) => (a.updated === b.updated ? a.slug.localeCompare(b.slug) : b.updated.localeCompare(a.updated)));
    },

    async get(slug) {
      const read = await readInternal(slug);
      return read.record;
    },

    async create(input) {
      const root = settings.root();
      try {
        await mkdir(root, { recursive: true });
      } catch (error) {
        throw new ApiError('bad-path', folderErrorSentence(error, root));
      }
      const brief = typeof input.brief === 'string' ? input.brief.slice(0, BRIEF_MAX) : '';
      const requestedTitle = typeof input.title === 'string' ? input.title.trim() : '';
      const title = (requestedTitle.length >= 1 ? requestedTitle : firstLineOf(brief) ?? 'Untitled design').slice(0, TITLE_MAX);

      // '\0create' can never be a slug, so no design's own lock serialises with creates.
      const record = await withLock('\0create', async () => {
        // One global create lock: slug allocation + mkdir must be atomic across concurrent
        // creates, or two titles folding to the same slug could race into one folder.
        const slug = await uniqueSlug(slugify(title), async (candidate) => isDirectory(path.join(root, candidate)));
        const dir = await resolveInside(root, [slug]);
        const appeared = (): ApiError => new ApiError('conflict', 'A design with that name appeared while this one was being created.');
        if (await isDirectory(dir)) throw appeared();
        // Not recursive: one slug namespace across every type (§A.4 rule 1), so a folder another create made
        // between the check and here is refused instead of shared.
        try {
          await mkdir(dir);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw appeared();
          throw error;
        }
        const nowIso = now().toISOString();
        const { state, json } = createDesignDocument({
          kind: input.kind,
          title,
          brief,
          sessionId: input.sessionId ?? null,
          projectDirectory: input.projectDirectory ?? null,
          preset: input.preset ?? null,
          now: nowIso,
        });
        // native-extras §3.3 step 8: where a Files-row page came from, state.json only (never design.json).
        const importedFrom = parseImportedFrom(input.importedFrom);
        if (importedFrom !== null) state.importedFrom = importedFrom;
        // Through the same refusal as every later state write: the folder is new, but nothing is written through a link.
        await writeState(dir, state);
        await writeFileAtomic(path.join(dir, DESIGN_JSON_FILE), serializeJson(json));
        if (input.kind === 'page' && typeof input.html === 'string') {
          await writeFileAtomic(path.join(dir, ENTRY_FILE), input.html);
        }
        return readInternal(slug);
      });

      // WP3 registers the RULES.md hook; a failing hook is logged and never undoes the create.
      for (const hook of [...hooks]) {
        try {
          await hook(record.record);
        } catch (error) {
          log.warn('store.create-hook-failed', { slug: record.record.slug, error: error instanceof Error ? error.message : String(error) });
        }
      }
      // A page copied from a Files row is Design Chamber's own write, not the agent starting one (no "Writing" strip).
      hub?.emit({ slug: record.record.slug, kind: 'added', ...(record.record.state.importedFrom !== undefined ? { origin: 'user' as const } : {}) });
      return record.record;
    },

    async patch(slug, patchBody: PatchDesignBody) {
      const nowIso = now().toISOString();
      const read = await withLock(slug, async () => {
        const current = await readSettled(slug);
        // P4: a rename or link claims a provisional folder for the user; from here on it is a
        // normal design and the minimal design.json is written as for any other.
        let state = finalOf(current.record.state);
        if (patchBody.sessionId !== undefined) state = { ...state, sessionId: patchBody.sessionId };
        if (patchBody.projectDirectory !== undefined) state = { ...state, projectDirectory: patchBody.projectDirectory };
        const write: ServiceWrite = { updated: nowIso };
        if (patchBody.title !== undefined) write.title = patchBody.title;
        await writeStateAndMirror(slug, current, state, write);
        return readInternal(slug);
      });
      hub?.emit({ slug, kind: 'design' });
      return read.record;
    },

    async linkIfUnlinked(slug, sessionId, marker) {
      const nowIso = now().toISOString();
      const outcome = await withLock(slug, async (): Promise<LinkIfUnlinkedOutcome> => {
        const current = await readSettled(slug);
        const { state } = current.record;
        if (state.sessionId !== null) return 'has-chat';
        if (chipMarkerOf(state.created) !== marker) return 'other-design';
        // As a PATCH of `sessionId` does, a link claims a provisional folder (P4).
        await writeStateAndMirror(slug, current, { ...finalOf(state), sessionId }, { updated: nowIso });
        return 'linked';
      });
      if (outcome === 'linked') hub?.emit({ slug, kind: 'design' });
      return outcome;
    },

    async trash(slug) {
      const trashedTo = await withLock(slug, async () => {
        const dir = await designDir(slug);
        const target = await moveToTrash(settings.root(), slug, dir, now());
        summaryCache.delete(slug);
        return target;
      });
      hub?.emit({ slug, kind: 'removed' });
      return trashedTo;
    },

    async addComment(slug, input: CreateCommentBody) {
      const nowIso = now().toISOString();
      const result = await withLock(slug, async () => {
        const read = await readSettled(slug);
        const state = read.record.state;
        if (state.comments.length >= COMMENTS_MAX) {
          throw new ApiError('conflict', `This design already carries ${COMMENTS_MAX} comments. Resolve or delete some before adding more.`);
        }
        const comment: Comment = {
          id: mintCommentId(new Set(state.comments.map((entry) => entry.id))),
          screen: input.screen,
          viewport: input.viewport,
          anchor: input.anchor,
          body: input.body,
          status: 'open',
          created: nowIso,
          sentAt: null,
          sentVersion: null,
        };
        const next: ServiceState = { ...state, comments: [...state.comments, comment] };
        await writeStateAndMirror(slug, read, next, { updated: nowIso });
        return comment;
      });
      hub?.emit({ slug, kind: 'comments' });
      return result;
    },

    async updateComment(slug, id, patchBody: PatchCommentBody) {
      const nowIso = now().toISOString();
      const result = await withLock(slug, async () => {
        const read = await readSettled(slug);
        const state = read.record.state;
        const index = state.comments.findIndex((comment) => comment.id === id);
        if (index === -1) throw new ApiError('not-found', 'That comment does not exist.');
        const current = state.comments[index] as Comment; // Safe: findIndex answered a valid index.
        const updated: Comment = {
          ...current,
          ...(patchBody.body !== undefined ? { body: patchBody.body } : {}),
          ...(patchBody.status !== undefined ? { status: patchBody.status } : {}),
        };
        const comments = state.comments.map((comment, position) => (position === index ? updated : comment));
        await writeStateAndMirror(slug, read, { ...state, comments }, { updated: nowIso });
        return updated;
      });
      hub?.emit({ slug, kind: 'comments' });
      return result;
    },

    async deleteComment(slug, id) {
      const nowIso = now().toISOString();
      await withLock(slug, async () => {
        const read = await readSettled(slug);
        const state = read.record.state;
        const comments = state.comments.filter((comment) => comment.id !== id);
        if (comments.length === state.comments.length) throw new ApiError('not-found', 'That comment does not exist.');
        await writeStateAndMirror(slug, read, { ...state, comments }, { updated: nowIso });
      });
      hub?.emit({ slug, kind: 'comments' });
    },

    async markSent(slug, ids, version) {
      const nowIso = now().toISOString();
      const marked = await withLock(slug, async () => {
        const read = await readSettled(slug);
        const state = read.record.state;
        const wanted = new Set(ids);
        const found: Comment[] = [];
        const comments = state.comments.map((comment) => {
          if (!wanted.has(comment.id)) return comment;
          const sent: Comment = { ...comment, status: 'sent', sentAt: nowIso, sentVersion: version };
          found.push(sent);
          return sent;
        });
        if (found.length > 0) await writeStateAndMirror(slug, read, { ...state, comments }, { updated: nowIso });
        return found;
      });
      if (marked.length > 0) hub?.emit({ slug, kind: 'comments' });
      return marked;
    },

    onCreate(hook) {
      hooks.add(hook);
      return () => hooks.delete(hook);
    },

    // Phase 2.5 §2.7: the system fields are service-owned and never mirrored, so only state.json is
    // written (no design.json write, no `design` event, nothing for the watcher to echo).
    async updateSystemState(slug, mutate) {
      return withLock(slug, async () => {
        const read = await readSettled(slug);
        const next = mutate(read.record.state);
        if (next === null) return read.record.state;
        const state = normalizeServiceState(JSON.parse(JSON.stringify(next)));
        // Unreachable for a state built from a read one; kept so a bad mutate can never write a broken file.
        if (state === null) throw new ApiError('internal', 'Design Chamber could not record the design system for this design.');
        await writeState(read.record.path, state);
        summaryCache.delete(slug);
        return state;
      });
    },

    // Phase 2 §5.1: the screen list is an agent field the service writes only for a user's
    // screen action, through the same merge as the mirror (comments, kind and every service
    // field re-merged from state.json, so a screen write never drops a comment). state.json is
    // written only when a provisional design.json is being adopted on this read (P2).
    async writeScreens(slug, expectStamp, mutate, writeHooks, viewports) {
      const nowIso = now().toISOString();
      return withLock(slug, async () => {
        const disk = await readInternal(slug);
        if (disk.designText === null) throw new ApiError('invalid', NO_DESIGN_JSON_MESSAGE);
        if (disk.raw === null) throw new ApiError('invalid', DESIGN_JSON_UNREADABLE_MESSAGE);
        const state = resolveState(slug, disk, false);
        const read = withState(disk, state);
        if (state.kind !== 'canvas') throw new ApiError('invalid', PAGE_HAS_NO_SCREENS_MESSAGE);
        if (!disk.stateFromDisk || state !== disk.record.state) await writeState(read.record.path, state);
        /** The stamp of the attempt that was written (each attempt recomputes it). */
        const last: { stamp: string | null } = { stamp: null };
        const bytes = await replaceDesignJson(
          slug,
          read,
          (text, raw) => {
            // Every attempt re-checks the stamp: a list the agent changed meanwhile is stale, an
            // unchanged one re-applies to the fresh file.
            if (text === null) throw new ApiError('invalid', NO_DESIGN_JSON_MESSAGE);
            if (raw === null) throw new ApiError('invalid', DESIGN_JSON_UNREADABLE_MESSAGE);
            if (screensStampOf(raw) !== expectStamp) throw new ApiError('stale', SCREEN_LIST_STALE_MESSAGE);
            const merged = mergeServiceFields(raw, state, { screens: mutate(raw.screens), updated: nowIso, ...(viewports !== undefined ? { viewports: viewports(raw.viewports) } : {}) });
            last.stamp = screensStampOf(merged);
            return serializeJson(merged);
          },
          { onGiveUp: 'throw', ...(writeHooks?.beforeRename ? { beforeRename: writeHooks.beforeRename } : {}) },
        );
        // Unreachable: the attempt never answers null and a give-up throws; kept so a future change cannot claim a write.
        if (bytes === null || last.stamp === null) throw new ApiError('conflict', DESIGN_JSON_BUSY_MESSAGE);
        return { stamp: last.stamp, bytes };
      });
    },

    // Phase 2 §6.2: comments moved between screens (keep-direction and its undo). `ids` limits a
    // move to those comments, so an undo moves back exactly what the keep moved. Through the
    // normal state.json + mirror write; `bytes` is the mirror written, or null when it was skipped.
    async moveComments(slug, moves, writeHooks) {
      const nowIso = now().toISOString();
      const result = await withLock(slug, async () => {
        const read = await readSettled(slug);
        const { state } = read.record;
        const moved: { id: string; from: string; to: string }[] = [];
        const comments = state.comments.map((comment) => {
          const move = moves.find((one) => one.from === comment.screen && (one.ids === undefined || one.ids.includes(comment.id)));
          if (move === undefined || move.to === move.from) return comment;
          moved.push({ id: comment.id, from: move.from, to: move.to });
          return { ...comment, screen: move.to };
        });
        if (moved.length === 0) return { moved, bytes: null };
        const bytes = await writeStateAndMirror(slug, read, { ...state, comments }, { updated: nowIso }, writeHooks?.beforeRename);
        return { moved, bytes };
      });
      if (result.moved.length > 0) hub?.emit({ slug, kind: 'comments', origin: 'user' });
      return result;
    },

    reconcile,
  };
  return store;
};

/**
 * Move an item folder (already contained, its class checked) to `<root>/.trash/<slug>-<yyyymmddhhmmss>`, with a
 * `-2`, `-3` suffix when that name is taken. One folder move, nothing copied or deleted. Answers the new path.
 * A designs folder that refuses the move answers `bad-path` with the folder sentence, never a 500.
 */
export const moveToTrash = async (root: string, slug: string, dir: string, at: Date): Promise<string> => {
  const trashRoot = await resolveInside(root, ['.trash']);
  const stamp = timestampOf(at);
  let target = path.join(trashRoot, `${slug}-${stamp}`);
  try {
    await mkdir(trashRoot, { recursive: true });
    for (let suffix = 2; await exists(target); suffix += 1) target = path.join(trashRoot, `${slug}-${stamp}-${suffix}`);
    await rename(dir, target);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') throw new ApiError('bad-path', folderErrorSentence(error, root));
    throw error;
  }
  return target;
};

/** The state without the provisional flag (P4). */
const finalOf = (state: ServiceState): ServiceState => {
  if (state.provisional !== true) return state;
  const next: ServiceState = { ...state };
  delete next.provisional;
  return next;
};

const exists = async (target: string): Promise<boolean> => {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
};

/** First non-empty line of a brief, or null — the fallback title of a design created without one. */
const firstLineOf = (brief: string): string | null => {
  const line = brief
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .find((entry) => entry.length > 0);
  return line === undefined || line === '' ? null : line.slice(0, TITLE_MAX);
};
