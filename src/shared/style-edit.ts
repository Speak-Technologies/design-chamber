// Hand styling on an element's own `style` attribute (documentation/specs/
// phase-4-library-and-canvas-technical.md AD-H2, AD-H3, §J). Pure: the service plans the write
// from the file's bytes; the page uses the same rules to check a preview before it sends it and
// to clean what the frame reports before it shows it.
//
// `planStyleAttr` changes only the element's `style` attribute: it reads the existing value
// (decoded, split tolerantly), removes and sets the asked properties (a set property goes last, so
// it wins over an earlier shorthand exactly as the live preview did), writes `prop: value` joined
// by `; ` into a double-quoted attribute with `&`, `"`, `<` and `>` escaped, and splices only the
// attribute's range (or inserts ` style="…"` after the last attribute). `verifyStyleSplice` then
// re-scans the result: the same elements in the same tree, the same start tag but for `style`, and
// a `style` value that reads back as exactly the plan. Anything else and nothing is written.

import type { InspectReport, InspectRule, StyleDecl } from './bridge-protocol.ts';
import { checkValue, isSafeProperty, propertyKey, readStyleAttribute, serializeDeclarations, type CssDeclaration } from './css-safe.ts';
import { stripDisplayControls } from './display-text.ts';
import { CSS_EDIT_TEXT_MAX, PREVIEW_STYLE_DECLS_MAX } from './limits.ts';
import { isColour } from './token-edit.ts';
import { decodeAttrValue, scanHtml, startTagAttributes, type Range, type ScanTree, type StartTagAttr } from './source-edit.ts';

/**
 * The computed properties the frame reports for the Properties panel (AD-H3; ≤ `INSPECT_COMPUTED_MAX`).
 * The page keeps only these names from a report.
 */
export const INSPECT_PROPS: readonly string[] = [
  'display', 'position', 'top', 'right', 'bottom', 'left', 'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-align', 'text-transform', 'text-decoration-line', 'color',
  'background-color', 'background-image',
  'border-top-width', 'border-top-style', 'border-top-color', 'border-radius',
  'box-shadow', 'opacity', 'filter', 'rotate', 'scale',
  'flex-direction', 'flex-wrap', 'justify-content', 'align-items', 'gap', 'grid-template-columns',
  'object-fit', 'object-position',
];

// ---- sentences (the service's refusals; the fake service and the panel use the same words) ----

export const SYSTEM_FILE_MESSAGE = 'Comes from the design system. Change it in Tweaks or the system.';
export const SHARED_RULE_MESSAGE = "A shared style rule can't be changed here yet. Change this element only, or ask the agent.";
export const NOT_STYLABLE_MESSAGE = "This part can't be styled here. Ask the agent.";
export const STYLE_UNREADABLE_MESSAGE = "This element's own style can't be read safely, so it can't be changed here. Ask the agent.";
export const STYLE_TOO_LONG_MESSAGE = "This element's style is too long to change here. Ask the agent.";
export const STYLE_NO_CHANGE_MESSAGE = 'That is already the value. Nothing was saved.';
export const STYLE_NOT_EXACT_MESSAGE = "Design Chamber couldn't write this style exactly. Nothing was saved.";
export const VALUE_TOO_LONG_MESSAGE = 'That value is too long to save here.';

/** A value's refusal as the sentence the panel shows next to the field. */
export const valueRefusalMessage = (prop: string, problem: string): string => `The value for ${prop} ${problem}. Nothing was saved.`;

/**
 * A stylesheet under the design's `system/` copy (AD-H2: read only): the path's first folder once
 * `.` and `..` are resolved, case folded and with backslashes read as `/`, so `System\\base.css` and
 * `css/../system/base.css` count. A path that climbs out of the design counts too: it is never writable.
 */
export const isSystemStylesheet = (file: string): boolean => {
  const segments: string[] = [];
  for (const segment of file.replace(/\\/g, '/').split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (segments.pop() === undefined) return true;
      continue;
    }
    segments.push(segment);
  }
  return (segments[0] ?? '').toLowerCase() === 'system';
};

/**
 * What a style edit changes: properties to set (each value checked) and properties to remove. `replace`
 * (the Code panel, op `css`): `set` becomes the whole list, in its order, and nothing else is kept.
 */
