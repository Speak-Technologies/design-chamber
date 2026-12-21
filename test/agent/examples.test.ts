// The example designs that ship beside the design-chamber skill (documentation/specs/phase-3-technical.md
// AD-18, WP-K): rules/examples/<name>/. Each is a whole design, so each must keep the folder contract the
// build step (scripts/build-examples.mjs) enforces, read the way the service reads it, and come out of the
// real check engine with no error and no warning. A bad example would teach every agent the wrong thing.
// The static pass runs everywhere; the render pass needs headless Chrome and is skipped, with a reason, without it.

import assert from 'node:assert/strict';
import { cp, lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test, type TestContext } from 'node:test';

import { runCheck, type RunCheckResult } from '../../src/service/check/engine.ts';
import { parseDesignJsonText } from '../../src/shared/design-json.ts';
import { countFindings, withMessage } from '../../src/shared/checks.ts';
import { EXAMPLE_BYTES_MAX } from '../../src/shared/limits.ts';
import { findTestBrowser } from '../helpers/chrome-or-skip.ts';
import { probeSource } from '../helpers/probe-source.ts';
import { storageShimSource } from '../helpers/storage-shim-source.ts';
import { useTmpRoot } from '../helpers/tmp-root.ts';

// The build embeds the storage stand-in as `__DC_STORAGE_SHIM__`; node:test runs the sources unbundled.
(globalThis as Record<string, unknown>).__DC_STORAGE_SHIM__ = await storageShimSource();

const EXAMPLES = path.resolve(import.meta.dirname, '..', '..', 'rules', 'examples');
const TEXT_EXTENSIONS = new Set(['.json', '.html', '.css', '.md', '.svg', '.txt']);
/** A data example also holds its source file (scripts/build-examples.mjs allows `.csv` there and nowhere else). */
const DATA_EXTENSIONS = new Set([...TEXT_EXTENSIONS, '.csv']);
/** A remote reference in markup or styles; the same shapes scripts/build-examples.mjs refuses. */
const REMOTE = /\b(?:src|href|srcset|action|poster|data|formaction)\s*=\s*["']?\s*(?:https?:)?\/\/|\burl\(\s*["']?\s*(?:https?:)?\/\/|@import\s+(?:url\()?\s*["']?\s*(?:https?:)?\/\//i;

const exampleNames = async (): Promise<string[]> =>
  (await readdir(EXAMPLES, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();

/** Every file under `dir` as a relative `/` path. */
const filesIn = async (dir: string, rel = ''): Promise<string[]> => {
  const out: string[] = [];
  for (const entry of await readdir(path.join(dir, rel), { withFileTypes: true })) {
    const childRel = rel === '' ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...(await filesIn(dir, childRel)));
    else out.push(childRel);
  }
  return out.sort();
};

test('the examples the skill points at are there', async () => {
  assert.deepEqual(await exampleNames(), ['canvas-flow', 'data-kpi', 'deck', 'page-landing', 'whiteboard-mindmap']);
});

// A design example holds design.json; an example of a newer type holds artifact.json and is read by its own test
// (whiteboard-mindmap: test/agent/whiteboard-guide.test.ts; data-kpi: test/agent/data-guide.test.ts and
// test/service/data/example-check.test.ts). The text rules below apply to all of them.
const allNames = await exampleNames();
const names = allNames.filter((name) => !name.startsWith('whiteboard-') && !name.startsWith('data-'));

describe('the text rules of every example, a design or not', () => {
  for (const name of allNames) {
    const folder = path.join(EXAMPLES, name);
    test(`${name}: plain text files, no dashes, no hidden files, within the size cap`, async () => {
      let total = 0;
      for (const rel of await filesIn(folder)) {
        const full = path.join(folder, ...rel.split('/'));
        const info = await lstat(full);
        assert.ok(info.isFile() && !info.isSymbolicLink(), `${rel} is a plain file`);
        assert.ok((name.startsWith('data-') ? DATA_EXTENSIONS : TEXT_EXTENSIONS).has(path.extname(rel).toLowerCase()), `${rel} is a text file (no binary)`);
        assert.ok(!rel.split('/').some((part) => part.startsWith('.')), `${rel} is not hidden`);
        total += info.size;
        const text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(full));
        assert.ok(!text.includes('\0'), `${rel} has no NUL`);
        assert.ok(!text.includes('—') && !text.includes('–'), `${rel} has no em or en dash`);
      }
      assert.ok(total <= EXAMPLE_BYTES_MAX, `${name} is ${total} bytes; the cap is ${EXAMPLE_BYTES_MAX}`);
    });
  }
});

