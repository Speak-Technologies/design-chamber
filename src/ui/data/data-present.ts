// Present on a data page (documentation/specs/phase-4-data-technical.md AD-D15, Phase 3 AD-10): the story's steps, one
// on the stage at a time, or a page with no story by its layout rows. It is the design Present's own shell: the same
// `.dc-present` cover with its dark neutral ground, the same bar (`present/present-bar.ts`) floating over the page and
// hiding when idle, under the stage on the rail and the phone; the same keys (`model/present-keys.ts`), the same 120 ms
// fade in and out, and the same crossfade as a screen swaps in, none of it under reduced motion.
//
// The slide is the Story view's own step (`createStepSlide`), drawn on a panel of the page's colour in the middle of the
// ground. Data is host code, so no bridge is involved, and nothing here writes anything.

import { PRESENT_BAR_IDLE_MS } from '../../shared/limits.ts';
import type { PartResult } from '../../shared/api.ts';
import { h } from '../components/dom.ts';
import { commitDigits, escapeAction, missedNumber, movedIndex, presentKeyAction, pushDigit, type DigitBuffer, type PresentKeyAction } from '../model/present-keys.ts';
import { barHides, counterText } from '../model/present-model.ts';
import { PRESENT_WORDS, presentSlidesOf, reconcileSlide, type PresentSlide } from '../model/data-present-model.ts';
import { stepCounter, storyStepsOf, type StoryStepRef } from '../model/data-story-model.ts';
import type { ScriptItem } from '../model/read-aloud-model.ts';
import { createLaser } from '../present/laser.ts';
import { currentDevice } from '../components/device.ts';
import { createPresentBar } from '../present/present-bar.ts';
import type { PartCardDeps } from './part-card.ts';
import { createStepSlide, failedResults, type SlideChip, type StepSlide, type StepText } from './story-view.ts';

/** Present fades in and out over this long (styles.css says the same), not at all under reduced motion. */
const PRESENT_FADE_MS = 120;
/** How long "There is no step 9." stays on the bar: a reply to a key press. */
const NO_STEP_NOTICE_MS = 3_500;
/** The widest a slide is drawn on the stage, in CSS px: the plan's four columns, as the dashboard has at its widest. */
export const PRESENT_SLIDE_WIDTH_MAX = 1280;

const reducedMotion = (): boolean => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const isEditable = (target: EventTarget | null): boolean =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable);

export type DataPresentOptions = {
  surface: 'page' | 'rail';
  slug: string;
  title: () => string;
  definition: () => unknown;
  /** The numbers as last read; null while they load. */
  results: () => readonly PartResult[] | null;
  cardDeps: PartCardDeps;
  /** The service's read-aloud script for one step (cached by the page); its first line holds the step's words. */
  stepScript: (stepId: string) => Promise<readonly ScriptItem[]>;
  /** A filtered step's numbers, worked out with its filters on top of the page's. */
  stepResults: (stepId: string) => Promise<readonly PartResult[]>;
  /** Whether a step has filters of its own, and every filter the slide is drawn under (null step: a layout row). */
  slideFilters: (step: StoryStepRef | null) => { filtered: boolean; chips: readonly SlideChip[] };
  /** Start on this slide (the Story view's current step), or null for the first. */
  startAt: number | null;
  /** Said once, outside the bar (a toast): "Nothing to present yet." */
  onMessage: (text: string) => void;
  /** Present ended on slide `index`; the page takes its view back. */
  onExit: (index: number) => void;
};

export type DataPresent = {
  el: HTMLElement;
  /** The page was read again (the agent wrote, or new numbers arrived): the slide on stage follows. */
  update: () => void;
  current: () => number;
  /** End Present (the same as Exit). */
  exit: () => void;
  dispose: () => void;
};

