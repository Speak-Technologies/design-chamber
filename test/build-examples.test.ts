// Build step (10d) (documentation/specs/phase-3-technical.md AD-18): example designs copied beside the
// skill. No rules/examples/ yet is fine; a malformed example fails with one sentence and nothing is copied.

import assert from 'node:assert/strict';
import { access, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { buildExamples, ExampleError } from '../scripts/build-examples.mjs';
import { useTmpRoot, type FileContent } from './helpers/tmp-root.ts';

const AT = '2026-12-19T10:00:00.000Z';
const PAGE: Record<string, FileContent> = {
  'design.json': { version: 1, kind: 'page', title: 'Landing', created: AT, updated: AT },
  'index.html': '<!doctype html><html><head><link rel="stylesheet" href="tokens.css"></head><body><img src="assets/logo.svg" alt="Logo"></body></html>',
  'tokens.css': ':root { --brand: #0a5; }\n',
  'README.md': 'A landing page. See https://example.com for nothing.\n',
  'assets/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>',
};

const fixture = async (t: TestContext, examples: Record<string, Record<string, FileContent>> | null) => {
  const tmp = await useTmpRoot(t, 'dc-build-examples-');
  for (const [name, files] of Object.entries(examples ?? {})) {
    for (const [rel, content] of Object.entries(files)) await tmp.write(`rules/examples/${name}/${rel}`, content);
  }
  return { packageRoot: tmp.root, distDir: tmp.at('dist'), at: tmp.at };
};

const refuses = async (input: { packageRoot: string; distDir: string }, sentence: RegExp): Promise<void> => {
  await assert.rejects(buildExamples(input), (error: unknown) => error instanceof ExampleError && sentence.test(error.message));
  await assert.rejects(access(path.join(input.distDir, 'skills', 'design-chamber', 'examples')), 'nothing is copied');
};

test('no rules/examples folder yet: nothing copied, no error', async (t) => {
  const input = await fixture(t, null);
  assert.deepEqual(await buildExamples(input), []);
});

test('a good example is copied file for file (README links and SVG namespaces are fine)', async (t) => {
  const input = await fixture(t, { 'page-landing': PAGE });
  assert.deepEqual(await buildExamples(input), ['page-landing']);
  const copied = path.join(input.distDir, 'skills', 'design-chamber', 'examples', 'page-landing');
  for (const rel of Object.keys(PAGE)) {
    assert.equal(await readFile(path.join(copied, ...rel.split('/')), 'utf8'), await readFile(input.at(`rules/examples/page-landing/${rel}`), 'utf8'), rel);
  }
});

test('a canvas example must hold every screen its design.json lists', async (t) => {
  const canvas = {
    'design.json': { version: 1, kind: 'canvas', title: 'Flow', created: AT, updated: AT, viewports: [{ id: 'laptop', label: 'Laptop', width: 1280, height: 800 }], screens: [{ id: 'cart', title: 'Cart', file: 'screens/cart.html' }, { id: 'pay', title: 'Pay', file: 'screens/pay.html' }] },
    'screens/cart.html': '<!doctype html><p>Cart</p>',
  };
  await refuses(await fixture(t, { 'canvas-flow': canvas }), /names screens\/pay\.html, which isn't in the example/);
});

test('malformed examples fail with one sentence and copy nothing', async (t) => {
  const cases: [string, Record<string, FileContent>, RegExp][] = [
    ['remote image', { ...PAGE, 'index.html': '<img src="https://cdn.example.com/a.png">' }, /loads something from the internet/],
    ['protocol-relative', { ...PAGE, 'index.html': "<script src='//cdn.example.com/a.js'></script>" }, /loads something from the internet/],
    ['remote font', { ...PAGE, 'tokens.css': '@import url("https://fonts.example.com/a.css");' }, /loads something from the internet/],
    ['css url', { ...PAGE, 'tokens.css': 'body { background: url(http://example.com/a.png); }' }, /loads something from the internet/],
    ['binary', { ...PAGE, 'assets/photo.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47]) }, /isn't one of the text files/],
    ['not utf-8', { ...PAGE, 'notes.txt': new Uint8Array([0xff, 0xfe, 0x00]) }, /isn't UTF-8 text/],
    ['nul', { ...PAGE, 'notes.txt': 'a\0b' }, /holds a NUL character/],
    ['too big', { ...PAGE, 'notes.txt': 'x'.repeat(150 * 1024) }, /may be at most 150 KB/],
    ['no design.json', { 'index.html': '<p>x</p>' }, /has no design\.json/],
    ['bad json', { ...PAGE, 'design.json': '{ "kind": ' }, /isn't valid JSON/],
    ['design.json warning', { ...PAGE, 'design.json': { version: 1, kind: 'page', title: 7, created: AT, updated: AT } }, /design\.json has a problem/],
    ['page without index', { 'design.json': PAGE['design.json'] ?? {} }, /names index\.html/],
    ['hidden file', { ...PAGE, '.DS_Store': 'x' }, /has a name an example file can't have/],
  ];
  for (const [label, files, sentence] of cases) {
    await t.test(label, async (sub) => refuses(await fixture(sub, { 'page-landing': files }), sentence));
  }
});

test('a bad folder name or a loose file in rules/examples is refused', async (t) => {
  const named = await fixture(t, { 'Page Landing': PAGE });
  await refuses(named, /has a name an example can't have/);
  const loose = await fixture(t, { 'page-landing': PAGE });
  await writeFile(loose.at('rules/examples/README.md'), 'x');
  await refuses(loose, /isn't a folder/);
});

test('a link inside an example is refused, never followed', { skip: process.platform === 'win32' ? 'symlinks need privileges on Windows' : false }, async (t) => {
  const input = await fixture(t, { 'page-landing': PAGE });
  await symlink('/etc/hostname', input.at('rules/examples/page-landing/assets/host.svg'));
  await refuses(input, /is a link/);
});

const BOARD: Record<string, FileContent> = {
  'artifact.json': { schema: 'design-chamber/artifact@1', type: 'whiteboard', title: 'Map' },
  'board.json': { schema: 'design-chamber/board@1', pages: [{ id: 'pg_main', title: 'Page 1', items: [{ id: 'st_1', type: 'sticky', text: 'Hi' }] }] },
  'README.md': 'A board.\n',
};
const withShipped = (shipped: boolean) => [{ id: 'whiteboard', shipped }];

test('an example of a type that does not ship is checked but not copied; once it ships it is copied', async (t) => {
  const input = await fixture(t, { 'page-landing': PAGE, 'whiteboard-mindmap': BOARD });
  assert.deepEqual(await buildExamples({ ...input, types: withShipped(false) }), ['page-landing']);
  await assert.rejects(access(path.join(input.distDir, 'skills', 'design-chamber', 'examples', 'whiteboard-mindmap')), 'the board example is not there');
  assert.deepEqual(await buildExamples({ ...input, types: withShipped(true) }), ['page-landing', 'whiteboard-mindmap']);
  assert.equal(await readFile(path.join(input.distDir, 'skills', 'design-chamber', 'examples', 'whiteboard-mindmap', 'board.json'), 'utf8'), await readFile(input.at('rules/examples/whiteboard-mindmap/board.json'), 'utf8'));
});

test('a whiteboard example with a board that does not parse, a connector that points nowhere or no board is refused even while the type is off', async (t) => {
  const bad = await fixture(t, { 'whiteboard-mindmap': { ...BOARD, 'board.json': '{ "schema": ' } });
  await assert.rejects(buildExamples({ ...bad, types: withShipped(false) }), (error: unknown) => error instanceof ExampleError && /board\.json doesn't parse/.test(error.message));
  const loose = await fixture(t, {
    'whiteboard-mindmap': { ...BOARD, 'board.json': { schema: 'design-chamber/board@1', pages: [{ id: 'pg_main', title: 'P', items: [{ id: 'c_1', type: 'connector', from: { item: 'gone' }, to: { x: 1, y: 1 } }] }] } },
  });
  await assert.rejects(buildExamples({ ...loose, types: withShipped(false) }), (error: unknown) => error instanceof ExampleError && /board\.json has a problem/.test(error.message));
  const none = await fixture(t, { 'whiteboard-mindmap': { 'artifact.json': BOARD['artifact.json'] ?? {}, 'README.md': 'x' } });
  await assert.rejects(buildExamples({ ...none, types: withShipped(false) }), (error: unknown) => error instanceof ExampleError && /has no board\.json/.test(error.message));
});

// ---- a data example (WP-D1f, C15): data.json read the way the service reads it, its sources in the folder, a .csv here only ----

const CSV = 'date,region,amount\n2026-12-07,EU,10.00\n2026-12-08,US,12.50\n';
const DATA_JSON = {
  schema: 'design-chamber/data@1',
  datasets: [
    {
      id: 'orders',
      title: 'Orders',
      source: { kind: 'file', path: 'sources/orders.csv' },
      columns: [{ name: 'date', type: 'date' }, { name: 'region', type: 'text' }, { name: 'amount', type: 'money', currency: 'EUR' }],
    },
  ],
  formulas: [{ id: 'revenue', label: 'Revenue', explain: 'Sum of all order amounts', expr: 'sum(amount)', format: 'money' }],
  parts: [{ id: 'by-week', kind: 'bar', title: 'Revenue by week', dataset: 'orders', x: { column: 'date', bucket: 'week' }, y: [{ measure: { formula: 'revenue' } }], summary: 'Revenue by week. All weeks: {{revenue}}.' }],
};
const DATA: Record<string, FileContent> = {
  'artifact.json': { schema: 'design-chamber/artifact@1', type: 'data', title: 'Weekly sales' },
  'data.json': DATA_JSON,
  'sources/orders.csv': CSV,
  'README.md': 'A data page.\n',
};
const dataTypes = (shipped: boolean) => [{ id: 'data', shipped }, { id: 'whiteboard', shipped: false }];
const builtDir = (input: { distDir: string }, name: string): string => path.join(input.distDir, 'skills', 'design-chamber', 'examples', name);

test('a data example builds when data ships, with its csv byte for byte, and is not copied while the type is off', async (t) => {
  const input = await fixture(t, { 'page-landing': PAGE, 'data-kpi': DATA });
  assert.deepEqual(await buildExamples({ ...input, types: dataTypes(false) }), ['page-landing']);
  await assert.rejects(access(builtDir(input, 'data-kpi')), 'the data example is not there while data is off');
  assert.deepEqual(await buildExamples({ ...input, types: dataTypes(true) }), ['data-kpi', 'page-landing']);
  for (const rel of ['artifact.json', 'data.json', 'sources/orders.csv', 'README.md']) {
    assert.deepEqual(await readFile(path.join(builtDir(input, 'data-kpi'), ...rel.split('/'))), await readFile(input.at(`rules/examples/data-kpi/${rel}`)), rel);
  }
});

test('a .csv is a data example\'s file only: in a page or a whiteboard it is refused, and other binary files stay refused in a data example', async (t) => {
  for (const [label, files] of [
    ['page', { ...PAGE, 'assets/rows.csv': CSV }],
    ['whiteboard', { ...BOARD, 'rows.csv': CSV }],
  ] as const) {
    const input = await fixture(t, { 'sample-example': files });
    await assert.rejects(buildExamples({ ...input, types: dataTypes(true) }), (error: unknown) => error instanceof ExampleError && /rows\.csv isn't one of the text files an example may hold/.test(error.message), label);
    await assert.rejects(access(path.join(input.distDir, 'skills', 'design-chamber', 'examples')), 'nothing is copied');
  }
  // Other binary kinds stay refused in a data example too.
  const input = await fixture(t, { 'data-kpi': { ...DATA, 'sources/orders.xlsx': new Uint8Array([0x50, 0x4b, 3, 4]) } });
  await refuses(input, /orders\.xlsx isn't one of the text files/);
});

test('a data example that breaks a rule is refused with one sentence while the type is off, and copies nothing', async (t) => {
  const cases: [string, Record<string, FileContent>, RegExp][] = [
    ['no data.json', { 'artifact.json': DATA['artifact.json'] ?? {}, 'sources/orders.csv': CSV }, /has no data\.json/],
    ['bad json', { ...DATA, 'data.json': '{ "schema": ' }, /data\.json doesn't parse/],
    ['a warning', { ...DATA, 'data.json': { ...DATA_JSON, formulas: [{ id: 'revenue', label: 'Revenue', expr: 'sum(amount)' }] } }, /data\.json has a problem/],
    ['a source that is not in the folder', { ...DATA, 'data.json': { ...DATA_JSON, datasets: [{ ...DATA_JSON.datasets[0], source: { kind: 'file', path: 'sources/missing.csv' } }] } }, /reads sources\/missing\.csv for the dataset "orders", which isn't in the example/],
    ['a source path that leaves the folder', { ...DATA, 'data.json': { ...DATA_JSON, datasets: [{ ...DATA_JSON.datasets[0], source: { kind: 'file', path: 'sources/../../etc/hostname' } }] } }, /Dataset "orders" was left out: its source has a file name that isn't a file in sources\/ ending in \.csv/],
    ['an incoming folder', { ...DATA, 'incoming/orders.json': '{}' }, /holds an incoming\/ folder/],
    ['a .chamber folder', { ...DATA, '.chamber/state.json': '{}' }, /has a name an example file can't have/],
  ];
  for (const [label, files, sentence] of cases) {
    await t.test(label, async (sub) => {
      const input = await fixture(sub, { 'data-kpi': files });
      await assert.rejects(buildExamples({ ...input, types: dataTypes(false) }), (error: unknown) => error instanceof ExampleError && sentence.test(error.message));
      await assert.rejects(access(path.join(input.distDir, 'skills', 'design-chamber', 'examples')), 'nothing is copied');
    });
  }
});

test('a link inside a data example is refused, never followed', { skip: process.platform === 'win32' ? 'symlinks need privileges on Windows' : false }, async (t) => {
  const input = await fixture(t, { 'data-kpi': DATA });
  await symlink('/etc/hostname', input.at('rules/examples/data-kpi/sources/host.csv'));
  await assert.rejects(buildExamples({ ...input, types: dataTypes(true) }), (error: unknown) => error instanceof ExampleError && /host\.csv is a link/.test(error.message));
});

test('the output is the same on every run: two builds of one folder hold the same files with the same bytes', async (t) => {
  const input = await fixture(t, { 'data-kpi': DATA, 'page-landing': PAGE });
  const again = tmpDistOf(input);
  assert.deepEqual(await buildExamples({ ...input, types: dataTypes(true) }), await buildExamples({ ...input, distDir: again, types: dataTypes(true) }));
  const listing = async (dist: string): Promise<[string, string][]> =>
    (await Promise.all((await readdir(path.join(dist, 'skills', 'design-chamber', 'examples'), { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map(async (entry) => {
      const full = path.join(entry.parentPath, entry.name);
      return [path.relative(dist, full), (await readFile(full)).toString('base64')] as [string, string];
    }))).sort((a, b) => a[0].localeCompare(b[0]));
  assert.deepEqual(await listing(input.distDir), await listing(again));
  assert.ok((await listing(again)).length >= 9);
});

const tmpDistOf = (input: { distDir: string }): string => `${input.distDir}-again`;
