// The rendering half of a check (documentation/specs/agent-render-and-check.md §4.3): each
// artboard (one screen at one viewport) is bundled like the in-app wall renders it, served to
// headless Chrome from memory under a CSP that mirrors the guest frame, measured by the probe and
// captured as PNG slices. The page may not reach the network: every request but the one document
// is failed here, and the browser itself has no DNS and a dead proxy (`checkBrowserArgs`).

import {
  CHECK_ARTBOARD_TIMEOUT_MS,
  CHECK_DETAIL_MAX,
  CHECK_RUN_BUDGET_MS,
  CHECK_SLICES_MAX,
  CHECK_TEXT_ELEMENTS_MAX,
  CHECK_TOOL_TIMEOUT_MS,
} from '../../shared/limits.ts';
import { cleanDetail, normalizeExternalUrl } from '../../shared/checks.ts';
import type { ArtboardCheck, CheckFindingData, DesignKind, Viewport } from '../../shared/types.ts';
import { analyzeProbe, capPerCode, sanitizeProbe } from './analyze.ts';
import { printPageFindings } from './print-pages.ts';
import { printPageCount, printPagesShown } from '../../shared/sizes.ts';
import { CdpError, CdpTimeout, CdpUnavailable, DEFAULT_LAUNCH_BUDGET_MS, type CdpEvent, type CdpSession, type OpenBrowserOptions } from './cdp.ts';
import { STILL_EXPRESSION } from './still.ts';

/** The response header every design document is served with: the guest frame's rules, offline. */
export const CHECK_CSP = [
  'sandbox allow-scripts',
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' data: blob:",
  "style-src 'unsafe-inline' data: blob:",
  'img-src data: blob:',
  'font-src data: blob:',
  'media-src data: blob:',
  'frame-src data: blob:',
  "connect-src 'none'",
  "form-action 'none'",
].join('; ');

/**
 * The media features a render sets, so what it draws and reports never follows the machine's own settings:
 * Windows with animations off has Chrome report reduced motion, and high contrast forces colours. Chrome
 * puts a feature left out of a later call back to the machine's value, so every call sends them all.
 */
export const renderMediaFeatures = (scheme: 'light' | 'dark', motion: 'no-preference' | 'reduce' = 'no-preference'): { name: string; value: string }[] => [
  { name: 'prefers-color-scheme', value: scheme },
  { name: 'prefers-reduced-motion', value: motion },
  { name: 'prefers-reduced-transparency', value: 'no-preference' },
  { name: 'prefers-contrast', value: 'no-preference' },
  { name: 'forced-colors', value: 'none' },
];

/** The synthetic origin documents are served from. `.invalid` never resolves. */
export const DOCUMENT_ORIGIN = 'https://design.invalid';

/**
 * One artboard to render. `scheme` is the colour scheme the page is emulated in (absent: light, as every
 * design artboard); the system board's dark pass sets `dark` (system-builder-depth D8).
 */
export type PlannedArtboard = {
  file: string;
  screen: string | null;
  viewport: Viewport;
  scheme?: 'light' | 'dark';
  /** Device pixels per CSS px (`deviceScaleFactor`); absent: 1, as every check artboard. Picture exports set 1 or 2, the wall its scale (Phase 3 AD-2). */
  scale?: number;
  /** Nothing behind the page (a whiteboard's PNG with no background); absent: Chrome's white, as every other render. */
  transparent?: boolean;
  /**
   * Phase 4 sizes (AD-C7): `print` renders this artboard with print styles (`Emulation.setEmulatedMedia`
   * media `print`), for this artboard only, and the design check pictures it one PNG per print page.
   */
  media?: 'print';
  /** The design check's extra picture of a responsive board at the width the user dragged it to (the viewport's `width` is that width). */
  arranged?: number;
};

/**
 * A document to serve. `trusted` is only ever set for a document Design Chamber writes itself (the
 * export's wall picture, Phase 3 AD-4): it is served with `TRUSTED_DOCUMENT_CSP`, which lets its
 * `<img>` load the pictures in `RenderDeps.resources` from the document origin. A design document is
 * never trusted: it keeps `CHECK_CSP` and the resources are not served to it.
 */
export type LoadedDocument = { ok: true; html: string; trusted?: boolean } | { ok: false; reason: 'missing' | 'too-large' };

/**
 * A trusted document's CSP: no page script (`script-src 'none'`; the sandbox keeps scripting on only so
 * the render's own isolated-world settle step runs), pictures only from data: and the document origin.
 */
export const TRUSTED_DOCUMENT_CSP = [
  'sandbox allow-scripts',
  "default-src 'none'",
  "script-src 'none'",
  "style-src 'unsafe-inline'",
  `img-src data: ${DOCUMENT_ORIGIN}`,
  'font-src data:',
  "connect-src 'none'",
  "form-action 'none'",
].join('; ');

/**
 * The page as the inspect hook sees it (documentation/specs/system-board-layout-and-visual-check.md
 * §B.3): evaluate runs in the isolated world, capture takes a clip in document coordinates. Every
 * method checks the artboard is still alive after its await, so a timed-out one is abandoned as today.
 */
