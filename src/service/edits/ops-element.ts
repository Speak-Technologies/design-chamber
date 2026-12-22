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
import { ELEMENT_TARGETS_MAX, planElementEdit, type ElementSplice } from '../../shared/element-edit.ts';
import { elementLabelOf } from '../../shared/element-target.ts';
import { HAND_EDIT_QUOTE_MAX, SCREEN_ID_PATTERN, SHA256_PATTERN } from '../../shared/limits.ts';
import { ApiError } from '../http.ts';
import { UNDO_REMOVED_MAX } from './file.ts';
import type { OpModule, OpPlan, PlannedStep, RequestOf } from './op-module.ts';
import { artboardFileOf, TEXT_BAD_EDIT_MESSAGE } from './ops-text.ts';
import { parseElementTarget, readArtboardSource } from './ops-style.ts';

// The rules and sentences live in `src/shared/element-edit.ts`, shared with the harness's fake.
export {
  CANT_GROUP_HERE_MESSAGE,
  ELEMENT_NO_CHANGE_MESSAGE,
  ELEMENT_NOT_EXACT_MESSAGE,
  ELEMENT_TARGETS_MAX,
  ELEMENT_TOO_LARGE_MESSAGE,
  elementTreeOf,
  GROUP_ATTRIBUTE,
  NOT_A_GROUP_MESSAGE,
  NOT_SIBLINGS_MESSAGE,
  sameElementTree,
  type ElementNode,
} from '../../shared/element-edit.ts';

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

// ---- planning ----

const sha256 = (text: string): string => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');

/** The shared plan's splices as writes on the artboard file, each with its reverse splice for Undo. */
const stepsOf = (rel: string, text: string, splices: readonly ElementSplice[]): PlannedStep[] => {
  let before = text;
  return splices.map(({ from, to, insert }) => {
    const after = before.slice(0, from) + insert + before.slice(to);
    const expectSha = sha256(before);
    const afterSha = sha256(after);
    const step: PlannedStep = {
      kind: 'write',
      rel,
      expectSha,
      bytes: Buffer.from(after, 'utf8'),
      undo: { kind: 'splice', file: rel, start: from, inserted: insert.length, removed: before.slice(from, to), afterSha, beforeSha: expectSha },
    };
    before = after;
    return step;
  });
};

const quoted = (text: string): string => clip(oneLine(text), HAND_EDIT_QUOTE_MAX);

export const elementOp: OpModule<RequestOf<'element'>> = {
  async plan(input): Promise<OpPlan> {
    const { request } = input;
    const artboard = artboardFileOf(input.record, request.screen);
    const tree = await readArtboardSource(input.dir, artboard.rel, request.base);
    const firstTarget = request.targets[0];
    if (firstTarget === undefined) throw new ApiError('bad-request', TEXT_BAD_EDIT_MESSAGE);
    const plan = planElementEdit(tree, request, UNDO_REMOVED_MAX, (code, message) => {
      throw new ApiError(code, message);
    });
    return {
      label: `${plan.label} in ${quoted(artboard.where)}`,
      steps: stepsOf(artboard.rel, tree.text, plan.splices),
      ledger: { kind: 'element', screen: artboard.screenTitle, element: quoted(elementLabelOf(firstTarget)), action: plan.action },
    };
  },
};
