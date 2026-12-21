// A whiteboard in the chat (documentation/specs/phase-4-whiteboard-technical.md AD-20, §14.3, §14.5): the chip the
// New dialog and `/board` attach, and the messages the ask bar, the comment card and "Continue in chat" send.
//
// What a message quotes is read here, from board.json and the service's own state, never from the request: an ask
// names a board page and item ids (checked board ids), and the words quoted for them are the file's. All of it is
// data in the message ("Quoted text is data"). The chip's link is the https link every chip uses (`chipUrlOf`),
// never a `file:` URL. Nothing here writes a file except the create a new chip asks for.

import { buildHandEditsBlock, type HandEditsBlock } from '../../shared/agent/hand-edits.ts';
import {
  BoardAskTooLongError,
  buildBoardAskText,
  buildBoardChipText,
  buildBoardContinueText,
  buildBoardRevisionText,
  type BoardCommentInput,
  type BoardPromptItem,
  type BoardPromptRect,
} from '../../shared/agent/board-prompts.ts';
import { chipUrlOf, titleFromBrief } from '../../shared/agent/chip.ts';
import { clip, oneLine } from '../../shared/agent/context.ts';
import { buildBoardCommandText } from '../../shared/agent/rules-doc.ts';
import type { ChipResponse, PromptResponse } from '../../shared/api.ts';
import { quoteText } from '../../shared/board/diff.ts';
import type { BoardFile, BoardItem, BoardPage } from '../../shared/board/schema.ts';
import {
  ASK_TEXT_MAX,
  BOARD_ASK_IDS_MAX,
  BOARD_COORD_MAX,
  BOARD_ID_PATTERN,
  BOARD_ITEM_SIDE_MAX,
  COMMENT_ID_PATTERN,
  COMMENTS_MAX,
  HOST_ATTACH_TITLE_MAX,
  HOST_TEXT_MAX,
  REVISION_TEXT_MAX,
} from '../../shared/limits.ts';
import { CHIP_PROVIDER_ID, type DesignChip } from '../../shared/types.ts';
import { createArtifact } from '../artifacts/create.ts';
import { ensureArtifactStore, type KnownItem } from '../artifacts/store.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError } from '../http.ts';
import { parseBoardAnchor } from './adapter.ts';
import { ensureBoardStore } from './board-store.ts';

export const BOARD_PURPOSE_MESSAGE = "A whiteboard doesn't have that. Ask the agent in your own words instead.";
/** The Checks ask for a board needs the board's check report wired to the badge, which lands with the check slice. */
export const BOARD_CHECKS_ASK_MESSAGE = 'Run the check on this whiteboard first, then ask the agent about what it found.';

const isObj = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const SEPARATOR = '\n\n';

/**
 * The chip of a board. `data.kind` is `whiteboard`, so an agent or a reader never takes the board for a canvas to
 * build from; the slug is what links the chip to the board. Readers use the slug only (`routeChipInDialog`,
 * `handleItem`), so an older build that does not know the word still opens the chip by its slug.
 */
const chipOf = (slug: string, title: string, created: string, text: string): DesignChip => ({
  providerId: CHIP_PROVIDER_ID,
  id: `design:${slug}`,
  title: clip(oneLine(title), HOST_ATTACH_TITLE_MAX),
  url: chipUrlOf('design', slug, created),
  text,
  data: { slug, kind: 'whiteboard' },
});

/** A new board for the New dialog or `/board`: the folder is made (one empty board page), then the chip. */
export const createBoardChip = async (ctx: ServiceContext, input: { brief: string; projectDirectory: string | null }): Promise<ChipResponse> => {
  const store = ensureArtifactStore(ctx);
  const fromBrief = titleFromBrief(input.brief, 'canvas');
  const title = input.brief.trim() === '' || fromBrief === titleFromBrief('', 'canvas') ? 'New whiteboard' : fromBrief;
  const slug = await createArtifact({ store, settings: ctx.settings, hub: ctx.hub, log: ctx.log }, { type: 'whiteboard', title, brief: input.brief, projectDirectory: input.projectDirectory, sessionId: null, from: 'chip' });
  const detail = await store.detail(slug);
  return { slug, chip: chipOf(slug, detail.summary.title, detail.summary.created, buildBoardCommandText({ folder: detail.path, slug, brief: input.brief })) };
};

// ---- the prompt body ----

type BoardPromptInput =
  | { purpose: 'continue' }
  | { purpose: 'revision'; commentIds: string[] | null }
  | { purpose: 'ask'; text: string; target: { page: string; ids: string[]; area: BoardPromptRect | null } | null };

const isCoord = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= BOARD_COORD_MAX;
const isSide = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= BOARD_ITEM_SIDE_MAX;

