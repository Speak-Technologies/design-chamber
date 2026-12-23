// Items without a position are placed by Design Chamber (documentation/specs/phase-4-whiteboard-technical.md AD-6).
// Pure and deterministic: the same page always gives the same placement (file order only, no randomness).
//
// - Sizes: a missing `w`/`h` takes the type's default (`defaultSize`), or what the caller measures (`measure`: a
//   picture's pixel size). Text is measured here with the board fonts, as the scene draws it: on its own lines at any
//   length unless its `width` is `fixed`, so its stored `w`/`h` do not size it.
// - A mind map takes the box it is drawn in (its own layout). That box starts left of and above its `x`, `y` (the
//   central topic's corner), so `x`, `y` are worked back from the cell the box lands in, and its `w`/`h` do not size it.
// - An item whose `in` is a section on the page is placed by that section's `arrange` (default `grid`), under the
//   section title, avoiding everything already on the board there. `arrange` applies to direct children only, so a
//   `row` of `grid` sections nests. A section with no `w`/`h` grows to hold what it arranges (+ 40 padding); a stored
//   size that is too small stays (the check reports it), its items laid out as if it were large enough.
// - A section that already has a place and grows for new items must not cover what is not in it: when it would, the new
//   items go to the right of what it holds instead. With no room there either, it grows as it does without neighbours.
// - Everything else goes in rows under the page's content: from (content left, content bottom + 80), rows at most
//   1,600 units wide.
// - Connectors and groups have no box of their own; mind-map topics are never placed here (the map lays them out).
//
// `placementOps` turns a placement into the `set` ops the view saves as one **system** transaction (AD-8: never in
// undo, never in the hand-changes ledger, and it loses to any position the agent writes meanwhile). The open board
// (src/guest/whiteboard/doc.ts) saves it before the user's first edit on the page.

import { BOARD_COORD_MAX, BOARD_ITEM_SIDE_MAX, BOARD_ITEM_SIDE_MIN, BOARD_SECTION_DEPTH_MAX } from '../limits.ts';
import { layoutLayered } from './layered.ts';
import { layoutText } from './fonts/layout.ts';
import { layoutMap, TOPIC_MIN_H, TOPIC_MIN_W } from './mindmap/layout.ts';
import { applyOps } from './ops.ts';
import { isObject, own } from './parse.ts';
import { runsToPlain } from './rich-text.ts';
import { textItemSize } from './scene/look.ts';
import { BOARD_FONTS, BOARD_MAP_LAYOUTS, type BoardFile, type BoardFont, type BoardItem, type BoardOp, type BoardPage, type BoardProps, type RichText } from './schema.ts';
import { createGridIndex, type GridIndex, type SpatialBox } from './spatial.ts';
import { illustrationArt } from './vector.ts';
import { checklistHeight, tasksOf, WIDGET_SIZES, widgetKind } from './widgets.ts';

export type PlacedBox = { x: number; y: number; w: number; h: number };
export type Placement = Map<string, PlacedBox>;

export type PlacementOptions = {
  /** The size of an item without `w`/`h` when the caller can measure it; null falls back to `defaultSize`. */
  measure?: (item: BoardItem) => { w: number; h: number } | null;
};

/** Padding inside a section, and the band its title takes at the top. */
export const SECTION_PADDING = 40;
export const SECTION_TITLE_BAND = 56;
/** Gaps of each `arrange` rule. */
export const GRID_GAP = 24;
export const ROW_GAP = 80;
export const COLUMN_GAP = 24;
/** The page flow for loose items: below the content, rows this wide at most, this far apart. */
export const PAGE_FLOW_TOP_GAP = 80;
export const PAGE_FLOW_ROW_WIDTH = 1_600;
export const PAGE_FLOW_GAP = 80;
/** A text box without a width wraps at this. */
export const TEXT_AUTO_WIDTH_MAX = 480;
export const IMAGE_WIDTH_MAX = 480;

const SECTION_PRESET_SIZES: Readonly<Record<string, { w: number; h: number }>> = Object.freeze({
  free: { w: 800, h: 600 },
  '16:9': { w: 1280, h: 720 },
  '4:3': { w: 1024, h: 768 },
  '1:1': { w: 800, h: 800 },
  '4:5': { w: 800, h: 1000 },
  '9:16': { w: 720, h: 1280 },
  a4: { w: 794, h: 1123 },
  letter: { w: 816, h: 1056 },
  phone: { w: 390, h: 844 },
});

