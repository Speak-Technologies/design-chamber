// Visual scenario for the free canvas's first-run polish (Phase 4 PR 2 polish pass), 1400 px page, dark and light, on the coffee
// canvas. Per variant:
//  A. a wall the user can arrange says "Drag a board to move it. Tidy up puts them back." once: it fades in over the wall (the
//     wall does not move, the pill takes no presses), is remembered in `arrange-hint`, and goes the moment a board is picked up;
//  B. a board held in the hand is drawn above the boards it passes over (elementsFromPoint mid-drag, one board and a selection);
//  C. a board pushed into the new lane by the user's own drop carries no New chip, while a screen the agent adds afterwards
//     (and whose spot an arranged board already holds) does;
//  D. Dismiss puts the hint away, and a user who has seen it never gets it again; the rail shows it on a first visit too.
// DC_FIRSTRUN_ONLY=<tag regex> limits the variants while iterating.

const VARIANTS = [
  ['page', 1400, 'dark'],
  ['page', 1400, 'light'],
];

const SLUG = 'coffee-subscription';
// Not the zoom floor's pill, which borrows the same look (floor-hint.ts) and is on the rail too.
const HINT = '.dc-arrange-hint:not(.dc-floor-hint)';
const HINT_TEXT = 'Drag a board to move it. Tidy up puts them back.';

