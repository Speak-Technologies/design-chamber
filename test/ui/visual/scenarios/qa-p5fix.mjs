// QA regression scenario for the PR 5 browser-test fixes (design system page):
//   1. the one-line cover opens AND shuts from its own button, with nothing repainted in between (mouse and keyboard);
//   2. ticking the first row on show in a long Files list leaves that row in reach, and a second press unticks it;
//   3. a move that is refused deep in the list says so on screen;
//   4. a phone on its side keeps Looks good and Needs work on screen when the system has an open comment.
// DC_QA_ONLY=<tag regex> limits the flows.

const FAKE = 'window.frames[0].__dcFake';
const TABLET = { formFactor: 'tablet', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 0, left: 0 }, keyboard: 0 };
const SIDE = { formFactor: 'phone', pointer: 'coarse', insets: { top: 0, right: 34, bottom: 0, left: 34 }, keyboard: 0 };
const row = (i) => ({ path: `assets/media/file-${String(i + 1).padStart(3, '0')}.png`, kind: 'picture', bytes: 5000 + i, stamp: { size: 5000 + i, mtime: '2026-12-01T10:00:00.000Z' }, uses: [], usedBy: [], usedByCount: 0, movable: true });
const REACH = 'const reach = (n) => { if (!n || !n.getClientRects().length) return false; const r = n.getBoundingClientRect(); const x = r.left + r.width / 2; const y = r.top + r.height / 2; const t = doc.elementFromPoint(x, y); return y < win.innerHeight && !!t && (t === n || n.contains(t)); };';

const openSystem = async (h, p, surface, id) => {
  await h.listReady(p);
  if (surface === 'panel') await p.click('.dc-rail-head .dc-iconbtn[aria-label="Design systems"]');
  else await p.click('.dc-library-bar .oc-sdk-btn', { text: 'Design systems' });
  await p.waitFor('return doc.querySelectorAll(".dc-sys[data-id]").length >= 5', 'the systems list');
  await p.click(`.dc-sys[data-id="${id}"] .dc-sys-main`);
  await p.waitFor('return !!doc.querySelector(".dc-syspg[data-state=ready]")', 'the system page');
  await p.settle(600);
};

const openFiles = async (h, p) => {
  await h.listReady(p);
  await p.host(`${FAKE}.systemFiles.seed('tidepool', ${JSON.stringify(Array.from({ length: 200 }, (_, i) => row(i)))}, {}); true`);
  await openSystem(h, p, 'page', 'tidepool');
  await p.guest('const r = doc.querySelector(".dc-syspg-row[data-focus-key=\\"row:assets\\"]"); if (r.offsetParent === null) doc.querySelector(".dc-syspg-area[data-area=brand] .dc-syspg-area-head").click(); return true');
  await p.settle(200);
  await p.click('.dc-syspg-row[data-focus-key="row:assets"]');
  await p.waitFor('return doc.querySelector(".dc-fv")?.dataset.state === "ready"', 'the files');
  await p.settle(400);
};

const coverFlow = async (h) => {
  const tag = 'qa-p5fix-cover';
  const p = await h.openPage({ width: 320, height: 700, surface: 'panel', theme: 'dark', label: tag });
  console.log(tag);
  await openSystem(h, p, 'panel', 'tidepool');
  const open = () => p.guest('return doc.querySelector(".dc-cover").dataset.open');
  await p.click('.dc-cover-toggle');
  h.check((await open()) === 'true', `${tag}: a press opens the cover`);
  await p.click('.dc-cover-toggle');
  h.check((await open()) === 'false', `${tag}: the next press shuts it, with nothing else pressed in between (open: ${await open()})`);
  await p.shot(tag);
  await p.close();
};

