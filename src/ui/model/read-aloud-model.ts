// Read aloud as pure decisions (documentation/specs/phase-4-data.md "Read aloud", technical AD-D15): whether the device
// has a voice, how the service's script is cut into pieces a speech engine can say, and the reader's states (idle,
// loading, speaking, paused, failed) as one reducer. The window (`src/ui/data/read-aloud.ts`) owns the browser's speech
// feature and the controls; nothing here touches the DOM, a timer of its own or the speech feature, so every rule is a
// table test.

/** What the button says where there is no voice (the phone shells have no speech feature at all). */
export const READ_ALOUD_OFF = 'Read aloud isn’t available on this device.';
/** What the page says when the script holds nothing to read. */
export const READ_ALOUD_EMPTY = 'There is nothing to read aloud on this page yet.';
/** What the page says when the script could not be fetched. */
export const READ_ALOUD_FAILED = 'Couldn’t get the page ready to read aloud.';
/** What the page says when the voice stopped on an error. */
export const READ_ALOUD_VOICE_FAILED = 'The voice stopped. Try Read aloud again.';

/** The most the device gets to say it has a voice: after this with none, the feature is off (AD-D15). */
export const VOICES_WAIT_MS = 1_000;
/** The most text one utterance holds: engines stop speaking long text partway, so a long part is said in pieces. */
export const SPEECH_CHUNK_MAX = 200;
/** The most pieces one reading holds. */
export const SPEECH_CHUNKS_MAX = 400;

// ---------------------------------------------------------------- does the device speak?

/** The slice of `speechSynthesis` that says whether a voice exists. */
export type VoiceSource = {
  getVoices: () => readonly unknown[];
  addEventListener: (type: 'voiceschanged', listener: () => void) => void;
  removeEventListener: (type: 'voiceschanged', listener: () => void) => void;
};

/** What the window has to say whether the feature exists: the two names a browser with speech defines. */
export const hasSpeechFeature = (win: object): boolean => 'speechSynthesis' in win && 'SpeechSynthesisUtterance' in win;

export type Timers = { set: (run: () => void, ms: number) => unknown; clear: (handle: unknown) => void };

/**
 * True when the device has a voice: now, or when the voice list changes within `waitMs`; false when there is no speech
 * feature (`synth` null) or no voice appeared in time. A speech feature that throws counts as none.
 */
export const detectSpeech = (synth: VoiceSource | null, timers: Timers, waitMs: number = VOICES_WAIT_MS): Promise<boolean> =>
  new Promise((resolve) => {
    if (synth === null) {
      resolve(false);
      return;
    }
    const has = (): boolean => {
      try {
        return synth.getVoices().length > 0;
      } catch {
        return false;
      }
    };
    if (has()) {
      resolve(true);
      return;
    }
    let settled = false;
    let timer: unknown = null;
    const finish = (value: boolean): void => {
      if (settled) return;
      settled = true;
      synth.removeEventListener('voiceschanged', onChange);
      if (timer !== null) timers.clear(timer);
      resolve(value);
    };
    const onChange = (): void => {
      if (has()) finish(true);
    };
    try {
      synth.addEventListener('voiceschanged', onChange);
    } catch {
      resolve(false);
      return;
    }
    timer = timers.set(() => finish(has()), waitMs);
  });

// ---------------------------------------------------------------- the script, cut into pieces

/** One line of the service's read-aloud script: the part it is about (null: the story step's own words) and its words. */
export type ScriptItem = { part: string | null; text: string };

/** One piece to say: its words, the part it belongs to and which script line it came from. */
export type SpeechChunk = { part: string | null; text: string; line: number };

/** A sentence cut where an engine can take a breath: at the last space before `max`, else at `max`. */
const cutLong = (sentence: string, max: number): string[] => {
  const out: string[] = [];
  let rest = sentence.trim();
  while (rest.length > max) {
    const space = rest.lastIndexOf(' ', max);
    const at = space > max / 2 ? space : max;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest !== '') out.push(rest);
  return out;
};

/**
 * The script as pieces of at most `max` characters, in order, whole sentences together where they fit. Empty lines are
 * dropped; a script is read to `SPEECH_CHUNKS_MAX` pieces and no further.
 */
