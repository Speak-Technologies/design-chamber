// The startup sweep of capture leftovers (KI-48; documentation/specs/phase-3-technical.md §13): a
// capture cut off by the service stopping leaves its browser profile (`dc-capture-*`, the OS temp
// folder or the design's `.chamber/`) and its staging folder (`.chamber/capture-*`). At start, the
// old ones are removed on every platform; fresh ones, other names, files and links are kept.

import assert from 'node:assert/strict';
import { mkdir, readdir, symlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { sweepCaptureLeftovers } from '../../../src/service/capture/run.ts';
import { createRouter } from '../../../src/service/http.ts';
import { registerCaptureRoutes, ensureCapture } from '../../../src/service/routes/capture.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const HOURS_AGO = new Date(Date.now() - 2 * 60 * 60_000);

/** A folder with one file in it, made old unless `fresh`. */
const plant = async (dir: string, fresh = false): Promise<void> => {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'Cookies'), 'x');
  if (!fresh) await utimes(dir, HOURS_AGO, HOURS_AGO);
};

const names = async (dir: string): Promise<string[]> => (await readdir(dir)).sort();

test('old capture leftovers go; fresh ones, other names, files and links stay', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-sweep-root-');
  const temp = await useTmpRoot(t, 'dc-sweep-temp-');
  const outside = await useTmpRoot(t, 'dc-sweep-outside-');
  const chamber = path.join(tmp.root, 'd', '.chamber');
  await tmp.writeDesign('d', { 'design.json': { version: 1, kind: 'page', title: 'D' } });
  // In the design's .chamber (Linux profile, staging everywhere).
  await plant(path.join(chamber, 'dc-capture-Ab12Cd'));
  await plant(path.join(chamber, 'capture-xY9z0Q'));
  await plant(path.join(chamber, 'capture-fresh1'), true);
  await plant(path.join(chamber, 'dc-capture-e2e-Ab12Cd')); // another tool's name: not a capture's
  await plant(path.join(chamber, 'capture-toolong1'));
  await plant(path.join(chamber, 'dc-check-Ab12Cd')); // the check's own: not swept here
  await writeFile(path.join(chamber, 'capture-file01'), 'a file, not a folder');
  await utimes(path.join(chamber, 'capture-file01'), HOURS_AGO, HOURS_AGO);
  // In the OS temp folder (Windows and macOS profile).
  await plant(path.join(temp.root, 'dc-capture-Zz99yY'));
  await plant(path.join(temp.root, 'dc-capture-new000'), true);
  await plant(path.join(temp.root, 'capture-xY9z0Q')); // staging is never in the temp folder
  // A design whose .chamber is a link out of the designs folder: never swept.
  await plant(path.join(outside.root, 'capture-aaaaaa'));
  await mkdir(path.join(tmp.root, 'linked'));
  await symlink(outside.root, path.join(tmp.root, 'linked', '.chamber'), process.platform === 'win32' ? 'junction' : 'dir');

  await sweepCaptureLeftovers({ root: tmp.root, tmpdir: temp.root });

  assert.deepEqual(await names(chamber), ['capture-file01', 'capture-fresh1', 'capture-toolong1', 'dc-capture-e2e-Ab12Cd', 'dc-check-Ab12Cd']);
  assert.deepEqual(await names(temp.root), ['capture-xY9z0Q', 'dc-capture-new000']);
  assert.deepEqual(await names(outside.root), ['capture-aaaaaa']);
});

test('a missing designs folder or temp folder is not an error', async () => {
  await sweepCaptureLeftovers({ root: path.join('/nonexistent', 'dc-sweep-none'), tmpdir: path.join('/nonexistent', 'dc-sweep-temp') });
});

test('registering the capture routes sweeps at start', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-sweep-start-');
  const temp = await useTmpRoot(t, 'dc-sweep-start-temp-');
  await tmp.writeDesign('d', { 'design.json': { version: 1, kind: 'page', title: 'D' } });
  await plant(path.join(tmp.root, 'd', '.chamber', 'capture-xY9z0Q'));
  await plant(path.join(temp.root, 'dc-capture-Zz99yY'));
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  ensureCapture(ctx, { tmpdir: () => temp.root, browserPath: () => null });
  registerCaptureRoutes(createRouter({ token: 'sweep-token-0123456789', log: ctx.log }), ctx);
  for (let i = 0; i < 50 && ((await names(path.join(tmp.root, 'd', '.chamber'))).length > 0 || (await names(temp.root)).length > 0); i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(await names(path.join(tmp.root, 'd', '.chamber')), []);
  assert.deepEqual(await names(temp.root), []);
});
