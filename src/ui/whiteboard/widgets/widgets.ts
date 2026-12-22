// The built-in widgets on a board (WP-W8, AD-23). The widgets are drawn by the shared scene; this is what they do:
// a tap or click on a drawn control ticks a task or runs a timer (a drag from the same spot still moves the widget,
// because the board keeps the press), Enter on a selected widget does its main thing, the selection's toolbar holds
// its settings, and the timer counts down in this computer's view state. Edits are ordinary user operations. Titles
// and task words are agent-written: they reach the DOM only as `value` and `textContent`.

import { BOARD_TITLE_MAX } from '../../../shared/limits.ts';
import { BLOCK_COLOURS } from '../../../shared/board/scene/look.ts';
import type { TypedWords } from '../../../guest/whiteboard/draft.ts';
import type { BoardFile, BoardId, BoardItem, BoardOp } from '../../../shared/board/schema.ts';
import {
  counterScope,
  formatClock,
  tasksOf,
  timerRunLabel,
  timerSecondsOf,
  WIDGET_TASK_TEXT_MAX,
  WIDGET_TASKS_MAX,
  widgetKind,
  widgetTitle,
  type TimerShown,
  type WidgetControl,
} from '../../../shared/board/widgets.ts';
import type { Rect } from '../../../shared/types.ts';
import { h } from '../../components/dom.ts';
import { btn, openMenu, openPopover, type MenuEntry, type PopoverHandle } from '../../components/kit.ts';
import { icon } from '../../components/icons.ts';
import type { Point } from '../../model/board/geometry.ts';
import { controlAt, draftTasks, lengthOps, listOps, onStage, parseLength, readTimers, runTimer, scopeOps, stageControls, timerShown, toggleTaskOps, type TaskDraft, type Timers } from '../../model/board/widget-model.ts';
import type { ExtraControl } from '../chrome/port.ts';
import type { PresentControls, PresentPorts } from '../present.ts';
import type { BoardView } from '../render/board-view-types.ts';

export type WidgetsDeps = {
  view: BoardView;
  slug: string;
  /** The board now, for `typed`. */
  board: () => BoardFile | null;
  /** An item on any page of the board. */
  find: (id: BoardId) => BoardItem | undefined;
  /** One undo step; false when the board refused it (it says why itself). */
  commit: (ops: BoardOp[], label: string) => boolean;
  readOnly: () => boolean;
  say: (text: string, tone: 'info' | 'warning', key?: string) => void;
  /** Said to screen readers only. */
  announce: (text: string) => void;
  popupHost: () => HTMLElement;
  storage: { get: (key: string) => Promise<unknown>; set: (key: string, value: Timers) => Promise<unknown> };
  /** The selection's toolbar and the mirror draw again (a timer started or stopped). */
  changed: () => void;
};

export type Widgets = {
  /** A timer's countdown for the scene; undefined until it is started here. */
  timer: (id: BoardId) => TimerShown | undefined;
  /** The settings of one selected widget, for the selection's toolbar. */
  controls: (items: readonly BoardItem[]) => ExtraControl[];
  /** A double-click or a tap on the selected widget. True when the item is a widget. */
  activate: (id: string, world: Point) => boolean;
  /** Open a checklist's editor (a new one starts there). */
  editList: (id: string) => void;
  /**
   * Present (WB AD-22): ticks and timers keep working on the section on show, and nothing else does. A finger or the
   * mouse presses the drawn control; the keyboard and screen readers get a button over each one.
   */
  present: (ports: PresentPorts) => PresentControls;
  /** An open box closes now, so a checklist's typed words go on the board. Before the board goes away. */
  settle: () => void;
  /** What closing a checklist being edited would save; null when that is nothing. */
  typed: () => TypedWords | null;
  dispose: () => void;
};

/** How far a pointer may wander and still be a press, px, and how long it may take, ms. */
const SLOP_MOUSE = 5;
const SLOP_TOUCH = 10;
const PRESS_MS = 600;
const TICK_MS = 250;
const PRESETS_MIN = [1, 2, 3, 5, 10, 15, 20, 25, 30, 45, 60];

