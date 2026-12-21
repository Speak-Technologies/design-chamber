// QA S-F finding 1: Move to trash in a design system too large to keep a version (more than 1,000 tracked files or
// 100 MB, while the system itself may hold 256 MB). The move still happens, with no version, and the answer's
// `edit.detail` says Undo covers the latest move for 30 minutes. At exactly 1,000 files and exactly 100 MB a version is still
// taken. With system.json also over the Undo text cap, system.json is left as it is so every change keeps its Undo.
// Every other system edit is still refused when no version can be kept.

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, truncate, writeFile } from 'node:fs/promises';
import os from 'node:os';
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
import { BUILT_MAIN, startServiceProcess } from '../../helpers/service-process.ts';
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

test('exactly 100 MB: a version is taken first, as before', { timeout: 120_000 }, async (t) => {
  const { put, fillBytesTo, trash, gone } = await serve(t);
  await put('assets/media/old.png', 'old');
  await fillBytesTo(SNAPSHOT_BYTES_MAX);
  const answer = await trash('assets/media/old.png');
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  const edit = answer.json as SystemEditResponse;
  assert.ok(edit.version !== null, 'a version at the limit');
  assert.equal(edit.edit.detail, undefined);
  assert.equal(await gone('assets/media/old.png'), true);
});

test('one byte over 100 MB: the file still moves, with no version, the notice in edit.detail, and Undo brings it back', { timeout: 120_000 }, async (t) => {
  const { at, put, fillBytesTo, trash, undo, gone } = await serve(t);
  await put('assets/media/old.png', 'old');
  await fillBytesTo(SNAPSHOT_BYTES_MAX + 1);
  const answer = await trash('assets/media/old.png');
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  const edit = answer.json as SystemEditResponse;
  assert.equal(edit.version, null);
  assert.equal(edit.edit.undoable, true);
  assert.equal(edit.edit.detail, SYSTEM_FILES_NO_VERSION_NOTICE);
  assert.equal(await gone('assets/media/old.png'), true);
  const back = await undo(answer);
  assert.equal(back.status, 200, JSON.stringify(back.json));
  assert.equal(await readFile(at('assets/media/old.png'), 'utf8'), 'old');
});

test('exactly 1,000 files: a version is taken first, as before', async (t) => {
  const { put, fillCountTo, trash } = await serve(t);
  await put('assets/media/old.png', 'old');
  await fillCountTo(SNAPSHOT_FILES_MAX);
  const answer = await trash('assets/media/old.png');
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  assert.ok((answer.json as SystemEditResponse).version !== null);
});

test('1,001 files: a used file moves with its system.json entries, no version, the notice, and Undo restores both', async (t) => {
  const { at, put, fillCountTo, trash, undo, gone } = await serve(t);
  await put('assets/logos/mark.svg', SVG);
  const json = JSON.parse(await readFile(at('system.json'), 'utf8')) as Record<string, unknown>;
  await writeFile(at('system.json'), `${JSON.stringify({ ...json, logos: [{ file: 'assets/logos/mark.svg', variant: 'mark', note: '' }] }, null, 2)}\n`);
  await fillCountTo(SNAPSHOT_FILES_MAX + 1);
  const before = await readFile(at('system.json'), 'utf8');
  const asked = await trash('assets/logos/mark.svg');
  assert.equal(asked.status, 409, 'a used file still asks first');
  const answer = await trash('assets/logos/mark.svg', true);
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  const edit = answer.json as SystemEditResponse;
  assert.equal(edit.version, null);
  assert.equal(edit.edit.undoable, true);
  assert.equal(edit.edit.detail, SYSTEM_FILES_NO_VERSION_NOTICE);
  assert.ok(!(await readFile(at('system.json'), 'utf8')).includes('mark.svg'), 'its logo entry went with it');
  assert.equal(await gone('assets/logos/mark.svg'), true);
  const back = await undo(answer);
  assert.equal(back.status, 200, JSON.stringify(back.json));
  assert.equal(await readFile(at('system.json'), 'utf8'), before);
  assert.equal(await readFile(at('assets/logos/mark.svg'), 'utf8'), SVG);
});

