// Page ↔ design-frame protocol (docs/SPEC.md §8.3).
//
// The page (our guest) talks to each artboard's nested frame with `postMessage(msg, '*')`
// — the frame has an opaque origin, so `'*'` is the only target that works. The design's
// own scripts share the realm with the bridge, so every frame → page message is advisory:
// the page accepts one only when `event.source === artboardIframe.contentWindow`, the
// shape validates here, and `artboardId` + `nonce` match the document it loaded. Nothing
// in this channel is privileged; it can only move pins, report sizes, ask to navigate
// within the design, or ask to open a URL the user then confirms.

import {
  ANCHOR_HTML_MAX,
  ANCHOR_SELECTOR_MAX,
  ANCHOR_TEXT_MAX,
  BRIDGE_ANCHORS_MAX,
  BRIDGE_ARTBOARD_ID_MAX,
  BRIDGE_COORD_MAX,
  BRIDGE_NONCE_MAX,
  BRIDGE_TAG_MAX,
  BRIDGE_TITLE_MAX,
  BRIDGE_URL_MAX,
  CSS_PROPERTY_PATTERN,
  CSS_VALUE_MAX,
  DATA_PART_REF_PATTERN,
  EDIT_PROBE_ID_MAX,
  EDIT_PROBE_SCAN_MAX,
  ELEMENT_CLASS_MAX,
  ELEMENT_DEPTH_MAX,
  ELEMENT_TEXT_HEAD_MAX,
  INSPECT_COMPUTED_MAX,
  INSPECT_MATCHES_MAX,
  INSPECT_MESSAGE_MAX_BYTES,
  INSPECT_OWN_STYLE_MAX,
  INSPECT_RULE_TEXT_MAX,
  INSPECT_RULES_MAX,
  INSPECT_SELECTOR_MAX,
  INSPECT_VALUE_MAX,
  PAGE_STATE_BATCH_MAX_CHARS,
  PAGE_STATE_CHANGES_MAX,
  PREVIEW_STYLE_DECLS_MAX,
  TEXT_EDIT_MAX,
  TOKEN_PREVIEW_NAME_PATTERN,
  TOKEN_PREVIEW_VALUE_PATTERN,
  TOKEN_PREVIEW_VARS_MAX,
} from './limits.ts';
import { isBoardEntryKey } from './system-board.ts';
import { isBalancedQuotes } from './tokens-css.ts';
import type { ElementTarget, Rect } from './types.ts';

export const BRIDGE_PROTOCOL_VERSION = 1;

/**
 * Marker the service's render mode puts at the start of `<head>` (§9.5); the guest's
 * `frame-doc.ts` replaces it with the bridge script. Exports never contain it.
 */
export const BRIDGE_PLACEHOLDER = '<!--dc-bridge-->';

/** `present` is Play plus the present keys (Phase 3 AD-10, §9). */
export type BridgeMode = 'edit' | 'play' | 'present';

/**
 * Which keys present mode forwards (Phase 3 §9): `sequence` (a canvas: every `BRIDGE_KEYS` key moves
 * the stage) or `scroll` (a page design: only `BRIDGE_PRESENT_SCROLL_KEYS`, the rest scroll the frame).
 */
export type PresentKeys = 'sequence' | 'scroll';

/** One custom property of the tweak preview, set inline on `<html>` (Phase 2 §4.4). */
export type TokenVar = { name: string; value: string };

/** Seeds the frame's storage stand-in; without a valid one the frame runs empty and unsaved (Phase 2 §8.3). */
export type StorageInit = { persist: boolean; items: [string, string][] };

/** One saved-page-data change: a value, or `null` to remove the key. */
export type StorageChange = [string, string | null];

/** `window.__DC`, set by `frame-doc.ts` before the bridge runs. */
export type BridgeInit = {
  artboardId: string;
  /** Design-relative file this document renders (`screens/home.html`, `index.html`). */
  file: string;
  mode: BridgeMode;
  /** Present mode only: the key set, as `set-mode` carries it (a stage frame that loads straight into present). */
  keys?: PresentKeys;
  /** Scroll position to restore after a reload. */
  scroll: { x: number; y: number };
  /** Random per document load; echoed on every message so stale documents are ignored. */
  nonce: string;
  /** The current tweak preview, applied before the first paint (Phase 2 §4.4). */
  tokens?: TokenVar[];
  /** The design's saved page data (Phase 2 §8.3). */
  storage?: StorageInit;
};

