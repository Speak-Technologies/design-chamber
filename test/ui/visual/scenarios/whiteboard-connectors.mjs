// Connectors, driven by real mouse and key events on the built editor: keys after a zoom button, the wheel step, the
// preview against the saved line, a click that makes nothing, connect dots on a selected item, dragging a connector's
// ends, deleting a connected note, and the format row and label of a selected connector. Pictures are taken during
// drags, not only after them.

const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';

const sticky = (id, x, y, text) => ({ id, type: 'sticky', x, y, w: 200, h: 200, text });

export const run = async ({ openPage, check, checkSoon, sleep }) => {
  const open = async (surface, width, height, theme, label) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' } });
    await p.host(`${ITEM}.seed(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"sprint-retro\\"]")', 'the boards in the library');
    await p.click('[data-slug="sprint-retro"] button');
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', 'the board to load');
    await sleep(300);
    return p;
  };

  /** The page holds just these items, then looks at them at `scale`. */
  const STAGE = [
    sticky('a', 100, 100, 'Sticky A'),
    sticky('b', 100, 460, 'Sticky B'),
    { id: 'box', type: 'shape', shape: 'rect', x: 420, y: 140, w: 140, h: 90, color: 'blue' },
    { id: 'sec', type: 'section', title: 'Section 1', x: 800, y: 60, w: 320, h: 200 },
    { id: 'tab', type: 'table', x: 780, y: 420, w: 360, h: 120, cols: [{ w: 120 }, { w: 120 }, { w: 120 }], rows: [['', '', ''], ['', '', ''], ['', '', '']] },
  ];
  const stage = async (p, scale, cx, cy, items = STAGE) => {
    await p.guest(`const e = ${ED}; const page = e.view.page(); e.tools.editor.close(); e.view.setSelection([]);
      const out = e.doc.apply([...page.items.map((i) => ({ op: 'remove', id: i.id })).reverse(), ...${JSON.stringify(items)}.map((item) => ({ op: 'add', page: page.id, item }))], 'Set up');
      return JSON.stringify(out)`).then((out) => console.log('  setup', out));
    await sleep(300);
    await look(p, scale, cx, cy);
  };
  const look = async (p, scale, cx, cy) => {
    await p.guest(`const v = ${ED}.view; const r = v.element.getBoundingClientRect(); v.setCamera({ x: r.width / 2 - ${cx} * ${scale}, y: r.height / 2 - ${cy} * ${scale}, scale: ${scale} }); return true`);
    await sleep(350);
  };

  const at = (p, x, y) => p.guest(`const v = ${ED}.view; const s = v.toScreen({ x: ${x}, y: ${y} }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
  const mouse = (p, type, pt, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x: pt.x, y: pt.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
  const hover = async (p, pt) => {
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y, button: 'none', buttons: 0 });
    await sleep(100);
  };
  /** A drag in steps, with a picture at the steps named in `frames` (1 to steps). */
  const drag = async (p, from, to, { steps = 10, frames = [], name = '', modifiers = 0 } = {}) => {
    await hover(p, from);
    await mouse(p, 'mousePressed', from, { modifiers });
    for (let i = 1; i <= steps; i += 1) {
      await mouse(p, 'mouseMoved', { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }, { modifiers });
      if (frames.includes(i)) {
        await sleep(120);
        await p.shot(`${name}-f${String(i).padStart(2, '0')}`);
      }
    }
    await mouse(p, 'mouseReleased', to, { modifiers });
    await sleep(350);
  };
  const clickAt = async (p, pt) => {
    await hover(p, pt);
    await mouse(p, 'mousePressed', pt);
    await mouse(p, 'mouseReleased', pt);
    await sleep(200);
  };
  const connectors = (p) => p.guest(`return JSON.parse(JSON.stringify(${ED}.view.page().items.filter((i) => i.type === 'connector')))`);
  const itemIds = (p) => p.guest(`return ${ED}.view.page().items.map((i) => i.id)`);
  const toolNow = (p) => p.guest(`return ${ED}.view.tool()`);
  const scaleNow = (p) => p.guest(`return ${ED}.view.camera().scale`);
  const onSurface = (p) => p.guest('return doc.activeElement === doc.querySelector(".dc-wb-surface")');
  const select = async (p, ids) => {
    await p.guest(`${ED}.view.setSelection(${JSON.stringify(ids)}); doc.querySelector('.dc-wb-surface').focus(); return true`);
    await sleep(250);
  };
  const tips = (p, id) => p.guest(`const v = ${ED}.view; const r = v.element.getBoundingClientRect(); return v.lineEnds(${JSON.stringify(id)}).map((q) => { const s = v.toScreen(q); return { x: r.left + s.x, y: r.top + s.y }; })`);
  const route = async (p, name) => {
    await p.guest(`${ED}.tools.setRoute(${JSON.stringify(name)}); return true`);
    await sleep(100);
  };
  const shiftL = (p) => p.key('L', { code: 'KeyL', shift: true });

  for (const [surface, width, height, theme] of [
    ['page', 1400, 900, 'light'],
    ['page', 1400, 900, 'dark'],
    ['panel', 320, 780, 'light'],
    ['panel', 320, 780, 'dark'],
  ]) {
    const tag = `${surface === 'panel' ? 'rail' : 'page'}-${width}-${theme}-conn`;
    console.log(tag);
    const p = await open(surface, width, height, theme, tag);
    const narrow = width < 400;
    const scale = narrow ? 0.34 : 0.9;
    await stage(p, scale, narrow ? 450 : 620, narrow ? 380 : 360);
    if (!(await p.guest('return doc.querySelector(".dc-wb-zoom") !== null && doc.querySelector(".dc-wb-zoom").offsetParent !== null'))) {
      console.log(`  ${tag}: no zoom control here`);
    }

    // Connect dots on a selected item, and a drag from one.
    await select(p, ['a']);
    await p.shot(`${tag}-01-selected-dots`);
    const rightDot = await p.guest(`const v = ${ED}.view; const f = v.itemFrame('a'); const s = v.toScreen({ x: f.x + f.w, y: f.y + f.h / 2 }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x + 18, y: r.top + s.y }`);
    await route(p, 'elbow');
    await hover(p, rightDot);
    await p.shot(`${tag}-02-dot-hover`);
    await drag(p, rightDot, await at(p, 440, 600), { steps: 12, frames: [1, 4, 12], name: `${tag}-03-dot-drag` });
    let made = await connectors(p);
    await check(made.length === 1 && made[0].from.item === 'a' && made[0].from.side === 'right', `${tag}: a drag from the right dot starts a connector on that side (${JSON.stringify(made)})`);
    if (made.length !== 1) continue;
    const id = made[0].id;

    // Its end handles: onto another item, off onto the board, and back with one undo.
    await select(p, [id]);
    await p.shot(`${tag}-04-connector-selected`);
    let [, end] = await tips(p, id);
    await drag(p, end, await at(p, 200, 560), { steps: 10, frames: [5, 10], name: `${tag}-05-end-to-b` });
    made = await connectors(p);
    await check(made[0].to.item === 'b', `${tag}: the end dragged onto Sticky B attaches to it (${JSON.stringify(made[0].to)})`);
    await select(p, [id]);
    [, end] = await tips(p, id);
    await drag(p, end, await at(p, 660, 330), { steps: 10, frames: [6], name: `${tag}-06-end-free` });
    made = await connectors(p);
    await check(made[0].to.item === undefined && typeof made[0].to.x === 'number', `${tag}: the end dragged to empty board is free there (${JSON.stringify(made[0].to)})`);
    await p.guest(`${ED}.doc.undo(); return true`);
    await sleep(300);
    made = await connectors(p);
    await check(made[0].to.item === 'b', `${tag}: one undo puts the end back on Sticky B`);

    // Deleting a connected note keeps the line, its end freed where it was; one undo brings both back.
    await select(p, ['b']);
    await p.key('Delete', { code: 'Delete' });
    await sleep(300);
    made = await connectors(p);
    await check(made.length === 1 && made[0].to.item === undefined && typeof made[0].to.x === 'number', `${tag}: deleting Sticky B frees the end where it was (${JSON.stringify(made[0]?.to)})`);
    await p.shot(`${tag}-07-note-deleted`);
    await p.guest(`${ED}.doc.undo(); return true`);
    await sleep(300);
    made = await connectors(p);
    await check((await itemIds(p)).includes('b') && made[0].to.item === 'b', `${tag}: one undo brings back the note and the joined end`);

    // The selected connector's look, from the formatting row, and its label typed where it lands.
    const press = async (selector) => {
      const r = await p.guest(`const e = doc.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }`);
      await check(r !== null, `${tag}: ${selector} is there`);
      if (r !== null) await clickAt(p, r);
      return r !== null;
    };
    const pick = (text) => p.guest(`const b = [...doc.querySelectorAll('.dc-popup [role=menuitem]')].find((x) => x.textContent.includes(${JSON.stringify(text)})); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }`).then((r) => clickAt(p, r));
    await select(p, [id]);
    await p.shot(`${tag}-12-format-row`);
    if (await press('.dc-wb-format [data-key="arrows"]')) await pick('Both ends');
    if (await press('.dc-wb-format [data-key="thickness"]')) await pick('Thick');
    await press('.dc-wb-format [data-key="dashed"]');
    made = await connectors(p);
    await check(made[0].heads.start === 'arrow' && made[0].line.weight === 4 && made[0].line.style === 'dashed', `${tag}: the row sets both ends, thick and dashed (${JSON.stringify([made[0].heads, made[0].line])})`);
    if (await press('.dc-wb-format [data-key="label"]')) {
      await sleep(250);
      await p.send('Input.insertText', { text: 'sends the order' });
      await sleep(250);
      await p.shot(`${tag}-13-label-typing`);
      const field = await p.guest('const r = doc.activeElement.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }');
      await p.key('Escape');
      await sleep(300);
      const drawn = await p.guest(`const v = ${ED}.view; const b = v.labelBox(${JSON.stringify(id)}); if (!b) return null; const s = v.toScreen({ x: b.x + b.w / 2, y: b.y + b.h / 2 }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
      await check(drawn !== null && Math.abs(drawn.x - field.x) < 6 && Math.abs(drawn.y - field.y) < 6, `${tag}: the words are typed where they land (${JSON.stringify([field, drawn])})`);
      await select(p, [id]);
      await p.shot(`${tag}-14-label-selected`);
    }

    if (surface !== 'page') continue;

    // An end dropped on an edge keeps that spot; with Ctrl (2) held it does not attach at all.
    await look(p, scale, 620, 360);
    const pickTool = async () => {
      await p.guest(`${ED}.view.setSelection([]); ${ED}.tools.setTool('connector'); return true`);
      await sleep(150);
      await press('.dc-wb-format [data-key="route-elbow"]');
    };
    await pickTool();
    await drag(p, await at(p, 660, 560), await at(p, 298, 490), { steps: 10, frames: [10], name: `${tag}-17-drop-on-edge` });
    made = await connectors(p);
    await check(made.at(-1).to.item === 'b' && made.at(-1).to.side === 'right' && Math.abs(made.at(-1).to.at - 0.15) < 0.02, `${tag}: the end keeps the spot on the edge it was dropped on (${JSON.stringify(made.at(-1).to)})`);
    await pickTool();
    await drag(p, await at(p, 660, 620), await at(p, 200, 600), { steps: 10, frames: [10], name: `${tag}-18-ctrl`, modifiers: 2 });
    made = await connectors(p);
    await check(made.at(-1).to.item === undefined && typeof made.at(-1).to.x === 'number', `${tag}: with Ctrl held the end stays free on top of an item (${JSON.stringify(made.at(-1).to)})`);
    await p.guest(`${ED}.doc.undo(); ${ED}.doc.undo(); return true`);

    // A turned shape: the line ends where the highlight showed, on the shape as it is drawn.
    await p.guest(`${ED}.doc.apply([{ op: 'set', id: 'box', props: { rotation: 30 } }], 'Turn'); return true`);
    await sleep(250);
    const turnedRight = { x: 490 + 70 * Math.cos(Math.PI / 6), y: 185 + 70 * Math.sin(Math.PI / 6) };
    await pickTool();
    await drag(p, await at(p, 700, 400), await at(p, turnedRight.x + 4, turnedRight.y + 2), { steps: 10, frames: [10], name: `${tag}-19-turned` });
    made = await connectors(p);
    await p.guest(`${ED}.view.setSelection([]); return true`);
    const landed = (await tips(p, made.at(-1).id))[1];
    const want = await at(p, turnedRight.x, turnedRight.y);
    await check(made.at(-1).to.item === 'box' && made.at(-1).to.side === 'right' && Math.hypot(landed.x - want.x, landed.y - want.y) < 10 * scale, `${tag}: on a turned shape the tip lands by the highlighted point, no jump (${JSON.stringify([made.at(-1).to, landed, want])})`);
    await sleep(200);
    await p.shot(`${tag}-20-turned-done`);
    await p.guest(`${ED}.doc.undo(); ${ED}.doc.undo(); return true`);

    // Two items close together are joined by one clean step, and the head stops just short of the item.
    await p.guest(`${ED}.doc.apply([{ op: 'add', page: ${ED}.view.page().id, item: { id: 'near', type: 'shape', shape: 'rect', x: 340, y: 500, w: 140, h: 90, color: 'green' } }], 'Add'); return true`);
    await sleep(250);
    await pickTool();
    await drag(p, await at(p, 301, 500), await at(p, 340, 545), { steps: 6 });
    made = await connectors(p);
    await p.guest(`${ED}.view.setSelection([]); ${ED}.doc.apply([{ op: 'set', id: ${JSON.stringify(made.at(-1).id)}, props: { heads: { start: 'none', end: 'arrow' }, line: { weight: 2, style: 'solid' } } }, { op: 'remove', id: ${JSON.stringify(id)} }], 'Plain'); return true`);
    await sleep(250);
    const step = await p.guest(`return ${ED}.view.linePath(${JSON.stringify(made.at(-1).id)})`);
    await check(step.length === 4 && step[1].x === step[2].x && step[1].x > 300 && step[1].x < 340, `${tag}: close items are joined by one step in the gap (${JSON.stringify(step)})`);
    await p.shot(`${tag}-21-close-items`);
    await p.guest(`${ED}.doc.undo(); ${ED}.doc.undo(); ${ED}.doc.undo(); return true`);
    await sleep(200);

    // The dots stand clear of a table's own buttons, a shape's turn handle and a turned item's corners.
    await look(p, scale, 620, 360);
    await select(p, ['tab']);
    await p.shot(`${tag}-15-table-dots`);
    await p.guest(`${ED}.doc.apply([{ op: 'set', id: 'box', props: { rotation: 30 } }], 'Turn'); return true`);
    await sleep(250);
    await select(p, ['box']);
    await p.shot(`${tag}-16-turned-dots`);
    await p.guest(`${ED}.doc.undo(); return true`);
    await sleep(200);

    // The keys still work after a zoom button and after the zoom menu.
    await p.guest(`${ED}.view.setSelection([]); return true`);
    const before = await scaleNow(p);
    const plus = await p.guest('const r = doc.querySelector(".dc-wb-zoom [aria-label=\\"Zoom in\\"]").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }');
    await clickAt(p, plus);
    await sleep(300);
    await check((await scaleNow(p)) > before && (await onSurface(p)), `${tag}: Zoom in zooms and the board has the keys`);
    await shiftL(p);
    await checkSoon(async () => (await toolNow(p)) === 'connector', `${tag}: Shift+L picks the connector after the Zoom in button`);
    await p.key('Escape');
    const percent = await p.guest('const r = doc.querySelector(".dc-wb-zoom-value").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }');
    await clickAt(p, percent);
    const half = await p.guest('const b = [...doc.querySelectorAll(".dc-popup [role=menuitem]")].find((x) => x.textContent.includes("100%")); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }');
    await clickAt(p, half);
    await sleep(300);
    await check(await onSurface(p), `${tag}: after the zoom menu the board has the keys`);
    await shiftL(p);
    await checkSoon(async () => (await toolNow(p)) === 'connector', `${tag}: Shift+L picks the connector after the zoom menu`);
    await p.key('Escape');

    // One wheel notch is about 1.2x.
    await look(p, scale, 620, 360);
    const centre = await at(p, 620, 360);
    const from = await scaleNow(p);
    await p.wheel(centre.x, centre.y, 0, -120, { ctrl: true });
    await sleep(300);
    const ratio = (await scaleNow(p)) / from;
    await check(Math.abs(ratio - 1.2) < 0.01, `${tag}: one Ctrl+wheel notch zooms 1.2x (got ${ratio})`);
    await look(p, scale, 620, 360);

    // A click with the connector tool makes nothing.
    const count = (await connectors(p)).length;
    await shiftL(p);
    await clickAt(p, await at(p, 660, 340));
    await clickAt(p, await at(p, 150, 150));
    await check((await connectors(p)).length === count && (await toolNow(p)) === 'connector', `${tag}: a click makes no line and the tool stays`);

    // The start of a drag: nothing while still on the start item.
    await drag(p, await at(p, 200, 200), await at(p, 250, 230), { steps: 4, frames: [2, 4], name: `${tag}-08-still-on-a` });
    await check((await connectors(p)).length === count, `${tag}: a drag that stays on its item makes no line`);

    // Curved: the preview during the drag is the line that is saved.
    for (const kind of ['curved', 'elbow']) {
      await p.guest(`${ED}.view.setSelection([]); ${ED}.tools.setTool('connector'); return true`);
      await sleep(150);
      await press(`.dc-wb-format [data-key="route-${kind}"]`);
      await drag(p, await at(p, 200, 200), await at(p, 960, 420), { steps: 12, frames: [3, 6, 9, 12], name: `${tag}-09-${kind}-drag` });
      made = await connectors(p);
      await check(made.at(-1).route === kind, `${tag}: the ${kind} button sets how the new line runs`);
      await p.guest(`${ED}.view.setSelection([]); return true`);
      await sleep(200);
      await p.shot(`${tag}-10-${kind}-done`);
      await p.guest(`${ED}.doc.undo(); return true`);
      await sleep(200);
    }

    // A free end a few units off, and one dropped in the middle of a section: the head points along the line.
    await p.guest(`${ED}.tools.setTool('connector'); return true`);
    await route(p, 'elbow');
    await drag(p, await at(p, 560, 185), await at(p, 960, 190), { steps: 6 });
    await p.guest(`${ED}.tools.setTool('connector'); return true`);
    await drag(p, await at(p, 960, 420), await at(p, 960, 262), { steps: 6 });
    await p.guest(`${ED}.view.setSelection([]); return true`);
    await sleep(200);
    await p.shot(`${tag}-11-elbows`);

    // The handles are back as soon as an end is dropped, not when a timer gives up.
    const overlayAt = (pt) => p.guest(`const c = doc.querySelector('.dc-wb-surface canvas.dc-wb-canvas:not(.dc-wb-canvas-base)'); const r = c.getBoundingClientRect(); const k = c.width / r.width; return Array.from(c.getContext('2d').getImageData(Math.round((${pt.x} - r.left - 10) * k), Math.round((${pt.y} - r.top - 10) * k), Math.round(20 * k), Math.round(20 * k)).data).join()`);
    const dragOpen = async (from, to) => {
      await hover(p, from);
      await mouse(p, 'mousePressed', from);
      for (let i = 1; i <= 8; i += 1) await mouse(p, 'mouseMoved', { x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8 });
    };
    const line = (name, from, to) => ({ id: name, type: 'connector', from, to, route: 'straight', heads: { start: 'none', end: 'arrow' }, line: { weight: 2, style: 'solid' } });
    await stage(p, 0.9, 620, 360, [...STAGE, line('drop', { item: 'a', side: 'right' }, { x: 660, y: 330 })]);
    await select(p, ['drop']);
    const to = await at(p, 200, 560);
    await dragOpen((await tips(p, 'drop'))[1], to);
    await mouse(p, 'mouseReleased', to);
    await sleep(120);
    const spot = (await tips(p, 'drop'))[1];
    const soon = await overlayAt(spot);
    await sleep(2000);
    const later = await overlayAt(spot);
    await check(later.split(',').some((v, i) => i % 4 === 3 && v !== '0') && soon === later, `${tag}: the end handles are drawn within 200 ms of the drop`);

    // A dragged or turned item's lines meet its turned outline all the way, so nothing jumps on release.
    const turned = [
      { id: 't', type: 'shape', shape: 'rect', x: 420, y: 140, w: 200, h: 120, rotation: 60, color: 'blue' },
      line('side', { x: 150, y: 500 }, { item: 't', side: 'left' }),
      line('auto', { x: 900, y: 480 }, { item: 't' }),
    ];
    const steady = async (what, from, toPoint) => {
      await dragOpen(from, toPoint);
      await sleep(150);
      const during = [(await tips(p, 'side'))[1], (await tips(p, 'auto'))[1]];
      await mouse(p, 'mouseReleased', toPoint);
      await sleep(500);
      const after = [(await tips(p, 'side'))[1], (await tips(p, 'auto'))[1]];
      const gap = after.map((q, i) => Math.round(Math.hypot(q.x - during[i].x, q.y - during[i].y) * 10) / 10);
      await check(gap.every((d) => d < 1.5), `${tag}: the tips stay put when an item turned 60 degrees is let go after ${what} (moved ${JSON.stringify(gap)} px)`);
    };
    await stage(p, 0.9, 620, 360, turned);
    await steady('a drag', await at(p, 520, 200), await at(p, 640, 290));
    await stage(p, 0.9, 620, 360, turned);
    await select(p, ['t']);
    // The turn handle sits 36 px above the box, turned with it.
    const arm = 60 + 36 / 0.9;
    const around = (degrees) => at(p, 520 + arm * Math.sin((degrees * Math.PI) / 180), 200 - arm * Math.cos((degrees * Math.PI) / 180));
    await steady('being turned', await around(60), await around(115));
    await check(await p.guest(`return Math.abs(${ED}.view.item('t').rotation - 115) < 3`), `${tag}: the turn handle turned it`);

    // Items close together at 30%: a dot that lies on the neighbour leaves the press to the neighbour.
    const close = [sticky('a', 100, 100, 'Sticky A'), sticky('n', 320, 100, 'Neighbour')];
    const picked = () => p.guest(`return ${ED}.view.selection().join()`);
    const dotPoint = async () => {
      const edge = await at(p, 300, 200);
      return { x: edge.x + 18, y: edge.y };
    };
    await stage(p, 0.3, 310, 200, close);
    await select(p, ['a']);
    await hover(p, await at(p, 310, 600));
    const dotSpot = await dotPoint();
    const alpha = await p.guest(`const c = doc.querySelector('.dc-wb-surface canvas.dc-wb-canvas:not(.dc-wb-canvas-base)'); const r = c.getBoundingClientRect(); const k = c.width / r.width; return c.getContext('2d').getImageData(Math.round((${dotSpot.x} - r.left) * k), Math.round((${dotSpot.y} - r.top) * k), 1, 1).data[3]`);
    await check(alpha === 0, `${tag}: no dot is drawn over the neighbour (alpha ${alpha})`);
    await hover(p, dotSpot);
    const cursor = await p.guest('return doc.querySelector(".dc-wb-surface").style.cursor');
    await check(cursor !== 'crosshair', `${tag}: nor hovered (cursor ${cursor})`);
    await clickAt(p, dotSpot);
    await check((await picked()) === 'n', `${tag}: a click there selects the neighbour (${await picked()})`);
    await select(p, ['a']);
    const start = await dotPoint();
    await drag(p, start, { x: start.x, y: start.y + 90 }, { steps: 6 });
    const movedY = await p.guest(`return ${ED}.view.item('n').y`);
    await check(movedY > 300 && (await connectors(p)).length === 0, `${tag}: a drag there moves the neighbour (y ${movedY})`);
    await p.shot(`${tag}-22-close-dots`);

    // What an item lies on is not a neighbour: its dots stay.
    await stage(p, 0.9, 400, 300, [{ id: 'back', type: 'shape', shape: 'rect', x: 0, y: 0, w: 800, h: 600, color: 'gray' }, sticky('a', 200, 200, 'On top')]);
    await select(p, ['a']);
    const right = await at(p, 400, 300);
    await drag(p, { x: right.x + 18, y: right.y }, await at(p, 650, 500), { steps: 6 });
    const onTop = await connectors(p);
    await check(onTop.length === 1 && onTop[0].from.item === 'a', `${tag}: an item lying on a larger shape keeps its dots (${JSON.stringify(onTop.map((c) => c.from))})`);
  }
};
