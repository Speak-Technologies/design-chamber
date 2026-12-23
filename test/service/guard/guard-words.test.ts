// The user's words when the user and the agent take turns on the same things, on the real composed service
// (documentation/specs/phase-5-watch.md, B3): a scratch designs folder, the real
// watcher, the real save route and the host's turn events. The agent is a plain `writeFile`, as it is in life.

import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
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
const agentEvents = (rig: Rig): ChangeEvent[] => rig.events.filter((event) => event.kind === 'files' && event.origin !== 'user' && event.files?.includes('board.json') === true);

const LIMIT = { timeout: 30_000 };
const table = (rows: string[][]): Item => ({ id: 'tb_1', type: 'table', x: 0, y: 900, rows });
const doc = (pages: [string, Item[]][]): string => JSON.stringify({ schema: 'design-chamber/board@1', pages: pages.map(([id, items]) => ({ id, title: id, items })) });
/** The agent saves the file, and the guard is done with it. */
const save = async (rig: Rig, text: string): Promise<void> => {
  const seen = agentEvents(rig).length;
  await writeFile(rig.file, text);
  await until('the save', () => agentEvents(rig).length > seen);
  await sleep(500);
};
const cell = (value: string): BoardOp[] => [{ op: 'cells', id: 'tb_1', cells: [{ r: 1, c: 0, value }] }];

test('a table cell the user wrote twice: the last words stay when the agent reads them and saves again', LIMIT, async (t) => {
  const rig = await start(t, await scratch(t));
  await save(rig, doc([['pg_1', [...FIRST, table([['a', 'b'], ['c', 'd']])]]]));
  await rig.turn('turn-started');
  await rig.user(cell('First words'));
  await rig.user(cell('Last words'));
  await save(rig, doc([['pg_1', [...FIRST, table([['a', 'b'], ['c', 'agent']])]]]));
  assert.match(await rig.text(), /Last words/, 'after the old copy');
  await save(rig, doc([['pg_1', [...FIRST, table([['a', 'b'], ['Last words', 'agent']]), note('st_a', 'New', 1500)]]]));
  assert.match(await rig.text(), /Last words/, 'after a save that had the last words in it');
});

test('the agent moved the notes to another page and the user removes the old one: the notes stay', LIMIT, async (t) => {
  const rig = await start(t, await scratch(t));
  await save(rig, doc([['pg_1', FIRST], ['pg_2', []]]));
  await rig.turn('turn-started');
  await rig.user([{ op: 'set', id: 'st_1', props: { text: 'Mine' } }]);
  const moved = FIRST.map((item) => (item.id === 'st_1' ? { ...item, text: 'Mine' } : item));
  await save(rig, doc([['pg_1', []], ['pg_2', moved]]));
  await rig.user([{ op: 'page-remove', id: 'pg_1' }]);
  await save(rig, doc([['pg_2', [...moved, note('st_a', 'New', 1500)]]]));
  const text = await rig.text();
  assert.match(text, /Mine/);
  assert.match(text, /Drop me/);
});

test('the agent moved a topic out and the user removes the one it was under: the topic stays', LIMIT, async (t) => {
  const rig = await start(t, await scratch(t));
  const map = (children: unknown[]): Item => ({ id: 'mm_1', type: 'mindmap', x: 0, y: 900, root: { id: 't_0', text: 'Root', children } });
  await save(rig, doc([['pg_1', [...FIRST, map([{ id: 't_1', text: 'Old group', children: [{ id: 't_2', text: 'Keep me' }] }])]]]));
  await rig.turn('turn-started');
  await rig.user([{ op: 'topic-set', map: 'mm_1', id: 't_2', props: { text: 'Keep my words' } }]);
  await save(rig, doc([['pg_1', [...FIRST, map([{ id: 't_1', text: 'Old group' }, { id: 't_2', text: 'Keep my words' }])]]]));
  await rig.user([{ op: 'topic-remove', map: 'mm_1', id: 't_1' }]);
  await save(rig, doc([['pg_1', [...FIRST, map([{ id: 't_2', text: 'Keep my words' }]), note('st_a', 'New', 1500)]]]));
  assert.match(await rig.text(), /Keep my words/);
});

