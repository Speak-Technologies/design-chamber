// Op `element` (documentation/specs/phase-4-library-and-canvas-technical.md AD-H5, §J.2 T6, T9;
// WP-C5a): move an element before or after a sibling, group siblings, ungroup a group Design
// Chamber made, or delete an element.
//
// Like op `style`, it plans from the artboard file's bytes and writes nothing itself: the file's
// hash must be the page's `base`, every element is found by `locateElement` (the source decides,
// never the frame), and only whole explicit ranges move (an element from its start tag to its
// explicit end tag, a void element's start tag). Each change is planned as one or two splices on
// the same file, so the undo record keeps only what was cut (never more than `UNDO_REMOVED_MAX`):
// a group is two insertions, an ungroup two removals, a move a cut and an insertion. Before any
// step is planned the final text is re-scanned and its element tree must equal the original tree
// with exactly this change applied; the pipeline then writes each step with a compare-and-swap and,
// if a later step fails, puts the earlier ones back.

import { createHash } from 'node:crypto';

import { clip, oneLine } from '../../shared/agent/context.ts';
import { elementLabelOf, isEditableElement, locateElement, SCRIPT_MADE_MESSAGE, type LocatedElement } from '../../shared/element-target.ts';
import { HAND_EDIT_QUOTE_MAX, SCREEN_ID_PATTERN, SHA256_PATTERN } from '../../shared/limits.ts';
import { scanHtml, startTagAttributes, type Range, type ScanTree } from '../../shared/source-edit.ts';
import type { ElementTarget } from '../../shared/types.ts';
import { ApiError } from '../http.ts';
import { UNDO_REMOVED_MAX } from './file.ts';
import type { OpModule, OpPlan, PlannedStep, RequestOf } from './op-module.ts';
import { artboardFileOf, TEXT_BAD_EDIT_MESSAGE } from './ops-text.ts';
import { NOT_STYLABLE_MESSAGE, parseElementTarget, readArtboardSource } from './ops-style.ts';

export const ELEMENT_NOT_EXACT_MESSAGE = "Design Chamber couldn't make this change exactly. Nothing was saved.";
export const ELEMENT_TOO_LARGE_MESSAGE = 'This part is too large to change here. Ask the agent.';
export const NOT_SIBLINGS_MESSAGE = "These parts aren't side by side in the same place, so they can't be changed together.";
export const CANT_GROUP_HERE_MESSAGE = "These parts can't be grouped here. Ask the agent.";
export const ELEMENT_NO_CHANGE_MESSAGE = 'That part is already there. Nothing was saved.';
export const NOT_A_GROUP_MESSAGE = 'Only a group made in Design Chamber can be ungrouped here.';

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

// ---- request shape ----

type Obj = Record<string, unknown>;
const bad = (): never => {
  throw new ApiError('bad-request', TEXT_BAD_EDIT_MESSAGE);
};
const ACTIONS: ReadonlySet<string> = new Set(['before', 'after', 'group', 'ungroup', 'delete']);

/** Op `element`'s request as a fresh, typed object, or 400: one target for every action but group, and a neighbour exactly for a move. */
export const parseElementRequest = (body: Obj): RequestOf<'element'> => {
  const screen = body.screen === null ? null : typeof body.screen === 'string' && SCREEN_ID_PATTERN.test(body.screen) ? body.screen : bad();
  const base = typeof body.base === 'string' && SHA256_PATTERN.test(body.base) ? body.base : bad();
  const action = typeof body.action === 'string' && ACTIONS.has(body.action) ? (body.action as RequestOf<'element'>['action']) : bad();
  if (!Array.isArray(body.targets) || body.targets.length === 0 || body.targets.length > ELEMENT_TARGETS_MAX) return bad();
  const targets = body.targets.map(parseElementTarget);
  if (action !== 'group' && targets.length !== 1) return bad();
  const move = action === 'before' || action === 'after';
  if (move !== (body.neighbour !== undefined)) return bad();
  return { op: 'element', screen, base, targets, action, ...(move ? { neighbour: parseElementTarget(body.neighbour) } : {}) };
};

// ---- the element tree, for the re-scan check ----

export type ElementNode = { tag: string; end: boolean; attrs: string; kids: ElementNode[] };
type Node = ElementNode;

