// Op `css` (documentation/specs/phase-4-library-and-canvas-technical.md AD-H2, AD-H4, §J.2; WP-C5b): the Code
// panel's Save. The text the person typed is read strictly (`parseDeclarations`: one declaration a line, every
// property and value checked, a refusal names its line) and replaces the whole declaration list of the
// element's own `style` attribute (`where: 'own'`) or of one shared rule (`where: { file, base, selector,
// index }`). This module also plans op `style`'s shared-rule edits (`planRuleWrite`), so both ops write rules
// the one way.
//
// Which file a rule edit writes is never the frame's to choose (T7): either the artboard's own file (its
// `<style>` blocks; `where.file` must name it and `where.base` equal `base`), or a design stylesheet that
// `isDesignStylesheetRel` allows (the design's own `.css`, not `system/`, not tokens.css), resolved under the
// design with `resolvePlainTarget` (no link, nothing outside), read whole, its hash equal to `where.base`.
// The rule is found again in those bytes by selector and place; the plan is one splice of its body, read
// again before anything is planned (T9). The pipeline versions first, writes with a compare-and-swap against
// the file's hash and keeps the reverse splice as the one Undo.

import { createHash } from 'node:crypto';
import { lstat } from 'node:fs/promises';

import { clip, oneLine } from '../../shared/agent/context.ts';
import type { StyleWhere } from '../../shared/api.ts';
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
import { parseDeclarations, readStyleAttribute } from '../../shared/css-safe.ts';
import { elementLabelOf, isEditableElement, locateElement, SCRIPT_MADE_MESSAGE } from '../../shared/element-target.ts';
import { CSS_EDIT_TEXT_MAX, HAND_EDIT_QUOTE_MAX, SCREEN_ID_PATTERN, SHA256_PATTERN, SOURCE_TEXT_MAX } from '../../shared/limits.ts';
import { decodeAttrValue, sourceFileReason, startTagAttributes } from '../../shared/source-edit.ts';
import {
  NOT_STYLABLE_MESSAGE,
  planStyleAttr,
  STYLE_NO_CHANGE_MESSAGE,
  STYLE_NOT_EXACT_MESSAGE,
  STYLE_TOO_LONG_MESSAGE,
  STYLE_UNREADABLE_MESSAGE,
  styleLedgerWords,
  STYLE_UNSET_WORDS,
} from '../../shared/style-edit.ts';
import { ApiError } from '../http.ts';
import { resolvePlainTarget } from '../paths.ts';
import { UNDO_REMOVED_MAX } from './file.ts';
import type { OpInput, OpModule, OpPlan, RequestOf } from './op-module.ts';
import { folderOf, parseElementTarget, readArtboardSource, STYLE_STALE_MESSAGE } from './ops-style.ts';
import { artboardFileOf, fileRefusal, FILE_TOO_LARGE_MESSAGE, readSource, TEXT_BAD_EDIT_MESSAGE, type ArtboardFile } from './ops-text.ts';

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const quoted = (text: string): string => clip(oneLine(text), HAND_EDIT_QUOTE_MAX);

/** A no-change refusal for a rule (the own-style one says the same thing). */
export const RULE_NO_CHANGE_MESSAGE = STYLE_NO_CHANGE_MESSAGE;

// ---- request shape ----

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const bad = (): never => {
  throw new ApiError('bad-request', TEXT_BAD_EDIT_MESSAGE);
};

/** Op `css`'s request as a fresh, typed object, or 400; over `CSS_EDIT_TEXT_MAX` is the 413 sentence. */
export const parseCssRequest = (body: Obj, parseWhere: (value: unknown) => StyleWhere): RequestOf<'css'> => {
  for (const key of Object.keys(body)) if (!['op', 'screen', 'base', 'target', 'where', 'text'].includes(key)) return bad();
  const screen = body.screen === null ? null : typeof body.screen === 'string' && SCREEN_ID_PATTERN.test(body.screen) ? body.screen : bad();
  if (typeof body.base !== 'string' || !SHA256_PATTERN.test(body.base)) return bad();
  if (typeof body.text !== 'string') return bad();
  if (body.text.length > CSS_EDIT_TEXT_MAX) throw new ApiError('too-large', RULE_TOO_LONG_MESSAGE);
  return { op: 'css', screen, base: body.base, target: parseElementTarget(body.target), where: parseWhere(body.where), text: body.text };
};

// ---- the shared rule write (op `css` and op `style`) ----

/** A rule edit's file: the artboard's own (its `<style>` blocks) or a design stylesheet, never one the frame invents. */
type RuleFile = { rel: string; kind: 'css' | 'html'; text: string; sha: string };

