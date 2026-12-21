// Visual scenario for layout guides (Phase 4 WP-C6 UI). On the coffee canvas: a board's ⋯ menu turns guides on in two steps (⋯, Show layout
// guides), the bands are drawn over that board only, Layout guides… opens a card with Columns, Gutter and Margin (steppers, a live
// preview, Reset, Cancel, Apply), hostile numbers are refused or clamped with a plain sentence, Apply is one `layout` edit with reason
// guides and one Undo, a refusal keeps what was typed, Hide takes them away. The rail and a phone show guides and change none. A tablet
// (touch) gets 44 px targets. DC_GUIDES_ONLY=<tag regex> limits the variants while iterating.

const VARIANTS = [
  ['page', 1400, 'dark'],
  ['page', 1400, 'light'],
  ['tablet', 1024, 'light'],
  ['rail', 480, 'dark'],
  ['phone', 390, 'dark'],
];

const SLUG = 'coffee-subscription';
const MENU = '.oc-sdk-popup';
const CARD = '.dc-guides-card';
const BOARD = '.dc-board[data-board="pricing@laptop"]';
const SAVED_LAYOUT = JSON.stringify({ schema: 'design-chamber/layout@1', guides: { 'pricing@laptop': { columns: 12, gutter: 24, margin: 32 } } });

