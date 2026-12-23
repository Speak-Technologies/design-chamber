// The board check's findings (documentation/specs/phase-4-whiteboard-technical.md AD-26 "Findings"). Pure: the
// rules run on the placed, laid-out model the editor draws (scene/build.ts over the board with placement's boxes
// applied), so the pictures, the findings and the user's screen agree.
//
// Board text is data: a finding carries ids (already checked against `BOARD_ID_PATTERN`), numbers, closed words in
// `params`, and at most a short cleaned excerpt in `detail`. The agent-facing sentences are built from these in
// src/service/check/report-text.ts; the `RULES` rows in src/shared/checks.ts are the fallback from code and params.
//
// Bounded on hostile input: every loop is over the parsed board, which `parseBoard` already capped
// (`BOARD_ITEMS_MAX` items, `BOARD_PAGES_MAX` pages); the pairwise rules sweep by x and stop keeping findings after
// `CHECK_FINDINGS_PER_CODE` of a code (the rest are only counted). `in` chains are walked with a step cap.

import { cleanDetail } from '../checks.ts';
import { contrastRatio, minContrastFor, parseCssColor, type Rgba } from '../color.ts';
import {
  BOARD_FAR_UNITS,
  BOARD_ID_PATTERN,
  BOARD_LOOSE_END_UNITS,
  BOARD_OVERLAP_SHARE,
  BOARD_SECTION_DEPTH_MAX,
  BOARD_GROUP_DEPTH_MAX,
  BOARD_TINY_TEXT_UNITS,
  CHECK_FINDINGS_PER_CODE,
} from '../limits.ts';
import type { CheckCode, CheckFindingData, CheckParams, Rect } from '../types.ts';
import { stripInvisible } from '../display-text.ts';
import { placeMissing } from './placement.ts';
import { runsToPlain } from './rich-text.ts';
import { BLOCK_COLOURS, INK_COLOURS } from './scene/look.ts';
import { illustrationArt, parsePathData } from './vector.ts';
import { createRouter } from './route.ts';
import { visibleItems } from './visible.ts';
import { boxesMeet, buildScene, rotatedBounds, type PathCommand, type Point, type Scene, type SceneItem, type SceneLook } from './scene/build.ts';
import type { BoardProblem, ParseBoardResult } from './parse.ts';
import type { BoardFile, BoardItem, BoardPage } from './schema.ts';
import type { PlanPage } from './picture-plan.ts';
import type { TextLayout } from './fonts/layout.ts';

/** The file every board finding is about. */
export const BOARD_FILE_REL = 'board.json';
/** Characters of an item's text quoted in a finding. */
export const EXCERPT_MAX = 24;
/** Ids a finding names (the read-back cap of `CheckFindingData.board.ids`). */
export const FINDING_IDS_MAX = 20;
/** How far outside its section an item may sit before it is reported (share of its area). */
export const OUTSIDE_SECTION_SHARE = 0.25;
/** Steps of an `in` chain followed: the parser's section and group depths together. */
const CHAIN_STEPS_MAX = BOARD_SECTION_DEPTH_MAX + BOARD_GROUP_DEPTH_MAX + 2;

/** Codes `boardFindings` produces, in the order they are reported. */
export const BOARD_RULE_CODES: readonly CheckCode[] = Object.freeze([
  'board-text-clipped',
  'board-overlap',
  'board-text-tiny',
  'board-contrast',
  'board-drawing',
  'board-connector-loose',
  'board-far',
  'board-outside-section',
  'board-section-small',
  'board-connector-crosses',
  'board-section-empty',
]);

/** A board page's name in every sentence: its place in the file, never its title (agent text). */
export const pageLabel = (index: number): string => `Page ${index + 1}`;

// ---- the model ----

export type BoardPageModel = {
  index: number;
  /** The page with placement's boxes applied (a copy; the parsed board is never changed). */
  page: BoardPage;
  scene: Scene;
  /** Items by id, as placed. */
  items: ReadonlyMap<string, BoardItem>;
  /** Drawn nodes by id. */
  nodes: ReadonlyMap<string, SceneItem>;
  /** Ids placement gave a position (the file had none). */
  placed: ReadonlySet<string>;
};

export type BoardModel = { pages: BoardPageModel[]; items: number };

