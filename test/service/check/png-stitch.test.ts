// The overview stitcher (src/service/check/png-stitch.ts): PNGs written with each of the five row
// filters decode to the same pixels, strips stack top to bottom at the first strip's width, and
// anything outside Chrome's shape (16-bit, palette, interlaced, truncated, oversized) is refused.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';

import {
  createCanvas,
  decodePng,
  drawChevron,
  drawScaled,
  drawText,
  encodeCanvasAsync,
  encodePng,
  fillBox,
  hasInk,
  PNG_STITCH_PIXELS_MAX,
  PNG_STITCH_SIDE_MAX,
  PngStitchError,
  stitchPngs,
  strokeBox,
  WALL_PICTURE_PIXELS_MAX,
  WALL_PICTURE_SIDE_MAX,
  type DecodedPng,
} from '../../../src/service/check/png-stitch.ts';

const image = (width: number, height: number, channels: 3 | 4, seed: number): DecodedPng => ({
  width,
  height,
  channels,
  rows: Array.from({ length: height }, (_, y) => Buffer.from(Array.from({ length: width * channels }, (_, x) => (x * 7 + y * 13 + seed * 31) & 0xff))),
});

const paeth = (a: number, b: number, c: number): number => {
  const p = a + b - c;
  const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** A PNG whose rows use `filter` (0 to 4), built independently of the encoder under test. */
const pngWithFilter = (source: DecodedPng, filter: number, header: { depth?: number; colour?: number; interlace?: number } = {}): Buffer => {
  const stride = source.width * source.channels;
  const raw: number[] = [];
  let previous: Buffer = Buffer.alloc(stride);
  for (const row of source.rows) {
    raw.push(filter);
    for (let x = 0; x < stride; x += 1) {
      const value = row[x] ?? 0;
      const left = x >= source.channels ? (row[x - source.channels] ?? 0) : 0;
      const up = previous[x] ?? 0;
      const upLeft = x >= source.channels ? (previous[x - source.channels] ?? 0) : 0;
      const predicted = [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][filter] ?? 0;
      raw.push((value - predicted) & 0xff);
    }
    previous = row;
  }
  const encoded = encodePng(source);
  // Swap the encoder's IDAT for this one, and optionally patch the header fields.
  const ihdr = Buffer.from(encoded.subarray(8, 8 + 25));
  if (header.depth !== undefined) ihdr[8 + 8] = header.depth;
  if (header.colour !== undefined) ihdr[8 + 9] = header.colour;
  if (header.interlace !== undefined) ihdr[8 + 12] = header.interlace;
  const data = deflateSync(Buffer.from(raw));
  const idatHead = Buffer.alloc(8);
  idatHead.writeUInt32BE(data.length, 0);
  idatHead.write('IDAT', 4, 'latin1');
  return Buffer.concat([encoded.subarray(0, 8), ihdr, idatHead, data, Buffer.alloc(4), Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82])]);
};

test('every row filter decodes to the same pixels, RGB and RGBA', () => {
  for (const channels of [3, 4] as const) {
    const source = image(9, 6, channels, channels);
    for (const filter of [0, 1, 2, 3, 4]) {
      const decoded = decodePng(pngWithFilter(source, filter));
      assert.equal(decoded.width, 9);
      assert.equal(decoded.height, 6);
      assert.equal(decoded.channels, channels);
      assert.deepEqual(decoded.rows, source.rows, `filter ${filter}, ${channels} channels`);
    }
  }
});

test('encode then decode is lossless', () => {
  const source = image(17, 5, 3, 2);
  assert.deepEqual(decodePng(encodePng(source)).rows, source.rows);
});

