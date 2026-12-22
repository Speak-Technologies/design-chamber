// QA regression tests for Phase 4 WP-S-E (asset groups, media, cover), through the real built service
// (`dist/service/main.js`, run `npm run build` first) on a scratch designs root: bearer auth on the new body fields,
// hostile `system.json` `assetGroups`, the size and count boundaries, the staging folder after a failure, two saves
// racing on one stamp, and unknown keys kept.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { AddSystemAssetResponse, SystemEditResponse } from '../../../src/shared/api.ts';
import { SYSTEM_BYTES_MAX, SYSTEM_FILES_MAX, SYSTEM_VIDEO_MAX_BYTES } from '../../../src/shared/limits.ts';
import type { SystemDetail } from '../../../src/shared/types.ts';
import { retryHeld } from '../../helpers/retry-held.ts';
import { BUILT_MAIN, useServiceProcess, type RunningService } from '../../helpers/service-process.ts';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 7)]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>', 'utf8');
const mp4 = (size: number): Buffer => {
  const bytes = Buffer.alloc(size, 3);
  Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom', 'latin1'), Buffer.from([0, 0, 2, 0]), Buffer.from('isomiso2', 'latin1')]).copy(bytes);
  return bytes;
};
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Page >> endobj\n', 'latin1');

type Answer = { status: number; json: unknown };
const messageOf = (answer: Answer): string => (answer.json as { message: string }).message;

const serve = async (t: TestContext) => {
  if (!existsSync(BUILT_MAIN)) return null;
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'dc-qa-se-')));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  const root = path.join(dir, 'designs');
  await mkdir(root, { recursive: true });
  const settings = path.join(dir, 'settings.json');
  await writeFile(settings, `${JSON.stringify({ version: 1, root, downloadsDir: path.join(dir, 'downloads') })}\n`, 'utf8');
  const service: RunningService = await useServiceProcess(t, { DC_SETTINGS_PATH: settings }, BUILT_MAIN);
  const call = async (method: string, url: string, body?: unknown, token?: string | null): Promise<Answer> => {
    const answer = await service.request(url, { method, ...(body === undefined ? {} : { body }), ...(token === undefined ? {} : { token }) });
    const text = await answer.text();
    let json: unknown = text;
    try {
      json = JSON.parse(text) as unknown;
    } catch {
      /* not JSON */
    }
    return { status: answer.status, json };
  };
  const upload = async (bytes: Buffer, staged: boolean): Promise<string> => {
    const text = bytes.toString('base64');
    const created = await call('POST', '/uploads', { total: text.length, encoding: 'base64', ...(staged ? { purpose: 'media' } : {}) });
    assert.equal(created.status, 200, JSON.stringify(created.json));
    const { uploadId } = created.json as { uploadId: string };
    for (let at = 0, index = 0; at < text.length; at += 48_000, index += 1) {
      const put = await call('PUT', `/uploads/${uploadId}/${index}`, { data: text.slice(at, at + 48_000) });
      assert.equal(put.status, 200, JSON.stringify(put.json));
    }
    return uploadId;
  };
  const add = async (bytes: Buffer, name: string, kind: string, options: { group?: string; staged?: boolean } = {}): Promise<Answer> =>
    call('POST', '/systems/acme/assets', { uploadId: await upload(bytes, options.staged ?? false), name, kind, ...(options.group === undefined ? {} : { group: options.group }) });
  const made = await call('POST', '/systems', { name: 'Acme', brand: true });
  assert.equal(made.status, 200, JSON.stringify(made.json));
  const at = (rel: string): string => path.join(root, '_systems', 'acme', rel);
  const detail = async (): Promise<SystemDetail> => (await call('GET', '/systems/acme')).json as SystemDetail;
  const staging = async (): Promise<string[]> => readdir(path.join(root, '.chamber', 'uploads')).catch(() => []);
  const save = (stamp: string | null, assetGroups: unknown, token?: string | null): Promise<Answer> =>
    call('POST', '/systems/acme/edits', { op: 'save', stamps: { systemJson: stamp }, assetGroups }, token);
  return { root, dir, call, upload, add, at, detail, staging, save };
};

