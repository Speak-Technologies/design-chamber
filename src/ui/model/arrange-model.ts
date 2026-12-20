// View-model of arranging boards on the free canvas (documentation/specs/phase-4-library-and-canvas.md
// V2 "Positions", "Tidy up", technical AD-C2, AD-C3, AD-C5): when the wall can be arranged and why
// not, the selection, the patches a move, an align, a group, a lock and a Tidy up send, the New chips,
// the minimap's geometry and where the selection toolbar goes. No DOM. The service checks every patch
// again (`src/shared/layout-json.ts`); everything here only shapes what the user asked for.

import type { LayoutPatchOp } from '../../shared/api.ts';
import type { LayoutBoard, LayoutGroup, LayoutJson } from '../../shared/layout-json.ts';
import { LAYOUT_ID_PATTERN, LAYOUT_UNREADABLE_MESSAGE } from '../../shared/layout-json.ts';
import { BOARD_GROUPS_MAX, WORLD_HALF } from '../../shared/limits.ts';
import { tidyPatch } from '../../shared/wall-place.ts';
import { curlyApostrophes } from './format.ts';

/** A box in world px (the board's label strip and frame together, as layout.json stores it). */
export type Rect = { x: number; y: number; w: number; h: number };

/** One thing the user can select and move: an artboard (`a:`) or a grouped row moved by its header (`r:`). */
export type ArrangeItem = { key: string; box: Rect; locked: boolean };

// ---- copy ----

export const TIDY_OFF_REASON = 'Everything is already where the agent put it.';
export const VIEWING_REASON = 'You’re viewing an old version.';
export const PLAY_REASON = 'Switch to Edit to move boards.';
export const LOCKED_ONE = 'This board is locked. Unlock it to move it.';
export const LOCKED_SOME = 'Some of these boards are locked. Unlock them to move them.';
export const ALIGN_OFF_REASON = 'Select two or more boards to line them up.';
export const DISTRIBUTE_OFF_REASON = 'Select three or more boards to spread them out.';
export const GROUP_OFF_REASON = 'Select two or more boards to group them.';
export const UNGROUP_OFF_REASON = 'None of these boards is in a group.';
export const RESTART_TITLE = 'Start a new arrangement?';
/** Under the unreadable title ("Your arrangement couldn't be read. The agent's layout is showing."): what starting again does. */
export const RESTART_BODY = 'Start a new one to move boards again. The old one stays in Versions.';
export const RESTART_LABEL = 'Start a new arrangement';
export const OTHER_WINDOW = 'The arrangement changed in another window. The wall shows it as it is now.';
export const SAVE_FAILED_TITLE = 'Couldn’t save the arrangement';
/** After Reorder on a wall where some boards are arranged: they did not move (phase 4 library and canvas, "Screen actions"). */
export const ORDER_KEPT_ARRANGED = 'Order changed. Your arranged boards stayed put.';
export const TIDY_LOCKED_REASON = 'Only locked boards are arranged here. Unlock them to tidy them up.';
/** The first-run hint on a wall the user can arrange: said once, then remembered in `host.storage`. */
export const ARRANGE_HINT = 'Drag a board to move it. Tidy up puts them back.';
export const ARRANGE_HINT_KEY = 'arrange-hint';
/** It waits this long (ms) for the wall to be calm before it shows, and goes by itself after `STAY`. */
export const ARRANGE_HINT_SHOW_MS = 1200;
export const ARRANGE_HINT_STAY_MS = 14000;
/** `LAYOUT_UNREADABLE_MESSAGE` (shared) in the UI's apostrophes. */
export const UNREADABLE_TITLE = curlyApostrophes(LAYOUT_UNREADABLE_MESSAGE);

/** "Back to the agent’s layout. 2 locked boards stayed put." */
export const tidySentence = (locked: number): string => {
  const head = 'Back to the agent’s layout.';
  if (locked <= 0) return head;
  return `${head} ${locked} locked ${locked === 1 ? 'board' : 'boards'} stayed put.`;
};