/** Every element as a tree of tag, explicit end tag or not, raw start tag and children; `nodes[i]` is scan element i. */
export const elementTreeOf = (tree: ScanTree): { roots: Node[]; nodes: Node[] } => {
  const nodes: Node[] = tree.elements.map((element) => ({
    tag: element.tag,
    end: element.endTag !== null,
    attrs: tree.text.slice(element.startTag[0], element.startTag[1]),
    kids: [],
  }));
  const roots: Node[] = [];
  tree.elements.forEach((element, index) => {
    const node = nodes[index];
    if (node === undefined) return;
    if (element.parent === -1) roots.push(node);
    else nodes[element.parent]?.kids.push(node);
  });
  return { roots, nodes };
};

const outline = (nodes: readonly Node[]): string => nodes.map((node) => `${node.end ? '' : '!'}${node.attrs}(${outline(node.kids)})`).join('');

/** Scan element `index`'s node and the list it sits in. */
const nodeAt = (tree: ScanTree, shape: { roots: Node[]; nodes: Node[] }, index: number): { node: Node; siblings: Node[] } => {
  const node = shape.nodes[index];
  const parent = tree.elements[index]?.parent ?? -1;
  const siblings = parent === -1 ? shape.roots : shape.nodes[parent]?.kids;
  if (node === undefined || siblings === undefined) throw notExact();
  return { node, siblings };
};

/** The re-scanned text's tree equals the original tree changed by `expect` (T9). Exported for its tests. */
export const sameElementTree = (after: string, expected: readonly Node[]): boolean => outline(elementTreeOf(scanHtml(after)).roots) === outline(expected);

// ---- planning ----

const sha256 = (text: string): string => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');

/** An element's whole source range: start tag to explicit end tag (a void element: its start tag). */
const rangeOf = (located: LocatedElement): Range => [located.element.startTag[0], located.element.endTag?.[1] ?? located.element.startTag[1]];

const isWs = (char: string): boolean => char === ' ' || char === '\t' || char === '\n' || char === '\r' || char === '\f';

/** Where the white space right before `at` starts (the indentation a moved element takes with it). */
const leadingWsStart = (text: string, at: number): number => {
  let from = at;
  while (from > 0 && isWs(text.charAt(from - 1))) from -= 1;
  return from;
};

/** One splice as a planned write on the artboard file: the text before, the text after, and the reverse splice. */
const spliceStep = (rel: string, before: string, from: number, to: number, insert: string): { step: PlannedStep; after: string } => {
  const after = before.slice(0, from) + insert + before.slice(to);
  const removed = before.slice(from, to);
  if (removed.length > UNDO_REMOVED_MAX) throw new ApiError('too-large', ELEMENT_TOO_LARGE_MESSAGE);
  const expectSha = sha256(before);
  const afterSha = sha256(after);
  return {
    after,
    step: {
      kind: 'write',
      rel,
      expectSha,
      bytes: Buffer.from(after, 'utf8'),
      undo: { kind: 'splice', file: rel, start: from, inserted: insert.length, removed, afterSha, beforeSha: expectSha },
    },
  };
};

const quoted = (text: string): string => clip(oneLine(text), HAND_EDIT_QUOTE_MAX);

const locate = (tree: ScanTree, target: ElementTarget): LocatedElement => {
  const located = locateElement(tree, target);
  if (located === null) throw new ApiError('invalid', SCRIPT_MADE_MESSAGE);
  if (!isEditableElement(tree, located.index)) throw new ApiError('invalid', NOT_STYLABLE_MESSAGE);
  return located;
};

const notExact = (): ApiError => new ApiError('invalid', ELEMENT_NOT_EXACT_MESSAGE);