const TYPE_SIZES: Readonly<Record<string, { w: number; h: number }>> = Object.freeze({
  sticky: { w: 200, h: 200 },
  shape: { w: 160, h: 100 },
  section: { w: 800, h: 600 },
  image: { w: 320, h: 240 },
  video: { w: 480, h: 270 },
  mindmap: { w: 480, h: 320 },
  emoji: { w: 64, h: 64 },
  sticker: { w: 120, h: 120 },
  dot: { w: 24, h: 24 },
  linkcard: { w: 320, h: 120 },
  embed: { w: 480, h: 320 },
  'data-part': { w: 480, h: 320 },
  other: { w: 240, h: 160 },
});

/** Rough text metrics when the caller does not measure: an average advance and a line height at the default size. */
const TEXT_ADVANCE = 13;
const TEXT_LINE = 32;
const TABLE_COL_WIDTH = 120;
const TABLE_ROW_HEIGHT = 40;

const num = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
const side = (n: number): number => Math.min(BOARD_ITEM_SIDE_MAX, Math.max(BOARD_ITEM_SIDE_MIN, Math.round(n)));
const coord = (n: number): number => Math.min(BOARD_COORD_MAX, Math.max(-BOARD_COORD_MAX, Math.round(n)));
const hasPosition = (item: BoardItem): boolean => num(item.x) !== undefined && num(item.y) !== undefined;
const positive = (value: unknown): number | undefined => {
  const n = num(value);
  return n !== undefined && n > 0 ? n : undefined;
};

/** Item types without a box of their own. */
const UNBOXED = new Set(['connector', 'group']);

/** The size an item takes when its `w`/`h` are missing (spec defaults; text and tables from their content). */
export const defaultSize = (item: BoardItem): { w: number; h: number } => {
  switch (item.type) {
    case 'section': {
      const preset = own(item, 'preset');
      return SECTION_PRESET_SIZES[typeof preset === 'string' && Object.hasOwn(SECTION_PRESET_SIZES, preset) ? preset : 'free'] ?? { w: 800, h: 600 };
    }
    case 'text': {
      const paragraphs = runsToPlain(own(item, 'text')).split('\n');
      const widest = Math.max(1, ...paragraphs.map((line) => Array.from(line).length)) * TEXT_ADVANCE;
      const w = Math.min(TEXT_AUTO_WIDTH_MAX, Math.max(TEXT_ADVANCE * 4, widest));
      const lines = paragraphs.reduce((sum, line) => sum + Math.max(1, Math.ceil((Array.from(line).length * TEXT_ADVANCE) / w)), 0);
      return { w, h: lines * TEXT_LINE };
    }
    case 'table': {
      const rows = own(item, 'rows');
      const cols = own(item, 'cols');
      const count = Array.isArray(rows) ? Math.max(0, ...rows.map((row) => (Array.isArray(row) ? row.length : 0))) : 0;
      let w = 0;
      for (let c = 0; c < count; c += 1) w += positive(Array.isArray(cols) && isObject(cols[c]) ? own(cols[c] as Record<string, unknown>, 'w') : undefined) ?? TABLE_COL_WIDTH;
      return { w: Math.max(TABLE_COL_WIDTH, w), h: Math.max(TABLE_ROW_HEIGHT, (Array.isArray(rows) ? rows.length : 0) * TABLE_ROW_HEIGHT) };
    }
    case 'illustration': {
      // The drawing's own size; one side given keeps the other in proportion.
      const art = illustrationArt(item);
      if (art.box === null || art.problems.length > 0) break;
      const w = positive(own(item, 'w'));
      const h = positive(own(item, 'h'));
      if (w !== undefined && h === undefined) return { w, h: (art.box.h * w) / art.box.w };
      if (h !== undefined && w === undefined) return { w: (art.box.w * h) / art.box.h, h };
      return { w: art.box.w, h: art.box.h };
    }
    case 'widget': {
      const kind = widgetKind(item);
      if (kind === null) break;
      // A checklist is as tall as its rows.
      return kind === 'checklist' ? { w: WIDGET_SIZES.checklist.w, h: checklistHeight(tasksOf(item).length) } : { ...WIDGET_SIZES[kind] };
    }
    case 'stroke': {
      const points = own(item, 'points');
      let w = 1;
      let h = 1;
      if (Array.isArray(points)) {
        for (let i = 0; i + 1 < points.length; i += 3) {
          w = Math.max(w, num(points[i]) ?? 0);
          h = Math.max(h, num(points[i + 1]) ?? 0);
        }
      }
      return { w, h };
    }
    default:
      break;
  }
  // Own keys only: a type named `constructor` or `toString` must not read a function off Object.prototype.
  return (Object.hasOwn(TYPE_SIZES, item.type) ? TYPE_SIZES[item.type] : TYPE_SIZES.other) ?? { w: 240, h: 160 };
};

