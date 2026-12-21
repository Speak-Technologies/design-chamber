// View-model of the Properties panel (Phase 4 WP-C5a-UI; documentation/specs/phase-4-library-and-canvas-technical.md
// AD-H1 to AD-H5, §J): what the panel shows for the frame's report on the selected element, which fields apply, what is
// checked before a value is previewed, what one Apply sends, the element actions, the keyboard steps and the sentences.
// No DOM, so the rules are tested without one.
//
// Trust: the frame's report only fills the fields (it is cleaned and shown as text). The element is found again in the
// SOURCE here, with the same shared `locateElement` the service runs, so a part a script made is refused before anything is
// typed; the service decides again at the write. Every value is checked with the service's own `checkValue` before it is
// previewed or sent, so a preview never loads from the internet and a refused value never leaves the panel.

import type { EditRequest } from '../../shared/api.ts';
import type { InspectReport, StyleDecl } from '../../shared/bridge-protocol.ts';
import { checkValue, isSafeProperty, propertyKey, readStyleAttribute, serializeDeclarations, type CssDeclaration, type ExistingDeclaration } from '../../shared/css-safe.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import { GROUP_ATTRIBUTE, NOT_A_GROUP_MESSAGE } from '../../shared/element-edit.ts';
import { classAttributeOf, isEditableElement, locateElement, SCRIPT_MADE_MESSAGE } from '../../shared/element-target.ts';
import { ELEMENT_TEXT_HEAD_MAX } from '../../shared/limits.ts';
import { decodeAttrValue, decodeTextHead, normalizeText, scanHtml, sourceFileReason, startTagAttributes, type ScanTree } from '../../shared/source-edit.ts';
import { INSPECT_PROPS, isSystemStylesheet, NOT_STYLABLE_MESSAGE, previewDeclsOf, SHARED_RULE_MESSAGE, STYLE_TOO_LONG_MESSAGE, STYLE_UNREADABLE_MESSAGE, SYSTEM_FILE_MESSAGE } from '../../shared/style-edit.ts';
import { isColour } from '../../shared/token-edit.ts';
import type { ElementTarget } from '../../shared/types.ts';
import { reasonSentence, STALE_TEXT } from './edit-text-model.ts';
import { curlyApostrophes } from './format.ts';

// ---------------------------------------------------------------- copy

export const PROPERTIES_COPY = {
  title: 'Properties',
  empty: 'Click a part of the design to see its properties.',
  loading: 'Reading this part…',
  noAnswer: 'The design didn’t answer. Click the part again.',
  changed: 'This part changed. Click it again to see its properties.',
  readFailed: 'Couldn’t read this file.',
  viewing: 'You’re viewing an old version.',
  keyHint: 'Enter to apply · Esc to put back',
  apply: 'Apply',
  putBack: 'Put back',
  askAgent: 'Ask the agent',
  reload: 'Reload and try again',
  tryAgain: 'Try again',
  removeNote: 'Removed from this part when you apply. The preview can’t show that.',
  arrange: 'Arrange',
  rules: 'Styles that apply',
  noRules: 'No style rules apply to this part.',
  ownMark: 'Set on this part',
  agentWorking: 'The agent is working on this design. It may write over your change.',
  flipX: 'Flip horizontally',
  flipY: 'Flip vertically',
} as const;

export const EMPTY_VALUE_TEXT = 'Type a value, or press Esc to put it back.';
export const APPLY_REASON_CHANGE = 'Change a value to apply it.';
export const APPLY_REASON_FIX = 'Fix the value marked above first.';

/** How long the "Style updated" notice and its Undo stay (the dispatch's 30 seconds; the undo record itself lasts 30 minutes). */
export const HAND_STYLE_NOTICE_MS = 30_000;

/** A shared sentence (straight apostrophes in `src/shared`) as the UI shows it. */
const shown = (sentence: string): string => curlyApostrophes(sentence);

// ---------------------------------------------------------------- fields

export type GroupId = 'text' | 'fill' | 'effects' | 'layout' | 'spacing' | 'size' | 'picture';
export const PROPERTY_GROUPS: readonly { id: GroupId; title: string; open: boolean }[] = [
  { id: 'text', title: 'Text', open: true },
  { id: 'fill', title: 'Fill and border', open: true },
  { id: 'spacing', title: 'Spacing', open: true },
  { id: 'layout', title: 'Layout', open: false },
  { id: 'size', title: 'Size and position', open: false },
  { id: 'effects', title: 'Effects', open: false },
  { id: 'picture', title: 'Picture', open: true },
];

/** `length`: a number with a unit (arrows step it); `number`: a bare number; `choice`: a list; `colour`: text with a picker. */
export type FieldKind = 'length' | 'number' | 'colour' | 'choice' | 'text';

