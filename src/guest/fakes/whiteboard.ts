// Fake routes for the whiteboard (documentation/specs/phase-4-whiteboard-technical.md §5 rows 1 to 3, AD-7, AD-9),
// answering as the real service does (src/service/whiteboard/board-store.ts) over boards held in memory:
//   - `GET /whiteboards/:slug/board`: the states `ok | missing | invalid | newer | too-large`, the sha256 of the text,
//     the text inline or as one chunk, the parser's problems;
//   - `GET /whiteboards/:slug/board/chunk`: the chunk, or 409 `stale` when the key is not the board's;
//   - `POST /whiteboards/:slug/board/patch`: the same body rules (400), 409 `stale` when `base` is not the board's
//     sha, the ops inline or from a text upload, applied with the shared `applyOps`, the result parsed again (422),
//     the `(writer, seq)` memo, and a `files` event with `origin: 'user'`, the writer and the new sha.
// The media routes are in `./whiteboard-media.ts` (registered here, `media` below). The other whiteboard routes
// (templates, imports, embeds) are not built in the service yet and are not here.
// A test or the harness seeds a board with `boards.set(slug, text)` or plays the agent with `agentWrite`.

import { sha256Hex } from '../../shared/agent/ownership.ts';
import type { BoardPatchResponse, BoardProblem, BoardReadResponse } from '../../shared/api.ts';
import { applyOps } from '../../shared/board/ops.ts';
import { parseBoard, parseOps } from '../../shared/board/parse.ts';
import { serializeBoard } from '../../shared/board/serialize.ts';
import { BOARD_FILE, BOARD_FILE_BYTES_MAX, BOARD_READ_INLINE_BYTES_MAX, BOARD_WRITER_ID_PATTERN, SHA256_PATTERN } from '../../shared/limits.ts';
import type { FakeLane } from './lane.ts';
import { registerWhiteboardMedia, type WhiteboardMediaFakes } from './whiteboard-media.ts';

export type WhiteboardFakes = {
  /** board.json of each fake whiteboard, by slug; `null` is a board whose file is not written yet. */
  readonly boards: Map<string, string | null>;
  /** The agent writes board.json: the text is replaced as it is (valid or not) and a plain `files` event follows. */
  agentWrite(slug: string, text: string): void;
  /** The boards' pictures and videos (W2). */
  readonly media: WhiteboardMediaFakes;
};

const GONE = 'That design no longer exists. It may have been deleted.';
const STALE = 'The board changed since your last save. Your changes are kept and saved on top of it.';
const bytesOf = (text: string): number => new TextEncoder().encode(text).byteLength;

