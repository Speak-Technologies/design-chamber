// The watcher's echo filter (Phase 2 technical design §2.6, E10): a file event whose current
// bytes equal the last bytes the service itself wrote there is the echo of a hand edit and is
// dropped; anything else is the agent's and is shown. No consumption and no time limit, so a
// doubled Windows event and the poll backstop seeing it later both still read as the echo.

import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import type { FSWatcher } from 'node:fs';
import { mkdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { test, type TestContext } from 'node:test';

import { createChangeHub } from '../../../src/service/changes.ts';
import type { Logger, SelfWrites, SettingsStore } from '../../../src/service/context.ts';
import { createSelfWrites } from '../../../src/service/self-writes.ts';
import { startWatcher, type Watcher, type WatcherOptions } from '../../../src/service/watch.ts';
import type { ChangeEvent } from '../../../src/shared/types.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const DEBOUNCE_MS = 30;

type Rig = {
  tmp: TmpRoot;
  events: ChangeEvent[];
  watcher: Watcher;
  selfWrites: SelfWrites;
  /** Deliver one fs.watch event for a root-relative name (what the platform would report). */
  fire(name: string): void;
  /** Events for `slug` emitted after `mark`, once the debounce has flushed. */
  settle(mark: number): Promise<ChangeEvent[]>;
  /** The service's own write: record the bytes, then write them (as the pipeline does). */
  userWrite(rel: string, text: string): Promise<void>;
};

/**
 * A watcher whose fs.watch only reports what the test fires (so a doubled event and a late poll
 * are deterministic) and whose poll timer never runs on its own (`pollNow` drives it).
 */
const setup = async (t: TestContext, settle?: (rig: () => Rig) => WatcherOptions['settle'], tellsHistory = false): Promise<Rig> => {
  const tmp = await useTmpRoot(t);
  await tmp.writeDesign('art', { 'index.html': '<h1>one</h1>', 'design.json': '{"version":1,"kind":"page","title":"A"}\n', 'DESIGN.md': '# notes' });
  // A whole millisecond, so a test can set the time back exactly. Leave its change time clearly before the
  // watch's start and off a whole second, which a coarse clock reports and the watcher never treats as history.
  const index = tmp.at('art/index.html');
  do await utimes(index, new Date(), new Date());
  while ((await stat(index)).ctimeMs % 1000 === 0);
  await sleep(5);
  const log: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };
  const hub = createChangeHub(randomUUID());
  const events: ChangeEvent[] = [];
  hub.subscribe((event) => events.push(event));
  const settings: SettingsStore = {
    root: () => tmp.root,
    defaultRoot: () => tmp.root,
    read: () => ({ version: 1, root: tmp.root }),
    async update() {
      throw new Error('not used');
    },
    onRootChange: () => () => undefined,
  };
  let listener: ((event: string, filename: string | null) => void) | null = null;
  const fake = { close() {}, on: () => fake, once: () => fake, emit: () => false, ref: () => fake, unref: () => fake };
  const watchImpl = ((_root: string, _options: unknown, callback: (event: string, filename: string | null) => void) => {
    listener = callback;
    // Safe: the watcher only calls close() and on('error') on what fs.watch answers.
    return fake as unknown as FSWatcher;
  }) as unknown as typeof import('node:fs').watch;
  const selfWrites = createSelfWrites();
  const watcher = startWatcher({ settings, hub, log, debounceMs: DEBOUNCE_MS, pollMs: 600_000, watchImpl, selfWrites, settle: settle?.(() => rig), tellsHistory });
  t.after(() => watcher.stop());
  await watcher.ready;
  const rig: Rig = {
    tmp,
    events,
    watcher,
    selfWrites,
    fire: (name) => listener?.('change', name),
    settle: async (mark) => {
      await sleep(DEBOUNCE_MS * 4);
      return events.filter((event) => event.seq > mark && event.slug === 'art');
    },
    userWrite: async (rel, text) => {
      selfWrites.record('art', rel, sha256(text), Buffer.byteLength(text));
      await writeFile(tmp.at(`art/${rel}`), text);
    },
  };
  return rig;
};

const seqOf = (rig: Rig): number => rig.events.at(-1)?.seq ?? 0;

test('the echo of the service\'s own write emits nothing', async (t) => {
  const rig = await setup(t);
  const mark = seqOf(rig);
  await rig.userWrite('index.html', '<h1>edited</h1>');
  rig.fire('art/index.html');
  assert.deepEqual(await rig.settle(mark), []);
});

test('a doubled Windows event for one rename, in separate flushes, is dropped both times', async (t) => {
  const rig = await setup(t);
  const mark = seqOf(rig);
  await rig.userWrite('index.html', '<h1>edited</h1>');
  rig.fire('art/index.html');
  assert.deepEqual(await rig.settle(mark), []);
  rig.fire('art/index.html');
  assert.deepEqual(await rig.settle(mark), [], 'the entry is not consumed by the first event');
});

