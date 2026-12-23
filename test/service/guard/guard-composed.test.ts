// The guard on the real composed service (documentation/specs/phase-5-watch.md, B3): a scratch designs folder, the real
// watcher, the real save route and the host's turn events. The agent is a plain `writeFile`, as it is in life.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { ensureArtifactStore } from '../../../src/service/artifacts/store.ts';
import { composeService, type ComposedService } from '../../../src/service/compose.ts';
import type { Logger } from '../../../src/service/context.ts';
import { createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { ensureArtifactVersions } from '../../../src/service/versions.ts';
import type { KeptResponse } from '../../../src/shared/api.ts';
import type { BoardOp } from '../../../src/shared/board/schema.ts';
import type { ChangeEvent } from '../../../src/shared/types.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { sha256 } from '../whiteboard/board-fixtures.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const TOKEN = 'guard-composed-token-01';
const CHAT = 'ses_guard_chat_0001';
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (what: string, done: () => boolean | Promise<boolean>): Promise<void> => {
  for (let waited = 0; waited < 8000; waited += 20) {
    if (await done()) return;
    await sleep(20);
  }
  assert.fail(`never happened: ${what}`);
};

type Item = { id: string; [key: string]: unknown };
const note = (id: string, text: string, x = 0): Item => ({ id, type: 'sticky', x, y: 0, w: 200, h: 200, text });
const boardOf = (items: Item[]): string => `${JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'Ideas', items }] }, null, 2)}\n`;
const FIRST = [note('st_1', 'Pricing'), note('st_2', 'Launch', 300), note('st_3', 'Drop me', 600)];

type Rig = Awaited<ReturnType<typeof start>>;
const start = async (t: TestContext, tmp: TmpRoot, logs: string[] = []) => {
  const root = tmp.at('designs');
  const push = (event: string, fields?: unknown): void => void logs.push(JSON.stringify({ event, fields }));
  const log: Logger = { info: push, warn: push, error: push };
  const service: ComposedService = await composeService({
    token: TOKEN,
    log,
    packageRoot: REPO_ROOT,
    version: '0.0.0-test',
    env: { DC_SETTINGS_PATH: tmp.at('settings.json') },
    homeDir: tmp.at('home'),
    watch: { debounceMs: 40, pollMs: 300 },
  });
  const events: (ChangeEvent & { fileThen?: string })[] = [];
  service.ctx.hub.subscribe((event) => void events.push(event));
  const server = createServiceServer(service.router);
  await listenLoopback(server, 0);
  let closed = false;
  const stop = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await service.dispose();
  };
  t.after(stop);
  const { port } = server.address() as AddressInfo;
  const call = async (method: string, route: string, body?: unknown): Promise<{ status: number; json: unknown }> => {
    const answer = await fetch(`http://127.0.0.1:${port}${route}`, { method, headers: { authorization: `Bearer ${TOKEN}`, connection: 'close' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: answer.status, json: await answer.json() };
  };
  const dir = path.join(root, 'ideas');
  const file = path.join(dir, 'board.json');
  let seq = 0;
  await ensureArtifactStore(service.ctx).patch('ideas', { sessionId: CHAT });
  await until('the chat is known', () => service.ctx.designIndex.bySession(CHAT).length > 0);
  // The watcher's baseline: a write before it would be part of what was always there.
  await sleep(150);
  return {
    service,
    events,
    logs,
    dir,
    file,
    stop,
    call,
    text: () => readFile(file, 'utf8'),
    items: async (): Promise<Item[]> => (JSON.parse(await readFile(file, 'utf8')) as { pages: { items: Item[] }[] }).pages[0]?.items ?? [],
    agent: (items: Item[]) => writeFile(file, boardOf(items)),
    turn: async (type: 'turn-started' | 'turn-finished') => {
      const answer = await call('POST', '/session-events', { v: 1, requestId: 'r', event: { id: 'e', type, at: Date.now(), session: { id: CHAT, parentId: null }, project: { directory: null }, linked: [] } });
      assert.equal(answer.status, 200);
      await until(type, () => service.ctx.activity.of(CHAT)?.state === (type === 'turn-started' ? 'working' : 'done'));
    },
    user: async (ops: BoardOp[]) => {
      seq += 1;
      const answer = await call('POST', '/whiteboards/ideas/board/patch', { base: sha256(await readFile(file)), writer: 'w_guardtest1', seq, ops });
      assert.equal(answer.status, 200, JSON.stringify(answer.json));
    },
    kept: async (): Promise<KeptResponse> => (await call('GET', '/designs/ideas/kept')).json as KeptResponse,
    act: (body: unknown) => call('POST', '/designs/ideas/kept', body),
  };
};

const scratch = async (t: TestContext): Promise<TmpRoot> => {
  const tmp = await useTmpRoot(t, 'dc-guard-');
  await mkdir(tmp.at('designs/ideas'), { recursive: true });
  await tmp.write('settings.json', { version: 1, root: tmp.at('designs') });
  await tmp.write('designs/ideas/artifact.json', { schema: 'design-chamber/artifact@1', type: 'whiteboard', title: 'Ideas' });
  await writeFile(tmp.at('designs/ideas/board.json'), boardOf(FIRST));
  return tmp;
};
const byId = (items: Item[]) => new Map(items.map((item) => [item.id, item]));
const agentEvents = (rig: Rig): ChangeEvent[] => rig.events.filter((event) => event.kind === 'files' && event.origin !== 'user' && event.files?.includes('board.json') === true);

test("an agent's save from the old copy keeps the user's text, note, move and deletion, and the agent's new items", { timeout: 30_000 }, async (t) => {
  const rig = await start(t, await scratch(t));
  await rig.turn('turn-started');
  await rig.user([
    { op: 'set', id: 'st_1', props: { text: 'Pricing, from the user' } },
    { op: 'set', id: 'st_2', props: { x: 900 } },
    { op: 'remove', id: 'st_3' },
    { op: 'add', page: 'pg_1', item: note('st_u', 'The user added this', 1200) as never },
  ]);
  let seenAtEvent: Promise<string> | null = null;
  rig.service.ctx.hub.subscribe((event) => {
    if (event.kind === 'files' && event.origin !== 'user') seenAtEvent ??= rig.text();
  });
  await rig.agent([...FIRST, note('st_a', 'The agent added this', 1500)]);
  await until('the event', () => agentEvents(rig).length > 0);

  const items = byId(await rig.items());
  assert.equal(items.get('st_1')?.text, 'Pricing, from the user');
  assert.equal(items.get('st_2')?.x, 900);
  assert.equal(items.has('st_3'), false);
  assert.equal(items.get('st_u')?.text, 'The user added this');
  assert.equal(items.get('st_a')?.text, 'The agent added this');
  assert.match(await (seenAtEvent ?? Promise.resolve('')), /Pricing, from the user/, 'the first event already finds the user’s edits');

  const kept = await rig.kept();
  assert.equal(kept.entries.length, 4);
  assert.ok(kept.entries.every((entry) => entry.state === 'kept' && entry.canUseAgents && entry.what.where === 'Ideas'));
  assert.equal(rig.events.filter((event) => event.kind === 'kept').length, 1);
  assert.ok(!rig.logs.some((line) => line.includes('from the user')), 'no words in a log line');
});

test("Use the agent's gives its version back, is not put back again, and is refused once that part changed", { timeout: 30_000 }, async (t) => {
  const rig = await start(t, await scratch(t));
  await rig.turn('turn-started');
  await rig.user([{ op: 'set', id: 'st_1', props: { text: 'Mine' } }, { op: 'set', id: 'st_2', props: { text: 'Mine too' } }]);
  await rig.agent([note('st_1', 'Agent one'), note('st_2', 'Agent two', 300), FIRST[2] as Item]);
  await until('the list', async () => (await rig.kept()).entries.length === 2);
  const { entries } = await rig.kept();
  const one = entries.find((entry) => entry.what.words === 'Mine');
  const two = entries.find((entry) => entry.what.words === 'Mine too');
  assert.ok(one !== undefined && two !== undefined);

  assert.equal((await rig.act({ id: one.id, action: 'use-agents' })).status, 200);
  assert.equal(byId(await rig.items()).get('st_1')?.text, 'Agent one');
  assert.equal((await rig.act({ id: one.id, action: 'use-agents' })).status, 404);

  await rig.user([{ op: 'set', id: 'st_2', props: { text: 'Mine, later' } }]);
  assert.equal((await rig.act({ id: two.id, action: 'use-agents' })).status, 409);
  assert.equal(byId(await rig.items()).get('st_2')?.text, 'Mine, later');

  const seen = agentEvents(rig).length;
  await rig.agent([note('st_1', 'Agent one again'), note('st_2', 'Agent two', 300), FIRST[2] as Item]);
  await until('the next save', () => agentEvents(rig).length > seen);
  const items = byId(await rig.items());
  assert.equal(items.get('st_1')?.text, 'Agent one again');
  assert.equal(items.get('st_2')?.text, 'Mine, later');
  for (const bad of [undefined, [], { action: 'nope' }, { id: '../x', action: 'dismiss' }, { id: two.id, action: 'dismiss', more: 1 }, { action: 'dismiss-all', id: two.id }]) assert.equal((await rig.act(bad)).status, 400, JSON.stringify(bad));
  assert.equal(((await rig.act({ action: 'dismiss-all' })).json as KeptResponse).entries.length, 0);
});

test('when the turn ends the turn version holds the user’s edits, and after it the agent’s write wins', { timeout: 30_000 }, async (t) => {
  const rig = await start(t, await scratch(t));
  await rig.turn('turn-started');
  await rig.user([{ op: 'set', id: 'st_1', props: { text: 'Mine' } }]);
  // The last save lands with the end of the turn: the watcher has not read it yet.
  await rig.agent([...FIRST, note('st_a', 'Late', 1500)]);
  await rig.turn('turn-finished');
  const versions = ensureArtifactVersions(rig.service.ctx);
  const turnOf = async () => (await versions.list('ideas')).versions.find((version) => version.reason === 'turn');
  await until('the turn version', async () => (await turnOf()) !== undefined);
  const version = await turnOf();
  const { source } = await versions.readTree('ideas', version?.id ?? '');
  const text = Buffer.from((await source.read('board.json'))?.bytes ?? new Uint8Array()).toString('utf8');
  assert.match(text, /"Mine"/);
  assert.match(text, /"Late"/);

  await until('nothing is held', async () => Object.keys((JSON.parse(await readFile(path.join(rig.dir, '.chamber', 'held.json'), 'utf8')) as { held: object }).held).length === 0);
  assert.deepEqual((await readdir(path.join(rig.dir, '.chamber'))).filter((name) => name.startsWith('held-')), [], 'the board before the first edit goes with it');
  const seen = agentEvents(rig).length;
  await rig.agent([note('st_1', 'The agent has the last word')]);
  await until('the event', () => agentEvents(rig).length > seen);
  await sleep(300);
  assert.equal(byId(await rig.items()).get('st_1')?.text, 'The agent has the last word');
});

test('a service that stops after the user’s save still puts it back when it starts again', { timeout: 30_000 }, async (t) => {
  const tmp = await scratch(t);
  const first = await start(t, tmp);
  await first.turn('turn-started');
  await first.user([{ op: 'set', id: 'st_1', props: { text: 'Mine' } }]);
  await first.stop();

  const second = await start(t, tmp);
  await second.agent([...FIRST, note('st_a', 'New', 1500)]);
  await until('the event', () => agentEvents(second).length > 0);
  const items = byId(await second.items());
  assert.equal(items.get('st_1')?.text, 'Mine');
  assert.equal(items.get('st_a')?.text, 'New');
});

test('a held.json that is broken, a link or full of nonsense protects nothing and breaks nothing', { timeout: 60_000 }, async (t) => {
  const outside = 'not ours\n';
  const makers: [string, (chamber: string, tmp: TmpRoot) => Promise<void>][] = [
    ['not JSON', (chamber) => writeFile(path.join(chamber, 'held.json'), '{"v":1,"held":')],
    ['nonsense', (chamber) => writeFile(path.join(chamber, 'held.json'), JSON.stringify({ v: 1, session: CHAT, putBacks: -4, entries: [{ id: 'x' }, 7], held: { '../../other/board.json': [{ blob: null, edit: {} }], 'board.json': [{ blob: 'f'.repeat(64), edit: { id: 'e_aaaaaaaa', at: Date.now(), ops: [{ op: 'format-disk' }] } }] } }))],
    ['a link', async (chamber, tmp) => symlink(await tmp.write('elsewhere.json', outside), path.join(chamber, 'held.json'))],
  ];
  for (const [name, make] of makers) {
    const tmp = await scratch(t);
    const chamber = tmp.at('designs/ideas/.chamber');
    await mkdir(chamber, { recursive: true });
    await make(chamber, tmp);
    const rig = await start(t, tmp);
    await rig.agent([note('st_1', 'Agent')]);
    await until(`${name}: the event`, () => agentEvents(rig).length > 0);
    assert.equal(await rig.text(), boardOf([note('st_1', 'Agent')]), name);
    assert.deepEqual((await rig.kept()).entries, [], name);
    if (name === 'a link') assert.equal(await readFile(tmp.at('elsewhere.json'), 'utf8'), outside);
    assert.ok(!rig.logs.some((line) => line.includes('watch.flush-failed')), name);
    await rig.stop();
  }
});

test('the guard never writes through a link that took the file’s place', { timeout: 30_000 }, async (t) => {
  const tmp = await scratch(t);
  const rig = await start(t, tmp);
  await rig.turn('turn-started');
  await rig.user([{ op: 'set', id: 'st_1', props: { text: 'Mine' } }]);
  const target = await tmp.write('elsewhere.json', boardOf(FIRST));
  await rm(rig.file);
  await symlink(target, rig.file);
  await sleep(900);
  assert.equal(await readFile(target, 'utf8'), boardOf(FIRST));
});

test('an agent’s save caught between its two halves: no view is told before the user’s edit is back', { timeout: 30_000 }, async (t) => {
  const rig = await start(t, await scratch(t));
  await rig.turn('turn-started');
  await rig.user([{ op: 'set', id: 'st_1', props: { text: 'Mine' } }]);
  const text = boardOf([note('st_1', 'Agent'), note('st_a', 'New', 300)]);
  // As `writeFile` does it: the file is emptied, then written. A busy computer can take long over it.
  const told: string[] = [];
  const stopHearing = rig.service.ctx.hub.subscribe((event) => {
    if (event.kind === 'files' && event.origin !== 'user') told.push(readFileSync(rig.file, 'utf8'));
  });
  t.after(stopHearing);
  await writeFile(rig.file, '');
  await sleep(200);
  await writeFile(rig.file, text.slice(0, 80));
  await sleep(200);
  assert.deepEqual(told, [], 'half a file is not news yet');
  await writeFile(rig.file, text);
  await until('the event', () => told.length > 0);
  await sleep(400);
  assert.equal(told.length, 1, 'one save is one event');
  assert.match(told[0] ?? '', /"Mine"/);
  assert.match(told[0] ?? '', /"New"/);
});

test('it stops at 20 put-backs, says so once, and only the next turn starts it again', { timeout: 60_000 }, async (t) => {
  const tmp = await scratch(t);
  let rig = await start(t, tmp);
  await rig.turn('turn-started');
  await rig.user([{ op: 'set', id: 'st_1', props: { text: 'Mine' } }]);
  for (let n = 0; n < 20; n += 1) {
    const seen = agentEvents(rig).length;
    await rig.agent([note('st_1', `Agent ${n}`)]);
    await until(`save ${n}`, () => agentEvents(rig).length > seen);
    assert.equal(byId(await rig.items()).get('st_1')?.text, 'Mine', String(n));
  }
  assert.equal((await rig.kept()).stopped, true);
  assert.equal((await rig.kept()).entries.length, 1, 'one thing is one line');
  await rig.stop();

  rig = await start(t, tmp);
  assert.equal((await rig.kept()).stopped, true, 'after a restart too');
  assert.equal(((await rig.act({ action: 'dismiss-all' })).json as KeptResponse).stopped, false);
  assert.equal(rig.events.filter((event) => event.kind === 'kept').length, 1);
  await rig.agent([note('st_1', 'Agent 21')]);
  await until('the event', () => agentEvents(rig).length > 0);
  assert.equal(byId(await rig.items()).get('st_1')?.text, 'Agent 21', 'dismissing the message does not start it again');

  await sleep(5);
  await rig.turn('turn-started');
  await rig.user([{ op: 'set', id: 'st_1', props: { text: 'Mine again' } }]);
  const seen = agentEvents(rig).length;
  await rig.agent([note('st_1', 'Agent 22')]);
  await until('the event', () => agentEvents(rig).length > seen);
  assert.equal(byId(await rig.items()).get('st_1')?.text, 'Mine again');
});

test('with no turn running nothing is held and nothing is written beside the board', { timeout: 30_000 }, async (t) => {
  const rig = await start(t, await scratch(t));
  await rig.user([{ op: 'set', id: 'st_1', props: { text: 'Mine' } }]);
  await rig.agent([note('st_1', 'Agent')]);
  await until('the event', () => agentEvents(rig).length > 0);
  assert.equal(await rig.text(), boardOf([note('st_1', 'Agent')]));
  assert.ok(!(await readdir(path.join(rig.dir, '.chamber'))).some((name) => name.startsWith('held')));
  assert.equal(rig.service.ctx.guard?.settle('ideas', ['board.json']), undefined, 'nothing to wait for');
});

test('a canvas’s drawings are kept the same way, the first one too', { timeout: 30_000 }, async (t) => {
  const rig = await start(t, await scratch(t));
  const { slug } = await rig.service.ctx.store.create({ kind: 'canvas', title: 'Shop', sessionId: CHAT });
  const file = path.join(rig.service.ctx.settings.root(), slug, 'drawings.json');
  await until('the canvas is linked', () => rig.service.ctx.designIndex.bySession(CHAT).includes(slug));
  await sleep(300);
  await rig.turn('turn-started');
  const saved = await rig.call('GET', `/designs/${slug}/drawings`);
  const { sha, text } = saved.json as { sha: string; text: string };
  const wall = (JSON.parse(text) as { pages: { id: string }[] }).pages[0]?.id ?? 'main';
  const added = await rig.call('POST', `/designs/${slug}/drawings/patch`, {
    base: sha,
    writer: 'w_guardtest1',
    seq: 1,
    ops: [{ op: 'add', page: wall, item: { id: 'st_u', type: 'text', x: 0, y: 0, w: 200, h: 40, text: 'Mine' } }],
  });
  assert.equal(added.status, 200, JSON.stringify(added.json));
  const page = (JSON.parse(await readFile(file, 'utf8')) as { pages: { id: string; title: string }[] }).pages[0];
  await writeFile(file, `${JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ ...page, items: [note('st_a', 'Agent', 400)] }] })}\n`);
  await until('the event', () => rig.events.some((event) => event.kind === 'files' && event.origin !== 'user' && event.files?.includes('drawings.json') === true));
  const items = byId((JSON.parse(await readFile(file, 'utf8')) as { pages: { items: Item[] }[] }).pages[0]?.items ?? []);
  assert.deepEqual([items.get('st_u')?.text, items.get('st_a')?.text], ['Mine', 'Agent']);
});

test('Use the agent’s on a page the user added takes the page’s notes off the list, and they stay away', { timeout: 30_000 }, async (t) => {
  const rig = await start(t, await scratch(t));
  await rig.turn('turn-started');
  await rig.user([
    { op: 'page-add', page: { id: 'pg_u', title: 'Mine', parent: null }, index: 1 },
    { op: 'add', page: 'pg_u', item: note('st_u', 'On my page') as never },
    { op: 'set', id: 'st_1', props: { text: 'Mine' } },
  ]);
  await rig.agent(FIRST);
  await until('the list', async () => (await rig.kept()).entries.length === 3);
  const page = (await rig.kept()).entries.find((entry) => entry.what.where === 'Mine' && entry.what.words === 'Mine');
  assert.ok(page !== undefined);
  const answer = await rig.act({ id: page.id, action: 'use-agents' });
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  assert.deepEqual((answer.json as KeptResponse).entries.map((entry) => entry.what.where), ['Ideas']);
  const seen = agentEvents(rig).length;
  await rig.agent([...FIRST, note('st_a', 'New', 1500)]);
  await until('the event', () => agentEvents(rig).length > seen);
  assert.ok(!(await rig.text()).includes('On my page'));
  assert.ok((await rig.kept()).entries.every((entry) => entry.state === 'kept'));
});

test('a turn that ended before the service stopped protects nothing after it', { timeout: 30_000 }, async (t) => {
  const tmp = await scratch(t);
  const first = await start(t, tmp);
  await first.turn('turn-started');
  await first.turn('turn-finished');
  await first.stop();
  assert.deepEqual(JSON.parse(await readFile(tmp.at('running-turns.json'), 'utf8')), { v: 1, turns: [] });
  const rig = await start(t, tmp);
  await rig.user([{ op: 'set', id: 'st_1', props: { text: 'Mine' } }]);
  await rig.agent([note('st_1', 'Agent')]);
  await until('the event', () => agentEvents(rig).length > 0);
  assert.equal(await rig.text(), boardOf([note('st_1', 'Agent')]));
  assert.ok(!(await readdir(path.join(rig.dir, '.chamber'))).some((name) => name.startsWith('held')));
});

test('Use the agent’s always saves a version with the user’s words first, however new the last one is', { timeout: 30_000 }, async (t) => {
  const rig = await start(t, await scratch(t));
  const versions = ensureArtifactVersions(rig.service.ctx);
  const ids = async (): Promise<string[]> => (await versions.list('ideas')).versions.map((one) => one.id);
  await rig.turn('turn-started');
  await rig.user([{ op: 'set', id: 'st_1', props: { text: 'Only the user wrote this' } }]);
  await rig.agent([note('st_1', 'Agent'), ...FIRST.slice(1)]);
  await until('the list', async () => (await rig.kept()).entries.length === 1);
  const [entry] = (await rig.kept()).entries;
  assert.ok(entry !== undefined);
  const mine = await rig.text();
  assert.match(mine, /Only the user wrote this/);

  const had = new Set(await ids());
  assert.equal((await rig.act({ id: entry.id, action: 'use-agents' })).status, 200);
  assert.ok(!(await rig.text()).includes('Only the user wrote this'));
  const added = (await ids()).filter((id) => !had.has(id));
  assert.equal(added.length, 1, 'a version of its own');
  await versions.restore('ideas', added[0] ?? '');
  assert.equal(await rig.text(), mine, 'and restoring it brings the words back');
});
