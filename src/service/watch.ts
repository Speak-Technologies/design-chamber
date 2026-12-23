// The designs-root watcher (docs/SPEC.md §9.4, §4.8) — a generalisation of design-canvas
// `service/screens-watch.ts`: an `fs.watch(root, { recursive: true })` fast path PLUS a 3 s
// stat-poll backstop, because OneDrive/network roots drop watch events (SPEC §16). On Linux
// the fast path is folder-watch.ts (one plain watch per folder) instead of Node's recursive
// mode. Events debounce 250 ms per slug, then land on the change hub as `added` / `removed` /
// `design` (design.json) / `files` (anything else, with relative paths).
//
// Ignored: every dot-path — root-level `.trash`/`.exports`, per-design `.chamber/`,
// `.versions/`, `.thumb.png` and the store's dot-prefixed tmp files — so the service's own
// writes never echo back as agent changes (together with the byte-equal merge skip in
// store.ts, that closes the watch loop). Hand edits write real design files, so those are told
// apart by bytes instead: a file now holding exactly what the service last wrote there is the
// edit's echo and is dropped from the batch (`selfWrites`, Phase 2 §2.6).
//
// File classes (Phase 3 AD-8, `src/shared/design-files.ts`): `handoff/**` is Design Chamber's own
// bundle and is ignored like the dot folders (not fingerprinted either); `references/**` is the
// design's input material and reaches the hub as one `references` event, never inside `files`,
// so it is never agent writing, a thumbnail, a version or a check.
// A data page's `incoming/**` is the agent's drop box (Phase 5 T17): it leaves the batch too and reaches only the
// `onIncoming` listeners, because rows arriving are not agent writing. Any other item keeps its `incoming/` as files.
//
// Loose HTML files directly in the root (agent-guidance spec §3.5) are not designs, but the
// panel offers to import them: a root-level `*.html`/`*.htm` event schedules a root rescan, and
// a change in the sorted list of loose names emits one `{ slug: null, kind: 'loose' }`.
//
// The 3 s poll is a backstop, not the main path. While the live watcher is healthy it
// fingerprints only a rotating tenth of the designs per tick (a full pass in about 30 s, so a
// change the watcher silently dropped on OneDrive/network still shows). With no watcher, or on
// a poll-only root, every design gets the cheap fingerprint each tick (design.json, index.html,
// screens, top-level files: changes within 3 s) and the nested walk of `assets/**` rotates
// through the designs the same way (every design's nested files re-checked within about 30 s):
// walking 300 files in each of 300 designs every 3 s cost over a second of CPU per tick.
// A tick never starts while the previous one is still running (slow SMB shares).
//
// Quiet mode (pace.ts) slows the poll with `setPollMs`; fs.watch is left alone. A rotating tenth
// per slow tick would take ten of them to reach a dropped change, so a poll slower than the one the
// watcher started with looks at every design (the cheap fingerprint, nested walk still rotating).
//
// Design systems (Phase 2.5 AD-1, technical design §5.1) live in `<root>/_systems/<id>/`. `_systems`
// fails the slug pattern, so the design branch never sees it; a branch of its own mirrors the
// design one: `added` / `removed` per system folder (a real folder, not a link, whose name passes
// SYSTEM_ID_PATTERN), `files` for content changes and `checks` for `.chamber/check.json`, all as
// `{ slug: null, kind: 'system', system, systemChange }` events. Its echo filter uses the
// self-writes key `_systems/<id>` (never a slug, so the two cannot collide), and the poll sweeps
// systems in the same rotating slice, after the designs.
//
// A root change (settings) restarts the watcher on the new root and emits one `root` event;
// files are never moved (§9.2). A broken fs.watch degrades to poll-only and is retried; one
// that cannot work on this root — recursive watching unsupported, or Linux's inotify watch
// limit reached (ENOSPC: every folder is a separate inotify watch there) — is logged once and not
// retried until the root changes: the poll backstop alone keeps the list live. It never kills
// the service and never reaches the user.

