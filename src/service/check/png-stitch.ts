// Stack PNG strips into one picture (documentation/specs/system-board-layout-and-visual-check.md §B.4,
// overviews). The visual system check captures each 900px band of a board area at a reduced scale in
// the browser; this joins the strips top to bottom into the area's overview image. Pure Node (zlib
// only), no dependency. It reads only what Chrome's encoder writes (8-bit RGB or RGBA, not
// interlaced) and refuses anything else, and every size is bounded before a buffer is allocated.

import { promisify } from 'node:util';
import { deflate, deflateSync, inflateSync } from 'node:zlib';

const deflateAsync = promisify(deflate);

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The largest side a strip or the stitched picture may have (a 4 000px overview is far inside it). */
export const PNG_STITCH_SIDE_MAX = 16_384;
/** Raw pixels of the stitched picture, bounding the memory one overview takes (≤ 80 MB as RGBA; an overview is about 3 MP). */
export const PNG_STITCH_PIXELS_MAX = 20_000_000;

// The wall picture's allocation bounds (flow-rows-technical §6). They live here, beside the canvas
// that allocates, so `createCanvas` can refuse an oversized picture before any buffer exists without
// a circular import; `wall-picture.ts` re-exports them as its own surface and plans within them.
/** The largest side the wall picture may have, px. */
export const WALL_PICTURE_SIDE_MAX = 4096;
/** Raw pixels of the wall picture (≈ 24 MB as RGB), enforced before allocation. */
export const WALL_PICTURE_PIXELS_MAX = 8_000_000;

/** A rectangle in picture pixels. */
export type Box = { x: number; y: number; width: number; height: number };

/** An RGB canvas (3 bytes a pixel), rows top to bottom. */
export type Canvas = { width: number; height: number; rows: Buffer[] };

export class PngStitchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PngStitchError';
  }
}

export type DecodedPng = { width: number; height: number; channels: 3 | 4; rows: Buffer[] };

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

const crc32 = (bytes: Buffer): number => {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
};

const chunk = (type: string, data: Buffer): Buffer => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
};

const paeth = (a: number, b: number, c: number): number => {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** Decode one PNG into rows of raw pixels. Throws `PngStitchError` for anything outside the supported shape. */
export const decodePng = (png: Buffer): DecodedPng => {
  if (png.length < 33 || !png.subarray(0, 8).equals(SIGNATURE)) throw new PngStitchError('Not a PNG.');
  let at = 8;
  let width = 0;
  let height = 0;
  let channels: 3 | 4 = 3;
  const data: Buffer[] = [];
  let sawHeader = false;
  while (at + 8 <= png.length) {
    const length = png.readUInt32BE(at);
    const type = png.toString('latin1', at + 4, at + 8);
    const start = at + 8;
    const end = start + length;
    if (end + 4 > png.length) throw new PngStitchError('A PNG chunk runs past the end of the file.');
    if (type === 'IHDR') {
      if (length !== 13) throw new PngStitchError('Bad PNG header.');
      width = png.readUInt32BE(start);
      height = png.readUInt32BE(start + 4);
      const depth = png[start + 8];
      const colour = png[start + 9];
      const interlace = png[start + 12];
      if (depth !== 8 || (colour !== 2 && colour !== 6) || interlace !== 0) throw new PngStitchError('Only 8-bit RGB or RGBA PNGs without interlacing are read.');
      if (width < 1 || height < 1 || width > PNG_STITCH_SIDE_MAX || height > PNG_STITCH_SIDE_MAX) throw new PngStitchError('The PNG is too large to read.');
      channels = colour === 6 ? 4 : 3;
      sawHeader = true;
    } else if (type === 'IDAT') {
      data.push(png.subarray(start, end));
    } else if (type === 'IEND') {
      break;
    }
    at = end + 4;
  }
  if (!sawHeader) throw new PngStitchError('Bad PNG header.');
  const stride = width * channels;
  const expected = (stride + 1) * height;
  if (width * height > PNG_STITCH_PIXELS_MAX) throw new PngStitchError('The PNG is too large to read.');
  let raw: Buffer;
  try {
    // Bounded: a deflate stream that would grow past the expected size stops there instead of filling memory.
    raw = inflateSync(Buffer.concat(data), { maxOutputLength: expected + 1 });
  } catch {
    throw new PngStitchError('The PNG data could not be read.');
  }
  if (raw.length !== expected) throw new PngStitchError('The PNG data has the wrong size.');
  const rows: Buffer[] = [];
  let previous: Buffer = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const offset = y * (stride + 1);
    const filter = raw[offset];
    const line = Buffer.from(raw.subarray(offset + 1, offset + 1 + stride));
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? (line[x - channels] ?? 0) : 0;
      const up = previous[x] ?? 0;
      const upLeft = x >= channels ? (previous[x - channels] ?? 0) : 0;
      const value = line[x] ?? 0;
      switch (filter) {
        case 0:
          break;
        case 1:
          line[x] = (value + left) & 0xff;
          break;
        case 2:
          line[x] = (value + up) & 0xff;
          break;
        case 3:
          line[x] = (value + ((left + up) >> 1)) & 0xff;
          break;
        case 4:
          line[x] = (value + paeth(left, up, upLeft)) & 0xff;
          break;
        default:
          throw new PngStitchError('Unknown PNG row filter.');
      }
    }
    rows.push(line);
    previous = line;
  }
  return { width, height, channels, rows };
};