/** The box a text item is drawn in (`itemTextBox`): its laid-out words, wrapped only at a width the user fixed. */
const textFrame = (item: BoardItem): { w: number; h: number } => {
  const text = own(item, 'text');
  const fixed = own(item, 'width') === 'fixed' ? (positive(item.w) ?? defaultSize(item).w) : null;
  const layout = layoutText(
    typeof text === 'string' || isObject(text) ? (text as RichText) : undefined,
    { font: BOARD_FONTS.find((one): one is BoardFont => one === own(item, 'font')) ?? 'sans', size: textItemSize(own(item, 'size')) },
    fixed,
  );
  return { w: side(Math.ceil(fixed ?? layout.width)), h: side(Math.ceil(layout.height)) };
};

const sizeOf = (item: BoardItem, options: PlacementOptions): { w: number; h: number } => {
  if (item.type === 'text') return textFrame(item);
  const w = positive(item.w);
  const h = positive(item.h);
  if (w !== undefined && h !== undefined) return { w: side(w), h: side(h) };
  const measured = options.measure?.(item) ?? null;
  const fallback = measured !== null && positive(measured.w) !== undefined && positive(measured.h) !== undefined ? measured : defaultSize(item);
  let size = { w: w ?? fallback.w, h: h ?? fallback.h };
  if (item.type === 'image' && w === undefined && size.w > IMAGE_WIDTH_MAX) size = { w: IMAGE_WIDTH_MAX, h: h ?? (size.h * IMAGE_WIDTH_MAX) / size.w };
  return { w: side(size.w), h: side(size.h) };
};

type Box = SpatialBox;

/** Where a box starts from its item's `x`, `y`: only a mind map's is not there. */
const NO_OFFSET = Object.freeze({ x: 0, y: 0 });

/** The box a mind map is drawn in, from its central topic's corner and on whole board units (as `mapGeometry` draws it). */
const mapFrame = (item: BoardItem): Box => {
  const layout = own(item, 'layout');
  const shape = own(item, 'topicShape');
  const { bounds, boxes } = layoutMap(own(item, 'root'), {
    layout: BOARD_MAP_LAYOUTS.find((one) => one === layout) ?? 'right',
    free: own(item, 'free') === true,
    topicShape: typeof shape === 'string' ? shape : 'rounded',
  });
  if (boxes.length === 0) return { x: 0, y: 0, w: TOPIC_MIN_W, h: TOPIC_MIN_H };
  const x = Math.floor(bounds.x);
  const y = Math.floor(bounds.y);
  return { x, y, w: Math.ceil(bounds.x + bounds.w) - x, h: Math.ceil(bounds.y + bounds.h) - y };
};

/** Boxes placed so far plus the ones already on the board: where a candidate may not go. */
class Space {
  readonly index: GridIndex = createGridIndex();
  private next = 0;
  add(box: Box, id?: string): void {
    this.index.set(id ?? `#${(this.next += 1)}`, box);
  }
  /** The first box in the way of `box` grown by `gap` on its right and bottom edges, ignoring `except`. */
  hit(box: Box, gap: number, except: ReadonlySet<string>): Box | null {
    const probe = { x: box.x, y: box.y, w: box.w + gap, h: box.h + gap };
    let worst: Box | null = null;
    for (const id of this.index.query(probe)) {
      if (except.has(id)) continue;
      const other = this.index.box(id);
      if (other === undefined) continue;
      // Touching is fine: only a real overlap (with the gap) is in the way.
      if (other.x >= probe.x + probe.w || probe.x >= other.x + other.w + gap || other.y >= probe.y + probe.h || probe.y >= other.y + other.h + gap) continue;
      if (worst === null || other.x + other.w > worst.x + worst.w) worst = other;
    }
    return worst;
  }
}

