// Find the element a hand style or element edit means, in the SOURCE (documentation/specs/
// phase-4-library-and-canvas-technical.md AD-H1, §J.2 T6). Pure: the service runs it on the bytes
// it is about to change; the page may run it to grey out what can't be edited.
//
// The frame's report only names the element: a path of tags from `<body>` (each the nth child of
// that tag), its id, its raw class attribute and the first 80 characters of its text. The source
// decides: the path is walked over `scanHtml`'s explicit elements, every element on it must have an
// explicit matching end tag (a void element may end the path), and the leaf must carry exactly the
// same id, class and text head. Each step also carries the frame's counts for its parent (same-tag
// children and all element children), compared with the source's at every level: where a browser
// re-parents markup (a block in `<p>`, a nested `<a>`, foster parenting, `</br>`, `<!-->`, content in
// `<head>`) a count differs. Any difference means a script made or moved the element (or the browser
// rebuilt the markup), so the edit is refused rather than steered onto an identical twin.

import { ELEMENT_DEPTH_MAX, ELEMENT_TEXT_HEAD_MAX } from './limits.ts';
import { decodeAttrValue, decodeTextHead, isVoidTag, normalizeText, startTagAttributes, type ScanElement, type ScanTree } from './source-edit.ts';
import type { ElementTarget } from './types.ts';

/** AD-H1's sentence for an element the source can't vouch for (E2's sentence family). */
export const SCRIPT_MADE_MESSAGE = "This part is made or moved by a script, so it can't be edited here. Ask the agent.";

/** A tag name an element target may carry: what the scan and a browser both lower-case the same way. */
export const ELEMENT_TAG_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;

export type LocatedElement = { index: number; element: ScanElement };

/** Elements a style or element edit never touches, and ancestors that make their content off limits (AD-H2). */
const NEVER_EDITED: ReadonlySet<string> = new Set(['html', 'head', 'body', 'script', 'style', 'template', 'noscript', 'title', 'meta', 'link', 'base']);
const SEALED_ANCESTORS: ReadonlySet<string> = new Set(['head', 'template', 'noscript', 'script', 'style']);

/** The scan's `<body>`: the first one, at the top or straight inside `<html>`, with an explicit end tag; else null. */
export const bodyOf = (tree: ScanTree): number | null => {
  const index = tree.elements.findIndex((element) => element.tag === 'body');
  const body = tree.elements[index];
  if (body === undefined || body.endTag === null) return null;
  const parent = body.parent === -1 ? undefined : tree.elements[body.parent];
  if (parent !== undefined && (parent.tag !== 'html' || parent.parent !== -1)) return null;
  return index;
};

/** A browser reads CRLF and a lone CR as LF before it parses (HTML input stream preprocessing). */
const foldNewlines = (text: string): string => text.replace(/\r\n?/g, '\n');

/** The element's first `class` attribute, decoded and with line breaks as a browser reads them ('' when absent or bare); null when it can't be decoded. */
export const classAttributeOf = (tree: ScanTree, element: ScanElement): string | null => {
  const attrs = startTagAttributes(tree.text, element.startTag[0]);
  const attr = attrs?.find((one) => one.name === 'class');
  if (attr === undefined || attr.value === null) return '';
  const decoded = decodeAttrValue(tree.text.slice(attr.value[0], attr.value[1]));
  return decoded === null ? null : foldNewlines(decoded);
};