/** "3 boards", for the selection toolbar's count. */
export const boardCount = (count: number): string => `${count} ${count === 1 ? 'board' : 'boards'}`;

// ---- where arranging is on ----

/**
 * What the wall offers on this surface (AD-C5): `edit` on the full-screen page of a canvas, on a
 * computer or a tablet; `display` (the arrangement shown, nothing moves) on the rail (D-C4), on a phone
 * (D-C5), on a page design and on the Present stage.
 */
export const arrangeSurface = (input: { compact: boolean; phone: boolean; kind: 'page' | 'canvas'; present: boolean }): 'edit' | 'display' =>
  !input.compact && !input.phone && input.kind === 'canvas' && !input.present ? 'edit' : 'display';

/** Why moving is off right now on an editing surface, or null when it is on. An old version first. */
export const moveOffReason = (input: { viewing: boolean; mode: 'edit' | 'play' | 'present' }): string | null => {
  if (input.viewing) return VIEWING_REASON;
  if (input.mode !== 'edit') return PLAY_REASON;
  return null;
};

// ---- selection ----

/** A click on a board: replace the selection, or with Shift add it (or take it out when it was in). */
export const pickBoard = (selection: readonly string[], key: string, additive: boolean): string[] => {
  if (!additive) return [key];
  return selection.includes(key) ? selection.filter((one) => one !== key) : [...selection, key];
};

/** The selection with every board group it touches made whole (a group moves together). Order kept, members appended. */
export const withGroups = (keys: readonly string[], groups: readonly LayoutGroup[], wall: string): string[] => {
  const out = [...keys];
  for (const group of groups) {
    if (group.wall !== wall || !group.members.some((member) => keys.includes(member))) continue;
    for (const member of group.members) if (!out.includes(member)) out.push(member);
  }
  return out;
};

/** Whether two boxes overlap (touching edges count, so a thin marquee still catches a board it crosses). */
const meets = (a: Rect, b: Rect): boolean => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;

/** The boards a drag box (world px) touches, in wall order. */
export const marqueeHits = (items: readonly ArrangeItem[], box: Rect): string[] => items.filter((item) => meets(item.box, box)).map((item) => item.key);

/** A box from two corners. */
export const boxFrom = (a: { x: number; y: number }, b: { x: number; y: number }): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });

export const unionRect = (boxes: readonly Rect[]): Rect | null => {
  if (boxes.length === 0) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const box of boxes) {
    left = Math.min(left, box.x);
    top = Math.min(top, box.y);
    right = Math.max(right, box.x + box.w);
    bottom = Math.max(bottom, box.y + box.h);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
};

// ---- moves and their patch ----

/** A board's new top-left corner, world px. */
export type Move = { key: string; x: number; y: number };

const clampWorld = (value: number, size: number): number => Math.min(Math.max(Math.round(value), -WORLD_HALF), Math.max(-WORLD_HALF, WORLD_HALF - Math.round(size)));

/**
 * The patch that puts each moved board where the user left it on `wall` (AD-C3, one `set` per board).
 * Whole px, inside the world. A size the user already gave a board (`w`, `h`, a resized responsive
 * board) is kept. Moves that change nothing are left out; an empty patch means nothing to send.
 */
export const movePatch = (layout: LayoutJson | null, wall: string, moves: readonly Move[], items: readonly ArrangeItem[]): LayoutPatchOp[] => {
  const patch: LayoutPatchOp[] = [];
  for (const move of moves) {
    const item = items.find((one) => one.key === move.key);
    if (item === undefined) continue;
    const x = clampWorld(move.x, item.box.w);
    const y = clampWorld(move.y, item.box.h);
    const stored = layout?.boards?.[move.key];
    if (stored !== undefined && stored.wall === wall && stored.x === x && stored.y === y) continue;
    // An unmoved board that was never arranged stays the agent's.
    if (stored === undefined && x === Math.round(item.box.x) && y === Math.round(item.box.y)) continue;
    const value: LayoutBoard = { wall, x, y };
    if (stored?.w !== undefined) value.w = stored.w;
    if (stored?.h !== undefined) value.h = stored.h;
    patch.push({ set: ['boards', move.key], value });
  }
  return patch;
};