type Envelope<T extends string> = { dc: typeof BRIDGE_PROTOCOL_VERSION; type: T; artboardId: string; nonce: string };

// ---- Page → frame ----

export type AnchorQuery = { id: string; selector: string; text: string; html: string };

export type PageToFrameMessage =
  | Envelope<'init-ack'>
  /** `keys` only with `mode: 'present'` (Phase 3 §9). */
  | (Envelope<'set-mode'> & { mode: BridgeMode; keys?: PresentKeys })
  /** Frame-px point; the bridge answers `hit`. */
  | (Envelope<'hit-test'> & { x: number; y: number })
  | (Envelope<'resolve-anchors'> & { anchors: AnchorQuery[] })
  | (Envelope<'scroll-by'> & { dx: number; dy: number })
  | (Envelope<'scroll-to'> & { x: number; y: number })
  | (Envelope<'highlight'> & { selector: string | null })
  /** Frame-px click point; the bridge answers `edit-probe-result` (Phase 2 §3.1). */
  | (Envelope<'edit-probe'> & { x: number; y: number })
  /** The tweak preview: inline custom properties on `<html>`; `vars: []` clears it (Phase 2 §4.4). */
  | (Envelope<'set-tokens'> & { vars: TokenVar[] })
  /** Another frame's saved page data; updates the stand-in's map, never posts back (Phase 2 §8.3). */
  | (Envelope<'storage-sync'> & { clear: boolean; changes: StorageChange[] })
  /** Phase 4 (library and canvas AD-H3): frame-px point; the bridge answers `inspect-result`. */
  | (Envelope<'inspect'> & { x: number; y: number })
  /**
   * Phase 4 (AD-H4): a live preview on the selected element's inline style, or `clear` to drop it. The page
   * runs `parseDeclarations` before sending; the bridge only sets properties, it never parses CSS text.
   */
  | (Envelope<'preview-style'> & ({ decls: StyleDecl[] } | { clear: true }));

/** One property of a style preview: a CSS property name and a value without control characters. */
export type StyleDecl = { prop: string; value: string };

// ---- Frame → page ----

export type HitElement = {
  selector: string;
  text: string;
  html: string;
  rect: Rect;
  tag: string;
  /**
   * The `data-dc-entry` attribute of the closest ancestor that has one, when it matches
   * `BOARD_ENTRY_PATTERN`, else null (Phase 2.5 §4.2). Advisory: only the board view reads it;
   * a design frame's entry is ignored everywhere else.
   */
  entry?: string | null;
  /**
   * The parent element's box in document px like `rect`, for the gaps shown while Alt is held (borrowed features, item 4).
   * `null` when there is no useful one (the parent is `<body>` or `<html>`). Checked exactly as `rect` is, so a message with a
   * bad box is dropped whole. Advisory: only used to draw, never part of a write.
   */
  container?: Rect | null;
};
export type AnchorResult = { id: string; found: boolean; rect: Rect | null; exact: boolean };

/** What the bridge reports about the element under an edit-probe point (Phase 2 §3.1); advisory, never a write. */
export type EditProbe = {
  /** Lower-case tag name, ≤ `BRIDGE_TAG_MAX`. */
  tag: string;
  /** The element's id attribute, ≤ `EDIT_PROBE_ID_MAX`, else null. */
  id: string | null;
  /** childElementCount === 0. */
  leaf: boolean;
  /** normalizeText(textContent), ≤ `TEXT_EDIT_MAX + 1` chars. */
  text: string;
  /** The text was longer than `TEXT_EDIT_MAX`. */
  truncated: boolean;
  /** Index of this element among the same-text leaves, in document order. */
  sameIndex: number;
  /** How many elements are the same; 0 = not counted (scan cap reached). */
  sameCount: number;
  dir: 'ltr' | 'rtl';
  /** Document px, as `hit`. */
  rect: Rect;
};

/** A style rule that applies to the inspected element (AD-H3). `src` is the owning sheet's `data-dc-src`, null for this screen's own `<style>`. */
export type InspectRule = { selectorText: string; declarations: string; src: string | null; matches: number };

