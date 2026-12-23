// Watch the agent build (documentation/specs/phase-5-watch.md, parts 2 and 3): one save of a canvas as steps. The first
// size of every new screen in list order, then the other sizes. Pure.
//
// A screen is new when its file is: the agent lists every screen first and writes them one by one, and a listed screen
// with no file has nothing to show yet. The caller leaves out screens of a wall that is not open.

import type { DesignDetailResponse } from '../api.ts';
import type { Screen, Viewport } from '../types.ts';
import { boardKeyOf } from '../wall-place.ts';
import { numberSteps, shareSteps, watchName } from './pace.ts';
import { SAVE_STEPS_MAX, type WatchStep } from './types.ts';

/** What is needed of a design's detail; the wall passes the one it had and the one it has. */
export type CanvasView = Pick<DesignDetailResponse, 'design' | 'files'>;

/** The drawings over a canvas (`DRAWINGS_FILE` of the free canvas). */
const DRAWINGS = 'drawings.json';

type Size = { key: string; viewport: Viewport };

/** The sizes a screen is shown at, in the design's order; none while its file is not there. */
const sizesOf = (view: CanvasView, screen: Screen): Size[] =>
  view.files.screens[screen.id]?.exists === true
    ? view.design.viewports.filter((viewport) => screen.viewports === undefined || screen.viewports.includes(viewport.id)).map((viewport) => ({ key: boardKeyOf(screen.id, viewport.id), viewport }))
    : [];

const noteIds = (view: CanvasView): string[] => (view.design.notes ?? []).map((note) => note.id);

/**
 * The steps from `before` to `after`, both as the service gave them; `files` are the paths the agent's save touched.
 * `onShow`: whether the wall has that board. A flow or row shows one size of a screen, and a size that is not on show
 * has no step.
 */
export const canvasSteps = (before: CanvasView, after: CanvasView, files: readonly string[], onShow: (key: string) => boolean = () => true): WatchStep[] => {
  if (after.design.kind !== 'canvas') return [];
  const shown = new Map(before.design.screens.map((screen) => [screen.id, new Set(sizesOf(before, screen).map((size) => size.key))]));
  const saved = new Set(files);
  const first: Omit<WatchStep, 'id'>[] = [];
  const others: Omit<WatchStep, 'id'>[] = [];
  for (const screen of after.design.screens) {
    const sizes = sizesOf(after, screen).filter((size) => onShow(size.key));
    const [main] = sizes;
    if (main === undefined) continue;
    const had = shown.get(screen.id) ?? new Set<string>();
    const isNew = had.size === 0;
    if (isNew) first.push({ kind: 'add', hold: [main.key], at: [main.key], words: { key: 'screen', name: watchName(screen.title), count: 1 } });
    else if (saved.has(screen.file)) first.push({ kind: 'change', hold: [], at: [main.key], words: { key: 'screen', name: watchName(screen.title), count: 1 } });
    for (const size of sizes) {
      if (had.has(size.key) || (isNew && size === main)) continue;
      others.push({ kind: 'add', hold: [size.key], at: [size.key], words: { key: 'screen-size', name: watchName(`${screen.title}, ${size.viewport.label}`), count: 1 } });
    }
  }
  const known = new Set(noteIds(before));
  const drew = saved.has(DRAWINGS) || noteIds(after).some((id) => !known.has(id));
  const notes: Omit<WatchStep, 'id'>[] = drew ? [{ kind: 'note', hold: [], at: [], words: { key: 'drawings', name: null, count: 1 } }] : [];
  const steps = numberSteps([...first, ...others]);
  // First sizes and the others never share a step.
  const isFirst = new Set(steps.slice(0, first.length).map((step) => step.id));
  const part = (step: WatchStep): string => String(isFirst.has(step.id));
  return numberSteps([...shareSteps(steps, SAVE_STEPS_MAX - notes.length, [(step) => `${part(step)}:${step.kind}`, part]), ...notes]);
};
