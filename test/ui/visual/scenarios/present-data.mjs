// Visual scenario for Present on a design with saved page data (documentation/features/saved-page-data.md, "Present"):
// the full-screen page, the rail at 480 and a phone. Every screen of the coffee canvas keeps one tick in localStorage
// (`paid`), and Pricing counts its own loads in `pricing-loads` as it loads (fake-docs.ts `withPageDataDemo`). The viewer's
// wall behind Present holds the same screens, so the count is read before Present starts and compared after.
//
// A design frame cannot be read from outside, so each screen is asked what it shows by pressing its tick: a press on a
// ticked box saves '0', a press on an unticked one saves '1'. Per variant:
//   - Pricing waits loaded beside Home and has saved nothing (a screen that is not on stage cannot change the data);
//   - a tick on Home, then Next: Pricing shows the tick, and its own write on load is saved now that it is on stage;
//   - Back: Home shows what Pricing saved; End (a far jump): Checkout shows what Home saved; Previous: Pricing again;
//   - a move with nothing saved since the screen left swaps at once, with no reload;
//   - no move ever shows a blank stage: the old screen stays up until the new one is ready.
// DC_PRESENT_DATA_ONLY=<tag regex> limits the variants while iterating.

const SLUG = 'coffee-subscription';
const MENU = '.dc-popup[role="menu"]';
const CURRENT = '.dc-present .dc-board[data-present=current]';

