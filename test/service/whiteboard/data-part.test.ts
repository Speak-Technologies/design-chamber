// A data part on a whiteboard, on the service's side, with the real data page reading (phase-4-data-technical AD-D18):
// the thumbnail and the check picture draw the part as it is now and carry only what it draws; a part or page that is
// gone is one sentence and a finding; and no ref reaches a folder outside the designs root or an item of another type.
//
// Mutations that must turn these red (each run for WP-D7): drop `drawnOnly` in `createPartPictures`; drop the
// `partTargetOf` check in `missingParts`; follow a linked folder (`isRealFolder`); drop the count or byte bound in
// `drawBoardParts`; do not pass `exact`, or leave it out of the memo's key.

import assert from 'node:assert/strict';
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { BOARD_PART_GONE, BOARD_PART_TOO_BIG, BOARD_PART_TOO_MANY, BOARD_PART_TOO_SLOW, BOARD_PARTS_DRAWN_MAX } from '../../../src/shared/board/data-part.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import { lightLook } from '../../../src/shared/board/scene/look.ts';
import type { BoardItem } from '../../../src/shared/board/schema.ts';
import { partPicturesFor, registerPartPictures, type PartPictures } from '../../../src/service/bundle.ts';
import { createWhiteboardCheck } from '../../../src/service/whiteboard/check.ts';
import { createBoardRender } from '../../../src/service/whiteboard/render.ts';
import { drawBoardParts, withBoardParts } from '../../../src/service/whiteboard/parts.ts';
import { drawPage } from '../../../src/service/whiteboard/export/sheets.ts';
import { LOOKS } from '../../shared/board/check-rules-fixtures.ts';
import { definitionWith, serveData, SLUG as SALES } from '../data/data-fixtures.ts';
import { pageDesign } from '../render/harness.ts';
import { FONTS_DIR } from './board-fixtures.ts';

const SIGNAL = new AbortController().signal;
const ARTIFACT = { schema: 'design-chamber/artifact@1', type: 'whiteboard', title: 'Ideas' };
const part = (id: string, ref: string, x = 0, more: Record<string, unknown> = {}) => ({ id, type: 'data-part', x, y: 0, w: 480, h: 320, ref, ...more });
const boardOf = (...items: unknown[]) => ({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'One', items }] });
const adapter = () => createWhiteboardCheck({ looks: LOOKS, fontsDir: FONTS_DIR });
const pictures = (html: string): string[] => [...html.matchAll(/href="data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)"/g)].map((m) => Buffer.from(m[1] ?? '', 'base64').toString('utf8'));
/** The board's own words in the document (a sentence may be on two lines). */
const words = (html: string): string => [...html.matchAll(/<text[^>]*>(.*?)<\/text>/g)].map((m) => (m[1] ?? '').replace(/<[^>]+>/g, '')).join(' ');

test('thumbnail: the part is drawn as it is now, with its age, and nothing it does not draw is in the picture', async (t) => {
  const rig = await serveData(t);
  const dir = await rig.tmp.writeDesign('ideas', { 'artifact.json': ARTIFACT, 'board.json': boardOf(part('dp_1', `${SALES}#by-region`)) });
  const wb = adapter();
  const render = createBoardRender(wb);
  const first = await render(dir, SIGNAL);
  const [svg] = pictures(first.html);
  assert.ok(svg !== undefined);
  assert.match(svg, /By region/);
  assert.match(svg, /EU/);
  assert.doesNotMatch(svg, /Revenue by region/, 'the summary is not drawn');
  assert.doesNotMatch(first.html + svg, /2024|<script|<foreignObject/, 'an undrawn column is in neither');
  assert.match(words(first.html), /As of /);
  assert.deepEqual(first.dataPages, [SALES]);
  // Only the data page changed: the board is not read again, and the picture still is.
  await writeFile(path.join(rig.dir, 'sources', 'sales.csv'), 'region,month,revenue\nNorway,2024-01-01,9\n');
  assert.match(pictures((await render(dir, SIGNAL)).html)[0] ?? '', /Norway/);
  // The part is taken off the page: one sentence, and the board is still a board.
  const definition = definitionWith();
  await rig.tmp.write(`${SALES}/data.json`, { ...definition, parts: definition.parts.filter((one) => one.id !== 'by-region') });
  const gone = await render(dir, SIGNAL);
  assert.deepEqual(pictures(gone.html), []);
  assert.match(words(gone.html), /This part isn’t there any more\./);
});

