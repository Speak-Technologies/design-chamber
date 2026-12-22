// Op `element`'s plan (documentation/specs/phase-4-library-and-canvas-technical.md AD-H5, §J.2 T6, T9;
// WP-C5a): move an element before or after a sibling, group siblings, ungroup a group Design Chamber
// made, or delete an element. Pure, so the service (`src/service/edits/ops-element.ts`) and the
// harness's fake service (`src/guest/fakes/element.ts`) plan with the same rules and sentences.
//
// Every element is found by `locateElement` (the source decides, never the frame), and only whole
// explicit ranges move (an element from its start tag to its explicit end tag, a void element's
// start tag). Each change is one or two splices on the same text: a group is two insertions, an
// ungroup two removals, a move a cut and an insertion. The final text is re-scanned and its element
// tree must equal the original tree with exactly this change applied (T9), else nothing is planned.

import { isEditableElement, locateElement, SCRIPT_MADE_MESSAGE, type LocatedElement } from './element-target.ts';
import { scanHtml, startTagAttributes, type Range, type ScanTree } from './source-edit.ts';
import { NOT_STYLABLE_MESSAGE } from './style-edit.ts';
import type { ElementTarget } from './types.ts';

export const ELEMENT_NOT_EXACT_MESSAGE = "Design Chamber couldn't make this change exactly. Nothing was saved.";
export const ELEMENT_TOO_LARGE_MESSAGE = 'This part is too large to change here. Ask the agent.';
export const NOT_SIBLINGS_MESSAGE = "These parts aren't side by side in the same place, so they can't be changed together.";
export const CANT_GROUP_HERE_MESSAGE = "These parts can't be grouped here. Ask the agent.";
export const ELEMENT_NO_CHANGE_MESSAGE = 'That part is already there. Nothing was saved.';
export const NOT_A_GROUP_MESSAGE = 'Only a group made in Design Chamber can be ungrouped here.';
/** A request with the wrong shape (the service's `TEXT_BAD_EDIT_MESSAGE`). */
export const ELEMENT_BAD_EDIT_MESSAGE = "Design Chamber couldn't read that edit. Nothing was saved.";

/** Siblings one group may wrap. */
export const ELEMENT_TARGETS_MAX = 50;

/** The attribute that marks a group Design Chamber made (AD-H5); Ungroup only unwraps a `div` with this one attribute. */
export const GROUP_ATTRIBUTE = 'data-dc-group';
const GROUP_OPEN = `<div ${GROUP_ATTRIBUTE}="">`;
const GROUP_CLOSE = '</div>';

/**
 * Parents a group `div` may go in: block containers whose content a `div` does not re-parent in a
 * browser (a `div` inside `p` closes the paragraph; inside a list, table or select it breaks it).
 */
const GROUPABLE_PARENTS: ReadonlySet<string> = new Set([
  'body', 'div', 'section', 'main', 'article', 'aside', 'header', 'footer', 'nav', 'figure', 'form', 'fieldset', 'details', 'li', 'td', 'th', 'dd', 'blockquote', 'dialog',
]);
/** Elements that only make sense straight inside their parent, so a group never wraps them. */
const UNGROUPABLE: ReadonlySet<string> = new Set(['li', 'dt', 'dd', 'tr', 'td', 'th', 'thead', 'tbody', 'tfoot', 'caption', 'col', 'colgroup', 'option', 'optgroup', 'source', 'track', 'area', 'summary', 'legend', 'figcaption']);

/** What op `element` asks: one target for every action but group, and a neighbour exactly for a move. */
export type ElementAsk = { action: 'before' | 'after' | 'group' | 'ungroup' | 'delete'; targets: readonly ElementTarget[]; neighbour?: ElementTarget };

/** How a refusal is raised: the service throws its `ApiError`, the fake its own error. Never returns. */
export type ElementFail = (code: 'invalid' | 'bad-request' | 'too-large', message: string) => never;

/** One splice on the text as the previous splice left it. */
export type ElementSplice = { from: number; to: number; insert: string };

export type ElementEditPlan = {
  /** Applied in order, each to the text the one before it left. */
  splices: ElementSplice[];
  /** The whole new text. */
  text: string;
  action: 'move' | 'group' | 'ungroup' | 'delete';
  /** The notice's first words, before " in <title>". */
  label: string;
};

