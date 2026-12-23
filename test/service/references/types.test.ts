// The pure rules of a design's references (documentation/specs/phase-3-technical.md AD-15, §13, §17):
// names, content checks, caps, notes, PDF page counts.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { REFERENCE_DOCUMENT_BYTES_MAX, REFERENCE_NAME_MAX, REFERENCE_NOTE_MAX, REFERENCE_PICTURE_BYTES_MAX } from '../../../src/shared/limits.ts';
import {
  checkReference,
  checkReferenceMeta,
  cleanNote,
  cleanReferenceName,
  countPdfPages,
  DECK_SENTENCE,
  isReferenceName,
  nameWithSuffix,
  referenceTypeOf,
  uniqueReferenceName,
} from '../../../src/service/references/types.ts';
import { GIF, PDF, PNG } from './fixtures.ts';


describe('reference names', () => {
  test('a clean name is one segment the folder can hold on every system', () => {
    assert.equal(cleanReferenceName('C:\\Users\\me\\Logo Final.PNG'), 'Logo Final.png');
    assert.equal(cleanReferenceName('../../etc/passwd.txt'), 'passwd.txt');
    assert.equal(cleanReferenceName('.hidden.md'), 'hidden.md');
    assert.equal(cleanReferenceName('a<b>c:d"e|f?g*.txt'), 'a-b-c-d-e-f-g-.txt');
    assert.equal(cleanReferenceName('notes. . .txt'), 'notes.txt');
    assert.equal(cleanReferenceName('con.txt'), 'con-file.txt');
    assert.equal(cleanReferenceName('\u202Egnp.exe.txt'), 'gnp.exe.txt', 'bidi controls dropped');
    assert.equal(cleanReferenceName('...'), 'file');
    assert.equal(cleanReferenceName('Cafe\u0301.png'), 'Caf\u00e9.png', 'NFC');
    const long = cleanReferenceName(`${'x'.repeat(400)}.pdf`);
    assert.equal(long.length, REFERENCE_NAME_MAX);
    assert.ok(long.endsWith('.pdf'));
  });

  test('a Windows device name never survives, with spaces or dots after it or superscript digits', () => {
    const devices = ['CON', 'PRN', 'AUX', 'NUL', ...Array.from({ length: 9 }, (_, i) => `COM${i + 1}`), ...Array.from({ length: 9 }, (_, i) => `LPT${i + 1}`), 'COM¹', 'COM²', 'COM³', 'LPT¹', 'LPT²', 'LPT³'];
    // Windows reads the part before the first dot, minus its trailing spaces, as the device.
    const isDevice = (name: string): boolean => /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i.test((name.split('.')[0] ?? name).replace(/ +$/, ''));
    const shapes = (device: string): string[] => [
      device,
      `${device}.png`,
      `${device} .png`,
      `${device}  .png`,
      `${device}. .png`,
      `${device} . .png`,
      `${device} .tar.png`,
      `${device}.tar.png`,
      `${device} . x.png`,
      `${device} `,
      `${device}.`,
      `${device} . `,
      `${device}   ...  .txt`,
    ];
    for (const device of devices) {
      for (const hostile of [...shapes(device), ...shapes(device.toLowerCase())]) {
        const clean = cleanReferenceName(hostile);
        assert.equal(isDevice(clean), false, `${JSON.stringify(hostile)} gave the device name ${JSON.stringify(clean)}`);
        assert.equal(clean, cleanReferenceName(clean), `${JSON.stringify(hostile)} gave ${JSON.stringify(clean)}, which is not stable`);
      }
    }
    assert.equal(cleanReferenceName('CON .png'), 'CON-file.png');
    assert.equal(cleanReferenceName('nul . x.png'), 'nul-file. x.png');
    assert.equal(cleanReferenceName('CON .tar.png'), 'CON-file.tar.png');
    assert.equal(cleanReferenceName('com1 .x.png'), 'com1-file.x.png');
    assert.equal(cleanReferenceName('LPT9 . .png'), 'LPT9-file.png');
    assert.equal(cleanReferenceName('COM¹ .png'), 'COM¹-file.png');
    assert.equal(cleanReferenceName('lpt³'), 'lpt³-file');
  });

  test('a name that only starts with a device name stays as it is', () => {
    for (const ok of ['console.png', 'nullable.txt', 'com10.png', 'aux-notes.png', 'lpt10.md', 'com¹x.png', 'con tent.png', 'a con.png', 'prn1.png']) {
      assert.equal(cleanReferenceName(ok), ok);
    }
  });

  test('a clash takes -2, -3 (case folded), never the taken name', () => {
    assert.equal(nameWithSuffix('logo.png', 2), 'logo-2.png');
    assert.equal(uniqueReferenceName('logo.png', []), 'logo.png');
    assert.equal(uniqueReferenceName('logo.png', ['LOGO.png']), 'logo-2.png');
    assert.equal(uniqueReferenceName('logo.png', ['logo.png', 'logo-2.png']), 'logo-3.png');
    const taken = Array.from({ length: 999 }, (_, i) => nameWithSuffix('a.png', i + 1));
    assert.equal(uniqueReferenceName('a.png', taken), null);
  });

  test('a route takes only a plain listed name: no separator, dot, temp, control or padding', () => {
    for (const ok of ['logo.png', 'brief v2.pdf', '__proto__', 'Caf\u00e9.md']) assert.equal(isReferenceName(ok), true, ok);
    for (const bad of ['', '../x.png', 'a/b.png', 'a\\b.png', '.x', '..', ' x.png', 'x.png ', 'a\u0000b', 'a\u202Eb.png', 'x'.repeat(256), 7, null]) {
      assert.equal(isReferenceName(bad), false, String(bad));
    }
  });
});

