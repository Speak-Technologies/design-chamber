// Nothing in the interface pops into place or snaps away (components/motion.ts, styles/motion.css): side and dock
// panels slide on their edge, notices and disclosures open and close by their height, the library sidebar slides, a
// loading spinner waits a moment before it shows and a busy button keeps its width. Animations are paused part way
// through, so the frames are the same on any machine.

const SHEET = '.dc-sheet:not([data-dc-ghost])';
const DOCK = `.dc-dock ${SHEET}[data-variant="dock"]`;
/** The interface's sheet animations (not its spinners and pulses). */
const CSS_OURS = 'doc.getAnimations().filter((a) => /^dc-(grow|shrink|slide|fade-out|sheet-fade)/.test(a.animationName ?? ""))';

export const run = async ({ openPage, check, checkSoon, listReady, thumbsReady, wallReady, sleep }) => {
  const q = (value) => JSON.stringify(value);
  /** The first match, or the first whose label starts with `text` (a count may follow it). */
  const press = (selector, text = null) =>
    `const el = [...doc.querySelectorAll(${q(selector)})].find((n) => ${text === null ? 'true' : `n.textContent.trim().startsWith(${q(text)})`}); el.focus(); el.click()`;
  /** In one task: do `act`, let the entry start, then pause the sheet's animations at `at`. */
  const frozen = (p, act, at) =>
    p.guest(`${act}; return new Promise((r) => queueMicrotask(r)).then(() => { const list = ${CSS_OURS};
      for (const a of list) { a.pause(); a.currentTime = Number(a.effect.getTiming().duration) * ${at}; } return list.length; })`);
  const finishAll = (p) => p.guest('for (const a of doc.getAnimations()) if (a.effect.getTiming().iterations === 1) a.finish(); win.__freeze = undefined; return true');
  /** Height animations and transform transitions are paused as they start, at `at`. */
  const hold = (p, at) =>
    p.guest(`win.__freeze = ${at};
      if (!win.__patched) { win.__patched = true; const animate = win.Element.prototype.animate;
        win.Element.prototype.animate = function (frames, options) { const a = animate.call(this, frames, options);
          if (win.__freeze !== undefined && options?.id === 'dc-collapse') { a.pause(); a.currentTime = options.duration * win.__freeze; } return a; }; }
      return true`);
  const matrix = (p, selector) =>
    p.guest(`const el = doc.querySelector(${q(selector)}); if (!el) return null; const t = getComputedStyle(el).transform;
      if (t === 'none') return { a: 1, d: 1, e: 0, f: 0 }; const m = new win.DOMMatrix(t); return { a: m.a, d: m.d, e: m.e, f: m.f }`);
  const slid = (m, sign) => m !== null && Math.abs(m.a - 1) < 0.01 && Math.abs(m.d - 1) < 0.01 && Math.abs(m.f) < 0.5 && m.e * sign > 8;
  const clean = (p) => p.guest('return !doc.querySelector("[data-dc-ghost], [data-dc-motion]")');
  const height = (p, selector) => p.guest(`return doc.querySelector(${q(selector)})?.getBoundingClientRect().height ?? null`);

  for (const theme of ['dark', 'light']) {
    const tag = `page-1400-${theme}-calm`;
    console.log(tag);
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme, label: tag, storage: { 'library-view:page': 'tiles' } });
    await listReady(p);
    await thumbsReady(p);

    // ------------------------------------------------ the library sidebar slides
    check(await p.guest('return !doc.querySelector(".dc-side").hasAttribute("data-dc-motion")'), `${tag}: sidebar: nothing moves on the first paint`);
    const TOGGLE = '.dc-library-bar .dc-iconbtn[aria-label="Projects, folders and design systems"]';
    const wide = await p.guest('return doc.querySelector(".dc-library-scroll").getBoundingClientRect().width');
    const freezeSide = (at) =>
      p.guest(`${press(TOGGLE)}; const list = doc.querySelector('.dc-side').getAnimations();
        for (const a of list) { a.pause(); a.currentTime = Number(a.effect.getTiming().duration) * ${at}; } return list.length`);
    check((await freezeSide(0.5)) > 0, `${tag}: sidebar: closing is a transition`);
    const leaving = await matrix(p, '.dc-side');
    check(slid(leaving, -1) && (await p.guest('return getComputedStyle(doc.querySelector(".dc-side")).display')) !== 'none', `${tag}: sidebar: it slides out to the left (${q(leaving)})`);
    check(await p.guest('return doc.querySelector(".dc-side").inert === true'), `${tag}: sidebar: and cannot be clicked or read on the way`);
    await p.shot(`${tag}-1-sidebar-closing`);
    await finishAll(p);
    await checkSoon(() => clean(p), `${tag}: sidebar: it settles`);
    check(await p.guest('return getComputedStyle(doc.querySelector(".dc-side")).visibility === "hidden"'), `${tag}: sidebar: closed, it is hidden`);
    check((await p.guest('return doc.querySelector(".dc-library-scroll").getBoundingClientRect().width')) > wide + 200, `${tag}: sidebar: and the designs take its room`);
    await freezeSide(0.5);
    const coming = await matrix(p, '.dc-side');
    check(slid(coming, -1), `${tag}: sidebar: it slides back in from the left (${q(coming)})`);
    check(await p.guest('return doc.activeElement?.closest(".dc-side") !== null'), `${tag}: sidebar: and focus is inside it, as before`);
    await finishAll(p);
    await checkSoon(() => clean(p), `${tag}: sidebar: and settles open`);
    check(Math.abs((await p.guest('return doc.querySelector(".dc-library-scroll").getBoundingClientRect().width')) - wide) < 1, `${tag}: sidebar: at the width it had`);

    // ------------------------------------------------ Settings, a side panel
    await frozen(p, press('.dc-library-bar .dc-iconbtn[aria-label="Settings"]'), 0.5);
    const sideIn = await matrix(p, `${SHEET}[data-variant="side"] .dc-sheet-panel`);
    check(slid(sideIn, 1), `${tag}: settings: slides in from the right edge (${q(sideIn)})`);
    await p.shot(`${tag}-2-settings-opening`);
    await finishAll(p);
    await p.waitFor('return !!doc.querySelector("[data-agent-built-in]")', 'the Your agent section');
    check(await p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth && doc.querySelector(".dc-app").scrollLeft === 0'), `${tag}: settings: nothing scrolls sideways`);

    // ---- a disclosure inside it
    const BODY = '.dc-more-body';
    await p.guest('doc.querySelector(".dc-more-summary").scrollIntoView({ block: "center" }); return true');
    await p.settle(200);
    await hold(p, 0.4);
    await p.guest('doc.querySelector(".dc-more-summary").click(); return true');
    const openingBody = await height(p, BODY);
    await p.shot(`${tag}-3-disclosure-opening`);
    await finishAll(p);
    await checkSoon(() => clean(p), `${tag}: disclosure: opening ends`);
    const fullBody = await height(p, BODY);
    check(openingBody > 0 && openingBody < fullBody - 4, `${tag}: disclosure: it grows (${openingBody} then ${fullBody})`);
    await hold(p, 0.5);
    await p.guest('doc.querySelector(".dc-more-summary").click(); return true');
    const closingBody = await height(p, BODY);
    check(closingBody > 0 && closingBody < fullBody - 4, `${tag}: disclosure: it shrinks (${closingBody} of ${fullBody})`);
    check(await p.guest('return doc.querySelector(".dc-more-body").inert === true'), `${tag}: disclosure: and cannot be clicked on the way`);
    await finishAll(p);
    await checkSoon(() => p.guest('return doc.querySelector("details.dc-more").open === false'), `${tag}: disclosure: then it is closed`);
    // Closed and reopened half way: it ends open, at full height.
    await p.guest('doc.querySelector(".dc-more-summary").click(); return true');
    await sleep(300);
    await hold(p, 0.5);
    await p.guest('doc.querySelector(".dc-more-summary").click(); return true');
    await p.guest('doc.querySelector(".dc-more-summary").click(); return true');
    await finishAll(p);
    await checkSoon(async () => (await clean(p)) && (await p.guest('return doc.querySelector("details.dc-more").open && !doc.querySelector(".dc-more-body").inert')) && Math.abs((await height(p, BODY)) - fullBody) < 1, `${tag}: disclosure: reopened half way, it ends open and whole`);

    await frozen(p, 'doc.querySelector(".dc-sheet-head .dc-iconbtn").click()', 0.5);
    const sideOut = await matrix(p, '.dc-sheet[data-dc-ghost] .dc-sheet-panel');
    check(slid(sideOut, 1), `${tag}: settings: slides back out to the right (${q(sideOut)})`);
    await p.shot(`${tag}-4-settings-closing`);
    await finishAll(p);
    await checkSoon(() => clean(p), `${tag}: settings: and is gone`);

    // ------------------------------------------------ the dock beside the wall
    await p.click('.dc-card[data-slug="coffee-subscription"] .dc-card-main');
    await wallReady(p, 6);
    await p.settle(600);
    const VERSIONS = press('.dc-toolbar .oc-sdk-btn', 'Versions');
    await frozen(p, VERSIONS, 0.5);
    const dockIn = await matrix(p, `${DOCK} .dc-sheet-panel`);
    check(slid(dockIn, 1), `${tag}: dock: slides in from the right edge (${q(dockIn)})`);
    check(await p.guest('return getComputedStyle(doc.querySelector(".dc-dock")).backgroundColor === "rgba(0, 0, 0, 0)"'), `${tag}: dock: its column is not painted ahead of it`);
    await p.shot(`${tag}-5-dock-opening`);
    await finishAll(p);
    await p.waitFor('return !!doc.querySelector(".dc-version")', 'the versions');
    await checkSoon(() => clean(p), `${tag}: dock: it settles`);
    check(await p.guest('return getComputedStyle(doc.querySelector(".dc-dock")).backgroundColor !== "rgba(0, 0, 0, 0)"'), `${tag}: dock: and is a column again`);

    // ---- one drawer for another: the dock is already there, so nothing slides again
    const swaps = await frozen(p, press('.dc-toolbar .oc-sdk-btn', 'Comments'), 0.5);
    const swapped = await matrix(p, `${DOCK} .dc-sheet-panel`);
    check(swaps === 0 && swapped !== null && Math.abs(swapped.e) < 0.5, `${tag}: dock: Comments takes Versions' place without sliding (${swaps}, ${q(swapped)})`);
    await frozen(p, press('.dc-toolbar .oc-sdk-btn', 'Comments'), 0.5);
    const dockOut = await matrix(p, '.dc-sheet[data-dc-ghost][data-variant="dock"] .dc-sheet-panel');
    check(slid(dockOut, 1), `${tag}: dock: slides back out to the right (${q(dockOut)})`);
    await p.shot(`${tag}-8-dock-closing`);
    await finishAll(p);
    await checkSoon(() => clean(p), `${tag}: dock: and is gone`);

    // ------------------------------------------------ a spinner waits, a busy button keeps its width
    // A design whose versions have not been read yet, so the drawer has to wait for them.
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Library' });
    await p.click('.dc-card[data-slug="onboarding-flow"] .dc-card-main');
    await p.waitFor('return !!doc.querySelector(".dc-wall")', 'another design');
    await p.settle(600);
    await p.route('GET /designs/:slug/versions', { delayMs: 1500, body: { versions: [], dirty: false } });
    const SPIN = `${DOCK} .dc-loading .oc-sdk-spinner`;
    // Read in the task that opens the drawer: by the time the harness has waited for the panel, the moment has passed.
    const atOnce = await p.guest(`${VERSIONS}; return new Promise((r) => queueMicrotask(r)).then(() => { const s = doc.querySelector(${q(SPIN)}); return s ? getComputedStyle(s).opacity : null; })`);
    check(atOnce === '0', `${tag}: spinner: not shown at once (${atOnce})`);
    await checkSoon(() => p.guest(`return !doc.querySelector(${q(SPIN)}) || getComputedStyle(doc.querySelector(${q(SPIN)})).opacity === '1'`), `${tag}: spinner: shown when the wait goes on`);
    await p.route('GET /designs/:slug/versions', null);
    await p.close();
  }

  // ------------------------------------------------ a notice opens and closes by its height (a design system's page)
  for (const theme of ['dark', 'light']) {
    const tag = `page-1400-${theme}-calm-notice`;
    console.log(tag);
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme, label: tag });
    await listReady(p);
    await p.click('.dc-library-bar .oc-sdk-btn', { text: 'Design systems' });
    await p.waitFor('return doc.querySelectorAll(".dc-sys[data-id]").length >= 5', 'the design systems');
    await p.click('.dc-sys[data-id="tidepool"] .dc-sys-main');
    await p.waitFor('return !!doc.querySelector(".dc-syspg[data-state=\\"ready\\"]")', 'the system page');
    await p.settle(500);
    await p.click('.dc-syspg-tools .oc-sdk-btn', { text: 'Versions' });
    await p.waitFor('return !!doc.querySelector(".dc-version-actions .oc-sdk-btn")', 'the versions');
    await p.settle(300);
    const BAR = '.dc-notices > [data-notice="viewing"]:not([data-dc-ghost])';
    await hold(p, 0.15);
    await p.guest(`${press('.dc-version-actions .oc-sdk-btn', 'View')}; return true`);
    // Polled without the harness's own wait for motion to end: the animation is paused, not running.
    await checkSoon(() => p.guest(`return !!doc.querySelector('${BAR}')`), `${tag}: the viewing bar shows`);
    const barIn = await height(p, BAR);
    await p.shot(`${tag}-1-opening`);
    await finishAll(p);
    await checkSoon(() => clean(p), `${tag}: it lands`);
    const barFull = await height(p, BAR);
    check(barIn < barFull - 4, `${tag}: it opens by its height (${barIn} then ${barFull})`);
    await hold(p, 0.4);
    await p.guest(`${press('.dc-notices button', 'Back to current')}; return true`);
    const out = await p.guest(`const copy = doc.querySelector('.dc-notices [data-dc-ghost]'); return copy ? { h: copy.getBoundingClientRect().height, inert: copy.inert, hidden: copy.getAttribute('aria-hidden'), pointer: getComputedStyle(copy).pointerEvents } : null`);
    check(out !== null && out.h > 0 && out.h < barFull - 4 && out.inert && out.hidden === 'true' && out.pointer === 'none', `${tag}: it closes by its height, out of reach (${q(out)})`);
    await p.shot(`${tag}-2-closing`);
    await finishAll(p);
    await checkSoon(() => p.guest('return !doc.querySelector(".dc-notices [data-notice=viewing], .dc-notices [data-dc-ghost]")'), `${tag}: then it is gone`);
    await p.close();
  }

  // ------------------------------------------------ under 900 px the sidebar floats over the grid, and slides too
  {
    const tag = 'page-820-dark-calm';
    console.log(tag);
    const p = await openPage({ width: 820, height: 800, surface: 'page', theme: 'dark', label: tag, storage: { 'library-view:page': 'tiles' } });
    await listReady(p);
    await thumbsReady(p);
    const TOGGLE = '.dc-library-bar .dc-iconbtn[aria-label="Projects, folders and design systems"]';
    const state = () => p.guest('const s = getComputedStyle(doc.querySelector(".dc-side")); return { visibility: s.visibility, moving: s.transitionProperty, grid: doc.querySelector(".dc-library-scroll").getBoundingClientRect().width }');
    const atFirst = await state();
    check(atFirst.visibility === 'hidden' && (await clean(p)), `${tag}: it starts closed without sliding (${q(atFirst)})`);
    await p.guest(`${press(TOGGLE)}; const list = doc.querySelector('.dc-side').getAnimations(); for (const a of list) { a.pause(); a.currentTime = Number(a.effect.getTiming().duration) * 0.3; } return true`);
    const coming = await matrix(p, '.dc-side');
    check(slid(coming, -1) && (await state()).grid === atFirst.grid, `${tag}: it slides in over the grid, which stays put (${q(coming)})`);
    await p.shot(`${tag}-1-sidebar-opening`);
    await finishAll(p);
    await checkSoon(() => clean(p), `${tag}: it lands`);
    await p.key('Escape', { focus: '.dc-side-main' });
    await checkSoon(async () => (await state()).visibility === 'hidden', `${tag}: Escape slides it away and it ends hidden`);
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await p.guest(`${press(TOGGLE)}; return true`);
    check((await p.guest('return doc.querySelector(".dc-side").getAnimations().length')) === 0 && (await state()).visibility === 'visible', `${tag}: reduced motion: it opens at once`);
    await p.guest(`${press('.dc-library-bar .dc-iconbtn[aria-label="Settings"]')}; return new Promise((r) => queueMicrotask(r)).then(() => true)`);
    check((await p.guest(`return ${CSS_OURS}.length`)) === 0, `${tag}: reduced motion: and Settings does not slide`);
    await p.close();
  }

  // ------------------------------------------------ a busy button, on the rail
  for (const theme of ['dark', 'light']) {
    const tag = `rail-360-${theme}-calm`;
    console.log(tag);
    const p = await openPage({ width: 360, height: 780, surface: 'panel', theme, label: tag });
    await listReady(p);
    await thumbsReady(p);

    // ---- the Filters area opens and closes by its height
    const AREA = '.dc-rail-filter-area';
    await hold(p, 0.4);
    await p.guest('doc.querySelector(".dc-filters-btn").click(); return true');
    const areaIn = await height(p, AREA);
    await p.shot(`${tag}-1-filters-opening`);
    await finishAll(p);
    await checkSoon(() => clean(p), `${tag}: filters: opening ends`);
    const areaFull = await height(p, AREA);
    check(areaIn < areaFull - 4, `${tag}: filters: it opens by its height (${areaIn} then ${areaFull})`);
    await hold(p, 0.5);
    await p.guest('doc.querySelector(".dc-filters-btn").click(); return true');
    const areaOut = await height(p, AREA);
    check(areaOut > 0 && areaOut < areaFull - 4, `${tag}: filters: and closes by it (${areaOut})`);
    await finishAll(p);
    await checkSoon(() => p.guest(`return doc.querySelector('${AREA}').hidden === true`), `${tag}: filters: then it is hidden`);

    // ---- reduced motion: everything is at once
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await p.guest('doc.querySelector(".dc-filters-btn").click(); return true');
    check((await clean(p)) && (await p.guest(`return doc.querySelector('${AREA}').getBoundingClientRect().height`)) === areaFull, `${tag}: reduced motion: filters open at once`);
    await p.guest('doc.querySelector(".dc-filters-btn").click(); return true');
    check(await p.guest(`return doc.querySelector('${AREA}').hidden === true`), `${tag}: reduced motion: and close at once`);
    await p.send('Emulation.setEmulatedMedia', { features: [] });

    // ---- a busy button
    await p.click('.dc-row[data-slug="coffee-subscription"] .dc-row-main');
    await wallReady(p, 2);
    await p.settle(500);
    await p.click('.dc-iconbtn[aria-label="Versions"]');
    await p.waitFor('return !!doc.querySelector(".dc-version-actions .oc-sdk-btn")', 'the versions');
    await p.settle(300);
    const RESTORE = '[...doc.querySelectorAll(".dc-version-actions .oc-sdk-btn")].find((b) => b.textContent.trim() === "Restore")';
    const rest = await p.guest(`const b = ${RESTORE}; b.dataset.probe = 'restore'; return b.getBoundingClientRect().width`);
    await p.route('POST /designs/:slug/versions/:vid/restore', { delayMs: 1500, status: 500, body: { error: 'internal', message: 'No.' } });
    await p.click('[data-probe="restore"]');
    await p.waitFor('return !!doc.querySelector(".dc-version-actions .oc-sdk-btn[data-loading=true]")', 'the busy button');
    const busy = await p.guest(`const b = doc.querySelector('.dc-version-actions .oc-sdk-btn[data-loading=true]'); const ring = b.querySelector('.oc-sdk-spinner-ring').getBoundingClientRect(); const r = b.getBoundingClientRect();
      return { width: r.width, ringInside: ring.left >= r.left - 0.5 && ring.right <= r.right + 0.5 && ring.width > 0, name: b.textContent.trim(), busy: b.getAttribute('aria-busy') }`);
    check(Math.abs(busy.width - rest) < 0.5 && busy.ringInside && busy.name === 'Restore' && busy.busy === 'true', `${tag}: busy button: same width, ring inside, same name (${rest} then ${q(busy)})`);
    await p.shot(`${tag}-2-busy-button`);
    await p.close();
  }
};
