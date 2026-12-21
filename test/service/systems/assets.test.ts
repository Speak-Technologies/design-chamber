// The pure parts of brand files (documentation/specs/phase-2-5-technical.md §5.6): type by extension and
// by content (magic bytes, UTF-8 for text and SVG), kind fit, per-type size caps, the font face and logo
// variant guesses, and the system.json merge that keeps every other key and never writes over a broken file.

import assert from 'node:assert/strict';
import type { FileHandle } from 'node:fs/promises';
import { describe, test } from 'node:test';

import {
  checkAsset,
  checkAssetMeta,
  displayName,
  folderFiles,
  guessFontFace,
  guessLogoVariant,
  imageSize,
  isSvgText,
  notPlainFileReason,
  pictureRoleOf,
  withAssetEntries,
} from '../../../src/service/systems/assets.ts';
import { SYSTEM_DOCUMENT_MAX_BYTES, SYSTEM_FONT_MAX_BYTES, SYSTEM_IMAGE_MAX_BYTES } from '../../../src/shared/limits.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const bytes = (...parts: (string | number[])[]): Buffer =>
  Buffer.concat(parts.map((part) => (typeof part === 'string' ? Buffer.from(part, 'latin1') : Buffer.from(part))));

const PNG = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'rest');
const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0], 'rest');
const WEBP = bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8 ');
const WOFF2 = bytes('wOF2', [0, 1, 0, 0]);
const WOFF = bytes('wOFF', [0, 1, 0, 0]);
const TTF = bytes([0, 1, 0, 0], 'rest');
const TTF_MAC = bytes('true', 'rest');
const OTF = bytes('OTTO', 'rest');
const PDF = bytes('%PDF-1.7\n');
const SVG = bytes('<svg xmlns="http://www.w3.org/2000/svg"/>');

const ok = (name: string, kind: 'font' | 'logo' | 'source' | null, content: Buffer): void => {
  const answer = checkAsset(name, kind, content);
  assert.equal(answer.ok, true, `${name}: ${answer.ok ? '' : answer.reason}`);
};
const refused = (name: string, kind: 'font' | 'logo' | 'source' | null, content: Buffer): string => {
  const answer = checkAsset(name, kind, content);
  assert.equal(answer.ok, false, `${name} should be refused`);
  return answer.ok ? '' : answer.reason;
};

