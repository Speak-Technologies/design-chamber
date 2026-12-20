// One sandboxed design frame: loads a rendered document through the guest, wraps it in a blob
// document with the bridge (`frame-doc.ts`), and talks to it through a validated frame channel
// (`frame-channel.ts`). The frame is `sandbox="allow-scripts"` — never `allow-same-origin` — so
// the design cannot reach this page.
//
// `channel` is stable across reloads: it forwards to the current document's channel, so a pin
// tracker (`trackPins`) built on it keeps working when the document is replaced.

import { createFrameChannel, type FrameChannel, type PageMessageBody } from '../../guest/frame-channel.ts';
import { ARTBOARD_SANDBOX, createFrameDocument, type FrameDocument } from '../../guest/frame-doc.ts';
import type { RenderMeta } from '../../shared/api.ts';
import type { BridgeMode, FrameToPageMessage, PresentKeys } from '../../shared/bridge-protocol.ts';
import { h } from '../components/dom.ts';
import type { RenderDoc } from '../../guest/service-client.ts';
import { client, isServiceError } from '../guest.ts';
import { acceptsReady, shouldStall } from '../model/wall-model.ts';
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
   * Present stage), else with what `stalled` says from whether the frame's document opened (the wall). With `recover`, a
   * `ready` that comes later still turns it `ready`; without, it stays an error until Try again.
   */
  readyTimeout?: { ms: number; message?: string; stalled?: (opened: boolean) => string; recover?: boolean };
};

export type FrameSlot = {
  iframe: HTMLIFrameElement;
  state: () => SlotState;
  meta: () => RenderMeta | null;
  error: () => string | null;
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
  let doc: FrameDocument | null = null;
  let current: FrameChannel | null = null;
  let token = 0;
  let readyTimer: ReturnType<typeof setTimeout> | null = null;
  /** The current document's `load` event came (it arrived and parsed); read when it stalls. */
  let opened = false;
  /** The current document turned `error` because it stalled, not because it failed to load. */
  let stalled = false;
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
    current?.dispose();
    current = null;
    doc?.revoke();
    doc = null;
    iframe.removeAttribute('src');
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
    channel,
    load: async (screenId, version, file) => {
      token += 1;
      const mine = token;
      stopReadyTimer();
      error = null;
      stalled = false;
      setState('loading');
      try {
        // Only a frame that shows the live design gets the design's saved page data, and it waits for it (the controller
        // answers within 2 s either way). An old version, a compare half and every other frame run with empty, unsaved storage.
        const saved = version === null && !options.loadDoc ? slotStorage(options.slug) : undefined;
        const fetched = options.loadDoc ? options.loadDoc(screenId, version) : client.loadRender(options.slug, screenId, version);
        const [rendered] = await Promise.all([fetched, saved?.ready]);
        if (mine !== token) return;
        meta = rendered.meta;
        drop();
        const tokens = [...slotTokens(options.slug)];
        const storage = saved?.init();
        doc = createFrameDocument(rendered.html, { artboardId: options.artboardId, file, mode: options.mode(), ...(options.keys ? { keys: options.keys } : {}), scroll: options.scroll(), ...(tokens.length > 0 ? { tokens } : {}), ...(storage ? { storage } : {}) });
        // The channel exists before the document loads, so the bridge's first `ready` is answered.
        const next = createFrameChannel({ artboardId: options.artboardId, nonce: doc.init.nonce, frame: iframe });
        next.subscribe((message) => {
          // The slot turns `ready` when the bridge reports `ready`; until then the frame is still painting.
          if (message.type === 'ready') {
            // The preview may have moved while this document loaded: say where it stands now, also when it is empty (KI-20).
            for (const reply of onReadyMessages(options.slug)) next.send(reply);
          }
          if (message.type === 'ready' && acceptsReady(state, stalled, options.readyTimeout?.recover === true)) {
            stopReadyTimer();
            stalled = false;
            error = null;
            setState('ready');
          }
          for (const listener of [...listeners]) listener(message);
        });
        current = next;
        opened = false;
        iframe.addEventListener(
          'load',
          () => {
            if (mine === token) opened = true;
          },
          { once: true },
        );
        iframe.src = doc.url;
        const timeout = options.readyTimeout;
        if (timeout) {
          readyTimer = setTimeout(() => {
            readyTimer = null;
            if (!shouldStall(mine, token, state)) return;
            // The document stays in the frame (it may still finish): with `recover` a late `ready` shows it; Try again reloads.
            error = timeout.message ?? timeout.stalled?.(opened) ?? 'This could not be loaded.';
            stalled = true;
            // One quiet line where a stall can be diagnosed (chrome://inspect on a phone): which step never came.
            console.warn('Design Chamber: a design frame did not start', { artboard: options.artboardId, opened, waitedMs: timeout.ms });
            setState('error');
          }, timeout.ms);
        }
      } catch (failure) {
        if (mine !== token) return;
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