test('too large to version and system.json over the Undo text cap: system.json is left as it is, the file moves, and Undo brings it back', async (t) => {
  const { at, put, fillCountTo, trash, undo, gone } = await serve(t);
  await put('assets/logos/mark.svg', SVG);
  const json = JSON.parse(await readFile(at('system.json'), 'utf8')) as Record<string, unknown>;
  const long = { ...json, logos: [{ file: 'assets/logos/mark.svg', variant: 'mark', note: '' }], agentNotes: 'n'.repeat(SYSTEM_UNDO_TEXT_MAX) };
  await writeFile(at('system.json'), `${JSON.stringify(long, null, 2)}\n`);
  await fillCountTo(SNAPSHOT_FILES_MAX + 1);
  const before = await readFile(at('system.json'), 'utf8');
  assert.ok(before.length > SYSTEM_UNDO_TEXT_MAX);
  const answer = await trash('assets/logos/mark.svg', true);
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  const edit = answer.json as SystemEditResponse;
  assert.equal(edit.version, null);
  assert.equal(edit.edit.undoable, true);
  assert.equal(edit.edit.detail, SYSTEM_FILES_NO_VERSION_JSON_KEPT_NOTICE);
  assert.ok(!edit.edit.files.includes('system.json'));
  assert.equal(await readFile(at('system.json'), 'utf8'), before, 'nothing changed that Undo could not put back');
  assert.equal(await gone('assets/logos/mark.svg'), true);
  const back = await undo(answer);
  assert.equal(back.status, 200, JSON.stringify(back.json));
  assert.equal(await readFile(at('assets/logos/mark.svg'), 'utf8'), SVG);
});

test('system.json over the Undo text cap in a system that can keep a version: as before, Restore from Versions', async (t) => {
  const { at, put, trash } = await serve(t);
  await put('assets/logos/mark.svg', SVG);
  const json = JSON.parse(await readFile(at('system.json'), 'utf8')) as Record<string, unknown>;
  await writeFile(at('system.json'), `${JSON.stringify({ ...json, logos: [{ file: 'assets/logos/mark.svg', variant: 'mark', note: '' }], agentNotes: 'n'.repeat(SYSTEM_UNDO_TEXT_MAX) }, null, 2)}\n`);
  const answer = await trash('assets/logos/mark.svg', true);
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  const edit = answer.json as SystemEditResponse;
  assert.ok(edit.version !== null);
  assert.equal(edit.edit.undoable, false);
  assert.equal(edit.edit.detail, "Restore 'Before your edits' from Versions to undo.");
});

test('every other system edit is still refused when the system is too large to keep a version', async (t) => {
  const { call, at, fillCountTo } = await serve(t);
  await fillCountTo(SNAPSHOT_FILES_MAX + 1);
  const detail = (await call('GET', '/systems/acme')).json as { stamps: { systemJson: string | null } };
  const before = await readFile(at('system.json'), 'utf8');
  const answer = await call('POST', '/systems/acme/edits', { op: 'save', stamps: { systemJson: detail.stamps.systemJson }, componentGroups: [] });
  assert.deepEqual([answer.status, messageOf(answer)], [422, "Couldn't save a version first, so nothing was changed. This design system is too large to keep a version (more than 1,000 files or 100 MB)."]);
  assert.equal(await readFile(at('system.json'), 'utf8'), before);
});

test('a second move right after a move with no version is never folded into it: system.json is still left as it is', async (t) => {
  const { at, put, fillCountTo, trash, gone } = await serve(t);
  await put('assets/logos/mark.svg', SVG);
  await put('assets/logos/word.svg', SVG);
  const json = JSON.parse(await readFile(at('system.json'), 'utf8')) as Record<string, unknown>;
  const logos = [
    { file: 'assets/logos/mark.svg', variant: 'mark', note: '' },
    { file: 'assets/logos/word.svg', variant: 'word', note: '' },
  ];
  await writeFile(at('system.json'), `${JSON.stringify({ ...json, logos, agentNotes: 'n'.repeat(SYSTEM_UNDO_TEXT_MAX) }, null, 2)}\n`);
  await fillCountTo(SNAPSHOT_FILES_MAX + 2);
  const before = await readFile(at('system.json'), 'utf8');
  const first = await trash('assets/logos/mark.svg', true);
  assert.equal(first.status, 200, JSON.stringify(first.json));
  const second = await trash('assets/logos/word.svg', true);
  assert.equal(second.status, 200, JSON.stringify(second.json));
  const edit = second.json as SystemEditResponse;
  assert.equal(edit.edit.undoable, true);
  assert.equal(edit.edit.detail, SYSTEM_FILES_NO_VERSION_JSON_KEPT_NOTICE);
  assert.equal(await readFile(at('system.json'), 'utf8'), before);
  assert.equal(await gone('assets/logos/word.svg'), true);
});

// ---- QA round 2 finding 1: the system is still over the limit after the move, so Undo has no version either ----

