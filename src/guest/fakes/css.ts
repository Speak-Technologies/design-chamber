// The fake shared-rule edits and Code panel Save for the visual harness and the Layers and Code panels' tests
// (documentation/specs/phase-4-library-and-canvas-technical.md AD-H2, AD-H4; WP-C5b). It runs the service's own
// shared rules on the fake design's text (`stylesheetRefusal`, `parseDeclarations`, `planRuleEdit`,
// `planStyleAttr`, `locateElement`), with the service's sentences, so the panels see the real refusals: the
// stale sentence, a system or tokens file, an unreadable or nested rule, a typed line the service would refuse.
// It does not re-implement links, file gates or the write.

import {
  declarationChanges,
  IMPORTS_MESSAGE,
  planRuleEdit,
  RULE_NESTED_MESSAGE,
  RULE_NOT_EXACT_MESSAGE,
  RULE_NOT_FOUND_MESSAGE,
  RULE_TOO_LONG_MESSAGE,
  RULE_UNREADABLE_MESSAGE,
  STYLESHEET_UNREADABLE_MESSAGE,
  stylesheetRefusal,
  type RuleChange,
} from '../../shared/css-edit.ts';
import { checkValue, isSafeProperty, parseDeclarations, type CssDeclaration } from '../../shared/css-safe.ts';
import { ENTRY_FILE, screenFileOf } from '../../shared/design-json.ts';
import { elementLabelOf, isEditableElement, locateElement, SCRIPT_MADE_MESSAGE } from '../../shared/element-target.ts';
import { CSS_EDIT_TEXT_MAX, HAND_EDIT_QUOTE_MAX } from '../../shared/limits.ts';
import { scanHtml } from '../../shared/source-edit.ts';
import { NOT_STYLABLE_MESSAGE, planStyleAttr, STYLE_NO_CHANGE_MESSAGE, STYLE_NOT_EXACT_MESSAGE, STYLE_TOO_LONG_MESSAGE, STYLE_UNREADABLE_MESSAGE, STYLE_UNSET_WORDS, valueRefusalMessage } from '../../shared/style-edit.ts';
import type { HandEdit, HandEditBase } from '../../shared/types.ts';
import type { FakeDesign } from '../fake-services.ts';
import type { FakeLane } from './lane.ts';
import { fakeTargetOf, type FakeStylePlan } from './style.ts';

type Body = Extract<HandEdit, { kind: 'style' }> extends infer T ? Omit<T, keyof HandEditBase> : never;

const BAD_EDIT = "Design Chamber couldn't read that edit. Nothing was saved.";
const STALE = 'This file changed while you were editing. Nothing was saved.';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const clip = (text: string): string => (text.length > HAND_EDIT_QUOTE_MAX ? `${text.slice(0, HAND_EDIT_QUOTE_MAX - 1)}…` : text);
const folderOf = (rel: string): string => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');

const wordsOf = (changes: readonly { prop: string; before: string; after: string }[]): { property: string; before: string; after: string } => {
  const shown = (value: string): string => (value === '' ? STYLE_UNSET_WORDS : value);
  return { property: changes.map((one) => one.prop).join(', '), before: changes.map((one) => shown(one.before)).join('; '), after: changes.map((one) => shown(one.after)).join('; ') };
};

type Artboard = { rel: string; where: string; screen: string | null };

const artboardOf = (entry: FakeDesign, body: Record<string, unknown>, fail: FakeLane['fail']): Artboard => {
  const screen = typeof body.screen === 'string' ? body.screen : null;
  const listed = screen === null ? undefined : entry.design.screens.find((one) => one.id === screen);
  if ((entry.design.kind === 'page') !== (screen === null) || (screen !== null && listed === undefined)) return fail('bad-request', BAD_EDIT);
  return { rel: screen === null ? ENTRY_FILE : screenFileOf(screen), where: listed?.title ?? entry.design.title, screen };
};

/** A rule `where` from a request, loosely checked (the service's parser is strict). */
const whereOf = (value: unknown): { file: string; base: string; selector: string; index: number } | null =>
  isRecord(value) && typeof value.file === 'string' && typeof value.base === 'string' && typeof value.selector === 'string' && typeof value.index === 'number'
    ? { file: value.file, base: value.base, selector: value.selector, index: value.index }
    : null;

