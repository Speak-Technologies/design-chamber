// WP-W6 (AD-22; owner, 2026-12-22): an agent's SVG picture never reaches an exported SVG file as SVG. A file handed on is
// opened on its own, where an SVG runs its script and loads its links, so the picture goes in as a PNG drawn from an
// `<img>`. Each hostile picture here reaches out when it is opened as it is (checked first, so the test is known to
// see it); the exported file, and the picture taken out of it, must not.

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { configureArtifactRegistry } from '../../../src/service/artifacts/store.ts';
import { checkBrowserArgs, launchOpenOptions, openCdp } from '../../../src/service/check/cdp.ts';
import { decodePng } from '../../../src/service/check/png-stitch.ts';
import { ensureExportJobs } from '../../../src/service/export/engine.ts';
import { chromeOrSkip } from '../../helpers/chrome-or-skip.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { ARTIFACT, boardRegistry, FONTS_DIR } from '../whiteboard/board-fixtures.ts';

const LOADS = 'http://127.0.0.1:9/a';
const XHTML = 'xmlns:h="http://www.w3.org/1999/xhtml"';
const HOSTILE: readonly (readonly [string, string])[] = [
  ['a script', `<script>fetch("${LOADS}")</script>`],
  ['a handler', `<image href="data:," onerror="fetch('${LOADS}')"/>`],
  ['a web page in it', `<foreignObject width="9" height="9"><h:img ${XHTML} src="${LOADS}"/></foreignObject>`],
  ['a remote picture', `<image width="9" height="9" href="${LOADS}"/>`],
  ['a remote style sheet', `<style>@import "${LOADS}";</style>`],
  // QA round 1
  ['a CSS escape in @import', `<style>@\\import "${LOADS}";</style>`],
  ['a CSS escape in url()', `<style>rect{fill:u\\rl(${LOADS}#a)}</style>`],
  ['an XHTML video poster', `<h:video ${XHTML} poster="${LOADS}"/>`],
  ['an XHTML srcset', `<h:img ${XHTML} srcset="${LOADS} 1x"/>`],
  ['an XHTML refresh', `<h:meta ${XHTML} http-equiv="refresh" content="0;url=${LOADS}"/>`],
  // QA round 2
  ['@import split by CDATA', `<style>@im<![CDATA[port "${LOADS}";]]></style>`],
  ['@import split at the end of CDATA', `<style><![CDATA[@im]]>port "${LOADS}";</style>`],
  ['@import split by a comment', `<style>@im<!-- -->port "${LOADS}";</style>`],
  ['@import split by a processing instruction', `<style>@im<?x y?>port "${LOADS}";</style>`],
  ['@import split by an element', `<style>@im<g/>port "${LOADS}";</style>`],
  ['url() split by a comment', `<style>rect{fill:u<!-- -->rl(${LOADS}#a)}</style>`],
  ['a link with a prefix outside ASCII', `<image xmlns:é="http://www.w3.org/1999/xlink" width="9" height="9" é:href="${LOADS}"/>`],
  ['a script with a prefix outside ASCII', `<é:script xmlns:é="http://www.w3.org/2000/svg">fetch("${LOADS}")</é:script>`],
  ['an animated link with a prefix outside ASCII', `<image xmlns:é="http://www.w3.org/1999/xlink" width="9" height="9"><set attributeName="é:href" to="${LOADS}"/></image>`],
  ['a link hidden behind a harmless one in another value', `<image width="9" height="9" class=" href='#" href="${LOADS}" id=''/>`],
  ['a url() hidden behind a harmless one in a comment', `<style>/*url(#*/rect{fill:url(${LOADS}#a)}</style>`],
];
/** `RAN`: a script says it ran, whether or not it asks for anything. */
const hostileSvg = (body: string): string => `<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9">${body}<rect width="9" height="9" fill="#0a0"/><script>console.log('RAN')</script></svg>`;

const PICTURES: Readonly<Record<string, string>> = {
  // Left half green, right half see-through; no size of its own beyond its viewBox.
  half: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="100" height="100" fill="#00ff00"/></svg>',
  // Twice as wide as tall, shown in a square: stretched to it, as on the board, without empty bands.
  squashed: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" width="200" height="100"><rect width="200" height="100" fill="#0000ff"/></svg>',
  huge: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10" height="10"><rect width="10" height="10" fill="#ff0000"/></svg>',
  broken: '<svg xmlns="http://www.w3.org/2000/svg"><g></svg>',
};
const BOXES: Readonly<Record<string, { w: number; h: number }>> = { half: { w: 200, h: 100 }, squashed: { w: 100, h: 100 }, huge: { w: 9_000, h: 9_000 }, broken: { w: 100, h: 100 } };

