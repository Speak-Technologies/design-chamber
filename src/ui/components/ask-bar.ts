// The ask bar: a prompt docked under the design, hidden until it is asked for. The user types what to change,
// optionally with an element attached as a chip, and it goes to the design's linked chat. It opens from the host's
// own Ask button, or from the small one this file makes for the bottom right, grows out of it and shrinks back.
// Closing loses nothing: the words and the chips stay, and the button says there is an unsent message. This file is the view;
// the rules (keys, what Send may do, the copy) are in `model/ask-bar-model.ts`, and
// `wall/feature-ask-bar.ts` connects it to the wall and the chat.

import type { AskOutcome } from '../../guest/flows.ts';
import {
  askFailureText,
  askKeyAction,
  askPlaceholder,
  askResultText,
  askSendState,
  askTarget,
  chipAddition,
  chipLabel,
  type AskKey,
} from '../model/ask-bar-model.ts';
import type { WallSelection } from '../wall/wall-types.ts';
import { toast } from './actions.ts';
import { errorText, h, nextId } from './dom.ts';
import { btn, iconBtn } from './kit.ts';
import { boxOf, enterMotion, leaveMotion } from './motion.ts';
import { inputWords } from '../model/input-words.ts';
import { currentDevice } from './device.ts';

/** How long "Sent to the chat." stays under the bar. */
const STATUS_MS = 4000;
const MAX_ROWS = { panel: 4, page: 6 } as const;

/** `sessionId` null: no chat yet. Undefined: not known yet, so the bar makes no promise about where the message goes. */
export type AskLink = { sessionId: string | null | undefined; selectedId: string | null; selectedTitle: string | null };

export type AskBarOptions = {
  surface: 'panel' | 'page';
  /** Send the message (and the attached element, if any). Rejects with a sentence for the user. */
  onSend: (text: string, selection: WallSelection | null, more: WallSelection[]) => Promise<AskOutcome>;
  /** The chip is gone (removed, or its message went out): the wall can forget the selected element. */
  onChipRemoved: () => void;
  /** The box closed holding the keyboard and there is no button to give it to: hand it back to the wall. */
  onLeave: () => void;
  /** The view's own Ask button, where it has one: the box grows from it and gives it the keyboard back. */
  button?: () => HTMLElement | null;
  /** False where the view's own button is enough and no second one belongs at the bottom right. */
  launcher?: boolean;
  /** The box opened or closed, or an unsent message came or went: the view's own button shows it. */
  onState?: (state: AskState) => void;
};

export type AskState = { open: boolean; draft: boolean };

export type AskBarHandle = {
  el: HTMLElement;
  /** The small button at the bottom right: put it right before `el`. Null when `launcher` was false. */
  launcher: HTMLElement | null;
  /** Close an open box, or open it and move the keyboard into it. */
  toggle: () => void;
  state: () => AskState;
  /** False while there is nothing to ask about: the box and its button are out, and come back as they were. */
  setAvailable: (available: boolean) => void;
  /** Show or remove the chip. Does not call `onChipRemoved`: the caller is reacting to the wall. */
  setSelection: (selection: WallSelection | null) => void;
  selection: () => WallSelection | null;
  /**
   * Add one more entry chip (Ask about this on a design system row): the first chip stays the one `selection` returns, the
   * rest follow it, up to `ASK_CHIPS_MAX`. `present` when that entry is already attached, `full` when there is no room.
   * `setSelection` starts over with one.
   */
  addSelection: (next: WallSelection) => 'added' | 'present' | 'full';
  /** Every attached entry, the first chip first. */
  selections: () => WallSelection[];
  /** Take these entries' chips off (their entry is gone from the system). Does not call `onChipRemoved`. */
  removeSelections: (keys: readonly string[]) => void;
  /**
   * A chip that names something other than a wall element (a whiteboard's selection, or what is on show): its words
   * only. Removing it calls `onChipRemoved`; the caller keeps what the chip stands for. An element chip outranks it.
   */
  setChipLabel: (label: { tag: string; text: string; where: string } | null) => void;
  /** Put words in the box (the text editor hands over what the user typed) and keep them; `focus` moves the caret to the end. */
  setText: (text: string) => void;
  /** What is in the box now (Ask about this adds its line without losing what the user typed). */
  text: () => string;
  /** Open the box and move the keyboard into it. */
  focus: () => void;
  setLink: (link: AskLink) => void;
  /** An old version is on show: the agent edits the current files, so asking is off. */
  setViewing: (viewing: boolean) => void;
  /** Another filled primary is on screen (the Tweaks panel's Save): Send drops to the outline look and keeps working. */
  setQuiet: (quiet: boolean) => void;
  dispose: () => void;
};

