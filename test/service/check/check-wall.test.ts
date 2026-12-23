// The check per wall (library and canvas AD-C4, WP-C3; playbook PB-3): `dc check --wall <id>` and the run
// route's `{ wall }` check only the screens that wall shows and save its picture as wall-<id>.png; a wall
// holding more than SCREENS_PER_WALL_MAX screens is a `wall-full` warning naming the first screen past it.
// Mutation named in LIB §Q: the wall-full finding (screen 41 on one wall).

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { parseFindingData, severityOf, withMessage } from '../../../src/shared/checks.ts';
import { LAYOUT_SCHEMA, serializeLayout } from '../../../src/shared/layout-json.ts';
import { SCREENS_PER_WALL_MAX } from '../../../src/shared/limits.ts';
import type { CheckFindingData, DesignJson, Screen } from '../../../src/shared/types.ts';
import { CheckUsageError, runCheck, type RunCheckInput } from '../../../src/service/check/engine.ts';
import { layoutFindings } from '../../../src/service/check/layout-findings.ts';
import type { PlannedArtboard, RenderDeps } from '../../../src/service/check/render.ts';
import { formatCheckText, nextBatchLine, parseArgs } from '../../../src/service/check/report-text.ts';
import { CHECK_WALL_GONE_MESSAGE, CHECK_WALL_NOT_CANVAS_MESSAGE, ensureChecksService } from '../../../src/service/check/service.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerChecksRoutes } from '../../../src/service/routes/checks.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const LAPTOP = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };
const GOOD = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>x</title></head><body><p>Hi</p></body></html>';

const screen = (id: string, over: Partial<Screen> = {}): Screen => ({ id, title: id, file: `screens/${id}.html`, ...over });
const designOf = (screens: Screen[], walls?: { id: string; name: string }[]): DesignJson =>
  ({ version: 1, kind: 'canvas', title: 'Shop', created: '2026-12-01T00:00:00.000Z', updated: '2026-12-01T00:00:00.000Z', viewports: [LAPTOP], screens, tweaks: [], comments: [], ...(walls ? { walls } : {}) }) as unknown as DesignJson;

// ---- wall-hidden ----

const POST = { id: 'post', label: 'Post', width: 1080, height: 1350 };
const STORY = { id: 'story', label: 'Story', width: 1080, height: 1920 };
const sized = (screens: Screen[]): DesignJson => ({ ...designOf(screens), viewports: [POST, STORY] }) as DesignJson;
const hiddenIn = (screens: Screen[]): string[] =>
  layoutFindings({ design: sized(screens), file: { kind: 'absent' } }).filter((finding) => finding.code === 'wall-hidden').map((finding) => withMessage(finding).message);
const row = { row: { key: 'set', name: 'Set' } };
const flow = { flow: { key: 'buy', name: 'Buy' } };

test('wall-hidden: a compare row whose screens share both sizes is quiet, for Show at reaches them', () => {
  assert.deepEqual(hiddenIn([screen('home-a', row), screen('home-b', row), screen('home-c', row)]), []);
  assert.deepEqual(hiddenIn([screen('one', { ...row, viewports: ['post'] }), screen('two', { ...row, viewports: ['post'] })]), []);
  // Outside a grouped row every size is drawn.
  assert.deepEqual(hiddenIn([screen('one'), screen('two', { viewports: ['post'] })]), []);
});

test('wall-hidden: a row names only the screen with a size the others lack', () => {
  const findings = layoutFindings({ design: sized([screen('one', { ...row, viewports: ['post'] }), screen('two', row)]), file: { kind: 'absent' } });
  assert.equal(findings.length, 1);
  const [finding] = findings as [CheckFindingData];
  assert.equal(finding.code, 'wall-hidden');
  assert.equal(finding.screen, 'two');
  assert.equal(severityOf(finding.code), 'warning');
  assert.equal(finding.detail, undefined, 'the list is in the sentence, so it is not printed twice');
  assert.equal(withMessage(finding).message, 'Row "Set" is shown at Post, and these boards can\'t be shown on the wall: "two" at Story. Give its screens the same sizes, or take the "row" mark off to see every size.');
});

test('wall-hidden: a flow or directions are named only for a size Show at cannot reach', () => {
  assert.deepEqual(hiddenIn([screen('one', flow), screen('two', flow)]), [], 'every size is shared: Show at reaches it');
  assert.deepEqual(hiddenIn([screen('one', flow), screen('two', { ...flow, viewports: ['post'] })]), ['Flow "Buy" is shown at Post, and these boards can\'t be shown on the wall: "one" at Story. Give its steps the same sizes.']);
  const home = screen('home', { viewports: ['post'] });
  const tall = screen('home-a', { viewports: ['story'], direction: { of: 'home', letter: 'A', name: 'Tall' } });
  assert.deepEqual(hiddenIn([home, tall]), ['The directions of "home" are shown at Post, and these boards can\'t be shown on the wall: "home-a" at Story. Give the directions the original\'s sizes.']);
});