describe('checkAsset: type by extension and content', () => {
  test('every accepted type passes with its magic bytes', () => {
    ok('a.woff2', 'font', WOFF2);
    ok('a.woff', 'font', WOFF);
    ok('a.ttf', 'font', TTF);
    ok('a.ttf', 'font', TTF_MAC);
    ok('a.otf', 'font', OTF);
    ok('a.png', 'logo', PNG);
    ok('a.jpg', 'logo', JPEG);
    ok('a.JPEG', 'logo', JPEG);
    ok('a.webp', 'logo', WEBP);
    ok('a.svg', 'logo', SVG);
    ok('guide.pdf', 'source', PDF);
    ok('notes.md', 'source', Buffer.from('# Brand\n\nCalm and plain. Café ✓\n', 'utf8'));
    ok('notes.txt', 'source', bytes(''));
    ok('photo.png', 'source', PNG);
  });

  test('a mismatch between the extension and the content is refused', () => {
    assert.equal(refused('Inter.woff2', 'font', WOFF), "This font file can't be used.");
    assert.equal(refused('Inter.ttf', 'font', OTF), "This font file can't be used.");
    assert.equal(refused('Inter.otf', 'font', PNG), "This font file can't be used.");
    assert.equal(refused('Inter.woff2', 'font', bytes('')), "This font file can't be used.", 'empty');
    assert.equal(refused('logo.png', 'logo', JPEG), "logo.png isn't a real PNG file.");
    assert.equal(refused('logo.jpg', 'logo', PNG), "logo.jpg isn't a real JPEG file.");
    assert.equal(refused('logo.webp', 'logo', bytes('RIFF', [0, 0, 0, 0], 'WAVE')), "logo.webp isn't a real WebP file.");
    assert.equal(refused('logo.svg', 'logo', bytes('<html><svg/></html>')), "logo.svg isn't a real SVG file.");
    assert.equal(refused('guide.pdf', 'source', bytes('%PDX')), "guide.pdf isn't a real PDF file.");
    assert.equal(refused('notes.md', 'source', bytes('a', [0], 'b')), "notes.md isn't a real Markdown file.", 'NUL');
    assert.equal(refused('notes.txt', 'source', bytes([0xc3, 0x28])), "notes.txt isn't a real text file.", 'invalid UTF-8');
    // A renamed executable or archive never passes as a picture.
    assert.equal(refused('evil.png', 'logo', bytes('MZ\x90\x00')), "evil.png isn't a real PNG file.");
  });

  test('a type design systems do not use is refused by its name', () => {
    assert.equal(refused('brand.key', 'source', PDF), "brand.key isn't a file type design systems use.");
    assert.equal(refused('logo.gif', 'logo', bytes('GIF89a')), "logo.gif isn't a file type design systems use.");
    assert.equal(refused('.env', null, bytes('A=1')), ".env isn't a file type design systems use.");
    assert.equal(refused('README', null, bytes('x')), "README isn't a file type design systems use.");
    assert.equal(refused('page.html', 'source', bytes('<p>')), "page.html isn't a file type design systems use.");
  });

  test('the kind must fit: fonts are fonts, logos are pictures, a source may be any accepted type', () => {
    assert.equal(refused('logo.png', 'font', PNG), "logo.png isn't a font file.");
    assert.equal(refused('Inter.ttf', 'logo', TTF), "Inter.ttf isn't a logo picture. Use SVG, PNG, JPEG or WebP.");
    assert.equal(refused('guide.pdf', 'logo', PDF), "guide.pdf isn't a logo picture. Use SVG, PNG, JPEG or WebP.");
    ok('Inter.ttf', 'source', TTF);
    const inferred = checkAsset('Inter.ttf', null, TTF);
    assert.deepEqual(inferred, { ok: true, group: 'font', kind: 'font' });
    assert.deepEqual(checkAsset('logo.svg', null, SVG), { ok: true, group: 'image', kind: 'logo' });
    assert.deepEqual(checkAsset('guide.pdf', null, PDF), { ok: true, group: 'document', kind: 'source' });
  });

  test('size caps per type: fonts 5 MB, pictures 10 MB, documents 20 MB', () => {
    assert.equal(checkAssetMeta('a.woff2', 'font', SYSTEM_FONT_MAX_BYTES).ok, true);
    assert.deepEqual(checkAssetMeta('a.woff2', 'font', SYSTEM_FONT_MAX_BYTES + 1), { ok: false, reason: 'a.woff2 is too large. Fonts can be up to 5 MB.' });
    assert.equal(checkAssetMeta('a.png', 'logo', SYSTEM_IMAGE_MAX_BYTES).ok, true);
    assert.deepEqual(checkAssetMeta('a.png', 'logo', SYSTEM_IMAGE_MAX_BYTES + 1), { ok: false, reason: 'a.png is too large. Pictures can be up to 10 MB.' });
    assert.equal(checkAssetMeta('a.pdf', 'source', SYSTEM_DOCUMENT_MAX_BYTES).ok, true);
    assert.deepEqual(checkAssetMeta('a.pdf', 'source', SYSTEM_DOCUMENT_MAX_BYTES + 1), { ok: false, reason: 'a.pdf is too large. Documents can be up to 20 MB.' });
    // The cap follows the type, not the kind: a picture kept as a source is still a picture.
    assert.equal(checkAssetMeta('a.png', 'source', SYSTEM_IMAGE_MAX_BYTES + 1).ok, false);
    // With bytes: a real WOFF2 one byte over the cap.
    const big = Buffer.alloc(SYSTEM_FONT_MAX_BYTES + 1);
    big.write('wOF2', 0, 'latin1');
    assert.equal(refused('big.woff2', 'font', big), 'big.woff2 is too large. Fonts can be up to 5 MB.');
  });

  test('isSvgText allows a BOM, an XML declaration, comments and a doctype before <svg', () => {
    assert.equal(isSvgText(bytes([0xef, 0xbb, 0xbf], '<?xml version="1.0"?>\n<!-- made by hand -->\n<!DOCTYPE svg PUBLIC "x" "y">\n<svg viewBox="0 0 1 1"></svg>')), true);
    assert.equal(isSvgText(bytes('<svg>')), true);
    assert.equal(isSvgText(bytes('<svgx>')), false);
    assert.equal(isSvgText(bytes('<!-- open comment <svg>')), false);
    assert.equal(isSvgText(bytes('<SVG>')), false);
    assert.equal(isSvgText(bytes('<svg', [0], '>')), false);
  });

  test('a hostile name is shown as its base name without control characters', () => {
    assert.equal(displayName('../../etc/pass\nwd.png'), 'pass' + 'wd.png');
    assert.equal(displayName('C:\\x\\a.png'), 'a.png');
    assert.equal(displayName('\u0001'), 'This file');
    assert.equal(displayName(`${'a'.repeat(100)}.png`).length, 80);
  });
});

