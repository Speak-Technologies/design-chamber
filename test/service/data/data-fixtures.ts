// A scratch data page for the service tests: a tmp designs root, a fake context with the REAL change hub, a registry
// that ships `data` with its real adapter (as its release will), the data and upload routes on a loopback server, and
// a key file in a scratch settings folder (never the user's).

import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';

import type { SourceKind } from '../../../src/shared/data/types.ts';
import type { ChangeEvent } from '../../../src/shared/types.ts';
import type { FetchSourceDeps } from '../../../src/service/data/fetch-source.ts';
import { createArtifactRegistry } from '../../../src/service/artifacts/registry.ts';
import { configureArtifactRegistry } from '../../../src/service/artifacts/store.ts';
import type { HostCalls } from '../../../src/service/context.ts';
import type { TurnEvents } from '../../../src/service/turn-events.ts';
import { createChangeHub } from '../../../src/service/changes.ts';
import { createDataAdapter } from '../../../src/service/data/adapter.ts';
import { createRouter, createServiceServer, listenLoopback, type Router } from '../../../src/service/http.ts';
import { registerDataRoutes } from '../../../src/service/routes/data.ts';
import { registerUploadsRoutes } from '../../../src/service/routes/uploads.ts';
import { createFakeContext, type FakeContext } from '../../helpers/fake-context.ts';
import { linkTo, useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { beforeDataRegistry, fakeAdapter, shippedTypes } from '../artifacts/fake-types.ts';

export const TOKEN = 'data-routes-token-0123456789abcdef';
export const SLUG = 'sales';
export const ARTIFACT = { schema: 'design-chamber/artifact@1', type: 'data', title: 'Sales' };
export const SALES_CSV = 'region,month,revenue\nEU,2024-01-01,100\nEU,2024-02-01,150\nUS,2024-01-01,200\nUS,2024-02-01,250\n';

export const sha256 = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** A page with one file dataset and a number, a bar chart and a table over it. */
export const definitionWith = (path_ = 'sources/sales.csv') => ({
  schema: 'design-chamber/data@1',
  datasets: [
    {
      id: 'orders',
      title: 'Orders',
      columns: [
        { name: 'region', type: 'text' },
        { name: 'month', type: 'date' },
        { name: 'revenue', type: 'number' },
      ],
      source: { kind: 'file', path: path_ },
    },
  ],
  formulas: [{ id: 'total', label: 'Total revenue', explain: 'All revenue added up', expr: 'sum(orders.revenue)' }],
  parts: [
    { id: 'revenue', kind: 'number', title: 'Revenue', value: { formula: 'total' } },
    { id: 'by-region', kind: 'bar', title: 'By region', dataset: 'orders', x: { column: 'region' }, y: [{ measure: { expr: 'sum(revenue)' } }], summary: 'Revenue by region' },
    { id: 'rows', kind: 'table', title: 'Rows', dataset: 'orders', columns: [{ column: 'region' }, { column: 'revenue' }] },
  ],
});

export type Call = (method: string, url: string, body?: unknown, token?: string | null) => Promise<{ status: number; json: unknown; text: string }>;

export type DataRig = {
  tmp: TmpRoot;
  ctx: FakeContext;
  events: ChangeEvent[];
  dir: string;
  keyFile: string;
  call: Call;
  /** Uploads `bytes` as a staged data file; answers the upload id. */
  upload(bytes: Uint8Array): Promise<string>;
};

export const serveData = async (t: TestContext, options: { linked?: boolean; shipped?: boolean; definition?: unknown; files?: Record<string, string | Uint8Array>; now?: () => number; kinds?: readonly SourceKind[]; net?: Partial<FetchSourceDeps>; hostCalls?: HostCalls; turns?: Pick<TurnEvents, 'onSession'>; ingestNow?: (slug: string) => Promise<void>; drops?: Parameters<typeof registerDataRoutes>[2]['drops']; more?: (router: Router, ctx: FakeContext, root: string) => void } = {}): Promise<DataRig> => {
  const tmp = await useTmpRoot(t, 'dc-data-');
  const settingsDir = await mkdtemp(path.join(os.tmpdir(), 'dc-data-settings-'));
  t.after(() => rm(settingsDir, { recursive: true, force: true }));
  // `linked`: the user's designs and settings folders are both reached through a link.
  const [root, dataDir] = options.linked === true ? [await linkTo(t, tmp.root), await linkTo(t, settingsDir)] : [tmp.root, settingsDir];
  const keyFile = path.join(dataDir, 'data-key');
  const hub = createChangeHub('data-test-epoch');
  const events: ChangeEvent[] = [];
  hub.subscribe((event) => events.push(event));
  const ctx = createFakeContext({ root, overrides: { hub, ...(options.hostCalls === undefined ? {} : { hostCalls: options.hostCalls }) } });
  t.after(() => ctx.dispose());
  // This build's types with the real data adapter; `shipped: false` is a build from before data pages shipped.
  if (options.shipped !== false) {
    const types = shippedTypes();
    // The check reads approvals with the same key as the routes, as in the service; no saved themes to read.
    configureArtifactRegistry(ctx, createArtifactRegistry(types, [createDataAdapter({ types, check: { keyFile, viewFile: null } }), fakeAdapter(types, 'whiteboard')]));
  } else configureArtifactRegistry(ctx, beforeDataRegistry());
  const dir = await tmp.writeDesign(SLUG, { 'artifact.json': ARTIFACT });
  if (options.definition !== null) await tmp.write(`${SLUG}/data.json`, options.definition ?? definitionWith());
  for (const [rel, content] of Object.entries(options.files ?? { 'sources/sales.csv': SALES_CSV })) await tmp.write(`${SLUG}/${rel}`, content);
  // An unexpected failure (a 500) prints its stack, so a failing test says why.
  const router = createRouter({ token: TOKEN, log: { info: () => undefined, warn: () => undefined, error: (event, data) => console.error(event, data) } });
  registerUploadsRoutes(router, ctx);
  registerDataRoutes(router, ctx, { keyFile, ...(options.now === undefined ? {} : { now: options.now }), ...(options.kinds === undefined ? {} : { kinds: options.kinds }), ...(options.net === undefined ? {} : { net: options.net }), ...(options.turns === undefined ? {} : { turns: options.turns }), ...(options.ingestNow === undefined ? {} : { ingestNow: options.ingestNow }), ...(options.drops === undefined ? {} : { drops: options.drops }) });
  options.more?.(router, ctx, tmp.root);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call: Call = async (method, url, body, token = TOKEN) => {
    const answer = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: token === null ? {} : { authorization: `Bearer ${token}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await answer.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text) as unknown;
    } catch {
      json = null;
    }
    return { status: answer.status, json, text };
  };
  const upload = async (bytes: Uint8Array): Promise<string> => {
    const base64 = Buffer.from(bytes).toString('base64');
    const created = await call('POST', '/uploads', { total: base64.length, encoding: 'base64', purpose: 'data-file' });
    if (created.status !== 200) throw new Error(`upload refused: ${created.text}`);
    const id = (created.json as { uploadId: string }).uploadId;
    // Chunks of a multiple of 4 characters, as the guest sends them.
    const step = 40_000;
    for (let at = 0, index = 0; at < base64.length || index === 0; at += step, index += 1) {
      const put = await call('PUT', `/uploads/${id}/${index}`, { data: base64.slice(at, at + step) });
      if (put.status !== 200) throw new Error(`chunk refused: ${put.text}`);
      if (at + step >= base64.length) break;
    }
    return id;
  };
  return { tmp, ctx, events, dir, keyFile, call, upload };
};

/** Every file under `dir` with its bytes (base64), sorted: proof that nothing was written. */
export const snapshot = async (dir: string): Promise<string[]> => {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    const full = path.join(entry.parentPath, entry.name);
    out.push(entry.isFile() ? `${full}:${(await readFile(full)).toString('base64')}` : `${full}/`);
  }
  return out.sort();
};
