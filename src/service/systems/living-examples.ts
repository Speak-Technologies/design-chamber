// Phase 2.5 (documentation/specs/phase-2-5-technical.md §5.11 `renderExamplePngs`, AD-31): component
// examples as PNG pictures for the living page, and (system-builder-depth T14) each system screen as a
// picture per viewport.
//
// Each example is bundled on its own (relative to `components/`, export mode, so no bridge), wrapped in
// a fixed shell that carries the system's tokens.css and its fonts, and drawn by headless Chrome over
// CDP with scripts disabled, a CSP that refuses scripts, and every request but the document failed.
// Only the screenshot's pixels leave the browser, so whatever the example's markup does, the page
// receives an image. Pictures are cached by content under `.chamber/living-examples/<sha>.png`.

import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  LIVING_EXAMPLE_HEIGHT_MAX,
  LIVING_EXAMPLE_PNG_MAX_BYTES,
  LIVING_EXAMPLE_SCALE,
  LIVING_EXAMPLE_TIMEOUT_MS,
  LIVING_EXAMPLE_WIDTH,
  LIVING_EXAMPLES_BUDGET_MS,
  LIVING_EXAMPLES_CACHE_MAX,
  LIVING_PAGE_ASSET_MAX_BYTES,
  LIVING_EXAMPLE_GENERATOR_VERSION,
  SYSTEM_BRAND_MAX,
  SYSTEM_COMPONENTS_MAX,
  SYSTEM_ENTRY_ID_PATTERN,
  SYSTEM_PATTERNS_MAX,
  SYSTEM_SCREEN_MAX,
  SYSTEM_SCREENS_MAX,
  VIEWPORTS_MAX,
} from '../../shared/limits.ts';
import { systemScreenFileOf } from '../../shared/system-json.ts';
import type { SystemDetail, Viewport } from '../../shared/types.ts';
import { BundleMissingEntry, BundleTooLarge, bundleDocument, dataUrlOf, RefBlocked, type FileSource } from '../bundle.ts';
import { CdpError, CdpUnavailable, checkBrowserArgs, DEFAULT_LAUNCH_BUDGET_MS, launchOpenOptions, openCdp, type CdpSession, type OpenBrowserOptions } from '../check/cdp.ts';
import { CHECK_CSP, DOCUMENT_ORIGIN, renderMediaFeatures } from '../check/render.ts';
import { resolveBrowser } from '../chrome.ts';
import type { ServiceContext } from '../context.ts';
import { ensureChamberFolder, resolveInside, writeFileAtomic } from '../paths.ts';
import { pngSize, removeStaleWorkDirs, thumbWorkParent } from '../thumbnails.ts';
import { checkAsset } from './assets.ts';
import { overlaySource } from './board-assemble.ts';
import { assetStillKey, screenShotKey, type ExampleReason } from './living-html.ts';
import { boardVideosOf, exampleFileOf, exampleKeyOf, showsAssetGroups, type ExampleKind } from './specimen-html.ts';
import { guardSystemWrite } from './store.ts';

export type { ExampleReason };

/**
 * One picture; `width`/`height` are the PNG's own pixels (0 when there is none). `component` is the
 * example key (`exampleKeyOf`: a component's id, or `pattern:<id>` / `brand:<id>`) or a screen's key
 * (`screenShotKey`). `scale` is the device scale it was drawn at; absent = `LIVING_EXAMPLE_SCALE`.
 */
export type ExampleShot = { component: string; scheme: 'light' | 'dark'; png: Uint8Array | null; width: number; height: number; reason: ExampleReason | null; scale?: number };

/** A screen is drawn at its viewport's size and this scale: a 1280 px screen at 2× would pass the picture cap. */
export const LIVING_SCREEN_SCALE = 1;

/** Examples a living page pictures at most: every component, pattern and brand entry. */
export const LIVING_EXAMPLES_MAX = SYSTEM_COMPONENTS_MAX + SYSTEM_PATTERNS_MAX + SYSTEM_BRAND_MAX;

/** `CHECK_CSP` with `script-src 'none'` and no other change (§5.11 step 3). */
export const EXAMPLE_CSP = CHECK_CSP.replace(/script-src [^;]*/, "script-src 'none'");