test('a table bigger than its box is cut at the edge, never squashed: the picture is exactly the box, and says there is more', async (t) => {
  const csv = `region,month,revenue\n${Array.from({ length: 20 }, (_, n) => `Region ${String(n + 1).padStart(2, '0')},2024-01-01,${n + 1}\n`).join('')}`;
  const rig = await serveData(t, { files: { 'sources/sales.csv': csv } });
  const dir = await rig.tmp.writeDesign('ideas', { 'artifact.json': ARTIFACT, 'board.json': boardOf(part('dp_1', `${SALES}#rows`)) });
  const render = createBoardRender(adapter());
  const first = await render(dir, SIGNAL);
  const [svg = ''] = pictures(first.html);
  const root = /^<svg[^>]*>/.exec(svg)?.[0] ?? '';
  assert.match(root, / width="474"/);
  assert.match(root, / height="288"/);
  assert.match(root, / viewBox="-12 -12 474 288"/);
  assert.match(svg, /Region 01/);
  assert.doesNotMatch(svg, /Region 20/, 'a row past the edge is not in the file either');
  assert.match(words(first.html), /As of .* · More on the data page/);
  // A design's embed of the same part, the same size: the whole table, as before, and never the board's picture from the memo.
  const page = await partPicturesFor(dir)?.page(SALES);
  const embed = await page?.draw('rows', { width: 474, height: 288 }, { inset: 12 });
  assert.match(embed?.light ?? '', /Region 20/);
  assert.equal(embed?.cut, undefined);
  // Few enough rows to fit: nothing is said.
  await writeFile(path.join(rig.dir, 'sources', 'sales.csv'), 'region,month,revenue\nNorway,2024-01-01,9\n');
  const small = await render(dir, SIGNAL);
  assert.match(pictures(small.html)[0] ?? '', /viewBox="-12 -12 474 288"/);
  assert.doesNotMatch(words(small.html), /More on/);
});

test('hostile titles and values stay text in the picture and in the document round it', async (t) => {
  const hostile = 'A‮</svg></image><script>x</script>"onload=alert(1)';
  const definition = definitionWith();
  definition.parts = definition.parts.map((one) => ({ ...one, title: hostile }));
  const rig = await serveData(t, { definition, files: { 'sources/sales.csv': `region,month,revenue\n"${hostile.replace(/"/g, '""')}",2024-01-01,100\n` } });
  const dir = await rig.tmp.writeDesign('ideas', { 'artifact.json': ARTIFACT, 'board.json': boardOf(part('dp_1', `${SALES}#by-region`), part('dp_2', `${SALES}#rows`, 600)) });
  const { html } = await createBoardRender(adapter())(dir, SIGNAL);
  assert.equal(pictures(html).length, 2);
  for (const text of [html, ...pictures(html)]) {
    assert.doesNotMatch(text, /<script/i);
    assert.doesNotMatch(text, /[‪-‮]/);
  }
});

test('check: a missing page, a missing part and another type are named; a good ref and a page from a newer build are not', async (t) => {
  const rig = await serveData(t);
  await rig.tmp.writeDesign('poster', pageDesign());
  await rig.tmp.writeDesign('later', { 'artifact.json': { schema: 'design-chamber/artifact@1', type: 'hologram', title: 'Later' } });
  const dir = await rig.tmp.writeDesign('ideas', {
    'artifact.json': ARTIFACT,
    'board.json': boardOf(part('ok', `${SALES}#revenue`), part('no_part', `${SALES}#nope`, 600), part('no_page', 'missing#a', 1200), part('design', 'poster#a', 1800), part('newer', 'later#a', 2400)),
  });
  const { findings } = await adapter().check.static(dir, SIGNAL);
  assert.deepEqual(
    findings.filter((one) => one.code === 'board-part-missing').map((one) => [one.board?.ids[0], one.params?.field, one.detail]),
    [['no_part', 'part', `${SALES}#nope`], ['no_page', 'page', 'missing#a'], ['design', 'page', 'poster#a']],
  );
});

