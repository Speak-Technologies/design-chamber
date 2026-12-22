// A DesignCard in a chat over the real service, for every item type: the card once took a whiteboard's or a data page's
// 409 from the design route for a service that is down. Also: Work Status lists them, the rail takes an open request
// for a whiteboard, and "Updated" follows the file the agent edits.

import assert from 'node:assert/strict';
import { mkdir, utimes, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { DesignListResponse, StatusDesignsResponse } from '../../../src/shared/api.ts';
import { ServiceError, type ServiceErrorCode } from '../../../src/guest/service-client.ts';
import { composeService } from '../../../src/service/compose.ts';
import { createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { readCard, type CardClient } from '../../../src/ui/blocks/block-data.ts';
import { itemCardView } from '../../../src/ui/model/block-view-model.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { definitionWith } from '../data/data-fixtures.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };
const TOKEN = 'chat-card-token-0123456789';

const BOARD = { schema: 'design-chamber/board@1', pages: [{ id: 'p_1', title: 'Plan', items: [{ id: 'n_1', type: 'sticky', x: 0, y: 0, w: 200, h: 200, text: 'Shadow a shift' }] }] };

const serve = async (t: TestContext) => {
  const tmp = await useTmpRoot(t);
  const root = tmp.at('designs');
  const put = async (rel: string, value: unknown): Promise<void> => {
    await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await writeFile(path.join(root, rel), typeof value === 'string' ? value : JSON.stringify(value));
  };
  const item = (type: string, title: string, over: Record<string, unknown> = {}) => ({ schema: 'design-chamber/artifact@1', type, title, updated: '2026-01-01T00:00:00.000Z', ...over });
  await put('staff-plan/artifact.json', item('whiteboard', 'Staff training plan'));
  await put('staff-plan/board.json', BOARD);
  await put('sales/artifact.json', item('data', 'Sales'));
  await put('sales/data.json', definitionWith());
  await put('holo/artifact.json', item('hologram', 'Holo'));
  await put('crumb/design.json', { kind: 'page', title: 'Crumb' });
  await put('crumb/index.html', '<!doctype html><title>Crumb</title>');
  const settingsPath = tmp.at('settings.json');
  await writeFile(settingsPath, `${JSON.stringify({ version: 1, root })}\n`, 'utf8');
  const service = await composeService({ token: TOKEN, log: quiet, packageRoot: REPO_ROOT, version: '0.0.0-test', env: { DC_SETTINGS_PATH: settingsPath }, homeDir: tmp.at('home') });
  t.after(() => service.dispose());
  const server = createServiceServer(service.router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const send = async (method: string, url: string, body?: unknown): Promise<unknown> => {
    const answer = await fetch(`http://127.0.0.1:${port}${url}`, { method, headers: { authorization: `Bearer ${TOKEN}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const json = (await answer.json()) as { error?: ServiceErrorCode; message?: string };
    if (!answer.ok) throw new ServiceError(json.error ?? 'bad-response', json.message ?? '', answer.status);
    return json;
  };
  // Safe: the card's client over the wire; every answer is the real route's own JSON.
  const call = ((key: string, request?: { params?: Record<string, string> }) => {
    const [method, url] = key.split(' ') as [string, string];
    return send(method, url.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(request?.params?.[name] ?? '')));
  }) as CardClient['call'];
  return { root, send, client: { call } satisfies CardClient };
};

test('a card reads a page, a whiteboard, a data page and an unknown item as what they are, and a missing one as gone', async (t) => {
  const { client } = await serve(t);
  assert.equal((await readCard(client, 'crumb')).state, 'ready');
  const board = await readCard(client, 'staff-plan');
  assert.ok(board.state === 'item', JSON.stringify(board));
  const view = itemCardView(board.item, board.checks);
  assert.deepEqual([view.title, view.kindLabel, view.detailLine], ['Staff training plan', 'Whiteboard', '1 board page, 1 item']);
  assert.notEqual(board.checks, null, 'its own checks answer');
  const data = await readCard(client, 'sales');
  assert.ok(data.state === 'item' && data.item.type === 'data' && data.item.title === 'Sales');
  for (const slug of ['staff-plan', 'sales']) {
    const picture = await client.call('GET /designs/:slug/thumbnail', { params: { slug }, query: {} });
    assert.ok(['ready', 'pending', 'unavailable'].includes(picture.state), `${slug}: its picture answers too (${picture.state})`);
  }
  const unknown = await readCard(client, 'holo');
  assert.ok(unknown.state === 'unknown' && unknown.item.title === 'Holo');
  assert.deepEqual(await readCard(client, 'nothing-here'), { state: 'gone' });
});

test('Work Status lists the whiteboard and the data page, not the unknown item; Open takes both', async (t) => {
  const { send, root } = await serve(t);
  const now = new Date();
  await utimes(path.join(root, 'staff-plan/board.json'), now, now);
  await utimes(path.join(root, 'sales/data.json'), now, now);
  const { rows } = (await send('GET', '/status/designs')) as StatusDesignsResponse;
  assert.deepEqual(rows.map((row) => `${row.slug} ${row.kind}`).sort(), ['crumb page', 'sales data', 'staff-plan whiteboard']);
  assert.ok(rows.every((row) => row.checks !== null), 'each with its checks');
  await send('POST', '/open-request', { slug: 'staff-plan', intent: 'present' });
  assert.deepEqual(((await send('DELETE', '/open-request')) as { request: { slug: string; intent: string } }).request.slug, 'staff-plan');
  await assert.rejects(send('POST', '/open-request', { slug: 'holo' }), (error: unknown) => error instanceof ServiceError && error.status === 409);
});

test('"Updated" follows the board and the data file, not only artifact.json', async (t) => {
  const { send, root } = await serve(t);
  const at = new Date('2026-06-01T10:00:00.000Z');
  await utimes(path.join(root, 'staff-plan/board.json'), at, at);
  const old = new Date('2025-06-01T10:00:00.000Z');
  await utimes(path.join(root, 'sales/data.json'), old, old);
  const list = (await send('GET', '/designs')) as DesignListResponse;
  const updated = (slug: string): string | undefined => list.artifacts?.find((entry) => entry.slug === slug)?.updated;
  assert.equal(updated('staff-plan'), at.toISOString());
  assert.equal(updated('sales'), '2026-01-01T00:00:00.000Z', 'an older file never takes the time back');
});