/** Every item moved by the same offset. */
export const offsetMoves = (items: readonly ArrangeItem[], keys: readonly string[], dx: number, dy: number): Move[] =>
  items.filter((item) => keys.includes(item.key)).map((item) => ({ key: item.key, x: item.box.x + dx, y: item.box.y + dy }));

/** The world px one arrow key moves a board: 1, or 10 with Shift. */
export const nudgeBy = (shift: boolean): number => (shift ? 10 : 1);

// ---- align and distribute ----

export type AlignHow = 'left' | 'centre' | 'right' | 'top' | 'middle' | 'bottom';

/** Line the boards up on the selection's own edge or centre. Only boards that move are returned. */
export const alignMoves = (items: readonly ArrangeItem[], how: AlignHow): Move[] => {
  const bounds = unionRect(items.map((item) => item.box));
  if (bounds === null || items.length < 2) return [];
  const moves: Move[] = [];
  for (const { key, box } of items) {
    let { x, y } = box;
    if (how === 'left') x = bounds.x;
    else if (how === 'centre') x = bounds.x + bounds.w / 2 - box.w / 2;
    else if (how === 'right') x = bounds.x + bounds.w - box.w;
    else if (how === 'top') y = bounds.y;
    else if (how === 'middle') y = bounds.y + bounds.h / 2 - box.h / 2;
    else y = bounds.y + bounds.h - box.h;
    if (Math.round(x) !== Math.round(box.x) || Math.round(y) !== Math.round(box.y)) moves.push({ key, x, y });
  }
  return moves;
};

/**
 * Spread three or more boards so the gaps between them are equal along `axis`; the first and the last
 * (by position) stay. Boards wider than the room overlap evenly rather than refuse.
 */
export const distributeMoves = (items: readonly ArrangeItem[], axis: 'horizontal' | 'vertical'): Move[] => {
  if (items.length < 3) return [];
  const horizontal = axis === 'horizontal';
  const start = (box: Rect): number => (horizontal ? box.x : box.y);
  const size = (box: Rect): number => (horizontal ? box.w : box.h);
  const sorted = [...items].sort((a, b) => start(a.box) - start(b.box) || a.key.localeCompare(b.key));
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (first === undefined || last === undefined) return [];
  const span = start(last.box) + size(last.box) - start(first.box);
  const filled = sorted.reduce((sum, item) => sum + size(item.box), 0);
  const gap = (span - filled) / (sorted.length - 1);
  const moves: Move[] = [];
  let at = start(first.box);
  for (const item of sorted) {
    if (item !== first && item !== last && Math.round(at) !== Math.round(start(item.box))) moves.push(horizontal ? { key: item.key, x: at, y: item.box.y } : { key: item.key, x: item.box.x, y: at });
    at += size(item.box) + gap;
  }
  return moves;
};

// ---- board groups and locks ----

/** The next free group id (`group-1`, `group-2`, …), a layout.json id. */
export const nextGroupId = (groups: readonly LayoutGroup[]): string => {
  const taken = new Set(groups.map((group) => group.id));
  for (let n = 1; n <= BOARD_GROUPS_MAX + taken.size; n += 1) {
    const id = `group-${n}`;
    if (!taken.has(id) && LAYOUT_ID_PATTERN.test(id)) return id;
  }
  return `group-${taken.size + 1}`;
};

/**
 * Group the selected boards (Ctrl or ⌘+G): one new group of them; a board leaves any group it was in
 * (a group left with fewer than two members goes). Null when fewer than two boards are selected.
 */
export const groupPatch = (groups: readonly LayoutGroup[], wall: string, keys: readonly string[]): LayoutPatchOp[] | null => {
  const members = [...new Set(keys)];
  if (members.length < 2) return null;
  const patch: LayoutPatchOp[] = [];
  for (const group of groups) {
    if (!group.members.some((member) => members.includes(member))) continue;
    const rest = group.members.filter((member) => !members.includes(member));
    if (rest.length < 2) patch.push({ remove: ['groups', group.id] });
    else patch.push({ set: ['groups', group.id], value: { id: group.id, wall: group.wall, members: rest } });
  }
  const id = nextGroupId(groups);
  patch.push({ set: ['groups', id], value: { id, wall, members } });
  return patch;
};

