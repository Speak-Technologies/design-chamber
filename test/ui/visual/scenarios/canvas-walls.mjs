// Visual scenario for walls on a canvas (Phase 4 C3, AD-C4, AD-C5), on the coffee canvas (three screens at laptop and phone).
//
// The full-screen page at 1400 px, dark and light:
//  1. a canvas with no walls draws one tab, Main, and Add wall;
//  2. Add wall: a name is typed in the strip, Enter adds it and opens it; the empty wall says so with one action; Undo takes it off;
//  3. a name that is taken stays typed with its sentence; Escape puts everything back;
//  4. Move to wall sends the selected screen to the other wall; the tabs' counts follow; one edit;
//  5. a switch is quick (under 300 ms) and each wall keeps the camera it was left with;
//  6. rename in place (F2, Enter), reorder from the keyboard (Alt+Arrow), Duplicate with progress, Delete with its two choices
//     and an Undo that brings the wall back;
//  7. a refusal says why and keeps the name typed; the 20 wall cap turns Add wall off with its reason; a wall past 40 screens
//     says some are not shown.
// The rail at 320 and 480 px, and a phone: the Wall select, the sheet with the same actions (44 px rows), a phone only switches.
// DC_WALLS_ONLY=<tag regex> limits the variants while iterating.

const SLUG = 'coffee-subscription';
const TAB = (id) => `.dc-wall-tab-button[data-wall="${id}"]`;

