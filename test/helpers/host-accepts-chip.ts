// The host parses every guest message with the SDK's own schema (`parseGuestMessage`) and drops one that fails, so
// a chip the schema refuses never reaches a chat. This runs a chip through it exactly as the panel and page send it:
// `attach` (Ask the agent in this chat) and `start-session` (New chat).

import assert from 'node:assert/strict';

import { OPENCHAMBER_SDK_API_VERSION, OPENCHAMBER_SDK_CHANNEL } from '@openchamber/sdk';
import { parseGuestMessage } from '@openchamber/sdk/schemas';

import { toAttachRequest } from '../../src/guest/flows.ts';
import type { Chip } from '../../src/shared/types.ts';

/** A system chip is sent field for field (`attachOf` in src/guest/make-system.ts); design and build chips through `toAttachRequest`. */
const payloadOf = (chip: Chip) =>
  'system' in chip.data
    ? { providerId: chip.providerId, id: chip.id, title: chip.title, url: chip.url, text: chip.text, data: { ...chip.data } }
    : // Safe: a chip whose data has no `system` is a design or build chip, the two `toAttachRequest` takes.
      toAttachRequest(chip as Parameters<typeof toAttachRequest>[0]);

export const assertHostAcceptsChip = (chip: Chip, what: string): void => {
  const payload = payloadOf(chip);
  const messages = [
    { type: 'attach', payload },
    { type: 'start-session', payload: { ...payload, text: 'Make it.', navigation: 'open' } },
  ];
  for (const { type, payload: body } of messages) {
    const message = { channel: OPENCHAMBER_SDK_CHANNEL, v: OPENCHAMBER_SDK_API_VERSION, type, id: 'r1', payload: body };
    // Safe: the cast only lets an unchecked wire value in; checking it at run time is the point of this helper.
    assert.notEqual(parseGuestMessage(message as Parameters<typeof parseGuestMessage>[0]), null, `${what}: the host refuses this chip as ${type} (url ${JSON.stringify(payload.url)})`);
  }
};
