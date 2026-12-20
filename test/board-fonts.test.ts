// Build step (5b) (documentation/specs/phase-4-whiteboard-technical.md AD-2 "Fonts"; build plan W-T0): the board
// fonts and each OFL.txt copied into dist/panel/fonts/. No fonts folder yet is fine; a bad file fails with one
// sentence and nothing is copied.

import assert from 'node:assert/strict';
import { access, mkdir, readFile, symlink } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { BoardFontsError, copyBoardFonts } from '../scripts/board-fonts.mjs';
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
