// Controls the SDK kit has no mount function for — icon buttons, buttons with a leading icon,
// icon-triggered menus, sheets and confirm dialogs — built from the kit's own classes
// (`oc-sdk-btn`, `oc-sdk-popup`, `oc-sdk-option`) so they look and focus like the kit's.

import { mountBanner, mountSpinner, moveListSelection, navigationKey, type BannerProps, type BannerTone, type ButtonSize, type ButtonVariant } from '@openchamber/sdk/ui';

import { menuRowState, type MenuRowState } from '../model/menu-model.ts';
import { append, createScope, errorText, h, nextId, replace, type Child } from './dom.ts';
import { icon, type IconName } from './icons.ts';
import { boxOf, enterMotion, leaveMotion, openingFrom, settleMotion, swipeToClose } from './motion.ts';
import { takeTap } from './tap-away.ts';

// ---------------------------------------------------------------- buttons

export type BtnOptions = {
  label: string;
  onClick: (event: MouseEvent) => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  chevron?: boolean;
  title?: string;
  disabled?: boolean;
  loading?: boolean;
  pressed?: boolean;
  /** `primary`: the one filled action of a view (`data-emphasis` on the kit button; styles.css). */
  emphasis?: 'primary';
};

export type BtnHandle = { el: HTMLButtonElement; set: (next: Partial<Pick<BtnOptions, 'label' | 'icon' | 'disabled' | 'loading' | 'pressed' | 'title'>>) => void };

export const btn = (options: BtnOptions): BtnHandle => {
  const state = { ...options };
  const el = h('button', { type: 'button', class: 'oc-sdk oc-sdk-btn', 'data-variant': options.variant ?? 'outline', 'data-size': options.size ?? 'sm' });
  if (options.emphasis) el.dataset.emphasis = options.emphasis;
  const label = h('span', { class: 'dc-btn-label' });
  const ring = h('span', { class: 'oc-sdk-spinner-ring', 'aria-hidden': 'true' });
  let glyph: SVGElement | null = options.icon ? icon(options.icon, 14) : null;
  let glyphName = options.icon;
  let widthHeld = false;
  const paint = (): void => {
    // A button keeps the width it had when it got busy, whatever its label says while it works.
    if (state.loading && el.dataset.loading !== 'true' && el.isConnected) {
      el.style.minWidth = `${el.offsetWidth}px`;
      widthHeld = true;
    } else if (!state.loading && widthHeld) {
      el.style.minWidth = '';
      widthHeld = false;
    }
    if (state.icon !== glyphName) {
      const next = state.icon ? icon(state.icon, 14) : null;
      if (glyph && next) glyph.replaceWith(next);
      else if (glyph) glyph.remove();
      else if (next) label.before(next);
      glyph = next;
      glyphName = state.icon;
    }
    label.textContent = state.label;
    el.disabled = Boolean(state.disabled) || Boolean(state.loading);
    el.dataset.loading = state.loading ? 'true' : 'false';
    el.setAttribute('aria-busy', state.loading ? 'true' : 'false');
    if (state.pressed !== undefined) el.setAttribute('aria-pressed', String(state.pressed));
    if (state.title) el.title = state.title;
    else el.removeAttribute('title');
    ring.hidden = !state.loading;
    // The ring takes the icon's place; with no icon it sits over the label, which keeps its room and its name.
    glyph?.toggleAttribute('data-dc-busy-hidden', Boolean(state.loading));
    el.toggleAttribute('data-ring-over', Boolean(state.loading) && glyph === null);
  };
  append(el, ring, glyph, label, options.chevron ? icon('chevron', 14) : null);
  el.addEventListener('click', (event) => {
    if (!state.disabled && !state.loading) state.onClick(event);
  });
  paint();
  return {
    el,
    set: (next) => {
      Object.assign(state, next);
      paint();
    },
  };
};

export type IconBtnOptions = { icon: IconName; label: string; onClick: (event: MouseEvent) => void; pressed?: boolean; size?: 'sm' | 'md'; disabled?: boolean };

