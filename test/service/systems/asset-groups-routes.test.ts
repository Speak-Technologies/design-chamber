// Phase 4 S1 asset groups over HTTP, against a real system store in a temp designs root: media files (pictures in
// memory, video and PDF staged on disk) into assets/media/, filing in a group, the virtual Logos group (nothing
// rewritten until the user changes a group), the group save through POST /systems/:id/edits (stamp, version, ledger,
// Undo), and the hostile set: lying types, truncated heads, oversize, `..`, NFD, device names, links, a repo home.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, symlink, truncate, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { ASSET_GROUP_GONE, ASSET_ITEM_GONE, ASSET_ITEM_TWICE, ASSET_GROUP_NAME_TAKEN } from '../../../src/shared/asset-groups.ts';
import type { AddSystemAssetResponse, CreateSystemResponse, SystemEditResponse } from '../../../src/shared/api.ts';
import { SYSTEM_BYTES_MAX } from '../../../src/shared/limits.ts';
import type { SystemDetail, SystemState } from '../../../src/shared/types.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerSystemAssetRoutes } from '../../../src/service/routes/system-assets.ts';
import { registerSystemEditRoutes } from '../../../src/service/routes/system-edits.ts';
import { registerSystemsRoutes } from '../../../src/service/routes/systems.ts';
import { registerUploadsRoutes } from '../../../src/service/routes/uploads.ts';
import { parseSystemEditsFile } from '../../../src/service/systems/edits-file.ts';
import { STAGED_MEDIA_TOO_LARGE } from '../../../src/service/staged-uploads.ts';
import { createUploadStore } from '../../../src/service/uploads.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const TOKEN = 'asset-groups-routes-token-0123456789';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 7)]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>', 'utf8');
const GIF = Buffer.concat([Buffer.from('GIF89a', 'latin1'), Buffer.alloc(40, 1)]);
const box = (brand: string): Buffer => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from(`ftyp${brand}`, 'latin1'), Buffer.from([0, 0, 2, 0]), Buffer.from('isomiso2', 'latin1')]);
const MP4 = Buffer.concat([box('isom'), Buffer.alloc(5000, 3)]);
const MOV = Buffer.concat([box('qt  '), Buffer.alloc(5000, 3)]);
const ebml = (docType: string): Buffer => Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x84]), Buffer.from(docType, 'latin1'), Buffer.alloc(3000, 2)]);
const WEBM = ebml('webm');
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Page >> endobj\n2 0 obj << /Type /Page >> endobj\n3 0 obj << /Type /Pages >> endobj\n', 'latin1');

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
  registerUploadsRoutes(router, ctx);
  registerSystemAssetRoutes(router, ctx);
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
  /** The guest's chunker; `staged` sends it with purpose `media` (on disk, as the panel does for video and PDF). */
  const upload = async (bytes: Buffer, staged = false): Promise<string> => {
    const text = bytes.toString('base64');
    const created = await call('POST', '/uploads', { total: text.length, encoding: 'base64', ...(staged ? { purpose: 'media' } : {}) });
    assert.equal(created.status, 200, JSON.stringify(created.json));
    const { uploadId } = created.json as { uploadId: string };
    for (let at = 0, index = 0; at < text.length; at += 50_000, index += 1) {
      const put = await call('PUT', `/uploads/${uploadId}/${index}`, { data: text.slice(at, at + 50_000) });
      assert.equal(put.status, 200, JSON.stringify(put.json));
    }
    return uploadId;
  };
  const add = async (bytes: Buffer, name: string, kind: 'logo' | 'media' | 'source' | 'font', options: { group?: string; staged?: boolean } = {}): Promise<Answer> =>
    call('POST', '/systems/acme/assets', { uploadId: await upload(bytes, options.staged ?? false), name, kind, ...(options.group === undefined ? {} : { group: options.group }) });
  const made = await call('POST', '/systems', { name: 'Acme', brand: true });
  assert.equal((made.json as CreateSystemResponse).id, 'acme');
  const at = (rel: string): string => tmp.at(`_systems/acme/${rel}`);
  const detail = async (): Promise<SystemDetail> => (await call('GET', '/systems/acme')).json as SystemDetail;
  const systemJson = async (): Promise<Record<string, unknown>> => JSON.parse(await readFile(at('system.json'), 'utf8')) as Record<string, unknown>;
  const staging = async (): Promise<string[]> => readdir(path.join(tmp.root, '.chamber', 'uploads')).catch(() => []);
  const groupsOf = (one: SystemDetail): [string, boolean, string[]][] => (one.assetGroups ?? []).map((group) => [group.id, group.virtual, group.items.map((item) => item.file)]);
  return { tmp, ctx, call, upload, add, at, detail, systemJson, staging, groupsOf };
};

