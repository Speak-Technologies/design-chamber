// QA of the motion pass: a quick downward flick on a phone dialog's heading must not throw away the prompt being written.
export const run = async ({ PHONE, openPage, check, listReady, thumbsReady, wallReady, sleep }) => {
  const S = '.dc-sheet:not([data-dc-ghost])';
  const swipe = async (p, sel, dist, steps, gap) => {
    const r = await p.rect(sel);
    const x = r.x + r.w * 0.35, y = r.y + r.h / 2;
    const t = (type, yy) => p.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: yy, id: 0 }] });
    await t('touchStart', y);
    for (let i = 1; i <= steps; i += 1) { await t('touchMove', y + dist * i / steps); await sleep(gap); }
    await t('touchEnd');
    await sleep(400);
    await p.landed();
  };
  {
    const tag = 'phone-390-dark-handoff-swipe';
    const p = await openPage({ ...PHONE, surface: 'page', theme: 'dark', label: tag });
    await listReady(p); await thumbsReady(p);
    await p.click('.dc-row[data-slug="coffee-subscription"] .dc-row-main, .dc-card[data-slug="coffee-subscription"] .dc-card-main');
    await wallReady(p, 1); await p.settle(400);
    const open = async () => {
      if (await p.guest('return !!doc.querySelector(".dc-toolbar-compact .dc-iconbtn[aria-label=\\"More actions\\"]")')) {
        await p.click('.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]');
        await p.click('.dc-popup[role=menu] [role=menuitem]', { text: 'Hand off…' });
      } else await p.click('.dc-handoff-slot .oc-sdk-btn');
      await p.waitFor('return !!doc.querySelector(".dc-handoff-sheet .dc-handoff-prompt")', 'handoff');
      await sleep(400);
    };
    await open();
    await p.type('.dc-handoff-prompt', 'MY OWN LONG PROMPT that took five minutes to write');
    await p.shot(`${tag}-1`);
    console.log('  box', JSON.stringify([await p.rect(`${S} .dc-sheet-panel`), await p.rect(`${S} .dc-sheet-head`)]));
    await swipe(p, `${S} .dc-sheet-head`, 70, 3, 16);
    const open1 = await p.guest(`return !!doc.querySelector('${S}.dc-handoff-sheet')`);
    if (!open1) await open();
    const v = await p.guest('return doc.querySelector(".dc-handoff-prompt").value');
    console.log('  after 70px flick: open', open1, 'text', v.slice(0, 60));
    check(v.includes('MY OWN LONG PROMPT'), `${tag}: a 70 px flick on the heading does not lose the prompt being written`);
    await p.close();
  }
};
