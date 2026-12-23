// What the watch bar says and which controls it shows (documentation/specs/phase-5-watch.md, part 2 "The bar"): one view
// from the build strip's view, the player's state and the user's choice. Pure: no DOM, no clock. The choice itself
// (`createWatchPrefs`) is here too, so the bar and Settings share one value in a frame.

import { DEFAULT_WATCH_PREFS, readWatchPrefs, saveWatchPrefs, type WatchPrefs, type WatchPrefsStore } from '../../guest/watch/prefs.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import type { WatchStep, WatchWord } from '../../shared/watch/types.ts';
import type { BuildAction, BuildTone, BuildView } from './build-strip-model.ts';
import { plural } from './format.ts';

/** What the bar reads of the player; its `WatchState` (src/guest/watch/player.ts) fits. */
export type WatchPlayback = {
  phase: 'idle' | 'playing' | 'paused';
  step: WatchStep | null;
  at: number;
  of: number;
  waiting: number;
  pass: number;
  added: number;
  speed: 1 | 2;
  turn: 'none' | 'started' | 'ended';
  canReplay: boolean;
};

/** A sentence that stays for a while: just turned off, or the turn's playback is over. */
export type WatchNote = 'off' | 'finished' | null;

/** In the order they stand in the bar, which is also the order focus moves on when one goes. */
export const WATCH_CONTROLS = ['open-chat', 'dismiss', 'pause', 'play', 'speed', 'skip', 'stop', 'watch', 'turn-on', 'again', 'more'] as const;
export type WatchControl = (typeof WATCH_CONTROLS)[number];
/** What the "More" menu holds. */
export type WatchMenuItem = 'speed' | 'skip' | 'stop';

export type WatchBarView = {
  mode: 'hidden' | 'build' | 'playing' | 'paused' | 'finished' | 'off';
  /** The words shown; `title` is the whole of them, or the path a build line names. */
  text: string;
  title: string;
  /** "5 of 10"; the first thing to go when there is no room. */
  count: string | null;
  /** 0 to 1, for the thin line; null when nothing plays. */
  progress: number | null;
  detail: string | null;
  elapsed: string | null;
  tone: BuildTone;
  controls: readonly WatchControl[];
  menu: readonly WatchMenuItem[];
  /** What the live region says for this state; null leaves it alone (a playback says one sentence per save instead). */
  say: string | null;
};

export type WatchBarInput = {
  build: BuildView;
  play: WatchPlayback | null;
  on: boolean;
  note: WatchNote;
  /** The rail, a phone, or a page too narrow for the whole bar: short words, and a menu for all but Pause. */
  compact: boolean;
};

/** How long "Finished" stays (longer while hovered or focused), and how long "Watching is off" does. */
export const FINISHED_MS = 8_000;
export const OFF_NOTE_MS = 6_000;
/** A page narrower than this gets the short bar. */
export const WATCH_BAR_FULL_MIN_PX = 760;

export const WATCH_OFF_TEXT = 'Watching is off. New work just appears.';
export const PAUSE_TITLE = 'The agent keeps working.';

const NAME_MAX = { full: 80, short: 40 } as const;

// ---- words ----

/** The agent's own words on one line, without display controls, cut between whole characters. */
const shownName = (raw: string | null, max: number): string | null => {
  const line = stripDisplayControls((raw ?? '').replace(/\s+/g, ' ')).trim();
  if (line === '') return null;
  const chars = [...line];
  return chars.length <= max ? line : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
};

const NOUNS: Record<WatchWord, { one: string; many: string; a: string }> = {
  section: { one: 'section', many: 'sections', a: 'a section' },
  note: { one: 'note', many: 'notes', a: 'a note' },
  text: { one: 'piece of text', many: 'pieces of text', a: 'text' },
  heading: { one: 'heading', many: 'headings', a: 'a heading' },
  shape: { one: 'shape', many: 'shapes', a: 'a shape' },
  arrow: { one: 'arrow', many: 'arrows', a: 'an arrow' },
  picture: { one: 'picture', many: 'pictures', a: 'a picture' },
  'mind-map': { one: 'mind map', many: 'mind maps', a: 'a mind map' },
  topic: { one: 'topic', many: 'topics', a: 'a topic' },
  item: { one: 'item', many: 'items', a: 'an item' },
  screen: { one: 'screen', many: 'screens', a: 'a screen' },
  'screen-size': { one: 'screen size', many: 'screen sizes', a: 'a screen size' },
  drawings: { one: 'drawing', many: 'drawings', a: 'notes to the canvas' },
  number: { one: 'number', many: 'numbers', a: 'a number' },
  chart: { one: 'chart', many: 'charts', a: 'a chart' },
  table: { one: 'table', many: 'tables', a: 'a table' },
  part: { one: 'part', many: 'parts', a: 'a part' },
  page: { one: 'page', many: 'pages', a: 'a page' },
};

