// Comment pins on a board (WB AD-20, requirement spec "Comments and versions"): which comments show on the current
// board page, their numbers, and where each pin sits. A pin follows its item (the rect is recomputed from the item every
// frame); when the item is gone it stays at the rect it had, drawn dashed. Pure: the pin layer asks for a plan and draws.
//
// An anchor is read from `artifact-state.json` and was validated by the service, but it is still data from a file: every
// number is checked finite here before it becomes a position.

import type { TypedComment } from '../../../shared/artifact-types.ts';
import type { BoardAnchor } from '../../../shared/board/schema.ts';
import { stripDisplayControls } from '../../../shared/display-text.ts';
import { statusLabel } from '../../model/comments-model.ts';
import { clusterPins, fanOut, PIN_FAN_SCALE, type PinGroup, type PinSpot } from '../../model/wall-model.ts';
import type { PinHost } from './port.ts';

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const rectOf = (value: unknown): BoardAnchor['rect'] | null => {
  if (typeof value !== 'object' || value === null) return null;
  const { x, y, w, h } = value as Record<string, unknown>;
  return finite(x) && finite(y) && finite(w) && finite(h) ? { x, y, w, h } : null;
};

/** The anchor of a comment, or null when it is not a board anchor (it never is for a comment of another type). */
export const boardAnchorOf = (comment: Pick<TypedComment, 'anchor'>): BoardAnchor | null => {
  const raw = comment.anchor as Record<string, unknown>;
  const kind = raw.kind;
  if (kind !== 'item' && kind !== 'point' && kind !== 'area') return null;
  if (typeof raw.page !== 'string') return null;
  const rect = rectOf(raw.rect);
  if (!rect) return null;
  const point = typeof raw.point === 'object' && raw.point !== null ? (raw.point as Record<string, unknown>) : {};
  const anchor: BoardAnchor = {
    kind,
    page: raw.page,
    rect,
    point: { x: finite(point.x) ? Math.min(1, Math.max(0, point.x)) : 0.5, y: finite(point.y) ? Math.min(1, Math.max(0, point.y)) : 0.5 },
    text: typeof raw.text === 'string' ? raw.text : '',
  };
  if (typeof raw.id === 'string') anchor.id = raw.id;
  if (kind === 'area' && Array.isArray(raw.ids)) anchor.ids = raw.ids.filter((id): id is string => typeof id === 'string');
  return anchor;
};

/** Pin numbers: 1.. in creation order across the whole board, stable when others are resolved or removed. Ties keep list order. */
export const boardPinNumbers = (comments: readonly TypedComment[]): Map<string, number> => {
  const ordered = comments.map((comment, index) => ({ comment, index })).sort((a, b) => Date.parse(a.comment.created) - Date.parse(b.comment.created) || a.index - b.index);
  return new Map(ordered.map(({ comment }, position) => [comment.id, position + 1]));
};

/** A pin's glyph: its number while the comment is live, a check once resolved. */
export const boardPinGlyph = (comment: Pick<TypedComment, 'status'>, number: number): string => (comment.status === 'resolved' ? '✓' : String(number));

/** "an area with 3 items": what an area comment is on, mid-sentence. */
export const areaWords = (count: number): string => (count === 0 ? 'an empty area' : count === 1 ? 'an area with 1 item' : `an area with ${count} items`);

/**
 * "Comment 3 on Pricing tiers: Make this shorter (open)", "Comment 4 on an area with 3 items: ...". The anchor's text
 * is the item's words when the comment was made.
 */
export const boardPinLabel = (comment: Pick<TypedComment, 'body' | 'status'>, anchor: BoardAnchor | null, number: number): string => {
  const body = stripDisplayControls(comment.body.replace(/\s+/g, ' ')).trim();
  const cut = body.length > 60 ? `${body.slice(0, 57)}…` : body;
  const on = anchor?.kind === 'area' ? ` on ${areaWords(anchor.ids?.length ?? 0)}` : anchor && anchor.text !== '' ? ` on ${shorten(anchor.text)}` : '';
  return `Comment ${number}${on}: ${cut} (${statusLabel(comment.status).toLowerCase()})`;
};

