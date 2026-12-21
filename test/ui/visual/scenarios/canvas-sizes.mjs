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
    const p = await openPage({ ...size, surface, theme, label: tag });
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
    await p.close();
  }
};
