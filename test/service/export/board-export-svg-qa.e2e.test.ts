// QA round 3 of the SVG picture fix (qa-tester): agent SVG under another name or in a text field never reaches an
// exported SVG file as SVG, and stopping the export while a picture that never finishes is being drawn ends it at once.

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { gzipSync } from 'node:zlib';

import { configureArtifactRegistry } from '../../../src/service/artifacts/store.ts';
import { ensureExportJobs } from '../../../src/service/export/engine.ts';
import { chromeOrSkip } from '../../helpers/chrome-or-skip.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { ARTIFACT, boardRegistry, FONTS_DIR } from '../whiteboard/board-fixtures.ts';

const MARK = 'AGENT-MARKUP';
const EVIL = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><script>alert(1)</script><image href="http://127.0.0.1:9/a"/><rect width="9" height="9" fill="#00f"/><!--${MARK}--></svg>`;

const rig = async (t: TestContext, chrome: string, files: Readonly<Record<string, string | Buffer>>, more: readonly object[] = []) => {
  const tmp = await useTmpRoot(t, 'dc-board-svg-qa-');
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  configureArtifactRegistry(ctx, boardRegistry());
  await tmp.writeDesign('ideas', { 'artifact.json': ARTIFACT });
  const items = Object.keys(files).map((name, n) => ({ id: `p${n}`, type: 'image', x: n * 120, y: 0, w: 100, h: 100, src: `assets/${name}` }));
  await tmp.write('ideas/board.json', JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'Page', items: [...items, ...more] }] }));
  for (const [name, body] of Object.entries(files)) await tmp.write(`ideas/assets/${name}`, body);
  const out = path.join(tmp.root, '.downloads');
  const jobs = ensureExportJobs(ctx, { downloadsDir: () => out, boardFontsDir: FONTS_DIR, browserPath: () => chrome, exportProbe: () => null });
  const { id } = await jobs.start({ kind: 'board-svg', slug: 'ideas', options: { what: { scope: 'page', page: 'pg_1' }, background: 'none', theme: 'light' } });
  const ended = async () => {
    for (let i = 0; i < 1_000 && ['queued', 'running'].includes(jobs.get(id).state); i += 1) await new Promise((resolve) => setTimeout(resolve, 40));
    return jobs.get(id);
  };
  return { jobs, id, out, ended };
};

test('QA, in Chrome: SVG under another name, web pages, zipped or UTF-16 SVG, embed snapshots and data: text never put agent markup in the file', async (t) => {
  const chrome = chromeOrSkip(t);
  if (chrome === null) return;
  const data = `data:image/svg+xml;base64,${Buffer.from(EVIL).toString('base64')}`;
  const files = { 'a.png': EVIL, 'b.jpg': EVIL, 'c.webp': `\ufeff<!--x-->${EVIL}`, 'd.svg': Buffer.from(EVIL, 'utf16le'), 'e.svg': gzipSync(EVIL), 'f.png': `<!doctype html><script>1</script>${MARK}`, 'g.gif': `GIF89a${EVIL}` };
  const r = await rig(t, chrome, files, [
    { id: 'src', type: 'image', x: 0, y: 200, w: 90, h: 90, src: data },
    { id: 'shot', type: 'embed', x: 0, y: 300, w: 90, h: 90, src: 'embeds/x/index.html', snapshot: 'assets/a.png' },
    { id: 'text', type: 'text', x: 0, y: 400, w: 300, h: 90, text: `"><image href="${data}"/>${EVIL}` },
  ]);
  const job = await r.ended();
  assert.equal(job.state, 'done', JSON.stringify(job));
  const file = await readFile(path.join(r.out, 'ideas.svg'), 'utf8');
  assert.deepEqual([...new Set([...file.matchAll(/<([A-Za-z][\w:-]*)/g)].map((match) => match[1]))].sort(), ['g', 'image', 'path', 'rect', 'style', 'svg', 'text']);
  const hrefs = [...file.matchAll(/<image [^>]*href="([^"]*)"/g)].map((match) => match[1] ?? '');
  assert.equal(hrefs.length, 4, 'the three SVGs with another name, and the snapshot');
  for (const href of hrefs) {
    assert.match(href, /^data:image\/png;base64,iVBORw0KGgo/);
    assert.equal(Buffer.from(href.slice(href.indexOf(',') + 1), 'base64').includes(MARK), false);
  }
});

test('QA, in Chrome: an export stopped while a picture that never finishes is drawn ends at once and leaves nothing', async (t) => {
  const chrome = chromeOrSkip(t);
  if (chrome === null) return;
  let nest = '<g id="a0"><rect width="9" height="9"/></g>';
  for (let i = 1; i <= 8; i += 1) nest += `<g id="a${i}">${`<use href="#a${i - 1}"/>`.repeat(10)}</g>`;
  const r = await rig(t, chrome, { 'bomb.svg': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><defs>${nest}</defs><use href="#a8"/></svg>` });
  await new Promise((resolve) => setTimeout(resolve, 3_000));
  assert.equal(r.jobs.get(r.id).state, 'running');
  const started = Date.now();
  r.jobs.cancel(r.id);
  assert.equal((await r.ended()).state, 'cancelled');
  assert.ok(Date.now() - started < 8_000, `${Date.now() - started} ms`);
  assert.deepEqual(await readdir(r.out).catch(() => []), []);
});
