// URL capture over HTTP (documentation/specs/phase-3-technical.md §4 row 15, AD-17, §17): the bearer
// check on `POST /capture-check`, strict bodies, the verdicts for public, private and local addresses,
// and the `capture` job refused before it is queued (bad options, a private address, a local page
// not confirmed, no browser, a gone design). No browser runs here; `run.e2e.test.ts` drives one.

import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { describe, test, type TestContext } from 'node:test';

import type { CaptureCheckResponse, ExportJobsResponse } from '../../../src/shared/api.ts';
import { OWN_ADDRESS_SENTENCE } from '../../../src/service/capture/address-policy.ts';
import { CONFIRM_SENTENCE, NOT_CONFIRMED_SENTENCE } from '../../../src/service/capture/run.ts';
import { NO_BROWSER_SENTENCE } from '../../../src/service/export/plan.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { ensureCapture, registerCaptureRoutes, type CaptureOverrides } from '../../../src/service/routes/capture.ts';
import { registerExportJobRoutes } from '../../../src/service/routes/export-jobs.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const TOKEN = 'capture-routes-token-0123456789';
const SERVICE_PORT = 47_123;

/** Names the tests resolve: public, private, metadata, a rebinder's mix, and localhost. */
const DNS: Record<string, string[]> = {
  'example.com': ['93.184.216.34'],
  'www.example.com': ['93.184.216.34', '2606:2800:220:1::1'],
  'intranet.test': ['10.1.2.3'],
  'metadata.test': ['169.254.169.254'],
  'mixed.test': ['93.184.216.34', '192.168.1.10'],
  localhost: ['127.0.0.1', '::1'],
};

