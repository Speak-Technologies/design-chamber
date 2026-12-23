// Visual scenario for sizes on a canvas (Phase 4 C4, AD-C7), on the coffee canvas (three screens at laptop and phone).
//
// The full-screen page at 1400 px, dark and light:
//  1. a board's ⋯ menu has Sizes…, which opens Add size, Change size, Rename size, Remove size and Set as thumbnail;
//  2. Add size: the picker has groups, the button says what is missing until a size is picked; Responsive adds a board that says
//     its width in the header and has a width handle;
//  3. the handle is a slider: an arrow key moves it 12 px, Shift and an arrow 120 px, Home and End stop at 320 and 1,920;
//     a pause sends one edit; Save as a size names the width and a taken name stays typed with its sentence;
//  4. Add size Print (A4): the strip under the board says how many pages;
//  5. Remove size says which screens fall back, with Undo, and Undo puts it back;
//  6. the selection toolbar's Size opens the same menu; Set as thumbnail sends one layout edit and says so.
// The rail at 320 and 480 px (a full sheet) and a phone (the kit turns a dialog into a full sheet on a small screen): the same menu and picker, 44 px rows, no handle.
// DC_SIZES_ONLY=<tag regex> limits the variants while iterating.

const SLUG = 'coffee-subscription';

export const run = async (helpers) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady } = helpers;
  const only = process.env.DC_SIZES_ONLY ? new RegExp(process.env.DC_SIZES_ONLY) : null;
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
    const text = (selector) => p.guest(`return doc.querySelector(${q(selector)})?.textContent?.trim() ?? null`);
    const visible = (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); return !!n && !n.hidden && n.getClientRects().length > 0`);
    const texts = (selector) => p.guest(`return [...doc.querySelectorAll(${q(selector)})].map((n) => n.textContent.trim())`);
    const attr = (selector, name) => p.guest(`return doc.querySelector(${q(selector)})?.getAttribute(${q(name)}) ?? null`);
    const boardIds = () => p.guest(`return [...doc.querySelectorAll('.dc-board[data-board]')].map((n) => n.dataset.board).sort()`);
    const noticeTitle = () => p.guest(`return [...doc.querySelectorAll('.dc-notices .oc-sdk-banner-title')].map((n) => n.textContent.trim()).join(' | ')`);
    const noticeDetail = () => p.guest(`return [...doc.querySelectorAll('.dc-notices')].map((n) => n.textContent.trim()).join(' | ')`);
    const menuItems = () => texts('.dc-popup [role="menuitem"]');
    const menuOf = (board) => `.dc-label-dims[data-board="${board}"]`;
    /** Open the sizes menu of a board: its size in the label. */
    const openSizes = async (p2, board) => {
      // Zoomed out, a label has no room for its size (the rail at fit-all, as on the page): zoom in until it shows.
      for (let step = 0; step < 8 && !(await visible(menuOf(board))); step += 1) {
        await p2.guest('doc.querySelector(".dc-wall").focus()');
        await p2.key('=', { code: 'Equal' });
        await p2.settle(300);
      }
      await p2.click(menuOf(board));
      await p2.waitFor('return [...doc.querySelectorAll(".dc-popup [role=menuitem]")].some((n) => n.textContent.includes("Add size"))', 'the sizes menu');
    };
    const pick = async (label) => p.click('.dc-size-choice', { text: label });
    const sheetVariant = () => attr('.dc-sheet', 'data-variant');
    return { text, visible, texts, attr, boardIds, noticeTitle, noticeDetail, menuItems, menuOf, openSizes, pick, sheetVariant };
  };

  /** Add a size from the picker and wait for its board. */
  const addSize = async (p, h, board, label, expectBoard, tag) => {
    await h.openSizes(p, board);
    await p.click('.dc-popup [role="menuitem"]', { text: 'Add size' });
    await p.waitFor('return !!doc.querySelector(".dc-size-choice")', 'the size picker');
    await h.pick(label);
    await p.click('.dc-sheet .oc-sdk-btn', { text: 'Add size' });
    await checkSoon(async () => (await h.boardIds()).includes(expectBoard), `${tag}: ${label} is added (${JSON.stringify(await h.boardIds())})`, 6000);
    await p.settle(500);
  };

  // ------------------------------------------------------------------ the full-screen page
  for (const theme of ['dark', 'light']) {
    const tag = `page-1400-${theme}-sizes`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme, label: tag, storage: { 'arrange-hint': true } });
    const h = helpersFor(p);
    await openCoffee(p, 6);

    // 1. the menu
    await p.click('.dc-label-menu[aria-label^="Actions for screen"]');
    await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem]")', 'the board menu');
    check((await h.menuItems()).some((one) => one.startsWith('Sizes')), `${tag}: the board menu has Sizes… (${JSON.stringify(await h.menuItems())})`);
    await p.click('.dc-popup [role="menuitem"]', { text: 'Sizes…' });
    await p.waitFor('return [...doc.querySelectorAll(".dc-popup [role=menuitem]")].some((n) => n.textContent.includes("Add size"))', 'the sizes menu');
    const items = await h.menuItems();
    for (const want of ['Add size', 'Change size', 'Rename size', 'Remove size', 'Set as thumbnail']) check(items.some((one) => one.startsWith(want)), `${tag}: the sizes menu has ${want} (${JSON.stringify(items)})`);
    check(!items.some((one) => one.startsWith('Save as a size')), `${tag}: a fixed size has no Save as a size`);
    await p.shot(`${tag}-1-menu`);

    // 2. the picker
    await p.click('.dc-popup [role="menuitem"]', { text: 'Add size' });
    await p.waitFor('return !!doc.querySelector(".dc-size-choice")', 'the size picker');
    check((await h.texts('.dc-size-group-title')).join('|').startsWith('Screens'), `${tag}: the picker has groups (${JSON.stringify(await h.texts('.dc-size-group-title'))})`);
    check(await p.guest('return doc.querySelector(".dc-sheet .oc-sdk-btn[data-emphasis=primary]")?.disabled === true'), `${tag}: Add size is off until a size is chosen`);
    check((await h.attr('.dc-sheet .oc-sdk-btn[data-emphasis="primary"]', 'title')) === 'Choose a size first.', `${tag}: and says what is missing`);
    check((await p.guest('return doc.querySelector(".dc-size-choice[data-off=true] .dc-size-choice-off")?.textContent ?? null')) !== null, `${tag}: a size the screen has already is off with its reason`);
    await p.shot(`${tag}-2a-picker`);
    await h.pick('Responsive');
    await p.shot(`${tag}-2b-picked`);
    await p.click('.dc-sheet .oc-sdk-btn', { text: 'Add size' });
    await checkSoon(async () => (await h.boardIds()).includes('home@responsive') || (await h.boardIds()).some((one) => one.startsWith('home@') && one !== 'home@laptop' && one !== 'home@phone'), `${tag}: a Responsive board is added (${JSON.stringify(await h.boardIds())})`, 6000);
    await p.settle(700);
    const responsive = (await h.boardIds()).find((one) => one.startsWith('home@') && one !== 'home@laptop' && one !== 'home@phone');
    check((await h.noticeTitle()).length > 0, `${tag}: a notice says it (${await h.noticeTitle()})`);
    check((await h.text(`.dc-label-dims[data-board="${responsive}"]`))?.includes('wide') === true, `${tag}: the header says how wide it is (${await h.text(`.dc-label-dims[data-board="${responsive}"]`)})`);
    await p.shot(`${tag}-2c-responsive`);

    // 3. the width handle
    const handle = `.dc-width-handle[data-key="a:${responsive}"]`;
    await checkSoon(async () => await h.visible(handle), `${tag}: the responsive board has a width handle`, 4000);
    check((await h.attr(handle, 'role')) === 'slider', `${tag}: it is a slider`);
    check((await h.attr(handle, 'aria-valuemin')) === '320' && (await h.attr(handle, 'aria-valuemax')) === '1920', `${tag}: it says its range, 320 to 1,920`);
    const startWidth = Number(await h.attr(handle, 'aria-valuenow'));
    // A drag of the handle with the mouse: no hover outline or tag over the boards while the button is held. Boxes read without
    // `p.rect`, whose scrollIntoView would scroll the wall's clipped stage.
    const boxOf = (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }`);
    const shownHovers = () => p.guest('return [...doc.querySelectorAll(".dc-hover")].filter((n) => !n.hidden).length');
    const boardBox = await boxOf(`.dc-board[data-board="${responsive}"]`);
    if (boardBox !== null) {
      for (const [fx, fy] of [[0.3, 0.3], [0.5, 0.5], [0.4, 0.2]]) {
        await p.move(boardBox.x + boardBox.w * fx, boardBox.y + boardBox.h * fy);
        await p.settle(250);
        if ((await shownHovers()) > 0) break;
      }
    }
    const hoverBefore = await shownHovers();
    // Pressed where the handle has stopped (the saved width is still being drawn a moment after the pause).
    let grip = await boxOf(handle);
    for (let tries = 0; tries < 10; tries += 1) {
      await p.settle(150);
      const again = await boxOf(handle);
      if (again && grip && Math.abs(again.x - grip.x) < 0.5 && Math.abs(again.y - grip.y) < 0.5) break;
      grip = again;
    }
    // The grip straddles the board's edge: pressed on its inner half, over the board, which must not start a board move.
    const gx = grip.x + grip.w * 0.3;
    const gy = grip.y + grip.h / 2;
    const widthBefore = await h.attr(handle, 'aria-valuenow');
    // A press the handle refuses (its board still being placed after it was added): let go and press again.
    for (let tries = 0; tries < 6; tries += 1) {
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: gx, y: gy });
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: gx, y: gy, button: 'left', buttons: 1, clickCount: 1 });
      await p.settle(60);
      if ((await h.attr(handle, 'data-live')) === 'true') break;
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: gx, y: gy, button: 'left', buttons: 0, clickCount: 1 });
      await p.settle(500);
    }
    for (let step = 1; step <= 4; step += 1) {
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: gx - step * 15, y: gy + step * 4, button: 'left', buttons: 1 });
      await p.settle(80);
    }
    await p.settle(250);
    check((await h.attr(handle, 'data-live')) === 'true', `${tag}: the width handle is being dragged (${await h.attr(handle, 'data-live')})`);
    const hoverDuring = await shownHovers();
    check(hoverDuring === 0, `${tag}: while the width is dragged no hover outline shows over the boards (${hoverDuring} shown, ${hoverBefore} before the press)`);
    await p.shot(`${tag}-3a2-dragging`);
    // Escape drops the drag, so the release saves nothing and the board keeps the width the steps below expect.
    await p.key('Escape', { focus: handle });
    await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: gx - 60, y: gy + 16, button: 'left', buttons: 0, clickCount: 1 });
    await p.settle(400);
    check((await h.attr(handle, 'aria-valuenow')) === widthBefore, `${tag}: Escape dropped the drag (${widthBefore} to ${await h.attr(handle, 'aria-valuenow')})`);

    await p.guest(`doc.querySelector(${q(handle)}).focus(); return true`);
    await p.key('ArrowLeft', { focus: handle });
    check(Number(await h.attr(handle, 'aria-valuenow')) === startWidth - 12, `${tag}: an arrow moves it 12 px (${startWidth} to ${await h.attr(handle, 'aria-valuenow')})`);
    await p.key('ArrowLeft', { focus: handle, shift: true });
    check(Number(await h.attr(handle, 'aria-valuenow')) === startWidth - 132, `${tag}: Shift and an arrow moves it 120 px (${await h.attr(handle, 'aria-valuenow')})`);
    check((await h.visible('.dc-width-readout')) === true, `${tag}: a live readout shows the width (${await h.text('.dc-width-readout')})`);
    await p.shot(`${tag}-3a-keys`);
    await p.key('Home', { focus: handle });
    check(Number(await h.attr(handle, 'aria-valuenow')) === 320, `${tag}: Home stops at 320`);
    await p.key('End', { focus: handle });
    check(Number(await h.attr(handle, 'aria-valuenow')) === 1920, `${tag}: End stops at 1,920`);
    await p.key('Escape', { focus: handle });
    check(!(await h.visible('.dc-width-readout')), `${tag}: Escape drops the change`);
    await p.key('ArrowLeft', { focus: handle, shift: true });
    await p.settle(1200);
    check((await h.text(`.dc-label-dims[data-board="${responsive}"]`))?.includes(String(startWidth - 120)) === true || (await h.text(`.dc-label-dims[data-board="${responsive}"]`))?.includes(String(startWidth - 120).replace(/(\d)(\d{3})$/, '$1,$2')) === true, `${tag}: a pause saves the width (${await h.text(`.dc-label-dims[data-board="${responsive}"]`)})`);

    // Save as a size: a name is free to repeat, so a free name goes through
    await h.openSizes(p, responsive);
    check((await h.menuItems()).some((one) => one.startsWith('Save as a size')), `${tag}: a responsive board has Save as a size`);
    await p.click('.dc-popup [role="menuitem"]', { text: 'Save as a size' });
    await p.waitFor('return !!doc.querySelector(".dc-wall-dialog-input")', 'the name dialog');
    check((await p.guest('return doc.querySelector(".dc-wall-dialog-input").value')).endsWith(' wide'), `${tag}: the name starts as the width`);
    await p.shot(`${tag}-3b-save`);
    await p.type('.dc-wall-dialog-input', 'Narrow laptop');
    await p.key('Enter', { focus: '.dc-wall-dialog-input' });
    await checkSoon(async () => (await p.guest('return win.__dcFake.sizes.state("coffee-subscription").map((one) => one.label)')).includes('Narrow laptop'), `${tag}: a free name saves the size`, 6000);
    await p.settle(500);

    // Rename: a taken name stays typed with its sentence; a stale refusal keeps it too; then a free name goes through
    await h.openSizes(p, responsive);
    await p.click('.dc-popup [role="menuitem"]', { text: 'Rename size' });
    await p.waitFor('return !!doc.querySelector(".dc-wall-dialog-input")', 'the rename dialog');
    await p.type('.dc-wall-dialog-input', 'Phone');
    await p.key('Enter', { focus: '.dc-wall-dialog-input' });
    await checkSoon(async () => (await h.visible('.dc-sheet .dc-form-error:not([hidden])')) === true, `${tag}: a taken name is refused with a sentence (${await h.text('.dc-sheet .dc-form-error:not([hidden])')})`, 4000);
    check((await p.guest('return doc.querySelector(".dc-wall-dialog-input").value')) === 'Phone', `${tag}: and the typed name stays`);
    await p.shot(`${tag}-3c-taken`);
    await p.guest('win.__dcFake.sizes.failNext("stale", "The sizes changed while you were working. Nothing was changed."); return true');
    await p.type('.dc-wall-dialog-input', 'Flexible');
    await p.key('Enter', { focus: '.dc-wall-dialog-input' });
    await checkSoon(async () => ((await h.text('.dc-sheet .dc-form-error:not([hidden])')) ?? '').startsWith('The sizes changed'), `${tag}: a stale refusal says so as the service wrote it (${await h.text('.dc-sheet .dc-form-error:not([hidden])')})`, 4000);
    check((await p.guest('return doc.querySelector(".dc-wall-dialog-input").value')) === 'Flexible', `${tag}: and the typed name stays`);
    await p.key('Enter', { focus: '.dc-wall-dialog-input' });
    await checkSoon(async () => (await h.text(`.dc-label-dims[data-board="${responsive}"]`))?.startsWith('Flexible') === true, `${tag}: a free name renames it (${await h.text(`.dc-label-dims[data-board="${responsive}"]`)})`, 6000);

    // 4. a print size
    await addSize(p, h, 'home@laptop', 'A4', 'home@a4', `${tag}-print`);
    await checkSoon(async () => await h.visible('.dc-page-strip'), `${tag}: a print board has a page strip (${await h.text('.dc-page-strip')})`, 6000);
    check(/page/.test((await h.text('.dc-page-strip')) ?? ''), `${tag}: the strip counts the pages (${await h.text('.dc-page-strip')})`);
    await p.shot(`${tag}-4-print`);

    // 5. remove, with Undo
    await h.openSizes(p, 'home@phone');
    await p.click('.dc-popup [role="menuitem"]', { text: 'Remove size' });
    await checkSoon(async () => !(await h.boardIds()).includes('home@phone'), `${tag}: Phone is removed (${JSON.stringify(await h.boardIds())})`, 6000);
    check((await h.noticeDetail()).includes('Removed the size'), `${tag}: a notice says it with the screens that fall back (${await h.noticeDetail()})`);
    check(await p.guest('return [...doc.querySelectorAll(".dc-notices .oc-sdk-btn")].some((n) => n.textContent.trim() === "Undo")'), `${tag}: with Undo`);
    await p.shot(`${tag}-5a-removed`);
    await p.click('.dc-notices .oc-sdk-btn', { text: 'Undo' });
    await checkSoon(async () => (await h.boardIds()).includes('home@phone'), `${tag}: Undo puts it back (${JSON.stringify(await h.boardIds())})`, 6000);

    // The selection toolbar's Size button opens the same menu for one selected board
    const at = await p.guest(`const r = doc.querySelector('.dc-board[data-board="pricing@laptop"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }`);
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y, modifiers: 8 });
    await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', buttons: 1, clickCount: 1, modifiers: 8 });
    await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', buttons: 0, clickCount: 1, modifiers: 8 });
    await p.settle(300);
    const barLabels = await p.guest('return [...doc.querySelectorAll(".dc-arrange-bar:not(.dc-notes-bar) .oc-sdk-btn")].map((n) => n.textContent.trim())');
    check(barLabels.includes('Size'), `${tag}: the toolbar has Size for one selected board (${barLabels.join(', ')})`);
    await p.shot(`${tag}-5a-selected`);
    await p.click('.dc-arrange-bar:not(.dc-notes-bar) .oc-sdk-btn', { text: 'Size' });
    await p.waitFor('return [...doc.querySelectorAll(".dc-popup [role=menuitem]")].some((n) => n.textContent.includes("Add size"))', 'the toolbar sizes menu');
    check(true, `${tag}: and it opens the sizes menu`);
    await p.shot(`${tag}-5b-toolbar`);
    await p.key('Escape');

    // 6. thumbnail
    await h.openSizes(p, 'home@laptop');
    await p.click('.dc-popup [role="menuitem"]', { text: 'Set as thumbnail' });
    await checkSoon(async () => (await h.noticeTitle()).includes('Thumbnail set'), `${tag}: Set as thumbnail says it (${await h.noticeTitle()})`, 6000);
    await h.openSizes(p, 'home@laptop');
    check((await h.menuItems()).some((one) => one.startsWith('Use the default thumbnail')), `${tag}: and the menu now offers the default back`);
    await p.key('Escape');
    await p.close();
  }

  /**
   * Under a finger the controls in a board's label never share a hit area, at any zoom: swept from the floor (5 %) through
   * about 9, 15, 25, 50 and 100 % to 400 %, each control's hit area (its box as its label, its text box and the stage clip it)
   * overlaps no other's, the control is what a press at its centre reaches, every one is 44 px tall, and the ⋯ keeps 44 px
   * across whenever its label has room for it. A tap at the centre of the size and of the ⋯ opens their own menus.
   */
  const labelTargets = async (p, h, tag) => {
    const measure = () =>
      p.guest(`const wall = doc.querySelector('.dc-wall').getBoundingClientRect();
        const cut = (a, b) => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });
        const all = [...doc.querySelectorAll('.dc-label:not([hidden])')].flatMap((lab, li) => {
          const box = lab.getBoundingClientRect();
          const more = lab.querySelector('.dc-label-menu:not([hidden])');
          return [...lab.querySelectorAll('.dc-label-menu:not([hidden]), .dc-label-dims[data-sizes="true"], .dc-label-keep:not([hidden])')].flatMap((n) => {
            const own = n.getBoundingClientRect();
            // The control's own box, as its label and the stage clip it: a box that runs on under another control is a fault.
            const area = cut(cut(own, box), wall);
            const w = area.right - area.left;
            const hgt = area.bottom - area.top;
            if (w < 1 || hgt < 1) return [];
            const x = area.left + w / 2;
            const y = area.top + hgt / 2;
            const at = doc.elementFromPoint(x, y);
            const kind = n === more ? 'more' : n.classList.contains('dc-label-dims') ? 'size' : 'keep';
            return [{ kind, label: li, labelW: Math.round(box.width), area, w: Math.round(w), h: Math.round(hgt), ownH: Math.round(own.height), clipped: own.top < wall.top || own.bottom > wall.bottom || own.left < wall.left || own.right > wall.right, x, y, hit: !!at && n.contains(at), at: String(at?.className ?? '').slice(0, 30) }];
          });
        });
        return all`);
    const zoomText = () => p.guest('return doc.querySelector(".dc-zoom-label")?.textContent.trim() ?? ""');
    const press = async (label, times) => {
      for (let n = 0; n < times; n += 1) {
        const off = await p.guest(`const b = doc.querySelector('button[aria-label="${label}"]'); return !b || b.disabled || b.getAttribute('aria-disabled') === 'true'`);
        // The floor: zoom out stays on there, so stop once the floor's hint shows (it lasts about two seconds).
        if (off || (await p.guest('return doc.querySelector(".dc-floor-hint")?.dataset.shown === "true"'))) break;
        await p.click(`button[aria-label="${label}"]`);
        await p.settle(90);
      }
      await p.settle(400);
    };
    // From 100 % the zoom buttons step by 1.25: 3 presses out is 51 %, 6 is 26 %, 8 is 17 %, 11 is 9 %, and the floor is 5 %.
    const levels = [['5', 'Zoom out', 40], ['9', 'Zoom out', 11], ['15', 'Zoom out', 8], ['25', 'Zoom out', 6], ['50', 'Zoom out', 3], ['100', null, 0], ['400', 'Zoom in', 7]];
    let tapped = false;
    for (const [level, button, times] of levels) {
      await p.click('.dc-zoom-label');
      await p.settle(300);
      if (button !== null) await press(button, times);
      const zoom = await zoomText();
      if (level === '5') {
        // Zoomed out to the floor: a quiet hint says so, as a polite status, and goes by itself.
        const said = () => p.guest('const n = doc.querySelector(".dc-floor-hint"); return n ? [n.dataset.shown, n.getAttribute("role"), n.textContent.trim()].join("|") : null');
        check((await said()) === 'true|status|This is as far out as the wall goes', `${tag}: at ${zoom} the floor hint shows (${await said()})`);
        await checkSoon(async () => (await said())?.startsWith('false|') === true, `${tag}: and goes after about two seconds (${await said()})`, 4000);
      }
      const found = await measure();
      const where = `${tag}: at ${zoom} (about ${level} %)`;
      // Zoomed out the ⋯ is always there (its menu has Sizes too); a size beside it takes whatever room is left, maybe none.
      if (Number(level) <= 25) check(found.some((one) => one.kind === 'more'), `${where} a label shows its ⋯ (${found.map((one) => `${one.kind} ${one.w}`).join(', ')})`);
      const pairs = [];
      for (let a = 0; a < found.length; a += 1) {
        for (let b = a + 1; b < found.length; b += 1) {
          const one = found[a].area;
          const two = found[b].area;
          const w = Math.min(one.right, two.right) - Math.max(one.left, two.left);
          const hgt = Math.min(one.bottom, two.bottom) - Math.max(one.top, two.top);
          if (w > 0.5 && hgt > 0.5) pairs.push(`${found[a].kind}@${found[a].label} over ${found[b].kind}@${found[b].label} by ${Math.round(w)}x${Math.round(hgt)}`);
        }
      }
      check(pairs.length === 0, `${where} no two controls share a hit area (${pairs.join('; ')})`);
      const lost = found.filter((one) => !one.hit);
      check(lost.length === 0, `${where} a press at each control's centre reaches it (${lost.map((one) => `${one.kind}@${one.label} hit ${one.at}`).join('; ')})`);
      const short = found.filter((one) => one.kind !== 'keep' && one.ownH < 44);
      check(short.length === 0, `${where} each is 44 px tall (${found.map((one) => `${one.kind} ${one.w}x${one.ownH}`).join(', ')})`);
      const narrowMore = found.filter((one) => one.kind === 'more' && one.w < 44 && one.labelW >= 52 && !one.clipped);
      check(narrowMore.length === 0, `${where} the ⋯ keeps 44 px across (${narrowMore.map((one) => `${one.w} in ${one.labelW}`).join(', ')})`);
      if (level === '5' || level === '9') await p.shot(`${tag}-label-${level}`);
      // The tight case: at the floor, a tap at the centre of the ⋯ and of the size beside it opens their own menus.
      if (level === '5' || level === '100') {
        const more = found.find((one) => one.kind === 'more');
        const size = found.find((one) => one.kind === 'size' && one.w >= 8 && (more === undefined || one.label === more.label)) ?? found.find((one) => one.kind === 'size' && one.w >= 8);
        for (const [target, want] of [[size, 'Add size'], [more, 'Sizes']]) {
          if (target === undefined) continue;
          await p.tap(target.x, target.y);
          await checkSoon(async () => (await h.menuItems()).some((one) => one.includes(want)), `${where} a tap at the centre of the ${target.kind === 'size' ? 'size' : '⋯'} (${target.w} px across) opens its menu (${JSON.stringify(await h.menuItems())})`, 3000);
          await p.key('Escape');
          await p.settle(300);
          tapped = true;
        }
      }
    }
    check(tapped, `${tag}: the sweep tapped the label controls`);
  };

  // ------------------------------------------------------------------ the rail and a phone
  const small = [
    ['rail', { width: 320, height: 780 }, 'panel', 'dark', 'full'],
    ['rail', { width: 480, height: 780 }, 'panel', 'light', 'full'],
    ['phone', PHONE, 'page', 'dark', 'full'],
  ];
  for (const [kind, size, surface, theme, variant] of small) {
    const tag = `${kind}-${size.width}-${theme}-sizes`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    // The first-run hint is over the top labels until dismissed: these start with it seen, as the page's do.
    const p = await openPage({ ...size, surface, theme, label: tag, storage: { 'arrange-hint': true } });
    const h = helpersFor(p);
    await openCoffee(p, 2);
    await h.openSizes(p, 'home@laptop');
    check(true, `${tag}: the board's ⋯ opens the sizes menu`);
    await p.shot(`${tag}-1-menu`);
    await p.click('.dc-popup [role="menuitem"]', { text: 'Add size' });
    await p.waitFor('return !!doc.querySelector(".dc-size-choice")', 'the size picker');
    check((await h.sheetVariant()) === variant, `${tag}: the picker is a ${variant} sheet on a small screen (${await h.sheetVariant()})`);
    const heights = await p.guest('return [...doc.querySelectorAll(".dc-size-choice")].map((n) => Math.round(n.getBoundingClientRect().height))');
    check(heights.every((one) => one >= 44), `${tag}: every row is at least 44 px (${Math.min(...heights)})`);
    await p.shot(`${tag}-2-picker`);
    await h.pick('Tablet');
    await p.click('.dc-sheet .oc-sdk-btn', { text: 'Add size' });
    await checkSoon(async () => (await h.boardIds()).includes('home@tablet'), `${tag}: Tablet is added (${JSON.stringify(await h.boardIds())})`, 6000);
    check(!(await h.visible('.dc-width-handle')), `${tag}: no width handle here`);
    await p.shot(`${tag}-3-added`);
    if (kind === 'phone') await labelTargets(p, h, tag);
    await p.close();
  }

  // A finger on a rail 320 px wide, dark and light, and on a phone in light (the phone above runs it in dark): the same sweep.
  const coarseRail = { width: 320, height: 780, device: { formFactor: 'tablet', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 0, left: 0 }, keyboard: 0 } };
  for (const [tag, size, surface, theme] of [
    ['rail-320-touch-dark-sizes', coarseRail, 'panel', 'dark'],
    ['rail-320-touch-light-sizes', coarseRail, 'panel', 'light'],
    ['phone-390-touch-light-sizes', PHONE, 'page', 'light'],
  ]) {
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await openPage({ ...size, surface, theme, label: tag, storage: { 'arrange-hint': true } });
    const h = helpersFor(p);
    await openCoffee(p, 2);
    await labelTargets(p, h, tag);
    await p.close();
  }
};
