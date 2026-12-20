// `dc check --from-screen <id>` (documentation/specs/phase-4-agent-playbook.md C.3): a canvas past 24 artboards is
// checked in batches in wall order, and the text names the next command.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { batchOf, CheckUsageError, runCheck, type RunCheckInput } from '../../../src/service/check/engine.ts';
import type { PlannedArtboard, RenderDeps } from '../../../src/service/check/render.ts';
import { formatCheckText, jsonOutput, nextBatchLine, parseArgs } from '../../../src/service/check/report-text.ts';
import { CHECK_ARTBOARDS_MAX } from '../../../src/shared/limits.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const LAPTOP = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };
const GOOD = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>x</title></head><body><p>Hi</p></body></html>';
const ids = Array.from({ length: 30 }, (_, index) => `s${index + 1}`);

const canvas = async (t: Parameters<typeof useTmpRoot>[0]): Promise<string> => {
  const tmp = await useTmpRoot(t);
  const files: Record<string, string | object> = {
    'design.json': { version: 1, kind: 'canvas', title: 'Shop', viewports: [LAPTOP], screens: ids.map((id) => ({ id, title: id, file: `screens/${id}.html` })) },
  };
  for (const id of ids) files[`screens/${id}.html`] = GOOD;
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

test('batchOf: the first 24 in wall order, or the next 24 from a screen, or none for a screen with nothing to draw', () => {
  const planned: PlannedArtboard[] = ids.map((id) => ({ file: `screens/${id}.html`, screen: id, viewport: LAPTOP }));
  assert.deepEqual(batchOf(planned, null).map((art) => art.screen), ids.slice(0, CHECK_ARTBOARDS_MAX));
  assert.deepEqual(batchOf(planned, 's25').map((art) => art.screen), ids.slice(24));
  assert.deepEqual(batchOf(planned, 's3').map((art) => art.screen), ids.slice(2, 26));
  assert.deepEqual(batchOf(planned, 'gone'), []);
});

test('a 30-screen canvas draws the first 24 and the text names the next command', async (t) => {
  const dir = await canvas(t);
  const { result, plan } = await run(dir, {});
  assert.equal(plan.length, CHECK_ARTBOARDS_MAX);
  assert.deepEqual(result.batch, { drawn: 24, total: 30, next: 's25' });
  const text = formatCheckText({ report: result.report, design: result.design, pngs: result.pngs, reportPath: result.reportPath, wall: result.wall, batch: result.batch });
  assert.ok(text.includes('24 of 30 artboards drawn. Next: dc check shop --from-screen s25'), text);
  const json = JSON.parse(jsonOutput({ report: result.report, design: result.design, pngs: result.pngs, reportPath: result.reportPath, wall: result.wall, batch: result.batch })) as { next: unknown };
  assert.deepEqual(json.next, { drawn: 24, total: 30, next: 's25', command: 'dc check shop --from-screen s25' });
  assert.equal(nextBatchLine('shop', { drawn: 24, total: 60, next: 'cart' }), '24 of 60 artboards drawn. Next: dc check shop --from-screen cart');
});

test('--from-screen draws the rest from that screen; at the end there is no next command', async (t) => {
  const dir = await canvas(t);
  const { result, plan } = await run(dir, { fromScreen: 's25' });
  assert.deepEqual(plan.map((art) => art.screen), ids.slice(24));
  assert.equal(result.batch, null);
  const text = formatCheckText({ report: result.report, design: result.design, pngs: result.pngs, reportPath: result.reportPath, wall: result.wall, batch: result.batch });
  assert.ok(!text.includes('--from-screen'), text);
});

test('--from-screen refuses a screen that is not there, and a page', async (t) => {
  const dir = await canvas(t);
  await assert.rejects(run(dir, { fromScreen: 'nope' }), (error: unknown) => error instanceof CheckUsageError && error.message === 'There is no screen "nope" in this design.');
  const tmp = await useTmpRoot(t);
  const page = await tmp.writeDesign('doc', { 'design.json': { version: 1, kind: 'page', viewports: [LAPTOP] }, 'index.html': GOOD });
  await assert.rejects(run(page, { fromScreen: 'home' }), CheckUsageError);
});

test('dc check --from-screen: parsed, refused with --static and with --system', () => {
  assert.deepEqual(parseArgs(['check', 'shop', '--from-screen', 'cart']), { kind: 'check', root: null, target: 'shop', screens: [], staticOnly: false, json: false, fromScreen: 'cart', wall: null });
  assert.deepEqual(parseArgs(['check', 'shop', '--from-screen=cart']).kind, 'check');
  assert.deepEqual(parseArgs(['check', 'shop', '--from-screen', '../x']), { kind: 'error', message: '--from-screen needs a screen id such as cart.' });
  assert.equal(parseArgs(['check', 'shop', '--from-screen', 'cart', '--static']).kind, 'error');
  assert.equal(parseArgs(['check', '--system', 'acme', '--from-screen', 'cart']).kind, 'error');
  assert.deepEqual(parseArgs(['check', 'shop', '--screen', 'home', '--from-screen', 'cart']), { kind: 'error', message: 'Use --screen or --from-screen, not both.' });
});
