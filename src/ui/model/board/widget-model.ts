// The editor's side of the built-in widgets (WP-W8), pure: a new widget's operations, which control a point is on,
// the edits its controls make (ordinary user operations on the item), and the timer's countdown, which is this
// computer's view state (host storage) and never goes into the board file.

import type { BoardItem, BoardOp, BoardPage, BoardWidgetKind } from '../../../shared/board/schema.ts';
import {
  checklistHeight,
  TIMER_SECONDS_MAX,
  timerSecondsOf,
  WIDGET_SIZES,
  WIDGET_TASK_TEXT_MAX,
  WIDGET_TASKS_MAX,
  widgetControls,
  widgetKind,
  type TimerShown,
  type WidgetControl,
  type WidgetTask,
} from '../../../shared/board/widgets.ts';
import type { JsonObject } from '../../../shared/types.ts';
import { dropContainer } from './commit-ops.ts';
import { boxHasPoint, centerOf, rotatePoint, roundUnit, toFrameSpace, type Box, type Frame, type Point } from './geometry.ts';
import { newId, toolTable, type ToolItem } from './tools/create.ts';

export const WIDGET_WORDS: Readonly<Record<BoardWidgetKind, string>> = Object.freeze({ counter: 'Counter', checklist: 'Checklist', timer: 'Timer' });

// ---- a new widget ----

const STEP = 32;

/** A widget in the middle of the view, stepped down and right off another at the same spot, into the section there. */
export const newWidgetOps = (page: BoardPage, kind: BoardWidgetKind, at: Point, items: readonly ToolItem[], taken: (id: string) => boolean): { id: string; ops: BoardOp[] } => {
  const size = kind === 'checklist' ? { w: WIDGET_SIZES.checklist.w, h: checklistHeight(0) } : WIDGET_SIZES[kind];
  // By centre: the three kinds are different sizes, so one put at the same spot would not share a corner.
  const free = (x: number, y: number): boolean => !items.some((item) => item.type === 'widget' && Math.abs(item.frame.x + item.frame.w / 2 - x - size.w / 2) < STEP / 2 && Math.abs(item.frame.y + item.frame.h / 2 - y - size.h / 2) < STEP / 2);
  let x = roundUnit(at.x - size.w / 2);
  let y = roundUnit(at.y - size.h / 2);
  for (let n = 0; n < 40 && !free(x, y); n += 1) {
    x = roundUnit(x + STEP);
    y = roundUnit(y + STEP);
  }
  const id = newId(kind, taken);
  // A checklist has no stored height, so it is as tall as its rows.
  const item: JsonObject = { id, type: 'widget', widget: kind, x, y, w: size.w, ...(kind === 'checklist' ? {} : { h: size.h }), by: 'user' };
  const container = dropContainer(toolTable(items), { x, y, w: size.w, h: size.h, rotation: 0 }, new Set());
  if (container !== null) item.in = container;
  return { id, ops: [{ op: 'add', page: page.id, item }] };
};

// ---- presses ----

/** The control under a board point, on a widget drawn in `frame` (turned about its centre like any item). */
export const controlAt = (item: BoardItem, frame: Frame, point: Point): WidgetControl | null => {
  const local = toFrameSpace(frame, point);
  return widgetControls(item, frame).find((control) => boxHasPoint(control.box, local)) ?? null;
};

// ---- Present ----

/** A control of a widget on the section being presented: its middle and size in board units, and the item's turn. */
export type StageControl = { id: string; control: WidgetControl['id']; center: Point; w: number; h: number; rotation: number };

/** What is covered while presenting takes no press: `box` is the section on show, null for the whole board page. */
export const onStage = (box: Box | null, point: Point): boolean => box === null || boxHasPoint(box, point);

/** The controls on show, in reading order (widgets by top then left, each one's controls as drawn). */
export const stageControls = (items: readonly BoardItem[], frameOf: (id: string) => Frame | undefined, box: Box | null): StageControl[] =>
  items
    .flatMap((item) => {
      const frame = widgetKind(item) === null ? undefined : frameOf(item.id);
      return frame === undefined ? [] : [{ item, frame }];
    })
    .sort((a, b) => a.frame.y - b.frame.y || a.frame.x - b.frame.x)
    .flatMap(({ item, frame }) =>
      widgetControls(item, frame).map((control) => ({
        id: item.id,
        control: control.id,
        center: rotatePoint(centerOf(control.box), centerOf(frame), frame.rotation),
        w: control.box.w,
        h: control.box.h,
        rotation: frame.rotation,
      })),
    )
    .filter((control) => onStage(box, control.center));

// ---- edits ----

/** A checklist's tasks as the file holds them, keeping any keys an agent added to a task. */
const storedTasks = (item: BoardItem): JsonObject[] => {
  const tasks = (item as { tasks?: unknown }).tasks;
  // Safe: the parser accepted the file, so each task is a JSON object.
  return Array.isArray(tasks) ? (tasks.slice(0, WIDGET_TASKS_MAX) as JsonObject[]) : [];
};

