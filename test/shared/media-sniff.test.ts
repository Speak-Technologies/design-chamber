// media-sniff (documentation/specs/phase-4-library-and-canvas-technical.md AD-H6, §J.2 T8; §Q row `ops-media`, its
// pure half): the type comes from the bytes, never the name; each kind's byte cap; a picture's pixel bound from its
// header; names cleaned (NFD and NFKC tricks, Windows device names, trailing dots) and never one already taken.
// Mutation named in §Q: accept by extension only (the "named like a picture" rows go red).
// QA round 1 (PR 6a): a GIF is bounded by every frame, not its logical screen only (finding 1); a device name with
// more dots gets `-file` before its first dot (finding 3). Mutations watched go red: the frame extent left out of the
// size, the frame cap removed, the step cap removed (the fuzz times out), `-file` put after the whole stem.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { DESIGN_PICTURE_BYTES_MAX, DESIGN_VIDEO_BYTES_MAX } from '../../src/shared/limits.ts';
import {
  canvasMediaTypeOf,
  GIF_FRAMES_MAX,
  isMediaAssetRel,
  mediaFramesMessage,
  mediaFileName,
  mediaPixelsMessage,
  mediaPictureTooLargeMessage,
  mediaTypeMessage,
  mediaVideoTooLargeMessage,
  shownMediaName,
  sniffCanvasMedia,
} from '../../src/shared/media-sniff.ts';

import { bytes, gif, jpeg, mp4, png, svg, u32, webm, webp } from '../helpers/media-bytes.ts';

describe('canvasMediaTypeOf: by content', () => {
  test('each type by its signature', () => {
    assert.equal(canvasMediaTypeOf(png(1, 1)), 'png');
    assert.equal(canvasMediaTypeOf(jpeg(1, 1)), 'jpeg');
    assert.equal(canvasMediaTypeOf(gif(1, 1)), 'gif');
    assert.equal(canvasMediaTypeOf(webp(1, 1)), 'webp');
    assert.equal(canvasMediaTypeOf(mp4()), 'mp4');
    assert.equal(canvasMediaTypeOf(webm()), 'webm');
    assert.equal(canvasMediaTypeOf(svg()), 'svg');
  });

  test('HTML, script, HEIC, a Matroska that is not WebM, a QuickTime, text and nothing are not media', () => {
    for (const sample of [
      new TextEncoder().encode('<html><script>alert(1)</script></html>'),
      new TextEncoder().encode('<!-- x --><html><svg></svg></html>'),
      bytes(u32(24), 'ftyp', 'heic', u32(0), 'mif1', 'heic'),
      bytes(u32(20), 'ftyp', 'qt  ', u32(0), 'qt  '),
      bytes([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x88], 'matroska'),
      new TextEncoder().encode('hello'),
      new Uint8Array(),
      bytes([0x89, 0x50, 0x4e]),
      Uint8Array.from([0x3c, 0x73, 0x76, 0x67, 0x20, 0xff, 0xfe]),
    ]) {
      assert.equal(canvasMediaTypeOf(sample), null);
    }
  });
});

