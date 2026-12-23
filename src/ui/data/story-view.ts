// The Story view of a data page (documentation/specs/phase-4-data.md "Views: dashboard and story", technical AD-D15): the
// agent's story, one step per screen height, each a short text and one or two parts drawn by the same part cards as the
// dashboard. Scroll, the arrow keys, Page Down or the Previous and Next buttons move from step to step; the counter
// says "3 of 6"; the step on show is the one that holds focus of the eye (the others sit back a little, calmly, over
// 240 ms). Under reduced motion the steps simply stack, with no snapping, easing or smooth scrolling.
//
// A step with filters of its own shows them as chips and asks the service for its numbers with them on top of the
// page's. Its bars don't filter on a press (the step holds them as the agent set them); a number still traces.
//
// The numbers inside a step's words (`{{revenue:money}}`) are worked out by the service, which knows their units: the
// view asks `stepScript` for the step's read-aloud line and shows its words without the title. A step with no numbers in
// its words needs no question. While the answer is on its way the words are a skeleton; if it fails the placeholders say
// "n/a" and the rest reads as written.
//
// `createStepSlide` is the one step, drawn at a width: the Story view stacks them, Present puts one on stage.

import type { PartResult } from '../../shared/api.ts';
import { planDataView, type PlannedPart, type ViewPlan } from '../../shared/data/view-plan.ts';
import { h } from '../components/dom.ts';
import { btn, iconBtn } from '../components/kit.ts';
import { rowDefinition, type PresentSlide } from '../model/data-present-model.ts';
import { clampStep, currentStepAt, NO_STORY, stepAfter, stepAnnouncement, stepCounter, stepWithoutValues, stepWords, storyKeyAction, storyStepsOf, STORY_WIDTH_MAX, type StoryStepRef } from '../model/data-story-model.ts';
import type { ScriptItem } from '../model/read-aloud-model.ts';
import { whenIdle } from './idle.ts';
import { createPartCard, type PartCard, type PartCardDeps } from './part-card.ts';

// ---------------------------------------------------------------- one step

/** A step's words: plain (no numbers in them), waiting for the service, worked out (as the service said them, title first), or not worked out. */
export type StepText = { state: 'plain' } | { state: 'loading' } | { state: 'ready'; spoken: string } | { state: 'failed' };

export type SlideInput = {
  slug: string;
  title: string;
  definition: unknown;
  results: readonly PartResult[] | null;
  /** The area the slide is drawn in; it is drawn at most `maxWidth` wide (`STORY_WIDTH_MAX` unless said). */
  width: number;
  maxWidth?: number;
  /** Present on a page with no story: the slide is one layout row, not a step. */
  row?: Extract<PresentSlide, { kind: 'row' }>;
  /** 1-based, as the plan names a step. */
  step: number;
  locale: string;
  timeZone: string;
  text: StepText;
  /** The filters this slide is drawn under, said under its title. */
  chips?: readonly SlideChip[];
  /** The step has filters of its own. */
  filtered?: boolean;
};

export type SlideChip = { label: string; text: string; name: string; tone?: 'normal' | 'warning'; note?: string | null; pending?: boolean };

export type StepSlide = {
  el: HTMLElement;
  update: (input: SlideInput) => void;
  /** The step's own title as drawn (null when it has none). */
  title: () => string | null;
  /** The parts drawn on this step, in order. */
  parts: () => readonly PlannedPart[];
  marks: (partId: string) => HTMLButtonElement[];
  /** Light the words of the step (`null` part, `true`) or one part, or nothing. */
  setReading: (part: string | null | false) => void;
  setNear: (near: boolean) => void;
  drawNow: () => boolean;
  waiting: () => boolean;
  dispose: () => void;
};

