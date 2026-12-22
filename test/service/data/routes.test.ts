// The data routes built by WP-D1d (documentation/specs/phase-4-data-technical.md §4 rows 1 to 10 and 19, §10, §11)
// through the real router: read, query, trace, rows, picture, preview, add, replace, remove, undo and settings, with
// the bearer check, the data guard, the compare-and-swap on data.json, safe names in `sources/`, links refused, the
// trash, the key file and the change events. The same refusals for all 23 P4D routes are in p4-stub-routes.test.ts.
//
// Mutations that must turn these red (each was run, see the WP-D1d report): drop the type check in `assertDataPage`;
// drop the `baseSha` check in `addSource`; make `sourcesFolder` skip `ensurePlainFolder`; let `uniqueReferenceName`
// see no taken names; write live.json without the MAC check on read.

import assert from 'node:assert/strict';
import { lstat, mkdir, readdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import type { DataPageResponse, DataPictureResponse, DataPreviewResponse, DataResultsResponse, DataRowsResponse, DataTraceResponse, RemoveDataSourceResponse } from '../../../src/shared/api.ts';
import { XLSX_DAMAGED } from '../../../src/service/data/xlsx/zip-read.ts';
import { NOT_A_DATA_PAGE_MESSAGE } from '../../../src/service/routes/data.ts';
import { DATA_NEWER_WRITE } from '../../../src/service/data/live.ts';
import { PAGE_CHANGED_ADD, SOURCES_LINKED, UNDO_GONE } from '../../../src/service/data/sources.ts';
import { definitionWith, SALES_CSV, serveData, sha256, SLUG, snapshot } from './data-fixtures.ts';

const page = (json: unknown): DataPageResponse => json as DataPageResponse;

test('data routes: read the page, then query, trace, rows and a picture of its parts', async (t) => {
  const rig = await serveData(t);
  const read = await rig.call('GET', `/data/${SLUG}`);
  assert.equal(read.status, 200, read.text);
  const body = page(read.json);
  assert.equal(body.title, 'Sales');
  assert.equal(body.definitionSha, sha256(await readFile(path.join(rig.dir, 'data.json'))));
  assert.equal(body.datasets.length, 1);
  assert.equal(body.datasets[0]?.status, 'fresh');
  assert.equal(body.datasets[0]?.rows, 4);
  assert.deepEqual(body.datasets[0]?.usedBy, ['by-region', 'rows']);
  assert.equal(body.datasets[0]?.source.file?.name, 'sales.csv');

  const query = await rig.call('POST', `/data/${SLUG}/query`, { filters: {}, view: 'dashboard' });
  assert.equal(query.status, 200, query.text);
  const results = (query.json as DataResultsResponse).results;
  const revenue = results.find((one) => one.part === 'revenue');
  assert.equal(revenue?.state, 'ok');
  assert.equal(revenue?.data?.kind, 'number');

  const trace = await rig.call('POST', `/data/${SLUG}/trace`, { ref: { part: 'revenue', slot: 'value', key: {} }, filters: {} });
  assert.equal(trace.status, 200, trace.text);
  const traced = trace.json as DataTraceResponse;
  assert.equal(traced.raw, 700);
  assert.equal(traced.source.kind, 'file');
  assert.equal(traced.source.text, 'sales.csv');

  const rows = await rig.call('POST', `/data/${SLUG}/rows`, { dataset: 'orders', filters: {}, offset: 0, limit: 2 });
  assert.equal(rows.status, 200, rows.text);
  assert.equal((rows.json as DataRowsResponse).total, 4);
  assert.equal((rows.json as DataRowsResponse).rows.length, 2);

  const picture = await rig.call('GET', `/data/${SLUG}/parts/by-region/picture?scheme=dark&width=400&height=300`);
  assert.equal(picture.status, 200, picture.text);
  const svg = (picture.json as DataPictureResponse).svg;
  assert.match(svg, /^<svg /);
  assert.doesNotMatch(svg, /<script|on[a-z]+=/i);
  // Reads write nothing at all (no key, no live state).
  await assert.rejects(stat(rig.keyFile));
  assert.equal(await lstat(path.join(rig.dir, '.chamber', 'data')).catch(() => null), null);
});

test('data routes: the page read carries its comments for the pins, and still opens when they can\'t be read', async (t) => {
  const rig = await serveData(t);
  const comment = { id: 'c_aaaa1111', anchor: { part: 'revenue', point: null, label: 'Revenue' }, body: 'Is this right?', status: 'open', created: '2026-12-20T10:00:00.000Z', sentAt: null, sentVersion: null };
  await mkdir(path.join(rig.dir, '.chamber'), { recursive: true });
  const stateFile = path.join(rig.dir, '.chamber', 'artifact-state.json');
  await writeFile(stateFile, JSON.stringify({ version: 1, type: 'data', created: '2026-12-20T09:00:00.000Z', brief: '', sessionId: null, projectDirectory: null, comments: [comment] }));
  const read = await rig.call('GET', `/data/${SLUG}`);
  assert.equal(read.status, 200, read.text);
  assert.deepEqual(page(read.json).comments?.map((one) => [one.id, one.body]), [['c_aaaa1111', 'Is this right?']]);
  await writeFile(stateFile, 'not json');
  assert.equal((await rig.call('GET', `/data/${SLUG}`)).status, 200);
});

test('data routes: bad bodies are refused with a sentence, and an unknown dataset is 404', async (t) => {
  const rig = await serveData(t);
  const cases: [string, string, unknown, number][] = [
    ['POST', `/data/${SLUG}/query`, { filters: {}, view: 'poster' }, 400],
    ['POST', `/data/${SLUG}/query`, { filters: { Region: 'EU' } }, 400],
    ['POST', `/data/${SLUG}/query`, { filters: {}, extra: 1 }, 400],
    ['POST', `/data/${SLUG}/query`, { filters: {}, version: 'v_1' }, 400],
    ['POST', `/data/${SLUG}/trace`, { ref: { part: 'revenue', slot: 'nowhere', key: {} }, filters: {} }, 400],
    ['POST', `/data/${SLUG}/rows`, { filters: {}, offset: 0, limit: 10 }, 400],
    ['POST', `/data/${SLUG}/rows`, { dataset: 'orders', filters: {}, offset: -1, limit: 10 }, 400],
    ['POST', `/data/${SLUG}/rows`, { dataset: 'orders', filters: {}, offset: 0, limit: 101 }, 400],
    ['POST', `/data/${SLUG}/rows`, { dataset: 'missing', filters: {}, offset: 0, limit: 10 }, 404],
    ['GET', `/data/${SLUG}/parts/by-region/picture?scheme=sepia&width=400&height=300`, undefined, 400],
    ['GET', `/data/${SLUG}/parts/by-region/picture?scheme=dark&width=99999&height=300`, undefined, 400],
    ['GET', `/data/${SLUG}/parts/nope/picture?scheme=dark&width=400&height=300`, undefined, 404],
    ['PATCH', `/data/${SLUG}/settings`, { cacheAge: '2y' }, 400],
    ['PATCH', `/data/${SLUG}/settings`, { noticeShown: false }, 400],
    ['PATCH', `/data/${SLUG}/settings`, { cacheAgeBySource: { other: '1h' } }, 404],
  ];
  for (const [method, url, body, status] of cases) {
    const answer = await rig.call(method, url, body);
    assert.equal(answer.status, status, `${method} ${url} ${JSON.stringify(body)}: ${answer.text}`);
    assert.equal(typeof (answer.json as { message?: unknown }).message, 'string');
  }
});

test('data routes: a data page in a build that does not ship the type, a canvas, and a whiteboard are refused first, nothing written', async (t) => {
  const rig = await serveData(t, { shipped: false });
  await rig.tmp.write('shop/design.json', { version: 1, kind: 'canvas', title: 'Shop', screens: [{ id: 'home', title: 'Home' }] });
  await rig.tmp.write('shop/screens/home.html', '<h1>Home</h1>');
  const before = await snapshot(rig.tmp.root);
  for (const slug of [SLUG, 'shop']) {
    for (const [method, url, body] of [
      ['GET', `/data/${slug}`, undefined],
      ['POST', `/data/${slug}/query`, { filters: {} }],
      ['POST', `/data/${slug}/sources`, { uploadId: 'u_abcdefghijkl', name: 'a.csv', read: {}, columns: [], baseSha: '' }],
      ['POST', `/data/${slug}/sources/orders/remove`, { baseSha: 'f'.repeat(64) }],
      ['PATCH', `/data/${slug}/settings`, { refreshOnOpen: true }],
    ] as const) {
      const answer = await rig.call(method, url, body);
      assert.equal(answer.status, 409, `${slug} ${method} ${url}: ${answer.text}`);
      if (slug === 'shop') assert.equal((answer.json as { message: string }).message, NOT_A_DATA_PAGE_MESSAGE);
    }
  }
  assert.deepEqual(await snapshot(rig.tmp.root), before);
  await assert.rejects(stat(rig.keyFile));
});

test('data routes: a whiteboard of a build that ships both types is not a data page, nothing written (mutation: drop the type check)', async (t) => {
  const rig = await serveData(t);
  await rig.tmp.write('ideas/artifact.json', { schema: 'design-chamber/artifact@1', type: 'whiteboard', title: 'Ideas' });
  const before = await snapshot(rig.tmp.root);
  for (const [method, url, body] of [
    ['GET', '/data/ideas', undefined],
    ['POST', '/data/ideas/query', { filters: {} }],
    ['POST', '/data/ideas/sources/undo', { undoId: 'du_00000000000000000000' }],
    ['PATCH', '/data/ideas/settings', { refreshOnOpen: true }],
  ] as const) {
    const answer = await rig.call(method, url, body);
    assert.equal(answer.status, 409, `${method} ${url}: ${answer.text}`);
    assert.equal((answer.json as { message: string }).message, NOT_A_DATA_PAGE_MESSAGE);
  }
  assert.deepEqual(await snapshot(rig.tmp.root), before);
  await assert.rejects(stat(rig.keyFile));
});

test('data routes: add a file, then remove it and undo; data.json keeps the agent\'s unknown keys and entries', async (t) => {
  const definition = { ...definitionWith(), agentNote: 'keep me', datasets: [...definitionWith().datasets, { id: 'Broken', title: 'kept as written' }] };
  const rig = await serveData(t, { definition });
  const base = sha256(await readFile(path.join(rig.dir, 'data.json')));
  const uploadId = await rig.upload(Buffer.from('city,people\nParis,2100000\nLyon,520000\n'));
  const added = await rig.call('POST', `/data/${SLUG}/sources`, { uploadId, name: '../../Cities 2024.TXT', read: {}, columns: [{ name: 'people', type: 'number' }], baseSha: base });
  assert.equal(added.status, 200, added.text);
  const after = page(added.json);
  const cities = after.datasets.find((one) => one.id === 'cities-2024');
  assert.ok(cities, JSON.stringify(after.datasets.map((one) => one.id)));
  assert.equal(cities.rows, 2);
  // A clean name with the extension its content calls for, inside sources/, never where the name pointed.
  assert.deepEqual((await readdir(path.join(rig.dir, 'sources'))).sort(), ['Cities 2024.csv', 'sales.csv']);
  const written = JSON.parse(await readFile(path.join(rig.dir, 'data.json'), 'utf8')) as Record<string, unknown>;
  assert.equal(written.agentNote, 'keep me');
  assert.ok((written.datasets as { id: string }[]).some((one) => one.id === 'Broken'));
  // The staged file is gone, the event says the files changed, and a version was taken first.
  assert.deepEqual(await readdir(path.join(rig.tmp.root, '.chamber', 'uploads')), []);
  assert.ok(rig.events.some((event) => event.slug === SLUG && event.kind === 'files' && event.files?.includes('data.json')));
  assert.ok((await readdir(path.join(rig.dir, '.versions'))).length > 0);

  const removed = await rig.call('POST', `/data/${SLUG}/sources/cities-2024/remove`, { baseSha: after.definitionSha });
  assert.equal(removed.status, 200, removed.text);
  const { undoId } = removed.json as RemoveDataSourceResponse;
  assert.deepEqual(await readdir(path.join(rig.dir, 'sources')), ['sales.csv']);
  const trash = await readdir(path.join(rig.tmp.root, '.trash'));
  assert.equal(trash.length, 1);
  assert.deepEqual(await readdir(path.join(rig.tmp.root, '.trash', trash[0] ?? '')), ['Cities 2024.csv']);

  const undone = await rig.call('POST', `/data/${SLUG}/sources/undo`, { undoId });
  assert.equal(undone.status, 200, undone.text);
  assert.ok(page(undone.json).datasets.some((one) => one.id === 'cities-2024'));
  assert.deepEqual((await readdir(path.join(rig.dir, 'sources'))).sort(), ['Cities 2024.csv', 'sales.csv']);
  const again = await rig.call('POST', `/data/${SLUG}/sources/undo`, { undoId });
  assert.equal(again.status, 404);
  assert.equal((again.json as { message: string }).message, UNDO_GONE);
});

test('data routes: a stale baseSha is 409 and nothing moves; the upload is removed', async (t) => {
  const rig = await serveData(t);
  const uploadId = await rig.upload(Buffer.from(SALES_CSV));
  const before = await snapshot(rig.dir);
  const answer = await rig.call('POST', `/data/${SLUG}/sources`, { uploadId, name: 'more.csv', read: {}, columns: [], baseSha: 'a'.repeat(64) });
  assert.equal(answer.status, 409, answer.text);
  assert.equal((answer.json as { message: string }).message, PAGE_CHANGED_ADD);
  assert.deepEqual(await snapshot(rig.dir), before);
  assert.deepEqual(await readdir(path.join(rig.tmp.root, '.chamber', 'uploads')), []);
});

test('data routes: a workbook, a picture or a binary renamed .csv is refused by its content, and removed', async (t) => {
  const rig = await serveData(t);
  const base = sha256(await readFile(path.join(rig.dir, 'data.json')));
  const before = await snapshot(rig.dir);
  const hostile: [string, Uint8Array][] = [
    ['zip', Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5, 6])],
    ['png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])],
    ['nul', Buffer.from('a,b\n1,\u0000\n')],
    ['html', Buffer.from('<!doctype html><script>alert(1)</script>')],
  ];
  for (const [label, bytes] of hostile) {
    const uploadId = await rig.upload(bytes);
    const answer = await rig.call('POST', `/data/${SLUG}/sources`, { uploadId, name: 'sales-2.csv', read: {}, columns: [], baseSha: base });
    assert.equal(answer.status, 422, `${label}: ${answer.text}`);
    if (label === 'zip') assert.equal((answer.json as { message: string }).message, XLSX_DAMAGED.message);
    assert.deepEqual(await readdir(path.join(rig.tmp.root, '.chamber', 'uploads')), [], label);
  }
  assert.deepEqual(await snapshot(rig.dir), before);
});