/**
 * What the frame reports about the inspected element (AD-H3). Advisory: it only fills the panels; a
 * design can forge it for its own artboard, and every write is planned from the file by the service.
 */
export type InspectReport = {
  target: ElementTarget;
  /** Computed values as pairs (a key is never an object key), ≤ `INSPECT_COMPUTED_MAX`; the page keeps only its own property list. */
  computed: [string, string][];
  rules: InspectRule[];
  ownStyle: string;
  layout: { parentDisplay: string; position: string };
  /** A picture or video element's source kind and natural size; null for anything else. */
  media: { tag: 'img' | 'video'; source: 'file' | 'data' | 'remote' | 'none'; width: number; height: number } | null;
  /**
   * Phase 4 WP-C5a (additive; the frame always sends it, a report without it is still valid): the computed
   * `background-color` of the element, then of each ancestor outward, ending at the first opaque one (alpha 1).
   * At most `INSPECT_BACKDROP_MAX` entries of at most `INSPECT_VALUE_MAX` characters. No opaque entry at the end:
   * the page's own canvas (white unless the browser says otherwise) is behind. The page keeps colour syntax only.
   */
  backdrop?: string[];
  /**
   * Phase 4 WP-C5a (additive): the element's box in document px like `hit` (`getBoundingClientRect` plus the
   * scroll; for a transformed element, the axis-aligned box around it). Each number finite and within
   * ±`INSPECT_RECT_MAX`, `w` and `h` ≥ 0. The frame leaves it out when the box is outside those bounds.
   */
  rect?: Rect;
  /**
   * Phase 4 WP-C5a (additive): the pixels behind or of the text are more than the plain colours of `backdrop`, so its
   * contrast can't be measured from them (the classes are `notPlainOf` in `src/guest/bridge/inspect.ts`: a picture,
   * gradient, pseudo-element layer, an element stacked under or over the part, an effect such as opacity, a filter, a
   * mask or a blend, or text drawn other than in its colour). `cleanInspectReport` keeps it only when it is a boolean.
   */
  backdropImage?: boolean;
  /**
   * Phase 4 WP-C5a (additive): the element's untransformed border-box size (`offsetWidth`, `offsetHeight`), to hold
   * `rect` against. Each finite, ≥ 0 and within `INSPECT_RECT_MAX`. Left out for an element that has none (SVG).
   */
  layoutSize?: { w: number; h: number };
  /**
   * Phase 4 WP-C5a (additive): the element or one around it is turned, scaled, flipped, zoomed or on a motion path
   * (a translation alone is not), so handles drawn on `rect` would drag the wrong way. Kept only when a boolean.
   */
  transformed?: boolean;
};

/** Phase 4 WP-C5a: background colours one report carries, the element's own first. */
export const INSPECT_BACKDROP_MAX = 16;
/** Phase 4 WP-C5a: the largest magnitude of a reported box's numbers, in px. */
export const INSPECT_RECT_MAX = 1_000_000;

