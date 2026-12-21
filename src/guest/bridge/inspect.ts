// What the bridge reports about the selected element for the Properties panel (documentation/specs/
// phase-4-library-and-canvas-technical.md AD-H3, §J.1), and the live style preview (AD-H4).
// Pure over small interfaces, so it runs in the design frame and in unit tests.
//
// The report is advisory: the design's own scripts share the frame and can post anything, so the
// page validates it (`parseFrameMessage`, 64 KiB at most), cleans it (`cleanInspectReport`) and only
// shows it. Nothing in it is ever written; a write is planned by the service from the file. The
// frame keeps its honest answers under the page's size cap by dropping the last rules first.

import { INSPECT_BACKDROP_MAX, isInspectRect, isInspectSize, type InspectReport, type InspectRule, type StyleDecl } from '../../shared/bridge-protocol.ts';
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
  /** The computed value of one property of a pseudo-element of it ('' when none). */
  pseudo(element: E, which: PseudoName, prop: string): string;
  /**
   * The elements at each viewport point, top first, counting those with `pointer-events: none` too (a layer a design
   * keeps out of the way of clicks still paints). Null when the browser can't say.
   */
  stacksAt(points: readonly { x: number; y: number }[]): E[][] | null;
  /** The element's box in viewport px (`getBoundingClientRect`). */
  viewBox(element: E): Rect;
  /** The viewport's size in px. */
  viewport(): { w: number; h: number };
  /** A picture of its own: img, video, canvas, picture, object, embed, iframe or an SVG element. */
  isPicture(element: E): boolean;
  /** The untransformed border-box size (`offsetWidth`, `offsetHeight`); null for an element that has none. */
  layoutSize(element: E): { w: number; h: number } | null;
};

export type PseudoName = '::before' | '::after' | '::first-line' | '::first-letter';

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

// ---------------------------------------------------------------- what the colours alone can't say (WP-C5a)
//
// The panel measures the text colour over `backdrop`, the chain of computed `background-color`s from the part out to
// the first opaque one. Every way the real pixels behind or of the text can differ from that chain is one of these, and
// each sets `backdropImage` so the panel says it can't measure rather than print a number (documentation/features/
// hand-styling.md, "What the contrast line measures"):
//   chain   on the part or an ancestor up to and including the first opaque one: a background image, a border image
//           (it can fill the middle), an inset shadow (it paints over the fill);
//   (a)     a `::before`/`::after` there that paints (a colour, picture, shadow or a picture as content; a line 4 px or
//           thinner, such as an underline, is not a layer), or a `::first-line`/`::first-letter` with a fill;
//   (b)     at the centre and the four quarter points of the part's box on screen: an element that is not around the
//           part, stacked under it above its first opaque colour, or over it (not its own content, not our overlay),
//           that paints (a colour, picture, shadow, a pseudo layer, or is a picture itself: img, video, canvas, svg,
//           picture, object, embed, iframe); a part on no point on screen can't be looked at, so it is flagged too;
//   (c)     on the part or any ancestor to the top: opacity below 1, a filter, a backdrop filter, a mask, a blend mode,
//           a background clipped to text; on the part's text: a shadow, a stroke, a fill colour other than its colour,
//           or a colour with nothing left of it (transparent); the part being a picture itself.
// Measured as they are, since the computed value is what the browser paints: `position: fixed` or `sticky` and
// overflow clipping (they move or cut boxes, never colour them; (b) looks at where things really are), system colours,
// `color-scheme` and `light-dark()` (computed to the colour in use), a text colour with some transparency (blended over
// the backdrop), colour animations (as they are at the moment of the report), an outer shadow or a border at the edge.

