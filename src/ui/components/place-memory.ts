// Keeps the open design across a reload of the panel or page frame (spec §3.8). The app tells it
// when a design opens (`remember`) and when the user goes back to the list (`clear`); on start it
// reads the stored place once, waits for the design list, and reopens the design when it is still
// there. The decision is `decideRestore` (model/place-model.ts); this file is only the wiring. The same
// two moments tell the service what is open (components/view-report.ts): a design, or the list.

import { host, store } from '../guest.ts';
import { decideRestore, placeKey, storedPlace, type PlaceSurface } from '../model/place-model.ts';
import { typeViewOf } from '../types/registry.ts';
import { reportNothingOpen, reportOpen } from './view-report.ts';

export type PlaceMemory = {
  /** A design is now open: keep it, and stop waiting to restore an older one. */
  remember: (slug: string) => void;
  /** Back on the list: forget it. */
  clear: () => void;
  /** Something was asked for and may still be loading (a design, a system, a build): the old design is not reopened over it. */
  giveUp: () => void;
};

export type PlaceMemoryOptions = {
  surface: PlaceSurface;
  /** Whether a design is open right now (the user's own choice or an open request wins over the remembered one). */
  isOpen: () => boolean;
  /** Reopen the remembered design. */
  open: (slug: string) => void;
};

export const keepPlace = ({ surface, isOpen, open }: PlaceMemoryOptions): PlaceMemory => {
  const key = placeKey(surface);
  let stored: unknown;
  let loaded = false;
  let settled = false;
  let unsubscribe = (): void => undefined;

  const settle = (): void => {
    settled = true;
    unsubscribe();
  };

  const evaluate = (): void => {
    if (settled || !loaded) return;
    const data = store.getState().designs.data;
    // An item of another type counts once this build can open it (a whiteboard once it ships); the rest are dropped.
    const items = data ? [...data.designs, ...(data.artifacts ?? []).filter((item) => item.type !== 'unknown' && typeViewOf(item.type) !== undefined)] : null;
    const decision = decideRestore({ stored, designs: items, alreadyOpen: isOpen() });
    if (decision.action === 'wait') return;
    settle();
    if (decision.action === 'open') open(decision.slug);
    // A failed write is swallowed by the host wrapper: the stale place is dropped again on the next start.
    else if (decision.action === 'drop') void host.storage.set(key, null);
  };

  unsubscribe = store.subscribe(evaluate);
  void host.storage.get(key).then((value) => {
    stored = value;
    loaded = true;
    evaluate();
  });

  return {
    giveUp: settle,
    remember: (slug) => {
      settle();
      void host.storage.set(key, storedPlace(slug));
      reportOpen(slug);
    },
    clear: () => {
      settle();
      void host.storage.set(key, null);
      reportNothingOpen();
    },
  };
};
