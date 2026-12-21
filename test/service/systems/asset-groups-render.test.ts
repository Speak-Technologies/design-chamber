// Phase 4 S1, S5 on the board and the living page: asset groups with their tiles, videos that play muted on the board
// within its budget and show a still (never a video element) on the living page, PDFs as our own card, the cover, and
// a system with only logos keeping the board it had before groups existed.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { SystemAssetGroup, SystemDetail } from '../../../src/shared/types.ts';
import { SYSTEM_BOARD_VIDEO_BYTES_MAX, SYSTEM_DOCUMENT_MAX_BYTES, SYSTEM_FILES_MAX } from '../../../src/shared/limits.ts';
import { clearPdfPageCache, pdfPagesOf } from '../../../src/service/systems/asset-groups.ts';
import type { FileSource } from '../../../src/service/bundle.ts';
import { buildBoardHtml, VIDEO_OVER_BUDGET_SENTENCE } from '../../../src/service/systems/board-html.ts';
import { assetStillKey, buildLivingPage, VIDEO_NO_STILL_SENTENCE } from '../../../src/service/systems/living-html.ts';
import { planVideoStills, VIDEO_STILL_SIZE } from '../../../src/service/systems/living-examples.ts';
import { scanLivingPage } from '../../../src/service/systems/living-safe.ts';
import { boardVideosOf, showsAssetGroups } from '../../../src/service/systems/specimen-html.ts';
import { boardFixture } from './board-fixture.ts';

const MB = 1024 * 1024;
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom', 'latin1'), Buffer.from([0, 0, 2, 0]), Buffer.from('isomiso2', 'latin1'), Buffer.alloc(64, 3)]);

const groups = (): SystemAssetGroup[] => [
  {
    id: 'shots',
    name: 'Product <b>shots</b>',
    tile: 'l',
    virtual: false,
    items: [
      { file: 'assets/media/shot.png', kind: 'picture', bytes: 70_000, pages: null },
      { file: 'assets/media/launch.mp4', kind: 'video', bytes: 20 * MB, pages: null },
      { file: 'assets/media/teaser.mp4', kind: 'video', bytes: 20 * MB, pages: null },
    ],
  },
  { id: 'guides', name: 'Guides', tile: 's', virtual: false, items: [{ file: 'assets/media/guide.pdf', kind: 'pdf', bytes: 400_000, pages: 12 }] },
  { id: 'empty', name: 'Empty', tile: 'm', virtual: false, items: [] },
];

const withGroups = (): SystemDetail => ({ ...boardFixture(), assetGroups: groups() });

test('the board: each group under its name (escaped) with its tile size; pictures, videos and PDFs; empty groups left out', () => {
  const html = buildBoardHtml(withGroups(), { scheme: 'light' });
  assert.match(html, /<h3>Product &lt;b&gt;shots&lt;\/b&gt;<\/h3><div class="dc-grid dc-assets dc-tile-l">/);
  assert.match(html, /<div class="dc-grid dc-assets dc-tile-s">/);
  assert.doesNotMatch(html, /<h3>Empty<\/h3>/);
  assert.match(html, /<img class="dc-logo dc-asset-picture" src="assets\/media\/shot.png"/);
  assert.match(html, /<video class="dc-video" src="assets\/media\/launch.mp4" muted loop playsinline controls preload="metadata"><\/video>/);
  assert.match(html, /PDF, 12 pages/);
  assert.ok(!html.includes('<b>shots</b>'));
});

test(`the board plays videos up to ${SYSTEM_BOARD_VIDEO_BYTES_MAX / MB} MB together, in group order; past that, a sentence`, () => {
  const detail = withGroups();
  assert.deepEqual([...boardVideosOf(detail)], ['assets/media/launch.mp4']);
  const html = buildBoardHtml(detail, { scheme: 'light' });
  assert.ok(!html.includes('src="assets/media/teaser.mp4"'));
  assert.ok(html.includes(VIDEO_OVER_BUDGET_SENTENCE));
  // The board script starts them muted, and leaves them still under reduced motion.
  assert.match(html, /prefers-reduced-motion: reduce/);
  assert.match(html, /videos\[v\]\.muted = true/);
});

