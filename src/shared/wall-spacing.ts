// The wall's rows and the room it reserves above grouped rows (directions, flows, row groups), shared so the
// page, the rail and the service's pictures lay a wall out the same way (Phase 4 AD-C2). Moved unchanged from
// `src/guest/camera.ts` (the wall geometry types, `unionBoxes`, `artboardBox`) and
// `src/ui/model/directions-model.ts` (`wallRows`, `headRoomFor`, `spaceGroupRows`); both re-export them.
// Pure: no DOM, no I/O.

import { artboardIdOf } from './bridge-protocol.ts';
import { ARTBOARD_LABEL_HEIGHT, WALL_GAP } from './limits.ts';
import type { Screen, Viewport } from './types.ts';
import { wallRowPlans, type WallPlan } from './wall-rows.ts';

// ---- Wall geometry ----

export type Box = { x: number; y: number; width: number; height: number };
type Size = { width: number; height: number };

/** A wall row: a canvas screen, or the page (`id: null`). */
export type WallScreen = { id: string | null; title: string; viewports?: readonly string[] };

/**
 * A direction group shown as one row (Phase 2 §6.3): Current (the root screen `of`) first, then
 * `members` in letter order (`directionGroups` sorts them), every cell at `viewport`. A member's
 * own viewport subset is ignored: directions are compared at one size.
 */
export type WallDirectionRow = {
  group: { of: WallScreen; members: readonly WallScreen[] };
  viewport: Viewport;
};

/**
 * A flow shown as one row (flow rows §3.2): its steps in list order, every cell at `viewport`,
 * on one line whatever `directionColumns` says (the page and the rail alike, OQ2). A step's own
 * viewport subset is ignored: the flow is read at one size, like a direction row.
 */
export type WallFlowRow = {
  flow: { steps: readonly WallScreen[] };
  viewport: Viewport;
};

/**
 * A row group shown as one row (row marks §3.2): its members in list order, every cell at
 * `viewport`, on one line on the page or wrapped into lines of `columns` (L1); on the rail never
 * more per line than `directionColumns`. A member's own viewport subset is ignored: the row is
 * read at one size, like a direction row or a flow.
 */
export type WallRowGroupRow = {
  rowGroup: { members: readonly WallScreen[]; columns?: number };
  viewport: Viewport;
};

/** What `layoutWall` lays out: a screen row, a direction group in the root screen's place, or a flow or a row group in its first screen's place. */
export type WallRow = WallScreen | WallDirectionRow | WallFlowRow | WallRowGroupRow;

export type WallArtboard = {
  /** `artboardIdOf(screen, viewport.id)`. */
  id: string;
  screen: string | null;
  screenTitle: string;
  viewport: Viewport;
  row: number;
  col: number;
  /**
   * 0-based line within the row: 0 on every screen and flow row, the grid line on a direction row
   * laid out with `directionColumns` and on a row group that wraps (its `columns` or
   * `directionColumns`). `layoutWall` always sets it; absent (the page cell built in board-set)
   * reads as 0.
   */
  line?: number;
  /** The design frame, world px, at the viewport's size. */
  frame: Box;
  /** The label strip above the frame ("Home · Laptop 1280×800"). */
  label: Box;
};

/**
 * The "+ Screen" ghost row (Phase 2 §5.3): a button cell the wall draws, not a design frame.
 * It sits after the last row in the first column, at the size the caller passed (the UI uses
 * the first viewport's width × 240 px).
 */
export type WallGhost = {
  kind: 'ghost';
  /** The row index after the last screen or direction row. */
  row: number;
  /** World px; `x` is always the first column (0). */
  box: Box;
};

export type WallLayout = {
  artboards: WallArtboard[];
  /** Present only when `options.ghost` was passed. */
  ghost?: WallGhost;
  /** Union of every frame, label and the ghost box; null when there is nothing to show. */
  bounds: Box | null;
};

export const unionBoxes = (boxes: readonly Box[]): Box | null => {
  if (boxes.length === 0) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const box of boxes) {
    left = Math.min(left, box.x);
    top = Math.min(top, box.y);
    right = Math.max(right, box.x + box.width);
    bottom = Math.max(bottom, box.y + box.height);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
};

export const artboardBox = (artboard: WallArtboard): Box => ({
  x: artboard.label.x,
  y: artboard.label.y,
  width: artboard.frame.width,
  height: artboard.label.height + artboard.frame.height,
});

// ---- Auto-grid layout (moved unchanged from `src/guest/camera.ts`) ----

export type LayoutOptions = {
  gap?: number;
  labelHeight?: number;
  /**
   * Cells per line for direction rows and row groups: unset keeps them on one row (the page); the
   * rail passes 2 for its 2×2 grid. A finite value below 1 clamps to one cell per line. A row
   * group's own `columns` wraps it further (the smaller wins). Flow rows ignore it: their steps
   * always sit on one line.
   */
  directionColumns?: number;
  /** Size of the "+ Screen" ghost row after the last row; absent draws no ghost. */
  ghost?: Size;
};

