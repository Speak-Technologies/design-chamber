// Visual scenario for WP-W5 nested board pages: the real board editor over the fake whiteboard routes
// (fake-organise-boards.ts, `seedOrganise()`: 'pages-board' with six pages three deep, a very long title, a locked item
// on Home, and 'align-board' with a single page). Walks:
//   panel     the Pages button beside the strip, the tree with live item counts, the long title cut with the full name
//             on it, a click on a nested page opens it and shows its breadcrumb (every part but the last jumps)
//   add       Add page inside Q1 (a page three deep is fine), refused inside January (the depth sentence, inline,
//             nothing changes), one Undo step each
//   keys      arrows, Left and Right fold and unfold, Alt+Up and Alt+Down reorder, Alt+Left takes a page out one level,
//             Alt+Right puts it inside the page above (refused past the cap), F2 renames, Shift+F10 opens the row menu
//   drag      a drag shows the drop line and the page lit when it goes inside; a refused drop says why; Escape cancels
//   menu      the row menu: Move into (indented list, refused rows say why), Make top level, Delete page
//   move      select 3 items (one locked), Move to page > Q1: 2 move and 1 stays, said in words, one Undo step; every
//             item locked: the button says why
//   delete    Delete Plan: the question names its items and the pages inside, Cancel changes nothing, Delete is one Undo
//             step; the last page can't go
//   rail      320 and 480 px; phone 390 px (the sheet, 44 px rows); reduced motion; forced colours
// Light and dark. WB_PAGES=<part> runs one part (development only).

