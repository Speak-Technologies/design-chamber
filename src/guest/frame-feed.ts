// How a design frame gets its document, and what happens when the first way does not start (issue #54).
//
// A frame is fed a `blob:` URL first (`frame-doc.ts` says why). On the OpenChamber Android app the WebView fires `load`
// for a sandboxed `blob:` frame and never runs its script, so the bridge never says `ready` and every screen spun for good;
// a `srcdoc` frame starts there. So: a blob frame that has loaded and not answered within `FEED_AFTER_LOAD_MS` (the bridge
// answers at DOMContentLoaded, before `load`), or that has neither loaded nor answered within `FEED_NO_LOAD_MS`, is fed
// again as srcdoc. Once a srcdoc frame answered after a blob one did not, the page remembers it and feeds srcdoc from the
// start, so only the first frame pays the wait. Once a blob frame has answered on this page, blob works here: a frame
// that has not loaded after `FEED_NO_LOAD_MS` is then only a slow design, and is left to finish.
//
// The `load` that counts is the fed document's. A frame that was emptied fires one for its blank page a few ms later,
// possibly after the next document was set: `createLoadFilter` drops that one.
//
// The second document is a new one: its own nonce and its own channel, the first channel disposed and the blob URL revoked,
// so an answer the blob document sends late is not taken for the new document's. The frame keeps the sandbox its owner
// gave it (`ARTBOARD_SANDBOX`, `allow-scripts` only): this module never touches that attribute.

import { createFrameChannel, type FrameChannel, type FrameIdentity, type MessageSourceLike, type MessageTargetLike, type PageMessageBody } from './frame-channel.ts';
import { applyFrameDocument, bundledBridge, createFrameDocument, type FrameDocument, type FrameElementLike, type FrameFeed, type FrameInit } from './frame-doc.ts';
import type { FrameToPageMessage } from '../shared/bridge-protocol.ts';

/** A blob frame that fired `load` and has not said `ready` this long after is fed again as srcdoc. */
export const FEED_AFTER_LOAD_MS = 600;
/** A blob frame that has neither fired `load` nor said `ready` this long after it was fed is fed again as srcdoc, unless blob has answered on this page before. */
export const FEED_NO_LOAD_MS = 6_000;
/** A `load` this soon after the frame was emptied, and the first since, is the blank page's, not the new document's. */
export const STALE_LOAD_MS = 250;

let remembered: FrameFeed = 'blob';
/** A blob document has said `ready` on this page: blob frames start here. */
let blobAnswered = false;

/** The feed a new frame starts with: blob, or srcdoc once this page has seen blob not start and srcdoc start. */
export const preferredFeed = (): FrameFeed => remembered;

/** Tests only: forget what the page learned. */
export const resetFeedMemory = (): void => {
  remembered = 'blob';
  blobAnswered = false;
};

export type LoadFilter = {
  /** The frame held a document and was just emptied: its blank page will fire a `load`. */
  emptied: () => void;
  /** A `load` event came; `hasDocument`: the frame has a `src` or `srcdoc` now. True when it is the fed document's. */
  counts: (hasDocument: boolean) => boolean;
};

/**
 * Tells a fed document's `load` from the `load` of the blank page an emptied frame goes to. That one comes a few ms after
 * the emptying: while the frame is still empty, or, when the next document was set in between, as the first `load` within
 * `STALE_LOAD_MS`. Only one is dropped per emptying. `now` is injectable for tests.
 */
export const createLoadFilter = (now: () => number = () => Date.now()): LoadFilter => {
  let emptiedAt: number | null = null;
  return {
    emptied: () => {
      emptiedAt = now();
    },
    counts: (hasDocument) => {
      const stale = emptiedAt !== null && now() - emptiedAt < STALE_LOAD_MS;
      emptiedAt = null;
      return hasDocument && !stale;
    },
  };
};

export type FeedAttempt = { feed: FrameFeed; /** This document replaces a blob one that did not start. */ fallback: boolean };