export type InspectPage = {
  evaluate: (expression: string, options: { awaitPromise: boolean }) => Promise<unknown>;
  /**
   * Call a fixed function in the isolated world with values as arguments (`Runtime.callFunctionOn` with
   * `arguments: [{ value }]`): the way text from outside (a look's CSS selector) reaches the page, never
   * spliced into script text. `declaration` is always Design Chamber's own constant. Null when it threw.
   * Absent on pages built outside the render loop (the capture run's).
   */
  callFunction?: (declaration: string, args: readonly (string | number)[], options: { awaitPromise: boolean }) => Promise<unknown>;
  scrollTo: (y: number) => Promise<void>;
  /**
   * A PNG of the clip (document coordinates); `x` and `width` default to the viewport's full width, and
   * `scale` below 1 draws it smaller (overview strips).
   */
  capture: (clip: CaptureClip) => Promise<Buffer>;
  save: (label: string, part: number, parts: number, bytes: Buffer) => Promise<string>;
  /**
   * Force pseudo-classes on the element at `path` (system-builder-depth T16), from Node over CDP: no
   * script reaches the page. While a state is forced, animations run fast so the picture and the
   * computed style show where a transition ends. `[]` clears it. False when the element isn't there.
   */
  forceState: (path: ElementPath, states: readonly ForcedState[]) => Promise<boolean>;
  /** The element's computed `STATE_STYLE_PROPERTIES` over CDP, or null when it isn't there. */
  computedStyle: (path: ElementPath) => Promise<Record<string, string> | null>;
  /**
   * Motion frames (system-builder-depth T17), over CDP only: every animation paused, `trigger` forced on
   * the element at `path`, the animations it starts sought to `frames` evenly spaced points from 0 to their
   * end and the clip pictured at each; then once more with `prefers-reduced-motion: reduce` (the full media
   * list, as every render sends), sought to the end. With nothing started, one frame. The state is cleared
   * and the media put back before it answers. Null when the element isn't there.
   */
  animationFrames: (path: ElementPath, trigger: ForcedState, clip: CaptureClip, frames: number) => Promise<MotionFrames | null>;
};

/**
 * A clip in document coordinates. `beyond` captures past the viewport (`captureBeyondViewport`), so
 * one call can take a strip of a full-length page without scrolling (Phase 3 AD-2).
 */
export type CaptureClip = { y: number; height: number; scale?: number; x?: number; width?: number; beyond?: boolean };

/** What `animationFrames` saw: the frames and the time each shows (ms from the start), whether anything moved, and the end with reduced motion. */
export type MotionFrames = { frames: Buffer[]; moved: boolean; reduced: Buffer; reducedMoves: boolean; times: number[] };

/** The longest motion pictured, ms: a slower one is pictured up to here (an infinite one for one iteration). */
const MOTION_TOTAL_MAX = 10_000;

/** The pseudo-classes the state check forces (`CSS.forcePseudoState`). */
export type ForcedState = 'hover' | 'focus' | 'focus-visible' | 'active';
export const FORCED_STATES: readonly ForcedState[] = Object.freeze(['hover', 'focus', 'focus-visible', 'active']);

/**
 * One step to an element: the `index`-th match of `selector`, in the document for the first step and in
 * the previous match's (open) shadow root after it. The caller writes the selectors; only the indexes
 * come from the probe.
 */
export type ElementStep = { selector: string; index: number };
export type ElementPath = readonly ElementStep[];

/** The computed longhands the state check compares with a state forced and not (T16). */
export const STATE_STYLE_PROPERTIES = Object.freeze([
  'color',
  'background-color',
  'background-image',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'border-top-style',
  'border-top-width',
  'box-shadow',
  'outline-color',
  'outline-style',
  'outline-width',
  'outline-offset',
  'transform',
] as const);

/**
 * An `Animation.animationStarted` animation's id and where it ends, ms (delay plus one iteration), or null
 * when the event isn't that shape. CDP data: checked, never trusted.
 */
export const animationEndOf = (value: unknown): { id: string; end: number } | null => {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as { id?: unknown; source?: { delay?: unknown; duration?: unknown } };
  const delay = typeof record.source?.delay === 'number' && Number.isFinite(record.source.delay) ? Math.max(0, record.source.delay) : 0;
  const duration = typeof record.source?.duration === 'number' && Number.isFinite(record.source.duration) ? Math.max(0, record.source.duration) : 0;
  if (typeof record.id !== 'string' || record.id === '' || delay + duration <= 0) return null;
  return { id: record.id, end: delay + duration };
};

/** How fast animations run while a state is forced: a 1 s transition ends in 1 ms, within the two frames waited. */
const FORCED_PLAYBACK_RATE = 1000;
/** A computed value longer than this is clipped (a gradient stack can be long; equality is all that is needed). */
const STYLE_VALUE_MAX = 400;

export type InspectResult = { findings: CheckFindingData[]; docHeight: number; pngs: string[] };

