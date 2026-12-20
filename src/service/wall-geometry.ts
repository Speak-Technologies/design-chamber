// One wall as the full-screen page lays it out, with the user's arrangement on top
// (documentation/specs/phase-4-library-and-canvas-technical.md AD-C2). The service's pictures (the
// check's wall.png, the Whole wall export), the thumbnail choice and the agent's read all call this, so
// they agree with each other and with the page: the agent geometry is the page's own pipeline
// (`wallRows` → `layoutWall` → `spaceGroupRows`, as `board-set.ts` `rebuild()` runs it at full size,
// every viewport, no ghost), then `placeBoards` with layout.json.
//
// Pure: no I/O. The caller reads layout.json (`layout-file.ts`) and passes the parsed layout or null.

import { artboardBox, layoutWall } from '../guest/camera.ts';
import type { LayoutJson } from '../shared/layout-json.ts';
import type { AgentNote, DesignJson, Screen } from '../shared/types.ts';
import { placeBoards, type PlaceBox, type Placement } from '../shared/wall-place.ts';
import { NO_CHOICES, planWall, type WallPlan } from '../shared/wall-rows.ts';
import { findWall, resolveWalls, type ResolvedWall, type WallsResolution } from '../shared/walls.ts';
import { DIRECTION_HEAD_ROOM, DIRECTION_LINE_ROOM, headRoomFor, PAUSED_LINE_ROOM, spaceGroupRows, wallRows } from '../ui/model/directions-model.ts';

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
  /** True when the user arranged anything on this wall or there are notes to draw: pictures use the placed boxes. */
  arranged: boolean;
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
export const placeWall = (design: DesignJson, layout: LayoutJson | null, wanted?: string | null): PlacedWall => {
  const resolution = resolveWalls(design, layout);
  const wall = findWall(resolution, wanted);
  const first = resolution.walls[0]?.id ?? wall.id;
  const screens = design.screens.filter((screen) => resolution.wallOf.get(screen.id) === wall.id && !resolution.hidden.has(screen.id));
  const plan = planWall(screens, design.viewports, NO_CHOICES);
  const placed = layoutWall(wallRows(screens, plan), design.viewports);
  const headRoom = headRoomFor({ base: DIRECTION_HEAD_ROOM, compact: false, wallWidth: placed.bounds?.width ?? 0, hasLongRows: plan.flows.rows.size > 0 || plan.rowGroups.rows.size > 0 });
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
  return { wall, resolution, screens, plan, placement, heads: headsOf(plan, placement.heads), arranged: placement.arrangedAny || placement.notes.length > 0 };
};
