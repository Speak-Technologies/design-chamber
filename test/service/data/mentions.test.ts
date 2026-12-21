// The `@` menu lists data pages beside designs, only when this build ships the type (documentation/specs/
// phase-4-data-technical.md AD-D20): a row is the page's folder name, title and a one-line subtitle; no rows, no cells,
// no path; a build without the type lists nothing of the sort and never reads the artifact store for it; a slow or
// failing store never costs the designs; the list is read at most once per TTL.
// Mutations that must turn it red: list data pages while the type is off; skip the TTL (read on every keystroke);
// wait on a slow store past the index budget; list an unknown-type folder; put a cell value in the subtitle.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import type { MentionsSearchResponse } from '../../../src/shared/api.ts';
import { dataMentionSubtitle } from '../../../src/shared/agent/mention.ts';
import type { DesignSummary } from '../../../src/shared/types.ts';
import { createArtifactRegistry } from '../../../src/service/artifacts/registry.ts';
import { configureArtifactRegistry, ensureArtifactStore } from '../../../src/service/artifacts/store.ts';
import { createDataAdapter } from '../../../src/service/data/adapter.ts';
import type { DesignIndex } from '../../../src/service/context.ts';
import { MENTION_DATA_LIST_TTL_MS, searchMentions } from '../../../src/service/mentions.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { beforeDataRegistry, fakeAdapter, shippedTypes } from '../artifacts/fake-types.ts';
import { ARTIFACT, definitionWith } from './data-fixtures.ts';

const design = (slug: string, title: string): DesignSummary => ({
  slug,
  kind: 'canvas',
  title,
  created: '2026-11-01T10:00:00.000Z',
  updated: '2026-11-01T10:00:00.000Z',
  pending: false,
  screenCount: 3,
  viewports: [],
  sessionId: null,
  projectDirectory: null,
  openComments: 0,
  thumb: { state: 'unavailable', key: null },
  warnings: [],
});

const indexOf = (designs: readonly DesignSummary[]): DesignIndex => ({
  all: () => designs,
  get: (slug) => designs.find((one) => one.slug === slug) ?? null,
  bySession: () => [],
  ready: async () => true,
  dispose: async () => undefined,
});

const setup = async (t: TestContext, options: { shipped: boolean }) => {
  const tmp = await useTmpRoot(t, 'dc-data-mentions-');
  const ctx = createFakeContext({ root: tmp.root, overrides: { designIndex: indexOf([design('pricing', 'Pricing page')]) } });
  t.after(() => ctx.dispose());
  // This build's types with the real data adapter; `shipped: false` is a build from before data pages shipped.
  if (options.shipped) {
    const types = shippedTypes();
    configureArtifactRegistry(ctx, createArtifactRegistry(types, [createDataAdapter({ types }), fakeAdapter(types, 'whiteboard')]));
  } else configureArtifactRegistry(ctx, beforeDataRegistry());
  await tmp.writeDesign('weekly-sales', { 'artifact.json': { ...ARTIFACT, title: 'Weekly sales' }, 'data.json': definitionWith(), 'sources/sales.csv': 'region,amount\nEU,SECRET-CELL-VALUE\n' });
  await tmp.writeDesign('newer', { 'artifact.json': { schema: 'design-chamber/artifact@1', type: 'hologram', title: 'Weekly from the future' } });
  const search = async (query: string, deps: { now?: () => number } = {}): Promise<MentionsSearchResponse['items']> => (await searchMentions(ctx, { query, directory: null }, deps)).items;
  return { tmp, ctx, search };
};

test('a build that ships data lists its pages beside the designs, as the folder name, the title and a one-line subtitle, and nothing from the rows', async (t) => {
  const { search } = await setup(t, { shipped: true });
  const rows = await search('w');
  const page = rows.find((row) => row.id === 'weekly-sales');
  assert.ok(page !== undefined, JSON.stringify(rows));
  assert.equal(page?.title, 'Weekly sales');
  assert.match(page?.subtitle ?? '', /^Data page · \d+ sources? · \d+ parts?$/);
  assert.equal(page?.url, 'https://design-chamber.invalid/weekly-sales');
  assert.ok(!JSON.stringify(rows).includes('SECRET-CELL-VALUE') && !JSON.stringify(rows).includes('/tmp'), 'no cell and no path');
  // Designs still answer, ranked with the pages by the same rules.
  const both = await search('');
  assert.deepEqual(both.map((row) => row.id).sort(), ['pricing', 'weekly-sales']);
  assert.ok(!both.some((row) => row.id === 'newer'), 'a folder of an item type this build does not know is never listed');
});

