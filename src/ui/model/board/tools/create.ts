// Creating items with the tools (requirement spec "Sticky notes", "Text", "Shape menu", "Sections"; WB AD-7, AD-14):
// the box a click or a drag makes, snapped like a resize, and the `add` operation (plus, for a section drawn around
// items, the `in` of each item it now holds) that saves it as one transaction. New ids come from `freeId`; a click
// makes the item at its default size, centred on the point. Pure.

import { BOARD_COORD_MAX, BOARD_ITEM_SIDE_MAX, BOARD_SECTION_DEPTH_MAX } from '../../../../shared/limits.ts';
import { freeId } from '../../../../shared/board/ops.ts';
import { defaultSize } from '../../../../shared/board/placement.ts';
import type { BoardItem, BoardOp, BoardPage, RichText } from '../../../../shared/board/schema.ts';
import type { JsonObject, JsonValue } from '../../../../shared/types.ts';
import type { ShapeChoice } from '../../../whiteboard/chrome/port.ts';
import { kindOf, keepsSquare } from '../shapes-menu-model.ts';
import { dropContainer } from '../commit-ops.ts';
import { boxContains, boxesTouch, roundUnit, type Box, type Point } from '../geometry.ts';
import { snapResize, type SnapGuide } from '../snap.ts';
import { ancestorsOf, buildItemTable, type ItemTable, type ViewItem } from '../view-items.ts';
import type { ToolStyle } from './style.ts';

export type CreateKind = 'sticky' | 'text' | 'shape' | 'section';

/** Screen px a pointer must travel before a press becomes a drag (a shorter one is a click). */
export const DRAG_START_PX = 4;

/** The smallest box a drag makes, board units, per kind (a smaller drag is grown to it). */
export const CREATE_MIN: Readonly<Record<CreateKind, { w: number; h: number }>> = Object.freeze({
  sticky: { w: 40, h: 40 },
  text: { w: 24, h: 12 },
  shape: { w: 8, h: 8 },
  section: { w: 120, h: 80 },
});

/** An item as the tools see it: what the view drew, by id, in z-order. */
export type ToolItem = { id: string; type: string; frame: ViewItem['frame']; z: number; locked: boolean; parent: string | null; /** A shape's kind (`rect`, `pill`, `cloud`...): connector ends meet its outline. */ shape?: string; collapsed?: boolean };

/** A table the view models understand, from the tools' list (box hits; enough for containers and snapping). */
export const toolTable = (items: readonly ToolItem[]): ItemTable =>
  buildItemTable(items.map((item) => ({ ...item, aabb: { x: item.frame.x, y: item.frame.y, w: item.frame.w, h: item.frame.h }, hit: item.type === 'connector' ? { kind: 'line', points: [], width: 0 } : { kind: 'box' } })));

const clampCoord = (n: number): number => Math.max(-BOARD_COORD_MAX, Math.min(BOARD_COORD_MAX, n));
const clampSide = (n: number, min: number): number => Math.max(min, Math.min(BOARD_ITEM_SIDE_MAX, n));

/** The size a click makes. Shapes and stickies take the file's defaults; text starts one line tall and grows as typed. */
export const clickSize = (kind: CreateKind, shape?: ShapeChoice): { w: number; h: number } => {
  const probe = { id: 'probe', type: kind, ...(shape !== undefined ? { shape: kindOf(shape) } : {}) } as BoardItem;
  const size = defaultSize(probe);
  // A circle is a round ellipse: square, as wide as the ellipse is tall.
  return shape !== undefined && keepsSquare(shape) ? { w: size.h, h: size.h } : size;
};

/** The box a click at `at` makes: the default size, centred on the point. */
export const clickBox = (kind: CreateKind, at: Point, shape?: ShapeChoice): Box => {
  const size = clickSize(kind, shape);
  return { x: roundUnit(clampCoord(at.x - size.w / 2)), y: roundUnit(clampCoord(at.y - size.h / 2)), w: size.w, h: size.h };
};

