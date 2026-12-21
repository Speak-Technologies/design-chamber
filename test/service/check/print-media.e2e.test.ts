// In Chrome (WP-C4, AD-C7): a print size is checked with its print styles, and only that artboard. The
// document hides a block on screen and shows it in print; the print artboard measures the printed page
// (40 + 1,000 + 24 + 1,500 px: three pages, one PNG each, the line at 1,040 to 1,064 cut by the first page edge), then the next artboard on the same
// browser page is back to screen styles.

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { checkBrowserArgs, launchOpenOptions, openCdp } from '../../../src/service/check/cdp.ts';
import { renderArtboards, type PlannedArtboard } from '../../../src/service/check/render.ts';
import { chromeOrSkip } from '../../helpers/chrome-or-skip.ts';
import { probeSource } from '../../helpers/probe-source.ts';

// On screen: one short heading. In print: three pages, with a line sitting across the first page edge.
const DOCUMENT =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Flyer</title><style>' +
  'body{margin:0;font:16px/24px sans-serif;background:#fff;color:#111}h1{margin:0;height:40px;font-size:24px}p{margin:0}.print{display:none}' +
  '@media print{.print{display:block}.spacer{height:1000px}.tail{height:1500px}}' +
  '</style></head><body><h1>Flyer</h1><div class="print"><div class="spacer"></div><p class="cut">This line crosses the page edge.</p><div class="tail"></div></div></body></html>';

const LETTER = { id: 'letter', label: 'Letter', width: 816, height: 1056, kind: 'print' as const, paper: 'letter' as const, orientation: 'portrait' as const };
const PLAN: PlannedArtboard[] = [
  { file: 'screens/flyer.html', screen: 'flyer', viewport: LETTER, media: 'print' },
  { file: 'screens/flyer.html', screen: 'flyer', viewport: { ...LETTER, id: 'screen', kind: 'fixed' } },
];

test('in Chrome: print styles for the print artboard only; one PNG per printed page; the cut line is found', async (t) => {
  const chrome = chromeOrSkip(t);
  if (chrome === null) return;
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'dc-print-'));
  t.after(() => rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const args = checkBrowserArgs({ workDir, platform: process.platform, isRoot: process.getuid?.() === 0, join: path.join });
  const saved: [string, number, number, number][] = [];
  const outcome = await renderArtboards({
    openBrowser: (launch) => openCdp(chrome, args, launchOpenOptions(launch, 20_000)),
    plan: PLAN,
    kind: 'canvas',
    loadDocument: async () => ({ ok: true, html: DOCUMENT }),
    probeSource: await probeSource(),
    knownExternal: new Set(),
    savePng: async (artboard, slice, slices, bytes) => {
      saved.push([artboard.viewport.id, slice, slices, bytes.readUInt32BE(20)]);
      return `${artboard.viewport.id}-${slice}.png`;
    },
  });
  assert.deepEqual(outcome.artboards.map((artboard) => artboard.ok), [true, true]);
  const [print, screen] = outcome.artboards;
  assert.ok((print?.docHeight ?? 0) > 2 * 1056, `the printed document is over two pages: ${print?.docHeight}`);
  assert.equal(screen?.docHeight, 1056, 'the next artboard is back to screen styles (only the heading)');
  assert.deepEqual(
    saved.filter(([id]) => id === 'letter'),
    [
      ['letter', 1, 3, 1056],
      ['letter', 2, 3, 1056],
      ['letter', 3, 3, 1056],
    ],
    'three PNGs, each one page tall',
  );
  const cut = outcome.findings.filter((finding) => finding.code === 'print-page-cut');
  assert.equal(cut.length, 1, JSON.stringify(outcome.findings));
  assert.equal(cut[0]?.viewport, 'letter');
});
