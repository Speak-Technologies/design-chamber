// URL capture, the `capture` export job (documentation/specs/phase-3-technical.md AD-17, B17-2, §10,
// §13; phase-3-ways-out.md "URL capture", owner decision D15). Only the user starts it: it is a job
// kind behind the bearer-checked `POST /export-jobs`; the agent has no token and the `dc` CLI has no
// capture command.
//
// Data flow, end to end:
// 1. `prepare` (before the job is queued): the options are checked to the last field, the typed
//    address goes through `checkCaptureUrl` and is resolved once to judge it (`judgeTarget`). A page
//    on this computer is only taken when the body says the user confirmed it, and then only that
//    host and port are allowed. The browser must exist. Nothing is written.
// 2. `run`: an egress proxy on 127.0.0.1 starts for this job; a separate headless browser starts on
//    a fresh throwaway profile with that proxy as its only route (`captureBrowserArgs`), downloads
//    denied, service workers bypassed, every request whose scheme isn't http, https, data or blob
//    failed. The proxy resolves and judges every connection again, so what step 1 saw is advisory:
//    a name that changes its answer meanwhile is judged on the new answer, and connected to it.
//    The proxy only takes hosts the capture's pages asked for (browser-wide `Fetch` notes each
//    one), so the browser's own background traffic is refused before any lookup.
// 3. Per size, the page loads at that width; redirects of the page itself are counted (the sixth
//    stops it); a failure of the page is named from what the proxy refused or the browser said.
//    The page is pictured full length (to `CAPTURE_HEIGHT_MAX`) in strips through the streaming
//    PNG encoder into a staging file under `<design>/.chamber/capture-*/`, capped at the reference
//    picture size, then handed to the references store (`addBytes`) with its source address,
//    which checks it and adds it under a name that never replaces a file.
// 4. Always: the browser is closed, the proxy closed, the profile and the staging folder removed.
//    No HTML, script or resource of the page is kept; only the PNG.

import { lstat, mkdir, mkdtemp, open, readdir, readFile, rm } from 'node:fs/promises';
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import os from 'node:os';
import path from 'node:path';

import type { CaptureOptions, ExportJobBody } from '../../shared/api.ts';
import {
  CAPTURE_HEIGHT_MAX,
  CAPTURE_REDIRECTS_MAX,
  CAPTURE_SIZES_MAX,
  CAPTURE_TIMEOUT_MS,
  CAPTURE_URL_MAX,
  CAPTURE_WIDTH,
  REFERENCE_PICTURE_BYTES_MAX,
} from '../../shared/limits.ts';
import type { DesignJson, Viewport } from '../../shared/types.ts';
import { captureBrowserArgs, CdpError, CdpTimeout, CdpUnavailable, launchOpenOptions, openCdp, type CdpEvent, type CdpSession, type OpenBrowserOptions } from '../check/cdp.ts';
import { PngStitchError } from '../check/png-stitch.ts';
import { isMainDocument, renderMediaFeatures, STAY_ON_PAGE, type CaptureClip, type InspectPage } from '../check/render.ts';
import { STILL_EXPRESSION } from '../check/still.ts';
import type { DesignStore, Logger } from '../context.ts';
import { captureArtboard } from '../export/capture.ts';
import { JobFailed, type ExportKindHandler, type JobFailure, type JobOutcome, type JobRun, type PreparedJob } from '../export/jobs.ts';
import { NO_BROWSER_SENTENCE } from '../export/plan.ts';
import { createPngWriter, PictureTooLarge, PngStreamError, type PngWriter } from '../export/png-stream.ts';
import { UNDRIVABLE_SENTENCE } from '../export/runners.ts';
import { ApiError } from '../http.ts';
import { resolveInside, samePath } from '../paths.ts';
import type { ReferencesService } from '../references/store.ts';
import { removeStaleWorkDirs, thumbWorkParent } from '../thumbnails.ts';
import { checkCaptureUrl, judgeTarget, notFoundSentence, type AllowedLoopback, type CaptureUrl } from './address-policy.ts';
import { PROXY_MARK_HEADER, startEgressProxy, type Connect, type EgressProxy, type Lookup, type ProxyEvent } from './egress-proxy.ts';

// ---- sentences (spec §10, AD-17 point 8) ----

export const CONFIRM_SENTENCE = 'This is a page on this computer, like your running app. Capture it?';
export const NOT_CONFIRMED_SENTENCE = 'This page is on this computer. Confirm it before capturing.';
export const CERTIFICATE_SENTENCE = "The site's certificate isn't valid, so it wasn't captured.";
export const REDIRECTS_SENTENCE = 'Too many redirects.';
export const EMPTY_PAGE_SENTENCE = 'The page was empty, so nothing was captured.';
export const TOO_MUCH_SENTENCE = "The page is over 50 MB, so it wasn't captured.";
export const BAD_OPTIONS_SENTENCE = "That capture request isn't one Design Chamber understands.";
export const tooLongSentence = (address: string): string => `Couldn't capture ${address}: it took too long.`;
export const couldNotSentence = (address: string): string => `Couldn't capture ${address}.`;
export const tooBigPictureSentence = (address: string): string => `The picture of ${address} is over 10 MB, the most a reference can be, so it wasn't kept.`;

