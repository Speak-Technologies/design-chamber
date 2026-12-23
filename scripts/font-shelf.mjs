// Build step (10a) (documentation/specs/design-fonts.md): the design font shelf, copied from
// src/shared/agent/fonts/shelf/ into dist/skills/design-chamber/fonts/ beside the bundled skill.
// Kept apart from build.mjs so a test can run it into a temp dist/ with fixture inputs.
//
// Every family folder in the manifest is checked before anything is written: real folders and
// files (never links or hidden extras), an OFL.txt with the SIL Open Font License text, every
// face a structurally valid WOFF2 (header, table directory and declared length), and the whole
// shelf within FONT_SHELF_MAX_BYTES. A bad shelf fails the build with one sentence and nothing
// is copied. README.md is generated from fontShelfGuide() and sits beside the family folders.

import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { FONT_SHELF, FONT_SHELF_FOLDER, FONT_SHELF_LICENCE, FONT_SHELF_MAX_BYTES, fontShelfGuide, fontShelfFiles, readWoff2Header } from '../src/shared/agent/font-shelf.ts';

export class FontShelfError extends Error {}

const SOURCE_REL = ['src', 'shared', 'agent', 'fonts', 'shelf'];
const NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/;
const OFL_MARKER = 'SIL OPEN FONT LICENSE';

const isMissing = (error) => error !== null && typeof error === 'object' && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR');

const fail = (sentence) => {
  throw new FontShelfError(`Design fonts: ${sentence}`);
};

const regularFile = async (file, label) => {
  const info = await lstat(file).catch((error) => {
    if (isMissing(error)) fail(`${label} is missing.`);
    throw error;
  });
  if (info.isSymbolicLink()) fail(`${label} is a link. Put the real file there.`);
  if (!info.isFile()) fail(`${label} is not a plain file.`);
  return info;
};

/** Checks the shelf under `packageRoot` and answers the files to copy with their bytes. */
const readShelf = async (packageRoot) => {
  const source = path.join(packageRoot, ...SOURCE_REL);
  const sourceInfo = await lstat(source).catch((error) => {
    if (isMissing(error)) fail('src/shared/agent/fonts/shelf/ is missing.');
    throw error;
  });
  if (sourceInfo.isSymbolicLink() || !sourceInfo.isDirectory()) fail('src/shared/agent/fonts/shelf/ is not a real folder.');
  const expected = new Set(FONT_SHELF.map((family) => family.folder));
  const entries = (await readdir(source, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (!expected.has(entry.name)) fail(`src/shared/agent/fonts/shelf/${entry.name} is not a shelf family.`);
  }
  const files = [];
  let total = 0;
  for (const family of FONT_SHELF) {
    const dir = path.join(source, family.folder);
    const dirInfo = await lstat(dir).catch((error) => {
      if (isMissing(error)) fail(`the ${family.folder} folder is missing.`);
      throw error;
    });
    if (dirInfo.isSymbolicLink()) fail(`${family.folder} is a link. Put the real folder there.`);
    if (!dirInfo.isDirectory()) fail(`${family.folder} is not a folder.`);
    const allowed = new Set([...fontShelfFiles(family), FONT_SHELF_LICENCE]);
    const found = (await readdir(dir, { withFileTypes: true })).map((entry) => entry.name).sort();
    for (const name of found) {
      if (!allowed.has(name)) fail(`${family.folder}/${name} is not a file of the shelf (faces and OFL.txt only).`);
    }
    for (const face of family.faces) {
      if (!NAME.test(face.file)) fail(`${family.folder}/${face.file} has characters a font path cannot use.`);
      const file = path.join(dir, face.file);
      const info = await regularFile(file, `${family.folder}/${face.file}`);
      const bytes = await readFile(file);
      if (readWoff2Header(bytes) === null) fail(`${family.folder}/${face.file} is not a valid WOFF2 font.`);
      total += info.size;
      files.push({ rel: `${family.folder}/${face.file}`, bytes });
    }
    const licenceFile = path.join(dir, FONT_SHELF_LICENCE);
    await regularFile(licenceFile, `${family.folder}/${FONT_SHELF_LICENCE}`);
    const licence = await readFile(licenceFile);
    if (licence.length < 100 || !licence.toString('utf8').includes(OFL_MARKER)) {
      fail(`${family.folder}/${FONT_SHELF_LICENCE} does not hold the SIL Open Font License.`);
    }
    total += licence.length;
    files.push({ rel: `${family.folder}/${FONT_SHELF_LICENCE}`, bytes: licence });
  }
  if (total > FONT_SHELF_MAX_BYTES) fail(`the shelf is ${total} bytes; the limit is ${FONT_SHELF_MAX_BYTES}.`);
  return files;
};

/**
 * Copies the validated shelf into `<distDir>/skills/design-chamber/fonts/`, with the generated
 * `README.md` guide beside the family folders. Answers the copied relative paths in write order.
 */
export async function copyFontShelf({ packageRoot, distDir }) {
  const files = await readShelf(packageRoot);
  const target = path.join(distDir, 'skills', 'design-chamber', FONT_SHELF_FOLDER);
  await mkdir(target, { recursive: true });
  for (const file of files) {
    const to = path.join(target, ...file.rel.split('/'));
    await mkdir(path.dirname(to), { recursive: true });
    await writeFile(to, file.bytes);
  }
  await writeFile(path.join(target, 'README.md'), fontShelfGuide());
  return [...files.map((file) => file.rel), 'README.md'];
}