const keyOf = (event: KeyboardEvent): AskKey => ({
  key: event.key,
  shift: event.shiftKey,
  ctrl: event.ctrlKey,
  meta: event.metaKey,
  // keyCode 229 is how older engines report a key swallowed by an IME.
  composing: event.isComposing || event.keyCode === 229,
});

export const createAskBar = (options: AskBarOptions): AskBarHandle => {
  const ids = { target: nextId('dc-ask-target'), hint: nextId('dc-ask-hint') };
  let selection: WallSelection | null = null;
  /** Chips after the first. Only a design system's Ask about this adds them. */
  let extras: WallSelection[] = [];
  let custom: { tag: string; text: string; where: string } | null = null;
  let link: AskLink = { sessionId: null, selectedId: null, selectedTitle: null };
  let viewing = false;
  let sending = false;
  let statusTimer: ReturnType<typeof setTimeout> | undefined;
  let shown = false;
  let available = true;
  /** Where the keyboard was when the box opened. */
  let opener: HTMLElement | null = null;
  let told: AskState = { open: false, draft: false };

  const area = h('textarea', {
    class: 'oc-sdk oc-sdk-input dc-ask-input',
    rows: 1,
    'aria-label': 'Message to the agent',
    'aria-describedby': `${ids.target} ${ids.hint}`,
    spellcheck: true,
  });
  const chipTag = h('code', { class: 'dc-chip-code' });
  const chipText = h('span', { class: 'dc-ask-chip-text' });
  const chipWhere = h('span', { class: 'dc-ask-chip-where' });
  const removeChip = iconBtn({ icon: 'close', label: 'Remove the attached element', size: 'sm', onClick: () => clearChip() });
  const chip = h('div', { class: 'dc-ask-chip', role: 'group', 'aria-label': 'Attached element', hidden: true }, chipTag, chipText, chipWhere, removeChip);
  const extraChips = h('div', { class: 'dc-ask-extra', role: 'group', 'aria-label': 'More attached entries', hidden: true });
  const failure = h('p', { class: 'dc-form-error dc-ask-msg', role: 'alert', hidden: true });
  const status = h('span', { class: 'dc-ask-status', role: 'status', 'aria-live': 'polite' });
  const target = h('span', { class: 'dc-ask-target', id: ids.target });
  const counter = h('span', { class: 'dc-ask-counter' });
  const send = btn({ label: 'Send', variant: 'default', size: 'sm', icon: 'send', emphasis: 'primary', onClick: () => void submit() });
  const hint = h('span', { class: 'dc-ask-sr', id: ids.hint }, inputWords(currentDevice().form).askBar);

  const closeButton = iconBtn({ icon: 'close', label: 'Close the message box', size: 'sm', onClick: () => close() });
  closeButton.classList.add('dc-ask-close');
  const box = h('div', { class: 'dc-ask-box' }, chip, extraChips, area, failure, h('div', { class: 'dc-ask-foot' }, target, status, counter, send.el), hint, closeButton);
  const el = h('form', { class: 'dc-ask', 'data-surface': options.surface, 'aria-label': 'Ask the agent', novalidate: true, hidden: true }, box);
  el.addEventListener('submit', (event) => event.preventDefault());

  const launch = options.launcher === false ? null : btn({ label: options.surface === 'page' ? 'Ask the agent' : 'Ask', variant: 'outline', size: 'sm', icon: 'sparkle', onClick: () => toggle() }).el;
  launch?.classList.add('dc-ask-launch');
  launch?.setAttribute('aria-label', 'Ask the agent');
  launch?.setAttribute('aria-expanded', 'false');
  const launcher = launch === null ? null : h('div', { class: 'dc-ask-corner' }, launch);

  /** On screen: the host's button first, then the small one. */
  const onScreen = (...nodes: (HTMLElement | null | undefined)[]): HTMLElement | null => nodes.find((node) => node?.isConnected && node.getClientRects().length > 0) ?? null;
  const origin = (): ReturnType<typeof boxOf> => boxOf(onScreen(options.button?.(), launch));

  const tell = (): void => {
    const next: AskState = { open: shown, draft: area.value.trim() !== '' };
    if (next.open === told.open && next.draft === told.draft) return;
    told = next;
    launch?.setAttribute('aria-expanded', String(next.open));
    launch?.toggleAttribute('data-draft', next.draft);
    const name = next.draft && !next.open ? 'Ask the agent (unsent message)' : 'Ask the agent';
    launch?.setAttribute('aria-label', name);
    if (launch) launch.title = name;
    options.onState?.(next);
  };

  /** Grow with the text up to the row limit, then scroll. Empty or not on screen yet: the CSS height. */
  const fit = (): void => {
    area.style.height = '';
    if (area.getClientRects().length === 0 || area.value === '') return;
    const style = getComputedStyle(area);
    const sum = (...values: string[]): number => values.reduce((total, value) => total + (Number.parseFloat(value) || 0), 0);
    const borders = sum(style.borderTopWidth, style.borderBottomWidth);
    const chrome = borders + sum(style.paddingTop, style.paddingBottom);
    const line = Number.parseFloat(style.lineHeight);
    const limit = Number.isFinite(line) ? line * MAX_ROWS[options.surface] + chrome : Number.POSITIVE_INFINITY;
    area.style.height = `${Math.min(area.scrollHeight + borders, limit)}px`;
  };

  const paint = (): void => {
    const state = askSendState({ text: area.value, sending, viewingVersion: viewing });
    area.placeholder = askPlaceholder(link.sessionId === null ? 'none' : 'linked');
    area.readOnly = sending;
    area.disabled = viewing;
    el.setAttribute('aria-busy', String(sending));
    send.set({ disabled: !state.enabled, loading: sending });
    // A reason (old version, over the limit) takes the target line's place and outranks the confirmation;
    // the rail otherwise keeps only the reason on screen.
    const line = state.reason ?? askTarget(link);
    target.textContent = line;
    target.title = line;
    target.dataset.reason = state.reason === null ? 'none' : viewing ? 'viewing' : 'limit';
    area.title = line;
    const confirmed = status.textContent !== '' && state.reason === null;
    target.hidden = confirmed;
    status.hidden = !confirmed;
    // Over the limit the reason already says by how many.
    counter.textContent = state.counter ?? '';
    counter.hidden = state.counter === null || state.reason !== null;
    const label = selection ? chipLabel(selection) : custom;
    if (label) {
      chipTag.textContent = label.tag;
      chipTag.hidden = label.tag === '';
      chipText.textContent = label.text;
      chipText.hidden = label.text === '';
      chipWhere.textContent = label.where;
    }
    chip.hidden = label === null;
    extraChips.replaceChildren(
      ...extras.map((one) => {
        const words = chipLabel(one);
        const name = `Remove ${words.tag} ${words.text}`.trim();
        const gone = iconBtn({ icon: 'close', label: name, size: 'sm', onClick: () => removeExtra(one.key) });
        gone.disabled = sending;
        return h('div', { class: 'dc-ask-chip', role: 'group', 'aria-label': `${words.tag} ${words.text}`.trim() }, h('code', { class: 'dc-chip-code' }, words.tag), h('span', { class: 'dc-ask-chip-text' }, words.text), gone);
      }),
    );
    extraChips.hidden = extras.length === 0;
    // A chip of the caller's own ("What I’m looking at on Ideas") names what the × removes.
    const own = label !== null && label === custom && label.text !== '' ? label.text : null;
    const removeName = own === null ? 'Remove the attached element' : `Remove ${own.charAt(0).toLowerCase()}${own.slice(1)}`;
    removeChip.setAttribute('aria-label', removeName);
    removeChip.title = removeName;
    chip.setAttribute('aria-label', own ?? 'Attached element');
    removeChip.disabled = sending;
    tell();
  };

  const open = (): void => {
    if (shown) return;
    shown = true;
    const active = el.ownerDocument.activeElement;
    opener = active instanceof HTMLElement && active !== el.ownerDocument.body && !el.contains(active) ? active : null;
    el.hidden = !available;
    // A short window or a touch screen: the field, Send and close share one row, so the canvas keeps its room.
    el.toggleAttribute('data-compact', currentDevice().coarse || el.ownerDocument.defaultView?.matchMedia('(max-height: 620px)').matches === true);
    fit();
    paint();
    if (available) enterMotion(el, 'pop', origin(), box);
  };

  function close(): void {
    if (!shown) return;
    shown = false;
    const active = el.ownerDocument.activeElement;
    const held = active !== null && el.contains(active);
    if (!el.hidden) {
      // Docked, the closing picture is lifted out so the canvas has the room at once; laid over the canvas (a short
      // window) it takes none where it is.
      const lift = getComputedStyle(el).position !== 'absolute';
      leaveMotion(el, 'pop', { target: box, trigger: origin(), lift, remove: () => (el.hidden = true) });
    }
    paint();
    if (!held) return;
    const back = onScreen(opener, options.button?.(), launch);
    if (back) back.focus({ preventScroll: true });
    else options.onLeave();
  }

  const focus = (): void => {
    open();
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
  };

  function toggle(): void {
    if (shown) close();
    else focus();
  }

  const showStatus = (text: string): void => {
    clearTimeout(statusTimer);
    status.textContent = text;
    paint();
    if (text !== '') statusTimer = setTimeout(() => showStatus(''), STATUS_MS);
  };

  const showFailure = (text: string | null): void => {
    failure.hidden = text === null;
    failure.textContent = text ?? '';
  };

  /** The first chip's ×: the next one takes its place, and the wall hears about it only when none is left. */
  const clearChip = (all = false): void => {
    if (selection === null && custom === null) return;
    if (selection !== null && !all && extras.length > 0) {
      selection = extras.shift() ?? null;
      paint();
      return;
    }
    extras = [];
    if (selection !== null) selection = null;
    else custom = null;
    paint();
    options.onChipRemoved();
  };

  function removeExtra(key: string): void {
    extras = extras.filter((one) => one.key !== key);
    paint();
    area.focus();
  }

  const submit = async (): Promise<void> => {
    if (sending || !askSendState({ text: area.value, sending, viewingVersion: viewing }).enabled) return;
    const text = area.value.trim();
    const sent = selection;
    const sentMore = extras.slice();
    sending = true;
    showFailure(null);
    showStatus('');
    paint();
    try {
      const outcome = await options.onSend(text, sent, sentMore);
      sending = false;
      area.value = '';
      fit();
      // The chip goes with the message, unless the user picked another element while it was on its way:
      // that element's comment card is theirs, and is left alone.
      const pickedAnother = selection !== null && selection.key !== sent?.key;
      if (!pickedAnother) {
        selection = null;
        extras = [];
      }
      paint();
      if (sent !== null && !pickedAnother) options.onChipRemoved();
      showStatus(askResultText(outcome));
      // Closed while it was on its way: the line under the box can't be seen, so say it outside.
      if (!shown) toast('success', askResultText(outcome));
    } catch (error) {
      sending = false;
      paint();
      showFailure(askFailureText(errorText(error)));
      if (shown) area.focus();
      else toast('error', askFailureText(errorText(error)));
    }
  };

  area.addEventListener('input', () => {
    // A new edit is the answer to the last failure and makes the last success old news.
    showFailure(null);
    showStatus('');
    fit();
    paint();
  });
  el.addEventListener('keydown', (event) => {
    const action = askKeyAction(keyOf(event));
    if (action === 'send' && event.target === area) {
      event.preventDefault();
      void submit();
    } else if (action === 'close') {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  launch?.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !shown) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });

  paint();
  fit();
  return {
    el,
    launcher,
    toggle,
    state: () => told,
    setAvailable: (next) => {
      available = next;
      el.hidden = !(shown && available);
      if (launcher) launcher.hidden = !available;
    },
    setSelection: (next) => {
      selection = next;
      extras = [];
      paint();
    },
    selection: () => selection,
    selections: () => (selection === null ? [] : [selection, ...extras]),
    removeSelections: (keys) => {
      const left = (selection === null ? [] : [selection, ...extras]).filter((one) => !keys.includes(one.key));
      selection = left[0] ?? null;
      extras = left.slice(1);
      paint();
    },
    addSelection: (next) => {
      const attached = selection === null ? [] : [selection.key, ...extras.map((one) => one.key)];
      const answer = chipAddition(attached, next.key);
      if (answer !== 'added') return answer;
      if (selection === null) selection = next;
      else extras = [...extras, next];
      paint();
      return 'added';
    },
    setChipLabel: (label) => {
      custom = label;
      paint();
    },
    setText: (text) => {
      area.value = text;
      showFailure(null);
      showStatus('');
      fit();
      paint();
    },
    text: () => area.value,
    focus,
    setLink: (next) => {
      link = next;
      paint();
    },
    setViewing: (next) => {
      viewing = next;
      paint();
    },
    setQuiet: (quiet) => {
      if (quiet) delete send.el.dataset.emphasis;
      else send.el.dataset.emphasis = 'primary';
      send.el.dataset.variant = quiet ? 'outline' : 'default';
    },
    dispose: () => {
      clearTimeout(statusTimer);
      launcher?.remove();
      el.remove();
    },
  };
};
