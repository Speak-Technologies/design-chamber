// The fake Link to... (op `goto`) and Replace all (op `replace-text`) for the visual harness (documentation/specs/
// phase-4-library-and-canvas-technical.md AD-H7; WP-C6). Each runs the service's own pure halves on the fake design's
// text, with the service's sentences: `locateElement`, `planGoto` and the lock rule for a link; `planReplace` (text
// nodes only, re-scanned), `planNotesReplace` and the one count check for Replace all. It does not re-implement
// links, the file caps, the undo budget or the writes; its Undo puts back the whole snapshot, as every fake op's does.

import { sha256Hex } from '../../shared/agent/ownership.ts';
import { ENTRY_FILE, screenFileOf } from '../../shared/design-json.ts';
import { elementLabelOf, locateElement, SCRIPT_MADE_MESSAGE } from '../../shared/element-target.ts';
import { DRAWINGS_FILE } from '../../shared/drawings.ts';
import { planDrawingsReplace } from '../../shared/find-drawings.ts';
import { planNotesReplace } from '../../shared/find-notes.ts';
import { FIND_MATCHES_MAX, findTextProblem, lockedBy, planReplace, selectorsOf, type FindOptions } from '../../shared/find-text.ts';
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
import { applyLayoutPatch, LAYOUT_FILE, parseLayoutText, serializeLayout } from '../../shared/layout-json.ts';
import { HAND_EDIT_QUOTE_MAX, SCREENS_MAX } from '../../shared/limits.ts';
import { MEDIA_NOT_EXACT_MESSAGE, MEDIA_UNREADABLE_MESSAGE } from '../../shared/media-edit.ts';
import { scanHtml } from '../../shared/source-edit.ts';
import { STYLE_TOO_LONG_MESSAGE } from '../../shared/style-edit.ts';
import type { HandEdit, HandEditBase } from '../../shared/types.ts';
import type { FakeDesign } from '../fake-services.ts';
import type { FakeLane } from './lane.ts';
import { fakeTargetOf } from './style.ts';

type Body = HandEdit extends infer T ? (T extends { kind: 'goto' | 'replace-text' } ? Omit<T, keyof HandEditBase> : never) : never;
export type FakeFindPlan = { label: string; detail?: string; ledger: Body; files: Record<string, string>; touched: string[]; stamps: { file?: string } };

const BAD_EDIT = "Design Chamber couldn't read that edit. Nothing was saved.";
const STALE = 'This file changed while you were editing. Nothing was saved.';
/** The service's sentences (src/service/edits/ops-goto.ts, ops-replace.ts; test/guest/fakes-find.test.ts holds them equal). */
export const FAKE_LOCKED_MESSAGE = 'This part is locked. Unlock it to change it.';
// Harness note (QA C6 round 2): one sentence covers several refusals, as in the service. FAKE_REPLACE_STALE answers a
// changed or missing file, a gone note and a count that moved, and STALE answers a missing or changed goto file. A test
// that compares the sentence alone cannot tell which refusal the fake answered: assert the cause through the setup or
// the file text.
export const FAKE_REPLACE_STALE = 'A file changed since you searched. Search again; nothing was replaced.';
const REPLACE_TOO_LONG = "That's too long to find or replace here. Ask the agent instead.";
const REPLACE_TOO_MANY = "That's more than 10,000 places. Replace on fewer screens, or ask the agent.";
const REPLACE_PLACE_GONE = "That place isn't there any more. Search again; nothing was replaced.";
const REPLACE_NOT_EXACT = "Design Chamber couldn't replace this text exactly. Nothing was replaced. Ask the agent to make this change.";
const REPLACE_FILE_TOO_LARGE = 'Replacing would make a screen too large to edit here. Nothing was replaced.';
const REPLACE_NOTE_TOO_LONG = 'Replacing would make a note longer than it can be. Nothing was replaced.';
const REPLACE_NOTE_EMPTY = "Replacing would leave a note empty. Notes can't be empty, so nothing was replaced.";
const REPLACE_DRAWINGS_UNREADABLE = "This canvas's drawings file can't be read. Nothing was replaced.";
const REPLACE_DRAWINGS_NEWER = 'These drawings were saved by a newer Design Chamber, so they are read only here. Nothing was replaced.';
const REPLACE_DRAWINGS_TOO_LARGE = 'Replacing would make the drawings file bigger than 5 MB, the most it can hold. Nothing was replaced.';
const REPLACE_DRAWING_TOO_LONG = "Replacing would make a drawing's words longer than they can be. Nothing was replaced.";
const REPLACE_DRAWING_EMPTY = 'Replacing would leave a drawn text with no words. Delete that text instead. Nothing was replaced.';
const REPLACE_DRAWING_LOCKED = 'This drawing is locked. Unlock it to change it.';
const BAD_CHARACTERS = "That text has characters that can't be saved.";

