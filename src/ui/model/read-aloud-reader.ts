// The reader behind Read aloud (documentation/specs/phase-4-data-technical.md AD-D15): it says the service's script one
// piece at a time through the browser's speech feature, tells the window which piece is being said (so the part can be
// lit), carries on to a story's next step when the window gives it one, and stops the moment it is told to.
//
// Nothing here touches the DOM or a global: the speech feature comes in as `SpeechEnv`, so the whole machine runs in a
// plain test with a fake voice. Nothing speaks until `start()`, and `start()` is only ever called from a press.

import {
  IDLE,
  READ_ALOUD_FAILED,
  READ_ALOUD_VOICE_FAILED,
  readerReduce,
  speechChunksOf,
  type ReaderEvent,
  type ReaderState,
  type ScriptItem,
  type SpeechChunk,
} from './read-aloud-model.ts';

/** The slice of an utterance the reader sets and listens to. */
export type UtteranceLike = {
  onend: (() => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
};

/** The slice of `speechSynthesis` the reader drives. */
export type SynthLike = {
  speak: (utterance: UtteranceLike) => void;
  cancel: () => void;
  pause: () => void;
  resume: () => void;
};

/** The speech feature as the reader uses it: the voice and a way to make a piece of speech from words. */
export type SpeechEnv = {
  synth: SynthLike;
  utterance: (text: string) => UtteranceLike;
};

/** The piece being said: the part it is about (null: a story step's own words) and its line in the script. */
export type Reading = { part: string | null; line: number };

export type ReaderOptions = {
  env: SpeechEnv;
  /** The script to read, fetched when Start is pressed. */
  load: () => Promise<readonly ScriptItem[]>;
  /** After a script ends: the next script (a story's next step) or null when there is none. Absent: one script, then done. */
  next?: () => Promise<readonly ScriptItem[] | null>;
  onState: (state: ReaderState) => void;
  onReading: (reading: Reading | null) => void;
};

export type Reader = {
  state: () => ReaderState;
  /** Start from the beginning. Only from idle or after a failure; a reading under way is left alone. */
  start: () => void;
  pause: () => void;
  resume: () => void;
  /** Always works: from any state, now. */
  stop: () => void;
  dispose: () => void;
};

const interrupted = (error: string | undefined): boolean => error === 'canceled' || error === 'interrupted';

export const createReader = (options: ReaderOptions): Reader => {
  const { synth } = options.env;
  let state: ReaderState = IDLE;
  /** Moves on at every start and stop: a late answer or a late `onend` of an older reading is ignored. */
  let run = 0;
  let chunks: SpeechChunk[] = [];
  /** The utterance being said, held so the browser cannot drop it before it ends (some engines never call `onend` otherwise). */
  const held = new Set<UtteranceLike>();

  const apply = (event: ReaderEvent): void => {
    const next = readerReduce(state, event);
    if (next === state) return;
    state = next;
    options.onState(state);
  };
  const quietly = (action: () => void): void => {
    try {
      action();
    } catch {
      // A speech feature that throws on cancel, pause or resume has nothing more to give; the state still moves on.
    }
  };
  const fail = (message: string): void => {
    run += 1;
    held.clear();
    chunks = [];
    quietly(() => synth.cancel());
    options.onReading(null);
    apply({ type: 'voice-failed', message });
  };

  const speakAt = (at: number, mine: number): void => {
    const chunk = chunks[at];
    if (chunk === undefined) {
      void ended(mine);
      return;
    }
    options.onReading({ part: chunk.part, line: chunk.line });
    const utterance = options.env.utterance(chunk.text);
    held.clear();
    held.add(utterance);
    utterance.onend = () => {
      if (mine !== run) return;
      if (at + 1 < chunks.length) {
        apply({ type: 'advance' });
        speakAt(at + 1, mine);
      } else void ended(mine);
    };
    utterance.onerror = (event) => {
      if (mine !== run || interrupted(event.error)) return;
      fail(READ_ALOUD_VOICE_FAILED);
    };
    try {
      synth.speak(utterance);
    } catch {
      fail(READ_ALOUD_VOICE_FAILED);
      return;
    }
    // Paused while this piece was on its way: it waits, as the rest did.
    if (state.kind === 'paused') quietly(() => synth.pause());
  };

  const finish = (): void => {
    held.clear();
    chunks = [];
    options.onReading(null);
    apply({ type: 'finished' });
  };

  /** The script has been said: the next one, or the end. */
  const ended = async (mine: number): Promise<void> => {
    if (options.next === undefined) {
      finish();
      return;
    }
    options.onReading(null);
    let more: readonly ScriptItem[] | null;
    try {
      more = await options.next();
    } catch {
      if (mine === run) fail(READ_ALOUD_FAILED);
      return;
    }
    if (mine !== run) return;
    if (more === null) {
      finish();
      return;
    }
    chunks = speechChunksOf(more);
    // A step with nothing in it to read is passed over to the one after it.
    if (chunks.length === 0) {
      void ended(mine);
      return;
    }
    apply({ type: 'script', total: chunks.length });
    speakAt(0, mine);
  };

  const begin = (script: readonly ScriptItem[], mine: number): void => {
    chunks = speechChunksOf(script);
    apply({ type: 'loaded', total: chunks.length });
    if (state.kind === 'speaking') speakAt(0, mine);
    else {
      run += 1;
      chunks = [];
    }
  };

  const stop = (): void => {
    run += 1;
    held.clear();
    chunks = [];
    quietly(() => synth.cancel());
    options.onReading(null);
    apply({ type: 'stop' });
  };

  return {
    state: () => state,
    start: () => {
      if (state.kind !== 'idle' && state.kind !== 'failed') return;
      run += 1;
      const mine = run;
      quietly(() => synth.cancel());
      apply({ type: 'start' });
      options
        .load()
        .then((script) => {
          if (mine === run) begin(script, mine);
        })
        .catch(() => {
          if (mine !== run) return;
          run += 1;
          apply({ type: 'load-failed', message: READ_ALOUD_FAILED });
        });
    },
    pause: () => {
      if (state.kind !== 'speaking') return;
      quietly(() => synth.pause());
      apply({ type: 'pause' });
    },
    resume: () => {
      if (state.kind !== 'paused') return;
      quietly(() => synth.resume());
      apply({ type: 'resume' });
    },
    stop,
    dispose: stop,
  };
};
