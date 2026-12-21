// The store forgets one page's tables when its files change (documentation/specs/phase-4-data-technical.md §7):
// keys start with `pageKeyPrefix(slug)`, and `drop` matches the whole source key. Fable QA round 1 of WP-D1d,
// finding 2: `drop` compared only the slug part, so a page's tables were never forgotten.
//
// Mutation that must turn these red: compare `drop`'s prefix with the key's slug part again.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { open, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { ensureDataService } from '../../../src/service/data/service.ts';
import { pageKeyPrefix } from '../../../src/service/data/page.ts';
import { createDataStore, type DatasetSource } from '../../../src/service/data/store.ts';
import type { Dataset } from '../../../src/shared/data/types.ts';
import { SALES_CSV, serveData, SLUG } from './data-fixtures.ts';

const dataset = { id: 'a', title: 'A', source: { kind: 'file', path: 'sources/a.csv' }, columns: [{ name: 'n', type: 'number' }] } as unknown as Dataset;
const sourceOn = (slug: string): DatasetSource => ({
  kind: 'file',
  key: `${pageKeyPrefix(slug)}/designs/${slug}/sources/a.csv\u00001\u00002\u00003`,
  dataset,
  name: 'a.csv',
  size: 0,
  open: () => ({
    async *[Symbol.asyncIterator]() {
      yield new TextEncoder().encode('n\n1\n2\n');
    },
  }),
});

test('store drop: a page prefix forgets that page and keeps another', async () => {
  const store = createDataStore();
  assert.ok((await store.load(sourceOn('one'))).ok);
  assert.ok((await store.load(sourceOn('two'))).ok);
  assert.equal(store.stats().entries, 2);
  store.drop(pageKeyPrefix('one'));
  assert.equal(store.stats().entries, 1);
  store.drop(pageKeyPrefix('two'));
  assert.equal(store.stats().entries, 0);
});

const revenue = async (rig: Awaited<ReturnType<typeof serveData>>): Promise<unknown> => {
  const answer = await rig.call('POST', `/data/${SLUG}/trace`, { ref: { part: 'revenue', slot: 'value', key: {} }, filters: {} });
  assert.equal(answer.status, 200, answer.text);
  return (answer.json as { raw: unknown }).raw;
};

test('store drop: a files event forgets the page tables', async (t) => {
  const rig = await serveData(t);
  const data = ensureDataService(rig.ctx, { keyFile: rig.keyFile });
  await revenue(rig);
  assert.ok(data.engine.store.stats().entries > 0);
  rig.ctx.hub.emit({ slug: SLUG, kind: 'files', files: ['sources/sales.csv'] });
  assert.equal(data.engine.store.stats().entries, 0);
});

test('store drop: a source overwritten in place with the same size and time reads anew after a files event', async (t) => {
  const rig = await serveData(t);
  ensureDataService(rig.ctx, { keyFile: rig.keyFile });
  assert.equal(await revenue(rig), 700);
  const file = path.join(rig.dir, 'sources', 'sales.csv');
  const ref = path.join(rig.tmp.root, 'ref');
  await writeFile(ref, '');
  execFileSync('touch', ['-r', file, ref]);
  const handle = await open(file, 'r+');
  await handle.write(Buffer.from(SALES_CSV.replace('100', '999')));
  await handle.close();
  execFileSync('touch', ['-r', ref, file]);
  rig.ctx.hub.emit({ slug: SLUG, kind: 'files', files: ['sources/sales.csv'] });
  assert.equal(await revenue(rig), 1599);
});

test('store drop: a source overwritten in place with the same size and time reads anew even before any event (its ctime moved)', async (t) => {
  const rig = await serveData(t);
  ensureDataService(rig.ctx, { keyFile: rig.keyFile });
  assert.equal(await revenue(rig), 700);
  const file = path.join(rig.dir, 'sources', 'sales.csv');
  const ref = path.join(rig.tmp.root, 'ref');
  await writeFile(ref, '');
  execFileSync('touch', ['-r', file, ref]);
  const handle = await open(file, 'r+');
  await handle.write(Buffer.from(SALES_CSV.replace('100', '999')));
  await handle.close();
  execFileSync('touch', ['-r', ref, file]);
  assert.equal(await revenue(rig), 1599);
});
