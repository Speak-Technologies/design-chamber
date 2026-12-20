// WP-I (phase-3-technical AD-13 step 4, AD-9, B16-3): the bundle swap keeps the old bundle when the new
// one can't be moved in, refuses a `handoff` that is a link or a file, and recovery after a restart puts
// a whole staging folder (or the old bundle) back. The record reads and writes field by field, and the
// handoff sessions registry follows the file.

import assert from 'node:assert/strict';
import { lstat, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { createHandoffSessions, HANDOFF_SCHEMA, parseHandoffRecord, readHandoffRecord, writeHandoffRecord, type HandoffRecord } from '../../../src/service/handoff/record.ts';
import { HANDOFF_LINK_SENTENCE, HANDOFF_NOT_FOLDER_SENTENCE, makeStaging, recoverHandoff, swapIntoPlace } from '../../../src/service/handoff/swap.ts';
import { refuseRenames } from '../../helpers/refuse-rename.ts';
import { recoverAllHandoffs } from '../../../src/service/routes/handoff.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const fill = async (dir: string, files: Record<string, string>): Promise<void> => {
  for (const [rel, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), text);
  }
};

const bundleText = async (designDir: string): Promise<string | null> => readFile(path.join(designDir, 'handoff', 'HANDOFF.md'), 'utf8').catch(() => null);
/** `renameWithRetry`'s attempts (`RENAME_ATTEMPTS` in paths.ts, not exported). */
const RENAME_ATTEMPTS = 5;
const chamberEntries = async (designDir: string): Promise<string[]> => (await readdir(path.join(designDir, '.chamber')).catch(() => [])).filter((name) => name.startsWith('handoff-'));

test('the swap replaces the bundle whole and leaves no staging or old folder', async (t) => {
  const tmp = await useTmpRoot(t);
  const design = await tmp.writeDesign('shop', { 'design.json': {} });
  await fill(path.join(design, 'handoff'), { 'HANDOFF.md': 'old', 'stale.txt': 'gone next time' });
  const staging = await makeStaging(design);
  await fill(staging, { 'HANDOFF.md': 'new' });
  await swapIntoPlace(design, staging);
  assert.equal(await bundleText(design), 'new');
  assert.deepEqual(await readdir(path.join(design, 'handoff')), ['HANDOFF.md']);
  assert.deepEqual(await chamberEntries(design), []);
});

test('a refused move keeps the old bundle in place', async (t) => {
  const tmp = await useTmpRoot(t);
  const design = await tmp.writeDesign('shop', { 'design.json': {} });
  await fill(path.join(design, 'handoff'), { 'HANDOFF.md': 'old' });
  const staging = await makeStaging(design);
  await fill(staging, { 'HANDOFF.md': 'new' });
  const live = path.join(design, 'handoff');
  // The staging can't be moved in (a Windows lock past every retry); the old one can go back after.
  refuseRenames(t, (destination, attempt) => destination === live && attempt <= RENAME_ATTEMPTS);
  await assert.rejects(swapIntoPlace(design, staging), (error: Error) => /busy|close|again/i.test(error.message));
  assert.equal(await bundleText(design), 'old', 'the previous bundle is where it was');
  assert.deepEqual(await chamberEntries(design), [path.basename(staging)], 'only the staging is left, for the next build or recovery to remove');
});

test('a handoff that is a link or a file is never replaced or followed', async (t) => {
  const tmp = await useTmpRoot(t);
  const design = await tmp.writeDesign('shop', { 'design.json': {} });
  const outside = path.join(tmp.root, '..', `outside-${path.basename(tmp.root)}`);
  await mkdir(outside, { recursive: true });
  t.after(async () => (await import('node:fs/promises')).rm(outside, { recursive: true, force: true }));
  await writeFile(path.join(outside, 'keep.txt'), 'theirs');
  await symlink(outside, path.join(design, 'handoff'), 'dir');
  const staging = await makeStaging(design);
  await fill(staging, { 'HANDOFF.md': 'new' });
  await assert.rejects(swapIntoPlace(design, staging), { message: HANDOFF_LINK_SENTENCE });
  assert.deepEqual(await readdir(outside), ['keep.txt']);

  const other = await tmp.writeDesign('page', { 'design.json': {}, handoff: 'a file' });
  const second = await makeStaging(other);
  await fill(second, { 'HANDOFF.md': 'new' });
  await assert.rejects(swapIntoPlace(other, second), { message: HANDOFF_NOT_FOLDER_SENTENCE });
  assert.equal(await readFile(path.join(other, 'handoff'), 'utf8'), 'a file');
});

