// The seven references routes over HTTP (documentation/specs/phase-3-technical.md §4 rows 8 to 14,
// §17): the bearer check, the slug gate, traversal in names, strict bodies, a gone design, and one
// whole add, note, preview, remove, undo and told through a real base64 upload.

import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { describe, test, type TestContext } from 'node:test';

import type { AddReferenceResponse, ReferencePreviewResponse, ReferencesResponse, RemoveReferenceResponse } from '../../../src/shared/api.ts';
import { REFERENCE_NOTE_MAX } from '../../../src/shared/limits.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { ensureReferences } from '../../../src/service/references/store.ts';
import { registerReferencesRoutes } from '../../../src/service/routes/references.ts';
import { registerUploadsRoutes } from '../../../src/service/routes/uploads.ts';
import { createUploadStore } from '../../../src/service/uploads.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { PNG } from './fixtures.ts';

const TOKEN = 'references-routes-token-0123456789';
type Answer = { status: number; json: Record<string, unknown> };

const serve = async (t: TestContext) => {
  const tmp = await useTmpRoot(t, 'dc-references-routes-');
  await tmp.writeDesign('d', { 'design.json': { version: 1, kind: 'canvas', title: 'D', screens: [] } });
  await tmp.write('secret.txt', 'outside');
  const ctx = createFakeContext({ root: tmp.root, overrides: { uploads: createUploadStore() } });
  t.after(() => ctx.dispose());
  const router = createRouter({ token: TOKEN, log: ctx.log });
  registerUploadsRoutes(router, ctx);
  registerReferencesRoutes(router, ctx);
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
    return { status: answer.status, json: (await answer.json()) as Record<string, unknown> };
  };
  const upload = async (bytes: Uint8Array): Promise<string> => {
    const text = Buffer.from(bytes).toString('base64');
    const created = await call('POST', '/uploads', { total: text.length, encoding: 'base64' });
    assert.equal(created.status, 200, JSON.stringify(created.json));
    const uploadId = String(created.json.uploadId);
    assert.equal((await call('PUT', `/uploads/${uploadId}/0`, { data: text })).status, 200);
    return uploadId;
  };
  return { tmp, ctx, call, upload };
};

const ROUTES: [string, string, unknown][] = [
  ['GET', '/designs/d/references', undefined],
  ['POST', '/designs/d/references', { uploadId: 'u_abcdefgh12', name: 'a.png' }],
  ['PATCH', '/designs/d/references', { name: 'a.png', note: 'x' }],
  ['GET', '/designs/d/references/preview?name=a.png', undefined],
  ['POST', '/designs/d/references/remove', { name: 'a.png' }],
  ['POST', '/designs/d/references/undo', { undoId: 'ru_abcdefgh12' }],
  ['POST', '/designs/d/references/told', { upTo: 1 }],
];