test('a media upload refuses a missing or wrong token with 401 and writes nothing', async (t) => {
  const { call, upload, at } = await serve(t);
  const uploadId = await upload(PNG);
  for (const token of [null, 'wrong-token']) {
    assert.equal((await call('POST', '/systems/acme/assets', { uploadId, name: 'a.png', kind: 'media', group: 'logos' }, token)).status, 401);
  }
  await assert.rejects(readdir(at('assets/media')), { code: 'ENOENT' });
});

test('existing logos show as a virtual Logos group, and nothing is rewritten until the user changes a group', async (t) => {
  const { add, at, detail, systemJson, groupsOf } = await serve(t);
  assert.equal((await add(SVG, 'mark.svg', 'logo')).status, 200);
  assert.equal((await add(PNG, 'word.png', 'logo')).status, 200);
  const before = await readFile(at('system.json'), 'utf8');
  const shown = await detail();
  assert.deepEqual(groupsOf(shown), [['logos', true, ['assets/logos/mark.svg', 'assets/logos/word.png']]]);
  assert.equal(shown.cover?.logo, 'assets/logos/mark.svg');
  assert.equal(shown.cover?.name, 'Acme');
  // Reading the detail twice wrote nothing.
  await detail();
  assert.equal(await readFile(at('system.json'), 'utf8'), before);
  assert.equal(Object.hasOwn(await systemJson(), 'assetGroups'), false);
});

test('a picture as media lands in assets/media/ with no system.json change and shows in Other', async (t) => {
  const { add, at, detail, groupsOf } = await serve(t);
  const before = await readFile(at('system.json'), 'utf8');
  const added = await add(PNG, 'Hero shot.png', 'media');
  assert.equal(added.status, 200, JSON.stringify(added.json));
  assert.deepEqual((added.json as AddSystemAssetResponse).asset, { file: 'assets/media/Hero shot.png', kind: 'media', bytes: PNG.length, group: null });
  assert.equal(await readFile(at('system.json'), 'utf8'), before);
  assert.deepEqual(groupsOf(await detail()), [['_other', true, ['assets/media/Hero shot.png']]]);
});

test('a video and a PDF are staged on disk, moved into place, and the staging folder is left empty', async (t) => {
  const { add, at, detail, staging } = await serve(t);
  for (const [bytes, name] of [[MP4, 'launch.mp4'], [WEBM, 'loop.webm'], [PDF, 'guide.pdf'], [GIF, 'spin.gif']] as const) {
    const added = await add(bytes, name, 'media', { staged: true });
    assert.equal(added.status, 200, `${name}: ${JSON.stringify(added.json)}`);
    assert.deepEqual(await readFile(at(`assets/media/${name}`)), bytes, name);
  }
  assert.deepEqual(await staging(), []);
  const other = (await detail()).assetGroups?.find((group) => group.id === '_other');
  assert.deepEqual(
    other?.items.map((item) => [item.file, item.kind, item.pages]),
    [
      ['assets/media/guide.pdf', 'pdf', 2],
      ['assets/media/launch.mp4', 'video', null],
      ['assets/media/loop.webm', 'video', null],
      ['assets/media/spin.gif', 'picture', null],
    ],
  );
});

