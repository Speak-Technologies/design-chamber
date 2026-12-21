// The Code panel's rules (WP-C5b UI; documentation/specs/phase-4-c5b-ui-contract.md, AD-H2, AD-H4): which pieces of CSS sit
// behind the selected part (its own style, then each rule the frame says applies), which of them can be typed into and why a
// piece can't, the text to show for each, what a preview of typed text may put on the part, the one `css` request Save sends, and
// how a refusal reads. Pure: the files are given in (`FileRead`), nothing is fetched here. The frame's report is advice that only
// fills the panel; every write is planned from the file by the service.

import { parseDeclarations } from '../../shared/css-safe.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import {
  type CssRule,
  findRule,
  IMPORTS_MESSAGE,
  listRules,
  readDeclarations,
  RULE_NESTED_MESSAGE,
  RULE_UNREADABLE_MESSAGE,
  ruleIndexFor,
  STYLESHEET_UNREADABLE_MESSAGE,
  stylesheetRefusal,
} from '../../shared/css-edit.ts';
import type { EditRequest } from '../../shared/api.ts';
import type { InspectReport, StyleDecl } from '../../shared/bridge-protocol.ts';
import { CSS_EDIT_TEXT_MAX, HOST_CLIPBOARD_MAX } from '../../shared/limits.ts';
import { previewDeclsOf } from '../../shared/style-edit.ts';
import type { ElementTarget } from '../../shared/types.ts';
import { curlyApostrophes } from './format.ts';
import { STALE_TEXT } from './edit-text-model.ts';

export const CODE_COPY = {
  title: 'Code',
  ownTitle: 'This part’s own style',
  ownHint: 'The style written on this part. One declaration a line.',
  pick: 'Pick a part on the board to see its CSS.',
  loading: 'Reading the CSS…',
  noRules: 'No other rule styles this part. Its own style is above.',
  save: 'Save',
  revert: 'Revert',
  saved: 'Saved.',
  noChange: 'Change the text to save it.',
  saving: 'Saving…',
  tabHint: 'Press Esc, then Tab, to leave the box.',
  previewHint: 'The preview shows on the selected part only. Nothing is saved until you press Save.',
  phone: 'The Code panel is read only on a phone.',
  viewing: 'You’re viewing an old version.',
  shared: (count: number): string => `Saving changes all ${count} parts that share this rule.`,
  tooLong: `This is over ${CSS_EDIT_TEXT_MAX.toLocaleString('en-US')} characters. Shorten it to save.`,
  noAnswer: 'The design didn’t answer. Click the part again.',
  fileFailed: 'Couldn’t read this stylesheet. Check that Design Chamber is running and try again.',
  looseRule: 'This rule can’t be matched to one place in the file (another rule has the same properties), so it is shown read only.',
  lockedSentence: 'This part is locked. Unlock it to change it.',
  noServiceText: 'Couldn’t save your change. Check that Design Chamber is running and try again. Your text is still here.',
} as const;

/** What the Code panel reads of one file: its text and hash, or why it can't be read. */
export type FileRead = { ok: true; text: string; sha256: string } | { ok: false; sentence: string };

export type CodeWhere = 'own' | { file: string; base: string; selector: string; index: number };

/** One piece of CSS behind the part. `editable`: its text can be typed into; otherwise `reason` says why not. */
export type CodePiece = {
  id: string;
  title: string;
  /** Where it lives, in words: "This screen", "css/site.css". */
  place: string;
  /** The selector of a rule; '' for the own style. */
  selector: string;
  /** How many parts share it (rules only), or null. */
  shared: number | null;
  /** The declarations as lines to edit, `prop: value;` each. */
  text: string;
  editable: boolean;
  reason: string | null;
  where: CodeWhere | null;
  /** The `@media` and similar around the rule, shown as words. */
  context: string[];
  /**
   * What a draft typed here belongs to, proven from the file alone (`identityOf`): null when the file can't say. A draft follows a
   * piece only to a piece with the very same identity.
   */
  identity: string | null;
};

const lineOf = (decl: { prop: string; value: string }): string => `${decl.prop}: ${decl.value};`;

/** Declarations as the editor's text. */
export const textOfDeclarations = (decls: readonly { prop: string; value: string }[]): string => decls.map(lineOf).join('\n');

export type CodeInput = {
  report: InspectReport;
  /** The screen file (`screens/home.html`, or `index.html`), its text and hash, and the part's own style (null when the file can't say). */
  screen: { rel: string; title: string; read: FileRead };
  own: { decls: readonly { prop: string; value: string }[]; blocked: string | null } | null;
  /** Stylesheets the report named, by design-relative path; absent when not asked yet or not asked. */
  files: ReadonlyMap<string, FileRead>;
  locked: boolean;
  /** A phone or an old version: nothing can be typed. */
  readOnly: string | null;
};