describe('references routes', () => {
  test('every route: no token or a wrong one is 401, a bad slug is 400, a gone design is 404', async (t) => {
    const { call } = await serve(t);
    for (const [method, url, body] of ROUTES) {
      assert.equal((await call(method, url, body, null)).status, 401, `${method} ${url} no token`);
      assert.equal((await call(method, url, body, 'wrong')).status, 401, `${method} ${url} wrong token`);
      const bad = await call(method, url.replace('/d/', '/..%2F..%2Fx/'), body);
      assert.equal(bad.status, 400, `${method} ${url} encoded slug`);
      const gone = await call(method, url.replace('/d/', '/no-such-design/'), body);
      assert.equal(gone.status, 404, `${method} ${url} gone`);
    }
  });

  test('a name that is a path is refused before any file is touched', async (t) => {
    const { call, tmp } = await serve(t);
    for (const name of ['../../secret.txt', '..\\..\\secret.txt', '/etc/passwd', 'C:\\x.png', '.chamber', 'a/b.png', '', ' a.png']) {
      for (const [method, url, body] of [
        ['PATCH', '/designs/d/references', { name, note: '' }],
        ['POST', '/designs/d/references/remove', { name }],
        ['GET', `/designs/d/references/preview?name=${encodeURIComponent(name)}`, undefined],
      ] as const) {
        const answer = await call(method, url, body);
        assert.equal(answer.status, 400, `${method} ${url} ${JSON.stringify(name)}`);
      }
    }
    assert.equal(await tmp.read('secret.txt'), 'outside');
  });

  test('strict bodies: unknown keys, wrong types, a long note, a bad upload id or upTo are 400', async (t) => {
    const { call } = await serve(t);
    const bad: [string, string, unknown][] = [
      ['POST', '/designs/d/references', { uploadId: 'u_abcdefgh12', name: 'a.png', extra: 1 }],
      ['POST', '/designs/d/references', { uploadId: '../x', name: 'a.png' }],
      ['POST', '/designs/d/references', { uploadId: 'u_abcdefgh12', name: '' }],
      ['POST', '/designs/d/references', { uploadId: 'u_abcdefgh12', name: 'a.png', note: 'x'.repeat(REFERENCE_NOTE_MAX + 1) }],
      ['PATCH', '/designs/d/references', { name: 'a.png' }],
      ['POST', '/designs/d/references/undo', { undoId: 'nope' }],
      ['POST', '/designs/d/references/told', { upTo: 0 }],
      ['POST', '/designs/d/references/told', { upTo: 1.5 }],
      ['POST', '/designs/d/references/told', { upTo: '1' }],
      ['POST', '/designs/d/references/told', []],
    ];
    for (const [method, url, body] of bad) assert.equal((await call(method, url, body)).status, 400, `${method} ${url} ${JSON.stringify(body).slice(0, 60)}`);
  });

  test('add, note, preview, remove, undo and told end to end', async (t) => {
    const { call, upload, tmp, ctx } = await serve(t);
    const added = (await call('POST', '/designs/d/references', { uploadId: await upload(PNG), name: 'Logo.png', note: 'the mark' })).json as unknown as AddReferenceResponse;
    assert.equal(added.reference?.name, 'Logo.png');
    const deck = (await call('POST', '/designs/d/references', { uploadId: await upload(PNG), name: 'deck.pptx' })).json as unknown as AddReferenceResponse;
    assert.equal(deck.refused?.reason, 'Save the deck as PDF first, then add it.');

    const noted = (await call('PATCH', '/designs/d/references', { name: 'Logo.png', note: 'only the mark' })).json as unknown as ReferencesResponse;
    assert.equal(noted.references[0]?.note, 'only the mark');
    const preview = (await call('GET', '/designs/d/references/preview?name=Logo.png')).json as unknown as ReferencePreviewResponse;
    assert.ok(preview.dataUrl?.startsWith('data:image/png;base64,'));

    const { undoId } = (await call('POST', '/designs/d/references/remove', { name: 'Logo.png' })).json as unknown as RemoveReferenceResponse;
    assert.deepEqual(await readdir(tmp.at('d/references')), []);
    const missing = await call('POST', '/designs/d/references/remove', { name: 'Logo.png' });
    assert.equal(missing.status, 404);
    assert.equal(missing.json.message, "Logo.png isn't in this design's references any more.");
    const back = (await call('POST', '/designs/d/references/undo', { undoId })).json as unknown as ReferencesResponse;
    assert.deepEqual(back.references.map((one) => one.name), ['Logo.png']);

    const pending = await ensureReferences(ctx).pending('d');
    assert.equal(pending.length, 1);
    const upTo = pending[0]?.seq ?? 0;
    assert.deepEqual((await call('POST', '/designs/d/references/told', { upTo })).json, { ok: true });
    assert.deepEqual((await call('POST', '/designs/d/references/told', { upTo })).json, { ok: true }, 'twice is fine');
    assert.deepEqual(await ensureReferences(ctx).pending('d'), []);
  });
});