/** Placement's boxes for the items of a page the file leaves without a position, or a size it grows to (placement.ts `placeMissing`). */
export type PlaceFn = (page: BoardPage) => ReadonlyMap<string, Rect>;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const num = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
const hasPosition = (item: BoardItem): boolean => num(item.x) !== undefined && num(item.y) !== undefined;

/** One placed page's scene. The whiteboard's check gives the exports' own (`drawPage`), which draws mind maps. */
export type DrawFn = (page: BoardPage, look: SceneLook, textCache: Map<string, TextLayout>) => Scene;

/** The shared builder alone: a mind map is its stand-in box. */
const plainScene: DrawFn = (page, look, textCache) => buildScene({ schema: 'design-chamber/board@1', pages: [page] }, page.id, null, look, { textCache, route: createRouter(page) });

/** The board as the editor draws it: placement applied (`placeMissing` unless a test gives another), each page drawn with `look`. */
export const boardModel = (board: BoardFile, look: SceneLook, place: PlaceFn = placeMissing, draw: DrawFn = plainScene): BoardModel => {
  const pages: BoardPageModel[] = [];
  let count = 0;
  const textCache = new Map<string, TextLayout>();
  (Array.isArray(board.pages) ? board.pages : []).forEach((raw, index) => {
    if (!isRecord(raw) || typeof raw.id !== 'string') return;
    const boxes = place(raw);
    const placed = new Set<string>();
    const items: BoardItem[] = (Array.isArray(raw.items) ? raw.items : []).filter((item): item is BoardItem => isRecord(item) && typeof item.id === 'string' && typeof item.type === 'string').map((item) => {
      const box = boxes.get(item.id);
      if (box === undefined) return item;
      // A section that grows to its items: its own place, placement's size where the file gives none.
      if (hasPosition(item)) return { ...item, w: (num(item.w) ?? 0) > 0 ? item.w : box.w, h: (num(item.h) ?? 0) > 0 ? item.h : box.h };
      placed.add(item.id);
      return { ...item, x: box.x, y: box.y, w: box.w, h: box.h };
    });
    count += items.length;
    const page: BoardPage = { ...raw, items };
    const scene = draw(page, look, textCache);
    pages.push({
      index,
      page,
      scene,
      items: new Map(items.map((item) => [item.id, item])),
      nodes: new Map(scene.items.map((node) => [node.id, node])),
      placed,
    });
  });
  return { pages, items: count };
};

// ---- geometry ----

const area = (r: Rect): number => Math.max(0, r.w) * Math.max(0, r.h);
const intersection = (a: Rect, b: Rect): number => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
};
/** Distance from a point to a box (0 inside it). */
export const pointToBox = (p: Point, b: Rect): number => {
  const dx = Math.max(b.x - p.x, 0, p.x - (b.x + b.w));
  const dy = Math.max(b.y - p.y, 0, p.y - (b.y + b.h));
  return Math.hypot(dx, dy);
};
const centreOf = (b: Rect): Point => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const drawnBox = (node: SceneItem): Rect => rotatedBounds(node.box, node.rotation);

/** Does segment a-b pass through the inside of `box` (Liang-Barsky on the box shrunk by `inset`)? */
export const segmentCrosses = (a: Point, b: Point, box: Rect, inset = 1): boolean => {
  const x0 = box.x + inset;
  const y0 = box.y + inset;
  const x1 = box.x + box.w - inset;
  const y1 = box.y + box.h - inset;
  if (x1 <= x0 || y1 <= y0) return false;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const edges: [number, number][] = [
    [-dx, a.x - x0],
    [dx, x1 - a.x],
    [-dy, a.y - y0],
    [dy, y1 - a.y],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return t1 - t0 > 1e-9;
};

/** A connector's drawn line as points (curves sampled), from its first path. */
const polylineOf = (node: SceneItem): Point[] => {
  const prim = node.prims.find((one) => one.kind === 'path');
  if (prim === undefined || prim.kind !== 'path') return [];
  const out: Point[] = [];
  for (const command of prim.commands as readonly PathCommand[]) {
    if (command[0] === 'M' || command[0] === 'L') out.push({ x: command[1], y: command[2] });
    else if (command[0] === 'C' || command[0] === 'Q') {
      const start = out[out.length - 1];
      if (start === undefined) continue;
      const end = command[0] === 'C' ? { x: command[5], y: command[6] } : { x: command[3], y: command[4] };
      const c1 = { x: command[1], y: command[2] };
      const c2 = command[0] === 'C' ? { x: command[3], y: command[4] } : c1;
      for (let step = 1; step <= 8; step += 1) {
        const t = step / 8;
        const u = 1 - t;
        out.push({
          x: u * u * u * start.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * end.x,
          y: u * u * u * start.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * end.y,
        });
      }
    }
  }
  return out;
};

/** The lower median of a list of numbers (copied, sorted). */
const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)] ?? 0;
};

