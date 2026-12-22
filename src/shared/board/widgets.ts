// The built-in widgets (WP-W8, AD-23): Counter, Checklist and Timer. What their keys in the file mean, what a counter
// counts, how big each one is and where its controls sit. The scene draws from this and the editor's pointer handling
// hits from it, so what is drawn and what can be pressed are the same boxes. Everything read from an item is checked:
// the file is the agent's. Pure.

import { BOARD_SECTION_DEPTH_MAX } from '../limits.ts';
import { own } from './parse.ts';
import { BLOCK_COLOURS } from './scene/look.ts';
import { BOARD_WIDGETS, type BoardItem, type BoardWidgetKind } from './schema.ts';

export const WIDGET_TASKS_MAX = 50;
export const WIDGET_TASK_TEXT_MAX = 200;
export const TIMER_SECONDS_DEFAULT = 300;
/** 99:59. */
export const TIMER_SECONDS_MAX = 5999;

export const WIDGET_PAD = 16;
/** A checklist row and a timer button: a finger's height at 100%. */
export const WIDGET_ROW = 44;
/** Where a checklist's rows start, under its title. */
export const CHECKLIST_TOP = 52;
const CHECKLIST_BOTTOM = 8;

export const WIDGET_SIZES: Readonly<Record<BoardWidgetKind, { w: number; h: number }>> = Object.freeze({
  counter: { w: 240, h: 160 },
  checklist: { w: 280, h: 140 },
  timer: { w: 260, h: 176 },
});

type Box = { x: number; y: number; w: number; h: number };

/** Which widget an item is; null for a kind this version doesn't have (a placeholder, never changed). */
export const widgetKind = (item: BoardItem): BoardWidgetKind | null => {
  if (item.type !== 'widget') return null;
  const kind = own(item, 'widget');
  return (BOARD_WIDGETS as readonly unknown[]).includes(kind) ? (kind as BoardWidgetKind) : null;
};

export const widgetTitle = (item: BoardItem): string => {
  const title = own(item, 'title');
  return typeof title === 'string' ? title.replace(/\s+/g, ' ').trim() : '';
};

// ---- checklist ----

export type WidgetTask = { text: string; done: boolean };

export const tasksOf = (item: BoardItem): WidgetTask[] => {
  const tasks = own(item, 'tasks');
  if (!Array.isArray(tasks)) return [];
  return tasks.slice(0, WIDGET_TASKS_MAX).map((task: unknown) => {
    const record = typeof task === 'object' && task !== null ? (task as Record<string, unknown>) : {};
    const text = own(record, 'text');
    return { text: typeof text === 'string' ? text.slice(0, WIDGET_TASK_TEXT_MAX) : '', done: own(record, 'done') === true };
  });
};

export const checklistHeight = (tasks: number): number => CHECKLIST_TOP + Math.max(1, tasks) * WIDGET_ROW + CHECKLIST_BOTTOM;

// ---- timer ----

export const timerSecondsOf = (item: BoardItem): number => {
  const seconds = own(item, 'seconds');
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 1 ? Math.min(TIMER_SECONDS_MAX, Math.round(seconds)) : TIMER_SECONDS_DEFAULT;
};

export const formatClock = (seconds: number): string => {
  const whole = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`;
};

/** What a timer shows: from this computer's view state, never from the file. Absent: not started. */
export type TimerShown = { phase: 'idle' | 'running' | 'paused' | 'done'; seconds: number };

export const timerRunLabel = (phase: TimerShown['phase']): string => (phase === 'running' ? 'Pause' : phase === 'paused' ? 'Resume' : 'Start');

// ---- counter ----

/** The block colour a sticky note is drawn in (a missing or unknown name draws yellow; a custom one is itself). */
const stickyColour = (item: BoardItem): string => {
  const color = own(item, 'color');
  if (typeof color !== 'string') return 'yellow';
  return (BLOCK_COLOURS as readonly string[]).includes(color) || color.startsWith('#') ? color.toLowerCase() : 'yellow';
};

export type CounterScope = {
  /** The section counted in; null for the whole page. */
  section: string | null;
  /** The sticky note colour counted; null for any (stickers have no colour, so a colour leaves them out). */
  color: string | null;
};

export const counterScope = (item: BoardItem): CounterScope => {
  const section = own(item, 'section');
  const color = own(item, 'countColor');
  return { section: typeof section === 'string' && section !== '' ? section : null, color: typeof color === 'string' && color !== '' ? color.toLowerCase() : null };
};

/** Whether `item` sits in `section`, directly or through the sections and groups between. */
const inside = (byId: ReadonlyMap<string, BoardItem>, item: BoardItem, section: string): boolean => {
  let at: unknown = item.in;
  for (let depth = 0; depth <= BOARD_SECTION_DEPTH_MAX + 2 && typeof at === 'string'; depth += 1) {
    if (at === section) return true;
    at = byId.get(at)?.in;
  }
  return false;
};

export type CounterReading = { count: number; /** What is counted, in words. */ caption: string };

/** Sticky notes and stickers only, on this board page, narrowed by the section and the colour. */
export const counterReading = (items: readonly BoardItem[], counter: BoardItem): CounterReading => {
  const { section, color } = counterScope(counter);
  const byId = new Map(items.map((item) => [item.id, item]));
  const what = color === null ? 'Sticky notes and stickers' : color.startsWith('#') ? 'Sticky notes in one colour' : `${color.charAt(0).toUpperCase()}${color.slice(1)} sticky notes`;
  let where = '';
  if (section !== null) {
    const found = byId.get(section);
    if (found === undefined || found.type !== 'section') return { count: 0, caption: 'That section was removed' };
    const title = own(found, 'title');
    where = ` in ${typeof title === 'string' && title.trim() !== '' ? title.replace(/\s+/g, ' ').trim() : 'a section'}`;
  }
  let count = 0;
  for (const item of items) {
    if (item.type !== 'sticky' && item.type !== 'sticker') continue;
    if (color !== null && (item.type !== 'sticky' || stickyColour(item) !== color)) continue;
    if (section !== null && !inside(byId, item, section)) continue;
    count += 1;
  }
  return { count, caption: `${what}${where}` };
};

// ---- controls ----

/** A pressable part of a widget. `task:<n>` ticks the n-th row; the timer has a run button and a reset button. */
export type WidgetControl = { id: 'run' | 'reset' | `task:${number}`; box: Box };

/** The controls of a widget drawn in `box`, in board units, before any turn of the item. */
export const widgetControls = (item: BoardItem, box: Box): WidgetControl[] => {
  const kind = widgetKind(item);
  if (kind === 'checklist') return tasksOf(item).map((_, n) => ({ id: `task:${n}` as const, box: { x: box.x, y: box.y + CHECKLIST_TOP + n * WIDGET_ROW, w: box.w, h: WIDGET_ROW } }));
  if (kind === 'timer') {
    const gap = 12;
    const w = Math.max(1, (box.w - gap * 3) / 2);
    const y = box.y + box.h - gap - WIDGET_ROW;
    return [
      { id: 'run', box: { x: box.x + gap, y, w, h: WIDGET_ROW } },
      { id: 'reset', box: { x: box.x + gap * 2 + w, y, w, h: WIDGET_ROW } },
    ];
  }
  return [];
};
