// Op `style` (documentation/specs/phase-4-library-and-canvas-technical.md AD-H1, AD-H2, §J.2;
// WP-C5a): hand styling on an element's own `style` attribute.
//
// It plans one splice and writes nothing itself. The source decides (AD-H1): the artboard's file is
// read again here, its hash must be the one the page read (`base`, else the stale refusal and the
// page keeps the typed values), and the element is found in these bytes by `locateElement`, never
// taken from the frame. Every value passes `checkValue` against the file's own folder (T1, T3, T4),
// the splice touches only the `style` attribute, and the result is re-scanned before anything is
// planned (T2). The file is always the artboard's own (T7): the frame never names a file. A shared
// rule (`where` a file, WP-C5b) is planned by `planRuleWrite` in `ops-css.ts`: the artboard's own
// `<style>` blocks or a design stylesheet, never `system/` (the system sentence) or tokens.css.
// The pipeline then versions first, writes with a compare-and-swap against `base`, and keeps the
// reverse splice as the one Undo and the one line for the agent.

import { createHash } from 'node:crypto';

import { clip, oneLine } from '../../shared/agent/context.ts';
import type { StyleWhere } from '../../shared/api.ts';
import { stylesheetRefusal } from '../../shared/css-edit.ts';
import { checkValue, isSafeProperty, propertyKey, type CssDeclaration } from '../../shared/css-safe.ts';
import { ELEMENT_TAG_PATTERN, elementLabelOf, isEditableElement, locateElement, SCRIPT_MADE_MESSAGE } from '../../shared/element-target.ts';
import {
  CSS_DECLARATIONS_MAX,
  CSS_PROPERTY_PATTERN,
  CSS_VALUE_MAX,
  EDIT_PROBE_ID_MAX,
  EDIT_PROBE_SCAN_MAX,
  ELEMENT_CLASS_MAX,
  ELEMENT_DEPTH_MAX,
  ELEMENT_TEXT_HEAD_MAX,
  HAND_EDIT_QUOTE_MAX,
  INSPECT_MATCHES_MAX,
  INSPECT_SELECTOR_MAX,
  SCREEN_ID_PATTERN,
  SHA256_PATTERN,
} from '../../shared/limits.ts';
import { scanHtml, sourceFileReason, type ScanTree } from '../../shared/source-edit.ts';
import {
  isSystemStylesheet,
  NOT_STYLABLE_MESSAGE,
  planStyleAttr,
  SHARED_RULE_MESSAGE,
  styleLedgerWords,
  STYLE_NO_CHANGE_MESSAGE,
  STYLE_NOT_EXACT_MESSAGE,
  STYLE_TOO_LONG_MESSAGE,
  STYLE_UNREADABLE_MESSAGE,
  SYSTEM_FILE_MESSAGE,
  VALUE_TOO_LONG_MESSAGE,
  valueRefusalMessage,
} from '../../shared/style-edit.ts';
import type { ElementTarget } from '../../shared/types.ts';
import { ApiError } from '../http.ts';
import { UNDO_REMOVED_MAX } from './file.ts';
import type { OpModule, OpPlan, RequestOf } from './op-module.ts';
import { planRuleWrite } from './ops-css.ts';
import { artboardFileOf, fileRefusal, readSource, TEXT_BAD_EDIT_MESSAGE, TEXT_STALE_MESSAGE, type ArtboardFile } from './ops-text.ts';

// ---- sentences (the stale and bad-request ones equal the pipeline's; a test holds them equal) ----

export const STYLE_STALE_MESSAGE = TEXT_STALE_MESSAGE;
export {
  NOT_STYLABLE_MESSAGE,
  SHARED_RULE_MESSAGE,
  STYLE_NO_CHANGE_MESSAGE,
  STYLE_NOT_EXACT_MESSAGE,
  STYLE_TOO_LONG_MESSAGE,
  STYLE_UNREADABLE_MESSAGE,
  SYSTEM_FILE_MESSAGE,
  VALUE_TOO_LONG_MESSAGE,
  valueRefusalMessage,
};