/** Screens at both sizes and one at Post alone, so only Post is shared. */
const mixedRow = (count: number): Screen[] => [...Array.from({ length: count }, (_, index) => screen(`s${index + 1}`, row)), screen('small', { ...row, viewports: ['post'] })];

test('wall-hidden: a long list is cut to three screens and a count', () => {
  const [sentence] = hiddenIn(mixedRow(8));
  assert.match(sentence ?? '', /"s1" at Story; "s2" at Story; "s3" at Story; and 5 more\./);
});

test('wall-hidden: the sentence survives a saved report', () => {
  const [finding] = layoutFindings({ design: sized(mixedRow(1)), file: { kind: 'absent' } }) as [CheckFindingData];
  const read = parseFindingData(JSON.parse(JSON.stringify(finding)) as unknown);
  assert.equal(withMessage(read as CheckFindingData).message, withMessage(finding).message);
});

// ---- wall-full ----

test(`wall-full: screen ${SCREENS_PER_WALL_MAX + 1} on one wall is a warning naming it and how many are past the cap`, () => {
  const screens = Array.from({ length: SCREENS_PER_WALL_MAX + 3 }, (_, index) => screen(`s${index + 1}`));
  const findings = layoutFindings({ design: designOf(screens), file: { kind: 'absent' } });
  assert.deepEqual(findings, [{ code: 'wall-full', file: 'design.json', viewport: null, screen: `s${SCREENS_PER_WALL_MAX + 1}`, params: { wallTo: 'Main', count: 3, max: SCREENS_PER_WALL_MAX } }]);
  const [finding] = findings as [CheckFindingData];
  assert.equal(severityOf(finding.code), 'warning');
  assert.equal(withMessage(finding).message, `Main shows up to ${SCREENS_PER_WALL_MAX} screens, so 3 screens from "s${SCREENS_PER_WALL_MAX + 1}" on aren't on it. Put them on another wall.`);

  // Exactly at the cap: nothing.
  assert.deepEqual(layoutFindings({ design: designOf(screens.slice(0, SCREENS_PER_WALL_MAX)), file: { kind: 'absent' } }), []);
  // One past it reads in the singular.
  const one = layoutFindings({ design: designOf(screens.slice(0, SCREENS_PER_WALL_MAX + 1)), file: { kind: 'absent' } });
  assert.equal(withMessage(one[0] as CheckFindingData).message, `Main shows up to ${SCREENS_PER_WALL_MAX} screens, so "s${SCREENS_PER_WALL_MAX + 1}" isn't on it. Put it on another wall.`);
});

test("wall-full counts the user's arrangement: screens the user moved onto a wall fill it too, and a page never has it", () => {
  const screens = [...Array.from({ length: SCREENS_PER_WALL_MAX }, (_, index) => screen(`a${index + 1}`, { wall: 'site' })), screen('b1', { wall: 'admin' }), screen('b2', { wall: 'admin' })];
  const design = designOf(screens, [{ id: 'site', name: 'Site' }, { id: 'admin', name: 'Admin' }]);
  assert.deepEqual(layoutFindings({ design, file: { kind: 'absent' } }), []);
  const text = serializeLayout({ schema: LAYOUT_SCHEMA, screenWall: { b2: 'site' } });
  const findings = layoutFindings({ design, file: { kind: 'text', text } }).filter((finding) => finding.code === 'wall-full');
  assert.deepEqual(findings.map((finding) => [finding.screen, finding.params?.wallTo, finding.params?.count]), [['b2', 'Site', 1]]);
  // An unreadable arrangement still reports the agent's own walls.
  const unread = layoutFindings({ design: designOf(Array.from({ length: SCREENS_PER_WALL_MAX + 1 }, (_, index) => screen(`s${index + 1}`))), file: { kind: 'text', text: '{' } });
  assert.deepEqual(unread.map((finding) => finding.code), ['layout-file-edited', 'wall-full']);
  assert.deepEqual(layoutFindings({ design: { ...designOf(screens), kind: 'page' } as DesignJson, file: { kind: 'absent' } }), []);
});

// ---- the run ----

const WALLS_JSON = {
  version: 1,
  kind: 'canvas',
  title: 'Shop',
  viewports: [LAPTOP],
  walls: [
    { id: 'site', name: 'Site' },
    { id: 'admin', name: 'Admin' },
  ],
  screens: [
    { id: 'home', title: 'Home', wall: 'site' },
    { id: 'users', title: 'Users', wall: 'admin' },
    { id: 'roles', title: 'Roles', wall: 'admin' },
    { id: 'about', title: 'About', wall: 'site' },
  ],
};

