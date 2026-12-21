// Recovery after a restart walks only a real `.chamber`: a design's system copy and a design system's snapshot are
// never finished, undone or cleaned through a `.chamber` the agent replaced with a link (to another design's
// `.chamber`, or to a folder outside the designs root), so nothing there is moved or removed.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, readdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';

import { recoverCopy } from '../../../src/service/systems/link.ts';
import { recoverSnapshot } from '../../../src/service/systems/snapshot.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const POSIX_ONLY = process.platform === 'win32' ? { skip: 'symlinks need privileges on Windows' } : {};

const snapshot = async (dir: string): Promise<Record<string, string>> => {
  const out: Record<string, string> = {};
  const walk = async (rel: string): Promise<void> => {
    for (const entry of await readdir(path.join(dir, rel), { withFileTypes: true })) {
      const name = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        out[`${name}/`] = '';
        await walk(name);
      } else out[name] = readFileSync(path.join(dir, name)).toString('base64');
    }
  };
  await walk('');
  return out;
};

describe('recovery and a linked .chamber', POSIX_ONLY, () => {
  for (const to of ['another design', 'outside the root'] as const) {
    test(`a design's system copy, link to ${to}: nothing moved or removed`, async (t) => {
      const tmp = await useTmpRoot(t);
      const design = await tmp.writeDesign('designs/demo', { 'index.html': '<p>x</p>' });
      const victim = to === 'another design' ? path.join(await tmp.writeDesign('designs/other', { 'index.html': '<p>y</p>' }), '.chamber') : tmp.at('outside/.chamber');
      for (const name of ['system-removed-aaaa', 'system-replaced-bbbb', 'system-incoming-cccc']) {
        await mkdir(path.join(victim, name), { recursive: true });
        await writeFile(path.join(victim, name, 'COPY.json'), `{"theirs": "${name}"}\n`);
      }
      await symlink(victim, path.join(design, '.chamber'), 'dir');
      const before = await snapshot(victim);
      await recoverCopy(design);
      assert.deepEqual(await snapshot(victim), before);
      assert.deepEqual((await readdir(design)).sort(), ['.chamber', 'index.html'], 'no system/ taken from the link');
    });

    test(`a design system's snapshot, link to ${to}: nothing moved or removed`, async (t) => {
      const tmp = await useTmpRoot(t);
      const system = await tmp.writeDesign('designs/_systems/acme', { 'system.json': '{}\n' });
      const victim = to === 'another design' ? path.join(await tmp.writeDesign('designs/_systems/other', { 'system.json': '{}\n' }), '.chamber') : tmp.at('outside/.chamber');
      for (const name of ['snapshot-replaced-bbbb', 'snapshot-incoming-cccc']) {
        await mkdir(path.join(victim, name), { recursive: true });
        await writeFile(path.join(victim, name, 'SNAPSHOT.json'), `{"theirs": "${name}"}\n`);
      }
      await symlink(victim, path.join(system, '.chamber'), 'dir');
      const before = await snapshot(victim);
      await recoverSnapshot(system);
      assert.deepEqual(await snapshot(victim), before);
      assert.deepEqual((await readdir(system)).sort(), ['.chamber', 'system.json'], 'no snapshot/ taken from the link');
    });
  }
});
