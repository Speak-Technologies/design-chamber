// The rail on a computer does what the full-screen page does (documentation/specs/rail-parity-and-canvas-tools.md, Part R,
// rows 1 to 4, 6, 7, 9, 13, 17), driven with real mouse and keys, on the rail at 320, 400 and 480 px, dark and light:
//  - 12 live screens on a wall of 14 screens, and none newly loaded while the rail can't be seen;
//  - every board where the page has it (a wall with directions too), and a board dragged in the rail is there on the page;
//  - drag, Undo, Shift and box select, nudge, lock, group, Tidy up, a label dragged to reorder, the minimap, the first-run
//    hint, a Play link that moves the camera;
//  - a phone keeps 4 live screens, two columns for directions, and nothing that moves.
// DC_PARITY_ONLY=<tag regex> limits the variants while iterating.

const SLUG = 'coffee-subscription';
const BAR = '.dc-arrange-bar[aria-label="Selected boards"]';
const RAIL = [
  [320, 'dark'],
  [320, 'light'],
  [400, 'light'],
  [480, 'dark'],
];

export const run = async (helpers) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady } = helpers;
  const only = process.env.DC_PARITY_ONLY ? new RegExp(process.env.DC_PARITY_ONLY) : null;
  const q = (value) => JSON.stringify(value);

  const tools = (p) => {
    const box = (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); if (!n || !n.getClientRects().length) return null; const r = n.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }`);
    const board = (id) => box(`.dc-board[data-board="${id}"]`);
    const shown = async (selector) => (await box(selector)) !== null && p.guest(`const n = doc.querySelector(${q(selector)}); return getComputedStyle(n).visibility !== 'hidden'`);
    /** Every board's place on the wall (world px), whatever the camera does. */
    const places = () => p.guest(`return Object.fromEntries([...doc.querySelectorAll('.dc-board[data-board]')].map((n) => [n.dataset.board, n.style.transform]))`);
    const live = () => p.guest('return doc.querySelectorAll(".dc-board[data-state]:not([data-state=idle])").length');
    const sent = () => p.guest('return win.__dcFake.layout.sent()');
    const layoutText = () => p.guest(`return win.__dcFake.layout.text(${q(SLUG)})`);
    const noOverflow = () => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
    const fit = async () => {
      await p.guest('doc.querySelector(".dc-wall").focus()');
      await p.key('!', { code: 'Digit1', shift: true });
      await p.settle(700);
    };
    const centre = (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
    return { box, board, shown, places, live, sent, layoutText, noOverflow, fit, centre };
  };

  const open = async (p, boards = 2) => {
    await listReady(p);
    await thumbsReady(p);
    const card = (await p.guest(`return !!doc.querySelector('.dc-row[data-slug="${SLUG}"]')`)) ? `.dc-row[data-slug="${SLUG}"] .dc-row-main` : `.dc-card[data-slug="${SLUG}"] .dc-card-main`;
    await p.click(card);
    await wallReady(p, boards);
    await p.settle(600);
  };

  // ---------------------------------------------------------------- the page: the places the rail must match
  const page = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label: 'parity-page', storage: { 'arrange-hint': true } });
  await open(page, 6);
  const pageTools = tools(page);
  const pagePlain = await pageTools.places();
  await page.guest(`win.__dcFake.addDirections(${q(SLUG)}, 'home', 3, 3); return true`);
  await page.settle(1500);
  const pageDirections = await pageTools.places();
  await page.close();

  let arrangedText = null;
  let arrangedPlaces = null;

  for (const [width, theme] of RAIL) {
    const tag = `rail-${width}-${theme}-parity`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await openPage({ width, height: 780, surface: 'panel', theme, label: tag });
    const t = tools(p);
    await open(p);

    // Row 17: the first-run hint, inside the rail.
    await checkSoon(() => p.guest('return doc.querySelector(".dc-arrange-hint:not(.dc-floor-hint)")?.dataset.shown === "true"'), `${tag}: the drag hint shows the first time`);
    await p.settle(400);
    const hint = await t.box('.dc-arrange-hint:not(.dc-floor-hint)');
    check(hint !== null && hint.x >= 0 && hint.x + hint.w <= width, `${tag}: the hint is inside the rail (${Math.round(hint?.w ?? 0)} px wide)`);
    check(await p.guest('return win.__dcFake !== undefined'), `${tag}: fake service`);
    const corner = await t.box('.dc-minimap');
    check(hint !== null && (corner === null || hint.y + hint.h <= corner.y || corner.y + corner.h <= hint.y + 0.5), `${tag}: the hint is clear of the minimap`);
    await p.shot(`${tag}-1-hint`);
    check(await p.guest('return !!doc.querySelector(".dc-rail-row-slot .dc-arrange-tidy")'), `${tag}: Tidy up sits beside Layers and Find`);

    // Row 3: the page's own places.
    const places = await t.places();
    check(Object.keys(places).length === 6 && Object.entries(places).every(([id, at]) => pagePlain[id] === at), `${tag}: every board where the page has it`);
    check(await p.guest('return doc.querySelector(".dc-wall")?.dataset.arrange === "edit"'), `${tag}: the wall arranges`);
    check(await t.noOverflow(), `${tag}: no sideways scroll`);

    // Row 9: the minimap. The rule is the wall's width: at a 400 px rail the wall itself is under 400 px.
    const wallWide = (await t.box('.dc-wall')).w;
    if (wallWide < 400) {
      check(!(await t.shown('.dc-minimap-map')) && (await t.shown('.dc-minimap-show')), `${tag}: the minimap starts as the Map button`);
      await p.click('.dc-minimap-show');
      await checkSoon(async () => (await t.box('.dc-minimap-map'))?.w === 122 || (await t.box('.dc-minimap-map'))?.w === 120, `${tag}: it opens 120 px wide`);
      await p.shot(`${tag}-2-map`);
      await p.click('.dc-minimap-hide');
      await checkSoon(async () => !(await t.shown('.dc-minimap-map')) && (await t.shown('.dc-minimap-show')), `${tag}: Hide puts it back to the button`);
    } else {
      check(await t.shown('.dc-minimap-map'), `${tag}: the minimap is open`);
    }

    // Row 4: drag a board, then Undo.
    const start = t.centre(await t.board('pricing@laptop'));
    const before = (await t.places())['pricing@laptop'];
    await p.drag(start.x, start.y, start.x + 30, start.y + 150, { steps: 8 });
    await checkSoon(async () => (await t.sent()) === 1, `${tag}: a drag saves one layout edit`);
    await p.settle(500);
    const moved = (await t.places())['pricing@laptop'];
    check(moved !== before, `${tag}: the board moved on the wall`);
    check(await t.shown(BAR), `${tag}: the selection toolbar shows`);
    const bar = await t.box(BAR);
    check(bar !== null && bar.x >= 0 && bar.x + bar.w <= width, `${tag}: the toolbar is inside the rail (${Math.round(bar?.x ?? -1)} to ${Math.round((bar?.x ?? 0) + (bar?.w ?? 0))})`);
    await p.shot(`${tag}-3-dragged`);
    if (width === 480) {
      arrangedText = await t.layoutText();
      arrangedPlaces = await t.places();
    }
    await p.key('z', { code: 'KeyZ', ctrl: true, focus: '.dc-wall' });
    // The fake's undo writes layout.json back but sends no change event; the service's watcher does.
    await checkSoon(async () => (await t.layoutText()) === null, `${tag}: Ctrl+Z writes the layout back`);
    await p.guest(`win.__dcFake.writeFile(${q(SLUG)}, 'design.json'); return true`);
    await checkSoon(async () => (await t.places())['pricing@laptop'] === before, `${tag}: one Undo puts it back`);
    await p.settle(500);

    // Shift+click two boards, nudge, lock, group.
    await p.key('Escape', { focus: '.dc-wall' });
    const shiftClick = async (id) => {
      const at = t.centre(await t.board(id));
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', buttons: 1, clickCount: 1, modifiers: 8 });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', buttons: 0, clickCount: 1, modifiers: 8 });
      await p.settle(200);
    };
    await shiftClick('home@laptop');
    await shiftClick('pricing@laptop');
    const count = () => p.guest('return doc.querySelectorAll(".dc-board[data-picked=true]").length');
    check((await count()) === 2, `${tag}: Shift+click picks two boards`);
    await p.shot(`${tag}-4-two-picked`);
    let wanted = (await t.sent()) + 1;
    await p.key('ArrowRight', { shift: true, focus: '.dc-wall' });
    await checkSoon(async () => (await t.sent()) === wanted, `${tag}: an arrow key nudges and saves`);
    await p.settle(500);
    wanted += 1;
    await p.key('g', { code: 'KeyG', ctrl: true, focus: '.dc-wall' });
    await checkSoon(async () => (await t.sent()) === wanted, `${tag}: Ctrl+G groups`);
    await p.settle(500);
    wanted += 1;
    await p.key('L', { code: 'KeyL', ctrl: true, shift: true, focus: '.dc-wall' });
    await checkSoon(async () => (await p.guest('return doc.querySelectorAll(".dc-arrange-lock").length')) === 2, `${tag}: Ctrl+Shift+L locks both`);
    await p.settle(500);

    wanted = (await t.sent()) + 1;
    await p.key('L', { code: 'KeyL', ctrl: true, shift: true, focus: '.dc-wall' });
    await checkSoon(async () => (await p.guest('return doc.querySelectorAll(".dc-arrange-lock").length')) === 0, `${tag}: and unlocks them`);
    await p.settle(500);

    // Box select from the empty wall above the boards.
    await p.key('Escape', { focus: '.dc-wall' });
    const wall = await t.box('.dc-wall');
    const all = await p.guest('const list = [...doc.querySelectorAll(".dc-board")].map((n) => n.getBoundingClientRect()); return { x: Math.min(...list.map((r) => r.left)), y: Math.min(...list.map((r) => r.top)) }');
    await p.drag(wall.x + 4, Math.max(wall.y + 4, all.y - 30), wall.x + wall.w - 6, wall.y + wall.h * 0.6, { steps: 8, shift: true });
    check((await count()) >= 2, `${tag}: a Shift box drag on the empty wall picks boards (${await count()})`);
    await p.key('Escape', { focus: '.dc-wall' });

    // Tidy up, from the tools row.
    check(await t.shown('.dc-arrange-tidy'), `${tag}: Tidy up is in the rail`);
    wanted = (await t.sent()) + 1;
    await p.click('.dc-arrange-tidy');
    await checkSoon(async () => (await t.sent()) === wanted, `${tag}: Tidy up saves one edit`);
    await p.settle(800);
    check(await t.noOverflow(), `${tag}: no sideways scroll after arranging`);
    await p.shot(`${tag}-5-tidied`);

    // Row 7: drag Home's label under the last row: the screen moves to the end. (At fit-all only the top row has room for its labels.)
    await t.fit();
    const top = () => p.guest(`return ['home','pricing','checkout'].map((id) => [doc.querySelector('.dc-board[data-board="' + id + '@laptop"]').getBoundingClientRect().top, id]).sort((a, b) => a[0] - b[0]).map((e) => e[1]).join()`);
    const orderBefore = await top();
    const first = orderBefore.split(',')[0];
    const label = await p.guest(`const n = [...doc.querySelectorAll('.dc-label[data-draggable=true]')].find((l) => l.getBoundingClientRect().width > 40 && (l.textContent || '').toLowerCase().includes(${q(first)})); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }`);
    check(label !== null, `${tag}: ${first}'s label can be dragged`);
    if (label !== null) {
      const to = await t.board(`${orderBefore.split(',').at(-1)}@laptop`);
      await p.drag(label.x + 12, label.y + label.h / 2, label.x + 12, to.y + to.h + 6, { steps: 10 });
      await checkSoon(async () => (await top()).split(',').at(-1) === first, `${tag}: dragging the label reorders the screens (${first} goes last)`);
      await p.settle(500);
    }

    // Rows 1 and 2: 14 screens, 12 live; nothing new loads while the rail can't be seen.
    await p.guest(`win.__dcFake.padScreens(${q(SLUG)}, 14); return true`);
    await p.settle(1200);
    await t.fit();
    await checkSoon(async () => (await t.live()) === 12, `${tag}: 12 live screens on a wall of 14 screens (${await t.live()})`);
    await p.shot(`${tag}-6-fourteen`);
    await p.guest(`Object.defineProperty(doc, 'visibilityState', { configurable: true, get: () => 'hidden' }); return true`);
    const liveIds = () => p.guest('return [...doc.querySelectorAll(".dc-board[data-state]:not([data-state=idle])")].map((n) => n.dataset.board).sort().join()');
    const held = await liveIds();
    await p.guest('doc.querySelector(".dc-wall").focus()');
    for (let step = 0; step < 6; step += 1) await p.wheel(wall.x + wall.w / 2, wall.y + wall.h / 2, 0, 400, { ctrl: false });
    for (let step = 0; step < 3; step += 1) await p.wheel(wall.x + wall.w / 2, wall.y + wall.h / 2, 0, -200, { ctrl: true });
    await p.settle(600);
    check((await liveIds()) === held, `${tag}: hidden, it keeps what it had and loads nothing new`);
    await p.guest(`delete doc.visibilityState; doc.dispatchEvent(new win.Event('visibilitychange')); return true`);
    await checkSoon(async () => (await liveIds()) !== held, `${tag}: seen again, it catches up`);
    await p.close();
  }

  // ---------------------------------------------------------------- a board dragged in the rail is there on the page
  if (arrangedText !== null) {
    const tag = 'page-1400-dark-parity-arranged';
    console.log(tag);
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label: tag, storage: { 'arrange-hint': true } });
    await p.guest(`win.__dcFake.layout.set(${q(SLUG)}, ${q(arrangedText)}); return true`);
    await open(p, 6);
    const places = await tools(p).places();
    check(Object.entries(arrangedPlaces).every(([id, at]) => places[id] === at), `${tag}: the page shows every board where the rail left it`);
    await p.shot(tag);
    await p.close();
  }

  // ---------------------------------------------------------------- directions, and a Play link
  for (const [width, theme] of [[320, 'light'], [480, 'dark']]) {
    const tag = `rail-${width}-${theme}-parity-play`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const html = '<!doctype html><html><body style="margin:0;font:32px sans-serif"><a data-dc-goto="checkout" style="display:block;height:100vh;padding:40px">Go to checkout</a></body></html>';
    const p = await openPage({ width, height: 780, surface: 'panel', theme, label: tag, storage: { 'arrange-hint': true }, routes: { 'GET /designs/:slug/render/chunk': { body: html } } });
    const t = tools(p);
    await open(p);
    await p.click('.dc-toolbar-compact [role=tab], .dc-toolbar-compact button', { text: 'Play' });
    await p.settle(900);
    await t.fit();
    const camera = () => p.guest('return doc.querySelector(".dc-wall-world")?.style.transform ?? null');
    const at = await camera();
    const home = await t.board('home@laptop');
    await p.clickAt(home.x + home.w / 2, home.y + home.h / 2);
    await checkSoon(async () => (await camera()) !== at, `${tag}: a Play link moves the camera to the screen`);
    await p.settle(900);
    const target = await t.board('checkout@laptop');
    const wall = await t.box('.dc-wall');
    check(Math.abs(t.centre(target).x - t.centre(wall).x) < 4, `${tag}: Checkout is centred`);
    await p.shot(tag);
    await p.close();

    const dtag = `rail-${width}-${theme}-parity-directions`;
    console.log(dtag);
    const d = await openPage({ width, height: 780, surface: 'panel', theme, label: dtag, storage: { 'arrange-hint': true } });
    await open(d);
    await d.guest(`win.__dcFake.addDirections(${q(SLUG)}, 'home', 3, 3); return true`);
    await d.settle(1500);
    const dt = tools(d);
    await dt.fit();
    const places = await dt.places();
    check(Object.entries(pageDirections).every(([id, place]) => places[id] === place), `${dtag}: a row of directions lies as on the page`);
    check(await dt.noOverflow(), `${dtag}: no sideways scroll`);
    await d.shot(dtag);
    await d.close();
  }

  // ---------------------------------------------------------------- a phone is as it was
  for (const theme of ['dark', 'light']) {
    const tag = `phone-390-${theme}-parity`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await openPage({ ...PHONE, surface: 'page', theme, label: tag });
    const t = tools(p);
    await open(p);
    await p.guest(`win.__dcFake.addDirections(${q(SLUG)}, 'home', 3, 3); win.__dcFake.padScreens(${q(SLUG)}, 14); return true`);
    await p.settle(2000);
    const places = await t.places();
    check(Object.entries(pageDirections).some(([id, place]) => places[id] !== undefined && places[id] !== place), `${tag}: a phone still folds the directions`);
    check((await t.live()) <= 4, `${tag}: at most 4 live screens (${await t.live()})`);
    check(!(await p.guest('return doc.querySelector(".dc-wall")?.dataset.arrange === "edit"')), `${tag}: nothing arranges`);
    check(!(await t.shown('.dc-arrange-tidy')) && !(await t.shown('.dc-arrange-hint')), `${tag}: no Tidy up and no drag hint`);
    check(!(await t.shown('.dc-minimap-map')) && !(await t.shown('.dc-minimap-show')), `${tag}: no minimap under 400 px`);
    check((await p.guest('return doc.querySelectorAll(".dc-label[data-draggable=true]").length')) === 0, `${tag}: no label drags`);
    await p.shot(tag);
    await p.close();
  }
};