/** A square, label-less button: the label is its accessible name and tooltip. */
export const iconBtn = (options: IconBtnOptions): HTMLButtonElement => {
  const el = h('button', { type: 'button', class: 'oc-sdk dc-iconbtn', 'data-size': options.size ?? 'md', 'aria-label': options.label, title: options.label, disabled: options.disabled });
  if (options.pressed !== undefined) el.setAttribute('aria-pressed', String(options.pressed));
  el.append(icon(options.icon, options.size === 'sm' ? 14 : 16));
  el.addEventListener('click', options.onClick);
  return el;
};

/**
 * Names a mounted select's trigger "<name>: <choice>" (and tooltips it). The kit's caption alone
 * would read just the field name; with the caption shown inline the trigger still says both.
 */
export const nameSelect = (host: HTMLElement, name: string, choice: string): void => {
  const trigger = host.querySelector('button');
  if (!trigger) return;
  trigger.removeAttribute('aria-labelledby');
  trigger.setAttribute('aria-label', `${name}: ${choice}`);
  trigger.title = `${name}: ${choice}`;
};

// ---------------------------------------------------------------- menus

export type MenuEntry =
  | {
      id: string;
      label: string;
      hint?: string;
      destructive?: boolean;
      disabled?: boolean;
      /** A choice that is on or off: drawn with a tick while on. */
      checked?: boolean;
      /**
       * With `disabled`: why, as a second muted line inside the option. The row stays reachable by the arrow keys
       * and does nothing on Enter, Space or click (`model/menu-model.ts`). Without a reason a disabled row is native and skipped.
       */
      reason?: string;
      /** A disabled row without a reason of its own that the menu's foot note explains (`MenuNotes.foot`). */
      explainedBy?: 'foot';
    }
  | { separator: true };

/** Muted, non-interactive lines at the top and the bottom of a menu. */
export type MenuNotes = {
  /** A muted line naming what the menu is about, for a menu that opens by itself (a paste). */
  title?: string;
  /** The top line, in the warning tone: the agent is working on this design, so a hand edit may be written over. */
  lead?: string;
  /** The bottom line: one sentence that explains several disabled rows (the screen cap). */
  foot?: string;
};

type ActionEntry = Extract<MenuEntry, { id: string }>;
const actionsOf = (items: readonly MenuEntry[]): ActionEntry[] => items.filter((item): item is ActionEntry => 'id' in item);

/** The least a menu is squeezed to in a very short window: about two rows, so there is always something to read and scroll. */
const MENU_MIN_HEIGHT = 96;

let openMenuClose: (() => void) | null = null;

/**
 * Opens a menu under `anchor`. Returns its closer. One menu at a time. `onDismiss` runs when it closes with nothing
 * picked (Escape, Tab, a press outside, the window resized or left, another menu, the closer).
 */