const shownSentence = (text: string): string => curlyApostrophes(text);

/**
 * One rule's identity, from the file alone: the file, the selector, the rule's place among the rules of that selector, and the
 * written text (and the `@media` around it) of EVERY rule of that selector in the file, in order. Save names a rule by its selector
 * and place, so a draft may only stay on a rule while all of that is unchanged: a rule of the selector added, removed, moved or
 * rewritten anywhere in the file changes the identity, and the draft goes stale instead of landing in another rule.
 */
export const identityOf = (input: { rel: string; text: string; rules: readonly CssRule[]; rule: CssRule }): string => {
  const family = input.rules
    .filter((one) => one.selector === input.rule.selector)
    .map((one) => `${one.context.join(' ')}{${input.text.slice(one.open + 1, one.close)}}${one.nested ? '+' : ''}`);
  return ['rule', input.rel, input.rule.selector, String(input.rule.index), ...family].join('\u0000');
};

/** The own style's identity: the screen file, the part the frame named, and the style as written. */
const ownIdentityOf = (rel: string, target: ElementTarget, text: string): string => ['own', rel, JSON.stringify(target), text].join('\u0000');

/** The stylesheet files a report's rules came from that this panel needs to read (a rule edit's own files only). */
export const filesToRead = (report: InspectReport): string[] => {
  const out: string[] = [];
  for (const rule of report.rules) if (rule.src !== null && stylesheetRefusal(rule.src) === null && !out.includes(rule.src)) out.push(rule.src);
  return out;
};

const rulePiece = (rule: InspectReport['rules'][number], input: CodeInput, same: number): CodePiece => {
  // The id names the rule by its file, its selector and its place among the part's rules of that selector, NOT its place in the
  // frame's list: a rule the agent adds for the same part must not turn a draft typed for one rule into another rule's text.
  const base = { id: `rule:${rule.src ?? ''}|${rule.selectorText}|${same}`, selector: rule.selectorText, shared: rule.matches > 1 ? rule.matches : null, context: [] as string[], identity: null };
  const lock = input.readOnly ?? (input.locked ? CODE_COPY.lockedSentence : null);
  const readonly = (place: string, text: string, reason: string, context: string[] = []): CodePiece => ({
    ...base,
    title: stripDisplayControls(rule.selectorText),
    place: stripDisplayControls(place),
    text,
    editable: false,
    reason: shownSentence(reason),
    where: null,
    context,
  });
  // The frame's own copy of the rule's text, for a rule the file can't give.
  const framed = (): string => {
    const decls = readDeclarations(rule.declarations, true);
    return decls === null ? rule.declarations : textOfDeclarations(decls);
  };
  const fromScreen = rule.src === null;
  const refusal = rule.src === null ? null : stylesheetRefusal(rule.src);
  const place = fromScreen ? input.screen.title : (rule.src ?? 'Another stylesheet');
  if (refusal !== null) return readonly(place, framed(), refusal);
  const file: FileRead | undefined = fromScreen ? input.screen.read : input.files.get(rule.src ?? '');
  const rel = fromScreen ? input.screen.rel : (rule.src ?? '');
  if (file === undefined) return readonly(place, framed(), CODE_COPY.loading);
  if (!file.ok) return readonly(place, framed(), file.sentence);
  const kind = fromScreen ? 'html' : 'css';
  const rules = listRules(file.text, kind);
  if (rules === null) return readonly(place, framed(), STYLESHEET_UNREADABLE_MESSAGE);
  const props = (readDeclarations(rule.declarations, true) ?? []).map((decl) => decl.prop);
  const index = ruleIndexFor(file.text, kind, rule.selectorText, props);
  if (index === null) {
    // An @import of a design file makes a rule's place in the preview differ from its place in the file: say that, not "can't match".
    const imports = /@import\b/i.test(file.text);
    return readonly(place, framed(), imports ? IMPORTS_MESSAGE : CODE_COPY.looseRule);
  }
  const found = findRule(rules, rule.selectorText, index);
  if (found === null) return readonly(place, framed(), CODE_COPY.looseRule);
  const context = found.context.map(stripDisplayControls);
  if (found.nested) return readonly(place, framed(), RULE_NESTED_MESSAGE, context);
  const decls = readDeclarations(file.text.slice(found.open + 1, found.close));
  if (decls === null) return readonly(place, framed(), RULE_UNREADABLE_MESSAGE, context);
  return {
    ...base,
    title: stripDisplayControls(found.selector),
    place: stripDisplayControls(place),
    text: textOfDeclarations(decls),
    editable: lock === null,
    reason: lock === null ? null : shownSentence(lock),
    where: { file: rel, base: file.sha256, selector: found.selector, index: found.index },
    context,
    identity: identityOf({ rel, text: file.text, rules, rule: found }),
  };
};

