// A donut's Other slice traces (browser pass round 3 of PR 4): the scene's ref names the groups the slice stands for
// (`key.members`, and `key.rest` when the engine grouped a tail of its own), the engine adds up exactly those, Show rows
// lists their rows, and the trace says "Other: 5 groups: ...". A member that is no longer a group answers "not on the
// page any more"; a hostile ref (1,000 members, a nested list, a `__proto__` key) is refused at the boundary. The guest
// fake answers exactly as the service.
//
// Mutations that must turn it red: send `{ x: 'Other' }` alone again from the scene; let an unknown member fall back
// to the engine's tail; drop the member bound in parseTraceRef; leave the tail out of a `rest` slice's sum.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { DataResultsResponse, DataRowsResponse, DataTraceResponse, PartResult } from '../../../src/shared/api.ts';
import { layoutPart } from '../../../src/shared/data/scene/layout.ts';
import type { SceneInput, SceneMark } from '../../../src/shared/data/scene/types.ts';
import type { TraceRef } from '../../../src/shared/data/types.ts';
import { formatValue } from '../../../src/shared/data/scene/format.ts';
import { createFakeService } from '../../../src/guest/fake-services.ts';
import { fakeDataPage } from '../../../src/guest/fakes/data.ts';
import { createServiceClient, ServiceError } from '../../../src/guest/service-client.ts';
import { serveData, SLUG } from './data-fixtures.ts';

/** `groups` regions, region i with `count(i)` rows of amount 1, so each slice is its own row count. */
const pageOf = (groups: number) => {
  const counts = Array.from({ length: groups }, (_, i) => 40 - i * 2 + (i % 3));
  const names = counts.map((_, i) => `Region ${String(i + 1).padStart(2, '0')}`);
  const lines = ['region,amount'];
  names.forEach((name, i) => {
    for (let n = 0; n < (counts[i] ?? 0); n += 1) lines.push(`${name},1`);
  });
  const definition = {
    schema: 'design-chamber/data@1',
    datasets: [{ id: 'orders', title: 'Orders', columns: [{ name: 'region', type: 'text' }, { name: 'amount', type: 'number' }], source: { kind: 'file', path: 'sources/orders.csv' } }],
    parts: [{ id: 'share', kind: 'donut', title: 'Orders by region', dataset: 'orders', slice: { column: 'region' }, value: { expr: 'sum(amount)' }, summary: 'Region 01 leads.' }],
  };
  return { definition, csv: `${lines.join('\n')}\n`, byName: new Map(names.map((name, i) => [name, counts[i] ?? 0])), total: counts.reduce((a, b) => a + b, 0) };
};

type Answer = { status: number; json: unknown };
type Client = { query: () => Promise<DataResultsResponse>; trace: (ref: unknown) => Promise<Answer>; rows: (ref: unknown) => Promise<Answer> };

const serviceClient = async (t: Parameters<typeof serveData>[0], page: ReturnType<typeof pageOf>): Promise<Client> => {
  const rig = await serveData(t, { definition: page.definition, files: { 'sources/orders.csv': page.csv } });
  return {
    query: async () => (await rig.call('POST', `/data/${SLUG}/query`, { filters: {}, view: 'dashboard' })).json as DataResultsResponse,
    trace: async (ref) => rig.call('POST', `/data/${SLUG}/trace`, { ref, filters: {} }),
    rows: async (ref) => rig.call('POST', `/data/${SLUG}/rows`, { ref, filters: {}, offset: 0, limit: 100 }),
  };
};

const fakeClient = (page: ReturnType<typeof pageOf>): Client => {
  const fake = createFakeService();
  fake.data.pages.set(SLUG, fakeDataPage('Sales', JSON.stringify(page.definition), { 'sources/orders.csv': page.csv }));
  const client = createServiceClient({ serviceRequest: (request) => fake.handle(request) });
  const status: Record<string, number> = { 'bad-request': 400, 'not-found': 404, invalid: 422 };
  const answer = async (call: () => Promise<unknown>): Promise<Answer> => {
    try {
      return { status: 200, json: await call() };
    } catch (error) {
      if (!(error instanceof ServiceError)) throw error;
      return { status: status[error.code] ?? 500, json: { error: error.code, message: error.message } };
    }
  };
  return {
    query: () => client.call('POST /data/:slug/query', { params: { slug: SLUG }, body: { filters: {}, view: 'dashboard' } }),
    trace: (ref) => answer(() => client.call('POST /data/:slug/trace', { params: { slug: SLUG }, body: { ref, filters: {} } as never })),
    rows: (ref) => answer(() => client.call('POST /data/:slug/rows', { params: { slug: SLUG }, body: { ref, filters: {}, offset: 0, limit: 100 } as never })),
  };
};

/** The donut's slice marks as the window draws them (the scene from the query's result). */
const sliceMarks = async (client: Client): Promise<SceneMark[]> => {
  const result = (await client.query()).results.find((one: PartResult) => one.part === 'share');
  assert.equal(result?.state, 'ok');
  const scene = layoutPart(result?.data as SceneInput, { width: 480, height: 260, locale: 'en-US', timeZone: 'UTC' });
  return scene.marks.filter((mark) => mark.ref?.slot === 'point');
};

