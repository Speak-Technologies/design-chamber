// Destinations on the canvas (documentation/specs/phase-4-library-and-canvas-technical.md AD-H7; WP-C6). Pure: the
// service's op `goto` plans with `planGoto`, the harness fake runs the same, and the page lists a screen's links for
// Show links and Play from here with `destinationsOf`.
//
// A destination is the `data-dc-goto="<screen id>"` attribute the wall already plays (src/guest/bridge/links.ts
// `classifyGoto`: the bridge takes the nearest element with an href or a data-dc-goto, and on one element the
// data-dc-goto wins over its href). Link to... sets it on the chosen element's start tag; Remove link takes it off.
// Nothing else in the tag moves (`planMediaTag`'s rebuild and re-scan, media-edit.ts). An `<a href="other.html">`
// the agent wrote is listed as a destination too, but only the agent changes it.

import { isEditableElement } from './element-target.ts';
import { SCREEN_ID_PATTERN } from './limits.ts';
import { planMediaTag, type MediaTagPlan } from './media-edit.ts';
import { selectorsOf } from './find-text.ts';
import { decodeAttrValue, startTagAttributes, type ScanTree } from './source-edit.ts';

/** The attribute a destination is written as. */
export const GOTO_ATTRIBUTE = 'data-dc-goto';

export const GOTO_CANVAS_ONLY_MESSAGE = 'Links to screens work on a canvas.';
export const GOTO_TARGET_GONE_MESSAGE = "That screen isn't on this canvas any more. Pick another one.";
export const GOTO_NOT_LINKABLE_MESSAGE = "This part can't take a link. Pick another part.";
export const GOTO_SAME_MESSAGE = 'This part already links there. Nothing was saved.';
export const GOTO_NONE_MESSAGE = 'This part has no link to remove. Nothing was saved.';
export const GOTO_AGENT_LINK_MESSAGE = 'This link is written in the page itself, so it can only be changed by the agent. Ask the agent.';

const VIRTUAL_ORIGIN = 'https://design.invalid';

export type GotoRefusal = 'unreadable' | 'not-exact' | 'too-long' | 'same' | 'none' | 'agent-link';

/** One link on a screen, for Show links: the element, how it links, and the screen it goes to (null: not a screen of this canvas). */
export type Destination = { element: number; selector: string | null; kind: 'goto' | 'href'; to: string | null };

const attributeValue = (tree: ScanTree, index: number, name: string): string | null | undefined => {
  const element = tree.elements[index];
  if (element === undefined) return undefined;
  const attrs = startTagAttributes(tree.text, element.startTag[0]);
  const attr = attrs?.find((one) => one.name === name);
  if (attr === undefined) return undefined;
  if (attr.value === null) return '';
  return decodeAttrValue(tree.text.slice(attr.value[0], attr.value[1]));
};

/** The screen id an `href` written in `file` reaches, as the bridge resolves it (`classifyLink`), when it is a listed screen. */
export const hrefScreen = (href: string, file: string, screens: ReadonlySet<string>): string | null => {
  const trimmed = href.trim();
  if (trimmed === '' || trimmed.startsWith('#')) return null;
  let url: URL;
  try {
    url = new URL(trimmed, `${VIRTUAL_ORIGIN}/${file}`);
  } catch {
    return null;
  }
  if (url.origin !== VIRTUAL_ORIGIN) return null;
  let target: string;
  try {
    target = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
  } catch {
    target = url.pathname.replace(/^\/+/, '');
  }
  const match = /^screens\/([^/]+)\.html?$/i.exec(target);
  const id = match?.[1];
  return id !== undefined && SCREEN_ID_PATTERN.test(id) && screens.has(id) ? id : null;
};

/**
 * Every link on a screen in document order: each editable element with a `data-dc-goto` (its screen when that is a
 * screen of the canvas, else `to: null`), and each `<a>` or `<area>` whose href reaches a screen of the canvas.
 */
export const destinationsOf = (tree: ScanTree, file: string, screens: readonly string[]): Destination[] => {
  const listed = new Set(screens);
  const selectorOf = selectorsOf(tree);
  const out: Destination[] = [];
  tree.elements.forEach((element, index) => {
    if (!isEditableElement(tree, index)) return;
    const goto = attributeValue(tree, index, GOTO_ATTRIBUTE);
    if (goto !== undefined) {
      const id = goto?.trim() ?? '';
      out.push({ element: index, selector: selectorOf(index), kind: 'goto', to: SCREEN_ID_PATTERN.test(id) && listed.has(id) ? id : null });
      return;
    }
    if (element.tag !== 'a' && element.tag !== 'area') return;
    const href = attributeValue(tree, index, 'href');
    if (href === undefined || href === null) return;
    const to = hrefScreen(href, file, listed);
    if (to !== null) out.push({ element: index, selector: selectorOf(index), kind: 'href', to });
  });
  return out;
};

/**
 * Set (`to` a screen id) or remove (`to` null) the destination on the element at `index`. The caller has located
 * the element, checked it is editable and checked `to` is a screen of the canvas. `file` is the screen's own file
 * (for an agent's href link the refusal names).
 */
export const planGoto = (tree: ScanTree, index: number, to: string | null, file: string, screens: readonly string[]): MediaTagPlan | GotoRefusal => {
  const element = tree.elements[index];
  if (element === undefined) return 'not-exact';
  const current = attributeValue(tree, index, GOTO_ATTRIBUTE);
  if (to === null && current === undefined) {
    const href = element.tag === 'a' || element.tag === 'area' ? attributeValue(tree, index, 'href') : undefined;
    return typeof href === 'string' && hrefScreen(href, file, new Set(screens)) !== null ? 'agent-link' : 'none';
  }
  if (to !== null && current !== undefined && current !== null && current.trim() === to) return 'same';
  const plan = planMediaTag(tree, index, to === null ? { set: [], remove: [GOTO_ATTRIBUTE], bare: [], style: null } : { set: [{ name: GOTO_ATTRIBUTE, value: to }], remove: [], bare: [], style: null });
  if (plan === 'no-change') return to === null ? 'none' : 'same';
  return plan;
};

/** Whether the element may carry a destination: one a hand edit may touch (`isEditableElement`). */
export const gotoTargetable = (tree: ScanTree, index: number): boolean => isEditableElement(tree, index);