export const createStepSlide = (cardDeps: PartCardDeps, label: { index: number; total: number; kind?: 'step' | 'row' }): StepSlide => {
  const title = h('h2', { class: 'dc-story-title', hidden: true });
  const words = h('div', { class: 'dc-story-words' });
  const chips = h('ul', { class: 'dc-data-chips dc-story-chips', 'aria-label': 'Filters on this step', hidden: true });
  const grid = h('div', { class: 'dc-data-grid dc-story-grid' });
  const inner = h('div', { class: 'dc-story-inner' }, h('header', { class: 'dc-story-head' }, title, chips, words), grid);
  const el = h('section', { class: 'dc-story-step', 'data-step': String(label.index), role: 'group' }, inner);
  const cards = new Map<string, PartCard>();
  let plan: ViewPlan | null = null;
  let wordsKey = '';
  let chipsKey = '';
  let near = false;
  let filtered = false;
  // The page's "why n/a" and click hint are about its own numbers, not a filtered step's.
  const deps: PartCardDeps = {
    ...cardDeps,
    markHint: (mark) => (filtered ? null : (cardDeps.markHint?.(mark) ?? null)),
    whyMissing: (part) => (filtered ? null : (cardDeps.whyMissing?.(part) ?? null)),
  };

  const paintWords = (text: StepText, raw: string, stepTitle: string | null): void => {
    const worked = text.state === 'ready' ? stepWords(text.spoken, stepTitle) : '';
    const key = text.state === 'ready' ? `ready:${worked}` : text.state === 'plain' ? `plain:${raw}` : text.state === 'failed' ? `failed:${raw}` : 'loading';
    if (key === wordsKey) return;
    wordsKey = key;
    if (text.state === 'loading') {
      words.dataset.state = 'loading';
      words.replaceChildren(h('span', { class: 'dc-skel dc-story-skel', 'aria-hidden': 'true' }), h('span', { class: 'dc-skel dc-story-skel dc-story-skel-short', 'aria-hidden': 'true' }), h('span', { class: 'dc-sr-only' }, 'Working out the numbers in this step.'));
      return;
    }
    words.dataset.state = text.state;
    const lines = text.state === 'ready' ? worked.split('\n') : (text.state === 'failed' ? stepWithoutValues(raw) : raw).split('\n');
    words.replaceChildren(...lines.filter((line) => line.trim() !== '').map((line) => h('p', { class: 'dc-story-text' }, line)));
  };

  const paintChips = (list: readonly SlideChip[]): void => {
    const key = JSON.stringify(list);
    if (key === chipsKey) return;
    chipsKey = key;
    chips.hidden = list.length === 0;
    chips.replaceChildren(...list.map((chip) => h('li', { class: 'dc-data-filter', 'data-tone': chip.tone ?? 'normal', 'data-pending': chip.pending === true ? 'true' : null, title: chip.note == null ? chip.name : `${chip.name}. ${chip.note}` }, `${chip.label}: ${chip.text}`)));
  };

  const update = (input: SlideInput): void => {
    filtered = input.filtered === true;
    el.toggleAttribute('data-filtered', filtered);
    paintChips(input.chips ?? []);
    const width = Math.min(Math.max(1, input.width), input.maxWidth ?? STORY_WIDTH_MAX);
    plan =
      input.row === undefined
        ? planDataView({ slug: input.slug, title: input.title, definition: input.definition, results: input.results, width, view: { kind: 'step', step: input.step }, locale: input.locale, timeZone: input.timeZone })
        : planDataView({ slug: input.slug, title: input.title, definition: rowDefinition(input.definition, input.row), results: input.results, width, view: { kind: 'dashboard' }, locale: input.locale, timeZone: input.timeZone });
    const story = plan.header.story;
    const stepTitle = story?.title ?? null;
    title.hidden = stepTitle === null;
    if (title.textContent !== (stepTitle ?? '')) title.textContent = stepTitle ?? '';
    el.setAttribute('aria-label', label.kind === 'row' ? `Row ${label.index + 1} of ${label.total}` : stepAnnouncement(label.index, label.total, stepTitle));
    el.style.setProperty('--dc-story-w', `${plan.width}px`);
    el.style.setProperty('--dc-story-pad', `${plan.padding}px`);
    paintWords(input.text, story?.text ?? '', stepTitle);
    grid.style.height = `${plan.height}px`;
    const seen = new Set<string>();
    for (const part of plan.parts) {
      seen.add(part.id);
      let card = cards.get(part.id);
      if (card === undefined) {
        card = createPartCard(part, deps);
        cards.set(part.id, card);
        grid.append(card.el);
        card.setNear(near);
      }
      card.update(part, plan.header, input.results?.find((r) => r.part === part.id)?.data ?? null);
    }
    for (const [id, card] of cards) {
      if (seen.has(id)) continue;
      card.dispose();
      cards.delete(id);
    }
  };

  return {
    el,
    update,
    title: () => (title.hidden ? null : title.textContent),
    parts: () => plan?.parts ?? [],
    marks: (partId) => cards.get(partId)?.marks() ?? [],
    setReading: (part) => {
      words.toggleAttribute('data-reading', part === null);
      for (const [id, card] of cards) card.el.toggleAttribute('data-reading', part !== false && part !== null && id === part);
    },
    setNear: (next) => {
      near = next;
      for (const card of cards.values()) card.setNear(next);
    },
    drawNow: () => {
      for (const card of cards.values()) if (card.drawNow()) return true;
      return false;
    },
    waiting: () => [...cards.values()].some((card) => card.waiting()),
    dispose: () => {
      for (const card of cards.values()) card.dispose();
      cards.clear();
      el.remove();
    },
  };
};