describe('reference content', () => {
  test('types by extension; decks get their own sentence; other files are refused by name', () => {
    assert.equal(referenceTypeOf('a.JPG'), 'jpeg');
    assert.equal(referenceTypeOf('a.zip'), null);
    assert.deepEqual(checkReferenceMeta('deck.pptx', 1), { ok: false, reason: DECK_SENTENCE });
    assert.deepEqual(checkReferenceMeta('deck.key', 1), { ok: false, reason: DECK_SENTENCE });
    assert.deepEqual(checkReferenceMeta('a.zip', 1), { ok: false, reason: "a.zip isn't a picture, PDF or text file, so it wasn't added." });
  });

  test('size caps per group, at the edge', () => {
    assert.equal(checkReferenceMeta('a.png', REFERENCE_PICTURE_BYTES_MAX).ok, true);
    assert.deepEqual(checkReferenceMeta('a.png', REFERENCE_PICTURE_BYTES_MAX + 1), { ok: false, reason: 'a.png is too large. Pictures can be up to 10 MB.' });
    assert.equal(checkReferenceMeta('a.pdf', REFERENCE_DOCUMENT_BYTES_MAX).ok, true);
    assert.deepEqual(checkReferenceMeta('a.pdf', REFERENCE_DOCUMENT_BYTES_MAX + 1), { ok: false, reason: 'a.pdf is too large. PDF and text files can be up to 20 MB.' });
  });

  test('the content must match the name', () => {
    assert.deepEqual(checkReference('a.png', PNG), { ok: true, type: 'png' });
    assert.deepEqual(checkReference('a.gif', GIF), { ok: true, type: 'gif' });
    assert.deepEqual(checkReference('a.pdf', PDF), { ok: true, type: 'pdf' });
    assert.deepEqual(checkReference('a.md', new TextEncoder().encode('# Brief')), { ok: true, type: 'md' });
    assert.deepEqual(checkReference('a.png', GIF), { ok: false, reason: "a.png isn't a real PNG file, so it wasn't added." });
    assert.deepEqual(checkReference('a.gif', PNG), { ok: false, reason: "a.gif isn't a real GIF file, so it wasn't added." });
    assert.equal(checkReference('a.txt', Uint8Array.from([0x61, 0, 0x62])).ok, false, 'NUL is not text');
  });
});

describe('notes and pages', () => {
  test('a note is one clipped line without controls', () => {
    assert.equal(cleanNote('  use the\nteal \u202E here  '), 'use the teal here');
    assert.equal(cleanNote('x'.repeat(REFERENCE_NOTE_MAX + 50)).length, REFERENCE_NOTE_MAX);
  });

  test('pages are /Type /Page objects, never /Pages; none found reads as null', () => {
    assert.equal(countPdfPages(PDF), 2);
    assert.equal(countPdfPages(new TextEncoder().encode('%PDF-1.7 /Type /Pages')), null);
  });
});
