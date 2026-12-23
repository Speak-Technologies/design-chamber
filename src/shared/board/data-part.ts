// A data part on a board (documentation/specs/phase-4-data-technical.md AD-D18): where its picture and its "As of" line
// sit in the item's box, the size the picture is asked at, and the name one picture goes by. Pure. The editor, the
// check, the thumbnail and the exports all read these, so the board looks the same in each.
//
// The file holds a link only (`ref`). What the part shows comes from whoever draws the board, as `PartShown`.

import { partTargetOf } from '../data/part-ref.ts';
import { DATA_EMBED_SIDE_MAX } from '../limits.ts';
import type { Rect } from '../types.ts';

/** Shown when the data page or the part is gone, or the ref names neither. */
export const BOARD_PART_GONE = 'This part isn’t there any more.';
export const BOARD_PART_NOT_DRAWN = 'This part couldn’t be drawn.';
export const BOARD_PART_TOO_BIG = 'This part is too big to show here. Open the data page to see it.';
export const BOARD_PART_TOO_SLOW = 'This part took too long to draw.';
/** Part pictures one board page, export or thumbnail draws (one part at one size, however often it is shown). */
export const BOARD_PARTS_DRAWN_MAX = 60;
/** What the parts past that say. */
export const BOARD_PART_TOO_MANY = 'Too many data parts to draw here. Open the data page to see this one.';

/** What a drawer knows of one picture. */
export type PartShown =
  /**
   * The picture, by its name (`partPictureName`); `asOf` is null while it is being read, or when its numbers have no
   * date. `cut`: a table with more rows or columns than the picture shows.
   */
  | { kind: 'picture'; asOf: string | null; cut?: boolean }
  /** One sentence instead. */
  | { kind: 'message'; text: string };

/** The least a picture is drawn at, so a small item is a small chart and not an unreadable one. */
const ASK_SIDE_MIN = 160;
const EDGE = 3;
const FOOT = 26;
/** Under this the box is all picture: an "As of" line would take too much of it. */
const FOOT_MIN_W = 180;
const FOOT_MIN_H = 130;

export const PART_TEXT_SIZE = 12;

/** Said after the "As of" line of a table that is cut off, on a card wide enough for both. */
export const BOARD_PART_CUT = 'More on the data page';
const CUT_MIN_W = 340;

/** The words under a picture `width` wide, or null for none. */
export const partFootText = (shown: Extract<PartShown, { kind: 'picture' }>, width: number): string | null => {
  const cut = shown.cut === true && (shown.asOf === null || width >= CUT_MIN_W) ? BOARD_PART_CUT : null;
  return shown.asOf === null ? cut : cut === null ? shown.asOf : `${shown.asOf} · ${cut}`;
};

export type PartBoxes = { picture: Rect; foot: Rect | null };

/** The picture inside its card, and the line under it when there is room. */
export const partBoxes = (frame: Rect): PartBoxes => {
  const edge = Math.min(EDGE, frame.w / 4, frame.h / 4);
  const inner = { x: frame.x + edge, y: frame.y + edge, w: frame.w - edge * 2, h: frame.h - edge * 2 };
  if (frame.w < FOOT_MIN_W || frame.h < FOOT_MIN_H) return { picture: inner, foot: null };
  return { picture: { ...inner, h: inner.h - FOOT }, foot: { x: inner.x, y: inner.y + inner.h - FOOT, w: inner.w, h: FOOT } };
};

/** The size a picture is asked at for its box: the box's own shape, whole, never past what the service draws. */
export const partAskSize = (box: { w: number; h: number }): { width: number; height: number } => {
  const w = Math.max(1, box.w);
  const h = Math.max(1, box.h);
  const up = Math.max(1, ASK_SIDE_MIN / Math.min(w, h));
  const scale = Math.min(up, DATA_EMBED_SIDE_MAX / Math.max(w, h));
  // A sliver keeps its long side; the short one is the least the service draws.
  const side = (n: number): number => Math.min(DATA_EMBED_SIDE_MAX, Math.max(40, Math.round(n * scale)));
  return { width: side(w), height: side(h) };
};

export type PartAsk = { ref: string; slug: string; part: string; width: number; height: number; scheme: 'light' | 'dark' };

const NAME = /^dc-part:([^@]+)@([0-9]{2,4})x([0-9]{2,4}):(light|dark)$/;

/** One picture's name in the scene, where a file's `assets/...` path would be; no path can be one. */
export const partPictureName = (ask: Omit<PartAsk, 'slug' | 'part'>): string => `dc-part:${ask.ref}@${ask.width}x${ask.height}:${ask.scheme}`;

/** What a name asks for, or null when it isn't one of ours. */
export const partAskOf = (name: string): PartAsk | null => {
  const match = NAME.exec(name);
  const target = partTargetOf(match?.[1]);
  if (match === null || target === null) return null;
  return { ref: match[1] ?? '', ...target, width: Number(match[2]), height: Number(match[3]), scheme: match[4] === 'dark' ? 'dark' : 'light' };
};

/** The picture an item in `frame` needs, or null when its ref names no part. */
export const partNameFor = (ref: unknown, frame: Rect, scheme: 'light' | 'dark'): string | null =>
  partTargetOf(ref) === null ? null : partPictureName({ ref: ref as string, scheme, ...partAskSize(partBoxes(frame).picture) }); // Safe: a ref with a target is a string.
