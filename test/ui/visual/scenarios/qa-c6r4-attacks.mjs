// QA round 4 of WP-C6 UI: the landscape sheet and the strip, attacked. The ask box's draft through Find and a rotation, the on-screen keyboard (about 200 px
// left), long names, no matches, Escape and Tab order; presses at one point with another notice on show; what the strip covers and how long it stays.
const BAR = '.dc-find';
const STRIP = '.dc-find-toast';
const EDITS = 'POST /designs/:slug/edits';

export const run = async (helpers) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, straight } = helpers;
  const openDesign = async (p, phoneOrRail) => {
    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p);
    await thumbsReady(p);
    await p.click(phoneOrRail ? '.dc-row[data-slug="coffee-subscription"] .dc-row-main' : '.dc-card[data-slug="coffee-subscription"] .dc-card-main');
    await wallReady(p, 2);
    await p.settle(700);
  };
  const live = async (p) => straight((await p.guest(`return doc.querySelector('.dc-find-live')?.textContent ?? ''`)) ?? '');
  const boxOf = (p, sel) => p.guest(`const n = doc.querySelector(${JSON.stringify(sel)}); if (!n || !n.getClientRects().length) return null; const r = n.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), r: Math.round(r.right), b: Math.round(r.bottom) }`);

  // ---------------------------------------------------------------- A. the phone
  for (const theme of ['dark', 'light']) {
    const tag = `r4-phone-${theme}`;
    const device = { ...PHONE.device, keyboard: 0 };
    const p = await openPage({ ...PHONE, width: 390, height: 844, surface: 'page', theme, label: tag });
    const size = async (width, height) => {
      await p.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await p.settle(700);
    };
    const keyboard = async (px) => {
      await p.host(`window.__host.setDevice(${JSON.stringify({ ...device, keyboard: px })})`);
      await p.settle(400);
    };
    const inside = async (what, w, h, sels) => {
      for (const sel of sels) {
        const b = await boxOf(p, sel);
        check(b !== null && b.x >= -1 && b.y >= -1 && b.r <= w + 1 && b.b <= h + 1, `${tag}: ${what}: ${sel} is inside ${w}x${h} (${JSON.stringify(b)})`);
      }
    };
    await openDesign(p, true);
    await p.openAsk();
    await p.type('.dc-ask-input', 'Half a message');
    await p.click('.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]');
    await p.click('.oc-sdk-popup [role=menuitem]', { text: 'Find and replace' });
    await p.type('.dc-find-input[data-find=find]', 'bag');
    await checkSoon(async () => (await live(p)).startsWith('6 places'), `${tag}: six places`);
    await p.shot(`${tag}-0-portrait`);
    await size(844, 390);
    await p.shot(`${tag}-1-turned`);
    await inside('turned on its side with Find open', 844, 390, [BAR, '.dc-find-close', '.dc-find-input[data-find=find]', '.dc-find-list']);
    check((await boxOf(p, '.dc-ask')) === null, `${tag}: the message box gives way`);
    check((await p.guest(`return doc.querySelector('.dc-find-input[data-find=find]').value`)) === 'bag', `${tag}: the word is kept`);
    // About 200 px left over the on-screen keyboard.
    await keyboard(190);
    await p.guest(`doc.querySelector('.dc-find-input[data-find=find]').focus(); return true`);
    await p.shot(`${tag}-2-keyboard`);
    await inside('with 200 px over the keyboard', 844, 200, [BAR, '.dc-find-close', '.dc-find-input[data-find=find]', '.dc-find-list']);
    const row = await p.guest(`const n = doc.querySelector('.dc-find-item'); const r = n.getBoundingClientRect(); return doc.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.dc-find-item') === n && r.bottom <= 201`);
    check(row, `${tag}: with the keyboard up a result is whole and can be tapped`);
    const field = await p.guest(`const n = doc.querySelector('.dc-find-input[data-find=replace]'); n.focus(); n.scrollIntoView({ block: 'nearest' }); const r = n.getBoundingClientRect(); return doc.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === n`);
    check(field, `${tag}: with the keyboard up the Replace field is not under the pinned Find field`);
    await p.shot(`${tag}-3-keyboard-replace`);
    await keyboard(0);
    // Tab order: Close, Find, steps, Replace, options, results. Never a trip to the results and back.
    const order = await p.guest(`const all = [...doc.querySelectorAll('${BAR} :is(button, input, select, [tabindex="0"])')].filter((n) => !n.disabled && n.getClientRects().length); return all.map((n) => n.getAttribute('aria-label') || n.textContent.trim())`);
    console.log(`  tab order: ${order.join(' > ')}`);
    check(/Close/.test(order[0]) && /^Matches/.test(order.at(-1)), `${tag}: the controls come before the results`);
    // No match at 667 x 375.
    await size(667, 375);
    await p.type('.dc-find-input[data-find=find]', 'zzzz a very long phrase that nobody ever wrote on any of these screens at all');
    await p.settle(1000);
    await p.shot(`${tag}-4-none`);
    await inside('no matches', 667, 375, [BAR, '.dc-find-empty']);
    check(await p.guest(`const n = doc.querySelector('.dc-find-found'); return n.scrollWidth <= n.clientWidth + 1`), `${tag}: the sentence for no matches wraps`);
    // And back to portrait, then Escape.
    await size(390, 844);
    await inside('back in portrait', 390, 844, [BAR, '.dc-find-close', '.dc-find-input[data-find=find]']);
    await p.shot(`${tag}-5-portrait-again`);
    await size(844, 390);
    await p.key('Escape', { focus: '.dc-find-list, .dc-find-input[data-find=find]' }).catch(() => undefined);
    await checkSoon(async () => (await boxOf(p, BAR)) === null, `${tag}: Escape shuts the sheet`);
    check((await p.guest(`return doc.querySelector('.dc-ask-input').value`)) === 'Half a message', `${tag}: the half-typed message is still there after Find and three rotations`);
    check((await boxOf(p, '.dc-ask')) !== null, `${tag}: and the message box is back`);
    await p.shot(`${tag}-6-draft-kept`);
    await p.close();
  }

  // ---------------------------------------------------------------- B. long names on a 667 x 375 phone
  {
    const tag = 'r4-long-names';
    const p = await openPage({ ...PHONE, width: 667, height: 375, surface: 'page', theme: 'light', label: tag });
    await openDesign(p, true);
    await p.click('.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]');
    await p.click('.oc-sdk-popup [role=menuitem]', { text: 'Find and replace' });
    await p.type('.dc-find-input[data-find=find]', 'bag');
    await checkSoon(async () => (await live(p)).startsWith('6 places'), `${tag}: six places`);
    await p.guest(`for (const n of doc.querySelectorAll('.dc-find-group-name')) n.textContent = 'Checkout_step_three_with_gift_wrapping_and_a_name_nobody_would_shorten.html '.repeat(3); return true`);
    const wide = await p.guest(`const c = doc.querySelector('${BAR}').getBoundingClientRect(); return [...doc.querySelectorAll('.dc-find-group, .dc-find-group-count')].every((n) => n.getBoundingClientRect().right <= c.right + 1)`);
    check(wide, `${tag}: a long screen name is cut, the count stays inside the card`);
    await p.shot(tag);
    await p.close();
  }

  // ---------------------------------------------------------------- C. the strip: cover, time, focus, and presses with another notice on show
  for (const [rail, width, height] of [[false, 1400, 900], [true, 320, 780], [true, 480, 780]]) {
    const tag = `r4-strip-${rail ? 'rail' : 'page'}-${width}x${height}`;
    const p = await openPage({ width, height, surface: rail ? 'panel' : 'page', theme: 'dark', label: tag });
    await openDesign(p, rail);
    // Another notice of the wall's own, already on show.
    await p.guest(`const n = doc.querySelector('.dc-notices:not(.dc-find-toast)'); const b = doc.createElement('div'); b.className = 'dc-banner'; b.dataset.qa = '1'; b.textContent = 'Exported coffee-subscription.zip'; n.append(b); return true`);
    await p.click('.dc-find-button');
    await p.type('.dc-find-input[data-find=find]', 'bag');
    await checkSoon(async () => (await live(p)).startsWith('6 places'), `${tag}: six places`);
    await p.type('.dc-find-input[data-find=replace]', 'bags');
    await p.click('.dc-find-step[aria-label="Next match"]');
    await p.waitFor(`return !doc.querySelector('.dc-find-one').disabled`, 'Replace');
    await p.settle(300);
    const at = await boxOf(p, '.dc-find-one');
    const [x, y] = [(at.x + at.r) / 2, (at.y + at.b) / 2];
    const n0 = await p.routeHits(EDITS);
    for (let press = 1; press <= 3; press += 1) {
      await p.waitFor(`return !doc.querySelector('.dc-find-one').disabled`, 'Replace again');
      const top = await p.guest(`return doc.elementFromPoint(${x}, ${y})?.closest('button, .dc-find-toast')?.className ?? null`);
      await p.clickAt(x, y);
      await checkSoon(async () => (await p.routeHits(EDITS)) === n0 + press, `${tag}: press ${press} at one point, with another notice on show, is an edit (on top: ${top})`, 4000);
      await p.settle(400);
    }
    const covers = await p.guest(`const t = doc.querySelector('${STRIP}').getBoundingClientRect(); const hit = (n) => { const r = n.getBoundingClientRect(); return r.width > 0 && r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top; }; return { strip: [t.x, t.y, t.right, t.bottom].map(Math.round), over: [...doc.querySelectorAll('.dc-minimap, .dc-zoom, .dc-zoom-label, .dc-ask, .dc-find, .dc-find-list, .dc-find-refusal-row, .dc-find-one, .dc-find-all, .dc-find-close, .dc-board, .dc-pin, .dc-arrange-hint, .dc-notices:not(.dc-find-toast) .dc-banner')].filter(hit).map((n) => n.className.toString().slice(0, 40)), top: (() => { const u = doc.querySelector('${STRIP} button'); const r = u.getBoundingClientRect(); return doc.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button') === u; })() }`);
    console.log(`  ${tag} covers: ${JSON.stringify(covers)}`);
    check(covers.top, `${tag}: the strip's Undo is on top`);
    await p.shot(`${tag}-covers`);
    // Focus: Undo from the keyboard, focus ends on the wall.
    await p.guest(`doc.querySelector('${STRIP} button').focus(); return true`);
    // With the carriage return: Chrome turns Enter into a press of the button only with it.
    await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await checkSoon(async () => /Undone/.test(await p.guest(`return doc.querySelector('${STRIP}').textContent`)), `${tag}: Enter on Undo undoes`);
    check(/dc-wall/.test(await p.guest('return doc.activeElement?.className ?? ""')), `${tag}: focus is on the wall afterwards`);
    await checkSoon(async () => (await boxOf(p, STRIP)) === null, `${tag}: "Undone" goes by itself`, 9000);
    await p.close();
  }

  // ---------------------------------------------------------------- D. how long the strip stays
  {
    const tag = 'r4-strip-time';
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'light', label: tag });
    await openDesign(p, false);
    await p.click('.dc-find-button');
    await p.type('.dc-find-input[data-find=find]', 'bag');
    await checkSoon(async () => (await live(p)).startsWith('6 places'), `${tag}: six places`);
    await p.type('.dc-find-input[data-find=replace]', 'bags');
    await p.click('.dc-find-step[aria-label="Next match"]');
    await p.click('.dc-find-one');
    await p.waitFor(`return !!doc.querySelector('${STRIP} button')`, 'the strip');
    const start = Date.now();
    await p.move(20, 300);
    const gone = await p.waitFor(`return !doc.querySelector('${STRIP} button')`, 'the strip to go', 45000).then(() => true, () => false);
    console.log(`  the strip stayed ${Math.round((Date.now() - start) / 1000)} s`);
    check(gone, `${tag}: the strip goes by itself`);
    await p.close();
  }
};
