// The generic check dispatch for a new type (documentation/specs/phase-4-library-and-canvas-technical.md §A.4
// Routes, A.10): a fake `CheckAdapter` gives static findings without Chrome, a `refused` plan stops the run with
// its sentence (the CLI exits 2 with it), and each part is drawn from the adapter's trusted HTML in a real browser
// under `TRUSTED_DOCUMENT_CSP` unchanged: no page script runs and a `data:` font is allowed. The inspect hook's
// PNGs and findings land in `check.json` with `kind` set to the type, and nothing is written outside
// `<slug>/.chamber/`.

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { parseCheckReportText } from '../../../src/shared/checks.ts';
import type { LookPart } from '../../../src/shared/artifact-types.ts';
import type { CheckAdapter } from '../../../src/service/artifacts/registry.ts';
import { CheckUsageError, runTypeCheck, type RunTypeCheckInput } from '../../../src/service/check/engine.ts';
import { chromeOrSkip } from '../../helpers/chrome-or-skip.ts';
import { probeSource } from '../../helpers/probe-source.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';

/** Every file under `dir`, `/`-separated, sorted. */
const filesUnder = async (dir: string, prefix = ''): Promise<string[]> => {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) out.push(...(await filesUnder(path.join(dir, entry.name), rel)));
    else out.push(rel);
  }
  return out.sort();
};

/** A whiteboard-shaped item (the type is only a label here: the adapter is the test's). */
const writeItem = async (tmp: TmpRoot): Promise<string> =>
  tmp.writeDesign('plan-board', {
    'artifact.json': { schema: 'design-chamber/artifact@1', type: 'whiteboard', title: 'Plan board' },
    'board.json': { version: 1, items: [] },
  });

/**
 * A part's trusted HTML. The inline script must never run (`script-src 'none'`); the `data:` font must load
 * without a CSP refusal (`font-src data:`). The font bytes are not a real font: only the policy is under test.
 */
const PART_HTML = [
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Part</title>',
  "<style>@font-face{font-family:Fixture;src:url(data:font/woff2;base64,d09GMgABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA) format('woff2')}",
  'body{margin:0;font:16px Fixture,sans-serif;background:#fff;color:#111}</style></head>',
  '<body><h1>Plan board</h1>',
  "<script>document.body.insertAdjacentHTML('beforeend','<p id=\"ran\">script ran</p>')</script>",
  '</body></html>',
].join('');

const fakeCheck = (calls: { inspected: string[] }): CheckAdapter => ({
  static: async () => ({ findings: [{ code: 'img-alt', file: 'board.json', screen: null, viewport: null, detail: 'A picture on the board has no description.' }] }),
  plan: async (_dir, _signal, only) => {
    if (only !== null && only.some((name) => name !== 'frame-a')) return { refused: 'This whiteboard has no frame named that. Use dc look to list its frames.' };
    return { parts: [{ type: 'whiteboard', label: 'Frame A' }], skipped: 0, notes: [] };
  },
  inspect: async (part, page) => {
    calls.inspected.push(part.label);
    const ran = await page.evaluate("document.getElementById('ran') !== null", { awaitPromise: false });
    const bytes = await page.capture({ y: 0, height: 200 });
    const png = await page.save('frame-a', 1, 1, bytes);
    return {
      findings: ran === true ? [{ code: 'console-error', file: null, screen: null, viewport: null, detail: 'page script ran' }] : [{ code: 'contrast', file: null, screen: null, viewport: null, detail: 'fixture finding from inspect' }],
      docHeight: 200,
      pngs: [png],
    };
  },
});

const renderTrusted = async (_dir: string, _signal: AbortSignal, part?: LookPart): Promise<{ html: string; width: number; height: number }> => {
  assert.equal(part?.label, 'Frame A');
  return { html: PART_HTML, width: 640, height: 400 };
};

const baseInput = (dir: string): Omit<RunTypeCheckInput, 'browserPath' | 'probeSource' | 'adapter'> => ({
  dir,
  slug: 'plan-board',
  type: 'whiteboard',
  only: null,
  tool: 'cli',
  platform: process.platform,
  isRoot: process.getuid?.() === 0,
  now: () => new Date('2026-12-20T10:00:00.000Z'),
});

