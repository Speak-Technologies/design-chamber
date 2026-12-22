// QA round 2 walk: every way Present (whiteboard and design canvas) can lose the keyboard. Real presses and keys only; nothing is
// refocused first. QA_FOCUS=<comma list> limits the parts.
const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';

export const run = async ({ PHONE, openPage, check, sleep }) => {
  const only = process.env.QA_FOCUS ?? '';
  const part = async (name, fn) => {
    if (only !== '' && !only.split(',').includes(name)) return;
    console.log(name);
    try { await fn(); } catch (error) { check(false, `${name}: ${error.message.slice(0, 300)}`); }
  };
  const active = (p) => p.guest('const a = doc.activeElement; return a ? a.tagName + "." + a.className + "|" + (a.getAttribute("aria-label") ?? a.textContent.slice(0, 20)) : null');
  const counter = (p) => p.guest('return doc.querySelector(".dc-present .dc-present-counter")?.textContent ?? null');
  const on = (p) => p.guest('return !!doc.querySelector(".dc-present:not([data-closing])")');
  const inside = (p) => p.guest('return !!doc.activeElement?.closest(".dc-present, .dc-wb-frame[data-presenting]")');
  const leaves = async (p, what) => {
    const at = await active(p);
    await p.key('Escape'); await sleep(400);
    check(!(await on(p)), `${what}: Escape leaves (focus was ${at})`);
  };
  const change = async (p, fn) => {
    const b = await p.host(`${ITEM}.board('sprint-retro')`); fn(b);
    await p.host(`${ITEM}.agentWrite('sprint-retro', ${JSON.stringify(JSON.stringify(b))}); true`); await sleep(700);
  };
  const sections = (n) => (b) => { for (let i = 0; i < n; i += 1) b.pages[0].items.push({ id: `sec_x${i}`, type: 'section', x: 40 + i * 900, y: 600, w: 760, h: 300, title: `Extra ${i + 1}`, color: 'orange' }); };
  const board = async (label, n = 2, extra = {}) => {
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' }, ...extra });
    await p.host(`${ITEM}.seed(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"sprint-retro\\"]")', 'boards');
    if (n) await change(p, sections(n));
    await p.click('[data-slug="sprint-retro"] button');
    await p.waitFor('return doc.querySelector(".dc-wb-chrome")?.getAttribute("aria-busy") === "false"', 'load'); await sleep(300);
    return p;
  };
  const presentBoard = async (p, small = false) => {
    if (small) { await p.click('.dc-wb-bar [aria-label="More board actions"]'); await p.click('[role=menu] [role=menuitem]', { text: 'Present' }); } else await p.click('.dc-wb-bar button', { text: 'Present' });
    await p.waitFor('return !!doc.querySelector(".dc-wb-present")', 'Present'); await sleep(500);
  };
  const canvas = async (label, extra = {}) => {
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label, ...extra }); await sleep(1200);
    await p.click('.dc-card[data-slug="coffee-subscription"] .dc-card-main');
    await p.waitFor('return doc.querySelectorAll(\'.dc-board[data-state="ready"]\').length >= 1', 'the wall', 20000); await sleep(600);
    return p;
  };
  const presentCanvas = async (p) => {
    await p.click('.dc-present-entry .oc-sdk-btn', { text: 'Present' });
    await p.waitFor('return !!doc.querySelector(".dc-present .dc-board[data-present=current][data-state=ready]")', 'the stage', 20000); await sleep(800);
  };
  const kinds = [
    ['board', async (l) => { const p = await board(l); await presentBoard(p); return p; }],
    ['canvas', async (l) => { const p = await canvas(l); await presentCanvas(p); return p; }],
  ];
  const NEXT = '.dc-present-nav button:last-child';
  const PREV = '.dc-present-nav button:first-child';

  for (const [kind, start] of kinds) {
    await part(`${kind}-ends`, async () => {
      const p = await start(`${kind}-ends`);
      const total = Number((await counter(p)).split('/')[1]);
      for (let i = 1; i < total; i += 1) { await p.click(NEXT); await sleep(300); }
      check((await counter(p)).startsWith(`${total} `), `${kind}: at the end (${await counter(p)})`);
      await p.click(NEXT); await p.click(NEXT); // pressed again though it is off
      check(await inside(p), `${kind}: a press on the switched-off Next keeps the focus in Present (${await active(p)})`);
      await p.key('ArrowLeft'); await sleep(500);
      check((await counter(p)).startsWith(`${total - 1} `), `${kind}: and Left works (${await counter(p)})`);
      for (let i = total - 1; i > 1; i -= 1) { await p.click(PREV); await sleep(300); }
      await p.click(PREV);
      await p.key('ArrowRight'); await sleep(500);
      check((await counter(p)).startsWith('2 '), `${kind}: Right works after Previous to the first (${await counter(p)}, ${await active(p)})`);
      // Next by the keyboard: Enter on the focused button to the end
      await p.guest(`doc.querySelector('${NEXT}').focus(); return true`);
      for (let i = 2; i < total; i += 1) { await p.key(' ', { code: 'Space' }); await sleep(300); }
      console.log('  after Space on Next to the end', await counter(p), await active(p));
      await p.key(String(1), { code: 'Digit1' }); await p.key('Enter'); await sleep(500);
      check((await counter(p)).startsWith('1 '), `${kind}: 1 Enter works from there (${await counter(p)})`);
      await p.click(NEXT); await p.key('End'); await sleep(500); // focused Next turned off by a key, not by a press
      await p.key('Home'); await sleep(500);
      check((await counter(p)).startsWith('1 '), `${kind}: Home works after End with the focus on Next (${await counter(p)})`);
      await leaves(p, `${kind} ends`);
      console.log('  focus after leaving', await active(p));
      check(await p.guest('return doc.activeElement !== doc.body'), `${kind}: leaving gives the focus back`);
      await p.close();
    });
    await part(`${kind}-tab`, async () => {
      const p = await start(`${kind}-tab`);
      const seen = [];
      for (let i = 0; i < 9; i += 1) { await p.key('Tab'); seen.push(`${await inside(p) ? '' : 'OUT '}${await active(p)}`); }
      console.log('  Tab:', seen.join('\n       '));
      await p.close();
      const r = await start(`${kind}-shift-tab`);
      const back = [];
      for (let i = 0; i < 4; i += 1) { await r.key('Tab', { shift: true }); back.push(`${await inside(r) ? '' : 'OUT '}${await active(r)}`); }
      console.log('  Shift+Tab:', back.join('\n       '));
      await r.close();
    });
    await part(`${kind}-menu`, async () => {
      const p = await start(`${kind}-menu`);
      const more = '.dc-present [aria-label="More present options"]';
      if (await p.guest(`const m = doc.querySelector('${more}'); return !!m && m.getClientRects().length > 0`)) {
        await p.click(more); await sleep(200);
        await p.clickAt(700, 300); await sleep(300); // closed by a press outside
        await p.key('ArrowRight'); await sleep(500);
        check((await counter(p)).startsWith('2 '), `${kind}: keys work after the menu is pressed away (${await counter(p)}, ${await active(p)})`);
        await p.click(more); await sleep(200);
        await p.click('[role=menu] [role=menuitem]', { text: 'Full screen' }); await sleep(900);
        console.log('  full screen:', await p.guest('return !!doc.fullscreenElement'), await active(p));
        await p.key('ArrowLeft'); await sleep(500);
        check((await counter(p)).startsWith('1 '), `${kind}: keys work after a menu pick (${await counter(p)}, ${await active(p)})`);
      } else console.log('  no menu here');
      await leaves(p, `${kind} menu`);
      await p.close();
    });
  }

  // The bar hides the button that was pressed: its other-size button goes once that size is on show.
  await part('canvas-other-size', async () => {
    const p = await canvas('canvas-other-size'); await presentCanvas(p);
    console.log('  offered:', await p.guest('const o = doc.querySelector(".dc-present-other"); return o.hidden ? null : o.textContent'));
    await p.click('.dc-present-other'); await sleep(1200);
    console.log('  then:', await p.guest('return doc.querySelector(".dc-present-other").hidden'), await active(p));
    await p.key('ArrowRight'); await sleep(600);
    check((await counter(p)).startsWith('2 '), `Right works after "Show comments at" (${await counter(p)}, ${await active(p)})`);
    await leaves(p, 'other size');
    await p.close();
  });
  await part('canvas-other-size-once', async () => {
    const p = await canvas('canvas-other-size-once');
    // Pricing has a comment at Laptop only: from Phone the bar offers it, and once Laptop is on show there is none to offer.
    await presentCanvas(p);
    await p.click('.dc-present-other'); await sleep(1000);
    await p.key('ArrowRight'); await sleep(1000);
    console.log('  offered:', await counter(p), await p.guest('const o = doc.querySelector(".dc-present-other"); return o.hidden ? null : o.textContent'));
    await p.click('.dc-present-other'); await sleep(1200);
    console.log('  then hidden:', await p.guest('return doc.querySelector(".dc-present-other").hidden'), await active(p));
    await p.key('ArrowRight'); await sleep(600);
    check((await counter(p)).startsWith('3 '), `Right works after the other-size button goes (${await counter(p)}, ${await active(p)})`);
    await leaves(p, 'other size once');
    await p.close();
  });
  await part('canvas-size', async () => {
    for (const how of ['mouse', 'keys', 'escape']) {
      const p = await canvas(`canvas-size-${how}`); await presentCanvas(p);
      const popup = () => p.guest('return doc.querySelector(".dc-present-size .oc-sdk-trigger").getAttribute("aria-expanded") + " " + !!doc.querySelector("[role=listbox]")');
      await p.guest('win.__f = []; win.addEventListener("scroll", (e) => win.__f.push("scroll:" + (e.target.className ?? "document")), true); win.addEventListener("resize", () => win.__f.push("resize")); for (const t of ["focusin", "focusout", "click"]) doc.addEventListener(t, (e) => win.__f.push(t + ":" + e.target.className + ">" + (e.relatedTarget?.className ?? "")), true); return true');
      await p.click('.dc-present-size .oc-sdk-trigger'); await sleep(200);
      console.log(' ', how, 'opened:', await popup(), await active(p), '\n   ', (await p.guest('return win.__f')).join('\n    '));
      await p.shot(`qa2-size-${how}`);
      if (how === 'mouse') await p.click('.dc-present-size [role=option]', { nth: 1 }).catch((e) => check(false, `mouse: the size list stays open to be picked from (${e.message})`));
      else if (how === 'keys') { await p.key('ArrowDown'); await p.key('Enter'); }
      else await p.key('Escape');
      await sleep(1000);
      console.log('  then', await popup(), await active(p), await p.guest('return doc.querySelector(".dc-present-size .oc-sdk-trigger-value")?.textContent'), 'presenting', await on(p));
      await p.key('ArrowRight'); await sleep(600);
      check((await counter(p))?.startsWith('2 '), `${how}: Right works after the size list (${await counter(p)}, ${await active(p)})`);
      await leaves(p, `size ${how}`);
      await p.close();
    }
  });
  await part('canvas-frame', async () => {
    const p = await canvas('canvas-frame'); await presentCanvas(p);
    await p.clickAt(700, 400); await sleep(300);
    console.log('  after a press in the design', await active(p));
    await p.click(NEXT); await sleep(700); await p.clickAt(700, 400); await sleep(200);
    await p.guest('win.__dcFake.unwriteScreen("coffee-subscription", "pricing"); return true'); await sleep(1500);
    console.log('  its screen went', await counter(p), await active(p));
    await p.key('Home'); await sleep(700);
    check((await counter(p)).startsWith('1 '), `Home works after the screen under the focus went (${await counter(p)}, ${await active(p)})`);
    await leaves(p, 'frame');
    await p.close();
  });
  await part('canvas-shrinks', async () => {
    const p = await canvas('canvas-shrinks'); await presentCanvas(p);
    await p.click(NEXT); await sleep(500);
    await p.guest('win.__dcFake.unwriteScreen("coffee-subscription", "checkout"); return true'); await sleep(1200);
    await p.key('ArrowLeft'); await sleep(500);
    check((await counter(p)).startsWith('1 '), `Left works after Next was turned off by the agent (${await counter(p)}, ${await active(p)})`);
    await leaves(p, 'shrinks'); await p.close();
  });
  await part('board-shrinks', async () => {
    const p = await board('board-shrinks'); await presentBoard(p);
    await p.click(NEXT); await sleep(400);
    await change(p, (b) => { b.pages[0].items = b.pages[0].items.filter((i) => i.id !== 'sec_x1'); });
    await p.key('ArrowLeft'); await sleep(400);
    check((await counter(p)).startsWith('1 '), `Left works after the last section went (${await counter(p)}, ${await active(p)})`);
    await p.click(NEXT); await change(p, (b) => { b.pages = b.pages.map((x) => ({ ...x, items: x.items.filter((i) => i.type !== 'section') })); });
    console.log('  no sections left', await counter(p), await active(p));
    await leaves(p, 'board shrinks'); await p.close();
  });
  await part('board-page-gone', async () => {
    const p = await board('board-page-gone'); await presentBoard(p); await p.click(NEXT);
    await change(p, (b) => { b.pages = [{ ...b.pages[0], id: 'pg_other', items: [] }]; });
    console.log('  page gone: presenting', await on(p), await active(p));
    if (await on(p)) await leaves(p, 'page gone');
    check(await p.guest('return doc.activeElement !== doc.body'), 'the focus is somewhere after it closed itself');
    await p.close();
  });
  await part('touch', async () => {
    const p = await board('touch', 2, { width: PHONE.width, height: PHONE.height, device: PHONE.device }); await presentBoard(p, true);
    const tap = async (x, y) => { await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(500); };
    const next = async () => { const r = await p.rect(NEXT); await tap(r.x + r.w / 2, r.y + r.h / 2); };
    await next(); await next(); await next();
    console.log('  tapped to', await counter(p), await active(p));
    await p.key('ArrowLeft'); await sleep(400);
    check((await counter(p)).startsWith('2 '), `keys work after taps to the end (${await counter(p)})`);
    await tap(195, 300); await p.key('Home'); await sleep(400);
    check((await counter(p)).startsWith('1 '), `and after a tap on the section (${await counter(p)}, ${await active(p)})`);
    await leaves(p, 'touch'); console.log('  focus after leaving', await active(p)); await p.close();
  });
  // After leaving, the board has its keys back and Present has none.
  await part('after', async () => {
    const p = await board('after'); await presentBoard(p); await p.click(NEXT); await p.click(NEXT);
    await leaves(p, 'after');
    const cam = await p.guest(`return JSON.stringify(${ED}.view.camera())`);
    await p.key('Tab'); console.log('  Tab after leaving', await active(p));
    await p.clickAt(700, 300); await p.key('s'); await sleep(200);
    check(await p.guest('return !!doc.querySelector(".dc-wb-toolbar [aria-label^=\\"Sticky\\"][aria-pressed=true], .dc-wb-toolbar [aria-label^=\\"Sticky\\"][aria-checked=true]")'), 'S picks the sticky tool again after Present');
    check(typeof cam === 'string', 'camera read'); await p.close();
  });
  // The last open comment is resolved while Pins holds the focus: the bar hides Pins.
  await part('board-pins', async () => {
    const p = await board('board-pins');
    const text = await p.host(`${ITEM}.comments.put('sprint-retro', { kind: 'item', page: 'p_ideas', id: 'st_pair', rect: { x: 320, y: 130, w: 200, h: 200 }, point: { x: 1, y: 0 }, text: 'Pairing' }, 'Check').id`); await sleep(700);
    await presentBoard(p);
    const shown = await p.guest('const n = doc.querySelector(".dc-present-pins"); return !n.hidden');
    check(shown, 'set up: Pins is offered');
    if (shown) {
      await p.click('.dc-present-pins');
      await p.host(`${ITEM}.comments.setStatus('sprint-retro', ${JSON.stringify(text)}, 'resolved'); true`); await sleep(1200);
      console.log('  Pins hidden:', await p.guest('return doc.querySelector(".dc-present-pins").hidden'), await active(p));
      await p.key('ArrowRight'); await sleep(500);
      check((await counter(p)).startsWith('2 '), `Right works after Pins went (${await counter(p)})`);
      await leaves(p, 'pins');
    }
    await p.close();
  });
  // A template picked in the moment between the agent's unreadable write and the board turning read only.
  await part('pick-in-grace', async () => {
    const p = await board('pick-in-grace', 0);
    await p.click('.dc-wb-toolbar [aria-label^="Insert"]'); await p.click('[role=menu] [role=menuitem]', { text: 'Template…' }); await sleep(300);
    const before = await p.guest(`return ${ED}.view.page().items.length`);
    await p.host(`${ITEM}.agentWrite('sprint-retro', '{"schema":"design-chamber/board@9","pages":[]}'); true`); await sleep(900);
    console.log('  at 900 ms read only:', await p.guest(`return ${ED}.doc.state().readOnlyReason`));
    await p.click('.dc-wb-template-sheet [data-template="swot"]'); await sleep(500);
    const say = () => p.guest('return [...doc.querySelectorAll("[role=status],[role=alert]")].map((e) => e.textContent.trim()).filter(Boolean).join(" | ")');
    console.log('  just after:', before, await p.guest(`return ${ED}.view.page().items.length`), await say());
    await sleep(9000);
    console.log('  9 s later:', await p.guest(`return ${ED}.view.page()?.items.length ?? null`), await p.guest(`return ${ED}.doc.state().readOnlyReason`), await say());
    await p.shot('qa2-grace'); await p.close();
  });
};
