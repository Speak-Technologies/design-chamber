// The rail on a computer has the page's header and drawers (documentation/specs/rail-parity-and-canvas-tools.md, Part R, rows
// 5, 8, 10 to 12, 14 to 16, 18 and 20), driven with real clicks and keys at 320, 400 and 480 px, dark and light, and checked
// unchanged on a phone. DC_HEADER_ONLY=<tag regex> limits the variants while iterating.

const SLUG = 'coffee-subscription';
const RAIL = [
  [320, 'dark'],
  [320, 'light'],
  [400, 'light'],
  [480, 'dark'],
];

export const run = async (helpers) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady } = helpers;
  const only = process.env.DC_HEADER_ONLY ? new RegExp(process.env.DC_HEADER_ONLY) : null;
  const q = (value) => JSON.stringify(value);

  const tools = (p) => {
    const box = (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); if (!n || !n.getClientRects().length) return null; const r = n.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, b: r.bottom, r: r.right }`);
    const shown = async (selector) => (await box(selector)) !== null && p.guest(`return getComputedStyle(doc.querySelector(${q(selector)})).visibility !== 'hidden'`);
    const count = (selector) => p.guest(`return doc.querySelectorAll(${q(selector)}).length`);
    const menu = () => p.guest('return [...doc.querySelectorAll(".dc-popup:not([data-dc-ghost]) .oc-sdk-option")].map((n) => ({ text: n.querySelector(".oc-sdk-option-label")?.textContent ?? "", checked: n.getAttribute("aria-checked") }))');
    const pick = (text) => p.click('.dc-popup [role^="menuitem"]', { text });
    const esc = () => p.key('Escape', { focus: '.dc-popup' });
    const noOverflow = () => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth && [...doc.querySelectorAll(".dc-toolbar button")].every((n) => !n.getClientRects().length || (n.getBoundingClientRect().right <= doc.documentElement.clientWidth + 0.5 && n.getBoundingClientRect().left >= -0.5))');
    const focused = () => p.guest('return (doc.activeElement?.getAttribute("aria-label") || doc.activeElement?.textContent || "").trim()');
    return { box, shown, count, menu, pick, esc, noOverflow, focused };
  };

  const open = async (p, boards = 2) => {
    await listReady(p);
    await thumbsReady(p);
    const card = (await p.guest(`return !!doc.querySelector('.dc-row[data-slug="${SLUG}"]')`)) ? `.dc-row[data-slug="${SLUG}"] .dc-row-main` : `.dc-card[data-slug="${SLUG}"] .dc-card-main`;
    await p.click(card);
    await wallReady(p, boards);
    await p.settle(600);
  };

  for (const [width, theme] of RAIL) {
    const tag = `rail-${width}-${theme}-header`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await openPage({ width, height: 780, surface: 'panel', theme, label: tag });
    const t = tools(p);
    await open(p);

    // The first-run tip covers no label and no board.
    await checkSoon(() => p.guest('return doc.querySelector(".dc-arrange-hint:not(.dc-floor-hint)")?.dataset.shown === "true"'), `${tag}: the drag tip shows`);
    await p.settle(500);
    const hint = await t.box('.dc-arrange-hint:not(.dc-floor-hint)');
    const stage = await t.box('.dc-stage');
    check(hint !== null && stage !== null && hint.y >= stage.b - 0.5 && hint.x >= 0 && hint.r <= width, `${tag}: the tip is under the wall, covering nothing`);
    await p.shot(`${tag}-1-opened`);
    await p.click('.dc-arrange-hint:not(.dc-floor-hint) .dc-iconbtn');
    await p.settle(300);

    // The header: what fits where.
    check(await t.noOverflow(), `${tag}: nothing is cut off in the header`);
    check((await t.shown('.dc-rail-export')) === width >= 440, `${tag}: Export is an icon from 440 px`);
    check((await t.shown('.dc-rail-present > [aria-haspopup]')) === width >= 400, `${tag}: Present has its chevron from 400 px`);
    check(await t.shown('.dc-rail-sizes'), `${tag}: the Sizes button`);
    check(await t.shown('.dc-notes-add'), `${tag}: the Add button`);
    const words = await p.guest('return doc.querySelector(".dc-checks-badge")?.dataset.compact');
    check(words === (width >= 400 ? 'false' : 'true'), `${tag}: Checks has words from 400 px (compact ${words})`);

    // Add, by click and by key.
    await p.click('.dc-notes-add');
    const add = (await t.menu()).map((e) => e.text);
    check(['Add note', 'Add sticky', 'Add section', 'Add arrow', 'Add link card'].every((word) => add.some((text) => text.includes(word))), `${tag}: Add offers ${add.join(', ')}`);
    await p.shot(`${tag}-2-add-menu`);
    await t.pick('Add sticky');
    await checkSoon(async () => (await t.count('.dc-note')) >= 1, `${tag}: a sticky is on the wall`);
    await p.key('Escape');
    await p.settle(600);
    const notes = await t.count('.dc-note');
    await p.key('n', { code: 'KeyN', focus: '.dc-wall' });
    await checkSoon(async () => (await t.count('.dc-note')) === notes + 1, `${tag}: N adds a note`);
    await p.key('Escape');
    await p.settle(600);

    // Sizes: the chips, in a menu with ticks.
    const boards = await t.count('.dc-board[data-board]');
    await p.click('.dc-rail-sizes');
    const sizes = await t.menu();
    check(sizes.length >= 2 && sizes.every((e) => e.checked === 'true'), `${tag}: every size is ticked`);
    await p.shot(`${tag}-3-sizes-menu`);
    await t.pick(sizes[1].text);
    await checkSoon(async () => (await t.count('.dc-board[data-board]')) < boards, `${tag}: unticking a size takes its boards away`);
    await p.click('.dc-rail-sizes');
    await t.pick(sizes[1].text);
    await checkSoon(async () => (await t.count('.dc-board[data-board]')) === boards, `${tag}: ticking it brings them back`);

    // Rename on the title, by click and keys.
    const before = await p.guest('return doc.querySelector(".dc-title-btn").textContent');
    await p.click('.dc-title-btn');
    const field = await t.box('.dc-toolbar-compact .dc-title-input');
    check(field !== null && field.w >= width - 40, `${tag}: the field takes the whole header row (${Math.round(field?.w ?? 0)} px)`);
    await p.shot(`${tag}-4-rename`);
    await p.type('.dc-toolbar-compact .dc-title-input', 'Thrown away');
    await p.key('Escape');
    await p.settle(300);
    check((await p.guest('return doc.querySelector(".dc-title-btn").textContent')) === before && (await t.box('.dc-toolbar-compact .dc-title-input')) === null, `${tag}: Escape keeps the old name`);
    await p.click('.dc-title-btn');
    await p.type('.dc-toolbar-compact .dc-title-input', 'Beans by post');
    await p.key('Enter');
    await checkSoon(async () => (await p.guest('return doc.querySelector(".dc-title-btn").textContent')) === 'Beans by post', `${tag}: Enter renames`);
    check((await t.focused()) === 'Beans by post', `${tag}: focus is back on the title`);

    // Present's choices and every page action in ⋯.
    await p.click('.dc-toolbar [aria-label="More actions"]');
    const more = (await t.menu()).map((e) => e.text);
    for (const label of ['Export ZIP', 'References', 'Copy path', 'Add to folder…', 'Show in folder', 'Rename']) check(more.includes(label), `${tag}: ⋯ has ${label}`);
    check(more.some((text) => text.startsWith('Present at')) === width < 400, `${tag}: the Present choices are in ⋯ only under 400 px`);
    await p.shot(`${tag}-5-more`);
    await t.esc();
    if (width >= 400) {
      await p.click('.dc-rail-present > [aria-haspopup]');
      check((await t.menu()).some((e) => e.text.startsWith('Present at')), `${tag}: the chevron offers the sizes`);
      await t.esc();
    }

    // Pins, in Play, with its tick.
    await p.click('.dc-mode button', { text: 'Play' });
    await p.settle(300);
    const pinsRow = async () => {
      await p.click('.dc-toolbar [aria-label="More actions"]');
      return (await t.menu()).find((e) => e.text === 'Pins');
    };
    check((await pinsRow())?.checked === 'false', `${tag}: Pins is in ⋯ while playing`);
    await t.pick('Pins');
    check((await pinsRow())?.checked === 'true', `${tag}: and ticked after a press`);
    await t.pick('Pins');
    await p.click('.dc-mode button', { text: 'Edit' });
    await p.settle(300);

    // An untouched wall fits what a drawer leaves of it, and is as it was when the drawer closes. A zoom of your own stays.
    const scale = () => p.guest('return Number(/scale\\(([\\d.]+)\\)/.exec(doc.querySelector(".dc-wall-world").style.transform)?.[1] ?? 0)');
    const hidden = () => p.guest('const stage = doc.querySelector(".dc-stage").getBoundingClientRect(); return [...doc.querySelectorAll(".dc-board[data-board]")].filter((n) => n.getBoundingClientRect().bottom > stage.bottom + 1).length');
    const fit = async () => {
      await p.guest('doc.querySelector(".dc-wall").focus()');
      await p.key('!', { code: 'Digit1', shift: true });
      await p.settle(600);
    };
    const openDrawer = async () => {
      await p.click('.dc-versions-btn');
      await p.settle(700);
    };
    const closeDrawer = async () => {
      await p.click('.dc-dock .dc-sheet-head .dc-iconbtn');
      await p.settle(700);
    };
    await fit();
    const fitted = await scale();
    await openDrawer();
    check((await hidden()) === 0, `${tag}: an untouched wall fits above an open drawer (${await hidden()} boards cut off)`);
    await closeDrawer();
    check(Math.abs((await scale()) - fitted) < 0.0005, `${tag}: closing it gives the zoom back (${fitted}, then ${await scale()})`);
    await p.click('.dc-toolbar [aria-label="Zoom in"]');
    await p.settle(500);
    const chosen = await scale();
    await openDrawer();
    await closeDrawer();
    check(chosen !== fitted && Math.abs((await scale()) - chosen) < 0.0005, `${tag}: a zoom of your own is kept through a drawer (${chosen}, then ${await scale()})`);
    await fit();

    // The drawer docks under the wall.
    await p.click('.dc-versions-btn');
    await p.settle(700);
    const half = async () => ({ dock: await t.box('.dc-dock'), stage: await t.box('.dc-stage'), main: await t.box('.dc-design-main') });
    let at = await half();
    check(at.dock !== null && at.stage !== null && at.dock.y >= at.stage.b - 0.5 && at.stage.h >= 100 && at.dock.r <= width, `${tag}: Versions is under the wall (${Math.round(at.stage?.h ?? 0)} px of wall, ${Math.round(at.dock?.h ?? 0)} px of drawer)`);
    check(at.dock !== null && at.main !== null && Math.abs(at.dock.h - Math.max(at.main.h / 2, 340)) <= 2, `${tag}: at half height, or what a list needs`);
    check(await t.noOverflow(), `${tag}: no sideways scroll with a drawer open`);
    await p.shot(`${tag}-6-versions-docked`);
    const grip = await t.box('.dc-drawer-grip');
    await p.drag(grip.x + grip.w / 2, grip.y + grip.h / 2, grip.x + grip.w / 2, grip.y - 90, { steps: 8 });
    await p.settle(400);
    const taller = await half();
    check(taller.dock.h > at.dock.h + 60, `${tag}: dragging the bar makes it taller (${Math.round(at.dock.h)} to ${Math.round(taller.dock.h)})`);
    await p.key('ArrowDown', { focus: '.dc-drawer-grip' });
    check((await t.box('.dc-dock')).h < taller.dock.h, `${tag}: the arrow keys move it too`);
    await p.click('.dc-drawer-toggle');
    await p.settle(400);
    at = await half();
    check(Math.abs(at.dock.h - at.main.h) <= 2, `${tag}: one press is full height`);
    await p.shot(`${tag}-7-full`);
    await p.click('.dc-drawer-toggle');
    await p.settle(400);
    check((await t.box('.dc-stage')).h >= 100, `${tag}: and back`);
    await p.click('.dc-dock .dc-sheet-head .dc-iconbtn');
    await p.settle(600);
    check((await t.box('.dc-dock')) === null, `${tag}: closed`);
    check((await t.focused()) === 'Versions', `${tag}: focus is back on Versions (${await t.focused()})`);

    // The list loads again after the drawer opens: the focus stays in it, so Escape works with no other press.
    const inDrawer = () => p.guest('return !!doc.querySelector(".dc-dock .dc-sheet-panel")?.contains(doc.activeElement)');
    for (const [name, button] of [['Comments', '.dc-comments-chip'], ['Versions', '.dc-versions-btn']]) {
      await p.click(button);
      await p.settle(1200);
      check(await inDrawer(), `${tag}: ${name} keeps the focus in the drawer (${await t.focused()})`);
      await p.key('Escape');
      await p.settle(600);
      check((await t.box('.dc-dock')) === null, `${tag}: Escape closes ${name} at once`);
      check(await p.guest(`return doc.activeElement === doc.querySelector(${q(button)})`), `${tag}: and focus is back on its button (${await t.focused()})`);
    }

    for (const [name, press] of [
      ['comments', () => p.click('.dc-comments-chip')],
      ['layers', () => p.click('.dc-layers-button')],
      ['references', async () => { await p.click('.dc-toolbar [aria-label="More actions"]'); await t.pick('References'); }],
    ]) {
      await press();
      await p.settle(800);
      const dock = await t.box('.dc-dock');
      const wall = await t.box('.dc-stage');
      check(dock !== null && wall !== null && dock.y >= wall.b - 0.5 && wall.h >= 100, `${tag}: ${name} docks under the wall`);
      check(await t.noOverflow(), `${tag}: no sideways scroll with ${name} open`);
      await p.shot(`${tag}-8-${name}`);
      await p.click('.dc-dock .dc-sheet-head .dc-iconbtn');
      await p.settle(600);
    }

    // Walls: what the page's tabs do, in Manage.
    await p.guest(`win.__dcFake.walls.seed(${q(SLUG)}, ${q([{ id: 'site', name: 'Site', screens: ['home', 'pricing'] }, { id: 'admin', name: 'Admin', screens: ['checkout'] }])}); win.__dcFake.writeFile(${q(SLUG)}, 'notes.md', 'walls'); return true`);
    await checkSoon(() => t.shown('.dc-wall-select'), `${tag}: two walls`);
    await p.click('.dc-wall-manage');
    await p.settle(500);
    const names = () => p.guest('return [...doc.querySelectorAll(".dc-wall-row-name")].map((n) => n.textContent)');
    check((await names()).join() === 'Site,Admin', `${tag}: Manage lists both`);
    await p.key('ArrowDown', { alt: true, focus: '.dc-wall-row-main[data-wall="site"]' });
    await checkSoon(async () => (await names()).join() === 'Admin,Site', `${tag}: Alt+Down moves a wall`);
    await p.settle(600);
    const from = await t.box('.dc-wall-row-main[data-wall="site"]');
    const to = await t.box('.dc-wall-row-main[data-wall="admin"]');
    await p.drag(from.x + 40, from.y + from.h / 2, to.x + 40, to.y + 4, { steps: 8 });
    await checkSoon(async () => (await names()).join() === 'Site,Admin', `${tag}: a drag reorders`);
    await p.settle(600);
    await p.shot(`${tag}-9-walls`);
    await p.key('F2', { focus: '.dc-wall-row-main[data-wall="admin"]' });
    await checkSoon(() => t.shown('.dc-wall-dialog-input'), `${tag}: F2 renames`);
    await p.key('Escape');
    await p.settle(500);
    check(await t.shown('.dc-wall-list'), `${tag}: Escape leaves the name dialog only`);
    await p.key('Escape');
    await p.settle(500);

    // Keep this one: by the label's width.
    await p.guest(`win.__dcFake.addDirections(${q(SLUG)}, 'home', 3, 3); return true`);
    await p.settle(1500);
    const keep = () => p.guest('return [...doc.querySelectorAll(".dc-label[data-direction=true]")].filter((n) => !n.hidden).map((n) => ({ w: parseFloat(n.style.width), button: !n.querySelector(".dc-label-keep").hidden, menu: !n.querySelector(".dc-label-menu").hidden }))');
    const right = (labels) => labels.length > 0 && labels.every((l) => l.button === l.w >= 200 && l.menu !== l.button);
    check(right(await keep()), `${tag}: zoomed out, Keep is in ⋯ (${JSON.stringify((await keep())[0])})`);
    for (let step = 0; step < 6; step += 1) await p.click('.dc-toolbar [aria-label="Zoom in"]');
    await p.settle(800);
    const near = await keep();
    check(right(near) && near.some((l) => l.button), `${tag}: with room it is a button`);
    await p.shot(`${tag}-10-keep`);
    await p.close();
  }

  // A short rail: the drawer opens at full height.
  if (!only || only.test('rail-320-dark-short-header')) {
    const tag = 'rail-320-dark-short-header';
    console.log(tag);
    const p = await openPage({ width: 320, height: 400, surface: 'panel', theme: 'dark', label: tag, storage: { 'arrange-hint': true } });
    const t = tools(p);
    await open(p);
    await p.click('.dc-comments-chip');
    await p.settle(800);
    const dock = await t.box('.dc-dock');
    const main = await t.box('.dc-design-main');
    check(dock !== null && Math.abs(dock.h - main.h) <= 2, `${tag}: full height`);
    await p.shot(`${tag}-1`);
    await p.close();
  }

  // A phone keeps what it had.
  if (!only || only.test('phone-header')) {
    for (const theme of ['dark', 'light']) {
      const tag = `phone-390-${theme}-header`;
      console.log(tag);
      const p = await openPage({ ...PHONE, surface: 'panel', theme, label: tag });
      const t = tools(p);
      await open(p);
      for (const selector of ['.dc-rail-sizes', '.dc-notes-add', '.dc-rail-export', '.dc-title-btn', '.dc-rail-present']) check((await t.count(selector)) === 0, `${tag}: no ${selector}`);
      check((await p.guest('return doc.querySelector(".dc-design").dataset.docks ?? null')) === null, `${tag}: drawers are not docked`);
      await p.shot(`${tag}-1`);
      await p.close();
    }
  }

  // A tablet's keyboard leaves the rail short while a message is being typed: the drawer stays under the field, and
  // without a field in use a short rail still takes the whole height.
  for (const [width, theme] of [[320, 'light'], [480, 'dark']]) {
    const tag = `tablet-${width}-${theme}-header-keyboard`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await openPage({ width, height: 780, surface: 'panel', theme, label: tag, device: { formFactor: 'tablet', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 0, left: 0 }, keyboard: 0 } });
    await listReady(p);
    await thumbsReady(p);
    await p.click(`.dc-row[data-slug="${SLUG}"] .dc-row-main`);
    await wallReady(p, 2);
    await p.settle(600);
    const drawer = () => p.guest('return doc.querySelector(".dc-design-main").dataset.drawer ?? null');
    await p.click('.dc-comments-chip');
    await p.settle(800);
    check((await drawer()) === 'part', `${tag}: Comments opens at half height`);
    await p.openAsk();
    await p.type('.dc-ask-input', 'Make the headline shorter');
    await p.host("document.getElementById('g').style.height = '380px'");
    await p.settle(900);
    const at = await p.guest('const n = doc.querySelector(".dc-ask-input"); const r = n.getBoundingClientRect(); const s = doc.querySelector(".dc-ask .dc-ask-foot button")?.getBoundingClientRect(); return { focus: doc.activeElement === n, words: n.value, inert: doc.querySelector(".dc-wall-col").inert, onTop: doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === n, send: !!s && !!doc.elementFromPoint(s.left + s.width / 2, s.top + s.height / 2)?.closest(".dc-ask") }');
    check(at.focus && at.words === 'Make the headline shorter', `${tag}: the field keeps the focus and the words (${JSON.stringify(at)})`);
    check((await drawer()) === 'part' && !at.inert && at.onTop && at.send, `${tag}: the drawer stays below the message box`);
    await p.shot(`${tag}-1-typing`);
    const dockHeight = () => p.guest('return Math.round(doc.querySelector(".dc-design-main .dc-dock").getBoundingClientRect().height)');
    const squeezed = await dockHeight();
    await p.key('Tab', { shift: true, focus: '.dc-dock .dc-sheet-head .dc-iconbtn' });
    await p.settle(500);
    check((await dockHeight()) > squeezed, `${tag}: moving into the drawer by keyboard gives it its room back`);
    await p.openAsk();
    await p.settle(500);
    await p.host("document.getElementById('g').style.height = ''");
    await p.settle(900);
    check((await drawer()) === 'part', `${tag}: the keyboard gone, it is at half height again`);
    await p.click('.dc-drawer-toggle');
    await p.settle(500);
    check((await drawer()) === 'full', `${tag}: the Full height button still works`);
    await p.click('.dc-dock .dc-sheet-head .dc-iconbtn');
    await p.settle(600);
    await p.host("document.getElementById('g').style.height = '380px'");
    await p.settle(600);
    await p.click('.dc-comments-chip');
    await p.settle(800);
    check((await drawer()) === 'full', `${tag}: with no field in use, a short rail opens it full height`);
    await p.close();

    // A form field inside the design (Play) brings the keyboard up too: the frame has the focus, and is not covered.
    const playTag = `tablet-${width}-${theme}-header-keyboard-play`;
    const play = await openPage({ width, height: 780, surface: 'panel', theme, label: playTag, device: { formFactor: 'tablet', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 0, left: 0 }, keyboard: 0 } });
    await listReady(play);
    await thumbsReady(play);
    await play.click(`.dc-row[data-slug="${SLUG}"] .dc-row-main`);
    await wallReady(play, 2);
    await play.click('.dc-mode button', { text: 'Play' });
    await play.settle(400);
    await play.click('.dc-comments-chip');
    await play.settle(800);
    const onBoard = await play.guest('const r = doc.querySelector(\'.dc-board[data-board="home@laptop"] iframe\').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }');
    await play.clickAt(onBoard.x, onBoard.y);
    await play.settle(400);
    check((await play.guest('return doc.activeElement?.tagName')) === 'IFRAME', `${playTag}: the design has the focus`);
    // The wall keeps its height while the keyboard is up (the field can be anywhere in the design), the drawer pays for it.
    const sizes = () => play.guest('return { room: doc.querySelector(".dc-design-main").clientHeight, wall: doc.querySelector(".dc-wall-col").offsetHeight, stage: doc.querySelector(".dc-stage").offsetHeight, drawer: doc.querySelector(".dc-design-main > .dc-dock").offsetHeight }');
    const before = await sizes();
    await play.host("document.getElementById('g').style.height = '620px'");
    await play.settle(900);
    const some = await sizes();
    check(Math.abs(some.stage - before.stage) <= 2 && some.drawer < before.drawer, `${playTag}: a keyboard takes from the drawer, not the wall (${JSON.stringify(before)} then ${JSON.stringify(some)})`);
    await play.host("document.getElementById('g').style.height = '380px'");
    await play.settle(900);
    const most = await sizes();
    check(most.wall >= Math.min(before.wall, most.room) - 2, `${playTag}: a taller keyboard folds the drawer away (${JSON.stringify(most)})`);
    const shrunk = await play.guest('return { drawer: doc.querySelector(".dc-design-main").dataset.drawer, inert: doc.querySelector(".dc-wall-col").inert, focus: doc.activeElement?.tagName }');
    check(shrunk.drawer === 'part' && !shrunk.inert && shrunk.focus === 'IFRAME', `${playTag}: the keyboard up, the drawer stays below the design (${JSON.stringify(shrunk)})`);
    await play.shot(`${playTag}-1`);
    await play.host("document.getElementById('g').style.height = '780px'");
    await play.settle(900);
    const after = await sizes();
    check(Math.abs(after.drawer - before.drawer) <= 2, `${playTag}: the keyboard gone, the drawer is back (${JSON.stringify(after)})`);
    // At full height the drawer covers the wall's Ask button: the bar's own drops to half and opens the box.
    await play.click('.dc-drawer-toggle');
    await play.settle(500);
    await play.click('.dc-drawer-bar button', { text: 'Ask' });
    await play.settle(800);
    const asked = await play.guest('const n = doc.querySelector(".dc-ask:not([data-dc-ghost]):not([hidden]) .dc-ask-input"); const r = n?.getBoundingClientRect(); return { drawer: doc.querySelector(".dc-design-main").dataset.drawer, seen: !!r && doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === n, bar: doc.querySelector(".dc-drawer-bar .oc-sdk-btn:not(.dc-drawer-toggle)")?.getClientRects().length ?? 0 }');
    check(asked.drawer === 'part' && asked.seen && asked.bar === 0, `${playTag}: Ask on a full drawer's bar opens the box at half height (${JSON.stringify(asked)})`);
    // The "Show links" note: clear of the Ask button beside a drawer. This design has links, so the note is put up by hand.
    await play.click('.dc-ask:not([data-dc-ghost]) .dc-ask-close');
    await play.settle(400);
    await play.guest('const n = doc.querySelector(".dc-links-status"); n.textContent = "No links on this wall yet. Pick a part and choose Link to\u2026 to add one."; n.hidden = false; return true');
    await play.settle(900);
    const note = await play.guest('const n = doc.querySelector(".dc-links-status:not([hidden])"); if (!n) return null; const a = n.getBoundingClientRect(); const hits = [...doc.querySelectorAll(".dc-ask-launch, .dc-minimap-show")].filter((b) => b.getClientRects().length).filter((b) => { const r = b.getBoundingClientRect(); return r.left < a.right && a.left < r.right && r.top < a.bottom && a.top < r.bottom; }).length; return { hits, text: n.textContent.slice(0, 20) }');
    check(note !== null && note.hits === 0, `${playTag}: the links note is clear of Ask and Map (${JSON.stringify(note)})`);
    await play.shot(`${playTag}-2-links`);
    await play.close();
  }
};
