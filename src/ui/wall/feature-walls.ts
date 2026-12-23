// Phase 4 feature mount: walls (WP-C3, documentation/features/canvas-walls.md, technical AD-C4). The strip over the wall on the
// full-screen page and the Wall select on the rail show the walls the canvas has; this file turns what the user does there into
// the one `wall` edit (add, rename, reorder, move, duplicate, delete) through `store.applyEdit`, shares the one undo slot
// (Ctrl or ⌘+Z), says the result in the notices region with Undo, and adds "Move to wall" to the selection toolbar. Which wall
// is open, and the camera of each, is `walls-state.ts`; what each action needs and why one is off is `model/walls-model.ts`.
//
// Every write starts from the user's own click or key. A refused action changes nothing and says why in plain words; a name the
// service refused stays typed. A phone only switches walls (AD-C5: no wall edits there); the rail changes walls in a sheet.

import type { WallAction } from '../../shared/api.ts';
import { toast } from '../components/actions.ts';
import { currentDevice } from '../components/device.ts';
import { createScope, errorText, h } from '../components/dom.ts';
import { createEditNotice } from '../components/edit-notice.ts';
import { banner, btn, openMenu, openSheet, type MenuEntry, type SheetHandle } from '../components/kit.ts';
import { icon } from '../components/icons.ts';
import { store } from '../guest.ts';
import {
  addOffReason,
  askForScreenText,
  ASK_FOR_SCREEN_LABEL,
  cleanWallName,
  countText,
  deleteDestination,
  deleteMoveOffReason,
  deleteOffReason,
  deleteWords,
  duplicateOffReason,
  emptyWallLine,
  moveOffReason,
  movingScreens,
  moveTargets,
  movedOrder,
  nameProblem,
  openTab,
  screensOfKeys,
  TRASH_UNDO_MS,
  wallMenuEntries,
  wallRequest,
  wallGoneSentence,
  wallsOffReason,
  type DeleteChoice,
  type WallsView,
} from '../model/walls-model.ts';
import { addToolbarExtra } from './arrange-toolbar.ts';
import { askBarFor } from './feature-ask-bar.ts';
import { undoSlotFor } from './feature-undo.ts';
import { mountWallSelect, mountWallStrip } from './wall-strip.ts';
import type { FeatureMount } from './view-context.ts';
import type { WallHandle } from './wall.ts';

/** What a board's ⋯ menu needs of this feature: "Move to wall…" for that screen, and the walls menu it opens. */
export type BoardWallMoves = {
  /** The entry, off with the toolbar's reason when moving can't be done now; null with one wall or no arranging. */
  menuEntry: (screen: string) => MenuEntry | null;
  /** The menu of walls under `anchor`, as the selection toolbar's Move to wall opens it. */
  open: (screen: string, anchor: HTMLElement) => void;
};

const registry = new WeakMap<WallHandle, BoardWallMoves>();
export const wallMovesFor = (wall: WallHandle): BoardWallMoves | undefined => registry.get(wall);

/** How long the notice that the open wall was removed stays (the clock stops while it has hover or focus). */
const WALL_GONE_NOTICE_MS = 8000;

/** The id of the entry in the screen ⋯ menu that opens the walls menu. */
export const MOVE_TO_WALL_ENTRY = 'move-to-wall';

/** What a refused change is called in the notice. */
const FAIL = {
  add: 'Couldn’t add the wall',
  rename: 'Couldn’t rename the wall',
  reorder: 'Couldn’t move the wall',
  move: 'Couldn’t move the screens',
  duplicate: 'Couldn’t copy the wall',
  delete: 'Couldn’t delete the wall',
} as const;

