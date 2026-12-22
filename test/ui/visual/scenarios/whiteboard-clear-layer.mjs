// Visual scenario for the clear layer (rail-parity-and-canvas-tools.md, T3): the whiteboard's board view laid over the
// real canvas wall with `transparent` and `input: { target, wants }`, and the toolbar with a tool list of its own
// (test/ui/board/layer-harness-entry.ts, bundled here). At the rail's 320 and 480 px and the page's 1400 px, dark and light:
//   the screens show through and the drawings follow the wall's camera to the pixel · a press on a drawing is the
//   layer's, a press beside it the wall's · with a tool on, a press draws and the wall stays put · the wheel, Ctrl+wheel
//   and two fingers go to the wall, a tool on or not · letters and names come from the list.

import path from 'node:path';

import { build } from 'esbuild';

export const run = async ({ openPage, check, checkSoon, listReady, thumbsReady, wallReady, sleep, root }) => {
  const bundle = (await build({ entryPoints: [path.join(root, 'test', 'ui', 'board', 'layer-harness-entry.ts')], bundle: true, format: 'iife', platform: 'browser', target: ['es2022'], write: false, logLevel: 'warning' })).outputFiles[0].text;

  const sizes = [
    { surface: 'panel', width: 320, height: 780, layout: 'rail' },
    { surface: 'panel', width: 480, height: 780, layout: 'rail' },
    { surface: 'page', width: 1400, height: 900, layout: 'page' },
  ];
  for (const size of sizes) for (const theme of ['dark', 'light']) {
    const tag = `${size.layout}-${size.width}-${theme}-wb-clear`;
    console.log(tag);
    const p = await openPage({ width: size.width, height: size.height, surface: size.surface, theme, label: tag });
    await listReady(p);
    await thumbsReady(p);
    await p.click(size.layout === 'page' ? '.dc-card[data-slug="coffee-subscription"] .dc-card-main' : '.dc-row[data-slug="coffee-subscription"]');
    await wallReady(p, 1);
    await p.settle(700);

    // Clear of the comment pins, which keep their own presses. The drawings: a shape and words over the first screen, a shape beside it on bare wall.
    // The canvas has its own drawing layer now: this scenario mounts the bare one, so the real one steps out of the way.
    await p.guest('for (const n of doc.querySelectorAll(".dc-tool-row, .dc-draw-layer")) n.remove(); return true');
    await p.guest(`const s = doc.createElement('script'); s.textContent = ${JSON.stringify(bundle)}; doc.head.append(s); return true`);
    await p.guest(`
      const t = doc.querySelector('.dc-wall-world').style.transform.match(/translate\\(([-\\d.]+)px, ([-\\d.]+)px\\) scale\\(([-\\d.]+)\\)/);
      const cam = { x: +t[1], y: +t[2], s: +t[3] };
      const wall = doc.querySelector('.dc-wall').getBoundingClientRect();
      const b = doc.querySelector('.dc-board[data-state="ready"] .dc-frame').getBoundingClientRect();
      const X = (px) => (px - wall.left - cam.x) / cam.s, Y = (py) => (py - wall.top - cam.y) / cam.s, L = (px) => px / cam.s;
      const u = Math.min(b.width, b.height);
      win.__wbl.mount([
        { id: 'shape_on', type: 'shape', shape: 'ellipse', x: X(b.left + b.width * 0.5), y: Y(b.top + b.height * 0.2), w: L(u * 0.5), h: L(u * 0.35), color: 'pink', text: 'Bigger' },
        { id: 'words_on', type: 'text', x: X(b.left + b.width * 0.3), y: Y(b.top + b.height * 0.75), w: L(b.width * 0.6), text: 'Try a shorter headline', size: 'xl' },
      ], ${JSON.stringify(size.layout)}, ${size.width});
      return true`);
    await p.settle(500);
    await p.shot(`${tag}-1-over-screens`);

    const camera = () => p.guest(`const m = doc.querySelector('.dc-wall-world').style.transform.match(/translate\\(([-\\d.]+)px, ([-\\d.]+)px\\) scale\\(([-\\d.]+)\\)/); return { x: +m[1], y: +m[2], s: +m[3] }`);
    const layerCamera = () => p.guest('const c = win.__wbl.view.camera(); return { x: c.x, y: c.y, s: c.scale }');
    const near = (a, b, by = 0.01) => Math.abs(a.x - b.x) < by && Math.abs(a.y - b.y) < by && Math.abs(a.s - b.s) < 0.0001;
    const count = () => p.guest('return win.__wbl.items().length');
    const items = () => p.guest('return JSON.parse(JSON.stringify(win.__wbl.items()))');
    const selection = () => p.guest('return [...win.__wbl.view.selection()]');
    const middle = (id) => p.guest(`const v = win.__wbl.view; const f = v.itemFrame(${JSON.stringify(id)}); const s = v.toScreen({ x: f.x + f.w / 2, y: f.y + f.h / 2 }); const r = doc.querySelector('.dc-wall').getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
    const pickTool = (id) => p.guest(`win.__wbl.tools.setTool(${JSON.stringify(id)}); return true`);
    const mouse = async (type, x, y, buttons = 1) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && buttons === 0 ? 'none' : 'left', buttons, clickCount: 1 });
    const drag = async (from, to) => {
      await mouse('mouseMoved', from.x, from.y, 0);
      await mouse('mousePressed', from.x, from.y);
      for (let i = 1; i <= 6; i += 1) {
        await mouse('mouseMoved', from.x + ((to.x - from.x) * i) / 6, from.y + ((to.y - from.y) * i) / 6);
        await sleep(20);
      }
      await mouse('mouseReleased', to.x, to.y, 0);
      await sleep(150);
    };
    const touch = async (type, points) => {
      await p.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y, id]) => ({ x, y, id })) });
      await sleep(30);
    };
    /** The clear layer's own pixels: how much is painted, and whether its corner is see-through. */
    const painted = () => p.guest(`const c = doc.querySelector('.dc-wb-surface[data-clear] .dc-wb-canvas-base'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n += 1; return n / (d.length / 4)`);

    check((await painted()) > 0.001 && (await painted()) < 0.6, `${tag}: the layer paints its drawings and leaves the rest clear (${(await painted()).toFixed(3)})`);
    check(near(await camera(), await layerCamera()), `${tag}: the layer has the wall's camera`);

    // ---- the row
    const row = await p.guest('return [...doc.querySelectorAll(".dc-wb-toolbar [data-tool]")].map((b) => b.dataset.tool).join(" ")');
    const expected = size.layout === 'page' ? 'select hand text draw eraser shape connector table insert' : size.width < 440 ? 'select text draw shape more' : 'select hand text draw shape insert more';
    check(row === expected, `${tag}: the row is the list given (${row})`);
    check((await p.guest('return doc.querySelector(\'.dc-wb-tool[data-tool="draw"]\').title')) === 'Pencil (Shift+P)', `${tag}: with its own names and keys`);
    check(await p.guest('const c = doc.querySelector(".dc-wb-toolbar"); return c.scrollWidth <= c.clientWidth + 1 && c.getBoundingClientRect().right <= doc.documentElement.clientWidth + 1'), `${tag}: the row fits`);

    const askName = await p.guest('const b = doc.querySelector(".dc-wb-ask"); return { name: b.getAttribute("aria-label"), words: [...b.querySelectorAll(".dc-wb-ask-label")].filter((n) => n.getClientRects().length > 0).map((n) => n.textContent).join() }');
    check(askName.name === 'Ask the agent' && (size.width === 320) === (askName.words === ''), `${tag}: Ask is named, and its icon alone only at 320 px (${JSON.stringify(askName)})`);
    if (size.width === 320) {
      await p.click('.dc-wb-tool[data-tool="more"]');
      await p.settle(200);
      await p.shot(`${tag}-1b-more`);
      check((await p.guest('return [...doc.querySelectorAll("[role=menuitem]")].map((n) => n.textContent.trim()).join()')).endsWith('Screen,Link card'), `${tag}: More tools ends with the list's own Insert`);
      await p.key('Escape');
    }

    // ---- presses with Select: a drawing is the layer's, the rest is the wall's
    const at = await middle('shape_on');
    const c0 = await camera();
    const was = (await items())[0];
    await drag(at, { x: at.x + 24, y: at.y + 18 });
    const now = (await items())[0];
    check(Math.abs(now.x - was.x) > 1 && near(c0, await camera()), `${tag}: a drag on a drawing moves it and the wall stays (${Math.round(now.x - was.x)}, ${Math.round(now.y - was.y)})`);
    check((await selection()).join() === 'shape_on', `${tag}: and selects it`);
    await p.settle(200);
    await p.shot(`${tag}-2-selected`);
    const row2 = await p.guest('const r = doc.querySelector(".dc-wb-format"); return { hidden: r.hidden, name: r.getAttribute("aria-label") }');
    check(!row2.hidden && row2.name.startsWith('Format'), `${tag}: the formatting row is the whiteboard's (${row2.name})`);
    const bareWall = () => p.guest(`const v = win.__wbl.view; const w = doc.querySelector('.dc-wall').getBoundingClientRect(); for (let y = w.top + 40; y < w.bottom - 140; y += 7) for (let x = w.left + 8; x < w.right - 30; x += 7) { const n = doc.elementFromPoint(x, y); if (n && n.closest('.dc-wall') && !n.closest('button, .dc-label, .dc-pin, .dc-minimap, .dc-checkmark, .dc-board') && !v.catches({ x: x - w.left, y: y - w.top })) return { x, y }; } return null`);
    const clear = await bareWall();
    check(clear !== null, `${tag}: found bare wall`);
    const n0 = await count();
    await drag(clear, { x: clear.x + 40, y: clear.y + 30 });
    const kept = (await items())[0];
    check(kept.x === now.x && (await count()) === n0, `${tag}: a drag beside the drawings changes none of them`);

    // ---- the wheel and Ctrl+wheel over a drawing are the wall's, with Select and with a tool on
    for (const tool of ['select', 'draw']) {
      await pickTool(tool);
      const on = await middle('shape_on');
      const a = await camera();
      await p.wheel(on.x, on.y, 0, 40);
      const b = await camera();
      check(Math.abs(b.y - a.y + 40) < 0.5 && near(b, await layerCamera()), `${tag}: ${tool}: the wheel over a drawing pans the wall, and the layer with it (${(b.y - a.y).toFixed(1)})`);
      await p.wheel(on.x, on.y - 40, 0, -100, { ctrl: true });
      const z = await camera();
      check(z.s > b.s && near(z, await layerCamera()), `${tag}: ${tool}: Ctrl+wheel zooms the wall, and the layer with it (${b.s.toFixed(3)} to ${z.s.toFixed(3)})`);
      await p.wheel(on.x, on.y - 40, 0, 100, { ctrl: true });
      await p.wheel(on.x, on.y, 0, -40);
    }
    check((await count()) === n0, `${tag}: none of that drew anything`);

    // ---- a tool on: one press draws, over a screen and over bare wall, and the wall stays
    await pickTool('draw');
    const c1 = await camera();
    const start = await middle('words_on');
    await drag({ x: start.x, y: start.y - 20 }, { x: start.x + 50, y: start.y - 34 });
    check((await count()) === n0 + 1 && (await items()).at(-1).type === 'stroke', `${tag}: with Pencil on, a drag over a screen draws`);
    // Looked for again: the zooms before this moved what is where.
    const bare = (await bareWall()) ?? clear;
    await drag(bare, { x: bare.x + 24, y: bare.y + 60 });
    check((await count()) === n0 + 2 && near(c1, await camera()), `${tag}: and over bare wall too, and the wall stays put`);
    await p.settle(200);
    await p.shot(`${tag}-3-pencil`);

    // ---- two fingers are the wall's, even when the first one started a line
    await p.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    const n1 = await count();
    const f = await middle('shape_on');
    const c2 = await camera();
    await touch('touchStart', [[f.x - 20, f.y, 1]]);
    await touch('touchMove', [[f.x - 24, f.y + 2, 1]]);
    await touch('touchStart', [[f.x - 24, f.y + 2, 1], [f.x + 30, f.y, 2]]);
    for (let i = 1; i <= 5; i += 1) await touch('touchMove', [[f.x - 24 - i * 6, f.y + 2, 1], [f.x + 30 + i * 6, f.y, 2]]);
    await touch('touchEnd', []);
    await sleep(200);
    const c3 = await camera();
    check(c3.s > c2.s * 1.2 && near(c3, await layerCamera()), `${tag}: two fingers pinch the wall with Pencil on (${c2.s.toFixed(3)} to ${c3.s.toFixed(3)})`);
    check((await count()) === n1, `${tag}: and leave no line behind`);
    await p.settle(500);
    await p.shot(`${tag}-4-pinched`);
    // The next single finger draws again.
    const g = await middle('shape_on');
    await touch('touchStart', [[g.x - 10, g.y, 3]]);
    for (let i = 1; i <= 5; i += 1) await touch('touchMove', [[g.x - 10 + i * 5, g.y + i * 3, 3]]);
    await touch('touchEnd', []);
    await sleep(200);
    check((await count()) === n1 + 1 && near(c3, await camera()), `${tag}: one finger draws again after the pinch`);
    await p.send('Emulation.setTouchEmulationEnabled', { enabled: false });

    // ---- keys: the list's letters, and none of the whiteboard's others
    await pickTool('select');
    await p.key('R', { code: 'KeyR', shift: true, focus: '.dc-wb-surface[data-shared]' });
    check((await p.guest('return win.__wbl.tools.tool()')) === 'select', `${tag}: Shift+R is not a letter of this list`);
    // The letters that are on the list go to the canvas's own row first; canvas-tools.mjs checks those.
    await p.key('Escape', { focus: '.dc-wb-surface[data-shared]' });
    await pickTool('select');
    await p.key('m', { code: 'KeyM', focus: '.dc-wb-surface[data-shared]' });
    check((await p.guest('win.__wbl.tools.setTool("mindmap"); win.__wbl.tools.setTool("sticky"); return win.__wbl.tools.tool()')) === 'select', `${tag}: a tool not offered can't start, by its letter or from code`);

    // ---- typing in a drawing: the text field is the layer's own, the wall hears none of it
    await p.guest('win.__wbl.tools.edit("shape_on", "end"); return true');
    await p.waitFor('return !!doc.querySelector(".dc-wb-dom-layer [contenteditable], .dc-wb-dom-layer textarea")', 'the text field');
    const c4 = await camera();
    await p.send('Input.insertText', { text: ' yes' });
    await sleep(150);
    await p.shot(`${tag}-5-typing`);
    check(near(c4, await camera()), `${tag}: typing moves nothing`);

    // ---- closing the layer leaves the wall as it was
    await p.guest('win.__wbl.tools.setTool("draw"); win.__wbl.tools.dispose(); win.__wbl.view.dispose(); return true');
    check(await p.guest('return doc.querySelector(".dc-wall").style.cursor === "" && doc.querySelector(".dc-wb-surface[data-shared]") === null'), `${tag}: a closed layer leaves no cursor or surface behind`);
    await p.close();
  }
};