/** Ungroup (Ctrl or ⌘+Shift+G): every group that holds a selected board goes. Null when none does. */
export const ungroupPatch = (groups: readonly LayoutGroup[], keys: readonly string[]): LayoutPatchOp[] | null => {
  const patch: LayoutPatchOp[] = groups.filter((group) => group.members.some((member) => keys.includes(member))).map((group) => ({ remove: ['groups', group.id] }));
  return patch.length === 0 ? null : patch;
};

/** Lock or unlock the selected boards (Ctrl or ⌘+Shift+L toggles: all locked → unlock, else lock). Null when nothing changes. */
export const lockPatch = (locked: readonly string[], keys: readonly string[], lock: boolean): LayoutPatchOp[] | null => {
  const next = lock ? [...locked, ...keys.filter((key) => !locked.includes(key))] : locked.filter((key) => !keys.includes(key));
  if (next.length === locked.length && next.every((key, index) => key === locked[index])) return null;
  return [next.length === 0 ? { remove: ['locks', 'boards'] } : { set: ['locks', 'boards'], value: next }];
};

/** Whether the toggle locks (some selected board is unlocked) or unlocks (every one is locked). */
export const lockWants = (locked: readonly string[], keys: readonly string[]): boolean => keys.some((key) => !locked.includes(key));

// ---- Tidy up ----

export type TidyPlan = { patch: LayoutPatchOp[]; locked: number } | { off: string };

/**
 * Tidy up on `wall`: every unlocked stored position goes (or only `keys`' with a selection), so those
 * boards fall back to the agent layout. Off with its reason on a wall with nothing arranged.
 */
export const tidyPlan = (layout: LayoutJson | null, wall: string, keys?: readonly string[]): TidyPlan => {
  const { patch, locked } = tidyPatch(layout, wall, keys);
  if (patch.length === 0) return { off: locked > 0 ? TIDY_LOCKED_REASON : TIDY_OFF_REASON };
  // Safe: `tidyPatch` names only `['boards', key]` paths, a `LayoutPath`.
  return { patch: patch as LayoutPatchOp[], locked };
};

// ---- New chips ----

/** At most this many boards are remembered as seen per design (`new-seen:<slug>`). */
export const NEW_SEEN_MAX = 500;

/** The seen keys as stored, checked: strings only, the newest `NEW_SEEN_MAX`. */
export const readSeen = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((key): key is string => typeof key === 'string').slice(-NEW_SEEN_MAX) : []);

/** The seen list with `keys` added at the end (newest), capped. */
export const addSeen = (seen: readonly string[], keys: readonly string[]): string[] => {
  const kept = seen.filter((key) => !keys.includes(key));
  return [...kept, ...keys].slice(-NEW_SEEN_MAX);
};

/**
 * The seen list when the user arranges: every board on the wall now, except the ones still carrying a New chip, joins it.
 * A board that was already there and gets pushed into the new lane by this very move (the user dropped another board on its
 * spot) is then known, so it does not read as something the agent added. Boards the agent adds later are not in the list.
 * Null when there is nothing to add.
 */
export const seenWhenArranging = (seen: readonly string[], boards: readonly { key: string }[], fresh: ReadonlySet<string>): string[] | null => {
  const missing = boards.map((board) => board.key).filter((key) => !fresh.has(key) && !seen.includes(key));
  return missing.length === 0 ? null : addSeen(seen, missing);
};

/** The boards that show a New chip: placed in the new lane and not yet seen (moved, selected or tidied). */
export const newChipKeys = (boards: readonly { key: string; origin: string }[], seen: readonly string[]): Set<string> =>
  new Set(boards.filter((board) => board.origin === 'new-lane' && !seen.includes(board.key)).map((board) => board.key));

// ---- the selection toolbar ----

