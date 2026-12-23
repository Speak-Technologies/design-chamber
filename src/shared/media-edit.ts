// The start-tag change of op `media` (documentation/specs/phase-4-library-and-canvas-technical.md AD-H6, §J.2 T2,
// T8; WP-C5b): Replace sets `src` (an `<img>` or `<video>`) or `poster` (a picture on a `<video>`), drops `srcset`
// and `sizes` (they would win over the new `src`), adds `muted` and `playsinline` to a video that lacks them, and Crop
// sets the element's own `object-fit`, `object-position` and `aspect-ratio`. Nothing else in the tag moves: `alt`,
// `width`, `height`, `class` and every other attribute stay byte for byte, so the slot keeps its size and words.
//
// The plan is one splice of the start tag. It is re-scanned before it is returned (T2): every byte outside the tag the
// same, the same elements in the same places, every untouched attribute as it was, each set attribute reading back
// as exactly its value, and the own style as `planStyleAttr` planned it. Pure: the service and the fake share it.

import { serializeDeclarations } from './css-safe.ts';
import { decodeAttrValue, scanHtml, startTagAttributes, type ScanTree, type StartTagAttr } from './source-edit.ts';
import { escapeAttribute, planStyleAttr, type StyleChange } from './style-edit.ts';

/** What the person may Replace: a picture or a video the agent wrote, never an inline `<svg>` or anything else. */
export const REPLACE_ONLY_MEDIA_MESSAGE = 'Replace works on pictures and video.';
export const VIDEO_INTO_PICTURE_MESSAGE = "A video can't take a picture's place. Ask the agent to add a video here.";
export const PICTURE_SOURCES_MESSAGE = "This picture has other versions the agent wrote, so it can't be replaced here. Ask the agent.";
export const MEDIA_UNREADABLE_MESSAGE = "This element's tag can't be read safely, so it can't be changed here. Ask the agent.";
export const MEDIA_NOT_EXACT_MESSAGE = "Design Chamber couldn't write this change exactly. Nothing was saved.";
export const CROP_NO_CHANGE_MESSAGE = 'The picture is already cropped that way. Nothing was saved.';

export type MediaTagChange = {
  /** Attributes to set to a value (`src`, `poster`). */
  set: readonly { name: string; value: string }[];
  /** Attributes to drop when present (`srcset`, `sizes`). */
  remove: readonly string[];
  /** Bare attributes to add when absent (`muted`, `playsinline`). */
  bare: readonly string[];
  /** A crop: the own style change, planned by `planStyleAttr`. */
  style: StyleChange | null;
};

export type MediaTagPlan = {
  text: string;
  splice: { from: number; to: number; replacement: string };
  /** The own style's declarations after the edit when it changed (for the ledger), else null. */
  styleAfter: { prop: string; value: string }[] | null;
  styleBefore: { prop: string; value: string }[] | null;
};

export type MediaTagRefusal = 'unreadable' | 'not-exact' | 'too-long' | 'no-change';

const NAME = /^[a-z][a-z-]{0,31}$/;

const valueOf = (text: string, attr: StartTagAttr): string | null => (attr.value === null ? '' : decodeAttrValue(text.slice(attr.value[0], attr.value[1])));

/** Rebuild one start tag with the attribute changes, keeping every gap and untouched attribute as written. */
const rebuildTag = (text: string, lt: number, end: number, tag: string, attrs: readonly StartTagAttr[], change: MediaTagChange): string => {
  const setOf = new Map(change.set.map((one) => [one.name, one.value]));
  const removed = new Set(change.remove);
  let out = text.slice(lt, lt + 1 + tag.length);
  let at = lt + 1 + tag.length;
  for (const attr of attrs) {
    const gap = text.slice(at, attr.range[0]);
    at = attr.range[1];
    if (removed.has(attr.name)) continue;
    const value = setOf.get(attr.name);
    if (value !== undefined) {
      out += `${gap}${attr.name}="${escapeAttribute(value)}"`;
      setOf.delete(attr.name);
    } else out += gap + text.slice(attr.range[0], attr.range[1]);
  }
  const present = new Set(attrs.map((attr) => attr.name));
  for (const [name, value] of setOf) out += ` ${name}="${escapeAttribute(value)}"`;
  for (const name of change.bare) if (!present.has(name)) out += ` ${name}`;
  return out + text.slice(at, end);
};

