// `dc check <data page> --screen step:<n>` and `design_check` `screens: ['step:2']` (AD-D24; QA WP-D1g round 1): the
// step form the docs, the refusal sentence and the tool description give reaches the data adapter for a data page;
// `step:0`, `step:-1`, `step:1e9` and `step:01` are refused with a plain sentence; `step-2` keeps working; every
// other type refuses a step with the sentence `--screen` gave before. The built command is the bundle scripts/build.mjs
// makes; a data page reaches its adapter there once the type ships, so until then the parse, the per-folder rule and
// the adapter are proven one call each, the way dc-board-check.test.ts does for whiteboards.
// Mutations that must turn it red: drop the step form from the parser; let a canvas take step:2; accept step:01.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';

import { build } from 'esbuild';

import { parseToolInput } from '../../src/plugin/check-tool.ts';
import { runTypeCheck } from '../../src/service/check/engine.ts';
import { CHECK_SCREEN_SENTENCE, checkScreensRefusal, parseArgs } from '../../src/service/check/report-text.ts';
import { createDataCheckAdapter, dataViewsRefusal } from '../../src/service/data/check-adapter.ts';
import { ARTIFACT_TYPES, type FolderClass } from '../../src/shared/artifact-types.ts';
import { DATA_STORY_STEPS_MAX } from '../../src/shared/limits.ts';
import { probeSource } from '../helpers/probe-source.ts';
import { useTmpRoot, type TmpRoot } from '../helpers/tmp-root.ts';
import { definitionWith, SALES_CSV } from '../service/data/data-fixtures.ts';

const REPO = path.resolve(import.meta.dirname, '..', '..');
const DATA_SHIPPED = ARTIFACT_TYPES.find((type) => type.id === 'data')?.shipped === true;
const ARTIFACT = { schema: 'design-chamber/artifact@1', type: 'data', title: 'Sales' };
const BAD_STEPS = ['step:0', 'step:-1', 'step:1e9', 'step:01', 'step:', `step:${DATA_STORY_STEPS_MAX + 1}`, 'step:2 ', 'step:２'];
const STEP_SENTENCE = `step: needs a story step number from 1 to ${DATA_STORY_STEPS_MAX}, such as step:2.`;
const DATA: FolderClass = { as: 'artifact', type: 'data', parsed: { ok: true } as Extract<FolderClass, { as: 'artifact' }>['parsed'] };

let built: Promise<string> | null = null;
const cliPath = (): Promise<string> => {
  built ??= (async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dc-cli-data-build-'));
    process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
    const out = path.join(dir, 'dc.mjs');
    await build({
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: ['node20'],
      logLevel: 'warning',
      entryPoints: [path.join(REPO, 'src', 'cli', 'dc.ts')],
      outfile: out,
      banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
      define: { __DC_PROBE__: JSON.stringify(await probeSource()) },
    });
    return out;
  })();
  return built;
};

const dc = async (tmp: TmpRoot, args: string[]): Promise<{ code: number | null; out: string; err: string }> => {
  const result = spawnSync(process.execPath, [await cliPath(), '--root', tmp.root, ...args], { encoding: 'utf8', timeout: 120_000, cwd: tmp.root, env: { ...process.env, DC_SETTINGS_PATH: tmp.at('settings.json') } });
  return { code: result.status, out: result.stdout, err: result.stderr };
};

const writeData = (tmp: TmpRoot): Promise<string> =>
  tmp.writeDesign('sales', {
    'artifact.json': ARTIFACT,
    'data.json': { ...definitionWith(), story: [{ id: 's1', text: 'First', parts: ['revenue'] }, { id: 's2', text: 'Second', parts: ['by-region'] }] },
    'sources/sales.csv': SALES_CSV,
  });

const writeCanvas = (tmp: TmpRoot): Promise<string> =>
  tmp.writeDesign('flow', {
    'design.json': { version: 1, kind: 'canvas', title: 'Flow', viewports: [{ id: 'laptop', label: 'Laptop', width: 1000, height: 600 }], screens: [{ id: 'home', title: 'Home', file: 'screens/home.html' }] },
    'screens/home.html': '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Home</title></head><body><h1>Home</h1></body></html>',
  });