const BROWSER_START_MS = 20_000;
/** A restart launch with less of the batch budget left than this is not started; the rest of the batch fails instead. */
const RESTART_LAUNCH_MIN_MS = 3000;
/** A picture that fails is tried once more with this many times its window: a slow machine's or a cold browser's can miss the first. */
const RETRY_WINDOW_FACTOR = 2;
const WORK_PREFIX = 'dc-living-';
const CACHE_FOLDER = 'living-examples';
const CACHE_FILE = /^[0-9a-f]{64}\.png$/;
const VIEWPORT_HEIGHT = 800;
/** After load, a moment for fonts and layout to settle (no page script runs, so no `document.fonts.ready`). */
const SETTLE_MS = 150;

// ---- the shell and the plan (pure) ----

/** A `<style>` body never closes its element early. */
const styleText = (css: string): string => css.replace(/<\/style/gi, '<\\/style');

/** Holds every animation and transition at its end, so a picture is the same each time (reduced motion is emulated too). */
const STILL_CSS =
  '*, *::before, *::after { animation-delay: -1ms !important; animation-duration: 1ms !important; animation-iteration-count: 1 !important; animation-play-state: paused !important; transition: none !important; caret-color: transparent !important; }';

/**
 * The fixed generator shell around one bundled example: the system's tokens and fonts, then the
 * scheme, at the start of `<head>` (the example's own CSS still wins where it says so).
 */
export const exampleShellHtml = (exampleHtml: string, shell: { tokensCss: string; fontsCss: string }, scheme: 'light' | 'dark'): string => {
  const block =
    `<meta name="color-scheme" content="${scheme}">` +
    `<style>${styleText(shell.tokensCss)}\n${styleText(shell.fontsCss)}\n:root { color-scheme: ${scheme}; }\n${STILL_CSS}</style>`;
  const head = /<head(?:\s[^>]*)?>/i.exec(exampleHtml);
  if (head !== null) {
    const at = head.index + head[0].length;
    return exampleHtml.slice(0, at) + block + exampleHtml.slice(at);
  }
  const anchor = /<html(?:\s[^>]*)?>/i.exec(exampleHtml) ?? /<!doctype[^>]*>/i.exec(exampleHtml);
  if (anchor !== null) {
    const at = anchor.index + anchor[0].length;
    return `${exampleHtml.slice(0, at)}<head>${block}</head>${exampleHtml.slice(at)}`;
  }
  return `<!doctype html><html><head>${block}</head><body>${exampleHtml}</body></html>`;
};

/** `size`: a screen's viewport, drawn at exactly that size and `LIVING_SCREEN_SCALE`; absent for an example. */
export type PlannedShot = { component: string; scheme: 'light' | 'dark'; key: string; html: string; size?: { width: number; height: number } };

/** The cache key (§5.11 step 2): every input of the picture, each length-prefixed so no two inputs run together. */
export const exampleCacheKey = (input: { exampleHtml: string; tokensCss: string; fontsCss: string; scheme: 'light' | 'dark'; size?: PlannedShot['size'] }): string => {
  const hash = createHash('sha256');
  const width = input.size?.width ?? LIVING_EXAMPLE_WIDTH;
  const scale = input.size === undefined ? LIVING_EXAMPLE_SCALE : LIVING_SCREEN_SCALE;
  // An example's height comes from its content, so only a screen's adds one: example keys are what they were.
  const height = input.size === undefined ? [] : [String(input.size.height)];
  for (const part of [input.exampleHtml, input.tokensCss, input.fontsCss, input.scheme, String(width), String(scale), String(LIVING_EXAMPLE_GENERATOR_VERSION), ...height]) {
    const bytes = Buffer.from(part, 'utf8');
    hash.update(`${bytes.length}:`).update(bytes);
  }
  return hash.digest('hex');
};

/** One shot per example per scheme, in entry order then light before dark; at most `LIVING_EXAMPLES_MAX` examples. */
export const planExampleShots = (
  examples: readonly { component: string; html: string }[],
  shell: { tokensCss: string; fontsCss: string },
  schemes: readonly ('light' | 'dark')[],
): PlannedShot[] => {
  const order = (['light', 'dark'] as const).filter((scheme) => schemes.includes(scheme));
  const out: PlannedShot[] = [];
  for (const example of examples.slice(0, LIVING_EXAMPLES_MAX)) {
    for (const scheme of order) {
      out.push({
        component: example.component,
        scheme,
        key: exampleCacheKey({ exampleHtml: example.html, tokensCss: shell.tokensCss, fontsCss: shell.fontsCss, scheme }),
        html: exampleShellHtml(example.html, shell, scheme),
      });
    }
  }
  return out;
};

