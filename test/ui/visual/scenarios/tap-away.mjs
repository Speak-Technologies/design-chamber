// A press that closes something must not also act on what is under it (components/tap-away.ts, openSheet in
// components/kit.ts), with real touch events. A probe button is put under the dimmed area, or beside the open box: the
// finger's tap closes the box and the probe hears nothing. A mouse keeps the desktop's way, unchanged: a press beside a
// menu closes it and also clicks what it landed on. A drag from inside a dialog to the dimmed area closes nothing.

const DIALOG = '.dc-sheet[data-variant="dialog"]:not([data-dc-ghost])';
const SIDE = '.dc-sheet[data-variant="side"]:not([data-dc-ghost])';
const MENU = '.dc-popup:not([data-dc-ghost])';
const DROPDOWN = '.oc-sdk-popup:not(.dc-popup):not([data-dc-ghost])';
const POPOVER = '.dc-pop:not([data-dc-ghost])';
const TABLET = { width: 1180, height: 820, device: { formFactor: 'tablet', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 0, left: 0 }, keyboard: 0 } };

export const run = async ({ PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, sleep }) => {
  const q = (value) => JSON.stringify(value);
  const has = (p, selector) => p.guest(`return !!doc.querySelector(${q(selector)})`);
  const heard = (p) => p.guest('return (win.__probe ?? []).join()');
  /** A button that notes every press, focus and click it gets, centred on `at`. */
  const plant = (p, at, z) =>
    p.guest(`doc.querySelector('.dc-probe')?.remove(); const b = doc.createElement('button'); b.type = 'button'; b.className = 'dc-probe'; b.setAttribute('aria-label', 'Under');
      b.style.cssText = 'position:fixed;left:${at.x - 6}px;top:${at.y - 6}px;width:12px;height:12px;min-width:0;min-height:0;padding:0;border:0;background:red;z-index:${z}';
      win.__probe = []; for (const type of ['pointerdown', 'mousedown', 'click', 'focus']) b.addEventListener(type, () => win.__probe.push(type));
      doc.querySelector('.dc-app').append(b); return true`);
  /** A point of a sheet's dimmed area, with the probe planted under it. */
  const underScrim = async (p, sheet, tag) => {
    const at = await p.guest(`const scrim = doc.querySelector('${sheet} .dc-sheet-scrim');
      for (let y = 8; y < win.innerHeight; y += 4) for (let x = 6; x < win.innerWidth; x += 4) if (doc.elementFromPoint(x, y) === scrim) return { x, y };
      return null`);
    check(at !== null, `${tag}: there is dimmed area to press`);
    await plant(p, at ?? { x: 6, y: 8 }, 1);
    check(await p.guest(`return doc.elementsFromPoint(${at?.x}, ${at?.y}).some((n) => n.className === 'dc-probe') && doc.elementFromPoint(${at?.x}, ${at?.y}).className === 'dc-sheet-scrim'`), `${tag}: the probe is under the dimmed area`);
    return at ?? { x: 6, y: 8 };
  };
  /** A point well clear of the open box, with the probe planted there, on top of the app and under the box. */
  const besideBox = async (p, box, tag) => {
    const at = await p.guest(`const rects = [...doc.querySelectorAll(${q(box)})].map((n) => n.getBoundingClientRect());
      for (let y = win.innerHeight - 60; y > 20; y -= 16) for (let x = 20; x < win.innerWidth; x += 16)
        if (rects.every((r) => x < r.left - 16 || x > r.right + 16 || y < r.top - 16 || y > r.bottom + 16)) return { x, y };
      return null`);
    check(at !== null, `${tag}: there is room beside the box`);
    await plant(p, at ?? { x: 20, y: 20 }, 15);
    check(await p.guest(`return doc.elementFromPoint(${at?.x}, ${at?.y}).className === 'dc-probe'`), `${tag}: the probe is beside the box`);
    return at ?? { x: 20, y: 20 };
  };
  /** A finger's tap there closes what `box` names, and the probe hears nothing. */
  const tapCloses = async (p, at, box, tag) => {
    await p.tap(at.x, at.y);
    await sleep(500);
    await checkSoon(async () => !(await has(p, box)), `${tag}: a tap closes it`);
    const got = await heard(p);
    check(got === '', `${tag}: and what is under it hears nothing (${got || 'nothing'})`);
    check(await p.guest('return doc.activeElement?.className !== "dc-probe"'), `${tag}: and takes no focus`);
  };
  const touchDrag = async (p, from, to) => {
    const send = (type, point) => p.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [{ x: point.x, y: point.y, id: 1 }] : [] });
    await send('touchStart', from);
    for (let step = 1; step <= 6; step += 1) {
      await send('touchMove', { x: from.x + ((to.x - from.x) * step) / 6, y: from.y + ((to.y - from.y) * step) / 6 });
      await sleep(30);
    }
    await send('touchEnd');
  };
  /** From inside the open dialog's body out to the dimmed area beside it, by finger and by mouse. */
  const dragOut = async (p, out, tag) => {
    const from = await p.guest(`const body = doc.querySelector('${DIALOG} .dc-sheet-body').getBoundingClientRect(); return { x: body.left + 6, y: ${out.y} }`);
    check(await p.guest(`return !!doc.elementFromPoint(${from.x}, ${from.y}).closest('.dc-sheet-panel') && doc.elementFromPoint(${out.x}, ${out.y}).className === 'dc-sheet-scrim'`), `${tag}: the drag starts in the dialog and ends on the dimmed area`);
    await touchDrag(p, from, out);
    await sleep(400);
    check(await has(p, DIALOG), `${tag}: a finger dragged out of the dialog leaves it open`);
    await p.drag(from.x, from.y, out.x, out.y);
    await sleep(300);
    check(await has(p, DIALOG), `${tag}: and so does a mouse`);
  };
  /** The dimmed area beside a dialog, level with the middle of its body. */
  const besideDialog = (p) =>
    p.guest(`const panel = doc.querySelector('${DIALOG} .dc-sheet-panel').getBoundingClientRect(); const body = doc.querySelector('${DIALOG} .dc-sheet-body').getBoundingClientRect();
      return { x: Math.max(3, Math.round(panel.left / 2)), y: Math.round(body.top + body.height / 2) }`);

  // ------------------------------------------------------------ a phone: dialog, menu, dropdown
  {
    const tag = 'phone-390-dark-tap-away';
    console.log(tag);
    const p = await openPage({ ...PHONE, surface: 'panel', theme: 'dark', label: tag });
    await listReady(p);
    await thumbsReady(p);
    const NEW = '.dc-rail-head .oc-sdk-btn';
    const newDialog = async () => {
      await p.click(NEW, { text: 'New' });
      await p.click(`${MENU} [role="menuitem"]`, { text: 'Canvas' });
      await p.waitFor(`return !!doc.querySelector('${DIALOG} textarea')`, 'the New design dialog');
      await sleep(300);
      await p.landed();
    };

    await newDialog();
    await dragOut(p, await besideDialog(p), `${tag}: dialog`);
    const dimmed = await underScrim(p, DIALOG, `${tag}: dialog`);
    await tapCloses(p, dimmed, DIALOG, `${tag}: dialog`);
    await p.shot(`${tag}-1-dialog-closed`);

    await p.click(NEW, { text: 'New' });
    await p.waitFor(`return !!doc.querySelector('${MENU} [role=menuitem]')`, 'the New menu');
    await sleep(300);
    const byMenu = await besideBox(p, MENU, `${tag}: menu`);
    await tapCloses(p, byMenu, MENU, `${tag}: menu`);
    // The next tap is an ordinary one again.
    await p.tap(byMenu.x, byMenu.y);
    await sleep(400);
    check((await heard(p)).includes('click'), `${tag}: menu: the tap after that one presses as usual`);

    await p.guest('doc.querySelector(".dc-probe")?.remove(); return true');
    await p.click('.dc-filters-btn');
    await p.waitFor('return doc.querySelector(".dc-rail-filter-area")?.hidden === false', 'the Filters area');
    await sleep(300);
    await p.click('.dc-type-select button');
    await p.waitFor(`return !!doc.querySelector(${q(`${DROPDOWN} [role=option]`)})`, 'the type options');
    await sleep(300);
    const byDropdown = await besideBox(p, DROPDOWN, `${tag}: dropdown`);
    await tapCloses(p, byDropdown, DROPDOWN, `${tag}: dropdown`);
    // A pick inside it still works by finger.
    await p.guest('doc.querySelector(".dc-probe")?.remove(); return true');
    await p.click('.dc-type-select button');
    await p.waitFor(`return !!doc.querySelector(${q(`${DROPDOWN} [role=option]`)})`, 'the type options again');
    await sleep(300);
    const option = await p.rect(`${DROPDOWN} [role="option"]`, 1);
    await p.tap(option.x + option.w / 2, option.y + option.h / 2);
    await checkSoon(() => p.guest('return doc.querySelector(".dc-type-select button")?.getAttribute("aria-label") !== "Type: All types"'), `${tag}: dropdown: a tap on an option still picks it`);
    await p.close();
  }

  /** Settings with a half typed folder path: a press beside it must not drop the words. */
  const settingsKeepsPath = async (p, press, tag) => {
    await p.click('.dc-library-bar .dc-iconbtn[aria-label="Settings"]');
    await p.waitFor(`return !!doc.querySelector('${SIDE} .dc-settings-section input')`, 'Settings');
    await sleep(300);
    await p.landed();
    const path = `${SIDE} .dc-settings-section input`;
    await p.type(path, '/home/me/Half');
    const beside = await underScrim(p, SIDE, `${tag}: Settings with a typed path`);
    await press(beside.x, beside.y);
    await sleep(600);
    check((await p.guest(`return doc.querySelector(${q(path)})?.value ?? null`)) === '/home/me/Half', `${tag}: Settings stays open with the typed path after a press beside it`);
    check((await heard(p)) === '', `${tag}: and nothing under it is pressed`);
    await p.guest('doc.querySelector(".dc-probe")?.remove(); return true');
    await p.click(`${SIDE} [aria-label="Close settings"]`);
    await checkSoon(async () => !(await has(p, SIDE)), `${tag}: its close button still closes it`);
  };

  // ------------------------------------------------------------ a tablet: side sheet, a design frame under a menu, popover
  {
    const tag = 'tablet-1180-dark-tap-away';
    console.log(tag);
    const p = await openPage({ ...TABLET, surface: 'page', theme: 'dark', label: tag, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' } });
    await listReady(p);
    await thumbsReady(p);

    await p.click('.dc-library-bar .dc-iconbtn[aria-label="Settings"]');
    await p.waitFor(`return !!doc.querySelector('${SIDE} .dc-sheet-scrim')`, 'Settings');
    await sleep(300);
    await p.landed();
    const side = await underScrim(p, SIDE, `${tag}: side sheet`);
    await tapCloses(p, side, SIDE, `${tag}: side sheet`);
    await p.guest('doc.querySelector(".dc-probe")?.remove(); return true');
    await settingsKeepsPath(p, (x, y) => p.tap(x, y), tag);

    await p.guest('doc.querySelector(".dc-probe")?.remove(); return true');
    await p.click('.dc-card[data-slug="northwind-pricing"] .dc-card-main');
    await p.waitFor('return !!doc.querySelector(".dc-wall iframe")', 'the page design');
    await sleep(600);
    const spot = await p.guest('const r = doc.querySelector(".dc-wall iframe").getBoundingClientRect(); return { x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2) }');
    const under = () => p.guest(`return doc.elementFromPoint(${spot.x}, ${spot.y})?.tagName`);
    check((await under()) === 'IFRAME', `${tag}: frame: a press there goes into the design (${await under()})`);
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Export' });
    await p.waitFor(`return !!doc.querySelector('${MENU} [role=menuitem]')`, 'the Export menu');
    await sleep(300);
    check((await under()) !== 'IFRAME', `${tag}: frame: with a menu open the design lets the press through (${await under()})`);
    await p.tap(spot.x, spot.y);
    await checkSoon(async () => !(await has(p, MENU)), `${tag}: frame: a tap on the design closes the menu`);
    await checkSoon(async () => (await under()) === 'IFRAME', `${tag}: frame: and the design takes presses again`);

    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Library' });
    await p.host('window.frames[0].__dcFake.whiteboards.seed(); window.frames[0].__dcFake.whiteboards.seedOrganise(); true');
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"links-board\\"]")', 'the boards in the library');
    await p.click('[data-slug="links-board"] button');
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', 'the board');
    await sleep(500);
    await p.click('.dc-wb-tool[data-tool="insert"]');
    await p.click(`${MENU} [role="menuitem"]`, { text: 'Emoji' });
    await p.waitFor(`return doc.querySelectorAll('${POPOVER} .dc-wb-emoji-cell').length > 0`, 'the emoji picker');
    await sleep(300);
    const byPopover = await besideBox(p, POPOVER, `${tag}: popover`);
    await tapCloses(p, byPopover, POPOVER, `${tag}: popover`);
    await p.close();
  }

  // ------------------------------------------------------------ a mouse on the desktop: as before
  {
    const tag = 'page-1400-dark-tap-away';
    console.log(tag);
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label: tag, storage: { 'library-view:page': 'tiles' } });
    await listReady(p);
    await thumbsReady(p);

    await settingsKeepsPath(p, (x, y) => p.clickAt(x, y), tag);

    const newDialog = async () => {
      await p.click('.dc-make-tile[data-type="canvas"]');
      await p.waitFor(`return !!doc.querySelector('${DIALOG} textarea')`, 'the New design dialog');
      await sleep(300);
      await p.landed();
    };
    await newDialog();
    const out = await besideDialog(p);
    const from = await p.guest(`const body = doc.querySelector('${DIALOG} .dc-sheet-body').getBoundingClientRect(); return { x: body.left + 6, y: ${out.y} }`);
    await p.drag(from.x, from.y, out.x, out.y);
    await sleep(300);
    check(await has(p, DIALOG), `${tag}: a mouse dragged out of the dialog leaves it open`);
    const dimmed = await underScrim(p, DIALOG, `${tag}: dialog`);
    await p.clickAt(dimmed.x, dimmed.y);
    await checkSoon(async () => !(await has(p, DIALOG)), `${tag}: a click on the dimmed area closes the dialog`);
    check((await heard(p)) === '', `${tag}: and clicks nothing under it`);

    await p.guest('doc.querySelector(".dc-probe")?.remove(); return true');
    await p.click('.dc-card[data-slug="coffee-subscription"] .dc-card-main');
    await wallReady(p, 6);
    await p.settle(500);
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Export' });
    await p.waitFor(`return !!doc.querySelector('${MENU} [role=menuitem]')`, 'the Export menu');
    await sleep(300);
    const beside = await besideBox(p, MENU, `${tag}: menu`);
    await p.clickAt(beside.x, beside.y);
    await checkSoon(async () => !(await has(p, MENU)), `${tag}: a click beside the menu closes it`);
    const got = await heard(p);
    check(got.includes('pointerdown') && got.includes('click'), `${tag}: and still clicks what it landed on, as on any desktop (${got})`);
    await p.close();
  }
};
