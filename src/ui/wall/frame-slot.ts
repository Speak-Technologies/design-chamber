// One sandboxed design frame: loads a rendered document through the guest, wraps it in a blob
// document with the bridge (`frame-doc.ts`; a srcdoc one where a blob frame does not start,
// `frame-feed.ts`), and talks to it through a validated frame channel (`frame-channel.ts`). The frame is `sandbox="allow-scripts"` — never `allow-same-origin` — so
// the design cannot reach this page.
//
// `channel` is stable across reloads: it forwards to the current document's channel, so a pin
// tracker (`trackPins`) built on it keeps working when the document is replaced.

import type { FrameChannel, PageMessageBody } from '../../guest/frame-channel.ts';
import { ARTBOARD_SANDBOX } from '../../guest/frame-doc.ts';
import { createLoadFilter, startFrameFeed, type FrameFeedHandle } from '../../guest/frame-feed.ts';
import { createFrameTracer, lastStep, probeFrameKinds, type FrameTrace, type FrameTracer } from '../../guest/frame-trace.ts';
import type { RenderMeta } from '../../shared/api.ts';
import type { BridgeMode, FrameToPageMessage, PresentKeys } from '../../shared/bridge-protocol.ts';
import { h } from '../components/dom.ts';
import type { RenderDoc } from '../../guest/service-client.ts';
import { client, isServiceError } from '../guest.ts';
import { acceptsReady, readyTimerMs, shouldStall } from '../model/wall-model.ts';
import { onReadyMessages, slotStorage, slotTokens } from '../model/slot-seed.ts';

// The Tweaks preview and the saved page data a frame is seeded with live in `model/slot-seed.ts` (by design slug): a frame reads
// them when its document is made, and the preview again when it turns `ready`, so a slider moved while a frame was loading is not lost.

export type SlotState = 'idle' | 'loading' | 'ready' | 'missing' | 'error';

export type SlotOptions = {
  /** The key the Tweaks preview and the saved page data are looked up by: the design slug, or `system:<id>` for a design system board. */
  slug: string;
  /** What this frame renders; the default is the design `slug`'s own render. A design system board passes its board route here and takes no saved page data. */
  loadDoc?: (screenId: string | null, version: string | null) => Promise<RenderDoc>;
  artboardId: string;
  title: string;
  mode: () => BridgeMode;
  /** The Present stage's key set; the bridge reads it only with `mode` present (Phase 3 §9). */
  keys?: PresentKeys;
  scroll: () => { x: number; y: number };
  onState: (state: SlotState) => void;
  /**
   * A document that has not said `ready` this long after it was handed to the frame turns `error`: with `message` (the
   * Present stage), else with what `stalled` says from the steps the frame got through (the wall, `frame-trace.ts`). With
   * `recover`, a `ready` that comes later still turns it `ready`, and the time counts from the render request instead of
   * the document, so a design file that never comes back gives up too; without, it stays an error until Try again.
   */
  readyTimeout?: { ms: number; message?: string; stalled?: (trace: FrameTrace) => string; recover?: boolean };
};

export type FrameSlot = {
  iframe: HTMLIFrameElement;
  state: () => SlotState;
  meta: () => RenderMeta | null;
  error: () => string | null;
  /** The current load's steps when it stalled (issue #54's "Copy details"), with how long it waited; null otherwise. */
  stall: () => { trace: FrameTrace; waitedMs: number } | null;
  /** Messages from whichever document is loaded; `send` goes to it. */
  channel: FrameChannel;
  load: (screenId: string | null, version: string | null, file: string) => Promise<void>;
  post: (message: PageMessageBody) => void;
  unload: () => void;
  dispose: () => void;
};

