// QA of the player's controls in Play and Present, on the REAL built service and the real viewer (`?live=1`):
//   npm run build && node test/ui/visual/live-run.mjs qa-6avid-live --out <scratch folder>
// It writes a design of its own (`live-video`, three screens) into the scratch root the runner made, so it needs DC_LIVE_ROOT.
// What it holds the added `controls` to: they never reach design.json (a comment made in Edit after Play, and one made in Present),
// a file of the design or an export; and a video started in Present stops being heard once another screen is on show.
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const SLUG = 'live-video';
const REPORT = `<script>setInterval(function () { var o = {}; document.querySelectorAll('video[id]').forEach(function (v) { o[v.id] = { controls: v.getAttribute('controls'), paused: v.paused, at: v.currentTime }; }); top.postMessage({ qaVideo: document.title, videos: o }, '*'); }, 60);</script>`;
const page = (title, body) => `<!doctype html><html><head><title>${title}</title></head><body style="margin:0"><h1 style="margin:20px">${title}</h1>${body}${REPORT}</body></html>`;
const HOME = page('Home', `<video id="talk" loop playsinline src="../assets/clip.webm" width="640" height="360" style="position:absolute;left:40px;top:100px"></video>
<div style="position:absolute;left:720px;top:100px;width:480px;height:270px"><video id="hero" autoplay muted loop playsinline src="../assets/clip.webm" width="480" height="270"></video><a href="two.html" style="position:absolute;left:140px;top:110px;width:200px;height:50px;background:#fff">Start now</a></div>
<video id="short" muted playsinline width="320" height="180" style="position:absolute;left:40px;top:500px"><source src="../assets/clip.webm" type="video/webm"></video>`);