test('QA S-E: the built service refuses the new body fields without the token, and writes nothing', async (t) => {
  const s = await serve(t);
  if (s === null) return t.skip('dist/service/main.js is not built');
  const before = await readFile(s.at('system.json'), 'utf8');
  for (const token of [null, 'wrong', '']) {
    assert.equal((await s.call('POST', '/uploads', { total: 8, encoding: 'base64', purpose: 'media' }, token)).status, 401);
    assert.equal((await s.call('POST', '/systems/acme/assets', { uploadId: 'u_abcdefghijkl', name: 'a.png', kind: 'media', group: 'logos' }, token)).status, 401);
    assert.equal((await s.save(null, [], token)).status, 401);
    assert.equal((await s.call('GET', '/systems/acme', undefined, token)).status, 401);
  }
  assert.deepEqual(await s.staging(), []);
  assert.equal(await readFile(s.at('system.json'), 'utf8'), before);
  assert.equal(existsSync(s.at('assets/media')), false);
});

test('QA S-E: a hostile system.json assetGroups is read without a throw, capped, and never names a file outside the folder', async (t) => {
  const s = await serve(t);
  if (s === null) return t.skip('dist/service/main.js is not built');
  await mkdir(s.at('assets/media'), { recursive: true });
  await writeFile(s.at('assets/media/real.png'), PNG);
  await writeFile(path.join(s.root, 'secret.png'), PNG);
  await symlink(path.join(s.root, 'secret.png'), s.at('assets/media/link.png')).catch(() => undefined);
  await mkdir(s.at('assets/media/folder.png'));
  const hostileItems = [
    'assets/media/real.png',
    'assets/media/REAL.png',
    'assets/media/link.png',
    'assets/media/folder.png',
    'assets/media/../../../../secret.png',
    '/etc/passwd',
    'C:\\Windows\\win.ini',
    'assets/media/CON.png',
    'assets/media/trail.png.',
    'assets/media/trail.png ',
    'assets/media/nul\u0000.png',
    'assets/media/\u202egnp.exe',
    'system.json',
    42,
    null,
  ];
  const groups: unknown[] = [
    { id: '__proto__', name: 'Proto', tile: 'm', items: [] },
    { id: 'constructor', name: 'Ctor', tile: 'm', items: [] },
    { id: 'a/b', name: 'Slash', tile: 'm', items: [] },
    { id: 'bidi', name: 'evil\u202eexe', tile: 'm', items: [] },
    { id: 'long', name: 'x'.repeat(100_000), tile: 'm', items: [] },
    { id: 'one', name: 'One', tile: 'm', items: hostileItems },
    { id: 'one', name: 'Twice', tile: 'm', items: [] },
    { id: 'two', name: 'ONE', tile: 'm', items: [] },
    { id: 'three', name: 'Three', tile: 'xl', items: [] },
  ];
  for (let n = 0; n < 10_000; n += 1) groups.push({ id: `g-${n}`, name: `G ${n}`, tile: 's', items: [] });
  const raw = JSON.parse(await readFile(s.at('system.json'), 'utf8')) as Record<string, unknown>;
  const text = `${JSON.stringify({ ...raw, logos: [{ file: 'assets/logos/missing.svg' }, { file: '../../secret.png' }, { file: 'assets/media' }], assetGroups: groups })}\n`;
  assert.ok(text.length < 1_048_576, 'the hostile file fits the system.json cap');
  await writeFile(s.at('system.json'), text);
  const answer = await s.call('GET', '/systems/acme');
  assert.equal(answer.status, 200, JSON.stringify(answer.json).slice(0, 300));
  const shown = answer.json as SystemDetail;
  const all = shown.assetGroups ?? [];
  assert.ok(all.length <= 25, `${all.length} groups`);
  const files = all.flatMap((group) => group.items.map((item) => item.file));
  assert.equal(files.join('|'), 'assets/media/real.png');
  assert.ok(!all.some((group) => ['__proto__', 'a/b', 'bidi', 'long', 'three'].includes(group.id)));
  assert.equal(all.filter((group) => group.id === 'one').length, 1);
  assert.equal(shown.cover?.logo ?? null, null);
  assert.ok(JSON.stringify(shown.problems).length < 200_000, 'problems stay small');
});