test('in Chrome: an exported SVG holds every SVG picture as a PNG, and opening it, or a picture out of it, asks for nothing and runs nothing', async (t) => {
  const chrome = chromeOrSkip(t);
  if (chrome === null) return;
  const tmp = await useTmpRoot(t, 'dc-board-svg-e2e-');
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  configureArtifactRegistry(ctx, boardRegistry());
  await tmp.writeDesign('ideas', { 'artifact.json': ARTIFACT });
  const image = (id: string, x: number, y: number, box: { w: number; h: number }) => ({ id, type: 'image', x, y, ...box, src: `assets/${id}.svg` });
  const items = [...HOSTILE.map((_, n) => image(`h${n}`, n * 120, 0, { w: 100, h: 100 })), ...Object.entries(BOXES).map(([id, box], n) => image(id, n * 300, 200, box))];
  await tmp.write('ideas/board.json', JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'Page', items }] }));
  for (const [n, [, body]] of HOSTILE.entries()) await tmp.write(`ideas/assets/h${n}.svg`, hostileSvg(body));
  for (const [id, text] of Object.entries(PICTURES)) await tmp.write(`ideas/assets/${id}.svg`, text);
  const out = path.join(tmp.root, '.downloads');
  const jobs = ensureExportJobs(ctx, { downloadsDir: () => out, boardFontsDir: FONTS_DIR, browserPath: () => chrome, exportProbe: () => null });
  const { id } = await jobs.start({ kind: 'board-svg', slug: 'ideas', options: { what: { scope: 'page', page: 'pg_1' }, background: 'none', theme: 'light' } });
  let job = jobs.get(id);
  for (let i = 0; i < 3_000 && (job.state === 'queued' || job.state === 'running'); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 40));
    job = jobs.get(id);
  }
  assert.equal(job.state, 'done', JSON.stringify(job));
  assert.deepEqual(job.result?.notes, ["1 SVG picture couldn't be drawn, so it shows as a grey box."]);

  const file = await readFile(path.join(out, 'ideas.svg'), 'utf8');
  assert.doesNotMatch(file, /svg\+xml|127\.0\.0\.1|RAN/);
  const embedded = new Map<string, Buffer>();
  for (const [, item, body] of file.matchAll(/data-id="([^"]+)"(?:(?!data-id=).)*?href="data:image\/png;base64,([^"]+)"/gs)) embedded.set(item ?? '', Buffer.from(body ?? '', 'base64'));
  assert.deepEqual([...embedded.keys()].sort(), items.map((item) => item.id).filter((one) => one !== 'broken').sort());

  const at = (name: string, x: number, y: number): number[] => {
    const png = decodePng(embedded.get(name) ?? Buffer.alloc(0));
    assert.equal(png.channels, 4);
    return [...(png.rows[y]?.subarray(x * 4, x * 4 + 4) ?? [])];
  };
  const size = (name: string): number[] => [embedded.get(name)?.readUInt32BE(16) ?? 0, embedded.get(name)?.readUInt32BE(20) ?? 0];
  assert.deepEqual(size('half'), [400, 200], 'twice its drawn size');
  assert.deepEqual([at('half', 198, 100), at('half', 202, 100)], [[0, 255, 0, 255], [0, 0, 0, 0]], 'sharp, and see-through where the picture is');
  assert.deepEqual([at('squashed', 100, 3), at('squashed', 100, 196)], [[0, 0, 255, 255], [0, 0, 255, 255]]);
  const [w = 0, h = 0] = size('huge');
  assert.ok(w > 2_000 && w === h && w * h <= 8_000_000, `${w} x ${h}`);
  for (const [n, [name]] of HOSTILE.entries()) assert.deepEqual(size(`h${n}`), [200, 200], name);

  // Opened on its own, as somebody the file is sent to would.
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'dc-open-svg-'));
  // One hook, the browser first: Windows won't remove a profile Chrome still holds, and a hook that fails skips the ones
  // after it, which left Chrome running and this process waiting on it until CI gave up.
  let close = async (): Promise<void> => undefined;
  t.after(async () => {
    await close();
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
  });
  const session = await openCdp(chrome, checkBrowserArgs({ workDir, platform: process.platform, isRoot: process.getuid?.() === 0, join: path.join }), launchOpenOptions(undefined, 20_000));
  close = () => session.close();
  const open = async (mime: string, body: Buffer): Promise<{ asked: string[]; ran: boolean }> => {
    const { targetId } = await session.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await session.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
    const own = 'https://opened.invalid/file';
    const asked: string[] = [];
    let ran = false;
    let loaded = false;
    const offs = [
      session.on('Fetch.requestPaused', (event) => {
        if (event.sessionId !== sessionId) return;
        const { requestId, request } = event.params as { requestId: string; request: { url: string } };
        const mine = request.url === own;
        if (!mine && !request.url.startsWith('data:') && !request.url.startsWith('https://opened.invalid/favicon')) asked.push(request.url);
        const answer = mine
          ? session.send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: mime }], body: body.toString('base64') }, { sessionId })
          : session.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, { sessionId });
        answer.catch(() => undefined);
      }),
      session.on('Runtime.consoleAPICalled', (event) => {
        if (event.sessionId === sessionId) ran = true;
      }),
      session.on('Page.loadEventFired', (event) => {
        if (event.sessionId === sessionId) loaded = true;
      }),
    ];
    for (const method of ['Page.enable', 'Runtime.enable']) await session.send(method, {}, { sessionId });
    await session.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, { sessionId });
    await session.send('Page.navigate', { url: own }, { sessionId });
    for (let i = 0; i < 200 && !loaded; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.ok(loaded, 'the file opened');
    await new Promise((resolve) => setTimeout(resolve, 150));
    for (const off of offs) off();
    await session.send('Target.closeTarget', { targetId });
    return { asked, ran };
  };
  for (const [n, [name, body]] of HOSTILE.entries()) {
    const raw = await open('image/svg+xml', Buffer.from(hostileSvg(body)));
    assert.ok(raw.ran && raw.asked.some((url) => url.startsWith(LOADS)), `the test must see what "${name}" does when it is opened as it is: ${JSON.stringify(raw)}`);
    assert.deepEqual(await open('image/png', embedded.get(`h${n}`) ?? Buffer.alloc(0)), { asked: [], ran: false }, name);
  }
  assert.deepEqual(await open('image/svg+xml', Buffer.from(file)), { asked: [], ran: false }, 'the exported file');
});