describe('sniffCanvasMedia', () => {
  test('the name never decides: a PNG named .jpg is a PNG, HTML named .png is refused', () => {
    const named = sniffCanvasMedia(png(4, 3), 'photo.jpg');
    assert.ok(named.ok);
    assert.deepEqual(named.facts, { type: 'png', kind: 'picture', extension: 'png', width: 4, height: 3 });
    assert.deepEqual(sniffCanvasMedia(new TextEncoder().encode('<script>x</script>'), 'hero.png'), { ok: false, reason: mediaTypeMessage('hero.png') });
    assert.equal(mediaTypeMessage('hero.heic'), "hero.heic isn't a picture Design Chamber can use (png, jpg, webp, gif, svg, mp4, webm).");
  });

  test('each size reads from its header', () => {
    for (const [sample, width, height] of [[jpeg(640, 480), 640, 480], [gif(10, 20), 10, 20], [webp(1_000, 2_000), 1_000, 2_000]] as const) {
      const sniff = sniffCanvasMedia(sample, 'x');
      assert.ok(sniff.ok);
      assert.equal(sniff.facts.width, width);
      assert.equal(sniff.facts.height, height);
    }
  });

  test('the pixel bound: 64 MP in all and 16,384 a side, before anything is decoded', () => {
    assert.ok(sniffCanvasMedia(png(8_000, 8_000), 'ok.png').ok);
    assert.deepEqual(sniffCanvasMedia(png(8_001, 8_000), 'big.png'), { ok: false, reason: mediaPixelsMessage('big.png') });
    assert.deepEqual(sniffCanvasMedia(png(16_385, 10), 'wide.png'), { ok: false, reason: mediaPixelsMessage('wide.png') });
    assert.deepEqual(sniffCanvasMedia(jpeg(65_535, 65_535), 'bomb.jpg'), { ok: false, reason: mediaPixelsMessage('bomb.jpg') });
    assert.deepEqual(sniffCanvasMedia(gif(20_000, 1), 'g.gif'), { ok: false, reason: mediaPixelsMessage('g.gif') });
    // A size that can't be read is refused, never guessed.
    assert.equal(sniffCanvasMedia(bytes([0xff, 0xd8, 0xff, 0xd9]), 'cut.jpg').ok, false);
    assert.equal(sniffCanvasMedia(png(0, 10), 'zero.png').ok, false);
  });

  test('byte caps by kind: pictures 10 MB (svg too), videos 32 MB', () => {
    const big = (head: Uint8Array, size: number): Uint8Array => {
      const out = new Uint8Array(size);
      out.set(head);
      return out;
    };
    assert.deepEqual(sniffCanvasMedia(big(png(10, 10), DESIGN_PICTURE_BYTES_MAX + 1), 'p.png'), { ok: false, reason: mediaPictureTooLargeMessage('p.png') });
    assert.ok(sniffCanvasMedia(big(png(10, 10), DESIGN_PICTURE_BYTES_MAX), 'p.png').ok);
    assert.deepEqual(sniffCanvasMedia(big(mp4(), DESIGN_VIDEO_BYTES_MAX + 1), 'v.mp4'), { ok: false, reason: mediaVideoTooLargeMessage('v.mp4') });
    assert.ok(sniffCanvasMedia(big(mp4(), DESIGN_PICTURE_BYTES_MAX + 1), 'v.mp4').ok);
    const hugeSvg = new TextEncoder().encode(`<svg>${' '.repeat(DESIGN_PICTURE_BYTES_MAX)}</svg>`);
    assert.equal(sniffCanvasMedia(hugeSvg, 'x.svg').ok, false);
  });

  test('a name in a sentence is its base name, without control or direction characters, clipped', () => {
    assert.equal(shownMediaName('C:\\Users\\me\\hero.heic'), 'hero.heic');
    assert.equal(shownMediaName('evil\u202egnp.exe'), 'evilgnp.exe');
    assert.equal(shownMediaName(''), 'That file');
    assert.equal(shownMediaName('x'.repeat(100)).length, 60);
  });
});

describe('mediaFileName', () => {
  test('the stem cleaned, the extension from the type, never a taken name (ignoring case)', () => {
    assert.equal(mediaFileName('Hero Shot.JPG', 'png', []), 'Hero-Shot.png');
    assert.equal(mediaFileName('hero.png', 'png', ['HERO.png']), 'hero-2.png');
    assert.equal(mediaFileName('hero.png', 'png', ['hero.png', 'hero-2.png']), 'hero-3.png');
    assert.equal(mediaFileName('../../etc/passwd', 'png', []), 'passwd.png');
    assert.equal(mediaFileName('..\\..\\x.png', 'png', []), 'x.png');
    assert.equal(mediaFileName('.hidden.png', 'png', []), 'hidden.png');
    assert.equal(mediaFileName('trailing..png', 'png', []), 'trailing.png');
    assert.equal(mediaFileName('CON.png', 'png', []), 'CON-file.png');
    assert.equal(mediaFileName('nul.tar.png', 'png', []), 'nul-file.tar.png');
    assert.equal(mediaFileName('café.png', 'png', []), 'caf.png');
    assert.equal(mediaFileName('cafe\u0301.png', 'png', []), 'caf.png');
    assert.equal(mediaFileName('ｆｕｌｌ.png', 'png', []), 'full.png');
    assert.equal(mediaFileName('***.png', 'png', []), 'picture.png');
    assert.equal(mediaFileName('clip', 'webm', []), 'clip.webm');
    assert.equal(mediaFileName('photo', 'jpeg', []), 'photo.jpg');
    assert.equal(mediaFileName('x'.repeat(200), 'png', []), `${'x'.repeat(76)}.png`);
    const all = ['a.png', ...Array.from({ length: 98 }, (_, i) => `a-${i + 2}.png`)];
    assert.equal(mediaFileName('a.png', 'png', all), null);
  });

  test('every name it makes is one a media create may take', () => {
    for (const name of ['Hero Shot.JPG', 'CON.png', '...', 'é', 'a/b\\c.png', `${'y'.repeat(300)}.gif`, 'x\u0000y.png', ' lead .png']) {
      const made = mediaFileName(name, 'png', []);
      assert.ok(made !== null && isMediaAssetRel(`assets/${made}`), `${name} -> ${made}`);
    }
  });
});

