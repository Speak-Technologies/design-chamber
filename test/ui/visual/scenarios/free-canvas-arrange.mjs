// Visual scenario for the free canvas on the full-screen page (Phase 4 C-1, WP-C1b), 1400 px, dark and light, on the coffee
// canvas (three screens at laptop and phone). Per variant:
//  1. no layout: nothing selected, the wall's Tidy up is off with its reason, the minimap shows the six boards and the view;
//  2. drag a board by its body across another board's frame: it follows the pointer (the frames take no pointer events in
//     Edit mode), lands where it was dropped, is saved as one layout edit, and stays selected with the toolbar above it;
//  3. a click on a board that does not drag is still a comment (the composer opens) and clears the selection;
//  4. Shift+click two boards, Align right edges: one edit, a notice with Undo;
//  5. arrows nudge a selected board (Shift 10 px) and send one edit for the burst;
//  6. Ctrl+Shift+L locks: the lock mark shows, a drag is refused with its sentence and nothing is sent;
//  7. Tidy up: "Back to the agent’s layout. 1 locked board stayed put." with Undo; Undo puts the arrangement back;
//  8. a save that fails snaps the board back and says why;
//  9. an unreadable layout.json: the banner, "Start a new arrangement", and the banner goes;
// 10. a new screen whose agent spot is taken lands in the new lane with a New chip; selecting it clears the chip;
// 11. the minimap: drag its view frame to pan, Hide, Show;
// 12. a theme switch mid-drag: the selection ring, the guides and the minimap take the new theme's colours at once;
// 13. a layout change arriving while a board is held does not make it jump;
// 14. Alt over another board shows the gaps in px; 15. Ctrl+G groups the selection;
// 16. a grouped row moves by its header; 17. leaving the design within 400 ms of a nudge still saves the move.
// DC_ARRANGE_ONLY=<tag regex> limits the variants while iterating.

const VARIANTS = [
  ['page', 1400, 'dark'],
  ['page', 1400, 'light'],
];

const SLUG = 'coffee-subscription';
/** The boards' selection toolbar (the notes' toolbar has the same class). */
const BAR = '.dc-arrange-bar[aria-label="Selected boards"]';

