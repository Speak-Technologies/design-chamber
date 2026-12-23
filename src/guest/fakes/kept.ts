// Fake routes for the "kept yours" list (documentation/specs/phase-5-watch.md, part 5), answering as the guard does
// (src/service/guard/guard.ts, `list` and `act`): an unknown line is 404, a line that can't be swapped is 409 with the
// same sentences, and every change sends one `kept` event. A test or the harness seeds a list with `set`.

import type { KeptBody, KeptResponse } from '../../shared/api.ts';
import type { FakeLane } from './lane.ts';

export type KeptFakes = {
  /** The guard kept or lost something: the list is replaced and a `kept` event follows. */
  set(slug: string, list: KeptResponse): void;
};

const EMPTY: KeptResponse = { entries: [], more: 0, stopped: false, dropped: false };

export const register = (fake: FakeLane): KeptFakes => {
  const lists = new Map<string, KeptResponse>();
  const listOf = (slug: string): KeptResponse => structuredClone(lists.get(slug) ?? EMPTY);

  fake.on('GET /designs/:slug/kept', ({ params }) => listOf(params.slug ?? ''));

  fake.on('POST /designs/:slug/kept', ({ params, body }) => {
    const slug = params.slug ?? '';
    // Safe: the typed client sends a `KeptBody`; the service's strict check is tested on the service.
    const asked = body as KeptBody;
    const list = listOf(slug);
    if (asked.action === 'dismiss-all') lists.delete(slug);
    else {
      const entry = list.entries.find((one) => one.id === asked.id);
      if (entry === undefined) return fake.fail('not-found', 'That line is no longer in the list.');
      if (asked.action === 'use-agents' && !entry.canUseAgents) return fake.fail('conflict', 'That part has changed since.');
      lists.set(slug, { ...list, entries: list.entries.filter((one) => one !== entry) });
    }
    fake.emit(slug, 'kept');
    return listOf(slug);
  });

  return {
    set: (slug, list) => {
      lists.set(slug, structuredClone(list));
      fake.emit(slug, 'kept');
    },
  };
};
