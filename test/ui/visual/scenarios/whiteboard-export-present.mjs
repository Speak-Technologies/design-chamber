// Visual scenario for WP-W6 (templates, the export sheet and Present on a whiteboard), on the real editor with the
// sample boards of the fake backend. Walks:
//   templates  an empty board's strip, a pick (on screen, one section selected, one undo takes it all away), Blank,
//              Insert → Template
//   export     the sheet from the bar (page) or ⋯ (rail): a selected section is preselected with its exact size, every
//              format, the running notice, the saved notice, and a refusal that keeps the sheet and the choices
//   present    from the bar, ⋯ or Ctrl+Enter: one section at a time, the keys, H for pins, Esc puts the camera and the
//              selection back
//   phone      390 px, coarse pointer: the strip, no file exports, Present with a swipe
// Light and dark, page 1400 and rail 320 and 480. WB_W6=<part> runs one part (development only).

const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.WB_W6 ?? '';
  const part = (name) => only === '' || only === name;

  const open = async (surface, width, height, theme, label, extra = {}) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' }, ...extra });
    await p.host(`${ITEM}.seed(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"sprint-retro\\"]")', 'the boards in the library');
    return p;
  };
  // Present on a chat card or in Work Status: the rail opens the board already presenting.
  if (part('request')) {
    const tag = 'rail-480-dark-wb-present-request';
    console.log(tag);
    const p = await openPage({ width: 480, height: 900, surface: 'panel', theme: 'dark', label: tag, query: '&ship=whiteboard' });
    await p.route('DELETE /open-request', { status: 200, body: { request: { slug: 'sprint-retro', intent: 'present', created: new Date().toISOString() } } });
    await p.host(`${ITEM}.seed(); true`);
    await checkSoon(() => p.guest('return !!doc.querySelector(".dc-wb-present")'), `${tag}: the board opens presenting`);
    await sleep(300);
    await p.shot(tag);
    await p.close();
  }

  const openBoard = async (p, slug) => {
    await p.click(`[data-slug="${slug}"] button`);
    await p.waitFor('return doc.querySelector(".dc-wb-chrome")?.getAttribute("aria-busy") === "false"', `${slug} to load`);
    await sleep(300);
  };
  /** A picture file dragged onto the middle of an element and let go, as the browser sends it. */
  const dropPicture = (p, selector) =>
    p.guest(`return (async () => { const c = doc.createElement('canvas'); c.width = 40; c.height = 30; const blob = await new Promise((r) => c.toBlob(r, 'image/png')); const dt = new DataTransfer(); dt.items.add(new File([blob], 'drop.png', { type: 'image/png' })); const el = doc.querySelector(${JSON.stringify(selector)}); const box = el.getBoundingClientRect(); const at = { dataTransfer: dt, bubbles: true, cancelable: true, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 }; el.dispatchEvent(new DragEvent('dragenter', at)); el.dispatchEvent(new DragEvent('dragover', at)); el.dispatchEvent(new DragEvent('drop', at)); return true; })()`);
  /** A second section on the sample board (it has one), so Present has somewhere to go. */
  const twoSections = async (p) => {
    const board = await p.host(`${ITEM}.board('sprint-retro')`);
    board.pages[0].items.push({ id: 'sec_next', type: 'section', x: 40, y: 500, w: 760, h: 300, title: 'What to change', color: 'orange' }, { id: 'st_change', type: 'sticky', x: 80, y: 550, w: 200, h: 200, text: 'Shorter stand-ups', color: 'orange', in: 'sec_next' });
    await p.host(`${ITEM}.agentWrite('sprint-retro', ${JSON.stringify(JSON.stringify(board))}); true`);
  };
  const view = (p, code) => p.guest(`const v = ${ED}.view; ${code}`);
  const items = (p) => view(p, 'return (v.page()?.items ?? []).map((i) => ({ id: i.id, type: i.type, in: i.in ?? null }))');
  const selection = (p) => view(p, 'return [...v.selection()]');
  const camera = (p) => view(p, 'const c = v.camera(); return [Math.round(c.x), Math.round(c.y), Math.round(c.scale * 1000)]');
  /** How much of an item's box is inside the board view (0 to 1). */
  const shownPart = (p, id) =>
    view(p, `const f = v.itemFrame(${JSON.stringify(id)}); if (!f) return 0; const a = v.toScreen({ x: f.x, y: f.y }); const b = v.toScreen({ x: f.x + f.w, y: f.y + f.h }); const r = v.element.getBoundingClientRect(); const w = Math.max(0, Math.min(b.x, r.width) - Math.max(a.x, 0)); const h = Math.max(0, Math.min(b.y, r.height) - Math.max(a.y, 0)); return (w * h) / ((b.x - a.x) * (b.y - a.y))`);
  const select = async (p, ids) => {
    await view(p, `v.setSelection(${JSON.stringify(ids)}); return true`);
    await sleep(150);
  };
  const noSidewaysScroll = async (p, what) => check(await p.guest('return doc.documentElement.scrollWidth <= win.innerWidth'), `${what}: nothing is wider than the window`);
  const menu = async (p, label) => {
    await p.click('.dc-wb-bar [aria-label="More board actions"]');
    await p.waitFor('return !!doc.querySelector("[role=menu]")', 'the ⋯ menu');
    await p.click('[role=menu] [role=menuitem]', { text: label });
    await sleep(200);
  };
  const openExport = async (p, surface) => {
    if (surface === 'page') await p.click('.dc-wb-bar button', { text: 'Export' });
    else await menu(p, 'Export…');
    await p.waitFor('return !!doc.querySelector(".dc-wb-export-sheet")', 'the export sheet');
    await sleep(250);
  };
  const pick = async (p, name, value) => {
    await p.click(`.dc-wb-export-sheet [data-field="${name}"] input[value="${value}"]`);
    await sleep(120);
  };
  const summary = (p) => p.guest('return doc.querySelector(".dc-wb-export-sheet .dc-export-summary")?.textContent ?? null');
  const bar = (p) => p.guest('const b = doc.querySelector(".dc-wb-present .dc-present-bar"); return b ? b.textContent.replace(/\\s+/g, " ").trim() : null');
  const counter = (p) => p.guest('return doc.querySelector(".dc-wb-present .dc-present-counter")?.textContent ?? null');
  const presenting = (p) => p.guest('return !!doc.querySelector(".dc-wb-frame[data-presenting]")');

  const SIZES = [
    { surface: 'page', width: 1400, height: 900, tag: 'page-1400' },
    { surface: 'panel', width: 480, height: 800, tag: 'rail-480' },
    { surface: 'panel', width: 320, height: 700, tag: 'rail-320' },
  ];

  for (const theme of ['dark', 'light']) {
    for (const size of SIZES) {
      const surface = size.surface === 'page' ? 'page' : 'rail';
      // ------------------------------------------------------------ templates
      if (part('templates')) {
        const tag = `${size.tag}-${theme}-wb-templates`;
        console.log(tag);
        const p = await open(size.surface, size.width, size.height, theme, tag);
        await openBoard(p, 'blank-board');
        await p.shot(`${tag}-01-strip`);
        check(await p.guest('return doc.querySelectorAll(".dc-wb-empty:not([hidden]) .dc-wb-template").length === 11'), `${tag}: the empty board shows the eleven templates`);
        check(await p.guest('const s = doc.querySelector(".dc-wb-empty .dc-wb-templates"); const r = s.getBoundingClientRect(); return r.left >= 0 && r.right <= win.innerWidth + 1'), `${tag}: the strip stays inside the window and scrolls`);
        await noSidewaysScroll(p, tag);
        // Every card can be reached: two rows on the page, one line a mouse wheel moves along on the rail.
        const stripAt = await p.guest('const s = doc.querySelector(".dc-wb-empty .dc-wb-templates"); const r = s.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, more: s.scrollWidth - s.clientWidth }');
        if (surface === 'page') check(stripAt.more <= 0, `${tag}: all the cards are on screen (${stripAt.more} px hidden)`);
        else {
          await p.wheel(stripAt.x, stripAt.y, 0, 4000);
          await checkSoon(() => p.guest('const s = doc.querySelector(".dc-wb-empty .dc-wb-templates"); const last = s.lastElementChild.getBoundingClientRect(); return last.right <= s.getBoundingClientRect().right + 1'), `${tag}: a mouse wheel reaches the last card`);
          await p.wheel(stripAt.x, stripAt.y, 0, -4000);
        }
        // The strip gets out of the way of an armed tool, and a picture dropped on a card still lands on the board.
        const stripShown = () => p.guest('return !doc.querySelector(".dc-wb-empty-extra").hidden');
        await p.guest(`${ED}.tools.setTool('table'); return true`);
        await checkSoon(async () => !(await stripShown()), `${tag}: with a tool armed the strip is out of the way`);
        await p.guest(`${ED}.tools.setTool('select'); return true`);
        await checkSoon(stripShown, `${tag}: and back with Select`);
        await dropPicture(p, '.dc-wb-template[data-template="kanban"]');
        await checkSoon(async () => (await items(p)).some((one) => one.type === 'image'), `${tag}: a picture dropped on a card lands on the board`);
        await p.key('z', { code: 'KeyZ', ctrl: true, focus: '.dc-wb-surface' });
        await checkSoon(async () => (await items(p)).length === 0 && (await stripShown()), `${tag}: undo takes the picture away and the strip is back`);

        await p.click('.dc-wb-template[data-template="kanban"]');
        await sleep(700);
        const added = await items(p);
        const outer = added.find((one) => one.type === 'section' && one.in === null);
        check(added.length === 9 && outer !== undefined, `${tag}: Kanban went on the board as one section (${added.length} items)`);
        check(JSON.stringify(await selection(p)) === JSON.stringify([outer?.id]), `${tag}: the new section is the selection`);
        check((await shownPart(p, outer?.id)) > 0.99, `${tag}: the whole of it is on screen`);
        await p.shot(`${tag}-02-inserted`);
        await p.key('z', { code: 'KeyZ', ctrl: true, focus: '.dc-wb-surface' });
        await checkSoon(async () => (await items(p)).length === 0, `${tag}: one undo takes the whole template away`);
        await p.key('Z', { code: 'KeyZ', ctrl: true, shift: true, focus: '.dc-wb-surface' });
        await checkSoon(async () => (await items(p)).length === 9, `${tag}: redo brings it back`);
        await p.key('z', { code: 'KeyZ', ctrl: true, focus: '.dc-wb-surface' });
        await checkSoon(async () => (await items(p)).length === 0, `${tag}: and undo again`);
        await p.click('.dc-wb-template[data-template="blank"]');
        check(await p.guest('return doc.querySelector(".dc-wb-empty-extra .dc-wb-templates").hidden && doc.querySelector(".dc-wb-empty-text").textContent.startsWith("Press S")'), `${tag}: Blank closes the strip and the hint stops naming templates`);
        // Insert → Template
        await p.click('.dc-wb-toolbar [aria-label^="Insert"]');
        await p.waitFor('return !!doc.querySelector("[role=menu]")', 'the Insert menu');
        await p.click('[role=menu] [role=menuitem]', { text: 'Template…' });
        await p.waitFor('return !!doc.querySelector(".dc-wb-template-sheet")', 'the template picker');
        await sleep(300);
        await p.shot(`${tag}-03-picker`);
        check(await p.guest('return doc.querySelectorAll(".dc-wb-template-sheet .dc-wb-template").length === 10'), `${tag}: the picker lists the ten templates that hold something`);
        check(await p.guest('return doc.activeElement?.classList.contains("dc-wb-template")'), `${tag}: the first card has the keyboard`);
        check(await p.guest('const c = [...doc.querySelectorAll(".dc-wb-template-sheet .dc-wb-template")]; return c[0].getBoundingClientRect().top === c[1].getBoundingClientRect().top'), `${tag}: the picker has at least two columns`);
        await p.key('Escape');
        await checkSoon(() => p.guest('return !doc.querySelector(".dc-wb-template-sheet")'), `${tag}: Escape closes the picker`);
        await p.close();
      }

      // ------------------------------------------------------------ export
      if (part('export')) {
        const tag = `${size.tag}-${theme}-wb-export`;
        console.log(tag);
        const p = await open(size.surface, size.width, size.height, theme, tag);
        await openBoard(p, 'sprint-retro');
        await p.shot(`${tag}-01-bar`);
        await noSidewaysScroll(p, tag);
        await openExport(p, surface);
        check(await p.guest('return doc.querySelector(".dc-wb-export-sheet [data-field=what] input:checked")?.value === "page"'), `${tag}: with nothing selected, this board page is picked`);
        await p.shot(`${tag}-02-png`);
        await p.key('Escape');
        await select(p, ['sec_went']);
        await openExport(p, surface);
        check(await p.guest('return doc.querySelector(".dc-wb-export-sheet [data-field=what] input:checked")?.value === "section"'), `${tag}: the selected section is picked`);
        await pick(p, 'scale', '1');
        check((await summary(p)) === 'One picture, 760 × 300 px.', `${tag}: a section says its exact size (${await summary(p)})`);
        await p.shot(`${tag}-03-section`);
        await pick(p, 'format', 'pdf');
        check(/One PDF page, the size of the section/.test(await summary(p)), `${tag}: PDF says one page`);
        await p.shot(`${tag}-04-pdf`);
        await pick(p, 'format', 'svg');
        check((await summary(p)) === 'One SVG file, 760 × 300.', `${tag}: SVG says its size`);
        await pick(p, 'format', 'zip');
        check(await p.guest('return !doc.querySelector(".dc-wb-export-sheet [data-field=what]")'), `${tag}: the Board ZIP has no other choices`);
        await p.shot(`${tag}-05-zip`);
        check(await p.guest('const s = doc.querySelector(".dc-wb-export-sheet"); return s.scrollWidth <= s.clientWidth + 1'), `${tag}: the sheet fits its width`);
        // a refusal keeps the sheet and the choices
        await p.host('window.frames[0].__dcFake.exports.refuse("no-browser"); true');
        await pick(p, 'format', 'png');
        await p.click('.dc-wb-export-sheet button', { text: 'Export PNG' });
        await checkSoon(() => p.guest('const e = doc.querySelector(".dc-wb-export-sheet .dc-form-error"); return !!e && !e.hidden && e.textContent.includes("Chrome")'), `${tag}: a refused export says why in the sheet`);
        await p.shot(`${tag}-06-refused`);
        check(await p.guest('return doc.querySelector(".dc-wb-export-sheet [data-field=scale] input:checked")?.value === "1"'), `${tag}: the choices are still there`);
        await p.host('window.frames[0].__dcFake.exports.refuse(null); true');
        await p.host('window.frames[0].__dcFake.exports.hold(true); true');
        await p.click('.dc-wb-export-sheet button', { text: 'Export PNG' });
        await checkSoon(() => p.guest('return !doc.querySelector(".dc-wb-export-sheet") && !!doc.querySelector(".dc-export-notice")'), `${tag}: the sheet closes and the progress notice shows`);
        await sleep(300);
        await p.shot(`${tag}-07-running`);
        await p.host('window.frames[0].__dcFake.exports.hold(false); true');
        await checkSoon(() => p.guest('return doc.querySelector(".dc-export-notice")?.dataset.state === "done"'), `${tag}: the saved notice arrives`, 12000);
        check(await p.guest('return doc.querySelector(".dc-export-notice")?.textContent.includes("sprint-retro")'), `${tag}: it names the file`);
        await p.shot(`${tag}-08-saved`);
        const sent = await p.host('window.frames[0].__dcFake.exports.started().at(-1)');
        check(sent.kind === 'board-png' && sent.options.what.scope === 'section' && sent.options.what.section === 'sec_went' && sent.options.scale === 1, `${tag}: the service got the section at 1x (${JSON.stringify(sent.options)})`);
        await p.close();

        // A board with nothing on it: no picture or document, and the Board ZIP still works.
        const blank = await open(size.surface, size.width, size.height, theme, `${tag}-empty`);
        await openBoard(blank, 'blank-board');
        await openExport(blank, surface);
        const off = () => blank.guest('return [...doc.querySelectorAll(".dc-wb-export-sheet .dc-sheet-foot button")].at(-1).disabled');
        for (const format of ['png', 'pdf', 'svg']) {
          await pick(blank, 'format', format);
          check((await off()) && (await summary(blank)) === 'This board has nothing on it to export yet.', `${tag}: an empty board has no ${format} to make (${await summary(blank)})`);
        }
        await blank.shot(`${tag}-09-empty`);
        await pick(blank, 'format', 'zip');
        check(!(await off()), `${tag}: the Board ZIP of an empty board can still be made`);
        await blank.close();

        // The board is emptied while the sheet is open: the service refuses, and the sheet says why.
        const late = await open(size.surface, size.width, size.height, theme, `${tag}-emptied`);
        await openBoard(late, 'sprint-retro');
        await openExport(late, surface);
        await pick(late, 'format', 'png');
        const gone = await late.host(`${ITEM}.board('sprint-retro')`);
        gone.pages[0].items = [];
        await late.host(`${ITEM}.agentWrite('sprint-retro', ${JSON.stringify(JSON.stringify(gone))}); true`);
        await sleep(400);
        await late.click('.dc-wb-export-sheet button', { text: 'Export PNG' });
        await checkSoon(() => late.guest('const e = doc.querySelector(".dc-wb-export-sheet .dc-form-error"); return !!e && !e.hidden && e.textContent === "This board has nothing on it to export yet."'), `${tag}: the service's refusal stays in the sheet`);
        await late.close();
      }

      // ------------------------------------------------------------ present
      if (part('present')) {
        const tag = `${size.tag}-${theme}-wb-present`;
        console.log(tag);
        const p = await open(size.surface, size.width, size.height, theme, tag);
        await twoSections(p);
        await openBoard(p, 'sprint-retro');
        await select(p, ['st_ship']);
        const before = { camera: await camera(p), selection: await selection(p) };
        if (surface === 'page') await p.click('.dc-wb-bar button', { text: 'Present' });
        else await menu(p, 'Present');
        await p.waitFor('return !!doc.querySelector(".dc-wb-frame[data-presenting]")', 'Present');
        await sleep(600);
        check((await counter(p))?.startsWith('1 '), `${tag}: it starts at the first section (${await counter(p)})`);
        check(await p.guest('return !doc.querySelector(".dc-wb-toolbar")?.offsetParent && !doc.querySelector(".dc-wb-bar").offsetParent'), `${tag}: the editor's bars are away`);
        check(await p.guest('const c = doc.querySelector(".dc-wb-present-cover"); const s = doc.querySelector(".dc-wb-stage").getBoundingClientRect(); const r = c.getBoundingClientRect(); return !c.hidden && r.left >= s.left - 1 && r.right <= s.right + 1 && r.top >= s.top - 1 && r.bottom <= s.bottom + 1 && r.width > 40'), `${tag}: the section is inside the stage with the rest covered`);
        const clear = await p.guest('const c = doc.querySelector(".dc-wb-present-cover").getBoundingClientRect(); const b = doc.querySelector(".dc-wb-present .dc-present-bar").getBoundingClientRect(); return c.bottom <= b.top + 1');
        check(clear, `${tag}: the bar does not sit on the section`);
        await p.shot(`${tag}-01-first`);
        await noSidewaysScroll(p, tag);
        await p.key('ArrowRight', { focus: '.dc-wb-present' });
        await checkSoon(async () => (await counter(p))?.startsWith('2 '), `${tag}: the right arrow goes to the next section`);
        await sleep(600);
        await p.shot(`${tag}-02-second`);
        await p.key('Home', { focus: '.dc-wb-present' });
        await checkSoon(async () => (await counter(p))?.startsWith('1 '), `${tag}: Home goes to the first`);
        await p.key('End', { focus: '.dc-wb-present' });
        await checkSoon(async () => (await counter(p))?.startsWith('2 '), `${tag}: End goes to the last`);
        await p.key('1', { code: 'Digit1', focus: '.dc-wb-present' });
        await p.key('Enter', { focus: '.dc-wb-present' });
        await checkSoon(async () => (await counter(p))?.startsWith('1 '), `${tag}: a number and Enter jumps`);
        // Editing keys do nothing while presenting.
        const held = (await items(p)).length;
        await p.key('Delete', { focus: '.dc-wb-present' });
        await p.key('z', { code: 'KeyZ', ctrl: true, focus: '.dc-wb-present' });
        await p.key('s', { code: 'KeyS', focus: '.dc-wb-present' });
        await sleep(200);
        check((await items(p)).length === held, `${tag}: the board does not change while presenting`);
        await dropPicture(p, '.dc-wb-surface');
        await p.guest(`const dt = new DataTransfer(); dt.setData('text/plain', 'Pasted while presenting'); const el = doc.querySelector('.dc-wb-surface'); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return true`);
        await sleep(600);
        check((await items(p)).length === held, `${tag}: a dropped file or a paste adds nothing while presenting`);
        await p.key('Escape', { focus: '.dc-wb-present' });
        await checkSoon(async () => !(await presenting(p)), `${tag}: Escape leaves Present`);
        await sleep(400);
        check(JSON.stringify(await camera(p)) === JSON.stringify(before.camera), `${tag}: the camera is back (${await camera(p)} / ${before.camera})`);
        check(JSON.stringify(await selection(p)) === JSON.stringify(before.selection), `${tag}: and the selection`);
        await select(p, []);
        await p.key('Enter', { ctrl: true, focus: '.dc-wb-surface' });
        await checkSoon(() => presenting(p), `${tag}: Ctrl+Enter presents`);
        await p.click('.dc-wb-present [aria-label="Next section"]');
        await checkSoon(async () => (await counter(p))?.startsWith('2 '), `${tag}: the bar's Next works`);
        await p.shot(`${tag}-03-bar`);
        check((await bar(p))?.length > 0, `${tag}: the bar has words`);
        await p.click('.dc-wb-present [aria-label^="Exit"], .dc-wb-present [title^="Exit"]');
        await checkSoon(async () => !(await presenting(p)), `${tag}: Exit leaves`);
        await p.close();
      }
    }

    // ------------------------------------------------------------ a phone on its side
    if (part('phone')) {
      const tag = `phone-844-landscape-${theme}-wb-w6`;
      console.log(tag);
      const p = await open('page', 844, 390, theme, tag, { device: PHONE.device });
      await openBoard(p, 'blank-board');
      await p.shot(`${tag}-01-strip`);
      await noSidewaysScroll(p, tag);
      const fit = await p.guest('const stage = doc.querySelector(".dc-wb-surface").getBoundingClientRect(); const parts = [".dc-wb-empty-text", ".dc-wb-empty .dc-wb-templates"].map((s) => doc.querySelector(s).getBoundingClientRect()); return { top: Math.min(...parts.map((r) => r.top)) - stage.top, bottom: stage.bottom - Math.max(...parts.map((r) => r.bottom)) }');
      check(fit.top >= 0 && fit.bottom >= 0, `${tag}: the hint and the whole strip are inside the board (${Math.round(fit.top)}, ${Math.round(fit.bottom)})`);
      await p.close();
    }

    // ------------------------------------------------------------ phone
    if (part('phone')) {
      const tag = `phone-390-${theme}-wb-w6`;
      console.log(tag);
      const p = await open('page', PHONE.width, PHONE.height, theme, tag, { device: PHONE.device });
      await openBoard(p, 'blank-board');
      await p.shot(`${tag}-01-strip`);
      await noSidewaysScroll(p, tag);
      // A finger moves along the strip.
      const strip = await p.guest('const r = doc.querySelector(".dc-wb-empty .dc-wb-templates").getBoundingClientRect(); return { x: r.left + r.width * 0.8, y: r.top + r.height / 2 }');
      const finger = (type, x) => p.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: strip.y }] });
      await finger('touchStart', strip.x);
      for (let i = 1; i <= 10; i += 1) {
        await finger('touchMove', strip.x - i * 22);
        await sleep(16);
      }
      await finger('touchEnd', 0);
      const after = () => p.guest('const s = doc.querySelector(".dc-wb-empty .dc-wb-templates"); const c = win.getComputedStyle(s); return { left: s.scrollLeft, more: s.scrollWidth - s.clientWidth, overflow: c.overflowX, touch: c.touchAction }');
      await sleep(500);
      const moved = await after();
      check(moved.left > 100, `${tag}: a finger scrolls the strip (${JSON.stringify(moved)})`);
      await p.click('.dc-wb-bar [aria-label="More board actions"]');
      await p.waitFor('return !!doc.querySelector("[role=menu]")', 'the ⋯ menu');
      check(await p.guest('return ![...doc.querySelectorAll("[role=menu] [role=menuitem]")].some((i) => i.textContent.includes("Export"))'), `${tag}: a phone offers no file export`);
      await p.shot(`${tag}-02-menu`);
      await p.key('Escape');
      await p.close();

      const q = await open('page', PHONE.width, PHONE.height, theme, `${tag}-present`, { device: PHONE.device });
      await twoSections(q);
      await openBoard(q, 'sprint-retro');
      await menu(q, 'Present');
      await q.waitFor('return !!doc.querySelector(".dc-wb-frame[data-presenting]")', 'Present');
      await sleep(600);
      await q.shot(`${tag}-03-present`);
      const box = await q.guest('const r = doc.querySelector(".dc-wb-surface").getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }');
      const touch = (type, x, y) => q.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      const swipe = async (from, to) => {
        const y = box.y + box.h * 0.4;
        await touch('touchStart', from, y);
        for (let i = 1; i <= 5; i += 1) await touch('touchMove', from + ((to - from) * i) / 5, y);
        await touch('touchEnd', to, y);
        await sleep(500);
      };
      const first = await counter(q);
      await swipe(box.x + box.w * 0.85, box.x + box.w * 0.15);
      check((await counter(q))?.startsWith('2 '), `${tag}: swiping left goes on (${first} then ${await counter(q)})`);
      await swipe(box.x + box.w * 0.15, box.x + box.w * 0.85);
      check((await counter(q))?.startsWith('1 '), `${tag}: swiping right goes back`);
      await q.click('.dc-wb-present [aria-label^="Exit"], .dc-wb-present [title^="Exit"]');
      await checkSoon(async () => !(await presenting(q)), `${tag}: Exit leaves Present on the phone`);
      await q.close();
    }
  }
};