/** Raw-text elements whose content `textContent` reads byte for byte; `textarea` and `title` decode references. */
const VERBATIM_TEXT: ReadonlySet<string> = new Set(['script', 'style', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript', 'plaintext']);
const RCDATA_TEXT: ReadonlySet<string> = new Set(['textarea', 'title']);

/** The raw-text and template elements inside `index`, outermost only, in document order. */
const textIslandsOf = (tree: ScanTree, index: number, out: number[] = []): number[] => {
  for (const child of tree.elements[index]?.childElements ?? []) {
    const element = tree.elements[child];
    if (element === undefined) continue;
    if (VERBATIM_TEXT.has(element.tag) || RCDATA_TEXT.has(element.tag) || element.tag === 'template') out.push(child);
    else textIslandsOf(tree, child, out);
  }
  return out;
};

/**
 * The element's text as `textContent` reads it (QA C5a #5): markup skipped and references decoded,
 * but a script, style or other raw-text element's content as written, a textarea's or title's with
 * references decoded and `<` kept, and a template's not at all. `cut` when an undecodable reference
 * ended the text early. A raw-text element picked itself reads its own content the same way.
 */
const sourceTextOf = (tree: ScanTree, element: ScanElement, index: number): { text: string; cut: boolean } => {
  const raw = tree.text;
  // The element is raw text itself (a textarea, xmp, iframe or noembed picked on the page): its content is its text.
  if (VERBATIM_TEXT.has(element.tag)) return { text: raw.slice(element.inner[0], element.inner[1]), cut: false };
  if (RCDATA_TEXT.has(element.tag)) return decodeTextHead(raw, element.inner[0], element.inner[1], false);
  let text = '';
  let at = element.inner[0];
  for (const island of textIslandsOf(tree, index)) {
    const inner = tree.elements[island];
    if (inner === undefined) continue;
    const before = decodeTextHead(raw, at, inner.startTag[0]);
    text += before.text;
    if (before.cut) return { text, cut: true };
    if (VERBATIM_TEXT.has(inner.tag)) text += raw.slice(inner.inner[0], inner.inner[1]);
    else if (RCDATA_TEXT.has(inner.tag)) {
      const content = decodeTextHead(raw, inner.inner[0], inner.inner[1], false);
      text += content.text;
      if (content.cut) return { text, cut: true };
    }
    at = inner.endTag?.[1] ?? inner.inner[1];
  }
  const rest = decodeTextHead(raw, at, element.inner[1]);
  return { text: text + rest.text, cut: rest.cut };
};

/**
 * Whether the element's text, as the frame reports it (`normalizeText(textContent)`, first 80
 * characters), is `head`. An undecodable reference ends the source text early; then the part
 * before it must begin the frame's head.
 */
const textHeadMatches = (tree: ScanTree, element: ScanElement, index: number, head: string): boolean => {
  const decoded = sourceTextOf(tree, element, index);
  const text = normalizeText(decoded.text).slice(0, ELEMENT_TEXT_HEAD_MAX);
  return decoded.cut ? head.startsWith(text) : text === head;
};

const sameId = (element: ScanElement, id: string | null): boolean =>
  id === null ? element.id === null : element.id !== null && element.id.decoded !== null && foldNewlines(element.id.decoded) === id;

/** One child of a parent as the browser counts it: a source element, or a `tbody` the browser adds around a run of rows. */
type Slot = { tag: string; index: number } | { tag: 'tbody'; rows: number[] };

/**
 * The parent's element children as a browser builds them. A table's rows written straight in it
 * (no `tbody` of their own) are wrapped by the browser: each run of consecutive `tr` children
 * becomes one `tbody`. Anything else the browser moves (a `col` without `colgroup`, a script between
 * rows) is not modelled, so its counts differ and the edit is refused.
 */
const slotsOf = (tree: ScanTree, parent: number): Slot[] => {
  const element = tree.elements[parent];
  if (element === undefined) return [];
  const slots: Slot[] = [];
  for (const child of element.childElements) {
    const tag = tree.elements[child]?.tag ?? '';
    const last = slots.at(-1);
    if (element.tag === 'table' && tag === 'tr') {
      if (last !== undefined && 'rows' in last) last.rows.push(child);
      else slots.push({ tag: 'tbody', rows: [child] });
    } else slots.push({ tag, index: child });
  }
  return slots;
};

/**
 * The one source element `target` names, or null (refuse with `SCRIPT_MADE_MESSAGE`). At every step
 * the parent's same-tag and element-child counts must equal the frame's, counted as the browser
 * builds the parent (`slotsOf`: a `tbody` the browser added around a table's rows is a step of the
 * path, with the source rows as its children; it is never the element itself).
 */
export const locateElement = (tree: ScanTree, target: ElementTarget): LocatedElement | null => {
  const { steps } = target;
  if (steps.length === 0 || steps.length > ELEMENT_DEPTH_MAX) return null;
  const body = bodyOf(tree);
  if (body === null) return null;
  let current = body;
  let family = slotsOf(tree, body);
  for (let k = 0; k < steps.length; k += 1) {
    const step = steps[k];
    if (step === undefined || !ELEMENT_TAG_PATTERN.test(step.tag)) return null;
    const same = family.filter((slot) => slot.tag === step.tag);
    if (same.length !== step.of || family.length !== step.children) return null;
    const slot = same[step.nth];
    if (slot === undefined) return null;
    const leaf = k === steps.length - 1;
    if ('rows' in slot) {
      if (leaf) return null;
      family = slot.rows.map((row) => ({ tag: 'tr', index: row }));
      continue;
    }
    const element = tree.elements[slot.index];
    if (element === undefined) return null;
    if (element.endTag === null && !(leaf && isVoidTag(element.tag))) return null;
    current = slot.index;
    family = slotsOf(tree, current);
  }
  const element = tree.elements[current];
  if (element === undefined || current === body) return null;
  if (!sameId(element, target.id)) return null;
  if (classAttributeOf(tree, element) !== target.className) return null;
  if (!textHeadMatches(tree, element, current, target.textHead)) return null;
  return { index: current, element };
};

/**
 * The path a frame would report for the source element at `index` (Phase 4 AD-H4, the Layers panel): one step per
 * element from `<body>`, each with its parent's counts as a browser builds the parent (`slotsOf`: rows written
 * straight in a table get the `tbody` step the browser adds). Steps only, no id, class or text: cheap enough for every
 * row. Only for `highlight`: an edit always uses the target the frame reports for what it selected (AD-H1), never one
 * made from the source, so markup a browser rebuilds is still caught. Null outside `<body>` or past `ELEMENT_DEPTH_MAX`.
 */
export const stepsOfIndex = (tree: ScanTree, index: number): ElementTarget['steps'] | null => {
  const body = bodyOf(tree);
  if (body === null) return null;
  const chain: number[] = [];
  for (let at = index; at !== body; at = tree.elements[at]?.parent ?? -1) {
    if (at === -1 || chain.length >= ELEMENT_DEPTH_MAX) return null;
    chain.unshift(at);
  }
  if (chain.length === 0) return null;
  const steps: ElementTarget['steps'] = [];
  let parent = body;
  for (const child of chain) {
    const family = slotsOf(tree, parent);
    const slot = family.find((one) => ('rows' in one ? one.rows.includes(child) : one.index === child));
    if (slot === undefined) return null;
    const same = family.filter((one) => one.tag === slot.tag);
    steps.push({ tag: slot.tag, nth: same.indexOf(slot), of: same.length, children: family.length });
    if ('rows' in slot) steps.push({ tag: 'tr', nth: slot.rows.indexOf(child), of: slot.rows.length, children: slot.rows.length });
    parent = child;
  }
  return steps.length > ELEMENT_DEPTH_MAX ? null : steps;
};

/**
 * Whether a style or element edit may touch this element (AD-H2): not `html`, `head`, `body`, a
 * script, style, template, noscript, title, meta, link or base; nothing inside `head`, a template,
 * a noscript or a raw-text element; nothing inside `svg` or `math` (the `svg` itself may be styled).
 */
export const isEditableElement = (tree: ScanTree, index: number): boolean => {
  const element = tree.elements[index];
  if (element === undefined || NEVER_EDITED.has(element.tag)) return false;
  for (let parent = element.parent; parent !== -1; ) {
    const ancestor = tree.elements[parent];
    if (ancestor === undefined) return false;
    if (SEALED_ANCESTORS.has(ancestor.tag)) return false;
    if (ancestor.foreign) return false;
    parent = ancestor.parent;
  }
  return true;
};

/**
 * `isEditableElement` for every element of the scan at once, in one pass: a parent always comes before its children
 * in the scan, so each element's answer is its parent's carried one step down. A chain of nested elements costs its
 * length, not its length squared (the Layers panel lists 40,000 nested `<g>` in milliseconds).
 */
export const editableElements = (tree: ScanTree): boolean[] => {
  const editable: boolean[] = [];
  // open[i]: neither i nor any of its ancestors keeps an edit out of i's children (sealed or foreign).
  const open: boolean[] = [];
  tree.elements.forEach((element, index) => {
    // A parent after its child never comes out of `scanHtml`; such a tree gets the safe answer, nothing editable.
    const parentOpen = element.parent === -1 || (element.parent < index && (open[element.parent] ?? false));
    editable.push(parentOpen && !NEVER_EDITED.has(element.tag));
    open.push(parentOpen && !SEALED_ANCESTORS.has(element.tag) && !element.foreign);
  });
  return editable;
};

/**
 * A selector for today's `highlight` message (AD-H4: the Layers panel selects a row): `body >`
 * then each step as `tag:nth-of-type(n)`. Null when a tag is outside `ELEMENT_TAG_PATTERN`.
 */
export const targetSelector = (target: ElementTarget): string | null => {
  if (target.steps.length === 0 || target.steps.length > ELEMENT_DEPTH_MAX) return null;
  const parts = ['body'];
  for (const step of target.steps) {
    if (!ELEMENT_TAG_PATTERN.test(step.tag) || !Number.isSafeInteger(step.nth) || step.nth < 0) return null;
    parts.push(`${step.tag}:nth-of-type(${step.nth + 1})`);
  }
  return parts.join(' > ');
};

/** How the agent's list names an element: its tag and a few words of its text, else its id, else the tag alone. */
export const elementLabelOf = (target: ElementTarget): string => {
  const tag = target.steps.at(-1)?.tag ?? 'element';
  const words = target.textHead.slice(0, 40).trim();
  if (words !== '') return `${tag} "${words}"`;
  if (target.id !== null) return `${tag}#${target.id}`;
  return tag;
};
