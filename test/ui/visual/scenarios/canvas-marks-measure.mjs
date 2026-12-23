// Check markers, Alt gaps and the Ask button together on one canvas: a part picked from a marker can be measured from, the
// check card and markers step back while Alt is held, and no marker sits under the bottom row.
const EXTRA = [{ code: 'ref-missing', file: 'screens/home.html', screen: 'home', viewport: null, detail: 'assets/steam.png', selector: 'h1' }];

export const run = async ({ openPage, check, checkSoon, listReady, wallReady, thumbsReady }) => {
  for (const [surface, width, theme, drawer] of [['page', 1400, 'dark'], ['page', 1400, 'light'], ['panel', 480, 'light'], ['panel', 480, 'light', 'layers']].filter((one) => !process.env.DC_MARKS_ONLY || new RegExp(process.env.DC_MARKS_ONLY).test(one.join('-')))) {
    const rail = surface === 'panel';
    const tag = `marks-measure-${surface}-${width}-${theme}${drawer ? `-${drawer}` : ''}`;
    const p = await openPage({ width, height: rail ? 780 : 900, surface, theme, label: tag });
    console.log(tag);
    await listReady(p);
    await thumbsReady(p);
    await p.click(rail ? '.dc-row[data-slug="coffee-subscription"] .dc-row-main' : '.dc-card[data-slug="coffee-subscription"] .dc-card-main');
    await wallReady(p, 2);
    await p.settle(500);
    await p.host(`window.frames[0].__dcFake.checks.setExtra('coffee-subscription', ${JSON.stringify(EXTRA)})`);
    await p.waitFor(`return !!doc.querySelector('.dc-checkmark')`, 'markers');
    await p.settle(800);
    // In the rail the same things work with a drawer docked under the wall.
    if (drawer) {
      await p.click('.dc-layers-button');
      await p.settle(900);
      check(await p.guest(`return doc.querySelector('.dc-design-main').dataset.drawer === 'part'`), `${tag}: the Layers drawer opens under the wall`);
    }
    /** Markers that show over the drawer: none, they belong to the wall above it. */
    const overDrawer = () =>
      p.guest(`const dock = doc.querySelector('.dc-design-main > .dc-dock'); if (!dock) return 0; const d = dock.getBoundingClientRect();
        return [...doc.querySelectorAll('.dc-checkmark')].filter((el) => { const r = el.getBoundingClientRect(); if (!r.width || r.bottom <= d.top + 1) return false; const hit = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!hit && el.contains(hit); }).length;`);
    const overlaps = () =>
      p.guest(`const a = doc.querySelector('.dc-tool-row .dc-wb-toolbar')?.getBoundingClientRect(); if (!a) return 'no row';
        return [...doc.querySelectorAll('.dc-checkmark')].filter((el) => { const r = el.getBoundingClientRect(); return r.width && r.left < a.right && a.left < r.right && r.top < a.bottom && a.top < r.bottom; }).length;`);
    check((await overlaps()) === 0, `${tag}: no marker under the bottom row at Fit (${await overlaps()})`);
    await p.shot(`${tag}-1-fit`);
    for (let step = 0; step < 8; step += 1) {
      const at = await p.guest(`const r = doc.querySelector('.dc-board iframe').getBoundingClientRect(); return { x: r.x + r.width * 0.3, y: r.y + r.height * 0.4 };`);
      if (step >= 3 && (await p.guest(`return [...doc.querySelectorAll('.dc-checkmark')].some((el) => el.dataset.edge !== 'true' && el.getAttribute('aria-label').includes('links to a file'))`))) break;
      await p.wheel(at.x, at.y, 0, -100, { ctrl: true });
      await p.settle(300);
    }
    await p.shot(`${tag}-1b-in`);
    check((await overlaps()) === 0, `${tag}: no marker under the bottom row zoomed in (${await overlaps()})`);
    if (drawer) check((await overDrawer()) === 0, `${tag}: no marker shows over the drawer (${await overDrawer()})`);
    await p.click(`.dc-checkmark[aria-label*="links to a file"]`);
    await p.waitFor(`return !!doc.querySelector('.dc-checkcard')`, 'the card');
    await p.settle(1500);
    const ringed = await p.guest(`return [...doc.querySelectorAll('.dc-board .dc-selected')].some((el) => el.getClientRects().length > 0 && el.getBoundingClientRect().width > 0)`);
    check(ringed, `${tag}: the marker rings its element`);
    const to = await p.guest(`const r = doc.querySelector('.dc-board iframe').getBoundingClientRect(); const w = doc.querySelector('.dc-wall').getBoundingClientRect(); const c = doc.querySelector('.dc-checkcard').getBoundingClientRect(); const x = Math.min(r.x + r.width * 0.3, w.right - 20); const y = Math.min(r.y + r.height * 0.8, w.bottom - 20); return { x, y, card: { x: c.x, y: c.y, w: c.width, h: c.height } };`);
    await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Alt', code: 'AltLeft', windowsVirtualKeyCode: 18, modifiers: 1 });
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: to.x, y: to.y, modifiers: 1 });
    await p.settle(200);
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: to.x + 2, y: to.y, modifiers: 1 });
    await p.settle(600);
    await checkSoon(() => p.guest(`return !!doc.querySelector('.dc-measure:not([hidden]) .dc-measure-value')`), `${tag}: Alt measures from the part a marker picked`);
    const faded = await p.guest(`return ['.dc-checkcard', '.dc-checkmarks'].map((s) => getComputedStyle(doc.querySelector(s)).opacity)`);
    check(faded.every((value) => Number(value) < 0.5), `${tag}: the check card and markers step back (${faded})`);
    await p.shot(`${tag}-2-alt`);
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Alt', code: 'AltLeft', windowsVirtualKeyCode: 18, modifiers: 0 });
    await p.settle(300);
    check(await p.guest(`return getComputedStyle(doc.querySelector('.dc-checkcard')).opacity === '1'`), `${tag}: they come back`);
    await p.click('.dc-checkcard [aria-label="Close"]');
    await p.click('.dc-wb-ask');
    await p.settle(600);
    check((await overlaps()) === 0, `${tag}: no marker under the bottom row with the box open`);
    await p.shot(`${tag}-3-ask-open`);

    // A comment box with words in it has Alt to itself (AltGr, word jumps): nothing is measured and the box stays solid.
    await p.click('.dc-wb-ask');
    await p.click('.dc-group .oc-sdk-btn, .dc-toolbar-compact .oc-sdk-btn', { text: 'Fit' });
    await p.settle(600);
    // The rail leaves the first screen unloaded at Fit.
    const screen = rail ? 'pricing' : 'home';
    const spot = (fx, fy) => p.guest(`const r = doc.querySelector('.dc-board[data-board="${screen}@laptop"] iframe').getBoundingClientRect(); return { x: r.x + r.width * ${fx}, y: r.y + r.height * ${fy} };`);
    const picked = await spot(rail ? 0.08 : 0.2, rail ? 0.3 : 0.2);
    await p.clickAt(picked.x, picked.y);
    await p.waitFor(`return !!doc.querySelector('.dc-composer textarea')`, 'the comment box').catch(async (error) => {
      await p.shot(`${tag}-failed-pick`);
      throw error;
    });
    await p.settle(500);
    await p.guest(`doc.querySelector('.dc-composer textarea').focus(); return true`);
    // A block inside the picked section.
    const elsewhere = await spot(rail ? 0.5 : 0.75, rail ? 0.65 : 0.5);
    const holdAlt = async () => {
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: elsewhere.x, y: elsewhere.y });
      await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Alt', code: 'AltLeft', windowsVirtualKeyCode: 18, modifiers: 1 });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: elsewhere.x + 2, y: elsewhere.y, modifiers: 1 });
      await p.settle(500);
    };
    const letGo = async () => {
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Alt', code: 'AltLeft', windowsVirtualKeyCode: 18, modifiers: 0 });
      await p.settle(300);
    };
    const lines = () => p.guest(`return !!doc.querySelector('.dc-measure:not([hidden]) .dc-measure-value')`);
    await holdAlt();
    check(await lines(), `${tag}: an empty comment box still lets Alt measure`);
    await letGo();
    await p.send('Input.insertText', { text: 'Make this bigger' });
    await p.settle(200);
    await holdAlt();
    check(!(await lines()), `${tag}: with words in the comment box Alt draws no lines`);
    check(await p.guest(`return getComputedStyle(doc.querySelector('.dc-pop')).opacity === '1'`), `${tag}: and the box stays solid`);
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: elsewhere.x, y: elsewhere.y, modifiers: 1 });
    await p.settle(400);
    check(!(await lines()), `${tag}: nor does moving the pointer with Alt held`);
    await letGo();
  }
};