export type DragBoxInput = {
  kind: CreateKind;
  start: Point;
  now: Point;
  /** Shift: a square (a sticky keeps its square anyway). */
  keepRatio: boolean;
  /** Alt: from the centre out. */
  fromCenter: boolean;
  /** Board units within which an edge snaps (`SNAP_PX / scale`); 0 skips snapping (Ctrl/Cmd held). */
  threshold: number;
  grid: number | null;
  candidates: readonly Box[];
};

/**
 * The box a drag makes. The corner under the pointer snaps to other items' edges and centres and to the grid, the
 * way a resize does (AD-14). Never smaller than the kind's minimum.
 */
export const dragBox = (input: DragBoxInput): { box: Box; guides: SnapGuide[] } => {
  const min = CREATE_MIN[input.kind];
  let dx = input.now.x - input.start.x;
  let dy = input.now.y - input.start.y;
  if (input.keepRatio || input.kind === 'sticky') {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    dx = Math.sign(dx || 1) * side;
    dy = Math.sign(dy || 1) * side;
  }
  const raw: Box = input.fromCenter
    ? { x: input.start.x - Math.abs(dx), y: input.start.y - Math.abs(dy), w: Math.abs(dx) * 2, h: Math.abs(dy) * 2 }
    : { x: Math.min(input.start.x, input.start.x + dx), y: Math.min(input.start.y, input.start.y + dy), w: Math.abs(dx), h: Math.abs(dy) };
  let box = raw;
  let guides: SnapGuide[] = [];
  if (input.threshold > 0 && !input.keepRatio && input.kind !== 'sticky' && !input.fromCenter) {
    const edges = { x: dx >= 0 ? (2 as const) : (0 as const), y: dy >= 0 ? (2 as const) : (0 as const) };
    const snapped = snapResize(raw, edges, input.candidates, { threshold: input.threshold, grid: input.grid });
    box = {
      x: edges.x === 0 ? raw.x + snapped.dx : raw.x,
      y: edges.y === 0 ? raw.y + snapped.dy : raw.y,
      w: edges.x === 0 ? raw.w - snapped.dx : raw.w + snapped.dx,
      h: edges.y === 0 ? raw.h - snapped.dy : raw.h + snapped.dy,
    };
    guides = snapped.guides;
  }
  const w = clampSide(box.w, min.w);
  const h = clampSide(box.h, min.h);
  // Grown to the minimum away from the start point, so the box never jumps under the pointer's anchor.
  const x = box.w >= min.w ? box.x : dx >= 0 ? box.x : box.x + box.w - w;
  const y = box.h >= min.h ? box.y : dy >= 0 ? box.y : box.y + box.h - h;
  return { box: { x: roundUnit(clampCoord(x)), y: roundUnit(clampCoord(y)), w: roundUnit(w), h: roundUnit(h) }, guides };
};

/** True when no other page, item or topic on this page has the id (the doc's `taken` covers the other pages). */
export const pageTaken = (page: BoardPage): ((id: string) => boolean) => {
  const ids = new Set<string>([page.id, ...page.items.map((item) => item.id)]);
  return (id) => ids.has(id);
};

/** Sections deep enough that another inside them would pass `BOARD_SECTION_DEPTH_MAX`. */
const sectionDepth = (table: ItemTable, id: string): number => 1 + ancestorsOf(table, id).filter((a) => table.byId.get(a)?.type === 'section').length;

/** The section a new box goes into: the innermost one holding its centre, unless that would nest sections too deep. */
export const containerFor = (table: ItemTable, kind: CreateKind, box: Box): string | null => {
  const id = dropContainer(table, { ...box, rotation: 0 }, new Set());
  if (id === null) return null;
  if (kind === 'section' && sectionDepth(table, id) >= BOARD_SECTION_DEPTH_MAX) return null;
  return id;
};

export type NewItem = {
  id: string;
  /** One transaction: the `add`, and for a section the `in` of each item it now holds. */
  ops: BoardOp[];
  item: JsonObject;
};