test('110 MB, still over after the move: Undo brings back the file and its system.json entries with no version', { timeout: 120_000 }, async (t) => {
  const { at, put, fillBytesTo, trash, undo, gone } = await serve(t);
  await put('assets/fonts/inter.woff2', 'wOF2font');
  const json = JSON.parse(await readFile(at('system.json'), 'utf8')) as Record<string, unknown>;
  await writeFile(at('system.json'), `${JSON.stringify({ ...json, fonts: [{ file: 'assets/fonts/inter.woff2', family: 'Inter', weight: 600, style: 'italic', note: 'headings' }] }, null, 2)}\n`);
  await fillBytesTo(110 * 1024 * 1024);
  const before = await readFile(at('system.json'), 'utf8');
  const answer = await trash('assets/fonts/inter.woff2', true);
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  assert.equal((answer.json as SystemEditResponse).edit.detail, SYSTEM_FILES_NO_VERSION_NOTICE);
  assert.equal(await gone('assets/fonts/inter.woff2'), true);
  const back = await undo(answer);
  assert.equal(back.status, 200, JSON.stringify(back.json));
  assert.equal((back.json as { version: unknown }).version, null);
  assert.equal(await readFile(at('system.json'), 'utf8'), before);
  assert.equal(await readFile(at('assets/fonts/inter.woff2'), 'utf8'), 'wOF2font');
});

test('1,010 files, still over after the move: Undo works, and a move after the Undo still has its own Undo', async (t) => {
  const { at, put, fillCountTo, trash, undo } = await serve(t);
  await put('assets/media/old.png', 'old');
  await fillCountTo(SNAPSHOT_FILES_MAX + 10);
  const first = await trash('assets/media/old.png');
  assert.equal(first.status, 200, JSON.stringify(first.json));
  assert.equal((await undo(first)).status, 200);
  assert.equal(await readFile(at('assets/media/old.png'), 'utf8'), 'old');
  const again = await trash('assets/media/old.png');
  assert.equal(again.status, 200, JSON.stringify(again.json));
  assert.equal((await undo(again)).status, 200);
  assert.equal(await readFile(at('assets/media/old.png'), 'utf8'), 'old');
});

test('only the Undo of a move runs without a version: the Undo of a group save in a system now over the limit is still refused', async (t) => {
  const { call, at, fillCountTo, undo } = await serve(t);
  const detail = (await call('GET', '/systems/acme')).json as { stamps: { systemJson: string | null } };
  const saved = await call('POST', '/systems/acme/edits', { op: 'save', stamps: { systemJson: detail.stamps.systemJson }, componentGroups: [] });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  assert.equal((saved.json as SystemEditResponse).edit.undoable, true);
  await fillCountTo(SNAPSHOT_FILES_MAX + 10);
  const after = await readFile(at('system.json'), 'utf8');
  const back = await undo(saved);
  assert.deepEqual([back.status, messageOf(back)], [422, "Couldn't save a version first, so nothing was changed. This design system is too large to keep a version (more than 1,000 files or 100 MB)."]);
  assert.equal(await readFile(at('system.json'), 'utf8'), after);
});

test('the built service: 1,010 files, a move with no version and its Undo', { timeout: 60_000 }, async (t) => {
  if (!(await stat(BUILT_MAIN).then(() => true, () => false))) return t.skip('run npm run build first');
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'dc-sf-too-large-')));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  const root = path.join(dir, 'designs');
  await mkdir(root, { recursive: true });
  await writeFile(path.join(dir, 'settings.json'), JSON.stringify({ version: 1, root, downloadsDir: path.join(dir, 'downloads') }));
  const service = await startServiceProcess({ DC_SETTINGS_PATH: path.join(dir, 'settings.json') }, BUILT_MAIN);
  t.after(() => service.stop());
  assert.equal((await service.request('/systems', { method: 'POST', body: { name: 'Acme', brand: true } })).status, 200);
  const systemDir = path.join(root, '_systems', 'acme');
  await mkdir(path.join(systemDir, 'assets', 'media'), { recursive: true });
  await writeFile(path.join(systemDir, 'assets', 'media', 'old.png'), 'old');
  await mkdir(path.join(systemDir, 'sources', 'many'), { recursive: true });
  const missing = SNAPSHOT_FILES_MAX + 10 - Object.keys((await computeTree(systemDir)).files).length;
  await Promise.all(Array.from({ length: missing }, (_, index) => writeFile(path.join(systemDir, 'sources', 'many', `f${String(index).padStart(4, '0')}.txt`), '')));
  const info = await stat(path.join(systemDir, 'assets', 'media', 'old.png'));
  const body = { op: 'files-trash', files: [{ path: 'assets/media/old.png', stamp: { size: info.size, mtime: info.mtime.toISOString() } }], confirmUsed: false };
  const moved = await service.request('/systems/acme/edits', { method: 'POST', body });
  assert.equal(moved.status, 200);
  const edit = (await moved.json()) as SystemEditResponse;
  assert.equal(edit.version, null);
  assert.equal(edit.edit.detail, SYSTEM_FILES_NO_VERSION_NOTICE);
  const back = await service.request(`/systems/acme/edits/${edit.edit.id}/undo`, { method: 'POST', body: {} });
  assert.equal(back.status, 200);
  assert.equal(await readFile(path.join(systemDir, 'assets', 'media', 'old.png'), 'utf8'), 'old');
});