// ---- the element tree, for the re-scan check ----

export type ElementNode = { tag: string; end: boolean; attrs: string; kids: ElementNode[] };

/** Every element as a tree of tag, explicit end tag or not, raw start tag and children; `nodes[i]` is scan element i. */
export const elementTreeOf = (tree: ScanTree): { roots: ElementNode[]; nodes: ElementNode[] } => {
  const nodes: ElementNode[] = tree.elements.map((element) => ({
    tag: element.tag,
    end: element.endTag !== null,
    attrs: tree.text.slice(element.startTag[0], element.startTag[1]),
    kids: [],
  }));
  const roots: ElementNode[] = [];
  tree.elements.forEach((element, index) => {
    const node = nodes[index];
    if (node === undefined) return;
    if (element.parent === -1) roots.push(node);
    else nodes[element.parent]?.kids.push(node);
  });
  return { roots, nodes };
};

const outline = (nodes: readonly ElementNode[]): string => nodes.map((node) => `${node.end ? '' : '!'}${node.attrs}(${outline(node.kids)})`).join('');

/** The re-scanned text's tree equals the original tree changed by the plan (T9). */
export const sameElementTree = (after: string, expected: readonly ElementNode[]): boolean => outline(elementTreeOf(scanHtml(after)).roots) === outline(expected);

// ---- planning ----

/** An element's whole source range: start tag to explicit end tag (a void element: its start tag). */
const rangeOf = (located: LocatedElement): Range => [located.element.startTag[0], located.element.endTag?.[1] ?? located.element.startTag[1]];

const isWs = (char: string): boolean => char === ' ' || char === '\t' || char === '\n' || char === '\r' || char === '\f';

/** Where the white space right before `at` starts (the indentation a moved element takes with it). */
const leadingWsStart = (text: string, at: number): number => {
  let from = at;
  while (from > 0 && isWs(text.charAt(from - 1))) from -= 1;
  return from;
};

/**
 * The plan for `ask` on `tree`, or a refusal through `fail`: a target the source does not hold
 * (`SCRIPT_MADE_MESSAGE`), one that is never edited (`NOT_STYLABLE_MESSAGE`), the action's own
 * sentences, a splice that would cut more than `removedMax` characters (the undo record's cap:
 * `ELEMENT_TOO_LARGE_MESSAGE`), and `ELEMENT_NOT_EXACT_MESSAGE` when the re-scan does not read back
 * as planned.
 */