test('a video or picture the service could not use is never named on the board', () => {
  const html = buildBoardHtml(withGroups(), { scheme: 'light', unusable: new Set(['assets/media/launch.mp4', 'assets/media/shot.png']) });
  assert.ok(!html.includes('src="assets/media/launch.mp4"'));
  assert.ok(!html.includes('src="assets/media/shot.png"'));
});

test('a system with only its logos keeps the plain Logos grid it had before groups', () => {
  const detail = boardFixture();
  assert.equal(showsAssetGroups(detail), false);
  const html = buildBoardHtml(detail, { scheme: 'light' });
  assert.equal(html.includes('class="dc-grid dc-assets'), false);
  assert.match(html, /<h3>Logos<\/h3><div class="dc-grid">/);
  assert.equal(buildBoardHtml({ ...detail, assetGroups: undefined }, { scheme: 'light' }), html);
});

const living = (detail: SystemDetail, examples = {}) =>
  buildLivingPage(detail, { revision: 3, generatedAt: '2026-11-19T10:00:00.000Z', coverage: detail.coverage, redact: [], examples, unusable: new Set(detail.logos.map((logo) => logo.file)) }).html;

test('the living page: no video element ever; a still when one was made, else a sentence; it stays inside the allowlist', () => {
  const detail = { ...withGroups(), logos: [] };
  const unusable = new Set(['assets/media/shot.png']);
  const without = buildLivingPage(detail, { revision: 3, generatedAt: '2026-11-19T10:00:00.000Z', coverage: detail.coverage, redact: [], unusable }).html;
  assert.ok(!/<video/i.test(without));
  assert.ok(without.includes(VIDEO_NO_STILL_SENTENCE));
  assert.deepEqual(scanLivingPage(without).reasons, []);
  const png = { base64: 'iVBORw0KGgo=', width: 640, height: 360 };
  const still = buildLivingPage(detail, { revision: 3, generatedAt: '2026-11-19T10:00:00.000Z', coverage: detail.coverage, redact: [], unusable, examples: { [assetStillKey('assets/media/launch.mp4')]: [{ scheme: 'light', png, reason: null }] } }).html;
  assert.match(still, /<img src="data:image\/png;base64,iVBORw0KGgo=" alt="launch.mp4, first frame" width="640" height="360">/);
  assert.ok(!/<video/i.test(still));
  assert.deepEqual(scanLivingPage(still).reasons, []);
});

