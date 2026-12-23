// Fake against service (data technical §4 rows 20 to 22): one script of saved-row and hand-edit calls runs against the
// guest fake and against the real routes on a scratch folder, and both must answer alike: the same status, the same
// sentence, the same data.json bytes and the same saved rows (ids and times aside, which are random and clocked).
// Mutations that must turn it red: skip the fake's baseSha check on saved rows; have the fake answer a newer saved
// file with the broken sentence; write data.json in the fake on an edit that changes nothing.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { createFakeService } from '../../src/guest/fake-services.ts';
import { fakeDataPage } from '../../src/guest/fakes/data.ts';
import { serveData, sha256, SLUG } from '../service/data/data-fixtures.ts';

// Compact on purpose: any rewrite (pretty-printed) changes the bytes, so a write on a no-op shows.
const DEFINITION = `${JSON.stringify(
  {
    schema: 'design-chamber/data@1',
    agentNote: 'keep me',
    datasets: [
      { id: 'orders', title: 'Orders', columns: [{ name: 'region', type: 'text' }, { name: 'revenue', type: 'number' }], source: { kind: 'file', path: 'sources/orders.csv' } },
      { id: 'targets', title: 'Targets', columns: [{ name: 'region', type: 'text', allowed: ['EU', 'US'] }, { name: 'goal', type: 'number' }, { name: 'due', type: 'date' }], source: { kind: 'saved' } },
    ],
    formulas: [{ id: 'total', label: 'Total', explain: 'All revenue', expr: 'sum(orders.revenue)' }],
    parts: [
      { id: 'revenue', kind: 'number', title: 'Revenue', value: { formula: 'total' } },
      { id: 'by-region', kind: 'bar', title: 'By region', dataset: 'orders', x: { column: 'region' }, y: [{ measure: { expr: 'sum(revenue)' } }], summary: 'Revenue by region' },
      { id: 'goals', kind: 'table', title: 'Goals', dataset: 'targets', columns: [{ column: 'region' }, { column: 'goal' }] },
    ],
  },
)}\n`;
const CSV = 'region,revenue\nEU,100\nUS,200\n';
const NEWER_SAVED = `${JSON.stringify({ schema: 'design-chamber/saved@2', dataset: 'targets', rows: [] })}\n`;

type Answer = { status: number; json: Record<string, unknown> };
type Side = {
  call(method: string, url: string, body: unknown): Promise<Answer>;
  dataJson(): Promise<string>;
  saved(): Promise<string | null>;
  agentWritesSaved(text: string): Promise<void>;
};

const fakeSide = (): Side => {
  const service = createFakeService();
  service.data.pages.set(SLUG, fakeDataPage('Sales', DEFINITION, { 'sources/orders.csv': CSV }));
  const page = () => service.data.pages.get(SLUG);
  return {
    async call(method, url, body) {
      const result = await service.handle({ method: method as 'POST' | 'PATCH', path: url, body: JSON.stringify(body) });
      return { status: result.status, json: JSON.parse(result.body) as Record<string, unknown> };
    },
    dataJson: async () => page()?.text ?? '',
    saved: async () => page()?.files.get('saved/targets.json') ?? null,
    agentWritesSaved: async (text) => {
      page()?.files.set('saved/targets.json', text);
    },
  };
};

const serviceSide = async (t: Parameters<typeof serveData>[0]): Promise<Side> => {
  const rig = await serveData(t, { definition: null, files: { 'data.json': DEFINITION, 'sources/orders.csv': CSV } });
  return {
    call: async (method, url, body) => {
      const answer = await rig.call(method, url, body);
      return { status: answer.status, json: answer.json as Record<string, unknown> };
    },
    dataJson: () => readFile(path.join(rig.dir, 'data.json'), 'utf8'),
    saved: () => readFile(path.join(rig.dir, 'saved', 'targets.json'), 'utf8').catch(() => null),
    agentWritesSaved: async (text) => {
      await rig.tmp.write(`${SLUG}/saved/targets.json`, text);
    },
  };
};

/** A saved file without what is random or clocked: each row's id by its place, and no `updated`. */
const normal = (text: string | null): unknown => {
  if (text === null) return null;
  const file = JSON.parse(text) as { rows: { id: string; values: unknown; updated?: string }[] } & Record<string, unknown>;
  return { ...file, rows: file.rows.map((row) => ({ values: row.values })) };
};
/** An answer without what is random: undo ids by presence, row ids dropped, shas kept (they follow the bytes). */
const shape = (answer: Answer, ids: (id: string) => string): unknown => {
  const json = answer.json ?? {};
  if (answer.status !== 200) return { status: answer.status, error: json.error, message: json.message };
  if ('rows' in json) return { status: 200, rows: (json.rows as { id: string; values: unknown }[]).map((row) => [ids(row.id), row.values]), undo: json.undoId !== null };
  return { status: 200, definitionSha: json.definitionSha };
};

