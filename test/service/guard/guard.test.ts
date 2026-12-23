// The guard with a disk, a clock and versions the test holds (documentation/specs/phase-5-watch.md, B3): a slow or full
// disk, a second writer, the caps, an item with no chat. Real files in a scratch folder.

import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { ChangeEmit, SessionActivity } from '../../../src/service/context.ts';
import { createGuard, type GuardDeps } from '../../../src/service/guard/guard.ts';
import { replaceFileIfHashUnchanged } from '../../../src/service/paths.ts';
import { createSelfWrites } from '../../../src/service/self-writes.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import type { BoardFile, BoardOp } from '../../../src/shared/board/schema.ts';
import { boardAdapter } from '../../../src/service/guard/board-adapter.ts';
import type { AnyAdapter } from '../../../src/service/guard/held-file.ts';
import { GUARD_HELD_BYTES_MAX, GUARD_HELD_EDITS_MAX, GUARD_HELD_MS_MAX, GUARD_PUT_BACKS_MAX, GUARD_QUIET_TURN_MS, GUARD_WRITE_TRIES_MAX } from '../../../src/shared/limits.ts';
import type { ChangeEvent } from '../../../src/shared/types.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { sha256 } from '../whiteboard/board-fixtures.ts';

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
      snapshot: async () => null,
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
      await guard.noteBoard('ideas', 'board.json', parsed(before), ops, { base: sha256(before), sha: sha256(after), bytes: Buffer.from(after) });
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

test('half a board: the wait goes on until the rest is there and the user’s edit is back in it', async (t) => {
  const rig = await setup(t);
  await rig.user(rig.guard, WAS, MINE, set('st_1', 'Mine'));
  await writeFile(rig.file, '');
  let told = false;
  const settled = Promise.resolve(rig.guard.settle('ideas', ['board.json'])).then(() => (told = true));
  await sleep(150);
  assert.equal(told, false, 'nobody is told of half a board');
  await writeFile(rig.file, AGENT);
  await settled;
  assert.match(await rig.text(), /"Mine"/);
  assert.match(await rig.text(), /"New"/);
});

test('a board that stays broken is told of once the wait is over, and is left as it is', async (t) => {
  const rig = await setup(t, { settleMs: 200 });
  await rig.user(rig.guard, WAS, MINE, set('st_1', 'Mine'));
  await writeFile(rig.file, AGENT.slice(0, 60));
  await rig.guard.settle('ideas', ['board.json']);
  assert.equal(await rig.text(), AGENT.slice(0, 60));
  assert.equal(rig.events.some((event) => event.kind === 'files'), false, 'the guard wrote nothing');
});

test('a note that fails never fails the save it follows, and one with no turn running is never worked out', async (t) => {
  const rig = await setup(t);
  await rig.guard.note('ideas', 'board.json', () => {
    throw new Error('broken');
  }, { base: '', sha: '', bytes: Buffer.alloc(0) });
  assert.ok(rig.logs.some((line) => line.includes('guard.failed')) && !rig.logs.some((line) => line.includes('broken')));
  rig.activity(null);
  await rig.guard.note('ideas', 'board.json', () => assert.fail('asked for'), { base: '', sha: '', bytes: Buffer.alloc(0) });
  assert.equal(rig.logs.length, 1);
});

// ---- a user's save on top of an agent's save nobody looked at yet ----

/** The user's next save, made on the agent's file: what the open board does after a 409. */
const AGENT_AND_MORE = textOf(note('st_1', 'Agent'), note('st_a', 'Changed by the user'));
const userEvents = (rig: Awaited<ReturnType<typeof setup>>): ChangeEmit[] => rig.events.filter((event) => event.kind === 'files' && event.origin === 'user');

test('a save on top of an unseen agent’s save: the earlier edits are back at once, with an event of their own', async (t) => {
  const cases: [string, (rig: Awaited<ReturnType<typeof setup>>) => void][] = [
    ['a turn', () => undefined],
    // A stopped turn sends no event: after its expiry nothing says it runs, and what it held is still held.
    ['a stopped turn', (rig) => rig.activity(null)],
  ];
  for (const [name, then] of cases) {
    const rig = await setup(t);
    await rig.user(rig.guard, WAS, MINE, set('st_1', 'Mine'));
    then(rig);
    await rig.user(rig.guard, AGENT, AGENT_AND_MORE, set('st_a', 'Changed by the user'));
    assert.deepEqual(parsed(await rig.text()).pages[0]?.items.map((item) => (item as { text?: string }).text), ['Mine', 'Changed by the user'], name);
    assert.deepEqual(userEvents(rig).map((event) => event.sha), [sha256(await rig.text())], name);
  }
});

