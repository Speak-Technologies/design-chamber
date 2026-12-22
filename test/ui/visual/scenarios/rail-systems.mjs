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

  // Unsaved values are asked about before anything takes the page's place: a system, a design or a build, from chips or an open request.
  const fake = 'window.frames[0].__dcFake';
  const chip = (id, data) => `window.__host.setItem(${q({ providerId: 'design-chamber', id, title: 'Chip', url: '', text: 'Chip.', data })})`;
  const TICKET = 'sb_000000000001';
  const DIALOG = '.dc-sheet[data-variant="dialog"]:not([data-dc-ghost])';
  const dialogs = (p) => count(p, DIALOG);
  const dirtyColour = async (p, tag) => {
    await p.click(ROW('colours'));
    await p.settle(700);
    await p.click('.dc-syspg button.dc-sp-value');
    await p.type('.dc-syspg .dc-sp-input', '#2244aa');
    await p.key('Enter');
    await p.settle(400);
    check((await count(p, '.dc-syspg-editbar')) === 1, `${tag}: a value is unsaved`);
  };
  const onHarbor = (p) => p.guest('return doc.querySelector(".dc-syspg-h1, .dc-syspg-title")?.textContent.includes("Harbor") && doc.querySelector(".dc-syspg button.dc-sp-value")?.textContent === "#2244aa"');
  const ARRIVED = {
    system: 'return !!doc.querySelector(".dc-syspg[data-state=\\"ready\\"]") && doc.querySelector(".dc-syspg-title, .dc-syspg-h1").textContent.includes("Juniper")',
    design: 'return !doc.querySelector(".dc-syspg") && !!doc.querySelector(".dc-design")',
    build: 'return !doc.querySelector(".dc-syspg") && !doc.querySelector(".dc-design") && !!doc.querySelector(".dc-build-view")',
  };
  /** What the chat asks to open while harbor has unsaved values; `same` is harbor itself. */
  const fromChat = async (p, surface, kind, n) => {
    const system = kind === 'same' ? 'harbor' : 'juniper';
    if (kind === 'build') await p.host(chip(`system-build:${TICKET}:${n}`, { build: TICKET }));
    else if (surface === 'page') await p.host(chip(`${kind}:${n}`, kind === 'design' ? { slug: 'coffee-subscription' } : { system }));
    else {
      if (kind === 'design') await p.route('DELETE /open-request', { status: 200, body: { request: { slug: 'coffee-subscription', intent: 'view', created: new Date().toISOString() } } });
      await p.host(`${fake}.requestSystemOpen('${system}', 'page')`);
    }
    await p.settle(700);
  };
  for (const surface of ['panel', 'page']) {
    for (const kind of ['system', 'design', 'build']) {
      const tag = `leave-${surface}-${kind}`;
      if (only && !only.test(tag)) continue;
      console.log(tag);
      const p = await openPage({ width: surface === 'panel' ? 400 : 1400, height: 780, surface, theme: 'dark', label: tag });
      await listReady(p);
      if (surface === 'panel') await openSystem(p, 'harbor', tag);
      else {
        await p.host(chip('system:harbor', { system: 'harbor' }));
        await checkSoon(() => p.guest('return !!doc.querySelector(".dc-syspg[data-state=\\"ready\\"]")'), `${tag}: harbor loads`);
        await p.settle(600);
      }
      await dirtyColour(p, tag);
      let n = 0;
      const ask = () => fromChat(p, surface, kind, (n += 1));
      await ask();
      check((await dialogs(p)) === 1, `${tag}: it asks before leaving`);
      await ask();
      check((await dialogs(p)) === 1, `${tag}: a second request does not stack a second question`);
      await p.shot(`${tag}-1-ask`);
      if ((await dialogs(p)) > 0) {
        await p.click(`${DIALOG} button`, { text: 'Keep editing' });
        await p.settle(500);
      }
      check(await onHarbor(p), `${tag}: Keep editing keeps the page and the value`);
      if (kind === 'system' && surface === 'panel') {
        await p.host(`${fake}.requestSystemOpen('harbor', 'page')`);
        await p.settle(600);
        check((await dialogs(p)) === 0, `${tag}: opening the system on show does not ask`);
      }
      await ask();
      if ((await dialogs(p)) > 0) await p.click(`${DIALOG} button`, { text: 'Discard' });
      await checkSoon(() => p.guest(ARRIVED[kind]), `${tag}: Discard opens what was asked for`);
      await p.close();
    }
  }

  // Back, then something opened from chat while the question is up: the latest request wins.
  for (const surface of ['panel', 'page']) {
    for (const kind of ['system', 'design', 'build', 'same']) {
      const tag = `back-${surface}-${kind}`;
      if (only && !only.test(tag)) continue;
      console.log(tag);
      const p = await openPage({ width: surface === 'panel' ? 400 : 1400, height: 780, surface, theme: 'dark', label: tag });
      await listReady(p);
      if (surface === 'panel') await openSystem(p, 'harbor', tag);
      else {
        await p.host(chip('system:harbor', { system: 'harbor' }));
        await checkSoon(() => p.guest('return !!doc.querySelector(".dc-syspg[data-state=\\"ready\\"]")'), `${tag}: harbor loads`);
        await p.settle(600);
      }
      await dirtyColour(p, tag);
      if (surface === 'panel') await back(p);
      else await p.click('.dc-syspg-top .oc-sdk-btn', { text: 'Library' });
      await p.settle(500);
      check((await dialogs(p)) === 1, `${tag}: Back asks`);
      await fromChat(p, surface, kind, 1);
      check((await dialogs(p)) === 1, `${tag}: and the request joins that question`);
      if ((await dialogs(p)) > 0) await p.click(`${DIALOG} button`, { text: 'Discard' });
      await p.settle(900);
      const there = kind === 'same' ? 'return doc.querySelector(".dc-syspg[data-state=\\"ready\\"] .dc-syspg-title, .dc-syspg[data-state=\\"ready\\"] .dc-syspg-h1")?.textContent.includes("Harbor") === true' : ARRIVED[kind];
      await checkSoon(() => p.guest(there), `${tag}: Discard goes where the chat asked`);
      if (kind === 'same') {
        check((await count(p, '.dc-syspg-editbar')) === 0, `${tag}: and nothing is left unsaved`);
        check((await p.guest('return doc.querySelector(".dc-syspg button.dc-sp-value")?.textContent')) !== '#2244aa', `${tag}: the value is the saved one again`);
      }
      await p.close();
    }
  }

  // A system opened by its build chip asks like any other, and its Back waits its turn too.
  for (const surface of ['panel', 'page']) {
    for (const [via, kind] of [['chat', 'system'], ['chat', 'design'], ['back', 'design']]) {
      const tag = `chip-${surface}-${via}-${kind}`;
      if (only && !only.test(tag)) continue;
      console.log(tag);
      const p = await openPage({ width: surface === 'panel' ? 400 : 1400, height: 780, surface, theme: 'dark', label: tag });
      await listReady(p);
      await p.host(`${fake}.systems.setBuild({ state: 'made', id: 'harbor', name: 'Harbor' })`);
      await p.host(chip(`system-build:${TICKET}`, { build: TICKET }));
      await checkSoon(() => p.guest('return !!doc.querySelector(".dc-build-view .dc-syspg[data-state=\\"ready\\"]")'), `${tag}: the chip opens the made system`, 9000);
      await p.settle(600);
      await dirtyColour(p, tag);
      if (via === 'back') {
        if (surface === 'panel') await back(p);
        else await p.click('.dc-syspg-top .oc-sdk-btn', { text: 'Design systems' });
        await p.settle(500);
        check((await dialogs(p)) === 1, `${tag}: Back asks`);
      }
      await fromChat(p, surface, kind, 1);
      check((await dialogs(p)) === 1, `${tag}: it asks before the chat's request replaces the system`);
      check((await count(p, '.dc-build-view .dc-syspg')) === 1, `${tag}: the system is still there while the question is up`);
      if (via === 'chat' && (await dialogs(p)) > 0) {
        await p.click(`${DIALOG} button`, { text: 'Keep editing' });
        await p.settle(500);
        check(await onHarbor(p), `${tag}: Keep editing keeps the page and the value`);
        await fromChat(p, surface, kind, 2);
      }
      if ((await dialogs(p)) > 0) await p.click(`${DIALOG} button`, { text: 'Discard' });
      await checkSoon(() => p.guest(ARRIVED[kind]), `${tag}: Discard opens what was asked for`);
      await p.close();
    }
  }

  // The screens wall loads nothing new while the rail can't be seen.
  if (!only || only.test('hidden')) {
    const tag = 'rail-400-hidden-screens';
    console.log(tag);
    const p = await openPage({ width: 400, height: 780, surface: 'panel', theme: 'dark', label: tag });
    await listReady(p);
    await openSystem(p, 'harbor', tag);
    await p.click('.dc-syspg-view', { text: 'Screens' });
    await p.settle(1500);
    const live = () => p.guest('return [...doc.querySelectorAll(".dc-sysscr-board")].filter((n) => n.dataset.state !== "idle").map((n) => n.dataset.board).sort().join()');
    const held = await live();
    check(held !== '', `${tag}: screens are live`);
    await p.guest(`Object.defineProperty(doc, 'visibilityState', { configurable: true, get: () => 'hidden' }); return true`);
    const wall = await box(p, '.dc-sysscr-wall');
    await p.guest('doc.querySelector(".dc-sysscr-wall").focus()');
    for (let step = 0; step < 8; step += 1) await p.wheel(wall.x + wall.w / 2, wall.y + wall.h / 2, 0, 900);
    await p.settle(700);
    check((await live()) === held, `${tag}: hidden, it keeps what it had`);
    await p.guest(`delete doc.visibilityState; doc.dispatchEvent(new win.Event('visibilitychange')); return true`);
    await checkSoon(async () => (await live()) !== held, `${tag}: seen again, it catches up`);
    await p.close();
  }

  // A tablet's keyboard leaves the rail short while a message is being typed: the drawer stays under the field.
  if (!only || only.test('keyboard')) {
    const tag = 'tablet-400-keyboard-system';
    console.log(tag);
    const p = await openPage({ width: 400, height: 780, surface: 'panel', theme: 'dark', label: tag, device: { formFactor: 'tablet', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 0, left: 0 }, keyboard: 0 } });
    await listReady(p);
    await openSystem(p, 'harbor', tag);
    await p.click(ROW('colours'));
    await p.settle(700);
    await p.openAsk();
    await p.type('.dc-ask-input', 'Make the buttons calmer');
    await p.host("document.getElementById('g').style.height = '380px'");
    await p.settle(900);
    const at = await p.guest('const n = doc.querySelector(".dc-ask-input"); const r = n.getBoundingClientRect(); return { focus: doc.activeElement === n, words: n.value, drawer: doc.querySelector(".dc-syspg-body").dataset.drawer, inert: doc.querySelector(".dc-syspg-stage").inert, onTop: doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === n }');
    check(at.focus && at.words === 'Make the buttons calmer', `${tag}: the field keeps the focus and the words (${JSON.stringify(at)})`);
    check(at.drawer === 'part' && !at.inert && at.onTop, `${tag}: the drawer stays below it`);
    await p.shot(`${tag}-1`);
    await p.close();
  }

  // On a short rail the drawer makes way, so the previewed page can be seen.
  for (const height of [440, 480, 560, 780]) {
    const tag = `preview-400x${height}`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await openPage({ width: 400, height, surface: 'panel', theme: 'light', label: tag });
    await listReady(p);
    await p.host(`${fake}.systems.setRepoHome('tidepool', 'fresh')`);
    await openSystem(p, 'tidepool', tag);
    await p.click(ROW('overview'));
    await p.settle(800);
    await p.guest('doc.querySelector(".dc-dock .dc-syspg-railliving button")?.scrollIntoView({ block: "center" }); return 1');
    await p.settle(200);
    await p.click('.dc-dock .oc-sdk-btn', { text: 'Preview living page' });
    await p.settle(1000);
    const shown = await p.guest('const f = doc.querySelector(".dc-lpv-frame").getBoundingClientRect(); const s = doc.querySelector(".dc-syspg-stage").getBoundingClientRect(); return Math.round(Math.min(f.bottom, s.bottom) - f.top)');
    check(shown >= 150, `${tag}: ${shown} px of the previewed page`);
    check((await count(p, '.dc-dock .dc-sheet:not([data-dc-ghost])')) === (height >= 780 ? 1 : 0), `${tag}: the drawer ${height >= 780 ? 'stays, there is room' : 'makes way'}`);
    await p.shot(`${tag}-1`);
    await p.close();
  }

  // A preview opened from a full-height drawer is not left under it.
  if (!only || only.test('preview')) {
    const tag = 'rail-400-preview';
    console.log(tag);
    const p = await openPage({ width: 400, height: 780, surface: 'panel', theme: 'light', label: tag });
    await listReady(p);
    await p.host(`${fake}.systems.setRepoHome('tidepool', 'fresh')`);
    await openSystem(p, 'tidepool', tag);
    await p.click(ROW('overview'));
    await p.settle(700);
    await p.click('.dc-drawer-toggle');
    await p.settle(400);
    await p.click('.dc-dock .oc-sdk-btn', { text: 'Preview living page' });
    await p.settle(900);
    const hit = await p.guest('const b = doc.querySelector(".dc-lpv-top .dc-iconbtn"); const c = b.getBoundingClientRect(); return { top: !!doc.elementFromPoint(c.x + c.width / 2, c.y + c.height / 2)?.closest(".dc-lpv-top"), focus: doc.activeElement === b }');
    check(hit.top, `${tag}: the preview's close button is on top`);
    check(hit.focus, `${tag}: focus is on it`);
    await p.shot(`${tag}-1`);
    await p.close();
  }

  // Short rails: the fields keep their room, whatever else is in the drawer or above it.
  const FIELD_MIN = 110;
  const fields = (p) => p.guest('const n = doc.querySelector(".dc-dock .dc-sheet-body"); if (!n) return 0; const r = n.getBoundingClientRect(); return Math.round(Math.max(0, Math.min(r.bottom, doc.documentElement.clientHeight) - r.top))');
  for (const height of [480, 560, 640, 780]) {
    const tag = `short-320x${height}`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await openPage({ width: 320, height, surface: 'panel', theme: height % 160 === 0 ? 'light' : 'dark', label: tag });
    await listReady(p);
    await openSystem(p, 'harbor', tag);
    const seen = {};
    const measure = async (name) => {
      seen[name] = await fields(p);
      check(seen[name] >= FIELD_MIN, `${tag}: ${name}, ${seen[name]} px of fields`);
      await p.shot(`${tag}-${name}`);
    };
    await p.click(ROW('colours'));
    await p.settle(700);
    await measure('clean');
    await p.click('.dc-dock button.dc-sp-value');
    await p.type('.dc-dock .dc-sp-input', '#2244aa');
    await p.key('Enter');
    await p.settle(400);
    check((await count(p, '.dc-dock .dc-syspg-review')) === 0, `${tag}: no review while values are unsaved`);
    await measure('unsaved');
    await p.host(`${fake}.systems.staleNext()`);
    await p.click('.dc-dock .dc-syspg-editbar button', { text: 'Save' });
    await p.settle(900);
    await measure('stale-notice');
    await p.click('.dc-restore-notice button', { text: 'Reload' });
    await p.settle(900);
    await p.click('.dc-dock .dc-syspg-editbar button', { text: 'Save' });
    await p.settle(900);
    await measure('saved-notice');
    await p.close();
  }

  // Comments open on a short rail: the section list keeps a usable height and can be pressed.
  for (const height of [400, 480, 640]) {
    const tag = `list-320x${height}`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await openPage({ width: 320, height, surface: 'panel', theme: 'dark', label: tag });
    await listReady(p);
    await openSystem(p, 'harbor', tag);
    check((await p.guest('return doc.querySelector(".dc-bc-headbtn")?.getAttribute("aria-expanded")')) === 'true', `${tag}: Comments is open`);
    const list = await p.guest('return doc.querySelector(".dc-syspg-scroll").clientHeight');
    check(list >= 96, `${tag}: ${list} px of section list`);
    const room = await p.guest('const bc = doc.querySelector(".dc-bc").getBoundingClientRect(); const view = doc.querySelector(".dc-bc-scroll").getBoundingClientRect(); const row = doc.querySelector(".dc-bc-list .dc-comment").getBoundingClientRect(); const send = [...doc.querySelectorAll(".dc-bc button")].find((b) => b.textContent.trim().startsWith("Send comments")).getBoundingClientRect(); return { shown: Math.round(Math.min(view.bottom, bc.bottom) - row.top), row: Math.round(row.height), send: send.bottom <= bc.bottom + 0.5 }');
    check(room.shown >= room.row - 1 && room.send, `${tag}: one comment and Send fit in Comments (${JSON.stringify(room)})`);
    await p.guest(`doc.querySelector(${q(ROW('colours'))}).scrollIntoView({ block: 'center' }); return 1`);
    await p.settle(300);
    await p.shot(`${tag}-1`);
    await p.click(ROW('colours'));
    await p.settle(700);
    check((await count(p, '.dc-dock .dc-sheet')) === 1, `${tag}: a section row can be pressed`);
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