const WORK_PREFIX = 'dc-capture-';
const STAGING_PREFIX = 'capture-';
/** A leftover of a capture: its prefix and `mkdtemp`'s six letters and digits, nothing else. */
const WORK_NAME = /^dc-capture-[A-Za-z0-9]{6}$/;
const STAGING_NAME = /^capture-[A-Za-z0-9]{6}$/;
const BROWSER_START_MS = 20_000;
/** Time kept back from the budget for picturing the page once it has loaded. */
const CAPTURE_RESERVE_MS = 4_000;
const LOOKUP_TIMEOUT_MS = 5_000;
const COMMAND_TIMEOUT_MS = 8_000;
const DEFAULT_HEIGHT = 800;
// `document.fonts.ready` stays pending while the document is still loading (a hanging image), so it is bounded.
const SETTLE_EXPRESSION = `(async () => {
  try { await Promise.race([document.fonts.ready, new Promise((resolve) => setTimeout(resolve, 1000))]); } catch (e) {}
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  await new Promise((resolve) => setTimeout(resolve, 400));
  return true;
})()`;
const FRAMES_EXPRESSION = '(async () => { await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))); return true; })()';
/** Empty: no body, or a body with no element and no text (an empty document still has the viewport's height). */
const HAS_CONTENT_EXPRESSION = "(() => { const body = document.body; return !!body && (body.childElementCount > 0 || (body.textContent || '').trim() !== ''); })()";
/** Schemes a captured page may load. Every request passes through the proxy as well; this only stops `file:` and friends early. */
const ALLOWED_SCHEMES = /^(https?|data|blob):/i;

// ---- options (pure) ----

/** `CaptureOptions` from an untrusted body: closed keys, exact types. */
export const parseCaptureOptions = (value: unknown): CaptureOptions => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ApiError('bad-request', BAD_OPTIONS_SENTENCE);
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.some((key) => key !== 'url' && key !== 'allowLoopback' && key !== 'sizes')) throw new ApiError('bad-request', BAD_OPTIONS_SENTENCE);
  const { url, allowLoopback, sizes } = record;
  if (typeof url !== 'string' || url.length > CAPTURE_URL_MAX * 2) throw new ApiError('bad-request', BAD_OPTIONS_SENTENCE);
  if (typeof allowLoopback !== 'boolean') throw new ApiError('bad-request', BAD_OPTIONS_SENTENCE);
  if (sizes !== 'default' && sizes !== 'design') throw new ApiError('bad-request', BAD_OPTIONS_SENTENCE);
  return { url, allowLoopback, sizes };
};

// ---- sizes and names (pure) ----

/** One picture to take: the page at `viewport` (width, and the height it is shown at), saved as `name`. */
export type CaptureSize = { viewport: Viewport; name: string };

/** The host as a file name part: lower case, letters, digits, dots and dashes only. */
export const hostFilePart = (target: Pick<CaptureUrl, 'host'>): string => {
  const cleaned = target.host
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 60)
    .replace(/[.-]+$/g, '');
  return cleaned === '' ? 'page' : cleaned;
};

const labelFilePart = (viewport: Viewport): string => {
  const words = viewport.label.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const joined = words.join('-').slice(0, 30).replace(/-+$/, '');
  return joined === '' ? viewport.id.toLowerCase() : joined;
};

/**
 * What to picture (B17-2): `default` one picture at `CAPTURE_WIDTH`, named `<host>.png`; `design` one
 * per distinct viewport width of the design (first viewport of each width, at most
 * `CAPTURE_SIZES_MAX`), named `<host>-<label>.png`. A design with no viewports takes the default.
 */
export const captureSizes = (design: Pick<DesignJson, 'viewports'>, target: Pick<CaptureUrl, 'host'>, mode: CaptureOptions['sizes']): CaptureSize[] => {
  const host = hostFilePart(target);
  if (mode === 'design') {
    const seen = new Set<number>();
    const sizes: CaptureSize[] = [];
    for (const viewport of design.viewports) {
      if (seen.has(viewport.width) || sizes.length >= CAPTURE_SIZES_MAX) continue;
      seen.add(viewport.width);
      sizes.push({ viewport, name: `${host}-${labelFilePart(viewport)}.png` });
    }
    // Two labels that clean to the same text: the second keeps its width.
    const names = new Set<string>();
    for (const size of sizes) {
      if (names.has(size.name)) size.name = `${host}-${labelFilePart(size.viewport)}-${size.viewport.width}.png`;
      names.add(size.name);
    }
    if (sizes.length > 0) return sizes;
  }
  return [{ viewport: { id: 'capture', label: 'Capture', width: CAPTURE_WIDTH, height: DEFAULT_HEIGHT }, name: `${host}.png` }];
};

