// Present and saved page data (documentation/features/saved-page-data.md; Present's preloaded neighbours). Every screen of a
// design shares one store, and a design draws what it read from it when its document loaded: a `storage-sync` updates the
// frame's map, never its picture. So a screen that was loaded out of sight (a spare) or parked after its turn may only come
// on stage as it is while the saved data has not changed since its document was made. Otherwise it is loaded again first,
// with the data as it is now, which is what every move did before screens were preloaded.
//
// And a document that has never been on stage must not change the saved data: a screen that writes on load (an order
// screen that clears the cart) would do it before the user reaches it. Its writes are refused, and it is loaded again when
// it comes on stage, so they happen then.
//
// Pure: the boards are opaque keys and a document is known by its channel nonce. `src/ui/wall/board-set.ts` asks here.

/** What to do with a board that is about to come on stage: put it up as it is, or load it again first. */
export type StagePromotion = 'show' | 'reload';

export type StageData<B extends object> = {
  /**
   * A load of the board's frame starts. Its document will be made from the saved data as it is now. `nonce` is the document
   * it replaces ('' for none); `onStage` says whether the board is one a viewer has in front of them (on show, or leaving).
   */
  loading: (board: B, nonce: string, onStage: boolean) => void;
  /** A write was accepted into the saved data. `writer` is the board whose document made it, or null (another surface). */
  changed: (writer: B | null) => void;
  /** Whether a `storage-batch` from this board's document `nonce` may be saved. A refused one marks the board for a reload. */
  accepts: (board: B, nonce: string) => boolean;
  /** The board comes on stage with the document `nonce` it holds now. */
  promote: (board: B, nonce: string) => StagePromotion;
  /** Whether the board's document was made from the saved data as it is now (and wrote nothing that was refused). */
  fresh: (board: B) => boolean;
};

type Entry = {
  /** The data generation the board's document was made at (moved on when it wrote the change itself). */
  gen: number;
  /** A document of this board has been on stage since its last load out of sight. */
  shown: boolean;
  /** A write from the board was refused: what it shows no longer matches what is saved. */
  tainted: boolean;
  /** A document that is being replaced because it could not be shown as it was; nothing it still writes is saved. */
  untrusted: string | null;
};

export const createStageData = <B extends object>(): StageData<B> => {
  /** Moves on with every accepted write. */
  let gen = 0;
  const entries = new WeakMap<B, Entry>();

  const isFresh = (entry: Entry | undefined): boolean => entry !== undefined && entry.gen === gen && !entry.tainted;

  return {
    loading: (board, nonce, onStage) => {
      const entry = entries.get(board);
      // On stage the document being replaced keeps its say until it goes (a tick saved a moment before a reload is not lost),
      // unless it was already refused. Out of sight nothing of the board is saved until it comes on stage.
      entries.set(board, { gen, shown: onStage, tainted: false, untrusted: onStage ? (entry?.untrusted ?? null) : nonce });
    },
    changed: (writer) => {
      const entry = writer === null ? undefined : entries.get(writer);
      // The writer shows its own change. Only when it was up to date before it: one that missed someone else's write stays behind.
      const follows = isFresh(entry);
      gen += 1;
      if (entry !== undefined && follows) entry.gen = gen;
    },
    accepts: (board, nonce) => {
      const entry = entries.get(board);
      if (entry === undefined) return false;
      if (entry.shown && nonce !== entry.untrusted) return true;
      // A document being replaced is on its way out either way; one that waits out of sight now shows something that was not saved.
      if (!entry.shown) entry.tainted = true;
      return false;
    },
    promote: (board, nonce) => {
      const entry = entries.get(board);
      if (entry !== undefined && isFresh(entry)) {
        entry.shown = true;
        return 'show';
      }
      // Whatever the old document still writes until the new one replaces it is not saved.
      entries.set(board, { gen: entry?.gen ?? -1, shown: true, tainted: entry?.tainted ?? false, untrusted: nonce });
      return 'reload';
    },
    fresh: (board) => isFresh(entries.get(board)),
  };
};

/**
 * Where an accepted write goes: every wall that shows the design (the viewer's own and the Present stage's). Two walls hold
 * boards with the same id (the same screen at the same size), so the writer's board is skipped only on the wall it is on.
 */
export const storageSyncPlan = <W>(walls: readonly W[], source: W | null, exceptBoard: string | null): { wall: W; except: string | null }[] =>
  walls.map((wall) => ({ wall, except: source === null || wall === source ? exceptBoard : null }));
