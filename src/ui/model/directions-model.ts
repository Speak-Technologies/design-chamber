// View-model of the directions rows (Phase 2 feature 11, technical design §6.3): which screens form a row, which
// viewport the row shows, how each board is named, when "Keep this one" is on offer and why it is off, the request
// Keep sends, and the room the wall reserves for a row's header and for the second line of the rail's grid.
// No DOM, so the rules are tested without one. The service decides again at every write
// (`src/service/edits/ops-screens.ts`); everything here is advice that saves the user a try.

import { unionBoxes, artboardBox, type Box, type WallArtboard, type WallLayout, type WallRow, type WallScreen } from '../../guest/camera.ts';
import type { EditRequest, FileStamp } from '../../shared/api.ts';
import type { Screen, Viewport } from '../../shared/types.ts';
import { emptyRowGroups, wallRowPlans, type DirectionPlan, type DirectionRowPlan, type WallPlan } from '../../shared/wall-rows.ts';
import { screensBlock, type ScreenGate } from './screens-model.ts';

// ---- The rows ----

// The row plan lives in `src/shared/wall-rows.ts` (the check's wall picture plans the same rows); these names stay here so
// every importer keeps working.
export { pickViewport, planDirections, rowViewports, type DirectionPlan, type DirectionRowPlan } from '../../shared/wall-rows.ts';

const wallScreen = (screen: Screen): WallScreen => ({ id: screen.id, title: screen.title, ...(screen.viewports ? { viewports: screen.viewports } : {}) });

/** The wall's rows in list order: a direction row in its original's place, a flow in its first step's place, a row group in its first member's place, a screen row for the rest. */
export const wallRows = (screens: readonly Screen[], plan: WallPlan): WallRow[] =>
  wallRowPlans(screens, plan).map((entry): WallRow => {
    if (entry.kind === 'screen') return wallScreen(entry.screen);
    if (entry.kind === 'directions') return { group: { of: wallScreen(entry.row.root), members: entry.row.members.map(wallScreen) }, viewport: entry.row.viewport };
    if (entry.kind === 'row') {
      const { columns } = entry.row;
      return { rowGroup: { members: entry.row.members.map(wallScreen), ...(columns === undefined ? {} : { columns }) }, viewport: entry.row.viewport };
    }
    return { flow: { steps: entry.row.steps.map(wallScreen) }, viewport: entry.row.viewport };
  });

/** A plan with no flow and no row group in it: what a direction-only caller passes where a `WallPlan` is wanted. */
export const directionsOnly = (directions: DirectionPlan): WallPlan => ({ directions, flows: { rows: new Map(), stepOf: new Map(), paused: new Map() }, rowGroups: emptyRowGroups() });

/** The id a wall row goes by: a direction row's original, a flow's first step, a row group's first member, or the screen. */
export const rowIdOf = (entry: ReturnType<typeof wallRowPlans>[number]): string => {
  if (entry.kind === 'screen') return entry.screen.id;
  if (entry.kind === 'directions') return entry.row.root.id;
  if (entry.kind === 'row') return entry.row.members[0]?.id ?? '';
  return entry.row.steps[0]?.id ?? '';
};

/** The rail lays a group out as a 2×2 grid so every direction is on screen at once; the full-screen page keeps one row. */
export const directionColumns = (compact: boolean): number | undefined => (compact ? 2 : undefined);

// ---- Names ----

/** "Pricing · 3 directions", "Pricing · 1 direction". */
export const rowTitle = (title: string, count: number): string => `${title} · ${count} ${count === 1 ? 'direction' : 'directions'}`;

export type DirectionBoardLabel = { name: string; detail: string; full: string };

