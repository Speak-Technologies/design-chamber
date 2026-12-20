// What the bridge reports about the selected element for the Properties panel (documentation/specs/
// phase-4-library-and-canvas-technical.md AD-H3, §J.1), and the live style preview (AD-H4).
// Pure over small interfaces, so it runs in the design frame and in unit tests.
//
// The report is advisory: the design's own scripts share the frame and can post anything, so the
// page validates it (`parseFrameMessage`, 64 KiB at most), cleans it (`cleanInspectReport`) and only
// shows it. Nothing in it is ever written; a write is planned by the service from the file. The
// frame keeps its honest answers under the page's size cap by dropping the last rules first.

import type { InspectReport, InspectRule, StyleDecl } from '../../shared/bridge-protocol.ts';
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
  };
  while (report.rules.length > 0 && messageBytes(report) + ENVELOPE_ALLOWANCE > INSPECT_MESSAGE_MAX_BYTES) report.rules.pop();
  return messageBytes(report) + ENVELOPE_ALLOWANCE > INSPECT_MESSAGE_MAX_BYTES ? null : report;
};

/** The inline style a preview writes to (a DOM `CSSStyleDeclaration` satisfies it). */
export interface PreviewStyle {
  getPropertyValue(prop: string): string;
  getPropertyPriority(prop: string): string;
  setProperty(prop: string, value: string, priority?: string): void;
  removeProperty(prop: string): string;
}

/**
 * The live preview on the selected element's inline style (AD-H4): `show` puts back what the last
 * preview changed, then sets these values; `clear` puts back what was there before the first one, so
 * Esc (or a new selection) leaves the element exactly as the design made it. It never writes a file
 * and never parses CSS text: each value goes through `setProperty`, which takes one value or nothing.
 * The page checks every value before it sends (`previewDeclsOf`); the frame checks again, so a preview
 * with a value the service would refuse (a remote address, `expression`) shows nothing at all.
 * `url()` is checked as from `screens/`: the frame does not know its file, and a screen is the deeper one.
 */
export const createStylePreview = (): {
  select(style: PreviewStyle | null): void;
  show(decls: readonly StyleDecl[]): boolean;
  clear(): void;
  readonly active: boolean;
} => {
  let style: PreviewStyle | null = null;
  const saved = new Map<string, { value: string; priority: string }>();
  const clear = (): void => {
    if (style !== null) {
      for (const [prop, old] of saved) {
        if (old.value === '') style.removeProperty(prop);
        else style.setProperty(prop, old.value, old.priority);
      }
    }
    saved.clear();
  };
  return {
    select(next) {
      clear();
      style = next;
    },
    show(decls) {
      clear();
      if (style === null) return false;
      if (!decls.every((decl) => isSafeProperty(decl.prop) && checkValue(decl.value, 'screens').ok)) return false;
      for (const decl of decls) {
        if (!saved.has(decl.prop)) saved.set(decl.prop, { value: style.getPropertyValue(decl.prop), priority: style.getPropertyPriority(decl.prop) });
        style.setProperty(decl.prop, decl.value);
      }
      return true;
    },
    clear,
    get active() {
      return saved.size > 0;
    },
  };
};
