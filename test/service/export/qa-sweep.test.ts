// QA (Group A review): the stale-staging sweep deletes folders in the user's export folder, so each
// half of its name rule needs a test that can fail. `delivery.test.ts` only has a decoy that breaks
// both halves at once; dropping either `startsWith('.dc-export-')` or `endsWith('.tmp')` alone left
// it green. These decoys break one half each.

import assert from 'node:assert/strict';
import { mkdir, readdir, symlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { STAGING_STALE_MS, sweepStaging } from '../../../src/service/export/deliver.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

test('the sweep leaves old folders that only look half like staging, and never follows a link', async (t) => {
  const tmp = await useTmpRoot(t);
  const past = (Date.now() - STAGING_STALE_MS - 60_000) / 1000;
  const ours = path.join(tmp.root, '.dc-export-0123456789abcdef.tmp');
  // The user's own folders: the right prefix without the suffix, and the suffix without the prefix.
  const prefixOnly = path.join(tmp.root, '.dc-export-notes');
  const suffixOnly = path.join(tmp.root, 'old-work.tmp');
  const outside = path.join(tmp.root, 'outside');
  for (const dir of [ours, prefixOnly, suffixOnly, outside]) {
    await mkdir(dir);
    await writeFile(path.join(dir, 'keep.txt'), 'x');
    await utimes(dir, past, past);
  }
  // A link with a staging name, pointing at a folder that is not ours.
  const link = path.join(tmp.root, '.dc-export-ffffffffffffffff.tmp');
  const linked = process.platform !== 'win32';
  if (linked) await symlink(outside, link, 'dir');

  assert.equal(await sweepStaging(tmp.root), 1);
  const left = (await readdir(tmp.root)).sort();
  assert.deepEqual(left, [...(linked ? ['.dc-export-ffffffffffffffff.tmp'] : []), '.dc-export-notes', 'old-work.tmp', 'outside'].sort());
  assert.deepEqual(await readdir(outside), ['keep.txt'], 'the folder behind the link is untouched');
});