/** Out of moves: a box at the area's left, below everything known, so it is never on top of something. */
const belowAll = (space: Space, area: Area, w: number, h: number, gap: number): Box => {
  let bottom = area.top - gap;
  for (const id of space.index.query(EVERYWHERE)) {
    const box = space.index.box(id);
    if (box !== undefined) bottom = Math.max(bottom, box.y + box.h);
  }
  return { x: area.left, y: bottom + gap, w, h };
};

const EVERYWHERE: Box = Object.freeze({ x: -BOARD_COORD_MAX * 2, y: -BOARD_COORD_MAX * 2, w: BOARD_COORD_MAX * 4, h: BOARD_COORD_MAX * 4 });

/** Upper bound on candidate moves for one arrangement, so a pathological board cannot spin. */
const MOVES_MAX = 200_000;

const meets = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

type Sized = { item: BoardItem; w: number; h: number };
type Area = { left: number; top: number; width: number };

/**
 * `grid`: the next free cell, left to right then down. A candidate in the way of something moves right past it; a row
 * that runs out moves down past the lowest thing that blocked it, so every move makes progress.
 */
const arrangeGrid = (list: readonly Sized[], area: Area, space: Space, except: ReadonlySet<string>, gap: number, budget: { moves: number }): Map<string, Box> => {
  const out = new Map<string, Box>();
  let x = area.left;
  let y = area.top;
  let rowHeight = 0;
  let blockedTo = y;
  for (const { item, w, h } of list) {
    for (;;) {
      if (budget.moves <= 0) {
        const box = belowAll(space, area, w, h, gap);
        out.set(item.id, box);
        space.add(box, item.id);
        break;
      }
      budget.moves -= 1;
      if (x > area.left && x + w > area.left + area.width) {
        y = Math.max(y + rowHeight + gap, blockedTo + gap);
        x = area.left;
        rowHeight = 0;
        blockedTo = y;
      }
      const box = { x, y, w, h };
      const hit = space.hit(box, gap, except);
      if (hit !== null) {
        blockedTo = Math.max(blockedTo, hit.y + hit.h);
        // Past the thing in the way; when that runs off the row, the wrap above moves below it.
        x = Math.max(x + 1, hit.x + hit.w + gap);
        continue;
      }
      out.set(item.id, box);
      space.add(box, item.id);
      x += w + gap;
      rowHeight = Math.max(rowHeight, h);
      break;
    }
  }
  return out;
};

/** `row` (one line left to right) and `column` (top to bottom), in file order, skipping past whatever is in the way. */
const arrangeLine = (list: readonly Sized[], area: Area, space: Space, except: ReadonlySet<string>, axis: 'x' | 'y', gap: number, budget: { moves: number }): Map<string, Box> => {
  const out = new Map<string, Box>();
  let cursor = axis === 'x' ? area.left : area.top;
  for (const { item, w, h } of list) {
    for (;;) {
      budget.moves -= 1;
      const box = axis === 'x' ? { x: cursor, y: area.top, w, h } : { x: area.left, y: cursor, w, h };
      if (budget.moves <= 0) {
        const below = belowAll(space, area, w, h, gap);
        out.set(item.id, below);
        space.add(below, item.id);
        break;
      }
      const hit = space.hit(box, gap, except);
      if (hit !== null) {
        cursor = Math.max(cursor + 1, axis === 'x' ? hit.x + hit.w + gap : hit.y + hit.h + gap);
        continue;
      }
      out.set(item.id, box);
      space.add(box, item.id);
      cursor += (axis === 'x' ? w : h) + gap;
      break;
    }
  }
  return out;
};

