// The Layers panel's tree (documentation/specs/phase-4-library-and-canvas-technical.md AD-H4, AD-H5, AD-H6; WP-C5b),
// built from the SOURCE of the screen file (`GET /designs/:slug/source`), never from the frame: a script-made element
// is not in the source, so it never gets a row (it can't be edited, AD-H1). Pure, for the page and the fake.
//
// Rows are the elements inside `<body>` a style or element edit may touch (`isEditableElement`: no script, style,
// template, head content or the inside of an `<svg>`), in document order with their depth. Each row says what the
// panel shows (tag, id, a short text head), whether it is a group Design Chamber made (`<div data-dc-group>` with no
// other attribute, which Ungroup can unwrap), a picture slot's name (`data-dc-slot`), and whether it is a picture, a
// video or an inline SVG (Replace takes the first two). `selector` is today's `highlight` path: selecting a row
// highlights the element in the frame, and the frame's own report of what it selected is the target every edit
// sends (AD-H1), never one made here. Lock state is the layout's (`locks.elements` anchors, resolved in the frame
// like pins) and hiding is view state: neither is here.

import { bodyOf, editableElements, stepsOfIndex, targetSelector } from './element-target.ts';
import { LAYERS_NODES_MAX } from './limits.ts';
import { decodeAttrValue, decodeTextHead, normalizeText, startTagAttributes, type ScanTree } from './source-edit.ts';

export const LAYERS_TOO_MANY_MESSAGE = 'Too many elements to list. Select on the artboard instead.';
export const LAYERS_NO_BODY_MESSAGE = "This screen's elements can't be listed. Select on the artboard instead.";

/** How many characters of an element's own text a row shows. */
export const LAYER_TEXT_MAX = 40;

export type LayerMedia = 'picture' | 'video' | 'svg';

export type LayerRow = {
  /** The element's index in the scan (`scanHtml`). */
  index: number;
  /** 0 for a child of `<body>`. */
  depth: number;
  tag: string;
  /** The decoded id, or null. */
  id: string | null;
  /** The first words of the element's text (markup skipped, as `textContent` reads it), at most `LAYER_TEXT_MAX`; '' when none. */
  text: string;
  /** `:nth-of-type` path from `body` for `highlight`; null when the path can't be written. */
  selector: string | null;
  /** A `<div data-dc-group>` with no other attribute: a group Design Chamber made, which Ungroup unwraps. */
  group: boolean;
  /** A picture slot's name (`data-dc-slot`), or null. */
  slot: string | null;
  media: LayerMedia | null;
  /** Rows directly inside this one. */
  children: number;
};

export type LayersTree = { rows: LayerRow[]; message: string | null };

const mediaOf = (tag: string): LayerMedia | null => (tag === 'img' ? 'picture' : tag === 'video' ? 'video' : tag === 'svg' ? 'svg' : null);

/** The rows of a scanned screen; past `LAYERS_NODES_MAX` rows, none and the sentence. */
export const layersOf = (tree: ScanTree): LayersTree => {
  // The same <body> the ops find elements under (explicit, at the top or straight inside <html>).
  const body = bodyOf(tree);
  if (body === null) return { rows: [], message: LAYERS_NO_BODY_MESSAGE };
  const rows: LayerRow[] = [];
  const editable = editableElements(tree);
  // Carried from each parent (it always comes before its children in the scan), so deep nesting stays linear:
  // `within[i]` says i is <body> or inside it, `carried[i]` is the nearest row at or above i below <body>.
  const within: boolean[] = [];
  const carried: (LayerRow | undefined)[] = [];
  within[body] = true;
  for (let index = body + 1; index < tree.elements.length; index += 1) {
    const element = tree.elements[index];
    if (element === undefined) continue;
    const parent = element.parent;
    const insideBody = parent !== -1 && parent < index && within[parent] === true;
    within[index] = insideBody;
    // Inside <body> only: the nearest row ancestor (or body) gives the depth.
    const parentRow = insideBody && parent !== body ? carried[parent] : undefined;
    carried[index] = parentRow;
    if (!insideBody || editable[index] !== true) continue;
    if (rows.length >= LAYERS_NODES_MAX) return { rows: [], message: LAYERS_TOO_MANY_MESSAGE };
    const attrs = startTagAttributes(tree.text, element.startTag[0]) ?? [];
    const valueOf = (name: string): string | null => {
      const attr = attrs.find((one) => one.name === name);
      if (attr === undefined) return null;
      return attr.value === null ? '' : decodeAttrValue(tree.text.slice(attr.value[0], attr.value[1]));
    };
    const steps = stepsOfIndex(tree, index);
    const own = element.endTag === null ? '' : normalizeText(decodeTextHead(tree.text, element.inner[0], Math.min(element.inner[1], element.inner[0] + LAYER_TEXT_MAX * 8)).text);
    const row: LayerRow = {
      index,
      depth: parentRow === undefined ? 0 : parentRow.depth + 1,
      tag: element.tag,
      id: element.id?.decoded ?? null,
      text: own.length > LAYER_TEXT_MAX ? `${own.slice(0, LAYER_TEXT_MAX - 1)}…` : own,
      selector: steps === null ? null : targetSelector({ steps, id: null, className: '', textHead: '' }),
      group: element.tag === 'div' && attrs.length === 1 && attrs[0]?.name === 'data-dc-group',
      slot: element.tag === 'img' || element.tag === 'video' ? valueOf('data-dc-slot') : null,
      media: mediaOf(element.tag),
      children: 0,
    };
    if (parentRow !== undefined) parentRow.children += 1;
    rows.push(row);
    carried[index] = row;
  }
  return { rows, message: null };
};
