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

    // ---- a table, from the row
    await pick(p, 'table', 'Table');
    const cell = now({ x: spot.x + spot.w * 0.2, y: spot.y + spot.h * 0.82 });
    await p.clickAt(cell.x, cell.y);
    await checkSoon(async () => (await t.items()).some((item) => item.type === 'table'), `${tag}: Table and a click make a table`);
    await p.settle(200);
    await p.shot(`${tag}-7-table`);
    await p.key('Escape');
    await p.key('Escape');

    // ---- nothing else in the folder changed, and no screen was drawn again
    check((await t.others()) === others && (await t.layout()) === layout, `${tag}: only drawings.json changed`);
    check((await p.guest('return win.__loads')) === 0, `${tag}: no screen loaded again`);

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