const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';
const DEPTH = 'Board pages can nest 3 levels deep, no further.';
const LONG = 'January: the very long name of the page about the first month';

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.WB_PAGES ?? '';
  const part = (name) => only === '' || only === name;

  const open = async (surface, width, height, theme, label, extra = {}) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' }, ...extra });
    await p.host(`${ITEM}.seed(); ${ITEM}.seedOrganise(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"pages-board\\"]")', 'the organising boards in the library');
    return p;
  };
  const openBoard = async (p, slug) => {
    await p.click(`[data-slug="${slug}"] button`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-frame")', `the board editor for ${slug}`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', `${slug} to load`);
    await sleep(300);
  };
  const board = (p) => p.guest(`return JSON.parse(JSON.stringify(${ED}.doc.state().board))`);
  /** The pages as the menu lists them (parents, siblings in file order) with what is on each: independent of where the file keeps them. */
  const shape = (b) => {
    const walk = (parent) => kids(b, parent).flatMap((id) => [`${id}<${parent ?? ''}:${b.pages.find((pg) => pg.id === id).items.map((i) => i.id).join(',')}`, ...walk(id)]);
    return walk(null).join(' | ');
  };
  const kids = (b, parent) => b.pages.filter((pg) => (pg.parent ?? null) === parent).map((pg) => pg.id);
  const pageOf = (p) => p.guest(`return ${ED}.view.page()?.id ?? null`);
  const undo = async (p) => {
    await p.guest(`${ED}.doc.undo(); return true`);
    await sleep(250);
  };
  const select = async (p, ids) => {
    await p.guest(`${ED}.view.setSelection(${JSON.stringify(ids)}); return true`);
    await sleep(250);
  };
  const toPage = async (p, id) => {
    await p.guest(`const t = doc.querySelector('.dc-wb-tab-wrap[data-page="${id}"] .dc-wb-tab'); if (t) t.click(); return !!t`);
    await checkSoon(async () => (await pageOf(p)) === id, `page ${id} is showing`);
    await sleep(200);
  };
  const said = (p) => p.guest('return [...doc.querySelectorAll(".dc-wb-notice, .dc-pg-note:not([hidden])")].map((n) => n.textContent).join(" | ")');
  const note = (p) => p.guest('const n = doc.querySelector(".dc-pg-note"); return n && !n.hidden ? n.textContent : null');
  const panelOpen = (p) => p.guest('return !!doc.querySelector(".dc-pop .dc-pg-tree, .dc-sheet .dc-pg-tree")');
  const openPanel = async (p) => {
    if (!(await panelOpen(p))) await p.click('.dc-pg-trigger');
    await p.waitFor('return !!doc.querySelector(".dc-pg-tree .dc-pg-item")', 'the Pages panel');
    await sleep(250);
  };
  const closePanel = async (p) => {
    if (await panelOpen(p)) await press(p, 'Escape');
    await sleep(150);
  };
  const rowsOf = (p) =>
    p.guest(`return [...doc.querySelectorAll('.dc-pg-row')].map((r) => { const i = r.querySelector('.dc-pg-item'); const t = r.querySelector('.dc-pg-title'); const c = r.querySelector('.dc-pg-count'); const b = r.getBoundingClientRect();
      return { id: r.dataset.id, depth: Number(r.dataset.depth), title: t?.textContent ?? null, name: i.getAttribute('title'), aria: i.getAttribute('aria-label'), count: c?.textContent ?? null, current: r.dataset.current === 'true', level: i.getAttribute('aria-level'), expanded: i.getAttribute('aria-expanded'), cut: t ? t.scrollWidth > t.clientWidth : null, h: b.height, w: b.width, left: b.left, right: b.right, indent: r.querySelector('.dc-pg-twist').getBoundingClientRect().left - b.left } })`);
  const ids = async (p) => (await rowsOf(p)).map((r) => r.id);
  const focusRow = (p, id) => p.guest(`const i = doc.querySelector('.dc-pg-item[data-id="${id}"]'); if (i) i.focus(); return !!i`);
  const focused = (p) => p.guest('const a = doc.activeElement; return a?.dataset?.id ?? a?.className ?? null');
  const press = async (p, key, mods = {}) => {
    const modifiers = (mods.alt ? 1 : 0) | (mods.ctrl ? 2 : 0) | (mods.shift ? 8 : 0);
    const codes = { Enter: 13, Tab: 9, Escape: 27, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, F2: 113, F10: 121, F6: 117 };
    const base = { key, code: mods.code ?? key, windowsVirtualKeyCode: codes[key] ?? (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0), modifiers };
    await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
    if (key === 'Enter' && !mods.alt) await p.send('Input.dispatchKeyEvent', { type: 'char', ...base, text: '\r' });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    await sleep(160);
  };
  const type = async (p, text) => {
    await p.send('Input.insertText', { text });
    await sleep(80);
  };
  /** A real mouse drag from one row to a place on another: 'before', 'after' or 'inside'. `release: false` stops over it. */
  const drag = async (p, from, to, place, { release = true, steps = 6 } = {}) => {
    const a = await p.rect(`.dc-pg-item[data-id="${from}"] .dc-pg-title`);
    const b = await p.rect(`.dc-pg-row[data-id="${to}"]`);
    const x = a.x + 10;
    const y0 = a.y + a.h / 2;
    const y1 = b.y + (place === 'before' ? b.h * 0.1 : place === 'after' ? b.h * 0.9 : b.h * 0.5);
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: y0 });
    await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y: y0, button: 'left', buttons: 1, clickCount: 1 });
    for (let n = 1; n <= steps; n += 1) {
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: y0 + ((y1 - y0) * n) / steps, buttons: 1 });
      await sleep(30);
    }
    await sleep(120);
    if (release) {
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y: y1, button: 'left', buttons: 0, clickCount: 1 });
      await sleep(250);
    }
  };
  const releaseMouse = async (p) => {
    await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 5, y: 5, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(200);
  };
  const dropLine = (p) => p.guest('const l = doc.querySelector(".dc-pg-dropline"); const t = doc.querySelector(".dc-pg-tree"); return { shown: !!l && !l.hidden, invalid: t?.dataset.invalid ?? null, inside: !!doc.querySelector(".dc-pg-row[data-drop=inside]"), dragging: t?.dataset.dragging ?? null }');
  const menuOf = (p) =>
    p.guest(`const m = doc.querySelector('.dc-popup[role=menu]'); if (!m) return null; return [...m.querySelectorAll('[role=menuitem]')].map((n) => ({ text: n.querySelector('.oc-sdk-option-label')?.textContent, hint: n.querySelector('.oc-sdk-option-hint')?.textContent ?? null, reason: n.querySelector('.dc-menu-reason')?.textContent ?? null, off: n.getAttribute('aria-disabled') === 'true' || n.disabled, depth: n.dataset.pgDepth ?? null, h: n.getBoundingClientRect().height }))`);
  const menuPick = async (p, text) => {
    await p.click('.dc-popup[role=menu] [role=menuitem]', { text });
    await sleep(250);
  };
  const dialog = (p) => p.guest('const d = doc.querySelector(".dc-sheet[data-variant=dialog]"); return d ? { title: d.querySelector(".dc-sheet-title")?.textContent, body: d.querySelector(".dc-confirm-body")?.textContent, buttons: [...d.querySelectorAll("button")].map((b) => b.textContent.trim()).filter(Boolean) } : null');

  for (const theme of ['dark', 'light']) {
    // ------------------------------------------------------------ the page: panel, nesting, keys
    if (part('panel')) {
      const tag = `page-1400-${theme}-wb-pages`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'pages-board');

      // The button, and no breadcrumb on a top-level page.
      const trig = await p.guest('const t = doc.querySelector(".dc-pg-trigger"); const c = doc.querySelector(".dc-pg-crumb"); const r = t.getBoundingClientRect(); const s = doc.querySelector(".dc-wb-pages").getBoundingClientRect(); return { aria: t.getAttribute("aria-label"), text: t.textContent, crumb: !c.hidden, h: r.height, besideStrip: Math.abs(r.top - s.top) < 12 && r.left >= s.right - 1 }');
      check(trig.aria === 'Pages: Home' && trig.text === 'Pages', `${tag}: the Pages button says where you are (${trig.aria})`);
      check(!trig.crumb, `${tag}: no breadcrumb on a top-level page`);
      check(trig.besideStrip, `${tag}: the button sits right beside the page strip`);
      await p.shot(`${tag}-01-board`);

      // The panel: rows, counts, indent and the long title.
      await openPanel(p);
      let rows = await rowsOf(p);
      check(rows.length === 6 && rows.map((r) => r.id).join() === 'pg_home,pg_plan,pg_q1,pg_jan,pg_q2,pg_notes', `${tag}: six rows in menu order (${rows.map((r) => r.id).join()})`);
      check(rows.map((r) => r.count).join('|') === '3 items|1 item|2 items|1 item|No items|1 item', `${tag}: live counts (${rows.map((r) => r.count).join('|')})`);
      check(rows.map((r) => r.depth).join() === '1,1,2,3,2,1' && rows[3].indent > rows[2].indent && rows[2].indent > rows[1].indent, `${tag}: indented by depth`);
      check(rows[3].cut === true && rows[3].name === LONG && rows[3].aria.startsWith(LONG), `${tag}: the long title is cut and keeps its full name (${rows[3].name})`);
      check(rows.every((r) => r.right <= 1400), `${tag}: nothing runs off the panel`);
      const tree = await p.guest('const t = doc.querySelector(".dc-pg-tree"); return { role: t.getAttribute("role"), items: [...t.querySelectorAll("[role=treeitem]")].length, levels: [...t.querySelectorAll("[role=treeitem]")].map((n) => n.getAttribute("aria-level")).join(), current: t.querySelector("[aria-selected=true]")?.dataset.id, tabbable: [...t.querySelectorAll("[tabindex=\\"0\\"]")].map((n) => n.dataset.id).join() }');
      check(tree.role === 'tree' && tree.items === 6 && tree.levels === '1,1,2,3,2,1' && tree.current === 'pg_home' && tree.tabbable === 'pg_home', `${tag}: a tree with levels, one tab stop on the open page (${JSON.stringify(tree)})`);
      check((await focused(p)) === 'pg_home', `${tag}: the panel opens with the keyboard on the open page`);
      await p.shot(`${tag}-02-panel`);

      // A click on a nested page opens it and shows the breadcrumb.
      await p.click('.dc-pg-item[data-id="pg_jan"]');
      await checkSoon(async () => (await pageOf(p)) === 'pg_jan', `${tag}: a click opens the page`);
      check(!(await panelOpen(p)), `${tag}: and the panel closes`);
      const crumb = await p.guest('const c = doc.querySelector(".dc-pg-crumb"); const here = c.querySelector(".dc-pg-crumb-here"); return { hidden: c.hidden, text: c.textContent, aria: c.getAttribute("aria-label"), parts: [...c.querySelectorAll(".dc-pg-crumb-part")].map((b) => b.textContent), cut: here.scrollWidth > here.clientWidth, right: c.getBoundingClientRect().right, hist: doc.querySelector(".dc-wb-history, .dc-wb-top > :last-child").getBoundingClientRect().left }');
      check(!crumb.hidden && crumb.parts.join() === 'Plan,Q1' && crumb.text.includes(LONG), `${tag}: the breadcrumb shows Plan / Q1 / January (${crumb.text.slice(0, 60)})`);
      check(crumb.aria === `Page path: Plan, then Q1, then ${LONG}`, `${tag}: its full path is the label (${crumb.aria})`);
      check((await p.guest('return doc.querySelector(".dc-pg-trigger").getAttribute("aria-label")')).startsWith('Pages: January'), `${tag}: the button names the page`);
      await p.shot(`${tag}-03-nested-page`);
      await p.click('.dc-pg-crumb-part', { text: 'Plan' });
      await checkSoon(async () => (await pageOf(p)) === 'pg_plan', `${tag}: a part of the breadcrumb jumps to that page`);
      check(await p.guest('return doc.querySelector(".dc-pg-crumb").hidden'), `${tag}: and a top-level page has none`);

      // Add inside Q1 (fine: a page three deep), refused inside January (the cap).
      let before = shape(await board(p));
      await openPanel(p);
      await focusRow(p, 'pg_q1');
      await sleep(150);
      let label = await p.guest('const b = doc.querySelector(".dc-pg-foot .oc-sdk-btn:last-child"); return { text: b.textContent.trim(), off: b.getAttribute("aria-disabled") }');
      check(label.text === 'Add inside Q1' && label.off === 'false', `${tag}: the foot offers Add inside Q1 (${label.text})`);
      await p.click('.dc-pg-foot .oc-sdk-btn:last-child');
      await sleep(300);
      let b = await board(p);
      check(b.pages.length === 7 && kids(b, 'pg_q1').length === 2, `${tag}: a page is added inside Q1 (${b.pages.length} pages)`);
      const added = kids(b, 'pg_q1').find((id) => id !== 'pg_jan');
      check((await pageOf(p)) === added, `${tag}: and it opens`);
      check((await note(p)).startsWith('Added Page 7 inside Q1'), `${tag}: said in the panel (${await note(p)})`);
      await undo(p);
      check(shape(await board(p)) === before, `${tag}: one Undo step takes it back`);
      await openPanel(p);
      await focusRow(p, 'pg_jan');
      await sleep(150);
      label = await p.guest('const b = doc.querySelector(".dc-pg-foot .oc-sdk-btn:last-child"); return { text: b.textContent.trim(), off: b.getAttribute("aria-disabled"), title: b.title }');
      check(label.off === 'true' && label.title === DEPTH, `${tag}: Add inside January is off and says why on hover`);
      await p.click('.dc-pg-foot .oc-sdk-btn:last-child');
      await sleep(250);
      check((await note(p)) === DEPTH, `${tag}: pressed, it says the depth sentence inline (${await note(p)})`);
      check(shape(await board(p)) === before, `${tag}: and changes nothing`);
      await p.shot(`${tag}-04-refused`);

      // Keys: arrows, fold and unfold.
      await focusRow(p, 'pg_home');
      await press(p, 'ArrowDown');
      check((await focused(p)) === 'pg_plan', `${tag}: ArrowDown moves down the tree`);
      await press(p, 'ArrowLeft');
      check((await ids(p)).join() === 'pg_home,pg_plan,pg_notes' && (await rowsOf(p))[1].expanded === 'false', `${tag}: Left folds Plan, hiding what is inside`);
      await press(p, 'ArrowRight');
      check((await ids(p)).length === 6 && (await rowsOf(p))[1].expanded === 'true', `${tag}: Right unfolds it`);
      await press(p, 'ArrowRight');
      check((await focused(p)) === 'pg_q1', `${tag}: Right again goes to the first page inside`);
      await press(p, 'ArrowLeft');
      await press(p, 'ArrowLeft');
      await press(p, 'ArrowLeft');
      check((await focused(p)) === 'pg_plan' && (await rowsOf(p))[1].expanded === 'false', `${tag}: Left on a leaf goes to its parent, and Left on that folds it`);
      await press(p, 'ArrowRight');
      await press(p, 'End');
      check((await focused(p)) === 'pg_notes', `${tag}: End goes to the last page`);

      // Alt+Up reorders, one step.
      before = shape(await board(p));
      await press(p, 'ArrowUp', { alt: true });
      b = await board(p);
      check(kids(b, null).join() === 'pg_home,pg_notes,pg_plan', `${tag}: Alt+Up moves Notes above Plan (${kids(b, null)})`);
      check((await note(p)) === 'Moved Notes up. Now 2 of 3.', `${tag}: and says where it is now (${await note(p)})`);
      check((await focused(p)) === 'pg_notes', `${tag}: keyboard stays on the moved page`);
      await press(p, 'ArrowDown', { alt: true });
      check(kids(await board(p), null).join() === 'pg_home,pg_plan,pg_notes', `${tag}: Alt+Down moves it back`);
      await press(p, 'ArrowDown', { alt: true });
      check((await note(p)) === 'Notes is already last.', `${tag}: at the end it says so (${await note(p)})`);
      check(shape(await board(p)) === before, `${tag}: and changes nothing`);

      // Alt+Left takes Q2 out one level, Alt+Right puts it back inside the page above.
      await focusRow(p, 'pg_q2');
      await press(p, 'ArrowLeft', { alt: true });
      b = await board(p);
      check(kids(b, null).join() === 'pg_home,pg_plan,pg_q2,pg_notes', `${tag}: Alt+Left takes Q2 out, just after Plan (${kids(b, null)})`);
      check((await note(p)) === 'Moved Q2 to the top level.', `${tag}: said (${await note(p)})`);
      await press(p, 'ArrowRight', { alt: true });
      b = await board(p);
      check((await board(p)).pages.find((pg) => pg.id === 'pg_q2').parent === 'pg_plan', `${tag}: Alt+Right puts it inside the page above`);
      await undo(p);
      await undo(p);
      check(shape(await board(p)) === before, `${tag}: each move was one Undo step`);
      // Plan is three levels tall: it can't go inside Home.
      await focusRow(p, 'pg_plan');
      await press(p, 'ArrowRight', { alt: true });
      check((await note(p)) === DEPTH && shape(await board(p)) === before, `${tag}: Alt+Right on Plan past the cap says why and changes nothing`);

      // F2 renames; Shift+F10 opens the menu.
      await focusRow(p, 'pg_home');
      await press(p, 'F2');
      check(await p.guest('return doc.activeElement?.classList.contains("dc-pg-rename")'), `${tag}: F2 opens the name field`);
      await p.shot(`${tag}-05-rename`);
      await p.guest('doc.activeElement.select(); return true');
      await type(p, 'Start here');
      await press(p, 'Enter');
      await sleep(250);
      check((await board(p)).pages[0].title === 'Start here' && (await focused(p)) === 'pg_home', `${tag}: Enter saves the name and keeps the keyboard on the row`);
      await undo(p);
      check((await board(p)).pages[0].title === 'Home', `${tag}: one Undo step`);
      await openPanel(p);
      await focusRow(p, 'pg_q1');
      await press(p, 'F10', { shift: true });
      let menu = await menuOf(p);
      check(menu && menu.map((m) => m.text).join('|') === 'Rename|Add page inside|Move up|Move down|Make top level|Move into...|Delete page', `${tag}: Shift+F10 opens the row menu (${menu?.map((m) => m.text).join('|')})`);
      check(menu[2].off && !menu[3].off, `${tag}: Move up is off for the first page inside Plan`);
      await p.shot(`${tag}-06-row-menu`);
      await menuPick(p, 'Move into...');
      menu = await menuOf(p);
      check(menu && menu.map((m) => m.text).join('|') === 'Top level|Home|Q2|Notes', `${tag}: Move into lists every page it may join (${menu?.map((m) => m.text).join('|')})`);
      check(menu.find((m) => m.text === 'Home').depth === '1' && menu.find((m) => m.text === 'Q2').depth === '2' && menu.find((m) => m.text === 'Q2').hint === 'No items' && menu.find((m) => m.text === 'Q2').reason === DEPTH, `${tag}: indented, each with its count`);
      await p.shot(`${tag}-07-move-into`);
      await press(p, 'Escape');
      check(await panelOpen(p), `${tag}: Escape closes the menu and not the panel`);
      await closePanel(p);
      await p.close();
    }

    // ------------------------------------------------------------ drag
    if (part('drag')) {
      const tag = `page-1400-${theme}-wb-pages-drag`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'pages-board');
      await openPanel(p);
      const before = shape(await board(p));
      await drag(p, 'pg_notes', 'pg_home', 'before', { release: false });
      let line = await dropLine(p);
      check(line.dragging === 'true' && line.shown && line.invalid === 'false', `${tag}: a drag shows the drop line`);
      await p.shot(`${tag}-01-line`);
      await releaseMouse(p);
      let b = await board(p);
      check(kids(b, null).join() === 'pg_notes,pg_home,pg_plan', `${tag}: dropped before Home (${kids(b, null)})`);
      check(await panelOpen(p), `${tag}: the panel stays open after a drop`);
      check((await note(p)) === 'Moved Notes before Home.', `${tag}: said (${await note(p)})`);
      await undo(p);
      check(shape(await board(p)) === before, `${tag}: one Undo step`);
      // Inside another page lights it.
      await drag(p, 'pg_notes', 'pg_q2', 'inside', { release: false });
      line = await dropLine(p);
      check(line.inside && !line.shown, `${tag}: over the middle of a row it is lit (inside)`);
      await p.shot(`${tag}-02-inside`);
      await releaseMouse(p);
      b = await board(p);
      check(b.pages.find((pg) => pg.id === 'pg_notes').parent === 'pg_q2', `${tag}: dropped inside Q2`);
      await undo(p);
      // Past the cap: the line turns to a warning, the sentence shows, and the drop changes nothing.
      await drag(p, 'pg_home', 'pg_jan', 'inside', { release: false });
      line = await dropLine(p);
      check(line.invalid === 'true' && (await note(p)) === DEPTH, `${tag}: a drop past the cap says the depth sentence while dragging (${await note(p)})`);
      await p.shot(`${tag}-03-refused`);
      await releaseMouse(p);
      check(shape(await board(p)) === before && (await note(p)) === DEPTH, `${tag}: and changes nothing`);
      // A page can't go inside its own page.
      await drag(p, 'pg_plan', 'pg_q1', 'inside', { release: false });
      check((await note(p)) === "A page can't go inside itself or one of its own pages.", `${tag}: a page into its own page says so (${await note(p)})`);
      await releaseMouse(p);
      check(shape(await board(p)) === before, `${tag}: and changes nothing`);
      // Escape drops nothing.
      await drag(p, 'pg_notes', 'pg_home', 'before', { release: false });
      await press(p, 'Escape');
      await releaseMouse(p);
      console.log('  esc', shape(await board(p)) === before, await panelOpen(p), await p.guest('return doc.activeElement?.className'));
      check(shape(await board(p)) === before && (await panelOpen(p)), `${tag}: Escape cancels a drag and keeps the panel`);
      // The row's own menu has the same moves for a pointer that doesn't drag.
      await p.click('.dc-pg-row[data-id="pg_notes"] .dc-pg-more');
      await menuPick(p, 'Move up');
      check(kids(await board(p), null).join() === 'pg_home,pg_notes,pg_plan', `${tag}: the row menu's Move up does the same`);
      await undo(p);
      await closePanel(p);
      await p.close();
    }

    // ------------------------------------------------------------ move items to another page
    if (part('move')) {
      const tag = `page-1400-${theme}-wb-pages-move`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'pages-board');
      const before = shape(await board(p));
      await select(p, ['pg_i1', 'pg_i2', 'pg_i2l']);
      const btn = await p.guest('const b = doc.querySelector(".dc-wb-format:not([hidden]) [data-key=move-to-page]"); return b ? { text: b.textContent.trim(), aria: b.getAttribute("aria-label"), popup: b.getAttribute("aria-haspopup"), off: b.getAttribute("aria-disabled") } : null');
      check(btn && btn.text === 'Move to page' && btn.popup === 'menu' && btn.off === null, `${tag}: Move to page is in the toolbar of a selection (${JSON.stringify(btn)})`);
      check(btn.aria === 'Move 3 items to another page', `${tag}: and says how many (${btn.aria})`);
      await p.shot(`${tag}-01-toolbar`);
      await p.click('.dc-wb-format [data-key=move-to-page]');
      const menu = await menuOf(p);
      check(menu && menu.map((m) => m.text).join('|') === 'Plan|Q1|January: the very long name of the page about the first month|Q2|Notes', `${tag}: every page but this one, in tree order (${menu?.map((m) => m.text).join('|')})`);
      check(menu.map((m) => m.depth).join() === '1,2,3,2,1' && menu.map((m) => m.hint).join('|') === '1 item|2 items|1 item|No items|1 item', `${tag}: indented, each with its count`);
      await p.shot(`${tag}-02-menu`);
      await menuPick(p, 'Q1');
      const b = await board(p);
      const home = b.pages.find((pg) => pg.id === 'pg_home').items.map((i) => i.id);
      const q1 = b.pages.find((pg) => pg.id === 'pg_q1').items.map((i) => i.id);
      check(home.join() === 'pg_i2l' && q1.includes('pg_i1') && q1.includes('pg_i2') && q1.length === 4, `${tag}: 2 items moved, the locked one stayed (home ${home}, Q1 ${q1})`);
      await checkSoon(async () => (await said(p)).includes('Moved 2 items to Q1. 1 locked item stayed.'), `${tag}: said in words (${await said(p)})`);
      check((await p.guest(`return [...${ED}.view.selection()].length`)) === 0, `${tag}: nothing stays selected on the old page`);
      await p.shot(`${tag}-03-done`);
      await undo(p);
      check(shape(await board(p)) === before, `${tag}: the whole move is one Undo step`);
      // Every item locked.
      await select(p, ['pg_i2l']);
      const off = await p.guest('const b = doc.querySelector(".dc-wb-format:not([hidden]) [data-key=move-to-page]"); return { off: b.getAttribute("aria-disabled"), title: b.title }');
      check(off.off === 'true' && off.title === 'Unlock it to move it.', `${tag}: all locked: the button says why (${off.title})`);
      await p.click('.dc-wb-format [data-key=move-to-page]');
      await checkSoon(async () => (await said(p)).includes('Unlock it to move it.'), `${tag}: pressed, it says so in the band`);
      check(shape(await board(p)) === before, `${tag}: and moves nothing`);
      // By keys only: F6, to the button, Enter, a letter, Enter.
      await select(p, ['pg_i1']);
      await p.guest('doc.querySelector(".dc-wb-surface").focus(); return true');
      await press(p, 'F6');
      let key = '';
      for (let n = 0; n < 8 && key !== 'move-to-page'; n += 1) {
        key = await p.guest('return doc.activeElement?.dataset?.key ?? ""');
        if (key !== 'move-to-page') await press(p, 'ArrowRight');
      }
      check(key === 'move-to-page', `${tag}: the button is on the keyboard route (F6 then arrows)`);
      await press(p, 'Enter');
      check(!!(await menuOf(p)), `${tag}: Enter opens the page list`);
      await press(p, 'ArrowDown');
      await press(p, 'Enter');
      await sleep(250);
      check(b.pages.length === (await board(p)).pages.length && (await board(p)).pages.find((pg) => pg.id === 'pg_q1').items.some((i) => i.id === 'pg_i1'), `${tag}: the menu opens on its first page, so Down then Enter moves the item to the second one, Q1`);
      await p.close();
    }

    // ------------------------------------------------------------ delete
    if (part('delete')) {
      const tag = `page-1400-${theme}-wb-pages-delete`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'pages-board');
      const before = shape(await board(p));
      await toPage(p, 'pg_plan');
      await openPanel(p);
      await p.click('.dc-pg-row[data-id="pg_plan"] .dc-pg-more');
      await menuPick(p, 'Delete page');
      let d = await dialog(p);
      check(d && d.title === 'Delete page' && d.body === 'Delete "Plan" and its 1 item? The 2 pages inside it move to the top level. You can undo this.', `${tag}: the question names the items and the pages inside (${d?.body})`);
      check(!(await panelOpen(p)), `${tag}: the panel steps aside for it`);
      await p.shot(`${tag}-01-confirm`);
      await p.click('.dc-sheet[data-variant=dialog] button', { text: 'Cancel' });
      await sleep(200);
      check(shape(await board(p)) === before, `${tag}: Cancel changes nothing`);
      await openPanel(p);
      await p.click('.dc-pg-row[data-id="pg_plan"] .dc-pg-more');
      await menuPick(p, 'Delete page');
      await p.click('.dc-sheet[data-variant=dialog] button', { text: 'Delete page' });
      await sleep(350);
      let b = await board(p);
      check(b.pages.length === 5 && !b.pages.some((pg) => pg.id === 'pg_plan') && kids(b, null).join() === 'pg_home,pg_q1,pg_q2,pg_notes', `${tag}: Plan is gone and its pages moved to the top level (${kids(b, null)})`);
      check((await pageOf(p)) !== 'pg_plan', `${tag}: the board shows another page (${await pageOf(p)})`);
      await checkSoon(async () => (await said(p)).includes('Deleted "Plan". Undo brings it back.'), `${tag}: said, with Undo (${await said(p)})`);
      await p.shot(`${tag}-02-deleted`);
      await undo(p);
      check(shape(await board(p)) === before, `${tag}: one Undo step brings it back, pages inside it again`);
      await p.close();

      // The last page can't go.
      const q = await open('page', 1400, 900, theme, `${tag}-last`);
      await openBoard(q, 'align-board');
      await openPanel(q);
      await p_click_more(q, 'p_align');
      const menu = await menuOf(q);
      const del = menu.find((m) => m.text === 'Delete page');
      check(del && del.off && del.reason === 'A board needs at least one page.', `${tag}: the last page's Delete says why it is off (${del?.reason})`);
      await p_shot(q, `${tag}-03-last-page`);
      await q.close();
    }
  }

  async function p_click_more(p, id) {
    await p.click(`.dc-pg-row[data-id="${id}"] .dc-pg-more`);
    await sleep(200);
  }
  async function p_shot(p, name) {
    await p.shot(name);
  }

  // ------------------------------------------------------------ the rail, 320 and 480
  if (part('rail')) {
    for (const theme of ['dark', 'light']) {
      for (const width of [320, 480]) {
        const tag = `rail-${width}-${theme}-wb-pages`;
        console.log(tag);
        const p = await open('panel', width, 900, theme, tag);
        await openBoard(p, 'pages-board');
        const trig = await p.guest('const t = doc.querySelector(".dc-pg-trigger"); const l = doc.querySelector(".dc-pg-label"); const r = t.getBoundingClientRect(); return { w: r.width, label: getComputedStyle(l).display, top: r.top, right: r.right, vw: innerWidth }');
        check(width === 320 ? trig.label === 'none' : trig.label !== 'none', `${tag}: ${width === 320 ? 'icon only under 440 px' : 'the word Pages at 480 px'} (${trig.label})`);
        check(trig.right <= trig.vw, `${tag}: the button fits the rail`);
        await p.shot(`${tag}-01-board`);
        await toPage(p, 'pg_jan');
        const crumb = await p.guest('const c = doc.querySelector(".dc-pg-crumb"); const r = c.getBoundingClientRect(); return { hidden: c.hidden, left: r.left, right: r.right, vw: innerWidth, text: c.textContent }');
        check(!crumb.hidden && crumb.left >= 0 && crumb.right <= crumb.vw, `${tag}: the breadcrumb fits (${Math.round(crumb.left)}..${Math.round(crumb.right)} of ${crumb.vw})`);
        await p.shot(`${tag}-02-nested`);
        await openPanel(p);
        const pop = await p.guest('const r = doc.querySelector(".dc-pop").getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, vw: innerWidth, vh: innerHeight }');
        check(pop.left >= 0 && pop.right <= pop.vw && pop.bottom <= pop.vh, `${tag}: the panel fits (${Math.round(pop.left)}..${Math.round(pop.right)} of ${pop.vw})`);
        const rows = await rowsOf(p);
        check(rows.every((r) => r.right <= width) && rows[3].cut === true, `${tag}: rows fit and the long title is cut`);
        await p.shot(`${tag}-03-panel`);
        await p.click('.dc-pg-row[data-id="pg_q1"] .dc-pg-more');
        await p.shot(`${tag}-04-menu`);
        await p.close();
      }
    }
  }

  // ------------------------------------------------------------ phone
  if (part('phone')) {
    for (const theme of ['dark', 'light']) {
      const tag = `phone-390-${theme}-wb-pages`;
      console.log(tag);
      const p = await open('panel', PHONE.width, PHONE.height, theme, tag, { device: PHONE.device });
      await openBoard(p, 'pages-board');
      const trig = await p.guest('const t = doc.querySelector(".dc-pg-trigger"); const r = t.getBoundingClientRect(); return { text: t.textContent, aria: t.getAttribute("aria-label"), h: r.height, strip: getComputedStyle(doc.querySelector(".dc-wb-pages")).display }');
      check(trig.text === 'Home' && trig.aria === 'Pages: Home', `${tag}: on the phone the button is the page's name (${trig.text})`);
      check(trig.h >= 44 && trig.strip === 'none', `${tag}: 44 px, and the strip gives way (${trig.h}, ${trig.strip})`);
      await p.shot(`${tag}-01-board`);
      await p.click('.dc-pg-trigger');
      await p.waitFor('return !!doc.querySelector(".dc-sheet[data-variant=bottom] .dc-pg-tree .dc-pg-item")', 'the Pages sheet');
      await sleep(400);
      const rows = await rowsOf(p);
      check(rows.length === 6 && rows.every((r) => r.h >= 44), `${tag}: the sheet lists six pages, each row 44 px (${rows.map((r) => Math.round(r.h)).join()})`);
      const more = await p.guest('return [...doc.querySelectorAll(".dc-pg-more")].map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; })');
      check(more.every(([w, h]) => w >= 44 && h >= 44), `${tag}: the options buttons are 44 px (${more[0]})`);
      const foot = await p.guest('return [...doc.querySelectorAll(".dc-pg-foot .oc-sdk-btn")].map((b) => Math.round(b.getBoundingClientRect().height))');
      check(foot.every((h) => h >= 44), `${tag}: Add page buttons are 44 px (${foot})`);
      const grip = await p.guest('const grip = doc.querySelector(".dc-pg-grip"); const r = grip.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), getComputedStyle(grip).opacity]');
      check(grip[0] >= 44 && grip[1] >= 44, `${tag}: the drag handle is 44 px and always shown (${grip})`);
      await p.shot(`${tag}-02-sheet`);
      await p.click('.dc-pg-item[data-id="pg_q1"]');
      await checkSoon(async () => (await pageOf(p)) === 'pg_q1', `${tag}: a tap opens the page and closes the sheet`);
      check(!(await panelOpen(p)), `${tag}: sheet closed`);
      await p.shot(`${tag}-03-nested`);
      await select(p, ['pg_i4', 'pg_i5']);
      await p.click('.dc-wb-format [data-key=move-to-page]');
      const menu = await menuOf(p);
      check(menu && menu.every((m) => m.h >= 44), `${tag}: the page list rows are 44 px (${menu?.map((m) => Math.round(m.h)).join()})`);
      await p.shot(`${tag}-04-move-menu`);
      await p.close();
    }
  }

  // ------------------------------------------------------------ motion and colours
  if (part('motion')) {
    {
      const tag = 'page-1400-dark-wb-pages-reduced';
      console.log(tag);
      const p = await open('page', 1400, 900, 'dark', tag);
      await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await openBoard(p, 'pages-board');
      await openPanel(p);
      const motion = await p.guest('return [getComputedStyle(doc.querySelector(".dc-pg-trigger")).transitionDuration, getComputedStyle(doc.querySelector(".dc-pg-twist svg")).transitionDuration, getComputedStyle(doc.querySelector(".dc-pg-grip")).transitionDuration].join(" ")');
      check(/^(0s ?)+$/.test(motion.trim()), `${tag}: no transitions under reduced motion (${motion})`);
      await p.send('Emulation.setEmulatedMedia', { features: [] });
      await p.close();
    }
    {
      const tag = 'page-1400-dark-wb-pages-forced';
      console.log(tag);
      const p = await open('page', 1400, 900, 'dark', tag);
      await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
      await openBoard(p, 'pages-board');
      await openPanel(p);
      const cur = await p.guest('const r = doc.querySelector(".dc-pg-row[data-current=true]"); const s = getComputedStyle(r); return { style: s.outlineStyle, width: s.outlineWidth }');
      check(cur.style === 'solid' && cur.width === '2px', `${tag}: the open page keeps an outline (${JSON.stringify(cur)})`);
      await focusRow(p, 'pg_q1');
      // A key press makes the focus ring show (a script's focus() after a click does not match :focus-visible).
      await press(p, 'ArrowDown');
      await press(p, 'ArrowUp');
      const ring = await p.guest('const s = getComputedStyle(doc.activeElement); return { style: s.outlineStyle, width: s.outlineWidth, focusVisible: doc.activeElement.matches(":focus-visible") }');
      check(ring.style === 'solid' && ring.width === '2px', `${tag}: the focused row has a ring (${JSON.stringify(ring)})`);
      await drag(p, 'pg_notes', 'pg_home', 'before', { release: false });
      await p.shot(`${tag}-01-drag`);
      await releaseMouse(p);
      await p.send('Emulation.setEmulatedMedia', { features: [] });
      await p.close();
    }
  }
};
