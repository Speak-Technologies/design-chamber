// Op `use-token` (documentation/specs/borrowed-features.md, item 5b): Use this token turns one colour, written by hand in
// one screen file, into `var(<token>)` wherever that is safe.
//
// NOT BUILT YET (task D). The request is checked here already, so a bad one is a 400; a good one is refused by `plan`
// before a version is saved or a byte is written. Task D replaces `plan` and keeps the request as it is.

import { COLOUR_PARAM } from '../../shared/checks.ts';
import { SCREEN_ID_PATTERN, SHA256_PATTERN, SYSTEM_TOKEN_NAME_PATTERN } from '../../shared/limits.ts';
import { ApiError } from '../http.ts';
import { NOT_BUILT_MESSAGE, type OpModule, type OpPlan, type RequestOf } from './op-module.ts';
import { TEXT_BAD_EDIT_MESSAGE } from './ops-text.ts';

const KEYS: readonly string[] = ['op', 'screen', 'base', 'colour', 'token'];

const bad = (): never => {
  throw new ApiError('bad-request', TEXT_BAD_EDIT_MESSAGE);
};

/** Op `use-token`'s request as a fresh, typed object, or 400. */
export const parseUseTokenRequest = (body: Record<string, unknown>): RequestOf<'use-token'> => {
  for (const key of Object.keys(body)) if (!KEYS.includes(key)) return bad();
  const { screen, base, colour, token } = body;
  if (!(screen === null || (typeof screen === 'string' && SCREEN_ID_PATTERN.test(screen)))) return bad();
  if (typeof base !== 'string' || !SHA256_PATTERN.test(base)) return bad();
  if (typeof colour !== 'string' || !COLOUR_PARAM.test(colour)) return bad();
  if (typeof token !== 'string' || !SYSTEM_TOKEN_NAME_PATTERN.test(token)) return bad();
  return { op: 'use-token', screen, base, colour, token };
};

export const useTokenOp: OpModule<RequestOf<'use-token'>> = {
  plan: (): Promise<OpPlan> => Promise.reject(new ApiError('internal', NOT_BUILT_MESSAGE)),
};