export const openMenu = (anchor: HTMLElement, items: readonly MenuEntry[], onSelect: (id: string) => void, notes: MenuNotes = {}, onDismiss?: () => void): (() => void) => {
  openMenuClose?.();
  settleMotion('menu');
  const uid = nextId('dc-menu');
  const popup = h('div', { class: 'oc-sdk oc-sdk-popup dc-popup', role: 'menu', tabindex: '-1', 'aria-label': anchor.getAttribute('aria-label') ?? undefined });
  let activeId: string | null = null;
  const rows = new Map<string, HTMLButtonElement>();
  const states = new Map<string, MenuRowState>();
  const ids = { foot: notes.foot ? `${uid}-foot` : null };

  const setActive = (id: string | null): void => {
    activeId = id;
    for (const [rowId, row] of rows) row.dataset.active = rowId === id ? 'true' : 'false';
    const row = id ? rows.get(id) : undefined;
    if (row) {
      popup.setAttribute('aria-activedescendant', row.id);
      row.scrollIntoView({ block: 'nearest' });
    } else popup.removeAttribute('aria-activedescendant');
  };

  let closed = false;
  let picked = false;
  let resized = false;
  const close = (restoreFocus = true): void => {
    if (closed) return;
    closed = true;
    document.removeEventListener('pointerdown', onOutside, true);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('blur', onWindowGone);
    // A resize moves the trigger: the menu goes at once rather than shrinking where it no longer belongs.
    if (resized) popup.remove();
    else leaveMotion(popup, 'menu', { trigger: boxOf(anchor) });
    anchor.setAttribute('aria-expanded', 'false');
    if (openMenuClose === close) openMenuClose = null;
    if (restoreFocus) anchor.focus();
    if (!picked) onDismiss?.();
  };
  const onWindowGone = (): void => close(false);
  const onResize = (): void => {
    resized = true;
    close(false);
  };
  const onOutside = (event: PointerEvent): void => {
    if (event.target instanceof Node && (popup.contains(event.target) || anchor.contains(event.target))) return;
    takeTap(event);
    close(false);
  };
  const pick = (id: string): void => {
    // A row that explains why it is off does nothing and leaves the menu open.
    if (states.get(id)?.inert) return;
    picked = true;
    close();
    onSelect(id);
  };

  const note = (kind: 'lead' | 'foot', text: string): HTMLElement =>
    h('div', { class: 'dc-menu-note', role: 'presentation', 'data-kind': kind, 'data-tone': kind === 'lead' ? 'warning' : null, id: `${uid}-${kind}` }, text);
  if (notes.title) popup.append(h('div', { class: 'dc-menu-note', role: 'presentation', 'data-kind': 'title', id: `${uid}-title` }, notes.title));
  if (notes.lead) popup.append(note('lead', notes.lead), h('div', { class: 'oc-sdk-separator', 'data-labeled': 'false' }));

  for (const item of items) {
    if (!('id' in item)) {
      popup.append(h('div', { class: 'oc-sdk-separator', 'data-labeled': 'false' }));
      continue;
    }
    const state = menuRowState(item, { reason: `${uid}-${item.id}-reason`, foot: ids.foot });
    states.set(item.id, state);
    const row = h(
      'button',
      {
        type: 'button',
        role: item.checked === undefined ? 'menuitem' : 'menuitemcheckbox',
        'aria-checked': item.checked === undefined ? null : String(item.checked),
        tabindex: '-1',
        id: `${uid}-${item.id}`,
        class: 'oc-sdk-option',
        'data-destructive': item.destructive ? 'true' : 'false',
        'data-reason': state.showsReason ? 'true' : null,
        'aria-disabled': state.inert ? 'true' : null,
        'aria-describedby': state.describedBy,
        disabled: state.nativeDisabled,
      },
      h('span', { class: 'oc-sdk-option-label' }, item.label),
      item.checked ? h('span', { class: 'dc-menu-tick', 'aria-hidden': 'true' }, icon('check', 14)) : null,
      item.hint ? h('span', { class: 'oc-sdk-option-hint' }, item.hint) : null,
      state.showsReason ? h('span', { class: 'dc-menu-reason', id: `${uid}-${item.id}-reason` }, item.reason) : null,
    );
    row.addEventListener('pointerenter', () => setActive(item.id));
    row.addEventListener('click', () => pick(item.id));
    rows.set(item.id, row);
    popup.append(row);
  }
  if (notes.foot) popup.append(h('div', { class: 'oc-sdk-separator', 'data-labeled': 'false' }), note('foot', notes.foot));
  const describedBy = [notes.title ? `${uid}-title` : null, notes.lead ? `${uid}-lead` : null, notes.foot ? `${uid}-foot` : null].filter((id): id is string => id !== null);
  if (describedBy.length > 0) popup.setAttribute('aria-describedby', describedBy.join(' '));

  /** The SDK skips `disabled` items: a row with a reason is reachable, so it goes in as enabled. */
  const navItems = (): { id: string; disabled: boolean }[] => actionsOf(items).map((item) => ({ id: item.id, disabled: states.get(item.id)?.navDisabled ?? false }));

  popup.addEventListener('keydown', (event) => {
    const step = navigationKey(event);
    if (step) {
      event.preventDefault();
      setActive(moveListSelection(navItems(), activeId, step));
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (activeId) pick(activeId);
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      close();
    }
  });

  // Full screen paints only the full-screen element: a menu opened from inside it goes in it.
  const full = anchor.ownerDocument.fullscreenElement;
  (full?.contains(anchor) ? full : document.body).append(popup);
  const rect = anchor.getBoundingClientRect();
  popup.style.minWidth = `${Math.max(176, Math.round(rect.width))}px`;
  popup.style.left = `${Math.round(rect.left)}px`;
  popup.style.top = `${Math.round(rect.bottom + 4)}px`;
  const below = window.innerHeight - rect.bottom - 8;
  // A list longer than the kit's height cap shows in full when the window has room for it on either side, so its last
  // row is never cut off; with less room it takes all there is and scrolls.
  const room = Math.max(below, rect.top - 8) - 4;
  const whole = popup.scrollHeight + (popup.offsetHeight - popup.clientHeight);
  const fits = Math.round(Math.min(whole, room));
  // Cut short by the kit's cap with room to spare: it grows into the room.
  if (whole > popup.offsetHeight && popup.offsetHeight <= fits) popup.style.maxHeight = `${fits}px`;
  // A window shorter than the whole menu (a phone held sideways), or the kit's cap being more than is left: the menu takes
  // the room there is and scrolls inside its own box, never past the window's edge (the last tools of More tools).
  else if (whole > room) popup.style.maxHeight = `${Math.max(MENU_MIN_HEIGHT, Math.round(room))}px`;
  const height = popup.offsetHeight;
  if (height > below && rect.top - 8 > below) popup.style.top = `${Math.max(8, Math.round(rect.top - 4 - height))}px`;
  const overflow = rect.left + popup.offsetWidth - window.innerWidth + 8;
  if (overflow > 0) popup.style.left = `${Math.max(8, Math.round(rect.left - overflow))}px`;

  enterMotion(popup, 'menu', boxOf(anchor));
  document.addEventListener('pointerdown', onOutside, true);
  window.addEventListener('resize', onResize);
  window.addEventListener('blur', onWindowGone);
  anchor.setAttribute('aria-haspopup', 'menu');
  anchor.setAttribute('aria-expanded', 'true');
  openMenuClose = close;
  // The first live row is the starting point; when every row is off, the first that says why (so something is read out).
  setActive((actionsOf(items).find((item) => !item.disabled) ?? actionsOf(items).find((item) => states.get(item.id)?.showsReason))?.id ?? null);
  popup.focus();
  return close;
};