describe('--screen step:<n>', () => {
  test('parsed for any design: step:<n> and step-<n> kept; a bad number is a plain sentence', () => {
    assert.deepEqual((parseArgs(['check', 'sales', '--screen', 'step:2', '--screen=step-3', '--screen', 'story']) as { screens: string[] }).screens, ['step:2', 'step-3', 'story']);
    for (const bad of BAD_STEPS) assert.deepEqual(parseArgs(['check', 'sales', '--screen', bad]), { kind: 'error', message: STEP_SENTENCE }, bad);
    assert.deepEqual(parseArgs(['check', 'sales', '--screen', 'Step:2']), { kind: 'error', message: CHECK_SCREEN_SENTENCE });
  });

  test('a data page takes a step; a canvas, a page, an unknown item and a plain screen list are as before', () => {
    assert.equal(checkScreensRefusal(['step:2'], DATA), null);
    assert.equal(checkScreensRefusal(['step:2'], { as: 'design', warnings: [] }), CHECK_SCREEN_SENTENCE);
    assert.equal(checkScreensRefusal(['step:2'], { as: 'unknown', reason: 'newer', declared: 'data', title: null }), CHECK_SCREEN_SENTENCE);
    assert.equal(checkScreensRefusal(['home', 'step:1'], undefined), CHECK_SCREEN_SENTENCE);
    assert.equal(checkScreensRefusal(['home', 'step-1'], { as: 'design', warnings: [] }), null);
  });

  test('what the parser keeps reaches the data adapter: step:2 and step-1 are those steps', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-cli-data-');
    const dir = await writeData(tmp);
    const command = parseArgs(['check', 'sales', '--screen', 'step:2', '--screen', 'step-1']);
    assert.equal(command.kind, 'check');
    if (command.kind !== 'check') return;
    const data = createDataCheckAdapter({ viewFile: null, timeZone: 'UTC' });
    const planned = await data.check.plan(dir, new AbortController().signal, command.screens);
    assert.ok(!('refused' in planned), JSON.stringify(planned));
    if ('refused' in planned) return;
    assert.deepEqual(planned.parts.map((part) => part.screen), ['step-1', 'step-2']);
    const refused = await data.check.plan(dir, new AbortController().signal, ['step:3']);
    assert.deepEqual(refused, { refused: dataViewsRefusal(2) });
    // Through the engine with no browser: the static pass runs and nothing is refused.
    const result = await runTypeCheck({ dir, slug: 'sales', type: 'data', adapter: { check: data.check }, only: command.screens, staticOnly: true, tool: 'cli', browserPath: null, probeSource: '', platform: process.platform, isRoot: false, now: () => new Date() });
    assert.equal(result.report.kind, 'data');
  });

  test('the built command: a bad step exits 2 with its sentence; a canvas refuses step:2 as before; step-<n> on a canvas is a screen id', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-cli-data-');
    await writeCanvas(tmp);
    for (const bad of ['step:0', 'step:-1', 'step:1e9', 'step:01']) {
      const result = await dc(tmp, ['check', 'flow', '--screen', bad, '--static']);
      assert.equal(result.code, 2, bad);
      assert.equal(result.err.trim(), STEP_SENTENCE, bad);
      assert.equal(result.out, '');
    }
    const canvas = await dc(tmp, ['check', 'flow', '--screen', 'step:2', '--static']);
    assert.equal(canvas.code, 2);
    assert.equal(canvas.err.trim(), CHECK_SCREEN_SENTENCE);
  });

  test('once data pages ship: the built command checks just step:2', async (t) => {
    if (!DATA_SHIPPED) {
      t.skip('data pages are not shipped in this build yet; the parse, the folder rule and the adapter are proven above');
      return;
    }
    const tmp = await useTmpRoot(t, 'dc-cli-data-');
    await writeData(tmp);
    const result = await dc(tmp, ['check', 'sales', '--screen', 'step:2', '--static', '--json']);
    assert.equal(result.code, 0, result.err);
  });
});

describe('design_check screens', () => {
  test("a data page's views pass; a bad step answers its sentence; the old sentence for anything else", () => {
    assert.deepEqual(parseToolInput({ design: 'sales', screens: ['step:2', 'dashboard', 'story', 'step-3'] }), { ok: true, design: 'sales', screens: ['step:2', 'dashboard', 'story', 'step-3'], static: false });
    assert.deepEqual(parseToolInput({ design: 'sales', screens: 'step:1,step:2' }), { ok: true, design: 'sales', screens: ['step:1', 'step:2'], static: false });
    for (const bad of BAD_STEPS.filter((one) => one.trim() === one)) assert.deepEqual(parseToolInput({ design: 'sales', screens: [bad] }), { ok: false, message: STEP_SENTENCE }, bad);
    assert.deepEqual(parseToolInput({ design: 'sales', screens: ['Home'] }), { ok: false, message: 'Those are not screen ids. Use the ids listed in the design.json screens, such as home or pricing.' });
    assert.equal(parseToolInput({ system: 'acme', screens: ['step:2'] }).ok, false, 'a system screen is never a step');
  });
});
