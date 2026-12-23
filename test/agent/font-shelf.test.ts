// The design font shelf (documentation/specs/design-fonts.md): eight open-licensed families the
// agent copies into a design's assets/fonts/. Checks the source shelf's licences, WOFF2 structure,
// weight and subset coverage, total size and agent guide, then the build copier's refusals.

import assert from 'node:assert/strict';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  FONT_SHELF,
  FONT_SHELF_LICENCE,
  FONT_SHELF_MAX_BYTES,
  familyHasWeight,
  fontShelfGuide,
  fontShelfFiles,
  readWoff2Header,
} from '../../src/shared/agent/font-shelf.ts';
import { FontShelfError, copyFontShelf } from '../../scripts/font-shelf.mjs';
import { useTmpRoot } from '../helpers/tmp-root.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SHELF = path.join(ROOT, 'src', 'shared', 'agent', 'fonts', 'shelf');

const shelfFiles = async (dir: string): Promise<string[]> => {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(SHELF, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .sort();
};

test('the shelf has eight spread families, each with regular and bold in latin and latin-ext, its licence and valid WOFF2 files', async () => {
  assert.equal(FONT_SHELF.length, 8);
  assert.deepEqual(
    FONT_SHELF.map((family) => family.id),
    ['instrument-sans', 'work-sans', 'bricolage-grotesque', 'big-shoulders', 'lora', 'fraunces', 'ibm-plex-mono', 'caveat'],
  );
  assert.equal(new Set(FONT_SHELF.map((family) => family.id)).size, FONT_SHELF.length);
  assert.equal(new Set(FONT_SHELF.map((family) => family.family)).size, FONT_SHELF.length);

  let total = 0;
  for (const family of FONT_SHELF) {
    assert.ok(family.useFor.length > 20, `${family.id} needs a one-line use`);
    for (const subset of ['latin', 'latin-ext'] as const) {
      assert.ok(familyHasWeight(family, subset, 400), `${family.id} needs regular in ${subset}`);
      assert.ok(familyHasWeight(family, subset, 700), `${family.id} needs bold in ${subset}`);
    }
    const files = await readdir(path.join(SHELF, family.folder));
    assert.deepEqual(
      files.sort(),
      [...fontShelfFiles(family), FONT_SHELF_LICENCE].sort(),
      `${family.folder} holds exactly its faces and ${FONT_SHELF_LICENCE}`,
    );
    for (const face of family.faces) {
      assert.match(face.file, /^[A-Za-z0-9_][A-Za-z0-9._-]*\.woff2$/);
      const bytes = await readFile(path.join(SHELF, family.folder, face.file));
      const header = readWoff2Header(bytes);
      assert.ok(header !== null, `${family.folder}/${face.file} is not a valid WOFF2 font`);
      assert.equal(header?.length, bytes.length);
      assert.ok(header && header.numTables > 0 && header.totalCompressedSize > 0);
      total += bytes.length;
    }
    const licence = await readFile(path.join(SHELF, family.folder, FONT_SHELF_LICENCE), 'utf8');
    assert.match(licence, /SIL OPEN FONT LICENSE Version 1\.1/, `${family.folder} needs the SIL OFL 1.1 text`);
    assert.match(licence, /Font Software is licensed under the SIL Open Font License/i, `${family.folder} licence looks truncated`);
    total += Buffer.byteLength(licence);
  }
  assert.ok(total <= FONT_SHELF_MAX_BYTES, `the shelf is ${total} bytes; the limit is ${FONT_SHELF_MAX_BYTES}`);
  assert.ok(total < 1_000_000, `the shelf should stay well under 1 MB, not ${total} bytes`);
  assert.deepEqual(await shelfFiles(SHELF), [
    ...FONT_SHELF.flatMap((family) => [...fontShelfFiles(family), FONT_SHELF_LICENCE].map((name) => `${family.folder}/${name}`)),
  ].sort());
});

test('the WOFF2 check catches non-fonts, truncated files and lying lengths', () => {
  const bytes = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0, 1, 0, 0]);
  assert.equal(readWoff2Header(bytes), null, 'a bare magic is not a font');
  assert.equal(readWoff2Header(new Uint8Array(48)), null, 'zero bytes are not a font');
  const fake = Buffer.alloc(64);
  fake.write('wOF2', 0, 'latin1');
  fake.writeUInt32BE(0x00010000, 4);
  fake.writeUInt32BE(64, 8);
  fake.writeUInt16BE(1, 12);
  fake.writeUInt32BE(16, 16);
  fake.writeUInt32BE(8, 20);
  fake[48] = 0;
  fake[49] = 1;
  assert.notEqual(readWoff2Header(fake), null, 'a minimal intact header parses');
  const lying = Buffer.from(fake);
  lying.writeUInt32BE(65, 8);
  assert.equal(readWoff2Header(lying), null, 'a length that does not match is refused');
});

