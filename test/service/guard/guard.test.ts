// The guard with a disk, a clock and versions the test holds (documentation/specs/phase-5-watch.md, B3): a slow or full
// disk, a second writer, the caps, an item with no chat. Real files in a scratch folder.

import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { ChangeEmit, SessionActivity } from '../../../src/service/context.ts';
import { createGuard, type GuardDeps } from '../../../src/service/guard/guard.ts';
import { replaceFileIfHashUnchanged } from '../../../src/service/paths.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import type { BoardFile, BoardOp } from '../../../src/shared/board/schema.ts';
import { GUARD_HELD_EDITS_MAX, GUARD_QUIET_TURN_MS } from '../../../src/shared/limits.ts';
import type { ChangeEvent } from '../../../src/shared/types.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const CHAT = 'ses_guard_unit_0001';
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const note = (id: string, text: string) => ({ id, type: 'sticky', x: 0, y: 0, w: 200, h: 200, text });
const textOf = (...items: object[]): string => `${JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'Ideas', items }] })}\n`;
const parsed = (text: string): BoardFile => {
  const result = parseBoard(text);
  assert.ok(result.ok);
  return result.board;
};
const set = (id: string, text: string): BoardOp[] => [{ op: 'set', id, props: { text } }];

const setup = async (t: TestContext, extra: Partial<GuardDeps> = {}, chat: string | null = CHAT) => {
  const tmp = await useTmpRoot(t, 'dc-guard-unit-');
  const dir = tmp.at('ideas');
  const file = path.join(dir, 'board.json');
  await mkdir(dir, { recursive: true });
  await writeFile(file, textOf(note('st_1', 'Was')));
  const events: ChangeEmit[] = [];
  const logs: string[] = [];
  const own: string[] = [];
  const clock = { now: Date.now() };
  let activity: SessionActivity | null = chat === null ? null : { sessionId: chat, state: 'working', at: clock.now - 1000, directory: null };
  let versions = 0;
  const push = (event: string, fields?: unknown): void => void logs.push(JSON.stringify([event, fields]));
  const deps: GuardDeps = {
    item: async (slug) => ({ slug, dir, as: 'artifact' }),
    peek: async () => readFile(path.join(dir, '.chamber', 'held.json')).then(() => true, () => false),
    session: async () => chat,
    activity: { of: () => activity, working: () => (activity?.state === 'working' ? [activity] : []) },
    versions: () => ({
      userEdit: async (_slug: string, _reason: string, steps: { precheck(): Promise<unknown>; apply(plan: unknown): Promise<{ response: unknown }> }) => {
        const plan = await steps.precheck();
        versions += 1;
        return { response: (await steps.apply(plan)).response, version: null };
      },
    }) as unknown as ReturnType<GuardDeps['versions']>, // Safe: the guard passes only these two steps and reads only `response`.
    selfWrites: { record: (_slug, rel) => void own.push(rel), forget: (_slug, rel) => void own.push(`-${rel}`) },
    hub: {
      emit: (event) => {
        events.push(event);
        return { ...event, seq: events.length } as unknown as ChangeEvent; // Safe: the guard ignores the answer.
      },
    },
    ledger: async () => undefined,
    log: { info: push, warn: push, error: push },
    now: () => clock.now,
    retryMs: 40,
    ...extra,
  };
  const guards: ReturnType<typeof createGuard>[] = [];
  const make = () => {
    const guard = createGuard(deps);
    guards.push(guard);
    return guard;
  };
  t.after(() => guards.forEach((guard) => guard.dispose()));
  return {
    guard: make(),
    make,
    dir,
    file,
    events,
    logs,
    own,
    clock,
    versions: () => versions,
    activity: (next: SessionActivity | null) => void (activity = next),
    text: () => readFile(file, 'utf8'),
    /** The user's save as the board store does it: the file first, then the note. */
    user: async (guard: ReturnType<typeof createGuard>, before: string, after: string, ops: BoardOp[]) => {
      await writeFile(file, after);
      await guard.noteBoard('ideas', 'board.json', parsed(before), ops);
    },
  };
};
const WAS = textOf(note('st_1', 'Was'));
const MINE = textOf(note('st_1', 'Mine'));
const AGENT = textOf(note('st_1', 'Agent'), note('st_a', 'New'));

