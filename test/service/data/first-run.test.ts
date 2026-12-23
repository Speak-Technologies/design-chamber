// The first thing anyone does: the designs folder is not there yet. Everything that makes something makes the folder;
// what only reads or changes something never does. The real service process, on a settings file whose folder is missing.
//
// Mutations that must turn it red (each tried): drop `makeRoot` from the staged uploads; drop it from New folder.

import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { CreateArtifactResponse, CreateUploadResponse, DataPageResponse } from '../../../src/shared/api.ts';
import { useServiceProcess } from '../../helpers/service-process.ts';

const CSV = 'region,revenue\nEU,100\nUS,200\n';
const there = (folder: string): Promise<boolean> => stat(folder).then(() => true, () => false);

const setup = async (t: TestContext, place: (dir: string) => Promise<string>) => {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'dc-first-run-')));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const root = await place(dir);
  const settings = path.join(dir, 'settings.json');
  await writeFile(settings, JSON.stringify({ version: 1, root, downloadsDir: path.join(dir, 'downloads') }));
  const service = await useServiceProcess(t, { DC_SETTINGS_PATH: settings });
  const call = async (method: string, url: string, body?: unknown) => {
    const answer = await service.request(url, { method, ...(body === undefined ? {} : { body }) });
    const text = await answer.text();
    return { status: answer.status, text, json: JSON.parse(text) as unknown };
  };
  return { dir, root, call };
};
const missing = async (dir: string): Promise<string> => path.join(dir, 'Documents', 'Designs');
const wants = { total: Buffer.from(CSV).toString('base64').length, encoding: 'base64', purpose: 'data-file' };

test('New data page with no designs folder: the file goes up, the page is made and the source is on it', async (t) => {
  const { root, call } = await setup(t, missing);
  assert.deepEqual((await call('GET', '/designs')).status, 200);
  assert.equal(await there(root), false, 'reading makes nothing');

  const upload = await call('POST', '/uploads', wants);
  assert.equal(upload.status, 200, upload.text);
  const { uploadId } = upload.json as CreateUploadResponse;
  const put = await call('PUT', `/uploads/${uploadId}/0`, { data: Buffer.from(CSV).toString('base64') });
  assert.equal(put.status, 200, put.text);
  const made = await call('POST', '/artifacts', { type: 'data', title: 'Sales', brief: '', projectDirectory: null });
  assert.equal(made.status, 200, made.text);
  const { slug } = made.json as CreateArtifactResponse;
  const page = (await call('GET', `/data/${slug}`)).json as DataPageResponse;
  const added = await call('POST', `/data/${slug}/sources`, { uploadId, name: 'sales.csv', read: {}, columns: [{ name: 'region', type: 'text' }, { name: 'revenue', type: 'number' }], baseSha: page.definitionSha });
  assert.equal(added.status, 200, added.text);
  assert.deepEqual((added.json as DataPageResponse).datasets.map((dataset) => dataset.rows), [2]);
});

test('New folder, New whiteboard and New page with no designs folder each make it', async (t) => {
  const { dir, root, call } = await setup(t, missing);
  for (const [url, body] of [
    ['/folders', { name: 'Clients' }],
    ['/artifacts', { type: 'whiteboard', title: 'Ideas', brief: '', projectDirectory: null }],
    ['/designs', { kind: 'page', title: 'Letter' }],
    ['/systems', { name: 'Acme' }],
  ] as const) {
    await rm(path.join(dir, 'Documents'), { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    const answer = await call('POST', url, body);
    assert.equal(answer.status, 200, `${url} ${answer.text}`);
    assert.equal(await there(root), true, url);
  }
});

test('a designs folder that can’t be made says so in words, not as an unexpected problem', async (t) => {
  const { call } = await setup(t, async (dir) => {
    await writeFile(path.join(dir, 'Documents'), 'a file');
    return path.join(dir, 'Documents', 'Designs');
  });
  for (const [url, body] of [['/uploads', wants], ['/folders', { name: 'Clients' }]] as const) {
    const answer = await call('POST', url, body);
    assert.equal(answer.status, 400, answer.text);
    assert.match((answer.json as { message: string }).message, /Part of .* is a file, not a folder\. Pick another path\./);
  }
});
