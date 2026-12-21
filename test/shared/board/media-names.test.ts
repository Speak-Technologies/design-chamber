// `isBoardMediaRel` and media names (documentation/specs/phase-4-whiteboard-technical.md §13): the lexical gate every
// media route runs before `resolvePlainTarget`.
// Mutation that must turn it red: allow `..` after normalising, or let a trailing dot through.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isBoardMediaRel, isMediaName, mediaNameKey } from '../../../src/shared/board/media-rel.ts';

test('a media rel: assets/ and a safe name; embeds/ only where asked', () => {
  for (const rel of ['assets/photo.png', 'assets/Holiday photo 2.jpg', 'assets/sub/clip.mp4', 'assets/Café.png', 'assets/Café.png'.normalize('NFD'), `assets/${'a'.repeat(250)}.png`]) {
    assert.equal(isBoardMediaRel(rel), true, rel);
  }
  assert.equal(isBoardMediaRel('embeds/snap.png'), false);
  assert.equal(isBoardMediaRel('embeds/snap.png', { allowEmbeds: true }), true);
});

test('refused: steps out, absolute, drive letters, backslashes, NUL, control and bidi characters', () => {
  for (const rel of [
    '',
    'assets',
    'assets/',
    '../assets/a.png',
    'assets/../board.json',
    'assets/./a.png',
    'assets//a.png',
    '/assets/a.png',
    'C:/assets/a.png',
    'assets/C:a.png',
    'assets\\a.png',
    'assets/a\\..\\..\\b.png',
    'assets/a\u0000.png',
    'assets/a\u202e.png',
    'assets/a\n.png',
    'board.json',
    '.chamber/media-staging/x.part',
    'Assets/a.png',
    'assets/a/b/c/d.png',
    `assets/${'a'.repeat(256)}.png`,
    `assets/${'é'.repeat(130)}`,
    42,
    null,
  ]) {
    assert.equal(isBoardMediaRel(rel), false, JSON.stringify(rel));
  }
});

test('Windows: reserved device names, trailing dots and spaces, reserved characters', () => {
  for (const name of ['con', 'CON.png', 'nul.txt.png', 'com1.jpg', 'LPT9.gif', 'a.png.', 'a.png ', ' a.png', '.hidden.png', 'a:b.png', 'a|b.png', 'a?.png', 'a*.png', 'a"b.png', 'a<b.png', 'a>b.png']) {
    assert.equal(isMediaName(name), false, name);
  }
  for (const name of ['console.png', 'nullable.png', 'com.png', 'a.b.png']) assert.equal(isMediaName(name), true, name);
});

test('clashes compare NFC and case folded', () => {
  assert.equal(mediaNameKey('Café.PNG'.normalize('NFD')), mediaNameKey('café.png'));
  assert.notEqual(mediaNameKey('cafe.png'), mediaNameKey('café.png'));
});