export type FrameToPageMessage =
  | (Envelope<'ready'> & { docWidth: number; docHeight: number; title: string })
  | (Envelope<'size'> & { docWidth: number; docHeight: number })
  | (Envelope<'scroll'> & { x: number; y: number })
  /** Answer to `hit-test` at (`x`,`y`); `element` is null when nothing is under the point. */
  | (Envelope<'hit'> & { x: number; y: number; element: HitElement | null })
  | (Envelope<'anchors'> & { results: AnchorResult[] })
  /** In-design link: `href` is the design-relative path (`screens/checkout.html`), `hash` includes `#` or is empty. */
  | (Envelope<'navigate'> & { href: string; hash: string })
  | (Envelope<'open-external'> & { url: string })
  /** Forwarded only for ctrl/meta wheel, and any wheel in Edit mode. */
  | (Envelope<'wheel'> & { deltaX: number; deltaY: number; x: number; y: number; ctrl: boolean })
  | (Envelope<'key'> & { key: BridgeKey; ctrl: boolean; meta: boolean; shift: boolean })
  /**
   * Answer to `edit-probe` at (`x`,`y`); `probe` is null when nothing is under the point (Phase 2 §3.1).
   * `target` (Phase 4 AD-H1) only beside a probe; text edits keep their own locator.
   */
  | (Envelope<'edit-probe-result'> & { x: number; y: number; probe: EditProbe | null; target?: ElementTarget })
  /** Phase 4 (AD-H3): answer to `inspect` at (`x`,`y`); `report` is null when nothing is under the point. */
  | (Envelope<'inspect-result'> & { x: number; y: number; report: InspectReport | null })
  /** One task's saved page data, split to fit both caps; only the first batch carries `clear` (Phase 2 §8.3). */
  | (Envelope<'storage-batch'> & { clear: boolean; changes: StorageChange[] })
  /** Present mode: the user did something in the frame, so the page shows the bar (Phase 3 §9). Throttled in the frame. */
  | Envelope<'activity'>
  /** Present mode: a horizontal swipe inside the frame (`PRESENT_SWIPE_MIN_PX`, `PRESENT_SWIPE_MAX_MS`). */
  | (Envelope<'swipe'> & { direction: 'next' | 'previous' })
  /** A drag carrying files entered the frame: the page raises its drop layer. Carries no file data, names or types. */
  | Envelope<'drag-files'>
  /**
   * Phase 4 Data (AD-D18): a click on an embedded part (`[data-dc-part]`) in Play or Present, at most one a second
   * (`guest/bridge/parts.ts`). `ref` is `<slug>#<part>` (`DATA_PART_REF_PATTERN`); the page reads only `ref`, checks it
   * again and opens that data page if it exists, nothing else (`guest/open-part.ts`).
   */
  | (Envelope<'open-part'> & { ref: string });

/**
 * Every key a frame may forward (Phase 3 §9): the wall shortcuts (Escape, Space, + and = unshifted, −, 0,
 * 1), P to start Present, and the present keys (arrows, Page Up/Down, Home, End, Enter, H, L, 2 to 9).
 * Which subset the bridge forwards depends on the mode: `BRIDGE_WALL_KEYS` in Edit and Play, all of
 * these in present mode with `keys: 'sequence'`, `BRIDGE_PRESENT_SCROLL_KEYS` with `keys: 'scroll'`.
 */
export const BRIDGE_KEYS = [
  'Escape', ' ', '+', '=', '-', '0', '1', 'p', 'P',
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', 'Enter', 'h', 'H', 'l', 'L',
  '2', '3', '4', '5', '6', '7', '8', '9',
] as const;
export type BridgeKey = (typeof BRIDGE_KEYS)[number];
/** The keys Edit and Play forward: the wall shortcuts plus P. */
export const BRIDGE_WALL_KEYS: readonly BridgeKey[] = ['Escape', ' ', '+', '=', '-', '0', '1', 'p', 'P'];
/** The keys present mode forwards on a page design (`keys: 'scroll'`): the rest scroll the frame natively. */
export const BRIDGE_PRESENT_SCROLL_KEYS: readonly BridgeKey[] = ['Escape', 'h', 'H', 'l', 'L'];

export type PageToFrameType = PageToFrameMessage['type'];
export type FrameToPageType = FrameToPageMessage['type'];

/** Artboard id used by the wall and the bridge: `<screen id | "page">@<viewport id>`. */
export const artboardIdOf = (screen: string | null, viewport: string): string => `${screen ?? 'page'}@${viewport}`;

// ---- Validation (pure; both ends use it) ----

type Rec = Record<string, unknown>;

const isRec = (value: unknown): value is Rec =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isStr = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max;
const isId = (value: unknown, max: number): value is string => isStr(value, max) && value.length > 0;
const isNum = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= BRIDGE_COORD_MAX;
const isSize = (value: unknown): value is number => isNum(value) && value >= 0;
const isBool = (value: unknown): value is boolean => typeof value === 'boolean';
const isMode = (value: unknown): value is BridgeMode => value === 'edit' || value === 'play' || value === 'present';
const isPresentKeys = (value: unknown): value is PresentKeys => value === 'sequence' || value === 'scroll';
const isRect = (value: unknown): value is Rect =>
  isRec(value) && isNum(value.x) && isNum(value.y) && isSize(value.w) && isSize(value.h);