export type NewItemInput = {
  kind: CreateKind;
  page: BoardPage;
  box: Box;
  /** True when the box came from a drag (a text item then keeps its width). */
  dragged: boolean;
  shape?: ShapeChoice;
  style: ToolStyle;
  items: readonly ToolItem[];
  taken: (id: string) => boolean;
  /** Text typed into a new text item (the text tool adds it only once there is some). */
  text?: RichText;
};

/** "Section 3": the next free number among this page's sections. */
export const nextSectionTitle = (page: BoardPage): string => {
  const titles = new Set(page.items.filter((item) => item.type === 'section' && typeof item.title === 'string').map((item) => item.title as string));
  let n = page.items.filter((item) => item.type === 'section').length + 1;
  while (titles.has(`Section ${n}`)) n += 1;
  return `Section ${n}`;
};

const ID_BASE: Readonly<Record<CreateKind, string>> = Object.freeze({ sticky: 'sticky', text: 'text', shape: 'shape', section: 'section' });

/** A fresh id for a new item of `base`: `sticky_2`, `sticky_3`, ... (never one the board has). */
export const newId = (base: string, taken: (id: string) => boolean): string => freeId(`${base}_1`, taken);

/** The new item, with the style the tool remembers, and the operations that add it. */
export const newItemOps = (input: NewItemInput): NewItem => {
  const table = toolTable(input.items);
  const id = newId(ID_BASE[input.kind], input.taken);
  const container = containerFor(table, input.kind, input.box);
  const { x, y, w, h } = input.box;
  const item: JsonObject = { id, type: input.kind, x, y, w, h };
  const style = input.style;
  switch (input.kind) {
    case 'sticky':
      if (style.sticky.color !== null) item.color = style.sticky.color;
      break;
    case 'text':
      // Safe: rich text is plain JSON (strings, booleans, numbers, arrays and objects of them).
      if (input.text !== undefined) item.text = input.text as JsonValue;
      if (style.text.color !== null) item.color = style.text.color;
      if (style.text.size !== null) item.size = style.text.size;
      if (style.text.font !== null) item.font = style.text.font;
      if (input.dragged) item.width = 'fixed';
      break;
    case 'shape':
      item.shape = kindOf(input.shape ?? style.shape.kind);
      if (style.shape.color !== null) item.color = style.shape.color;
      if (style.shape.fill !== null) item.fill = style.shape.fill;
      break;
    case 'section':
      item.title = nextSectionTitle(input.page);
      if (style.section.color !== null) item.color = style.section.color;
      break;
  }
  if (container !== null) item.in = container;
  const ops: BoardOp[] = [];
  let index: number | undefined;
  if (input.kind === 'section') {
    // The items wholly inside, at the level the section joins, move into it; the section goes under everything it
    // covers (but above the section that holds it), so it never hides what was there.
    const adopt: string[] = [];
    let lowest = Infinity;
    for (const other of input.items) {
      if (other.id === container || (container !== null && ancestorsOf(table, container).includes(other.id))) continue;
      const box = { x: other.frame.x, y: other.frame.y, w: other.frame.w, h: other.frame.h };
      if (!boxesTouch(box, input.box)) continue;
      lowest = Math.min(lowest, other.z);
      if (other.type !== 'connector' && other.parent === container && !other.locked && other.frame.rotation % 360 === 0 && boxContains(input.box, box)) adopt.push(other.id);
    }
    const floor = container !== null ? (table.byId.get(container)?.z ?? -1) + 1 : 0;
    if (Number.isFinite(lowest)) index = Math.max(floor, lowest);
    ops.push(index === undefined ? { op: 'add', page: input.page.id, item } : { op: 'add', page: input.page.id, item, index });
    for (const child of adopt) ops.push({ op: 'set', id: child, props: { in: id } });
    return { id, ops, item };
  }
  ops.push({ op: 'add', page: input.page.id, item });
  return { id, ops, item };
};
