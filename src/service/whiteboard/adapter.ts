// The whiteboard's service adapter (documentation/specs/phase-4-whiteboard-technical.md §3.2, AD-3, AD-20, AD-21;
// the type contract §A.4). One object the artifact registry holds: what a new board's folder starts with, the facts
// a card shows, which comment anchors are kept, the trusted render, the check and the parts `dc look` can name.
//
// This build lists the whiteboard with `shipped: false`, so the production registry holds no adapter and every board
// folder is the newer-type card. The adapter is registered in the commit that flips the type to shipped; until then
// tests build a registry with the type flipped and this adapter in it.
//
// Every read here is bounded and follows no link; nothing here throws for a bad board file.

import { lstat } from 'node:fs/promises';
import path from 'node:path';

import { ARTIFACT_TYPES, artifactTypeOf, type ArtifactFacts, type ArtifactTypeSpec } from '../../shared/artifact-types.ts';
import { parseBoard } from '../../shared/board/parse.ts';
import type { BoardAnchor, BoardFile } from '../../shared/board/schema.ts';
import { serializeBoard } from '../../shared/board/serialize.ts';
import {
  ANCHOR_TEXT_MAX,
  ARTIFACT_SUMMARY_READ_BYTES,
  BOARD_ANCHOR_IDS_MAX,
  BOARD_COORD_MAX,
  BOARD_FILE,
  BOARD_FILE_BYTES_MAX,
  BOARD_ID_PATTERN,
  BOARD_ITEM_SIDE_MAX,
  BOARD_SCHEMA,
} from '../../shared/limits.ts';
import { stripDisplayControls, stripInvisible } from '../../shared/display-text.ts';
import type { JsonObject } from '../../shared/types.ts';
import type { ArtifactAdapter } from '../artifacts/registry.ts';
import { boardTextOf, readBoardFacts, readBoardFile } from './board-store.ts';
import { createWhiteboardCheck, type WhiteboardCheckDeps } from './check.ts';
import { createBoardRender } from './render.ts';

/** A stored anchor larger than this is dropped (contract A.2). */
export const BOARD_ANCHOR_BYTES_MAX = 4096;
/** The first board page of a new board (AD-3). */
export const FIRST_PAGE = Object.freeze({ id: 'pg_1', title: 'Page 1' });

export type WhiteboardAdapterDeps = WhiteboardCheckDeps & {
  /** The registry's types; default this build's. A test passes a copy with the whiteboard flipped to shipped. */
  types?: readonly Readonly<ArtifactTypeSpec>[];
};

/** board.json of a new board: one empty board page, in the canonical form the service writes. */
export const scaffoldBoardText = (): string => {
  const board: BoardFile = { schema: BOARD_SCHEMA, pages: [{ id: FIRST_PAGE.id, title: FIRST_PAGE.title, parent: null, items: [] }] };
  return serializeBoard(board);
};

const isObj = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string => typeof value === 'string' && BOARD_ID_PATTERN.test(value);
const isCoord = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= BOARD_COORD_MAX;
const isSide = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= BOARD_ITEM_SIDE_MAX;
const isShare = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

/**
 * One stored comment anchor (AD-20), rebuilt from its known keys only, or null (the comment is dropped): an `item`
 * names one item, an `area` up to `BOARD_ANCHOR_IDS_MAX`, a `point` none. The quoted text is one line, cleaned.
 */
export const parseBoardAnchor = (raw: unknown): JsonObject | null => {
  if (!isObj(raw)) return null;
  const { kind, page, id, ids, rect, point, text } = raw;
  if ((kind !== 'item' && kind !== 'point' && kind !== 'area') || !isId(page)) return null;
  if (!isObj(rect) || !isCoord(rect.x) || !isCoord(rect.y) || !isSide(rect.w) || !isSide(rect.h)) return null;
  if (!isObj(point) || !isShare(point.x) || !isShare(point.y)) return null;
  if (typeof text !== 'string') return null;
  if (kind === 'item' ? !isId(id) : id !== undefined) return null;
  if (kind === 'area' ? !(Array.isArray(ids) && ids.length <= BOARD_ANCHOR_IDS_MAX && ids.every(isId)) : ids !== undefined) return null;
  const anchor: BoardAnchor = {
    kind,
    page,
    ...(kind === 'item' ? { id: id as string } : {}), // checked just above: an item anchor's id is a board id
    ...(kind === 'area' ? { ids: [...(ids as string[])] } : {}), // checked just above: every entry is a board id
    rect: { x: rect.x, y: rect.y, w: rect.w, h: rect.h },
    point: { x: point.x, y: point.y },
    // Line breaks become spaces first: the control strip removes them outright.
    text: stripDisplayControls(text.replace(/\s+/g, ' ')).replace(/ {2,}/g, ' ').trim().slice(0, ANCHOR_TEXT_MAX),
  };
  if (Buffer.byteLength(JSON.stringify(anchor), 'utf8') > BOARD_ANCHOR_BYTES_MAX) return null;
  // Safe: a BoardAnchor is plain JSON by construction.
  return anchor as unknown as JsonObject;
};