describe('font faces and logo variants', () => {
  test('guessFontFace reads family, weight and style from the name', () => {
    assert.deepEqual(guessFontFace('assets/fonts/Inter-SemiBoldItalic.woff2'), { family: 'Inter', weight: 600, style: 'italic' });
    assert.deepEqual(guessFontFace('Inter-Regular.woff2'), { family: 'Inter', weight: 400, style: 'normal' });
    assert.deepEqual(guessFontFace('Open Sans Bold.ttf'), { family: 'Open Sans', weight: 700, style: 'normal' });
    assert.deepEqual(guessFontFace('OpenSansBold.ttf'), { family: 'OpenSans', weight: 700, style: 'normal' });
    assert.deepEqual(guessFontFace('IBMPlexSans-ExtraLight.otf'), { family: 'IBMPlexSans', weight: 200, style: 'normal' });
    assert.deepEqual(guessFontFace('Brand_700.woff'), { family: 'Brand', weight: 700, style: 'normal' });
    assert.deepEqual(guessFontFace('Boldonse-Black.woff2'), { family: 'Boldonse', weight: 900, style: 'normal' }, 'a weight word at the start is part of the family');
    assert.deepEqual(guessFontFace('Lora-Italic.ttf'), { family: 'Lora', weight: 400, style: 'italic' });
    assert.deepEqual(guessFontFace('Inter-VariableFont_slnt-wght.ttf'), { family: 'Inter', weight: 400, style: 'normal' });
    assert.deepEqual(guessFontFace('Sohne.woff2'), { family: 'Sohne', weight: 400, style: 'normal' });
    assert.deepEqual(guessFontFace('Bold.woff2'), { family: 'Bold', weight: 400, style: 'normal' });
    assert.deepEqual(guessFontFace('_.woff2'), { family: 'Brand font', weight: 400, style: 'normal' });
  });

  test('guessLogoVariant picks a variant word, else primary', () => {
    assert.equal(guessLogoVariant('assets/logos/acme-mark.svg'), 'mark');
    assert.equal(guessLogoVariant('Acme Logo White.png'), 'white');
    assert.equal(guessLogoVariant('acme_dark_mono.svg'), 'dark');
    assert.equal(guessLogoVariant('acme.svg'), 'primary');
    assert.equal(guessLogoVariant('benchmark.svg'), 'primary', 'a word inside a word does not count');
  });
});

/** A PNG header that says its size: the signature, an IHDR chunk and nothing after. */
const pngOf = (width: number, height: number): Buffer => {
  const out = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(out);
  out.writeUInt32BE(13, 8);
  out.write('IHDR', 12, 'latin1');
  out.writeUInt32BE(width, 16);
  out.writeUInt32BE(height, 20);
  return out;
};

/** A JPEG with a comment segment in front of its start-of-frame, so the reader has to skip one. */
const jpegOf = (width: number, height: number): Buffer => {
  const comment = Buffer.concat([Buffer.from([0xff, 0xfe, 0x00, 0x06]), Buffer.from('abcd')]);
  const frame = Buffer.from([0xff, 0xc0, 0x00, 0x0b, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x01, 0x01, 0x11, 0x00]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), comment, frame]);
};