const canvas = async (t: TestContext, json: object = WALLS_JSON, extra: Record<string, string> = {}): Promise<string> => {
  const tmp = await useTmpRoot(t);
  const files: Record<string, string | object> = { 'design.json': json, ...extra };
  for (const entry of (json as { screens: { id: string }[] }).screens) files[`screens/${entry.id}.html`] = GOOD;
  return tmp.writeDesign('shop', files);
};

const run = async (dir: string, over: Partial<RunCheckInput>): Promise<{ result: Awaited<ReturnType<typeof runCheck>>; plan: readonly PlannedArtboard[] }> => {
  let plan: readonly PlannedArtboard[] = [];
  const result = await runCheck({
    designDir: dir,
    slug: 'shop',
    tool: 'cli',
    browserPath: '/never-started',
    probeSource: '',
    platform: process.platform,
    isRoot: false,
    now: () => new Date('2026-12-01T10:00:00.000Z'),
    render: async (deps: RenderDeps) => {
      plan = deps.plan;
      return { artboards: [], findings: [], notRendered: 0, stoppedBy: null, unavailable: false };
    },
    ...over,
  });
  return { result, plan };
};

test('--wall checks only the screens that wall shows and saves wall-<id>.png; the text names the wall and the others', async (t) => {
  const dir = await canvas(t);
  const { result, plan } = await run(dir, { wall: 'admin' });
  assert.deepEqual(plan.map((art) => art.screen), ['users', 'roles']);
  assert.ok(result.wall !== null);
  assert.equal(path.basename(result.wall.path), 'wall-admin.png');
  assert.deepEqual([result.wall.name, result.wall.others], ['Admin', ['site']]);
  assert.match(result.report.render?.wall ?? '', /\/wall-admin\.png$/);
  // The report keeps the picture (it is not dropped as an orphan) and records it.
  assert.ok((await readFile(result.wall.path)).length > 0);
  const text = formatCheckText({ report: result.report, design: result.design, pngs: result.pngs, reportPath: result.reportPath, wall: result.wall, batch: result.batch });
  assert.ok(text.includes('  The wall "Admin" as the user sees it.'), text);
  assert.ok(text.includes('  Other walls: site. Check one with dc check shop --wall <id>.'), text);

  // A name works too, ignoring case.
  assert.deepEqual((await run(dir, { wall: 'SITE' })).plan.map((art) => art.screen), ['home', 'about']);
});

test('without --wall every screen is checked and wall.png is the first wall as the user ordered them', async (t) => {
  const dir = await canvas(t, WALLS_JSON, { 'layout.json': serializeLayout({ schema: LAYOUT_SCHEMA, walls: { order: ['admin', 'site'] } }) });
  const { result, plan } = await run(dir, {});
  assert.deepEqual(plan.map((art) => art.screen), ['home', 'users', 'roles', 'about']);
  assert.ok(result.wall !== null);
  assert.equal(path.basename(result.wall.path), 'wall.png');
  assert.deepEqual([result.wall.name, result.wall.others], ['Admin', ['site']]);
});

test('a canvas with one wall reads as before: wall.png, the whole canvas, no other walls named', async (t) => {
  const dir = await canvas(t, { ...WALLS_JSON, walls: undefined, screens: WALLS_JSON.screens.map(({ wall: _wall, ...rest }) => rest) });
  const { result } = await run(dir, {});
  assert.ok(result.wall !== null);
  assert.equal(path.basename(result.wall.path), 'wall.png');
  assert.equal(result.wall.name, undefined);
  const text = formatCheckText({ report: result.report, design: result.design, pngs: result.pngs, reportPath: result.reportPath, wall: result.wall, batch: result.batch });
  assert.ok(text.includes('  The whole canvas as the user sees it.'), text);
  assert.ok(!text.includes('Other walls'), text);
});

test('--wall refuses a wall that is not there, a screen on another wall, and a page', async (t) => {
  const dir = await canvas(t);
  await assert.rejects(run(dir, { wall: 'nope' }), (error: unknown) => error instanceof CheckUsageError && error.message === 'There is no wall "nope" in this design.');
  await assert.rejects(run(dir, { wall: 'admin', screens: ['home'] }), (error: unknown) => error instanceof CheckUsageError && error.message === 'The screen "home" isn\'t on the wall "Admin".');
  await assert.rejects(run(dir, { wall: 'admin', fromScreen: 'about' }), CheckUsageError);
  const tmp = await useTmpRoot(t);
  const page = await tmp.writeDesign('doc', { 'design.json': { version: 1, kind: 'page', viewports: [LAPTOP] }, 'index.html': GOOD });
  await assert.rejects(run(page, { wall: 'main' }), CheckUsageError);
});

