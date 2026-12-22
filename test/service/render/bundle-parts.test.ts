// Embedded data parts in the bundler (documentation/specs/phase-4-data-technical.md AD-D18), with a fake provider:
// the `<picture>` shape and escaping, refs checked before anything is read, the per-bundle cap and one draw per part,
// the quiet picture for every failure, the byte and time caps, one level only, and the render cache keyed by each
// embedded page's revision (a page that changes while the design renders is never served stale).
//
// Mutations that must turn these red (each run for WP-D7): drop the `DATA_PART_REF_PATTERN` check in `embedPart`;
// make the cap `>` instead of `>=`; drop the `drawn` memo; drop `embeds` from `keyOf`; drop `validateEmbeds` on a hit.

import assert from 'node:assert/strict';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import {
  bundleDocument,
  createLiveFileSource,
  PART_GONE,
  PART_LINK_UNREADABLE,
  PART_SVG_BUNDLE_BYTES_MAX,
  PART_SVG_BYTES_MAX,
  PART_TOO_BIG,
  PART_TOO_SLOW,
  registerPartPictures,
  type EmbeddedPage,
  type PartPictures,
  type PartSize,
  type PartSvgs,
} from '../../../src/service/bundle.ts';
import { createRenderService } from '../../../src/service/render-cache.ts';
import { createEmbedMap } from '../../../src/service/design-index.ts';
import { createVersionsService } from '../../../src/service/versions.ts';
import { DATA_EMBEDS_PER_DOC_MAX } from '../../../src/shared/limits.ts';
import { samePath } from '../../../src/service/paths.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { canvasDesign, pageDesign } from './harness.ts';

type Fake = PartPictures & { pages: number; draws: string[]; rev: string; svg: (part: string, size: PartSize) => PartSvgs; pageImpl?: (slug: string) => Promise<EmbeddedPage> };

const svgOf = (text: string): string => `<svg xmlns="http://www.w3.org/2000/svg"><text>${text}</text></svg>`;

const fakeProvider = (t: TestContext, root: string): Fake => {
  const fake: Fake = {
    pages: 0,
    draws: [],
    rev: 'r1',
    svg: (part, size) => ({ light: svgOf(`light ${part} ${size.width}x${size.height}`), dark: svgOf(`dark ${part}`) }),
    claims: (designDir) => samePath(path.dirname(designDir), root),
    message: (sentence) => ({ light: svgOf(`msg ${sentence}`), dark: svgOf(`msg ${sentence}`) }),
    async page(slug) {
      fake.pages += 1;
      if (fake.pageImpl) return fake.pageImpl(slug);
      const rev = fake.rev;
      return {
        rev,
        draw: async (part, size) => {
          fake.draws.push(`${slug}#${part}@${size.width}x${size.height}`);
          return fake.svg(part, size);
        },
      };
    },
  };
  t.after(registerPartPictures(fake));
  return fake;
};

const decodeAll = (html: string): string[] => [...html.matchAll(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/g)].map((m) => Buffer.from(m[1] ?? '', 'base64').toString('utf8'));

const bundle = async (root: string, partsTimeMs?: number) => {
  const tmpDir = path.join(root, 'shop');
  return bundleDocument(createLiveFileSource(tmpDir), 'index.html', { mode: 'export', ...(partsTimeMs === undefined ? {} : { partsTimeMs }) });
};

test('bundle parts: an embed becomes a picture of two SVG data URLs, the agent attributes kept, the ref recorded', async (t) => {
  const tmp = await useTmpRoot(t);
  const fake = fakeProvider(t, tmp.root);
  await tmp.writeDesign('shop', pageDesign({ 'index.html': '<body><img class="card" data-dc-part="sales#revenue" width="300" height="200" alt="Revenue &amp; more"></body>' }));
  const result = await bundle(tmp.root);
  assert.match(result.html, /<picture data-dc-part="sales#revenue"><source media="\(prefers-color-scheme: dark\)" srcset="data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+"><img class="card" src="data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+" width="300" height="200" alt="Revenue &amp; more"><\/picture>/);
  assert.deepEqual(decodeAll(result.html), [svgOf('dark revenue'), svgOf('light revenue 300x200')]);
  assert.deepEqual(result.parts, [{ slug: 'sales', rev: 'r1' }]);
  assert.equal(fake.pages, 1);
});