// ---- the containers an item is in ----

const ancestorsOf = (item: BoardItem, items: ReadonlyMap<string, BoardItem>): string[] => {
  const out: string[] = [];
  let current = str(item.in);
  for (let step = 0; current !== undefined && step < CHAIN_STEPS_MAX; step += 1) {
    if (out.includes(current)) break;
    out.push(current);
    current = str(items.get(current)?.in);
  }
  return out;
};

/** The innermost section that holds `item`, or null. */
const sectionOf = (item: BoardItem, items: ReadonlyMap<string, BoardItem>): BoardItem | null => {
  for (const id of ancestorsOf(item, items)) {
    const holder = items.get(id);
    if (holder?.type === 'section') return holder;
  }
  return null;
};

// ---- text and colour ----

/** The words an item shows (a sticky's text, a section's title, a connector's label, a mind map's root), unclean. */
export const plainText = (item: BoardItem): string => {
  switch (item.type) {
    case 'sticky':
    case 'text':
    case 'shape':
      return runsToPlain(item.text);
    case 'section':
      return str(item.title) ?? '';
    case 'connector':
      return str(item.label) ?? '';
    case 'mindmap':
      return isRecord(item.root) ? runsToPlain(item.root.text) : '';
    case 'image':
    case 'video':
      return str(item.alt) ?? '';
    default:
      return '';
  }
};

/** An item's text, cleaned to one line and cut, for a finding's `detail`. */
/**
 * Board text made safe for the agent to read on one line: line breaks and tabs become spaces, and C0, C1, the line
 * separators, every bidi control and every character nobody can see (`stripInvisible`: zero-width, tags, variation
 * selectors, fillers) are removed. Nothing is cut.
 */
export const boardPlain = (text: string): string => stripInvisible(text.replace(/[\r\n\t]+/g, ' '));

export const excerptOf = (text: string): string => {
  const flat = cleanDetail(boardPlain(text), 10_000);
  return flat.length <= EXCERPT_MAX ? flat : `${flat.slice(0, EXCERPT_MAX).trimEnd()}…`;
};

/** The text colour of an item and the colours behind it (front first), in one look. */
const textColours = (item: BoardItem, items: ReadonlyMap<string, BoardItem>, look: SceneLook): { fg: string; bg: string[]; weight: number } | null => {
  const holder = sectionOf(item, items);
  const behind = holder === null ? [look.background] : [look.paint(str(holder.color), 'section'), look.background];
  switch (item.type) {
    case 'sticky': {
      const fill = look.paint(str(item.color), 'sticky');
      return { fg: look.inkOn(fill), bg: [fill, ...behind], weight: 400 };
    }
    case 'text':
      return { fg: look.paint(str(item.color), 'text'), bg: behind, weight: 400 };
    case 'shape': {
      const mode = item.fill === 'outline' || item.fill === 'hollow' ? item.fill : 'fill';
      if (mode === 'fill') {
        const fill = look.paint(str(item.color), 'shape');
        return { fg: look.inkOn(fill), bg: [fill, ...behind], weight: 400 };
      }
      return { fg: look.paint(undefined, 'text'), bg: mode === 'outline' ? [look.background] : behind, weight: 400 };
    }
    case 'section':
      return { fg: look.paint(str(item.color), 'section-title'), bg: [look.paint(str(item.color), 'section'), ...behind], weight: 700 };
    case 'connector':
      return { fg: look.paint(str(isRecord(item.line) ? item.line.color : undefined), 'text'), bg: [look.background], weight: 400 };
    default:
      return null;
  }
};

