// A story step's own filters (documentation/features/data-story-and-read-aloud.md): which of them apply, and how a view
// drawn under them says so. The page, the exports and `dc check` all ask here, so a step is filtered the same way in each.

import type { DataJson, FilterValue } from './types.ts';
import { planDataView, type PlanDataViewInput, type ViewPlan } from './view-plan.ts';

/** What a chip says for a value the data doesn't have. */
export const FILTER_GONE_TEXT = 'No longer available';

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A step's own filters that the page declares and can apply to the rows it has: a filter that asks the source is left out. */
export const stepOwnFilters = (definition: unknown, written: Readonly<Record<string, FilterValue>>): Record<string, FilterValue> => {
  const declared = isObject(definition) && Array.isArray(definition.filters) ? definition.filters : [];
  return Object.fromEntries(Object.entries(written).filter(([id]) => declared.some((filter) => isObject(filter) && filter.id === id && filter.asksSource === undefined)));
};

/**
 * The plan of a view worked out under `used`: its header's chips say those values in place of the defaults, and a value
 * the query refused says it isn't there, never that it is on.
 */
export const planSaying = (input: PlanDataViewInput & { definition: DataJson }, used: Readonly<Record<string, FilterValue>>, rejected: readonly { filter: string }[]): ViewPlan => {
  const { definition } = input;
  const said: DataJson = definition.filters === undefined ? definition : { ...definition, filters: definition.filters.map((filter) => (Object.hasOwn(used, filter.id) ? { ...filter, default: used[filter.id] } : filter)) };
  const plan = planDataView({ ...input, definition: said });
  if (rejected.length === 0) return plan;
  const refused = new Set(rejected.map((one) => one.filter));
  return { ...plan, header: { ...plan.header, filters: plan.header.filters.map((chip) => (refused.has(chip.id) ? { ...chip, value: FILTER_GONE_TEXT } : chip)) } };
};