/**
 * One screen at one viewport, light. The screen is a whole document with its own tokens and fonts, so
 * the shell adds only the colour scheme and holds animations still.
 */
export const planScreenShot = (component: string, html: string, viewport: Pick<Viewport, 'width' | 'height'>): PlannedShot => {
  const size = { width: viewport.width, height: viewport.height };
  return {
    component,
    scheme: 'light',
    key: exampleCacheKey({ exampleHtml: html, tokensCss: '', fontsCss: '', scheme: 'light', size }),
    html: exampleShellHtml(html, { tokensCss: '', fontsCss: '' }, 'light'),
    size,
  };
};

/** The clip height of a shot: the content height in CSS px, at least 1, at most `LIVING_EXAMPLE_HEIGHT_MAX`. */
export const clipHeightOf = (metrics: { cssContentSize?: { height?: unknown }; contentSize?: { height?: unknown } }): number => {
  const raw = metrics.cssContentSize?.height ?? metrics.contentSize?.height;
  const height = typeof raw === 'number' && Number.isFinite(raw) ? Math.ceil(raw) : VIEWPORT_HEIGHT;
  return Math.max(1, Math.min(LIVING_EXAMPLE_HEIGHT_MAX, height));
};

// ---- fonts for the shell ----

const FONT_FAMILY = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,63}$/;

/**
 * The system's fonts as `@font-face` rules with embedded data (the picture never carries a font file,
 * so licences don't apply to it; §5.11 step 1). A file that isn't a usable font is left out.
 */
export const shellFontsCss = async (detail: SystemDetail, source: FileSource): Promise<string> => {
  const rules: string[] = [];
  for (const font of detail.fonts) {
    if (!FONT_FAMILY.test(font.family) || !/^assets\/fonts\/[^/]+$/.test(font.file)) continue;
    const file = await source.read(font.file).catch(() => null);
    if (file === null || file.bytes.length > LIVING_PAGE_ASSET_MAX_BYTES || !checkAsset(path.posix.basename(font.file), 'font', file.bytes).ok) continue;
    const weight = Number.isInteger(font.weight) && font.weight >= 1 && font.weight <= 1000 ? font.weight : 400;
    rules.push(`@font-face { font-family: "${font.family}"; src: url("${dataUrlOf(font.file, file.bytes)}"); font-weight: ${weight}; font-style: ${font.style === 'italic' ? 'italic' : 'normal'}; }`);
  }
  return rules.join('\n');
};

// ---- the browser part ----

export type ExampleDeps = {
  /** Start a browser; `null` = none is installed (every shot `no-browser`). Default: the setting or detection. */
  openBrowser?: ((options?: OpenBrowserOptions) => Promise<CdpSession>) | null;
  clock?: () => number;
  shotTimeoutMs?: number;
  budgetMs?: number;
  settleMs?: number;
};

type Page = { targetId: string; sessionId: string; send: <T = Record<string, unknown>>(method: string, params?: object) => Promise<T> };
type Serving = { url: string; html: Buffer; served: boolean };

class ShotTimeout extends Error {}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** One page for the batch; every request but the current document is failed, so nothing leaves (as `render.ts`). */
const openPage = async (session: CdpSession, serving: { current: Serving | null }, shotMs: number): Promise<Page> => {
  const { targetId } = await session.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await session.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
  const page: Page = { targetId, sessionId, send: (method, params) => session.send(method, params, { sessionId, timeoutMs: shotMs }) };
  await page.send('Page.enable');
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  // Before any navigation: no script of any document this page loads ever runs.
  await page.send('Emulation.setScriptExecutionDisabled', { value: true });
  session.on('Fetch.requestPaused', (event) => {
    if (event.sessionId !== sessionId) return;
    const requestId = String(event.params.requestId);
    const url = String((event.params.request as { url?: unknown } | undefined)?.url ?? '');
    const respond = (method: string, params: object): void => {
      page.send(method, { requestId, ...params }).catch(() => undefined);
    };
    const current = serving.current;
    if (current !== null && url === current.url && !current.served) {
      current.served = true;
      respond('Fetch.fulfillRequest', {
        responseCode: 200,
        responseHeaders: [
          { name: 'content-type', value: 'text/html; charset=utf-8' },
          { name: 'content-security-policy', value: EXAMPLE_CSP },
          { name: 'cache-control', value: 'no-store' },
        ],
        body: current.html.toString('base64'),
      });
      return;
    }
    if (url.startsWith('data:') || url.startsWith('about:')) {
      respond('Fetch.continueRequest', {});
      return;
    }
    respond('Fetch.failRequest', { errorReason: 'BlockedByClient' });
  });
  return page;
};

