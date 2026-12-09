// View-model of flow rows (documentation/specs/flow-rows-technical.md §3.3): how a flow's header and its numbered
// step labels read, the muted line a paused flow leaves on its step's direction row, where the step chevrons go and
// when they hide, and why Duplicate is off on a full flow. No DOM, so the rules are tested without one. The service
// decides the cap again at every write (`src/service/edits/ops-screens.ts`); the menu's reason only saves a try.

import { flowGroups } from '../../shared/design-json.ts';
import { FLOW_STEPS_MAX } from '../../shared/limits.ts';
import { FLOW_CAP_MESSAGE } from '../../shared/screen-ops.ts';
import type { Comment, Screen } from '../../shared/types.ts';
import type { WallPlan } from '../../shared/wall-rows.ts';

export { FLOW_CAP_MESSAGE };

/** "Checkout · 4 steps". */
export const flowRowTitle = (name: string, count: number): string => `${name} · ${count} ${count === 1 ? 'step' : 'steps'}`;

export type StepLabel = { name: string; detail: string; full: string };

/** A step's label: its number, its title, and the words a tooltip and a screen reader get. `index` is 0-based. */
export const stepLabel = (index: number, count: number, screen: Pick<Screen, 'title'>): StepLabel => {
  const number = String(index + 1);
  return { name: number, detail: screen.title, full: `Step ${number} of ${count}, ${screen.title}` };
};

/** The muted line under a paused step's direction header. */
export const pausedLine = (name: string): string => `Part of ${name}, shown as rows until you keep a direction.`;

/** What the flow row's header ⋯ and a step's ⋯ are called for a screen reader. */
export const flowMenuLabel = (name: string): string => `Actions for the ${name} flow`;
export const stepMenuLabel = (label: StepLabel): string => `Actions for ${label.full}`;

/** Screen px of the gap between two steps below which the chevron in it hides (the numbers still carry the order). */
export const CHEVRON_GAP_MIN = 16;

export type ChevronCell = { left: number; right: number; top: number; height: number };
export type ChevronSpot = { x: number; y: number; shown: boolean };

/**
 * One spot per gap between consecutive steps (screen px): centred in the gap, on the first frame's middle, `shown` when the gap
 * on screen is at least `min` px. The cells are the steps' frames in step order.
 */
export const chevronSpots = (cells: readonly ChevronCell[], min: number = CHEVRON_GAP_MIN): ChevronSpot[] => {
  const spots: ChevronSpot[] = [];
  for (let index = 0; index + 1 < cells.length; index += 1) {
    const from = cells[index];
    const to = cells[index + 1];
    if (from === undefined || to === undefined) continue;
    const gap = to.left - from.right;
    spots.push({ x: (from.right + to.left) / 2, y: from.top + from.height / 2, shown: gap >= min });
  }
  return spots;
};

/** The Show at change that brings a comment's board onto the wall: a direction row by its original, a flow or a row group by its key. */
export type ShowAtSwitch = { kind: 'directions'; of: string; viewport: string } | { kind: 'flow'; key: string; viewport: string } | { kind: 'row'; key: string; viewport: string };

/**
 * A comment made on a screen of a direction row (its original or a direction), a flow row or a row group, at a size that row
 * could show but does not: the switch that shows it. Null for a plain row, a size the row does not offer, or the size already shown.
 */
export const showAtForComment = (plan: WallPlan, comment: Pick<Comment, 'screen' | 'viewport'>): ShowAtSwitch | null => {
  const { screen, viewport } = comment;
  if (screen === null) return null;
  const offers = (row: { viewport: { id: string }; options: readonly { id: string }[] }): boolean => row.viewport.id !== viewport && row.options.some((option) => option.id === viewport);
  const direction = plan.directions.rows.get(plan.directions.memberOf.get(screen) ?? screen);
  if (direction !== undefined) return offers(direction) ? { kind: 'directions', of: direction.root.id, viewport } : null;
  const flow = plan.flows.rows.get(plan.flows.stepOf.get(screen) ?? '');
  if (flow !== undefined) return offers(flow) ? { kind: 'flow', key: flow.key, viewport } : null;
  const group = plan.rowGroups.rows.get(plan.rowGroups.memberOf.get(screen) ?? '');
  if (group !== undefined) return offers(group) ? { kind: 'row', key: group.key, viewport } : null;
  return null;
};

/**
 * Why Duplicate is off for this screen because its flow is full, or null. Counted from the marks, as the service does, so a
 * paused flow's steps (ordinary rows for now) say it too: their copy would join the flow.
 */
export const flowCapReason = (screens: readonly Screen[], screenId: string): string | null => {
  const mark = screens.find((screen) => screen.id === screenId)?.flow;
  if (mark === undefined) return null;
  const group = flowGroups(screens).find((entry) => entry.key === mark.key);
  return group !== undefined && group.steps.length >= FLOW_STEPS_MAX ? FLOW_CAP_MESSAGE : null;
};
