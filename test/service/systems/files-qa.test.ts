// QA of WP-S-F (Files view, files-trash): what the builder's own tests leave open. A folder inside assets that is a
// link, two requests racing, Undo past its 30 minutes, a repo home that must stay untouched, names like __proto__, the
// cover after its logo is trashed, hostile example text, the page-count cache at its cap, and the built service's
// bearer check. The `todo` tests at the end are open findings of this QA round: each says what should happen.

import assert from 'node:assert/strict';
import { chmod, link, mkdir, readdir, readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { CreateSystemResponse, SystemEditResponse, SystemFileRow, SystemFilesView } from '../../../src/shared/api.ts';
import { SYSTEM_FILES_MAX } from '../../../src/shared/limits.ts';
import { SYSTEM_FILES_BAD_SENTENCE, SYSTEM_FILES_STALE_SENTENCE, SYSTEM_FILES_TOO_MANY_SENTENCE, SYSTEM_FILE_NOT_MOVABLE_SENTENCE } from '../../../src/shared/system-files.ts';
import type { SystemState } from '../../../src/shared/types.ts';
import type { ServiceContext } from '../../../src/service/context.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerSystemEditRoutes } from '../../../src/service/routes/system-edits.ts';
import { registerSystemsRoutes } from '../../../src/service/routes/systems.ts';
import { createDesignStore } from '../../../src/service/store.ts';
import { parseSystemEditsFile } from '../../../src/service/systems/edits-file.ts';
import { createUploadStore } from '../../../src/service/uploads.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { retryHeld } from '../../helpers/retry-held.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const TOKEN = 'files-routes-token-0123456789abcdef';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>';
const SHA = 'a'.repeat(64);

type Answer = { status: number; json: unknown };
const messageOf = (answer: Answer): string => (answer.json as { message: string }).message;

const serve = async (t: TestContext) => {
  const tmp = await useTmpRoot(t);
  const fake = createFakeContext({
    root: tmp.root,
    overrides: { uploads: createUploadStore(), designIndex: { all: () => [], get: () => null, bySession: () => [], ready: async () => true, dispose: async () => undefined } },
  });
  // The real design store: the Files view reads which designs carry a system from their copy records.
  const ctx: ServiceContext = Object.assign(fake, { store: createDesignStore({ settings: fake.settings, log: fake.log, hub: fake.hub }) });
  t.after(() => fake.dispose());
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
  const put = async (rel: string, text: string | Buffer = 'x'): Promise<void> => {
    await mkdir(path.dirname(at(rel)), { recursive: true });
    await writeFile(at(rel), text);
  };
  const systemJson = async (): Promise<Record<string, unknown>> => JSON.parse(await readFile(at('system.json'), 'utf8')) as Record<string, unknown>;
  const setJson = async (more: Record<string, unknown>): Promise<void> => {
    await writeFile(at('system.json'), `${JSON.stringify({ ...(await systemJson()), ...more }, null, 2)}\n`);
  };
  const files = async (): Promise<SystemFilesView> => {
    const answer = await call('GET', '/systems/acme/files');
    assert.equal(answer.status, 200, JSON.stringify(answer.json));
    return answer.json as SystemFilesView;
  };
  const row = async (rel: string): Promise<SystemFileRow> => {
    const found = (await files()).files.find((one) => one.path === rel);
    assert.ok(found !== undefined, `${rel} is listed`);
    return found;
  };
  const trash = async (rows: { path: string; stamp: SystemFileRow['stamp'] }[], confirmUsed = false): Promise<Answer> =>
    call('POST', '/systems/acme/edits', { op: 'files-trash', files: rows.map((one) => ({ path: one.path, stamp: one.stamp })), confirmUsed });
  const ledger = async () => parseSystemEditsFile(JSON.parse(await readFile(at('.chamber/edits.json'), 'utf8')) as unknown).file.ledger;
  const trashNames = async (): Promise<string[]> => (await readdir(tmp.at('.trash')).catch(() => [] as string[])).filter((name) => name.startsWith('system.acme.'));
  return { tmp, ctx, call, at, put, systemJson, setJson, files, row, trash, ledger, trashNames };
};


import { mkdtemp, realpath, truncate } from 'node:fs/promises';
import os from 'node:os';

import { clearPdfPageCache, pdfPagesOf } from '../../../src/service/systems/asset-groups.ts';
import { BUILT_MAIN, startServiceProcess } from '../../helpers/service-process.ts';

const undo = (call: (method: string, url: string, body?: unknown) => Promise<Answer>, answer: Answer): Promise<Answer> =>
  call('POST', `/systems/acme/edits/${(answer.json as SystemEditResponse).edit.id}/undo`, {});
const exists = (file: string): Promise<boolean> => stat(file).then(() => true, () => false);

test('a folder inside the system that is a link is never listed, and a file behind it is never moved', async (t) => {
  const { tmp, at, put, files, trash, trashNames } = await serve(t);
  await mkdir(tmp.at('outdir'), { recursive: true });
  await writeFile(tmp.at('outdir/secret.png'), 'secret');
  await put('assets/logos/mark.svg', SVG);
  try {
    await symlink(tmp.at('outdir'), at('assets/media'));
    await symlink(tmp.at('outdir'), at('sources'));
  } catch {
    t.skip('this machine cannot make links');
    return;
  }
  assert.deepEqual((await files()).files.map((file) => file.path), ['assets/logos/mark.svg']);
  const info = await stat(tmp.at('outdir/secret.png'));
  for (const rel of ['assets/media/secret.png', 'sources/secret.png']) {
    const answer = await trash([{ path: rel, stamp: { size: info.size, mtime: info.mtime.toISOString() } }], true);
    assert.ok(answer.status === 400 || answer.status === 422, `${rel}: ${JSON.stringify(answer.json)}`);
  }
  assert.equal(await readFile(tmp.at('outdir/secret.png'), 'utf8'), 'secret');
  assert.deepEqual(await trashNames(), []);
});

test('two requests for one file: one moves it, the other is stale; two Undos: one brings it back, the other finds nothing', async (t) => {
  const { at, call, put, row, trash, trashNames } = await serve(t);
  await put('assets/media/a.png', 'a');
  const shown = await row('assets/media/a.png');
  const both = await Promise.all([trash([shown]), trash([shown])]);
  assert.deepEqual(both.map((one) => one.status).sort(), [200, 409]);
  assert.equal((await trashNames()).length, 1);
  const again = await trash([shown]);
  assert.deepEqual([again.status, messageOf(again)], [409, SYSTEM_FILES_STALE_SENTENCE]);
  const moved = both.find((one) => one.status === 200);
  assert.ok(moved !== undefined);
  const undone = await Promise.all([undo(call, moved), undo(call, moved)]);
  assert.deepEqual(undone.map((one) => one.status).sort(), [200, 404]);
  assert.equal(await readFile(at('assets/media/a.png'), 'utf8'), 'a');
  assert.deepEqual(await trashNames(), []);
});

test('Undo of a move is gone after 30 minutes, and the file stays in the trash', async (t) => {
  const { at, call, put, row, trash, trashNames } = await serve(t);
  await put('assets/media/a.png', 'a');
  const moved = await trash([await row('assets/media/a.png')]);
  assert.equal(moved.status, 200);
  const file = JSON.parse(await readFile(at('.chamber/edits.json'), 'utf8')) as { undo: { at: string }[] };
  assert.equal(file.undo.length, 1);
  for (const record of file.undo) record.at = new Date(Date.now() - 31 * 60_000).toISOString();
  await writeFile(at('.chamber/edits.json'), JSON.stringify(file));
  const undone = await undo(call, moved);
  assert.deepEqual([undone.status, messageOf(undone)], [404, "This edit can't be undone any more."]);
  assert.equal((await trashNames()).length, 1);
  assert.equal(await exists(at('assets/media/a.png')), false);
});

test('a repo-backed system: the listing and a refused move write nothing at all', async (t) => {
  const { tmp, at, put, call, trashNames } = await serve(t);
  await put('assets/media/hero.png');
  const state = JSON.parse(await readFile(at('.chamber/state.json'), 'utf8')) as SystemState;
  const home = { kind: 'repo', directory: path.join(tmp.root, 'shop'), folder: 'design-system', livingPage: 'design-system/index.html', adoptedAt: '2026-11-20T10:00:00.000Z' };
  await writeFile(at('.chamber/state.json'), `${JSON.stringify({ ...state, home }, null, 2)}\n`);
  const tree = async (): Promise<string> => (await readdir(at('.'), { recursive: true })).sort().join('\n');
  const before = await tree();
  assert.equal((await call('GET', '/systems/acme/files')).status, 200);
  const info = await stat(at('assets/media/hero.png'));
  const answer = await call('POST', '/systems/acme/edits', { op: 'files-trash', files: [{ path: 'assets/media/hero.png', stamp: { size: info.size, mtime: info.mtime.toISOString() } }], confirmUsed: true });
  assert.equal(answer.status, 422);
  assert.equal(await tree(), before);
  assert.deepEqual(await trashNames(), []);
});

test('files named __proto__ and constructor list, move with their group places and come back', async (t) => {
  const { call, put, setJson, systemJson, files, trash } = await serve(t);
  const names = ['assets/__proto__/toString', 'assets/media/__proto__', 'assets/media/constructor'];
  for (const name of names) await put(name);
  await setJson({ assetGroups: [{ id: 'g', name: 'G', items: ['assets/media/__proto__', 'assets/media/constructor'] }] });
  const view = await files();
  assert.deepEqual(view.files.map((file) => file.path), names);
  const moved = await trash(view.files, true);
  assert.equal(moved.status, 200, JSON.stringify(moved.json));
  assert.deepEqual((await files()).files, []);
  assert.equal(Object.getPrototypeOf(await systemJson()), Object.prototype);
  assert.equal((await undo(call, moved)).status, 200);
  assert.deepEqual((await files()).files.map((file) => file.path), names);
});

test('the last logo moved to the trash leaves the cover without a logo, and Undo gives it back', async (t) => {
  const { call, put, row, setJson, trash } = await serve(t);
  await put('assets/logos/mark.svg', SVG);
  await setJson({ logos: [{ file: 'assets/logos/mark.svg', variant: 'mark', note: '' }] });
  const cover = async (): Promise<string | null | undefined> => ((await call('GET', '/systems/acme')).json as { cover?: { logo: string | null } }).cover?.logo;
  assert.equal(await cover(), 'assets/logos/mark.svg');
  const moved = await trash([await row('assets/logos/mark.svg')], true);
  assert.equal(moved.status, 200, JSON.stringify(moved.json));
  assert.equal(await cover(), null);
  assert.equal((await undo(call, moved)).status, 200);
  assert.equal(await cover(), 'assets/logos/mark.svg');
});

test('200 examples of text built to slow the name search still answer quickly', async (t) => {
  const { put, setJson, files } = await serve(t);
  const text = `"assets/${' '.repeat(1030)}`.repeat(19);
  const components: unknown[] = [];
  for (let index = 0; index < 200; index += 1) {
    await put(`components/c${index}.html`, text);
    components.push({ id: `c${index}`, name: `C${index}`, purpose: 'x', example: `components/c${index}.html` });
  }
  await setJson({ components });
  await put('assets/media/hero.png');
  const began = Date.now();
  assert.equal((await files()).files.length, 1);
  assert.ok(Date.now() - began < 5_000, `took ${Date.now() - began} ms`);
});

test('KI-135: 1,000 PDFs are each read once, and the 1,001st pushes out only the one read longest ago', async () => {
  clearPdfPageCache();
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n');
  let reads = 0;
  const read = async (): Promise<Buffer> => {
    reads += 1;
    return pdf;
  };
  const rels = Array.from({ length: 1000 }, (_, index) => ({ rel: `assets/media/d${index}.pdf`, bytes: pdf.length }));
  const key = (rel: string): string => `k:${rel}`;
  await pdfPagesOf(rels, key, read);
  assert.equal(reads, 1000);
  await pdfPagesOf(rels, key, read);
  assert.equal(reads, 1000, 'the second pass reads none');
  await pdfPagesOf([{ rel: 'assets/media/new.pdf', bytes: pdf.length }], key, read);
  assert.equal(reads, 1001);
  await pdfPagesOf(rels.slice(999), key, read);
  assert.equal(reads, 1001, 'the most recent stays');
  await pdfPagesOf(rels.slice(0, 1), key, read);
  assert.equal(reads, 1002, 'the one read longest ago went');
  clearPdfPageCache();
});

test('the built service: no token, an empty one, a wrong one and a near miss are 401 on the Files view, a move, its Undo and a group save', { timeout: 60_000 }, async (t) => {
  if (!(await exists(BUILT_MAIN))) {
    t.skip('run npm run build first');
    return;
  }
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'dc-qa-sf-')));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  const root = path.join(dir, 'designs');
  await mkdir(root, { recursive: true });
  await writeFile(path.join(dir, 'settings.json'), JSON.stringify({ version: 1, root, downloadsDir: path.join(dir, 'downloads') }));
  const service = await startServiceProcess({ DC_SETTINGS_PATH: path.join(dir, 'settings.json') }, BUILT_MAIN);
  t.after(() => service.stop());
  assert.equal((await service.request('/systems', { method: 'POST', body: { name: 'Acme', brand: true } })).status, 200);
  const file = path.join(root, '_systems', 'acme', 'assets', 'media', 'hero.png');
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, 'x');
  const info = await stat(file);
  const move = { op: 'files-trash', files: [{ path: 'assets/media/hero.png', stamp: { size: 1, mtime: info.mtime.toISOString() } }], confirmUsed: true };
  for (const token of [null, '', 'wrong', service.token.slice(0, -1), `${service.token}x`, service.token.toUpperCase()]) {
    assert.equal((await service.request('/systems/acme/files', { token })).status, 401);
    assert.equal((await service.request('/systems/acme/edits', { method: 'POST', body: move, token })).status, 401);
    assert.equal((await service.request('/systems/acme/edits/e_00000000000000000000/undo', { method: 'POST', body: {}, token })).status, 401);
    assert.equal((await service.request('/systems/acme/edits', { method: 'POST', body: { op: 'save', stamps: { systemJson: null }, componentGroups: [] }, token })).status, 401);
  }
  assert.equal(await readFile(file, 'utf8'), 'x');
  assert.equal(await exists(path.join(root, '.trash')), false);
  const moved = await service.request('/systems/acme/edits', { method: 'POST', body: move });
  assert.equal(moved.status, 200);
  assert.equal(await exists(file), false);
  assert.ok(!service.output().includes(service.token), 'the token is in no log line');
});

