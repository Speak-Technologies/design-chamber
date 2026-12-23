// The Present sequence of a board page (documentation/specs/phase-4-whiteboard-technical.md AD-22; requirement spec
// "Present"). Pure and shared: the Present view walks these steps and the PDF export makes one page of each, so the
// stage and the PDF always agree.
//
// The order is the page's own `present` list (section ids the user dragged into order), then the page's top-level
// sections it does not name, in reading order: a section made after the list was saved is still shown. A nested
// section is a step only when the list names it, since its parent already shows it. A page with no section to show is
// one step, the whole page. A hidden section is no step; one that hides what it holds is, as the strip it is drawn as.
//
// Everything is read from an agent-written file: an id that is not a section on this page, or that is listed twice,
// is skipped, and a loop of sections ends.

import type { Rect } from '../types.ts';
import type { ItemChange } from './diff.ts';
import { readingOrder } from './picture-plan.ts';
import { placeMissing } from './placement.ts';
import { drawnFrame, rotatedBounds } from './scene/build.ts';
import type { BoardFile, BoardId, BoardItem, BoardPage } from './schema.ts';
import { visibleItems } from './visible.ts';

export type BoardPresentStep = {
  page: BoardId;
  /** The section shown, or null for the whole board page. */
  section: BoardId | null;
  /** The section's title, or the board page's (agent text: clean it before showing it). */
  title: string;
  /** The section's box in board units, placement applied; null for the whole page (fit what is on it). */
  box: Rect | null;
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const titleOf = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Holders walked up from a section: a loop of `in` ends here. */
const HOLDERS_MAX = 64;

/** Is the section inside another section (through any groups)? */
const isNested = (item: BoardItem, byId: ReadonlyMap<string, BoardItem>): boolean => {
  let holder = item.in;
  for (let steps = 0; typeof holder === 'string' && steps < HOLDERS_MAX; steps += 1) {
    const parent = byId.get(holder);
    if (parent === undefined || parent.id === item.id) return false;
    if (parent.type === 'section') return true;
    holder = parent.in;
  }
  return false;
};

/** The steps of one page whose items already have their places (`placeMissing` applied). */
export const presentStepsOf = (page: BoardPage): BoardPresentStep[] => {
  const items = (Array.isArray(page.items) ? visibleItems(page) : []).filter((item): item is BoardItem => isRecord(item) && typeof item.id === 'string' && typeof item.type === 'string');
  const byId = new Map(items.map((item) => [item.id, item]));
  const sections = new Map<BoardId, { item: BoardItem; box: Rect }>();
  for (const item of items) {
    if (item.type !== 'section') continue;
    const frame = drawnFrame(item);
    if (frame === null) continue;
    const turn = typeof item.rotation === 'number' && Number.isFinite(item.rotation) && Math.abs(item.rotation) <= 360 ? item.rotation : 0;
    sections.set(item.id, { item, box: rotatedBounds(frame, turn) });
  }
  const order: BoardId[] = [];
  const taken = new Set<BoardId>();
  const take = (id: unknown): void => {
    if (typeof id !== 'string' || taken.has(id) || !sections.has(id)) return;
    taken.add(id);
    order.push(id);
  };
  for (const id of Array.isArray(page.present) ? page.present : []) take(id);
  for (const { item } of readingOrder([...sections.values()].filter((one) => !isNested(one.item, byId)))) take(item.id);
  if (order.length === 0) return [{ page: page.id, section: null, title: titleOf(page.title), box: null }];
  return order.flatMap((id) => {
    const found = sections.get(id);
    return found === undefined ? [] : [{ page: page.id, section: id, title: titleOf(found.item.title), box: found.box }];
  });
};

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/**
 * The page as the editor draws it (the same rule as its `placedItem`): an item the file leaves without a position
 * takes placement's, one without a size (a section that grows to its items) takes placement's size, and nothing the
 * file does say is changed.
 */
export const placedPage = (page: BoardPage): BoardPage => {
  const places = placeMissing(page);
  if (places.size === 0) return page;
  return {
    ...page,
    items: page.items.map((item) => {
      const box = isRecord(item) ? places.get(item.id) : undefined;
      if (box === undefined) return item;
      const next: BoardItem = { ...item };
      if (!finite(item.x) || !finite(item.y)) {
        next.x = box.x;
        next.y = box.y;
      }
      if (!finite(item.w) || item.w <= 0) next.w = box.w;
      if (!finite(item.h) || item.h <= 0) next.h = box.h;
      return next;
    }),
  };
};

/** Keys that say only where an item is and how large, and the author mark nobody sees. */
const PLACE_KEYS: ReadonlySet<string> = new Set(['x', 'y', 'w', 'h', 'by']);

/**
 * Ids of changed items that look as they did: only their place keys differ and they are drawn where and as large as they
 * were. That is an older copy of the file saved without the places Design Chamber had written (`x`, `y`, often without a
 * size the drawing fills in); nothing of it is played or counted.
 */
export const unseenMoves = (before: BoardFile, after: BoardFile, changed: readonly ItemChange[]): Set<string> => {
  const still = changed.filter((ref) => ref.fromPage === null && ref.keys.every((key) => PLACE_KEYS.has(key)));
  const out = new Set<string>();
  const drawn = (board: BoardFile, pageId: string, ids: ReadonlySet<string>): Map<string, string> => {
    const page = board.pages.find((one) => one.id === pageId);
    const items = page === undefined ? [] : placedPage(page).items.filter((item) => isRecord(item) && ids.has(item.id));
    return new Map(items.map((item) => [item.id, JSON.stringify(drawnFrame(item))]));
  };
  for (const pageId of new Set(still.map((ref) => ref.page))) {
    const ids = new Set(still.flatMap((ref) => (ref.page === pageId ? [ref.id] : [])));
    const was = drawn(before, pageId, ids);
    const now = drawn(after, pageId, ids);
    for (const id of ids) if (was.has(id) && was.get(id) === now.get(id)) out.add(id);
  }
  return out;
};

/** The steps of one board page, first to last; an unknown page has none. */
export const boardPresentSequence = (board: BoardFile, pageId: BoardId): BoardPresentStep[] => {
  const page = board.pages.find((one) => one.id === pageId);
  return page === undefined ? [] : presentStepsOf(placedPage(page));
};
