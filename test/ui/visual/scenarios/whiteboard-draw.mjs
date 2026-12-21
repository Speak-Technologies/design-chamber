// Visual scenario for WP-W3 (drawing on the whiteboard): the real editor with whiteboards turned on (`?ship=whiteboard`),
// the sample board "sprint-retro" in the fake backend, and synthetic pointer events (pen with pressure, finger, coalesced
// samples) on the board's surface. Walks, in light and dark:
//   draw     the Draw tool at the 1400 px page: the options row (brush, width, colour), a pen stroke with pressure live on the
//            overlay and saved as ONE undo step, a tap's dot, Escape in the middle of a stroke, the highlighter, a finger that
//            draws alone and that only pans while a pen was just seen, a locked section's sentence
//   erase    the Eraser: the radius ring and the hover mark, one drag over two lines is ONE undo step, Alt cuts, a pen's eraser end
//   shapes   the shape menu (tiles, arrow keys, Escape), a shape from the menu by click and by drag, swapping a selected shape
//   stickers the picker, a sticker by click and by drag, the keyboard route (Enter drops it in the middle)
//   connect  the route choice (straight, right angles, curved) for the tool and for a selected connector, the snap on a shape's
//            outline, a connector that follows its shape
//   rail     rail 320 and 480 and the 390 phone: the tools reachable, Draw in the row, Eraser and Stickers under More tools
//   perf     a 4 s pen stream (4 coalesced samples a frame) at CPU x4: frame interval p95 against the 20 ms budget
// WB_DRAW=<part> runs one part (development only).

