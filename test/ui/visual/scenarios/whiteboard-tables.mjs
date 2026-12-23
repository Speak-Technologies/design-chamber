// Visual scenario for WP-W2 tables on a whiteboard: the real board editor and its table controller over the fake
// board routes (fake-whiteboards.ts, `seedMedia()` lists the table board). Walks:
//   paste     spreadsheet cells pasted on the board make a table in the middle of the view, with a header row
//   tool      the Table tool from the toolbar and Shift+T: a click makes a table there, its first cell open
//   edit      Enter goes into a table; typing, Enter goes down, Tab goes right, Escape drops what was typed;
//             numbers are kept as numbers and sit right; one Undo per cell
//   rows      Alt+Down adds a row, Alt+Backspace deletes it, the options menu adds a column and deletes it, Shift+F10
//   width     Alt+Shift+Right widens a column, and a drag of its edge
//   copy      Ctrl+C in the cells: tab-separated text, a formula kept as words
//   caps      a paste past 200 rows keeps what fits and says so
//   heat      heat colours on a column: the legend with lowest and highest, the menu names the cells that aren't
//             numbers and offers the scales
//   move      rows and columns moved by Alt+Shift+Up or Down, the options menu and a drag of their handle; the
//             header column
//   fill      cell colours: one cell by mouse, a 3 by 3 range by keyboard in one step, Undo and Redo, No colour,
//             typing, Delete and a paste keep the colour, heat colours beside it, Ctrl+A, a copy onto another page,
//             and a colour name off the palette from the agent drawn without a colour
//   removed   the agent removes the table while a cell is typed in: the notice, Put it back with the words
//   phone     390 px, coarse pointer: the options button is a 44 px target, a tap opens a cell; the Cell colour box
//             fits, wraps and has 44 px swatches
//   rail      320 and 480 px; at 320 a cell coloured by touch taps
// Light and dark. WB_TABLES=<part> runs one part (development only).

