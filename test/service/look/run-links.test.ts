// A look removes only its own run folder: when the agent swaps the item's `.chamber` for a link while the look is
// going (to another design's `.chamber`, or to a folder outside the designs root), a stopped run or a run that
// drew nothing removes nothing through it. A normal run folder is still removed.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, readdir, rename, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';

import { finishRun, LookInterrupted, openSpace } from '../../../src/service/look/run.ts';
import type { RenderOutcome } from '../../../src/service/check/render.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const POSIX_ONLY = process.platform === 'win32' ? { skip: 'symlinks need privileges on Windows' } : {};
const NOW = new Date('2026-12-01T10:00:00.000Z');
const OUTCOME: RenderOutcome = { artboards: [], findings: [], notRendered: 0, stoppedBy: null, unavailable: false };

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

describe('a look and a .chamber swapped for a link', POSIX_ONLY, () => {
  for (const to of ['another design', 'outside the root'] as const) {
    for (const how of ['stopped', 'drew nothing'] as const) {
      test(`link to ${to}, a run that ${how}: nothing removed through it`, async (t) => {
        const tmp = await useTmpRoot(t);
        const dir = await tmp.writeDesign('designs/demo', { 'index.html': '<p>x</p>' });
        const victim = to === 'another design' ? path.join(await tmp.writeDesign('designs/other', { 'index.html': '<p>y</p>' }), '.chamber') : tmp.at('outside/.chamber');
        const space = await openSpace(dir, NOW, "This design's");
        await mkdir(path.join(victim, 'look', space.runId), { recursive: true });
        await writeFile(path.join(victim, 'look', space.runId, 'their.png'), 'their picture');
        await rename(path.join(dir, '.chamber'), path.join(dir, 'chamber-moved-aside'));
        await symlink(victim, path.join(dir, '.chamber'), 'dir');
        const before = await snapshot(victim);

        const run = finishRun({
          dir,
          owner: "This design's",
          space,
          outcome: how === 'stopped' ? { ...OUTCOME, stoppedBy: 'aborted' } : OUTCOME,
          notPictured: 0,
          runMs: 1000,
          nowMs: NOW.getTime(),
        });
        if (how === 'stopped') await assert.rejects(run, LookInterrupted);
        else await run;
        assert.deepEqual(await snapshot(victim), before);
      });
    }
  }
});

describe('a look in a normal design', () => {
  test('a run that drew nothing still removes its own folder', async (t) => {
    const tmp = await useTmpRoot(t);
    const dir = await tmp.writeDesign('designs/demo', { 'index.html': '<p>x</p>' });
    const space = await openSpace(dir, NOW, "This design's");
    await finishRun({ dir, owner: "This design's", space, outcome: OUTCOME, notPictured: 0, runMs: 1000, nowMs: NOW.getTime() });
    assert.deepEqual(await readdir(path.join(dir, '.chamber', 'look')), []);
    const stopped = await openSpace(dir, NOW, "This design's");
    await assert.rejects(finishRun({ dir, owner: "This design's", space: stopped, outcome: { ...OUTCOME, stoppedBy: 'aborted' }, notPictured: 0, runMs: 1000, nowMs: NOW.getTime() }), LookInterrupted);
    assert.deepEqual(await readdir(path.join(dir, '.chamber', 'look')), []);
  });
});
