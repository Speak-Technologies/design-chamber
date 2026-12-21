// What the bridge reports about the selected element for the Properties panel (documentation/specs/
// phase-4-library-and-canvas-technical.md AD-H3, §J.1), and the live style preview (AD-H4).
// Pure over small interfaces, so it runs in the design frame and in unit tests.
//
// The report is advisory: the design's own scripts share the frame and can post anything, so the
// page validates it (`parseFrameMessage`, 64 KiB at most), cleans it (`cleanInspectReport`) and only
// shows it. Nothing in it is ever written; a write is planned by the service from the file. The
// frame keeps its honest answers under the page's size cap by dropping the last rules first.

import { INSPECT_BACKDROP_MAX, isInspectRect, type InspectReport, type InspectRule, type StyleDecl } from '../../shared/bridge-protocol.ts';
import type { Rect } from '../../shared/types.ts';
import {
  INSPECT_COMPUTED_MAX,
  INSPECT_MATCHES_MAX,
  INSPECT_MESSAGE_MAX_BYTES,
  INSPECT_OWN_STYLE_MAX,
  INSPECT_RULE_TEXT_MAX,
  INSPECT_RULES_MAX,
  INSPECT_SELECTOR_MAX,
  INSPECT_VALUE_MAX,
  BRIDGE_URL_MAX,
} from '../../shared/limits.ts';
import { checkValue, isSafeProperty } from '../../shared/css-safe.ts';
import { INSPECT_PROPS } from '../../shared/style-edit.ts';
import { elementTargetOf, type ProbeElement } from './edit-probe.ts';

/** One style rule of the frame's sheets, flattened out of `@media`, `@supports` and `@layer` blocks. */
export type SheetRule = { selectorText: string; cssText: string; src: string | null };

/** What the report needs from a browser; `bridge.ts` passes the real one, tests a fake. */
export type InspectEnv<E extends ProbeElement> = {
  /** The computed value of one property ('' when none). */
  computed(element: E, prop: string): string;
  /** The parent's computed `display` ('' at the top). */
  parentDisplay(element: E): string;
  /** Every style rule in the frame, in sheet order; at most `INSPECT_RULES_SCAN_MAX` are read. */
  rules(): Iterable<SheetRule>;
  /** `element.matches(selector)`, false when the selector throws. */
  matches(element: E, selector: string): boolean;
  /** How many elements the selector matches (0 when it throws). */
  count(selector: string): number;
  /** A picture or video element's source kind and natural size, else null. */
  media(element: E): InspectReport['media'];
  /** The parent element (null at the top). */
  parent(element: E): E | null;
  /** The element's box in document px, as `hit` reports it. */
  rect(element: E): Rect;
};

/**
 * A computed colour's alpha, 0 to 1: `transparent`, hex, `rgb()`/`rgba()` and any colour function with a
 * fourth or `/ alpha` argument (a percentage is divided by 100). Null when it can't be read (the chain
 * then goes on, as for a colour that is not opaque).
 */
export const alphaOf = (colour: string): number | null => {
  const text = colour.trim().toLowerCase();
  if (text === 'transparent') return 0;
  const hex = /^#([0-9a-f]{3,8})$/.exec(text)?.[1];
  if (hex !== undefined) {
    if (hex.length === 3 || hex.length === 6) return 1;
    if (hex.length === 4) return parseInt(`${hex.charAt(3)}${hex.charAt(3)}`, 16) / 255;
    if (hex.length === 8) return parseInt(hex.slice(6), 16) / 255;
    return null;
  }
  if (/^[a-z]+$/.test(text)) return text === 'currentcolor' ? null : 1;
  const call = /^([a-z-]+)\(([^()]*)\)$/.exec(text);
  if (call === null) return null;
  const args = (call[2] ?? '').trim().split(/[\s,/]+/).filter((part) => part !== '');
  if (call[1] === 'color') args.shift();
  if (args.length === 3) return 1;
  const alpha = args[3];
  if (args.length !== 4 || alpha === undefined) return null;
  if (alpha === 'none') return 0;
  const value = alpha.endsWith('%') ? Number(alpha.slice(0, -1)) / 100 : Number(alpha);
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null;
};

/**
 * The colours behind the element's text (WP-C5a): its own computed `background-color` first, then each
 * ancestor's that is not fully transparent (those change nothing, and a deep stack of wrappers would use up
 * the list), ending at the first opaque one. At most `INSPECT_BACKDROP_MAX`; a value that can't be read ends it.
 */
const backdropOf = <E extends ProbeElement>(element: E, env: InspectEnv<E>): string[] => {
  const out: string[] = [];
  for (let at: E | null = element; at !== null && out.length < INSPECT_BACKDROP_MAX; at = env.parent(at)) {
    const colour = env.computed(at, 'background-color').trim();
    if (colour === '' || colour.length > INSPECT_VALUE_MAX) break;
    const alpha = alphaOf(colour);
    if (at !== element && alpha === 0) continue;
    out.push(colour);
    if (alpha !== null && alpha >= 1) break;
  }
  return out;
};

/**
 * Something other than plain colours is behind the element's text (WP-C5a): a `background-image` (a gradient, a
 * picture, an image-set), a `mix-blend-mode` or a background clipped to its text, on the element or any ancestor up to
 * and including the first opaque one (or up to the page when none is opaque).
 */
const backdropImageOf = <E extends ProbeElement>(element: E, env: InspectEnv<E>): boolean => {
  for (let at: E | null = element; at !== null; at = env.parent(at)) {
    const image = env.computed(at, 'background-image').trim().toLowerCase();
    if (image !== '' && image !== 'none') return true;
    const blend = env.computed(at, 'mix-blend-mode').trim().toLowerCase();
    if (blend !== '' && blend !== 'normal') return true;
    if (/\btext\b/i.test(env.computed(at, 'background-clip')) || /\btext\b/i.test(env.computed(at, '-webkit-background-clip'))) return true;
    const alpha = alphaOf(env.computed(at, 'background-color'));
    if (alpha !== null && alpha >= 1) return false;
  }
  return false;
};