/** Encode rows as an 8-bit RGB or RGBA PNG (the Up filter on every row: screenshots compress well with it). */
export const encodePng = (image: DecodedPng): Buffer => {
  const stride = image.width * image.channels;
  const raw = Buffer.alloc((stride + 1) * image.height);
  let previous: Buffer = Buffer.alloc(stride);
  image.rows.forEach((row, y) => {
    const offset = y * (stride + 1);
    raw[offset] = 2;
    for (let x = 0; x < stride; x += 1) raw[offset + 1 + x] = ((row[x] ?? 0) - (previous[x] ?? 0)) & 0xff;
    previous = row;
  });
  const header = Buffer.alloc(13);
  header.writeUInt32BE(image.width, 0);
  header.writeUInt32BE(image.height, 4);
  header[8] = 8;
  header[9] = image.channels === 4 ? 6 : 2;
  return Buffer.concat([SIGNATURE, chunk('IHDR', header), chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
};

/**
 * One picture from strips stacked top to bottom. Every strip is cut or padded (white) to the first
 * strip's width and turned into its channel count, so a strip one pixel narrower after rounding never
 * shifts the rows; `skipTop` drops rows from the top of a strip (an overlap with the one above). Throws
 * `PngStitchError` when a strip can't be read or the result would be too large.
 */
export const stitchPngs = (strips: readonly Buffer[], options: { skipTop?: readonly number[] } = {}): Buffer => {
  if (strips.length === 0) throw new PngStitchError('No strips to stitch.');
  // `skipTop[i]` rows are dropped from the top of strip i: the part an earlier strip already shows.
  const decoded = strips.map((strip, index) => {
    const picture = decodePng(strip);
    const skip = Math.min(picture.height, Math.max(0, Math.floor(options.skipTop?.[index] ?? 0)));
    return skip === 0 ? picture : { ...picture, height: picture.height - skip, rows: picture.rows.slice(skip) };
  });
  const first = decoded[0];
  if (first === undefined) throw new PngStitchError('No strips to stitch.');
  const { width, channels } = first;
  const height = decoded.reduce((sum, strip) => sum + strip.height, 0);
  if (height < 1) throw new PngStitchError('No rows to stitch.');
  if (height > PNG_STITCH_SIDE_MAX || width * height > PNG_STITCH_PIXELS_MAX) throw new PngStitchError('The stitched picture would be too large.');
  const rows: Buffer[] = [];
  for (const strip of decoded) {
    for (const row of strip.rows) {
      const out = Buffer.alloc(width * channels, 0xff);
      const shared = Math.min(width, strip.width);
      for (let x = 0; x < shared; x += 1) {
        for (let c = 0; c < 3; c += 1) out[x * channels + c] = row[x * strip.channels + c] ?? 0xff;
        if (channels === 4) out[x * 4 + 3] = strip.channels === 4 ? (row[x * 4 + 3] ?? 0xff) : 0xff;
      }
      rows.push(out);
    }
  }
  return encodePng({ width, height, channels, rows });
};

/** The gap between pictures side by side, px, and its colour (a light grey that reads on white and on a dark screen). */
export const SIDE_BY_SIDE_GAP = 16;
const GAP_GREY = 0xd0;

/**
 * One picture from pictures laid left to right, top-aligned at their own size (system-builder-depth T17
 * frames, T18 compare sheets), with `gap` px of grey between them; a shorter one is padded white below.
 * With `captions`, a `CAPTION_BAND` band above each picture names it.
 * Each is cut to `maxHeight` (default: as tall as the bounds allow), so a long page still makes a sheet;
 * the result is RGBA. Throws `PngStitchError` when a picture can't be read or the width alone is too large.
 */
export const stitchSideBySide = (pictures: readonly Buffer[], options: { gap?: number; maxHeight?: number; captions?: readonly string[] } = {}): Buffer => {
  if (pictures.length === 0) throw new PngStitchError('No pictures to stitch.');
  const gap = Math.max(0, Math.floor(options.gap ?? SIDE_BY_SIDE_GAP));
  const decoded = pictures.map(decodePng);
  const width = decoded.reduce((sum, picture) => sum + picture.width, 0) + gap * (decoded.length - 1);
  if (width > PNG_STITCH_SIDE_MAX) throw new PngStitchError('The stitched picture would be too large.');
  const band = options.captions === undefined ? 0 : CAPTION_BAND;
  const fits = Math.min(PNG_STITCH_SIDE_MAX, Math.floor(PNG_STITCH_PIXELS_MAX / width), Math.floor(options.maxHeight ?? PNG_STITCH_SIDE_MAX)) - band;
  const height = Math.min(fits, Math.max(...decoded.map((picture) => picture.height)));
  if (height < 1) throw new PngStitchError('The stitched picture would be too large.');
  const rows: Buffer[] = [];
  if (options.captions !== undefined) {
    const captions = options.captions;
    const bandRows = Array.from({ length: band }, () => Buffer.alloc(width * 4, 0xff));
    let left = 0;
    decoded.forEach((picture, index) => {
      drawCaption(bandRows, left, picture.width, captions[index] ?? '');
      left += picture.width + gap;
    });
    rows.push(...bandRows);
  }
  for (let y = 0; y < height; y += 1) {
    const out = Buffer.alloc(width * 4, 0xff);
    let left = 0;
    decoded.forEach((picture, index) => {
      const row = y < picture.height ? picture.rows[y] : undefined;
      if (row !== undefined) {
        for (let x = 0; x < picture.width; x += 1) {
          const at = (left + x) * 4;
          for (let c = 0; c < 3; c += 1) out[at + c] = row[x * picture.channels + c] ?? 0xff;
          out[at + 3] = picture.channels === 4 ? (row[x * 4 + 3] ?? 0xff) : 0xff;
        }
      }
      left += picture.width;
      if (index < decoded.length - 1) {
        for (let x = 0; x < gap; x += 1) {
          const at = (left + x) * 4;
          out[at] = GAP_GREY;
          out[at + 1] = GAP_GREY;
          out[at + 2] = GAP_GREY;
        }
        left += gap;
      }
    });
    rows.push(out);
  }
  return encodePng({ width, height: height + band, channels: 4, rows });
};

/** A caption band's height above each picture, px: two-times-scaled 7 px letters with room around them. */
export const CAPTION_BAND = 22;
const CAPTION_INK = 0x30;
const CAPTION_GROUND = 0xe8;

/**
 * A 5×7 letter for each character a caption uses (upper case, digits, a little punctuation): seven rows of
 * five bits, the high bit on the left. Captions are drawn by the check itself; Node has no text renderer.
 */
const GLYPHS: Readonly<Record<string, readonly number[]>> = {
  A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14], D: [30, 17, 17, 17, 17, 17, 30],
  E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16], G: [14, 17, 16, 23, 17, 17, 15], H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14], J: [7, 2, 2, 2, 2, 18, 12], K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17], N: [17, 17, 25, 21, 19, 17, 17], O: [14, 17, 17, 17, 17, 17, 14], P: [30, 17, 17, 30, 16, 16, 16],
  Q: [14, 17, 17, 17, 21, 18, 13], R: [30, 17, 17, 30, 20, 18, 17], S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14], V: [17, 17, 17, 17, 17, 10, 4], W: [17, 17, 17, 21, 21, 21, 10], X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 10, 4, 4, 4, 4], Z: [31, 1, 2, 4, 8, 16, 31],
  '0': [14, 17, 19, 21, 25, 17, 14], '1': [4, 12, 4, 4, 4, 4, 14], '2': [14, 17, 1, 2, 4, 8, 31], '3': [31, 2, 4, 2, 1, 17, 14],
  '4': [2, 6, 10, 18, 31, 2, 2], '5': [31, 16, 30, 1, 1, 17, 14], '6': [6, 8, 16, 30, 17, 17, 14], '7': [31, 1, 2, 4, 8, 8, 8],
  '8': [14, 17, 17, 14, 17, 17, 14], '9': [14, 17, 17, 15, 1, 2, 12],
  ' ': [0, 0, 0, 0, 0, 0, 0], '/': [1, 2, 2, 4, 8, 8, 16], '-': [0, 0, 0, 31, 0, 0, 0], '.': [0, 0, 0, 0, 0, 12, 12],
  ':': [0, 12, 12, 0, 12, 12, 0], '(': [2, 4, 8, 8, 8, 4, 2], ')': [8, 4, 2, 2, 2, 4, 8], ',': [0, 0, 0, 0, 12, 4, 8],
  // Added for the wall picture's labels and headers (flow-rows-technical §6.1).
  '·': [0, 0, 0, 12, 12, 0, 0], '&': [12, 18, 20, 8, 21, 18, 13], '+': [0, 4, 4, 31, 4, 4, 0], '?': [14, 17, 1, 2, 4, 0, 4],
  '!': [4, 4, 4, 4, 4, 0, 4], "'": [4, 4, 4, 0, 0, 0, 0], '#': [10, 10, 31, 10, 31, 10, 10], '%': [24, 25, 2, 4, 8, 19, 3],
};