test('recovery: a whole staging goes into place, else the old bundle goes back; leftovers are removed', async (t) => {
  const tmp = await useTmpRoot(t);
  const design = await tmp.writeDesign('shop', { 'design.json': {} });
  // Restart between the two renames: no handoff/, an old one and a whole staging.
  await fill(path.join(design, '.chamber', 'handoff-old-aaaa'), { 'HANDOFF.md': 'old' });
  await fill(path.join(design, '.chamber', 'handoff-staging-bbbb'), { 'HANDOFF.md': 'new' });
  await fill(path.join(design, '.chamber', 'handoff-staging-cccc'), { 'tokens.json': '{}' });
  await recoverHandoff(design);
  assert.equal(await bundleText(design), 'new');
  assert.deepEqual(await chamberEntries(design), []);

  // Restart before the staging was whole: the old one goes back.
  const second = await tmp.writeDesign('page', { 'design.json': {} });
  await fill(path.join(second, '.chamber', 'handoff-old-dddd'), { 'HANDOFF.md': 'old' });
  await fill(path.join(second, '.chamber', 'handoff-staging-eeee'), { 'tokens.json': '{}' });
  await recoverHandoff(second);
  assert.equal(await bundleText(second), 'old');
  assert.deepEqual(await chamberEntries(second), []);

  // A live bundle wins: leftovers are only removed.
  const third = await tmp.writeDesign('third', { 'design.json': {}, 'handoff/HANDOFF.md': 'live' });
  await fill(path.join(third, '.chamber', 'handoff-staging-ffff'), { 'HANDOFF.md': 'half' });
  await recoverHandoff(third);
  assert.equal(await bundleText(third), 'live');
  assert.deepEqual(await chamberEntries(third), []);
});

const RECORD: HandoffRecord = {
  at: '2026-12-19T10:00:00.000Z',
  projectDirectory: '/work/shop-web',
  sessionId: 'ses_abc123',
  promptSent: true,
  versionId: null,
  files: { 'screens/cart.html': 'a'.repeat(64) },
  bundlePath: '/designs/shop/handoff',
};

test('the record round-trips, and a damaged one reads as no handoff', async (t) => {
  const tmp = await useTmpRoot(t);
  const design = await tmp.writeDesign('shop', { 'design.json': {} });
  assert.equal(await readHandoffRecord(design), null);
  await writeHandoffRecord(design, RECORD);
  assert.deepEqual(await readHandoffRecord(design), RECORD);
  const raw = JSON.parse(await readFile(path.join(design, '.chamber', 'handoff.json'), 'utf8')) as { schema: string };
  assert.equal(raw.schema, HANDOFF_SCHEMA);

  assert.equal(parseHandoffRecord({ schema: HANDOFF_SCHEMA, last: { ...RECORD, files: { '../x': 'a'.repeat(64) } } }), null, 'an unsafe path');
  assert.equal(parseHandoffRecord({ schema: HANDOFF_SCHEMA, last: { ...RECORD, files: { a: 'nothex' } } }), null);
  assert.equal(parseHandoffRecord({ schema: 'other', last: RECORD }), null);
  // promptSent: a record written before the field reads as unknown, never as damaged; a non-boolean is damage.
  const { promptSent: _omitted, ...older } = RECORD;
  assert.equal(parseHandoffRecord({ schema: HANDOFF_SCHEMA, last: older })?.promptSent, null);
  assert.equal(parseHandoffRecord({ schema: HANDOFF_SCHEMA, last: { ...RECORD, promptSent: false } })?.promptSent, false);
  assert.equal(parseHandoffRecord({ schema: HANDOFF_SCHEMA, last: { ...RECORD, promptSent: 'no' } }), null);
  for (const bad of ['/work/a\nb', '/work/\u202eshop', '/work/\u2066x']) {
    assert.equal(parseHandoffRecord({ schema: HANDOFF_SCHEMA, last: { ...RECORD, projectDirectory: bad } }), null, JSON.stringify(bad));
  }
  assert.equal(parseHandoffRecord({ schema: HANDOFF_SCHEMA, last: { ...RECORD, sessionId: 'ses_\u200fx' } }), null, 'a bidi mark in the session id');
  assert.equal(parseHandoffRecord({ schema: HANDOFF_SCHEMA, last: null }), null);
  await writeFile(path.join(design, '.chamber', 'handoff.json'), '{ not json');
  assert.equal(await readHandoffRecord(design), null);
});