export const run = async (h) => {
  const root = process.env.DC_LIVE_ROOT;
  if (!process.env.DC_LIVE_PORT || !root) return console.log('qa-6avid-live: no live service, skipping');
  const { check, checkSoon } = h;
  const dir = path.join(root, SLUG);
  await mkdir(path.join(dir, 'screens'), { recursive: true });
  await mkdir(path.join(dir, 'assets'), { recursive: true });
  await cp(path.resolve(import.meta.dirname, '../../../fixtures/media/chrome-recording-vp8.webm'), path.join(dir, 'assets/clip.webm'));
  const files = { 'screens/home.html': HOME, 'screens/two.html': page('Two', '<p>Second</p>'), 'screens/three.html': page('Three', '<p>Third</p>') };
  for (const [file, text] of Object.entries(files)) await writeFile(path.join(dir, file), text);
  await writeFile(path.join(dir, 'design.json'), JSON.stringify({ version: 1, kind: 'canvas', title: 'Live video', created: '2026-10-26T10:00:00.000Z', updated: '2026-10-26T10:00:00.000Z', viewports: [{ id: 'laptop', label: 'Laptop', width: 1280, height: 800 }], screens: ['home', 'two', 'three'].map((id) => ({ id, title: id, file: `screens/${id}.html` })), comments: [] }));

  const p = await h.openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label: 'qa-6avid', query: '&live=1&session=ses_live' });
  await p.host(`window.__f = new Map(); addEventListener('message', (e) => { if (e.data && e.data.qaVideo) window.__f.set(e.source, { title: e.data.qaVideo, videos: e.data.videos, when: Date.now() }); }); window.__home = () => [...window.__f.values()].filter((f) => f.title === 'Home' && Date.now() - f.when < 400).map((f) => f.videos); true`);
  // Every Home frame that is alive now: the wall's comes first, the stage's is the last made.
  const homes = () => p.host('window.__home()');
  const video = async (id) => (await homes()).at(-1)?.[id] ?? null;
  const counter = () => p.guest(`return doc.querySelector('.dc-present-counter')?.textContent?.trim() ?? null`);
  const design = async () => JSON.parse(await readFile(path.join(dir, 'design.json'), 'utf8'));
  await p.waitFor(`return !!doc.querySelector('.dc-card[data-slug="${SLUG}"]')`, 'the card', 30000);
  await p.click(`.dc-card[data-slug="${SLUG}"] .dc-card-main`);
  await h.wallReady(p, 1);
  await p.settle(900);

  /** A design point of Home on screen. */
  const at = async (selector, x, y) => { const r = await p.rect(selector); const s = r.w / 1280; return [r.x + x * s, r.y + y * s]; };
  const BOARD = '.dc-design > :not(.dc-present) .dc-board[data-board="home@laptop"]';
  const STAGE = '.dc-present .dc-board[data-present=current]';
  const writeComment = async (words) => {
    await p.waitFor('return !!doc.querySelector(".dc-composer textarea, .dc-pop textarea")', 'the composer', 8000);
    await p.type('.dc-composer textarea, .dc-pop textarea', words);
    await p.key('Enter', { ctrl: true });
    await checkSoon(async () => (await design()).comments.some((c) => c.body === words), `the comment "${words}" is saved`);
    const html = (await design()).comments.find((c) => c.body === words)?.anchor.html;
    console.log(`  anchor of "${words}": ${html}`);
    return html ?? '';
  };

  // Play, then straight to Edit, many times and fast: no controls in Edit, and the comment's tag is the file's.
  check((await video('talk'))?.controls === null, 'Edit: no controls');
  await p.click('.dc-toolbar [role=radio], .dc-toolbar button', { text: 'Play' });
  await checkSoon(async () => (await video('talk'))?.controls === '', 'Play: controls');
  check((await video('hero'))?.controls === null, 'Play: none on the hero');
  await p.shot('qa-6avid-play');
  for (let i = 0; i < 6; i += 1) {
    await p.click('.dc-toolbar [role=radio], .dc-toolbar button', { text: i % 2 ? 'Play' : 'Edit', wait: 0 });
  }
  await p.click('.dc-toolbar [role=radio], .dc-toolbar button', { text: 'Edit', wait: 0 });
  await p.settle(400);
  check((await video('talk'))?.controls === null, 'Edit after fast switching: none');
  await p.clickAt(...(await at(BOARD, 200, 560)));
  await p.settle(700);
  console.log('  toolbar in Edit:', await p.guest(`return [...doc.querySelectorAll('.dc-seltoolbar .oc-sdk-btn')].map((b) => b.getAttribute('aria-label') + (b.disabled ? ' (off)' : '')).join('|') + ' / ' + (doc.querySelector('.dc-seltoolbar')?.textContent ?? '')`));
  if (await p.guest(`return !!doc.querySelector('.dc-seltoolbar [data-action=comment]')`)) await p.click('.dc-seltoolbar [data-action=comment]');
  check(!/controls/.test(await writeComment('from edit')), 'a comment made in Edit does not say controls');
  await p.key('Escape', { focus: '.dc-wall' });

  // Present
  await p.click('.dc-present-entry .oc-sdk-btn', { text: 'Present' });
  await p.waitFor(`return !!doc.querySelector('${STAGE}[data-state=ready]')`, 'the stage', 20000);
  await p.settle(800);
  await checkSoon(async () => (await video('talk'))?.controls === '', 'Present: controls');
  await p.shot('qa-6avid-present');
  await p.click('.dc-present-tools .oc-sdk-btn', { text: 'Comment' });
  await p.settle(300);
  await p.clickAt(...(await at(STAGE, 200, 560)));
  check(!/controls/.test(await writeComment('from present')), 'a comment made in Present does not say controls');
  await p.shot('qa-6avid-present-comment');
  await p.key('Escape', { focus: '.dc-present .dc-wall' });
  await p.settle(300);
  if (!(await p.guest(`return !!doc.querySelector('${STAGE}')`))) {
    await p.click('.dc-present-entry .oc-sdk-btn', { text: 'Present' });
    await p.waitFor(`return !!doc.querySelector('${STAGE}[data-state=ready]')`, 'the stage', 20000);
    await p.settle(800);
  }

  // The CTA over the hero follows its link.
  await p.clickAt(...(await at(STAGE, 960, 235)));
  await checkSoon(async () => (await counter()) === '2 / 3', `a press on the button over the hero goes to Two (${await counter()})`);
  await p.settle(600);
  await p.key('ArrowLeft', { focus: '.dc-present .dc-wall' });
  await checkSoon(async () => (await counter()) === '1 / 3', 'back on Home');
  await p.settle(800);

  // Each key after a mouse press on play.
  const press = async () => p.clickAt(...(await at(STAGE, 40 + 24, 100 + 360 - 40)));
  for (const [key, want] of [['ArrowRight', '2 / 3'], [' ', '2 / 3'], ['PageDown', '2 / 3'], ['End', '3 / 3'], ['ArrowDown', '2 / 3']]) {
    const was = (await video('talk')).paused;
    await press();
    await checkSoon(async () => (await video('talk')).paused === !was, `before ${JSON.stringify(key)}: the press on play worked`);
    await p.settle(200);
    await p.key(key);
    await checkSoon(async () => (await counter()) === want, `${JSON.stringify(key)} after a press on the player goes to ${want} (${await counter()})`, 3000);
    await p.settle(500);
    await p.key('Home', { focus: '.dc-present .dc-wall' });
    await checkSoon(async () => (await counter()) === '1 / 3', 'Home');
    await p.settle(700);
  }

  // Leaving a screen whose video the user started.
  if ((await video('talk')).paused) { await press(); await checkSoon(async () => !(await video('talk')).paused, 'the video plays'); }
  await p.key('ArrowRight', { focus: '.dc-present .dc-wall' });
  await checkSoon(async () => (await counter()) === '2 / 3', 'on Two');
  await p.settle(1500);
  const left = await homes();
  console.log(`  Home's frames while Two is on show: ${JSON.stringify(left.map((one) => one.talk))}`);
  await p.shot('qa-6avid-left-playing');
  check(left.every((one) => one.talk.paused), 'a video the user started is not still playing behind the next screen');

  await p.key('Escape', { focus: '.dc-present .dc-wall' });
  await p.settle(900);

  // Present started from Play with a video running on the wall.
  await p.click('.dc-toolbar [role=radio], .dc-toolbar button', { text: 'Play' });
  await p.settle(700);
  await p.clickAt(...(await at(BOARD, 64, 420)));
  await p.settle(600);
  await p.shot('qa-6avid-wall-play');
  await checkSoon(async () => !(await homes())[0].talk.paused, 'the video plays on the wall in Play');
  await p.click('.dc-present-entry .oc-sdk-btn', { text: 'Present' });
  await p.waitFor(`return !!doc.querySelector('${STAGE}[data-state=ready]')`, 'the stage', 20000);
  await p.settle(900);
  console.log(`  Home's frames, Present started from Play: ${JSON.stringify((await homes()).map((one) => one.talk))}`);
  check((await homes())[0].talk.paused, 'a video started on the wall is not still playing behind the stage');
  await p.key('Escape', { focus: '.dc-present .dc-wall' });
  await p.settle(900);

  // Present closed: the wall is in Play again, with its controls, the video still stopped and the background still running.
  await checkSoon(async () => (await homes())[0].talk.controls === '', 'back on the wall in Play: controls again');
  { const wall = (await homes())[0]; check(wall.talk.paused && !wall.hero.paused, 'back on the wall: the video stays stopped, the background runs on'); }

  // Replace the video by hand straight after Play, then the files.
  await p.click('.dc-toolbar [role=radio], .dc-toolbar button', { text: 'Edit', wait: 0 });
  await p.clickAt(...(await at(BOARD, 330, 660)));
  await p.settle(700);
  await p.shot('qa-6avid-pick');
  await p.waitFor(`return !!doc.querySelector('.dc-seltoolbar [data-action=replace]')`, 'Replace video', 8000);
  await p.settle(500);
  await p.click('.dc-seltoolbar [data-action=replace]');
  const clip = (await readFile(path.join(dir, 'assets/clip.webm'))).toString('base64');
  await p.guest(`const input = doc.querySelector('.dc-media-input'); const bytes = Uint8Array.from(atob('${clip}'), (c) => c.charCodeAt(0)); const data = new DataTransfer(); data.items.add(new File([bytes], 'new.webm', { type: 'video/webm' })); input.files = data.files; input.dispatchEvent(new Event('change', { bubbles: true })); return true`);
  await checkSoon(async () => (await readFile(path.join(dir, 'screens/home.html'), 'utf8')) !== HOME, 'Replace wrote the file', 20000);
  const now = await readFile(path.join(dir, 'screens/home.html'), 'utf8');
  console.log('  after Replace:', now.match(/<video id="short"[^>]*>/)?.[0]);
  check(!/<video[^>]* controls/.test(now), 'the file has no controls after Replace');
  const api = (route, init) => fetch(`http://127.0.0.1:${process.env.DC_LIVE_PORT}${route}`, { ...init, headers: { authorization: `Bearer ${process.env.DC_LIVE_TOKEN}`, 'content-type': 'application/json' } });
  const exported = await (await api(`/designs/${SLUG}/export`, { method: 'POST', body: JSON.stringify({ format: 'html', screen: 'home' }) })).json();
  console.log('  export:', JSON.stringify(exported).slice(0, 200));
  const text = await readFile(exported.path, 'utf8');
  check(text.includes('<video') && !/<video[^>]* controls/.test(text), 'the export has none');
  const grepped = [];
  const walk = async (at) => { for (const one of await readdir(at, { withFileTypes: true })) { const full = path.join(at, one.name); if (one.isDirectory()) await walk(full); else if (/<video[^>]* controls/.test((await readFile(full)).toString('latin1'))) grepped.push(path.relative(dir, full)); } };
  await walk(dir);
  console.log('  files that say controls:', grepped.join(', ') || 'none');
  await p.close();

  // A single-page design opens in Play: the page, the narrow rail and a phone.
  const one = path.join(root, 'live-one');
  await mkdir(path.join(one, 'assets'), { recursive: true });
  await cp(path.join(dir, 'assets/clip.webm'), path.join(one, 'assets/clip.webm'));
  await writeFile(path.join(one, 'index.html'), HOME.replaceAll('../assets', 'assets'));
  await writeFile(path.join(one, 'design.json'), JSON.stringify({ version: 1, kind: 'page', title: 'Live one', created: '2026-10-26T10:00:00.000Z', updated: '2026-10-26T10:00:00.000Z', comments: [] }));
  for (const [tag, opts] of [['page', { width: 1400, height: 900, surface: 'page' }], ['rail', { width: 320, height: 780, surface: 'panel' }], ['phone', { ...h.PHONE, surface: 'page' }]]) {
    const q = await h.openPage({ ...opts, theme: 'light', label: `one-${tag}`, query: '&live=1&session=ses_live' });
    await q.host(`window.__one = null; addEventListener('message', (e) => { if (e.data && e.data.qaVideo) window.__one = e.data.videos; }); true`);
    await q.waitFor(`return !!doc.querySelector('[data-slug="live-one"]')`, 'the design', 30000);
    await q.settle(500);
    await q.click('.dc-card[data-slug="live-one"] .dc-card-main, .dc-row[data-slug="live-one"] .dc-row-main');
    await checkSoon(async () => { const v = await q.host('window.__one'); return v?.talk.controls === '' && v.hero.controls === null; }, `a page design (${tag}): controls on the video, none on the hero`, 15000);
    await q.settle(500);
    await q.shot(`qa-6avid-one-${tag}`);
    await q.close();
  }
};