/** Every piece the panel lists for a part, in order: its own style, then each rule. */
export const piecesOf = (input: CodeInput): CodePiece[] => {
  const lock = input.readOnly ?? (input.locked ? CODE_COPY.lockedSentence : null);
  const own: CodePiece = (() => {
    const base = { id: 'own', title: CODE_COPY.ownTitle, place: stripDisplayControls(input.screen.title), selector: '', shared: null, context: [] as string[], identity: null };
    if (input.own === null || !input.screen.read.ok) {
      const reason = input.screen.read.ok ? CODE_COPY.noAnswer : input.screen.read.sentence;
      return { ...base, text: input.report.ownStyle, editable: false, reason: shownSentence(reason), where: null };
    }
    if (input.own.blocked !== null) return { ...base, text: input.report.ownStyle, editable: false, reason: shownSentence(input.own.blocked), where: null };
    const text = textOfDeclarations(input.own.decls);
    return { ...base, text, editable: lock === null, reason: lock === null ? null : shownSentence(lock), where: 'own' as const, identity: ownIdentityOf(input.screen.rel, input.report.target, text) };
  })();
  const seen = new Map<string, number>();
  return [
    own,
    ...input.report.rules.map((rule) => {
      const key = `${rule.src ?? ''}|${rule.selectorText}`;
      const same = seen.get(key) ?? 0;
      seen.set(key, same + 1);
      return rulePiece(rule, input, same);
    }),
  ];
};

/**
 * After the file is read again: does the text box take the file's text? A fresh read always does. A read that keeps what is typed
 * does only when nothing is typed for that piece and the file's text changed under it (an Undo, the agent): otherwise the box
 * would show the old text, and the next keystroke plus Save would write it over the new one.
 */
export const boxResets = (input: { keep: boolean; hasDraft: boolean; before: string | null; after: string | null }): boolean => {
  if (!input.keep) return true;
  if (input.hasDraft || input.before === null || input.after === null) return false;
  return input.before !== input.after;
};

/**
 * Drafts after the files were read again. Each draft remembers the identity of the piece it was typed over (`identityOf`). It stays
 * on, or follows to, the ONE editable piece that has that very identity, so it is only ever saved into the rule it was typed for
 * as that rule still is. Anything else (the rule rewritten, removed or renamed, a rule of its selector added, removed or moved in
 * that file, two pieces with the identity) can't be proven, so the draft is `stale`: Save is refused, and Reload and try again
 * gives the text back to the user to copy (`leftoverOf`); it is never put on another piece.
 */
export type DraftPlan = { moves: { from: string; to: string }[]; stale: string[] };
export const reconcileDrafts = (input: { drafts: ReadonlyMap<string, string>; after: readonly CodePiece[] }): DraftPlan => {
  const moves: DraftPlan['moves'] = [];
  const stale: string[] = [];
  for (const [id, identity] of input.drafts) {
    const found = input.after.filter((piece) => piece.editable && piece.identity !== null && piece.identity === identity);
    const one = found.length === 1 ? found[0] : undefined;
    if (one === undefined) stale.push(id);
    else if (one.id !== id) moves.push({ from: id, to: one.id });
  }
  return { moves, stale };
};

/** Typed text the panel could not keep on its rule, given back to the user: all of it, to read and copy. */
export type Leftover = { text: string; sentence: string; copy: boolean };

export const LEFTOVER_COPY = {
  title: 'Your text',
  changed: 'The rule you were editing changed, so your text wasn’t saved. Copy it if you still need it.',
  otherPart: 'Your text for the part you had open wasn’t saved. Copy it if you still need it.',
  tooLong: `It’s over ${HOST_CLIPBOARD_MAX.toLocaleString('en-US')} characters, too long to copy in one go: select it in the box and copy it by hand.`,
  copy: 'Copy',
  copied: 'Copied.',
  copyFailed: 'Couldn’t reach the clipboard. Select the text in the box and copy it by hand.',
  dismiss: 'Dismiss',
} as const;

/**
 * The leftover after drafts were let go: each draft's text (the ones that differ from what they were typed over), under a CSS
 * comment naming its piece when there is more than one, added after what was already there. Nothing is cut: past the clipboard's
 * limit the box still holds all of it and the sentence says to copy it by hand. Null when nothing was typed.
 */
export const leftoverOf = (input: { drafts: readonly { label: string; text: string }[]; before: Leftover | null; why: 'changed' | 'otherPart' }): Leftover | null => {
  const kept = input.drafts.filter((one) => one.text.trim() !== '');
  if (kept.length === 0) return input.before;
  const many = kept.length > 1 || input.before !== null;
  const added = kept.map((one) => (many ? `/* ${one.label.replace(/\*\//g, '* /')} */\n${one.text}` : one.text)).join('\n\n');
  const text = input.before === null ? added : `${input.before.text}\n\n${added}`;
  const copy = text.length <= HOST_CLIPBOARD_MAX;
  return { text, copy, sentence: copy ? LEFTOVER_COPY[input.why] : `${LEFTOVER_COPY[input.why]} ${LEFTOVER_COPY.tooLong}` };
};

