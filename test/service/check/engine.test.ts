// runCheck without a browser, with --static, and with bad input: the paths that never start Chrome.

import assert from 'node:assert/strict';
import { chmod, mkdir, readdir, readFile, rm, symlink } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { CheckInterrupted, CheckUsageError, runCheck, type RunCheckInput } from '../../../src/service/check/engine.ts';
import { decodePng, encodePng, type DecodedPng } from '../../../src/service/check/png-stitch.ts';
import { CHECK_RUN_DEADLINE_MS, type RenderDeps } from '../../../src/service/check/render.ts';
import { allFindings, exitCodeOf, formatCheckText, jsonOutput, parseArgs, resultLine } from '../../../src/service/check/report-text.ts';
import { planWallPicture, WALL_PICTURE_BUDGET_MS } from '../../../src/service/check/wall-picture.ts';
import { parseCheckReportText } from '../../../src/shared/checks.ts';
import { NO_CHOICES, planWall, wallRowPlans } from '../../../src/shared/wall-rows.ts';
import type { DesignJson } from '../../../src/shared/types.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const GOOD = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Home</title></head><body><p>Hi</p></body></html>';
const designJson = (kind: 'canvas' | 'page', ids: string[] = ['home']): object => ({
  version: 1,
  kind,
  title: 'Demo',
  created: '2026-11-01T10:00:00.000Z',
  updated: '2026-11-01T10:00:00.000Z',
  viewports: [{ id: 'laptop', label: 'Laptop', width: 1280, height: 800 }],
  screens: kind === 'canvas' ? ids.map((id) => ({ id, title: id, file: `screens/${id}.html` })) : [],
  designSystem: { confirmed: false },
});
const input = (dir: string, over: Partial<RunCheckInput> = {}): RunCheckInput => ({
  designDir: dir,
  slug: 'demo',
  tool: 'cli',
  browserPath: null,
  probeSource: '',
  platform: process.platform,
  isRoot: false,
  now: () => new Date('2026-11-08T10:15:00.000Z'),
  ...over,
});

test('no browser: the render is "unavailable" with a note, the report is written, and the exit follows the files', async (t) => {
  const tmp = await useTmpRoot(t);
  const dir = await tmp.writeDesign('demo', { 'design.json': designJson('canvas'), 'screens/home.html': GOOD });
  const result = await runCheck(input(dir));
  assert.equal(result.report.render?.state, 'unavailable');
  assert.equal(result.report.render?.browser, null);
  assert.deepEqual(result.report.render?.findings.map((finding) => finding.code), ['browser-missing']);
  assert.equal(result.pngs.length, 0);
  assert.ok(parseCheckReportText(await tmp.read('demo/.chamber/check.json')));
  assert.equal(exitCodeOf(allFindings(result.report, result.design.viewports)), 0);
  const text = formatCheckText({ report: result.report, design: result.design, pngs: [], reportPath: result.reportPath });
  assert.match(text, /No Chrome, Edge or Chromium was found, so nothing was rendered\. The file checks above still apply\./);
  assert.ok(!text.includes('Look at your work'));
  // With an error in the files the exit is 1 even though nothing rendered.
  await tmp.write('demo/design.json', designJson('canvas', ['home', 'gone']));
  const broken = await runCheck(input(dir));
  assert.equal(exitCodeOf(allFindings(broken.report, broken.design.viewports)), 1);
});

test('--static writes nothing and has no render part', async (t) => {
  const tmp = await useTmpRoot(t);
  const dir = await tmp.writeDesign('demo', { 'design.json': designJson('page', []), 'index.html': GOOD });
  const result = await runCheck(input(dir, { staticOnly: true, browserPath: '/usr/bin/never-started' }));
  assert.equal(result.report.render, null);
  assert.equal(result.reportPath, null);
  assert.equal((await readdir(dir)).includes('.chamber'), false);
});

test('an unknown screen, or a screen filter on a page, is a usage error', async (t) => {
  const tmp = await useTmpRoot(t);
  const canvas = await tmp.writeDesign('canvas', { 'design.json': designJson('canvas'), 'screens/home.html': GOOD });
  await assert.rejects(() => runCheck(input(canvas, { screens: ['nope'], staticOnly: true })), (error: unknown) => error instanceof CheckUsageError && error.message === 'There is no screen "nope" in this design.');
  const page = await tmp.writeDesign('page', { 'design.json': designJson('page', []), 'index.html': GOOD });
  await assert.rejects(() => runCheck(input(page, { screens: ['home'], staticOnly: true })), CheckUsageError);
});

