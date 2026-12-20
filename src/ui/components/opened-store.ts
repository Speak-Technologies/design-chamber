// When the user last opened each item on this machine (Phase 4 AD-L3): host storage `opened`, shared by the rail
// and the page, at most OPENED_MAX entries. View state only, never written into a design. An open is recorded at
// once in this frame (so Sort Opened answers straight away) and written after 2 s of quiet, merged with what the
// other frame may have written meanwhile. A failed read or write costs only the order.

import { host } from '../guest.ts';
import { NO_OPENED, OPENED_STORAGE_KEY, openedFromStored, openedToStored, recordOpened, type OpenedMap } from '../model/list-model.ts';

const WRITE_AFTER_MS = 2_000;

let times: OpenedMap = NO_OPENED;
let loaded: Promise<void> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

const notify = (): void => {
  for (const listener of listeners) listener();
};

const write = async (): Promise<void> => {
  timer = null;
  const stored = openedFromStored(await host.storage.get(OPENED_STORAGE_KEY));
  // An empty key folds `times` into what is stored, each item keeping its latest time.
  times = recordOpened(stored, '', 0, times);
  await host.storage.set(OPENED_STORAGE_KEY, openedToStored(times));
};

/** Read the stored times once per frame; later calls share the first read. */
export const loadOpened = (): Promise<void> => {
  loaded ??= host.storage.get(OPENED_STORAGE_KEY).then(
    (raw) => {
      times = recordOpened(openedFromStored(raw), '', 0, times);
      notify();
    },
    (error: unknown) => {
      // Only Sort Opened's order is lost: the opens of this session still count.
      console.warn('design chamber: the opened times could not be read', error);
    },
  );
  return loaded;
};

export const openedTimes = (): OpenedMap => times;

/** Listen for a change (the first read, a new open); returns the unsubscribe. */
export const subscribeOpened = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** An item view mounted: `slug` for a design or artifact, `system:<id>` for a design system. */
export const noteOpened = (key: string, nowMs: number = Date.now()): void => {
  times = recordOpened(times, key, Math.floor(nowMs / 1000));
  notify();
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(() => {
    write().catch((error: unknown) => console.warn('design chamber: the opened times could not be saved', error));
  }, WRITE_AFTER_MS);
};
