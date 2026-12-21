// Item links on a whiteboard (WP-W5): the Link button in a selected item's toolbar, the small dialog that picks where
// the item goes, and the chip each linked item wears at its top right corner. A link on a whole item is stored as
// `#page:<id>`, `#item:<id>` or an http(s) address; the words and operations are in model/board/link-model.ts. A link on
// a range of text is made in the text editor (Ctrl/Cmd+K), not here.
//
// The chips are DOM in the view's layer, placed from the camera: one pass over the linked items per camera change
// (never per item per frame, no layout reads), only those on screen, at most 60, hidden below 35% zoom, nodes reused.
// Page titles, item text and addresses are agent-written: they reach the DOM through `textContent` only. A web address
// opens through the editor's confirm dialog (`host.openExternal`), never `window.open`.

import { copyLinkHref, indexBoard, type BoardIndex } from '../../shared/board/links.ts';
import type { BoardFile, BoardId, BoardItem } from '../../shared/board/schema.ts';
import { h, nextId } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { btn, openPopover, type PopoverHandle } from '../components/kit.ts';
import { host as hostCalls } from '../guest.ts';
import {
  BROKEN_CHIP,
  LINK_COPIED,
  LINK_COPY_FAILED,
  LINK_NOT_SAVED,
  LOCKED_REASON,
  NO_LINK_SENTENCE,
  brokenActions,
  chipCompact,
  chipCorner,
  chipPlan,
  chipsInView,
  chipsShown,
  currentRow,
  editorList,
  followOf,
  linkControl,
  linkOps,
  stepRow,
  unlinkOps,
  type ChipPlan,
  type ChipSpot,
  type LinkRow,
} from '../model/board/link-model.ts';
import type { ExtraControl } from './chrome/port.ts';
import type { OrganiseHost, OrganisePart } from './organise-host.ts';

export type LinksPart = OrganisePart & {
  /** Open the link dialog for an item, hung under `anchor` (the Link button; the board when absent). */
  edit: (itemId: BoardId, anchor?: HTMLElement) => void;
};

const isTyping = (target: EventTarget | null): boolean => target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select'));