/** Every slice traced and its rows listed; the answers in a form two clients can be compared by. */
const walk = async (client: Client, page: ReturnType<typeof pageOf>) => {
  const marks = await sliceMarks(client);
  const out = [];
  for (const mark of marks) {
    const ref = mark.ref;
    assert.ok(ref !== undefined);
    const members = ref.key.members;
    // The groups this slice stands for, counted from the file, not from the engine.
    const own = members === undefined ? [String(ref.key.x)] : members;
    const tail = ref.key.rest === true ? [...page.byName.keys()].filter((name) => !marks.some((m) => m.ref?.key.x === name) && !own.includes(name)) : [];
    const expected = [...own, ...tail].reduce((sum, name) => sum + (page.byName.get(name) ?? Number.NaN), 0);
    const trace = await client.trace(ref);
    assert.equal(trace.status, 200, `${mark.label}: ${JSON.stringify(trace.json)}`);
    const json = trace.json as DataTraceResponse;
    assert.equal(json.raw, expected, `${mark.label} adds up its own rows`);
    assert.equal(json.rowsUsed, expected, `${mark.label}: one row of amount 1 each`);
    assert.equal(json.rowsTotal, page.total);
    // The share on the slice is its members' sum over the whole.
    assert.ok(mark.value.endsWith(`(${formatValue(expected / page.total, { type: 'percent' }, { locale: 'en-US', timeZone: 'UTC' })})`), `${mark.label}: ${mark.value}`);
    const rows = await client.rows(ref);
    assert.equal(rows.status, 200);
    const listed = rows.json as DataRowsResponse;
    assert.equal(listed.total, expected, `${mark.label}: Show rows lists every row of its groups`);
    assert.ok(listed.rows.every((row) => [...own, ...tail].includes(String(row[0]))), `${mark.label}: only its groups' rows`);
    out.push({ label: mark.label, ref, raw: json.raw, shown: json.shown, rowsUsed: json.rowsUsed, total: listed.total, group: json.group ?? null });
  }
  return out;
};

const HOSTILE: [string, unknown][] = [
  ['1,000 members', { part: 'share', slot: 'point', key: { x: 'Other', members: Array.from({ length: 1_000 }, (_, i) => `Region ${i}`) } }],
  ['a nested list', { part: 'share', slot: 'point', key: { x: 'Other', members: [['Region 08']] } }],
  ['a number', { part: 'share', slot: 'point', key: { x: 'Other', members: [8] } }],
  ['text, not a list', { part: 'share', slot: 'point', key: { x: 'Other', members: 'Region 08' } }],
  ['an overlong name', { part: 'share', slot: 'point', key: { x: 'Other', members: ['R'.repeat(121)] } }],
  ['rest that is not true', { part: 'share', slot: 'point', key: { x: 'Other', members: ['Region 08'], rest: 'yes' } }],
  ['a __proto__ key', JSON.parse('{"part":"share","slot":"point","key":{"x":"Other","__proto__":{"members":["Region 08"]}}}')],
  ['an object in the members', { part: 'share', slot: 'point', key: { x: 'Other', members: [{ toString: 'Region 08' }] } }],
];

for (const groups of [12, 15]) {
  test(`a ${groups}-group donut: every slice, Other too, traces its own rows; the fake agrees`, async (t) => {
    const page = pageOf(groups);
    const service = await serviceClient(t, page);
    const fromService = await walk(service, page);
    const other = fromService.find((one) => one.ref.key.members !== undefined);
    assert.ok(other !== undefined, 'the scene grouped a tail as Other');
    assert.equal(other.ref.key.rest === true, groups > 12, 'past the engine\'s 12 groups the tail rides along');
    const count = (other.ref.key.members?.length ?? 0) + (groups > 12 ? groups - 12 : 0);
    assert.match(other.group ?? '', new RegExp(`^Other: ${count} groups: Region \\d\\d(, Region \\d\\d)*( and Region \\d\\d| and \\d+ more)$`));
    assert.equal(fromService.filter((one) => one.group !== null).length, 1, 'only the grouped slice says which groups');
    const fake = fakeClient(page);
    const fromFake = await walk(fake, page);
    assert.deepEqual(fromFake, fromService);
    // A name that is no group, with no member list, is gone: never read as the engine's tail.
    for (const client of [service, fake]) assert.equal((await client.trace({ part: 'share', slot: 'point', key: { x: 'Region 99' } })).status, 404);
  });
}

test('a member that is gone is "not on the page any more"; hostile refs are refused; fake and service alike', async (t) => {
  const page = pageOf(12);
  const service = await serviceClient(t, page);
  const fake = fakeClient(page);
  const other = (await sliceMarks(service)).find((mark) => mark.ref?.key.members !== undefined)?.ref;
  assert.ok(other !== undefined);
  const say = async (client: Client, ref: unknown) => {
    const answer = await client.trace(ref);
    return { status: answer.status, message: (answer.json as { message?: string }).message ?? null };
  };
  const gone = { ...other, key: { ...other.key, members: [...(other.key.members ?? []), 'Region 99'] } };
  for (const client of [service, fake]) {
    assert.deepEqual(await say(client, gone), { status: 404, message: "That number isn't on the page any more." });
    // An unknown name with no member list is never read as the tail either.
    assert.equal((await say(client, { part: 'share', slot: 'point', key: { x: 'Region 99' } })).status, 404);
    // Repeats are removed, so the sum is the same.
    const twice: TraceRef = { ...other, key: { ...other.key, members: [...(other.key.members ?? []), ...(other.key.members ?? [])] } };
    assert.equal(((await client.trace(twice)).json as DataTraceResponse).raw, ((await client.trace(other)).json as DataTraceResponse).raw);
  }
  for (const [label, ref] of HOSTILE) {
    const fromService = await say(service, ref);
    assert.equal(fromService.status, 400, `${label}: ${JSON.stringify(fromService)}`);
    assert.deepEqual(await say(fake, ref), fromService, label);
    assert.equal((await service.rows(ref)).status, 400, `${label}: Show rows refuses it too`);
  }
});
