// The wall strip (Phase 4 WP-C3, AD-C4): on the full-screen page a row of tabs over the wall, one per wall, with ⋯ for the open
// wall's actions and "Add wall". On the rail and a phone the same walls are a Wall select (and, on the rail, a Manage button for
// the sheet). This file only draws and reports what the user did; `feature-walls.ts` turns that into requests.
//
// Keys on the tab list: Left and Right move between tabs, Home and End go to the ends, Enter or Space opens the tab, F2 renames,
// Alt+Left and Alt+Right move the wall (the click alternative of dragging a tab), Shift+F10 or the Menu key opens its menu. A
// rename or a new name is typed in the tab itself: Enter saves, Escape puts everything back and gives focus back to the tab; a
// name that is refused stays in the field with the sentence under the strip.

import { mountSelect } from '@openchamber/sdk/ui';

import { createScope, h, nextId, replaceKeeping } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { btn, iconBtn, nameSelect, openMenu, type MenuEntry } from '../components/kit.ts';
import { countText, droppedOrder, hiddenLine, nameProblem, suggestedWallName, type WallsView } from '../model/walls-model.ts';

/** What the strip asks of the walls feature. A promise answers with the refusal sentence, or null when the change went through. */
export type WallStripActions = {
  open: (id: string) => void;
  /** A name was typed for a new wall. */
  add: (name: string) => Promise<string | null>;
  rename: (id: string, name: string) => Promise<string | null>;
  reorder: (order: string[]) => void;
  menu: (id: string) => MenuEntry[];
  run: (id: string, entry: string) => void;
};

export type WallStripOptions = {
  /** Whether walls can change at all right now: the reason when not (an old version on show), else null. */
  off: () => string | null;
  /** Why "Add wall" is off (the 20 wall cap), or null. */
  addOff: () => string | null;
  /** The id of the element the tabs show (the stage, a `tabpanel`): each tab says it controls it. */
  panelId?: string;
  actions: WallStripActions;
};

export type WallStrip = {
  el: HTMLElement;
  paint: (view: WallsView) => void;
  /** A change is running: nothing can be dragged or edited until it ends. */
  setBusy: (busy: boolean) => void;
  /** Give the open tab focus (after a dialog closed, or a menu). */
  focusOpen: () => void;
  /** Type a new name for a wall in its tab. */
  rename: (id: string) => void;
  dispose: () => void;
};

/** A press that moves less than this is a click. */
const DRAG_SLOP = 5;