test('the cover: plates as classes from checked colours only, the logo only when the page shows it, and the description', () => {
  const base = boardFixture();
  const detail: SystemDetail = {
    ...base,
    cover: {
      name: base.name,
      description: 'A calm system for forms.',
      plates: [
        { name: '--accent', value: '#2456d6' },
        { name: '--evil', value: 'red; } body { display: none' },
        { name: 'not-a-token', value: '#000000' },
      ],
      logo: 'assets/logos/elsewhere.svg',
      updated: base.updated,
    },
  };
  const html = living(detail);
  assert.match(html, /\.lp-s\d+ \{ background: #2456d6; \}/);
  assert.ok(!html.includes('display: none'));
  assert.ok(!html.includes('not-a-token'));
  assert.ok(!html.includes('elsewhere.svg'), 'a logo the page does not list is never pictured');
  assert.ok(html.includes('A calm system for forms.'));
  assert.deepEqual(scanLivingPage(html).reasons.filter((reason) => reason !== 'a picture that is not embedded'), []);
});

const sourceOf = (files: Record<string, Buffer>): FileSource => ({
  root: '/tmp/_systems/acme',
  read: async (rel) => (Object.hasOwn(files, rel) ? { bytes: files[rel] as Buffer, size: (files[rel] as Buffer).length, mtimeMs: 0 } : null),
});

test('video stills: one per playable video, drawn offline from the inlined file, keyed by its bytes; a fake video gets none', async () => {
  const detail = withGroups();
  const shots = await planVideoStills(detail, sourceOf({ 'assets/media/launch.mp4': MP4, 'assets/media/teaser.mp4': MP4 }));
  assert.equal(shots.length, 1, 'the second video is past the board budget');
  const [shot] = shots;
  assert.equal(shot?.component, 'asset:assets/media/launch.mp4');
  assert.deepEqual(shot?.size, VIDEO_STILL_SIZE);
  assert.match(shot?.html ?? '', /<video src="data:video\/mp4;base64,[A-Za-z0-9+/=]+" muted preload="auto"><\/video>/);
  assert.ok(!/autoplay|<script/i.test(shot?.html ?? ''));
  const again = await planVideoStills(detail, sourceOf({ 'assets/media/launch.mp4': MP4 }));
  assert.equal(again[0]?.key, shot?.key, 'the same bytes give the same picture key');
  assert.deepEqual(await planVideoStills(detail, sourceOf({ 'assets/media/launch.mp4': Buffer.from('not a video at all') })), []);
  assert.deepEqual(await planVideoStills(boardFixture(), sourceOf({})), []);
});

test('PDF page counts: read once per content key, counted again when the key changes, null past the cap or unreadable', async () => {
  clearPdfPageCache();
  const pdf = (pages: number): Buffer => Buffer.from(`%PDF-1.7\n${Array.from({ length: pages }, (_, n) => `${n + 3} 0 obj << /Type /Page >> endobj`).join('\n')}\n%%EOF\n`, 'latin1');
  let reads = 0;
  let content = pdf(3);
  const read = async (): Promise<Buffer> => {
    reads += 1;
    return content;
  };
  const rels = [{ rel: 'assets/media/guide.pdf', bytes: 100 }, { rel: 'assets/logos/not-media.pdf', bytes: 100 }];
  assert.deepEqual(await pdfPagesOf(rels, () => 'k1', read), { 'assets/media/guide.pdf': 3 });
  assert.deepEqual(await pdfPagesOf(rels, () => 'k1', read), { 'assets/media/guide.pdf': 3 });
  assert.equal(reads, 1, 'an unchanged key is never read again');
  content = pdf(5);
  assert.deepEqual(await pdfPagesOf(rels, () => 'k2', read), { 'assets/media/guide.pdf': 5 });
  assert.equal(reads, 2);
  assert.deepEqual(await pdfPagesOf([{ rel: 'assets/media/huge.pdf', bytes: SYSTEM_DOCUMENT_MAX_BYTES + 1 }], () => undefined, read), { 'assets/media/huge.pdf': null });
  assert.equal(reads, 2, 'a file past the cap is never opened');
  assert.deepEqual(await pdfPagesOf(rels, () => undefined, async () => { throw new Error('gone'); }), { 'assets/media/guide.pdf': null });
});

test('KI-135: a system with 300 PDFs reads each once; the second pass reads none, and a read entry is kept as recent', async () => {
  clearPdfPageCache();
  const pdf = Buffer.from('%PDF-1.7\n3 0 obj << /Type /Page >> endobj\n%%EOF\n', 'latin1');
  let reads = 0;
  const read = async (): Promise<Buffer> => {
    reads += 1;
    return pdf;
  };
  const rels = Array.from({ length: 300 }, (_, n) => ({ rel: `assets/media/doc-${n}.pdf`, bytes: pdf.length }));
  const keyOf = (rel: string): string => `key:${rel}`;
  const first = await pdfPagesOf(rels, keyOf, read);
  assert.equal(Object.keys(first).length, 300);
  assert.equal(reads, 300);
  await pdfPagesOf(rels, keyOf, read);
  assert.equal(reads, 300, 'the second pass reads no PDF again');
  // At the cap, the entry read most recently is kept and the one read longest ago goes first.
  clearPdfPageCache();
  reads = 0;
  const full = Array.from({ length: SYSTEM_FILES_MAX }, (_, n) => ({ rel: `assets/media/f-${n}.pdf`, bytes: pdf.length }));
  await pdfPagesOf(full, keyOf, read);
  const [oldest] = full;
  assert.ok(oldest !== undefined);
  await pdfPagesOf([oldest], keyOf, read); // read from the cache: now the most recent
  await pdfPagesOf([{ rel: 'assets/media/new.pdf', bytes: pdf.length }], keyOf, read); // one more: the cap drops one
  reads = 0;
  await pdfPagesOf([oldest], keyOf, read);
  assert.equal(reads, 0, 'the entry read again was not the one dropped');
  await pdfPagesOf([full[1] ?? oldest], keyOf, read);
  assert.equal(reads, 1, 'the one read longest ago was dropped');
});