/** `flow-down` / `flow-right`: the layered layout over the shapes and the connectors between them, then the rest in a grid below. */
const arrangeFlow = (list: readonly Sized[], area: Area, space: Space, except: ReadonlySet<string>, connectors: readonly BoardItem[], dir: 'down' | 'right', budget: { moves: number }): Map<string, Box> => {
  const shapes = list.filter((entry) => entry.item.type === 'shape');
  const rest = list.filter((entry) => entry.item.type !== 'shape');
  const ids = new Set(shapes.map((entry) => entry.item.id));
  const edges = connectors.flatMap((connector) => {
    const from = own(connector, 'from');
    const to = own(connector, 'to');
    const a = isObject(from) ? own(from, 'item') : undefined;
    const b = isObject(to) ? own(to, 'item') : undefined;
    return typeof a === 'string' && typeof b === 'string' && ids.has(a) && ids.has(b) ? [{ from: a, to: b }] : [];
  });
  const out = new Map<string, Box>();
  let below = area.top;
  if (shapes.length > 0) {
    const laid = layoutLayered(
      shapes.map((entry) => ({ id: entry.item.id, w: entry.w, h: entry.h })),
      edges,
      dir,
    );
    // The whole block moves down past anything in its way.
    let top = area.top;
    for (;;) {
      budget.moves -= 1;
      if (budget.moves <= 0) {
        top = belowAll(space, area, laid.width, laid.height, GRID_GAP).y;
        break;
      }
      const hit = space.hit({ x: area.left, y: top, w: laid.width, h: laid.height }, GRID_GAP, except);
      if (hit === null) break;
      top = Math.max(top + 1, hit.y + hit.h + GRID_GAP);
    }
    for (const entry of shapes) {
      const at = laid.positions.get(entry.item.id) ?? { x: 0, y: 0 };
      const box = { x: area.left + at.x, y: top + at.y, w: entry.w, h: entry.h };
      out.set(entry.item.id, box);
      space.add(box, entry.item.id);
    }
    below = top + laid.height + GRID_GAP;
  }
  for (const [id, box] of arrangeGrid(rest, { ...area, top: below }, space, except, GRID_GAP, budget)) out.set(id, box);
  return out;
};

/**
 * Where every item without a position goes, and the sizes of sections that grow. Only those items are in the answer;
 * nothing already placed moves.
 */