test('hostile files: lying types, truncated heads and wrong kinds are refused, and nothing is left behind', async (t) => {
  const { add, at, staging } = await serve(t);
  const cases: [Buffer, string, 'media' | 'logo' | 'source', boolean, string][] = [
    [PNG, 'fake.mp4', 'media', true, "fake.mp4 isn't a real MP4 file."],
    [MOV, 'renamed.mp4', 'media', true, "renamed.mp4 isn't a real MP4 file."],
    [ebml('matroska'), 'renamed.webm', 'media', true, "renamed.webm isn't a real WebM file."],
    [MP4.subarray(0, 8), 'cut.mp4', 'media', true, "cut.mp4 isn't a real MP4 file."],
    [PNG, 'fake.pdf', 'media', true, "fake.pdf isn't a real PDF file."],
    [MP4, 'fake.png', 'media', false, "fake.png isn't a real PNG file."],
    [PNG.subarray(0, 4), 'cut.png', 'media', false, "cut.png isn't a real PNG file."],
    [MP4, 'clip.mp4', 'logo', false, 'clip.mp4 is a video. Add it to an asset group.'],
    [MP4, 'clip.mp4', 'source', false, 'clip.mp4 is a video. Add it to an asset group.'],
    [GIF, 'spin.gif', 'logo', false, "spin.gif isn't a file type design systems use."],
    [Buffer.from('wOF2xxxx'), 'face.woff2', 'media', false, "face.woff2 can't go in an asset group. Use a picture, an MP4 or WebM video, or a PDF."],
  ];
  for (const [bytes, name, kind, staged, sentence] of cases) {
    const answer = await add(bytes, name, kind, { staged });
    assert.equal(answer.status, 422, `${name}: ${JSON.stringify(answer.json)}`);
    assert.equal(messageOf(answer), sentence, name);
  }
  assert.deepEqual(await staging(), []);
  assert.deepEqual(await readdir(at('assets/media')).catch(() => []), []);
});

test('hostile names: `..`, separators, NFD and device names never leave assets/media/ or replace a file', async (t) => {
  const { add, at } = await serve(t);
  const nfd = 'Café.png';
  const files: string[] = [];
  for (const name of ['../../../escape.png', '..\\..\\win.png', 'CON.png', 'nul.mp4', nfd, 'Café.png']) {
    const bytes = name.endsWith('.mp4') ? MP4 : PNG;
    const answer = await add(bytes, name, 'media', { staged: name.endsWith('.mp4') });
    assert.equal(answer.status, 200, `${name}: ${JSON.stringify(answer.json)}`);
    files.push((answer.json as AddSystemAssetResponse).asset.file);
  }
  for (const file of files) assert.match(file, /^assets\/media\/[^/\\]+$/, file);
  assert.equal(new Set(files.map((file) => file.normalize('NFC').toLowerCase())).size, files.length, 'every name is its own file');
  assert.ok(!files.some((file) => /^assets\/media\/(con|nul)\./i.test(file)), files.join(', '));
  await assert.rejects(readFile(path.join(at(''), '..', '..', 'escape.png')), { code: 'ENOENT' });
  // A second upload of the same name never replaces the first.
  const again = await add(Buffer.concat([PNG, Buffer.from([1])]), 'CON.png', 'media');
  assert.notEqual((again.json as AddSystemAssetResponse).asset.file, files[2]);
  assert.deepEqual(await readFile(at(files[2] ?? '')), PNG);
});

test('oversize: a staged file past the media cap is refused at once; a picture over 10 MB and the system total too', async (t) => {
  const { call, add, at } = await serve(t);
  const tooBig = await call('POST', '/uploads', { total: Math.ceil(((32 * 1024 * 1024 + 1) * 4) / 3) + 4, encoding: 'base64', purpose: 'media' });
  assert.deepEqual([tooBig.status, messageOf(tooBig)], [413, STAGED_MEDIA_TOO_LARGE]);
  const picture = await add(Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)]), 'huge.png', 'media', { staged: true });
  assert.deepEqual([picture.status, messageOf(picture)], [422, 'huge.png is too large. Pictures can be up to 10 MB.']);
  await mkdir(at('sources'), { recursive: true });
  await writeFile(at('sources/big.pdf'), '');
  await truncate(at('sources/big.pdf'), SYSTEM_BYTES_MAX - 100);
  const over = await add(MP4, 'launch.mp4', 'media', { staged: true });
  assert.deepEqual([over.status, messageOf(over)], [422, 'launch.mp4 would take this design system over 256 MB of files.']);
  await assert.rejects(readFile(at('assets/media/launch.mp4')), { code: 'ENOENT' });
});