export const elementOp: OpModule<RequestOf<'element'>> = {
  async plan(input): Promise<OpPlan> {
    const { request } = input;
    const artboard = artboardFileOf(input.record, request.screen);
    const tree = await readArtboardSource(input.dir, artboard.rel, request.base);
    const { text } = tree;
    const targets = request.targets.map((target) => locate(tree, target));
    if (new Set(targets.map((one) => one.index)).size !== targets.length) throw new ApiError('bad-request', TEXT_BAD_EDIT_MESSAGE);
    const first = targets[0];
    const firstTarget = request.targets[0];
    if (first === undefined || firstTarget === undefined) throw new ApiError('bad-request', TEXT_BAD_EDIT_MESSAGE);
    const shape = elementTreeOf(tree);
    const steps: PlannedStep[] = [];
    let current = text;
    const push = (from: number, to: number, insert: string): void => {
      const planned = spliceStep(artboard.rel, current, from, to, insert);
      steps.push(planned.step);
      current = planned.after;
    };
    let action: 'move' | 'group' | 'ungroup' | 'delete';
    let label: string;

    switch (request.action) {
      case 'delete': {
        const [from, to] = rangeOf(first);
        const wsFrom = leadingWsStart(text, from);
        push(wsFrom, to, '');
        const at = nodeAt(tree, shape, first.index);
        at.siblings.splice(at.siblings.indexOf(at.node), 1);
        action = 'delete';
        label = 'Element deleted';
        break;
      }
      case 'before':
      case 'after': {
        if (request.neighbour === undefined) throw new ApiError('bad-request', TEXT_BAD_EDIT_MESSAGE);
        const neighbour = locate(tree, request.neighbour);
        if (neighbour.index === first.index || neighbour.element.parent !== first.element.parent) throw new ApiError('invalid', NOT_SIBLINGS_MESSAGE);
        const [from, to] = rangeOf(first);
        const cutFrom = leadingWsStart(text, from);
        const moved = text.slice(cutFrom, to);
        const [nFrom, nTo] = rangeOf(neighbour);
        // Where the element lands, in the text before the cut, then shifted if the cut came first.
        const landing = request.action === 'before' ? leadingWsStart(text, nFrom) : nTo;
        if (landing >= cutFrom && landing <= to) throw new ApiError('invalid', ELEMENT_NO_CHANGE_MESSAGE);
        const shifted = landing > to ? landing - (to - cutFrom) : landing;
        push(cutFrom, to, '');
        push(shifted, shifted, moved);
        if (current === text) throw new ApiError('invalid', ELEMENT_NO_CHANGE_MESSAGE);
        const at = nodeAt(tree, shape, first.index);
        const near = nodeAt(tree, shape, neighbour.index);
        at.siblings.splice(at.siblings.indexOf(at.node), 1);
        at.siblings.splice(at.siblings.indexOf(near.node) + (request.action === 'before' ? 0 : 1), 0, at.node);
        action = 'move';
        label = 'Element moved';
        break;
      }
      case 'group': {
        const parent = first.element.parent;
        const parentTag = parent === -1 ? '' : (tree.elements[parent]?.tag ?? '');
        if (!targets.every((one) => one.element.parent === parent)) throw new ApiError('invalid', NOT_SIBLINGS_MESSAGE);
        if (!GROUPABLE_PARENTS.has(parentTag) || targets.some((one) => UNGROUPABLE.has(one.element.tag))) throw new ApiError('invalid', CANT_GROUP_HERE_MESSAGE);
        const family = tree.elements[parent]?.childElements ?? [];
        const positions = targets.map((one) => family.indexOf(one.index)).sort((a, b) => a - b);
        const low = positions[0] ?? -1;
        const high = positions.at(-1) ?? -1;
        if (low === -1 || high - low + 1 !== positions.length) throw new ApiError('invalid', NOT_SIBLINGS_MESSAGE);
        const head = targets.find((one) => one.index === family[low]);
        const tail = targets.find((one) => one.index === family[high]);
        if (head === undefined || tail === undefined) throw notExact();
        // The close first (later in the file), so the open's offset still holds.
        push(rangeOf(tail)[1], rangeOf(tail)[1], GROUP_CLOSE);
        push(rangeOf(head)[0], rangeOf(head)[0], GROUP_OPEN);
        const at = nodeAt(tree, shape, head.index);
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
          throw new ApiError('invalid', NOT_A_GROUP_MESSAGE);
        }
        push(element.endTag[0], element.endTag[1], '');
        push(element.startTag[0], element.startTag[1], '');
        const at = nodeAt(tree, shape, first.index);
        at.siblings.splice(at.siblings.indexOf(at.node), 1, ...at.node.kids);
        action = 'ungroup';
        label = 'Group removed';
        break;
      }
    }
    if (!sameElementTree(current, shape.roots)) throw notExact();
    return {
      label: `${label} in ${quoted(artboard.where)}`,
      steps,
      ledger: { kind: 'element', screen: artboard.screenTitle, element: quoted(elementLabelOf(firstTarget)), action },
    };
  },
};