export type FieldSpec = {
  /** The computed property the frame reports (one of `INSPECT_PROPS`). */
  read: string;
  /** The property one Apply writes on the element's own style. */
  write: string;
  label: string;
  group: GroupId;
  kind: FieldKind;
  options?: readonly string[];
  min?: number;
  max?: number;
  /** The arrow step for a bare number. */
  step?: number;
  /** Takes the panel's whole width. */
  wide?: boolean;
  /** The unit a bare 0 takes when an arrow steps it (`px` for a length unless set; `''` keeps it unitless). */
  zeroUnit?: string;
  /** Shown only when the element is a flex or grid container, placed, or a picture. */
  when?: 'flex' | 'grid' | 'flex-or-grid' | 'placed' | 'picture';
};

const f = (read: string, label: string, group: GroupId, kind: FieldKind, more: Partial<FieldSpec> = {}): FieldSpec => ({ read, write: read, label, group, kind, ...more });

const BORDER_STYLES = ['none', 'solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset', 'hidden'];

const ALL_FIELDS: readonly FieldSpec[] = [
  f('font-family', 'Font', 'text', 'text', { wide: true }),
  f('font-size', 'Size', 'text', 'length', { min: 0 }),
  f('font-weight', 'Weight', 'text', 'choice', { options: ['100', '200', '300', '400', '500', '600', '700', '800', '900'] }),
  f('line-height', 'Line height', 'text', 'length', { min: 0, zeroUnit: '' }),
  f('letter-spacing', 'Letter spacing', 'text', 'length'),
  f('text-align', 'Align', 'text', 'choice', { options: ['start', 'left', 'center', 'right', 'justify', 'end'] }),
  f('font-style', 'Style', 'text', 'choice', { options: ['normal', 'italic', 'oblique'] }),
  f('text-transform', 'Case', 'text', 'choice', { options: ['none', 'uppercase', 'lowercase', 'capitalize'] }),
  f('text-decoration-line', 'Line', 'text', 'choice', { options: ['none', 'underline', 'line-through', 'overline'] }),
  f('color', 'Colour', 'text', 'colour', { wide: true }),
  f('background-color', 'Fill', 'fill', 'colour', { wide: true }),
  f('background-image', 'Background image', 'fill', 'text', { wide: true }),
  { read: 'border-top-width', write: 'border-width', label: 'Border width', group: 'fill', kind: 'length', min: 0 },
  { read: 'border-top-style', write: 'border-style', label: 'Border style', group: 'fill', kind: 'choice', options: BORDER_STYLES },
  { read: 'border-top-color', write: 'border-color', label: 'Border colour', group: 'fill', kind: 'colour', wide: true },
  f('border-radius', 'Corner radius', 'fill', 'length', { min: 0 }),
  f('padding-top', 'Padding top', 'spacing', 'length', { min: 0 }),
  f('padding-right', 'Padding right', 'spacing', 'length', { min: 0 }),
  f('padding-bottom', 'Padding bottom', 'spacing', 'length', { min: 0 }),
  f('padding-left', 'Padding left', 'spacing', 'length', { min: 0 }),
  f('margin-top', 'Margin top', 'spacing', 'length'),
  f('margin-right', 'Margin right', 'spacing', 'length'),
  f('margin-bottom', 'Margin bottom', 'spacing', 'length'),
  f('margin-left', 'Margin left', 'spacing', 'length'),
  f('display', 'Display', 'layout', 'choice', { options: ['block', 'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'inline-grid', 'contents', 'none'] }),
  f('flex-direction', 'Direction', 'layout', 'choice', { options: ['row', 'row-reverse', 'column', 'column-reverse'], when: 'flex' }),
  f('flex-wrap', 'Wrap', 'layout', 'choice', { options: ['nowrap', 'wrap', 'wrap-reverse'], when: 'flex' }),
  f('justify-content', 'Justify', 'layout', 'choice', { options: ['normal', 'start', 'flex-start', 'center', 'end', 'flex-end', 'space-between', 'space-around', 'space-evenly', 'stretch'], when: 'flex-or-grid' }),
  f('align-items', 'Align items', 'layout', 'choice', { options: ['normal', 'stretch', 'start', 'flex-start', 'center', 'end', 'flex-end', 'baseline'], when: 'flex-or-grid' }),
  f('gap', 'Gap', 'layout', 'length', { min: 0, when: 'flex-or-grid' }),
  f('grid-template-columns', 'Columns', 'layout', 'text', { wide: true, when: 'grid' }),
  f('width', 'Width', 'size', 'length', { min: 0 }),
  f('height', 'Height', 'size', 'length', { min: 0 }),
  f('min-width', 'Min width', 'size', 'length', { min: 0 }),
  f('min-height', 'Min height', 'size', 'length', { min: 0 }),
  f('max-width', 'Max width', 'size', 'length', { min: 0 }),
  f('max-height', 'Max height', 'size', 'length', { min: 0 }),
  f('position', 'Position', 'size', 'choice', { options: ['static', 'relative', 'absolute', 'fixed', 'sticky'] }),
  f('top', 'Top', 'size', 'length', { when: 'placed' }),
  f('right', 'Right', 'size', 'length', { when: 'placed' }),
  f('bottom', 'Bottom', 'size', 'length', { when: 'placed' }),
  f('left', 'Left', 'size', 'length', { when: 'placed' }),
  f('opacity', 'Opacity', 'effects', 'number', { min: 0, max: 1, step: 0.1 }),
  f('rotate', 'Rotation', 'effects', 'length', { zeroUnit: 'deg' }),
  f('scale', 'Scale', 'effects', 'text'),
  f('box-shadow', 'Shadow', 'effects', 'text', { wide: true }),
  f('filter', 'Filter', 'effects', 'text', { wide: true }),
  f('object-fit', 'Fit', 'picture', 'choice', { options: ['fill', 'contain', 'cover', 'none', 'scale-down'], when: 'picture' }),
  f('object-position', 'Focus point', 'picture', 'text', { when: 'picture' }),
];

/** The panel's fields, in the order shown: only properties the frame reports and the service may write. */
export const FIELDS: readonly FieldSpec[] = ALL_FIELDS.filter((spec) => INSPECT_PROPS.includes(spec.read) && isSafeProperty(spec.write));

// ---------------------------------------------------------------- the source

export type SourceInput = { text: string; sha256: string; utf8: boolean; link: boolean };

export type SourceCheck =
  | {
      ok: true;
      /** The file's hash as read: the write's `base`. */
      base: string;
      tree: ScanTree;
      index: number;
      /** The element's own style in the file, as written (decoded). */
      own: ExistingDeclaration[];
      /** Why the own style can't be changed here (the element actions still can be used), or null. */
      styleBlocked: string | null;
      /** The siblings before and after, as targets the source vouches for (`locateElement` finds exactly them), or null. */
      up: ElementTarget | null;
      down: ElementTarget | null;
      /** There is a sibling on that side (even when it can't be named). */
      hasUp: boolean;
      hasDown: boolean;
      /** A `div` Design Chamber grouped (only `data-dc-group`). */
      ungroup: boolean;
    }
  | { ok: false; sentence: string; ask: boolean };

const foldNewlines = (text: string): string => text.replace(/\r\n?/g, '\n');

/**
 * The target that names `index`, built from the source alone and kept only when the shared `locateElement` finds exactly
 * that element with it (so the service, which runs the same function on the same bytes, finds it too). Its path is
 * `parentSteps` plus its own step.
 */
const sourceTargetOf = (tree: ScanTree, index: number, parentSteps: ElementTarget['steps']): ElementTarget | null => {
  const element = tree.elements[index];
  if (element === undefined) return null;
  const parent = tree.elements[element.parent];
  if (parent === undefined || parent.tag === 'table') return null;
  const family = parent.childElements;
  const same = family.filter((child) => tree.elements[child]?.tag === element.tag);
  const id = element.id === null ? null : element.id.decoded === null ? undefined : foldNewlines(element.id.decoded);
  const className = classAttributeOf(tree, element);
  if (id === undefined || className === null) return null;
  const head = decodeTextHead(tree.text, element.inner[0], element.inner[1]);
  if (head.cut) return null;
  const candidate: ElementTarget = {
    steps: [...parentSteps, { tag: element.tag, nth: same.indexOf(index), of: same.length, children: family.length }],
    id,
    className,
    textHead: normalizeText(head.text).slice(0, ELEMENT_TEXT_HEAD_MAX),
  };
  return locateElement(tree, candidate)?.index === index ? candidate : null;
};

/** The element's own `style` declarations in the file, or null when the service could not read them either. */
const ownStyleOf = (tree: ScanTree, index: number): ExistingDeclaration[] | null => {
  const element = tree.elements[index];
  if (element === undefined) return null;
  const attrs = startTagAttributes(tree.text, element.startTag[0]);
  if (attrs === null) return null;
  const styles = attrs.filter((attr) => attr.name === 'style');
  if (styles.length > 1) return null;
  const style = styles[0];
  if (style === undefined) return [];
  if (style.value === null) return [];
  const decoded = decodeAttrValue(tree.text.slice(style.value[0], style.value[1]));
  return decoded === null ? null : readStyleAttribute(decoded);
};

/**
 * Find the reported element in the file the way the service will (AD-H1): the file's own reasons first (a link, too
 * large, not UTF-8), then the element itself (not there: made by a script; never edited: head, scripts, inside an SVG).
 */
export const checkSource = (source: SourceInput, target: ElementTarget): SourceCheck => {
  const fileReason = sourceFileReason({ link: source.link, charLength: source.text.length, utf8: source.utf8 });
  if (fileReason !== null) return { ok: false, sentence: reasonSentence(fileReason), ask: true };
  const tree = scanHtml(source.text);
  const located = locateElement(tree, target);
  if (located === null) return { ok: false, sentence: shown(SCRIPT_MADE_MESSAGE), ask: true };
  if (!isEditableElement(tree, located.index)) return { ok: false, sentence: shown(NOT_STYLABLE_MESSAGE), ask: true };
  const own = ownStyleOf(tree, located.index);
  const parentSteps = target.steps.slice(0, -1);
  const family = tree.elements[located.element.parent]?.childElements ?? [];
  const at = family.indexOf(located.index);
  const before = family[at - 1];
  const after = family[at + 1];
  const attrs = startTagAttributes(tree.text, located.element.startTag[0]);
  return {
    ok: true,
    base: source.sha256,
    tree,
    index: located.index,
    own: own ?? [],
    styleBlocked: own === null ? shown(STYLE_UNREADABLE_MESSAGE) : null,
    up: before === undefined ? null : sourceTargetOf(tree, before, parentSteps),
    down: after === undefined ? null : sourceTargetOf(tree, after, parentSteps),
    hasUp: before !== undefined,
    hasDown: after !== undefined,
    ungroup: located.element.tag === 'div' && attrs !== null && attrs.length === 1 && attrs[0]?.name === GROUP_ATTRIBUTE,
  };
};

// ---------------------------------------------------------------- what the panel shows

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** A tag as a browser would name one; anything else the frame reports is not trusted to name the part. */
const PLAIN_TAG = /^[a-z][a-z0-9-]{0,31}$/;
/** Words from the frame, safe inside double quotes on one line: no controls, no quote marks, no line breaks. */
const quotable = (text: string): string => normalizeText(stripDisplayControls(text).replace(/["\r\n\u2028\u2029]/g, ' ')).trim();

/**
 * The part named in words, as the agent's list names it (`p "Hello"`, `div with id "hero"`): the frame's report is
 * advice, and on the script-made path nothing vouches for it, so a tag that is not a plain tag name reads "element" and
 * the words and the id are quoted with their own quotes and line breaks taken out.
 */
const labelOf = (target: ElementTarget, words: number): string => {
  const raw = target.steps.at(-1)?.tag ?? '';
  const tag = PLAIN_TAG.test(raw) ? raw : 'element';
  const head = clip(quotable(target.textHead), words);
  if (head !== '') return `${tag} "${head}"`;
  const id = target.id === null ? '' : clip(quotable(target.id), words);
  return id !== '' ? `${tag} with id "${id}"` : tag;
};

/** The panel's heading for the element: its tag and a few words, cleaned and at most 60 characters. */
export const titleOf = (target: ElementTarget): string => clip(labelOf(target, 56), 60);

/** The first computed value the frame gave for each property the panel knows, control characters stripped. */
export const computedOf = (report: InspectReport): Map<string, string> => {
  const out = new Map<string, string>();
  for (const [prop, value] of report.computed) if (INSPECT_PROPS.includes(prop) && !out.has(prop)) out.set(prop, stripDisplayControls(value));
  return out;
};

/** Each field's value before the user types: the own style as written in the file, else the computed value. */
export const initialValues = (report: InspectReport, own: readonly ExistingDeclaration[]): Record<string, string> => {
  const computed = computedOf(report);
  const out: Record<string, string> = {};
  for (const spec of FIELDS) {
    const written = own.filter((decl) => decl.key === propertyKey(spec.write)).at(-1) ?? (spec.read === spec.write ? undefined : own.filter((decl) => decl.key === spec.read).at(-1));
    out[spec.write] = showInvisibles(written?.value ?? computed.get(spec.read) ?? '');
  }
  return out;
};

/** What stands in for an invisible character in a field, so the user can see it and delete it. */
export const INVISIBLE_MARK = '⬚';
export const INVISIBLE_TEXT = `This value has invisible characters, shown as ${INVISIBLE_MARK}. Delete them to change it.`;
const INVISIBLE_CHARS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|\p{Cs}/gu;
const showInvisibles = (text: string): string => text.replace(INVISIBLE_CHARS, INVISIBLE_MARK);

/** Whether the browser keeps a declaration (`CSS.supports` in the panel; anything goes where there is no browser). */
export type Supports = (prop: string, value: string) => boolean;
const anyValue: Supports = () => true;

/** Typed values that differ from what the element has: setting one back to its value drops it. */
export type Pending = Record<string, string>;

export const setPending = (pending: Pending, initial: Readonly<Record<string, string>>, write: string, typed: string): Pending => {
  const value = typed.trim();
  const next: Pending = { ...pending };
  if (value === (initial[write] ?? '')) delete next[write];
  else next[write] = value;
  return next;
};

/** Why a typed value can't be used, as the line next to its field, or null. Empty means "remove" where the element sets it. */
export const fieldError = (spec: FieldSpec, value: string, ownHas: boolean, baseDir: string, supports: Supports = anyValue): string | null => {
  if (value === '') return ownHas ? null : EMPTY_VALUE_TEXT;
  if (value.includes(INVISIBLE_MARK)) return INVISIBLE_TEXT;
  const check = checkValue(value, baseDir);
  if (!check.ok) return curlyApostrophes(`This value ${check.problem}.`);
  if (!isSafeProperty(spec.write)) return 'This value can’t be written here.';
  // The service would write it, but the browser would drop it and the part would not change.
  return supports(spec.write, value) ? null : `This value doesn’t work for ${spec.label.toLowerCase()}.`;
};

export type FieldView = {
  spec: FieldSpec;
  value: string;
  initial: string;
  changed: boolean;
  origin: 'own' | 'page';
  error: string | null;
  /** A removal: the field is empty and the element's own style had it. */
  removing: boolean;
  /** A line under the field that is not an error: invisible characters in the value, a colour whose transparency the picker keeps. */
  hint: string | null;
  shown: boolean;
  options: string[];
};

export const TRANSPARENCY_KEPT_TEXT = 'Transparency is kept when you pick a colour.';

const hintOf = (spec: FieldSpec, value: string): string | null => {
  if (value.includes(INVISIBLE_MARK)) return INVISIBLE_TEXT;
  if (spec.kind !== 'colour') return null;
  const rgba = rgbaOf(value);
  return rgba !== null && rgba.a > 0 && rgba.a < 1 ? TRANSPARENCY_KEPT_TEXT : null;
};

const FLEX = new Set(['flex', 'inline-flex']);
const GRID = new Set(['grid', 'inline-grid']);

/** The fields as the panel shows them: values (typed or as they are), what changed, errors, and which apply right now. */
export const fieldViews = (report: InspectReport, initial: Readonly<Record<string, string>>, pending: Pending, ownKeys: ReadonlySet<string>, baseDir: string, supports: Supports = anyValue): FieldView[] => {
  const now = (write: string): string => pending[write] ?? initial[write] ?? '';
  const display = now('display');
  const placed = now('position') !== '' && now('position') !== 'static';
  return FIELDS.map((spec) => {
    const value = now(spec.write);
    const changed = Object.hasOwn(pending, spec.write);
    const ownHas = ownKeys.has(propertyKey(spec.write)) || ownKeys.has(spec.read);
    const applies =
      spec.when === undefined ||
      (spec.when === 'flex' && FLEX.has(display)) ||
      (spec.when === 'grid' && GRID.has(display)) ||
      (spec.when === 'flex-or-grid' && (FLEX.has(display) || GRID.has(display))) ||
      (spec.when === 'placed' && placed) ||
      (spec.when === 'picture' && report.media !== null);
    const options = spec.options ? (spec.options.includes(value) || value === '' ? [...spec.options] : [value, ...spec.options]) : [];
    return {
      spec,
      value,
      initial: initial[spec.write] ?? '',
      changed,
      origin: ownHas ? 'own' : 'page',
      error: changed ? fieldError(spec, value, ownHas, baseDir, supports) : null,
      removing: changed && value === '' && ownHas,
      hint: hintOf(spec, value),
      // A field the user changed stays in view even if another change made it not apply.
      shown: applies || changed,
      options,
    };
  });
};

// ---------------------------------------------------------------- preview and Apply

export type StyleChangeAsk = { set: CssDeclaration[]; remove: string[] };

/**
 * The property a field writes on this part: its own, or the shorthand the part already uses for the same thing. A fill on
 * a part whose own style is `background: #bbf7d0` (only a colour, no `background-color` of its own) is written as that
 * `background`, one declaration in the part's own form; a `background` with a picture in it keeps it, and the fill
 * goes after it as its own `background-color`.
 */
const writeOn = (write: string, own: readonly ExistingDeclaration[]): string => {
  if (write !== 'background-color' || own.some((decl) => decl.key === 'background-color')) return write;
  const shorthand = own.filter((decl) => decl.key === 'background').at(-1);
  return shorthand !== undefined && isColour(shorthand.value.trim()) ? 'background' : write;
};

/** What the typed values ask for: values to set, and (an emptied field the element set itself) properties to remove. */
export const changeOf = (pending: Pending, ownKeys: ReadonlySet<string>, own: readonly ExistingDeclaration[] = []): StyleChangeAsk => {
  const set: CssDeclaration[] = [];
  const remove: string[] = [];
  for (const spec of FIELDS) {
    if (!Object.hasOwn(pending, spec.write)) continue;
    const value = pending[spec.write] ?? '';
    const write = writeOn(spec.write, own);
    if (value !== '') {
      set.push({ prop: write, value });
      continue;
    }
    // Emptied: remove what the part wrote itself, the shorthand the field writes and the longhand it reads (an own
    // `border-top-width` emptied from Border width goes too, as the field said it would; an own colour-only
    // `background` from Fill).
    for (const key of new Set([propertyKey(write), propertyKey(spec.write), spec.read])) if (ownKeys.has(key)) remove.push(key);
  }
  return { set, remove };
};

/**
 * What `preview-style` may carry (AD-H4, J.1): the values that pass the service's checks, each checked again by
 * `previewDeclsOf` (the page's gate before a message leaves). A refused value is left out, never sent; a removal can't
 * be shown by a preview (it only sets properties).
 */
export const previewOf = (change: StyleChangeAsk, baseDir: string, supports: Supports = anyValue): StyleDecl[] => {
  const usable = change.set.filter((decl) => isSafeProperty(decl.prop) && !decl.value.includes(INVISIBLE_MARK) && checkValue(decl.value, baseDir).ok && supports(decl.prop, decl.value));
  const checked = previewDeclsOf(usable, baseDir);
  return checked.ok ? checked.decls : [];
};

/** One Apply: one `style` op on the element's own style, against the file as it was read. */
export const styleRequestOf = (input: { screen: string | null; base: string; target: ElementTarget; change: StyleChangeAsk }): Extract<EditRequest, { op: 'style' }> => ({
  op: 'style',
  screen: input.screen,
  base: input.base,
  target: input.target,
  where: 'own',
  set: input.change.set.map((decl) => ({ prop: decl.prop, value: decl.value })),
  remove: [...input.change.remove],
});

/** Apply's state: off with the reason that says what is missing (a disabled button says why). */
export const applyView = (input: { changed: number; errors: number; busy: boolean; viewing: boolean; blocked: string | null }): { disabled: boolean; reason: string | null } => {
  if (input.viewing) return { disabled: true, reason: PROPERTIES_COPY.viewing };
  if (input.blocked !== null) return { disabled: true, reason: input.blocked };
  if (input.busy) return { disabled: true, reason: null };
  if (input.changed === 0) return { disabled: true, reason: APPLY_REASON_CHANGE };
  if (input.errors > 0) return { disabled: true, reason: APPLY_REASON_FIX };
  return { disabled: false, reason: null };
};

/** Service codes that carry a sentence written for the user (the same list Edit text uses). */
const SERVICE_SENTENCE_CODES: ReadonlySet<string> = new Set(['bad-request', 'bad-path', 'bad-slug', 'not-found', 'conflict', 'stale', 'too-large', 'no-html', 'invalid', 'internal']);
/** Refusals that will not change however often Apply is pressed: the fields go off and Ask the agent is offered. */
const BLOCKING: ReadonlySet<string> = new Set([SCRIPT_MADE_MESSAGE, NOT_STYLABLE_MESSAGE, STYLE_UNREADABLE_MESSAGE, STYLE_TOO_LONG_MESSAGE]);

export type StyleRefusal = { text: string; stale: boolean; blocked: boolean; ask: boolean };

/** A message as a sentence: trimmed, with its full stop. */
const sentence = (text: string): string => {
  const trimmed = text.trim();
  return trimmed === '' ? 'Something went wrong.' : /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
};

/** A refused Apply: stale keeps the values and offers a reload; the AD-H1 family blocks with Ask the agent; the rest say what happened. */
export const styleRefusalOf = (error: { code: string; message: string; status?: number | null }): StyleRefusal => {
  if (error.code === 'stale') return { text: STALE_TEXT, stale: true, blocked: false, ask: false };
  if (BLOCKING.has(error.message)) return { text: shown(error.message), stale: false, blocked: true, ask: true };
  if (SERVICE_SENTENCE_CODES.has(error.code)) {
    const keeps = error.code === 'internal' || error.code === 'conflict';
    const message = sentence(error.message);
    return { text: shown(keeps ? `${message} Your values are still here.` : message), stale: false, blocked: false, ask: error.message === SHARED_RULE_MESSAGE };
  }
  // No answer from the service (a dropped connection, a stopped service): its raw words ("Failed to fetch") mean nothing here.
  return { text: 'Couldn’t save your change. Check that Design Chamber is running and try again. Your values are still here.', stale: false, blocked: false, ask: false };
};

// ---------------------------------------------------------------- keyboard and steppers

export type FieldKeyInput = { key: string; shift: boolean; alt: boolean; ctrl: boolean; meta: boolean };
export type FieldKeyAction = { kind: 'apply' } | { kind: 'revert' } | { kind: 'step'; by: number } | null;

/** Enter applies, Esc puts every value back, the arrows step a length or a number (Shift ×10, Alt ×0.1). */
export const fieldKeyAction = (input: FieldKeyInput, kind: FieldKind): FieldKeyAction => {
  if (input.ctrl || input.meta) return null;
  if (input.key === 'Enter') return { kind: 'apply' };
  if (input.key === 'Escape') return { kind: 'revert' };
  if ((input.key === 'ArrowUp' || input.key === 'ArrowDown') && (kind === 'length' || kind === 'number')) {
    const size = input.shift ? 10 : input.alt ? 0.1 : 1;
    return { kind: 'step', by: input.key === 'ArrowUp' ? size : -size };
  }
  return null;
};

const NUMBER_WITH_UNIT = /^(-?(?:\d+\.?\d*|\.\d+))([a-z%]*)$/i;
const FINE_UNITS = new Set(['em', 'rem', 'ex', 'ch', 'lh', 'rlh']);

const tidy = (value: number): string => String(Math.round(value * 1000) / 1000);

/**
 * The value one arrow press makes, or null for a value that is not one number (`auto`, `calc()`). The unit stays; `em`,
 * `rem` and a bare number step by tenths; a bare zero on a length becomes px; the field's min and max hold.
 */
export const stepValue = (value: string, by: number, spec: FieldSpec): string | null => {
  // A rotation of `none` is a rotation of 0.
  const text = value.trim() === 'none' && spec.zeroUnit === 'deg' ? '0' : value.trim();
  const match = NUMBER_WITH_UNIT.exec(text);
  if (match === null) return null;
  const number = Number(match[1]);
  let unit = (match[2] ?? '').toLowerCase();
  if (!Number.isFinite(number)) return null;
  if (unit === '' && spec.kind === 'length' && number === 0) unit = spec.zeroUnit ?? 'px';
  const base = spec.step ?? (FINE_UNITS.has(unit) || unit === '' ? 0.1 : 1);
  let next = number + by * base;
  if (spec.min !== undefined) next = Math.max(spec.min, next);
  if (spec.max !== undefined) next = Math.min(spec.max, next);
  return `${tidy(next)}${unit}`;
};

const SCALE_PART = /^(-?(?:\d+\.?\d*|\.\d+))(%?)$/;

/** Flip horizontally or vertically (AD-H2: the individual `scale` property), keeping any size. Null when `scale` is not plain numbers. */
export const flipScale = (current: string, axis: 'x' | 'y'): string | null => {
  const text = current.trim();
  const parts = text === '' || text === 'none' ? ['1', '1'] : text.split(/\s+/);
  if (parts.length > 3) return null;
  const numbers: number[] = [];
  for (const part of parts) {
    const match = SCALE_PART.exec(part);
    if (match === null) return null;
    numbers.push(match[2] === '%' ? Number(match[1]) / 100 : Number(match[1]));
  }
  const x = numbers[0] ?? 1;
  const y = numbers.length === 1 ? x : (numbers[1] ?? 1);
  const out = [axis === 'x' ? -x : x, axis === 'y' ? -y : y];
  if (numbers.length === 3) out.push(numbers[2] ?? 1);
  return out.map(tidy).join(' ');
};

export type Rgba = { r: number; g: number; b: number; a: number };

/**
 * A colour in the forms a browser normalises to (`#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()`, comma or space syntax), as
 * numbers the swatch is drawn from; null for anything else. The panel normalises names and `hsl()` first (display only).
 */
export const rgbaOf = (value: string): Rgba | null => {
  const text = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,8})$/.exec(text)?.[1];
  if (hex !== undefined) {
    const full = hex.length === 3 || hex.length === 4 ? [...hex].map((char) => char + char).join('') : hex;
    if (full.length !== 6 && full.length !== 8) return null;
    const at = (i: number): number => Number.parseInt(full.slice(i, i + 2), 16);
    return { r: at(0), g: at(2), b: at(4), a: full.length === 8 ? Math.round((at(6) / 255) * 1000) / 1000 : 1 };
  }
  const inner = /^rgba?\(\s*([^)]*)\)$/.exec(text)?.[1];
  if (inner === undefined) return null;
  const [colour = '', slash] = inner.split('/');
  const parts = colour.split(/\s*,\s*|\s+/).filter((part) => part !== '');
  const alphaText = slash?.trim() ?? (parts.length === 4 ? parts[3] : undefined);
  if (parts.length < 3 || parts.length > (slash === undefined ? 4 : 3)) return null;
  const bytes = parts.slice(0, 3).map((part) => byte(part.replace(/%$/, ''), part.endsWith('%')));
  if (bytes.some((one) => one === null)) return null;
  let a = 1;
  if (alphaText !== undefined) {
    a = alphaText.endsWith('%') ? Number(alphaText.slice(0, -1)) / 100 : Number(alphaText);
    if (!Number.isFinite(a) || a < 0 || a > 1) return null;
  }
  const [r = 0, g = 0, b = 0] = bytes.map((one) => one ?? 0);
  return { r, g, b, a };
};

/** What the colour picker writes: its `#rrggbb`, keeping the old value's part transparency (a fully clear one becomes the colour picked). */
export const pickedColour = (hex: string, previous: Rgba | null): string => {
  const rgb = rgbaOf(hex);
  if (rgb === null || previous === null || previous.a <= 0 || previous.a >= 1) return hex;
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${tidy(previous.a)})`;
};

const byte = (text: string, percent: boolean): number | null => {
  const value = Number(text);
  if (!Number.isFinite(value)) return null;
  const scaled = percent ? (value / 100) * 255 : value;
  return scaled >= 0 && scaled <= 255 ? Math.round(scaled) : null;
};

/** The colour picker's `#rrggbb` for a hex or `rgb()`/`rgba()` value (alpha dropped), or null for anything else (`var()`, a name). */
export const hexOfColour = (value: string): string | null => {
  const text = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,8})$/.exec(text)?.[1];
  if (hex !== undefined) {
    if (hex.length === 3 || hex.length === 4) return `#${[...hex.slice(0, 3)].map((char) => char + char).join('')}`;
    if (hex.length === 6 || hex.length === 8) return `#${hex.slice(0, 6)}`;
    return null;
  }
  const rgb = /^rgba?\(\s*([^)]*)\)$/.exec(text)?.[1];
  if (rgb === undefined) return null;
  const parts = rgb.replace(/\s*\/\s*[^,]*$/, '').split(/\s*,\s*|\s+/).filter((part) => part !== '');
  if (parts.length < 3 || parts.length > 4) return null;
  const bytes = parts.slice(0, 3).map((part) => byte(part.replace(/%$/, ''), part.endsWith('%')));
  if (bytes.some((one) => one === null)) return null;
  return `#${bytes.map((one) => (one ?? 0).toString(16).padStart(2, '0')).join('')}`;
};

