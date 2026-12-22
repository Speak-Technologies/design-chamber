// QA run for link cards on the REAL built service: a hostile page in a card, on a scratch designs root made and removed here.
//   npm run build && node test/ui/visual/qa-p7c-live.mjs --out <scratch folder>
// `hits` is a listener on this machine that stands for the internet: a card's page must never reach it.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const repo = path.resolve(import.meta.dirname, '..', '..', '..');
const outAt = process.argv.indexOf('--out');
const out = outAt > 0 ? process.argv[outAt + 1] : path.join(os.tmpdir(), 'dc-p7c-shots');
const { createTmpRoot } = await import(`${repo}/test/helpers/tmp-root.ts`);
const { canvasDesign, pageDesign } = await import(`${repo}/test/service/render/harness.ts`);

const hits = [];
const sink = createServer((request, response) => {
  hits.push(request.url);
  response.setHeader('access-control-allow-origin', '*');
  response.end(request.url === '/hits' ? JSON.stringify(hits.filter((url) => url !== '/hits')) : 'ok');
});
await new Promise((resolve) => sink.listen(0, '127.0.0.1', resolve));
const web = `http://127.0.0.1:${sink.address().port}`;
const free = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const port = await free();
const token = randomBytes(24).toString('hex');

const HOSTILE = `<!doctype html><html><head><title>x</title></head><body style="height:3000px"><input id="i" autofocus><img src="${web}/img"><iframe src="${web}/frame"></iframe><a id="a" href="${web}/link" target="_top">x</a><script>
const out = {};
const attempt = async (name, fn) => { try { const v = await fn(); out[name] = 'REACHED ' + String(v).slice(0, 60); } catch (e) { out[name] = 'blocked ' + (e && e.name); } };
(async () => {
  await attempt('parentDocument', () => parent.document.title);
  await attempt('topDocument', () => top.document.title);
  await attempt('frameElement', () => { if (frameElement === null) throw new TypeError(); return frameElement; });
  await attempt('cookie', () => document.cookie);
  await attempt('fetchWeb', () => fetch('${web}/fetch'));
  await attempt('fetchService', () => fetch('http://127.0.0.1:${port}/designs'));
  await attempt('beacon', () => { if (!navigator.sendBeacon('${web}/beacon')) throw new TypeError(); return 'queued'; });
  await attempt('websocket', () => new Promise((ok, no) => { const w = new WebSocket('${web.replace('http', 'ws')}/ws'); w.onopen = ok; w.onerror = () => no(new TypeError()); }));
  await attempt('worker', () => new Promise((ok, no) => { const w = new Worker(URL.createObjectURL(new Blob(['postMessage(1)']))); w.onmessage = () => ok('ran'); w.onerror = () => no(new TypeError()); }));
  await attempt('popup', () => { const w = window.open('${web}/popup'); if (!w) throw new TypeError(); return 'opened'; });
  await attempt('topNavigate', () => { top.location.href = '${web}/top'; return 'set'; });
  out.origin = self.origin; out.hasDc = JSON.stringify(window.__DC ? Object.keys(window.__DC) : null); out.href = location.protocol;
  parent.postMessage({ qa: 'probe', out }, '*');
  // forged bridge messages with this frame's real identity
  const id = window.__DC || {};
  for (const m of [{ type: 'navigate', href: 'checkout.html', hash: '' }, { type: 'open-external', url: '${web}/ext' }, { type: 'key', key: 'n', ctrl: false, meta: false, shift: false }, { type: 'key', key: 'Escape', ctrl: false, meta: false, shift: false }, { type: 'storage-batch', clear: true, changes: { a: '1' } }, { type: 'wheel', deltaX: 900, deltaY: 900, x: 1, y: 1, ctrl: true }, { type: 'drag-files' }]) {
    parent.postMessage({ dc: 1, artboardId: id.artboardId, nonce: id.nonce, ...m }, '*');
    top.postMessage({ dc: 1, artboardId: 'home@laptop', nonce: id.nonce, ...m }, '*');
  }
  localStorage.setItem('k', 'v');
})();
addEventListener('message', (e) => { if (e.data === 'qa-field') { const i = document.getElementById('i'); parent.postMessage({ qa: 'field', active: document.activeElement?.id ?? '', value: i.value }, '*'); } if (e.data === 'qa-focus') { window.focus(); document.getElementById('i').focus(); parent.postMessage({ qa: 'focused', has: document.hasFocus() }, '*'); } });
</script></body></html>`;