export const toggleTaskOps = (item: BoardItem, index: number): BoardOp[] => {
  const tasks = storedTasks(item);
  if (tasks[index] === undefined) return [];
  return [{ op: 'set', id: item.id, props: { tasks: tasks.map((task, n) => (n === index ? { ...task, done: task.done !== true } : task)) } }];
};

/** What the list editor holds: `from` is the row's index in the stored list, so an agent's extra keys stay with it. */
export type TaskDraft = WidgetTask & { from: number | null };

export const draftTasks = (item: BoardItem): TaskDraft[] =>
  storedTasks(item).map((task, n) => ({ text: typeof task.text === 'string' ? task.text : '', done: task.done === true, from: n }));

const oneLine = (text: string, max: number): string => text.replace(/\s+/g, ' ').trim().slice(0, max);

/** The editor's title and rows as one change; rows left empty are dropped. Empty when nothing changed. */
export const listOps = (item: BoardItem, title: string, drafts: readonly TaskDraft[], titleMax: number): BoardOp[] => {
  const before = storedTasks(item);
  const tasks = drafts
    .map((draft) => ({ ...(draft.from === null ? {} : before[draft.from]), text: oneLine(draft.text, WIDGET_TASK_TEXT_MAX), done: draft.done }))
    .filter((task) => task.text !== '')
    .slice(0, WIDGET_TASKS_MAX);
  const nextTitle = oneLine(title, titleMax);
  const stored = (item as { title?: unknown }).title;
  const was = typeof stored === 'string' ? oneLine(stored, titleMax) : '';
  const same = before.length === tasks.length && tasks.every((task, n) => task.text === before[n]?.text && task.done === (before[n]?.done === true));
  const props: Record<string, JsonObject[] | string | null> = {};
  if (!same) props.tasks = tasks;
  if (nextTitle !== was) props.title = nextTitle === '' ? null : nextTitle;
  return Object.keys(props).length === 0 ? [] : [{ op: 'set', id: item.id, props }];
};

export const scopeOps = (item: BoardItem, patch: { section?: string | null; countColor?: string | null }): BoardOp[] => [{ op: 'set', id: item.id, props: patch }];

export const lengthOps = (item: BoardItem, seconds: number): BoardOp[] => (seconds === timerSecondsOf(item) ? [] : [{ op: 'set', id: item.id, props: { seconds } }]);

/** "5" is five minutes, "1:30" a minute and a half; null for anything else or past 99:59. */
export const parseLength = (text: string): number | null => {
  const match = /^\s*(\d{1,2})(?::([0-5]\d))?\s*$/.exec(text);
  if (match === null) return null;
  const seconds = Number(match[1]) * 60 + Number(match[2] ?? 0);
  return seconds >= 1 && seconds <= TIMER_SECONDS_MAX ? seconds : null;
};

// ---- the countdown ----

/** `seconds`: the length it was started with (a changed length starts over). Running has `endsAt`, paused `leftMs`. */
export type TimerEntry = { seconds: number; endsAt?: number; leftMs?: number };
export type Timers = Record<string, TimerEntry>;

export const TIMERS_KEPT = 50;

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** What host storage gave back, checked. */
export const readTimers = (stored: unknown): Timers => {
  const out: Timers = {};
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return out;
  for (const [id, value] of Object.entries(stored).slice(-TIMERS_KEPT)) {
    const entry = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
    if (!finite(entry.seconds)) continue;
    if (finite(entry.endsAt)) out[id] = { seconds: entry.seconds, endsAt: entry.endsAt };
    else if (finite(entry.leftMs)) out[id] = { seconds: entry.seconds, leftMs: entry.leftMs };
  }
  return out;
};

export const timerShown = (entry: TimerEntry | undefined, seconds: number, now: number): TimerShown => {
  if (entry === undefined || entry.seconds !== seconds) return { phase: 'idle', seconds };
  if (entry.leftMs !== undefined) return { phase: 'paused', seconds: Math.ceil(Math.min(entry.leftMs, seconds * 1000) / 1000) };
  const left = Math.ceil(Math.min((entry.endsAt ?? 0) - now, seconds * 1000) / 1000);
  return left > 0 ? { phase: 'running', seconds: left } : { phase: 'done', seconds: 0 };
};

/** Start, pause or resume; a finished one starts over. */
export const runTimer = (entry: TimerEntry | undefined, seconds: number, now: number): TimerEntry => {
  const shown = timerShown(entry, seconds, now);
  if (shown.phase === 'running') return { seconds, leftMs: Math.max(0, (entry?.endsAt ?? now) - now) };
  if (shown.phase === 'paused') return { seconds, endsAt: now + (entry?.leftMs ?? seconds * 1000) };
  return { seconds, endsAt: now + seconds * 1000 };
};
