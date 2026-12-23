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
 * Whether a refused value gave way to the filter's default. The query uses a default only when the data takes it, so one
 * that is the refused value again, or isn't in a select's or multi's list, is never named. `listed` is null for the other
 * kinds.
 */
export const fallsBack = (fallback: FilterValue | undefined, refused: FilterValue | undefined, listed: readonly string[] | null): boolean => {
  const parts: string[] = typeof fallback === 'string' ? [fallback] : Array.isArray(fallback) ? fallback : Object.values(fallback ?? {});
  if (!parts.some((part) => part !== '') || JSON.stringify(fallback) === JSON.stringify(refused)) return false;
  return listed === null || parts.every((part) => listed.includes(part));
};

/**
 * The plan of a view worked out with `asked` sent as its filters: its header's chips say those values in place of the
 * defaults. A value the query refused says it isn't there, never that it is on, and names the default when the rows
 * fell back to it. `known` is the query's own lists of values.
 */
export const planSaying = (input: PlanDataViewInput & { definition: DataJson }, asked: Readonly<Record<string, FilterValue>>, rejected: readonly { filter: string }[], known: Readonly<Record<string, { values: readonly string[] } | undefined>> = {}): ViewPlan => {
  const { definition } = input;
  const refused = new Set(rejected.map((one) => one.filter));
  const said: DataJson = definition.filters === undefined ? definition : { ...definition, filters: definition.filters.map((filter) => (Object.hasOwn(asked, filter.id) && !refused.has(filter.id) ? { ...filter, default: asked[filter.id] } : filter)) };
  const plan = planDataView({ ...input, definition: said });
  if (refused.size === 0) return plan;
  const words = (id: string, fallback: string): string => {
    const filter = definition.filters?.find((one) => one.id === id);
    if (filter === undefined) return FILTER_GONE_TEXT;
    const listed = filter.kind === 'select' || filter.kind === 'multi' ? (known[id]?.values ?? []) : null;
    // With nothing asked of it, what was refused is the default itself: nothing to fall back to.
    return Object.hasOwn(asked, id) && fallsBack(filter.default, asked[id], listed) ? `${FILTER_GONE_TEXT}, showing ${fallback}` : FILTER_GONE_TEXT;
  };
  return { ...plan, header: { ...plan.header, filters: plan.header.filters.map((chip) => (refused.has(chip.id) ? { ...chip, value: words(chip.id, chip.value) } : chip)) } };
};