export const run = async (helpers) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, sleep } = helpers;
  const only = process.env.DC_PRESENT_DATA_ONLY ? new RegExp(process.env.DC_PRESENT_DATA_ONLY) : null;
  const variants = [
    ['page', 1400, 'dark'],
    ['rail', 480, 'light'],
    ['phone', 390, 'dark'],
  ];

  for (const [kind, width, theme] of variants) {
    const tag = `${kind}-${width}-${theme}-present-data`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const page = kind === 'page';
    const phone = kind === 'phone';
    const p = phone
      ? await openPage({ ...PHONE, surface: 'page', theme, label: tag })
      : await openPage({ width, height: page ? 900 : 780, surface: page ? 'page' : 'panel', theme, label: tag });

    const q = (selector) => JSON.stringify(selector);
    const counter = () => p.guest(`return doc.querySelector('.dc-present-counter')?.textContent?.trim() ?? null`);
    const stageKey = (key) => p.key(key, { focus: '.dc-present .dc-wall' });
    const saved = async (key) => (await p.guest(`return win.__dcFake.pageState.items(${q(SLUG)}).find((entry) => entry[0] === ${q(key)})?.[1] ?? null`));
    const arrive = async (screen, n) => {
      await checkSoon(async () => (await counter()) === `${n} / 3`, `${tag}: the counter reads ${n} / 3`);
      await p.waitFor(`return !!doc.querySelector('${CURRENT}[data-state=ready][data-board^="${screen}@"]') && !doc.querySelector('.dc-present .dc-board:is([data-present=leaving], [data-present=fading])')`, `${screen} alone on stage`, 20000);
      // The frame's own script has drawn its tick and its storage is listening.
      await sleep(500);
    };
    // The tick every screen keeps pinned bottom-left of its frame; the frame is scaled to the stage.
    const pressTick = async () => {
      const spot = await p.guest(`const f = doc.querySelector('${CURRENT} .dc-frame'); const r = f.getBoundingClientRect(); const s = r.width / f.offsetWidth; const x = r.left + 70 * s; const y = r.bottom - 38 * s; return { x, y, own: doc.elementFromPoint(x, y) === f }`);
      check(spot.own, `${tag}: the tick's place is the screen's own (nothing of Present covers it)`);
      await p.clickAt(spot.x, spot.y);
    };
    // Every animation frame of a move: a stage with no ready screen and no old screen held over it is a blank one.
    const watch = () =>
      p.guest(`win.__blank = []; const t0 = performance.now(); const tick = () => { const st = doc.querySelector('.dc-present'); if (!st) return; const cur = st.querySelector('.dc-board[data-present=current]'); const held = st.querySelector('.dc-board:is([data-present=leaving], [data-present=fading])'); win.__blank.push((held ? 'held' : 'alone') + ':' + (cur?.dataset.state ?? 'none')); if (performance.now() - t0 < 2500) win.requestAnimationFrame(tick); }; win.requestAnimationFrame(tick); return true`);
    const watched = async (what) => {
      const runs = await p.guest(`const out = []; for (const s of win.__blank) { if (!out.length || out.at(-1).s !== s) out.push({ s, n: 1 }); else out.at(-1).n += 1; } return out.map((o) => o.s + ' x' + o.n).join(', ')`);
      console.log(`  ${tag}: frames of ${what}: ${runs}`);
      check(runs.length > 0 && !/alone:(loading|idle|none)/.test(runs), `${tag}: ${what} never shows a blank stage (${runs})`);
      return runs;
    };

    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p);
    await thumbsReady(p);
    if (phone) await p.waitFor('return doc.querySelector(".dc-app")?.dataset.variant === "phone-page"', 'the phone layout');
    await p.guest(`win.__dcFake.pageState.demo(${q(SLUG)}); return true`);
    await p.click(page ? `.dc-card[data-slug="${SLUG}"] .dc-card-main` : `.dc-row[data-slug="${SLUG}"] .dc-row-main`);
    await wallReady(p, page ? 6 : 1);
    await p.settle(400);
    // The wall's own Pricing boards have loaded and saved their count (a save takes a second at most).
    await sleep(1800);
    const loadsBefore = Number((await saved('pricing-loads')) ?? 0);

    if (page) await p.click('.dc-present-entry .oc-sdk-btn', { text: 'Present' });
    else if (!phone) await p.click('.dc-toolbar-tools .dc-present-entry');
    else {
      await p.click('.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]');
      await p.waitFor(`return !!doc.querySelector(${q(MENU)})`, 'the More actions menu');
      await p.click(`${MENU} [role=menuitem]`, { text: 'Present' });
    }
    await arrive('home', 1);

    // 1. Pricing waits loaded beside Home. It wrote as it loaded, and none of that is saved: it is not on stage.
    await p.waitFor(`return !!doc.querySelector('.dc-present .dc-board[data-present=spare][data-state=ready][data-board^="pricing@"]')`, 'Pricing to wait loaded beside Home', 20000);
    await sleep(1800);
    const loadsWaiting = Number((await saved('pricing-loads')) ?? 0);
    check(loadsWaiting === loadsBefore, `${tag}: a screen waiting out of sight has saved nothing (pricing-loads was ${loadsBefore}, is ${loadsWaiting})`);

    // 2. a tick on Home, then Next: Pricing shows the tick
    await pressTick();
    await checkSoon(async () => (await saved('paid')) === '1', `${tag}: the tick on Home is saved`, 9000);
    await p.shot(`${tag}-1-home-ticked`);
    await watch();
    await stageKey('ArrowRight');
    await arrive('pricing', 2);
    await watched('Next onto a screen that was preloaded before the tick');
    // The stage keeps the keyboard for the whole of Present, with no ring drawn around the slide.
    const ring = await p.guest(`const w = doc.querySelector('.dc-present .dc-wall'); return { focused: w.matches(':focus-visible'), shadow: getComputedStyle(w).boxShadow }`);
    check(ring.focused && ring.shadow === 'none', `${tag}: the focused stage has no frame around it (${JSON.stringify(ring)})`);
    await checkSoon(async () => Number(await saved('pricing-loads')) === loadsBefore + 1, `${tag}: what Pricing writes as it loads is saved once, when it is on stage`, 9000);
    await p.shot(`${tag}-2-pricing-shows-tick`);
    await pressTick();
    await checkSoon(async () => (await saved('paid')) === '0', `${tag}: Pricing showed the tick made on Home (a press unticked it)`, 5000);

    // 3. Back: Home shows what Pricing saved (unticked)
    await watch();
    await stageKey('ArrowLeft');
    await arrive('home', 1);
    await watched('Back onto the screen that was on show before');
    await pressTick();
    await checkSoon(async () => (await saved('paid')) === '1', `${tag}: Home showed what Pricing saved (a press ticked it)`, 5000);

    // 4. a far jump: Checkout shows what Home saved (ticked)
    await watch();
    await stageKey('End');
    await arrive('checkout', 3);
    await watched('End, a far jump');
    await pressTick();
    await checkSoon(async () => (await saved('paid')) === '0', `${tag}: Checkout showed the tick after a far jump (a press unticked it)`, 5000);
    await p.shot(`${tag}-3-checkout`);

    // 5. Previous: Pricing again, with what Checkout saved (unticked)
    await p.waitFor(`return !!doc.querySelector('.dc-present .dc-board[data-present=spare][data-state=ready][data-board^="pricing@"]')`, 'Pricing to wait loaded beside Checkout', 20000);
    await watch();
    await stageKey('ArrowLeft');
    await arrive('pricing', 2);
    await watched('Previous');
    await pressTick();
    await checkSoon(async () => (await saved('paid')) === '1', `${tag}: Pricing showed what Checkout saved (a press ticked it)`, 5000);

    // 6. Next and straight back with nothing saved in between: Pricing was parked showing its own last write, so it swaps
    // in at once, with no reload (a reload would also save its write on load again).
    await stageKey('ArrowRight');
    await arrive('checkout', 3);
    await p.waitFor(`return !!doc.querySelector('.dc-present .dc-board[data-present=spare][data-state=ready][data-board^="pricing@"]')`, 'Pricing to wait loaded beside Checkout', 20000);
    const before = await p.guest('return win.__dcFake.pageState.patches()');
    await watch();
    await stageKey('ArrowLeft');
    await arrive('pricing', 2);
    const quiet = await watched('Previous with nothing saved since the screen left');
    check(!/:(loading|idle)/.test(quiet), `${tag}: a waiting screen whose data is current is not loaded again (${quiet})`);
    await sleep(1500);
    check((await p.guest('return win.__dcFake.pageState.patches()')) === before, `${tag}: and nothing is saved by the move`);
    check(await p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth'), `${tag}: no horizontal overflow`);

    await stageKey('Escape');
    await checkSoon(async () => !(await p.guest(`return !!doc.querySelector('.dc-present')`)), `${tag}: Esc exits`);
    await p.close();
    await sleep(100);
  }
};