test('the agent’s note on the user’s new page: the user’s colour stays and the agent’s later words land', LIMIT, async (t) => {
  const rig = await start(t, await scratch(t));
  await rig.turn('turn-started');
  await rig.user([{ op: 'page-add', page: { id: 'pg_u', title: 'Mine', parent: null }, index: 1 }]);
  await save(rig, doc([['pg_1', FIRST], ['pg_u', [note('st_a', 'Draft', 0)]]]).replace('"title":"pg_u"', '"title":"Mine"'));
  await rig.user([{ op: 'set', id: 'st_a', props: { color: 'pink' } }]);
  await save(rig, doc([['pg_1', FIRST], ['pg_u', [{ ...note('st_a', 'Final words', 0), color: 'pink' }]]]).replace('"title":"pg_u"', '"title":"Mine"'));
  const text = await rig.text();
  assert.match(text, /pink/);
  assert.match(text, /Final words/);
});

test('a table cell the user wrote twice, and the agent read the last words before its first save', LIMIT, async (t) => {
  const rig = await start(t, await scratch(t));
  await save(rig, doc([['pg_1', [...FIRST, table([['a', 'b'], ['c', 'd']])]]]));
  await rig.turn('turn-started');
  await rig.user(cell('First words'));
  await rig.user(cell('Last words'));
  await save(rig, doc([['pg_1', [...FIRST, table([['a', 'b'], ['Last words', 'agent']])]]]));
  assert.match(await rig.text(), /Last words/);
});

test('before the guard writes over a file, Versions has it as the user last saved it, once', LIMIT, async (t) => {
  const rig = await start(t, await scratch(t));
  const versions = ensureArtifactVersions(rig.service.ctx);
  const holding = async (sha: string): Promise<number> => {
    const { versions: all } = await versions.list('ideas');
    const files = await Promise.all(all.map(async ({ id }) => (await versions.readTree('ideas', id)).entry.files['board.json']));
    return files.filter((one) => one === sha).length;
  };
  await rig.turn('turn-started');
  const agent = [...FIRST, note('st_a', 'New', 1500)];
  const says = async (text: string): Promise<string> => {
    await rig.user([{ op: 'set', id: 'st_1', props: { text } }]);
    return sha256(await rig.text());
  };
  const first = await says('First words');
  await rig.agent(agent);
  await until('the first put-back', async () => /First words/.test(await rig.text()));
  assert.equal(await holding(first), 1);
  // Only the first put-back of a turn takes a version of the agent's file; the user's own is there each time.
  const second = await says('Last words');
  for (const text of ['One', 'Two']) {
    await save(rig, boardOf([...agent, note('st_b', text, 1800)]));
    assert.match(await rig.text(), /Last words/);
    assert.equal(await holding(second), 1, text);
  }
  assert.equal(await holding(first), 1);
});

// ---- words that can't go back into the board are in Versions, and listed ----

const PLAN = [['Plan', 'Price'], ['Free', '0'], ['Pro', '10']];
const withTable = (rows: string[][]): string => boardOf([...FIRST, table(rows)]);
/** The agent's older copy, with a column of its own: the user's cell has no sure place in it. */
const WIDER = withTable([['Plan', 'New', 'Price'], ['Free', 'x', '0'], ['Pro', 'y', '10']]);
const price: BoardOp[] = [{ op: 'cells', id: 'tb_1', cells: [{ r: 2, c: 1, value: 'My price' }] }];
/** How many versions hold the board exactly as `text`. */
const versionsWith = async (rig: Rig, text: string): Promise<number> => {
  const versions = ensureArtifactVersions(rig.service.ctx);
  const { versions: all } = await versions.list('ideas');
  const files = await Promise.all(all.map(async ({ id }) => (await versions.readTree('ideas', id)).entry.files['board.json']));
  return files.filter((one) => one === sha256(text)).length;
};
const lines = async (rig: Rig): Promise<string[]> => (await rig.kept()).entries.map((entry) => `${entry.state}: ${entry.what.words}`);