describe('isMediaAssetRel (T7, T8)', () => {
  test('one cleaned file under assets/ with a media extension', () => {
    for (const rel of ['assets/a.png', 'assets/Hero-2.jpg', 'assets/clip.webm', 'assets/x.svg']) assert.equal(isMediaAssetRel(rel), true, rel);
    for (const rel of ['assets/../x.png', 'assets/a/b.png', 'assets/.a.png', 'assets/a.html', 'assets/a.png.', 'assets/con.png', 'assets/CON.png', 'Assets/a.png', 'screens/a.png', 'assets/a b.png', 'assets/a.PNG', '/assets/a.png', 'assets\\a.png', 'assets/']) {
      assert.equal(isMediaAssetRel(rel), false, rel);
    }
  });
});

// A GIF built block by block: `screen` its logical screen, then each block in order.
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

describe('a GIF is walked block by block (QA round 1, finding 1)', () => {
  test('a frame larger than the screen bounds the size, wherever it is', () => {
    const at = (blocks: number[][]) => sniffCanvasMedia(gifOf(1, 1, ...blocks), 'x.gif');
    assert.deepEqual(at([frame(0, 0, 0xffff, 0xffff)]), { ok: false, reason: mediaPixelsMessage('x.gif') });
    // A frame within 16,384 a side, pushed past it by its offset.
    assert.deepEqual(at([frame(16_000, 0, 500, 1)]), { ok: false, reason: mediaPixelsMessage('x.gif') });
    // A later frame, after an extension and a frame with a local colour table.
    assert.deepEqual(at([ext(0xf9, 4, 0, 0, 0), frame(0, 0, 1, 1, 0x81), frame(0, 0, 9_000, 9_000)]), { ok: false, reason: mediaPixelsMessage('x.gif') });
    // Within the bound, the largest extent is the size.
    const fine = at([frame(0, 0, 1, 1), frame(10, 20, 300, 200)]);
    assert.ok(fine.ok);
    assert.equal(fine.facts.width, 310);
    assert.equal(fine.facts.height, 220);
    const screen = sniffCanvasMedia(gifOf(640, 480, frame(0, 0, 10, 10)), 'y.gif');
    assert.ok(screen.ok);
    assert.equal(screen.facts.width, 640);
  });

  test('a GIF the walk cannot follow is refused with the type sentence', () => {
    const refused = { ok: false, reason: mediaTypeMessage('x.gif') };
    const good = gif(4, 4);
    assert.ok(sniffCanvasMedia(good, 'x.gif').ok);
    assert.deepEqual(sniffCanvasMedia(good.subarray(0, good.length - 1), 'x.gif'), refused, 'no trailer');
    assert.deepEqual(sniffCanvasMedia(good.subarray(0, 20), 'x.gif'), refused, 'cut inside the descriptor');
    assert.deepEqual(sniffCanvasMedia(gifOf(4, 4), 'x.gif'), refused, 'no frame');
    assert.deepEqual(sniffCanvasMedia(gifOf(4, 4, [0x99]), 'x.gif'), refused, 'an unknown block');
    assert.deepEqual(sniffCanvasMedia(gifOf(4, 4, [0x21, 0xff, 200, 1, 2]), 'x.gif'), refused, 'a sub-block past the end');
    assert.deepEqual(sniffCanvasMedia(bytes('GIF89a', le(4), le(4), [0x87, 0, 0]), 'x.gif'), refused, 'a colour table past the end');
  });

  test(`at most ${GIF_FRAMES_MAX.toLocaleString('en-US')} frames`, () => {
    const many = (count: number): Uint8Array => gifOf(2, 2, ...new Array<number[]>(count).fill(frame(0, 0, 2, 2)));
    assert.ok(sniffCanvasMedia(many(GIF_FRAMES_MAX), 'm.gif').ok);
    assert.deepEqual(sniffCanvasMedia(many(GIF_FRAMES_MAX + 1), 'm.gif'), { ok: false, reason: mediaFramesMessage('m.gif') });
    assert.equal(mediaFramesMessage('m.gif'), 'm.gif has too many frames. A moving picture can have up to 2,000.');
  });

  test('the step cap refuses a walk of millions of empty blocks, in bounded time', () => {
    // One frame, then 10 MB of empty comment extensions (3 bytes, 2 steps each): over 6 million steps, past the cap.
    const body = new Uint8Array(DESIGN_PICTURE_BYTES_MAX);
    const head = gifOf(1, 1, frame(0, 0, 1, 1));
    body.set(head.subarray(0, head.length - 1));
    let at = head.length - 1;
    for (; at + 4 <= body.length; at += 3) body.set([0x21, 0xfe, 0], at);
    body[at] = 0x3b;
    const started = performance.now();
    assert.deepEqual(sniffCanvasMedia(body, 'long.gif'), { ok: false, reason: mediaTypeMessage('long.gif') });
    assert.ok(performance.now() - started < 2_000, 'bounded');
  });

  test('1,000 seeded random and mutated GIFs: never a throw, never a size past the bound, nothing large allocated', () => {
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
      const sniff = sniffCanvasMedia(sample, 'fuzz.gif');
      if (!sniff.ok) continue;
      accepted += 1;
      const { width, height } = sniff.facts;
      assert.ok(width !== null && height !== null && width >= 1 && height >= 1 && width <= 16_384 && height <= 16_384 && width * height <= 64 * 1024 * 1024);
    }
    assert.ok(process.memoryUsage().arrayBuffers - before < 1024 * 1024, 'no buffer allocated per sample');
    assert.ok(performance.now() - started < 2_000, 'bounded');
    assert.ok(accepted > 0 && accepted < samples.length, `some accepted, some refused (${accepted})`);
  });
});