export const placeMissing = (page: BoardPage, options: PlacementOptions = {}): Placement => {
  const items = page.items.filter((item) => isObject(item) && typeof item.id === 'string');
  const byId = new Map<string, BoardItem>();
  for (const item of items) if (!byId.has(item.id)) byId.set(item.id, item);
  const sectionOf = (item: BoardItem): BoardItem | null => {
    const parent = typeof item.in === 'string' ? byId.get(item.in) : undefined;
    return parent !== undefined && parent.type === 'section' && parent !== item ? parent : null;
  };
  /** The chain of sections above an item, nearest first, and whether it loops back or runs past the depth cap. */
  const lineage = (item: BoardItem): { chain: BoardItem[]; broken: boolean } => {
    const chain: BoardItem[] = [];
    const seen = new Set<string>([item.id]);
    for (let at = sectionOf(item); at !== null; at = sectionOf(at)) {
      if (seen.has(at.id) || chain.length > BOARD_SECTION_DEPTH_MAX) return { chain, broken: true };
      seen.add(at.id);
      chain.push(at);
    }
    return { chain, broken: false };
  };
  const ancestors = (item: BoardItem): BoardItem[] => lineage(item).chain;
  const sizes = new Map<string, { w: number; h: number }>();
  const offsets = new Map<string, { x: number; y: number }>();
  for (const item of items) {
    if (UNBOXED.has(item.type)) continue;
    const frame = item.type === 'mindmap' ? mapFrame(item) : null;
    sizes.set(item.id, frame ?? sizeOf(item, options));
    offsets.set(item.id, frame ?? NO_OFFSET);
  }
  const offsetOf = (id: string): { x: number; y: number } => offsets.get(id) ?? NO_OFFSET;
  const placeable = (item: BoardItem): boolean => !UNBOXED.has(item.type);
  const missing = (item: BoardItem): boolean => placeable(item) && !hasPosition(item);
  const growsW = (item: BoardItem): boolean => item.type === 'section' && positive(item.w) === undefined;
  const growsH = (item: BoardItem): boolean => item.type === 'section' && positive(item.h) === undefined;

  /** Items by the section or group they say they are in. */
  const heldIn = new Map<string, BoardItem[]>();
  for (const item of items) {
    if (typeof item.in !== 'string') continue;
    const list = heldIn.get(item.in);
    if (list === undefined) heldIn.set(item.in, [item]);
    else list.push(item);
  }

  // Direct children of each section, in file order; an item in a cycle of `in` is loose.
  const children = new Map<string, BoardItem[]>();
  const loose: BoardItem[] = [];
  for (const item of items) {
    if (!placeable(item)) continue;
    const parent = sectionOf(item);
    // An item in a loop of `in` (or under one) is loose: it has no section to be placed in.
    if (parent === null || lineage(item).broken) {
      if (missing(item)) loose.push(item);
      continue;
    }
    const list = children.get(parent.id);
    if (list === undefined) children.set(parent.id, [item]);
    else list.push(item);
  }

  // Everything already on the board is in the way, at its stored or default size.
  const space = new Space();
  for (const item of items) {
    if (!placeable(item) || !hasPosition(item)) continue;
    const size = sizes.get(item.id) ?? { w: 1, h: 1 };
    const from = offsetOf(item.id);
    space.add({ x: (num(item.x) ?? 0) + from.x, y: (num(item.y) ?? 0) + from.y, w: size.w, h: size.h }, item.id);
  }

  const budget = { moves: MOVES_MAX };
  /** The room an arranged section takes: its size, or more when its items spill past a stored size. */
  const footprints = new Map<string, { w: number; h: number }>();
  const footprint = (item: BoardItem): { w: number; h: number } => footprints.get(item.id) ?? sizes.get(item.id) ?? defaultSize(item);
  const connectors = items.filter((item) => item.type === 'connector');
  /** Boxes of arranged items, relative to their section's corner while the section itself has no position. */
  const relative = new Map<string, Box>();
  const absolute = new Map<string, Box>();

  // Sections deepest first: a section's size is known before its parent arranges it.
  const sections = items.filter((item) => item.type === 'section' && children.has(item.id));
  const depth = new Map(sections.map((section) => [section.id, ancestors(section).length]));
  const order = [...sections].sort((a, b) => (depth.get(b.id) ?? 0) - (depth.get(a.id) ?? 0) || items.indexOf(a) - items.indexOf(b));
  /** The box of an item with a position. */
  const storedBox = (item: BoardItem): Box => {
    const from = offsetOf(item.id);
    // Its size only: a mind map's record holds an x and y too, which are not its place.
    const { w, h } = footprint(item);
    return { x: (num(item.x) ?? 0) + from.x, y: (num(item.y) ?? 0) + from.y, w, h };
  };
  /** The room a section at `origin` needs for `boxes`, never less than its own size. */
  const roomFor = (size: { w: number; h: number }, origin: { x: number; y: number }, boxes: readonly Box[]): { w: number; h: number } => ({
    w: side(boxes.reduce((w, box) => Math.max(w, box.x + box.w - origin.x + SECTION_PADDING), size.w)),
    h: side(boxes.reduce((h, box) => Math.max(h, box.y + box.h - origin.y + SECTION_PADDING), size.h)),
  });
  /** What a section that grows already holds: it is as big when its items' places are saved as it was before. */
  const heldBy = (section: BoardItem): Box[] => (hasPosition(section) && (growsW(section) || growsH(section)) ? (children.get(section.id) ?? []).filter(hasPosition).map(storedBox) : []);
  // As big as they are drawn before anything is added, so a section arranged first knows how far its neighbours reach.
  for (const section of order) {
    const held = heldBy(section);
    if (held.length > 0) footprints.set(section.id, roomFor(sizes.get(section.id) ?? defaultSize(section), { x: num(section.x) ?? 0, y: num(section.y) ?? 0 }, held));
  }
  /** Everything inside a section at any depth, through its groups too. */
  const inside = (section: BoardItem): Set<string> => {
    const out = new Set<string>([section.id]);
    for (const id of out) for (const item of heldIn.get(id) ?? []) out.add(item.id);
    return out;
  };
  for (const section of order) {
    const kids = (children.get(section.id) ?? []).filter(missing);
    const there = heldBy(section);
    if (kids.length === 0 && there.length === 0) continue;
    const size = sizes.get(section.id) ?? defaultSize(section);
    const positioned = hasPosition(section);
    const origin = positioned ? { x: num(section.x) ?? 0, y: num(section.y) ?? 0 } : { x: 0, y: 0 };
    const area = { left: origin.x + SECTION_PADDING, top: origin.y + SECTION_TITLE_BAND, width: Math.max(1, size.w - SECTION_PADDING * 2) };
    // A section not yet placed arranges in a space of its own; it is placed later as a whole.
    const local = positioned ? space : new Space();
    const except = new Set([section.id, ...ancestors(section).map((entry) => entry.id)]);
    const list: Sized[] = kids.map((item) => ({ item, ...footprint(item) }));
    const rule = own(section, 'arrange');
    const arrange = (at: Area, into: Space): Map<string, Box> =>
      rule === 'row'
        ? arrangeLine(list, at, into, except, 'x', ROW_GAP, budget)
        : rule === 'column'
          ? arrangeLine(list, at, into, except, 'y', COLUMN_GAP, budget)
          : rule === 'flow-down' || rule === 'flow-right'
            ? arrangeFlow(list, at, into, except, connectors, rule === 'flow-down' ? 'down' : 'right', budget)
            : arrangeGrid(list, at, into, except, GRID_GAP, budget);
    const drawnSize = (boxes: readonly Box[]): { w: number; h: number } => {
      const room = roomFor(size, origin, boxes);
      return { w: growsW(section) ? room.w : size.w, h: growsH(section) ? room.h : size.h };
    };

    /** Its new items where the section, as it grows for them, covers nothing that is not in it; null when there is no such place. */
    const clearOfOthers = (): Map<string, Box> | null => {
      const mine = inside(section);
      const boxed = items.filter((item) => placeable(item) && hasPosition(item) && !except.has(item.id));
      const members = boxed.filter((item) => mine.has(item.id)).map(storedBox);
      const others = boxed.filter((item) => !mine.has(item.id)).map(storedBox);
      const now = { ...origin, ...drawnSize(there) };
      const tryAt = (put: (into: Space) => Map<string, Box>): Map<string, Box> | null => {
        const into = new Space();
        for (const box of members) into.add(box);
        const boxes = put(into);
        const next = { ...origin, ...drawnSize([...there, ...boxes.values()]) };
        const clear = others.every((other) => (!meets(other, next) || meets(other, now)) && ![...boxes.values()].some((box) => meets(other, box)));
        return clear ? boxes : null;
      };
      const asUsual = tryAt((into) => arrange(area, into));
      // Beside what it holds only when the section can get wider.
      if (asUsual !== null || !growsW(section)) return asUsual;
      const cellW = Math.max(...list.map((entry) => entry.w)) + GRID_GAP;
      const cellH = Math.max(...list.map((entry) => entry.h)) + GRID_GAP;
      const rows = Math.max(1, Math.floor((now.h - SECTION_TITLE_BAND - SECTION_PADDING + GRID_GAP) / cellH));
      const left = members.reduce((x, box) => Math.max(x, box.x + box.w + GRID_GAP), area.left);
      return tryAt((into) => {
        if (rule !== 'column') return arrange({ left, top: area.top, width: Math.ceil(list.length / rows) * cellW }, into);
        const columns = new Map<string, Box>();
        for (let n = 0; n < list.length; n += rows) {
          const column = { left: left + (n / rows) * cellW, top: area.top, width: cellW };
          for (const [id, box] of arrangeLine(list.slice(n, n + rows), column, into, except, 'y', COLUMN_GAP, budget)) columns.set(id, box);
        }
        return columns;
      });
    };
    const clear = positioned && kids.length > 0 && (growsW(section) || growsH(section)) ? clearOfOthers() : null;
    for (const [id, box] of clear ?? []) space.add(box, id);
    const placed = clear ?? arrange(area, local);
    for (const [id, box] of placed) {
      if (positioned) absolute.set(id, box);
      else relative.set(id, { x: box.x - origin.x, y: box.y - origin.y, w: box.w, h: box.h });
    }
    const all = [...there, ...placed.values()];
    const extent = roomFor(size, origin, all);
    const grown = drawnSize(all);
    sizes.set(section.id, { w: side(grown.w), h: side(grown.h) });
    // A section too small for what it holds still takes the room its items need, so nothing lands on them.
    footprints.set(section.id, extent);
    if (positioned) space.add({ x: origin.x, y: origin.y, w: extent.w, h: extent.h }, section.id);
  }

  // Loose items: rows under everything on the page.
  const all = space.index.query(EVERYWHERE);
  let left = 0;
  let bottom = -PAGE_FLOW_TOP_GAP;
  if (all.length > 0) {
    left = Infinity;
    bottom = -Infinity;
    for (const id of all) {
      const box = space.index.box(id);
      if (box === undefined) continue;
      left = Math.min(left, box.x);
      bottom = Math.max(bottom, box.y + box.h);
    }
  }
  const flow = arrangeGrid(
    loose.map((item) => ({ item, ...footprint(item) })),
    { left, top: bottom + PAGE_FLOW_TOP_GAP, width: PAGE_FLOW_ROW_WIDTH },
    space,
    new Set(),
    PAGE_FLOW_GAP,
    budget,
  );
  for (const [id, box] of flow) absolute.set(id, box);

  // Children of sections that had no position follow their section, outermost first.
  const resolve = [...order].reverse();
  for (const section of resolve) {
    const at = absolute.get(section.id) ?? (hasPosition(section) ? { x: num(section.x) ?? 0, y: num(section.y) ?? 0, w: 0, h: 0 } : undefined);
    if (at === undefined) continue;
    for (const child of children.get(section.id) ?? []) {
      const rel = relative.get(child.id);
      if (rel !== undefined && !absolute.has(child.id)) absolute.set(child.id, { x: at.x + rel.x, y: at.y + rel.y, w: rel.w, h: rel.h });
    }
  }

  const out: Placement = new Map();
  for (const item of items) {
    const box = absolute.get(item.id);
    if (box !== undefined && missing(item)) {
      // The stored or grown size, not the footprint: a section keeps the size the file gave it.
      const size = sizes.get(item.id) ?? { w: box.w, h: box.h };
      const from = offsetOf(item.id);
      out.set(item.id, { x: coord(box.x - from.x), y: coord(box.y - from.y), w: side(size.w), h: side(size.h) });
    } else if (item.type === 'section' && hasPosition(item) && (growsW(item) || growsH(item)) && children.has(item.id)) {
      const size = sizes.get(item.id);
      if (size !== undefined) out.set(item.id, { x: num(item.x) ?? 0, y: num(item.y) ?? 0, w: size.w, h: size.h });
    }
  }
  return out;
};