export const planElementEdit = (tree: ScanTree, ask: ElementAsk, removedMax: number, fail: ElementFail): ElementEditPlan => {
  const { text } = tree;
  const locate = (target: ElementTarget): LocatedElement => {
    const located = locateElement(tree, target);
    if (located === null) return fail('invalid', SCRIPT_MADE_MESSAGE);
    if (!isEditableElement(tree, located.index)) return fail('invalid', NOT_STYLABLE_MESSAGE);
    return located;
  };
  const notExact = (): never => fail('invalid', ELEMENT_NOT_EXACT_MESSAGE);
  if (ask.targets.length === 0 || ask.targets.length > ELEMENT_TARGETS_MAX || (ask.action !== 'group' && ask.targets.length !== 1)) return fail('bad-request', ELEMENT_BAD_EDIT_MESSAGE);
  const targets = ask.targets.map(locate);
  if (new Set(targets.map((one) => one.index)).size !== targets.length) return fail('bad-request', ELEMENT_BAD_EDIT_MESSAGE);
  const first = targets[0];
  if (first === undefined) return fail('bad-request', ELEMENT_BAD_EDIT_MESSAGE);
  const shape = elementTreeOf(tree);
  const nodeAt = (index: number): { node: ElementNode; siblings: ElementNode[] } => {
    const node = shape.nodes[index];
    const parent = tree.elements[index]?.parent ?? -1;
    const siblings = parent === -1 ? shape.roots : shape.nodes[parent]?.kids;
    if (node === undefined || siblings === undefined) return notExact();
    return { node, siblings };
  };
  const splices: ElementSplice[] = [];
  let current = text;
  const push = (from: number, to: number, insert: string): void => {
    if (to - from > removedMax) fail('too-large', ELEMENT_TOO_LARGE_MESSAGE);
    splices.push({ from, to, insert });
    current = current.slice(0, from) + insert + current.slice(to);
  };
  let action: ElementEditPlan['action'];
  let label: string;

  switch (ask.action) {
    case 'delete': {
      const [from, to] = rangeOf(first);
      push(leadingWsStart(text, from), to, '');
      const at = nodeAt(first.index);
      at.siblings.splice(at.siblings.indexOf(at.node), 1);
      action = 'delete';
      label = 'Element deleted';
      break;
    }
    case 'before':
    case 'after': {
      if (ask.neighbour === undefined) return fail('bad-request', ELEMENT_BAD_EDIT_MESSAGE);
      const neighbour = locate(ask.neighbour);
      if (neighbour.index === first.index || neighbour.element.parent !== first.element.parent) return fail('invalid', NOT_SIBLINGS_MESSAGE);
      const [from, to] = rangeOf(first);
      const cutFrom = leadingWsStart(text, from);
      const moved = text.slice(cutFrom, to);
      const [nFrom, nTo] = rangeOf(neighbour);
      // Where the element lands, in the text before the cut, then shifted if the cut came first.
      const landing = ask.action === 'before' ? leadingWsStart(text, nFrom) : nTo;
      if (landing >= cutFrom && landing <= to) return fail('invalid', ELEMENT_NO_CHANGE_MESSAGE);
      const shifted = landing > to ? landing - (to - cutFrom) : landing;
      push(cutFrom, to, '');
      push(shifted, shifted, moved);
      if (current === text) return fail('invalid', ELEMENT_NO_CHANGE_MESSAGE);
      const at = nodeAt(first.index);
      const near = nodeAt(neighbour.index);
      at.siblings.splice(at.siblings.indexOf(at.node), 1);
      at.siblings.splice(at.siblings.indexOf(near.node) + (ask.action === 'before' ? 0 : 1), 0, at.node);
      action = 'move';
      label = 'Element moved';
      break;
    }
    case 'group': {
      const parent = first.element.parent;
      const parentTag = parent === -1 ? '' : (tree.elements[parent]?.tag ?? '');
      if (!targets.every((one) => one.element.parent === parent)) return fail('invalid', NOT_SIBLINGS_MESSAGE);
      if (!GROUPABLE_PARENTS.has(parentTag) || targets.some((one) => UNGROUPABLE.has(one.element.tag))) return fail('invalid', CANT_GROUP_HERE_MESSAGE);
      const family = tree.elements[parent]?.childElements ?? [];
      const positions = targets.map((one) => family.indexOf(one.index)).sort((a, b) => a - b);
      const low = positions[0] ?? -1;
      const high = positions.at(-1) ?? -1;
      if (low === -1 || high - low + 1 !== positions.length) return fail('invalid', NOT_SIBLINGS_MESSAGE);
      const head = targets.find((one) => one.index === family[low]);
      const tail = targets.find((one) => one.index === family[high]);
      if (head === undefined || tail === undefined) return notExact();
      // The close first (later in the text), so the open's offset still holds.
      push(rangeOf(tail)[1], rangeOf(tail)[1], GROUP_CLOSE);
      push(rangeOf(head)[0], rangeOf(head)[0], GROUP_OPEN);
      const at = nodeAt(head.index);
      const start = at.siblings.indexOf(at.node);
      const wrapped = at.siblings.splice(start, positions.length);
      at.siblings.splice(start, 0, { tag: 'div', end: true, attrs: GROUP_OPEN, kids: wrapped });
      action = 'group';
      label = targets.length === 1 ? 'Element grouped' : 'Elements grouped';
      break;
    }
    case 'ungroup': {
      const { element } = first;
      const attrs = startTagAttributes(text, element.startTag[0]);
      if (element.tag !== 'div' || element.endTag === null || attrs === null || attrs.length !== 1 || attrs[0]?.name !== GROUP_ATTRIBUTE) {
        return fail('invalid', NOT_A_GROUP_MESSAGE);
      }
      push(element.endTag[0], element.endTag[1], '');
      push(element.startTag[0], element.startTag[1], '');
      const at = nodeAt(first.index);
      at.siblings.splice(at.siblings.indexOf(at.node), 1, ...at.node.kids);
      action = 'ungroup';
      label = 'Group removed';
      break;
    }
  }
  if (!sameElementTree(current, shape.roots)) return notExact();
  return { splices, text: current, action, label };
};