// ---- naming a failure (pure) ----

/** The host and port a URL connects to, as the proxy records them. */
export const hostPortOf = (url: string): { host: string; port: number } | null => {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.+$/, '');
    return { host, port: parsed.port === '' ? (parsed.protocol === 'https:' ? 443 : 80) : Number(parsed.port) };
  } catch {
    return null;
  }
};

/**
 * The sentence for a page that did not load: what the proxy refused or failed for the page's own
 * host and port (the last hop), else what the browser said, else a plain "couldn't capture".
 */
export const pageFailureSentence = (input: { display: string; lastUrl: string | null; errorText: string | null; events: readonly ProxyEvent[]; redirects: boolean }): string => {
  if (input.redirects || input.errorText === 'net::ERR_TOO_MANY_REDIRECTS') return REDIRECTS_SENTENCE;
  const hop = input.lastUrl === null ? null : hostPortOf(input.lastUrl);
  const failed = hop === null ? undefined : [...input.events].reverse().find((event) => event.kind === 'failed' && event.host === hop.host && event.port === hop.port);
  if (failed !== undefined && failed.kind === 'failed') {
    if (failed.reason === 'timeout') return tooLongSentence(input.display);
    if (failed.reason === 'limit') return TOO_MUCH_SENTENCE;
    return failed.message;
  }
  const error = input.errorText ?? '';
  if (/^net::ERR_(CERT_|SSL_|BAD_SSL_)/.test(error)) return CERTIFICATE_SENTENCE;
  if (error === 'net::ERR_TIMED_OUT' || error === 'net::ERR_CONNECTION_TIMED_OUT') return tooLongSentence(input.display);
  return couldNotSentence(input.display);
};

/** The note for files a loaded page asked for that the proxy refused (subresources, never the page itself). */
export const blockedNote = (events: readonly ProxyEvent[], page: { host: string; port: number } | null): string | null => {
  const blocked = events.filter((event) => event.kind === 'failed' && event.reason === 'blocked' && !(page !== null && event.host === page.host && event.port === page.port));
  if (blocked.length === 0) return null;
  return blocked.length === 1 ? 'Left out 1 file the page asked for from a private network address.' : `Left out ${blocked.length} files the page asked for from private network addresses.`;
};

/** A redirect the browser made itself (HTTPS upgrade, HSTS), not the site: it doesn't count toward the cap. */
export const isInternalRedirect = (response: unknown): boolean => {
  const headers = (response as { headers?: Record<string, unknown> } | null)?.headers ?? {};
  return Object.keys(headers).some((name) => name.toLowerCase() === 'non-authoritative-reason');
};

// ---- the browser ----

export type CaptureBrowser = { session: CdpSession; close: () => Promise<void> };

export type CaptureDeps = {
  store: Pick<DesignStore, 'get'>;
  references: Pick<ReferencesService, 'addBytes'>;
  log: Logger;
  browserPath: () => string | null;
  /** Design Chamber's own port (never captured, also under the confirm); null when unknown. */
  servicePort: () => number | null;
  /** Test seams for the proxy: production resolves with the OS and connects by IP. */
  lookup?: Lookup;
  connect?: Connect;
  /** The page budget (default `CAPTURE_TIMEOUT_MS`), counted once the browser is up. */
  timeoutMs?: number;
  /** Test seam: start the browser with these args (default `openCdp`). */
  openBrowser?: (browserPath: string, args: string[], launch: OpenBrowserOptions) => Promise<CdpSession>;
  now?: () => Date;
  clock?: () => number;
  platform?: NodeJS.Platform;
  isRoot?: () => boolean;
  tmpdir?: () => string;
};

const defaultLookup: Lookup = async (host) => (await dnsLookup(host, { all: true, verbatim: true })).map((answer) => ({ address: answer.address, family: answer.family }));

/** The addresses the typed host means now: the literal, or one lookup (advisory: the proxy looks again and judges that). */
const resolveTarget = async (target: CaptureUrl, lookup: Lookup): Promise<string[]> => {
  if (target.literal !== null || isIP(target.host) !== 0) return [target.host];
  try {
    const answers = await Promise.race([
      lookup(target.host),
      new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('lookup timed out')), LOOKUP_TIMEOUT_MS).unref();
      }),
    ]);
    return answers.map((answer) => answer.address);
  } catch {
    throw new ApiError('invalid', notFoundSentence(target.display));
  }
};

export type CaptureCheck = { verdict: 'ok' | 'confirm-local' | 'refused'; url: string; message: string | null; target: CaptureUrl | null };

