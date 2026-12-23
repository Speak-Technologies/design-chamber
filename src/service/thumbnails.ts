// Thumbnails (docs/SPEC.md §4.4, §9.5): one-shot headless Chrome/Edge screenshots — the CLI
// approach proven by spikes/thumbnail/run.mjs, no CDP — cached at `<design>/.thumb.png` with
// the render key in `<design>/.chamber/thumb.json`, served as base64 JSON (F2 img-src data:).
// Queue: concurrency 1, newest-first, deduped by slug; content events re-run debounced by
// THUMB_DEBOUNCE_MS; every run is killed after THUMB_TIMEOUT_MS; the network is blocked with
// --host-resolver-rules so thumbnails match the offline in-app render. No browser at all →
// `unavailable` → the UI falls back to live mini-frames.
//
// Work folder (profile + raw screenshot): the OS temp folder on win32/darwin; on Linux the
// design's own `.chamber/` folder. A Snap or Flatpak Chromium — including Ubuntu's
// /usr/bin/chromium-browser, a Snap wrapper — runs with a private /tmp, so a screenshot written
// to the service's temp folder never appears; the design folder is the one place such a browser
// must already reach (it reads the page from there), and `.chamber/` is ignored by the watcher,
// versions and exports. Linux headless also needs --no-sandbox when the service runs as root
// (containers); headless=new needs no display.
//
// An item of a new type with a trusted renderer (the whiteboard, phase-4-whiteboard-technical AD-21) has no HTML of
// its own: its adapter draws our own document (`renderTrusted`, checked by the adapter before it is answered), the
// same browser takes the picture at the size the render names, and the PNG and its key live only in the item's
// `.chamber/` (`ITEM_THUMB_FILE`). The key is the document's hash, so a board that draws the same is not taken again.
// Only a shipped type has an adapter (`assertKnownType`), so in a build where the type is not shipped nothing changes.

