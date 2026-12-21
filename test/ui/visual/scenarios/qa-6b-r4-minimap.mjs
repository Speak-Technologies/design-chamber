// QA round 4 (PR 6b): the minimap's new "move the drawn layer, draw again at rest" path on the 3,000 item board.
// After any gesture comes to rest the map must be a fresh drawing (no transform left on the layer) and the same picture
// as one drawn from scratch at that view; an agent write, an Undo and a selection change during a zoom must not leave a
// stale picture; a press on the map right after a zoom lands where it was pressed; closing the board leaves no timer.

const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';
const SLUG = 'reference-board';

export const run = async ({ openPage, check, sleep }) => {
  for (const [kind, width] of (process.env.QA_MM === 'page' ? [['page', 1400]] : [['page', 1400], ['rail', 320]])) {
    const tag = `${kind}-${width}-dark-qa-minimap`;
    console.log(tag);
    const p = await openPage({ width, height: 900, surface: kind === 'page' ? 'page' : 'panel', theme: 'dark', label: tag, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' } });
    await p.host(`${ITEM}.seed(); true`);
    await p.waitFor(`return !!doc.querySelector("[data-slug=\\"${SLUG}\\"]")`, 'the boards in the library');
    // Timers the frame starts, so a leak after the board closes can be counted.
    await p.guest(`const timers = new Map(); const st = win.setTimeout.bind(win); const ct = win.clearTimeout.bind(win);
      win.setTimeout = (fn, ms, ...a) => { const id = st((...b) => { timers.delete(id); fn(...b); }, ms, ...a); timers.set(id, ms); return id; };
      win.clearTimeout = (id) => { timers.delete(id); ct(id); };
      win.__qaTimers = timers; return true`);
    await p.click(`[data-slug="${SLUG}"] button`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', 'the board to load', 30000);
    await sleep(500);
    if (kind === 'rail') {
      await p.click('.dc-wb-minimap-toggle');
      await sleep(400);
    }
    check(await p.guest('return !doc.querySelector(".dc-wb-minimap").hidden'), `${tag}: the minimap is on`);

    const map = () => p.guest(`const m = doc.querySelector('.dc-wb-minimap'); const c = m.querySelectorAll('canvas'); const f = m.querySelector('.dc-wb-minimap-view'); const mr = m.getBoundingClientRect(); const fr = f.getBoundingClientRect();
      const ink = (cv) => { const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n += 1; return n; };
      return { transform: c[0].style.transform, base: c[0].toDataURL(), picked: c[1].toDataURL(), baseInk: ink(c[0]), pickedInk: ink(c[1]), frame: { cx: Math.round((fr.left + fr.width / 2 - mr.left) * 10) / 10, cy: Math.round((fr.top + fr.height / 2 - mr.top) * 10) / 10, w: Math.round(fr.width), h: Math.round(fr.height) }, size: { w: Math.round(mr.width), h: Math.round(mr.height) }, cam: ${ED}.view.camera() }`);
    const setCam = async (cam) => {
      await p.guest(`${ED}.view.setCamera(${JSON.stringify(cam)}); return true`);
      await sleep(600);
    };
    // The picture a fresh drawing gives at this view: go somewhere else, rest, come back, rest.
    const reference = async (cam) => {
      await setCam({ x: cam.x + 900, y: cam.y - 700, scale: cam.scale });
      await setCam({ x: 40, y: 20, scale: 1 });
      await setCam(cam);
      return map();
    };
    const wheel = (ms, body) =>
      p.guest(`const v = ${ED}.view; const el = v.element; const r = el.getBoundingClientRect(); const start = performance.now(); let i = 0; const seen = { moved: 0, frames: 0 };
        const base = doc.querySelector('.dc-wb-minimap canvas');
        return new Promise((resolve) => { const step = () => { i += 1; seen.frames += 1; if (base.style.transform !== '') seen.moved += 1; ${body}
          if (performance.now() - start < ${ms}) requestAnimationFrame(step); else resolve(seen); }; requestAnimationFrame(step); });`);
    const zoomOut = `el.dispatchEvent(new WheelEvent('wheel', { deltaY: 8, ctrlKey: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true }));`;
    const zoomIn = `el.dispatchEvent(new WheelEvent('wheel', { deltaY: -8, ctrlKey: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true }));`;
    const pan = `el.dispatchEvent(new WheelEvent('wheel', { deltaX: 25, deltaY: 12, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true }));`;
    await p.guest("win.__errs = []; win.addEventListener('error', (e) => win.__errs.push(String(e.message))); return true");
    let errsSeen = 0;
    const errsAt = async (label) => { const e = await p.guest('return win.__errs'); if (e.length > errsSeen) console.log(`  !! ${e.length - errsSeen} exception(s) by "${label}": ${e.slice(errsSeen).join(' | ').slice(0, 200)}`); errsSeen = e.length; };
    const same = async (label) => {
      await errsAt(`${label} (gesture)`);
      await sleep(700);
      const now = await map();
      check(now.transform === '', `${tag}: ${label}: at rest the items layer is a fresh drawing, not a moved one (transform "${now.transform}")`);
      const ref = await reference(now.cam);
      check(ref.transform === '' && now.base === ref.base, `${tag}: ${label}: the map is the picture a fresh drawing gives at this view (ink ${now.baseInk} vs ${ref.baseInk})`);
      check(Math.abs(now.frame.cx - ref.frame.cx) <= 1 && Math.abs(now.frame.cy - ref.frame.cy) <= 1 && Math.abs(now.frame.w - ref.frame.w) <= 1, `${tag}: ${label}: the view frame is where a fresh one is (${JSON.stringify(now.frame)} vs ${JSON.stringify(ref.frame)})`);
      await errsAt(`${label} (reference jumps)`);
      return now;
    };

    // ---- a zoom out past the board, then rest
    await setCam({ x: 40, y: 20, scale: 0.155 });
    const first = await map();
    check(first.baseInk > 200 && first.transform === '', `${tag}: the map shows the 3,000 items (${first.baseInk} px drawn)`);
    const z1 = await wheel(1200, zoomOut);
    check(z1.moved > 0, `${tag}: during a zoom out past the board the layer is moved, not redrawn (${z1.moved} of ${z1.frames} frames)`);
    await same('after a zoom out');

    // ---- zoom, pan, zoom without a rest
    await wheel(500, zoomIn);
    await wheel(500, pan);
    await wheel(500, zoomOut);
    await same('after zoom, pan, zoom');

    // ---- the selection changes on every frame of a zoom
    const ids = await p.guest(`return [...${ED}.view.page().items].filter((i) => i.type !== 'connector').slice(0, 40).map((i) => i.id)`);
    await wheel(1200, `v.setSelection([${JSON.stringify(ids)}[i % 40]]); ${zoomOut}`);
    await sleep(700);
    const sel = await map();
    check(sel.transform === '' && sel.pickedInk > 0, `${tag}: after a zoom with the selection changing the layer is fresh and the selected item is marked (${sel.pickedInk} px)`);
    await p.guest(`${ED}.view.setSelection([]); return true`);
    await same('after a zoom with the selection changing');

    // ---- the agent rewrites the page in the middle of a zoom
    const file = JSON.parse(await p.host(`JSON.stringify(${ITEM}.board(${JSON.stringify(SLUG)}))`));
    const fewer = JSON.parse(JSON.stringify(file));
    fewer.pages[0].items = fewer.pages[0].items.filter((item, n) => item.type !== 'connector' && n % 3 === 0).map((item) => ({ ...item, in: undefined }));
    const beforeWrite = await map();
    await wheel(300, zoomIn);
    await p.host(`${ITEM}.agentWrite(${JSON.stringify(SLUG)}, ${JSON.stringify(JSON.stringify(fewer))}); true`);
    await wheel(300, zoomIn);
    await sleep(1200);
    const count = await p.guest(`return ${ED}.view.page().items.length`);
    const afterWrite = await same('after an agent write during a zoom');
    check(count < 1500 && afterWrite.base !== beforeWrite.base, `${tag}: the map shows the page the agent wrote (${count} items)`);

    // ---- the user's own change and its Undo in the middle of a zoom
    const victims = await p.guest(`return [...${ED}.view.page().items].filter((i) => i.type === 'sticky').slice(0, 300).map((i) => i.id)`);
    const full = await same('before the delete');
    await p.guest(`${ED}.doc.apply(${JSON.stringify(victims)}.map((id) => ({ op: 'remove', id })), 'Delete'); return true`);
    await sleep(700);
    const cut = await map();
    check(cut.baseInk < full.baseInk, `${tag}: deleting ${victims.length} notes takes them off the map (${cut.baseInk} px against ${full.baseInk})`);
    await wheel(300, zoomOut);
    await p.guest(`${ED}.doc.undo(); return true`);
    await wheel(300, zoomIn);
    await sleep(900);
    const undone = await p.guest(`return ${ED}.view.page().items.length`);
    check(undone === count, `${tag}: Undo brings the notes back (${undone} of ${count})`);
    await same('after an Undo during a zoom');

    // ---- a press on the map right after a zoom lands where it was pressed
    await setCam({ x: 40, y: 20, scale: 0.155 });
    await wheel(400, zoomOut);
    const spot = await p.guest(`const m = doc.querySelector('.dc-wb-minimap'); const r = m.getBoundingClientRect(); const x = r.left + r.width * 0.3; const y = r.top + r.height * 0.4;
      const ev = (type) => new win.PointerEvent(type, { pointerId: 7, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true });
      m.setPointerCapture = () => {}; m.dispatchEvent(ev('pointerdown'));
      const at = () => { const f = m.querySelector('.dc-wb-minimap-view').getBoundingClientRect(); return { dx: Math.round((f.left + f.width / 2 - x) * 10) / 10, dy: Math.round((f.top + f.height / 2 - y) * 10) / 10 }; };
      const down = at();
      // Hold still through the rest timer: the frame must stay under the pointer for the whole press.
      return new Promise((resolve) => setTimeout(() => { const held = at(); const base = m.querySelector('canvas').style.transform; m.dispatchEvent(ev('pointerup')); resolve({ down, held, base }); }, 500));`);
    check(Math.abs(spot.down.dx) <= 2 && Math.abs(spot.down.dy) <= 2, `${tag}: a press on the map right after a zoom puts the view frame under the pointer (off by ${spot.down.dx}, ${spot.down.dy})`);
    check(Math.abs(spot.held.dx) <= 2 && Math.abs(spot.held.dy) <= 2, `${tag}: and it stays under the pointer while the press is held past the rest (off by ${spot.held.dx}, ${spot.held.dy})`);
    await same('after a press on the map');
    await p.shot(`${tag}-01-rest`);

    // ---- closing the board in the middle of a zoom leaves no rest timer
    await wheel(300, zoomOut);
    const pending = await p.guest(`const n = [...win.__qaTimers.values()].filter((ms) => ms === 160).length; doc.querySelector('.dc-wb-bar button').click(); return n`);
    await sleep(100);
    const left = await p.guest('return { rest: [...win.__qaTimers.values()].filter((ms) => ms === 160).length, board: !!doc.querySelector(".dc-wb-frame") }');
    check(!left.board && left.rest === 0, `${tag}: closing the board in the middle of a zoom leaves no rest timer running (${left.rest} left, ${pending} at the click)`);
    await sleep(400);
    await p.close();
  }
};