const shoot = async (session: CdpSession, page: Page, serving: { current: Serving | null }, shot: PlannedShot, counter: number, settleMs: number, alive: { value: boolean }): Promise<Buffer> => {
  // The counter keeps every URL unique; `pattern:nav` keys read as `pattern-nav` in the path.
  const url = `${DOCUMENT_ORIGIN}/living/${counter}/${shot.component.replace(/[:@]/g, '-')}-${shot.scheme}.html`;
  serving.current = { url, html: Buffer.from(shot.html, 'utf8'), served: false };
  let loaded: () => void = () => undefined;
  const loadFired = new Promise<void>((resolve) => {
    loaded = resolve;
  });
  const off = session.on('Page.loadEventFired', (event) => {
    if (event.sessionId === page.sessionId) loaded();
  });
  const guard = (): void => {
    if (!alive.value) throw new ShotTimeout();
  };
  try {
    // Reduced motion on purpose: a picture holds still (`STILL_CSS` does the rest).
    await page.send('Emulation.setEmulatedMedia', { media: 'screen', features: renderMediaFeatures(shot.scheme, 'reduce') });
    const width = shot.size?.width ?? LIVING_EXAMPLE_WIDTH;
    const scale = shot.size === undefined ? LIVING_EXAMPLE_SCALE : LIVING_SCREEN_SCALE;
    await page.send('Emulation.setDeviceMetricsOverride', { width, height: shot.size?.height ?? VIEWPORT_HEIGHT, deviceScaleFactor: scale, mobile: false });
    const navigation = await page.send<{ errorText?: string }>('Page.navigate', { url });
    guard();
    if (navigation.errorText) throw new CdpError('Page.navigate', navigation.errorText);
    await loadFired;
    guard();
    if (settleMs > 0) await delay(settleMs);
    guard();
    // A screen is its viewport, as its artboard shows it; an example is as tall as its content,
    // the height taken from the browser's own layout, never from page script.
    let height = shot.size?.height;
    if (height === undefined) {
      const metrics = await page.send<{ cssContentSize?: { height?: unknown }; contentSize?: { height?: unknown } }>('Page.getLayoutMetrics');
      guard();
      height = clipHeightOf(metrics);
    }
    const shotResult = await page.send<{ data?: unknown }>('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width, height, scale: 1 },
    });
    guard();
    if (typeof shotResult.data !== 'string') throw new CdpError('Page.captureScreenshot', 'no picture');
    return Buffer.from(shotResult.data, 'base64');
  } finally {
    off();
  }
};

const withTimeout = async <T>(work: Promise<T>, ms: number, onTimeout: () => void): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout();
      reject(new ShotTimeout());
    }, ms);
  });
  work.catch(() => undefined); // a late failure after the timeout is not unhandled
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
};

/**
 * Draws the planned shots that have no cached picture, one at a time on one browser. A shot that fails
 * is tried a second time with a longer window before it counts as failed. A browser that fails two
 * shots in a row is restarted once (the check engine's rule), as is one that exited; a third failed
 * shot in a row, the batch budget or an abort leaves the rest `render-failed`. Answers the PNG bytes or
 * a reason per key, and tells `onFailure` why each attempt (or the browser's start) failed.
 */
