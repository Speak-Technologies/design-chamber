// Visual scenario for WP-W1-E (the board editor glue): the real panel and page apps with whiteboards turned on for
// this run (`?ship=whiteboard`, fake-main.ts) and sample boards in the fake backend (fake-whiteboards.ts, listed by
// `whiteboards.seed()`). Everything on the board is real: the doc and its save loop over the fake board routes, the
// board view, the tools, the mind map controller, the text editor, the chrome, the a11y tree, the ask bar and the
// Versions drawer. Walks:
//   states   each board state from the library: ok, missing, invalid (with Restore v1), newer, too large, link,
//            a read that fails and Try again, and the loading picture
//   edit     a sticky and typing, a shape and a connector, a mind map, a drag, undo and redo, copy and paste,
//            a page switch and a colour change, every one saved to the fake file
//   agent    the agent writes the file: the notice slides in and the board does not move; Use mine; per-item undo
//   removed  the agent removes the sticky being typed in: the notice names it, Put it back returns it with the words;
//            the agent re-adding its id gets a copy, the agent deleting its page puts it on the page on show
//   save     a save that fails shows and keeps the edit; Try again saves it
//   ask      Ask the agent with the board chip: the prompt carries the page and the ids
//   versions Versions drawer, Restore, and the doc showing no agent notice for it
//   rail     the rail at 320 and 480 edits: the compact toolbar rows, a sticky in 2 taps, undo, its own draft key
//   phone    390 px, coarse pointer: only the phone's controls
//   comments the Comment tool (C, a click on an item, Enter on a selected one), Comment on an area (right click, two
//            corners; a drag; Enter on several selected), Enter and Space on a focused pin, Escape in the ask box and
//            the docks, the drawer's card, the pin that
//            follows its item through a move and an agent write, a detached pin, Send this and Send all, a failed add
//            that keeps the words, a list that fails to load and Try again, the a11y note; the rail's thread at
//            320 and 480 and a pin tapped and an area marked on the phone (the comments client is the harness's own:
//            fake-board-comments.ts)
//   library  the library tile, list row and rail row show the board's picture
//   perf     the 3,000-item board at CPU x4: p95 frame time while panning and zooming
//   leak     leaving and opening the board again leaves no listener, frame loop or timer behind
// Light and dark. WB_EDITOR=<part> runs one part (development only).

import { inflateSync } from 'node:zlib';

const ITEM = 'window.frames[0].__dcFake.whiteboards';