export type StyleChange = { set: readonly CssDeclaration[]; remove: readonly string[]; replace?: boolean };

export type StylePlanRefusal =
  /** The existing `style` attribute can't be read with certainty (a comment, an escape, an undecodable entity). */
  | 'unreadable'
  /** The result would be too long to write or to undo. */
  | 'too-long'
  /** The values asked are already there. */
  | 'no-change'
  /** The re-scan did not read back as the plan. */
  | 'not-exact';

export type StylePlan = {
  /** The whole new file text. */
  text: string;
  /** The one splice: raw range replaced and its replacement (the undo's material). */
  splice: { from: number; to: number; replacement: string };
  /** The declarations the attribute holds after the edit. */
  after: CssDeclaration[];
  /** Each changed property's value before the edit ('' when it had none), in the order asked. */
  before: { prop: string; value: string }[];
};

/** How the ledger shows a property that had no value, or has none after the edit. */
export const STYLE_UNSET_WORDS = 'not set';

/**
 * The ledger's three strings for a planned edit (the service and the fake service share them):
 * the changed properties, their values before and after, each list joined with `; ` and a missing
 * value shown as `not set`, so the agent reads "from not set to 18px", never an empty quote.
 */
export const styleLedgerWords = (plan: Pick<StylePlan, 'before'>, set: readonly CssDeclaration[]): { property: string; before: string; after: string } => {
  const shown = (value: string): string => (value === '' ? STYLE_UNSET_WORDS : value);
  const props = plan.before.map((entry) => entry.prop);
  return {
    property: props.join(', '),
    before: plan.before.map((entry) => shown(entry.value)).join('; '),
    after: props.map((prop) => shown(set.find((decl) => propertyKey(decl.prop) === propertyKey(prop))?.value ?? '')).join('; '),
  };
};

/** Escape a value for a double-quoted attribute (T2): `&`, `"`, `<` and `>`. */
export const escapeAttribute = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const isWs = (char: string): boolean => char === ' ' || char === '\t' || char === '\n' || char === '\r' || char === '\f';

/** The first `style` attribute of the element's start tag (the one a browser uses), or null. */
const styleAttributeOf = (text: string, startTag: Range): { attrs: StartTagAttr[]; style: StartTagAttr | null } | null => {
  const attrs = startTagAttributes(text, startTag[0]);
  if (attrs === null) return null;
  return { attrs, style: attrs.find((attr) => attr.name === 'style') ?? null };
};

/** The decoded value of an attribute ('' for a bare one), or null when it can't be decoded. */
const decodedValueOf = (text: string, attr: StartTagAttr): string | null =>
  attr.value === null ? '' : decodeAttrValue(text.slice(attr.value[0], attr.value[1]));

/**
 * Plan a change to the own style of the element at `index` in `tree`. Values must already have passed
 * `checkValue` (the caller names the problem to the person); they are checked again here, and an
 * unsafe one makes the whole plan `not-exact`.
 */
