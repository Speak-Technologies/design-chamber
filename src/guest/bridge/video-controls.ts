// The player's controls on a design's videos in Play and Present (documentation/features/hand-styling.md, Phase 4 AD-H6).
// A `<video>` written without `controls` and without `autoplay` could never be started: Replace writes only `muted` and
// `playsinline`. So the bridge adds the `controls` attribute in the running document while the frame plays, and takes away
// in Edit exactly the ones it added. The file is never touched.
//
// Which videos: every one without `controls`, except a muted `autoplay` one. That is a moving background (a hero loop): it
// starts by itself, so nothing is missing, and a control bar over it would look wrong. An `autoplay` video with sound gets
// them, because browsers hold it back until the user presses play.
//
// Two things the player's own parts would take from the page (Chrome 159: a key or touch on them reaches no listener of the
// frame, not even a capturing one):
// - a sideways drag beside the time bar overscrolls into the page's history and leaves Present (AD-10), where the bridge
//   can't prevent it: a rule on the player's panel keeps such a drag from starting one. The time bar still seeks;
// - after a mouse press on play, Esc and the arrows went to that button: once the player has done what was pressed, focus
//   leaves it and the keys are the stage's again. Focus that came by keyboard stays where the user put it.
//
// It shares its realm with the design's scripts, so none of this is a security boundary. What it must not do is break: it
// calls the browser's own methods, kept from before any design script ran, so a design (or a form field named after a
// document method) that redefines them can't make it throw. It works in batches, so a page with 10,000 videos stays usable.

/** How long after a change of the document its new videos are looked for, and how many get controls at a time. */
const VIDEO_CONTROLS_DELAY_MS = 50;
const VIDEO_CONTROLS_BATCH = 100;

/** The panel's parts inherit the limit: up and down may scroll, sideways is the player's. */
const PANEL_CSS = 'video::-webkit-media-controls-panel { touch-action: pan-y pinch-zoom; }';

/** The player did what was pressed. */
const PLAYER_ACTED = ['play', 'pause', 'seeked', 'volumechange'] as const;

export type VideoControls = {
  /** Play and Present: on. Edit: off, with ours taken away before it returns. Safe to call again with the same value. */
  set: (on: boolean) => void;
  /** This element wears `controls` the bridge added; the design did not write them. */
  added: (element: Element) => boolean;
};

/** A prototype's getter as a plain function. */
const getterOf = (proto: object, name: string): ((of: object) => unknown) => {
  const get = Object.getOwnPropertyDescriptor(proto, name)?.get;
  return (of) => (get ? Reflect.apply(get, of, []) : undefined);
};

/** Called first thing in the frame, before any design script. */
export const createVideoControls = (doc: Document): VideoControls => {
  const { apply } = Reflect;
  const { hasAttribute, matches, removeAttribute, setAttribute } = Element.prototype;
  const { blur } = HTMLElement.prototype;
  const VideoElement = HTMLVideoElement;
  const { getElementsByTagName } = Document.prototype;
  const { pause } = HTMLMediaElement.prototype;
  const pausedOf = getterOf(HTMLMediaElement.prototype, 'paused');
  const mutedOf = getterOf(HTMLMediaElement.prototype, 'muted');
  const activeOf = getterOf(Document.prototype, 'activeElement');
  const connectedOf = getterOf(Node.prototype, 'isConnected');
  const has = (video: Element, name: string): boolean => apply(hasAttribute, video, [name]);

  let on = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** Videos wearing our controls, with whether each stood still when it got them. */
  const ours = new Map<Element, boolean>();
  /** Videos already judged in this round, so one the page changed since is left as the page wants it. */
  let judged = new WeakSet<Element>();

  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(PANEL_CSS);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
  } catch {
    // A browser without constructed sheets keeps its own touch rules.
  }

  /** The player whose own part took the focus from a press: `:focus` matches only a video that is focused itself. */
  let pressed: EventTarget | null = null;
  window.addEventListener('focus', (event) => (pressed = event.target instanceof VideoElement && !apply(matches, event.target, [':focus']) ? event.target : null), true);
  const release = (event: Event): void => {
    const video = event.target;
    if (video === null || video !== pressed || !ours.has(video as Element) || activeOf(doc) !== video) return;
    pressed = null;
    apply(blur, video, []);
  };
  for (const type of PLAYER_ACTED) window.addEventListener(type, release, true);

  const schedule = (): void => {
    timer ??= setTimeout(sweep, VIDEO_CONTROLS_DELAY_MS);
  };

  /** The page's own changes: a `controls` it wrote or removed is its own from then on; new parts may hold videos. */
  const note = (records: readonly MutationRecord[]): void => {
    for (const record of records) {
      if (record.type === 'attributes') ours.delete(record.target as Element);
      else schedule();
    }
  };
  const observer = new MutationObserver(note);
  /** Runs our own writes without hearing them back as the page's. */
  const quietly = (write: () => void): void => {
    note(observer.takeRecords());
    write();
    observer.takeRecords();
  };

  /**
   * On the way to Edit or out of sight the user can't reach a player, so a video with sound stops, whoever started it: it
   * would be heard behind what comes next. A muted one stops only if the design wrote its controls and it is not a moving
   * background (`autoplay`). Muted ones wearing ours are for `takeBack`.
   */
  const silence = (video: Element): void => {
    if (!(video instanceof VideoElement) || pausedOf(video) !== false) return;
    if (mutedOf(video) === true && (ours.has(video) || !has(video, 'controls') || has(video, 'autoplay'))) return;
    apply(pause, video, []);
  };

  const takeBack = (video: Element, stoodStill: boolean): void => {
    ours.delete(video);
    apply(removeAttribute, video, ['controls']);
    // The user started it with our controls, and nothing is left to stop it (or its sound) with.
    if (stoodStill && pausedOf(video) === false) apply(pause, video, []);
  };

  const sweep = (): void => {
    timer = null;
    if (!on) return;
    quietly(() => {
      for (const [video, stoodStill] of ours) {
        if (connectedOf(video) === true) continue;
        takeBack(video, stoodStill);
        judged.delete(video);
      }
      const videos: HTMLCollectionOf<Element> = apply(getElementsByTagName, doc, ['video']);
      let left = VIDEO_CONTROLS_BATCH;
      // Up to the first empty place, never `length`, which a page can redefine.
      for (let at = 0; ; at += 1) {
        const video = videos[at];
        if (!video) return;
        if (judged.has(video)) continue;
        if (left === 0) {
          schedule();
          return;
        }
        left -= 1;
        judged.add(video);
        if (!(video instanceof VideoElement) || has(video, 'controls')) continue;
        if (has(video, 'autoplay') && (has(video, 'muted') || mutedOf(video) === true)) continue;
        ours.set(video, pausedOf(video) !== false);
        apply(setAttribute, video, ['controls', '']);
      }
    });
  };

  return {
    set: (next) => {
      if (next === on) return;
      on = next;
      if (on) {
        judged = new WeakSet();
        observer.observe(doc, { childList: true, subtree: true, attributes: true, attributeFilter: ['controls'] });
        schedule();
        return;
      }
      if (timer !== null) clearTimeout(timer);
      timer = null;
      quietly(() => {
        const videos: HTMLCollectionOf<Element> = apply(getElementsByTagName, doc, ['video']);
        for (let at = 0; ; at += 1) {
          const video = videos[at];
          if (!video) break;
          silence(video);
        }
        for (const [video, stoodStill] of ours) takeBack(video, stoodStill);
      });
      observer.disconnect();
    },
    added: (element) => {
      note(observer.takeRecords());
      return ours.has(element);
    },
  };
};