test('a table the agent reshaped has no place for the user’s cell: it is listed, and Versions has the user’s board', LIMIT, async (t) => {
  const rig = await start(t, await scratch(t));
  await save(rig, withTable(PLAN));
  await rig.turn('turn-started');
  await rig.user(price);
  const mine = await rig.text();
  await save(rig, WIDER);
  assert.equal(await rig.text(), WIDER);
  assert.deepEqual(await lines(rig), ['lost: table']);
  assert.equal(await versionsWith(rig, mine), 1);
});

test('the same when the user saves on top of it before anyone looked', LIMIT, async (t) => {
  for (const wait of [0, 20]) {
    const rig = await start(t, await scratch(t));
    await save(rig, withTable(PLAN));
    await rig.turn('turn-started');
    await rig.user(price);
    const mine = await rig.text();
    await writeFile(rig.file, WIDER);
    await sleep(wait);
    await rig.user([{ op: 'set', id: 'st_1', props: { text: 'Typing on' } }]);
    await until('the line', async () => (await lines(rig)).includes('lost: table'));
    assert.match(await rig.text(), /Typing on/);
    assert.equal(await versionsWith(rig, mine), 1, `after ${wait} ms`);
    await rig.stop();
  }
});

test('the user fills the empty last row and the agent’s older copy has a new row on top: in the board, or listed and in Versions', LIMIT, async (t) => {
  const rig = await start(t, await scratch(t));
  await save(rig, withTable([...PLAN, ['', '']]));
  await rig.turn('turn-started');
  await rig.user([{ op: 'cells', id: 'tb_1', cells: [{ r: 3, c: 0, value: 'My plan' }] }]);
  const mine = await rig.text();
  await save(rig, withTable([['Plan', 'Price'], ['Starter', '5'], ['Free', '0'], ['Pro', '10'], ['', '']]));
  await rig.turn('turn-finished');
  await sleep(600);
  if (/My plan/.test(await rig.text())) return;
  assert.deepEqual(await lines(rig), ['lost: table']);
  assert.equal(await versionsWith(rig, mine), 1);
});

test('the agent leaves a board that does not open: at the turn’s end the held edits are listed as lost, and Versions has the user’s board', LIMIT, async (t) => {
  const broken: [what: string, leave: (file: string) => Promise<void>][] = [
    ['half a file', (file) => writeFile(file, '{ "schema": "design-chamber/board@1", "pages": [')],
    ['a newer build’s', (file) => writeFile(file, boardOf(FIRST).replace('board@1', 'board@2'))],
    ['none', (file) => rm(file)],
  ];
  for (const [what, leave] of broken) {
    const rig = await start(t, await scratch(t));
    await rig.turn('turn-started');
    await rig.user([{ op: 'set', id: 'st_1', props: { text: 'My words' } }]);
    const mine = await rig.text();
    await leave(rig.file);
    const left = await readFile(rig.file, 'utf8').catch(() => null);
    await sleep(600);
    assert.deepEqual(await lines(rig), [], `${what}: the agent may be half way`);
    await rig.turn('turn-finished');
    await until(`${what}: the line`, async () => (await lines(rig)).length > 0);
    assert.deepEqual(await lines(rig), ['lost: My words'], what);
    assert.equal(await versionsWith(rig, mine), 1, what);
    assert.equal(await readFile(rig.file, 'utf8').catch(() => null), left, `${what}: the agent’s file is left as it is`);
    await rig.stop();
  }
});