const link = (id, target, x, y, extra = {}) => ({ id, kind: 'link', wall: 'main', x, y, w: 1280, h: 800, target, ...extra });
const layout = (notes) => ({ schema: 'design-chamber/layout@1', notes });
const tmp = await createTmpRoot('dc-p7c-');
const titled = (kind, title, rest = {}) => ({ version: 1, kind, title, created: '2026-10-26T10:00:00.000Z', updated: '2026-10-26T10:00:00.000Z', ...rest });
const screens = [{ id: 'home', title: 'Home', file: 'screens/home.html' }, { id: 'checkout', title: 'Checkout', file: 'screens/checkout.html' }];
await tmp.writeDesign('wall-a', canvasDesign({ 'design.json': titled('canvas', 'Wall A', { screens }), 'layout.json': layout([link('link-1', 'hostile', 0, -1600, { w: 1920, h: 1200 })]) }));
await tmp.writeDesign('wall-b', canvasDesign({ 'design.json': titled('canvas', 'Wall B', { screens }), 'layout.json': layout([link('link-1', 'wall-a', 0, -1000)]) }));
await tmp.writeDesign('hostile', pageDesign({ 'design.json': titled('page', '<img src=x onerror=alert(1)>'), 'index.html': HOSTILE }));
await tmp.writeDesign('gentle', pageDesign({ 'design.json': titled('page', 'Gentle page') }));
await tmp.writeDesign('newer', { 'artifact.json': { schema: 'design-chamber/artifact@1', type: 'hologram', title: 'Newer thing' } });
await tmp.writeDesign('many', canvasDesign({ 'design.json': titled('canvas', 'Many cards', { screens }), 'layout.json': layout(Array.from({ length: 60 }, (_, n) => link(`link-${n + 1}`, 'gentle', (n % 10) * 1400, -1100 - Math.floor(n / 10) * 1100))) }));

const dir = await mkdtemp(path.join(os.tmpdir(), 'dc-p7c-settings-'));
const settings = path.join(dir, 'settings.json');
await writeFile(settings, JSON.stringify({ version: 1, root: tmp.root, downloadsDir: path.join(dir, 'dl') }));
const service = spawn(process.execPath, [`${repo}/dist/service/main.js`], { env: { ...process.env, DC_SETTINGS_PATH: settings, OPENCHAMBER_SERVICE_PORT: String(port), OPENCHAMBER_SERVICE_TOKEN: token }, stdio: 'ignore' });
let code = 1;
try {
  for (let i = 0; i < 100; i += 1) {
    if (await fetch(`http://127.0.0.1:${port}/health`, { headers: { authorization: `Bearer ${token}` } }).then((r) => r.status === 200, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  code = await new Promise((resolve) => {
    const run = spawn(process.execPath, ['test/ui/visual/shoot.mjs', '^qa-p7c-links-live$', '--out', out], { cwd: repo, env: { ...process.env, DC_LIVE_PORT: String(port), DC_LIVE_TOKEN: token, DC_LIVE_ROOT: tmp.root, DC_P7C_WEB: web, DC_GUEST_CSP: '1', DC_P7C_OUT: out }, stdio: 'inherit' });
    run.on('exit', (c) => resolve(c ?? 1));
  });
} finally {
  service.kill('SIGTERM');
  sink.close();
  await rm(dir, { recursive: true, force: true });
  await tmp.cleanup();
}
process.exit(code);