export const mount: FeatureMount = (ctx) => {
  // A page has no walls.
  if (ctx.isPage) return () => undefined;
  const { wall, slug, walls } = ctx;
  const phone = currentDevice().form === 'phone';
  const rail = ctx.surface === 'panel';
  let disposed = false;
  let busy = false;
  const scope = createScope();
  const undoSlot = undoSlotFor(wall);

  const refresh = async (): Promise<void> => {
    try {
      await store.refreshOpenDesign();
    } catch {
      // The service's change event refreshes it a moment later.
    }
  };

  /** An undo from the notice is running: a wall it takes away is the user's doing, not news (see `watchGone`). */
  let undoing = false;
  const notice = createEditNotice({
    notices: ctx.notices,
    undo: async (editId) => {
      undoing = true;
      try {
        await store.undoEdit(slug, editId);
        // The service's change event does the same a moment later; this one makes the walls come back at once.
        await refresh();
      } finally {
        undoing = false;
      }
    },
    onNoticeUndo: undoSlot.noticeUndo,
    focusWall: () => wall.focus(),
    viewing: () => ctx.viewing() !== null,
    onViewing: ctx.onViewing,
  });
  scope.add(notice.dispose);

  const view = (): WallsView | null => walls.view();
  const off = (): string | null => wallsOffReason({ viewing: ctx.viewing() !== null, detail: ctx.detail() });

  // ---------------------------------------------------------------- the one request

  type Outcome = { ok: true; created: string | null } | { ok: false; sentence: string };

  /**
   * One wall edit, one at a time. A refusal comes back as its sentence and nothing is announced: the caller says it where the
   * user is looking (under the field, in the dialog, or in a notice). A success is announced with Undo and the wall is read again.
   */
  const send = async (action: WallAction, options: { ttlMs?: number } = {}): Promise<Outcome> => {
    const blocked = off();
    if (blocked !== null) return { ok: false, sentence: blocked };
    if (busy) return { ok: false, sentence: 'Wait for the last change to finish.' };
    const request = wallRequest(ctx.detail(), action);
    if (request === null) return { ok: false, sentence: wallsOffReason({ viewing: false, detail: { ...ctx.detail(), screensStamp: null } }) ?? 'The walls can’t be changed right now.' };
    busy = true;
    paintBusy();
    wall.setScreensBusy({ id: null });
    try {
      const response = await store.applyEdit(slug, request);
      if (response.edit.undoable) undoSlot.edited(response.edit.id);
      if (!disposed) notice.saved(response.edit, options.ttlMs);
      await refresh();
      return { ok: true, created: response.created?.id ?? null };
    } catch (error) {
      // A refusal because the walls changed means the view is behind: show what is true now.
      void refresh();
      return { ok: false, sentence: errorText(error) };
    } finally {
      busy = false;
      if (!disposed) {
        wall.setScreensBusy(null);
        paintBusy();
      }
    }
  };

  /** Say a refusal in a notice (the actions that have no field of their own). */
  const failNotice = (title: string, sentence: string): void => {
    if (!disposed) notice.failed(title, sentence);
  };

  /** The wall named `name` after the edit (an add or a copy), in case the service did not say its id. */
  const idOfName = (name: string): string | null => view()?.walls.find((one) => one.name === name)?.id ?? null;

  const openNew = (outcome: Extract<Outcome, { ok: true }>, name: string): void => {
    const id = outcome.created !== null && view()?.walls.some((one) => one.id === outcome.created) ? outcome.created : idOfName(name);
    if (id !== null) walls.switchTo(id);
    wall.focus();
  };

  // ---------------------------------------------------------------- what each action does

  const addWall = async (typed: string): Promise<string | null> => {
    const name = cleanWallName(typed);
    if (name === null) return nameProblem(typed, view() ?? emptyView(), null);
    const outcome = await send({ kind: 'add', name });
    if (!outcome.ok) return outcome.sentence;
    openNew(outcome, name);
    return null;
  };

  const renameWall = async (id: string, typed: string): Promise<string | null> => {
    const name = cleanWallName(typed);
    if (name === null) return nameProblem(typed, view() ?? emptyView(), id);
    const outcome = await send({ kind: 'rename', wall: id, name });
    return outcome.ok ? null : outcome.sentence;
  };

  const reorderWalls = (order: string[]): void => {
    void send({ kind: 'reorder', order }).then((outcome) => {
      if (!outcome.ok) failNotice(FAIL.reorder, outcome.sentence);
      else strip?.focusOpen();
    });
  };

  const moveWall = (id: string, direction: -1 | 1): void => {
    const current = view();
    const order = current === null ? null : movedOrder(current, id, direction);
    if (order !== null) reorderWalls(order);
  };

  const duplicateWall = (id: string): void => {
    const current = view();
    const source = current?.walls.find((one) => one.id === id);
    if (current === null || !source) return;
    const wanted = copyName(current, source.name);
    askName({
      title: `Duplicate ${source.name}`,
      label: 'Name of the copy',
      initial: wanted,
      confirm: 'Duplicate',
      except: null,
      progress: `Copying ${source.total === 1 ? '1 screen' : `${source.total} screens`}…`,
      submit: async (typed) => {
        const name = cleanWallName(typed);
        if (name === null) return nameProblem(typed, view() ?? current, null);
        const outcome = await send({ kind: 'duplicate', wall: id, name });
        if (!outcome.ok) return outcome.sentence;
        openNew(outcome, name);
        return null;
      },
    });
  };

  const deleteWall = (id: string): void => {
    const current = view();
    const target = current?.walls.find((one) => one.id === id);
    if (current === null || !target) return;
    const destination = deleteDestination(current, id);
    if (destination === null) return failNotice(FAIL.delete, deleteOffReason(current) ?? '');
    // An empty wall has nothing to decide: it goes, and Undo brings it back.
    if (target.total === 0) {
      void send({ kind: 'delete', wall: id, screens: 'move' }).then((outcome) => {
        if (!outcome.ok) failNotice(FAIL.delete, outcome.sentence);
        else wall.focus();
      });
      return;
    }
    askDelete(target.name, target.total, destination.name, deleteMoveOffReason(current, id), async (choice) => {
      const outcome = await send({ kind: 'delete', wall: id, screens: choice }, choice === 'trash' ? { ttlMs: TRASH_UNDO_MS } : {});
      if (!outcome.ok) return outcome.sentence;
      wall.focus();
      return null;
    });
  };

  const moveScreens = (screens: string[], to: string): void => {
    void send({ kind: 'move', screens, to }).then((outcome) => {
      if (!outcome.ok) return failNotice(FAIL.move, outcome.sentence);
      wall.clearSelection();
      wall.focus();
    });
  };

  const runEntry = (id: string, entry: string): void => {
    switch (entry) {
      case 'rename':
        if (strip !== null && !sheet) strip.rename(id);
        else renameInDialog(id);
        return;
      case 'duplicate':
        duplicateWall(id);
        return;
      case 'earlier':
        moveWall(id, -1);
        return;
      case 'later':
        moveWall(id, 1);
        return;
      case 'delete':
        deleteWall(id);
        return;
    }
  };

  const menuFor = (id: string, axis: 'horizontal' | 'vertical'): MenuEntry[] => {
    const current = view();
    return current === null ? [] : wallMenuEntries({ view: current, id, off: off(), designScreens: ctx.detail().design.screens.length, axis });
  };

  // ---------------------------------------------------------------- dialogs

  type NameDialog = { title: string; label: string; initial: string; confirm: string; except: string | null; progress?: string; submit: (typed: string) => Promise<string | null> };

  /** A small dialog with one field. A refusal stays under the field and the typed name stays; Enter confirms, Escape leaves. */
  const askName = (options: NameDialog): void => {
    const field = h('input', { class: 'dc-wall-input dc-wall-dialog-input', type: 'text', maxlength: '80', spellcheck: 'false', autocomplete: 'off', 'aria-label': options.label });
    field.value = options.initial;
    const problem = h('p', { class: 'dc-form-error', role: 'alert', hidden: true });
    const progress = h('p', { class: 'dc-wall-progress', role: 'status', hidden: true });
    const sheet_ = openSheet(ctx.actions.host, { title: options.title, variant: 'dialog' });
    sheet_.body.append(h('label', { class: 'dc-wall-dialog-label' }, h('span', { class: 'oc-sdk-field-label' }, options.label), field), problem, progress);
    const cancel = btn({ label: 'Cancel', variant: 'ghost', onClick: () => sheet_.close() });
    const confirm = btn({ label: options.confirm, variant: 'default', emphasis: 'primary', onClick: () => void submit() });
    sheet_.foot.append(cancel.el, confirm.el);
    const say = (sentence: string | null): void => {
      problem.textContent = sentence ?? '';
      problem.hidden = sentence === null;
      if (sentence === null) field.removeAttribute('aria-invalid');
      else field.setAttribute('aria-invalid', 'true');
    };
    const submit = async (): Promise<void> => {
      const wrong = view() === null ? null : nameProblem(field.value, view() ?? emptyView(), options.except);
      if (wrong !== null) {
        say(wrong);
        field.focus();
        return;
      }
      say(null);
      confirm.set({ loading: true });
      cancel.set({ disabled: true });
      field.disabled = true;
      if (options.progress) {
        progress.textContent = options.progress;
        progress.hidden = false;
      }
      const sentence = await options.submit(field.value);
      if (disposed) return;
      if (sentence === null) {
        sheet_.close();
        return;
      }
      // Refused: nothing changed, and what was typed is still there.
      progress.hidden = true;
      confirm.set({ loading: false });
      cancel.set({ disabled: false });
      field.disabled = false;
      say(sentence);
      field.focus();
    };
    field.addEventListener('input', () => say(null));
    field.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void submit();
      }
    });
    queueMicrotask(() => {
      field.focus();
      field.select();
    });
  };

  const renameInDialog = (id: string): void => {
    const target = view()?.walls.find((one) => one.id === id);
    if (!target) return;
    askName({ title: `Rename ${target.name}`, label: 'Wall name', initial: target.name, confirm: 'Rename', except: id, submit: (typed) => renameWall(id, typed) });
  };

  /** "Move to another wall" or "Move to trash": a sentence, two plain choices, and the verb. */
  const askDelete = (name: string, count: number, first: string, moveOff: string | null, submit: (choice: DeleteChoice) => Promise<string | null>): void => {
    const words = deleteWords(name, count, first);
    const sheet_ = openSheet(ctx.actions.host, { title: words.title, variant: 'dialog' });
    // A wall with no room for the screens can't take them: that choice is off and says why, and the other one is already picked.
    let choice: DeleteChoice = moveOff === null ? 'move' : 'trash';
    const problem = h('p', { class: 'dc-form-error', role: 'alert', hidden: true });
    const group = h('fieldset', { class: 'dc-wall-choices' }, h('legend', { class: 'dc-wall-choices-legend' }, words.body));
    const radio = (value: DeleteChoice, label: string, hint: string, off: string | null = null): HTMLElement => {
      const input = h('input', { type: 'radio', class: 'dc-wall-radio', name: 'dc-wall-delete', value, checked: value === choice, disabled: off !== null });
      input.addEventListener('change', () => {
        if (input.checked) choice = value;
      });
      return h('label', { class: 'dc-wall-choice', 'data-off': off === null ? null : 'true' }, input, h('span', { class: 'dc-wall-choice-text' }, h('span', { class: 'dc-wall-choice-label' }, label), h('span', { class: 'dc-wall-choice-hint' }, off ?? hint)));
    };
    group.append(radio('move', words.move, 'The arrangement and notes go with them.', moveOff), radio('trash', words.trash, 'Their files go to the design’s trash. Undo brings them back.'));
    sheet_.body.append(group, problem);
    const cancel = btn({ label: 'Cancel', variant: 'ghost', onClick: () => sheet_.close() });
    const confirm = btn({
      label: words.confirm,
      variant: 'destructive',
      onClick: () => {
        confirm.set({ loading: true });
        cancel.set({ disabled: true });
        problem.hidden = true;
        void submit(choice).then((sentence) => {
          if (disposed) return;
          if (sentence === null) {
            sheet_.close();
            return;
          }
          problem.textContent = sentence;
          problem.hidden = false;
          confirm.set({ loading: false });
          cancel.set({ disabled: false });
        });
      },
    });
    sheet_.foot.append(cancel.el, confirm.el);
  };

  /** "Duplicate Admin" names its copy "Admin copy", then "Admin copy 2"… the first nobody has. */
  const copyName = (current: WallsView, name: string): string => {
    const taken = new Set(current.walls.map((one) => one.name.toLowerCase()));
    for (let n = 1; ; n += 1) {
      const candidate = n === 1 ? `${name} copy` : `${name} copy ${n}`;
      const clipped = candidate.length > 40 ? `${name.slice(0, Math.max(1, 40 - (candidate.length - name.length)))}${candidate.slice(name.length)}` : candidate;
      if (!taken.has(clipped.toLowerCase())) return clipped;
    }
  };

  // ---------------------------------------------------------------- the strip, the select and the sheet

  const bar = ctx.slots.wallBar;
  // The page's tabs show the stage: it is their tabpanel, named for the open wall (the rail and a phone have a select, not tabs).
  const panel = rail || phone ? null : ctx.slots.overlay.parentElement;
  const panelId = 'dc-wall-panel';
  if (panel !== null) {
    panel.id = panelId;
    panel.setAttribute('role', 'tabpanel');
  }
  const strip = rail || phone ? null : mountWallStrip({ panelId, off, addOff: () => (view() === null ? null : addOffReason(view() ?? emptyView())), actions: { open: (id) => walls.switchTo(id), add: addWall, rename: renameWall, reorder: reorderWalls, menu: (id) => menuFor(id, 'horizontal'), run: runEntry } });
  const select = strip === null ? mountWallSelect({ open: (id) => walls.switchTo(id), manage: phone ? null : () => openManage(), extra: ctx.slots.railRowSlot }) : null;
  if (strip !== null) bar.append(strip.el);
  if (select !== null) bar.append(select.el);

  let sheet: { handle: SheetHandle; paint: () => void } | null = null;

  /** The rail's list of walls: a row opens a wall, its ⋯ changes it, "Add wall" names a new one. 44 px rows. */
  const openManage = (): void => {
    if (sheet !== null || phone) return;
    const list = h('ul', { class: 'dc-wall-list', 'aria-label': 'Walls' });
    const empty = h('p', { class: 'dc-wall-sheet-note', hidden: true });
    const handle = openSheet(ctx.actions.host, { title: 'Walls', variant: 'full', onClose: () => {
      sheet = null;
      queueMicrotask(() => (select?.focusManage(), undefined));
    } });
    const add = btn({ label: 'Add wall', variant: 'default', emphasis: 'primary', icon: 'plus', onClick: () => addInDialog() });
    // Present on the rail is one button with no menu, so the choice between this wall and every wall lives here.
    const every = h('input', { type: 'checkbox', class: 'dc-wall-checkbox' });
    every.checked = walls.includeOthers();
    every.addEventListener('change', () => walls.setIncludeOthers(every.checked));
    const everyRow = h('label', { class: 'dc-wall-present-option' }, every, h('span', null, 'Present every wall, not just this one'));
    handle.body.append(list, empty, everyRow);
    handle.foot.append(add.el);
    const paint = (): void => {
      const current = view();
      if (current === null) return;
      const reason = off();
      const addOff = reason ?? addOffReason(current);
      add.set({ disabled: busy || addOff !== null, title: addOff ?? 'Add a wall' });
      empty.textContent = reason ?? '';
      empty.hidden = reason === null;
      // A repaint (a move, a rename) keeps the focus on the same wall's row.
      const held = list.contains(document.activeElement) ? document.activeElement?.closest('li')?.querySelector<HTMLElement>('[data-wall]')?.dataset.wall : undefined;
      list.replaceChildren(
        ...current.walls.map((one) => {
          const open = one.id === current.open;
          const row = h(
            'button',
            { type: 'button', class: 'dc-wall-row-main', 'aria-current': open ? 'true' : null, 'data-wall': one.id, title: `Open ${one.name}` },
            h('span', { class: 'dc-wall-row-check', 'aria-hidden': 'true' }, open ? icon('check', 14) : null),
            h('span', { class: 'dc-wall-row-text' }, h('span', { class: 'dc-wall-row-name' }, one.name), h('span', { class: 'dc-wall-row-sub' }, countText(one))),
          );
          // The strip's own keys and drag, on the list: F2 renames, Alt and the arrows move, Shift+F10 opens the menu.
          let dragged = false;
          row.addEventListener('click', () => {
            if (dragged) return void (dragged = false);
            walls.switchTo(one.id);
            handle.close();
          });
          row.addEventListener('keydown', (event) => {
            const step = event.altKey && event.key === 'ArrowUp' ? -1 : event.altKey && event.key === 'ArrowDown' ? 1 : null;
            if (event.key === 'F2') renameInDialog(one.id);
            else if (step !== null) moveWall(one.id, step);
            else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) openMenu(row, menuFor(one.id, 'vertical'), (entry) => runEntry(one.id, entry));
            else return;
            event.preventDefault();
            event.stopPropagation();
          });
          let from: number | null = null;
          row.addEventListener('pointerdown', (event) => {
            if (event.button !== 0 || event.pointerType !== 'mouse' || busy || off() !== null) return;
            from = event.clientY;
            dragged = false;
            row.setPointerCapture(event.pointerId);
          });
          row.addEventListener('pointermove', (event) => {
            if (from === null || (!dragged && Math.abs(event.clientY - from) < 5)) return;
            dragged = true;
            const item = row.parentElement;
            if (item === null) return;
            item.dataset.dragging = 'true';
            item.style.transform = `translateY(${event.clientY - from}px)`;
          });
          const drop = (y: number | null): void => {
            const item = row.parentElement;
            from = null;
            if (item === null || !dragged) return;
            delete item.dataset.dragging;
            item.style.transform = '';
            if (y === null) return;
            const others = [...list.children].filter((child) => child !== item);
            const to = others.filter((child) => y > child.getBoundingClientRect().top + child.getBoundingClientRect().height / 2).length;
            const order = current.walls.map((wall_) => wall_.id).filter((id) => id !== one.id);
            order.splice(to, 0, one.id);
            if (order.some((id, index) => id !== current.walls[index]?.id)) reorderWalls(order);
          };
          row.addEventListener('pointerup', (event) => drop(event.clientY));
          row.addEventListener('pointercancel', () => drop(null));
          const more = h('button', { type: 'button', class: 'oc-sdk dc-iconbtn dc-wall-row-more', 'aria-label': `Actions for ${one.name}`, 'aria-haspopup': 'menu', title: `Actions for ${one.name}` }, icon('more', 16));
          more.disabled = busy;
          more.addEventListener('click', () => openMenu(more, menuFor(one.id, 'vertical'), (entry) => runEntry(one.id, entry)));
          return h('li', { class: 'dc-wall-row', 'data-open': open ? 'true' : 'false' }, row, more);
        }),
      );
      if (held !== undefined) list.querySelector<HTMLElement>(`[data-wall="${CSS.escape(held)}"]`)?.focus({ preventScroll: true });
    };
    sheet = { handle, paint };
    paint();
  };

  const addInDialog = (): void => {
    const current = view();
    if (current === null) return;
    askName({
      title: 'Add a wall',
      label: 'Name of the new wall',
      initial: '',
      confirm: 'Add wall',
      except: null,
      submit: (typed) => addWall(typed),
    });
  };

  const paintBusy = (): void => {
    strip?.setBusy(busy);
    select?.setBusy(busy);
    sheet?.paint();
  };

  // ---------------------------------------------------------------- the empty wall

  const emptyCard = h('div', { class: 'dc-wall-empty', role: 'status', hidden: true });
  const emptyText = h('p', { class: 'dc-wall-empty-text' });
  const emptyAsk = btn({
    label: ASK_FOR_SCREEN_LABEL,
    variant: 'outline',
    size: 'sm',
    onClick: () => {
      const current = view();
      const bar_ = askBarFor(wall);
      if (current === null || bar_ === undefined) return;
      bar_.setText(askForScreenText(openTab(current).name));
      bar_.focus();
    },
  });
  emptyCard.append(emptyText, emptyAsk.el);
  ctx.slots.overlay.append(emptyCard);

  const paint = (): void => {
    const current = view();
    if (current === null) return;
    // One wall: the page still has the strip (to add the second). The rail drops the select but keeps Manage, the only way to add
    // the second wall there; a phone only switches walls, so with one wall it has nothing to show.
    strip?.paint(current);
    panel?.setAttribute('aria-label', `Wall ${openTab(current).name}`);
    if (select !== null) {
      select.paint(current);
      select.showSelect(current.several);
      select.el.hidden = !current.several && !select.hasManage;
    }
    sheet?.paint();
    const tab = openTab(current);
    const showEmpty = current.several && tab.total === 0;
    emptyCard.hidden = !showEmpty;
    if (showEmpty) emptyText.textContent = emptyWallLine(tab.name);
  };
  scope.add(walls.onChange(paint));
  scope.add(ctx.onViewing(paint));
  paint();

  // ---------------------------------------------------------------- the open wall removed by someone else

  // The agent rewrote the arrangement and the open wall is gone: the first wall opens (walls-state.ts), and a quiet notice
  // says which wall went and which one shows now, so the jump is never silent. Not for the user's own delete or undo.
  const openNow = (): { id: string; name: string } | null => {
    const current = view();
    const tab = current?.walls.find((one) => one.id === current.open);
    return tab ? { id: tab.id, name: tab.name } : null;
  };
  let lastOpen = openNow();
  scope.add(
    walls.onChange(() => {
      const before = lastOpen;
      const now = openNow();
      lastOpen = now;
      if (disposed || before === null || now === null || before.id === now.id || busy || undoing) return;
      if (view()?.walls.some((one) => one.id === before.id)) return; // a switch: the wall is still there
      ctx.notices.setTransient('walls', banner({ tone: 'info', title: wallGoneSentence(before.name, now.name) }), WALL_GONE_NOTICE_MS);
    }),
  );

  // ---------------------------------------------------------------- Move to wall

  const selected = (): string[] => screensOfKeys(wall.arrange?.selection() ?? []);
  /** The walls these screens can go to, as a menu under `anchor`: the toolbar's Move to wall and a board's ⋯ open the same one. */
  const openMoveMenu = (anchor: HTMLElement, screens: string[]): void => {
    const current = view();
    if (current === null) return;
    const moving = movingScreens(ctx.detail().design, screens);
    const targets = moveTargets(current, moving);
    const entries: MenuEntry[] = targets.map((target) => ({ id: target.id, label: target.name, hint: target.count, ...(target.off !== null ? { disabled: true, reason: target.off } : {}) }));
    openMenu(anchor, entries, (id) => {
      const target = targets.find((one) => one.id === id);
      if (target === undefined) return;
      if (target.off !== null) return toast('info', target.off);
      moveScreens(screens, id);
    });
  };
  if (wall.arrange !== null && wall.arrange.editable) {
    scope.add(
      addToolbarExtra(wall.overlay, {
        id: 'move-to-wall',
        label: 'Move to wall',
        title: () => 'Move the selected screens to another wall',
        offReason: () => {
          const current = view();
          return current === null ? null : moveOffReason(current, selected().length, off());
        },
        press: (anchor) => openMoveMenu(anchor, selected()),
      }),
    );
    // The same, for one screen, from its board's ⋯ menu: no Shift+click first. Not there with one wall.
    registry.set(wall, {
      menuEntry: () => {
        const current = view();
        if (current === null || !current.several) return null;
        const reason = moveOffReason(current, 1, off());
        return { id: MOVE_TO_WALL_ENTRY, label: 'Move to wall…', ...(reason !== null ? { disabled: true, reason } : {}) };
      },
      open: (screen, anchor) => openMoveMenu(anchor, [screen]),
    });
    scope.add(() => registry.delete(wall));
  }

  return () => {
    disposed = true;
    scope.dispose();
    sheet?.handle.close();
    strip?.dispose();
    select?.dispose();
    emptyCard.remove();
    for (const name of ['role', 'aria-label', 'aria-labelledby', 'id']) panel?.removeAttribute(name);
  };
};

/** A view with no walls, for a check that runs before the first answer (never shown). */
const emptyView = (): WallsView => ({ resolution: { walls: [], home: 'main', wallOf: new Map(), hidden: new Set(), problems: [] }, walls: [], open: 'main', several: false });

/** Re-exported for the rail's ⋯ menu entry (`design-view.ts`). */
export { duplicateOffReason };