/** `POST /capture-check` and `prepare`: the typed address judged with what it resolves to now. No page is loaded. */
export const checkCapture = async (text: unknown, deps: Pick<CaptureDeps, 'lookup' | 'servicePort'>): Promise<CaptureCheck> => {
  const parsed = checkCaptureUrl(text);
  if (!parsed.ok) return { verdict: 'refused', url: typeof text === 'string' ? text.trim().slice(0, CAPTURE_URL_MAX) : '', message: parsed.message, target: null };
  const { target } = parsed;
  let addresses: string[];
  try {
    addresses = await resolveTarget(target, deps.lookup ?? defaultLookup);
  } catch (error) {
    return { verdict: 'refused', url: target.href, message: error instanceof ApiError ? error.message : notFoundSentence(target.display), target };
  }
  const verdict = judgeTarget(target, addresses, deps.servicePort());
  if (verdict.verdict === 'refused') return { verdict: 'refused', url: target.href, message: verdict.message, target };
  if (verdict.verdict === 'confirm-local') return { verdict: 'confirm-local', url: target.href, message: CONFIRM_SENTENCE, target };
  return { verdict: 'ok', url: target.href, message: null, target };
};

/** `<design>/.chamber/` as a plain folder of this design (never a link out), made when missing. */
const chamberDir = async (designDir: string): Promise<string> => {
  const lexical = path.join(designDir, '.chamber');
  await mkdir(lexical, { recursive: true });
  const info = await lstat(lexical);
  const real = await resolveInside(designDir, ['.chamber']);
  if (!info.isDirectory() || info.isSymbolicLink() || !samePath(real, lexical)) throw new JobFailed('chamber-link', "This design's .chamber entry is not a normal folder, so Design Chamber can't capture into it.");
  return lexical;
};

/** Why the run's own signal was aborted. */
type StopReason = 'timeout' | 'limit';

class Stopped extends Error {
  readonly reason: StopReason;
  constructor(reason: StopReason) {
    super(reason);
    this.reason = reason;
  }
}

type PageOutcome = { ok: true; bytes: number; notes: string[] } | { ok: false; message: string; fatal: boolean };

/**
 * One size: a new tab through the proxy, loaded and pictured into `stagedFile`. Answers the PNG's
 * size, or why it failed (`fatal`: the page itself failed, so other sizes would fail the same way).
 */