test('QA S-E: a 32 MB video is taken, one byte more is refused, and the staging folder is empty after both', async (t) => {
  const s = await serve(t);
  if (s === null) return t.skip('dist/service/main.js is not built');
  const exact = await s.add(mp4(SYSTEM_VIDEO_MAX_BYTES), 'exact.mp4', 'media', { staged: true });
  assert.equal(exact.status, 200, JSON.stringify(exact.json));
  assert.equal((exact.json as AddSystemAssetResponse).asset.bytes, SYSTEM_VIDEO_MAX_BYTES);
  const over = await s.add(mp4(SYSTEM_VIDEO_MAX_BYTES + 1), 'over.mp4', 'media', { staged: true });
  assert.equal(over.status, 422, JSON.stringify(over.json));
  assert.equal(messageOf(over), 'over.mp4 is too large. Videos can be up to 32 MB.');
  assert.deepEqual(await s.staging(), []);
  assert.deepEqual(await readdir(s.at('assets/media')), ['exact.mp4']);
});

test('QA S-E: the 256 MB and 1,000 file caps hold to the byte and the file, also for two uploads at once', async (t) => {
  const s = await serve(t);
  if (s === null) return t.skip('dist/service/main.js is not built');
  await mkdir(s.at('sources'), { recursive: true });
  const clip = mp4(5000);
  // Exactly room for one clip: the first of two uploads sent together wins, the other is refused.
  await writeFile(s.at('sources/big.pdf'), '');
  await truncate(s.at('sources/big.pdf'), SYSTEM_BYTES_MAX - clip.length);
  const [a, b] = await Promise.all([s.add(clip, 'a.mp4', 'media', { staged: true }), s.add(clip, 'b.mp4', 'media', { staged: true })]);
  assert.deepEqual([a.status, b.status].sort(), [200, 422], JSON.stringify([a.json, b.json]));
  assert.equal((await readdir(s.at('assets/media'))).length, 1);
  assert.deepEqual(await s.staging(), []);
  // One byte short of room.
  await retryHeld(() => rm(s.at('assets/media'), { recursive: true }));
  await truncate(s.at('sources/big.pdf'), SYSTEM_BYTES_MAX - clip.length + 1);
  const short = await s.add(clip, 'c.mp4', 'media', { staged: true });
  assert.deepEqual([short.status, messageOf(short)], [422, 'c.mp4 would take this design system over 256 MB of files.']);
  // The file count: 999 files leave room for one, 1,000 for none.
  await truncate(s.at('sources/big.pdf'), 10);
  for (let n = 0; n < SYSTEM_FILES_MAX - 2; n += 1) await writeFile(s.at(`sources/f${n}.txt`), 'x');
  assert.equal((await s.add(clip, 'd.mp4', 'media', { staged: true })).status, 200);
  const full = await s.add(clip, 'e.mp4', 'media', { staged: true });
  assert.deepEqual([full.status, messageOf(full)], [422, 'This design system already holds 1000 files.']);
  assert.deepEqual(await s.staging(), []);
});