test('data routes: a name that clashes by case or Unicode form gets a new name; nothing is replaced', async (t) => {
  const rig = await serveData(t, { files: { 'sources/sales.csv': SALES_CSV, 'sources/Café.csv': 'a\n1\n' } });
  const base = sha256(await readFile(path.join(rig.dir, 'data.json')));
  const uploadId = await rig.upload(Buffer.from('x,y\n1,2\n'));
  // NFD "Café" and an upper-case "SALES": both clash with a file already there.
  const answer = await rig.call('POST', `/data/${SLUG}/sources`, { uploadId, name: 'Café.csv', read: {}, columns: [], baseSha: base });
  assert.equal(answer.status, 200, answer.text);
  const names = (await readdir(path.join(rig.dir, 'sources'))).map((name) => name.normalize('NFC')).sort();
  assert.deepEqual(names, ['Café-2.csv', 'Café.csv', 'sales.csv']);
  assert.equal(await readFile(path.join(rig.dir, 'sources', 'sales.csv'), 'utf8'), SALES_CSV);
});

test('data routes: a sources folder that is a link is refused and nothing is written through it', async (t) => {
  const rig = await serveData(t, { files: {} });
  const outside = path.join(rig.tmp.root, '..', `outside-${path.basename(rig.tmp.root)}`);
  await mkdir(outside, { recursive: true });
  t.after(() => import('node:fs/promises').then(({ rm }) => rm(outside, { recursive: true, force: true })));
  await symlink(outside, path.join(rig.dir, 'sources'), 'junction');
  const base = sha256(await readFile(path.join(rig.dir, 'data.json')));
  const uploadId = await rig.upload(Buffer.from(SALES_CSV));
  const answer = await rig.call('POST', `/data/${SLUG}/sources`, { uploadId, name: 'sales.csv', read: {}, columns: [], baseSha: base });
  assert.equal(answer.status, 422, answer.text);
  assert.equal((answer.json as { message: string }).message, SOURCES_LINKED);
  assert.deepEqual(await readdir(outside), []);
  // A file source behind the link is never read either.
  const read = page((await rig.call('GET', `/data/${SLUG}`)).json);
  assert.equal(read.datasets[0]?.status, 'unreadable');
});

