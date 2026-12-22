// Pictures and videos the user adds to a board (requirement spec "Pictures and video"; technical AD-12, AD-18
// "Drops"): where each lands, how big, what the upload tile says, and the item each finished upload becomes. Pure.
//
// - Sizes: a picture or video keeps its shape inside a bounded box (never larger than the file, never huge: at most
//   `MEDIA_BOX_MAX` wide or tall), and a file whose size is not known yet takes the board’s default for its kind.
// - Places: one file lands with its middle on the point (where it was dropped, or the middle of the view for a paste
//   or the Insert menu); several land in rows of up to four, the group’s middle on the point.
// - A CSV or TSV file is a table, not an upload (the table tool reads it); a `.mmd` or `.md` file is a diagram or outline.
// - The tile’s words, its progress for a screen reader, and the sentence for uploads stopped by leaving the board.

import type { MediaAsset } from '../../../../shared/api.ts';
import type { TableGrid } from '../../../../shared/board/table/tsv.ts';
import { freeId } from '../../../../shared/board/ops.ts';
import type { BoardOp } from '../../../../shared/board/schema.ts';
import { BOARD_COORD_MAX } from '../../../../shared/limits.ts';
import type { JsonObject } from '../../../../shared/types.ts';
import { isDiagramFile } from '../diagram-paste.ts';
import type { Box, Point } from '../geometry.ts';

/** The longest side a picture or video takes when it is added (board units). */
export const MEDIA_BOX_MAX = 480;
/** The smallest side it takes (a tiny icon stays readable). */
export const MEDIA_SIDE_MIN = 48;
/** Space between files added together. */
export const MEDIA_GAP = 24;
/** Files in one row when several are added at once. */
export const MEDIA_ROW = 4;
/** What a file whose size is not known yet takes until it is. */
export const MEDIA_DEFAULT: Readonly<Record<'picture' | 'video', { w: number; h: number }>> = Object.freeze({ picture: { w: 320, h: 240 }, video: { w: 480, h: 270 } });

const round = (n: number): number => Math.round(n);
const clampCoord = (n: number): number => Math.max(-BOARD_COORD_MAX, Math.min(BOARD_COORD_MAX, Math.round(n)));

export type MediaKind = 'picture' | 'video';

/** What a dropped or pasted file is to the board: a table’s cells, a diagram or outline, or a file to upload (the service judges it). */
export const fileRole = (name: string, type: string): 'table' | 'diagram' | 'media' => {
  const lower = name.toLowerCase();
  if (isDiagramFile(lower)) return 'diagram';
  if (lower.endsWith('.csv') || lower.endsWith('.tsv') || type === 'text/csv' || type === 'text/tab-separated-values') return 'table';
  return 'media';
};

/** The kind a file most likely is before the service reads it (its type, else its name): sizes the tile. */
export const guessKind = (name: string, type: string): MediaKind => (type.startsWith('video/') || /\.(mp4|m4v|webm|mov)$/i.test(name) ? 'video' : 'picture');

