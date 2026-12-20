// The host parses every guest message with the SDK's own schema (`parseGuestMessage`) and drops one that fails, so
// a chip the schema refuses never reaches a chat. This runs a chip through it exactly as the panel and page send it:
// `attach` (Ask the agent in this chat) and `start-session` (New chat).
//
// OpenChamber 2.10 and newer also refuse a chip whose url is not http(s) or an app link (issue #54: "URL must be
// http, https or an app link"), a rule the SDK 2.8.1 schema we pin does not have yet, so this checks it too: an empty
// URL, a `file:` URL or anything else that is not http(s) fails here.

import assert from 'node:assert/strict';

import { OPENCHAMBER_SDK_API_VERSION, OPENCHAMBER_SDK_CHANNEL, type AttachIssueRequest } from '@openchamber/sdk';
import { parseGuestMessage } from '@openchamber/sdk/schemas';

import { toAttachRequest } from '../../src/guest/flows.ts';
import type { Chip } from '../../src/shared/types.ts';

/** Our `Chip` values, or a request a guest builds itself (references, hand off). */
export type SentChip = Chip | AttachIssueRequest;

/**
 * A system chip is sent field for field (`attachOf` in src/guest/make-system.ts); design and build chips through
 * `toAttachRequest`; a request a guest built itself (a references or hand-off chip) is sent as it is.
 */
const payloadOf = (chip: SentChip): AttachIssueRequest => {
  const data = chip.data;
  const record = typeof data === 'object' && data !== null && !Array.isArray(data) ? data : {};
  const designOrBuild = !('system' in record) && !('role' in record) && (('slug' in record && 'kind' in record) || 'build' in record);
  // Safe: data with a `slug` and `kind` (and no `role`) or a `build` is a design or build chip, the two `toAttachRequest` takes.
  if (designOrBuild) return toAttachRequest(chip as Parameters<typeof toAttachRequest>[0]);
  // Safe: every `Chip` field is a JSON value, so a chip is an `AttachIssueRequest` field for field.
  return { ...chip } as AttachIssueRequest;
};

/** True for a URL OpenChamber 2.10 and newer take on a chip: an http(s) address. */
const isWebUrl = (url: unknown): boolean => {
  if (typeof url !== 'string' || url.trim() === '') return false;
  try {
    const protocol = new URL(url).protocol;
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
};

export const assertHostAcceptsChip = (chip: SentChip, what: string): void => {
  const payload = payloadOf(chip);
  assert.ok(isWebUrl(payload.url), `${what}: OpenChamber 2.10 and newer refuse this chip, its url is not http(s) (url ${JSON.stringify(payload.url)})`);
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
