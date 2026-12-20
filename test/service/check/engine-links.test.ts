// A check run removes only what it made: when the agent swaps the design's `.chamber` (or `.chamber/check`) for a
// link while the run is going, the interrupt, the orphan cleanup and the empty-run removal delete nothing through
// it, whether it points at another design's `.chamber` or at a folder outside the designs root.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, readdir, rename, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';

import { CheckInterrupted, openCheckRun, runCheck } from '../../../src/service/check/engine.ts';
import { cleanupRuns } from '../../../src/service/check/output.ts';
import type { PlannedArtboard } from '../../../src/service/check/render.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';

const POSIX_ONLY = process.platform === 'win32' ? { skip: 'symlinks need privileges on Windows' } : {};
const GOOD = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Home</title></head><body><p>Hi</p></body></html>';
const NOW = new Date('2026-11-08T10:15:00.000Z');
const PNG = Buffer.from('not really a png');

const designJson = (kind: 'canvas' | 'page'): object => ({
  version: 1,
  kind,
  title: 'Demo',
  created: '2026-11-01T10:00:00.000Z',
  updated: '2026-11-01T10:00:00.000Z',
  viewports: [{ id: 'laptop', label: 'Laptop', width: 1280, height: 800 }],
  screens: kind === 'canvas' ? [{ id: 'home', title: 'home', file: 'screens/home.html' }] : [],
  designSystem: { confirmed: false },
});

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

const art = { screen: 'home', viewport: { id: 'laptop', label: 'Laptop', width: 1280, height: 800 } } as unknown as PlannedArtboard; // Safe: savePng reads only screen and viewport.id.

type Target = 'another design' | 'outside the root';

/** A design, and a victim `.chamber` (another design's, or a folder outside the root) holding what a run of `runId` would touch. */
const setup = async (tmp: TmpRoot, kind: 'canvas' | 'page', to: Target): Promise<{ dir: string; victim: string; plant: (runId: string) => Promise<void>; swap: () => Promise<void> }> => {
  const dir = await tmp.writeDesign('designs/demo', kind === 'canvas' ? { 'design.json': designJson(kind), 'screens/home.html': GOOD } : { 'design.json': designJson(kind), 'index.html': GOOD });
  const victim = to === 'another design' ? path.join(await tmp.writeDesign('designs/other', { 'design.json': designJson('page'), 'index.html': GOOD }), '.chamber') : tmp.at('outside/.chamber');
  await mkdir(path.join(victim, 'check', 'r-20200101000000-aaaaaa'), { recursive: true });
  await writeFile(path.join(victim, 'check', 'r-20200101000000-aaaaaa', 'old.png'), 'old run');
  await writeFile(path.join(victim, 'check.json'), '{"theirs": true}\n');
  return {
    dir,
    victim,
    // The victim holds a folder and a picture named like this run's, so a removal through the link would hit them.
    plant: async (runId) => {
      await mkdir(path.join(victim, 'check', runId), { recursive: true });
      await writeFile(path.join(victim, 'check', runId, 'home@laptop.png'), 'their picture');
      await writeFile(path.join(victim, 'check', runId, 'notes.txt'), 'their notes');
    },
    swap: async () => {
      await rename(path.join(dir, '.chamber'), path.join(dir, 'chamber-moved-aside')).catch((error: unknown) => {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      });
      await symlink(victim, path.join(dir, '.chamber'), 'dir');
    },
  };
};

