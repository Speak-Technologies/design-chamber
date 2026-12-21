// Builds the document an artboard frame loads (docs/SPEC.md §4.1, §8.2): the service-bundled
// HTML with the bridge injected as the first child of `<head>`, wrapped in a `blob:` URL.
//
// Why blob first and not srcdoc: a srcdoc document's base URL is our guest package path, so any
// relative URL the bundler did not inline would hit our own package (`'self'` is allowed for
// scripts); a blob document's relative URLs fail closed. The frame that loads it must be
// `sandbox="allow-scripts"` only — never with `allow-same-origin` (see `ARTBOARD_SANDBOX`).
//
// The srcdoc feed is for a device that does not start a blob frame (issue #54: the Android app's
// WebView fires `load` for a `blob:` or `data:` frame and never runs its script). `frame-feed.ts`
// decides when; here the srcdoc document gets `<base href="about:srcdoc">` as the very first thing
// in `<head>`, which makes it behave like the blob one: a relative URL fails to resolve (fails
// closed) and a `#fragment` link stays in the document (without the base it would resolve against
// our package path and navigate the frame away). The base goes right before the bridge, so it is
// ahead of everything the service put after the bridge's place; a design that writes its own
// `<base>` before its `<head>` tag keeps its own, as it does in a blob document.
//
// Blob stays first for what still differs: a document with no doctype is in standards mode as a
// srcdoc (quirks as a blob), and a design script can remove the base and get our package path as
// its base URL. That address is no secret from a design (a blob one can read it from a
// `securitypolicyviolation` event's `originalPolicy`), and neither can send it anywhere.

import { BRIDGE_PLACEHOLDER, type BridgeInit, type BridgeMode, type PresentKeys, type StorageInit, type TokenVar } from '../shared/bridge-protocol.ts';

/** The only sandbox value an artboard frame may carry. */
export const ARTBOARD_SANDBOX = 'allow-scripts';

/** The built bridge, or '' outside the panel bundle (unit tests pass their own). */
export const bundledBridge = (): string => (typeof __DC_BRIDGE__ === 'string' ? __DC_BRIDGE__ : '');

/** Random per document load; the bridge echoes it so a replaced document's messages are ignored. */
export const newNonce = (): string => {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
};

export type FrameInit = {
  artboardId: string;
  file: string;
  mode: BridgeMode;
  /** Present mode only: the key set a stage frame loads with (Phase 3 §9); ignored in Edit and Play. */
  keys?: PresentKeys;
  scroll?: { x: number; y: number };
  nonce?: string;
  /** The current tweak preview, applied before the first paint (Phase 2 §4.4). */
  tokens?: TokenVar[];
  /** The design's saved page data; only the live viewer passes it (Phase 2 §8.3). Omitted: empty, unsaved. */
  storage?: StorageInit;
};

export const bridgeInitOf = (init: FrameInit): BridgeInit => ({
  artboardId: init.artboardId,
  file: init.file,
  mode: init.mode,
  // `keys` travels only with present: the bridge refuses an init that pairs it with Edit or Play.
  ...(init.mode === 'present' && init.keys ? { keys: init.keys } : {}),
  scroll: init.scroll ?? { x: 0, y: 0 },
  nonce: init.nonce ?? newNonce(),
  ...(init.tokens ? { tokens: init.tokens } : {}),
  ...(init.storage ? { storage: init.storage } : {}),
});

/** JSON that is safe inside a `<script>` element: no `<` at all, so no `</script` or `<!--`. */
const scriptJson = (value: unknown): string =>
  JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

export const bridgeScriptTag = (init: BridgeInit, bridge: string): string => {
  if (/<\/script/i.test(bridge)) throw new Error('Design Chamber: the bridge script contains "</script" and cannot be injected.');
  return `<script data-dc-bridge>window.__DC=${scriptJson(init)};\n${bridge}\n</script>`;
};

const HEAD_OPEN = /<head(?=[\s>/])[^>]*>/i;
const HTML_OPEN = /<html(?=[\s>/])[^>]*>/i;
const BODY_OPEN = /<body(?=[\s>/])/i;
const DOCTYPE = /^\s*<!doctype[^>]*>/i;