/**
 * Rows = screens, direction groups or flows (in order), columns = viewports (in order). Column
 * width = the widest viewport in that column; row height = label + the tallest viewport that row
 * shows. A screen's optional `viewports` subset leaves its other cells empty; a row with no cell
 * is dropped. A direction group lays its cells out at its own viewport, one row by default or a
 * grid of `directionColumns` cells per line, and takes one row index whatever its line count. A
 * flow lays its steps on one line at its own viewport whatever `directionColumns` says (OQ2),
 * and takes one row index. A row group lays its members out like a direction group, at
 * `min(its columns, directionColumns)` per line (T8), and takes one row index. `options.ghost`
 * adds the "+ Screen" cell after the last row. Without a group, a flow or a ghost, the layout is
 * exactly the screen grid.
 */
export const layoutWall = (rows: readonly WallRow[], viewports: readonly Viewport[], options: LayoutOptions = {}): WallLayout => {
  const gap = options.gap ?? WALL_GAP;
  const labelHeight = options.labelHeight ?? ARTBOARD_LABEL_HEIGHT;
  // Unset (or not a finite number) keeps the page's single row; below 1 clamps to one cell per line.
  const columns = options.directionColumns === undefined || !Number.isFinite(options.directionColumns)
    ? Infinity
    : Math.max(1, Math.floor(options.directionColumns));

  const columnX: number[] = [];
  let x = 0;
  for (const viewport of viewports) {
    columnX.push(x);
    x += viewport.width + gap;
  }

  const artboards: WallArtboard[] = [];
  let y = 0;
  let row = 0;
  /** Lays `cells` at one viewport, `perLine` to a line, from the current `y`; answers the height used. */
  const placeGrid = (cells: readonly WallScreen[], viewport: Viewport, perLine: number): number => {
    const lineHeight = labelHeight + viewport.height;
    cells.forEach((cell, index) => {
      const line = Math.floor(index / perLine);
      const col = index % perLine;
      const left = col * (viewport.width + gap);
      const top = y + line * (lineHeight + gap);
      artboards.push({
        id: artboardIdOf(cell.id, viewport.id),
        screen: cell.id,
        screenTitle: cell.title,
        viewport,
        row,
        col,
        line,
        label: { x: left, y: top, width: viewport.width, height: labelHeight },
        frame: { x: left, y: top + labelHeight, width: viewport.width, height: viewport.height },
      });
    });
    const lines = Math.floor((cells.length - 1) / perLine) + 1;
    return lines * (lineHeight + gap);
  };
  for (const entry of rows) {
    if ('group' in entry) {
      y += placeGrid([entry.group.of, ...entry.group.members], entry.viewport, columns);
      row += 1;
      continue;
    }
    if ('rowGroup' in entry) {
      // T8: the agent's columns (L1) on the page, never more than the rail's directionColumns. The
      // parser only sets an integer 1..ROW_COLUMNS_MAX; the clamp keeps a bad caller from dividing by 0.
      const own = entry.rowGroup.columns;
      const perLine = Math.min(own === undefined || !Number.isFinite(own) ? Infinity : Math.max(1, Math.floor(own)), columns);
      y += placeGrid(entry.rowGroup.members, entry.viewport, perLine);
      row += 1;
      continue;
    }
    if ('flow' in entry) {
      const { viewport } = entry;
      // One line whatever directionColumns says (OQ2): a flow reads left to right on the page and the rail alike.
      entry.flow.steps.forEach((cell, index) => {
        const left = index * (viewport.width + gap);
        artboards.push({
          id: artboardIdOf(cell.id, viewport.id),
          screen: cell.id,
          screenTitle: cell.title,
          viewport,
          row,
          col: index,
          line: 0,
          label: { x: left, y, width: viewport.width, height: labelHeight },
          frame: { x: left, y: y + labelHeight, width: viewport.width, height: viewport.height },
        });
      });
      y += labelHeight + viewport.height + gap;
      row += 1;
      continue;
    }
    const screen = entry;
    const shown = new Set(screen.viewports ?? viewports.map((viewport) => viewport.id));
    const cells = viewports.map((viewport, col) => ({ viewport, col })).filter(({ viewport }) => shown.has(viewport.id));
    if (cells.length === 0) continue;
    const rowHeight = Math.max(...cells.map(({ viewport }) => viewport.height));
    for (const { viewport, col } of cells) {
      const left = columnX[col] ?? 0;
      artboards.push({
        id: artboardIdOf(screen.id, viewport.id),
        screen: screen.id,
        screenTitle: screen.title,
        viewport,
        row,
        col,
        line: 0,
        label: { x: left, y, width: viewport.width, height: labelHeight },
        frame: { x: left, y: y + labelHeight, width: viewport.width, height: viewport.height },
      });
    }
    y += labelHeight + rowHeight + gap;
    row += 1;
  }

  const ghost: WallGhost | undefined = options.ghost === undefined ? undefined : {
    kind: 'ghost',
    row,
    box: { x: 0, y, width: options.ghost.width, height: options.ghost.height },
  };
  const boxes = artboards.map(artboardBox);
  if (ghost !== undefined) boxes.push(ghost.box);
  const bounds = unionBoxes(boxes);
  return ghost === undefined ? { artboards, bounds } : { artboards, ghost, bounds };
};

// ---- The rows ----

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
