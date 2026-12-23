// Watch the agent build (documentation/specs/phase-5-watch.md, part 3): the shape of one playback step and the pace.
// Pure: no clock, no DOM. The step builders and the pace functions sit beside this file.

/**
 * What a step is about; the bar turns `kind` and this into words ("Adding a note", "Drawing Revenue by region").
 * Board: `section` to `topic`, `item` for every other type. Canvas: `screen` (its first size), `screen-size` (another
 * size; the name is "Checkout, Phone") and `drawings` (what was drawn over the screens). Data page: `number`, `chart`,
 * `table`, `heading` or `text`
 * for a text part, `part` for the rest. `page` is a page redrawn as a whole. A step holding a mix is `item` with its count.
 */
export type WatchWord =
  | 'section' | 'note' | 'text' | 'heading' | 'shape' | 'arrow' | 'picture' | 'mind-map' | 'topic' | 'item'
  | 'screen' | 'screen-size' | 'drawings'
  | 'number' | 'chart' | 'table' | 'part'
  | 'page';

export type WatchStep = {
  /** `s<save>-<n>`, unique in one view's turn. */
  id: string;
  /** `note`: something to say with nothing to hold ("Redrew the page"); it is not about sticky notes. */
  kind: 'add' | 'change' | 'remove' | 'note';
  /** What stays hidden until this step (item ids, board keys, part ids); `[]` = nothing. */
  hold: string[];
  /** What the pointer visits (ids; the view turns them into a box); `[]` = the pointer waits. */
  at: string[];
  /** `name` is the agent's own text: cleaned, cut and set as `textContent` by whoever shows it. */
  words: { key: WatchWord; name: string | null; count: number };
};

// ---- Pace, at 1x ----

/** One step: 45% travel, 25% arrive, the rest still. */
export const STEP_MS = 1_200;
/** A step is never faster than this at 1x (half of it at 2x). */
export const STEP_MIN_MS = 250;
/** The longest one save plays. */
export const SAVE_MS_MAX = 12_000;
/** More steps than this in one save and neighbours in the same section share one. */
export const SAVE_STEPS_MAX = 48;
/** The furthest the picture may be behind the file. */
export const BEHIND_MS_MAX = 20_000;
/** What may be left to play once the turn is over. */
export const TURN_TAIL_MS_MAX = 8_000;
/** The waiting queue is regrouped to this many steps while paused. */
export const PAUSED_STEPS_MAX = 96;
/** A step waits this long for its content (a frame, a part's numbers), then shows whatever is there. */
export const READY_WAIT_MS = 3_000;
