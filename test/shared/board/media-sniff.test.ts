// The whiteboard's content check (WB AD-12 "Content checks", §12 item 5): every type is told by its bytes, never by
// its name, read from headers only and bounded, with the picture and video caps applied.
// Mutations that must turn it red: drop the `stts` sum (a video whose header claims less passes), drop the animated
// pixel rule, let the name pick the type, drop the box-walk budget (the walk over 3,000 boxes must still answer).

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BOARD_MEDIA_MIME, bytesSource, isSvgPicture, mediaSentences, sniffMedia, type MediaSniff } from '../../../src/shared/board/media-sniff.ts';
import { BOARD_ANIMATED_PIXELS_MAX, BOARD_PICTURE_PIXELS_MAX } from '../../../src/shared/limits.ts';
import { GIF_FRAMES_MAX } from '../../../src/shared/media-sniff.ts';
import { bytes } from '../../helpers/media-bytes.ts';
import { avif, gif, heic, jpeg, mp4, png, sizedSource, svg, webm, webpVp8l, webpVp8x } from './media-fixtures.ts';

const sniff = (bytes: Uint8Array, name = 'file.bin'): Promise<MediaSniff> => sniffMedia(bytesSource(bytes), name);
const facts = async (bytes: Uint8Array, name?: string) => {
  const answer = await sniff(bytes, name);
  assert.ok(answer.ok, answer.ok ? '' : answer.reason);
  return answer.facts;
};
const refused = async (bytes: Uint8Array, name: string): Promise<string> => {
  const answer = await sniff(bytes, name);
  assert.equal(answer.ok, false, `${name} should be refused`);
  return answer.ok ? '' : answer.reason;
};

test('pictures: each type by its bytes, with its pixel size', async () => {
  assert.deepEqual(await facts(png(640, 480)), { kind: 'picture', type: 'png', width: 640, height: 480, seconds: null, codec: null, animated: false });
  assert.equal((await facts(jpeg(1920, 1080))).type, 'jpeg');
  assert.deepEqual([(await facts(jpeg(1920, 1080))).width, (await facts(jpeg(1920, 1080))).height], [1920, 1080]);
  const vp8x = await facts(webpVp8x(800, 600));
  assert.deepEqual([vp8x.type, vp8x.width, vp8x.height, vp8x.animated], ['webp', 800, 600, false]);
  const vp8l = await facts(webpVp8l(321, 123));
  assert.deepEqual([vp8l.type, vp8l.width, vp8l.height], ['webp', 321, 123]);
  const one = await facts(gif(100, 50));
  assert.deepEqual([one.type, one.width, one.height, one.animated], ['gif', 100, 50, false]);
  assert.equal((await facts(gif(100, 50, 3))).animated, true);
  const av = await facts(avif(4000, 3000));
  assert.deepEqual([av.type, av.width, av.height], ['avif', 4000, 3000]);
  assert.equal((await facts(svg())).type, 'svg');
});

test('the name never decides: a PNG called .jpg is a PNG, HTML called .png is refused', async () => {
  assert.equal((await facts(png(10, 10), 'photo.jpg')).type, 'png');
  assert.equal((await facts(mp4(), 'clip.png')).type, 'mp4');
  const html = new TextEncoder().encode('<!doctype html><html><script>alert(1)</script></html>');
  assert.equal(await refused(html, 'photo.png'), mediaSentences.notMedia('photo.png'));
  assert.equal(await refused(new TextEncoder().encode('just words'), 'notes.svg'), mediaSentences.notMedia('notes.svg'));
});

test('polyglots: a PNG with HTML after it is only ever a PNG; a GIF that is also a script is refused', async () => {
  const polyglot = await facts(png(20, 20, { tail: '<html><script>alert(document.domain)</script></html>' }), 'x.html');
  assert.equal(polyglot.type, 'png');
  assert.equal(BOARD_MEDIA_MIME[polyglot.type], 'image/png');
  // GIF89a/*...*/=alert(1)// : the "width" and "height" are the script's characters, and there is no frame.
  const gifJs = new TextEncoder().encode('GIF89a/*\x00\x00\x00*/=alert(1)//;');
  await refused(gifJs, 'x.gif');
});