/**
 * Draw `text` (upper-cased; a character without a letter is a space) on a light ground across `width`
 * px of the band rows from `left`: at twice size when it fits, else at size one, cut to the width.
 */
const drawCaption = (band: Buffer[], left: number, width: number, text: string): void => {
  for (const row of band) row.fill(CAPTION_GROUND, left * 4, (left + width) * 4);
  for (const row of band) for (let x = left; x < left + width; x += 1) row[x * 4 + 3] = 0xff;
  const letters = [...text.toUpperCase()].map((char) => GLYPHS[char] ?? GLYPHS[' '] ?? []);
  const room = width - 8;
  const scale = letters.length * 12 <= room ? 2 : 1;
  const top = Math.floor((CAPTION_BAND - 7 * scale) / 2);
  letters.slice(0, Math.max(0, Math.floor(room / (6 * scale)))).forEach((glyph, index) => {
    glyph.forEach((bits, gy) => {
      for (let gx = 0; gx < 5; gx += 1) {
        if ((bits & (16 >> gx)) === 0) continue;
        for (let dy = 0; dy < scale; dy += 1) {
          for (let dx = 0; dx < scale; dx += 1) {
            const row = band[top + gy * scale + dy];
            const x = left + 4 + index * 6 * scale + gx * scale + dx;
            if (row === undefined || x >= left + width) continue;
            row[x * 4] = CAPTION_INK;
            row[x * 4 + 1] = CAPTION_INK;
            row[x * 4 + 2] = CAPTION_INK;
          }
        }
      }
    });
  });
};