type Stage = {
  ports: PresentPorts;
  box: Rect | null;
  buttons: Map<string, HTMLButtonElement>;
  docked: boolean;
  /** What the dock's cards were built from, and what brings each up to date. */
  dock: { shape: string; paint: (() => void)[] };
};

const capital = (word: string): string => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

export const createWidgets = (deps: WidgetsDeps): Widgets => {
  const { view } = deps;
  const element = view.element;
  const doc = element.ownerDocument;
  const win = doc.defaultView as Window;
  const key = `wb-timers:${deps.slug}`;

  let timers: Timers = {};
  let disposed = false;
  let ticking: number | null = null;
  /** The second each running timer last drew, so a tick redraws only when the digits change. */
  const drawn = new Map<string, string>();
  let popover: PopoverHandle | null = null;
  /** The open checklist's changes. */
  let listTyped: (() => TypedWords | null) | null = null;
  let closeMenu: (() => void) | null = null;
  /** Present, while it is on. `docked`: the controls are under the slide at full size, not over the drawn ones. */
  let stage: Stage | null = null;

  // Presenting, the editor's notices and its screen reader region are away: Present's bar says it instead.
  const note = (text: string, tone: 'info' | 'warning', key?: string): void => (stage === null ? deps.say(text, tone, key) : stage.ports.say(text));
  const tell = (text: string): void => (stage === null ? deps.announce(text) : stage.ports.announce(text));

  const anchor = h('span', { class: 'dc-wb-widget-anchor', tabindex: '-1', 'aria-label': 'Widget' });
  anchor.addEventListener('focus', () => element.focus({ preventScroll: true }));
  view.domLayer.append(anchor);
  /** A point on the widget for a box to hang from when there's no button (a double-click, Enter). */
  const anchorAt = (id: string): HTMLElement => {
    const frame = view.itemFrame(id);
    if (frame !== undefined) {
      const at = view.toScreen({ x: frame.x + frame.w / 2, y: frame.y + 40 });
      anchor.style.left = `${Math.round(at.x)}px`;
      anchor.style.top = `${Math.round(at.y)}px`;
    }
    return anchor;
  };

  const widget = (id: string): BoardItem | undefined => {
    const item = view.item(id);
    return item !== undefined && widgetKind(item) !== null ? item : undefined;
  };

  /** Why this widget can't be edited now, in words; null when it can. */
  const locked = (item: BoardItem): string | null => (deps.readOnly() ? 'This board can’t be changed right now.' : item.lock === true ? 'Unlock the widget to change it.' : null);

  const edit = (item: BoardItem, ops: BoardOp[], label: string): boolean => {
    const why = locked(item);
    if (why !== null) {
      note(why, 'info', 'widget-locked');
      return false;
    }
    return ops.length === 0 || deps.commit(ops, label);
  };

  // ---------------------------------------------------------------- the timer
  const timer = (id: BoardId): TimerShown | undefined => {
    const entry = timers[id];
    const item = entry === undefined ? undefined : widget(id);
    return item === undefined ? undefined : timerShown(entry, timerSecondsOf(item), Date.now());
  };

  const stop = (): void => {
    if (ticking !== null) win.clearInterval(ticking);
    ticking = null;
  };
  const tick = (): void => {
    let running = false;
    for (const [id, entry] of Object.entries(timers)) {
      if (entry.endsAt === undefined) continue;
      const shown = timerShown(entry, entry.seconds, Date.now());
      const text = `${shown.phase} ${shown.seconds}`;
      running ||= shown.phase === 'running';
      const before = drawn.get(id);
      if (before === text) continue;
      drawn.set(id, text);
      view.refresh?.([id]);
      sync();
      // Said once, and only for one that ran out while the board was open; not for a widget since removed or set to another length.
      const item = shown.phase === 'done' && before?.startsWith('running') === true ? deps.find(id) : undefined;
      if (item !== undefined && timerSecondsOf(item) === entry.seconds) {
        note('Time’s up.', 'info', 'widget-timer');
        deps.changed();
      }
    }
    if (!running) stop();
  };
  const watch = (): void => {
    tick();
    if (ticking === null && Object.values(timers).some((entry) => entry.endsAt !== undefined && entry.endsAt > Date.now())) ticking = win.setInterval(tick, TICK_MS);
  };
  const save = (): void => {
    // A countdown that can't be stored still runs while the board is open.
    deps.storage.set(key, timers).catch(() => undefined);
  };

  const run = (id: string): void => {
    const item = widget(id);
    if (item === undefined) return;
    timers = { ...timers, [id]: runTimer(timers[id], timerSecondsOf(item), Date.now()) };
    const shown = timer(id);
    drawn.set(id, `${shown?.phase ?? 'idle'} ${shown?.seconds ?? 0}`);
    save();
    view.refresh?.([id]);
    sync();
    tell(shown?.phase === 'paused' ? `Timer paused with ${formatClock(shown.seconds)} left` : `Timer running, ${formatClock(shown?.seconds ?? 0)} left`);
    watch();
    deps.changed();
  };

  const reset = (id: string): void => {
    const item = widget(id);
    if (item === undefined || timers[id] === undefined) return;
    const { [id]: _gone, ...rest } = timers;
    timers = rest;
    drawn.delete(id);
    save();
    view.refresh?.([id]);
    sync();
    tell(`Timer reset to ${formatClock(timerSecondsOf(item))}`);
    deps.changed();
  };

  deps.storage.get(key).then(
    (stored) => {
      if (disposed) return;
      // Anything started while this was read wins over what was stored.
      timers = { ...readTimers(stored), ...timers };
      for (const id of Object.keys(timers)) view.refresh?.([id]);
      watch();
      deps.changed();
    },
    () => undefined,
  );

  // ---------------------------------------------------------------- the checklist
  const tickTask = (id: string, index: number): void => {
    const item = widget(id);
    if (item === undefined) return;
    const task = tasksOf(item)[index];
    if (task === undefined || !edit(item, toggleTaskOps(item, index), task.done ? 'Untick item' : 'Tick item')) return;
    tell(`${task.text}, ${task.done ? 'not done' : 'done'}`);
  };

  const editList = (id: string, from?: HTMLElement): void => {
    const item = widget(id);
    if (item === undefined || widgetKind(item) !== 'checklist') return;
    const why = locked(item);
    if (why !== null) return deps.say(why, 'info', 'widget-locked');
    let rows: TaskDraft[] = draftTasks(item);
    const opened = JSON.stringify([widgetTitle(item), tasksOf(item)]);
    if (rows.length === 0) rows = [{ text: '', done: false, from: null }];
    let dirty = false;
    const on = deps.board();
    /** What was changed here, against the list as it was opened. */
    const typedOps = (): BoardOp[] => listOps(item, title.value, rows, BOARD_TITLE_MAX);

    const title = h('input', { class: 'oc-sdk oc-sdk-input dc-wb-widget-input', type: 'text', maxlength: String(BOARD_TITLE_MAX), 'aria-label': 'Checklist title', placeholder: 'Checklist' }) as HTMLInputElement;
    title.value = widgetTitle(item);
    title.addEventListener('input', () => (dirty = true));
    const list = h('ul', { class: 'dc-wb-widget-rows' });
    const full = h('p', { class: 'dc-wb-widget-note', hidden: true }, `A checklist holds up to ${WIDGET_TASKS_MAX} items.`);
    const add = btn({ label: 'Add item', variant: 'ghost', size: 'sm', icon: 'plus', onClick: () => insert(rows.length) });

    const focusRow = (n: number): void => list.querySelectorAll<HTMLInputElement>('input[type=text]')[n]?.focus();
    const paint = (): void => {
      list.replaceChildren(
        ...rows.map((row, n) => {
          const done = h('input', { type: 'checkbox', 'aria-label': `Done: item ${n + 1}` }) as HTMLInputElement;
          done.checked = row.done;
          done.addEventListener('change', () => {
            row.done = done.checked;
            dirty = true;
          });
          const words = h('input', { class: 'oc-sdk oc-sdk-input dc-wb-widget-input', type: 'text', maxlength: String(WIDGET_TASK_TEXT_MAX), 'aria-label': `Item ${n + 1}`, placeholder: 'What needs doing' }) as HTMLInputElement;
          words.value = row.text;
          words.addEventListener('input', () => {
            row.text = words.value;
            dirty = true;
          });
          words.addEventListener('keydown', (event) => {
            if (event.isComposing) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              insert(n + 1);
            } else if (event.key === 'Backspace' && words.value === '' && rows.length > 1) {
              event.preventDefault();
              remove(n, Math.max(0, n - 1));
            }
          });
          const drop = h('button', { type: 'button', class: 'oc-sdk dc-iconbtn', 'aria-label': `Remove item ${n + 1}`, title: 'Remove' }, icon('close', 14));
          drop.addEventListener('click', () => remove(n, Math.min(n, rows.length - 2)));
          return h('li', { class: 'dc-wb-widget-row' }, h('label', { class: 'dc-wb-widget-tick' }, done), words, drop);
        }),
      );
      full.hidden = rows.length < WIDGET_TASKS_MAX;
      add.set({ disabled: rows.length >= WIDGET_TASKS_MAX });
    };
    const insert = (at: number): void => {
      if (rows.length >= WIDGET_TASKS_MAX) return;
      rows.splice(at, 0, { text: '', done: false, from: null });
      paint();
      focusRow(at);
      popover?.reposition();
    };
    const remove = (n: number, next: number): void => {
      rows.splice(n, 1);
      dirty = true;
      if (rows.length === 0) rows.push({ text: '', done: false, from: null });
      paint();
      focusRow(Math.max(0, next));
      popover?.reposition();
    };

    const close = (): void => {
      popover = null;
      listTyped = null;
      // Nothing changed, or changed back: the list stays as it is now, whoever changed it since.
      if (!dirty || disposed || typedOps().length === 0) return;
      const now = widget(id);
      if (now === undefined) return deps.say('That checklist was removed, so your changes to it weren’t saved.', 'warning', 'widget-gone');
      const ops = listOps(now, title.value, rows, BOARD_TITLE_MAX);
      const moved = JSON.stringify([widgetTitle(now), tasksOf(now)]) !== opened;
      if (edit(now, ops, 'Edit checklist') && moved && ops.length > 0) deps.say('This checklist changed while you were editing it. Yours was saved; Undo brings the other back.', 'warning', 'widget-changed');
    };
    const box = openPopover(deps.popupHost(), from ?? anchorAt(id), { title: 'Edit checklist', onClose: close });
    popover = box;
    listTyped = () => {
      const ops = dirty ? typedOps() : [];
      return on === null || ops.length === 0 ? null : { ops, on };
    };
    paint();
    box.body.append(h('div', { class: 'dc-wb-widget-form' }, title, list, full, add.el));
    box.foot.append(btn({ label: 'Done', onClick: () => box.close() }).el);
    box.reposition();
    focusRow(rows.length === 1 && rows[0]?.text === '' ? 0 : rows.length - 1);
  };

  // ---------------------------------------------------------------- menus
  const menu = (from: HTMLElement, entries: MenuEntry[], pick: (id: string) => void): void => {
    closeMenu?.();
    closeMenu = openMenu(from, entries, pick);
  };
  const chosen = (on: boolean): { hint?: string } => (on ? { hint: '✓' } : {});
  const sectionName = (section: BoardItem): string => {
    const title = typeof section.title === 'string' ? section.title.replace(/\s+/g, ' ').trim() : '';
    return title === '' ? 'Untitled section' : title.slice(0, 60);
  };
  const sections = (): BoardItem[] => view.page()?.items.filter((item) => item.type === 'section') ?? [];

  const scopeMenu = (id: string, from: HTMLElement): void => {
    const item = widget(id);
    if (item === undefined) return;
    const scope = counterScope(item);
    menu(from, [{ id: '', label: 'The whole board page', ...chosen(scope.section === null) }, ...sections().map((section) => ({ id: section.id, label: sectionName(section), ...chosen(scope.section === section.id) }))], (section) => {
      const now = widget(id);
      if (now !== undefined) edit(now, scopeOps(now, { section: section === '' ? null : section }), 'Change what is counted');
    });
  };

  const colorMenu = (id: string, from: HTMLElement): void => {
    const item = widget(id);
    if (item === undefined) return;
    const scope = counterScope(item);
    menu(from, [{ id: '', label: 'Any colour, and stickers', ...chosen(scope.color === null) }, ...BLOCK_COLOURS.map((color) => ({ id: color, label: `${capital(color)} sticky notes`, ...chosen(scope.color === color) }))], (color) => {
      const now = widget(id);
      if (now !== undefined) edit(now, scopeOps(now, { countColor: color === '' ? null : color }), 'Change what is counted');
    });
  };

  const setLength = (id: string, seconds: number): void => {
    const item = widget(id);
    if (item !== undefined && edit(item, lengthOps(item, seconds), 'Change timer length')) view.refresh?.([id]);
  };

  const customLength = (id: string, from: HTMLElement): void => {
    const item = widget(id);
    if (item === undefined) return;
    const field = h('input', { class: 'oc-sdk oc-sdk-input dc-wb-widget-input', type: 'text', inputmode: 'numeric', maxlength: '5', 'aria-label': 'Minutes, or minutes and seconds', placeholder: '7 or 1:30' }) as HTMLInputElement;
    field.value = formatClock(timerSecondsOf(item));
    const wrong = h('p', { class: 'dc-form-error', role: 'alert', hidden: true }, 'Type minutes, or minutes and seconds like 1:30. The longest is 99:59.');
    const box = openPopover(deps.popupHost(), from, { title: 'Timer length', onClose: () => (popover = null) });
    popover = box;
    const apply = (): void => {
      const seconds = parseLength(field.value);
      wrong.hidden = seconds !== null;
      if (seconds === null) return box.reposition();
      box.close();
      setLength(id, seconds);
    };
    field.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        apply();
      }
    });
    box.body.append(h('div', { class: 'dc-wb-widget-form' }, field, wrong));
    box.foot.append(btn({ label: 'Set length', onClick: apply }).el);
    box.reposition();
    field.focus();
    field.select();
  };

  const lengthMenu = (id: string, from: HTMLElement): void => {
    const item = widget(id);
    if (item === undefined) return;
    const now = timerSecondsOf(item);
    menu(from, [...PRESETS_MIN.map((minutes) => ({ id: String(minutes * 60), label: `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`, ...chosen(now === minutes * 60) })), { id: 'custom', label: 'Another length…' }], (pick) => {
      if (pick === 'custom') customLength(id, from);
      else setLength(id, Number(pick));
    });
  };

  const controls = (items: readonly BoardItem[]): ExtraControl[] => {
    const item = items.length === 1 ? items[0] : undefined;
    const kind = item === undefined ? null : widgetKind(item);
    if (item === undefined || kind === null) return [];
    const why = locked(item);
    const id = item.id;
    if (kind === 'counter') {
      const scope = counterScope(item);
      const section = scope.section === null ? undefined : sections().find((entry) => entry.id === scope.section);
      const where = scope.section === null ? 'Whole page' : section === undefined ? 'Removed section' : sectionName(section);
      const colour = scope.color === null ? 'Any colour' : scope.color.startsWith('#') ? 'One colour' : capital(scope.color);
      return [
        { key: 'widget-scope', text: where, aria: `Count in: ${where}`, popup: 'menu', disabled: why, run: (from) => scopeMenu(id, from) },
        { key: 'widget-colour', text: colour, aria: `Colour counted: ${colour}`, popup: 'menu', disabled: why, run: (from) => colorMenu(id, from) },
      ];
    }
    if (kind === 'checklist') return [{ key: 'widget-list', text: 'Edit list', aria: 'Edit checklist', popup: 'dialog', disabled: why, run: (from) => editList(id, from) }];
    const shown = timer(id);
    const label = timerRunLabel(shown?.phase ?? 'idle');
    const length = formatClock(timerSecondsOf(item));
    return [
      { key: 'widget-run', text: label, aria: `${label} timer`, run: () => run(id) },
      { key: 'widget-reset', text: 'Reset', aria: 'Reset timer', disabled: shown === undefined ? 'The timer hasn’t started.' : null, run: () => reset(id) },
      { key: 'widget-length', text: `Length ${length}`, aria: `Timer length: ${length}`, popup: 'menu', disabled: why, run: (from) => lengthMenu(id, from) },
    ];
  };

  // ---------------------------------------------------------------- presses on the drawn controls
  const press = (id: string, control: WidgetControl['id']): void => {
    if (control === 'run') run(id);
    else if (control === 'reset') reset(id);
    else tickTask(id, Number(control.slice('task:'.length)));
  };

  // ---------------------------------------------------------------- Present's buttons
  const nameOf = (item: BoardItem, control: WidgetControl['id']): { label: string; checked: boolean | null } => {
    const title = widgetTitle(item);
    const of = title === '' ? '' : `, ${title}`;
    if (control === 'run') return { label: `${timerRunLabel(timer(item.id)?.phase ?? 'idle')} timer${of}`, checked: null };
    if (control === 'reset') return { label: `Reset timer${of}`, checked: null };
    const index = Number(control.slice('task:'.length));
    const task = tasksOf(item)[index];
    return { label: `${task?.text || `Item ${index + 1}`}${of}`, checked: task?.done === true };
  };

  // ---------------------------------------------------------------- Present's full-size controls
  const dockTimer = (id: string, aside: HTMLElement, paint: (() => void)[]): HTMLElement => {
    const start = btn({ label: 'Start', variant: 'default', onClick: () => run(id) });
    const back = btn({ label: 'Reset', variant: 'outline', onClick: () => reset(id) });
    paint.push(() => {
      const item = widget(id);
      if (item === undefined) return;
      const shown = timer(id);
      aside.textContent = formatClock(shown?.seconds ?? timerSecondsOf(item));
      start.set({ label: timerRunLabel(shown?.phase ?? 'idle') });
      // Reset goes off once it has done its work: the keyboard moves to Start, not to the page.
      if (shown === undefined && doc.activeElement === back.el) start.el.focus({ preventScroll: true });
      back.set({ disabled: shown === undefined });
    });
    return h('div', { class: 'dc-wb-dock-actions' }, start.el, back.el);
  };

  const dockTasks = (id: string, item: BoardItem, aside: HTMLElement, paint: (() => void)[]): HTMLElement => {
    const rows = tasksOf(item).map((task, n) => {
      const row = h('button', { type: 'button', class: 'dc-wb-dock-task', role: 'checkbox' }, h('span', { class: 'dc-wb-dock-box', 'aria-hidden': 'true' }, icon('check', 14)), h('span', { class: 'dc-wb-dock-words' }, task.text || `Item ${n + 1}`));
      row.addEventListener('click', () => tickTask(id, n));
      return row;
    });
    paint.push(() => {
      const now = widget(id);
      if (now === undefined) return;
      const tasks = tasksOf(now);
      aside.textContent = `${tasks.filter((task) => task.done).length} of ${tasks.length}`;
      rows.forEach((row, n) => {
        row.setAttribute('aria-checked', String(tasks[n]?.done === true));
        // Still reachable when it can't be changed: pressing it says why.
        if (locked(now) !== null) row.setAttribute('aria-disabled', 'true');
        else row.removeAttribute('aria-disabled');
      });
    });
    return h('div', { class: 'dc-wb-dock-tasks' }, ...rows);
  };

  /** A card per widget on show, kept while the same widgets and tasks are there, so the focus stays. */
  const paintDock = (on: Stage, items: readonly BoardItem[]): void => {
    const { dock: host, home } = on.ports;
    const shape = items.length === 0 ? '' : JSON.stringify(items.map((item) => [item.id, widgetKind(item), widgetTitle(item), tasksOf(item).map((task) => task.text)]));
    if (shape !== on.dock.shape) {
      const at = [...host.querySelectorAll('button')].indexOf(doc.activeElement as HTMLButtonElement);
      const paint: (() => void)[] = [];
      host.replaceChildren(
        ...items.map((item) => {
          const timed = widgetKind(item) === 'timer';
          const name = widgetTitle(item) || (timed ? 'Timer' : 'Checklist');
          const aside = h('span', { class: 'dc-wb-dock-aside' });
          const head = h('div', { class: 'dc-wb-dock-head' }, h('span', { class: 'dc-wb-dock-title' }, name), aside);
          const body = timed ? dockTimer(item.id, aside, paint) : dockTasks(item.id, item, aside, paint);
          return h('section', { class: 'dc-wb-dock-card', 'data-kind': timed ? 'timer' : 'checklist', 'aria-label': name }, head, body);
        }),
      );
      on.dock = { shape, paint };
      host.hidden = items.length === 0;
      if (at !== -1) (host.querySelectorAll('button')[at] ?? home).focus({ preventScroll: true });
    }
    for (const each of on.dock.paint) each();
  };

  /** Puts a button over each control on show, keeping the ones already there so the focus stays. */
  const sync = (): void => {
    if (stage === null) return;
    const { ports, box, buttons, docked } = stage;
    const shown = stageControls(view.page()?.items ?? [], (id) => view.itemFrame(id), box);
    paintDock(stage, docked ? [...new Set(shown.map((at) => at.id))].flatMap((id) => widget(id) ?? []) : []);
    // One set of buttons: with the dock up, nothing sits over the drawn controls (a finger or the mouse still presses them).
    const wanted = docked ? [] : shown;
    const keys = new Set(wanted.map((at) => `${at.id} ${at.control}`));
    for (const [name, button] of buttons) {
      if (keys.has(name)) continue;
      if (doc.activeElement === button) ports.home.focus({ preventScroll: true });
      button.remove();
      buttons.delete(name);
    }
    if (wanted.length === 0) return;
    const board = element.getBoundingClientRect();
    const layer = ports.layer.getBoundingClientRect();
    const scale = view.camera().scale;
    const focused = doc.activeElement as HTMLElement | null;
    wanted.forEach((at, n) => {
      const item = widget(at.id);
      if (item === undefined) return;
      const name = `${at.id} ${at.control}`;
      let button = buttons.get(name);
      if (button === undefined) {
        const made = h('button', { type: 'button', class: 'dc-wb-present-control' }) as HTMLButtonElement;
        made.addEventListener('click', () => press(at.id, at.control));
        // A key held down presses once, not over and over.
        made.addEventListener('keydown', (event) => {
          if (event.repeat) event.preventDefault();
        });
        buttons.set(name, made);
        button = made;
      }
      const { label, checked } = nameOf(item, at.control);
      if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
      if (checked !== null) {
        button.setAttribute('role', 'checkbox');
        button.setAttribute('aria-checked', String(checked));
      }
      // Still reachable when it can't be changed: pressing it says why.
      if (at.control.startsWith('task:') && locked(item) !== null) button.setAttribute('aria-disabled', 'true');
      else button.removeAttribute('aria-disabled');
      const middle = view.toScreen(at.center);
      const width = at.w * scale;
      const height = at.h * scale;
      Object.assign(button.style, { left: `${board.left - layer.left + middle.x - width / 2}px`, top: `${board.top - layer.top + middle.y - height / 2}px`, width: `${width}px`, height: `${height}px`, transform: at.rotation === 0 ? '' : `rotate(${at.rotation}deg)` });
      if (ports.layer.children[n] !== button) ports.layer.insertBefore(button, ports.layer.children[n] ?? null);
    });
    // Moving a button in the list takes its focus away: give it back.
    if (focused !== null && focused !== doc.activeElement && focused.parentElement === ports.layer) focused.focus({ preventScroll: true });
  };

  const present = (ports: PresentPorts): PresentControls => {
    closeMenu?.();
    closeMenu = null;
    popover?.close(false);
    popover = null;
    const mine: Stage = { ports, box: null, buttons: new Map(), docked: false, dock: { shape: '', paint: [] } };
    stage = mine;
    return {
      place: (box) => {
        mine.box = box;
        sync();
      },
      dock: (box, wanted) => {
        mine.box = box;
        mine.docked = wanted;
        sync();
      },
      dispose: () => {
        for (const button of mine.buttons.values()) button.remove();
        ports.dock.replaceChildren();
        if (stage === mine) stage = null;
      },
    };
  };

  const localPoint = (e: { clientX: number; clientY: number }): Point => {
    const r = element.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  /** A press reaches a control with the Select tool, and while presenting (whose tool is Present's own). */
  const pressable = (): boolean => view.tool() === (stage === null ? 'select' : 'present');
  const under = (e: PointerEvent): { id: string; control: WidgetControl } | null => {
    const screen = localPoint(e);
    if (stage !== null && !onStage(stage.box, view.toWorld(screen))) return null;
    const hit = view.hitTest(screen);
    const item = hit === null ? undefined : widget(hit.id);
    const frame = item === undefined ? undefined : view.itemFrame(item.id);
    if (item === undefined || frame === undefined) return null;
    const control = controlAt(item, frame, view.toWorld(screen));
    return control === null ? null : { id: item.id, control };
  };

  let held: { pointer: number; id: string; control: WidgetControl['id']; x: number; y: number; time: number; slop: number } | null = null;
  const onDown = (e: PointerEvent): void => {
    // A second finger is a pinch, never a press.
    const second = held !== null;
    held = null;
    if (disposed || second || e.target !== element || e.button !== 0 || !pressable() || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
    const found = under(e);
    if (found !== null) held = { pointer: e.pointerId, id: found.id, control: found.control.id, x: e.clientX, y: e.clientY, time: e.timeStamp, slop: e.pointerType === 'touch' ? SLOP_TOUCH : SLOP_MOUSE };
  };
  const onMove = (e: PointerEvent): void => {
    if (held !== null && e.pointerId === held.pointer && Math.hypot(e.clientX - held.x, e.clientY - held.y) > held.slop) held = null;
    // A hand over a control (the view sets the cursor first; this comes after it).
    else if (e.buttons === 0 && e.target === element && pressable() && under(e) !== null) element.style.cursor = 'pointer';
  };
  const onUp = (e: PointerEvent): void => {
    const done = held;
    held = null;
    if (disposed || done === null || e.pointerId !== done.pointer || e.timeStamp - done.time > PRESS_MS) return;
    press(done.id, done.control);
  };
  const onCancel = (): void => void (held = null);

  // ---------------------------------------------------------------- keys
  const onKey = (e: KeyboardEvent): void => {
    if (disposed || e.defaultPrevented || e.target !== element || e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const [id, more] = view.selection();
    const item = id === undefined || more !== undefined ? undefined : widget(id);
    if (item === undefined) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const kind = widgetKind(item);
    if (kind === 'timer') run(item.id);
    else if (kind === 'checklist') editList(item.id);
    else scopeMenu(item.id, anchorAt(item.id));
  };

  element.addEventListener('pointerdown', onDown, true);
  element.addEventListener('pointermove', onMove);
  element.addEventListener('pointerup', onUp, true);
  element.addEventListener('pointercancel', onCancel, true);
  element.addEventListener('keydown', onKey, true);

  return {
    timer,
    controls,
    activate: (id, world) => {
      const item = widget(id);
      if (item === undefined) return view.item(id)?.type === 'widget';
      const frame = view.itemFrame(id);
      // A press on a control has done its work already.
      if (frame !== undefined && controlAt(item, frame, world) !== null) return true;
      if (widgetKind(item) === 'checklist') editList(id);
      return true;
    },
    editList: (id) => editList(id),
    present,
    settle: () => popover?.close(false),
    typed: () => listTyped?.() ?? null,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      stop();
      closeMenu?.();
      popover?.close(false);
      anchor.remove();
      element.removeEventListener('pointerdown', onDown, true);
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerup', onUp, true);
      element.removeEventListener('pointercancel', onCancel, true);
      element.removeEventListener('keydown', onKey, true);
    },
  };
};
