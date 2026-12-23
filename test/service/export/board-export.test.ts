// WP-W6 (documentation/specs/phase-4-whiteboard-technical.md AD-22): a whiteboard's ways out through the real routes
// and the real export job engine, with the browser replaced by a fake render loop. Covers the body checks, the token,
// hostile board text (kept as text, no script, no address), what the ZIP holds and never holds, that it opens as the
// same board when it is unzipped into a designs folder, saved versions, names, Chrome missing and nothing left behind.

import assert from 'node:assert/strict';
import { link, mkdir, readdir, readFile, symlink, truncate, unlink, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { ExportJobResponse, ExportJobView } from '../../../src/shared/api.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import { BOARD_ZIP_ENTRIES_MAX, BOARD_ZIP_IMPORT_BYTES_MAX } from '../../../src/shared/limits.ts';
import type { CheckFindingData } from '../../../src/shared/types.ts';
import { configureArtifactRegistry, ensureArtifactStore } from '../../../src/service/artifacts/store.ts';
import type { InspectPage, renderArtboards } from '../../../src/service/check/render.ts';
import { ensureExportJobs } from '../../../src/service/export/engine.ts';
import { NO_BROWSER_SENTENCE } from '../../../src/service/export/plan.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerExportJobRoutes } from '../../../src/service/routes/export-jobs.ts';
import { ensureArtifactVersions } from '../../../src/service/versions.ts';
import { BOARD_FILE_LINK, BOARD_ZIP_TOO_BIG, BOARD_ZIP_TOO_MANY } from '../../../src/service/whiteboard/export/board-zip.ts';
import { BOARD_ALL_HIDDEN_SENTENCE, BOARD_NOT_WRITTEN_SENTENCE, BOARD_UNREADABLE_SENTENCE, svgFileBytes } from '../../../src/service/whiteboard/export/kinds.ts';
import { UNTRUSTED_DOCUMENT_MESSAGE } from '../../../src/service/whiteboard/render.ts';
import { SVG_NEEDS_BROWSER } from '../../../src/service/whiteboard/export/svg-pictures.ts';
import { GONE } from '../../../src/service/whiteboard/export/sheets.ts';
import { registerPartPictures } from '../../../src/service/bundle.ts';
import { BOARD_PART_GONE, BOARD_PARTS_DRAWN_MAX } from '../../../src/shared/board/data-part.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { readZip } from '../render/zip-reader.ts';
import { ARTIFACT, boardRegistry, FONTS_DIR } from '../whiteboard/board-fixtures.ts';
import { solidPng } from './pptx-fixtures.ts';

const TOKEN = 'board-export-token-0123456789abcdef0';
const SLUG = 'ideas';
const PNG = solidPng(6, 6, [200, 30, 30]);
const EVIL = '</text></svg><script>alert(1)</script><img src=x onerror=alert(1)> "\' ]]> &lt; \u202e';

const section = (id: string, x: number, title: string) => ({ id, type: 'section', x, y: 0, w: 500, h: 400, title });
const BOARD = {
  schema: 'design-chamber/board@1',
  pages: [
    {
      id: 'pg_1',
      title: 'Plan / one',
      present: ['s2', 's1'],
      items: [
        section('s1', 0, 'First'),
        section('s2', 700, 'Second ../../x'),
        { id: 'n1', type: 'sticky', x: 40, y: 90, w: 200, h: 200, in: 's1', text: EVIL },
        { id: 'p1', type: 'image', x: 740, y: 90, w: 100, h: 100, in: 's2', src: 'assets/photo.png', alt: EVIL },
      ],
    },
    { id: 'pg_2', title: 'plan / One', items: [] },
  ],
};

const rig = async (t: TestContext, options: { board?: unknown; browser?: boolean; hold?: Promise<void> } = {}) => {
  const tmp = await useTmpRoot(t, 'dc-board-export-');
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  configureArtifactRegistry(ctx, boardRegistry());
  const dir = await tmp.writeDesign(SLUG, { 'artifact.json': ARTIFACT });
  await tmp.write(`${SLUG}/board.json`, typeof options.board === 'string' ? options.board : JSON.stringify(options.board ?? BOARD));
  await tmp.write(`${SLUG}/assets/photo.png`, PNG);
  const out = path.join(tmp.root, '.downloads');
  const seen: { file: string; html: string; trusted: boolean; width: number; height: number; transparent: boolean; resources: string[] }[] = [];
  const render: typeof renderArtboards = async (deps) => {
    const findings: CheckFindingData[] = [];
    for (const art of deps.plan) {
      if (deps.signal?.aborted === true) break;
      const loaded = await deps.loadDocument(art.file);
      assert.ok(loaded.ok);
      const { width, height } = art.viewport;
      seen.push({ file: art.file, html: loaded.html, trusted: loaded.trusted === true, width, height, transparent: art.transparent === true, resources: [...(deps.resources?.keys() ?? [])] });
      if (options.hold !== undefined) await options.hold;
      const page: InspectPage = {
        evaluate: async (expression) => (expression.includes('naturalWidth') ? !loaded.html.includes('/picture/2"') : height),
        scrollTo: async () => undefined,
        capture: async (clip) => solidPng(Math.round((clip.width ?? width) * (clip.scale ?? 1)), Math.round(clip.height * (clip.scale ?? 1)), [10, 120, 200]),
        save: async () => '',
        forceState: async () => false,
        computedStyle: async () => null,
        animationFrames: async () => null,
      };
      await deps.inspect?.(page, art);
    }
    return { artboards: [], findings, notRendered: 0, stoppedBy: null, unavailable: false };
  };
  ensureExportJobs(ctx, {
    downloadsDir: () => out,
    boardFontsDir: FONTS_DIR,
    browserPath: () => (options.browser === false ? null : '/usr/bin/fake-chrome'),
    exportProbe: () => null,
    launch: async () => ({ openBrowser: () => Promise.reject(new Error('The fake render never opens a browser.')), close: async () => undefined }),
    render,
  });
  const router = createRouter({ token: TOKEN, log: { info: () => undefined, warn: () => undefined, error: (event, data) => console.error(event, data) } });
  registerExportJobRoutes(router, ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call = async (method: string, url: string, body?: unknown, token: string | null = TOKEN) => {
    const answer = await fetch(`http://127.0.0.1:${port}${url}`, { method, headers: { ...(token === null ? {} : { authorization: `Bearer ${token}` }), 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const json = (await answer.json()) as { message?: string };
    return { status: answer.status, json, message: json.message ?? '' };
  };
  const run = async (body: unknown): Promise<ExportJobView> => {
    const started = await call('POST', '/export-jobs', body);
    assert.equal(started.status, 200, started.message);
    const { job } = started.json as ExportJobResponse;
    for (let i = 0; i < 1_500; i += 1) {
      const polled = (await call('GET', `/export-jobs/${job.id}`)).json as ExportJobResponse;
      if (polled.job.state !== 'queued' && polled.job.state !== 'running') return polled.job;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('The export did not finish in time.');
  };
  const made = async (): Promise<string[]> => (await readdir(out).catch(() => [] as string[])).sort();
  return { tmp, ctx, dir, out, seen, call, run, made };
};

const opts = (what: unknown, more: Record<string, unknown> = {}) => ({ what, background: 'board', theme: 'light', ...more });
const ALL = { scope: 'pages' };
const PAGE = { scope: 'page', page: 'pg_1' };

/** Nothing in it runs, and nothing points anywhere but inside it. */
const assertInert = (text: string, served: readonly string[] = []): void => {
  assert.doesNotMatch(text, /<script|<img|<foreignObject|\son\w+\s*=\s*["'a-z]*alert/i);
  for (const match of text.matchAll(/(?:href|src)="([^"]*)"/g)) assert.ok((match[1] ?? '').startsWith('data:') || served.includes(match[1] ?? ''), match[1]);
};

test('the token first, then every field of a board body; board-import stays not built; no plan for a board kind', async (t) => {
  const r = await rig(t);
  const good = { kind: 'board-png', slug: SLUG, options: opts(PAGE) };
  assert.equal((await r.call('POST', '/export-jobs', good, null)).status, 401);
  assert.equal((await r.call('POST', '/export-jobs', good, 'wrong-token-0123456789abcdef01234567')).status, 401);
  for (const body of [
    { ...good, options: opts(PAGE, { scale: 3 }) },
    { ...good, options: opts(PAGE, { background: 'red' }) },
    { ...good, options: opts(PAGE, { theme: 'auto' }) },
    { ...good, options: opts(PAGE, { extra: 1 }) },
    { ...good, options: opts({ scope: 'page', page: '../x' }) },
    { ...good, options: opts({ scope: 'page' }) },
    { ...good, options: opts({ scope: 'pages', page: 'pg_1' }) },
    { ...good, options: opts({ scope: 'selection', page: 'pg_1', ids: [] }) },
    { ...good, options: opts({ scope: 'selection', page: 'pg_1', ids: ['n1', 'n1'] }) },
    { ...good, options: opts({ scope: 'selection', page: 'pg_1', ids: [`"><script>`] }) },
    { ...good, options: opts({ scope: 'all' }) },
    { ...good, options: opts(PAGE, { includeComments: true }) },
    { ...good, kind: 'board-svg', options: opts(PAGE, { includeComments: true }) },
    { ...good, version: '../../x' },
    { ...good, slug: '../escape' },
    { kind: 'board-zip', slug: '..' },
    { kind: 'board-zip', slug: SLUG, options: {} },
    { kind: 'board-png', slug: SLUG },
  ]) assert.equal((await r.call('POST', '/export-jobs', body)).status, 400, JSON.stringify(body));
  assert.equal((await r.call('POST', '/export-jobs', { kind: 'board-import', slug: SLUG, options: {} })).message, 'Not built yet.');
  assert.equal((await r.call('POST', `/designs/${SLUG}/export-plan`, good)).message, 'This kind of export has no plan.');
  assert.equal((await r.call('POST', '/export-jobs', { ...good, slug: 'nothing-here' })).status, 404);
  for (const [what, message] of [[{ scope: 'page', page: 'pg_9' }, GONE.page], [{ scope: 'section', page: 'pg_1', section: 'n1' }, GONE.section], [{ scope: 'selection', page: 'pg_1', ids: ['zz'] }, GONE.selection]] as const) {
    const answer = await r.call('POST', '/export-jobs', { ...good, options: opts(what) });
    assert.equal(answer.status, 404);
    assert.equal(answer.message, message);
  }
  await r.tmp.writeDesign('a-page', { 'design.json': { kind: 'page', title: 'Page' }, 'index.html': '<p>hi</p>' });
  assert.equal((await r.call('POST', '/export-jobs', { kind: 'board-zip', slug: 'a-page' })).status, 409);
  assert.deepEqual(await r.made(), []);
});

test('SVG: no browser needed; hostile text stays text, the picture is inside, names are cleaned, several go in a ZIP', async (t) => {
  const r = await rig(t, { browser: false });
  const one = await r.run({ kind: 'board-svg', slug: SLUG, options: opts({ scope: 'section', page: 'pg_1', section: 's2' }) });
  assert.equal(one.state, 'done', JSON.stringify(one));
  const all = await r.run({ kind: 'board-svg', slug: SLUG, options: opts(ALL, { background: 'none', theme: 'dark' }) });
  assert.equal(all.state, 'done', JSON.stringify(all));
  assert.deepEqual(await r.made(), ['ideas-Second-..-..-x.svg', 'ideas-svg.zip']);
  const text = await readFile(path.join(r.out, 'ideas-Second-..-..-x.svg'), 'utf8');
  assertInert(text);
  assert.ok(text.includes(`data:image/png;base64,${PNG.toString('base64')}`));
  assert.ok(text.includes('data:font/woff2;base64,'));
  const entries = readZip(await readFile(path.join(r.out, 'ideas-svg.zip')));
  // Two pages whose names differ only in letter case would be one file on Windows and macOS.
  assert.deepEqual(entries.map((entry) => entry.name), ['Plan-one.svg', 'plan-One-2.svg']);
  for (const entry of entries) assertInert(entry.data.toString('utf8'));
  assert.ok(entries[0]?.data.toString('utf8').includes('&lt;script&gt;') || entries[0]?.data.toString('utf8').includes('&lt;/text&gt;'));
});

test('PNG: our own trusted page, the picture served from memory, the scale kept or lowered with a note, no background', async (t) => {
  const r = await rig(t);
  const job = await r.run({ kind: 'board-png', slug: SLUG, options: opts({ scope: 'section', page: 'pg_1', section: 's2' }, { scale: 4, background: 'none' }) });
  assert.equal(job.state, 'done', JSON.stringify(job));
  const [shot] = r.seen;
  assert.ok(shot !== undefined && shot.trusted && shot.transparent);
  assert.ok(Math.abs(shot.width - 2_000) <= 40 && Math.abs(shot.height - 1_600) <= 200, `${shot.width} x ${shot.height}`);
  assert.deepEqual(shot.resources, ['https://design.invalid/board/1']);
  assertInert(shot.html.replace('<link rel="icon" href="data:,">', ''), shot.resources);
  const png = await readFile(path.join(r.out, (await r.made())[0] ?? ''));
  assert.equal(png[25], 6, 'RGBA');
  assert.equal(png.readUInt32BE(16), shot.width);

  const wide = await rig(t, { board: { schema: BOARD.schema, pages: [{ id: 'pg_1', title: 'Wide', items: [section('s1', 0, 'a'), section('s2', 40_000, 'b')] }] } });
  const lowered = await wide.run({ kind: 'board-png', slug: SLUG, options: opts(PAGE) });
  assert.deepEqual(await wide.made(), ['ideas.png']);
  assert.ok((wide.seen[0]?.width ?? 0) <= 16_384);
  assert.match(JSON.stringify(lowered), /too large for a picture at 2x, so it was made at 0\.\d+x/);
});

test('PDF: a page per section in Present order, comments on their page and listed, white when no background', async (t) => {
  const r = await rig(t);
  const anchor = (rect: { x: number; y: number }, more: Record<string, unknown>) => ({ page: 'pg_1', rect: { ...rect, w: 10, h: 10 }, point: { x: 0.5, y: 0.5 }, text: '', ...more });
  const store = ensureArtifactStore(r.ctx);
  await store.addComment(SLUG, { anchor: anchor({ x: 0, y: 0 }, { kind: 'item', id: 'n1' }), body: '<b>Look</b> here' } as never);
  await store.addComment(SLUG, { anchor: anchor({ x: 9_000, y: 9_000 }, { kind: 'point' }), body: 'Out in the open' } as never);
  const job = await r.run({ kind: 'board-pdf', slug: SLUG, options: opts(PAGE, { background: 'none', includeComments: true }) });
  assert.equal(job.state, 'done', JSON.stringify(job));
  assert.deepEqual(r.seen.map((one) => [one.file, one.trusted]), [['.dc/board-0.html', true], ['.dc/board-1.html', true], ['.dc/comments-1-0.html', false]]);
  const list = r.seen[2]?.html ?? '';
  assert.ok(list.includes('&lt;b&gt;Look&lt;/b&gt; here') && list.includes('Comments on First') && list.includes('on the page before'));
  assert.ok(r.seen.every((one) => !one.html.includes('Out in the open')));
  assert.match(JSON.stringify(job), /1 comment isn't in the PDF/);
  assert.ok(r.seen.every((one) => !one.transparent));
  const pdf = (await readFile(path.join(r.out, 'ideas-Plan-one.pdf'))).toString('latin1');
  assert.equal(pdf.match(/\/Type\s*\/Page\b(?!s)/g)?.length, 3);
});

test('Chrome missing refuses PNG and PDF with the sentence; a board that can\'t be read says so', async (t) => {
  const r = await rig(t, { browser: false });
  for (const kind of ['board-png', 'board-pdf']) assert.equal((await r.call('POST', '/export-jobs', { kind, slug: SLUG, options: opts(PAGE) })).message, NO_BROWSER_SENTENCE);
  const bad = await rig(t, { board: '{"schema": oops' });
  assert.equal((await bad.call('POST', '/export-jobs', { kind: 'board-zip', slug: SLUG })).message, BOARD_UNREADABLE_SENTENCE);
});

test('the Board ZIP: one folder that is the same board when unzipped, and nothing of the service, unused files or links', async (t) => {
  const items = [
    { id: 'p1', type: 'image', x: 0, y: 0, w: 10, h: 10, src: 'assets/photo.png' },
    { id: 'p2', type: 'image', x: 0, y: 0, w: 10, h: 10, src: 'assets/link.png' },
    { id: 'p3', type: 'image', x: 0, y: 0, w: 10, h: 10, src: 'assets/shared.png' },
    { id: 'p4', type: 'image', x: 0, y: 0, w: 10, h: 10, src: 'assets/gone.png' },
    { id: 'e1', type: 'embed', x: 0, y: 0, w: 10, h: 10, src: 'embeds/calc/index.html' },
  ];
  // Written with odd spacing: the file goes in byte for byte.
  const text = `${JSON.stringify({ schema: BOARD.schema, pages: [{ id: 'pg_1', title: 'One', items }] }, null, 3)}\n\n`;
  const r = await rig(t, { board: text });
  const secret = path.join(r.tmp.root, 'secret.txt');
  await writeFile(secret, 'a private file');
  await symlink(secret, path.join(r.dir, 'assets', 'link.png'));
  await link(secret, path.join(r.dir, 'assets', 'shared.png'));
  await r.tmp.write(`${SLUG}/assets/unused.png`, PNG);
  await r.tmp.write(`${SLUG}/notes.txt`, 'mine');
  await r.tmp.write(`${SLUG}/embeds/calc/index.html`, '<p>calc</p>');
  await r.tmp.write(`${SLUG}/embeds/calc/a.js`, '1');
  await r.tmp.write(`${SLUG}/embeds/other/index.html`, '<p>unused</p>');
  await symlink(r.tmp.root, path.join(r.dir, 'embeds', 'calc', 'up'), 'junction');
  await ensureArtifactStore(r.ctx).addComment(SLUG, { anchor: { kind: 'point', page: 'pg_1', rect: { x: 0, y: 0, w: 0, h: 0 }, point: { x: 0, y: 0 }, text: '' }, body: 'private words' } as never);
  const job = await r.run({ kind: 'board-zip', slug: SLUG });
  assert.equal(job.state, 'done', JSON.stringify(job));
  assert.match(JSON.stringify(job), /3 files the board uses aren't in the ZIP/);
  const entries = readZip(await readFile(path.join(r.out, 'ideas.zip')));
  assert.deepEqual(entries.map((entry) => entry.name).sort(), ['ideas/artifact.json', 'ideas/assets/photo.png', 'ideas/board.json', 'ideas/embeds/calc/a.js', 'ideas/embeds/calc/index.html']);
  assert.ok(entries.every((entry) => !entry.data.includes('a private file') && !entry.data.includes('private words')));

  // Unzipped into another designs folder it is the same board.
  const other = await useTmpRoot(t, 'dc-board-unzip-');
  for (const entry of entries) {
    await mkdir(path.dirname(path.join(other.root, entry.name)), { recursive: true });
    await writeFile(path.join(other.root, entry.name), entry.data);
  }
  assert.equal(await readFile(path.join(other.root, SLUG, 'board.json'), 'utf8'), text);
  const ctx = createFakeContext({ root: other.root });
  t.after(() => ctx.dispose());
  configureArtifactRegistry(ctx, boardRegistry());
  const known = await ensureArtifactStore(ctx).assertKnownType(SLUG);
  assert.ok(known.as === 'artifact' && known.type === 'whiteboard');
  assert.ok(parseBoard(await readFile(path.join(other.root, SLUG, 'board.json'), 'utf8')).ok);
});

test('a board.json or artifact.json shared with a file outside is refused, and nothing is left in the export folder', async (t) => {
  for (const name of ['board.json', 'artifact.json']) {
    const r = await rig(t);
    const outside = path.join(r.tmp.root, `outside-${name}`);
    await writeFile(outside, await readFile(path.join(r.dir, name)));
    await unlink(path.join(r.dir, name));
    await link(outside, path.join(r.dir, name));
    const zip = { kind: 'board-zip', slug: SLUG };
    // board.json is read before the job is queued, artifact.json by the job.
    const message = name === 'board.json' ? (await r.call('POST', '/export-jobs', zip)).message : JSON.stringify(await r.run(zip));
    assert.ok(message.includes(BOARD_FILE_LINK), `${name}: ${message}`);
    assert.deepEqual((await r.made()).filter((file) => file.endsWith('.zip')), []);
  }
});

test('the ZIP caps: too many bytes or files is a plain sentence, and nothing is left in the export folder', async (t) => {
  const board = (src: string, type: string) => ({ schema: BOARD.schema, pages: [{ id: 'pg_1', title: 'One', items: [{ id: 'a', type, x: 0, y: 0, w: 10, h: 10, src }] }] });
  const big = await rig(t, { board: board('assets/big.mp4', 'video') });
  await big.tmp.write(`${SLUG}/assets/big.mp4`, '');
  await truncate(path.join(big.dir, 'assets', 'big.mp4'), BOARD_ZIP_IMPORT_BYTES_MAX + 1);
  const heavy = await big.run({ kind: 'board-zip', slug: SLUG });
  assert.equal(heavy.state, 'failed');
  assert.ok(JSON.stringify(heavy).includes(BOARD_ZIP_TOO_BIG), JSON.stringify(heavy));
  assert.deepEqual(await big.made(), []);

  const many = await rig(t, { board: board('embeds/calc/index.html', 'embed') });
  await mkdir(path.join(many.dir, 'embeds', 'calc'), { recursive: true });
  for (let i = 0; i <= BOARD_ZIP_ENTRIES_MAX; i += 1) await writeFile(path.join(many.dir, 'embeds', 'calc', `f${i}.js`), '');
  const crowded = await many.run({ kind: 'board-zip', slug: SLUG });
  assert.equal(crowded.state, 'failed');
  assert.ok(JSON.stringify(crowded).includes(BOARD_ZIP_TOO_MANY), JSON.stringify(crowded));
  assert.deepEqual(await many.made(), []);
});

test('a cancelled export stops and leaves nothing; a second export of the same board meanwhile is refused', async (t) => {
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const r = await rig(t, { hold: held });
  const body = { kind: 'board-png', slug: SLUG, options: opts(PAGE) };
  const { job } = (await r.call('POST', '/export-jobs', body)).json as ExportJobResponse;
  for (let i = 0; i < 500 && r.seen.length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(r.seen.length, 1, 'the export is being drawn');
  assert.equal((await r.call('POST', '/export-jobs', body)).status, 409);
  assert.equal((await r.call('DELETE', `/export-jobs/${job.id}`)).status, 200);
  release();
  let state = '';
  for (let i = 0; i < 500; i += 1) {
    state = ((await r.call('GET', `/export-jobs/${job.id}`)).json as ExportJobResponse).job?.state ?? 'gone';
    if (state !== 'queued' && state !== 'running') break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(state, 'cancelled');
  for (let i = 0; i < 100 && (await r.made()).length > 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(await r.made(), []);
});

test('a saved version exports as it was, with its number in the name', async (t) => {
  const r = await rig(t);
  const versions = ensureArtifactVersions(r.ctx);
  const saved = await versions.create(SLUG, 'manual');
  assert.ok(saved !== null);
  await r.tmp.write(`${SLUG}/board.json`, JSON.stringify({ schema: BOARD.schema, pages: [{ id: 'pg_1', title: 'Later', items: [] }] }));
  await writeFile(path.join(r.dir, 'assets', 'photo.png'), 'changed');
  const job = await r.run({ kind: 'board-svg', slug: SLUG, version: saved.id, options: opts({ scope: 'section', page: 'pg_1', section: 's2' }) });
  assert.equal(job.state, 'done', JSON.stringify(job));
  const [name] = await r.made();
  assert.match(name ?? '', /^ideas-v\d+-Second/);
  assert.ok((await readFile(path.join(r.out, name ?? ''), 'utf8')).includes(PNG.toString('base64')));
  assert.equal((await r.call('POST', '/export-jobs', { kind: 'board-svg', slug: SLUG, version: 'v_zzzzzzzzzz', options: opts(PAGE) })).status >= 400, true);
});

// ---- QA (qa-tester) ----

test('QA: a board with nothing on it (as the service creates it) is never saved as a picture of nothing; its ZIP still is', async (t) => {
  const r = await rig(t, { board: { schema: BOARD.schema, pages: [{ id: 'pg_1', title: 'Page 1', parent: null, items: [] }] } });
  const saved: string[] = [];
  for (const kind of ['board-png', 'board-pdf', 'board-svg']) for (const what of [PAGE, ALL]) {
    const started = await r.call('POST', '/export-jobs', { kind, slug: SLUG, options: opts(what) });
    if (started.status !== 200) {
      assert.match(started.message, /nothing on it to export yet/);
      continue;
    }
    const { job } = started.json as ExportJobResponse;
    let view = job;
    for (let i = 0; i < 500 && (view.state === 'queued' || view.state === 'running'); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      view = ((await r.call('GET', `/export-jobs/${job.id}`)).json as ExportJobResponse).job;
    }
    if (view.state === 'done') saved.push(`${kind} ${what === ALL ? 'pages' : 'page'}`);
  }
  assert.deepEqual(saved, []);
  assert.equal((await r.run({ kind: 'board-zip', slug: SLUG })).state, 'done');
});

test('QA: a picture whose name is not one of the board\'s (a web address, a bare name) is counted in the notice like a missing one', async (t) => {
  const item = (id: string, src: string) => ({ id, type: 'image', x: 0, y: 0, w: 100, h: 100, src });
  const r = await rig(t, { board: { schema: BOARD.schema, pages: [{ id: 'pg_1', title: 'One', items: [item('a', 'https://example.com/a.png'), item('b', 'photo.png')] }] } });
  const job = await r.run({ kind: 'board-svg', slug: SLUG, options: opts(PAGE) });
  assert.match(JSON.stringify(job.result?.notes), /2 pictures or videos couldn't be read/);
});

test('QA: board.json written over and over while exports start: every saved file is whole, the rest are refused', async (t) => {
  const whole = JSON.stringify({ schema: BOARD.schema, pages: [{ id: 'pg_1', title: 'One', items: Array.from({ length: 30 }, (_, n) => ({ id: `s${n}`, type: 'sticky', x: n * 250, y: 0, text: `n${n}` })) }] });
  const r = await rig(t, { board: whole });
  const file = path.join(r.dir, 'board.json');
  let stop = false;
  const writer = (async () => {
    while (!stop) for (const text of ['', whole.slice(0, 400), whole]) {
      await writeFile(file, text);
      await new Promise((resolve) => setTimeout(resolve, text === whole ? 10 : 3));
    }
  })();
  try {
    for (let n = 0; n < 25; n += 1) {
      const started = await r.call('POST', '/export-jobs', { kind: 'board-svg', slug: SLUG, options: opts(PAGE) });
      if (started.status !== 200) assert.equal(started.message, BOARD_UNREADABLE_SENTENCE);
      // One export per board at a time: the next one starts when this one has ended.
      let view = started.status === 200 ? (started.json as ExportJobResponse).job : null;
      while (view !== null && (view.state === 'queued' || view.state === 'running')) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        view = ((await r.call('GET', `/export-jobs/${view.id}`)).json as ExportJobResponse).job;
      }
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
  } finally {
    stop = true;
    await writer;
  }
  for (const name of (await r.made()).filter((one) => one.endsWith('.svg'))) assert.ok((await readFile(path.join(r.out, name), 'utf8')).includes('>n29<'), name);
});

test('an SVG file is checked once more before it is saved', () => {
  assert.match(svgFileBytes('<svg><rect/></svg>').toString('utf8'), /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<svg>/);
  for (const bad of ['<svg><script>1</script></svg>', '<svg><image href="https://evil.example/x.png"/></svg>', '<svg><rect onload="1"/></svg>']) assert.throws(() => svgFileBytes(bad), { message: UNTRUSTED_DOCUMENT_MESSAGE });
});

test('an empty page: alone it is refused, among others it is fine, and a board emptied while the job waits fails with the sentence', async (t) => {
  const r = await rig(t);
  const svg = (what: unknown) => ({ kind: 'board-svg', slug: SLUG, options: opts(what) });
  assert.equal((await r.call('POST', '/export-jobs', svg({ scope: 'page', page: 'pg_2' }))).message, BOARD_NOT_WRITTEN_SENTENCE);
  assert.equal((await r.call('POST', '/export-jobs', svg({ scope: 'page', page: 'pg_9' }))).message, GONE.page);
  assert.equal((await r.run(svg(ALL))).state, 'done');

  let release = (): void => undefined;
  const busy = await rig(t, { hold: new Promise<void>((resolve) => { release = resolve; }) });
  // Another board's picture holds the queue while this one is emptied.
  await busy.tmp.writeDesign('other', { 'artifact.json': ARTIFACT });
  await busy.tmp.write('other/board.json', JSON.stringify(BOARD));
  await busy.call('POST', '/export-jobs', { kind: 'board-png', slug: 'other', options: opts(PAGE) });
  for (let i = 0; i < 500 && busy.seen.length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  const started = await busy.call('POST', '/export-jobs', svg(PAGE));
  assert.equal(started.status, 200, started.message);
  assert.equal((started.json as ExportJobResponse).job.state, 'queued');
  await busy.tmp.write(`${SLUG}/board.json`, JSON.stringify({ schema: BOARD.schema, pages: [{ id: 'pg_1', title: 'Page 1', items: [] }] }));
  release();
  let view = (started.json as ExportJobResponse).job;
  for (let i = 0; i < 500 && (view.state === 'queued' || view.state === 'running'); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    view = ((await busy.call('GET', `/export-jobs/${view.id}`)).json as ExportJobResponse).job;
  }
  assert.equal(view.state, 'failed');
  assert.ok(JSON.stringify(view).includes(BOARD_NOT_WRITTEN_SENTENCE), JSON.stringify(view));
});

test('SVG pictures in an SVG file: drawn PNGs, never SVG; one that fails, or no browser at all, is a grey box the notice counts', async (t) => {
  const item = (id: string, x: number) => ({ id, type: 'image', x, y: 0, w: 100, h: 50, src: `assets/${id}.svg` });
  const board = { schema: BOARD.schema, pages: [{ id: 'pg_1', title: 'One', items: [item('a', 0), item('b', 200)] }] };
  for (const browser of [true, false]) {
    const r = await rig(t, { board, browser });
    for (const id of ['a', 'b']) await r.tmp.write(`${SLUG}/assets/${id}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" id="${id}"><script>alert(1)</script></svg>`);
    const job = await r.run({ kind: 'board-svg', slug: SLUG, options: opts(PAGE, { scale: 2 }) });
    assert.equal(job.state, 'done', JSON.stringify(job));
    const text = await readFile(path.join(r.out, 'ideas.svg'), 'utf8');
    assertInert(text);
    assert.doesNotMatch(text, /svg\+xml|PHN2Zy/);
    assert.equal(text.match(/data:image\/png;base64,/g)?.length ?? 0, browser ? 1 : 0);
    assert.deepEqual(r.seen.map((one) => [one.width, one.height, one.trusted, one.transparent]), browser ? [[400, 200, true, true], [400, 200, true, true]] : []);
    assert.deepEqual(job.result?.notes, browser ? ["1 SVG picture couldn't be drawn, so it shows as a grey box."] : ["2 SVG pictures couldn't be drawn, so they show as a grey box.", SVG_NEEDS_BROWSER]);
    assert.deepEqual(await r.made(), ['ideas.svg']);
  }
});

const PART_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="474" height="288"><title>Revenue</title><rect width="474" height="288"/></svg>';
const PART_BOARD = {
  schema: BOARD.schema,
  pages: [
    {
      id: 'pg_1',
      title: 'One',
      items: [
        { id: 'd1', type: 'data-part', x: 0, y: 0, w: 480, h: 320, ref: 'sales#revenue' },
        { id: 'd2', type: 'data-part', x: 600, y: 0, w: 480, h: 320, ref: 'sales#gone' },
        { id: 'd3', type: 'data-part', x: 1200, y: 0, w: 480, h: 320, ref: '../../secret#x' },
      ],
    },
  ],
};

// Mutations: leave `parts` out of `loadPictures`; drop the stills from the ZIP; write the still under the ref as typed.
test('data parts: every way out holds the part as it is now, a gone one is a sentence, and the ZIP has a still beside the link', async (t) => {
  const asked: string[] = [];
  const claimed: string[] = [];
  t.after(
    registerPartPictures({
      claims: () => true,
      message: () => ({ light: '', dark: '' }),
      asOfLine: async () => 'As of 19 Dec 2026, 09:40',
      page: async (slug) => {
        claimed.push(slug);
        return { rev: 'r', draw: async (part) => (asked.push(part), part === 'revenue' ? { light: PART_SVG, dark: PART_SVG, asOf: '2026-12-19T09:40:00.000Z' } : { light: '', dark: '', asOf: null, gone: true }) };
      },
    }),
  );
  const r = await rig(t, { board: PART_BOARD });
  const words = (html: string): string => [...html.matchAll(/<text[^>]*>(.*?)<\/text>/g)].map((m) => (m[1] ?? '').replace(/<[^>]+>/g, '')).join(' ');

  const png = await r.run({ kind: 'board-png', slug: SLUG, options: opts(PAGE) });
  assert.equal(png.state, 'done', JSON.stringify(png));
  const [shot] = r.seen;
  assert.deepEqual(shot?.resources, ['https://design.invalid/board/1'], 'one picture, served from memory');
  assertInert((shot?.html ?? '').replace('<link rel="icon" href="data:,">', ''), shot?.resources);
  assert.match(words(shot?.html ?? ''), /As of 19 Dec 2026, 09:40/);
  assert.equal(words(shot?.html ?? '').split(BOARD_PART_GONE).length - 1, 2);

  assert.equal((await r.run({ kind: 'board-pdf', slug: SLUG, options: opts(PAGE, { includeComments: false }) })).state, 'done');
  assert.deepEqual(r.seen.at(-1)?.resources, ['https://design.invalid/board/1']);

  assert.equal((await r.run({ kind: 'board-svg', slug: SLUG, options: opts(PAGE) })).state, 'done');
  const svg = await readFile(path.join(r.out, (await r.made()).find((name) => name.endsWith('.svg')) ?? ''), 'utf8');
  assertInert(svg);
  assert.match(svg, /href="data:image\/png;base64,/, 'an SVG file holds the part as a flat picture');
  assert.doesNotMatch(svg, /dc-part:|secret/);

  asked.length = 0;
  const zipped = await r.run({ kind: 'board-zip', slug: SLUG });
  assert.equal(zipped.state, 'done');
  assert.match(JSON.stringify(zipped), /2 data parts aren't in the ZIP as a picture/, 'the gone one and the ref that is no link');
  const entries = readZip(await readFile(path.join(r.out, 'ideas.zip')));
  assert.deepEqual(entries.map((entry) => entry.name).sort(), ['ideas/artifact.json', 'ideas/board.json', 'ideas/parts/sales/revenue.svg']);
  assert.equal(entries.find((entry) => entry.name.endsWith('.svg'))?.data.toString('utf8'), PART_SVG);
  assert.equal(entries.find((entry) => entry.name.endsWith('board.json'))?.data.toString('utf8'), JSON.stringify(PART_BOARD));
  assert.deepEqual([...new Set(claimed)], ['sales'], 'a ref that steps out is never asked for');
});

test('data parts past the most a ZIP draws: left out with one note; with all of them in, no note', async (t) => {
  t.after(registerPartPictures({ claims: () => true, message: () => ({ light: '', dark: '' }), page: async () => ({ rev: 'r', draw: async () => ({ light: PART_SVG, dark: PART_SVG, asOf: null }) }) }));
  const boardWith = (count: number) => ({ schema: BOARD.schema, pages: [{ id: 'pg_1', title: 'One', items: Array.from({ length: count }, (_, n) => ({ id: `d${n}`, type: 'data-part', x: n * 500, y: 0, w: 480, h: 320, ref: `sales#p${n}` })) }] });
  const many = await rig(t, { board: boardWith(BOARD_PARTS_DRAWN_MAX + 1) });
  assert.match(JSON.stringify(await many.run({ kind: 'board-zip', slug: SLUG })), /1 data part isn't in the ZIP as a picture/);
  const all = await rig(t, { board: boardWith(2) });
  const job = JSON.stringify(await all.run({ kind: 'board-zip', slug: SLUG }));
  assert.match(job, /"done"/);
  assert.doesNotMatch(job, /as a picture/);
});

test('data parts in an SVG with no browser: a grey box and a note, never a hole', async (t) => {
  t.after(registerPartPictures({ claims: () => true, message: () => ({ light: '', dark: '' }), page: async () => ({ rev: 'r', draw: async () => ({ light: PART_SVG, dark: PART_SVG, asOf: null }) }) }));
  const r = await rig(t, { board: PART_BOARD, browser: false });
  const job = await r.run({ kind: 'board-svg', slug: SLUG, options: opts(PAGE) });
  if (job.state === 'done') assert.match(JSON.stringify(job), /2 data parts couldn't be put in this file/);
  else assert.match(JSON.stringify(job), new RegExp(SVG_NEEDS_BROWSER.slice(0, 20)));
});

// ---- hidden items (documentation/specs/borrowed-features.md section 2) ----

const HIDDEN_WORDS = /unseen/;
const HIDDEN_BOARD = {
  schema: 'design-chamber/board@1',
  pages: [
    {
      id: 'pg_1',
      title: 'Plan',
      items: [
        section('s1', 0, 'First'),
        section('s2', 700, 'unseen section'),
        { ...section('s3', 1_400, 'Folded'), hidden: true },
        { id: 'n1', type: 'sticky', x: 40, y: 90, w: 200, h: 200, in: 's1', text: 'unseen note', hidden: true },
        { id: 'n2', type: 'sticky', x: 260, y: 90, w: 200, h: 200, in: 's1', text: 'plain note' },
        { id: 'n3', type: 'sticky', x: 1_440, y: 90, w: 200, h: 200, in: 's3', text: 'unseen inside' },
        { id: 'p1', type: 'image', x: 740, y: 90, w: 100, h: 100, in: 's2', src: 'assets/photo.png', alt: 'unseen picture' },
        { id: 'l1', type: 'connector', from: { item: 'n1' }, to: { item: 'n2' }, label: 'unseen line' },
        { id: 'g', type: 'group', hidden: true },
        { id: 'far', type: 'text', x: 9_000, y: 9_000, text: 'unseen and far', hidden: true },
      ].map((item) => (item.id === 's2' ? { ...item, in: 'g' } : item)),
    },
  ],
};

test('hidden items are in no PNG, PDF or SVG: not their words, their picture, their room, their page or their comments', async (t) => {
  const r = await rig(t, { board: HIDDEN_BOARD });
  const store = ensureArtifactStore(r.ctx);
  const anchor = { page: 'pg_1', rect: { x: 40, y: 90, w: 200, h: 200 }, point: { x: 0.5, y: 0.5 }, text: '' };
  await store.addComment(SLUG, { anchor: { ...anchor, kind: 'item', id: 'n1' }, body: 'unseen comment' } as never);
  await store.addComment(SLUG, { anchor: { ...anchor, kind: 'area', ids: ['n1'] }, body: 'unseen area comment' } as never);
  await store.addComment(SLUG, { anchor: { ...anchor, kind: 'item', id: 'n2' }, body: 'Shown comment' } as never);

  const png = await r.run({ kind: 'board-png', slug: SLUG, options: opts(PAGE, { scale: 1 }) });
  assert.equal(png.state, 'done', JSON.stringify(png));
  assert.ok((r.seen[0]?.width ?? 9_999) < 2_200, 'what is hidden takes no room');
  const pdf = await r.run({ kind: 'board-pdf', slug: SLUG, options: opts(PAGE, { includeComments: true }) });
  assert.equal(pdf.state, 'done', JSON.stringify(pdf));
  assert.deepEqual(r.seen.slice(1).map((one) => one.file), ['.dc/board-0.html', '.dc/comments-0-0.html', '.dc/board-1.html'], 'a page for First and one for Folded');
  assert.match(JSON.stringify(pdf), /2 comments aren't in the PDF/);
  assert.doesNotMatch(JSON.stringify(pdf), /outside every section/, 'a hidden item is not one the PDF left out');
  assert.ok(r.seen[2]?.html.includes('Shown comment'));
  assert.equal((await r.run({ kind: 'board-svg', slug: SLUG, options: opts(PAGE) })).state, 'done');
  const svg = await readFile(path.join(r.out, 'ideas.svg'), 'utf8');
  assert.match(svg, />plain note</);
  assert.match(svg, />1 item</);
  for (const text of [svg, ...r.seen.map((one) => one.html)]) assert.doesNotMatch(text, HIDDEN_WORDS);
  assert.ok(r.seen.every((one) => one.resources.length === 0));

  for (const what of [{ scope: 'section', page: 'pg_1', section: 's2' }, { scope: 'selection', page: 'pg_1', ids: ['n1', 'l1'] }]) {
    for (const kind of ['board-png', 'board-pdf', 'board-svg']) assert.equal((await r.call('POST', '/export-jobs', { kind, slug: SLUG, options: opts(what) })).status, 404, `${kind} ${what.scope}`);
  }
  // The ZIP is the board itself: what is hidden is still there to be shown again.
  assert.equal((await r.run({ kind: 'board-zip', slug: SLUG })).state, 'done');
  const zip = readZip(await readFile(path.join(r.out, 'ideas.zip')));
  assert.equal(zip.find((entry) => entry.name.endsWith('board.json'))?.data.toString('utf8'), JSON.stringify(HIDDEN_BOARD));
});

test('a page with everything on it hidden is refused with its own sentence, never saved as a picture of nothing', async (t) => {
  const r = await rig(t, { board: { schema: BOARD.schema, pages: [{ id: 'pg_1', title: 'Plan', items: [{ id: 'n1', type: 'sticky', x: 0, y: 0, text: 'unseen', hidden: true }] }] } });
  for (const kind of ['board-png', 'board-pdf', 'board-svg']) {
    const answer = await r.call('POST', '/export-jobs', { kind, slug: SLUG, options: opts(PAGE) });
    assert.deepEqual([answer.status, answer.message], [422, BOARD_ALL_HIDDEN_SENTENCE]);
  }
});

test('a hidden data part is not drawn for the ZIP, and is not counted as one that could not be', async (t) => {
  const asked: string[] = [];
  t.after(registerPartPictures({ claims: () => true, message: () => ({ light: '', dark: '' }), page: async () => ({ rev: 'r', draw: async (part) => (asked.push(part), { light: PART_SVG, dark: PART_SVG, asOf: null }) }) }));
  const part = (id: string, name: string, more: Record<string, unknown> = {}) => ({ id, type: 'data-part', x: 0, y: 0, w: 300, h: 200, ref: `sales#${name}`, ...more });
  const r = await rig(t, { board: { schema: BOARD.schema, pages: [{ id: 'pg_1', title: 'Plan', items: [part('a', 'revenue'), part('b', 'costs', { hidden: true })] }] } });
  const zipped = await r.run({ kind: 'board-zip', slug: SLUG });
  assert.equal(zipped.state, 'done', JSON.stringify(zipped));
  assert.deepEqual([...new Set(asked)], ['revenue']);
  assert.doesNotMatch(JSON.stringify(zipped), /in the ZIP as a picture/);
});