// ---------------------------------------------------------------- typing

export type TextCheck =
  | { ok: true; decls: { prop: string; value: string }[]; same: boolean }
  | { ok: false; line: number; sentence: string };

/** The typed text read the way Save reads it (strictly, naming a line), and whether it is the text it started as. */
export const checkText = (text: string, original: string, baseDir: string): TextCheck => {
  if (text.length > CSS_EDIT_TEXT_MAX) return { ok: false, line: 1, sentence: CODE_COPY.tooLong };
  const parsed = parseDeclarations(text, baseDir);
  if (!parsed.ok) return { ok: false, line: parsed.line, sentence: shownSentence(parsed.sentence) };
  return { ok: true, decls: parsed.decls, same: text.replace(/\r\n/g, '\n').trimEnd() === original.replace(/\r\n/g, '\n').trimEnd() };
};

/** What a preview puts on the selected part: the typed declarations that pass the same checks, or nothing. */
export const previewOfText = (text: string, baseDir: string): StyleDecl[] => {
  const parsed = parseDeclarations(text, baseDir);
  if (!parsed.ok) return [];
  const checked = previewDeclsOf(parsed.decls, baseDir);
  return checked.ok ? checked.decls : [];
};

/** How many lines the editor's gutter numbers. */
export const lineCount = (text: string): number => Math.max(1, text.split('\n').length);

/** The line (1-based) a caret offset is on. */
export const lineAt = (text: string, offset: number): number => text.slice(0, Math.max(0, offset)).split('\n').length;

// ---------------------------------------------------------------- Tab, without a keyboard trap

export const TAB_SPACES = '  ';
export type TabState = { leaveNext: boolean };
export type TabAction = { insert: boolean; state: TabState };

/**
 * Tab in the editor puts two spaces in; Esc, then the next Tab, leaves the box (a keyboard user is never trapped), and Shift+Tab
 * always leaves. Any other key forgets the Esc.
 */
export const tabAction = (state: TabState, key: string, shift: boolean): TabAction => {
  if (key === 'Escape') return { insert: false, state: { leaveNext: true } };
  if (key === 'Tab') return { insert: !shift && !state.leaveNext, state: { leaveNext: false } };
  if (key === 'Shift' || key === 'Control' || key === 'Alt' || key === 'Meta') return { insert: false, state };
  return { insert: false, state: { leaveNext: false } };
};

// ---------------------------------------------------------------- Save

/** The one `css` op Save sends: the whole text replaces the own style or the rule's declarations. */
export const saveRequestOf = (input: { screen: string | null; base: string; target: ElementTarget; where: CodeWhere; text: string }): Extract<EditRequest, { op: 'css' }> => ({
  op: 'css',
  screen: input.screen,
  base: input.base,
  target: input.target,
  where: input.where === 'own' ? 'own' : { ...input.where },
  text: input.text,
});

export type CodeRefusal = { text: string; stale: boolean; line: number | null };

const LINE_PREFIX = /^Line (\d+):/;

/** A refused or failed Save: the service's own sentence when it has one, the line it names, and whether a reload helps. */
export const codeRefusalOf = (error: { code: string; message: string }): CodeRefusal => {
  const line = LINE_PREFIX.exec(error.message);
  const lineNumber = line === null ? null : Number(line[1]);
  if (error.code === 'stale') {
    // A rule that moved says so in its own words; a changed file says the plain one.
    const rule = /style rule/.test(error.message);
    return { text: shownSentence(rule ? error.message : STALE_TEXT), stale: true, line: null };
  }
  const known = new Set(['bad-request', 'bad-path', 'not-found', 'conflict', 'too-large', 'invalid', 'internal']);
  if (known.has(error.code) && error.message.trim() !== '') return { text: shownSentence(`${error.message}${error.code === 'internal' ? ' Your text is still here.' : ''}`), stale: false, line: lineNumber };
  return { text: CODE_COPY.noServiceText, stale: false, line: null };
};

export type SaveState = { disabled: boolean; reason: string | null };

/** Whether Save can be pressed, and when it can't, the words for why. */
export const saveStateOf = (input: { check: TextCheck; busy: boolean; editable: boolean }): SaveState => {
  if (!input.editable) return { disabled: true, reason: null };
  if (input.busy) return { disabled: true, reason: CODE_COPY.saving };
  if (!input.check.ok) return { disabled: true, reason: input.check.sentence };
  if (input.check.same) return { disabled: true, reason: CODE_COPY.noChange };
  return { disabled: false, reason: null };
};
