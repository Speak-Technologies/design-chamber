// QA regression scenario for the PR 5 browser-test fixes (design system page):
//   1. the one-line cover opens AND shuts from its own button, with nothing repainted in between (mouse and keyboard);
//   2. ticking the first row on show in a long Files list leaves that row in reach, and a second press unticks it;
//   3. a move that is refused (stale answer, service error) or needs a yes (a used file) deep in the list shows its message on screen, clear of the bar;
//   4. a phone on its side keeps Looks good and Needs work on screen with an open comment, and with a repo system's warnings.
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

const openFiles = async (h, p, files = Array.from({ length: 200 }, (_, i) => row(i))) => {
  await h.listReady(p);
  await p.host(`${FAKE}.systemFiles.seed('tidepool', ${JSON.stringify(files)}, {}); true`);
  await openSystem(h, p, 'page', 'tidepool');
  // A narrow page shows one part at a time, behind tabs.
  if (await p.guest('const t = doc.querySelector(".dc-syspg-mobile"); return !!t && t.getClientRects().length > 0')) await p.click('.dc-syspg-mobile button', { text: 'Sections' });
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
  h.check((await picked()) === 'Pick files to move them to the trash.', `${tag}: a second press at the same spot unticks it and picks nothing more (${await picked()})`);
  await p.shot(tag);
  await p.close();
};

/** A move the service refuses, deep in a long list: a stale answer, a 500, or a used file that asks first. */
const refusedFlow = async (h, kind) => {
  const tag = `qa-p5fix-refused-${kind}`;
  const p = await h.openPage({ width: 768, height: 1024, device: TABLET, surface: 'page', theme: 'light', label: tag });
  console.log(tag);
  const files = Array.from({ length: 200 }, (_, i) => (kind === 'used' && i === 149 ? { ...row(i), uses: [{ kind: 'token', name: '--hero' }], usedBy: [{ slug: 'checkout', title: 'Checkout' }], usedByCount: 1 } : row(i)));
  await openFiles(h, p, files);
  if (kind === 'server') await p.route('POST /systems/:id/edits', { status: 500, body: { error: 'internal', message: 'Something went wrong on our side.' } });
  const target = '.dc-fv-row:nth-child(150) .dc-fv-check';
  // Scrolls the list only: scrollIntoView would push the whole page up with it and the pictures would show a cut header.
  await p.guest(`const list = doc.querySelector('.dc-syspg-scroll'); const at = doc.querySelector(${JSON.stringify(target)}).getBoundingClientRect(); const view = list.getBoundingClientRect(); list.scrollTop += at.top - view.top - view.height / 2; return true`);
  await p.settle(400);
  const box = await p.rect(target);
  await p.tap(box.x + box.w / 2, box.y + box.h / 2);
  await p.settle(300);
  if (kind === 'stale') await p.host(`${FAKE}.systemFiles.staleNext(); true`);
  const move = await p.rect('.dc-fv-bar .oc-sdk-btn', 0, 'Move 1 file');
  await p.tap(move.x + move.w / 2, move.y + move.h / 2);
  const message = kind === 'used' ? '.dc-fv-ask' : '.dc-fv-alert';
  await h.checkSoon(() => p.guest(`return doc.querySelector('${message}').hidden === false`), `${tag}: the move is held back`);
  await p.settle(600);
  const where = await p.guest(`const r = doc.querySelector('${message}').getBoundingClientRect(); const bar = doc.querySelector('.dc-fv-bar').getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), bar: Math.round(bar.bottom), height: win.innerHeight, text: doc.querySelector('${message}').textContent.trim().slice(0, 80) }`);
  h.check(where.top >= where.bar - 1 && where.bottom <= where.height, `${tag}: the message is on screen under the bar (${where.top} to ${where.bottom}, bar ends ${where.bar}, screen ${where.height}: ${where.text})`);
  h.check((await p.guest(`${REACH} return reach(doc.querySelector('${message} button'))`)), `${tag}: its button can be pressed`);
  h.check((await p.guest('return doc.querySelector(".dc-fv-picked").textContent')) === '1 file picked', `${tag}: the pick is kept`);
  await p.shot(tag);
  await p.close();
};

const BANNERS = "{ snapshot: { at: new Date(Date.now() - 86400000).toISOString(), by: 'agent', tampered: true, treeHash: 'tree-1' }, buildProblem: 'The agent stopped before it finished.', landed: { proposal: 'p_1', matches: false, differ: ['--brand'], unclaimed: [], sentence: 'The commit also changed --accent.' }, changesToReview: true }";

const sideFlow = async (h, width, height, id = 'harbor', repo = false) => {
  const tag = `qa-p5fix-side-${id}${repo ? '-repo' : ''}-${width}x${height}`;
  const p = await h.openPage({ width, height, device: SIDE, surface: 'panel', theme: 'dark', label: tag });
  console.log(tag);
  if (repo) await p.host(`${FAKE}.systems.setRepoHome('${id}', 'fresh'); ${FAKE}.systems.patchDetail('${id}', ${BANNERS}); true`);
  await openSystem(h, p, 'panel', id);
  if (repo) h.check(await p.guest('return doc.querySelectorAll(".dc-notices > .dc-banner").length >= 2'), `${tag}: the warnings are up`);
  const out = await p.guest(`${REACH} return [...doc.querySelectorAll('.dc-syspg-review-actions button')].filter((b) => !reach(b)).map((b) => b.textContent.trim() + ' at ' + Math.round(b.getBoundingClientRect().top))`);
  h.check(out.length === 0, `${tag}: Looks good and Needs work are on screen (out of reach: ${out.join(', ') || 'none'})`);
  h.check(await p.guest('return doc.querySelector(".dc-syspg-body").getBoundingClientRect().bottom <= win.innerHeight + 0.5'), `${tag}: nothing hangs below the screen`);
  h.check(await p.guest('return doc.querySelector(".dc-syspg-scroll").getBoundingClientRect().height >= 60'), `${tag}: the sections list keeps some room`);
  await p.shot(tag);
  await p.close();
};

export const run = async (h) => {
  const only = process.env.DC_QA_ONLY ? new RegExp(process.env.DC_QA_ONLY) : null;
  const go = (tag, fn) => (only && !only.test(tag) ? Promise.resolve() : fn());
  await go('cover', () => coverFlow(h));
  await go('tick-page', () => tickFlow(h, 'page-1400', { width: 1400, height: 900 }));
  await go('tick-tablet', () => tickFlow(h, 'tablet-768', { width: 768, height: 1024, device: TABLET }));
  await go('tick-narrow', () => tickFlow(h, 'page-480', { width: 480, height: 800 }));
  for (const kind of ['stale', 'server', 'used']) await go('refused', () => refusedFlow(h, kind));
  await go('side', () => sideFlow(h, 844, 390));
  await go('side', () => sideFlow(h, 667, 375));
  await go('side', () => sideFlow(h, 667, 375, 'tidepool'));
  await go('side', () => sideFlow(h, 844, 390, 'tidepool'));
  await go('side', () => sideFlow(h, 667, 375, 'tidepool', true));
};