export type FrameFeedOptions = {
  frame: FrameElementLike & { readonly contentWindow: MessageTargetLike | null };
  /** The service-rendered document, without the bridge. */
  html: string;
  /** Read for each document, so a second one starts from what the page holds then (its saved page data, the tweak preview). Without a nonce: every document gets its own. */
  init: () => Omit<FrameInit, 'nonce'>;
  /** Validated messages from the document now in the frame; `send` posts to it. */
  onMessage: (message: FrameToPageMessage, send: (body: PageMessageBody) => void) => void;
  /** Called for each document handed to the frame (once, or twice with the fallback). */
  onAttempt?: (attempt: FeedAttempt) => void;
  bridge?: string;
  /** Where `message` events arrive; defaults to `window`. */
  window?: MessageSourceLike;
};

export type FrameFeedHandle = {
  readonly identity: FrameIdentity;
  attempt: () => FeedAttempt;
  send: (body: PageMessageBody) => void;
  /** The frame fired `load` for the document it was fed (its owner filters out the loads of an emptied frame). */
  loaded: () => void;
  /** Ends it: no fallback after this, the channel is gone and the blob URL revoked. The owner empties the frame. */
  stop: () => void;
};

export const startFrameFeed = (options: FrameFeedOptions): FrameFeedHandle => {
  const bridge = options.bridge ?? bundledBridge();
  let doc: FrameDocument;
  let channel: FrameChannel;
  let attempt: FeedAttempt;
  let answered = false;
  let stopped = false;
  let afterLoad: ReturnType<typeof setTimeout> | null = null;
  let noLoad: ReturnType<typeof setTimeout> | null = null;

  const stopTimers = (): void => {
    if (afterLoad !== null) clearTimeout(afterLoad);
    if (noLoad !== null) clearTimeout(noLoad);
    afterLoad = null;
    noLoad = null;
  };

  const feed = (next: FeedAttempt): void => {
    attempt = next;
    const init = options.init();
    doc = createFrameDocument(options.html, init, bridge, next.feed);
    // The channel exists before the document loads, so the bridge's first `ready` is answered.
    const mine = createFrameChannel({ artboardId: init.artboardId, nonce: doc.init.nonce, frame: options.frame, ...(options.window ? { window: options.window } : {}) });
    channel = mine;
    mine.subscribe((message) => {
      if (message.type === 'ready' && !answered) {
        answered = true;
        stopTimers();
        if (next.fallback) remembered = 'srcdoc';
        if (next.feed === 'blob') blobAnswered = true;
      }
      options.onMessage(message, mine.send);
    });
    options.onAttempt?.(next);
    applyFrameDocument(options.frame, doc);
    // Without a `load`: only while blob has never answered here. After that, a frame this slow is a slow design. Asked
    // again when the wait ends: a wall feeds all its frames before any has answered, and one answering as a blob settles it for the rest.
    if (next.feed === 'blob' && !blobAnswered) {
      noLoad = setTimeout(() => {
        noLoad = null;
        if (!blobAnswered) fallBack();
      }, FEED_NO_LOAD_MS);
    }
  };

  const fallBack = (): void => {
    stopTimers();
    if (stopped || answered || attempt.feed !== 'blob') return;
    channel.dispose();
    doc.revoke();
    feed({ feed: 'srcdoc', fallback: true });
  };

  feed({ feed: remembered, fallback: false });

  return {
    get identity() {
      return channel.identity;
    },
    attempt: () => attempt,
    send: (body) => channel.send(body),
    loaded: () => {
      if (stopped || answered || attempt.feed !== 'blob' || afterLoad !== null) return;
      afterLoad = setTimeout(fallBack, FEED_AFTER_LOAD_MS);
    },
    stop: () => {
      if (stopped) return;
      stopped = true;
      stopTimers();
      channel.dispose();
      doc.revoke();
    },
  };
};
