// Visual scenario for WP-W8, the built-in widgets: the real board editor over the fake board routes, with a board the
// "agent" wrote (a section with notes, a counter, a checklist, a timer and an old poll). Walks:
//   look     the widgets on the board; the poll is a placeholder
//   counter  the counter's Count in and Colour menus from the selection's toolbar; a note dragged out of the section
//   list     a click on a row ticks it (saved), a drag from a row moves the widget instead; Edit list: rename, add, tick
//   leave    words typed in Edit list are on the board after pagehide, and after leaving with no pointer press
//   timer    Start counts down, Pause and Resume, Reset; the countdown is not in the file; Enter does it too
//   insert   Insert, Counter / Checklist / Timer
//   rail     320 and 480 px
//   phone    390 px, coarse pointer: a tap ticks a row and starts the timer
//   present  ticks and timers work while presenting, by mouse, keyboard and finger, and nothing else does; Present's keys
//            and swipes are its own; a locked widget and a read-only board stay as they are (a timer still runs)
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

// Two sections to present, with the widgets in them, and a checklist that is in neither.
const list = (id, x, y, title, inside, extra = {}) => ({ id, type: 'widget', widget: 'checklist', x, y, w: 300, title, tasks: [{ text: 'Book the room', done: true }, { text: 'Send the invites' }], ...(inside === null ? {} : { in: inside }), ...extra });
const SHOW = {
  schema: 'design-chamber/board@1',
  pages: [
    {
      id: 'p_w',
      title: 'Workshop',
      items: [
        { id: 'sec_a', type: 'section', x: 0, y: 0, w: 640, h: 420, title: 'Agenda', color: 'gray' },
        { ...note('n1', 30, 250, 'pink', 'Faster sign up'), in: 'sec_a' },
        { id: 'w_count', type: 'widget', widget: 'counter', x: 30, y: 60, w: 240, h: 160, section: 'sec_a', in: 'sec_a' },
        list('w_list', 310, 60, 'Before Friday', 'sec_a'),
        { id: 'sec_b', type: 'section', x: 760, y: 0, w: 640, h: 420, title: 'Time box', color: 'blue' },
        { id: 'w_timer', type: 'widget', widget: 'timer', x: 790, y: 60, w: 260, h: 176, seconds: 90, in: 'sec_b' },
        list('w_locked', 1070, 60, 'Agreed', 'sec_b', { lock: true }),
        list('w_out', 0, 700, 'Not on a slide', null),
      ],
    },
  ],
};

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.WB_WIDGETS ?? '';
  const part = (name) => only === '' || only === name;

  const open = async (surface, width, height, theme, label, extra = {}, board = BOARD) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' }, ...extra });
    await p.host(`${ITEM}.seed(); ${ITEM}.agentWrite('blank-board', ${JSON.stringify(board)}); true`);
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

  // ---- Present ----
  const presenting = (p) => p.guest('return !!doc.querySelector(".dc-wb-frame[data-presenting]")');
  const startPresent = async (p, surface) => {
    if (surface === 'page') await p.click('.dc-wb-bar button', { text: 'Present' });
    else {
      await p.click('.dc-wb-bar [aria-label="More board actions"]', { wait: 300 });
      await p.click('[role=menu] [role=menuitem]', { text: 'Present' });
    }
    await p.waitFor('return !!doc.querySelector(".dc-wb-frame[data-presenting]")', 'Present');
    await sleep(700);
  };
  const counter = (p) => p.guest('return doc.querySelector(".dc-wb-present .dc-present-counter")?.textContent ?? ""');
  const onSection = async (p, n) => (await counter(p))?.startsWith(`${n} `);
  const controls = (p) => p.guest('return [...doc.querySelectorAll(".dc-wb-present-control")].map((b) => b.getAttribute("aria-label") + (b.hasAttribute("aria-checked") ? (b.getAttribute("aria-checked") === "true" ? " [x]" : " [ ]") : "")).join(" | ")');
  const focused = (p) => p.guest('return doc.activeElement?.getAttribute("aria-label") ?? doc.activeElement?.className ?? ""');
  const enter = async (p) => {
    await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await sleep(250);
  };
  const swipe = async (p, from, dx) => {
    await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y }] });
    for (let n = 1; n <= 6; n += 1) await p.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + (dx * n) / 6, y: from.y }] });
    await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(700);
  };
  const done = async (p, id) => (await fileItem(p, id))?.tasks?.map((task) => (task.done === true ? 'x' : '-')).join('') ?? '';
  const covered = (p, point) => p.guest(`const c = doc.querySelector('.dc-wb-present-cover').getBoundingClientRect(); return !(${point.x} >= c.left && ${point.x} <= c.right && ${point.y} >= c.top && ${point.y} <= c.bottom)`);
  const row = (p, id, n) => at(p, id, 150, 52 + n * 44 + 22);

  if (part('leave')) {
    // The list saves when its box closes, and neither of these presses anywhere, which is what would close it.
    const ways = [
      ['pagehide', 'win.dispatchEvent(new win.PageTransitionEvent("pagehide"))'],
      ['Back to the library', '[...doc.querySelectorAll(".dc-wb-bar button")].find((b) => b.textContent.trim() === "Library").click()'],
    ];
    for (const [way, go] of ways) {
      const p = await open('page', 1400, 900, 'dark', `widgets leave by ${way}`);
      await fit(p, 1400, 900, 1);
      await p.guest(`${ED}.view.setSelection(['w_list']); return true`);
      await p.click('[data-key="widget-list"]', { wait: 350 });
      const words = 'Typed just before leaving';
      await p.type('.dc-pop input[aria-label="Item 2"]', words);
      check((await fileItem(p, 'w_list'))?.tasks?.[1]?.text === 'Send the invites', `${way}: nothing is saved while the list is open`);
      await p.guest(`${go}; return true`);
      await checkSoon(async () => (await fileItem(p, 'w_list'))?.tasks?.[1]?.text === words, `${way}: the typed words are on the board`);
      check((await p.guest('return !doc.querySelector(".dc-pop")')) === true, `${way}: and the list is closed`);
      await p.close();
    }
  }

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

    if (part('present')) {
      const tag = `wb-widgets-present-${theme}`;
      const s = await open('page', 1400, 900, theme, `widgets present ${theme}`, {}, JSON.stringify(SHOW));
      await s.guest(`${ED}.view.fit('all'); return true`);
      await sleep(500);
      await startPresent(s, 'page');
      check(await onSection(s, 1), `${theme}: Present starts at the first section (${await counter(s)})`);
      check((await controls(s)) === 'Book the room, Before Friday [x] | Send the invites, Before Friday [ ]', `${theme}: only this section’s controls are offered (${await controls(s)})`);
      const whole = await items(s);
      // The mouse.
      const second = await row(s, 'w_list', 1);
      await s.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: second.x, y: second.y });
      await sleep(150);
      check((await s.guest(`return ${ED}.view.element.style.cursor`)) === 'pointer', `${theme}: a hand over a row`);
      await click(s, second);
      await checkSoon(async () => (await done(s, 'w_list')) === 'xx', `${theme}: a click ticks a row while presenting, and it is saved`);
      check((await controls(s)).includes('Send the invites, Before Friday [x]'), `${theme}: its button says it is ticked`);
      // Nothing else is touched: a note, a double click, a drag from a row.
      await click(s, await at(s, 'n1', 60, 60));
      check((await s.guest(`return ${ED}.view.selection().length`)) === 0, `${theme}: a click on a note selects nothing`);
      const from = await row(s, 'w_list', 0);
      await drag(s, from, { x: from.x + 40, y: from.y + 30 });
      check((await done(s, 'w_list')) === 'xx' && (await fileItem(s, 'w_list'))?.x === 310 && (await onSection(s, 1)), `${theme}: a drag from a row moves and ticks nothing`);
      // A swipe with the mouse that starts on a row turns the section and ticks nothing.
      await drag(s, from, { x: from.x - 260, y: from.y + 6 });
      await checkSoon(() => onSection(s, 2), `${theme}: a swipe from a widget goes to the next section`);
      check((await done(s, 'w_list')) === 'xx', `${theme}: and ticks nothing`);
      await s.key('ArrowLeft');
      await sleep(700);
      // The keyboard: Tab to the controls, Space and Enter press them, the arrows stay Present's.
      await s.guest('doc.querySelector(".dc-wb-present").focus(); return true');
      await s.key('Tab');
      check((await focused(s)) === 'Book the room, Before Friday', `${theme}: Tab reaches the first row (${await focused(s)})`);
      await s.key(' ', { code: 'Space' });
      await checkSoon(async () => (await done(s, 'w_list')) === '-x', `${theme}: Space unticks it`);
      check((await onSection(s, 1)) && (await focused(s)) === 'Book the room, Before Friday', `${theme}: without turning the section or losing the keys`);
      await enter(s);
      await checkSoon(async () => (await done(s, 'w_list')) === 'xx', `${theme}: Enter ticks it again`);
      await s.shot(`${tag}-01-keyboard`);
      await s.key('ArrowRight');
      await checkSoon(() => onSection(s, 2), `${theme}: the right arrow still goes on from a widget’s button`);
      await sleep(700);
      check((await focused(s)).startsWith('Present: '), `${theme}: and Present keeps the keyboard when that button goes (${await focused(s)})`);
      check((await controls(s)) === 'Start timer | Reset timer | Book the room, Agreed [x] | Send the invites, Agreed [ ]', `${theme}: the second section’s controls (${await controls(s)})`);
      // The timer, and a locked checklist beside it.
      await click(s, await at(s, 'w_timer', 70, 176 - 34));
      await checkSoon(async () => (await controls(s)).startsWith('Pause timer'), `${theme}: a click starts the timer`);
      await click(s, await row(s, 'w_locked', 1));
      await checkSoon(async () => (await s.guest('return doc.querySelector(".dc-wb-present .dc-present-bar").textContent')).includes('Unlock the widget to change it.'), `${theme}: a locked widget says why, on the bar`);
      check((await done(s, 'w_locked')) === 'x-', `${theme}: and stays as it was`);
      await sleep(1200);
      await s.shot(`${tag}-02-timer-and-locked`);
      await s.guest('doc.querySelector(\'.dc-wb-present-control[aria-label="Reset timer"]\').focus(); return true');
      await enter(s);
      await checkSoon(async () => (await controls(s)).startsWith('Start timer'), `${theme}: Enter on Reset starts over`);
      // The checklist that is on no section can't be reached.
      const out = await row(s, 'w_out', 1);
      if (out.y < 900) {
        check(await covered(s, out), `${theme}: the other checklist is covered`);
        await click(s, out);
      }
      check((await done(s, 'w_out')) === 'x-', `${theme}: and nothing covered can be pressed`);
      const after = await items(s);
      // Saving may write an item's keys in another order, so they're compared sorted.
      const plain = (item) => JSON.stringify(item, (_, v) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v));
      const changed = after.flatMap((item, n) => (plain(item) === plain(whole[n]) ? [] : [`${item.id}: ${plain(whole[n])} -> ${plain(item)}`]));
      check(after.length === whole.length && changed.length === 1 && changed[0].startsWith('w_list: '), `${theme}: only the ticked checklist changed (${changed.join(' ; ')})`);
      await s.key('Escape');
      await checkSoon(async () => !(await presenting(s)), `${theme}: Escape leaves Present`);
      check((await s.guest('return doc.querySelectorAll(".dc-wb-present-control").length')) === 0, `${theme}: and the buttons are gone`);
      await sleep(400);
      // The last tick is one step of Undo.
      await s.guest(`${ED}.view.element.focus(); return true`);
      await s.key('z', { code: 'KeyZ', ctrl: true });
      await checkSoon(async () => (await done(s, 'w_list')) === '-x', `${theme}: one Undo takes back one tick`);
      await s.close();

      // A board that can't be changed: a tick is refused, a timer still runs.
      const brief = SHOW.pages.map((page) => ({ ...page, items: page.items.map((item) => (item.id === 'w_timer' ? { ...item, seconds: 8 } : item)) }));
      const r = await open('page', 1400, 900, theme, `widgets present read-only ${theme}`, {}, JSON.stringify({ ...SHOW, schema: 'design-chamber/board@2', pages: brief }));
      await r.guest(`${ED}.view.fit('all'); return true`);
      await sleep(500);
      await startPresent(r, 'page');
      await click(r, await row(r, 'w_list', 1));
      await checkSoon(async () => (await r.guest('return doc.querySelector(".dc-wb-present .dc-present-bar").textContent')).includes('This board can’t be changed right now.'), `${theme}: a read-only board says why`);
      check((await done(r, 'w_list')) === 'x-', `${theme}: and stays read-only`);
      await r.shot(`${tag}-03-read-only`);
      await r.key('ArrowRight', { focus: '.dc-wb-present' });
      await sleep(700);
      await click(r, await at(r, 'w_timer', 70, 176 - 34));
      await checkSoon(async () => (await controls(r)).startsWith('Pause timer'), `${theme}: its timer still runs`);
      // The pointer rests, the bar goes away, and the end of the countdown brings it back to say so.
      await r.waitFor('return doc.querySelector(".dc-wb-present").dataset.bar === "hidden"', 'the idle bar to hide');
      await r.waitFor('return doc.querySelector(".dc-wb-present .dc-present-bar").textContent.includes("Time’s up.")', 'the timer to end', 12000);
      check((await r.guest('return doc.querySelector(".dc-wb-present").dataset.bar')) === 'shown', `${theme}: a hidden bar comes back to say time’s up`);
      check((await controls(r)).startsWith('Start timer'), `${theme}: and the button offers Start again`);
      await r.close();

      // The narrow rail: the same rows, scaled down.
      const rail = await open('panel', 320, 720, theme, `widgets present rail ${theme}`, {}, JSON.stringify(SHOW));
      await rail.guest(`${ED}.view.fit('all'); return true`);
      await sleep(500);
      await startPresent(rail, 'panel');
      await click(rail, await row(rail, 'w_list', 1));
      await checkSoon(async () => (await done(rail, 'w_list')) === 'xx', `${theme}: a click ticks a row on the 320 px rail`);
      await rail.guest('doc.querySelector(".dc-wb-present").focus(); return true');
      await rail.key('Tab');
      check((await focused(rail)) === 'Book the room, Before Friday', `${theme}: and Tab reaches it there`);
      await rail.shot(`${tag}-06-rail-320`);
      await rail.close();

      // A finger, on a phone.
      const t = await open('page', 390, 780, theme, `widgets present phone ${theme}`, { device: PHONE.device }, JSON.stringify(SHOW));
      await t.guest(`${ED}.view.fit('all'); return true`);
      await sleep(500);
      await startPresent(t, 'panel');
      await tap(t, await row(t, 'w_list', 1));
      await checkSoon(async () => (await done(t, 'w_list')) === 'xx', `${theme}: a tap ticks a row on a phone`);
      check(await onSection(t, 1), `${theme}: and stays on the section`);
      await t.shot(`${tag}-04-phone`);
      await swipe(t, await row(t, 'w_list', 0), -200);
      await checkSoon(() => onSection(t, 2), `${theme}: a swipe from a widget turns the section`);
      check((await done(t, 'w_list')) === 'xx', `${theme}: and ticks nothing`);
      await tap(t, await at(t, 'w_timer', 70, 176 - 34));
      // Upright, the full-size buttons are under the slide (part-link-polish walks them).
      const trayRun = () => t.guest('return doc.querySelector(".dc-wb-present-dock .dc-wb-dock-actions button")?.textContent ?? ""');
      await checkSoon(async () => (await trayRun()) === 'Pause', `${theme}: a tap starts the timer (${await trayRun()})`);
      await sleep(1200);
      await t.shot(`${tag}-05-phone-timer`);
      await t.close();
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
