// Watch the agent build (documentation/specs/phase-5-watch.md, parts 2 to 4): one save of a data page as steps, one per
// part in layout order, by comparing the last good definition with the new one. Pure.

import { isObject, own } from '../board/parse.ts';
import { changedKeys } from '../board/rebase.ts';
import { planDataView, type PlannedPart } from '../data/view-plan.ts';
import { DATA_CHECK_FULL_WIDTH } from '../limits.ts';
import { numberSteps, shareSteps, watchName } from './pace.ts';
import { SAVE_STEPS_MAX, type WatchStep, type WatchWord } from './types.ts';

const wordOf = ({ kind, textStyle }: PlannedPart): WatchWord => {
  if (kind === 'number' || kind === 'table') return kind;
  if (kind === 'text') return textStyle === 'heading' ? 'heading' : 'text';
  return kind === 'unknown' ? 'part' : 'chart';
};

/** The dashboard's parts in the order they are laid out: the plan the page is drawn from decides, so a hold always has a card. */
const partsOf = (definition: unknown): PlannedPart[] => planDataView({ slug: '', title: '', definition, results: null, width: DATA_CHECK_FULL_WIDTH }).parts;

const written = (definition: unknown): Map<string, Record<string, unknown>> => {
  const parts = isObject(definition) ? own(definition, 'parts') : null;
  const byId = new Map<string, Record<string, unknown>>();
  for (const part of Array.isArray(parts) ? parts : []) if (isObject(part) && typeof part.id === 'string' && !byId.has(part.id)) byId.set(part.id, part);
  return byId;
};

/** The steps from the definition on show to the new one, both as read (`data.json`, untrusted); null for none yet. */
export const dataSteps = (before: unknown, after: unknown): WatchStep[] => {
  const shown = new Set(partsOf(before).map((part) => part.id));
  const old = written(before);
  const now = written(after);
  const steps = partsOf(after).flatMap((part): Omit<WatchStep, 'id'>[] => {
    const words = { key: wordOf(part), name: watchName(part.title), count: 1 };
    if (!shown.has(part.id)) return [{ kind: 'add', hold: [part.id], at: [part.id], words }];
    return changedKeys(old.get(part.id) ?? {}, now.get(part.id) ?? {}).length > 0 ? [{ kind: 'change', hold: [], at: [part.id], words }] : [];
  });
  return numberSteps(shareSteps(numberSteps(steps), SAVE_STEPS_MAX, [(step) => step.kind]));
};