/** Stylesheets past this many bytes on disk are refused by size before they are read. */
const STYLESHEET_READ_MAX = SOURCE_TEXT_MAX * 4;

/** The file a rule edit names, read and checked (T7): the artboard's own, or a design stylesheet; its hash must be `where.base`. */
export const ruleFileOf = async (input: OpInput, artboard: ArtboardFile, base: string, where: Exclude<StyleWhere, 'own'>): Promise<RuleFile> => {
  if (where.file === artboard.rel) {
    // The artboard's own `<style>` blocks: one file, so one hash.
    if (where.base !== base) throw new ApiError('stale', STYLE_STALE_MESSAGE);
    const tree = await readArtboardSource(input.dir, artboard.rel, base);
    return { rel: artboard.rel, kind: 'html', text: tree.text, sha: base };
  }
  const refusal = stylesheetRefusal(where.file);
  if (refusal !== null) throw new ApiError('invalid', refusal);
  // Refused by size before it is read: the text op's reader takes the whole file.
  const abs = await resolvePlainTarget(input.dir, where.file.split('/')).catch((error: unknown) => {
    if (error instanceof ApiError) throw fileRefusal('link');
    throw new ApiError('stale', STYLE_STALE_MESSAGE);
  });
  const info = await lstat(abs).catch(() => null);
  if (info === null || !info.isFile()) throw new ApiError('stale', STYLE_STALE_MESSAGE);
  if (info.size > STYLESHEET_READ_MAX) throw new ApiError('too-large', FILE_TOO_LARGE_MESSAGE);
  const bytes = await readSource(input.dir, where.file);
  const text = bytes.toString('utf8');
  const reason = sourceFileReason({ link: false, charLength: text.length, utf8: Buffer.from(text, 'utf8').equals(bytes) });
  if (reason !== null) throw fileRefusal(reason);
  const sha = sha256(bytes);
  if (sha !== where.base) throw new ApiError('stale', STYLE_STALE_MESSAGE);
  return { rel: where.file, kind: 'css', text, sha };
};

/** The ledger words of a rule's changed properties (`not set` for none), each list joined with `; `. */
const wordsOf = (changes: readonly { prop: string; before: string; after: string }[]): { property: string; before: string; after: string } => {
  const shown = (value: string): string => (value === '' ? STYLE_UNSET_WORDS : value);
  return {
    property: changes.map((one) => one.prop).join(', '),
    before: changes.map((one) => shown(one.before)).join('; '),
    after: changes.map((one) => shown(one.after)).join('; '),
  };
};

/**
 * Plan a change to one shared rule (op `style` with a rule `where`, and op `css`): the file read and checked,
 * the rule found again, one splice, the ledger line naming the rule by its selector. Values are checked by the
 * caller against `folderOf(file)` too; `planRuleEdit` checks them again.
 */
export const planRuleWrite = async (input: OpInput, screen: string | null, base: string, where: Exclude<StyleWhere, 'own'>, change: RuleChange): Promise<OpPlan> => {
  const artboard = artboardFileOf(input.record, screen);
  const file = await ruleFileOf(input, artboard, base, where);
  const baseDir = folderOf(file.rel);
  const plan = planRuleEdit(file.text, file.kind, where.selector, where.index, change, baseDir);
  switch (plan) {
    case 'unreadable-file':
      throw new ApiError('invalid', STYLESHEET_UNREADABLE_MESSAGE);
    case 'imports':
      throw new ApiError('invalid', IMPORTS_MESSAGE);
    case 'not-found':
      throw new ApiError('stale', RULE_NOT_FOUND_MESSAGE);
    case 'nested':
      throw new ApiError('invalid', RULE_NESTED_MESSAGE);
    case 'unreadable':
      throw new ApiError('invalid', RULE_UNREADABLE_MESSAGE);
    case 'too-long':
      throw new ApiError('too-large', RULE_TOO_LONG_MESSAGE);
    case 'no-change':
      throw new ApiError('invalid', RULE_NO_CHANGE_MESSAGE);
    case 'not-exact':
      throw new ApiError('invalid', RULE_NOT_EXACT_MESSAGE);
  }
  const { from, to, replacement } = plan.splice;
  const removed = file.text.slice(from, to);
  if (removed.length > UNDO_REMOVED_MAX) throw new ApiError('too-large', RULE_TOO_LONG_MESSAGE);
  const next = Buffer.from(plan.text, 'utf8');
  const changes = 'replace' in change ? declarationChanges(plan.before, plan.after) : plan.before.map((one) => ({ prop: one.prop, before: one.value, after: plan.after.filter((decl) => decl.prop === one.prop).at(-1)?.value ?? '' }));
  const words = wordsOf(changes);
  const fileWords = file.kind === 'html' ? artboard.where : file.rel;
  return {
    label: `Style rule updated in ${quoted(fileWords)}`,
    steps: [
      {
        kind: 'write',
        rel: file.rel,
        expectSha: file.sha,
        bytes: next,
        undo: { kind: 'splice', file: file.rel, start: from, inserted: replacement.length, removed, afterSha: sha256(next), beforeSha: file.sha },
      },
    ],
    ledger: {
      kind: 'style',
      screen: artboard.screenTitle,
      element: quoted(`the rule ${plan.rule.selector} in ${fileWords}`),
      property: quoted(words.property),
      before: quoted(words.before),
      after: quoted(words.after),
      // One rule (the element words name it); the service does not count what it matches.
      count: 1,
    },
  };
};

