// The wall's row plan (documentation/specs/flow-rows-technical.md §3.1, row-marks-technical.md
// §3.1): which screens form a direction row, a flow row or a row group, and which viewport each
// row shows. Pure and shared: the UI (`src/ui/model/directions-model.ts` re-exports the direction
// half) and the check's wall picture plan the same rows, while the world geometry stays per
// surface (`layoutWall`, `src/guest/camera.ts`). `Screen.flow` and `Screen.row` are set only on
// members of a valid group by the parser (`design-json.ts` §2), so every consumer here just groups
// by key; the defensive skips below are unreachable after a parse.

import { directionGroups, flowGroups, rowMarkGroups, sharedViewports } from './design-json.ts';
import { FLOW_STEPS_MIN, ROW_SCREENS_MIN } from './limits.ts';
import type { Screen, Viewport } from './types.ts';

// ---- Direction rows (moved verbatim from src/ui/model/directions-model.ts, which re-exports them) ----

/** One direction row: the original ("Current"), its marked screens in letter order, and the viewport they are all shown at. */
export type DirectionRowPlan = {
  root: Screen;
  members: Screen[];
  /** The viewport every cell is shown at (the one the user chose, or the first of the original's). */
  viewport: Viewport;
  /** What "Show at" offers: the original's own viewports. */
  options: Viewport[];
};

export type DirectionPlan = {
  /** By the original's id. */
  rows: Map<string, DirectionRowPlan>;
  /** A member's id → the original's id. */
  memberOf: Map<string, string>;
};

/** The viewports the original is shown at: its own subset of the design's, or all of them. */
export const rowViewports = (root: Screen, viewports: readonly Viewport[]): Viewport[] => {
  const own = root.viewports === undefined ? viewports : viewports.filter((viewport) => root.viewports?.includes(viewport.id));
  return own.length > 0 ? [...own] : [...viewports];
};

/** The viewport a row shows: the chosen id when the original still has it, else the original's first. Null only for a design with no viewport. */
export const pickViewport = (options: readonly Viewport[], chosen: string | undefined): Viewport | null => options.find((viewport) => viewport.id === chosen) ?? options[0] ?? null;

/** The direction rows of a screen list. `chosen` answers the viewport saved for an original (unknown or none → the first). */
export const planDirections = (screens: readonly Screen[], viewports: readonly Viewport[], chosen: (of: string) => string | undefined): DirectionPlan => {
  const plan: DirectionPlan = { rows: new Map(), memberOf: new Map() };
  const byId = new Map(screens.map((screen) => [screen.id, screen] as const));
  for (const group of directionGroups(screens)) {
    const root = byId.get(group.of);
    if (root === undefined) continue;
    const options = rowViewports(root, viewports);
    const viewport = pickViewport(options, chosen(group.of));
    if (viewport === null) continue;
    plan.rows.set(root.id, { root, members: group.members, viewport, options });
    for (const member of group.members) plan.memberOf.set(member.id, root.id);
  }
  return plan;
};

// ---- Flow rows ----

export type FlowRowPlan = {
  key: string;
  name: string;
  /** Steps in list order, `FLOW_STEPS_MIN`..`FLOW_STEPS_MAX`. */
  steps: Screen[];
  /** The size every step is shown at: the chosen one when still shared, else options[0]. */
  viewport: Viewport;
  /** `sharedViewports(steps, design viewports)`: what Show at offers (never empty). */
  options: Viewport[];
};

export type FlowPlan = {
  /** By the first step's id (the row's id). */
  rows: Map<string, FlowRowPlan>;
  /** Every step id (the first included) → the row's id. */
  stepOf: Map<string, string>;
  /** A step that has directions → its paused flow's name. */
  paused: Map<string, { name: string }>;
};

// ---- Row groups (documentation/specs/row-marks-technical.md §3.1) ----

export type RowGroupPlan = {
  key: string;
  name: string;
  /** Members in list order, `ROW_SCREENS_MIN`..`ROW_SCREENS_MAX`. */
  members: Screen[];
  /** The size every member is shown at: the chosen one when still shared, else options[0]. */
  viewport: Viewport;
  /** `sharedViewports(members, design viewports)`: what Show at offers (never empty). */
  options: Viewport[];
  /** L1: members per line on the page (1..`ROW_COLUMNS_MAX`); absent = one line. */
  columns?: number;
};

export type RowGroupsPlan = {
  /** By the first member's id (the wall row's id). */
  rows: Map<string, RowGroupPlan>;
  /** Every member id (the first included) → the row's id. */
  memberOf: Map<string, string>;
  /** A member that has directions → its paused row's name. */
  paused: Map<string, { name: string }>;
};

export type WallPlan = { directions: DirectionPlan; flows: FlowPlan; rowGroups: RowGroupsPlan };

/** The saved Show at choices: a direction row by its original's id, a flow row and a row group by their keys. */
export type ViewChoices = {
  direction: (of: string) => string | undefined;
  flow: (key: string) => string | undefined;
  row: (key: string) => string | undefined;
};

/** No saved choice: every row shows its default size (the check, tests). */
export const NO_CHOICES: ViewChoices = { direction: () => undefined, flow: () => undefined, row: () => undefined };

