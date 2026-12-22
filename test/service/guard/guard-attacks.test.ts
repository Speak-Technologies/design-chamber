// The guard on the real composed service (documentation/specs/phase-5-watch.md, B3): a scratch designs folder, the real
// watcher, the real save route and the host's turn events. The agent is a plain `writeFile`, as it is in life.

import assert from 'node:assert/strict';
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



const LIMIT = { timeout: 60_000 };
const AGENTS = [...FIRST, note('st_a', 'Agent', 1500)];

test('a save made on the agent’s unsettled save does not hide it: the user’s earlier edits come back', LIMIT, async (t) => {
  const rig = await start(t, await scratch(t));
  await rig.turn('turn-started');
  await rig.user([{ op: 'set', id: 'st_1', props: { text: 'Mine' } }, { op: 'add', page: 'pg_1', item: note('st_u', 'User note', 1200) as never }]);
  await sleep(200);
  await rig.agent(AGENTS);
  // What the open board does after a 409: it reads the agent's file and saves its waiting change on top, at once.
  await rig.user([{ op: 'set', id: 'st_2', props: { x: 900 } }]);
  await sleep(1500);
  const items = byId(await rig.items());
  assert.equal(items.get('st_1')?.text, 'Mine');
  assert.equal(items.get('st_u')?.text, 'User note');
  assert.equal(items.get('st_2')?.x, 900);
  assert.equal(items.get('st_a')?.text, 'Agent');
});

test('an edit made after the service restarts in the middle of a turn is protected too', LIMIT, async (t) => {
  const tmp = await scratch(t);
  const first = await start(t, tmp);
  await first.turn('turn-started');
  await first.stop();
  const rig = await start(t, tmp);
  await rig.user([{ op: 'set', id: 'st_1', props: { text: 'Mine' } }]);
  await rig.agent(AGENTS);
  await until('the event', () => agentEvents(rig).length > 0);
  await sleep(300);
  assert.equal(byId(await rig.items()).get('st_1')?.text, 'Mine');
});

test('a version restored in the middle of a turn is not undone by the next save', LIMIT, async (t) => {
  const rig = await start(t, await scratch(t));
  const versions = ensureArtifactVersions(rig.service.ctx);
  const first = await versions.create('ideas', 'manual');
  assert.ok(first !== null);
  await rig.turn('turn-started');
  await rig.user([{ op: 'set', id: 'st_1', props: { text: 'Mine' } }]);
  await versions.restore('ideas', first.id);
  await sleep(300);
  await rig.agent(AGENTS);
  await until('the event', () => agentEvents(rig).some((event) => event.files !== undefined));
  await sleep(300);
  assert.equal(byId(await rig.items()).get('st_1')?.text, 'Pricing');
});

test('a put-back never comes back as the agent’s save', LIMIT, async (t) => {
  const rig = await start(t, await scratch(t));
  await rig.turn('turn-started');
  await rig.user([{ op: 'set', id: 'st_1', props: { text: 'Mine' } }]);
  await rig.agent(AGENTS);
  await sleep(1500);
  assert.equal(agentEvents(rig).length, 1);
});