/** The contrast of an item's text in one look, and the minimum it needs; null when a colour can't be read. */
export const textContrast = (item: BoardItem, items: ReadonlyMap<string, BoardItem>, look: SceneLook, size: number): { ratio: number; min: number } | null => {
  const colours = textColours(item, items, look);
  if (colours === null) return null;
  const fg = parseCssColor(colours.fg);
  const chain = colours.bg.map((one) => parseCssColor(one));
  if (fg === null || chain.some((one) => one === null)) return null;
  return { ratio: contrastRatio(fg, chain as Rgba[]), min: minContrastFor(size, colours.weight) };
};

// ---- the collector: at most `CHECK_FINDINGS_PER_CODE` of a code kept, the rest counted ----

class Findings {
  private readonly kept = new Map<CheckCode, CheckFindingData[]>();
  private readonly extra = new Map<CheckCode, number>();

  /** Keep the finding when its code still has room; `make` runs only then. */
  add(code: CheckCode, make: () => CheckFindingData): void {
    const list = this.kept.get(code) ?? [];
    if (list.length < CHECK_FINDINGS_PER_CODE) {
      list.push(make());
      this.kept.set(code, list);
    } else this.extra.set(code, (this.extra.get(code) ?? 0) + 1);
  }

  /** Findings of a code that were counted but never made (past the cap already). */
  count(code: CheckCode, n: number): void {
    if (n > 0) this.extra.set(code, (this.extra.get(code) ?? 0) + n);
  }

  /** In `BOARD_RULE_CODES` order; a code past the cap ends with its "and N more" entry (no `board`, `params.count`). */
  list(order: readonly CheckCode[]): CheckFindingData[] {
    const out: CheckFindingData[] = [];
    for (const code of order) {
      out.push(...(this.kept.get(code) ?? []));
      const more = this.extra.get(code) ?? 0;
      if (more > 0) out.push(moreFinding(code, more));
    }
    return out;
  }
}

/** The "and N more" entry of a code past `CHECK_FINDINGS_PER_CODE`. */
export const moreFinding = (code: CheckCode, count: number): CheckFindingData => ({ code, file: BOARD_FILE_REL, screen: null, viewport: null, params: { count } });

/** True for a code's "and N more" entry. */
export const isMoreFinding = (finding: CheckFindingData): boolean =>
  finding.board === undefined && finding.params?.count !== undefined && (finding.code === 'board-problem' || BOARD_RULE_CODES.includes(finding.code));

/** A finding on a board page about these items. Ids that are not filename-safe are left out (the parser already refuses them). */
export const boardFinding = (
  code: CheckCode,
  page: BoardPageModel,
  ids: readonly string[],
  lineOf: (id: string) => number | undefined,
  extra: { params?: CheckParams; detail?: string; section?: string } = {},
): CheckFindingData => {
  const safe = ids.filter((id) => BOARD_ID_PATTERN.test(id)).slice(0, FINDING_IDS_MAX);
  const line = safe[0] === undefined ? undefined : lineOf(safe[0]);
  const board: NonNullable<CheckFindingData['board']> = { page: page.page.id, ids: safe };
  if (extra.section !== undefined && BOARD_ID_PATTERN.test(extra.section)) board.section = extra.section;
  if (line !== undefined) board.line = line;
  return {
    code,
    file: BOARD_FILE_REL,
    screen: page.page.id,
    viewport: null,
    board,
    ...(extra.params !== undefined ? { params: extra.params } : {}),
    ...(extra.detail !== undefined && extra.detail !== '' ? { detail: extra.detail } : {}),
  };
};

// ---- the rules ----

/** Types that never count in an overlap: decorations that sit on things, lines, and drawings. */
const OVERLAP_EXEMPT: ReadonlySet<string> = new Set(['sticker', 'emoji', 'dot', 'stroke', 'connector']);
/** Types whose text can be cut off (W1: stickies and shapes; tables and topics come with their slices). */
const CLIPPABLE: ReadonlySet<string> = new Set(['sticky', 'shape']);
/** Types whose text is read for size and contrast. */
const TEXT_TYPES: ReadonlySet<string> = new Set(['sticky', 'text', 'shape', 'section', 'connector']);
/** Types a connector may run through without it being reported (containers, other lines). */
const CROSS_EXEMPT: ReadonlySet<string> = new Set(['section', 'group', 'connector', 'stroke']);

