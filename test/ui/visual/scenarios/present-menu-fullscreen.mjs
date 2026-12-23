// Present's ⋯ menu in real full screen (only the full-screen element is painted): the menu is on top of the stage, keeps
// its keys and its wheel, and Escape closes it and leaves Present running. Canvas on the rail and the page, and a
// whiteboard on the rail.

const BOARD = 'window.frames[0].__dcFake.whiteboards';
const POPUP = '.dc-popup[role="menu"]:not([data-dc-ghost])';

export const run = async ({ openPage, check, checkSoon, listReady, thumbsReady, wallReady }) => {
  const menuFacts = (p) =>
    p.guest(`const m = doc.querySelector('${POPUP}'); if (!m) return null; const r = m.getBoundingClientRect(); const hit = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 10 }); m.dispatchEvent(wheel); return { inFull: !!doc.fullscreenElement?.contains(m), onTop: m.contains(hit), scrolls: !wheel.defaultPrevented, rows: m.querySelectorAll('.oc-sdk-option').length, active: m.getAttribute('aria-activedescendant') }`);
  const more = '.dc-present [aria-label="More present options"]';

  const inFullscreen = async (p, tag) => {
    await p.click(more);
    await p.click(`${POPUP} [role^="menuitem"]`, { text: 'Full screen' });
    await checkSoon(() => p.guest('return doc.fullscreenElement !== null'), `${tag}: Full screen takes the stage`);
    await p.settle(600);
    await p.click(more);
    await p.waitFor(`return !!doc.querySelector('${POPUP}')`, 'the menu in full screen');
    await p.settle(300);
    const facts = await menuFacts(p);
    check(facts?.inFull === true && facts.onTop === true, `${tag}: the menu is on top in full screen (${JSON.stringify(facts)})`);
    check(facts?.scrolls === true, `${tag}: the menu keeps its wheel`);
    await p.shot(`${tag}-menu`);
    await p.key('ArrowDown');
    const next = await menuFacts(p);
    check(next !== null && (next.rows < 2 || next.active !== facts.active), `${tag}: the arrows move in the menu (${facts?.active}, then ${next?.active})`);
    await p.key('Escape', { focus: POPUP });
    await p.settle(300);
    check(await p.guest(`return !doc.querySelector('${POPUP}') && !!doc.querySelector('.dc-present')`), `${tag}: Escape closes the menu only`);
    await p.click(more);
    await p.click(`${POPUP} [role^="menuitem"]`, { text: 'Leave full screen' });
    await checkSoon(() => p.guest('return doc.fullscreenElement === null'), `${tag}: and it leaves full screen`);
  };

  for (const [surface, width, theme] of [['panel', 480, 'dark'], ['page', 1400, 'light']]) {
    const tag = `${surface}-${width}-${theme}-present-menu-full`;
    console.log(tag);
    const p = await openPage({ width, height: surface === 'page' ? 900 : 780, surface, theme, label: tag });
    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p);
    await thumbsReady(p);
    await p.click(surface === 'page' ? '.dc-card[data-slug="coffee-subscription"] .dc-card-main' : '.dc-row[data-slug="coffee-subscription"] .dc-row-main');
    await wallReady(p, surface === 'page' ? 6 : 1);
    await p.settle(400);
    await p.click(surface === 'page' ? '.dc-present-entry .oc-sdk-btn' : '.dc-toolbar-tools .dc-present-entry');
    await p.waitFor('return !!doc.querySelector(".dc-present .dc-board[data-present=current][data-state=ready]")', 'the stage to load', 20000);
    await p.settle(400);
    await inFullscreen(p, tag);
  }

  const tag = 'panel-320-light-present-menu-full-board';
  console.log(tag);
  const p = await openPage({ width: 320, height: 780, surface: 'panel', theme: 'light', label: tag, query: '&ship=whiteboard' });
  await p.host(`${BOARD}.seed(); ${BOARD}.seedOrganise(); true`);
  await p.waitFor('return !!doc.querySelector(\'[data-slug="align-board"]\')', 'the board in the list');
  await p.click('[data-slug="align-board"] button');
  await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false"', 'the board to load');
  await p.settle(600);
  await p.click('.dc-toolbar-compact [aria-label="More board actions"]');
  await p.click(`${POPUP} [role="menuitem"]`, { text: 'Present' });
  await p.waitFor('return !!doc.querySelector(".dc-wb-present")', 'the board in Present');
  await p.settle(600);
  await inFullscreen(p, tag);
};
