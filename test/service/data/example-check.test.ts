// `dc check` on the worked example that ships beside the guide (documentation/specs/phase-4-data-technical.md §12.4,
// §17): a clean result for `rules/examples/data-kpi`, so the agent that copies it sees what "nothing to fix" looks like.
// The static pass runs everywhere; the pictures need headless Chrome and are skipped, with a reason, without it.
// Mutation that must turn it red: break one formula in the copy (a finding appears); drop a column the parts use.

import assert from 'node:assert/strict';
import { cp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';

import type { RunTypeCheckInput } from '../../../src/service/check/engine.ts';
import { runTypeCheck } from '../../../src/service/check/engine.ts';
import { createDataCheckAdapter } from '../../../src/service/data/check-adapter.ts';
import { chromeOrSkip } from '../../helpers/chrome-or-skip.ts';
import { probeSource } from '../../helpers/probe-source.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';

const EXAMPLE = path.resolve(import.meta.dirname, '..', '..', '..', 'rules', 'examples', 'data-kpi');
const SIGNAL = new AbortController().signal;
const SLUG = 'data-kpi';

const copyExample = async (tmp: TmpRoot): Promise<string> => {
  const dir = tmp.at(SLUG);
  await cp(EXAMPLE, dir, { recursive: true });
  return dir;
};

// The window's locale as if it had reported en-US (a scratch run has no view.json; without it the check notes en-US).
const adapter = () => createDataCheckAdapter({ viewFile: null, timeZone: 'UTC', locale: 'en-US' });

const engineInput = (dir: string): Omit<RunTypeCheckInput, 'browserPath' | 'probeSource' | 'adapter'> => ({
  dir,
  slug: SLUG,
  type: 'data',
  only: null,
  tool: 'cli',
  platform: process.platform,
  isRoot: process.getuid?.() === 0,
  now: () => new Date('2026-12-20T10:00:00.000Z'),
});

describe('the data-kpi example through the check', () => {
  test('the static check lists nothing: no error, no warning, no note', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-example-check-');
    const dir = await copyExample(tmp);
    const { findings } = await adapter().check.static(dir, SIGNAL);
    assert.deepEqual(findings, []);
  });

  test('with one formula broken in the copy a finding appears (the test can fail)', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-example-check-');
    const dir = await copyExample(tmp);
    const file = path.join(dir, 'data.json');
    const broken = (await readFile(file, 'utf8')).replace('"expr": "sum(amount where status = \\"paid\\")"', '"expr": "sum(nope where status = \\"paid\\")"');
    assert.notEqual(broken, await readFile(file, 'utf8'), 'the formula was found and changed');
    await writeFile(file, broken);
    const { findings } = await adapter().check.static(dir, SIGNAL);
    assert.ok(findings.length > 0, 'a formula that names a column the data does not have is a finding');
  });

  test('in Chrome, at both widths and both schemes: no finding at all, and the pictures are made', async (t) => {
    const browserPath = chromeOrSkip(t);
    if (browserPath === null) return;
    const tmp = await useTmpRoot(t, 'dc-example-check-');
    const dir = await copyExample(tmp);
    const check = adapter();
    const result = await runTypeCheck({ ...engineInput(dir), browserPath, probeSource: await probeSource(), adapter: { check: check.check, renderTrusted: check.renderTrusted } });
    assert.deepEqual(result.report.static.findings, []);
    assert.equal(result.report.render?.state, 'done');
    // The one note a scratch run always carries: no saved theme to draw in, so the stand-in colours are used.
    assert.deepEqual((result.report.render?.findings ?? []).filter((one) => one.code !== 'data-theme-stand-in'), []);
    const views = (result.report.render?.artboards ?? []).map((one) => `${one.screen}|${one.viewport}|${one.scheme}`);
    for (const wanted of ['dashboard|full|light', 'dashboard|beside-chat|light', 'dashboard|full|dark', 'step-1|full|light', 'step-2|full|light', 'step-3|full|light']) {
      assert.ok(views.includes(wanted), `${wanted} is pictured (${views.join(', ')})`);
    }
    assert.ok(result.pngs.length >= 4);
  });
});
