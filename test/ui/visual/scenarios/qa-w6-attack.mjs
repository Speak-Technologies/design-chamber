// QA attack walk for WP-W6 (Present, the template strip and the export sheet on a whiteboard): real presses and keys,
// never refocusing first, since where the focus is left is what is tested.
const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.QA_W6 ?? '';
  const part = async (name, fn) => {
    if (only !== '' && !only.split(',').includes(name)) return;
    console.log(name);
    try { await fn(); } catch (error) { check(false, `${name}: ${error.message.slice(0, 300)}`); }
  };
  const open = async (slug, label, { surface = 'page', width = 1400, height = 900, theme = 'dark', sections = 0, ...extra } = {}) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' }, ...extra });
    await p.host(`${ITEM}.seed(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"sprint-retro\\"]")', 'the boards');
    if (sections > 0) await change(p, slug, (b) => { for (let i = 0; i < sections; i += 1) b.pages[0].items.push({ id: `sec_x${i}`, type: 'section', x: 40 + i * 900, y: 600, w: 760, h: 300, title: `Extra ${i + 1}`, color: 'orange' }); });
    await p.click(`[data-slug="${slug}"] button`);
    await p.waitFor('return doc.querySelector(".dc-wb-chrome")?.getAttribute("aria-busy") === "false"', 'load');
    await sleep(300);
    return p;
  };
  const change = async (p, slug, fn) => {
    const b = await p.host(`${ITEM}.board('${slug}')`);
    fn(b);
    await p.host(`${ITEM}.agentWrite('${slug}', ${JSON.stringify(JSON.stringify(b))}); true`);
  };
  const items = (p) => p.guest(`return (${ED}.view.page()?.items ?? []).map((i) => i.type)`);
  const sel = (p) => p.guest(`return [...${ED}.view.selection()]`);
  const counter = (p) => p.guest('return doc.querySelector(".dc-wb-present .dc-present-counter")?.textContent ?? null');
  const on = (p) => p.guest('return !!doc.querySelector(".dc-wb-frame[data-presenting]")');
  const active = (p) => p.guest('const a = doc.activeElement; return a ? a.tagName + "." + a.className : null');
  const present = async (p, rail = false) => {
    if (rail) { await p.click('.dc-wb-bar [aria-label="More board actions"]'); await p.click('[role=menu] [role=menuitem]', { text: 'Present' }); }
    else await p.click('.dc-wb-bar button', { text: 'Present' });
    await p.waitFor('return !!doc.querySelector(".dc-wb-frame[data-presenting]")', 'Present');
    await sleep(500);
  };

  for (const rail of [false, true]) {
    await part(rail ? 'end-rail' : 'end', async () => {
      const p = await open('sprint-retro', 'end', { sections: 1, ...(rail ? { surface: 'panel', width: 320, height: 700 } : {}) });
      await present(p, rail);
      console.log('  focus at start', await active(p));
      await p.click('.dc-wb-present [aria-label="Next section"]');
      await sleep(400);
      console.log('  after Next at the end:', await counter(p), await active(p));
      await p.key('ArrowLeft');
      await sleep(300);
      check((await counter(p))?.startsWith('1 '), `after pressing Next to the last section the left arrow still works (${await counter(p)})`);
      await p.key('Escape');
      await sleep(300);
      check(!(await on(p)), 'and Escape still leaves');
      await p.close();
    });
  }
  // Control: the same with Next still enabled afterwards.
  await part('middle', async () => {
    const p = await open('sprint-retro', 'middle', { sections: 3 });
    await present(p);
    await p.click('.dc-wb-present [aria-label="Next section"]');
    await p.key('ArrowRight');
    await sleep(300);
    check((await counter(p))?.startsWith('3 '), `control: with Next still on, keys work after a click (${await counter(p)}, ${await active(p)})`);
    await p.key('Escape');
    await sleep(300);
    check(!(await on(p)), 'control: Escape leaves');
    console.log('  focus after Esc', await active(p));
    await p.close();
  });
  await part('tab', async () => {
    const p = await open('sprint-retro', 'tab', { sections: 1 });
    await present(p);
    await p.clickAt(700, 300);
    console.log('  focus after a click on the section', await active(p));
    await p.key('Tab');
    await sleep(300);
    await p.key('Tab');
    await sleep(300);
    console.log('  selection', await sel(p), await active(p));
    await p.shot('qa-tab');
    check((await sel(p)).length === 0, 'Tab after a click on the section selects nothing on the board');
    const n = (await items(p)).length;
    await p.key('Delete');
    await sleep(200);
    check((await items(p)).length === n, 'Delete still does nothing');
    await p.close();
  });
  await part('longpress', async () => {
    const p = await open('sprint-retro', 'longpress', { sections: 1, width: PHONE.width, height: PHONE.height, device: PHONE.device });
    await present(p, true);
    const at = await p.guest(`const v = ${ED}.view; const f = v.itemFrame('st_ship'); const a = v.toScreen({ x: f.x + f.w / 2, y: f.y + f.h / 2 }); const r = v.element.getBoundingClientRect(); return { x: r.left + a.x, y: r.top + a.y }`);
    await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
    await sleep(1100);
    await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(300);
    await p.shot('qa-longpress');
    check((await sel(p)).length === 0 && !(await p.guest('return !!doc.querySelector("[role=menu]")')), `a long press selects nothing while presenting (${await sel(p)})`);
    await p.close();
  });
  await part('right', async () => {
    const p = await open('sprint-retro', 'right', { sections: 1 });
    await present(p);
    const at = { x: 700, y: 300 };
    await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at, button: 'right', buttons: 2, clickCount: 1 });
    await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, button: 'right', buttons: 0, clickCount: 1 });
    for (const clickCount of [1, 2]) for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount });
    await sleep(300);
    check((await sel(p)).length === 0 && !(await p.guest('return !!doc.querySelector("[role=menu], .dc-wb-text-editor, [contenteditable=true]:not([hidden])")?.offsetParent')), `right click and double click do nothing (${await sel(p)})`);
    await p.close();
  });
  await part('under', async () => {
    const p = await open('sprint-retro', 'under', { sections: 3 });
    await present(p);
    await p.key('ArrowRight');
    await p.key('ArrowRight');
    await sleep(500);
    console.log('  at', await counter(p));
    await change(p, 'sprint-retro', (b) => { b.pages[0].items = b.pages[0].items.filter((i) => i.id !== 'sec_x1'); });
    await sleep(700);
    const bar = () => p.guest('return doc.querySelector(".dc-wb-present .dc-present-bar")?.textContent ?? null');
    console.log('  after its section went:', await counter(p), '|', await bar());
    check((await bar())?.includes('removed'), 'the bar says the section was removed');
    await p.shot('qa-under-removed');
    // now writable again underneath? a tool key and a drag must still change nothing
    const n = JSON.stringify(await p.host(`${ITEM}.board('sprint-retro')`));
    await p.key('s'); await p.key('Enter');
    await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 600, y: 300, button: 'left', buttons: 1, clickCount: 1 });
    for (let i = 1; i < 6; i += 1) await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 600 + i * 5, y: 300 + i * 20, button: 'left', buttons: 1 });
    await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 625, y: 400, button: 'left', clickCount: 1 });
    await sleep(800);
    check(JSON.stringify(await p.host(`${ITEM}.board('sprint-retro')`)) === n, 'keys and a drag after an agent write change nothing');
    // broken JSON mid write
    await p.host(`${ITEM}.agentWrite('sprint-retro', '{"schema":"design-chamber/board@1","pages":[{'); true`);
    await sleep(900);
    console.log('  broken file: presenting', await on(p), await counter(p));
    await p.shot('qa-under-broken');
    const good = JSON.parse(n);
    good.pages[0].items = [];
    await p.host(`${ITEM}.agentWrite('sprint-retro', ${JSON.stringify(JSON.stringify(good))}); true`);
    await sleep(900);
    console.log('  emptied: presenting', await on(p), await counter(p), await bar());
    await p.shot('qa-under-empty');
    if (await on(p)) { await p.key('Escape'); await sleep(300); }
    check(!(await on(p)), 'leaves after the board was emptied');
    await p.shot('qa-under-after');
    await p.close();
  });
  await part('many', async () => {
    const p = await open('sprint-retro', 'many', { sections: 40, theme: 'light' });
    await present(p);
    for (const d of ['3', '7']) await p.key(d, { code: `Digit${d}` });
    await p.key('Enter');
    await sleep(600);
    check((await counter(p))?.startsWith('37 '), `37 then Enter (${await counter(p)})`);
    await p.shot('qa-many-37');
    await p.key('9', { code: 'Digit9' }); await p.key('9', { code: 'Digit9' }); await p.key('Enter');
    await sleep(200);
    console.log('  99:', await p.guest('return doc.querySelector(".dc-present-notes").textContent'));
    await p.close();
  });
  await part('none', async () => {
    const p = await open('blank-board', 'none');
    await present(p);
    await p.shot('qa-present-empty');
    console.log('  empty board presents:', await counter(p), await p.guest('return doc.querySelector(".dc-present-name").textContent'));
    await p.key('Escape'); await sleep(200);
    check(!(await on(p)), 'Escape leaves');
    await p.close();
  });
  await part('dbl', async () => {
    for (const id of ['kanban', 'mindmap', 'swot']) {
      const p = await open('blank-board', `dbl-${id}`);
      const ids = await p.guest('return [...doc.querySelectorAll(".dc-wb-template")].map((e) => e.dataset.template)');
      const use = ids.includes(id) ? id : ids.find((x) => x.startsWith('mind'));
      const r = await p.rect(`.dc-wb-template[data-template="${use}"]`);
      const at = { x: r.x + r.w / 2, y: r.y + r.h / 2, button: 'left' };
      for (const clickCount of [1, 2]) { await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', buttons: 1, clickCount, ...at }); await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', clickCount, ...at }); await sleep(90); }
      await sleep(900);
      const first = (await items(p)).length;
      await p.shot(`qa-dbl-${id}`);
      console.log(`  double press on ${use}: ${first} items, sections ${(await items(p)).filter((t) => t === 'section').length}, focus ${await active(p)}, selection ${await sel(p)}`);
      check(!(await active(p)).startsWith('TEXTAREA'), `a double press on ${use} opens no text field (${await active(p)})`);
      await p.close();
    }
  });
  await part('full-insert', async () => {
    const p = await open('sprint-retro', 'full-insert', { surface: 'panel', width: 320, height: 700, theme: 'light' });
    const before = (await items(p)).length;
    await p.click('.dc-wb-toolbar [aria-label^="Insert"]').catch(() => undefined);
    await p.click('[role=menu] [role=menuitem]', { text: 'Template…' });
    await sleep(300);
    await p.click('.dc-wb-template-sheet [data-template="swot"]');
    await sleep(800);
    await p.shot('qa-insert-320');
    check((await items(p)).length > before && (await sel(p)).length === 1, 'a template goes on a board with items');
    // gone read-only / board changed while the picker is open
    await p.click('.dc-wb-toolbar [aria-label^="Insert"]');
    await p.click('[role=menu] [role=menuitem]', { text: 'Template…' });
    await sleep(300);
    await p.host(`${ITEM}.agentWrite('sprint-retro', '{"schema":"design-chamber/board@9","pages":[]}'); true`);
    // A file that can't be read is given time to be finished before the board turns read only.
    await p.waitFor(`return ${ED}.doc.state().readOnlyReason !== null`, 'the board to turn read only', 20000);
    const held = (await items(p)).length;
    await p.shot('qa-newer-with-picker');
    await p.click('.dc-wb-template-sheet [data-template="swot"]').catch((e) => console.log('  ', e.message));
    await sleep(500);
    await p.shot('qa-newer-after-pick');
    check(await p.guest('return doc.body.textContent.includes("so the template wasn’t added.")'), 'a pick on a board that can’t be changed says why');
    check((await items(p)).length === held, 'and adds nothing');
    console.log('  text now:', await p.guest('return doc.querySelector(".dc-wb-screen")?.textContent'));
    await p.close();
  });
  await part('export', async () => {
    const p = await open('sprint-retro', 'export', { width: 1400, theme: 'light' });
    await p.click('.dc-wb-bar button', { text: 'Export' });
    await sleep(300);
    await p.host('window.frames[0].__dcFake.exports.hold(true); true');
    const r = await p.rect('.dc-wb-export-sheet .dc-sheet-foot button', 1);
    const at = { x: r.x + r.w / 2, y: r.y + r.h / 2, button: 'left' };
    for (const clickCount of [1, 2]) { await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', buttons: 1, clickCount, ...at }); await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', clickCount, ...at }); }
    await sleep(700);
    const n = await p.host('window.frames[0].__dcFake.exports.started().length');
    check(n === 1, `a double press starts one export (${n})`);
    await p.click('.dc-wb-bar button', { text: 'Export' });
    await sleep(300);
    await p.shot('qa-export-busy');
    check(await p.guest('return [...doc.querySelectorAll(".dc-wb-export-sheet .dc-sheet-foot button")].at(-1).disabled'), 'while one runs the button is off');
    await p.key('Escape'); await sleep(200);
    await p.click('.dc-export-notice button', { text: 'Cancel' });
    await sleep(800);
    await p.shot('qa-export-cancelled');
    console.log('  after cancel:', await p.guest('return doc.querySelector(".dc-export-notice")?.textContent ?? null'));
    await p.close();
  });
};
