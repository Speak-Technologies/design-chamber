// Visual scenario for what a user test of the whiteboard extras turned up, driven with real mouse, key and touch presses:
//   laser    in Present the laser layer never takes the bar's presses: Exit is still Exit
//   gaps     an item selected, Alt held over another: the gaps between them; let go and they are gone
//   hover    a layers row under the pointer is tinted and its item outlined on the board
//   minimap  with the layers list open, selecting does not move the minimap
//   typing   straight after Ctrl+arrow the first letter typed goes into the new shape; Esc gives the tool letters back
//   small    at 320 px picking a row pans to it without zooming in

const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';

const sticky = (id, x, y, text) => ({ id, type: 'sticky', x, y, w: 200, h: 200, text, color: 'yellow' });
const BOARD = {
  schema: 'design-chamber/board@1',
  pages: [
    {
      id: 'p_fix',
      title: 'Fixes',
      items: [{ id: 'box', type: 'shape', shape: 'rectangle', x: 0, y: 0, w: 200, h: 120 }, sticky('near', 500, 0, 'Near'), sticky('far', 1800, 1200, 'Far')],
    },
  ],
};
const VK = { Alt: 18, Control: 17, Escape: 27, Enter: 13, ArrowRight: 39, ArrowDown: 40 };

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.WB_FIX ?? '';
  const part = (name) => only === '' || new RegExp(only).test(name);
  const open = async (surface, width, height, label, more = {}) => {
    console.log(label);
    const p = await openPage({ width, height, surface, theme: 'light', label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' }, ...more });
    await p.host(`${ITEM}.seed(); ${ITEM}.seedOrganise(); ${ITEM}.agentWrite('align-board', ${JSON.stringify(JSON.stringify(BOARD))}); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"align-board\\"]")', 'the board in the library');
    await p.click('[data-slug="align-board"] button');
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', 'the board to load');
    await sleep(400);
    await p.guest(`${ED}.view.fit('page'); return true`);
    await sleep(600);
    return p;
  };
  const items = async (p) => (await p.host(`${ITEM}.board('align-board')`)).pages[0].items;
  /** A point of the board (world units) in the frame's own px. */
  const at = (p, x, y) => p.guest(`const v = ${ED}.view; const s = v.toScreen({ x: ${x}, y: ${y} }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
  const move = (p, x, y, modifiers = 0) => p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, modifiers });
  const clickOn = async (p, x, y) => {
    const spot = await at(p, x, y);
    await p.clickAt(spot.x, spot.y);
    await sleep(400);
  };
  const key = async (p, name, { ctrl = false, text } = {}) => {
    const event = { key: name, code: name.length === 1 ? `Key${name.toUpperCase()}` : name, modifiers: ctrl ? 2 : 0, windowsVirtualKeyCode: VK[name] ?? name.toUpperCase().charCodeAt(0) };
    await p.send('Input.dispatchKeyEvent', { type: text === undefined ? 'rawKeyDown' : 'keyDown', ...event, ...(text === undefined ? {} : { text }) });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
    await sleep(250);
  };
  const openLayers = async (p) => {
    await p.click('.dc-wl-trigger');
    await p.waitFor('return !!doc.querySelector(".dc-wl-row")', 'the layers rows');
    await sleep(500);
  };

  // ------------------------------------------------------------ laser
  if (part('laser'))
    for (const phone of [false, true]) {
      const tag = phone ? 'phone-390-light-wb-fix-laser' : 'page-1280-light-wb-fix-laser';
      const p = phone ? await open('panel', PHONE.width, PHONE.height, tag, { device: PHONE.device }) : await open('page', 1280, 900, tag);
      if (phone) {
        await p.click('.dc-wb-bar button[aria-label*="More"]');
        await sleep(300);
        await p.click('[role="menuitem"]', { text: 'Present' });
      } else await p.click('.dc-wb-bar button', { text: 'Present' });
      await p.waitFor('return !!doc.querySelector(".dc-wb-frame[data-presenting]")', 'Present');
      await sleep(600);
      const spot = (text) => p.guest(`const b = [...doc.querySelectorAll(".dc-wb-present .dc-present-bar button")].find((n) => (n.textContent + " " + (n.getAttribute("aria-label") ?? "")).includes(${JSON.stringify(text)})); const r = b.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; return { x, y, mine: b.contains(doc.elementFromPoint(x, y)) }`);
      const press = async (where) => {
        if (phone) await p.tap(where.x, where.y);
        else await p.clickAt(where.x, where.y);
        await sleep(500);
      };
      await press(await spot('Laser'));
      const exit = await spot('Exit');
      check(exit.mine, `${tag}: with the laser on, Exit is still under the pointer`);
      await p.shot(`${tag}-01`);
      await press(exit);
      check(!(await p.guest('return !!doc.querySelector(".dc-wb-frame[data-presenting]")')), `${tag}: and one press leaves Present`);
      await p.close();
    }

  // ------------------------------------------------------------ gaps
  if (part('gaps')) {
    const tag = 'page-1280-light-wb-fix-gaps';
    const p = await open('page', 1280, 900, tag);
    const gaps = () => p.guest(`return ${ED}.view.element.dataset.gaps ?? null`);
    await clickOn(p, 100, 60);
    const over = await at(p, 600, 100);
    await move(p, over.x, over.y);
    await sleep(200);
    check((await gaps()) === null, `${tag}: nothing without Alt`);
    await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Alt', code: 'AltLeft', modifiers: 1, windowsVirtualKeyCode: VK.Alt });
    await sleep(300);
    check((await gaps()) === '300', `${tag}: Alt held over another item shows the gap to it (${await gaps()})`);
    await p.shot(`${tag}-01-held`);
    const far = await at(p, 1900, 1300);
    await move(p, far.x, far.y, 1);
    await sleep(300);
    check((await gaps()) === '1600,1080', `${tag}: and follows the pointer to another, both ways (${await gaps()})`);
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Alt', code: 'AltLeft', modifiers: 0, windowsVirtualKeyCode: VK.Alt });
    await sleep(300);
    check((await gaps()) === null, `${tag}: let go and they are gone`);
    const altDown = () => p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Alt', code: 'AltLeft', modifiers: 1, windowsVirtualKeyCode: VK.Alt });
    const altUp = () => p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Alt', code: 'AltLeft', modifiers: 0, windowsVirtualKeyCode: VK.Alt });
    /** Alt held with the pointer resting on the near note. */
    const overNear = async () => {
      const spot = await at(p, 600, 100);
      await move(p, spot.x, spot.y);
      await altDown();
      await move(p, spot.x + 1, spot.y, 1);
      await sleep(300);
    };
    // the board moves under a still pointer
    await overNear();
    check((await gaps()) === '300', `${tag}: shown again (${await gaps()})`);
    await p.guest(`const c = ${ED}.view.camera(); ${ED}.view.setCamera({ ...c, x: c.x + 400 }); return true`);
    await sleep(400);
    check((await gaps()) === null, `${tag}: gone when the board moves the item out from under the pointer (${await gaps()})`);
    await altUp();
    await p.guest(`const c = ${ED}.view.camera(); ${ED}.view.setCamera({ ...c, x: c.x - 400 }); return true`);
    await sleep(400);
    // nothing while words are being written
    await key(p, 'Enter');
    check(await p.guest('return !!doc.querySelector(".dc-wb-editor-input")'), `${tag}: the text editor is open`);
    await overNear();
    check((await gaps()) === null, `${tag}: no gaps while the text editor is open (${await gaps()})`);
    await altUp();
    await key(p, 'Escape');
    await key(p, 'f', { ctrl: true });
    check(await p.guest('return doc.activeElement?.tagName === "INPUT"'), `${tag}: the Find field has the keyboard`);
    await overNear();
    check((await gaps()) === null, `${tag}: no gaps while Alt is pressed in a text field (${await gaps()})`);
    await altUp();
    await p.close();
  }

  // ------------------------------------------------------------ hover and minimap
  if (part('layers')) {
    const tag = 'page-1280-light-wb-fix-layers';
    const p = await open('page', 1280, 900, tag);
    await openLayers(p);
    const map = () => p.guest('const r = doc.querySelector(".dc-wb-minimap").getBoundingClientRect(); return { x: r.left, y: r.top, zoom: doc.querySelector(".dc-wb-chrome").dataset.zoom }');
    const before = await map();
    await p.guest(`${ED}.view.setSelection(['box']); return true`);
    await sleep(600);
    const after = await map();
    check(before.zoom === 'above' && Math.abs(after.y - before.y) < 1 && Math.abs(after.x - before.x) < 1, `${tag}: selecting does not move the minimap (${JSON.stringify([before, after])})`);
    await p.guest(`${ED}.view.setSelection([]); return true`);
    await sleep(400);
    const row = await p.rect('.dc-wl-row[data-id="near"]');
    const tint = () => p.guest('return win.getComputedStyle(doc.querySelector(".dc-wl-row[data-id=near]")).backgroundColor');
    const plain = await tint();
    await move(p, row.x + row.w / 3, row.y + row.h / 2);
    await sleep(300);
    const outlined = () => p.guest(`return ${ED}.view.element.dataset.hover ?? null`);
    check((await tint()) !== plain && (await outlined()) === 'near', `${tag}: a row under the pointer is tinted and its item outlined (${await outlined()})`);
    check((await p.guest('const n = doc.querySelector(".dc-wl-row[data-id=near]"); const s = win.getComputedStyle(n); return s.boxShadow === "none" && s.transform === "none"')), `${tag}: with no lift`);
    await p.shot(`${tag}-01-hover`);
    const board = await at(p, 100, 600);
    await move(p, board.x, board.y);
    await sleep(300);
    check((await outlined()) === null, `${tag}: and the outline goes with the pointer`);
    await p.close();
  }

  // ------------------------------------------------------------ typing after a key-made shape
  if (part('typing')) {
    const tag = 'page-1280-light-wb-fix-typing';
    const p = await open('page', 1280, 900, tag);
    const made = async () => (await items(p)).filter((item) => item.type === 'shape' && item.id !== 'box');
    await clickOn(p, 100, 60);
    await key(p, 'ArrowRight', { ctrl: true });
    await sleep(500);
    for (const letter of ['r', 'e', 'd']) await key(p, letter, { text: letter });
    await clickOn(p, 100, 900);
    await sleep(900);
    let shapes = await made();
    check(shapes.length === 1 && shapes[0]?.text === 'red', `${tag}: what is typed goes into the new shape (${JSON.stringify(shapes.map((item) => item.text))})`);
    check((await p.guest(`return ${ED}.tools.tool()`)) === 'select', `${tag}: and no tool was picked by the letters`);
    await p.guest(`${ED}.view.setSelection([${JSON.stringify(shapes[0]?.id)}]); return true`);
    await p.guest(`${ED}.view.element.focus(); return true`);
    await key(p, 'ArrowDown', { ctrl: true });
    await sleep(500);
    await key(p, 'Escape');
    await key(p, 'r', { text: 'r' });
    check((await p.guest(`return ${ED}.tools.tool()`)) !== 'select', `${tag}: after Esc a letter picks its tool again (${await p.guest(`return ${ED}.tools.tool()`)})`);
    await p.close();
  }

  // ------------------------------------------------------------ a row picked on the narrow rail
  if (part('small')) {
    const tag = 'rail-320-light-wb-fix-small';
    const p = await open('panel', 320, 700, tag);
    await openLayers(p);
    const scale = () => p.guest(`return ${ED}.view.camera().scale`);
    const before = await scale();
    await p.click('.dc-wl-row[data-id="far"] .dc-wl-icon');
    await sleep(900);
    const after = await scale();
    const spot = await at(p, 1900, 1300);
    const stage = await p.guest(`const r = ${ED}.view.element.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }`);
    check(after <= before + 0.001, `${tag}: picking a row does not zoom in (${before} -> ${after})`);
    check(spot.x > stage.l && spot.x < stage.r && spot.y > stage.t && spot.y < stage.b, `${tag}: and brings it into view (${JSON.stringify(spot)})`);
    await p.guest(`${ED}.view.setCamera({ x: 0, y: 0, scale: 3 }); return true`);
    await sleep(500);
    await p.click('.dc-wl-row[data-id="near"] .dc-wl-icon');
    await sleep(900);
    check((await scale()) <= 1.001, `${tag}: from a close zoom it zooms out to fit (${await scale()})`);
    await p.shot(`${tag}-01`);
    await p.close();
  }
};