test('a data-file upload is not taken as media, and a staged upload is taken for media only', async (t) => {
  const { call, upload, at } = await serve(t);
  const text = MP4.toString('base64');
  const created = (await call('POST', '/uploads', { total: text.length, encoding: 'base64', purpose: 'data-file' })).json as { uploadId: string };
  assert.equal((await call('PUT', `/uploads/${created.uploadId}/0`, { data: text })).status, 200);
  const wrongPurpose = await call('POST', '/systems/acme/assets', { uploadId: created.uploadId, name: 'launch.mp4', kind: 'media' });
  assert.equal(wrongPurpose.status, 409);
  const staged = await upload(SVG, true);
  const asLogo = await call('POST', '/systems/acme/assets', { uploadId: staged, name: 'mark.svg', kind: 'logo' });
  assert.equal(asLogo.status, 400);
  await assert.rejects(readdir(at('assets/logos')), { code: 'ENOENT' });
});

test('filing: a first logo in the virtual Logos group writes it with every logo; another group appends; a gone group is 409', async (t) => {
  const { add, at, call, detail, systemJson, groupsOf } = await serve(t);
  assert.equal((await add(SVG, 'mark.svg', 'logo')).status, 200);
  const filed = await add(PNG, 'word.png', 'logo', { group: 'logos' });
  assert.equal((filed.json as AddSystemAssetResponse).asset.group, 'logos');
  assert.deepEqual((await systemJson()).assetGroups, [{ id: 'logos', name: 'Logos', tile: 'm', items: ['assets/logos/mark.svg', 'assets/logos/word.png'] }]);
  assert.deepEqual(groupsOf(await detail()), [['logos', false, ['assets/logos/mark.svg', 'assets/logos/word.png']]]);

  const gone = await add(PNG, 'shot.png', 'media', { group: 'shots' });
  assert.deepEqual([gone.status, messageOf(gone)], [409, ASSET_GROUP_GONE]);
  await assert.rejects(readdir(at('assets/media')), { code: 'ENOENT' });

  for (const [group, kind] of [['../x', 'media'], ['Shots', 'media'], ['logos', 'font']] as const) {
    const bad = await call('POST', '/systems/acme/assets', { uploadId: 'u_abcdefghijkl', name: 'a.png', kind, group });
    assert.equal(bad.status, 400, `${group} ${kind}`);
  }
});

const save = (call: (method: string, url: string, body?: unknown) => Promise<Answer>, stamp: string | null, assetGroups: unknown): Promise<Answer> =>
  call('POST', '/systems/acme/edits', { op: 'save', stamps: { systemJson: stamp }, assetGroups });

test('saving the groups: stamp-checked, a version, a ledger line for the agent, and Undo puts system.json back', async (t) => {
  const { add, at, call, detail, groupsOf } = await serve(t);
  await add(SVG, 'mark.svg', 'logo');
  await add(PNG, 'shot.png', 'media');
  await add(MP4, 'launch.mp4', 'media', { staged: true });
  const first = await detail();
  const before = await readFile(at('system.json'), 'utf8');
  const groups = [
    { id: 'shots', name: '  Product   shots ', tile: 'l', items: ['assets/media/launch.mp4', 'assets/media/shot.png'] },
    { id: 'logos', name: 'Brand marks', tile: 's', items: ['assets/logos/mark.svg'] },
  ];
  const answer = await save(call, first.stamps.systemJson ?? null, groups);
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  const edit = answer.json as SystemEditResponse;
  assert.equal(edit.edit.undoable, true);
  assert.ok(edit.version !== null, 'a version before the change');
  const written = JSON.parse(await readFile(at('system.json'), 'utf8')) as { assetGroups: unknown };
  assert.deepEqual(written.assetGroups, [
    { id: 'shots', name: 'Product shots', tile: 'l', items: ['assets/media/launch.mp4', 'assets/media/shot.png'] },
    { id: 'logos', name: 'Brand marks', tile: 's', items: ['assets/logos/mark.svg'] },
  ]);
  assert.deepEqual(groupsOf(await detail()), [
    ['shots', false, ['assets/media/launch.mp4', 'assets/media/shot.png']],
    ['logos', false, ['assets/logos/mark.svg']],
  ]);
  const ledger = parseSystemEditsFile(JSON.parse(await readFile(at('.chamber/edits.json'), 'utf8')) as unknown).file.ledger;
  assert.deepEqual(
    ledger.map((entry) => ('what' in entry ? entry.what : entry.kind)),
    ['the asset groups (added "Product shots"; and 2 more)'],
  );

  // The old stamp is stale now, and nothing is written.
  const stale = await save(call, first.stamps.systemJson ?? null, []);
  assert.deepEqual([stale.status, messageOf(stale)], [409, 'Acme changed while you were editing. Nothing was saved.']);

  const undone = await call('POST', `/systems/acme/edits/${edit.edit.id}/undo`, {});
  assert.equal(undone.status, 200, JSON.stringify(undone.json));
  assert.equal(await readFile(at('system.json'), 'utf8'), before);
});

