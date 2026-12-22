// Op `use-token` (documentation/specs/borrowed-features.md, item 5b): Use this token turns one colour, written by hand in
// one screen file, into `var(<token>)` wherever that is safe (`planTokenUse`, token-use.ts).
//
// Plans only, like every op. The file is the artboard's own, read through the one plain-target check, and its sha256 must be
// the `base` the check was made on. Whether the token is safe here is decided again from the files on disk with the code
// the check offered it by (`tokenFixer`), so a request naming any other token is refused. One write, one `splices` Undo step.

import { COLOUR_PARAM } from '../../shared/checks.ts';
import { clip, oneLine } from '../../shared/agent/context.ts';
import { FIND_MATCHES_MAX } from '../../shared/find-text.ts';
import { HAND_EDIT_QUOTE_MAX, SCREEN_ID_PATTERN, SHA256_PATTERN, SYSTEM_TOKEN_NAME_PATTERN } from '../../shared/limits.ts';
import { planTokenUse, tokenFixer, type TokenUseRefusal } from '../../shared/token-use.ts';
import { BundleMissingEntry, BundleTooLarge, bundleDocument, createLiveFileSource } from '../bundle.ts';
import { loadedTokensOf } from '../check/loaded-tokens.ts';
import { ApiError } from '../http.ts';
import type { OpModule, OpPlan, RequestOf } from './op-module.ts';
import { lockedSelectorsOf } from './ops-goto.ts';
import { fileStep, REPLACE_UNDO_BYTES_MAX, undoBytesOf } from './ops-replace.ts';
import { readArtboardSource } from './ops-style.ts';
import { artboardFileOf, FILE_TOO_LARGE_MESSAGE, TEXT_BAD_EDIT_MESSAGE } from './ops-text.ts';

export const TOKEN_NOT_SAFE_MESSAGE = "This token can't take the place of that colour on this screen. Nothing was saved. Ask the agent to make this change.";
export const TOKEN_NO_PLACE_MESSAGE = "There's no place in this screen where the token can be used. Nothing was saved.";
export const TOKEN_ALL_LOCKED_MESSAGE = 'Every place with this colour is in a locked part. Unlock it to change it.';
export const TOKEN_UNREADABLE_MESSAGE = "This screen's styles can't be read safely, so they can't be changed here. Ask the agent.";
export const TOKEN_TOO_MANY_MESSAGE = `That's more than ${FIND_MATCHES_MAX.toLocaleString('en-US')} places. Ask the agent to make this change.`;
export const TOKEN_UNDO_TOO_LARGE_MESSAGE = "That's too many places to undo in one step. Ask the agent to make this change.";
export const TOKEN_NOT_EXACT_MESSAGE = "Design Chamber couldn't make this change exactly. Nothing was saved.";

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

const refusalOf = (refusal: TokenUseRefusal): ApiError => {
  switch (refusal) {
    case 'unreadable':
      return new ApiError('invalid', TOKEN_UNREADABLE_MESSAGE);
    case 'none':
      return new ApiError('invalid', TOKEN_NO_PLACE_MESSAGE);
    case 'locked':
      return new ApiError('invalid', TOKEN_ALL_LOCKED_MESSAGE);
    case 'too-many':
      return new ApiError('too-large', TOKEN_TOO_MANY_MESSAGE);
    case 'too-large':
      return new ApiError('too-large', FILE_TOO_LARGE_MESSAGE);
    case 'not-exact':
      return new ApiError('invalid', TOKEN_NOT_EXACT_MESSAGE);
  }
};

const quoted = (text: string): string => clip(oneLine(text), HAND_EDIT_QUOTE_MAX);
const places = (count: number): string => `${count.toLocaleString('en-US')} ${count === 1 ? 'place' : 'places'}`;

/** The token the check would offer for this colour on this screen, from the files as they are now. */
const offeredToken = async (dir: string, rel: string, html: string, colour: string): Promise<string | null> => {
  const source = createLiveFileSource(dir);
  try {
    const { inputs } = await bundleDocument(source, rel, { mode: 'export' });
    const loaded = await loadedTokensOf(source, rel, html, inputs);
    return loaded === null ? null : tokenFixer(html, loaded)(colour)?.fix ?? null;
  } catch (error) {
    if (error instanceof BundleTooLarge || error instanceof BundleMissingEntry) return null;
    throw error;
  }
};

export const useTokenOp: OpModule<RequestOf<'use-token'>> = {
  async plan(input): Promise<OpPlan> {
    const { request, record, dir } = input;
    const { colour, token } = request;
    const artboard = artboardFileOf(record, request.screen);
    const { text: html } = await readArtboardSource(dir, artboard.rel, request.base);
    const plan = planTokenUse(html, colour, token, request.screen === null ? [] : await lockedSelectorsOf(dir, request.screen));
    if (typeof plan === 'string') throw refusalOf(plan);
    if ((await offeredToken(dir, artboard.rel, html, colour)) !== token) throw new ApiError('invalid', TOKEN_NOT_SAFE_MESSAGE);
    const steps = [fileStep(artboard.rel, html, request.base, plan.splices, plan.text)];
    if (undoBytesOf(steps) > REPLACE_UNDO_BYTES_MAX) throw new ApiError('too-large', TOKEN_UNDO_TOO_LARGE_MESSAGE);
    const left = plan.locked === 0 ? '' : ` ${places(plan.locked)} in locked parts ${plan.locked === 1 ? 'was' : 'were'} left as ${plan.locked === 1 ? 'it was' : 'they were'}.`;
    return {
      label: `Used ${token} in ${places(plan.count)} in ${quoted(artboard.where)}.${left}`,
      steps,
      ledger: { kind: 'style', screen: artboard.screenTitle, element: places(plan.count), property: 'colour', before: quoted(colour), after: `var(${token})`, count: 1 },
    };
  },
};
