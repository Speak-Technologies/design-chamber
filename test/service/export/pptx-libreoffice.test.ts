// WP-D (phase-3-technical §17, AD-6; requirement spec §15 acceptance): a real consumer opens the deck.
// LibreOffice Impress converts it to PDF headless: one page per slide, each slide's title in the PDF's
// outline, and the slide links (B15-3) carried through as link annotations. Skipped, with the reason,
// when LibreOffice is not installed (`DC_TEST_SOFFICE` points at one elsewhere).
//
// LibreOffice answers 0 even when it cannot load a file, so the test judges by the PDF it writes. A
// Snap build cannot read the OS temp folder, so for one the scratch folder is a plain folder in the
// home directory, removed afterwards.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { promisify } from 'node:util';

import { deck, pack, slide, solidPng } from './pptx-fixtures.ts';

const run = promisify(execFile);
const CONVERT_TIMEOUT_MS = 150_000;

const findOffice = (): string | null => {
  const override = process.env.DC_TEST_SOFFICE;
  if (override) return existsSync(override) ? override : null;
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    for (const name of process.platform === 'win32' ? ['soffice.exe', 'soffice.com'] : ['soffice', 'libreoffice']) {
      const candidate = path.join(dir, name);
      if (dir !== '' && existsSync(candidate)) return candidate;
    }
  }
  return null;
};

const officeOrSkip = (t: TestContext): string | null => {
  const office = findOffice();
  if (office === null) t.skip('LibreOffice (soffice) not found: install it or set DC_TEST_SOFFICE to run this test.');
  return office;
};

const isSnap = (binary: string): boolean => {
  try {
    return binary.startsWith('/snap/') || realpathSync(binary).startsWith('/snap/') || realpathSync(binary).endsWith('/usr/bin/snap');
  } catch {
    return false;
  }
};

const scratch = async (t: TestContext, office: string): Promise<string> => {
  const parent = isSnap(office) ? os.homedir() : os.tmpdir();
  const dir = await mkdtemp(path.join(parent, 'dc-pptx-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};

/** Convert, and answer the PDF's text (latin1) or null when LibreOffice wrote none. */
const toPdf = async (office: string, dir: string, file: string): Promise<string | null> => {
  await run(office, ['--headless', '--norestore', '--convert-to', 'pdf', '--outdir', dir, file], { timeout: CONVERT_TIMEOUT_MS, env: { ...process.env, HOME: process.env.HOME ?? os.homedir() } });
  const pdf = path.join(dir, `${path.basename(file, '.pptx')}.pdf`);
  return existsSync(pdf) ? (await readFile(pdf)).toString('latin1') : null;
};

const utf16 = (value: string): string => `<FEFF${[...value].map((ch) => (ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')).join('')}>`;

test('LibreOffice Impress opens the deck: a page per slide, titles in the outline, slide links kept', { timeout: 2 * CONVERT_TIMEOUT_MS }, async (t) => {
  const office = officeOrSkip(t);
  if (office === null) return;
  const dir = await scratch(t, office);
  const value = deck({
    notes: true,
    slides: [
      slide('Cart', { picture: { read: async () => solidPng(64, 36, [200, 0, 0]) }, description: 'Line one\nLine two', links: [{ rect: { x: 0, y: 0, width: 640, height: 360 }, slide: 1 }] }),
      slide('Payment', { picture: { read: async () => solidPng(64, 36, [0, 80, 255]) }, links: [{ rect: { x: 640, y: 360, width: 640, height: 360 }, slide: 0 }] }),
      slide('Done', { picture: null }),
    ],
  });
  const { file } = await pack(value, dir);
  const pdf = await toPdf(office, dir, file);
  assert.ok(pdf !== null, 'LibreOffice could not load the deck');
  assert.equal((pdf.match(/\/Type\s*\/Page\b/g) ?? []).length, 3, 'one page per slide');
  for (const title of ['Cart', 'Payment', 'Done']) assert.ok(pdf.includes(`/Title${utf16(title)}`) || pdf.includes(`/Title ${utf16(title)}`) || pdf.includes(`(${title})`), `${title} is a slide title`);
  assert.equal((pdf.match(/\/Subtype\s*\/Link\b/g) ?? []).length, 2, 'both slide links survive as links');
});

test('LibreOffice opens a tall phone deck without notes', { timeout: 2 * CONVERT_TIMEOUT_MS }, async (t) => {
  const office = officeOrSkip(t);
  if (office === null) return;
  const dir = await scratch(t, office);
  const { file } = await pack(deck({ notes: false, cssWidth: 390, cssHeight: 844, slides: [slide('Phone home', { picture: { read: async () => solidPng(39, 84, [0, 160, 0]) } })] }), dir);
  const pdf = await toPdf(office, dir, file);
  assert.ok(pdf !== null, 'LibreOffice could not load the deck');
  assert.equal((pdf.match(/\/Type\s*\/Page\b/g) ?? []).length, 1);
  const box = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(pdf);
  assert.ok(box, 'a page size');
  assert.ok(Number(box[2]) > Number(box[1]), 'a tall slide');
});
