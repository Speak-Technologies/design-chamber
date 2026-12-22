// URL capture with a real browser (documentation/specs/phase-3-technical.md AD-17, §17 rows
// "capture-e2e"): a page captured into references, a subresource on a private address never
// fetched, a redirect to the metadata address refused, six redirects stopped, a hanging server timed
// out, a local page only under the confirm, cancel. Chrome or skip.
//
// Nothing leaves the machine. The fake lookup answers a public address for every `*.test` site
// name; the proxy judges that address as public, and the `connect` seam then maps it to a local
// test server. Private and metadata answers are never mapped: a connection to one fails the test.

import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { connect as netConnect, createServer as createTcpServer, type AddressInfo, type Socket } from 'node:net';
import path from 'node:path';
import { describe, test, type TestContext } from 'node:test';

import type { ExportJobResponse, ExportJobView, ReferencesResponse } from '../../../src/shared/api.ts';
import { REDIRECTS_SENTENCE } from '../../../src/service/capture/run.ts';
import { decodePng } from '../../../src/service/check/png-stitch.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { ensureReferences } from '../../../src/service/references/store.ts';
import { ensureCapture } from '../../../src/service/routes/capture.ts';
import { registerCaptureRoutes } from '../../../src/service/routes/capture.ts';
import { registerExportJobRoutes } from '../../../src/service/routes/export-jobs.ts';
import { chromeOrSkip } from '../../helpers/chrome-or-skip.ts';
import { createFakeContext, type FakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';

const TOKEN = 'capture-e2e-token-0123456789';
const PUBLIC = '93.184.216.34';

const page = (body: string): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Site</title><style>html,body{margin:0;background:#fff;font:16px sans-serif}</style></head><body>${body}</body></html>`;

/** Pages with nothing to show that send the visitor on as they load; each ends on a green page 900 tall. */
const SENT_ON: Record<string, string> = {
  '/sent/meta': page('<meta http-equiv="refresh" content="0;url=/landed">'),
  '/sent/onload': page('<script>onload = () => location.replace("/landed");</script>'),
  '/sent/other-site': page('<script>onload = () => location.replace("http://other.test/landed");</script>'),
  '/sent/form': page('<form method="post" action="/landed"></form><script>onload = () => document.forms[0].submit();</script>'),
  '/sent/cookie': page('<script>if (document.cookie.includes("seen=1")) document.write(\'<div style="height:900px;background:#0a0"></div>\'); else { document.cookie = "seen=1"; onload = () => location.reload(); }</script>'),
  '/sent/private': page('<p>Moving</p><script>onload = () => location.replace("http://10.0.0.1/");</script>'),
  '/sent/frame': page('<iframe style="border:0;display:block;width:1280px;height:900px" src="/sent/inner"></iframe>'),
  '/sent/inner': page('<script>setTimeout(() => { location.href = "/landed"; }, 500);</script>'),
};

/** The test site: every path a scenario needs. `hits` counts requests by path. */
const startSite = async (t: TestContext) => {
  const hits = new Map<string, number>();
  const hanging = new Set<ServerResponse>();
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? '/', 'http://site.test');
    hits.set(url.pathname, (hits.get(url.pathname) ?? 0) + 1);
    const chain = /^\/chain\/([0-9]+)$/.exec(url.pathname);
    if (chain !== null) {
      const left = Number(chain[1]);
      if (left > 0) {
        response.writeHead(302, { location: `/chain/${left - 1}` }).end();
        return;
      }
    }
    if (url.pathname === '/to-metadata') {
      response.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' }).end();
      return;
    }
    if (url.pathname === '/hang') {
      hanging.add(response);
      return;
    }
    if (url.pathname === '/slow-image') {
      response.writeHead(200, { 'content-type': 'text/html' }).end(page('<h1>Slow</h1><img src="/hang" width="10" height="10">'));
      return;
    }
    if (url.pathname === '/landed') {
      response.writeHead(200, { 'content-type': 'text/html' }).end(page('<div style="height:900px;background:#0a0"></div>'));
      return;
    }
    const sent = SENT_ON[url.pathname];
    if (sent !== undefined) {
      response.writeHead(200, { 'content-type': 'text/html' }).end(sent);
      return;
    }
    if (url.pathname === '/empty') {
      response.writeHead(200, { 'content-type': 'text/html' }).end('');
      return;
    }
    if (url.pathname === '/with-private') {
      response
        .writeHead(200, { 'content-type': 'text/html' })
        .end(page('<h1>Shop</h1><img src="http://10.0.0.1/a.png" width="10" height="10"><img src="http://intranet.test/b.png" width="10" height="10"><img src="http://site.test/to-metadata-img" width="10" height="10"><div style="height:1500px;background:#0050ff"></div>'));
      return;
    }
    if (url.pathname === '/form') {
      // A form is what made Chrome call its autofill server (KI-47).
      response.writeHead(200, { 'content-type': 'text/html' }).end(page('<h1>Sign up</h1><form><input name="email" type="email" autocomplete="email"><input name="pw" type="password"><input name="street" autocomplete="street-address"><button>Go</button></form>'));
      return;
    }
    if (url.pathname === '/many-hosts') {
      // Files from other public hosts: an image, a stylesheet, a cross-site frame (its own renderer),
      // a worker's fetch and a fetch that needs a CORS preflight. Each must still arrive.
      const worker = "new Worker(URL.createObjectURL(new Blob(['fetch(\\'http://api.test/from-worker\\')'], { type: 'text/javascript' })));";
      const preflight = "fetch('http://api.test/preflight', { headers: { 'x-probe': '1' } }).then(() => { document.body.dataset.api = 'ok'; });";
      response
        .writeHead(200, { 'content-type': 'text/html' })
        .end(page(`<link rel="stylesheet" href="http://css.test/style.css"><h1>Hosts</h1><img src="http://cdn.test/pic.png" width="10" height="10"><iframe src="http://frame.test/frame" width="100" height="50"></iframe><script>${worker}${preflight}</script><div style="height:900px"></div>`));
      return;
    }
    if (request.method === 'OPTIONS') {
      response.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'x-probe' }).end();
      return;
    }
    if (url.pathname === '/from-worker' || url.pathname === '/preflight') {
      response.writeHead(200, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' }).end('ok');
      return;
    }
    if (url.pathname === '/style.css') {
      response.writeHead(200, { 'content-type': 'text/css' }).end('h1 { color: #0a0; }');
      return;
    }
    if (url.pathname === '/to-metadata-img') {
      response.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/x.png' }).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html' }).end(page('<h1>Hello</h1><div style="height:1200px;background:#c00"></div>'));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    for (const response of hanging) response.destroy();
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return { port: (server.address() as AddressInfo).port, hits };
};