/** Names a colour warning lists before it counts the rest. */
const DRAWING_COLOURS_SHOWN = 3;
const KNOWN_COLOURS: ReadonlySet<string> = new Set([...BLOCK_COLOURS, ...INK_COLOURS]);

/** Where the first path the reader can't read is, and why; null when every visible one reads. */
const badPathOf = (layers: unknown): string | null => {
  for (const [l, layer] of (Array.isArray(layers) ? layers : []).entries()) {
    if (!isRecord(layer) || layer.visible === false || !Array.isArray(layer.paths)) continue;
    for (const [p, path] of layer.paths.entries()) {
      const d = isRecord(path) ? str(path.d) : undefined;
      if (d === undefined) continue;
      const read = parsePathData(d);
      if (!read.ok) return `Layer ${l + 1}, path ${p + 1}: ${read.error}`;
    }
  }
  return null;
};

/**
 * One warning per illustration, from the reader the editor draws with: a drawing it can't draw (a grey box), else a
 * colour name neither palette has (drawn in ink; a value that isn't a name at all is the parser's `board-problem`).
 */
const drawingRules = (page: BoardPageModel, out: Findings, lineOf: (id: string) => number | undefined): void => {
  for (const node of page.scene.items) {
    const item = page.items.get(node.id);
    if (item === undefined || item.type !== 'illustration') continue;
    const art = illustrationArt(item);
    const problem = art.problems[0];
    if (problem !== undefined) {
      out.add('board-drawing', () => boardFinding('board-drawing', page, [item.id], lineOf, { params: { field: 'path' }, detail: badPathOf((item as { layers?: unknown }).layers) ?? problem }));
      continue;
    }
    const unknown = new Set<string>();
    for (const shape of art.shapes) {
      for (const colour of [shape.fill, shape.stroke]) {
        if (colour !== undefined && !KNOWN_COLOURS.has(colour) && !colour.startsWith('#') && !colour.startsWith('token:')) unknown.add(colour);
      }
    }
    if (unknown.size === 0) continue;
    const more = unknown.size - DRAWING_COLOURS_SHOWN;
    const names = [...unknown].slice(0, DRAWING_COLOURS_SHOWN).map((name) => `"${name}"`).join(', ');
    out.add('board-drawing', () => boardFinding('board-drawing', page, [item.id], lineOf, { params: { field: 'colour' }, detail: more > 0 ? `${names} and ${more} more` : names }));
  }
};

const roundTo = (n: number, digits: number): number => {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};

const textRules = (page: BoardPageModel, out: Findings, looks: { light: SceneLook; dark: SceneLook }, lineOf: (id: string) => number | undefined): void => {
  for (const node of page.scene.items) {
    const item = page.items.get(node.id);
    if (item === undefined || !TEXT_TYPES.has(item.type)) continue;
    const text = plainText(item);
    if (text.trim() === '') continue;
    if (CLIPPABLE.has(item.type) && node.textOverflow) {
      const how = item.type === 'shape' ? 'shape' : item.fit === 'fixed' ? 'fixed' : 'auto';
      out.add('board-text-clipped', () => boardFinding('board-text-clipped', page, [item.id], lineOf, { params: { field: how }, detail: excerptOf(text) }));
    }
    const size = node.textSize;
    if (size !== null && size < BOARD_TINY_TEXT_UNITS) {
      out.add('board-text-tiny', () => boardFinding('board-text-tiny', page, [item.id], lineOf, { params: { px: roundTo(size, 1) } }));
    }
    if (size !== null) {
      for (const scheme of ['light', 'dark'] as const) {
        const measured = textContrast(item, page.items, looks[scheme], size);
        if (measured !== null && measured.ratio < measured.min) {
          out.add('board-contrast', () => boardFinding('board-contrast', page, [item.id], lineOf, { params: { ratio: roundTo(measured.ratio, 2), min: measured.min, scheme } }));
          break;
        }
      }
    }
  }
};