export type RenderDeps = {
  /**
   * Start a browser (used once, and once more after repeated failures). Given the run's abort signal
   * (a launch is cancellable) and, for the restart, only what is left of the run's overall budget.
   */
  openBrowser: (options?: OpenBrowserOptions) => Promise<CdpSession>;
  plan: readonly PlannedArtboard[];
  kind: DesignKind;
  loadDocument: (file: string) => Promise<LoadedDocument>;
  probeSource: string;
  /** Remote URLs the static pass already reports as `remote-ref`; a blocked request for one is not reported twice. */
  knownExternal: ReadonlySet<string>;
  /** Store one PNG slice; answers its design-relative path. `label` replaces the screen in the name (the board's area id). */
  savePng: (artboard: PlannedArtboard, slice: number, slices: number, bytes: Buffer, label?: string) => Promise<string>;
  /**
   * The system board's measurement, in place of the design probe and slicing: called after settle
   * with the page and the artboard; `null` reads as "could not be measured". Absent → the design path.
   */
  inspect?: (page: InspectPage, artboard: PlannedArtboard) => Promise<InspectResult | null>;
  /**
   * Pictures a trusted document may load (Phase 3 AD-4, the wall's boards), by absolute URL under
   * `DOCUMENT_ORIGIN`. Read when a request arrives, so pictures added during the run are served.
   * Served only while a trusted document is the current one; every other request is still failed.
   */
  resources?: ReadonlyMap<string, { mime: string; body: Buffer }>;
  /**
   * Leave the page's animations as they run. Only a look that pictures chosen animation times asks for it: every
   * other picture, and the measurement before it, takes them to their end first (`still.ts`).
   */
  keepMotion?: boolean;
  clock?: () => number;
  signal?: AbortSignal;
  artboardTimeoutMs?: number;
  runBudgetMs?: number;
  /**
   * When the whole check must be over, as `clock()` time: set at the engine's entry so the static pass
   * and the first launch count. No artboard starts that cannot finish by it, and a restart is only
   * started when a launch and one artboard still fit. Defaults to `CHECK_RUN_DEADLINE_MS` from now.
   */
  deadlineAt?: number;
};

/**
 * The whole check (static pass, launch, artboards, a restart) must be over this long after it
 * starts, which leaves 15 s under the `design_check` tool's 180 s kill to close the browser and write
 * the report. Enforced at each artboard's start and before a restart; an artboard already running
 * is held by its own timeout.
 */
export const CHECK_RUN_DEADLINE_MS = CHECK_TOOL_TIMEOUT_MS - 15_000;
/** A restart launch with less than this left is not worth starting; the run ends instead. */
export const RESTART_LAUNCH_MIN_MS = 3000;

export type RenderOutcome = {
  artboards: ArtboardCheck[];
  findings: CheckFindingData[];
  /** Planned artboards that were never tried (budget, abort, repeated failure). */
  notRendered: number;
  /** Why `notRendered` is not zero. */
  stoppedBy: 'budget' | 'failures' | 'aborted' | null;
  /** The browser could not be started at all. */
  unavailable: boolean;
};

type Page = {
  targetId: string;
  sessionId: string;
  send: <T = Record<string, unknown>>(method: string, params?: object, timeoutMs?: number) => Promise<T>;
  /** The `prefers-color-scheme` the page is emulated in now. */
  scheme: 'light' | 'dark';
  /** Whether the page has nothing behind it now (`PlannedArtboard.transparent`). */
  transparent: boolean;
};

type Serving = { url: string; html: Buffer; served: boolean; blocked: string[]; trusted: boolean };

const openPage = async (session: CdpSession, serving: { current: Serving | null }, resources?: ReadonlyMap<string, { mime: string; body: Buffer }>): Promise<Page> => {
  const { targetId } = await session.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await session.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
  const page: Page = { targetId, sessionId, send: (method, params, timeoutMs) => session.send(method, params, { sessionId, ...(timeoutMs ? { timeoutMs } : {}) }), scheme: 'light', transparent: false };
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Log.enable');
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  await page.send('Emulation.setEmulatedMedia', { features: renderMediaFeatures('light') });
  // The storage stand-in (Phase 2 technical design §8.5): every artboard runs with empty, unsaved
  // localStorage/sessionStorage, in place before any design script so a design that legitimately
  // uses storage renders instead of failing with a console error. Registered once per page: it runs
  // on every new document, so each artboard starts empty and nothing carries over. The build always
  // embeds it; an unbundled run without it keeps the browser's own (throwing) storage.
  const storageShim = typeof __DC_STORAGE_SHIM__ === 'string' ? __DC_STORAGE_SHIM__ : '';
  if (storageShim !== '') await page.send('Page.addScriptToEvaluateOnNewDocument', { source: storageShim });
  session.on('Fetch.requestPaused', (event) => {
    if (event.sessionId !== sessionId) return;
    const requestId = String(event.params.requestId);
    const url = String((event.params.request as { url?: unknown } | undefined)?.url ?? '');
    const current = serving.current;
    const respond = (method: string, params: object): void => {
      page.send(method, { requestId, ...params }).catch(() => undefined);
    };
    if (current !== null && url === current.url && !current.served) {
      current.served = true;
      respond('Fetch.fulfillRequest', {
        responseCode: 200,
        responseHeaders: [
          { name: 'content-type', value: 'text/html; charset=utf-8' },
          { name: 'content-security-policy', value: current.trusted ? TRUSTED_DOCUMENT_CSP : CHECK_CSP },
          { name: 'cache-control', value: 'no-store' },
        ],
        body: current.html.toString('base64'),
      });
      return;
    }
    // The memory map (Phase 3 AD-4): only for a trusted document, only exact URLs we put there.
    const resource = current?.trusted === true ? resources?.get(url) : undefined;
    if (resource !== undefined) {
      respond('Fetch.fulfillRequest', {
        responseCode: 200,
        responseHeaders: [
          { name: 'content-type', value: resource.mime },
          { name: 'cache-control', value: 'no-store' },
        ],
        body: resource.body.toString('base64'),
      });
      return;
    }
    if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('about:')) {
      respond('Fetch.continueRequest', {});
      return;
    }
    current?.blocked.push(url);
    respond('Fetch.failRequest', { errorReason: 'BlockedByClient' });
  });
  return page;
};

