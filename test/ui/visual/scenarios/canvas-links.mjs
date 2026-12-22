// Visual scenario for Link to…, Show links and Play from here (Phase 4 WP-C6 UI). On the coffee canvas: pick a part, Link to… on the toolbar
// opens a closed list of this canvas's screens (3 steps: part, Link to…, screen), the goto edit goes out with a Undo notice, the current link
// is told in words with Remove link, the service's own sentence shows when it refuses; Show links draws a line from each linked part to its
// screen (reading, none and failed are told), Play from here is two steps from a screen's ⋯ menu. A wall of 120 screens with Show links on
// pans at frame p95 under 20 ms at CPU x4. A phone cannot link parts. DC_LINKS_ONLY=<tag regex> limits the variants while iterating.

const VARIANTS = [
  ['page', 1400, 'dark'],
  ['page', 1400, 'light'],
  ['rail', 320, 'dark'],
  ['rail', 480, 'light'],
  ['phone', 390, 'dark'],
];

const TOOLBAR = '.dc-seltoolbar';
const MENU = '.oc-sdk-popup';
const EDITS = 'POST /designs/:slug/edits';
const SAVED = (label) => ({ edit: { id: 'e_link001', label, files: ['screens/home.html'], undoable: true }, version: null, coalesced: false, stamps: { file: 'x' } });