test('data routes: replace moves the old file to the trash and keeps the name', async (t) => {
  const rig = await serveData(t);
  const uploadId = await rig.upload(Buffer.from('region,month,revenue\nEU,2024-03-01,999\n'));
  const answer = await rig.call('POST', `/data/${SLUG}/sources/orders/replace`, { uploadId });
  assert.equal(answer.status, 200, answer.text);
  assert.equal(page(answer.json).datasets[0]?.rows, 1);
  assert.match(await readFile(path.join(rig.dir, 'sources', 'sales.csv'), 'utf8'), /999/);
  const trash = await readdir(path.join(rig.tmp.root, '.trash'));
  assert.equal(await readFile(path.join(rig.tmp.root, '.trash', trash[0] ?? '', 'sales.csv'), 'utf8'), SALES_CSV);
});

test('data routes: preview a staged upload and a file already in the page', async (t) => {
  const rig = await serveData(t);
  const uploadId = await rig.upload(Buffer.from('name;amount\nA;1,5\nB;2,5\n'));
  const staged = await rig.call('POST', `/data/${SLUG}/sources/preview`, { uploadId });
  assert.equal(staged.status, 200, staged.text);
  const preview = staged.json as DataPreviewResponse;
  assert.equal(preview.refused, null);
  assert.equal(preview.delimiter, ';');
  assert.deepEqual(preview.columns.map((one) => one.name), ['name', 'amount']);
  // A preview keeps the upload (the add takes it); Cancel frees the one data upload slot.
  assert.equal((await rig.call('DELETE', `/uploads/${uploadId}`)).status, 200);
  assert.deepEqual(await readdir(path.join(rig.tmp.root, '.chamber', 'uploads')), []);
  const own = await rig.call('POST', `/data/${SLUG}/sources/preview`, { dataset: 'orders' });
  assert.equal((own.json as DataPreviewResponse).rows.length, 4);
  const zip = await rig.upload(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]));
  const refused = await rig.call('POST', `/data/${SLUG}/sources/preview`, { uploadId: zip });
  assert.equal((refused.json as DataPreviewResponse).refused, XLSX_DAMAGED.message);
});

