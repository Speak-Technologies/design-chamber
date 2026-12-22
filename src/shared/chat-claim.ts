// A chat's claim on a design it checked (issue #69): what `dc check` and the `design_check` tool leave
// for the service, so a design made in an ordinary chat gets linked to that chat. Pure and free of
// Node imports: the plugin (bundled with nothing to import) checks the chat id with it too.
//
// A claim proves nothing by itself. The service links only after its own checks
// (src/service/chat-claims.ts); here is only the shape.

import { SLUG_PATTERN } from './limits.ts';

/** OpenCode sets it in every shell command to the session that runs it (a subagent's own id in a subagent). */
export const CHAT_SESSION_ENV = 'OPENCODE_SESSION_ID';
/** An OpenCode session id. Anything else is not a chat we can link, and never reaches a file. */
const CHAT_SESSION_PATTERN = /^ses_[A-Za-z0-9]{8,64}$/;

/** Under the designs root; one small file per chat and design. */
export const CHAT_CLAIMS_SEGMENTS = ['.chamber', 'chat-claims'] as const;
/** Claims waiting at once; the oldest makes room. The service normally settles one within a second. */
export const CHAT_CLAIMS_MAX = 50;
/** A claim is under 200 bytes; a larger file is not one of ours. */
export const CHAT_CLAIM_BYTES_MAX = 1024;
/** A claim nobody could settle (no service, a chat OpenChamber does not run) is dropped after this. */
export const CHAT_CLAIM_TTL_MS = 6 * 60 * 60 * 1000;
/** A claim dated further ahead than this is not one a check just wrote. */
const CLOCK_SLACK_MS = 60_000;

export type ChatClaim = { v: 1; slug: string; sessionId: string; at: number };

export const isChatSessionId = (value: unknown): value is string => typeof value === 'string' && CHAT_SESSION_PATTERN.test(value);

/** A claim file's content, checked field by field; null for anything else, and for one that expired. */
export const parseChatClaim = (raw: unknown, now: number): ChatClaim | null => {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const { v, slug, sessionId, at } = raw as Partial<Record<keyof ChatClaim, unknown>>; // Safe cast: a plain object, every field is checked below.
  if (v !== 1 || typeof slug !== 'string' || !SLUG_PATTERN.test(slug) || !isChatSessionId(sessionId)) return null;
  if (typeof at !== 'number' || !Number.isFinite(at) || at > now + CLOCK_SLACK_MS || now - at > CHAT_CLAIM_TTL_MS) return null;
  return { v: 1, slug, sessionId, at };
};