test('SVG: shown only as a picture, scripts and external references included; text that is not SVG is refused', async () => {
  const hostile = svg('<script>fetch("https://evil.example/x")</script><image href="https://evil.example/a.png"/>');
  const answer = await facts(hostile, 'logo.svg');
  assert.deepEqual([answer.kind, answer.type], ['picture', 'svg']);
  assert.equal(BOARD_MEDIA_MIME.svg, 'image/svg+xml');
  assert.equal(isSvgPicture(new TextEncoder().encode('<html><svg></svg></html>')), false);
  assert.equal(isSvgPicture(new Uint8Array([0x3c, 0x73, 0x76, 0x67, 0x20, 0x00, 0x3e])), false, 'NUL is never text');
  const big = new Uint8Array(5 * 1024 * 1024 + 1).fill(0x20);
  big.set(new TextEncoder().encode('<svg>'), 0);
  assert.equal(await refused(big, 'big.svg'), mediaSentences.svgBytes('big.svg'));
});

test('HEIC is refused with its sentence', async () => {
  assert.equal(await refused(heic(), 'photo.heic'), mediaSentences.heic('photo.heic'));
});

test('pixel caps: 50 megapixels a picture, 8 a frame of a moving one', async () => {
  assert.equal((await facts(png(7000, 7000))).width, 7000);
  assert.equal(await refused(png(10_000, 6_000), 'huge.png'), mediaSentences.pixels('huge.png', 10_000, 6_000));
  assert.equal(await refused(jpeg(65_000, 65_000), 'huge.jpg'), mediaSentences.pixels('huge.jpg', 65_000, 65_000));
  assert.equal((await facts(png(3000, 3000))).animated, false);
  assert.equal(await refused(png(3000, 3000, { animated: true }), 'a.png'), mediaSentences.animatedPixels('a.png', 3000, 3000));
  assert.equal(await refused(gif(3000, 3000, 2), 'a.gif'), mediaSentences.animatedPixels('a.gif', 3000, 3000));
  assert.equal(await refused(webpVp8x(3000, 3000, { animated: true }), 'a.webp'), mediaSentences.animatedPixels('a.webp', 3000, 3000));
  assert.equal(await refused(avif(3000, 3000, { sequence: true }), 'a.avif'), mediaSentences.animatedPixels('a.avif', 3000, 3000));
  assert.equal(await refused(png(0, 10), 'zero.png'), mediaSentences.damaged('zero.png'));
});

test('byte caps are refused before the content is read', async () => {
  let read = 0;
  const counting = (size: number, head: Uint8Array) => ({ size, read: async (offset: number, length: number) => ((read += length), head.subarray(offset, offset + length)) });
  assert.equal((await sniffMedia(counting(21 * 1024 * 1024, png(10, 10)), 'p.png')).ok, false);
  assert.ok(read <= 64, `read ${read} bytes of a picture over the cap`);
  assert.equal(await sniffMedia(sizedSource(101 * 1024 * 1024, mp4()), 'v.mp4').then((a) => (a.ok ? '' : a.reason)), mediaSentences.videoBytes('v.mp4'));
  assert.equal(await sniffMedia(sizedSource(101 * 1024 * 1024, webm()), 'v.webm').then((a) => (a.ok ? '' : a.reason)), mediaSentences.videoBytes('v.webm'));
});

test('MP4: length and codec from the boxes, moov found past mdat, H.264 and AV1 only', async () => {
  const clip = await facts(mp4({ seconds: 30, mdatBefore: 200_000 }), 'clip.mp4');
  assert.deepEqual([clip.kind, clip.type, clip.seconds, clip.codec, clip.width, clip.height], ['video', 'mp4', 30, 'avc1', 640, 360]);
  assert.equal((await facts(mp4({ codec: 'av01' }))).codec, 'av01');
  assert.equal(await refused(mp4({ codec: 'hvc1' }), 'iphone.mov'), mediaSentences.codec('iphone.mov', 'HEVC'));
  assert.equal(await refused(mp4({ seconds: 601 }), 'long.mp4'), mediaSentences.tooLong('long.mp4', 601));
  assert.equal((await facts(mp4({ seconds: 600 }))).seconds, 600);
});

test('MP4: a header that claims 10 minutes while its samples run longer is measured by its samples', async () => {
  assert.equal(await refused(mp4({ seconds: 500, sampleSeconds: 700 }), 'liar.mp4'), mediaSentences.tooLong('liar.mp4', 700));
});

test('MP4: a fragmented file without its length is accepted with it unknown; with it, the length is checked', async () => {
  assert.equal((await facts(mp4({ fragmented: { mehdSeconds: null } }), 'frag.mp4')).seconds, null);
  assert.equal(await refused(mp4({ seconds: 10, fragmented: { mehdSeconds: 900 } }), 'frag.mp4'), mediaSentences.tooLong('frag.mp4', 900));
  assert.equal((await facts(mp4({ seconds: 10, fragmented: { mehdSeconds: 20 } }))).seconds, 20);
});

