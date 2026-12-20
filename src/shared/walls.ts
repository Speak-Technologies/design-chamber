// A canvas's walls (documentation/specs/phase-4-library-and-canvas-technical.md AD-C4): which walls
// there are, in what order and under what names, and which wall each screen is on. Pure and shared:
// the wall, the rail, the check, exports and Present all read the same answer.
//
// Two writers, one rule each. The agent names walls in design.json (`walls`, `screens[].wall`); the
// user's changes live in layout.json (`walls.added`, `walls.names`, `walls.order`, `walls.removed`,
// `screenWall`) and win. A group (a direction row, a flow, a row group) never spans walls: every
// member goes to the wall of the group's first screen. `screensOfWall` (the per-wall filter the
// callers use) is WP-C3's; this module only resolves.

import { SCREENS_PER_WALL_MAX, WALLS_MAX } from './limits.ts';
import type { LayoutJson } from './layout-json.ts';
import type { AgentWall, Screen, Viewport } from './types.ts';
import { NO_CHOICES, planWall, rowScreenIdsOf, wallRowPlans } from './wall-rows.ts';

/** The one wall a canvas has when nobody names any. */
export const DEFAULT_WALL: Readonly<AgentWall> = Object.freeze({ id: 'main', name: 'Main' });

export type ResolvedWall = {
  id: string;
  name: string;
  /** Who made the wall: the agent's design.json, the user's layout.json, or the default. */
  source: 'agent' | 'user' | 'default';
};

/** Something the check reports about walls (info level; the sentence is the check's). */
export type WallProblem =
  /** A screen names a wall nobody lists: it is on the first wall. */
  | { code: 'unknown-wall'; screen: string; wall: string }
  /** A screen is on an agent wall the user deleted: it is on the first wall. */
  | { code: 'removed-wall'; screen: string; wall: string }
  /** The agent names a wall the user renamed: the user's name is shown. */
  | { code: 'renamed-wall'; wall: string; agentName: string; userName: string }
  /** The agent put a screen on one wall and the user moved it to another: the user's wall wins. */
  | { code: 'moved-screen'; screen: string; agentWall: string; userWall: string }
  /** More screens than one wall shows: the rest are not on it. */
  | { code: 'wall-full'; wall: string; hidden: string[] }
  /** More walls than a canvas holds: the rest are not shown. */
  | { code: 'too-many-walls'; count: number };

export type WallsResolution = {
  /** In order, never empty, at most `WALLS_MAX`. */
  walls: ResolvedWall[];
  /** Every screen id → its wall id (a wall in `walls`). */
  wallOf: Map<string, string>;
  /** Screens past `SCREENS_PER_WALL_MAX` on their wall, by id: on no wall's view. */
  hidden: Set<string>;
  problems: WallProblem[];
};

type DesignWalls = { screens: readonly Screen[]; viewports: readonly Viewport[]; walls?: readonly AgentWall[] };

/**
 * The walls of a canvas and the wall of each screen (AD-C4):
 * 1. Walls: the agent's (minus the ones the user removed), then the user's added ones; none at all is
 *    one wall "Main". `walls.order` puts the walls it names first, in its order; the rest keep theirs.
 *    A user name (`walls.names`) wins over the agent's.
 * 2. A screen: the user's `screenWall` when that wall exists, else the agent's `wall` when it exists,
 *    else the first wall (with a problem when it named one).
 * 3. Every member of a group follows the group's first screen, so a group never spans walls.
 * 4. Past `SCREENS_PER_WALL_MAX` on one wall, the later screens (list order) are hidden there.
 */