test('fake and service answer the same script of saved-row and hand-edit calls alike', async (t) => {
  const sides = [fakeSide(), await serviceSide(t)] as const;
  const runs = await Promise.all(
    sides.map(async (side) => {
      const out: unknown[] = [];
      const known: string[] = [];
      const ids = (id: string): string => {
        if (!known.includes(id)) known.push(id);
        return `#${known.indexOf(id)}`;
      };
      const step = async (method: string, url: string, body: unknown): Promise<Answer> => {
        const answer = await side.call(method, url, body);
        out.push([method, url, shape(answer, ids)]);
        return answer;
      };
      const saved = `/data/${SLUG}/saved/targets`;
      const edits = `/data/${SLUG}/edits`;
      const read = await step('PATCH', saved, { ops: [] });
      const added = await step('PATCH', saved, { baseSha: read.json.sha, ops: [{ op: 'add', values: { region: 'EU', goal: 10, due: '2026-12-31' } }, { op: 'add', values: { region: 'US', goal: '20' } }, { op: 'add', values: {} }] });
      const rows = (added.json.rows as { id: string }[]).map((row) => row.id);
      await step('PATCH', saved, { baseSha: added.json.sha, ops: [{ op: 'set', row: rows[0], column: 'goal', value: 'lots' }] });
      await step('PATCH', saved, { baseSha: added.json.sha, ops: [{ op: 'set', row: rows[0], column: 'region', value: 'Mars' }] });
      await step('PATCH', saved, { baseSha: added.json.sha, ops: [{ op: 'add', values: { colour: 'red' } }] });
      await step('PATCH', saved, { baseSha: added.json.sha, ops: [{ op: 'set', row: 's_zzzzzzzzzz', column: 'goal', value: 1 }] });
      await step('PATCH', saved, { baseSha: added.json.sha, ops: [{ op: 'nope' }] });
      await step('PATCH', saved, { baseSha: added.json.sha, ops: [], extra: 1 });
      await step('PATCH', saved, { baseSha: 'f'.repeat(64), ops: [{ op: 'delete', row: rows[1] }] });
      await step('PATCH', `/data/${SLUG}/saved/orders`, { baseSha: '', ops: [{ op: 'add', values: {} }] });
      await step('PATCH', `/data/${SLUG}/saved/nowhere`, { ops: [] });
      const set = await step('PATCH', saved, { baseSha: added.json.sha, ops: [{ op: 'set', row: rows[0], column: 'goal', value: 11 }, { op: 'set', row: rows[2], column: 'due', value: '' }] });
      const deleted = await step('PATCH', saved, { baseSha: set.json.sha, ops: [{ op: 'delete', row: rows[1] }, { op: 'delete', row: rows[0] }] });
      await step('POST', `${saved}/undo`, { undoId: 'su_00000000000000000000' });
      await step('POST', `${saved}/undo`, { undoId: deleted.json.undoId });
      await step('POST', `${saved}/undo`, { undoId: deleted.json.undoId });
      out.push(['saved', normal(await side.saved())]);

      // Hand edits: a no-op writes nothing, then words, a kind, a hide and a move; stale, a gone part, a bad op.
      const base = sha256(await side.dataJson());
      await step('POST', edits, { baseSha: base, ops: [{ op: 'set-appearance', value: 'follow' }] });
      out.push(['unchanged', (await side.dataJson()) === DEFINITION]);
      const edited = await step('POST', edits, {
        baseSha: base,
        ops: [
          { op: 'set-text', part: 'by-region', field: 'title', value: 'Sales by region' },
          { op: 'show-as', part: 'by-region', kind: 'line' },
          { op: 'hide', part: 'goals', hidden: true },
          { op: 'move', part: 'by-region', dir: 'up' },
          { op: 'set-appearance', value: 'dark' },
        ],
      });
      out.push(['data.json', await side.dataJson()]);
      await step('POST', edits, { baseSha: base, ops: [{ op: 'hide', part: 'revenue', hidden: true }] });
      await step('POST', edits, { baseSha: edited.json.definitionSha, ops: [{ op: 'hide', part: 'nope', hidden: true }] });
      await step('POST', edits, { baseSha: edited.json.definitionSha, ops: [{ op: 'show-as', part: 'revenue', kind: 'bar' }] });
      await step('POST', edits, { baseSha: 'x', ops: [] });

      // The agent writes a newer saved file: read still works, a change is refused with the update sentence.
      await side.agentWritesSaved(NEWER_SAVED);
      const newer = await step('PATCH', saved, { ops: [] });
      await step('PATCH', saved, { baseSha: newer.json.sha, ops: [{ op: 'add', values: {} }] });
      return out;
    }),
  );
  const [fake, service] = runs;
  assert.equal(fake?.length, service?.length);
  (service ?? []).forEach((entry, at) => assert.deepEqual(fake?.[at], entry, `step ${at}: ${JSON.stringify(entry).slice(0, 160)}`));
});
