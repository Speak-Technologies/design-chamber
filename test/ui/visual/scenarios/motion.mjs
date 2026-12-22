// The interface's motion (components/motion.ts, styles/motion.css), pictured part way through: a menu, a popover that
// opens upwards (the board's emoji picker, over the bottom toolbar), the Versions drawer, a kit dropdown and a
// phone sheet. Animations are paused in the same task that starts them and set to a fraction of their time, so the
// frames are the same on any machine. Also checked in a real browser: the origin is at the trigger, a closing copy takes
// no clicks and leaves no name or role behind, reopening half way through works, nothing is left once they end, reduced
// motion moves nothing, and a finger can swipe a bottom sheet away.

/** The interface's opening and closing animations (not its spinners and pulses). */
const OURS = 'doc.getAnimations().filter((a) => /^dc-(grow|shrink|slide|fade-out|sheet-fade)/.test(a.animationName ?? ""))';
/** Pause them at `at` (0 to 1 of each); answers how many there were. */
const FREEZE = (at) => `const list = ${OURS};
  for (const a of list) { a.pause(); a.currentTime = Number(a.effect.getTiming().duration) * ${at}; }
  return list.length;`;

export const run = async ({ PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, sleep }) => {
  const q = (value) => JSON.stringify(value);
  /** In one task: do `act`, let the microtask that starts an entry run, then pause at `at`. */
  const frozen = (p, act, at) => p.guest(`${act}; return new Promise((r) => queueMicrotask(r)).then(() => { ${FREEZE(at)} });`);
  const finishAll = (p) => p.guest(`for (const a of ${OURS}) a.finish(); return true`);
  const press = (selector, text = null) =>
    `const el = [...doc.querySelectorAll(${q(selector)})].find((n) => ${text === null ? 'true' : `n.textContent.trim().includes(${q(text)})`}); el.focus(); el.click()`;
  const escape = 'doc.activeElement.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))';
  const clean = (p) =>
    p.guest('return doc.querySelectorAll("[data-dc-ghost], [data-dc-motion]").length === 0');
  /** Where the box's transform origin is in the window, and the trigger's box. */
  const origin = (p, box, trigger) =>
    p.guest(`const el = doc.querySelector(${q(box)}); const t = doc.querySelector(${q(trigger)}).getBoundingClientRect();
      const [x, y] = el.style.transformOrigin.split(' ').map(parseFloat); const left = el.offsetParent ? el.offsetParent.getBoundingClientRect().left + el.offsetLeft : el.offsetLeft;
      const top = el.offsetParent ? el.offsetParent.getBoundingClientRect().top + el.offsetTop : el.offsetTop;
      return { x: left + x, y: top + y, inside: left + x >= t.left - 2 && left + x <= t.right + 2 && top + y >= t.top - 2 && top + y <= t.bottom + 2, h: el.offsetHeight, originY: y }`);

  for (const theme of ['dark', 'light']) {
    const tag = `page-1400-${theme}-motion`;
    console.log(tag);
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme, label: tag, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' } });
    await listReady(p);
    await thumbsReady(p);
    await p.click('.dc-card[data-slug="coffee-subscription"] .dc-card-main');
    await wallReady(p, 6);
    await p.settle(600);

    // ---- a menu (Export, at the top right)
    const EXPORT = press('.dc-toolbar .oc-sdk-btn', 'Export');
    check((await frozen(p, EXPORT, 0.25)) === 1, `${tag}: the menu has one entry animation`);
    await p.shot(`${tag}-1-menu-open-25`);
    await p.guest(FREEZE(0.6));
    await p.shot(`${tag}-2-menu-open-60`);
    await finishAll(p);
    await p.guest(`${press('.dc-toolbar .oc-sdk-btn', 'Export')}; return true`);
    await checkSoon(() => clean(p), `${tag}: after closing, no copy and no mark is left`);
    await p.guest(`${EXPORT}; return true`);
    await sleep(300);
    const menu = await origin(p, '.dc-popup', '.dc-toolbar [aria-haspopup="menu"][aria-expanded="true"]');
    check(menu.inside && menu.originY < 0, `${tag}: the menu grows from its button, above it (${q(menu)})`);
    check((await p.guest('return getComputedStyle(doc.querySelector(".dc-popup")).transform')) === 'none', `${tag}: once it has landed there is no transform left`);
    const closing = await frozen(p, escape, 0.45);
    const during = await p.guest(`const copy = doc.querySelector('[data-dc-ghost]'); const r = copy.getBoundingClientRect(); const hit = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { live: doc.querySelectorAll('.dc-popup:not([data-dc-ghost])').length, named: copy.querySelectorAll('[role], [id]').length + (copy.hasAttribute('role') ? 1 : 0), hit: !!hit && copy.contains(hit), expanded: [...doc.querySelectorAll('.dc-toolbar [aria-haspopup="menu"]')].some((b) => b.getAttribute('aria-expanded') === 'true'), focus: doc.activeElement?.textContent?.trim() }`);
    check(closing === 1 && during.live === 0 && !during.expanded, `${tag}: closing, the menu itself is already gone (${q(during)})`);
    check(during.named === 0 && !during.hit && during.focus.includes('Export'), `${tag}: the copy has no role or id, takes no click, and focus is back on the button (${q(during)})`);
    await p.shot(`${tag}-3-menu-close-45`);
    // Reopened half way through: one menu, no copy.
    await p.guest(`${EXPORT}; return true`);
    check((await p.guest('return doc.querySelectorAll(".dc-popup").length')) === 1 && (await p.guest('return !doc.querySelector("[data-dc-ghost]")')), `${tag}: reopening mid-close leaves one menu and no copy`);
    await sleep(250);
    await p.key('Escape');
    await checkSoon(() => clean(p), `${tag}: and it closes cleanly`);

    // ---- the drawer (Versions)
    const VERSIONS = press('.dc-toolbar .oc-sdk-btn', 'Versions');
    await frozen(p, VERSIONS, 0.3);
    await p.shot(`${tag}-4-drawer-open-30`);
    await finishAll(p);
    await p.waitFor('return !!doc.querySelector(".dc-version")', 'the versions');
    await sleep(200);
    await frozen(p, VERSIONS, 0.5);
    const lifted = await p.guest(`const copy = doc.querySelector('.dc-sheet[data-dc-ghost]'); return copy ? { position: getComputedStyle(copy).position, rows: copy.querySelectorAll('.dc-version').length, dock: doc.querySelector('.dc-dock').hidden } : null`);
    check(lifted !== null && lifted.position === 'fixed' && lifted.rows > 0 && lifted.dock, `${tag}: the drawer's copy stays over the wall with its content while the wall already has the room (${q(lifted)})`);
    await p.shot(`${tag}-5-drawer-close-50`);
    await checkSoon(() => clean(p), `${tag}: the drawer's copy goes`);

    // ---- a kit dropdown (Show at, when the toolbar has one) is covered on the rail below.

    // ---- a popover that opens upwards: the board's emoji picker, over the Insert button in the bottom toolbar
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Library' });
    await p.host('window.frames[0].__dcFake.whiteboards.seed(); window.frames[0].__dcFake.whiteboards.seedOrganise(); true');
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"links-board\\"]")', 'the boards in the library');
    await p.click('[data-slug="links-board"] button');
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', 'the board');
    await sleep(400);
    const INSERT = '.dc-wb-tool[data-tool="insert"]';
    const openPicker = async () => {
      await p.click(INSERT);
      await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem]")', 'the Insert menu');
      await sleep(250);
      return press('.dc-popup [role="menuitem"]', 'Emoji');
    };
    await frozen(p, await openPicker(), 0.3);
    await p.shot(`${tag}-6-popover-up-open-30`);
    await finishAll(p);
    await p.waitFor('return doc.querySelectorAll(".dc-wb-emoji-cell").length > 0', 'the emoji');
    await sleep(150);
    const up = await origin(p, '.dc-pop', INSERT);
    check(up.inside && up.originY >= up.h, `${tag}: the picker opens upwards and grows from the button under it (${q(up)})`);
    await p.shot(`${tag}-7-popover-up-open`);
    await frozen(p, escape, 0.45);
    await p.shot(`${tag}-8-popover-up-close-45`);
    await checkSoon(() => clean(p), `${tag}: the popover's copy goes`);

    // ---- reduced motion
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    const again = await openPicker();
    check((await frozen(p, again, 0.3)) === 0, `${tag}: reduced motion: opening moves nothing`);
    check((await frozen(p, escape, 0.3)) === 0 && (await clean(p)) && (await p.guest('return !doc.querySelector(".dc-pop")')), `${tag}: reduced motion: closing is at once, with no copy`);
    await p.close();
  }

  for (const theme of ['dark', 'light']) {
    const tag = `rail-360-${theme}-motion`;
    console.log(tag);
    const p = await openPage({ width: 360, height: 780, surface: 'panel', theme, label: tag });
    await listReady(p);
    await thumbsReady(p);
    // ---- a dialog, from the button that opened it
    await p.click('.dc-rail-head .oc-sdk-btn', { text: 'New' });
    await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem]")', 'the New menu');
    await sleep(250);
    await frozen(p, press('.dc-popup [role="menuitem"]', 'Canvas'), 0.3);
    check(await p.guest('return !doc.querySelector(".dc-popup[data-dc-ghost]")'), `${tag}: no closing menu is left drawn over the dialog`);
    // The menu hands focus back to New before the dialog opens, so that is what the dialog grows out of.
    const from = await p.guest('const panel = doc.querySelector(".dc-sheet-panel"); const t = [...doc.querySelectorAll(".dc-rail-head .oc-sdk-btn")].find((b) => b.textContent.includes("New")).getBoundingClientRect(); const left = panel.offsetLeft + panel.offsetParent.getBoundingClientRect().left; const top = panel.offsetTop + panel.offsetParent.getBoundingClientRect().top; const [x, y] = panel.style.transformOrigin.split(" ").map(parseFloat); return { x: left + x, y: top + y, t: [t.left, t.right, t.top, t.bottom] }');
    check(from.x >= from.t[0] - 2 && from.x <= from.t[1] + 2 && from.y >= from.t[2] - 2 && from.y <= from.t[3] + 2, `${tag}: the dialog grows out of the New button (${q(from)})`);
    await p.shot(`${tag}-1-dialog-open-30`);
    await finishAll(p);
    await sleep(200);
    await frozen(p, escape, 0.5);
    await p.shot(`${tag}-2-dialog-close-50`);
    await checkSoon(() => clean(p), `${tag}: the dialog's copy goes`);

    // ---- the kit's own dropdown (the Type filter)
    await p.click('.dc-filters-btn');
    await p.waitFor('return doc.querySelector(".dc-rail-filter-area")?.hidden === false', 'the Filters area');
    await sleep(300);
    await p.click('.dc-type-select button');
    await p.waitFor('return !!doc.querySelector(".oc-sdk-popup [role=option]")', 'the type options');
    await sleep(250);
    const kit = await p.guest('const el = doc.querySelector(".oc-sdk-popup"); const t = doc.querySelector(".dc-type-select button").getBoundingClientRect(); const [x, y] = el.style.transformOrigin.split(" ").map(parseFloat); return { x: parseFloat(el.style.left) + x, y: parseFloat(el.style.top) + y, t: [t.left, t.right, t.top, t.bottom] }');
    check(kit.x >= kit.t[0] - 2 && kit.x <= kit.t[1] + 2 && kit.y >= kit.t[2] - 2 && kit.y <= kit.t[3] + 2, `${tag}: the kit's dropdown grows from its trigger (${q(kit)})`);
    await frozen(p, escape, 0.45);
    check(await p.guest('const copy = doc.querySelector(".oc-sdk-popup[data-dc-ghost]"); return !!copy && !copy.querySelector("[role=option]")'), `${tag}: the closing dropdown is a copy without options to find`);
    await p.shot(`${tag}-3-select-close-45`);
    await checkSoon(() => clean(p), `${tag}: the dropdown's copy goes`);
    await p.click('.dc-type-select button');
    await p.waitFor('return !!doc.querySelector(".oc-sdk-popup [role=option]")', 'the type options a second time');
    await p.click('.oc-sdk-popup [role=option]', { text: 'Canvases' });
    await checkSoon(() => p.guest('return doc.querySelector(".dc-type-select button")?.getAttribute("aria-label") === "Type: Canvases"'), `${tag}: a pick still works after the dropdown has been closed and reopened`);
    await p.close();
  }

  for (const theme of ['dark', 'light']) {
    const tag = `phone-390-${theme}-motion`;
    console.log(tag);
    const p = await openPage({ ...PHONE, surface: 'panel', theme, label: tag });
    await listReady(p);
    await thumbsReady(p);
    await p.click('.dc-row[data-slug="coffee-subscription"] .dc-row-main');
    await wallReady(p, 2);
    await p.settle(500);
    await p.click('.dc-tweaks-btn');
    await p.waitFor('return !!doc.querySelector(".dc-sheet[data-variant=bottom] .dc-sheet-head")', 'the Tweaks sheet');
    await sleep(350);
    const head = await p.rect('.dc-sheet[data-variant="bottom"] .dc-sheet-head');
    const at = [head.x + head.w * 0.35, head.y + head.h / 2];
    const touch = (type, y) => p.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: at[0], y, id: 0 }] });
    const drag = async (distance) => {
      await touch('touchStart', at[1]);
      for (let step = 1; step <= 6; step += 1) {
        await touch('touchMove', at[1] + (distance * step) / 6);
        await sleep(60);
      }
    };
    await drag(36);
    await sleep(300);
    await touch('touchEnd');
    await checkSoon(() => p.guest('const panel = doc.querySelector(".dc-sheet[data-variant=bottom] .dc-sheet-panel"); return !!panel && panel.style.transform === ""'), `${tag}: a short slow drag springs back and the sheet stays`);
    await sleep(250);
    await drag(140);
    check(await p.guest('return doc.querySelector(".dc-sheet[data-variant=bottom] .dc-sheet-panel")?.style.transform.startsWith("translateY(")'), `${tag}: the sheet follows the finger`);
    await p.shot(`${tag}-1-sheet-dragged`);
    await touch('touchEnd');
    await checkSoon(() => p.guest('return !doc.querySelector(".dc-sheet[data-variant=bottom]")'), `${tag}: letting go far enough down closes it`);
    check(await p.guest('return doc.querySelector(".dc-tweaks-btn").getAttribute("aria-pressed") !== "true"'), `${tag}: and the Tweaks button is off again`);
    await p.close();
  }
};