/**
 * Attach a menu to a trigger: click toggles. `items` (and `notes`) are read at open time so they can depend on
 * current state.
 */
export const attachMenu = (trigger: HTMLElement, items: () => readonly MenuEntry[], onSelect: (id: string) => void, notes?: () => MenuNotes): void => {
  let close: (() => void) | null = null;
  trigger.addEventListener('click', () => {
    if (trigger.getAttribute('aria-expanded') === 'true') {
      close?.();
      close = null;
      return;
    }
    close = openMenu(trigger, items(), onSelect, notes?.());
  });
};

// ---------------------------------------------------------------- banners and loading rows

/** Mounts a kit banner into a fresh wrapper and returns the wrapper with its handle. */
export const banner = (props: BannerProps): HTMLElement => {
  const wrap = h('div', { class: 'dc-banner' });
  mountBanner(wrap, props);
  return wrap;
};

/**
 * A kit banner whose action slot holds our own buttons (the kit offers one action; some banners
 * need two). Returns the banner's nodes for the caller to place in its own wrapper.
 */
export const bannerWithActions = (tone: BannerTone, title: string, body: Child[], actions: HTMLElement[]): HTMLElement[] => {
  const holder = h('div');
  mountBanner(holder, { tone, title, body: ' ' });
  const bodyEl = holder.querySelector<HTMLElement>('.oc-sdk-banner-body');
  if (bodyEl) {
    replace(bodyEl, ...body);
    bodyEl.hidden = body.length === 0;
  }
  const slot = holder.querySelector<HTMLElement>('.oc-sdk-banner-action');
  if (slot) {
    slot.hidden = false;
    slot.replaceChildren(h('div', { class: 'dc-row-actions' }, ...actions));
  }
  return [...holder.childNodes].filter((node): node is HTMLElement => node instanceof HTMLElement);
};

export const loadingRow = (label: string): HTMLElement => {
  const wrap = h('div', { class: 'dc-loading' });
  mountSpinner(wrap, { label });
  return wrap;
};

// ---------------------------------------------------------------- sheets and dialogs

/**
 * `dock` and `bottom` are non-modal: no scrim, no focus trap, the wall behind stays usable. `bottom` is the rail's
 * Tweaks sheet, pinned to the bottom of its host and at most half as tall (styles.css), so the wall shows live above it.
 */
export type SheetVariant = 'full' | 'side' | 'dialog' | 'dock' | 'bottom';

