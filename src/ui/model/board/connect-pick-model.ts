// "Connect to…" (requirement spec "Connectors", the owner's decision: click only, no typing): the rules of choosing the
// item a new connector goes to. The user selects an item, presses Connect to… in its toolbar, then clicks (or taps) the
// target; with the keyboard Tab and the arrow keys move a highlight through the items in reading order (the same list Find
// walks) and Enter chooses. This file is the rules, pure: which items can be picked, in what order, why a pick is refused
// and the one `add` it makes (with the connector style the board used last).
//
// What it does with the awkward cases:
// - the item itself, a connector or a group: refused with a sentence, the mode stays on so the next click can be right;
// - an item inside a collapsed (hidden) section: not on the board, so it is not in the order and a pick of it is refused;
// - two items already joined the same way (from this one to that one): refused, so a double click makes one line, not two;
//   the other way round is a different connector and is allowed;
// - a locked item, or one in a locked section: allowed. A lock keeps an item from being moved, edited or deleted, and a
//   connector is a new item of its own, the same as dragging one there with the Connector tool;
// - another page: the mode ends when the page changes (the controller ends it), so a target is always on this page.

import { orderedItems } from '../../../shared/board/find.ts';
import type { BoardConnectorEnd, BoardItem, BoardOp, BoardPage } from '../../../shared/board/schema.ts';
import type { JsonObject } from '../../../shared/types.ts';
import { centerOf, type Frame } from './geometry.ts';
import { connectorOps, type ConnectTarget } from './tools/connect.ts';
import type { ConnectorStyle } from './tools/style.ts';

// ---------------------------------------------------------------- words

export const PICK_SENTENCE = 'Click the item to connect to. Esc to cancel.';
export const PICK_SENTENCE_TOUCH = 'Tap the item to connect to.';
export const PICK_KEYS_SENTENCE = 'Or press Tab to move between items and Enter to connect.';
export const PICK_CANCEL = 'Cancel';
export const PICK_CANCELLED = 'Connect to cancelled.';
export const PICK_GONE = 'The item you were connecting from is gone.';
export const PICK_NONE_YET = 'Press Tab or an arrow key to choose an item first.';
export const CONNECT_LABEL = 'Connect to…';
export const CONNECT_ARIA = 'Connect to another item';
export const CONNECT_TITLE = 'Draw a connector from this item to another one you click';
export const READ_ONLY_SENTENCE = "This board can’t be changed right now.";

/** The words that say a connector was made, for screen readers (the board has no other sign for them). */
export const madeSentence = (from: string, to: string): string => `Connected ${from} to ${to}.`;

// ---------------------------------------------------------------- who can be picked

/** What a connector can end on: the Connector tool's own rule, every item but connectors and groups. */
export const connectable = (type: string): boolean => type !== 'connector' && type !== 'group';

/** The item id an end of a connector sits on, or null for a free end. */
const endItem = (end: BoardConnectorEnd | undefined): string | null => {
  if (end === null || typeof end !== 'object') return null;
  const id = (end as { item?: unknown }).item;
  return typeof id === 'string' ? id : null;
};

/** The item ids a connector already runs to from `from`, in one pass over the page. */
const connectedFrom = (page: Pick<BoardPage, 'items'>, from: string): Set<string> => {
  const to = new Set<string>();
  for (const item of page.items) {
    if (item.type !== 'connector' || endItem(item.from as BoardConnectorEnd) !== from) continue;
    const target = endItem(item.to as BoardConnectorEnd);
    if (target !== null) to.add(target);
  }
  return to;
};

/** Whether a connector already runs from `from` to `to`. */
export const alreadyConnected = (page: Pick<BoardPage, 'items'>, from: string, to: string): boolean => connectedFrom(page, from).has(to);

export type PickCheck = { ok: true } | { ok: false; sentence: string };

/** Whether `toId` can be the other end of a connector from `fromId`: ok, or the sentence that says why not. */
export const checkTarget = (page: Pick<BoardPage, 'items'>, fromId: string, toId: string): PickCheck => {
  const target = page.items.find((item) => item.id === toId);
  if (target === undefined) return { ok: false, sentence: "That item isn’t on this page." };
  if (toId === fromId) return { ok: false, sentence: "An item can’t connect to itself. Pick another item." };
  if (target.type === 'connector') return { ok: false, sentence: "A line can’t be connected to. Pick a note, shape or other item." };
  if (!connectable(target.type)) return { ok: false, sentence: "A group can’t be connected to. Pick one of the items in it." };
  const seen = orderedItems(page, { includeHidden: true }).find((entry) => entry.item.id === toId);
  if (seen !== undefined && seen.hidden !== null) return { ok: false, sentence: 'That item is inside a hidden section. Show the section first.' };
  if (alreadyConnected(page, fromId, toId)) return { ok: false, sentence: 'These two items are already connected that way.' };
  return { ok: true };
};

/** An item's box for ordering. */
type Rect = { x: number; y: number; w: number; h: number };

/**
 * The ids a keyboard user can move through, in reading order (Find's list: rows from the top, left to right, a section
 * followed by what it holds): everything a connector can end on and that is on the board, without the item the connector
 * starts from and without what a hidden section holds. `boxes` are the items as drawn now.
 */
export const pickOrder = (page: Pick<BoardPage, 'items'>, fromId: string, boxes?: ReadonlyMap<string, Rect>): string[] => {
  const list = orderedItems(page, boxes === undefined ? {} : { boxes });
  const joined = connectedFrom(page, fromId);
  return list.filter((entry) => entry.item.id !== fromId && connectable(entry.item.type) && !joined.has(entry.item.id)).map((entry) => entry.item.id);
};

/** The id after (or before) `current` in `order`, going round at either end; the first (or last) one when nothing is highlighted yet. */
export const stepPick = (order: readonly string[], current: string | null, direction: 1 | -1): string | null => {
  if (order.length === 0) return null;
  const at = current === null ? -1 : order.indexOf(current);
  if (at < 0) return direction === 1 ? (order[0] ?? null) : (order[order.length - 1] ?? null);
  return order[(at + direction + order.length) % order.length] ?? null;
};

/** Whether Connect to… is offered for the selection: one item a connector can start from. */
export const canStartFrom = (items: readonly BoardItem[]): items is [BoardItem] => items.length === 1 && items[0] !== undefined && connectable(items[0].type);

// ---------------------------------------------------------------- the connector

/** A connector end that follows the item (`{ "item": id }`, the end slides along the side facing the other one). */
const autoEnd = (id: string, frame: Frame): ConnectTarget => ({ id, side: 'auto', at: 0.5, point: centerOf(frame), anchors: [], frame });

/** The one `add` that joins `from` to `to` with the last connector style (`connectorOps` is what the Connector tool makes with). */
export const connectPickOps = (page: BoardPage, from: { id: string; frame: Frame }, to: { id: string; frame: Frame }, style: ConnectorStyle, taken: (id: string) => boolean): { id: string; ops: BoardOp[]; item: JsonObject } =>
  connectorOps(page, { target: autoEnd(from.id, from.frame) }, { target: autoEnd(to.id, to.frame) }, style, taken);
