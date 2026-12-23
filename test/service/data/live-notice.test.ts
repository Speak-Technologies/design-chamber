import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { emptyLive, type LiveRead } from '../../../src/service/data/live.ts';
import { emptyDefinition, pageResponse, type PageFiles } from '../../../src/service/data/page.ts';
import type { DataStore } from '../../../src/service/data/store.ts';

test('a page with a live source says once that its rows are saved in its folder', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dc-notice-'));
  try {
    const definition = { ...emptyDefinition(), datasets: [{ id: 'orders', title: 'Orders', source: { kind: 'web' as const, url: 'https://example.com/a.csv', format: 'csv' as const }, columns: [] }] };
    const page: PageFiles = { slug: 'p', dir, title: 'P', project: null, data: { kind: 'missing' }, sha: '', parsed: { definition, warnings: [], schemaVersion: 1, readOnly: false }, definition };
    const notice = async (noticeShown: boolean, kinds: readonly ('web' | 'agent')[] = ['web']) =>
      (await pageResponse(page, { live: { ...emptyLive(), noticeShown }, state: 'ok', kept: null, approvalsDropped: false } as unknown as LiveRead, {} as DataStore, undefined, { kinds })).notice;
    assert.equal(await notice(false), 'first-live-source');
    assert.equal(await notice(true), null);
    assert.equal(await notice(false, []), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