const clip = (text: string): string => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > HAND_EDIT_QUOTE_MAX ? `${line.slice(0, HAND_EDIT_QUOTE_MAX - 1)}…` : line;
};
const plural = (count: number, one: string): string => `${count.toLocaleString('en-US')} ${one}${count === 1 ? '' : 's'}`;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const layoutOf = (entry: FakeDesign): ReturnType<typeof parseLayoutText> | null => {
  const text = entry.files[LAYOUT_FILE];
  return text === undefined ? null : parseLayoutText(text);
};
const locksOf = (entry: FakeDesign, screen: string): string[] => {
  const parsed = layoutOf(entry);
  return parsed?.state === 'ok' ? (parsed.layout.locks?.elements ?? []).filter((lock) => lock.screen === screen).map((lock) => lock.anchor.selector) : [];
};

/** Op `goto` on the fake. */
export const planFakeGoto = (entry: FakeDesign, body: Record<string, unknown>, hash: (text: string) => string, fail: FakeLane['fail']): FakeFindPlan => {
  if (entry.design.kind !== 'canvas') return fail('invalid', GOTO_CANVAS_ONLY_MESSAGE);
  const screen = entry.design.screens.find((one) => one.id === body.screen);
  if (screen === undefined || !(body.to === null || typeof body.to === 'string')) return fail('bad-request', BAD_EDIT);
  const target = body.to === null ? null : entry.design.screens.find((one) => one.id === body.to);
  if (target === undefined) return fail('invalid', GOTO_TARGET_GONE_MESSAGE);
  const element = fakeTargetOf(body.target);
  if (element === null) return fail('bad-request', BAD_EDIT);
  const rel = screenFileOf(screen.id);
  const text = entry.files[rel];
  if (text === undefined || hash(text) !== body.base) return fail('stale', STALE);
  const tree = scanHtml(text);
  const located = locateElement(tree, element);
  if (located === null) return fail('invalid', SCRIPT_MADE_MESSAGE);
  if (!gotoTargetable(tree, located.index)) return fail('invalid', GOTO_NOT_LINKABLE_MESSAGE);
  if (lockedBy(selectorsOf(tree)(located.index), locksOf(entry, screen.id))) return fail('invalid', FAKE_LOCKED_MESSAGE);
  const plan = planGoto(
    tree,
    located.index,
    target === null ? null : target.id,
    rel,
    entry.design.screens.map((one) => one.id),
  );
  if (plan === 'unreadable') return fail('invalid', MEDIA_UNREADABLE_MESSAGE);
  if (plan === 'too-long') return fail('too-large', STYLE_TOO_LONG_MESSAGE);
  if (plan === 'not-exact') return fail('invalid', MEDIA_NOT_EXACT_MESSAGE);
  if (plan === 'same') return fail('invalid', GOTO_SAME_MESSAGE);
  if (plan === 'none') return fail('invalid', GOTO_NONE_MESSAGE);
  if (plan === 'agent-link') return fail('invalid', GOTO_AGENT_LINK_MESSAGE);
  const where = clip(screen.title);
  return {
    label: target === null ? `Link removed in ${where}` : `Linked to ${clip(target.title)} in ${where}`,
    ledger: { kind: 'goto', screen: where, element: clip(elementLabelOf(element)), target: target === null ? null : clip(target.title) },
    files: { [rel]: plan.text },
    touched: [rel],
    stamps: { file: hash(plan.text) },
  };
};