test('a build that does not ship data lists designs only, and never reads the artifact store for it', async (t) => {
  const { ctx, search } = await setup(t, { shipped: false });
  let reads = 0;
  const store = ensureArtifactStore(ctx);
  const original = store.list.bind(store);
  store.list = async () => {
    reads += 1;
    return original();
  };
  assert.deepEqual((await search('')).map((row) => row.id), ['pricing']);
  assert.deepEqual((await search('weekly')), []);
  assert.equal(reads, 0, 'the store was not asked');
});

test('the pages are read at most once per TTL, and a page made inside it shows after it', async (t) => {
  const { tmp, ctx, search } = await setup(t, { shipped: true });
  let reads = 0;
  const store = ensureArtifactStore(ctx);
  const original = store.list.bind(store);
  store.list = async () => {
    reads += 1;
    return original();
  };
  let clock = 1_000_000;
  const now = () => clock;
  assert.ok((await search('weekly', { now })).some((row) => row.id === 'weekly-sales'));
  await search('week', { now });
  await search('w', { now });
  assert.equal(reads, 1, 'three keystrokes inside the TTL read once');
  await tmp.writeDesign('monthly', { 'artifact.json': { ...ARTIFACT, title: 'Monthly report' }, 'data.json': definitionWith() });
  assert.ok(!(await search('monthly', { now })).some((row) => row.id === 'monthly'), 'inside the TTL the old list answers');
  clock += MENTION_DATA_LIST_TTL_MS;
  assert.ok((await search('monthly', { now })).some((row) => row.id === 'monthly'), 'after the TTL the new page shows');
  assert.equal(reads, 2);
});

test('a store that fails still answers the designs, and logs one warning without the path', async (t) => {
  const { ctx, search } = await setup(t, { shipped: true });
  const store = ensureArtifactStore(ctx);
  store.list = async () => {
    throw Object.assign(new Error('EACCES: permission denied, scandir /home/someone/Designs'), { code: 'EACCES' });
  };
  assert.deepEqual((await search('')).map((row) => row.id), ['pricing']);
  const warned = ctx.logs.filter((line) => line.event === 'mentions.data-pages-unreadable');
  assert.equal(warned.length, 1);
  assert.ok(!JSON.stringify(warned).includes('/home/someone'), 'only the error code is logged');
});

test('a store slower than the index budget does not hold the designs back', { timeout: 10_000 }, async (t) => {
  const { ctx, search } = await setup(t, { shipped: true });
  const store = ensureArtifactStore(ctx);
  let release: () => void = () => undefined;
  store.list = () =>
    new Promise((resolve) => {
      release = () => resolve([]);
    });
  const started = Date.now();
  assert.deepEqual((await search('')).map((row) => row.id), ['pricing']);
  assert.ok(Date.now() - started < 2_500, `answered in ${Date.now() - started} ms`);
  assert.ok(Date.now() - started >= 400, "it did wait for the list, up to its own short budget");
  release();
});

test('the subtitle is counts and comments only', () => {
  assert.equal(dataMentionSubtitle({ openComments: 0, facts: { pending: true, counts: [] } }), 'Data page · nothing built yet');
  assert.equal(dataMentionSubtitle({ openComments: 2, facts: { pending: false, counts: [{ label: 'source', n: 1 }, { label: 'parts', n: 7 }] } }), 'Data page · 1 source · 7 parts · 2 open comments');
  assert.equal(dataMentionSubtitle({ openComments: 1, facts: { pending: true, counts: [{ label: 'sources', n: 0 }, { label: 'parts', n: 0 }] } }), 'Data page · nothing built yet · 1 open comment');
});