export const mountDataPresent = (options: DataPresentOptions): DataPresent | null => {
  const rail = options.surface === 'rail';
  let slides = presentSlidesOf(options.definition());
  if (slides.length === 0) {
    options.onMessage(PRESENT_WORDS.nothing);
    return null;
  }
  let index = Math.min(slides.length - 1, Math.max(0, options.startAt ?? 0));
  let notice: string | null = null;
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;
  let digits: DigitBuffer = null;
  let disposed = false;
  let exited = false;
  /** The words of steps that hold numbers, by step id, as the service said them. */
  const words = new Map<string, StepText>();
  let wordsRun = 0;
  /** A filtered step's numbers, by step id, and the steps already asked for since the page changed. */
  const numbers = new Map<string, readonly PartResult[]>();
  const askedNumbers = new Set<string>();
  const stepRef = (current: PresentSlide): StoryStepRef | null => (current.kind === 'step' ? (storyStepsOf(options.definition())[current.step - 1] ?? null) : null);

  const fetchNumbers = (current: PresentSlide): void => {
    if (current.kind !== 'step' || current.id === null || askedNumbers.has(current.id) || !options.slideFilters(stepRef(current)).filtered) return;
    const { id, step } = current;
    const mine = wordsRun;
    askedNumbers.add(id);
    options
      .stepResults(id)
      .catch(() => failedResults(options.definition(), step - 1))
      .then((results) => {
        if (mine !== wordsRun || disposed) return;
        numbers.set(id, results);
        paintSlide(false);
      });
  };

  // ---------------------------------------------------------------- live region
  const live = h('p', { class: 'dc-sr-only', 'aria-live': 'polite', role: 'status' });
  const announce = (text: string): void => {
    // Emptied first, so the same words said twice are read twice.
    live.textContent = '';
    requestAnimationFrame(() => {
      if (!disposed) live.textContent = text;
    });
  };

  // ---------------------------------------------------------------- the stage
  const frame = h('div', { class: 'dc-dpresent-frame', tabindex: '0', role: 'region', 'aria-label': 'Slide' });
  const stage = h('div', { class: 'dc-present-stage dc-dpresent-stage' }, frame);
  let slide: StepSlide | null = null;
  let width = 0;
  const laser = createLaser(stage, { onChange: () => paint() });

  const slideOf = (): PresentSlide | null => slides[index] ?? null;

  const textOf = (current: PresentSlide): StepText => {
    if (current.kind !== 'step' || !current.hasValues) return { state: 'plain' };
    return current.id === null ? { state: 'failed' } : (words.get(current.id) ?? { state: 'loading' });
  };

  /** Asks the service for the words of the step on stage, once; the slide repaints when they arrive. */
  const fetchWords = (current: PresentSlide): void => {
    if (current.kind !== 'step' || !current.hasValues || current.id === null || words.has(current.id)) return;
    const id = current.id;
    const mine = wordsRun;
    words.set(id, { state: 'loading' });
    options
      .stepScript(id)
      .then((script) => {
        if (mine !== wordsRun) return;
        const first = script.find((line) => line.part === null);
        words.set(id, first === undefined ? { state: 'failed' } : { state: 'ready', spoken: first.text });
      })
      .catch(() => {
        if (mine === wordsRun) words.set(id, { state: 'failed' });
      })
      .finally(() => {
        if (mine === wordsRun && !disposed) paintSlide(false);
      });
  };

  /** Draws the slide on stage; `fresh` puts a new one up (a move), else the one there is drawn again. */
  const paintSlide = (fresh: boolean): void => {
    const current = slideOf();
    if (current === null || width <= 0) return;
    if (fresh || slide === null) {
      slide?.dispose();
      slide = createStepSlide(options.cardDeps, { index, total: slides.length, kind: current.kind });
      slide.el.classList.add('dc-dpresent-slide');
      // A slide swaps in with the design Present's fade (a fresh element runs the keyframe once).
      frame.replaceChildren(slide.el);
      frame.scrollTop = 0;
    }
    const own = options.slideFilters(stepRef(current));
    const results = own.filtered ? (current.kind === 'step' && current.id !== null ? (numbers.get(current.id) ?? null) : null) : options.results();
    slide.update({
      chips: own.chips,
      filtered: own.filtered,
      slug: options.slug,
      title: options.title(),
      definition: options.definition(),
      results,
      width,
      maxWidth: PRESENT_SLIDE_WIDTH_MAX,
      step: current.kind === 'step' ? current.step : 1,
      ...(current.kind === 'row' ? { row: current } : {}),
      locale: options.cardDeps.locale,
      timeZone: options.cardDeps.timeZone,
      text: textOf(current),
    });
    slide.setNear(true);
    while (slide.drawNow()) {
      // Everything on a slide is drawn at once: the stage shows one slide, so there is nothing to wait for.
    }
    // The numbers are for looking at: a mark that does nothing is not a stop for Tab either.
    for (const part of slide.parts()) for (const mark of slide.marks(part.id)) mark.tabIndex = -1;
    fetchWords(current);
    fetchNumbers(current);
  };

  // ---------------------------------------------------------------- the bar
  const phone = currentDevice().form === 'phone';
  const bar = createPresentBar({
    surface: options.surface,
    words: PRESENT_WORDS,
    onPrevious: () => move('previous'),
    onNext: () => move('next'),
    onPins: () => undefined,
    onComment: () => undefined,
    onLaser: () => laser.toggle(),
    onSize: () => undefined,
    onOtherSize: () => undefined,
    moreEntries: () => [],
    onMore: () => undefined,
    onExit: () => exit(),
  });

  const root = h('section', { class: 'dc-present dc-dpresent', 'data-surface': options.surface, 'data-bar': 'shown', 'data-hides': phone ? null : 'true', 'aria-label': `Present: ${options.title()}`, tabindex: '-1' }, stage, bar.el, live);

  const paint = (): void => {
    if (disposed) return;
    const current = slideOf();
    bar.paint({
      counter: counterText(index, slides.length),
      canPrevious: index > 0,
      canNext: index < slides.length - 1,
      title: current?.name ?? '',
      notes: notice === null ? [] : [notice],
      version: null,
      otherSize: null,
      live: null,
      pins: { label: 'Pins', shown: false, folded: true, offered: false },
      comment: { inBar: false, offered: false, armed: false },
      laser: laser.active(),
      sizes: null,
      more: false,
    });
    scheduleHide();
  };

  // ---------------------------------------------------------------- the page's bar hides when idle
  let idle = false;
  let hovered = false;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const setHidden = (): void => {
    root.dataset.bar = barHides({ phone, idle, focusInside: bar.el.contains(document.activeElement), menuOpen: false, cardOpen: false, armed: false, hovered }) ? 'hidden' : 'shown';
  };
  const scheduleHide = (): void => {
    if (phone) return;
    if (idleTimer !== null) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      idle = true;
      setHidden();
    }, PRESENT_BAR_IDLE_MS);
    setHidden();
  };
  const showBar = (): void => {
    idle = false;
    scheduleHide();
  };
  let lastActivity = 0;
  root.addEventListener('pointermove', () => {
    const now = performance.now();
    if (now - lastActivity < 125) return;
    lastActivity = now;
    showBar();
  });
  root.addEventListener('pointerdown', showBar);
  root.addEventListener('focusin', showBar);
  bar.el.addEventListener('pointerenter', () => {
    hovered = true;
    setHidden();
  });
  bar.el.addEventListener('pointerleave', () => {
    hovered = false;
    setHidden();
  });

  // ---------------------------------------------------------------- moving
  const goTo = (next: number): void => {
    if (next === index) return;
    laser.clear();
    index = next;
    notice = null;
    if (noticeTimer !== null) clearTimeout(noticeTimer);
    paintSlide(true);
    paint();
    const current = slideOf();
    announce(`${stepCounter(index, slides.length)}${current === null ? '.' : `: ${current.name}.`}`);
  };
  const move = (action: 'next' | 'previous' | 'first' | 'last'): void => {
    const next = movedIndex(index, slides.length, action);
    if (next !== null) goTo(next);
  };
  const say = (text: string): void => {
    if (noticeTimer !== null) clearTimeout(noticeTimer);
    notice = text;
    noticeTimer = setTimeout(() => {
      notice = null;
      paint();
    }, NO_STEP_NOTICE_MS);
    paint();
    announce(text);
  };

  // ---------------------------------------------------------------- keys
  const runKey = (action: PresentKeyAction): void => {
    showBar();
    switch (action.type) {
      case 'next':
      case 'previous':
      case 'first':
      case 'last':
        move(action.type);
        return;
      case 'digit':
        digits = pushDigit(digits, action.digit, Date.now());
        return;
      case 'enter': {
        const target = commitDigits(digits, Date.now(), slides.length);
        const missed = missedNumber(digits, Date.now(), slides.length);
        digits = null;
        if (target !== null) goTo(target);
        else if (missed !== null) say(PRESENT_WORDS.noStep(missed));
        return;
      }
      case 'escape':
        if (laser.active()) laser.off();
        else exit();
        return;
      case 'laser':
        laser.hold();
        return;
      case 'pins':
        return;
    }
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.isComposing || isEditable(event.target)) return;
    // A focused bar button takes Space and Enter as a press, like any button.
    if ((event.key === ' ' || event.key === 'Enter') && event.target instanceof Element && event.target.closest('button, [role="button"], [role="combobox"]')) return;
    // The arrows between a chart's points are the chart's: the card prevents the ones it takes.
    if (event.defaultPrevented) return;
    const action = presentKeyAction({ key: event.key, shift: event.shiftKey, ctrl: event.ctrlKey, meta: event.metaKey, alt: event.altKey, keys: 'sequence' });
    if (action === null) {
      showBar();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    runKey(action);
  };
  // Bubbling, after the cards: a number's own arrow keys (move between a chart's points) are taken first.
  root.addEventListener('keydown', onKeyDown);

  // ---------------------------------------------------------------- the stage's size
  const resized = new ResizeObserver(() => {
    const frameWidth = Math.floor(frame.clientWidth - paddingOf(frame));
    if (frameWidth > 0 && frameWidth !== width) {
      width = frameWidth;
      paintSlide(slide === null);
    }
    paint();
  });

  // ---------------------------------------------------------------- following the page
  const update = (): void => {
    if (disposed || exited) return;
    const next = presentSlidesOf(options.definition());
    const place = reconcileSlide(index, next.length);
    if (place === null) {
      options.onMessage(PRESENT_WORDS.nothing);
      exit();
      return;
    }
    // New numbers or a new story: the words asked again.
    wordsRun += 1;
    words.clear();
    askedNumbers.clear();
    const same = next.length === slides.length && next.every((entry, i) => entry.kind === slides[i]?.kind && entry.name === slides[i]?.name);
    slides = next;
    const moved = place !== index;
    index = place;
    paintSlide(moved || !same);
    paint();
  };

  // ---------------------------------------------------------------- exit
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  const exit = (): void => {
    if (exited) return;
    exited = true;
    const finish = (): void => {
      closeTimer = null;
      if (disposed) return;
      const last = index;
      dispose();
      options.onExit(last);
    };
    // The stage fades out (styles.css) before the page comes back; nothing on it takes a key or a press meanwhile.
    if (reducedMotion()) {
      finish();
      return;
    }
    root.dataset.closing = 'true';
    root.inert = true;
    closeTimer = setTimeout(finish, PRESENT_FADE_MS);
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    if (closeTimer !== null) clearTimeout(closeTimer);
    if (idleTimer !== null) clearTimeout(idleTimer);
    if (noticeTimer !== null) clearTimeout(noticeTimer);
    resized.disconnect();
    laser.dispose();
    root.removeEventListener('keydown', onKeyDown);
    slide?.dispose();
    slide = null;
    bar.dispose();
    root.remove();
  };

  resized.observe(frame);
  paint();
  queueMicrotask(() => {
    if (disposed) return;
    root.focus({ preventScroll: true });
    const current = slideOf();
    if (current !== null) announce(`${stepCounter(index, slides.length)}: ${current.name}.`);
  });

  return { el: root, update, current: () => index, exit, dispose };
};

/** The frame's own side padding, so the slide is planned at the width it has. */
const paddingOf = (el: HTMLElement): number => {
  const style = getComputedStyle(el);
  return (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
};