/** The label of a board in a row: "Current" with its viewport, or the direction's letter with the agent's short name. */
export const boardLabel = (screen: Screen, viewport: Viewport): DirectionBoardLabel => {
  if (screen.direction === undefined) {
    const detail = `${viewport.label} ${viewport.width}×${viewport.height}`;
    return { name: 'Current', detail, full: `Current · ${detail}` };
  }
  const { letter, name } = screen.direction;
  return { name: letter, detail: name, full: `${letter} · ${name}` };
};

/** What a screen reader hears for a board's Keep button: the visible words first, then which board. */
export const keepLabel = (screen: Screen, originalTitle: string): string =>
  screen.direction === undefined ? `Keep this one: the current ${originalTitle}` : `Keep this one: direction ${screen.direction.letter}, ${screen.direction.name}`;

// ---- Keep this one ----

export const KEEP_NOT_WRITTEN_REASON = 'Not written yet.';

export type KeepInput = ScreenGate & {
  /** Edit mode (Play uses the design like a prototype). */
  editing: boolean;
  /** A screen action is running. */
  busy: boolean;
  /** The board's file is on disk. */
  written: boolean;
};

export type KeepState = {
  /** Drawn at all: Edit mode, the current design. An old version keeps the row's layout and hides the buttons. */
  shown: boolean;
  disabled: boolean;
  /** Why it is off, as a sentence (null while it is on, or off only because a request is running). */
  reason: string | null;
};

export const keepState = (input: KeepInput): KeepState => {
  if (input.viewing || !input.editing) return { shown: false, disabled: true, reason: null };
  const block = screensBlock(input);
  if (block !== null) return { shown: true, disabled: true, reason: block };
  if (!input.written) return { shown: true, disabled: true, reason: KEEP_NOT_WRITTEN_REASON };
  return { shown: true, disabled: input.busy, reason: null };
};

/** Try 3 directions is off while the screen is a row's original or one of its directions (§6.3). Null when it is on offer. */
export const directionsOffReason = (screenId: string, plan: DirectionPlan, titleOf: (id: string) => string): string | null => {
  if (plan.rows.has(screenId)) return 'This screen already has directions. Keep one first.';
  const original = plan.memberOf.get(screenId);
  return original === undefined ? null : `This is a direction of ${titleOf(original)}. Keep one first.`;
};

/** What the file looked like to the wall: size and mtime, or null when it is not there. */
export type ScreenFileStatus = { exists: boolean; size: number; mtime: FileStamp['mtime'] };

export const stampOfFile = (status: ScreenFileStatus | undefined): FileStamp | null => (status !== undefined && status.exists ? { size: status.size, mtime: status.mtime } : null);

/** The request for "Keep this one": `files` names the original and every direction with what the wall shows of it (§6.2). */
export const keepRequest = (input: { stamp: string; row: DirectionRowPlan; keep: string; files: Readonly<Record<string, ScreenFileStatus>> }): Extract<EditRequest, { op: 'keep-direction' }> => ({
  op: 'keep-direction',
  screens: input.stamp,
  of: input.row.root.id,
  keep: input.keep,
  files: [input.row.root, ...input.row.members].map((screen) => ({ id: screen.id, file: stampOfFile(input.files[screen.id]) })),
});

/** The notice's title: the service's label and its detail as one sentence ("Kept B for Pricing. The others are in the trash."). */
export const keptNotice = (edit: { id: string; label: string; detail?: string; undoable: boolean }): { id: string; label: string; undoable: boolean } => ({
  id: edit.id,
  label: edit.detail ? `${edit.label}. ${edit.detail}` : edit.label,
  undoable: edit.undoable,
});

// ---- Moving a row ----

/**
 * The screen list with a row dropped into gap `gap` of the visible rows (`rowIds`, top to bottom; 0 = above the first). A row that
 * has directions takes them along (`moving` is the original and its directions): they follow it, so the list stays one row's
 * entries together. Screens that have no row (a viewport subset the wall hides) keep their places. Null when nothing would change.
 */