export const resolveWalls = (design: DesignWalls, layout: LayoutJson | null): WallsResolution => {
  const problems: WallProblem[] = [];
  const removed = new Set(layout?.walls?.removed ?? []);
  const names = layout?.walls?.names ?? {};
  const listed: ResolvedWall[] = [];
  const seen = new Set<string>();
  const add = (id: string, name: string, source: ResolvedWall['source']): void => {
    if (seen.has(id)) return;
    seen.add(id);
    // Own keys only: `constructor` is a valid wall id, and a plain object answers it from its prototype.
    const userName = Object.hasOwn(names, id) ? names[id] : undefined;
    listed.push({ id, name: userName ?? name, source });
    if (source === 'agent' && userName !== undefined && userName !== name) problems.push({ code: 'renamed-wall', wall: id, agentName: name, userName });
  };
  for (const wall of design.walls ?? []) if (!removed.has(wall.id)) add(wall.id, wall.name, 'agent');
  for (const wall of layout?.walls?.added ?? []) add(wall.id, wall.name, 'user');
  // No wall named anywhere (or every agent wall removed and none added): the default wall, which the user may still rename.
  if (listed.length === 0) add(DEFAULT_WALL.id, DEFAULT_WALL.name, 'default');
  const order = layout?.walls?.order ?? [];
  const rank = (id: string): number => {
    const at = order.indexOf(id);
    return at < 0 ? order.length : at;
  };
  // A stable sort: walls `order` names come first in its order; the rest keep their place.
  const walls = listed.map((wall, index) => ({ wall, index })).sort((a, b) => rank(a.wall.id) - rank(b.wall.id) || a.index - b.index).map(({ wall }) => wall);
  if (walls.length > WALLS_MAX) {
    problems.push({ code: 'too-many-walls', count: walls.length });
    walls.length = WALLS_MAX;
  }
  // Never empty: the cap above keeps at least the first wall.
  const first = walls[0] ?? { ...DEFAULT_WALL, source: 'default' as const };
  const known = new Set(walls.map((wall) => wall.id));
  const agentKnown = new Set((design.walls ?? []).map((wall) => wall.id));

  const own = new Map<string, string>();
  const screenWall = layout?.screenWall ?? {};
  for (const screen of design.screens) {
    const userWall = Object.hasOwn(screenWall, screen.id) ? screenWall[screen.id] : undefined;
    const agentWall = screen.wall;
    if (userWall !== undefined && known.has(userWall)) {
      own.set(screen.id, userWall);
      if (agentWall !== undefined && agentWall !== userWall && known.has(agentWall)) problems.push({ code: 'moved-screen', screen: screen.id, agentWall, userWall });
      continue;
    }
    if (agentWall !== undefined && known.has(agentWall)) {
      own.set(screen.id, agentWall);
      continue;
    }
    own.set(screen.id, first.id);
    if (agentWall === undefined) continue;
    if (removed.has(agentWall) && agentKnown.has(agentWall)) problems.push({ code: 'removed-wall', screen: screen.id, wall: agentWall });
    else problems.push({ code: 'unknown-wall', screen: screen.id, wall: agentWall });
  }

  // Groups follow their first screen (AD-C4 "Groups never span walls").
  const wallOf = new Map(own);
  const plan = planWall(design.screens, design.viewports, NO_CHOICES);
  for (const row of wallRowPlans(design.screens, plan)) {
    if (row.kind === 'screen') continue;
    const rowId = row.kind === 'directions' ? row.row.root.id : row.kind === 'flow' ? row.row.steps[0]?.id : row.row.members[0]?.id;
    if (rowId === undefined) continue;
    const ids = rowScreenIdsOf(plan, rowId);
    const lead = own.get(ids[0] ?? rowId) ?? first.id;
    for (const id of ids) wallOf.set(id, lead);
  }

  const hidden = new Set<string>();
  const counts = new Map<string, string[]>();
  for (const screen of design.screens) {
    const wall = wallOf.get(screen.id) ?? first.id;
    const onWall = counts.get(wall) ?? [];
    if (onWall.length >= SCREENS_PER_WALL_MAX) hidden.add(screen.id);
    else onWall.push(screen.id);
    counts.set(wall, onWall);
  }
  for (const wall of walls) {
    const over = design.screens.filter((screen) => hidden.has(screen.id) && wallOf.get(screen.id) === wall.id).map((screen) => screen.id);
    if (over.length > 0) problems.push({ code: 'wall-full', wall: wall.id, hidden: over });
  }
  return { walls, wallOf, hidden, problems };
};

/** The wall a deep link or the view state names (an id, else a name ignoring case), else the first wall. */
export const findWall = (resolution: WallsResolution, wanted: string | null | undefined): ResolvedWall => {
  const first = resolution.walls[0] ?? { ...DEFAULT_WALL, source: 'default' as const };
  if (wanted === null || wanted === undefined) return first;
  return resolution.walls.find((wall) => wall.id === wanted) ?? resolution.walls.find((wall) => wall.name.toLowerCase() === wanted.toLowerCase()) ?? first;
};
