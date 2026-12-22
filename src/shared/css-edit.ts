// Shared style rules edited by hand (documentation/specs/phase-4-library-and-canvas-technical.md AD-H2, AD-H4,
// §J.2 T1, T3, T4, T7, T9; WP-C5b). Pure, no Node imports: the service plans the write from the file's bytes,
// the page lists a file's rules for the Code panel with the same reader, and the harness fake runs both.
//
// The reader is a tolerant CSS tokenizer in the spirit of `token-edit.ts`: comments, strings, escapes, the
// `<!--` and `-->` a `<style>` may hold, grouping at-rules (`@media`, `@supports`, `@layer`, `@container` and
// the like, read inside) and every other at-rule (`@font-face`, `@keyframes`, `@import;`, skipped whole). A
// rule is found by its normalised selector and its place among the rules with that same selector in the file
// (in a screen file, across its `<style>` blocks in order). Anything it can't read with certainty (an
// unclosed comment, string or block, a stray `}`, a `;` before a rule's `{`, nesting past 16) makes the whole
// file unreadable, so nothing is written on a guess.
//
// Only a rule's declarations are ever written, never its selector, never another rule, never an at-rule. Every
// value Design Chamber adds passes `checkValue` (no `{ } ; < > @ \ !`, no comment, `url()` only inside the
// design, no script words), so a value can't close the rule, open another, leave the `<style>` element, pull
// in a file from the web or run script. Declarations the agent wrote and the edit leaves alone are kept as
// written. The result is read again before anything is planned: the same bytes outside the rule's body, the
// same rules with the same selectors in the same order, the same element tree in a screen file, and the
// edited rule reading back as exactly the planned declarations.

import { checkValue, isSafeProperty, propertyKey, type CssDeclaration } from './css-safe.ts';
import { elementTreeOf, sameElementTree } from './element-edit.ts';
import { CSS_EDIT_TEXT_MAX, CSS_PROPERTY_PATTERN } from './limits.ts';
import { decodeAttrValue, scanHtml, startTagAttributes, type Range, type ScanTree } from './source-edit.ts';
import { SYSTEM_FILE_MESSAGE } from './style-edit.ts';

// ---- sentences (the service, the fake and the panel use the same words) ----

export const RULE_NOT_FOUND_MESSAGE = "This style rule isn't in the file any more, or it changed. Reload and try again.";
export const RULE_NESTED_MESSAGE = 'This style rule has other rules inside it, so it can only be changed by the agent.';
export const RULE_UNREADABLE_MESSAGE = "This style rule can't be read safely, so it can't be changed here. Ask the agent.";
export const STYLESHEET_UNREADABLE_MESSAGE = "This stylesheet can't be read safely, so its rules can't be changed here. Ask the agent.";
export const RULE_TOO_LONG_MESSAGE = 'This style rule is too long to change here. Ask the agent.';
export const RULE_NOT_EXACT_MESSAGE = "Design Chamber couldn't write this rule exactly. Nothing was saved.";
export const STYLESHEET_NOT_ALLOWED_MESSAGE = "This file can't be changed here. Only the design's own stylesheets can.";
export const TOKENS_FILE_MESSAGE = 'Change tokens in Tweaks.';
/**
 * A stylesheet (or a screen's `<style>` blocks) that `@import`s a file of the design: the preview inlines that file's
 * rules into the same sheet, so the place of a rule the frame reports is not its place in this file.
 */
export const IMPORTS_MESSAGE = "This stylesheet brings in another one, so its rules can't be changed here. Ask the agent.";

/** Grouping at-rules: their blocks hold ordinary rules, read like the top level. */
const GROUPING_AT_RULES: ReadonlySet<string> = new Set(['media', 'supports', 'layer', 'container', 'scope', 'starting-style', 'document', '-moz-document']);

/** Grouping at-rules inside each other past this make the file unreadable. */
export const CSS_NESTING_MAX = 16;
/** Rules one file may hold for the reader; past it the file is unreadable (a 2 MB file of tiny rules is far below). */
export const CSS_RULES_MAX = 50_000;