test('data routes: a key file the user can fix is a 422 with its sentence, and nothing is written', async (t) => {
  const rig = await serveData(t);
  await mkdir(path.dirname(rig.keyFile), { recursive: true });
  await writeFile(rig.keyFile, 'not a key');
  const answer = await rig.call('PATCH', `/data/${SLUG}/settings`, { refreshOnOpen: true });
  assert.equal(answer.status, 422, answer.text);
  assert.equal((answer.json as { message: string }).message, "Design Chamber couldn't save your settings: its key file isn't one Design Chamber made.");
  assert.equal(await readFile(rig.keyFile, 'utf8'), 'not a key');
  await assert.rejects(stat(path.join(rig.dir, '.chamber', 'data', 'live.json')));
});

test('data routes: settings write a MAC\'d live.json and a 0600 key beside settings, and say so with a data event', async (t) => {
  const rig = await serveData(t);
  const answer = await rig.call('PATCH', `/data/${SLUG}/settings`, { cacheAge: '1h', cacheAgeBySource: { orders: '1d' }, refreshOnOpen: true, noticeShown: true });
  assert.equal(answer.status, 200, answer.text);
  assert.equal(page(answer.json).settings.cacheAge, '1h');
  assert.equal(page(answer.json).settings.cacheAgeBySource.orders, '1d');
  const key = await stat(rig.keyFile);
  assert.equal(key.size, 32);
  if (process.platform !== 'win32') assert.equal(key.mode & 0o777, 0o600);
  const live = JSON.parse(await readFile(path.join(rig.dir, '.chamber', 'data', 'live.json'), 'utf8')) as Record<string, unknown>;
  assert.match(String(live.mac), /^[0-9a-f]{64}$/);
  assert.ok(rig.events.some((event) => event.slug === SLUG && event.kind === 'data' && event.dataChange === 'settings'));
  // The key never reaches an answer.
  const keyHex = (await readFile(rig.keyFile)).toString('hex');
  assert.ok(!answer.text.includes(keyHex));
  assert.ok(!answer.text.includes((await readFile(rig.keyFile)).toString('base64')));

  // A live.json the agent edited (the MAC no longer verifies) reads as the defaults.
  live.settings = { cacheAge: 'never', cacheAgeBySource: {}, refreshOnOpen: true };
  await writeFile(path.join(rig.dir, '.chamber', 'data', 'live.json'), JSON.stringify(live));
  const reread = page((await rig.call('GET', `/data/${SLUG}`)).json);
  assert.equal(reread.settings.cacheAge, null);
  assert.equal(reread.settings.refreshOnOpen, false);
});

