// QA of WP-W7 and WP-W8 on the running board: a timer started by touch, kept over a reopen, ended or tampered with in
// storage; ticks and counts through Undo; a section duplicated with its counter; a locked widget; the agent writing
// while the list is open; heavy drawings dragged; the keyboard.
const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';
const file = (items) => JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'p_w', title: 'Workshop', items }] });
const BASE = [
  { id: 'sec', type: 'section', x: 0, y: 0, w: 420, h: 320, title: 'Votes' },
  { id: 'n1', type: 'sticky', x: 20, y: 60, w: 120, h: 120, text: 'One', in: 'sec' },
  { id: 'n2', type: 'sticky', x: 20, y: 190, w: 120, h: 120, text: 'Two', in: 'sec' },
  { id: 'cnt', type: 'widget', widget: 'counter', x: 160, y: 80, w: 240, h: 160, in: 'sec', section: 'sec' },
  { id: 'tim', type: 'widget', widget: 'timer', x: 440, y: 0, w: 260, h: 176, seconds: 90 },
  { id: 'lst', type: 'widget', widget: 'checklist', x: 440, y: 200, w: 300, title: 'List', tasks: [{ text: 'a', who: 'Ana' }, { text: 'b' }] },
  { id: 'lck', type: 'widget', widget: 'checklist', x: 0, y: 340, w: 300, lock: true, title: 'Locked', tasks: [{ text: 'no' }] },
];
export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const enter = async (p) => {
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"blank-board\\"]")', 'the board in the library');
    await p.click('[data-slug="blank-board"] button');
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', 'the board');
    await sleep(500);
  };
  const open = async (label, items = BASE, extra = {}, storage = {}) => {
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles', ...storage }, ...extra });
    await p.host(`${ITEM}.seed(); ${ITEM}.agentWrite('blank-board', ${JSON.stringify(file(items))}); true`);
    await enter(p);
    return p;
  };
  const cam = async (p, x, y, scale = 1) => { await p.guest(`${ED}.view.setCamera({ x: ${x}, y: ${y}, scale: ${scale} }); return true`); await sleep(350); };
  const items = async (p) => (await p.host(`${ITEM}.board('blank-board')`)).pages[0].items;
  const item = async (p, id) => (await items(p)).find((i) => i.id === id);
  const at = (p, id, dx, dy) => p.guest(`const v = ${ED}.view; const f = v.itemFrame('${id}'); const s = v.toScreen({ x: f.x + ${dx}, y: f.y + ${dy} }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
  const click = async (p, pt) => { await p.clickAt(pt.x, pt.y); await sleep(350); };
  const names = (p) => p.guest('return [...doc.querySelectorAll("[aria-label]")].map((n) => n.getAttribute("aria-label")).filter((l) => /^(Counter|Checklist|Timer)/.test(l))');
  const btn = (p, key) => p.guest(`return doc.querySelector('[data-key="${key}"]')?.textContent ?? null`);
  const stored = (p) => p.host(`JSON.stringify(__host.storageKeys().filter((k) => k.includes('timers')).map((k) => [k, __host.storageGet(k)]))`);
  const select = (p, id) => p.guest(`${ED}.view.setSelection(['${id}']); ${ED}.view.element.focus(); return true`);
  const text = (p) => p.guest('return doc.body.innerText');

  {
    const p = await open('qa widgets');
    await cam(p, 320, 100);
    check((await names(p)).includes('Counter: 2, Sticky notes and stickers in Votes'), `starts at 2 (${(await names(p)).join(' | ')})`);
    // Delete, then Undo and Redo.
    await select(p, 'n1');
    await p.key('Delete', { focus: '.dc-wb-surface' });
    await checkSoon(async () => (await names(p)).some((n) => n.startsWith('Counter: 1')), 'a deleted note leaves the count');
    await p.click('button[aria-label^="Undo"]', { wait: 300 });
    await checkSoon(async () => (await names(p)).some((n) => n.startsWith('Counter: 2')), 'Undo puts it back');
    // Tick, Undo.
    await click(p, await at(p, 'lst', 150, 74));
    await checkSoon(async () => (await item(p, 'lst')).tasks[0].done === true && (await item(p, 'lst')).tasks[0].who === 'Ana', 'a tick is saved, other keys kept');
    await p.click('button[aria-label^="Undo"]', { wait: 300 });
    await checkSoon(async () => (await item(p, 'lst')).tasks[0].done !== true, 'Undo unticks');
    // Two quick ticks.
    const a = await at(p, 'lst', 150, 74); const b = await at(p, 'lst', 150, 118);
    await p.clickAt(a.x, a.y); await p.clickAt(b.x, b.y);
    await checkSoon(async () => (await item(p, 'lst')).tasks.every((t) => t.done === true), 'two quick ticks are both saved');
    // Locked.
    await click(p, await at(p, 'lck', 150, 74));
    check((await item(p, 'lck')).tasks[0].done !== true, 'a locked list is not ticked');
    // The timer kept over a reopen, off in the file.
    await click(p, await at(p, 'tim', 70, 142));
    check((await btn(p, 'widget-run')) === 'Pause', 'the timer runs');
    await sleep(2100);
    console.log('   stored', await stored(p));
    await p.click('button', { text: 'Library', wait: 600 });
    await sleep(1500);
    await enter(p);
    await cam(p, 320, 100);
    await select(p, 'tim'); await sleep(300);
    check((await btn(p, 'widget-run')) === 'Pause', 'still running after leaving and coming back');
    await p.shot('qa-p7u-1-reopened');
    // The length changed while it runs, then undone.
    await p.click('[data-key="widget-length"]', { wait: 300 });
    await p.click('.dc-popup [role=menuitem]', { text: '10 minutes', wait: 400 });
    check((await btn(p, 'widget-run')) === 'Start', 'a new length stops the countdown');
    // The agent adds a task while the list is open.
    await select(p, 'lst'); await sleep(200);
    await p.click('[data-key="widget-list"]', { wait: 350 });
    const now = await items(p);
    await p.host(`${ITEM}.agentWrite('blank-board', ${JSON.stringify(file(now.map((i) => (i.id === 'lst' ? { ...i, tasks: [...i.tasks, { text: 'from the agent' }] } : i))))}); true`);
    await sleep(1500);
    await p.type('.dc-pop input[aria-label="Item 1"]', 'mine');
    await p.click('.dc-pop .dc-pop-foot button', { text: 'Done', wait: 500 });
    check((await text(p)).includes('changed while you were editing'), 'a list changed meanwhile says so');
    await p.shot('qa-p7u-2-list-changed');
    await p.click('button[aria-label^="Undo"]', { wait: 500 });
    await checkSoon(async () => (await item(p, 'lst')).tasks.some((t) => t.text === 'from the agent'), 'Undo brings the agent list back');
    // The section duplicated with its counter, then a note added to the copy only.
    await p.guest(`${ED}.view.setSelection(['sec']); ${ED}.view.element.focus(); return true`);
    await p.key('d', { code: 'KeyD', ctrl: true, focus: '.dc-wb-surface' });
    await sleep(900);
    const copies = (await items(p)).filter((i) => i.type === 'section');
    const counters = (await items(p)).filter((i) => i.widget === 'counter');
    console.log('   sections', JSON.stringify(copies.map((i) => i.id)), 'counters', JSON.stringify(counters.map((i) => [i.id, i.in, i.section])));
    const copy = copies.find((i) => i.id !== 'sec');
    const inCopy = (await items(p)).filter((i) => i.in === copy.id && i.type === 'sticky');
    await select(p, inCopy[0].id);
    await p.key('Delete', { focus: '.dc-wb-surface' });
    await sleep(500);
    console.log('   counters say', (await names(p)).filter((n) => n.startsWith('Counter')).join(' | '));
    await cam(p, 320, 60, 0.9);
    await p.shot('qa-p7u-3-duplicated-section');
    const copied = counters.find((i) => i.id !== 'cnt');
    check(copied.section === copy.id, 'the copied counter counts the copied section');
    await p.close();
  }
  for (const [name, entry, wants] of [
    ['ended while away', { seconds: 90, endsAt: Date.now() - 60000 }, 'Start'],
    ['clock set back', { seconds: 90, endsAt: Date.now() + 9e9 }, 'Pause'],
    ['junk', { seconds: 'x', endsAt: {} }, 'Start'],
  ]) {
    const p = await open(`qa timer ${name}`, BASE, {}, { 'wb-timers:blank-board': { tim: entry, gone: { seconds: 1, endsAt: 1 } } });
    await cam(p, 320, 100);
    await select(p, 'tim'); await sleep(300);
    check((await btn(p, 'widget-run')) === wants, `${name}: ${wants}`);
    check(!(await text(p)).includes('Time’s up.'), `${name}: no late notice`);
    await p.shot(`qa-p7u-4-${name.replaceAll(' ', '-')}`);
    await p.close();
  }
  {
    const p = await open('qa timer runs out', BASE.map((i) => (i.id === 'tim' ? { ...i, seconds: 2 } : i)));
    await cam(p, 320, 100);
    await click(p, await at(p, 'tim', 70, 142));
    await checkSoon(async () => (await text(p)).includes('Time’s up.'), 'says Time’s up once');
    await p.shot('qa-p7u-5-time-up');
    await p.close();
  }
  for (const theme of ['dark', 'light']) {
    const p = await open(`qa touch ${theme}`, BASE, { width: 390, height: 780, theme, device: PHONE.device });
    await cam(p, -420, 130);
    const pt = await at(p, 'tim', 70, 142);
    await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] });
    await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(1300);
    check(/tim.*endsAt/.test(await stored(p)), `${theme}: a tap starts the timer (${await stored(p)})`);
    await p.shot(`qa-p7u-6-touch-${theme}`);
    await p.close();
  }
  {
    const d = `M0 0${'l3 2l-2 3'.repeat(9900)}`;
    const art = (n) => ({ id: `art${n}`, type: 'illustration', x: n * 220, y: 0, w: 200, h: 200, layers: Array.from({ length: 5 }, (_, k) => ({ name: `l${k}`, visible: true, paths: [{ d, stroke: 'ink', fill: 'blue' }] })) });
    const p = await open('qa heavy', Array.from({ length: 4 }, (_, n) => art(n)));
    await cam(p, 200, 200);
    await p.guest('win.__gaps = []; let last = performance.now(); const f = (t) => { win.__gaps.push(t - last); last = t; win.requestAnimationFrame(f); }; win.requestAnimationFrame(f); return true');
    const from = await at(p, 'art1', 100, 100);
    await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', buttons: 1, clickCount: 1 });
    const t0 = Date.now();
    for (let n = 1; n <= 20; n += 1) await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + n * 6, y: from.y + n * 6, button: 'left', buttons: 1 });
    await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: from.x + 120, y: from.y + 120, button: 'left', buttons: 1, clickCount: 1 });
    await sleep(800);
    console.log('   heavy drag', Date.now() - t0 - 800, 'ms; worst gaps', await p.guest('return win.__gaps.slice(2).sort((a, b) => b - a).slice(0, 5).map(Math.round).join(",")'));
    await checkSoon(async () => (await item(p, 'art1')).x !== 220, 'a heavy drawing is dragged and saved');
    await p.shot('qa-p7u-7-heavy');
    await p.close();
  }
};
