// WP-A2a: where an export lands (src/service/export/deliver.ts): staging, unique names, fallback, sweep.

import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import type { SettingsFile } from '../../../src/shared/types.ts';
import type { SettingsStore } from '../../../src/service/context.ts';
import { openDelivery, STAGING_STALE_MS, sweepStaging } from '../../../src/service/export/deliver.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const settingsFor = (root: string): SettingsStore => {
  const file: SettingsFile = { version: 1, root };
  return {
    root: () => root,
    defaultRoot: () => root,
    read: () => file,
    update: async () => file,
    onRootChange: () => () => undefined,
  };
};

test('a staged file moves in under its name, then " (2)", and only issued paths are revealable', async (t) => {
  const tmp = await useTmpRoot(t);
  const out = path.join(tmp.root, 'out');
  await mkdir(out);
  await writeFile(path.join(out, 'shop.png'), 'already here');
  const issued: string[] = [];
  const delivery = await openDelivery({ settings: settingsFor(tmp.root), downloadsDir: () => out, reserved: new Set(), issue: (file) => issued.push(file) });
  assert.equal(delivery.dir, out);
  assert.equal(delivery.note, null);
  const staged = await delivery.staged('a0.png');
  assert.equal(path.dirname(path.dirname(staged)), out);
  assert.match(path.basename(path.dirname(staged)), /^\.dc-export-[0-9a-f]{16}\.tmp$/);
  await writeFile(staged, 'new picture');
  const placed = await delivery.place(staged, 'shop.png');
  assert.equal(placed, path.join(out, 'shop (2).png'));
  assert.equal(await readFile(path.join(out, 'shop.png'), 'utf8'), 'already here', 'never replaces a file');
  assert.equal(await readFile(placed, 'utf8'), 'new picture');
  assert.deepEqual(issued, [placed]);
  await delivery.cleanup();
  await delivery.cleanup();
  assert.deepEqual((await readdir(out)).sort(), ['shop (2).png', 'shop.png'], 'staging is gone');
});

test('staged and placed names cannot leave their folders', async (t) => {
  const tmp = await useTmpRoot(t);
  const out = path.join(tmp.root, 'out');
  const delivery = await openDelivery({ settings: settingsFor(tmp.root), downloadsDir: () => out, reserved: new Set(), issue: () => undefined });
  t.after(() => delivery.cleanup());
  for (const name of ['../x.png', '..', 'a/b.png', 'a\\b.png', '.hidden', '']) await assert.rejects(delivery.staged(name), name);
  const staged = await delivery.staged('a.png');
  await writeFile(staged, 'x');
  for (const name of ['../escape.png', 'sub/x.png', 'sub\\x.png', '.dotted.png']) await assert.rejects(delivery.place(staged, name), name);
  assert.deepEqual(await readdir(tmp.root).then((names) => names.filter((name) => name.endsWith('.png'))), []);
});

test('a cancelled delivery leaves nothing in the export folder', async (t) => {
  const tmp = await useTmpRoot(t);
  const out = path.join(tmp.root, 'out');
  const delivery = await openDelivery({ settings: settingsFor(tmp.root), downloadsDir: () => out, reserved: new Set(), issue: () => undefined });
  await writeFile(await delivery.staged('a.png'), 'half');
  await delivery.cleanup();
  assert.deepEqual(await readdir(out), []);
});

test('an unwritable export folder falls back to <root>/.exports with a note', { skip: process.platform === 'win32' || process.getuid?.() === 0 ? 'permissions are not enforced here' : false }, async (t) => {
  const tmp = await useTmpRoot(t);
  const out = path.join(tmp.root, 'locked');
  await mkdir(out, { mode: 0o500 });
  const delivery = await openDelivery({ settings: settingsFor(tmp.root), downloadsDir: () => out, reserved: new Set(), issue: () => undefined });
  t.after(() => delivery.cleanup());
  assert.equal(delivery.dir, path.join(tmp.root, '.exports'));
  assert.match(delivery.note ?? '', /couldn't be written, so the export was saved in/);
});

test('the sweep removes only our staging folders older than an hour', async (t) => {
  const tmp = await useTmpRoot(t);
  const old = path.join(tmp.root, '.dc-export-0123456789abcdef.tmp');
  const fresh = path.join(tmp.root, '.dc-export-fedcba9876543210.tmp');
  const theirs = path.join(tmp.root, 'dc-export-not-ours');
  for (const dir of [old, fresh, theirs]) await mkdir(dir);
  await writeFile(path.join(old, 'a.png'), 'x');
  const past = (Date.now() - STAGING_STALE_MS - 60_000) / 1000;
  await utimes(old, past, past);
  await utimes(theirs, past, past);
  assert.equal(await sweepStaging(tmp.root), 1);
  assert.deepEqual((await readdir(tmp.root)).sort(), ['.dc-export-fedcba9876543210.tmp', 'dc-export-not-ours']);
  assert.equal(await sweepStaging(path.join(tmp.root, 'missing')), 0);
});