import { watch as fsWatch, type FSWatcher } from 'node:fs';
import { lstat, readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { designFileClass, INCOMING_DIR } from '../shared/design-files.ts';
import { SYSTEM_ID_PATTERN, WATCH_DEBOUNCE_MS, WATCH_POLL_MS } from '../shared/limits.ts';
import { SYSTEMS_DIR } from '../shared/system-json.ts';
import type { SystemChangeKind } from '../shared/types.ts';
import type { ChangeEmit, ChangeHub, Logger, SelfWrites, SettingsStore } from './context.ts';
import { linuxRecursiveWatch } from './folder-watch.ts';
import { isLooseHtmlName } from './loose.ts';
import { foldsCase, isAtomicTempName, isSlug, readChamberText } from './paths.ts';
import { classifyDir, isDirectory } from './root.ts';
import { parseImportedFrom } from './store.ts';

/** Top-level files whose mtime/size the poll backstop fingerprints (SPEC §9.4). */
const TRACKED_TOP_FILES = ['design.json', 'index.html', 'DESIGN.md', 'tokens.css'] as const;

/** A fresh design's state.json is a few hundred bytes; a larger one is not read to answer `importedFrom`. */
const IMPORTED_STATE_READ_MAX = 1024 * 1024;

/**
 * True when the folder's state.json says Design Chamber copied it from a Files row (native-extras
 * §3.3): the service filled the folder itself, so its first `added` is not the agent starting to
 * write. state.json is written before anything else in the folder, so this holds however early the
 * folder is seen. Only a yes or no comes out of the file; anything unreadable is no.
 */
export const isImportedFolder = async (dir: string): Promise<boolean> => {
  // Only a plain state.json in a real `.chamber`: one read through a link (another design's) says nothing about this one.
  const text = await readChamberText(dir, 'state.json', IMPORTED_STATE_READ_MAX);
  if (text === null) return false;
  try {
    const raw: unknown = JSON.parse(text);
    return typeof raw === 'object' && raw !== null && parseImportedFrom((raw as { importedFrom?: unknown }).importedFrom) !== null; // Safe cast: an object, just checked.
  } catch {
    return false;
  }
};

/** True when artifact-state.json says a person made this item by hand. Unreadable or anything else is no. */
const isMadeByHand = async (dir: string): Promise<boolean> => {
  const text = await readChamberText(dir, 'artifact-state.json', IMPORTED_STATE_READ_MAX);
  if (text === null) return false;
  try {
    const raw: unknown = JSON.parse(text);
    return typeof raw === 'object' && raw !== null && (raw as { byHand?: unknown }).byHand === true; // Safe cast: an object, just checked.
  } catch {
    return false;
  }
};

/** `<design>/.chamber/check.json`, written by the check CLI or the service's own run: a `checks` event, not a `files` one. */
const CHECK_REPORT = '.chamber/check.json';

/** Entries the nested walk of one fingerprint may add (everything under the top-level folders); top-level files and folders are always keyed. */
export const FINGERPRINT_ENTRIES_MAX = 256;
/** Folder levels a fingerprint lists below the design folder (`assets/` is level 1). */
const FINGERPRINT_DEPTH_MAX = 6;
/** Poll ticks for the rotating sweep to pass over every design while the live watcher is healthy (about 30 s at 3 s). */
const SWEEP_TICKS = 10;

export type Fingerprint = Map<string, string>;

const fingerprintEntry = (info: { mtimeMs: number; size: number } | null): string | null =>
  info === null ? null : `${info.mtimeMs}:${info.size}`;

const byName = (a: { name: string }, b: { name: string }): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/**
 * Cheap per-design stat set: tracked top files, every screens/*.html, the assets/ mtime, extra
 * top-level files by `mtime:size`, and a capped depth-first walk of the other top-level folders
 * (`assets` first, then by name, names sorted per folder: readdir order differs by platform and an
 * unsorted walk would move the cap boundary and invent changes). Dot names and symlinks are
 * skipped, so a link to `/` cannot send the poll across the disk; once `budget` entries are used
 * the walk stops and a `<dir>/…` marker is recorded. With `nested` false the walk is skipped
 * (the cheap, per-tick form); `carryNested` fills those keys in from the last full one. The design
 * folder's own mtime is not used:
 * the service's dot writes in it (`.thumb.png` publish, design.json tmp files) would read as
 * content changes.
 */
export const takeFingerprint = async (dir: string, budget: number = FINGERPRINT_ENTRIES_MAX, nested = true): Promise<Fingerprint> => {
  const fingerprint: Fingerprint = new Map();
  for (const name of TRACKED_TOP_FILES) {
    const info = await stat(path.join(dir, name)).catch(() => null);
    if (info?.isFile()) fingerprint.set(name, fingerprintEntry(info) ?? '');
  }
  const screensDir = path.join(dir, 'screens');
  for (const entry of await readdir(screensDir, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isFile() || !entry.name.endsWith('.html')) continue;
    const info = await stat(path.join(screensDir, entry.name)).catch(() => null);
    if (info !== null) fingerprint.set(`screens/${entry.name}`, fingerprintEntry(info) ?? '');
  }
  // The one `.chamber/` file that is news to the UI: a finished design check.
  const checkReport = await stat(path.join(dir, CHECK_REPORT)).catch(() => null);
  if (checkReport?.isFile()) fingerprint.set(CHECK_REPORT, fingerprintEntry(checkReport) ?? '');
  const assets = await stat(path.join(dir, 'assets')).catch(() => null);
  if (assets?.isDirectory()) fingerprint.set('assets/', `${assets.mtimeMs}:dir`);

  // Every top-level file and folder is keyed first and outside the walk budget, so the cheap form
  // (`nested` false) and the full one always agree on them. If the walk's budget gated these keys,
  // a design past the cap would flip `fonts/` in and out between the two forms and read as changed.
  // `handoff/` is Design Chamber's own bundle (AD-8): not keyed, so its pictures never use the budget.
  const caseFolds = foldsCase();
  const top = (await readdir(dir, { withFileTypes: true }).catch(() => []))
    .filter((entry) => !entry.name.startsWith('.') && entry.name !== 'screens' && !isAtomicTempName(entry.name) && designFileClass(entry.name, caseFolds) !== 'handoff')
    .sort(byName);
  for (const entry of top) {
    if (!entry.isFile() || fingerprint.has(entry.name)) continue;
    const info = await stat(path.join(dir, entry.name)).catch(() => null);
    if (info !== null) fingerprint.set(entry.name, fingerprintEntry(info) ?? '');
  }
  // `incoming/` is walked last, so a drop box full of files can't use up the budget of the page's own folders.
  const place = (name: string): number => (name === 'assets' ? 0 : name.toLowerCase() === INCOMING_DIR ? 2 : 1);
  const folders = top.filter((entry) => entry.isDirectory() && !entry.isSymbolicLink()).sort((a, b) => place(a.name) - place(b.name) || byName(a, b));
  // `assets/` already has its mtime key; the others get a presence key like a walked folder does.
  for (const entry of folders) if (entry.name !== 'assets') fingerprint.set(`${entry.name}/`, 'dir');
  if (!nested) return fingerprint;

  let left = budget;
  /** Spend one walk entry; false (and the `<topDir>/…` marker) once the budget is gone. */
  const spend = (topDir: string): boolean => {
    if (left > 0) {
      left -= 1;
      return true;
    }
    fingerprint.set(`${topDir}/…`, 'truncated');
    return false;
  };

  /** Depth-first, sorted. Answers false when the budget ran out (the caller stops everything). */
  const walk = async (absDir: string, relDir: string, topDir: string, depth: number): Promise<boolean> => {
    const entries = (await readdir(absDir, { withFileTypes: true }).catch(() => [])).filter((entry) => !entry.name.startsWith('.') && !isAtomicTempName(entry.name)).sort(byName);
    for (const entry of entries) {
      const rel = `${relDir}/${entry.name}`;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!spend(topDir)) return false;
        fingerprint.set(`${rel}/`, 'dir');
        if (depth < FINGERPRINT_DEPTH_MAX && !(await walk(path.join(absDir, entry.name), rel, topDir, depth + 1))) return false;
      } else if (entry.isFile()) {
        if (!spend(topDir)) return false;
        const info = await stat(path.join(absDir, entry.name)).catch(() => null);
        if (info !== null) fingerprint.set(rel, fingerprintEntry(info) ?? '');
      }
    }
    return true;
  };

  for (const entry of folders) {
    if (!(await walk(path.join(dir, entry.name), entry.name, entry.name, 1))) return fingerprint;
  }
  return fingerprint;
};