const isKey = (value: unknown): value is BridgeKey => (BRIDGE_KEYS as readonly unknown[]).includes(value);
const isList = <T>(value: unknown, max: number, item: (entry: unknown) => entry is T): value is T[] =>
  Array.isArray(value) && value.length <= max && value.every(item);

const isAnchorQuery = (value: unknown): value is AnchorQuery =>
  isRec(value) &&
  isId(value.id, BRIDGE_ARTBOARD_ID_MAX) &&
  isStr(value.selector, ANCHOR_SELECTOR_MAX) &&
  isStr(value.text, ANCHOR_TEXT_MAX) &&
  isStr(value.html, ANCHOR_HTML_MAX);

const isAnchorResult = (value: unknown): value is AnchorResult =>
  isRec(value) &&
  isId(value.id, BRIDGE_ARTBOARD_ID_MAX) &&
  isBool(value.found) &&
  isBool(value.exact) &&
  (value.rect === null || isRect(value.rect));

const isHitElement = (value: unknown): value is HitElement =>
  isRec(value) &&
  isStr(value.selector, ANCHOR_SELECTOR_MAX) &&
  isStr(value.text, ANCHOR_TEXT_MAX) &&
  isStr(value.html, ANCHOR_HTML_MAX) &&
  isRect(value.rect) &&
  isId(value.tag, BRIDGE_TAG_MAX) &&
  // Phase 2.5 §4.2: optional; null or a board entry key, nothing else.
  (value.entry === undefined || value.entry === null || (typeof value.entry === 'string' && isBoardEntryKey(value.entry))) &&
  (value.container === undefined || value.container === null || isRect(value.container));

const isInt = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value);

/** A preview value: a plain custom-property value that cannot break out of a declaration (§4.4). */
const isTokenVar = (value: unknown): value is TokenVar =>
  isRec(value) &&
  typeof value.name === 'string' &&
  TOKEN_PREVIEW_NAME_PATTERN.test(value.name) &&
  typeof value.value === 'string' &&
  TOKEN_PREVIEW_VALUE_PATTERN.test(value.value) &&
  isBalancedQuotes(value.value);

/**
 * Storage changes: 2-tuples of a string key and a string-or-null value, with the sum of all key
 * and value lengths counted while validating and stopped at the first excess (§10.4). The shim
 * splits to fit both caps, so a rejected batch means a hostile or broken frame.
 */
const isStorageChanges = (value: unknown): value is StorageChange[] => {
  if (!Array.isArray(value) || value.length > PAGE_STATE_CHANGES_MAX) return false;
  let chars = 0;
  for (const entry of value) {
    if (!Array.isArray(entry) || entry.length !== 2) return false;
    const key: unknown = entry[0];
    const item: unknown = entry[1];
    if (typeof key !== 'string' || (item !== null && typeof item !== 'string')) return false;
    chars += key.length + (item === null ? 0 : item.length);
    if (chars > PAGE_STATE_BATCH_MAX_CHARS) return false;
  }
  return true;
};

const isEditProbe = (value: unknown): value is EditProbe =>
  isRec(value) &&
  isId(value.tag, BRIDGE_TAG_MAX) &&
  (value.id === null || isId(value.id, EDIT_PROBE_ID_MAX)) &&
  isBool(value.leaf) &&
  isStr(value.text, TEXT_EDIT_MAX + 1) &&
  isBool(value.truncated) &&
  isInt(value.sameIndex) &&
  value.sameIndex >= 0 &&
  isInt(value.sameCount) &&
  value.sameCount >= 0 &&
  value.sameCount <= EDIT_PROBE_SCAN_MAX &&
  (value.sameCount === 0 || value.sameIndex < value.sameCount) &&
  (value.dir === 'ltr' || value.dir === 'rtl') &&
  isRect(value.rect);

/** One step of an element path: nth of `of` same-tag children, of `children` element children in all (QA C5a #1). */
const isElementStep = (step: unknown): step is ElementTarget['steps'][number] =>
  isRec(step) &&
  isId(step.tag, BRIDGE_TAG_MAX) &&
  isInt(step.nth) &&
  isInt(step.of) &&
  isInt(step.children) &&
  step.nth >= 0 &&
  step.nth < step.of &&
  step.of <= step.children &&
  step.children <= EDIT_PROBE_SCAN_MAX;