/** A picture's kind and size from its header (PNG IHDR, JPEG SOF), or null when it is neither or broken. */
export const pictureSize = (bytes: Buffer): { type: 'png' | 'jpeg'; width: number; height: number } | null => {
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(SIGNATURE) && bytes.toString('latin1', 12, 16) === 'IHDR') {
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    return width > 0 && height > 0 ? { type: 'png', width, height } : null;
  }
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  // Segments after SOI: each marker 0xFF xx, then a 2-byte length, until a start-of-frame names the size.
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1; // fill byte
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null; // end of image or scan data before any frame header
    const length = bytes.readUInt16BE(at + 2);
    if (length < 2) return null;
    const startOfFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (startOfFrame) {
      if (at + 9 > bytes.length) return null;
      const height = bytes.readUInt16BE(at + 5);
      const width = bytes.readUInt16BE(at + 7);
      return width > 0 && height > 0 ? { type: 'jpeg', width, height } : null;
    }
    at += 2 + length;
  }
  return null;
};

// ---- The wall picture's canvas (flow-rows-technical §6.1): bounded, pure primitives ----
// The picture draws its own pixels in Node (no browser, no HTML, no text renderer): a grey ground,
// scaled artboards, 5×7 glyph labels and chevrons. Every allocation is bounded before it happens.