export type SheetOptions = {
  title: string;
  variant: SheetVariant;
  onClose?: () => void;
  subtitle?: string;
  /** A press beside the sheet leaves it open while this is true (words typed in it and not yet applied). */
  keep?: () => boolean;
  /** A sheet that sits in the layout (the rail's drawer under the wall): its place goes when it closes, as the page's dock's does. */
  docked?: boolean;
};

export type SheetHandle = {
  el: HTMLElement;
  body: HTMLElement;
  foot: HTMLElement;
  setTitle: (title: string) => void;
  close: () => void;
  /** For work that fires no `input` or `change` (a file dropped or pasted in): the dialog now stays like an edited one. */
  markEdited: () => void;
};

type ModalEntry = { panel: HTMLElement; dismiss: () => void };
const modalStack: ModalEntry[] = [];
let modalKeysInstalled = false;

/** One document-level handler for the top-most modal sheet: Escape closes it, Tab stays inside it, wherever focus is. */
const installModalKeys = (): void => {
  if (modalKeysInstalled) return;
  modalKeysInstalled = true;
  document.addEventListener('keydown', (event) => {
    const top = modalStack[modalStack.length - 1];
    if (!top || event.defaultPrevented) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      top.dismiss();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = Array.from(top.panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((node) => node.offsetParent !== null);
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    const active = document.activeElement;
    if (!(active instanceof Node) || !top.panel.contains(active)) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  });
};

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Docks whose sheet closed in the task that is running. */
const emptied = new WeakSet<HTMLElement>();

/**
 * A panel over (`full`, `side`, `dialog`, `bottom`) or inside (`dock`) `host`. Modal variants trap Tab, close on
 * Escape and on a scrim click (a `dialog` only while nothing in it has been edited, and no sheet while its `keep` says
 * it holds typed words), and give focus back to what
 * opened them; the non-modal ones (`dock`, `bottom`) close on Escape while focus is inside, and their opener gives
 * focus back itself.
 */
export const openSheet = (host: HTMLElement, options: SheetOptions): SheetHandle => {
  const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  // What it grows out of, measured before the sheet changes the layout around that control.
  const from = openingFrom(document);
  settleMotion('sheet');
  // Opened from a menu: the menu's closing copy sits above the sheet, so it goes now instead of fading over it.
  settleMotion('menu');
  const titleId = nextId('dc-sheet-title');
  const modal = options.variant !== 'dock' && options.variant !== 'bottom';
  const title = h('h2', { class: 'dc-sheet-title', id: titleId }, options.title);
  const close = h('button', { type: 'button', class: 'oc-sdk dc-iconbtn', 'aria-label': `Close ${options.title.toLowerCase()}`, title: 'Close' }, icon('close', 16));
  const body = h('div', { class: 'dc-sheet-body' });
  const foot = h('div', { class: 'dc-sheet-foot' });
  const panel = h(
    'section',
    { class: 'dc-sheet-panel', role: modal ? 'dialog' : 'region', 'aria-modal': modal ? 'true' : null, 'aria-labelledby': titleId, tabindex: '-1' },
    h('header', { class: 'dc-sheet-head' }, h('div', { class: 'dc-sheet-heading' }, title, options.subtitle ? h('p', { class: 'dc-sheet-sub' }, options.subtitle) : null), close),
    body,
    foot,
  );
  const scrim = modal && options.variant !== 'full' ? h('div', { class: 'dc-sheet-scrim' }) : null;
  const el = h('div', { class: 'dc-sheet', 'data-variant': options.variant, 'data-docked': options.docked === true ? 'true' : null }, scrim, panel);

  const scope = createScope();
  // A dock emptied in this same task is being refilled: the next drawer takes the old one's place without sliding in.
  const inLayout = options.variant === 'dock' || options.docked === true;
  const refills = inLayout && emptied.has(host);
  let closed = false;
  let swiped = false;
  const dismiss = (): void => {
    if (closed) return;
    closed = true;
    scope.dispose();
    if (inLayout) {
      emptied.add(host);
      queueMicrotask(() => emptied.delete(host));
    }
    // A docked drawer is not modal, but the focus that was in it still goes back to what opened it.
    const held = options.docked === true && el.contains(document.activeElement);
    leaveMotion(el, 'sheet', { target: panel, trigger: boxOf(from.element), lift: inLayout, swiped });
    options.onClose?.();
    if (modal || held) returnFocus?.focus();
  };
  close.addEventListener('click', dismiss);
  // What a dialog holds is lost when it closes, and a quick flick or a tap beside it is easy to make by accident.
  let touched = false;
  const touch = (): void => void (touched = true);
  body.addEventListener('input', touch);
  body.addEventListener('change', touch);
  const head = panel.querySelector<HTMLElement>('.dc-sheet-head');
  if (head) {
    swipeToClose(head, panel, {
      // Only the sheets that sit on the bottom edge: a caller marks its phone dialog `data-compact` after opening.
      // A dialog stops being one of them once something in it has been edited.
      enabled: () => options.variant === 'bottom' || (options.variant === 'dialog' && el.dataset.compact === 'true' && !touched),
      close: () => {
        swiped = true;
        dismiss();
      },
    });
  }
  // An edited dialog stays. A mouse closes on the press; a finger or a pen on the tap itself (its click), so the dimmed
  // area takes it and nothing under it is pressed too. The press has to start there as well: a finger that slides a few
  // pixels from the panel onto the dimmed area still counts as a tap.
  const kept = (): boolean => (options.variant === 'dialog' && touched) || options.keep?.() === true;
  let pressedScrim = false;
  el.addEventListener('pointerdown', (event) => void (pressedScrim = event.target === scrim), true);
  scrim?.addEventListener('pointerdown', (event) => {
    // preventDefault keeps the focus (and a phone's keyboard) in the field being written in.
    if (kept()) event.preventDefault();
    else if (event.pointerType === 'mouse') dismiss();
  });
  scrim?.addEventListener('click', () => {
    if (pressedScrim && !kept()) dismiss();
  });
  // Non-modal docks close on Escape only while focus is inside them; modal sheets use the shared document handler below.
  if (!modal) {
    const onEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        dismiss();
      }
    };
    panel.addEventListener('keydown', onEscape);
    // A docked drawer of the rail closes on Escape from the button that opened it too, as the sheet it replaced did.
    if (options.docked === true && returnFocus?.matches('button, [role="button"]')) {
      returnFocus.addEventListener('keydown', onEscape);
      scope.add(() => returnFocus.removeEventListener('keydown', onEscape));
    }
    // A drawer that draws itself again (its list loading) takes the focused control with it, and focus falls to the body,
    // out of Escape's reach: the panel takes it.
    let focused: Element | null = null;
    panel.addEventListener('focusin', (event) => void (focused = event.target instanceof Element ? event.target : null));
    const redrawn = new MutationObserver(() => {
      if (focused !== null && !focused.isConnected && document.activeElement === document.body) panel.focus({ preventScroll: true });
    });
    redrawn.observe(panel, { childList: true, subtree: true });
    scope.add(() => redrawn.disconnect());
  } else {
    const entry: ModalEntry = { panel, dismiss };
    modalStack.push(entry);
    scope.add(() => modalStack.splice(modalStack.indexOf(entry), 1));
    installModalKeys();
  }
  host.append(el);
  queueMicrotask(() => {
    if (closed) return;
    // Now that the caller has put its content in: the panel is at its size and can be measured.
    if (!refills) enterMotion(el, 'sheet', from.box, panel);
    // The first control that can really take focus: a hidden file input (the References drawer has one) would swallow the call.
    const first = [...body.querySelectorAll<HTMLElement>('input,textarea,select,button')].find((node) => !node.hidden && !(node instanceof HTMLInputElement && node.type === 'hidden') && !(node as HTMLButtonElement).disabled);
    (first ?? panel).focus({ preventScroll: true });
  });
  return { el, body, foot, setTitle: (next) => void (title.textContent = next), close: dismiss, markEdited: touch };
};