const webpHeader = (chunk: string, body: Buffer): Buffer => Buffer.concat([Buffer.from('RIFF', 'latin1'), Buffer.alloc(4), Buffer.from('WEBP', 'latin1'), Buffer.from(chunk, 'latin1'), Buffer.alloc(4), body]);

describe('imageSize and pictureRoleOf (Phase 4 A4): a picture is a logo or a reference by its look', () => {
  test('PNG, JPEG and every WebP kind give their pixel size from the header', () => {
    assert.deepEqual(imageSize(pngOf(256, 128)), { width: 256, height: 128 });
    assert.deepEqual(imageSize(jpegOf(1440, 900)), { width: 1440, height: 900 });
    // VP8 (lossy): 3 frame-tag bytes, the start code 9d 01 2a, then 14-bit width and height little-endian.
    assert.deepEqual(imageSize(webpHeader('VP8 ', Buffer.from([0, 0, 0, 0x9d, 0x01, 0x2a, 0x40, 0x01, 0xf0, 0x00]))), { width: 320, height: 240 });
    // VP8L (lossless): signature 2f, then width - 1 in 14 bits and height - 1 in 14 bits.
    const width = 600 - 1;
    const height = 300 - 1;
    const bits = Buffer.from([0x2f, width & 0xff, ((width >> 8) & 0x3f) | ((height & 0x03) << 6), (height >> 2) & 0xff, (height >> 10) & 0x0f]);
    assert.deepEqual(imageSize(webpHeader('VP8L', bits)), { width: 600, height: 300 });
    // VP8X (extended): flags, then 24-bit width - 1 and height - 1.
    assert.deepEqual(imageSize(webpHeader('VP8X', Buffer.from([0, 0, 0, 0, 0xe7, 0x03, 0x00, 0xc7, 0x01, 0x00]))), { width: 1000, height: 456 });
  });

  test('a picture whose size can not be read has none', () => {
    assert.equal(imageSize(Buffer.from('<svg/>')), null);
    assert.equal(imageSize(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])), null, 'a PNG cut short');
    assert.equal(imageSize(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02])), null, 'a JPEG with no frame');
    assert.equal(imageSize(Buffer.alloc(0)), null);
  });

  test('an SVG is a logo; a small, squarish raster is a logo; a screenshot or a wide banner is a reference', () => {
    assert.equal(pictureRoleOf('mark.svg', Buffer.from('<svg/>')), 'logo');
    assert.equal(pictureRoleOf('mark.png', pngOf(256, 256)), 'logo');
    assert.equal(pictureRoleOf('shot.png', pngOf(1440, 900)), 'reference');
    assert.equal(pictureRoleOf('banner.png', pngOf(512, 100)), 'reference', '5:1 is wider than a logo');
    assert.equal(pictureRoleOf('photo.jpg', jpegOf(1200, 800)), 'reference');
  });

  test('the edges: 512 px and 1:3 still read as a logo, 513 px and a hair wider than 1:3 do not', () => {
    assert.equal(pictureRoleOf('a.png', pngOf(512, 512)), 'logo');
    assert.equal(pictureRoleOf('a.png', pngOf(513, 513)), 'reference');
    assert.equal(pictureRoleOf('a.png', pngOf(300, 100)), 'logo', 'exactly 3:1');
    assert.equal(pictureRoleOf('a.png', pngOf(100, 300)), 'logo', 'exactly 1:3');
    assert.equal(pictureRoleOf('a.png', pngOf(301, 100)), 'reference');
    assert.equal(pictureRoleOf('a.png', pngOf(100, 301)), 'reference');
  });

  test('a picture the reader can not size stays a logo, as every picture was before roles', () => {
    assert.equal(pictureRoleOf('a.png', PNG), 'logo');
    assert.equal(pictureRoleOf('a.jpg', JPEG), 'logo');
    assert.equal(pictureRoleOf('a.webp', WEBP), 'logo');
  });
});