const captureOnePage = async (input: {
  session: CdpSession;
  proxy: EgressProxy;
  target: CaptureUrl;
  size: CaptureSize;
  stagedFile: string;
  loadBy: number;
  clock: () => number;
  stopped: () => StopReason | null;
}): Promise<PageOutcome> => {
  const { session, proxy, target, size, clock } = input;
  const { targetId } = await session.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await session.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
  const send = <T = Record<string, unknown>>(method: string, params: object = {}, timeoutMs: number = COMMAND_TIMEOUT_MS): Promise<T> => session.send<T>(method, params, { sessionId, timeoutMs });
  const mine = (event: CdpEvent): boolean => event.sessionId === sessionId;
  const offs: (() => void)[] = [];
  let mainRequestId: string | null = null;
  let lastUrl: string | null = null;
  let redirects = 0;
  let tooManyRedirects = false;
  let markedByProxy = false;
  let mainFailed: string | null = null;
  let loaded = false;
  let contentLoaded = false;
  let picturing = false;
  let wake: () => void = () => undefined;
  const changed = (): void => wake();

  try {
    offs.push(
      session.on('Fetch.requestPaused', (event) => {
        if (!mine(event)) return;
        const requestId = String(event.params.requestId);
        const url = String((event.params.request as { url?: unknown } | undefined)?.url ?? '');
        // The page being pictured stays: a splash that moves on when its entrance is ended goes nowhere, not even to the proxy.
        if (picturing && isMainDocument(event.params, targetId)) {
          send('Fetch.fulfillRequest', { requestId, ...STAY_ON_PAGE }).catch(() => undefined);
          return;
        }
        // Chrome reports a redirect (`requestWillBeSent`) before it pauses the next hop here, so the
        // hop past the cap is failed for certain, not only raced by `Page.stopLoading`.
        const pastCap = tooManyRedirects && mainRequestId !== null && String(event.params.networkId ?? '') === mainRequestId;
        const method = ALLOWED_SCHEMES.test(url) && !pastCap ? 'Fetch.continueRequest' : 'Fetch.failRequest';
        send(method, method === 'Fetch.failRequest' ? { requestId, errorReason: 'BlockedByClient' } : { requestId }).catch(() => undefined);
      }),
      session.on('Network.requestWillBeSent', (event) => {
        if (!mine(event) || event.params.type !== 'Document' || event.params.frameId !== targetId) return;
        const requestId = String(event.params.requestId);
        if (mainRequestId === null || requestId === mainRequestId || event.params.redirectResponse !== undefined) {
          mainRequestId = requestId;
          lastUrl = String((event.params.request as { url?: unknown } | undefined)?.url ?? '');
          if (event.params.redirectResponse !== undefined && !isInternalRedirect(event.params.redirectResponse)) {
            redirects += 1;
            if (redirects > CAPTURE_REDIRECTS_MAX && !tooManyRedirects) {
              tooManyRedirects = true;
              send('Page.stopLoading').catch(() => undefined);
              changed();
            }
          }
        }
      }),
      session.on('Network.responseReceived', (event) => {
        if (!mine(event) || String(event.params.requestId) !== mainRequestId) return;
        const headers = (event.params.response as { headers?: Record<string, unknown> } | undefined)?.headers ?? {};
        if (Object.keys(headers).some((name) => name.toLowerCase() === PROXY_MARK_HEADER)) {
          markedByProxy = true;
          changed();
        }
      }),
      session.on('Network.loadingFailed', (event) => {
        if (!mine(event) || String(event.params.requestId) !== mainRequestId) return;
        mainFailed = String(event.params.errorText ?? 'failed');
        changed();
      }),
      session.on('Page.loadEventFired', (event) => {
        if (!mine(event)) return;
        loaded = true;
        changed();
      }),
      session.on('Page.domContentEventFired', (event) => {
        if (!mine(event)) return;
        contentLoaded = true;
        changed();
      }),
      session.on('Page.javascriptDialogOpening', (event) => {
        if (mine(event)) send('Page.handleJavaScriptDialog', { accept: false }).catch(() => undefined);
      }),
    );

    await send('Page.enable');
    await send('Network.enable');
    await send('Network.setBypassServiceWorker', { bypass: true });
    await send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
    await send('Emulation.setEmulatedMedia', { features: renderMediaFeatures('light') });
    await send('Emulation.setDeviceMetricsOverride', { width: size.viewport.width, height: size.viewport.height, deviceScaleFactor: 1, mobile: false });

    const failure = (errorText: string | null): PageOutcome => ({
      ok: false,
      fatal: true,
      message: pageFailureSentence({ display: target.display, lastUrl: lastUrl ?? target.href, errorText, events: proxy.events(), redirects: tooManyRedirects }),
    });

    let navigation: { frameId?: string; errorText?: string };
    try {
      navigation = await send<{ frameId?: string; errorText?: string }>('Page.navigate', { url: target.href }, Math.max(1000, input.loadBy - clock()));
    } catch (error) {
      // A server that never answers keeps the navigation open past the time kept for loading.
      if (error instanceof CdpTimeout && input.stopped() === null) return { ok: false, fatal: true, message: tooLongSentence(target.display) };
      throw error;
    }
    if (navigation.errorText !== undefined && navigation.errorText !== '') return failure(navigation.errorText);

    // Wait for the load event, a failure of the page, or the time kept for loading to run out.
    while (!loaded && !tooManyRedirects && !markedByProxy && mainFailed === null && input.stopped() === null) {
      const left = input.loadBy - clock();
      if (left <= 0) break;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      wake = () => undefined;
    }
    const stop = input.stopped();
    if (stop !== null) throw new Stopped(stop);
    if (tooManyRedirects || markedByProxy || mainFailed !== null) return failure(mainFailed);
    const notes: string[] = [];
    if (!loaded) {
      // A page whose load never ends (a hanging file, a stream): what it showed is pictured, if it showed anything.
      if (!contentLoaded) return { ok: false, fatal: true, message: tooLongSentence(target.display) };
      notes.push(`${target.display} was still loading, so the picture shows the page as it was then.`);
    }

    picturing = true;
    const { executionContextId } = await send<{ executionContextId: number }>('Page.createIsolatedWorld', { frameId: navigation.frameId ?? targetId, worldName: 'dc-capture' });
    const evaluate = async (expression: string, awaitPromise: boolean): Promise<unknown> => {
      const answer = await send<{ result?: { value?: unknown }; exceptionDetails?: unknown }>('Runtime.evaluate', { expression, contextId: executionContextId, awaitPromise, returnByValue: true, timeout: COMMAND_TIMEOUT_MS });
      return answer.exceptionDetails === undefined ? (answer.result?.value ?? null) : null;
    };
    await evaluate(SETTLE_EXPRESSION, true);
    // Entrances are taken to their end before the page is measured and before each strip; a script cut short leaves it.
    const still = async (): Promise<void> => {
      await evaluate(STILL_EXPRESSION, true).catch(() => undefined);
    };
    await still();
    if ((await evaluate(HAS_CONTENT_EXPRESSION, false)) !== true) return { ok: false, fatal: true, message: EMPTY_PAGE_SENTENCE };

    const page: InspectPage = {
      evaluate: (expression, options) => evaluate(expression, options.awaitPromise),
      scrollTo: async (y) => {
        await evaluate(`window.scrollTo({ top: ${Math.max(0, Math.floor(y))}, behavior: 'instant' }); ${FRAMES_EXPRESSION}`, true);
      },
      capture: async (clip: CaptureClip) => {
        await still();
        const shot = await send<{ data: string }>('Page.captureScreenshot', {
          format: 'png',
          clip: { x: clip.x ?? 0, y: clip.y, width: clip.width ?? size.viewport.width, height: clip.height, scale: clip.scale ?? 1 },
          ...(clip.beyond === true ? { captureBeyondViewport: true } : {}),
        });
        return Buffer.from(shot.data, 'base64');
      },
      save: async () => {
        throw new Error('A capture never saves check slices.');
      },
      forceState: async () => false,
      computedStyle: async () => null,
      animationFrames: async () => null,
    };

    let handle: Awaited<ReturnType<typeof open>> | null = null;
    let writer: PngWriter | null = null;
    try {
      const result = await captureArtboard(page, { viewport: size.viewport, length: 'full', deviceScale: 1, mode: 'picture', sideMax: CAPTURE_HEIGHT_MAX, probe: null }, async (picture) => {
        handle = await open(input.stagedFile, 'wx');
        writer = await createPngWriter(handle, picture.width, picture.height, { maxBytes: REFERENCE_PICTURE_BYTES_MAX });
        const opened = writer;
        return { writeRows: (rows, channels) => opened.writeRows(rows, channels) };
      });
      // Both were set by the sink callback, which `captureArtboard` always calls before it returns.
      const done = writer as PngWriter | null;
      if (done === null) throw new PngStreamError('The picture was never opened.');
      const { bytes } = await done.finish();
      if (result.cut) notes.push(`${target.display} is taller than ${CAPTURE_HEIGHT_MAX.toLocaleString('en-US')} px, so the picture stops there.`);
      return { ok: true, bytes, notes };
    } catch (error) {
      (writer as PngWriter | null)?.abort();
      if (error instanceof PictureTooLarge) return { ok: false, fatal: false, message: tooBigPictureSentence(target.display) };
      if (error instanceof PngStitchError || error instanceof PngStreamError) return { ok: false, fatal: false, message: couldNotSentence(target.display) };
      throw error;
    } finally {
      await (handle as Awaited<ReturnType<typeof open>> | null)?.close().catch(() => undefined);
    }
  } finally {
    for (const off of offs) off();
    await session.send('Target.closeTarget', { targetId }, { timeoutMs: 3000 }).catch(() => undefined);
  }
};