test('the same with no chat: the unseen save counts as the agent’s last one', async (t) => {
  const rig = await setup(t, {}, null);
  await rig.guard.settle('ideas', ['board.json']);
  await rig.user(rig.guard, WAS, MINE, set('st_1', 'Mine'));
  rig.clock.now += GUARD_QUIET_TURN_MS - 1_000;
  await rig.user(rig.guard, AGENT, AGENT_AND_MORE, set('st_a', 'Changed by the user'));
  assert.match(await rig.text(), /"Mine"/);
  rig.clock.now += GUARD_QUIET_TURN_MS - 1_000;
  await writeFile(rig.file, AGENT);
  await rig.guard.settle('ideas', ['board.json']);
  assert.match(await rig.text(), /"Mine"/);
  assert.match(await rig.text(), /"Changed by the user"/);
});

test('ordinary typing costs no merge and no put-back', async (t) => {
  let merges = 0;
  const adapter = { ...boardAdapter, apply: (...args: Parameters<typeof boardAdapter.apply>) => ((merges += 1), boardAdapter.apply(...args)) } as unknown as AnyAdapter; // Safe: as in createGuard.
  const rig = await setup(t, { adapters: [adapter] });
  let before = WAS;
  const type = async (guard: ReturnType<typeof createGuard>, text: string): Promise<void> => {
    const after = textOf(note('st_1', text));
    await rig.user(guard, before, after, set('st_1', text));
    before = after;
  };
  for (let n = 0; n < 10; n += 1) await type(rig.guard, `Mine ${n}`);
  assert.equal(merges, 0);
  // An agent's save that has everything in it, settled: the save after it is ordinary too.
  before = textOf(note('st_1', 'Mine 9'), note('st_a', 'New'));
  await writeFile(rig.file, before);
  await rig.guard.settle('ideas', ['board.json']);
  assert.equal(merges, 1);
  await type(rig.guard, 'Mine 10');
  assert.equal(merges, 1);
  // After a restart what the file holds is not known, so it is looked at once.
  const again = rig.make();
  await type(again, 'Mine 11');
  await type(again, 'Mine 12');
  assert.equal(merges, 2);
  assert.equal(userEvents(rig).length, 0);
  assert.equal(rig.versions(), 0, 'nothing was put back');
});

test('an edit made after a stopped turn is the user’s last word: the older one never goes over it', async (t) => {
  const rig = await setup(t);
  await rig.user(rig.guard, WAS, MINE, set('st_1', 'Mine'));
  rig.activity(null);
  const later = textOf(note('st_1', 'Mine, later'));
  rig.clock.now += GUARD_HELD_MS_MAX - 1_000;
  await rig.user(rig.guard, MINE, later, set('st_1', 'Mine, later'));
  await writeFile(rig.file, AGENT);
  await rig.guard.settle('ideas', ['board.json']);
  assert.match(await rig.text(), /"Mine, later"/);
  rig.clock.now += 2_000;
  await writeFile(rig.file, AGENT);
  await rig.guard.settle('ideas', ['board.json']);
  assert.equal(await rig.text(), AGENT, 'and it does not make the protection last longer');
});

test('Use the agent’s on top of an unseen agent’s save brings the other edits back too, and goes in the hand-edit list', async (t) => {
  const listed: string[] = [];
  const rig = await setup(t, { ledger: async (_item, file, before, after) => void listed.push(file, before, after) });
  const two = (one: string, other: string): string => textOf(note('st_1', one), note('st_2', other));
  await rig.user(rig.guard, two('Was', 'Was'), two('Mine', 'Mine too'), [...set('st_1', 'Mine'), ...set('st_2', 'Mine too')]);
  await writeFile(rig.file, two('Agent', 'Agent too'));
  await rig.guard.settle('ideas', ['board.json']);
  const { entries } = await rig.guard.list('ideas');
  const one = entries.find((entry) => entry.what.words === 'Mine');
  assert.ok(one !== undefined);
  // The next save of the agent's keeps the first note as it is and changes the second.
  await writeFile(rig.file, two('Mine', 'Agent, unseen'));
  const answer = await rig.guard.act('ideas', { id: one.id, action: 'use-agents' });
  const texts = parsed(await rig.text()).pages[0]?.items.map((item) => (item as { text?: string }).text);
  assert.deepEqual(texts, ['Agent', 'Mine too']);
  assert.deepEqual(answer.entries.map((entry) => entry.what.words), ['Mine too']);
  assert.equal(listed.length, 3);
  assert.equal(listed[0], 'board.json');
  assert.ok(listed[1]?.includes('"Mine"') && listed[2]?.includes('"Agent"'));
});

// ---- the last put-back of a turn fails ----

