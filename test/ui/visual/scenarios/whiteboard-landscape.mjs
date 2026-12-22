// Visual scenario for the board editor on a short landscape screen (a phone turned on its side): the board needs room
// to draw on. Walks the sample board at 844 x 390, 667 x 375 and 932 x 430 (coarse pointer, safe-area insets at the
// sides), in dark and light, and measures instead of looking:
//   room     the largest rectangle of the board that no chrome covers (the tool bar, the page button, undo and zoom, the
//            ask box when it is open) is at least 200 px tall and at least 60% of the window wide
//   tools    every tool is reachable (in the docked row or under More tools), every control is 44 px, nothing is cut off
//   ask      the message box is out of the way until asked for; one tap on Ask opens it with the keyboard in it, and a
//            second tap on Send sends it (the prompt reaches the service); it goes away again when the user is done
//   emoji    Insert, Emoji…: the picker keeps its search in view and shows at least two whole rows of the grid
// WB_LAND=<part> runs one part, WB_LAND_SIZE=<844|667|932> one size (development only).

const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';

// The windows to walk: width, height, and the safe-area insets a phone turned on its side has at the notch side.
const SIZES = [
  { id: '844', width: 844, height: 390 },
  { id: '667', width: 667, height: 375 },
  { id: '932', width: 932, height: 430 },
];

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.WB_LAND ?? '';
  const onlySize = process.env.WB_LAND_SIZE ?? '';
  const part = (name) => only === '' || only === name;

  const open = async (size, theme, label) => {
    const device = { ...PHONE.device, insets: { top: 0, right: 34, bottom: 0, left: 34 } };
    const p = await openPage({ width: size.width, height: size.height, surface: 'panel', theme, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' }, device });
    await p.host(`${ITEM}.seed(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"blank-board\\"]")', 'the boards in the library');
    return p;
  };
  const openBoard = async (p, slug) => {
    await p.click(`[data-slug="${slug}"] button`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-frame")', `the board editor for ${slug}`, 30000);
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', `${slug} to load`, 60000);
    await sleep(500);
  };
  const tap = async (p, pt) => {
    await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pt.x, y: pt.y, id: 1 }] });
    await sleep(40);
    await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(250);
  };
  const tapOn = async (p, selector, text = null) => {
    const r = await p.rect(selector, 0, text);
    if (r === null) throw new Error(`nothing to tap: ${selector}`);
    await tap(p, { x: r.x + r.w / 2, y: r.y + r.h / 2 });
  };

  /**
   * The room the board has: the largest empty rectangle inside the board's own box once the chrome that floats over it
   * (every top-level piece of the overlay that takes a pointer, plus the ask box while it is on screen) is taken out.
   * `wide` is the widest rectangle that is at least `tall` px high; `high` the tallest that is at least `across` px wide.
   */
  const room = (p, tall, across) =>
    p.guest(`
      const view = doc.querySelector('.dc-wb-surface'); const b = view.getBoundingClientRect();
      const cut = (r) => ({ l: Math.max(b.left, r.left), t: Math.max(b.top, r.top), r: Math.min(b.right, r.right), b: Math.min(b.bottom, r.bottom) });
      const blocks = [];
      const chrome = doc.querySelector('.dc-wb-chrome');
      const walk = (el) => {
        for (const child of el.children) {
          const cs = getComputedStyle(child);
          // The hint on an empty board (and its Ask button) goes with the first item the user adds: it is not chrome to clear.
          if (cs.display === 'none' || cs.visibility === 'hidden' || child.hidden || child.classList.contains('dc-wb-empty')) continue;
          if (cs.pointerEvents !== 'none') { const r = child.getBoundingClientRect(); if (r.width > 0 && r.height > 0) blocks.push({ name: child.className.toString().split(' ')[0], ...cut(r) }); }
          else walk(child);
        }
      };
      walk(chrome);
      const ask = doc.querySelector('.dc-wb-frame > .dc-ask');
      if (ask && getComputedStyle(ask).display !== 'none') { const r = ask.getBoundingClientRect(); if (r.bottom > b.top && r.top < b.bottom) blocks.push({ name: 'ask', ...cut(r) }); }
      const obs = blocks.filter((o) => o.r - o.l > 0.5 && o.b - o.t > 0.5);
      const xs = [...new Set([b.left, b.right, ...obs.flatMap((o) => [o.l, o.r])])].sort((x, y) => x - y);
      const ys = [...new Set([b.top, b.bottom, ...obs.flatMap((o) => [o.t, o.b])])].sort((x, y) => x - y);
      let wide = 0; let high = 0; let widestH = 0; let tallestW = 0;
      for (let i = 0; i < xs.length; i += 1) for (let j = i + 1; j < xs.length; j += 1) for (let k = 0; k < ys.length; k += 1) for (let m = k + 1; m < ys.length; m += 1) {
        const w = xs[j] - xs[i]; const h = ys[m] - ys[k];
        if (obs.some((o) => o.l < xs[j] - 0.5 && o.r > xs[i] + 0.5 && o.t < ys[m] - 0.5 && o.b > ys[k] + 0.5)) continue;
        if (h >= ${tall} && w > wide) { wide = w; widestH = h; }
        if (w >= ${across} && h > high) { high = h; tallestW = w; }
      }
      return { board: { w: Math.round(b.width), h: Math.round(b.height), top: Math.round(b.top), bottom: Math.round(b.bottom) }, wide: Math.round(wide), widestH: Math.round(widestH), high: Math.round(high), tallestW: Math.round(tallestW), blocks: obs.map((o) => o.name + ':' + Math.round(o.l) + ',' + Math.round(o.t) + ',' + Math.round(o.r) + ',' + Math.round(o.b)), vw: win.innerWidth, vh: win.innerHeight };`);

  /** Every control of the chrome and the bar: nothing under 44 px, nothing outside the window. */
  const controls = (p) =>
    p.guest(`
      const out = []; const vw = win.innerWidth; const vh = win.innerHeight;
      for (const el of doc.querySelectorAll('.dc-wb-chrome button, .dc-wb-bar button, .dc-ask button, .dc-ask textarea')) {
        const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
        if (cs.display === 'none' || r.width === 0 || el.closest('[hidden]')) continue;
        // The closed message box sits off the bottom of the frame on purpose.
        if (el.closest('.dc-ask') && r.top >= vh - 1) continue;
        // A template card past the edge of the one-line strip is reached by scrolling the strip: only its height is judged.
        const strip = el.closest('.dc-wb-templates');
        const across = strip !== null && strip.scrollWidth > strip.clientWidth;
        out.push({ name: (el.getAttribute('aria-label') ?? el.textContent.trim()).slice(0, 24), w: Math.round(r.width), h: Math.round(r.height), inside: (across || (r.left >= -0.5 && r.right <= vw + 0.5)) && r.top >= -0.5 && r.bottom <= vh + 0.5 });
      }
      return out;`);

  const TOOLS = ['Select', 'Hand', 'Text', 'Sticky note', 'Section', 'Draw', 'Eraser', 'Shapes', 'Connector', 'Mind map', 'Table', 'Stickers', 'Comment'];

  for (const theme of ['dark', 'light']) {
    for (const size of SIZES) {
      if (onlySize !== '' && onlySize !== size.id) continue;
      const tag = `land-${size.id}-${theme}-wb-landscape`;
      console.log(tag);
      const p = await open(size, theme, tag);
      await openBoard(p, 'blank-board');

      // ------------------------------------------------------------ room
      if (part('room')) {
        const r = await room(p, 200, size.width * 0.6);
        console.log(`  board ${r.board.w} x ${r.board.h} (${r.board.top} to ${r.board.bottom} of ${r.vh}); widest rectangle at 200 px tall: ${r.wide} x ${r.widestH}; tallest at ${Math.round(size.width * 0.6)} px wide: ${r.tallestW} x ${r.high}; covered by ${r.blocks.join(' ')}`);
        check(r.wide >= size.width * 0.6, `${tag}: a ${Math.round(size.width * 0.6)} px wide rectangle of board that is 200 px tall has no chrome on it (widest ${r.wide} px, ${r.widestH} px tall)`);
        check(r.high >= 200, `${tag}: the clear board is at least 200 px tall (${r.high} px at ${r.tallestW} px wide)`);
        await p.shot(`${tag}-01-empty`);
        // The same with a selection: the formatting row is a layer that comes and goes, so the board is measured without it too.
        const rails = await p.guest(`const t = doc.querySelector('.dc-wb-toolbar'); const v = doc.querySelector('.dc-wb-surface').getBoundingClientRect(); const tr = t.getBoundingClientRect(); return { toolbarTop: Math.round(tr.top), boardBottom: Math.round(v.bottom), toolbarH: Math.round(tr.height) }`);
        check(rails.toolbarTop >= rails.boardBottom - 1, `${tag}: the tool bar is docked under the board, not over it (bar from ${rails.toolbarTop}, board to ${rails.boardBottom})`);
      }

      // ------------------------------------------------------------ tools
      if (part('tools')) {
        const list = await controls(p);
        const small = list.filter((c) => c.w < 43.5 || c.h < 43.5);
        check(small.length === 0, `${tag}: every control is at least 44 px (${small.map((c) => `${c.name} ${c.w}x${c.h}`).join(', ') || 'all'})`);
        const outside = list.filter((c) => !c.inside);
        check(outside.length === 0, `${tag}: every control is inside the window (${outside.map((c) => c.name).join(', ') || 'all'})`);
        const inRow = await p.guest('return [...doc.querySelectorAll(".dc-wb-toolbar [data-tool]")].map((b) => b.getAttribute("aria-label") ?? b.title)');
        await tapOn(p, '.dc-wb-tool[data-tool="more"], .dc-wb-tool[aria-label="More tools"]').catch(() => undefined);
        await sleep(250);
        const more = await p.guest('return [...doc.querySelectorAll(".dc-popup [role=menuitem], .oc-sdk-popup [role=menuitem]")].map((i) => i.textContent.trim())');
        // The Shapes button wears the shape last used (Rectangle at first).
        const names = (name) => (name === 'Shapes' ? ['Shapes', 'Rectangle', 'Rounded rectangle', 'Ellipse', 'Diamond'] : [name]);
        const found = TOOLS.filter((name) => names(name).some((n) => inRow.some((t) => t.startsWith(n)) || more.some((t) => t.startsWith(n))));
        check(found.length === TOOLS.length, `${tag}: all ${TOOLS.length} tools are in the row or under More tools (missing ${TOOLS.filter((t) => !found.includes(t)).join(', ') || 'none'}; row ${inRow.join(' | ')}; more ${more.join(' | ')})`);
        await p.shot(`${tag}-02-more`);
        const menuBox = await p.guest(`const m = doc.querySelector('.dc-popup, .oc-sdk-popup'); if (!m) return null; const r = m.getBoundingClientRect(); return { t: Math.round(r.top), b: Math.round(r.bottom), l: Math.round(r.left), r: Math.round(r.right), scrolls: m.scrollHeight > m.clientHeight + 1, vh: win.innerHeight, vw: win.innerWidth }`);
        check(menuBox !== null && menuBox.t >= 0 && menuBox.b <= menuBox.vh && menuBox.l >= 0 && menuBox.r <= menuBox.vw, `${tag}: the More tools menu is inside the window (${JSON.stringify(menuBox)})`);
        await p.key('Escape');
        await sleep(200);
      }

      // ------------------------------------------------------------ ask
      if (part('ask')) {
        const closed = await p.guest(`const a = doc.querySelector('.dc-wb-frame > .dc-ask'); const r = a.getBoundingClientRect(); const b = doc.querySelector('.dc-wb-surface').getBoundingClientRect(); return { top: Math.round(r.top), vh: win.innerHeight, overBoard: r.top < b.bottom && r.bottom > b.top }`);
        check(closed.top >= closed.vh - 1 && !closed.overBoard, `${tag}: the message box is out of the way until asked for (top ${closed.top} of ${closed.vh})`);
        // Tap 1: Ask. The box opens and has the keyboard.
        await tapOn(p, '.dc-wb-ask');
        await sleep(400);
        const opened = await p.guest(`const a = doc.querySelector('.dc-wb-frame > .dc-ask'); const r = a.getBoundingClientRect(); const t = doc.querySelector('.dc-ask-input').getBoundingClientRect(); const s = [...a.querySelectorAll('button')].find((n) => n.textContent.trim() === 'Send').getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), vh: win.innerHeight, h: Math.round(r.height), focus: doc.activeElement === doc.querySelector('.dc-ask-input'), field: Math.round(t.height), send: [Math.round(s.width), Math.round(s.height)], sendIn: s.left >= 0 && s.right <= win.innerWidth && s.top >= 0 && s.bottom <= win.innerHeight, fieldIn: t.left >= 0 && t.right <= win.innerWidth && t.width >= 120 }`);
        check(opened.top >= 0 && opened.bottom <= opened.vh && opened.focus, `${tag}: one tap on Ask opens the message box, inside the window, with the keyboard in it (${opened.top} to ${opened.bottom} of ${opened.vh}, ${opened.h} px tall)`);
        check(opened.field >= 44 && opened.send[0] >= 44 && opened.send[1] >= 44 && opened.sendIn && opened.fieldIn, `${tag}: the field and Send are 44 px and in view (field ${opened.field} px, Send ${opened.send.join(' x ')})`);
        const clear = await p.guest(`const a = doc.querySelector('.dc-wb-frame > .dc-ask').getBoundingClientRect(); const t = doc.querySelector('.dc-wb-toolbar').getBoundingClientRect(); return { askBottom: Math.round(a.bottom), toolbarTop: Math.round(t.top) }`);
        check(clear.askBottom <= clear.toolbarTop + 1, `${tag}: open, the message box sits above the tool bar, so the tools stay in reach (box to ${clear.askBottom}, bar from ${clear.toolbarTop})`);
        await p.send('Input.insertText', { text: 'Group these into themes' });
        await sleep(150);
        await p.shot(`${tag}-03-ask`);
        // Tap 2: Send.
        await tapOn(p, '.dc-ask button', 'Send');
        await checkSoon(async () => (await p.host(`JSON.stringify(${ITEM}.lastPrompt())`)) !== 'null', `${tag}: two taps (Ask, Send) get the message to the service`);
        const prompt = JSON.parse(await p.host(`JSON.stringify(${ITEM}.lastPrompt())`));
        check(prompt?.purpose === 'ask' && prompt?.text === 'Group these into themes', `${tag}: it is the message that was typed (${prompt?.text})`);
        await checkSoon(() => p.guest('return /chat/i.test(doc.querySelector(".dc-ask-status")?.textContent ?? "") && doc.querySelector(".dc-ask-status").getBoundingClientRect().top < win.innerHeight'), `${tag}: the box says where the message went, in view`);
        await p.shot(`${tag}-04-sent`);
        // Done: a tap on the board closes it again and the board has its room back.
        const box = await p.guest('const r = doc.querySelector(".dc-wb-surface").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height * 0.45 }');
        await tap(p, box);
        // The confirmation stays for a few seconds, then the box is gone.
        await checkSoon(() => p.guest('return doc.querySelector(".dc-wb-frame > .dc-ask").getBoundingClientRect().top >= win.innerHeight - 1'), `${tag}: a tap on the board and a few seconds later the message box is closed again`, 10000);
        const after = await room(p, 200, size.width * 0.6);
        check(after.wide >= size.width * 0.6 && after.high >= 200, `${tag}: with the box closed the board has its room (${after.wide} px wide, ${after.high} px tall)`);
      }

      // ------------------------------------------------------------ emoji
      if (part('emoji')) {
        await tapOn(p, '.dc-wb-tool[data-tool="insert"]');
        await sleep(250);
        await tapOn(p, '.dc-popup [role="menuitem"], .oc-sdk-popup [role="menuitem"]', 'Emoji');
        await p.waitFor('return !!doc.querySelector(".dc-wb-emoji-pop") && doc.querySelectorAll(".dc-wb-emoji-cell").length > 0', 'the emoji picker with its grid');
        await sleep(300);
        const e = await p.guest(`
          const pop = doc.querySelector('.dc-wb-emoji-pop'); const pr = pop.getBoundingClientRect();
          const scroll = doc.querySelector('.dc-wb-emoji-scroll'); const sr = scroll.getBoundingClientRect();
          const search = doc.querySelector('.dc-wb-emoji-search').getBoundingClientRect();
          const inside = (r) => r.top >= pr.top - 0.5 && r.bottom <= pr.bottom + 0.5 && r.top >= sr.top - 0.5 && r.bottom <= sr.bottom + 0.5 && r.top >= 0 && r.bottom <= win.innerHeight && r.left >= sr.left - 0.5 && r.right <= sr.right + 0.5;
          const whole = [...doc.querySelectorAll('.dc-wb-emoji-cell')].map((c) => c.getBoundingClientRect()).filter(inside);
          const rows = new Set(whole.map((r) => Math.round(r.top)));
          const tab = doc.querySelector('.dc-wb-emoji-tab').getBoundingClientRect();
          return { tabH: Math.round(tab.height), tabIn: tab.top >= pr.top && tab.bottom <= pr.bottom && tab.bottom <= win.innerHeight, pop: [Math.round(pr.top), Math.round(pr.bottom), Math.round(pr.height)], grid: [Math.round(sr.top), Math.round(sr.bottom), Math.round(sr.height)], vh: win.innerHeight, whole: whole.length, rows: rows.size, searchIn: search.top >= pr.top && search.bottom <= pr.bottom && search.top >= 0 && search.bottom <= win.innerHeight, cell: Math.round(doc.querySelector('.dc-wb-emoji-cell').getBoundingClientRect().height) };`);
        console.log(`  picker ${e.pop[2]} px tall (${e.pop[0]} to ${e.pop[1]} of ${e.vh}); grid ${e.grid[2]} px; ${e.whole} whole cells in ${e.rows} rows`);
        check(e.pop[0] >= 0 && e.pop[1] <= e.vh, `${tag}: the picker is inside the window (${e.pop[0]} to ${e.pop[1]} of ${e.vh})`);
        check(e.searchIn, `${tag}: the search field stays in view`);
        check(e.tabH >= 44 && e.tabIn, `${tag}: the group tabs keep their 44 px and stay in view (${e.tabH} px)`);
        check(e.whole >= 8 && e.rows >= 2, `${tag}: at least two whole rows of emoji show, each cell fully inside the grid and the window (${e.whole} whole cells in ${e.rows} rows)`);
        await p.shot(`${tag}-05-emoji`);
        await p.key('Escape');
      }
      await p.close();

      // ------------------------------------------------------------ a selection: the formatting row comes over the foot of the board
      if (part('selected') && theme === 'dark') {
        const stag = `land-${size.id}-${theme}-wb-landscape-selected`;
        console.log(stag);
        const s = await open(size, theme, stag);
        await openBoard(s, 'sprint-retro');
        await s.guest(`const v = ${ED}.view; const r = v.element.getBoundingClientRect(); v.setCamera({ x: 20, y: 10, scale: 0.5 }); v.setSelection(['st_ship']); return true`);
        await sleep(500);
        await s.waitFor('return !!doc.querySelector(".dc-wb-format:not([hidden])")', 'the formatting row');
        const r = await room(s, 200, size.width * 0.6);
        console.log(`  with an item selected: board ${r.board.w} x ${r.board.h}; widest at 200 px tall ${r.wide} x ${r.widestH}; tallest at ${Math.round(size.width * 0.6)} px wide ${r.tallestW} x ${r.high}; covered by ${r.blocks.join(' ')}`);
        check(r.high >= 200, `${stag}: with an item selected the clear board is still at least 200 px tall at 60% of the width (${r.high} px at ${r.tallestW} px wide)`);
        const list = await controls(s);
        const small = list.filter((c) => c.w < 43.5 || c.h < 43.5);
        check(small.length === 0, `${stag}: every control is 44 px with the formatting row on show (${small.map((c) => `${c.name} ${c.w}x${c.h}`).join(', ') || 'all'})`);
        await s.shot(`${stag}-01`);
        await s.close();
      }
    }
  }
};
