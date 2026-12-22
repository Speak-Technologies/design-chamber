// Issue #69, end to end: an ordinary chat (no `/design`, no chip) makes a design and checks it with the
// real `dc` command; a comment the user then sends goes to that chat, not to a new one. The composed
// service as main.ts serves it, the CLI as a process, and the page's own send flow against it.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { GuestSessionLinkedItem } from '@openchamber/sdk';

import { createFakeHost } from '../../../src/guest/fake-services.ts';
import { createFlows } from '../../../src/guest/flows.ts';
import { createGuestHost } from '../../../src/guest/host.ts';
import { createServiceClient } from '../../../src/guest/service-client.ts';
import { ensureArtifactStore } from '../../../src/service/artifacts/store.ts';
import { composeService, type ComposedService } from '../../../src/service/compose.ts';
import type { Logger } from '../../../src/service/context.ts';
import { createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const TOKEN = 'chat-claims-e2e-token';
const CHAT = 'ses_plainChat0001AbCdEf';
const HTML = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tea</title></head><body><h1>Tea</h1></body></html>';
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

type Running = { tmp: TmpRoot; root: string; service: ComposedService; logs: string[]; url: string };

const start = async (t: TestContext): Promise<Running> => {
  const tmp = await useTmpRoot(t);
  const root = tmp.at('designs');
  await mkdir(root, { recursive: true });
  const settingsPath = tmp.at('settings.json');
  await writeFile(settingsPath, `${JSON.stringify({ version: 1, root })}\n`, 'utf8');
  const logs: string[] = [];
  const line = (event: string, fields?: object): void => void logs.push(JSON.stringify({ event, fields }));
  const log: Logger = { info: line, warn: line, error: line };
  const service = await composeService({ token: TOKEN, log, packageRoot: REPO_ROOT, version: '0.0.0-test', env: { DC_SETTINGS_PATH: settingsPath }, homeDir: tmp.at('home') });
  t.after(() => service.dispose());
  const server = createServiceServer(service.router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  return { tmp, root, service, logs, url: `http://127.0.0.1:${port}` };
};

const turn = async (run: Running, type: 'turn-started' | 'turn-finished', sessionId: string, linked: GuestSessionLinkedItem[] = []): Promise<void> => {
  const response = await fetch(`${run.url}/session-events`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ v: 1, requestId: 'r', event: { id: 'e', type, at: Date.now(), session: { id: sessionId, parentId: null }, project: { directory: null }, linked } }),
  });
  assert.equal(await response.text(), '{"ok":true}');
};

/** The files as an agent writes them, `sessionId: null` as the guide's example says. */
const agentWrites = async (run: Running, slug: string): Promise<void> => {
  const now = new Date().toISOString();
  await run.tmp.write(`designs/${slug}/design.json`, {
    version: 1, kind: 'page', title: 'Tea', created: now, updated: now, brief: '', sessionId: null, projectDirectory: null, preset: null, entry: 'index.html',
    viewports: [{ id: 'laptop', label: 'Laptop', width: 1280, height: 800 }], designSystem: { confirmed: false }, comments: [],
  });
  await run.tmp.write(`designs/${slug}/index.html`, HTML);
};

/** `dc check <slug> --static` as OpenCode runs a shell command for a chat: the chat's id is in the environment. */
const dcCheck = (run: Running, slug: string, sessionId: string | null): void => {
  const { OPENCODE_SESSION_ID: _own, ...env } = process.env;
  const result = spawnSync(process.execPath, [path.join(REPO_ROOT, 'src', 'cli', 'dc.ts'), '--root', run.root, 'check', slug, '--static'], {
    encoding: 'utf8',
    timeout: 60_000,
    env: { ...env, DC_SETTINGS_PATH: run.tmp.at('settings.json'), ...(sessionId === null ? {} : { OPENCODE_SESSION_ID: sessionId }) },
  });
  assert.ok(result.status === 0 || result.status === 1, `the check ran: ${result.stderr}`);
};

const chatOf = async (run: Running, slug: string): Promise<string | null> => (await run.service.ctx.store.get(slug)).design.sessionId;
const waitForChat = async (run: Running, slug: string, ms = 8000): Promise<string | null> => {
  for (let waited = 0; waited < ms; waited += 50) {
    const chat = await chatOf(run, slug);
    if (chat !== null) return chat;
    await sleep(50);
  }
  return null;
};
const claimsLeft = (run: Running): Promise<string[]> => readdir(path.join(run.root, '.chamber', 'chat-claims')).catch(() => []);

/** The page's flows with the real service behind the host. */
const pageFlows = (run: Running) => {
  const host = createFakeHost({ knownSessions: [CHAT] });
  host.serviceRequest = async (request) => {
    const url = new URL(request.path, run.url);
    for (const [key, value] of Object.entries(request.query ?? {})) url.searchParams.set(key, value);
    const response = await fetch(url, { method: request.method, headers: { authorization: `Bearer ${TOKEN}` }, ...(request.body === undefined ? {} : { body: request.body }) });
    return { status: response.status, body: await response.text() };
  };
  host.emitReady();
  return { host, flows: createFlows({ host: createGuestHost(host), client: createServiceClient(host) }) };
};