const setPixel = (canvas: Canvas, x: number, y: number, grey: number): void => {
  if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return;
  const row = canvas.rows[y];
  if (row === undefined) return;
  const at = x * 3;
  row[at] = grey;
  row[at + 1] = grey;
  row[at + 2] = grey;
};

/**
 * An RGB canvas filled with `ground`. Refuses a side over `WALL_PICTURE_SIDE_MAX` or more than
 * `WALL_PICTURE_PIXELS_MAX` pixels **before** allocating, so an oversized plan never costs memory.
 */
export const createCanvas = (width: number, height: number, ground: number): Canvas => {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw new PngStitchError('The wall picture needs a whole, positive size.');
  if (width > WALL_PICTURE_SIDE_MAX || height > WALL_PICTURE_SIDE_MAX || width * height > WALL_PICTURE_PIXELS_MAX) throw new PngStitchError('The wall picture would be too large.');
  return { width, height, rows: Array.from({ length: height }, () => Buffer.alloc(width * 3, ground)) };
};

/** Fill a box with one grey, clipped to the canvas. */
export const fillBox = (canvas: Canvas, box: Box, grey: number): void => {
  const x0 = Math.max(0, Math.floor(box.x));
  const y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(canvas.width, Math.floor(box.x + box.width));
  const y1 = Math.min(canvas.height, Math.floor(box.y + box.height));
  for (let y = y0; y < y1; y += 1) canvas.rows[y]?.fill(grey, x0 * 3, x1 * 3);
};

/** A 1 px border around a box, clipped to the canvas. */
export const strokeBox = (canvas: Canvas, box: Box, grey: number): void => {
  const x = Math.floor(box.x);
  const y = Math.floor(box.y);
  const w = Math.floor(box.width);
  const h = Math.floor(box.height);
  for (let i = 0; i < w; i += 1) {
    setPixel(canvas, x + i, y, grey);
    setPixel(canvas, x + i, y + h - 1, grey);
  }
  for (let j = 0; j < h; j += 1) {
    setPixel(canvas, x, y + j, grey);
    setPixel(canvas, x + w - 1, y + j, grey);
  }
};

/**
 * Draw a decoded PNG into `box` with an area-average box filter, each source pixel alpha-composited
 * over white first. One destination pixel averages the source pixels whose centres fall in its bin,
 * so a 2×2 checker scaled to 1×1 is grey. The source is bounded by `decodePng`; the box by the plan.
 */