/** A key from inside a folder (`assets/a.png`, `assets/img/`, `assets/…`), not a top-level one, `<top>/`, or `screens/*.html`. */
const isNestedKey = (key: string): boolean => {
  if (key.startsWith('screens/')) return false;
  const segments = key.split('/');
  return segments.length >= 3 || (segments.length === 2 && segments[1] !== '');
};

/**
 * A cheap fingerprint plus the nested keys of the last full one, for the folders that still exist,
 * so a tick that skipped the walk reports no change for files it did not look at.
 */
export const carryNested = (previous: Fingerprint | undefined, cheap: Fingerprint): Fingerprint => {
  if (previous === undefined) return cheap;
  const merged: Fingerprint = new Map(cheap);
  for (const [key, value] of previous) {
    if (isNestedKey(key) && cheap.has(`${key.slice(0, key.indexOf('/'))}/`)) merged.set(key, value);
  }
  return merged;
};

/**
 * The next `count` entries of the sorted list from `cursor`, wrapping, and where the following
 * slice starts. An empty list yields an empty slice; a cursor past a list that shrank wraps.
 */
export const sweepSlice = (sorted: readonly string[], cursor: number, count: number): { slice: string[]; next: number } => {
  const size = sorted.length;
  if (size === 0) return { slice: [], next: 0 };
  const take = Math.min(Math.max(0, Math.floor(count)), size);
  const start = ((Math.floor(cursor) % size) + size) % size;
  const slice: string[] = [];
  for (let i = 0; i < take; i += 1) slice.push(sorted[(start + i) % size] ?? '');
  return { slice, next: (start + take) % size };
};

/**
 * Take the non-design keys out of one design's batch (AD-8): `references/**` leaves it and answers
 * true (a `references` change: never agent writing, a thumbnail, a version or a check), `handoff/**`
 * leaves it silently (Design Chamber's own bundle). Folder keys (`references/`) and walk markers
 * (`references/…`) classify by their first segment like files do.
 */
export const takeReferences = (files: Set<string>, caseFolds: boolean = foldsCase()): boolean => {
  let found = false;
  for (const key of [...files]) {
    const fileClass = designFileClass(key, caseFolds);
    if (fileClass === 'references') found = true;
    if (fileClass === 'references' || fileClass === 'handoff') files.delete(key);
  }
  return found;
};

/** Take a data page's drop box out of its batch: true when there was anything of it. */
export const takeIncoming = (files: Set<string>, caseFolds: boolean = foldsCase()): boolean => {
  const found = [...files].filter((key) => {
    const first = key.split('/')[0] ?? '';
    return (caseFolds ? first.toLowerCase() : first) === INCOMING_DIR;
  });
  for (const key of found) files.delete(key);
  return found.length > 0;
};

const isDataPage = async (dir: string, slug: string): Promise<boolean> => {
  const found = await classifyDir(dir, slug).catch(() => null);
  return found?.as === 'artifact' && found.type === 'data';
};

const diffFingerprints = (previous: Fingerprint, next: Fingerprint): string[] => {
  const changed: string[] = [];
  for (const [key, value] of next) if (previous.get(key) !== value) changed.push(key);
  for (const key of previous.keys()) if (!next.has(key)) changed.push(key);
  return changed.sort();
};