export const planStyleAttr = (tree: ScanTree, index: number, change: StyleChange, baseDir = ''): StylePlan | StylePlanRefusal => {
  const { text } = tree;
  const element = tree.elements[index];
  if (element === undefined) return 'not-exact';
  for (const decl of change.set) if (!isSafeProperty(decl.prop) || !checkValue(decl.value, baseDir).ok) return 'not-exact';
  for (const prop of change.remove) if (!isSafeProperty(prop)) return 'not-exact';

  const read = styleAttributeOf(text, element.startTag);
  if (read === null) return 'not-exact';
  const { attrs, style } = read;
  // Two `style` attributes: removing the first would let the second apply, so neither is touched.
  if (attrs.filter((attr) => attr.name === 'style').length > 1) return 'unreadable';
  const existingText = style === null ? '' : decodedValueOf(text, style);
  if (existingText === null) return 'unreadable';
  const existing = readStyleAttribute(existingText);
  if (existing === null) return 'unreadable';

  const touched = new Set([...change.set.map((decl) => propertyKey(decl.prop)), ...change.remove.map(propertyKey)]);
  // A replace's `before` is the whole old list (op `css` words its ledger line from the two lists).
  const before = change.replace === true
    ? existing.map((decl) => ({ prop: decl.prop, value: decl.value }))
    : [...change.set.map((decl) => decl.prop), ...change.remove].map((prop) => {
        const last = existing.filter((decl) => decl.key === propertyKey(prop)).at(-1);
        return { prop, value: last?.value ?? '' };
      });
  const after: CssDeclaration[] = [
    ...(change.replace === true ? [] : existing.filter((decl) => !touched.has(decl.key)).map((decl) => ({ prop: decl.prop, value: decl.value }))),
    ...change.set.map((decl) => ({ prop: decl.prop, value: decl.value })),
  ];
  const unchanged = after.length === existing.length && after.every((decl, at) => decl.prop === existing[at]?.prop && decl.value === existing[at]?.value);
  if (unchanged) return 'no-change';

  const serialized = serializeDeclarations(after);
  if (serialized.length > CSS_EDIT_TEXT_MAX) return 'too-long';
  const attribute = after.length === 0 ? '' : `style="${escapeAttribute(serialized)}"`;

  let from: number;
  let to: number;
  let replacement: string;
  if (style !== null) {
    to = style.range[1];
    if (attribute === '') {
      // Removing the attribute takes the white space before it too, never past the tag name.
      from = style.range[0];
      while (from > element.startTag[0] + 1 && isWs(text.charAt(from - 1))) from -= 1;
      replacement = '';
    } else {
      from = style.range[0];
      replacement = attribute;
    }
  } else {
    // After the last attribute (or the tag name): `<img src="a.png" />` keeps its `/>`, and an
    // unquoted value ending in `/` keeps its slash.
    const last = attrs.at(-1);
    from = last === undefined ? element.startTag[0] + 1 + element.tag.length : last.range[1];
    to = from;
    replacement = ` ${attribute}`;
  }
  const next = text.slice(0, from) + replacement + text.slice(to);
  const plan: StylePlan = { text: next, splice: { from, to, replacement }, after, before };
  return verifyStyleSplice(tree, index, plan) ? plan : 'not-exact';
};

/**
 * T2 (re-scan equality): outside the splice every character is the original; the re-scan has the
 * same elements (tag, parent, end tag or not) in the same order; the edited element's start tag has
 * the same attributes in the same order with the same decoded values, but for `style`; and `style`
 * reads back as exactly the planned declarations (or is gone when none are left).
 */
export const verifyStyleSplice = (tree: ScanTree, index: number, plan: StylePlan): boolean => {
  const { from, to, replacement } = plan.splice;
  const original = tree.text;
  const element = tree.elements[index];
  if (element === undefined || from < element.startTag[0] || to > element.startTag[1] || from > to) return false;
  if (plan.text.slice(0, from) !== original.slice(0, from) || plan.text.slice(from + replacement.length) !== original.slice(to)) return false;

  const again = scanHtml(plan.text);
  if (again.elements.length !== tree.elements.length) return false;
  const shift = replacement.length - (to - from);
  for (let i = 0; i < tree.elements.length; i += 1) {
    const a = tree.elements[i];
    const b = again.elements[i];
    if (a === undefined || b === undefined || a.tag !== b.tag || a.parent !== b.parent || (a.endTag === null) !== (b.endTag === null)) return false;
    const expectStart = a.startTag[0] > element.startTag[0] ? a.startTag[0] + shift : a.startTag[0];
    if (b.startTag[0] !== expectStart) return false;
  }
  const edited = again.elements[index];
  if (edited === undefined) return false;
  const beforeAttrs = startTagAttributes(original, element.startTag[0]);
  const afterAttrs = startTagAttributes(plan.text, edited.startTag[0]);
  if (beforeAttrs === null || afterAttrs === null) return false;
  // Every other attribute byte for byte, in the same order.
  const others = (attrs: StartTagAttr[], text: string): string[] => attrs.filter((attr) => attr.name !== 'style').map((attr) => text.slice(attr.range[0], attr.range[1]));
  const was = others(beforeAttrs, original);
  const now = others(afterAttrs, plan.text);
  if (was.length !== now.length || was.some((raw, at) => raw !== now[at])) return false;
  const styles = afterAttrs.filter((attr) => attr.name === 'style');
  if (plan.after.length === 0) return styles.length === 0;
  const first = styles[0];
  if (first === undefined || styles.length !== 1 || first.quote !== '"') return false;
  const readBack = decodedValueOf(plan.text, first);
  return readBack === serializeDeclarations(plan.after);
};

