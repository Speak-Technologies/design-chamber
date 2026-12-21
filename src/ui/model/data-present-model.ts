// Present on a data page as pure decisions (documentation/specs/phase-4-data.md "Views: dashboard and story",
// technical AD-D15): what the slides are, what the bar names, and how a row of the page becomes a slide of its own.
// A story presents its steps; a page with no story presents its layout rows, top to bottom. The keys are Phase 3's
// (`model/present-keys.ts`) and are not repeated here.

import { planDataView } from '../../shared/data/view-plan.ts';
import { storyStepsOf } from './data-story-model.ts';

/**
 * One slide of the sequence: a story step (`step` is 1-based, as the plan names it), or the parts of one layout row
 * (`spans` holds the span the agent gave each part in its layout, when it gave one).
 */
export type PresentSlide =
  | { kind: 'step'; step: number; id: string | null; hasValues: boolean; name: string }
  | { kind: 'row'; parts: string[]; spans: Record<string, number>; name: string };

/** The bar's words that are about steps, not screens. */
export const PRESENT_WORDS = {
  group: 'Steps',
  previous: 'Previous step',
  next: 'Next step',
  nothing: 'Nothing to present yet.',
  noStep: (n: number): string => `There is no step ${n}.`,
} as const;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The span of `part` in the agent's layout, 1 to 4, or null. */
const spanIn = (definition: unknown, part: string): number | null => {
  const rows = isObject(definition) && isObject(definition.layout) && Array.isArray(definition.layout.rows) ? definition.layout.rows : [];
  for (const row of rows.slice(0, 200)) {
    const entries = isObject(row) && Array.isArray(row.parts) ? row.parts : [];
    for (const entry of entries.slice(0, 200)) {
      if (isObject(entry) && entry.part === part && typeof entry.span === 'number' && entry.span >= 1 && entry.span <= 4) return Math.trunc(entry.span);
    }
  }
  return null;
};

/** `Step 3` for a step with no title of its own. */
const stepName = (index: number, title: string | null): string => (title !== null && title !== '' ? title : `Step ${index}`);

/**
 * The slides of a page. A story is its steps (as the plan counts them); a page with no story is its layout rows as the
 * dashboard shows them (hidden parts and filters left out), each named by its first titled part, else "Row 3".
 * Nothing to show gives no slides.
 */
export const presentSlidesOf = (definition: unknown): PresentSlide[] => {
  const steps = storyStepsOf(definition);
  if (steps.length > 0) {
    return steps.map((ref) => {
      const plan = planDataView({ slug: '', title: '', definition, results: null, width: 960, view: { kind: 'step', step: ref.index + 1 } });
      return { kind: 'step', step: ref.index + 1, id: ref.id, hasValues: ref.hasValues, name: stepName(ref.index + 1, plan.header.story?.title ?? null) };
    });
  }
  // Wide enough to keep the agent's rows as they are; the slide is planned again at the stage's own width.
  const plan = planDataView({ slug: '', title: '', definition, results: null, width: 1400, view: { kind: 'dashboard' } });
  if (plan.empty !== null) return [];
  const groups = new Map<number, string[]>();
  for (const row of plan.rows) groups.set(row.source, [...(groups.get(row.source) ?? []), ...row.parts]);
  const out: PresentSlide[] = [];
  for (const parts of groups.values()) {
    const spans: Record<string, number> = {};
    for (const id of parts) {
      const span = spanIn(definition, id);
      if (span !== null) spans[id] = span;
    }
    const titled = plan.parts.find((part) => parts.includes(part.id) && part.title !== '');
    out.push({ kind: 'row', parts, spans, name: titled?.title ?? `Row ${out.length + 1}` });
  }
  return out;
};

/**
 * The page's definition cut down to one row: only its parts, laid out as the agent had them in that row. Planned in the
 * dashboard view, the slide draws exactly that row. Anything that is not an object comes back as an empty page.
 */
export const rowDefinition = (definition: unknown, slide: Extract<PresentSlide, { kind: 'row' }>): Record<string, unknown> => {
  const base = isObject(definition) ? definition : {};
  const parts = Array.isArray(base.parts) ? base.parts.filter((part) => isObject(part) && typeof part.id === 'string' && slide.parts.includes(part.id)) : [];
  return {
    ...base,
    parts,
    layout: { rows: [{ parts: slide.parts.map((id) => (slide.spans[id] === undefined ? { part: id } : { part: id, span: slide.spans[id] })) }] },
  };
};

/** Where the stage starts: the step the story view was on, held inside the sequence; the first when it was on none. */
export const startSlide = (total: number, wanted: number | null): number => (total <= 0 || wanted === null || !Number.isFinite(wanted) ? 0 : Math.min(total - 1, Math.max(0, Math.trunc(wanted))));

/** Why Present can't start (the Present button says it when it is off), or null when it can. */
export const presentReason = (slides: number, loading: boolean): string | null => (loading ? 'Present is ready when the numbers have loaded.' : slides === 0 ? PRESENT_WORDS.nothing : null);

/**
 * Where the index goes when the page was read again mid-Present (the agent wrote more): the same place when it is still
 * there, else held inside the new sequence. `null` when there is nothing left to present.
 */
export const reconcileSlide = (index: number, total: number): number | null => (total <= 0 ? null : Math.min(total - 1, Math.max(0, index)));