/** "the Checkout screen", "Checkout, Phone", "3 notes", "a note". */
const thing = (key: WatchWord, name: string | null, count: number): string => {
  const noun = NOUNS[key];
  if (count > 1) return plural(count, noun.one, noun.many);
  if (name === null) return noun.a;
  if (key === 'screen' || key === 'number' || key === 'table' || key === 'section') return `the ${name} ${noun.one}`;
  return key === 'screen-size' || key === 'chart' || key === 'part' ? name : noun.a;
};

/** The bar's words for one step: "Adding the Checkout screen", "Drawing Revenue by region", "Removed 3 items". */
export const stepText = (step: WatchStep, max: number = NAME_MAX.full): string => {
  const { key, count } = step.words;
  const name = shownName(step.words.name, max);
  if (key === 'page') return 'Redrew the page';
  if (key === 'drawings' && step.kind !== 'remove') return step.kind === 'change' ? 'Updating the notes on the canvas' : 'Adding notes to the canvas';
  switch (step.kind) {
    case 'remove':
      return `Removed ${thing(key, name, count)}`;
    case 'change':
      return `Updating ${thing(key, name, count)}`;
    case 'add':
    case 'note':
      return `${key === 'chart' ? 'Drawing' : 'Adding'} ${thing(key, name, count)}`;
  }
};

