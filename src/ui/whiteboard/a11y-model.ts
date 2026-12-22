// The accessibility mirror's words and order (WB AD-19): what each item is called ("Sticky, yellow: Pricing tiers"),
// the reading order Tab walks (left to right, top to bottom, a section's members right after it), and which items get a
// node now (at most 200: the focused one, the selection and the items near the view). Pure: no DOM. Every item name is
// agent-written text; it is cut to a length and stripped of control characters here, and the tree sets it as an
// attribute and `textContent`, never as markup.

import { partTargetOf } from '../../shared/data/part-ref.ts';
import { readStroke } from '../../shared/board/ink/stroke.ts';
import { counterReading, formatClock, tasksOf, timerSecondsOf, widgetKind, widgetTitle } from '../../shared/board/widgets.ts';
import { stickerOf } from '../../shared/board/stickers.ts';
import { mediaLabel } from '../model/board/media/insert-plan.ts';
import { tableLabel } from '../model/board/table/table-edit.ts';
import type { BoardItem, BoardPage, RichText } from '../../shared/board/schema.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import { typeName } from './chrome/format-model.ts';

/** Nodes the mirror holds at once. */
export const A11Y_NODES_MAX = 200;
/** Words of an item's text in its name. */
const TEXT_MAX = 80;
/** Items within this many board units of a row count as one row when ordering (a sticky a little higher than its neighbour). */
const ROW_BAND = 40;

export type ItemBox = { x: number; y: number; w: number; h: number };

/** The plain text of a rich text: blocks joined by a space. */
export const plainText = (text: RichText | undefined): string => {
  if (text === undefined) return '';
  if (typeof text === 'string') return text;
  const blocks = Array.isArray(text.blocks) ? text.blocks : [];
  return blocks.map((block) => (Array.isArray(block.runs) ? block.runs.map((run) => (typeof run.t === 'string' ? run.t : '')).join('') : '')).join(' ');
};