/** One rule of a stylesheet as the reader finds it. Offsets index the whole file's text. */
export type CssRule = {
  /** `normaliseSelector` of the rule's prelude. */
  selector: string;
  /** The raw prelude, from its first character to the `{`. */
  prelude: Range;
  /** The `{` and the matching `}`. */
  open: number;
  close: number;
  /** Its place among the rules with the same `selector` in this file, from 0. */
  index: number;
  /** The grouping at-rules around it, outermost first, each as `@name prelude` with white space collapsed. */
  context: string[];
  /** Its block holds another block (CSS nesting): listed, never written. */
  nested: boolean;
};

const isWs = (char: string): boolean => char === ' ' || char === '\t' || char === '\n' || char === '\r' || char === '\f';

/** A string's end (just past its closing quote) from the opening quote at `at`; -1 when it runs past `to` or a raw line break ends it. */
const stringEnd = (text: string, at: number, to: number): number => {
  const quote = text.charAt(at);
  for (let i = at + 1; i < to; i += 1) {
    const char = text.charAt(i);
    if (char === '\\') {
      i += 1;
      continue;
    }
    if (char === '\n' || char === '\r' || char === '\f') return -1;
    if (char === quote) return i + 1;
  }
  return -1;
};

/** A comment's end (just past `*\/`) from the `/*` at `at`; -1 when it is not closed before `to`. */
const commentEnd = (text: string, at: number, to: number): number => {
  const end = text.indexOf('*/', at + 2);
  return end === -1 || end + 2 > to ? -1 : end + 2;
};

/** Past white space, comments and (at a list's level) `<!--` and `-->`; -1 for an unclosed comment. */
const skipTrivia = (text: string, from: number, to: number): number => {
  let i = from;
  while (i < to) {
    const char = text.charAt(i);
    if (isWs(char)) i += 1;
    else if (char === '/' && text.charAt(i + 1) === '*') {
      i = commentEnd(text, i, to);
      if (i === -1) return -1;
    } else if (text.startsWith('<!--', i) && i + 4 <= to) i += 4;
    else if (text.startsWith('-->', i) && i + 3 <= to) i += 3;
    else break;
  }
  return i;
};

/**
 * Where a prelude ends: the `{` or `;` at bracket depth 0, past strings, comments and escapes. Null when the
 * text ends first, a string or comment is unclosed, a bracket does not match, or a `}` comes first.
 */
const preludeEnd = (text: string, from: number, to: number): { at: number; char: '{' | ';' } | null => {
  const open: string[] = [];
  let i = from;
  while (i < to) {
    const char = text.charAt(i);
    if (char === '\\') {
      i += 2;
      continue;
    }
    if (char === '"' || char === "'") {
      i = stringEnd(text, i, to);
      if (i === -1) return null;
      continue;
    }
    if (char === '/' && text.charAt(i + 1) === '*') {
      i = commentEnd(text, i, to);
      if (i === -1) return null;
      continue;
    }
    if (char === '(' || char === '[') open.push(char);
    else if (char === ')' || char === ']') {
      if (open.pop() !== (char === ')' ? '(' : '[')) return null;
    } else if (open.length === 0 && (char === '{' || char === ';')) return { at: i, char };
    else if (char === '}') return null;
    i += 1;
  }
  return null;
};

/** The `}` that closes the block opened at `open`, and whether a block sits inside it; null when it is not closed before `to`. */
const blockEnd = (text: string, open: number, to: number): { close: number; nested: boolean } | null => {
  let depth = 1;
  let nested = false;
  // Brackets inside the block: a `}` while one is open (`url(x.png }`) is read by a browser in ways not modelled.
  let brackets = 0;
  let i = open + 1;
  while (i < to) {
    const char = text.charAt(i);
    if (char === '\\') {
      i += 2;
      continue;
    }
    if (char === '"' || char === "'") {
      i = stringEnd(text, i, to);
      if (i === -1) return null;
      continue;
    }
    if (char === '/' && text.charAt(i + 1) === '*') {
      i = commentEnd(text, i, to);
      if (i === -1) return null;
      continue;
    }
    if (char === '(' || char === '[') brackets += 1;
    else if (char === ')' || char === ']') {
      brackets -= 1;
      if (brackets < 0) return null;
    } else if (char === '{' || char === '}') {
      if (brackets !== 0) return null;
      if (char === '{') {
        depth += 1;
        nested = true;
      } else {
        depth -= 1;
        if (depth === 0) return { close: i, nested };
      }
    }
    i += 1;
  }
  return null;
};

/** White space runs as one space, comments as a space, the ends trimmed (an at-rule's prelude as context). */
const collapse = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\s+/g, ' ').trim();