// ---- request shape (pure; the pipeline's parseEditRequest calls it) ----

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const bad = (): never => {
  throw new ApiError('bad-request', TEXT_BAD_EDIT_MESSAGE);
};
const sha = (value: unknown): string => (typeof value === 'string' && SHA256_PATTERN.test(value) ? value : bad());
const count = (value: unknown, max: number): number => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max ? value : bad());
const boundedString = (value: unknown, max: number): string => (typeof value === 'string' && value.length <= max ? value : bad());

/** An `ElementTarget` from a request: fresh, every field bounded, tags in `ELEMENT_TAG_PATTERN`. */
export const parseElementTarget = (value: unknown): ElementTarget => {
  if (!isObj(value) || !Array.isArray(value.steps) || value.steps.length === 0 || value.steps.length > ELEMENT_DEPTH_MAX) return bad();
  const steps = value.steps.map((step: unknown) => {
    if (!isObj(step) || typeof step.tag !== 'string' || !ELEMENT_TAG_PATTERN.test(step.tag)) return bad();
    // The parent's counts as the frame saw them (QA C5a #1): nth < of <= children <= EDIT_PROBE_SCAN_MAX.
    const children = count(step.children, EDIT_PROBE_SCAN_MAX);
    const of = count(step.of, children);
    const nth = count(step.nth, of - 1);
    return { tag: step.tag, nth, of, children };
  });
  const { id } = value;
  if (!(id === null || (typeof id === 'string' && id.length >= 1 && id.length <= EDIT_PROBE_ID_MAX))) return bad();
  return { steps, id, className: boundedString(value.className, ELEMENT_CLASS_MAX), textHead: boundedString(value.textHead, ELEMENT_TEXT_HEAD_MAX) };
};

/** `where`: 'own', or a rule in a design stylesheet (its shape only; the op decides what may be written). */
export const parseWhere = (value: unknown): StyleWhere => {
  if (value === 'own') return 'own';
  if (!isObj(value)) return bad();
  const file = boundedString(value.file, 260);
  if (file === '') return bad();
  return { file, base: sha(value.base), selector: boundedString(value.selector, INSPECT_SELECTOR_MAX), index: count(value.index, INSPECT_MATCHES_MAX) };
};

const propName = (value: unknown): string => (typeof value === 'string' && CSS_PROPERTY_PATTERN.test(value) ? value : bad());

/**
 * Op `style`'s request as a fresh, typed object, or 400. Values are only bounded here: whether a
 * value is safe depends on the file it goes into (its folder resolves a `url()`), so the op checks it.
 */
export const parseStyleRequest = (body: Obj): RequestOf<'style'> => {
  const screen = body.screen === null ? null : typeof body.screen === 'string' && SCREEN_ID_PATTERN.test(body.screen) ? body.screen : bad();
  if (!Array.isArray(body.set) || !Array.isArray(body.remove)) return bad();
  if (body.set.length + body.remove.length === 0 || body.set.length > CSS_DECLARATIONS_MAX || body.remove.length > CSS_DECLARATIONS_MAX) return bad();
  const set = body.set.map((entry: unknown) => {
    if (!isObj(entry) || typeof entry.value !== 'string') return bad();
    if (entry.value.length > CSS_VALUE_MAX) throw new ApiError('too-large', VALUE_TOO_LONG_MESSAGE);
    return { prop: propName(entry.prop), value: entry.value };
  });
  const remove = body.remove.map(propName);
  const keys = [...set.map((decl) => propertyKey(decl.prop)), ...remove.map(propertyKey)];
  if (new Set(keys).size !== keys.length) return bad();
  return { op: 'style', screen, base: sha(body.base), target: parseElementTarget(body.target), where: parseWhere(body.where), set, remove };
};