// ---------------------------------------------------------------- styles that apply

export type RuleView = { selector: string; where: string; shared: number | null; system: boolean };

/** The rules the frame says apply, as text rows, and the sentences for shared and design-system rules (read only here). */
export const rulesOf = (report: InspectReport, canvas: boolean): { rows: RuleView[]; notes: string[] } => {
  const rows = report.rules.map((rule) => {
    const src = rule.src !== null && /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9._\-/]+\.css$/.test(rule.src) ? rule.src : null;
    const where = rule.src === null ? (canvas ? 'This screen' : 'This page') : src === null ? 'Another stylesheet' : clip(src, 60);
    return { selector: clip(normalizeText(stripDisplayControls(rule.selectorText)), 120), where, shared: rule.matches > 1 ? rule.matches : null, system: src !== null && isSystemStylesheet(src) };
  });
  const notes: string[] = [];
  if (rows.some((row) => row.system)) notes.push(shown(SYSTEM_FILE_MESSAGE));
  if (rows.some((row) => row.shared !== null)) notes.push(shown(SHARED_RULE_MESSAGE));
  return { rows, notes };
};

// ---------------------------------------------------------------- element actions (op `element`)

export type ElementActionId = 'up' | 'down' | 'group' | 'ungroup' | 'delete';
export type ElementActionView = { id: ElementActionId; label: string; available: boolean; reason: string | null };

