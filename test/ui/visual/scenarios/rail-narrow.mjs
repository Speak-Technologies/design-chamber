// The rail at its narrowest and shortest on a computer (a 316 px rail; a window that leaves it 472 px high): every tool
// stays reachable, every drawer keeps a usable list, the board preview never scrolls sideways, Fit shows the whole wall,
// and a docked drawer can be dragged taller on a canvas, a whiteboard and a design system.
// DC_NARROW_ONLY=<tag regex> limits the variants while iterating.

const SLUG = 'coffee-subscription';

export const run = async ({ openPage, check, checkSoon, listReady, thumbsReady, wallReady }) => {
  const only = process.env.DC_NARROW_ONLY ? new RegExp(process.env.DC_NARROW_ONLY) : null;
  const q = (value) => JSON.stringify(value);
  const box = (p, selector) => p.guest(`const n = doc.querySelector(${q(selector)}); if (!n || !n.getClientRects().length) return null; const r = n.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, b: r.bottom, r: r.right }`);
  /** Whether a press on the middle of `selector` (its `index`th match) reaches it: nothing covers or clips it. */
  const hits = (p, selector, index = 0) =>
    p.guest(`const n = doc.querySelectorAll(${q(selector)})[${index}]; if (!n || !n.getClientRects().length) return false; const r = n.getBoundingClientRect(); const at = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!at && n.contains(at)`);
  const variant = async (tag, options, run) => {
    if (only && !only.test(tag)) return;
    console.log(tag);
    const p = await openPage({ surface: 'panel', theme: 'light', label: tag, ...options });
    await run(p);
    await p.close();
  };

  const openDesign = async (p, screens = 0) => {
    await listReady(p);
    await thumbsReady(p);
    await p.click(`.dc-row[data-slug="${SLUG}"] .dc-row-main`);
    await wallReady(p, 2);
    if (screens > 0) await p.guest(`win.__dcFake.padScreens(${q(SLUG)}, ${screens}); return true`);
    await p.settle(900);
  };
  const openBoard = async (p) => {
    await p.host('window.frames[0].__dcFake.whiteboards.seed(); window.frames[0].__dcFake.whiteboards.seedOrganise(); true');
    await p.waitFor('return !!doc.querySelector(`[data-slug="align-board"]`)', 'the board listed');
    await p.click('[data-slug="align-board"] button');
    await p.waitFor('return doc.querySelector(".dc-wb-chrome")?.getAttribute("aria-busy") === "false"', 'the board to load');
    await p.settle(800);
  };
  const openColours = async (p) => {
    await listReady(p);
    await p.click('.dc-rail-head .dc-iconbtn[aria-label="Design systems"]');
    await p.waitFor('return doc.querySelectorAll(".dc-sys[data-id]").length >= 5', 'the systems');
    await p.click('.dc-sys[data-id="harbor"] .dc-sys-main');
    await p.waitFor('return !!doc.querySelector(".dc-syspg[data-state=\\"ready\\"]")', 'harbor');
    await p.settle(600);
    await p.click('.dc-syspg-row[data-focus-key="row:colours"]');
    await p.settle(1200);
  };

  // 1. A whiteboard on a short window: the zoom controls cover nothing, and Ask the agent is in reach.
  for (const width of [316, 480]) {
    await variant(`short-${width}-whiteboard`, { width, height: 472, query: '&ship=whiteboard' }, async (p) => {
      const tag = `short-${width}-whiteboard`;
      await openBoard(p);
      const ask = await box(p, '.dc-wb-ask');
      const zoom = await box(p, '.dc-wb-zoom');
      check(!!ask && (await hits(p, '.dc-wb-ask')), `${tag}: Ask the agent is in reach (${q(ask)})`);
      check(!!ask && !!zoom && (ask.r <= zoom.x || ask.x >= zoom.r || ask.b <= zoom.y || ask.y >= zoom.b), `${tag}: the zoom controls sit clear of it (${q(zoom)})`);
      check(await hits(p, '.dc-wb-zoom-value'), `${tag}: and the zoom is in reach too`);
      await p.shot(`rail-narrow-${tag}`);
    });
  }

  // 2. A short window: Layers lists layers, and a system's colour fields are above the footer.
  for (const width of [316, 480]) {
    await variant(`short-${width}-layers`, { width, height: 472 }, async (p) => {
      const tag = `short-${width}-layers`;
      await openDesign(p, 16);
      await p.click('.dc-wall-bar button', { text: 'Layers' });
      await p.settle(1200);
      const rows = await p.guest('const body = doc.querySelector(".dc-design-main .dc-dock .dc-sheet-body")?.getBoundingClientRect(); if (!body) return 0; return [...doc.querySelectorAll(".dc-design-main .dc-dock [role=treeitem]")].filter((n) => { const r = n.getBoundingClientRect(); return r.height > 0 && r.top >= body.top && r.top + Math.min(r.height, 28) <= Math.min(body.bottom, win.innerHeight); }).length');
      check(rows >= 3, `${tag}: Layers shows its rows (${rows})`);
      await p.shot(`rail-narrow-${tag}`);
    });
    await variant(`short-${width}-system`, { width, height: 472 }, async (p) => {
      const tag = `short-${width}-system`;
      await openColours(p);
      // As the drawer opens it: the list at its top, the first colour's two values above the footer.
      await p.guest('doc.querySelector(".dc-dock .dc-sheet-body").scrollTop = 0; return true');
      await p.settle(300);
      const list = await box(p, '.dc-dock .dc-sheet-body');
      const fields = [await hits(p, '.dc-dock button.dc-sp-value', 0), await hits(p, '.dc-dock button.dc-sp-value', 1)];
      check(!!list && list.h >= 200, `${tag}: the list keeps room for a colour and its fields (${Math.round(list?.h ?? 0)} px)`);
      check(fields[0] && fields[1], `${tag}: the Light and Dark values are above the footer (${q(fields)})`);
      await p.shot(`rail-narrow-${tag}`);
    });
  }

  // 4. 320 px: a selection toolbar wider than the wall says so and scrolls to its last button.
  await variant('narrow-selection', { width: 316, height: 912 }, async (p) => {
    const tag = 'narrow-selection';
    await openDesign(p);
    const board = await box(p, '.dc-board[data-board="home@laptop"]');
    await p.clickAt(board.x + board.w / 2, board.y + board.h / 2);
    await p.settle(600);
    if ((await box(p, '.dc-arrange-bar:not(.dc-notes-bar)')) === null) await p.drag(board.x + board.w / 2, board.y + board.h / 2, board.x + board.w / 2 + 16, board.y + board.h / 2 + 16);
    await p.settle(600);
    const at = () =>
      p.guest('const bar = doc.querySelector(".dc-arrange-bar:not(.dc-notes-bar)"); if (!bar || bar.hidden) return null; const row = bar.querySelector(".dc-scroll-row") ?? bar; const all = [...row.querySelectorAll("button")].filter((b) => !b.hidden); const last = all.at(-1); const b = bar.getBoundingClientRect(); const stage = doc.querySelector(".dc-stage").getBoundingClientRect(); const l = last.getBoundingClientRect(); const hit = doc.elementFromPoint(l.left + l.width / 2, l.top + l.height / 2); return { over: row.scrollWidth - row.clientWidth, inside: b.left >= stage.left && b.right <= stage.right, spill: getComputedStyle(row).overflowX === "visible" && l.right > b.right, start: row.dataset.moreStart, end: row.dataset.moreEnd, mask: getComputedStyle(row).maskImage, last: !!hit && last.contains(hit), arrow: [...bar.querySelectorAll(".dc-scroll-more[data-end=end]")].some((n) => n.getClientRects().length > 0) }');
    const first = await at();
    check(first !== null && first.inside && !first.spill, `${tag}: the bar stays on the wall with nothing spilling out (${q(first)})`);
    check(!!first && first.over > 0 && first.end === 'true' && first.mask !== 'none' && first.arrow, `${tag}: more past its edge fades, with an arrow at the cut`);
    await p.shot(`rail-narrow-${tag}-1`);
    const bar = await box(p, '.dc-arrange-bar:not(.dc-notes-bar)');
    if (bar) await p.wheel(bar.x + bar.w / 2, bar.y + bar.h / 2, 0, 600);
    await p.settle(400);
    const after = await at();
    check(!!after && after.last && after.start === 'true' && after.end === 'false' && !after.arrow, `${tag}: a wheel reaches the last button (${q(after)})`);
    await p.shot(`rail-narrow-${tag}-2`);
  });

  // 5. Fit shows all sixteen screens, narrow and short.
  for (const height of [912, 472]) {
    await variant(`narrow-fit-${height}`, { width: 316, height }, async (p) => {
      const tag = `narrow-fit-${height}`;
      await openDesign(p, 16);
      // The one-time tip takes its own line a moment after opening: Fit is judged with it in place.
      await p.settle(1600);
      await p.click('.dc-design .oc-sdk-btn', { text: 'Fit' });
      await p.settle(900);
      const seen = await p.guest('const s = doc.querySelector(".dc-stage").getBoundingClientRect(); const all = [...doc.querySelectorAll(".dc-board[data-board]")]; return { boards: all.length, inside: all.filter((n) => { const r = n.getBoundingClientRect(); return r.top >= s.top - 1 && r.bottom <= s.bottom + 1 && r.left >= s.left - 1 && r.right <= s.right + 1; }).length }');
      check(seen.boards >= 16 && seen.inside === seen.boards, `${tag}: every screen is on the wall (${q(seen)})`);
      await p.shot(`rail-narrow-${tag}`);
    });
  }

  // A docked drawer is dragged taller, up to a strip of the wall or board above it.
  const drag = async (p, tag, main, column) => {
    const height = async () => Math.round((await box(p, `${main} .dc-dock`)).h);
    const grip = async () => {
      const g = await box(p, `${main} .dc-drawer-grip`);
      return { x: g.x + g.w / 2, y: g.y + g.h / 2 };
    };
    const room = await p.guest(`return doc.querySelector(${q(main)}).clientHeight`);
    const start = await height();
    let at = await grip();
    await p.drag(at.x, at.y, at.x, at.y - 80);
    await p.settle(500);
    const taller = await height();
    check(Math.abs(taller - Math.min(start + 80, room - 96)) <= 3, `${tag}: dragged up 80 px it is 80 px taller (${start} to ${taller}, room ${room})`);
    at = await grip();
    await p.drag(at.x, at.y, at.x, 2);
    await p.settle(500);
    const most = await height();
    const left = Math.round((await box(p, column)).h);
    check(Math.abs(room - most - left) <= 3 && left >= 93 && left <= 200, `${tag}: dragged to the top it leaves only what is above its rows and buttons (${most} of ${room}, ${left} left)`);
    await p.shot(`rail-narrow-${tag}`);
  };
  await variant('drag-canvas', { width: 480, height: 780 }, async (p) => {
    await openDesign(p);
    await p.click('.dc-comments-chip');
    await p.settle(900);
    await drag(p, 'drag-canvas', '.dc-design-main', '.dc-wall-col');
  });
  await variant('drag-whiteboard', { width: 480, height: 780, query: '&ship=whiteboard' }, async (p) => {
    await openBoard(p);
    await p.click('.dc-toolbar-compact [aria-label^="Comments"]');
    await p.settle(900);
    await drag(p, 'drag-whiteboard', '.dc-wb-frame-main', '.dc-wb-stage');
  });
  await variant('drag-system', { width: 480, height: 780 }, async (p) => {
    await openColours(p);
    await drag(p, 'drag-system', '.dc-syspg-body', '.dc-syspg-stage');
  });

  // A drawer lowered in a short window keeps its share of the room, so it grows back with the window.
  await variant('grow-back', { width: 480, height: 620 }, async (p) => {
    const tag = 'grow-back';
    await openDesign(p);
    await p.click('.dc-comments-chip');
    await p.settle(900);
    const share = () => p.guest('const main = doc.querySelector(".dc-design-main"); return { drawer: main.dataset.drawer, share: main.querySelector(".dc-dock").getBoundingClientRect().height / main.clientHeight }');
    if ((await share()).drawer === 'full') await p.click('.dc-design-main .dc-drawer-toggle');
    await p.settle(500);
    await p.key('ArrowDown', { focus: '.dc-design-main .dc-drawer-grip' });
    await p.settle(500);
    const low = await share();
    await p.host("document.getElementById('g').style.height = '912px'");
    await p.settle(900);
    const tall = await share();
    check(low.drawer === 'part' && tall.drawer === 'part' && Math.abs(tall.share - low.share) <= 0.02, `${tag}: it grows with the window (${q(low)} then ${q(tall)})`);
  });

  // 40 screens: the rail leaves as many boards blank as the full page does (one budget of loaded boards).
  const blank = {};
  for (const [surface, width, height] of [['panel', 316, 912], ['page', 1400, 912]]) {
    await variant(`boards-${surface}`, { surface, width, height }, async (p) => {
      if (surface === 'panel') await openDesign(p, 40);
      else {
        await p.waitFor(`return !!doc.querySelector('.dc-card[data-slug="${SLUG}"]')`, 'the card');
        await p.click(`.dc-card[data-slug="${SLUG}"] .dc-card-main`);
        await wallReady(p, 2);
        await p.guest(`win.__dcFake.padScreens(${q(SLUG)}, 40); return true`);
        await p.settle(900);
      }
      await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
      await p.settle(2500);
      blank[surface] = await p.guest('const all = [...doc.querySelectorAll(".dc-board[data-board]")]; const off = all.filter((n) => n.querySelector(".dc-placeholder")?.dataset.state === "idle").length; return { boards: all.length, loaded: all.length - off }');
      await p.shot(`rail-narrow-boards-${surface}`);
    });
  }
  if (blank.panel && blank.page) check(blank.panel.loaded === blank.page.loaded, `the rail loads as many boards as the page (${q(blank)})`);
};
