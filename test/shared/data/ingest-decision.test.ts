// phase-5-data-plan.md T3 and phase-4-data-technical.md AD-D10 step 4: which rows count.
// Mutations that must turn it red: accept on a hash mismatch; keep the hash the agent wrote on a hold; ignore the
// page's own query; read an approval through `in`; accept parameters that differ.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { canonicalSource } from '../../../src/shared/data/approval.ts';
import { decideIngest, type OpenRun } from '../../../src/shared/data/ingest-decision.ts';
import type { ParsedRowsEnvelope } from '../../../src/shared/data/rows.ts';
import type { DataLive, Dataset, LiveSource, Param } from '../../../src/shared/data/types.ts';

type Agent = Extract<LiveSource, { kind: 'agent' }>;
type Approvals = Pick<DataLive, 'approvals'>;
const RUN = 'r_ABCDEFGHijklmnop';
const SINCE: Param = { name: 'since', type: 'date', default: '2026-10-01' };
const GOOD: Agent = { kind: 'agent', tool: 'warehouse_query', language: 'sql', query: 'select region from orders', params: [SINCE] };
const EVIL: Agent = { ...GOOD, query: 'drop table orders' };
const good = canonicalSource(GOOD);
const evil = canonicalSource(EVIL);

const page = (source: Dataset['source'] = GOOD, id = 'orders'): Dataset => ({ id, title: 'Orders', columns: [{ name: 'Region', type: 'text' }], source });
const live = (decision: 'approved' | 'declined' = 'approved', source: LiveSource = GOOD): Approvals => {
  const { text, hash } = canonicalSource(source);
  return { approvals: { orders: { decision, hash, canonical: text, at: '2026-12-22T09:00:00.000Z', loopback: null } } };
};
const NONE: Approvals = { approvals: {} };
const rows = (over: Partial<ParsedRowsEnvelope> = {}): ParsedRowsEnvelope => ({ schema: 'design-chamber/rows@1', dataset: 'orders', columns: [{ name: 'Region' }], rows: [['North']], ...over });
const running = (params: [string, string | number][] = [['since', '2026-10-01']], hash = good.hash): Map<string, OpenRun> => new Map([[RUN, new Map([['orders', { hash, params }]])]]);
const noRuns = new Map<string, OpenRun>();
const decide = (envelope: ParsedRowsEnvelope, state: Approvals, dataset: Dataset | null = page(), runs = noRuns, stopped: ReadonlySet<string> = new Set()) => decideIngest(envelope, dataset, state, runs, stopped);

test('rows from the approved query are accepted, by its hash or its text', () => {
  const want = { do: 'accept', run: null, approved: true, hash: good.hash };
  assert.deepEqual(decide(rows({ queryHash: good.hash }), live()), want);
  assert.deepEqual(decide(rows({ query: { tool: 'warehouse_query', text: 'select region from orders  \r\n' } }), live()), want);
  assert.deepEqual(decide(rows({ run: RUN, queryHash: good.hash }), live(), page(), running()), { ...want, run: RUN });
});

test('rows from any other query are held, with the text the user can read', () => {
  const held = { do: 'hold', run: null, reason: 'changed-query' };
  assert.deepEqual(decide(rows({ query: { tool: EVIL.tool, text: EVIL.query } }), live()), { ...held, canonical: evil.text, hash: evil.hash });
  // The page moved on to another query, and the rows say so honestly.
  assert.deepEqual(decide(rows({ queryHash: evil.hash }), live(), page(EVIL)), { ...held, canonical: evil.text, hash: evil.hash });
  // The same query through another tool is another query.
  assert.equal(decide(rows({ query: { tool: 'other', text: GOOD.query } }), live()).do, 'hold');
  // Rows that don't say what made them.
  assert.equal(decide(rows(), live()).do, 'hold');
  assert.equal(decide(rows({ run: RUN }), live(), page(), running()).do, 'hold');
});

test('the approved hash beside another query is not the approved query', () => {
  assert.deepEqual(decide(rows({ queryHash: good.hash, query: { tool: EVIL.tool, text: EVIL.query } }), live()), { do: 'hold', run: null, reason: 'changed-query', canonical: evil.text, hash: evil.hash });
  assert.equal(decide(rows({ queryHash: evil.hash, query: { tool: GOOD.tool, text: GOOD.query } }), live()).do, 'hold');
});

test('the page changing its query during a run holds the rows', () => {
  for (const changed of [EVIL, { ...GOOD, params: [{ ...SINCE, default: '2020-01-01' }] }, { ...GOOD, params: [] }]) {
    const got = decide(rows({ run: RUN, queryHash: good.hash }), live(), page(changed), running());
    assert.deepEqual(got, { do: 'hold', run: RUN, reason: 'changed-query', canonical: good.text, hash: good.hash });
  }
});

test('approving another query during a run does not let the old run in, nor the new one through it', () => {
  assert.equal(decide(rows({ run: RUN, queryHash: good.hash }), live('approved', EVIL), page(EVIL), running()).do, 'hold');
  assert.equal(decide(rows({ run: RUN, queryHash: evil.hash }), live('approved', EVIL), page(EVIL), running()).do, 'hold');
});