// ---- shared with op `element` ----

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** The artboard file's text, through the text op's file gates (link, size, UTF-8) and the stale check against `base`. */
export const readArtboardSource = async (dir: string, rel: string, base: string): Promise<ScanTree> => {
  const bytes = await readSource(dir, rel);
  const text = bytes.toString('utf8');
  const reason = sourceFileReason({ link: false, charLength: text.length, utf8: Buffer.from(text, 'utf8').equals(bytes) });
  if (reason !== null) throw fileRefusal(reason);
  if (sha256(bytes) !== base) throw new ApiError('stale', STYLE_STALE_MESSAGE);
  return scanHtml(text);
};

/** The design-relative folder of a file ('' at the design's top): where a `url()` in it resolves from. */
export const folderOf = (rel: string): string => {
  const at = rel.lastIndexOf('/');
  return at === -1 ? '' : rel.slice(0, at);
};

const quoted = (text: string): string => clip(oneLine(text), HAND_EDIT_QUOTE_MAX);

export const styleOp: OpModule<RequestOf<'style'>> = {
  async plan(input): Promise<OpPlan> {
    const { request } = input;
    const artboard: ArtboardFile = artboardFileOf(input.record, request.screen);
    if (request.where !== 'own') {
      // T7: the frame never chooses a file; `ruleFileOf` allows the artboard's own or a design stylesheet only.
      const refusal = request.where.file === artboard.rel ? null : stylesheetRefusal(request.where.file);
      if (refusal !== null) throw new ApiError('invalid', refusal);
      const ruleDir = folderOf(request.where.file === artboard.rel ? artboard.rel : request.where.file);
      for (const decl of request.set) {
        if (!isSafeProperty(decl.prop)) throw new ApiError('bad-request', valueRefusalMessage(decl.prop, "can't be written by Design Chamber"));
        const check = checkValue(decl.value, ruleDir);
        if (!check.ok) throw new ApiError('invalid', valueRefusalMessage(decl.prop, check.problem));
      }
      for (const prop of request.remove) if (!isSafeProperty(prop)) throw new ApiError('bad-request', TEXT_BAD_EDIT_MESSAGE);
      const set: CssDeclaration[] = request.set.map((decl) => ({ prop: decl.prop, value: decl.value }));
      return planRuleWrite(input, request.screen, request.base, request.where, { set, remove: request.remove });
    }
    const baseDir = folderOf(artboard.rel);
    for (const decl of request.set) {
      if (!isSafeProperty(decl.prop)) throw new ApiError('bad-request', valueRefusalMessage(decl.prop, "can't be written by Design Chamber"));
      const check = checkValue(decl.value, baseDir);
      if (!check.ok) throw new ApiError('invalid', valueRefusalMessage(decl.prop, check.problem));
    }
    for (const prop of request.remove) if (!isSafeProperty(prop)) throw new ApiError('bad-request', TEXT_BAD_EDIT_MESSAGE);

    const tree = await readArtboardSource(input.dir, artboard.rel, request.base);
    const located = locateElement(tree, request.target);
    if (located === null) throw new ApiError('invalid', SCRIPT_MADE_MESSAGE);
    if (!isEditableElement(tree, located.index)) throw new ApiError('invalid', NOT_STYLABLE_MESSAGE);

    const set: CssDeclaration[] = request.set.map((decl) => ({ prop: decl.prop, value: decl.value }));
    const plan = planStyleAttr(tree, located.index, { set, remove: request.remove }, baseDir);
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
    const { from, to, replacement } = plan.splice;
    const removed = tree.text.slice(from, to);
    if (removed.length > UNDO_REMOVED_MAX) throw new ApiError('too-large', STYLE_TOO_LONG_MESSAGE);

    // A BOM reads as U+FEFF and encodes back unchanged; the file round-tripped UTF-8 above.
    const next = Buffer.from(plan.text, 'utf8');
    const words = styleLedgerWords(plan, request.set);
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