/** After load: fonts, two frames and a moment for layout (thumbnails settle the same way). */
export const SETTLE_EXPRESSION = `(async () => {
  try { await document.fonts.ready; } catch (e) {}
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  await new Promise((resolve) => setTimeout(resolve, 400));
  return true;
})()`;

const FRAMES_EXPRESSION = '(async () => { await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))); return true; })()';

const firstLine = (text: string): string => cleanDetail(text.split('\n')[0] ?? '', CHECK_DETAIL_MAX);

const argText = (arg: unknown): string => {
  const record = (arg ?? {}) as { value?: unknown; description?: unknown };
  return typeof record.value === 'string' ? record.value : typeof record.description === 'string' ? record.description : String(record.value ?? '');
};

type ArtboardResult =
  | { ok: true; check: ArtboardCheck; findings: CheckFindingData[] }
  | { ok: false; reason: 'failed' | 'timeout'; detail?: string };

class Abandoned extends Error {}

const renderOne = async (
  session: CdpSession,
  page: Page,
  serving: { current: Serving | null },
  art: PlannedArtboard,
  html: string,
  counter: number,
  deps: RenderDeps,
  alive: { value: boolean; wake?: () => void },
  trusted = false,
): Promise<ArtboardResult> => {
  const started = (deps.clock ?? Date.now)();
  const { viewport } = art;
  const where = { file: art.file, screen: art.screen, viewport: viewport.id };
  const events: CheckFindingData[] = [];
  const messages = new Set<string>();
  const addConsole = (text: string, urlHint = ''): void => {
    // A sandbox without allow-modals ignores alert/confirm/prompt and says so: the page used a dialog the viewer cannot show.
    if (/Ignored call to '(alert|confirm|prompt)\(\)'/.test(text)) {
      if (!events.some((event) => event.code === 'dialog-opened')) events.push({ code: 'dialog-opened', ...where });
      return;
    }
    const detail = firstLine(text);
    if (detail === '' || messages.has(detail)) return;
    for (const known of deps.knownExternal) if (text.includes(known) || urlHint === known) return; // reported as a remote-ref already
    messages.add(detail);
    events.push({ code: 'console-error', ...where, detail });
  };

  const url = `${DOCUMENT_ORIGIN}/${counter}/${art.file}`;
  const mine: Serving = { url, html: Buffer.from(html, 'utf8'), served: false, blocked: [], trusted };
  serving.current = mine;
  let loaded: () => void = () => undefined;
  const loadFired = new Promise<void>((resolve) => {
    loaded = resolve;
  });
  // A timed-out artboard must not stay parked on a load that will never come.
  alive.wake = loaded;
  const offs = [
    session.on('Page.loadEventFired', (event) => {
      if (event.sessionId === page.sessionId) loaded();
    }),
    session.on('Runtime.exceptionThrown', (event: CdpEvent) => {
      if (event.sessionId !== page.sessionId) return;
      const details = event.params.exceptionDetails as { text?: unknown; exception?: { description?: unknown } } | undefined;
      addConsole(typeof details?.exception?.description === 'string' ? details.exception.description : String(details?.text ?? 'Script error'));
    }),
    session.on('Runtime.consoleAPICalled', (event) => {
      if (event.sessionId !== page.sessionId || event.params.type !== 'error') return;
      const args = Array.isArray(event.params.args) ? event.params.args : [];
      addConsole(args.map(argText).join(' '));
    }),
    session.on('Log.entryAdded', (event) => {
      if (event.sessionId !== page.sessionId) return;
      const entry = event.params.entry as { level?: unknown; source?: unknown; text?: unknown; url?: unknown } | undefined;
      // Blocked requests also log a network error: the request-blocked finding covers those.
      if (entry?.level !== 'error' || entry.source === 'network') return;
      addConsole(String(entry.text ?? ''), typeof entry.url === 'string' ? (normalizeExternalUrl(entry.url) ?? '') : '');
    }),
    session.on('Page.javascriptDialogOpening', (event) => {
      if (event.sessionId !== page.sessionId) return;
      page.send('Page.handleJavaScriptDialog', { accept: false }).catch(() => undefined);
      events.push({ code: 'dialog-opened', ...where });
    }),
  ];
  const guard = (): void => {
    if (!alive.value) throw new Abandoned();
  };
  // The DOM, CSS and Animation domains are enabled only when the inspect hook forces a state (T16), and
  // turned off again before the artboard ends, so a page reused for the next artboard carries nothing over.
  const dom: { enabled: boolean; root: number | null; fast: boolean } = { enabled: false, root: null, fast: false };
  /** A command the browser answered with an error (no such node, a detached root) is null; a dead or silent browser still throws. */
  const answered = async <T>(work: () => Promise<T>): Promise<T | null> => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof CdpError && !(error instanceof CdpTimeout)) return null;
      throw error;
    }
  };
  /** The node id at `path`, through each open shadow root on the way; null when a step finds nothing. */
  const resolveElement = async (path: ElementPath): Promise<number | null> => {
    if (path.length === 0) return null;
    if (!dom.enabled) {
      dom.enabled = true;
      await page.send('DOM.enable');
      guard();
      await page.send('CSS.enable');
      guard();
      await page.send('Animation.enable');
      guard();
    }
    if (dom.root === null) {
      const document = await page.send<{ root?: { nodeId?: unknown } }>('DOM.getDocument', { depth: 0, pierce: true });
      guard();
      dom.root = typeof document.root?.nodeId === 'number' ? document.root.nodeId : null;
      if (dom.root === null) return null;
    }
    let scope: number = dom.root;
    for (const [step, { selector, index }] of path.entries()) {
      if (step > 0) {
        // Into the previous match's shadow root: described with its shadow roots, then pushed to get a node id.
        const described = await answered(() => page.send<{ node?: { shadowRoots?: { backendNodeId?: unknown }[] } }>('DOM.describeNode', { nodeId: scope, depth: 1, pierce: true }));
        guard();
        const backendNodeId = described?.node?.shadowRoots?.[0]?.backendNodeId;
        if (typeof backendNodeId !== 'number') return null;
        const pushed = await answered(() => page.send<{ nodeIds?: unknown[] }>('DOM.pushNodesByBackendIdsToFrontend', { backendNodeIds: [backendNodeId] }));
        guard();
        const shadowId = pushed?.nodeIds?.[0];
        if (typeof shadowId !== 'number' || shadowId === 0) return null;
        scope = shadowId;
      }
      const found = await answered(() => page.send<{ nodeIds?: unknown[] }>('DOM.querySelectorAll', { nodeId: scope, selector }));
      guard();
      const nodeId = found?.nodeIds?.[index];
      if (typeof nodeId !== 'number' || nodeId === 0) return null;
      scope = nodeId;
    }
    return scope;
  };

  /** Print styles are on for this artboard only (AD-C7): put back before the next one, even after a failure. */
  let printMedia = false;
  try {
    // Only an artboard that asks for another scheme changes it, so a design's artboards send what they always did.
    const scheme = art.scheme ?? 'light';
    if (scheme !== page.scheme) {
      await page.send('Emulation.setEmulatedMedia', { features: renderMediaFeatures(scheme) });
      guard();
      page.scheme = scheme;
    }
    // Sent only when an artboard asks for it (and to put it back), so every other render sends what it always did.
    const transparent = art.transparent === true;
    if (transparent !== page.transparent) {
      await page.send('Emulation.setDefaultBackgroundColorOverride', transparent ? { color: { r: 0, g: 0, b: 0, a: 0 } } : {});
      guard();
      page.transparent = transparent;
    }
    if (art.media === 'print') {
      printMedia = true;
      await page.send('Emulation.setEmulatedMedia', { media: 'print', features: renderMediaFeatures(page.scheme) });
      guard();
    }
    await page.send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: art.scale ?? 1, mobile: false });
    const navigation = await page.send<{ frameId: string; errorText?: string }>('Page.navigate', { url });
    guard();
    if (navigation.errorText) return { ok: false, reason: 'failed', detail: cleanDetail(navigation.errorText, CHECK_DETAIL_MAX) };
    await loadFired;
    guard();
    const { executionContextId } = await page.send<{ executionContextId: number }>('Page.createIsolatedWorld', { frameId: navigation.frameId, worldName: 'dc-probe' });
    await page.send('Runtime.evaluate', { expression: SETTLE_EXPRESSION, contextId: executionContextId, awaitPromise: true, returnByValue: true });
    guard();
    /** Ends the page's motion before it is measured or pictured. A script cut short leaves the picture as it is. */
    const still = async (): Promise<void> => {
      if (deps.keepMotion === true) return;
      await answered(() => page.send('Runtime.evaluate', { expression: STILL_EXPRESSION, contextId: executionContextId, awaitPromise: true, returnByValue: true, timeout: 5000 }));
      guard();
    };
    await still();
    if (deps.inspect !== undefined) {
      // The board path: the hook measures and tiles; the console, dialog and blocked-request findings still apply.
      const captureClip = async (clip: CaptureClip): Promise<Buffer> => {
        const shot = await page.send<{ data: string }>('Page.captureScreenshot', {
          format: 'png',
          clip: { x: clip.x ?? 0, y: clip.y, width: clip.width ?? viewport.width, height: clip.height, scale: clip.scale ?? 1 },
          ...(clip.beyond === true ? { captureBeyondViewport: true } : {}),
        });
        guard();
        return Buffer.from(shot.data, 'base64');
      };
      const inspectPage: InspectPage = {
        evaluate: async (expression, { awaitPromise }) => {
          const evaluated = await page.send<{ result?: { value?: unknown }; exceptionDetails?: unknown }>('Runtime.evaluate', { expression, contextId: executionContextId, awaitPromise, returnByValue: true, timeout: 8000 });
          guard();
          return evaluated.exceptionDetails === undefined ? (evaluated.result?.value ?? null) : null;
        },
        callFunction: async (declaration, args, { awaitPromise }) => {
          const called = await page.send<{ result?: { value?: unknown }; exceptionDetails?: unknown }>('Runtime.callFunctionOn', {
            functionDeclaration: declaration,
            executionContextId,
            arguments: args.map((value) => ({ value })),
            awaitPromise,
            returnByValue: true,
          });
          guard();
          return called.exceptionDetails === undefined ? (called.result?.value ?? null) : null;
        },
        scrollTo: async (y) => {
          await page.send('Runtime.evaluate', { expression: `window.scrollTo({ top: ${y}, behavior: 'instant' }); ${FRAMES_EXPRESSION}`, contextId: executionContextId, awaitPromise: true, returnByValue: true });
          guard();
        },
        // Again for each picture: scrolling to it can start more. The motion frames below take `captureClip` itself.
        capture: async (clip) => {
          await still();
          return captureClip(clip);
        },
        save: async (label, part, parts, bytes) => {
          const rel = await deps.savePng(art, part, parts, bytes, label);
          guard();
          return rel;
        },
        forceState: async (path, states) => {
          const forced = states.filter((state) => FORCED_STATES.includes(state));
          const nodeId = await resolveElement(path);
          if (nodeId === null) return false;
          if (forced.length > 0 && !dom.fast) {
            await page.send('Animation.setPlaybackRate', { playbackRate: FORCED_PLAYBACK_RATE });
            guard();
            dom.fast = true;
          }
          const done = await answered(() => page.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: forced }));
          guard();
          if (done === null) return false;
          // Two frames: the forced style is applied and a fast transition has run to its end.
          if (forced.length > 0) await page.send('Runtime.evaluate', { expression: FRAMES_EXPRESSION, contextId: executionContextId, awaitPromise: true, returnByValue: true });
          guard();
          return true;
        },
        animationFrames: async (path, trigger, clip, frames) => {
          if (!FORCED_STATES.includes(trigger)) return null;
          const nodeId = await resolveElement(path);
          if (nodeId === null) return null;
          const started: { id: string; end: number }[] = [];
          const off = session.on('Animation.animationStarted', (event) => {
            if (event.sessionId !== page.sessionId) return;
            const seen = animationEndOf(event.params.animation);
            if (seen !== null) started.push(seen);
          });
          const waitFrames = async (): Promise<void> => {
            await page.send('Runtime.evaluate', { expression: FRAMES_EXPRESSION, contextId: executionContextId, awaitPromise: true, returnByValue: true });
            guard();
          };
          const rate = async (playbackRate: number): Promise<void> => {
            await page.send('Animation.setPlaybackRate', { playbackRate });
            guard();
            dom.fast = playbackRate === FORCED_PLAYBACK_RATE;
          };
          const force = async (states: readonly ForcedState[]): Promise<boolean> => {
            const done = await answered(() => page.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: states }));
            guard();
            await waitFrames();
            return done !== null;
          };
          const totalOf = (): number => (started.length === 0 ? 0 : Math.min(MOTION_TOTAL_MAX, Math.max(...started.map((one) => one.end))));
          /** Seek what has started to `at` (a share of the longest), then picture the clip. */
          const shotAt = async (share: number): Promise<Buffer> => {
            if (started.length > 0) {
              const total = totalOf();
              await answered(() => page.send('Animation.seekAnimations', { animations: started.map((one) => one.id), currentTime: total * share }));
              guard();
              await waitFrames();
            }
            return captureClip(clip);
          };
          /** Clear the state with animations at full speed, so a transition back ends at once instead of holding. */
          const settleClear = async (): Promise<void> => {
            await rate(FORCED_PLAYBACK_RATE);
            await force([]);
            await waitFrames();
          };
          let reducedMedia = false;
          try {
            await rate(0);
            if (!(await force([trigger]))) return null;
            const moved = started.length > 0;
            const count = moved ? Math.max(2, Math.floor(frames)) : 1;
            const shots: Buffer[] = [];
            const times: number[] = [];
            for (let index = 0; index < count; index += 1) {
              const share = count === 1 ? 1 : index / (count - 1);
              times.push(Math.round(totalOf() * share));
              shots.push(await shotAt(share));
            }
            await settleClear();
            // The same trigger with reduced motion: whatever still starts is sought to its end.
            reducedMedia = true;
            await page.send('Emulation.setEmulatedMedia', { features: renderMediaFeatures(page.scheme, 'reduce') });
            guard();
            await rate(0);
            started.length = 0;
            await force([trigger]);
            const reducedMoves = started.length > 0;
            const reduced = await shotAt(1);
            return { frames: shots, moved, reduced, reducedMoves, times };
          } finally {
            off();
            await settleClear();
            if (reducedMedia) {
              await page.send('Emulation.setEmulatedMedia', { features: renderMediaFeatures(page.scheme) });
              guard();
            }
            await rate(1);
          }
        },
        computedStyle: async (path) => {
          const nodeId = await resolveElement(path);
          if (nodeId === null) return null;
          const computed = await answered(() => page.send<{ computedStyle?: { name?: unknown; value?: unknown }[] }>('CSS.getComputedStyleForNode', { nodeId }));
          guard();
          if (computed === null || !Array.isArray(computed.computedStyle)) return null;
          const out: Record<string, string> = {};
          for (const entry of computed.computedStyle) {
            if (typeof entry.name !== 'string' || typeof entry.value !== 'string') continue;
            if ((STATE_STYLE_PROPERTIES as readonly string[]).includes(entry.name)) out[entry.name] = entry.value.slice(0, STYLE_VALUE_MAX);
          }
          return out;
        },
      };
      const inspected = await deps.inspect(inspectPage, art);
      guard();
      if (inspected === null) return { ok: false, reason: 'failed', detail: 'The page could not be measured.' };
      const blocked = mine.blocked.filter((blockedUrl) => !deps.knownExternal.has(normalizeExternalUrl(blockedUrl) ?? blockedUrl));
      const requests: CheckFindingData[] = [...new Set(blocked)].slice(0, 5).map((blockedUrl) => ({ code: 'request-blocked', ...where, detail: cleanDetail(blockedUrl, CHECK_DETAIL_MAX) }));
      return {
        ok: true,
        findings: [...inspected.findings, ...events, ...requests],
        check: { screen: art.screen, viewport: viewport.id, width: viewport.width, height: viewport.height, docHeight: Math.round(inspected.docHeight), pngs: inspected.pngs, ok: true, ms: (deps.clock ?? Date.now)() - started },
      };
    }
    const evaluated = await page.send<{ result?: { value?: unknown }; exceptionDetails?: unknown }>('Runtime.evaluate', {
      expression: `${deps.probeSource};__dcProbe.collect(${JSON.stringify({ maxTexts: CHECK_TEXT_ELEMENTS_MAX })})`,
      contextId: executionContextId,
      returnByValue: true,
      timeout: 8000,
    });
    guard();
    const probe = evaluated.exceptionDetails === undefined ? sanitizeProbe(evaluated.result?.value) : null;
    if (probe === null) return { ok: false, reason: 'failed', detail: 'The page could not be measured.' };

    const pngs: string[] = [];
    const printed: CheckFindingData[] = [];
    if (art.media === 'print') {
      // One PNG per print page (AD-C7), each exactly one page tall from its page edge, up to PRINT_WALL_PAGES_MAX.
      const pages = printPageCount(probe.scrollHeight, viewport.height);
      const { shown } = printPagesShown(pages);
      for (let index = 0; index < shown; index += 1) {
        const shot = await page.send<{ data: string }>('Page.captureScreenshot', {
          format: 'png',
          clip: { x: 0, y: index * viewport.height, width: viewport.width, height: viewport.height, scale: 1 },
          captureBeyondViewport: true,
        });
        guard();
        pngs.push(await deps.savePng(art, index + 1, shown, Buffer.from(shot.data, 'base64')));
      }
      printed.push(...printPageFindings(probe, { file: art.file, screen: art.screen, viewport: viewport.id }, viewport.height, pages));
    }
    const slices = art.media === 'print' ? 0 : Math.max(1, Math.min(CHECK_SLICES_MAX, Math.ceil(probe.scrollHeight / viewport.height)));
    for (let slice = 1; slice <= slices; slice += 1) {
      await page.send('Runtime.evaluate', {
        expression: `window.scrollTo({ top: ${(slice - 1) * viewport.height}, behavior: 'instant' }); ${FRAMES_EXPRESSION}`,
        contextId: executionContextId,
        awaitPromise: true,
        returnByValue: true,
      });
      guard();
      await still();
      const shot = await page.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
      guard();
      pngs.push(await deps.savePng(art, slice, slices, Buffer.from(shot.data, 'base64')));
    }

    const blocked = mine.blocked.filter((blockedUrl) => !deps.knownExternal.has(normalizeExternalUrl(blockedUrl) ?? blockedUrl));
    const requests: CheckFindingData[] = [...new Set(blocked)].slice(0, 5).map((blockedUrl) => ({ code: 'request-blocked', ...where, detail: cleanDetail(blockedUrl, CHECK_DETAIL_MAX) }));
    // A print size runs to as many pages as it needs, so "too tall, split it" is not said of it.
    const measured = analyzeProbe(probe, { file: art.file, screen: art.screen, viewport: viewport.id, width: viewport.width, height: viewport.height, kind: deps.kind });
    const findings = capPerCode([...(art.media === 'print' ? measured.filter((finding) => finding.code !== 'screen-tall') : measured), ...printed, ...events, ...requests]);
    return {
      ok: true,
      findings,
      check: { screen: art.screen, viewport: viewport.id, width: viewport.width, height: viewport.height, docHeight: Math.round(probe.scrollHeight), pngs, ok: true, ms: (deps.clock ?? Date.now)() - started },
    };
  } finally {
    for (const off of offs) off();
    if (printMedia && alive.value) await page.send('Emulation.setEmulatedMedia', { media: '', features: renderMediaFeatures(page.scheme) }, 3000).catch(() => undefined);
    if (dom.enabled && alive.value) {
      // Back to normal speed and the domains off, so the next artboard on this page starts as it always did.
      // Best effort: a page that is going away answers nothing, and that is fine.
      for (const [method, params] of [['Animation.setPlaybackRate', { playbackRate: 1 }], ['Animation.disable', {}], ['CSS.disable', {}], ['DOM.disable', {}]] as const) {
        await page.send(method, params, 3000).catch(() => undefined);
      }
    }
    // A run abandoned after its timeout can finish late: it must not clear the artboard that is rendering by then.
    if (serving.current === mine) serving.current = null;
  }
};