export const run = async (helpers) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, straight } = helpers;
  const only = process.env.DC_GUIDES_ONLY ? new RegExp(process.env.DC_GUIDES_ONLY) : null;

  for (const [kind, width, theme] of VARIANTS) {
    const tag = `${kind}-${width}-${theme}-guides`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const rail = kind === 'rail';
    const phone = kind === 'phone';
    const tablet = kind === 'tablet';
    const p = phone
      ? await openPage({ ...PHONE, surface: 'page', theme, label: tag })
      : tablet
        ? await openPage({ width, height: 1000, surface: 'page', theme, label: tag, device: { formFactor: 'tablet', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 0, left: 0 }, keyboard: 0 } })
        : await openPage({ width, height: rail ? 780 : 900, surface: rail ? 'panel' : 'page', theme, label: tag });
    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p);
    await thumbsReady(p);
    if (phone || rail) await p.guest(`win.__dcFake.layout.set('${SLUG}', ${JSON.stringify(SAVED_LAYOUT)}); return true`);
    await p.click(rail || phone ? `.dc-row[data-slug="${SLUG}"] .dc-row-main` : `.dc-card[data-slug="${SLUG}"] .dc-card-main`);
    await wallReady(p, rail || phone ? 2 : 6);
    await p.settle(700);

    const text = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? null`);
    const count = (selector) => p.guest(`return doc.querySelectorAll(${JSON.stringify(selector)}).length`);
    const visible = (selector) => p.guest(`const n = doc.querySelector(${JSON.stringify(selector)}); return !!n && !n.hidden && !n.closest('[hidden]') && n.getClientRects().length > 0`);
    const noOverflow = () => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
    const menuItems = () => p.guest(`return [...doc.querySelectorAll('${MENU} [role=menuitem]')].map((n) => n.textContent.trim().replace(/\\s+/g, ' '))`);
    const screenMenu = (name) => `.dc-label-menu[aria-label^="Actions for screen ${name}"]`;
    const bands = (kindName) => count(`${BOARD} .dc-guide-${kindName}`);
    const value = (field) => p.guest(`return doc.querySelector('${CARD} [data-guide=${field}]')?.value ?? null`);
    const openScreenMenu = async (name) => {
      await p.click(screenMenu(name));
      await p.waitFor(`return !!doc.querySelector('${MENU} [role=menuitem]')`, 'the screen menu');
    };
    const putIn = async (field, typed) => {
      await p.guest(`const n = doc.querySelector('${CARD} [data-guide=${field}]'); n.focus(); n.value = ${JSON.stringify(typed)}; n.dispatchEvent(new Event('input', { bubbles: true })); return true`);
      await p.settle(150);
    };
    const say = async () => straight((await text('.dc-guides-say')) ?? '');
    const sent = () => p.guest('return win.__dcFake.layout.sent()');
    const last = () => p.guest('return win.__dcFake.layout.last()');
    const applyDisabled = () => p.guest(`return [...doc.querySelectorAll('${CARD} button')].find((b) => b.textContent.trim() === 'Apply')?.disabled === true`);

    if (phone || rail) {
      // The rail and a phone show guides and change none.
      await checkSoon(async () => (await count('.dc-guides')) > 0, `${tag}: saved guides are drawn (${await count('.dc-guides')})`);
      if (rail) {
        await openScreenMenu('Pricing');
        const items = await menuItems();
        check(items.some((label) => label.startsWith('Layout guides…')), `${tag}: the ⋯ menu has Layout guides… (${items.join(' | ')})`);
        const off = await p.guest(`const n = [...doc.querySelectorAll('${MENU} [role=menuitem]')].find((b) => b.textContent.includes('Layout guides…')); return n ? { disabled: n.disabled || n.getAttribute('aria-disabled') === 'true', text: n.textContent.trim() } : null`);
        check(off !== null && off.disabled && /full-screen page/.test(straight(off.text)), `${tag}: it is off on the rail and says why (${JSON.stringify(off)})`);
        await p.shot(`${tag}-1-menu-off`);
        await p.key('Escape', { focus: `${MENU} [role=menuitem]` });
      } else {
        check((await count('.dc-guides-card')) === 0, `${tag}: a phone has no card`);
      }
      check(await noOverflow(), `${tag}: no horizontal overflow`);
      await p.shot(`${tag}-2-shown`);
      await p.close();
      continue;
    }

    // ---------------------------------------------------------------- turn them on: two steps
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
    await p.settle(400);
    // Small boards hide their labels: zoom in until the screen's ⋯ is there to press (a tablet's wall starts smaller).
    for (let zoom = 0; zoom < 4 && !(await visible(screenMenu('Pricing'))); zoom += 1) {
      await p.click('.dc-toolbar [aria-label="Zoom in"]');
      await p.settle(300);
    }
    let steps = 0;
    steps += 1;
    await openScreenMenu('Pricing');
    const first = await menuItems();
    check(first.some((label) => label.startsWith('Show layout guides')), `${tag}: the ⋯ menu has Show layout guides (${first.join(' | ')})`);
    check(!first.some((label) => label.startsWith('Hide layout guides')), `${tag}: and no Hide yet`);
    steps += 1;
    await p.click(`${MENU} [role=menuitem]`, { text: 'Show layout guides' });
    await checkSoon(async () => (await bands('column')) === 12, `${tag}: twelve columns are drawn on the board (${await bands('column')})`);
    check(steps === 2, `${tag}: turning guides on is ${steps} steps (budget 2)`);
    check((await bands('margin')) === 2, `${tag}: and a margin at each side`);
    check((await count('.dc-guides')) === 1, `${tag}: only the board that asked has guides (${await count('.dc-guides')})`);
    check(await p.guest(`const n = doc.querySelector('${BOARD} .dc-guides'); return n.getAttribute('aria-hidden') === 'true' && getComputedStyle(n).pointerEvents === 'none'`), `${tag}: the bands are hidden from a screen reader and take no pointer events`);
    check(await p.guest(`const n = doc.querySelector('${BOARD} .dc-guide-column'); const c = getComputedStyle(n).backgroundColor; return c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent'`), `${tag}: the columns are tinted with the theme colour`);
    const body = await last();
    check(body && body.op === 'layout' && body.reason === 'guides' && JSON.stringify(body.patch) === JSON.stringify([{ set: ['guides', 'pricing@laptop'], value: { columns: 12, gutter: 24, margin: 32 } }]), `${tag}: one layout edit with reason guides (${JSON.stringify(body)?.slice(0, 200)})`);
    await checkSoon(async () => straight((await text('.dc-edit-notice')) ?? '').includes('Layout guides changed'), `${tag}: the notice says what happened (${await text('.dc-edit-notice')})`);
    await p.shot(`${tag}-1-on`);

    // ---------------------------------------------------------------- the card
    await openScreenMenu('Pricing');
    const second = await menuItems();
    check(second.some((label) => label.startsWith('Layout guides…')) && second.some((label) => label.startsWith('Hide layout guides')), `${tag}: the menu now has Layout guides… and Hide layout guides (${second.join(' | ')})`);
    await p.click(`${MENU} [role=menuitem]`, { text: 'Layout guides…' });
    await p.waitFor(`return !!doc.querySelector('${CARD}')`, 'the card');
    await p.settle(250);
    check((await value('columns')) === '12' && (await value('gutter')) === '24' && (await value('margin')) === '32', `${tag}: the card starts from the saved numbers`);
    check((await p.guest(`return doc.activeElement?.getAttribute('data-guide')`)) === 'columns', `${tag}: the keyboard is in Columns`);
    check(await p.guest(`const n = doc.querySelector('${CARD}'); return n.getAttribute('role') === 'group' && /Layout guides for Pricing/.test(n.getAttribute('aria-label') ?? '')`), `${tag}: the card is a named group`);
    check(await p.guest(`return [...doc.querySelectorAll('${CARD} input')].every((n) => !!doc.querySelector('label[for="' + n.id + '"]')) && [...doc.querySelectorAll('${CARD} button')].every((n) => !!(n.getAttribute('aria-label') || n.textContent.trim()))`), `${tag}: every field has a label and every button a name`);
    check(await applyDisabled(), `${tag}: Apply is off while nothing changed`);
    check(await p.guest(`const r = doc.querySelector('${CARD}').getBoundingClientRect(); const w = doc.querySelector('.dc-wall').getBoundingClientRect(); return r.left >= w.left - 1 && r.right <= w.right + 1 && r.top >= w.top - 1`), `${tag}: the card sits inside the wall`);
    if (tablet) {
      const small = await p.guest(`return [...doc.querySelectorAll('${CARD} button, ${CARD} input')].filter((n) => { const r = n.getBoundingClientRect(); return r.height < 43.5 || r.width < 43.5 }).map((n) => n.getAttribute('aria-label') || n.textContent.trim() || n.dataset.guide)`);
      check(small.length === 0, `${tag}: every control on a touch screen is at least 44 px (small: ${JSON.stringify(small)})`);
    }
    check(await noOverflow(), `${tag}: no horizontal overflow`);
    await p.shot(`${tag}-2-card`);

    // hostile numbers: nothing is saved from them, the bands keep the last good numbers, and the sentence says what to type
    const before = await sent();
    await putIn('columns', 'abc');
    check((await say()).startsWith('Columns go from 1 to 24. Type a number.'), `${tag}: letters are refused with what to type (${await say()})`);
    check((await p.guest(`return doc.querySelector('${CARD} [data-guide=columns]').getAttribute('aria-invalid')`)) === 'true', `${tag}: the field is marked invalid`);
    check(await applyDisabled(), `${tag}: Apply is off`);
    check((await bands('column')) === 12, `${tag}: the bands keep the last good numbers (${await bands('column')})`);
    await putIn('columns', 'NaN');
    check((await say()).includes('Type a number'), `${tag}: NaN is refused (${await say()})`);
    await putIn('columns', '1e999');
    check((await say()).includes('Type a number'), `${tag}: 1e999 is refused (${await say()})`);
    await putIn('columns', '-5');
    check((await say()).includes('Using 1.') && (await bands('column')) === 1, `${tag}: a negative number is clamped to 1 and the sentence says so (${await say()}; ${await bands('column')} column)`);
    await putIn('columns', '999999');
    check((await say()).includes('Using 24.') && (await bands('column')) === 24, `${tag}: a huge number is clamped to 24 (${await say()}; ${await bands('column')} columns)`);
    await putIn('columns', '12');
    await putIn('gutter', '500');
    check((await say()).includes("don't fit"), `${tag}: columns that can't fit the board are refused (${await say()})`);
    await putIn('gutter', '24');
    check((await sent()) === before, `${tag}: none of that sent an edit`);

    // steppers, Reset and the live preview
    await p.click(`${CARD} button[aria-label="More columns"]`);
    check((await value('columns')) === '13' && (await bands('column')) === 13, `${tag}: More columns is 13 and the preview follows (${await value('columns')}, ${await bands('column')} columns)`);
    await p.click(`${CARD} button[aria-label="Less margin"]`);
    check((await value('margin')) === '31', `${tag}: Less margin is 31 (${await value('margin')})`);
    await p.click(`${CARD} button`, { text: 'Reset' });
    check((await value('columns')) === '12' && (await value('gutter')) === '24' && (await value('margin')) === '32', `${tag}: Reset goes back to the starting numbers for this width`);
    await putIn('columns', '6');
    check((await bands('column')) === 6, `${tag}: typing 6 shows six columns before anything is saved (${await bands('column')})`);
    await p.shot(`${tag}-3-preview`);
    await p.click(`${CARD} button`, { text: 'Cancel' });
    await checkSoon(async () => !(await visible(CARD)) && (await bands('column')) === 12, `${tag}: Cancel closes the card and the board is back to 12 columns (${await bands('column')})`);
    check((await sent()) === before, `${tag}: Cancel sent nothing`);

    // Escape does the same; Apply saves once; Undo puts it back
    await openScreenMenu('Pricing');
    await p.click(`${MENU} [role=menuitem]`, { text: 'Layout guides…' });
    await p.waitFor(`return !!doc.querySelector('${CARD}')`, 'the card');
    await putIn('columns', '8');
    await p.key('Escape', { focus: `${CARD} [data-guide=columns]` });
    await checkSoon(async () => !(await visible(CARD)) && (await bands('column')) === 12, `${tag}: Escape cancels (${await bands('column')} columns)`);

    await openScreenMenu('Pricing');
    await p.click(`${MENU} [role=menuitem]`, { text: 'Layout guides…' });
    await p.waitFor(`return !!doc.querySelector('${CARD}')`, 'the card');
    await putIn('columns', '8');
    await putIn('gutter', '32');
    await p.click(`${CARD} button`, { text: 'Apply' });
    await checkSoon(async () => !(await visible(CARD)) && (await bands('column')) === 8, `${tag}: Apply saves and closes (${await bands('column')} columns)`);
    const applied = await last();
    check(applied && applied.reason === 'guides' && JSON.stringify(applied.patch) === JSON.stringify([{ set: ['guides', 'pricing@laptop'], value: { columns: 8, gutter: 32, margin: 32 } }]), `${tag}: the edit carries the new numbers (${JSON.stringify(applied?.patch)})`);
    check((await sent()) === before + 1, `${tag}: one edit for the Apply (${(await sent()) - before})`);
    await p.click('.dc-edit-notice button', { text: 'Undo' });
    await checkSoon(async () => (await bands('column')) === 12, `${tag}: Undo puts the twelve columns back (${await bands('column')})`);
    await p.shot(`${tag}-4-undone`);

    // a refusal keeps what was typed and says it
    await openScreenMenu('Pricing');
    await p.click(`${MENU} [role=menuitem]`, { text: 'Layout guides…' });
    await p.waitFor(`return !!doc.querySelector('${CARD}')`, 'the card');
    await putIn('columns', '5');
    await p.guest(`win.__dcFake.layout.failNext('stale', 'The layout changed while you were working. Nothing was saved. Try again.'); return true`);
    await p.click(`${CARD} button`, { text: 'Apply' });
    await checkSoon(async () => (await say()).startsWith('The layout changed while you were working'), `${tag}: the service’s sentence is shown as it is (${await say()})`);
    check((await value('columns')) === '5' && (await visible(CARD)), `${tag}: the card stays open and keeps the 5`);
    await p.shot(`${tag}-5-refused`);
    await p.click(`${CARD} button`, { text: 'Cancel' });
    await p.settle(300);

    // Hide
    await openScreenMenu('Pricing');
    await p.click(`${MENU} [role=menuitem]`, { text: 'Hide layout guides' });
    await checkSoon(async () => (await count('.dc-guides')) === 0, `${tag}: Hide layout guides clears the bands`);
    const hidden = await last();
    check(hidden && JSON.stringify(hidden.patch) === JSON.stringify([{ remove: ['guides', 'pricing@laptop'] }]) && hidden.reason === 'guides', `${tag}: Hide removes the key (${JSON.stringify(hidden?.patch)})`);
    await p.shot(`${tag}-6-hidden`);
    await p.close();
  }
};