// ---- QA S-F finding 1, fixed: a system too large to keep a version still moves files (test/service/systems/files-too-large.test.ts has the boundaries) ----

test('a system past 100 MB (inside its 256 MB limit) can still move a file to the trash', { timeout: 120_000 }, async (t) => {
  const { at, put, row, trash } = await serve(t);
  await put('assets/media/big.mp4', 'x');
  await truncate(at('assets/media/big.mp4'), 101 * 1024 * 1024);
  await put('assets/media/small.png');
  const answer = await trash([await row('assets/media/small.png')]);
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
});

test('a system with more than 1,000 files (the cut listing) can still move a file to the trash', async (t) => {
  const { at, files, trash } = await serve(t);
  await mkdir(at('assets/media'), { recursive: true });
  await Promise.all(Array.from({ length: 1001 }, (_, index) => writeFile(at(`assets/media/f${String(index).padStart(4, '0')}.png`), '')));
  const [first] = (await files()).files;
  assert.ok(first !== undefined);
  const answer = await trash([first]);
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
});

// ---- open findings, logged in documentation/known-issues.md (each fails today, so each is a todo) ----

test('a file with two dots in its name (logo..final.png) moves like any other', { todo: 'KI-160 (QA S-F finding 2): 500 "Something went wrong"' }, async (t) => {
  const { put, row, trash } = await serve(t);
  await put('assets/media/logo..final.png');
  const shown = await row('assets/media/logo..final.png');
  assert.equal(shown.movable, true);
  const answer = await trash([shown]);
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
});