/**
 * Where the selection toolbar goes, surface px: centred above the selection when there is room, else below it, else beside
 * it (the side with more room), level with the part of the selection that is in view. Only when the selection fills the
 * surface in both directions does it sit at the top or bottom edge, over the selection: nowhere else is left. Kept inside
 * the surface.
 */
export const toolbarSpot = (selection: Rect, bar: { w: number; h: number }, surface: { w: number; h: number }, gap = 12): { x: number; y: number; side: 'above' | 'below' | 'left' | 'right' } => {
  const x = Math.min(Math.max(8, selection.x + selection.w / 2 - bar.w / 2), Math.max(8, surface.w - bar.w - 8));
  const above = selection.y - gap - bar.h;
  if (above >= 8) return { x, y: above, side: 'above' };
  const below = selection.y + selection.h + gap;
  if (below + bar.h <= surface.h - 8) return { x, y: below, side: 'below' };
  // Beside: level with the middle of what is in view, so a tall selection that runs off the surface still gets a bar next to it.
  const seenTop = Math.max(selection.y, 0);
  const seenBottom = Math.min(selection.y + selection.h, surface.h);
  const beside = Math.min(Math.max(8, (seenTop + seenBottom) / 2 - bar.h / 2), Math.max(8, surface.h - bar.h - 8));
  const roomLeft = selection.x - gap - 8;
  const roomRight = surface.w - (selection.x + selection.w) - gap - 8;
  if (roomLeft >= bar.w || roomRight >= bar.w) {
    return roomRight > roomLeft ? { x: selection.x + selection.w + gap, y: beside, side: 'right' } : { x: selection.x - gap - bar.w, y: beside, side: 'left' };
  }
  const roomAbove = selection.y;
  const roomBelow = surface.h - (selection.y + selection.h);
  return roomAbove >= roomBelow ? { x, y: 8, side: 'above' } : { x, y: Math.max(8, surface.h - bar.h - 8), side: 'below' };
};

// ---- the minimap ----

export type MapGeometry = {
  /** World px → map px: `mx = left + (wx - world.x) * scale`. */
  scale: number;
  left: number;
  top: number;
  /** The world box the map shows (every board and the view). */
  world: Rect;
};

/** What the camera shows, world px. */
export const viewRect = (camera: { x: number; y: number; scale: number }, surface: { w: number; h: number }): Rect => ({
  x: -camera.x / camera.scale,
  y: -camera.y / camera.scale,
  w: surface.w / camera.scale,
  h: surface.h / camera.scale,
});

/** Fit the boards and the view into a map of `size` with `pad` px inside, centred. */
export const mapGeometry = (bounds: Rect | null, view: Rect, size: { w: number; h: number }, pad = 6): MapGeometry => {
  const world = unionRect(bounds === null ? [view] : [bounds, view]) ?? view;
  const scale = Math.min((size.w - pad * 2) / Math.max(1, world.w), (size.h - pad * 2) / Math.max(1, world.h));
  return { scale, left: (size.w - world.w * scale) / 2, top: (size.h - world.h * scale) / 2, world };
};

/** A world box on the map, map px. */
export const toMap = (geometry: MapGeometry, box: Rect): Rect => ({
  x: geometry.left + (box.x - geometry.world.x) * geometry.scale,
  y: geometry.top + (box.y - geometry.world.y) * geometry.scale,
  w: box.w * geometry.scale,
  h: box.h * geometry.scale,
});

/** A map point back in world px. */
export const fromMap = (geometry: MapGeometry, point: { x: number; y: number }): { x: number; y: number } => ({
  x: geometry.world.x + (point.x - geometry.left) / geometry.scale,
  y: geometry.world.y + (point.y - geometry.top) / geometry.scale,
});

/** The camera (same zoom) that centres the view on a world point. */
export const cameraCentredOn = (point: { x: number; y: number }, scale: number, surface: { w: number; h: number }): { x: number; y: number; scale: number } => ({
  x: surface.w / 2 - point.x * scale,
  y: surface.h / 2 - point.y * scale,
  scale,
});
