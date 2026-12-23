// One wall as the full-screen page lays it out, with the user's arrangement on top
// (documentation/specs/phase-4-library-and-canvas-technical.md AD-C2). The service's pictures (the
// check's wall.png, the Whole wall export), the thumbnail choice and the agent's read all call this, so
// they agree with each other and with the page: the agent geometry is the page's own pipeline
// (`wallRows` → `layoutWall` → `spaceGroupRows`, as `board-set.ts` `rebuild()` runs it at full size,
// every viewport, no ghost), then `placeBoards` with layout.json.
//
// The user's drawings (drawings.json) sit over the placed wall, in the same px, so a wall with drawings is always
// placed and its box grows to hold them.
//
// Pure: no I/O. The caller reads layout.json (`layout-file.ts`) and drawings.json (`drawings/read.ts`) and passes
// them parsed, or null.

import { LAYOUT_FILE, type LayoutJson } from '../shared/layout-json.ts';
import type { BoardFile } from '../shared/board/schema.ts';
import { LAYOUT_JSON_MAX_BYTES } from '../shared/limits.ts';
import type { AgentNote, DesignJson, Screen, Viewport } from '../shared/types.ts';
import { wallDrawingsOf, type WallDrawings } from './drawings/picture.ts';
import type { ArrangedWallInput, WallNote } from './export/contracts.ts';
import { placeBoards, type PlaceBox, type Placement } from '../shared/wall-place.ts';
import { NOTE_SIZE_PX, stickyTextPx } from '../shared/note-text.ts';
import { NO_CHOICES, planWall, type ViewChoices, type WallPlan } from '../shared/wall-rows.ts';
import { findWall, resolveWalls, type ResolvedWall, type WallsResolution } from '../shared/walls.ts';
import { parseLayoutBytes } from './layout-file.ts';
import { artboardBox, DIRECTION_LINE_ROOM, headRoomFor, layoutWall, PAUSED_LINE_ROOM, spaceGroupRows, wallRows } from '../shared/wall-spacing.ts';

/** A grouped row's header text: its name (agent text, shown as text only) and a short detail. */
export type WallHead = { rowId: string; box: PlaceBox; name: string; detail: string };

export type PlacedWall = {
  wall: ResolvedWall;
  resolution: WallsResolution;
  /** The screens on this wall, in design order (hidden ones past the cap left out). */
  screens: Screen[];
  plan: WallPlan;
  placement: Placement;
  heads: WallHead[];
  /** What the user drew on this wall; `placement.bounds` holds it too. */
  drawings: WallDrawings | null;
  /** True when the user arranged anything on this wall or there are notes or drawings: pictures use the placed boxes. */
  arranged: boolean;
};

const union = (a: PlaceBox | null, b: PlaceBox): PlaceBox => {
  if (a === null) return b;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
};

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

const headsOf = (plan: WallPlan, boxes: ReadonlyMap<string, PlaceBox>): WallHead[] => {
  const heads: WallHead[] = [];
  for (const [rowId, box] of boxes) {
    const flow = plan.flows.rows.get(rowId);
    if (flow !== undefined) {
      heads.push({ rowId, box, name: flow.name, detail: plural(flow.steps.length, 'step', 'steps') });
      continue;
    }
    const group = plan.rowGroups.rows.get(rowId);
    if (group !== undefined) {
      heads.push({ rowId, box, name: group.name, detail: plural(group.members.length, 'screen', 'screens') });
      continue;
    }
    const direction = plan.directions.rows.get(rowId);
    if (direction !== undefined) heads.push({ rowId, box, name: direction.root.title, detail: plural(direction.members.length, 'direction', 'directions') });
  }
  return heads;
};

/**
 * The wall `wanted` names (an id or a name, else the first wall) laid out and placed. Agent notes go to
 * the wall they name, or to the first wall when they name none or one that is not there.
 */