import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { lstat, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { touchesDesign } from '../shared/design-files.ts';
import { VIEWPORT_LAPTOP, screenFileOf, ENTRY_FILE } from '../shared/design-json.ts';
import { SLUG_PATTERN, THUMB_DEBOUNCE_MS, THUMB_TIMEOUT_MS, THUMB_WIDTH } from '../shared/limits.ts';
import type { ThumbnailRefreshResponse, ThumbnailResponse } from '../shared/api.ts';
import type { ThumbState, Viewport } from '../shared/types.ts';
import { ApiError } from './http.ts';
import type { ChangeHub, DesignRecord, DesignStore, Logger, RenderService, ServiceContext, SettingsStore, ThumbnailService } from './context.ts';
import { OFFLINE_NETWORK_ARGS } from './check/cdp.ts';
import { resolveBrowser as detectBrowser, type BrowserResolution } from './chrome.ts';
import { chamberFolderOf, ensureChamberFolder, foldsCase } from './paths.ts';
import { ensureRenderService } from './render-cache.ts';
import { ensureArtifactStore } from './artifacts/store.ts';
import { readLayoutFile } from './layout-file.ts';
import { overlayPng } from './check/png-stitch.ts';
import { drawingsSvg } from './drawings/picture.ts';
import { drawingFonts, drawingsDocument } from './drawings/raster.ts';
import { thumbDrawingsOf, type ThumbDrawings } from './drawings/thumbnail.ts';

export const THUMB_FILE = '.thumb.png';
const THUMB_META_FILE = path.join('.chamber', 'thumb.json');
/** A new-type item's thumbnail: inside its service folder, never beside the agent's files. */
export const ITEM_THUMB_FILE = path.join('.chamber', 'thumb.png');
/** A trusted render taller than this is cut at the bottom (a tall board shows its top). */
export const ITEM_THUMB_HEIGHT_MAX = 400;
/** A trusted render's window is never narrower or shorter than this. */
const ITEM_THUMB_SIDE_MIN = 16;
/**
 * The CSP the captured trusted document carries (the check engine serves it with `TRUSTED_DOCUMENT_CSP`; a file the
 * browser opens has no header, so it goes in as a meta tag): no script, styles inline, pictures and fonts as data: only.
 */
export const ITEM_THUMB_CSP = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'";

/**
 * The colour scheme thumbnails are captured in: the wall's sandboxed artboard frames render
 * `prefers-color-scheme: light`, and headless Chrome would otherwise follow the OS (KI-3).
 * Part of the cache identity, so PNGs captured under another scheme are taken again.
 */
const THUMB_SCHEME = 'light';
type ThumbMeta = { key: string; createdAt: string; viewport: string; scheme: string };

export type ThumbnailServiceFull = ThumbnailService & {
  /** Brand so `ensureThumbnailService` recognises an already-wired instance. */
  __dcThumbnailService?: true;
  /** Full state for GET /designs/:slug/thumbnail; enqueues a capture when the cache is stale. */
  get(slug: string): Promise<ThumbnailResponse>;
  /** Force a fresh capture; answers the state right after enqueueing. */
  refresh(slug: string): Promise<ThumbnailRefreshResponse>;
  /**
   * Start no new capture until the answered release is called (an export job is running; exports go
   * ahead of thumbnails, phase-3-technical AD-1). A capture already running finishes. Pauses nest;
   * calling a release twice is harmless.
   */
  pause(): () => void;
};

export type ThumbnailDeps = {
  store: DesignStore;
  settings: SettingsStore;
  hub: ChangeHub;
  log: Logger;
  onDispose: (fn: () => void | Promise<void>) => void;
  renders: RenderService;
  /** Injectable for tests: the browser probe (defaults to chrome.ts over the settings). */
  resolveBrowser?: () => BrowserResolution;
  /** Injectable for tests: where throwaway profiles go on win32/darwin. */
  tmpdir?: () => string;
  /** Injectable for tests: the platform rules (work folder, --no-sandbox). */
  platform?: NodeJS.Platform;
  /** Injectable for tests: whether the service runs as root (Linux containers). */
  isRoot?: () => boolean;
  /** Injectable for tests: how long one browser run may take (`THUMB_TIMEOUT_MS`). */
  captureTimeoutMs?: number;
  /** Injectable for tests: how long a browser told to stop is given before it is killed (`THUMB_KILL_GRACE_MS`). */
  killGraceMs?: number;
  /**
   * Phase 4 §A.4 Thumbnails: what a slug is before anything is read. A page or canvas goes through today's pipeline;
   * an item of a new type answers its type's thumbnail kind; an unknown item throws its 409, no folder its 404.
   * Absent: every slug is read as a design (the store refuses anything else).
   */
  itemOf?: (slug: string) => Promise<ItemOf>;
  /** Injectable for tests: how the document of a new-type item's picture is written into the work folder. */
  writeFile?: typeof writeFile;
};

type ArtifactThumbnail = 'render-html' | 'render-trusted' | 'plate' | 'none';
/** `dataPages`: the data pages whose parts it shows; a change to one draws it again. */
type DrawnItem = { html: string; width: number; height: number; dataPages?: string[] };
/** A shipped type's trusted render with no part: the thumbnail document (adapter `renderTrusted`). */
export type TrustedRender = (dir: string, signal: AbortSignal) => Promise<DrawnItem>;
export type ItemOf = { as: 'design' } | { as: 'artifact'; thumbnail: ArtifactThumbnail; dir: string; render?: TrustedRender };

/** How long a browser told to stop is given before it is killed outright (one that ignores the signal never ends). */
export const THUMB_KILL_GRACE_MS = 2_000;

const WORK_FOLDER_FAILED = 'Design Chamber could not create a work folder for the thumbnail.';
const SAVE_FAILED = 'Design Chamber could not save the thumbnail.';
const NO_BROWSER_MESSAGE = 'No Chrome, Edge or Chromium browser was found; the list shows live previews instead.';
const ITEM_RENDER_FAILED = "Design Chamber couldn't draw this item's picture.";

/** The trusted document with its CSP as the first thing in its head (a document without a head is refused). */
export const withThumbCsp = (html: string): string | null => {
  const at = html.indexOf('<head>');
  if (at === -1) return null;
  const end = at + '<head>'.length;
  return `${html.slice(0, end)}<meta http-equiv="Content-Security-Policy" content="${ITEM_THUMB_CSP}">${html.slice(end)}`;
};

/**
 * The answer for a new-type item that is not drawn here: `plate` and `none` never render, and `render-html` or a
 * `render-trusted` type without a renderer shows its type's plate. Nothing is captured or written for these.
 */
export const itemThumbnailAnswer = (thumbnail: ArtifactThumbnail): ThumbnailResponse =>
  thumbnail === 'render-trusted' || thumbnail === 'render-html'
    ? { state: 'unavailable', key: null, message: "Design Chamber can't picture this type yet." }
    : { state: 'unavailable', key: null, message: 'This type shows no picture.' };

const WORK_PREFIX = 'dc-thumb-';
/** A work folder this old in a design's `.chamber/` was left by a killed service: removed. */
const STALE_WORK_MS = 10 * 60_000;

/** Where a capture's throwaway work folder goes (see the header: Snap/Flatpak private /tmp). */
export const thumbWorkParent = (platform: NodeJS.Platform, designDir: string, tmpdir: string): string =>
  platform === 'win32' || platform === 'darwin' ? tmpdir : path.join(designDir, '.chamber');

export type CaptureArgsInput = {
  workDir: string;
  out: string;
  viewport: Viewport;
  scale: number;
  url: string;
  platform: NodeJS.Platform;
  isRoot: boolean;
};

/** The one-shot headless command line (SPEC §9.5, spike args + offline resolver rules). */
export const captureArgs = (input: CaptureArgsInput): string[] => [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  '--hide-scrollbars',
  '--mute-audio',
  '--use-mock-keychain', // macOS: no Keychain prompt from a Homebrew Chromium (as the check browser)
  // Chromium refuses to start its sandbox as root; only then is it switched off.
  ...(input.platform === 'linux' && input.isRoot ? ['--no-sandbox'] : []),
  `--user-data-dir=${path.join(input.workDir, 'profile')}`,
  `--window-size=${input.viewport.width},${input.viewport.height}`,
  `--force-device-scale-factor=${input.scale}`,
  '--virtual-time-budget=1500',
  '--blink-settings=preferredColorScheme=1', // 1 = light (Blink's enum: 0 dark, 1 light)
  `--screenshot=${input.out}`,
  ...OFFLINE_NETWORK_ARGS,
  input.url,
];

/**
 * Remove work folders a killed run left in `parent` (only folders starting with `prefix`, or whose
 * whole name matches it when it is a pattern; only old ones; never a link). Shared with the check
 * engine (`dc-check-`) and the URL capture's startup sweep.
 */
export const removeStaleWorkDirs = async (parent: string, prefix: string | RegExp): Promise<void> => {
  const entries = await readdir(parent, { withFileTypes: true }).catch(() => []);
  const cutoff = Date.now() - STALE_WORK_MS;
  for (const entry of entries) {
    if (!entry.isDirectory() || !(typeof prefix === 'string' ? entry.name.startsWith(prefix) : prefix.test(entry.name))) continue;
    const target = path.join(parent, entry.name);
    const info = await stat(target).catch(() => null);
    if (info !== null && info.mtimeMs < cutoff) await rm(target, { recursive: true, force: true }).catch(() => undefined);
  }
};

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Width/height from the IHDR chunk, or null when this is not a PNG we understand. */
export const pngSize = (png: Buffer): { width: number; height: number } | null => {
  if (png.length < 24 || !png.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
};

const parseThumbMeta = (text: string): ThumbMeta | null => {
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null) return null;
    const record = value as Record<string, unknown>;
    if (typeof record.key !== 'string' || typeof record.createdAt !== 'string' || typeof record.viewport !== 'string') return null;
    if (record.scheme !== THUMB_SCHEME) return null;
    return { key: record.key, createdAt: record.createdAt, viewport: record.viewport, scheme: record.scheme };
  } catch {
    return null;
  }
};