// ---- the page's side: the preview it sends and the report it shows ----

export type PreviewCheck = { ok: true; decls: StyleDecl[] } | { ok: false; prop: string; problem: string };

/**
 * The `preview-style` declarations for these values (AD-H4, J.1): each property safe and each value
 * passing `checkValue`, at most `PREVIEW_STYLE_DECLS_MAX`. The first refusal names its property, so the
 * panel can say which field can't be shown.
 */
export const previewDeclsOf = (decls: readonly CssDeclaration[], baseDir = ''): PreviewCheck => {
  if (decls.length > PREVIEW_STYLE_DECLS_MAX) return { ok: false, prop: decls[PREVIEW_STYLE_DECLS_MAX]?.prop ?? '', problem: 'is one too many to preview' };
  const out: StyleDecl[] = [];
  for (const decl of decls) {
    if (!isSafeProperty(decl.prop)) return { ok: false, prop: decl.prop, problem: "isn't a property Design Chamber can write" };
    const check = checkValue(decl.value, baseDir);
    if (!check.ok) return { ok: false, prop: decl.prop, problem: check.problem };
    out.push({ prop: decl.prop, value: decl.value });
  }
  return { ok: true, decls: out };
};

const INSPECT_PROP_SET: ReadonlySet<string> = new Set(INSPECT_PROPS);

/**
 * A validated report (`parseFrameMessage` already checked its shape and size) made safe to show:
 * every shown string through `stripDisplayControls`, computed values only for `INSPECT_PROPS` (the first of
 * each), rules with a `src` that is a plain design-relative `.css` path or null, backdrop entries that read
 * as a colour (`isColour`), the box as given (`parseFrameMessage` checked its bounds). The panel shows it
 * as text; nothing in it is ever a write (§J.1).
 */
export const cleanInspectReport = (report: InspectReport): InspectReport => {
  const seen = new Set<string>();
  const computed: [string, string][] = [];
  for (const [prop, value] of report.computed) {
    if (!INSPECT_PROP_SET.has(prop) || seen.has(prop)) continue;
    seen.add(prop);
    computed.push([prop, stripDisplayControls(value)]);
  }
  const rules: InspectRule[] = report.rules.map((rule) => ({
    selectorText: stripDisplayControls(rule.selectorText),
    declarations: stripDisplayControls(rule.declarations),
    src: rule.src !== null && /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9._\-/]+\.css$/.test(rule.src) ? rule.src : null,
    matches: rule.matches,
  }));
  return {
    // The target goes back to the service exactly as the frame named it (the service matches it against the
    // source and refuses what differs); the panel strips it like any other string when it shows it.
    target: { steps: report.target.steps.map((step) => ({ tag: step.tag, nth: step.nth, of: step.of, children: step.children })), id: report.target.id, className: report.target.className, textHead: report.target.textHead },
    computed,
    rules,
    ownStyle: stripDisplayControls(report.ownStyle),
    layout: { parentDisplay: stripDisplayControls(report.layout.parentDisplay), position: stripDisplayControls(report.layout.position) },
    media: report.media === null ? null : { ...report.media },
    // A backdrop entry that is not plain colour syntax is dropped whole, never cut or shown (WP-C5a).
    ...(report.backdrop === undefined ? {} : { backdrop: report.backdrop.filter(isColour) }),
    ...(report.rect === undefined ? {} : { rect: { x: report.rect.x, y: report.rect.y, w: report.rect.w, h: report.rect.h } }),
    // Only a real boolean: anything else a frame might post is dropped, never read as "a picture is behind".
    ...(typeof report.backdropImage === 'boolean' ? { backdropImage: report.backdropImage } : {}),
    ...(report.layoutSize === undefined ? {} : { layoutSize: { w: report.layoutSize.w, h: report.layoutSize.h } }),
    ...(typeof report.transformed === 'boolean' ? { transformed: report.transformed } : {}),
  };
};
