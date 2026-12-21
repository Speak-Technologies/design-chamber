// Phase 4 S4 component groups over HTTP: the detail shows none until some are written, then the groups and Other; the
// user's save through POST /systems/:id/edits (`op: 'save'` with `componentGroups`) is stamp-checked, takes a version,
// writes one ledger line, keeps unknown keys, refuses broken groups with a sentence, and Undo puts system.json back. A
// repo-backed system refuses it with 422 read-only.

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

test('no groups until some are written; a save is stamp-checked, versioned, in the ledger, keeps unknown keys, and Undo puts it back', async (t) => {
  const { at, call, detail, save, groupsOf } = await serve(t);
  const first = await detail();
  assert.deepEqual(first.componentGroups, []);
  const before = await readFile(at('system.json'), 'utf8');
  const stamp = first.stamps.systemJson ?? null;
  for (const token of [null, 'wrong-token']) assert.equal((await save(stamp, [], token)).status, 401);
  const answer = await save(stamp, [{ id: 'forms', name: ' Forms ', components: ['input', 'button'] }]);
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  const edit = answer.json as SystemEditResponse;
  assert.equal(edit.edit.undoable, true);
  assert.ok(edit.version !== null, 'a version before the change');
  const written = JSON.parse(await readFile(at('system.json'), 'utf8')) as Record<string, unknown>;
  assert.deepEqual(written.componentGroups, [{ id: 'forms', name: 'Forms', components: ['input', 'button'] }]);
  assert.equal(written.futureKey, 'kept');
  assert.deepEqual(groupsOf(await detail()), [
    ['forms', false, ['input', 'button']],
    ['_other', true, ['card']],
  ]);
  const ledger = parseSystemEditsFile(JSON.parse(await readFile(at('.chamber/edits.json'), 'utf8')) as unknown).file.ledger;
  assert.deepEqual(
    ledger.map((entry) => ('what' in entry ? entry.what : entry.kind)),
    ['the component groups (added "Forms")'],
  );
  const stale = await save(stamp, []);
  assert.deepEqual([stale.status, messageOf(stale)], [409, 'Acme changed while you were editing. Nothing was saved.']);
  const undone = await call('POST', `/systems/acme/edits/${edit.edit.id}/undo`, {});
  assert.equal(undone.status, 200, JSON.stringify(undone.json));
  assert.equal(await readFile(at('system.json'), 'utf8'), before);
});

test('broken groups are refused with a sentence and nothing is written', async (t) => {
  const { at, call, detail, save } = await serve(t);
  const stamp = (await detail()).stamps.systemJson ?? null;
  const g = (id: string, name: string, components: string[] = []) => ({ id, name, components });
  const refusals: [unknown, number, string | null][] = [
    [[g('a', 'A', ['button']), g('b', 'B', ['button'])], 422, COMPONENT_TWICE],
    [[g('a', 'Café'), g('b', 'CAFÉ')], 422, COMPONENT_GROUP_NAME_TAKEN],
    [[g('a', 'A', ['ghost'])], 409, COMPONENT_GONE],
    [[g('_other', 'Other')], 422, null],
    [[g('a', '')], 422, null],
    [[{ ...g('a', 'A'), extra: true }], 400, null],
    [{ a: 1 }, 400, null],
  ];
  const before = await readFile(at('system.json'), 'utf8');
  for (const [groups, status, sentence] of refusals) {
    const answer = await save(stamp, groups);
    assert.equal(answer.status, status, `${JSON.stringify(groups)}: ${JSON.stringify(answer.json)}`);
    if (sentence !== null) assert.equal(messageOf(answer), sentence);
  }
  assert.equal((await call('POST', '/systems/acme/edits', { op: 'save', stamps: {}, componentGroups: [] })).status, 400);
  assert.equal(await readFile(at('system.json'), 'utf8'), before);
});

test('a repo-backed system refuses a component group save with 422 read-only', async (t) => {
  const { tmp, at, detail, save } = await serve(t);
  const stamp = (await detail()).stamps.systemJson ?? null;
  const state = JSON.parse(await readFile(at('.chamber/state.json'), 'utf8')) as SystemState;
  const home = { kind: 'repo', directory: path.join(tmp.root, 'shop'), folder: 'design-system', livingPage: 'design-system/index.html', adoptedAt: '2026-11-20T10:00:00.000Z' };
  await writeFile(at('.chamber/state.json'), `${JSON.stringify({ ...state, home }, null, 2)}\n`);
  const before = await readFile(at('system.json'), 'utf8');
  const answer = await save(stamp, []);
  assert.deepEqual([answer.status, messageOf(answer)], [422, 'Acme lives in shop. Change the values there, or ask the agent here.']);
  assert.equal(await readFile(at('system.json'), 'utf8'), before);
});