/** The colour on screen at a guest point (CSS px): a 1 px screenshot, its PNG read here (8-bit RGB or RGBA). */
const pixelAt = async (p, x, y) => {
  const off = await p.host('(() => { const r = document.querySelector("iframe").getBoundingClientRect(); return { x: r.left, y: r.top }; })()');
  const { data } = await p.send('Page.captureScreenshot', { format: 'png', clip: { x: off.x + x, y: off.y + y, width: 1, height: 1, scale: 1 } });
  const png = Buffer.from(data, 'base64');
  const idat = [];
  for (let at = 8; at < png.length; ) {
    const len = png.readUInt32BE(at);
    if (png.toString('ascii', at + 4, at + 8) === 'IDAT') idat.push(png.subarray(at + 8, at + 8 + len));
    at += 12 + len;
  }
  // One pixel, one row: the filter byte, then red, green, blue (a first pixel is the same under every filter but Up and
  // Paeth, which a one-row image never needs).
  const raw = inflateSync(Buffer.concat(idat));
  return [raw[1], raw[2], raw[3]];
};

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.WB_EDITOR ?? '';
  const part = (name) => only === '' || only === name;

  const open = async (surface, width, height, theme, label, extra = {}) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' }, ...extra });
    await p.host(`${ITEM}.seed(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"sprint-retro\\"]")', 'the boards in the library');
    return p;
  };
  const openBoard = async (p, slug, { ready = true } = {}) => {
    await p.click(`[data-slug="${slug}"] button`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-frame")', `the board editor for ${slug}`);
    if (ready) await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', `${slug} to load`);
    await sleep(250);
  };
  const back = async (p) => {
    await p.guest('doc.querySelector(".dc-wb-bar button").click(); return true');
    await p.waitFor('return !doc.querySelector(".dc-wb-frame")', 'the library again');
    await sleep(200);
  };
  const screenText = (p) => p.guest('const s = doc.querySelector(".dc-wb-screen"); return s && !s.hidden ? s.textContent : null');
  const screenButtons = (p) => p.guest('return [...doc.querySelectorAll(".dc-wb-screen button")].map((b) => b.textContent.trim())');
  const fileBoard = (p, slug) => p.host(`${ITEM}.board(${JSON.stringify(slug)})`);
  const saveState = (p) => p.guest('return doc.querySelector(".dc-wb-save")?.dataset.state ?? null');

  const ED = 'win.__dcBoardEditor';
  const at = (p, id, fx = 0.5, fy = 0.5) =>
    p.guest(`const v = ${ED}.view; const f = v.itemFrame(${JSON.stringify(id)}); if (!f) return null; const s = v.toScreen({ x: f.x + f.w * ${fx}, y: f.y + f.h * ${fy} }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
  const worldToPage = (p, x, y) => p.guest(`const v = ${ED}.view; const s = v.toScreen({ x: ${x}, y: ${y} }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
  const press = (p, x, y, mods = 0) => p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, modifiers: mods });
  const release = (p, x, y, mods = 0) => p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1, modifiers: mods });
  const moveTo = (p, x, y, mods = 0, buttons = 1) => p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: buttons ? 'left' : 'none', buttons, modifiers: mods });
  const drag = async (p, from, to, steps = 8) => {
    await moveTo(p, from.x, from.y, 0, 0);
    await press(p, from.x, from.y);
    for (let i = 1; i <= steps; i += 1) await moveTo(p, from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
    await release(p, to.x, to.y);
    await sleep(120);
  };
  const clickPt = async (p, pt) => {
    await moveTo(p, pt.x, pt.y, 0, 0);
    await press(p, pt.x, pt.y);
    await release(p, pt.x, pt.y);
    await sleep(120);
  };
  const letter = (p, key, shift = false) => p.key(shift ? key.toUpperCase() : key, { code: `Key${key.toUpperCase()}`, shift, focus: '.dc-wb-surface' });
  const typeText = async (p, text) => {
    await p.send('Input.insertText', { text });
    await sleep(80);
  };
  const plain = (value) => (typeof value === 'string' ? value : (value?.blocks ?? []).map((b) => (b.runs ?? []).map((r) => r.t).join('')).join('\n'));
  const fileItems = async (p, slug, pageId) => ((await fileBoard(p, slug))?.pages ?? []).find((pg) => pg.id === pageId)?.items ?? [];
  const fileItem = async (p, slug, pageId, id) => (await fileItems(p, slug, pageId)).find((i) => i.id === id) ?? null;
  const viewItems = (p) => p.guest(`return JSON.parse(JSON.stringify(${ED}.view.page()?.items ?? []))`);
  const docPending = (p) => p.guest(`return ${ED}.doc.state().pending`);
  const savedAll = async (p, what) => {
    await checkSoon(async () => (await docPending(p)) === 0 && (await saveState(p)) === 'saved', `${what}: saved to the file`);
  };
  const closeEditor = async (p) => {
    await p.guest(`${ED}.tools.editor.close(); ${ED}.view.setSelection([]); return true`);
    await sleep(150);
  };
  const center = async (p, x, y, scale) => {
    await p.guest(`const v = ${ED}.view; const r = v.element.getBoundingClientRect(); v.setCamera({ x: r.width / 2 - ${x} * ${scale}, y: r.height / 2 - ${y} * ${scale}, scale: ${scale} }); return true`);
    await sleep(250);
  };
  /** A clipboard event on the board, with a fresh DataTransfer (headless Chrome has no system clipboard). */
  const clip = (p, type, holder = 'win.__clip') =>
    p.guest(`${holder} = ${holder} ?? new DataTransfer(); const e = new ClipboardEvent(${JSON.stringify(type)}, { clipboardData: ${holder}, bubbles: true, cancelable: true }); doc.querySelector('.dc-wb-surface').focus(); doc.querySelector('.dc-wb-surface').dispatchEvent(e); return e.defaultPrevented`);
  const boxOf = (p) => p.guest('const r = doc.querySelector(".dc-wb-surface").getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }');
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const p95 = (list) => {
    if (list.length === 0) return 0;
    const sorted = [...list].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  };
  const round = (n) => Math.round(n * 10) / 10;

  for (const theme of ['dark', 'light']) {
    // ------------------------------------------------------------ states
    if (part('states')) {
      const tag = `page-1400-${theme}-wb-editor-states`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'sprint-retro');
      await p.shot(`${tag}-01-ok`);
      check((await screenText(p)) === null, `${tag}: a board that reads shows no state screen`);
      check(await p.guest('return doc.querySelector(".dc-wb-title")?.textContent === "Sprint 14 retro"'), `${tag}: the bar names the board`);
      check(await p.guest('return [...doc.querySelectorAll(".dc-wb-tab")].map((t) => t.textContent.trim()).join("|").includes("Ideas")'), `${tag}: the page strip lists the board's pages`);
      await back(p);

      await openBoard(p, 'unwritten-board', { ready: false });
      await p.waitFor('return !!doc.querySelector(".dc-wb-screen:not([hidden])")', 'the missing screen');
      check((await screenText(p))?.includes('hasn’t written this board yet'), `${tag}: a board not written yet says so (${await screenText(p)})`);
      await p.shot(`${tag}-02-missing`);
      await back(p);

      await openBoard(p, 'broken-board', { ready: false });
      await p.waitFor('return !!doc.querySelector(".dc-wb-screen:not([hidden])")', 'the broken screen');
      check((await screenButtons(p)).includes('Ask the agent to fix it') && (await screenButtons(p)).includes('Restore v1'), `${tag}: a broken file offers Ask the agent to fix it and Restore v1 (${(await screenButtons(p)).join(', ')})`);
      await p.shot(`${tag}-03-invalid`);
      await p.click('.dc-wb-screen button', { text: 'Restore v1' });
      await p.waitFor('return doc.querySelector(".dc-wb-screen")?.hidden === true && doc.querySelector(".dc-wb-chrome")?.getAttribute("aria-busy") === "false"', 'the restored board');
      await sleep(300);
      check(await p.guest('return !!doc.querySelector(".dc-restore-notice, .dc-wb-frame-notices .dc-banner")'), `${tag}: the restore says so, with Undo`);
      check(await p.guest('return ![...doc.querySelectorAll(".dc-wb-notice")].some((n) => /agent/i.test(n.textContent))'), `${tag}: a restore raises no agent notice`);
      await p.shot(`${tag}-04-restored`);
      await back(p);

      await openBoard(p, 'newer-board');
      check(await p.guest('return /newer Design Chamber/.test(doc.querySelector(".dc-wb-chrome").textContent)'), `${tag}: a newer board says it is read only`);
      await p.shot(`${tag}-05-newer`);
      await back(p);

      await openBoard(p, 'huge-board', { ready: false });
      await p.waitFor('return !!doc.querySelector(".dc-wb-screen:not([hidden])")', 'the too-large screen');
      check(/bigger than 5 MB/.test((await screenText(p)) ?? ''), `${tag}: a board over 5 MB says so`);
      await p.shot(`${tag}-06-too-large`);
      await back(p);

      await p.route('GET /whiteboards/:slug/board', { status: 200, body: { state: 'link', sha: null, bytes: 0, text: null, chunk: null, problems: [], lastGood: null, media: { bytes: 0, files: 0 } } });
      await openBoard(p, 'blank-board', { ready: false });
      await p.waitFor('return !!doc.querySelector(".dc-wb-screen:not([hidden])")', 'the link screen');
      check(/is a link/.test((await screenText(p)) ?? ''), `${tag}: a board file that is a link says so`);
      await p.shot(`${tag}-07-link`);
      await back(p);

      await p.route('GET /whiteboards/:slug/board', { status: 500, body: { error: 'internal', message: 'The local service stopped answering.' } });
      await openBoard(p, 'blank-board', { ready: false });
      await p.waitFor('return !!doc.querySelector(".dc-wb-screen:not([hidden])")', 'the failed read screen');
      check((await screenButtons(p)).includes('Try again'), `${tag}: a failed read offers Try again`);
      await p.shot(`${tag}-08-failed`);
      await p.route('GET /whiteboards/:slug/board', null);
      await p.click('.dc-wb-screen button', { text: 'Try again' });
      await p.waitFor('return doc.querySelector(".dc-wb-screen")?.hidden === true', 'the board after Try again');
      check(await p.guest('return doc.querySelector(".dc-wb-chrome")?.getAttribute("aria-busy") === "false"'), `${tag}: Try again opens the board`);
      check(await p.guest('return !!doc.querySelector(".dc-wb-empty:not([hidden])")'), `${tag}: the blank board shows its empty hint`);
      await p.shot(`${tag}-09-blank`);
      await back(p);

      await p.route('GET /whiteboards/:slug/board', { delayMs: 2500 });
      await openBoard(p, 'sprint-retro', { ready: false });
      await sleep(600);
      check(await p.guest('return doc.querySelector(".dc-wb-chrome")?.getAttribute("aria-busy") === "true"'), `${tag}: the board says it is loading`);
      check(await p.guest('return !!doc.querySelector(".dc-wb-loading-thumb img, img.dc-wb-loading-thumb")'), `${tag}: the board's picture holds the place while it loads`);
      const veil = await p.guest('const i = doc.querySelector("img.dc-wb-loading-thumb"); const r = i.getBoundingClientRect(); const f = doc.querySelector(".dc-wb-loading").getBoundingClientRect(); return { fit: getComputedStyle(i).objectFit, opacity: Number(getComputedStyle(i).opacity), full: Math.round(r.width) === Math.round(f.width) && Math.round(r.height) === Math.round(f.height) }');
      check(veil.fit === 'cover' && veil.full, `${tag}: the picture fills the board edge to edge (${veil.fit})`);
      check(theme === 'dark' ? veil.opacity <= 0.5 : veil.opacity >= 0.8, `${tag}: the picture is ${theme === 'dark' ? 'faint in the dark' : 'clear in the light'} (opacity ${veil.opacity})`);
      // In the dark the picture's empty board is the page's own colour, not a grey wash over it.
      if (theme === 'dark') {
        const spot = await p.guest('const f = doc.querySelector(".dc-wb-loading").getBoundingClientRect(); const bg = getComputedStyle(doc.querySelector(".dc-wb-loading")).backgroundColor.match(/\\d+/g).slice(0, 3).map(Number); return { x: Math.round(f.left + 24), y: Math.round(f.bottom - 120), bg }');
        const seen = await pixelAt(p, spot.x, spot.y);
        check(seen.every((c, i) => Math.abs(c - spot.bg[i]) <= 8), `${tag}: the picture's empty board is the page's colour in the dark (${seen.join(',')} on ${spot.bg.join(',')})`);
      }
      await p.shot(`${tag}-10-loading`);
      await p.route('GET /whiteboards/:slug/board', null);
      await p.close();
    }

    // ------------------------------------------------------------ edit
    if (part('edit')) {
      const tag = `page-1400-${theme}-wb-editor-edit`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'sprint-retro');
      const slug = 'sprint-retro';

      // A sticky made with a click, typed.
      await center(p, 700, 800, 1);
      await letter(p, 's');
      await clickPt(p, await worldToPage(p, 300, 760));
      await checkSoon(() => p.guest(`return ${ED}.tools.editor.isOpen()`), `${tag}: a new sticky opens for typing`);
      await typeText(p, 'Book the venue');
      await sleep(150);
      await p.shot(`${tag}-01-sticky-typing`);
      await closeEditor(p);
      await savedAll(p, `${tag}: the sticky`);
      const sticky = (await fileItems(p, slug, 'p_ideas')).find((i) => i.type === 'sticky' && plain(i.text) === 'Book the venue');
      check(sticky !== undefined, `${tag}: the new sticky and its text are in board.json`);

      // A shape, then a connector from the sticky to it.
      await letter(p, 'r');
      await clickPt(p, await worldToPage(p, 700, 760));
      await sleep(200);
      await closeEditor(p);
      const shape = (await viewItems(p)).filter((i) => i.type === 'shape').at(-1);
      check(shape !== undefined && !['sh_next', 'sh_demo'].includes(shape.id), `${tag}: a click with the Rectangle tool makes a shape`);
      await letter(p, 'l', true);
      await drag(p, await at(p, sticky?.id ?? ''), await at(p, shape?.id ?? ''));
      await sleep(200);
      const conn = (await viewItems(p)).filter((i) => i.type === 'connector').at(-1);
      check(conn?.from?.item === sticky?.id && conn?.to?.item === shape?.id, `${tag}: a connector drag joins the sticky to the shape (${JSON.stringify(conn?.from)} to ${JSON.stringify(conn?.to)})`);
      await closeEditor(p);

      // A mind map.
      await letter(p, 'm');
      await clickPt(p, await worldToPage(p, 1100, 760));
      await sleep(300);
      await p.key('Escape', { focus: '.dc-wb-surface' });
      await closeEditor(p);
      check((await viewItems(p)).some((i) => i.type === 'mindmap'), `${tag}: the Mind map tool makes a map`);
      await savedAll(p, `${tag}: the shape, connector and map`);
      check((await fileItems(p, slug, 'p_ideas')).some((i) => i.type === 'mindmap') && (await fileItems(p, slug, 'p_ideas')).some((i) => i.id === conn?.id), `${tag}: the map and the connector are in board.json`);
      await p.guest(`${ED}.view.fit('page'); return true`);
      await sleep(300);
      await p.shot(`${tag}-02-made`);

      // A drag, then undo and redo with the keys.
      await center(p, 400, 300, 1);
      await p.key('Escape', { focus: '.dc-wb-surface' });
      await letter(p, 'v');
      const before = await fileItem(p, slug, 'p_ideas', 'st_pair');
      const from = await at(p, 'st_pair');
      await drag(p, from, { x: from.x + 60, y: from.y + 140 });
      await savedAll(p, `${tag}: the drag`);
      const moved = await fileItem(p, slug, 'p_ideas', 'st_pair');
      check(moved !== null && before !== null && moved.y !== before.y, `${tag}: a drag moves the sticky in board.json (${before?.y} to ${moved?.y})`);
      await p.key('z', { code: 'KeyZ', ctrl: true, focus: '.dc-wb-surface' });
      await savedAll(p, `${tag}: undo`);
      check((await fileItem(p, slug, 'p_ideas', 'st_pair'))?.y === before?.y, `${tag}: Ctrl+Z puts it back`);
      await p.key('Z', { code: 'KeyZ', ctrl: true, shift: true, focus: '.dc-wb-surface' });
      await savedAll(p, `${tag}: redo`);
      check((await fileItem(p, slug, 'p_ideas', 'st_pair'))?.y === moved?.y, `${tag}: Ctrl+Shift+Z moves it again`);
      check(await p.guest('return doc.querySelector(".dc-wb-ctl[aria-label=\\"Undo\\"]")?.disabled === false'), `${tag}: the Undo button is on`);

      // Copy and paste through the clipboard events (our own type and plain text).
      await p.guest(`${ED}.view.setSelection(['st_docs']); return true`);
      const count = (await viewItems(p)).length;
      check(await clip(p, 'copy'), `${tag}: Ctrl+C on a selection copies it`);
      check(await p.guest('return win.__clip.types.includes("application/x-design-chamber-board+json") && win.__clip.getData("text/plain").includes("Docs written")'), `${tag}: the copy carries the board's own type and plain text`);
      check(await clip(p, 'paste'), `${tag}: Ctrl+V pastes`);
      await sleep(200);
      const after = await viewItems(p);
      const pasted = after.find((i) => i.type === 'sticky' && plain(i.text) === 'Docs written before the code' && i.id !== 'st_docs');
      check(after.length === count + 1 && pasted !== undefined, `${tag}: the paste adds a copy with a new id`);
      check(same(await p.guest(`return [...${ED}.view.selection()]`), [pasted?.id]), `${tag}: the pasted copy is selected`);
      await p.guest('win.__clip = new DataTransfer(); win.__clip.setData("text/plain", "First line"); return true');
      await clip(p, 'paste');
      await sleep(200);
      check((await viewItems(p)).some((i) => plain(i.text) === 'First line'), `${tag}: plain text from another app pastes as a sticky`);
      await p.guest('win.__clip = undefined; return true');
      await savedAll(p, `${tag}: the pastes`);

      // A colour change from the formatting row.
      await p.guest(`${ED}.view.setSelection(['st_ship']); return true`);
      await checkSoon(() => p.guest('return doc.querySelector(".dc-wb-format")?.hidden === false'), `${tag}: selecting a sticky shows the formatting row`);
      await p.click('.dc-wb-format button[aria-label^="Colour"]');
      await p.waitFor('return !!doc.querySelector(".dc-wb-swatches")', 'the colour popover');
      await p.click('.dc-wb-swatch-btn[aria-label="Pink"]');
      await savedAll(p, `${tag}: the colour`);
      check((await fileItem(p, slug, 'p_ideas', 'st_ship'))?.color === 'pink', `${tag}: the colour change is in board.json`);
      await p.shot(`${tag}-03-colour`);

      // A page switch and a new page.
      await p.click('.dc-wb-tab', { text: 'Risks' });
      await checkSoon(() => p.guest(`return ${ED}.view.page()?.id === 'p_risks'`), `${tag}: the Risks tab shows the Risks page`);
      check(await p.guest('return !!doc.querySelector(".dc-ask-chip")?.textContent.includes("Risks")'), `${tag}: the ask chip follows the page`);
      await p.shot(`${tag}-04-risks`);
      await p.click('.dc-wb-tab-add');
      await savedAll(p, `${tag}: the new page`);
      check(((await fileBoard(p, slug))?.pages ?? []).some((pg) => pg.title === 'Page 3'), `${tag}: Add page writes "Page 3"`);
      check(await p.guest(`return ${ED}.view.page()?.title === 'Page 3'`), `${tag}: the new page is shown`);
      await p.key('z', { code: 'KeyZ', ctrl: true, focus: '.dc-wb-surface' });
      await savedAll(p, `${tag}: undo the new page`);
      check(!((await fileBoard(p, slug))?.pages ?? []).some((pg) => pg.title === 'Page 3'), `${tag}: Undo takes the new page away again`);
      check(await p.guest(`return ['p_ideas', 'p_risks'].includes(${ED}.view.page()?.id)`), `${tag}: the board shows a page that is still there`);
      await p.close();
    }

    // ------------------------------------------------------------ real input on the field and the controls over the board
    // Presses that start on a control in the board's DOM layer (the text field, its formatting bar, a comment pin) are
    // the control's: no pointer capture by the board, no tool press on the item under it. Real mouse input on the page,
    // real touch input on the rail and the phone. `WB_EDITOR=field` runs this alone.
    if (part('edit') || part('field')) {
      const TABLET = { formFactor: 'tablet', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 0, left: 0 }, keyboard: 0 };
      for (const [surface, width, height, extra, name] of [['page', 1400, 900, {}, 'page-1400'], ['panel', 320, 800, { device: TABLET }, 'rail-320'], ['panel', PHONE.width, PHONE.height, { device: PHONE.device }, 'phone-390']]) {
        const touch = name !== 'page-1400';
        const tag = `${name}-${theme}-wb-editor-field`;
        console.log(tag);
        const p = await open(surface, width, height, theme, tag, extra);
        await p.host(`${ITEM}.comments.put('sprint-retro', { kind: 'item', page: 'p_ideas', id: 'st_pair', rect: { x: 320, y: 130, w: 200, h: 200 }, point: { x: 1, y: 0 }, text: 'Pairing' }, 'Field check'); true`);
        await openBoard(p, 'sprint-retro');
        // The board starts a gesture by taking the pointer: every capture the surface takes is counted.
        await p.guest('win.__caps = 0; const take = win.Element.prototype.setPointerCapture; win.Element.prototype.setPointerCapture = function (id) { if (this.classList.contains("dc-wb-surface")) win.__caps += 1; return take.call(this, id); }; return true');
        const caps = () => p.guest('return win.__caps');
        const touchAt = (type, pts) => p.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((pt, id) => ({ x: pt.x, y: pt.y, id })) });
        const tap = async (pt, holdMs = 0) => {
          await touchAt('touchStart', [pt]);
          if (holdMs > 0) await sleep(holdMs);
          await touchAt('touchEnd', []);
          await sleep(150);
        };
        const pressOn = (pt) => (touch ? tap(pt) : clickPt(p, pt));
        const centreOf = (selector) => p.guest(`const n = doc.querySelector(${JSON.stringify(selector)}); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }`);
        const field = `${ED}.tools.editor.input()`;
        const fieldState = () => p.guest(`const i = ${field}; return i ? { open: true, start: i.selectionStart, end: i.selectionEnd, picked: i.value.slice(i.selectionStart, i.selectionEnd), focused: doc.activeElement === i } : { open: false }`);
        // Where a word of the field is on screen, from the mirror under it (the same lines, the same places).
        const wordAt = (word, offset = 0.5) =>
          p.guest(`const m = doc.querySelector(".dc-wb-editor-mirror"); const w = doc.createTreeWalker(m, 4); for (let t = w.nextNode(); t; t = w.nextNode()) { const at = t.data.indexOf(${JSON.stringify(word)}); if (at < 0) continue; const r = doc.createRange(); r.setStart(t, at); r.setEnd(t, at + ${word.length}); const b = r.getBoundingClientRect(); return { x: b.left + b.width * ${offset}, y: b.top + b.height / 2 }; } return null`);
        const frameOf = (id) => p.guest(`const f = ${ED}.view.itemFrame(${JSON.stringify(id)}); return f ? { x: f.x, y: f.y } : null`);
        const selection = () => p.guest(`return [...${ED}.view.selection()]`);

        // The sticky's field, open with the sticky selected (a press that reached the board would change both).
        await p.guest(`${ED}.view.setSelection(["st_docs"]); ${ED}.tools.editor.open({ kind: "item", id: "st_docs" }); return true`);
        await checkSoon(async () => (await fieldState()).focused, `${tag}: the field opens with the keyboard`);
        await sleep(450);
        const frame0 = await frameOf('st_docs');
        const sel0 = await selection();

        // (a) A drag inside the field selects words (a finger: does nothing to the board); the sticky stays put.
        // Mutation: drop the onBoard check in pointerdown: the press moves the sticky and the field selects nothing.
        const from = await wordAt('Docs', 0.05);
        if (touch) {
          await touchAt('touchStart', [from]);
          for (let i = 1; i <= 6; i += 1) await touchAt('touchMove', [{ x: from.x + i * 10, y: from.y }]);
          await touchAt('touchEnd', []);
          await sleep(150);
        } else await drag(p, from, { x: from.x + 60, y: from.y }, 6);
        const afterDrag = await fieldState();
        check(same(await frameOf('st_docs'), frame0), `${tag}: a ${touch ? 'finger' : 'mouse'} drag inside the field leaves the sticky where it is (${JSON.stringify(frame0)})`);
        check(afterDrag.open && (touch || afterDrag.start !== afterDrag.end), `${tag}: the field stays open${touch ? '' : ' and the drag selects words'} (${JSON.stringify(afterDrag)})`);
        check((await caps()) === 0, `${tag}: the board took no pointer for the drag`);

        // (b) The first four letters selected, Bold pressed: they are bold, and the board's selection is as it was.
        await p.guest(`const i = ${field}; i.focus(); i.setSelectionRange(0, 4); return true`);
        // Mutation: drop the onBoard check: the board captures the press, the click never reaches Bold.
        await pressOn(await centreOf('.dc-wb-editor-btn[aria-label="Bold"]'));
        await checkSoon(() => p.guest('return !!doc.querySelector(".dc-wb-editor-mirror .dc-m-b")'), `${tag}: ${touch ? 'a tap' : 'a click'} on Bold makes the selected letters bold`);
        check(same(await selection(), sel0), `${tag}: and the board's selection is unchanged (${JSON.stringify(await selection())})`);
        check((await fieldState()).open && (await caps()) === 0, `${tag}: the field is still open, and the board took no pointer`);
        await p.shot(`${tag}-01-bold`);

        if (!touch) {
          // (c) A double click on a word selects it; the field stays open.
          // Mutation: drop the onBoard check in dblclick: the board's double click reopens the field and the word is lost.
          const word = await wordAt('written');
          await moveTo(p, word.x, word.y, 0, 0);
          for (const clickCount of [1, 2]) {
            await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: word.x, y: word.y, button: 'left', buttons: 1, clickCount });
            await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: word.x, y: word.y, button: 'left', buttons: 0, clickCount });
          }
          await sleep(200);
          const picked = await fieldState();
          check(picked.open && picked.picked === 'written', `${tag}: a double click selects the word and the field stays open (${JSON.stringify(picked)})`);
          await p.shot(`${tag}-02-word`);
          // A right click in the field leaves the browser its own menu (spelling, paste): nothing prevents it, no board menu.
          // Mutation: drop the onBoard check in contextmenu: the board prevents the browser's menu.
          await p.guest('win.__menu = null; win.addEventListener("contextmenu", (e) => { win.__menu = e.defaultPrevented; }, { once: true }); return true');
          await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: word.x, y: word.y, button: 'right', buttons: 2, clickCount: 1 });
          await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: word.x, y: word.y, button: 'right', buttons: 0, clickCount: 1 });
          await sleep(150);
          check((await p.guest('return win.__menu')) === false && !(await p.guest('return !!doc.querySelector(".dc-popup[role=menu]")')), `${tag}: a right click in the field leaves the browser's own menu`);
        } else {
          // (c, touch) A long press in the field is the field's (the browser's own menu), never the board's.
          // Mutation: drop the onBoard check: the board's long press cancels the field's press and takes the pointer.
          await tap(await wordAt('written'), 700);
          check((await fieldState()).open && (await caps()) === 0 && !(await p.guest('return !!doc.querySelector(".dc-popup[role=menu]")')), `${tag}: a long press in the field opens no board menu and takes no pointer`);
        }

        // (e) A long text in a shape: the wheel scrolls the field, the camera stays; Ctrl+wheel (a pinch) zooms the
        // board, not the page; over the bar, which can't scroll, the wheel pans the board.
        await p.guest(`${ED}.tools.editor.close(); ${ED}.doc.apply([{ op: "set", id: "sh_next", props: { text: Array.from({ length: 24 }, (_, i) => "Line " + (i + 1) + " of the plan").join("\\n") } }], "Edit text"); ${ED}.tools.editor.open({ kind: "item", id: "sh_next" }, { caret: 0 }); return true`);
        await checkSoon(async () => (await fieldState()).focused, `${tag}: the shape's field opens`);
        await sleep(450);
        const over = await p.guest(`const i = ${field}; return { sh: i.scrollHeight, ch: i.clientHeight }`);
        check(over.sh > over.ch + 8, `${tag}: the shape's text runs past its field (${JSON.stringify(over)})`);
        const cam0 = await p.guest(`return ${ED}.view.camera()`);
        const mid = await centreOf('.dc-wb-editor-input');
        const wheel = (pt, deltaY, modifiers = 0) => p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: pt.x, y: pt.y, deltaX: 0, deltaY, modifiers });
        // Mutation: drop the wheelInside check: the wheel pans the board and the field does not scroll.
        await wheel(mid, 60);
        await sleep(250);
        const scrolled = await p.guest(`const i = ${field}; return { top: i.scrollTop, mirror: doc.querySelector(".dc-wb-editor-mirror").style.transform }`);
        check(scrolled.top > 0 && scrolled.mirror.includes(`${-scrolled.top}px`), `${tag}: the wheel scrolls the field, and its words with it (${JSON.stringify(scrolled)})`);
        check(same(await p.guest(`return ${ED}.view.camera()`), cam0), `${tag}: and leaves the board's camera`);
        await p.shot(`${tag}-03-scrolled`);
        // Scrolled to its foot (and back to its top), the field keeps the wheel: it never carries on into a board pan.
        // Mutation: let the wheel through once the field is at its end: the board pans under the words.
        for (let i = 0; i < 12; i += 1) await wheel(mid, 400);
        await sleep(250);
        const foot = await p.guest(`const i = ${field}; return { top: i.scrollTop, max: i.scrollHeight - i.clientHeight, page: doc.scrollingElement.scrollTop }`);
        await wheel(mid, 200);
        await wheel(mid, 200);
        await sleep(250);
        const pastFoot = await p.guest(`const i = ${field}; return { top: i.scrollTop, page: doc.scrollingElement.scrollTop, cam: ${ED}.view.camera() }`);
        check(Math.abs(foot.top - foot.max) <= 1 && pastFoot.top === foot.top && pastFoot.page === 0 && same(pastFoot.cam, cam0), `${tag}: at the field's foot the wheel goes no further: the board stays (${JSON.stringify({ foot, pastFoot })})`);
        for (let i = 0; i < 14; i += 1) await wheel(mid, -400);
        await sleep(250);
        const pastTop = await p.guest(`const i = ${field}; return { top: i.scrollTop, cam: ${ED}.view.camera() }`);
        check(pastTop.top === 0 && same(pastTop.cam, cam0), `${tag}: and past its top too (${JSON.stringify(pastTop)})`);
        await wheel(mid, 60);
        await sleep(200);
        await wheel(mid, -100, 2);
        await sleep(250);
        const zoomed = await p.guest(`return ${ED}.view.camera()`);
        check(zoomed.scale > cam0.scale, `${tag}: Ctrl+wheel in the field zooms the board (${cam0.scale} to ${zoomed.scale})`);
        const bar = await centreOf('.dc-wb-editor-btn[aria-label="Italic"]');
        await wheel(bar, 80);
        await sleep(250);
        check(!same(await p.guest(`return ${ED}.view.camera()`), zoomed), `${tag}: over the bar the wheel pans the board`);
        await p.guest(`${ED}.tools.editor.close("cancel"); return true`);
        await sleep(200);

        // (f) A press on a comment pin, the notices band and the ask bar starts no board gesture.
        await p.guest(`${ED}.view.setSelection(["st_ship"]); return true`);
        const capsBefore = await caps();
        const pin = await centreOf('.dc-wb-pin');
        check(pin !== null, `${tag}: a comment pin is on the board`);
        if (pin !== null) await pressOn(pin);
        check((await caps()) === capsBefore, `${tag}: a press on a pin takes no board pointer`);
        // Where the camera leaves the pin on screen (and always on the phone, which opens the whole Comments sheet), the
        // press opened its comment: shut it, or it covers the notice and the Ask button.
        await p.guest('for (const b of doc.querySelectorAll(".dc-sheet [aria-label^=Close], .dc-wb-comments-card [aria-label^=Close]")) b.click(); return true');
        await checkSoon(() => p.guest('return !doc.querySelector(".dc-sheet, .dc-wb-comments-card")'), `${tag}: the comment is shut again`);
        await p.guest(`${ED}.view.setSelection(["st_ship"]); return true`);
        const file = await fileBoard(p, 'sprint-retro');
        file.pages.find((pg) => pg.id === 'p_ideas').items.push({ id: 'st_agentf', type: 'sticky', x: 80, y: 420, w: 200, h: 200, text: 'Agent: field check', color: 'purple' });
        await p.host(`${ITEM}.agentWrite("sprint-retro", ${JSON.stringify(JSON.stringify(file))}); true`);
        await checkSoon(() => p.guest('return !!doc.querySelector(".dc-wb-notice .dc-wb-notice-text")'), `${tag}: the agent's notice`);
        await pressOn(await centreOf('.dc-wb-notice .dc-wb-notice-text'));
        check((await caps()) === capsBefore && same(await selection(), ['st_ship']), `${tag}: a press on the notices band takes no board pointer and keeps the selection`);
        await p.openAsk();
        await sleep(300);
        const ask = await centreOf('.dc-ask-input');
        if (ask !== null) {
          await pressOn(ask);
          check((await caps()) === capsBefore && same(await selection(), ['st_ship']), `${tag}: a press on the ask bar takes no board pointer and keeps the selection`);
        }
        await p.close();
      }
    }

    // ------------------------------------------------------------ agent
    if (part('agent')) {
      const tag = `page-1400-${theme}-wb-editor-agent`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'sprint-retro');
      const slug = 'sprint-retro';
      const boxBefore = await boxOf(p);
      const camBefore = await p.guest(`return ${ED}.view.camera()`);
      // The user changes a sticky's text; the agent changes the same sticky and adds two more before it is saved.
      await p.guest(`${ED}.doc.apply([{ op: 'set', id: 'st_pair', props: { text: 'Pairing on every hard bug' } }], 'Edit text'); return true`);
      const file = await fileBoard(p, slug);
      const ideas = file.pages.find((pg) => pg.id === 'p_ideas');
      ideas.items.find((i) => i.id === 'st_pair').text = 'Pairing, twice a week';
      ideas.items.push({ id: 'st_agent1', type: 'sticky', x: 80, y: 420, w: 200, h: 200, text: 'Agent: retro actions', color: 'purple' });
      ideas.items.push({ id: 'st_agent2', type: 'sticky', x: 320, y: 420, w: 200, h: 200, text: 'Agent: owners', color: 'purple' });
      await p.host(`${ITEM}.agentWrite(${JSON.stringify(slug)}, ${JSON.stringify(JSON.stringify(file, null, 2))}); true`);
      await p.waitFor('return [...doc.querySelectorAll(".dc-wb-notice")].some((n) => /agent/i.test(n.textContent))', 'the agent notice', 15000);
      await sleep(400);
      check(same(await boxOf(p), boxBefore), `${tag}: the notice slides in without moving the board`);
      check(same(await p.guest(`return ${ED}.view.camera()`), camBefore), `${tag}: the board's camera stays where it was`);
      check(await p.guest(`return ${ED}.view.page().items.some((i) => i.id === 'st_agent1')`), `${tag}: the agent's new stickies are on the board`);
      await p.shot(`${tag}-01-notice`);
      // Show brings the changed items between the bars, none of them under one or under the notice.
      await p.guest('[...doc.querySelectorAll(".dc-wb-notice button")].find((n) => n.textContent.trim() === "Show")?.click(); return true');
      await sleep(600);
      const room = await p.guest(`const v = ${ED}.view; const board = v.element.getBoundingClientRect(); const rects = (s) => [...doc.querySelectorAll(s)].map((n) => n.getBoundingClientRect()).filter((r) => r.height > 0); const boxes = v.selection().map((id) => v.itemFrame(id)).filter(Boolean).map((f) => [v.toScreen({ x: f.x, y: f.y }).y + board.top, v.toScreen({ x: f.x, y: f.y + f.h }).y + board.top]); return { count: boxes.length, top: Math.min(...boxes.map((b) => b[0])), bottom: Math.max(...boxes.map((b) => b[1])), freeTop: Math.max(...rects('.dc-wb-top, .dc-wb-notices').map((r) => r.bottom)), freeBottom: Math.min(...rects('.dc-wb-bottom').map((r) => r.top)) }`);
      check(room.count > 0 && room.top >= room.freeTop && room.bottom <= room.freeBottom, `${tag}: Show fits what changed clear of the bars and the notice (${JSON.stringify(room)})`);
      await p.shot(`${tag}-01b-shown`);
      const clashes = await p.guest('return [...doc.querySelectorAll(".dc-wb-clash")].length');
      if (clashes === 0) await p.guest('doc.querySelector(".dc-wb-clash-toggle")?.click(); return true');
      await sleep(200);
      // Use mine on the clash puts the user's text back.
      const useMine = await p.guest('const b = [...doc.querySelectorAll(".dc-wb-notice button")].find((n) => /use mine/i.test(n.textContent)); if (b) b.click(); return !!b');
      check(useMine, `${tag}: the clash offers Use mine`);
      await sleep(300);
      check(await p.guest(`const t = ${ED}.view.item('st_pair')?.text; return JSON.stringify(t).includes('every hard bug')`), `${tag}: Use mine puts the user's text back`);
      await savedAll(p, `${tag}: Use mine`);
      check(JSON.stringify((await fileItem(p, slug, 'p_ideas', 'st_pair'))?.text).includes('every hard bug'), `${tag}: Use mine is saved`);
      // Undo the agent's change, one item of it.
      const noticeId = await p.guest(`return ${ED}.doc.state().notices.find((n) => n.kind === 'agent-change')?.id ?? null`);
      check(noticeId !== null, `${tag}: the agent's notice is still up after Use mine`);
      if (noticeId !== null) {
        const outcome = await p.guest(`return ${ED}.doc.undoAgentChange(${JSON.stringify(noticeId)}, ['st_agent2'])`);
        check(outcome.ok === true, `${tag}: undo of one item of the agent's change is taken`);
        await sleep(200);
        check(await p.guest(`return !${ED}.view.page().items.some((i) => i.id === 'st_agent2') && ${ED}.view.page().items.some((i) => i.id === 'st_agent1')`), `${tag}: only that item's change is taken back`);
      }
      // The notice's own Undo takes back the rest.
      const undoBtn = await p.guest('const b = [...doc.querySelectorAll(".dc-wb-notice button")].find((n) => n.textContent.trim() === "Undo"); if (b) b.click(); return !!b');
      check(undoBtn, `${tag}: the notice offers Undo`);
      await sleep(300);
      check(await p.guest(`return !${ED}.view.page().items.some((i) => i.id === 'st_agent1')`), `${tag}: Undo takes the agent's change back item by item`);
      await savedAll(p, `${tag}: undo agent change`);
      await p.shot(`${tag}-02-undone`);
      // The agent removes the page on show: the notice names that page (not one that is left) and has no Show.
      await p.guest('for (const b of doc.querySelectorAll(".dc-wb-notice-close")) b.click(); return true');
      const shownPage = await p.guest(`return ${ED}.view.page().id`);
      const without = await fileBoard(p, 'sprint-retro');
      const goneTitle = without.pages.find((pg) => pg.id === shownPage).title;
      without.pages = without.pages.filter((pg) => pg.id !== shownPage);
      await p.host(`${ITEM}.agentWrite("sprint-retro", ${JSON.stringify(JSON.stringify(without, null, 2))}); true`);
      await checkSoon(() => p.guest(`return [...doc.querySelectorAll(".dc-wb-notice")].some((n) => n.textContent.includes(${JSON.stringify(`The agent removed the page ${goneTitle}`)}))`), `${tag}: the notice says the agent removed the page ${goneTitle}`);
      const gone = await p.guest('const n = [...doc.querySelectorAll(".dc-wb-notice")].find((x) => x.textContent.includes("removed the page")); return [...n.querySelectorAll("button")].map((b) => b.textContent.trim()).filter(Boolean)');
      check(!gone.includes('Show'), `${tag}: with nothing left there to show, no Show (${gone.join(', ')})`);
      check(await p.guest(`return ${ED}.view.page()?.id !== ${JSON.stringify(shownPage)} && !!${ED}.view.page()`), `${tag}: the board shows a page that is left`);
      await p.shot(`${tag}-03-page-removed`);
      await p.close();
    }

    // ------------------------------------------------------------ removed while typing
    if (part('removed')) {
      const tag = `page-1400-${theme}-wb-editor-removed`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      const slug = 'sprint-retro';
      await openBoard(p, slug);
      await center(p, 660, 230, 1);
      // The user types in a sticky; the agent removes it before the words are saved.
      await p.guest(`${ED}.view.setSelection(['st_docs']); return true`);
      await p.key('Enter', { focus: '.dc-wb-surface' });
      await checkSoon(() => p.guest(`return ${ED}.tools.editor.isOpen()`), `${tag}: Enter opens the sticky for typing`);
      await p.guest(`const i = ${ED}.tools.editor.input(); i.select(); return true`);
      await typeText(p, 'Typed while the agent worked');
      const file = await fileBoard(p, slug);
      const ideas = file.pages.find((pg) => pg.id === 'p_ideas');
      ideas.items = ideas.items.filter((i) => i.id !== 'st_docs');
      await p.host(`${ITEM}.agentWrite(${JSON.stringify(slug)}, ${JSON.stringify(JSON.stringify(file, null, 2))}); true`);
      await checkSoon(() => p.guest('return [...doc.querySelectorAll(".dc-wb-notice")].some((n) => n.textContent.includes("The agent removed the sticky note you were editing."))'), `${tag}: the notice names the sticky note in a sentence`);
      check(!(await p.guest(`return ${ED}.tools.editor.isOpen()`)), `${tag}: the field closed with its item`);
      await p.shot(`${tag}-01-notice`);
      const put = await p.guest('const b = [...doc.querySelectorAll(".dc-wb-notice button")].find((n) => n.textContent.trim() === "Put back"); if (b) b.click(); return !!b');
      check(put, `${tag}: the notice offers Put it back`);
      await checkSoon(() => p.guest(`return JSON.stringify(${ED}.view.item('st_docs')?.text ?? null).includes('Typed while the agent worked')`), `${tag}: Put it back returns the sticky with the typed words`);
      await p.landed(); // a notice that goes closes first
      check(await p.guest('return ![...doc.querySelectorAll(".dc-wb-notice")].some((n) => n.textContent.includes("you were editing"))'), `${tag}: the notice goes once it is back`);
      check(same(await p.guest(`return [...${ED}.view.selection()]`), ['st_docs']), `${tag}: the sticky is selected`);
      await savedAll(p, `${tag}: put back`);
      check(JSON.stringify((await fileItem(p, slug, 'p_ideas', 'st_docs'))?.text ?? null).includes('Typed while the agent worked'), `${tag}: it is saved with the words`);
      await p.shot(`${tag}-02-put-back`);
      await p.key('z', { code: 'KeyZ', ctrl: true, focus: '.dc-wb-surface' });
      await savedAll(p, `${tag}: undo`);
      check((await fileItem(p, slug, 'p_ideas', 'st_docs')) === null, `${tag}: one Ctrl+Z takes the put-back sticky and its words away together`);

      // The user types in a sticky, then the agent removes it (`edit`): the notice comes up.
      const typeThenRemove = async (id, words, edit, what) => {
        await p.guest(`${ED}.view.setSelection([${JSON.stringify(id)}]); return true`);
        await p.key('Enter', { focus: '.dc-wb-surface' });
        await checkSoon(() => p.guest(`return ${ED}.tools.editor.isOpen()`), `${tag}: ${what}: Enter opens the sticky for typing`);
        await p.guest(`const i = ${ED}.tools.editor.input(); i.select(); return true`);
        await typeText(p, words);
        const next = await fileBoard(p, slug);
        edit(next);
        await p.host(`${ITEM}.agentWrite(${JSON.stringify(slug)}, ${JSON.stringify(JSON.stringify(next, null, 2))}); true`);
        await checkSoon(() => p.guest('return [...doc.querySelectorAll(".dc-wb-notice")].some((n) => n.textContent.includes("you were editing"))'), `${tag}: ${what}: the notice says the sticky was removed`);
      };
      const putBackButton = 'const n = [...doc.querySelectorAll(".dc-wb-notice")].find((x) => x.textContent.includes("you were editing")); const b = n ? [...n.querySelectorAll("button")].find((x) => x.textContent.trim() === "Put back") : null; if (b) b.click(); return !!b';
      const noticeSays = (text) => p.guest(`return [...doc.querySelectorAll(".dc-wb-notice")].some((n) => n.textContent.includes(${JSON.stringify(text)}))`);
      const itemWith = (words) => p.guest(`return (${ED}.view.page()?.items ?? []).filter((i) => JSON.stringify(i.text ?? null).includes(${JSON.stringify(words)})).map((i) => i.id)`);

      // (b) The agent adds an item with the same id again: Put it back adds a copy and leaves the agent's words alone.
      await typeThenRemove('st_pair', 'My pairing words', (f) => {
        const pg = f.pages.find((each) => each.id === 'p_ideas');
        pg.items = pg.items.filter((i) => i.id !== 'st_pair');
      }, 're-added');
      const again = await fileBoard(p, slug);
      again.pages.find((each) => each.id === 'p_ideas').items.push({ id: 'st_pair', type: 'sticky', x: 320, y: 420, w: 200, h: 200, text: 'Agent re-added', color: 'purple' });
      await p.host(`${ITEM}.agentWrite(${JSON.stringify(slug)}, ${JSON.stringify(JSON.stringify(again, null, 2))}); true`);
      await checkSoon(() => p.guest(`return JSON.stringify(${ED}.view.item('st_pair')?.text ?? null).includes('Agent re-added')`), `${tag}: re-added: the agent's st_pair is on the board`);
      check(await p.guest(putBackButton), `${tag}: re-added: Put it back is offered`);
      await checkSoon(async () => (await itemWith('My pairing words')).some((id) => id !== 'st_pair'), `${tag}: re-added: the typed words land on a copy under a new id`);
      check(await p.guest(`return JSON.stringify(${ED}.view.item('st_pair')?.text ?? null).includes('Agent re-added')`), `${tag}: re-added: the agent's words are untouched`);
      check(await noticeSays('The agent has added its own sticky note in its place, so yours is back as a copy.'), `${tag}: re-added: the notices say it is back as a copy`);
      await savedAll(p, `${tag}: re-added put back`);
      check(JSON.stringify((await fileItem(p, slug, 'p_ideas', 'st_pair'))?.text ?? null).includes('Agent re-added'), `${tag}: re-added: the file keeps the agent's words`);
      await p.shot(`${tag}-03-copy`);

      // (a) The agent deletes the page: Put it back puts the sticky, with the words, on the page on show.
      await typeThenRemove('st_ship', 'Shipped and typed', (f) => {
        f.pages = f.pages.filter((each) => each.id !== 'p_ideas');
      }, 'page gone');
      check(await p.guest(putBackButton), `${tag}: page gone: Put it back is offered`);
      await checkSoon(async () => (await itemWith('Shipped and typed')).includes('st_ship'), `${tag}: page gone: the sticky lands on the page on show with the typed words`);
      check(await p.guest(`return ${ED}.view.page()?.id`) === 'p_risks', `${tag}: page gone: it is on Risks`);
      check(await noticeSays('Its page is gone, so the sticky note is back on Risks.'), `${tag}: page gone: the notices say where it went`);
      await p.landed(); // a notice that goes closes first
      check(!(await noticeSays('you were editing')), `${tag}: page gone: the removed notice goes once it is back`);
      await savedAll(p, `${tag}: page gone put back`);
      check(JSON.stringify((await fileItem(p, slug, 'p_risks', 'st_ship'))?.text ?? null).includes('Shipped and typed'), `${tag}: page gone: it is saved on Risks with the words`);
      await p.shot(`${tag}-04-page-gone`);
      await p.close();

      // ---- the notice with the typed words never leaves on its own (a fresh board)
      const q = await open('page', 1400, 900, theme, `${tag}-kept`);
      await openBoard(q, slug);
      await center(q, 660, 230, 1);
      // Waiting items: a notice each, or a row each in the one notice they fold into once two or more wait.
      const removedCount = () => q.guest('return doc.querySelectorAll(".dc-wb-notice[data-kind=\\"removed-editing\\"]").length + doc.querySelectorAll(".dc-wb-notice[data-kind=\\"removed-editing-all\\"] .dc-wb-clash").length');
      const removedNotices = () => q.guest('return doc.querySelectorAll(".dc-wb-notice[data-kind^=\\"removed-editing\\"]").length');
      const focusOnBoard = () => q.guest('return doc.activeElement?.classList.contains("dc-wb-surface") ?? false');
      const sentences = () => q.guest('return [...doc.querySelectorAll(".dc-wb-notice[data-kind=\\"info\\"]")].map((n) => n.querySelector(".dc-wb-notice-text")?.textContent ?? "")');
      // The agent's own notices and passing sentences are closed so the band shows the ones under test (it shows 3).
      const closeOthers = async () => {
        await q.guest('for (const b of doc.querySelectorAll(".dc-wb-notice .dc-wb-notice-close")) b.click(); return true');
        await sleep(150);
      };
      const press = async (label) => {
        // Focused first, as a keyboard press would leave it: the board gets the keyboard back after (KI-100).
        const ok = await q.guest(`const b = [...doc.querySelectorAll(".dc-wb-notice[data-kind^=\\"removed-editing\\"] button")].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); if (b) { b.focus(); b.click(); } return !!b`);
        await sleep(200);
        return ok;
      };
      const agentWrite = async (edit) => {
        const next = await fileBoard(q, slug);
        edit(next);
        await q.host(`${ITEM}.agentWrite(${JSON.stringify(slug)}, ${JSON.stringify(JSON.stringify(next))}); true`);
      };
      const typeIn = async (id, words) => {
        await q.guest(`${ED}.view.setSelection([${JSON.stringify(id)}]); return true`);
        await q.key('Enter', { focus: '.dc-wb-surface' });
        await checkSoon(() => q.guest(`return ${ED}.tools.editor.isOpen()`), `${tag}: kept: ${id} opens for typing`);
        await q.guest(`const i = ${ED}.tools.editor.input(); i.select(); return true`);
        await typeText(q, words);
      };
      const boardHas = (words) => q.guest(`return ${ED}.doc.state().board.pages.some((pg) => pg.items.some((i) => JSON.stringify(i).includes(${JSON.stringify(words)})))`);
      const sayOne = async () => {
        // A passing sentence of the editor's own: Enter with the Comment tool and nothing selected.
        await q.guest(`${ED}.view.setSelection([]); ${ED}.tools.setTool('comment'); return true`);
        await q.key('Enter', { focus: '.dc-wb-surface' });
        await q.guest(`${ED}.tools.setTool('select'); return true`);
        await sleep(80);
      };

      // Three items removed while typed in, with sentences in between: three notices, all three come back.
      const three = [['st_docs', 'WORDS_A'], ['st_pair', 'WORDS_B'], ['st_ship', 'WORDS_C']];
      for (const [id, words] of three) {
        await typeIn(id, words);
        await agentWrite((f) => {
          const pg = f.pages.find((each) => each.id === 'p_ideas');
          pg.items = pg.items.filter((i) => i.id !== id);
        });
        await checkSoon(async () => !(await q.guest(`return ${ED}.tools.editor.isOpen()`)), `${tag}: kept: the field of ${id} closed with it`);
        await sayOne();
        await sayOne();
        await sayOne();
        await closeOthers();
      }
      check((await removedCount()) === 3 && (await removedNotices()) === 1, `${tag}: kept: three removed items wait in one notice with a row each, sentences in between (${await removedCount()} in ${await removedNotices()})`);
      check(await q.guest('return !doc.querySelector(".dc-wb-notice[data-kind^=\\"removed-editing\\"] .dc-wb-notice-close")'), `${tag}: kept: a notice that holds typed words has no ×`);
      const groupButtons = await q.guest('return [...doc.querySelectorAll(".dc-wb-notice[data-kind=\\"removed-editing-all\\"] .dc-wb-notice-actions button")].map((b) => b.textContent.trim())');
      check(groupButtons.includes('Put all back') && groupButtons.includes('Discard all'), `${tag}: kept: Put all back and Discard all (${groupButtons.join(', ')})`);
      const rows = await q.guest('return [...doc.querySelectorAll(".dc-wb-notice[data-kind=\\"removed-editing-all\\"] .dc-wb-clash")].map((r) => [r.querySelector(".dc-wb-clash-label").textContent, [...r.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))])');
      check(rows.length === 3 && rows.every(([label]) => /^Sticky note “WORDS_[ABC]”$/.test(label)), `${tag}: kept: each row names the item and the words typed (${rows.map(([l]) => l).join(' | ')})`);
      check(rows.every(([label, names]) => names.length === 2 && names.every((name) => name.toLowerCase().endsWith(label.toLowerCase()))), `${tag}: kept: each row's buttons say which item they act on`);
      await q.shot(`${tag}-05-three-notices`);
      // One row's own Put back.
      check(await q.guest('const r = [...doc.querySelectorAll(".dc-wb-notice[data-kind=\\"removed-editing-all\\"] .dc-wb-clash")].find((x) => x.textContent.includes("WORDS_A")); const b = r?.querySelector("button"); if (b) { b.focus(); b.click(); } return !!b'), `${tag}: kept: a row has its own Put back`);
      await checkSoon(async () => (await boardHas('WORDS_A')) && (await removedCount()) === 2, `${tag}: kept: that one comes back alone`);
      check(await focusOnBoard(), `${tag}: kept: the keyboard is back on the board after a row's Put back`);
      check(await press('Put all back'), `${tag}: kept: Put all back`);
      await checkSoon(async () => (await boardHas('WORDS_B')) && (await boardHas('WORDS_C')) && (await removedCount()) === 0, `${tag}: kept: the rest come back with their words`);
      check(await focusOnBoard(), `${tag}: kept: the keyboard is back on the board after Put all back (KI-100)`);
      check((await sentences()).some((text) => text === 'Put 2 items back with what you typed.'), `${tag}: kept: it says how many went back`);
      await closeOthers();

      // Discard what I typed on one, and Discard all on two: the words go, and the keyboard is back on the board.
      await typeIn('sh_demo', 'WORDS_GONE1');
      await agentWrite((f) => {
        const pg = f.pages.find((each) => each.id === 'p_ideas');
        pg.items = pg.items.filter((i) => i.id !== 'sh_demo');
      });
      await checkSoon(async () => (await removedCount()) === 1 && (await removedNotices()) === 1, `${tag}: discard: one notice`);
      check(await q.guest('const b = [...doc.querySelectorAll(".dc-wb-notice[data-kind=\\"removed-editing\\"] button")].find((x) => x.textContent.trim() === "Put back"); return b?.getAttribute("aria-label") ?? ""') === 'Put back shape “WORDS_GONE1”', `${tag}: discard: the button says which item`);
      check(await q.guest('return doc.querySelector(".dc-wb-notice[data-kind=\\"removed-editing\\"] .dc-wb-notice-detail")?.textContent ?? ""') === 'What you typed is kept: “WORDS_GONE1”', `${tag}: discard: the notice shows the words typed`);
      check(await press('Discard'), `${tag}: discard: Discard`);
      check((await removedCount()) === 0 && !(await boardHas('WORDS_GONE1')), `${tag}: discard: the words go`);
      check(await focusOnBoard(), `${tag}: discard: the keyboard is back on the board (KI-100)`);
      for (const [id, words] of [['sh_next', 'WORDS_GONE2'], ['tx_title', 'WORDS_GONE3']]) {
        await typeIn(id, words);
        await agentWrite((f) => {
          const pg = f.pages.find((each) => each.id === 'p_ideas');
          pg.items = pg.items.filter((i) => i.id !== id);
        });
        await checkSoon(async () => !(await q.guest(`return ${ED}.tools.editor.isOpen()`)), `${tag}: discard: the field of ${id} closed with it`);
      }
      await checkSoon(async () => (await removedCount()) === 2, `${tag}: discard: two wait`);
      check(await press('Discard all'), `${tag}: discard: Discard all`);
      check((await removedCount()) === 0 && (await removedNotices()) === 0, `${tag}: discard: every waiting notice goes`);
      check(await focusOnBoard(), `${tag}: discard: the keyboard is back on the board after Discard all`);
      await closeOthers();

      // A mind map topic removed while it is typed in (the map stays): its words wait in a notice too.
      await q.click('.dc-wb-tab', { text: 'Risks' });
      await checkSoon(() => q.guest(`return ${ED}.view.page()?.id === 'p_risks'`), `${tag}: topic: the Risks page`);
      await q.guest(`${ED}.tools.mindmap.editTopic('map_launch', 't_price'); return true`);
      await checkSoon(() => q.guest(`return ${ED}.tools.editor.isOpen()`), `${tag}: topic: the topic opens for typing`);
      await q.guest(`const i = ${ED}.tools.editor.input(); i.select(); return true`);
      await typeText(q, 'TOPIC_WORDS');
      await agentWrite((f) => {
        const map = f.pages.find((each) => each.id === 'p_risks').items.find((i) => i.id === 'map_launch');
        map.root.children = map.root.children.filter((c) => c.id !== 't_price');
      });
      await checkSoon(() => q.guest(`return !JSON.stringify(${ED}.view.item('map_launch')?.root ?? null).includes('"t_price"')`), `${tag}: topic: the agent's map has no such topic`);
      await q.guest(`${ED}.tools.editor.close(); return true`);
      await closeOthers();
      await checkSoon(() => q.guest('return [...doc.querySelectorAll(".dc-wb-notice[data-kind=\\"removed-editing\\"]")].some((n) => n.textContent.includes("The agent removed the topic you were editing."))'), `${tag}: topic: the notice names the topic and keeps the words`);
      await q.shot(`${tag}-06-topic-notice`);
      check(await press('Put back'), `${tag}: topic: Put it back is offered`);
      await checkSoon(() => q.guest(`const m = ${ED}.view.item('map_launch'); return (m?.root?.children ?? []).some((c) => JSON.stringify(c.text ?? null).includes('TOPIC_WORDS'))`), `${tag}: topic: the topic is back on the map with the typed words`);
      check((await removedCount()) === 0, `${tag}: topic: the notice goes once it is back`);
      await q.key('z', { code: 'KeyZ', ctrl: true, focus: '.dc-wb-surface' });
      await checkSoon(async () => !(await boardHas('TOPIC_WORDS')), `${tag}: topic: one Ctrl+Z takes it away again`);
      // While the agent works, an unsaved change of the user's wins over the agent's (watch the agent build): save it first.
      await savedAll(q, `${tag}: before the map goes`);
      // The topic, then its whole map, removed while the field stays open: Put it back lands the map with the words.
      await q.guest(`${ED}.tools.mindmap.editTopic('map_launch', 't_mkt'); return true`);
      await checkSoon(() => q.guest(`return ${ED}.tools.editor.isOpen()`), `${tag}: map: the topic opens for typing`);
      await q.guest(`const i = ${ED}.tools.editor.input(); i.select(); return true`);
      await typeText(q, 'MAP_WORDS');
      await agentWrite((f) => {
        const map = f.pages.find((each) => each.id === 'p_risks').items.find((i) => i.id === 'map_launch');
        map.root.children = map.root.children.filter((c) => c.id !== 't_mkt');
      });
      await checkSoon(() => q.guest(`return !JSON.stringify(${ED}.view.item('map_launch')?.root ?? null).includes('"t_mkt"')`), `${tag}: map: first the topic goes`);
      await agentWrite((f) => {
        const pg = f.pages.find((each) => each.id === 'p_risks');
        pg.items = pg.items.filter((i) => i.id !== 'map_launch');
      });
      await checkSoon(async () => (await removedCount()) === 1 && !(await q.guest(`return ${ED}.tools.editor.isOpen()`)), `${tag}: map: then the map, and its notice waits`);
      await closeOthers();
      check(await press('Put back'), `${tag}: map: Put it back is offered`);
      await checkSoon(() => q.guest(`const m = ${ED}.view.item('map_launch'); return !!m && JSON.stringify(m.root).includes('MAP_WORDS')`), `${tag}: map: the map is back with the words typed in its removed topic`);
      await q.click('.dc-wb-tab', { text: 'Ideas' });
      await checkSoon(() => q.guest(`return ${ED}.view.page()?.id === 'p_ideas'`), `${tag}: back on Ideas`);
      await savedAll(q, `${tag}: before the full board`);

      // A full board: Put it back fails again and again, the notice and its button stay, and it lands once there is room.
      const topicsIn = (root) => (root && typeof root === 'object' ? 1 + (root.children ?? []).reduce((sum, child) => sum + topicsIn(child), 0) : 0);
      await typeIn('st_docs', 'WORDS_CAP');
      await agentWrite((f) => {
        const pg = f.pages.find((each) => each.id === 'p_ideas');
        pg.items = pg.items.filter((i) => i.id !== 'st_docs');
        const count = f.pages.reduce((sum, each) => sum + each.items.reduce((c, i) => c + 1 + (i.type === 'mindmap' ? topicsIn(i.root) : 0), 0), 0);
        const risks = f.pages.find((each) => each.id === 'p_risks');
        for (let k = 0; k < 3000 - count; k += 1) risks.items.push({ id: `f_${k}`, type: 'sticky', x: 3000 + (k % 60) * 30, y: 3000 + Math.floor(k / 60) * 30, w: 20, h: 20, text: '' });
      });
      await checkSoon(async () => (await removedCount()) === 1, `${tag}: full: the notice is up`, 20000);
      await closeOthers();
      for (let n = 1; n <= 3; n += 1) {
        check(await press('Put back'), `${tag}: full: press ${n} finds the button`);
        const said = await sentences();
        check((await removedCount()) === 1 && said.length === 1 && /^This board is full \(it holds up to 3,000 items and topics\), so the sticky note can’t be put back yet\./.test(said[0]), `${tag}: full: press ${n} keeps the notice and says once that the board is full (${said.length} sentence${said.length === 1 ? '' : 's'})`);
      }
      check(!(await boardHas('WORDS_CAP')), `${tag}: full: nothing landed yet`);
      await q.shot(`${tag}-07-full`);
      // Leaving with words that can't go back: the board stays open once, with a sentence. Words removed after that
      // hold the next leave too (KI-98).
      const leave = async () => {
        await q.guest('doc.querySelector(".dc-wb-bar button").click(); return true');
        await sleep(400);
        return q.guest('return !!doc.querySelector(".dc-wb-frame")');
      };
      const leaveSaid = () => q.guest('return [...doc.querySelectorAll(".dc-wb-notice")].some((n) => n.textContent.includes("leaving the board loses it"))');
      check((await leave()) && (await leaveSaid()), `${tag}: full: the first leave is held, with a sentence`);
      await closeOthers();
      const heldId = await q.guest(`return ${ED}.doc.state().board.pages.find((pg) => pg.id === "p_ideas").items.find((i) => i.type === "sticky" && i.id !== "st_docs" && i.id !== "st_pair")?.id ?? null`);
      check(heldId !== null, `${tag}: full: another sticky to type in`);
      await typeIn(heldId, 'WORDS_HELD');
      await agentWrite((f) => {
        const pg = f.pages.find((each) => each.id === 'p_ideas');
        pg.items = pg.items.filter((i) => i.id !== heldId);
        f.pages.find((each) => each.id === 'p_risks').items.push({ id: 'f_held', type: 'sticky', x: 2900, y: 2900, w: 20, h: 20, text: '' });
      });
      await checkSoon(async () => (await removedCount()) === 2, `${tag}: full: a second notice waits`, 20000);
      check((await leave()) && (await leaveSaid()), `${tag}: full: new words that can't go back hold the next leave again`);
      await closeOthers();
      await agentWrite((f) => {
        const risks = f.pages.find((each) => each.id === 'p_risks');
        risks.items = risks.items.filter((i) => !i.id.startsWith('f_'));
      });
      await checkSoon(() => q.guest(`return ${ED}.doc.state().board.pages.find((pg) => pg.id === 'p_risks').items.length < 100`), `${tag}: full: the agent made room`, 20000);
      check(await press('Put all back'), `${tag}: full: Put all back is still there once there is room`);
      await checkSoon(() => boardHas('WORDS_CAP'), `${tag}: full: it lands with the words once the board has room`);
      await checkSoon(() => boardHas('WORDS_HELD'), `${tag}: full: the second lands with its words too`);
      check((await removedCount()) === 0 && !(await sentences()).some((text) => /board is full/.test(text)), `${tag}: full: the notice and its failure sentence go`);
      await savedAll(q, `${tag}: full put back`);
      check(JSON.stringify((await fileItem(q, slug, 'p_ideas', 'st_docs'))?.text ?? null).includes('WORDS_CAP'), `${tag}: full: saved with the words`);

      // Leaving with a notice still waiting: the item goes back on its own, so the words are in the file.
      await closeOthers();
      await typeIn('st_pair', 'WORDS_LEAVE');
      await agentWrite((f) => {
        const pg = f.pages.find((each) => each.id === 'p_ideas');
        pg.items = pg.items.filter((i) => i.id !== 'st_pair');
      });
      await checkSoon(async () => (await removedCount()) === 1, `${tag}: leave: the notice is waiting`);
      await back(q);
      await checkSoon(async () => JSON.stringify(await fileBoard(q, slug)).includes('WORDS_LEAVE'), `${tag}: leave: Library puts the waiting item back first, saved with the words`);
      await q.close();
    }

    // ------------------------------------------------------------ save
    if (part('save')) {
      const tag = `page-1400-${theme}-wb-editor-save`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'sprint-retro');
      await p.route('POST /whiteboards/:slug/board/patch', { status: 500, body: { error: 'internal', message: 'The disk is full.' } });
      await p.guest(`${ED}.doc.apply([{ op: 'set', id: 'st_docs', props: { color: 'orange' } }], 'Change colour'); return true`);
      await p.waitFor('return doc.querySelector(".dc-wb-save")?.dataset.state === "failed"', 'the failed save', 15000);
      check(await p.guest('return [...doc.querySelectorAll(".dc-wb-notice")].some((n) => /save|saved/i.test(n.textContent))'), `${tag}: a failed save says so`);
      check(await p.guest(`return ${ED}.view.item('st_docs')?.color === 'orange'`), `${tag}: the edit stays on the board`);
      check((await fileItem(p, 'sprint-retro', 'p_ideas', 'st_docs'))?.color === 'blue', `${tag}: and is not in the file yet`);
      await p.shot(`${tag}-01-failed`);
      await p.route('POST /whiteboards/:slug/board/patch', null);
      const retry = await p.guest('const b = [...doc.querySelectorAll(".dc-wb-notice button, .dc-wb-save")].find((n) => /try again/i.test(n.textContent) || /try again/i.test(n.getAttribute("aria-label") ?? "")); if (b) b.click(); return !!b');
      check(retry, `${tag}: Try again is offered`);
      await savedAll(p, `${tag}: Try again`);
      check((await fileItem(p, 'sprint-retro', 'p_ideas', 'st_docs'))?.color === 'orange', `${tag}: Try again saves the edit`);
      await p.shot(`${tag}-02-saved`);
      await p.close();
    }

    // ------------------------------------------------------------ ask
    if (part('ask')) {
      const tag = `page-1400-${theme}-wb-editor-ask`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'sprint-retro');
      await p.guest(`${ED}.view.setSelection(['st_ship', 'st_pair', 'sh_next']); return true`);
      await sleep(150);
      const chip = await p.guest('return doc.querySelector(".dc-ask-chip:not([hidden])")?.textContent ?? null');
      check(chip?.includes('2 sticky notes') && chip.includes('1 shape') && chip.includes('Ideas'), `${tag}: the chip names the selection and the page (${chip})`);
      const names = await p.guest('return { remove: doc.querySelector(".dc-ask-chip:not([hidden]) button")?.getAttribute("aria-label") ?? "", size: doc.querySelector(".dc-wb-fmt-size")?.getAttribute("aria-label") ?? null }');
      check(names.remove.startsWith('Remove 2 sticky notes') && names.remove.includes('Ideas'), `${tag}: the chip's × says what it removes (${names.remove})`);
      check(names.size === 'Size: Medium', `${tag}: the size button says the size, as Colour says the colour (${names.size})`);
      // Sizes that differ: "mixed", as Colour says.
      await p.guest(`${ED}.view.setSelection(['st_pair']); return true`);
      await sleep(100);
      await p.click('.dc-wb-fmt-size');
      await p.click('[role=menu] [role=menuitem]', { text: 'Large' });
      await checkSoon(() => p.guest('return doc.querySelector(".dc-wb-fmt-size")?.getAttribute("aria-label") === "Size: Large"'), `${tag}: Large is said once picked`);
      await p.guest(`${ED}.view.setSelection(['st_ship', 'st_pair']); return true`);
      await sleep(100);
      const mixed = await p.guest('return doc.querySelector(".dc-wb-fmt-size")?.getAttribute("aria-label") ?? null');
      check(mixed === 'Size: mixed', `${tag}: two sizes are said as mixed (${mixed})`);
      await p.guest(`${ED}.doc.undo(); ${ED}.view.setSelection(['st_ship', 'st_pair', 'sh_next']); return true`);
      await sleep(100);
      await p.click('.dc-wb-ask');
      check(await p.guest('return doc.activeElement?.classList.contains("dc-ask-input")'), `${tag}: Ask the agent in the toolbar moves to the message box`);
      await typeText(p, 'Group these into themes');
      await p.shot(`${tag}-01-typed`);
      await p.click('.dc-ask button', { text: 'Send' });
      await checkSoon(async () => (await p.host(`JSON.stringify(${ITEM}.lastPrompt())`)) !== 'null', `${tag}: the ask reaches the service`);
      const prompt = JSON.parse(await p.host(`JSON.stringify(${ITEM}.lastPrompt())`));
      check(prompt.purpose === 'ask' && prompt.text === 'Group these into themes' && prompt.board?.page === 'p_ideas' && same([...prompt.board.ids].sort(), ['sh_next', 'st_pair', 'st_ship']), `${tag}: the prompt carries the page and the ids (${JSON.stringify(prompt.board)})`);
      await checkSoon(() => p.guest('return /chat/i.test(doc.querySelector(".dc-ask-status")?.textContent ?? "")'), `${tag}: the bar says where the message went`);
      // Nothing selected: the part of the page on show goes with it.
      await p.guest(`${ED}.view.setSelection([]); return true`);
      await typeText(p, '');
      await p.type('.dc-ask-input', 'What is missing here?');
      await p.click('.dc-ask button', { text: 'Send' });
      await checkSoon(async () => JSON.parse(await p.host(`JSON.stringify(${ITEM}.lastPrompt())`)).text === 'What is missing here?', `${tag}: the second ask reaches the service`);
      const second = JSON.parse(await p.host(`JSON.stringify(${ITEM}.lastPrompt())`));
      check(second.board?.ids.length === 0 && second.board?.area?.w > 0, `${tag}: with nothing selected the area on show goes with the ask (${JSON.stringify(second.board?.area)})`);
      await p.shot(`${tag}-02-sent`);
      await p.close();
    }

    // ------------------------------------------------------------ versions
    if (part('versions')) {
      const tag = `page-1400-${theme}-wb-editor-versions`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'sprint-retro');
      await p.guest(`${ED}.doc.apply([{ op: 'set', id: 'st_ship', props: { text: 'Changed after v1' } }], 'Edit text'); return true`);
      await savedAll(p, `${tag}: the edit`);
      await p.click('.dc-wb-bar button', { text: 'Versions' });
      await p.waitFor('return !!doc.querySelector(".dc-version [data-restore]")', 'the versions list');
      check(await p.guest('return ![...doc.querySelectorAll(".dc-version button")].some((b) => /^(View|Compare)$/.test(b.textContent.trim()))'), `${tag}: a board's versions offer Restore, not View or Compare`);
      await p.shot(`${tag}-01-drawer`);
      await p.click('.dc-version [data-restore]');
      await checkSoon(() => p.guest(`return JSON.stringify(${ED}.view.item('st_ship')?.text ?? '').includes('Shipped the pricing page')`), `${tag}: Restore brings v1 back on the board`);
      await sleep(400);
      check(await p.guest(`return !${ED}.doc.state().notices.some((n) => n.kind === 'agent-change')`), `${tag}: a restore raises no agent notice`);
      check(await p.guest('return !!doc.querySelector(".dc-restore-notice")'), `${tag}: the restore notice offers Undo`);
      await p.shot(`${tag}-02-restored`);
      await p.close();
    }

    // ------------------------------------------------------------ rail
    // ------------------------------------------------------------ the page strip on a narrow rail
    if (part('strip')) {
      const tag = `rail-320-${theme}-wb-editor-strip`;
      console.log(tag);
      const p = await open('panel', 320, 800, theme, tag);
      await openBoard(p, 'sprint-retro');
      await p.click('.dc-wb-tab-add');
      await checkSoon(() => p.guest('return doc.querySelectorAll(".dc-wb-tab-wrap").length === 3'), `${tag}: a third page`);
      await p.guest('const i = doc.querySelector(".dc-wb-tab-edit input"); if (i) i.blur(); return true');
      await sleep(300);
      const strip = await p.guest('const t = doc.querySelector(".dc-wb-tabs"); const sel = t.querySelector("[data-selected=\\"true\\"]").getBoundingClientRect(); const box = t.getBoundingClientRect(); return { scrolls: t.scrollWidth > t.clientWidth, start: t.dataset.moreStart, end: t.dataset.moreEnd, mask: getComputedStyle(t).maskImage, inView: sel.left >= box.left - 1 && sel.right <= box.right + 1, clear: sel.width + 46 > box.width || ((t.dataset.moreStart !== "true" || sel.left >= box.left + 23) && (t.dataset.moreEnd !== "true" || sel.right <= box.right - 23)) }');
      check(strip.inView && strip.clear, `${tag}: the page on show is in view, clear of the edge fades (or whole in view when the strip is too narrow for both fades, as at 320 px beside the Pages button)`);
      check(!strip.scrolls || ((strip.start === 'true' || strip.end === 'true') && strip.mask.includes('gradient')), `${tag}: a tab cut by an edge fades there (${JSON.stringify(strip)})`);
      await p.shot(`${tag}-01-three-pages`);
      await p.guest('const t = doc.querySelector(".dc-wb-tabs"); t.scrollLeft = 0; return true');
      await sleep(150);
      check((await p.guest('return doc.querySelector(".dc-wb-tabs").dataset.moreStart')) === 'false', `${tag}: scrolled to the start, no fade at the start`);
      await p.close();
    }

    // ------------------------------------------------------------ the band on the rail and the phone
    if (part('band')) {
      // Three items removed while typed in, and the agent's change: the band keeps to about a third of the board.
      const TOUCH_RAIL = { formFactor: 'tablet', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 0, left: 0 }, keyboard: 0 };
      for (const [surface, width, height, extra, name] of [['panel', 320, 800, {}, 'rail-320'], ['panel', 320, 800, { device: TOUCH_RAIL }, 'rail-320-touch'], ['panel', 480, 800, {}, 'rail-480'], ['panel', PHONE.width, PHONE.height, { device: PHONE.device }, 'phone-390']]) {
        const tag = `${name}-${theme}-wb-editor-band`;
        console.log(tag);
        const p = await open(surface, width, height, theme, tag, extra);
        await openBoard(p, 'sprint-retro');
        for (const [id, words] of [['st_ship', 'Shipped early and told'], ['st_pair', 'Pair on billing'], ['st_docs', 'Docs first again']]) {
          await p.guest(`${ED}.view.setSelection([${JSON.stringify(id)}]); return true`);
          await p.key('Enter', { focus: '.dc-wb-surface' });
          await checkSoon(() => p.guest(`return ${ED}.tools.editor.isOpen()`), `${tag}: ${id} opens for typing`);
          await p.guest(`const i = ${ED}.tools.editor.input(); i.select(); return true`);
          await typeText(p, words);
          const next = await fileBoard(p, 'sprint-retro');
          const pg = next.pages.find((each) => each.id === 'p_ideas');
          pg.items = pg.items.filter((i) => i.id !== id);
          await p.host(`${ITEM}.agentWrite("sprint-retro", ${JSON.stringify(JSON.stringify(next))}); true`);
          await checkSoon(async () => !(await p.guest(`return ${ED}.tools.editor.isOpen()`)), `${tag}: the field of ${id} closed with it`);
        }
        await sleep(400);
        const band = await p.guest('const b = doc.querySelector(".dc-wb-notices").getBoundingClientRect(); const f = doc.querySelector(".dc-wb-surface").getBoundingClientRect(); return { band: Math.round(b.height), board: Math.round(f.height), notices: doc.querySelectorAll(".dc-wb-notice").length, kinds: [...doc.querySelectorAll(".dc-wb-notice")].map((n) => n.dataset.kind) }');
        check(band.notices <= 2 && band.kinds.includes('removed-editing-all'), `${tag}: two notices at most, the waiting ones folded into one (${band.kinds.join(', ')})`);
        check(band.band <= band.board / 3 + 8, `${tag}: the band covers about a third of the board at most (${band.band} of ${band.board} px)`);
        // Touch on the rail and the phone: the folded notice's buttons keep to one row (Show is an icon, named).
        // Mutation: give the toggle back its words on touch: the buttons wrap to a second 44 px row.
        const row = await p.guest('const n = doc.querySelector(".dc-wb-notice[data-kind=\\"removed-editing-all\\"]"); const bs = [...n.querySelectorAll(".dc-wb-notice-actions button")].map((b) => b.getBoundingClientRect()); const t = n.querySelector(".dc-wb-clash-toggle"); return { tops: [...new Set(bs.map((b) => Math.round(b.top)))].length, toggle: Math.round(t.getBoundingClientRect().width), name: t.getAttribute("aria-label"), h: Math.round(t.getBoundingClientRect().height) }');
        if (name !== 'rail-320' && name !== 'rail-480') check(row.tops === 1 && row.toggle <= 46 && row.h >= 44 && row.name === 'Show 3 items', `${tag}: on touch the notice's buttons fit one row, Show is a named 44 px icon (${JSON.stringify(row)})`);
        await p.shot(`${tag}-01-three-waiting`);
        // Three more (six rows), then the list opened: it scrolls on its own inside about a third of the board, with a
        // fade at the edge that has more rows past it, and its last row can be reached.
        for (const [id, words] of [['sh_next', 'Next steps'], ['sh_demo', 'Demo day'], ['tx_title', 'Retro title']]) {
          await p.guest(`${ED}.view.setSelection([${JSON.stringify(id)}]); return true`);
          await p.key('Enter', { focus: '.dc-wb-surface' });
          await checkSoon(() => p.guest(`return ${ED}.tools.editor.isOpen()`), `${tag}: ${id} opens for typing`);
          await typeText(p, words);
          const next = await fileBoard(p, 'sprint-retro');
          const pg = next.pages.find((each) => each.id === 'p_ideas');
          pg.items = pg.items.filter((i) => i.id !== id);
          await p.host(`${ITEM}.agentWrite("sprint-retro", ${JSON.stringify(JSON.stringify(next))}); true`);
          await checkSoon(async () => !(await p.guest(`return ${ED}.tools.editor.isOpen()`)), `${tag}: the field of ${id} closed with it`);
        }
        await sleep(400);
        await p.click('.dc-wb-notice[data-kind="removed-editing-all"] .dc-wb-clash-toggle');
        await sleep(300);
        const openBand = () => p.guest('const list = doc.querySelector(".dc-wb-notice[data-kind=\\"removed-editing-all\\"] .dc-wb-clashes"); const b = doc.querySelector(".dc-wb-notices").getBoundingClientRect(); const f = doc.querySelector(".dc-wb-surface").getBoundingClientRect(); const lr = list.getBoundingClientRect(); const rows = [...list.querySelectorAll(".dc-wb-clash")]; const last = rows[rows.length - 1].getBoundingClientRect(); return { band: Math.round(b.height), board: Math.round(f.height), rows: rows.length, scrolls: list.scrollHeight > list.clientHeight + 1, moreEnd: list.dataset.moreEnd, moreStart: list.dataset.moreStart, lastIn: last.top >= lr.top - 1 && last.bottom <= lr.bottom + 1, toggle: doc.querySelector(".dc-wb-clash-toggle").textContent.trim() }');
        const opened = await openBand();
        // The phone's 44 px touch buttons make each notice taller: half the board there, near a third on the rail.
        const share = name.startsWith('phone') ? 0.5 : 0.42;
        check(opened.rows === 6 && opened.band <= opened.board * share, `${tag}: the open list keeps the band near a third of the board (${opened.band} of ${opened.board} px, ${opened.rows} rows)`);
        check(opened.scrolls && opened.moreEnd === 'true' && opened.moreStart !== 'true', `${tag}: the open list scrolls on its own and fades at its foot (${JSON.stringify(opened)})`);
        await p.shot(`${tag}-02-open`);
        // A size change alone (the rail resized while open, no scroll) updates the fade too: grown to hold every row, none
        // is left; back to its cap, the foot fades again.
        const fades = () => p.guest('const l = doc.querySelector(".dc-wb-clashes:not([hidden])"); return [l.dataset.moreStart, l.dataset.moreEnd].join()');
        await p.guest('doc.querySelector(".dc-wb-clashes:not([hidden])").style.maxHeight = "none"; return true');
        await checkSoon(async () => (await fades()) === 'false,false', `${tag}: a list grown to hold every row has no fade`);
        await p.guest('doc.querySelector(".dc-wb-clashes:not([hidden])").style.maxHeight = ""; return true');
        await checkSoon(async () => (await fades()) === 'false,true', `${tag}: back to its cap, its foot fades again`);
        // Rows never squeeze: each is as tall as its buttons (44 px on touch), and no button reaches into the next row.
        const rows = await p.guest('return [...doc.querySelectorAll(".dc-wb-clashes:not([hidden]) .dc-wb-clash")].map((r) => { const rr = r.getBoundingClientRect(); return { h: Math.round(rr.height), out: [...r.querySelectorAll("button")].some((b) => { const br = b.getBoundingClientRect(); return br.top < rr.top - 0.5 || br.bottom > rr.bottom + 0.5; }), btn: Math.round(r.querySelector("button").getBoundingClientRect().height) }; })');
        const touch = name.startsWith('phone');
        check(rows.every((r) => !r.out && r.h >= r.btn && (!touch || r.h >= 44)), `${tag}: each row holds its buttons whole${touch ? ', 44 px on touch' : ''} (${JSON.stringify(rows.slice(0, 2))})`);
        await p.guest('const list = doc.querySelector(".dc-wb-clashes:not([hidden])"); list.scrollTop = list.scrollHeight; return true');
        await sleep(200);
        const ended = await openBand();
        check(ended.lastIn && ended.moreEnd !== 'true' && ended.moreStart === 'true', `${tag}: scrolled to the end, the last row is in full and the fade moves to the top (${JSON.stringify(ended)})`);
        await p.shot(`${tag}-03-open-end`);
        await p.close();
      }
    }

    if (part('rail')) {
      // A touch screen's rail: 44 px tools, the row still fits its box with its padding, at both widths.
      for (const width of [320, 480]) {
        const tag = `rail-${width}-${theme}-wb-editor-coarse`;
        console.log(tag);
        const p = await open('panel', width, 800, theme, tag, { device: { formFactor: 'tablet', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 0, left: 0 }, keyboard: 0 } });
        await openBoard(p, 'sprint-retro');
        await sleep(200);
        const fit = await p.guest('const t = doc.querySelector(".dc-wb-toolbar"); const last = [...t.children].filter((c) => c.offsetParent !== null).pop(); const tb = t.getBoundingClientRect(); return { scroll: t.scrollWidth, client: t.clientWidth, gap: Math.round(tb.right - last.getBoundingClientRect().right), right: Math.round(tb.right), page: doc.documentElement.clientWidth }');
        check(fit.scroll <= fit.client + 1 && fit.gap >= 4 && fit.right <= fit.page, `${tag}: the touch toolbar fits with its padding (scroll ${fit.scroll} vs ${fit.client}, right gap ${fit.gap})`);
        check((await p.guest('return Math.round(doc.querySelector(".dc-wb-toolbar [data-tool=\\"select\\"]").getBoundingClientRect().height)')) >= 44, `${tag}: the tools are 44 px`);
        await p.click('.dc-wb-toolbar [data-tool="more"]');
        await p.waitFor('return !!doc.querySelector("[role=menu]")', 'the More tools menu');
        // A long menu scrolls (Table made it longer in W2): its last row comes into view in full.
        const cut = await p.guest('const m = doc.querySelector("[role=menu]"); m.scrollTop = m.scrollHeight; const rows = [...m.querySelectorAll("[role=menuitem], [role=menuitemradio]")]; const last = rows[rows.length - 1]; const full = Math.round(last.getBoundingClientRect().bottom) <= Math.round(m.getBoundingClientRect().bottom); m.scrollTop = 0; return full');
        check(cut, `${tag}: More tools shows its last row in full`);
        await p.shot(`${tag}-01-more`);
        await p.close();
      }
      for (const width of [320, 480]) {
        const tag = `rail-${width}-${theme}-wb-editor`;
        console.log(tag);
        const p = await open('panel', width, 780, theme, tag);
        await openBoard(p, 'sprint-retro');
        await p.guest(`${ED}.view.fit('page'); return true`);
        await sleep(300);
        await p.shot(`${tag}-01-board`);
        // The rail edits (WB "Rail"): the compact rows, the rest under More tools.
        const row = await p.guest('return [...doc.querySelectorAll(".dc-wb-toolbar [data-tool]")].filter((b) => b.offsetParent !== null && b.dataset.tool !== "more").map((b) => b.dataset.tool)');
        // Insert (W2: pictures, video, a table) stays in the row at every width.
        // W3 put Draw in the row: below 360 px select, sticky, draw; to 440 px sticky, text, draw; wider adds Hand and Shapes (Connector is under More tools).
        const want = width < 360 ? ['select', 'sticky', 'draw', 'insert'] : width < 440 ? ['select', 'sticky', 'text', 'draw', 'insert'] : ['select', 'hand', 'sticky', 'text', 'draw', 'shape', 'insert'];
        check(same(row, want), `${tag}: the rail's toolbar row (${row.join(', ')})`);
        check(await p.guest('return !!doc.querySelector(".dc-wb-toolbar [data-tool=\\"more\\"]")'), `${tag}: More tools holds the rest`);
        check(await p.guest('return !!doc.querySelector(".dc-wb-ask") && doc.querySelector(".dc-wb-ask").offsetParent !== null'), `${tag}: Ask the agent is in the toolbar`);
        check(await p.guest('return !doc.querySelector(".dc-wb-open") || doc.querySelector(".dc-wb-open").hidden'), `${tag}: no Open full screen: the rail edits`);
        check(await p.guest('const t = doc.querySelector(".dc-wb-toolbar"); return !!t && t.scrollWidth <= t.clientWidth + 1 && t.getBoundingClientRect().right <= doc.documentElement.clientWidth + 1'), `${tag}: the toolbar fits the rail`);
        check(await p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth + 1'), `${tag}: nothing scrolls sideways`);
        // More tools shows every row in full: the last (Comment) is inside the menu, not cut off under its edge.
        await p.click('.dc-wb-toolbar [data-tool="more"]');
        await p.waitFor('return !!doc.querySelector("[role=menu]")', 'the More tools menu');
        const cut = await p.guest('const m = doc.querySelector("[role=menu]"); const rows = [...m.querySelectorAll("[role=menuitem], [role=menuitemradio]")]; const last = rows[rows.length - 1]; const mb = m.getBoundingClientRect(); const lb = last.getBoundingClientRect(); return { label: last.textContent.trim(), last: Math.round(lb.bottom), menu: Math.round(mb.bottom), top: Math.round(mb.top) }');
        check(/^Comment/.test(cut.label) && cut.last <= cut.menu && cut.top >= 0, `${tag}: More tools ends with Comment, shown in full (row bottom ${cut.last}, menu bottom ${cut.menu})`);
        await p.shot(`${tag}-01b-more`);
        await p.key('Escape');
        await sleep(100);
        // A sticky in 2 taps: Sticky, then the board.
        const before = (await fileItems(p, 'sprint-retro', 'p_ideas')).length;
        await p.click('.dc-wb-toolbar [data-tool="sticky"]');
        const box = await boxOf(p);
        await clickPt(p, { x: box.x + box.w * 0.5, y: box.y + box.h * 0.85 });
        await checkSoon(() => p.guest(`return ${ED}.tools.editor.isOpen()`), `${tag}: the new sticky opens for typing`);
        await typeText(p, 'From the rail');
        await p.shot(`${tag}-02-sticky`);
        await closeEditor(p);
        await savedAll(p, `${tag}: the sticky`);
        check((await fileItems(p, 'sprint-retro', 'p_ideas')).some((i) => i.type === 'sticky' && plain(i.text) === 'From the rail'), `${tag}: Sticky and a tap add a sticky, saved to board.json`);
        // Two steps, as on the page: the words, then the sticky.
        await p.key('z', { code: 'KeyZ', ctrl: true, focus: '.dc-wb-surface' });
        await p.key('z', { code: 'KeyZ', ctrl: true, focus: '.dc-wb-surface' });
        await savedAll(p, `${tag}: undo`);
        check((await fileItems(p, 'sprint-retro', 'p_ideas')).length === before, `${tag}: Ctrl+Z twice takes the words and the sticky away again`);
        // Typing starts in the clear: at 50% or closer, the whole field between the page strip and the tool bar.
        const inClear = () =>
          p.guest(`const e = doc.querySelector(".dc-wb-editor"); if (!e) return null; const v = ${ED}.view.element.getBoundingClientRect(); const r = e.getBoundingClientRect(); const top = Math.max(...[...doc.querySelectorAll(".dc-wb-top > *")].map((x) => x.getBoundingClientRect().bottom)); const tb = doc.querySelector(".dc-wb-toolbar").getBoundingClientRect().top; return { ok: r.left >= v.left - 1 && r.right <= v.right + 1 && r.top >= top - 1 && r.bottom <= tb + 1, scale: ${ED}.view.camera().scale, field: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], top: Math.round(top), toolbar: Math.round(tb), formatShown: getComputedStyle(doc.querySelector(".dc-wb-format")).visibility !== "hidden" && !doc.querySelector(".dc-wb-format").hidden }`);
        await p.guest(`const f = ${ED}.view.itemFrame("st_docs"); const r = ${ED}.view.element.getBoundingClientRect(); ${ED}.view.setCamera({ x: r.width / 2 - (f.x + f.w / 2) * 0.2, y: r.height - 30 - (f.y + f.h / 2) * 0.2, scale: 0.2 }); ${ED}.view.setSelection(["st_docs"]); return true`);
        await sleep(200);
        await p.guest(`${ED}.tools.edit("st_docs"); return true`);
        let typing = null;
        await checkSoon(async () => {
          typing = await inClear();
          // The eased zoom lands on 50% give or take a rounding error (0.4999995): a tolerance, not a stricter camera.
          return typing?.ok === true && typing.scale >= 0.5 - 1e-6;
        }, `${tag}: a sticky under the tool bar at 20% opens at 50%, whole and in the clear`);
        if (!(typing?.ok === true)) console.log(`  (the field: ${JSON.stringify(typing)})`);
        check(typing?.formatShown === false, `${tag}: while typing, the selection's own formatting row steps back (the field has its bar) (${JSON.stringify(typing)})`);
        await p.shot(`${tag}-02b-typing-in-clear`);
        await p.key('Escape', { focus: '.dc-wb-editor-input' });
        await sleep(200);
        // A topic added past the right edge (a child of the rightmost one): the camera follows it, not only the arrow keys.
        await p.click('.dc-wb-tab', { text: 'Risks' });
        await checkSoon(() => p.guest(`return ${ED}.view.page()?.id === 'p_risks'`), `${tag}: the Risks page`);
        await p.guest(`const f = ${ED}.view.itemFrame("map_launch"); const r = ${ED}.view.element.getBoundingClientRect(); ${ED}.view.setCamera({ x: r.width - 20 - (f.x + f.w) * 0.6, y: r.height / 2 - (f.y + f.h / 2) * 0.6, scale: 0.6 }); ${ED}.view.setSelection(["map_launch"]); ${ED}.tools.mindmap.setFocus({ map: "map_launch", topic: "t_onb" }); ${ED}.view.element.focus(); return true`);
        await sleep(300);
        await p.key('Tab', { code: 'Tab', focus: '.dc-wb-surface' });
        await checkSoon(() => p.guest(`return ${ED}.tools.editor.isOpen()`), `${tag}: Tab adds a topic, open for typing`);
        await checkSoon(async () => (await inClear())?.ok === true, `${tag}: the new topic is shown whole, clear of the bars`);
        await typeText(p, 'Student discount');
        await sleep(200);
        check((await inClear())?.ok === true, `${tag}: and stays in the clear while typing (${JSON.stringify(await inClear())})`);
        await p.shot(`${tag}-02c-topic-in-clear`);
        await p.key('Escape', { focus: '.dc-wb-editor-input' });
        await sleep(200);
        await p.click('.dc-wb-tab', { text: 'Ideas' });
        await sleep(200);
        // Unsaved changes go to this view's own draft key, so the page open beside it keeps its own.
        await p.route('POST /whiteboards/:slug/board/patch', { status: 500, body: { error: 'internal', message: 'The disk is full.' } });
        await p.guest(`${ED}.doc.apply([{ op: 'set', id: 'st_docs', props: { color: 'orange' } }], 'Change colour'); return true`);
        await p.waitFor('return doc.querySelector(".dc-wb-save")?.dataset.state === "failed"', 'the failed save', 15000);
        const writer = await p.guest(`return ${ED}.doc.writer`);
        await checkSoon(async () => (await p.host(`JSON.stringify(window.__host.storageGet(${JSON.stringify(`board-draft:sprint-retro:${writer}`)}) ?? null)`)) !== 'null', `${tag}: the unsaved change is kept under this view's own draft key`);
        await p.route('POST /whiteboards/:slug/board/patch', null);
        await p.close();
      }
    }

    // ------------------------------------------------------------ phone
    if (part('phone')) {
      const tag = `phone-390-${theme}-wb-editor`;
      console.log(tag);
      const p = await open('panel', PHONE.width, PHONE.height, theme, tag, { device: PHONE.device });
      await openBoard(p, 'sprint-retro');
      await p.guest(`${ED}.view.fit('page'); return true`);
      await sleep(300);
      await p.shot(`${tag}-01-board`);
      const tools = await p.guest('return [...doc.querySelectorAll(".dc-wb-toolbar [data-tool]")].map((b) => b.dataset.tool)');
      check(!tools.includes('comment') && !tools.includes('connector') && tools.includes('sticky'), `${tag}: the phone's touch subset (${tools.join(', ')})`);
      const small = await p.guest(`const out = []; for (const b of doc.querySelectorAll('.dc-wb-chrome button')) { const r = b.getBoundingClientRect(); if (r.width === 0 || r.height === 0) continue; if (Math.min(r.width, r.height) < 44) out.push((b.getAttribute('aria-label') || b.textContent.trim()) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height)); } return out`);
      check(small.length === 0, `${tag}: every board control is at least 44 px (${small.join(', ')})`);
      check(await p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth + 1'), `${tag}: nothing scrolls sideways`);
      // A tap selects; the selection bar has Duplicate and Delete (no Delete key or Ctrl+D on a phone), each one undo step.
      const touch = (type, pts) => p.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((q, i) => ({ x: q.x, y: q.y, id: i + 1, radiusX: 8, radiusY: 8, force: 1 })) });
      const tap = async (pt) => {
        await touch('touchStart', [pt]);
        await sleep(40);
        await touch('touchEnd', []);
        await sleep(250);
      };
      await tap(await at(p, 'st_ship'));
      const bar = await p.guest('return [...doc.querySelectorAll(".dc-wb-format button[data-action]")].map((b) => { const r = b.getBoundingClientRect(); return { label: b.getAttribute("aria-label"), w: Math.round(r.width), h: Math.round(r.height) }; })');
      // The organising buttons (Move to page, Link, Order) sit in the same bar, so every one is a 44 px target.
      check(same(bar.map((b) => b.label), ['Move this item to another page', 'Add link', 'Order: bring to front or send to back', 'Connect to another item', 'Duplicate the sticky note', 'Delete the sticky note']) && bar.every((b) => b.w >= 44 && b.h >= 44), `${tag}: the selection bar has Move to page, Link, Order, Connect to, Duplicate and Delete at 44 px (${JSON.stringify(bar)})`);
      // With the organising buttons as icons, a sticky's whole bar takes two rows at most, and a picture less.
      const rows = await p.guest('return new Set([...doc.querySelectorAll(".dc-wb-format button")].map((b) => Math.round(b.getBoundingClientRect().top))).size');
      const worded = await p.guest('return [...doc.querySelectorAll(".dc-wb-format button > svg + .dc-wb-fmt-text")].filter((n) => n.offsetWidth > 0).length');
      check(rows <= 2 && worded === 0, `${tag}: the selection bar stays compact (${rows} rows, ${worded} buttons with words)`);
      await p.shot(`${tag}-02-selection-bar`);
      const count0 = (await viewItems(p)).length;
      await p.click('.dc-wb-format button[data-action="duplicate"]');
      await checkSoon(async () => (await viewItems(p)).length === count0 + 1, `${tag}: Duplicate adds a copy`);
      await p.click('.dc-wb-history button[aria-label^="Undo"], .dc-wb-chrome button[aria-label^="Undo"]');
      await checkSoon(async () => (await viewItems(p)).length === count0, `${tag}: one Undo takes the copy away`);
      await p.guest(`${ED}.view.setSelection(["st_ship"]); return true`);
      await sleep(150);
      await p.click('.dc-wb-toolbar button[data-tool="more"]');
      const more = await p.guest('return [...doc.querySelectorAll("[role=menu] [role=menuitem]")].map((b) => b.textContent.trim())');
      check(more.some((t) => t.startsWith('Duplicate the sticky note')) && more.some((t) => t.startsWith('Delete the sticky note')), `${tag}: More tools lists Duplicate and Delete too (${more.join(', ')})`);
      // They come first, so a long tool list never pushes them below the screen's edge.
      const firstTwo = await p.guest('return [...doc.querySelectorAll("[role=menu] [role=menuitem]")].slice(0, 2).map((b) => { const r = b.getBoundingClientRect(); return { t: b.textContent.trim(), seen: r.top >= 0 && r.bottom <= innerHeight }; })');
      check(firstTwo.length === 2 && firstTwo[0].t.startsWith('Duplicate') && firstTwo[1].t.startsWith('Delete') && firstTwo.every((f) => f.seen), `${tag}: Duplicate and Delete lead More tools, in view (${JSON.stringify(firstTwo)})`);
      await p.shot(`${tag}-03-more-selected`);
      await p.key('Escape');
      await p.click('.dc-wb-format button[data-action="delete"]');
      await checkSoon(async () => !(await viewItems(p)).some((i) => i.id === 'st_ship'), `${tag}: Delete takes the sticky away`);
      await p.close();
    }

    // The keyboard up (the host's device.keyboard; the harness has no visualViewport of its own): while a field is open
    // the ask bar steps aside, so the board reaches the keyboard and the formatting bar docks on it. With the ask bar
    // kept (`askKept`, as before it stepped aside), the board ends above the keyboard and the bar docks on the board's
    // foot. Either way the whole field shows above the bar, and the bar above the keyboard (KI-114).
    // Mutations: the ask bar kept on 320 x 700: the field does not fit (the board is 144 px). The bar's height left out
    // when the board ends above the keyboard: the field's foot is under the bar (askKept).
    if (part('phone')) {
      for (const [width, height, askKept] of [[PHONE.width, PHONE.height, false], [320, 700, false], [PHONE.width, PHONE.height, true]]) {
        const tag = `phone-${width}-${theme}-wb-editor-keyboard${askKept ? '-ask-kept' : ''}`;
        console.log(tag);
        const p = await open('panel', width, height, theme, tag, { device: PHONE.device });
        await openBoard(p, 'sprint-retro');
        // The box is asked for first (with the keyboard down, the tool bar is there to ask from), then the keyboard comes up.
        await p.openAsk();
        await p.host(`window.__host.setDevice(${JSON.stringify({ ...PHONE.device, keyboard: 300 })})`);
        await sleep(400);
        if (askKept) await p.guest('const a = doc.querySelector(".dc-wb-frame > .dc-ask"); const st = doc.createElement("style"); st.textContent = `.dc-wb-frame > .dc-ask { display: ${getComputedStyle(a).display} !important; }`; doc.head.append(st); return true');
        await p.guest(`${ED}.view.setSelection(["st_docs"]); return true`);
        await sleep(150);
        await p.guest(`${ED}.tools.edit("st_docs"); return true`);
        await checkSoon(() => p.guest(`return ${ED}.tools.editor.isOpen()`), `${tag}: the sticky opens for typing`);
        await sleep(500);
        const m = await p.guest('const r = (q) => { const n = doc.querySelector(q); if (!n) return null; const b = n.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom)]; }; const a = doc.querySelector(".dc-wb-frame > .dc-ask"); return { field: r(".dc-wb-editor"), bar: r(".dc-wb-editor-bar"), board: r(".dc-wb-surface"), keyTop: innerHeight - 300, ask: getComputedStyle(a).display !== "none" }');
        check(m.field !== null && m.bar !== null && m.field[1] <= m.bar[0] && m.bar[1] <= m.keyTop && m.field[0] >= m.board[0], `${tag}: the whole field shows above the formatting bar, and the bar above the keyboard (${JSON.stringify(m)})`);
        check(m.ask === askKept && (askKept ? m.board[1] < m.keyTop : m.board[1] === m.keyTop), `${tag}: ${askKept ? 'the ask bar kept, the board ends above the keyboard' : 'the ask bar steps aside while typing, the board reaches the keyboard'}`);
        // The docked bar wider than the screen (390 px: nine 44 px buttons) starts at its left edge and scrolls; centred,
        // its first button would sit off screen where no scroll reaches it. Mutation: plain `center`.
        const bar = await p.guest('const b = doc.querySelector(".dc-wb-editor-bar"); const first = b.querySelector("button").getBoundingClientRect(); return { first: Math.round(first.left), left: Math.round(b.getBoundingClientRect().left), sw: b.scrollWidth, cw: b.clientWidth }');
        check(bar.first >= bar.left, `${tag}: the docked bar's first button is on screen, the rest a scroll away (${JSON.stringify(bar)})`);
        await p.shot(`${tag}-01-field`);
        if (!askKept) {
          await p.key('Escape');
          await checkSoon(() => p.guest('return getComputedStyle(doc.querySelector(".dc-wb-frame > .dc-ask")).display !== "none"'), `${tag}: the field closed, the ask bar is back`);
        }
        await p.close();
      }
    }

    // ------------------------------------------------------------ comments
    if (part('comments')) {
      const tag = `page-1400-${theme}-wb-editor-comments`;
      console.log(tag);
      const slug = 'sprint-retro';
      const C = `${ITEM}.comments`;
      const all = async () => JSON.parse(await p.host(`JSON.stringify(${C}.all(${JSON.stringify(slug)}))`));
      const pinOf = (id) => p.guest(`const n = doc.querySelector('.dc-wb-pin[data-comment="${id}"]'); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, glyph: n.textContent, status: n.dataset.status, detached: n.dataset.detached, label: n.getAttribute('aria-label') }`);
      const card = () => p.guest('const c = doc.querySelector(".dc-wb-comments-card .dc-pop"); return c ? { kind: c.classList.contains("dc-composer") ? "new" : "thread", text: c.textContent, focused: c.contains(doc.activeElement), error: c.querySelector(".dc-form-error:not([hidden])")?.textContent ?? null, value: c.querySelector("textarea")?.value ?? null } : null');
      const p = await open('page', 1400, 900, theme, tag);
      // The first read of the list fails: the drawer says so and Try again loads it.
      await p.host(`${C}.failNext('list', 'The local service stopped answering.'); true`);
      await openBoard(p, slug);
      check(await p.guest('return [...doc.querySelectorAll(".dc-wb-bar button")].some((b) => b.textContent.trim() === "Comments")'), `${tag}: the bar has Comments`);
      await p.click('.dc-wb-bar button', { text: 'Comments' });
      await p.waitFor('return !!doc.querySelector(".dc-wb-comments .dc-banner")', 'the failed comments list');
      check(/didn’t load/.test(await p.guest('return doc.querySelector(".dc-wb-comments").textContent')), `${tag}: a list that fails says so`);
      await p.shot(`${tag}-01-list-failed`);
      await p.click('.dc-wb-comments .dc-banner button', { text: 'Try again' });
      await p.waitFor('return !!doc.querySelector(".dc-wb-comments .dc-empty")', 'the empty comments list');
      check(/Press C/.test(await p.guest('return doc.querySelector(".dc-wb-comments .dc-empty").textContent')), `${tag}: the empty list says how to add a comment`);
      await p.shot(`${tag}-02-empty`);

      // C, then a click on a sticky: the drawer's card opens with the item named, focus in the text.
      await center(p, 560, 260, 1);
      await letter(p, 'c');
      await sleep(120);
      check((await p.guest(`return ${ED}.view.tool()`)) === 'comment', `${tag}: C picks the Comment tool`);
      check(await p.guest('return doc.querySelector(".dc-wb-comment-hint")?.hidden === false && /Click an item/.test(doc.querySelector(".dc-wb-comment-hint").textContent)'), `${tag}: the tool says what to do`);
      check(await p.guest('return doc.querySelector(".dc-wb-toolbar [data-tool=\\"comment\\"]")?.getAttribute("aria-pressed") === "true"'), `${tag}: the toolbar shows Comment`);
      await clickPt(p, await at(p, 'st_ship', 0.8, 0.2));
      await sleep(150);
      const fresh = await card();
      check(fresh?.kind === 'new' && /Sticky/.test(fresh.text) && /Shipped the pricing page/.test(fresh.text) && fresh.focused, `${tag}: the card names the sticky and takes focus (${JSON.stringify(fresh)})`);
      await p.shot(`${tag}-03-composer`);
      await p.key('Enter', { focus: '.dc-wb-comments-card textarea' });
      await sleep(100);
      check(/Write what should change/.test((await card())?.error ?? ''), `${tag}: Enter on an empty card says what to write`);
      await typeText(p, 'Make this the headline');
      await p.key('Enter', { focus: '.dc-wb-comments-card textarea' });
      await checkSoon(async () => (await all()).length === 1, `${tag}: Enter adds the comment`);
      const first = (await all())[0];
      check(first.anchor.kind === 'item' && first.anchor.page === 'p_ideas' && first.anchor.id === 'st_ship' && /Shipped/.test(first.anchor.text) && first.anchor.point.x > 0.6 && first.anchor.point.y < 0.4, `${tag}: the anchor names the page, the item, its text and where the click was (${JSON.stringify(first.anchor)})`);
      await checkSoon(async () => (await pinOf(first.id))?.glyph === '1', `${tag}: the pin shows on the sticky`);
      check(await p.guest('return [...doc.querySelectorAll(".dc-wb-bar button")].some((b) => b.textContent.trim() === "Comments · 1")'), `${tag}: the bar counts the open comment`);
      check(await p.guest('return [...doc.querySelectorAll(".dc-wb-a11y [aria-label]")].some((n) => /Shipped the pricing page.*1 open comment/.test(n.getAttribute("aria-label")))'), `${tag}: the screen-reader mirror says the sticky has a comment`);
      check(await p.guest('return doc.activeElement?.classList.contains("dc-wb-surface")'), `${tag}: focus goes back to the board`);

      // The comments beside the board leave less room: the zoom group never covers the toolbar's end.
      await p.guest(`${ED}.view.setSelection(['st_ship']); return true`);
      const clear = () => p.guest('const a = doc.querySelector(".dc-wb-toolbar").getBoundingClientRect(), b = doc.querySelector(".dc-wb-zoom").getBoundingClientRect(); return b.left >= a.right || b.bottom <= a.top');
      await checkSoon(clear, `${tag}: the zoom group is clear of the toolbar with the comments open`);
      await p.shot(`${tag}-03b-zoom-clear`);

      // Enter on a selected item, the keyboard way in.
      await p.guest(`${ED}.view.setSelection(['sh_next']); return true`);
      await p.key('Enter', { focus: '.dc-wb-surface' });
      await sleep(150);
      check(/Shape/.test((await card())?.text ?? '') && (await card())?.kind === 'new', `${tag}: Enter on a selected shape opens its card`);
      check(!(await p.guest(`return ${ED}.tools.editor.isOpen()`)), `${tag}: Enter with the Comment tool does not edit the shape's text`);
      await typeText(p, 'Move this to Monday');
      await p.key('Enter', { focus: '.dc-wb-comments-card textarea' });
      await checkSoon(async () => (await all()).length === 2, `${tag}: the second comment is added`);
      await p.key('Escape', { focus: '.dc-wb-surface' });
      await sleep(120);
      check((await p.guest(`return ${ED}.view.tool()`)) === 'select' && (await p.guest('return doc.querySelector(".dc-wb-comment-hint")?.hidden')) === true, `${tag}: Escape puts the tool back to Select`);

      // A failed add keeps the words.
      await letter(p, 'c');
      await p.host(`${C}.failNext('add', 'The local service stopped answering.'); true`);
      await clickPt(p, await at(p, 'st_docs'));
      await typeText(p, 'Link the docs here');
      await p.key('Enter', { focus: '.dc-wb-comments-card textarea' });
      await sleep(200);
      const failed = await card();
      check(/stopped answering/.test(failed?.error ?? '') && failed?.value === 'Link the docs here', `${tag}: a failed add says so and keeps the words (${JSON.stringify(failed)})`);
      await p.shot(`${tag}-04-add-failed`);
      await p.key('Enter', { focus: '.dc-wb-comments-card textarea' });
      await checkSoon(async () => (await all()).length === 3, `${tag}: Enter again adds it`);
      await p.key('Escape', { focus: '.dc-wb-surface' });

      // The pin follows its item: a move of the user's and an agent write.
      const beforeMove = await pinOf(first.id);
      await p.guest(`${ED}.doc.apply([{ op: 'set', id: 'st_ship', props: { x: 80, y: 420 } }], 'Move'); return true`);
      await sleep(300);
      const afterMove = await pinOf(first.id);
      check(afterMove && Math.abs(afterMove.y - beforeMove.y - 290) < 4 && afterMove.detached === 'false', `${tag}: the pin follows the sticky it is on (${JSON.stringify(beforeMove)} to ${JSON.stringify(afterMove)})`);
      await savedAll(p, `${tag}: the move`);
      const agentBoard = await p.host(`(() => { const b = ${ITEM}.board('sprint-retro'); const page = b.pages[0]; page.items = page.items.map((i) => i.id === 'st_ship' ? { ...i, x: 900, y: 520, text: 'Shipped early, again' } : i); page.items.unshift({ id: 'st_new', type: 'sticky', x: 1200, y: 80, w: 200, h: 200, text: 'From the agent', color: 'yellow' }); return JSON.stringify(b, null, 2); })()`);
      await p.host(`${ITEM}.agentWrite('sprint-retro', ${JSON.stringify(agentBoard)}); true`);
      await checkSoon(async () => JSON.stringify(await p.guest(`return ${ED}.view.item('st_ship')?.text ?? null`)).includes('again'), `${tag}: the agent's write lands`);
      await sleep(300);
      const afterAgent = await pinOf(first.id);
      check(afterAgent && afterAgent.detached === 'false' && Math.abs(afterAgent.x - afterMove.x) > 200, `${tag}: after the agent rewrote the file the pin is still on its sticky (${JSON.stringify(afterAgent)})`);

      // A comment whose item is gone: dashed, with a plain line.
      await p.host(`${C}.put('sprint-retro', { kind: 'item', page: 'p_ideas', id: 'st_gone', rect: { x: 320, y: 420, w: 200, h: 200 }, point: { x: 1, y: 0 }, text: 'An old idea' }, 'Is this still true?'); true`);
      await checkSoon(async () => (await pinOf('c_4'))?.detached === 'true', `${tag}: a comment on a gone item draws a dashed pin`);
      check(/item this was on is gone/.test(await p.guest('return doc.querySelector(".dc-comment[data-comment=\\"c_4\\"]")?.textContent ?? ""')), `${tag}: its row says the item is gone`);
      await p.guest(`${ED}.view.fit('page'); return true`);
      await sleep(300);
      await p.shot(`${tag}-05-pins-and-list`);

      // A pin opens its thread in the drawer; Send this sends that one alone.
      const pin1 = await pinOf(first.id);
      await clickPt(p, pin1);
      await sleep(150);
      const thread = await card();
      check(thread?.kind === 'thread' && /Make this the headline/.test(thread.value ?? '') && /Ideas/.test(thread.text), `${tag}: a pin opens its thread in the drawer (${JSON.stringify(thread)})`);
      await p.shot(`${tag}-06-thread`);
      await p.click('.dc-wb-comments-card button', { text: 'Send this' });
      await checkSoon(async () => JSON.stringify(JSON.parse(await p.host(`JSON.stringify(${C}.sends())`)).at(-1)?.ids) === JSON.stringify([first.id]), `${tag}: Send this sends that comment alone`);
      await checkSoon(async () => (await pinOf(first.id))?.status === 'sent', `${tag}: its pin shows it was sent`);
      check(await p.host('[...document.querySelectorAll("#toasts .toast")].some((t) => /chat/.test(t.textContent))'), `${tag}: the send says where it went`);
      // Detached pin's thread says the item is gone.
      await clickPt(p, await pinOf('c_4'));
      await sleep(150);
      check(/item this was on is gone/.test((await card())?.text ?? ''), `${tag}: a detached thread says the item is gone`);
      // Send all: the open ones go together.
      const sendAll = await p.guest('return [...doc.querySelectorAll(".dc-comments-foot button")].map((b) => b.textContent.trim())[0] ?? null');
      check(sendAll === 'Send 3 comments to chat', `${tag}: Send counts the open comments (${sendAll})`);
      await p.click('.dc-comments-foot button');
      await checkSoon(async () => (await all()).every((c) => c.status === 'sent'), `${tag}: Send sends every open comment`);
      check(JSON.parse(await p.host(`JSON.stringify(${C}.sends())`)).at(-1)?.ids.length === 3, `${tag}: one revision carries the three`);
      await checkSoon(() => p.guest('return [...doc.querySelectorAll(".dc-wb-bar button")].some((b) => b.textContent.trim() === "Comments")'), `${tag}: the count clears`);
      await p.shot(`${tag}-07-sent`);

      // Enter and Space on a focused pin press the pin, whatever the tool and the selection.
      const pinSel = `.dc-wb-pin[data-comment="${first.id}"]`;
      await p.guest(`${ED}.view.setSelection(['sh_next']); return true`);
      // Enter as a keyboard sends it (with its "\r"), so the focused button's own activation runs.
      await p.guest(`doc.querySelector(${JSON.stringify(pinSel)}).focus(); return true`);
      await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 });
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      await sleep(150);
      check((await card())?.kind === 'thread' && /Make this the headline/.test((await card())?.value ?? '') && !(await p.guest(`return ${ED}.tools.editor.isOpen()`)), `${tag}: Enter on a focused pin opens its thread, not the selected shape's text`);
      await p.key('Escape', { focus: '.dc-wb-comments-card textarea' });
      await sleep(100);
      await letter(p, 'c');
      await p.guest(`${ED}.view.setSelection(['sh_next']); return true`);
      await p.key(' ', { code: 'Space', focus: pinSel });
      await sleep(150);
      check((await card())?.kind === 'thread' && /Make this the headline/.test((await card())?.value ?? ''), `${tag}: Space on a focused pin opens its thread with the Comment tool on`);
      check((await p.guest(`return ${ED}.view.tool()`)) === 'comment', `${tag}: and the tool stays Comment`);
      await p.key('Escape', { focus: '.dc-wb-comments-card textarea' });
      await p.key('Escape', { focus: '.dc-wb-surface' });

      // Comment on an area: right click on the empty board, then two corners.
      await center(p, 1000, 400, 0.6);
      await p.guest(`${ED}.view.setSelection([]); return true`);
      const empty = await worldToPage(p, 1150, 600);
      await moveTo(p, empty.x, empty.y, 0, 0);
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: empty.x, y: empty.y, button: 'right', buttons: 2, clickCount: 1 });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: empty.x, y: empty.y, button: 'right', buttons: 0, clickCount: 1 });
      await p.waitFor('return [...doc.querySelectorAll(".dc-popup [role=menuitem]")].some((b) => b.textContent.includes("Comment on an area"))', 'the board menu');
      await p.shot(`${tag}-08-area-menu`);
      await p.click('.dc-popup [role=menuitem]', { text: 'Comment on an area…' });
      await sleep(120);
      check((await p.guest(`return ${ED}.view.tool()`)) === 'comment' && /one corner of the area/.test(await p.guest('return doc.querySelector(".dc-wb-comment-hint")?.textContent ?? ""')), `${tag}: Comment on an area asks for the first corner`);
      await clickPt(p, await worldToPage(p, 850, 120));
      check(/opposite corner/.test(await p.guest('return doc.querySelector(".dc-wb-comment-hint")?.textContent ?? ""')), `${tag}: then for the opposite one`);
      const cornerB = await worldToPage(p, 1180, 470);
      await moveTo(p, cornerB.x - 30, cornerB.y - 30, 0, 0);
      await sleep(120);
      await p.shot(`${tag}-09-area-marking`);
      await clickPt(p, cornerB);
      await sleep(150);
      const areaCard = await card();
      check(areaCard?.kind === 'new' && /Area with \d items/.test(areaCard.text) && areaCard.focused, `${tag}: the second corner opens the area's card (${JSON.stringify(areaCard)})`);
      await p.shot(`${tag}-10-area-card`);
      await typeText(p, 'Tidy this corner');
      await p.key('Enter', { focus: '.dc-wb-comments-card textarea' });
      await checkSoon(async () => (await all()).some((c) => c.body === 'Tidy this corner'), `${tag}: Enter adds the area comment`);
      const areaComment = (await all()).find((c) => c.body === 'Tidy this corner');
      const areaAnchor = areaComment?.anchor ?? {};
      check(areaAnchor.kind === 'area' && areaAnchor.page === 'p_ideas' && areaAnchor.id === undefined && areaAnchor.ids?.includes('sh_next') && areaAnchor.ids?.includes('sh_demo') && !areaAnchor.ids?.includes('st_ship') && Math.abs(areaAnchor.rect.x - 850) < 2 && Math.abs(areaAnchor.rect.w - 330) < 2, `${tag}: the anchor is the area with the ids inside it (${JSON.stringify(areaAnchor)})`);
      await checkSoon(async () => (await pinOf(areaComment?.id ?? ''))?.detached === 'false', `${tag}: the area's pin shows`);
      const areaPin = await pinOf(areaComment?.id ?? '');
      const corner = await worldToPage(p, 1180, 120);
      check(areaPin && Math.abs(areaPin.x - corner.x) < 20 && Math.abs(areaPin.y - corner.y) < 20 && /on an area with \d items/.test(areaPin.label ?? ''), `${tag}: it hangs on the area's top right corner and says what it is on (${JSON.stringify(areaPin)})`);
      check(/Area with \d items/.test(await p.guest(`return doc.querySelector('.dc-comment[data-comment="${areaComment?.id}"]')?.textContent ?? ''`)), `${tag}: its row names the area`);
      // With the Comment tool, a press on the empty board is a corner too; a drag marks the area in one go, and Esc drops a corner.
      await p.key('Escape', { focus: '.dc-wb-surface' });
      await letter(p, 'c');
      await clickPt(p, await worldToPage(p, 1150, 320));
      await p.key('Escape', { focus: '.dc-wb-surface' });
      check((await p.guest(`return ${ED}.view.tool()`)) === 'comment' && /^Click an item, or two corners/.test(await p.guest('return doc.querySelector(".dc-wb-comment-hint")?.textContent ?? ""')), `${tag}: Esc drops the first corner and keeps the tool`);
      await drag(p, await worldToPage(p, 1150, 320), await worldToPage(p, 1450, 460));
      await sleep(150);
      check(/Empty area/.test((await card())?.text ?? ''), `${tag}: a drag on the empty board marks an area`);
      await p.key('Escape', { focus: '.dc-wb-comments-card textarea' });
      await p.key('Escape', { focus: '.dc-wb-surface' });
      // Several selected items and Enter: the keyboard way to an area.
      await letter(p, 'c');
      await p.guest(`${ED}.view.setSelection(['sh_next', 'sh_demo']); return true`);
      await p.key('Enter', { focus: '.dc-wb-surface' });
      await sleep(150);
      check(/Area with 2 items/.test((await card())?.text ?? ''), `${tag}: Enter on two selected items opens an area card for them (${(await card())?.text})`);
      await p.key('Escape', { focus: '.dc-wb-comments-card textarea' });
      await p.key('Escape', { focus: '.dc-wb-surface' });

      // Escape in the ask box leaves it and keeps the "What I'm looking at" chip; only its × removes it.
      await p.guest(`${ED}.view.setSelection([]); return true`);
      await sleep(100);
      check(await p.guest('return !!doc.querySelector(".dc-ask-chip:not([hidden])")'), `${tag}: the ask chip shows`);
      // Asked for from the board with A, so that is where Escape goes back to.
      await p.guest('doc.querySelector(".dc-wb-surface").focus(); return true');
      await p.key('a', { code: 'KeyA' });
      await checkSoon(() => p.guest('return doc.activeElement?.classList.contains("dc-ask-input") === true'), `${tag}: A opens the ask box`);
      await p.key('Escape', { focus: '.dc-ask-input' });
      check(await p.guest('return doc.querySelector(".dc-ask").hidden === true && !!doc.querySelector(".dc-ask-chip:not([hidden])") && doc.activeElement?.classList.contains("dc-wb-surface")'), `${tag}: Escape shuts the ask box, goes back to the board and keeps the chip`);

      // Escape in a dock gives the keyboard back to the board.
      if (!(await p.guest('return !!doc.querySelector(".dc-wb-comments")'))) await p.click('.dc-wb-bar button', { text: 'Comments' });
      await p.guest('doc.querySelector(".dc-wb-comments button, .dc-dock .dc-sheet-panel button").focus(); return true');
      await p.key('Escape');
      await sleep(100);
      check(await p.guest('return !doc.querySelector(".dc-wb-comments") && doc.activeElement?.classList.contains("dc-wb-surface")'), `${tag}: Escape in the Comments dock closes it and focus goes to the board`);
      await p.click('.dc-wb-bar button', { text: 'Versions' });
      await p.waitFor('return !!doc.querySelector(".dc-dock .dc-sheet-panel")', 'the versions dock');
      await p.guest('doc.querySelector(".dc-dock .dc-sheet-panel button").focus(); return true');
      await p.key('Escape');
      await sleep(100);
      check(await p.guest('return !doc.querySelector(".dc-dock .dc-sheet-panel") && doc.activeElement?.classList.contains("dc-wb-surface")'), `${tag}: Escape in the Versions dock closes it and focus goes to the board`);
      // Versions and Comments share the dock: one at a time.
      await p.click('.dc-wb-bar button', { text: 'Comments' });
      await sleep(150);
      await p.click('.dc-wb-bar button', { text: 'Versions' });
      await sleep(150);
      check(await p.guest('return !doc.querySelector(".dc-wb-comments") && !!doc.querySelector(".dc-version, .dc-versions")'), `${tag}: Versions takes the dock from Comments`);
      await p.close();

      for (const width of [320, 480]) {
        const rtag = `rail-${width}-${theme}-wb-editor-comments`;
        console.log(rtag);
        const r = await open('panel', width, 780, theme, rtag);
        await r.host(`${C}.put('blank-board', { kind: 'item', page: 'p_one', id: 'st_x', rect: { x: 40, y: 40, w: 200, h: 200 }, point: { x: 0.5, y: 0.5 }, text: 'A sticky' }, 'Rail comment'); true`);
        await openBoard(r, 'blank-board');
        await center(r, 140, 140, 1);
        await checkSoon(() => r.guest('return !!doc.querySelector(".dc-wb-pin")'), `${rtag}: the pin shows in the rail`);
        check(await r.guest('return !!doc.querySelector(".dc-wb-bar [aria-label=\\"Comments, 1 open\\"]")'), `${rtag}: the rail's Comments icon says the count`);
        await r.shot(`${rtag}-01-pin`);
        await r.click('.dc-wb-pin');
        await r.waitFor('return !!doc.querySelector(".dc-wb-comments-card .dc-thread")', 'the rail thread');
        check(await r.guest('const c = doc.querySelector(".dc-wb-comments-card .dc-thread"); return !c.querySelector("textarea").disabled && !!c.querySelector(".dc-pop-foot")'), `${rtag}: the rail's thread can be changed, resolved and sent (the rail edits)`);
        check(await r.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth + 1'), `${rtag}: nothing scrolls sideways`);
        await r.shot(`${rtag}-02-thread`);
        await r.close();
      }

      const ptag = `phone-390-${theme}-wb-editor-comments`;
      console.log(ptag);
      const ph = await open('panel', PHONE.width, PHONE.height, theme, ptag, { device: PHONE.device });
      await ph.host(`${C}.put('blank-board', { kind: 'item', page: 'p_one', id: 'st_y', rect: { x: 60, y: 60, w: 200, h: 200 }, point: { x: 1, y: 0 }, text: 'Phone sticky' }, 'Phone comment'); true`);
      await openBoard(ph, 'blank-board');
      await center(ph, 160, 160, 1);
      await checkSoon(() => ph.guest('return !!doc.querySelector(".dc-wb-pin")'), `${ptag}: the pin shows on the phone`);
      // While editing a pin keeps its own size (a ring would cover the item a finger aims at, as on the wall).
      check(await ph.guest('return getComputedStyle(doc.querySelector(".dc-wb-pin"), "::after").content === "none"'), `${ptag}: an editable board's pin has no tap ring over the items`);
      await ph.shot(`${ptag}-01-pin`);
      await ph.click('.dc-wb-pin');
      await ph.waitFor('return !!doc.querySelector(".dc-wb-comments-card .dc-thread")', 'the phone thread');
      await ph.shot(`${ptag}-02-thread`);
      // An area on the phone: the Comment tool (More tools) and two taps on the empty board.
      await ph.guest('doc.querySelector(".dc-sheet-head button[aria-label^=\\"Close\\"]")?.click(); return true');
      // The message box takes a finger.
      await sleep(300);
      await ph.openAsk();
      await sleep(300);
      check((await ph.guest('return Math.round(doc.querySelector(".dc-ask-input")?.getBoundingClientRect().height ?? 0)')) >= 44, `${ptag}: the ask box is at least 44 px tall on a touch screen`);
      await ph.click('.dc-ask-close');
      await sleep(300);
      await sleep(150);
      await ph.guest(`${ED}.tools.setTool('comment'); return true`);
      check(/two corners of an area/.test(await ph.guest('return doc.querySelector(".dc-wb-comment-hint")?.textContent ?? ""')), `${ptag}: the tool says to tap an item or two corners`);
      const pbox = await boxOf(ph);
      await clickPt(ph, { x: pbox.x + pbox.w * 0.3, y: pbox.y + pbox.h * 0.55 });
      await clickPt(ph, { x: pbox.x + pbox.w * 0.7, y: pbox.y + pbox.h * 0.7 });
      await ph.waitFor('return !!doc.querySelector(".dc-wb-comments-card .dc-composer")', 'the phone area card');
      check(/Empty area/.test(await ph.guest('return doc.querySelector(".dc-wb-comments-card .dc-composer").textContent')), `${ptag}: two taps open an area's card`);
      await ph.shot(`${ptag}-03-area-card`);
      // Cancel on a new comment's card the board's own sheet opened: the sheet goes too, so the board is back in one tap.
      await ph.guest('[...doc.querySelectorAll(".dc-wb-comments-card .dc-composer button")].find((b) => b.textContent.trim() === "Cancel")?.click(); return true');
      await checkSoon(() => ph.guest('return !doc.querySelector(".dc-wb-comments")'), `${ptag}: Cancel closes the Comments sheet it opened, back to the board`);
      await ph.close();
    }

    // ------------------------------------------------------------ library
    if (part('library')) {
      const tag = `page-1400-${theme}-wb-editor-library`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await checkSoon(() => p.guest('return doc.querySelector(".dc-card[data-slug=\\"sprint-retro\\"] [data-picture]")?.dataset.picture === "ready"'), `${tag}: the board's tile shows its picture`);
      check(await p.guest('return doc.querySelector(".dc-card[data-slug=\\"unwritten-board\\"] [data-picture]") === null'), `${tag}: a board not written yet keeps its mark`);
      await p.shot(`${tag}-01-tiles`);
      await p.click('.dc-view-toggle button, [role=radio]', { text: 'List' }).catch(() => undefined);
      await checkSoon(() => p.guest('return doc.querySelector(".dc-list-row[data-slug=\\"sprint-retro\\"] [data-picture]")?.dataset.picture === "ready"'), `${tag}: the board's list row shows its picture`);
      await p.shot(`${tag}-02-list`);
      // The Whiteboard tile opens the New dialog set to Whiteboard (not Something else), with its own words.
      await p.guest('doc.querySelector(".dc-make-tile[data-type=\\"whiteboard\\"]")?.click(); return true');
      await p.waitFor('return !!doc.querySelector(".dc-sheet[role=dialog], [role=dialog]")', 'the New dialog');
      const dialog = await p.guest('const d = [...doc.querySelectorAll("[role=dialog]")].pop(); const tab = d.querySelector("[role=tab][aria-selected=true]"); const visible = (el) => !!el && el.offsetParent !== null && !el.closest(".dc-new-off"); return { title: d.querySelector(".dc-sheet-title, h2")?.textContent?.trim() ?? "", tab: tab?.textContent?.trim() ?? "", start: [...d.querySelectorAll("button")].map((b) => b.textContent.trim()).includes("Start whiteboard"), folder: visible(d.querySelector(".dc-folder-field")), preset: visible(d.querySelector(".dc-field select, .dc-preset-hint")) }');
      check(dialog.title === 'New whiteboard' && dialog.tab === 'Whiteboard' && dialog.start, `${tag}: the Whiteboard tile opens New whiteboard set to Whiteboard (${dialog.title}, ${dialog.tab})`);
      check(!dialog.folder, `${tag}: a whiteboard asks no folder, preset or system (a design's fields)`);
      await p.shot(`${tag}-03-new-whiteboard`);
      // Typed in two goes, as a person types: the field keeps every word (an update must not put the old value back).
      await p.guest('[...doc.querySelectorAll("[role=dialog] textarea")].pop().focus(); return true');
      await typeText(p, 'A retro');
      await typeText(p, ' board');
      check((await p.guest('return [...doc.querySelectorAll("[role=dialog] textarea")].pop().value')) === 'A retro board', `${tag}: the brief keeps what is typed, key after key`);
      await p.guest('const d = [...doc.querySelectorAll("[role=dialog]")].pop(); [...d.querySelectorAll("button")].find((b) => b.textContent.trim() === "Start whiteboard").click(); return true');
      await checkSoon(async () => (await p.host('window.frames[0].__dcFake.artifacts.typeChips().length')) === 1, `${tag}: Start whiteboard sends one chip request`);
      const sent = await p.host('window.frames[0].__dcFake.artifacts.typeChips()[0]');
      check(sent.kind === 'whiteboard' && sent.brief === 'A retro board' && sent.anyType === undefined && sent.preset === undefined && sent.filing === undefined, `${tag}: it asks for a whiteboard with the brief, and nothing of a design's (${JSON.stringify(sent)})`);
      await checkSoon(() => p.guest('const e = [...doc.querySelectorAll("[role=dialog] .dc-form-error")].pop(); return !!e && !e.hidden && e.textContent.trim() !== "" && [...doc.querySelectorAll("[role=dialog] textarea")].pop()?.value === "A retro board"'), `${tag}: a refusal shows in the dialog and keeps the brief`);
      await p.shot(`${tag}-04-refused`);
      await p.close();
      // The New dialog's Type at narrow widths: every type is there by its full name, nothing cut. Tabs where they fit,
      // else a select (the dialog's other choices are selects too).
      for (const width of [320, 360, 390]) {
        const ntag = `rail-${width}-${theme}-wb-editor-new-type`;
        const r = await open('panel', width, 780, theme, ntag);
        await r.guest('[...doc.querySelectorAll("button")].find((n) => n.textContent.trim() === "New").click(); return true');
        await r.waitFor('return [...doc.querySelectorAll("[role=menuitem]")].some((n) => /whiteboard/i.test(n.textContent))', 'the New menu');
        await r.guest('[...doc.querySelectorAll("[role=menuitem]")].find((n) => /whiteboard/i.test(n.textContent)).click(); return true');
        await r.waitFor('return !!doc.querySelector("[role=dialog]")', 'the New dialog');
        await sleep(400);
        const type = await r.guest(`const d = [...doc.querySelectorAll("[role=dialog]")].pop(); const shown = (el) => !!el && el.getClientRects().length > 0; const list = d.querySelector("[role=tablist]"); const select = d.querySelector(".dc-new-type-select"); return { tabs: shown(list), fits: shown(list) ? list.scrollWidth <= list.clientWidth + 1 : null, cut: shown(list) ? [...list.querySelectorAll("[role=tab]")].filter((t) => t.scrollWidth > t.clientWidth + 1 || t.getBoundingClientRect().right > list.getBoundingClientRect().right + 1).map((t) => t.textContent.trim()) : [], select: shown(select), value: select?.querySelector(".oc-sdk-trigger-value")?.textContent?.trim() ?? null }`);
        check(type.tabs ? type.fits && type.cut.length === 0 : type.select && type.value === 'Whiteboard', `${ntag}: Type shows every type whole (${JSON.stringify(type)})`);
        if (type.select) {
          await r.guest('const d = [...doc.querySelectorAll("[role=dialog]")].pop(); d.querySelector(".dc-new-type-select button").click(); return true');
          await sleep(300);
          const names = await r.guest('return [...doc.querySelectorAll("[role=listbox] [role=option]")].map((o) => o.textContent.trim())');
          check(['Canvas', 'Page', 'Whiteboard', 'Something else'].every((name) => names.some((n) => n.startsWith(name))), `${ntag}: the select offers each type by its full name (${names.join(', ')})`);
          await r.guest('[...doc.querySelectorAll("[role=listbox] [role=option]")].find((o) => o.textContent.trim().startsWith("Canvas")).click(); return true');
          await sleep(300);
          const after = await r.guest('const d = [...doc.querySelectorAll("[role=dialog]")].pop(); return { title: d.querySelector(".dc-sheet-title, h2")?.textContent?.trim() ?? "", start: [...d.querySelectorAll("button")].some((b) => b.textContent.trim() === "Start canvas") }');
          check(after.title === 'New design' && after.start, `${ntag}: picking Canvas there makes it a canvas (${JSON.stringify(after)})`);
        }
        await r.shot(`${ntag}-01-dialog`);
        await r.close();
      }
      for (const width of [320, 480]) {
        const rtag = `rail-${width}-${theme}-wb-editor-library`;
        const r = await open('panel', width, 780, theme, rtag);
        await checkSoon(() => r.guest('return doc.querySelector(".dc-row[data-slug=\\"sprint-retro\\"] [data-picture]")?.dataset.picture === "ready"'), `${rtag}: the rail row shows the board's picture`);
        await r.shot(`${rtag}-01-rows`);
        await r.close();
      }
    }
  }

  // ------------------------------------------------------------ perf
  // ------------------------------------------------------------ keyboard only
  // An empty board with only the keyboard: S then Enter makes a sticky in the middle of the view, and the tool bar's
  // Sticky note picked with Enter hands the keyboard to the board, where Enter makes one too. The hint says so.
  if (part('keys')) {
    const tag = 'page-1400-dark-wb-editor-keys';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await openBoard(p, 'blank-board');
    const hintText = () => p.guest('return doc.querySelector(".dc-wb-empty-text")?.textContent ?? ""');
    check((await hintText()) === 'Pick a template, add a sticky with S, or ask the agent.', `${tag}: the empty hint names the key (${await hintText()})`);
    await p.guest('doc.querySelector(".dc-wb-surface").focus(); return true');
    await letter(p, 's');
    await checkSoon(async () => /Press S, then Enter or click, for a sticky note/.test(await hintText()), `${tag}: with the sticky tool armed the hint says how to place one`);
    await p.key('Enter', { code: 'Enter', focus: '.dc-wb-surface' });
    await checkSoon(async () => (await viewItems(p)).filter((i) => i.type === 'sticky').length === 1, `${tag}: S then Enter makes a sticky`);
    const middle = await p.guest(`const it = ${ED}.view.page().items[0]; const f = ${ED}.view.itemFrame(it.id); const v = ${ED}.view; const s = v.toScreen({ x: f.x + f.w / 2, y: f.y + f.h / 2 }); const r = v.element.getBoundingClientRect(); return Math.abs(s.x - r.width / 2) < 2 && Math.abs(s.y - r.height / 2) < 2`);
    check(middle, `${tag}: in the middle of the view`);
    await checkSoon(() => p.guest(`return ${ED}.tools.editor.isOpen()`), `${tag}: ready for typing`);
    await typeText(p, 'By keys');
    await p.shot(`${tag}-01-sticky`);
    await closeEditor(p);
    // A button's click from Enter or Space has detail 0 (a pointer click has 1 or more): the same here.
    await p.guest(`${ED}.view.setSelection([]); const b = doc.querySelector('.dc-wb-toolbar [data-tool="sticky"]'); b.focus(); b.click(); return true`);
    await checkSoon(() => p.guest('return doc.activeElement === doc.querySelector(".dc-wb-surface")'), `${tag}: Sticky note picked with Enter hands the keyboard to the board`);
    await p.guest(`${ED}.view.setCamera({ ...${ED}.view.camera(), x: ${ED}.view.camera().x + 300 }); return true`);
    await p.key('Enter', { code: 'Enter', focus: '.dc-wb-surface' });
    await checkSoon(async () => (await viewItems(p)).filter((i) => i.type === 'sticky').length === 2, `${tag}: and Enter there makes the next sticky`);
    await checkSoon(() => p.guest(`return ${ED}.tools.editor.isOpen()`), `${tag}: the next sticky is ready for typing`);
    // Escape with nothing typed: the new sticky goes again, as if never made. Redo brings it back.
    await p.key('Escape', { focus: '.dc-wb-editor-input' });
    await checkSoon(async () => (await viewItems(p)).filter((i) => i.type === 'sticky').length === 1, `${tag}: Escape on a new sticky with nothing typed takes it away`);
    check((await viewItems(p)).some((i) => JSON.stringify(i.text ?? null).includes('By keys')), `${tag}: and only that one`);
    // Escape after typing keeps the words, as clicking away does.
    await p.guest(`${ED}.view.setSelection([${ED}.view.page().items.find((i) => i.type === "sticky").id]); return true`);
    await p.key('Enter', { code: 'Enter', focus: '.dc-wb-surface' });
    await checkSoon(() => p.guest(`return ${ED}.tools.editor.isOpen()`), `${tag}: Enter opens the selected sticky`);
    await p.guest(`const i = ${ED}.tools.editor.input(); i.select(); return true`);
    await typeText(p, 'Kept by Escape');
    await p.key('Escape', { focus: '.dc-wb-editor-input' });
    await checkSoon(async () => (await viewItems(p)).some((i) => JSON.stringify(i.text ?? null).includes('Kept by Escape')), `${tag}: Escape keeps what was typed`);
    check(!(await p.guest(`return ${ED}.tools.editor.isOpen()`)), `${tag}: and closes the field`);
    // Enter on an item puts the caret after its words, a section's title as a sticky's text; only a section just made
    // has its title selected, so typing replaces the placeholder.
    const caret = () => p.guest(`const i = ${ED}.tools.editor.input(); return { start: i.selectionStart, end: i.selectionEnd, length: i.value.length }`);
    await p.guest(`${ED}.view.setSelection([${ED}.view.page().items.find((i) => i.type === "sticky").id]); return true`);
    await p.key('Enter', { code: 'Enter', focus: '.dc-wb-surface' });
    await checkSoon(() => p.guest(`return ${ED}.tools.editor.isOpen()`), `${tag}: Enter opens the sticky again`);
    const onSticky = await caret();
    check(onSticky.start === onSticky.length && onSticky.end === onSticky.length, `${tag}: a sticky opens with the caret after its words (${JSON.stringify(onSticky)})`);
    await p.key('Escape', { focus: '.dc-wb-editor-input' });
    await checkSoon(async () => !(await p.guest(`return ${ED}.tools.editor.isOpen()`)), `${tag}: Escape closes it`);
    await p.guest(`${ED}.view.setSelection([]); ${ED}.view.setCamera({ ...${ED}.view.camera(), y: ${ED}.view.camera().y + 500 }); doc.querySelector(".dc-wb-surface").focus(); return true`);
    await letter(p, 'f');
    await p.key('Enter', { code: 'Enter', focus: '.dc-wb-surface' });
    await checkSoon(async () => (await viewItems(p)).some((i) => i.type === 'section'), `${tag}: F then Enter makes a section`);
    await checkSoon(() => p.guest(`return ${ED}.tools.editor.isOpen()`), `${tag}: its title is ready for typing`);
    const fresh = await caret();
    check(fresh.start === 0 && fresh.end === fresh.length && fresh.length > 0, `${tag}: a new section's title is selected (${JSON.stringify(fresh)})`);
    await p.key('Escape', { focus: '.dc-wb-editor-input' });
    await checkSoon(async () => !(await p.guest(`return ${ED}.tools.editor.isOpen()`)), `${tag}: Escape keeps the title`);
    await p.guest(`${ED}.view.setSelection([${ED}.view.page().items.find((i) => i.type === "section").id]); return true`);
    await p.key('Enter', { code: 'Enter', focus: '.dc-wb-surface' });
    await checkSoon(() => p.guest(`return ${ED}.tools.editor.isOpen()`), `${tag}: Enter opens the section's title`);
    const onSection = await caret();
    check(onSection.length > 0 && onSection.start === onSection.length && onSection.end === onSection.length, `${tag}: a section's title opens with the caret after it, as a sticky does (${JSON.stringify(onSection)})`);
    await p.key('Escape', { focus: '.dc-wb-editor-input' });
    await p.close();
  }

  // ------------------------------------------------------------ words typed when the board closes
  // The field is open with words in it and the board closes without the field losing the focus first: Back (its click
  // does not move the focus), the host unmounting the board, the frame going away (pagehide). The words are saved, or
  // at least kept in the draft the next open merges.
  if (part('leave')) {
    const tag = 'page-1400-dark-wb-editor-leave';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    const docsText = async () => plain((await fileItem(p, 'sprint-retro', 'p_ideas', 'st_docs'))?.text);
    const typeInDocs = async (words) => {
      await p.guest(`${ED}.tools.editor.open({ kind: "item", id: "st_docs" }); return true`);
      await checkSoon(() => p.guest(`return doc.activeElement === ${ED}.tools.editor.input()`), `${tag}: the field has the keyboard`);
      await typeText(p, words);
      check((await p.guest(`return ${ED}.tools.editor.input().value`)).endsWith(words), `${tag}: the field holds "${words}"`);
    };
    const drafted = (words) => p.host(`__host.storageKeys().filter((k) => k.startsWith("board-draft:sprint-retro:")).some((k) => JSON.stringify(__host.storageGet(k)).includes(${JSON.stringify(words)}))`);

    // Back: the words are saved to board.json before the board goes. The doc sends what is left in one save when it is
    // disposed, so the file alone can't tell Back's save from that last one: board.json is read at the moment the
    // board disposes its doc, and must hold the words already.
    // Mutation: drop the field's commit from beforeLeave: at dispose the file still has the old words (the dispose
    // flush brings them in later, so the check after it passes either way).
    await openBoard(p, 'sprint-retro');
    await typeInDocs(' first');
    await p.guest(`const d = ${ED}.doc; const was = d.dispose; win.__atDispose = null; d.dispose = (...a) => { win.__atDispose = JSON.stringify(win.__dcFake.whiteboards.board("sprint-retro")); return was.apply(d, a); }; return true`);
    await back(p);
    const atDispose = await p.guest('return win.__atDispose');
    check(typeof atDispose === 'string' && atDispose.includes(' first'), `${tag}: Back with the field open saves its words to board.json before the board goes (${atDispose === null ? 'no dispose seen' : atDispose.includes(' first') ? 'in the file' : 'not in the file yet'})`);
    await checkSoon(async () => (await docsText()).endsWith(' first'), `${tag}: and the file keeps them`);

    // The host unmounts the board (no Back): the words are in the draft the next open merges.
    await openBoard(p, 'sprint-retro');
    await typeInDocs(' second');
    await p.guest('win.__dcBoardUnmount(); return true');
    await checkSoon(() => drafted(' second'), `${tag}: unmounted with the field open, its words are kept in the draft`);

    // The frame goes away (the rail closed, the app quit): no dispose runs, only pagehide.
    await p.close();
    const q = await open('page', 1400, 900, 'dark', `${tag}-pagehide`);
    await openBoard(q, 'sprint-retro');
    await q.guest(`${ED}.tools.editor.open({ kind: "item", id: "st_docs" }); return true`);
    await checkSoon(() => q.guest(`return doc.activeElement === ${ED}.tools.editor.input()`), `${tag}: the field has the keyboard again`);
    await q.send('Input.insertText', { text: ' third' });
    await sleep(80);
    await q.guest('win.dispatchEvent(new win.PageTransitionEvent("pagehide", { persisted: false })); return true');
    // Mutation: drop the pagehide listener: the words never leave the field.
    await checkSoon(() => q.host(`__host.storageKeys().filter((k) => k.startsWith("board-draft:sprint-retro:")).some((k) => JSON.stringify(__host.storageGet(k)).includes(" third"))`), `${tag}: when the frame goes, the field's words are kept in the draft`);
    await q.close();
  }

  // ------------------------------------------------------------ Redo after Undo on the agent's change
  // The buttons pressed for real: Undo in the agent's notice, then Redo in "The agent’s changes to N items are undone.".
  // Redo brings the changes back as one step (no Versions drawer), the notice goes, the keyboard is on the board, and
  // the tool bar's Undo takes them away again.
  if (part('redo')) {
    for (const [surface, width, height, extra, name] of [['page', 1400, 900, {}, 'page-1400'], ['panel', 320, 800, {}, 'rail-320'], ['panel', PHONE.width, PHONE.height, { device: PHONE.device }, 'phone-390']]) {
      const tag = `${name}-dark-wb-editor-redo`;
      console.log(tag);
      const p = await open(surface, width, height, 'dark', tag, extra);
      await openBoard(p, 'sprint-retro');
      const has = () => p.guest(`return ${ED}.view.page().items.some((i) => i.id === "st_agent1")`);
      const noticeWith = (words) => p.guest(`return [...doc.querySelectorAll(".dc-wb-notice")].some((n) => n.textContent.includes(${JSON.stringify(words)}))`);
      const file = await fileBoard(p, 'sprint-retro');
      file.pages.find((pg) => pg.id === 'p_ideas').items.push({ id: 'st_agent1', type: 'sticky', x: 80, y: 420, w: 200, h: 200, text: 'Agent: owners', color: 'purple' });
      await p.host(`${ITEM}.agentWrite("sprint-retro", ${JSON.stringify(JSON.stringify(file))}); true`);
      await checkSoon(() => noticeWith('The agent changed'), `${tag}: the agent's notice`);
      check(await has(), `${tag}: the agent's sticky is on the board`);
      await p.click('.dc-wb-notice-btn', { text: 'Undo' });
      await checkSoon(() => noticeWith('are undone'), `${tag}: Undo says the changes are undone`);
      check(!(await has()), `${tag}: and the sticky is gone`);
      await p.click('.dc-wb-notice-btn', { text: 'Redo' });
      await checkSoon(has, `${tag}: Redo brings the agent's sticky back`);
      await checkSoon(async () => !(await noticeWith('are undone')), `${tag}: and the notice goes`);
      check(!(await p.guest('return [...doc.querySelectorAll(".dc-sheet-title, [role=dialog] h2")].some((t) => t.textContent.trim() === "Versions")')), `${tag}: no Versions drawer opens`);
      await checkSoon(() => p.guest('return doc.activeElement === doc.querySelector(".dc-wb-surface")'), `${tag}: the keyboard is on the board`);
      await p.shot(`${tag}-01-after-redo`);
      await p.click('.dc-wb-chrome button[aria-label^="Undo"]');
      await checkSoon(async () => !(await has()), `${tag}: the tool bar's Undo takes the agent's sticky away again`);

      // The notice's Undo, then the tool bar's Undo takes that step back: the "undone" notice goes with it (its Redo
      // would bring back what is already there). The tool bar's Redo undoes the agent's change again, with no notice.
      const has2 = () => p.guest(`return ${ED}.view.page().items.some((i) => i.id === "st_agent2")`);
      const file2 = await fileBoard(p, 'sprint-retro');
      file2.pages.find((pg) => pg.id === 'p_ideas').items.push({ id: 'st_agent2', type: 'sticky', x: 320, y: 420, w: 200, h: 200, text: 'Agent: dates', color: 'purple' });
      await p.host(`${ITEM}.agentWrite("sprint-retro", ${JSON.stringify(JSON.stringify(file2))}); true`);
      await checkSoon(() => noticeWith('The agent changed'), `${tag}: a second agent change`);
      await p.click('.dc-wb-notice-btn', { text: 'Undo' });
      await checkSoon(() => noticeWith('are undone'), `${tag}: its Undo says the changes are undone`);
      // Mutation: leave the notice when Undo takes its step back: it stays, offering a Redo of what is there.
      await p.click('.dc-wb-chrome button[aria-label^="Undo"]');
      await checkSoon(has2, `${tag}: the tool bar's Undo brings the agent's sticky back`);
      await checkSoon(async () => !(await noticeWith('are undone')), `${tag}: and the "undone" notice goes with that step`);
      await p.shot(`${tag}-02-toolbar-undo`);
      await p.click('.dc-wb-chrome button[aria-label^="Redo"]');
      await checkSoon(async () => !(await has2()), `${tag}: the tool bar's Redo undoes the agent's change again`);
      check(!(await noticeWith('are undone')) && !(await noticeWith('The agent changed')), `${tag}: with no stale notice`);
      await p.close();
    }
  }

  // ------------------------------------------------------------ an empty new topic
  // A topic made with Tab and left with nothing typed goes again, as an empty new sticky does: one undo step, Redo brings
  // it back. One with words stays, so does the empty one Enter or Tab went on from, and the central topic always.
  if (part('mapkeys')) {
    const tag = 'page-1400-dark-wb-editor-mapkeys';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await openBoard(p, 'sprint-retro');
    await p.click('.dc-wb-tab', { text: 'Risks' });
    await checkSoon(() => p.guest(`return ${ED}.view.page()?.id === "p_risks"`), `${tag}: the Risks page`);
    const count = () => p.guest(`const walk = (t) => 1 + (t.children ?? []).reduce((n, c) => n + walk(c), 0); return walk(${ED}.view.item("map_launch").root)`);
    const focusOn = () => p.guest(`return ${ED}.tools.mindmap.focus()?.topic ?? null`);
    const typing = () => p.guest(`return ${ED}.tools.editor.isOpen()`);
    const onTopic = async (id) => {
      await p.guest(`${ED}.view.setSelection(["map_launch"]); ${ED}.tools.mindmap.setFocus({ map: "map_launch", topic: ${JSON.stringify(id)} }); doc.querySelector(".dc-wb-surface").focus(); return true`);
      await sleep(150);
    };
    const n0 = await count();
    await onTopic('t_price');
    await p.key('Tab', { code: 'Tab', focus: '.dc-wb-surface' });
    await checkSoon(typing, `${tag}: Tab adds a topic ready for typing`);
    check((await count()) === n0 + 1, `${tag}: one topic more`);
    await p.key('Escape', { code: 'Escape', focus: '.dc-wb-editor-input' });
    await checkSoon(async () => (await count()) === n0, `${tag}: Escape with nothing typed takes the new topic away`);
    await checkSoon(async () => (await focusOn()) === 't_price', `${tag}: and selects the topic it was made from`);
    check(await p.guest(`return ${ED}.doc.redo()`), `${tag}: Redo brings it back`);
    await checkSoon(async () => (await count()) === n0 + 1, `${tag}: as one more topic`);
    await p.guest(`${ED}.doc.undo(); return true`);
    await checkSoon(async () => (await count()) === n0, `${tag}: and Undo takes it again`);
    // Words typed: it stays.
    await onTopic('t_price');
    await p.key('Tab', { code: 'Tab', focus: '.dc-wb-surface' });
    await checkSoon(typing, `${tag}: Tab again`);
    await typeText(p, 'Seats');
    await p.key('Escape', { code: 'Escape', focus: '.dc-wb-editor-input' });
    await checkSoon(async () => !(await typing()), `${tag}: Escape closes the field`);
    check((await count()) === n0 + 1, `${tag}: a new topic with words stays`);
    // Enter in an empty new topic finishes: it is taken back and no blank one is left behind.
    await onTopic('t_price');
    await p.key('Tab', { code: 'Tab', focus: '.dc-wb-surface' });
    await checkSoon(typing, `${tag}: Tab once more`);
    await p.key('Enter', { code: 'Enter', focus: '.dc-wb-editor-input' });
    await checkSoon(async () => !(await typing()), `${tag}: Enter on an empty topic finishes`);
    await checkSoon(async () => (await count()) === n0 + 1, `${tag}: and leaves no blank topic`);
    await checkSoon(async () => (await focusOn()) === 't_price', `${tag}: with the topic it was made from selected`);
    // The central topic is never taken away, emptied or not.
    await onTopic('t_root');
    await p.key('F2', { code: 'F2', focus: '.dc-wb-surface' });
    await checkSoon(typing, `${tag}: F2 opens the central topic`);
    await p.key('Escape', { code: 'Escape', focus: '.dc-wb-editor-input' });
    await sleep(300);
    check((await count()) === n0 + 1 && !!(await p.guest(`return ${ED}.view.item("map_launch")?.root?.id`)), `${tag}: the central topic stays`);
    await p.shot(`${tag}-01-after`);
    await p.close();
  }

  // ------------------------------------------------------------ forced colours
  // High contrast: the board's content is drawn in the system's colours (a sticky in the board's colour with an edge
  // and words in the text colour), whatever the theme was, and the selection ring is the system's highlight.
  if (part('forced')) {
    for (const theme of ['dark', 'light']) {
      const tag = `page-1400-${theme}-wb-editor-forced`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'sprint-retro');
      await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
      await sleep(600);
      // Pixels of the drawn board around the sticky, against the system colours as the browser resolves them.
      // `frame`: a world box (default: the sticky st_ship), as code that reads it in the page.
      const sampleOf = (pg, frame = `${ED}.view.itemFrame("st_ship")`) =>
        pg.guest(`
          const probe = doc.createElement("span"); probe.style.forcedColorAdjust = "none"; doc.body.append(probe);
          const rgb = (k) => { probe.style.color = k; return getComputedStyle(probe).color.match(/\\d+/g).slice(0, 3).map(Number); };
          const sys = { canvas: rgb("Canvas"), text: rgb("CanvasText") };
          probe.remove();
          const c = doc.querySelector(".dc-wb-canvas-base"); const cr = c.getBoundingClientRect(); const k = c.width / cr.width;
          const v = ${ED}.view; const f = ${frame}; const er = v.element.getBoundingClientRect();
          const a = v.toScreen({ x: f.x, y: f.y }); const b = v.toScreen({ x: f.x + f.w, y: f.y + f.h });
          const x0 = Math.round((er.left + a.x - cr.left) * k), y0 = Math.round((er.top + a.y - cr.top) * k), x1 = Math.round((er.left + b.x - cr.left) * k), y1 = Math.round((er.top + b.y - cr.top) * k);
          const data = c.getContext("2d").getImageData(x0 - 2, y0 - 2, x1 - x0 + 4, y1 - y0 + 4).data;
          const near = (px, col) => Math.abs(px[0] - col[0]) + Math.abs(px[1] - col[1]) + Math.abs(px[2] - col[2]) < 60;
          let canvas = 0, text = 0, other = 0;
          for (let i = 0; i < data.length; i += 4) { const px = [data[i], data[i + 1], data[i + 2]]; if (near(px, sys.canvas)) canvas += 1; else if (near(px, sys.text)) text += 1; else other += 1; }
          return { sys, canvas, text, other, total: data.length / 4 };`);
      await checkSoon(async () => {
        const s = await sampleOf(p);
        return s.canvas / s.total > 0.5 && s.text > 50 && s.other / s.total < 0.2;
      }, `${tag}: the sticky is drawn in the board's colour with its edge and words in the text colour`);
      const s = await sampleOf(p);
      console.log(`  forced pixels: ${JSON.stringify(s)}`);
      await p.guest(`${ED}.view.setSelection(["st_ship"]); return true`);
      await sleep(300);
      await p.shot(`${tag}-01-board`);
      // Typing keeps the system's colours too.
      await p.guest(`${ED}.tools.edit("st_ship"); return true`);
      await checkSoon(() => p.guest(`return ${ED}.tools.editor.isOpen()`), `${tag}: the sticky opens for typing`);
      const ink = await p.guest('const probe = doc.createElement("span"); probe.style.forcedColorAdjust = "none"; probe.style.color = "CanvasText"; doc.body.append(probe); const t = getComputedStyle(probe).color; probe.remove(); return { field: getComputedStyle(doc.querySelector(".dc-wb-editor")).color, text: t }');
      check(ink.field === ink.text, `${tag}: the field's words are the text colour (${JSON.stringify(ink)})`);
      await p.shot(`${tag}-02-typing`);
      await p.guest(`${ED}.tools.editor.close(); return true`);
      // A mind map's central topic: the board's colour with its words in the text colour, not a solid block.
      const rootBox = `(() => { const m = ${ED}.view.item("map_launch"); return { x: m.x + 4, y: m.y + 4, w: 135, h: 34 }; })()`;
      for (const [surface, width, height, name] of [['page', 1400, 900, 'page-1400'], ['panel', 320, 800, 'rail-320']]) {
        const q = surface === 'page' ? p : await open(surface, width, height, theme, `${name}-${theme}-wb-editor-forced-map`);
        if (q !== p) {
          await openBoard(q, 'sprint-retro');
          await q.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
        }
        await q.click('.dc-wb-tab', { text: 'Risks' });
        await checkSoon(() => q.guest(`return ${ED}.view.page()?.id === 'p_risks'`), `${name}-${theme}: forced: the Risks page`);
        await q.guest(`${ED}.view.setSelection(["map_launch"]); ${ED}.view.fit("selection"); ${ED}.view.setSelection([]); return true`);
        await sleep(600);
        const root = () => sampleOf(q, rootBox);
        await checkSoon(async () => {
          const r = await root();
          // Not a block of the text colour: mostly the board's colour, with the words (small at rail zoom) on it.
          return r.canvas / r.total > 0.5 && r.text / r.total < 0.4 && r.text + r.other > 50;
        }, `${name}-${theme}: forced: the central topic is the board's colour with words in the text colour`);
        console.log(`  root pixels (${name}): ${JSON.stringify(await root())}`);
        await q.guest(`${ED}.view.setSelection(["map_launch"]); ${ED}.tools.mindmap.setFocus({ map: "map_launch", topic: ${ED}.view.item("map_launch").root.id }); return true`);
        await sleep(300);
        await q.shot(`${name}-${theme}-wb-editor-forced-03-map`);
        if (q !== p) await q.close();
      }
      await p.close();
    }
    // A theme switch while typing: the field takes the new colours at once, as the board does.
    const tag = 'page-1400-wb-editor-theme-while-typing';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await openBoard(p, 'sprint-retro');
    await p.guest(`${ED}.tools.edit("tx_title"); return true`);
    await checkSoon(() => p.guest(`return ${ED}.tools.editor.isOpen()`), `${tag}: the title opens for typing`);
    const inkOf = () => p.guest('return getComputedStyle(doc.querySelector(".dc-wb-editor")).color');
    const darkInk = await inkOf();
    await p.host('window.__host.setTheme("light")');
    await checkSoon(async () => (await inkOf()) !== darkInk, `${tag}: the words being typed change colour with the theme (${darkInk})`);
    await p.shot(`${tag}-01-light`);
    await p.close();
  }

  // ------------------------------------------------------------ cap
  // A board at its 3,000 items: every add says the limit and changes nothing (a tool, Ctrl+D, a paste, a topic).
  if (part('cap')) {
    const tag = 'page-1400-dark-wb-editor-cap';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await openBoard(p, 'reference-board');
    const full = /This board has 3,000 items and topics, the most a board can hold\. Delete some, or move them to a new board\./;
    const said = () => p.guest('return [...doc.querySelectorAll(".dc-wb-notice")].map((n) => n.textContent).join(" | ")');
    const before = (await viewItems(p)).length;
    const far = await p.guest(`let x = -1e9; for (const i of ${ED}.view.page().items) if (typeof i.x === "number") x = Math.max(x, i.x + (i.w || 0)); return x`);
    await center(p, far + 600, 0, 0.5);
    await letter(p, 's');
    const box = await boxOf(p);
    await clickPt(p, { x: box.x + box.w / 2, y: box.y + box.h / 2 });
    await checkSoon(async () => full.test(await said()), `${tag}: a sticky placed at the cap names the limit`);
    check((await viewItems(p)).length === before, `${tag}: and nothing is added`);
    await p.shot(`${tag}-01-sticky`);
    await p.guest(`${ED}.view.setSelection([${ED}.view.page().items.find((i) => i.type === "sticky").id]); return true`);
    const clearSaid = async () => {
      await p.guest('for (const n of doc.querySelectorAll(".dc-wb-notice")) n.querySelector("button[aria-label^=Dismiss], button[aria-label^=Close]")?.click(); return true');
      await checkSoon(async () => !full.test(await said()), `${tag}: the sentence closes`);
    };
    await clearSaid();
    await p.key('d', { code: 'KeyD', ctrl: true, focus: '.dc-wb-surface' });
    await sleep(300);
    check((await viewItems(p)).length === before && full.test(await said()), `${tag}: Ctrl+D at the cap names the limit and adds nothing`);
    await clearSaid();
    await p.guest('win.__clip = new DataTransfer(); win.__clip.setData("text/plain", "one more"); return true');
    await clip(p, 'paste');
    await sleep(300);
    check((await viewItems(p)).length === before && full.test(await said()), `${tag}: a paste at the cap names the limit and adds nothing`);
    await p.close();
  }

  if (part('perf')) {
    const tag = 'page-1400-dark-wb-editor-perf';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await openBoard(p, 'reference-board');
    await p.guest(`${ED}.view.setCamera({ x: 40, y: 20, scale: 0.155 }); return true`);
    await p.waitFor(`const s = ${ED}.view.stats(); const a = s.tiles.drawn; return new Promise((r) => setTimeout(() => r(${ED}.view.stats().tiles.drawn === a ? true : null), 250))`, 'tiles to settle', 30000);
    const visible = await p.guest(`return ${ED}.view.stats().visible`);
    console.log(`  items in view: ${visible}`);
    await p.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const gesture = (kind, ms) =>
      p.guest(`
        const v = ${ED}.view;
        const el = v.element;
        const r = el.getBoundingClientRect();
        const statsFrom = v.stats().frameTotal;
        const gaps = [];
        let last = 0;
        const start = performance.now();
        let i = 0;
        return new Promise((resolve) => {
          const step = (t) => {
            if (last) gaps.push(t - last);
            last = t;
            i += 1;
            const phase = Math.sin(i / 20);
            const ev = ${JSON.stringify(kind)} === 'pan'
              ? new WheelEvent('wheel', { deltaX: 14 * phase, deltaY: 9 * Math.cos(i / 30), clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true })
              : new WheelEvent('wheel', { deltaY: 6 * phase, ctrlKey: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true });
            el.dispatchEvent(ev);
            if (performance.now() - start < ${ms}) requestAnimationFrame(step);
            else setTimeout(() => {
              const s = v.stats();
              resolve({ gaps, work: s.frames.slice(-Math.max(1, Math.min(s.frames.length, s.frameTotal - statsFrom))), visible: s.visible });
            }, 400);
          };
          requestAnimationFrame(step);
        });`);
    for (const [name, kind] of [['pan', 'pan'], ['zoom', 'zoom']]) {
      const r = await gesture(kind, 4000);
      const gapP95 = p95(r.gaps);
      const workP95 = p95(r.work);
      console.log(`  ${name} at CPU x4 (whole editor: chrome, a11y tree, pins): ${r.gaps.length} frames, frame interval p95 ${round(gapP95)} ms, draw work p95 ${round(workP95)} ms (max ${round(Math.max(...r.work, 0))}), in view ${r.visible}`);
      check(gapP95 <= 20, `${tag}: ${name} frame p95 ${round(gapP95)} ms <= 20 at CPU x4`);
    }
    await p.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await p.shot(`${tag}-01`);
    await p.close();
  }

  // ------------------------------------------------------------ leak
  if (part('leak')) {
    const tag = 'page-1400-dark-wb-editor-leak';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    // Count what stays: listeners on the window, the document and nodes still in it; frame requests; live timers and observers.
    await p.guest(`
      const listeners = new Map();
      const ids = new WeakMap();
      let nextId = 0;
      const idOf = (fn) => { if (!ids.has(fn)) ids.set(fn, ++nextId); return ids.get(fn); };
      const keyOf = (type, fn, opts) => type + ':' + idOf(fn) + ':' + (typeof opts === 'boolean' ? opts : !!opts?.capture);
      // guest() runs in the host page: patch the frame's own prototypes, not the host's.
      const proto = win.EventTarget.prototype;
      const add = proto.addEventListener;
      const remove = proto.removeEventListener;
      proto.addEventListener = function (type, fn, opts) { if (fn) { if (!listeners.has(this)) listeners.set(this, new Set()); listeners.get(this).add(keyOf(type, fn, opts)); } return add.call(this, type, fn, opts); };
      proto.removeEventListener = function (type, fn, opts) { if (fn) listeners.get(this)?.delete(keyOf(type, fn, opts)); return remove.call(this, type, fn, opts); };
      let frames = 0;
      const raf = win.requestAnimationFrame.bind(win);
      win.requestAnimationFrame = (cb) => { frames += 1; return raf(cb); };
      const timers = new Set();
      const st = win.setTimeout.bind(win); const ct = win.clearTimeout.bind(win);
      const si = win.setInterval.bind(win); const ci = win.clearInterval.bind(win);
      win.setTimeout = (fn, ms, ...a) => { const id = st((...b) => { timers.delete(id); fn(...b); }, ms, ...a); timers.add(id); return id; };
      win.clearTimeout = (id) => { timers.delete(id); ct(id); };
      const intervals = new Set();
      win.setInterval = (fn, ms, ...a) => { const id = si(fn, ms, ...a); intervals.add(id); return id; };
      win.clearInterval = (id) => { intervals.delete(id); ci(id); };
      let observers = 0;
      for (const name of ['ResizeObserver', 'IntersectionObserver', 'MutationObserver']) {
        const Base = win[name];
        win[name] = class extends Base { constructor(cb) { super(cb); this.__on = false; } observe(...a) { if (!this.__on) { this.__on = true; observers += 1; } return super.observe(...a); } disconnect() { if (this.__on) { this.__on = false; observers -= 1; } return super.disconnect(); } };
      }
      win.__leak = () => {
        let live = 0;
        for (const [target, set] of listeners) if (target === win || target === doc || (target instanceof win.Node && target.isConnected)) live += set.size;
        return { listeners: live, timers: timers.size, intervals: intervals.size, observers, frames };
      };
      return true`);
    let openCount = 0;
    const cycle = async () => {
      await openBoard(p, 'sprint-retro');
      openCount = Math.max(openCount, (await p.guest('return win.__leak()')).listeners);
      await p.guest(`${ED}.view.setSelection(['st_ship']); ${ED}.view.zoomBy(1.2); return true`);
      await letter(p, 's');
      await clickPt(p, await worldToPage(p, 300, 760));
      await typeText(p, 'Leak check');
      await closeEditor(p);
      await savedAll(p, `${tag}: the cycle's edit`);
      await back(p);
      await sleep(1500);
      return p.guest('return win.__leak()');
    };
    const first = await cycle();
    const second = await cycle();
    const third = await cycle();
    const quiet = await p.guest('const a = win.__leak().frames; return new Promise((r) => setTimeout(() => r(win.__leak().frames - a), 1000))');
    console.log(`  after leaving: ${JSON.stringify(first)} then ${JSON.stringify(second)} then ${JSON.stringify(third)}; frame requests in the next second: ${quiet}`);
    console.log(`  listeners while the board is open: ${openCount}`);
    check(openCount > 20, `${tag}: the counter sees the open editor's listeners (${openCount})`);
    check(third.listeners === second.listeners, `${tag}: opening and leaving again leaves no listener behind (${second.listeners} then ${third.listeners})`);
    check(third.observers === second.observers, `${tag}: no observer stays on (${second.observers} then ${third.observers})`);
    check(third.intervals === second.intervals && third.timers <= second.timers + 1, `${tag}: no timer keeps running (${second.timers}/${second.intervals} then ${third.timers}/${third.intervals})`);
    check(quiet === 0, `${tag}: no frame loop runs after leaving (${quiet} requests in a second)`);
    // A field left open on a still board asks for no frames: it follows the view's own frames, not a loop of its own.
    // Mutation: make the field ask for the next frame each frame again: about 60 requests in the second.
    await openBoard(p, 'sprint-retro');
    await p.guest(`${ED}.tools.editor.open({ kind: "item", id: "st_docs" }); return true`);
    await checkSoon(() => p.guest(`return doc.activeElement === ${ED}.tools.editor.input()`), `${tag}: the field is open`);
    await typeText(p, ' idle');
    await sleep(1200);
    const idle = await p.guest('const a = win.__leak().frames; return new Promise((r) => setTimeout(() => r(win.__leak().frames - a), 1000))');
    check(idle <= 2, `${tag}: an open field on a still board asks for no frames (${idle} in a second)`);
    // It still follows the board: a pan moves the field with it.
    const fieldX = () => p.guest('return Math.round(doc.querySelector(".dc-wb-editor").getBoundingClientRect().left)');
    const x0 = await fieldX();
    await p.guest(`const v = ${ED}.view; const c = v.camera(); v.setCamera({ ...c, x: c.x + 50 }); return true`);
    await checkSoon(async () => (await fieldX()) === x0 + 50, `${tag}: a pan moves the open field with the board (${x0} to ${await fieldX()})`);
    await closeEditor(p);
    await back(p);
    await p.close();
  }
};