/** A prepared capture: the address judged, the loopback target (only when confirmed), the sizes. */
type CapturePlan = { slug: string; designDir: string; target: CaptureUrl; allowLoopback: AllowedLoopback | null; sizes: CaptureSize[]; browserPath: string };

const runCapture = async (deps: CaptureDeps, plan: CapturePlan, job: JobRun): Promise<JobOutcome> => {
  const clock = deps.clock ?? Date.now;
  const now = deps.now ?? ((): Date => new Date());
  const platform = deps.platform ?? process.platform;
  const { target } = plan;
  const total = plan.sizes.length;
  const stop = new AbortController();
  let stopReason: StopReason | null = null;
  const stopWith = (reason: StopReason): void => {
    if (stopReason !== null) return;
    stopReason = reason;
    stop.abort(reason);
  };
  const onJobAbort = (): void => stop.abort('job');
  job.signal.addEventListener('abort', onJobAbort, { once: true });
  if (job.signal.aborted) onJobAbort();

  let proxy: EgressProxy | null = null;
  let session: CdpSession | null = null;
  let workDir: string | null = null;
  let staging: string | null = null;
  let budgetTimer: NodeJS.Timeout | undefined;
  const saved: { name: string; bytes: number }[] = [];
  const failed: JobFailure[] = [];
  const notes: string[] = [];
  try {
    job.progress(0, total, `Capturing ${target.display}`);
    // One budget for the whole job (AD-17: the proxy lives at most this long), browser start included;
    // the last part of it is kept for picturing the page.
    const budgetMs = deps.timeoutMs ?? CAPTURE_TIMEOUT_MS;
    const deadline = Math.min(job.deadlineAt, clock() + budgetMs);
    budgetTimer = setTimeout(() => stopWith('timeout'), Math.max(0, deadline - clock()));
    const loadBy = deadline - Math.min(CAPTURE_RESERVE_MS, Math.floor(budgetMs / 2));
    // The hosts the capture's pages asked for (the page's own from the start), filled from the
    // browser-wide request interception below: the proxy connects to no other host, so Chrome's own
    // background traffic never leaves, whichever of it the flags miss.
    const asked = new Set<string>([target.host]);
    let askedOnly = true;
    proxy = await startEgressProxy({
      allowLoopback: plan.allowLoopback,
      servicePort: deps.servicePort(),
      allowHost: (host) => !askedOnly || asked.has(host),
      signal: stop.signal,
      ...(deps.lookup !== undefined ? { lookup: deps.lookup } : {}),
      ...(deps.connect !== undefined ? { connect: deps.connect } : {}),
      onLimit: () => stopWith('limit'),
    });

    // The profile: the OS temp folder, or the design's `.chamber/` on Linux (Snap and Flatpak browsers have their own /tmp).
    const tmp = deps.tmpdir?.() ?? os.tmpdir();
    let parent = thumbWorkParent(platform, plan.designDir, tmp);
    const chamber = await chamberDir(plan.designDir);
    await removeStaleWorkDirs(chamber, STAGING_NAME);
    if (parent !== tmp) {
      parent = chamber;
      await removeStaleWorkDirs(parent, WORK_NAME);
    }
    workDir = await mkdtemp(path.join(parent, WORK_PREFIX));
    staging = await mkdtemp(path.join(chamber, STAGING_PREFIX));
    const isRoot = deps.isRoot?.() ?? process.getuid?.() === 0;
    const args = captureBrowserArgs({ workDir, platform, isRoot, join: path.join, proxyPort: proxy.port });
    const launch = launchOpenOptions({ signal: stop.signal }, BROWSER_START_MS);
    try {
      session = deps.openBrowser !== undefined ? await deps.openBrowser(plan.browserPath, args, { signal: stop.signal }) : await openCdp(plan.browserPath, args, launch);
    } catch (error) {
      if (stop.signal.aborted) throw error;
      if (error instanceof CdpUnavailable) throw new JobFailed('no-browser', UNDRIVABLE_SENTENCE);
      throw error;
    }
    const opened = session;
    stop.signal.addEventListener('abort', () => void opened.close(), { once: true });
    await opened.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => undefined);
    // Browser-wide interception sees every request a page, its cross-site frames and its workers
    // make, and none of the browser's own: each host is noted before the request goes on.
    opened.on('Fetch.requestPaused', (event) => {
      if (event.sessionId !== undefined) return;
      const hop = hostPortOf(String((event.params.request as { url?: unknown } | undefined)?.url ?? ''));
      if (hop !== null) asked.add(hop.host);
      opened.send('Fetch.continueRequest', { requestId: String(event.params.requestId) }).catch(() => undefined);
    });
    try {
      await opened.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
    } catch (error) {
      if (stop.signal.aborted) throw error;
      // A browser without browser-wide interception: the address policy alone judges every host.
      askedOnly = false;
      deps.log.warn('capture.no-request-watch', { job: job.id, slug: plan.slug });
    }

    const pageHop = hostPortOf(target.href);
    for (const [index, size] of plan.sizes.entries()) {
      job.progress(index, total, total === 1 ? `Capturing ${target.display}` : `Capturing ${target.display} at ${size.viewport.label}`);
      const stagedFile = path.join(staging, `${index}.png`);
      let outcome: PageOutcome;
      try {
        outcome = await captureOnePage({ session: opened, proxy, target, size, stagedFile, loadBy, clock, stopped: () => stopReason });
      } catch (error) {
        if (job.signal.aborted) throw error;
        if (stopReason !== null) throw new Stopped(stopReason);
        throw error;
      }
      if (!outcome.ok) {
        if (outcome.fatal) {
          if (saved.length === 0) throw new JobFailed('page-failed', outcome.message);
          failed.push({ screen: target.display, viewport: size.viewport.label, reason: outcome.message });
          break;
        }
        failed.push({ screen: target.display, viewport: size.viewport.label, reason: outcome.message });
        continue;
      }
      if (job.signal.aborted) throw new Error('cancelled');
      const bytes = await readFile(stagedFile);
      const added = await deps.references.addBytes(plan.slug, { name: size.name, bytes, note: '', source: { url: target.href, capturedAt: now().toISOString(), width: size.viewport.width } });
      if (added.reference === null) {
        failed.push({ screen: target.display, viewport: size.viewport.label, reason: added.refused?.reason ?? couldNotSentence(target.display) });
        continue;
      }
      saved.push({ name: added.reference.name, bytes: added.reference.bytes });
      for (const note of outcome.notes) if (!notes.includes(note)) notes.push(note);
    }
    const blocked = blockedNote(proxy.events(), pageHop);
    if (blocked !== null) {
      notes.push(blocked);
      deps.log.info('capture.subresources-blocked', { job: job.id, slug: plan.slug, count: proxy.events().filter((event) => event.kind === 'failed' && event.reason === 'blocked').length });
    }
  } catch (error) {
    if (job.signal.aborted) throw error;
    const reason = error instanceof Stopped ? error.reason : stopReason;
    if (reason !== null) {
      const message = reason === 'limit' ? TOO_MUCH_SENTENCE : tooLongSentence(target.display);
      if (saved.length === 0) throw new JobFailed(reason === 'limit' ? 'too-large' : 'timeout', message);
      // Some sizes are saved: the job is done with the rest named as not captured.
      for (const size of plan.sizes.slice(saved.length + failed.length)) failed.push({ screen: target.display, viewport: size.viewport.label, reason: message });
    } else if (error instanceof JobFailed || error instanceof ApiError) {
      throw error;
    } else if ((error instanceof CdpUnavailable || error instanceof CdpError) && saved.length === 0) {
      // The browser closed under the page or answered a command with an error: the page couldn't be pictured.
      throw new JobFailed('browser-failed', couldNotSentence(target.display));
    } else if (saved.length === 0) {
      throw error;
    } else {
      // Some sizes are saved and in the drawer: the job reports them, and the rest as not captured.
      deps.log.warn('capture.partial', { job: job.id, slug: plan.slug, error: error instanceof Error ? error.name : 'unknown' });
      for (const size of plan.sizes.slice(saved.length + failed.length)) failed.push({ screen: target.display, viewport: size.viewport.label, reason: couldNotSentence(target.display) });
    }
  } finally {
    clearTimeout(budgetTimer);
    job.signal.removeEventListener('abort', onJobAbort);
    await session?.close().catch(() => undefined);
    await proxy?.close().catch(() => undefined);
    // Chrome can hold files a moment after it exits (Windows): retried, never fatal.
    if (workDir !== null) await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
    if (staging !== null) await rm(staging, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  }
  if (saved.length === 0) throw new JobFailed('nothing-saved', failed[0]?.reason ?? couldNotSentence(target.display));
  if (saved.length > 1) notes.unshift(`Saved ${saved.map((one) => one.name).join(', ')} to references.`);
  job.progress(total, total, `Captured ${target.display}`);
  return { path: saved[0]?.name ?? null, bytes: saved.reduce((sum, one) => sum + one.bytes, 0), failed, notes };
};