/** Rules read from the frame's sheets for one report, matched or not (bounds the work on huge sheets). */
export const INSPECT_RULES_SCAN_MAX = 5_000;

const clipped = (text: string, max: number): string => (text.length > max ? text.slice(0, max) : text);

/** The whole message's UTF-8 size, as the page measures it. */
const messageBytes = (body: unknown): number => new TextEncoder().encode(JSON.stringify(body)).length;

/** The envelope's worst case, so a report that fits here fits the page's check too. */
const ENVELOPE_ALLOWANCE = 512;

/**
 * The report for `element`, or null when it can't be named (see `elementTargetOf`). Computed values
 * for `INSPECT_PROPS`, matched rules (`matches` capped at 999) up to `INSPECT_RULES_MAX`, and every
 * string within its cap; the last rules are dropped until the message fits `INSPECT_MESSAGE_MAX_BYTES`.
 */
export const inspectReportOf = <E extends ProbeElement>(element: E, env: InspectEnv<E>, ownStyle: string): InspectReport | null => {
  const target = elementTargetOf(element);
  if (target === null) return null;
  const computed: [string, string][] = INSPECT_PROPS.slice(0, INSPECT_COMPUTED_MAX).map((prop) => [prop, clipped(env.computed(element, prop), INSPECT_VALUE_MAX)]);
  const rules: InspectRule[] = [];
  let read = 0;
  for (const rule of env.rules()) {
    read += 1;
    if (read > INSPECT_RULES_SCAN_MAX || rules.length >= INSPECT_RULES_MAX) break;
    if (rule.selectorText === '' || rule.selectorText.length > INSPECT_SELECTOR_MAX || !env.matches(element, rule.selectorText)) continue;
    const src = rule.src !== null && rule.src !== '' && rule.src.length <= BRIDGE_URL_MAX ? rule.src : null;
    rules.push({ selectorText: rule.selectorText, declarations: clipped(rule.cssText, INSPECT_RULE_TEXT_MAX), src, matches: Math.min(INSPECT_MATCHES_MAX, env.count(rule.selectorText)) });
  }
  const report: InspectReport = {
    target,
    computed,
    rules,
    ownStyle: clipped(ownStyle, INSPECT_OWN_STYLE_MAX),
    layout: { parentDisplay: clipped(env.parentDisplay(element), 40), position: clipped(env.computed(element, 'position'), 40) },
    media: env.media(element),
    backdrop: backdropOf(element, env),
    backdropImage: backdropImageOf(element, env),
  };
  const box = env.rect(element);
  if (isInspectRect(box)) report.rect = { x: box.x, y: box.y, w: box.w, h: box.h };
  while (report.rules.length > 0 && messageBytes(report) + ENVELOPE_ALLOWANCE > INSPECT_MESSAGE_MAX_BYTES) report.rules.pop();
  return messageBytes(report) + ENVELOPE_ALLOWANCE > INSPECT_MESSAGE_MAX_BYTES ? null : report;
};

/** The element a preview writes to (a DOM element satisfies it): its `style` attribute and inline style. */
export interface PreviewElement {
  getAttribute(name: 'style'): string | null;
  setAttribute(name: 'style', value: string): void;
  removeAttribute(name: 'style'): void;
  readonly style: { setProperty(prop: string, value: string): void };
}

/**
 * The live preview on the selected element's inline style (AD-H4): `show` puts back what the last
 * preview changed, then sets these values; `clear` puts back the element's whole `style` attribute
 * text as it was before the first one (or removes the attribute it did not have), so Esc or a new
 * selection leaves the element exactly as the design made it. Restoring per property would not: a
 * shorthand (`margin`, `background`, `font`, `border`) replaces the design's own longhands, and
 * putting back the shorthand's old value ('') would drop them (QA C5a #2). It never writes a file
 * and never parses CSS text: each value goes through `setProperty`, which takes one value or nothing.
 * The page checks every value before it sends (`previewDeclsOf`); the frame checks again, so a preview
 * with a value the service would refuse (a remote address, `expression`) shows nothing at all.
 * `url()` is checked as from `screens/`: the frame does not know its file, and a screen is the deeper one.
 */
export const createStylePreview = (): {
  select(element: PreviewElement | null): void;
  show(decls: readonly StyleDecl[]): boolean;
  clear(): void;
  readonly active: boolean;
} => {
  let element: PreviewElement | null = null;
  /** The `style` attribute before the first preview (null: it had none); undefined while nothing is previewed. */
  let saved: string | null | undefined;
  const clear = (): void => {
    if (element !== null && saved !== undefined) {
      if (saved === null) {
        // Chrome writes a changed inline style into the attribute lazily: reading it first makes that
        // write happen now, so the removal below is the last word and no `style=""` is left behind.
        element.getAttribute('style');
        element.removeAttribute('style');
      } else element.setAttribute('style', saved);
    }
    saved = undefined;
  };
  return {
    select(next) {
      clear();
      element = next;
    },
    show(decls) {
      clear();
      if (element === null) return false;
      if (!decls.every((decl) => isSafeProperty(decl.prop) && checkValue(decl.value, 'screens').ok)) return false;
      saved = element.getAttribute('style');
      for (const decl of decls) element.style.setProperty(decl.prop, decl.value);
      return true;
    },
    clear,
    get active() {
      return saved !== undefined;
    },
  };
};