test('data routes: a live.json that is a link is never written through', async (t) => {
  const rig = await serveData(t);
  await mkdir(path.join(rig.dir, '.chamber', 'data'), { recursive: true });
  const outside = path.join(rig.tmp.root, 'outside.json');
  await writeFile(outside, 'untouched');
  await symlink(outside, path.join(rig.dir, '.chamber', 'data', 'live.json'));
  const answer = await rig.call('PATCH', `/data/${SLUG}/settings`, { refreshOnOpen: true });
  assert.equal(answer.status, 422, answer.text);
  assert.equal(await readFile(outside, 'utf8'), 'untouched');
});

test('data routes: a newer data.json is shown but never written', async (t) => {
  const rig = await serveData(t, { definition: { ...definitionWith(), schema: 'design-chamber/data@2' } });
  const read = page((await rig.call('GET', `/data/${SLUG}`)).json);
  assert.ok(read.warnings.some((one) => one.code === 'data-newer'));
  const before = await snapshot(rig.dir);
  const removed = await rig.call('POST', `/data/${SLUG}/sources/orders/remove`, { baseSha: read.definitionSha });
  assert.equal(removed.status, 409, removed.text);
  assert.deepEqual(await snapshot(rig.dir), before);
});

test('data routes: a newer data.json refuses Add, Replace, Remove and Undo, and a newer live.json refuses settings; nothing is written (mutations: drop each newer guard)', async (t) => {
  const rig = await serveData(t);
  const refused = (answer: { status: number; json: unknown; text: string }, label: string): void => {
    assert.equal(answer.status, 409, `${label}: ${answer.text}`);
    assert.equal((answer.json as { message: string }).message, DATA_NEWER_WRITE, label);
  };
  // Undo needs a remove made while the page was still @1; then the agent rewrites data.json as @2.
  const base = sha256(await readFile(path.join(rig.dir, 'data.json')));
  const removed = await rig.call('POST', `/data/${SLUG}/sources/orders/remove`, { baseSha: base });
  assert.equal(removed.status, 200, removed.text);
  const { undoId } = removed.json as RemoveDataSourceResponse;
  await rig.tmp.write(`${SLUG}/data.json`, { ...definitionWith(), schema: 'design-chamber/data@2' });
  await rig.tmp.write(`${SLUG}/sources/sales.csv`, SALES_CSV);
  const newer = sha256(await readFile(path.join(rig.dir, 'data.json')));
  // The item's own state (`.chamber/artifact-state.json`) is seeded by the change watcher after the remove, on its
  // own time: not a data file, so left out.
  const pageFiles = async (): Promise<string[]> => (await snapshot(rig.dir)).filter((entry) => !entry.includes(`${path.sep}.chamber${path.sep}artifact-state.json:`) && !entry.endsWith(`${path.sep}.chamber/`));
  const before = await pageFiles();
  const trash = await snapshot(path.join(rig.tmp.root, '.trash'));
  const unchanged = async (label: string): Promise<void> => {
    assert.deepEqual(await pageFiles(), before, label);
    assert.deepEqual(await snapshot(path.join(rig.tmp.root, '.trash')), trash, label);
  };

  refused(await rig.call('POST', `/data/${SLUG}/sources/undo`, { undoId }), 'undo');
  await unchanged('undo');
  const forReplace = await rig.upload(Buffer.from('region,month,revenue\nEU,2024-03-01,999\n'));
  refused(await rig.call('POST', `/data/${SLUG}/sources/orders/replace`, { uploadId: forReplace }), 'replace');
  await unchanged('replace');
  const forAdd = await rig.upload(Buffer.from('city,people\nParis,2100000\n'));
  refused(await rig.call('POST', `/data/${SLUG}/sources`, { uploadId: forAdd, name: 'cities.csv', read: {}, columns: [], baseSha: newer }), 'add');
  await unchanged('add');
  refused(await rig.call('POST', `/data/${SLUG}/sources/orders/remove`, { baseSha: newer }), 'remove');
  await unchanged('remove');
  // The refused uploads are dropped, so the one data upload slot is free.
  assert.deepEqual(await readdir(path.join(rig.tmp.root, '.chamber', 'uploads')), []);

  // live.json written by a newer build: the settings write is refused and the file is untouched.
  await rig.tmp.write(`${SLUG}/.chamber/data/live.json`, { schema: 'design-chamber/data-live@2', settings: { cacheAge: '1h' }, future: true });
  const live = await snapshot(path.join(rig.dir, '.chamber', 'data'));
  refused(await rig.call('PATCH', `/data/${SLUG}/settings`, { refreshOnOpen: true }), 'settings');
  assert.deepEqual(await snapshot(path.join(rig.dir, '.chamber', 'data')), live);
});

