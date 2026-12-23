// Words typed into a comment card but not saved. A card holding some stays open while the wall or
// the design moves; when it has to close anyway, the text is kept here and the same card shows it
// again. Only Cancel, a save, a send or a delete throw it away. Kept in memory for as long as
// Design Chamber stays open; a whiteboard's are also mirrored to storage (`storedDrafts`), so they outlive the frame. Pure.

/** The text worth keeping: what differs from the saved words (`''` for a new comment), as typed. Null: nothing to lose. */
export const unsavedText = (value: string, saved = ''): string | null => (value.trim() === '' || value.trim() === saved.trim() ? null : value);

/**
 * The new-comment card of one element. On a canvas each artboard has its own; a page is one
 * document at any View size, so its draft follows the element across sizes.
 */
export const composerDraftKey = (at: { slug: string; screen: string | null; artboard: string; selector: string; pageMode: boolean }): string =>
  JSON.stringify(['new', at.slug, at.pageMode ? at.screen : at.artboard, at.selector]);

export const threadDraftKey = (slug: string, commentId: string): string => JSON.stringify(['thread', slug, commentId]);

export type DraftStore = {
  get: (key: string) => string | null;
  /** What a closing card holds; null forgets anything older. */
  keep: (key: string, text: string | null) => void;
  drop: (key: string) => void;
  /** Everything kept, the oldest first. */
  entries: () => [string, string][];
};

export const createDraftStore = (): DraftStore => {
  const drafts = new Map<string, string>();
  return {
    get: (key) => drafts.get(key) ?? null,
    keep: (key, text) => {
      // Deleted first, so the one written last is the newest.
      drafts.delete(key);
      if (text !== null) drafts.set(key, text);
    },
    drop: (key) => void drafts.delete(key),
    entries: () => [...drafts],
  };
};

/** The most cards of one item kept in storage, the newest ones: at 2,000 characters each they fit in one stored value. */
export const STORED_DRAFTS_MAX = 5;

const slugOf = (key: string): unknown => {
  try {
    const parts: unknown = JSON.parse(key);
    return Array.isArray(parts) ? parts[1] : null;
  } catch {
    return null;
  }
};

/** What storage keeps of `slug`'s cards; null when there is nothing to keep. */
export const storedDrafts = (store: DraftStore, slug: string): [string, string][] | null => {
  const mine = store.entries().filter(([key]) => slugOf(key) === slug);
  return mine.length === 0 ? null : mine.slice(-STORED_DRAFTS_MAX);
};

/** Takes back what storage held for `slug`. Words this window already has for a card stay; anything else is ignored. */
export const takeStoredDrafts = (store: DraftStore, slug: string, value: unknown): void => {
  if (!Array.isArray(value)) return;
  for (const entry of value.slice(0, STORED_DRAFTS_MAX) as unknown[]) {
    if (!Array.isArray(entry)) continue;
    const [key, text] = entry as unknown[];
    if (typeof key !== 'string' || typeof text !== 'string' || slugOf(key) !== slug || store.get(key) !== null) continue;
    store.keep(key, text);
  }
};
