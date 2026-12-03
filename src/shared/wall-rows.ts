// The wall's row plan (documentation/specs/flow-rows-technical.md §3.1): which screens form a
// direction row or a flow row, and which viewport each row shows. Pure and shared: the UI
// (`src/ui/model/directions-model.ts` re-exports the direction half) and the check's wall picture
// plan the same rows, while the world geometry stays per surface (`layoutWall`, `src/guest/camera.ts`).
// `Screen.flow` is set only on steps of a valid flow by the parser (`design-json.ts` §2), so every
// consumer here just groups by key; the defensive skips below are unreachable after a parse.

import { directionGroups, flowGroups, sharedViewports } from './design-json.ts';
import { FLOW_STEPS_MIN } from './limits.ts';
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

export type WallPlan = { directions: DirectionPlan; flows: FlowPlan };

/** The saved Show at choices: a direction row by its original's id, a flow row by its key. */
export type ViewChoices = {
  direction: (of: string) => string | undefined;
  flow: (key: string) => string | undefined;
};

/** No saved choice: every row shows its default size (the check, tests). */
export const NO_CHOICES: ViewChoices = { direction: () => undefined, flow: () => undefined };

/**
 * The wall's rows: directions first, then flows by key. A flow with a step that has directions is
 * paused (OQ1): no row, each such step named in `paused`, until the user keeps one. Every other
 * group shows at the chosen size while it is still shared, else the first shared size in design order.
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
  return { directions, flows };
};

/** One wall row in list order: a plain screen, a direction row at its original, or a flow at its first step. */
export type WallRowPlan =
  | { kind: 'screen'; screen: Screen }
  | { kind: 'directions'; row: DirectionRowPlan }
  | { kind: 'flow'; row: FlowRowPlan };

/** List order: a flow at its first step, a direction row at its original; no row for a member or a later step. */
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
    const direction = plan.directions.rows.get(screen.id);
    rows.push(direction === undefined ? { kind: 'screen', screen } : { kind: 'directions', row: direction });
  }
  return rows;
};

/** A row's id → every screen that moves with it (the row's own id first). Unknown id → [id]. */
export const rowScreenIdsOf = (plan: WallPlan, rowId: string): string[] => {
  const flow = plan.flows.rows.get(rowId);
  if (flow !== undefined) return flow.steps.map((step) => step.id);
  const direction = plan.directions.rows.get(rowId);
  if (direction !== undefined) return [direction.root.id, ...direction.members.map((member) => member.id)];
  return [rowId];
};