// The board fonts and their metrics (documentation/specs/phase-4-whiteboard-technical.md AD-2, §19.1 drift row):
// metrics.generated.ts must be exactly what scripts/gen-board-metrics.mjs makes from the shipped font files, every
// face listed in faces.ts must exist with its OFL.txt beside it, and the width encoding must round-trip.

import assert from 'node:assert/strict';
import { copyFile, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { DEFAULT_FILES_DIR, DEFAULT_OUTPUT, BoardMetricsError, encodeAdvances, generateBoardMetrics } from '../../../scripts/gen-board-metrics.mjs';
import { BOARD_FACES, faceIdOf, faceInfo } from '../../../src/shared/board/fonts/faces.ts';
import { decodeAdvances, faceMetrics } from '../../../src/shared/board/fonts/metrics.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const FONT_BYTES_MAX = 1_200_000; // AD-1: fonts are separate files of at most 1.2 MB in total

test('drift: regenerating metrics.generated.ts from the font files gives the committed file', async () => {
  const fresh = await generateBoardMetrics({ filesDir: DEFAULT_FILES_DIR });
  const committed = await readFile(DEFAULT_OUTPUT, 'utf8');
  assert.ok(fresh === committed, 'metrics.generated.ts is stale. Run `node scripts/gen-board-metrics.mjs` and commit the result.');
});

test('drift: a font file changed without regenerating is caught (two faces swapped in a copy)', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-board-metrics-');
  for (const face of BOARD_FACES) {
    await tmp.write(face.file, new Uint8Array(0));
    await copyFile(path.join(DEFAULT_FILES_DIR, ...face.file.split('/')), tmp.at(face.file));
  }
  await copyFile(path.join(DEFAULT_FILES_DIR, 'inter', 'Inter-Bold.woff2'), tmp.at('inter/Inter-Regular.woff2'));
  const swapped = await generateBoardMetrics({ filesDir: tmp.root });
  assert.notEqual(swapped, await readFile(DEFAULT_OUTPUT, 'utf8'));
});

test('a face file that is not WOFF2 fails with one sentence', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-board-metrics-');
  for (const face of BOARD_FACES) await copyFile(path.join(DEFAULT_FILES_DIR, ...face.file.split('/')), await tmp.write(face.file, ''));
  await tmp.write('inter/Inter-Regular.woff2', 'not a font');
  await assert.rejects(generateBoardMetrics({ filesDir: tmp.root }), (error: unknown) => error instanceof BoardMetricsError && /not a WOFF2 font/.test(error.message));
});

test('every face exists, each family folder carries its OFL.txt, and the fonts fit the 1.2 MB budget', async () => {
  let total = 0;
  for (const face of BOARD_FACES) total += (await readFile(path.join(DEFAULT_FILES_DIR, ...face.file.split('/')))).byteLength;
  assert.ok(total <= FONT_BYTES_MAX, `the board fonts are ${total} bytes, over ${FONT_BYTES_MAX}`);
  const folders = new Set(BOARD_FACES.map((face) => face.file.split('/')[0]));
  assert.equal(folders.size, 4);
  for (const folder of folders) {
    const licence = await readFile(path.join(DEFAULT_FILES_DIR, folder ?? '', 'OFL.txt'), 'utf8');
    assert.match(licence, /SIL OPEN FONT LICENSE Version 1\.1/, `${folder}/OFL.txt is the OFL 1.1`);
    assert.match(licence, /Copyright/, `${folder}/OFL.txt carries the copyright line`);
  }
  const shipped = (await readdir(DEFAULT_FILES_DIR, { recursive: true, encoding: 'utf8' })).filter((name) => name.endsWith('.woff2'));
  assert.equal(shipped.length, BOARD_FACES.length, 'no font file ships that faces.ts does not name');
});

test('faces: 16 ids, one per font and style, with distinct files', () => {
  assert.equal(BOARD_FACES.length, 16);
  assert.equal(new Set(BOARD_FACES.map((face) => face.id)).size, 16);
  assert.equal(new Set(BOARD_FACES.map((face) => face.file)).size, 16);
  assert.equal(faceIdOf('mono', true, true), 'mono-bold-italic');
  assert.equal(faceIdOf('hand', false, false), 'hand-regular');
  assert.equal(faceInfo('serif-italic')?.weight, 400);
  assert.equal(faceInfo('serif-italic')?.italic, true);
  assert.equal(faceInfo('nope'), null);
  assert.equal(faceInfo('__proto__'), null);
});

test('the width encoding round-trips: repeats, zero widths, the largest width, gaps in coverage', () => {
  const widths: [number, number][] = [];
  for (let cp = 32; cp < 200; cp += 1) widths.push([cp, 600]); // a long repeat (168, over one 64 digit)
  widths.push([300, 0], [301, 0], [302, 4095], [303, 4095], [304, 1]);
  for (let cp = 0x2000; cp < 0x2003; cp += 1) widths.push([cp, 250]);
  const { cover, widths: text } = encodeAdvances(widths);
  assert.deepEqual([...decodeAdvances(cover, text).entries()], widths);
  assert.throws(() => encodeAdvances([[65, 4096]]), BoardMetricsError);
  assert.throws(() => decodeAdvances([65, 2], 'AB'), /fewer widths/);
  assert.throws(() => decodeAdvances([65, 1], 'ABAB'), /more widths/);
  assert.throws(() => decodeAdvances([65, 1], '!!'), /alphabet/);
});

test('decoded metrics: mono is 0.6 em wide, sans has the space and letters, uncovered code points are undefined', () => {
  const mono = faceMetrics('mono-regular');
  for (const char of 'Mi .{') assert.equal(mono.advance(char.codePointAt(0) ?? 0), 0.6, char);
  const sans = faceMetrics('sans-regular');
  const space = sans.advance(32) ?? 0;
  assert.ok(space > 0.2 && space < 0.35, `space ${space}`);
  assert.ok((sans.advance(0x4d) ?? 0) > (sans.advance(0x69) ?? 1), 'M is wider than i');
  assert.equal(sans.advance(0x4e00), undefined, 'CJK is not in the subset');
  assert.equal(sans.advance(0x1f600), undefined, 'emoji are not in the subset');
  for (const face of BOARD_FACES) {
    const m = faceMetrics(face.id);
    assert.ok(m.ascent > 0.6 && m.ascent < 1.2 && m.descent > 0.1 && m.descent < 0.5, face.id);
  }
});
