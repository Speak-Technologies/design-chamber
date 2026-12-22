// Visual scenario for WP-W8, the built-in widgets: the real board editor over the fake board routes, with a board the
// "agent" wrote (a section with notes, a counter, a checklist, a timer and an old poll). Walks:
//   look     the widgets on the board; the poll is a placeholder
//   counter  the counter's Count in and Colour menus from the selection's toolbar; a note dragged out of the section
//   list     a click on a row ticks it (saved), a drag from a row moves the widget instead; Edit list: rename, add, tick
//   timer    Start counts down, Pause and Resume, Reset; the countdown is not in the file; Enter does it too
//   insert   Insert, Counter / Checklist / Timer
//   rail     320 and 480 px
//   phone    390 px, coarse pointer: a tap ticks a row and starts the timer
// Light and dark. WB_WIDGETS=<part> runs one part (development only).

const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';

const note = (id, x, y, color, text) => ({ id, type: 'sticky', x, y, w: 120, h: 120, color, text, in: 'sec_ideas' });
const BOARD = JSON.stringify({
  schema: 'design-chamber/board@1',
  pages: [
    {
      id: 'p_w',
      title: 'Workshop',
      items: [
        { id: 'sec_ideas', type: 'section', x: 0, y: 0, w: 420, h: 320, title: 'Ideas', color: 'gray' },
        note('n1', 20, 60, 'pink', 'Faster sign up'),
        note('n2', 150, 60, 'yellow', 'Dark mode'),
        note('n3', 280, 60, 'pink', 'Fewer emails'),
        { id: 'sk', type: 'sticker', x: 40, y: 200, w: 80, h: 80, name: 'star', in: 'sec_ideas' },
        { id: 'w_count', type: 'widget', widget: 'counter', x: 440, y: 0, w: 240, h: 160 },
        { id: 'w_timer', type: 'widget', widget: 'timer', x: 440, y: 180, w: 260, h: 176, seconds: 90 },
        { id: 'w_list', type: 'widget', widget: 'checklist', x: 0, y: 340, w: 300, title: 'Before Friday', tasks: [{ text: 'Book the room', done: true }, { text: 'Send the invites' }, { text: 'Order lunch for twelve people' }] },
        { id: 'w_poll', type: 'widget', widget: 'poll', x: 320, y: 380, w: 260, h: 160, question: 'Lunch?' },
      ],
    },
  ],
});

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.WB_WIDGETS ?? '';
  const part = (name) => only === '' || only === name;

  const open = async (surface, width, height, theme, label, extra = {}) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' }, ...extra });
    await p.host(`${ITEM}.seed(); ${ITEM}.agentWrite('blank-board', ${JSON.stringify(BOARD)}); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"blank-board\\"]")', 'the board in the library');
    await p.click('[data-slug="blank-board"] button');
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', 'the board to load');
    await sleep(500);
    return p;
  };
  const items = async (p) => (await p.host(`${ITEM}.board('blank-board')`))?.pages?.[0]?.items ?? [];
  const fileItem = async (p, id) => (await items(p)).find((i) => i.id === id) ?? null;
  const frameOf = (p, id) => p.guest(`return JSON.parse(JSON.stringify(${ED}.view.itemFrame(${JSON.stringify(id)}) ?? null))`);
  const fit = async (p, width, height, scale = null) => {
    const s = scale ?? Math.min(1, (width - 24) / 720, (height - 200) / 620);
    await p.guest(`const v = ${ED}.view; const r = v.element.getBoundingClientRect(); v.setCamera({ x: r.width / 2 - 350 * ${s}, y: r.height / 2 - 290 * ${s}, scale: ${s} }); return true`);
    await sleep(400);
  };
  const toPage = (p, x, y) => p.guest(`const v = ${ED}.view; const s = v.toScreen({ x: ${x}, y: ${y} }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
  const at = async (p, id, dx, dy) => {
    const f = await frameOf(p, id);
    return toPage(p, f.x + dx, f.y + dy);
  };
  const click = async (p, point) => {
    await p.clickAt(point.x, point.y);
    await sleep(350);
  };
  const tap = async (p, point) => {
    await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: point.x, y: point.y }] });
    await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(450);
  };
  const drag = async (p, from, to) => {
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x, y: from.y });
    await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', buttons: 1, clickCount: 1 });
    for (let n = 1; n <= 8; n += 1) await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + ((to.x - from.x) * n) / 8, y: from.y + ((to.y - from.y) * n) / 8, button: 'left', buttons: 1 });
    await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', buttons: 1, clickCount: 1 });
    await sleep(350);
  };
  const menuPick = async (p, label) => {
    await p.click('.dc-popup [role=menuitem]', { text: label, wait: 350 });
  };
  const names = (p) => p.guest('return [...doc.querySelectorAll("[aria-label]")].map((n) => n.getAttribute("aria-label")).filter((l) => /^(Counter|Checklist|Timer|Widget)/.test(l))');
  const timerText = async (p) => (await names(p)).find((n) => n.startsWith('Timer')) ?? '';
  const buttonText = (p, key) => p.guest(`return doc.querySelector('[data-key="${key}"]')?.textContent ?? null`);

  for (const theme of ['dark', 'light']) {
    const p = await open('page', 1400, 900, theme, `widgets page ${theme}`);
    await fit(p, 1400, 900, 1);
    const said = await names(p);
    check(said.includes('Counter: 4, Sticky notes and stickers'), `${theme}: the counter counts notes and stickers (${said.join(' | ')})`);
    check(said.includes('Checklist Before Friday, 1 of 3 done'), `${theme}: the checklist is named with its count`);
    check(said.includes('Timer, 01:30'), `${theme}: the timer is named with its length`);
    check(said.some((n) => n.startsWith('Widget that isn’t available')), `${theme}: the old poll is a placeholder`);
    await p.shot(`wb-widgets-page-${theme}-1-board`);

    if (part('counter')) {
      await click(p, await at(p, 'w_count', 120, 20));
      await p.click('[data-key="widget-scope"]', { wait: 300 });
      await p.shot(`wb-widgets-page-${theme}-2-count-in`);
      await menuPick(p, 'Ideas');
      await checkSoon(async () => (await fileItem(p, 'w_count'))?.section === 'sec_ideas', `${theme}: Count in saves the section`);
      await p.click('[data-key="widget-colour"]', { wait: 300 });
      await menuPick(p, 'Pink sticky notes');
      await checkSoon(async () => (await fileItem(p, 'w_count'))?.countColor === 'pink', `${theme}: the colour is saved`);
      await checkSoon(async () => (await names(p)).includes('Counter: 2, Pink sticky notes in Ideas'), `${theme}: pink notes in Ideas`);
      // A note dragged out of the section leaves the count.
      await drag(p, await at(p, 'n1', 60, 60), await toPage(p, -200, 100));
      await checkSoon(async () => (await names(p)).includes('Counter: 1, Pink sticky notes in Ideas'), `${theme}: a note dragged out leaves the count`);
      await click(p, await toPage(p, 800, 500));
      await p.shot(`wb-widgets-page-${theme}-3-counted`);
    }

    if (part('list')) {
      // A click on a row ticks it.
      await click(p, await at(p, 'w_list', 150, 52 + 44 + 22));
      await checkSoon(async () => (await fileItem(p, 'w_list'))?.tasks?.[1]?.done === true, `${theme}: a click on a row ticks it`);
      await click(p, await at(p, 'w_list', 150, 52 + 44 + 22));
      await checkSoon(async () => (await fileItem(p, 'w_list'))?.tasks?.[1]?.done === false, `${theme}: a second click unticks it`);
      // A drag from a row moves the widget and ticks nothing.
      const before = await fileItem(p, 'w_list');
      const from = await at(p, 'w_list', 150, 52 + 22);
      await drag(p, from, { x: from.x + 30, y: from.y + 20 });
      await checkSoon(async () => (await fileItem(p, 'w_list'))?.x !== before.x, `${theme}: a drag from a row moves the widget`);
      check((await fileItem(p, 'w_list'))?.tasks?.[0]?.done === true, `${theme}: and ticks nothing`);
      // The list editor.
      await p.click('[data-key="widget-list"]', { wait: 350 });
      await p.shot(`wb-widgets-page-${theme}-4-edit-list`);
      await p.type('.dc-pop input[aria-label="Item 2"]', 'Send the calendar invites');
      await p.click('.dc-pop button', { text: 'Add item' });
      await p.send('Input.insertText', { text: 'Print name badges' });
      await p.click('.dc-pop input[aria-label="Done: item 3"]');
      await p.click('.dc-pop .dc-pop-foot button', { text: 'Done', wait: 400 });
      await checkSoon(async () => (await fileItem(p, 'w_list'))?.tasks?.length === 4, `${theme}: the editor saves a new row`);
      const saved = await fileItem(p, 'w_list');
      check(saved?.tasks?.[1]?.text === 'Send the calendar invites' && saved.tasks[2].done === true && saved.tasks[3].text === 'Print name badges', `${theme}: the words and ticks are saved (${JSON.stringify(saved?.tasks)})`);
      // Enter on the selected checklist opens the editor; Escape closes it and focus goes back to the board.
      await p.guest(`${ED}.view.setSelection(['w_list']); ${ED}.view.element.focus(); return true`);
      await p.key('Enter', { focus: '.dc-wb-surface' });
      await p.waitFor('return !!doc.querySelector(".dc-pop .dc-wb-widget-form")', 'Enter opens the list');
      await p.key('Escape');
      await p.waitFor('return !doc.querySelector(".dc-pop")', 'Escape closes it');
      await p.shot(`wb-widgets-page-${theme}-5-ticked`);
    }

    if (part('timer')) {
      const run = async () => click(p, await at(p, 'w_timer', 70, 176 - 34));
      await run();
      await p.waitFor('return doc.querySelector("[data-key=widget-run]")?.textContent === "Pause"', 'a running timer');
      await sleep(2200);
      await p.shot(`wb-widgets-page-${theme}-6-running`);
      await run();
      check((await buttonText(p, 'widget-run')) === 'Resume', `${theme}: the same spot pauses`);
      check((await fileItem(p, 'w_timer'))?.seconds === 90 && !('endsAt' in (await fileItem(p, 'w_timer'))), `${theme}: the countdown is not in the file`);
      await click(p, await at(p, 'w_timer', 190, 176 - 34));
      check((await buttonText(p, 'widget-run')) === 'Start', `${theme}: Reset starts over`);
      await p.guest(`${ED}.view.setSelection(['w_timer']); ${ED}.view.element.focus(); return true`);
      await p.key('Enter', { focus: '.dc-wb-surface' });
      check((await buttonText(p, 'widget-run')) === 'Pause', `${theme}: Enter starts the selected timer`);
      await p.key('Enter', { focus: '.dc-wb-surface' });
      await p.click('[data-key="widget-length"]', { wait: 300 });
      await menuPick(p, 'Another length');
      await p.type('.dc-pop input', 'ten');
      await p.click('.dc-pop .dc-pop-foot button', { text: 'Set length', wait: 250 });
      check((await p.guest('return doc.querySelector(".dc-pop .dc-form-error")?.hidden')) === false, `${theme}: a wrong length says so and stays`);
      await p.shot(`wb-widgets-page-${theme}-7-length`);
      await p.type('.dc-pop input', '7:30');
      await p.click('.dc-pop .dc-pop-foot button', { text: 'Set length', wait: 350 });
      await checkSoon(async () => (await fileItem(p, 'w_timer'))?.seconds === 450, `${theme}: the length is saved`);
      check((await timerText(p)) === 'Timer, 07:30', `${theme}: the timer shows the new length`);
    }

    if (part('insert')) {
      await click(p, await toPage(p, 900, 560));
      await p.click('[data-tool="insert"]', { wait: 300 });
      await p.shot(`wb-widgets-page-${theme}-8-insert-menu`);
      await menuPick(p, 'Checklist');
      await p.waitFor('return !!doc.querySelector(".dc-pop .dc-wb-widget-form")', 'a new checklist opens for its words');
      await p.send('Input.insertText', { text: 'First thing' });
      await p.click('.dc-pop .dc-pop-foot button', { text: 'Done', wait: 400 });
      await checkSoon(async () => (await items(p)).some((i) => i.widget === 'checklist' && i.tasks?.[0]?.text === 'First thing' && !('h' in i)), `${theme}: Insert, Checklist`);
      for (const kind of ['Counter', 'Timer']) {
        const count = (await items(p)).filter((i) => i.type === 'widget').length;
        await p.click('[data-tool="insert"]', { wait: 300 });
        await menuPick(p, kind);
        await checkSoon(async () => (await items(p)).filter((i) => i.type === 'widget').length === count + 1, `${theme}: Insert, ${kind}`);
      }
      await p.shot(`wb-widgets-page-${theme}-9-inserted`);
    }
    await p.close();

    if (part('rail')) {
      for (const width of [320, 480]) {
        const r = await open('panel', width, 720, theme, `widgets rail ${width} ${theme}`);
        await fit(r, width, 720, width === 320 ? 0.45 : 0.6);
        await r.shot(`wb-widgets-rail-${width}-${theme}-1-board`);
        await r.guest(`${ED}.view.setSelection(['w_timer']); return true`);
        await sleep(400);
        await r.shot(`wb-widgets-rail-${width}-${theme}-2-timer-selected`);
        await r.guest(`${ED}.view.setSelection(['w_list']); return true`);
        await sleep(300);
        await r.click('[data-key="widget-list"]', { wait: 400 });
        await r.shot(`wb-widgets-rail-${width}-${theme}-3-edit-list`);
        await r.close();
      }
    }

    if (part('phone')) {
      const q = await open('page', 390, 780, theme, `widgets phone ${theme}`, { device: PHONE.device });
      await fit(q, 390, 780, 1);
      await q.guest(`const v = ${ED}.view; const r = v.element.getBoundingClientRect(); v.setCamera({ x: 20, y: r.height / 2 - 420, scale: 1 }); return true`);
      await sleep(400);
      await tap(q, await at(q, 'w_list', 150, 52 + 44 + 22));
      await checkSoon(async () => (await fileItem(q, 'w_list'))?.tasks?.[1]?.done === true, `${theme}: a tap ticks a row`);
      await q.shot(`wb-widgets-phone-${theme}-1-list`);
      // A tap that brings the selection's toolbar up under the finger presses nothing on it: a note put where the
      // toolbar's Colour button appears. A tap on the button itself then works.
      await q.guest(`const v = ${ED}.view; v.setSelection([]); const f = v.itemFrame('n1'); v.setCamera({ x: 90 - (f.x + 60), y: 322 - (f.y + 60), scale: 1 }); return true`);
      await sleep(400);
      await tap(q, await at(q, 'n1', 60, 60));
      check((await q.guest('return !doc.querySelector(".dc-pop, .dc-popup")')) === true, `${theme}: a tap on a note presses nothing on the toolbar that appears`);
      await tap(q, await q.guest(`const r = doc.querySelector('[data-key="color"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }`));
      check((await q.guest('return !!doc.querySelector(".dc-pop, .dc-popup")')) === true, `${theme}: a tap on Colour opens it`);
      await q.key('Escape');
      // Nothing selected, so the selection's toolbar isn't over the timer, which goes near the top of the board.
      await q.guest(`const v = ${ED}.view; v.setSelection([]); v.setCamera({ x: -420, y: 0, scale: 1 }); return true`);
      await sleep(400);
      const run = await at(q, 'w_timer', 70, 176 - 34);
      check((await q.guest(`return doc.elementFromPoint(${run.x}, ${run.y})?.className`)) === 'dc-wb-surface', `${theme}: nothing covers the timer's Start button`);
      await tap(q, run);
      await checkSoon(async () => (await buttonText(q, 'widget-run')) === 'Pause', `${theme}: a tap starts the timer`);
      await sleep(1200);
      check(/w_timer.*endsAt/.test(await q.host(`JSON.stringify(__host.storageGet('wb-timers:blank-board'))`)), `${theme}: the countdown is kept on this computer`);
      await q.shot(`wb-widgets-phone-${theme}-2-timer`);
      await q.close();
    }
  }
};
