// The outbox slot (docs/SPEC.md §7, §10.4): one pending "send comments" delivery for a
// session that is not currently selected. The page PUTs the revision text, opens the rail
// panel and calls `openSession` (which closes the page, F12); the rail or the Work Status frame
// of that chat GET/DELETEs the slot and delivers it to the host. DELETE takes the slot exactly
// once. In memory, single slot. Nothing expires here: past `OUTBOX_TTL_MS` the frame that takes
// it puts it in the composer instead of sending it, so no message is dropped without a word.

import { ApiError } from './http.ts';
import { HOST_TEXT_MAX } from '../shared/limits.ts';
import type { PutOutboxBody } from '../shared/api.ts';
import type { Outbox } from '../shared/types.ts';
import type { OutboxStore } from './context.ts';

export type OutboxStoreOptions = {
  /** Test seam for `created`; defaults to `Date.now`. */
  now?: () => number;
};

export const createOutboxStore = (options: OutboxStoreOptions = {}): OutboxStore => {
  const now = options.now ?? Date.now;
  let slot: Outbox | null = null;

  return {
    get: () => slot,
    put(input: PutOutboxBody): Outbox {
      if (input.text.length > HOST_TEXT_MAX) {
        throw new ApiError('too-large', 'That revision message is longer than the chat accepts.');
      }
      slot = { ...input, created: new Date(now()).toISOString() };
      return slot;
    },
    take: () => {
      const taken = slot;
      slot = null;
      return taken;
    },
  };
};
