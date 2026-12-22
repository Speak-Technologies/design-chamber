// Embedded parts with the real data page reading (documentation/specs/phase-4-data-technical.md AD-D18, §17): the
// bundler replaces `img[data-dc-part]` with a picture whose SVG holds only drawn labels (no summary, no values that are
// not drawn); hostile titles and values stay text; a gone part, a gone page, another design's slug and an unreadable
// data.json are the quiet sentence; a data change is a new revision, and reaches the embedding design as a `files`
// change through the embed relay.
//
// Mutations that must turn these red (each run for WP-D7): drop `drawnOnly` in `createPartPictures`; drop a dataset's
// key from `pageRevision`; let `locate` answer any folder (no `assertDataPage`); drop the `isDesign` check in
// `relayEmbedChanges`.

import assert from 'node:assert/strict';
import { realpath, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { bundleDocument, createLiveFileSource, PART_GONE } from '../../../src/service/bundle.ts';
import { createEmbedMap, relayEmbedChanges } from '../../../src/service/design-index.ts';
import { createRenderService } from '../../../src/service/render-cache.ts';
import { createVersionsService } from '../../../src/service/versions.ts';
import { createPartPictures, TEXT_PART_PICTURE } from '../../../src/service/data/part-picture.ts';
import { canvasDesign, pageDesign } from '../render/harness.ts';
import { definitionWith, serveData, SLUG } from './data-fixtures.ts';

const pictures = (html: string): string[] => [...html.matchAll(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/g)].map((m) => Buffer.from(m[1] ?? '', 'base64').toString('utf8'));

const bundleOf = async (root: string, slug: string, entry = 'index.html') => bundleDocument(createLiveFileSource(path.join(root, slug)), entry, { mode: 'export' });

test('embed: a part is a picture of what is drawn only: its title and bars, never its summary or an undrawn value', async (t) => {
  const rig = await serveData(t);
  await rig.tmp.writeDesign('shop', pageDesign({ 'index.html': `<body><img data-dc-part="${SLUG}#by-region" width="500" height="300" alt="By region"></body>` }));
  const result = await bundleOf(rig.tmp.root, 'shop');
  const [dark, light] = pictures(result.html);
  assert.ok(dark !== undefined && light !== undefined);
  for (const svg of [dark, light]) {
    assert.match(svg, /^<svg /);
    assert.match(svg, /By region/);
    assert.match(svg, /EU/);
    assert.doesNotMatch(svg, /Revenue by region/, 'the summary is not drawn, so it is not in the picture');
    assert.doesNotMatch(svg, /2024/, 'the month column is not drawn');
    assert.match(svg, /<desc><\/desc>/);
    assert.doesNotMatch(svg, /<script|<foreignObject|href|on[a-z]+=|style=/i);
  }
  assert.equal(result.parts.length, 1);
  assert.equal(result.parts[0]?.slug, SLUG);
  assert.match(result.parts[0]?.rev ?? '', /^[0-9a-f]{64}$/);
  assert.match(result.html, new RegExp(`<picture data-dc-part="${SLUG}#by-region">`));
});

test('embed: hostile titles and values stay text: no markup, no control or bidi character, the document intact', async (t) => {
  const hostile = 'A‮B</svg></script><script>x</script>&amp;<b>\u0000⁦🙂';
  const definition = definitionWith();
  definition.parts = definition.parts.map((part) => ({ ...part, title: hostile }));
  // A NUL makes a file "not text", so the values carry everything else.
  const value = hostile.replace('\u0000', '');
  const csv = `region,month,revenue\n"${value.replace(/"/g, '""')}",2024-01-01,100\n"${'Z'.repeat(9_000)}",2024-02-01,150\n`;
  const rig = await serveData(t, { definition, files: { 'sources/sales.csv': csv } });
  await rig.tmp.writeDesign('shop', pageDesign({ 'index.html': `<body><p>before</p><img data-dc-part="${SLUG}#by-region"><img data-dc-part="${SLUG}#rows"><img data-dc-part="${SLUG}#revenue"><p>after</p></body>` }));
  const result = await bundleOf(rig.tmp.root, 'shop');
  assert.match(result.html, /^<body><p>before<\/p><picture /);
  assert.match(result.html, /<p>after<\/p><\/body>$/);
  assert.doesNotMatch(result.html, /<script|<\/svg|\u0000/);
  const svgs = pictures(result.html);
  assert.equal(svgs.length, 6);
  for (const svg of svgs) {
    assert.doesNotMatch(svg, /<script|<b>|<\/script/);
    assert.doesNotMatch(svg, /[\u0000-\u0008\u000b\u000c\u000e-\u001f‪-‮⁦-⁩]/);
    assert.equal((svg.match(/<svg /g) ?? []).length, 1);
    assert.equal((svg.match(/<\/svg>/g) ?? []).length, 1);
    assert.ok(Buffer.byteLength(svg) < 512 * 1024);
  }
  // The values were drawn (escaped, the long one cut), not a sentence instead of them.
  assert.ok(svgs.some((svg) => /<text[^>]*>[^<]*ZZZZ[^<]*…<\/text>/.test(svg) || /ZZZZ/.test(svg)));
  assert.ok(svgs.some((svg) => (svg.match(/&lt;\/script&gt;/g) ?? []).length >= 4), "the hostile value is drawn as text beside the title (three times)");
});

test('embed: a gone part, a gone page, a text part, another design and an unreadable data.json are the quiet sentence', async (t) => {
  const definition = definitionWith();
  definition.parts.push({ id: 'note', kind: 'text', title: 'Note', text: 'Hello' } as unknown as (typeof definition.parts)[number]);
  const rig = await serveData(t, { definition });
  await rig.tmp.writeDesign('other', pageDesign());
  await rig.tmp.writeDesign('broken', { 'artifact.json': { schema: 'design-chamber/artifact@1', type: 'data', title: 'Broken' }, 'data.json': '{ not json' });
  await rig.tmp.writeDesign('shop', pageDesign({ 'index.html': `<img data-dc-part="${SLUG}#nope"><img data-dc-part="missing#a"><img data-dc-part="other#a"><img data-dc-part="broken#a"><img data-dc-part="${SLUG}#note">` }));
  const result = await bundleOf(rig.tmp.root, 'shop');
  const svgs = pictures(result.html);
  assert.equal(svgs.length, 10);
  for (const svg of svgs.slice(0, 8)) assert.match(svg, /This part isn(&#39;|&#x27;|')t there any more\./);
  for (const svg of svgs.slice(8)) assert.match(svg, /A text part has no picture/);
  assert.ok(PART_GONE.length > 0 && TEXT_PART_PICTURE.length > 0);
  // Nothing was read beyond the data guard for a folder that is not a data page: its picture never names its files.
  assert.doesNotMatch(svgs.join(''), /hello|Artifact/);
});

test('embed: a data change is a new revision, a new picture and a files change for the design that embeds it', async (t) => {
  const rig = await serveData(t);
  const versions = createVersionsService({ store: rig.ctx.store, hub: rig.ctx.hub, log: rig.ctx.log, onDispose: rig.ctx.onDispose, quietMs: 30 });
  const embeds = createEmbedMap();
  t.after(relayEmbedChanges({ hub: rig.ctx.hub, map: embeds, isDesign: (slug) => slug === 'shop' }));
  const renders = createRenderService({ store: rig.ctx.store, hub: rig.ctx.hub, onDispose: rig.ctx.onDispose, versions, embeds });
  await rig.tmp.writeDesign('shop', canvasDesign({ 'screens/home.html': `<body><img data-dc-part="${SLUG}#revenue"></body>` }));

  const before = await renders.render('shop', { screen: 'home' });
  let doc = '';
  for (let n = 0; n < before.chunks; n += 1) doc += renders.chunk(before.key, n);
  assert.match(pictures(doc).join(''), /700/);

  // The source grows (size and time change): a hit is refused, the picture is drawn again.
  await writeFile(path.join(rig.dir, 'sources', 'sales.csv'), 'region,month,revenue\nEU,2024-01-01,1000\n');
  rig.events.length = 0;
  rig.ctx.hub.emit({ slug: SLUG, kind: 'files', files: ['sources/sales.csv'] });
  assert.deepEqual(
    rig.events.filter((one) => one.slug === 'shop').map((one) => [one.kind, one.files, one.origin]),
    [['files', ['screens/home.html'], 'user']],
  );
  const after = await renders.render('shop', { screen: 'home' });
  assert.notEqual(after.key, before.key);
  doc = '';
  for (let n = 0; n < after.chunks; n += 1) doc += renders.chunk(after.key, n);
  assert.match(pictures(doc).join(''), /1,000|1000/);
});

test('embed: the provider serves design folders directly in the root, a root under a link included, and nothing else', async (t) => {
  const rig = await serveData(t);
  const link = `${rig.tmp.root}-link`;
  await symlink(rig.tmp.root, link, process.platform === 'win32' ? 'junction' : 'dir');
  t.after(() => rm(link, { force: true }));
  const provider = createPartPictures({
    root: () => link,
    locate: async () => null,
    read: async () => {
      throw new Error('never read');
    },
    input: async () => {
      throw new Error('never read');
    },
    engine: () => {
      throw new Error('never read');
    },
  });
  const real = await realpath(rig.tmp.root);
  assert.equal(provider.claims(path.join(real, 'shop')), true, 'a real path under the linked root');
  assert.equal(provider.claims(path.join(link, 'shop')), true, 'the path as written');
  assert.equal(provider.claims(path.join(real, '_systems', 'acme')), false, 'a system folder');
  assert.equal(provider.claims(path.join(real, 'shop', 'nested')), false, 'deeper than a design');
  assert.equal(provider.claims(path.dirname(real)), false, 'outside the root');
  const gone = await provider.page('../etc');
  assert.equal(gone.rev, 'gone');
});