export const drawShots = async (
  shots: readonly PlannedShot[],
  options: {
    openBrowser: (launch?: OpenBrowserOptions) => Promise<CdpSession>;
    signal?: AbortSignal;
    clock?: () => number;
    shotTimeoutMs?: number;
    budgetMs?: number;
    settleMs?: number;
    /** `shot` is null when the browser itself did not start (or restart); `attempt` is 1 or 2. */
    onFailure?: (failure: { shot: PlannedShot | null; attempt: number; error: string }) => void;
  },
): Promise<Map<string, { png: Buffer } | { reason: ExampleReason }>> => {
  const out = new Map<string, { png: Buffer } | { reason: ExampleReason }>();
  if (shots.length === 0) return out;
  const clock = options.clock ?? Date.now;
  const shotMs = options.shotTimeoutMs ?? LIVING_EXAMPLE_TIMEOUT_MS;
  const budgetMs = options.budgetMs ?? LIVING_EXAMPLES_BUDGET_MS;
  const settleMs = options.settleMs ?? SETTLE_MS;
  const started = clock();
  const failRest = (from: number, reason: ExampleReason): void => {
    for (const shot of shots.slice(from)) if (!out.has(shot.key)) out.set(shot.key, { reason });
  };

  let session: CdpSession;
  try {
    session = await options.openBrowser(options.signal ? { signal: options.signal } : {});
  } catch (error) {
    if (error instanceof CdpUnavailable || error instanceof CdpError) {
      options.onFailure?.({ shot: null, attempt: 1, error: error.message });
      failRest(0, 'render-failed');
      return out;
    }
    throw error;
  }
  const serving: { current: Serving | null } = { current: null };
  let page: Page | null = null;
  let failures = 0;
  let restarted = false;
  let counter = 0;
  let live: { value: boolean } | null = null;
  const onAbort = (): void => {
    if (live !== null) live.value = false;
    void session.close();
  };
  options.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    await session.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => undefined);
    let index = 0;
    let attempt = 1;
    while (index < shots.length) {
      const shot = shots[index] as PlannedShot; // safe: index < length
      if (out.has(shot.key)) {
        index += 1; // the same picture twice in one batch
        continue;
      }
      if (options.signal?.aborted === true || clock() - started > budgetMs || failures >= 3) {
        failRest(index, 'render-failed');
        break;
      }
      if ((failures >= 2 || session.exited) && !restarted) {
        restarted = true;
        await session.close();
        // The restart gets only what is left of the batch budget (a slow first launch has used some of it).
        const left = started + budgetMs - clock();
        if (left < RESTART_LAUNCH_MIN_MS) {
          failRest(index, 'render-failed');
          break;
        }
        try {
          session = await options.openBrowser({ launchBudgetMs: Math.min(DEFAULT_LAUNCH_BUDGET_MS, left), ...(options.signal ? { signal: options.signal } : {}) });
          await session.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => undefined);
          page = null;
        } catch (error) {
          options.onFailure?.({ shot: null, attempt: 2, error: error instanceof Error ? error.message : 'the browser did not restart' });
          failRest(index, 'render-failed');
          break;
        }
      } else if (session.exited) {
        failRest(index, 'render-failed');
        break;
      }
      const alive = { value: true };
      live = alive;
      const windowMs = attempt === 1 ? shotMs : shotMs * RETRY_WINDOW_FACTOR;
      try {
        page ??= await openPage(session, serving, windowMs);
        counter += 1;
        const current = page;
        const png = await withTimeout(shoot(session, current, serving, shot, counter, settleMs, alive), windowMs, () => {
          alive.value = false;
        });
        failures = 0;
        if (png.length > LIVING_EXAMPLE_PNG_MAX_BYTES) out.set(shot.key, { reason: 'too-large' });
        else if (pngSize(png) === null) out.set(shot.key, { reason: 'render-failed' });
        else out.set(shot.key, { png });
      } catch (error) {
        if (!(error instanceof ShotTimeout || error instanceof CdpError || error instanceof CdpUnavailable)) throw error;
        options.onFailure?.({ shot, attempt, error: error instanceof ShotTimeout ? `no picture in ${windowMs} ms` : error.message });
        const stale = page;
        page = null;
        if (stale !== null) await session.send('Target.closeTarget', { targetId: stale.targetId }, { timeoutMs: 3000 }).catch(() => undefined);
        if (attempt === 1) {
          attempt = 2; // the same shot again, on a new page
          continue;
        }
        failures += 1;
        out.set(shot.key, { reason: 'render-failed' });
      }
      attempt = 1;
      index += 1;
    }
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
    await session.close().catch(() => undefined);
  }
  failRest(0, 'render-failed');
  return out;
};

// ---- the cache ----

/** Keys used by each system's last two regenerations, per process (§5.11 step 4). */
const recentUse = new WeakMap<ServiceContext, Map<string, string[][]>>();