export const mountWallStrip = (options: WallStripOptions): WallStrip => {
  const scope = createScope();
  const { actions } = options;
  let view: WallsView | null = null;
  let busy = false;
  /** A name being typed: a rename of this wall (`was`: its name when the field opened), or a new wall (`id` null). */
  let editing: { id: string | null; value: string; was: string } | null = null;
  let problem: string | null = null;
  let focusAfter: string | null = null;
  /** A typed name is being sent: the tabs are not drawn again under it (a second field would send it twice). */
  let committing = false;

  const tabs = h('div', { class: 'dc-wall-tabs', role: 'tablist', 'aria-label': 'Walls' });
  const more = iconBtn({ icon: 'more', label: 'Wall actions', size: 'sm', onClick: () => openWallMenu(more) });
  more.setAttribute('aria-haspopup', 'menu');
  const add = btn({ label: 'Add wall', variant: 'ghost', size: 'xs', icon: 'plus', onClick: () => startAdd() });
  add.el.classList.add('dc-wall-add');
  const note = h('p', { class: 'dc-wall-problem', role: 'alert', hidden: true });
  const hint = h('p', { class: 'dc-wall-hidden', role: 'status', hidden: true });
  const row = h('div', { class: 'dc-wall-strip-row' }, tabs, h('div', { class: 'dc-wall-strip-tools' }, more, add.el));
  const el = h('div', { class: 'dc-wall-strip', hidden: true }, row, note, hint);

  const tabEl = (id: string): HTMLButtonElement | null => tabs.querySelector<HTMLButtonElement>(`[role="tab"][data-wall="${CSS.escape(id)}"]`);

  const say = (sentence: string | null): void => {
    problem = sentence;
    note.textContent = sentence ?? '';
    note.hidden = sentence === null;
  };

  // ---------------------------------------------------------------- the menu of a wall

  const openWallMenu = (anchor: HTMLElement, id: string | null = view?.open ?? null): void => {
    if (id === null || busy) return;
    openMenu(anchor, actions.menu(id), (entry) => actions.run(id, entry));
  };

  // ---------------------------------------------------------------- typing a name

  const startRename = (id: string): void => {
    const wall = view?.walls.find((one) => one.id === id);
    if (!wall || busy || options.off() !== null) return;
    editing = { id, value: wall.name, was: wall.name };
    say(null);
    paint();
  };
  const startAdd = (): void => {
    if (view === null || busy || options.off() !== null || options.addOff() !== null) return;
    editing = { id: null, value: suggestedWallName(view), was: '' };
    say(null);
    paint();
    tabs.scrollTo({ left: tabs.scrollWidth, behavior: 'auto' });
  };
  const stopEditing = (focusId: string | null): void => {
    editing = null;
    say(null);
    focusAfter = focusId;
    paint();
  };

  /** The open name field: a repaint (an agent's change) keeps this node, with what is typed in it and its caret. */
  let held: { id: string | null; el: HTMLElement } | null = null;

  const field = (): HTMLElement => {
    const state = editing;
    if (held !== null && held.id === state?.id && held.el.isConnected) return held.el;
    const input = h('input', { class: 'dc-wall-input', type: 'text', maxlength: '80', spellcheck: 'false', autocomplete: 'off', 'aria-label': state?.id === null ? 'Name of the new wall' : 'Wall name' });
    input.value = state?.value ?? '';
    const commit = async (): Promise<void> => {
      if (editing === null || committing || view === null) return;
      const current = editing;
      const typed = input.value;
      const wrong = nameProblem(typed, view, current.id);
      if (current.id !== null && typed.trim() === (view.walls.find((one) => one.id === current.id)?.name ?? '')) {
        stopEditing(current.id);
        return;
      }
      if (wrong !== null) {
        editing = { ...current, value: typed };
        input.setAttribute('aria-invalid', 'true');
        say(wrong);
        input.focus();
        return;
      }
      committing = true;
      input.disabled = true;
      const sentence = await (current.id === null ? actions.add(typed.trim()) : actions.rename(current.id, typed.trim()));
      committing = false;
      if (editing !== current) return;
      if (sentence === null) {
        editing = null;
        say(null);
        // A new wall is opened by the feature; a renamed one keeps focus where it was.
        focusAfter = current.id;
        paint();
        return;
      }
      // Refused: the typed name stays, and the sentence says why.
      editing = { ...current, value: typed };
      input.disabled = false;
      input.setAttribute('aria-invalid', 'true');
      say(sentence);
      input.focus();
    };
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter') {
        event.preventDefault();
        void commit();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        stopEditing(state?.id ?? view?.open ?? null);
      }
    });
    input.addEventListener('input', () => {
      input.removeAttribute('aria-invalid');
      if (problem !== null) say(null);
    });
    input.addEventListener('blur', () => {
      // A change that was not sent is sent when the field is left; an unchanged or empty field just closes.
      queueMicrotask(() => {
        if (editing === null || editing.id !== state?.id || committing || !input.isConnected) return;
        if (input.value.trim() === '' || (state?.id !== null && input.value.trim() === (view?.walls.find((one) => one.id === state?.id)?.name ?? ''))) stopEditing(null);
        else if (problem === null) void commit();
      });
    });
    queueMicrotask(() => {
      input.focus();
      input.select();
    });
    const box = h('div', { class: 'dc-wall-tab', 'data-editing': 'true' }, input);
    held = { id: state?.id ?? null, el: box };
    return box;
  };

  // ---------------------------------------------------------------- dragging a tab

  let drag: { id: string; pointer: number; startX: number; moved: boolean; slots: { id: string; left: number; width: number }[]; to: number } | null = null;
  const dragTo = (x: number): void => {
    const d = drag;
    if (d === null) return;
    const mover = tabEl(d.id);
    if (mover === null) return;
    const dx = x - d.startX;
    const from = d.slots.findIndex((slot) => slot.id === d.id);
    const home = d.slots[from];
    if (home === undefined) return;
    mover.parentElement?.style.setProperty('--dc-wall-drag', `${dx}px`);
    // The slot under the middle of the moving tab.
    const middle = home.left + home.width / 2 + dx;
    let to = from;
    d.slots.forEach((slot, index) => {
      if (index === from) return;
      const centre = slot.left + slot.width / 2;
      if (index > from && middle > centre) to = Math.max(to, index);
      if (index < from && middle < centre) to = Math.min(to, index);
    });
    d.to = to;
    d.slots.forEach((slot, index) => {
      if (index === from) return;
      const shift = from < to && index > from && index <= to ? -home.width : from > to && index >= to && index < from ? home.width : 0;
      tabEl(slot.id)?.parentElement?.style.setProperty('--dc-wall-shift', `${shift}px`);
    });
  };
  const endDrag = (commit: boolean): void => {
    const current = drag;
    drag = null;
    tabs.dataset.dragging = 'false';
    for (const tab of tabs.querySelectorAll<HTMLElement>('.dc-wall-tab')) {
      tab.style.removeProperty('--dc-wall-drag');
      tab.style.removeProperty('--dc-wall-shift');
      delete tab.dataset.lifted;
    }
    if (current === null || !current.moved || !commit || view === null) return;
    const order = droppedOrder(view, current.id, current.to);
    if (order !== null) actions.reorder(order);
  };
  const onPointerMove = (event: PointerEvent): void => {
    if (drag === null || event.pointerId !== drag.pointer) return;
    if (!drag.moved && Math.abs(event.clientX - drag.startX) < DRAG_SLOP) return;
    if (!drag.moved) {
      drag.moved = true;
      tabs.dataset.dragging = 'true';
      tabEl(drag.id)?.parentElement?.setAttribute('data-lifted', 'true');
    }
    dragTo(event.clientX);
  };
  const onPointerUp = (event: PointerEvent): void => {
    if (drag === null || event.pointerId !== drag.pointer) return;
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerup', onPointerUp);
    document.removeEventListener('pointercancel', onPointerUp);
    // The click that ends a drag is not a press on the tab.
    const was = drag.moved;
    endDrag(event.type === 'pointerup');
    if (was) suppressClick = true;
  };
  let suppressClick = false;
  const startDrag = (id: string, event: PointerEvent): void => {
    if (event.button !== 0 || event.pointerType === 'touch' || busy || options.off() !== null || view === null || view.walls.length < 2) return;
    const slots = view.walls.flatMap((wall) => {
      const box = tabEl(wall.id)?.parentElement?.getBoundingClientRect();
      return box ? [{ id: wall.id, left: box.left, width: box.width }] : [];
    });
    drag = { id, pointer: event.pointerId, startX: event.clientX, moved: false, slots, to: slots.findIndex((slot) => slot.id === id) };
    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('pointerup', onPointerUp);
    document.addEventListener('pointercancel', onPointerUp);
  };
  scope.add(() => {
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerup', onPointerUp);
    document.removeEventListener('pointercancel', onPointerUp);
  });

  // ---------------------------------------------------------------- the tabs

  const moveFocus = (from: string, step: -1 | 1 | 'first' | 'last'): void => {
    if (view === null) return;
    const ids = view.walls.map((wall) => wall.id);
    const at = ids.indexOf(from);
    const to = step === 'first' ? 0 : step === 'last' ? ids.length - 1 : Math.max(0, Math.min(ids.length - 1, at + step));
    const id = ids[to];
    if (id === undefined) return;
    const target = tabEl(id);
    if (!target) return;
    for (const tab of tabs.querySelectorAll<HTMLElement>('[role="tab"]')) tab.tabIndex = tab === target ? 0 : -1;
    target.focus();
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  const tab = (wall: WallsView['walls'][number], open: boolean): HTMLElement => {
    const button = h(
      'button',
      {
        type: 'button',
        class: 'dc-wall-tab-button',
        role: 'tab',
        id: nextId('dc-wall-tab'),
        'data-wall': wall.id,
        'aria-selected': open ? 'true' : 'false',
        'aria-controls': options.panelId ?? null,
        'aria-label': `${wall.name}, ${countText(wall)}`,
        tabindex: open ? '0' : '-1',
        title: `${wall.name}, ${countText(wall)}`,
      },
      h('span', { class: 'dc-wall-name' }, wall.name),
      h('span', { class: 'dc-wall-count', 'aria-hidden': 'true' }, String(wall.shown)),
      wall.total > wall.shown ? h('span', { class: 'dc-wall-over', 'aria-hidden': 'true' }, icon('warning', 12)) : null,
    );
    button.addEventListener('click', () => {
      if (suppressClick) {
        suppressClick = false;
        return;
      }
      actions.open(wall.id);
    });
    button.addEventListener('dblclick', () => startRename(wall.id));
    button.addEventListener('pointerdown', (event) => startDrag(wall.id, event));
    button.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      openWallMenu(button, wall.id);
    });
    button.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft' && event.altKey) {
        event.preventDefault();
        actions.run(wall.id, 'earlier');
      } else if (event.key === 'ArrowRight' && event.altKey) {
        event.preventDefault();
        actions.run(wall.id, 'later');
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        moveFocus(wall.id, -1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        moveFocus(wall.id, 1);
      } else if (event.key === 'Home') {
        event.preventDefault();
        moveFocus(wall.id, 'first');
      } else if (event.key === 'End') {
        event.preventDefault();
        moveFocus(wall.id, 'last');
      } else if (event.key === 'F2') {
        event.preventDefault();
        startRename(wall.id);
      } else if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') {
        event.preventDefault();
        openWallMenu(button, wall.id);
      }
    });
    return h('div', { class: 'dc-wall-tab', role: 'presentation', 'data-open': open ? 'true' : 'false' }, button);
  };

  const paint = (): void => {
    if (view === null || committing) return;
    const hadFocus = el.contains(document.activeElement);
    const off = options.off();
    el.hidden = false;
    if (editing === null) held = null;
    const drawn = [
      ...view.walls.map((wall) => (editing !== null && editing.id === wall.id ? field() : tab(wall, wall.id === view?.open))),
      ...(editing !== null && editing.id === null ? [field()] : []),
    ];
    replaceKeeping(tabs, drawn, held?.el ?? null);
    tabs.dataset.busy = busy ? 'true' : 'false';
    const current = view.walls.find((wall) => wall.id === view?.open);
    more.disabled = busy || editing !== null;
    more.setAttribute('aria-label', current ? `Actions for ${current.name}` : 'Wall actions');
    more.title = off ?? (current ? `Actions for ${current.name}` : 'Wall actions');
    const capped = options.addOff();
    const addOff = off ?? capped;
    add.set({ disabled: busy || editing !== null || addOff !== null, title: addOff ?? 'Add a wall' });
    // Under the tabs: screens past the wall's cap, and at the walls' cap why Add wall is off (seen on touch, unlike its tooltip).
    const line = [current ? hiddenLine(current) : null, capped].filter((one): one is string => one !== null).join(' ');
    hint.textContent = line;
    hint.hidden = line === '';
    if (focusAfter !== null || (hadFocus && editing === null && document.activeElement === document.body)) {
      const target = tabEl(focusAfter ?? view.open);
      focusAfter = null;
      target?.focus({ preventScroll: true });
    }
    tabEl(view.open)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    // The panel the tabs show is named by the open tab (its aria-label stays as the fallback while that tab is a name field).
    const openId = tabEl(view.open)?.id;
    const panel = options.panelId === undefined ? null : document.getElementById(options.panelId);
    if (panel !== null) {
      if (openId) panel.setAttribute('aria-labelledby', openId);
      else panel.removeAttribute('aria-labelledby');
    }
  };

  return {
    el,
    paint: (next) => {
      view = next;
      // A wall that is being renamed or that is gone ends the typing.
      if (editing !== null && editing.id !== null && !next.walls.some((wall) => wall.id === editing?.id)) editing = null;
      // Renamed by someone else (not by the name being sent from here): their name stands.
      if (editing !== null && !committing && next.walls.some((wall) => wall.id === editing?.id && wall.name !== editing.was)) editing = null;
      paint();
    },
    setBusy: (next) => {
      busy = next;
      if (view !== null) paint();
    },
    focusOpen: () => tabEl(view?.open ?? '')?.focus({ preventScroll: true }),
    rename: startRename,
    dispose: () => {
      scope.dispose();
      el.remove();
    },
  };
};