test('the poll backstop seeing the change later (no live event) still reads it as the echo', async (t) => {
  const rig = await setup(t);
  const mark = seqOf(rig);
  await rig.userWrite('index.html', '<h1>edited, seen only by the poll</h1>');
  // No fs.watch event: OneDrive dropped it. Time does not matter (no TTL), the poll finds the
  // fingerprint moved and the batch goes through the same filter.
  await sleep(DEBOUNCE_MS * 2);
  await rig.watcher.pollNow();
  assert.deepEqual(await rig.settle(mark), []);
});

test('an agent write of different bytes after the echo is shown', async (t) => {
  const rig = await setup(t);
  const mark = seqOf(rig);
  await rig.userWrite('index.html', '<h1>edited</h1>');
  rig.fire('art/index.html');
  assert.deepEqual(await rig.settle(mark), []);
  await writeFile(rig.tmp.at('art/index.html'), '<h1>the agent wrote this</h1>');
  rig.fire('art/index.html');
  const events = await rig.settle(mark);
  assert.deepEqual(events.map((event) => [event.kind, event.files, event.origin]), [['files', ['index.html'], undefined]]);
});

test('B then A: the agent writing B and then the user\'s bytes A again shows both', async (t) => {
  const rig = await setup(t);
  await rig.userWrite('index.html', 'A');
  rig.fire('art/index.html');
  await rig.settle(seqOf(rig));
  const mark = seqOf(rig);
  await writeFile(rig.tmp.at('art/index.html'), 'B');
  rig.fire('art/index.html');
  assert.equal((await rig.settle(mark)).length, 1, 'B is shown');
  const markB = seqOf(rig);
  await writeFile(rig.tmp.at('art/index.html'), 'A');
  rig.fire('art/index.html');
  const shown = await rig.settle(markB);
  assert.deepEqual(shown.map((event) => event.files), [['index.html']], 'A again is the agent\'s write, so the wall leaves B');
});

test('a batch with the echo and an agent file lists only the agent file; a design.json echo emits no design event', async (t) => {
  const rig = await setup(t);
  const mark = seqOf(rig);
  await rig.userWrite('index.html', '<h1>edited</h1>');
  await rig.userWrite('design.json', '{"version":1,"kind":"page","title":"Renamed"}\n');
  await writeFile(rig.tmp.at('art/DESIGN.md'), '# the agent');
  rig.fire('art/index.html');
  rig.fire('art/design.json');
  rig.fire('art/DESIGN.md');
  const events = await rig.settle(mark);
  assert.deepEqual(events.map((event) => [event.kind, event.files]), [['files', ['DESIGN.md']]]);
});

test('a removal the service made (recorded null) is the echo while the file stays absent', async (t) => {
  const rig = await setup(t);
  const mark = seqOf(rig);
  rig.selfWrites.record('art', 'DESIGN.md', null, null);
  await rm(rig.tmp.at('art/DESIGN.md'));
  rig.fire('art/DESIGN.md');
  assert.deepEqual(await rig.settle(mark), []);
});

test('without a registry the watcher reports every change as before', async (t) => {
  const tmp = await useTmpRoot(t);
  await tmp.writeDesign('art', { 'index.html': 'x' });
  const hub = createChangeHub(randomUUID());
  const events: ChangeEvent[] = [];
  hub.subscribe((event) => events.push(event));
  const settings: SettingsStore = {
    root: () => tmp.root,
    defaultRoot: () => tmp.root,
    read: () => ({ version: 1, root: tmp.root }),
    async update() {
      throw new Error('not used');
    },
    onRootChange: () => () => undefined,
  };
  const watcher = startWatcher({ settings, hub, log: { info: () => undefined, warn: () => undefined, error: () => undefined }, debounceMs: DEBOUNCE_MS, pollMs: 600_000 });
  t.after(() => watcher.stop());
  await watcher.ready;
  await writeFile(tmp.at('art/index.html'), 'y');
  await watcher.pollNow();
  await sleep(DEBOUNCE_MS * 4);
  assert.ok(events.some((event) => event.kind === 'files' && (event.files ?? []).includes('index.html')));
});

test('a new folder holding only the service\'s own files is the service\'s too, nested folders included', async (t) => {
  const rig = await setup(t);
  const mark = seqOf(rig);
  await mkdir(rig.tmp.at('art/img/icons'), { recursive: true });
  await rig.userWrite('img/a.png', 'png bytes');
  await rig.userWrite('img/icons/b.svg', '<svg/>');
  await rig.watcher.pollNow({ all: true });
  assert.deepEqual(await rig.settle(mark), []);
});