export type ConfirmOptions = {
  title: string;
  body: Child;
  confirmLabel: string;
  destructive?: boolean;
  /** Throw a user-facing Error to keep the dialog open and show it. */
  onConfirm: () => Promise<void>;
};

/** One small modal: a sentence, the verb it will do, and a way out. Shows progress and failure itself. */
export const confirmDialog = (host: HTMLElement, options: ConfirmOptions): void => {
  const sheet = openSheet(host, { title: options.title, variant: 'dialog' });
  const failure = h('p', { class: 'dc-form-error', role: 'alert', hidden: true });
  sheet.body.append(h('div', { class: 'dc-confirm-body' }, options.body), failure);
  const cancel = btn({ label: 'Cancel', variant: 'ghost', onClick: () => sheet.close() });
  const confirm = btn({
    label: options.confirmLabel,
    variant: options.destructive ? 'destructive' : 'default',
    onClick: () => {
      confirm.set({ loading: true });
      cancel.set({ disabled: true });
      failure.hidden = true;
      options.onConfirm().then(
        () => sheet.close(),
        (error: unknown) => {
          failure.textContent = errorText(error);
          failure.hidden = false;
          confirm.set({ loading: false });
          cancel.set({ disabled: false });
        },
      );
    },
  });
  sheet.foot.append(cancel.el, confirm.el);
};