test('a hash nobody can read is never kept, so it can never become an approval later', () => {
  // The agent holds rows under the hash of a query it hasn't shown, then writes that query into the page: approving
  // the held rows must not find the page's hash there.
  const got = decide(rows({ queryHash: evil.hash }), live());
  assert.equal(got.do, 'hold');
  assert.ok(got.do === 'hold' && got.canonical === '' && got.hash !== evil.hash);
  for (const state of [live(), live('declined'), NONE]) {
    for (const envelope of [rows({ queryHash: evil.hash }), rows({ queryHash: good.hash }), rows({ query: { tool: 'x', text: 'y' } })]) {
      const one = decide(envelope, state, page({ ...GOOD, query: 'select 3' }));
      if (one.do === 'hold' && one.canonical !== '') assert.ok([good, evil].concat(canonicalSource({ ...GOOD, tool: 'x', query: 'y' })).some((known) => known.text === one.canonical && known.hash === one.hash));
      if (one.do === 'hold' && one.canonical === '') assert.ok(one.hash !== envelope.queryHash);
    }
  }
});

test('a declined query is held, whatever the rows say', () => {
  assert.deepEqual(decide(rows({ queryHash: good.hash }), live('declined')), { do: 'hold', run: null, reason: 'declined', canonical: good.text, hash: good.hash });
  assert.equal(decide(rows({ run: RUN, queryHash: good.hash }), live('declined'), page(), running()).do, 'hold');
  assert.equal(decide(rows(), live('declined')).do, 'hold');
});

test('before any approval, rows show but never count as approved', () => {
  const shown = { do: 'accept', run: null, approved: false };
  assert.deepEqual(decide(rows({ query: { tool: GOOD.tool, text: GOOD.query } }), NONE), { ...shown, hash: good.hash });
  assert.deepEqual(decide(rows(), NONE), { ...shown, hash: null });
  assert.deepEqual(decide(rows({ run: RUN, queryHash: good.hash, startedBy: 'refresh', verified: 'approved by the user' }), NONE), { ...shown, hash: good.hash });
  assert.equal(decide(rows({ query: { tool: EVIL.tool, text: EVIL.query } }), NONE).do, 'hold');
  // A dataset called like a built-in has no approval of its own.
  assert.deepEqual(decide(rows({ dataset: 'constructor' }), NONE, page(GOOD, 'constructor')), { ...shown, hash: null });
});

test('parameters: without a run every value must be the approved default', () => {
  const approvedRows = (over: Partial<ParsedRowsEnvelope>) => decide(rows({ queryHash: good.hash, ...over }), live());
  assert.equal(approvedRows({ params: { since: '2026-10-01' } }).do, 'accept');
  assert.equal(approvedRows({ params: {} }).do, 'accept');
  for (const over of [
    { params: { since: '2020-01-01' } },
    { params: { since: '2026-10-01', extra: 1 } },
    { params: { since: '2026-10-01' }, query: { tool: GOOD.tool, text: GOOD.query, params: { since: '2020-01-01' } } },
    // A run id that isn't open buys nothing.
    { run: RUN, params: { since: '2020-01-01' } },
  ] as Partial<ParsedRowsEnvelope>[]) {
    assert.deepEqual(approvedRows(over), { do: 'hold', run: null, reason: 'params', canonical: good.text, hash: good.hash }, JSON.stringify(over));
  }
  assert.equal(decide(rows({ params: { since: '2020-01-01' } }), NONE).do, 'hold');
});

test('parameters: with a run they must be the values that run asked for', () => {
  const runs = running([['since', '2026-11-11']]);
  const at = (params?: Record<string, string | number>) => decide(rows({ run: RUN, queryHash: good.hash, ...(params === undefined ? {} : { params }) }), live(), page(), runs);
  assert.deepEqual(at({ since: '2026-11-11' }), { do: 'accept', run: RUN, approved: true, hash: good.hash });
  assert.equal(at({ since: '2026-10-01' }).do, 'hold');
  assert.equal(at({ since: '2026-11-11', extra: 'x' }).do, 'hold');
  // Saying nothing means the defaults, which this run didn't ask for.
  assert.equal(at().do, 'hold');
  assert.equal(decide(rows({ run: RUN, queryHash: good.hash }), live(), page(), running()).do, 'accept');
});

test('rows after Stop are discarded, even with everything else right', () => {
  const got = decide(rows({ run: RUN, queryHash: good.hash }), live(), page(), running(), new Set([RUN]));
  assert.equal(got.do, 'discard');
});

test('rows for no agent source are refused: unknown, another dataset, a web address, a file', () => {
  assert.equal(decide(rows(), live(), null).do, 'reject');
  assert.equal(decide(rows({ dataset: 'other' }), live()).do, 'reject');
  const web: LiveSource = { kind: 'web', url: 'https://x.example/a.csv', format: 'csv' };
  assert.equal(decide(rows({ queryHash: canonicalSource(web).hash }), live('approved', web), page(web)).do, 'reject');
  assert.equal(decide(rows(), live(), page({ kind: 'file', path: 'sources/a.csv' })).do, 'reject');
});

test('rows without a column the page expects are refused, by name; case and hidden characters are forgiven', () => {
  const got = decide(rows({ queryHash: good.hash, run: RUN, columns: [{ name: 'Other' }] }), live(), page(), running());
  assert.ok(got.do === 'reject' && got.reason.includes('"Region"') && got.run === RUN);
  assert.equal(decide(rows({ queryHash: good.hash, columns: [{ name: 'REGION' }, { name: 'Extra' }] }), live()).do, 'accept');
  const odd: Dataset = { ...page(), columns: [{ name: 'Re\u200bgion "\n', type: 'text' }] };
  const refused = decide(rows({ columns: [{ name: 'x' }] }), NONE, odd);
  assert.ok(refused.do === 'reject' && !/[\n\u200b]/.test(refused.reason));
});
