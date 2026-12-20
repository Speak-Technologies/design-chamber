// Where a look writes (documentation/specs/phase-4-agent-playbook.md C.3, C.4): only `<design>/.chamber/look/<run>/`,
// a linked `.chamber` or `.chamber/look` refused, names it made itself only, temp file then rename, old runs pruned
// (the three newest and any younger than CHECK_RUN_KEEP_MS stay), and the watcher stays silent.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { FSWatcher } from 'node:fs';
import { mkdir, readdir, readFile, symlink, utimes } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { createChangeHub } from '../../../src/service/changes.ts';
import { cleanupLookRuns, CheckOutputError, createLookRunDir, ensureLookDir, newRunId, writeLookPng } from '../../../src/service/check/output.ts';
import { createLogger, type SettingsStore } from '../../../src/service/context.ts';
import { startWatcher } from '../../../src/service/watch.ts';
import { CHECK_RUN_KEEP_MS, LOOK_RUNS_KEPT } from '../../../src/shared/limits.ts';
import type { ChangeEvent } from '../../../src/shared/types.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

const linkOrSkip = async (t: TestContext, target: string, at: string): Promise<boolean> => {
  try {
    await symlink(target, at, 'dir');
    return true;
  } catch (error) {
    t.skip(`symlinks are not available here (${(error as NodeJS.ErrnoException).code ?? 'unknown'})`);
    return false;
  }
};

test('a picture is written inside .chamber/look/<run>/ and nowhere else', async (t) => {
  const tmp = await useTmpRoot(t);
  const dir = await tmp.writeDesign('demo', { 'index.html': '<p>x</p>' });
  const runId = newRunId(new Date('2026-12-01T10:00:00Z'));
  const runDir = await createLookRunDir(dir, runId);
  const written = await writeLookPng(dir, runId, 'home-laptop-t1.png', PNG);
  assert.equal(written, path.join(runDir, 'home-laptop-t1.png'));
  assert.deepEqual(await readFile(written), PNG);
  assert.deepEqual(await readdir(runDir), ['home-laptop-t1.png'], 'no temp file left behind');
  assert.deepEqual((await readdir(path.join(dir, '.chamber'))).sort(), ['look'], 'no check.json, no check folder');
});

test('names the look did not make are refused before anything is written', async (t) => {
  const tmp = await useTmpRoot(t);
  const dir = await tmp.writeDesign('demo', { 'index.html': '<p>x</p>' });
  const runId = newRunId(new Date());
  await createLookRunDir(dir, runId);
  for (const name of ['../x.png', 'Home.png', 'home.svg', '.png', 'a/b.png', 'a\\b.png', 'con.png\0']) {
    await assert.rejects(writeLookPng(dir, runId, name, PNG), CheckOutputError, name);
  }
  await assert.rejects(writeLookPng(dir, '../r-20261201100000-abcdef', 'a.png', PNG), CheckOutputError);
  await assert.rejects(createLookRunDir(dir, 'r-1/../../x'), CheckOutputError);
});

test('a linked .chamber/look is refused and nothing is written through it', async (t) => {
  const tmp = await useTmpRoot(t);
  const dir = await tmp.writeDesign('demo', { 'index.html': '<p>x</p>' });
  const outside = tmp.at('outside');
  await mkdir(outside);
  await mkdir(path.join(dir, '.chamber'));
  if (!(await linkOrSkip(t, outside, path.join(dir, '.chamber', 'look')))) return;
  await assert.rejects(ensureLookDir(dir), {
    name: 'CheckOutputError',
    message: "This design's .chamber/look entry is not a normal folder, so Design Chamber cannot save pictures there. Remove it and run the look again.",
  });
  await assert.rejects(createLookRunDir(dir, newRunId(new Date())), CheckOutputError);
  assert.deepEqual(await readdir(outside), []);
});