const isElementTarget = (value: unknown): value is ElementTarget =>
  isRec(value) &&
  isList(value.steps, ELEMENT_DEPTH_MAX, isElementStep) &&
  (value.id === null || isId(value.id, EDIT_PROBE_ID_MAX)) &&
  isStr(value.className, ELEMENT_CLASS_MAX) &&
  isStr(value.textHead, ELEMENT_TEXT_HEAD_MAX);

/** No C0, DEL or C1 control in a style value: it reaches `style.setProperty` only, never CSS text. */
const isStyleValue = (value: unknown): value is string => isStr(value, CSS_VALUE_MAX) && !/[\u0000-\u001f\u007f-\u009f]/.test(value);
const isPropName = (value: unknown): value is string => typeof value === 'string' && CSS_PROPERTY_PATTERN.test(value);
const isStyleDecl = (value: unknown): value is StyleDecl => isRec(value) && isPropName(value.prop) && isStyleValue(value.value);

const isInspectRule = (value: unknown): value is InspectRule =>
  isRec(value) &&
  isStr(value.selectorText, INSPECT_SELECTOR_MAX) &&
  isStr(value.declarations, INSPECT_RULE_TEXT_MAX) &&
  (value.src === null || isId(value.src, BRIDGE_URL_MAX)) &&
  isInt(value.matches) &&
  value.matches >= 0 &&
  value.matches <= INSPECT_MATCHES_MAX;

const isComputedPair = (value: unknown): value is [string, string] =>
  Array.isArray(value) && value.length === 2 && isPropName(value[0]) && isStr(value[1], INSPECT_VALUE_MAX);

const isInspectMedia = (value: unknown): value is NonNullable<InspectReport['media']> =>
  isRec(value) &&
  (value.tag === 'img' || value.tag === 'video') &&
  (value.source === 'file' || value.source === 'data' || value.source === 'remote' || value.source === 'none') &&
  isSize(value.width) &&
  isSize(value.height);

const isRectNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= INSPECT_RECT_MAX;

/** A reported box: finite numbers within ±`INSPECT_RECT_MAX`, width and height not negative. The frame checks its own box with it too. */
export const isInspectRect = (value: unknown): value is Rect =>
  isRec(value) && isRectNumber(value.x) && isRectNumber(value.y) && isRectNumber(value.w) && isRectNumber(value.h) && value.w >= 0 && value.h >= 0;

/** An untransformed size: two finite numbers from 0 to `INSPECT_RECT_MAX`. */
export const isInspectSize = (value: unknown): value is { w: number; h: number } =>
  isRec(value) && isRectNumber(value.w) && isRectNumber(value.h) && value.w >= 0 && value.h >= 0;

/** Shape only (≤ 16 strings of ≤ 200 characters); `cleanInspectReport` keeps the ones that read as a colour. */
const isBackdrop = (value: unknown): value is string[] => isList(value, INSPECT_BACKDROP_MAX, (entry: unknown): entry is string => isStr(entry, INSPECT_VALUE_MAX));

const isInspectReport = (value: unknown): value is InspectReport =>
  isRec(value) &&
  isElementTarget(value.target) &&
  isList(value.computed, INSPECT_COMPUTED_MAX, isComputedPair) &&
  isList(value.rules, INSPECT_RULES_MAX, isInspectRule) &&
  isStr(value.ownStyle, INSPECT_OWN_STYLE_MAX) &&
  isRec(value.layout) &&
  isStr(value.layout.parentDisplay, 40) &&
  isStr(value.layout.position, 40) &&
  (value.media === null || isInspectMedia(value.media)) &&
  (value.backdrop === undefined || isBackdrop(value.backdrop)) &&
  (value.rect === undefined || isInspectRect(value.rect)) &&
  (value.layoutSize === undefined || isInspectSize(value.layoutSize));

/** The whole message's size, so a frame can't post a large report that passes every field cap. */
const withinBytes = (value: Rec, max: number): boolean => {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).length <= max;
  } catch {
    return false;
  }
};

const hasEnvelope = (value: Rec): boolean =>
  value.dc === BRIDGE_PROTOCOL_VERSION &&
  isId(value.artboardId, BRIDGE_ARTBOARD_ID_MAX) &&
  isId(value.nonce, BRIDGE_NONCE_MAX);

