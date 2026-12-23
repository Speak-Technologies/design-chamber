// The three board routes as the open board uses them (whiteboard technical §5 rows 1 to 3, AD-7), with every answer
// checked here, at the boundary: the state, the sha, the text (inline or in chunks, never more than a board file may
// hold, and its sha256 must be the one the answer names), the problems list and the saved sha. An answer of the wrong
// shape becomes a `ServiceError('bad-response')` with a sentence, and nothing of it reaches the board.
//
// The text is parsed again here with the shared `parseBoard`: the view never takes the service's word that a file is
// a good board.
//
// A canvas's drawings are the same kind of file behind three other routes (src/guest/drawings/source.ts):
// `createBoardFileClient` takes the calls and the sentences, and `readBoard` and `sendPatch` are a whiteboard's.

import { sha256Hex } from '../../shared/agent/ownership.ts';
import type { BoardPatchBody } from '../../shared/api.ts';
import { isObject, own, parseBoard } from '../../shared/board/parse.ts';
import type { BoardFile, BoardOp } from '../../shared/board/schema.ts';
import { BOARD_FILE_BYTES_MAX, BOARD_PATCH_INLINE_CHARS_MAX, SHA256_PATTERN } from '../../shared/limits.ts';
import { isServiceError, ServiceError, type ServiceClient } from '../service-client.ts';

/** The most chunks one board read may name: a 5 MB file in the smallest chunks the service cuts is far under it. */
export const BOARD_READ_CHUNKS_MAX = 64;
const PROBLEMS_MAX = 50;
const MESSAGE_MAX = 500;

export const BOARD_BAD_ANSWER = "Design Chamber got an answer about this board it couldn't read. Try again.";
export const BOARD_MISSING_SENTENCE = 'The agent hasn’t written this board yet.';
export const BOARD_LINK_SENTENCE = "This board's file is a link, so Design Chamber can't open it here.";
export const BOARD_TOO_LARGE_SENTENCE = "This board's file is bigger than 5 MB, the most a board can hold.";
export const BOARD_NEWER_SENTENCE = 'This board was made by a newer Design Chamber. You can look at it here, but not change it.';

export type BoardLastGood = { versionId: string; n: number; created: string };
export type BoardReadProblem = { message: string; line: number | null; id: string | null };

export type BoardRead =
  /** A board this build can show; `readOnly` for a newer schema. */
  | { state: 'ok'; sha: string; board: BoardFile; readOnly: boolean }
  /** The file is there and breaks the rules (or is half written). `sha` is null when the service could not name one. */
  | { state: 'invalid'; sha: string | null; problem: BoardReadProblem; lastGood: BoardLastGood | null }
  | { state: 'missing' | 'too-large' | 'link'; message: string };

/** The three routes of one board file, and the sentences for what can be wrong with it. Answers are checked here, not there. */
export type BoardFileCalls = {
  read(client: ServiceClient, slug: string): Promise<unknown>;
  chunk(client: ServiceClient, slug: string, key: string, n: number): Promise<unknown>;
  patch(client: ServiceClient, slug: string, body: BoardPatchBody): Promise<unknown>;
  words: { badAnswer: string; missing: string; link: string; tooLarge: string };
};

export type BoardFileClient = {
  /**
   * Reads the board. A chunk that went stale (the file changed while it was read) is read again from the start once.
   * Throws a `ServiceError` with a sentence for anything else that goes wrong.
   */
  read(client: ServiceClient, slug: string): Promise<BoardRead>;
  /** Sends a save; answers the sha256 the board has now. */
  send(client: ServiceClient, slug: string, request: BoardPatchRequest): Promise<string>;
};

const isSha = (value: unknown): value is string => typeof value === 'string' && SHA256_PATTERN.test(value);

const cut = (text: string): string => (text.length > MESSAGE_MAX ? `${text.slice(0, MESSAGE_MAX - 1)}…` : text);

const firstProblem = (problems: unknown): BoardReadProblem => {
  const fallback: BoardReadProblem = { message: 'the file breaks the rules', line: null, id: null };
  if (!Array.isArray(problems) || problems.length > PROBLEMS_MAX) return fallback;
  const pickFrom = problems.find((problem) => isObject(problem) && own(problem, 'level') === 'error') ?? problems[0];
  if (!isObject(pickFrom) || typeof own(pickFrom, 'message') !== 'string' || pickFrom.message === '') return fallback;
  const line = own(pickFrom, 'line');
  const id = own(pickFrom, 'id');
  return { message: cut(pickFrom.message as string), line: typeof line === 'number' && Number.isSafeInteger(line) && line > 0 ? line : null, id: typeof id === 'string' ? id.slice(0, 64) : null };
};

const lastGoodOf = (value: unknown): BoardLastGood | null => {
  if (!isObject(value)) return null;
  const versionId = own(value, 'versionId');
  const n = own(value, 'n');
  const created = own(value, 'created');
  if (typeof versionId !== 'string' || versionId === '' || versionId.length > 200 || typeof n !== 'number' || !Number.isSafeInteger(n) || typeof created !== 'string' || created.length > 64) return null;
  return { versionId, n, created };
};