/** What a filtered step's parts show when its numbers couldn't be asked for. */
export const failedResults = (definition: unknown, step: number): PartResult[] => {
  const story = typeof definition === 'object' && definition !== null ? (definition as { story?: unknown }).story : null;
  const one = Array.isArray(story) ? (story[step] as { parts?: unknown } | undefined) : undefined;
  return (Array.isArray(one?.parts) ? one.parts : []).filter((id): id is string => typeof id === 'string').map((part) => ({ part, state: 'error', message: 'Couldn’t work out these numbers.', asOf: null, stale: false, data: null }));
};

// ---------------------------------------------------------------- the Story view

export type StoryInput = { slug: string; title: string; definition: unknown; results: readonly PartResult[] | null };

export type StoryViewDeps = {
  cardDeps: PartCardDeps;
  /** The service's read-aloud script for one step (cached by the page), whose first line holds the step's words. */
  stepScript: (stepId: string) => Promise<readonly ScriptItem[]>;
  /** A filtered step's numbers, worked out with its filters on top of the page's. */
  stepResults: (stepId: string) => Promise<readonly PartResult[]>;
  /** The step's own filters and the chips that say them. */
  stepFilters: (step: StoryStepRef) => { filtered: boolean; chips: readonly SlideChip[] };
  /** The step on show changed (the counter, the screen reader's line, and what the page keeps). */
  onStep: (index: number, total: number, title: string | null) => void;
  /** Ask the agent to write a story: the empty state's one action. */
  onAsk: () => void;
};

export type StoryView = {
  el: HTMLElement;
  update: (input: StoryInput) => void;
  steps: () => number;
  current: () => number;
  goTo: (index: number, how?: 'smooth' | 'instant') => void;
  /** Move one step, or to an end; the key model's names. */
  move: (action: 'next' | 'previous' | 'first' | 'last') => void;
  /** The step's slide, for the page to light the part being read. */
  setReading: (step: number, part: string | null | false) => void;
  /** The parts drawn on step `index`. */
  partsOf: (index: number) => readonly PlannedPart[];
  stepId: (index: number) => string | null;
  titleOf: (index: number) => string | null;
  marks: (partId: string) => HTMLButtonElement[];
  focus: () => void;
  /** The numbers changed: a step's words are asked again. */
  refresh: () => void;
  dispose: () => void;
};

const reducedMotion = (): boolean => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** How long after the last scroll event a move counts as finished (when the browser has no `scrollend`). */
const SETTLE_MS = 160;

