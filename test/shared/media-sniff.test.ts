// media-sniff (documentation/specs/phase-4-library-and-canvas-technical.md AD-H6, §J.2 T8; §Q row `ops-media`, its
// pure half): the type comes from the bytes, never the name; each kind's byte cap; a picture's pixel bound from its
// header; names cleaned (NFD and NFKC tricks, Windows device names, trailing dots) and never one already taken.
// Mutation named in §Q: accept by extension only (the "named like a picture" rows go red).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { DESIGN_PICTURE_BYTES_MAX, DESIGN_VIDEO_BYTES_MAX } from '../../src/shared/limits.ts';
import {
  canvasMediaTypeOf,
  isMediaAssetRel,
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
    assert.equal(mediaFileName('nul.tar.png', 'png', []), 'nul.tar-file.png');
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
