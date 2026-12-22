// Visual scenario for the free canvas on the rail and a phone (Phase 4 C-1, AD-C5, D-C5; rail parity row 4), dark and light.
// The coffee canvas is arranged before it opens (Home's laptop board moved far left of the rest). Per variant:
//  - the arrangement shows: Home's laptop board sits left of Pricing's, as on the page;
//  - the rail arranges like the page (rail-parity.mjs drives it); on a phone nothing moves: a drag on a board pans the wall,
//    sends no layout edit and leaves the board where it was, with no selection toolbar and no Tidy up;
//  - the minimap: open on the rail at 480 px and the Map button at 320 px; a phone (390 px) shows none.
// And once on the rail 480 with no layout.json: the agent's order top to bottom.
// And the empty wall (a canvas with no screens yet) on the page, light and dark: "+ Screen", Tidy up off, no minimap.

const SLUG = 'coffee-subscription';
const LAYOUT = JSON.stringify({ schema: 'design-chamber/layout@1', boards: { 'a:home@laptop': { wall: 'main', x: -3000, y: 0 } } });

export const run = async (helpers) => {
  const { PHONE, openPage, check, listReady, thumbsReady, wallReady } = helpers;
  const variants = [
    ['rail', { width: 320, height: 780 }, 'panel', 'dark'],
    ['rail', { width: 320, height: 780 }, 'panel', 'light'],
    ['rail', { width: 480, height: 780 }, 'panel', 'dark'],
    ['rail', { width: 480, height: 780 }, 'panel', 'light'],
    ['phone', PHONE, 'page', 'dark'],
    ['phone', PHONE, 'page', 'light'],
  ];

  for (const [kind, size, surface, theme] of variants) {
    const tag = `${kind}-${size.width}-${theme}-surfaces`;
    console.log(tag);
    const p = await openPage({ ...size, surface, theme, label: tag });
    const q = (value) => JSON.stringify(value);
    await p.guest(`win.__dcFake.layout.set(${q(SLUG)}, ${q(LAYOUT)}); return true`);
    await listReady(p);
    await thumbsReady(p);
    const card = (await p.guest(`return !!doc.querySelector('.dc-row[data-slug="${SLUG}"]')`)) ? `.dc-row[data-slug="${SLUG}"] .dc-row-main` : `.dc-card[data-slug="${SLUG}"] .dc-card-main`;
    await p.click(card);
    await wallReady(p, 2);
    await p.settle(700);

    const board = (id) => p.guest(`const n = doc.querySelector('.dc-board[data-board="${id}"]'); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }`);
    const visible = (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); return !!n && !n.hidden && n.getClientRects().length > 0`);
    const worldOf = (id) => p.guest(`return doc.querySelector('.dc-board[data-board="${id}"]')?.style.transform ?? null`);

    const home = await board('home@laptop');
    const pricingBox = await board('pricing@laptop');
    check(home !== null && pricingBox !== null && home.x + home.w <= pricingBox.x, `${tag}: the arrangement shows (Home's laptop board is left of Pricing's)`);

    if (kind === 'phone') {
      // A drag on a board pans (the board keeps its place on the wall) and nothing is saved.
      const placeBefore = await worldOf('pricing@laptop');
      const pricing = await board('pricing@laptop');
      const from = { x: pricing.x + pricing.w / 2, y: pricing.y + pricing.h / 2 };
      await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y }] });
      for (let step = 1; step <= 6; step += 1) await p.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + step * 10, y: from.y + step * 8 }] });
      await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await p.settle(400);
      check((await worldOf('pricing@laptop')) === placeBefore, `${tag}: the board keeps its place on the wall`);
      check((await p.guest('return win.__dcFake.layout.sent()')) === 0, `${tag}: no layout edit is sent`);
      check(!(await visible('.dc-arrange-bar')) && !(await visible('.dc-arrange-tidy')), `${tag}: no selection toolbar and no Tidy up`);
      check(!(await p.guest('return doc.querySelector(".dc-wall")?.dataset.arrange === "edit"')), `${tag}: the wall is not in arranging mode`);
    } else {
      check(await visible('.dc-arrange-tidy'), `${tag}: Tidy up is in the rail`);
      check(await p.guest('return doc.querySelector(".dc-wall")?.dataset.arrange === "edit"'), `${tag}: the wall arranges`);
    }
    const mapShown = await visible('.dc-minimap-map');
    const wantMap = size.width >= 400;
    check(mapShown === wantMap, `${tag}: the minimap is ${wantMap ? 'open' : 'not open'} (${mapShown})`);
    check((await visible('.dc-minimap-show')) === (kind === 'rail' && !wantMap), `${tag}: ${kind === 'rail' && !wantMap ? 'the Map button is there' : 'no Map button'}`);
    await p.shot(`${tag}-arranged`);
    if (kind === 'rail' && size.width === 480) {
      // The rail dragged narrower and back: the minimap turns into the Map button below 400 px and opens again.
      await p.send('Emulation.setDeviceMetricsOverride', { width: 340, height: size.height, deviceScaleFactor: 1, mobile: false });
      await p.settle(500);
      check(!(await visible('.dc-minimap-map')) && (await visible('.dc-minimap-show')), `${tag}: narrowed to 340 px, it is the Map button`);
      await p.send('Emulation.setDeviceMetricsOverride', { width: 480, height: size.height, deviceScaleFactor: 1, mobile: false });
      await p.settle(500);
      check(await visible('.dc-minimap-map'), `${tag}: widened to 480 px, the map is back`);
    }
    await p.close();
  }

  // The rail with no layout.json: the agent's order top to bottom.
  const tag = 'rail-480-dark-surfaces-none';
  console.log(tag);
  const p = await openPage({ width: 480, height: 780, surface: 'panel', theme: 'dark', label: tag });
  await listReady(p);
  await thumbsReady(p);
  await p.click(`.dc-row[data-slug="${SLUG}"] .dc-row-main`);
  await wallReady(p, 2);
  await p.settle(500);
  const order = await p.guest(`return [...doc.querySelectorAll('.dc-board[data-board$="@laptop"]')].map((n) => [n.getBoundingClientRect().top, n.dataset.board]).sort((a, b) => a[0] - b[0]).map((e) => e[1]).join(',')`);
  check(order === 'home@laptop,pricing@laptop,checkout@laptop', `${tag}: no layout keeps the agent order top to bottom (${order})`);
  await p.shot(`${tag}`);
  await p.close();

  for (const theme of ['dark', 'light']) {
    const tag = `page-1400-${theme}-surfaces-empty`;
    console.log(tag);
    const e = await openPage({ width: 1400, height: 800, surface: 'page', theme, label: tag });
    await e.guest(`win.__dcFake.layout.noScreens(${JSON.stringify(SLUG)}); return true`);
    await listReady(e);
    await thumbsReady(e);
    await e.click(`.dc-card[data-slug="${SLUG}"] .dc-card-main`);
    await e.settle(1200);
    const shown = (selector) => e.guest(`const n = doc.querySelector(${JSON.stringify(selector)}); return !!n && !n.hidden && !n.closest('[hidden]') && n.getClientRects().length > 0`);
    check(await e.guest('return [...doc.querySelectorAll(".dc-wall button")].some((n) => n.textContent.trim() === "Screen")'), `${tag}: the empty wall offers + Screen`);
    check(await e.guest('return doc.querySelector(".dc-arrange-tidy")?.disabled === true'), `${tag}: Tidy up is off`);
    check(!(await shown('.dc-minimap-map')) && !(await shown('.dc-minimap-show')), `${tag}: no minimap and no Map button on an empty wall`);
    await e.shot(tag);
    await e.close();
  }
};