test('strips stack top to bottom at the first width; a narrower strip is padded white, a wider one cut', () => {
  const a = image(10, 3, 3, 1);
  const b = image(8, 2, 3, 2);
  const c = image(12, 4, 3, 3);
  const out = decodePng(stitchPngs([encodePng(a), encodePng(b), encodePng(c)]));
  assert.equal(out.width, 10);
  assert.equal(out.height, 9);
  assert.deepEqual(out.rows.slice(0, 3), a.rows);
  assert.deepEqual(out.rows[3]?.subarray(0, 24), b.rows[0]);
  assert.deepEqual([...(out.rows[3]?.subarray(24) ?? [])], [0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
  assert.deepEqual(out.rows[5], c.rows[0]?.subarray(0, 30));
});

test('an RGBA strip after an RGB one becomes RGB; an RGB strip under an RGBA one gets an opaque alpha', () => {
  const rgb = image(4, 1, 3, 1);
  const rgba = image(4, 1, 4, 2);
  const asRgb = decodePng(stitchPngs([encodePng(rgb), encodePng(rgba)]));
  assert.equal(asRgb.channels, 3);
  assert.deepEqual([...(asRgb.rows[1] ?? [])], [0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14].map((i) => rgba.rows[0]?.[i]));
  const asRgba = decodePng(stitchPngs([encodePng(rgba), encodePng(rgb)]));
  assert.deepEqual([...(asRgba.rows[1] ?? [])].filter((_, i) => i % 4 === 3), [0xff, 0xff, 0xff, 0xff]);
});

test('refused: not a PNG, 16-bit, palette, interlaced, truncated, too tall, nothing to stitch', () => {
  const source = image(3, 2, 3, 1);
  const refuses = (bytes: Buffer, what: string): void => assert.throws(() => decodePng(bytes), PngStitchError, what);
  refuses(Buffer.from('not a png at all, just some text here'), 'not a PNG');
  refuses(pngWithFilter(source, 0, { depth: 16 }), '16-bit');
  refuses(pngWithFilter(source, 0, { colour: 3 }), 'palette');
  refuses(pngWithFilter(source, 0, { interlace: 1 }), 'interlaced');
  const good = encodePng(source);
  refuses(good.subarray(0, good.length - 20), 'truncated');
  const tall = Buffer.from(good);
  tall.writeUInt32BE(PNG_STITCH_SIDE_MAX + 1, 20);
  assert.throws(() => decodePng(tall), /too large to read/, 'too tall is refused before anything is inflated');
  assert.throws(() => stitchPngs([]), PngStitchError);
  // Many strips whose total height passes the side limit.
  const strip = encodePng(image(2, 4000, 3, 1));
  assert.throws(() => stitchPngs([strip, strip, strip, strip, strip]), PngStitchError);
});

test('a deflate stream that inflates past the expected size is refused, not read into memory', () => {
  const source = image(2, 2, 3, 1);
  const good = encodePng(source);
  const bomb = deflateSync(Buffer.alloc(10_000_000));
  const head = Buffer.alloc(8);
  head.writeUInt32BE(bomb.length, 0);
  head.write('IDAT', 4, 'latin1');
  const bytes = Buffer.concat([good.subarray(0, 33), head, bomb, Buffer.alloc(4), Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82])]);
  // The inflate itself stops at the expected size (not a full inflate followed by a size check).
  assert.throws(() => decodePng(bytes), (error: unknown) => error instanceof PngStitchError && /could not be read/.test(error.message));
});

test('a header inside the side limit but over the pixel limit is refused before anything is inflated', () => {
  const good = encodePng(image(2, 2, 3, 1));
  const wide = Buffer.from(good);
  // 16 384 × 2 000 = 32.8 MP: each side passes PNG_STITCH_SIDE_MAX, the product passes PNG_STITCH_PIXELS_MAX.
  wide.writeUInt32BE(PNG_STITCH_SIDE_MAX, 16);
  wide.writeUInt32BE(2000, 20);
  assert.ok(PNG_STITCH_SIDE_MAX * 2000 > PNG_STITCH_PIXELS_MAX);
  assert.throws(() => decodePng(wide), (error: unknown) => error instanceof PngStitchError && /too large to read/.test(error.message));
});

// ---- The wall picture's canvas primitives (flow-rows-technical §6.1) ----

test('createCanvas refuses an oversized picture before allocating', () => {
  // An astronomical size would throw RangeError (or exhaust memory) if a buffer were allocated first;
  // a PngStitchError proves the bounds ran before any allocation.
  assert.throws(() => createCanvas(1_000_000_000, 1_000_000_000, 0xf0), PngStitchError);
  assert.throws(() => createCanvas(WALL_PICTURE_SIDE_MAX + 1, 10, 0xf0), PngStitchError);
  assert.throws(() => createCanvas(10, WALL_PICTURE_SIDE_MAX + 1, 0xf0), PngStitchError);
  assert.ok(WALL_PICTURE_SIDE_MAX * WALL_PICTURE_SIDE_MAX > WALL_PICTURE_PIXELS_MAX);
  assert.throws(() => createCanvas(WALL_PICTURE_SIDE_MAX, WALL_PICTURE_SIDE_MAX, 0xf0), PngStitchError);
  assert.throws(() => createCanvas(0, 10, 0xf0), PngStitchError);
  assert.throws(() => createCanvas(1.5, 10, 0xf0), PngStitchError);
});