test('the record is never written into a deleted design or through a link', async (t) => {
  const tmp = await useTmpRoot(t);
  await assert.rejects(writeHandoffRecord(path.join(tmp.root, 'gone'), RECORD));
  assert.equal(await lstat(path.join(tmp.root, 'gone')).catch(() => null), null, 'not recreated');

  const design = await tmp.writeDesign('shop', { 'design.json': {} });
  await mkdir(path.join(design, '.chamber'));
  const target = path.join(tmp.root, 'elsewhere.json');
  await writeFile(target, 'theirs');
  await symlink(target, path.join(design, '.chamber', 'handoff.json'));
  await assert.rejects(writeHandoffRecord(design, RECORD));
  assert.equal(await readFile(target, 'utf8'), 'theirs');
});

test('handoff sessions follow the record files', async (t) => {
  const tmp = await useTmpRoot(t);
  const design = await tmp.writeDesign('shop', { 'design.json': {} });
  await tmp.writeDesign('page', { 'design.json': {} });
  const sessions = createHandoffSessions({ dir: async (slug) => path.join(tmp.root, slug) });
  let told = 0;
  sessions.subscribe(() => (told += 1));
  await sessions.load(['shop', 'page']);
  assert.equal(sessions.get('shop'), null);
  await writeHandoffRecord(design, RECORD);
  await sessions.load(['shop', 'page']);
  assert.equal(sessions.get('shop'), 'ses_abc123');
  assert.ok(told >= 1);
  sessions.set('page', 'ses_new');
  assert.equal(sessions.get('page'), 'ses_new');
  await sessions.load(['shop']);
  assert.equal(sessions.get('page'), null, 'a design that left the list is forgotten');
});

// QA (WP-I review): the startup pass. Every design folder is recovered; a folder that is not a design
// (`.trash`, `_systems`) and a design folder that is a link out of the root are never walked.
test('startup recovery walks design folders only, and never through a link out of the root', async (t) => {
  const tmp = await useTmpRoot(t);
  const shop = await tmp.writeDesign('shop', { 'design.json': {} });
  await fill(path.join(shop, '.chamber', 'handoff-old-aaaa'), { 'HANDOFF.md': 'old' });
  const cart = await tmp.writeDesign('cart', { 'design.json': {} });
  await fill(path.join(cart, 'handoff'), { 'HANDOFF.md': 'live' });
  await fill(path.join(cart, '.chamber', 'handoff-staging-bbbb'), { 'HANDOFF.md': 'left over' });
  for (const notDesign of ['.trash', '_systems']) await fill(path.join(tmp.root, notDesign, '.chamber', 'handoff-old-cccc'), { 'HANDOFF.md': 'not ours' });
  const outside = path.join(tmp.root, '..', `outside-startup-${path.basename(tmp.root)}`);
  t.after(async () => (await import('node:fs/promises')).rm(outside, { recursive: true, force: true }));
  await fill(path.join(outside, '.chamber', 'handoff-old-dddd'), { 'HANDOFF.md': 'theirs' });
  await symlink(outside, path.join(tmp.root, 'linked'), 'dir');
  const warnings: string[] = [];
  const log = { debug: () => undefined, info: () => undefined, warn: (event: string) => void warnings.push(event), error: () => undefined };
  await recoverAllHandoffs(tmp.root, log as unknown as Parameters<typeof recoverAllHandoffs>[1]);
  assert.equal(await bundleText(shop), 'old', 'the old bundle of an interrupted swap is back');
  assert.equal(await bundleText(cart), 'live');
  assert.deepEqual(await chamberEntries(cart), [], 'a leftover staging is removed');
  for (const notDesign of ['.trash', '_systems']) {
    assert.deepEqual(await readdir(path.join(tmp.root, notDesign, '.chamber')), ['handoff-old-cccc']);
    assert.equal(await lstat(path.join(tmp.root, notDesign, 'handoff')).catch(() => null), null);
  }
  assert.deepEqual(await readdir(path.join(outside, '.chamber')), ['handoff-old-dddd'], 'nothing outside the root is moved or removed');
  assert.equal(await lstat(path.join(outside, 'handoff')).catch(() => null), null);
});

test('a .chamber linked to a folder inside the design is refused: no record and no staging land in the agent files', { skip: process.platform === 'win32' ? 'symlinks need privileges on Windows' : false }, async (t) => {
  const tmp = await useTmpRoot(t);
  const design = await tmp.writeDesign('shop', { 'design.json': {}, 'assets/handoff.json': 'the agent file\n' });
  await symlink(path.join(design, 'assets'), path.join(design, '.chamber'), 'dir');
  await assert.rejects(writeHandoffRecord(design, RECORD), { code: 'invalid' });
  await assert.rejects(makeStaging(design), { code: 'invalid' });
  assert.deepEqual(await readdir(path.join(design, 'assets')), ['handoff.json']);
  assert.equal(await readFile(path.join(design, 'assets', 'handoff.json'), 'utf8'), 'the agent file\n');
});