test('a linked .chamber is refused too, and a plain file in its place', async (t) => {
  const tmp = await useTmpRoot(t);
  const linked = await tmp.writeDesign('linked', { 'index.html': '<p>x</p>' });
  const outside = tmp.at('outside');
  await mkdir(outside);
  if (!(await linkOrSkip(t, outside, path.join(linked, '.chamber')))) return;
  await assert.rejects(ensureLookDir(linked), /\.chamber entry is not a normal folder/);
  assert.deepEqual(await readdir(outside), []);
  const filed = await tmp.writeDesign('filed', { 'index.html': '<p>x</p>', '.chamber/look': 'a file' });
  await assert.rejects(ensureLookDir(filed), /\.chamber\/look entry is not a normal folder/);
});

test(`pruning keeps the ${LOOK_RUNS_KEPT} newest runs and any younger than the keep time, and touches nothing else`, async (t) => {
  const tmp = await useTmpRoot(t);
  const dir = await tmp.writeDesign('demo', { 'index.html': '<p>x</p>' });
  const now = Date.parse('2026-12-10T12:00:00Z');
  const old = new Date(now - CHECK_RUN_KEEP_MS - 60_000);
  const ids: string[] = [];
  for (let day = 1; day <= 6; day += 1) {
    const id = `r-202612${String(day).padStart(2, '0')}100000-aaaaa${day}`;
    ids.push(id);
    await createLookRunDir(dir, id);
    await writeLookPng(dir, id, 'page-laptop.png', PNG);
    // Day 2 is young by its folder time; the rest are old.
    if (day !== 2) await utimes(path.join(dir, '.chamber', 'look', id), old, old);
  }
  // A folder that is not a run, old enough to go if it were one: only the run-id filter keeps it.
  await mkdir(path.join(dir, '.chamber', 'look', 'notes'));
  await utimes(path.join(dir, '.chamber', 'look', 'notes'), old, old);
  const removed = await cleanupLookRuns(dir, new Set(), now, LOOK_RUNS_KEPT);
  assert.deepEqual(removed.sort(), [ids[0], ids[2]].sort());
  assert.deepEqual((await readdir(path.join(dir, '.chamber', 'look'))).sort(), [ids[1], ids[3], ids[4], ids[5], 'notes'].sort());
  // With nothing kept by count, only the young one and the named one stay.
  const again = await cleanupLookRuns(dir, new Set([ids[3] ?? '']), now, 0);
  assert.deepEqual(again.sort(), [ids[4], ids[5]].sort());
});

// ---- the watcher ----

const fakeWatch = (): { emit(filename: string): void; watchImpl: typeof import('node:fs').watch } => {
  let listener: ((event: string, filename: string | null) => void) | null = null;
  return {
    emit: (filename) => listener?.('change', filename),
    watchImpl: ((_root: string, _options: unknown, handler: (event: string, filename: string | null) => void) => {
      listener = handler;
      return { on: () => undefined, close: () => undefined } as unknown as FSWatcher;
    }) as unknown as typeof import('node:fs').watch,
  };
};

test('a look run raises no change event, on the watch path or the poll', async (t) => {
  const tmp = await useTmpRoot(t);
  const dir = await tmp.writeDesign('demo', { 'design.json': { version: 1, kind: 'page' }, 'index.html': '<p>x</p>' });
  const hub = createChangeHub(randomUUID());
  const events: ChangeEvent[] = [];
  hub.subscribe((event) => events.push(event));
  const settings: SettingsStore = {
    root: () => tmp.root,
    defaultRoot: () => tmp.root,
    read: () => ({ version: 1, root: tmp.root }),
    async update() {
      throw new Error('unused');
    },
    onRootChange: () => () => undefined,
  };
  const fs = fakeWatch();
  const watcher = startWatcher({ settings, hub, log: createLogger(() => undefined), debounceMs: 30, pollMs: 80, watchImpl: fs.watchImpl });
  t.after(() => watcher.stop());
  await watcher.ready;

  const runId = newRunId(new Date());
  await createLookRunDir(dir, runId);
  for (const name of ['page-laptop-t1.png', 'page-laptop-t2.png', 'wall.png']) {
    await writeLookPng(dir, runId, name, PNG);
    fs.emit(['demo', '.chamber', 'look', runId, name].join(path.sep));
  }
  await cleanupLookRuns(dir, new Set([runId]), Date.now(), LOOK_RUNS_KEPT);
  // Several poll rounds pass: nothing a look writes is a design change or a check.
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.deepEqual(events, []);
});