const withTimeout = async <T>(work: Promise<T>, ms: number, onTimeout: () => void): Promise<{ timedOut: false; value: T } | { timedOut: true }> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<{ timedOut: true }>((resolve) => {
    timer = setTimeout(() => {
      onTimeout();
      resolve({ timedOut: true });
    }, ms);
  });
  try {
    return await Promise.race([work.then((value) => ({ timedOut: false as const, value })), timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
};

/**
 * Render the planned artboards in order. A failed artboard is a finding, not an exception: the
 * next one still renders. A second failure in a row restarts the browser once; a third in a row
 * ends the run (the rest is `notRendered`). Closes every browser it opened.
 */
export const renderArtboards = async (deps: RenderDeps): Promise<RenderOutcome> => {
  const clock = deps.clock ?? Date.now;
  const artboardMs = deps.artboardTimeoutMs ?? CHECK_ARTBOARD_TIMEOUT_MS;
  const runMs = deps.runBudgetMs ?? CHECK_RUN_BUDGET_MS;
  const outcome: RenderOutcome = { artboards: [], findings: [], notRendered: 0, stoppedBy: null, unavailable: false };
  if (deps.plan.length === 0) return outcome;

  const overallDeadline = deps.deadlineAt ?? clock() + CHECK_RUN_DEADLINE_MS;
  let session: CdpSession;
  try {
    session = await deps.openBrowser(deps.signal ? { signal: deps.signal } : {});
  } catch (error) {
    if (deps.signal?.aborted === true) {
      // Cancelled while the browser was starting: not a browser that can't be driven.
      outcome.notRendered = deps.plan.length;
      outcome.stoppedBy = 'aborted';
      return outcome;
    }
    if (error instanceof CdpUnavailable || error instanceof CdpError) {
      outcome.unavailable = true;
      outcome.notRendered = deps.plan.length;
      return outcome;
    }
    throw error;
  }
  const serving: { current: Serving | null } = { current: null };
  let page: Page | null = null;
  let consecutiveFailures = 0;
  let restarted = false;
  const started = clock();
  let counter = 0;
  let live: { value: boolean; wake?: () => void } | null = null;

  try {
    // Ctrl-C or a shutdown ends the browser and frees the screen it is on at once, instead of waiting out its timeout.
    const onAbort = (): void => {
      if (live !== null) {
        live.value = false;
        live.wake?.();
      }
      void session.close();
    };
    deps.signal?.addEventListener('abort', onAbort, { once: true });
    // Aborted between the launch resolving and this listener: nothing would fire it.
    // The loop below then ends as aborted without a command to wait on.
    if (deps.signal?.aborted === true) onAbort();
    else await session.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => undefined);
    for (const [index, art] of deps.plan.entries()) {
      const stop = deps.signal?.aborted
        ? 'aborted'
        : clock() - started > runMs || clock() + artboardMs > overallDeadline
          ? 'budget'
          : consecutiveFailures >= 3
            ? 'failures'
            : null;
      if (stop !== null) {
        outcome.notRendered = deps.plan.length - index;
        outcome.stoppedBy = stop;
        break;
      }
      const where = { file: art.file, screen: art.screen, viewport: art.viewport.id };
      const failed = (code: 'render-failed' | 'render-timeout', detail?: string, browserTrouble = true): void => {
        if (browserTrouble) consecutiveFailures += 1;
        outcome.findings.push({ code, ...where, ...(detail ? { detail } : {}) });
        outcome.artboards.push({ screen: art.screen, viewport: art.viewport.id, width: art.viewport.width, height: art.viewport.height, docHeight: 0, pngs: [], ok: false, ms: 0 });
      };

      const loadedDocument = await deps.loadDocument(art.file);
      if (!loadedDocument.ok) {
        failed('render-failed', loadedDocument.reason === 'too-large' ? 'over 60 MB' : undefined, false);
        continue;
      }
      if (consecutiveFailures >= 2 && !restarted) {
        // Twice in a row: the browser itself may be wedged. One fresh start, then a third failure ends the run.
        restarted = true;
        await session.close();
        // A launch and one artboard must still fit before the deadline; the launch gets what is left after the artboard's share.
        const left = overallDeadline - clock() - artboardMs;
        if (left < RESTART_LAUNCH_MIN_MS) {
          outcome.notRendered = deps.plan.length - index;
          outcome.stoppedBy = deps.signal?.aborted ? 'aborted' : 'budget';
          break;
        }
        try {
          session = await deps.openBrowser({ launchBudgetMs: Math.min(DEFAULT_LAUNCH_BUDGET_MS, left), ...(deps.signal ? { signal: deps.signal } : {}) });
          await session.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => undefined);
          page = null;
        } catch {
          outcome.notRendered = deps.plan.length - index;
          outcome.stoppedBy = deps.signal?.aborted ? 'aborted' : 'failures';
          break;
        }
      }
      try {
        page ??= await openPage(session, serving, deps.resources);
      } catch (error) {
        if (error instanceof CdpUnavailable || error instanceof CdpError) {
          failed('render-failed', 'The browser could not open a page.');
          page = null;
          continue;
        }
        throw error;
      }

      counter += 1;
      const alive: { value: boolean; wake?: () => void } = { value: true };
      live = alive;
      const current = page;
      let result: Awaited<ReturnType<typeof withTimeout<ArtboardResult>>>;
      try {
        result = await withTimeout(renderOne(session, current, serving, art, loadedDocument.html, counter, deps, alive, loadedDocument.trusted === true), artboardMs, () => {
          alive.value = false;
          alive.wake?.();
        });
      } catch (error) {
        if (error instanceof Abandoned) continue;
        if (error instanceof CdpUnavailable || error instanceof CdpError) {
          result = { timedOut: false, value: { ok: false, reason: 'failed', detail: cleanDetail(error.message, CHECK_DETAIL_MAX) } };
        } else {
          throw error;
        }
      }
      if (result.timedOut) {
        failed('render-timeout');
        await session.send('Target.closeTarget', { targetId: current.targetId }, { timeoutMs: 3000 }).catch(() => undefined);
        page = null;
        continue;
      }
      if (!result.value.ok) {
        failed(result.value.reason === 'timeout' ? 'render-timeout' : 'render-failed', result.value.detail);
        await session.send('Target.closeTarget', { targetId: current.targetId }, { timeoutMs: 3000 }).catch(() => undefined);
        page = null;
        continue;
      }
      consecutiveFailures = 0;
      outcome.artboards.push(result.value.check);
      outcome.findings.push(...result.value.findings);
    }
  } finally {
    await session.close();
  }
  return outcome;
};