/** A size that keeps the file’s shape inside `MEDIA_BOX_MAX`, never bigger than the file itself. */
export const fitMediaBox = (width: number | null, height: number | null, kind: MediaKind): { w: number; h: number } => {
  if (width === null || height === null || !(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) return { ...MEDIA_DEFAULT[kind] };
  const scale = Math.min(1, MEDIA_BOX_MAX / Math.max(width, height));
  let w = width * scale;
  let h = height * scale;
  // A sliver (a 4000 × 10 banner) keeps a side a person can grab.
  if (Math.min(w, h) < MEDIA_SIDE_MIN) {
    const up = MEDIA_SIDE_MIN / Math.min(w, h);
    w = Math.min(MEDIA_BOX_MAX * 4, w * up);
    h = Math.min(MEDIA_BOX_MAX * 4, h * up);
  }
  return { w: Math.max(1, round(w)), h: Math.max(1, round(h)) };
};

/** Boxes for files added together, in rows of `MEDIA_ROW`, the whole group’s middle on `at`. */
export const layoutMedia = (sizes: readonly { w: number; h: number }[], at: Point): Box[] => {
  if (sizes.length === 0) return [];
  const rows: { w: number; h: number }[][] = [];
  for (let n = 0; n < sizes.length; n += MEDIA_ROW) rows.push(sizes.slice(n, n + MEDIA_ROW));
  const rowWidth = (row: readonly { w: number }[]): number => row.reduce((sum, s) => sum + s.w, 0) + MEDIA_GAP * (row.length - 1);
  const rowHeight = (row: readonly { h: number }[]): number => Math.max(...row.map((s) => s.h));
  const width = Math.max(...rows.map(rowWidth));
  const height = rows.reduce((sum, row) => sum + rowHeight(row), 0) + MEDIA_GAP * (rows.length - 1);
  const out: Box[] = [];
  let y = at.y - height / 2;
  for (const row of rows) {
    let x = at.x - width / 2;
    const tall = rowHeight(row);
    for (const size of row) {
      out.push({ x: clampCoord(x), y: clampCoord(y + (tall - size.h) / 2), w: size.w, h: size.h });
      x += size.w + MEDIA_GAP;
    }
    y += tall + MEDIA_GAP;
  }
  return out;
};

/** A finished upload as a board item, in its tile’s box (a box planned without the file’s size takes its shape now). */
export const mediaItemOps = (input: { page: string; asset: MediaAsset; box: Box; sized: boolean; taken: (id: string) => boolean }): { op: BoardOp; id: string } => {
  const kind: MediaKind = input.asset.kind;
  let box = input.box;
  if (!input.sized) {
    const fit = fitMediaBox(input.asset.width, input.asset.height, kind);
    box = { x: clampCoord(box.x + (box.w - fit.w) / 2), y: clampCoord(box.y + (box.h - fit.h) / 2), w: fit.w, h: fit.h };
  }
  const id = freeId(kind === 'video' ? 'vid_1' : 'pic_1', input.taken);
  const item: JsonObject = { id, type: kind === 'video' ? 'video' : 'image', x: box.x, y: box.y, w: box.w, h: box.h, src: input.asset.rel };
  return { op: { op: 'add', page: input.page, item }, id };
};

/** The words of one add as an undo step. */
export const insertLabel = (kinds: readonly MediaKind[]): string => {
  if (kinds.length === 1) return kinds[0] === 'video' ? 'Add video' : 'Add picture';
  if (kinds.every((kind) => kind === 'picture')) return `Add ${kinds.length} pictures`;
  if (kinds.every((kind) => kind === 'video')) return `Add ${kinds.length} videos`;
  return `Add ${kinds.length} pictures and videos`;
};

export type TileState = 'waiting' | 'sending' | 'checking' | 'done' | 'refused' | 'failed' | 'cancelled';

/** Whole percent, 0 to 100. */
export const percentOf = (progress: number): number => Math.max(0, Math.min(100, Math.round(progress * 100)));

/** What a tile says under the file’s name. `message`: the service’s sentence for a refusal or failure. */
export const tileStatus = (state: TileState, progress: number, message: string | null): string => {
  switch (state) {
    case 'waiting':
      return 'Waiting for the other uploads';
    case 'sending':
      return `Uploading, ${percentOf(progress)}%`;
    case 'checking':
      return 'Checking the file';
    case 'done':
      return 'Added';
    case 'cancelled':
      return 'Upload cancelled';
    case 'refused':
    case 'failed':
      return message ?? 'The upload stopped. Try again.';
  }
};

/** The progress bar’s name for a screen reader. */
export const progressLabel = (progress: number): string => `Upload progress ${percentOf(progress)} percent`;

/** Whether a tile still has work (its batch waits for it). */
export const tileBusy = (state: TileState): boolean => state === 'waiting' || state === 'sending' || state === 'checking';

/** Said when leaving the board stopped uploads that were still going. */
export const leftUploadsSentence = (count: number): string =>
  count === 1 ? 'An upload was stopped because you left the board. Add the file again to finish it.' : `${count} uploads were stopped because you left the board. Add the files again to finish them.`;

/** Said for files picked, dropped or pasted on a board that can’t change now. */
export const READ_ONLY_DROP = "This board can’t be changed right now, so the files weren’t added.";

/** A picture’s or video’s name for a screen reader: "Picture: sunset.png, alt text Sunset over the bay". */
export const mediaLabel = (type: 'image' | 'video', src: unknown, alt: unknown, state: 'ok' | 'missing' | 'broken' = 'ok'): string => {
  const name = typeof src === 'string' ? (src.split('/').pop() ?? src) : '';
  const words = typeof alt === 'string' ? alt.trim().replace(/\s+/g, ' ').slice(0, 200) : '';
  const head = `${type === 'video' ? 'Video' : 'Picture'}${name !== '' ? `: ${name}` : ''}`;
  const tail = state === 'missing' ? ', file missing' : state === 'broken' ? ", can’t be shown" : '';
  return `${head}${words !== '' ? `, alt text ${words}` : ', no alt text'}${tail}`;
};

/** The placeholder words for a picture or video whose file is gone. */
export const missingWords = (src: string): string => `Missing: ${src}`;

/** "1:05" from seconds (minutes and seconds; hours when it is that long). */
export const clockOf = (seconds: number): string => {
  const s = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`;
};

/** The scrub bar’s words for a screen reader. */
export const positionWords = (at: number, total: number): string => `${clockOf(at)} of ${clockOf(total)}`;

/** The position bar’s title while a video’s length is unknown (a Chrome screen recording, until it has played once). */
export const UNKNOWN_LENGTH_TITLE = 'Length unknown until it has played once';

export type PlayerClock = { text: string; max: number; value: number; disabled: boolean; title: string; valuetext: string };

/**
 * The player’s clock and position bar for the time played and the video’s length as the browser reports it. A known
 * length: "0:12 / 1:15" and a bar from 0 to it. Unknown (a recording reports Infinity until it has played through, and
 * NaN before the file is read): the time played only, and a still bar (no jump, no division by it), with its reason
 * once the file is read. Never "NaN" or "Infinity" in any word.
 */
export const playerClock = (at: number, length: number): PlayerClock => {
  const played = Number.isFinite(at) && at > 0 ? at : 0;
  if (Number.isFinite(length) && length > 0) return { text: `${clockOf(played)} / ${clockOf(length)}`, max: length, value: Math.min(played, length), disabled: false, title: '', valuetext: positionWords(played, length) };
  const read = length === Number.POSITIVE_INFINITY;
  return { text: clockOf(played), max: 0, value: 0, disabled: true, title: read ? UNKNOWN_LENGTH_TITLE : '', valuetext: `${clockOf(played)} played${read ? ', length unknown' : ''}` };
};

/** Said for Play on a video whose file is gone (the board shows its box as missing). */
export const videoMissingSentence = (src: string): string => `${src.slice(src.lastIndexOf('/') + 1)} is missing from the board’s files, so it can’t play. Ask the agent to add it again.`;

/** The sentence when a video can’t play on this device. */
export const VIDEO_CANT_PLAY = "This device can’t play this kind of video. Ask the agent for an MP4 (H.264) copy.";

/** Picture level of detail (AD-12): the decode width for an on-screen width, 512, 2048 or the file’s own (0). */
export const pictureLevel = (screenPx: number): number => (screenPx <= 512 ? 512 : screenPx <= 2048 * 1.5 ? 2048 : 0);

/** A header row when the first row is all text and some row below it has a number. */
export const looksLikeHeader = (grid: TableGrid): boolean => {
  const [first, ...rest] = grid.rows;
  if (first === undefined || rest.length === 0) return false;
  const numeric = (text: string): boolean => /^[-+−]?[$€£¥₹]?\s*[\d.,\s]+%?$/u.test(text.trim()) && /\d/.test(text);
  return first.every((cell) => cell.trim() !== '' && !numeric(cell)) && rest.some((row) => row.some(numeric));
};
