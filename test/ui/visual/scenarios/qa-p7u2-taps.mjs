// QA round 2 of the widgets fix: after a tap on the board, the first press on whatever it brought up works, for a finger,
// a pen, a mouse, the keyboard and code; and the tap itself presses nothing on it.
const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';
const file = JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'p_w', title: 'Workshop', items: [
  { id: 'n1', type: 'sticky', x: 0, y: 0, w: 120, h: 120, text: 'One' },
  { id: 'n2', type: 'sticky', x: 0, y: 400, w: 120, h: 120, text: 'Two' },
  { id: 'tim', type: 'widget', widget: 'timer', x: 400, y: 0, w: 260, h: 176, seconds: 90 },
  { id: 'lst', type: 'widget', widget: 'checklist', x: 400, y: 400, w: 280, title: 'List', tasks: [{ text: 'a' }, { text: 'b' }] },
] }] });
export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  for (const [label, width, height, extra] of [['phone', 390, 780, { device: PHONE.device }], ['page', 1400, 900, {}]]) {
    const p = await openPage({ width, height, surface: 'page', theme: 'dark', label: `qa taps ${label}`, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' }, ...extra });
    await p.host(`${ITEM}.seed(); ${ITEM}.agentWrite('blank-board', ${JSON.stringify(file)}); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"blank-board\\"]")', 'the board in the library');
    await p.click('[data-slug="blank-board"] button');
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', 'the board');
    await sleep(500);
    await p.guest('win.__clicks = []; win.addEventListener("click", (e) => win.__clicks.push([e.pointerType, e.detail, e.target.closest("[data-key],[role=menuitem],button")?.getAttribute("data-key") ?? e.target.className]), true); return true');
    const touch = async (pt, hold = 0) => {
      await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] });
      if (hold) await sleep(hold);
      await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(450);
    };
    const press = (kind) => async (pt) => {
      const e = { x: pt.x, y: pt.y, button: 'left', clickCount: 1, pointerType: kind };
      await p.send('Input.dispatchMouseEvent', { ...e, type: 'mouseMoved', button: 'none' });
      await p.send('Input.dispatchMouseEvent', { ...e, type: 'mousePressed', buttons: 1 });
      await p.send('Input.dispatchMouseEvent', { ...e, type: 'mouseReleased' });
      await sleep(450);
    };
    const items = async () => (await p.host(`${ITEM}.board('blank-board')`)).pages[0].items;
    const item = async (id) => (await items()).find((i) => i.id === id);
    const mid = (sel) => p.guest(`const r = doc.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null`);
    const at = (id, dx, dy) => p.guest(`const v = ${ED}.view; const f = v.itemFrame('${id}'); const s = v.toScreen({ x: f.x + ${dx}, y: f.y + ${dy} }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
    const show = async (id, clear = true) => { await p.guest(`const v = ${ED}.view; ${clear ? 'v.setSelection([]);' : ''} const f = v.itemFrame('${id}'); const r = v.element.getBoundingClientRect(); v.setCamera({ x: r.width / 2 - f.x - f.w / 2, y: r.height / 2 - f.y - f.h / 2, scale: 1 }); return true`); await sleep(400); };
    const open = () => p.guest('return !!doc.querySelector(".dc-pop, .dc-popup")');
    const btn = (key) => p.guest(`return doc.querySelector('[data-key="${key}"]')?.textContent ?? null`);
    const colour = '[data-key="color"]';
    for (const [who, hit] of [['finger', touch], ['pen', press('pen')], ['mouse', press('mouse')]]) {
      const say = `${label} ${who}`;
      await show('n1');
      await hit(await at('n1', 60, 60));
      check((await mid(colour)) !== null, `${say}: the toolbar is up`);
      check(!(await open()), `${say}: nothing pressed on it`);
      await hit(await mid(colour));
      check(await open(), `${say}: the first press on Colour opens it`);
      await p.shot(`qa-p7u2-${label}-${who}-colour`);
      const swatch = await p.guest(`const all = [...doc.querySelectorAll('.dc-pop button, .dc-popup button')]; const b = all.find((n) => /green/i.test(n.getAttribute('aria-label') ?? n.title ?? n.textContent)); const r = b?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null`);
      const was = (await item('n1')).color;
      if (swatch) { await hit(swatch); await checkSoon(async () => (await item('n1')).color !== was || was === 'green', `${say}: the first press on a colour sets it`); } else console.log('   no swatch');
      await p.key('Escape'); await sleep(200);
      // The timer's own button, then the toolbar's, then a checklist row.
      await show('tim');
      await hit(await at('tim', 70, 142));
      check((await btn('widget-run')) === 'Pause', `${say}: one press starts the timer`);
      await hit(await mid('[data-key="widget-run"]'));
      check((await btn('widget-run')) === 'Resume', `${say}: one press on the toolbar pauses it`);
      const reset = await mid('[data-key="widget-reset"]'); if (reset) await hit(reset);
      await show('lst');
      const done = (await item('lst')).tasks[0].done === true;
      await hit(await at('lst', 150, 74));
      await checkSoon(async () => ((await item('lst')).tasks[0].done === true) !== done, `${say}: one press ticks a row`);
      // The keyboard straight after a press on the board.
      await show('n1');
      await hit(await at('n1', 60, 60));
      await p.guest(`doc.querySelector('${colour}').focus(); return true`);
      for (const type of ['keyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
      await sleep(300);
      check(await open(), `${say}: then Enter on Colour opens it`);
      await p.key('Escape'); await sleep(200);
      await show('n1'); await hit(await at('n1', 60, 60));
      await p.guest(`doc.querySelector('${colour}').click(); return true`); await sleep(300);
      check(await open(), `${say}: then a screen reader's press (no pointer) opens it`);
      await p.key('Escape'); await sleep(200);
      // Another kind of pointer straight after.
      await show('n1'); await hit(await at('n1', 60, 60));
      await (who === 'mouse' ? touch : press('mouse'))(await mid(colour));
      check(await open(), `${say}: then the other pointer's first press works`);
      await p.key('Escape'); await sleep(200);
      // Duplicate on the toolbar: one press, one copy; Undo: one press.
      const count = (await items()).length;
      await show('n2'); await hit(await at('n2', 60, 60));
      const dup = await mid('[data-key="duplicate"]');
      if (dup && dup.x < width) {
        await hit(dup);
        await checkSoon(async () => (await items()).length === count + 1, `${say}: one press duplicates once`);
        await hit(await mid('button[aria-label^="Undo"]'));
        await checkSoon(async () => (await items()).length === count, `${say}: one press undoes it`);
      } else console.log('   no duplicate button in view', dup);
    }
    // A tap on the empty board lets go; a tap outside a popup closes it.
    await show('n1'); await touch(await at('n1', 60, 60)); await touch(await mid(colour));
    // Left of the note: under it, on a phone, is the popup itself.
    await touch(await at('n1', -60, 60));
    check(!(await open()), `${label}: a tap on the board closes the popup`);
    // A long press on the empty board opens its menu; lifting picks nothing; one tap on a line picks it.
    await show('n2');
    const held = await at('n2', -50, 60);
    const menuLines = () => p.guest('return [...doc.querySelectorAll("[role=menuitem]")].map((n) => n.textContent)');
    await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [held] });
    await sleep(900);
    console.log('   while held', JSON.stringify(await menuLines()));
    await p.shot(`qa-p7u2-${label}-held`);
    await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(450);
    const lines = await menuLines();
    check(lines.length > 0, `${label}: a long press opens the menu (${lines.slice(0, 4).join(', ')})`);
    await sleep(300);
    const line = await mid('[role=menuitem]');
    if (line) await touch(line);
    check(lines.length > 0 && (await menuLines()).length === 0 && (await p.guest('return doc.body.innerText')) !== '', `${label}: one tap on its line picks it`);
    await p.shot(`qa-p7u2-${label}-menu-picked`);
    await p.key('Escape'); await sleep(200); await p.guest(`${ED}.view.setSelection([]); return true`);
    // Leaving the board after a tap on it.
    await touch(await at('n1', 60, 60));
    const back = await p.guest(`const n = [...doc.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Library' || b.getAttribute('aria-label') === 'Library'); const r = n?.getBoundingClientRect(); return r && r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null`);
    if (back) { await touch(back); await sleep(800); check(await p.guest('return !!doc.querySelector("[data-slug=\\"blank-board\\"]")'), `${label}: one tap on Library leaves`); } else console.log('   no Library button');
    console.log('   clicks', JSON.stringify((await p.guest('return win.__clicks')).slice(0, 14)));
    await p.close();
  }
};
