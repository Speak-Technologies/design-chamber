// The Story view and Present on a story as pure decisions (documentation/specs/phase-4-data.md "Views: dashboard and
// story", technical AD-D15): which steps a page has, which key moves a step, which step is current from where the page
// is scrolled, how the counter reads, and what is kept of the view the user chose. The window (`src/ui/data/story-view.ts`)
// and Present (`data-present.ts`) ask here and act.
//
// The steps are read from `data.json` as the plan reads them (`planDataView`: the first `DATA_STORY_STEPS_MAX` entries that
// are objects), so "step 3" here is "step 3" there. A step's own filters apply on that step only, on top of the ones the
// user set; a filter that asks the source is left out, since a step can't reload the rows.

import type { FilterValue } from '../../shared/data/types.ts';
import { DATA_ID_PATTERN, DATA_STORY_STEPS_MAX } from '../../shared/limits.ts';
import { readStoredFilters, type FilterDef } from './data-filters-model.ts';

/** The most a story's reading column is drawn wide, in CSS px: a short text and one or two parts read best narrow. */
export const STORY_WIDTH_MAX = 960;

/** What the Story view says when the agent wrote no story. */
export const NO_STORY = 'No story yet. Ask the agent to write one.';
export const NO_STORY_ASK = 'Ask the agent to write a short story for this data page: a few steps, each with a line of text and one or two parts.';

export type StoryStepRef = {
  /** 0-based position in the story. */
  index: number;
  /** The step's id when it is a valid one (the query and read aloud name a step by it), else null. */
  id: string | null;
  /** The text holds a `{{formula}}` placeholder, so its words need the engine to be said with numbers in them. */
  hasValues: boolean;
  /** The step's own filter values, as written (`stepOwnFilters` keeps the ones the page declares). */
  filters: Record<string, FilterValue>;
};

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The steps of a page's story, as the plan counts them. Untrusted input: any shape is safe, anything wrong is an empty story. */
export const storyStepsOf = (definition: unknown): StoryStepRef[] => {
  const list = isObject(definition) && Array.isArray(definition.story) ? definition.story : [];
  const out: StoryStepRef[] = [];
  for (const raw of list.slice(0, DATA_STORY_STEPS_MAX)) {
    if (!isObject(raw)) continue;
    const text = typeof raw.text === 'string' ? raw.text : '';
    out.push({ index: out.length, id: typeof raw.id === 'string' && DATA_ID_PATTERN.test(raw.id) ? raw.id : null, hasValues: text.includes('{{'), filters: readStoredFilters(raw) });
  }
  return out;
};

/** A step's own filters that the page declares and can apply to the rows it has. */
export const stepOwnFilters = (defs: readonly FilterDef[], written: Readonly<Record<string, FilterValue>>): Record<string, FilterValue> =>
  Object.fromEntries(Object.entries(written).filter(([id]) => defs.some((def) => def.id === id && def.asks === null)));

/** "3 of 6". */
export const stepCounter = (index: number, total: number): string => `${Math.min(Math.max(0, index), Math.max(0, total - 1)) + 1} of ${total}`;

/** The step a move lands on, held at both ends: nothing moves past the first or the last. */
export const clampStep = (index: number, total: number): number => (total <= 0 ? 0 : Math.min(total - 1, Math.max(0, Math.trunc(Number.isFinite(index) ? index : 0))));

export type StoryKeyAction = 'next' | 'previous' | 'first' | 'last';

/**
 * Arrow keys and Page Down move step by step (the spec's keys); Home and End go to the ends. A key held with Ctrl, Cmd or
 * Alt is the browser's. Space and Enter are left to the focused control.
 */
export const storyKeyAction = (input: { key: string; ctrl: boolean; meta: boolean; alt: boolean }): StoryKeyAction | null => {
  if (input.ctrl || input.meta || input.alt) return null;
  switch (input.key) {
    case 'ArrowDown':
    case 'ArrowRight':
    case 'PageDown':
      return 'next';
    case 'ArrowUp':
    case 'ArrowLeft':
    case 'PageUp':
      return 'previous';
    case 'Home':
      return 'first';
    case 'End':
      return 'last';
    default:
      return null;
  }
};

/** The index a key action lands on from `index`, held at the ends. */
export const stepAfter = (index: number, total: number, action: StoryKeyAction): number => {
  if (total <= 0) return 0;
  const at = clampStep(index, total);
  return action === 'next' ? clampStep(at + 1, total) : action === 'previous' ? clampStep(at - 1, total) : action === 'first' ? 0 : total - 1;
};

/**
 * The step on show when the page is scrolled to `scrollTop`: the last one whose top is at or above the middle of the
 * view, so the step that fills most of the view is the one named. `tops` are the steps' offsets, in order.
 */
export const currentStepAt = (tops: readonly number[], scrollTop: number, viewHeight: number): number => {
  if (tops.length === 0) return 0;
  const line = scrollTop + Math.max(0, viewHeight) / 2;
  let found = 0;
  for (let i = 0; i < tops.length; i += 1) {
    if ((tops[i] ?? 0) <= line) found = i;
    else break;
  }
  return found;
};

/** What the screen reader hears when the step changes: the counter and the step's own name. */
export const stepAnnouncement = (index: number, total: number, title: string | null): string => `Step ${stepCounter(index, total)}${title === null || title === '' ? '.' : `: ${title}.`}`;

/**
 * The words of a step as the engine said them (`readAloud[0]`, "Title. Text"), without the title the step draws on its own
 * line. The title is only dropped when it is the way the words begin.
 */
export const stepWords = (spoken: string, title: string | null): string => {
  const text = spoken.trim();
  if (title === null || title === '') return text;
  const lead = `${title}. `;
  return text.startsWith(lead) ? text.slice(lead.length).trim() : text === title ? '' : text;
};

/** A step's text when its numbers could not be worked out: each `{{placeholder}}` says so, the rest stays as written. */
export const stepWithoutValues = (raw: string): string => raw.replace(/\{\{[^{}]{0,80}\}\}/gu, 'n/a');

// ---------------------------------------------------------------- the view the user chose

export type DataViewName = 'dashboard' | 'story';

/** Where the choice is kept (host storage, per surface and page), so the rail and the page each remember their own. */
export const viewStateKey = (surface: 'page' | 'panel', slug: string): string => `data-view:${surface}:${slug}`;

/** The kept view, read from host storage (untrusted): Story only when it says so, else the dashboard. */
export const viewNameOf = (stored: unknown): DataViewName => (isObject(stored) && stored.view === 'story' ? 'story' : 'dashboard');

/** The value to keep: other keys already there stay (the filters share this key). */
export const viewStateWith = (stored: unknown, view: DataViewName): Record<string, unknown> => ({ ...(isObject(stored) ? stored : {}), view });

/** The two names of the header switch. */
export const VIEW_TABS: readonly { id: DataViewName; label: string }[] = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'story', label: 'Story' },
];