const NO_BEFORE = 'This is already the first part here.';
const NO_AFTER = 'This is already the last part here.';
const NEIGHBOUR_UNKNOWN = 'The part next to this one can’t be found in the file. Ask the agent.';

/** What Arrange offers for the element: each action, and when it can't be used, the sentence that says why. */
export const elementActionsOf = (check: Extract<SourceCheck, { ok: true }>, viewing: boolean): ElementActionView[] => {
  const view = (id: ElementActionId, label: string, reason: string | null): ElementActionView => {
    const why = viewing ? PROPERTIES_COPY.viewing : reason;
    return { id, label, available: why === null, reason: why };
  };
  return [
    view('up', 'Move up', check.up !== null ? null : check.hasUp ? NEIGHBOUR_UNKNOWN : NO_BEFORE),
    view('down', 'Move down', check.down !== null ? null : check.hasDown ? NEIGHBOUR_UNKNOWN : NO_AFTER),
    view('group', 'Group', null),
    view('ungroup', 'Ungroup', check.ungroup ? null : shown(NOT_A_GROUP_MESSAGE)),
    view('delete', 'Delete', null),
  ];
};

/** The one `element` op an action sends, or null when it can't be sent (no sibling on that side). */
export const elementRequestOf = (id: ElementActionId, check: Extract<SourceCheck, { ok: true }>, screen: string | null, target: ElementTarget): Extract<EditRequest, { op: 'element' }> | null => {
  const base = { op: 'element' as const, screen, base: check.base, targets: [target] };
  if (id === 'up') return check.up === null ? null : { ...base, action: 'before', neighbour: check.up };
  if (id === 'down') return check.down === null ? null : { ...base, action: 'after', neighbour: check.down };
  if (id === 'ungroup' && !check.ungroup) return null;
  return { ...base, action: id };
};

// ---------------------------------------------------------------- Ask the agent

/** The ask bar's words for an element Design Chamber can't style: the element by its label, and what the user typed. Never markup. */
export const askPromptOf = (target: ElementTarget, change: StyleChangeAsk | null): string => {
  const label = labelOf(target, 60);
  const parts: string[] = [];
  if (change !== null && change.set.length > 0) parts.push(serializeDeclarations(change.set));
  if (change !== null && change.remove.length > 0) parts.push(`no ${change.remove.join(', ')}`);
  const lead = `The ${label} can’t be styled by hand here.`;
  return parts.length === 0 ? `${lead} Can you change how it looks? ` : `${lead} Can you set ${parts.join('; ')} on it?`;
};
