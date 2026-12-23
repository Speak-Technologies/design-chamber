// The watch bar (documentation/specs/phase-5-watch.md, part 2): the build strip with playback controls, on every view
// that plays the agent's saves. There is one per view, never a strip beside it: `driveBuildStrip` paints the agent's
// words through `update`, the player paints through `playback`, and the model decides which of them shows.
//
// Placing it: `host` is a positioned layer over the wall and before it in the page (the stage overlay). The bar sits
// at the top centre; a view with something of its own up there sets `--dc-watch-top` on the host.

import { initialTrack } from '../../guest/build-activity.ts';
import type { WatchStep } from '../../shared/watch/types.ts';
import { host as hostCalls } from '../guest.ts';
import { buildView, type BuildView } from '../model/build-strip-model.ts';
import { createHoldableTimer } from '../model/holdable-timer.ts';
import {
  FINISHED_MS,
  OFF_NOTE_MS,
  PAUSE_TITLE,
  WATCH_BAR_FULL_MIN_PX,
  createWatchPrefs,
  focusAfter,
  justFinished,
  saveSentence,
  watchBarView,
  type WatchBarView,
  type WatchControl,
  type WatchNote,
  type WatchPlayback,
  type WatchPrefsState,
} from '../model/watch-bar-model.ts';
import { currentDevice } from './device.ts';
import { h } from './dom.ts';
import { mountKeptList } from './kept-list.ts';
import { btn, iconBtn, openMenu, type BtnHandle, type MenuEntry } from './kit.ts';

/** The player's methods the bar calls (`createWatchPlayer` fits). */
export type WatchBarPlayer = { pause: () => void; play: () => void; speed: (speed: 1 | 2) => void; skip: () => void; replay: () => unknown };

export type WatchBarOptions = {
  slug: string;
  /** The rail. A phone and a narrow page get the same short bar by themselves. */
  compact: boolean;
  player: WatchBarPlayer;
  onOpenChat: () => void;
  onDismiss: () => void;
  /** Opens this view's Versions; without it the kept list only says where they are. */
  onOpenVersions?: () => void;
  /** Puts the keyboard on the wall, when the last control goes while it has focus. */
  focusView: () => void;
};

export type WatchBarHandle = {
  /** The agent's words, from `driveBuildStrip(bar, watcher, ...)`. */
  update: (view: BuildView) => void;
  /** The player's state: call it from `onChange`. */
  playback: (state: WatchPlayback) => void;
  /** One save's steps, once, as they go to the player: the live region says what the agent did. */
  saved: (steps: readonly WatchStep[]) => void;
  dispose: () => void;
};

/** What a feature under the bar is given ("Kept 2 of your changes"): a box of its own, shown when it says so. */
export type WatchBarSlot = (slot: { el: HTMLElement; slug: string; compact: boolean; show: (on: boolean) => void; focusView: () => void; openVersions?: () => void }) => () => void;
/** Mounted under every bar, in this order. */
const SLOTS: readonly WatchBarSlot[] = [mountKeptList];

let prefs: WatchPrefsState | null = null;
/** The user's choice, one per frame: the bar and Settings read and set the same one. */
export const watchPrefs = (): WatchPrefsState => (prefs ??= createWatchPrefs(hostCalls.storage));