test('the last put-back fails for good: a few tries, then the list says what is lost, and the agent’s file is whole', async (t) => {
  for (const refusal of ['busy', 'changed', 'ENOSPC'] as const) {
    let calls = 0;
    const rig = await setup(t, {
      retryMs: 5,
      replaceFile: async () => {
        calls += 1;
        if (refusal === 'ENOSPC') throw Object.assign(new Error('no space left'), { code: 'ENOSPC' });
        return refusal;
      },
    });
    await rig.user(rig.guard, WAS, MINE, set('st_1', 'Mine'));
    await writeFile(rig.file, AGENT);
    await rig.guard.finish('ideas');
    await rig.guard.empty('ideas');
    assert.deepEqual((await rig.guard.list('ideas')).entries, [], 'not said while it is still tried');
    for (let waited = 0; waited < 4_000 && (await rig.guard.list('ideas')).entries.length === 0; waited += 20) await sleep(20);
    const { entries } = await rig.guard.list('ideas');
    assert.deepEqual(entries.map((entry) => [entry.state, entry.what.words, entry.canUseAgents]), [['lost', 'Mine', false]], refusal);
    assert.equal(rig.events.filter((event) => event.kind === 'kept').length, 1, refusal);
    assert.equal(await rig.text(), AGENT, refusal);
    const done = calls;
    await sleep(100);
    assert.equal(calls, done, 'no more tries');
    assert.ok(!(await readFile(path.join(rig.dir, '.chamber', 'held.json'), 'utf8')).includes('"ops"'));
  }
});

test('the last put-back fails, then the disk is fine again: the edit is back, the turn is over, and the agent’s next save wins', async (t) => {
  let full = true;
  const rig = await setup(t, {
    replaceFile: async (...args) => {
      if (full) throw Object.assign(new Error('no space left'), { code: 'ENOSPC' });
      return replaceFileIfHashUnchanged(...args);
    },
  });
  await rig.user(rig.guard, WAS, MINE, set('st_1', 'Mine'));
  await writeFile(rig.file, AGENT);
  await rig.guard.finish('ideas');
  await rig.guard.empty('ideas');
  full = false;
  rig.activity({ sessionId: CHAT, state: 'done', at: rig.clock.now, directory: null });
  // The user changes the same note while it is still owed: that is what comes back.
  await rig.user(rig.guard, AGENT, textOf(note('st_1', 'Mine, later'), note('st_a', 'New')), set('st_1', 'Mine, later'));
  await sleep(200);
  assert.match(await rig.text(), /"Mine, later"/);
  assert.ok((await rig.guard.list('ideas')).entries.every((entry) => entry.state === 'kept'));
  await writeFile(rig.file, AGENT);
  await rig.guard.settle('ideas', ['board.json']);
  assert.equal(await rig.text(), AGENT);
});

test('what is still owed ends with the next turn or a restart, and is said to be lost, never put back later', async (t) => {
  for (const how of ['the next turn', 'a restart'] as const) {
    const rig = await setup(t, { retryMs: 60_000, replaceFile: async () => 'changed' });
    await rig.user(rig.guard, WAS, MINE, set('st_1', 'Mine'));
    await writeFile(rig.file, AGENT);
    await rig.guard.finish('ideas');
    await rig.guard.empty('ideas');
    const guard = how === 'a restart' ? rig.make() : rig.guard;
    if (how === 'the next turn') await guard.begin('ideas', rig.clock.now + 1);
    else rig.activity(null);
    assert.deepEqual((await guard.list('ideas')).entries.map((entry) => entry.state), ['lost'], how);
    await guard.settle('ideas', ['board.json']);
    assert.equal(await rig.text(), AGENT, how);
    assert.ok(!(await readFile(path.join(rig.dir, '.chamber', 'held.json'), 'utf8')).includes('"ops"'), how);
  }
});

// ---- when the protection ends, and its caps ----

const agentWins = async (rig: Awaited<ReturnType<typeof setup>>, guard = rig.guard): Promise<boolean> => {
  await writeFile(rig.file, AGENT);
  await guard.settle('ideas', ['board.json']);
  return (await rig.text()) === AGENT;
};

test('a removed item takes what was held with it, also when a new one has its name', async (t) => {
  const rig = await setup(t);
  await rig.user(rig.guard, WAS, MINE, set('st_1', 'Mine'));
  await rm(path.join(rig.dir, '.chamber'), { recursive: true });
  rig.guard.removed('ideas');
  assert.equal(await agentWins(rig), true);
});