test('bundle parts: hostile refs are refused before anything is read, as a quiet picture with no ref', async (t) => {
  const tmp = await useTmpRoot(t);
  const fake = fakeProvider(t, tmp.root);
  const refs = ['../sales#revenue', 'sales#../revenue', 'sales/../x#revenue', 'C:\\\\x#revenue', '\\\\\\\\server\\\\x#y', 'sales#Revenue', 'Sales#revenue', 'sales', '#revenue', 'sales#', 'sales#rev\u0000', `sales#${'a'.repeat(100_000)}`, 'sales#rev enue', 'dc-part:sales#revenue', 'sales#revenue#x', 'sales&#35;revenue', ''];
  const html = `<body>${refs.map((ref) => `<img data-dc-part="${ref}">`).join('')}<img data-dc-part></body>`;
  await tmp.writeDesign('shop', pageDesign({ 'index.html': html }));
  const result = await bundle(tmp.root);
  assert.equal(fake.pages, 0, 'no page is read for a ref that is not one');
  assert.deepEqual(result.parts, []);
  const pictures = result.html.match(/<picture/g) ?? [];
  assert.equal(pictures.length, refs.length + 1);
  assert.doesNotMatch(result.html, /<picture data-dc-part/);
  for (const svg of decodeAll(result.html)) assert.equal(svg, svgOf(`msg ${PART_LINK_UNREADABLE}`));
  assert.ok(result.html.includes(`alt="${PART_LINK_UNREADABLE.replace(/'/g, '&#39;')}"`));
});

test('bundle parts: 500 embeds of one part read the page once, draw once, picture the first 20 and leave the rest as authored', async (t) => {
  const tmp = await useTmpRoot(t);
  const fake = fakeProvider(t, tmp.root);
  const tags = Array.from({ length: 500 }, (_, i) => `<img data-dc-part="sales#revenue" alt="n${i}">`).join('');
  await tmp.writeDesign('shop', pageDesign({ 'index.html': `<body>${tags}</body>` }));
  const result = await bundle(tmp.root);
  assert.equal(fake.pages, 1);
  assert.deepEqual(fake.draws, ['sales#revenue@600x320']);
  assert.equal((result.html.match(/<picture/g) ?? []).length, DATA_EMBEDS_PER_DOC_MAX);
  assert.equal((result.html.match(/<img data-dc-part="sales#revenue" alt="n\d+">/g) ?? []).length, 500 - DATA_EMBEDS_PER_DOC_MAX);
  assert.ok(result.html.includes('<img data-dc-part="sales#revenue" alt="n20">'), 'the 21st is left as authored');
  assert.ok(result.warnings.some((one) => one.code === 'too-many-parts'));
});

test('bundle parts: sizes are clamped to 40..2000, missing ones are 600 by 320, each size drawn once', async (t) => {
  const tmp = await useTmpRoot(t);
  const fake = fakeProvider(t, tmp.root);
  const html = '<img data-dc-part="sales#a" width="99999" height="1"><img data-dc-part="sales#a" width="-5" height="abc"><img data-dc-part="sales#a" width="2000" height="1">';
  await tmp.writeDesign('shop', pageDesign({ 'index.html': html }));
  const result = await bundle(tmp.root);
  assert.deepEqual(fake.draws, ['sales#a@2000x40', 'sales#a@600x320']);
  assert.match(result.html, /width="2000" height="40"/);
});

test('bundle parts: no provider for the folder leaves every embed byte for byte', async (t) => {
  const tmp = await useTmpRoot(t);
  const html = '<body><img data-dc-part="sales#revenue" width="300"></body>';
  await tmp.writeDesign('shop', pageDesign({ 'index.html': html }));
  const result = await bundle(tmp.root);
  assert.equal(result.html, html);
  assert.deepEqual(result.parts, []);
});

test('bundle parts: a failing page, a slow page and an oversized picture are quiet pictures; failures are not settled', async (t) => {
  const tmp = await useTmpRoot(t);
  const fake = fakeProvider(t, tmp.root);
  await tmp.writeDesign('shop', pageDesign({ 'index.html': '<img data-dc-part="broken#a"><img data-dc-part="big#a"><img data-dc-part="ok#a"><img data-dc-part="slow#a"><img data-dc-part="after#a">' }));
  fake.pageImpl = async (slug) => {
    if (slug === 'broken') throw new Error('disk on fire');
    if (slug === 'slow') return new Promise<EmbeddedPage>(() => undefined);
    return { rev: `rev-${slug}`, draw: async (part) => (slug === 'big' ? { light: svgOf('x'.repeat(PART_SVG_BYTES_MAX)), dark: svgOf('d') } : fake.svg(part, { width: 1, height: 1 })) };
  };
  // Long enough for the quick pages on a busy machine; the slow one never answers, so the test waits the whole cap.
  const result = await bundle(tmp.root, 1500);
  const svgs = decodeAll(result.html);
  assert.ok(svgs.includes(svgOf(`msg ${PART_GONE}`)));
  assert.ok(svgs.includes(svgOf(`msg ${PART_TOO_SLOW}`)));
  assert.ok(svgs.includes(svgOf(`msg ${PART_TOO_BIG}`)));
  assert.ok(svgs.includes(svgOf('light a 1x1')));
  const revs = new Map(result.parts.map((one) => [one.slug, one.rev]));
  assert.equal(revs.get('broken'), '');
  assert.equal(revs.get('slow'), '');
  assert.equal(revs.get('big'), 'rev-big');
  assert.equal(revs.get('ok'), 'rev-ok');
  // The time is the whole bundle's: once spent, every later part is quiet too, so no page holds a render for long.
  assert.equal(revs.get('after'), '');
  assert.equal(svgs.filter((one) => one === svgOf(`msg ${PART_TOO_SLOW}`)).length, 4);
});