test('data routes: a refused add body frees the upload slot, so the next data file is taken (mutation: check the body before the try)', async (t) => {
  const rig = await serveData(t);
  const base = sha256(await readFile(path.join(rig.dir, 'data.json')));
  const bodies: Record<string, unknown>[] = [
    { name: 'x'.repeat(256), read: {}, columns: [], baseSha: base },
    { name: 'a.csv', read: { nope: 1 }, columns: [], baseSha: base },
    { name: 'a.csv', read: {}, columns: [{ name: 'a', type: 'colour' }], baseSha: base },
    { name: 'a.csv', read: {}, columns: [], baseSha: 'nope' },
    { name: 'a.csv', read: {}, columns: [], baseSha: base, sheet: 'Sheet1' },
  ];
  for (const body of bodies) {
    const uploadId = await rig.upload(Buffer.from('city,people\nParis,2100000\n'));
    const answer = await rig.call('POST', `/data/${SLUG}/sources`, { uploadId, ...body });
    assert.ok(answer.status === 400 || answer.status === 422, `${JSON.stringify(body).slice(0, 60)}: ${answer.text}`);
    assert.deepEqual(await readdir(path.join(rig.tmp.root, '.chamber', 'uploads')), [], 'the staged file is removed');
  }
  // The slot is free: a new upload is accepted and added.
  const uploadId = await rig.upload(Buffer.from('city,people\nParis,2100000\n'));
  const added = await rig.call('POST', `/data/${SLUG}/sources`, { uploadId, name: 'cities.csv', read: {}, columns: [], baseSha: base });
  assert.equal(added.status, 200, added.text);
});

