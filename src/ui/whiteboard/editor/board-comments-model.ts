// Comments on a whiteboard's items (WB AD-20): the anchor a new comment gets, the words the drawer, the cards and the
// screen-reader mirror use, and which comments are detached. Pure: no DOM, no service. The pins themselves are
// placed by the chrome's pin layer (`chrome/pins-model.ts`); this file reuses its anchor reader and numbers.
//
// An anchor names the board page and the item's id, so the pin follows the item wherever it moves and whatever the
// agent rewrites around it; the rect and the text are what the item was when the comment was made, kept for a pin
// whose item is gone (drawn dashed, with a line saying so) and for the agent's message.

import type { TypedComment } from '../../../shared/artifact-types.ts';
import type { BoardAnchor, BoardFile, BoardItem } from '../../../shared/board/schema.ts';
import { stripDisplayControls } from '../../../shared/display-text.ts';
import { ANCHOR_TEXT_MAX, BOARD_ANCHOR_IDS_MAX, BOARD_COORD_MAX, BOARD_ITEM_SIDE_MAX } from '../../../shared/limits.ts';
import { textOf } from '../a11y-model.ts';
import { typeName } from '../chrome/format-model.ts';
import { areaWords, boardAnchorOf, boardPinNumbers } from '../chrome/pins-model.ts';

type Frame = { x: number; y: number; w: number; h: number };
type Point = { x: number; y: number };

const round = (value: number): number => Math.round(value * 100) / 100;
const clamp01 = (value: number): number => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.5);

/** Where a comment made with the keyboard hangs: the item's top right corner. */
const KEYBOARD_POINT: Point = Object.freeze({ x: 1, y: 0 });

/**
 * The anchor of a new comment on `item`, on board page `page`. `at` is the press in board units (the pin goes where
 * the user clicked, as a share of the item's frame); without one (the keyboard) it hangs on the top right corner.
 */
export const anchorForItem = (page: string, item: BoardItem, frame: Frame, at?: Point): BoardAnchor => {
  const w = Math.max(frame.w, 1);
  const h = Math.max(frame.h, 1);
  const point = at === undefined ? KEYBOARD_POINT : { x: round(clamp01((at.x - frame.x) / w)), y: round(clamp01((at.y - frame.y) / h)) };
  return {
    kind: 'item',
    page,
    id: item.id,
    rect: { x: round(frame.x), y: round(frame.y), w: round(w), h: round(h) },
    point,
    text: textOf(item).slice(0, ANCHOR_TEXT_MAX),
  };
};

/** An item on the page, for an area comment: its id, where it is now and its words. */
export type AreaItem = { id: string; frame: Frame; text: string };

/** An area with a corner past the board's edge: refused, never moved to fit (its pin would not be where it was drawn). */
export const AREA_OFF_BOARD_SENTENCE = 'That area is off the edge of the board. Mark one nearer the items.';

/** An area wider or taller than the board allows an item to be. */
export const AREA_TOO_BIG_SENTENCE = 'That area is too big to comment on. Mark a smaller one.';

export type AreaAnchor = { ok: true; anchor: BoardAnchor } | { ok: false; message: string };

/**
 * The anchor of an area from two corners in board units, in any order: the items whose middle is inside it, top to
 * bottom (at most `BOARD_ANCHOR_IDS_MAX`), with their words, pinned at its top right. An area with a corner past
 * `BOARD_COORD_MAX` or a side past `BOARD_ITEM_SIDE_MAX` is refused with a sentence: the service would not take it,
 * and moving it to fit would put the pin somewhere the user did not draw.
 */
