// QA of WP-S-F component groups: the count as a number (24 saved, 25 refused, 26 not read), hostile ids, two saves on
// one stamp, Undo byte for byte on a system.json the agent formatted its own way, and an asset group save keeping the
// component groups (the same raw-merge writer an older build uses, so the key survives it).

import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { CreateSystemResponse, SystemEditResponse } from '../../../src/shared/api.ts';
import { COMPONENT_GONE, COMPONENT_GROUP_NAME_TAKEN, COMPONENT_TWICE } from '../../../src/shared/component-groups.ts';
import type { SystemDetail, SystemState } from '../../../src/shared/types.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerSystemEditRoutes } from '../../../src/service/routes/system-edits.ts';
import { registerSystemsRoutes } from '../../../src/service/routes/systems.ts';
import { parseSystemEditsFile } from '../../../src/service/systems/edits-file.ts';
import { createUploadStore } from '../../../src/service/uploads.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const TOKEN = 'component-groups-routes-token-0123456789';

type Answer = { status: number; json: unknown };
const messageOf = (answer: Answer): string => (answer.json as { message: string }).message;

const serve = async (t: TestContext) => {
  const tmp = await useTmpRoot(t);
  const ctx = createFakeContext({
    root: tmp.root,
    overrides: { uploads: createUploadStore(), designIndex: { all: () => [], get: () => null, bySession: () => [], ready: async () => true, dispose: async () => undefined } },
  });
  t.after(() => ctx.dispose());
  const router = createRouter({ token: TOKEN, log: ctx.log });
  registerSystemsRoutes(router, ctx);
  registerSystemEditRoutes(router, ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call = async (method: string, url: string, body?: unknown, token: string | null = TOKEN): Promise<Answer> => {
    const answer = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: { ...(token === null ? {} : { authorization: `Bearer ${token}` }), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: answer.status, json: (await answer.json()) as unknown };
  };
  const made = await call('POST', '/systems', { name: 'Acme', brand: true });
  assert.equal((made.json as CreateSystemResponse).id, 'acme', JSON.stringify(made.json));
  const at = (rel: string): string => tmp.at(`_systems/acme/${rel}`);
  const json = JSON.parse(await readFile(at('system.json'), 'utf8')) as Record<string, unknown>;
  const components = [
    { id: 'button', name: 'Button' },
    { id: 'input', name: 'Input' },
    { id: 'card', name: 'Card' },
  ];
  await writeFile(at('system.json'), `${JSON.stringify({ ...json, components, futureKey: 'kept' }, null, 2)}\n`);
  const detail = async (): Promise<SystemDetail> => (await call('GET', '/systems/acme')).json as SystemDetail;
  const save = async (stamp: string | null, componentGroups: unknown, token: string | null = TOKEN): Promise<Answer> =>
    call('POST', '/systems/acme/edits', { op: 'save', stamps: { systemJson: stamp }, componentGroups }, token);
  const groupsOf = (one: SystemDetail): [string, boolean, string[]][] => (one.componentGroups ?? []).map((group) => [group.id, group.virtual, group.components]);
  return { tmp, call, at, detail, save, groupsOf };
};


const g = (id: string, name: string, components: string[] = []) => ({ id, name, components });
const many = (count: number) => Array.from({ length: count }, (_, index) => g(`g${index}`, `Group ${index}`));

test('24 groups save; 25 are refused with the sentence; 26 are not read; nothing is written by a refusal', async (t) => {
  const { at, detail, save } = await serve(t);
  const stamp = (await detail()).stamps.systemJson ?? null;
  const before = await readFile(at('system.json'), 'utf8');
  const tooMany = await save(stamp, many(25));
  assert.deepEqual([tooMany.status, messageOf(tooMany)], [422, 'A design system holds up to 24 component groups.']);
  assert.equal((await save(stamp, many(26))).status, 400);
  for (const hostile of [[g('__proto__', 'P')], [g('a', 'A'), g('a', 'B')], [g('A', 'A')], [g('a\u0000', 'A')], [g('a', 'A‮gnp')], [g('a', 'A\nB')], [g('a', 'A', Array.from({ length: 201 }, (_, index) => `c${index}`))], [{ id: 'a', name: 'A' }]]) {
    const answer = await save(stamp, hostile);
    assert.ok(answer.status === 400 || answer.status === 422, `${JSON.stringify(hostile).slice(0, 80)}: ${answer.status}`);
  }
  assert.equal(await readFile(at('system.json'), 'utf8'), before);
  const saved = await save(stamp, many(24));
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  assert.equal((await detail()).componentGroups?.filter((group) => !group.virtual).length, 24);
});

test('two saves on one stamp: one wins, the other is stale; Undo puts back the exact bytes the agent wrote', async (t) => {
  const { at, call, detail, save } = await serve(t);
  const odd = (await readFile(at('system.json'), 'utf8')).replace(/\n/g, '\r\n').replace(/ {2}/g, '\t').trimEnd();
  await writeFile(at('system.json'), odd);
  const stamp = (await detail()).stamps.systemJson ?? null;
  const both = await Promise.all([save(stamp, [g('a', 'A', ['button'])]), save(stamp, [g('b', 'B', ['card'])])]);
  assert.deepEqual(both.map((one) => one.status).sort(), [200, 409]);
  const won = both.find((one) => one.status === 200);
  assert.ok(won !== undefined);
  assert.equal((await detail()).componentGroups?.filter((group) => !group.virtual).length, 1);
  const undone = await call('POST', `/systems/acme/edits/${(won.json as SystemEditResponse).edit.id}/undo`, {});
  assert.equal(undone.status, 200, JSON.stringify(undone.json));
  assert.equal(await readFile(at('system.json'), 'utf8'), odd);
});

test('a save of something else (asset groups) keeps the component groups and a key the agent put on one', async (t) => {
  const { at, call, detail } = await serve(t);
  const json = JSON.parse(await readFile(at('system.json'), 'utf8')) as Record<string, unknown>;
  const componentGroups = [{ id: 'forms', name: 'Forms', components: ['input'], note: 'kept' }];
  await writeFile(at('system.json'), `${JSON.stringify({ ...json, componentGroups }, null, 2)}\n`);
  const stamp = (await detail()).stamps.systemJson ?? null;
  const answer = await call('POST', '/systems/acme/edits', { op: 'save', stamps: { systemJson: stamp }, assetGroups: [{ id: 'shots', name: 'Shots', tile: 'm', items: [] }] });
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  const written = JSON.parse(await readFile(at('system.json'), 'utf8')) as Record<string, unknown>;
  assert.deepEqual(written.componentGroups, componentGroups);
  assert.equal(written.futureKey, 'kept');
});