export const mountWatchBar = (host: HTMLElement, options: WatchBarOptions): WatchBarHandle => {
  const { player } = options;
  const choice = watchPrefs();
  let build: BuildView = buildView(initialTrack(0), 0);
  let play: WatchPlayback | null = null;
  let note: WatchNote = null;
  let wide = true;
  let said = '';
  let view: WatchBarView | null = null;
  let closeMenu: (() => void) | null = null;

  // ---- elements ----

  const dot = h('span', { class: 'dc-build-dot', 'aria-hidden': 'true' });
  const text = h('span', { class: 'dc-build-text' });
  const count = h('span', { class: 'dc-watch-count' });
  const elapsed = h('span', { class: 'dc-build-elapsed', 'aria-hidden': 'true' });
  const words = h('span', { class: 'dc-watch-words' }, text, count);
  const detail = h('span', { class: 'dc-build-detail' });
  // Only the announcement is in the live region: never the steps, the count or the clock.
  const live = h('span', { class: 'dc-build-live dc-sr-only', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
  const line = h('span', { class: 'dc-watch-line' });
  const progress = h('span', { class: 'dc-watch-progress', 'aria-hidden': 'true' }, line);

  const small = (label: string, onClick: () => void, more: { icon?: Parameters<typeof btn>[0]['icon']; variant?: 'ghost' | 'outline'; title?: string } = {}): BtnHandle => {
    const made = btn({ label, size: 'xs', variant: more.variant ?? 'ghost', icon: more.icon, title: more.title, onClick });
    // The short bar hides the words of a button that has an icon, so the name is on the button itself.
    made.el.setAttribute('aria-label', label);
    return made;
  };
  const speedButtons = ([1, 2] as const).map((speed) => {
    const made = btn({ label: `${speed}×`, size: 'xs', variant: 'ghost', pressed: speed === 1, onClick: () => choice.set({ speed }) });
    made.el.setAttribute('aria-label', speed === 1 ? '1×, normal speed' : '2×, twice as fast');
    return { speed, made };
  });
  const turnOn = small('Turn watching on', () => choice.set({ on: true }), { variant: 'outline' });
  const more = iconBtn({ icon: 'more', label: 'More watching controls', size: 'sm', onClick: () => toggleMenu() });
  const elements: Record<WatchControl, HTMLElement> = {
    'open-chat': small('Open chat', () => options.onOpenChat(), { icon: 'chat' }).el,
    dismiss: small('Dismiss', () => options.onDismiss(), { icon: 'close' }).el,
    pause: small('Pause', () => player.pause(), { icon: 'pause', variant: 'outline', title: PAUSE_TITLE }).el,
    play: small('Play', () => player.play(), { icon: 'play', variant: 'outline' }).el,
    speed: h('span', { class: 'dc-watch-speed', role: 'group', 'aria-label': 'Speed' }, ...speedButtons.map((one) => one.made.el)),
    skip: small('Skip to end', () => player.skip()).el,
    stop: small('Stop watching', () => stop()).el,
    watch: small('Watch', () => choice.set({ on: true }), { icon: 'eye', title: 'See new work appear step by step' }).el,
    'turn-on': turnOn.el,
    again: small('Watch again', () => void player.replay(), { icon: 'repeat', variant: 'outline' }).el,
    more,
  };
  const controls = h('span', { class: 'dc-watch-controls' });
  for (const [name, el] of Object.entries(elements)) {
    el.dataset.watchControl = name;
    el.hidden = true;
    controls.append(el);
  }
  const pill = h('div', { class: 'dc-build', 'data-phase': 'hidden' }, h('span', { class: 'dc-build-main' }, dot, words, elapsed), detail, controls, progress);
  const root = h('div', { class: 'dc-watch', role: 'group', 'aria-label': 'Watching the agent' }, pill, live);
  host.append(root);

  // ---- what stays for a while ----

  const finished = createHoldableTimer(FINISHED_MS, () => setNote(null));
  const off = createHoldableTimer(OFF_NOTE_MS, () => setNote(null));
  const setNote = (next: WatchNote): void => {
    note = next;
    finished.cancel();
    off.cancel();
    if (next === 'finished') finished.start();
    else if (next === 'off') off.start();
    paint();
  };
  root.addEventListener('pointerenter', () => finished.setHeld('hover', true));
  root.addEventListener('pointerleave', () => finished.setHeld('hover', false));
  root.addEventListener('focusin', () => finished.setHeld('focus', true));
  root.addEventListener('focusout', () => finished.setHeld('focus', false));

  const stop = (): void => {
    note = 'off';
    choice.set({ on: false });
    setNote('off');
  };

  const toggleMenu = (): void => {
    if (more.getAttribute('aria-expanded') === 'true') return closeMenu?.();
    const speed = choice.get().speed === 1 ? 2 : 1;
    const entries: Record<WatchBarView['menu'][number], MenuEntry> = {
      speed: { id: 'speed', label: speed === 2 ? 'Play at 2×' : 'Play at 1×' },
      skip: { id: 'skip', label: 'Skip to end' },
      stop: { id: 'stop', label: 'Stop watching' },
    };
    closeMenu = openMenu(more, (view?.menu ?? []).map((id) => entries[id]), (id) => {
      if (id === 'speed') choice.set({ speed });
      else if (id === 'skip') player.skip();
      else stop();
    });
  };

  // ---- paint ----

  const setText = (el: HTMLElement, value: string): void => {
    if (el.textContent !== value) el.textContent = value;
  };
  /** The same sentence for two saves in a row is still two announcements. */
  const speak = (sentence: string): void => {
    live.textContent = sentence !== '' && live.textContent === sentence ? `${sentence}\u00a0` : sentence;
  };

  const paint = (): void => {
    const compact = options.compact || currentDevice().form === 'phone' || !wide;
    const next = watchBarView({ build, play, on: choice.get().on, note, compact });
    const menuGoes = closeMenu !== null && (next.menu.length === 0 || next.menu.join() !== view?.menu.join());
    if (menuGoes) {
      // It closes back onto its button, so what follows finds focus there and hands it on.
      if (more.getAttribute('aria-expanded') === 'true') closeMenu?.();
      closeMenu = null;
    }
    const active = document.activeElement;
    const focused = (Object.keys(elements) as WatchControl[]).find((name) => elements[name].contains(active)) ?? null;
    view = next;

    pill.dataset.phase = next.mode === 'build' ? build.phase : next.mode;
    pill.dataset.mode = next.mode;
    pill.dataset.tone = next.tone;
    pill.dataset.compact = String(compact);
    setText(text, next.text);
    text.title = next.title === next.text && !compact ? '' : next.title;
    setText(count, next.count ?? '');
    count.hidden = next.count === null;
    setText(elapsed, next.elapsed ?? '');
    elapsed.hidden = next.elapsed === null;
    setText(detail, next.detail ?? '');
    detail.hidden = next.detail === null;
    progress.hidden = next.progress === null;
    line.style.transform = `scaleX(${next.progress ?? 0})`;
    turnOn.set({ label: compact ? 'Turn on' : 'Turn watching on' });
    turnOn.el.setAttribute('aria-label', compact ? 'Turn on watching' : 'Turn watching on');
    for (const { speed, made } of speedButtons) made.set({ pressed: speed === choice.get().speed });
    for (const name of Object.keys(elements) as WatchControl[]) elements[name].hidden = !next.controls.includes(name);
    controls.hidden = next.controls.length === 0;

    if (focused !== null && !next.controls.includes(focused)) {
      const to = focusAfter(focused, next.controls);
      const el = to === null ? null : to === 'speed' ? elements.speed.querySelector('button') : elements[to];
      if (el === null) options.focusView();
      else el.focus({ preventScroll: true });
    }
    if (next.say !== null && next.say !== said) {
      said = next.say;
      speak(next.say);
    }
  };

  // ---- what changes it ----

  let was = choice.get();
  player.speed(was.speed);
  const unchoose = choice.subscribe((now) => {
    const before = was;
    was = now;
    if (now.speed !== before.speed) player.speed(now.speed);
    // Off means now: whatever was still to play is shown.
    if (!now.on && before.on) player.skip();
    if (now.on && note === 'off') return setNote(null);
    paint();
  });
  void choice.load();

  const sized = new ResizeObserver((entries) => {
    const width = entries.at(-1)?.contentRect.width ?? 0;
    if (width === 0 || wide === width >= WATCH_BAR_FULL_MIN_PX) return;
    wide = !wide;
    paint();
  });
  sized.observe(host);

  const slots = SLOTS.map((mount) => {
    const el = h('div', { class: 'dc-watch-slot', hidden: true });
    root.append(el);
    return mount({ el, slug: options.slug, compact: options.compact, show: (on) => void (el.hidden = !on), focusView: options.focusView, openVersions: options.onOpenVersions });
  });
  paint();

  return {
    update: (next) => {
      build = next;
      paint();
    },
    playback: (next) => {
      const ended = justFinished(play, next);
      play = next;
      if (ended && choice.get().on) setNote('finished');
      else if (note === 'finished' && (next.phase !== 'idle' || next.turn === 'started')) setNote(null);
      else paint();
    },
    saved: (steps) => {
      const sentence = choice.get().on ? saveSentence(steps) : '';
      if (sentence !== '') speak(sentence);
    },
    dispose: () => {
      closeMenu?.();
      finished.cancel();
      off.cancel();
      unchoose();
      sized.disconnect();
      for (const unmount of slots) unmount();
      root.remove();
    },
  };
};