export const createStoryView = (deps: StoryViewDeps): StoryView => {
  const scroller = h('div', { class: 'dc-story-scroll', tabindex: '0', role: 'region', 'aria-label': 'Story' });
  const empty = h('div', { class: 'dc-data-screen dc-story-empty', hidden: true }, h('p', { class: 'dc-data-screen-text' }, NO_STORY), h('div', { class: 'dc-row-actions' }, btn({ label: 'Ask the agent', variant: 'outline', size: 'sm', icon: 'chat', onClick: () => deps.onAsk() }).el));
  const previous = iconBtn({ icon: 'chevron-left', label: 'Previous step', size: 'md', onClick: () => move('previous') });
  const counter = h('span', { class: 'dc-story-counter', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
  const next = iconBtn({ icon: 'chevron-right', label: 'Next step', size: 'md', onClick: () => move('next') });
  const nav = h('nav', { class: 'dc-story-nav', 'aria-label': 'Story steps' }, previous, counter, next);
  const el = h('div', { class: 'dc-story', 'data-state': 'empty', hidden: true }, scroller, empty, nav);

  const slides: StepSlide[] = [];
  let refs: StoryStepRef[] = [];
  let input: StoryInput | null = null;
  let index = 0;
  let width = 0;
  let disposed = false;
  /** The step a move is heading for, until the scroll settles. */
  let heading: number | null = null;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;
  let idle: (() => void) | null = null;
  /** Each step's words, by index. */
  const texts = new Map<number, StepText>();
  /** A filtered step's numbers, by index: the ones on show stay until the new ones arrive. */
  const numbers = new Map<number, readonly PartResult[]>();
  /** The steps already answered since the page's numbers last changed. */
  const answered = new Set<number>();
  let textRun = 0;
  /** The step being asked about now. */
  let pendingText: number | null = null;
  let lastResults: readonly PartResult[] | null | undefined;

  const total = (): number => slides.length;
  const stepTitle = (i: number): string | null => slides[i]?.title() ?? null;

  const textOf = (ref: StoryStepRef): StepText => (ref.hasValues && ref.id !== null ? (texts.get(ref.index) ?? { state: 'loading' }) : ref.hasValues ? { state: 'failed' } : { state: 'plain' });

  const paintNav = (): void => {
    const count = total();
    counter.textContent = count === 0 ? '' : stepCounter(index, count);
    previous.disabled = index <= 0;
    next.disabled = index >= count - 1;
    nav.hidden = count <= 1;
  };

  /** The step on show and its neighbours draw at once; the rest take their turn in idle time. */
  const settle = (): void => {
    slides.forEach((slide, i) => {
      slide.el.toggleAttribute('data-current', i === index);
      if (i === index) slide.el.setAttribute('aria-current', 'step');
      else slide.el.removeAttribute('aria-current');
      slide.setNear(Math.abs(i - index) <= 1);
    });
    drainLater();
  };
  const drainLater = (): void => {
    if (idle !== null || disposed) return;
    idle = whenIdle(() => {
      idle = null;
      for (const slide of slides) {
        if (slide.drawNow()) {
          drainLater();
          return;
        }
      }
    });
  };

  const setIndex = (value: number, announce: boolean): void => {
    const clamped = clampStep(value, total());
    const changed = clamped !== index;
    index = clamped;
    settle();
    paintNav();
    if (changed || announce) deps.onStep(index, total(), stepTitle(index));
    pumpTexts();
  };

  // ------------------------------------------------------------ the steps that need the service
  /** A step needs it for the numbers in its words, or for its own filters. The one on show first, then those nearest it. */
  const pumpTexts = (): void => {
    const mine = textRun;
    const order = refs.filter((ref) => ref.id !== null && !answered.has(ref.index) && (ref.hasValues || deps.stepFilters(ref).filtered)).sort((a, b) => Math.abs(a.index - index) - Math.abs(b.index - index));
    const ref = order[0];
    if (ref === undefined || ref.id === null || disposed) return;
    // One question at a time; the answer starts the next. A step already asked stays `loading` until it answers.
    if (pendingText !== null) return;
    pendingText = ref.index;
    const id = ref.id;
    const filtered = deps.stepFilters(ref).filtered;
    const words = ref.hasValues
      ? deps
          .stepScript(id)
          .then((script) => {
            if (mine !== textRun || disposed) return;
            const first = script.find((line) => line.part === null);
            texts.set(ref.index, first === undefined ? { state: 'failed' } : { state: 'ready', spoken: first.text });
          })
          .catch(() => {
            if (mine !== textRun || disposed) return;
            texts.set(ref.index, { state: 'failed' });
          })
      : Promise.resolve();
    const values = filtered
      ? deps
          .stepResults(id)
          .then((results) => {
            if (mine === textRun && !disposed) numbers.set(ref.index, results);
          })
          .catch(() => {
            // Each part says it couldn't be worked out, never the page's numbers in the step's place.
            if (mine === textRun && !disposed) numbers.set(ref.index, failedResults(input?.definition, ref.index));
          })
      : Promise.resolve();
    void Promise.all([words, values]).then(() => {
      if (mine !== textRun) return;
      answered.add(ref.index);
      pendingText = null;
      redraw();
      pumpTexts();
    });
  };

  // ------------------------------------------------------------ drawing
  const redraw = (): void => {
    if (input === null || disposed) return;
    const count = refs.length;
    el.hidden = false;
    el.dataset.state = count === 0 ? 'empty' : 'ready';
    scroller.hidden = count === 0;
    empty.hidden = count !== 0;
    // Not laid out yet (it was hidden): the steps are drawn when the first width arrives.
    if (count > 0 && width <= 0) return;
    while (slides.length > count) slides.pop()?.dispose();
    for (let i = 0; i < count; i += 1) {
      let slide = slides[i];
      if (slide === undefined) {
        slide = createStepSlide(deps.cardDeps, { index: i, total: count });
        slides[i] = slide;
        scroller.append(slide.el);
      }
      const ref = refs[i];
      const own = ref === undefined ? { filtered: false, chips: [] } : deps.stepFilters(ref);
      const results = own.filtered ? (numbers.get(i) ?? null) : input.results;
      slide.update({ slug: input.slug, title: input.title, definition: input.definition, results, width, step: i + 1, locale: deps.cardDeps.locale, timeZone: deps.cardDeps.timeZone, text: ref === undefined ? { state: 'plain' } : textOf(ref), chips: own.chips, filtered: own.filtered });
    }
    index = clampStep(index, count);
    settle();
    paintNav();
  };

  const update = (next: StoryInput): void => {
    const changed = input === null || input.definition !== next.definition || next.results !== lastResults;
    input = next;
    refs = storyStepsOf(next.definition);
    // New numbers or a new story: the steps are asked about again. A new width alone asks nothing.
    if (changed) {
      texts.clear();
      answered.clear();
      textRun += 1;
      pendingText = null;
    }
    lastResults = next.results;
    redraw();
    pumpTexts();
  };

  // ------------------------------------------------------------ moving
  const scrollTo = (i: number, how: 'smooth' | 'instant'): void => {
    const slide = slides[i];
    if (slide === undefined) return;
    heading = i;
    const behavior: ScrollBehavior = how === 'smooth' && !reducedMotion() ? 'smooth' : 'auto';
    scroller.scrollTo({ top: slide.el.offsetTop, behavior });
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => (heading = null), behavior === 'smooth' ? 700 : SETTLE_MS);
  };
  const goTo = (value: number, how: 'smooth' | 'instant' = 'smooth'): void => {
    const clamped = clampStep(value, total());
    setIndex(clamped, false);
    scrollTo(clamped, how);
  };
  const move = (action: 'next' | 'previous' | 'first' | 'last'): void => {
    const target = stepAfter(index, total(), action);
    if (target !== index) goTo(target);
  };

  const onScroll = (): void => {
    if (frame !== 0) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (disposed) return;
      if (heading !== null) {
        // A move the page started is on its way: the counter already says where it lands.
        clearTimeout(settleTimer);
        settleTimer = setTimeout(() => (heading = null), SETTLE_MS);
        return;
      }
      setIndex(currentStepAt(slides.map((slide) => slide.el.offsetTop), scroller.scrollTop, scroller.clientHeight), false);
    });
  };
  scroller.addEventListener('scroll', onScroll, { passive: true });

  scroller.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing) return;
    // A number's own arrows (between a chart's points), a link, a field: they keep their keys.
    const target = event.target;
    if (target instanceof Element && target !== scroller && target.closest('input, textarea, select, [contenteditable="true"], [role="menu"], .dc-data-rows')) return;
    const action = storyKeyAction({ key: event.key, ctrl: event.ctrlKey, meta: event.metaKey, alt: event.altKey });
    if (action === null || total() === 0) return;
    // Arrow keys on a number are the chart's (the card prevents the ones it takes); anything else steps.
    event.preventDefault();
    move(action);
  });

  // The area the steps are drawn in: each step is at least as tall as the scroller, so one fills the screen.
  const resize = new ResizeObserver(() => {
    const w = Math.round(scroller.clientWidth);
    scroller.style.setProperty('--dc-story-h', `${Math.round(scroller.clientHeight)}px`);
    if (w > 0 && w !== width) {
      width = w;
      redraw();
    }
  });
  resize.observe(scroller);

  return {
    el,
    update,
    steps: total,
    current: () => index,
    goTo,
    move,
    setReading: (step, part) => {
      slides.forEach((slide, i) => slide.setReading(i === step ? part : false));
      if (part !== false && step !== index) goTo(step);
    },
    partsOf: (i) => slides[i]?.parts() ?? [],
    stepId: (i) => refs[i]?.id ?? null,
    titleOf: stepTitle,
    marks: (partId) => slides.flatMap((slide) => slide.marks(partId)),
    focus: () => scroller.focus({ preventScroll: true }),
    refresh: () => {
      texts.clear();
      answered.clear();
      textRun += 1;
      pendingText = null;
      redraw();
      pumpTexts();
    },
    dispose: () => {
      disposed = true;
      clearTimeout(settleTimer);
      cancelAnimationFrame(frame);
      idle?.();
      resize.disconnect();
      for (const slide of slides) slide.dispose();
      slides.length = 0;
      el.remove();
    },
  };
};