export const register = (fake: FakeLane): WhiteboardFakes => {
  const boards = new Map<string, string | null>();
  const memo = new Map<string, { digest: string; answer: BoardPatchResponse }>();

  const textOf = (slug: string): string | null => {
    if (!boards.has(slug)) return fake.fail(fake.designs.has(slug) ? 'conflict' : 'not-found', fake.designs.has(slug) ? 'That is a design, not a whiteboard.' : GONE);
    return boards.get(slug) ?? null;
  };

  fake.on('GET /whiteboards/:slug/board', ({ params, query }): BoardReadResponse => {
    if (query.fallback !== undefined && query.fallback !== 'last-good') fake.fail('bad-request', 'The fallback can only be "last-good".');
    const text = textOf(params.slug ?? '');
    const base = { sha: null, bytes: 0, text: null, chunk: null, problems: [], lastGood: null, media: { bytes: 0, files: 0 }, comments: [] };
    if (text === null) return { ...base, state: 'missing' };
    const bytes = bytesOf(text);
    if (bytes > BOARD_FILE_BYTES_MAX) {
      const problem: BoardProblem = { level: 'error', code: 'board-too-big', message: "This board's file is bigger than 5 MB, the most a board can hold.", id: null, line: null };
      return { ...base, state: 'too-large', bytes, problems: [problem] };
    }
    const sha = sha256Hex(text);
    const parsed = parseBoard(text);
    const all = parsed.ok ? parsed.problems : [parsed.fatal, ...parsed.problems.filter((problem) => problem !== parsed.fatal)];
    const problems = all.map((problem): BoardProblem => ({ level: problem.fatal ? 'error' : 'warning', code: problem.code, message: problem.message, id: problem.id ?? null, line: problem.line ?? null })).slice(0, 50);
    if (!parsed.ok) return { ...base, state: 'invalid', sha, bytes, problems };
    const inline = bytes <= BOARD_READ_INLINE_BYTES_MAX;
    return { ...base, state: parsed.readOnly ? 'newer' : 'ok', sha, bytes, text: inline ? text : null, chunk: inline ? null : { key: sha, count: 1 }, problems };
  });

  fake.on('GET /whiteboards/:slug/board/chunk', ({ params, query }): string => {
    const text = textOf(params.slug ?? '');
    if (!SHA256_PATTERN.test(query.key ?? '')) fake.fail('bad-request', 'That is not a board key.');
    if (!/^[0-9]{1,9}$/.test(query.n ?? '')) fake.fail('bad-request', 'That is not a chunk number.');
    if (text === null || sha256Hex(text) !== query.key || query.n !== '0') return fake.fail('stale', 'The board changed while it was being read. Read it again.');
    return text;
  });

  fake.on('POST /whiteboards/:slug/board/patch', ({ params, body }): BoardPatchResponse => {
    const slug = params.slug ?? '';
    const text = textOf(slug);
    const extra = Object.keys(body).find((key) => !['base', 'writer', 'seq', 'ops', 'uploadId'].includes(key));
    if (extra !== undefined) fake.fail('bad-request', "The save request has a field Design Chamber doesn't know.");
    const { base, writer, seq, ops } = body;
    if (typeof base !== 'string' || !SHA256_PATTERN.test(base)) return fake.fail('bad-request', 'The save request does not say which board it was made on.');
    if (typeof writer !== 'string' || !BOARD_WRITER_ID_PATTERN.test(writer)) return fake.fail('bad-request', 'The save request does not say which view made it.');
    if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) return fake.fail('bad-request', 'The save request has no valid number.');
    const { uploadId } = body;
    if ((ops === undefined) === (uploadId === undefined) || (ops !== undefined && !Array.isArray(ops))) return fake.fail('bad-request', 'Send the changes or an upload of them, not both.');
    if (uploadId !== undefined && typeof uploadId !== 'string') return fake.fail('bad-request', 'The upload id is not valid.');

    // As the service: the memo is asked first, and an uploaded save is known by its upload id.
    const key = `${slug}\0${writer}\0${seq}`;
    const digest = uploadId === undefined ? `o:${JSON.stringify(ops)}` : `u:${uploadId}`;
    const known = memo.get(key);
    if (known !== undefined) return known.digest === digest ? known.answer : fake.fail('bad-request', 'That save was already made with other changes. Reload the board and try again.');

    let raw: unknown = ops;
    if (uploadId !== undefined) {
      const uploaded = fake.takeUpload(uploadId);
      if (uploaded === null) return fake.fail('not-found', 'The upload expired. Try again.');
      try {
        raw = JSON.parse(uploaded) as unknown;
      } catch {
        return fake.fail('bad-request', 'The uploaded changes are not valid.');
      }
    }
    const checked = parseOps(raw);
    if (!checked.ok) return fake.fail('bad-request', checked.message);
    if (text === null || sha256Hex(text) !== base) return fake.fail('stale', STALE);
    const parsed = parseBoard(text);
    if (!parsed.ok) return fake.fail('stale', STALE);
    if (parsed.readOnly) return fake.fail('conflict', 'This board was saved by a newer Design Chamber, so it opens read only here.');
    const next = serializeBoard(applyOps(parsed.board, checked.ops).board);
    if (bytesOf(next) > BOARD_FILE_BYTES_MAX) return fake.fail('invalid', 'That change would make the board bigger than 5 MB, the most a board can hold. Nothing was saved.');
    if (!parseBoard(next).ok) return fake.fail('invalid', "Design Chamber couldn't save that change. Nothing was saved.");
    const answer: BoardPatchResponse = { sha: sha256Hex(next), version: null };
    memo.set(key, { digest, answer });
    if (next !== text) {
      boards.set(slug, next);
      fake.emit(slug, 'files', [BOARD_FILE], 'user', { writer, sha: answer.sha });
    }
    return answer;
  });

  const media = registerWhiteboardMedia(fake, boards, (slug) => {
    textOf(slug);
  });

  return {
    boards,
    media,
    agentWrite: (slug, text) => {
      boards.set(slug, text);
      fake.emit(slug, 'files', [BOARD_FILE]);
    },
  };
};
