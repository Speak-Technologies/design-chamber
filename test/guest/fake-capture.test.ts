// The visual harness's fake service answers URL capture as the service does (phase-3-technical.md
// AD-17): the address verdicts and their sentences, the job refused before it is queued, and a done
// job adding PNG references with their source. Nothing is fetched.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createFakeService } from '../../src/guest/fake-services.ts';
import { createServiceClient, ServiceError } from '../../src/guest/service-client.ts';

const COFFEE = 'coffee-subscription';

const rig = () => {
  const service = createFakeService();
  const client = createServiceClient({ serviceRequest: (request) => service.handle(request) });
  return { service, client };
};

test('capture-check: ok, confirm-local and refused, with the service sentences', async () => {
  const { client } = rig();
  const check = (url: string) => client.call('POST /capture-check', { body: { url } });
  assert.deepEqual(await check('example.com/pricing#plans'), { verdict: 'ok', url: 'https://example.com/pricing', message: null });
  assert.deepEqual(await check('localhost:3000'), { verdict: 'confirm-local', url: 'http://localhost:3000/', message: 'This is a page on this computer, like your running app. Capture it?' });
  const refused: [string, string][] = [
    ['http://169.254.169.254/latest/', "169.254.169.254 is a private network address (cloud metadata and link-local), so it can't be captured."],
    ['http://2852039166/', "169.254.169.254 is a private network address (cloud metadata and link-local), so it can't be captured."],
    ['http://10.0.0.1/', "10.0.0.1 is a private network address (private network), so it can't be captured."],
    ['https://printer.local/', "printer.local is a private network address (local network name), so it can't be captured."],
    ['file:///etc/passwd', 'Only web addresses (http or https) can be captured.'],
    ['https://user:pw@example.com/', "Addresses with a user name or password can't be captured."],
    ['https://example.com:8443/', 'Only the usual web ports can be captured, unless the page is on this computer.'],
    ['https://nowhere.invalid/', "Couldn't find nowhere.invalid."],
    ['', 'Type the address of the page to capture.'],
  ];
  for (const [url, message] of refused) {
    const answer = await check(url);
    assert.equal(answer.verdict, 'refused', url);
    assert.equal(answer.message, message, url);
  }
});

test('a capture job is refused before it is queued, then adds references with their source', async () => {
  const { client } = rig();
  const start = (options: { url: string; allowLoopback: boolean; sizes: 'default' | 'design' }) => client.call('POST /export-jobs', { body: { kind: 'capture', slug: COFFEE, options } });
  await assert.rejects(start({ url: 'localhost:3000', allowLoopback: false, sizes: 'default' }), (error) => error instanceof ServiceError && error.message === 'This page is on this computer. Confirm it before capturing.');
  await assert.rejects(start({ url: 'http://10.0.0.1/', allowLoopback: true, sizes: 'default' }), (error) => error instanceof ServiceError && /private network/.test(error.message));

  const { job } = await start({ url: 'https://example.com/', allowLoopback: false, sizes: 'design' });
  assert.equal(job.kind, 'capture');
  let view = job;
  for (let i = 0; i < 10 && view.state === 'running'; i += 1) view = (await client.call('GET /export-jobs/:jobId', { params: { jobId: job.id } })).job;
  assert.equal(view.state, 'done');
  const list = await client.call('GET /designs/:slug/references', { params: { slug: COFFEE } });
  const captured = list.references.filter((one) => one.source !== null);
  assert.deepEqual(captured.map((one) => [one.name, one.source?.width]), [['example.com-laptop.png', 1280], ['example.com-phone.png', 390]]);
  assert.equal(captured[0]?.source?.url, 'https://example.com/');
  assert.equal(view.result?.path, 'example.com-laptop.png');

  const failed = await start({ url: 'https://timeout.example.com/', allowLoopback: false, sizes: 'default' });
  const ended = (await client.call('GET /export-jobs/:jobId', { params: { jobId: failed.job.id } })).job;
  assert.equal(ended.state, 'failed');
  assert.equal(ended.error, "Couldn't capture timeout.example.com: it took too long.");
});