test('WebM: DocType webm, VP8, VP9 or AV1, a length from Info and the clusters', async () => {
  const clip = await facts(webm({ seconds: 42 }), 'clip.webm');
  assert.deepEqual([clip.type, clip.seconds, clip.codec, clip.width, clip.height], ['webm', 42, 'V_VP9', 640, 360]);
  assert.equal((await facts(webm({ codec: 'V_AV1' }))).codec, 'V_AV1');
  assert.equal((await facts(webm({ seconds: null }), 'rec.webm')).seconds, null, 'no Duration: accepted, the length unknown');
  assert.equal(await refused(webm({ seconds: 100, clusterSeconds: 700 }), 'liar.webm'), mediaSentences.tooLong('liar.webm', 700));
  assert.equal(await refused(webm({ codec: 'V_MPEG4/ISO/AVC' }), 'x.webm'), mediaSentences.codec('x.webm', 'V_MPEG4/ISO/AVC'));
  assert.equal(await refused(webm({ docType: 'matroska' }), 'x.mkv'), mediaSentences.notMedia('x.mkv'));
});

test('damaged files and lying sizes are refused, never read past their end', async () => {
  const whole = png(100, 100);
  assert.equal(await refused(whole.subarray(0, 20), 'cut.png'), mediaSentences.damaged('cut.png'));
  // A box that says it is larger than the file.
  const lie = mp4().slice();
  const moovAt = Buffer.from(lie).indexOf('moov');
  new DataView(lie.buffer).setUint32(moovAt - 4, 0x7fffffff);
  assert.equal(await refused(lie, 'lie.mp4'), mediaSentences.damaged('lie.mp4'));
  assert.equal((await sniff(new Uint8Array(0), 'empty.png')).ok, false);
});

test('the box walk is bounded: 3,000 empty boxes answer, they do not hang', async () => {
  const head = [0, 0, 0, 16, ...'ftypisom'.split('').map((c) => c.charCodeAt(0)), 0, 0, 0, 0];
  const filler = Array.from({ length: 3000 }, () => [0, 0, 0, 8, 0x66, 0x72, 0x65, 0x65]).flat();
  const answer = await sniff(new Uint8Array([...head, ...filler]), 'many.mp4');
  assert.equal(answer.ok, false);
});

// A GIF built block by block: `screen` its logical screen, then each block in order (as test/shared/media-sniff.test.ts).
const le = (n: number): number[] => [n & 255, (n >>> 8) & 255];
const frame = (left: number, top: number, width: number, height: number, local = 0): number[] => [
  0x2c,
  ...le(left),
  ...le(top),
  ...le(width),
  ...le(height),
  local,
  ...(local & 0x80 ? new Array<number>(3 * 2 ** ((local & 7) + 1)).fill(0) : []),
  2,
  1,
  0,
  0,
];
const ext = (label: number, ...data: number[]): number[] => [0x21, label, data.length, ...data, 0];
const gifOf = (width: number, height: number, ...blocks: number[][]): Uint8Array => bytes('GIF89a', le(width), le(height), [0, 0, 0], ...blocks, [0x3b]);

/** A small seeded generator (mulberry32), so a failing fuzz case can be found again. */
const seeded = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
};

test('GIF: a frame larger than the screen bounds the size, wherever it is', async () => {
  assert.equal(await refused(gifOf(1, 1, frame(0, 0, 0xffff, 0xffff)), 'x.gif'), mediaSentences.pixels('x.gif', 65_535, 65_535));
  // Pushed past the cap by its offset.
  assert.equal(await refused(gifOf(1, 1, frame(60_000, 0, 500, 1_000)), 'x.gif'), mediaSentences.pixels('x.gif', 60_500, 1_000));
  // A later frame, after an extension and a frame with a local colour table: a moving picture, so the 8 MP cap.
  const later = gifOf(1, 1, ext(0xf9, 4, 0, 0, 0), frame(0, 0, 1, 1, 0x81), frame(0, 0, 9_000, 9_000));
  assert.equal(await refused(later, 'x.gif'), mediaSentences.animatedPixels('x.gif', 9_000, 9_000));
  const fine = await facts(gifOf(1, 1, frame(0, 0, 1, 1), frame(10, 20, 300, 200)), 'x.gif');
  assert.deepEqual([fine.width, fine.height, fine.animated], [310, 220, true]);
  assert.equal((await facts(gifOf(640, 480, frame(0, 0, 10, 10)), 'y.gif')).width, 640);
});