export type WatcherOptions = {
  settings: SettingsStore;
  hub: ChangeHub;
  log: Logger;
  /** Default `WATCH_DEBOUNCE_MS` (250). */
  debounceMs?: number;
  /** Default `WATCH_POLL_MS` (3000). Tests inject a small value. */
  pollMs?: number;
  /** Test seam; defaults to `fs.watch` (Linux: `linuxRecursiveWatch`). */
  watchImpl?: typeof fsWatch;
  /** Ticks for the rotating sweep to cover every design while the live watcher is healthy. Default `SWEEP_TICKS` (10). */
  sweepTicks?: number;
  /** Test seam; defaults to `takeFingerprint`. `nested: false` is the cheap per-tick form. */
  fingerprint?: (dir: string, options: { nested: boolean }) => Promise<Fingerprint>;
  /**
   * The service's own writes (Phase 2 §2.6): a file whose current bytes are the ones the service
   * left there is the echo of a hand edit and is not reported. Without it every change is reported.
   */
  selfWrites?: SelfWrites;
  /**
   * The platform also tells of files written shortly BEFORE the watch began (macOS: FSEvents delivers late). Such an event
   * is not a save: the baseline holds the file as it is. Default: macOS only, so no other platform pays for the look.
   */
  tellsHistory?: boolean;
  /**
   * The guard (guard/guard.ts): the agent saved these files of an item. Undefined when it has nothing to do; else the
   * `files` event waits for it, so no view sees the agent's save before the user's edits are back. It never rejects
   * and ends within `GUARD_SETTLE_MS`.
   */
  settle?: (slug: string, files: readonly string[]) => Promise<void> | undefined;
};

export type Watcher = {
  stop(): void;
  /**
   * Settles once the current root's baseline is seeded (at startup, and again after each root
   * switch); a folder created before then is part of it, not `added`.
   */
  readonly ready: Promise<void>;
  /**
   * Run one poll tick now, after any tick under way. `all` looks at every design even while
   * fs.watch is healthy (waking from quiet mode). Rejects if the tick fails.
   */
  pollNow(options?: { all?: boolean }): Promise<void>;
  /** Change the backstop's interval; the same value again leaves the running timer alone. */
  setPollMs(ms: number): void;
  /** Called each time the backstop timer fires, so quiet mode needs no timer of its own. Returns the unsubscribe. */
  onTick(listener: () => void): () => void;
  /** Called with a data page's slug when something in its `incoming/` changed. Returns the unsubscribe. */
  onIncoming(listener: (slug: string) => void): () => void;
};

/** Pending debounced batch per slug (`ROOT_KEY` = a whole-root rescan). */
type PendingEntry = { files: Set<string>; timer: ReturnType<typeof setTimeout> };

const ROOT_KEY = '\0root';

/** Pending and fingerprint keys of systems: NUL never occurs in a slug, so no design key collides. */
const SYSTEM_KEY_PREFIX = '\0system/';
const systemKey = (id: string): string => `${SYSTEM_KEY_PREFIX}${id}`;
const systemIdOf = (key: string): string | null => (key.startsWith(SYSTEM_KEY_PREFIX) ? key.slice(SYSTEM_KEY_PREFIX.length) : null);

/** The self-writes key of a system's files (§5.1): `_systems/<id>`. */
export const systemSelfWritesKey = (id: string): string => `${SYSTEMS_DIR}/${id}`;

const isSystemId = (name: string): boolean => SYSTEM_ID_PATTERN.test(name);

/** A real folder, not a link: what makes `_systems` and `_systems/<id>` count (§2.1). */
const isRealDirectory = async (target: string): Promise<boolean> => {
  try {
    const info = await lstat(target);
    return info.isDirectory() && !info.isSymbolicLink();
  } catch {
    return false;
  }
};

