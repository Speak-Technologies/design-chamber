// A design system in the rail on a computer has what its full-screen page has (documentation/specs/rail-parity-and-canvas-tools.md,
// Part R, rows 22 to 24), driven with real clicks and keys at 320, 400 and 480 px, dark and light: the section docks under the
// board with its values editable, Save and Undo, rename, the Ready badge, Assets, re-sync, Reveal and the screens wall.
// A phone is unchanged. DC_SYSEDIT_ONLY=<tag regex> limits the variants while iterating.

const RAIL = [
  [320, 'dark'],
  [400, 'light'],
  [480, 'dark'],
];

export const run = async (h) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady } = h;
  const only = process.env.DC_SYSEDIT_ONLY ? new RegExp(process.env.DC_SYSEDIT_ONLY) : null;
  const q = (value) => JSON.stringify(value);
  const count = (p, selector) => p.guest(`return doc.querySelectorAll(${q(selector)}).length`);
  const text = (p, selector) => p.guest(`return (doc.querySelector(${q(selector)})?.textContent ?? '').replace(/\\s+/g, ' ').trim()`);
  const box = (p, selector) => p.guest(`const n = doc.querySelector(${q(selector)}); if (!n || !n.getClientRects().length) return null; const r = n.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, b: r.bottom, r: r.right }`);
  const noOverflow = (p) => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
  const ROW = (section) => `.dc-syspg-row[data-focus-key="row:${section}"]`;
  const menu = (p) => p.guest('return [...doc.querySelectorAll(".dc-popup:not([data-dc-ghost]) .oc-sdk-option-label")].map((n) => n.textContent)');
  const openSystem = async (p, id, tag) => {
    if ((await count(p, '.dc-sys[data-id]')) === 0) await p.click('.dc-rail-head .dc-iconbtn[aria-label="Design systems"]');
    await checkSoon(async () => (await count(p, '.dc-sys[data-id]')) >= 5, `${tag}: the list is up`);
    await p.click(`.dc-sys[data-id="${id}"] .dc-sys-main`);
    await checkSoon(() => p.guest('return !!doc.querySelector(".dc-syspg[data-state=\\"ready\\"]")'), `${tag}: ${id} loads`);
    await p.settle(600);
  };
  const back = async (p) => {
    await p.click('.dc-syspg-head .dc-iconbtn[aria-label^="Back to"]');
    await p.settle(500);
  };

  for (const [width, theme] of RAIL) {
    const tag = `rail-${width}-${theme}-system`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await openPage({ width, height: 780, surface: 'panel', theme, label: tag });
    await listReady(p);
    await openSystem(p, 'harbor', tag);

    // Row 23: the badge and rename are there.
    check((await text(p, '.dc-syspg-titlewrap')).includes('Ready'), `${tag}: the Ready badge is in the header`);
    check((await count(p, '.dc-syspg-railhint')) === 0, `${tag}: nothing sends the user to the full page`);
    await p.click('button.dc-syspg-title');
    check((await count(p, '.dc-syspg-rename')) === 1, `${tag}: pressing the title renames`);
    await p.key('Escape', { focus: '.dc-syspg-rename' });

    // Row 22: a section docks under the board and its values are fields.
    await p.click(ROW('colours'));
    await p.settle(700);
    const dock = await box(p, '.dc-syspg .dc-dock');
    const stage = await box(p, '.dc-syspg-stage');
    check(dock !== null && stage !== null && dock.y >= stage.b - 0.5 && stage.h >= 100 && dock.r <= width, `${tag}: the section is docked under the board (${Math.round(stage?.h ?? 0)} px of board, ${Math.round(dock?.h ?? 0)} px of drawer)`);
    check((await count(p, '.dc-dock button.dc-sp-value')) > 0, `${tag}: the values can be pressed to edit`);
    check((await box(p, '.dc-syspg-panel')) === null, `${tag}: the section list steps aside`);
    check(await noOverflow(p), `${tag}: no sideways scroll with the drawer open`);
    await p.shot(`${tag}-1-colours`);
    if (dock !== null) {
      const value = () => p.guest('return doc.querySelector(".dc-dock button.dc-sp-value").textContent');
      const before = await value();
      await p.click('.dc-dock button.dc-sp-value');
      await p.type('.dc-dock .dc-sp-input', '#2244aa');
      await p.key('Enter');
      await p.settle(400);
      check((await count(p, '.dc-dock .dc-syspg-editbar')) === 1, `${tag}: Save and Reset appear`);
      await p.shot(`${tag}-2-unsaved`);
      await p.click('.dc-dock .dc-syspg-editbar button', { text: 'Save' });
      await checkSoon(async () => (await count(p, '.dc-restore-notice button')) >= 1, `${tag}: saved, with Undo`);
      check((await p.routeLastBody('POST /systems/:id/edits'))?.tokens?.[0]?.value === '#2244aa', `${tag}: the new value went to the edits route`);
      await p.shot(`${tag}-3-saved`);
      await p.click('.dc-restore-notice button', { text: 'Undo' });
      await checkSoon(() => p.guest(`return doc.querySelector(".dc-dock button.dc-sp-value")?.textContent === ${q(before)}`), `${tag}: Undo puts ${before} back`);
      await p.click('.dc-dock .dc-sheet-head .dc-iconbtn');
      await p.settle(600);
      check((await box(p, '.dc-syspg .dc-dock')) === null && (await box(p, ROW('colours'))) !== null, `${tag}: closed, the sections are back`);
      check((await p.guest('return doc.activeElement?.dataset.focusKey ?? ""')) === 'row:colours', `${tag}: focus is back on the row`);
    }

    // Row 23: the asset groups and files are sections of the page.
    if ((await box(p, ROW('assets'))) === null) await p.click('.dc-syspg-area[data-area="brand"] .dc-syspg-area-head');
    await p.click(ROW('assets'));
    await p.settle(900);
    check((await count(p, '.dc-dock .dc-ag')) === 1 && (await count(p, '.dc-dock .dc-fv')) === 1, `${tag}: Assets has its groups and files`);
    await p.shot(`${tag}-4-assets`);
    await p.key('Escape', { focus: '.dc-dock .dc-sheet-panel' });
    await p.settle(600);
    check((await box(p, '.dc-syspg .dc-dock')) === null, `${tag}: Escape closes the drawer`);

    // Row 24: the page's wall of screens, with the list to jump.
    await p.click('.dc-syspg-view', { text: 'Screens' });
    await p.settle(1500);
    check((await box(p, '.dc-sysscr-wall')) !== null && (await box(p, '.dc-sysscr-list')) === null, `${tag}: Screens opens the wall, not a list`);
    const boards = await p.guest('return [...doc.querySelectorAll(".dc-sysscr-board")].filter((n) => n.getClientRects().length).length');
    check(boards === 6, `${tag}: every screen at every size is on the wall (${boards})`);
    await checkSoon(async () => (await count(p, '.dc-sysscr-board iframe[src], .dc-sysscr-board[data-state="ready"]')) > 4, `${tag}: more than 4 screens are live`);
    await p.shot(`${tag}-5-wall`);
    const world = () => p.guest('return doc.querySelector(".dc-sysscr .dc-wall-world").style.transform');
    const fitted = await world();
    await p.click('.dc-sysscr-listbtn');
    await p.settle(300);
    check((await count(p, '.dc-sysscr-row')) === 4 && (await box(p, '.dc-sysscr-list')) !== null, `${tag}: Screen list opens over the wall`);
    await p.shot(`${tag}-6-list`);
    await p.key('Escape');
    await p.settle(300);
    check((await box(p, '.dc-sysscr-list')) === null, `${tag}: Escape closes the list`);
    await p.click('.dc-sysscr-listbtn');
    await p.click('.dc-sysscr-row[data-screen="dashboard"]');
    await p.settle(500);
    check((await box(p, '.dc-sysscr-list')) === null && (await world()) !== fitted, `${tag}: a row jumps to its screen`);
    check(await noOverflow(p), `${tag}: no sideways scroll on the wall`);
    await back(p);

    // Row 23: a system kept in a repo has re-sync and Reveal.
    await p.host("window.frames[0].__dcFake.systems.setRepoHome('tidepool', 'fresh')");
    await openSystem(p, 'tidepool', tag);
    await p.click('.dc-syspg-head [aria-label="More"]');
    const entries = await menu(p);
    check(entries.some((e) => e.startsWith('Re-sync from')) && entries.includes('Reveal'), `${tag}: More has re-sync and Reveal (${entries.join(', ')})`);
    await p.shot(`${tag}-7-more`);
    await p.click('.dc-popup [role^="menuitem"]', { text: 'Reveal' });
    await checkSoon(async () => (await p.routeHits('POST /reveal')) === 1, `${tag}: Reveal asks the service`);
    await p.close();
  }

  // Esc on the button that opened a design's drawer still closes it.
  if (!only || only.test('esc')) {
    const tag = 'rail-480-esc';
    console.log(tag);
    const p = await openPage({ width: 480, height: 780, surface: 'panel', theme: 'dark', label: tag });
    await listReady(p);
    await thumbsReady(p);
    await p.click('.dc-row[data-slug="coffee-subscription"] .dc-row-main');
    await wallReady(p, 2);
    await p.settle(600);
    for (const [name, opener] of [['Versions', '.dc-versions-btn'], ['Comments', '.dc-comments-chip']]) {
      await p.click(opener);
      await p.settle(700);
      check((await box(p, '.dc-dock')) !== null, `${tag}: ${name} is open`);
      await p.key('Escape', { focus: opener });
      await p.settle(600);
      check((await box(p, '.dc-dock')) === null, `${tag}: Escape on the ${name} button closes it`);
    }
    await p.close();
  }

  // A phone is as it was: no fields, a list of screens first.
  if (!only || only.test('phone')) {
    const tag = 'phone-system';
    console.log(tag);
    const p = await openPage({ ...PHONE, surface: 'panel', theme: 'light', label: tag });
    await listReady(p);
    await openSystem(p, 'harbor', tag);
    await p.click(ROW('colours'));
    await p.settle(500);
    check((await count(p, '.dc-dock, .dc-sp-input, .dc-syspg-editbar')) === 0, `${tag}: no drawer and no fields`);
    check((await count(p, '.dc-syspg-railhint')) === 1, `${tag}: the hint says where to edit`);
    await p.click('.dc-syspg-view', { text: 'Screens' });
    await p.settle(900);
    check((await box(p, '.dc-sysscr-list')) !== null && (await count(p, '.dc-sysscr-listbtn')) === 0, `${tag}: a list of screens first`);
    await p.shot(`${tag}-screens`);
    await p.close();
  }
};