export const drawScaled = (canvas: Canvas, decoded: DecodedPng, box: Box): void => {
  const bw = Math.max(1, Math.floor(box.width));
  const bh = Math.max(1, Math.floor(box.height));
  const bx = Math.floor(box.x);
  const by = Math.floor(box.y);
  const { width: sw, height: sh, channels } = decoded;
  for (let dy = 0; dy < bh; dy += 1) {
    const sy0 = Math.floor((dy * sh) / bh);
    const sy1 = Math.max(sy0 + 1, Math.floor(((dy + 1) * sh) / bh));
    for (let dx = 0; dx < bw; dx += 1) {
      const sx0 = Math.floor((dx * sw) / bw);
      const sx1 = Math.max(sx0 + 1, Math.floor(((dx + 1) * sw) / bw));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let sy = sy0; sy < sy1 && sy < sh; sy += 1) {
        const row = decoded.rows[sy];
        if (row === undefined) continue;
        for (let sx = sx0; sx < sx1 && sx < sw; sx += 1) {
          const at = sx * channels;
          const alpha = channels === 4 ? (row[at + 3] ?? 255) / 255 : 1;
          r += (row[at] ?? 0) * alpha + 255 * (1 - alpha);
          g += (row[at + 1] ?? 0) * alpha + 255 * (1 - alpha);
          b += (row[at + 2] ?? 0) * alpha + 255 * (1 - alpha);
          n += 1;
        }
      }
      if (n === 0) continue;
      const px = bx + dx;
      const py = by + dy;
      if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) continue;
      const out = canvas.rows[py];
      if (out === undefined) continue;
      const o = px * 3;
      out[o] = Math.round(r / n);
      out[o + 1] = Math.round(g / n);
      out[o + 2] = Math.round(b / n);
    }
  }
};

/** The average colour and cover of the source pixels in one bin, colour weighted by cover. */
const sampleBin = (decoded: DecodedPng, dx: number, dy: number, bw: number, bh: number): [r: number, g: number, b: number, a: number] => {
  const { width: sw, height: sh, channels } = decoded;
  const sx0 = Math.floor((dx * sw) / bw);
  const sx1 = Math.max(sx0 + 1, Math.floor(((dx + 1) * sw) / bw));
  const sy0 = Math.floor((dy * sh) / bh);
  const sy1 = Math.max(sy0 + 1, Math.floor(((dy + 1) * sh) / bh));
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  let n = 0;
  for (let sy = sy0; sy < sy1 && sy < sh; sy += 1) {
    const row = decoded.rows[sy];
    if (row === undefined) continue;
    for (let sx = sx0; sx < sx1 && sx < sw; sx += 1) {
      const at = sx * channels;
      const alpha = channels === 4 ? (row[at + 3] ?? 255) / 255 : 1;
      r += (row[at] ?? 0) * alpha;
      g += (row[at + 1] ?? 0) * alpha;
      b += (row[at + 2] ?? 0) * alpha;
      a += alpha;
      n += 1;
    }
  }
  return a === 0 || n === 0 ? [0, 0, 0, 0] : [r / a, g / a, b / a, a / n];
};

/** `top` blended over `row` at `at` (3 colour bytes), by its cover. */
const blend = (row: Buffer, at: number, top: readonly [number, number, number, number]): void => {
  const [r, g, b, a] = top;
  if (a === 0) return;
  row[at] = Math.round(r * a + (row[at] ?? 0) * (1 - a));
  row[at + 1] = Math.round(g * a + (row[at + 1] ?? 0) * (1 - a));
  row[at + 2] = Math.round(b * a + (row[at + 2] ?? 0) * (1 - a));
};

/** Draw a see-through PNG into `box`, over what the canvas already shows (the drawings over a wall). */
export const drawOver = (canvas: Canvas, decoded: DecodedPng, box: Box): void => {
  const bw = Math.max(1, Math.floor(box.width));
  const bh = Math.max(1, Math.floor(box.height));
  for (let dy = 0; dy < bh; dy += 1) {
    const py = Math.floor(box.y) + dy;
    const out = py < 0 || py >= canvas.height ? undefined : canvas.rows[py];
    if (out === undefined) continue;
    for (let dx = 0; dx < bw; dx += 1) {
      const px = Math.floor(box.x) + dx;
      if (px >= 0 && px < canvas.width) blend(out, px * 3, sampleBin(decoded, dx, dy, bw, bh));
    }
  }
};

