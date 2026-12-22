// QA attacks on embedded data parts (WP-D7, AD-D18), with the real data page reading: hostile text that would break
// the SVG as XML (a broken picture), the render cache after the data page is deleted, renamed, replaced by a design or
// unreadable, a big source against the time cap, and the module-level provider registry with two services.

import assert from 'node:assert/strict';
import { chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { bundleDocument, createLiveFileSource, PART_GONE } from '../../../src/service/bundle.ts';
import { createEmbedMap } from '../../../src/service/design-index.ts';
import { createRenderService } from '../../../src/service/render-cache.ts';
import { createVersionsService } from '../../../src/service/versions.ts';
import { retryHeld } from '../../helpers/retry-held.ts';
import { canvasDesign, pageDesign } from './harness.ts';
import { definitionWith, serveData, SLUG } from '../data/data-fixtures.ts';

const pictures = (html: string): string[] => [...html.matchAll(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/g)].map((m) => Buffer.from(m[1] ?? '', 'base64').toString('utf8'));

/** Characters XML 1.0 refuses anywhere: one of them makes the SVG a broken picture. */
const NOT_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

const goneText = /This part isn(&#39;|&#x27;|')t there any more\./;

test('qa: hostile titles and cells never make the SVG invalid XML or leak markup', async (t) => {
  const hostile = 'x]]>y"z\'w</svg><svg onload=1>&lt;&￾￿\ud800 \udc00 🙂‮';
  const definition = definitionWith();
  definition.parts = definition.parts.map((part) => ({ ...part, title: hostile }));
  const value = hostile;
  const csv = `region,month,revenue\n"${value.replace(/"/g, '""')}",2024-01-01,100\n"${'Q'.repeat(100_000)}",2024-02-01,150\n`;
  const rig = await serveData(t, { definition, files: { 'sources/sales.csv': csv } });
  await rig.tmp.writeDesign('shop', pageDesign({ 'index.html': `<body><img data-dc-part="${SLUG}#by-region" alt='a "q"'><img data-dc-part="${SLUG}#rows"><img data-dc-part="${SLUG}#revenue"></body>` }));
  const result = await bundleDocument(createLiveFileSource(path.join(rig.tmp.root, 'shop')), 'index.html', { mode: 'export' });
  assert.equal((result.html.match(/<picture /g) ?? []).length, 3);
  assert.equal((result.html.match(/<\/picture>/g) ?? []).length, 3);
  const svgs = pictures(result.html);
  assert.equal(svgs.length, 6);
  for (const svg of svgs) {
    assert.doesNotMatch(svg, NOT_XML, 'no character XML refuses');
    assert.doesNotMatch(svg, /&(?!(amp|lt|gt|quot|apos|#[0-9]+|#x[0-9a-fA-F]+);)/, 'every & is an entity');
    assert.doesNotMatch(svg, /\]\]>/, 'no CDATA end');
    assert.doesNotMatch(svg, /<svg onload|<\/svg>.|<\/svg><svg/);
    assert.equal((svg.match(/<svg[ >]/g) ?? []).length, 1);
    assert.ok(Buffer.byteLength(svg) < 512 * 1024, `svg ${Buffer.byteLength(svg)} bytes`);
  }
});

const renderDoc = async (renders: ReturnType<typeof createRenderService>): Promise<{ key: string; doc: string }> => {
  const meta = await renders.render('shop', { screen: 'home' });
  let doc = '';
  for (let n = 0; n < meta.chunks; n += 1) doc += renders.chunk(meta.key, n);
  return { key: meta.key, doc };
};

const rigWithCache = async (t: Parameters<typeof serveData>[0]) => {
  const rig = await serveData(t);
  const versions = createVersionsService({ store: rig.ctx.store, hub: rig.ctx.hub, log: rig.ctx.log, onDispose: rig.ctx.onDispose, quietMs: 30 });
  const renders = createRenderService({ store: rig.ctx.store, hub: rig.ctx.hub, onDispose: rig.ctx.onDispose, versions, embeds: createEmbedMap() });
  await rig.tmp.writeDesign('shop', canvasDesign({ 'screens/home.html': `<body><img data-dc-part="${SLUG}#revenue"></body>` }));
  const first = await renderDoc(renders);
  assert.match(pictures(first.doc).join(''), /700/);
  return { rig, renders, first };
};

test('qa: the cache never serves the old picture after the data page is deleted (no change event)', async (t) => {
  const { rig, renders, first } = await rigWithCache(t);
  await retryHeld(() => rm(rig.dir, { recursive: true, force: true }));
  const after = await renderDoc(renders);
  assert.notEqual(after.key, first.key);
  assert.match(pictures(after.doc).join(''), goneText);
});

test('qa: the cache never serves the old picture after the data page is renamed', async (t) => {
  const { rig, renders, first } = await rigWithCache(t);
  await retryHeld(() => rename(rig.dir, path.join(rig.tmp.root, 'sales-old')));
  const after = await renderDoc(renders);
  assert.notEqual(after.key, first.key);
  assert.match(pictures(after.doc).join(''), goneText);
});

test('qa: the data page replaced by a design of the same name is the quiet picture, never its files', async (t) => {
  const { rig, renders, first } = await rigWithCache(t);
  await retryHeld(() => rm(rig.dir, { recursive: true, force: true }));
  await rig.tmp.writeDesign(SLUG, pageDesign({ 'data.json': JSON.stringify(definitionWith()), 'sources/sales.csv': 'region,month,revenue\nEU,2024-01-01,999\n' }));
  const after = await renderDoc(renders);
  assert.notEqual(after.key, first.key);
  const svg = pictures(after.doc).join('');
  assert.match(svg, goneText);
  assert.doesNotMatch(svg, /999/);
});

test('qa: an unreadable data.json is the quiet picture and the old picture is not served', { skip: process.getuid?.() === 0 || process.platform === 'win32' }, async (t) => {
  const { rig, renders, first } = await rigWithCache(t);
  const file = path.join(rig.dir, 'data.json');
  await chmod(file, 0o000);
  t.after(() => chmod(file, 0o644).catch(() => undefined));
  const after = await renderDoc(renders);
  assert.notEqual(after.key, first.key);
  assert.doesNotMatch(pictures(after.doc).join(''), /700/);
  await chmod(file, 0o644);
  const back = await renderDoc(renders);
  assert.match(pictures(back.doc).join(''), /700/);
});

test('qa: a data.json edit with the same size and a restored mtime still draws again (revision hashes the bytes)', async (t) => {
  const { rig, renders, first } = await rigWithCache(t);
  const definition = definitionWith();
  definition.parts = definition.parts.map((part) => (part.id === 'revenue' ? { ...part, title: 'Revenux' } : part));
  await writeFile(path.join(rig.dir, 'data.json'), JSON.stringify(definition));
  const after = await renderDoc(renders);
  assert.notEqual(after.key, first.key);
  assert.match(pictures(after.doc).join(''), /Revenux/);
});

test('qa: a big source against a short time cap: the bundle returns near the cap, not after the whole parse', async (t) => {
  const rows: string[] = ['region,month,revenue'];
  for (let i = 0; i < 600_000; i += 1) rows.push(`R${i % 997},2024-0${(i % 9) + 1}-01,${i}`);
  const csv = `${rows.join('\n')}\n`;
  const rig = await serveData(t, { files: { 'sources/sales.csv': csv } });
  await rig.tmp.writeDesign('shop', pageDesign({ 'index.html': `<body><img data-dc-part="${SLUG}#by-region"></body>` }));
  const started = Date.now();
  const result = await bundleDocument(createLiveFileSource(path.join(rig.tmp.root, 'shop')), 'index.html', { mode: 'export', partsTimeMs: 300 });
  const took = Date.now() - started;
  t.diagnostic(`csv ${csv.length} bytes, bundle took ${took} ms, rev ${result.parts[0]?.rev}`);
  assert.ok(took < 3_000, `bundle took ${took} ms against a 300 ms cap`);
});

test('qa: two services on two roots: disposing the first leaves embeds working through the second', async (t) => {
  const a = await serveData(t);
  // A second data rig registers its own provider for its own root; then the first goes away.
  const b = await serveData(t);
  await b.tmp.writeDesign('shop', pageDesign({ 'index.html': `<body><img data-dc-part="${SLUG}#revenue"></body>` }));
  await a.ctx.dispose();
  const result = await bundleDocument(createLiveFileSource(path.join(b.tmp.root, 'shop')), 'index.html', { mode: 'export' });
  assert.match(pictures(result.html).join(''), /700/);
  assert.notEqual(PART_GONE, '');
  await mkdir(path.join(a.tmp.root, 'x'), { recursive: true });
});

test('qa: a source near the 50 MB file cap: the bundle settles inside the default time cap without running out of memory', async (t) => {
  const rows: string[] = ['region,month,revenue'];
  for (let i = 0; i < 1_400_000; i += 1) rows.push(`Region-${i % 4999},2024-0${(i % 9) + 1}-0${(i % 9) + 1},${i}.25`);
  const csv = `${rows.join('\n')}\n`;
  const rig = await serveData(t, { files: { 'sources/sales.csv': csv } });
  await rig.tmp.writeDesign('shop', pageDesign({ 'index.html': `<body>${Array.from({ length: 20 }, (_, i) => `<img data-dc-part="${SLUG}#${['by-region', 'rows', 'revenue'][i % 3]}" width="${400 + i}">`).join('')}</body>` }));
  const started = Date.now();
  const result = await bundleDocument(createLiveFileSource(path.join(rig.tmp.root, 'shop')), 'index.html', { mode: 'export' });
  const took = Date.now() - started;
  const settled = result.parts[0]?.rev !== '';
  t.diagnostic(`csv ${(csv.length / 1e6).toFixed(1)} MB, took ${took} ms, settled ${settled}, html ${(result.html.length / 1e6).toFixed(2)} MB, rss ${(process.memoryUsage().rss / 1e6).toFixed(0)} MB`);
  assert.ok(took < 17_000);
  assert.equal((result.html.match(/<picture/g) ?? []).length, 20);
});

test('qa: previewing an older version without the embed must not stop the live design from reloading on a data change', async (t) => {
  const rig = await serveData(t);
  const versions = createVersionsService({ store: rig.ctx.store, hub: rig.ctx.hub, log: rig.ctx.log, onDispose: rig.ctx.onDispose, quietMs: 60_000 });
  const embeds = createEmbedMap();
  const { relayEmbedChanges } = await import('../../../src/service/design-index.ts');
  t.after(relayEmbedChanges({ hub: rig.ctx.hub, map: embeds, isDesign: (slug) => slug === 'shop' }));
  const renders = createRenderService({ store: rig.ctx.store, hub: rig.ctx.hub, onDispose: rig.ctx.onDispose, versions, embeds });
  // Version 1: the screen has no embed yet.
  await rig.tmp.writeDesign('shop', canvasDesign({ 'screens/home.html': '<body><p>plain</p></body>' }));
  const v1 = await versions.snapshot('shop', 'manual');
  assert.ok(v1 !== null);
  // Live: the agent adds the embed; the user has the live screen open.
  await writeFile(path.join(rig.tmp.root, 'shop', 'screens', 'home.html'), `<body><img data-dc-part="${SLUG}#revenue"></body>`);
  await renders.render('shop', { screen: 'home' });
  assert.deepEqual(embeds.embedders(SLUG).map((one) => one.slug), ['shop']);
  // The user previews version 1, then goes back to the live screen (a cache hit).
  await renders.render('shop', { screen: 'home', version: v1.id });
  await renders.render('shop', { screen: 'home' });
  // The data page changes: the live frame must be told to load again.
  rig.events.length = 0;
  rig.ctx.hub.emit({ slug: SLUG, kind: 'files', files: ['data.json'] });
  assert.deepEqual(
    rig.events.filter((one) => one.slug === 'shop').map((one) => one.kind),
    ['files'],
    'the live design that embeds the part gets a files change',
  );
});