test('data routes: slash dates no value decides follow the window\'s locale; a date over 12 or the source\'s own order wins (mutation: drop the order from pageDatasets)', async (t) => {
  const definition = definitionWith();
  const ambiguous = { ...definition, datasets: [...definition.datasets, { id: 'when', title: 'When', columns: [{ name: 'day', type: 'date' }, { name: 'n', type: 'number' }], source: { kind: 'file', path: 'sources/when.csv' } }] };
  const rig = await serveData(t, { definition: ambiguous, files: { 'sources/sales.csv': SALES_CSV, 'sources/when.csv': 'day,n\n01/02/2024,1\n03/04/2024,2\n' } });
  const viewFile = path.join(path.dirname(rig.keyFile), 'view.json');
  const days = async (dataset: string): Promise<unknown[]> => {
    const rows = await rig.call('POST', `/data/${SLUG}/rows`, { dataset, filters: {}, offset: 0, limit: 10 });
    assert.equal(rows.status, 200, rows.text);
    return (rows.json as DataRowsResponse).rows.map((row) => row[0]);
  };
  const previewOrder = async (): Promise<string | null> => ((await rig.call('POST', `/data/${SLUG}/sources/preview`, { dataset: 'when' })).json as DataPreviewResponse).dateOrder;
  // No view.json: month first, as before.
  const monthFirst = await days('when');
  assert.equal(await previewOrder(), 'mdy');
  // A day-first window: the same file, read again (the cache key holds the order), says 2 January.
  await writeFile(viewFile, JSON.stringify({ v: 1, locale: 'en-GB' }));
  const dayFirst = await days('when');
  assert.notDeepEqual(dayFirst, monthFirst);
  assert.equal(await previewOrder(), 'dmy');
  await writeFile(viewFile, JSON.stringify({ v: 1, locale: 'en-US' }));
  assert.deepEqual(await days('when'), monthFirst);
  assert.equal(await previewOrder(), 'mdy');
  // What each reads as (day numbers): 2 January and 4 March month first, 1 February and 3 April day first.
  const iso = (value: unknown): string => (typeof value === 'number' ? new Date(value * 86_400_000).toISOString().slice(0, 10) : String(value));
  assert.deepEqual(monthFirst.map(iso), ['2024-01-02', '2024-03-04']);
  assert.deepEqual(dayFirst.map(iso), ['2024-02-01', '2024-04-03']);

  // A file with one date over 12 decides for itself, whatever the window says.
  await rig.tmp.write(`${SLUG}/sources/when.csv`, 'day,n\n13/02/2024,1\n03/04/2024,2\n');
  await writeFile(viewFile, JSON.stringify({ v: 1, locale: 'en-US' }));
  assert.deepEqual((await days('when')).map(iso), ['2024-02-13', '2024-04-03']);
  assert.equal(await previewOrder(), 'dmy');

  // The source's own read.dateOrder in data.json wins over the window.
  await rig.tmp.write(`${SLUG}/sources/when.csv`, 'day,n\n01/02/2024,1\n03/04/2024,2\n');
  await rig.tmp.write(`${SLUG}/data.json`, { ...ambiguous, datasets: ambiguous.datasets.map((one) => (one.id === 'when' ? { ...one, source: { ...one.source, read: { dateOrder: 'mdy' } } } : one)) });
  await writeFile(viewFile, JSON.stringify({ v: 1, locale: 'en-GB' }));
  assert.deepEqual((await days('when')).map(iso), ['2024-01-02', '2024-03-04']);
  assert.equal(await previewOrder(), 'mdy');

  // A locale the runtime doesn't know, or a view.json that isn't JSON, is no order: month first.
  await rig.tmp.write(`${SLUG}/data.json`, ambiguous);
  await writeFile(viewFile, JSON.stringify({ v: 1, locale: 'xx-YY' }));
  assert.equal(await previewOrder(), 'mdy');
  await writeFile(viewFile, 'not json');
  assert.equal(await previewOrder(), 'mdy');
});