/** The artboard the user picked with Set as thumbnail (Phase 4, layout.json `thumbnail`). */
export type ThumbChoice = { screen: string; viewport: Viewport };

/**
 * The user's thumbnail choice when it still names a listed, written screen at one of its viewports;
 * null otherwise (the default thumbnail, as today). Pure.
 */
export const thumbnailChoiceOf = (record: Pick<DesignRecord, 'design' | 'files'>, chosen: string | null | undefined): ThumbChoice | null => {
  if (record.design.kind !== 'canvas' || typeof chosen !== 'string') return null;
  const at = chosen.lastIndexOf('@');
  if (at < 1) return null;
  const screen = record.design.screens.find((one) => one.id === chosen.slice(0, at));
  const viewport = record.design.viewports.find((one) => one.id === chosen.slice(at + 1));
  if (screen === undefined || viewport === undefined || record.files.screens[screen.id]?.exists !== true) return null;
  if (screen.viewports !== undefined && !screen.viewports.includes(viewport.id)) return null;
  return { screen: screen.id, viewport };
};

/** The choice read from the design's layout.json (null when there is none or it cannot be read). */
const readThumbChoice = async (record: DesignRecord): Promise<ThumbChoice | null> => {
  if (record.design.kind !== 'canvas') return null;
  const file = await readLayoutFile(record.path).catch(() => null);
  if (file?.kind !== 'read' || file.parsed.state !== 'ok') return null;
  return thumbnailChoiceOf(record, file.parsed.layout.thumbnail);
};

/** The file to capture: the chosen screen, else the page entry, or the first screen with a file (SPEC §9.5). */
const captureSourceOf = (record: DesignRecord, choice: ThumbChoice | null): string | null => {
  if (choice !== null) return screenFileOf(choice.screen);
  if (record.design.kind === 'page') {
    return record.files.entry?.exists ? ENTRY_FILE : null;
  }
  for (const screen of record.design.screens) {
    if (record.files.screens[screen.id]?.exists) return screenFileOf(screen.id);
  }
  return null;
};

const viewportOf = (record: DesignRecord, choice: ThumbChoice | null): Viewport => choice?.viewport ?? record.design.viewports[0] ?? { ...VIEWPORT_LAPTOP };