describe('withAssetEntries: the system.json merge', () => {
  test('appends to each list, keeps every other key and the order of entries', () => {
    const current = JSON.stringify({ version: 1, tokens: { '--x': { note: 'n' } }, fonts: [{ file: 'assets/fonts/Old.woff2', family: 'Old', weight: 400, style: 'normal' }], custom: { kept: true } });
    const next = withAssetEntries(current, [
      { rel: 'assets/fonts/Inter-Bold.woff2', kind: 'font' },
      { rel: 'assets/logos/acme-mark.svg', kind: 'logo' },
      { rel: 'sources/guide.pdf', kind: 'source' },
    ]);
    assert.ok(next !== null);
    const parsed = JSON.parse(next) as Record<string, unknown>;
    assert.deepEqual(parsed.tokens, { '--x': { note: 'n' } });
    assert.deepEqual(parsed.custom, { kept: true });
    assert.deepEqual(parsed.fonts, [
      { file: 'assets/fonts/Old.woff2', family: 'Old', weight: 400, style: 'normal' },
      { file: 'assets/fonts/Inter-Bold.woff2', family: 'Inter', weight: 700, style: 'normal' },
    ]);
    assert.deepEqual(parsed.logos, [{ file: 'assets/logos/acme-mark.svg', variant: 'mark' }]);
    assert.deepEqual(parsed.sources, [{ file: 'sources/guide.pdf' }]);
    assert.ok(next.endsWith('}\n'));
  });

  test('a reference is a logos entry with its role, and is not added twice', () => {
    const next = withAssetEntries(null, [{ rel: 'sources/references/shot.png', kind: 'reference' }]);
    assert.deepEqual(JSON.parse(next ?? ''), { version: 1, logos: [{ file: 'sources/references/shot.png', role: 'reference' }] });
    assert.equal(withAssetEntries(next, [{ rel: 'sources/references/shot.png', kind: 'reference' }]), next);
  });

  test('an absent system.json starts at version 1; a listed file is not added twice', () => {
    const next = withAssetEntries(null, [{ rel: 'sources/a.md', kind: 'source' }]);
    assert.deepEqual(JSON.parse(next ?? ''), { version: 1, sources: [{ file: 'sources/a.md' }] });
    assert.equal(withAssetEntries(next, [{ rel: 'sources/a.md', kind: 'source' }]), next);
  });

  test('a broken file or a list key that is not a list is never written over', () => {
    assert.equal(withAssetEntries('{ not json', [{ rel: 'sources/a.md', kind: 'source' }]), null);
    assert.equal(withAssetEntries('[]', [{ rel: 'sources/a.md', kind: 'source' }]), null);
    assert.equal(withAssetEntries('{"fonts": {"x": 1}}', [{ rel: 'assets/fonts/a.woff2', kind: 'font' }]), null);
    // A wrong-typed key the addition does not touch is left as it is.
    assert.equal(JSON.parse(withAssetEntries('{"logos": 5}', [{ rel: 'sources/a.md', kind: 'source' }]) ?? '').logos, 5);
  });
});

describe('folderFiles: every listed file ends added or refused (KI-24)', () => {
  test('a file that is no longer a plain file when opened is named with a refusal, not dropped', async (t) => {
    const tmp = await useTmpRoot(t);
    await tmp.write('brand/Inter-Regular.woff2', WOFF2);
    await tmp.write('brand/acme.svg', SVG);
    await tmp.write('brand/zeta.png', PNG);
    const rows: ({ name: string; reason: string } | { name: string; kind: string | null; bytes: Buffer })[] = [];
    // acme.svg was a file at the listing and is something else by the time it is opened (a sync tool).
    const statOf = async (handle: FileHandle, abs: string): Promise<{ isFile(): boolean; size: number }> => {
      const info = await handle.stat();
      return abs.endsWith('acme.svg') ? { isFile: () => false, size: info.size } : info;
    };
    for await (const row of folderFiles(tmp.at('brand'), { statOf })) rows.push(row);
    assert.deepEqual(
      rows.map((row) => ('reason' in row ? `refused ${row.name}: ${row.reason}` : `file ${row.name}`)),
      ['file Inter-Regular.woff2', `refused acme.svg: ${notPlainFileReason('acme.svg')}`, 'file zeta.png'],
    );
    assert.equal(notPlainFileReason('acme.svg'), "acme.svg isn't a plain file, so it wasn't added.");
  });
});