test('a turn that started after the edit is another turn, before its event is read and after', async (t) => {
  const rig = await setup(t);
  const activity: SessionActivity = { sessionId: CHAT, state: 'working', at: rig.clock.now + 1, directory: null };
  await rig.user(rig.guard, WAS, MINE, set('st_1', 'Mine'));
  rig.activity(activity);
  assert.equal(await agentWins(rig), true);

  const other = await setup(t);
  await other.user(other.guard, WAS, MINE, set('st_1', 'Mine'));
  await writeFile(other.file, AGENT);
  await other.guard.settle('ideas', ['board.json']);
  assert.equal((await other.guard.list('ideas')).entries.length, 1);
  await other.guard.begin('ideas', other.clock.now + 1);
  assert.deepEqual((await other.guard.list('ideas')).entries, []);
  assert.equal(await agentWins(other), true, 'nothing is held after begin, whatever the tracker says');
});

test('a stopped turn’s edits are protected for 30 minutes and no longer', async (t) => {
  for (const [after, wins] of [[GUARD_HELD_MS_MAX - 1, false], [GUARD_HELD_MS_MAX + 1, true]] as const) {
    const rig = await setup(t);
    await rig.user(rig.guard, WAS, MINE, set('st_1', 'Mine'));
    rig.activity(null);
    rig.clock.now += after;
    assert.equal(await agentWins(rig), wins, String(after));
  }
});

test('past 1 MB the oldest edits are let go and the answer says so', async (t) => {
  const long = 'x'.repeat(5_000);
  const count = Math.ceil(GUARD_HELD_BYTES_MAX / long.length) + 5;
  assert.ok(count < GUARD_HELD_EDITS_MAX, 'the other cap is not what stops it');
  const items = Array.from({ length: count }, (_, n) => note(`st_${n}`, 'Was'));
  const rig = await setup(t);
  let before = textOf(...items);
  for (let n = 0; n < count; n += 1) {
    const after = textOf(...items.map((item, k) => (k <= n ? { ...item, text: long } : item)));
    await rig.user(rig.guard, before, after, set(`st_${n}`, long));
    before = after;
  }
  assert.equal((await rig.guard.list('ideas')).dropped, true);
  await writeFile(rig.file, textOf(...items));
  await rig.guard.settle('ideas', ['board.json']);
  const texts = parsed(await rig.text()).pages[0]?.items.map((item) => (item as { text?: string }).text) ?? [];
  assert.deepEqual([texts[0], texts.at(-1)], ['Was', long]);
});

test('a file that is never still: three tries count as one put-back; a disk that refuses is tried three times in a row', async (t) => {
  const moving = await setup(t, { replaceFile: async () => 'changed' });
  await moving.user(moving.guard, WAS, MINE, set('st_1', 'Mine'));
  await writeFile(moving.file, AGENT);
  for (let n = 0; n < GUARD_PUT_BACKS_MAX * GUARD_WRITE_TRIES_MAX; n += 1) {
    assert.equal((await moving.guard.list('ideas')).stopped, false, String(n));
    await moving.guard.settle('ideas', ['board.json']);
  }
  assert.equal((await moving.guard.list('ideas')).stopped, true);

  let calls = 0;
  const full = await setup(t, {
    retryMs: 5,
    replaceFile: async () => {
      calls += 1;
      throw Object.assign(new Error('no space left'), { code: 'ENOSPC' });
    },
  });
  await full.user(full.guard, WAS, MINE, set('st_1', 'Mine'));
  await writeFile(full.file, AGENT);
  await full.guard.settle('ideas', ['board.json']);
  await sleep(150);
  assert.equal(calls, GUARD_WRITE_TRIES_MAX);
});

test('a put-back is recorded as our own before it is written', async (t) => {
  let recorded: string | undefined;
  const rig = await setup(t, { replaceFile: async (...args) => ((recorded = rig.own.at(-1)), replaceFileIfHashUnchanged(...args)) });
  await rig.user(rig.guard, WAS, MINE, set('st_1', 'Mine'));
  assert.equal(await agentWins(rig), false);
  assert.equal(recorded, 'board.json');
  assert.deepEqual(rig.own, ['board.json', 'board.json'], 'and again once it is there');
});

test('a watcher that judges the agent’s bytes while a put-back is being written does not take the put-back for the agent’s', async (t) => {
  const selfWrites = createSelfWrites();
  const rig = await setup(t, {
    selfWrites,
    // What the watcher does with an event told late: the file still holds the agent's bytes, so the record goes.
    replaceFile: async (...args) => {
      if (!(await selfWrites.isEcho('ideas', 'board.json', rig.dir))) selfWrites.forget('ideas', 'board.json');
      return replaceFileIfHashUnchanged(...args);
    },
  });
  await rig.user(rig.guard, WAS, MINE, set('st_1', 'Mine'));
  assert.equal(await agentWins(rig), false);
  assert.equal(await selfWrites.isEcho('ideas', 'board.json', rig.dir), true);
});
