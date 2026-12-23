// Read aloud on a data page (documentation/specs/phase-4-data.md "Read aloud", technical AD-D15): the browser's own
// speech feature says the service's script (title, each headline number with its label and age, each chart's summary,
// the text parts; in the story the current step, then the next) while the part being said is lit.
//
// - Feature-detected: `speechSynthesis` and `SpeechSynthesisUtterance` must exist and a voice must show up within a
//   second (`model/read-aloud-model.ts`). Without one the button is not offered, and the page says
//   "Read aloud isn’t available on this device." where the user would look for it (the ⋯ menu).
// - Nothing speaks without a press: `toggle()` is only called from a click or a menu choice.
// - Pause, Resume and Stop sit in a small bar over the page while it reads; Esc stops; leaving the page stops.
// - Keyboard focus follows the bar: Pause and Resume trade places under it, and when the reading ends it goes back to
//   the button that started it. Esc is heard on the whole document, but only while a reading is on.
//
// The reader (`model/read-aloud-reader.ts`) has no DOM and is tested with a fake voice; this file is the bar, the
// voice behind the browser's feature and the wiring.

import { h } from '../components/dom.ts';
import { iconBtn } from '../components/kit.ts';
import { detectSpeech, escStops, focusAfter, hasSpeechFeature, isReading, readerStatus, type ReaderControl, type ReaderState, type ScriptItem, type VoiceSource } from '../model/read-aloud-model.ts';
import { createReader, type Reader, type Reading, type SpeechEnv, type UtteranceLike } from '../model/read-aloud-reader.ts';

/**
 * The voice this window has, or null when it has none (no speech feature, or no voice within a second). Never throws:
 * a feature that misbehaves counts as absent.
 */
export const probeSpeech = async (win: Window = window): Promise<SpeechEnv | null> => {
  try {
    if (!hasSpeechFeature(win)) return null;
    const synth: SpeechSynthesis | undefined = win.speechSynthesis;
    // `'speechSynthesis' in window` is true for a name set to nothing: the feature is only there when it can be driven.
    if (synth === undefined || synth === null || typeof synth.getVoices !== 'function' || typeof synth.speak !== 'function') return null;
    const voices: VoiceSource = {
      getVoices: () => synth.getVoices(),
      addEventListener: (type, listener) => synth.addEventListener(type, listener),
      removeEventListener: (type, listener) => synth.removeEventListener(type, listener),
    };
    const heard = await detectSpeech(voices, { set: (run, ms) => win.setTimeout(run, ms), clear: (handle) => win.clearTimeout(handle as number) });
    if (!heard) return null;
    const Utterance = (win as Window & typeof globalThis).SpeechSynthesisUtterance;
    return {
      synth: {
        speak: (utterance) => synth.speak(utterance as unknown as SpeechSynthesisUtterance),
        cancel: () => synth.cancel(),
        pause: () => synth.pause(),
        resume: () => synth.resume(),
      },
      // The browser's utterance has the two handlers the reader sets, with a longer event argument the reader reads `error` from.
      utterance: (text) => new Utterance(text) as unknown as UtteranceLike,
    };
  } catch {
    // A speech feature that throws while it is being looked at counts as absent.
    return null;
  }
};

export type ReadAloudSupport = 'checking' | 'yes' | 'no';

export type ReadAloudOptions = {
  /** The page the bar covers. */
  root: HTMLElement;
  /** The script for what is on show now (the dashboard, or the story's current step). Fetched when Read aloud is pressed. */
  load: () => Promise<readonly ScriptItem[]>;
  /** After a script ends: the next story step's script, moving the page to it, or null when there is none (or no story). */
  next: () => Promise<readonly ScriptItem[] | null>;
  /** The part being said, to light (null: the story step's words, or nothing). */
  onReading: (reading: Reading | null) => void;
  /** What to call the piece being said, for the bar's status line ("Revenue"); null for none. */
  nameOf: (reading: Reading | null) => string | null;
  /** A line for the screen reader's live region. */
  say: (text: string) => void;
  /** Support became known, or the reading changed: repaint the buttons that start it. */
  onChange: () => void;
  /** The button that starts a reading (Read aloud on the page, ⋯ on the rail and phone): focus returns there when the reading ends. */
  returnFocus?: () => HTMLElement | null;
  /** Probe for a voice when this is called, not at once: the page's first draw comes first. Default: at once. */
  defer?: (run: () => void) => () => void;
  /** The window to probe; the page's own. */
  win?: Window;
};