test('bundle parts: one level only: a picture is never bundled again, and an embed in an iframe counts towards the cap', async (t) => {
  const tmp = await useTmpRoot(t);
  const fake = fakeProvider(t, tmp.root);
  // The picture's own text names another embed: it stays inside the base64 SVG.
  fake.svg = () => ({ light: svgOf('<img data-dc-part="other#x">'), dark: svgOf('</picture><script>alert(1)</script>') });
  const inner = Array.from({ length: 15 }, () => '<img data-dc-part="sales#b">').join('');
  await tmp.writeDesign('shop', pageDesign({ 'index.html': `${Array.from({ length: 15 }, () => '<img data-dc-part="sales#a">').join('')}<iframe src="inner.html"></iframe>`, 'inner.html': inner }));
  const result = await bundle(tmp.root);
  assert.equal(fake.pages, 1);
  assert.deepEqual(fake.draws.sort(), ['sales#a@600x320', 'sales#b@600x320']);
  assert.doesNotMatch(result.html, /other#x|<script/);
  const frame = /src="data:text\/html;charset=utf-8,([^"]*)"/.exec(result.html);
  const innerHtml = decodeURIComponent(frame?.[1] ?? '');
  assert.equal((innerHtml.match(/<picture/g) ?? []).length, DATA_EMBEDS_PER_DOC_MAX - 15);
  assert.equal((innerHtml.match(/<img data-dc-part="sales#b">/g) ?? []).length, 15 - (DATA_EMBEDS_PER_DOC_MAX - 15));
});

test('render cache: the key holds each embedded page revision, a changed page is drawn again, and a page that changes mid-render is never served', async (t) => {
  const tmp = await useTmpRoot(t);
  const fake = fakeProvider(t, tmp.root);
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const versions = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 30 });
  const embeds = createEmbedMap();
  const renders = createRenderService({ store: ctx.store, hub: ctx.hub, onDispose: ctx.onDispose, versions, embeds });
  await tmp.writeDesign('shop', canvasDesign({ 'screens/home.html': '<body><img data-dc-part="sales#revenue"></body>' }));

  const first = await renders.render('shop', { screen: 'home' });
  const again = await renders.render('shop', { screen: 'home' });
  assert.equal(again.key, first.key, 'nothing changed: a cache hit');
  assert.deepEqual(embeds.embedders('sales'), [{ slug: 'shop', files: ['screens/home.html'] }]);

  fake.rev = 'r2';
  const changed = await renders.render('shop', { screen: 'home' });
  assert.notEqual(changed.key, first.key, 'a new page revision is a new key');
  assert.throws(() => renders.chunk(first.key, 0), /no longer in the cache/);

  // The page changes while the picture is drawn: the render keeps the revision it started with, so the next one draws again.
  const draws = fake.draws.length;
  fake.svg = (part, size) => {
    fake.rev = 'r3';
    return { light: svgOf(`light ${part} ${size.width}`), dark: svgOf('d') };
  };
  // A change event drops the cached document, as the watcher's would.
  ctx.hub.emit({ slug: 'shop', kind: 'files', files: ['screens/home.html'] });
  const during = await renders.render('shop', { screen: 'home' });
  const after = await renders.render('shop', { screen: 'home' });
  assert.notEqual(after.key, during.key, 'drawn at r2 while the page moved to r3: not served again');
  assert.equal(fake.draws.length, draws + 2);
});

test('bundle parts: every use of one picture counts towards the 8 MB budget, since each is inlined again', async (t) => {
  const tmp = await useTmpRoot(t);
  const fake = fakeProvider(t, tmp.root);
  // Light near the per-picture cap, a tiny dark one: about 512 KB a use, so 16 uses fit in 8 MB and the rest do not.
  const near = svgOf('x'.repeat(PART_SVG_BYTES_MAX - 100));
  fake.svg = () => ({ light: near, dark: svgOf('d') });
  await tmp.writeDesign('shop', pageDesign({ 'index.html': '<img data-dc-part="sales#a">'.repeat(DATA_EMBEDS_PER_DOC_MAX) }));
  const result = await bundle(tmp.root);
  const svgs = decodeAll(result.html);
  const pictured = svgs.filter((one) => one === near).length;
  assert.equal(pictured, Math.floor(PART_SVG_BUNDLE_BYTES_MAX / (Buffer.byteLength(near) + Buffer.byteLength(svgOf('d')))));
  assert.ok(pictured < DATA_EMBEDS_PER_DOC_MAX);
  assert.equal(svgs.filter((one) => one === svgOf(`msg ${PART_TOO_BIG}`)).length, (DATA_EMBEDS_PER_DOC_MAX - pictured) * 2);
  assert.ok(result.html.length < PART_SVG_BUNDLE_BYTES_MAX * 1.4, 'the document stays near the budget (base64 adds a third)');
  assert.equal(fake.draws.length, 1, 'drawn once');
});
