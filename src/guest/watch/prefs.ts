// The user's choice for "Watch the agent build": on or off, and how fast. One value for every item, in the host's
// storage on this computer, so the rail and the page share it; each reads it when it opens an item.

export type WatchPrefs = { on: boolean; speed: 1 | 2 };

export const DEFAULT_WATCH_PREFS: Readonly<WatchPrefs> = Object.freeze({ on: true, speed: 1 });
export const WATCH_PREFS_KEY = 'watch';

/** `host.storage` fits. */
export type WatchPrefsStore = { get(key: string): Promise<unknown>; set(key: string, value: WatchPrefs): unknown };

/** The saved choice; the default for whatever is missing, is not one, or can't be read. */
export const readWatchPrefs = async (store: WatchPrefsStore): Promise<WatchPrefs> => {
  const saved = await store.get(WATCH_PREFS_KEY).catch(() => undefined);
  const value: { on?: unknown; speed?: unknown } = typeof saved === 'object' && saved !== null ? saved : {};
  return { on: typeof value.on === 'boolean' ? value.on : DEFAULT_WATCH_PREFS.on, speed: value.speed === 2 ? 2 : DEFAULT_WATCH_PREFS.speed };
};

/** Storage that refuses costs the choice, never the view. */
export const saveWatchPrefs = async (store: WatchPrefsStore, prefs: WatchPrefs): Promise<void> => {
  try {
    await store.set(WATCH_PREFS_KEY, prefs);
  } catch {
    // The choice holds until the frame closes.
  }
};