export const anchorForArea = (page: string, a: Point, b: Point, items: readonly AreaItem[]): AreaAnchor => {
  const corners = [a.x, a.y, b.x, b.y];
  if (!corners.every((value) => Number.isFinite(value) && Math.abs(value) <= BOARD_COORD_MAX)) return { ok: false, message: AREA_OFF_BOARD_SENTENCE };
  const x = round(Math.min(a.x, b.x));
  const y = round(Math.min(a.y, b.y));
  const wide = Math.abs(b.x - a.x);
  const tall = Math.abs(b.y - a.y);
  if (wide > BOARD_ITEM_SIDE_MAX || tall > BOARD_ITEM_SIDE_MAX) return { ok: false, message: AREA_TOO_BIG_SENTENCE };
  const w = round(Math.max(1, wide));
  const h = round(Math.max(1, tall));
  const inside = items
    .filter((item) => {
      const cx = item.frame.x + item.frame.w / 2;
      const cy = item.frame.y + item.frame.h / 2;
      return cx >= x && cx <= x + w && cy >= y && cy <= y + h;
    })
    .sort((p, q) => p.frame.y - q.frame.y || p.frame.x - q.frame.x)
    .slice(0, BOARD_ANCHOR_IDS_MAX);
  const words = inside.map((item) => cut(item.text, ANCHOR_TEXT_MAX)).filter((text) => text !== '');
  return { ok: true, anchor: { kind: 'area', page, ids: inside.map((item) => item.id), rect: { x, y, w, h }, point: { x: 1, y: 0 }, text: cut(words.join('; '), ANCHOR_TEXT_MAX) } };
};

/** An area comment's chip: "Area with 3 items", "Empty area". */
export const areaChip = (count: number): string => {
  const words = areaWords(count).replace(/^an /, '');
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
};

/** "Sticky", "Section": the kind of item a comment is on, for the card's chip. */
export const anchorKind = (item: BoardItem | undefined): string => (item === undefined ? 'Item' : typeName(item.type));

