// QA of the motion pass: a finger on the Tweaks sheet: sliders, body flicks, a cancelled two finger drag, and what a swipe keeps.
export const run = async ({ PHONE, openPage, check, listReady, thumbsReady, wallReady, sleep }) => {
  const tag = 'phone-390-touch'; const q = JSON.stringify;
  const p = await openPage({ ...PHONE, surface: 'panel', theme: 'dark', label: tag, query: '&ship=whiteboard' });
  const touch = (type, pts) => p.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  const S = '.dc-sheet[data-variant="bottom"]:not([data-dc-ghost])';
  await listReady(p); await thumbsReady(p);
  await p.click('.dc-row[data-slug="coffee-subscription"] .dc-row-main'); await wallReady(p, 2); await p.settle(500);
  const openT = async () => { await p.click('.dc-tweaks-btn'); await p.waitFor(`return !!doc.querySelector('${S} .dc-sheet-head')`, 'tweaks'); await sleep(500); };
  await openT();
  const open = () => p.guest(`return !!doc.querySelector('${S}')`);
  const vals = () => p.guest(`return [...doc.querySelectorAll('${S} input')].map(n=>n.type+':'+n.value)`);
  console.log('  ', q(await vals()));
  // slider dragged with a big downward wobble
  const r = await p.rect(`${S} input[type=range]`);
  if (r) { await touch('touchStart', [[r.x + r.w * 0.3, r.y + r.h / 2]]); for (let i = 1; i <= 8; i++) { await touch('touchMove', [[r.x + r.w * (0.3 + i * 0.05), r.y + r.h / 2 + i * 14]]); await sleep(16); } await touch('touchEnd', []); await sleep(300); check(await open(), `${tag}: dragging a slider and wandering down does not close the sheet`); console.log('  ', q(await vals())); }
  const saved = q(await vals());
  // body scroll down flick
  const b = await p.rect(`${S} .dc-sheet-body`);
  await touch('touchStart', [[b.x + 10, b.y + 30]]); for (let i = 1; i <= 6; i++) { await touch('touchMove', [[b.x + 10, b.y + 30 + i * 25]]); await sleep(16); } await touch('touchEnd', []); await sleep(300);
  check(await open(), `${tag}: a downward flick in the body does not close it`);
  // two fingers on the heading, second lifts first; then cancel
  const h = await p.rect(`${S} .dc-sheet-head`); const x = h.x + 60, y = h.y + 20;
  await touch('touchStart', [[x, y]]); await touch('touchMove', [[x, y + 40]]); await touch('touchStart', [[x, y + 40], [x + 90, y]]); await touch('touchMove', [[x, y + 50], [x + 90, y + 100]]); await sleep(50); await touch('touchCancel', []); await sleep(500);
  const st = await p.guest(`const n=doc.querySelector('${S} .dc-sheet-panel'); return n && { t: n.style.transform, d: n.hasAttribute('data-dc-dragging'), s: n.hasAttribute('data-dc-settling') }`);
  check(st && st.t === '' && !st.d && !st.s, `${tag}: a cancelled two finger drag springs back clean (${q(st)})`);
  // an upward drag, then a press on Close still works after a spring back
  await touch('touchStart', [[x, y]]); await touch('touchMove', [[x, y - 60]]); await touch('touchEnd', []); await sleep(200);
  check(await open(), `${tag}: an upward drag does nothing`);
  // let go, grab again while it springs back
  await touch('touchStart', [[x, y]]); for (let i = 1; i <= 5; i++) { await touch('touchMove', [[x, y + i * 12]]); await sleep(70); } await touch('touchEnd', []); await sleep(30);
  await touch('touchStart', [[x, y]]); await touch('touchMove', [[x, y + 50]]); await touch('touchMove', [[x, y + 60]]); await sleep(400);
  console.log('   regrab', q(await p.guest(`const n=doc.querySelector('${S} .dc-sheet-panel'); return n && [n.style.transform, getComputedStyle(n).transform]`)));
  await touch('touchCancel', []); await sleep(400);
  for (const how of ['close button', 'swipe']) {
    await p.guest(`const n=doc.querySelector('${S} input[type=range]'); n.value='200'; n.dispatchEvent(new win.Event('input',{bubbles:true})); n.dispatchEvent(new win.Event('change',{bubbles:true})); return true`); await sleep(500);
    const a = q(await vals());
    if (how === 'swipe') { await touch('touchStart', [[x, y]]); for (let i = 1; i <= 6; i++) { await touch('touchMove', [[x, y + i * 25]]); await sleep(16); } await touch('touchEnd', []); }
    else await p.guest(`doc.querySelector('${S} [aria-label^="Close"]').click(); return true`);
    await sleep(600); const o = await open(); await openT(); await sleep(500);
    check(!o && q(await vals()) === a, `${tag}: ${how}: the sheet closes and a tweak being tried out is still there (${a})`);
  }
  await p.close();

};