export const createThumbnailService = (deps: ThumbnailDeps): ThumbnailServiceFull => {
  const { store, settings, hub, log, renders } = deps;
  const resolveBrowser = deps.resolveBrowser ?? (() => detectBrowser(settings.read()));
  const tmp = deps.tmpdir ?? (() => os.tmpdir());
  const platform = deps.platform ?? process.platform;
  const isRoot = deps.isRoot ?? (() => process.getuid?.() === 0);
  const captureTimeoutMs = deps.captureTimeoutMs ?? THUMB_TIMEOUT_MS;
  const killGraceMs = deps.killGraceMs ?? THUMB_KILL_GRACE_MS;

  // Browser probe cache (peek is synchronous and runs per list row).
  let browserCache: { at: number; resolution: BrowserResolution } | null = null;
  const browser = (): BrowserResolution => {
    const now = Date.now();
    if (browserCache && now - browserCache.at < 30_000) return browserCache.resolution;
    const resolution = resolveBrowser();
    browserCache = { at: now, resolution };
    return resolution;
  };

  type MemoryState = { state: ThumbState; key: string | null; message?: string; width?: number; height?: number };
  const memory = new Map<string, MemoryState>();
  /** The data pages each board's picture shows, as last drawn. */
  const dataPagesOf = new Map<string, ReadonlySet<string>>();
  /** Items drawn in this run, so the picture on disk was checked. Not read from `memory`: the library's list fills that in (`peek`). */
  const checkedItems = new Set<string>();

  // Queue: newest-first, deduped by slug, one job at a time.
  const queue: string[] = [];
  const queued = new Set<string>();
  let running: string | null = null;
  let runningChild: ChildProcess | null = null;
  let disposed = false;
  let pauses = 0;

  const kick = (): void => {
    if (disposed || running !== null || pauses > 0) return;
    const slug = queue.shift();
    if (slug === undefined) return;
    queued.delete(slug);
    running = slug;
    runJob(slug)
      .catch((error: unknown) => log.warn('thumbnail.job-failed', { slug, error: error instanceof Error ? error.message : String(error) }))
      .finally(() => {
        running = null;
        kick();
      });
  };

  const schedule = (slug: string): void => {
    if (disposed || queued.has(slug) || running === slug) return;
    queued.add(slug);
    queue.unshift(slug); // newest first
    kick();
  };

  /** The render key of a design's default view; null with a memory state when it cannot render. */
  /** The thumbnail's key: the render key of what it shows, and the chosen artboard when the user picked one (so a new choice redraws). */
  const renderKeyOf = async (slug: string, choice: ThumbChoice | null = null): Promise<string | null> => {
    try {
      const meta = await renders.render(slug, choice === null ? {} : { screen: choice.screen });
      return choice === null ? meta.key : createHash('sha256').update(`${meta.key}\n${choice.screen}@${choice.viewport.id}`).digest('hex');
    } catch (error) {
      if (error instanceof ApiError && error.code === 'no-html') {
        memory.set(slug, { state: 'unavailable', key: null, message: 'There is no HTML to capture yet.' });
        return null;
      }
      if (error instanceof ApiError && error.code === 'too-large') {
        memory.set(slug, { state: 'failed', key: null, message: 'This design is too large for a thumbnail.' });
        return null;
      }
      throw error;
    }
  };

  /** A design's thumbnail choice, key and what the user drew over it; the key changes when the drawings there do. */
  const designKeyOf = async (slug: string, record: DesignRecord): Promise<{ choice: ThumbChoice | null; drawn: ThumbDrawings | null; key: string | null }> => {
    const choice = await readThumbChoice(record);
    const rendered = await renderKeyOf(slug, choice);
    if (rendered === null) return { choice, drawn: null, key: null };
    const screen = choice?.screen ?? record.design.screens.find((one) => record.files.screens[one.id]?.exists)?.id;
    const drawn = screen === undefined ? null : await thumbDrawingsOf(record.path, record.design, screen, viewportOf(record, choice));
    return { choice, drawn, key: drawn === null ? rendered : createHash('sha256').update(`${rendered}\n${drawn.key}`).digest('hex') };
  };

  /**
   * The screen's picture with the drawings over it: a second, see-through shot of them at the same size, laid on top.
   * When it can't be made the screen alone is kept, and the log says so.
   */
  const withDrawings = async (slug: string, png: Buffer, drawn: ThumbDrawings, work: string, browserPath: string, shot: Omit<CaptureArgsInput, 'out' | 'url'>): Promise<Buffer> => {
    try {
      const page = path.join(work, 'drawings.html');
      const out = path.join(work, 'drawings.png');
      // Their words are the file's own: the page gets the CSP every thumbnail document does.
      const html = withThumbCsp(drawingsDocument(drawingsSvg(drawn.drawings, await drawingFonts(), { scale: 1, region: drawn.region })));
      if (html === null) throw new Error('The drawings page has no head.');
      await (deps.writeFile ?? writeFile)(page, html);
      const args = captureArgs({ ...shot, out, url: pathToFileURL(page).href });
      await runBrowser(slug, browserPath, ['--default-background-color=00000000', ...args]);
      return overlayPng(png, await readFile(out));
    } catch (error) {
      log.warn('thumbnail.drawings-failed', { slug, error: error instanceof Error ? error.message : String(error) });
      return png;
    }
  };

  /**
   * A new-type item's `.chamber/`, as the service may use it: 'folder', 'absent', or 'refused' when it is a link or not
   * a folder. The agent can put a link there, to a folder outside the designs root or to another item, and nothing is
   * read or written through it (as `writeArtifactState` and the board's facts refuse it).
   */
  const itemChamber = chamberFolderOf;

  /** `.chamber/` of a design or item, made when it is not there (never recursively); throws when it is a link or not a folder. */
  const ensureChamber = ensureChamberFolder;

  /** A file in an item's `.chamber/`, only when both are what the service made: a real folder and a plain file. */
  const readItemFile = async (dir: string, rel: string): Promise<Buffer | null> => {
    if ((await itemChamber(dir)) !== 'folder') return null;
    const file = path.join(dir, rel);
    const info = await lstat(file).catch(() => null);
    if (info === null || !info.isFile()) return null;
    return readFile(file).catch(() => null);
  };

  const readItemMeta = async (dir: string): Promise<ThumbMeta | null> => {
    const bytes = await readItemFile(dir, THUMB_META_FILE);
    return bytes === null ? null : parseThumbMeta(bytes.toString('utf8'));
  };

  /** The picture of a new-type item when it is on disk under `key`, never through a link. */
  const itemReadyResponse = async (slug: string, dir: string, key: string): Promise<ThumbnailResponse | null> => {
    const meta = await readItemMeta(dir);
    if (meta?.key !== key) return null;
    const png = await readItemFile(dir, ITEM_THUMB_FILE);
    const size = png === null ? null : pngSize(png);
    if (png === null || size === null) return null;
    memory.set(slug, { state: 'ready', key, ...size });
    return { state: 'ready', key, png: png.toString('base64'), width: size.width, height: size.height };
  };

  /**
   * The picture of a design (page or canvas) when it is on disk under `key`: its key from a real `.chamber/` and its
   * `.thumb.png` beside `design.json`, both only as plain files, never read through a link.
   */
  const readyResponse = async (slug: string, designDir: string, key: string): Promise<ThumbnailResponse | null> => {
    const meta = await readItemMeta(designDir);
    if (meta?.key !== key) return null;
    const file = path.join(designDir, THUMB_FILE);
    const info = await lstat(file).catch(() => null);
    if (info === null || !info.isFile()) return null;
    const png = await readFile(file).catch(() => null);
    const size = png === null ? null : pngSize(png);
    if (png === null || size === null) return null;
    memory.set(slug, { state: 'ready', key, ...size });
    return { state: 'ready', key, png: png.toString('base64'), width: size.width, height: size.height };
  };

  /** Tells a browser to stop, and kills it when it has not gone after the grace. Resolves when it is gone. */
  const stopBrowser = (child: ChildProcess): Promise<void> =>
    new Promise<void>((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) {
        resolve();
        return;
      }
      const hard = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // Already gone.
        }
      }, killGraceMs);
      child.once('exit', () => {
        clearTimeout(hard);
        resolve();
      });
      child.kill();
    });

  /** One headless run, stopped after `THUMB_TIMEOUT_MS` and killed when it does not stop. */
  const runBrowser = (slug: string, browserPath: string, args: string[]): Promise<{ code: number | null; timedOut: boolean }> =>
    new Promise<{ code: number | null; timedOut: boolean }>((resolve) => {
      const child = spawn(browserPath, args, { stdio: 'ignore' });
      runningChild = child;
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        void stopBrowser(child);
      }, captureTimeoutMs);
      child.on('error', (error) => {
        clearTimeout(timer);
        runningChild = null;
        log.warn('thumbnail.spawn-failed', { slug, error: error.message });
        resolve({ code: null, timedOut });
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        runningChild = null;
        resolve({ code, timedOut });
      });
    });

  const capture = async (slug: string, record: DesignRecord, key: string, choice: ThumbChoice | null, drawn: ThumbDrawings | null): Promise<void> => {
    const browserPath = browser().path;
    if (browserPath === null) {
      memory.set(slug, { state: 'unavailable', key: null, message: NO_BROWSER_MESSAGE });
      return;
    }
    const sourceRel = captureSourceOf(record, choice);
    if (sourceRel === null) {
      memory.set(slug, { state: 'unavailable', key, message: 'There is no HTML to capture yet.' });
      return;
    }
    const viewport = viewportOf(record, choice);
    const scale = THUMB_WIDTH / viewport.width;
    const dir = record.path;
    const workParent = thumbWorkParent(platform, dir, tmp());
    let work: string;
    try {
      // `.chamber` is made here only when it is not there (never recursively), and must be a real folder: the work
      // folder (on Linux) and the picture's key go inside it, wherever the OS temp folder is.
      await ensureChamber(dir);
      if (workParent !== tmp()) await removeStaleWorkDirs(workParent, WORK_PREFIX);
      work = await mkdtemp(path.join(workParent, WORK_PREFIX));
    } catch (error) {
      log.warn('thumbnail.workdir-failed', { slug, error: error instanceof Error ? error.message : String(error) });
      memory.set(slug, { state: 'failed', key, message: WORK_FOLDER_FAILED });
      hub.emit({ slug, kind: 'thumb' });
      return;
    }
    const out = path.join(work, 'thumb.png');
    const args = captureArgs({
      workDir: work,
      out,
      viewport,
      scale,
      url: pathToFileURL(path.join(record.path, ...sourceRel.split('/'))).href,
      platform,
      isRoot: isRoot(),
    });
    try {
      const result = await runBrowser(slug, browserPath, args);

      const png = await readFile(out).catch(() => null);
      const size = png === null ? null : pngSize(png);
      if (png === null || size === null) {
        memory.set(slug, {
          state: 'failed',
          key,
          message: result.timedOut
            ? 'The browser took too long to render this thumbnail.'
            : `The browser did not produce a thumbnail (exit ${result.code === null ? 'error' : result.code}).`,
        });
        hub.emit({ slug, kind: 'thumb' });
        return;
      }

      try {
        // Checked again after the browser ran: the folder may have been swapped for a link meanwhile.
        if ((await itemChamber(dir)) !== 'folder') throw new Error('.chamber is a link or not a folder');
        await publish(path.join(dir, THUMB_FILE), drawn === null ? png : await withDrawings(slug, png, drawn, work, browserPath, { workDir: work, viewport, scale, platform, isRoot: isRoot() }));
        const meta: ThumbMeta = { key, createdAt: new Date().toISOString(), viewport: viewport.id, scheme: THUMB_SCHEME };
        await publish(path.join(dir, THUMB_META_FILE), `${JSON.stringify(meta, null, 2)}\n`);
      } catch (error) {
        // The picture could not be kept (`.thumb.png` is a folder, the disk is full): said once, tried again on a refresh.
        log.warn('thumbnail.save-failed', { slug, error: error instanceof Error ? error.message : String(error) });
        memory.set(slug, { state: 'failed', key, message: SAVE_FAILED });
        hub.emit({ slug, kind: 'thumb' });
        return;
      }
      memory.set(slug, { state: 'ready', key, ...size });
      hub.emit({ slug, kind: 'thumb' });
    } finally {
      await rm(work, { recursive: true, force: true }).catch(() => undefined);
    }
  };

  /**
   * Publishes a file atomically: a dot-named temp beside it, then rename. The temp has a name nobody can guess and is
   * only ever made new (a link put there first is not written through); the rename replaces a link, never follows it.
   */
  const publish = async (file: string, bytes: string | Buffer): Promise<void> => {
    const temp = path.join(path.dirname(file), `.thumb.${Date.now()}.${randomBytes(6).toString('hex')}.${path.basename(file)}.tmp`);
    try {
      await writeFile(temp, bytes, { flag: 'wx' });
      await rename(temp, file);
    } catch (error) {
      await rm(temp, { force: true }).catch(() => undefined);
      throw error;
    }
  };

  /** The picture of a new-type item: its trusted document, taken at the size the render names, kept in `.chamber/`. */
  const captureItem = async (slug: string, dir: string, key: string, html: string, size: { width: number; height: number }): Promise<void> => {
    const browserPath = browser().path;
    if (browserPath === null) {
      memory.set(slug, { state: 'unavailable', key: null, message: NO_BROWSER_MESSAGE });
      return;
    }
    const workParent = thumbWorkParent(platform, dir, tmp());
    let work: string;
    try {
      // `.chamber` is made here only when it is not there (never recursively), and must be a real folder: the work
      // folder, the picture and its key all go inside it.
      await ensureChamber(dir);
      if (workParent !== tmp()) await removeStaleWorkDirs(workParent, WORK_PREFIX);
      work = await mkdtemp(path.join(workParent, WORK_PREFIX));
    } catch (error) {
      log.warn('thumbnail.workdir-failed', { slug, error: error instanceof Error ? error.message : String(error) });
      memory.set(slug, { state: 'failed', key, message: WORK_FOLDER_FAILED });
      hub.emit({ slug, kind: 'thumb' });
      return;
    }
    try {
      const page = path.join(work, 'thumb.html');
      try {
        await (deps.writeFile ?? writeFile)(page, html);
      } catch (error) {
        // The disk is full or the work folder is gone: said once with the key, so a refresh does not start it all again.
        log.warn('thumbnail.save-failed', { slug, error: error instanceof Error ? error.message : String(error) });
        memory.set(slug, { state: 'failed', key, message: SAVE_FAILED });
        hub.emit({ slug, kind: 'thumb' });
        return;
      }
      const out = path.join(work, 'thumb.png');
      const viewport: Viewport = { id: 'thumb', label: 'Thumbnail', width: size.width, height: size.height };
      const args = captureArgs({ workDir: work, out, viewport, scale: 1, url: pathToFileURL(page).href, platform, isRoot: isRoot() });
      const result = await runBrowser(slug, browserPath, args);
      const png = await readFile(out).catch(() => null);
      const shot = png === null ? null : pngSize(png);
      if (png === null || shot === null) {
        memory.set(slug, {
          state: 'failed',
          key,
          message: result.timedOut ? 'The browser took too long to render this thumbnail.' : `The browser did not produce a thumbnail (exit ${result.code === null ? 'error' : result.code}).`,
        });
        hub.emit({ slug, kind: 'thumb' });
        return;
      }
      try {
        // Checked again after the browser ran: the folder may have been swapped for a link meanwhile.
        if ((await itemChamber(dir)) !== 'folder') throw new Error('.chamber is a link or not a folder');
        await publish(path.join(dir, ITEM_THUMB_FILE), png);
        const meta: ThumbMeta = { key, createdAt: new Date().toISOString(), viewport: viewport.id, scheme: THUMB_SCHEME };
        await publish(path.join(dir, THUMB_META_FILE), `${JSON.stringify(meta, null, 2)}\n`);
      } catch (error) {
        // The picture could not be kept (thumb.png is a folder, the disk is full): said once, tried again on a refresh.
        log.warn('thumbnail.save-failed', { slug, error: error instanceof Error ? error.message : String(error) });
        memory.set(slug, { state: 'failed', key, message: SAVE_FAILED });
        hub.emit({ slug, kind: 'thumb' });
        return;
      }
      memory.set(slug, { state: 'ready', key, ...shot });
      hub.emit({ slug, kind: 'thumb' });
    } finally {
      await rm(work, { recursive: true, force: true }).catch(() => undefined);
    }
  };

  /** The render with a deadline: a render that never answers does not hold the queue. */
  const renderItem = async (render: TrustedRender, dir: string): Promise<DrawnItem> => {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('The picture took too long to draw.'));
      }, captureTimeoutMs);
    });
    try {
      return await Promise.race([render(dir, controller.signal), deadline]);
    } finally {
      clearTimeout(timer);
    }
  };

  const runItemJob = async (slug: string, item: Extract<ItemOf, { as: 'artifact' }>): Promise<void> => {
    if (item.thumbnail !== 'render-trusted' || item.render === undefined) {
      memory.delete(slug);
      return;
    }
    if (!browser().path) {
      memory.set(slug, { state: 'unavailable', key: null, message: NO_BROWSER_MESSAGE });
      return;
    }
    checkedItems.add(slug);
    let drawn: DrawnItem;
    try {
      drawn = await renderItem(item.render, item.dir);
    } catch (error) {
      log.warn('thumbnail.item-render-failed', { slug, error: error instanceof Error ? error.message : String(error) });
      // A board the agent is halfway through writing keeps the last picture it had.
      const meta = await readItemMeta(item.dir);
      const kept = meta === null ? null : await itemReadyResponse(slug, item.dir, meta.key);
      if (kept === null) memory.set(slug, { state: 'failed', key: null, message: ITEM_RENDER_FAILED });
      hub.emit({ slug, kind: 'thumb' });
      return;
    }
    if (drawn.dataPages === undefined) dataPagesOf.delete(slug);
    else dataPagesOf.set(slug, new Set(drawn.dataPages));
    const html = withThumbCsp(drawn.html);
    const width = Math.round(drawn.width);
    const height = Math.round(drawn.height);
    if (html === null || !Number.isFinite(width) || !Number.isFinite(height) || width < 1 || width > THUMB_WIDTH || height < 1) {
      memory.set(slug, { state: 'failed', key: null, message: ITEM_RENDER_FAILED });
      hub.emit({ slug, kind: 'thumb' });
      return;
    }
    const size = { width: Math.max(ITEM_THUMB_SIDE_MIN, width), height: Math.max(ITEM_THUMB_SIDE_MIN, Math.min(ITEM_THUMB_HEIGHT_MAX, height)) };
    const key = createHash('sha256').update(`${size.width}x${size.height}\n`).update(html).digest('hex').slice(0, 32);
    const fresh = await itemReadyResponse(slug, item.dir, key);
    if (fresh !== null) {
      hub.emit({ slug, kind: 'thumb' });
      return;
    }
    await captureItem(slug, item.dir, key, html, size);
  };

  /** GET for a new-type item: what its type shows, the picture on disk (checked again in the queue), or pending. */
  const itemGet = async (slug: string, item: Extract<ItemOf, { as: 'artifact' }>): Promise<ThumbnailResponse> => {
    if (item.thumbnail !== 'render-trusted' || item.render === undefined) return itemThumbnailAnswer(item.thumbnail);
    if (!browser().path) return { state: 'unavailable', key: null, message: NO_BROWSER_MESSAGE };
    // "No browser" was remembered before one was found: draw it now.
    if (memory.get(slug)?.state === 'unavailable') memory.delete(slug);
    const known = memory.get(slug);
    if (known !== undefined && known.state !== 'ready') {
      if (known.state === 'pending' || running === slug || queued.has(slug)) return { state: 'pending', key: known.key };
      return { state: known.state, key: known.key, ...(known.message !== undefined ? { message: known.message } : {}) };
    }
    const meta = await readItemMeta(item.dir);
    const ready = meta === null ? null : await itemReadyResponse(slug, item.dir, meta.key);
    if (ready === null) {
      // The disk was read while a capture may have been running, so what is known is read again before anything is
      // forgotten: a capture still going is pending, and one that failed meanwhile is said, not wiped and run again.
      if (running === slug || queued.has(slug)) return { state: 'pending', key: null };
      const now = memory.get(slug);
      if (now !== undefined && now.state !== 'ready') return { state: now.state, key: now.key, ...(now.message !== undefined ? { message: now.message } : {}) };
      // Nothing on disk (or the picture was removed): draw it.
      memory.delete(slug);
      schedule(slug);
      return { state: 'pending', key: null };
    }
    // The picture on disk is shown; the first ask of a run draws the item again to check it is still current.
    if (!checkedItems.has(slug)) schedule(slug);
    return ready;
  };

  const runJob = async (slug: string): Promise<void> => {
    const item = deps.itemOf === undefined ? null : await deps.itemOf(slug).catch(() => undefined);
    if (item === undefined) {
      memory.delete(slug);
      return;
    }
    if (item?.as === 'artifact') {
      await runItemJob(slug, item);
      return;
    }
    const record = await store.get(slug).catch(() => null);
    if (record === null) {
      memory.delete(slug);
      return;
    }
    if (!browser().path) {
      memory.set(slug, { state: 'unavailable', key: null, message: NO_BROWSER_MESSAGE });
      return;
    }
    const { choice, drawn, key } = await designKeyOf(slug, record);
    if (key === null) {
      hub.emit({ slug, kind: 'thumb' });
      return;
    }
    const fresh = await readyResponse(slug, record.path, key);
    if (fresh !== null) {
      hub.emit({ slug, kind: 'thumb' });
      return;
    }
    await capture(slug, record, key, choice, drawn);
  };

  // Content events re-run the capture, debounced (§9.5).
  const debounceTimers = new Map<string, NodeJS.Timeout>();
  const scheduleSoon = (slug: string): void => {
    const existing = debounceTimers.get(slug);
    if (existing) clearTimeout(existing);
    debounceTimers.set(
      slug,
      setTimeout(() => {
        debounceTimers.delete(slug);
        schedule(slug);
      }, THUMB_DEBOUNCE_MS),
    );
  };
  const unsubscribe = hub.subscribe((event) => {
    if (event.kind === 'root') {
      for (const timer of debounceTimers.values()) clearTimeout(timer);
      debounceTimers.clear();
      memory.clear();
      dataPagesOf.clear();
      checkedItems.clear();
      browserCache = null;
      return;
    }
    if (event.slug === null) return;
    const slug = event.slug;
    // A board that shows a part of this data page is drawn again; the same picture is not taken twice.
    if (event.kind === 'data' || event.kind === 'removed' || event.kind === 'added' || event.kind === 'files') {
      for (const [board, pages] of dataPagesOf) if (pages.has(slug)) scheduleSoon(board);
    }
    if (event.kind === 'removed') {
      dataPagesOf.delete(slug);
      checkedItems.delete(slug);
      const timer = debounceTimers.get(slug);
      if (timer) clearTimeout(timer);
      debounceTimers.delete(slug);
      memory.delete(slug);
      return;
    }
    if (event.kind !== 'files' && event.kind !== 'design' && event.kind !== 'added') return;
    // Only the design's own files redraw it (AD-8): references and the handoff bundle never do.
    if (event.kind === 'files' && !touchesDesign(event.files, foldsCase())) return;
    scheduleSoon(slug);
  });

  deps.onDispose(() => {
    disposed = true;
    unsubscribe();
    for (const timer of debounceTimers.values()) clearTimeout(timer);
    debounceTimers.clear();
    queue.length = 0;
    queued.clear();
    // Waited for: a browser that ignores the stop signal is killed after the grace, so none outlives the service.
    return runningChild === null ? undefined : stopBrowser(runningChild);
  });

  const service: ThumbnailServiceFull = {
    __dcThumbnailService: true,

    pause(): () => void {
      pauses += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        pauses -= 1;
        kick();
      };
    },

    peek(slug: string): { state: ThumbState; key: string | null } {
      const known = memory.get(slug);
      if (known) return { state: known.state, key: known.key };
      if (!SLUG_PATTERN.test(slug)) return { state: 'unavailable', key: null };
      const designDir = path.join(settings.root(), slug);
      try {
        // The key and the picture count only as plain files (the key in a real `.chamber/`), never read through a link.
        const plain = (rel: string, folder = false): boolean => {
          const info = lstatSync(path.join(designDir, rel), { throwIfNoEntry: false });
          return info !== undefined && (folder ? info.isDirectory() : info.isFile());
        };
        if (!plain('.chamber', true) || !plain(THUMB_META_FILE)) throw new Error('no key on disk');
        const meta = parseThumbMeta(readFileSync(path.join(designDir, THUMB_META_FILE), 'utf8'));
        if (meta && (plain(THUMB_FILE) || plain(ITEM_THUMB_FILE))) {
          memory.set(slug, { state: 'ready', key: meta.key });
          return { state: 'ready', key: meta.key };
        }
      } catch {
        // No thumbnail on disk — fall through to the browser probe.
      }
      if (!browser().path) return { state: 'unavailable', key: null };
      // A browser exists but nothing is captured yet: the GET route (or the next content
      // event) enqueues; the UI shows a spinner meanwhile.
      return { state: 'pending', key: null };
    },

    async get(slug: string): Promise<ThumbnailResponse> {
      const item = await deps.itemOf?.(slug);
      if (item?.as === 'artifact') return itemGet(slug, item);
      const record = await store.get(slug);
      if (!browser().path) {
        return { state: 'unavailable', key: null, message: NO_BROWSER_MESSAGE };
      }
      const { key } = await designKeyOf(slug, record);
      if (key === null) {
        const known = memory.get(slug);
        return { state: known?.state ?? 'unavailable', key: null, message: known?.message };
      }
      const ready = await readyResponse(slug, record.path, key);
      if (ready) return ready;
      const known = memory.get(slug);
      if (known && known.state === 'failed' && known.key === key) {
        // Same content already failed once: report it, retry only on an explicit refresh.
        return { state: 'failed', key, message: known.message };
      }
      schedule(slug);
      return { state: 'pending', key };
    },

    async refresh(slug: string): Promise<ThumbnailRefreshResponse> {
      const item = await deps.itemOf?.(slug);
      if (item?.as === 'artifact' && (item.thumbnail !== 'render-trusted' || item.render === undefined)) return { state: itemThumbnailAnswer(item.thumbnail).state };
      const record = item?.as === 'artifact' ? null : await store.get(slug); // 404/bad-slug before anything else
      browserCache = null; // a refresh re-probes: the user may just have installed a browser
      if (record === null) {
        if (!browser().path) return { state: 'unavailable' };
        memory.delete(slug);
        schedule(slug);
        return { state: 'pending' };
      }
      if (!browser().path) {
        return { state: 'unavailable' };
      }
      const { key } = await designKeyOf(slug, record);
      if (key === null) return { state: memory.get(slug)?.state ?? 'unavailable' };
      schedule(slug);
      return { state: 'pending' };
    },
  };
  return service;
};