const cut = (text: string, max: number): string => {
  const flat = stripDisplayControls(text.replace(/\s+/g, ' ')).trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

/** The card's chip: "Sticky “Pricing tiers”", or the kind alone when the item has no words. */
export const anchorChip = (kind: string, text: string): string => {
  const words = cut(text, 40);
  return words === '' ? kind : `${kind} “${words}”`;
};

/** Every board page's title by id. */
export const pageTitles = (board: BoardFile | null): Map<string, string> => new Map((board?.pages ?? []).map((page) => [page.id, cut(page.title, 60) || 'Untitled page']));

/** Every item id on every page of the board (to tell which comments lost their item). */
export const itemIdsOf = (board: BoardFile | null): Set<string> => {
  const ids = new Set<string>();
  for (const page of board?.pages ?? []) for (const item of page.items) ids.add(item.id);
  return ids;
};

/** The item is gone from the board: the pin stays where it was, dashed. A page that is gone counts too. */
export const isDetached = (anchor: BoardAnchor | null, board: BoardFile | null, ids: ReadonlySet<string>): boolean => {
  if (anchor === null || board === null) return false;
  if (!board.pages.some((page) => page.id === anchor.page)) return true;
  return anchor.kind === 'item' && anchor.id !== undefined && !ids.has(anchor.id);
};

/** The item a comment is on, as the board has it now: its kind and its words. */
export type ItemNow = { kind: string; text: string };

/**
 * The chip of a comment: an item's kind and its words now (the words the comment was made on once the item is gone),
 * or the area and how many items it holds.
 */
export const commentChip = (anchor: BoardAnchor | null, now: ItemNow | undefined): string => {
  if (anchor?.kind === 'area') return areaChip(anchor.ids?.length ?? 0);
  return anchorChip(now?.kind ?? 'Item', now?.text ?? anchor?.text ?? '');
};

/** The plain line a detached comment carries, in its card and its row. */
export const DETACHED_LINE = 'The item this was on is gone. The pin stays where it was.';

/** The open comments of a board: the count on the Comments button and the drawer's Send. */
export const openCount = (comments: readonly Pick<TypedComment, 'status'>[]): number => comments.filter((comment) => comment.status === 'open').length;

/** The Comments button's label: "Comments", or "Comments · 2" while two are open. */
export const commentsButtonLabel = (open: number): string => (open > 0 ? `Comments · ${open}` : 'Comments');

/** The compact icon's name: says the count too, since the icon alone does not. */
export const commentsIconLabel = (open: number): string => (open === 0 ? 'Comments' : `Comments, ${open} open`);

/**
 * What the screen-reader mirror adds to an item's name: "2 comments, 1 open". Only comments on this page and this item
 * count; a resolved one still counts as a comment.
 */
export const commentNotes = (comments: readonly TypedComment[], page: string | null): Map<string, string> => {
  const tally = new Map<string, { all: number; open: number }>();
  if (page === null) return new Map();
  for (const comment of comments) {
    const anchor = boardAnchorOf(comment);
    if (anchor === null || anchor.page !== page || anchor.id === undefined) continue;
    const entry = tally.get(anchor.id) ?? { all: 0, open: 0 };
    entry.all += 1;
    if (comment.status === 'open') entry.open += 1;
    tally.set(anchor.id, entry);
  }
  const notes = new Map<string, string>();
  for (const [id, { all, open }] of tally) {
    const words = all === 1 ? '1 comment' : `${all} comments`;
    if (open === 0) notes.set(id, words);
    else if (open === all) notes.set(id, all === 1 ? '1 open comment' : `${all} open comments`);
    else notes.set(id, `${words}, ${open} open`);
  }
  return notes;
};

export type BoardCommentRow = {
  comment: TypedComment;
  anchor: BoardAnchor | null;
  number: number;
  /** "Sticky “Pricing tiers”". */
  chip: string;
  detached: boolean;
};

export type BoardCommentGroup = { page: string; title: string; rows: BoardCommentRow[] };

/**
 * The drawer's list for one status: grouped by board page in the board's page order (a page that is gone comes last,
 * as "A page that was removed"), numbered as the pins are. `itemNow` names each item id's kind and words as the board
 * has them now (undefined once the item is gone).
 */
export const groupBoardComments = (comments: readonly TypedComment[], status: TypedComment['status'], board: BoardFile | null, itemNow: (id: string) => ItemNow | undefined): BoardCommentGroup[] => {
  const numbers = boardPinNumbers(comments);
  const titles = pageTitles(board);
  const ids = itemIdsOf(board);
  const groups = new Map<string, BoardCommentGroup>();
  for (const comment of comments) {
    if (comment.status !== status) continue;
    const anchor = boardAnchorOf(comment);
    const page = anchor?.page ?? '';
    const title = titles.get(page) ?? 'A page that was removed';
    let group = groups.get(page);
    if (!group) {
      group = { page, title, rows: [] };
      groups.set(page, group);
    }
    const now = anchor?.id === undefined ? undefined : itemNow(anchor.id);
    group.rows.push({ comment, anchor, number: numbers.get(comment.id) ?? 0, chip: commentChip(anchor, now), detached: isDetached(anchor, board, ids) });
  }
  const order = [...titles.keys()];
  const rank = (page: string): number => {
    const index = order.indexOf(page);
    return index === -1 ? order.length : index;
  };
  const sorted = [...groups.values()].sort((a, b) => rank(a.page) - rank(b.page));
  for (const group of sorted) group.rows.sort((a, b) => a.number - b.number);
  return sorted;
};

/**
 * What the Comment tool says while it is on: how to place a comment, and how to stop. `start`: the tool was picked;
 * `area`: Comment on an area was picked (the next two presses are corners); `corner`: one corner is down.
 */
export const commentToolHint = (coarse: boolean, step: 'start' | 'area' | 'corner' = 'start'): string => {
  const press = coarse ? 'Tap' : 'Click';
  if (step === 'corner') return coarse ? 'Now tap the opposite corner.' : 'Now click the opposite corner. Esc cancels.';
  if (step === 'area') return coarse ? 'Tap one corner of the area, then the opposite one.' : 'Click one corner of the area, then the opposite one. Esc cancels.';
  return coarse ? `${press} an item, or two corners of an area.` : `${press} an item, or two corners of an area. Esc stops.`;
};

/** Said when the press found no item to comment on. */
export const NO_ITEM_SENTENCE = 'Comments go on an item. Click a sticky, a shape or any other item.';

/** Said when Enter is pressed with the Comment tool on and nothing selected. */
export const SELECT_FIRST_SENTENCE = 'Select an item first, then press Enter to comment on it.';

/** The drawer's empty list: what goes here and how to add one. */
export const EMPTY_TITLE = 'No comments yet';
export const emptyBody = (canComment: boolean, coarse: boolean): string => {
  if (!canComment) return 'This board can only be looked at here, so comments can’t be added.';
  return coarse ? 'Pick Comment in the toolbar or under More tools, then tap an item, or tap two corners for an area.' : 'Press C or pick Comment in the toolbar, then click an item, or two corners of an area, to pin a comment there.';
};