/** Op `replace-text` on the fake. */
export const planFakeReplace = (entry: FakeDesign, body: Record<string, unknown>, hash: (text: string) => string, fail: FakeLane['fail']): FakeFindPlan => {
  const { find, replace, matchCase, wholeWord, expectCount } = body;
  if (typeof find !== 'string' || typeof replace !== 'string' || typeof matchCase !== 'boolean' || typeof wholeWord !== 'boolean') return fail('bad-request', BAD_EDIT);
  if (typeof expectCount !== 'number' || !Number.isSafeInteger(expectCount) || expectCount < 1) return fail('bad-request', BAD_EDIT);
  for (const [text, kind] of [
    [find, 'find'],
    [replace, 'replace'],
  ] as const) {
    const problem = findTextProblem(text, kind);
    if (problem === 'long') return fail('too-large', REPLACE_TOO_LONG);
    if (problem === 'characters') return fail('bad-request', BAD_CHARACTERS);
    if (problem === 'empty') return fail('bad-request', BAD_EDIT);
  }
  // The service's request shape (ops-replace.ts `parseReplaceRequest`): exact keys, at most 122 unique files, no
  // layout.json, drawings or notes on a page, and `drawings` (walls) exactly when drawings.json is sent.
  const keys = ['op', 'files', 'find', 'replace', 'matchCase', 'wholeWord', 'expectCount', 'notes'];
  if (Object.keys(body).length !== keys.length + (Object.hasOwn(body, 'at') ? 1 : 0) + (Object.hasOwn(body, 'drawings') ? 1 : 0) || !keys.every((key) => Object.hasOwn(body, key))) return fail('bad-request', BAD_EDIT);
  const files = Array.isArray(body.files) && body.files.length <= SCREENS_MAX + 2 ? body.files : null;
  const ids = Array.isArray(body.notes) && body.notes.every((id): id is string => typeof id === 'string') ? body.notes : null;
  if (files === null || ids === null || (files.length === 0 && ids.length === 0)) return fail('bad-request', BAD_EDIT);
  const names = files.map((item) => (isRecord(item) && Object.keys(item).length === 2 ? item.file : null));
  if (new Set(names).size !== names.length) return fail('bad-request', BAD_EDIT);
  const walls = Array.isArray(body.drawings) && body.drawings.length > 0 && body.drawings.every((id): id is string => typeof id === 'string') ? body.drawings : null;
  if ((walls !== null) !== names.includes(DRAWINGS_FILE) || (walls === null && Object.hasOwn(body, 'drawings'))) return fail('bad-request', BAD_EDIT);
  if (entry.design.kind === 'page' && (names.includes(LAYOUT_FILE) || names.includes(DRAWINGS_FILE) || ids.length > 0)) return fail('bad-request', BAD_EDIT);
  // Replace one place: the same rules as the service's `parseAt` (ops-replace.ts).
  let only: number | undefined;
  if (Object.hasOwn(body, 'at')) {
    const at = body.at;
    if (!isRecord(at) || Object.keys(at).length !== 2 || typeof at.file !== 'string' || typeof at.index !== 'number') return fail('bad-request', BAD_EDIT);
    if (!Number.isSafeInteger(at.index) || at.index < 0 || at.index >= FIND_MATCHES_MAX || at.file === LAYOUT_FILE || ids.length !== 0 || expectCount !== 1) return fail('bad-request', BAD_EDIT);
    const only1 = files.length === 1 ? files[0] : undefined;
    if (!isRecord(only1) || only1.file !== at.file) return fail('bad-request', BAD_EDIT);
    only = at.index;
  }
  const options: FindOptions = { matchCase, wholeWord };
  const parsed = layoutOf(entry);
  const out: Record<string, string> = {};
  let count = 0;
  let locked = 0;
  let screens = 0;
  let drawings = 0;
  for (const item of files) {
    if (!isRecord(item) || typeof item.file !== 'string' || typeof item.base !== 'string') return fail('bad-request', BAD_EDIT);
    if (item.file === LAYOUT_FILE) {
      if (entry.files[LAYOUT_FILE] === undefined || hash(entry.files[LAYOUT_FILE]) !== item.base) return fail('stale', FAKE_REPLACE_STALE);
      continue;
    }
    if (item.file === DRAWINGS_FILE) {
      const text = entry.files[DRAWINGS_FILE];
      // The drawings routes answer the real sha256 (the view checks it), not the fake's short hash.
      if (text === undefined || sha256Hex(text) !== item.base) return fail('stale', FAKE_REPLACE_STALE);
      const plan = planDrawingsReplace(text, walls ?? [], find, replace, options, only);
      if (plan === 'missing') return fail('invalid', REPLACE_PLACE_GONE);
      if (plan === 'locked') return fail('invalid', REPLACE_DRAWING_LOCKED);
      if (plan === 'too-many') return fail('too-large', REPLACE_TOO_MANY);
      if (plan === 'too-long') return fail('too-large', REPLACE_DRAWING_TOO_LONG);
      if (plan === 'empty') return fail('invalid', REPLACE_DRAWING_EMPTY);
      if (plan === 'too-large') return fail('too-large', REPLACE_DRAWINGS_TOO_LARGE);
      if (plan === 'newer') return fail('invalid', REPLACE_DRAWINGS_NEWER);
      if (plan === 'unreadable') return fail('invalid', REPLACE_DRAWINGS_UNREADABLE);
      if (plan === 'not-exact') return fail('invalid', REPLACE_NOT_EXACT);
      drawings = plan.count;
      count += plan.count;
      locked += plan.locked;
      if (plan.count > 0) out[DRAWINGS_FILE] = plan.text;
      continue;
    }
    const listed = entry.design.kind === 'page' ? item.file === ENTRY_FILE : entry.design.screens.some((one) => screenFileOf(one.id) === item.file);
    if (!listed) return fail('bad-request', BAD_EDIT);
    const text = entry.files[item.file];
    if (text === undefined || hash(text) !== item.base) return fail('stale', FAKE_REPLACE_STALE);
    const screenId = item.file.startsWith('screens/') ? item.file.slice('screens/'.length, -'.html'.length) : null;
    const plan = planReplace(text, find, replace, options, screenId === null ? [] : locksOf(entry, screenId), only);
    if (plan === 'missing') return fail('invalid', REPLACE_PLACE_GONE);
    if (plan === 'locked') return fail('invalid', FAKE_LOCKED_MESSAGE);
    if (plan === 'too-many') return fail('too-large', REPLACE_TOO_MANY);
    if (plan === 'too-large') return fail('too-large', REPLACE_FILE_TOO_LARGE);
    if (plan === 'not-exact') return fail('invalid', REPLACE_NOT_EXACT);
    count += plan.count;
    locked += plan.locked;
    if (plan.count === 0) continue;
    screens += 1;
    out[item.file] = plan.text;
  }
  if (ids.length > 0) {
    if (entry.design.kind !== 'canvas') return fail('bad-request', BAD_EDIT);
    const layout = parsed?.state === 'ok' ? parsed : null;
    const notes = planNotesReplace(layout?.raw ?? null, layout?.layout ?? null, entry.design.notes ?? [], ids, find, replace, options, count);
    if (notes === 'gone') return fail('stale', FAKE_REPLACE_STALE);
    if (notes === 'too-many') return fail('too-large', REPLACE_TOO_MANY);
    if (notes === 'too-long') return fail('too-large', REPLACE_NOTE_TOO_LONG);
    if (notes === 'empty') return fail('invalid', REPLACE_NOTE_EMPTY);
    if (notes === 'characters') return fail('bad-request', BAD_CHARACTERS);
    count += notes.count;
    if (notes.ops.length > 0) out[LAYOUT_FILE] = serializeLayout(applyLayoutPatch(layout?.raw ?? null, notes.ops).raw);
  }
  if (count !== expectCount) return fail('stale', FAKE_REPLACE_STALE);
  return {
    label: `Replaced "${clip(find)}" with "${clip(replace)}" in ${plural(count, 'place')}`,
    ...(locked > 0 ? { detail: `${plural(locked, 'place')} in locked parts ${locked === 1 ? 'was' : 'were'} left as ${locked === 1 ? 'it was' : 'they were'}.` } : {}),
    ledger: { kind: 'replace-text', find: clip(find), replace: clip(replace), count, screens, ...(drawings > 0 ? { drawings } : {}) },
    files: out,
    touched: Object.keys(out).sort(),
    stamps: {},
  };
};