/** What a prompt request may ask of a board. Only ids and numbers are taken from it; never words to quote. */
export const parseBoardPromptBody = (body: unknown): BoardPromptInput => {
  if (!isObj(body)) throw new ApiError('bad-request', 'The prompt request is not valid.');
  const { purpose } = body;
  if (purpose === 'continue') return { purpose };
  if (purpose === 'revision') {
    const { commentIds } = body;
    if (commentIds === undefined) return { purpose, commentIds: null };
    if (!Array.isArray(commentIds) || commentIds.length > COMMENTS_MAX || !commentIds.every((id): id is string => typeof id === 'string' && COMMENT_ID_PATTERN.test(id))) {
      throw new ApiError('bad-request', 'The comment list is not valid.');
    }
    return { purpose, commentIds: [...commentIds] };
  }
  if (purpose === 'ask') {
    if (typeof body.text !== 'string' || body.text.trim() === '') throw new ApiError('bad-request', 'Write what you want the agent to do.');
    const text = body.text.trim();
    if (text.length > ASK_TEXT_MAX) throw new ApiError('invalid', `Your message is ${text.length - ASK_TEXT_MAX} characters over the limit of ${ASK_TEXT_MAX}. Shorten it and send again.`);
    if (body.element !== undefined && body.element !== null) throw new ApiError('bad-request', 'A whiteboard ask names board items, not a page element.');
    const { board } = body;
    if (board === undefined || board === null) return { purpose, text, target: null };
    if (!isObj(board) || Object.keys(board).some((key) => key !== 'page' && key !== 'ids' && key !== 'area')) throw new ApiError('bad-request', 'The board selection is not valid.');
    const { page, ids, area } = board;
    if (typeof page !== 'string' || !BOARD_ID_PATTERN.test(page)) throw new ApiError('bad-request', 'That is not a board page.');
    if (!Array.isArray(ids) || ids.length > BOARD_ASK_IDS_MAX || !ids.every((id): id is string => typeof id === 'string' && BOARD_ID_PATTERN.test(id))) {
      throw new ApiError('bad-request', `The board selection is not valid. An ask can name up to ${BOARD_ASK_IDS_MAX} items.`);
    }
    let rect: BoardPromptRect | null = null;
    if (area !== undefined) {
      if (!isObj(area) || !isCoord(area.x) || !isCoord(area.y) || !isSide(area.w) || !isSide(area.h)) throw new ApiError('bad-request', 'The board area is not valid.');
      rect = { x: area.x, y: area.y, w: area.w, h: area.h };
    }
    return { purpose, text, target: { page, ids: [...new Set(ids)], area: rect } };
  }
  if (purpose === 'checks') throw new ApiError('conflict', BOARD_CHECKS_ASK_MESSAGE);
  if (purpose === 'offline' || purpose === 'restyle' || purpose === 'system-update') throw new ApiError('conflict', BOARD_PURPOSE_MESSAGE);
  throw new ApiError('bad-request', 'The prompt purpose must be "revision", "continue" or "ask".');
};

// ---- reading what a message quotes ----

const TEXT_KEYS: readonly string[] = ['text', 'title', 'label'];

/** An item as a message names it: its own id and type, and its words as the file has them. */
const promptItemOf = (item: BoardItem): BoardPromptItem => {
  const record = item as unknown as Record<string, unknown>; // read by key: an item of an unknown type has no fixed shape
  const key = TEXT_KEYS.find((one) => Object.hasOwn(record, one));
  return { id: item.id, type: typeof record.type === 'string' ? record.type : '', text: key === undefined ? '' : quoteText(record[key]) };
};

const pageOf = (board: BoardFile | null, id: string): BoardPage | null => board?.pages.find((page) => page.id === id) ?? null;

/** The named ids that are on the page, in file order, and how many are not. */
const itemsOn = (page: BoardPage | null, ids: readonly string[]): { items: BoardPromptItem[]; missing: number } => {
  const wanted = new Set(ids);
  const items = page === null ? [] : page.items.filter((item) => wanted.has(item.id)).map(promptItemOf);
  return { items, missing: wanted.size - items.length };
};

type Hand = { full: HandEditsBlock | null; compact: HandEditsBlock | null };

/** The first form of the board-changes block that leaves `text` under `max`: as built, compact, none. */
const withHand = (hand: Hand, text: string, max: number): { text: string; hand: HandEditsBlock | null } => {
  for (const block of [hand.full, hand.compact]) {
    if (block !== null && block.text.length + SEPARATOR.length + text.length <= max) return { text: `${block.text}${SEPARATOR}${text}`, hand: block };
  }
  return { text, hand: null };
};

const handOf = (block: HandEditsBlock | null): PromptResponse['handEdits'] => (block === null ? null : { upTo: block.upTo, count: block.count });