test('a put-back that takes longer than the wait lets the event go and sends its own when it lands', async (t) => {
  const rig = await setup(t, { settleMs: 30, replaceFile: async (...args) => (await sleep(150), replaceFileIfHashUnchanged(...args)) });
  await rig.user(rig.guard, WAS, MINE, set('st_1', 'Mine'));
  await writeFile(rig.file, AGENT);
  await rig.guard.settle('ideas', ['board.json']);
  assert.equal(await rig.text(), AGENT, 'let go before the write');
  assert.equal(rig.events.some((event) => event.kind === 'files'), false);
  await sleep(300);
  assert.match(await rig.text(), /"Mine"/);
  assert.equal(rig.events.filter((event) => event.kind === 'files').length, 1);
});

test('a second writer between the read and the write is never written over, and its save is the next try', async (t) => {
  const SECOND = textOf(note('st_1', 'Agent, second'), note('st_b', 'Newer'));
  let raced = false;
  const rig = await setup(t, {
    replaceFile: async (file, was, bytes) => {
      if (!raced) await writeFile(file, SECOND);
      raced = true;
      return replaceFileIfHashUnchanged(file, was, bytes);
    },
  });
  await rig.user(rig.guard, WAS, MINE, set('st_1', 'Mine'));
  await writeFile(rig.file, AGENT);
  await rig.guard.settle('ideas', ['board.json']);
  assert.equal(await rig.text(), SECOND);
  assert.equal(rig.own.at(-1), '-board.json', 'the second save is not taken for our own');
  await rig.guard.settle('ideas', ['board.json']);
  assert.match(await rig.text(), /"Mine"/);
  assert.match(await rig.text(), /"Newer"/);
});

test('a full disk leaves the agent’s file whole, throws nothing, and is tried again', async (t) => {
  let full = true;
  const rig = await setup(t, {
    replaceFile: async (...args) => {
      if (full) throw Object.assign(new Error('no space left'), { code: 'ENOSPC' });
      return replaceFileIfHashUnchanged(...args);
    },
  });
  await rig.user(rig.guard, WAS, MINE, set('st_1', 'Mine'));
  await writeFile(rig.file, AGENT);
  await rig.guard.settle('ideas', ['board.json']);
  assert.equal(await rig.text(), AGENT);
  assert.ok(rig.logs.some((line) => line.includes('ENOSPC')));
  full = false;
  await sleep(200);
  assert.match(await rig.text(), /"Mine"/);
  assert.equal(rig.events.filter((event) => event.kind === 'files').length, 1);
  assert.deepEqual(await readdir(rig.dir), ['.chamber', 'board.json']);
});

test('held.json that can’t be written: the guard works from memory', async (t) => {
  const rig = await setup(t);
  await writeFile(path.join(rig.dir, '.chamber'), 'a file where the folder goes');
  await rig.user(rig.guard, WAS, MINE, set('st_1', 'Mine'));
  await writeFile(rig.file, AGENT);
  await rig.guard.settle('ideas', ['board.json']);
  assert.match(await rig.text(), /"Mine"/);
});

test('a crash with the board of the first edit gone, or changed, drops the held edits instead of guessing', async (t) => {
  for (const break_ of ['gone', 'changed'] as const) {
    const rig = await setup(t);
    await rig.user(rig.guard, WAS, MINE, set('st_1', 'Mine'));
    const chamber = path.join(rig.dir, '.chamber');
    const blob = (await readdir(chamber)).find((name) => name.startsWith('held-'));
    assert.ok(blob !== undefined);
    if (break_ === 'gone') await rm(path.join(chamber, blob));
    else await writeFile(path.join(chamber, blob), textOf(note('st_1', 'Planted')));
    const again = rig.make();
    await writeFile(rig.file, AGENT);
    await again.settle('ideas', ['board.json']);
    assert.equal(await rig.text(), AGENT, break_);
  }
});