const serve = async (t: TestContext, overrides: CaptureOverrides = {}) => {
  const tmp = await useTmpRoot(t, 'dc-capture-routes-');
  await tmp.writeDesign('d', { 'design.json': { version: 1, kind: 'canvas', title: 'D', screens: [], viewports: [{ id: 'laptop', label: 'Laptop', width: 1280, height: 800 }] } });
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const lookups: string[] = [];
  ensureCapture(ctx, {
    lookup: async (host) => {
      lookups.push(host);
      const answers = DNS[host];
      if (answers === undefined) throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
      return answers.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
    },
    connect: () => {
      throw new Error('no connection is made in these tests');
    },
    browserPath: () => '/usr/bin/fake-chrome',
    servicePort: () => SERVICE_PORT,
    openBrowser: () => Promise.reject(new Error('no browser starts in these tests')),
    ...overrides,
  });
  const router = createRouter({ token: TOKEN, log: ctx.log });
  registerExportJobRoutes(router, ctx);
  registerCaptureRoutes(router, ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call = async (method: string, url: string, body?: unknown, token: string | null = TOKEN): Promise<{ status: number; json: Record<string, unknown> }> => {
    const answer = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: { ...(token === null ? {} : { authorization: `Bearer ${token}` }), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: answer.status, json: (await answer.json()) as Record<string, unknown> };
  };
  const check = async (url: string): Promise<CaptureCheckResponse> => {
    const answer = await call('POST', '/capture-check', { url });
    assert.equal(answer.status, 200, JSON.stringify(answer.json));
    return answer.json as CaptureCheckResponse;
  };
  return { tmp, ctx, call, check, lookups };
};

const captureBody = (options: Record<string, unknown>, slug = 'd') => ({ kind: 'capture', slug, options: { url: 'https://example.com/', allowLoopback: false, sizes: 'default', ...options } });

describe('POST /capture-check', () => {
  test('no token or a wrong one is 401, and nothing is looked up', async (t) => {
    const { call, lookups } = await serve(t);
    assert.equal((await call('POST', '/capture-check', { url: 'example.com' }, null)).status, 401);
    assert.equal((await call('POST', '/capture-check', { url: 'example.com' }, 'wrong-token-0123456789')).status, 401);
    assert.equal((await call('POST', '/export-jobs', captureBody({}), null)).status, 401);
    assert.equal((await call('POST', '/export-jobs', captureBody({}), 'wrong-token-0123456789')).status, 401);
    assert.deepEqual(lookups, []);
  });

  test('bodies that are not { url } are 400', async (t) => {
    const { call, lookups } = await serve(t);
    for (const body of [null, [], {}, { url: 1 }, { url: 'example.com', extra: true }, { href: 'example.com' }, { url: 'x'.repeat(4001) }]) {
      assert.equal((await call('POST', '/capture-check', body)).status, 400, JSON.stringify(body).slice(0, 60));
    }
    assert.deepEqual(lookups, []);
  });

  test('a public address is ok, https added when the scheme is missing', async (t) => {
    const { check } = await serve(t);
    assert.deepEqual(await check('example.com/pricing#plans'), { verdict: 'ok', url: 'https://example.com/pricing', message: null });
    assert.equal((await check('www.example.com')).verdict, 'ok');
    assert.equal((await check('http://93.184.216.34/')).verdict, 'ok');
  });

  test('private, metadata, mixed and refused schemes are refused with a sentence naming the rule', async (t) => {
    const { check } = await serve(t);
    const refused: [string, RegExp][] = [
      ['http://169.254.169.254/latest/meta-data/', /169\.254\.169\.254 is a private network address \(cloud metadata and link-local\), so it can't be captured\./],
      ['http://2852039166/', /cloud metadata/],
      ['http://0xA9FEA9FE/', /cloud metadata/],
      ['http://[::ffff:169.254.169.254]/', /cloud metadata/],
      ['https://intranet.test/', /intranet\.test is a private network address \(private network\)/],
      ['https://metadata.test/', /cloud metadata/],
      ['https://mixed.test/', /private network/],
      ['http://10.0.0.1/', /private network/],
      ['http://0.0.0.0:3000/', /private network address/],
      ['https://printer.local/', /local network name/],
      ['file:///etc/passwd', /./],
      ['ftp://example.com/', /./],
      ['data:text/html,hi', /./],
      ['https://user:pw@example.com/', /./],
      ['https://example.com:8443/', /./],
      ['https://nowhere.test/', /Couldn't find nowhere\.test\./],
    ];
    for (const [url, message] of refused) {
      const answer = await check(url);
      assert.equal(answer.verdict, 'refused', url);
      assert.match(answer.message ?? '', message, url);
    }
  });

  test('a page on this computer asks first; the service port never', async (t) => {
    const { check } = await serve(t);
    assert.deepEqual(await check('localhost:3000'), { verdict: 'confirm-local', url: 'http://localhost:3000/', message: CONFIRM_SENTENCE });
    assert.equal((await check('http://127.0.0.1:5173/')).verdict, 'confirm-local');
    assert.equal((await check('http://[::1]:8080/')).verdict, 'confirm-local');
    for (const url of [`http://localhost:${SERVICE_PORT}/designs`, `http://127.0.0.1:${SERVICE_PORT}/`]) {
      const answer = await check(url);
      assert.equal(answer.verdict, 'refused', url);
      assert.equal(answer.message, OWN_ADDRESS_SENTENCE);
    }
  });
});

describe('the capture job is refused before it is queued', () => {
  test('bad options are 400, a bad slug 400, a gone design 404', async (t) => {
    const { call, tmp } = await serve(t);
    const bad: unknown[] = [
      { kind: 'capture', slug: 'd' },
      { kind: 'capture', slug: 'd', options: null },
      captureBody({ extra: 1 }),
      captureBody({ url: 5 }),
      captureBody({ allowLoopback: 'yes' }),
      captureBody({ sizes: 'all' }),
      captureBody({}, '../d'),
      captureBody({}, '..\\d'),
    ];
    for (const body of bad) assert.equal((await call('POST', '/export-jobs', body)).status, 400, JSON.stringify(body));
    assert.equal((await call('POST', '/export-jobs', captureBody({}, 'gone'))).status, 404);
    assert.deepEqual((await call('GET', '/export-jobs')).json, { jobs: [] } satisfies ExportJobsResponse);
    assert.deepEqual(await readdir(tmp.root).then((names) => names.filter((name) => name !== 'd')), []);
  });

  test('a private address and an unconfirmed local page are 422 with their sentence', async (t) => {
    const { call } = await serve(t);
    const metadata = await call('POST', '/export-jobs', captureBody({ url: 'http://169.254.169.254/' }));
    assert.equal(metadata.status, 422);
    assert.match(String(metadata.json.message), /cloud metadata/);
    const local = await call('POST', '/export-jobs', captureBody({ url: 'localhost:3000' }));
    assert.equal(local.status, 422);
    assert.equal(local.json.message, NOT_CONFIRMED_SENTENCE);
    // The confirm never opens a private network address or the service itself.
    assert.equal((await call('POST', '/export-jobs', captureBody({ url: 'http://10.0.0.1/', allowLoopback: true }))).status, 422);
    const own = await call('POST', '/export-jobs', captureBody({ url: `http://localhost:${SERVICE_PORT}/`, allowLoopback: true }));
    assert.equal(own.status, 422);
    assert.equal(own.json.message, OWN_ADDRESS_SENTENCE);
    assert.deepEqual((await call('GET', '/export-jobs')).json, { jobs: [] });
  });

  test('no browser is 422 with the plain sentence', async (t) => {
    const { call } = await serve(t, { browserPath: () => null });
    const answer = await call('POST', '/export-jobs', captureBody({}));
    assert.equal(answer.status, 422);
    assert.equal(answer.json.message, NO_BROWSER_SENTENCE);
  });
});
