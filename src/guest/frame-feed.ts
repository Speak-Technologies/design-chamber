// How a design frame gets its document, and what happens when the first way does not start (issue #54).
//
// A frame is fed a `blob:` URL first (`frame-doc.ts` says why). On the OpenChamber Android app the WebView fires `load`
// for a sandboxed `blob:` frame and never runs its script, so the bridge never says `ready` and every screen spun for good;
// a `srcdoc` frame starts there. So: a blob frame that has loaded and not answered within `FEED_AFTER_LOAD_MS` (the bridge
// answers at DOMContentLoaded, before `load`), or that has neither loaded nor answered within `FEED_NO_LOAD_MS`, is fed
// again as srcdoc. Once a srcdoc frame answered after a blob one did not, the page remembers it and feeds srcdoc from the
// start, so only the first frame pays the wait.
//
// The second document is a new one: its own nonce and its own channel, the first channel disposed and the blob URL revoked,
// so an answer the blob document sends late is not taken for the new document's. The frame keeps the sandbox its owner
// gave it (`ARTBOARD_SANDBOX`, `allow-scripts` only): this module never touches that attribute.

import { createFrameChannel, type FrameChannel, type FrameIdentity, type MessageSourceLike, type MessageTargetLike, type PageMessageBody } from './frame-channel.ts';
import { applyFrameDocument, bundledBridge, createFrameDocument, type FrameDocument, type FrameElementLike, type FrameFeed, type FrameInit } from './frame-doc.ts';
import type { FrameToPageMessage } from '../shared/bridge-protocol.ts';

/** A blob frame that fired `load` and has not said `ready` this long after is fed again as srcdoc. */
export const FEED_AFTER_LOAD_MS = 600;
/** A blob frame that has neither fired `load` nor said `ready` this long after it was fed is fed again as srcdoc. */
export const FEED_NO_LOAD_MS = 6_000;

let remembered: FrameFeed = 'blob';

/** The feed a new frame starts with: blob, or srcdoc once this page has seen blob not start and srcdoc start. */
export const preferredFeed = (): FrameFeed => remembered;

/** Tests only: forget what the page learned. */
export const resetFeedMemory = (): void => {
  remembered = 'blob';
};

export type FeedAttempt = { feed: FrameFeed; /** This document replaces a blob one that did not start. */ fallback: boolean };

export type FrameFeedOptions = {
  frame: FrameElementLike & { readonly contentWindow: MessageTargetLike | null };
  /** The service-rendered document, without the bridge. */
  html: string;
  /** Without a nonce: every document gets its own. */
  init: Omit<FrameInit, 'nonce'>;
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
    doc = createFrameDocument(options.html, options.init, bridge, next.feed);
    // The channel exists before the document loads, so the bridge's first `ready` is answered.
    const mine = createFrameChannel({ artboardId: options.init.artboardId, nonce: doc.init.nonce, frame: options.frame, ...(options.window ? { window: options.window } : {}) });
    channel = mine;
    mine.subscribe((message) => {
      if (message.type === 'ready' && !answered) {
        answered = true;
        stopTimers();
        if (next.fallback) remembered = 'srcdoc';
      }
      options.onMessage(message, mine.send);
    });
    options.onAttempt?.(next);
    applyFrameDocument(options.frame, doc);
    if (next.feed === 'blob') noLoad = setTimeout(fallBack, FEED_NO_LOAD_MS);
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