const ANCHOR_KEYS: ReadonlySet<string> = new Set(['kind', 'page', 'id', 'ids', 'rect', 'point', 'text']);
const RECT_KEYS: ReadonlySet<string> = new Set(['x', 'y', 'w', 'h']);
const POINT_KEYS: ReadonlySet<string> = new Set(['x', 'y']);
/** A plain object whose own keys are all in `allowed` (a `__proto__` or `constructor` key from JSON is just an unknown key). */
const keysWithin = (value: unknown, allowed: ReadonlySet<string>): boolean => isObj(value) && Object.keys(value).every((key) => allowed.has(key));

/**
 * A new comment's anchor as the editor sends it (AD-20, `POST /designs/:slug/comments`): strict where the stored reader
 * is forgiving. Any key the anchor, its rect or its point does not have is refused, and so is text longer than
 * `ANCHOR_TEXT_MAX` (never clipped). Then the stored reader's rules: ids, finite numbers in range, the size cap.
 */
export const parseBoardAnchorInput = (raw: unknown): JsonObject | null => {
  if (!isObj(raw) || !keysWithin(raw, ANCHOR_KEYS)) return null;
  if (!keysWithin(raw.rect, RECT_KEYS) || !keysWithin(raw.point, POINT_KEYS)) return null;
  if (typeof raw.text !== 'string' || raw.text.length > ANCHOR_TEXT_MAX) return null;
  return parseBoardAnchor(raw);
};

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

/**
 * The card's facts (AD-21). A board up to `ARTIFACT_SUMMARY_READ_BYTES` is read and counted; a larger one answers
 * from `.chamber/board-facts.json` when that still describes the file (same size and modified time), else no counts.
 * `pending` = no board.json yet, or one that holds no item: the agent has not written the board's content. An empty
 * board the person made themselves (`byHand`) waits for nobody.
 */
export const summarizeBoard = async (dir: string, byHand = false): Promise<ArtifactFacts> => {
  const countsOf = (pages: number, items: number): ArtifactFacts['counts'] => [
    { label: plural(pages, 'board page', 'board pages'), n: pages },
    { label: plural(items, 'item', 'items'), n: items },
  ];
  const read = await readBoardFile(dir, ARTIFACT_SUMMARY_READ_BYTES);
  if (read.kind === 'missing') return { pending: true, counts: [], warnings: [] };
  if (read.kind === 'too-large') {
    if (read.size > BOARD_FILE_BYTES_MAX) {
      return { pending: false, counts: [], warnings: [{ code: 'board-too-big', message: "This board's file is bigger than 5 MB, the most a board can hold." }] };
    }
    // Too large to read for a card: the facts the service kept, while they still describe this file.
    const facts = await readBoardFacts(dir);
    const info = await lstat(path.join(dir, BOARD_FILE)).catch(() => null);
    const current = facts !== null && info !== null && info.isFile() && facts.size === info.size && facts.mtimeMs === info.mtimeMs;
    return { pending: false, counts: current ? countsOf(facts.pages, facts.items) : [], warnings: [] };
  }
  if (read.kind !== 'ok') {
    const message = read.kind === 'link' ? "This board's file is a link, so Design Chamber can't open it here." : "This board's file can't be read.";
    return { pending: false, counts: [], warnings: [{ code: read.kind === 'link' ? 'board-link-file' : 'board-unreadable', message }] };
  }
  const text = boardTextOf(read.bytes);
  const parsed = text === null ? null : parseBoard(text);
  if (parsed === null || !parsed.ok) {
    // An empty file is the agent about to write; anything else that does not parse is a broken board.
    if (read.bytes.byteLength === 0 || (text !== null && text.trim() === '')) return { pending: true, counts: [], warnings: [] };
    const first = parsed === null ? 'board.json is not UTF-8 text.' : parsed.fatal.message;
    return { pending: false, counts: [], warnings: [{ code: 'board-invalid', message: `The board can't be read: ${stripInvisible(first)}` }] };
  }
  const items = parsed.counts.items + parsed.counts.topics;
  return { pending: items === 0 && !byHand, counts: countsOf(parsed.counts.pages, items), warnings: [] };
};

/** The whiteboard adapter over these looks and fonts. Throws when `types` does not list the whiteboard. */
export const createWhiteboardAdapter = (deps: WhiteboardAdapterDeps): ArtifactAdapter => {
  const spec = artifactTypeOf('whiteboard', deps.types ?? ARTIFACT_TYPES);
  if (spec === undefined) throw new Error('The type registry has no whiteboard.');
  const check = createWhiteboardCheck(deps);
  return {
    spec,
    contentFile: BOARD_FILE,
    summarize: (dir, state) => summarizeBoard(dir, state.byHand === true),
    // artifact.json and the service state are written by the create itself (contract A.4); the board follows.
    scaffold: () => [{ rel: BOARD_FILE, bytes: new TextEncoder().encode(scaffoldBoardText()) }],
    parseAnchor: parseBoardAnchor,
    parseAnchorInput: parseBoardAnchorInput,
    renderTrusted: createBoardRender(check),
    lookParts: check.lookParts,
    lookIndex: check.lookIndex,
    check: check.check,
    versions: { mediaRule: 'link' },
  };
};
