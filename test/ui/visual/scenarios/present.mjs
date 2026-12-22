// Visual scenario for Present (Phase 3 WP-C2, documentation/specs/phase-3-technical.md AD-10, requirement spec §15):
// page 1400, rail 320 and 480, a phone at 390, dark and light, and a rail at 300 for the fold. Per variant, on the
// coffee canvas (Home, Pricing, Checkout): the entry (toolbar Present on the page, the tools row icon at 480, More
// actions at 320 and on the phone), the stage (no wall chrome, the dark ground, the bar on one line on the rail),
// the keys (Right, Home, H with its announcement, Esc order), a pin's card, Comment's armed layer and its hint, the
// page bar hiding when idle and coming back on a move, the size switch from "N comments at <size>", the agent
// removing the screen on stage ("Pricing was removed."), Exit back to the wall, and P to start again. Then a page
// design: one stage, no counter. DC_PRESENT_ONLY=<tag regex> limits the variants while iterating.

const SLUG = 'coffee-subscription';
const PAGE_SLUG = 'northwind-pricing';
const MENU = '.dc-popup[role="menu"]';

export const run = async (helpers) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, sleep } = helpers;
  const only = process.env.DC_PRESENT_ONLY ? new RegExp(process.env.DC_PRESENT_ONLY) : null;
  const variants = [
    ['page', 1400, 'dark'],
    ['page', 1400, 'light'],
    ['rail', 480, 'dark'],
    ['rail', 480, 'light'],
    ['rail', 320, 'dark'],
    ['rail', 320, 'light'],
    ['rail', 300, 'dark'],
    ['phone', 390, 'dark'],
    ['phone', 390, 'light'],
  ];

  for (const [kind, width, theme] of variants) {
    const tag = `${kind}-${width}-${theme}-present`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const page = kind === 'page';
    const phone = kind === 'phone';
    const p = phone
      ? await openPage({ ...PHONE, surface: 'page', theme, label: tag })
      : await openPage({ width, height: page ? 900 : 780, surface: page ? 'page' : 'panel', theme, label: tag });

    const q = (selector) => JSON.stringify(selector);
    const text = (selector) => p.guest(`return doc.querySelector(${q(selector)})?.textContent?.trim() ?? null`);
    const visible = (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); return !!n && !n.hidden && n.getClientRects().length > 0 && getComputedStyle(n).display !== 'none'`);
    const live = () => p.guest(`return doc.querySelector('.dc-present [aria-live]')?.textContent ?? ''`);
    const noOverflow = () => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
    const counter = () => text('.dc-present-counter');
    const title = () => text('.dc-present-name');
    const stageKey = (key, opts = {}) => p.key(key, { focus: '.dc-present .dc-wall', ...opts });
    const openMore = async () => {
      await p.click('.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]');
      await p.waitFor(`return !!doc.querySelector(${q(MENU)})`, 'the More actions menu');
    };
    const startPresent = async () => {
      if (page) await p.click('.dc-present-entry .oc-sdk-btn', { text: 'Present' });
      else if (width >= 360 && !phone) await p.click('.dc-toolbar-tools .dc-present-entry');
      else {
        await openMore();
        await p.click(`${MENU} [role=menuitem]`, { text: 'Present' });
      }
      await p.waitFor('return !!doc.querySelector(".dc-present .dc-board[data-present=current][data-state=ready]")', 'the stage to load', 20000);
      await p.settle(400);
    };

    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p);
    await thumbsReady(p);
    // The phone's layout follows the host's device, which lands after the first paint.
    if (phone) await p.waitFor('return doc.querySelector(".dc-app")?.dataset.variant === "phone-page"', 'the phone layout');
    await p.click(page ? `.dc-card[data-slug="${SLUG}"] .dc-card-main` : `.dc-row[data-slug="${SLUG}"] .dc-row-main`);
    await wallReady(p, page ? 6 : 1);
    await p.settle(400);

    // 1. the entry
    if (page) {
      check(await visible('.dc-toolbar .dc-present-entry'), `${tag}: the toolbar has Present with its chevron`);
      await p.click('.dc-present-entry .dc-iconbtn[aria-label="Present options"]');
      await p.waitFor(`return !!doc.querySelector(${q(MENU)})`, 'the Present options');
      const entries = await p.guest(`return [...doc.querySelectorAll('${MENU} [role=menuitem] .oc-sdk-option-label')].map((n) => n.textContent).join('|')`);
      check(entries === 'Present at Laptop|Present at Phone', `${tag}: the chevron offers Present at each size (${entries})`);
      await p.shot(`${tag}-0-chevron`);
      await p.key('Escape', { focus: MENU });
    } else if (width >= 360 && !phone) {
      check(await visible('.dc-toolbar-tools .dc-present-entry'), `${tag}: the tools row has the Present icon at ${width} px`);
      await openMore();
      const order = await p.guest(`return [...doc.querySelectorAll('${MENU} [role=menuitem] .oc-sdk-option-label')].slice(0, 2).map((n) => n.textContent).join('|')`);
      check(order === 'Continue in chat|Present', `${tag}: More actions has Present too, at every width (${order})`);
      await p.key('Escape', { focus: MENU });
    } else {
      check(!(await visible('.dc-toolbar-tools .dc-present-entry')), `${tag}: no Present icon in the header (${phone ? 'a phone' : 'under 360 px'})`);
      await openMore();
      const order = await p.guest(`return [...doc.querySelectorAll('${MENU} [role=menuitem] .oc-sdk-option-label')].slice(0, 2).map((n) => n.textContent).join('|')`);
      check(order === 'Continue in chat|Present', `${tag}: More actions has Present right after Continue in chat (${order})`);
      await p.shot(`${tag}-0-menu`);
      await p.key('Escape', { focus: MENU });
    }
    await p.settle(200);

    // 2. the stage. Every frame of entering it: the stage is its own ground (never white), nothing white is drawn before the screen
    // is ready, the "Loading" line waits 300 ms, and the screen fades in instead of cutting in.
    await p.guest(`win.__enter = []; const t0 = performance.now(); const tick = () => { const st = doc.querySelector('.dc-present'); const board = st?.querySelector('.dc-board[data-present=current]'); if (st && board) { const inner = board.querySelector('.dc-placeholder-inner'); win.__enter.push({ at: Math.round(performance.now() - t0), state: board.dataset.state, bg: getComputedStyle(board).backgroundColor, boardOpacity: Number(getComputedStyle(board).opacity), ground: getComputedStyle(st).backgroundColor, loadingOpacity: inner ? Number(getComputedStyle(inner).opacity) : null, shown: getComputedStyle(board.querySelector('.dc-placeholder')).display !== 'none' }); } if (performance.now() - t0 < 3000) win.requestAnimationFrame(tick); }; win.requestAnimationFrame(tick); return true`);
    await startPresent();
    const entered = JSON.parse(await p.guest(`return JSON.stringify(win.__enter)`));
    const alphaOf = (color) => (color.startsWith('rgba') ? Number(color.split(',').at(-1).replace(')', '')) : 1);
    const waiting = entered.filter((f) => f.state !== 'ready');
    const readyFrames = entered.filter((f) => f.state === 'ready');
    console.log(`  ${tag}: entering Present: ${entered.length} frames, ${waiting.length} before ready; first ready frame opacity ${readyFrames[0]?.boardOpacity}; loading line opacity while waiting: ${[...new Set(waiting.map((f) => f.loadingOpacity))].join('/')}`);
    check(entered.length > 3, `${tag}: the enter frames were sampled (${entered.length})`);
    check(entered.every((f) => f.ground !== 'rgb(255, 255, 255)' && alphaOf(f.ground) > 0), `${tag}: the stage ground is never white (${entered[0]?.ground})`);
    check(waiting.every((f) => alphaOf(f.bg) === 0), `${tag}: nothing white is drawn before the screen is ready (${[...new Set(waiting.map((f) => f.bg))].join(' | ')})`);
    check(readyFrames.length > 0 && readyFrames[0].boardOpacity < 1, `${tag}: the screen fades in, it does not cut in (first ready frame at opacity ${readyFrames[0]?.boardOpacity})`);
    check(waiting.filter((f) => f.at < 280).every((f) => f.loadingOpacity === 0), `${tag}: the Loading line stays away for the first 300 ms`);

    check((await counter()) === '1 / 3', `${tag}: the counter reads 1 / 3 (${await counter()})`);
    check((await title()) === 'Home', `${tag}: the bar names Home (${await title()})`);
    await checkSoon(async () => (await live()).startsWith('Screen 1 of 3, Home'), `${tag}: the start is announced (${await live()})`);
    check(await p.guest(`return [...doc.querySelectorAll('.dc-design > :not(.dc-present)')].every((n) => n.inert)`), `${tag}: the toolbar and the wall behind are inert`);
    check(await p.guest(`const s = doc.querySelector('.dc-present').getBoundingClientRect(); const d = doc.querySelector('.dc-design').getBoundingClientRect(); return Math.abs(s.width - d.width) < 1 && Math.abs(s.height - d.height) < 1`), `${tag}: the stage covers the whole viewer`);
    check(await p.guest(`const b = doc.querySelector('.dc-present .dc-board[data-present=current]').getBoundingClientRect(); const s = doc.querySelector('.dc-present-stage').getBoundingClientRect(); return b.left >= s.left - 1 && b.right <= s.right + 1 && b.top >= s.top - 1 && b.bottom <= s.bottom + 1`), `${tag}: the screen fits the stage both ways`);
    check(await p.guest(`return !doc.querySelector('.dc-present .dc-label:not([hidden])')`), `${tag}: no board labels on the stage`);
    const expected = page ? 'Laptop' : 'Phone';
    check(await p.guest(`return !!doc.querySelector('.dc-present .dc-board[data-present=current][data-board="home@${expected.toLowerCase()}"]')`), `${tag}: the stage starts at ${expected} (${page ? 'the first size' : 'the narrowest'})`);
    if (!page) {
      check(await p.guest(`const nav = doc.querySelector('.dc-present-nav').getBoundingClientRect(); const exit = doc.querySelector('.dc-present-exit').getBoundingClientRect(); return Math.abs(nav.top - exit.top) < 6`), `${tag}: the bar is one line`);
      check(await visible('.dc-present-name'), `${tag}: the name sits on its own line above the bar`);
    }
    if (width < 320) {
      check(!(await visible('.dc-present-pins')), `${tag}: under 320 px Pins folds into ⋯`);
    } else check(await visible('.dc-present-pins'), `${tag}: Pins is in the bar`);
    check(await noOverflow(), `${tag}: no horizontal overflow`);
    await p.shot(`${tag}-1-stage`);

    // 3. keys. Every animation frame of the move: what is on top at the stage's centre must be a screen, never a loading panel.
    await p.guest(`win.__swap = []; const stage = doc.querySelector('.dc-present-stage'); const tick = () => { const r = stage.getBoundingClientRect(); const top = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); const board = top?.closest('.dc-board'); win.__swap.push(!top ? 'none' : top.closest('.dc-placeholder') ? 'placeholder:' + (board?.dataset.state ?? '?') : board ? 'frame:' + board.dataset.present + ':' + board.dataset.state : 'stage'); if (win.__swap.length < 60) win.requestAnimationFrame(tick); }; win.requestAnimationFrame(tick); return true`);
    await stageKey('ArrowRight');
    await checkSoon(async () => (await counter()) === '2 / 3', `${tag}: Right goes to 2 / 3`);
    check((await title()) === 'Pricing', `${tag}: and names Pricing`);
    await checkSoon(async () => (await live()).startsWith('Screen 2 of 3, Pricing'), `${tag}: the move is announced (${await live()})`);
    await p.waitFor('return !!doc.querySelector(".dc-present .dc-board[data-present=current][data-state=ready]")', 'Pricing to load', 20000);
    await p.settle(600);
    const swap = await p.guest(`const out = []; for (const s of win.__swap) { if (!out.length || out.at(-1).s !== s) out.push({ s, n: 1 }); else out.at(-1).n += 1; } return out.map((o) => o.s + ' x' + o.n).join(', ')`);
    console.log(`  ${tag}: frames of the move, at the stage's centre: ${swap}`);
    check(!swap.includes('placeholder'), `${tag}: no frame of the move shows a loading panel`);
    // The next and the previous screen, never more (presentPreloadCount); a phone's live budget is 4, so it keeps both too.
    check(await p.guest(`return doc.querySelectorAll('.dc-present .dc-board[data-present=spare]').length`) <= 2, `${tag}: at most 2 screens wait loaded beside the stage`);
    await p.shot(`${tag}-2-next`);
    await stageKey('Home');
    await checkSoon(async () => (await counter()) === '1 / 3', `${tag}: Home goes back to the first`);
    await stageKey('h');
    await checkSoon(async () => (await live()) === 'Pins hidden', `${tag}: H hides the pins and says so`);
    check(await p.guest(`return doc.querySelector('.dc-present .dc-board[data-present=current] .dc-board-overlay').dataset.pins === 'hidden'`), `${tag}: the pins are gone from the stage`);
    await stageKey('h');
    await checkSoon(async () => (await live()) === 'Pins shown', `${tag}: H again shows them`);
    await p.waitFor('return !!doc.querySelector(".dc-present .dc-board[data-present=current][data-state=ready]")', 'Home to load', 20000);

    // 3b. a number that is not a screen: said on the bar and read out, and nothing moves
    await stageKey('9');
    await stageKey('Enter');
    await checkSoon(async () => ((await text('.dc-present-notes')) ?? '').includes('There is no screen 9.'), `${tag}: "9" then Enter says there is no screen 9 (${await text('.dc-present-notes')})`);
    await checkSoon(async () => (await live()).includes('There is no screen 9.'), `${tag}: and it is read out (${await live()})`, 3000);
    check((await counter()) === '1 / 3', `${tag}: and the stage stays on screen 1 (${await counter()})`);
    await checkSoon(async () => !((await text('.dc-present-notes')) ?? '').includes('There is no screen'), `${tag}: the line goes after a moment`, 6000);

    // 3c. the counter and the name follow the picture: End from the first screen goes to a screen that is not loaded yet, and
    // at no frame may the bar say 3 / 3 while the stage still shows Home.
    await p.guest(`win.__lag = []; const t0 = performance.now(); const order = ['home', 'pricing', 'checkout']; const tick = () => { const st = doc.querySelector('.dc-present'); const shownBoard = st?.querySelector('.dc-board[data-present=leaving]') ?? st?.querySelector('.dc-board[data-present=current]'); const n = Number((st?.querySelector('.dc-present-counter')?.textContent ?? '0').split('/')[0]); if (shownBoard) win.__lag.push({ counter: n, shown: order.indexOf(shownBoard.dataset.board.split('@')[0]) + 1, name: st.querySelector('.dc-present-name')?.textContent }); if (performance.now() - t0 < 2500) win.requestAnimationFrame(tick); }; win.requestAnimationFrame(tick); return true`);
    await stageKey('End');
    await checkSoon(async () => (await counter()) === '3 / 3', `${tag}: End reaches 3 / 3`);
    await p.waitFor('return !!doc.querySelector(".dc-present .dc-board[data-present=current][data-state=ready]")', 'Checkout to load', 20000);
    await p.settle(2400);
    const lag = JSON.parse(await p.guest(`return JSON.stringify(win.__lag)`));
    const ahead = lag.filter((f) => f.counter > f.shown);
    console.log(`  ${tag}: ${lag.length} frames of End, ${lag.filter((f) => f.counter < 3).length} still on the old counter while the picture moved on`);
    check(ahead.length === 0, `${tag}: the counter never runs ahead of the picture (${ahead.length} frames did)`);
    check(lag.at(-1)?.counter === 3 && lag.at(-1)?.name === 'Checkout', `${tag}: and ends on 3 / 3, Checkout (${lag.at(-1)?.counter}, ${lag.at(-1)?.name})`);
    await stageKey('Home');
    await checkSoon(async () => (await counter()) === '1 / 3', `${tag}: Home goes back to 1 / 3`);
    await p.waitFor('return !!doc.querySelector(".dc-present .dc-board[data-present=current][data-state=ready]")', 'Home to load', 20000);
    await p.settle(300);

    // 3d. the stage's keyboard hairline is a boundary a person can see (3:1 against the ground it sits on)
    const edge = JSON.parse(await p.guest(`const wall = doc.querySelector('.dc-present .dc-wall[data-presentation=present]'); wall.focus(); const shadow = getComputedStyle(wall, '::after').boxShadow; const ground = getComputedStyle(wall).backgroundColor; const colour = shadow.match(/(rgba?\\([^)]*\\)|oklab\\([^)]*\\)|color\\([^)]*\\))/)?.[1] ?? ''; const c = doc.createElement('canvas'); c.width = c.height = 1; const cx = c.getContext('2d', { willReadFrequently: true }); const px = (paint) => { cx.clearRect(0, 0, 1, 1); for (const fill of paint) { cx.fillStyle = fill; cx.fillRect(0, 0, 1, 1); } const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2]]; }; const lum = ([r, gg, b]) => { const f = (v) => { const u = v / 255; return u <= 0.03928 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(gg) + 0.0722 * f(b); }; const a = lum(px([ground])); const b = lum(px([ground, colour])); return JSON.stringify({ shown: shadow !== 'none', ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) })`));
    console.log(`  ${tag}: the stage hairline is ${edge.ratio.toFixed(2)}:1 against the ground`);
    check(edge.shown && edge.ratio >= 3, `${tag}: the stage's focus hairline is at least 3:1 against the ground (${edge.ratio.toFixed(2)}:1)`);

    // 4. a pin's card, then Esc closes it and Present stays
    await checkSoon(async () => (await p.guest(`return [...doc.querySelectorAll('.dc-present .dc-board[data-present=current] .dc-pin:not(.dc-temp-pin)')].filter((n) => !n.hidden).length`)) > 0, `${tag}: Home shows its pins at this size`);
    if (phone) {
      const reach = await p.guest(`const pin = doc.querySelector('.dc-present .dc-board[data-present=current] .dc-pin:not(.dc-temp-pin):not([hidden])'); const r = pin.getBoundingClientRect(); const cx = r.left + r.width / 2; const cy = r.top + r.height / 2; const hit = (dx, dy) => doc.elementFromPoint(cx + dx, cy + dy)?.closest('.dc-pin') === pin; return JSON.stringify({ w: Math.round(r.width), h: Math.round(r.height), right: hit(21, 0), left: hit(-21, 0), up: hit(0, -21), down: hit(0, 21), far: hit(30, 0) })`);
      const r = JSON.parse(reach);
      check(r.right && r.left && r.up && r.down, `${tag}: a pin can be hit 21 px from its centre every way (a 44 px target): ${reach}`);
      check(!r.far, `${tag}: but not 30 px away`);
      check(r.w <= 24 && r.h <= 24, `${tag}: the pin itself looks the same size (${r.w} x ${r.h})`);
    }
    await p.click('.dc-present .dc-board[data-present=current] .dc-pin:not(.dc-temp-pin):not([hidden])');
    await checkSoon(() => visible('.dc-present .dc-thread'), `${tag}: a pin opens the wall's comment card`);
    await p.shot(`${tag}-3-card`);
    await p.key('Escape', { focus: '.dc-present .dc-wall' });
    await checkSoon(async () => !(await visible('.dc-present .dc-thread')), `${tag}: Esc closes the card`);
    check(await visible('.dc-present'), `${tag}: and Present stays`);

    // 5. Comment: one armed click
    if (page) await p.click('.dc-present-tools .oc-sdk-btn', { text: 'Comment' });
    else {
      await p.click('.dc-present-tools .dc-iconbtn[aria-label="More present options"]');
      await p.click(`${MENU} [role=menuitem]`, { text: 'Comment' });
    }
    await checkSoon(() => visible('.dc-present-capture'), `${tag}: Comment lays the capture layer over the stage`);
    const hint = phone ? 'Tap what the comment is about. Tap outside the screen to cancel.' : 'Click what the comment is about. Esc cancels.';
    check((await text('.dc-present-hint')) === hint, `${tag}: with its hint (${await text('.dc-present-hint')})`);
    await p.shot(`${tag}-4-comment-armed`);
    await stageKey('Escape');
    await checkSoon(async () => !(await visible('.dc-present-capture')), `${tag}: Esc disarms`);
    check(await visible('.dc-present'), `${tag}: and Present stays`);

    // 6. the page's bar hides when idle and comes back on a move
    if (page) {
      await p.guest(`doc.activeElement?.blur()`);
      await p.move(5, 300);
      await checkSoon(async () => (await p.guest(`return doc.querySelector('.dc-present').dataset.bar`)) === 'hidden', `${tag}: the bar hides after 2 s`, 5000);
      await checkSoon(() => p.guest(`return getComputedStyle(doc.querySelector('.dc-present-foot')).opacity === '0'`), `${tag}: hidden by opacity only`);
      check(await p.guest(`return !!doc.querySelector('.dc-present-bar button')`), `${tag}: its buttons stay in the page`);
      await p.shot(`${tag}-5-bar-hidden`);
      await p.move(400, 400);
      await checkSoon(async () => (await p.guest(`return doc.querySelector('.dc-present').dataset.bar`)) === 'shown', `${tag}: a move brings it back`);
    }

    // 7. "N comments at <size>" switches the stage
    if (await visible('.dc-present-other')) {
      const said = await text('.dc-present-other');
      await p.click('.dc-present-other');
      await p.waitFor('return !!doc.querySelector(".dc-present .dc-board[data-present=current][data-state=ready]")', 'the other size', 20000);
      const other = page ? 'phone' : 'laptop';
      await checkSoon(() => p.guest(`return !!doc.querySelector('.dc-present .dc-board[data-present=current][data-board="home@${other}"]')`), `${tag}: "${said}" shows Home at that size`);
      await p.settle(300);
      await p.shot(`${tag}-6-other-size`);
    }

    // 8. the agent removes the screen on stage
    await stageKey('ArrowRight');
    await checkSoon(async () => (await title()) === 'Pricing', `${tag}: on Pricing`);
    await p.guest(`win.__dcFake.unwriteScreen(${q(SLUG)}, 'pricing')`);
    await checkSoon(async () => (await title()) === 'Checkout', `${tag}: the stage moves on to Checkout (${await title()})`);
    check((await text('.dc-present-notes'))?.includes('Pricing was removed.') ?? false, `${tag}: the bar says "Pricing was removed."`);
    check((await counter()) === '2 / 2', `${tag}: the counter follows (${await counter()})`);
    await p.waitFor('return !!doc.querySelector(".dc-present .dc-board[data-present=current][data-state=ready]")', 'Checkout to load', 20000);
    await p.settle(300);
    await p.shot(`${tag}-7-removed`);

    // 9. Exit, then P
    await stageKey('Escape');
    await checkSoon(async () => !(await visible('.dc-present')), `${tag}: Esc with nothing open exits`);
    check(await p.guest(`return [...doc.querySelectorAll('.dc-design > *')].every((n) => !n.inert)`), `${tag}: the wall is back and usable`);
    if (page) {
      await p.key('p', { focus: '.dc-wall' });
      await checkSoon(() => visible('.dc-present'), `${tag}: P on the wall starts Present`);
      await p.waitFor('return !!doc.querySelector(".dc-present .dc-board[data-present=current][data-state=ready]")', 'the stage again', 20000);
      await p.click('.dc-present-exit');
      await checkSoon(async () => !(await visible('.dc-present')), `${tag}: Exit leaves it`);
    }
    await p.shot(`${tag}-8-exited`);

    // 10. a page design: one stage, no counter
    if (page || width === 480) {
      await p.guest(`doc.querySelector('.dc-toolbar .oc-sdk-btn, .dc-toolbar-compact .dc-iconbtn[aria-label="Back to designs"]')?.click()`);
      await listReady(p);
      await p.click(page ? `.dc-card[data-slug="${PAGE_SLUG}"] .dc-card-main` : `.dc-row[data-slug="${PAGE_SLUG}"] .dc-row-main`);
      await wallReady(p, 1);
      await p.settle(300);
      await startPresent();
      check(!(await visible('.dc-present-nav')), `${tag}: a page design has no counter, Previous or Next`);
      check((await title()) === 'Northwind pricing page', `${tag}: the bar names the page (${await title()})`);
      await p.shot(`${tag}-9-page-design`);
      await stageKey('Escape');
      await checkSoon(async () => !(await visible('.dc-present')), `${tag}: Esc exits the page design's stage`);
    }

    await p.close();
    await sleep(100);
  }
};