test('QA S-E: an upload cut off halfway, a gone group and a virtual group leave no file in the system', async (t) => {
  const s = await serve(t);
  if (s === null) return t.skip('dist/service/main.js is not built');
  const text = mp4(90_000).toString('base64');
  const created = (await s.call('POST', '/uploads', { total: text.length, encoding: 'base64', purpose: 'media' })).json as { uploadId: string };
  assert.equal((await s.call('PUT', `/uploads/${created.uploadId}/0`, { data: text.slice(0, 48_000) })).status, 200);
  const half = await s.call('POST', '/systems/acme/assets', { uploadId: created.uploadId, name: 'half.mp4', kind: 'media' });
  assert.equal(half.status, 409, JSON.stringify(half.json));
  assert.equal((await s.call('DELETE', `/uploads/${created.uploadId}`)).status, 200);
  assert.deepEqual(await s.staging(), []);
  const gone = await s.add(mp4(5000), 'x.mp4', 'media', { staged: true, group: 'shots' });
  assert.equal(gone.status, 409, JSON.stringify(gone.json));
  const other = await s.call('POST', '/systems/acme/assets', { uploadId: await s.upload(PNG, false), name: 'x.png', kind: 'media', group: '_other' });
  assert.equal(other.status, 400);
  // A third staged upload while two are open.
  const open = async (): Promise<Answer> => s.call('POST', '/uploads', { total: 8, encoding: 'base64', purpose: 'media' });
  assert.deepEqual([(await open()).status, (await open()).status, (await open()).status], [200, 200, 409]);
  assert.equal(existsSync(s.at('assets/media')), false);
  assert.equal(Object.hasOwn(JSON.parse(await readFile(s.at('system.json'), 'utf8')) as object, 'assetGroups'), false);
});

test('QA S-E: two group saves on one stamp: one is saved, one is stale, and Undo puts system.json back; unknown keys stay', async (t) => {
  const s = await serve(t);
  if (s === null) return t.skip('dist/service/main.js is not built');
  assert.equal((await s.add(SVG, 'mark.svg', 'logo')).status, 200);
  assert.equal((await s.add(PNG, 'shot.png', 'media')).status, 200);
  assert.equal((await s.add(PDF, 'guide.pdf', 'media', { staged: true })).status, 200);
  const raw = JSON.parse(await readFile(s.at('system.json'), 'utf8')) as Record<string, unknown>;
  await writeFile(s.at('system.json'), `${JSON.stringify({ ...raw, futureKey: { keep: [1, 2] }, assetGroups: [{ id: 'kept', name: 'Kept', tile: 'm', items: [], note: 'the agent wrote this' }] }, null, 2)}\n`);
  const before = await readFile(s.at('system.json'), 'utf8');
  const stamp = (await s.detail()).stamps.systemJson ?? null;
  const one = [{ id: 'kept', name: 'Kept', tile: 'l', items: ['assets/media/shot.png'] }];
  const two = [{ id: 'kept', name: 'Kept', tile: 's', items: ['assets/media/guide.pdf'] }];
  const [a, b] = await Promise.all([s.save(stamp, one), s.save(stamp, two)]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409], JSON.stringify([a.json, b.json]));
  const won = a.status === 200 ? a : b;
  const written = JSON.parse(await readFile(s.at('system.json'), 'utf8')) as { futureKey: unknown; assetGroups: { note?: string; tile: string }[] };
  assert.equal(JSON.stringify(written.futureKey), '{"keep":[1,2]}');
  assert.equal(written.assetGroups[0]?.note, 'the agent wrote this');
  assert.equal(written.assetGroups[0]?.tile, a.status === 200 ? 'l' : 's');
  const undone = await s.call('POST', `/systems/acme/edits/${(won.json as SystemEditResponse).edit.id}/undo`, {});
  assert.equal(undone.status, 200, JSON.stringify(undone.json));
  assert.equal(await readFile(s.at('system.json'), 'utf8'), before);
  // 25 groups is over the rule (422); every file is still there after a save that drops every group.
  const many = Array.from({ length: 25 }, (_, n) => ({ id: `g-${n}`, name: `G ${n}`, tile: 'm', items: [] }));
  const again = (await s.detail()).stamps.systemJson ?? null;
  assert.equal((await s.save(again, many)).status, 422);
  assert.equal((await s.save(again, [])).status, 200);
  assert.deepEqual((await readdir(s.at('assets/media'))).sort(), ['guide.pdf', 'shot.png']);
  assert.deepEqual(await readdir(s.at('assets/logos')), ['mark.svg']);
});