// ---- wiring (routes and main.ts share one instance per context) ----

const instances = new WeakMap<ServiceContext, ThumbnailServiceFull>();

const isReal = (candidate: ThumbnailService): candidate is ThumbnailServiceFull =>
  (candidate as { __dcThumbnailService?: unknown }).__dcThumbnailService === true;

/**
 * What a slug is for the thumbnail queue (§A.4 Thumbnails): a design, or an item with its type's thumbnail kind, its
 * folder and, for a shipped type with one, its trusted render. An unknown or unshipped item throws its 409.
 */
export const thumbnailItemOf =
  (ctx: ServiceContext) =>
  async (slug: string): Promise<ItemOf> => {
    const item = await ensureArtifactStore(ctx).assertKnownType(slug);
    if (item.as === 'design') return { as: 'design' };
    const render = item.adapter.renderTrusted;
    return { as: 'artifact', thumbnail: item.spec.capabilities.thumbnail, dir: item.dir, ...(render !== undefined ? { render: (dir: string, signal: AbortSignal) => render(dir, signal) } : {}) };
  };

export const ensureThumbnailService = (ctx: ServiceContext): ThumbnailServiceFull => {
  if (isReal(ctx.thumbnails)) return ctx.thumbnails;
  const existing = instances.get(ctx);
  if (existing) return existing;
  const created = createThumbnailService({
    store: ctx.store,
    settings: ctx.settings,
    hub: ctx.hub,
    log: ctx.log,
    onDispose: ctx.onDispose,
    renders: ensureRenderService(ctx),
    itemOf: thumbnailItemOf(ctx),
  });
  instances.set(ctx, created);
  return created;
};
