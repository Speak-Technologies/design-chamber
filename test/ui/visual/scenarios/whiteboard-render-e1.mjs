// Dev scenario for WP-W1-E1 (board render and input). Mounts the board view (test/ui/board/harness-entry.ts, bundled
// here) over the panel and page guests with the harness's host theme, then: pictures of a selection, hover, marquee,
// snap guides and a turned item at rail 320 and 480 and the 1400 page, dark and light; the select tool's gestures and
// keys with the operations they produce; the hostile page (markup and 100 KB strings draw as text, no element is
// made); the WB AD-13 budgets on the 3,000-item reference board under CPU x4 (numbers printed); and dispose.

import path from 'node:path';

import { build } from 'esbuild';

const p95 = (list) => {
  if (list.length === 0) return 0;
  const sorted = [...list].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
};
const round = (n) => Math.round(n * 10) / 10;

export const run = async ({ openPage, check, checkSoon, sleep, root }) => {
  // WB_E1=pictures|hidden|input|hostile|perf|dispose runs one part (development only).
  const only = process.env.WB_E1 ?? '';
  const part = (name) => only === '' || only === name;
  const bundle = (await build({ entryPoints: [path.join(root, 'test', 'ui', 'board', 'harness-entry.ts')], bundle: true, format: 'iife', platform: 'browser', target: ['es2022'], write: false, logLevel: 'warning' })).outputFiles[0].text;

  const open = async (surface, width, height, theme, label) => {
    const p = await openPage({ width, height, surface, theme, label });
    await p.guest(`const s = doc.createElement('script'); s.textContent = ${JSON.stringify(bundle)}; doc.head.append(s); return true`);
    await p.waitFor('return !!win.__wb', 'the board harness');
    return p;
  };
  const mount = async (p, name, opts = {}) => {
    await p.guest(`win.__wb.mount(${JSON.stringify(name)}, ${JSON.stringify(opts)}); return true`);
    await idle(p);
  };
  // Wait until the view has drawn every tile it wants (no frame pending).
  const idle = async (p) => {
    await sleep(80);
    await p.waitFor(`const s = win.__wb.view.stats(); const a = s.tiles.drawn; return new Promise((r) => setTimeout(() => r(win.__wb.view.stats().tiles.drawn === a ? true : null), 250))`, 'tiles to settle', 30000);
  };
  const at = (p, id, fx = 0.5, fy = 0.5) =>
    p.guest(`const v = win.__wb.view; const f = v.itemFrame(${JSON.stringify(id)}); const s = v.toScreen({ x: f.x + f.w * ${fx}, y: f.y + f.h * ${fy} }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
  const worldToPage = (p, x, y) => p.guest(`const v = win.__wb.view; const s = v.toScreen({ x: ${x}, y: ${y} }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
  const sel = (p) => p.guest('return [...win.__wb.view.selection()]');
  const press = (p, x, y, mods = 0) => p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, modifiers: mods });
  const release = (p, x, y, mods = 0) => p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1, modifiers: mods });
  const moveTo = (p, x, y, mods = 0, buttons = 1) => p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: buttons ? 'left' : 'none', buttons, modifiers: mods });
  const drag = async (p, from, to, { steps = 8, mods = 0, hold = false } = {}) => {
    await moveTo(p, from.x, from.y, mods, 0);
    await press(p, from.x, from.y, mods);
    for (let i = 1; i <= steps; i += 1) await moveTo(p, from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps, mods);
    if (!hold) await release(p, to.x, to.y, mods);
    await sleep(60);
  };
  const click = async (p, pt, mods = 0) => {
    await moveTo(p, pt.x, pt.y, mods, 0);
    await press(p, pt.x, pt.y, mods);
    await release(p, pt.x, pt.y, mods);
    await sleep(60);
  };
  const SHIFT = 8;
  const CTRL = 2;
  const ALT = 1;

  // ---------------------------------------------------------------- pictures at every size and theme
  if (part('pictures')) for (const [surface, width, height] of [['panel', 320, 780], ['panel', 480, 780], ['page', 1400, 900]]) {
    for (const theme of ['dark', 'light']) {
      const tag = `${surface === 'panel' ? 'rail' : 'page'}-${width}-${theme}-wb-e1`;
      console.log(tag);
      const p = await open(surface, width, height, theme, tag);
      await mount(p, 'demo');
      await p.shot(`${tag}-01-fit`);
      await click(p, await at(p, 'st_2'));
      const s2 = await at(p, 'st_3');
      await moveTo(p, s2.x, s2.y, 0, 0);
      await sleep(120);
      check(JSON.stringify(await sel(p)) === '["st_2"]', `${tag}: a click selects the sticky`);
      await p.shot(`${tag}-02-selected-hover`);
      await click(p, await at(p, 'st_5'));
      await p.shot(`${tag}-03-turned`);
      if (surface === 'page') {
        await click(p, await at(p, 'st_4'));
        await p.shot(`${tag}-04-locked`);
        // A marquee over the shapes, held open for the picture.
        const a = await worldToPage(p, 860, 100);
        const b = await worldToPage(p, 1360, 450);
        await drag(p, a, b, { hold: true });
        await p.shot(`${tag}-05-marquee`);
        await release(p, b.x, b.y);
        await sleep(80);
        // Snap guides: drag the diamond down, a few px off the rounded shape's centre line, held: it snaps onto it.
        const from = await at(p, 'sh_dia');
        await click(p, from);
        await drag(p, from, { x: from.x + 4, y: from.y + 150 }, { hold: true, steps: 6 });
        await p.shot(`${tag}-06-snap-guides`);
        await release(p, from.x + 4, from.y + 150);
        await sleep(80);
        // Zoomed out: text as bars, titles kept.
        await p.guest('win.__wb.view.setCamera({ x: 160, y: 200, scale: 0.22 }); return true');
        await idle(p);
        await p.shot(`${tag}-07-zoomed-out`);
      }
      await p.close();
    }
  }

  // ---------------------------------------------------------------- opened with no size (a background tab)
  if (part('hidden')) {
    const tag = 'page-1400-dark-wb-e1-hidden';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await mount(p, 'demo');
    const shown = await p.guest('return win.__wb.view.camera()');
    await p.guest(`win.__wb.mount('demo', { hidden: true }); return true`);
    await sleep(200);
    await p.guest('win.__wb.reveal(); return true');
    await idle(p);
    const after = await p.guest('return win.__wb.view.camera()');
    check(Math.abs(after.scale - shown.scale) < 0.001 && Math.abs(after.x - shown.x) < 1 && Math.abs(after.y - shown.y) < 1, `${tag}: a board mounted hidden fits when it is shown (${round(after.scale * 100)}%, expected ${round(shown.scale * 100)}%)`);
    await p.close();
  }

  // ---------------------------------------------------------------- gestures and keys (page, dark)
  if (part('input')) {
    const tag = 'page-1400-dark-wb-e1-input';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await mount(p, 'demo');
    const log = () => p.guest('return JSON.parse(JSON.stringify(win.__wb.log))');

    await click(p, await at(p, 'st_1'));
    check(JSON.stringify(await sel(p)) === '["st_1"]', `${tag}: click selects`);
    await click(p, await at(p, 'st_2'), SHIFT);
    check(JSON.stringify(await sel(p)) === '["st_1","st_2"]', `${tag}: Shift+click adds`);
    await click(p, await at(p, 'st_1'), SHIFT);
    check(JSON.stringify(await sel(p)) === '["st_2"]', `${tag}: Shift+click on a selected item removes it`);
    await p.key('Escape', { focus: '.dc-wb-surface' });
    check((await sel(p)).length === 0, `${tag}: Escape clears the selection`);

    // Marquee over the four shapes takes them and the connectors wholly inside.
    await drag(p, await worldToPage(p, 860, 90), await worldToPage(p, 1360, 450));
    const marquee = await sel(p);
    check(['sh_rect', 'sh_round', 'sh_ell', 'sh_dia'].every((id) => marquee.includes(id)) && !marquee.includes('st_1'), `${tag}: a marquee selects what is inside it (${marquee.join(',')})`);
    // Alt: touching is enough.
    await drag(p, await worldToPage(p, 70, 300), await worldToPage(p, 140, 340), { mods: ALT });
    const touched = await sel(p);
    check(touched.includes('st_1') && !touched.includes('st_4'), `${tag}: Alt marquee takes what it touches (${touched.join(',')})`);
    // Locked items are skipped by a marquee.
    await drag(p, await worldToPage(p, 60, 340), await worldToPage(p, 300, 580));
    check(!(await sel(p)).includes('st_4'), `${tag}: a marquee skips locked items`);

    // Move: one transaction with x changed, y kept.
    await p.key('Escape', { focus: '.dc-wb-surface' });
    const before = await p.guest('return { ...win.__wb.view.itemFrame("st_1") }');
    const s1 = await at(p, 'st_1');
    const scale = await p.guest('return win.__wb.view.camera().scale');
    await drag(p, s1, { x: s1.x + 120 * scale, y: s1.y + 3 }, { mods: CTRL });
    let l = await log();
    const moveOp = l.ops.at(-1);
    check(moveOp?.label === 'move' && moveOp.ops.length === 1 && moveOp.ops[0].id === 'st_1' && Math.abs(moveOp.ops[0].props.x - (before.x + 120)) < 2, `${tag}: a drag moves the item in one transaction (${JSON.stringify(moveOp)})`);
    await checkSoon(async () => Math.abs((await p.guest('return win.__wb.view.itemFrame("st_1").x')) - (before.x + 120)) < 2, `${tag}: the page comes back with the item moved`);

    // Moving an item out of its section clears `in`.
    const s3 = await at(p, 'st_3');
    await drag(p, s3, { x: s3.x, y: s3.y + 520 * scale }, { mods: CTRL });
    l = await log();
    check(l.ops.at(-1)?.ops[0]?.props?.in === null, `${tag}: dropping outside the section takes the item out of it (${JSON.stringify(l.ops.at(-1))})`);

    // Escape in the middle of a drag: nothing saved, the item is back.
    const opsBefore = l.ops.length;
    const s2 = await at(p, 'st_2');
    await drag(p, s2, { x: s2.x + 80, y: s2.y + 80 }, { hold: true });
    await p.key('Escape');
    await release(p, s2.x + 80, s2.y + 80);
    await sleep(100);
    check((await log()).ops.length === opsBefore, `${tag}: Escape cancels a drag without saving`);
    const back = await at(p, 'st_2');
    check(Math.abs(back.x - s2.x) < 1 && Math.abs(back.y - s2.y) < 1, `${tag}: the cancelled item is where it was`);

    // Resize from the bottom right handle.
    await click(p, await at(p, 'sh_rect'));
    const se = await at(p, 'sh_rect', 1, 1);
    await drag(p, se, { x: se.x + 40, y: se.y + 20 }, { mods: CTRL });
    l = await log();
    const resizeOp = l.ops.at(-1);
    check(resizeOp?.label === 'resize' && resizeOp.ops[0]?.props.w > 180 && resizeOp.ops[0]?.props.h > 110, `${tag}: the corner handle resizes (${JSON.stringify(resizeOp?.ops)})`);

    // Rotate by the handle above, with Shift snapping to 15 degrees.
    const top = await at(p, 'sh_rect', 0.5, 0);
    // ROTATE_OFFSET_PX above the frame; the top connect dot sits between the two.
    const handle = { x: top.x, y: top.y - 36 };
    const c = await at(p, 'sh_rect');
    await drag(p, handle, { x: c.x + 200, y: c.y - 60 }, { mods: SHIFT });
    l = await log();
    const rot = l.ops.at(-1)?.ops[0]?.props.rotation;
    check(l.ops.at(-1)?.label === 'rotate' && typeof rot === 'number' && rot % 15 === 0 && rot !== 0, `${tag}: the rotate handle turns, snapped to 15 degrees (${rot})`);

    // Keys: nudge, Shift nudge, select all, duplicate, delete.
    await click(p, await at(p, 'sh_round'));
    const x0 = await p.guest('return win.__wb.view.itemFrame("sh_round").x');
    await p.key('ArrowRight', { focus: '.dc-wb-surface' });
    await p.key('ArrowRight', { focus: '.dc-wb-surface', shift: true });
    await checkSoon(async () => Math.abs((await p.guest('return win.__wb.view.itemFrame("sh_round").x')) - (x0 + 11)) < 0.01, `${tag}: arrows nudge by 1, Shift by 10`);
    await p.key('d', { code: 'KeyD', ctrl: true, focus: '.dc-wb-surface' });
    l = await log();
    check(JSON.stringify(l.duplicated.at(-1)) === JSON.stringify({ ids: ['sh_round'], dx: 24, dy: 24 }), `${tag}: Ctrl+D asks to duplicate (${JSON.stringify(l.duplicated)})`);
    await p.key('a', { code: 'KeyA', ctrl: true, focus: '.dc-wb-surface' });
    const all = await sel(p);
    check(all.length >= 15 && !all.includes('st_4'), `${tag}: Ctrl+A selects every unlocked item (${all.length})`);
    await click(p, await at(p, 'sh_dia'));
    await p.key('Delete', { focus: '.dc-wb-surface' });
    l = await log();
    check(JSON.stringify(l.deleted.at(-1)) === '["sh_dia"]', `${tag}: Delete removes the selection through the callback`);
    // A locked item selects but does not move or delete.
    const locked = await at(p, 'st_4');
    await drag(p, locked, { x: locked.x + 60, y: locked.y }, { mods: CTRL });
    check(JSON.stringify(await sel(p)) === '["st_4"]', `${tag}: a locked item still selects`);
    const lockedAfter = await at(p, 'st_4');
    check(Math.abs(lockedAfter.x - locked.x) < 0.5, `${tag}: a locked item does not move`);
    const deletes = (await log()).deleted.length;
    await p.key('Delete', { focus: '.dc-wb-surface' });
    check((await log()).deleted.length === deletes, `${tag}: Delete leaves a locked item`);

    // Wheel: Ctrl zooms around the cursor; plain wheel pans.
    const cam0 = await p.guest('return win.__wb.view.camera()');
    const pt = { x: 700, y: 450 };
    const w0 = await p.guest(`return win.__wb.view.toWorld({ x: ${pt.x}, y: ${pt.y} })`);
    await p.wheel(pt.x, pt.y, 0, -120, { ctrl: true });
    const cam1 = await p.guest('return win.__wb.view.camera()');
    const w1 = await p.guest(`return win.__wb.view.toWorld({ x: ${pt.x}, y: ${pt.y} })`);
    check(cam1.scale > cam0.scale && Math.abs(w1.x - w0.x) < 0.5 && Math.abs(w1.y - w0.y) < 0.5, `${tag}: Ctrl+wheel zooms around the cursor (${round(cam0.scale)} -> ${round(cam1.scale)})`);
    await p.wheel(pt.x, pt.y, 0, 100);
    const cam2 = await p.guest('return win.__wb.view.camera()');
    check(Math.abs(cam2.y - (cam1.y - 100)) < 0.5 && cam2.scale === cam1.scale, `${tag}: the wheel pans`);
    // Space + drag pans with the Select tool.
    await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', text: ' ', windowsVirtualKeyCode: 32 });
    await drag(p, { x: 200, y: 800 }, { x: 260, y: 760 });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    const cam3 = await p.guest('return win.__wb.view.camera()');
    check(Math.abs(cam3.x - (cam2.x + 60)) < 1 && Math.abs(cam3.y - (cam2.y - 40)) < 1, `${tag}: Space + drag pans (${JSON.stringify(cam2)} -> ${JSON.stringify(cam3)})`);
    // Zoom keys and fit.
    await p.key('0', { code: 'Digit0', ctrl: true, focus: '.dc-wb-surface' });
    await sleep(300);
    const fitted = await p.guest('return win.__wb.view.camera().scale');
    check(fitted > 0 && fitted <= 1, `${tag}: Ctrl+0 fits the page (${round(fitted)})`);
    await p.close();
  }

  // ---------------------------------------------------------------- hostile page
  if (part('hostile')) {
    const tag = 'page-1400-light-wb-e1-hostile';
    console.log(tag);
    const p = await open('page', 1400, 900, 'light', tag);
    // Elements outside the app (the app behind keeps loading its own list).
    const outsideApp = 'return [...doc.querySelectorAll("body *")].filter((n) => !n.closest("#root")).length';
    const elementsBefore = await p.guest(outsideApp);
    const t0 = await p.guest('return performance.now()');
    await mount(p, 'hostile');
    const t1 = await p.guest('return performance.now()');
    const elementsAfter = await p.guest(outsideApp);
    const surface = await p.guest('return [...win.__wb.view.element.querySelectorAll("*")].map((n) => n.tagName.toLowerCase()).join(",")');
    check(surface === 'canvas,canvas,div', `${tag}: the board surface holds only its canvases and empty DOM layer (${surface})`);
    check(elementsAfter - elementsBefore === 5, `${tag}: mounting made only the host, the surface, two canvases and the DOM layer (${elementsAfter - elementsBefore})`);
    check((await p.guest('return win.__pwned === undefined && !doc.querySelector("img[src=x], iframe[src^=javascript], svg[onload]")')) === true, `${tag}: no markup from board text ran or became an element`);
    console.log(`  hostile page mounted and drawn in ${round(t1 - t0)} ms (incl. waiting for tiles)`);
    const s = await p.guest('return win.__wb.view.stats()');
    check(s.tiles.maxTileMs < 50, `${tag}: the slowest tile with 100 KB strings drew in ${round(s.tiles.maxTileMs)} ms (< 50)`);
    await p.shot(`${tag}-01`);
    await p.close();
  }

  // ---------------------------------------------------------------- performance (AD-13) at CPU x4
  if (part('perf')) {
    const tag = 'page-1400-dark-wb-e1-perf';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    // What draws the pictures here: headless Chrome on a machine without a GPU composites in software.
    const gpu = await p.guest('const c = doc.createElement("canvas"); const gl = c.getContext("webgl"); if (!gl) return "no WebGL"; const ext = gl.getExtension("WEBGL_debug_renderer_info"); return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)');
    console.log(`  graphics: ${gpu}`);
    const t0 = await p.guest('return performance.now()');
    await p.guest('win.__wb.mount("reference"); return true');
    const firstFrame = await p.guest('return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(performance.now()))))');
    console.log(`  3,000 items: mount to first frame ${round(firstFrame - t0)} ms (no throttling)`);
    // A view with about a thousand items in it.
    await p.guest('win.__wb.view.setCamera({ x: 40, y: 20, scale: 0.155 }); return true');
    await idle(p);
    const visible = await p.guest('return win.__wb.view.stats().visible');
    console.log(`  items in view: ${visible}`);
    check(visible >= 900, `${tag}: about a thousand items are in view (${visible})`);
    await p.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    // Scripted gestures in the page, one input event per animation frame, through the real wheel handler.
    const gesture = (kind, ms) =>
      p.guest(`
        const v = win.__wb.view;
        const el = v.element;
        const r = el.getBoundingClientRect();
        win.__wb.longTasks.length = 0;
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
              ? new WheelEvent('wheel', { deltaX: 14 * phase, deltaY: 9 * Math.cos(i / 30), clientX: r.left + 700, clientY: r.top + 450, bubbles: true, cancelable: true })
              : new WheelEvent('wheel', { deltaY: 6 * phase, ctrlKey: true, clientX: r.left + 700, clientY: r.top + 450, bubbles: true, cancelable: true });
            el.dispatchEvent(ev);
            if (performance.now() - start < ${ms}) requestAnimationFrame(step);
            else setTimeout(() => {
              const s = v.stats();
              resolve({ gaps, work: s.frames.slice(-Math.max(1, Math.min(s.frames.length, s.frameTotal - statsFrom))), longTasks: [...win.__wb.longTasks], visible: s.visible, tiles: s.tiles, scale: v.camera().scale });
            }, 400);
          };
          requestAnimationFrame(step);
        });`);
    const report = (name, r) => {
      const gapP95 = p95(r.gaps);
      const workP95 = p95(r.work);
      const longest = r.longTasks.length ? Math.max(...r.longTasks) : 0;
      const late = r.gaps.filter((g) => g > 20).length;
      console.log(`  ${name}: ${r.gaps.length} frames (${late} over 20 ms), frame interval p95 ${round(gapP95)} ms, draw work p95 ${round(workP95)} ms (max ${round(Math.max(...r.work, 0))}), long tasks ${r.longTasks.length} (longest ${round(longest)} ms), in view ${r.visible}, slowest tile ${round(r.tiles.maxTileMs)} ms`);
      check(gapP95 <= 20, `${tag}: ${name} frame p95 ${round(gapP95)} ms <= 20 at CPU x4`);
      check(longest <= 50, `${tag}: ${name} no long task over 50 ms (${round(longest)})`);
    };
    report('pan, ~1,000 in view', await gesture('pan', 5000));
    report('zoom, ~1,000 in view', await gesture('zoom', 5000));
    // Full detail: text drawn as letters.
    await p.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await p.guest('win.__wb.view.setCamera({ x: 0, y: 0, scale: 0.45 }); return true');
    await idle(p);
    await p.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    report('pan, full detail', await gesture('pan', 4000));
    // Drag 500 selected items.
    await p.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await p.guest('win.__wb.view.setCamera({ x: 40, y: 20, scale: 0.155 }); const ids = win.__wb.page.items.filter((i) => i.type === "sticky").slice(0, 500).map((i) => i.id); win.__wb.view.setSelection(ids); return true');
    await idle(p);
    await p.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const startPt = await p.guest('const v = win.__wb.view; const id = v.selection()[0]; const f = v.itemFrame(id); const s = v.toScreen({ x: f.x + f.w / 2, y: f.y + f.h / 2 }); return s');
    await p.guest('win.__wb.longTasks.length = 0; win.__dragFrom = win.__wb.view.stats().frameTotal; return true');
    await moveTo(p, startPt.x, startPt.y, 0, 0);
    await press(p, startPt.x, startPt.y, CTRL);
    for (let i = 1; i <= 40; i += 1) await moveTo(p, startPt.x + i * 4, startPt.y + i * 2, CTRL);
    const tCommit = await p.guest('return performance.now()');
    await release(p, startPt.x + 160, startPt.y + 80, CTRL);
    const drag500 = await p.guest('const s = win.__wb.view.stats(); return { work: s.frames.slice(-Math.max(1, Math.min(s.frames.length, s.frameTotal - win.__dragFrom))), longTasks: [...win.__wb.longTasks], ops: win.__wb.log.ops.at(-1)?.ops.length ?? 0, setPageMs: win.__wb.setPageMs }');
    const tAfter = await p.guest('return performance.now()');
    console.log(`  drag of 500: draw work p95 ${round(p95(drag500.work))} ms, ops in the commit ${drag500.ops}, long tasks ${drag500.longTasks.length} (longest ${round(drag500.longTasks.length ? Math.max(...drag500.longTasks) : 0)} ms), release to answer ${round(tAfter - tCommit)} ms, setPage of the result ${round(drag500.setPageMs)} ms`);
    check(drag500.ops === 500, `${tag}: the 500-item drag commits one transaction of 500 sets`);
    check(tAfter - tCommit <= 100, `${tag}: the 500-item drag commits within 100 ms of release, CDP round trips included (AD-13)`);
    check(p95(drag500.work) <= 33, `${tag}: the 500-item drag draws at p95 ${round(p95(drag500.work))} ms <= 33 (AD-13)`);
    await p.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await p.shot(`${tag}-01-reference`);
    await p.close();
  }

  // ---------------------------------------------------------------- dispose frees everything
  if (part('dispose')) {
    const tag = 'page-1400-dark-wb-e1-dispose';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await p.guest('win.__wb.mount("demo", { inFrame: true }); return true');
    await sleep(400);
    const live = await p.guest('return { observers: win.__wb.observers(), listeners: win.__wb.listeners() }');
    check(live.observers.observe >= 2 && live.listeners > 0, `${tag}: the mounted view observes the theme and its size and listens (${JSON.stringify(live)})`);
    await p.guest('win.__wb.view.setCamera({ x: 10, y: 10, scale: 0.7 }, { animate: true }); return true');
    await sleep(50);
    await p.guest('win.__wb.unmount(); return true');
    const r0 = await p.guest('return win.__wb.rafCount()');
    await sleep(500);
    const r1 = await p.guest('return win.__wb.rafCount()');
    const after = await p.guest('return { observers: win.__wb.observers(), listeners: win.__wb.listeners() }');
    check(r1 === r0, `${tag}: no animation frame is asked for after dispose (${r0} -> ${r1})`);
    check(after.observers.observe === after.observers.disconnect, `${tag}: every observer is disconnected (${JSON.stringify(after.observers)})`);
    check(after.listeners === 0, `${tag}: every outside listener is removed (${after.listeners} left)`);
    await p.close();
  }
};