/** A port nothing listens on: the public https port maps here, so Chrome's HTTPS upgrade falls back to http. */
const deadPort = async (): Promise<number> => {
  const probe = createTcpServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
};

type Harness = {
  ctx: FakeContext;
  tmp: TmpRoot;
  site: Awaited<ReturnType<typeof startSite>>;
  connects: { address: string; port: number }[];
  /** Every name the proxy looked up, in order (also the typed address's own check). */
  lookups: string[];
  start(options: Record<string, unknown>): Promise<{ status: number; job: ExportJobView | null; message: string | null }>;
  waitFor(id: string): Promise<ExportJobView>;
  cancel(id: string): Promise<void>;
};

const harness = async (t: TestContext, browser: string, timeoutMs = 15_000): Promise<Harness> => {
  const tmp = await useTmpRoot(t, 'dc-capture-e2e-');
  await tmp.writeDesign('d', {
    'design.json': {
      version: 1,
      kind: 'canvas',
      title: 'D',
      screens: [],
      viewports: [
        { id: 'laptop', label: 'Laptop', width: 900, height: 600 },
        { id: 'phone', label: 'Phone', width: 390, height: 700 },
      ],
    },
  });
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const site = await startSite(t);
  const https = await deadPort();
  const connects: { address: string; port: number }[] = [];
  const lookups: string[] = [];
  ensureCapture(ctx, {
    browserPath: () => browser,
    servicePort: () => null,
    timeoutMs,
    lookup: async (host) => {
      lookups.push(host);
      if (host === 'localhost') return [{ address: '127.0.0.1', family: 4 }];
      if (host === 'intranet.test') return [{ address: '192.168.1.20', family: 4 }];
      if (host.endsWith('.test')) return [{ address: PUBLIC, family: 4 }];
      throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
    },
    connect: (address, port): Socket => {
      connects.push({ address, port });
      if (address === PUBLIC) return netConnect({ host: '127.0.0.1', port: port === 80 ? site.port : https });
      if (address === '127.0.0.1') return netConnect({ host: '127.0.0.1', port });
      throw new Error(`the capture tried to reach ${address}:${port}`);
    },
  });
  const router = createRouter({ token: TOKEN, log: ctx.log });
  registerExportJobRoutes(router, ctx);
  registerCaptureRoutes(router, ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call = async (method: string, url: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> => {
    const answer = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: { authorization: `Bearer ${TOKEN}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: answer.status, json: (await answer.json()) as Record<string, unknown> };
  };
  return {
    ctx,
    tmp,
    site,
    connects,
    lookups,
    start: async (options) => {
      const answer = await call('POST', '/export-jobs', { kind: 'capture', slug: 'd', options: { allowLoopback: false, sizes: 'default', ...options } });
      const job = (answer.json as Partial<ExportJobResponse>).job ?? null;
      return { status: answer.status, job, message: typeof answer.json.message === 'string' ? answer.json.message : null };
    },
    waitFor: async (id) => {
      for (let i = 0; i < 600; i += 1) {
        const { job } = (await call('GET', `/export-jobs/${id}`)).json as ExportJobResponse;
        if (job.state !== 'queued' && job.state !== 'running') return job;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error('The capture did not finish in time.');
    },
    cancel: async (id) => {
      assert.equal((await call('DELETE', `/export-jobs/${id}`)).status, 200);
    },
  };
};

const started = async (h: Harness, options: Record<string, unknown>): Promise<ExportJobView> => {
  const answer = await h.start(options);
  assert.equal(answer.status, 200, answer.message ?? '');
  assert.ok(answer.job !== null);
  return h.waitFor(answer.job.id);
};

const references = (h: Harness): Promise<ReferencesResponse> => ensureReferences(h.ctx).list('d');

/** Nothing of a run is left in `.chamber/` (profile on Linux, staging everywhere). */
const leftovers = async (h: Harness): Promise<string[]> => {
  const names = await readdir(path.join(h.tmp.root, 'd', '.chamber')).catch(() => []);
  return names.filter((name) => name.startsWith('capture-') || name.startsWith('dc-capture-'));
};

const privateConnects = (h: Harness): { address: string; port: number }[] => h.connects.filter((one) => one.address !== PUBLIC && one.address !== '127.0.0.1');

describe('URL capture with a browser', () => {
  test('a public page is captured full length into references with its source; private subresources are never fetched', async (t) => {
    const browser = chromeOrSkip(t);
    if (browser === null) return;
    const h = await harness(t, browser);
    const job = await started(h, { url: 'http://site.test/with-private' });
    assert.equal(job.state, 'done', job.error ?? '');
    assert.equal(job.result?.path, 'site.test.png');
    const notes = job.result?.notes.join(' ') ?? '';
    assert.match(notes, /Left out 3 files the page asked for from private network addresses\./);
    // Never a socket to 10.0.0.1, 192.168.1.20 or 169.254.169.254.
    assert.deepEqual(privateConnects(h), []);
    assert.equal(h.site.hits.get('/to-metadata-img'), 1, 'the redirecting image was asked for, its target refused');

    const { references: views } = await references(h);
    assert.equal(views.length, 1);
    const view = views[0];
    assert.ok(view !== undefined);
    assert.equal(view.name, 'site.test.png');
    assert.equal(view.source?.url, 'http://site.test/with-private');
    assert.equal(view.source?.width, 1280);
    const png = decodePng(await readFile(path.join(h.tmp.root, 'd', 'references', 'site.test.png')));
    assert.equal(png.width, 1280);
    assert.ok(png.height >= 1500, `full length, got ${png.height}`);
    assert.deepEqual(await leftovers(h), []);
  });

  test('a redirect to the metadata address is refused and the run says so', async (t) => {
    const browser = chromeOrSkip(t);
    if (browser === null) return;
    const h = await harness(t, browser);
    const job = await started(h, { url: 'http://site.test/to-metadata' });
    assert.equal(job.state, 'failed');
    assert.equal(job.error, "169.254.169.254 is a private network address (cloud metadata and link-local), so it can't be captured.");
    assert.deepEqual(privateConnects(h), []);
    assert.equal((await references(h)).references.length, 0);
    assert.deepEqual(await leftovers(h), []);
  });

  test('five redirects are followed; the sixth stops the capture', async (t) => {
    const browser = chromeOrSkip(t);
    if (browser === null) return;
    const h = await harness(t, browser);
    const five = await started(h, { url: 'http://site.test/chain/5' });
    assert.equal(five.state, 'done', five.error ?? '');
    const six = await started(h, { url: 'http://site.test/chain/6' });
    assert.equal(six.state, 'failed');
    assert.equal(six.error, REDIRECTS_SENTENCE);
    assert.equal(h.site.hits.get('/chain/0'), 1, 'the end of the six-redirect chain was never asked for');
    assert.equal((await references(h)).references.length, 1);
  });

  test('a server that never answers times out', async (t) => {
    const browser = chromeOrSkip(t);
    if (browser === null) return;
    const h = await harness(t, browser, 3_000);
    const began = Date.now();
    const job = await started(h, { url: 'http://site.test/hang' });
    assert.equal(job.state, 'failed');
    assert.equal(job.error, "Couldn't capture site.test: it took too long.");
    assert.ok(Date.now() - began < 15_000, 'stopped by the budget, not the job timeout');
    assert.deepEqual(await leftovers(h), []);
  });

  test('a page whose image never arrives is pictured as it was, with a note', async (t) => {
    const browser = chromeOrSkip(t);
    if (browser === null) return;
    const h = await harness(t, browser, 5_000);
    const job = await started(h, { url: 'http://site.test/slow-image' });
    assert.equal(job.state, 'done', job.error ?? '');
    assert.ok(job.result?.notes.includes('site.test was still loading, so the picture shows the page as it was then.'), JSON.stringify(job.result?.notes));
    assert.equal((await references(h)).references.length, 1);
  });

  // The page is never made to stay where it is: a blank picture would be kept as done.
  for (const how of ['meta', 'onload', 'other-site', 'form', 'cookie']) {
    test(`a page that sends the visitor on as it finishes loading is followed, not kept blank (${how})`, async (t) => {
      const browser = chromeOrSkip(t);
      if (browser === null) return;
      const h = await harness(t, browser);
      const job = await started(h, { url: `http://site.test/sent/${how}` });
      assert.equal(job.state, 'done', job.error ?? '');
      const png = decodePng(await readFile(path.join(h.tmp.root, 'd', 'references', 'site.test.png')));
      assert.deepEqual([...(png.rows[5] ?? Buffer.alloc(0)).subarray(0, 3)], [0, 170, 0]);
      assert.deepEqual(privateConnects(h), []);
    });
  }

  test('sent to a private address as it loads: never connected to; a frame may still move on', async (t) => {
    const browser = chromeOrSkip(t);
    if (browser === null) return;
    const h = await harness(t, browser);
    await started(h, { url: 'http://site.test/sent/private' });
    assert.deepEqual(privateConnects(h), []);
    assert.equal((await started(h, { url: 'http://site.test/sent/frame' })).state, 'done');
    assert.equal(h.site.hits.get('/landed'), 1, 'the frame moved on');
    assert.deepEqual(privateConnects(h), []);
  });

  test('an empty page keeps nothing', async (t) => {
    const browser = chromeOrSkip(t);
    if (browser === null) return;
    const h = await harness(t, browser);
    const job = await started(h, { url: 'http://site.test/empty' });
    assert.equal(job.state, 'failed');
    assert.equal(job.error, 'The page was empty, so nothing was captured.');
    assert.equal((await references(h)).references.length, 0);
  });

  test('a local page only under the confirm, one picture per design width', async (t) => {
    const browser = chromeOrSkip(t);
    if (browser === null) return;
    const h = await harness(t, browser);
    const url = `http://localhost:${h.site.port}/`;
    const refused = await h.start({ url });
    assert.equal(refused.status, 422);
    const job = await started(h, { url, allowLoopback: true, sizes: 'design' });
    assert.equal(job.state, 'done', job.error ?? '');
    const names = (await references(h)).references.map((one) => one.name).sort();
    assert.deepEqual(names, ['localhost-laptop.png', 'localhost-phone.png']);
    const phone = decodePng(await readFile(path.join(h.tmp.root, 'd', 'references', 'localhost-phone.png')));
    assert.equal(phone.width, 390);
    assert.deepEqual(privateConnects(h), []);
    // The browser reached its own computer through the proxy too (`<-loopback>`), never around it.
    assert.ok(h.connects.some((one) => one.address === '127.0.0.1' && one.port === h.site.port), JSON.stringify(h.connects));
  });

  test('a local page: the browser asks for nothing but the page, even with a form (KI-47)', async (t) => {
    const browser = chromeOrSkip(t);
    if (browser === null) return;
    const h = await harness(t, browser);
    const job = await started(h, { url: `http://localhost:${h.site.port}/form`, allowLoopback: true, sizes: 'design' });
    assert.equal(job.state, 'done', job.error ?? '');
    // Chrome's own calls (time, sign-in, search, Safe Browsing, autofill) are refused before any lookup.
    assert.deepEqual([...new Set(h.lookups)], ['localhost']);
    assert.ok(h.connects.every((one) => one.address === '127.0.0.1' && one.port === h.site.port), JSON.stringify(h.connects));
  });

  test('files from other public hosts still arrive: image, stylesheet, cross-site frame, worker, CORS preflight', async (t) => {
    const browser = chromeOrSkip(t);
    if (browser === null) return;
    const h = await harness(t, browser);
    const job = await started(h, { url: 'http://site.test/many-hosts' });
    assert.equal(job.state, 'done', job.error ?? '');
    for (const file of ['/pic.png', '/style.css', '/frame', '/from-worker', '/preflight']) assert.ok((h.site.hits.get(file) ?? 0) >= 1, `${file} was never asked for: ${JSON.stringify([...h.site.hits])}`);
    assert.deepEqual([...new Set(h.lookups)].sort(), ['api.test', 'cdn.test', 'css.test', 'frame.test', 'site.test']);
    assert.equal(job.result?.notes.some((note) => note.startsWith('Left out')), false, JSON.stringify(job.result?.notes));
  });

  test('cancel stops the run and keeps nothing', async (t) => {
    const browser = chromeOrSkip(t);
    if (browser === null) return;
    const h = await harness(t, browser, 15_000);
    const answer = await h.start({ url: 'http://site.test/hang' });
    assert.ok(answer.job !== null);
    for (let i = 0; i < 100 && (h.site.hits.get('/hang') ?? 0) === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 100));
    await h.cancel(answer.job.id);
    const job = await h.waitFor(answer.job.id);
    assert.equal(job.state, 'cancelled');
    assert.equal((await references(h)).references.length, 0);
    // The cleanup runs as the job unwinds; give it a moment, then nothing is left.
    for (let i = 0; i < 50 && (await leftovers(h)).length > 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(await leftovers(h), []);
    await stat(path.join(h.tmp.root, 'd', 'design.json'));
  });
});
