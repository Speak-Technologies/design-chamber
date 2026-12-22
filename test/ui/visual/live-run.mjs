// Runs a `?live=1` visual scenario on the REAL built service, on a scratch designs root it makes and removes (never the user's).
//   npm run build && node test/ui/visual/live-run.mjs [scenario filter, default canvas-live] [--out <scratch folder>]
// It writes one design, `live-coffee` (a canvas with a Home screen, css/site.css and assets/hero.png), starts dist/service/main.js
// on a free port with a throwaway token and settings file, runs shoot.mjs with DC_LIVE_PORT and DC_LIVE_TOKEN set (DC_LIVE_ROOT
// names the scratch root for scenarios that read the files), prints what the files look like afterwards, and cleans up.
// The scenarios that use it (canvas-live, qa-6a-ui-live, c6-ui-live, qa-c6r4-undos) skip themselves when those variables are not set.
// c6-ui-live gets its own seed (a design with Home, Pricing and Checkout, and the word "month" in six places on the three screens), so
// `node test/ui/visual/live-run.mjs c6-ui-live --out <scratch folder>` runs from the repo with nothing else to set up.
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const repo = path.resolve(import.meta.dirname, '..', '..', '..');
const outAt = process.argv.indexOf('--out');
const out = outAt > 0 ? process.argv[outAt + 1] : path.join(os.tmpdir(), 'dc-live-shots');
const filter = process.argv[2] && process.argv[2] !== '--out' ? process.argv[2] : 'canvas-live';
const { createTmpRoot } = await import(`${repo}/test/helpers/tmp-root.ts`);
const { canvasDesign } = await import(`${repo}/test/service/render/harness.ts`);
const { png } = await import(`${repo}/test/helpers/media-bytes.ts`);

const tmp = await createTmpRoot('dc-live-');
const HOME = '<!doctype html><html><head><title>Home</title><link rel="stylesheet" href="../css/site.css"></head><body><h1>Roasted this week</h1><p class="lead">Every Friday we roast.</p><img class="hero" src="../assets/hero.png" alt="Beans" width="320" height="200"></body></html>';
const c6 = /c6-ui-live|qa-c6r4-undos/.test(filter);
const page = (title, body) => `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;
const C6_SCREENS = [['home', 'Home', page('Home', '<h1>Roasted this week</h1><p>One bag every month, or two bags every month.</p><p>We roast on Mondays.</p>')], ['pricing', 'Pricing', page('Pricing', '<h1>Pick a rhythm</h1><p>Pay each month.</p><p>Skip a month any time.</p><p>Cancel next month.</p>')], ['checkout', 'Checkout', page('Checkout', '<h1>Almost there</h1><p>Your first charge lands next month.</p><p>Thanks for ordering.</p>')]];
await tmp.writeDesign('live-coffee', c6
  ? canvasDesign({
      'design.json': { version: 1, kind: 'canvas', title: 'Live coffee', created: '2026-10-26T10:00:00.000Z', updated: '2026-10-26T10:00:00.000Z', screens: C6_SCREENS.map(([id, title]) => ({ id, title, file: `screens/${id}.html` })) },
      ...Object.fromEntries(C6_SCREENS.map(([id, , html]) => [`screens/${id}.html`, html])),
    })
  : canvasDesign({ 'screens/home.html': HOME, 'css/site.css': '/* site */\n.lead {\n  font-size: 16px;\n}\n', 'assets/hero.png': png(640, 400) }));
const dir = await mkdtemp(path.join(os.tmpdir(), 'dc-live-settings-'));
const settings = path.join(dir, 'settings.json');
await writeFile(settings, JSON.stringify({ version: 1, root: tmp.root, downloadsDir: path.join(dir, 'dl') }));
const free = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const port = await free();
const token = randomBytes(24).toString('hex');
const service = spawn(process.execPath, [`${repo}/dist/service/main.js`], { env: { ...process.env, DC_SETTINGS_PATH: settings, OPENCHAMBER_SERVICE_PORT: String(port), OPENCHAMBER_SERVICE_TOKEN: token }, stdio: 'ignore' });
for (let i = 0; i < 100; i += 1) {
  const ok = await fetch(`http://127.0.0.1:${port}/health`, { headers: { authorization: `Bearer ${token}` } }).then((r) => r.status === 200, () => false);
  if (ok) break;
  await new Promise((r) => setTimeout(r, 100));
}
let code = 1;
try {
  code = await new Promise((resolve) => {
    const run = spawn(process.execPath, ['test/ui/visual/shoot.mjs', filter, '--out', out], { cwd: repo, env: { ...process.env, DC_LIVE_PORT: String(port), DC_LIVE_TOKEN: token, DC_LIVE_ROOT: tmp.root, NODE_OPTIONS: '--max-old-space-size=2048' }, stdio: 'inherit' });
    run.on('exit', (c) => resolve(c ?? 1));
  });
  console.log('--- files after the run');
  if (c6) {
    for (const file of ['screens/home.html', 'screens/pricing.html', 'screens/checkout.html', 'layout.json']) console.log(`${file}:\n${await readFile(tmp.at(`live-coffee/${file}`), 'utf8').catch(() => '(none)')}`);
  } else {
    console.log('site.css:\n' + (await readFile(tmp.at('live-coffee/css/site.css'), 'utf8')));
    console.log('home img tag:', (await readFile(tmp.at('live-coffee/screens/home.html'), 'utf8')).match(/<img[^>]*>/)?.[0]);
    console.log('assets:', (await readdir(tmp.at('live-coffee/assets'))).join(', '));
  }
} finally {
  service.kill('SIGTERM');
  await rm(dir, { recursive: true, force: true });
  await tmp.cleanup();
}
process.exit(code);