export const run = async (helpers) => {
  const { openPage, check, checkSoon, listReady, thumbsReady, wallReady, straight } = helpers;
  const only = process.env.DC_ARRANGE_ONLY ? new RegExp(process.env.DC_ARRANGE_ONLY) : null;

  for (const [kind, width, theme] of VARIANTS) {
    const tag = `${kind}-${width}-${theme}-arrange`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    // The first-run hint has its own scenario (free-canvas-first-run): here it has been seen already.
    const p = await openPage({ width, height: 900, surface: 'page', theme, label: tag, storage: { 'arrange-hint': true } });
    await listReady(p);
    await thumbsReady(p);
    await p.click(`.dc-card[data-slug="${SLUG}"] .dc-card-main`);
    await wallReady(p, 6);
    await p.settle(600);

    const q = (value) => JSON.stringify(value);
    const fake = (expr) => p.guest(`return win.__dcFake.layout.${expr}`);
    const layoutText = async () => JSON.parse((await fake(`text(${q(SLUG)})`)) ?? 'null');
    const box = (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }`);
    const board = (id) => box(`.dc-board[data-board="${id}"]`);
    const visible = (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); return !!n && !n.hidden && n.getClientRects().length > 0`);
    const text = (selector) => p.guest(`return doc.querySelector(${q(selector)})?.textContent?.trim() ?? null`);
    const noticeTitle = () => p.guest(`return [...doc.querySelectorAll('.dc-notices .oc-sdk-banner-title')].map((n) => n.textContent.trim()).join(' | ')`);
    const toasts = () => p.host(`[...document.querySelectorAll('#toasts .toast')].map((n) => n.textContent.trim()).join(' | ')`);
    /** Refresh the open design the way a change event does (design.json touched; no frame reloads). */
    const refresh = async () => {
      await p.guest(`win.__dcFake.writeFile(${q(SLUG)}, 'design.json'); return true`);
      await p.settle(500);
    };
    /** A mouse drag with the button held, in `steps` moves; `mods` as CDP modifiers (1 Alt, 2 Ctrl, 4 Meta, 8 Shift). */
    const drag = async (from, to, { steps = 8, mods = 0, drop = true, pause = null } = {}) => {
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x, y: from.y, modifiers: mods });
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', buttons: 1, clickCount: 1, modifiers: mods });
      for (let step = 1; step <= steps; step += 1) {
        const x = from.x + ((to.x - from.x) * step) / steps;
        const y = from.y + ((to.y - from.y) * step) / steps;
        await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1, modifiers: mods });
        if (pause !== null && step === Math.ceil(steps / 2)) await pause();
      }
      if (drop) await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', buttons: 0, clickCount: 1, modifiers: mods });
      await p.settle(300);
    };
    const centre = (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

    // 1. nothing arranged
    check((await layoutText()) === null, `${tag}: no layout.json to start with`);
    check(!(await p.guest('return !!doc.querySelector("[data-picked]")')), `${tag}: nothing is selected`);
    const tidyTitle = await p.guest('return doc.querySelector(".dc-arrange-tidy")?.getAttribute("title") ?? null');
    check(straight(tidyTitle) === "Everything is already where the agent put it.", `${tag}: the wall's Tidy up is off with its reason (${tidyTitle})`);
    check(await visible('.dc-minimap-map'), `${tag}: the minimap is on the page`);
    check((await p.guest('return doc.querySelectorAll(".dc-minimap-block[data-kind=board]").length')) === 6, `${tag}: the minimap draws the six boards`);
    await p.shot(`${tag}-1-wall`);

    // 2. drag Pricing (laptop) by its body, down past Checkout's frame, then right
    const before = await board('pricing@laptop');
    const start = { x: before.x + before.w / 2, y: before.y + before.h / 2 };
    const end = { x: start.x + 180, y: start.y + 260 };
    let mid = null;
    await drag(start, end, {
      steps: 10,
      pause: async () => {
        mid = await board('pricing@laptop');
        await p.shot(`${tag}-2a-dragging`);
      },
    });
    const after = await board('pricing@laptop');
    check(mid !== null && mid.y > before.y + 40, `${tag}: the board follows the pointer mid-drag (${Math.round(mid?.y - before.y)} px down)`);
    check(Math.abs(after.x - before.x - 180) <= 12 && Math.abs(after.y - before.y - 260) <= 12, `${tag}: it lands where it was dropped, snapped within 12 px (${Math.round(after.x - before.x)}, ${Math.round(after.y - before.y)})`);
    await checkSoon(async () => (await fake('sent()')) === 1, `${tag}: one layout edit was sent`);
    const saved = await layoutText();
    check(saved?.boards?.['a:pricing@laptop']?.wall === 'main', `${tag}: layout.json holds the board on the Main wall`);
    check(await visible('.dc-board[data-board="pricing@laptop"][data-picked="true"]'), `${tag}: the moved board stays selected`);
    check((await text('.dc-arrange-count')) === '1 board', `${tag}: the toolbar says 1 board`);
    const bar = await box(BAR);
    const sel = await board('pricing@laptop');
    check(bar !== null && (bar.y + bar.h <= sel.y - 20 || bar.y >= sel.y + sel.h), `${tag}: the toolbar is above or below the selection, not over it`);
    await p.shot(`${tag}-2b-dropped`);

    // 3. a click without a drag is still a comment, and leaves the selection
    const home = await board('home@laptop');
    await p.clickAt(home.x + home.w * 0.3, home.y + home.h * 0.6);
    await checkSoon(() => visible('.dc-pop'), `${tag}: a click on a board opens the comment composer as before`);
    check(!(await p.guest('return !!doc.querySelector("[data-picked]")')), `${tag}: and clears the selection`);
    check((await fake('sent()')) === 1, `${tag}: a click sends nothing`);
    await p.key('Escape', { focus: '.dc-pop textarea' });
    await p.settle(200);

    // 4. Shift+click two boards, Align left edges
    const shiftClick = async (id) => {
      const r = await board(id);
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x + r.w / 2, y: r.y + r.h / 2, modifiers: 8 });
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x + r.w / 2, y: r.y + r.h / 2, button: 'left', buttons: 1, clickCount: 1, modifiers: 8 });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x + r.w / 2, y: r.y + r.h / 2, button: 'left', buttons: 0, clickCount: 1, modifiers: 8 });
      await p.settle(150);
    };
    await shiftClick('home@laptop');
    await shiftClick('pricing@laptop');
    check((await text('.dc-arrange-count')) === '2 boards', `${tag}: Shift+click picks two boards (${await text('.dc-arrange-count')})`);
    check(!(await visible('.dc-pop')), `${tag}: Shift+click does not open a comment`);
    await p.click('.dc-arrange-bar .oc-sdk-btn', { text: 'Align' });
    await p.click('.dc-popup [role="menuitem"]', { text: 'Align right edges' });
    await checkSoon(async () => (await fake('sent()')) === 2, `${tag}: Align sends one edit`);
    await checkSoon(async () => {
      const a = await board('home@laptop');
      const b = await board('pricing@laptop');
      return Math.abs(a.x + a.w - b.x - b.w) < 1;
    }, `${tag}: the two boards share a right edge`);
    await checkSoon(async () => straight(await noticeTitle()).includes('Lined up 2 boards'), `${tag}: a notice says what happened (${await noticeTitle()})`);
    check(await p.guest('return [...doc.querySelectorAll(".dc-notices .oc-sdk-btn")].some((n) => n.textContent.trim() === "Undo")'), `${tag}: with Undo`);
    {
      // The toolbar never covers the selection, even when the selection fills the view (above, else below, else beside it).
      const bar = await box(BAR);
      const picked = [await board('home@laptop'), await board('pricing@laptop')];
      const over = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      check(bar !== null && picked.every((one) => !over(bar, one)), `${tag}: the toolbar is not over either selected board (${await p.guest(`return doc.querySelector(${q(BAR)})?.dataset.side`)})`);
    }
    await p.shot(`${tag}-4-aligned`);

    // 5. arrows nudge: three presses, one edit after the pause
    await p.key('Escape', { focus: '.dc-wall' });
    await p.guest(`doc.querySelector('.dc-board[data-board="pricing@laptop"]'); return true`);
    await shiftClick('pricing@laptop');
    const beforeNudge = await board('pricing@laptop');
    const zoom = await p.guest('return Number(getComputedStyle(doc.querySelector(".dc-wall-world")).transform.split("(")[1]?.split(",")[0] ?? 1)');
    await p.key('ArrowRight', { focus: '.dc-wall' });
    await p.key('ArrowRight', { focus: '.dc-wall', shift: true });
    await p.key('ArrowDown', { focus: '.dc-wall', shift: true });
    const nudged = await board('pricing@laptop');
    check(Math.abs((nudged.x - beforeNudge.x) / zoom - 11) < 1.5 && Math.abs((nudged.y - beforeNudge.y) / zoom - 10) < 1.5, `${tag}: arrows move 1 px, Shift 10 px (${((nudged.x - beforeNudge.x) / zoom).toFixed(1)}, ${((nudged.y - beforeNudge.y) / zoom).toFixed(1)})`);
    await p.settle(700);
    check((await fake('sent()')) === 3, `${tag}: the burst is one edit (${await fake('sent()')})`);

    // 6. lock, then a drag is refused
    await p.key('L', { focus: '.dc-wall', ctrl: true, shift: true });
    await checkSoon(async () => (await layoutText())?.locks?.boards?.includes('a:pricing@laptop') === true, `${tag}: Ctrl+Shift+L locks the board`);
    await checkSoon(() => visible('.dc-board[data-board="pricing@laptop"]') && p.guest('return [...doc.querySelectorAll(".dc-label")].some((n) => n.textContent.includes("Pricing") && n.querySelector(".dc-arrange-lock"))'), `${tag}: its label shows the lock`);
    const sentBefore = await fake('sent()');
    const locked = await board('pricing@laptop');
    await drag(centre(locked), { x: centre(locked).x + 120, y: centre(locked).y }, { steps: 6 });
    check((await fake('sent()')) === sentBefore, `${tag}: a locked board does not move`);
    check(straight(await toasts()).includes('This board is locked. Unlock it to move it.'), `${tag}: and says why (${await toasts()})`);
    await p.shot(`${tag}-6-locked`);

    // 7. Tidy up the whole wall: the locked board stays and is counted; Undo puts it all back
    const arrangedBefore = await layoutText();
    // Right-click on empty wall: the wall's menu at the pointer, with Tidy up and Select all boards
    const wallBox = await box('.dc-wall');
    await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: wallBox.x + 40, y: wallBox.y + wallBox.h - 40, button: 'right', buttons: 2, clickCount: 1 });
    await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: wallBox.x + 40, y: wallBox.y + wallBox.h - 40, button: 'right', buttons: 0, clickCount: 1 });
    await checkSoon(() => visible('.dc-popup'), `${tag}: right-click on empty wall opens the wall's menu`);
    const menuText = await text('.dc-popup');
    check(menuText.includes('Tidy up') && menuText.includes('Select all boards'), `${tag}: it offers Tidy up and Select all boards (${menuText})`);
    const menuBox = await box('.dc-popup');
    check(Math.abs(menuBox.x - (wallBox.x + 40)) < 4, `${tag}: the menu opens at the pointer`);
    await p.shot(`${tag}-7a-wall-menu`);
    await p.key('Escape', { focus: '.dc-popup' });
    await p.settle(150);
    check(!(await visible('.dc-popup')), `${tag}: Escape closes it`);

    // Sampled every frame from the click: Home's laptop board passes through in-between spots on its way home (200 ms ease).
    const path = await p.guest(`
      const at = () => doc.querySelector('.dc-board[data-board="home@laptop"]').getBoundingClientRect().left;
      const samples = [at()];
      doc.querySelector('.dc-arrange-tidy').click();
      return new Promise((done) => { const t0 = performance.now(); const tick = () => { samples.push(at()); if (performance.now() - t0 < 900) requestAnimationFrame(tick); else done(samples); }; requestAnimationFrame(tick); });
    `);
    const first = path[0];
    const last = path[path.length - 1];
    const between = path.filter((x) => Math.abs(x - first) > 2 && Math.abs(x - last) > 2).length;
    check(Math.abs(last - first) > 10 && between >= 2, `${tag}: Tidy up eases the board home (${between} frames in between, ${Math.round(first)} to ${Math.round(last)})`);
    await checkSoon(async () => straight(await noticeTitle()).includes("Back to the agent's layout. 1 locked board stayed put."), `${tag}: Tidy up says how many locked boards stayed (${await noticeTitle()})`);
    const tidied = await layoutText();
    check(Object.keys(tidied?.boards ?? {}).join(',') === 'a:pricing@laptop', `${tag}: only the locked board keeps its place (${Object.keys(tidied?.boards ?? {}).join(',')})`);
    await p.shot(`${tag}-7-tidied`);
    await p.click('.dc-notices .oc-sdk-btn', { text: 'Undo' });
    await checkSoon(async () => JSON.stringify(await layoutText()) === JSON.stringify(arrangedBefore), `${tag}: Undo restores the arrangement exactly`);

    // 8. a failed save snaps back
    const sentBeforeFail = await fake('sent()');
    await p.guest(`win.__dcFake.layout.failNext('internal', 'The disk is full.'); return true`);
    await refresh();
    const free = await board('home@laptop');
    await drag(centre(free), { x: centre(free).x - 150, y: centre(free).y - 40 }, { steps: 6 });
    await checkSoon(async () => straight(await noticeTitle()).includes("Couldn't save the arrangement"), `${tag}: a failed save says so (${await noticeTitle()})`);
    await checkSoon(async () => {
      const back = await board('home@laptop');
      return Math.abs(back.x - free.x) < 1 && Math.abs(back.y - free.y) < 1;
    }, `${tag}: and the board goes back`);
    await p.shot(`${tag}-8-failed`);
    // 8b. the next save that goes through takes the failure notice away
    {
      const again = await board('home@laptop');
      await drag(centre(again), { x: centre(again).x - 150, y: centre(again).y - 40 }, { steps: 6 });
      await checkSoon(async () => (await fake('sent()')) > sentBeforeFail && !straight(await noticeTitle()).includes("Couldn't save the arrangement"), `${tag}: a later save that works clears the failed notice (${await noticeTitle() || 'no notice'})`);
      await p.shot(`${tag}-8b-saved-again`);
    }

    // 9. an unreadable layout.json
    await p.guest(`win.__dcFake.layout.set(${q(SLUG)}, '{ not json'); return true`);
    await refresh();
    await checkSoon(() => visible('.dc-arrange-unreadable'), `${tag}: the unreadable banner shows`);
    await p.shot(`${tag}-9-unreadable`);
    await p.click('.dc-arrange-unreadable .oc-sdk-btn', { text: 'Start a new arrangement' });
    await checkSoon(async () => !(await visible('.dc-arrange-unreadable')), `${tag}: Start a new arrangement replaces it and the banner goes`);
    check((await fake('last()'))?.restart === true, `${tag}: the request carried restart with the unreadable file's hash`);

    // 10. boards pushed into the new lane by a layout change are not New when they were on the wall while the user arranged
    // (only a screen the agent adds afterwards is: free-canvas-first-run)
    await p.guest(`win.__dcFake.layout.set(${q(SLUG)}, JSON.stringify({ schema: 'design-chamber/layout@1', boards: { 'a:home@laptop': { wall: 'main', x: 0, y: 1000 } } })); return true`);
    await refresh();
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
    await p.settle(400);
    check((await p.guest('return doc.querySelectorAll(".dc-arrange-new").length')) === 0, `${tag}: boards the user already had on the wall show no New chip`);
    await p.shot(`${tag}-10-no-new`);

    // 11. the minimap: drag the view frame, Hide, Show
    await p.key('Escape', { focus: '.dc-wall' });
    const view = await box('.dc-minimap-view');
    const cameraBefore = await p.guest('return getComputedStyle(doc.querySelector(".dc-wall-world")).transform');
    await drag(centre(view), { x: centre(view).x - 30, y: centre(view).y - 10 }, { steps: 6 });
    check((await p.guest('return getComputedStyle(doc.querySelector(".dc-wall-world")).transform')) !== cameraBefore, `${tag}: dragging the minimap's frame pans the wall`);
    await p.hover('.dc-minimap');
    await p.click('.dc-minimap-hide');
    check(!(await visible('.dc-minimap-map')) && (await visible('.dc-minimap-show')), `${tag}: Hide leaves a Map button`);
    await p.shot(`${tag}-11-map-hidden`);
    await p.click('.dc-minimap-show');
    check(await visible('.dc-minimap-map'), `${tag}: Map shows it again`);

    // 12. switch the theme while a board is held: every arrange colour follows
    const other = theme === 'dark' ? 'light' : 'dark';
    const colours = () => p.guest(`
      const root = getComputedStyle(doc.querySelector('.dc-wall'));
      const probe = doc.createElement('i');
      doc.body.append(probe);
      const resolve = (value) => { probe.style.color = value; const c = getComputedStyle(probe).color; return c; };
      const out = {
        primary: resolve(root.getPropertyValue('--oc-primary')),
        focus: resolve(root.getPropertyValue('--oc-focus') || root.getPropertyValue('--oc-primary')),
        ring: getComputedStyle(doc.querySelector('.dc-board[data-picked="true"]')).outlineColor,
        guide: getComputedStyle(doc.querySelector('.dc-guide')).backgroundColor,
        frame: getComputedStyle(doc.querySelector('.dc-minimap-view')).borderTopColor,
      };
      probe.remove();
      return out;
    `);
    const held = await board('checkout@laptop');
    let before12 = null;
    let after12 = null;
    await drag(centre(held), { x: centre(held).x + 60, y: centre(held).y + 30 }, {
      steps: 6,
      drop: false,
      pause: async () => {
        before12 = await colours();
        await p.host(`window.__host.setTheme(${q(other)})`);
        await p.settle(250);
        after12 = await colours();
        await p.shot(`${tag}-12-theme-switched`);
      },
    });
    await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: centre(held).x + 60, y: centre(held).y + 30, button: 'left', buttons: 0, clickCount: 1 });
    await p.settle(300);
    check(before12 !== null && after12 !== null && before12.primary !== after12.primary, `${tag}: the theme switched (${before12?.primary} to ${after12?.primary})`);
    check(after12?.ring === after12?.primary, `${tag}: the selection ring follows (${after12?.ring})`);
    check(after12?.guide === after12?.focus, `${tag}: the guides follow (${after12?.guide})`);
    check(after12?.frame === after12?.primary, `${tag}: the minimap frame follows (${after12?.frame})`);

    // 13. a layout change arriving while a board is held does not make it jump (KI-72)
    await p.key('Escape', { focus: '.dc-wall' });
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
    await p.settle(500);
    const heldNow = await board('checkout@laptop');
    let heldBefore = null;
    let heldAfter = null;
    await drag(centre(heldNow), { x: centre(heldNow).x + 40, y: centre(heldNow).y + 30 }, {
      steps: 6,
      drop: false,
      pause: async () => {
        heldBefore = await board('checkout@laptop');
        await p.guest(`const t = JSON.parse(win.__dcFake.layout.text(${q(SLUG)}) ?? '{}'); t.schema = 'design-chamber/layout@1'; t.boards = { ...(t.boards ?? {}), 'a:home@phone': { wall: 'main', x: 40, y: 40 } }; win.__dcFake.layout.set(${q(SLUG)}, JSON.stringify(t)); return true`);
        await refresh();
        heldAfter = await board('checkout@laptop');
      },
    });
    await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: centre(heldNow).x + 40, y: centre(heldNow).y + 30, button: 'left', buttons: 0, clickCount: 1 });
    await p.settle(300);
    check(heldBefore !== null && heldAfter !== null && Math.abs(heldAfter.x - heldBefore.x) < 3 && Math.abs(heldAfter.y - heldBefore.y) < 3, `${tag}: a board held while the layout changes stays in the hand (${Math.round(heldAfter?.x - heldBefore?.x)}, ${Math.round(heldAfter?.y - heldBefore?.y)})`);

    // 14. Alt over another board with a selection: the gaps between them, in px
    await p.key('Escape', { focus: '.dc-wall' });
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
    await p.settle(500);
    await shiftClick('home@laptop');
    const altAt = centre(await board('pricing@laptop'));
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: altAt.x, y: altAt.y, modifiers: 1 });
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: altAt.x + 2, y: altAt.y + 2, modifiers: 1 });
    await p.settle(250);
    const gaps = await p.guest('return [...doc.querySelectorAll(".dc-distance")].filter((n) => !n.hidden).map((n) => n.textContent.trim())');
    check(gaps.length > 0 && gaps.every((gap) => /^[0-9]+ px$/.test(gap)), `${tag}: Alt over another board shows its distances (${gaps.join(', ')})`);
    await p.shot(`${tag}-14-distances`);
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: altAt.x + 4, y: altAt.y + 4 });
    await p.settle(150);

    // 15. Ctrl+G groups the selection; the toolbar then offers Ungroup
    await shiftClick('checkout@laptop');
    const sentBeforeGroup = await fake('sent()');
    await p.key('g', { focus: '.dc-wall', ctrl: true });
    await checkSoon(async () => (await fake('sent()')) === sentBeforeGroup + 1 && Object.keys((await layoutText())?.groups?.main ?? (await layoutText())?.groups ?? {}).length > 0, `${tag}: Ctrl+G sends one edit that holds a group (${JSON.stringify((await layoutText())?.groups ?? null)})`);
    await checkSoon(async () => straight(await text(BAR)).includes('Ungroup'), `${tag}: the toolbar now offers Ungroup`);

    // 16. a grouped row moves by its header
    await p.key('Escape', { focus: '.dc-wall' });
    await p.guest(`win.__dcFake.addRow(${q(SLUG)}, 'Plans', [{ id: 'plan-a', title: 'Plans A' }, { id: 'plan-b', title: 'Plans B' }], 2); return true`);
    await checkSoon(() => visible('.dc-direction-head[data-row-head="plan-a"]'), `${tag}: a row shows its header`);
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
    await p.settle(500);
    const rowBefore = await board('plan-a@laptop');
    const head = await box('.dc-direction-head[data-row-head="plan-a"] .dc-direction-line');
    const sentBeforeRow = await fake('sent()');
    await drag({ x: head.x + 12, y: head.y + head.h / 2 }, { x: head.x + 12 + 90, y: head.y + head.h / 2 + 70 }, { steps: 6 });
    const rowAfter = await board('plan-a@laptop');
    check(rowAfter !== null && rowBefore !== null && rowAfter.x - rowBefore.x > 40 && rowAfter.y - rowBefore.y > 30, `${tag}: dragging a row's header moves its boards (${Math.round(rowAfter?.x - rowBefore?.x)}, ${Math.round(rowAfter?.y - rowBefore?.y)})`);
    await checkSoon(async () => (await fake('sent()')) === sentBeforeRow + 1 && Object.keys((await layoutText())?.boards ?? {}).includes('r:plan-a'), `${tag}: it is saved as one edit under the row's key (${Object.keys((await layoutText())?.boards ?? {}).join(',')})`);

    // 17. leave the design within 400 ms of a nudge: the move is still saved
    await p.key('Escape', { focus: '.dc-wall' });
    await p.settle(200);
    await shiftClick('home@laptop');
    const homeBefore = (await layoutText())?.boards?.['a:home@laptop'] ?? null;
    const sentBeforeLeave = await fake('sent()');
    for (let i = 0; i < 5; i += 1) {
      await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, modifiers: 8 });
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, modifiers: 8 });
    }
    await p.guest(`[...doc.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Library')?.click(); return true`);
    await checkSoon(async () => (await fake('sent()')) === sentBeforeLeave + 1, `${tag}: leaving at once still sends the nudge (${await fake('sent()')} after ${sentBeforeLeave})`);
    const homeAfter = (await layoutText())?.boards?.['a:home@laptop'] ?? null;
    check(homeAfter !== null && homeAfter.x - (homeBefore?.x ?? 0) === 50, `${tag}: and the saved layout holds the move (x ${homeBefore?.x ?? 'agent spot'} to ${homeAfter?.x})`);
    await p.close();
  }
};