export const moveRowToGap = (order: readonly string[], rowIds: readonly string[], movedId: string, moving: ReadonlySet<string>, gap: number): string[] | null => {
  const at = rowIds.indexOf(movedId);
  if (at < 0 || gap < 0 || gap > rowIds.length || gap === at || gap === at + 1) return null;
  const rest = order.filter((id) => !moving.has(id));
  const taken = order.filter((id) => moving.has(id) && id !== movedId);
  // The row that will sit right below the dropped one (the moved row itself does not count).
  const below = rowIds.slice(gap).find((id) => id !== movedId);
  const index = below === undefined ? rest.length : rest.indexOf(below);
  if (index < 0 || !order.includes(movedId)) return null;
  const next = [...rest.slice(0, index), movedId, ...taken, ...rest.slice(index)];
  return next.every((id, position) => id === order[position]) ? null : next;
};

// ---- The viewport a row is shown at, kept per design ----

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** `directionViewport` of the saved view settings: an object of original id → viewport id; anything else is dropped. */
export const readDirectionViewports = (raw: unknown): Record<string, string> => {
  if (!isRecord(raw)) return {};
  const out: Record<string, string> = {};
  for (const [of, id] of Object.entries(raw)) if (typeof id === 'string') out[of] = id;
  return out;
};

// ---- Room on the wall ----

/**
 * World px reserved above a row for its header ("Pricing · 3 directions", Show at). The header and the label under it are screen px
 * (about 62 of them, 88 when a narrow rail wraps the select under the title), so the room has to cover that at the zoom Fit gives:
 * about 0.17 on the full-screen page, 0.11 on the rail, whose grid is two boards wide.
 */
export const DIRECTION_HEAD_ROOM = 360;
export const DIRECTION_HEAD_ROOM_RAIL = 780;
/** World px added between the lines of the rail's grid, so the second line's labels have room at the rail's small zoom. */
export const DIRECTION_LINE_ROOM = 160;

/**
 * World px added to the header room of a direction row whose screen is a step of a paused flow, for the muted line under
 * its title ("Part of Checkout, shown as rows until you keep a direction."). The rail's line wraps, so it gets more.
 */
export const PAUSED_LINE_ROOM = 140;
export const PAUSED_LINE_ROOM_RAIL = 340;

/** Screen px a row header and its label need at the zoom Fit gives, and the wall width (screen px) Fit fills, per surface. */
const HEAD_PX = { page: 70, rail: 96 } as const;
const FIT_WIDTH = { page: 1200, rail: 272 } as const;

/**
 * World px reserved above every grouped row (directions, flows and row groups) of one wall. Without a flow or a row group it is
 * `base`, exactly as before. A flow or a row group can be one long line, so Fit zooms out with the wall's width: the room grows
 * with it, so the header still has its `HEAD_PX` on screen at Fit (technical design A7, row marks T11). `wallWidth` is the
 * laid-out wall's width before any room is added.
 */
export const headRoomFor = (input: { base: number; compact: boolean; wallWidth: number; hasLongRows: boolean }): number => {
  if (!input.hasLongRows || !Number.isFinite(input.wallWidth) || input.wallWidth <= 0) return input.base;
  const surface = input.compact ? 'rail' : 'page';
  return Math.max(input.base, Math.ceil((HEAD_PX[surface] * input.wallWidth) / FIT_WIDTH[surface]));
};

export type SpacedLayout = {
  layout: WallLayout;
  /** Each grouped row's header strip, world px, by the row's id (a direction row's original, a flow's first step, a row's first member). */
  heads: Map<string, Box>;
};

const shiftBox = (box: Box, dy: number): Box => ({ ...box, y: box.y + dy });

/** `spaceGroupRows` for a wall of direction rows only (its output is unchanged by flows; the tests pin it). */
export const spaceDirectionRows = (layout: WallLayout, plan: DirectionPlan, headRoom: number = DIRECTION_HEAD_ROOM, lineRoom: number = DIRECTION_LINE_ROOM): SpacedLayout =>
  spaceGroupRows(layout, directionsOnly(plan), headRoom, lineRoom);