test('static findings come without a browser, and the report says the browser is missing', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-type-check-');
  const dir = await writeItem(tmp);
  const before = await filesUnder(dir);
  const calls = { inspected: [] as string[] };
  const result = await runTypeCheck({ ...baseInput(dir), browserPath: null, probeSource: '', adapter: { check: fakeCheck(calls), renderTrusted } });
  assert.equal(result.report.kind, 'whiteboard');
  assert.deepEqual(result.report.static.findings.map((finding) => finding.code), ['img-alt']);
  assert.equal(result.report.render?.state, 'unavailable');
  assert.ok(result.report.render?.findings.some((finding) => finding.code === 'browser-missing'));
  assert.deepEqual(calls.inspected, []);
  // Only the report was added, inside .chamber/.
  const added = (await filesUnder(dir)).filter((rel) => !before.includes(rel));
  assert.deepEqual(added, ['.chamber/check.json']);
});

test('a files-only check writes nothing and runs no plan', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-type-check-');
  const dir = await writeItem(tmp);
  const before = await filesUnder(dir);
  const calls = { inspected: [] as string[] };
  const result = await runTypeCheck({ ...baseInput(dir), staticOnly: true, browserPath: null, probeSource: '', adapter: { check: fakeCheck(calls), renderTrusted } });
  assert.equal(result.report.render, null);
  assert.equal(result.reportPath, null);
  assert.deepEqual(await filesUnder(dir), before);
});

test('a refused plan stops the run with the type\'s sentence, before anything is drawn or written', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-type-check-');
  const dir = await writeItem(tmp);
  const before = await filesUnder(dir);
  const calls = { inspected: [] as string[] };
  await assert.rejects(
    runTypeCheck({ ...baseInput(dir), only: ['frame-z'], browserPath: '/nonexistent/chrome', probeSource: '', adapter: { check: fakeCheck(calls), renderTrusted } }),
    (error: unknown) => error instanceof CheckUsageError && error.message === 'This whiteboard has no frame named that. Use dc look to list its frames.',
  );
  // Also on a files-only run: a name the type doesn't know is refused.
  await assert.rejects(
    runTypeCheck({ ...baseInput(dir), only: ['frame-z'], staticOnly: true, browserPath: null, probeSource: '', adapter: { check: fakeCheck(calls), renderTrusted } }),
    CheckUsageError,
  );
  assert.deepEqual(calls.inspected, []);
  assert.deepEqual(await filesUnder(dir), before);
});

test('a part is drawn in a real browser under TRUSTED_DOCUMENT_CSP; inspect PNGs and findings land in check.json', async (t) => {
  const browserPath = chromeOrSkip(t);
  if (browserPath === null) return;
  const tmp = await useTmpRoot(t, 'dc-type-check-');
  const dir = await writeItem(tmp);
  const before = await filesUnder(dir);
  const calls = { inspected: [] as string[] };
  const result = await runTypeCheck({ ...baseInput(dir), browserPath, probeSource: await probeSource(), adapter: { check: fakeCheck(calls), renderTrusted } });

  assert.deepEqual(calls.inspected, ['Frame A']);
  const render = result.report.render;
  assert.ok(render !== null);
  assert.equal(render.state, 'done', JSON.stringify(render.findings));
  const codes = render.findings.map((finding) => `${finding.code}: ${finding.detail ?? ''}`);
  // No page script ran: `script-src 'none'` (CHECK_CSP would have let it run).
  assert.ok(!codes.some((line) => line.includes('page script ran')), codes.join('\n'));
  // The data: font was not refused: `font-src data:` (dropping it logs a CSP refusal as a console error).
  assert.ok(!codes.some((line) => /font/i.test(line) && /refused|content security policy/i.test(line)), codes.join('\n'));
  assert.ok(codes.includes('contrast: fixture finding from inspect'), codes.join('\n'));

  // check.json on disk: this type's report, with the inspect PNG; every new file inside .chamber/.
  assert.ok(result.reportPath !== null);
  const stored = parseCheckReportText(await readFile(result.reportPath, 'utf8'));
  assert.ok(stored !== null);
  assert.equal(stored.kind, 'whiteboard');
  assert.equal(stored.slug, 'plan-board');
  assert.equal(stored.render?.artboards.length, 1);
  const pngs = stored.render?.artboards[0]?.pngs ?? [];
  assert.equal(pngs.length, 1);
  assert.match(pngs[0] ?? '', /^\.chamber\//);
  assert.equal(result.pngs.length, 1);
  const added = (await filesUnder(dir)).filter((rel) => !before.includes(rel));
  assert.ok(added.length >= 2, added.join(', '));
  for (const rel of added) assert.match(rel, /^\.chamber\//, rel);
  for (const rel of before) assert.ok((await filesUnder(dir)).includes(rel), `${rel} is still there`);
});