test('a new folder with an agent file in it still shows, the folder and that file', async (t) => {
  const rig = await setup(t);
  const mark = seqOf(rig);
  await mkdir(rig.tmp.at('art/img'), { recursive: true });
  await rig.userWrite('img/a.png', 'png bytes');
  await writeFile(rig.tmp.at('art/img/agent.png'), 'the agent wrote this');
  await rig.watcher.pollNow({ all: true });
  const events = await rig.settle(mark);
  assert.deepEqual(events.map((event) => [event.kind, event.files]), [['files', ['img/', 'img/agent.png']]]);
});

test('one agent save told twice, the second time while the guard puts the user’s change back, is one event', async (t) => {
  const settled: string[] = [];
  const rig = await setup(t, (own) => async () => {
    settled.push('begin');
    await sleep(DEBOUNCE_MS * 3);
    await own().userWrite('index.html', 'the agent’s, with the user’s change back');
    settled.push('end');
  });
  const mark = seqOf(rig);
  await writeFile(rig.tmp.at('art/index.html'), 'the agent’s');
  rig.fire('art/index.html');
  for (let waited = 0; waited < 2_000 && settled.length === 0; waited += 5) await sleep(5);
  assert.deepEqual(settled, ['begin'], 'the first is still waiting');
  rig.fire('art/index.html');
  await sleep(DEBOUNCE_MS * 6);
  assert.deepEqual((await rig.settle(mark)).map((event) => [event.kind, event.files]), [['files', ['index.html']]]);
  assert.deepEqual(settled, ['begin', 'end']);
});

test('a second save of the agent’s while the first waits is told after it', async (t) => {
  const rig = await setup(t, () => () => sleep(DEBOUNCE_MS * 3));
  const mark = seqOf(rig);
  await writeFile(rig.tmp.at('art/index.html'), 'first');
  rig.fire('art/index.html');
  await sleep(DEBOUNCE_MS * 1.5);
  await writeFile(rig.tmp.at('art/index.html'), 'the second');
  rig.fire('art/index.html');
  await sleep(DEBOUNCE_MS * 8);
  assert.equal((await rig.settle(mark)).length, 2);
});

test('macOS tells of files written before the watch began: no event, and the guard hears of no save', async (t) => {
  const saves: string[][] = [];
  const rig = await setup(t, () => async (_slug, files) => void saves.push([...files]), true);
  const mark = seqOf(rig);
  for (const name of ['index.html', 'design.json', 'DESIGN.md']) rig.fire(`art/${name}`);
  assert.deepEqual(await rig.settle(mark), []);
  assert.deepEqual(saves, []);
});

test('macOS: a save after the watch began is told, also one that leaves the size and the time as they were', async (t) => {
  const rig = await setup(t, undefined, true);
  const file = rig.tmp.at('art/index.html');
  const was = await stat(file);
  /** At or after the end of the millisecond the watch began in. */
  const live = Date.now() + 1;
  let mark = seqOf(rig);
  await writeFile(file, '<h1>two</h1>');
  // Linux stamps change times from a clock that runs a few ms behind Date.now(), so a write right after the start can
  // read as one from before it. Setting the time back moves the change time: again until it is past the start.
  do await utimes(file, was.atime, was.mtime);
  while ((await stat(file)).ctimeMs < live);
  assert.equal((await stat(file)).mtimeMs, was.mtimeMs, 'size and time are as the baseline has them');
  rig.fire('art/index.html');
  assert.deepEqual((await rig.settle(mark)).map((event) => event.files), [['index.html']]);
  mark = seqOf(rig);
  await writeFile(file, '<h1>one</h1>');
  rig.fire('art/index.html');
  assert.deepEqual((await rig.settle(mark)).map((event) => event.files), [['index.html']], 'the first words again');
});

test('a new folder is the user’s only while it holds the service’s own bytes: an agent’s write before the first look shows', async (t) => {
  const rig = await setup(t);
  const made = async (slug: string, board: string): Promise<(string | undefined)[]> => {
    await mkdir(rig.tmp.at(slug), { recursive: true });
    rig.selfWrites.record(slug, 'board.json', sha256('blank'), Buffer.byteLength('blank'));
    await writeFile(rig.tmp.at(`${slug}/board.json`), board);
    rig.fire(`${slug}/board.json`);
    await sleep(DEBOUNCE_MS * 4);
    return rig.events.filter((event) => event.slug === slug && event.kind === 'added').map((event) => event.origin);
  };
  assert.deepEqual(await made('mine', 'blank'), ['user']);
  assert.deepEqual(await made('theirs', 'the agent’s board'), [undefined]);
});