// ---------------------------------------------------------------- anchored popover

export type PopoverOptions = {
  title: string;
  onClose?: () => void;
  /**
   * A box that needs room to be usable (the emoji picker: a search field and a grid you can scroll). When neither side
   * of its anchor has the room it wants, it covers the anchor and takes the window's height less the margin, instead of
   * being cut to a strip on the roomier side. Once it has done so it stays there until the window changes size.
   */
  tall?: boolean;
};

export type PopoverHandle = {
  el: HTMLElement;
  body: HTMLElement;
  foot: HTMLElement;
  close: (restoreFocus?: boolean) => void;
  /** Place it again under (or over) its anchor: after the content changed size (the box opens before its content is in). */
  reposition: () => void;
  /** Hang it from another element (its anchor was drawn again): placed from it, focus goes back to it. */
  reanchor: (next: HTMLElement) => void;
};

/** Widest the popover grows; on a narrower window it keeps an 8 px margin on both sides. */
const POPOVER_WIDTH = 420;
const POPOVER_MARGIN = 8;

let openPopoverClose: (() => void) | null = null;

/**
 * A small dialog hung under `anchor`, right edge to right edge, for content that needs buttons and
 * a scroll (a menu cannot hold those). One at a time. It takes focus, Tab stays inside, Escape and the
 * close button give focus back to the anchor, a press outside just closes it. Mounted in `host` (the
 * app root) so it uses the app's spacing variables and theme; positioned in the window with `fixed`.
 */
