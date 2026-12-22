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
// A canvas's drawings are the same three answers over another file: `registerBoardFile` is shared with `./drawings.ts`.
// A test or the harness seeds a board with `boards.set(slug, text)` or plays the agent with `agentWrite`.

import { sha256Hex } from '../../shared/agent/ownership.ts';
import type { BoardPatchResponse, BoardProblem, BoardReadResponse, RouteKey } from '../../shared/api.ts';
import { applyOps } from '../../shared/board/ops.ts';
import { parseBoard, parseOps } from '../../shared/board/parse.ts';
import type { BoardFile, BoardOp } from '../../shared/board/schema.ts';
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

/** What a fake board file is: its three routes, where its text lives, and the sentences the real store answers. */
export type FakeBoardFile = {
  file: string;
  routes: { read: RouteKey; chunk: RouteKey; patch: RouteKey };
  /** The text now, or null when there is no file; fails for a slug the routes refuse. */
  textOf(slug: string, version?: string): string | null;
  setText(slug: string, text: string): void;
  /** What a missing file reads as and is first saved on; null for "not written yet". */
  empty: string | null;
  /** The refusal of changes this file does not take, or null. */
  refuses?(slug: string, ops: readonly BoardOp[], now: BoardFile): string | null;
  /** The refusal of a save the caps cut short; null saves what fits. */
  full: string | null;
  words: { tooLarge: string; stale: string; seqReused: string; newer: string; saveTooLarge: string; chunkStale: string };
};

const GONE = 'That design no longer exists. It may have been deleted.';
const bytesOf = (text: string): number => new TextEncoder().encode(text).byteLength;

export const registerBoardFile = (fake: FakeLane, spec: FakeBoardFile): void => {
  const { routes, words } = spec;
  const memo = new Map<string, { digest: string; answer: BoardPatchResponse }>();
  // An old version without the file has none; only the live file starts as an empty one.
  const textOf = (slug: string, version?: string): string | null => (version === undefined ? (spec.textOf(slug) ?? spec.empty) : spec.textOf(slug, version));

  fake.on(routes.read, ({ params, query }): BoardReadResponse => {
    if (query.fallback !== undefined && query.fallback !== 'last-good') fake.fail('bad-request', 'The fallback can only be "last-good".');
    const text = textOf(params.slug ?? '', query.version);
    const base = { sha: null, bytes: 0, text: null, chunk: null, problems: [], lastGood: null, media: { bytes: 0, files: 0 }, comments: [] };
    if (text === null) return { ...base, state: 'missing' };
    const bytes = bytesOf(text);
    if (bytes > BOARD_FILE_BYTES_MAX) {
      const problem: BoardProblem = { level: 'error', code: 'board-too-big', message: words.tooLarge, id: null, line: null };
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

  fake.on(routes.chunk, ({ params, query }): string => {
    const text = textOf(params.slug ?? '', query.version);
    if (!SHA256_PATTERN.test(query.key ?? '')) fake.fail('bad-request', 'That is not a board key.');
    if (!/^[0-9]{1,9}$/.test(query.n ?? '')) fake.fail('bad-request', 'That is not a chunk number.');
    if (text === null || sha256Hex(text) !== query.key || query.n !== '0') return fake.fail('stale', words.chunkStale);
    return text;
  });

  fake.on(routes.patch, ({ params, body }): BoardPatchResponse => {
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
    if (known !== undefined) return known.digest === digest ? known.answer : fake.fail('bad-request', words.seqReused);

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
    if (text === null || sha256Hex(text) !== base) return fake.fail('stale', words.stale);
    const parsed = parseBoard(text);
    if (!parsed.ok) return fake.fail('stale', words.stale);
    if (parsed.readOnly) return fake.fail('conflict', words.newer);
    const refusal = spec.refuses?.(slug, checked.ops, parsed.board) ?? null;
    if (refusal !== null) return fake.fail('invalid', refusal);
    const applied = applyOps(parsed.board, checked.ops);
    if (spec.full !== null && applied.skipped.some((entry) => entry.reason === 'cap')) return fake.fail('invalid', spec.full);
    const next = serializeBoard(applied.board);
    if (bytesOf(next) > BOARD_FILE_BYTES_MAX) return fake.fail('invalid', words.saveTooLarge);
    if (!parseBoard(next).ok) return fake.fail('invalid', "Design Chamber couldn't save that change. Nothing was saved.");
    const answer: BoardPatchResponse = { sha: sha256Hex(next), version: null };
    memo.set(key, { digest, answer });
    if (next !== text) {
      spec.setText(slug, next);
      fake.emit(slug, 'files', [spec.file], 'user', { writer, sha: answer.sha });
    }
    return answer;
  });
};

export const register = (fake: FakeLane): WhiteboardFakes => {
  const boards = new Map<string, string | null>();
  registerBoardFile(fake, {
    file: BOARD_FILE,
    routes: { read: 'GET /whiteboards/:slug/board', chunk: 'GET /whiteboards/:slug/board/chunk', patch: 'POST /whiteboards/:slug/board/patch' },
    textOf: (slug) => {
      if (!boards.has(slug)) return fake.fail(fake.designs.has(slug) ? 'conflict' : 'not-found', fake.designs.has(slug) ? 'That is a design, not a whiteboard.' : GONE);
      return boards.get(slug) ?? null;
    },
    setText: (slug, text) => boards.set(slug, text),
    empty: null,
    full: null,
    words: {
      tooLarge: "This board's file is bigger than 5 MB, the most a board can hold.",
      stale: 'The board changed since your last save. Your changes are kept and saved on top of it.',
      seqReused: 'That save was already made with other changes. Reload the board and try again.',
      newer: 'This board was saved by a newer Design Chamber, so it opens read only here.',
      saveTooLarge: 'That change would make the board bigger than 5 MB, the most a board can hold. Nothing was saved.',
      chunkStale: 'The board changed while it was being read. Read it again.',
    },
  });

  const media = registerWhiteboardMedia(fake, boards);

  return {
    boards,
    media,
    agentWrite: (slug, text) => {
      boards.set(slug, text);
      fake.emit(slug, 'files', [BOARD_FILE]);
    },
  };
};
