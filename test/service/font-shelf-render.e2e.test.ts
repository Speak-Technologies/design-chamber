// A design using a shelf font draws it everywhere a design is drawn (documentation/specs/
// design-fonts.md): the sandboxed srcdoc frame (viewer, canvas and Present), dc check and
// dc look pictures, thumbnails, and single-file HTML export. The design's own script measures
// the loaded face against a fallback and logs a console error when it did not load; the browser
// tests skip (reported) when no Chrome/Edge/Chromium is installed.

import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { bundleDocument, createLiveFileSource } from '../../src/service/bundle.ts';
import { openCdp } from '../../src/service/check/cdp.ts';
import { runCheck } from '../../src/service/check/engine.ts';
import { createExportService } from '../../src/service/export.ts';
import { runDesignLook } from '../../src/service/look/run.ts';
import { NO_LOOK_OPTIONS, parseDesignWhat, type DesignWhat } from '../../src/service/look/targets.ts';
import { createRenderService } from '../../src/service/render-cache.ts';
import { createThumbnailService, type ThumbnailServiceFull } from '../../src/service/thumbnails.ts';
import { createVersionsService } from '../../src/service/versions.ts';
import { LATIN_UNICODE_RANGE, LATIN_EXT_UNICODE_RANGE } from '../../src/shared/agent/font-shelf.ts';
import { createFrameDocument } from '../../src/guest/frame-doc.ts';
import type { ThumbnailResponse } from '../../src/shared/api.ts';
import { chromeOrSkip, testBrowserFlags } from '../helpers/chrome-or-skip.ts';
import { createFakeContext } from '../helpers/fake-context.ts';
import { probeSource } from '../helpers/probe-source.ts';
import { useTmpRoot, type TmpRoot } from '../helpers/tmp-root.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SHELF = path.join(ROOT, 'src', 'shared', 'agent', 'fonts', 'shelf');
const LAPTOP = { id: 'laptop', label: 'Laptop', width: 800, height: 600 };

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const fontCss = (faceUrl: string): string =>
  [
    '@font-face { font-family: "Shelf Caveat"; font-style: normal; font-weight: 400 700;',
    `  src: url("${faceUrl}") format("woff2"); unicode-range: ${LATIN_UNICODE_RANGE}; }`,
    '@font-face { font-family: "Shelf Caveat"; font-style: normal; font-weight: 400 700;',
    `  src: url("${faceUrl.replace("-Latin.woff2", "-Latin-Ext.woff2")}") format("woff2"); unicode-range: ${LATIN_EXT_UNICODE_RANGE}; }`,
  ].join('\n');

const PROOF_SCRIPT = `<script>
(async () => {
  let status = 'fail';
  try {
    const loaded = await Promise.all([
      document.fonts.load('400 28px "Shelf Caveat"', 'Hello'),
      document.fonts.load('700 64px "Shelf Caveat"', 'Hello')
    ]);
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (context) {
      context.font = '700 64px "Shelf Caveat"';
      const width = context.measureText('Hello world').width;
      context.font = '700 64px monospace';
      const fallback = context.measureText('Hello world').width;
      const ok = loaded[0].length > 0 && loaded[1].length > 0 && document.fonts.check('700 64px "Shelf Caveat"') && Math.abs(width - fallback) > 1;
      status = ok ? 'ok' : 'fail';
    }
  } catch (error) {
    status = 'error';
  }
  document.documentElement.setAttribute('data-font', status);
  if (status !== 'ok') console.error('font-proof: the shelf font did not load');
  try {
    const mode = (window.__DC && window.__DC.mode) || 'none';
    if (window.parent !== window) window.parent.postMessage({ dcFont: status, mode }, '*');
  } catch (error) {}
})();
</script>`;