test('issue #69: a plain chat makes a design and checks it; the first comment goes to that chat', { timeout: 60_000 }, async (t) => {
  const run = await start(t);
  await turn(run, 'turn-started', CHAT);
  await agentWrites(run, 'tea');
  dcCheck(run, 'tea', CHAT);
  // The link lands while the chat is still working: the check itself brings it, no turn end needed.
  assert.equal(await waitForChat(run, 'tea'), CHAT);

  await run.service.ctx.store.addComment('tea', {
    screen: null,
    viewport: 'laptop',
    anchor: { selector: 'h1', text: 'Tea', html: '<h1>', rect: { x: 0, y: 0, w: 10, h: 10 }, point: { x: 0.5, y: 0.5 } },
    body: 'Bigger title',
  });
  const { host, flows } = pageFlows(run);
  const sent = await flows.sendComments('tea');
  assert.equal(sent.sessionId, CHAT);
  assert.equal(sent.outcome, 'outbox');
  assert.deepEqual(host.callsOf('openSession'), [[CHAT]]);
  assert.equal(host.callsOf('startSession').length, 0, 'no new chat');

  // Everything the claim left is gone, design.json says the chat, and no log line holds the whole id.
  for (let waited = 0; waited < 3000 && (await claimsLeft(run)).length > 0; waited += 50) await sleep(50);
  assert.deepEqual(await claimsLeft(run), []);
  assert.equal((JSON.parse(await run.tmp.read('designs/tea/design.json')) as { sessionId: string }).sessionId, CHAT);
  assert.ok(!run.logs.some((entry) => entry.includes(CHAT)));
});

test('a check of an old design, a check with no chat and a check by a handoff chat link nothing', { timeout: 60_000 }, async (t) => {
  const run = await start(t);
  await agentWrites(run, 'old');
  await sleep(50);
  await turn(run, 'turn-started', CHAT);
  dcCheck(run, 'old', CHAT);
  await agentWrites(run, 'nobody');
  dcCheck(run, 'nobody', null);
  const coding = 'ses_codingChat001AbCdEf';
  await turn(run, 'turn-started', coding, [{ id: 'guest:design-chamber:handoff:tea', kind: 'guest', url: 'https://design-chamber.invalid/design/tea' }]);
  await agentWrites(run, 'built');
  dcCheck(run, 'built', coding);
  await turn(run, 'turn-finished', coding);
  await turn(run, 'turn-finished', CHAT);
  for (let waited = 0; waited < 5000 && (await claimsLeft(run)).length > 0; waited += 50) await sleep(50);
  assert.deepEqual(await claimsLeft(run), [], 'settled, not waiting');
  for (const slug of ['old', 'nobody', 'built']) assert.equal(await chatOf(run, slug), null, slug);
});

/** The chat the library shows for an item, as every screen reads it. */
const itemChat = async (run: Running, slug: string): Promise<string | null> => (await ensureArtifactStore(run.service.ctx).detail(slug)).summary.sessionId;

for (const [type, writes] of [
  ['whiteboard', { 'board.json': { schema: 'design-chamber/board@1', pages: [{ id: 'main', name: 'Main', items: [{ id: 'one', type: 'sticky', x: 0, y: 0, text: 'Tea' }] }] } }],
  ['data', { 'data.json': { schema: 'design-chamber/data@1' } }],
] as const) {
  test(`a ${type} a plain chat makes and checks is linked while the chat works, and an ask goes to that chat`, { timeout: 60_000 }, async (t) => {
    const run = await start(t);
    await turn(run, 'turn-started', CHAT);
    await run.tmp.write('designs/ideas/artifact.json', { schema: 'design-chamber/artifact@1', type, title: 'Ideas' });
    for (const [file, content] of Object.entries(writes)) await run.tmp.write(`designs/ideas/${file}`, content);
    dcCheck(run, 'ideas', CHAT);
    for (let waited = 0; waited < 8000 && (await itemChat(run, 'ideas')) === null; waited += 50) await sleep(50);
    assert.equal(await itemChat(run, 'ideas'), CHAT);
    const { host, flows } = pageFlows(run);
    const sent = await flows.ask('ideas', { text: 'Group these' });
    assert.deepEqual([sent.outcome, sent.sessionId], ['outbox', CHAT]);
    assert.equal(host.callsOf('startSession').length, 0, 'no new chat');
    for (let waited = 0; waited < 3000 && (await claimsLeft(run)).length > 0; waited += 50) await sleep(50);
    assert.deepEqual(await claimsLeft(run), []);
  });

  test(`a ${type} made with its command is linked to the chat its chip is on, once`, { timeout: 60_000 }, async (t) => {
    const run = await start(t);
    const response = await fetch(`${run.url}/chip`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ kind: type, brief: 'Tea ideas', projectDirectory: null }) });
    const { slug, chip } = (await response.json()) as { slug: string; chip: { id: string; url: string } };
    assert.equal(response.status, 200, `${type}: made`);
    // Safe: the service reads `id`, `kind` and `url` of a linked item only.
    const linked = [{ id: `guest:design-chamber:${chip.id}`, kind: 'guest', url: chip.url } as unknown as GuestSessionLinkedItem];
    await turn(run, 'turn-started', CHAT, linked);
    for (let waited = 0; waited < 5000 && (await itemChat(run, slug)) === null; waited += 50) await sleep(50);
    assert.equal(await itemChat(run, slug), CHAT);
    await turn(run, 'turn-started', 'ses_otherChat0001AbCdEf', linked);
    await turn(run, 'turn-finished', 'ses_otherChat0001AbCdEf', linked);
    await sleep(200);
    assert.equal(await itemChat(run, slug), CHAT, 'never moved');
    assert.ok(!run.logs.some((entry) => entry.includes('session-links.failed')));
  });
}