/** The `capture` kind of the export job engine (AD-1: its own lane, one per design). */
export const createCaptureKind = (deps: CaptureDeps): ExportKindHandler => ({
  lane: 'capture',
  prepare: async (body: ExportJobBody): Promise<PreparedJob> => {
    if (body.kind !== 'capture') throw new ApiError('bad-request', BAD_OPTIONS_SENTENCE);
    const options = parseCaptureOptions(body.options);
    const record = await deps.store.get(body.slug); // 404 when the design is gone
    const check = await checkCapture(options.url, deps);
    if (check.verdict === 'refused' || check.target === null) throw new ApiError('invalid', check.message ?? couldNotSentence(options.url));
    const target = check.target;
    if (check.verdict === 'confirm-local' && !options.allowLoopback) throw new ApiError('invalid', NOT_CONFIRMED_SENTENCE);
    const browserPath = deps.browserPath();
    if (browserPath === null) throw new ApiError('invalid', NO_BROWSER_SENTENCE);
    const plan: CapturePlan = {
      slug: body.slug,
      designDir: record.path,
      target,
      // The confirm covers exactly the typed host and port, and only an address on this computer.
      allowLoopback: check.verdict === 'confirm-local' ? { host: target.host, port: target.port } : null,
      sizes: captureSizes(record.design, target, options.sizes),
      browserPath,
    };
    const total = plan.sizes.length;
    return {
      title: `Capture of ${target.display}`,
      total,
      label: `Capturing ${target.display}`,
      run: (job) => runCapture(deps, plan, job),
    };
  },
});