export type ReadAloud = {
  /** The bar over the page (hidden unless a reading is under way or failed). */
  el: HTMLElement;
  support: () => ReadAloudSupport;
  state: () => ReaderState;
  /** The press on Read aloud: starts a reading, or stops the one under way. Does nothing where speech is missing. */
  toggle: () => void;
  stop: () => void;
  dispose: () => void;
};

export const createReadAloud = (options: ReadAloudOptions): ReadAloud => {
  const status = h('span', { class: 'dc-reader-status' });
  const pause = iconBtn({ icon: 'pause', label: 'Pause reading', onClick: () => reader?.pause() });
  const resume = iconBtn({ icon: 'play', label: 'Resume reading', onClick: () => reader?.resume() });
  const stop = iconBtn({ icon: 'close', label: 'Stop reading', onClick: () => reader?.stop() });
  const el = h('div', { class: 'dc-reader', role: 'group', 'aria-label': 'Read aloud', hidden: true }, status, pause, resume, stop);

  let support: ReadAloudSupport = 'checking';
  let reader: Reader | null = null;
  let reading: Reading | null = null;
  let disposed = false;
  let last: ReaderState['kind'] = 'idle';

  // Esc stops a reading, and is the page's own key otherwise. Heard on the document (focus can be anywhere once a
  // button has been pressed), after the page's own handlers: a menu, a sheet or a card that took the Esc has already
  // marked it as handled, so one press never closes two things.
  const onKey = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || reader === null || !escStops(reader.state(), event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    reader.stop();
  };
  const controls: ReadonlyArray<readonly [ReaderControl, HTMLButtonElement]> = [['pause', pause], ['resume', resume], ['stop', stop]];
  let listening = false;
  const paint = (): void => {
    const state = reader?.state() ?? { kind: 'idle' as const };
    // Where focus is inside the bar now, before a button goes: a hidden button drops focus to the page.
    const active = el.ownerDocument.activeElement;
    const focused = controls.find(([, button]) => button === active)?.[0] ?? null;
    el.hidden = state.kind === 'idle';
    status.textContent = readerStatus(state, options.nameOf(reading));
    status.dataset.tone = state.kind === 'failed' ? 'error' : 'plain';
    pause.hidden = state.kind !== 'speaking';
    resume.hidden = state.kind !== 'paused';
    // A failure's bar is closed with its one button; a reading's stops it.
    const label = state.kind === 'failed' ? 'Dismiss' : 'Stop reading';
    stop.setAttribute('aria-label', label);
    stop.title = label;
    el.dataset.state = state.kind;
    // Esc is heard only while a reading is on.
    const on = isReading(state);
    if (on && !listening) el.ownerDocument.addEventListener('keydown', onKey);
    else if (!on && listening) el.ownerDocument.removeEventListener('keydown', onKey);
    listening = on;
    const to = focusAfter(state, focused);
    if (to === 'start') options.returnFocus?.()?.focus({ preventScroll: true });
    else if (to !== null) controls.find(([name]) => name === to)?.[1].focus({ preventScroll: true });
  };

  const onState = (state: ReaderState): void => {
    if (state.kind !== last) {
      if (state.kind === 'loading') options.say('Getting the page ready to read aloud.');
      else if (state.kind === 'paused') options.say('Reading paused.');
      else if (state.kind === 'speaking' && last === 'paused') options.say('Reading again.');
      else if (state.kind === 'idle' && last !== 'failed') options.say('Stopped reading.');
      else if (state.kind === 'failed') options.say(state.message);
    }
    last = state.kind;
    paint();
    options.onChange();
  };

  const probe = (): void => void probeSpeech(options.win ?? window).then((env) => {
    if (disposed) return;
    support = env === null ? 'no' : 'yes';
    if (env !== null) {
      reader = createReader({
        env,
        load: options.load,
        next: options.next,
        onState,
        onReading: (next) => {
          reading = next;
          options.onReading(next);
          paint();
        },
      });
    }
    paint();
    options.onChange();
  });

  let cancelDefer: (() => void) | null = null;
  if (options.defer) cancelDefer = options.defer(probe);
  else probe();

  paint();
  return {
    el,
    support: () => support,
    state: () => reader?.state() ?? { kind: 'idle' },
    toggle: () => {
      if (reader === null) return;
      if (isReading(reader.state())) reader.stop();
      else reader.start();
    },
    stop: () => reader?.stop(),
    dispose: () => {
      disposed = true;
      cancelDefer?.();
      el.ownerDocument.removeEventListener('keydown', onKey);
      listening = false;
      reader?.dispose();
      el.remove();
    },
  };
};