/** A rule edit on the fake's files: the artboard's own `<style>` blocks or a design stylesheet, never system/ or tokens.css. */
export const planFakeRule = (entry: FakeDesign, body: Record<string, unknown>, change: RuleChange, hash: (text: string) => string, fail: FakeLane['fail']): FakeStylePlan => {
  const artboard = artboardOf(entry, body, fail);
  const where = whereOf(body.where);
  if (where === null) return fail('bad-request', BAD_EDIT);
  const own = where.file === artboard.rel;
  if (!own) {
    const refusal = stylesheetRefusal(where.file);
    if (refusal !== null) return fail('invalid', refusal);
  }
  if (own && where.base !== body.base) return fail('stale', STALE);
  const text = entry.files[where.file];
  if (text === undefined || hash(text) !== where.base) return fail('stale', STALE);
  const plan = planRuleEdit(text, own ? 'html' : 'css', where.selector, where.index, change, folderOf(where.file));
  if (plan === 'unreadable-file') return fail('invalid', STYLESHEET_UNREADABLE_MESSAGE);
  if (plan === 'imports') return fail('invalid', IMPORTS_MESSAGE);
  if (plan === 'not-found') return fail('stale', RULE_NOT_FOUND_MESSAGE);
  if (plan === 'nested') return fail('invalid', RULE_NESTED_MESSAGE);
  if (plan === 'unreadable') return fail('invalid', RULE_UNREADABLE_MESSAGE);
  if (plan === 'too-long') return fail('too-large', RULE_TOO_LONG_MESSAGE);
  if (plan === 'no-change') return fail('invalid', STYLE_NO_CHANGE_MESSAGE);
  if (plan === 'not-exact') return fail('invalid', RULE_NOT_EXACT_MESSAGE);
  const changes = 'replace' in change
    ? declarationChanges(plan.before, plan.after)
    : plan.before.map((one) => ({ prop: one.prop, before: one.value, after: plan.after.filter((decl) => decl.prop === one.prop).at(-1)?.value ?? '' }));
  const words = wordsOf(changes);
  const fileWords = own ? artboard.where : where.file;
  const ledger: Body = {
    kind: 'style',
    screen: artboard.screen === null ? null : clip(artboard.where),
    element: clip(`the rule ${plan.rule.selector} in ${fileWords}`),
    property: clip(words.property),
    before: clip(words.before),
    after: clip(words.after),
    count: 1,
  };
  return { label: `Style rule updated in ${clip(fileWords)}`, ledger, files: { [where.file]: plan.text }, touched: [where.file], stamps: { file: hash(plan.text) } };
};

/** Op `style` with a rule `where`: the values checked against the stylesheet's folder, then the rule edit. */
export const planFakeStyleRule = (entry: FakeDesign, body: Record<string, unknown>, hash: (text: string) => string, fail: FakeLane['fail']): FakeStylePlan => {
  const where = whereOf(body.where);
  const artboard = artboardOf(entry, body, fail);
  if (where === null || !Array.isArray(body.set) || !Array.isArray(body.remove)) return fail('bad-request', BAD_EDIT);
  const refusal = where.file === artboard.rel ? null : stylesheetRefusal(where.file);
  if (refusal !== null) return fail('invalid', refusal);
  const set: CssDeclaration[] = body.set.filter(isRecord).map((decl) => ({ prop: String(decl.prop ?? ''), value: String(decl.value ?? '') }));
  const remove = body.remove.map(String);
  for (const decl of set) {
    if (!isSafeProperty(decl.prop)) return fail('bad-request', BAD_EDIT);
    const check = checkValue(decl.value, folderOf(where.file));
    if (!check.ok) return fail('invalid', valueRefusalMessage(decl.prop, check.problem));
  }
  return planFakeRule(entry, body, { set, remove }, hash, fail);
};

/** Op `css` (the Code panel's Save) on the fake: own style or a rule, the typed text read as the service reads it. */
export const planFakeCss = (entry: FakeDesign, body: Record<string, unknown>, hash: (text: string) => string, fail: FakeLane['fail']): FakeStylePlan => {
  const artboard = artboardOf(entry, body, fail);
  if (typeof body.text !== 'string' || typeof body.base !== 'string') return fail('bad-request', BAD_EDIT);
  if (body.text.length > CSS_EDIT_TEXT_MAX) return fail('too-large', RULE_TOO_LONG_MESSAGE);
  if (body.where !== 'own') {
    const where = whereOf(body.where);
    if (where === null) return fail('bad-request', BAD_EDIT);
    const parsed = parseDeclarations(body.text, folderOf(where.file === artboard.rel ? artboard.rel : where.file));
    if (!parsed.ok) return fail('invalid', parsed.sentence);
    return planFakeRule(entry, body, { replace: parsed.decls }, hash, fail);
  }
  const parsed = parseDeclarations(body.text, folderOf(artboard.rel));
  if (!parsed.ok) return fail('invalid', parsed.sentence);
  const target = fakeTargetOf(body.target);
  if (target === null) return fail('bad-request', BAD_EDIT);
  const text = entry.files[artboard.rel];
  if (text === undefined || hash(text) !== body.base) return fail('stale', STALE);
  const tree = scanHtml(text);
  const located = locateElement(tree, target);
  if (located === null) return fail('invalid', SCRIPT_MADE_MESSAGE);
  if (!isEditableElement(tree, located.index)) return fail('invalid', NOT_STYLABLE_MESSAGE);
  const plan = planStyleAttr(tree, located.index, { set: parsed.decls, remove: [], replace: true }, folderOf(artboard.rel));
  if (plan === 'unreadable') return fail('invalid', STYLE_UNREADABLE_MESSAGE);
  if (plan === 'too-long') return fail('too-large', STYLE_TOO_LONG_MESSAGE);
  if (plan === 'no-change') return fail('invalid', STYLE_NO_CHANGE_MESSAGE);
  if (plan === 'not-exact') return fail('invalid', STYLE_NOT_EXACT_MESSAGE);
  const words = wordsOf(declarationChanges(plan.before, plan.after));
  const ledger: Body = {
    kind: 'style',
    screen: artboard.screen === null ? null : clip(artboard.where),
    element: clip(elementLabelOf(target)),
    property: clip(words.property),
    before: clip(words.before),
    after: clip(words.after),
    count: 1,
  };
  return { label: `Style updated in ${clip(artboard.where)}`, ledger, files: { [artboard.rel]: plan.text }, touched: [artboard.rel], stamps: { file: hash(plan.text) } };
};
