// The rail on a computer: a whiteboard's minimap and docked drawers, a data page's actions and Present's bar
// (documentation/specs/rail-parity-and-canvas-tools.md, Part R, rows 25 to 28), driven with real clicks and keys at
// 320, 400 and 480 px and the page, dark and light, and checked unchanged on a phone.
// DC_BOARDS_ONLY=<tag regex> limits the variants while iterating.

const BOARD = 'window.frames[0].__dcFake.whiteboards';
const DATA = 'window.frames[0].__dcFake.data';
const OFF = 'Full screen isn’t available in this panel.';
const RAIL = [
  [320, 'dark'],
  [320, 'light'],
  [400, 'light'],
  [480, 'dark'],
];

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.DC_BOARDS_ONLY ? new RegExp(process.env.DC_BOARDS_ONLY) : null;
  const q = (value) => JSON.stringify(value);

  const open = async ({ width, theme, surface, tag, device, ship = 'whiteboard', seed, slug }) => {
    const p = await openPage({ width, height: surface === 'page' ? 900 : 780, surface, theme, label: tag, query: `&ship=${ship}`, storage: { 'library-view:page': 'tiles' }, ...(device ? { device } : {}) });
    await p.host(seed);
    await p.waitFor(`return !!doc.querySelector('[data-slug="${slug}"]')`, `${slug} in the list`);
    await p.click(`[data-slug="${slug}"] button`);
    return p;
  };
  const openBoard = async (p) => {
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false"', 'the board to load');
    await p.settle(600);
  };
  const box = (p, selector) => p.guest(`const n = doc.querySelector(${q(selector)}); if (!n || !n.getClientRects().length) return null; const r = n.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, b: r.bottom, r: r.right }`);
  const map = (p) => p.guest('const m = doc.querySelector(".dc-wb-minimap"); return m && !m.hidden ? { w: m.getBoundingClientRect().width, h: m.getBoundingClientRect().height } : null');
  const overflow = (p, width) => p.guest(`return doc.documentElement.scrollWidth <= ${width}`);
  const barState = (p) => p.guest('return doc.querySelector(".dc-present")?.dataset.bar ?? null');
  const menu = (p) => p.guest('return [...doc.querySelectorAll(".dc-popup:not([data-dc-ghost]) .oc-sdk-option")].map((n) => ({ text: n.querySelector(".oc-sdk-option-label")?.textContent ?? "", off: n.getAttribute("aria-disabled") === "true", words: n.textContent }))');

  /** The bar goes quiet after a while and comes back on a press; `tag` names the surface in the checks. */
  const bar = async (p, tag, width, height, hides) => {
    await p.move(width / 2, 40);
    await p.guest('doc.activeElement?.blur?.(); doc.querySelector(".dc-present").focus({ preventScroll: true }); return true');
    await sleep(2600);
    check((await barState(p)) === (hides ? 'hidden' : 'shown'), `${tag}: the Present bar ${hides ? 'goes quiet' : 'stays'} (${await barState(p)})`);
    await p.shot(`${tag}-present-quiet`);
    await p.move(width / 2 + 30, height / 2);
    await checkSoon(async () => (await barState(p)) === 'shown', `${tag}: a move brings the bar back`);
    await sleep(250);
  };

  /** Full screen in ⋯. This harness allows it, so a host that refuses is played: the rail's entry is off and says why. */
  const fullscreen = async (p, tag) => {
    await p.guest('Object.defineProperty(doc, "fullscreenEnabled", { configurable: true, get: () => false }); return true');
    await p.click('.dc-present [aria-label="More present options"]');
    await p.waitFor('return !!doc.querySelector(".dc-popup[role=menu]")', 'the Present menu');
    const entry = (await menu(p)).find((item) => /full screen/i.test(item.text));
    check(entry?.off === true && entry.words.includes(OFF), `${tag}: Full screen is off and says why (${JSON.stringify(entry)})`);
    await p.shot(`${tag}-present-menu`);
    await p.key('Escape', { focus: '.dc-popup' });
    await p.settle(200);
  };

  // ------------------------------------------------------------ whiteboard, rail and page
  for (const [width, theme] of RAIL) {
    const tag = `rail-${width}-${theme}-boards`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await open({ width, theme, surface: 'panel', tag, seed: `${BOARD}.seed(); ${BOARD}.seedOrganise(); true`, slug: 'align-board' });
    await openBoard(p);

    // The minimap: a map from 400 px, the button below, small when opened.
    const before = await map(p);
    check((before !== null) === width >= 400, `${tag}: the minimap ${width >= 400 ? 'starts open' : 'starts as the button'} (${JSON.stringify(before)})`);
    if (width < 400) {
      await p.click('.dc-wb-minimap-toggle');
      const opened = await map(p);
      check(opened !== null && Math.abs(opened.w - 120) < 1, `${tag}: opened it is 120 px wide (${JSON.stringify(opened)})`);
    }
    await p.shot(`${tag}-1-map`);
    await p.click('.dc-wb-minimap-toggle');
    check((await map(p)) === null, `${tag}: the button hides it`);
    await p.key('M', { code: 'KeyM', ctrl: true, shift: true, focus: '.dc-wb-minimap-toggle' });
    check((await map(p)) !== null, `${tag}: Ctrl+Shift+M shows it again`);

    // Escape works straight after Comments opens: the list loading again does not drop the focus.
    await p.click('.dc-toolbar-compact [aria-label^="Comments"]');
    await p.settle(1200);
    check(await p.guest('return !!doc.querySelector(".dc-wb-frame .dc-dock .dc-sheet-panel")?.contains(doc.activeElement)'), `${tag}: Comments keeps the focus in the drawer`);
    await p.key('Escape');
    await checkSoon(() => p.guest('return doc.querySelector(".dc-wb-frame .dc-dock").hidden'), `${tag}: and Escape closes it at once`);
    await p.settle(600);

    // Comments dock under the board, which stays live above.
    await p.click('.dc-toolbar-compact [aria-label^="Comments"]');
    await p.waitFor('return !!doc.querySelector(".dc-wb-frame .dc-dock .dc-sheet")', 'the Comments drawer docked');
    await p.settle(600);
    const stage = await box(p, '.dc-wb-stage');
    const dock = await box(p, '.dc-wb-frame .dc-dock');
    check(stage !== null && dock !== null && Math.abs(dock.y - stage.b) <= 1 && stage.h > 150 && dock.h > 150, `${tag}: docked under the board (stage ${JSON.stringify(stage)}, dock ${JSON.stringify(dock)})`);
    check(await overflow(p, width), `${tag}: nothing scrolls sideways with the drawer open`);
    await p.shot(`${tag}-2-comments`);
    await p.click('.dc-drawer-toggle');
    await checkSoon(() => p.guest('return doc.querySelector(".dc-wb-frame-main").dataset.drawer === "full" && doc.querySelector(".dc-wb-stage").inert'), `${tag}: full height, and the board under it takes no focus`);
    await p.shot(`${tag}-3-comments-full`);
    await p.click('.dc-drawer-toggle');
    await checkSoon(() => p.guest('return doc.querySelector(".dc-wb-frame-main").dataset.drawer === "part"'), `${tag}: back to half`);

    // Versions takes its place; Escape closes it and the board has its room back.
    await p.click('.dc-toolbar-compact [aria-label="Versions"]');
    await checkSoon(() => p.guest('return doc.querySelectorAll(".dc-wb-frame .dc-dock .dc-sheet:not([data-dc-ghost])").length === 1 && !!doc.querySelector(".dc-wb-frame .dc-dock .dc-versions, .dc-wb-frame .dc-dock .dc-version")'), `${tag}: Versions docks in its place`);
    await p.settle(500);
    await p.shot(`${tag}-4-versions`);
    await p.key('Escape', { focus: '.dc-drawer-grip' });
    await checkSoon(() => p.guest('const main = doc.querySelector(".dc-wb-frame-main"); return !main.dataset.drawer && !doc.querySelector(".dc-wb-stage").inert && doc.querySelector(".dc-wb-frame .dc-dock").hidden'), `${tag}: Escape closes it`);

    // Present: the bar goes quiet, ⋯ has Full screen.
    await p.click('.dc-toolbar-compact [aria-label="More board actions"]');
    await p.click('.dc-popup [role="menuitem"]', { text: 'Present' });
    await p.waitFor('return !!doc.querySelector(".dc-wb-present")', 'the board in Present');
    await p.settle(700);
    await p.shot(`${tag}-5-present`);
    await bar(p, tag, width, 780, true);
    await fullscreen(p, tag);
    await p.click('.dc-present-exit');
  }

  // ------------------------------------------------------------ the page is unchanged: map open, side dock
  for (const theme of ['light', 'dark']) {
    const tag = `page-1400-${theme}-boards`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await open({ width: 1400, theme, surface: 'page', tag, seed: `${BOARD}.seed(); ${BOARD}.seedOrganise(); true`, slug: 'align-board' });
    await openBoard(p);
    const shown = await map(p);
    check(shown !== null && shown.w >= 150, `${tag}: the page's map is as it was (${JSON.stringify(shown)})`);
    await p.click('.dc-wb-bar .oc-sdk-btn', { text: 'Comment' });
    await p.settle(600);
    const stage = await box(p, '.dc-wb-stage');
    const dock = await box(p, '.dc-wb-frame .dc-dock');
    check(stage !== null && dock !== null && dock.x >= stage.r - 1 && !(await box(p, '.dc-drawer-grip')), `${tag}: the page's drawer is still at the side`);
    await p.shot(`${tag}-comments`);
  }

  // ------------------------------------------------------------ a data page's menu and its Present
  for (const [width, theme] of [[320, 'light'], [480, 'dark']]) {
    const tag = `rail-${width}-${theme}-boards-data`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await open({ width, theme, surface: 'panel', tag, ship: 'data', seed: `${DATA}.seed(); true`, slug: 'store-performance' });
    await p.waitFor('return doc.querySelector(".dc-data-view")?.dataset.phase === "ready"', 'the data page');
    await p.settle(900);
    await p.click('.dc-data-bar [aria-label="More actions"]');
    await p.waitFor('return !!doc.querySelector(".dc-popup[role=menu]")', 'the data menu');
    const words = (await menu(p)).map((item) => item.text);
    const wanted = ['Present', 'Show in folder', 'Copy path', ...(width < 360 ? ['Sources'] : [])];
    check(wanted.every((word) => words.some((text) => text.includes(word))), `${tag}: the menu has ${words.join(', ')}`);
    check(width < 360 || (await box(p, '.dc-data-sources-btn')) !== null, `${tag}: Sources is in the bar from 360 px`);
    await p.shot(`${tag}-menu`);
    await p.click('.dc-popup [role="menuitem"]', { text: 'Present' });
    await p.waitFor('return !!doc.querySelector(".dc-dpresent")', 'the data page in Present');
    await p.settle(800);
    await p.shot(`${tag}-present`);
    check(await overflow(p, width), `${tag}: Present scrolls nothing sideways`);
    await bar(p, tag, width, 780, true);
  }

  // ------------------------------------------------------------ a canvas's Present in the rail
  for (const [width, theme] of [[320, 'dark'], [400, 'light']]) {
    const tag = `rail-${width}-${theme}-boards-canvas`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await openPage({ width, height: 780, surface: 'panel', theme, label: tag });
    await p.waitFor('return !!doc.querySelector(\'.dc-row[data-slug="coffee-subscription"]\')', 'the list');
    await p.click('.dc-row[data-slug="coffee-subscription"] .dc-row-main');
    await p.waitFor('return doc.querySelectorAll(\'.dc-board[data-state="ready"]\').length >= 2', 'the wall');
    await p.settle(600);
    if (await box(p, '.dc-rail-present')) await p.click('.dc-rail-present > button:not([aria-haspopup])');
    else {
      await p.click('.dc-toolbar [aria-label="More actions"]');
      await p.click('.dc-popup [role="menuitem"]', { text: 'Present' });
    }
    await p.waitFor('return !!doc.querySelector(".dc-present .dc-board[data-present=current][data-state=ready]")', 'the screen in Present', 20000);
    await p.settle(700);
    await p.shot(`${tag}-present`);
    await bar(p, tag, width, 780, true);
    await fullscreen(p, tag);
  }

  // ------------------------------------------------------------ a phone is as it was
  for (const theme of ['light', 'dark']) {
    const tag = `phone-390-${theme}-boards`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await openPage({ ...PHONE, surface: 'page', theme, label: tag, query: '&ship=whiteboard' });
    await p.host(`${BOARD}.seed(); ${BOARD}.seedOrganise(); true`);
    await p.waitFor('return !!doc.querySelector(\'[data-slug="align-board"]\')', 'the board in the list');
    await p.click('[data-slug="align-board"] button');
    await openBoard(p);
    check((await map(p)) === null && (await box(p, '.dc-wb-minimap-toggle')) === null, `${tag}: no minimap, as before`);
    await p.click('.dc-toolbar-compact [aria-label^="Comments"]');
    await p.waitFor('return !!doc.querySelector(".dc-sheet[data-variant=full]")', 'the phone keeps its full sheet');
    await p.settle(500);
    check(!(await box(p, '.dc-drawer-grip')), `${tag}: no docked drawer`);
    await p.shot(`${tag}-comments`);
    await p.click('.dc-sheet[data-variant=full] .dc-sheet-head .dc-iconbtn');
    await p.settle(500);
    await p.click('.dc-toolbar-compact [aria-label="More board actions"]');
    await p.click('.dc-popup [role="menuitem"]', { text: 'Present' });
    await p.waitFor('return !!doc.querySelector(".dc-wb-present")', 'the board in Present');
    await sleep(2800);
    check((await barState(p)) === 'shown', `${tag}: the phone's bar never hides`);
    await p.shot(`${tag}-present`);
  }
};