export const mountLinks = (host: OrganiseHost): LinksPart => {
  const doc = host.stage.ownerDocument;
  // `layer` clips; `track` carries the camera's offset, so a pan is one style write on one element and the chips (placed in
  // board units times the zoom) are written only when they enter, leave or the zoom changes.
  const track = h('div', { class: 'dc-wb-link-track' });
  const layer = h('div', { class: 'dc-wb-link-layer', hidden: true }, track);
  host.view.domLayer.append(layer);

  // ---- the board's links, read once per change ----
  let seenBoard: BoardFile | null = null;
  let seenPage: BoardId | null = null;
  let seenIndex: BoardIndex | null = null;
  let linked: { id: BoardId; plan: ChipPlan }[] = [];
  const plans = new Map<BoardId, ChipPlan>();

  /** The board's id index, made again only when the board changed (the toolbar asks on every state change). */
  const indexNow = (): BoardIndex | null => {
    const board = host.board();
    if (board === null) {
      seenBoard = null;
      seenIndex = null;
      return null;
    }
    if (board !== seenBoard || seenIndex === null) {
      seenBoard = board;
      seenIndex = indexBoard(board);
      seenPage = null;
    }
    return seenIndex;
  };

  const rescan = (): void => {
    const index = indexNow();
    const page = host.pageId();
    if (index === null || page === null) {
      linked = [];
      plans.clear();
      seenPage = page;
      return;
    }
    if (page === seenPage) return;
    seenPage = page;
    linked = [];
    plans.clear();
    const items = host.board()?.pages.find((entry) => entry.id === page)?.items ?? [];
    let any = false;
    for (const item of items) {
      if (typeof item.link === 'string') {
        any = true;
        break;
      }
    }
    if (!any) return;
    for (const item of items) {
      if (typeof item.link !== 'string') continue;
      const plan = chipPlan(index, item.id, item.link, page);
      if (plan === null) continue;
      linked.push({ id: item.id, plan });
      plans.set(item.id, plan);
    }
  };

  // ---- following a link ----
  const copyText = (text: string): void => {
    void hostCalls.writeClipboard(text).then((ok) => {
      host.say(ok ? LINK_COPIED : LINK_COPY_FAILED, ok ? 'info' : 'warning', 'link-copy');
      host.announce(ok ? LINK_COPIED : LINK_COPY_FAILED);
    });
  };

  let brokenPop: PopoverHandle | null = null;
  const closeBroken = (restore: boolean): void => {
    const pop = brokenPop;
    brokenPop = null;
    pop?.close(restore);
  };

  const openBroken = (plan: ChipPlan, anchor: HTMLElement): void => {
    closeBroken(false);
    const pop = openPopover(host.popupHost(), anchor, { title: BROKEN_CHIP, onClose: () => void (brokenPop = null) });
    brokenPop = pop;
    pop.body.append(h('p', { class: 'dc-wb-link-note' }, plan.sentence ?? BROKEN_CHIP));
    for (const action of brokenActions(host.readOnly())) {
      const button = btn({
        label: action.label,
        variant: action.id === 'remove' ? 'outline' : 'ghost',
        onClick: () => {
          if (action.id === 'copy') {
            if (plan.copy !== null) copyText(plan.copy);
            closeBroken(true);
            return;
          }
          const board = host.board();
          const change = board === null ? null : unlinkOps(board, plan.id);
          if (change !== null && change.ok && change.ops.length > 0) host.commit(change.ops, change.label);
          closeBroken(false);
          host.focusBoard();
        },
      });
      button.el.dataset.action = `link-${action.id}`;
      pop.foot.append(button.el);
    }
    pop.reposition();
    pop.foot.querySelector('button')?.focus();
  };

  const follow = (plan: ChipPlan, anchor: HTMLElement | null): void => {
    const next = followOf(plan);
    if (next.type === 'goto') host.goTo(next.goTo);
    // Only a web address that is http or https ever reaches the browser; the editor asks first.
    else if (next.type === 'open' && /^https?:\/\//i.test(next.url)) host.openExternal(next.url);
    else if (next.type === 'broken') openBroken(plan, anchor ?? host.view.element);
  };

  // ---- the chips ----
  const nodes = new Map<BoardId, HTMLButtonElement>();
  let frame = 0;
  let size = { w: Number.POSITIVE_INFINITY, h: Number.POSITIVE_INFINITY };
  const watch = typeof ResizeObserver === 'function' ? new ResizeObserver((entries) => {
    const box = entries[0]?.contentRect;
    if (box !== undefined && box.width > 0 && box.height > 0) {
      size = { w: box.width, h: box.height };
      schedule();
    }
  }) : null;
  watch?.observe(host.view.element);

  const chipNode = (id: BoardId): HTMLButtonElement => {
    const node = h('button', { type: 'button', class: 'dc-wb-link-chip', 'data-item': id });
    node.append(h('span', { class: 'dc-wb-link-chip-icon', 'aria-hidden': 'true' }), h('span', { class: 'dc-wb-link-chip-text' }));
    // The board below listens for presses: a press on a chip is not a gesture on the board.
    node.addEventListener('pointerdown', (event) => event.stopPropagation());
    node.addEventListener('dblclick', (event) => event.stopPropagation());
    node.addEventListener('click', (event) => {
      event.stopPropagation();
      const plan = plans.get(id);
      if (plan !== undefined) follow(plan, node);
    });
    // Tab on the board steps item to item and Alt+Enter follows the selected item's link; a chip is reached by pointer or
    // a screen reader's cursor, and never traps the Tab order.
    node.tabIndex = -1;
    return node;
  };

  const decorate = (node: HTMLButtonElement, plan: ChipPlan, compact: boolean): void => {
    const glyph = plan.state === 'broken' ? 'unlink' : plan.state === 'external' ? 'external' : 'link';
    if (node.dataset.glyph !== glyph) {
      node.dataset.glyph = glyph;
      node.firstElementChild?.replaceChildren(icon(glyph, 14));
    }
    const text = node.lastElementChild;
    if (text !== null && text.textContent !== plan.label) text.textContent = plan.label;
    if (node.dataset.state !== plan.state) node.dataset.state = plan.state;
    const mode = compact ? 'true' : 'false';
    if (node.dataset.compact !== mode) node.dataset.compact = mode;
    if (node.getAttribute('aria-label') !== plan.aria) {
      node.setAttribute('aria-label', plan.aria);
      node.title = plan.aria;
    }
  };

  const paintChips = (): void => {
    frame = 0;
    const camera = host.view.camera();
    if (linked.length === 0 || !chipsShown(camera.scale)) {
      layer.hidden = true;
      return;
    }
    layer.hidden = false;
    const offset = `translate(${Math.round(camera.x * 10) / 10}px, ${Math.round(camera.y * 10) / 10}px)`;
    if (track.style.transform !== offset) track.style.transform = offset;
    const spots: ChipSpot[] = [];
    for (const entry of linked) {
      const box = host.view.itemFrame(entry.id);
      if (box === undefined) continue;
      const at = host.view.toScreen(chipCorner(box));
      spots.push({ id: entry.id, x: at.x, y: at.y, width: box.w * camera.scale });
    }
    const shown = chipsInView(spots, size, new Set(host.selection()));
    const keep = new Set(shown.map((spot) => spot.id));
    for (const [id, node] of nodes) {
      if (keep.has(id)) continue;
      // A chip that has focus keeps its node until focus moves on, so a pan never drops the keyboard's place.
      if (doc.activeElement === node) continue;
      node.remove();
      nodes.delete(id);
    }
    for (const spot of shown) {
      const plan = plans.get(spot.id);
      if (plan === undefined) continue;
      let node = nodes.get(spot.id);
      if (node === undefined) {
        node = chipNode(spot.id);
        nodes.set(spot.id, node);
        track.append(node);
      }
      decorate(node, plan, chipCompact(spot.width));
      // Where the chip sits inside the track: the screen spot less the camera's offset (board units times the zoom).
      const spot2d = `translate(${Math.round((spot.x - camera.x) * 10) / 10}px, ${Math.round((spot.y - camera.y) * 10) / 10}px)`;
      if (node.style.transform !== spot2d) node.style.transform = spot2d;
    }
  };

  function schedule(): void {
    if (frame !== 0) return;
    frame = requestAnimationFrame(paintChips);
  }

  // ---- the dialog ----
  let editor: PopoverHandle | null = null;
  let editorItem: BoardId | null = null;
  let refresh: (() => void) | null = null;

  /** Focus goes back to the Link button (the toolbar draws it again after a change, so find it by its key). */
  const backToButton = (anchor: HTMLElement): void => {
    const find = (): HTMLElement | null => (anchor.isConnected ? anchor : host.stage.querySelector<HTMLElement>('[data-key="link"]'));
    const focus = (): boolean => {
      const target = find();
      if (target === null) return false;
      target.focus({ preventScroll: true });
      return doc.activeElement === target;
    };
    if (!focus()) requestAnimationFrame(() => void (focus() || host.focusBoard()));
  };

  const closeEditor = (restore: boolean): void => {
    const pop = editor;
    editor = null;
    editorItem = null;
    refresh = null;
    pop?.close(restore);
  };

  const edit = (itemId: BoardId, anchorNode?: HTMLElement): void => {
    const board = host.board();
    if (board === null || host.readOnly()) return;
    const index = indexNow();
    const entry = index?.items.get(itemId);
    if (entry === undefined) return;
    if (entry.item.lock === true) {
      host.say(LOCKED_REASON, 'info', 'link-locked');
      return;
    }
    closeBroken(false);
    closeEditor(false);
    const anchor = anchorNode ?? host.view.element;
    const had = typeof entry.item.link === 'string' && chipPlan(index as BoardIndex, itemId, entry.item.link, host.pageId()) !== null;
    const current = typeof entry.item.link === 'string' ? entry.item.link : null;

    const pop = openPopover(host.popupHost(), anchor, { title: 'Link', onClose: () => void (editor === pop && ((editor = null), (editorItem = null), (refresh = null))) });
    editor = pop;
    editorItem = itemId;

    const uid = nextId('dc-wb-link');
    const listId = `${uid}-list`;
    const errorId = `${uid}-error`;
    const input = h('input', {
      type: 'text',
      class: 'oc-sdk oc-sdk-input dc-wb-link-input',
      id: `${uid}-input`,
      role: 'combobox',
      'aria-label': 'Link to a page, an item or a web address',
      'aria-autocomplete': 'list',
      'aria-expanded': 'true',
      'aria-controls': listId,
      'aria-describedby': errorId,
      placeholder: 'Search, or paste a web address',
      autocomplete: 'off',
      spellcheck: 'false',
      maxlength: '2200',
    });
    const list = h('ul', { class: 'dc-wb-link-list', id: listId, role: 'listbox', 'aria-label': 'Pages and items' });
    const hint = h('p', { class: 'dc-wb-link-hint', hidden: true });
    const error = h('p', { class: 'dc-wb-link-error', id: errorId, role: 'alert', hidden: true });

    let rows: LinkRow[] = [];
    let active = -1;
    let touched = false;

    const save = btn({ label: 'Save', variant: 'default', emphasis: 'primary', onClick: () => submit() });
    const remove = btn({ label: 'Remove link', variant: 'ghost', onClick: () => takeOff() });
    remove.el.classList.add('dc-wb-link-remove');
    remove.el.dataset.action = 'link-remove';
    save.el.dataset.action = 'link-save';

    const showError = (message: string | null): void => {
      error.hidden = message === null;
      error.textContent = message ?? '';
      if (message === null) input.removeAttribute('aria-invalid');
      else input.setAttribute('aria-invalid', 'true');
      pop.reposition();
    };

    const draw = (keepKey: string | null): void => {
      const result = editorList(host.board(), itemId, input.value);
      rows = result.rows;
      if (rows.length === 0) active = -1;
      else {
        const kept = keepKey === null ? -1 : rows.findIndex((row) => row.key === keepKey);
        active = kept >= 0 ? kept : input.value.trim() === '' ? Math.max(0, currentRow(rows, current)) : 0;
      }
      list.replaceChildren(
        ...rows.map((row, at) => {
          const node = h(
            'li',
            { class: 'dc-wb-link-row', role: 'option', id: `${uid}-row-${at}`, 'aria-selected': String(at === active), 'data-kind': row.kind, 'data-active': String(at === active), 'data-current': String(row.href === current), 'aria-label': row.name },
            h('span', { class: 'dc-wb-link-row-icon', 'aria-hidden': 'true' }, icon(row.kind === 'url' ? 'external' : row.kind === 'page' ? 'page' : 'link', 14)),
            h('span', { class: 'dc-wb-link-row-text' }, h('span', { class: 'dc-wb-link-row-label' }, row.label), h('span', { class: 'dc-wb-link-row-where' }, row.where)),
          );
          node.addEventListener('pointermove', () => {
            if (active !== at) setActive(at);
          });
          node.addEventListener('click', () => void choose(row));
          // The list keeps focus in the field: a press on a row must not blur it before the click lands.
          node.addEventListener('pointerdown', (event) => event.preventDefault());
          return node;
        }),
      );
      list.hidden = rows.length === 0;
      input.setAttribute('aria-expanded', String(rows.length > 0));
      if (active >= 0) input.setAttribute('aria-activedescendant', `${uid}-row-${active}`);
      else input.removeAttribute('aria-activedescendant');
      hint.hidden = result.hint === null;
      hint.textContent = result.hint ?? '';
      const early = touched || (result.error !== null && !/^https?:/i.test(input.value.trim()));
      showError(result.error !== null && early ? result.error : null);
      save.set({ disabled: rows.length === 0, title: rows.length === 0 ? 'Pick a page or item, or type a web address.' : '' });
      pop.reposition();
    };

    const setActive = (at: number): void => {
      active = at;
      for (const [n, node] of [...list.children].entries()) {
        node.setAttribute('aria-selected', String(n === at));
        (node as HTMLElement).dataset.active = String(n === at);
      }
      if (at >= 0) {
        input.setAttribute('aria-activedescendant', `${uid}-row-${at}`);
        (list.children[at] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' });
      } else input.removeAttribute('aria-activedescendant');
    };

    const done = (said: string): void => {
      closeEditor(false);
      host.announce(said);
      backToButton(anchor);
    };

    const choose = (row: LinkRow): void => {
      const now = host.board();
      if (now === null) return;
      if (row.href === current) {
        done('Link not changed.');
        return;
      }
      const change = linkOps(now, itemId, row.href, had);
      if (!change.ok) {
        showError(change.message);
        input.focus({ preventScroll: true });
        return;
      }
      if (change.ops.length > 0 && !host.commit(change.ops, change.label)) {
        showError(LINK_NOT_SAVED);
        input.focus({ preventScroll: true });
        return;
      }
      done(`Linked to ${row.name}.`);
    };

    const submit = (): void => {
      touched = true;
      const row = rows[active];
      if (row === undefined) {
        draw(null);
        input.focus({ preventScroll: true });
        return;
      }
      choose(row);
    };

    const takeOff = (): void => {
      const now = host.board();
      const change = now === null ? null : unlinkOps(now, itemId);
      if (change === null || !change.ok) {
        showError(change === null ? LINK_NOT_SAVED : change.message);
        return;
      }
      if (change.ops.length > 0 && !host.commit(change.ops, change.label)) {
        showError(LINK_NOT_SAVED);
        return;
      }
      done('Link removed.');
    };

    input.addEventListener('input', () => {
      touched = false;
      draw(null);
    });
    input.addEventListener('keydown', (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (rows.length > 0) setActive(stepRow(rows.length, active, event.key));
      } else if (event.key === 'Enter' && !event.altKey) {
        event.preventDefault();
        submit();
      }
    });

    const currentLine = ((): HTMLElement | null => {
      if (!had) return null;
      const plan = chipPlan(index as BoardIndex, itemId, current, host.pageId());
      if (plan === null) return null;
      return h('p', { class: 'dc-wb-link-current', 'data-state': plan.state }, plan.state === 'broken' ? `${BROKEN_CHIP}. ${plan.sentence ?? ''}`.trim() : `Linked to ${plan.where}`);
    })();

    pop.body.append(
      h('div', { class: 'dc-wb-link' }, currentLine, h('label', { class: 'dc-wb-link-field', for: `${uid}-input` }, h('span', { class: 'dc-wb-link-label' }, 'Link to'), input), error, list, hint),
    );
    if (had) pop.foot.append(remove.el);
    pop.foot.append(save.el);
    draw(null);
    refresh = () => {
      // The board changed under the dialog: the item is gone (close) or the list is read again.
      if (indexNow()?.items.has(itemId) !== true) closeEditor(false);
      else draw(rows[active]?.key ?? null);
    };
    input.focus({ preventScroll: true });
  };

  // ---- the toolbar button ----
  const controls = (items: readonly BoardItem[]): ExtraControl[] => {
    if (host.readOnly()) return [];
    const control = linkControl(items, indexNow(), host.pageId());
    if (control === null) return [];
    return [
      {
        key: 'link',
        text: 'Link',
        aria: control.aria,
        title: control.title,
        icon: 'link',
        popup: 'dialog',
        pressed: control.pressed,
        disabled: control.disabled,
        run: (anchor) => {
          if (editor !== null && editorItem === control.itemId) {
            closeEditor(true);
            return;
          }
          edit(control.itemId, anchor);
        },
      },
    ];
  };

  // ---- keys ----
  const selectedOne = (): BoardId | null => {
    const ids = host.selection();
    return ids.length === 1 ? (ids[0] ?? null) : null;
  };

  const key = (event: KeyboardEvent): boolean => {
    if (event.isComposing || isTyping(event.target)) return false;
    // Alt+Enter: go where the selected item's link goes (the click alternative for the chip).
    if (event.key === 'Enter' && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      const id = selectedOne();
      if (id === null) return false;
      const plan = plans.get(id);
      if (plan === undefined) {
        host.say(NO_LINK_SENTENCE, 'info', 'link-none');
        return true;
      }
      follow(plan, nodes.get(id) ?? null);
      return true;
    }
    // Alt+Ctrl/Cmd+L: copy a link to the selected item. Several items: nothing.
    if (event.code === 'KeyL' && event.altKey && (event.ctrlKey || event.metaKey) && !event.shiftKey) {
      const id = selectedOne();
      if (id === null) return false;
      copyText(copyLinkHref('item', id));
      return true;
    }
    return false;
  };

  return {
    update: () => {
      rescan();
      refresh?.();
      schedule();
    },
    follow: schedule,
    controls,
    key,
    edit,
    dispose: () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      frame = 0;
      watch?.disconnect();
      closeBroken(false);
      closeEditor(false);
      layer.remove();
      nodes.clear();
    },
  };
};
