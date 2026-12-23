// Watch the agent build (documentation/specs/phase-5-watch.md, part 3): how long a step lasts, how steps share one when
// there are too many, and the name a step carries. Pure: no clock, no DOM.

import { stripDisplayControls } from '../display-text.ts';
import { SAVE_MS_MAX, STEP_MIN_MS, STEP_MS, type WatchStep } from './types.ts';

/** A name in the bar, at most. */
export const WATCH_NAME_MAX = 80;

/** The time of one step at 1x in a save of `count` steps. */
export const stepMs = (count: number): number => Math.min(STEP_MS, Math.max(STEP_MIN_MS, SAVE_MS_MAX / Math.max(1, count)));

/** The agent's title as a step carries it: one line, no display controls, cut to `WATCH_NAME_MAX`; null when nothing is left. */
export const watchName = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null;
  const line = stripDisplayControls(raw.replace(/\s+/g, ' ')).trim();
  // Cut between whole characters: half an emoji shows as a box.
  let name = '';
  for (const char of line.slice(0, WATCH_NAME_MAX + 1)) {
    if (name.length + char.length > WATCH_NAME_MAX) break;
    name += char;
  }
  return name === '' ? null : name;
};

/** One step for several, in their order. Its words are about what it adds, when it adds anything. */
export const mergeSteps = (steps: readonly [WatchStep, ...WatchStep[]]): WatchStep => {
  const [first] = steps;
  if (steps.length === 1) return first;
  const kind = (['add', 'change', 'remove'] as const).find((one) => steps.some((step) => step.kind === one)) ?? 'note';
  const told = steps.filter((step) => step.kind === kind);
  const key = told.every((step) => step.words.key === told[0]?.words.key) ? (told[0]?.words.key ?? 'item') : 'item';
  return {
    id: first.id,
    kind,
    hold: [...new Set(steps.flatMap((step) => step.hold))],
    at: [...new Set(steps.flatMap((step) => step.at))],
    words: { key, name: told.length === 1 ? (told[0]?.words.name ?? null) : null, count: told.reduce((sum, step) => sum + step.words.count, 0) },
  };
};

/** `list` in `parts` neighbouring pieces of nearly the same length (fewer when it is shorter). */
export const evenly = <T>(list: readonly T[], parts: number): [T, ...T[]][] => {
  const count = Math.min(list.length, Math.max(1, parts));
  return Array.from({ length: count }, (_, n) => list.slice(Math.floor((n * list.length) / count), Math.floor(((n + 1) * list.length) / count)) as [T, ...T[]]);
};

/**
 * At most `max` steps: neighbours of the same group share one, bigger groups more. `groups` goes from the finest
 * grouping to the coarsest; the first with no more than `max` groups in a row is used, and with none any neighbours share.
 */
export const shareSteps = (steps: readonly WatchStep[], max: number, groups: readonly ((step: WatchStep) => string)[]): WatchStep[] => {
  if (steps.length <= max) return [...steps];
  const runsOf = (group: (step: WatchStep) => string): WatchStep[][] => {
    const runs: WatchStep[][] = [];
    let last: string | null = null;
    for (const step of steps) {
      const key = group(step);
      if (key === last) runs.at(-1)?.push(step);
      else runs.push([step]);
      last = key;
    }
    return runs;
  };
  const runs = groups.map(runsOf).find((found) => found.length <= max) ?? [[...steps]];
  // One each, and the rest by size.
  const spare = (max - runs.length) / (steps.length - runs.length);
  return runs.flatMap((run) => evenly(run, 1 + Math.floor(spare * (run.length - 1))).map(mergeSteps));
};

/** The steps of one save with their ids, `s<save>-<n>`. The builders number theirs as save 1; the player gives the real one. */
export const numberSteps = (steps: readonly Omit<WatchStep, 'id'>[], save = 1): WatchStep[] => steps.map((step, index) => ({ ...step, id: `s${save}-${index + 1}` }));