/** `top`, a see-through PNG, laid over the whole of `base` (scaled to its size): a thumbnail with its drawings. */
export const overlayPng = (base: Buffer, top: Buffer): Buffer => {
  const under = decodePng(base);
  const over = decodePng(top);
  under.rows.forEach((row, y) => {
    for (let x = 0; x < under.width; x += 1) blend(row, x * under.channels, sampleBin(over, x, y, under.width, under.height));
  });
  return encodePng(under);
};

/** Whether `text` has at least one drawable glyph (a non-space character the font knows). */
export const hasInk = (text: string): boolean => [...text.toUpperCase()].some((char) => char !== ' ' && GLYPHS[char] !== undefined);

/**
 * Draw `text` (upper-cased; an unknown character is a space) left-aligned at `x`, cut to `width`,
 * vertically centred in a `CAPTION_BAND` band whose top is `y`. `prefer` 2 draws at twice size when
 * the whole text fits, else at size one. Answers whether any glyph was cut.
 */
export const drawText = (canvas: Canvas, x: number, y: number, width: number, text: string, prefer: 1 | 2): { cut: boolean } => {
  const letters = [...text.toUpperCase()].map((char) => GLYPHS[char] ?? GLYPHS[' '] ?? []);
  const scale: 1 | 2 = prefer === 2 && letters.length * 12 <= width ? 2 : 1;
  const top = y + Math.floor((CAPTION_BAND - 7 * scale) / 2);
  let cut = false;
  letters.forEach((glyph, index) => {
    const gx = x + index * 6 * scale;
    if (gx + 5 * scale > x + width) {
      cut = true;
      return;
    }
    glyph.forEach((bits, gy) => {
      for (let cx = 0; cx < 5; cx += 1) {
        if ((bits & (16 >> cx)) === 0) continue;
        for (let dy = 0; dy < scale; dy += 1) {
          for (let dx = 0; dx < scale; dx += 1) setPixel(canvas, gx + cx * scale + dx, top + gy * scale + dy, CAPTION_INK);
        }
      }
    });
  });
  return { cut };
};

const CHEVRON_INK = 0x80;

const plotLine = (canvas: Canvas, x0: number, y0: number, x1: number, y1: number, grey: number, thick: number): void => {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  for (let i = 0; i <= steps; i += 1) {
    const x = Math.round(x0 + ((x1 - x0) * i) / steps);
    const y = Math.round(y0 + ((y1 - y0) * i) / steps);
    for (let dy = 0; dy < thick; dy += 1) for (let dx = 0; dx < thick; dx += 1) setPixel(canvas, x + dx, y + dy, grey);
  }
};

/** A right-pointing chevron centred on `(cx, cy)`, `size` px tall, in a muted grey. */
export const drawChevron = (canvas: Canvas, cx: number, cy: number, size: number): void => {
  const half = Math.max(2, Math.floor(size / 2));
  const arm = Math.max(1, Math.floor(half / 2));
  plotLine(canvas, cx - arm, cy - half, cx + arm, cy, CHEVRON_INK, 2);
  plotLine(canvas, cx + arm, cy, cx - arm, cy + half, CHEVRON_INK, 2);
};

/** Encode the canvas as an 8-bit RGB PNG, compressing with the async `zlib.deflate` so the event loop is not held. */
export const encodeCanvasAsync = async (canvas: Canvas): Promise<Buffer> => {
  const stride = canvas.width * 3;
  const raw = Buffer.alloc((stride + 1) * canvas.height);
  let previous: Buffer = Buffer.alloc(stride);
  canvas.rows.forEach((row, y) => {
    const offset = y * (stride + 1);
    raw[offset] = 2;
    for (let x = 0; x < stride; x += 1) raw[offset + 1 + x] = ((row[x] ?? 0) - (previous[x] ?? 0)) & 0xff;
    previous = row;
  });
  const header = Buffer.alloc(13);
  header.writeUInt32BE(canvas.width, 0);
  header.writeUInt32BE(canvas.height, 4);
  header[8] = 8;
  header[9] = 2;
  const compressed = await deflateAsync(raw, { level: 6 });
  return Buffer.concat([SIGNATURE, chunk('IHDR', header), chunk('IDAT', compressed), chunk('IEND', Buffer.alloc(0))]);
};
