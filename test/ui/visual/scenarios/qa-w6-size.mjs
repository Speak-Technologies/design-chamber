// QA: the size list in the design canvas's Present, at several window sizes, by press and by Enter on the button. Red until the size list fix (the bar's transform moves the list off screen).
export const run = async ({ openPage, check, sleep }) => {
  for (const [width, height] of [[1400, 900], [1920, 1080], [1100, 700]]) for (const how of ['press', 'key']) {
    const p = await openPage({ width, height, surface: 'page', theme: 'dark', label: `size-${width}-${how}` }); await sleep(1200);
    await p.click('.dc-card[data-slug="coffee-subscription"] .dc-card-main');
    await p.waitFor('return doc.querySelectorAll(\'.dc-board[data-state="ready"]\').length >= 1', 'the wall', 20000);
    await p.click('.dc-present-entry .oc-sdk-btn', { text: 'Present' });
    await p.waitFor('return !!doc.querySelector(".dc-present .dc-board[data-present=current][data-state=ready]")', 'the stage', 20000); await sleep(800);
    if (how === 'press') await p.click('.dc-present-size .oc-sdk-trigger');
    else {
      // A real Enter carries its character; without it Chrome presses no button (`p.key` sends none for named keys).
      await p.guest('doc.querySelector(".dc-present-size .oc-sdk-trigger").focus(); return true');
      const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
      await p.send('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', ...enter });
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', ...enter });
    }
    await sleep(300);
    const s = await p.guest('const a = doc.querySelector(".dc-app"); return JSON.stringify({ list: !!doc.querySelector(".dc-present-size [role=listbox]"), top: a.scrollTop, left: a.scrollLeft, focus: doc.activeElement.className || doc.activeElement.tagName })');
    check(JSON.parse(s).list, `${width}x${height} ${how}: the size list stays open (${s})`);
    await p.close();
  }
};
