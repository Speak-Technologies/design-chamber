// QA round 2 of the player's controls, on the REAL built service and viewer: every way a frame stops being seen and comes back.
//   npm run build && node test/ui/visual/live-run.mjs qa-6avid2-live --out <scratch folder>
// A frame out of sight runs in Edit. What must hold: a video the user started is silent there; the document is the same one when it
// returns (no restart, same scroll place, its animation went on); its keys are the stage's again; the wall gets its own mode back.
import { cp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const SLUG = 'live-video-two';
const SCRIPT = `<script>var load = Math.random().toString(36).slice(2), wheels = 0, saved = 0;
addEventListener('wheel', function () { wheels += 1; });
addEventListener('message', function (e) { if (e.data && e.data.qaRun) (0, eval)(e.data.qaRun); });
var talk = document.getElementById('talk');
if (talk && SAVES) talk.addEventListener('pause', function () { saved += 1; localStorage.setItem('at', String(talk.currentTime)); });
setInterval(function () { var o = {}; document.querySelectorAll('video[id]').forEach(function (v) { o[v.id] = { controls: v.getAttribute('controls') !== null, playing: !v.paused, muted: v.muted }; });
var spin = document.getAnimations()[0]; top.postMessage({ qa2: document.title, load: load, y: scrollY, wheels: wheels, saved: saved, spin: spin ? spin.currentTime : null, videos: o }, '*'); }, 50);</script>`;
const page = (title, body, saves = false) => `<!doctype html><html><head><title>${title}</title><style>@keyframes s { to { transform: rotate(360deg) } } .spin { position: absolute; left: 900px; top: 500px; width: 40px; height: 40px; background: teal; animation: s 100s linear infinite }</style></head><body style="margin:0;height:2400px"><h1 style="margin:20px">${title}</h1>${body}<div class="spin"></div>${SCRIPT.replace('SAVES', String(saves))}</body></html>`;
const TALK = '<video id="talk" loop playsinline src="../assets/clip.webm" width="640" height="360" style="position:absolute;left:40px;top:100px"></video>';
const link = (to) => `<a href="${to}.html" style="position:absolute;left:900px;top:120px;width:200px;height:60px;background:gold">Go</a>`;
const SCREENS = {
  home: page('Home', `${TALK}${link('four')}<video id="script" muted loop playsinline src="../assets/clip.webm" width="320" height="180" style="position:absolute;left:40px;top:500px"></video><script>document.getElementById('script').play()</script>`),
  two: page('Two', `${TALK}${link('home')}`),
  three: page('Three', `${TALK}`, true),
  four: page('Four', `<p>Last</p>${link('home')}`),
};

export const run = async (h) => {
  const root = process.env.DC_LIVE_ROOT;
  if (!process.env.DC_LIVE_PORT || !root) return console.log('qa-6avid2-live: no live service, skipping');
  const { check, checkSoon } = h;
  const dir = path.join(root, SLUG);
  await mkdir(path.join(dir, 'screens'), { recursive: true });
  await mkdir(path.join(dir, 'assets'), { recursive: true });
  await cp(path.resolve(import.meta.dirname, '../../../fixtures/media/chrome-recording-vp8.webm'), path.join(dir, 'assets/clip.webm'));
  for (const [id, text] of Object.entries(SCREENS)) await writeFile(path.join(dir, `screens/${id}.html`), text);
  await writeFile(path.join(dir, 'design.json'), JSON.stringify({ version: 1, kind: 'canvas', title: 'Live video two', created: '2026-10-26T10:00:00.000Z', updated: '2026-10-26T10:00:00.000Z', viewports: [{ id: 'laptop', label: 'Laptop', width: 1280, height: 800 }], screens: Object.keys(SCREENS).map((id) => ({ id, title: id, file: `screens/${id}.html` })), comments: [] }));

  const p = await h.openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label: 'qa-6avid2', query: '&live=1&session=ses_live' });
  await p.host(`window.__f = new Map(); addEventListener('message', (e) => { if (e.data && e.data.qa2) window.__f.set(e.data.load, { ...e.data, when: Date.now(), source: e.source }); });
window.__all = () => [...window.__f.values()].filter((f) => Date.now() - f.when < 400).map(({ source, when, ...f }) => f); window.__run = (load, code) => { window.__f.get(load).source.postMessage({ qaRun: code }, '*'); return true; }; true`);
  const all = () => p.host('window.__all()');
  /** The stage's frame of a screen is the last one made; the wall's the first. */
  const stageOf = async (title) => (await all()).filter((f) => f.qa2 === title).at(-1);
  const wallOf = async (title) => (await all()).find((f) => f.qa2 === title);
  const audible = async () => (await all()).filter((f) => f.videos.talk?.playing).map((f) => f.qa2);
  const counter = () => p.guest(`return doc.querySelector('.dc-present-counter')?.textContent?.trim() ?? null`);
  const STAGE = '.dc-present .dc-board[data-present=current]';
  const at = async (selector, x, y) => { const r = await p.rect(selector); const s = r.w / 1280; return [r.x + x * s, r.y + y * s]; };
  const STAGE_KEYS = { focus: '.dc-present .dc-wall' };
  const mode = async (name) => { await p.click('.dc-toolbar [role=radio], .dc-toolbar button', { text: name }); await p.settle(400); };
  const present = async () => {
    await p.click('.dc-present-entry .oc-sdk-btn', { text: 'Present' });
    await p.waitFor(`return !!doc.querySelector('${STAGE}[data-state=ready]')`, 'the stage', 20000);
    await p.settle(900);
  };
  const on = (n, how) => checkSoon(async () => (await counter()) === `${n} / 4`, `${how}: on ${n}`);
  const start = async (title) => {
    if (!(await stageOf(title)).videos.talk.playing) await p.clickAt(...(await at(STAGE, 64, 420)));
    await checkSoon(async () => (await stageOf(title)).videos.talk.playing, `${title}: the user's press starts the video`);
  };

  await p.waitFor(`return !!doc.querySelector('.dc-card[data-slug="${SLUG}"]')`, 'the card', 30000);
  await p.click(`.dc-card[data-slug="${SLUG}"] .dc-card-main`);
  await h.wallReady(p, 1);
  await p.settle(1200);
  const wallLoads = async () => (await all()).map((f) => f.load).sort().join();
  const before = await wallLoads();

  // ---- Present from Edit: each way to leave a screen, and back again
  await present();
  for (const [how, away, n] of [['ArrowRight', () => p.key('ArrowRight', STAGE_KEYS), 2], ['End', () => p.key('End', STAGE_KEYS), 4], ['a link', async () => p.clickAt(...(await at(STAGE, 1000, 150))), 4], ['3 Enter', async () => { await p.key('3', STAGE_KEYS); await p.key('Enter', STAGE_KEYS); }, 3]]) {
    await start('Home');
    const was = await stageOf('Home');
    await away();
    await on(n, how);
    await checkSoon(async () => (await audible()).length === 0, `${how}: nothing the user started plays on`, 4000);
    await p.settle(700);
    await p.key('Home', STAGE_KEYS);
    await on(1, 'Home');
    await checkSoon(async () => (await stageOf('Home'))?.videos.talk.controls === true, `${how}, back: controls again`);
    const now = await stageOf('Home');
    console.log(`  ${how}: same document ${now.load === was.load}`);
    if (n === 2) check(now.load === was.load, `${how}: a neighbour is the same document`);
    check(!now.videos.talk.playing, `${how}, back: the video is stopped`);
  }

  // ---- A neighbour keeps its place, its animation and its keys, also when moved fast
  {
    const first = await stageOf('Home');
    await p.host(`window.__run(${JSON.stringify(first.load)}, 'scrollTo(0, 150)')`);
    await checkSoon(async () => (await stageOf('Home')).y === 150, 'scrolled');
    for (let i = 0; i < 12; i += 1) await p.key(i % 2 ? 'ArrowLeft' : 'ArrowRight', STAGE_KEYS);
    await on(1, '12 fast moves');
    await p.settle(900);
    const back = await stageOf('Home');
    check(back.load === first.load && back.y === 150, `the same document at the same place (${back.y})`);
    check(back.spin > first.spin, 'its animation went on, not over');
    check(back.videos.talk.controls === true, 'its controls are there');
    // In present mode a plain wheel is the design's; a frame left in Edit would send it to the wall.
    const [x, y] = await at(STAGE, 1100, 600);
    await p.wheel(x, y, 0, 100);
    await checkSoon(async () => (await stageOf('Home')).y > 150, 'a wheel scrolls it: it is not in Edit');
    await p.clickAt(x, y);
    await p.key('ArrowRight');
    await on(2, 'a key pressed inside the returned frame');
    await p.settle(600);
  }

  // ---- A design that saves its place on pause: leaving pauses it now, so it writes on its way out
  {
    await p.key('ArrowRight', STAGE_KEYS);
    await on(3, 'ArrowRight');
    await p.settle(700);
    await start('Three');
    await p.settle(500);
    const was = await stageOf('Three');
    await p.key('ArrowLeft', STAGE_KEYS);
    await on(2, 'ArrowLeft');
    await p.settle(900);
    const parked = await stageOf('Three');
    console.log(`  Three on the way out: saved ${was.saved} -> ${parked.saved}, same document ${parked.load === was.load}`);
    await p.key('ArrowRight', STAGE_KEYS);
    await on(3, 'back');
    await p.settle(900);
    const now = await stageOf('Three');
    check(now.load === was.load, 'the save on its way out was accepted: the same document, not loaded again');
    check(!now.videos.talk.playing && now.videos.talk.controls, 'Three is back, stopped, with controls');
  }

  // ---- Closing Present while it plays; the wall's own frames are as they were
  await start('Three');
  await p.key('Escape', STAGE_KEYS);
  await p.waitFor(`return !doc.querySelector('.dc-present')`, 'Present closed');
  await p.settle(700);
  check((await audible()).length === 0, 'Present closed: silence');
  check((await wallLoads()) === before, 'the wall kept every document');
  check((await all()).every((f) => !f.videos.talk?.controls), 'the wall is in Edit: no controls');

  // ---- Present from Play, closed, twice; and Play comes back with a working wheel
  await mode('Play');
  const BOARD = '.dc-design > :not(.dc-present) .dc-board[data-board="home@laptop"]';
  for (let i = 0; i < 2; i += 1) {
    await p.clickAt(...(await at(BOARD, 64, 420)));
    await checkSoon(async () => (await wallOf('Home')).videos.talk.playing, 'plays on the wall');
    await present();
    check(!(await wallOf('Home')).videos.talk.playing, 'the wall is silent under Present');
    await p.key('Escape', STAGE_KEYS);
    await p.waitFor(`return !doc.querySelector('.dc-present')`, 'Present closed');
    await checkSoon(async () => (await wallOf('Home')).videos.talk.controls, 'Play again: controls');
  }
  { const was = (await wallOf('Home')).y; await p.wheel(...(await at(BOARD, 1100, 650)), 0, 120); await checkSoon(async () => (await wallOf('Home')).y > was, 'a wheel scrolls the design: the wall is in Play'); }
  for (let i = 0; i < 9; i += 1) await p.click('.dc-toolbar [role=radio], .dc-toolbar button', { text: i % 2 ? 'Play' : 'Edit', wait: 0 });
  await p.settle(500);
  check((await all()).every((f) => !f.videos.talk?.controls && !f.videos.talk?.playing), 'fast switching ended in Edit: none');
  check((await wallLoads()) === before, 'and no wall frame restarted');

  // ---- A video the design's script started, muted, then given its sound (as a design's own sound button does)
  await present();
  const home = await stageOf('Home');
  console.log(`  script-started: ${JSON.stringify(home.videos.script)}`);
  await start('Home');
  await p.clickAt(...(await at(STAGE, 1100, 650)));
  await p.host(`window.__run(${JSON.stringify(home.load)}, "document.getElementById('script').muted = false")`);
  await p.settle(300);
  await p.key('ArrowRight', STAGE_KEYS);
  await on(2, 'ArrowRight');
  await p.settle(1200);
  // Known issue KI-262: it plays on. Printed, not judged.
  console.log(`  UNMUTED script-started video behind the next screen: ${JSON.stringify((await stageOf('Home')).videos.script)}`);
  await p.shot('qa-6avid2-two');
  await p.key('Escape', STAGE_KEYS);
  await p.settle(600);
  await p.close();
};