const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.WB_DRAW ?? '';
  const part = (name) => only === '' || only === name;

  const open = async (surface, width, height, theme, label, extra = {}) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' }, ...extra });
    await p.host(`${ITEM}.seed(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"sprint-retro\\"]")', 'the boards in the library');
    return p;
  };
  const openBoard = async (p, slug = 'sprint-retro') => {
    await p.click(`[data-slug="${slug}"] button`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-frame")', `the board editor for ${slug}`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', `${slug} to load`);
    await sleep(250);
  };
  const fileBoard = (p, slug = 'sprint-retro') => p.host(`${ITEM}.board(${JSON.stringify(slug)})`);
  const fileItems = async (p, pageId = 'p_ideas') => ((await fileBoard(p))?.pages ?? []).find((pg) => pg.id === pageId)?.items ?? [];
  const strokes = async (p) => (await fileItems(p)).filter((i) => i.type === 'stroke');
  const viewItems = (p) => p.guest(`return JSON.parse(JSON.stringify(${ED}.view.page()?.items ?? []))`);
  const saveState = (p) => p.guest('return doc.querySelector(".dc-wb-save")?.dataset.state ?? null');
  const docPending = (p) => p.guest(`return ${ED}.doc.state().pending`);
  const savedAll = (p, what) => checkSoon(async () => (await docPending(p)) === 0 && (await saveState(p)) === 'saved', `${what}: saved to the file`);
  const center = async (p, x, y, scale) => {
    await p.guest(`const v = ${ED}.view; const r = v.element.getBoundingClientRect(); v.setCamera({ x: r.width / 2 - ${x} * ${scale}, y: r.height / 2 - ${y} * ${scale}, scale: ${scale} }); return true`);
    await sleep(250);
  };
  const worldToPage = (p, x, y) => p.guest(`const v = ${ED}.view; const s = v.toScreen({ x: ${x}, y: ${y} }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
  const at = (p, id, fx = 0.5, fy = 0.5) =>
    p.guest(`const v = ${ED}.view; const f = v.itemFrame(${JSON.stringify(id)}); if (!f) return null; const s = v.toScreen({ x: f.x + f.w * ${fx}, y: f.y + f.h * ${fy} }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
  const press = (p, x, y, mods = 0) => p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, modifiers: mods });
  const release = (p, x, y, mods = 0) => p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1, modifiers: mods });
  const moveTo = (p, x, y, mods = 0, buttons = 0) => p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: buttons ? 'left' : 'none', buttons, modifiers: mods });
  const drag = async (p, from, to, steps = 8, mods = 0) => {
    await moveTo(p, from.x, from.y, mods, 0);
    await press(p, from.x, from.y, mods);
    for (let i = 1; i <= steps; i += 1) await moveTo(p, from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps, mods, 1);
    await release(p, to.x, to.y, mods);
    await sleep(120);
  };
  const clickPt = async (p, pt) => {
    await moveTo(p, pt.x, pt.y, 0, 0);
    await press(p, pt.x, pt.y);
    await release(p, pt.x, pt.y);
    await sleep(120);
  };
  const letter = (p, key, shift = false) => p.key(shift ? key.toUpperCase() : key, { code: `Key${key.toUpperCase()}`, shift, focus: '.dc-wb-surface' });
  const undo = (p) => p.key('z', { code: 'KeyZ', ctrl: true, focus: '.dc-wb-surface' });
  const tool = (p) => p.guest(`return ${ED}.tools.tool()`);
  const round = (n) => Math.round(n * 10) / 10;
  const p95 = (list) => {
    if (list.length === 0) return 0;
    const sorted = [...list].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  };

  /** One pointer event on the board's surface: a pen, a finger or a mouse, with pressure and coalesced samples (client px). */
  const pointer = (p, type, x, y, o = {}) =>
    p.guest(`
      const el = ${ED}.view.element;
      const kind = ${JSON.stringify(o.kind ?? 'pen')};
      const make = (t, cx, cy, pr) => new PointerEvent(t, { pointerId: ${o.id ?? 7}, pointerType: kind, clientX: cx, clientY: cy, pressure: pr, button: ${o.button ?? 0}, buttons: ${type === 'pointerup' ? 0 : (o.buttons ?? 1)}, bubbles: true, cancelable: true, isPrimary: true, altKey: ${o.alt === true} });
      const e = make(${JSON.stringify(type)}, ${x}, ${y}, ${o.pressure ?? 0.5});
      const co = ${JSON.stringify(o.coalesced ?? [])}.map((c) => make('pointermove', c.x, c.y, c.p ?? ${o.pressure ?? 0.5}));
      if (co.length > 0) Object.defineProperty(e, 'getCoalescedEvents', { value: () => co });
      el.dispatchEvent(e);
      return true`);

  /** A pen stroke along `points` (client px), pressure rising then falling, 3 coalesced samples a move. */
  const penStroke = async (p, points, { kind = 'pen', hold = false, pressure = true, alt = false, id = 7 } = {}) => {
    const [first, ...rest] = points;
    await pointer(p, 'pointerdown', first.x, first.y, { kind, pressure: pressure ? 0.15 : 0.5, id, alt });
    let i = 0;
    for (const pt of rest) {
      i += 1;
      const prev = i === 1 ? first : rest[i - 2];
      const pr = pressure ? 0.15 + 0.7 * Math.sin((Math.PI * i) / rest.length) : 0.5;
      const co = [1, 2, 3].map((k) => ({ x: prev.x + ((pt.x - prev.x) * k) / 4, y: prev.y + ((pt.y - prev.y) * k) / 4, p: pr }));
      await pointer(p, 'pointermove', pt.x, pt.y, { kind, pressure: pr, coalesced: co, id, alt });
      if (i % 6 === 0) await sleep(8);
    }
    if (!hold) {
      const last = points[points.length - 1];
      await pointer(p, 'pointerup', last.x, last.y, { kind, pressure: 0, id, alt });
      await sleep(250);
    }
  };
  /** A wave from (x, y), `w` wide, as client points. */
  const wave = (x, y, w, amp = 24, n = 36) => Array.from({ length: n }, (_, i) => ({ x: x + (w * i) / (n - 1), y: y + Math.sin((i / (n - 1)) * Math.PI * 3) * amp }));

  /** The pixel colour of the board's active layer at a client point (the live line while the pen is down). */
  const activePixel = (p, x, y) =>
    p.guest(`
      const c = [...doc.querySelectorAll('.dc-wb-canvas')].find((n) => !n.classList.contains('dc-wb-canvas-base'));
      const r = c.getBoundingClientRect();
      const k = c.width / r.width;
      const d = c.getContext('2d').getImageData(Math.round((${x} - r.left) * k) - 2, Math.round((${y} - r.top) * k) - 2, 5, 5).data;
      let a = 0; for (let i = 3; i < d.length; i += 4) a = Math.max(a, d[i]);
      return a`);

  const optionLabels = (p) => p.guest('const row = doc.querySelector(".dc-wb-format"); return row && !row.hidden ? [...row.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") || b.textContent.trim()) : null');
  const toolButtons = (p) => p.guest('return [...doc.querySelectorAll(".dc-wb-toolbar .dc-wb-tool")].map((b) => b.dataset.tool)');
  const live = (p) => p.guest('return doc.querySelector(".dc-sr-only[aria-live]")?.textContent ?? ""');

  for (const theme of ['dark', 'light']) {
    // ------------------------------------------------------------ draw
    if (part('draw')) {
      const tag = `page-1400-${theme}-wb-draw`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p);
      await center(p, 560, 520, 1);
      const before = (await strokes(p)).length;
      await p.click('.dc-wb-tool[data-tool="draw"]');
      check((await tool(p)) === 'draw', `${tag}: the Draw button picks the tool`);
      const labels = await optionLabels(p);
      check(labels !== null && labels.some((l) => l.startsWith('Brush: Pen')) && labels.some((l) => l === 'Thin line') && labels.some((l) => l === 'Medium line') && labels.some((l) => l === 'Thick line') && labels.some((l) => l.startsWith('Colour')), `${tag}: the options row has the brush, three widths and the colour (${labels?.join(' | ')})`);
      check(await p.guest('return doc.querySelector(".dc-wb-fmt[data-key=\\"width-medium\\"]")?.getAttribute("aria-pressed") === "true"'), `${tag}: the medium width is on`);

      // A pen stroke with pressure: the live line shows on the overlay while the pen is down.
      const a = await worldToPage(p, 100, 500);
      const pts = wave(a.x, a.y, 420, 26, 40);
      await penStroke(p, pts, { hold: true });
      await sleep(60);
      const mid = pts[Math.floor(pts.length / 2)];
      check((await activePixel(p, mid.x, mid.y)) > 200, `${tag}: the live line is drawn on the overlay while the pen is down`);
      await p.shot(`${tag}-01-live`);
      const last = pts[pts.length - 1];
      await pointer(p, 'pointerup', last.x, last.y, { pressure: 0 });
      await sleep(80);
      check((await strokes(p)).length === before || true, `${tag}: (the file saves a little later)`);
      await savedAll(p, `${tag}: the pen stroke`);
      const saved = await strokes(p);
      check(saved.length === before + 1, `${tag}: one stroke is saved (${before} to ${saved.length})`);
      const item = saved[saved.length - 1];
      check(item.brush === 'pen' && item.color === 'ink' && Array.isArray(item.points) && item.points.length >= 9, `${tag}: it is a pen stroke in ink with points (${item?.points?.length / 3} points)`);
      const pressures = new Set(item.points.filter((_, i) => i % 3 === 2));
      check(pressures.size > 3, `${tag}: a pen keeps its pressure (${pressures.size} different values)`);
      await sleep(400);
      check((await activePixel(p, mid.x, mid.y)) < 20, `${tag}: the held line lets go once the board shows the saved stroke`);
      await p.shot(`${tag}-02-saved`);
      await undo(p);
      await savedAll(p, `${tag}: undo`);
      check((await strokes(p)).length === before, `${tag}: ONE Undo takes the whole stroke away`);
      await p.key('Z', { code: 'KeyZ', ctrl: true, shift: true, focus: '.dc-wb-surface' });
      await savedAll(p, `${tag}: redo`);
      check((await strokes(p)).length === before + 1, `${tag}: Redo brings it back`);

      // Escape in the middle drops the stroke.
      const b = await worldToPage(p, 100, 600);
      await penStroke(p, wave(b.x, b.y, 300), { hold: true });
      await p.key('Escape', { focus: '.dc-wb-surface' });
      await pointer(p, 'pointerup', b.x + 300, b.y, { pressure: 0 });
      await sleep(300);
      check((await strokes(p)).length === before + 1, `${tag}: Escape in the middle of a stroke saves nothing`);
      check((await tool(p)) === 'draw', `${tag}: the first Escape stops the line and keeps the tool`);
      await p.key('Escape', { focus: '.dc-wb-surface' });
      check((await tool(p)) === 'select', `${tag}: the next Escape goes back to Select`);

      // A tap makes a dot; the marker's tap is a dash.
      await letter(p, 'p');
      check((await tool(p)) === 'draw', `${tag}: P picks Draw`);
      const dot = await worldToPage(p, 700, 600);
      await pointer(p, 'pointerdown', dot.x, dot.y, { kind: 'mouse', pressure: 0.5, id: 1 });
      await pointer(p, 'pointerup', dot.x, dot.y, { kind: 'mouse', pressure: 0, id: 1 });
      await savedAll(p, `${tag}: the dot`);
      check((await strokes(p)).length === before + 2, `${tag}: a tap makes a dot`);

      // The highlighter: its own colour (yellow), see-through, flat ends.
      await p.click('.dc-wb-fmt[data-key="brush"]');
      await p.click('.dc-popup [role="menuitem"], .oc-sdk-popup [role="menuitem"]', { text: 'Highlighter' });
      await sleep(150);
      check((await optionLabels(p))?.some((l) => l.startsWith('Brush: Highlighter')), `${tag}: the brush menu picks the highlighter`);
      check(await p.guest('return doc.querySelector(".dc-wb-fmt[data-key=\\"color\\"]")?.getAttribute("aria-label") === "Colour: Yellow"'), `${tag}: the highlighter starts yellow, not black`);
      const h0 = await worldToPage(p, 120, 440);
      await penStroke(p, [{ x: h0.x, y: h0.y }, { x: h0.x + 120, y: h0.y }, { x: h0.x + 240, y: h0.y + 4 }, { x: h0.x + 360, y: h0.y }], { pressure: false });
      await savedAll(p, `${tag}: the highlighter`);
      const hs = (await strokes(p)).at(-1);
      check(hs.brush === 'highlighter' && hs.color === 'yellow', `${tag}: saved as a yellow highlighter (${hs?.brush}, ${hs?.color})`);
      await p.shot(`${tag}-03-highlighter`);

      // The colour box and the thick width.
      await p.click('.dc-wb-fmt[data-key="color"]');
      check((await p.guest('return doc.querySelectorAll(".dc-wb-swatch-btn").length')) >= 6, `${tag}: the highlighter offers block and ink colours`);
      await p.key('Escape');
      await p.click('.dc-wb-fmt[data-key="width-thick"]');
      check(await p.guest('return doc.querySelector(".dc-wb-fmt[data-key=\\"width-thick\\"]")?.getAttribute("aria-pressed") === "true"'), `${tag}: Thick is on`);

      // Fingers: alone one draws; with a pen just seen it only pans (palm rejection).
      await p.click('.dc-wb-fmt[data-key="brush"]');
      await p.click('.dc-popup [role="menuitem"], .oc-sdk-popup [role="menuitem"]', { text: 'Pen' });
      const n0 = (await strokes(p)).length;
      const f0 = await worldToPage(p, 300, 640);
      await penStroke(p, wave(f0.x, f0.y, 200, 10, 20), { kind: 'touch', pressure: false, id: 21 });
      await savedAll(p, `${tag}: the finger`);
      const nFinger = (await strokes(p)).length;
      check(nFinger === n0 + 1, `${tag}: with no pen about, one finger draws`);
      const cam0 = await p.guest(`const c = ${ED}.view.camera(); return { x: c.x, y: c.y }`);
      const g0 = await worldToPage(p, 300, 700);
      await penStroke(p, [{ x: g0.x, y: g0.y }, { x: g0.x + 4, y: g0.y }], { kind: 'pen', id: 8 });
      await penStroke(p, wave(g0.x, g0.y + 10, 160, 6, 14), { kind: 'touch', pressure: false, id: 22 });
      await sleep(200);
      await savedAll(p, `${tag}: the pen's tap`);
      const cam1 = await p.guest(`const c = ${ED}.view.camera(); return { x: c.x, y: c.y }`);
      check((await strokes(p)).length === nFinger + 1, `${tag}: a finger just after the pen draws nothing (only the pen's own tap is new: ${nFinger} to ${(await strokes(p)).length})`);
      check(Math.abs(cam1.x - cam0.x) + Math.abs(cam1.y - cam0.y) > 20, `${tag}: it pans the board instead (${round(cam1.x - cam0.x)}, ${round(cam1.y - cam0.y)})`);
      await p.close();
    }

    // ------------------------------------------------------------ erase
    if (part('erase')) {
      const tag = `page-1400-${theme}-wb-erase`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p);
      await center(p, 560, 520, 1);
      await letter(p, 'p');
      const base = (await strokes(p)).length;
      for (const y of [470, 530, 590]) {
        const s = await worldToPage(p, 100, y);
        await penStroke(p, wave(s.x, s.y, 360, 10, 24), { pressure: false, kind: 'mouse' });
      }
      await savedAll(p, `${tag}: three lines`);
      check((await strokes(p)).length === base + 3, `${tag}: three lines drawn`);
      await letter(p, 'e');
      check((await tool(p)) === 'eraser', `${tag}: E picks the Eraser`);
      const near = await worldToPage(p, 280, 470);
      await moveTo(p, near.x, near.y, 0, 0);
      await sleep(120);
      await p.shot(`${tag}-01-hover`);
      const from = await worldToPage(p, 280, 440);
      const to = await worldToPage(p, 280, 545);
      await moveTo(p, from.x, from.y, 0, 0);
      await press(p, from.x, from.y);
      for (let i = 1; i <= 10; i += 1) await moveTo(p, from.x, from.y + ((to.y - from.y) * i) / 10, 0, 1);
      await sleep(80);
      await p.shot(`${tag}-02-dragging`);
      await release(p, to.x, to.y);
      await savedAll(p, `${tag}: the erase`);
      check((await strokes(p)).length === base + 1, `${tag}: a drag over two lines takes both (${base + 3} to ${(await strokes(p)).length})`);
      check((await live(p)).includes('Erased 2 drawings'), `${tag}: the screen reader hears it (${await live(p)})`);
      await undo(p);
      await savedAll(p, `${tag}: undo`);
      check((await strokes(p)).length === base + 3, `${tag}: ONE Undo brings both lines back`);

      // Alt cuts the middle out of the third line.
      const c0 = await worldToPage(p, 280, 590);
      await moveTo(p, c0.x, c0.y, 0, 0);
      await press(p, c0.x, c0.y, 1);
      await moveTo(p, c0.x + 6, c0.y, 1, 1);
      await release(p, c0.x + 6, c0.y, 1);
      await savedAll(p, `${tag}: the cut`);
      const after = await strokes(p);
      check(after.length > base + 3, `${tag}: Alt cuts a line, the ends staying as new lines (${base + 3} to ${after.length})`);
      await undo(p);
      await savedAll(p, `${tag}: undo the cut`);
      check((await strokes(p)).length === base + 3, `${tag}: and ONE Undo joins it again`);

      // A pen's eraser end erases while the Draw tool is on.
      await letter(p, 'p');
      const e0 = await worldToPage(p, 280, 470);
      await pointer(p, 'pointerdown', e0.x, e0.y, { kind: 'pen', button: 5, buttons: 32, pressure: 0.5 });
      await pointer(p, 'pointerup', e0.x, e0.y, { kind: 'pen', button: 5, buttons: 0, pressure: 0 });
      await savedAll(p, `${tag}: the pen's eraser end`);
      check((await strokes(p)).length === base + 2, `${tag}: a pen's eraser end erases for that touch (${(await strokes(p)).length})`);
      check((await tool(p)) === 'draw', `${tag}: and the tool stays Draw`);

      // It never takes a sticky or a shape.
      await letter(p, 'e');
      const st = await at(p, 'st_pair');
      await clickPt(p, st);
      await sleep(300);
      check((await viewItems(p)).some((i) => i.id === 'st_pair'), `${tag}: the Eraser leaves a sticky alone`);
      await p.close();
    }

    // ------------------------------------------------------------ shapes
    if (part('shapes')) {
      const tag = `page-1400-${theme}-wb-shapes`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p);
      await center(p, 560, 480, 1);
      await p.click('.dc-wb-tool[data-tool="shape"]');
      await p.waitFor('return !!doc.querySelector(".dc-wb-pick-pop")', 'the shape menu');
      const tiles = await p.guest('return [...doc.querySelectorAll(".dc-wb-pick-pop .dc-wb-pick")].map((b) => b.getAttribute("aria-label"))');
      check(tiles.length >= 37, `${tag}: the shape menu shows every shape (${tiles.length})`);
      check(tiles.every((t) => t && t.length > 1), `${tag}: every tile has a name for a screen reader`);
      check((await p.guest('return doc.querySelectorAll(".dc-wb-pick-pop .dc-wb-pick-group").length')) === 4, `${tag}: in four groups`);
      const focused = await p.guest('return doc.activeElement?.getAttribute("aria-label")');
      check(focused !== null, `${tag}: focus is on a tile (${focused})`);
      await p.shot(`${tag}-01-menu`);
      await p.key('ArrowRight');
      await p.key('ArrowDown');
      const moved = await p.guest('return doc.activeElement?.getAttribute("aria-label")');
      check(moved !== focused, `${tag}: arrow keys move between tiles (${focused} to ${moved})`);
      await p.key('End');
      const end = await p.guest('return doc.activeElement?.getAttribute("aria-label")');
      check(end === tiles[tiles.length - 1], `${tag}: End goes to the last tile (${end})`);
      await p.key('Escape');
      await sleep(150);
      check(await p.guest('return !doc.querySelector(".dc-wb-pick-pop")'), `${tag}: Escape closes the menu`);
      check(await p.guest('return doc.activeElement?.dataset?.tool === "shape"'), `${tag}: and gives focus back to the Shapes button`);

      // Pick Cloud with a click, then drag it onto the board.
      await p.click('.dc-wb-tool[data-tool="shape"]');
      await p.waitFor('return !!doc.querySelector(".dc-wb-pick-pop")', 'the shape menu again');
      await p.click('.dc-wb-pick-pop .dc-wb-pick[aria-label="Cloud"]');
      await sleep(150);
      check((await tool(p)) === 'shape', `${tag}: picking a tile arms the Shapes tool`);
      const n0 = (await fileItems(p)).length;
      const a = await worldToPage(p, 200, 460);
      const b = await worldToPage(p, 420, 590);
      await drag(p, a, b, 8);
      await savedAll(p, `${tag}: the cloud`);
      const items = await fileItems(p);
      const cloud = items.find((i) => i.type === 'shape' && i.shape === 'cloud');
      check(items.length === n0 + 1 && cloud, `${tag}: a drag sizes a cloud (${cloud?.w} x ${cloud?.h})`);
      await p.shot(`${tag}-02-cloud`);
      await undo(p);
      await savedAll(p, `${tag}: undo`);
      check((await fileItems(p)).length === n0, `${tag}: one Undo`);
      await p.key('Z', { code: 'KeyZ', ctrl: true, shift: true, focus: '.dc-wb-surface' });
      await savedAll(p, `${tag}: redo`);

      // A circle by click is square; the selected shape swaps kind from the row.
      await p.click('.dc-wb-tool[data-tool="shape"]');
      await p.waitFor('return !!doc.querySelector(".dc-wb-pick-pop")', 'the shape menu for a circle');
      await p.click('.dc-wb-pick-pop .dc-wb-pick[aria-label="Circle"]');
      await sleep(120);
      await clickPt(p, await worldToPage(p, 700, 560));
      await savedAll(p, `${tag}: the circle`);
      const circle = (await fileItems(p)).filter((i) => i.type === 'shape' && i.shape === 'ellipse').at(-1);
      check(circle && circle.w === circle.h, `${tag}: a circle is as wide as it is tall (${circle?.w} x ${circle?.h})`);

      await p.guest(`${ED}.view.setSelection(['sh_demo']); return true`);
      await sleep(250);
      check(await p.guest('return !!doc.querySelector(".dc-wb-fmt[data-key=\\"shape\\"]")'), `${tag}: a selected shape has a Shape button in its row`);
      await p.click('.dc-wb-fmt[data-key="shape"]');
      await p.waitFor('return !!doc.querySelector(".dc-wb-pick-pop")', 'the swap menu');
      await p.click('.dc-wb-pick-pop .dc-wb-pick[aria-label="Hexagon"]');
      await savedAll(p, `${tag}: the swap`);
      const demo = (await fileItems(p)).find((i) => i.id === 'sh_demo');
      check(demo.shape === 'hexagon' && demo.text !== undefined && demo.color === 'blue', `${tag}: the swap changes only the shape, the words and colour stay (${demo.shape}, ${demo.color})`);
      check((await fileItems(p)).some((i) => i.type === 'connector' && i.to?.item === 'sh_demo'), `${tag}: and its connector stays attached`);
      await undo(p);
      await savedAll(p, `${tag}: undo the swap`);
      check((await fileItems(p)).find((i) => i.id === 'sh_demo').shape === 'rect', `${tag}: one Undo puts the old shape back`);
      await p.close();
    }

    // ------------------------------------------------------------ stickers
    if (part('stickers')) {
      const tag = `page-1400-${theme}-wb-stickers`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p);
      await center(p, 560, 480, 1);
      await p.click('.dc-wb-tool[data-tool="stickers"]');
      await p.waitFor('return !!doc.querySelector(".dc-wb-pick-pop")', 'the sticker picker');
      const tiles = await p.guest('return [...doc.querySelectorAll(".dc-wb-pick-pop .dc-wb-pick")].map((b) => b.getAttribute("aria-label"))');
      check(tiles.length === 14, `${tag}: the picker shows the 14 stickers (${tiles.length})`);
      await p.shot(`${tag}-01-picker`);
      await p.click('.dc-wb-pick-pop .dc-wb-pick[aria-label="Heart"]');
      await sleep(150);
      check((await tool(p)) === 'stickers', `${tag}: picking one arms the tool`);
      const n0 = (await fileItems(p)).length;
      await clickPt(p, await worldToPage(p, 400, 520));
      await savedAll(p, `${tag}: the sticker`);
      const stk = (await fileItems(p)).find((i) => i.type === 'sticker');
      check(stk && stk.name === 'heart' && stk.w === stk.h, `${tag}: a click drops a heart at the default size (${stk?.w})`);
      check((await tool(p)) === 'select' && (await p.guest(`return ${ED}.view.selection().length`)) === 1, `${tag}: and selects it, so the handles can resize it`);
      // Drawn, not the grey "Sticker" placeholder: the pixels of the board's own canvas inside the item are the heart's red.
      // (The selection is cleared first so the handles don't sit on it; the file alone would say nothing about the picture.)
      await p.guest(`${ED}.view.setSelection([]); return true`);
      await sleep(400);
      const heart = await p.guest(`
        const v = ${ED}.view; const id = [...(v.page()?.items ?? [])].find((i) => i.type === 'sticker')?.id; const f = id ? v.itemFrame(id) : null; if (!f) return null;
        const a = v.toScreen({ x: f.x, y: f.y }); const b = v.toScreen({ x: f.x + f.w, y: f.y + f.h });
        let red = 0; let flat = 0; let total = 0;
        for (const c of doc.querySelectorAll('.dc-wb-canvas')) {
          const r = c.getBoundingClientRect(); const k = c.width / r.width; const el = v.element.getBoundingClientRect();
          const x0 = Math.max(0, Math.round((a.x + el.left - r.left) * k)); const y0 = Math.max(0, Math.round((a.y + el.top - r.top) * k));
          const w = Math.min(c.width - x0, Math.round((b.x - a.x) * k)); const h = Math.min(c.height - y0, Math.round((b.y - a.y) * k));
          if (w <= 0 || h <= 0) continue;
          const d = c.getContext('2d').getImageData(x0, y0, w, h).data;
          for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 200) continue; total += 1; if (d[i] > 200 && d[i + 1] < 110 && d[i + 2] < 120) red += 1; if (Math.abs(d[i] - d[i + 1]) < 8 && Math.abs(d[i + 1] - d[i + 2]) < 8) flat += 1; }
        }
        return { red, flat, total };`);
      check(heart !== null && heart.red > 1000, `${tag}: the placed heart is drawn on the board as its red picture, not the grey placeholder (${JSON.stringify(heart)})`);
      await p.shot(`${tag}-02-placed`);
      await undo(p);
      await savedAll(p, `${tag}: undo`);
      check((await fileItems(p)).length === n0, `${tag}: one Undo`);
      // A drag sizes it; the keyboard route drops it in the middle of the view.
      await p.click('.dc-wb-tool[data-tool="stickers"]');
      await p.waitFor('return !!doc.querySelector(".dc-wb-pick-pop")', 'the picker again');
      // A real Enter on a focused button clicks it (the browser's own rule); the harness's key has no text, so click it the same way.
      await p.guest('doc.activeElement.click(); return true');
      await sleep(200);
      check(await p.guest('return doc.activeElement?.classList.contains("dc-wb-surface")'), `${tag}: choosing a sticker with the keys hands focus to the board`);
      await p.key('Enter', { focus: '.dc-wb-surface' });
      await savedAll(p, `${tag}: Enter`);
      check((await fileItems(p)).filter((i) => i.type === 'sticker').length === 1, `${tag}: Enter drops it in the middle of the view, no pointer needed`);
      await p.close();
    }

    // ------------------------------------------------------------ all 14 stickers on the board at three zooms
    if (part('sheet')) {
      for (const [kind, width, height] of [['page', 1400, 900], ['panel', 320, 760]]) {
        const tag = `${kind === 'page' ? 'page-1400' : 'rail-320'}-${theme}-wb-sticker-sheet`;
        console.log(tag);
        const p = await open(kind, width, height, theme, tag);
        await openBoard(p);
        check((await p.guest(`return ${ED}.view.page() ? 'ok' : null`)) === 'ok', `${tag}: a board is open`);
        const NAMES = ['thumbs-up', 'heart', 'star', 'check', 'cross', 'question', 'fire', 'arrow-right', 'arrow-left', 'arrow-down', 'arrow-up', 'label-yes', 'label-no', 'label-later'];
        await p.guest(`const v = ${ED}.view; const names = ${JSON.stringify(NAMES)}; ${ED}.doc.apply(names.map((name, i) => ({ op: 'add', page: v.page().id, item: { id: 'sheet_' + i, type: 'sticker', name, x: 3000 + (i % 7) * 160, y: 3000 + Math.floor(i / 7) * 160, w: 120, h: 120 } })), 'Stickers'); return true`);
        await sleep(600);
        const placed = await p.guest(`return [...${ED}.view.page().items].filter((i) => i.type === 'sticker').length`);
        for (const scale of [0.5, 1, 4]) {
          if (kind === 'panel' && scale === 0.5) continue;
          const cx = scale === 4 ? 3000 + 60 : 3000 + 3.5 * 160 - 20;
          await center(p, cx, scale === 4 ? 3060 : 3000 + 140 - 20, scale);
          await sleep(500);
          await p.shot(`${tag}-${String(Math.round(scale * 100)).padStart(3, '0')}`);
        }
        check(placed >= 14, `${tag}: the sheet holds the stickers (${placed})`);
        await p.close();
      }
    }

    // ------------------------------------------------------------ connect
    if (part('connect')) {
      const tag = `page-1400-${theme}-wb-connect`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p);
      await center(p, 900, 300, 1);
      await letter(p, 'l', true);
      check((await tool(p)) === 'connector', `${tag}: Shift+L picks the Connector`);
      const labels = await optionLabels(p);
      check(labels && ['Straight', 'Right angles', 'Curved'].every((l) => labels.includes(l)), `${tag}: the options row offers the three routes (${labels?.join(' | ')})`);
      check(await p.guest('return doc.querySelector(".dc-wb-fmt[data-key=\\"route-elbow\\"]")?.getAttribute("aria-pressed") === "true"'), `${tag}: right angles is the default`);
      await p.click('.dc-wb-fmt[data-key="route-curved"]');
      const n0 = (await fileItems(p)).length;
      const a = await at(p, 'sh_next', 1, 0.5);
      const b = await at(p, 'sh_demo', 1, 0.5);
      await drag(p, { x: a.x - 4, y: a.y }, { x: b.x - 4, y: b.y }, 10);
      await savedAll(p, `${tag}: the connector`);
      const conn = (await fileItems(p)).filter((i) => i.type === 'connector').at(-1);
      check((await fileItems(p)).length === n0 + 1 && conn.route === 'curved', `${tag}: a curved connector is saved (${conn?.route})`);
      check(conn.from?.item === 'sh_next' && conn.to?.item === 'sh_demo', `${tag}: attached to both shapes`);
      await p.shot(`${tag}-01-curved`);
      // A shape moves and the connector follows.
      await letter(p, 'v');
      const before = await p.guest(`return JSON.stringify(${ED}.view.itemFrame(${JSON.stringify(conn.id)}))`);
      const s = await at(p, 'sh_demo');
      await drag(p, s, { x: s.x + 40, y: s.y + 90 }, 8);
      await savedAll(p, `${tag}: the move`);
      const after = await p.guest(`return JSON.stringify(${ED}.view.itemFrame(${JSON.stringify(conn.id)}))`);
      check(before !== after, `${tag}: the connector follows its shape`);
      // Select it and change the route from the row (one undo step).
      await p.guest(`${ED}.view.setSelection([${JSON.stringify(conn.id)}]); return true`);
      await sleep(250);
      check(await p.guest('return doc.querySelector(".dc-wb-fmt[data-key=\\"route-curved\\"]")?.getAttribute("aria-pressed") === "true"'), `${tag}: a selected connector shows its route`);
      await p.click('.dc-wb-fmt[data-key="route-straight"]');
      await savedAll(p, `${tag}: straight`);
      check((await fileItems(p)).find((i) => i.id === conn.id).route === 'straight', `${tag}: Straight changes it`);
      await undo(p);
      await savedAll(p, `${tag}: undo`);
      check((await fileItems(p)).find((i) => i.id === conn.id).route === 'curved', `${tag}: one Undo`);
      await p.shot(`${tag}-02-selected`);
      await p.close();
    }

    // ------------------------------------------------------------ rail and phone
    if (part('rail')) {
      for (const [surface, width, height, extra, name] of [
        ['panel', 320, 800, {}, 'rail-320'],
        ['panel', 480, 800, {}, 'rail-480'],
        ['panel', PHONE.width, PHONE.height, { device: PHONE.device }, 'phone-390'],
      ]) {
        const tag = `${name}-${theme}-wb-draw`;
        console.log(tag);
        const p = await open(surface, width, height, theme, tag, extra);
        await openBoard(p);
        const tools = await toolButtons(p);
        check(tools.includes('draw'), `${tag}: Draw is in the row (${tools.join(', ')})`);
        const box = await p.guest('const r = doc.querySelector(".dc-wb-toolbar").getBoundingClientRect(); const f = doc.querySelector(".dc-wb-surface").getBoundingClientRect(); return { w: r.width, bw: f.width, h: r.height, bh: f.height, scroll: doc.querySelector(".dc-wb-toolbar").scrollWidth > doc.querySelector(".dc-wb-toolbar").clientWidth + 1 }');
        check(box.w <= box.bw && !box.scroll, `${tag}: the toolbar fits its box without scrolling (${round(box.w)} of ${round(box.bw)} px)`);
        check(box.h <= box.bh / 4, `${tag}: and does not cover the board (${round(box.h)} of ${round(box.bh)} px)`);
        const small = await p.guest('return [...doc.querySelectorAll(".dc-wb-toolbar .dc-wb-tool")].every((b) => b.getBoundingClientRect().width >= 28)');
        check(small, `${tag}: every tool is a target of at least 28 px`);
        if (name === 'phone-390') check(await p.guest('return [...doc.querySelectorAll(".dc-wb-toolbar .dc-wb-tool")].every((b) => b.getBoundingClientRect().width >= 43 && b.getBoundingClientRect().height >= 43)'), `${tag}: 44 px targets on touch`);
        await p.click('.dc-wb-tool[data-tool="draw"]');
        await sleep(200);
        check((await optionLabels(p))?.some((l) => l.startsWith('Brush')), `${tag}: Draw shows its options`);
        const row = await p.guest('const r = doc.querySelector(".dc-wb-format").getBoundingClientRect(); const f = doc.querySelector(".dc-wb-surface").getBoundingClientRect(); return { w: r.width, bw: f.width, over: doc.querySelector(".dc-wb-format").scrollWidth > doc.querySelector(".dc-wb-format").clientWidth + 1 }');
        check(row.w <= row.bw + 1 && !row.over, `${tag}: the options row fits (${round(row.w)} of ${round(row.bw)} px)`);
        const o = await worldToPage(p, 100, 500);
        await penStroke(p, wave(o.x, o.y + 40, Math.min(220, width - 100), 20, 30), { kind: 'pen' });
        await savedAll(p, `${tag}: a stroke`);
        check((await strokes(p)).length === 1, `${tag}: a pen draws here too`);
        await p.shot(`${tag}-01-draw`);
        // Eraser and Stickers are under More tools when they don't fit.
        if (!tools.includes('eraser')) {
          await p.click('.dc-wb-tool[data-tool="more"]');
          const items = await p.guest('return [...doc.querySelectorAll(".dc-popup [role=menuitem], .oc-sdk-popup [role=menuitem]")].map((i) => i.textContent.trim())');
          check(items.some((t) => t.startsWith('Eraser')) && items.some((t) => t.startsWith('Stickers')), `${tag}: Eraser and Stickers are under More tools (${items.join(', ')})`);
          await p.shot(`${tag}-02-more`);
          await p.key('Escape');
        }
        await p.close();
      }
    }
  }

  // ------------------------------------------------------------ perf
  if (part('perf')) {
    const tag = 'page-1400-dark-wb-draw-perf';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await openBoard(p);
    await center(p, 560, 480, 1);
    await letter(p, 'p');
    await p.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const r = await p.guest(`
      const v = ${ED}.view;
      const el = v.element;
      const box = el.getBoundingClientRect();
      const gaps = [];
      let last = 0;
      const start = performance.now();
      let i = 0;
      const make = (t, x, y, pr) => new PointerEvent(t, { pointerId: 9, pointerType: 'pen', clientX: x, clientY: y, pressure: pr, button: 0, buttons: t === 'pointerup' ? 0 : 1, bubbles: true, cancelable: true, isPrimary: true });
      const at = (k) => ({ x: box.left + 120 + 500 * (0.5 + 0.5 * Math.sin(k / 140)) + (k % 17), y: box.top + 200 + 240 * Math.sin(k / 37) });
      return new Promise((resolve) => {
        const step = (t) => {
          if (last) gaps.push(t - last);
          last = t;
          if (i === 0) {
            const a = at(0);
            el.dispatchEvent(make('pointerdown', a.x, a.y, 0.4));
          } else {
            const pts = [1, 2, 3, 4].map((n) => at(i * 4 + n));
            const e = make('pointermove', pts[3].x, pts[3].y, 0.3 + 0.5 * Math.abs(Math.sin(i / 25)));
            const co = pts.map((q) => make('pointermove', q.x, q.y, 0.3 + 0.5 * Math.abs(Math.sin(i / 25))));
            Object.defineProperty(e, 'getCoalescedEvents', { value: () => co });
            el.dispatchEvent(e);
          }
          i += 1;
          if (performance.now() - start < 4000) requestAnimationFrame(step);
          else {
            const a = at(i * 4);
            el.dispatchEvent(make('pointerup', a.x, a.y, 0));
            resolve({ gaps, frames: i });
          }
        };
        requestAnimationFrame(step);
      });`);
    await p.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    const g = p95(r.gaps);
    console.log(`  pen stream at CPU x4 (4 coalesced samples a frame, pressure): ${r.gaps.length} frames, frame interval p95 ${round(g)} ms`);
    check(g <= 20, `${tag}: frame p95 ${round(g)} ms <= 20 at CPU x4 while drawing`);
    await savedAll(p, `${tag}: the long stroke`);
    const s = (await strokes(p)).at(-1);
    check(s && s.points.length / 3 <= 5000, `${tag}: the saved stroke is thinned to the point cap (${s?.points.length / 3} points)`);
    await p.shot(`${tag}-01`);
    await p.close();
  }
};