const listed = (words: readonly string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1) ?? ''}`);

/** More kinds than this in one save are read as "24 items". */
const KINDS_SAID_MAX = 3;

/** One sentence for one save, for the live region: "The agent added 2 sections and 8 notes." */
export const saveSentence = (steps: readonly WatchStep[]): string => {
  if (steps.some((step) => step.words.key === 'page')) return 'The agent redrew the page.';
  const counted = (kinds: readonly WatchStep['kind'][]): string | null => {
    const counts = new Map<WatchWord, number>();
    for (const step of steps) if (kinds.includes(step.kind)) counts.set(step.words.key, (counts.get(step.words.key) ?? 0) + step.words.count);
    if (counts.size === 0) return null;
    if (counts.size > KINDS_SAID_MAX) return plural([...counts.values()].reduce((sum, count) => sum + count, 0), 'item');
    return listed([...counts].map(([key, count]) => plural(count, NOUNS[key].one, NOUNS[key].many)));
  };
  const parts = [
    ['added', counted(['add', 'note'])],
    ['changed', counted(['change'])],
    ['removed', counted(['remove'])],
  ].flatMap(([verb, what]) => (what === null ? [] : [`${verb} ${what}`]));
  return parts.length === 0 ? '' : `The agent ${parts.length > 2 ? `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1) ?? ''}` : parts.join(' and ')}.`;
};

// ---- the view ----

/** These need the user, or say the picture can't be trusted: their words and buttons win over the playback's. */
const WINS: ReadonlySet<BuildView['phase']> = new Set(['question', 'permission', 'failed', 'offline']);
const WORKING: ReadonlySet<BuildView['phase']> = new Set(['working', 'writing', 'retrying']);

const HIDDEN: WatchBarView = { mode: 'hidden', text: '', title: '', count: null, progress: null, detail: null, elapsed: null, tone: 'info', controls: [], menu: [], say: '' };

const actionsOf = (actions: readonly BuildAction[]): WatchControl[] => [...actions];

const buildLine = (input: WatchBarInput): WatchBarView => {
  const { build, on, compact } = input;
  if (build.phase === 'hidden') return HIDDEN;
  const working = WORKING.has(build.phase);
  // With watching on, each save has its own sentence, so the file names the strip would read out stay quiet.
  const sentence = on && (build.phase === 'working' || build.phase === 'writing') ? 'The agent is working' : build.announce;
  return {
    ...HIDDEN,
    mode: 'build',
    text: compact ? build.pill : build.text,
    title: build.title ?? build.text,
    detail: compact ? null : build.detail,
    elapsed: build.elapsed,
    tone: build.tone,
    controls: [...actionsOf(build.actions), ...(working ? [on ? 'more' : 'watch'] as const : [])],
    menu: working && on ? ['stop'] : [],
    // The short bar says its short words, as the strip does.
    say: compact && sentence === build.text ? build.pill : sentence,
  };
};

const pausedText = (play: WatchPlayback, compact: boolean): string => {
  if (compact) return play.waiting > 0 ? `Paused. ${play.waiting} waiting` : 'Paused';
  const waiting = play.waiting > 0 ? ` ${plural(play.waiting, 'change')} waiting` : '';
  return `Paused.${play.turn === 'ended' ? ' The agent has finished.' : ''}${waiting}`;
};

export const watchBarView = (input: WatchBarInput): WatchBarView => {
  const { build, play, on, note, compact } = input;
  if (WINS.has(build.phase)) return buildLine(input);
  if (!on) {
    if (note !== 'off') return buildLine(input);
    return { ...HIDDEN, mode: 'off', text: compact ? 'Watching is off' : WATCH_OFF_TEXT, title: WATCH_OFF_TEXT, controls: ['turn-on'], say: WATCH_OFF_TEXT };
  }
  if (play !== null && play.phase !== 'idle') {
    const paused = play.phase === 'paused';
    const words = play.step === null ? 'The agent is working' : stepText(play.step, compact ? NAME_MAX.short : NAME_MAX.full);
    const pass = play.pass > 1 ? `Pass ${play.pass}: ` : '';
    const text = paused ? pausedText(play, compact) : compact ? words : `${pass}${words}`;
    return {
      ...HIDDEN,
      mode: paused ? 'paused' : 'playing',
      text,
      title: paused ? pausedText(play, false) : `${pass}${play.step === null ? words : stepText(play.step)}`,
      count: !paused && play.of > 0 ? `${play.at} of ${play.of}` : null,
      progress: play.of > 0 ? Math.min(1, Math.max(0, play.at / play.of)) : 0,
      controls: compact ? [paused ? 'play' : 'pause', 'more'] : [paused ? 'play' : 'pause', 'speed', 'skip', 'stop'],
      menu: compact ? ['speed', 'skip', 'stop'] : [],
      say: null,
    };
  }
  if (play !== null && note === 'finished') {
    const text = play.added > 0 ? `Finished. ${plural(play.added, 'item')} added` : 'Finished';
    const said = play.added > 0 ? `The agent has finished. ${plural(play.added, 'item')} added.` : 'The agent has finished.';
    return { ...HIDDEN, mode: 'finished', text, title: text, tone: 'success', controls: play.canReplay ? ['again'] : [], say: said };
  }
  return buildLine(input);
};

/** The turn's playback has just come to its end: the last step played, or the turn ended with nothing left to play. */
export const justFinished = (before: WatchPlayback | null, after: WatchPlayback): boolean =>
  after.turn === 'ended' && after.phase === 'idle' && after.pass > 0 && before !== null && (before.phase !== 'idle' || before.turn !== 'ended');

/** Pause and Play stand in one place. */
const PAIRED: Partial<Record<WatchControl, WatchControl>> = { pause: 'play', play: 'pause' };

/** Where focus goes when the control that had it is gone: the one that took its place, else the next one shown, else the last one before it, else the view (null). */
export const focusAfter = (gone: WatchControl, shown: readonly WatchControl[]): WatchControl | null => {
  const pair = PAIRED[gone];
  if (pair !== undefined && shown.includes(pair)) return pair;
  const place = WATCH_CONTROLS.indexOf(gone);
  const inOrder = WATCH_CONTROLS.filter((control) => shown.includes(control));
  return inOrder.find((control) => WATCH_CONTROLS.indexOf(control) > place) ?? inOrder.at(-1) ?? null;
};

// ---- the choice ----

export type WatchPrefsState = {
  get: () => WatchPrefs;
  subscribe: (listener: (prefs: WatchPrefs) => void) => () => void;
  set: (next: Partial<WatchPrefs>) => void;
  /** Reads what was saved, here or in the other frame. A choice made while it reads stands. */
  load: () => Promise<void>;
};

export const createWatchPrefs = (storage: WatchPrefsStore): WatchPrefsState => {
  let prefs: WatchPrefs = { ...DEFAULT_WATCH_PREFS };
  let changes = 0;
  const listeners = new Set<(prefs: WatchPrefs) => void>();
  const apply = (next: WatchPrefs): boolean => {
    if (next.on === prefs.on && next.speed === prefs.speed) return false;
    prefs = next;
    for (const listener of [...listeners]) listener(prefs);
    return true;
  };
  return {
    get: () => prefs,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: (next) => {
      changes += 1;
      if (apply({ ...prefs, ...next })) void saveWatchPrefs(storage, prefs);
    },
    load: async () => {
      const asked = changes;
      const saved = await readWatchPrefs(storage);
      if (asked === changes) apply(saved);
    },
  };
};