/** The `set` ops that write a placement: position for items that had none, sizes only where they were missing. */
export const placementOps = (page: BoardPage, placement: Placement): BoardOp[] => {
  const ops: BoardOp[] = [];
  for (const item of page.items) {
    const box = placement.get(item.id);
    if (box === undefined) continue;
    const props: BoardProps = {};
    if (!hasPosition(item)) Object.assign(props, { x: box.x, y: box.y });
    if (positive(item.w) === undefined) props.w = box.w;
    if (positive(item.h) === undefined) props.h = box.h;
    if (Object.keys(props).length > 0) ops.push({ op: 'set', id: item.id, props });
  }
  return ops;
};

/**
 * The ops that save where a page's items without a position are drawn; none when the file says it for all of them.
 * Positions only: a section or a table without a size keeps growing for what is added to it.
 */
export const missingPlacementOps = (page: BoardPage): BoardOp[] => {
  if (!page.items.some((item) => !UNBOXED.has(item.type) && !hasPosition(item))) return [];
  const placement = placeMissing(page);
  return page.items.flatMap((item): BoardOp[] => {
    const box = hasPosition(item) ? undefined : placement.get(item.id);
    return box === undefined ? [] : [{ op: 'set', id: item.id, props: { x: box.x, y: box.y } }];
  });
};

/**
 * `before` with the placement a save carries already in it, so that the hand-changes list (AD-20) counts only what the
 * user did. In a save, the first `set` that gives an item its missing position, and nothing else, is Design Chamber's:
 * the editor places a page before it applies an edit there. Later ones are the user's.
 */
export const withSavedPlacement = (before: BoardFile, ops: readonly BoardOp[]): BoardFile => {
  const waiting = new Set(before.pages.flatMap((page) => page.items.filter((item) => !UNBOXED.has(item.type) && !hasPosition(item)).map((item) => item.id)));
  if (waiting.size === 0) return before;
  const placing = ops.filter((op) => op.op === 'set' && Object.keys(op.props).every((key) => key === 'x' || key === 'y') && waiting.delete(op.id));
  return placing.length === 0 ? before : applyOps(before, placing).board;
};