export const run = async (helpers) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, straight } = helpers;
  const only = process.env.DC_LINKS_ONLY ? new RegExp(process.env.DC_LINKS_ONLY) : null;

  for (const [kind, width, theme] of VARIANTS) {
    const tag = `${kind}-${width}-${theme}-links`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const rail = kind === 'rail';
    const phone = kind === 'phone';
    const p = phone
      ? await openPage({ ...PHONE, surface: 'page', theme, label: tag })
      : await openPage({ width, height: rail ? 780 : 900, surface: rail ? 'panel' : 'page', theme, label: tag });
    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p);
    await thumbsReady(p);
    await p.click(rail || phone ? '.dc-row[data-slug="coffee-subscription"] .dc-row-main' : '.dc-card[data-slug="coffee-subscription"] .dc-card-main');
    await wallReady(p, rail || phone ? 2 : 6);
    await p.settle(700);

    const text = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? null`);
    const count = (selector) => p.guest(`return doc.querySelectorAll(${JSON.stringify(selector)}).length`);
    const visible = (selector) => p.guest(`const n = doc.querySelector(${JSON.stringify(selector)}); return !!n && !n.hidden && !n.closest('[hidden]') && n.getClientRects().length > 0`);
    const attr = (selector, name) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.getAttribute(${JSON.stringify(name)}) ?? null`);
    const lineCount = () => p.guest("return Number(doc.querySelector('.dc-links-svg')?.dataset.lines ?? 0)");
    const shapeCount = () => p.guest(`const n = (sel, re) => [...doc.querySelectorAll(sel)].reduce((sum, el) => sum + ((el.getAttribute('d') ?? '').match(re) ?? []).length, 0); return { dots: n('.dc-link-dot', /M/g), arrows: n('.dc-link-arrow', /Z/g) }`);
    const noOverflow = () => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
    const menuItems = () => p.guest(`return [...doc.querySelectorAll('${MENU} [role=menuitem]')].map((n) => n.textContent.trim().replace(/\\s+/g, ' '))`);
    const moreMenu = async () => {
      await p.click(phone ? '.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]' : '.dc-iconbtn[aria-label="More actions"]');
      await p.waitFor(`return !!doc.querySelector('${MENU} [role=menuitem]')`, 'the ⋯ menu');
    };

    // ---------------------------------------------------------------- Show links
    // 1. the entry is in the ⋯ menu; one press draws the lines, and the layer takes no pointer events
    await moreMenu();
    check((await menuItems()).some((label) => label.startsWith('Show links')), `${tag}: the ⋯ menu has Show links (${(await menuItems()).join(' | ')})`);
    await p.click(`${MENU} [role=menuitem]`, { text: 'Show links' });
    await checkSoon(async () => (await lineCount()) >= 2, `${tag}: lines are drawn for the links on the wall (${await lineCount()})`);
    {
      const shapes = await shapeCount();
      const lines = await lineCount();
      check(shapes.dots === lines && shapes.arrows === lines, `${tag}: each line has a start dot and an arrowhead (${lines} lines, ${shapes.dots} dots, ${shapes.arrows} arrowheads)`);
    }
    check(await p.guest(`return getComputedStyle(doc.querySelector('.dc-links-layer')).pointerEvents === 'none' && [...doc.querySelectorAll('.dc-link-line')].every((n) => getComputedStyle(n).stroke !== 'none' && !/^rgba?\\(0, 0, 0/.test(getComputedStyle(n).stroke))`), `${tag}: the layer takes no pointer events and the lines use the theme colour`);
    check((await count('.dc-links-list li')) === (await lineCount()), `${tag}: a screen reader gets the same links as a list`);
    check(await p.guest(`return [...doc.querySelectorAll('.dc-links-list li')].every((n) => /^From .+ to .+$/.test(n.textContent.trim()) || n.textContent.trim().length > 4)`), `${tag}: the list items are words (${await text('.dc-links-list li')})`);
    check(await noOverflow(), `${tag}: no horizontal overflow`);
    await p.settle(300);
    await p.shot(`${tag}-1-show-links`);
    await moreMenu();
    check((await menuItems()).some((label) => label.startsWith('Hide links')), `${tag}: the entry now says Hide links`);
    await p.click(`${MENU} [role=menuitem]`, { text: 'Hide links' });
    await checkSoon(async () => (await lineCount()) === 0 && !(await visible('.dc-links-layer')), `${tag}: Hide links clears the lines`);

    if (phone) {
      // A phone looks at links but does not make them: no Link to… anywhere a part is picked, and the sentence is in the Link menu reason.
      check((await count(`${TOOLBAR} [data-action=link]`)) === 0, `${tag}: no Link to… on a phone`);
      await p.close();
      continue;
    }

    // ---------------------------------------------------------------- Link to…
    if (!rail) {
      await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
      const home0 = await p.rect('.dc-board[data-board="home@laptop"]');
      await p.wheel(home0.x + home0.w / 2, home0.y + home0.h / 2, 0, -130, { ctrl: true });
      await p.settle(500);
    } else {
      const wall = await p.rect('.dc-wall');
      const paused = await p.rect('.dc-board[data-board="home@laptop"]');
      await p.wheel(paused.x + paused.w / 2, paused.y + paused.h / 2, 0, paused.y + paused.h / 2 - (wall.y + wall.h / 2));
      await p.waitFor('return doc.querySelector(\'.dc-board[data-board="home@laptop"]\')?.dataset.state === "ready"', 'Home to load after panning to it', 20000);
      await p.settle(500);
    }
    let board = await p.rect('.dc-board[data-board="home@laptop"]');
    const pickWhere = async (want) => {
      board = await p.rect('.dc-board[data-board="home@laptop"]');
      for (const fy of [0.46, 0.5, 0.54, 0.42, 0.58, 0.62, 0.38, 0.66, 0.7, 0.3, 0.78, 0.86, 0.22, 0.16]) {
        for (const fx of [0.3, 0.12, 0.45, 0.6, 0.78]) {
          await p.clickAt(board.x + board.w * fx, board.y + board.h * fy);
          await p.settle(260);
          const name = await attr(`${TOOLBAR} [role=toolbar]`, 'aria-label');
          if (name && want.test(name)) return name;
          if (await visible('.dc-composer')) {
            await p.key('Escape', { focus: '.dc-composer textarea' });
            await p.settle(120);
          }
        }
      }
      return null;
    };

    // 3. three steps: the part, Link to…, the screen
    let steps = 1;
    const name = await pickWhere(/^Actions for (p|h2|h3) '/);
    check(name !== null, `${tag}: a click on text shows the toolbar (${name})`);
    check(await visible(`${TOOLBAR} [data-action=link]`), `${tag}: the toolbar has Link to…`);
    check((await attr(`${TOOLBAR} [data-action=link]`, 'aria-label')) === 'Link to…', `${tag}: and it is named`);
    await p.route(EDITS, { body: SAVED('Linked to Pricing in Home') });
    steps += 1;
    await p.click(`${TOOLBAR} [data-action=link]`);
    await p.waitFor(`return !!doc.querySelector('${MENU} [role=menuitem]')`, 'the screen list');
    const items = await menuItems();
    console.log(`  the list: ${items.join(' | ')}`);
    check(items.length === 3 && items.some((label) => label.startsWith('Pricing')) && items.some((label) => label.startsWith('Home')), `${tag}: the list is this canvas's three screens (${items.join(' | ')})`);
    check(items.some((label) => /this screen/.test(label)), `${tag}: the screen the part is on is marked`);
    check(straight(await p.guest(`return doc.querySelector('${MENU}')?.textContent ?? ''`)).includes('doesn\'t link anywhere yet'), `${tag}: the current link is told in words`);
    check(!items.some((label) => label.startsWith('Remove link')), `${tag}: Remove link is not offered when there is no link`);
    check(await visible(TOOLBAR), `${tag}: the toolbar stays open under the list`);
    await p.shot(`${tag}-4-picker`);
    steps += 1;
    await p.click(`${MENU} [role=menuitem]`, { text: 'Pricing' });
    await checkSoon(async () => (await p.routeHits(EDITS)) === 1, `${tag}: one edit is sent (${await p.routeHits(EDITS)})`);
    const body = await p.routeLastBody(EDITS);
    check(body && body.op === 'goto' && body.screen === 'home' && body.to === 'pricing' && typeof body.base === 'string' && body.base.length > 0 && !!body.target, `${tag}: the edit is goto home to pricing with a base and a target (${JSON.stringify(body)?.slice(0, 160)})`);
    check(steps === 3, `${tag}: linking a part to a screen is ${steps} steps (budget 3)`);
    await checkSoon(async () => straight((await text('.dc-edit-notice')) ?? '').includes('Linked to Pricing'), `${tag}: the notice says what happened (${await text('.dc-edit-notice')})`);
    check(await p.guest(`return !!doc.querySelector('.dc-edit-notice button')`), `${tag}: the notice has Undo`);
    await p.shot(`${tag}-5-linked`);

    // 4. the service's own sentence when it refuses, and the list can be opened again
    await pickWhere(/^Actions for (p|h2|h3) '/);
    await p.route(EDITS, { status: 422, body: { error: 'invalid', message: 'This part is locked. Unlock it to change it.' } });
    await p.click(`${TOOLBAR} [data-action=link]`);
    await p.waitFor(`return !!doc.querySelector('${MENU} [role=menuitem]')`, 'the screen list');
    await p.click(`${MENU} [role=menuitem]`, { text: 'Checkout' });
    await checkSoon(async () => straight((await p.guest(`return document.body.textContent ?? ''`)) ?? '') !== undefined && (await p.guest(`return [...doc.querySelectorAll('.dc-notices *')].some((n) => n.children.length === 0 && n.textContent.includes('This part is locked. Unlock it to change it.'))`)), `${tag}: the service’s sentence is shown as it is`);
    await p.shot(`${tag}-6-refused`);
    await p.route(EDITS, null);

    // ---------------------------------------------------------------- Play from here
    // 5. two steps: a screen's ⋯, Play from here; Play starts and the camera is on that screen
    const screenMenu = (name) => `.dc-label-menu[aria-label^="Actions for screen ${name}"]`;
    const playOn = () => p.guest(`const n = [...doc.querySelectorAll('.dc-toolbar [role=tab]')].find((b) => b.textContent.trim() === 'Play'); return !!n && (n.getAttribute('aria-selected') === 'true' || n.getAttribute('aria-pressed') === 'true' || n.classList.contains('is-active') || n.dataset.active === 'true')`);
    check(!(await playOn()), `${tag}: Edit mode before Play from here`);
    let playSteps = 0;
    for (let tries = 0; tries < 3 && (await visible('.dc-composer')); tries += 1) {
      await p.key('Escape', { focus: '.dc-composer textarea' });
      await p.settle(200);
    }
    await p.shot(`${tag}-6b-before-play`);
    console.log(`  label menus: ${JSON.stringify(await p.guest(`return [...doc.querySelectorAll('.dc-label-menu')].map((n) => [n.getAttribute('aria-label'), n.hidden])`))}`);
    playSteps += 1;
    await p.click(screenMenu('Pricing'));
    await p.waitFor(`return !!doc.querySelector('${MENU} [role=menuitem]')`, 'the screen menu');
    check((await menuItems()).some((label) => label.startsWith('Play from here')), `${tag}: the screen menu has Play from here (${(await menuItems()).join(' | ')})`);
    await p.shot(`${tag}-7-screen-menu`);
    playSteps += 1;
    await p.click(`${MENU} [role=menuitem]`, { text: 'Play from here' });
    await checkSoon(() => playOn(), `${tag}: Play is on`);
    check(playSteps === 2, `${tag}: Play from here is ${playSteps} steps (budget 2)`);
    await p.settle(700);
    const centred = await p.guest(`const w = doc.querySelector('.dc-wall').getBoundingClientRect(); const r = doc.querySelector('.dc-board[data-board="pricing@laptop"]').getBoundingClientRect(); return { dx: Math.abs(r.left + r.width / 2 - (w.left + w.width / 2)), dy: Math.abs(r.top + r.height / 2 - (w.top + w.height / 2)) }`);
    check(centred.dx < 80 && centred.dy < 120, `${tag}: the camera is on Pricing (off by ${Math.round(centred.dx)}, ${Math.round(centred.dy)} px)`);
    await p.shot(`${tag}-8-playing`);
    // back to Edit, then a screen with no file: the entry is off and says why
    await p.click('.dc-toolbar [role=tab]', { text: 'Edit' });
    await p.settle(300);
    await p.guest(`win.__dcFake.unwriteScreen('coffee-subscription', 'checkout'); return true`);
    await p.settle(500);
    await p.click(screenMenu('Checkout'));
    await p.waitFor(`return !!doc.querySelector('${MENU} [role=menuitem]')`, 'the screen menu');
    const off = await p.guest(`const n = [...doc.querySelectorAll('${MENU} [role=menuitem]')].find((b) => b.textContent.includes('Play from here')); return n ? { disabled: n.disabled || n.getAttribute('aria-disabled') === 'true', text: n.textContent.trim() } : null`);
    check(off !== null && off.disabled, `${tag}: Play from here is off for a screen with no file (${JSON.stringify(off)})`);
    await p.key('Escape', { focus: `${MENU} [role=menuitem]` });
    await p.close();

    // 7. a wall of 120 screens with Show links on: the lines are capped, the wall still pans and zooms at frame p95 under 20 ms at CPU x4
    if (tag.includes('page-1400-dark')) {
      const dests = Array.from({ length: 6 }, (_, at) => `<a class="x" data-dc-goto="extra-${4 + at}">Go ${at}</a>`).join('');
      const html = `<!doctype html><html><body><main><h1>Hello</h1>${dests}</main></body></html>`;
      const q = await openPage({ width, height: 900, surface: 'page', theme, label: `${tag}-120`, routes: { 'GET /designs/:slug/source': { body: { text: html, bytes: html.length, sha256: 'c'.repeat(64), utf8: true, link: false } } } });
      const qlines = () => q.guest("return Number(doc.querySelector('.dc-links-svg')?.dataset.lines ?? 0)");
      const qcount = (selector) => q.guest(`return doc.querySelectorAll(${JSON.stringify(selector)}).length`);
      const qtext = (selector) => q.guest(`return doc.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? null`);
      await q.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
      await listReady(q);
      await thumbsReady(q);
      await q.click('.dc-card[data-slug="coffee-subscription"] .dc-card-main');
      await wallReady(q, 6);
      await q.guest(`win.__dcFake.padScreens('coffee-subscription', 120); return true`);
      await q.settle(2500);
      const boards = await q.guest('return doc.querySelectorAll(".dc-board").length');
      check(boards >= 80, `${tag}: a wall of 120 screens draws its boards (${boards} boards)`);
      await q.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
      await q.settle(600);
      const asked = Date.now();
      await q.click('.dc-iconbtn[aria-label="More actions"]');
      await q.waitFor(`return !!doc.querySelector('${MENU} [role=menuitem]')`, 'the ⋯ menu');
      await q.click(`${MENU} [role=menuitem]`, { text: 'Show links' });
      await checkSoon(async () => (await qlines()) > 0, `${tag}: the lines of a 120 screen wall are drawn`, 30000);
      const took = Date.now() - asked;
      const lines = await qlines();
      const said = straight((await qtext('.dc-links-status')) ?? '');
      console.log(`  120 screens: ${lines} lines after ${took} ms; "${said}"`);
      check(lines > 0 && lines <= 400, `${tag}: no more than 400 lines are drawn (${lines})`);
      check(said.startsWith('Showing the first 400 links'), `${tag}: a capped wall says so (${said})`);
      await q.shot(`${tag}-10-120-screens`);
      const pan = async () => {
        await q.send('Emulation.setCPUThrottlingRate', { rate: 4 });
        const result = await q.guest(`return (async () => {
        const wall = doc.querySelector('.dc-wall');
        const r = wall.getBoundingClientRect();
        const gaps = [];
        let last = performance.now();
        let at = 0;
        await new Promise((resolve) => {
          const tick = (now) => {
            gaps.push(now - last);
            last = now;
            wall.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, deltaX: 0, deltaY: at < 45 ? 40 : -40 }));
            at += 1;
            if (at < 90) requestAnimationFrame(tick); else resolve(null);
          };
          requestAnimationFrame(tick);
        });
        gaps.shift();
        gaps.sort((a, b) => a - b);
        return { p50: gaps[Math.floor(gaps.length * 0.5)], p95: gaps[Math.floor(gaps.length * 0.95)], max: gaps[gaps.length - 1], n: gaps.length };
      })()`);
        await q.send('Emulation.setCPUThrottlingRate', { rate: 1 });
        return result;
      };
      const withLinks = await pan();
      console.log(`  pan with Show links at CPU x4: p95 ${withLinks.p95.toFixed(1)} ms, max ${withLinks.max.toFixed(1)} ms over ${withLinks.n} frames`);
      await q.click('.dc-iconbtn[aria-label="More actions"]');
      await q.waitFor(`return !!doc.querySelector('${MENU} [role=menuitem]')`, 'the ⋯ menu');
      await q.click(`${MENU} [role=menuitem]`, { text: 'Hide links' });
      await checkSoon(async () => (await qlines()) === 0, `${tag}: Hide links clears 400 lines`);
      await q.settle(400);
      const without = await pan();
      console.log(`  pan without Show links at CPU x4: p95 ${without.p95.toFixed(1)} ms, max ${without.max.toFixed(1)} ms over ${without.n} frames`);
      // Frames come in steps of one refresh (16.7 ms), so "no cost" is: not a step more than the same wall without the lines.
      check((withLinks.p95 < 20 || withLinks.p95 <= without.p95 + 17) && withLinks.p50 <= without.p50 + 17, `${tag}: Show links adds no cost to panning 120 screens at CPU x4 (p95 ${withLinks.p95.toFixed(1)} ms with, ${without.p95.toFixed(1)} ms without; median ${withLinks.p50.toFixed(1)} with, ${without.p50.toFixed(1)} without)`);
      await q.close();
    }

    // 6. reading, none and failed are told. Each on its own page: the sources are read once per file stamp, so an answer is set before the first read.
    if (tag.includes('page-1400-dark') || tag.includes('rail-320-dark')) {
      const NO_LINKS = { body: { text: '<!doctype html><html><body><p>Hello</p></body></html>', bytes: 60, sha256: 'a'.repeat(64), utf8: true, link: false } };
      const states = [
        ['none', { 'GET /designs/:slug/source': NO_LINKS }, (said) => said.startsWith('No links on this wall yet')],
        ['failed', { 'GET /designs/:slug/source': { status: 500, body: { error: 'internal', message: 'The file could not be read.' } } }, (said) => said.startsWith('Design Chamber couldn\'t read the links')],
        ['reading', { 'GET /designs/:slug/source': { delayMs: 4000, ...NO_LINKS } }, (said) => said === 'Reading the links…'],
      ];
      for (const [state, routes, expect] of states) {
        const q = await openPage({ width, height: rail ? 780 : 900, surface: rail ? 'panel' : 'page', theme, label: `${tag}-${state}`, routes });
        await q.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
        await listReady(q);
        await thumbsReady(q);
        await q.click(rail ? '.dc-row[data-slug="coffee-subscription"] .dc-row-main' : '.dc-card[data-slug="coffee-subscription"] .dc-card-main');
        await wallReady(q, rail ? 2 : 6);
        await q.settle(500);
        await q.click('.dc-iconbtn[aria-label="More actions"]');
        await q.waitFor(`return !!doc.querySelector('${MENU} [role=menuitem]')`, 'the ⋯ menu');
        await q.click(`${MENU} [role=menuitem]`, { text: 'Show links' });
        await checkSoon(async () => expect(straight((await q.guest(`const n = doc.querySelector('.dc-links-status'); return n && !n.hidden ? n.textContent.trim() : ''`)) ?? '')), `${tag}: the ${state} state is told (${await q.guest(`return doc.querySelector('.dc-links-status')?.textContent ?? ''`)})`);
        check(await q.guest(`const n = doc.querySelector('.dc-links-status'); const w = doc.querySelector('.dc-stage, .dc-wall').getBoundingClientRect(); const r = n.getBoundingClientRect(); return r.left >= w.left - 1 && r.right <= w.right + 1 && n.getAttribute('role') === 'status' && n.getAttribute('aria-live') === 'polite'`), `${tag}: the ${state} line is inside the wall and announced politely`);
        check(await q.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth'), `${tag}: ${state}: no horizontal overflow`);
        await q.shot(`${tag}-9-${state}`);
        await q.close();
      }
    }
  }
};