describe('the folder contract of every design example', () => {
  for (const name of names) {
    const folder = path.join(EXAMPLES, name);

    test(`${name}: design.json parses with no warning and every file it lists exists`, async () => {
      const parsed = parseDesignJsonText(await readFile(path.join(folder, 'design.json'), 'utf8'), { fallbackTitle: name, fallbackTime: '2026-01-01T00:00:00.000Z' });
      assert.notEqual(parsed.raw, null, 'valid JSON');
      assert.deepEqual(parsed.warnings, []);
      const files = new Set(await filesIn(folder));
      const needed = parsed.design.kind === 'page' ? ['index.html'] : parsed.design.screens.map((screen) => screen.file);
      assert.ok(needed.length > 0, 'it lists something to show');
      for (const rel of needed) assert.ok(files.has(rel), `${rel} is in the example`);
      assert.ok(files.has('README.md') && files.has('DESIGN.md') && files.has('tokens.css'), 'README.md, DESIGN.md and tokens.css are there');
      if (parsed.design.kind === 'canvas') {
        assert.equal(needed.length, new Set(needed).size, 'no screen file is listed twice');
        for (const file of files) if (file.startsWith('screens/')) assert.ok(needed.includes(file), `${file} belongs to a listed screen`);
      }
    });

    test(`${name}: offline, text only, no dashes, within the size cap`, async () => {
      let total = 0;
      for (const rel of await filesIn(folder)) {
        const full = path.join(folder, ...rel.split('/'));
        const info = await lstat(full);
        assert.ok(info.isFile() && !info.isSymbolicLink(), `${rel} is a plain file`);
        assert.ok(TEXT_EXTENSIONS.has(path.extname(rel).toLowerCase()), `${rel} is a text file (no binary)`);
        assert.ok(!rel.split('/').some((part) => part.startsWith('.')), `${rel} is not hidden`);
        total += info.size;
        const text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(full));
        assert.ok(!text.includes('\0'), `${rel} has no NUL`);
        assert.ok(!text.includes('—') && !text.includes('–'), `${rel} has no em or en dash`);
        if (/\.(html|css|svg)$/i.test(rel)) {
          assert.ok(!REMOTE.test(text), `${rel} loads nothing from the internet (no remote src, href, url() or @import)`);
          assert.ok(!/<link[^>]+href=["']?https?:/i.test(text) && !/<script[^>]+src=["']?https?:/i.test(text), `${rel} has no remote link or script`);
        }
      }
      assert.ok(total <= EXAMPLE_BYTES_MAX, `${name} is ${total} bytes; the cap is ${EXAMPLE_BYTES_MAX}`);
    });
  }
});

/** One example copied into a scratch designs root and checked by the real engine (a copy, so `.chamber/` never lands in rules/). */
const check = async (t: TestContext, name: string, staticOnly: boolean, browserPath: string | null): Promise<RunCheckResult> => {
  const tmp = await useTmpRoot(t, 'dc-example-');
  const designDir = tmp.at(name);
  await cp(path.join(EXAMPLES, name), designDir, { recursive: true });
  return runCheck({
    designDir,
    slug: name,
    tool: 'cli',
    staticOnly,
    browserPath,
    probeSource: await probeSource(),
    platform: process.platform,
    isRoot: process.getuid?.() === 0,
    now: () => new Date(),
    // Headroom for a loaded CI runner, as in the render e2e tests; a real hang is still caught by the run budget.
    budgets: { artboardMs: 30_000, runMs: 180_000 },
  });
};

const problems = (result: RunCheckResult): string[] => {
  const all = [...result.report.static.findings, ...(result.report.render?.findings ?? [])];
  const viewports = result.design.viewports;
  return all.map((finding) => withMessage(finding, viewports)).filter((finding) => finding.severity !== 'info').map((finding) => `${finding.severity}: ${finding.message}`);
};

describe('every example passes the check engine with no error and no warning', () => {
  for (const name of names) {
    test(`${name}: the static pass (files only)`, async (t) => {
      const result = await check(t, name, true, null);
      assert.deepEqual(problems(result), []);
      assert.equal(result.report.render, null);
      assert.ok(result.entryCount > 0, 'the check found something to read');
    });

    test(`${name}: the render pass in headless Chrome`, async (t) => {
      const browser = findTestBrowser();
      if (browser === null) {
        t.skip('Chrome/Edge/Chromium not found: install one or set DC_TEST_CHROME to render the examples.');
        return;
      }
      const result = await check(t, name, false, browser);
      assert.deepEqual(problems(result), []);
      assert.equal(result.report.render?.state, 'done', 'every artboard rendered');
      assert.ok((result.report.render?.artboards.length ?? 0) > 0, 'something was rendered');
      assert.ok(result.report.render?.artboards.every((artboard) => artboard.ok), 'every artboard is ok');
      const counts = countFindings([...result.report.static.findings, ...(result.report.render?.findings ?? [])].map((finding) => withMessage(finding, result.design.viewports)));
      t.diagnostic(`${name}: ${result.report.render?.artboards.length ?? 0} artboards, ${counts.errors} errors, ${counts.warnings} warnings, ${counts.notes} notes`);
    });
  }
});