/**
 * At service start (KI-48): what a capture cut off by the service stopping left behind, on every
 * platform. The browser profile (`dc-capture-*`) in the OS temp folder (Windows, macOS) and in each
 * design's `.chamber/` (Linux), and the staging folder (`capture-*`) in each `.chamber/`. Only names
 * a capture makes, only folders, never through a link, and only when older than the stale age
 * (`removeStaleWorkDirs`, 10 minutes), far past the longest a capture runs, so a capture that is
 * running (this service's or another's on the same folder) keeps its folders. Never throws.
 */
export const sweepCaptureLeftovers = async (input: { root: string; tmpdir: string }): Promise<void> => {
  await removeStaleWorkDirs(input.tmpdir, WORK_NAME);
  const designs = await readdir(input.root, { withFileTypes: true }).catch(() => []);
  for (const design of designs) {
    if (!design.isDirectory()) continue;
    try {
      const lexical = path.join(input.root, design.name, '.chamber');
      // A plain folder, never a link; `resolveInside` throws for one that leads out of the designs folder.
      if (!(await lstat(lexical)).isDirectory()) continue;
      const real = await resolveInside(input.root, [design.name, '.chamber']);
      await removeStaleWorkDirs(real, WORK_NAME);
      await removeStaleWorkDirs(real, STAGING_NAME);
    } catch {
      // No `.chamber`, or one that is not ours to sweep.
    }
  }
};

/** The service's own port, from the variable the host starts it with; null when absent (tests). */
export const servicePortFromEnv = (env: NodeJS.ProcessEnv = process.env): number | null => {
  const port = Number(env.OPENCHAMBER_SERVICE_PORT);
  return Number.isInteger(port) && port > 0 && port <= 65_535 ? port : null;
};