/**
 * A selector as the reader compares it: comments dropped, white space collapsed, and at the top level (outside
 * brackets and strings) one space around `>`, `+` and `~` and one after `,`. Strings and escapes are kept as
 * written. `.a>.b ,.c` and `.a > .b, .c` read the same.
 */
export const normaliseSelector = (raw: string): string => {
  // Joined once at the end: a string added to a character at a time and read back at each step is copied whole every time.
  const out: string[] = [];
  let depth = 0;
  let space = false;
  let i = 0;
  const flushSpace = (): void => {
    const last = out.at(-1)?.slice(-1) ?? '';
    if (space && last !== '' && last !== ' ' && last !== '(' && last !== '[') out.push(' ');
    space = false;
  };
  const trimEnd = (): void => {
    for (let last = out.pop(); last !== undefined; last = out.pop()) {
      const kept = last.trimEnd();
      if (kept === '') continue;
      out.push(kept);
      return;
    }
  };
  while (i < raw.length) {
    const char = raw.charAt(i);
    if (char === '/' && raw.charAt(i + 1) === '*') {
      const end = raw.indexOf('*/', i + 2);
      i = end === -1 ? raw.length : end + 2;
      space = true;
      continue;
    }
    if (char === '"' || char === "'") {
      const end = stringEnd(raw, i, raw.length);
      const stop = end === -1 ? raw.length : end;
      flushSpace();
      out.push(raw.slice(i, stop));
      i = stop;
      continue;
    }
    if (char === '\\') {
      flushSpace();
      out.push(raw.slice(i, i + 2));
      i += 2;
      continue;
    }
    if (isWs(char)) {
      space = true;
      i += 1;
      continue;
    }
    if (depth === 0 && (char === '>' || char === '+' || char === '~' || char === ',')) {
      trimEnd();
      out.push(char === ',' ? ', ' : ` ${char} `);
      space = false;
      i += 1;
      continue;
    }
    if (char === ')' || char === ']') {
      space = false;
      trimEnd();
      out.push(char);
      depth = Math.max(0, depth - 1);
      i += 1;
      continue;
    }
    flushSpace();
    out.push(char);
    if (char === '(' || char === '[') depth += 1;
    i += 1;
  }
  return out.join('').trim();
};

