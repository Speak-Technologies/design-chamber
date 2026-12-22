// Visual scenario for the laser pointer while presenting (documentation/specs/borrowed-features.md, item 6), with real held
// keys and real mouse moves: a canvas design (page 1400 and rail 320, dark and light), a page design, a data page, a
// whiteboard and a finger on a phone. L is held and let go, the bar's Laser turns it on and off, Esc puts it away before
// anything else, L pressed inside the design's frame works, swipes on the layer change nothing, and nothing is left behind.
// DC_LASER_ONLY=<tag regex> limits the variants while iterating.

const CANVAS = 'coffee-subscription';
const PAGE = 'northwind-pricing';
const LAYER = '.dc-present .dc-laser';

export const run = async ({ PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, sleep }) => {
  const only = process.env.DC_LASER_ONLY ? new RegExp(process.env.DC_LASER_ONLY) : null;
  const wanted = (tag) => !only || only.test(tag);

  /** What the laser shows: on or off, the dot, and how many pixels of the trail are painted. */
  const read = (p) =>
    p.guest(`const layer = doc.querySelector('${LAYER}'); if (!layer) return null; const c = layer.querySelector('canvas'); const dot = layer.querySelector('.dc-laser-dot'); let painted = 0; if (c.width && c.height) { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i]) painted += 1; } const r = dot.getBoundingClientRect(); return { on: layer.dataset.on === 'true', shown: !layer.hidden, dot: !dot.hidden && !layer.hidden, x: r.left + r.width / 2, y: r.top + r.height / 2, painted }`);
  const box = (p, selector) => p.guest(`const r = doc.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }`);
  const down = (p, key = 'l') => p.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: 'KeyL', text: key, windowsVirtualKeyCode: 76 });
  const up = (p, key = 'l') => p.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: 'KeyL', windowsVirtualKeyCode: 76 });
  const focusOn = (p, selector) => p.guest(`doc.querySelector(${JSON.stringify(selector)}).focus({ preventScroll: true }); return true`);
  const sweep = async (p, at, steps = 14) => {
    for (let step = 0; step <= steps; step += 1) {
      const t = step / steps;
      await p.move(at.x + at.w * (0.2 + 0.6 * t), at.y + at.h * (0.55 - 0.25 * Math.sin(t * Math.PI)));
      await sleep(16);
    }
  };
  const end = (at) => ({ x: at.x + at.w * 0.8, y: at.y + at.h * 0.55 });
  const laserButton = '.dc-present .dc-present-laser';
  const pressed = (p) => p.guest(`const b = doc.querySelector('${laserButton}'); return (b.matches('[aria-pressed]') ? b : b.querySelector('[aria-pressed]'))?.getAttribute('aria-pressed') ?? null`);
  /** Animation frames asked for over half a second. */
  const framesAsked = async (p) => {
    await p.guest(`if (!win.__raf) { win.__raf = { n: 0 }; const real = win.requestAnimationFrame.bind(win); win.requestAnimationFrame = (cb) => { if (String(cb).includes('clearRect') || String(cb).includes('strokeStyle')) win.__raf.n += 1; return real(cb); }; } win.__raf.n = 0; return true`);
    await sleep(500);
    return p.guest('return win.__raf.n');
  };

  /** Hold, move, look, let go: the part every kind of Present shares. */
  const holdAndLetGo = async (p, tag, stage, focus, shot) => {
    const at = await box(p, stage);
    await focusOn(p, focus);
    await down(p);
    await checkSoon(async () => (await read(p))?.on === true, `${tag}: holding L turns the laser on`);
    await sweep(p, at);
    const now = await read(p);
    const to = end(at);
    check(now.dot && Math.abs(now.x - to.x) < 3 && Math.abs(now.y - to.y) < 3, `${tag}: the dot is under the pointer (${Math.round(now.x)},${Math.round(now.y)} against ${Math.round(to.x)},${Math.round(to.y)})`);
    check(now.painted > 100, `${tag}: a trail follows it (${now.painted} painted pixels)`);
    check(await p.guest(`return !!doc.elementFromPoint(${to.x}, ${to.y})?.closest('.dc-laser')`), `${tag}: our layer has the pointer, not the design`);
    const cover = await box(p, LAYER);
    check(cover.x <= at.x + 1 && cover.y <= at.y + 1 && cover.x + cover.w >= at.x + at.w - 1 && cover.y + cover.h >= at.y + at.h - 1, `${tag}: the layer covers the stage`);
    if (shot) await p.shot(shot);
    await sleep(1200);
    const still = await read(p);
    check(still.painted === 0 && still.dot, `${tag}: a second later the trail is gone and the dot stays (${still.painted})`);
    check((await framesAsked(p)) === 0, `${tag}: no animation frames while the pointer is still`);
    await sweep(p, at, 6);
    await focusOn(p, focus);
    await up(p);
    await checkSoon(async () => (await read(p)).on === false && (await read(p)).dot === false, `${tag}: letting go turns it off`);
    await checkSoon(async () => (await read(p)).shown === false, `${tag}: and the trail fades out, then the layer goes`);
  };

  // ------------------------------------------------------------ a canvas design
  for (const [kind, width, theme] of [['page', 1400, 'dark'], ['page', 1400, 'light'], ['rail', 320, 'dark'], ['rail', 320, 'light']]) {
    const tag = `${kind}-${width}-${theme}-laser`;
    if (!wanted(tag)) continue;
    console.log(tag);
    const page = kind === 'page';
    const p = await openPage({ width, height: page ? 900 : 780, surface: page ? 'page' : 'panel', theme, label: tag });
    const counter = () => p.guest(`return doc.querySelector('.dc-present-counter')?.textContent?.trim() ?? null`);
    const presenting = () => p.guest(`return !!doc.querySelector('.dc-present')`);
    const ready = () => p.waitFor('return !!doc.querySelector(".dc-present .dc-board[data-present=current][data-state=ready]")', 'the stage to load', 20000);
    await listReady(p);
    await thumbsReady(p);
    await p.click(page ? `.dc-card[data-slug="${CANVAS}"] .dc-card-main` : `.dc-row[data-slug="${CANVAS}"] .dc-row-main`);
    await wallReady(p, page ? 6 : 1);
    await p.settle(400);
    if (page) await p.click('.dc-present-entry .oc-sdk-btn', { text: 'Present' });
    else {
      await p.click('.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]');
      await p.waitFor('return !!doc.querySelector(\'.dc-popup[role="menu"]\')', 'More actions');
      await p.click('.dc-popup[role="menu"] [role=menuitem]', { text: 'Present' });
    }
    await ready();
    await p.settle(500);
    const stage = '.dc-present-stage';
    const wall = '.dc-present .dc-wall';

    await holdAndLetGo(p, tag, stage, wall, `${tag}-1-held`);
    const at = await box(p, stage);

    // The bar's button, with L held on top of it, then Esc.
    check(await p.guest(`const b = doc.querySelector('${laserButton}'); const r = b.getBoundingClientRect(); return r.width > 0 && r.right <= doc.documentElement.clientWidth && doc.documentElement.scrollWidth <= doc.documentElement.clientWidth`), `${tag}: the bar's Laser button fits`);
    await p.click(laserButton);
    check((await read(p)).on && (await pressed(p)) === 'true', `${tag}: the Laser button turns it on and shows it`);
    await focusOn(p, wall);
    await down(p);
    await sleep(60);
    await focusOn(p, wall);
    await up(p);
    await sleep(60);
    check((await read(p)).on, `${tag}: holding L and letting go leaves it on when the button turned it on`);
    await sweep(p, at);
    const before = await counter();
    await p.drag(at.x + at.w * 0.75, at.y + at.h / 2, at.x + at.w * 0.2, at.y + at.h / 2);
    await sleep(300);
    check((await counter()) === before, `${tag}: a swipe on the stage changes no screen while the laser is on`);
    await p.shot(`${tag}-2-latched`);
    await p.key('ArrowRight', { focus: wall });
    await checkSoon(async () => (await counter()) === '2 / 3', `${tag}: Next still works`);
    await ready();
    const moved = await read(p);
    check(moved.on && moved.painted === 0, `${tag}: a new screen clears the trail and keeps the laser on (${moved.painted})`);
    await p.key('Escape', { focus: wall });
    check((await presenting()) && !(await read(p)).on && (await pressed(p)) === 'false', `${tag}: Esc puts the laser away and stays in Present`);

    // The window losing focus with L held: off.
    await focusOn(p, wall);
    await down(p);
    await checkSoon(async () => (await read(p)).on, `${tag}: held again`);
    await p.guest(`win.dispatchEvent(new win.Event('blur')); return true`);
    check(!(await read(p)).on, `${tag}: the window losing focus turns it off`);
    await focusOn(p, wall);
    await up(p);

    // L pressed inside the design's own frame.
    await p.settle(300);
    const frame = await box(p, '.dc-present .dc-board[data-present=current] .dc-frame');
    await p.clickAt(frame.x + 6, frame.y + 6);
    await sleep(200);
    const inFrame = () => p.guest(`return doc.activeElement?.tagName === 'IFRAME'`);
    check(await inFrame(), `${tag}: a press on the screen gives the design the keyboard`);
    await down(p);
    await checkSoon(async () => (await read(p)).on, `${tag}: L inside the design turns the laser on`);
    check(!(await inFrame()), `${tag}: the page has the keyboard while L is down`);
    await sweep(p, at, 6);
    await up(p);
    await checkSoon(async () => !(await read(p)).on, `${tag}: and letting go is heard`);
    await checkSoon(inFrame, `${tag}: the design has the keyboard back`);

    // L tapped before the page has the keyboard: the frame hears it come up and we never do. One press puts it away.
    await Promise.all([down(p), up(p)]);
    await sleep(300);
    check((await read(p)).on, `${tag}: a tap of L inside the design can leave the laser on`);
    await p.click(laserButton);
    check(!(await read(p)).on && (await pressed(p)) === 'false', `${tag}: one press of Laser turns a stuck laser off`);

    // Comment armed: the laser disarms it; L in the comment's own words is a letter.
    await focusOn(p, wall);
    if (page) {
      await p.click('.dc-present-tools .oc-sdk-btn', { text: 'Comment' });
      await p.waitFor('return !!doc.querySelector(".dc-present .dc-present-capture:not([hidden])")', 'Comment armed');
      await p.click(laserButton);
      check((await read(p)).on && (await p.guest(`const c = doc.querySelector('.dc-present-capture'); return !c || c.hidden`)), `${tag}: turning the laser on disarms Comment`);
      await p.click(laserButton);
      await p.click('.dc-present-tools .oc-sdk-btn', { text: 'Comment' });
      await p.clickAt(frame.x + frame.w / 2, frame.y + frame.h * 0.3);
      await p.waitFor('return !!doc.querySelector(".dc-present textarea")', 'the comment card');
      await focusOn(p, '.dc-present textarea');
      await down(p);
      await up(p);
      await sleep(120);
      check((await p.guest(`return doc.querySelector('.dc-present textarea').value`)) === 'l' && !(await read(p)).on, `${tag}: in a comment L is a letter`);
      check(await p.guest(`return doc.activeElement?.tagName === 'TEXTAREA'`), `${tag}: and the typing stays in the comment`);
      await p.key('Escape', { focus: '.dc-present textarea' });
      await p.settle(300);
    }

    // Reduced motion: the dot, no trail (once the last step's trail has faded).
    await sleep(1200);
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await focusOn(p, wall);
    await down(p);
    await sweep(p, at);
    const calm = await read(p);
    check(calm.dot && calm.painted === 0, `${tag}: under reduced motion there is the dot and no trail (${calm.painted})`);
    await focusOn(p, wall);
    await up(p);
    check(!(await read(p)).shown, `${tag}: and letting go removes it at once`);
    await p.send('Emulation.setEmulatedMedia', { features: [] });

    // Leave Present with the laser on: nothing stays.
    await p.click(laserButton);
    await sweep(p, at, 6);
    await p.click('.dc-present-exit');
    await checkSoon(async () => !(await presenting()), `${tag}: Exit leaves Present`);
    check(await p.guest(`return !doc.querySelector('.dc-laser')`), `${tag}: nothing of the laser is left on screen`);
    await p.close();
  }

  // ------------------------------------------------------------ a page design
  if (wanted('page-1400-light-laser-page')) {
    const tag = 'page-1400-light-laser-page';
    console.log(tag);
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'light', label: tag });
    await listReady(p);
    await thumbsReady(p);
    await p.click(`.dc-card[data-slug="${PAGE}"] .dc-card-main`);
    await p.waitFor('return !!doc.querySelector(".dc-present-entry .oc-sdk-btn")', 'the Present button');
    await p.settle(600);
    await p.click('.dc-present-entry .oc-sdk-btn', { text: 'Present' });
    await p.waitFor('return !!doc.querySelector(".dc-present .dc-board[data-present=current][data-state=ready]")', 'the stage to load', 20000);
    await p.settle(500);
    await holdAndLetGo(p, tag, '.dc-present-stage', '.dc-present .dc-wall', `${tag}-held`);
    const frame = await box(p, '.dc-present .dc-board[data-present=current] .dc-frame');
    await p.clickAt(frame.x + 6, frame.y + 6);
    await sleep(200);
    await down(p, 'L');
    await checkSoon(async () => (await read(p)).on, `${tag}: a capital L inside a page works too`);
    await up(p, 'L');
    await checkSoon(async () => !(await read(p)).on, `${tag}: and lets go`);
    await p.close();
  }

  // ------------------------------------------------------------ a data page
  if (wanted('page-1400-dark-laser-data')) {
    const tag = 'page-1400-dark-laser-data';
    console.log(tag);
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label: tag, query: '&ship=data', storage: { 'library-view:page': 'tiles' } });
    await p.host(`window.frames[0].__dcFake.data.seedStory(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"launch-story\\"]")', 'the data pages in the library');
    await p.click('[data-slug="launch-story"] button');
    await p.waitFor('const v = doc.querySelector(".dc-data-view"); return !!v && v.dataset.phase === "ready"', 'the data page', 20000);
    await p.settle(800);
    await p.click('.dc-data-bar button:not([hidden])', { text: 'Present' });
    await p.waitFor('return !!doc.querySelector(".dc-dpresent .dc-story-step")', 'Present to open', 8000);
    await p.settle(600);
    await holdAndLetGo(p, tag, '.dc-dpresent-stage', '.dc-dpresent', `${tag}-held`);
    await p.click(laserButton);
    await focusOn(p, '.dc-dpresent');
    await p.key('Escape', { focus: '.dc-dpresent' });
    check(!(await read(p)).on && (await p.guest(`return !!doc.querySelector('.dc-dpresent')`)), `${tag}: Esc puts the laser away first`);
    await p.key('Escape', { focus: '.dc-dpresent' });
    await checkSoon(() => p.guest(`return !doc.querySelector('.dc-dpresent') && !doc.querySelector('.dc-laser')`), `${tag}: then leaves, with nothing behind`);
    await p.close();
  }

  // ------------------------------------------------------------ a whiteboard
  for (const [surface, width, theme] of [['page', 1400, 'light'], ['panel', 320, 'dark']]) {
    const tag = `${surface === 'page' ? 'page' : 'rail'}-${width}-${theme}-laser-wb`;
    if (!wanted(tag)) continue;
    console.log(tag);
    const p = await openPage({ width, height: 900, surface, theme, label: tag, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' } });
    await p.host(`window.frames[0].__dcFake.whiteboards.seed(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"sprint-retro\\"]")', 'the boards in the library');
    await p.click('[data-slug="sprint-retro"] button');
    await p.waitFor('return doc.querySelector(".dc-wb-chrome")?.getAttribute("aria-busy") === "false"', 'the board to load');
    await p.settle(500);
    if (surface === 'page') await p.click('.dc-wb-bar button', { text: 'Present' });
    else {
      await p.click('.dc-wb-bar [aria-label="More board actions"]');
      await p.waitFor('return !!doc.querySelector("[role=menu]")', 'the board menu');
      await p.click('[role=menu] [role=menuitem]', { text: 'Present' });
    }
    await p.waitFor('return !!doc.querySelector(".dc-wb-frame[data-presenting]")', 'Present');
    await p.settle(600);
    await holdAndLetGo(p, tag, '.dc-wb-stage', '.dc-wb-present', `${tag}-held`);
    check(await p.guest(`const b = doc.querySelector('.dc-wb-present .dc-present-bar').getBoundingClientRect(); return !!doc.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.closest('.dc-present-bar')`), `${tag}: the bar stays above the layer`);
    await p.click(laserButton);
    check((await read(p)).on, `${tag}: the bar's button works`);
    await p.key('Escape', { focus: '.dc-wb-present' });
    check(!(await read(p)).on && (await p.guest(`return !!doc.querySelector('.dc-wb-present')`)), `${tag}: Esc puts the laser away first`);
    await p.key('Escape', { focus: '.dc-wb-present' });
    await checkSoon(() => p.guest(`return !doc.querySelector('.dc-wb-present') && !doc.querySelector('.dc-laser')`), `${tag}: then leaves, with nothing behind`);
    await p.close();
  }

  // ------------------------------------------------------------ a finger
  if (wanted('phone-390-dark-laser')) {
    const tag = 'phone-390-dark-laser';
    console.log(tag);
    const p = await openPage({ ...PHONE, surface: 'page', theme: 'dark', label: tag });
    await listReady(p);
    await thumbsReady(p);
    await p.waitFor('return doc.querySelector(".dc-app")?.dataset.variant === "phone-page"', 'the phone layout');
    await p.click(`.dc-row[data-slug="${CANVAS}"] .dc-row-main`);
    await wallReady(p, 1);
    await p.settle(400);
    await p.click('.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]');
    await p.waitFor('return !!doc.querySelector(\'.dc-popup[role="menu"]\')', 'More actions');
    await p.click('.dc-popup[role="menu"] [role=menuitem]', { text: 'Present' });
    await p.waitFor('return !!doc.querySelector(".dc-present .dc-board[data-present=current][data-state=ready]")', 'the stage to load', 20000);
    await p.settle(500);
    await p.click(laserButton);
    const at = await box(p, '.dc-present-stage');
    const touch = (type, x, y) => p.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, radiusX: 4, radiusY: 4, force: 1, id: 1 }] });
    await touch('touchStart', at.x + at.w * 0.8, at.y + at.h / 2);
    for (let step = 1; step <= 8; step += 1) {
      await touch('touchMove', at.x + at.w * (0.8 - 0.07 * step), at.y + at.h / 2);
      await sleep(16);
    }
    const finger = await read(p);
    check(finger.dot && finger.painted > 50, `${tag}: a finger leaves a trail (${finger.painted})`);
    await p.shot(`${tag}-finger`);
    await touch('touchEnd', 0, 0);
    await sleep(200);
    check(!(await read(p)).dot, `${tag}: lifting the finger takes the dot away`);
    check((await p.guest(`return doc.querySelector('.dc-present-counter').textContent.trim()`)) === '1 / 3', `${tag}: the drag changed no screen`);
    await p.close();
  }
};