const overlapRule = (page: BoardPageModel, out: Findings, lineOf: (id: string) => number | undefined): void => {
  const entries: { item: BoardItem; box: Rect; ancestors: string[] }[] = [];
  for (const node of page.scene.items) {
    const item = page.items.get(node.id);
    if (item === undefined || OVERLAP_EXEMPT.has(item.type)) continue;
    const box = drawnBox(node);
    if (area(box) <= 0) continue;
    entries.push({ item, box, ancestors: ancestorsOf(item, page.items) });
  }
  // Sweep by left edge: a pair is compared only while their x ranges meet.
  const order = entries.map((_, index) => index).sort((a, b) => (entries[a]?.box.x ?? 0) - (entries[b]?.box.x ?? 0) || a - b);
  // Only the first pairs in file order are kept (a stack of 3,000 items is 4.5 million pairs); the rest are counted.
  const found: [number, number][] = [];
  let more = 0;
  const keep = (pair: [number, number]): void => {
    found.push(pair);
    found.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (found.length > CHECK_FINDINGS_PER_CODE) {
      found.pop();
      more += 1;
    }
  };
  const active: number[] = [];
  for (const index of order) {
    const one = entries[index];
    if (one === undefined) continue;
    for (let n = active.length - 1; n >= 0; n -= 1) {
      const other = entries[active[n] ?? -1];
      if (other === undefined || other.box.x + other.box.w <= one.box.x) active.splice(n, 1);
    }
    for (const otherIndex of active) {
      const other = entries[otherIndex];
      if (other === undefined) continue;
      if (one.ancestors.includes(other.item.id) || other.ancestors.includes(one.item.id)) continue;
      if (one.item.by === 'user' && other.item.by === 'user') continue;
      const shared = intersection(one.box, other.box);
      if (shared > BOARD_OVERLAP_SHARE * Math.min(area(one.box), area(other.box))) keep(otherIndex < index ? [otherIndex, index] : [index, otherIndex]);
    }
    active.push(index);
  }
  // Report in file order (z-order), whatever the sweep met first.
  for (const [a, b] of found) {
    const first = entries[a]?.item.id ?? '';
    const second = entries[b]?.item.id ?? '';
    out.add('board-overlap', () => boardFinding('board-overlap', page, [first, second], lineOf));
  }
  out.count('board-overlap', more);
};

const connectorRules = (page: BoardPageModel, out: Findings, lineOf: (id: string) => number | undefined): void => {
  const solid = page.scene.items.filter((node) => node.type !== 'connector');
  for (const node of page.scene.items) {
    if (node.type !== 'connector') continue;
    const item = page.items.get(node.id);
    if (item === undefined) continue;
    // Loose: an end naming an item that isn't on this page, a free end far from every item, or both ends free.
    const endState = (end: unknown): { free: Point | null; missing: string | null } => {
      if (!isRecord(end)) return { free: null, missing: '' };
      const target = str(end.item);
      if (target !== undefined) return { free: null, missing: page.nodes.has(target) ? null : target };
      const x = num(end.x);
      const y = num(end.y);
      return x === undefined || y === undefined ? { free: null, missing: '' } : { free: { x, y }, missing: null };
    };
    const ends = { from: endState(item.from), to: endState(item.to) };
    const farFree = (p: Point | null): boolean => p !== null && solid.every((other) => pointToBox(p, drawnBox(other)) > BOARD_LOOSE_END_UNITS);
    let loose: { field: 'from' | 'to' | 'both'; missing: string | null } | null = null;
    if (ends.from.free !== null && ends.to.free !== null) loose = { field: 'both', missing: null };
    else {
      for (const field of ['to', 'from'] as const) {
        const end = ends[field];
        if (end.missing !== null || farFree(end.free)) {
          loose = { field, missing: end.missing };
          break;
        }
      }
    }
    if (loose !== null) {
      const missing = loose.missing !== null && BOARD_ID_PATTERN.test(loose.missing) ? [loose.missing] : [];
      const field = loose.field;
      out.add('board-connector-loose', () => boardFinding('board-connector-loose', page, [item.id, ...missing], lineOf, { params: { field } }));
    }
    // Crosses: the drawn line passes through an item it does not join (containers and other lines left out).
    const joined = new Set(node.ends);
    const line = polylineOf(node);
    for (const other of solid) {
      if (joined.has(other.id) || CROSS_EXEMPT.has(other.type)) continue;
      const box = drawnBox(other);
      if (!boxesMeet(box, node.bounds)) continue;
      let crosses = false;
      for (let n = 0; n + 1 < line.length && !crosses; n += 1) {
        const a = line[n];
        const b = line[n + 1];
        if (a !== undefined && b !== undefined) crosses = segmentCrosses(a, b, box);
      }
      if (crosses) {
        out.add('board-connector-crosses', () => boardFinding('board-connector-crosses', page, [item.id, other.id], lineOf));
        break;
      }
    }
  }
};