test('createCanvas fills every pixel with the ground', () => {
  const canvas = createCanvas(4, 3, 0x40);
  assert.equal(canvas.width, 4);
  assert.equal(canvas.height, 3);
  assert.equal(canvas.rows.length, 3);
  assert.deepEqual([...(canvas.rows[0] ?? [])], Array(12).fill(0x40));
});

test('drawScaled area-averages: a 2x2 checker scaled to 1x1 is grey', () => {
  const checker: DecodedPng = { width: 2, height: 2, channels: 3, rows: [Buffer.from([0, 0, 0, 255, 255, 255]), Buffer.from([255, 255, 255, 0, 0, 0])] };
  const canvas = createCanvas(1, 1, 0xf0);
  drawScaled(canvas, checker, { x: 0, y: 0, width: 1, height: 1 });
  assert.deepEqual([...(canvas.rows[0] ?? [])], [128, 128, 128]);
});

test('drawScaled composites alpha over white before averaging', () => {
  const transparent: DecodedPng = { width: 1, height: 1, channels: 4, rows: [Buffer.from([0, 0, 0, 0])] };
  const clear = createCanvas(1, 1, 0x00);
  drawScaled(clear, transparent, { x: 0, y: 0, width: 1, height: 1 });
  assert.deepEqual([...(clear.rows[0] ?? [])], [255, 255, 255]);
  const half: DecodedPng = { width: 1, height: 1, channels: 4, rows: [Buffer.from([0, 0, 0, 128])] };
  const mixed = createCanvas(1, 1, 0x00);
  drawScaled(mixed, half, { x: 0, y: 0, width: 1, height: 1 });
  assert.deepEqual([...(mixed.rows[0] ?? [])], [127, 127, 127]);
});

test('fillBox and strokeBox paint within the canvas and clip an off-canvas box', () => {
  const canvas = createCanvas(6, 6, 0x00);
  fillBox(canvas, { x: 1, y: 1, width: 3, height: 3 }, 0xff);
  assert.equal(canvas.rows[2]?.[2 * 3], 0xff);
  assert.equal(canvas.rows[0]?.[0], 0x00);
  strokeBox(canvas, { x: 0, y: 0, width: 6, height: 6 }, 0x80);
  assert.equal(canvas.rows[0]?.[0], 0x80);
  assert.equal(canvas.rows[5]?.[5 * 3], 0x80);
  fillBox(canvas, { x: -5, y: -5, width: 100, height: 100 }, 0x10);
  strokeBox(canvas, { x: 100, y: 100, width: 5, height: 5 }, 0x20);
});

test('drawText draws glyphs and cuts to width; hasInk detects drawable text', () => {
  assert.equal(hasInk('A'), true);
  assert.equal(hasInk('1 · 中'), true);
  assert.equal(hasInk('中文'), false);
  assert.equal(hasInk(''), false);
  const canvas = createCanvas(200, 22, 0xf0);
  assert.equal(drawText(canvas, 0, 0, 200, 'AB', 2).cut, false);
  assert.ok(canvas.rows.some((row) => [...row].some((byte, index) => index % 3 === 0 && byte === 0x30)), 'ink was drawn');
  const narrow = createCanvas(6, 22, 0xf0);
  assert.equal(drawText(narrow, 0, 0, 6, 'ABCDEF', 2).cut, true);
});

test('drawChevron paints a muted mark', () => {
  const canvas = createCanvas(40, 40, 0xf0);
  drawChevron(canvas, 20, 20, 12);
  assert.ok(canvas.rows.some((row) => [...row].some((byte, index) => index % 3 === 0 && byte === 0x80)));
});

test('encodeCanvasAsync round-trips through decodePng', async () => {
  const canvas = createCanvas(7, 5, 0x20);
  fillBox(canvas, { x: 1, y: 1, width: 3, height: 2 }, 0xab);
  const decoded = decodePng(await encodeCanvasAsync(canvas));
  assert.equal(decoded.width, 7);
  assert.equal(decoded.height, 5);
  assert.equal(decoded.channels, 3);
  assert.deepEqual(decoded.rows, canvas.rows);
});