/** Read a list of rules in [from, to); false when something can't be read with certainty. */
/** An `@import` prelude that names a file of the design (anything but a web address or another scheme): the preview inlines it. */
const isLocalImport = (prelude: string): boolean => {
  const url = /^\s*(?:url\(\s*)?["']?([^"')\s]*)/i.exec(collapse(prelude))?.[1] ?? '';
  return !(/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('//'));
};

/** What a read saw besides rules: an `@import` of a design file. */
type ReadNotes = { localImport: boolean };

const readList = (text: string, from: number, to: number, context: readonly string[], out: CssRule[], notes: ReadNotes = { localImport: false }): boolean => {
  let i = from;
  for (;;) {
    i = skipTrivia(text, i, to);
    if (i === -1) return false;
    if (i >= to) return true;
    if (out.length > CSS_RULES_MAX) return false;
    const char = text.charAt(i);
    if (char === '}' || char === '{' || char === ';') return false;
    if (char === '@') {
      const name = /^@(-?[A-Za-z][A-Za-z0-9-]*)/.exec(text.slice(i, i + 80))?.[1]?.toLowerCase();
      if (name === undefined) return false;
      const end = preludeEnd(text, i + 1 + name.length, to);
      if (end === null) return false;
      if (end.char === ';') {
        if (name === 'import' && isLocalImport(text.slice(i + 1 + name.length, end.at))) notes.localImport = true;
        i = end.at + 1;
        continue;
      }
      const block = blockEnd(text, end.at, to);
      if (block === null) return false;
      if (GROUPING_AT_RULES.has(name)) {
        if (context.length + 1 > CSS_NESTING_MAX) return false;
        const label = `@${name} ${collapse(text.slice(i + 1 + name.length, end.at))}`.trim();
        if (!readList(text, end.at + 1, block.close, [...context, label], out, notes)) return false;
      }
      i = block.close + 1;
      continue;
    }
    const end = preludeEnd(text, i, to);
    // A `;` before the `{` is a parse error the browser recovers from in ways the reader does not model.
    if (end === null || end.char === ';') return false;
    const block = blockEnd(text, end.at, to);
    if (block === null) return false;
    out.push({ selector: normaliseSelector(text.slice(i, end.at)), prelude: [i, end.at], open: end.at, close: block.close, index: 0, context: [...context], nested: block.nested });
    i = block.close + 1;
  }
};

/**
 * The CSS regions of a file: the whole text for a `.css` file; for a screen file, the content of each
 * `<style>` a browser applies to the page as CSS, in order. A `<style>` inside `head` or `body` with an
 * explicit end tag, not inside `template`, `noscript`, `svg` or `math`, and with no `type` or `type="text/css"`.
 */
export const cssRegionsOf = (text: string, kind: 'css' | 'html', tree: ScanTree = scanHtml(text)): Range[] => {
  if (kind === 'css') return [[0, text.length]];
  const regions: Range[] = [];
  tree.elements.forEach((element) => {
    if (element.tag !== 'style' || element.endTag === null || element.foreign) return;
    for (let parent = element.parent; parent !== -1; ) {
      const ancestor = tree.elements[parent];
      if (ancestor === undefined || ancestor.tag === 'template' || ancestor.tag === 'noscript') return;
      parent = ancestor.parent;
    }
    const type = startTagAttributes(text, element.startTag[0])?.find((attr) => attr.name === 'type');
    if (type !== undefined) {
      const value = type.value === null ? '' : decodeAttrValue(text.slice(type.value[0], type.value[1]));
      if (value === null || !['', 'text/css'].includes(value.trim().toLowerCase())) return;
    }
    regions.push([element.inner[0], element.inner[1]]);
  });
  return regions;
};

/** Every rule in these regions in order, each with its `index` among same-selector rules; null when any region can't be read. */
export const readRules = (text: string, regions: readonly Range[], notes?: ReadNotes): CssRule[] | null => {
  const out: CssRule[] = [];
  for (const [from, to] of regions) if (!readList(text, from, to, [], out, notes)) return null;
  const seen = new Map<string, number>();
  for (const rule of out) {
    const index = seen.get(rule.selector) ?? 0;
    rule.index = index;
    seen.set(rule.selector, index + 1);
  }
  return out;
};

/** The rules of a whole file (`.css` or a screen's `<style>` blocks); null when it can't be read. What the Code panel lists. */
export const listRules = (text: string, kind: 'css' | 'html'): CssRule[] | null => readRules(text, cssRegionsOf(text, kind));

/** The rule a request names: its normalised selector and its place among rules with that selector. */
export const findRule = (rules: readonly CssRule[], selector: string, index: number): CssRule | null => {
  const wanted = normaliseSelector(selector);
  return rules.find((rule) => rule.selector === wanted && rule.index === index) ?? null;
};

// ---- a rule's declarations ----

/** One declaration of a rule as written: its trimmed text, the property (and its compare key) and the value. */
export type RuleDeclaration = { raw: string; prop: string; key: string; value: string };

/**
 * A rule body's declarations, or null when they can't be read with certainty: a backslash, a brace, a control
 * character other than white space, an unclosed string or bracket, a piece without a colon, a property name
 * outside `CSS_PROPERTY_PATTERN`, or (unless `comments` is true) a comment. With `comments`, comments are
 * read as nothing (a whole-body replace drops them).
 */
export const readDeclarations = (body: string, comments = false): RuleDeclaration[] | null => {
  if (/[\\{}]/.test(body)) return null;
  if (/[\u0000-\u0008\u000b\u000e-\u001f\u007f-\u009f]/.test(body)) return null;
  let text = body;
  if (body.includes('/*') || body.includes('*/')) {
    if (!comments) return null;
    // Comments outside strings only: a string holding `/*` makes the body unreadable rather than guessed.
    if (/["']/.test(body)) return null;
    const stripped = body.replace(/\/\*[\s\S]*?\*\//g, ' ');
    if (stripped.includes('/*') || stripped.includes('*/')) return null;
    text = stripped;
  }
  const decls: RuleDeclaration[] = [];
  let start = 0;
  let quote = '';
  let depth = 0;
  const take = (piece: string): boolean => {
    const raw = piece.trim();
    if (raw === '') return true;
    const colon = raw.indexOf(':');
    if (colon === -1) return false;
    const prop = raw.slice(0, colon).trim();
    const key = propertyKey(prop);
    if (!CSS_PROPERTY_PATTERN.test(key)) return false;
    decls.push({ raw, prop, key, value: raw.slice(colon + 1).trim() });
    return true;
  };
  for (let i = 0; i < text.length; i += 1) {
    const char = text.charAt(i);
    if (quote !== '') {
      if (char === quote) quote = '';
      else if (char === '\n' || char === '\r') return null;
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === '(' || char === '[') depth += 1;
    else if (char === ')' || char === ']') {
      depth -= 1;
      if (depth < 0) return null;
    } else if (char === ';' && depth === 0) {
      if (!take(text.slice(start, i))) return null;
      start = i + 1;
    }
  }
  if (quote !== '' || depth !== 0) return null;
  return take(text.slice(start)) ? decls : null;
};

// ---- planning ----

/** Set and remove properties (the Properties panel), or replace the whole list (the Code panel). */
export type RuleChange = { set: readonly CssDeclaration[]; remove: readonly string[] } | { replace: readonly CssDeclaration[] };

export type RulePlanRefusal =
  /** The file's rules can't be read with certainty. */
  | 'unreadable-file'
  /** The file `@import`s a design file, which the preview inlines (`IMPORTS_MESSAGE`). */
  | 'imports'
  /** No rule with that selector and place. */
  | 'not-found'
  /** The rule holds other rules (CSS nesting). */
  | 'nested'
  /** The rule's declarations can't be read with certainty. */
  | 'unreadable'
  | 'too-long'
  | 'no-change'
  /** The re-read did not come back as planned, or a value is not one Design Chamber writes. */
  | 'not-exact';

export type RulePlan = {
  /** The whole new file text. */
  text: string;
  /** The one splice: the rule's body replaced (the undo's material is `text.slice(from, to)` of the original). */
  splice: { from: number; to: number; replacement: string };
  /** The rule as found (its selector names it in the ledger). */
  rule: CssRule;
  /** The declarations before and after, as `prop: value` pairs (for the ledger and the check). */
  before: { prop: string; value: string }[];
  after: { prop: string; value: string }[];
};

/** The new body, keeping the old body's layout: one declaration a line at its indent, or one line. */
const formatBody = (old: string, lines: readonly string[]): string => {
  const blank = old.trim() === '';
  const lead = /^\s*/.exec(old)?.[0] ?? '';
  // The white space before the `}` (the whole body when it holds no declaration).
  const closing = blank ? old : (/\s*$/.exec(old)?.[0] ?? '');
  if (old.includes('\n')) {
    if (lines.length === 0) return closing.includes('\n') ? closing : `\n${closing}`;
    const newline = old.includes('\r\n') ? '\r\n' : '\n';
    const closingIndent = closing.slice(closing.lastIndexOf('\n') + 1);
    // The first declaration's indent when it starts a line, else the `}`'s indent plus two spaces.
    const indent = !blank && lead.includes('\n') ? lead.slice(lead.lastIndexOf('\n') + 1) : `${closingIndent}  `;
    const end = closing.includes('\n') ? closing : `${newline}${closingIndent}`;
    return `${lines.map((line) => `${newline}${indent}${line};`).join('')}${end}`;
  }
  if (lines.length === 0) return '';
  // `{a:b}` stays tight, `{ a: b }` and `{}` get a space each side.
  const open = !blank && lead === '' ? '' : ' ';
  const close = !blank && closing === '' ? '' : ' ';
  return `${open}${lines.join('; ')};${close}`;
};

/**
 * Plan a change to the declarations of the rule `selector` (its `index`-th) in `text`. `kind` says how to find
 * the CSS (`css`: the whole file; `html`: the screen's `<style>` blocks). Values must already have passed
 * `checkValue` against `baseDir` (the folder a `url()` in this file resolves from; the caller names the
 * problem to the person); they are checked again here and an unsafe one makes the plan `not-exact`.
 */
export const planRuleEdit = (text: string, kind: 'css' | 'html', selector: string, index: number, change: RuleChange, baseDir = ''): RulePlan | RulePlanRefusal => {
  const added = 'replace' in change ? change.replace : change.set;
  for (const decl of added) if (!isSafeProperty(decl.prop) || !checkValue(decl.value, baseDir).ok) return 'not-exact';
  if (!('replace' in change)) for (const prop of change.remove) if (!isSafeProperty(prop)) return 'not-exact';

  const tree = kind === 'html' ? scanHtml(text) : null;
  const regions = cssRegionsOf(text, kind, tree ?? undefined);
  const notes: ReadNotes = { localImport: false };
  const rules = readRules(text, regions, notes);
  if (rules === null) return 'unreadable-file';
  if (notes.localImport) return 'imports';
  const rule = findRule(rules, selector, index);
  if (rule === null) return 'not-found';
  if (rule.nested) return 'nested';
  const from = rule.open + 1;
  const to = rule.close;
  const old = text.slice(from, to);
  const existing = readDeclarations(old, 'replace' in change);
  if (existing === null) return 'unreadable';

  let lines: string[];
  let after: { prop: string; value: string }[];
  let before: { prop: string; value: string }[];
  if ('replace' in change) {
    lines = change.replace.map((decl) => `${decl.prop}: ${decl.value}`);
    after = change.replace.map((decl) => ({ prop: decl.prop, value: decl.value }));
    before = existing.map((decl) => ({ prop: decl.prop, value: decl.value }));
  } else {
    // As on an element's own style, a set property goes last so it wins over an earlier shorthand.
    const touched = new Set([...change.set.map((decl) => propertyKey(decl.prop)), ...change.remove.map(propertyKey)]);
    const kept = existing.filter((decl) => !touched.has(decl.key));
    lines = [...kept.map((decl) => decl.raw), ...change.set.map((decl) => `${decl.prop}: ${decl.value}`)];
    after = [...kept.map((decl) => ({ prop: decl.prop, value: decl.value })), ...change.set.map((decl) => ({ prop: decl.prop, value: decl.value }))];
    before = [...change.set.map((decl) => decl.prop), ...change.remove].map((prop) => ({ prop, value: existing.filter((decl) => decl.key === propertyKey(prop)).at(-1)?.value ?? '' }));
  }
  const same =
    after.length === existing.length && after.every((decl, at) => propertyKey(decl.prop) === existing[at]?.key && decl.value === existing[at]?.value);
  if (same) return 'no-change';

  const replacement = formatBody(old, lines);
  if (replacement.length > CSS_EDIT_TEXT_MAX) return 'too-long';
  const next = text.slice(0, from) + replacement + text.slice(to);
  const plan: RulePlan = { text: next, splice: { from, to, replacement }, rule, before, after };
  return verifyRuleEdit(text, kind, rules, plan) ? plan : 'not-exact';
};

/**
 * T9 for a rule edit: the same bytes outside the body; in a screen file the same element tree (so nothing left
 * or entered a `<style>`); the same rules with the same selectors, contexts and nesting in the same order; and
 * the edited rule's declarations reading back as exactly the plan's `after`.
 */
export const verifyRuleEdit = (original: string, kind: 'css' | 'html', rulesBefore: readonly CssRule[], plan: RulePlan): boolean => {
  const { from, to, replacement } = plan.splice;
  if (plan.text.slice(0, from) !== original.slice(0, from) || plan.text.slice(from + replacement.length) !== original.slice(to)) return false;
  if (replacement.includes('{') || replacement.includes('}') || replacement.includes('<') || replacement.includes('\\')) return false;
  if (kind === 'html' && !sameElementTree(plan.text, elementTreeOf(scanHtml(original)).roots)) return false;
  const again = readRules(plan.text, cssRegionsOf(plan.text, kind));
  if (again === null || again.length !== rulesBefore.length) return false;
  const position = rulesBefore.findIndex((rule) => rule.open === plan.rule.open);
  for (let i = 0; i < again.length; i += 1) {
    const a = rulesBefore[i];
    const b = again[i];
    if (a === undefined || b === undefined || a.selector !== b.selector || a.nested !== b.nested || a.context.join('\n') !== b.context.join('\n')) return false;
  }
  const edited = again[position];
  if (edited === undefined) return false;
  const read = readDeclarations(plan.text.slice(edited.open + 1, edited.close));
  if (read === null || read.length !== plan.after.length) return false;
  return read.every((decl, at) => decl.key === propertyKey(plan.after[at]?.prop ?? '') && decl.value === plan.after[at]?.value);
};

/** The ledger's words for a rule or whole-list change: each property whose value changed, with before and after (`''` when unset). */
export const declarationChanges = (before: readonly { prop: string; value: string }[], after: readonly { prop: string; value: string }[]): { prop: string; before: string; after: string }[] => {
  const last = (list: readonly { prop: string; value: string }[], key: string): string => list.filter((decl) => propertyKey(decl.prop) === key).at(-1)?.value ?? '';
  const keys: string[] = [];
  for (const decl of [...before, ...after]) {
    const key = propertyKey(decl.prop);
    if (!keys.includes(key)) keys.push(key);
  }
  return keys.map((key) => ({ prop: key, before: last(before, key), after: last(after, key) })).filter((one) => one.before !== one.after);
};

// ---- which files a rule edit may write (T7) ----

const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/;
const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$)$/i;

/**
 * A design-relative `.css` file a rule edit may write (AD-H2, AD-H3, T7): plain ASCII segments (no `.` or `..`,
 * no leading dot, no backslash, at most 8 deep, 260 characters), ending in `.css`, not under `system/` (the
 * design system's copy is read only), not under `references/`, `handoff/`, `assets/` (a hand edit never writes
 * assets, Phase 2 07-7; the media op only adds new files there) or `node_modules/` (a leading dot already
 * keeps out `.chamber` and `.versions`), and not `tokens.css` (Tweaks owns it). Case is folded for the folder
 * rules, so `System/x.css` and `TOKENS.CSS` count.
 */
export const isDesignStylesheetRel = (rel: string): boolean => {
  if (rel.length > 260 || !rel.toLowerCase().endsWith('.css')) return false;
  const segments = rel.split('/');
  // A Windows device name (`con.css`, `NUL/x.css`) or a trailing dot (Windows drops it) is never a stylesheet.
  const plain = (segment: string): boolean => SEGMENT.test(segment) && !segment.endsWith('.') && !WINDOWS_DEVICE.test(segment.split('.')[0] ?? '');
  if (segments.length > 8 || !segments.every(plain)) return false;
  const first = (segments[0] ?? '').toLowerCase();
  if (segments.length === 1) return first !== 'tokens.css';
  return !['system', 'references', 'handoff', 'assets', 'node_modules'].includes(first);
};

/**
 * Why a rule edit may not write `file`, as the sentence the panel shows, or null when it may: the design
 * system's copy (`system/`, also reached through `.`/`..` steps inside the design) says so, tokens.css points to
 * Tweaks, and anything else (a path that climbs out, a link name, another folder) is "not one of the design's own".
 */
export const stylesheetRefusal = (file: string): string | null => {
  if (isDesignStylesheetRel(file)) return null;
  const segments: string[] = [];
  for (const segment of file.replace(/\\/g, '/').split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (segments.pop() === undefined) return STYLESHEET_NOT_ALLOWED_MESSAGE;
      continue;
    }
    segments.push(segment);
  }
  const first = (segments[0] ?? '').toLowerCase();
  if (first === 'system' && segments.length > 1) return SYSTEM_FILE_MESSAGE;
  if (first === 'tokens.css' && segments.length === 1) return TOKENS_FILE_MESSAGE;
  return STYLESHEET_NOT_ALLOWED_MESSAGE;
};

/**
 * The place (`index`) of the source rule the frame reported (Phase 4 AD-H3, AD-H4: the page picks a rule edit's
 * `where` with it): among the source's rules with this selector, the one whose declarations name exactly the same
 * properties, in any order. Null when none or more than one does, or the file can't be read or imports another (the
 * panel then shows the rule read only). The frame's values are not compared: the browser rewrites them.
 */
export const ruleIndexFor = (text: string, kind: 'css' | 'html', selector: string, props: readonly string[]): number | null => {
  const notes: ReadNotes = { localImport: false };
  const rules = readRules(text, cssRegionsOf(text, kind), notes);
  if (rules === null || notes.localImport) return null;
  const wanted = normaliseSelector(selector);
  const key = (list: readonly string[]): string => [...list].map((prop) => propertyKey(prop)).sort().join('\n');
  const want = key(props);
  const matches = rules.filter((rule) => {
    if (rule.selector !== wanted || rule.nested) return false;
    const decls = readDeclarations(text.slice(rule.open + 1, rule.close), true);
    return decls !== null && key(decls.map((decl) => decl.prop)) === want;
  });
  return matches.length === 1 ? (matches[0]?.index ?? null) : null;
};
