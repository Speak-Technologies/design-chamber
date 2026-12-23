// The window's locale and date order from view.json beside settings.json (src/service/data/date-order.ts). The folder
// that holds it may be reached through a link on the way: Fedora Silverblue's /home is a link to /var/home, and Windows'
// TEMP can be an 8.3 short name (C:\Users\RUNNER~1\…). That folder is the service's own, so it is followed; view.json
// itself being a link is still refused (CI on Windows, PR 4: the locale was dropped, so slash dates ignored it).
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { readWindowLocale, windowDateOrder } from '../../../src/service/data/date-order.ts';

const scratch = async (t: TestContext): Promise<string> => {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'dc-date-order-')));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};

test('view.json in a settings folder reached through a linked folder is read: its locale and date order count', async (t) => {
  const dir = await scratch(t);
  const real = path.join(dir, 'real-settings');
  await mkdir(real);
  await writeFile(path.join(real, 'view.json'), JSON.stringify({ v: 1, locale: 'en-GB' }));
  const linked = path.join(dir, 'linked-settings');
  await symlink(real, linked, 'junction');
  assert.equal(await readWindowLocale(path.join(real, 'view.json')), 'en-GB');
  assert.equal(await readWindowLocale(path.join(linked, 'view.json')), 'en-GB');
  assert.equal(await windowDateOrder(path.join(linked, 'view.json')), 'dmy');
});

test('view.json that is itself a link is not read, and a missing folder or file gives no locale', async (t) => {
  const dir = await scratch(t);
  const elsewhere = path.join(dir, 'elsewhere.json');
  await writeFile(elsewhere, JSON.stringify({ v: 1, locale: 'en-GB' }));
  const settings = path.join(dir, 'settings');
  await mkdir(settings);
  try {
    await symlink(elsewhere, path.join(settings, 'view.json'), 'file');
  } catch (error) {
    // Windows without the right to make file links: nothing to check here.
    if ((error as NodeJS.ErrnoException).code === 'EPERM') return t.skip('no right to make a file link here');
    throw error;
  }
  assert.equal(await readWindowLocale(path.join(settings, 'view.json')), null);
  assert.equal(await readWindowLocale(path.join(dir, 'no-such-folder', 'view.json')), null);
  assert.equal(await readWindowLocale(path.join(dir, 'view.json')), null);
  assert.equal(await readWindowLocale(null), null);
});