/** A refusal of the typed text, naming its line, as the 422 the Code panel shows under the editor. */
const typedRefusal = (sentence: string): ApiError => new ApiError('invalid', sentence);

export const cssOp: OpModule<RequestOf<'css'>> = {
  async plan(input): Promise<OpPlan> {
    const { request } = input;
    const artboard = artboardFileOf(input.record, request.screen);
    if (request.where !== 'own') {
      // The values resolve `url()` from the stylesheet's own folder (the artboard's for its `<style>` blocks).
      const baseDir = folderOf(request.where.file === artboard.rel ? artboard.rel : request.where.file);
      const parsed = parseDeclarations(request.text, baseDir);
      if (!parsed.ok) throw typedRefusal(parsed.sentence);
      return planRuleWrite(input, request.screen, request.base, request.where, { replace: parsed.decls });
    }

    const baseDir = folderOf(artboard.rel);
    const parsed = parseDeclarations(request.text, baseDir);
    if (!parsed.ok) throw typedRefusal(parsed.sentence);
    const tree = await readArtboardSource(input.dir, artboard.rel, request.base);
    const located = locateElement(tree, request.target);
    if (located === null) throw new ApiError('invalid', SCRIPT_MADE_MESSAGE);
    if (!isEditableElement(tree, located.index)) throw new ApiError('invalid', NOT_STYLABLE_MESSAGE);
    // The own style as it is, so the ledger names what changed (planStyleAttr refuses what it can't read).
    const styleAttr = startTagAttributes(tree.text, located.element.startTag[0])?.find((attr) => attr.name === 'style');
    const decoded = styleAttr === undefined || styleAttr.value === null ? '' : decodeAttrValue(tree.text.slice(styleAttr.value[0], styleAttr.value[1]));
    const existing = decoded === null ? null : readStyleAttribute(decoded);
    const plan = planStyleAttr(tree, located.index, { set: parsed.decls, remove: [], replace: true }, baseDir);
    switch (plan) {
      case 'unreadable':
        throw new ApiError('invalid', STYLE_UNREADABLE_MESSAGE);
      case 'too-long':
        throw new ApiError('too-large', STYLE_TOO_LONG_MESSAGE);
      case 'no-change':
        throw new ApiError('invalid', STYLE_NO_CHANGE_MESSAGE);
      case 'not-exact':
        throw new ApiError('invalid', STYLE_NOT_EXACT_MESSAGE);
    }
    if (existing === null) throw new ApiError('invalid', STYLE_UNREADABLE_MESSAGE);
    const { from, to, replacement } = plan.splice;
    const removed = tree.text.slice(from, to);
    if (removed.length > UNDO_REMOVED_MAX) throw new ApiError('too-large', STYLE_TOO_LONG_MESSAGE);
    const next = Buffer.from(plan.text, 'utf8');
    const changes = declarationChanges(
      existing.map((decl) => ({ prop: decl.prop, value: decl.value })),
      plan.after,
    );
    const words = changes.length > 0 ? wordsOf(changes) : styleLedgerWords(plan, parsed.decls);
    return {
      label: `Style updated in ${quoted(artboard.where)}`,
      steps: [
        {
          kind: 'write',
          rel: artboard.rel,
          expectSha: request.base,
          bytes: next,
          undo: { kind: 'splice', file: artboard.rel, start: from, inserted: replacement.length, removed, afterSha: sha256(next), beforeSha: request.base },
        },
      ],
      ledger: {
        kind: 'style',
        screen: artboard.screenTitle,
        element: quoted(elementLabelOf(request.target)),
        property: quoted(words.property),
        before: quoted(words.before),
        after: quoted(words.after),
        count: 1,
      },
    };
  },
};
