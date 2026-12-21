// Show rows behind a number (documentation/specs/phase-4-data-technical.md §4 row 4): `total` is every row behind the
// value, the page of rows holds at most the first `DATA_SHOW_ROWS_MAX`, and an offset past them is refused. The guest
// fake answers exactly as the service (differential). Browser pass of PR 4: a count of 6,000 rows said "500 rows".
//
// Mutation that must turn it red: answer the length of the capped row list as `total` again (engine and fake).

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { DataResultsResponse, DataRowsResponse, PartResult } from '../../../src/shared/api.ts';
import { DATA_SHOW_ROWS_MAX } from '../../../src/shared/limits.ts';
import { createFakeService } from '../../../src/guest/fake-services.ts';
import { fakeDataPage } from '../../../src/guest/fakes/data.ts';
import { createServiceClient, ServiceError } from '../../../src/guest/service-client.ts';
import { definitionWith, serveData, SLUG } from './data-fixtures.ts';

/** 6,000 rows: 857 in EU, the rest in US and APAC; revenue in cents-exact amounts. */
const BIG_CSV = (() => {
  const lines = ['region,month,revenue'];
  for (let i = 0; i < 6_000; i += 1) {
    const region = i < 857 ? 'EU' : i % 2 === 0 ? 'US' : 'APAC';
    lines.push(`${region},2024-${String(1 + (i % 12)).padStart(2, '0')}-01,${(i % 997) + 0.25}`);
  }
  return `${lines.join('\n')}\n`;
})();

type Rows = DataRowsResponse | { refused: string };

/** The same questions to a client: the service through HTTP, or the fake in memory. */
const ask = async (rows: (body: object) => Promise<Rows>, query: () => Promise<DataResultsResponse>) => {
  const results = (await query()).results;
  const bar = results.find((one: PartResult) => one.part === 'by-region')?.data as { series: { name: string }[] } | undefined;
  const series = bar?.series[0]?.name ?? '';
  const number = { part: 'revenue', slot: 'value', key: {} };
  const eu = { part: 'by-region', slot: 'point', key: { series, x: 'EU' } };
  const shape = (answer: Rows) => ('refused' in answer ? answer : { total: answer.total, rows: answer.rows.length, first: answer.rows[0] ?? null });
  return {
    number: shape(await rows({ ref: number, filters: {}, offset: 0, limit: 100 })),
    numberLast: shape(await rows({ ref: number, filters: {}, offset: DATA_SHOW_ROWS_MAX - 100, limit: 100 })),
    numberPast: shape(await rows({ ref: number, filters: {}, offset: DATA_SHOW_ROWS_MAX, limit: 100 })),
    eu: shape(await rows({ ref: eu, filters: {}, offset: 0, limit: 100 })),
    euLast: shape(await rows({ ref: eu, filters: {}, offset: 450, limit: 100 })),
    dataset: shape(await rows({ dataset: 'orders', filters: {}, offset: 5_950, limit: 100 })),
  };
};

const refusal = (error: unknown): { refused: string } => {
  if (error instanceof ServiceError) return { refused: `${error.code}: ${error.message}` };
  throw error;
};

test('rows behind a number: total is every row behind it, the page is the first 500, and the fake agrees', async (t) => {
  const rig = await serveData(t, { files: { 'sources/sales.csv': BIG_CSV } });
  const service = await ask(
    async (body) => {
      const answer = await rig.call('POST', `/data/${SLUG}/rows`, body);
      if (answer.status === 200) return answer.json as DataRowsResponse;
      const json = answer.json as { error: string; message: string };
      return { refused: `${json.error}: ${json.message}` };
    },
    async () => (await rig.call('POST', `/data/${SLUG}/query`, { filters: {}, view: 'dashboard' })).json as DataResultsResponse,
  );

  assert.ok(!('refused' in service.number), JSON.stringify(service.number));
  assert.deepEqual([service.number.total, service.number.rows], [6_000, 100]);
  assert.deepEqual([service.numberLast, service.eu, service.euLast, service.dataset].map((one) => ('refused' in one ? one : [one.total, one.rows])), [
    [6_000, 100],
    [857, 100],
    [857, 50],
    [6_000, 50],
  ]);
  assert.deepEqual(service.numberPast, { refused: `bad-request: A number shows its first ${DATA_SHOW_ROWS_MAX} rows.` });

  const fake = createFakeService();
  fake.data.pages.set(SLUG, fakeDataPage('Sales', JSON.stringify(definitionWith()), { 'sources/sales.csv': BIG_CSV }));
  const client = createServiceClient({ serviceRequest: (request) => fake.handle(request) });
  const inFake = await ask(
    (body) => client.call('POST /data/:slug/rows', { params: { slug: SLUG }, body: body as never }).catch(refusal),
    () => client.call('POST /data/:slug/query', { params: { slug: SLUG }, body: { filters: {}, view: 'dashboard' } }),
  );
  assert.deepEqual(inFake, service);
});
