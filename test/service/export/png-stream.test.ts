// WP-A2a: the streaming PNG encoder (src/service/export/png-stream.ts, AD-2, AD-3).

import assert from 'node:assert/strict';
import { open, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { inflateSync } from 'node:zlib';

import { EXPORT_PICTURE_PIXELS_MAX, EXPORT_PICTURE_SIDE_MAX } from '../../../src/shared/limits.ts';
import { decodePng } from '../../../src/service/check/png-stitch.ts';
import { createPngWriter, filterRow, filterRowAlpha, PictureTooLarge, pictureFits, PngStreamError, readEncodedRows } from '../../../src/service/export/png-stream.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const rgbaRow = (width: number, seed: number): Buffer => {
  const row = Buffer.alloc(width * 4);
  for (let x = 0; x < width; x += 1) {
    row[x * 4] = (x * 7 + seed) & 0xff;
    row[x * 4 + 1] = (x * 3 + seed * 5) & 0xff;
    row[x * 4 + 2] = (seed * 11) & 0xff;
    row[x * 4 + 3] = 255;
  }
  return row;
};

test('pictureFits holds the side and pixel caps', () => {
  assert.equal(pictureFits(1, 1), true);
  assert.equal(pictureFits(EXPORT_PICTURE_SIDE_MAX, 1), true);
  assert.equal(pictureFits(EXPORT_PICTURE_SIDE_MAX + 1, 1), false);
  assert.equal(pictureFits(1, EXPORT_PICTURE_SIDE_MAX + 1), false);
  assert.equal(pictureFits(EXPORT_PICTURE_SIDE_MAX, Math.floor(EXPORT_PICTURE_PIXELS_MAX / EXPORT_PICTURE_SIDE_MAX) + 1), false);
  assert.equal(pictureFits(0, 10), false);
  assert.equal(pictureFits(1.5, 10), false);
});

test('filterRow drops alpha onto white and applies Sub', () => {
  // One half-transparent black pixel then an opaque one: alpha 128 over white is 127.
  const row = Buffer.from([0, 0, 0, 128, 10, 20, 30, 255]);
  const out = filterRow(row, 4, 2);
  assert.equal(out[0], 1, 'filter byte Sub');
  assert.deepEqual([...out.subarray(1, 4)], [127, 127, 127]);
  assert.deepEqual([...out.subarray(4, 7)], [(10 - 127) & 0xff, (20 - 127) & 0xff, (30 - 127) & 0xff]);
});

test('a streamed picture decodes to the rows written, in RGB', async (t) => {
  const tmp = await useTmpRoot(t);
  const file = path.join(tmp.root, 'a.png');
  const width = 37;
  const height = 300;
  const handle = await open(file, 'wx');
  const writer = await createPngWriter(handle, width, height);
  const rows = Array.from({ length: height }, (_, y) => rgbaRow(width, y));
  for (let y = 0; y < height; y += 50) await writer.writeRows(rows.slice(y, y + 50), 4);
  const { bytes } = await writer.finish();
  await handle.close();
  assert.equal((await stat(file)).size, bytes);
  const decoded = decodePng(await readFile(file));
  assert.equal(decoded.width, width);
  assert.equal(decoded.height, height);
  assert.equal(decoded.channels, 3);
  for (const y of [0, 149, 299]) {
    const source = rows[y];
    const got = decoded.rows[y];
    assert.ok(source && got);
    for (let x = 0; x < width; x += 1) assert.deepEqual([...got.subarray(x * 3, x * 3 + 3)], [...source.subarray(x * 4, x * 4 + 3)], `row ${y} px ${x}`);
  }
  // The PDF reads the same file's compressed rows as they are.
  const encoded = await readEncodedRows(file);
  assert.equal(encoded.width, width);
  assert.equal(encoded.height, height);
  const parts: Uint8Array[] = [];
  for await (const part of encoded.data()) parts.push(part);
  const raw = inflateSync(Buffer.concat(parts));
  assert.equal(raw.length, height * (1 + width * 3));
});

test('the encoder refuses a picture over the caps, too many rows and too few', async (t) => {
  const tmp = await useTmpRoot(t);
  const handle = await open(path.join(tmp.root, 'b.png'), 'wx');
  t.after(() => handle.close());
  await assert.rejects(createPngWriter(handle, EXPORT_PICTURE_SIDE_MAX + 1, 1), PictureTooLarge);
  const writer = await createPngWriter(handle, 4, 2);
  await assert.rejects(writer.writeRows([rgbaRow(4, 0), rgbaRow(4, 1), rgbaRow(4, 2)], 4), PngStreamError);
  await writer.writeRows([rgbaRow(4, 0)], 4);
  await assert.rejects(writer.finish(), PngStreamError);
  writer.abort();
});

test('a file past maxBytes stops with PictureTooLarge bytes', async (t) => {
  const tmp = await useTmpRoot(t);
  const handle = await open(path.join(tmp.root, 'c.png'), 'wx');
  t.after(() => handle.close());
  const width = 512;
  const writer = await createPngWriter(handle, width, 512, { maxBytes: 4096 });
  // Noise does not compress, so a few rows pass 4 KiB.
  const noisy = (y: number): Buffer => Buffer.from(Array.from({ length: width * 4 }, (_, i) => (i % 4 === 3 ? 255 : (Math.imul(i + 1, 2654435761 + y) >>> 13) & 0xff)));
  await assert.rejects(
    (async () => {
      for (let y = 0; y < 512; y += 16) await writer.writeRows(Array.from({ length: 16 }, (_, k) => noisy(y + k)), 4);
      await writer.finish();
    })(),
    (error: unknown) => error instanceof PictureTooLarge && error.reason === 'bytes',
  );
  writer.abort();
});

test('filterRowAlpha keeps transparency, and an RGB row is opaque', () => {
  assert.deepEqual([...filterRowAlpha(Buffer.from([10, 20, 30, 0, 12, 25, 30, 128]), 4, 2)], [1, 10, 20, 30, 0, 2, 5, 0, 128]);
  assert.deepEqual([...filterRowAlpha(Buffer.from([10, 20, 30, 9, 20, 30]), 3, 2)], [1, 10, 20, 30, 255, 255, 0, 0, 0]);
  assert.throws(() => filterRowAlpha(Buffer.from([1, 2, 3]), 4, 1), PngStreamError);
});