test('past the cap the oldest edits are let go, the answer says so once, and it survives a restart', async (t) => {
  const items = Array.from({ length: GUARD_HELD_EDITS_MAX + 3 }, (_, n) => note(`st_${n}`, 'Was'));
  const rig = await setup(t);
  let before = textOf(...items);
  for (let n = 0; n < items.length; n += 1) {
    const after = textOf(...items.map((item, k) => (k <= n ? { ...item, text: 'Mine' } : item)));
    await rig.user(rig.guard, before, after, set(`st_${n}`, 'Mine'));
    before = after;
  }
  assert.equal((await rig.guard.list('ideas')).dropped, true);
  assert.equal(rig.events.filter((event) => event.kind === 'kept').length, 1);
  const again = rig.make();
  assert.equal((await again.list('ideas')).dropped, true);
  await writeFile(rig.file, textOf(...items));
  await again.settle('ideas', ['board.json']);
  const texts = parsed(await rig.text()).pages[0]?.items.map((item) => (item as { text?: string }).text) ?? [];
  assert.deepEqual([texts[0], texts[2], texts[3], texts.at(-1)], ['Was', 'Was', 'Mine', 'Mine']);
  assert.equal((await again.act('ideas', { action: 'dismiss-all' })).dropped, false);
});

test('an item with no chat is protected while the agent’s saves are recent, and not after', async (t) => {
  const rig = await setup(t, {}, null);
  await rig.guard.settle('ideas', ['board.json']);
  await rig.user(rig.guard, WAS, MINE, set('st_1', 'Mine'));
  await writeFile(rig.file, AGENT);
  await rig.guard.settle('ideas', ['board.json']);
  assert.match(await rig.text(), /"Mine"/);
  rig.clock.now += GUARD_QUIET_TURN_MS + 1;
  await writeFile(rig.file, AGENT);
  await rig.guard.settle('ideas', ['board.json']);
  assert.equal(await rig.text(), AGENT);
  assert.deepEqual((await rig.guard.list('ideas')).entries, []);
});

test('only the first put-back of a turn takes a version', async (t) => {
  const rig = await setup(t);
  await rig.user(rig.guard, WAS, MINE, set('st_1', 'Mine'));
  for (let n = 0; n < 3; n += 1) {
    await writeFile(rig.file, textOf(note('st_1', `Agent ${n}`)));
    await rig.guard.settle('ideas', ['board.json']);
    assert.match(await rig.text(), /"Mine"/);
  }
  assert.equal(rig.versions(), 1);
});

test('a restored version or a removed item ends what was held', async (t) => {
  const rig = await setup(t);
  await rig.user(rig.guard, WAS, MINE, set('st_1', 'Mine'));
  rig.guard.restored('ideas');
  await writeFile(rig.file, AGENT);
  await rig.guard.settle('ideas', ['board.json']);
  assert.equal(await rig.text(), AGENT);
});

test('a board the agent is half way through is left alone, and its next whole save is merged', async (t) => {
  const rig = await setup(t);
  await rig.user(rig.guard, WAS, MINE, set('st_1', 'Mine'));
  await writeFile(rig.file, AGENT.slice(0, 60));
  await rig.guard.settle('ideas', ['board.json']);
  assert.equal(await rig.text(), AGENT.slice(0, 60));
  await writeFile(rig.file, AGENT);
  await rig.guard.settle('ideas', ['board.json']);
  assert.match(await rig.text(), /"Mine"/);
});

test('a note that fails never fails the save it follows, and one with no turn running is never worked out', async (t) => {
  const rig = await setup(t);
  await rig.guard.note('ideas', 'board.json', () => {
    throw new Error('broken');
  });
  assert.ok(rig.logs.some((line) => line.includes('guard.failed')) && !rig.logs.some((line) => line.includes('broken')));
  rig.activity(null);
  await rig.guard.note('ideas', 'board.json', () => assert.fail('asked for'));
  assert.equal(rig.logs.length, 1);
});