test('a browser that cannot be driven is a "failed" render with a way forward, not a crash', async (t) => {
  const tmp = await useTmpRoot(t);
  const dir = await tmp.writeDesign('demo', { 'design.json': designJson('canvas'), 'screens/home.html': GOOD });
  // `true` starts and exits at once: the pipe closes, so it never answers Browser.getVersion.
  const result = await runCheck(input(dir, { browserPath: process.platform === 'win32' ? 'cmd.exe' : '/usr/bin/true' }));
  assert.equal(result.report.render?.state, 'failed');
  const failure = result.report.render?.findings.find((finding) => finding.code === 'render-failed');
  assert.equal(failure?.detail, "This browser build can't be driven. Set another browser in Settings.");
  assert.equal(failure?.file, null);
  const text = formatCheckText({ report: result.report, design: result.design, pngs: [], reportPath: result.reportPath });
  assert.match(text, /This design could not be rendered\./);
});

test('cancelling while the browser is still starting ends the run at once and leaves no browser behind', { skip: process.platform === 'win32' ? 'needs a POSIX shell script as the browser' : false }, async (t) => {
  const tmp = await useTmpRoot(t);
  const dir = await tmp.writeDesign('demo', { 'design.json': designJson('canvas'), 'screens/home.html': GOOD });
  // A browser that starts, stays alive and never answers on the pipe (a cold start that never finishes).
  const pidFile = tmp.at('browser.pid');
  const script = await tmp.write('hung-browser.sh', `#!/bin/sh\necho $$ > '${pidFile}'\nexec sleep 300\n`);
  await chmod(script, 0o755);
  const controller = new AbortController();
  const running = runCheck(input(dir, { browserPath: script, signal: controller.signal }));
  const failure = assert.rejects(running, (error: unknown) => error instanceof CheckInterrupted);
  let pid = 0;
  for (let waited = 0; pid === 0 && waited < 5000; waited += 25) {
    pid = Number((await readFile(pidFile, 'utf8').catch(() => '')).trim()) || 0;
    if (pid === 0) await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.ok(pid > 0, 'the browser started');
  const started = Date.now();
  controller.abort();
  await failure;
  assert.ok(Date.now() - started < 5000, `interrupted promptly, not after the 60 s launch window (${Date.now() - started} ms)`);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.throws(() => process.kill(pid, 0), 'the browser process is gone');
  assert.equal(await readFile(`${dir}/.chamber/check.json`, 'utf8').catch(() => null), null, 'no report was written');
});

test('result line wording', () => {
  assert.equal(resultLine({ errors: 0, warnings: 0, notes: 0 }), 'Result: no errors or warnings.');
  assert.equal(resultLine({ errors: 1, warnings: 2, notes: 0 }), 'Result: 1 error, 2 warnings.');
  assert.equal(resultLine({ errors: 0, warnings: 0, notes: 3 }), 'Result: no errors or warnings, 3 notes.');
});

test('arguments', () => {
  assert.deepEqual(parseArgs(['check', 'demo']), { kind: 'check', root: null, target: 'demo', screens: [], staticOnly: false, json: false, fromScreen: null, wall: null });
  assert.deepEqual(parseArgs(['--root', '/d', 'check', 'demo', '--screen', 'a', '--screen=b', '--static', '--json']), { kind: 'check', root: '/d', target: 'demo', screens: ['a', 'b'], staticOnly: true, json: true, fromScreen: null, wall: null });
  assert.deepEqual(parseArgs(['--root=/d', 'check', 'demo']), { kind: 'check', root: '/d', target: 'demo', screens: [], staticOnly: false, json: false, fromScreen: null, wall: null });
  assert.equal(parseArgs([]).kind, 'help');
  assert.equal(parseArgs(['-h']).kind, 'help');
  assert.equal(parseArgs(['--root', 'a', '--root', 'b', 'check', 'x']).kind, 'error');
  assert.equal(parseArgs(['--root']).kind, 'error');
  assert.equal(parseArgs(['check']).kind, 'error');
  assert.equal(parseArgs(['check', 'a', 'b']).kind, 'error');
  assert.equal(parseArgs(['check', 'a', '--bogus']).kind, 'error');
  assert.equal(parseArgs(['run', 'a']).kind, 'error');
  assert.equal(parseArgs(['check', 'a', '--screen']).kind, 'error');
});

test('KI-8: when errors fill the budget no empty "Warnings" heading follows', async (t) => {
  const tmp = await useTmpRoot(t);
  const ids = Array.from({ length: 11 }, (_, i) => `s${i}`);
  const files: Record<string, string> = { 'design.json': designJson('canvas', ids) as never };
  // 33 remote files (errors) and a missing title in every screen (warnings).
  for (const id of ids) files[`screens/${id}.html`] = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head><body>${[1, 2, 3].map((n) => `<img alt="" src="https://a.example/${id}-${n}.png">`).join('')}</body></html>`;
  const dir = await tmp.writeDesign('demo', files);
  const result = await runCheck(input(dir, { staticOnly: true }));
  const text = formatCheckText({ report: result.report, design: result.design, pngs: [], reportPath: '/x/check.json' });
  assert.equal(text.split('\n').filter((line) => /^ {2}\d+\. /.test(line)).length, 30);
  assert.ok(text.includes('\nErrors\n'));
  assert.ok(!text.includes('\nWarnings\n'), 'a heading with nothing under it reads as "no warnings"');
  assert.match(text, /\nand 14 more in \/x\/check\.json\n/);
});

test('the text report caps at 30 findings and points at the full report', async (t) => {
  const tmp = await useTmpRoot(t);
  const files: Record<string, string> = { 'design.json': designJson('canvas', Array.from({ length: 12 }, (_, i) => `s${i}`)) as never };
  for (let i = 0; i < 12; i += 1) files[`screens/s${i}.html`] = '<html><body><img src="https://a.example/1.png"><img src="https://a.example/2.png"><img src="https://a.example/3.png"></body></html>';
  const dir = await tmp.writeDesign('demo', files);
  const result = await runCheck(input(dir, { staticOnly: true }));
  const text = formatCheckText({ report: result.report, design: result.design, pngs: [], reportPath: '/x/check.json' });
  const numbered = text.split('\n').filter((line) => /^ {2}\d+\. /.test(line));
  assert.equal(numbered.length, 30);
  assert.match(text, /\nand \d+ more in \/x\/check\.json\n/);
  assert.ok(jsonOutput({ report: result.report, design: result.design, pngs: [], reportPath: null }).includes('"counts"'));
});

test('the run deadline starts when runCheck starts, not after the file checks, and reaches the render loop', async (t) => {
  const tmp = await useTmpRoot(t);
  const dir = await tmp.writeDesign('demo', { 'design.json': designJson('canvas'), 'screens/home.html': GOOD });
  const entryAt = 1_800_000_000_000;
  // Every read of the clock moves it on, so the file checks (which read it for their own budget) and
  // anything after them see a later time than the engine's first read.
  let reads = 0;
  t.mock.method(Date, 'now', () => entryAt + 1000 * reads++);
  let seen: RenderDeps | null = null;
  await runCheck(
    input(dir, {
      browserPath: '/never-started',
      render: (deps) => {
        seen = deps;
        return Promise.resolve({ artboards: [], findings: [], notRendered: deps.plan.length, stoppedBy: 'budget', unavailable: false });
      },
    }),
  );
  assert.ok(seen !== null, 'the engine called the render loop');
  // A canvas with a plan is wall-eligible, so the render gives up the picture's budget share up front.
  assert.equal((seen as RenderDeps).deadlineAt, entryAt + CHECK_RUN_DEADLINE_MS - WALL_PICTURE_BUDGET_MS);
});

// ---- The wall picture (flow-rows-technical §6.4, §11) ----

const solid = (width: number, height: number, r: number, g: number, b: number): DecodedPng => ({
  width,
  height,
  channels: 3,
  rows: Array.from({ length: height }, () => Buffer.from(Array.from({ length: width }, () => [r, g, b]).flat())),
});

/** A render seam that draws the first planned artboard as a solid grey PNG. */
const renderFirst = (grey = 0x80): NonNullable<RunCheckInput['render']> => async (deps) => {
  const art = deps.plan[0];
  if (art === undefined) return { artboards: [], findings: [], notRendered: 0, stoppedBy: null, unavailable: false };
  const rel = await deps.savePng(art, 1, 1, encodePng(solid(art.viewport.width, art.viewport.height, grey, grey, grey)));
  return {
    artboards: [{ screen: art.screen, viewport: art.viewport.id, width: art.viewport.width, height: art.viewport.height, docHeight: art.viewport.height, pngs: [rel], ok: true, ms: 1 }],
    findings: [],
    notRendered: 0,
    stoppedBy: null,
    unavailable: false,
  };
};

const wallNotes = (report: { render: { findings: { code: string; params?: { wall?: string } }[] } | null }): { wall?: string }[] =>
  (report.render?.findings ?? []).filter((finding) => finding.code === 'wall-picture-failed').map((finding) => finding.params ?? {});

/** The first board's box in the picture, recomputed from the design (geometry is independent of the source). */
const firstBoardBox = (design: DesignJson): { x: number; y: number; width: number; height: number } => {
  const rows = wallRowPlans(design.screens, planWall(design.screens, design.viewports, NO_CHOICES));
  const plan = planWallPicture({ rows, viewports: design.viewports, sourceOf: () => ({ kind: 'not-checked' }) });
  assert.ok(!('error' in plan));
  const board = plan.items.find((item) => item.kind === 'board');
  assert.ok(board !== undefined && board.kind === 'board');
  return board.box;
};

test('a canvas render writes wall.png, names it in check.json, keeps it through finish, and lists it first', async (t) => {
  const tmp = await useTmpRoot(t);
  const dir = await tmp.writeDesign('demo', { 'design.json': designJson('canvas', ['home']), 'screens/home.html': GOOD });
  const result = await runCheck(input(dir, { browserPath: '/never-started', render: renderFirst() }));
  assert.ok(result.wall !== null);
  assert.ok(result.wall.path.endsWith('wall.png'));
  const stored = parseCheckReportText(await tmp.read('demo/.chamber/check.json'));
  assert.ok(stored !== null);
  assert.match(stored.render?.wall ?? '', /^\.chamber\/check\/r-\d{14}-[0-9a-f]{6}\/wall\.png$/);
  assert.equal(stored.render?.wall, result.report.render?.wall);
  // finish kept the wall beside the artboard; pngs stays artboard-only.
  const names = await readdir(path.join(dir, path.dirname(result.report.render?.wall ?? '')));
  assert.ok(names.includes('wall.png'));
  assert.ok(names.some((name) => name.startsWith('home@laptop')));
  assert.equal(result.pngs.length, 1);
  assert.ok(!result.pngs.some((png) => png.endsWith('wall.png')));
  const text = formatCheckText({ report: result.report, design: result.design, pngs: result.pngs, reportPath: result.reportPath, wall: result.wall });
  assert.match(text, /Wall: .*wall\.png\n {2}The whole canvas as the user sees it\. Check that options sit side by side in rows and flows read left to right\./);
  assert.ok(text.indexOf('Wall:') < text.indexOf('Look at your work'));
  const json = JSON.parse(jsonOutput({ report: result.report, design: result.design, pngs: result.pngs, reportPath: result.reportPath, wall: result.wall })) as { wall: { path: string; small: boolean } };
  assert.equal(json.wall.path, result.wall.path);
  assert.equal(typeof json.wall.small, 'boolean');
  assert.equal(exitCodeOf(allFindings(result.report, result.design.viewports)), 0);
});

test('--static, a page, no browser and an empty plan write no wall picture', async (t) => {
  const tmp = await useTmpRoot(t);
  const canvas = await tmp.writeDesign('canvas', { 'design.json': designJson('canvas', ['home']), 'screens/home.html': GOOD });
  assert.equal((await runCheck(input(canvas, { staticOnly: true, browserPath: '/never-started' }))).wall, null);
  assert.equal((await runCheck(input(canvas))).wall, null);
  const page = await tmp.writeDesign('page', { 'design.json': designJson('page', []), 'index.html': GOOD });
  const pageRun = await runCheck(input(page, { browserPath: '/never-started', render: renderFirst() }));
  assert.equal(pageRun.wall, null);
  assert.equal(pageRun.report.render?.wall, undefined);
  const empty = await tmp.writeDesign('empty', { 'design.json': designJson('canvas', ['gone']) });
  assert.equal((await runCheck(input(empty, { browserPath: '/never-started', render: renderFirst() }))).wall, null);
});

test('a too-large plan, a write failure and an expired budget each give one note, exit unchanged', async (t) => {
  const tmp = await useTmpRoot(t);
  const dir = await tmp.writeDesign('demo', { 'design.json': designJson('canvas', ['home']), 'screens/home.html': GOOD });

  const tooLarge = await runCheck(input(dir, { browserPath: '/never-started', render: renderFirst(), picturePlan: () => ({ error: 'too-large' }) }));
  assert.equal(tooLarge.wall, null);
  assert.equal(tooLarge.report.render?.wall, undefined);
  assert.deepEqual(wallNotes(tooLarge.report), [{ wall: 'too-large' }]);
  assert.equal(tooLarge.pngs.length, 1);
  assert.equal(exitCodeOf(allFindings(tooLarge.report, tooLarge.design.viewports)), 0);

  // A folder named wall.png makes the write fail (EISDIR), root or not; the artboard still reads and survives.
  const blockWrite: NonNullable<RunCheckInput['render']> = async (deps) => {
    const art = deps.plan[0];
    assert.ok(art !== undefined);
    const rel = await deps.savePng(art, 1, 1, encodePng(solid(art.viewport.width, art.viewport.height, 0x80, 0x80, 0x80)));
    await mkdir(path.join(dir, path.dirname(rel), 'wall.png'), { recursive: true });
    return { artboards: [{ screen: art.screen, viewport: art.viewport.id, width: art.viewport.width, height: art.viewport.height, docHeight: art.viewport.height, pngs: [rel], ok: true, ms: 1 }], findings: [], notRendered: 0, stoppedBy: null, unavailable: false };
  };
  const writeFail = await runCheck(input(dir, { browserPath: '/never-started', render: blockWrite }));
  assert.equal(writeFail.wall, null);
  assert.deepEqual(wallNotes(writeFail.report), [{ wall: 'write' }]);
  assert.equal(writeFail.pngs.length, 1);
  assert.equal(exitCodeOf(allFindings(writeFail.report, writeFail.design.viewports)), 0);

  // Every clock read after the engine's first is past the deadline, so the picture's budget is expired.
  const entryAt = 1_800_000_000_000;
  let reads = 0;
  t.mock.method(Date, 'now', () => (reads++ === 0 ? entryAt : entryAt + CHECK_RUN_DEADLINE_MS + 1000));
  const expired = await runCheck(input(dir, { browserPath: '/never-started', render: renderFirst() }));
  assert.equal(expired.wall, null);
  assert.deepEqual(wallNotes(expired.report), [{ wall: 'time' }]);
  assert.equal(expired.pngs.length, 1);
  assert.equal(exitCodeOf(allFindings(expired.report, expired.design.viewports)), 0);
});

test('a source PNG replaced by a link (inside or outside) is drawn NOT CHECKED and never read', async (t) => {
  const tmp = await useTmpRoot(t);
  const dir = await tmp.writeDesign('demo', { 'design.json': designJson('canvas', ['home']), 'screens/home.html': GOOD });
  await tmp.write('demo/blue.png', encodePng(solid(64, 64, 0, 0, 255)));
  await tmp.write('outside.png', encodePng(solid(64, 64, 0, 0, 255)));
  for (const target of [path.join(dir, 'blue.png'), tmp.at('outside.png')]) {
    const render: NonNullable<RunCheckInput['render']> = async (deps) => {
      const art = deps.plan[0];
      assert.ok(art !== undefined);
      const rel = await deps.savePng(art, 1, 1, encodePng(solid(art.viewport.width, art.viewport.height, 255, 0, 0)));
      const abs = path.join(dir, rel);
      await rm(abs);
      await symlink(target, abs);
      return { artboards: [{ screen: art.screen, viewport: art.viewport.id, width: art.viewport.width, height: art.viewport.height, docHeight: art.viewport.height, pngs: [rel], ok: true, ms: 1 }], findings: [], notRendered: 0, stoppedBy: null, unavailable: false };
    };
    const result = await runCheck(input(dir, { browserPath: '/never-started', render }));
    assert.ok(result.wall !== null, target);
    assert.deepEqual(wallNotes(result.report), []);
    const box = firstBoardBox(result.design);
    const decoded = decodePng(await readFile(result.wall.path));
    const row = decoded.rows[box.y + 3];
    assert.ok(row !== undefined);
    // The placeholder fill, not the red source nor the blue link target: the link was refused, never read.
    assert.deepEqual([row[(box.x + 3) * 3], row[(box.x + 3) * 3 + 1], row[(box.x + 3) * 3 + 2]], [0xe4, 0xe4, 0xe4], target);
  }
});
