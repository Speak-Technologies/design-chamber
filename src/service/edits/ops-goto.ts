// Op `goto` (documentation/specs/phase-4-library-and-canvas-technical.md AD-H7, destinations; WP-C6): Link to... sets
// `data-dc-goto="<screen id>"` on the chosen element of a canvas screen, which the wall already plays; `to: null`
// removes it. The id must be a screen of this canvas (`design.screens`).
//
// The element is found again in the screen's own file (AD-H1, `locateElement`) after the base compare-and-swap, must
// be one a hand edit may touch (`isEditableElement`), and must not be locked (layout.json `locks.elements`: the
// part itself or a part around it, the same rule Edit text follows on the page). The start tag is rebuilt with only
// that attribute changed and re-scanned (`planGoto` through `planMediaTag`). One write, one version, one Undo (the
// reverse splice), one ledger line.

import { createHash } from 'node:crypto';

import { clip, oneLine } from '../../shared/agent/context.ts';
import { elementLabelOf, locateElement, SCRIPT_MADE_MESSAGE } from '../../shared/element-target.ts';
import { lockedBy, selectorsOf } from '../../shared/find-text.ts';
import {
  GOTO_AGENT_LINK_MESSAGE,
  GOTO_CANVAS_ONLY_MESSAGE,
  GOTO_NONE_MESSAGE,
  GOTO_NOT_LINKABLE_MESSAGE,
  GOTO_SAME_MESSAGE,
  GOTO_TARGET_GONE_MESSAGE,
  gotoTargetable,
  planGoto,
} from '../../shared/goto-edit.ts';
import { HAND_EDIT_QUOTE_MAX, SCREEN_ID_PATTERN, SHA256_PATTERN } from '../../shared/limits.ts';
import { MEDIA_NOT_EXACT_MESSAGE, MEDIA_UNREADABLE_MESSAGE } from '../../shared/media-edit.ts';
import { STYLE_TOO_LONG_MESSAGE } from '../../shared/style-edit.ts';
import { ApiError } from '../http.ts';
import { readLayoutFile } from '../layout-file.ts';
import { UNDO_REMOVED_MAX } from './file.ts';
import type { OpModule, OpPlan, RequestOf } from './op-module.ts';
import { parseElementTarget, readArtboardSource } from './ops-style.ts';
import { artboardFileOf, TEXT_BAD_EDIT_MESSAGE } from './ops-text.ts';

/** The page's own lock sentence (element-locks-model.ts `LOCK_COPY.sentence`; a test holds them equal). */
export const LOCKED_PART_MESSAGE = 'This part is locked. Unlock it to change it.';

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const quoted = (text: string): string => clip(oneLine(text), HAND_EDIT_QUOTE_MAX);

type Obj = Record<string, unknown>;
const bad = (): never => {
  throw new ApiError('bad-request', TEXT_BAD_EDIT_MESSAGE);
};

/** Op `goto`'s request as a fresh, typed object, or 400. */
export const parseGotoRequest = (body: Obj): RequestOf<'goto'> => {
  for (const key of Object.keys(body)) if (!['op', 'screen', 'base', 'target', 'to'].includes(key)) return bad();
  if (typeof body.screen !== 'string' || !SCREEN_ID_PATTERN.test(body.screen)) return bad();
  if (typeof body.base !== 'string' || !SHA256_PATTERN.test(body.base)) return bad();
  if (!(body.to === null || (typeof body.to === 'string' && SCREEN_ID_PATTERN.test(body.to)))) return bad();
  return { op: 'goto', screen: body.screen, base: body.base, target: parseElementTarget(body.target), to: body.to };
};

/** The selectors of this screen's locked parts (a link or an unreadable layout.json has none, as the page reads it). */
export const lockedSelectorsOf = async (dir: string, screen: string): Promise<string[]> => {
  const file = await readLayoutFile(dir);
  if (file.kind !== 'read' || file.parsed.state !== 'ok') return [];
  return (file.parsed.layout.locks?.elements ?? []).filter((lock) => lock.screen === screen).map((lock) => lock.anchor.selector);
};

export const gotoOp: OpModule<RequestOf<'goto'>> = {
  async plan(input): Promise<OpPlan> {
    const { request, record } = input;
    if (record.design.kind !== 'canvas') throw new ApiError('invalid', GOTO_CANVAS_ONLY_MESSAGE);
    const artboard = artboardFileOf(record, request.screen);
    const screens = record.design.screens.map((screen) => screen.id);
    const target = request.to === null ? null : record.design.screens.find((screen) => screen.id === request.to);
    if (target === undefined) throw new ApiError('invalid', GOTO_TARGET_GONE_MESSAGE);

    const tree = await readArtboardSource(input.dir, artboard.rel, request.base);
    const located = locateElement(tree, request.target);
    if (located === null) throw new ApiError('invalid', SCRIPT_MADE_MESSAGE);
    if (!gotoTargetable(tree, located.index)) throw new ApiError('invalid', GOTO_NOT_LINKABLE_MESSAGE);
    if (lockedBy(selectorsOf(tree)(located.index), await lockedSelectorsOf(input.dir, request.screen))) throw new ApiError('invalid', LOCKED_PART_MESSAGE);

    const plan = planGoto(tree, located.index, request.to, artboard.rel, screens);
    switch (plan) {
      case 'unreadable':
        throw new ApiError('invalid', MEDIA_UNREADABLE_MESSAGE);
      case 'too-long':
        throw new ApiError('too-large', STYLE_TOO_LONG_MESSAGE);
      case 'not-exact':
        throw new ApiError('invalid', MEDIA_NOT_EXACT_MESSAGE);
      case 'same':
        throw new ApiError('invalid', GOTO_SAME_MESSAGE);
      case 'none':
        throw new ApiError('invalid', GOTO_NONE_MESSAGE);
      case 'agent-link':
        throw new ApiError('invalid', GOTO_AGENT_LINK_MESSAGE);
    }
    const { from, to, replacement } = plan.splice;
    const removed = tree.text.slice(from, to);
    if (removed.length > UNDO_REMOVED_MAX) throw new ApiError('too-large', STYLE_TOO_LONG_MESSAGE);
    const next = Buffer.from(plan.text, 'utf8');
    const element = quoted(elementLabelOf(request.target));
    const where = quoted(artboard.where);
    return {
      label: target === null ? `Link removed in ${where}` : `Linked to ${quoted(target.title)} in ${where}`,
      steps: [
        {
          kind: 'write',
          rel: artboard.rel,
          expectSha: request.base,
          bytes: next,
          undo: { kind: 'splice', file: artboard.rel, start: from, inserted: replacement.length, removed, afterSha: sha256(next), beforeSha: request.base },
        },
      ],
      ledger: { kind: 'goto', screen: artboard.screenTitle, element, target: target === null ? null : quoted(target.title) },
    };
  },
};
