// A canvas's walls (documentation/specs/phase-4-library-and-canvas-technical.md AD-C4): which walls
// there are, in what order and under what names, and which wall each screen is on. Pure and shared:
// the wall, the rail, the check, exports and Present all read the same answer.
//
// Two writers, one rule each. The agent names walls in design.json (`walls`, `screens[].wall`); the
// user's changes live in layout.json (`walls.added`, `walls.names`, `walls.order`, `walls.removed`,
// `screenWall`) and win. A group (a direction row, a flow, a row group) never spans walls: every
// member goes to the wall of the group's first screen. `screensOfWall` is the per-wall filter every
// caller uses (Present, exports, the check, look); `screensByWall` is "All walls".

import { parseFlowName } from './design-json.ts';
import { SCREEN_ID_PATTERN, SCREENS_PER_WALL_MAX, WALL_NAME_MAX, WALLS_MAX } from './limits.ts';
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
  /** A screen names a wall nobody lists: it is on the home wall. */
  | { code: 'unknown-wall'; screen: string; wall: string }
  /** A screen is on an agent wall the user deleted: it is on the home wall. */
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
  /**
   * The wall a screen or note with no wall of its own is on: the first wall before the user's order
   * (the agent's first, else the first the user added, else Main). Reordering the walls never moves
   * a screen, so this is not `walls[0]` once the user puts another wall first.
   */
  home: string;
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
 *    else the home wall, the first before `walls.order` (with a problem when it named one).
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
  // Never empty: the cap above keeps at least the first wall. Home is the first in listing order, so a
  // reorder (which only changes `walls`) never moves an unmarked screen.
  const shown = new Set(walls.map((wall) => wall.id));
  const first = listed.find((wall) => shown.has(wall.id)) ?? walls[0] ?? { ...DEFAULT_WALL, source: 'default' as const };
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
  return { walls, home: first.id, wallOf, hidden, problems };
};

/**
 * Every screen on `wallId` in list order, the ones past `SCREENS_PER_WALL_MAX` included: what a wall
 * op acts on (delete moves or trashes them all, so none is left on a wall that is gone).
 */
export const wallMembers = <S extends Pick<Screen, 'id'>>(screens: readonly S[], resolution: WallsResolution, wallId: string): S[] =>
  screens.filter((screen) => resolution.wallOf.get(screen.id) === wallId);

/**
 * The screens a wall shows, in list order (AD-C4): every caller (Present, exports, the check, look)
 * filters with this first. Screens past `SCREENS_PER_WALL_MAX` are on no wall's view (`wall-full`).
 */
export const screensOfWall = <S extends Pick<Screen, 'id'>>(screens: readonly S[], resolution: WallsResolution, wallId: string): S[] =>
  screens.filter((screen) => resolution.wallOf.get(screen.id) === wallId && !resolution.hidden.has(screen.id));

/** "All walls": each wall in order with the screens it shows. A group stays whole, as it is on one wall. */
export const screensByWall = <S extends Pick<Screen, 'id'>>(screens: readonly S[], resolution: WallsResolution): { wall: ResolvedWall; screens: S[] }[] =>
  resolution.walls.map((wall) => ({ wall, screens: screensOfWall(screens, resolution, wall.id) }));

/** A wall name as the user typed it, by the flow-name rules (one line, no invisible or bidi character), 1 to `WALL_NAME_MAX`; else null. */
export const parseWallName = (value: unknown): string | null => {
  const name = parseFlowName(value);
  return name !== null && name.length <= WALL_NAME_MAX ? name : null;
};

/** Whether another wall than `except` already has this name, ignoring case (names are unique per canvas). */
export const wallNameTaken = (resolution: WallsResolution, name: string, except: string | null = null): boolean => {
  const key = name.normalize('NFC').toLowerCase();
  return resolution.walls.some((wall) => wall.id !== except && wall.name.normalize('NFC').toLowerCase() === key);
};

/** The longest wall id `SCREEN_ID_PATTERN` allows. */
const WALL_ID_MAX = 41;

/**
 * A new wall's id from its name (AD-C4 `WALL_ID_PATTERN` = `SCREEN_ID_PATTERN`): lower-case ASCII
 * letters (accents dropped, ß as ss), digits and single hyphens, `wall` when nothing is left, then `-2`, `-3`… until it is not in
 * `taken` (every id any writer ever used on this canvas, so a new wall never picks up an agent wall's
 * screens or a removed wall's place).
 */
export const newWallId = (name: string, taken: ReadonlySet<string>): string => {
  const reduced = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const stem = reduced === '' ? 'wall' : reduced;
  for (let n = 1; ; n += 1) {
    const suffix = n === 1 ? '' : `-${n}`;
    const base = stem.slice(0, WALL_ID_MAX - suffix.length).replace(/-+$/, '') || 'wall';
    const id = `${base}${suffix}`;
    if (SCREEN_ID_PATTERN.test(id) && !taken.has(id)) return id;
  }
};

/** The wall a deep link or the view state names (an id, else a name ignoring case), else the first wall. */
export const findWall = (resolution: WallsResolution, wanted: string | null | undefined): ResolvedWall => {
  const first = resolution.walls[0] ?? { ...DEFAULT_WALL, source: 'default' as const };
  if (wanted === null || wanted === undefined) return first;
  return resolution.walls.find((wall) => wall.id === wanted) ?? resolution.walls.find((wall) => wall.name.toLowerCase() === wanted.toLowerCase()) ?? first;
};