test('saving the groups: the rules, and files that are links or gone are never taken', async (t) => {
  const { tmp, add, at, call, detail } = await serve(t);
  await add(PNG, 'shot.png', 'media');
  await add(SVG, 'mark.svg', 'logo');
  // A link in assets/media/ (to a file outside the system) is not a file a group can hold.
  await writeFile(tmp.at('outside.png'), PNG);
  let linked = true;
  try {
    await symlink(tmp.at('outside.png'), at('assets/media/link.png'));
  } catch {
    linked = false; // Windows without the right to make links
  }
  const shown = await detail();
  assert.ok(!(shown.assetGroups ?? []).some((group) => group.items.some((item) => item.file === 'assets/media/link.png')));
  const stamp = shown.stamps.systemJson ?? null;
  const g = (id: string, name: string, items: string[]) => ({ id, name, tile: 'm', items });
  const refusals: [unknown, number, string | null][] = [
    [[g('a', 'Shots', ['assets/media/shot.png']), g('b', 'More', ['assets/media/shot.png'])], 422, ASSET_ITEM_TWICE],
    [[g('a', 'Café', []), g('b', 'CAFÉ', [])], 422, ASSET_GROUP_NAME_TAKEN],
    [[g('a', 'Shots', ['assets/media/gone.png'])], 409, ASSET_ITEM_GONE],
    [[g('a', 'Shots', ['assets/media/../logos/mark.svg'])], 422, null],
    [[g('a', 'Shots', ['../../../etc/passwd'])], 422, null],
    [[g('_other', 'Other', [])], 422, null],
    [[{ ...g('a', 'Shots', []), extra: true }], 400, null],
    [[{ ...g('a', 'Shots', []), tile: 'xl' }], 400, null],
    [{ a: 1 }, 400, null],
  ];
  if (linked) refusals.push([[g('a', 'Shots', ['assets/media/link.png'])], 409, ASSET_ITEM_GONE]);
  const before = await readFile(at('system.json'), 'utf8');
  for (const [groups, status, sentence] of refusals) {
    const answer = await save(call, stamp, groups);
    assert.equal(answer.status, status, JSON.stringify(groups));
    if (sentence !== null) assert.equal(messageOf(answer), sentence);
  }
  // No stamp at all is a bad request, not a blind write.
  assert.equal((await call('POST', '/systems/acme/edits', { op: 'save', stamps: {}, assetGroups: [] })).status, 400);
  assert.equal(await readFile(at('system.json'), 'utf8'), before);
});

test('a repo-backed system refuses a media upload and a group save with 422 read-only, and the staged file is removed', async (t) => {
  const { tmp, call, upload, at, staging } = await serve(t);
  const state = JSON.parse(await readFile(at('.chamber/state.json'), 'utf8')) as SystemState;
  const home = { kind: 'repo', directory: path.join(tmp.root, 'shop'), folder: 'design-system', livingPage: 'design-system/index.html', adoptedAt: '2026-11-20T10:00:00.000Z' };
  await writeFile(at('.chamber/state.json'), `${JSON.stringify({ ...state, home }, null, 2)}\n`);
  const sentence = 'Acme lives in shop. Change the values there, or ask the agent here.';
  const uploadId = await upload(MP4, true);
  const added = await call('POST', '/systems/acme/assets', { uploadId, name: 'launch.mp4', kind: 'media' });
  assert.deepEqual([added.status, messageOf(added)], [422, sentence]);
  assert.deepEqual(await staging(), []);
  const sha = createHash('sha256').update(await readFile(at('system.json'))).digest('hex');
  const saved = await save(call, sha, []);
  assert.equal(saved.status, 422);
  await assert.rejects(readdir(at('assets/media')), { code: 'ENOENT' });
});