describe('a check run and a .chamber swapped for a link', POSIX_ONLY, () => {
  for (const kind of ['page', 'canvas'] as const) {
    for (const to of ['another design', 'outside the root'] as const) {
      test(`${kind}, link to ${to}: finish removes no orphan and no empty run through it`, async (t) => {
        const tmp = await useTmpRoot(t);
        const { dir, victim, plant, swap } = await setup(tmp, kind, to);
        const space = await openCheckRun(dir, { now: () => NOW, platform: process.platform, tmpdir: os.tmpdir(), withRunDir: true });
        t.after(() => space.close());
        await space.savePng(art, 1, 1, PNG);
        await plant(space.runId);
        await swap();
        const before = await snapshot(victim);
        await space.finish([], NOW.getTime() + 365 * 24 * 3600 * 1000);
        assert.deepEqual(await snapshot(victim), before, 'nothing removed through the link');
      });

      test(`${kind}, link to ${to}: an interrupt removes nothing through it`, async (t) => {
        const tmp = await useTmpRoot(t);
        const { dir, victim, plant, swap } = await setup(tmp, kind, to);
        const space = await openCheckRun(dir, { now: () => NOW, platform: process.platform, tmpdir: os.tmpdir(), withRunDir: true });
        t.after(() => space.close());
        await plant(space.runId);
        await swap();
        const before = await snapshot(victim);
        await assert.rejects(space.checkAborted(true), CheckInterrupted);
        assert.deepEqual(await snapshot(victim), before);
      });

      test(`${kind}, link to ${to}: a run stopped mid-render removes nothing through it`, async (t) => {
        const tmp = await useTmpRoot(t);
        const { dir, victim, plant, swap } = await setup(tmp, kind, to);
        const controller = new AbortController();
        let before: Record<string, string> = {};
        await assert.rejects(
          runCheck({
            designDir: dir,
            slug: 'demo',
            tool: 'cli',
            browserPath: '/never-started',
            probeSource: '',
            platform: process.platform,
            isRoot: false,
            now: () => NOW,
            signal: controller.signal,
            render: async (deps) => {
              const planned = deps.plan[0];
              assert.ok(planned !== undefined);
              const rel = await deps.savePng(planned, 1, 1, PNG);
              await plant(rel.split('/')[2] ?? '');
              await swap();
              before = await snapshot(victim);
              controller.abort();
              return { artboards: [], findings: [], notRendered: 1, stoppedBy: 'aborted', unavailable: false };
            },
          }),
          CheckInterrupted,
        );
        assert.deepEqual(await snapshot(victim), before);
      });
    }
  }

  test('cleanupRuns follows no link at .chamber or .chamber/check', async (t) => {
    const tmp = await useTmpRoot(t);
    const { dir, victim, swap } = await setup(tmp, 'page', 'another design');
    await swap();
    const before = await snapshot(victim);
    assert.deepEqual(await cleanupRuns(dir, new Set(), NOW.getTime() + 365 * 24 * 3600 * 1000, 0), []);
    assert.deepEqual(await snapshot(victim), before);
  });
});

describe('a check run in a normal design', () => {
  test('finish still drops an orphan and an empty run, and an interrupt still removes the run folder', async (t) => {
    const tmp = await useTmpRoot(t);
    const dir = await tmp.writeDesign('designs/demo', { 'design.json': designJson('page'), 'index.html': GOOD });
    const space = await openCheckRun(dir, { now: () => NOW, platform: process.platform, tmpdir: os.tmpdir(), withRunDir: true });
    t.after(() => space.close());
    await space.savePng(art, 1, 1, PNG);
    await space.finish([], NOW.getTime());
    assert.deepEqual(await readdir(path.join(dir, '.chamber', 'check')), [], 'the orphan and its empty run are gone');

    const kept = await openCheckRun(dir, { now: () => NOW, platform: process.platform, tmpdir: os.tmpdir(), withRunDir: true });
    t.after(() => kept.close());
    const rel = await kept.savePng(art, 1, 1, PNG);
    const orphan = await kept.savePicture('extra.png', PNG);
    await kept.finish([rel], NOW.getTime());
    assert.deepEqual(await readdir(path.join(dir, '.chamber', 'check', kept.runId)), ['home@laptop.png'], 'the named picture stays, the orphan goes');
    assert.equal(path.basename(orphan), 'extra.png');

    const stopped = await openCheckRun(dir, { now: () => NOW, platform: process.platform, tmpdir: os.tmpdir(), withRunDir: true });
    t.after(() => stopped.close());
    await assert.rejects(stopped.checkAborted(true), CheckInterrupted);
    assert.deepEqual((await readdir(path.join(dir, '.chamber', 'check'))).sort(), [kept.runId]);
  });
});