/** Plan the start-tag change on the element at `index`. `baseDir` is the screen file's folder (for crop values). */
export const planMediaTag = (tree: ScanTree, index: number, change: MediaTagChange, baseDir = ''): MediaTagPlan | MediaTagRefusal => {
  const element = tree.elements[index];
  if (element === undefined) return 'not-exact';
  const names = [...change.set.map((one) => one.name), ...change.remove, ...change.bare];
  if (!names.every((name) => NAME.test(name)) || new Set(names).size !== names.length || names.includes('style')) return 'not-exact';
  const original = startTagAttributes(tree.text, element.startTag[0]);
  if (original === null) return 'unreadable';
  // A touched attribute written twice: a browser uses the first, so neither is touched.
  for (const name of names) if (original.filter((attr) => attr.name === name).length > 1) return 'unreadable';

  // The crop first (its own planner and checks), then the attributes on the text it left.
  let tree1 = tree;
  let styleAfter: MediaTagPlan['styleAfter'] = null;
  let styleBefore: MediaTagPlan['styleBefore'] = null;
  if (change.style !== null) {
    const style = planStyleAttr(tree, index, change.style, baseDir);
    if (style === 'unreadable' || style === 'not-exact' || style === 'too-long') return style;
    if (style !== 'no-change') {
      tree1 = scanHtml(style.text);
      styleAfter = style.after;
      styleBefore = style.before;
    }
  }
  const element1 = tree1.elements[index];
  const attrs1 = element1 === undefined ? null : startTagAttributes(tree1.text, element1.startTag[0]);
  if (element1 === undefined || attrs1 === null) return 'not-exact';
  const tag = rebuildTag(tree1.text, element1.startTag[0], element1.startTag[1], element1.tag, attrs1, change);
  const text = tree1.text.slice(0, element1.startTag[0]) + tag + tree1.text.slice(element1.startTag[1]);
  if (text === tree.text) return 'no-change';
  const from = element.startTag[0];
  const to = element.startTag[1];
  const replacement = text.slice(from, text.length - (tree.text.length - to));
  const plan: MediaTagPlan = { text, splice: { from, to, replacement }, styleAfter, styleBefore };
  return verifyMediaTag(tree, index, change, plan) ? plan : 'not-exact';
};

/** The re-scan (T2): see the file comment. A false here refuses the plan. */
export const verifyMediaTag = (tree: ScanTree, index: number, change: MediaTagChange, plan: MediaTagPlan): boolean => {
  const { from, to, replacement } = plan.splice;
  const original = tree.text;
  const element = tree.elements[index];
  if (element === undefined || from !== element.startTag[0] || to !== element.startTag[1]) return false;
  if (plan.text.length !== original.length - (to - from) + replacement.length) return false;
  if (plan.text.slice(0, from) !== original.slice(0, from) || plan.text.slice(from + replacement.length) !== original.slice(to)) return false;
  // A new attribute value never opens or closes markup (escaped), so the tag still ends where the splice ends.
  if (!replacement.startsWith(`<${original.slice(from + 1, from + 1 + element.tag.length)}`) || !replacement.endsWith('>')) return false;

  const again = scanHtml(plan.text);
  if (again.elements.length !== tree.elements.length) return false;
  const shift = replacement.length - (to - from);
  for (let i = 0; i < tree.elements.length; i += 1) {
    const a = tree.elements[i];
    const b = again.elements[i];
    if (a === undefined || b === undefined || a.tag !== b.tag || a.parent !== b.parent || (a.endTag === null) !== (b.endTag === null)) return false;
    if (b.startTag[0] !== (a.startTag[0] > from ? a.startTag[0] + shift : a.startTag[0])) return false;
  }
  const edited = again.elements[index];
  const before = startTagAttributes(original, from);
  const after = edited === undefined ? null : startTagAttributes(plan.text, edited.startTag[0]);
  if (edited === undefined || edited.startTag[1] !== from + replacement.length || before === null || after === null) return false;

  const touched = new Set([...change.set.map((one) => one.name), ...change.remove, ...change.bare, ...(plan.styleAfter === null ? [] : ['style'])]);
  const kept = (attrs: StartTagAttr[], text: string): string[] => attrs.filter((attr) => !touched.has(attr.name)).map((attr) => text.slice(attr.range[0], attr.range[1]));
  const was = kept(before, original);
  const now = kept(after, plan.text);
  if (was.length !== now.length || was.some((raw, at) => raw !== now[at])) return false;
  for (const { name, value } of change.set) {
    const found = after.filter((attr) => attr.name === name);
    if (found.length !== 1 || found[0]?.quote !== '"' || valueOf(plan.text, found[0]) !== value) return false;
  }
  for (const name of change.remove) if (after.some((attr) => attr.name === name)) return false;
  for (const name of change.bare) if (after.filter((attr) => attr.name === name).length !== 1) return false;
  if (plan.styleAfter !== null) {
    const styles = after.filter((attr) => attr.name === 'style');
    const first = styles[0];
    if (plan.styleAfter.length === 0) return styles.length === 0;
    if (first === undefined || styles.length !== 1 || first.quote !== '"' || valueOf(plan.text, first) !== serializeDeclarations(plan.styleAfter)) return false;
  }
  return true;
};

/** Crop as declarations: the focus point in whole hundredths of a percent, the frame's shape to four places. */
export const cropDeclarations = (crop: { x: number; y: number; aspect: number | null }): { prop: string; value: string }[] => {
  const percent = (value: number): string => `${Math.round(value * 100) / 100}%`;
  const decls = [
    { prop: 'object-fit', value: 'cover' },
    { prop: 'object-position', value: `${percent(crop.x)} ${percent(crop.y)}` },
  ];
  if (crop.aspect !== null) decls.push({ prop: 'aspect-ratio', value: String(Math.round(crop.aspect * 10_000) / 10_000) });
  return decls;
};

/** A crop the op accepts: the focus point inside the picture, a shape from 1:20 to 20:1 or none. */
export const isCrop = (value: unknown): value is { x: number; y: number; aspect: number | null } => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const { x, y, aspect } = value as Record<string, unknown>;
  const inRange = (n: unknown): boolean => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100;
  if (Object.keys(value).some((key) => key !== 'x' && key !== 'y' && key !== 'aspect')) return false;
  return inRange(x) && inRange(y) && (aspect === null || (typeof aspect === 'number' && Number.isFinite(aspect) && aspect >= 0.05 && aspect <= 20));
};