export const createFrameSlot = (options: SlotOptions): FrameSlot => {
  const iframe = h('iframe', {
    class: 'dc-frame',
    sandbox: ARTBOARD_SANDBOX,
    title: options.title,
    tabindex: '-1',
    referrerpolicy: 'no-referrer',
    allow: '',
  });
  let state: SlotState = 'idle';
  let meta: RenderMeta | null = null;
  let error: string | null = null;
  /** The document in the frame and its channel; a blob one that does not start is fed again as srcdoc (`frame-feed.ts`). */
  let current: FrameFeedHandle | null = null;
  let token = 0;
  let readyTimer: ReturnType<typeof setTimeout> | null = null;
  /** The current load's steps, from the render request to the first size report (`frame-trace.ts`). */
  let tracer: FrameTracer | null = null;
  /** The current document turned `error` because it stalled, not because it failed to load. */
  let stalled = false;
  let stalledWaitMs = 0;
  /** After a stall, says the step the current load has reached now (a step that comes late moves the sentence on). */
  let refreshStall: (() => void) | null = null;
  // Every `load` the frame fires counts for the current load's trace (an error page fires one too, so the count is told).
  // An emptied frame fires a `load` for its blank page, sometimes after the next document was set: not that document's.
  const loads = createLoadFilter();
  iframe.addEventListener('load', () => {
    if (!loads.counts(iframe.getAttribute('src') !== null || iframe.getAttribute('srcdoc') !== null)) return;
    tracer?.load();
    current?.loaded();
    refreshStall?.();
  });
  const listeners = new Set<(message: FrameToPageMessage) => void>();

  const setState = (next: SlotState): void => {
    state = next;
    options.onState(next);
  };

  const stopReadyTimer = (): void => {
    if (readyTimer !== null) clearTimeout(readyTimer);
    readyTimer = null;
  };

  const drop = (): void => {
    stopReadyTimer();
    current?.stop();
    current = null;
    if (iframe.getAttribute('src') !== null || iframe.getAttribute('srcdoc') !== null) loads.emptied();
    iframe.removeAttribute('src');
    iframe.removeAttribute('srcdoc');
  };

  const channel: FrameChannel = {
    get identity() {
      return current?.identity ?? { artboardId: options.artboardId, nonce: '' };
    },
    send: (body) => current?.send(body),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose: () => listeners.clear(),
  };

  return {
    iframe,
    state: () => state,
    meta: () => meta,
    error: () => error,
    stall: () => (stalled && tracer ? { trace: tracer.get(), waitedMs: stalledWaitMs } : null),
    channel,
    load: async (screenId, version, file) => {
      token += 1;
      const mine = token;
      stopReadyTimer();
      error = null;
      stalled = false;
      const trace = createFrameTracer();
      tracer = trace;
      setState('loading');
      const timeout = options.readyTimeout;
      const started = Date.now();
      const giveUp = (): void => {
        readyTimer = null;
        if (!timeout || !shouldStall(mine, token, state)) return;
        // The document stays in the frame (it may still finish): with `recover` a late `ready` shows it; Try again reloads.
        error = timeout.message ?? timeout.stalled?.(trace.get()) ?? 'This could not be loaded.';
        stalled = true;
        stalledWaitMs = Date.now() - started;
        // One quiet line where a stall can be diagnosed (chrome://inspect on a phone): the last step that came.
        console.warn('Design Chamber: a design frame did not start', { lastStep: lastStep(trace.get()), steps: trace.get(), waitedMs: stalledWaitMs });
        // Which kinds of frame this device starts at all, ready for "Copy details" (run once per page load).
        void probeFrameKinds();
        setState('error');
      };
      refreshStall = () => {
        if (mine !== token || !stalled || state !== 'error' || !timeout?.stalled || timeout.message !== undefined) return;
        error = timeout.stalled(trace.get());
        setState('error');
      };
      const arm = (phase: 'request' | 'document'): void => {
        const wait = timeout ? readyTimerMs(timeout.ms, timeout.recover === true, phase, Date.now() - started) : null;
        if (wait !== null) readyTimer = setTimeout(giveUp, wait);
      };
      // The wall and the page count from the request, so a design file that never comes back stops spinning too (issue #54).
      arm('request');
      try {
        // Only a frame that shows the live design gets the design's saved page data, and it waits for it (the controller
        // answers within 2 s either way). An old version, a compare half and every other frame run with empty, unsaved storage.
        const saved = version === null && !options.loadDoc ? slotStorage(options.slug) : undefined;
        const fetched = options.loadDoc ? options.loadDoc(screenId, version) : client.loadRender(options.slug, screenId, version);
        const [rendered] = await Promise.all([fetched, saved?.ready]);
        if (mine !== token) return;
        trace.mark('read');
        refreshStall();
        meta = rendered.meta;
        // The old document's feed ends here, but the frame is not emptied: the new document replaces it in one step, so no
        // blank page fires a `load` that could be taken for the new document's. The timer starts again below with the time it had left.
        stopReadyTimer();
        current?.stop();
        current = null;
        // The feed makes the document and its channel before the document loads, so the bridge's first `ready` is answered.
        current = startFrameFeed({
          frame: iframe,
          html: rendered.html,
          // Read again for a second document (the srcdoc one): the page data and the preview as they stand then.
          init: () => {
            const tokens = [...slotTokens(options.slug)];
            const storage = saved?.init();
            return { artboardId: options.artboardId, file, mode: options.mode(), ...(options.keys ? { keys: options.keys } : {}), scroll: options.scroll(), ...(tokens.length > 0 ? { tokens } : {}), ...(storage ? { storage } : {}) };
          },
          onAttempt: (attempt) => trace.feed(attempt.feed, attempt.fallback),
          onMessage: (message, send) => {
            if (message.type === 'ready') trace.mark('answered');
            if (message.type === 'size' && trace.get().at.answered !== undefined) trace.mark('sized');
            // The slot turns `ready` when the bridge reports `ready`; until then the frame is still painting.
            if (message.type === 'ready') {
              // The preview may have moved while this document loaded: say where it stands now, also when it is empty (KI-20).
              for (const reply of onReadyMessages(options.slug)) send(reply);
            }
            if (message.type === 'ready' && acceptsReady(state, stalled, options.readyTimeout?.recover === true)) {
              stopReadyTimer();
              stalled = false;
              error = null;
              setState('ready');
            }
            for (const listener of [...listeners]) listener(message);
          },
        });
        trace.mark('created');
        refreshStall();
        if (!stalled) arm('document');
      } catch (failure) {
        if (mine !== token) return;
        stopReadyTimer();
        meta = null;
        error = failure instanceof Error && failure.message !== '' ? failure.message : 'This could not be loaded.';
        // `no-html`: the agent has not written this file yet (the service's answer); `not-found`: the screen is not listed yet.
        setState(isServiceError(failure, 'no-html') || isServiceError(failure, 'not-found') ? 'missing' : 'error');
      }
    },
    post: (message) => current?.send(message),
    unload: () => {
      token += 1;
      drop();
      meta = null;
      setState('idle');
    },
    dispose: () => {
      token += 1;
      drop();
      listeners.clear();
      iframe.remove();
    },
  };
};