// ---------------------------------------------------------------- the rail and the phone: a Wall select

export type WallSelectOptions = {
  open: (id: string) => void;
  /** The rail has a sheet for the changes; a phone has none (it only switches). Null: no Manage button. */
  manage: (() => void) | null;
  /** The rail's own room at the end of the row (the Layers button): the tools row above has none left at 320 px. */
  extra?: HTMLElement;
};

export type WallSelect = {
  el: HTMLElement;
  /** The rail has the Manage button (it is how a wall is added); a phone only switches. */
  hasManage: boolean;
  paint: (view: WallsView) => void;
  /** The select itself is shown only when there is more than one wall to choose between; Manage stays. */
  showSelect: (visible: boolean) => void;
  setBusy: (busy: boolean) => void;
  focusManage: () => void;
  dispose: () => void;
};

/** "Wall" select with the open wall named in its trigger; Manage opens the sheet on the rail. */
export const mountWallSelect = (options: WallSelectOptions): WallSelect => {
  const host = h('div', { class: 'dc-wall-select' });
  let view: WallsView | null = null;
  const select = mountSelect(host, {
    label: 'Wall',
    value: '',
    options: [],
    onChange: (id) => {
      if (view !== null && id !== view.open) options.open(id);
    },
  });
  const manage = options.manage === null ? null : btn({ label: 'Manage', variant: 'ghost', size: 'xs', title: 'Add, rename, copy, reorder or delete walls', onClick: () => options.manage?.() });
  manage?.el.classList.add('dc-wall-manage');
  const hint = h('p', { class: 'dc-wall-hidden', role: 'status', hidden: true });
  const el = h('div', { class: 'dc-wall-bar-rail', hidden: true }, h('div', { class: 'dc-wall-bar-row' }, host, manage?.el ?? null, options.extra ?? null), hint);
  const paint = (next: WallsView): void => {
    view = next;
    el.hidden = false;
    select.update({ options: next.walls.map((wall) => ({ id: wall.id, label: `${wall.name} (${wall.shown})` })), value: next.open });
    const current = next.walls.find((wall) => wall.id === next.open);
    nameSelect(host, 'Wall', current ? `${current.name}, ${countText(current)}` : '');
    const line = current ? hiddenLine(current) : null;
    hint.textContent = line ?? '';
    hint.hidden = line === null;
  };
  return {
    el,
    hasManage: manage !== null,
    paint,
    showSelect: (visible) => {
      host.hidden = !visible;
    },
    setBusy: (busy) => {
      for (const control of host.querySelectorAll<HTMLButtonElement>('button')) control.disabled = busy;
      manage?.set({ disabled: busy });
    },
    focusManage: () => manage?.el.focus({ preventScroll: true }),
    dispose: () => {
      select.dispose();
      el.remove();
    },
  };
};
