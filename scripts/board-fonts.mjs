// Build step (5b) (documentation/specs/phase-4-whiteboard-technical.md AD-2 "Fonts"; build plan W-T0): the board
// fonts and their licences, copied from src/shared/board/fonts/files/ into dist/panel/fonts/. Kept apart from
// build.mjs so a test can run it into a temp dist/, as build-examples.mjs is. WP-W1-A adds the metrics generator here.
//
// Only `*.woff2` files and files named exactly `OFL.txt` are copied, with the folder layout under files/ kept
// (so each family's OFL.txt stays beside its fonts and two licences never collide). Hidden entries and any other
// file are skipped. A link, a folder deeper than FONT_DEPTH_MAX or a .woff2 that is not WOFF2 fails the build with
// one sentence and nothing is copied. No files/ folder yet (or an empty one) is fine: nothing is copied.

import { copyFile, lstat, mkdir, open, readdir } from 'node:fs/promises';
import path from 'node:path';

const FONT_DEPTH_MAX = 2;
const NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/;
const WOFF2_MAGIC = 'wOF2';

export class BoardFontsError extends Error {}

const isMissing = (error) => error !== null && typeof error === 'object' && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR');

const startsWithMagic = async (file) => {
  const handle = await open(file, 'r');
  try {
    const head = Buffer.alloc(4);
    const { bytesRead } = await handle.read(head, 0, 4, 0);
    return bytesRead === 4 && head.toString('latin1') === WOFF2_MAGIC;
  } finally {
    await handle.close();
  }
};

/** The files to copy, as paths relative to `dir` with forward slashes, in name order. */
const collect = async (dir, rel, depth) => {
  const out = [];
  const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const relPath = rel === '' ? entry.name : `${rel}/${entry.name}`;
    const full = path.join(dir, entry.name);
    const info = await lstat(full);
    if (info.isSymbolicLink()) throw new BoardFontsError(`Board fonts: ${relPath} is a link. Put the real file there.`);
    if (info.isDirectory()) {
      if (depth >= FONT_DEPTH_MAX) throw new BoardFontsError(`Board fonts: ${relPath} is nested too deep. Keep fonts at most one folder down.`);
      if (!NAME.test(entry.name)) throw new BoardFontsError(`Board fonts: the folder name ${relPath} has characters a font path can't use.`);
      out.push(...(await collect(full, relPath, depth + 1)));
      continue;
    }
    if (!info.isFile()) continue;
    const isFont = entry.name.toLowerCase().endsWith('.woff2');
    if (!isFont && entry.name !== 'OFL.txt') continue;
    if (!NAME.test(entry.name)) throw new BoardFontsError(`Board fonts: the file name ${relPath} has characters a font path can't use.`);
    if (isFont && !(await startsWithMagic(full))) throw new BoardFontsError(`Board fonts: ${relPath} is not a WOFF2 font.`);
    out.push(relPath);
  }
  return out;
};

/**
 * Copies the board fonts and licences into `<distDir>/panel/fonts/`; answers the copied paths (relative, forward
 * slashes, in name order). Every file is checked before the first is copied.
 */
export async function copyBoardFonts({ packageRoot, distDir }) {
  const source = path.join(packageRoot, 'src', 'shared', 'board', 'fonts', 'files');
  let files;
  try {
    if (!(await lstat(source)).isDirectory()) return [];
    files = await collect(source, '', 1);
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
  const target = path.join(distDir, 'panel', 'fonts');
  for (const rel of files) {
    const to = path.join(target, ...rel.split('/'));
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(path.join(source, ...rel.split('/')), to);
  }
  return files;
}
