// In Chrome (Phase 4 AD-H4, QA C5a #2 and its follow-up): the live style preview puts an element back
// exactly. A fake element can't show either bug this guards: restoring per property drops the design's
// own longhands under a previewed shorthand, and removing the `style` attribute while Chrome still owes
// the inline style a write leaves `style=""` behind. The real `createStylePreview` is bundled and run
// on a real page; the page writes what it saw into the DOM, which `--dump-dom` hands back.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';

import { build } from 'esbuild';

import { chromeOrSkip, testBrowserFlags } from '../helpers/chrome-or-skip.ts';

const previewBundle = async (): Promise<string> => {
  const result = await build({
    bundle: true,
    format: 'iife',
    globalName: 'DC',
    platform: 'browser',
    target: ['es2020'],
    logLevel: 'warning',
    entryPoints: [path.resolve(import.meta.dirname, '..', '..', 'src', 'guest', 'bridge', 'inspect.ts')],
    write: false,
  });
  const file = result.outputFiles[0];
  if (!file) throw new Error('The preview bundle produced no output.');
  return file.text;
};

// Each case: the element's style attribute (null: none), the preview, and how it ends (Esc or a new selection).
const CASES = [
  { label: 'no style attribute, Esc', initial: null, decls: [{ prop: 'margin', value: '4px' }], end: 'clear' },
  { label: 'no style attribute, a new selection', initial: null, decls: [{ prop: 'color', value: 'red' }], end: 'select' },
  { label: 'a longhand under a shorthand', initial: 'margin-top: 12px', decls: [{ prop: 'margin', value: '4px' }], end: 'clear' },
  { label: 'background-color under background', initial: 'background-color: navy; padding-left: 3px', decls: [{ prop: 'background', value: 'red' }], end: 'clear' },
  { label: 'font-size under font', initial: 'font-size: 18px', decls: [{ prop: 'font', value: '12px serif' }], end: 'clear' },
  { label: 'an important longhand under border', initial: 'border-top-width: 3px !important', decls: [{ prop: 'border', value: '1px solid red' }], end: 'select' },
  { label: 'a shorthand under a longhand', initial: 'margin: 1px 2px 3px 4px', decls: [{ prop: 'margin-top', value: '9px' }], end: 'clear' },
] as const;

const PAGE = (bundle: string): string => `<!doctype html><meta charset="utf-8"><body><script>${bundle}
const out = [];
for (const c of ${JSON.stringify(CASES)}) {
  const el = document.createElement('div');
  if (c.initial !== null) el.setAttribute('style', c.initial);
  document.body.append(el);
  const before = el.outerHTML;
  const preview = DC.createStylePreview();
  preview.select(el);
  const shown = preview.show(c.decls);
  // Read through the declaration, never the attribute: reading the attribute makes Chrome write it out,
  // which would hide the bug this test is for.
  const during = el.style.cssText;
  if (c.end === 'clear') preview.clear(); else preview.select(document.createElement('div'));
  out.push({ label: c.label, shown, during, before, after: el.outerHTML });
}
const pre = document.createElement('pre');
pre.id = 'out';
pre.textContent = JSON.stringify(out);
document.body.append(pre);
</script>`;

type Row = { label: string; shown: boolean; during: string; before: string; after: string };

test('in Chrome: Esc or a new selection puts the element back exactly, attribute and all', async (t) => {
  const chrome = chromeOrSkip(t);
  if (chrome === null) return;
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dc-preview-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const page = path.join(dir, 'preview.html');
  await writeFile(page, PAGE((await previewBundle()).replace(/<\/script/gi, '<\\/script')));
  const args = [...testBrowserFlags(), '--headless=new', '--disable-gpu', `--user-data-dir=${path.join(dir, 'profile')}`, '--virtual-time-budget=5000', '--dump-dom', pathToFileURL(page).href];
  const dom = await new Promise<string>((resolve, reject) => {
    execFile(chrome, args, { timeout: 60_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
  const match = /<pre id="out">([\s\S]*?)<\/pre>/.exec(dom);
  assert.ok(match?.[1], 'the page reported its cases');
  const rows = JSON.parse(match[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')) as Row[];
  assert.equal(rows.length, CASES.length);
  for (const row of rows) {
    assert.equal(row.shown, true, row.label);
    assert.notEqual(row.during, '', `${row.label}: the preview showed`);
    assert.equal(row.after, row.before, row.label);
  }
});