export const run = async (helpers) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady } = helpers;
  const only = process.env.DC_WALLS_ONLY ? new RegExp(process.env.DC_WALLS_ONLY) : null;
  const q = (value) => JSON.stringify(value);

  const openCoffee = async (p, boards) => {
    await listReady(p);
    await thumbsReady(p);
    const row = (await p.guest(`return !!doc.querySelector('.dc-row[data-slug="${SLUG}"]')`)) ? `.dc-row[data-slug="${SLUG}"] .dc-row-main` : `.dc-card[data-slug="${SLUG}"] .dc-card-main`;
    await p.click(row);
    await wallReady(p, boards);
    await p.settle(500);
  };
  const helpersFor = (p) => {
    const fake = (expr) => p.guest(`return win.__dcFake.walls.${expr}`);
    const text = (selector) => p.guest(`return doc.querySelector(${q(selector)})?.textContent?.trim() ?? null`);
    const visible = (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); return !!n && !n.hidden && n.getClientRects().length > 0`);
    const tabs = () => p.guest(`return [...doc.querySelectorAll('.dc-wall-tab-button')].map((n) => n.querySelector('.dc-wall-name').textContent + ':' + n.querySelector('.dc-wall-count').textContent + (n.getAttribute('aria-selected') === 'true' ? '*' : ''))`);
    const boardIds = () => p.guest(`return [...doc.querySelectorAll('.dc-board[data-board]')].map((n) => n.dataset.board).sort()`);
    const box = (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }`);
    const noticeTitle = () => p.guest(`return [...doc.querySelectorAll('.dc-notices .oc-sdk-banner-title')].map((n) => n.textContent.trim()).join(' | ')`);
    const shiftClick = async (id) => {
      const r = await box(`.dc-board[data-board="${id}"]`);
      const at = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y, modifiers: 8 });
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', buttons: 1, clickCount: 1, modifiers: 8 });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', buttons: 0, clickCount: 1, modifiers: 8 });
      await p.settle(200);
    };
    return { fake, text, visible, tabs, boardIds, box, noticeTitle, shiftClick };
  };

  // ------------------------------------------------------------------ the full-screen page
  for (const theme of ['dark', 'light']) {
    const tag = `page-1400-${theme}-walls`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme, label: tag, storage: { 'arrange-hint': true } });
    const { fake, text, visible, tabs, boardIds, box, noticeTitle, shiftClick } = helpersFor(p);
    await openCoffee(p, 6);

    // 1. one wall
    check(JSON.stringify(await tabs()) === JSON.stringify(['Main:3*']), `${tag}: one tab, Main, with its 3 screens (${JSON.stringify(await tabs())})`);
    check(await visible('.dc-wall-add'), `${tag}: Add wall is there`);
    await p.shot(`${tag}-1-one-wall`);
    await p.click('.dc-label-menu[aria-label^="Actions for screen Pric"]');
    const oneWallItems = await p.guest('return [...doc.querySelectorAll(".dc-popup [role=menuitem]")].map((n) => n.textContent.trim())');
    check(oneWallItems.length > 0 && !oneWallItems.some((one) => one.startsWith('Move to wall')), `${tag}: with one wall a board's ⋯ has no Move to wall (${oneWallItems.join(', ')})`);
    await p.key('Escape');
    await p.settle(200);

    // 2. add a wall
    await p.click('.dc-wall-add');
    check((await p.guest('return doc.activeElement?.className ?? null')) === 'dc-wall-input', `${tag}: the name field has focus`);
    check((await p.guest('return doc.activeElement?.value ?? null')) === 'Wall 2', `${tag}: it starts with the next free name, Wall 2`);
    await p.shot(`${tag}-2a-naming`);
    await p.type('.dc-wall-input', 'Admin');
    await p.key('Enter', { focus: '.dc-wall-input' });
    await checkSoon(async () => (await tabs()).length === 2, `${tag}: Enter adds the wall (${JSON.stringify(await tabs())})`);
    check(JSON.stringify(await tabs()) === JSON.stringify(['Main:3', 'Admin:0*']), `${tag}: Admin is open and empty (${JSON.stringify(await tabs())})`);
    check((await fake('sent()')) === 1, `${tag}: one wall edit was sent`);
    check((await text('.dc-wall-empty-text')) === 'Admin has no screens yet.', `${tag}: the empty wall says so (${await text('.dc-wall-empty-text')})`);
    check((await boardIds()).length === 0, `${tag}: no boards on the empty wall`);
    check((await p.guest('return doc.querySelectorAll(".dc-wall-empty .oc-sdk-btn").length')) === 1, `${tag}: and offers one action`);
    check((await noticeTitle()).includes('Added the wall Admin'), `${tag}: a notice says it (${await noticeTitle()})`);
    await p.shot(`${tag}-2b-empty-wall`);
    await p.click('.dc-wall-empty .oc-sdk-btn');
    check((await p.guest('return doc.querySelector(".dc-ask-input")?.value ?? ""')).includes('Admin'), `${tag}: Ask for a screen puts the wall's name in the ask bar`);

    // Undo from the notice takes the wall off again; then add it back for the rest.
    await p.click('.dc-notices .oc-sdk-btn', { text: 'Undo' });
    await checkSoon(async () => (await tabs()).length === 1, `${tag}: Undo takes the wall off (${JSON.stringify(await tabs())})`);
    check((await boardIds()).length === 6, `${tag}: Main's six boards are back`);
    await p.click('.dc-wall-add');
    await p.type('.dc-wall-input', 'Admin');
    await p.key('Enter', { focus: '.dc-wall-input' });
    await checkSoon(async () => (await tabs()).length === 2, `${tag}: the wall is added again`);

    // 3. a name that is taken
    await p.click('.dc-wall-add');
    await p.type('.dc-wall-input', 'main');
    await p.key('Enter', { focus: '.dc-wall-input' });
    await checkSoon(async () => (await text('.dc-wall-problem'))?.includes('already a wall called "main"') === true, `${tag}: a taken name says so (${await text('.dc-wall-problem')})`);
    check((await p.guest('return doc.querySelector(".dc-wall-input")?.value ?? null')) === 'main', `${tag}: what was typed stays`);
    check((await fake('sent()')) === 2, `${tag}: nothing more was sent (${await fake('sent()')})`);
    await p.shot(`${tag}-3-taken`);
    await p.key('Escape', { focus: '.dc-wall-input' });
    check(!(await visible('.dc-wall-input')) && (await tabs()).length === 2, `${tag}: Escape puts everything back`);

    // 4. Move to wall
    await p.click(TAB('main'));
    await checkSoon(async () => (await boardIds()).length === 6, `${tag}: Main shows its boards`);
    await shiftClick('home@laptop');
    const moveLabels = await p.guest('return [...doc.querySelectorAll(".dc-arrange-bar .oc-sdk-btn")].map((n) => n.textContent.trim())');
    check(moveLabels.includes('Move to wall'), `${tag}: the toolbar has Move to wall (${moveLabels.join(', ')})`);
    await p.click('.dc-arrange-bar .oc-sdk-btn', { text: 'Move to wall' });
    await p.shot(`${tag}-4a-move-menu`);
    await p.click('.dc-popup [role="menuitem"]', { text: 'Admin' });
    await checkSoon(async () => JSON.stringify(await tabs()) === JSON.stringify(['Main:2*', 'Admin:1']), `${tag}: the counts follow (${JSON.stringify(await tabs())})`);
    check(!(await boardIds()).some((id) => id.startsWith('home@')), `${tag}: Home left Main's wall`);
    check((await fake('sent()')) === 3, `${tag}: moving is one edit (${await fake('sent()')})`);
    check((await noticeTitle()).toLowerCase().includes('moved'), `${tag}: a notice says it (${await noticeTitle()})`);
    await p.shot(`${tag}-4b-moved`);

    // 5. a switch is quick, and each wall keeps its camera
    await p.wheel(600, 400, 0, 240, { ctrl: true });
    await p.settle(700);
    const mainCamera = await p.guest('return doc.querySelector(".dc-zoom-label")?.textContent');
    const started = await p.guest(`
      const t0 = performance.now();
      doc.querySelector(${q(TAB('admin'))}).click();
      return new Promise((resolve) => { const tick = () => { if (doc.querySelector('.dc-board[data-board="home@laptop"]')) resolve(performance.now() - t0); else if (performance.now() - t0 > 2000) resolve(9999); else requestAnimationFrame(tick); }; tick(); });`);
    check(started < 300, `${tag}: the switch to Admin took ${Math.round(started)} ms (under 300)`);
    await p.settle(600);
    check(JSON.stringify(await boardIds()) === JSON.stringify(['home@laptop', 'home@phone']), `${tag}: Admin shows Home's two boards (${JSON.stringify(await boardIds())})`);
    const adminCamera = await p.guest('return doc.querySelector(".dc-zoom-label")?.textContent');
    await p.click(TAB('main'));
    await p.settle(700);
    check((await p.guest('return doc.querySelector(".dc-zoom-label")?.textContent')) === mainCamera, `${tag}: Main comes back at the zoom it was left at (${mainCamera}, Admin was ${adminCamera})`);
    await p.shot(`${tag}-5-switched`);

    // 5b. Checks with several walls: the header names the open wall, Check rendering runs for it and the result says so.
    // The fake backend can't render, so the scenario answers the checks routes itself.
    const checksOf = (render) => ({ body: { static: { findings: [], partial: false, at: new Date().toISOString() }, render, counts: { errors: 0, warnings: 0, notes: 0 }, canRun: true, browser: true } });
    await p.route('GET /designs/:slug/checks', checksOf({ state: 'none', at: null, artboards: 0, skipped: 0, findings: [] }));
    await p.click('.dc-checks-badge');
    await checkSoon(async () => (await text('.dc-checks-panel'))?.includes('hasn') === true, `${tag}: the Checks panel opens`);
    check((await text('.dc-pop-title')) === 'Checks · Main wall', `${tag}: its header names the open wall (${await text('.dc-pop-title')})`);
    await p.route('GET /designs/:slug/checks', checksOf({ state: 'fresh', at: new Date().toISOString(), artboards: 4, skipped: 0, findings: [] }));
    await p.route('POST /designs/:slug/checks/run', { body: { state: 'running' } });
    await p.click('.dc-pop-foot .oc-sdk-btn', { text: 'Check rendering' });
    await checkSoon(async () => (await text('.dc-checks-render')) === 'Checked the Main wall: rendered 4 artboards just now.', `${tag}: the result names the wall it checked (${await text('.dc-checks-render')})`);
    await p.shot(`${tag}-5b-checks-wall`);
    await p.key('Escape');
    await p.route('GET /designs/:slug/checks', null);
    await p.route('POST /designs/:slug/checks/run', null);
    await p.settle(200);

    // 5c. A board's ⋯ menu moves its screen to another wall too (no Shift+click first): the same menu and notice.
    await p.click('.dc-label-menu[aria-label^="Actions for screen Pric"]');
    const boardItems = await p.guest('return [...doc.querySelectorAll(".dc-popup [role=menuitem]")].map((n) => n.textContent.trim())');
    check(boardItems.some((one) => one.startsWith('Move to wall')), `${tag}: a board's ⋯ menu has Move to wall (${boardItems.join(', ')})`);
    check(boardItems.findIndex((one) => one.startsWith('Move to wall')) < boardItems.findIndex((one) => one.startsWith('Move to trash')), `${tag}: before Move to trash`);
    await p.click('.dc-popup [role="menuitem"]', { text: 'Move to wall' });
    await p.waitFor('return [...doc.querySelectorAll(".dc-popup [role=menuitem]")].some((n) => n.textContent.includes("Admin"))', 'the walls menu');
    await p.shot(`${tag}-5c-board-move-menu`);
    await p.click('.dc-popup [role="menuitem"]', { text: 'Admin' });
    await checkSoon(async () => JSON.stringify(await tabs()) === JSON.stringify(['Main:1*', 'Admin:2']), `${tag}: Pricing went to Admin (${JSON.stringify(await tabs())})`);
    check((await noticeTitle()).toLowerCase().includes('moved'), `${tag}: the same notice says it (${await noticeTitle()})`);
    await p.click('.dc-notices .oc-sdk-btn', { text: 'Undo' });
    await checkSoon(async () => JSON.stringify(await tabs()) === JSON.stringify(['Main:2*', 'Admin:1']), `${tag}: Undo brings it back (${JSON.stringify(await tabs())})`);
    await p.settle(300);

    // The open tab names the panel it shows, and the panel says which tab names it.
    const tabPanel = () => p.guest(`const tab = doc.querySelector('.dc-wall-tab-button[aria-selected="true"]'); const panel = tab && doc.getElementById(tab.getAttribute('aria-controls')); return panel ? [panel.getAttribute('role'), panel.getAttribute('aria-labelledby') === tab.id, tab.textContent.includes('Admin')].join('|') : null`);
    await p.click(TAB('admin'));
    await checkSoon(async () => (await tabPanel()) === 'tabpanel|true|true', `${tag}: the open tab controls the tabpanel and names it (${await tabPanel()})`);

    // 5d. The agent removes the open wall: the first wall opens and a quiet notice says which went and which shows now.
    await p.click(TAB('admin'));
    await checkSoon(async () => (await tabs()).includes('Admin:1*'), `${tag}: Admin is open (${JSON.stringify(await tabs())})`);
    await p.guest(`win.__dcFake.walls.seed(${q(SLUG)}, ${q([{ id: 'main', name: 'Main', screens: ['home', 'pricing', 'checkout'] }])}); win.__dcFake.writeFile(${q(SLUG)}, 'notes.md', 'the agent was here'); return true`);
    await checkSoon(async () => JSON.stringify(await tabs()) === JSON.stringify(['Main:3*']), `${tag}: Main opens when Admin is gone (${JSON.stringify(await tabs())})`);
    await checkSoon(async () => (await noticeTitle()).includes('The Admin wall was removed. Showing Main.'), `${tag}: a notice says so (${await noticeTitle()})`);
    await p.shot(`${tag}-5d-wall-removed`);
    await p.guest(`win.__dcFake.walls.seed(${q(SLUG)}, ${q([{ id: 'main', name: 'Main', screens: ['pricing', 'checkout'] }, { id: 'admin', name: 'Admin', screens: ['home'] }])}); win.__dcFake.writeFile(${q(SLUG)}, 'notes.md', 'and put it back'); return true`);
    await checkSoon(async () => JSON.stringify(await tabs()) === JSON.stringify(['Main:2*', 'Admin:1']), `${tag}: Admin is back, Main still open (${JSON.stringify(await tabs())})`);
    await p.settle(300);

    // 6. rename, reorder, duplicate, delete
    await p.key('F2', { focus: TAB('main') });
    check((await p.guest('return doc.activeElement?.className ?? null')) === 'dc-wall-input', `${tag}: F2 renames in place`);
    await p.type('.dc-wall-input', 'Site');
    await p.key('Enter', { focus: '.dc-wall-input' });
    await checkSoon(async () => (await tabs()).some((one) => one.startsWith('Site:')), `${tag}: the wall is renamed (${JSON.stringify(await tabs())})`);
    check((await p.guest('return doc.activeElement?.getAttribute("data-wall") ?? null')) === 'main', `${tag}: focus stays on the renamed tab`);

    await p.key('ArrowLeft', { focus: TAB('admin') });
    await p.guest(`doc.querySelector(${q(TAB('admin'))}).focus(); return true`);
    await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft', modifiers: 1, windowsVirtualKeyCode: 37 });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowLeft', code: 'ArrowLeft', modifiers: 1 });
    await checkSoon(async () => (await fake(`state(${q(SLUG)})`)).map((one) => one.id).join() === 'admin,main', `${tag}: Alt+Left moves Admin before Site (${JSON.stringify((await fake(`state(${q(SLUG)})`)).map((one) => one.id))})`);

    // Duplicate, with progress
    await fake('slow(700)');
    await p.settle(500);
    await p.click('.dc-wall-strip-tools [aria-label^="Actions for"]');
    await p.click('.dc-popup [role="menuitem"]', { text: 'Duplicate' });
    await p.waitFor('return !!doc.querySelector(".dc-wall-dialog-input")', 'the name dialog');
    check((await p.guest('return doc.querySelector(".dc-wall-dialog-input").value')) === 'Site copy', `${tag}: the copy is named Site copy`);
    await p.shot(`${tag}-6a-duplicate-dialog`);
    await p.key('Enter', { focus: '.dc-wall-dialog-input' });
    await checkSoon(async () => (await visible('.dc-wall-progress')) === true, `${tag}: Duplicate shows progress`, 3000);
    await p.shot(`${tag}-6b-duplicating`);
    await checkSoon(async () => (await tabs()).some((one) => one.startsWith('Site copy:')), `${tag}: the copy opens`, 6000);
    await fake('slow(0)');
    check((await boardIds()).length === 4, `${tag}: the copy has Pricing's and Checkout's boards (${JSON.stringify(await boardIds())})`);
    await p.shot(`${tag}-6c-copied`);

    // Delete the copy, boards to the trash
    await p.settle(400);
    await p.click('.dc-wall-strip-tools [aria-label^="Actions for"]');
    await p.click('.dc-popup [role="menuitem"]', { text: 'Delete' });
    await p.waitFor('return !!doc.querySelector(".dc-wall-choices")', 'the delete sheet');
    check((await text('.dc-wall-choices-legend'))?.includes('Site copy has 2 screens') === true, `${tag}: the delete sheet names the wall and its screens (${await text('.dc-wall-choices-legend')})`);
    await p.shot(`${tag}-6d-delete-sheet`);
    await p.click('.dc-wall-choice', { text: 'Move to trash' });
    await p.click('.dc-sheet .oc-sdk-btn', { text: 'Delete wall' });
    await checkSoon(async () => (await tabs()).length === 2, `${tag}: the wall is deleted (${JSON.stringify(await tabs())})`);
    check((await noticeTitle()).includes('Deleted Site copy'), `${tag}: a notice says it with Undo (${await noticeTitle()})`);
    await p.settle(400);
    check(!(await noticeTitle()).includes('Site copy wall was removed'), `${tag}: the user's own delete is not reported as a removal (${await noticeTitle()})`);
    await p.click('.dc-notices .oc-sdk-btn', { text: 'Undo' });
    await checkSoon(async () => (await tabs()).length === 3, `${tag}: Undo brings the wall back (${JSON.stringify(await tabs())})`);

    // 7. a refusal keeps the typed name; the cap
    await fake(`failNext('stale', 'The walls changed while you were working. Nothing was changed.')`);
    await p.key('F2', { focus: TAB('main') });
    await p.type('.dc-wall-input', 'Marketing');
    await p.key('Enter', { focus: '.dc-wall-input' });
    await checkSoon(async () => (await text('.dc-wall-problem'))?.includes('walls changed while you were working') === true, `${tag}: a refused rename says why (${await text('.dc-wall-problem')})`);
    check((await p.guest('return doc.querySelector(".dc-wall-input")?.value ?? null')) === 'Marketing', `${tag}: and keeps what was typed`);
    await p.shot(`${tag}-7a-refused`);
    await p.key('Escape', { focus: '.dc-wall-input' });

    const many = Array.from({ length: 20 }, (_, n) => ({ id: `w${n + 1}`, name: `Wall number ${n + 1}`, screens: n === 0 ? ['home', 'pricing', 'checkout'] : [] }));
    await p.guest(`win.__dcFake.walls.seed(${q(SLUG)}, ${q(many)}); return true`);
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Library' });
    await listReady(p);
    await p.click(`.dc-card[data-slug="${SLUG}"] .dc-card-main`);
    await wallReady(p, 6);
    await p.settle(500);
    check((await tabs()).length === 20, `${tag}: twenty walls draw twenty tabs`);
    const addTitle = await p.guest('return doc.querySelector(".dc-wall-add")?.getAttribute("title") ?? null');
    check((await p.guest('return doc.querySelector(".dc-wall-add")?.disabled === true')) && addTitle === 'A canvas holds up to 20 walls.', `${tag}: Add wall is off with the cap sentence (${addTitle})`);
    check((await text('.dc-wall-hidden')) === 'A canvas holds up to 20 walls.', `${tag}: and says it under the tabs, seen without a pointer (${await text('.dc-wall-hidden')})`);
    await p.shot(`${tag}-7b-cap`);

    // 8. A wall of 40 screens is too tall for the stage even at the lowest zoom: Fit stops at 5 % and a quiet hint says so.
    await p.guest(`win.__dcFake.padScreens(${q(SLUG)}, 40); return true`);
    await checkSoon(async () => (await p.guest('return doc.querySelectorAll(".dc-board[data-board$=\\"@laptop\\"]").length')) >= 40, `${tag}: the first wall shows 40 screens`, 8000);
    const floorSaid = () => p.guest('const n = doc.querySelector(".dc-floor-hint"); return n ? [n.dataset.shown, n.getAttribute("role"), n.textContent.trim()].join("|") : null');
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
    await checkSoon(async () => (await floorSaid()) === 'true|status|This is as far out as the wall goes', `${tag}: Fit stops at ${await p.guest('return doc.querySelector(".dc-zoom-label")?.textContent.trim()')} and the hint says so (${await floorSaid()})`, 2000);
    await p.shot(`${tag}-8-floor`);
    await checkSoon(async () => (await floorSaid())?.startsWith('false|') === true, `${tag}: the hint goes by itself (${await floorSaid()})`, 4000);
    await p.close();
  }

  // ------------------------------------------------------------------ the rail and a phone
  const railVariants = [
    ['rail', { width: 320, height: 780 }, 'panel', 'dark'],
    ['rail', { width: 480, height: 780 }, 'panel', 'light'],
    ['phone', PHONE, 'page', 'dark'],
  ];
  for (const [kind, size, surface, theme] of railVariants) {
    const tag = `${kind}-${size.width}-${theme}-walls`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await openPage({ ...size, surface, theme, label: tag });
    const { fake, text, visible, boardIds } = helpersFor(p);
    await p.guest(`win.__dcFake.walls.seed(${q(SLUG)}, ${q([{ id: 'site', name: 'Site', screens: ['home', 'pricing'] }, { id: 'admin', name: 'Admin', screens: ['checkout'] }])}); return true`);
    await openCoffee(p, 2);

    check(await visible('.dc-wall-bar-rail'), `${tag}: the Wall select is on show`);
    const trigger = await p.guest('return doc.querySelector(".dc-wall-select button")?.textContent?.trim() ?? null');
    check(trigger !== null && trigger.includes('Site'), `${tag}: it names the open wall (${trigger})`);
    check((await boardIds()).every((id) => !id.startsWith('checkout')), `${tag}: only Site's screens are drawn`);
    check((await visible('.dc-wall-manage')) === (kind === 'rail'), `${tag}: Manage ${kind === 'rail' ? 'is' : 'is not'} there`);
    await p.shot(`${tag}-1-select`);

    await p.click('.dc-wall-select button');
    await p.waitFor('return !!doc.querySelector(".oc-sdk-popup [role=option], [role=listbox] [role=option]")', 'the wall options');
    await p.shot(`${tag}-2-options`);
    await p.click('[role="option"]', { text: 'Admin' });
    await checkSoon(async () => (await boardIds()).every((id) => id.startsWith('checkout')) && (await boardIds()).length > 0, `${tag}: choosing Admin shows its screens (${JSON.stringify(await boardIds())})`);
    await p.shot(`${tag}-3-switched`);

    if (kind === 'rail') {
      await p.click('.dc-wall-manage');
      await p.waitFor('return !!doc.querySelector(".dc-wall-list")', 'the walls sheet');
      const rows = await p.guest('return [...doc.querySelectorAll(".dc-wall-row")].map((n) => Math.round(n.getBoundingClientRect().height))');
      check(rows.length === 2 && rows.every((h) => h >= 44), `${tag}: each row is at least 44 px (${rows.join(', ')})`);
      await p.shot(`${tag}-4-sheet`);
      await p.click('.dc-wall-row-more', { nth: 0 });
      await p.shot(`${tag}-5-row-menu`);
      await p.click('.dc-popup [role="menuitem"]', { text: 'Rename' });
      await p.waitFor('return !!doc.querySelector(".dc-wall-dialog-input")', 'the rename dialog');
      await p.type('.dc-wall-dialog-input', 'Admin');
      await p.key('Enter', { focus: '.dc-wall-dialog-input' });
      await checkSoon(async () => (await text('.dc-sheet[data-variant="dialog"] .dc-form-error'))?.includes('already a wall called "Admin"') === true, `${tag}: a taken name stays in the dialog with its sentence (${await text('.dc-sheet[data-variant="dialog"] .dc-form-error')})`);
      check((await p.guest('return doc.querySelector(".dc-wall-dialog-input")?.value ?? null')) === 'Admin', `${tag}: and what was typed stays`);
      await p.shot(`${tag}-6-rename-taken`);
      await p.type('.dc-wall-dialog-input', 'Marketing');
      await p.key('Enter', { focus: '.dc-wall-dialog-input' });
      await checkSoon(async () => (await fake(`state(${q(SLUG)})`)).some((one) => one.name === 'Marketing'), `${tag}: a free name goes through`);
      await p.guest('return doc.querySelector(".dc-wall-dialog-input") === null');
      await p.key('Escape');
      await p.shot(`${tag}-7-renamed`);
    } else {
      check(!(await visible('.dc-wall-manage')) && !(await visible('.dc-wall-add')), `${tag}: a phone only switches walls (no Manage, no Add wall)`);
    }
    await p.close();
  }

  // ------------------------------------------------------------------ one wall on the rail and a phone
  // The rail's only way to add the second wall is Manage in the sheet, so it stays when there is one wall (the select goes);
  // a phone only switches walls, so with one wall it shows nothing.
  const oneWall = [
    ['rail', { width: 320, height: 780 }, 'panel', 'dark'],
    ['rail', { width: 480, height: 780 }, 'panel', 'light'],
    ['phone', PHONE, 'page', 'dark'],
  ];
  for (const [kind, size, surface, theme] of oneWall) {
    const tag = `${kind}-${size.width}-${theme}-onewall`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await openPage({ ...size, surface, theme, label: tag });
    const { fake, text, visible } = helpersFor(p);
    await openCoffee(p, 2);
    if (kind === 'phone') {
      check(!(await visible('.dc-wall-bar-rail')), `${tag}: a phone with one wall shows no wall bar`);
      await p.close();
      continue;
    }
    check(await visible('.dc-wall-bar-rail'), `${tag}: the wall bar is on show with one wall`);
    check(await visible('.dc-wall-manage'), `${tag}: Manage is there`);
    check(!(await visible('.dc-wall-select')), `${tag}: the select is not (there is nothing to choose between)`);
    await p.shot(`${tag}-1-manage`);
    await p.click('.dc-wall-manage');
    await p.waitFor('return !!doc.querySelector(".dc-wall-list")', 'the walls sheet');
    check((await p.guest('return doc.querySelectorAll(".dc-wall-row").length')) === 1, `${tag}: the sheet lists the one wall`);
    await p.shot(`${tag}-2-sheet`);
    await p.click('.dc-sheet .oc-sdk-btn', { text: 'Add wall' });
    await p.waitFor('return !!doc.querySelector(".dc-wall-dialog-input")', 'the name dialog');
    check((await text('.dc-sheet[data-variant="dialog"] .dc-sheet-title')) === 'Add a wall', `${tag}: Add wall reaches the name dialog`);
    await p.type('.dc-wall-dialog-input', 'Admin');
    await p.key('Enter', { focus: '.dc-wall-dialog-input' });
    await checkSoon(async () => (await fake(`state(${q(SLUG)})`)).some((one) => one.name === 'Admin'), `${tag}: the second wall is added (${JSON.stringify(await fake(`state(${q(SLUG)})`))})`);
    await checkSoon(async () => await visible('.dc-wall-select'), `${tag}: and now the select is there too`);
    await p.shot(`${tag}-3-added`);
    await p.close();
  }
};