const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.WB_TABLES ?? '';
  const part = (name) => only === '' || only === name;

  const open = async (surface, width, height, theme, label, extra = {}) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' }, ...extra });
    await p.host(`${ITEM}.seed(); ${ITEM}.seedMedia(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"table-board\\"]")', 'the table board in the library');
    return p;
  };
  const openBoard = async (p, slug) => {
    await p.click(`[data-slug="${slug}"] button`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-frame")', `the board editor for ${slug}`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', `${slug} to load`);
    await sleep(300);
  };
  const fileBoard = (p, slug) => p.host(`${ITEM}.board(${JSON.stringify(slug)})`);
  const fileItem = async (p, slug, id) => ((await fileBoard(p, slug))?.pages?.[0]?.items ?? []).find((i) => i.id === id) ?? null;
  const viewItem = (p, id) => p.guest(`return JSON.parse(JSON.stringify(${ED}.view.item(${JSON.stringify(id)}) ?? null))`);
  const viewTables = (p) => p.guest(`return JSON.parse(JSON.stringify((${ED}.view.page()?.items ?? []).filter((i) => i.type === 'table')))`);
  const saved = (p, what) => checkSoon(async () => (await p.guest(`return ${ED}.doc.state().pending`)) === 0, `${what}: saved`);
  const center = async (p, x, y, scale) => {
    await p.guest(`const v = ${ED}.view; const r = v.element.getBoundingClientRect(); v.setCamera({ x: r.width / 2 - ${x} * ${scale}, y: r.height / 2 - ${y} * ${scale}, scale: ${scale} }); return true`);
    await sleep(250);
  };
  const worldToPage = (p, x, y) => p.guest(`const v = ${ED}.view; const s = v.toScreen({ x: ${x}, y: ${y} }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
  const active = (p) => p.guest(`return ${ED}.tools.table.active()`);
  const fieldOpen = (p) => p.guest('const i = doc.querySelector(".dc-wb-cell-input"); return !!i && !i.hidden && doc.activeElement === i');
  const typeText = async (p, text) => {
    await p.send('Input.insertText', { text });
    await sleep(80);
  };
  /** A key on whatever has focus now (the board or the cell field). */
  const press = async (p, key, mods = {}) => {
    const modifiers = (mods.alt ? 1 : 0) | (mods.ctrl ? 2 : 0) | (mods.shift ? 8 : 0);
    const codes = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, F10: 121, F2: 113, a: 65, c: 67, z: 90 };
    const code = key.length === 1 ? `Key${key.toUpperCase()}` : key;
    const base = { key, code, windowsVirtualKeyCode: codes[key] ?? 0, modifiers };
    await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
    if (key === 'Enter') await p.send('Input.dispatchKeyEvent', { type: 'char', ...base, text: '\r' });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    await sleep(120);
  };
  const clip = (p, type, text = null) =>
    p.guest(`win.__clip = new DataTransfer(); ${text === null ? '' : `win.__clip.setData('text/plain', ${JSON.stringify(text)});`} const e = new ClipboardEvent(${JSON.stringify(type)}, { clipboardData: win.__clip, bubbles: true, cancelable: true }); doc.querySelector('.dc-wb-surface').focus(); doc.querySelector('.dc-wb-surface').dispatchEvent(e); return e.defaultPrevented`);
  const said = (p) => p.guest('return [...doc.querySelectorAll(".dc-wb-notice, .dc-wb-frame-notices *")].map((n) => n.textContent).join(" | ")');
  const menuItems = (p) => p.guest('return [...doc.querySelectorAll(".dc-popup [role=menuitem]")].map((n) => n.textContent)');
  const cellOf = (item, r, c) => item?.rows?.[r]?.[c];
  /** The board canvas's colour at a board point (the cells' colours are drawn there). */
  // A selected item is drawn on the top canvas, the rest on the base one (drawn larger than the view, so placed by its
  // own box): the top one's pixel when it has one.
  const pixel = (p, x, y) => p.guest(`const v = ${ED}.view; const s = v.toScreen({ x: ${x}, y: ${y} }); const e = v.element.getBoundingClientRect(); for (const c of [doc.querySelector('.dc-wb-canvas:not(.dc-wb-canvas-base)'), doc.querySelector('.dc-wb-canvas-base')]) { const r = c.getBoundingClientRect(); const k = c.width / r.width; const d = c.getContext('2d').getImageData(Math.round((s.x + e.left - r.left) * k), Math.round((s.y + e.top - r.top) * k), 1, 1).data; if (d[3] > 200) return [d[0], d[1], d[2]]; } return null`);
  const sameColour = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 3);
  /** The tb_q3 cell's top left corner, inside the grid lines (a cell is 120 by 40 at x 40, y 40). */
  const corner = (r, c) => [40 + c * 120 + 6, 40 + r * 40 + 6];
  /** Walk the open menu with the arrow keys to the row that says `text`, then Enter. */
  const menuTo = async (p, text) => {
    for (let n = 0; n < 40; n += 1) {
      const now = await p.guest('return doc.querySelector(".dc-popup [data-active=true]")?.textContent ?? ""');
      if (now.includes(text)) {
        await press(p, 'Enter');
        return true;
      }
      await press(p, 'ArrowDown');
    }
    return false;
  };
  const focusedColour = (p) => p.guest('const b = doc.activeElement; return b && b.closest(".dc-wb-swatches") ? (b.dataset.colour ?? null) : null');

  for (const theme of ['dark', 'light']) {
    // ------------------------------------------------------------ paste
    if (part('paste')) {
      const tag = `page-1400-${theme}-wb-tables-paste`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'blank-board');
      await center(p, 600, 400, 1);
      check(await clip(p, 'paste', 'Name\tVisits\tShare\nHome\t1200\t0.42\nPricing\t860\t0.31\nDocs\t410\t0.14\n'), `${tag}: pasted spreadsheet cells are taken`);
      await checkSoon(async () => (await viewTables(p)).length === 1, `${tag}: the paste makes a table`);
      const t = (await viewTables(p))[0];
      check(t && Math.abs(t.x + t.w / 2 - 600) < 3 && Math.abs(t.y + t.h / 2 - 400) < 3, `${tag}: the table lands in the middle of the view`);
      check(t?.header?.row === true, `${tag}: a first row of words over numbers becomes a header row`);
      check(cellOf(t, 1, 1) === 1200 && cellOf(t, 2, 2) === 0.31, `${tag}: numbers are kept as numbers`);
      check(t?.rows?.length === 4 && t.rows[0].length === 3, `${tag}: 4 rows and 3 columns`);
      await saved(p, tag);
      await sleep(300);
      await p.shot(`${tag}-01-pasted`);
      await p.guest(`${ED}.doc.undo(); return true`);
      await checkSoon(async () => (await viewTables(p)).length === 0, `${tag}: one Undo takes the pasted table away`);
      // A spreadsheet puts its cells and a picture of them on the clipboard together: the cells win, no picture.
      const mixed = (plain, html) =>
        p.guest(`return (async () => { const c = doc.createElement('canvas'); c.width = 40; c.height = 20; c.getContext('2d').fillRect(0, 0, 40, 20);
          const png = new File([await new Promise((r) => c.toBlob(r, 'image/png'))], 'image.png', { type: 'image/png' });
          const dt = new DataTransfer(); dt.items.add(png); ${plain === null ? '' : `dt.setData('text/plain', ${JSON.stringify(plain)});`} ${html === null ? '' : `dt.setData('text/html', ${JSON.stringify(html)});`}
          const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }); doc.querySelector('.dc-wb-surface').focus(); doc.querySelector('.dc-wb-surface').dispatchEvent(e); return e.defaultPrevented; })()`);
      const pictures = async () => (await p.guest(`return (${ED}.view.page()?.items ?? []).filter((i) => i.type === 'image').length`)) + (await p.guest('return doc.querySelectorAll(".dc-wb-tile").length'));
      check(await mixed('Week\tVisits\n1\t1200\n', null), `${tag}: tab-separated cells with a picture are taken`);
      await checkSoon(async () => (await viewTables(p)).length === 1, `${tag}: they make a table`);
      check((await pictures()) === 0, `${tag}: and no picture is uploaded`);
      await p.guest(`${ED}.doc.undo(); return true`);
      check(await mixed(null, '<table><tr><td>Week</td><td>Visits</td></tr><tr><td>1</td><td>1&nbsp;200</td></tr></table>'), `${tag}: an HTML table with a picture is taken`);
      await checkSoon(async () => (await viewTables(p)).length === 1, `${tag}: it makes a table`);
      check(JSON.stringify((await viewTables(p))[0]?.rows?.[0]) === '["Week","Visits"]' && (await pictures()) === 0, `${tag}: with the HTML's cells and no picture`);
      await p.guest(`${ED}.doc.undo(); return true`);
      check(await mixed('Revenue\n', '<table><tr><td>Revenue</td></tr></table>'), `${tag}: one cell with its picture is taken`);
      await checkSoon(async () => (await p.guest(`return (${ED}.view.page()?.items ?? []).some((i) => i.type === 'sticky' && JSON.stringify(i.text).includes('Revenue'))`)), `${tag}: one cell is pasted as text (a sticky, as any words are)`);
      check((await viewTables(p)).length === 0 && (await pictures()) === 0, `${tag}: not as a table, not as a picture`);
      await p.close();
    }

    // ------------------------------------------------------------ tool
    if (part('tool')) {
      const tag = `page-1400-${theme}-wb-tables-tool`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'blank-board');
      check(await p.guest('return !!doc.querySelector(".dc-wb-tool[data-tool=table]")'), `${tag}: the toolbar has Table`);
      await p.click('.dc-wb-tool[data-tool=table]');
      check((await p.guest(`return ${ED}.tools.tool()`)) === 'table', `${tag}: the button picks the Table tool`);
      const box = await p.guest('const r = doc.querySelector(".dc-wb-surface").getBoundingClientRect(); return { x: r.left + r.width * 0.4, y: r.top + r.height * 0.4 }');
      await p.clickAt(box.x, box.y);
      await checkSoon(async () => (await viewTables(p)).length === 1, `${tag}: a click with the Table tool makes a table`);
      await checkSoon(() => fieldOpen(p), `${tag}: its first cell is open for typing`);
      await typeText(p, 'Plan');
      await press(p, 'Tab');
      check(!(await fieldOpen(p)) && JSON.stringify((await active(p))?.cell) === JSON.stringify({ r: 0, c: 1 }), `${tag}: Tab saves and picks the next cell`);
      await press(p, 'O', { shift: true });
      await typeText(p, 'wner');
      await press(p, 'Enter');
      await saved(p, tag);
      const t = (await viewTables(p))[0];
      check(cellOf(t, 0, 0) === 'Plan' && cellOf(t, 0, 1) === 'Owner', `${tag}: Tab moves to the next cell (${JSON.stringify(t?.rows?.[0])})`);
      await sleep(200);
      await p.shot(`${tag}-01-new`);
      await press(p, 'Escape');
      await press(p, 'Escape');
      // Shift+T picks it from the keyboard.
      await p.guest(`${ED}.tools.setTool('select'); return true`);
      await p.key('T', { code: 'KeyT', shift: true, focus: '.dc-wb-surface' });
      check((await p.guest(`return ${ED}.tools.tool()`)) === 'table', `${tag}: Shift+T picks the Table tool`);
      // And the Insert menu has Table too.
      await p.guest(`${ED}.tools.setTool('select'); return true`);
      await p.click('.dc-wb-tool[data-tool=insert]');
      await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem]")', 'the Insert menu');
      await p.click('.dc-popup [role=menuitem]', { text: 'Table' });
      check((await p.guest(`return ${ED}.tools.tool()`)) === 'table', `${tag}: Insert, Table picks the Table tool`);
      check(await p.guest('return doc.activeElement === doc.querySelector(".dc-wb-surface")'), `${tag}: and hands the keys to the board`);
      const mid = await p.guest(`const r = ${ED}.view.element.getBoundingClientRect(); return ${ED}.view.toWorld({ x: r.width / 2, y: r.height / 2 })`);
      await p.key('Enter', { focus: '.dc-wb-surface' });
      await checkSoon(async () => (await viewTables(p)).length === 2, `${tag}: Enter then makes a table`);
      const second = (await viewTables(p))[1];
      check(second && Math.abs(second.x + second.w / 2 - mid.x) < 3 && Math.abs(second.y + second.h / 2 - mid.y) < 3, `${tag}: in the middle of the view`);
      await p.close();
    }

    // ------------------------------------------------------------ edit, rows, width, copy, caps
    if (part('edit')) {
      const tag = `page-1400-${theme}-wb-tables-edit`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'table-board');
      await center(p, 280, 140, 1.5);
      await p.guest(`${ED}.view.setSelection(['tb_q3']); return true`);
      await p.key('Enter', { focus: '.dc-wb-surface' });
      check(JSON.stringify(await active(p)) === JSON.stringify({ id: 'tb_q3', cell: { r: 0, c: 0 } }), `${tag}: Enter on a selected table goes into its first cell`);
      check(!(await fieldOpen(p)), `${tag}: the cell is picked, not yet typed in`);
      await sleep(200);
      await p.shot(`${tag}-01-cells`);
      // An input method's first key ("Process", key code 229) starts typing in the cell; no board shortcut sees it.
      await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', code: 'KeyA', windowsVirtualKeyCode: 229 });
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Process', code: 'KeyA', windowsVirtualKeyCode: 229 });
      await sleep(150);
      check(await fieldOpen(p), `${tag}: an input method's key opens the cell for typing`);
      check(await p.guest(`return !doc.activeElement?.closest("textarea:not(.dc-wb-cell-input)") && ${ED}.view.selection().join() === "tb_q3"`), `${tag}: and no board shortcut runs (the ask box keeps no focus, the table stays selected)`);
      await press(p, 'Escape');
      check(!(await fieldOpen(p)) && JSON.stringify((await active(p))?.cell) === JSON.stringify({ r: 0, c: 0 }), `${tag}: Escape leaves the cell as it was`);
      // Arrows move; typing replaces; Enter saves and goes down.
      await press(p, 'ArrowDown');
      await press(p, 'ArrowRight');
      check(JSON.stringify((await active(p))?.cell) === JSON.stringify({ r: 1, c: 1 }), `${tag}: the arrows move the cell`);
      await press(p, '9');
      check(await fieldOpen(p), `${tag}: a character starts typing in the cell`);
      await typeText(p, '99');
      await p.shot(`${tag}-02-typing`);
      await press(p, 'Enter');
      check(JSON.stringify((await active(p))?.cell) === JSON.stringify({ r: 2, c: 1 }), `${tag}: Enter saves and goes down`);
      await saved(p, `${tag}: a cell`);
      check(cellOf(await fileItem(p, 'table-board', 'tb_q3'), 1, 1) === 999, `${tag}: a number typed is kept as a number (999)`);
      // Escape drops what was typed.
      await press(p, 'F2');
      await typeText(p, 'oops');
      await press(p, 'Escape');
      check(!(await fieldOpen(p)) && cellOf(await viewItem(p, 'tb_q3'), 2, 1) === 90, `${tag}: Escape drops what was typed`);
      // One Undo per cell.
      await p.guest(`${ED}.doc.undo(); return true`);
      await checkSoon(async () => cellOf(await viewItem(p, 'tb_q3'), 1, 1) === 120, `${tag}: one Undo puts the cell back`);
      await p.guest(`${ED}.doc.redo(); return true`);
      // Rows from the keyboard.
      await press(p, 'ArrowDown', { alt: true });
      await checkSoon(async () => (await viewItem(p, 'tb_q3'))?.rows?.length === 6, `${tag}: Alt+Down adds a row below`);
      check(JSON.stringify((await active(p))?.cell) === JSON.stringify({ r: 3, c: 1 }), `${tag}: and moves into it`);
      await press(p, 'Backspace', { alt: true });
      await checkSoon(async () => (await viewItem(p, 'tb_q3'))?.rows?.length === 5, `${tag}: Alt+Backspace deletes the row`);
      // The options menu (Shift+F10): add a column, delete it.
      await press(p, 'F10', { shift: true });
      await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem]")', 'the table options menu');
      const items = await menuItems(p);
      check(['Add row above', 'Add row below', 'Add column left', 'Add column right', 'Delete row', 'Delete column', 'Copy cells'].every((n) => items.some((t) => t.includes(n))), `${tag}: the options menu has the row and column edits`);
      await p.shot(`${tag}-03-options`);
      await p.click('.dc-popup [role=menuitem]', { text: 'Add column right' });
      await checkSoon(async () => (await viewItem(p, 'tb_q3'))?.rows?.[0]?.length === 5, `${tag}: Add column right adds a column`);
      await p.guest('doc.querySelector(".dc-wb-table-options").click(); return true');
      await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem]")', 'the options menu from its button');
      await p.click('.dc-popup [role=menuitem]', { text: 'Delete column' });
      await checkSoon(async () => (await viewItem(p, 'tb_q3'))?.rows?.[0]?.length === 4, `${tag}: Delete column takes it away`);
      // Width: the keyboard, then a drag of the edge.
      const before = await p.guest(`const i = ${ED}.view.item('tb_q3'); return i.cols?.[2]?.w ?? null`);
      await press(p, 'ArrowRight', { alt: true, shift: true });
      await checkSoon(async () => (await p.guest(`return ${ED}.view.item('tb_q3').cols?.[2]?.w ?? null`)) !== before, `${tag}: Alt+Shift+Right widens the column`);
      const grip = await p.guest('const gs = [...doc.querySelectorAll(".dc-wb-table-grip")]; const r = gs[0]?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2, n: gs.length } : null');
      check(grip !== null && grip.n === 4, `${tag}: each column has an edge to drag (${grip?.n})`);
      if (grip !== null) {
        const w0 = await p.guest(`return ${ED}.view.item('tb_q3').w`);
        await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: grip.x, y: grip.y });
        await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: grip.x, y: grip.y, button: 'left', buttons: 1, clickCount: 1 });
        for (let n = 1; n <= 6; n += 1) await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: grip.x + n * 10, y: grip.y, button: 'left', buttons: 1 });
        await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: grip.x + 60, y: grip.y, button: 'left', buttons: 1, clickCount: 1 });
        await checkSoon(async () => (await p.guest(`return ${ED}.view.item('tb_q3').w`)) > w0 + 20, `${tag}: a drag of the column edge widens the table`);
      }
      // Copy: a range as tab-separated text, the formula kept as words.
      await p.guest(`${ED}.tools.table.enter('tb_q3', { r: 3, c: 0 }); return true`);
      await press(p, 'ArrowDown', { shift: true });
      await press(p, 'ArrowRight', { shift: true });
      check(await clip(p, 'copy'), `${tag}: Ctrl+C in the cells is taken`);
      const copied = await p.guest('return win.__clip.getData("text/plain")');
      check(copied === "East\t200\nWest\t'=SUM(B2)\n", `${tag}: the copy is tab-separated and a formula stays words (${JSON.stringify(copied)})`);
      // Caps: a paste past 200 rows keeps what fits and says so.
      await p.guest(`${ED}.tools.table.enter('tb_q3', { r: 0, c: 0 }); return true`);
      const big = Array.from({ length: 240 }, (_, n) => `Row ${n + 1}\t${n}`).join('\n');
      check(await clip(p, 'paste', big), `${tag}: a big paste into the cells is taken`);
      await checkSoon(async () => (await viewItem(p, 'tb_q3'))?.rows?.length === 200, `${tag}: the table stops at 200 rows`);
      await checkSoon(async () => (await said(p)).includes('a table holds up to 200 rows'), `${tag}: and says the rest was left out`);
      await sleep(300);
      await p.shot(`${tag}-04-cap`);
      await p.close();
    }

    // ------------------------------------------------------------ heat colours
    if (part('heat')) {
      const tag = `page-1400-${theme}-wb-tables-heat`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'table-board');
      await center(p, 280, 180, 1.5);
      await p.guest(`${ED}.view.setSelection(['tb_q3']); ${ED}.tools.table.enter('tb_q3', { r: 1, c: 1 }); return true`);
      await press(p, 'F10', { shift: true });
      await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem]")', 'the table options menu');
      await p.click('.dc-popup [role=menuitem]', { text: 'Heat colours on this column' });
      await checkSoon(async () => (await viewItem(p, 'tb_q3'))?.heat?.index === 1, `${tag}: heat colours go on column B`);
      // The legend under the table: the line, lowest and highest.
      await checkSoon(async () => p.guest('const l = doc.querySelector(".dc-wb-table-legend"); return !!l && !l.hidden'), `${tag}: a legend shows under the table`);
      const legend = await p.guest('const l = doc.querySelector(".dc-wb-table-legend"); return { text: l.textContent, label: l.getAttribute("aria-label") }');
      check(legend.text === 'Column B:90200', `${tag}: the legend says the column, its lowest and highest (${legend.text})`);
      check(legend.label === 'Heat colours on column B: lowest 90, highest 200. 2 cells aren’t numbers', `${tag}: and is read as a sentence (${legend.label})`);
      await sleep(300);
      await p.shot(`${tag}-01-legend`);
      // The menu names the cells that are not numbers, and offers the scales.
      await p.guest('doc.querySelector(".dc-wb-table-options").click(); return true');
      await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem]")', 'the options menu again');
      const items = await menuItems(p);
      check(items.some((t) => t.includes('2 cells aren’t numbers') && t.includes('B1 and B5 are left without a colour.')), `${tag}: the menu names the cells that aren't numbers (${items.find((t) => t.includes('numbers'))})`);
      check(items.some((t) => t.includes('Heat scale: green to red (on)')) && items.some((t) => t.includes('Heat scale: red to green')), `${tag}: and offers the scales, the one in use marked`);
      await p.shot(`${tag}-02-menu`);
      await p.click('.dc-popup [role=menuitem]', { text: 'Heat scale: red to green' });
      await checkSoon(async () => (await viewItem(p, 'tb_q3'))?.heat?.scale === 'red-green', `${tag}: a scale is chosen from the menu`);
      await saved(p, tag);
      check((await fileItem(p, 'table-board', 'tb_q3'))?.heat?.scale === 'red-green', `${tag}: and saved`);
      await p.guest(`${ED}.doc.undo(); return true`);
      await checkSoon(async () => (await viewItem(p, 'tb_q3'))?.heat?.scale === 'green-red', `${tag}: one Undo puts the scale back`);
      // Without a selection the legend goes.
      await press(p, 'Escape');
      await press(p, 'Escape');
      await p.guest(`${ED}.view.setSelection([]); return true`);
      await sleep(200);
      check(await p.guest('return doc.querySelector(".dc-wb-table-legend").hidden'), `${tag}: the legend shows only while the table is selected`);
      await p.close();
    }

    // ------------------------------------------------------------ cell colours
    if (part('fill')) {
      const tag = `page-1400-${theme}-wb-tables-fill`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'table-board');
      await center(p, 280, 180, 1.5);
      const before = JSON.stringify((await viewItem(p, 'tb_q3')).rows);
      const plain = await pixel(p, ...corner(1, 0));
      await p.guest(`${ED}.view.setSelection(['tb_q3']); ${ED}.tools.table.enter('tb_q3', { r: 1, c: 1 }); return true`);
      await sleep(200);
      // By mouse: the swatch button beside Table options, then Green.
      check(await p.guest('const b = doc.querySelector(".dc-wb-table-fill"); return !!b && !b.hidden && b.getAttribute("aria-label") === "Cell colour: no colour"'), `${tag}: Cell colour shows beside Table options and says the colour now`);
      await p.click('.dc-wb-table-fill');
      await p.waitFor('return !!doc.querySelector(".dc-wb-fill-box .dc-wb-swatches")', 'the Cell colour box');
      const box = await p.guest('const fb = doc.querySelector(".dc-wb-fill-box"); return { now: fb.querySelector(".dc-wb-fill-now").textContent, names: [...fb.querySelectorAll(".dc-wb-swatch-btn")].map((b) => b.getAttribute("aria-label") ?? b.textContent), pressed: [...fb.querySelectorAll("[aria-pressed=true]")].map((b) => b.textContent) }');
      check(box.now === 'B2: no colour', `${tag}: the box says what it colours and the colour now (${box.now})`);
      check(JSON.stringify(box.names) === '["No colour","Yellow","Orange","Pink","Green","Blue","Purple","Gray","White"]', `${tag}: No colour, then the block palette, each named in words (${box.names})`);
      check(JSON.stringify(box.pressed) === '["No colour"]', `${tag}: no colour is pressed now`);
      check(await focusedColour(p) === '', `${tag}: the box takes focus on the colour now`);
      // Non-text contrast: each colour's ring is at least 3:1 against what is right behind it (the box, or the pressed
      // button's own background), measured from the drawn colours, not assumed.
      const rings = await p.guest(`const parse = (c) => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (m) { const v = m[1].split(/[\\s,\\/]+/).filter(Boolean).map(Number); return [v[0], v[1], v[2], v[3] ?? 1]; } const n = c.match(/color\\(srgb ([^)]+)\\)/); if (n) { const v = n[1].split(/[\\s\\/]+/).filter(Boolean).map(Number); return [v[0] * 255, v[1] * 255, v[2] * 255, v[3] ?? 1]; } return null; };
        const over = (top, under) => top.slice(0, 3).map((t, i) => t * top[3] + under[i] * (1 - top[3]));
        const lum = (c) => { const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
        const box = parse(getComputedStyle(doc.querySelector('.dc-wb-fill-box').closest('.dc-pop') ?? doc.querySelector('.dc-wb-fill-box')).backgroundColor);
        return [...doc.querySelectorAll('.dc-wb-fill-box .dc-wb-swatch-btn:not(.dc-wb-swatch-none)')].map((b) => {
          const behindTop = parse(getComputedStyle(b).backgroundColor); const behind = behindTop && behindTop[3] > 0 ? over(behindTop, box) : box.slice(0, 3);
          const ring = parse(getComputedStyle(b.querySelector('.dc-wb-swatch')).boxShadow); return { name: b.dataset.colour, ratio: ring === null ? 0 : Math.round(ratio(over(ring, behind), behind) * 100) / 100 };
        })`);
      check(rings.length === 8 && rings.every((r) => r.ratio >= 3), `${tag}: every colour's ring is at least 3:1 against the box (${rings.map((r) => `${r.name} ${r.ratio}`).join(', ')})`);
      await p.shot(`${tag}-01-box`);
      await p.click('.dc-wb-fill-box [data-colour=green]');
      await checkSoon(async () => JSON.stringify(cellOf(await viewItem(p, 'tb_q3'), 1, 1)) === '{"text":"120","fill":"green"}', `${tag}: a click on Green colours the cell, keeping its number as words`);
      // Not the inert copy of the box that is still shrinking away (components/motion.ts).
      check(await p.guest('return doc.activeElement === doc.querySelector(".dc-wb-surface") && !doc.querySelector(".dc-wb-fill-box:not([data-dc-ghost], [data-dc-ghost] *)")'), `${tag}: the box closes and the keyboard is back in the cells`);
      check(await p.guest('return doc.querySelector(".dc-wb-table-fill").getAttribute("aria-label")') === 'Cell colour: green', `${tag}: the button says green`);
      // Said, and not talked over by the selection once the board redraws.
      await sleep(400);
      check(await p.guest('return [...doc.querySelectorAll(".dc-wb-surface [role=status]")].some((n) => n.textContent === "Green on 1 cell")'), `${tag}: a screen reader hears "Green on 1 cell"`);
      await sleep(250);
      const green = await pixel(p, ...corner(1, 1));
      check(!sameColour(green, plain), `${tag}: the cell is drawn in its colour (${green} beside ${plain})`);
      await press(p, 'F2');
      check(await p.guest('return doc.querySelector(".dc-wb-cell-input").getAttribute("aria-label")') === 'Row 2, column 2: 120, green', `${tag}: the cell is named with its colour in words`);
      check(await p.guest('return doc.querySelector(".dc-wb-cell-input").style.background !== ""'), `${tag}: the open field shows the cell's colour`);
      await p.shot(`${tag}-02-typing`);
      // Typing keeps the colour.
      await p.guest('const i = doc.querySelector(".dc-wb-cell-input"); i.value = ""; return true');
      await typeText(p, '7');
      await press(p, 'Enter');
      await checkSoon(async () => JSON.stringify(cellOf(await viewItem(p, 'tb_q3'), 1, 1)) === '{"text":"7","fill":"green"}', `${tag}: typing into a coloured cell keeps its colour`);
      // Undo, Undo: the number back, then no colour, the cell's exact first form; Redo brings the colour.
      await p.guest(`${ED}.doc.undo(); ${ED}.doc.undo(); return true`);
      await checkSoon(async () => JSON.stringify((await viewItem(p, 'tb_q3')).rows) === before, `${tag}: one Undo a change gives the cell back exactly`);
      await p.guest(`${ED}.doc.redo(); return true`);
      await checkSoon(async () => cellOf(await viewItem(p, 'tb_q3'), 1, 1)?.fill === 'green', `${tag}: Redo colours it again`);
      // By keyboard: a 3 by 3 range, Shift+F10, Cell colour, arrows to Blue, Enter.
      await p.guest(`${ED}.tools.table.enter('tb_q3', { r: 1, c: 1 }); return true`);
      for (const key of ['ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowDown']) await press(p, key, { shift: true });
      check(JSON.stringify((await p.guest(`return ${ED}.tools.table.colourNow()`)).range) === '{"r0":1,"c0":1,"r1":3,"c1":3}', `${tag}: Shift with the arrows picks B2 to D4`);
      await press(p, 'F10', { shift: true });
      await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem]")', 'the table options menu');
      check((await menuItems(p)).some((t) => t.startsWith('Cell colour…') && t.includes('Mixed')), `${tag}: the menu offers Cell colour and says the range is mixed`);
      check(await menuTo(p, 'Cell colour'), `${tag}: Cell colour is reached with the arrow keys`);
      await p.waitFor('return !!doc.querySelector(".dc-wb-fill-box .dc-wb-swatches")', 'the Cell colour box from the menu');
      check(await p.guest('return doc.querySelector(".dc-wb-fill-now").textContent') === 'B2 to D4: mixed' && await p.guest('return doc.querySelectorAll(".dc-wb-fill-box [aria-pressed=true]").length') === 0, `${tag}: a mixed range presses no colour`);
      for (let n = 0; n < 5; n += 1) await press(p, 'ArrowRight');
      check(await focusedColour(p) === 'blue', `${tag}: the arrows move through the colours (${await focusedColour(p)})`);
      await press(p, 'ArrowUp');
      check((await focusedColour(p)) === 'yellow', `${tag}: Up goes to the row of colours above`);
      await press(p, 'ArrowDown');
      check((await focusedColour(p)) === 'blue', `${tag}: and Down comes back`);
      await press(p, 'Enter');
      await checkSoon(async () => { const t = await viewItem(p, 'tb_q3'); return [1, 2, 3].every((r) => [1, 2, 3].every((c) => cellOf(t, r, c)?.fill === 'blue')); }, `${tag}: Enter colours the 9 cells blue`);
      await saved(p, `${tag}: range`);
      check((await fileItem(p, 'table-board', 'tb_q3'))?.rows?.[3]?.[3]?.fill === 'blue', `${tag}: and saved`);
      await p.shot(`${tag}-03-range`);
      await p.guest(`${ED}.doc.undo(); return true`);
      await checkSoon(async () => { const t = await viewItem(p, 'tb_q3'); return cellOf(t, 1, 1)?.fill === 'green' && cellOf(t, 2, 2) === 95 && cellOf(t, 3, 3) === 310; }, `${tag}: one Undo takes all 9 back to their exact forms`);
      await p.guest(`${ED}.doc.redo(); return true`);
      // Escape closes the box with no change; No colour takes it off.
      await p.guest(`${ED}.tools.table.enter('tb_q3', { r: 2, c: 2 }); return true`);
      await p.click('.dc-wb-table-fill');
      await p.waitFor('return !!doc.querySelector(".dc-wb-fill-box")', 'the box');
      await press(p, 'Escape');
      check(!(await p.guest('return !!doc.querySelector(".dc-wb-fill-box:not([data-dc-ghost], [data-dc-ghost] *)")')) && cellOf(await viewItem(p, 'tb_q3'), 2, 2)?.fill === 'blue', `${tag}: Escape closes the box and changes nothing`);
      await p.click('.dc-wb-table-fill');
      await p.click('.dc-wb-fill-box .dc-wb-swatch-btn', { text: 'No colour' });
      // The colour comes off and the cell is plain again: its digits, as the colour kept them (shared/board/table/fill.ts).
      await checkSoon(async () => cellOf(await viewItem(p, 'tb_q3'), 2, 2) === '95', `${tag}: No colour takes the colour off and leaves the plain cell`);
      // Delete keeps the colour; a paste of words keeps it.
      await p.guest(`${ED}.tools.table.enter('tb_q3', { r: 3, c: 3 }); return true`);
      await press(p, 'Delete');
      await checkSoon(async () => JSON.stringify(cellOf(await viewItem(p, 'tb_q3'), 3, 3)) === '{"text":"","fill":"blue"}', `${tag}: Delete empties the cell and keeps its colour`);
      check(await clip(p, 'paste', 'Pasted'), `${tag}: words are pasted into the cell`);
      await checkSoon(async () => JSON.stringify(cellOf(await viewItem(p, 'tb_q3'), 3, 3)) === '{"text":"Pasted","fill":"blue"}', `${tag}: a paste of words keeps the cell's colour`);
      // Heat colours on column C (C2 and C4 blue, C3 and C5 plain): a coloured cell keeps its colour, the legend says so.
      const c2 = await pixel(p, ...corner(1, 2));
      const c5 = await pixel(p, ...corner(4, 2));
      await p.guest(`${ED}.tools.table.enter('tb_q3', { r: 1, c: 2 }); return true`);
      await press(p, 'F10', { shift: true });
      await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem]")', 'the menu');
      await p.click('.dc-popup [role=menuitem]', { text: 'Heat colours on this column' });
      await checkSoon(async () => p.guest('const l = doc.querySelector(".dc-wb-table-legend"); return !!l && !l.hidden && l.textContent.includes("C2 and C4 keep their own colour.")'), `${tag}: the heat legend says C2 and C4 keep their own colour`);
      await sleep(300);
      check(sameColour(await pixel(p, ...corner(1, 2)), c2), `${tag}: C2 keeps its blue over the heat colour`);
      check(!sameColour(await pixel(p, ...corner(4, 2)), c5), `${tag}: C5 takes its heat colour`);
      await p.shot(`${tag}-04-heat`);
      // Ctrl+A picks every cell; one step colours all 20.
      await press(p, 'a', { ctrl: true });
      check(JSON.stringify((await p.guest(`return ${ED}.tools.table.colourNow()`)).range) === '{"r0":0,"c0":0,"r1":4,"c1":3}', `${tag}: Ctrl+A in the cells picks every cell`);
      await p.guest(`${ED}.tools.table.colour('yellow'); return true`);
      await checkSoon(async () => (await viewItem(p, 'tb_q3')).rows.flat().every((cell) => cell?.fill === 'yellow'), `${tag}: every cell is yellow in one step`);
      await p.guest(`${ED}.doc.undo(); return true`);
      await checkSoon(async () => cellOf(await viewItem(p, 'tb_q3'), 0, 0) === 'Region' && cellOf(await viewItem(p, 'tb_q3'), 1, 1)?.fill === 'blue', `${tag}: and one Undo takes it back`);
      // The whole table (selected, no cell picked): the box names it, Pink goes on every cell in one step, and a Ctrl+Z
      // after the selection moved (a click on the empty board), or straight away from the Cell colour button, undoes it.
      await press(p, 'Escape');
      await p.guest(`${ED}.view.setSelection(['tb_q3']); return true`);
      await sleep(200);
      const wholeBefore = JSON.stringify((await viewItem(p, 'tb_q3')).rows);
      for (const how of ['a click on the empty board', 'the Cell colour button']) {
        await p.click('.dc-wb-table-fill');
        await p.waitFor('return !!doc.querySelector(".dc-wb-fill-box .dc-wb-swatches")', 'the Cell colour box');
        const named = await p.guest('return doc.querySelector(".dc-wb-fill-box .dc-wb-fill-now").textContent');
        check(named === 'Every cell: mixed', `${tag}: the whole table's box names every cell, not one (${named})`);
        await p.click('.dc-wb-fill-box [data-colour=pink]');
        await checkSoon(async () => (await viewItem(p, 'tb_q3')).rows.flat().every((cell) => cell?.fill === 'pink'), `${tag}: Pink on every cell of the whole table`);
        await saved(p, `${tag}: whole table pink`);
        if (how === 'a click on the empty board') {
          const empty = await p.guest(`const v = ${ED}.view; const s = v.toScreen({ x: 300, y: 330 }); const e = v.element.getBoundingClientRect(); return { x: e.left + s.x, y: e.top + s.y }`);
          await p.clickAt(empty.x, empty.y);
          await sleep(200);
          check((await p.guest(`return ${ED}.view.selection().length`)) === 0, `${tag}: the click on the empty board clears the selection`);
        }
        await press(p, 'z', { ctrl: true });
        await checkSoon(async () => JSON.stringify((await viewItem(p, 'tb_q3')).rows) === wholeBefore, `${tag}: Ctrl+Z after ${how} undoes the whole table's Pink, every cell as it was`);
        await press(p, 'Escape');
        await p.guest(`${ED}.view.setSelection(['tb_q3']); return true`);
        await sleep(200);
      }
      // A copy of the table onto another page keeps its colours.
      await press(p, 'Escape');
      await p.guest(`${ED}.view.setSelection(['tb_q3']); return true`);
      await p.guest(`const dt = new DataTransfer(); const el = doc.querySelector('.dc-wb-surface'); el.focus(); el.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true })); win.__board = Object.fromEntries(dt.types.map((t) => [t, dt.getData(t)])); return true`);
      await p.click('.dc-wb-tab-add');
      await checkSoon(async () => (await p.guest(`return ${ED}.view.page()?.items.length`)) === 0, `${tag}: a new page`);
      await p.guest(`const dt = new DataTransfer(); for (const [t, v] of Object.entries(win.__board)) dt.setData(t, v); const el = doc.querySelector('.dc-wb-surface'); el.focus(); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return true`);
      await checkSoon(async () => { const t = (await viewTables(p))[0]; return cellOf(t, 1, 1)?.fill === 'blue' && JSON.stringify(cellOf(t, 3, 3)) === '{"text":"Pasted","fill":"blue"}'; }, `${tag}: the table pasted on the other page keeps its cells' colours`);
      await saved(p, `${tag}: copy`);
      await p.close();

      // The agent writes a colour off the palette: it stays in the file, is drawn without a colour, and nothing breaks.
      const q = await open('page', 1400, 900, theme, `${tag}-hostile`);
      const file = await fileBoard(q, 'table-board');
      file.pages[0].items[0].rows[2][1] = { text: '90', fill: 'url(javascript:alert(1))' };
      file.pages[0].items[0].rows[2][2] = { text: '95', fill: 'green' };
      await q.host(`${ITEM}.agentWrite('table-board', ${JSON.stringify(JSON.stringify(file))}); true`);
      await openBoard(q, 'table-board');
      await center(q, 280, 180, 1.5);
      await sleep(300);
      check(cellOf(await viewItem(q, 'tb_q3'), 2, 1)?.fill === 'url(javascript:alert(1))', `${tag}: a colour name off the palette is kept as written`);
      const hostile = await pixel(q, ...corner(2, 1));
      const plainNow = await pixel(q, ...corner(2, 0));
      check(sameColour(hostile, plainNow), `${tag}: and drawn without a colour (${hostile} as ${plainNow})`);
      check(!sameColour(await pixel(q, ...corner(2, 2)), plainNow), `${tag}: beside a cell the palette colours`);
      await q.guest(`${ED}.view.setSelection(['tb_q3']); ${ED}.tools.table.enter('tb_q3', { r: 2, c: 1 }); return true`);
      check((await q.guest(`return ${ED}.tools.table.colourNow().fill`)) === null, `${tag}: the control reads it as no colour`);
      await q.shot(`${tag}-05-hostile`);
      await q.close();
    }

    // ------------------------------------------------------------ move rows and columns
    if (part('move')) {
      const tag = `page-1400-${theme}-wb-tables-move`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'table-board');
      await center(p, 280, 180, 1.5);
      await p.guest(`${ED}.view.setSelection(['tb_q3']); ${ED}.tools.table.enter('tb_q3', { r: 1, c: 1 }); return true`);
      await sleep(200);
      const handles = await p.guest('return [...doc.querySelectorAll(".dc-wb-table-move")].map((n) => ({ axis: n.dataset.axis, hidden: n.hidden, w: n.getBoundingClientRect().width }))');
      check(handles.length === 2 && handles.every((n) => !n.hidden && n.w >= 24), `${tag}: the active cell's row and column have a handle (${JSON.stringify(handles)})`);
      await p.shot(`${tag}-01-handles`);
      // The keyboard: Alt+Shift+Down moves the row, the cell goes with it; one Undo.
      await press(p, 'ArrowDown', { alt: true, shift: true });
      await checkSoon(async () => JSON.stringify((await viewItem(p, 'tb_q3'))?.rows?.[2]) === '["North",120,140,180]', `${tag}: Alt+Shift+Down moves the row down`);
      check(JSON.stringify((await active(p))?.cell) === JSON.stringify({ r: 2, c: 1 }), `${tag}: the cell goes with it`);
      await p.guest(`${ED}.doc.undo(); return true`);
      await checkSoon(async () => JSON.stringify((await viewItem(p, 'tb_q3'))?.rows?.[1]) === '["North",120,140,180]', `${tag}: one Undo puts the row back`);
      // The menu: Move column right, and the first column can't move left.
      await p.guest(`${ED}.tools.table.enter('tb_q3', { r: 1, c: 1 }); return true`);
      await press(p, 'F10', { shift: true });
      await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem]")', 'the options menu');
      const items = await menuItems(p);
      check(['Move row up', 'Move row down', 'Move column left', 'Move column right'].every((n) => items.some((t) => t.includes(n))), `${tag}: the options menu moves rows and columns`);
      await p.click('.dc-popup [role=menuitem]', { text: 'Move column right' });
      await checkSoon(async () => JSON.stringify((await viewItem(p, 'tb_q3'))?.rows?.[0]) === '["Region","Q2","Q1","Q3"]', `${tag}: Move column right swaps Q1 and Q2`);
      await p.guest(`${ED}.doc.undo(); return true`);
      await checkSoon(async () => JSON.stringify((await viewItem(p, 'tb_q3'))?.rows?.[0]) === '["Region","Q1","Q2","Q3"]', `${tag}: one Undo puts the column back`);
      await p.guest(`${ED}.tools.table.enter('tb_q3', { r: 1, c: 0 }); return true`);
      await press(p, 'F10', { shift: true });
      await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem]")', 'the options menu');
      check((await menuItems(p)).some((t) => t.includes('Move column left') && t.includes('This is the first column.')), `${tag}: the first column says why it can't move left`);
      await press(p, 'Escape');
      // A drag of the column handle past the middle of two columns on puts it there.
      await p.guest(`${ED}.tools.table.enter('tb_q3', { r: 1, c: 1 }); return true`);
      await sleep(150);
      const from = await p.guest('const r = doc.querySelector(".dc-wb-table-move[data-axis=col]").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }');
      const target = await worldToPage(p, 40 + 480 * 0.93, 40);
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x, y: from.y });
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', buttons: 1, clickCount: 1 });
      for (let n = 1; n <= 8; n += 1) await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + ((target.x - from.x) * n) / 8, y: from.y, button: 'left', buttons: 1 });
      await sleep(100);
      await p.shot(`${tag}-02-dragging`);
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: target.x, y: from.y, button: 'left', buttons: 1, clickCount: 1 });
      await checkSoon(async () => JSON.stringify((await viewItem(p, 'tb_q3'))?.rows?.[0]) === '["Region","Q2","Q3","Q1"]', `${tag}: a drag of the column handle moves Q1 to the end`);
      check(JSON.stringify((await active(p))?.cell) === JSON.stringify({ r: 1, c: 3 }), `${tag}: the cell goes with the column`);
      await saved(p, tag);
      check(JSON.stringify((await fileItem(p, 'table-board', 'tb_q3'))?.rows?.[1]) === '["North",140,180,120]', `${tag}: the moved column is saved with its cells`);
      await p.guest(`${ED}.doc.undo(); return true`);
      await checkSoon(async () => JSON.stringify((await viewItem(p, 'tb_q3'))?.rows?.[0]) === '["Region","Q1","Q2","Q3"]', `${tag}: one Undo puts the dragged column back`);
      // Header column on.
      await press(p, 'F10', { shift: true });
      await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem]")', 'the options menu');
      await p.click('.dc-popup [role=menuitem]', { text: 'Turn header column on' });
      await checkSoon(async () => (await viewItem(p, 'tb_q3'))?.header?.col === true && (await viewItem(p, 'tb_q3'))?.header?.row === true, `${tag}: the header column turns on beside the header row`);
      await sleep(300);
      await p.shot(`${tag}-03-header-column`);
      await p.close();
    }

    // ------------------------------------------------------------ removed while typing
    if (part('removed')) {
      const tag = `page-1400-${theme}-wb-tables-removed`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'table-board');
      await center(p, 280, 140, 1.5);
      await p.guest(`${ED}.tools.table.enter('tb_q3', { r: 2, c: 0 }, true); return true`);
      check(await fieldOpen(p), `${tag}: the cell is open`);
      await p.guest('const i = doc.querySelector(".dc-wb-cell-input"); i.select(); return true');
      await typeText(p, 'Typed while the agent worked');
      const file = await fileBoard(p, 'table-board');
      file.pages[0].items = file.pages[0].items.filter((i) => i.id !== 'tb_q3');
      await p.host(`${ITEM}.agentWrite('table-board', ${JSON.stringify(JSON.stringify(file, null, 2))}); true`);
      await checkSoon(async () => (await said(p)).includes('table you were editing'), `${tag}: the notice names the table in a sentence`);
      check(!(await fieldOpen(p)) && (await active(p)) === null, `${tag}: the cell field closed with its table`);
      await p.shot(`${tag}-01-notice`);
      const put = await p.guest('const b = [...doc.querySelectorAll(".dc-wb-notice button")].find((n) => n.textContent.trim() === "Put back"); if (b) b.click(); return !!b');
      check(put, `${tag}: the notice offers Put back`);
      await checkSoon(async () => cellOf(await viewItem(p, 'tb_q3'), 2, 0) === 'Typed while the agent worked', `${tag}: Put back returns the table with the typed words`);
      await p.close();
    }

    // ------------------------------------------------------------ phone
    if (part('phone')) {
      const tag = `phone-390-${theme}-wb-tables`;
      console.log(tag);
      const p = await open('panel', PHONE.width, PHONE.height, theme, tag, { device: PHONE.device });
      await openBoard(p, 'table-board');
      await center(p, 280, 140, 0.7);
      await p.guest(`${ED}.view.setSelection(['tb_q3']); ${ED}.tools.table.enter('tb_q3'); return true`);
      await sleep(250);
      const opt = await p.guest('const b = doc.querySelector(".dc-wb-table-options"); if (!b || b.hidden) return null; const r = b.getBoundingClientRect(); return [r.width, r.height]');
      check(opt !== null && opt[0] >= 44 && opt[1] >= 44, `${tag}: the options button is a 44 px target (${opt})`);
      // Column edges: 44 px targets on touch, the line they show as tall as the header row.
      const grips = await p.guest('return [...doc.querySelectorAll(".dc-wb-table-grip")].filter((g) => !g.closest("[hidden]")).map((g) => { const r = g.getBoundingClientRect(); const line = getComputedStyle(g, "::after"); return [Math.round(r.width), Math.round(r.height), parseFloat(line.top), parseFloat(line.bottom)]; })');
      check(grips.length > 0 && grips.every(([w, h]) => w >= 44 && h >= 44), `${tag}: each column edge is a 44 by 44 px target (${JSON.stringify(grips)})`);
      check(grips.every(([, h, top, bottom]) => top >= 0 && bottom >= 0 && h - top - bottom < 44), `${tag}: and its line keeps the header row's height`);
      await p.shot(`${tag}-01-cells`);
      await p.guest('doc.querySelector(".dc-wb-table-options").click(); return true');
      await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem]")', 'the options menu');
      const menu = await p.guest('const m = doc.querySelector(".dc-popup"); const r = m.getBoundingClientRect(); const cs = getComputedStyle(m); return { top: r.top, bottom: r.bottom, h: win.innerHeight, sh: m.scrollHeight, ch: m.clientHeight, oy: cs.overflowY, mh: cs.maxHeight }');
      console.log('  menu', JSON.stringify(menu));
      check(menu.bottom <= menu.h + 1 && (menu.sh <= menu.ch + 1 || menu.oy === 'auto' || menu.oy === 'scroll'), `${tag}: the options menu fits the screen or scrolls`);
      await p.shot(`${tag}-02-options`);
      await press(p, 'Escape');
      await p.guest('doc.querySelector(".dc-wb-table-fill").click(); return true');
      await p.waitFor('return !!doc.querySelector(".dc-wb-fill-box .dc-wb-swatches")', 'the Cell colour box');
      // Sizes are measured below: the box has to have finished growing in.
      await p.waitFor('return !doc.querySelector("[data-dc-motion]")', 'the box to land');
      const fillBox = await p.guest('const b = doc.querySelector(".dc-wb-fill-box").getBoundingClientRect(); const s = [...doc.querySelectorAll(".dc-wb-fill-box .dc-wb-swatch-btn")].map((n) => n.getBoundingClientRect()); return { l: b.left, r: b.right, t: b.top, bt: b.bottom, w: win.innerWidth, h: win.innerHeight, rows: new Set(s.map((n) => Math.round(n.top))).size, min: Math.min(...s.map((n) => Math.min(n.width, n.height))) }');
      check(fillBox.l >= 0 && fillBox.r <= fillBox.w && fillBox.t >= 0 && fillBox.bt <= fillBox.h + 1, `${tag}: the Cell colour box fits the screen (${JSON.stringify(fillBox)})`);
      check(fillBox.rows >= 3 && fillBox.min >= 44, `${tag}: its swatches wrap and are 44 px targets`);
      await p.shot(`${tag}-03-colour`);
      await p.close();
    }

    // ------------------------------------------------------------ rail
    if (part('rail')) {
      for (const width of [320, 480]) {
        const tag = `rail-${width}-${theme}-wb-tables`;
        console.log(tag);
        const p = await open('panel', width, 800, theme, tag);
        await openBoard(p, 'table-board');
        await center(p, 280, 140, width / 640);
        await p.guest(`${ED}.view.setSelection(['tb_q3']); ${ED}.tools.table.enter('tb_q3', { r: 1, c: 1 }); return true`);
        await sleep(250);
        check(await p.guest('return !!doc.querySelector(".dc-wb-table-options:not([hidden])")'), `${tag}: the options button shows`);
        await p.shot(`${tag}-01-cells`);
        await p.close();
      }
      // A touch screen in the rail at 320: tap Cell colour, tap Pink.
      {
        const tag = `rail-320-${theme}-wb-tables-touch`;
        console.log(tag);
        const p = await open('panel', 320, 800, theme, tag, { device: { ...PHONE.device, formFactor: 'desktop' } });
        await openBoard(p, 'table-board');
        await center(p, 280, 140, 0.5);
        await p.guest(`${ED}.view.setSelection(['tb_q3']); ${ED}.tools.table.enter('tb_q3', { r: 1, c: 0 }); return true`);
        await sleep(250);
        const tap = async (selector) => {
          const at = await p.guest(`const r = doc.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }`);
          await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at.x, y: at.y, id: 0 }] });
          await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          await sleep(250);
        };
        await tap('.dc-wb-table-fill');
        await p.waitFor('return !!doc.querySelector(".dc-wb-fill-box .dc-wb-swatches")', 'the Cell colour box by touch');
        const fit = await p.guest('const b = doc.querySelector(".dc-wb-fill-box").getBoundingClientRect(); return b.left >= 0 && b.right <= win.innerWidth');
        check(fit, `${tag}: the box fits the 320 px rail`);
        await p.shot(`${tag}-01-box`);
        await tap('.dc-wb-fill-box [data-colour=pink]');
        await checkSoon(async () => JSON.stringify(cellOf(await viewItem(p, 'tb_q3'), 1, 0)) === '{"text":"North","fill":"pink"}', `${tag}: a tap on Pink colours the cell`);
        await p.close();
      }
    }
  }
};