test('the guide names every family and folder and tells the agent how to copy and load one', () => {
  const guide = fontShelfGuide();
  for (const family of FONT_SHELF) {
    assert.ok(guide.includes(family.family), `the guide names ${family.family}`);
    assert.ok(guide.includes(`\`${family.folder}/\``), `the guide names ${family.folder}/`);
    assert.ok(guide.includes(family.useFor), `the guide says what ${family.family} is for`);
  }
  assert.match(guide, /assets\/fonts\//);
  assert.match(guide, /OFL\.txt/);
  assert.match(guide, /@font-face/);
  assert.match(guide, /unicode-range:/);
  assert.match(guide, /font-weight: 400 700/);
  assert.match(guide, /IBM Plex Mono/);
  assert.ok(!guide.includes('\u2014'), 'no em dash in agent-facing copy');
});

const fixtureRoot = async (t: TestContext): Promise<{ tmp: Awaited<ReturnType<typeof useTmpRoot>>; packageRoot: string; distDir: string }> => {
  const tmp = await useTmpRoot(t);
  const packageRoot = tmp.at('pkg');
  const shelf = path.join(packageRoot, 'src', 'shared', 'agent', 'fonts', 'shelf');
  await mkdir(path.dirname(shelf), { recursive: true });
  await cp(SHELF, shelf, { recursive: true });
  return { tmp, packageRoot, distDir: tmp.at('dist') };
};

const refuses = async (input: { packageRoot: string; distDir: string }, sentence: RegExp): Promise<void> => {
  await assert.rejects(copyFontShelf(input), (error: unknown) => error instanceof FontShelfError && sentence.test(error.message));
  await assert.rejects(readdir(path.join(input.distDir, 'skills')), 'nothing is copied');
};

test('copyFontShelf ships the shelf and generated README beside the skill', async (t) => {
  const { tmp } = await fixtureRoot(t);
  const distDir = tmp.at('dist');
  const copied = await copyFontShelf({ packageRoot: ROOT, distDir });
  const target = path.join(distDir, 'skills', 'design-chamber', 'fonts');
  assert.deepEqual(
    copied,
    [...FONT_SHELF.flatMap((family) => [...fontShelfFiles(family), FONT_SHELF_LICENCE].map((name) => `${family.folder}/${name}`)), 'README.md'],
  );
  assert.equal(await readFile(path.join(target, 'README.md'), 'utf8'), fontShelfGuide());
  for (const family of FONT_SHELF) {
    for (const face of family.faces) {
      const bytes = await readFile(path.join(target, family.folder, face.file));
      assert.notEqual(readWoff2Header(bytes), null, `${family.folder}/${face.file}`);
    }
  }
});

test('a missing OFL.txt, a non-WOFF2 file, an extra file and an over-budget shelf are refused with one sentence and nothing copied', async (t) => {
  const missing = await fixtureRoot(t);
  await rm(path.join(missing.packageRoot, 'src', 'shared', 'agent', 'fonts', 'shelf', 'lora', 'OFL.txt'));
  await refuses(missing, /^Design fonts: lora\/OFL\.txt is missing\.$/);

  const bad = await fixtureRoot(t);
  await writeFile(path.join(bad.packageRoot, 'src', 'shared', 'agent', 'fonts', 'shelf', 'caveat', 'Caveat-Latin.woff2'), 'not a font');
  await refuses(bad, /^Design fonts: caveat\/Caveat-Latin\.woff2 is not a valid WOFF2 font\.$/);

  const extra = await fixtureRoot(t);
  await writeFile(path.join(extra.packageRoot, 'src', 'shared', 'agent', 'fonts', 'shelf', 'lora', 'notes.txt'), 'x');
  await refuses(extra, /^Design fonts: lora\/notes\.txt is not a file of the shelf \(faces and OFL\.txt only\)\.$/);

  const huge = await fixtureRoot(t);
  const size = FONT_SHELF_MAX_BYTES + 1;
  const bytes = Buffer.alloc(size);
  bytes.write('wOF2', 0, 'latin1');
  bytes.writeUInt32BE(0x00010000, 4);
  bytes.writeUInt32BE(size, 8);
  bytes.writeUInt16BE(1, 12);
  bytes.writeUInt32BE(16, 16);
  bytes.writeUInt32BE(size - 50, 20);
  bytes[48] = 0;
  bytes[49] = 1;
  await writeFile(path.join(huge.packageRoot, 'src', 'shared', 'agent', 'fonts', 'shelf', 'lora', 'Lora-Latin.woff2'), bytes);
  await refuses(huge, /^Design fonts: the shelf is \d+ bytes; the limit is 2000000\.$/);
});