/** A plan with no row group: what a caller with no row marks (or an old plan) holds. */
export const emptyRowGroups = (): RowGroupsPlan => ({ rows: new Map(), memberOf: new Map(), paused: new Map() });

/**
 * The row groups of a screen list, by key (§3.1). A group with a member that has directions is
 * paused (R8): no row, each such member named in `paused`. Every other group shows at the chosen
 * size while it is still shared, else the first shared size in design order, with the L1 value
 * the parser set on its members.
 */
const planRowGroups = (screens: readonly Screen[], viewports: readonly Viewport[], directions: DirectionPlan, chosen: ViewChoices['row']): RowGroupsPlan => {
  const plan = emptyRowGroups();
  for (const group of rowMarkGroups(screens)) {
    const first = group.members[0];
    if (first === undefined) continue;
    const pausedMembers = group.members.filter((member) => directions.rows.has(member.id));
    if (pausedMembers.length > 0) {
      for (const member of pausedMembers) plan.paused.set(member.id, { name: group.name });
      continue;
    }
    // Defensive: the parser keeps the mark only on 2..ROW_SCREENS_MAX members with a shared viewport.
    if (group.members.length < ROW_SCREENS_MIN) continue;
    const options = sharedViewports(group.members, viewports);
    const viewport = pickViewport(options, chosen(group.key));
    if (viewport === null) continue;
    const columns = first.row?.columns;
    plan.rows.set(first.id, { key: group.key, name: group.name, members: group.members, viewport, options, ...(columns === undefined ? {} : { columns }) });
    for (const member of group.members) plan.memberOf.set(member.id, first.id);
  }
  return plan;
};

/**
 * The wall's rows: directions first, then flows by key, then row groups by key. A flow with a step
 * that has directions is paused (OQ1): no row, each such step named in `paused`, until the user
 * keeps one; a row group likewise (R8). Every other group shows at the chosen size while it is
 * still shared, else the first shared size in design order.
 */
export const planWall = (screens: readonly Screen[], viewports: readonly Viewport[], chosen: ViewChoices): WallPlan => {
  const directions = planDirections(screens, viewports, chosen.direction);
  const flows: FlowPlan = { rows: new Map(), stepOf: new Map(), paused: new Map() };
  for (const group of flowGroups(screens)) {
    const first = group.steps[0];
    if (first === undefined) continue;
    const pausedSteps = group.steps.filter((step) => directions.rows.has(step.id));
    if (pausedSteps.length > 0) {
      for (const step of pausedSteps) flows.paused.set(step.id, { name: group.name });
      continue;
    }
    // Defensive: the parser keeps the mark only on 2..FLOW_STEPS_MAX steps with a shared viewport.
    if (group.steps.length < FLOW_STEPS_MIN) continue;
    const options = sharedViewports(group.steps, viewports);
    const viewport = pickViewport(options, chosen.flow(group.key));
    if (viewport === null) continue;
    flows.rows.set(first.id, { key: group.key, name: group.name, steps: group.steps, viewport, options });
    for (const step of group.steps) flows.stepOf.set(step.id, first.id);
  }
  const rowGroups = planRowGroups(screens, viewports, directions, chosen.row);
  return { directions, flows, rowGroups };
};

/** One wall row in list order: a plain screen, a direction row at its original, a flow at its first step, or a row group at its first member. */
export type WallRowPlan =
  | { kind: 'screen'; screen: Screen }
  | { kind: 'directions'; row: DirectionRowPlan }
  | { kind: 'flow'; row: FlowRowPlan }
  | { kind: 'row'; row: RowGroupPlan };

/** List order: a flow or a row group at its first screen, a direction row at its original; no row for a member or a later step. */
export const wallRowPlans = (screens: readonly Screen[], plan: WallPlan): WallRowPlan[] => {
  const rows: WallRowPlan[] = [];
  for (const screen of screens) {
    if (plan.directions.memberOf.has(screen.id)) continue;
    const flow = plan.flows.rows.get(screen.id);
    if (flow !== undefined) {
      rows.push({ kind: 'flow', row: flow });
      continue;
    }
    // A later step is drawn with the first; a paused flow's steps fall through to ordinary rows.
    if (plan.flows.stepOf.has(screen.id)) continue;
    const group = plan.rowGroups.rows.get(screen.id);
    if (group !== undefined) {
      rows.push({ kind: 'row', row: group });
      continue;
    }
    // Likewise a row group's later member; a paused group's members fall through (one may be a direction row).
    if (plan.rowGroups.memberOf.has(screen.id)) continue;
    const direction = plan.directions.rows.get(screen.id);
    rows.push(direction === undefined ? { kind: 'screen', screen } : { kind: 'directions', row: direction });
  }
  return rows;
};

/** A row's id → every screen that moves with it (the row's own id first). Unknown id → [id]. */
export const rowScreenIdsOf = (plan: WallPlan, rowId: string): string[] => {
  const flow = plan.flows.rows.get(rowId);
  if (flow !== undefined) return flow.steps.map((step) => step.id);
  const group = plan.rowGroups.rows.get(rowId);
  if (group !== undefined) return group.members.map((member) => member.id);
  const direction = plan.directions.rows.get(rowId);
  if (direction !== undefined) return [direction.root.id, ...direction.members.map((member) => member.id)];
  return [rowId];
};