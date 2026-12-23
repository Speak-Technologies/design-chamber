// Visual harness only: read and write the PNGs headless Chrome captures, with node:zlib and nothing else, so a scenario
// can compare two drawings pixel by pixel (data-check-parity). 8-bit RGB or RGBA, not interlaced: what
// `Page.captureScreenshot` writes. Not for arbitrary PNGs.

import { crc32, deflateSync, inflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** A PNG as `{ width, height, data }`, `data` RGBA bytes row by row. */
export const decodePng = (buffer) => {
  if (!buffer.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG');
  let offset = 8;
  let width = 0;
  let height = 0;
  let colourType = 0;
  const idat = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    const body = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const depth = body[8];
      colourType = body[9];
      if (depth !== 8 || (colourType !== 2 && colourType !== 6) || body[12] !== 0) throw new Error(`unsupported PNG (depth ${depth}, colour ${colourType}, interlace ${body[12]})`);
    } else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    offset += 12 + length;
  }
  const bpp = colourType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const out = new Uint8Array(width * height * 4);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = new Uint8Array(stride);
    for (let x = 0; x < stride; x += 1) {
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = row[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[x] = v & 255;
    }
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      out[o] = cur[x * bpp];
      out[o + 1] = cur[x * bpp + 1];
      out[o + 2] = cur[x * bpp + 2];
      out[o + 3] = bpp === 4 ? cur[x * bpp + 3] : 255;
    }
    prev = cur;
  }
  return { width, height, data: out };
};

const chunk = (type, body) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])) >>> 0, 0);
  return Buffer.concat([head, body, crc]);
};

/** `{ width, height, data }` (RGBA) as a PNG buffer. */
export const encodePng = ({ width, height, data }) => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y += 1) Buffer.from(data.buffer, data.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};

/** A blank RGBA image. */
export const blank = (width, height) => ({ width, height, data: new Uint8Array(width * height * 4) });

/** Copy `src` into `dst` at (`dx`, `dy`), clipped to `dst`. */
export const blit = (dst, src, dx, dy) => {
  for (let y = 0; y < src.height; y += 1) {
    const ty = dy + y;
    if (ty < 0 || ty >= dst.height) continue;
    for (let x = 0; x < src.width; x += 1) {
      const tx = dx + x;
      if (tx < 0 || tx >= dst.width) continue;
      const s = (y * src.width + x) * 4;
      const d = (ty * dst.width + tx) * 4;
      dst.data[d] = src.data[s];
      dst.data[d + 1] = src.data[s + 1];
      dst.data[d + 2] = src.data[s + 2];
      dst.data[d + 3] = src.data[s + 3];
    }
  }
};

/**
 * Compare two images colour by colour. A pixel differs when, for every pixel within `radius` of it in the other image,
 * at least one of red, green and blue is more than `threshold` apart, both ways: so a bar drawn in another colour of the
 * same brightness differs (QA WP-D1g round 1). A glyph edge anti-aliased half a pixel over is not counted (the radius);
 * the coloured (LCD) fringes Chrome gives text on some layers and not others are thin stems, which the caller tells from
 * a solid patch (`largestPatch`). Returns the count, the share of the area, and a picture: `a` dimmed, each differing
 * pixel magenta.
 */
export const diffPng = (a, b, threshold = 40, radius = 1) => {
  const width = Math.min(a.width, b.width);
  const height = Math.min(a.height, b.height);
  const picture = blank(width, height);
  const near = (p, x, y, q) => {
    const i = (y * p.width + x) * 4;
    const r = p.data[i];
    const g = p.data[i + 1];
    const bl = p.data[i + 2];
    for (let dy = -radius; dy <= radius; dy += 1) {
      const yy = y + dy;
      if (yy < 0 || yy >= height) continue;
      for (let dx = -radius; dx <= radius; dx += 1) {
        const xx = x + dx;
        if (xx < 0 || xx >= width) continue;
        const j = (yy * q.width + xx) * 4;
        if (Math.abs(r - q.data[j]) <= threshold && Math.abs(g - q.data[j + 1]) <= threshold && Math.abs(bl - q.data[j + 2]) <= threshold) return true;
      }
    }
    return false;
  };
  let differ = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * a.width + x) * 4;
      const o = (y * width + x) * 4;
      if (!near(a, x, y, b) || !near(b, x, y, a)) {
        differ += 1;
        picture.data[o] = 255;
        picture.data[o + 1] = 0;
        picture.data[o + 2] = 255;
      } else {
        picture.data[o] = a.data[i] >> 2;
        picture.data[o + 1] = a.data[i + 1] >> 2;
        picture.data[o + 2] = a.data[i + 2] >> 2;
      }
      picture.data[o + 3] = 255;
    }
  }
  return { differ, share: differ / Math.max(1, width * height), largest: largestPatch(picture), sizeMatches: a.width === b.width && a.height === b.height, picture };
};

/**
 * The size, in pixels, of the largest patch of differing (magenta) pixels in a `diffPng` picture, 8-connected. Text
 * placed half a pixel apart differs in thin scattered stems; a missing word, chip or bar is one solid patch.
 */
export const largestPatch = (picture) => {
  const { width, height, data } = picture;
  const seen = new Uint8Array(width * height);
  const marked = (k) => data[k * 4] === 255 && data[k * 4 + 1] === 0 && data[k * 4 + 2] === 255;
  let largest = 0;
  const stack = [];
  for (let start = 0; start < width * height; start += 1) {
    if (seen[start] || !marked(start)) continue;
    seen[start] = 1;
    stack.push(start);
    let size = 0;
    while (stack.length > 0) {
      const k = stack.pop();
      size += 1;
      const x = k % width;
      const y = (k - x) / width;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
          const n = yy * width + xx;
          if (!seen[n] && marked(n)) {
            seen[n] = 1;
            stack.push(n);
          }
        }
      }
    }
    if (size > largest) largest = size;
  }
  return largest;
};
