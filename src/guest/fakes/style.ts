// The fake `style` op for the visual harness and the Properties panel's tests (documentation/specs/
// phase-4-library-and-canvas-technical.md AD-H1, AD-H2; WP-C5a). It runs the same shared rules the
// service runs on the fake design's text (`locateElement`, `checkValue`, `planStyleAttr`), so the
// panel sees the real refusals: the stale sentence, the script-made sentence, a value the service
// would refuse, and `system/` rules. It does not re-implement links, file gates or the write.

import { checkValue, isSafeProperty } from '../../shared/css-safe.ts';
import { ENTRY_FILE, screenFileOf } from '../../shared/design-json.ts';
import { elementLabelOf, isEditableElement, locateElement, SCRIPT_MADE_MESSAGE } from '../../shared/element-target.ts';
import { HAND_EDIT_QUOTE_MAX } from '../../shared/limits.ts';
import { scanHtml } from '../../shared/source-edit.ts';
import {
  NOT_STYLABLE_MESSAGE,
  planStyleAttr,
  styleLedgerWords,
  STYLE_NO_CHANGE_MESSAGE,
  STYLE_NOT_EXACT_MESSAGE,
  STYLE_TOO_LONG_MESSAGE,
  STYLE_UNREADABLE_MESSAGE,
  valueRefusalMessage,
} from '../../shared/style-edit.ts';
import type { ElementTarget, HandEdit, HandEditBase } from '../../shared/types.ts';
import type { FakeDesign } from '../fake-services.ts';
import { planFakeStyleRule } from './css.ts';
import type { FakeLane } from './lane.ts';

type Body = Extract<HandEdit, { kind: 'style' }> extends infer T ? Omit<T, keyof HandEditBase> : never;

const BAD_EDIT = "Design Chamber couldn't read that edit. Nothing was saved.";
const STALE = 'This file changed while you were editing. Nothing was saved.';

export type FakeStylePlan = { label: string; ledger: Body; files: Record<string, string>; touched: string[]; stamps: { file: string } };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const clip = (text: string): string => (text.length > HAND_EDIT_QUOTE_MAX ? `${text.slice(0, HAND_EDIT_QUOTE_MAX - 1)}…` : text);

/** The request's target, loosely checked (the real parser is the service's; a fake only needs the shape). Op `element`'s fake reads its targets with it too. */
export const fakeTargetOf = (value: unknown): ElementTarget | null => {
  if (!isRecord(value) || !Array.isArray(value.steps)) return null;
  const steps: ElementTarget['steps'] = [];
  for (const step of value.steps) {
    if (!isRecord(step) || typeof step.tag !== 'string' || typeof step.nth !== 'number' || typeof step.of !== 'number' || typeof step.children !== 'number') return null;
    steps.push({ tag: step.tag, nth: step.nth, of: step.of, children: step.children });
  }
  const id = value.id === null || typeof value.id === 'string' ? value.id : undefined;
  if (id === undefined || typeof value.className !== 'string' || typeof value.textHead !== 'string') return null;
  return { steps, id, className: value.className, textHead: value.textHead };
};

/** The fake pipeline's precheck for op `style`: throws `fail(code, message)` like the service. */
export const planFakeStyle = (entry: FakeDesign, body: Record<string, unknown>, hash: (text: string) => string, fail: FakeLane['fail']): FakeStylePlan => {
  const screen = typeof body.screen === 'string' ? body.screen : null;
  const listed = screen === null ? undefined : entry.design.screens.find((one) => one.id === screen);
  if ((entry.design.kind === 'page') !== (screen === null) || (screen !== null && listed === undefined)) return fail('bad-request', BAD_EDIT);
  const rel = screen === null ? ENTRY_FILE : screenFileOf(screen);
  const where = listed?.title ?? entry.design.title;
  // WP-C5b: a shared rule, with the service's own rule planner (src/guest/fakes/css.ts).
  if (isRecord(body.where)) return planFakeStyleRule(entry, body, hash, fail);
  const target = fakeTargetOf(body.target);
  const set = Array.isArray(body.set) ? body.set.filter(isRecord).map((decl) => ({ prop: String(decl.prop ?? ''), value: String(decl.value ?? '') })) : null;
  const remove = Array.isArray(body.remove) ? body.remove.map(String) : null;
  if (target === null || set === null || remove === null || set.length + remove.length === 0) return fail('bad-request', BAD_EDIT);
  const baseDir = screen === null ? '' : 'screens';
  for (const decl of set) {
    if (!isSafeProperty(decl.prop)) return fail('bad-request', BAD_EDIT);
    const check = checkValue(decl.value, baseDir);
    if (!check.ok) return fail('invalid', valueRefusalMessage(decl.prop, check.problem));
  }
  const text = entry.files[rel];
  if (text === undefined || body.base !== hash(text)) return fail('stale', STALE);
  const tree = scanHtml(text);
  const located = locateElement(tree, target);
  if (located === null) return fail('invalid', SCRIPT_MADE_MESSAGE);
  if (!isEditableElement(tree, located.index)) return fail('invalid', NOT_STYLABLE_MESSAGE);
  const plan = planStyleAttr(tree, located.index, { set, remove }, baseDir);
  if (plan === 'unreadable') return fail('invalid', STYLE_UNREADABLE_MESSAGE);
  if (plan === 'too-long') return fail('too-large', STYLE_TOO_LONG_MESSAGE);
  if (plan === 'no-change') return fail('invalid', STYLE_NO_CHANGE_MESSAGE);
  if (plan === 'not-exact') return fail('invalid', STYLE_NOT_EXACT_MESSAGE);
  const words = styleLedgerWords(plan, set);
  return {
    label: `Style updated in ${clip(where)}`,
    ledger: {
      kind: 'style',
      screen: screen === null ? null : clip(where),
      element: clip(elementLabelOf(target)),
      property: clip(words.property),
      before: clip(words.before),
      after: clip(words.after),
      count: 1,
    },
    files: { [rel]: plan.text },
    touched: [rel],
    stamps: { file: hash(plan.text) },
  };
};