test('data routes: digits past 2^53 are an ID kept as text, exactly as in the file, in the preview, the add and the rows (mutation: drop the safe-integer test)', async (t) => {
  const rig = await serveData(t);
  const base = sha256(await readFile(path.join(rig.dir, 'data.json')));
  const ids = ['1234567890123456789', '1234567890123456790', '9007199254740993'];
  const uploadId = await rig.upload(Buffer.from(`id,amount\n${ids.map((id, n) => `${id},${n + 1}`).join('\n')}\n`));
  const preview = (await rig.call('POST', `/data/${SLUG}/sources/preview`, { uploadId, name: 'ids.csv' })).json as DataPreviewResponse;
  assert.deepEqual(preview.columns.map((one) => [one.name, one.type, one.bad]), [['id', 'text', 0], ['amount', 'number', 0]]);
  assert.deepEqual(preview.rows.map((row) => row[0]), ids);
  const added = await rig.call('POST', `/data/${SLUG}/sources`, { uploadId, name: 'ids.csv', read: {}, columns: [], baseSha: base });
  assert.equal(added.status, 200, added.text);
  const written = JSON.parse(await readFile(path.join(rig.dir, 'data.json'), 'utf8')) as { datasets: { id: string; columns: { name: string; type: string }[] }[] };
  assert.equal(written.datasets.find((one) => one.id === 'ids')?.columns[0]?.type, 'text');
  const rows = await rig.call('POST', `/data/${SLUG}/rows`, { dataset: 'ids', filters: {}, offset: 0, limit: 10 });
  assert.equal(rows.status, 200, rows.text);
  assert.deepEqual((rows.json as DataRowsResponse).rows.map((row) => row[0]), ids);
});