export const placeWall = (
  design: DesignJson,
  layout: LayoutJson | null,
  wanted?: string | null,
  choices: ViewChoices = NO_CHOICES,
  drawn: BoardFile | null = null,
): PlacedWall => {
  const resolution = resolveWalls(design, layout);
  const wall = findWall(resolution, wanted);
  // An agent note with no wall (or an unknown one) is on the home wall, like an unmarked screen.
  const first = resolution.home;
  const screens = design.screens.filter((screen) => resolution.wallOf.get(screen.id) === wall.id && !resolution.hidden.has(screen.id));
  // The Show at choices the page uses (a row's viewport), so board keys match what the user arranged.
  const plan = planWall(screens, design.viewports, choices);
  const placed = layoutWall(wallRows(screens, plan), design.viewports);
  const headRoom = headRoomFor({ wallWidth: placed.bounds?.width ?? 0, hasLongRows: plan.flows.rows.size > 0 || plan.rowGroups.rows.size > 0 });
  const spaced = spaceGroupRows(placed, plan, headRoom, DIRECTION_LINE_ROOM, PAUSED_LINE_ROOM);
  const known = new Set(resolution.walls.map((one) => one.id));
  const notes: AgentNote[] = (design.notes ?? []).filter((note) => (note.wall !== undefined && known.has(note.wall) ? note.wall : first) === wall.id);
  const placement = placeBoards({
    wall: wall.id,
    cells: spaced.layout.artboards.flatMap((cell) => (cell.screen === null ? [] : [{ screen: cell.screen, viewport: cell.viewport.id, box: artboardBox(cell) }])),
    heads: spaced.heads,
    plan,
    layout,
    notes,
  });
  const drawings = wallDrawingsOf(drawn, wall.id);
  return {
    wall,
    resolution,
    screens,
    plan,
    placement: drawings === null ? placement : { ...placement, bounds: union(placement.bounds, drawings.bounds) },
    heads: headsOf(plan, placement.heads),
    drawings,
    arranged: placement.arrangedAny || placement.notes.length > 0 || drawings !== null,
  };
};

/** layout.json from a design's file source (live or a version): null when absent, over the cap or unreadable. */
export const readLayoutFrom = async (source: { read(rel: string): Promise<{ bytes: Buffer } | null>; stat?(rel: string): Promise<{ size: number } | null> }): Promise<LayoutJson | null> => {
  const size = (await source.stat?.(LAYOUT_FILE).catch(() => null))?.size ?? null;
  if (size !== null && size > LAYOUT_JSON_MAX_BYTES) return null;
  const file = await source.read(LAYOUT_FILE).catch(() => null);
  if (file === null) return null;
  const parsed = parseLayoutBytes(file.bytes);
  return parsed.state === 'ok' ? parsed.layout : null;
};

/** A section's title on the wall (`.dc-note-title`), px. */
const SECTION_TITLE_PX = 14;

/** The Whole wall export's input for a placed wall (Phase 4 C1), or undefined when the wall is not arranged. */
export const arrangedWallOf = (placed: PlacedWall, viewports: readonly Viewport[]): ArrangedWallInput | undefined => {
  const bounds = placed.placement.bounds;
  if (!placed.arranged || bounds === null) return undefined;
  const titles = new Map(placed.screens.map((screen) => [screen.id, screen.title]));
  const boards = placed.placement.boards.flatMap((board) => {
    const viewport = viewports.find((one) => one.id === board.viewport);
    return viewport === undefined ? [] : [{ screen: board.screen, title: titles.get(board.screen) ?? board.screen, viewport, box: board.box }];
  });
  const notes = placed.placement.notes.flatMap((note): WallNote[] => {
    if (note.kind === 'link') return [];
    if (note.kind === 'section') return [{ kind: note.kind, box: note.box, text: note.text, px: SECTION_TITLE_PX }];
    if (note.kind === 'sticky') return [{ kind: note.kind, box: note.box, text: note.text, px: stickyTextPx(note.box.width), color: note.color ?? ('yellow' as const) }];
    return [{ kind: note.kind, box: note.box, text: note.text, px: NOTE_SIZE_PX[note.size ?? 'body'] }];
  });
  const links = placed.placement.notes.flatMap((note) => (note.kind === 'link' ? [{ box: note.box, target: note.target }] : []));
  return { bounds, boards, heads: placed.heads.map(({ box, name, detail }) => ({ box, name, detail })), notes, links, ...(placed.drawings === null ? {} : { drawings: placed.drawings }) };
};
