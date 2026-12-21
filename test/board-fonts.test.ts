// Build step (5b) (documentation/specs/phase-4-whiteboard-technical.md AD-2 "Fonts"; build plan W-T0): the board
// fonts and each OFL.txt copied into dist/panel/fonts/. No fonts folder yet is fine; a bad file fails with one
// sentence and nothing is copied.

import assert from 'node:assert/strict';
import { access, mkdir, readFile, symlink } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { BoardFontsError, copyBoardFonts, inlineBoardFonts } from '../scripts/board-fonts.mjs';
import { useTmpRoot, type FileContent } from './helpers/tmp-root.ts';

const WOFF2 = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0, 1, 2, 3]); // "wOF2" then bytes
const FILES = 'src/shared/board/fonts/files';

const fixture = async (t: TestContext, files: Record<string, FileContent> | null) => {
  const tmp = await useTmpRoot(t, 'dc-board-fonts-');
  for (const [rel, content] of Object.entries(files ?? {})) await tmp.write(`${FILES}/${rel}`, content);
  return { input: { packageRoot: tmp.root, distDir: tmp.at('dist') }, tmp, fonts: tmp.at('dist/panel/fonts') };
};

const refuses = async (input: { packageRoot: string; distDir: string }, sentence: RegExp): Promise<void> => {
  await assert.rejects(copyBoardFonts(input), (error: unknown) => error instanceof BoardFontsError && sentence.test(error.message));
  await assert.rejects(access(path.join(input.distDir, 'panel', 'fonts')), 'nothing is copied');
};

test('no fonts folder yet, or an empty one: nothing copied, no error', async (t) => {
  const absent = await fixture(t, null);
  assert.deepEqual(await copyBoardFonts(absent.input), []);
  await assert.rejects(access(absent.fonts));
  const empty = await fixture(t, null);
  await mkdir(empty.tmp.at(FILES), { recursive: true });
  assert.deepEqual(await copyBoardFonts(empty.input), []);
  await assert.rejects(access(empty.fonts));
});

test('woff2 files and each OFL.txt are copied byte for byte with their layout; other files are left out', async (t) => {
  const { input, fonts } = await fixture(t, {
    'inter/Inter-Regular.woff2': WOFF2,
    'inter/OFL.txt': 'Inter licence\n',
    'shantell/ShantellSans-Regular.woff2': WOFF2,
    'shantell/OFL.txt': 'Shantell licence\n',
    'Mono.woff2': WOFF2,
    'OFL.txt': 'Mono licence\n',
    'inter/Inter-Regular.ttf': 'not shipped',
    'inter/README.md': 'not shipped',
    '.hidden.woff2': WOFF2,
  });
  assert.deepEqual(await copyBoardFonts(input), ['Mono.woff2', 'OFL.txt', 'inter/Inter-Regular.woff2', 'inter/OFL.txt', 'shantell/OFL.txt', 'shantell/ShantellSans-Regular.woff2']);
  assert.deepEqual(new Uint8Array(await readFile(path.join(fonts, 'inter', 'Inter-Regular.woff2'))), WOFF2);
  assert.equal(await readFile(path.join(fonts, 'inter', 'OFL.txt'), 'utf8'), 'Inter licence\n');
  assert.equal(await readFile(path.join(fonts, 'shantell', 'OFL.txt'), 'utf8'), 'Shantell licence\n');
  for (const left of ['inter/Inter-Regular.ttf', 'inter/README.md', '.hidden.woff2']) await assert.rejects(access(path.join(fonts, left)), left);
});

test('a .woff2 that is not WOFF2 fails with one sentence and nothing is copied', async (t) => {
  const { input } = await fixture(t, { 'a/OFL.txt': 'x', 'a/Good.woff2': WOFF2, 'b/Bad.woff2': 'version https://git-lfs.github.com/spec/v1\n' });
  await refuses(input, /^Board fonts: b\/Bad\.woff2 is not a WOFF2 font\.$/);
});

test('a link or a folder nested too deep fails with one sentence and nothing is copied', async (t) => {
  const deep = await fixture(t, { 'a/OFL.txt': 'x', 'a/b/Deep.woff2': WOFF2 });
  await refuses(deep.input, /^Board fonts: a\/b is nested too deep\./);
  const linked = await fixture(t, { 'a/Real.woff2': WOFF2 });
  try {
    await symlink(linked.tmp.at(`${FILES}/a/Real.woff2`), linked.tmp.at(`${FILES}/a/Link.woff2`));
  } catch {
    t.skip('this machine cannot make a link');
    return;
  }
  await refuses(linked.input, /^Board fonts: a\/Link\.woff2 is a link\./);
});

// The panel's stylesheet carries the fonts itself: OpenChamber serves no font file out of a package, and a relay
// frame (the phone) does not load at all when a file its CSS names fails (scripts/host-files.mjs).
const DATA = `data:font/woff2;base64,${Buffer.from(WOFF2).toString('base64')}`;

test('each url() to a board font becomes a data: URL of that file; everything else is left as written', async (t) => {
  const { input } = await fixture(t, { 'inter/Inter-Regular.woff2': WOFF2, 'Mono.woff2': WOFF2 });
  const css = [
    '/* url("fonts/inter/Inter-Regular.woff2") in a comment */',
    '.a { content: "url(fonts/Mono.woff2)"; background: url("icon.svg"); }',
    '@font-face { font-family: "A"; src: url("fonts/inter/Inter-Regular.woff2") format("woff2"); }',
    "@font-face { font-family: \"B\"; src: url( 'fonts/Mono.woff2' ) format(\"woff2\"); }",
    '@font-face { font-family: "C"; src: url(fonts/Mono.woff2) format("woff2"); }',
  ].join('\n');
  assert.equal(await inlineBoardFonts({ css, packageRoot: input.packageRoot }), [
    '/* url("fonts/inter/Inter-Regular.woff2") in a comment */',
    '.a { content: "url(fonts/Mono.woff2)"; background: url("icon.svg"); }',
    `@font-face { font-family: "A"; src: url("${DATA}") format("woff2"); }`,
    `@font-face { font-family: "B"; src: url("${DATA}") format("woff2"); }`,
    `@font-face { font-family: "C"; src: url("${DATA}") format("woff2"); }`,
  ].join('\n'));
  assert.equal(await inlineBoardFonts({ css: '.a { color: red; }\n', packageRoot: input.packageRoot }), '.a { color: red; }\n');
});

test('a stylesheet font that is missing, not WOFF2 or outside the fonts folder fails with one sentence', async (t) => {
  const { input } = await fixture(t, { 'a/Good.woff2': WOFF2, 'a/Bad.woff2': 'not a font' });
  const refusesCss = (ref: string, sentence: RegExp) => assert.rejects(
    inlineBoardFonts({ css: `@font-face { src: url("${ref}"); }`, packageRoot: input.packageRoot }),
    (error: unknown) => error instanceof BoardFontsError && sentence.test(error.message),
    ref,
  );
  await refusesCss('fonts/a/Gone.woff2', /^Board fonts: the stylesheet names fonts\/a\/Gone\.woff2, which is not in src\/shared\/board\/fonts\/files\/\.$/);
  await refusesCss('fonts/a/Bad.woff2', /^Board fonts: a\/Bad\.woff2 is not a WOFF2 font\.$/);
  await refusesCss('fonts/../../secret.woff2', /^Board fonts: the stylesheet names fonts\/\.\.\/\.\.\/secret\.woff2, which is not a font path\.$/);
  await refusesCss('fonts/a/b/c/Deep.woff2', /which is not a font path\.$/);
});
