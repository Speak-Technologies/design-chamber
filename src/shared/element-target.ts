// Find the element a hand style or element edit means, in the SOURCE (documentation/specs/
// phase-4-library-and-canvas-technical.md AD-H1, §J.2 T6). Pure: the service runs it on the bytes
// it is about to change; the page may run it to grey out what can't be edited.
//
// The frame's report only names the element: a path of tags from `<body>` (each the nth child of
// that tag), its id, its raw class attribute and the first 80 characters of its text. The source
// decides: the path is walked over `scanHtml`'s explicit elements, every element on it must have an
// explicit matching end tag (a void element may end the path), and the leaf must carry exactly the
// same id, class and text head. Any difference means a script made or moved the element (or the
// browser rebuilt the markup), so the edit is refused rather than steered onto another element.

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

/** The element's first `class` attribute, decoded ('' when absent or bare); null when it can't be decoded. */
export const classAttributeOf = (tree: ScanTree, element: ScanElement): string | null => {
  const attrs = startTagAttributes(tree.text, element.startTag[0]);
  const attr = attrs?.find((one) => one.name === 'class');
  if (attr === undefined || attr.value === null) return '';
  return decodeAttrValue(tree.text.slice(attr.value[0], attr.value[1]));
};

/**
 * Whether the element's text, as the frame reports it (`normalizeText(textContent)`, first 80
 * characters), is `head`. An undecodable reference ends the source text early; then the part
 * before it must begin the frame's head.
 */
const textHeadMatches = (tree: ScanTree, element: ScanElement, head: string): boolean => {
  const decoded = decodeTextHead(tree.text, element.inner[0], element.inner[1]);
  const text = normalizeText(decoded.text).slice(0, ELEMENT_TEXT_HEAD_MAX);
  return decoded.cut ? head.startsWith(text) : text === head;
};

const sameId = (element: ScanElement, id: string | null): boolean =>
  id === null ? element.id === null : element.id !== null && element.id.decoded !== null && element.id.decoded === id;

/**
 * The one source element `target` names, or null (refuse with `SCRIPT_MADE_MESSAGE`). A `tbody`
 * step the browser inserted (the source table has no `tbody` of its own) is skipped.
 */
export const locateElement = (tree: ScanTree, target: ElementTarget): LocatedElement | null => {
  const { steps } = target;
  if (steps.length === 0 || steps.length > ELEMENT_DEPTH_MAX) return null;
  const body = bodyOf(tree);
  if (body === null) return null;
  let current = body;
  for (let k = 0; k < steps.length; k += 1) {
    const step = steps[k];
    const at = tree.elements[current];
    if (step === undefined || at === undefined || !ELEMENT_TAG_PATTERN.test(step.tag)) return null;
    const children = at.childElements.filter((child) => tree.elements[child]?.tag === step.tag);
    if (step.tag === 'tbody' && step.nth === 0 && at.tag === 'table' && children.length === 0 && k < steps.length - 1) continue;
    const next = children[step.nth];
    const element = next === undefined ? undefined : tree.elements[next];
    if (next === undefined || element === undefined) return null;
    const leaf = k === steps.length - 1;
    if (element.endTag === null && !(leaf && isVoidTag(element.tag))) return null;
    current = next;
  }
  const element = tree.elements[current];
  if (element === undefined || current === body) return null;
  if (!sameId(element, target.id)) return null;
  if (classAttributeOf(tree, element) !== target.className) return null;
  if (!textHeadMatches(tree, element, target.textHead)) return null;
  return { index: current, element };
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
