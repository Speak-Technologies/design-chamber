// WP-A2a, AD-4: the render loop serves its in-memory pictures only to a document Design Chamber wrote
// itself (`trusted`, the wall). A design document asking for the very same URL is refused, exactly as
// every other request it makes; and a trusted document still cannot run a script of its own.

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { checkBrowserArgs, launchOpenOptions, openCdp } from '../../../src/service/check/cdp.ts';
import { renderArtboards, type LoadedDocument, type PlannedArtboard } from '../../../src/service/check/render.ts';
import { wallPictureSrc } from '../../../src/service/export/wall-compose.ts';
import { chromeOrSkip } from '../../helpers/chrome-or-skip.ts';

// A 1×1 red PNG.
const RED = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64');
const SRC = wallPictureSrc(0);

const doc = (title: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body><img id="p" src="${SRC}" width="10" height="10" alt=""><script>document.title = 'script ran';</script></body></html>`;

const VIEWPORT = { id: 'laptop', label: 'Laptop', width: 200, height: 100 };

test('in Chrome: only a trusted document loads the memory pictures, and runs no script', async (t) => {
  const chrome = chromeOrSkip(t);
  if (chrome === null) return;
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'dc-trusted-'));
  t.after(() => rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const args = checkBrowserArgs({ workDir, platform: process.platform, isRoot: process.getuid?.() === 0, join: path.join });
  const plan: PlannedArtboard[] = [
    { file: 'screens/design.html', screen: 'design', viewport: VIEWPORT },
    { file: '.dc/wall.html', screen: null, viewport: VIEWPORT },
  ];
  const documents: Record<string, LoadedDocument> = {
    'screens/design.html': { ok: true, html: doc('design') },
    '.dc/wall.html': { ok: true, html: doc('wall'), trusted: true },
  };
  const seen = new Map<string, { loaded: unknown; title: unknown }>();
  const outcome = await renderArtboards({
    openBrowser: (launch) => openCdp(chrome, args, launchOpenOptions(launch, 20_000)),
    plan,
    kind: 'canvas',
    loadDocument: async (file) => documents[file] ?? { ok: false, reason: 'missing' },
    probeSource: '',
    knownExternal: new Set(),
    savePng: async () => 'x.png',
    resources: new Map([[SRC, { mime: 'image/png', body: RED }]]),
    inspect: async (page, art) => {
      // The isolated world shares the DOM: the picture's state and the title as the page left them.
      const loaded = await page.evaluate("(() => { const img = document.getElementById('p'); return img.complete && img.naturalWidth > 0; })()", { awaitPromise: false });
      const title = await page.evaluate('document.title', { awaitPromise: false });
      seen.set(art.file, { loaded, title });
      return { findings: [], docHeight: VIEWPORT.height, pngs: [] };
    },
  });
  assert.deepEqual(outcome.artboards.map((artboard) => artboard.ok), [true, true]);
  assert.deepEqual(seen.get('.dc/wall.html'), { loaded: true, title: 'wall' }, 'the wall gets its picture; its script never ran');
  assert.equal(seen.get('screens/design.html')?.loaded, false, 'a design document never gets a memory picture');
  // Refused twice over: the design's CSP (`img-src data: blob:`) stops it before the request handler,
  // which would refuse it too since the document is not trusted.
  const refused = outcome.findings.filter((finding) => finding.file === 'screens/design.html' && (finding.code === 'request-blocked' || (finding.code === 'console-error' && finding.detail?.includes(SRC) === true)));
  assert.ok(refused.length > 0, JSON.stringify(outcome.findings));
});
