// WP-W6 (documentation/specs/phase-4-whiteboard-technical.md AD-22): a whiteboard's PNG and PDF in a real Chrome. What
// a fake render can't show: a PNG with no background is really see-through, the board's own pictures reach the page
// from memory, an SVG picture is drawn as the vector it is (sharp at 4x) and its script never runs.

import assert from 'node:assert/strict';
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import type { ExportJobBody, ExportJobView } from '../../../src/shared/api.ts';
import { configureArtifactRegistry } from '../../../src/service/artifacts/store.ts';
import { decodePng } from '../../../src/service/check/png-stitch.ts';
import { ensureExportJobs } from '../../../src/service/export/engine.ts';
import { chromeOrSkip } from '../../helpers/chrome-or-skip.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { ARTIFACT, boardRegistry, FONTS_DIR } from '../whiteboard/board-fixtures.ts';
import { solidPng } from './pptx-fixtures.ts';

/** Left half green, right half blue; its script would turn it all black. */
const HALVES = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 1" width="2" height="1"><rect id="a" width="1" height="1" fill="#00ff00"/><rect x="1" width="1" height="1" fill="#0000ff"/><script>document.getElementById('a').setAttribute('width','2');document.getElementById('a').setAttribute('fill','#000')</script></svg>`;

const BOARD = {
  schema: 'design-chamber/board@1',
  pages: [
    {
      id: 'pg_1',
      title: 'Page',
      items: [
        { id: 'half', type: 'image', x: 0, y: 0, w: 200, h: 100, src: 'assets/halves.svg' },
        { id: 'red', type: 'image', x: 0, y: 140, w: 100, h: 100, src: 'assets/red.png' },
        { id: 'sec', type: 'section', x: 400, y: 0, w: 900, h: 600, title: 'Plan' },
        { id: 'note', type: 'sticky', x: 440, y: 90, w: 200, h: 200, in: 'sec', text: 'Hello <b>there</b>' },
        { id: 'map', type: 'mindmap', x: 800, y: 260, in: 'sec', layout: 'right', root: { id: 'root', text: 'Main topic', children: [{ id: 'k1', text: 'One' }, { id: 'k2', text: 'Two' }] } },
        { id: 'line', type: 'connector', in: 'sec', from: { item: 'note', side: 'right' }, to: { item: 'map', side: 'left' } },
      ],
    },
  ],
};

test('in Chrome: a see-through PNG with the board\'s pictures, and a PDF', async (t) => {
  const chrome = chromeOrSkip(t);
  if (chrome === null) return;
  const tmp = await useTmpRoot(t, 'dc-board-e2e-');
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  configureArtifactRegistry(ctx, boardRegistry());
  await tmp.writeDesign('ideas', { 'artifact.json': ARTIFACT });
  await tmp.write('ideas/board.json', JSON.stringify(BOARD));
  await mkdir(path.join(tmp.root, 'ideas', 'assets'));
  await writeFile(path.join(tmp.root, 'ideas', 'assets', 'halves.svg'), HALVES);
  await writeFile(path.join(tmp.root, 'ideas', 'assets', 'red.png'), solidPng(8, 8, [255, 0, 0]));
  const out = path.join(tmp.root, '.downloads');
  const jobs = ensureExportJobs(ctx, { downloadsDir: () => out, boardFontsDir: FONTS_DIR, browserPath: () => chrome, exportProbe: () => null });
  const run = async (body: ExportJobBody): Promise<ExportJobView> => {
    const { id } = await jobs.start(body);
    for (let i = 0; i < 1_500; i += 1) {
      const job = jobs.get(id);
      if (job.state !== 'queued' && job.state !== 'running') return job;
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    throw new Error('The export did not finish in time.');
  };

  const picked = await run({ kind: 'board-png', slug: 'ideas', options: { what: { scope: 'selection', page: 'pg_1', ids: ['half', 'red'] }, background: 'none', theme: 'light', scale: 4 } });
  assert.equal(picked.state, 'done', JSON.stringify(picked));
  const png = decodePng(await readFile(path.join(out, 'ideas-selection.png')));
  assert.equal(png.channels, 4);
  // 200 x 240 units, 2 units of an item's own reach and 40 of margin on each side, at 4x.
  assert.deepEqual([png.width, png.rows.length], [1_136, 1_296]);
  const at = (x: number, y: number): number[] => [...(png.rows[y * 4]?.subarray(x * 4 * 4, x * 4 * 4 + 4) ?? [])];
  assert.deepEqual(at(5, 5), [0, 0, 0, 0], 'the margin is see-through');
  assert.deepEqual(at(200, 220), [0, 0, 0, 0], 'so is the space between items');
  assert.deepEqual(at(60, 90), [0, 255, 0, 255], 'the SVG picture, its script not run');
  assert.deepEqual(at(220, 90), [0, 0, 255, 255]);
  assert.deepEqual(at(90, 230), [255, 0, 0, 255], 'the PNG picture, from memory');
  // Sharp: the change from green to blue takes at most two output pixels, not a stretched bitmap's blur.
  const row = png.rows[90 * 4] ?? Buffer.alloc(0);
  let mixed = 0;
  for (let x = 44 * 4; x < 240 * 4; x += 1) if (row[x * 4 + 1] !== 255 && row[x * 4 + 2] !== 255) mixed += 1;
  assert.ok(mixed <= 2, `${mixed} blurred pixels`);

  const pdf = await run({ kind: 'board-pdf', slug: 'ideas', options: { what: { scope: 'page', page: 'pg_1' }, background: 'board', theme: 'light' } });
  assert.equal(pdf.state, 'done', JSON.stringify(pdf));
  assert.match(JSON.stringify(pdf), /2 items aren't in the PDF, because they are outside every section/);
  const page = await run({ kind: 'board-png', slug: 'ideas', options: { what: { scope: 'page', page: 'pg_1' }, background: 'board', theme: 'dark' } });
  assert.equal(page.state, 'done', JSON.stringify(page));
  assert.deepEqual((await readdir(out)).sort(), ['ideas-selection.png', 'ideas.pdf', 'ideas.png']);
  const keep = process.env.DC_KEEP_EXPORTS;
  if (keep !== undefined) for (const name of await readdir(out)) await copyFile(path.join(out, name), path.join(keep, name));
});
