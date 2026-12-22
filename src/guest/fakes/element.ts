// The fake `element` op for the visual harness and the Properties panel's tests (documentation/specs/
// phase-4-library-and-canvas-technical.md AD-H5; WP-C5a): move before or after a sibling, group
// siblings, ungroup a group Design Chamber made, delete. It plans with the service's own shared planner
// (`planElementEdit` in src/shared/element-edit.ts) on the fake design's text, so the panel sees the
// same labels and refusals: the stale sentence, the script-made sentence, not side by side, can't group
// here, not a group, already there, too large, and not exact. It does not re-implement the file gates
// or the step-by-step write.

import { ENTRY_FILE, screenFileOf } from '../../shared/design-json.ts';
import { ELEMENT_BAD_EDIT_MESSAGE, planElementEdit, type ElementAsk } from '../../shared/element-edit.ts';
import { elementLabelOf } from '../../shared/element-target.ts';
import { HAND_EDIT_QUOTE_MAX, TEXT_EDIT_MAX } from '../../shared/limits.ts';
import { scanHtml } from '../../shared/source-edit.ts';
import type { HandEdit, HandEditBase } from '../../shared/types.ts';
import type { FakeDesign } from '../fake-services.ts';
import type { FakeLane } from './lane.ts';
import { fakeTargetOf } from './style.ts';

type Body = Extract<HandEdit, { kind: 'element' }> extends infer T ? Omit<T, keyof HandEditBase> : never;

const STALE = 'This file changed while you were editing. Nothing was saved.';
/** The service's undo cap on one splice (`UNDO_REMOVED_MAX` in src/service/edits/file.ts). */
const FAKE_UNDO_REMOVED_MAX = TEXT_EDIT_MAX * 8;
const ACTIONS: ReadonlySet<string> = new Set(['before', 'after', 'group', 'ungroup', 'delete']);

export type FakeElementPlan = { label: string; ledger: Body; files: Record<string, string>; touched: string[]; stamps: { file: string } };

const clip = (text: string): string => (text.length > HAND_EDIT_QUOTE_MAX ? `${text.slice(0, HAND_EDIT_QUOTE_MAX - 1)}…` : text);

/** The fake pipeline's precheck and plan for op `element`: throws `fail(code, message)` like the service. */
export const planFakeElement = (entry: FakeDesign, body: Record<string, unknown>, hash: (text: string) => string, fail: FakeLane['fail']): FakeElementPlan => {
  const screen = typeof body.screen === 'string' ? body.screen : null;
  const listed = screen === null ? undefined : entry.design.screens.find((one) => one.id === screen);
  if ((entry.design.kind === 'page') !== (screen === null) || (screen !== null && listed === undefined)) return fail('bad-request', ELEMENT_BAD_EDIT_MESSAGE);
  const rel = screen === null ? ENTRY_FILE : screenFileOf(screen);
  const where = listed?.title ?? entry.design.title;
  const action = typeof body.action === 'string' && ACTIONS.has(body.action) ? (body.action as ElementAsk['action']) : null;
  const targets = Array.isArray(body.targets) ? body.targets.map(fakeTargetOf) : null;
  const move = action === 'before' || action === 'after';
  const neighbour = move ? fakeTargetOf(body.neighbour) : undefined;
  if (action === null || targets === null || targets.some((one) => one === null) || neighbour === null || move !== (body.neighbour !== undefined)) {
    return fail('bad-request', ELEMENT_BAD_EDIT_MESSAGE);
  }
  const asked = targets.flatMap((one) => (one === null ? [] : [one]));
  const first = asked[0];
  if (first === undefined) return fail('bad-request', ELEMENT_BAD_EDIT_MESSAGE);
  const text = entry.files[rel];
  if (text === undefined || body.base !== hash(text)) return fail('stale', STALE);
  const plan = planElementEdit(scanHtml(text), { action, targets: asked, ...(neighbour ? { neighbour } : {}) }, FAKE_UNDO_REMOVED_MAX, fail);
  return {
    label: `${plan.label} in ${clip(where)}`,
    ledger: { kind: 'element', screen: screen === null ? null : clip(where), element: clip(elementLabelOf(first)), action: plan.action },
    files: { [rel]: plan.text },
    touched: [rel],
    stamps: { file: hash(plan.text) },
  };
};
