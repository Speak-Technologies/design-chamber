// Entries other features add to a board's ⋯ screen menu (Phase 4 WP-C6: Play from here, Layout guides). The screens feature draws the menu and
// asks this registry for the extra entries each time it opens; a press on one of them goes back to the feature that added it.

import type { MenuEntry } from '../components/kit.ts';
import type { ScreenMenuPress } from './wall-types.ts';
import type { WallHandle } from './wall.ts';

export type ScreenMenuExtra = {
  /** The entries for this press (a flow or row header's menu gets none). */
  entries: (press: ScreenMenuPress) => readonly MenuEntry[];
  /** One of those entries was chosen. */
  select: (id: string, press: ScreenMenuPress) => void;
};

const registry = new WeakMap<WallHandle, Set<ScreenMenuExtra>>();

/** Add a feature's entries to the screen menu. Returns the remover. */
export const addScreenMenuExtra = (wall: WallHandle, extra: ScreenMenuExtra): (() => void) => {
  const set = registry.get(wall) ?? new Set<ScreenMenuExtra>();
  set.add(extra);
  registry.set(wall, set);
  return () => void set.delete(extra);
};

export const screenMenuExtras = (wall: WallHandle): readonly ScreenMenuExtra[] => [...(registry.get(wall) ?? [])];