export const speechChunksOf = (script: readonly ScriptItem[], max: number = SPEECH_CHUNK_MAX): SpeechChunk[] => {
  const out: SpeechChunk[] = [];
  for (let line = 0; line < script.length; line += 1) {
    const item = script[line];
    const text = typeof item?.text === 'string' ? item.text.replace(/\s+/gu, ' ').trim() : '';
    if (item === undefined || text === '') continue;
    const sentences = text.split(/(?<=[.!?])\s+/u).flatMap((sentence) => (sentence.length > max ? cutLong(sentence, max) : [sentence]));
    let current = '';
    const flush = (): void => {
      if (current !== '') out.push({ part: item.part, text: current, line });
      current = '';
    };
    for (const sentence of sentences) {
      if (current !== '' && current.length + 1 + sentence.length > max) flush();
      current = current === '' ? sentence : `${current} ${sentence}`;
      if (out.length >= SPEECH_CHUNKS_MAX) return out.slice(0, SPEECH_CHUNKS_MAX);
    }
    flush();
    if (out.length >= SPEECH_CHUNKS_MAX) return out.slice(0, SPEECH_CHUNKS_MAX);
  }
  return out;
};

// ---------------------------------------------------------------- the reader's states

export type ReaderState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'speaking'; at: number; total: number }
  | { kind: 'paused'; at: number; total: number }
  | { kind: 'failed'; message: string };

export type ReaderEvent =
  | { type: 'start' }
  | { type: 'loaded'; total: number }
  | { type: 'load-failed'; message: string }
  | { type: 'advance' }
  /** A story's next step was fetched while the reading carries on: the pieces start again at the first. */
  | { type: 'script'; total: number }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'stop' }
  | { type: 'finished' }
  | { type: 'voice-failed'; message: string };

export const IDLE: ReaderState = { kind: 'idle' };

/**
 * The reader's one rule book. Start works from idle or after a failure; Stop works from every state and always ends idle;
 * Pause only while speaking and Resume only while paused; a piece ending moves on, and the last one ends the reading.
 * Anything else changes nothing.
 */
export const readerReduce = (state: ReaderState, event: ReaderEvent): ReaderState => {
  switch (event.type) {
    case 'stop':
    case 'finished':
      return IDLE;
    case 'start':
      return state.kind === 'idle' || state.kind === 'failed' ? { kind: 'loading' } : state;
    case 'loaded':
      return state.kind === 'loading' ? (event.total > 0 ? { kind: 'speaking', at: 0, total: event.total } : { kind: 'failed', message: READ_ALOUD_EMPTY }) : state;
    case 'load-failed':
      return state.kind === 'loading' ? { kind: 'failed', message: event.message } : state;
    case 'advance':
      return state.kind === 'speaking' ? (state.at + 1 >= state.total ? state : { kind: 'speaking', at: state.at + 1, total: state.total }) : state;
    case 'script':
      return (state.kind === 'speaking' || state.kind === 'paused') && event.total > 0 ? { kind: state.kind, at: 0, total: event.total } : state;
    case 'pause':
      return state.kind === 'speaking' ? { kind: 'paused', at: state.at, total: state.total } : state;
    case 'resume':
      return state.kind === 'paused' ? { kind: 'speaking', at: state.at, total: state.total } : state;
    case 'voice-failed':
      return state.kind === 'speaking' || state.kind === 'paused' || state.kind === 'loading' ? { kind: 'failed', message: event.message } : state;
  }
};

/** Whether a reading is under way (the controls are up and Esc stops it). */
export const isReading = (state: ReaderState): boolean => state.kind === 'loading' || state.kind === 'speaking' || state.kind === 'paused';

export type ReaderControl = 'pause' | 'resume' | 'stop';

/**
 * Where keyboard focus goes when the bar's buttons change, so a keyboard user never loses the place: from a button that
 * has just gone away to the one that replaced it, and out of the bar to the button that starts a reading when the
 * reading ends. null: leave focus where it is.
 */
export const focusAfter = (state: ReaderState, focused: ReaderControl | null): ReaderControl | 'start' | null => {
  if (focused === null) return null;
  if (state.kind === 'idle') return 'start';
  if (state.kind === 'speaking') return focused === 'resume' ? 'pause' : null;
  if (state.kind === 'paused') return focused === 'pause' ? 'resume' : null;
  // Loading and failed show Stop (or Dismiss) alone.
  return focused === 'stop' ? null : 'stop';
};

/** The status line of the controls. `name` is what is being read now (a part's title), or null. */
export const readerStatus = (state: ReaderState, name: string | null): string => {
  switch (state.kind) {
    case 'idle':
      return '';
    case 'loading':
      return 'Getting the page ready…';
    case 'speaking':
      return name === null || name === '' ? 'Reading aloud' : `Reading: ${name}`;
    case 'paused':
      return name === null || name === '' ? 'Paused' : `Paused: ${name}`;
    case 'failed':
      return state.message;
  }
};

/** Esc stops a reading and is the page's own key otherwise: true when the key is taken. */
export const escStops = (state: ReaderState, key: string): boolean => key === 'Escape' && isReading(state);
