// Phase 1 feature mount (seam S9): the Checks badge.
// Full-screen: in the header status slot, right-aligned against the buttons (S1). Rail: in the
// compact actions of the title row (S8). Hidden while an old version is on show, because the
// checks describe the files as they are now.

import type { ChecksResponse } from '../../shared/api.ts';
import { mountChecksBadge } from '../components/checks-badge.ts';
import { host } from '../guest.ts';
import { toast } from '../components/actions.ts';
import { createListeners } from '../model/listeners.ts';
import { createTokenFixes } from './use-token.ts';
import type { FeatureMount } from './view-context.ts';

/** What the check markers read: the badge's newest answer, and whether the person wants them on the wall. */
export type ChecksFeed = {
  latest: () => ChecksResponse | null;
  shown: () => boolean;
  /** A new answer, or Show on the wall was flipped. Returns the unsubscribe function. */
  subscribe: (listener: () => void) => () => void;
};
const feeds = new WeakMap<object, ChecksFeed>();
export const checksFor = (wall: object): ChecksFeed | undefined => feeds.get(wall);

export const mount: FeatureMount = (ctx) => {
  const changed = createListeners();
  let latest: ChecksResponse | null = null;
  // Show on the wall, remembered per surface; on until the person turns it off.
  const key = `check-markers:${ctx.surface}`;
  let shown = true;
  let chosen = false;
  void host.storage.get(key).then((value) => {
    if (chosen || value !== 'off') return;
    shown = false;
    changed.emit();
  }, () => undefined);
  feeds.set(ctx.wall, { latest: () => latest, shown: () => shown, subscribe: changed.add });
  const tokens = createTokenFixes(ctx);
  const badge = mountChecksBadge({
    slug: ctx.slug,
    surface: ctx.surface,
    host: ctx.actions.host,
    // With several walls the rendering check is for the open wall.
    wall: () => {
      const view = ctx.walls.view();
      const tab = view?.walls.find((one) => one.id === view.open);
      return view !== null && view.several && tab ? { id: tab.id, name: tab.name } : null;
    },
    // On the rail the list covers the notices, so a refusal is a toast.
    noteControls: (finding, done) =>
      tokens.controls(
        finding,
        () => {
          done();
          ctx.wall.focus();
        },
        (title, message) => toast('error', `${title}. ${message}`),
      ),
    onChecks: (response) => {
      latest = response;
      changed.emit();
    },
    wallSwitch: {
      on: () => shown,
      set: (on) => {
        shown = on;
        chosen = true;
        void host.storage.set(key, on ? 'on' : 'off');
        changed.emit();
      },
    },
  });
  (ctx.surface === 'page' ? ctx.slots.statusSlot : ctx.slots.compactActions).append(badge.el);
  const syncViewing = (): void => badge.setHidden(ctx.viewing() !== null);
  syncViewing();
  const unwatch = ctx.onViewing(syncViewing);
  return () => {
    unwatch();
    feeds.delete(ctx.wall);
    badge.dispose();
    tokens.dispose();
  };
};