/** fs.watch failures that a retry cannot fix while the root stays the same. */
const PERMANENT_WATCH_FAILURES = new Set(['ENOSPC', 'ENOSYS', 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM']);

export const isPermanentWatchFailure = (error: unknown): boolean =>
  PERMANENT_WATCH_FAILURES.has(String((error as NodeJS.ErrnoException | null)?.code ?? ''));

export const startWatcher = (options: WatcherOptions): Watcher => {
  const { settings, hub, log } = options;
  const debounceMs = options.debounceMs ?? WATCH_DEBOUNCE_MS;
  const pollMs = options.pollMs ?? WATCH_POLL_MS;
  const sweepTicks = Math.max(1, Math.floor(options.sweepTicks ?? SWEEP_TICKS));
  const fingerprint = options.fingerprint ?? ((dir: string, { nested }: { nested: boolean }) => takeFingerprint(dir, undefined, nested));
  // Linux: one plain watch per folder (folder-watch.ts) — Node's recursive watch there misses
  // writes to files that were replaced by rename.
  const watchImpl = options.watchImpl ?? (process.platform === 'linux' ? linuxRecursiveWatch : fsWatch);

  const tellsHistory = options.tellsHistory ?? process.platform === 'darwin';

  let stopped = false;
  let currentRoot = settings.root();
  /** When the current root’s watch began (the end of that millisecond: change times are finer), and every fingerprint as it was read then. */
  let began = Date.now() + 1;
  let baseline: ReadonlyMap<string, Fingerprint> = new Map();
  let watcher: FSWatcher | null = null;
  let watchErrorLogged = false;
  /** Set by a permanent failure: poll-only until the root changes. */
  let pollOnly = false;
  let knownSlugs = new Set<string>();
  /** System ids under `_systems` (the systems branch). */
  let knownSystems = new Set<string>();
  /** Sorted loose html names in the root, `/`-joined (a name never holds a `/`). */
  let knownLoose = '';
  const fingerprints = new Map<string, Fingerprint>();
  /** Where the next rotating sweep slice starts in the sorted slug list. */
  let sweepCursor = 0;
  const pending = new Map<string, PendingEntry>();
  /** The batch of each item or system that is on its way out, until it is told. */
  const flushing = new Map<string, Promise<void>>();
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  /** The backstop's interval now; `pollMs` is the active one. */
  let intervalMs = pollMs;
  const tickListeners = new Set<() => void>();
  const incomingListeners = new Set<(slug: string) => void>();

  /**
   * One batch of an item at a time. Windows tells one save several times, also in separate batches: while the first
   * waits for `settle`, the next would still read the agent's bytes and tell the same save again. After it, it reads
   * what the guard left, which is our own write and is dropped.
   */
  const inTurn = (key: string, flush: () => Promise<void>): Promise<void> => {
    const root = currentRoot;
    const before = flushing.get(key);
    // Another designs folder meanwhile: the batch was about the old one.
    const next = async (): Promise<void> => (currentRoot === root ? flush() : undefined);
    const run = before === undefined ? flush() : before.then(next, next);
    flushing.set(key, run);
    const release = (): void => {
      if (flushing.get(key) === run) flushing.delete(key);
    };
    void run.then(release, release);
    return run;
  };

  const schedule = (key: string, files: string[]): void => {
    if (stopped) return;
    const existing = pending.get(key);
    if (existing !== undefined) {
      for (const file of files) existing.files.add(file);
      return;
    }
    const entry: PendingEntry = {
      files: new Set(files),
      timer: setTimeout(() => {
        pending.delete(key);
        const batch = new Set(entry.files);
        const systemId = systemIdOf(key);
        const run = key === ROOT_KEY ? scanRoot() : inTurn(key, () => (systemId !== null ? flushSystem(systemId, batch) : flushSlug(key, batch)));
        run.catch((error) => log.warn('watch.flush-failed', { key, error: error instanceof Error ? error.message : String(error) }));
      }, debounceMs),
    };
    // Never hold the process open for a pending tick.
    entry.timer.unref?.();
    pending.set(key, entry);
  };

  /**
   * A new folder holding nothing but the service's own bytes: an item the user just made in Design Chamber (a blank
   * whiteboard). One file with other bytes is the agent's. A folder seen before its first file is judged by its state.
   */
  const isOwnFolder = async (slug: string, dir: string, print: Fingerprint): Promise<boolean> => {
    const selfWrites = options.selfWrites;
    if (selfWrites === undefined) return false;
    const files = [...print.keys()].filter((key) => !key.endsWith('/'));
    if (files.length === 0) return isMadeByHand(dir);
    for (const rel of files) if (!(await selfWrites.isEcho(slug, rel, dir))) return false;
    return true;
  };

  /** The `added` event for a folder seen for the first time; what Design Chamber made itself carries `origin: 'user'`. */
  const addedEvent = async (slug: string, dir: string, print: Fingerprint): Promise<ChangeEmit> => ({
    slug,
    kind: 'added',
    ...((await isImportedFolder(dir)) || (await isOwnFolder(slug, dir, print)) ? { origin: 'user' as const } : {}),
  });

  /** Fill knownSlugs/knownLoose/fingerprints WITHOUT emitting — used at startup and after a root switch. */
  const seedScan = async (): Promise<void> => {
    const root = currentRoot;
    const listing = await readRoot(root);
    knownSlugs = listing.slugs;
    knownLoose = listing.loose;
    knownSystems = listing.systems;
    for (const slug of knownSlugs) fingerprints.set(slug, await fingerprint(path.join(root, slug), { nested: true }));
    for (const id of knownSystems) fingerprints.set(systemKey(id), await fingerprint(systemDirOf(root, id), { nested: true }));
    if (root === currentRoot) baseline = new Map(fingerprints);
  };

  const systemDirOf = (root: string, id: string): string => path.join(root, SYSTEMS_DIR, id); // id passed SYSTEM_ID_PATTERN

  /** The system folders under `<root>/_systems` (absent, a file or a link → none). */
  const readSystems = async (root: string): Promise<Set<string>> => {
    const systemsDir = path.join(root, SYSTEMS_DIR);
    if (!(await isRealDirectory(systemsDir))) return new Set();
    const entries = await readdir(systemsDir, { withFileTypes: true }).catch(() => []);
    // A Dirent of a link is never isDirectory(), so a linked system folder is not a system.
    return new Set(entries.filter((entry) => entry.isDirectory() && isSystemId(entry.name)).map((entry) => entry.name));
  };

  /** One readdir of the root: design folders, the loose html files (regular files only, as `GET /designs` lists them), and the systems. */
  const readRoot = async (root: string): Promise<{ slugs: Set<string>; loose: string; systems: Set<string> }> => {
    const entries = await readdir(root, { withFileTypes: true }).catch(() => null);
    if (entries === null) return { slugs: new Set(), loose: '', systems: new Set() };
    return {
      systems: await readSystems(root),
      slugs: new Set(entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && isSlug(entry.name)).map((entry) => entry.name)),
      loose: entries
        .filter((entry) => entry.isFile() && isLooseHtmlName(entry.name))
        .map((entry) => entry.name)
        .sort()
        .join('/'),
    };
  };

  /** Root-level diff: slugs that appeared or vanished since the last scan, and the loose html set. */
  const scanRoot = async (): Promise<void> => {
    if (stopped) return;
    const root = currentRoot;
    const listing = await readRoot(root);
    const current = listing.slugs;
    if (listing.loose !== knownLoose) {
      knownLoose = listing.loose;
      hub.emit({ slug: null, kind: 'loose' });
    }
    for (const slug of knownSlugs) {
      if (current.has(slug)) continue;
      fingerprints.delete(slug);
      hub.emit({ slug, kind: 'removed' });
    }
    for (const slug of current) {
      if (knownSlugs.has(slug)) continue;
      const print = await fingerprint(path.join(root, slug), { nested: true });
      fingerprints.set(slug, print);
      hub.emit(await addedEvent(slug, path.join(root, slug), print));
    }
    knownSlugs = current;
    for (const id of knownSystems) {
      if (listing.systems.has(id)) continue;
      fingerprints.delete(systemKey(id));
      emitSystem(id, 'removed');
    }
    for (const id of listing.systems) {
      if (knownSystems.has(id)) continue;
      fingerprints.set(systemKey(id), await fingerprint(systemDirOf(root, id), { nested: true }));
      emitSystem(id, 'added');
    }
    knownSystems = listing.systems;
  };

  const emitSystem = (id: string, systemChange: SystemChangeKind, files?: string[]): void => {
    hub.emit({ slug: null, kind: 'system', system: id, systemChange, ...(files !== undefined ? { files } : {}) });
  };

  /**
   * E10: remove from the batch every file that now holds exactly the bytes the service itself
   * left there (the user's own write, already announced with `origin: "user"`). The entry is not
   * consumed, so a doubled Windows event or the poll backstop reading it later is dropped too. A
   * file holding other bytes is the agent's: kept, and its entry forgotten, so a later write that
   * happens to restore the user's bytes (B, then A again) is still shown.
   */
  const dropEchoes = async (owner: string, dir: string, files: Set<string>): Promise<void> => {
    const selfWrites = options.selfWrites;
    if (selfWrites === undefined) return;
    const echoed: string[] = [];
    for (const rel of [...files]) {
      if (rel === CHECK_REPORT) continue; // the check CLI's report, never a hand edit
      if (rel.endsWith('/')) continue; // a folder key: judged below, by what it holds
      if (await selfWrites.isEcho(owner, rel, dir)) {
        files.delete(rel);
        echoed.push(rel);
      } else selfWrites.forget(owner, rel);
    }
    // A folder that appeared in this batch holding only the service's own files (a page copied from a
    // Files row writes `img/a.png`) is the service's too. Deepest first, so `img/sub/` goes before `img/`.
    const folders = [...files].filter((key) => key.endsWith('/')).sort((a, b) => b.length - a.length);
    for (const folder of folders) {
      const ours = echoed.some((rel) => rel.startsWith(folder));
      const theirs = [...files].some((key) => key !== folder && key.startsWith(folder));
      if (ours && !theirs) files.delete(folder);
    }
  };

  /**
   * Take out what only tells of a write from before the watch began: the file is as the baseline has it, and nothing was
   * done to it since. The change time says so, which no tool can set back as it can the modification time. One in whole
   * seconds comes from a coarse clock and proves nothing, so that file is told.
   */
  const dropHistory = async (key: string, dir: string, files: Set<string>, now: Fingerprint): Promise<void> => {
    if (!tellsHistory) return;
    for (const rel of [...files]) {
      const value = now.get(rel);
      if (value === undefined || rel.endsWith('/') || baseline.get(key)?.get(rel) !== value) continue;
      const changed = await stat(path.join(dir, rel)).then((info) => info.ctimeMs, () => Infinity);
      if (changed < began && changed % 1000 !== 0) files.delete(rel);
    }
  };

  const flushSlug = async (slug: string, files: Set<string>): Promise<void> => {
    if (stopped) return;
    const dir = path.join(currentRoot, slug); // slug passed isSlug at schedule time or came from readSlugs
    if (!isSlug(slug) || !(await isDirectory(dir))) {
      fingerprints.delete(slug);
      if (knownSlugs.delete(slug)) hub.emit({ slug, kind: 'removed' });
      return;
    }
    if (!knownSlugs.has(slug)) {
      knownSlugs.add(slug);
      const print = await fingerprint(dir, { nested: true });
      fingerprints.set(slug, print);
      hub.emit(await addedEvent(slug, dir, print));
      return;
    }
    const previous = fingerprints.get(slug);
    const next = await fingerprint(dir, { nested: true });
    fingerprints.set(slug, next);
    // Windows' recursive watch and OneDrive drop or coalesce events: a change this batch did not
    // name is reported with it, because the fingerprint just moved past it and the poll backstop
    // would never see it again (a design.json left unreconciled, a design stuck provisional).
    if (previous !== undefined) for (const key of diffFingerprints(previous, next)) files.add(key);
    await dropHistory(slug, dir, files, next);
    const hasReferences = takeReferences(files);
    if (takeIncoming(new Set(files)) && (await isDataPage(dir, slug))) {
      takeIncoming(files);
      for (const listener of [...incomingListeners]) listener(slug);
    }
    await dropEchoes(slug, dir, files);
    const hasDesignJson = files.delete('design.json');
    const hasChecks = files.delete(CHECK_REPORT);
    const rest = [...files].sort();
    if (hasDesignJson) hub.emit({ slug, kind: 'design' });
    if (rest.length > 0) {
      const settled = options.settle?.(slug, rest);
      if (settled !== undefined) await settled;
      // Stopped, or another designs folder, while it waited.
      if (stopped || path.join(currentRoot, slug) !== dir) return;
      hub.emit({ slug, kind: 'files', files: rest });
    }
    if (hasReferences) hub.emit({ slug, kind: 'references' });
    if (hasChecks) hub.emit({ slug, kind: 'checks' });
  };

  /** `flushSlug` for a system folder (§5.1): `added` / `removed`, then `files` and `checks` changes. */
  const flushSystem = async (id: string, files: Set<string>): Promise<void> => {
    if (stopped) return;
    const key = systemKey(id);
    const dir = systemDirOf(currentRoot, id);
    if (!isSystemId(id) || !(await isRealDirectory(path.join(currentRoot, SYSTEMS_DIR))) || !(await isRealDirectory(dir))) {
      fingerprints.delete(key);
      if (knownSystems.delete(id)) emitSystem(id, 'removed');
      return;
    }
    if (!knownSystems.has(id)) {
      knownSystems.add(id);
      fingerprints.set(key, await fingerprint(dir, { nested: true }));
      emitSystem(id, 'added');
      return;
    }
    const previous = fingerprints.get(key);
    const next = await fingerprint(dir, { nested: true });
    fingerprints.set(key, next);
    if (previous !== undefined) for (const changed of diffFingerprints(previous, next)) files.add(changed);
    await dropHistory(key, dir, files, next);
    await dropEchoes(systemSelfWritesKey(id), dir, files);
    const hasChecks = files.delete(CHECK_REPORT);
    const rest = [...files].sort();
    if (rest.length > 0) emitSystem(id, 'files', rest);
    if (hasChecks) emitSystem(id, 'checks');
  };

  /** A watch event under `_systems` (`segments[0]` is `_systems`). */
  const onSystemEvent = (segments: readonly string[]): void => {
    const id = segments[1];
    if (id === undefined) {
      // `_systems` itself appeared, vanished or was replaced: the root rescan sorts it out.
      schedule(ROOT_KEY, []);
      return;
    }
    if (id.startsWith('.') || !isSystemId(id)) return; // not a system folder
    const rest = segments.slice(2);
    if (rest.length === 2 && rest.join('/') === CHECK_REPORT) {
      schedule(systemKey(id), [CHECK_REPORT]);
      return;
    }
    // .chamber/ and .versions/ are service-owned, as in a design.
    if (rest.some((segment) => segment.startsWith('.'))) return;
    if (isAtomicTempName(segments[segments.length - 1] ?? '')) return;
    schedule(systemKey(id), rest.length > 0 ? [rest.join('/')] : []);
  };

  const onWatchEvent = (filename: string | Buffer | null): void => {
    if (stopped) return;
    if (filename === null) {
      // Some platforms never name the file: rescan the root instead.
      schedule(ROOT_KEY, []);
      return;
    }
    const relative = String(filename).replace(/\\/g, '/');
    const segments = relative.split('/').filter((segment) => segment.length > 0);
    const first = segments[0];
    if (segments.length === 1 && first !== undefined && !first.startsWith('.') && /\.html?$/i.test(first)) {
      // A loose html file in the root appeared, changed or vanished: the rescan decides whether the set changed.
      schedule(ROOT_KEY, []);
      return;
    }
    if (first === SYSTEMS_DIR) {
      onSystemEvent(segments);
      return;
    }
    if (first === undefined || !isSlug(first) || first.startsWith('.')) return; // other root-level files, .trash/.exports, non-designs
    const rest = segments.slice(1);
    if (rest.length === 2 && rest.join('/') === CHECK_REPORT) {
      schedule(first, [CHECK_REPORT]);
      return;
    }
    // .chamber/, .versions/, .thumb.png and the store's .tmp files are service-owned: ignored.
    if (rest.some((segment) => segment.startsWith('.'))) return;
    // An older build's undotted temp name (`index.html.2bba59ef828e.tmp`) is service-owned too.
    if (isAtomicTempName(segments[segments.length - 1] ?? '')) return;
    // `handoff/` is Design Chamber's own bundle (AD-8): ignored, as the dot folders are.
    if (rest.length > 0 && designFileClass(rest.join('/'), foldsCase()) === 'handoff') return;
    schedule(first, rest.length > 0 ? [rest.join('/')] : []);
  };

  /** Log a watch failure once per root; a permanent one switches this root to poll-only. */
  const noteWatchFailure = (event: 'watch.degraded' | 'watch.unavailable', error: unknown): void => {
    const message = error instanceof Error ? error.message : String(error);
    if (isPermanentWatchFailure(error)) {
      if (!pollOnly) log.info('watch.poll-only', { root: currentRoot, code: (error as NodeJS.ErrnoException).code, error: message });
      pollOnly = true;
      watchErrorLogged = true;
      return;
    }
    if (!watchErrorLogged) {
      watchErrorLogged = true;
      log.warn(event, { root: currentRoot, error: message });
    }
  };

  const startFsWatch = (): void => {
    if (stopped || watcher !== null || pollOnly) return;
    try {
      watcher = watchImpl(currentRoot, { recursive: true, persistent: false }, (_event, filename) => onWatchEvent(filename));
      watcher.on('error', (error) => {
        // A broken fs.watch (EMFILE, network root) degrades to poll-only; pollTick retries
        // unless the failure is permanent (inotify limit).
        noteWatchFailure('watch.degraded', error);
        closeWatcher();
      });
    } catch (error) {
      // Root missing (retried by pollTick once it exists) or recursive watch unsupported.
      watcher = null;
      noteWatchFailure('watch.unavailable', error);
    }
  };

  const pollTick = async (all: boolean): Promise<void> => {
    if (stopped) return;
    // Judged BEFORE a restart below: a watcher that was down since the last tick missed events, and
    // a fresh one does not replay them, so this tick must look at every design.
    const healthy = watcher !== null && !pollOnly;
    const everything = all || intervalMs > pollMs;
    if (watcher === null && !pollOnly && (await isDirectory(currentRoot))) startFsWatch();
    await scanRoot();
    // A healthy live watcher reports changes itself, so an active poll only re-checks a rotating
    // slice, fully, as the net under events the platform dropped. Without one (never started, died,
    // poll-only root) every design gets the cheap fingerprint and the rotating slice also gets the
    // nested walk: that walk is what costs, and every design still gets it within `sweepTicks` ticks.
    // Designs first, then systems (their keys start with NUL, so they never mix with slugs).
    const sorted = [...[...knownSlugs].sort(), ...[...knownSystems].sort().map(systemKey)];
    const swept = sweepSlice(sorted, sweepCursor, Math.ceil(sorted.length / sweepTicks));
    sweepCursor = swept.next;
    const deep = new Set(swept.slice);
    for (const key of healthy && !everything ? swept.slice : sorted) {
      const systemId = systemIdOf(key);
      const dir = systemId === null ? path.join(currentRoot, key) : systemDirOf(currentRoot, systemId);
      const nested = deep.has(key);
      const previous = fingerprints.get(key);
      const taken = await fingerprint(dir, { nested });
      const next = nested ? taken : carryNested(previous, taken);
      fingerprints.set(key, next);
      if (previous === undefined) continue; // baseline seeded this tick
      const changed = diffFingerprints(previous, next);
      if (changed.length > 0) schedule(key, changed);
    }
  };

  const clearPending = (): void => {
    for (const entry of pending.values()) clearTimeout(entry.timer);
    pending.clear();
  };

  const closeWatcher = (): void => {
    try {
      watcher?.close();
    } catch {
      /* already closed */
    }
    watcher = null;
  };

  const unsubscribeRoot = settings.onRootChange((newRoot) => {
    // Never move files (§9.2): just re-point the watcher and tell the clients to refetch all.
    closeWatcher();
    clearPending();
    currentRoot = newRoot;
    pollOnly = false;
    watchErrorLogged = false;
    knownSlugs = new Set();
    knownSystems = new Set();
    knownLoose = '';
    fingerprints.clear();
    baseline = new Map();
    began = Date.now() + 1;
    sweepCursor = 0;
    hub.emit({ slug: null, kind: 'root' });
    startFsWatch();
    ready = seedScan().catch((error) => log.warn('watch.seed-failed', { error: error instanceof Error ? error.message : String(error) }));
  });

  startFsWatch();
  let ready = seedScan().catch((error) => log.warn('watch.seed-failed', { error: error instanceof Error ? error.message : String(error) }));

  /** The last poll asked for, until it settles. Polls run one at a time: two would both announce the same new design. */
  let polling: Promise<void> | null = null;
  const queuePoll = (all: boolean): Promise<void> => {
    const run = (polling ?? Promise.resolve()).catch(() => undefined).then(() => pollTick(all));
    polling = run;
    const release = (): void => {
      if (polling === run) polling = null;
    };
    void run.then(release, release);
    return run;
  };

  const startPollTimer = (): void => {
    if (pollTimer !== null) clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      for (const listener of [...tickListeners]) listener();
      if (polling !== null) return; // a slow share: let the running tick finish instead of stacking another
      queuePoll(false).catch((error) => log.warn('watch.poll-failed', { error: error instanceof Error ? error.message : String(error) }));
    }, intervalMs);
    pollTimer.unref?.();
  };
  startPollTimer();

  return {
    get ready() {
      return ready;
    },
    pollNow: (poll) => queuePoll(poll?.all === true),
    setPollMs(ms) {
      if (stopped || ms === intervalMs) return;
      intervalMs = ms;
      startPollTimer();
    },
    onTick(listener) {
      tickListeners.add(listener);
      return () => void tickListeners.delete(listener);
    },
    onIncoming(listener) {
      incomingListeners.add(listener);
      return () => void incomingListeners.delete(listener);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      unsubscribeRoot();
      closeWatcher();
      clearPending();
      if (pollTimer !== null) clearInterval(pollTimer);
      pollTimer = null;
    },
  };
};