/**
 * The layout with room for every grouped row's header above it and between the lines of a grid. `layoutWall` places the cells;
 * this moves them down (a row's cells by what the rows above reserved plus its own header, a grid's second line by one more line
 * of room) and answers where each header goes. A flow's steps are always on line 0; a row group wraps like the rail's direction
 * grid (2 per line on the rail, `rowColumns` on the page). A direction row whose original is a member of a paused flow or row
 * gets `pausedRoom` more, for its paused line. Plain rows move only by what the rows above them reserved.
 */
export const spaceGroupRows = (layout: WallLayout, plan: WallPlan, headRoom: number = DIRECTION_HEAD_ROOM, lineRoom: number = DIRECTION_LINE_ROOM, pausedRoom = 0): SpacedLayout => {
  const { directions, flows, rowGroups } = plan;
  if (directions.rows.size === 0 && flows.rows.size === 0 && rowGroups.rows.size === 0) return { layout, heads: new Map() };
  const isGrouped = (cell: WallArtboard): boolean =>
    cell.screen !== null && (directions.rows.has(cell.screen) || directions.memberOf.has(cell.screen) || flows.stepOf.has(cell.screen) || rowGroups.memberOf.has(cell.screen));
  /** The room above one row: its header, plus the paused line when it has one. */
  const roomOf = (rowId: string | undefined): number => headRoom + (rowId !== undefined && directions.rows.has(rowId) && (flows.paused.has(rowId) || rowGroups.paused.has(rowId)) ? pausedRoom : 0);
  // By wall row index: how many lines the row has and its own header room.
  const rows = new Map<number, { lines: number; room: number }>();
  for (const cell of layout.artboards) {
    if (!isGrouped(cell) || cell.screen === null) continue;
    const rowId = directions.memberOf.get(cell.screen) ?? flows.stepOf.get(cell.screen) ?? rowGroups.memberOf.get(cell.screen) ?? cell.screen;
    const known = rows.get(cell.row);
    rows.set(cell.row, { lines: Math.max(known?.lines ?? 1, (cell.line ?? 0) + 1), room: roomOf(rowId) });
  }
  /** What the rows above row `row` reserved. */
  const before = (row: number): number => {
    let total = 0;
    for (const [groupRow, entry] of rows) if (groupRow < row) total += entry.room + (entry.lines - 1) * lineRoom;
    return total;
  };
  const heads = new Map<string, Box>();
  const artboards = layout.artboards.map((cell): WallArtboard => {
    const own = rows.get(cell.row);
    const dy = isGrouped(cell) && own !== undefined ? before(cell.row) + own.room + (cell.line ?? 0) * lineRoom : before(cell.row);
    if (dy === 0) return cell;
    return { ...cell, label: shiftBox(cell.label, dy), frame: shiftBox(cell.frame, dy) };
  });
  for (const cell of artboards) {
    if (cell.screen === null || !(directions.rows.has(cell.screen) || flows.rows.has(cell.screen) || rowGroups.rows.has(cell.screen))) continue;
    // The original (or the first step, or the first member) sits first on line 0 of its row: its label's top is the row's top.
    const room = rows.get(cell.row)?.room ?? headRoom;
    heads.set(cell.screen, { x: cell.label.x, y: cell.label.y - room, width: cell.label.width, height: room });
  }
  const ghost = layout.ghost === undefined ? undefined : { ...layout.ghost, box: shiftBox(layout.ghost.box, before(layout.ghost.row)) };
  const boxes = [...artboards.map(artboardBox), ...heads.values(), ...(ghost ? [ghost.box] : [])];
  const bounds = unionBoxes(boxes);
  return { layout: { artboards, ...(ghost ? { ghost } : {}), bounds }, heads };
};