export const openPopover = (host: HTMLElement, first: HTMLElement, options: PopoverOptions): PopoverHandle => {
  openPopoverClose?.();
  settleMotion('pop');
  let anchor = first;
  const titleId = nextId('dc-pop-title');
  const body = h('div', { class: 'dc-pop-body' });
  const foot = h('div', { class: 'dc-pop-foot' });
  const closeButton = h('button', { type: 'button', class: 'oc-sdk dc-iconbtn', 'aria-label': `Close ${options.title.toLowerCase()}`, title: 'Close' }, icon('close', 16));
  const el = h(
    'section',
    { class: 'dc-pop', role: 'dialog', 'aria-labelledby': titleId, tabindex: '-1', 'data-outside-closes': '' },
    h('header', { class: 'dc-pop-head' }, h('h2', { class: 'dc-pop-title', id: titleId }, options.title), closeButton),
    body,
    foot,
  );

  // Once it has opened above its anchor the box keeps its top edge there when its content shrinks (the link list filtered
  // as the user types), while content that grows may still push the top edge up: the top only ever moves up, never
  // down. Only the first placement hangs from its bottom edge (so a line that appears later, an error, grows upwards).
  let aboveTop: number | null = null;
  // A `tall` box that found no room on either side of its anchor: it fills the window from its top margin.
  let filled = false;

  const place = (): void => {
    // A detached anchor has no place (its box reads 0, 0): the popover stays where it is until it is given a new one.
    if (!anchor.isConnected) return;
    const rect = anchor.getBoundingClientRect();
    const width = Math.min(POPOVER_WIDTH, window.innerWidth - 2 * POPOVER_MARGIN);
    const left = Math.min(Math.max(POPOVER_MARGIN, rect.right - width), window.innerWidth - POPOVER_MARGIN - width);
    el.style.width = `${width}px`;
    el.style.left = `${Math.round(left)}px`;
    const fillHeight = window.innerHeight - 2 * POPOVER_MARGIN;
    const fillWindow = (): void => {
      filled = true;
      el.style.maxHeight = `${fillHeight}px`;
      el.style.top = `${POPOVER_MARGIN}px`;
      el.style.bottom = '';
    };
    if (filled) {
      fillWindow();
      return;
    }
    if (options.tall === true) {
      // Measured at the most it could take: more than either side of the anchor has room for, and it fills the window.
      el.style.maxHeight = `${fillHeight}px`;
      const roomiest = Math.max(window.innerHeight - (rect.bottom + 4) - POPOVER_MARGIN, rect.top - 4 - POPOVER_MARGIN);
      if (el.offsetHeight > roomiest) {
        fillWindow();
        return;
      }
    }
    if (aboveTop !== null) {
      el.style.maxHeight = `${Math.max(160, Math.min(window.innerHeight * 0.6, rect.top - 4 - POPOVER_MARGIN))}px`;
      const needed = Math.round(rect.top - 4 - el.offsetHeight);
      aboveTop = Math.min(aboveTop, Math.max(POPOVER_MARGIN, needed));
      el.style.top = `${aboveTop}px`;
      el.style.bottom = '';
      return;
    }
    const top = Math.round(rect.bottom + 4);
    const below = window.innerHeight - top - POPOVER_MARGIN;
    el.style.top = `${top}px`;
    el.style.bottom = '';
    // Measured at the height it wants (not already cut to the room below), so a box that does not fit there is seen to.
    el.style.maxHeight = `${Math.round(window.innerHeight * 0.6)}px`;
    const wanted = el.offsetHeight;
    el.style.maxHeight = `${Math.max(160, Math.min(window.innerHeight * 0.6, below))}px`;
    // An anchor near the bottom of the window (the "+ Screen" board): open upwards when that is where the room is,
    // hung from its bottom edge on this first placement so a line that appears later (an error) grows upwards, not over the anchor.
    const above = rect.top - 4 - POPOVER_MARGIN;
    if (wanted > below && above > below) {
      el.style.maxHeight = `${Math.max(160, Math.min(window.innerHeight * 0.6, above))}px`;
      el.style.top = 'auto';
      el.style.bottom = `${Math.round(window.innerHeight - rect.top + 4)}px`;
      aboveTop = Math.max(POPOVER_MARGIN, Math.round(rect.top - 4 - el.offsetHeight));
    }
  };

  const onResize = (): void => {
    aboveTop = null;
    filled = false;
    place();
  };

  let closed = false;
  const close = (restoreFocus = true): void => {
    if (closed) return;
    closed = true;
    document.removeEventListener('pointerdown', onOutside, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onResize);
    leaveMotion(el, 'pop', { trigger: boxOf(anchor) });
    anchor.setAttribute('aria-expanded', 'false');
    if (openPopoverClose === closeSelf) openPopoverClose = null;
    options.onClose?.();
    if (restoreFocus && anchor.isConnected) anchor.focus();
  };
  const closeSelf = (): void => close(false);
  const onOutside = (event: PointerEvent): void => {
    if (event.target instanceof Node && (el.contains(event.target) || anchor.contains(event.target))) return;
    takeTap(event);
    close(false);
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((node) => node.offsetParent !== null);
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    const active = document.activeElement;
    if (!(active instanceof Node) || !el.contains(active)) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && (active === first || active === el)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };
  closeButton.addEventListener('click', () => close());

  host.append(el);
  place();
  // After the caller's content is in (and placed again), so it grows from the right point of the finished box.
  queueMicrotask(() => {
    if (!closed) enterMotion(el, 'pop', boxOf(anchor));
  });
  document.addEventListener('pointerdown', onOutside, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', onResize);
  anchor.setAttribute('aria-haspopup', 'dialog');
  anchor.setAttribute('aria-expanded', 'true');
  openPopoverClose = closeSelf;
  const reanchor = (next: HTMLElement): void => {
    if (closed || next === anchor) return;
    anchor = next;
    anchor.setAttribute('aria-haspopup', 'dialog');
    anchor.setAttribute('aria-expanded', 'true');
    aboveTop = null;
    filled = false;
    place();
  };
  return { el, body, foot, close, reposition: place, reanchor };
};