const lowerOf = (value: string): string => value.trim().toLowerCase();
/** A value that is set: not empty and not the property's "nothing". */
const isSet = (value: string, nothing = 'none'): boolean => {
  const text = lowerOf(value);
  return text !== '' && text !== nothing;
};
/** A colour that shows: some alpha, or one that can't be read (counted as showing, never as nothing). */
const shows = (colour: string): boolean => {
  if (lowerOf(colour) === '') return false;
  const alpha = alphaOf(colour);
  return alpha === null || alpha > 0;
};
const opaque = (colour: string): boolean => {
  const alpha = alphaOf(colour);
  return alpha !== null && alpha >= 1;
};
const PICTURE_CONTENT = /url\(|gradient\(|image-set\(|image\(|element\(|cross-fade\(|paint\(/i;
const THIN_PX = 4;

/** A box's own paint: a fill colour, a picture, a border picture or a shadow. */
const boxPaints = (get: (prop: string) => string): boolean =>
  shows(get('background-color')) || isSet(get('background-image')) || isSet(get('border-image-source')) || isSet(get('box-shadow'));

/** A `::before`/`::after` that exists and paints a layer (a line of 4 px or thinner is a decoration, not a layer). */
const pseudoLayer = <E extends ProbeElement>(element: E, which: '::before' | '::after', env: InspectEnv<E>): boolean => {
  const get = (prop: string): string => env.pseudo(element, which, prop);
  const content = lowerOf(get('content'));
  if (content === '' || content === 'none' || content === 'normal') return false;
  if (PICTURE_CONTENT.test(content)) return true;
  if (!boxPaints(get)) return false;
  const width = /^(-?[\d.]+)px$/.exec(lowerOf(get('width')))?.[1];
  const height = /^(-?[\d.]+)px$/.exec(lowerOf(get('height')))?.[1];
  return !((width !== undefined && Number(width) <= THIN_PX) || (height !== undefined && Number(height) <= THIN_PX));
};

/** The chain's own paint beyond its colours: (chain) and (a), on one element of it. */
const layersOn = <E extends ProbeElement>(at: E, env: InspectEnv<E>): boolean => {
  const get = (prop: string): string => env.computed(at, prop);
  if (isSet(get('background-image')) || isSet(get('border-image-source')) || /\binset\b/i.test(get('box-shadow'))) return true;
  if (pseudoLayer(at, '::before', env) || pseudoLayer(at, '::after', env)) return true;
  for (const which of ['::first-line', '::first-letter'] as const) {
    if (shows(env.pseudo(at, which, 'background-color')) || isSet(env.pseudo(at, which, 'background-image'))) return true;
  }
  return false;
};

/** (c) on one element, the part or any ancestor: it changes how the whole group reaches the screen. */
const effectOn = <E extends ProbeElement>(at: E, env: InspectEnv<E>): boolean => {
  const get = (prop: string): string => env.computed(at, prop);
  const opacity = lowerOf(get('opacity'));
  if (opacity !== '' && !(Number(opacity) >= 1)) return true;
  if (isSet(get('filter')) || isSet(get('backdrop-filter')) || isSet(get('mask-image')) || isSet(get('-webkit-mask-image'))) return true;
  if (isSet(get('mix-blend-mode'), 'normal')) return true;
  return /\btext\b/i.test(get('background-clip')) || /\btext\b/i.test(get('-webkit-background-clip'));
};

/** (c) on the part's own text (these are inherited, so the part's computed values say it). */
const textDrawnOtherwise = <E extends ProbeElement>(element: E, env: InspectEnv<E>): boolean => {
  const get = (prop: string): string => env.computed(element, prop);
  if (isSet(get('text-shadow'))) return true;
  const stroke = /^([\d.]+)px$/.exec(lowerOf(get('-webkit-text-stroke-width')))?.[1];
  if (stroke !== undefined ? Number(stroke) > 0 : isSet(get('-webkit-text-stroke-width'), '0px')) return true;
  const colour = lowerOf(get('color'));
  const fill = lowerOf(get('-webkit-text-fill-color'));
  if (fill !== '' && colour !== '' && fill !== colour) return true;
  return colour !== '' && alphaOf(colour) === 0;
};

/** `inside` is `element` or within it. */
const within = <E extends ProbeElement>(inside: E, element: E, env: InspectEnv<E>): boolean => {
  for (let at: E | null = inside; at !== null; at = env.parent(at)) if (at === element) return true;
  return false;
};

/** (b): the stack at the centre and the quarter points of the part's box on screen. */
const stackedOf = <E extends ProbeElement>(element: E, chain: ReadonlySet<E>, env: InspectEnv<E>): boolean => {
  const box = env.viewBox(element);
  const view = env.viewport();
  const left = Math.max(0, box.x);
  const top = Math.max(0, box.y);
  const right = Math.min(view.w, box.x + box.w);
  const bottom = Math.min(view.h, box.y + box.h);
  // Not on screen: nothing to look at, so it can't be measured.
  if (!(right - left >= 1 && bottom - top >= 1)) return true;
  const at = (fx: number, fy: number) => ({ x: left + (right - left) * fx, y: top + (bottom - top) * fy });
  const stacks = env.stacksAt([at(0.5, 0.5), at(0.25, 0.25), at(0.75, 0.25), at(0.25, 0.75), at(0.75, 0.75)]);
  if (stacks === null) return false;
  const overlay = (one: E): boolean => env.matches(one, '[data-dc-overlay]');
  const paints = (one: E): boolean =>
    env.isPicture(one) || boxPaints((prop) => env.computed(one, prop)) || pseudoLayer(one, '::before', env) || pseudoLayer(one, '::after', env);
  let found = 0;
  for (const stack of stacks) {
    const index = stack.indexOf(element);
    if (index < 0) continue;
    found += 1;
    for (const above of stack.slice(0, index)) if (!overlay(above) && !within(above, element, env) && paints(above)) return true;
    for (const below of stack.slice(index + 1)) {
      if (overlay(below)) continue;
      if (chain.has(below)) {
        if (opaque(env.computed(below, 'background-color'))) break;
        continue;
      }
      if (paints(below)) return true;
    }
  }
  // Under none of the points (clipped, or cut by its shape): it can't be looked at.
  return found === 0;
};

/**
 * The pixels behind or of the element's text are more than the plain colours of `backdropOf` (the audit above): true
 * when any class applies, so the panel says it can't measure.
 */
export const notPlainOf = <E extends ProbeElement>(element: E, env: InspectEnv<E>): boolean => {
  if (env.isPicture(element) || textDrawnOtherwise(element, env)) return true;
  const chain = new Set<E>();
  let behind = true;
  for (let at: E | null = element; at !== null; at = env.parent(at)) {
    chain.add(at);
    if (effectOn(at, env)) return true;
    if (behind) {
      if (layersOn(at, env)) return true;
      if (opaque(env.computed(at, 'background-color'))) behind = false;
    }
  }
  return stackedOf(element, chain, env);
};

/** Turned, scaled, flipped, zoomed or on a path (a translation alone is not): handles on its box would drag the wrong way. */
const NO_TURN = /^(?:none|0(?:\.0+)?(?:deg|rad|turn|grad)?)$/;
const transformOn = (get: (prop: string) => string): boolean => {
  const transform = lowerOf(get('transform'));
  if (transform !== '' && transform !== 'none') {
    const numbers = /^matrix(3d)?\(([^()]*)\)$/.exec(transform);
    if (numbers === null) return true;
    const n = (numbers[2] ?? '').split(',').map((one) => Number(one));
    const linear = numbers[1] === undefined ? [n[0], n[1], n[2], n[3]] : [n[0], n[1], n[2], n[3], n[4], n[5], n[6], n[7], n[8], n[9], n[10], n[11], n[15]];
    const identity = numbers[1] === undefined ? [1, 0, 0, 1] : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1];
    if (!linear.every((value, index) => value !== undefined && Math.abs(value - (identity[index] ?? Number.NaN)) < 1e-6)) return true;
  }
  const rotate = lowerOf(get('rotate'));
  if (rotate !== '' && !NO_TURN.test(rotate)) return true;
  const scale = lowerOf(get('scale'));
  if (scale !== '' && scale !== 'none' && !scale.split(/\s+/).every((part) => Number(part) === 1)) return true;
  const zoom = lowerOf(get('zoom'));
  if (zoom !== '' && zoom !== 'normal' && Number(zoom) !== 1) return true;
  return isSet(get('offset-path'));
};

const transformedOf = <E extends ProbeElement>(element: E, env: InspectEnv<E>): boolean => {
  for (let at: E | null = element; at !== null; at = env.parent(at)) if (transformOn((prop) => env.computed(at, prop))) return true;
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
    backdropImage: notPlainOf(element, env),
    transformed: transformedOf(element, env),
  };
  const box = env.rect(element);
  if (isInspectRect(box)) report.rect = { x: box.x, y: box.y, w: box.w, h: box.h };
  const size = env.layoutSize(element);
  if (size !== null && isInspectSize(size)) report.layoutSize = { w: size.w, h: size.h };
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