test('containment: a ref that steps out, and a slug that is a link to a data page elsewhere, read nothing', async (t) => {
  const rig = await serveData(t);
  const outside = path.join(path.dirname(rig.tmp.root), `${path.basename(rig.tmp.root)}-outside`);
  await mkdir(path.join(outside, 'sources'), { recursive: true });
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(path.join(outside, 'artifact.json'), JSON.stringify({ schema: 'design-chamber/artifact@1', type: 'data', title: 'Private' }));
  await writeFile(path.join(outside, 'data.json'), JSON.stringify(definitionWith()));
  await writeFile(path.join(outside, 'sources', 'sales.csv'), 'region,month,revenue\nSecretland,2024-01-01,5\n');
  await symlink(outside, path.join(rig.tmp.root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  const dir = await rig.tmp.writeDesign('ideas', {
    'artifact.json': ARTIFACT,
    'board.json': boardOf(part('link', 'linked#by-region'), part('up', `../${path.basename(outside)}#by-region`, 600), part('abs', `${outside}#by-region`, 1200)),
  });
  const wb = adapter();
  const { html } = await createBoardRender(wb)(dir, SIGNAL);
  assert.deepEqual(pictures(html), []);
  assert.doesNotMatch(html, /Secretland/);
  const { findings } = await wb.check.static(dir, SIGNAL);
  assert.deepEqual(findings.filter((one) => one.code === 'board-part-missing').map((one) => one.board?.ids[0]), ['link'], 'the two that name no page are the parser’s to report');
  assert.equal(findings.filter((one) => one.code === 'board-problem').length, 2);
});

const itemsOf = (count: number, ref: (n: number) => string): BoardItem[] => {
  const parsed = parseBoard(JSON.stringify(boardOf(...Array.from({ length: count }, (_, n) => part(`dp_${n}`, ref(n), n * 500)))));
  assert.ok(parsed.ok);
  return parsed.board.pages[0]?.items ?? [];
};
const provider = (draw: (part: string) => Promise<string>): { provider: PartPictures; asked: string[]; pages: string[] } => {
  const asked: string[] = [];
  const pages: string[] = [];
  return {
    asked,
    pages,
    provider: {
      claims: () => true,
      message: () => ({ light: '', dark: '' }),
      page: async (slug) => {
        pages.push(slug);
        return { rev: 'r', draw: async (name) => (asked.push(name), { light: await draw(name), dark: '', asOf: null }) };
      },
    },
  };
};
const drawAll = async (items: BoardItem[], options: { timeMs?: number; bytesMax?: number } = {}) => {
  const { scene } = drawPage({ id: 'pg_1', title: 'One', items }, lightLook);
  const byId = new Map(items.map((item) => [item.id, item]));
  const itemOf = (_scene: unknown, id: string): BoardItem | undefined => byId.get(id);
  const parts = await drawBoardParts('/designs/ideas', [scene], itemOf, 'light', { stop: () => undefined, ...options });
  const drawn = withBoardParts(scene, itemOf, lightLook, parts);
  return { parts, labels: drawn.items.flatMap((node) => node.prims.flatMap((prim) => (prim.kind === 'placeholder' ? [prim.label] : []))) };
};

test('bounds: many parts, a huge picture and a slow page never cost more than one document may', async (t) => {
  const small = provider(async () => '<svg></svg>');
  let off = registerPartPictures(small.provider);
  t.after(() => off());
  const many = await drawAll(itemsOf(BOARD_PARTS_DRAWN_MAX + 5, (n) => `sales#p${n}`));
  assert.equal(small.asked.length, BOARD_PARTS_DRAWN_MAX);
  assert.deepEqual(small.pages, ['sales'], 'the page is read once');
  assert.deepEqual(many.labels, Array.from({ length: 5 }, () => BOARD_PART_TOO_MANY));
  // The same part a hundred times is one drawing, and each place it is written counts.
  small.asked.length = 0;
  assert.equal((await drawAll(itemsOf(100, () => 'sales#one'))).labels.length, 0);
  assert.equal(small.asked.length, 1);
  assert.deepEqual(new Set((await drawAll(itemsOf(100, () => 'sales#one'), { bytesMax: 500 })).labels), new Set([BOARD_PART_TOO_BIG]));
  off();
  off = registerPartPictures(provider(async () => `<svg>${'x'.repeat(600 * 1024)}</svg>`).provider);
  assert.deepEqual((await drawAll(itemsOf(1, () => 'sales#big'))).labels, [BOARD_PART_TOO_BIG]);
  off();
  off = registerPartPictures(provider(() => new Promise(() => undefined)).provider);
  assert.deepEqual((await drawAll(itemsOf(3, (n) => `sales#p${n}`), { timeMs: 30 })).labels, Array.from({ length: 3 }, () => BOARD_PART_TOO_SLOW));
  off();
  // A page that throws costs its own part only; with nobody to draw (the `dc` command) the box says what it is.
  off = registerPartPictures({ ...small.provider, page: async (slug) => (slug === 'bad' ? Promise.reject(new Error('disk')) : small.provider.page(slug)) });
  assert.deepEqual((await drawAll(itemsOf(2, (n) => (n === 0 ? 'bad#a' : 'sales#a')))).labels, ['This part couldn’t be drawn.']);
  off();
  assert.deepEqual((await drawAll(itemsOf(1, () => 'sales#one'))).labels, ['Data part: one']);
  assert.ok(BOARD_PART_GONE.length > 0);
});
