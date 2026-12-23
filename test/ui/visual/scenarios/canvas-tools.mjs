// Visual scenario for the design canvas's bottom row and its drawings (rail-parity-and-canvas-tools.md, T4), on the coffee
// canvas with a real mouse, real keys and real touch: the rail at 320 and 480 px, the page at 1400 px and a phone, dark and light.
//   the row is there with every tool · pencil, shape, plain text and table by hand · a letter for each tool · a drawing is
//   picked, moved and styled, a press beside it is the wall's · Undo takes back whatever came last, drawing or board move, and
//   Redo puts the drawing back · note and sticky from the row, screen and link card from + · an arrow between two screens is
//   the canvas's own · the ask carries the picked drawings · Play shows only Ask · zoom and pan keep the drawings on their
//   screens · nothing else in the design's folder changes · an older service keeps what the canvas had · a phone only shows.
// DC_TOOLS_ONLY=<tag regex> limits the variants while iterating.

const SLUG = 'coffee-subscription';
const q = (value) => JSON.stringify(value);

const wallLeft = (rect) => rect.x - 1;

export const run = async (helpers) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, sleep } = helpers;
  const only = process.env.DC_TOOLS_ONLY ? new RegExp(process.env.DC_TOOLS_ONLY) : null;

  const open = async (tag, size, surface, theme, options = {}) => {
    const p = await openPage({ ...size, surface, theme, label: tag });
    if (options.before) await options.before(p);
    await listReady(p);
    await thumbsReady(p);
    const row = await p.guest(`return !!doc.querySelector('.dc-row[data-slug="${SLUG}"]')`);
    await p.click(row ? `.dc-row[data-slug="${SLUG}"] .dc-row-main` : `.dc-card[data-slug="${SLUG}"] .dc-card-main`);
    await wallReady(p, 1);
    await p.settle(700);
    return p;
  };
  const tools = (p) => {
    const file = async () => JSON.parse((await p.guest(`return win.__dcFake.drawings.text(${q(SLUG)})`)) ?? '{"pages":[]}');
    const mouse = (type, x, y, buttons = 1) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && buttons === 0 ? 'none' : 'left', buttons, clickCount: 1 });
    return {
      items: async () => (await file()).pages.flatMap((page) => page.items),
      others: () => p.guest(`return win.__dcFake.drawings.design(${q(SLUG)})`),
      layout: () => p.guest(`return win.__dcFake.layout.text(${q(SLUG)})`),
      camera: () => p.guest('const m = doc.querySelector(".dc-wall-world").style.transform.match(/translate\\(([-\\d.e]+)px, ([-\\d.e]+)px\\) scale\\(([-\\d.e]+)\\)/); return { x: +m[1], y: +m[2], s: +m[3] }'),
      shown: (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); return !!n && n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden'`),
      pressed: () => p.guest('return doc.querySelector(".dc-tool-row .dc-wb-tool[aria-pressed=true]")?.dataset.tool ?? null'),
      type: async (text) => {
        await p.send('Input.insertText', { text });
        await p.settle(80);
      },
      drag: async (from, to, steps = 8) => {
        await mouse('mouseMoved', from.x, from.y, 0);
        await mouse('mousePressed', from.x, from.y);
        for (let i = 1; i <= steps; i += 1) {
          await mouse('mouseMoved', from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps + (steps > 10 ? Math.sin(i / 2) * 5 : 0));
          await sleep(12);
        }
        await mouse('mouseReleased', to.x, to.y, 0);
        await p.settle(200);
      },
      /** A point on the wall as px of the frame, from the wall's own coordinates. */
      board: (index = 0) => p.guest(`const wall = doc.querySelector('.dc-wall').getBoundingClientRect(); const row = doc.querySelector('.dc-tool-row .dc-wb-bottom')?.getBoundingClientRect().top ?? wall.bottom;
        const all = [...doc.querySelectorAll('.dc-board:not([data-ghost])')].map((n) => n.getBoundingClientRect()).filter((r) => r.right > wall.left + 40 && r.left < wall.right - 40 && r.top < row - 30 && r.bottom > wall.top + 30);
        const r = all[${index}]; if (!r) return null; const left = Math.max(r.left, wall.left), top = Math.max(r.top, wall.top), right = Math.min(r.right, wall.right), bottom = Math.min(r.bottom, row - 6);
        return { x: left, y: top, w: right - left, h: bottom - top }`),
    };
  };
  /** Pick a tool with the mouse: on the row, or under More tools. */
  const pick = async (p, id, label) => {
    if (await p.guest(`return !!doc.querySelector('.dc-tool-row .dc-wb-tool[data-tool="${id}"]')`)) return p.click(`.dc-tool-row .dc-wb-tool[data-tool="${id}"]`);
    await p.click('.dc-tool-row .dc-wb-tool[data-tool="more"]');
    await p.settle(200);
    await helpers.menuItem(p, label);
    return p.settle(200);
  };

  const sizes = [
    { name: 'rail-320', surface: 'panel', width: 320, height: 780 },
    { name: 'rail-480', surface: 'panel', width: 480, height: 780 },
    { name: 'page-1400', surface: 'page', width: 1400, height: 900 },
  ];
  for (const size of sizes) for (const theme of ['dark', 'light']) {
    const tag = `${size.name}-${theme}-tools`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await open(tag, { width: size.width, height: size.height }, size.surface, theme);
    const t = tools(p);
    const others = await t.others();
    const layout = await t.layout();
    await p.guest('win.__loads = 0; for (const f of doc.querySelectorAll(".dc-board iframe")) f.addEventListener("load", () => { win.__loads += 1; }); return true');

    // ---- the row
    check(await t.shown('.dc-tool-row .dc-wb-toolbar'), `${tag}: the row is there`);
    check(!(await t.shown('.dc-ask-launch')) && (await t.shown('.dc-tool-row .dc-wb-ask')), `${tag}: Ask is in the row and nowhere else`);
    const fits = await p.guest('const b = doc.querySelector(".dc-tool-row .dc-wb-toolbar").getBoundingClientRect(); return [Math.round(b.left), Math.round(b.right), doc.documentElement.clientWidth]');
    check(fits[0] >= 0 && fits[1] <= fits[2], `${tag}: the row fits (${fits.join(', ')})`);
    await p.shot(`${tag}-1-row`);

    // ---- pencil
    const spot = await t.board(0);
    check(spot !== null && spot.w > 60 && spot.h > 60, `${tag}: a screen to draw on (${JSON.stringify(spot)})`);
    const camera0 = await t.camera();
    await pick(p, 'draw', 'Pencil');
    check((await t.pressed()) === 'draw' || size.width < 440, `${tag}: Pencil is on`);
    await p.settle(200);
    await p.shot(`${tag}-2-pencil-on`);
    await t.drag({ x: spot.x + spot.w * 0.2, y: spot.y + spot.h * 0.75 }, { x: spot.x + spot.w * 0.8, y: spot.y + spot.h * 0.72 }, 24);
    await checkSoon(async () => (await t.items()).length === 1 && (await t.items())[0].type === 'stroke', `${tag}: a drag draws a line and it is saved`);
    check((await t.items())[0]?.color === 'terracotta', `${tag}: in red`);
    check(JSON.stringify(await t.camera()) === JSON.stringify(camera0), `${tag}: the wall stayed put`);

    // ---- a shape, by its letter
    await p.key('r');
    await t.drag({ x: spot.x + spot.w * 0.25, y: spot.y + spot.h * 0.2 }, { x: spot.x + spot.w * 0.75, y: spot.y + spot.h * 0.45 });
    await checkSoon(async () => (await t.items()).length === 2 && (await t.items())[1].type === 'shape', `${tag}: R and a drag make a shape`);
    if ((await t.items()).length !== 2) console.log(tag, JSON.stringify(await t.items()), await t.pressed());
    await p.key('Escape');
    await p.settle(250);
    await p.shot(`${tag}-3-shape`);

    // ---- plain text
    await p.key('Escape');
    await p.key('t');
    await p.clickAt(spot.x + spot.w * 0.3, spot.y + spot.h * 0.56);
    await p.settle(200);
    await t.type('Shorter headline');
    await p.shot(`${tag}-4-typing`);
    await p.key('Escape');
    await checkSoon(async () => (await t.items()).some((item) => item.type === 'text' && item.text === 'Shorter headline'), `${tag}: T, a click and words make plain text`);
    await p.key('Escape');
    await p.key('Escape');
    check((await t.pressed()) === 'select' || size.width < 440, `${tag}: Escape is back on Select (${await t.pressed()})`);

    // Typing in the rail comes closer so the words can be read; back to the whole wall.
    await p.key('!', { shift: true, code: 'Digit1' });
    await p.settle(500);
    await p.shot(`${tag}-4b-text`);
    const camera1 = await t.camera();
    /** Where a point of the first view is now. */
    const wallAt = await p.guest('const r = doc.querySelector(".dc-wall").getBoundingClientRect(); return { x: r.left, y: r.top }');
    const now = (at) => ({ x: ((at.x - wallAt.x - camera0.x) / camera0.s) * camera1.s + camera1.x + wallAt.x, y: ((at.y - wallAt.y - camera0.y) / camera0.s) * camera1.s + camera1.y + wallAt.y });
    await p.guest('win.__loads = 0; return true');
    // ---- pick a drawing and move it; the wall stays. A press beside it lets go.
    const before = (await t.items())[1];
    const edge = now({ x: spot.x + spot.w * 0.75, y: spot.y + spot.h * 0.33 });
    await t.drag(edge, { x: edge.x + 14, y: edge.y + 10 });
    await checkSoon(async () => (await t.items())[1].x !== before.x, `${tag}: a drag on a shape's edge moves it`);
    check(JSON.stringify(await t.camera()) === JSON.stringify(camera1), `${tag}: and not the wall`);
    check(await t.shown('.dc-tool-row .dc-wb-format'), `${tag}: its formatting row is up`);
    await p.settle(200);
    await p.shot(`${tag}-5-picked`);

    // ---- a press inside an empty outline is for the screen under it
    await p.key('Escape');
    const inside = now({ x: spot.x + spot.w * 0.6, y: spot.y + spot.h * 0.36 });
    await p.clickAt(inside.x, inside.y);
    await p.settle(250);
    check(!(await t.shown('.dc-tool-row .dc-wb-format')), `${tag}: a press inside the empty shape does not pick it`);
    await p.shot(`${tag}-5b-inside`);
    await p.key('Escape');
    await p.key('Escape');
    await t.drag({ x: edge.x + 14, y: edge.y + 10 }, { x: edge.x + 14, y: edge.y + 10 }, 1);
    check(await t.shown('.dc-tool-row .dc-wb-format'), `${tag}: a click on its line picks it again`);

    // ---- the ask carries it
    await p.key('a');
    await p.settle(350);
    check(await p.guest('return (doc.querySelector(".dc-ask-chip")?.textContent ?? "").includes("1 drawing")'), `${tag}: A opens the ask with the drawing as its chip`);
    await p.shot(`${tag}-6-ask`);
    await p.key('Escape');
    await p.settle(350);

    // Before the table: in the rail it brings the wall closer, and a zoom wakes screens as it always has.
    check((await p.guest('return win.__loads')) === 0, `${tag}: no screen loaded again`);

    // ---- a table, from the row
    await pick(p, 'table', 'Table');
    const cell = now({ x: spot.x + spot.w * 0.2, y: spot.y + spot.h * 0.82 });
    await p.clickAt(cell.x, cell.y);
    await checkSoon(async () => (await t.items()).some((item) => item.type === 'table'), `${tag}: Table and a click make a table`);
    await p.settle(200);
    await p.shot(`${tag}-7-table`);
    await p.key('Escape');
    await p.key('Escape');

    // ---- nothing else in the folder changed
    check((await t.others()) === others && (await t.layout()) === layout, `${tag}: only drawings.json changed`);

    // ---- undo and redo
    await p.guest('doc.querySelector(".dc-wall").focus(); return true');
    const n = (await t.items()).length;
    await p.key('z', { ctrl: true, code: 'KeyZ' });
    await checkSoon(async () => (await t.items()).length === n - 1, `${tag}: Ctrl+Z takes the table back`);
    await p.key('Z', { ctrl: true, shift: true, code: 'KeyZ' });
    await checkSoon(async () => (await t.items()).length === n, `${tag}: Ctrl+Shift+Z puts it back`);

    // ---- zoom and pan: the drawings stay on their screen
    const gap = () => p.guest('const a = doc.querySelector(".dc-board").getBoundingClientRect(); const v = win.__dcDrawings?.view; if (!v) return null; const f = v.itemFrame(v.page()?.items?.[1]?.id ?? ""); if (!f) return null; const s = v.toScreen({ x: f.x, y: f.y }); const w = doc.querySelector(".dc-wall").getBoundingClientRect(); return [(w.left + s.x - a.left) / a.width, (w.top + s.y - a.top) / a.height]');
    void gap;
    await p.wheel(spot.x + spot.w / 2, spot.y + spot.h / 2, 0, -120, { ctrl: true });
    await p.settle(500);
    await p.shot(`${tag}-8-zoomed`);
    await p.wheel(spot.x + spot.w / 2, spot.y + spot.h / 2, 0, 120, { ctrl: true });
    await p.settle(300);

    // ---- a note by its letter, a sticky from the row where it is clicked: the notes layer's, in layout.json
    await pick(p, 'sticky', 'Sticky note');
    await p.clickAt(spot.x + spot.w * 0.5, spot.y + spot.h * 0.6);
    await p.settle(250);
    check(await t.shown('.dc-note textarea, .dc-note-editor, .dc-note [contenteditable]'), `${tag}: Sticky note and a click open one for typing`);
    await t.type('Check this');
    await p.key('Enter', { ctrl: true });
    await checkSoon(async () => ((await t.layout()) ?? '').includes('Check this'), `${tag}: and it is saved with the notes`);
    await p.shot(`${tag}-9-sticky`);
    const drawn = (await t.items()).length;
    await p.guest('doc.querySelector(".dc-wall").focus(); return true');
    await p.key('z', { ctrl: true, code: 'KeyZ' });
    await checkSoon(async () => !((await t.layout()) ?? '').includes('Check this') && (await t.items()).length === drawn, `${tag}: Ctrl+Z now takes the sticky back, no drawing`);
    await p.key('z', { ctrl: true, code: 'KeyZ' });
    await checkSoon(async () => (await t.items()).length === drawn - 1, `${tag}: and the next one a drawing`);

    // ---- + has Screen and Link card
    if (size.width >= 440) {
      await p.click('.dc-tool-row .dc-wb-tool[data-tool="insert"]');
      await p.settle(200);
      await p.shot(`${tag}-10-add`);
      await helpers.menuItem(p, 'Screen');
      await p.settle(300);
      check(await t.shown('.dc-pop, .dc-composer, [role="dialog"]'), `${tag}: Screen opens its box`);
      await p.shot(`${tag}-11-screen`);
      await p.key('Escape');
      await p.settle(200);
    } else {
      await p.click('.dc-tool-row .dc-wb-tool[data-tool="more"]');
      await p.settle(200);
      await p.shot(`${tag}-10-more`);
      await p.key('Escape');
    }

    // ---- an arrow from one screen to another is the canvas's own
    await p.key('Escape');
    await p.guest('doc.querySelector(".dc-wall").focus(); return true');
    await p.key('!', { shift: true, code: 'Digit1' });
    await p.settle(500);
    const [a, b] = [await t.board(0), await t.board(1)];
    if (a !== null && b !== null) {
      await p.key('L', { shift: true, code: 'KeyL' });
      const drawnNow = (await t.items()).length;
      await t.drag({ x: a.x + a.w * 0.9, y: a.y + a.h * 0.93 }, { x: b.x + b.w * 0.1, y: b.y + b.h * 0.1 });
      await checkSoon(async () => ((await t.layout()) ?? '').includes('arrow') && (await t.items()).length === drawnNow, `${tag}: an arrow from screen to screen is the canvas's own`);
      await p.settle(300);
      await p.shot(`${tag}-12-arrow`);
    }

    // ---- Play: only Ask
    const play = await p.guest('const b = [...doc.querySelectorAll("button, [role=tab], [role=radio]")].find((n) => n.textContent.trim() === "Play" && n.getClientRects().length > 0); if (b) b.click(); return !!b');
    if (play) {
      await p.settle(400);
      check(!(await t.shown('.dc-draw-layer')) && !(await t.shown('.dc-tool-row .dc-wb-tool')) && (await t.shown('.dc-tool-row .dc-wb-ask')), `${tag}: Play has no drawings and only Ask`);
      await p.shot(`${tag}-13-play`);
    }
    p.close();
  }

  // ------------------------------------------------------------------------------------------ the harder cases
  for (const size of [sizes[1], sizes[2]]) {
    const tag = `${size.name}-dark-hard`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await open(tag, { width: size.width, height: size.height }, size.surface, 'dark');
    const t = tools(p);
    const wallFocus = () => p.guest('doc.querySelector(".dc-wall").focus(); return true');
    const count = async () => (await t.items()).length;
    const spot = await t.board(0);
    const line = async (dy) => {
      await p.key('P', { shift: true, code: 'KeyP' });
      await t.drag({ x: spot.x + spot.w * 0.2, y: spot.y + spot.h * dy }, { x: spot.x + spot.w * 0.8, y: spot.y + spot.h * dy }, 12);
      await p.key('Escape');
    };
    await wallFocus();

    // ---- draw, move a screen, draw: three presses of Ctrl+Z take them back in that order
    await line(0.6);
    await checkSoon(async () => (await count()) === 1, `${tag}: Shift+P draws (and does not present)`);
    const second = await t.board(1);
    const layout = await t.layout();
    await t.drag({ x: second.x + second.w * 0.5, y: second.y + second.h * 0.1 }, { x: second.x + second.w * 0.5 + 30, y: second.y + second.h * 0.1 + 12 }, 10);
    await checkSoon(async () => (await t.layout()) !== layout, `${tag}: a drag on a screen moves the screen`);
    await p.key('Escape');
    await wallFocus();
    await line(0.8);
    await checkSoon(async () => (await count()) === 2, `${tag}: a second line`);
    const moved = await t.layout();
    await wallFocus();
    await p.key('z', { ctrl: true, code: 'KeyZ' });
    await checkSoon(async () => (await count()) === 1 && (await t.layout()) === moved, `${tag}: the first Ctrl+Z takes the second line`);
    await p.key('z', { ctrl: true, code: 'KeyZ' });
    await checkSoon(async () => (await t.layout()) !== moved && (await count()) === 1, `${tag}: the second one the screen's move`);
    await p.key('z', { ctrl: true, code: 'KeyZ' });
    await checkSoon(async () => (await count()) === 0, `${tag}: the third one the first line`);
    await p.key('Z', { ctrl: true, shift: true, code: 'KeyZ' });
    await checkSoon(async () => (await count()) === 1, `${tag}: Redo brings a line back`);

    // ---- Hand: a drag that starts on a drawing pans the wall
    await p.key('h');
    check((await t.pressed()) === 'hand', `${tag}: H is Hand, and the row shows it`);
    const c0 = await t.camera();
    const kept = JSON.stringify(await t.items());
    await t.drag({ x: spot.x + spot.w * 0.5, y: spot.y + spot.h * 0.6 }, { x: spot.x + spot.w * 0.5 + 40, y: spot.y + spot.h * 0.6 + 20 });
    const c1 = await t.camera();
    check(Math.abs(c1.x - c0.x - 40) < 2 && JSON.stringify(await t.items()) === kept, `${tag}: and a drag pans, over a drawing too (${(c1.x - c0.x).toFixed(1)})`);
    await t.drag({ x: spot.x + spot.w * 0.5 + 40, y: spot.y + spot.h * 0.6 + 20 }, { x: spot.x + spot.w * 0.5, y: spot.y + spot.h * 0.6 });
    await p.key('h');
    check((await t.pressed()) === 'select', `${tag}: H again is Select`);

    // ---- pick the line, send it with an ask, delete it
    await p.clickAt(spot.x + spot.w * 0.5, spot.y + spot.h * 0.6);
    await p.settle(200);
    const id = (await t.items())[0].id;
    await p.key('a');
    await p.settle(350);
    await t.type('Make this bigger');
    await p.key('Enter');
    await checkSoon(async () => JSON.stringify((await p.routeLastBody('POST /designs/:slug/prompt')) ?? '').includes(id), `${tag}: the ask names the picked drawing`);
    console.log(JSON.stringify(await p.routeLastBody('POST /designs/:slug/prompt')));
    await p.key('Escape');
    await p.settle(300);
    await wallFocus();
    await p.clickAt(spot.x + spot.w * 0.5, spot.y + spot.h * 0.6);
    await p.settle(150);
    await p.key('Delete');
    await checkSoon(async () => (await count()) === 0, `${tag}: Delete takes the picked drawing away`);

    // ---- the eraser
    await line(0.6);
    await checkSoon(async () => (await count()) === 1, `${tag}: a line to rub out`);
    await p.key('e');
    await t.drag({ x: spot.x + spot.w * 0.5, y: spot.y + spot.h * 0.5 }, { x: spot.x + spot.w * 0.5, y: spot.y + spot.h * 0.7 });
    await checkSoon(async () => (await count()) === 0, `${tag}: E and a drag rub it out`);
    await p.key('Escape');

    // ---- a save that fails says so and keeps the drawing; Try again saves it
    await p.route('POST /designs/:slug/drawings/patch', { status: 500, body: { error: { code: 'internal', message: 'The disk is full.' } } });
    await line(0.7);
    await checkSoon(() => t.shown('.dc-tool-row .dc-wb-notice[data-kind="save-failed"]'), `${tag}: a save that fails says so`);
    await p.settle(300);
    await p.shot(`${tag}-1-save-failed`);
    check((await count()) === 0, `${tag}: nothing was saved yet`);
    await p.route('POST /designs/:slug/drawings/patch', null);
    await p.click('.dc-tool-row .dc-wb-notice-btn-main');
    await checkSoon(async () => (await count()) === 1, `${tag}: Try again saves it`);
    await checkSoon(async () => !(await t.shown('.dc-tool-row .dc-wb-notice[data-kind="save-failed"]')), `${tag}: and the notice goes`);

    // ---- the agent adds a drawing: it shows, and no screen loads again
    await p.guest('win.__loads = 0; for (const f of doc.querySelectorAll(".dc-board iframe")) f.addEventListener("load", () => { win.__loads += 1; }); return true');
    const wallId = JSON.parse(await p.guest(`return win.__dcFake.drawings.text(${q(SLUG)})`)).pages[0].id;
    const many = Array.from({ length: 400 }, (_, i) => ({ id: `s_${i}`, type: 'shape', shape: i % 2 ? 'ellipse' : 'rect', x: (i % 20) * 90, y: Math.floor(i / 20) * 110, w: 70, h: 80, color: 'terracotta', fill: 'hollow' }));
    await p.guest(`win.__dcFake.drawings.agentWrite(${q(SLUG)}, ${q(JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: wallId, title: 'Main', items: many }] }))}); return true`);
    await p.settle(900);
    await p.shot(`${tag}-2-agent`);
    check((await p.guest('return win.__loads')) === 0, `${tag}: the agent's drawings show and no screen loaded again`);

    // ---- panning with 400 drawings stays smooth
    const frames = await p.guest(`return (async () => { const wall = doc.querySelector('.dc-wall'); const r = wall.getBoundingClientRect(); const times = []; let last = performance.now();
      for (let i = 0; i < 60; i += 1) { wall.dispatchEvent(new WheelEvent('wheel', { deltaX: i < 30 ? 6 : -6, deltaY: i < 30 ? 4 : -4, clientX: r.left + 80, clientY: r.top + 80, bubbles: true, cancelable: true })); await new Promise((f) => requestAnimationFrame(f)); const n = performance.now(); times.push(n - last); last = n; }
      times.sort((a, b) => a - b); return { median: times[30], p95: times[56], worst: times[59] }; })()`);
    check(frames.p95 < 40, `${tag}: panning with 400 drawings (median ${frames.median.toFixed(1)} ms, p95 ${frames.p95.toFixed(1)}, worst ${frames.worst.toFixed(1)})`);

    // ---- a broken file: said in words, and the drawings stay in view
    await p.guest(`win.__dcFake.drawings.agentWrite(${q(SLUG)}, '{ "schema": '); return true`);
    await checkSoon(() => t.shown('.dc-tool-row .dc-wb-notice[data-kind="broken-file"]'), `${tag}: a file that can't be read says so`);
    await p.settle(300);
    await p.shot(`${tag}-3-broken`);
    console.log(await p.guest('return doc.querySelector(".dc-tool-row .dc-wb-notice")?.textContent'));
    p.close();
  }

  // ------------------------------------------------------------------------------------------ fingers, in a rail on a touch screen
  if (!only || only.test('touch')) {
    const tag = 'rail-480-dark-touch';
    console.log(tag);
    const p = await open(tag, { width: 480, height: 780, device: { formFactor: 'tablet', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 0, left: 0 }, keyboard: 0 } }, 'panel', 'dark');
    const t = tools(p);
    const touch = async (type, points) => {
      await p.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y, id]) => ({ x, y, id })) });
      await sleep(25);
    };
    const small = await p.guest('return [...doc.querySelectorAll(".dc-tool-row .dc-wb-toolbar button")].map((b) => b.getBoundingClientRect()).filter((r) => r.width > 0 && (r.width < 44 || r.height < 44)).length');
    check(small === 0, `${tag}: every button of the row is 44 px for a finger`);
    const spot = await t.board(0);
    await p.click('.dc-tool-row .dc-wb-tool[data-tool="draw"]');
    await p.settle(200);
    const c0 = await t.camera();
    await touch('touchStart', [[spot.x + 40, spot.y + 60, 1]]);
    for (let i = 1; i <= 10; i += 1) await touch('touchMove', [[spot.x + 40 + i * 9, spot.y + 60 + Math.sin(i) * 6, 1]]);
    await touch('touchEnd', []);
    await checkSoon(async () => (await t.items()).length === 1, `${tag}: with Pencil on a finger draws`);
    check(JSON.stringify(await t.camera()) === JSON.stringify(c0), `${tag}: and the wall stays`);
    await touch('touchStart', [[spot.x + 40, spot.y + 60, 1]]);
    await touch('touchStart', [[spot.x + 40, spot.y + 60, 1], [spot.x + 120, spot.y + 60, 2]]);
    for (let i = 1; i <= 8; i += 1) await touch('touchMove', [[spot.x + 40 - i * 3, spot.y + 60 + i * 4, 1], [spot.x + 120 + i * 3, spot.y + 60 + i * 4, 2]]);
    await touch('touchEnd', []);
    await p.settle(300);
    check((await t.camera()).s > c0.s && (await t.items()).length === 1, `${tag}: two fingers zoom and pan, and draw nothing`);
    await p.shot(`${tag}-1`);
    p.close();
  }

  // ------------------------------------------------------------------------------------------ a selection box, labels, an old version
  for (const size of sizes) for (const theme of ['dark', 'light']) {
    const tag = `${size.name}-${theme}-box`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await open(tag, { width: size.width, height: size.height }, size.surface, theme);
    const t = tools(p);
    // Four drawings on the first screen (two of them labelled outlines), one label on the second screen's dark part.
    const made = await p.guest(`const m = doc.querySelector('.dc-wall-world').style.transform.match(/translate\\(([-\\d.e]+)px, ([-\\d.e]+)px\\) scale\\(([-\\d.e]+)\\)/); const wall = doc.querySelector('.dc-wall').getBoundingClientRect();
      const at = (id, fx, fy, fw, fh) => { const r = doc.querySelector('.dc-board iframe[title*="' + id + '"], .dc-board[data-board*="' + id + '"] iframe')?.getBoundingClientRect(); if (!r) return null; return { x: Math.round((r.left + r.width * fx - wall.left - m[1]) / m[3]), y: Math.round((r.top + r.height * fy - wall.top - m[2]) / m[3]), w: Math.round(r.width * fw / m[3]), h: Math.round(r.height * fh / m[3]) }; };
      const shape = (id, box, text) => ({ id, type: 'shape', shape: 'rect', ...box, color: 'terracotta', fill: 'hollow', size: 'l', text });
      const items = [shape('s_light', at('Home', 0.04, 0.3, 0.36, 0.22), 'Light screen'), { id: 't_light', type: 'text', ...at('Home', 0.04, 0.6, 0.36, 0.08), text: 'Plain words', color: 'terracotta', size: 'xl' }, shape('s_arch', at('Home', 0.6, 0.4, 0.3, 0.2), 'On red'), shape('s_dark', at('Pricing', 0.37, 0.46, 0.26, 0.24), 'Dark part')];
      const wallId = JSON.parse(win.__dcFake.drawings.text(${q(SLUG)}) ?? 'null')?.pages[0]?.id ?? 'main';
      win.__dcFake.drawings.agentWrite(${q(SLUG)}, JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: wallId, title: 'Main', items }] })); return items`);
    await p.settle(900);
    const notice = '.dc-tool-row .dc-wb-notice [aria-label*="ismiss"]';
    if (await t.shown(notice)) await p.click(notice);
    await p.settle(200);
    await p.shot(`${tag}-1-labels`);
    /** A box from bare wall, Shift held. */
    const shiftDrag = async (from, to) => {
      const mouse = (type, x, y, buttons) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && buttons === 0 ? 'none' : 'left', buttons, clickCount: 1, modifiers: 8 });
      await mouse('mouseMoved', from.x, from.y, 0);
      await mouse('mousePressed', from.x, from.y, 1);
      for (let i = 1; i <= 8; i += 1) {
        await mouse('mouseMoved', from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8, 1);
        await sleep(15);
      }
      await p.shot(`${tag}-2-box`);
      await mouse('mouseReleased', to.x, to.y, 0);
      await p.settle(250);
    };
    const wallBox = await p.rect('.dc-wall');
    const px = async (item, fx, fy) => {
      const c = await t.camera();
      return { x: wallBox.x + c.x + (item.x + item.w * fx) * c.s, y: wallBox.y + c.y + (item.y + item.h * fy) * c.s };
    };
    const picked = () => p.guest('return [...doc.querySelectorAll(".dc-draw-layer [aria-selected=true], .dc-draw-layer [aria-current=true]")].length');
    const count = async () => (await t.items()).length;
    const [light, plain] = made;
    const layout = await t.layout();
    const from = { x: wallBox.x + 5, y: (await px(light, 0, -0.25)).y };
    const to = { x: (await px(light, 1.12, 0)).x, y: (await px(plain, 0, 1.6)).y };
    const ask = async () => p.guest('return doc.querySelector(".dc-ask-chip:not([hidden])")?.textContent ?? ""');

    // ---- round two drawings, cutting into their screen: the drawings, and one Undo for the move
    await shiftDrag(from, to);
    check((await ask()).includes('2 drawings'), `${tag}: a box round two drawings picks the two (${await ask()}, ${await picked()})`);
    check(!(await t.shown('.dc-arrange-bar')), `${tag}: and no screen`);
    const was = await t.items();
    const grip = await px(light, 0, 0.5);
    await t.drag(grip, { x: grip.x + 12, y: grip.y + 9 });
    await checkSoon(async () => (await t.items()).filter((item, i) => item.x !== was[i].x).length === 2, `${tag}: a drag moves both`);
    const moved = (await t.items()).map((item, i) => [item.x - was[i].x, item.y - was[i].y]);
    check(moved[0].join() === moved[1].join(), `${tag}: by the same amount (${JSON.stringify(moved.slice(0, 2))})`);
    await p.key('z', { ctrl: true, code: 'KeyZ' });
    await checkSoon(async () => JSON.stringify((await t.items()).map(({ x, y }) => [x, y])) === JSON.stringify(was.map(({ x, y }) => [x, y])), `${tag}: one Undo puts both back`);
    await p.key('Escape');
    await shiftDrag(from, to);
    await p.key('Delete');
    await checkSoon(async () => (await count()) === 2, `${tag}: a box and Delete take both away`);
    await p.key('z', { ctrl: true, code: 'KeyZ' });
    await checkSoon(async () => (await count()) === 4, `${tag}: one Undo brings both back`);
    await p.key('Escape');
    check((await t.layout()) === layout, `${tag}: no screen moved`);

    // ---- round a whole screen with its drawings: the screen, as before
    const home = await p.guest('const r = [...doc.querySelectorAll(".dc-board:not([data-ghost])")][0].getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom }');
    await shiftDrag({ x: wallBox.x + 5, y: Math.max(wallBox.y + 3, home.y - 30) }, { x: home.r + 5, y: home.b + 4 });
    check(!(await ask()).includes('drawing') && (await p.guest('return doc.querySelectorAll(".dc-board[data-picked=true]").length')) >= 1, `${tag}: a box round a whole screen picks the screen, not its drawings`);
    await p.key('Escape');
    await p.settle(200);

    // ---- close up: labels and plain words over a light, a red and a dark part of a screen
    for (const [name, item] of [['light', light], ['red', made[2]], ['dark', made[3]]]) {
      await p.key('!', { shift: true, code: 'Digit1' });
      await p.settle(400);
      for (let i = 0; i < 5; i += 1) {
        const at = await px(item, 0.5, 0.5);
        await p.wheel(at.x, at.y, 0, -100, { ctrl: true });
        await p.settle(120);
      }
      await p.settle(500);
      await p.shot(`${tag}-4-close-${name}`);
    }
    await p.key('!', { shift: true, code: 'Digit1' });
    await p.settle(400);

    // ---- an old version on show: nothing the user presses reaches the drawings
    if (size.name !== 'rail-320') {
      const text = await p.guest(`return win.__dcFake.drawings.text(${q(SLUG)})`);
      if (size.surface === 'panel') await p.click('.dc-compact-actions .dc-versions-btn');
      else await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Versions' });
      await p.waitFor('return !!doc.querySelector(".dc-version")', 'the versions list');
      await p.click('.dc-version .oc-sdk-btn', { text: 'View', nth: 1 });
      await p.waitFor('return !!doc.querySelector(".dc-viewing")', 'the viewing banner');
      await p.settle(500);
      await p.guest('doc.querySelector(".dc-wall").focus(); return true');
      await p.key('r');
      const v = await p.rect('.dc-wall');
      await t.drag({ x: v.x + 40, y: v.y + 60 }, { x: v.x + 140, y: v.y + 120 });
      await p.key('a', { ctrl: true, code: 'KeyA' });
      await p.key('Delete');
      await p.key('z', { ctrl: true, code: 'KeyZ' });
      await p.settle(700);
      await p.shot(`${tag}-3-old-version`);
      check((await p.guest(`return win.__dcFake.drawings.text(${q(SLUG)})`)) === text, `${tag}: with an old version on show the drawings can't be changed`);
      await p.click('.dc-viewing .oc-sdk-btn', { text: 'Back to current' });
      await p.settle(700);
      check((await count()) === 4 && !(await p.guest('return doc.querySelector(".dc-draw-layer").hasAttribute("data-off")')), `${tag}: back on the current design they are all there`);
    }
    p.close();
  }

  // ------------------------------------------------------------------------------------------ what QA found
  const qa = async (name, size, fn, theme = 'dark') => {
    const tag = `${size.name}-${theme}-${/^\d/.test(name) ? 'qa-' : ''}${name}`;
    if (only && !only.test(tag)) return;
    console.log(tag);
    const p = await open(tag, { width: size.width, height: size.height }, size.surface, theme);
    const t = tools(p);
    const more = {
      write: (items, page = 'main') => p.guest(`win.__dcFake.drawings.agentWrite(${q(SLUG)}, ${q(JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: page, title: 'Main', items }] }))}); return true`),
      /** The wall's own coordinates of a point of the frame, and back. */
      world: async (x, y) => {
        const c = await t.camera();
        const wall = await p.rect('.dc-wall');
        return { x: Math.round((x - wall.x - c.x) / c.s), y: Math.round((y - wall.y - c.y) / c.s) };
      },
      screen: async (x, y) => {
        const c = await t.camera();
        const wall = await p.rect('.dc-wall');
        return { x: wall.x + c.x + x * c.s, y: wall.y + c.y + y * c.s };
      },
      focus: () => p.guest('doc.querySelector(".dc-wall").focus(); return true'),
      double: async (at) => {
        for (const clickCount of [1, 2]) for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount });
        await p.settle(500);
      },
      text: (selector) => p.guest(`return [...doc.querySelectorAll(${q(selector)})].filter((n) => n.getClientRects().length > 0).map((n) => n.textContent).join(' ')`),
      mode: async (label) => {
        await p.guest(`[...doc.querySelectorAll('button, [role=tab], [role=radio]')].find((n) => n.textContent.trim() === ${q(label)} && n.getClientRects().length > 0).click(); return true`);
        await p.settle(400);
      },
      back: async () => {
        await p.guest('[...doc.querySelectorAll("button")].find((n) => (n.textContent.trim() === "Library" || n.getAttribute("aria-label") === "Back to designs") && n.getClientRects().length > 0).click(); return true');
        await p.settle(700);
      },
      reopen: async () => {
        await listReady(p);
        const row = await p.guest(`return !!doc.querySelector('.dc-row[data-slug="${SLUG}"]')`);
        await p.click(row ? `.dc-row[data-slug="${SLUG}"] .dc-row-main` : `.dc-card[data-slug="${SLUG}"] .dc-card-main`);
        await wallReady(p, 1);
        await p.settle(900);
      },
      /** The words on the wall, its toasts and its notices. */
      said: () => p.guest('return [...doc.querySelectorAll(".dc-notices, .dc-wb-notice, .oc-sdk-toast, .dc-toast, [role=status], [role=alert]")].map((n) => n.textContent).join(" ") + " " + (win.parent.document.body.textContent ?? "")'),
    };
    try {
      await fn(p, t, more, tag);
    } catch (error) {
      check(false, `${tag}: threw ${String(error.message).slice(0, 200)}`);
    }
    p.close();
  };
  const [RAIL, , PAGE] = sizes;
  const words = (at, text, id = 'w_1') => ({ id, type: 'text', x: at.x, y: at.y, w: 320, text, color: 'terracotta', size: 'xl' });
  const isLine = { id: 'agent_1', type: 'text', x: 0, y: 0, w: 300, text: 'agent', color: 'blue' };

  // 1. words typed into a text that was there already, which the agent takes away
  await qa('1-existing', PAGE, async (p, t, m, tag) => {
    const b = await t.board(0);
    const at = await m.world(b.x + b.w * 0.2, b.y + b.h * 0.4);
    await m.write([words(at, 'mine')]);
    await p.settle(500);
    await m.double(await m.screen(at.x + 30, at.y + 20));
    await t.type(' plus more');
    await m.write([isLine]);
    await p.settle(800);
    check((await m.text('.dc-wb-notice')).includes('plus more'), `${tag}: the agent takes the text away: what was typed waits in a notice (${await m.text('.dc-wb-notice')})`);
    await p.shot(tag);
    await p.click('.dc-wb-notice button', { text: 'Put back' });
    await checkSoon(async () => (await t.items()).some((item) => String(item.text).includes('plus more')), `${tag}: Put back brings the words back`);
  });

  // 2. leaving with words that wait
  const cellGone = async (p, t, m, left) => {
    const b = await t.board(0);
    await m.focus();
    await p.key('T', { shift: true, code: 'KeyT' });
    await p.clickAt(b.x + b.w * 0.2, b.y + b.h * 0.3);
    await p.settle(600);
    await t.type('cell to keep');
    await p.settle(700);
    await checkSoon(async () => (await t.items()).length === 1, 'the table is saved');
    await m.write(left);
    await p.settle(700);
  };
  await qa('2-leave', PAGE, async (p, t, m, tag) => {
    await cellGone(p, t, m, [isLine]);
    check((await m.text('.dc-wb-notice')).includes('cell to keep'), `${tag}: the words wait in a notice`);
    await m.back();
    await checkSoon(async () => JSON.stringify(await t.items()).includes('cell to keep'), `${tag}: leaving puts them back`);
    await m.reopen();
    check(JSON.stringify(await t.items()).includes('cell to keep'), `${tag}: and they are there on the way back in`);
  });
  await qa('2-held', PAGE, async (p, t, m, tag) => {
    await cellGone(p, t, m, Array.from({ length: 3000 }, (_, i) => ({ ...isLine, id: `a_${i}`, x: i * 10 })));
    await m.back();
    check(await t.shown('.dc-wall'), `${tag}: no room for them: the canvas stays open once`);
    check((await m.said()).includes('can’t be put back yet'), `${tag}: and says why`);
    await p.shot(tag);
    await m.back();
    check(!(await t.shown('.dc-wall')), `${tag}: the second time it leaves`);
  });

  await qa('2-typing', PAGE, async (p, t, m, tag) => {
    const b = await t.board(0);
    await m.focus();
    await p.key('T', { shift: true, code: 'KeyT' });
    await p.clickAt(b.x + b.w * 0.2, b.y + b.h * 0.3);
    await p.settle(600);
    await t.type('half a cell');
    await m.back();
    await checkSoon(async () => JSON.stringify(await t.items()).includes('half a cell'), `${tag}: leaving in the middle of a cell saves it`);
  });
  await qa('2-pin', PAGE, async (p, t, m, tag) => {
    const [pin] = await p.guest('return [...doc.querySelectorAll(".dc-pin")].map((n) => n.getBoundingClientRect()).map((r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 }))');
    await m.focus();
    await p.key('P', { shift: true, code: 'KeyP' });
    await t.drag({ x: pin.x - 30, y: pin.y }, { x: pin.x + 50, y: pin.y }, 10);
    await checkSoon(async () => (await t.items()).length === 1, `${tag}: a line can be drawn across a pin`);
    await p.shot(tag);
  });

  // 3. Undo and Redo of what can't be seen
  const line = async (p, t, m) => {
    const b = await t.board(0);
    await m.focus();
    await p.key('P', { shift: true, code: 'KeyP' });
    await t.drag({ x: b.x + 30, y: b.y + 60 }, { x: b.x + 160, y: b.y + 90 });
    await p.key('Escape');
    await checkSoon(async () => (await t.items()).length === 1, 'the line is saved');
  };
  const undo = (p) => p.key('z', { ctrl: true, code: 'KeyZ' });
  const redos = [(p) => p.key('Z', { ctrl: true, shift: true, code: 'KeyZ' }), (p) => p.key('y', { ctrl: true, code: 'KeyY' })];
  await qa('3-play', PAGE, async (p, t, m, tag) => {
    await line(p, t, m);
    await m.mode('Play');
    await m.focus();
    await undo(p);
    await p.settle(700);
    check((await t.items()).length === 1, `${tag}: Undo in Play leaves the drawing`);
    check((await m.said()).includes('Switch to Edit'), `${tag}: and says how to undo it`);
    await m.mode('Edit');
    await m.focus();
    await undo(p);
    await checkSoon(async () => (await t.items()).length === 0, `${tag}: Undo in Edit takes it back`);
    await m.mode('Play');
    for (const redo of redos) {
      await m.focus();
      await redo(p);
      await p.settle(600);
      check((await t.items()).length === 0, `${tag}: Redo in Play brings nothing back`);
    }
  });
  await qa('3-wall', PAGE, async (p, t, m, tag) => {
    await p.click('.dc-wall-add');
    await p.type('.dc-wall-input', 'Admin');
    await p.key('Enter', { focus: '.dc-wall-input' });
    await p.settle(600);
    const go = async (main) => {
      await p.click(main ? '.dc-wall-tab-button[data-wall="main"]' : '.dc-wall-tab-button:not([data-wall="main"])');
      await p.settle(600);
      await m.focus();
    };
    const onMain = () => p.guest('return doc.querySelector(".dc-wall-tab-button[data-wall=main]").getAttribute("aria-selected") === "true"');
    await go(true);
    await line(p, t, m);
    for (const redo of redos) {
      await go(false);
      await undo(p);
      await checkSoon(async () => (await t.items()).length === 0 && (await onMain()), `${tag}: Undo on another wall opens the drawing's wall`);
      await go(false);
      await redo(p);
      await checkSoon(async () => (await t.items()).length === 1 && (await onMain()), `${tag}: and so does Redo`);
    }
  });

  // 4. the bar over the text being typed is over the pins too
  for (const [size, theme] of [[RAIL, 'dark'], [RAIL, 'light'], [PAGE, 'dark']])
    await qa('4-bar', size, async (p, t, m, tag) => {
      const pins = await p.guest('return [...doc.querySelectorAll(".dc-pin")].map((n) => n.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 }))');
      const pin = await m.world(pins[0].x, pins[0].y);
      const { s } = await t.camera();
      const scale = size === RAIL ? Math.max(0.5, s) : s;
      const at = { x: pin.x - 60, y: Math.round(pin.y + 80 / scale) };
      await m.write([words(at, 'Under a pin')]);
      await p.settle(500);
      await m.double(await m.screen(at.x + 20, at.y + 14));
      await p.settle(500);
      const seen = await p.guest(`const bar = doc.querySelector('.dc-wb-editor-bar'); const r = bar.getBoundingClientRect(); const over = [...doc.querySelectorAll('.dc-pin')].map((n) => n.getBoundingClientRect()).filter((n) => n.right > r.left && n.left < r.right && n.bottom > r.top && n.top < r.bottom).length;
        let covered = 0; for (let x = r.left + 4; x < r.right - 4; x += 5) for (const y of [r.top + 6, r.top + r.height / 2, r.bottom - 6]) { const hit = doc.elementFromPoint(x, y); if (hit !== null && !bar.contains(hit) && hit.closest('.dc-wall') !== null) covered += 1; } return { over, covered }`);
      check(seen.over > 0, `${tag}: a pin is where the formatting bar is (${JSON.stringify(seen)})`);
      check(seen.covered === 0, `${tag}: and the bar is over it`);
      await p.shot(tag);
    }, theme);

  // 5. with a tool on, the comment outline does not follow the mouse
  await qa('5-hover', PAGE, async (p, t, m, tag) => {
    const b = await t.board(0);
    const outline = () => p.guest('return [...doc.querySelectorAll(".dc-hover")].some((n) => n.getClientRects().length > 0 && getComputedStyle(n).visibility !== "hidden")');
    await m.focus();
    await p.move(b.x + 80, b.y + 90);
    await p.settle(300);
    check(await outline(), `${tag}: Select shows the part under the mouse`);
    await p.key('P', { shift: true, code: 'KeyP' });
    await p.settle(200);
    check(!(await outline()), `${tag}: a tool on clears it at once`);
    await p.move(b.x + 120, b.y + 130);
    await p.settle(300);
    check(!(await outline()), `${tag}: and it stays away`);
    await p.key('Escape');
    await p.settle(100);
    check((await t.pressed()) === 'select', `${tag}: Escape puts the tool away, also with the keyboard on the wall`);
    await p.move(b.x + 90, b.y + 100);
    await p.settle(300);
    check(await outline(), `${tag}: back with Select`);
  });

  // 6. the first-run tip is over the pencil's options
  await qa('6-tip', PAGE, async (p, t, m, tag) => {
    await m.focus();
    await p.key('P', { shift: true, code: 'KeyP' });
    await p.settle(400);
    const gap = await p.guest('const tip = doc.querySelector(".dc-arrange-hint:not(.dc-floor-hint)"); tip.dataset.shown = "true"; await new Promise((done) => setTimeout(done, 400)); const row = doc.querySelector(".dc-tool-row .dc-wb-format").getBoundingClientRect(); return Math.round(row.top - tip.getBoundingClientRect().bottom)'.replace(/^/, 'return (async () => { ').replace(/$/, ' })()'));
    check(gap >= 4 && gap < 40, `${tag}: the tip is just above the pencil's options (${gap})`);
    await p.shot(tag);
  });

  // 7. a new table on the rail
  for (const theme of ['dark', 'light'])
    await qa('7-table', RAIL, async (p, t, m, tag) => {
      const b = await t.board(0);
      await m.focus();
      await p.key('T', { shift: true, code: 'KeyT' });
      await p.clickAt(b.x + b.w * 0.5, b.y + b.h * 0.4);
      await p.settle(900);
      await p.shot(tag);
      await checkSoon(async () => (await t.items()).length === 1, `${tag}: the new table is saved`);
      const [table] = await t.items();
      const { s } = await t.camera();
      check(table.w * s >= 220, `${tag}: the new table is big enough to use (${Math.round(table.w * s)} px)`);
      const left = await m.screen(table.x, table.y);
      const right = await m.screen(table.x + table.w, table.y + table.h);
      check(left.x >= wallLeft(await p.rect('.dc-wall')) && right.x <= 320, `${tag}: and whole on the rail`);
      await p.key('Escape');
      await p.key('Escape');
      await p.settle(400);
      const under = await p.guest(`const out = []; for (const n of doc.querySelectorAll('.dc-draw-layer :is(.dc-wb-table-options, .dc-wb-table-fill, .dc-wb-table-grip)')) { const r = n.getBoundingClientRect(); if (r.width === 0) continue; const hit = doc.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); if (!n.contains(hit)) out.push(n.className + ' under ' + (hit?.className ?? 'nothing')); } return out`);
      check(under.length === 0, `${tag}: nothing covers its buttons (${under.join(', ')})`);
      await p.shot(`${tag}-picked`);
    }, theme);

  // 8. a copy of an arrow is a drawing
  await qa('8-copy', PAGE, async (p, t, m, tag) => {
    const a = await t.board(0), b = await t.board(1);
    const from = await m.world(a.x + a.w * 0.7, a.y + a.h * 0.55), to = await m.world(b.x + b.w * 0.3, b.y + b.h * 0.55);
    await m.write([{ id: 'c1', type: 'connector', from, to, color: 'terracotta' }]);
    await p.settle(600);
    const layout = await t.layout();
    const mid = await m.screen(from.x + 60, from.y);
    await p.clickAt(mid.x, mid.y);
    await p.settle(300);
    await p.key('d', { ctrl: true, code: 'KeyD' });
    await checkSoon(async () => (await t.items()).length === 2, `${tag}: Ctrl+D copies the arrow`);
    await p.guest('const data = new DataTransfer(); const el = doc.querySelector(".dc-draw-layer .dc-wb-surface") ?? doc.querySelector(".dc-wall"); for (const type of ["copy", "paste"]) el.dispatchEvent(new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true })); return true');
    await checkSoon(async () => (await t.items()).length === 3, `${tag}: and so does a paste`);
    check((await t.layout()) === layout, `${tag}: the canvas's own arrows are as they were`);
  });

  // 9. an old version shows its own drawings
  for (const [size, theme] of [[PAGE, 'dark'], [PAGE, 'light'], [sizes[1], 'dark']])
    await qa('9-version', size, async (p, t, m, tag) => {
      const b = await t.board(0);
      const at = await m.world(b.x + b.w * 0.2, b.y + b.h * 0.4);
      const old = JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'main', title: 'Main', items: [words(at, 'Old words')] }] });
      await p.guest(`for (const vid of ['v1', 'v2', 'v4', 'v5']) win.__dcFake.drawings.atVersion(${q(SLUG)}, vid, ${q(old)}); return true`);
      await m.write([words(at, 'Words now')]);
      await p.settle(500);
      const now = await p.guest(`return win.__dcFake.drawings.text(${q(SLUG)})`);
      const drawn = () => p.guest('const n = doc.querySelector(".dc-draw-layer"); return getComputedStyle(n).visibility === "hidden" ? "" : [...n.querySelectorAll(".dc-wb-a11y [aria-label]")].map((one) => one.getAttribute("aria-label")).join(" ")');
      if (size.surface === 'panel') await p.click('.dc-compact-actions .dc-versions-btn');
      else await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Versions' });
      await p.waitFor('return !!doc.querySelector(".dc-version")', 'the versions list');
      await p.click('.dc-version .oc-sdk-btn', { text: 'View', nth: 1 });
      await p.waitFor('return !!doc.querySelector(".dc-viewing")', 'the viewing banner');
      await p.settle(800);
      check((await drawn()).includes('Old words') && !(await drawn()).includes('Words now'), `${tag}: an old version shows its own drawings (${await m.text('.dc-viewing-text')}: ${await drawn()})`);
      check(!(await t.shown('.dc-tool-row .dc-wb-notice')), `${tag}: no notice offers to change the drawings out of sight`);
      const press = await m.screen(at.x + 30, at.y + 20);
      await p.clickAt(press.x, press.y);
      await m.double(press);
      await p.key('Delete');
      await p.settle(500);
      check(!(await t.shown('.dc-wb-editor')) && !(await t.shown('.dc-tool-row .dc-wb-format')), `${tag}: and they can't be picked or typed in`);
      check((await p.guest(`return win.__dcFake.drawings.text(${q(SLUG)})`)) === now, `${tag}: the drawings now are untouched`);
      await p.shot(tag);
      await p.click('.dc-viewing .oc-sdk-btn', { text: 'Back to current' });
      await p.settle(600);
      check((await drawn()).includes('Words now') && !(await drawn()).includes('Old words'), `${tag}: back on the current design`);
    }, theme);

  // ------------------------------------------------------------------------------------------ beside the wall's other parts
  // What drawing shares keys, presses and room with: Alt to measure, the check markers, Present, the Layers list, hidden items.
  const alt = (p, type) => p.send('Input.dispatchKeyEvent', { type, key: 'Alt', code: 'AltLeft', windowsVirtualKeyCode: 18, modifiers: type === 'keyUp' ? 0 : 1 });
  const altMove = async (p, at) => {
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y, modifiers: 1 });
    await p.settle(250);
  };
  const lines = (p) => p.guest('return doc.querySelectorAll(".dc-measure:not([hidden]) .dc-measure-value").length');
  const box = (id, at, extra = {}) => ({ id, type: 'shape', shape: 'rect', x: at.x, y: at.y, w: 200, h: 140, color: 'terracotta', fill: 'solid', text: id, ...extra });

  await qa('mix-measure', PAGE, async (p, t, m, tag) => {
    const b = await t.board(0);
    const at = (x, y) => ({ x: b.x + b.w * x, y: b.y + b.h * y });
    await p.clickAt(at(0.2, 0.3).x, at(0.2, 0.3).y);
    await p.settle(700);
    await t.type('A note in progress');
    await m.focus();
    await altMove(p, at(0.5, 0.6));
    await alt(p, 'rawKeyDown');
    await altMove(p, at(0.6, 0.7));
    check((await lines(p)) > 0, `${tag}: Alt measures from the picked part with Select on`);
    await alt(p, 'keyUp');
    await p.key('P', { shift: true, code: 'KeyP' });
    await alt(p, 'rawKeyDown');
    await altMove(p, at(0.62, 0.72));
    await altMove(p, at(0.55, 0.65));
    check((await lines(p)) === 0, `${tag}: with the pencil on, Alt measures nothing`);
    await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at(0.55, 0.65).x, y: at(0.55, 0.65).y, button: 'left', buttons: 1, clickCount: 1, modifiers: 1 });
    for (let i = 1; i < 8; i += 1) await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at(0.55, 0.65).x + i * 12, y: at(0.55, 0.65).y + i * 4, button: 'left', buttons: 1, modifiers: 1 });
    await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at(0.55, 0.65).x + 84, y: at(0.55, 0.65).y + 28, button: 'left', buttons: 0, clickCount: 1, modifiers: 1 });
    await altMove(p, at(0.7, 0.75));
    check((await lines(p)) === 0, `${tag}: nor after a line drawn with Alt held`);
    await alt(p, 'keyUp');
    await checkSoon(async () => (await t.items()).filter((item) => item.type === 'stroke' || item.type === 'draw').length === 1, `${tag}: a line drawn with Alt held is a line`);
    await p.key('Escape');
    await altMove(p, at(0.5, 0.6));
    await alt(p, 'rawKeyDown');
    await altMove(p, at(0.6, 0.7));
    check((await lines(p)) > 0, `${tag}: with Select again it measures`);
    await alt(p, 'keyUp');
  });

  await qa('mix-keys', PAGE, async (p, t, m, tag) => {
    const b = await t.board(0);
    const at = await m.world(b.x + b.w * 0.32, b.y + b.h * 0.6);
    await m.write([box('low', at), box('high', { x: at.x + 120, y: at.y + 60 })]);
    await p.settle(700);
    const layout = await t.layout();
    const design = await t.others();
    const spot = await m.screen(at.x + 40, at.y + 30);
    await p.clickAt(spot.x, spot.y);
    await p.settle(300);
    const order = async () => (await t.items()).map((item) => `${item.id}@${item.x - at.x},${item.y - at.y}`).join(' ');
    const was = await order();
    for (const [key, code, mods] of [[']', 'BracketRight', {}], ['[', 'BracketLeft', {}], [']', 'BracketRight', { ctrl: true }], ['[', 'BracketLeft', { ctrl: true }], ['ArrowRight', 'ArrowRight', { ctrl: true }], ['ArrowDown', 'ArrowDown', { ctrl: true }], ['ArrowRight', 'ArrowRight', { alt: true }], ['ArrowRight', 'ArrowRight', {}]]) {
      await p.key(key, { code, ...mods });
      await p.settle(700);
    }
    check((await order()).startsWith(was), `${tag}: ] and [ and the arrows leave what is there alone (${was} -> ${await order()})`);
    check((await t.items()).length === 6, `${tag}: Ctrl+arrow twice adds two shapes, each with its arrow (${(await t.items()).length})`);
    // The letter after a shape made that way is its text, also one that is a tool or Present here.
    await p.key('ArrowDown', { code: 'ArrowDown', ctrl: true });
    await p.settle(200);
    await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 't', code: 'KeyT', windowsVirtualKeyCode: 84, text: 't' });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 't', code: 'KeyT', windowsVirtualKeyCode: 84 });
    await t.type('ext');
    check((await t.pressed()) === 'select', `${tag}: the letter after it turns no tool on (${await t.pressed()})`);
    await p.key('Escape');
    await checkSoon(async () => (await t.items()).some((item) => item.text === 'text'), `${tag}: it is the new shape's text`);
    await p.key('Escape');
    await m.focus();
    check((await t.layout()) === layout && (await t.others()) === design, `${tag}: and no screen moved`);
    // P is Present and Shift+P the pencil, with a drawing picked too.
    await p.key('P', { shift: true, code: 'KeyP' });
    await p.settle(200);
    check((await t.pressed()) === 'draw', `${tag}: Shift+P is the pencil`);
    await p.key('p', { code: 'KeyP' });
    await p.settle(900);
    check(await p.guest('return [...doc.querySelectorAll("[class*=present]:not(.dc-present-entry)")].some((n) => n.getClientRects().length > 0)'), `${tag}: P is Present`);
    await p.shot(`${tag}-present`);
  });

  for (const [size, theme] of [[PAGE, 'dark'], [RAIL, 'light']])
    await qa('mix-marker', size, async (p, t, m, tag) => {
      await p.host(`window.frames[0].__dcFake.checks.setExtra(${q(SLUG)}, ['home', 'pricing', 'checkout'].map((screen) => ({ code: 'doc-title', file: 'screens/' + screen + '.html', screen, viewport: null })))`);
      const marks = () => p.guest('const w = doc.querySelector(".dc-wall").getBoundingClientRect(); const row = doc.querySelector(".dc-tool-row .dc-wb-bottom").getBoundingClientRect().top; return [...doc.querySelectorAll(".dc-checkmark:not([data-edge=true])")].map((n) => n.getBoundingClientRect()).filter((r) => r.left > w.left + 60 && r.right < w.right - 60 && r.top > w.top + 60 && r.bottom < row - 60).map((r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 }))');
      await checkSoon(async () => (await marks()).length > 0, `${tag}: a marker shows`);
      const [mark] = await marks();
      const at = await m.world(mark.x - 20, mark.y - 20);
      const s = (await t.camera()).s;
      await m.write([{ ...box('over', at), w: Math.round(60 / s), h: Math.round(50 / s) }]);
      await p.settle(700);
      check(await p.guest(`return doc.elementFromPoint(${mark.x}, ${mark.y})?.closest('.dc-checkmark') !== null`), `${tag}: the marker is over a drawing on the same spot`);
      await p.shot(tag);
      await p.clickAt(mark.x, mark.y);
      await p.settle(400);
      check(await t.shown('.dc-checkcard'), `${tag}: a press on it opens its card`);
      await p.key('Escape');
      await p.settle(300);
      await m.focus();
      await p.key('P', { shift: true, code: 'KeyP' });
      await t.drag(mark, { x: mark.x + 50, y: mark.y + 20 }, 10);
      check(!(await t.shown('.dc-checkcard')), `${tag}: with the pencil on it opens nothing`);
      await checkSoon(async () => (await t.items()).length === 2, `${tag}: and a line can start on it`);
      await p.key('Escape');
      await p.settle(300);
      await p.clickAt(mark.x, mark.y);
      await p.settle(400);
      check(await t.shown('.dc-checkcard'), `${tag}: with Select again it opens`);
    }, theme);

  // A thin line far out: picked, it has to look picked.
  await qa('mix-line', PAGE, async (p, t, m, tag) => {
    const b = await t.board(0);
    const from = { x: b.x + b.w * 0.2, y: b.y + b.h * 0.6 };
    await m.focus();
    await p.key('P', { shift: true, code: 'KeyP' });
    await t.drag(from, { x: from.x + 90, y: from.y }, 8);
    await p.key('Escape');
    await checkSoon(async () => (await t.items()).length === 1, `${tag}: a line`);
    const inked = () => p.guest(`return [...doc.querySelectorAll('.dc-draw-layer canvas')].some((c) => { const r = c.getBoundingClientRect(); const k = c.width / r.width; const d = c.getContext('2d').getImageData(Math.round((${from.x} + 60 - r.x) * k), Math.round((${from.y} - 12 - r.y) * k), 1, Math.round(8 * k)).data; return d.some((v, i) => i % 4 === 3 && v > 100); })`);
    check(!(await inked()), `${tag}: nothing beside it`);
    await p.clickAt(from.x + 60, from.y);
    await p.settle(400);
    check(await inked(), `${tag}: picked, a box round it says so`);
    await p.shot(tag);
  });

  await qa('mix-layers', PAGE, async (p, t, m, tag) => {
    const b = await t.board(0);
    const at = await m.world(b.x + b.w * 0.3, b.y + b.h * 0.6);
    await m.write([box('mine', at)]);
    await p.settle(700);
    const design = await t.others();
    const spot = await m.screen(at.x + 60, at.y + 60);
    await p.clickAt(b.x + b.w * 0.2, b.y + b.h * 0.3);
    await p.settle(600);
    await p.key('Escape');
    await p.click('.dc-toolbar .oc-sdk-btn, .dc-app .oc-sdk-btn', { text: 'Layers' });
    await p.settle(900);
    const row = (n) => p.guest(`const r = doc.querySelectorAll('.dc-layers .dc-layer')[${n}]?.getBoundingClientRect(); return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null`);
    const chosen = () => p.guest('return doc.querySelector(".dc-layers .dc-layer[aria-selected=true]")?.getAttribute("aria-label") ?? null');
    const rung = () => p.guest('return [...doc.querySelectorAll(".dc-selected")].some((n) => !n.hidden && n.getClientRects().length > 0)');
    const second = await row(await p.guest('return [...doc.querySelectorAll(".dc-layers .dc-layer")].findIndex((n) => (n.getAttribute("aria-label") ?? "").startsWith("h1"))'));
    await p.clickAt(second.x, second.y);
    await p.settle(900);
    check((await chosen()) !== null, `${tag}: a row picks its part`);
    const now = await m.screen(at.x + 60, at.y + 60);
    await p.clickAt(now.x, now.y);
    await p.settle(500);
    await p.shot(tag);
    check(await t.shown('.dc-tool-row .dc-wb-format'), `${tag}: a press on a drawing picks it`);
    check(!(await rung()), `${tag}: and lets the part go`);
    // The part's own keys leave a picked drawing alone.
    await p.key('ArrowRight', { alt: true });
    await p.key('H', { shift: true, code: 'KeyH' });
    await p.settle(900);
    check((await p.guest('return doc.querySelector(".dc-notices")?.textContent ?? ""')).trim() === '', `${tag}: no part moved or flipped (${await p.guest('return doc.querySelector(".dc-notices")?.textContent')})`);
    await p.clickAt(second.x, second.y);
    await p.settle(900);
    check((await chosen()) !== null && !(await t.shown('.dc-tool-row .dc-wb-format')), `${tag}: a row lets the drawing go`);
    // H on a row hides the part, and is not the Hand.
    await p.guest('doc.querySelector(".dc-layers .dc-layer[aria-selected=true]").focus(); return true');
    await p.key('h', { code: 'KeyH' });
    await p.settle(500);
    check((await t.pressed()) === 'select', `${tag}: H on a row is not the Hand (${await t.pressed()})`);
    await p.key('h', { code: 'KeyH' });
    // A row with a tool on.
    await m.focus();
    await p.key('P', { shift: true, code: 'KeyP' });
    await p.settle(300);
    const other = await row(3);
    const before = await chosen();
    await p.clickAt(other.x, other.y);
    await p.settle(1200);
    check((await t.items()).length === 1, `${tag}: a row pressed with the pencil on draws nothing`);
    check((await chosen()) !== before, `${tag}: and picks its part`);
    check((await t.others()) === design, `${tag}: the design is as it was`);
  });

  await qa('mix-hidden', PAGE, async (p, t, m, tag) => {
    const b = await t.board(0);
    const at = await m.world(b.x + b.w * 0.3, b.y + b.h * 0.4);
    const far = { x: at.x + 260, y: at.y };
    await m.write([box('gone', at, { hidden: true, text: 'zebra' }), box('seen', far, { text: 'zebra' })]);
    await p.settle(700);
    const names = await p.guest('return [...doc.querySelectorAll(".dc-draw-layer .dc-wb-a11y [aria-label]")].map((n) => n.getAttribute("aria-label")).join(" / ")');
    check((names.match(/zebra/g) ?? []).length === 1, `${tag}: a hidden drawing is not on the wall (${names})`);
    const spot = await m.screen(at.x + 60, at.y + 60);
    await p.shot(tag);
    await m.focus();
    await p.key('E', { code: 'KeyE' });
    await t.drag(spot, { x: spot.x + 10, y: spot.y + 4 }, 4);
    await p.key('Escape');
    await p.settle(500);
    check((await t.items()).length === 2, `${tag}: and the eraser leaves it`);
    await p.key('f', { ctrl: true, code: 'KeyF' });
    await p.settle(400);
    await t.type('zebra');
    await p.settle(1200);
    const found = await p.guest('return [...doc.querySelectorAll(".dc-find-match")].length');
    check(found === 1, `${tag}: Find lists the drawing that shows and not the hidden one (${found})`);
    await p.shot(`${tag}-find`);
  });

  // ------------------------------------------------------------------------------------------ what the user's walk found
  await qa('walk-fit', PAGE, async (p, t, m, tag) => {
    // A pencil line and a table far beside the screens: Fit shows them whole and the map has a block for each.
    const items = [
      { id: 'far_line', type: 'stroke', x: 5200, y: 300, w: 900, h: 400, brush: 'pen', color: 'terracotta', width: 8, points: [0, 0, 0.5, 400, 400, 0.5, 900, 120, 0.5] },
      { ...box('far_box', { x: -2600, y: 200 }), w: 600, h: 400 },
    ];
    const blocks = () => p.guest('return doc.querySelectorAll(".dc-minimap-block").length');
    const before = await blocks();
    await m.write(items);
    await p.settle(700);
    check((await t.items()).length === 2, `${tag}: the line and the box are on the wall`);
    await m.focus();
    await p.key('!', { shift: true, code: 'Digit1' });
    await p.settle(700);
    const wall = await p.rect('.dc-wall');
    const right = await m.screen(6100, 420);
    const left = await m.screen(-2600, 200);
    check(right.x <= wall.x + wall.w && left.x >= wall.x, `${tag}: Fit shows the drawings beside the screens (${Math.round(left.x)} to ${Math.round(right.x)} in ${Math.round(wall.x)} to ${Math.round(wall.x + wall.w)})`);
    check((await blocks()) === before + 2, `${tag}: the map shows both (${before}, then ${await blocks()})`);
    await p.shot(tag);
  });

  await qa('walk-typing', PAGE, async (p, t, m, tag) => {
    const wall = await p.rect('.dc-wall');
    const size = () => p.guest('const n = doc.activeElement; if (!n || !n.closest(".dc-draw-layer")) return null; const r = n.getBoundingClientRect(); return parseFloat(getComputedStyle(n).fontSize) * (r.width / (n.offsetWidth || 1))');
    await m.focus();
    await p.key('r');
    await t.drag({ x: wall.x + 30, y: wall.y + 90 }, { x: wall.x + 130, y: wall.y + 150 });
    await p.settle(300);
    await p.key('Enter');
    await p.settle(700);
    check((await size()) >= 11, `${tag}: words in a new shape are readable while they are typed (${await size()} px)`);
    // The handles and the dots beside them show too.
    const clear = async (id) => {
      const item = (await t.items()).find((one) => one.type === id);
      const a = await m.screen(item.x, item.y);
      const b = await m.screen(item.x + item.w, item.y + item.h);
      const row = await p.rect('.dc-tool-row .dc-wb-toolbar');
      const room = [a.x - wall.x, a.y - wall.y, wall.x + wall.w - b.x, row.y - b.y].map(Math.round);
      check(room.every((px) => px >= 24), `${tag}: the ${id}'s handles are clear of the edges (${room})`);
    };
    await clear('shape');
    await t.type('Readable');
    await p.shot(`${tag}-shape`);
    await p.key('Escape');
    await p.key('Escape');
    await p.key('!', { shift: true, code: 'Digit1' });
    await p.settle(600);
    await pick(p, 'table', 'Table');
    await p.clickAt(wall.x + 90, wall.y + 260);
    await p.settle(1000);
    check((await size()) >= 11, `${tag}: and in a new table's cell (${await size()} px)`);
    await clear('table');
    await t.type('Cell');
    await p.shot(`${tag}-table`);
    // The next cell is in the clear already: the wall stays.
    const camera = JSON.stringify(await t.camera());
    await p.key('Tab');
    await p.settle(500);
    check(JSON.stringify(await t.camera()) === camera, `${tag}: Tab to the next cell leaves the wall where it is`);
  });

  for (const [size, theme] of [[RAIL, 'dark'], [{ ...RAIL, name: 'rail-480', width: 480 }, 'light']]) {
    await qa('walk-far', size, async (p, t, m, tag) => {
      // Fit in the rail goes under 5%: the drawings are where the wall is, and a box drawn there is saved there.
      await m.write([{ ...box('near_box', { x: 3000, y: 300 }), w: 1500, h: 1500 }, { ...box('far_box', { x: 14000, y: 6000 }), w: 1500, h: 1500 }]);
      await p.settle(700);
      await m.focus();
      await p.key('!', { shift: true, code: 'Digit1' });
      await p.settle(700);
      const { s } = await t.camera();
      check(s < 0.045, `${tag}: Fit is under 5% (${s})`);
      const colour = '.dc-tool-row .dc-wb-fmt[data-key="color"]';
      const middle = await m.screen(3750, 1050);
      await p.clickAt(middle.x, middle.y);
      await p.settle(400);
      check(await t.shown(colour), `${tag}: a box is picked where the wall has it`);
      await p.shot(`${tag}-picked`);
      await p.key('Escape');
      const from = await m.screen(6000, 2500);
      const to = { x: from.x + 60, y: from.y + 40 };
      const want = { a: await m.world(from.x, from.y), b: await m.world(to.x, to.y) };
      await m.focus();
      await p.key('r');
      await t.drag(from, to);
      await checkSoon(async () => (await t.items()).length === 3, `${tag}: a box drawn there is saved`);
      const made = (await t.items()).find((item) => item.id !== 'near_box' && item.id !== 'far_box');
      const near = (a, b) => Math.abs(a - b) <= 3 / s;
      check(made && near(made.x, want.a.x) && near(made.y, want.a.y) && near(made.w, want.b.x - want.a.x) && near(made.h, want.b.y - want.a.y), `${tag}: where it was drawn, as big as it was drawn (${q(made && [made.x, made.y, made.w, made.h])} for ${q(want)})`);
      await p.shot(`${tag}-drawn`);
    }, theme);
  }

  for (const still of [false, true]) {
    await qa(still ? 'walk-still' : 'walk-ease', PAGE, async (p, t, m, tag) => {
      if (still) await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      const wall = await p.rect('.dc-wall');
      const before = (await t.camera()).s;
      await m.focus();
      await p.key('r');
      await t.drag({ x: wall.x + 30, y: wall.y + 90 }, { x: wall.x + 130, y: wall.y + 150 });
      await p.settle(300);
      await p.guest('const w = doc.querySelector(".dc-wall-world"); win.__zooms = []; new win.MutationObserver(() => win.__zooms.push(+w.style.transform.match(/scale\\(([-\\d.e]+)\\)/)[1])).observe(w, { attributes: true, attributeFilter: ["style"] }); return true');
      await p.key('Enter');
      await p.settle(900);
      const zooms = await p.guest('return win.__zooms');
      const after = (await t.camera()).s;
      const between = new Set(zooms.filter((z) => z > before * 1.01 && z < after * 0.99)).size;
      check(after > before * 2 && (still ? between === 0 : between >= 3), `${tag}: the wall ${still ? 'goes there at once with reduced motion' : 'eases closer'} (${before} to ${after}, ${between} steps between)`);
    });
  }

  await qa('walk-escape', PAGE, async (p, t, m, tag) => {
    for (const [key, more, words] of [['s', {}, 'Kept sticky'], ['n', {}, 'Kept note'], ['S', { shift: true, code: 'KeyS' }, 'Kept section']]) {
      await m.focus();
      await p.key(key, more);
      await p.settle(300);
      await t.type(words);
      await p.key('Escape');
      await checkSoon(async () => ((await t.layout()) ?? '').includes(words), `${tag}: Escape keeps "${words}"`);
      check(await p.guest('return doc.activeElement === doc.querySelector(".dc-wall")'), `${tag}: and the keyboard is on the wall again`);
    }
    // A note with nothing in it is still no note.
    const count = async () => JSON.parse(await t.layout()).notes.length;
    const had = await count();
    await p.key('n');
    await p.settle(300);
    await p.key('Escape');
    await p.settle(600);
    check((await count()) === had, `${tag}: an empty one goes away`);
    await p.shot(tag);
  });

  await qa('walk-colour', PAGE, async (p, t, m, tag) => {
    const b = await t.board(0);
    const at = await m.world(b.x + 30, b.y + 30);
    await m.write([{ ...box('one', at), w: 500, h: 400 }]);
    await p.settle(700);
    const grab = await m.screen(at.x + 40, at.y + 40);
    const colour = '.dc-tool-row .dc-wb-fmt[data-key="color"]';
    await p.clickAt(grab.x, grab.y);
    await p.settle(300);
    const named = await p.guest(`return doc.querySelector(${q(colour)}).getAttribute('aria-label')`);
    check(named === 'Colour: Terracotta', `${tag}: the red a shape starts with has its name (${named})`);
    await p.click(colour);
    await p.settle(300);
    check(await p.guest('return doc.querySelector(".dc-wb-swatch-btn[data-colour=terracotta]")?.getAttribute("aria-pressed") === "true"'), `${tag}: and its swatch, pressed`);
    await p.shot(tag);
    await p.click('.dc-wb-swatch-btn[data-colour="blue"]');
    await checkSoon(async () => (await t.items())[0].color === 'blue', `${tag}: a colour picked`);
    await p.settle(300);
    await p.key('z', { ctrl: true, code: 'KeyZ' });
    await checkSoon(async () => (await t.items())[0].color === 'terracotta', `${tag}: Ctrl+Z right after takes it back`);
    await p.click(colour);
    await p.settle(300);
    await p.click('.dc-wb-swatch-btn[data-colour="blue"]');
    await p.settle(400);
    await p.key('Delete');
    await checkSoon(async () => (await t.items()).length === 0, `${tag}: Delete right after a colour deletes the shape`);
  });

  for (const size of [PAGE, RAIL]) {
    await qa('walk-edge', size, async (p, t, m, tag) => {
      const wall = await p.rect('.dc-wall');
      const row = await p.rect('.dc-tool-row .dc-wb-toolbar');
      for (const [tool, label, x, y] of [['sticky', 'Sticky note', wall.x + wall.w - 12, wall.y + 14], ['note', 'Note', wall.x + 10, row.y - 14]]) {
        await pick(p, tool, label);
        await p.clickAt(x, y);
        await p.settle(700);
        const r = await p.guest('const r = doc.querySelector(".dc-note[data-editing=true]").getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }');
        check(r.l >= wall.x && r.r <= wall.x + wall.w && r.t >= wall.y && r.b <= row.y, `${tag}: a ${tool} added at the edge is whole on screen (${q(r)} in ${q(wall)}, tools at ${row.y})`);
        await t.type('At the edge');
        await p.shot(`${tag}-${tool}`);
        await p.key('Escape');
        await p.settle(500);
      }
    });
  }

  // ------------------------------------------------------------------------------------------ an older service
  if (!only || only.test('older')) {
    const p = await open('rail-480-dark-tools-older', { width: 480, height: 780 }, 'panel', 'dark', { before: (page) => page.route('GET /designs/:slug/drawings', { status: 404, body: { error: { code: 'not-found', message: 'No such route.' } } }) });
    const t = tools(p);
    await checkSoon(async () => (await p.guest('return [...doc.querySelectorAll(".dc-tool-row .dc-wb-tool")].map((n) => n.dataset.tool).join()')) === 'select,hand,note,sticky,connector,insert,more', 'older service: the row has what the canvas had before');
    console.log(await p.guest('return [...doc.querySelectorAll(".dc-tool-row .dc-wb-tool")].map((n) => n.dataset.tool).join()'));
    check(!(await t.shown('.dc-tool-row .dc-wb-notice')), 'older service: and no complaint');
    await p.shot('rail-480-dark-tools-older');
    p.close();
  }

  // ------------------------------------------------------------------------------------------ a phone
  for (const theme of ['dark', 'light']) {
    const tag = `phone-${theme}-tools`;
    if (only && !only.test(tag)) continue;
    const drawing = { schema: 'design-chamber/board@1', pages: [{ id: 'main', title: 'Main', items: [{ id: 'shape_a', type: 'shape', shape: 'ellipse', x: 200, y: 200, w: 700, h: 300, color: 'terracotta', fill: 'hollow', text: '' }, { id: 'text_a', type: 'text', x: 260, y: 560, w: 700, text: 'Bigger button', color: 'terracotta', size: 'xl' }] }] };
    const p = await open(tag, PHONE, 'page', theme, { before: (page) => page.guest(`win.__dcFake.drawings.agentWrite(${q(SLUG)}, ${q(JSON.stringify(drawing))}); return true`) });
    const t = tools(p);
    check(!(await t.shown('.dc-tool-row')) && (await t.shown('.dc-ask-launch')) && (await t.shown('.dc-draw-layer')), `${tag}: the drawings show, with no row`);
    await p.shot(`${tag}-1`);
    p.close();
  }
};