/**
 * Inserts the bridge before any design script, so the bridge is installed first: in place of
 * the service's `BRIDGE_PLACEHOLDER` (which render mode puts at the start of `<head>`), else
 * right after the opening `<head>` tag. Without a `<head>` (agent HTML is often loose) one is
 * created after `<html>`, or after the doctype, or at the very start. `lead` goes right before
 * the bridge (the srcdoc feed's `<base>`).
 */
export const injectBridge = (html: string, init: BridgeInit, bridge: string, lead: string = ''): string => {
  const tag = `${lead}${bridgeScriptTag(init, bridge)}`;
  const placeholder = html.indexOf(BRIDGE_PLACEHOLDER);
  if (placeholder !== -1) return `${html.slice(0, placeholder)}${tag}${html.slice(placeholder + BRIDGE_PLACEHOLDER.length)}`;
  const head = HEAD_OPEN.exec(html);
  const body = BODY_OPEN.exec(html);
  // A `<head>` after `<body>` is design content (a string, a template), not the document head.
  if (head && (!body || head.index < body.index)) {
    const at = head.index + head[0].length;
    return `${html.slice(0, at)}${tag}${html.slice(at)}`;
  }
  const htmlOpen = HTML_OPEN.exec(html);
  if (htmlOpen && (!body || htmlOpen.index < body.index)) {
    const at = htmlOpen.index + htmlOpen[0].length;
    return `${html.slice(0, at)}<head>${tag}</head>${html.slice(at)}`;
  }
  const doctype = DOCTYPE.exec(html);
  const at = doctype ? doctype[0].length : 0;
  return `${html.slice(0, at)}<head>${tag}</head>${html.slice(at)}`;
};

/** How a frame gets its document: a `blob:` URL in `src`, or the text in `srcdoc` (a device that starts no blob frame). */
export type FrameFeed = 'blob' | 'srcdoc';

/** First in a srcdoc document's `<head>`: relative URLs fail closed and `#fragment` links stay in the document, as in a blob one. */
export const SRCDOC_BASE = '<base href="about:srcdoc">';

export type BlobFrameDocument = { feed: 'blob'; url: string; init: BridgeInit; revoke: () => void };
export type SrcdocFrameDocument = { feed: 'srcdoc'; html: string; init: BridgeInit; revoke: () => void };
export type FrameDocument = BlobFrameDocument | SrcdocFrameDocument;

/**
 * The document for an artboard `<iframe>`: a blob URL for `src`, or with `feed` srcdoc the text for `srcdoc`.
 * Call `revoke()` when the frame unloads or is replaced (a srcdoc document holds no object URL, so it does nothing there).
 */
export function createFrameDocument(html: string, init: FrameInit, bridge?: string, feed?: 'blob'): BlobFrameDocument;
export function createFrameDocument(html: string, init: FrameInit, bridge: string | undefined, feed: 'srcdoc'): SrcdocFrameDocument;
export function createFrameDocument(html: string, init: FrameInit, bridge: string | undefined, feed: FrameFeed): FrameDocument;
export function createFrameDocument(html: string, init: FrameInit, bridge: string = bundledBridge(), feed: FrameFeed = 'blob'): FrameDocument {
  const bridgeInit = bridgeInitOf(init);
  if (feed === 'srcdoc') return { feed, html: injectBridge(html, bridgeInit, bridge, SRCDOC_BASE), init: bridgeInit, revoke: () => undefined };
  const blob = new Blob([injectBridge(html, bridgeInit, bridge)], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  let revoked = false;
  return {
    feed,
    url,
    init: bridgeInit,
    revoke: () => {
      if (revoked) return;
      revoked = true;
      URL.revokeObjectURL(url);
    },
  };
}

/** What `applyFrameDocument` needs of an `<iframe>`. */
export type FrameElementLike = { src: string; srcdoc: string; removeAttribute(name: string): void };

/** Gives the frame its document: `src` for a blob one, `srcdoc` for the other, never both (a leftover `srcdoc` would win over `src`). */
export const applyFrameDocument = (frame: FrameElementLike, doc: FrameDocument): void => {
  if (doc.feed === 'blob') {
    frame.removeAttribute('srcdoc');
    frame.src = doc.url;
  } else {
    frame.removeAttribute('src');
    frame.srcdoc = doc.html;
  }
};