const STATES: ReadonlySet<string> = new Set(['ok', 'missing', 'invalid', 'newer', 'too-large', 'link']);

export const createBoardFileClient = (calls: BoardFileCalls): BoardFileClient => {
  const { words } = calls;
  const bad = (): ServiceError => new ServiceError('bad-response', words.badAnswer);

  /** The text of a board read: inline, or its chunks one after another. Throws `stale` when the file changed under the read. */
  const textOf = async (client: ServiceClient, slug: string, answer: Record<string, unknown>, sha: string): Promise<string> => {
    const inline = own(answer, 'text');
    if (typeof inline === 'string') {
      if (inline.length > BOARD_FILE_BYTES_MAX) throw bad();
      return inline;
    }
    const chunk = own(answer, 'chunk');
    if (inline !== null && inline !== undefined) throw bad();
    if (!isObject(chunk)) throw bad();
    const key = own(chunk, 'key');
    const count = own(chunk, 'count');
    if (!isSha(key) || key !== sha || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1 || count > BOARD_READ_CHUNKS_MAX) throw bad();
    let text = '';
    for (let n = 0; n < count; n += 1) {
      const part: unknown = await calls.chunk(client, slug, key, n);
      if (typeof part !== 'string') throw bad();
      text += part;
      // A count that promises more than a board can hold is stopped here, not after the last chunk.
      if (text.length > BOARD_FILE_BYTES_MAX) throw bad();
    }
    return text;
  };

  const readOnce = async (client: ServiceClient, slug: string): Promise<BoardRead> => {
    const answer: unknown = await calls.read(client, slug);
    if (!isObject(answer)) throw bad();
    const state = own(answer, 'state');
    if (typeof state !== 'string' || !STATES.has(state)) throw bad();
    if (state === 'missing') return { state, message: words.missing };
    if (state === 'link') return { state, message: words.link };
    if (state === 'too-large') return { state, message: words.tooLarge };
    const sha = own(answer, 'sha');
    if (state === 'invalid') {
      if (sha !== null && !isSha(sha)) throw bad();
      return { state, sha: sha as string | null, problem: firstProblem(own(answer, 'problems')), lastGood: lastGoodOf(own(answer, 'lastGood')) };
    }
    if (!isSha(sha)) throw bad();
    const text = await textOf(client, slug, answer, sha);
    // The sha is the base of the next save: text that is not those bytes would make every save stale, or worse.
    if (sha256Hex(text) !== sha) throw bad();
    const parsed = parseBoard(text);
    if (!parsed.ok) {
      const fatal = parsed.fatal;
      return { state: 'invalid', sha, problem: { message: cut(fatal.message), line: fatal.line ?? null, id: fatal.id ?? null }, lastGood: lastGoodOf(own(answer, 'lastGood')) };
    }
    return { state: 'ok', sha, board: parsed.board, readOnly: parsed.readOnly };
  };

  return {
    read: async (client, slug) => {
      try {
        return await readOnce(client, slug);
      } catch (error) {
        if (!isServiceError(error, 'stale')) throw error;
        return readOnce(client, slug);
      }
    },
    send: async (client, slug, request) => {
      const { base, writer, seq } = request;
      const answer = await calls.patch(client, slug, request.uploadId === null ? { base, writer, seq, ops: request.ops } : { base, writer, seq, uploadId: request.uploadId });
      const sha = isObject(answer) ? own(answer, 'sha') : null;
      if (!isSha(sha)) throw bad();
      return sha;
    },
  };
};

/** A whiteboard's board.json. */
export const { read: readBoard, send: sendPatch } = createBoardFileClient({
  read: (client, slug) => client.call('GET /whiteboards/:slug/board', { params: { slug }, query: { fallback: 'last-good' } }),
  chunk: (client, slug, key, n) => client.call('GET /whiteboards/:slug/board/chunk', { params: { slug }, query: { key, n: String(n) } }),
  patch: (client, slug, body) => client.call('POST /whiteboards/:slug/board/patch', { params: { slug }, body }),
  words: { badAnswer: BOARD_BAD_ANSWER, missing: BOARD_MISSING_SENTENCE, link: BOARD_LINK_SENTENCE, tooLarge: BOARD_TOO_LARGE_SENTENCE },
});

/** One save as it is sent: kept so a save whose answer was lost can be sent again exactly as it was. */
export type BoardPatchRequest = { base: string; writer: string; seq: number; ops: BoardOp[]; uploadId: string | null };

/** Builds the request; ops too long for one request go through a text upload first (AD-7). */
export const preparePatch = async (client: ServiceClient, input: { base: string; writer: string; seq: number; ops: BoardOp[] }): Promise<BoardPatchRequest> => {
  const text = JSON.stringify(input.ops);
  if (text.length <= BOARD_PATCH_INLINE_CHARS_MAX) return { ...input, uploadId: null };
  return { ...input, uploadId: await client.upload(text) };
};