describe('mediaFileName: a device name before the first dot (QA round 1, finding 3)', () => {
  test('`-file` goes before the first dot, so the name is one a media create may take', () => {
    assert.equal(mediaFileName('CON.tar.png', 'png', []), 'CON-file.tar.png');
    assert.equal(mediaFileName('com1.x.png', 'png', []), 'com1-file.x.png');
    assert.equal(mediaFileName('nul.a.b.gif', 'gif', []), 'nul-file.a.b.gif');
    assert.equal(mediaFileName('con.png', 'png', []), 'con-file.png');
    assert.equal(mediaFileName('com\u00b9.x.png', 'png', []), 'com1-file.x.png');
    assert.equal(mediaFileName('console.png', 'png', []), 'console.png');
  });

  test('2,000 seeded random names: every one made is one a media create may take', () => {
    const random = seeded(0xc0);
    const parts = ['con', 'CON', 'aux', 'nul', 'com1', 'lpt9', 'prn', '.', '..', '-', '_', ' ', 'a', 'Z9', '\u00e9', '\u00b9', '\uff21', '/', '\\', '$', 'conin$', '\u202e', '\u0000'];
    for (let n = 0; n < 2_000; n += 1) {
      let name = '';
      for (let k = 1 + Math.floor(random() * 8); k > 0; k -= 1) name += parts[Math.floor(random() * parts.length)] ?? '';
      const made = mediaFileName(`${name}.png`, 'png', []);
      assert.ok(made !== null && isMediaAssetRel(`assets/${made}`), `${JSON.stringify(name)} -> ${made}`);
    }
  });
});