test('GIF: a file the walk cannot follow is refused', async () => {
  const good = gifOf(4, 4, frame(0, 0, 4, 4));
  await facts(good, 'x.gif');
  const damaged = mediaSentences.damaged('x.gif');
  assert.equal(await refused(good.subarray(0, good.length - 1), 'x.gif'), damaged, 'no trailer');
  assert.equal(await refused(good.subarray(0, 20), 'x.gif'), damaged, 'cut inside the descriptor');
  assert.equal(await refused(gifOf(4, 4), 'x.gif'), damaged, 'no frame');
  assert.equal(await refused(gifOf(4, 4, [0x99]), 'x.gif'), damaged, 'an unknown block');
  assert.equal(await refused(gifOf(4, 4, [0x21, 0xff, 200, 1, 2]), 'x.gif'), damaged, 'a sub-block past the end');
  assert.equal(await refused(bytes('GIF89a', le(4), le(4), [0x87, 0, 0]), 'x.gif'), damaged, 'a colour table past the end');
});

test('GIF: at most 2,000 frames', async () => {
  const many = (count: number): Uint8Array => gifOf(2, 2, ...new Array<number[]>(count).fill(frame(0, 0, 2, 2)));
  await facts(many(GIF_FRAMES_MAX), 'm.gif');
  assert.equal(await refused(many(GIF_FRAMES_MAX + 1), 'm.gif'), 'm.gif has too many frames. A moving picture can have up to 2,000.');
});

test('GIF: the step cap refuses a walk of millions of empty blocks, in bounded time', async () => {
  // One frame, then 10 MB of empty comment extensions (3 bytes, 2 steps each): over 6 million steps, past the cap.
  const body = new Uint8Array(10 * 1024 * 1024);
  const head = gifOf(1, 1, frame(0, 0, 1, 1));
  body.set(head.subarray(0, head.length - 1));
  let at = head.length - 1;
  for (; at + 4 <= body.length; at += 3) body.set([0x21, 0xfe, 0], at);
  body[at] = 0x3b;
  const started = performance.now();
  assert.equal(await refused(body, 'long.gif'), mediaSentences.damaged('long.gif'));
  assert.ok(performance.now() - started < 2_000, 'bounded');
});

test('GIF: 1,000 seeded random and mutated files: never a throw, never a size past the bound, nothing large allocated', async () => {
  const random = seeded(0x6a6);
  const valid = gifOf(30, 20, ext(0xf9, 4, 0, 0, 0), frame(0, 0, 30, 20, 0x81), ext(0xfe, 65, 66), frame(5, 5, 10, 10));
  const samples: Uint8Array[] = [];
  for (let n = 0; n < 1_000; n += 1) {
    let sample: Uint8Array;
    if (n % 2 === 0) {
      // Random bytes after a GIF signature, 6 to 300 bytes long.
      sample = new Uint8Array(6 + Math.floor(random() * 295));
      sample.set(bytes('GIF89a'));
      for (let at = 6; at < sample.length; at += 1) sample[at] = Math.floor(random() * 256);
    } else {
      // The valid GIF with 1 to 8 bytes changed, and sometimes cut short or extended.
      sample = Uint8Array.from(valid);
      for (let k = 1 + Math.floor(random() * 8); k > 0; k -= 1) sample[6 + Math.floor(random() * (sample.length - 6))] = random() < 0.3 ? 0xff : Math.floor(random() * 256);
      if (random() < 0.25) sample = sample.subarray(0, 6 + Math.floor(random() * (sample.length - 6)));
      else if (random() < 0.25) sample = Uint8Array.from([...sample, ...new Array<number>(Math.floor(random() * 40)).fill(0x2c)]);
    }
    samples.push(sample);
  }
  const before = process.memoryUsage().arrayBuffers;
  const started = performance.now();
  let accepted = 0;
  for (const sample of samples) {
    const answer = await sniff(sample, 'fuzz.gif');
    if (!answer.ok) continue;
    accepted += 1;
    const { width, height, animated } = answer.facts;
    assert.ok(width !== null && height !== null && width >= 1 && height >= 1 && width * height <= (animated ? BOARD_ANIMATED_PIXELS_MAX : BOARD_PICTURE_PIXELS_MAX));
  }
  assert.ok(process.memoryUsage().arrayBuffers - before < 1024 * 1024, 'no buffer allocated per sample');
  assert.ok(performance.now() - started < 2_000, 'bounded');
  assert.ok(accepted > 0 && accepted < samples.length, `some accepted, some refused (${accepted})`);
});
