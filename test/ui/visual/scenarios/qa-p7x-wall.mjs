// QA of the tap that closes a menu: a swipe from beside it still scrolls the rail's list; on the canvas that drag only closes the menu, and the next pan and pinch work.
const MENU = '.dc-popup:not([data-dc-ghost])';
export const run = async ({ PHONE, openPage, check, listReady, thumbsReady, wallReady, sleep }) => {
  const T = (p) => (type, pts) => p.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((t, i) => ({ x: t.x, y: t.y, id: i + 1 })) });
  const swipe = async (p, a, dx, dy) => { const t = T(p); await t('touchStart', [a]); for (let i = 1; i <= 10; i++) { await t('touchMove', [{ x: a.x + dx * i / 10, y: a.y + dy * i / 10 }]); await sleep(16); } await t('touchEnd', []); await sleep(500); };
  for (const w of [320, 480]) { const tag = `rail-scroll-${w}`; const p = await openPage({ ...PHONE, width: w, height: w === 320 ? 560 : 420, surface: 'panel', theme: 'dark', label: tag }); await listReady(p); await thumbsReady(p);
    const top = () => p.guest('return Math.max(0, ...[...doc.querySelectorAll("*")].map((n) => n.scrollTop))'); const zero = () => p.guest('for (const n of doc.querySelectorAll("*")) if (n.scrollTop) n.scrollTop = 0; return true');
    const a = w === 320 ? { x: 60, y: 470 } : { x: 60, y: 330 }; await swipe(p, a, 0, -120); const base = await top(); await zero(); await sleep(200);
    await p.click('.dc-rail-head .oc-sdk-btn', { text: 'New' }); await sleep(300); const under = await p.guest(`return !doc.elementFromPoint(${a.x}, ${a.y}).closest('.dc-popup')`); await swipe(p, a, 0, -120);
    check(!(await p.guest(`return !!doc.querySelector('${MENU}')`)), `${tag}: swipe outside closes (outside ${under})`); const s1 = await top(); check(base > 20 && s1 > 20, `${tag}: and scrolls the list as without a menu (${base} vs ${s1})`); await p.close(); }
  for (const [tag, size] of [['wall-tablet', { width: 1180, height: 820, device: { formFactor: 'tablet', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 0, left: 0 }, keyboard: 0 } }], ['wall-phone', PHONE]]) {
    const p = await openPage({ ...size, surface: 'page', theme: 'dark', label: tag }); await listReady(p); await thumbsReady(p);
    await p.click('[data-slug="coffee-subscription"] .dc-row-main, [data-slug="coffee-subscription"] .dc-card-main'); await wallReady(p, 1); await p.settle(600);
    const cam = () => p.guest('const f = doc.querySelector(".dc-wall iframe, .dc-wall .dc-board").getBoundingClientRect(); return [f.left, f.top, f.width].map(Math.round)');
    const menu = async () => { const compact = await p.guest('return !!doc.querySelector(".dc-toolbar-compact .dc-iconbtn[aria-label=\\"More actions\\"]")?.getClientRects().length'); if (compact) await p.click('.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]'); else await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Export' }); await sleep(300); check(await p.guest(`return !!doc.querySelector('${MENU}')`), `${tag}: menu open`); };
    const a = await p.guest('const r = doc.querySelector(".dc-wall").getBoundingClientRect(); return { x: r.left + 60, y: r.top + r.height * 0.8 }');
    const c0 = await cam(); await swipe(p, a, 60, -40); const c1 = await cam(); await menu(); await swipe(p, a, 60, -40); const c2 = await cam(); await swipe(p, a, 60, -40); const c3 = await cam();
    console.log('  pan plain', c0, c1, '| from outside a menu', c2, '| next', c3); check(!(await p.guest(`return !!doc.querySelector('${MENU}')`)), `${tag}: the drag closed the menu`); check(c3[0] !== c2[0] || c3[1] !== c2[1], `${tag}: the next drag pans`);
    await menu(); const t = T(p), b = { x: a.x + 80, y: a.y - 60 }; await t('touchStart', [a]); await t('touchStart', [a, b]); for (let i = 1; i <= 8; i++) { await t('touchMove', [{ x: a.x - i * 3, y: a.y + i * 3 }, { x: b.x + i * 8, y: b.y - i * 8 }]); await sleep(16); } await t('touchEnd', []); await sleep(500); const c4 = await cam();
    await t('touchStart', [a]); await t('touchStart', [a, b]); for (let i = 1; i <= 8; i++) { await t('touchMove', [{ x: a.x - i * 3, y: a.y + i * 3 }, { x: b.x + i * 8, y: b.y - i * 8 }]); await sleep(16); } await t('touchEnd', []); await sleep(500); const c5 = await cam();
    console.log('  pinch from outside a menu', c4, '| next pinch', c5); check(c5[2] !== c4[2], `${tag}: the next pinch zooms`); check(await p.guest('return !doc.querySelector(".dc-wall [data-panning], .dc-wall[data-panning]")'), `${tag}: the wall is not stuck panning`);
    await p.close(); }
};
