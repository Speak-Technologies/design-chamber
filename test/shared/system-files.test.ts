// Phase 4 S2, the pure rules of the Files view (src/shared/system-files.ts) and the undo record of a trashed file
// (src/service/systems/edits-file.ts): which paths a request may name, kinds, the question a used file asks with, the
// system.json entries that go with a trashed file, and a forged undo step refused.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isSystemFileRel, systemFileKindOf, systemFileUsesOf, usedFilesQuestion, withoutFileEntries } from '../../src/shared/system-files.ts';
import type { SystemDetail } from '../../src/shared/types.ts';
import type { JsonObject } from '../../src/shared/types.ts';
import { parseSystemUndoStep } from '../../src/service/systems/edits-file.ts';

test('the path shape a files-trash request may name', () => {
  for (const good of ['assets/media/hero.png', 'sources/brand book.pdf', 'assets/a/b/c/d/e/f.png', 'assets/media/Café.png', 'assets/media/日本.png', 'assets/media/logo‮gnp.svg']) {
    assert.equal(isSystemFileRel(good), true, good);
  }
  const bad = [
    '',
    'assets',
    'assets/',
    'assets/../system.json',
    './assets/x.png',
    '/assets/x.png',
    'system.json',
    'components/x.html',
    'assets/.hidden',
    'assets/x.png:stream',
    'assets/x\\y.png',
    'assets/CON',
    'assets/con.png',
    'assets/Com1.txt',
    'assets/lpt²',
    'assets/x.png.',
    'assets/x.png ',
    'assets/x\u0000.png',
    'assets/x\u0085.png',
    'assets/a/b/c/d/e/f/g.png',
    `assets/${'a'.repeat(256)}`,
    'assets//x.png',
  ];
  for (const one of bad) assert.equal(isSystemFileRel(one), false, JSON.stringify(one));
  assert.equal(isSystemFileRel(7), false);
});

test('kinds by folder, then by extension', () => {
  assert.equal(systemFileKindOf('assets/fonts/a.woff2'), 'font');
  assert.equal(systemFileKindOf('assets/fonts/readme.txt'), 'other');
  assert.equal(systemFileKindOf('assets/logos/a.SVG'), 'logo');
  assert.equal(systemFileKindOf('assets/icons/a.svg'), 'icon');
  assert.equal(systemFileKindOf('assets/media/a.webm'), 'video');
  assert.equal(systemFileKindOf('assets/media/a.pdf'), 'pdf');
  assert.equal(systemFileKindOf('sources/references/a.png'), 'reference');
  assert.equal(systemFileKindOf('sources/a.png'), 'source');
});

test('the question: one used file names its first use as written and counts the rest; several are counted', () => {
  assert.equal(usedFilesQuestion([{ path: 'assets/media/a.png', uses: [] }]), '');
  assert.equal(
    usedFilesQuestion([{ path: 'assets/logos/Mark.svg', uses: [{ kind: 'group', group: 'logos', name: 'Logos', position: 0 }] }]),
    "Mark.svg is the Logos group's first item. Remove it anyway?",
  );
  assert.equal(
    usedFilesQuestion([{ path: 'assets/fonts/inter.woff2', uses: [{ kind: 'font', family: 'Inter' }, { kind: 'token', name: '--font' }, { kind: 'token', name: '--x' }] }]),
    "inter.woff2 is the Inter font. It's used in 2 more places. Remove it anyway?",
  );
  assert.equal(usedFilesQuestion([{ path: 'assets/media/a.png', uses: [{ kind: 'group', group: 'g', name: 'Shots', position: 9 }] }]), 'a.png is in the Shots group. Remove it anyway?');
  assert.equal(
    usedFilesQuestion([
      { path: 'assets/a.png', uses: [{ kind: 'icon', name: 'a' }] },
      { path: 'assets/b.png', uses: [{ kind: 'token', name: '--b' }] },
      { path: 'assets/c.png', uses: [] },
    ]),
    '2 of these files are still used in this design system. Remove them anyway?',
  );
});

test('a trashed file takes its own font, logo, icon and group entries with it; everything else stays', () => {
  const raw: JsonObject = {
    fonts: [{ file: 'assets/fonts/a.woff2', family: 'A' }, { file: 'assets/fonts/b.woff2', family: 'B' }],
    logos: [{ file: 'assets/logos/m.svg', variant: 'mark' }],
    icons: 'not a list',
    assetGroups: [{ id: 'g', name: 'G', items: ['assets/logos/m.svg', 'assets/media/x.png'], extra: 1 }],
    futureKey: { files: ['assets/logos/m.svg'] },
  };
  assert.equal(withoutFileEntries(raw, new Set(['assets/logos/m.svg', 'assets/fonts/a.woff2'])), true);
  assert.deepEqual(raw, {
    fonts: [{ file: 'assets/fonts/b.woff2', family: 'B' }],
    logos: [],
    icons: 'not a list',
    assetGroups: [{ id: 'g', name: 'G', items: ['assets/media/x.png'], extra: 1 }],
    futureKey: { files: ['assets/logos/m.svg'] },
  });
  assert.equal(withoutFileEntries(raw, new Set(['assets/media/none.png'])), false);
});

test('a trashed undo step must name a files path and the system trash shape; a forged one is refused', () => {
  const sha = 'b'.repeat(64);
  const good = { kind: 'trashed', file: 'assets/media/hero.png', place: '.trash/system.acme.assets.media.hero-20261221115035.png', sha };
  assert.deepEqual(parseSystemUndoStep(good), good);
  for (const forged of [
    { ...good, file: 'system.json' },
    { ...good, file: '../escape.png' },
    { ...good, place: '.trash/../system.json' },
    { ...good, place: '../outside.png' },
    { ...good, place: '.trash/design.other.x-20261221115035.png' },
    { ...good, place: '.trash/system.acme.a/b-20261221115035.png' },
    { ...good, sha: 'nope' },
  ]) {
    assert.equal(parseSystemUndoStep(forged), null, JSON.stringify(forged));
  }
});

test('an example or token names a file with a space, percent-encoded, after ../ or in quotes, and each counts as a use', () => {
  const detail = {
    fonts: [],
    logos: [],
    icons: [],
    assetGroups: [],
    tokens: [{ name: '--bg', light: { text: 'url("assets/media/Hero shot.png")' }, dark: null }],
    components: [{ id: 'card', name: 'Card', example: 'components/card.html' }],
    patterns: [],
    brand: [],
  } as unknown as SystemDetail;
  const examples = new Map([['components/card.html', '<img src="../assets/media/Caf%C3%A9%20one.png"><div style="background:url(../assets/media/plain.png)"></div>']]);
  const uses = systemFileUsesOf({ detail, examples });
  assert.deepEqual(uses.get('assets/media/Hero shot.png'), [{ kind: 'token', name: '--bg' }]);
  assert.deepEqual(uses.get('assets/media/Café one.png'), [{ kind: 'example', entry: 'component', id: 'card', name: 'Card' }]);
  assert.deepEqual(uses.get('assets/media/plain.png'), [{ kind: 'example', entry: 'component', id: 'card', name: 'Card' }]);
});