const farRule = (page: BoardPageModel, out: Findings, lineOf: (id: string) => number | undefined): void => {
  const nodes = page.scene.items.filter((node) => node.type !== 'connector');
  if (nodes.length < 2) return;
  const boxes = nodes.map((node) => node.box);
  const left = median(boxes.map((b) => b.x));
  const top = median(boxes.map((b) => b.y));
  const right = median(boxes.map((b) => b.x + b.w));
  const bottom = median(boxes.map((b) => b.y + b.h));
  const middle: Rect = { x: Math.min(left, right), y: Math.min(top, bottom), w: Math.abs(right - left), h: Math.abs(bottom - top) };
  for (const node of nodes) {
    if (pointToBox(centreOf(node.box), middle) > BOARD_FAR_UNITS) {
      out.add('board-far', () => boardFinding('board-far', page, [node.id], lineOf, { params: { px: Math.round(node.box.x) } }));
    }
  }
};

const sectionRules = (page: BoardPageModel, out: Findings, lineOf: (id: string) => number | undefined): void => {
  const members = new Map<string, BoardItem[]>();
  for (const item of page.items.values()) {
    const holder = str(item.in);
    if (holder === undefined) continue;
    const list = members.get(holder);
    if (list === undefined) members.set(holder, [item]);
    else list.push(item);
  }
  for (const item of page.page.items) {
    const holderId = str(item.in);
    const holder = holderId === undefined ? undefined : page.items.get(holderId);
    const node = page.nodes.get(item.id);
    const holderNode = holderId === undefined ? undefined : page.nodes.get(holderId);
    if (holder?.type === 'section' && node !== undefined && holderNode !== undefined && item.type !== 'connector') {
      const box = drawnBox(node);
      const outside = area(box) - intersection(box, holderNode.box);
      if (area(box) > 0 && outside > OUTSIDE_SECTION_SHARE * area(box)) {
        out.add('board-outside-section', () => boardFinding('board-outside-section', page, [item.id, holder.id], lineOf, { section: holder.id }));
      }
    }
  }
  for (const item of visibleItems(page.page)) {
    if (item.type !== 'section') continue;
    const list = members.get(item.id) ?? [];
    if (list.length === 0) {
      out.add('board-section-empty', () => boardFinding('board-section-empty', page, [item.id], lineOf, { section: item.id }));
      continue;
    }
    // Too small: a stored size, and items placement arranged in it reach past its box.
    const node = page.nodes.get(item.id);
    if (node === undefined || num(item.w) === undefined || num(item.h) === undefined) continue;
    const spills = list.some((member) => {
      if (!page.placed.has(member.id)) return false;
      const memberNode = page.nodes.get(member.id);
      if (memberNode === undefined) return false;
      const b = memberNode.box;
      return b.x < node.box.x - 0.5 || b.y < node.box.y - 0.5 || b.x + b.w > node.box.x + node.box.w + 0.5 || b.y + b.h > node.box.y + node.box.h + 0.5;
    });
    if (spills) out.add('board-section-small', () => boardFinding('board-section-small', page, [item.id], lineOf, { section: item.id, params: { count: list.length } }));
  }
};

/**
 * AD-26: the findings on the placed, laid-out model, in `BOARD_RULE_CODES` order, each code at most
 * `CHECK_FINDINGS_PER_CODE` times then one "and N more" entry. `looks` are the light and dark renderings
 * (contrast is checked in both); `lineOf` answers an id's line in board.json.
 */
export const boardFindings = (model: BoardModel, looks: { light: SceneLook; dark: SceneLook }, lineOf: (id: string) => number | undefined): CheckFindingData[] => {
  const out = new Findings();
  for (const page of model.pages) {
    textRules(page, out, looks, lineOf);
    drawingRules(page, out, lineOf);
    overlapRule(page, out, lineOf);
    connectorRules(page, out, lineOf);
    farRule(page, out, lineOf);
    sectionRules(page, out, lineOf);
  }
  return out.list(BOARD_RULE_CODES);
};

// ---- what the parser said ----

