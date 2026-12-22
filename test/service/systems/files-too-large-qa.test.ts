// QA round 2 of WP-S-F finding 1 (a system too large to keep a version still moves files to the trash): what the fix's
// own tests leave open. They sit one file or one byte over the limit, so the move itself brings the system back under
// and Undo can take its version. Here the system stays over after the move, as a real one does.

import assert from 'node:assert/strict';
import { mkdir, readFile, stat, truncate, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { CreateSystemResponse, SystemEditResponse, SystemFileRow, SystemFilesView } from '../../../src/shared/api.ts';
import { SNAPSHOT_BYTES_MAX, SNAPSHOT_FILES_MAX, SYSTEM_UNDO_TEXT_MAX } from '../../../src/shared/limits.ts';
import { SYSTEM_FILES_NO_VERSION_JSON_KEPT_NOTICE, SYSTEM_FILES_NO_VERSION_NOTICE } from '../../../src/shared/system-files.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerSystemEditRoutes } from '../../../src/service/routes/system-edits.ts';
import { registerSystemsRoutes } from '../../../src/service/routes/systems.ts';
import { computeTree } from '../../../src/service/versions.ts';
import { createUploadStore } from '../../../src/service/uploads.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const TOKEN = 'files-too-large-token-0123456789abcdef';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>';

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
  const call = async (method: string, url: string, body?: unknown): Promise<Answer> => {
    const answer = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: { authorization: `Bearer ${TOKEN}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: answer.status, json: (await answer.json()) as unknown };
  };
  const made = await call('POST', '/systems', { name: 'Acme', brand: true });
  assert.equal((made.json as CreateSystemResponse).id, 'acme', JSON.stringify(made.json));
  const systemDir = tmp.at('_systems/acme');
  const at = (rel: string): string => path.join(systemDir, ...rel.split('/'));
  const put = async (rel: string, text: string | Buffer = 'x'): Promise<void> => {
    await mkdir(path.dirname(at(rel)), { recursive: true });
    await writeFile(at(rel), text);
  };
  /** What a version would hold now: its file count and bytes. */
  const tracked = async (): Promise<{ count: number; bytes: number }> => {
    const tree = await computeTree(systemDir);
    return { count: Object.keys(tree.files).length, bytes: tree.bytes };
  };
  /** Grows the tracked bytes to exactly `total` with one filler file. */
  const fillBytesTo = async (total: number): Promise<void> => {
    await put('sources/filler.bin', '');
    const { bytes } = await tracked();
    await truncate(at('sources/filler.bin'), total - bytes);
    assert.equal((await tracked()).bytes, total);
  };
  /** Adds empty files until a version would hold exactly `count` files. */
  const fillCountTo = async (count: number): Promise<void> => {
    await mkdir(at('sources/many'), { recursive: true });
    const missing = count - (await tracked()).count;
    await Promise.all(Array.from({ length: missing }, (_, index) => writeFile(at(`sources/many/f${String(index).padStart(4, '0')}.txt`), '')));
    assert.equal((await tracked()).count, count);
  };
  const row = async (rel: string): Promise<SystemFileRow> => {
    const view = (await call('GET', '/systems/acme/files')).json as SystemFilesView;
    const found = view.files.find((one) => one.path === rel);
    assert.ok(found !== undefined, `${rel} is listed`);
    return found;
  };
  const trash = async (rel: string, confirmUsed = false): Promise<Answer> => {
    const shown = await row(rel);
    return call('POST', '/systems/acme/edits', { op: 'files-trash', files: [{ path: shown.path, stamp: shown.stamp }], confirmUsed });
  };
  const undo = async (answer: Answer): Promise<Answer> => call('POST', `/systems/acme/edits/${(answer.json as SystemEditResponse).edit.id}/undo`, {});
  const gone = async (rel: string): Promise<boolean> => stat(at(rel)).then(() => false, () => true);
  return { call, at, put, tracked, fillBytesTo, fillCountTo, trash, undo, gone };
};


const NOTICE = 'This design system is too large to keep a version, so Undo covers the latest move for 30 minutes. After that, the files stay in the trash in your Designs folder.';

test('the notice, word for word, with no em dash', () => {
  assert.equal(SYSTEM_FILES_NO_VERSION_NOTICE, NOTICE);
  assert.equal(SYSTEM_FILES_NO_VERSION_JSON_KEPT_NOTICE, `${NOTICE} system.json still lists them because it is too long to change with Undo. The agent will be asked to take them out.`);
  for (const sentence of [SYSTEM_FILES_NO_VERSION_NOTICE, SYSTEM_FILES_NO_VERSION_JSON_KEPT_NOTICE]) assert.ok(!sentence.includes('—'));
});

test('only a size refusal lets the move go ahead: a version index from a newer build still stops it, and nothing moves', async (t) => {
  const { at, put, fillCountTo, trash, gone } = await serve(t);
  await put('assets/media/old.png', 'old');
  await fillCountTo(SNAPSHOT_FILES_MAX + 10);
  await mkdir(at('.versions'), { recursive: true });
  await writeFile(at('.versions/index.json'), JSON.stringify({ version: 999, next: 1, versions: [] }));
  const answer = await trash('assets/media/old.png');
  assert.equal(answer.status, 422, JSON.stringify(answer.json));
  assert.match(messageOf(answer), /^Couldn't save a version first, so nothing was changed\./);
  assert.equal(await gone('assets/media/old.png'), false);
});

test('ten files over the limit: the move has no version, and so do the next ones, in a row and racing', async (t) => {
  const { put, fillCountTo, trash, gone } = await serve(t);
  for (const name of ['a', 'b', 'c', 'd']) await put(`assets/media/${name}.png`, name);
  await fillCountTo(SNAPSHOT_FILES_MAX + 10);
  const moved = [await trash('assets/media/a.png'), await trash('assets/media/b.png'), ...(await Promise.all([trash('assets/media/c.png'), trash('assets/media/d.png')]))];
  for (const answer of moved) {
    assert.equal(answer.status, 200, JSON.stringify(answer.json));
    const edit = answer.json as SystemEditResponse;
    assert.equal(edit.version, null);
    assert.equal(edit.coalesced, false);
    assert.equal(edit.edit.undoable, true);
    assert.equal(edit.edit.detail, NOTICE);
  }
  for (const name of ['a', 'b', 'c', 'd']) assert.equal(await gone(`assets/media/${name}.png`), true);
});

// ---- QA round 2 finding 1, fixed: Undo of a move runs without a version too (files-too-large.test.ts has 110 MB and the built service) ----

test('ten files over the limit: Undo, the way back the notice names, brings the file and system.json back', async (t) => {
  const { at, put, fillCountTo, trash, undo } = await serve(t);
  await put('assets/logos/mark.svg', SVG);
  const json = JSON.parse(await readFile(at('system.json'), 'utf8')) as Record<string, unknown>;
  await writeFile(at('system.json'), `${JSON.stringify({ ...json, logos: [{ file: 'assets/logos/mark.svg', variant: 'mark', note: 'kept' }] }, null, 2)}\n`);
  await fillCountTo(SNAPSHOT_FILES_MAX + 10);
  const before = await readFile(at('system.json'), 'utf8');
  const answer = await trash('assets/logos/mark.svg', true);
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  assert.equal((answer.json as SystemEditResponse).edit.detail, NOTICE);
  const back = await undo(answer);
  assert.equal(back.status, 200, JSON.stringify(back.json));
  assert.equal(await readFile(at('assets/logos/mark.svg'), 'utf8'), SVG);
  assert.equal(await readFile(at('system.json'), 'utf8'), before);
});