export const run = async (helpers) => {
  const { openPage, check, checkSoon, listReady, thumbsReady, wallReady, straight } = helpers;
  const only = process.env.DC_FIRSTRUN_ONLY ? new RegExp(process.env.DC_FIRSTRUN_ONLY) : null;

  const q = (value) => JSON.stringify(value);
  const tools = (p) => {
    const box = (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }`);
    return {
      box,
      board: (id) => box(`.dc-board[data-board="${id}"]`),
      centre: (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 }),
      shown: () => p.guest(`return doc.querySelector(${q(HINT)})?.dataset.shown === 'true'`),
      stored: () => p.host(`JSON.stringify(window.__host.storageGet('arrange-hint') ?? null)`),
      chips: () => p.guest(`return [...doc.querySelectorAll('.dc-label')].filter((l) => l.querySelector('.dc-arrange-new')).map((l) => l.querySelector('.dc-label-name')?.textContent?.trim() ?? l.textContent.trim())`),
      /** The boards under a point, topmost first. */
      stack: (x, y) => p.guest(`return doc.elementsFromPoint(${x}, ${y}).map((n) => n.closest?.('.dc-board')?.dataset.board ?? null).filter(Boolean).filter((id, i, all) => all.indexOf(id) === i)`),
    };
  };
  const press = (p, from, mods = 0) => p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', buttons: 1, clickCount: 1, modifiers: mods });
  const moveTo = async (p, from, to, steps = 8) => {
    for (let step = 1; step <= steps; step += 1) {
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + ((to.x - from.x) * step) / steps, y: from.y + ((to.y - from.y) * step) / steps, button: 'left', buttons: 1 });
    }
  };
  const release = (p, at) => p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', buttons: 0, clickCount: 1 });

  const openCanvas = async (label, theme, extra = {}) => {
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme, label, ...extra });
    await listReady(p);
    await thumbsReady(p);
    await p.click(`.dc-card[data-slug="${SLUG}"] .dc-card-main`);
    await wallReady(p, 6);
    return p;
  };

  for (const [kind, width, theme] of VARIANTS) {
    const tag = `${kind}-${width}-${theme}-first-run`;
    if (only && !only.test(tag)) continue;
    console.log(tag);

    // ---- A, B, C: a first visit
    {
      const p = await openCanvas(tag, theme);
      const t = tools(p);
      const wallBefore = await t.box('.dc-wall');
      check(!(await t.shown()), `${tag}: the hint is not there the moment the wall opens`);
      await checkSoon(() => t.shown(), `${tag}: the hint fades in once the wall is calm`, 4000);
      check(straight(await p.guest(`return doc.querySelector(${q(HINT + ' .dc-arrange-hint-text')})?.textContent?.trim() ?? null`)) === HINT_TEXT, `${tag}: it says how to move a board`);
      check((await t.stored()) === 'true', `${tag}: and is remembered in arrange-hint`);
      const wallAfter = await t.box('.dc-wall');
      check(JSON.stringify(wallBefore) === JSON.stringify(wallAfter), `${tag}: the wall did not move or resize for it`);
      check((await p.guest(`return getComputedStyle(doc.querySelector(${q(HINT)})).pointerEvents`)) === 'none', `${tag}: the pill takes no presses`);
      check((await p.guest(`return doc.querySelector(${q(HINT)}).getAttribute('role')`)) === 'status', `${tag}: and is announced politely`);
      await p.shot(`${tag}-A-hint`);

      // B: pick up Home and carry it over Pricing
      const home = await t.board('home@laptop');
      const pricing = await t.board('pricing@laptop');
      const from = t.centre(home);
      const to = t.centre(pricing);
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x, y: from.y });
      await press(p, from);
      await moveTo(p, from, to, 10);
      await p.settle(200);
      check(!(await t.shown()), `${tag}: the hint goes the moment a board is picked up`);
      const stack = await t.stack(to.x, to.y);
      check(stack[0] === 'home@laptop' && stack.includes('pricing@laptop'), `${tag}: the held board is drawn above the one it passes over (${stack.join(' over ')})`);
      check(await p.guest(`return doc.querySelector('.dc-board[data-board="home@laptop"]').dataset.lifted === 'true'`), `${tag}: it is marked lifted while it is held`);
      check((await p.guest(`return getComputedStyle(doc.querySelector('.dc-board[data-board="home@laptop"]')).cursor`)) === 'grabbing', `${tag}: with the closed hand`);
      await p.shot(`${tag}-B-held-over`);
      await release(p, to);
      await p.settle(500);
      check(!(await p.guest(`return !!doc.querySelector('.dc-board[data-lifted]')`)), `${tag}: nothing stays lifted after the drop`);

      // C: Pricing was pushed to the new lane by that drop; it was on the wall already, so it is not New
      const pushed = await p.guest(`return doc.querySelector('.dc-board[data-board="pricing@laptop"]') !== null`);
      check(pushed, `${tag}: Pricing is still on the wall`);
      check((await t.chips()).length === 0, `${tag}: a board displaced by the user's own drop carries no New chip (${(await t.chips()).join(', ') || 'none'})`);
      await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
      await p.settle(500);
      await p.shot(`${tag}-C1-displaced`);

      // The agent adds a screen whose spot is taken: that one is New
      await p.guest(`win.__dcFake.addFlow(${q(SLUG)}, null, [{ id: 'extra', title: 'Extra', viewports: ['laptop'] }], 1); return true`);
      await checkSoon(async () => (await t.board('extra@laptop')) !== null, `${tag}: the agent's new screen shows`);
      await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
      await p.settle(500);
      // An arranged board already holds the spot the new screen would take (the layout changed from another window), so the
      // new screen lands in the new lane: nobody has seen it yet.
      const extra = await t.board('extra@laptop');
      const wallNow = await t.box('.dc-wall');
      const at = await p.guest(`const m = new DOMMatrixReadOnly(getComputedStyle(doc.querySelector('.dc-wall-world')).transform); return { s: m.a, x: m.e, y: m.f }`);
      const worldX = Math.round((extra.x - wallNow.x - at.x) / at.s) - 20;
      const worldY = Math.round((extra.y - wallNow.y - at.y) / at.s) - 40;
      await p.guest(`const t = JSON.parse(win.__dcFake.layout.text(${q(SLUG)}) ?? '{}'); t.boards = { ...(t.boards ?? {}), 'a:checkout@laptop': { wall: 'main', x: ${worldX}, y: ${worldY} } }; win.__dcFake.layout.set(${q(SLUG)}, JSON.stringify(t)); win.__dcFake.writeFile(${q(SLUG)}, 'design.json'); return true`);
      await p.settle(600);
      await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
      await p.settle(500);
      const names = await t.chips();
      check(names.length > 0 && names.every((name) => name.includes('Extra')), `${tag}: a screen the agent added carries New, and only that one (${names.join(', ') || 'none'})`);
      await p.shot(`${tag}-C2-agent-new`);
      // Picking it (Shift+click, no comment) is seeing it: the chip goes for good
      const onWall = t.centre(await t.board('extra@laptop'));
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: onWall.x, y: onWall.y, modifiers: 8 });
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: onWall.x, y: onWall.y, button: 'left', buttons: 1, clickCount: 1, modifiers: 8 });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: onWall.x, y: onWall.y, button: 'left', buttons: 0, clickCount: 1, modifiers: 8 });
      await checkSoon(async () => (await t.chips()).length === 0, `${tag}: selecting it clears its New chip`);
      await p.close();
    }

    // ---- D: Dismiss, remembered, and on the rail too
    {
      const p = await openCanvas(`${tag}-dismiss`, theme);
      const t = tools(p);
      await checkSoon(() => t.shown(), `${tag}: the hint shows on a first visit`, 4000);
      await p.click(`${HINT} .dc-iconbtn`);
      await checkSoon(async () => !(await t.shown()), `${tag}: Dismiss puts it away`);
      await p.close();
    }
    {
      const p = await openCanvas(`${tag}-seen`, theme, { storage: { 'arrange-hint': true } });
      const t = tools(p);
      await p.settle(2600);
      check(!(await t.shown()), `${tag}: a user who has seen it never gets it again`);
      await p.close();
    }
    {
      const p = await openPage({ width: 480, height: 760, surface: 'panel', theme, label: `${tag}-rail`, storage: { 'place:panel': { slug: SLUG } } });
      await wallReady(p, 1);
      await p.settle(2600);
      check(await p.guest(`return !!doc.querySelector('.dc-wall')`), `${tag}: the rail shows the wall`);
      check(await p.guest(`return !!doc.querySelector(${q(HINT)})`), `${tag}: the rail shows it on a first visit`);
      await p.close();
    }
  }
};