const clean = (text: string, max = TEXT_MAX): string => {
  const flat = stripDisplayControls(text.replace(/\s+/g, ' ')).trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

const SHAPE_NAMES: Readonly<Record<string, string>> = Object.freeze({ rect: 'Rectangle', rounded: 'Rounded rectangle', ellipse: 'Ellipse', diamond: 'Diamond' });

/** "yellow", or "custom colour" for a value that is not a palette name. */
export const colorWords = (color: unknown): string => {
  if (typeof color !== 'string' || color === '') return '';
  if (color.startsWith('#') || color.startsWith('token:')) return 'custom colour';
  return clean(color, 20);
};

export type LabelContext = {
  /** Items of the page by id, to name a connector's ends and count a section's members. */
  byId: ReadonlyMap<string, BoardItem>;
  /** Members per container id. */
  members: ReadonlyMap<string, number>;
};

/** What a connector end points at, in words. */
const endWords = (end: unknown, ctx: LabelContext): string => {
  if (typeof end === 'object' && end !== null && typeof (end as { item?: unknown }).item === 'string') {
    const target = ctx.byId.get((end as { item: string }).item);
    if (!target) return 'a missing item';
    return textOf(target) || typeName(target.type).toLowerCase();
  }
  return 'a point';
};

/** The words an item carries: its text, a section's title or a picture's alt text. */
export const textOf = (item: BoardItem): string => {
  switch (item.type) {
    case 'section':
      return clean(typeof item.title === 'string' ? item.title : '');
    case 'image':
    case 'video':
      return clean(typeof item.alt === 'string' ? item.alt : '');
    case 'mindmap': {
      const root = item.root as { text?: RichText } | undefined;
      return clean(plainText(root?.text));
    }
    default:
      return clean(plainText(item.text as RichText | undefined));
  }
};

/** An item's accessible name. */
export const itemLabel = (item: BoardItem, ctx: LabelContext): string => {
  const text = textOf(item);
  const locked = item.lock === true ? ', locked' : '';
  switch (item.type) {
    case 'sticky': {
      const color = colorWords(item.color);
      return `${color ? `Sticky, ${color}` : 'Sticky'}${text ? `: ${text}` : ', empty'}${locked}`;
    }
    case 'text':
      return `Text${text ? `: ${text}` : ', empty'}${locked}`;
    case 'shape': {
      const shape = typeof item.shape === 'string' ? item.shape : 'rect';
      const name = (Object.hasOwn(SHAPE_NAMES, shape) ? SHAPE_NAMES[shape] : undefined) ?? 'Shape';
      return `${name}${text ? `: ${text}` : ''}${locked}`;
    }
    case 'section': {
      const count = ctx.members.get(item.id) ?? 0;
      return `Section${text ? ` ${text}` : ''}, ${count} ${count === 1 ? 'item' : 'items'}${locked}`;
    }
    case 'connector': {
      const label = typeof item.label === 'string' ? clean(item.label, 40) : '';
      return `Connector from ${endWords(item.from, ctx)} to ${endWords(item.to, ctx)}${label ? `, labelled ${label}` : ''}${locked}`;
    }
    case 'mindmap':
      return `Mind map${text ? `: ${text}` : ''}${locked}`;
    case 'image':
    case 'video':
      // "Picture: sunset.png, alt text Sunset over the bay": the file's name, then what the alt text says.
      return `${mediaLabel(item.type, item.src, item.alt)}${locked}`;
    case 'table':
      return `${tableLabel(item)}${locked}`;
    case 'illustration': {
      // The layers are the only words a drawing has.
      const layers = Array.isArray(item.layers) ? (item.layers as unknown[]) : [];
      const names = layers.map((layer) => (typeof layer === 'object' && layer !== null && typeof (layer as { name?: unknown }).name === 'string' ? (layer as { name: string }).name : '')).filter((name) => name !== '');
      return `Illustration${names.length > 0 ? `: ${clean(names.slice(0, 6).join(', '), 80)}` : ''}${locked}`;
    }
    case 'widget': {
      const title = clean(widgetTitle(item), 60);
      const kind = widgetKind(item);
      if (kind === 'counter') {
        const reading = counterReading([...ctx.byId.values()], item);
        return `Counter${title ? ` ${title}` : ''}: ${reading.count}, ${clean(reading.caption, 80)}${locked}`;
      }
      if (kind === 'checklist') {
        const tasks = tasksOf(item);
        return `Checklist${title ? ` ${title}` : ''}, ${tasks.filter((task) => task.done).length} of ${tasks.length} done${locked}`;
      }
      if (kind === 'timer') return `Timer${title ? ` ${title}` : ''}, ${formatClock(timerSecondsOf(item))}${locked}`;
      return `Widget that isn’t available${locked}`;
    }
    case 'data-part': {
      const target = partTargetOf(item.ref);
      return target === null ? `Data part that isn’t there any more${locked}` : `Data part: ${target.part} on ${target.slug}${locked}`;
    }
    case 'group':
      return `Group${locked}`;
    case 'stroke': {
      // "Pen drawing, 38 points": a drawing has no words, so the brush and the length say what it is.
      const stroke = readStroke(item);
      if (stroke === null) return `Drawing${locked}`;
      const n = stroke.points.length;
      return `${stroke.brush.label} drawing, ${n} ${n === 1 ? 'point' : 'points'}${locked}`;
    }
    case 'sticker': {
      const def = stickerOf(item.name);
      return `Sticker: ${def === null ? 'unknown' : def.label.toLowerCase()}${locked}`;
    }
    default:
      return Object.hasOwn(KNOWN, item.type) ? `${typeName(item.type)}${text ? `: ${text}` : ''}${locked}` : `Unknown item: ${clean(item.type, 30) || 'no type'}${locked}`;
  }
};

const KNOWN: Readonly<Record<string, true>> = Object.freeze({ table: true, stroke: true, sticker: true, emoji: true, dot: true, linkcard: true, illustration: true, widget: true, embed: true });

export const labelContext = (page: BoardPage): LabelContext => {
  const byId = new Map<string, BoardItem>();
  const members = new Map<string, number>();
  for (const item of page.items) {
    byId.set(item.id, item);
    if (typeof item.in === 'string') members.set(item.in, (members.get(item.in) ?? 0) + 1);
  }
  return { byId, members };
};

/**
 * Reading order: items in a container are ordered by row (top to bottom, within a band) then left to right; a section
 * or group is followed by its own members before the next sibling. `boxes` holds each item's frame (placed by the
 * scene, so an item the file left unplaced still has a place); an item without one sorts last, in file order.
 */
export const readingOrder = (items: readonly BoardItem[], boxes: ReadonlyMap<string, ItemBox>): string[] => {
  const ids = new Set(items.map((item) => item.id));
  const children = new Map<string | null, BoardItem[]>();
  for (const item of items) {
    const parent = typeof item.in === 'string' && ids.has(item.in) && item.in !== item.id ? item.in : null;
    const list = children.get(parent) ?? [];
    list.push(item);
    children.set(parent, list);
  }
  const order = new Map(items.map((item, index) => [item.id, index]));
  const rank = (item: BoardItem): [number, number, number] => {
    const box = boxes.get(item.id);
    if (!box) return [Number.MAX_SAFE_INTEGER, 0, order.get(item.id) ?? 0];
    return [Math.floor(box.y / ROW_BAND), box.x, order.get(item.id) ?? 0];
  };
  const sorted = (list: BoardItem[]): BoardItem[] =>
    [...list].sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      return ra[0] - rb[0] || ra[1] - rb[1] || ra[2] - rb[2];
    });
  const out: string[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null): void => {
    for (const item of sorted(children.get(parent) ?? [])) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item.id);
      walk(item.id);
    }
  };
  walk(null);
  return out;
};

/** The id before or after `current` in the order, or null at either end (Tab leaves the board there). */
export const stepOrder = (order: readonly string[], current: string | null, direction: 1 | -1): string | null => {
  if (order.length === 0) return null;
  if (current === null) return direction === 1 ? (order[0] ?? null) : (order[order.length - 1] ?? null);
  const at = order.indexOf(current);
  if (at < 0) return direction === 1 ? (order[0] ?? null) : (order[order.length - 1] ?? null);
  return order[at + direction] ?? null;
};

/**
 * The ids that get a mirror node: the focused item, the selection, then the items nearest the view's centre, up to
 * `max`. `near` is already ordered by closeness (the tree computes it from the camera).
 */
export const mirrorIds = (focused: string | null, selection: readonly string[], near: readonly string[], max = A11Y_NODES_MAX): string[] => {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of [...(focused === null ? [] : [focused]), ...selection, ...near]) {
    if (seen.has(id) || out.length >= max) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
};

/** What a selection change says out loud when the mirror's own name is not enough: a count. */
export const selectionAnnouncement = (labels: readonly string[]): string => {
  if (labels.length <= 1) return '';
  return `${labels.length} items selected`;
};

export const pageAnnouncement = (title: string, count: number): string => `${clean(title, 40) || 'Board page'}, ${count} ${count === 1 ? 'item' : 'items'}`;