test('a wall past 24 artboards is checked in batches, and the next command keeps --wall', async (t) => {
  const ids = Array.from({ length: 30 }, (_, index) => `s${index + 1}`);
  const json = { ...WALLS_JSON, screens: [...WALLS_JSON.screens, ...ids.map((id) => ({ id, title: id, wall: 'admin' }))] };
  const dir = await canvas(t, json);
  const { result, plan } = await run(dir, { wall: 'admin' });
  assert.equal(plan.length, 24);
  assert.ok(plan.every((art) => art.screen !== 'home' && art.screen !== 'about'));
  assert.deepEqual(result.batch, { drawn: 24, total: 32, next: 's23', wall: 'admin' });
  assert.equal(nextBatchLine('shop', { drawn: 24, total: 32, next: 's23', wall: 'admin' }), '24 of 32 artboards drawn. Next: dc check shop --wall admin --from-screen s23');
  const second = await run(dir, { wall: 'admin', fromScreen: 's23' });
  assert.deepEqual(second.plan.map((art) => art.screen), ids.slice(22));
});

test('dc check --wall: parsed, refused with --static, with --system, and with a bad id', () => {
  assert.deepEqual(parseArgs(['check', 'shop', '--wall', 'admin']), { kind: 'check', root: null, target: 'shop', screens: [], staticOnly: false, json: false, fromScreen: null, wall: 'admin' });
  assert.equal((parseArgs(['check', 'shop', '--wall=admin', '--from-screen', 's3']) as { wall?: string }).wall, 'admin');
  assert.deepEqual(parseArgs(['check', 'shop', '--wall', '../x']), { kind: 'error', message: '--wall needs a wall id such as main.' });
  assert.deepEqual(parseArgs(['check', 'shop', '--wall', 'a', '--wall', 'b']), { kind: 'error', message: 'Give --wall only once.' });
  assert.equal(parseArgs(['check', 'shop', '--wall', 'admin', '--static']).kind, 'error');
  assert.equal(parseArgs(['check', '--system', 'acme', '--wall', 'admin']).kind, 'error');
});

// ---- the route ----

test('POST checks/run { wall } passes the wall to the run; a wall that is gone, a page and a bad id are refused before any job', async (t) => {
  const tmp = await useTmpRoot(t);
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const asked: (string | undefined)[] = [];
  ensureChecksService(ctx, {
    resolveBrowser: () => ({ path: '/usr/bin/fake-chrome', source: 'detected' }),
    probeSource: () => '/* probe */',
    runCheck: async (input) => {
      asked.push(input.wall);
      return { report: {} as never, reportPath: null, pngs: [], wall: null, design: {} as never, entryCount: 0, batch: null };
    },
  });
  const router = createRouter({ token: 'wall-check-token-0123456789', log: ctx.log });
  registerChecksRoutes(router, ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const post = (slug: string, body: unknown, token = 'wall-check-token-0123456789'): Promise<Response> =>
    fetch(`http://127.0.0.1:${port}/designs/${slug}/checks/run`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });

  const files: Record<string, string | object> = { 'design.json': WALLS_JSON };
  for (const entry of WALLS_JSON.screens) files[`screens/${entry.id}.html`] = GOOD;
  await tmp.writeDesign('shop', files);
  await tmp.writeDesign('doc', { 'design.json': { version: 1, kind: 'page', viewports: [LAPTOP] }, 'index.html': GOOD });

  assert.equal((await post('shop', { wall: 'admin' }, 'wrong')).status, 401);
  const gone = await post('shop', { wall: 'archive' });
  assert.equal(gone.status, 422);
  assert.equal(((await gone.json()) as { message: string }).message, CHECK_WALL_GONE_MESSAGE);
  const page = await post('doc', { wall: 'main' });
  assert.equal(page.status, 422);
  assert.equal(((await page.json()) as { message: string }).message, CHECK_WALL_NOT_CANVAS_MESSAGE);
  for (const body of [{ wall: '../admin' }, { wall: 7 }, { wall: 'admin', more: 1 }]) assert.equal((await post('shop', body)).status, 400, JSON.stringify(body));
  assert.deepEqual(asked, [], 'nothing refused started a job');

  const ok = await post('shop', { wall: 'admin' });
  assert.equal(ok.status, 200);
  for (let waited = 0; waited < 2000 && asked.length === 0; waited += 20) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(asked, ['admin']);
});
