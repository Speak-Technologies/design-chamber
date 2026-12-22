// Visual scenario for the ask box on demand (fix/ask-box-on-demand): the box is shut until asked for, on a design
// canvas, a page, a whiteboard and a design system, rail 320 and 480 and page 1400, dark and light, plus a phone with
// its keyboard up. Per view: shut (the canvas has the room, the button clear of the other controls), opened from the
// button (focus in the field), an unsent message kept through Escape and the × with a dot on the button, a send that
// stays in view, a send that finishes after the box was closed said in a toast, and a few frames of the box growing
// out of the button and shrinking back. DC_ASKD_ONLY=<tag regex> limits the variants while iterating.

const VARIANTS = [
  ['page', 1400, 900, 'dark'],
  ['page', 1400, 900, 'light'],
  ['rail', 320, 780, 'dark'],
  ['rail', 320, 780, 'light'],
  ['rail', 480, 780, 'dark'],
  ['rail', 480, 780, 'light'],
];
const PHONE_DEVICE = { formFactor: 'phone', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 34, left: 0 }, keyboard: 0 };
const ITEM = 'window.frames[0].__dcFake.whiteboards';

const shown = (p, selector) => p.guest(`const n = doc.querySelector(${JSON.stringify(selector)}); return !!n && !n.closest('[data-dc-ghost]') && n.getClientRects().length > 0`);
const boxOpen = (p) => p.guest('return [...doc.querySelectorAll(".dc-ask:not([data-dc-ghost])")].some((n) => n.getClientRects().length > 0)');
const height = (p, selector) => p.guest(`return Math.round(doc.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().height)`);
const attr = (p, selector, name) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.getAttribute(${JSON.stringify(name)}) ?? null`);
const fieldFocused = (p) => p.guest('return doc.activeElement?.classList.contains("dc-ask-input") === true');
const value = (p) => p.guest('return doc.querySelector(".dc-ask:not([data-dc-ghost]) .dc-ask-input").value');

/** The button lies over no other control, and a press on it lands on it. */
const clear = (p, selector) =>
  p.guest(`
    const b = doc.querySelector(${JSON.stringify(selector)}); const r = b.getBoundingClientRect();
    const hit = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const over = [...doc.querySelectorAll('button, [role="button"], [role="slider"], input, a[href]')].filter((n) => n !== b && n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden' && !n.closest('[hidden], [inert], iframe'))
      .filter((n) => { const o = n.getBoundingClientRect(); return o.width > 0 && o.left < r.right - 1 && o.right > r.left + 1 && o.top < r.bottom - 1 && o.bottom > r.top + 1; })
      .map((n) => n.className + ' ' + (n.getAttribute('aria-label') ?? n.textContent.trim()).slice(0, 40));
    return { hit: b.contains(hit), over, inView: r.left >= 0 && r.top >= 0 && r.right <= win.innerWidth && r.bottom <= win.innerHeight };`);

const centre = async (p, selector) => {
  const r = await p.rect(selector);
  return [r.x + r.w / 2, r.y + r.h / 2];
};

/**
 * The growth and the shrink, held still part way: the press is real, then the running animations are paused at a few
 * moments and pictured. With reduced motion there is none to hold.
 */
const motion = async (h, p, tag, button) => {
  const { check, checkSoon } = h;
  const hold = (at) => p.guest(`const all = doc.getAnimations().filter((a) => /^dc-(grow|shrink|fade-out)$/.test(a.animationName ?? '')); for (const a of all) { a.pause(); a.currentTime = ${at}; } return all.map((a) => a.animationName).join(' ')`);
  const release = () => p.guest('for (const a of doc.getAnimations()) a.play(); return true');
  const opener = await centre(p, button);
  for (const at of [10, 60, 130]) {
    // The harness's own toasts sit over the foot of the frame.
    await p.dismissToasts();
    await p.clickAt(...opener);
    const held = await hold(at);
    check(held.includes('dc-grow'), `${tag}: the box grows (${held || 'no animation'})`);
    await p.shot(`${tag}-opening-${at}ms`);
    await release();
    await checkSoon(() => fieldFocused(p), `${tag}: the field has the keyboard while it grows`);
    await p.settle(400);
    const closer = await centre(p, '.dc-ask-close');
    await p.clickAt(...closer);
    const gone = await hold(at);
    check(gone.includes('dc-shrink'), `${tag}: the box shrinks back (${gone || 'no animation'})`);
    await p.shot(`${tag}-closing-${at}ms`);
    await release();
    await p.settle(400);
    check(await p.guest('return doc.querySelectorAll(".dc-ask").length === 1'), `${tag}: nothing of the closing picture is left behind`);
  }
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await p.settle(300);
  await p.clickAt(...opener);
  check((await hold(10)) === '' && (await boxOpen(p)), `${tag}: with reduced motion it just opens`);
  await p.clickAt(...(await centre(p, '.dc-ask-close')));
  check((await hold(10)) === '' && !(await boxOpen(p)), `${tag}: and just shuts`);
};

/** The walk every view shares. `button` opens and shuts the box, `canvas` is what gets the room back. */
const walk = async (h, p, tag, { button, canvas, tip = false }) => {
  const { check, checkSoon } = h;
  check(!(await boxOpen(p)), `${tag}: the box is shut until asked for`);
  check(await shown(p, button), `${tag}: the Ask button is there`);
  check((await attr(p, button, 'aria-expanded')) === 'false', `${tag}: and says the box is shut`);
  const at = await clear(p, button);
  check(at.hit && at.inView && at.over.length === 0, `${tag}: the button is in view and over no other control (${JSON.stringify(at)})`);
  // The one-time tip under a canvas comes by itself and takes a strip: let it come and put it away before measuring.
  if (tip) {
    await checkSoon(() => shown(p, '.dc-arrange-hint[data-shown="true"] .dc-iconbtn'), `${tag}: the first-run tip came`);
    await p.click('.dc-arrange-hint[data-shown="true"] .dc-iconbtn');
    await p.settle(400);
  }
  const room = await height(p, canvas);
  await p.shot(`${tag}-1-shut`);

  await p.click(button);
  await checkSoon(() => boxOpen(p), `${tag}: the button opens the box`);
  await checkSoon(() => fieldFocused(p), `${tag}: with the keyboard in the field`);
  check((await attr(p, button, 'aria-expanded')) === 'true', `${tag}: the button says it is open`);
  check(await p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth'), `${tag}: nothing scrolls sideways`);
  await p.settle(400);
  await p.shot(`${tag}-2-open`);
  const taken = await height(p, canvas);

  await p.type('.dc-ask-input', 'Make the headline shorter');
  await p.key('Escape');
  await checkSoon(async () => !(await boxOpen(p)), `${tag}: Escape shuts it`);
  check((await height(p, canvas)) === room && taken <= room, `${tag}: the canvas has the room again (${taken} → ${await height(p, canvas)} of ${room})`);
  check((await p.guest(`return doc.querySelector(${JSON.stringify(button)}).hasAttribute('data-draft')`)) === true, `${tag}: the button shows the unsent message`);
  check((await attr(p, button, 'aria-label')) === 'Ask the agent (unsent message)', `${tag}: and says so`);
  const dot = await p.guest(`
    const b = doc.querySelector(${JSON.stringify(button)}); const after = getComputedStyle(b, '::after');
    const left = b.getBoundingClientRect().right - parseFloat(getComputedStyle(b).borderRightWidth) - parseFloat(after.right) - parseFloat(after.width);
    const range = doc.createRange(); range.selectNodeContents(b);
    return { label: Math.max(...[...range.getClientRects()].map((r) => r.right)), dot: left };`);
  check(dot.label <= dot.dot + 0.5, `${tag}: the unsent dot clears the label (${JSON.stringify(dot)})`);
  check(await p.guest(`return doc.activeElement !== doc.body`), `${tag}: the keyboard is not lost`);
  await p.shot(`${tag}-3-draft`);

  await p.click(button);
  await checkSoon(() => boxOpen(p), `${tag}: the button opens it again`);
  check((await value(p)) === 'Make the headline shorter', `${tag}: the words are still there`);
  await p.click('.dc-ask-close');
  await checkSoon(async () => !(await boxOpen(p)), `${tag}: its own × shuts it`);
  check(await p.guest(`return doc.activeElement === doc.querySelector(${JSON.stringify(button)})`), `${tag}: and the keyboard goes back to the button`);
  await p.click(button);
  await checkSoon(() => boxOpen(p), `${tag}: open again`);
  await p.click(button);
  await checkSoon(async () => !(await boxOpen(p)), `${tag}: the button shuts it too`);
  await p.click(button);
  await checkSoon(() => boxOpen(p), `${tag}: and opens it`);

  await p.click('.dc-ask:not([data-dc-ghost]) .dc-ask-foot button', { text: 'Send' });
  await checkSoon(() => p.guest('return /chat/i.test(doc.querySelector(".dc-ask-status")?.textContent ?? "")'), `${tag}: after Send the box stays and says where it went`);
  check(await boxOpen(p), `${tag}: a send shuts nothing`);
  check((await p.guest(`return doc.querySelector(${JSON.stringify(button)}).hasAttribute('data-draft')`)) === false, `${tag}: the dot goes with the message`);
  await p.shot(`${tag}-4-sent`);
  await p.click('.dc-ask-close');
  await p.settle(300);
};

const rowOf = (surface, slug) => (surface === 'panel' ? `.dc-row[data-slug="${slug}"] .dc-row-main` : `.dc-card[data-slug="${slug}"] .dc-card-main`);

export const run = async (h) => {
  const { openPage, check, checkSoon, listReady, thumbsReady, wallReady } = h;
  const only = process.env.DC_ASKD_ONLY ? new RegExp(process.env.DC_ASKD_ONLY) : null;
  const skip = (tag) => only !== null && !only.test(tag);

  for (const [kind, width, tall, theme] of VARIANTS) {
    const surface = kind === 'rail' ? 'panel' : 'page';
    const rail = surface === 'panel';
    const film = theme === 'dark' && width !== 480;

    // ---- a design canvas and a page
    for (const [what, slug] of [['canvas', 'coffee-subscription'], ['page', 'invoice-template']]) {
      const tag = `askd-${kind}-${width}-${theme}-${what}`;
      if (skip(tag)) continue;
      console.log(tag);
      const p = await openPage({ width, height: tall, surface, theme, label: tag });
      await listReady(p);
      await thumbsReady(p);
      if (!(await shown(p, rowOf(surface, slug)))) {
        console.log(`${tag}: no sample ${slug}, skipped`);
        await p.close();
        continue;
      }
      await p.click(rowOf(surface, slug));
      await wallReady(p, 1);
      await p.settle(700);
      // A canvas has Ask in its bottom row; a page has the small button.
      const button = what === 'canvas' ? '.dc-wb-ask' : '.dc-ask-launch';
      await walk(h, p, tag, { button, canvas: '.dc-stage', tip: what === 'canvas' });
      if (film && what === 'canvas') await motion(h, p, tag, button);
      await p.close();
    }

    // ---- a whiteboard: the toolbar's own button
    {
      const tag = `askd-${kind}-${width}-${theme}-board`;
      if (!skip(tag)) {
        console.log(tag);
        const p = await openPage({ width, height: tall, surface, theme, label: tag, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' } });
        await p.host(`${ITEM}.seed(); true`);
        await p.waitFor('return !!doc.querySelector("[data-slug=\\"sprint-retro\\"]")', 'the boards');
        await p.click('[data-slug="sprint-retro"] button');
        await p.waitFor('return doc.querySelector(".dc-wb-chrome")?.getAttribute("aria-busy") === "false"', 'the board');
        await p.settle(1800);
        check(await p.guest('return !doc.querySelector(".dc-ask-launch")'), `${tag}: no second button beside the toolbar's`);
        const camera = () => p.guest('return JSON.stringify(win.__dcBoardEditor.view.camera())');
        const still = await camera();
        await p.click('.dc-wb-ask');
        await p.settle(500);
        check((await camera()) === still, `${tag}: nothing on the board moves when the box opens`);
        await p.click('.dc-wb-ask');
        await p.settle(500);
        check((await camera()) === still, `${tag}: or when it shuts`);
        await walk(h, p, tag, { button: '.dc-wb-ask', canvas: '.dc-wb-stage' });
        // The key opens it from the board, and Escape hands the keyboard back to the board.
        await p.guest('doc.querySelector(".dc-wb-surface").focus(); return true');
        await p.key('a', { code: 'KeyA' });
        await checkSoon(() => fieldFocused(p), `${tag}: A opens the box`);
        await p.key('Escape');
        await checkSoon(async () => !(await boxOpen(p)), `${tag}: Escape shuts it`);
        check(await p.guest('return doc.activeElement?.classList.contains("dc-wb-surface") === true'), `${tag}: and the board has the keyboard again`);
        // Closed while the message is on its way: the result is said outside the box.
        await p.click('.dc-wb-ask');
        await p.type('.dc-ask-input', 'What is missing?');
        const before = await p.host('window.__host.toasts.length');
        await p.guest('doc.querySelector(".dc-ask-foot .oc-sdk-btn").click(); doc.querySelector(".dc-ask-close").click(); return true');
        await checkSoon(async () => (await p.host('window.__host.toasts.length')) > before, `${tag}: a send that lands after the box shut is said in a toast`);
        if (film) {
          await p.settle(600);
          await motion(h, p, tag, '.dc-wb-ask');
        }
        await p.close();
      }
    }

    // ---- a design system
    {
      const tag = `askd-${kind}-${width}-${theme}-system`;
      if (!skip(tag)) {
        console.log(tag);
        const p = await openPage({ width, height: tall, surface, theme, label: tag });
        await listReady(p);
        if (rail) await p.click('.dc-rail-head .dc-iconbtn[aria-label="Design systems"]');
        else await p.click('.dc-library-bar .oc-sdk-btn', { text: 'Design systems' });
        await checkSoon(() => p.guest('return doc.querySelectorAll(".dc-sys[data-id]").length >= 5'), `${tag}: the list is up`);
        await p.click('.dc-sys[data-id="tidepool"] .dc-sys-main');
        await checkSoon(() => p.guest('return !!doc.querySelector(".dc-syspg[data-state=\\"ready\\"]")'), `${tag}: the system page loads`);
        await p.settle(1000);
        await walk(h, p, tag, { button: '.dc-ask-launch', canvas: '.dc-sys-board' });
        await p.close();
      }
    }
  }

  // ---- a short touch screen: the canvas's minimap never leaves the stage for the open box, and Zoom in stays reachable
  for (const [width, tall, formFactor, surface] of [[844, 390, 'phone', 'panel'], [667, 375, 'phone', 'panel'], [932, 430, 'phone', 'panel'], [1024, 600, 'tablet', 'panel'], [1024, 600, 'tablet', 'page'], [1400, 900, null, 'page']]) {
    const tag = `askd-short-${width}x${tall}-${surface}`;
    if (skip(tag)) continue;
    console.log(tag);
    const device = formFactor ? { formFactor, pointer: 'coarse', insets: { top: 0, right: 0, bottom: 21, left: 0 }, keyboard: 0 } : null;
    const p = await openPage({ width, height: tall, surface, theme: 'dark', label: tag, device });
    await listReady(p);
    await thumbsReady(p);
    await p.click(rowOf(surface, 'coffee-subscription'));
    await wallReady(p, 1);
    await p.settle(900);
    const press = async (selector) => {
      const at = await centre(p, selector);
      if (formFactor) await p.tap(...at);
      else await p.clickAt(...at);
      await p.settle(500);
    };
    const minimap = () =>
      p.guest(`
        const m = doc.querySelector('.dc-minimap'); if (!m || !m.getClientRects().length || !m.querySelector('.dc-minimap-map').getClientRects().length) return { shown: false, inside: true };
        const a = m.getBoundingClientRect(); const s = doc.querySelector('.dc-stage').getBoundingClientRect();
        return { shown: true, inside: a.top >= s.top - 0.5 && a.bottom <= s.bottom + 0.5, map: [Math.round(a.top), Math.round(a.bottom)], stage: [Math.round(s.top), Math.round(s.bottom)] };`);
    const level = () => p.guest('return doc.querySelector(\'[aria-label="Zoom in"]\').previousElementSibling.textContent.trim()');
    for (const state of ['shut', 'open']) {
      if (state === 'open') {
        await press('.dc-ask-launch');
        await checkSoon(() => boxOpen(p), `${tag}: a press opens the box`);
      }
      const before = await level();
      await press('[aria-label="Zoom in"]');
      check((await level()) !== before, `${tag}, box ${state}: a press on Zoom in zooms (${before} → ${await level()})`);
      const map = await minimap();
      check(map.inside, `${tag}, box ${state}: the minimap is in the canvas or out of the way (${JSON.stringify(map)})`);
      if (state === 'shut' || formFactor === null) check(map.shown, `${tag}, box ${state}: the minimap is there`);
      await p.shot(`${tag}-${state}`);
    }
    await p.close();
  }

  // ---- a phone with its keyboard up: the box stays above it
  for (const theme of ['dark', 'light']) {
    const tag = `askd-phone-${theme}`;
    if (skip(tag)) continue;
    console.log(tag);
    const p = await openPage({ width: 390, height: 844, surface: 'panel', theme, label: tag, device: PHONE_DEVICE });
    await listReady(p);
    await thumbsReady(p);
    await p.click(rowOf('panel', 'coffee-subscription'));
    await wallReady(p, 1);
    await p.settle(900);
    check(!(await boxOpen(p)), `${tag}: shut until asked for`);
    const size = await p.guest('const r = doc.querySelector(".dc-ask-launch").getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]');
    check(size[0] >= 44 && size[1] >= 44, `${tag}: the button takes a finger (${size.join(' x ')})`);
    await p.shot(`${tag}-1-shut`);
    const r = await p.rect('.dc-ask-launch');
    await p.tap(r.x + r.w / 2, r.y + r.h / 2);
    await checkSoon(() => boxOpen(p), `${tag}: a tap opens it`);
    await p.host(`window.__host.setDevice(${JSON.stringify({ ...PHONE_DEVICE, keyboard: 320 })})`);
    await p.settle(700);
    const fits = await p.guest('const a = doc.querySelector(".dc-ask").getBoundingClientRect(); return { bottom: Math.round(a.bottom), keyTop: win.innerHeight - 320, top: Math.round(a.top) }');
    check(fits.bottom <= fits.keyTop + 1 && fits.top >= 0, `${tag}: the box stays above the keyboard (${JSON.stringify(fits)})`);
    await p.shot(`${tag}-2-keyboard`);
    await p.close();
  }
};