test('100 files whose names differ only in letters outside ASCII move in one go', { todo: 'KI-161 (QA S-F finding 3): 409 "Another program is using this file"' }, async (t) => {
  const { put, files, trash } = await serve(t);
  for (let index = 0; index < 100; index += 1) await put(`assets/media/${String.fromCodePoint(0x4e00 + index)}.png`);
  const answer = await trash((await files()).files);
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
});

test('Undo brings a file back even when its emptied folder was removed meanwhile', { todo: 'KI-162 (QA S-F finding 4): 500 with a sentence about a drive' }, async (t) => {
  const { at, call, put, row, trash } = await serve(t);
  await put('assets/media/old/x.png');
  const moved = await trash([await row('assets/media/old/x.png')]);
  await retryHeld(() => rm(at('assets/media/old'), { recursive: true }));
  const undone = await undo(call, moved);
  assert.equal(undone.status, 200, JSON.stringify(undone.json));
});

test('an example that names a file with ?v=2 or #part after it counts as a use', { todo: 'KI-163 (QA S-F finding 5): no use found, so the file moves without the question' }, async (t) => {
  const { put, row, setJson } = await serve(t);
  await put('assets/media/q.png');
  await put('assets/media/h.png');
  await put('components/card.html', '<img src="../assets/media/q.png?v=2"><img src="../assets/media/h.png#top">');
  await setJson({ components: [{ id: 'card', name: 'Card', purpose: 'A card.', example: 'components/card.html' }] });
  assert.equal((await row('assets/media/q.png')).uses.length, 1);
  assert.equal((await row('assets/media/h.png')).uses.length, 1);
});

test('a file nobody may read (mode 000) is refused with the file manager sentence, never a full path', { todo: 'KI-164 (QA S-F finding 6): 500 with the full path' }, async (t) => {
  if (process.platform === 'win32' || process.getuid?.() === 0) return t.skip('modes do not stop this user');
  const { at, put, row, trash } = await serve(t);
  await put('assets/media/locked.png');
  const shown = await row('assets/media/locked.png');
  await chmod(at('assets/media/locked.png'), 0o000);
  t.after(() => chmod(at('assets/media/locked.png'), 0o644).catch(() => undefined));
  const answer = await trash([shown]);
  assert.equal(answer.status, 422, JSON.stringify(answer.json));
  assert.match(messageOf(answer), /file manager/);
  assert.ok(!messageOf(answer).includes(at('')), 'no full path in the sentence');
});