/** Characters of a parser sentence kept in a finding's `detail` (it already quotes and cuts agent text). */
const PROBLEM_DETAIL_MAX = 160;

/** A parser problem as a finding's detail: its sentence, with the line when the finding can't carry it. */
const problemDetail = (problem: BoardProblem, withLine: boolean): string =>
  cleanDetail(`${boardPlain(problem.message).replace(/\.$/, '')}${withLine && problem.line !== undefined ? ` (line ${problem.line})` : ''}`, PROBLEM_DETAIL_MAX);

/**
 * `parseBoard`'s answer as findings: a fatal problem is `board-cap` (a cap passed, the file too big) or
 * `board-invalid`; each tolerated problem is `board-problem` with the parser's own sentence (at most
 * `CHECK_FINDINGS_PER_CODE`, then "and N more"). The page of a problem is found from its id.
 */
export const parseFindings = (result: ParseBoardResult): CheckFindingData[] => {
  if (!result.ok) {
    const code: CheckCode = result.fatal.code === 'board-cap' || result.fatal.code === 'board-too-big' ? 'board-cap' : 'board-invalid';
    return [{ code, file: BOARD_FILE_REL, screen: null, viewport: null, detail: problemDetail(result.fatal, true) }];
  }
  const pageOf = new Map<string, string>();
  for (const page of Array.isArray(result.board.pages) ? result.board.pages : []) {
    if (!isRecord(page) || typeof page.id !== 'string') continue;
    pageOf.set(page.id, page.id);
    for (const item of Array.isArray(page.items) ? page.items : []) if (isRecord(item) && typeof item.id === 'string') pageOf.set(item.id, page.id);
  }
  const out: CheckFindingData[] = [];
  let more = 0;
  for (const problem of result.problems) {
    if (out.length >= CHECK_FINDINGS_PER_CODE) {
      more += 1;
      continue;
    }
    const page = problem.id === undefined ? undefined : pageOf.get(problem.id);
    const finding: CheckFindingData = { code: 'board-problem', file: BOARD_FILE_REL, screen: page ?? null, viewport: null };
    if (page !== undefined && problem.id !== undefined && BOARD_ID_PATTERN.test(problem.id) && BOARD_ID_PATTERN.test(page)) {
      finding.board = { page, ids: [problem.id], ...(problem.line !== undefined ? { line: problem.line } : {}) };
      finding.detail = problemDetail(problem, false);
    } else {
      finding.screen = null;
      finding.detail = problemDetail(problem, true);
    }
    out.push(finding);
  }
  if (more > 0) out.push({ code: 'board-problem', file: BOARD_FILE_REL, screen: null, viewport: null, params: { count: more } });
  return out;
};

// ---- board.json line numbers ----

/** A lazy index of the first line each `"id":"..."` appears on, built in one pass the first time it is asked. */
export const lineIndexOf = (text: string): ((id: string) => number | undefined) => {
  let lines: Map<string, number> | null = null;
  return (id) => {
    if (lines === null) {
      lines = new Map();
      const pattern = /"id"\s*:\s*"([A-Za-z0-9_-]{1,64})"/g;
      let line = 1;
      let at = 0;
      for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
        for (let n = at; n < match.index; n += 1) if (text.charCodeAt(n) === 10) line += 1;
        at = match.index;
        const found = match[1] ?? '';
        if (!lines.has(found)) lines.set(found, line);
      }
    }
    return lines.get(id);
  };
};

// ---- the picture plan's input ----

/** Each page of the model as the picture plan reads it: its content box, its sections, and the items in no section. */
export const planPagesOf = (model: BoardModel): PlanPage[] =>
  model.pages.map((page) => {
    const sections: PlanPage['sections'][number][] = [];
    const loose: PlanPage['loose'][number][] = [];
    for (const node of page.scene.items) {
      const item = page.items.get(node.id);
      if (item === undefined) continue;
      if (item.type === 'section') {
        const parent = sectionOf(item, page.items);
        sections.push({ id: item.id, box: node.box, parent: parent?.id ?? null });
      } else if (item.type !== 'connector' && sectionOf(item, page.items) === null) {
        loose.push({ id: item.id, box: node.bounds });
      }
    }
    return { id: page.page.id, content: page.scene.bounds, itemCount: visibleItems(page.page).length, sections, loose };
  });