const shorten = (text: string): string => {
  const flat = stripDisplayControls(text.replace(/\s+/g, ' ')).trim();
  return flat.length > 30 ? `${flat.slice(0, 29).trimEnd()}…` : flat;
};

export type PinPlan = {
  id: string;
  number: number;
  glyph: string;
  label: string;
  status: TypedComment['status'];
  /** Board-surface px. */
  x: number;
  y: number;
  /** The item is gone: the pin stays where it was, dashed. */
  detached: boolean;
};

export type PinCluster = { ids: string[]; x: number; y: number };

/**
 * Where an item's pin hangs: on its top edge, in the right half, where the click was across it, so a pin never covers
 * the item's words and two pins on one item do not stack.
 */
const spotOn = (frame: { x: number; y: number; w: number; h: number }, point: { x: number; y: number }): { x: number; y: number } => ({ x: frame.x + frame.w * Math.max(0.5, point.x), y: frame.y });

/**
 * The pins of one board page. Each pin goes to its item's current frame, else to its stored rect (detached). A comment
 * on another board page, a resolved one when `hideResolved`, and one with a broken anchor are left out.
 */
export const planPins = (comments: readonly TypedComment[], pageId: string | null, host: PinHost): PinPlan[] => {
  if (pageId === null) return [];
  const numbers = boardPinNumbers(comments);
  const plans: PinPlan[] = [];
  for (const comment of comments) {
    const anchor = boardAnchorOf(comment);
    if (!anchor || anchor.page !== pageId) continue;
    const frame = anchor.id !== undefined ? host.itemFrame(anchor.id) : undefined;
    // An item's pin follows the item, else stays where the item was; an area's or a point's sits at its point.
    const spot = frame ? spotOn(frame, anchor.point) : anchor.kind === 'item' ? spotOn(anchor.rect, anchor.point) : { x: anchor.rect.x + anchor.rect.w * anchor.point.x, y: anchor.rect.y + anchor.rect.h * anchor.point.y };
    const at = host.toScreen(spot);
    if (!finite(at.x) || !finite(at.y)) continue;
    const number = numbers.get(comment.id) ?? 0;
    plans.push({
      id: comment.id,
      number,
      glyph: boardPinGlyph(comment, number),
      label: boardPinLabel(comment, anchor, number),
      status: comment.status,
      x: at.x,
      y: at.y,
      detached: anchor.kind === 'item' && anchor.id !== undefined && frame === undefined,
    });
  }
  return plans.sort((a, b) => a.number - b.number);
};

/**
 * Fold pins closer than a pin's width into one count at low zoom; from 100% the ones that still share a spot fan out into
 * a row. Works in screen px: `scale` of 1 and the pin's size give the reach. Returns the singles to draw and the folds.
 */
export const foldPins = (plans: readonly PinPlan[], zoom: number, size: number): { pins: PinPlan[]; clusters: PinCluster[] } => {
  const spots: PinSpot[] = plans.map((plan) => ({ id: plan.id, x: plan.x, y: plan.y }));
  const groups: PinGroup[] = clusterPins(spots, 1, size);
  const byId = new Map(plans.map((plan) => [plan.id, plan]));
  const pins: PinPlan[] = [];
  const clusters: PinCluster[] = [];
  for (const group of groups) {
    if (group.ids.length === 1) {
      const single = byId.get(group.ids[0] ?? '');
      if (single) pins.push(single);
    } else if (zoom >= PIN_FAN_SCALE) {
      for (const spot of fanOut(group, 1, size)) {
        const plan = byId.get(spot.id);
        if (plan) pins.push({ ...plan, x: spot.x, y: spot.y });
      }
    } else {
      clusters.push({ ids: group.ids, x: group.x, y: group.y });
    }
  }
  return { pins, clusters };
};