const designHtml = (faceUrl: string | null): string => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Font proof</title>
<style>
${faceUrl === null ? '' : fontCss(faceUrl)}
html, body { margin: 0; background: #fff; color: #111; }
h1 { font-family: ${faceUrl === null ? 'cursive' : '"Shelf Caveat", cursive'}; font-weight: 700; font-size: 64px; margin: 16px; }
p { font-family: ${faceUrl === null ? 'cursive' : '"Shelf Caveat", cursive'}; font-weight: 400; font-size: 28px; margin: 16px; }
</style>
${faceUrl === null ? '' : PROOF_SCRIPT}
</head><body><h1>Hello world</h1><p>Café crème</p></body></html>`;

const designJson = (): Record<string, unknown> => ({
  version: 1,
  kind: 'page',
  title: 'Font proof',
  created: '2026-12-23T10:00:00.000Z',
  updated: '2026-12-23T10:00:00.000Z',
  viewports: [LAPTOP],
  designSystem: { confirmed: false },
});

/** Writes the proof design with the shelf's Caveat files copied into its assets/fonts/. */
const writeDesign = async (tmp: TmpRoot, slug: string, withFont: boolean): Promise<string> => {
  const font = await readFile(path.join(SHELF, 'caveat', 'Caveat-Latin.woff2'));
  const fontExt = await readFile(path.join(SHELF, 'caveat', 'Caveat-Latin-Ext.woff2'));
  const licence = await readFile(path.join(SHELF, 'caveat', 'OFL.txt'), 'utf8');
  const html = designHtml(withFont ? 'assets/fonts/caveat/Caveat-Latin.woff2' : null);
  const files: Record<string, string | Uint8Array | object> = {
    'design.json': designJson(),
    'index.html': html,
    'assets/fonts/caveat/OFL.txt': licence,
  };
  if (withFont) {
    files['assets/fonts/caveat/Caveat-Latin.woff2'] = font;
    files['assets/fonts/caveat/Caveat-Latin-Ext.woff2'] = fontExt;
  }
  return tmp.writeDesign(slug, files);
};

/**
 * Opens `file` in headless Chrome over CDP and polls `expression` until it answers truthy, or
 * fails after `timeoutMs`. Real time (not --virtual-time-budget): a font load is a real async
 * task, and virtual time can expire before it lands.
 */
const evaluatePage = async (browser: string, file: string, profileDir: string, expression: string, timeoutMs = 15_000): Promise<unknown> => {
  const session = await openCdp(
    browser,
    ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-pipe', '--window-size=1000,800', ...testBrowserFlags(), `--user-data-dir=${profileDir}`, '--host-resolver-rules=MAP * ~NOTFOUND', 'about:blank'],
    { timeoutMs: 20_000 },
  );
  try {
    const { targetInfos } = await session.send<{ targetInfos: Array<{ targetId: string; type: string }> }>('Target.getTargets');
    const page = targetInfos.find((info) => info.type === 'page');
    assert.ok(page, 'a page target');
    const { sessionId } = await session.send<{ sessionId: string }>('Target.attachToTarget', { targetId: page.targetId, flatten: true });
    const send = <T = Record<string, unknown>>(method: string, params: object = {}): Promise<T> => session.send<T>(method, params, { sessionId });
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Page.navigate', { url: pathToFileURL(file).href });
    const deadline = Date.now() + timeoutMs;
    let last: unknown = null;
    for (;;) {
      try {
        const answer = await send<{ result?: { value?: unknown }; exceptionDetails?: { text?: string; exception?: { description?: string } } }>('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        // A navigation in progress can evaluate before the new document has a root element; that
        // throws in the expression. It is a retry, never an answer like "Uncaught".
        if (answer.exceptionDetails) {
          last = answer.exceptionDetails.exception?.description ?? answer.exceptionDetails.text ?? 'exception';
        } else {
          last = answer.result?.value ?? null;
          if (last !== null && last !== undefined && last !== false && last !== '') return last;
        }
      } catch {
        // The new document may not have its execution context yet.
      }
      if (Date.now() > deadline) throw new Error(`page did not answer ${expression} within ${timeoutMs} ms (last ${String(last)})`);
      await sleep(100);
    }
  } finally {
    await session.close();
  }
};

const pollThumb = async (thumbs: ThumbnailServiceFull, slug: string, timeoutMs = 45_000): Promise<ThumbnailResponse> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const state = await thumbs.get(slug);
    if (state.state === 'ready') return state;
    if (state.state === 'failed' || state.state === 'unavailable') throw new Error(`thumbnail ended ${state.state}: ${state.message ?? ''}`);
    if (Date.now() > deadline) throw new Error(`thumbnail not ready within ${timeoutMs} ms`);
    await sleep(200);
  }
};

test('check and look draw a design with a shelf font, and the font really loads', { timeout: 180_000 }, async (t) => {
  const browserPath = chromeOrSkip(t);
  if (browserPath === null) return;
  const tmp = await useTmpRoot(t);
  const dir = await writeDesign(tmp, 'font-proof', true);

  // The bundled document carries the font inline, so the frame and check/look/export all do.
  const bundled = await bundleDocument(createLiveFileSource(dir), 'index.html', { mode: 'render' });
  assert.ok(bundled.html.includes('data:font/woff2;base64,'), 'the bundled page carries the font as a data: URL');
  assert.ok(!bundled.html.includes('assets/fonts/caveat/Caveat-Latin.woff2'), 'no local font path is left to fetch');
  assert.deepEqual(bundled.missing, []);
  assert.deepEqual(bundled.blocked, []);

  const checked = await runCheck({
    designDir: dir,
    slug: 'font-proof',
    tool: 'cli',
    browserPath,
    probeSource: await probeSource(),
    platform: process.platform,
    isRoot: process.getuid?.() === 0,
    now: () => new Date(),
    budgets: { artboardMs: 30_000, runMs: 120_000 },
  });
  assert.equal(checked.report.render?.state, 'done');
  assert.ok(checked.report.render?.artboards.every((artboard) => artboard.ok), 'the check artboard rendered');
  assert.ok(!checked.report.render?.findings.some((finding) => finding.code === 'console-error'), JSON.stringify(checked.report.render?.findings));
  assert.ok(checked.pngs.length > 0, 'the check saved its PNG');
  assert.ok(!checked.report.static.findings.some((finding) => finding.code === 'ref-missing' || finding.code === 'remote-ref'));

  const targets = (['page'] as const).map((text): DesignWhat => {
    const parsed = parseDesignWhat(text);
    if ('error' in parsed) throw new Error(parsed.error);
    return parsed;
  });
  const looked = await runDesignLook({
    dir,
    slug: 'font-proof',
    targets,
    options: { ...NO_LOOK_OPTIONS },
    open: null,
    browserPath,
    probeSource: await probeSource(),
    platform: process.platform,
    isRoot: process.getuid?.() === 0,
    now: () => new Date(),
  });
  assert.ok(looked.pictures.length > 0, 'look saved a picture');
  assert.ok(!looked.seen.some((line) => line.includes('font-proof')), `look saw no font script error: ${looked.seen.join('; ')}`);
  for (const picture of looked.pictures) {
    const bytes = await readFile(picture.path);
    assert.ok(bytes.length > 100 && bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])), `${picture.path} is a PNG`);
  }
});

test('thumbnails, single-file export and the sandboxed srcdoc frames draw the shelf font', { timeout: 180_000 }, async (t) => {
  const browserPath = chromeOrSkip(t);
  if (browserPath === null) return;
  const tmp = await useTmpRoot(t);
  const dir = await writeDesign(tmp, 'font-proof', true);
  await writeDesign(tmp, 'font-fallback', false);

  // Thumbnails open the design file directly; the same page without the font is the control.
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const versions = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 30 });
  const renders = createRenderService({ store: ctx.store, hub: ctx.hub, onDispose: ctx.onDispose, versions });
  const thumbs = createThumbnailService({
    store: ctx.store,
    settings: ctx.settings,
    hub: ctx.hub,
    log: ctx.log,
    onDispose: ctx.onDispose,
    renders,
    resolveBrowser: () => ({ path: browserPath, source: 'setting' }),
  });
  const withFont = await pollThumb(thumbs, 'font-proof');
  const withoutFont = await pollThumb(thumbs, 'font-fallback');
  assert.equal(withFont.state, 'ready');
  assert.equal(withoutFont.state, 'ready');
  assert.ok(withFont.png !== null && withoutFont.png !== null);
  assert.notEqual(withFont.png, withoutFont.png, 'the thumbnail with the shelf font differs from the fallback');

  // Single-file export: the font is inlined, and the exported HTML loads it when opened offline.
  const outDir = tmp.at('downloads');
  await mkdir(outDir, { recursive: true });
  const exporter = createExportService({
    store: ctx.store,
    settings: ctx.settings,
    log: ctx.log,
    issue: () => undefined,
    downloadsDir: () => outDir,
  });
  const exported = await exporter.export('font-proof', { format: 'html' });
  const exportedHtml = await readFile(exported.path, 'utf8');
  assert.ok(exportedHtml.includes('data:font/woff2;base64,'), 'single-file export carries the font');
  assert.ok(!exportedHtml.includes('assets/fonts/caveat/Caveat-Latin.woff2'));
  const exportProfile = tmp.at('profile-export');
  await mkdir(exportProfile, { recursive: true });
  assert.equal(await evaluatePage(browserPath, exported.path, exportProfile, `document.documentElement ? document.documentElement.getAttribute('data-font') : null`), 'ok', 'exported HTML rendered the font');

  // In-app viewer/canvas frames and Present: the bundled HTML in a sandboxed srcdoc iframe, under
  // OpenChamber's guest policy (font-src allows data:). The frame document is the real one.
  const bundled = (await bundleDocument(createLiveFileSource(dir), 'index.html', { mode: 'render' })).html;
  const editFrame = createFrameDocument(bundled, { artboardId: 'a1', file: 'index.html', mode: 'edit' }, '', 'srcdoc');
  const presentFrame = createFrameDocument(bundled, { artboardId: 'a2', file: 'index.html', mode: 'present' }, '', 'srcdoc');
  assert.equal(editFrame.feed, 'srcdoc');
  assert.equal(presentFrame.feed, 'srcdoc');
  if (editFrame.feed !== 'srcdoc' || presentFrame.feed !== 'srcdoc') return;
  assert.ok(editFrame.html.includes('<base href="about:srcdoc">'));
  const guestPolicy = [
    "default-src 'none'",
    "script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' 'self' data: blob:",
    "style-src 'unsafe-inline' 'self' data: blob:",
    "img-src 'self' data: blob:",
    "font-src 'self' data: blob:",
    "frame-src 'self' data: blob:",
    "object-src 'none'",
    "form-action 'none'",
  ].join('; ');
  const scriptJson = (value: string): string => JSON.stringify(value).replace(/</g, '\\u003c');
  const parentHtml = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${guestPolicy}"></head><body>
<iframe id="edit" sandbox="allow-scripts"></iframe><iframe id="present" sandbox="allow-scripts"></iframe>
<script>
addEventListener('message', function (event) {
  if (event.data && event.data.dcFont) document.documentElement.setAttribute('data-font-' + event.data.mode, event.data.dcFont);
});
document.getElementById('edit').srcdoc = ${scriptJson(editFrame.html)};
document.getElementById('present').srcdoc = ${scriptJson(presentFrame.html)};
</script></body></html>`;
  const parentFile = await tmp.write('srcdoc-parent.html', parentHtml);
  const srcdocProfile = tmp.at('profile-srcdoc');
  await mkdir(srcdocProfile, { recursive: true });
  const srcdocResult = await evaluatePage(
    browserPath,
    parentFile,
    srcdocProfile,
    `(() => { const root = document.documentElement; if (!root) return null; const e = root.getAttribute('data-font-edit'); const p = root.getAttribute('data-font-present'); return e && p ? JSON.stringify({ edit: e, present: p }) : null; })()`,
  );
  assert.equal(srcdocResult, JSON.stringify({ edit: 'ok', present: 'ok' }), 'sandboxed srcdoc frame and Present loaded the font');

  // Canvas screens reference the same design-level assets with ../assets/fonts/; bundling a screen
  // produces the same inlined font the viewer/canvas frames load.
  const canvasDir = await tmp.writeDesign('font-canvas', {
    'design.json': {
      version: 1,
      kind: 'canvas',
      title: 'Font canvas',
      created: '2026-12-23T10:00:00.000Z',
      updated: '2026-12-23T10:00:00.000Z',
      viewports: [LAPTOP],
      screens: [{ id: 'home', title: 'Home', file: 'screens/home.html' }],
      designSystem: { confirmed: false },
    },
    'screens/home.html': designHtml('../assets/fonts/caveat/Caveat-Latin.woff2'),
    'assets/fonts/caveat/Caveat-Latin.woff2': await readFile(path.join(SHELF, 'caveat', 'Caveat-Latin.woff2')),
    'assets/fonts/caveat/Caveat-Latin-Ext.woff2': await readFile(path.join(SHELF, 'caveat', 'Caveat-Latin-Ext.woff2')),
  });
  const canvasBundled = await bundleDocument(createLiveFileSource(canvasDir), 'screens/home.html', { mode: 'render' });
  assert.ok(canvasBundled.html.includes('data:font/woff2;base64,'), 'a canvas screen inlines the design-level font too');
  assert.deepEqual(canvasBundled.missing, []);
});
