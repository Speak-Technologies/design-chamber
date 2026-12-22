// Whole wall export with hostile link cards: the REAL built service and Chrome, on a scratch designs root made here.
//   npm run build && node test/service/export/qa-link-live.mjs --out <scratch folder>
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const repo = path.resolve(import.meta.dirname, '..', '..', '..');
const out = process.argv[process.argv.indexOf('--out') + 1];
await mkdir(out, { recursive: true });
const { createTmpRoot } = await import(`${repo}/test/helpers/tmp-root.ts`);
const { canvasDesign, pageDesign } = await import(`${repo}/test/service/render/harness.ts`);
const { solidPng } = await import(`${repo}/test/service/export/pptx-fixtures.ts`);
const port = await new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const token = randomBytes(24).toString('hex');
const tmp = await createTmpRoot('dc-p7c2-');
const at = '2026-10-26T10:00:00.000Z';
const titled = (kind, title, rest = {}) => ({ version: 1, kind, title, created: at, updated: at, ...rest });
const screens = [{ id: 'home', title: 'Home', file: 'screens/home.html' }];
const link = (n, target, x, y) => ({ id: `link-${n}`, kind: 'link', wall: 'main', x, y, w: 1280, h: 800, target });
const canvas = (slug, targets, per = 6) => tmp.writeDesign(slug, canvasDesign({ 'design.json': titled('canvas', slug, { screens }), 'layout.json': { schema: 'design-chamber/layout@1', notes: targets.map((t, n) => link(n + 1, t, (n % per) * 1400, -1100 - Math.floor(n / per) * 950)) } }));
const page = async (slug, title, thumb) => { await tmp.writeDesign(slug, pageDesign({ 'design.json': titled('page', title), 'index.html': `<!doctype html><title>${slug}</title><body style="background:#c0f;color:#fff"><h1>RENDERED ${slug}</h1><script>document.title='ran'</script>` })); if (thumb) await writeFile(path.join(tmp.root, slug, '.thumb.png'), thumb); };
const good = solidPng(320, 200, [20, 150, 90]);
const truncated = good.subarray(0, 60);
const lying = Buffer.from(good); lying.writeUInt32BE(7680, 20);
const outside = path.join(os.tmpdir(), `dc-p7c2-outside-${port}.png`);
await writeFile(outside, solidPng(320, 200, [255, 0, 0]));
await page('good', 'Good thumb', good);
await page('markup', '"><img src=x onerror=alert(1)></b></div><style>*{display:none}</style>', good);
await page('longname', 'Very long title '.repeat(12), good);
await page('truncated', 'Truncated png', truncated);
await page('lying', 'Lying header', lying);
await page('svg', 'SVG named png', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><script>alert(1)</script><rect width="320" height="200" fill="red"/></svg>'));
await page('sigsvg', 'Signature then SVG', Buffer.concat([good.subarray(0, 24), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="320" height="200" fill="red"/></svg>')]));
await page('outside', 'Thumb links outside', null); await symlink(outside, path.join(tmp.root, 'outside', '.thumb.png'));
await page('dirthumb', 'Thumb is a folder', null); await mkdir(path.join(tmp.root, 'dirthumb', '.thumb.png'));
await page('fifo', 'Thumb is a pipe', null); execFileSync('mkfifo', [path.join(tmp.root, 'fifo', '.thumb.png')]);
await page('big', 'Five megabytes', Buffer.concat([good, Buffer.alloc(5 << 20)]));
await symlink(path.join(tmp.root, 'good'), path.join(tmp.root, 'linkdir'));
await tmp.writeDesign('newer', { 'artifact.json': { schema: 'design-chamber/artifact@1', type: 'hologram', title: 'Newer thing' } });
await tmp.writeDesign('broken', { 'design.json': '{ not json', 'index.html': 'x' });
await tmp.writeDesign('nothing', { 'design.json': titled('page', 'Not written yet') });
const HOSTILE = ['good', 'markup', 'longname', 'truncated', 'lying', 'svg', 'sigsvg', 'outside', 'dirthumb', 'fifo', 'big', 'linkdir', 'newer', 'broken', 'nothing', 'gone', 'constructor', 'hostile-wall'];
await canvas('hostile-wall', HOSTILE);
// A real thumbnail's worst case the limits let through, 50 different ones.
const tall = solidPng(640, 7680, [90, 90, 200]);
for (let n = 0; n < 50; n += 1) await page(`t${n}`, `Tall ${n}`, tall);
await canvas('fifty', Array.from({ length: 50 }, (_, n) => `t${n}`), 10);
await tmp.writeDesign('only-cards', { 'design.json': titled('canvas', 'Only cards', { viewports: [{ id: 'laptop', label: 'Laptop', width: 1280, height: 800 }], screens: [] }), 'layout.json': { schema: 'design-chamber/layout@1', notes: [link(1, 'good', 0, 0)] } });

const dir = await mkdtemp(path.join(os.tmpdir(), 'dc-p7c2-set-'));
const settings = path.join(dir, 'settings.json');
await writeFile(settings, JSON.stringify({ version: 1, root: tmp.root, downloadsDir: path.join(dir, 'dl') }));
const service = spawn(process.execPath, [`${repo}/dist/service/main.js`], { env: { ...process.env, DC_SETTINGS_PATH: settings, OPENCHAMBER_SERVICE_PORT: String(port), OPENCHAMBER_SERVICE_TOKEN: token }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; service.stdout.on('data', (d) => { log += d; }); service.stderr.on('data', (d) => { log += d; });
const api = async (method, url, body) => { const r = await fetch(`http://127.0.0.1:${port}${url}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, body: await r.json().catch(() => null) }; };
try {
  for (let i = 0; i < 100; i += 1) { if (await api('GET', '/health').then((r) => r.status === 200, () => false)) break; await new Promise((r) => setTimeout(r, 100)); }
  for (const slug of ['hostile-wall', 'fifty', 'only-cards']) {
    const from = Date.now();
    const started = await api('POST', '/export-jobs', { kind: 'wall', slug });
    let job = started.body?.job;
    while (job && (job.state === 'queued' || job.state === 'running')) { await new Promise((r) => setTimeout(r, 200)); job = (await api('GET', `/export-jobs/${job.id}`)).body.job; }
    console.log(slug, started.status, Date.now() - from, 'ms', JSON.stringify(job ?? started.body));
    if (job?.result?.path) await copyFile(job.result.path, path.join(out, `${slug}.png`));
  }
  // The check picture, through the agent's own command.
  const said = await new Promise((ok) => { const run = spawn(process.execPath, [`${repo}/dist/cli/dc.mjs`, 'check', path.join(tmp.root, 'hostile-wall')], { env: { ...process.env, DC_SETTINGS_PATH: settings } }); let text = ''; run.stdout.on('data', (d) => { text += d; }); run.stderr.on('data', (d) => { text += d; }); run.on('exit', (code) => ok(`exit ${code}\n${text}`)); });
  console.log('check', said.slice(0, 2500));
  const picture = /\S*wall\S*\.png/.exec(said.replaceAll('hostile-wall', 'HW'))?.[0]?.replaceAll('HW', 'hostile-wall');
  if (picture) await copyFile(path.resolve(tmp.root, picture), path.join(out, 'check-wall.png')).catch((e) => console.log(e.message));
  console.log('targets listing', (await readdir(path.join(tmp.root, 'good'))).join(' '));
  console.log('log', log.split('\n').filter((l) => /warn|error/i.test(l)).slice(0, 8).join('\n'));
} finally {
  service.kill('SIGTERM');
  await rm(dir, { recursive: true, force: true }); await rm(outside, { force: true }); await tmp.cleanup();
}
