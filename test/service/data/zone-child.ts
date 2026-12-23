// Run by zones.test.ts in a child process with TZ set: reads one CSV through the engine in the computer's zone and
// prints what it worked out, as JSON. Not a test file.
import { parseDataJson } from '../../../src/shared/data/data-json.ts';
import { formatValue } from '../../../src/shared/data/scene/format.ts';
import type { Dataset } from '../../../src/shared/data/types.ts';
import { createDataEngine } from '../../../src/service/data/engine.ts';

const csv = [
  'at,seen,amount',
  '2026-03-01 02:00:00,2026-03-01T02:00:00Z,10',
  '2026-03-01 23:30:00,2026-03-01T23:30:00Z,20',
  '2026-03-02 09:00:00,2026-03-02T09:00:00Z,40',
  '',
].join('\n');
const bytes = new TextEncoder().encode(csv);
/** `hinted` gives the agent's column types (the same file, the types not inferred). */
const hinted = process.argv[2] === 'hinted';
const dataset = { id: 'o', title: 'O', source: { kind: 'file', path: 'sources/o.csv' }, columns: hinted ? [{ name: 'at', type: 'datetime' }, { name: 'seen', type: 'datetime' }, { name: 'amount', type: 'number' }] : [] } as Dataset;
const parsed = parseDataJson(JSON.stringify({
  schema: 'design-chamber/data@1',
  datasets: [dataset, { id: 'days', title: 'Days', source: { kind: 'calc', from: 'o', groupBy: [{ column: 'at', bucket: 'day' }], measures: [{ name: 'total', expr: 'sum(amount)' }] }, columns: [] }],
  filters: [{ id: 'when', label: 'When', kind: 'date-range', target: [{ dataset: 'o', column: 'at' }], rule: {} }],
  parts: [
    { id: 'wall', kind: 'bar', title: 'By day', dataset: 'o', x: { column: 'at', bucket: 'day' }, y: [{ measure: { expr: 'sum(amount)' } }], summary: 'By day.' },
    { id: 'instant', kind: 'bar', title: 'By day seen', dataset: 'o', x: { column: 'seen', bucket: 'day' }, y: [{ measure: { expr: 'sum(amount)' } }], summary: 'By day.' },
    { id: 'after', kind: 'number', title: 'From 2 March', value: { expr: 'sum(amount where at >= "2026-03-02")' } },
    { id: 'exact', kind: 'number', title: 'At 23:30', value: { expr: 'sum(amount where at = "2026-03-01 23:30:00")' } },
    { id: 'latest', kind: 'number', title: 'Latest', value: { expr: 'max(o.at)' } },
    { id: 'rows', kind: 'table', title: 'Rows', dataset: 'o', columns: [{ column: 'at' }, { column: 'seen' }] },
    { id: 'calc', kind: 'table', title: 'Days', dataset: 'days', columns: [{ column: 'at' }, { column: 'total' }] },
  ],
}));
if (parsed.definition === null) throw new Error('the fixture page was refused');
const engine = createDataEngine();
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const query = (filters: Record<string, { from?: string; to?: string }>): ReturnType<typeof engine.query> =>
  engine.query({ definition: parsed.definition as NonNullable<typeof parsed.definition>, datasets: [{ id: 'o', asOf: null, stale: false, source: { kind: 'file', key: 'k', dataset, name: 'o.csv', size: bytes.length, open: () => [bytes] } }], body: { view: 'dashboard', filters } });
const answer = await query({});
const filtered = await query({ when: { from: '2026-03-02' } });
const part = (id: string, from = answer): unknown => from.results.find((one) => one.part === id)?.data ?? from.results.find((one) => one.part === id)?.message;
type Chart = { x: { values: unknown[] }; series: { values: unknown[] }[] };
type Table = { columns: { format: Parameters<typeof formatValue>[1] }[]; rows: { cells: (number | null)[] }[] };
type NumberData = { value: number | null; format: Parameters<typeof formatValue>[1] };
const chart = (id: string): unknown => {
  const data = part(id) as Chart;
  return { x: data.x?.values, y: data.series?.[0]?.values };
};
const rows = part('rows') as Table;
const latest = part('latest') as NumberData;
const opts = { locale: 'en-US', timeZone: zone };
process.stdout.write(JSON.stringify({
  zone,
  wall: {
    chart: chart('wall'),
    after: (part('after') as NumberData).value,
    exact: (part('exact') as NumberData).value,
    filtered: (part('after', filtered) as NumberData).value,
    filteredChart: ((part('wall', filtered) as Chart).series?.[0]?.values),
    shown: rows.rows.map((row) => formatValue(row.cells[0], rows.columns[0]?.format ?? { type: 'datetime' }, opts)),
    latest: formatValue(latest.value, latest.format, opts),
    calc: (part('calc') as Table).rows?.map((row) => row.cells),
  },
  instant: { chart: chart('instant'), shown: rows.rows.map((row) => formatValue(row.cells[1], rows.columns[1]?.format ?? { type: 'datetime' }, opts)) },
}));