const tickFlow = async (h, name, view) => {
  const tag = `qa-p5fix-tick-${name}`;
  const p = await h.openPage({ ...view, surface: 'page', theme: 'dark', label: tag });
  console.log(tag);
  await openFiles(h, p);
  const target = '.dc-fv-row:nth-child(100) .dc-fv-check';
  // The 100th row is the first whole row in the list's scroll box.
  for (let i = 0; i < 3; i += 1) {
    await p.guest(`const s = doc.querySelector('.dc-syspg-scroll'); s.scrollTop += doc.querySelector('.dc-fv-row:nth-child(100)').getBoundingClientRect().top - s.getBoundingClientRect().top - 4; return true`);
    await p.settle(200);
  }
  const at = await p.guest(`const r = doc.querySelector(${JSON.stringify(target)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }`);
  const press = () => (view.device ? p.tap(at.x, at.y) : p.clickAt(at.x, at.y));
  await press();
  await p.settle(400);
  const picked = () => p.guest('return doc.querySelector(".dc-fv-picked").textContent');
  h.check((await picked()) === '1 file picked', `${tag}: the first row on show is ticked (${await picked()})`);
  h.check(await p.guest(`${REACH} return reach(doc.querySelector(${JSON.stringify(target)}))`), `${tag}: its box is still in reach, not under the bar`);
  await press();
  await p.settle(400);
  h.check(!/^[2-9]|^\d\d/.test(await picked()), `${tag}: a second press at the same spot picks nothing more (${await picked()})`);
  await p.shot(tag);
  await p.close();
};

const refusedFlow = async (h) => {
  const tag = 'qa-p5fix-refused';
  const p = await h.openPage({ width: 768, height: 1024, device: TABLET, surface: 'page', theme: 'light', label: tag });
  console.log(tag);
  await openFiles(h, p);
  const target = '.dc-fv-row:nth-child(150) .dc-fv-check';
  await p.guest(`doc.querySelector(${JSON.stringify(target)}).scrollIntoView({ block: 'center' }); return true`);
  await p.settle(400);
  const box = await p.rect(target);
  await p.tap(box.x + box.w / 2, box.y + box.h / 2);
  await p.settle(300);
  await p.host(`${FAKE}.systemFiles.staleNext(); true`);
  const move = await p.rect('.dc-fv-bar .oc-sdk-btn', 0, 'Move 1 file');
  await p.tap(move.x + move.w / 2, move.y + move.h / 2);
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-fv-alert").hidden === false'), `${tag}: the move is refused`);
  await p.settle(500);
  const where = await p.guest('const r = doc.querySelector(".dc-fv-alert").getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom), win.innerHeight]');
  h.check(where[0] >= 0 && where[1] <= where[2], `${tag}: the reason is on screen (from ${where[0]} to ${where[1]} px of ${where[2]})`);
  await p.shot(tag);
  await p.close();
};

const sideFlow = async (h, width, height) => {
  const tag = `qa-p5fix-side-${width}x${height}`;
  const p = await h.openPage({ width, height, device: SIDE, surface: 'panel', theme: 'dark', label: tag });
  console.log(tag);
  await openSystem(h, p, 'panel', 'harbor');
  const out = await p.guest(`${REACH} return [...doc.querySelectorAll('.dc-syspg-review-actions button')].filter((b) => !reach(b)).map((b) => b.textContent.trim() + ' at ' + Math.round(b.getBoundingClientRect().top))`);
  h.check(out.length === 0, `${tag}: with open comments, Looks good and Needs work are on screen (out of reach: ${out.join(', ') || 'none'})`);
  await p.shot(tag);
  await p.close();
};

export const run = async (h) => {
  const only = process.env.DC_QA_ONLY ? new RegExp(process.env.DC_QA_ONLY) : null;
  const go = (tag, fn) => (only && !only.test(tag) ? Promise.resolve() : fn());
  await go('cover', () => coverFlow(h));
  await go('tick-page', () => tickFlow(h, 'page-1400', { width: 1400, height: 900 }));
  await go('tick-tablet', () => tickFlow(h, 'tablet-768', { width: 768, height: 1024, device: TABLET }));
  await go('refused', () => refusedFlow(h));
  await go('side', () => sideFlow(h, 844, 390));
  await go('side', () => sideFlow(h, 667, 375));
};