const cacheDirOf = async (ctx: ServiceContext, id: string, systemDir: string): Promise<string | null> => {
  try {
    const chamber = await resolveInside(systemDir, ['.chamber']);
    await guardSystemWrite(ctx.settings.root(), chamber, id, ctx.log);
    await mkdir(chamber, { recursive: false }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
    const dir = await resolveInside(systemDir, ['.chamber', CACHE_FOLDER]);
    await mkdir(dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
    const info = await lstat(dir);
    return info.isDirectory() && !info.isSymbolicLink() ? dir : null;
  } catch (error) {
    ctx.log.warn('systems.living-examples.cache-unavailable', { system: id, error: error instanceof Error ? error.name : 'error' });
    return null;
  }
};

const readCached = async (dir: string | null, key: string): Promise<Buffer | null> => {
  if (dir === null) return null;
  const file = path.join(dir, `${key}.png`);
  const info = await lstat(file).catch(() => null);
  if (info === null || !info.isFile() || info.size > LIVING_EXAMPLE_PNG_MAX_BYTES) return null;
  const bytes = await readFile(file).catch(() => null);
  return bytes !== null && pngSize(bytes) !== null ? bytes : null;
};

/** Removes pictures neither of the last two regenerations used (once two are known), and the oldest past the cap. */
const pruneCache = async (ctx: ServiceContext, id: string, dir: string, used: readonly string[]): Promise<void> => {
  let bySystem = recentUse.get(ctx);
  if (bySystem === undefined) {
    bySystem = new Map();
    recentUse.set(ctx, bySystem);
  }
  const history = [...(bySystem.get(id) ?? []), [...used]].slice(-2);
  bySystem.set(id, history);
  const keep = new Set(history.flat());
  const names = (await readdir(dir).catch(() => [] as string[])).filter((name) => CACHE_FILE.test(name));
  const now = new Date();
  for (const key of used) await utimes(path.join(dir, `${key}.png`), now, now).catch(() => undefined);
  const left: { name: string; at: number }[] = [];
  for (const name of names) {
    if (history.length >= 2 && !keep.has(name.slice(0, 64))) {
      await rm(path.join(dir, name), { force: true }).catch(() => undefined);
      continue;
    }
    const info = await stat(path.join(dir, name)).catch(() => null);
    if (info !== null) left.push({ name, at: info.mtimeMs });
  }
  if (left.length <= LIVING_EXAMPLES_CACHE_MAX) return;
  left.sort((a, b) => a.at - b.at);
  for (const { name } of left.slice(0, left.length - LIVING_EXAMPLES_CACHE_MAX)) {
    if (!keep.has(name.slice(0, 64))) await rm(path.join(dir, name), { force: true }).catch(() => undefined);
  }
};

// ---- the screens ----

/**
 * One listed screen's document, bundled from the system's own files (contained: no escape, no link
 * out) as the screens route reads it: within `SYSTEM_SCREEN_MAX` characters, bundled from exactly
 * those bytes. Export mode, so no bridge. Null when it can't be read or bundled.
 */
const screenDocument = async (source: FileSource, id: string): Promise<string | null> => {
  const rel = systemScreenFileOf(id);
  const file = await source.read(rel).catch((error: unknown) => {
    if (error instanceof RefBlocked) return null;
    throw error;
  });
  if (file === null) return null;
  const text = file.bytes.toString('utf8');
  if (text.length > SYSTEM_SCREEN_MAX) return null;
  try {
    return (await bundleDocument(overlaySource(source, text, rel), rel, { mode: 'export' })).html;
  } catch (error) {
    if (!(error instanceof BundleTooLarge || error instanceof BundleMissingEntry)) throw error;
    return null;
  }
};

/** Every listed screen at each of its viewports: the shots to draw, and the keys of those that can't be. */
const screenShots = async (detail: SystemDetail, source: FileSource): Promise<{ shots: PlannedShot[]; failed: string[] }> => {
  const shots: PlannedShot[] = [];
  const failed: string[] = [];
  for (const screen of detail.screens.slice(0, SYSTEM_SCREENS_MAX)) {
    if (!SYSTEM_ENTRY_ID_PATTERN.test(screen.id)) continue;
    const html = screen.problem === null ? await screenDocument(source, screen.id) : null;
    for (const viewport of (screen.viewports ?? detail.viewports).slice(0, VIEWPORTS_MAX)) {
      const key = screenShotKey(screen.id, viewport.id);
      if (html === null) failed.push(key);
      else shots.push(planScreenShot(key, html, viewport));
    }
  }
  return { shots, failed };
};

// ---- the entry point ----

/** A video's still (Phase 4 S1) is its first frame at this size, on black. */
export const VIDEO_STILL_SIZE = Object.freeze({ width: 640, height: 360 });

/**
 * The stills of the videos the board plays (S1), drawn like a screen: the video is inlined as a data: URL in a fixed
 * document of ours (muted, never played; scripts are off), so the picture is its first frame. A video that fails its
 * content check gets no still. Keyed by the video's bytes, so a still is drawn once per video.
 */
export const planVideoStills = async (detail: SystemDetail, source: FileSource): Promise<PlannedShot[]> => {
  if (!showsAssetGroups(detail)) return [];
  const out: PlannedShot[] = [];
  for (const file of boardVideosOf(detail)) {
    const read = await source.read(file).catch(() => null);
    if (read === null || !checkAsset(path.posix.basename(file), 'media', read.bytes).ok) continue;
    const size = { ...VIDEO_STILL_SIZE };
    const html =
      '<!doctype html><html><head><style>html, body { margin: 0; background: #000; } video { display: block; width: 640px; height: 360px; object-fit: contain; }</style></head>' +
      `<body><video src="${dataUrlOf(file, read.bytes)}" muted preload="auto"></video></body></html>`;
    const sha = createHash('sha256').update(read.bytes).digest('hex');
    out.push({
      component: assetStillKey(file),
      scheme: 'light',
      key: exampleCacheKey({ exampleHtml: `video:${sha}`, tokensCss: '', fontsCss: '', scheme: 'light', size }),
      html: exampleShellHtml(html, { tokensCss: '', fontsCss: '' }, 'light'),
      size,
    });
  }
  return out;
};

const configured = new WeakMap<ServiceContext, ExampleDeps>();

/** Test seam: the browser and clocks this context's example pictures use. */
export const configureLivingExamples = (ctx: ServiceContext, deps: ExampleDeps): void => {
  configured.set(ctx, deps);
};

const defaultOpenBrowser = (ctx: ServiceContext, systemDir: string, workDirs: string[]): ((launch?: OpenBrowserOptions) => Promise<CdpSession>) | null => {
  const browserPath = resolveBrowser(ctx.settings.read()).path;
  if (browserPath === null) return null;
  return async (launch) => {
    const parent = thumbWorkParent(process.platform, systemDir, os.tmpdir());
    if (parent !== os.tmpdir()) {
      // The profile goes in the system's `.chamber`: made when missing, and a link there (outside the root, another
      // system) is refused before any old profile is removed or a new one made in it. The shots fail as render-failed.
      await ensureChamberFolder(systemDir).catch(() => {
        throw new CdpUnavailable("This design system's .chamber is not a normal folder, so the browser can't start there.");
      });
      await removeStaleWorkDirs(parent, WORK_PREFIX);
    }
    const workDir = await mkdtemp(path.join(parent, WORK_PREFIX));
    workDirs.push(workDir);
    return openCdp(browserPath, checkBrowserArgs({ workDir, platform: process.platform, isRoot: process.getuid?.() === 0, join: path.join }), launchOpenOptions(launch, BROWSER_START_MS));
  };
};

/**
 * Every example of `detail` as a picture per scheme (§5.11), then every screen as one light picture per
 * viewport. `source` reads the system's files (the
 * snapshot, or the proposal); `systemDir` holds the cache. Never throws for a browser problem: a
 * missing browser makes every uncached shot `no-browser`, a failing one `render-failed`.
 */
export const renderExamplePngs = async (
  ctx: ServiceContext,
  detail: SystemDetail,
  options: { schemes: ('light' | 'dark')[]; signal: AbortSignal; source: FileSource; id: string; systemDir: string },
): Promise<ExampleShot[]> => {
  const deps = configured.get(ctx) ?? {};
  const examples: { component: string; html: string }[] = [];
  const failed: string[] = [];
  const entries: { kind: ExampleKind; id: string; example: { remote: string[] } | null }[] = [
    ...detail.components.slice(0, SYSTEM_COMPONENTS_MAX).map((entry) => ({ kind: 'component' as const, id: entry.id, example: entry.example })),
    ...detail.patterns.slice(0, SYSTEM_PATTERNS_MAX).map((entry) => ({ kind: 'pattern' as const, id: entry.id, example: entry.example })),
    ...detail.brand.slice(0, SYSTEM_BRAND_MAX).map((entry) => ({ kind: 'brand' as const, id: entry.id, example: entry.example })),
  ];
  for (const entry of entries) {
    if (entry.example === null || !SYSTEM_ENTRY_ID_PATTERN.test(entry.id)) continue;
    const key = exampleKeyOf(entry.kind, entry.id);
    try {
      const bundled = await bundleDocument(options.source, exampleFileOf(entry.kind, entry.id), { mode: 'export' });
      examples.push({ component: key, html: bundled.html });
    } catch (error) {
      if (!(error instanceof BundleTooLarge || error instanceof BundleMissingEntry)) throw error;
      failed.push(key);
    }
  }
  const tokens = await options.source.read('tokens.css').catch(() => null);
  const shell = { tokensCss: tokens?.bytes.toString('utf8') ?? '', fontsCss: await shellFontsCss(detail, options.source) };
  const screens = await screenShots(detail, options.source);
  // Screens come after the examples, so a batch that runs out of time loses screens first; video stills (S1) last.
  const plan = [...planExampleShots(examples, shell, options.schemes), ...screens.shots, ...(await planVideoStills(detail, options.source))];

  const dir = plan.length > 0 ? await cacheDirOf(ctx, options.id, options.systemDir) : null;
  const pictures = new Map<string, Buffer>();
  const misses: PlannedShot[] = [];
  for (const shot of plan) {
    if (pictures.has(shot.key) || misses.some((miss) => miss.key === shot.key)) continue;
    const cached = await readCached(dir, shot.key);
    if (cached !== null) pictures.set(shot.key, cached);
    else misses.push(shot);
  }

  const reasons = new Map<string, ExampleReason>();
  if (misses.length > 0) {
    const workDirs: string[] = [];
    const openBrowser = deps.openBrowser === undefined ? defaultOpenBrowser(ctx, options.systemDir, workDirs) : deps.openBrowser;
    try {
      if (openBrowser === null) {
        for (const shot of misses) reasons.set(shot.key, 'no-browser');
      } else {
        const drawn = await drawShots(misses, {
          openBrowser,
          signal: options.signal,
          ...(deps.clock !== undefined ? { clock: deps.clock } : {}),
          ...(deps.shotTimeoutMs !== undefined ? { shotTimeoutMs: deps.shotTimeoutMs } : {}),
          ...(deps.budgetMs !== undefined ? { budgetMs: deps.budgetMs } : {}),
          ...(deps.settleMs !== undefined ? { settleMs: deps.settleMs } : {}),
          // Browser and timing text only: never the document or its path.
          onFailure: ({ shot, attempt, error }) =>
            ctx.log.warn(shot === null ? 'systems.living-examples.browser-failed' : 'systems.living-examples.shot-failed', {
              system: options.id,
              ...(shot === null ? {} : { picture: shot.component }),
              attempt,
              error,
            }),
        });
        for (const [key, result] of drawn) {
          if ('reason' in result) {
            reasons.set(key, result.reason);
            continue;
          }
          pictures.set(key, result.png);
          if (dir !== null) await writeFileAtomic(path.join(dir, `${key}.png`), result.png, { createDirs: false }).catch((error: unknown) => ctx.log.warn('systems.living-examples.cache-write-failed', { system: options.id, error: error instanceof Error ? error.name : 'error' }));
        }
      }
    } finally {
      for (const workDir of workDirs) await rm(workDir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    }
  }
  if (dir !== null) await pruneCache(ctx, options.id, dir, [...pictures.keys()]);

  const out: ExampleShot[] = [];
  for (const id of failed) for (const scheme of options.schemes) out.push({ component: id, scheme, png: null, width: 0, height: 0, reason: 'render-failed' });
  for (const key of screens.failed) out.push({ component: key, scheme: 'light', png: null, width: 0, height: 0, reason: 'render-failed' });
  for (const shot of plan) {
    const png = pictures.get(shot.key) ?? null;
    const size = png === null ? null : pngSize(png);
    const scale = shot.size === undefined ? {} : { scale: LIVING_SCREEN_SCALE };
    out.push(
      png !== null && size !== null
        ? { component: shot.component, scheme: shot.scheme, png, width: size.width, height: size.height, reason: null, ...scale }
        : { component: shot.component, scheme: shot.scheme, png: null, width: 0, height: 0, reason: reasons.get(shot.key) ?? 'render-failed', ...scale },
    );
  }
  return out;
};