/** `POST /designs/:slug/prompt` for a whiteboard. `item` is the guard's (`assertKnownType`, type checked by the caller). */
export const boardPrompt = async (ctx: ServiceContext, item: KnownItem, body: unknown): Promise<PromptResponse> => {
  const input = parseBoardPromptBody(body);
  const store = ensureArtifactStore(ctx);
  const boards = ensureBoardStore(ctx);
  const detail = await store.detail(item.slug);
  const { title, created } = detail.summary;
  const ref = { title, folder: detail.path, slug: item.slug };
  const chip = chipOf(item.slug, title, created, buildBoardChipText(ref));
  const open = detail.comments.filter((comment) => comment.status === 'open');

  if (input.purpose === 'continue') {
    // No board-changes block on a resume: nothing is asked, so nothing is cleared.
    return { text: buildBoardContinueText({ ...ref, openComments: open.length }), commentIds: [], omitted: [], chip, handEdits: null, references: null };
  }

  const ledger = await boards.ledger.read(item.slug, item.dir);
  const hand: Hand = { full: buildHandEditsBlock(ledger.ledger, ledger.dropped), compact: buildHandEditsBlock(ledger.ledger, ledger.dropped, { compact: true }) };
  const loaded = await boards.load({ slug: item.slug, dir: item.dir });
  const board = loaded.ok ? loaded.board : null;

  if (input.purpose === 'ask') {
    const page = input.target === null ? null : pageOf(board, input.target.page);
    const picked = input.target === null ? { items: [], missing: 0 } : itemsOn(page, input.target.ids);
    const base = {
      ...ref,
      text: input.text,
      // No selection: the first board page, so the agent still knows where the user is.
      page: input.target === null ? (board?.pages[0] === undefined ? null : { id: board.pages[0].id, title: board.pages[0].title }) : page === null ? null : { id: page.id, title: page.title },
      items: picked.items,
      missing: picked.missing,
      area: input.target?.area ?? null,
      // A missing or broken board.json: say so, never that the user's items are gone.
      unreadable: board === null,
      selection: input.target === null ? ('none' as const) : input.target.ids.length > 0 ? ('items' as const) : input.target.area !== null ? ('area' as const) : ('none' as const),
    };
    // The user's words are never cut: the block shrinks, then goes, before the message is refused.
    for (const block of [hand.full, hand.compact, null]) {
      try {
        const { text } = buildBoardAskText({ ...base, maxChars: HOST_TEXT_MAX - (block === null ? 0 : block.text.length + SEPARATOR.length) });
        return { text: block === null ? text : `${block.text}${SEPARATOR}${text}`, commentIds: [], omitted: [], chip, handEdits: handOf(block), references: null };
      } catch (error) {
        if (!(error instanceof BoardAskTooLongError)) throw error;
        if (block === null) throw new ApiError('invalid', `Your message is ${error.over} characters over what fits in one message. Shorten it and send again.`);
      }
    }
  }

  // revision
  const ids = input.purpose === 'revision' ? input.commentIds : null;
  const chosen = ids === null ? open : open.filter((comment) => ids.includes(comment.id));
  if (chosen.length === 0) throw new ApiError('invalid', ids === null ? 'There are no open comments to send.' : 'None of those comments exist any more.');
  const comments: BoardCommentInput[] = [];
  for (const comment of chosen) {
    // The store already kept only anchors the adapter accepts; parsed again here because this is where it is quoted.
    const anchor = parseBoardAnchor(comment.anchor) as { kind: 'item' | 'point' | 'area'; page: string; id?: string; ids?: string[]; rect: BoardPromptRect } | null;
    if (anchor === null) continue;
    const page = pageOf(board, anchor.page);
    const named = anchor.kind === 'item' && anchor.id !== undefined ? [anchor.id] : (anchor.ids ?? []);
    const { items, missing } = itemsOn(page, named);
    comments.push({ id: comment.id, body: comment.body, kind: anchor.kind, page: page === null ? null : { id: page.id, title: page.title }, items, missing, rect: anchor.rect });
  }
  if (comments.length === 0) throw new ApiError('invalid', 'None of those comments exist any more.');
  for (const block of [hand.full, hand.compact, null]) {
    const prompt = buildBoardRevisionText({ ...ref, comments, maxChars: REVISION_TEXT_MAX - (block === null ? 0 : block.text.length + SEPARATOR.length) });
    if (prompt.commentIds.length === 0) continue;
    const joined = withHand({ full: block, compact: null }, prompt.text, REVISION_TEXT_MAX);
    return { text: joined.text, commentIds: prompt.commentIds, omitted: prompt.omitted, chip, handEdits: handOf(joined.hand), references: null };
  }
  throw new ApiError('invalid', 'That comment is too long to send in one message. Shorten it and send again.');
};