const PAGE_TO_FRAME: Record<PageToFrameType, (m: Rec) => boolean> = {
  'init-ack': () => true,
  'set-mode': (m) => isMode(m.mode) && (m.keys === undefined || (m.mode === 'present' && isPresentKeys(m.keys))),
  'hit-test': (m) => isNum(m.x) && isNum(m.y),
  'resolve-anchors': (m) => isList(m.anchors, BRIDGE_ANCHORS_MAX, isAnchorQuery),
  'scroll-by': (m) => isNum(m.dx) && isNum(m.dy),
  'scroll-to': (m) => isNum(m.x) && isNum(m.y),
  highlight: (m) => m.selector === null || isStr(m.selector, ANCHOR_SELECTOR_MAX),
  'edit-probe': (m) => isNum(m.x) && isNum(m.y),
  'set-tokens': (m) => isList(m.vars, TOKEN_PREVIEW_VARS_MAX, isTokenVar),
  'storage-sync': (m) => isBool(m.clear) && isStorageChanges(m.changes),
  inspect: (m) => isNum(m.x) && isNum(m.y),
  'preview-style': (m) => (m.clear === true && m.decls === undefined) || (m.clear === undefined && isList(m.decls, PREVIEW_STYLE_DECLS_MAX, isStyleDecl)),
};

const FRAME_TO_PAGE: Record<FrameToPageType, (m: Rec) => boolean> = {
  ready: (m) => isSize(m.docWidth) && isSize(m.docHeight) && isStr(m.title, BRIDGE_TITLE_MAX),
  size: (m) => isSize(m.docWidth) && isSize(m.docHeight),
  scroll: (m) => isNum(m.x) && isNum(m.y),
  hit: (m) => isNum(m.x) && isNum(m.y) && (m.element === null || isHitElement(m.element)),
  anchors: (m) => isList(m.results, BRIDGE_ANCHORS_MAX, isAnchorResult),
  navigate: (m) => isId(m.href, BRIDGE_URL_MAX) && isStr(m.hash, BRIDGE_URL_MAX) && (m.hash === '' || m.hash.startsWith('#')),
  'open-external': (m) => isId(m.url, BRIDGE_URL_MAX) && /^https?:\/\//i.test(m.url),
  wheel: (m) => isNum(m.deltaX) && isNum(m.deltaY) && isNum(m.x) && isNum(m.y) && isBool(m.ctrl),
  key: (m) => isKey(m.key) && isBool(m.ctrl) && isBool(m.meta) && isBool(m.shift),
  'edit-probe-result': (m) =>
    isNum(m.x) && isNum(m.y) && (m.probe === null || isEditProbe(m.probe)) && (m.target === undefined || (m.probe !== null && isElementTarget(m.target))),
  'inspect-result': (m) => isNum(m.x) && isNum(m.y) && (m.report === null || isInspectReport(m.report)) && withinBytes(m, INSPECT_MESSAGE_MAX_BYTES),
  'storage-batch': (m) => isBool(m.clear) && isStorageChanges(m.changes),
  activity: () => true,
  swipe: (m) => m.direction === 'next' || m.direction === 'previous',
  'drag-files': () => true,
  'open-part': (m) => typeof m.ref === 'string' && DATA_PART_REF_PATTERN.test(m.ref),
};

const parseWith = <T>(table: Record<string, (m: Rec) => boolean>, data: unknown): T | null => {
  if (!isRec(data) || !hasEnvelope(data) || typeof data.type !== 'string') return null;
  if (!Object.hasOwn(table, data.type)) return null;
  const check = table[data.type];
  // Safe: the envelope and every field of this `type` were checked just above.
  return check !== undefined && check(data) ? (data as T) : null;
};

/** Page side: a validated frame message, or null for anything malformed. Check `event.source` before calling. */
export const parseFrameMessage = (data: unknown): FrameToPageMessage | null => parseWith<FrameToPageMessage>(FRAME_TO_PAGE, data);

/** Bridge side: a validated page message, or null. */
export const parsePageMessage = (data: unknown): PageToFrameMessage | null => parseWith<PageToFrameMessage>(PAGE_TO_FRAME, data);
