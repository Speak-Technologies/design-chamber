// Visual scenario for the wall when a notice appears above it and when it goes (Phase 3 polish, item 9). A drop of one
// picture with the References drawer closed raises a quiet notice above the wall ("Adding 1 of 1…", then "Added…" for
// 14 s). On every animation frame of the notice coming, swapping and going:
// - the boards never move on screen: the first board's top stays within 1 px of where it was (the camera follows the wall's
//   top edge on the frame it moves), and the zoom holds. The same for the fitted camera and for one the user moved: panned
//   or zoomed before the notice came, panned while it was up, or with a pin's thread open;
// - a pan or zoom made while the edge slides lands exactly where the gesture alone puts it, nothing left over, and on every
//   frame the boards are either where they were or where the gesture put them. A drag held still through the slide moves nothing;
// - the wall's top edge starts where it was and settles a notice's height lower over several frames, never jumping by the
//   whole height in one (and back up the same way when the notice goes).
// - the side dock's top edge (Versions open, page 1400) slides level with the wall's.
// Page 1400, rail 480 / 320 and the phone (390), dark and light. DC_SHIFT_ONLY=<tag regex> limits variants (the tag ends
// with the case).

const SLUG = 'coffee-subscription';
/** The notice leaves 14 s after it came. */
const NOTICE_MS = 14_000;
const DROP = `const dt = new win.DataTransfer(); dt.items.add(new win.File([new win.Uint8Array(4000)], 'logo.png', { type: 'image/png' })); doc.dispatchEvent(new win.DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true })); doc.dispatchEvent(new win.DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); return true`;
const BOARD = `doc.querySelector('.dc-wall .dc-board')`;
const PIN = '.dc-pin:not(.dc-temp-pin):not(.dc-pin-cluster)';

export const run = async (helpers) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, sleep } = helpers;
  const only = process.env.DC_SHIFT_ONLY ? new RegExp(process.env.DC_SHIFT_ONLY) : null;
  const variants = [];
  for (const theme of ['dark', 'light']) variants.push(['page', 1400, theme], ['rail', 480, theme], ['rail', 320, theme], ['phone', 390, theme]);
  // untouched: the fitted camera. pan: panned before the notice comes. zoom: zoomed before it comes, panned while it is up.
  // pin: a pin's thread open before it comes. pan-during: a wheel pan while the edge slides down, a drag held through the
  // slide back up. zoom-during: a zoom while the edge slides down, and another while it slides back up.
  const cases = ['untouched', 'pan', 'zoom', 'pin', 'pan-during', 'zoom-during'];

  // The side dock (Versions) beside the wall: its top edge slides with the wall column's (the walls strip over the wall when
  // there is one, else the wall itself), the two within 1 px on every frame.
  for (const theme of ['dark', 'light']) {
    const tag = `page-1400-${theme}-wall-shift-dock`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme, label: tag });
    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p);
    await thumbsReady(p);
    await p.click(`.dc-card[data-slug="${SLUG}"] .dc-card-main`);
    await wallReady(p, 6);
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Versions' });
    await p.settle(600);
    check(await p.guest(`const dock = doc.querySelector('.dc-dock'); return !!dock && !dock.hidden && dock.getBoundingClientRect().width > 100`), `${tag}: the Versions dock is open beside the wall`);
    // Read at the end of each frame's resize pass, as below (an observer made after the app's own).
    const record = () =>
      p.guest(`win.__dock = []; win.__dockFrame = 0; const wallEl = doc.querySelector('.dc-wall'); const topEl = doc.querySelector('.dc-wall-strip:not([hidden])') ?? wallEl; const dockEl = doc.querySelector('.dc-dock'); win.__dockSampler?.disconnect(); let first = true; win.__dockSampler = new win.ResizeObserver(() => { if (first) { first = false; return; } const sample = { frame: win.__dockFrame, wall: topEl.getBoundingClientRect().top, dock: dockEl.getBoundingClientRect().top, bottom: dockEl.getBoundingClientRect().bottom }; const last = win.__dock[win.__dock.length - 1]; if (last && last.frame === sample.frame) win.__dock[win.__dock.length - 1] = sample; else win.__dock.push(sample); }); win.__dockSampler.observe(wallEl); const tick = () => win.requestAnimationFrame(() => { win.__dockFrame += 1; tick(); }); tick(); return true`);
    const judge = async (phase) => {
      const list = JSON.parse(await p.guest(`return JSON.stringify(win.__dock)`));
      const apart = Math.max(0, ...list.map((frame) => Math.abs(frame.dock - frame.wall)));
      const bottom = Math.max(0, ...list.map((frame) => Math.abs(frame.bottom - list[0].bottom)));
      const height = Math.abs(list[list.length - 1].dock - list[0].dock + (list[0].dock - list[0].wall));
      const steps = list.slice(1).map((frame, i) => Math.abs(frame.dock - list[i].dock));
      console.log(`  ${tag} ${phase}: dock top per frame ${list.map((frame) => frame.dock.toFixed(1)).join(' ')}`);
      check(list.length >= 5, `${tag} ${phase}: the dock's edge was sampled while it moved (${list.length} frames)`);
      check(apart <= 1, `${tag} ${phase}: the dock's top is level with the wall's on every frame (${apart.toFixed(2)} px apart at most)`);
      check(bottom <= 1, `${tag} ${phase}: and its bottom edge stays where it is (${bottom.toFixed(2)} px)`);
      check(Math.max(0, ...steps) <= 40, `${tag} ${phase}: it slides: no frame moves it more than 40 px (${Math.max(0, ...steps).toFixed(1)} px, ${height.toFixed(0)} px in all)`);
    };
    await record();
    await p.guest(DROP);
    await checkSoon(() => p.guest(`return !!doc.querySelector('.dc-notices .oc-sdk-banner')`), `${tag}: the notice appears above the wall`);
    const shownAt = Date.now();
    await p.settle(900);
    await judge('appears');
    await p.shot(`${tag}-notice`);
    await sleep(Math.max(0, NOTICE_MS - (Date.now() - shownAt) - 1_000));
    await record();
    await checkSoon(async () => !(await p.guest(`return !!doc.querySelector('.dc-notices .oc-sdk-banner')`)), `${tag}: the notice leaves`, 6_000);
    await p.settle(900);
    await judge('leaves');
    await p.close();
    await sleep(100);
  }

  for (const [kind, width, theme] of variants) {
    for (const which of cases) {
      const tag = `${kind}-${width}-${theme}-wall-shift-${which}`;
      if (only && !only.test(tag)) continue;
      console.log(tag);
      const page = kind === 'page';
      const size = kind === 'phone' ? PHONE : { width, height: page ? 900 : 780 };
      const p = await openPage({ ...size, surface: page ? 'page' : 'panel', theme, label: tag });
      await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
      await listReady(p);
      await thumbsReady(p);
      await p.click(page ? `.dc-card[data-slug="${SLUG}"] .dc-card-main` : `.dc-row[data-slug="${SLUG}"] .dc-row-main`);
      await wallReady(p, page ? 6 : 1);
      await p.settle(500);

      const rect = async (code) => JSON.parse(await p.guest(`const r = ${code}.getBoundingClientRect(); return JSON.stringify({ x: r.left, y: r.top, w: r.width, h: r.height })`));
      const edge = async () => (await rect(`doc.querySelector('.dc-wall')`)).y;
      const noticeUp = () => p.guest(`return !!doc.querySelector('.dc-notices .oc-sdk-banner')`);
      // What was on screen each frame: the wall's top edge and the first board's top, read in a resize observer on the wall
      // made after the wall's own, so it runs after the camera has followed the edge, just before the frame is painted. The
      // last read of a frame wins (a frame can resize the wall twice: the notice, then the ease starting). A frame where the
      // wall did not change size is read just after it was painted, unless the page changed since that frame began (the
      // mutation observer's flag): a read at any other time can catch a layout the browser has not finished (the notice
      // gone, its resize observers not yet run), which is never on screen.
      const record = (ms) =>
        p.guest(
          `win.__shift = []; win.__frame = 0; const t0 = performance.now(); const wallEl = doc.querySelector('.dc-wall'); const read = () => { const board = ${BOARD}; const barEl = doc.querySelector('.dc-wall-bar'); const sample = { frame: win.__frame, at: Math.round(performance.now() - t0), edge: wallEl.getBoundingClientRect().top, bar: barEl && barEl.getClientRects().length ? wallEl.getBoundingClientRect().top - barEl.getBoundingClientRect().bottom : null, board: board ? board.getBoundingClientRect().top : null, text: (doc.querySelector('.dc-notices .oc-sdk-banner')?.textContent ?? '').slice(0, 12) }; const last = win.__shift[win.__shift.length - 1]; if (last && last.frame === sample.frame) win.__shift[win.__shift.length - 1] = sample; else win.__shift.push(sample); }; win.__sampler?.disconnect(); win.__watch?.disconnect(); win.__watch = new win.MutationObserver(() => { win.__dirty = true; }); win.__watch.observe(doc.body, { subtree: true, childList: true, attributes: true, characterData: true }); let first = true; win.__sampler = new win.ResizeObserver(() => { if (first) { first = false; return; } read(); }); win.__sampler.observe(wallEl); const tick = () => win.requestAnimationFrame(() => { win.__frame += 1; const frame = win.__frame; win.__watch.takeRecords(); win.__dirty = false; win.setTimeout(() => { const changed = win.__dirty || win.__watch.takeRecords().length > 0; if (!changed && !win.__shift.some((s) => s.frame === frame)) read(); if (performance.now() - t0 < ${ms}) tick(); else { win.__sampler.disconnect(); win.__watch.disconnect(); } }, 0); }); tick(); return true`,
        );
      const frames = async () => JSON.parse(await p.guest(`return JSON.stringify(win.__shift)`));
      const wall = await rect(`doc.querySelector('.dc-wall')`);
      const centre = { x: wall.x + wall.w / 2, y: wall.y + wall.h * 0.6 };
      const span = (list) => `${Math.min(...list).toFixed(1)}..${Math.max(...list).toFixed(1)}`;

      /** The edge: where it was on its first moved frame, then steps of at most 40% of the height, with frames between. */
      const judgeEdge = (phase, list, from, to) => {
        const height = Math.round(Math.abs(to - from));
        const lo = Math.min(from, to);
        const hi = Math.max(from, to);
        const moving = list.slice(Math.max(0, list.findIndex((frame) => Math.abs(frame.edge - from) > 0.5)));
        const startedAt = Math.round(Math.abs((moving[0]?.edge ?? to) - from));
        const steps = moving.slice(1).map((frame, i) => Math.abs(frame.edge - moving[i].edge));
        const biggest = Math.round(Math.max(0, ...steps));
        check(height >= 24, `${tag} ${phase}: the wall made room for the notice (${height} px)`);
        check(startedAt <= Math.ceil(height * 0.4), `${tag} ${phase}: the edge starts near where it was (${startedAt} of ${height} px)`);
        check(biggest <= Math.ceil(height * 0.4), `${tag} ${phase}: and eases: no frame moves it more than 40% of the notice's height (${biggest} of ${height} px)`);
        check(list.filter((frame) => frame.edge > lo + 0.5 && frame.edge < hi - 0.5).length >= 3, `${tag} ${phase}: with at least three frames between`);
      };
      /** On every frame the first board's top is within 1 px of one of `allowed` (where it was, or where a gesture put it). */
      const judgeFrames = (phase, list, allowed, from, to) => {
        const boards = list.filter((frame) => frame.board !== null);
        const off = boards.map((frame) => Math.min(...allowed.map((top) => Math.abs(frame.board - top))));
        const worst = Math.max(0, ...off);
        const at = boards[off.indexOf(worst)];
        // The frame the notice's words change ("Adding 1 of 1…" to "Added…"): its own line in the log.
        const swap = boards.findIndex((frame, i) => i > 0 && frame.text !== boards[i - 1].text && boards[i - 1].text !== '' && frame.text !== '');
        console.log(`  ${tag} ${phase}: the edge moved ${Math.round(Math.abs(to - from))} px over ${boards.length} frames; board top ${span(boards.map((f) => f.board))}, expected ${allowed.map((top) => top.toFixed(1)).join(' or ')}; worst frame ${worst.toFixed(2)} px off (at ${at?.at ?? 0} ms)${swap >= 0 ? `; at the swap to "${boards[swap].text}" ${off[swap].toFixed(2)} px off` : ''}`);
        if (worst > 1) console.log(`  ${tag} ${phase}: frames around it (ms: edge / board): ${boards.slice(Math.max(0, off.indexOf(worst) - 4), off.indexOf(worst) + 5).map((f) => `${f.at}: ${f.edge.toFixed(1)} / ${f.board.toFixed(1)}`).join(', ')}`);
        check(boards.length >= 10, `${tag} ${phase}: a board was on the wall on every sampled frame (${boards.length})`);
        check(worst <= 1, `${tag} ${phase}: no board is more than 1 px from its place on any frame (${worst.toFixed(2)} px)`);
        // The walls bar (tabs on the page, the Wall row on the rail) stays on the wall's edge as it slides.
        const gaps = list.filter((frame) => frame.bar !== null).map((frame) => frame.bar);
        const drift = gaps.length === 0 ? 0 : Math.max(...gaps) - Math.min(...gaps);
        check((kind === 'phone' || gaps.length > 0) && drift <= 1, `${tag} ${phase}: the walls bar slides with the wall's edge (${gaps.length} frames, ${drift.toFixed(2)} px apart at most)`);
        judgeEdge(phase, list, from, to);
      };
      /** After a gesture made while the edge slid: the board is where the gesture alone puts it. */
      const judgeNet = (phase, after, expectedTop, expectedW) => {
        const off = Math.abs(after.y - expectedTop);
        console.log(`  ${tag} ${phase}: board top ${after.y.toFixed(1)}, the gesture alone puts it at ${expectedTop.toFixed(1)} (off by ${off.toFixed(2)} px)`);
        check(off <= 1, `${tag} ${phase}: the board lands where the gesture puts it, nothing left over from the edge (${off.toFixed(2)} px off)`);
        if (expectedW !== undefined) check(Math.abs(after.w - expectedW) <= 1, `${tag} ${phase}: at the zoom the gesture chose (${after.w.toFixed(1)} vs ${expectedW.toFixed(1)} px wide)`);
      };
      const pan = async () => {
        await p.wheel(centre.x, centre.y, 0, 60);
      };
      /** A zoom at `centre`; says where the wheel really was (over a board it reaches the design's frame first, which forwards it). */
      const zoomIn = async () => {
        await p.guest(`win.__wheelAt = null; doc.addEventListener('wheel', (event) => { win.__wheelAt = { x: event.clientX, y: event.clientY }; }, { capture: true, once: true }); return true`);
        await p.wheel(centre.x, centre.y, 0, -120, { ctrl: true });
        return JSON.parse(await p.guest(`return JSON.stringify(win.__wheelAt)`)) ?? centre;
      };
      /** Where a zoom about `point` puts a board that was at `before`, given how wide it is `after`. */
      const zoomedTop = (before, after, point) => point.y + (before.y - point.y) * (after.w / before.w);

      // The camera before the notice comes.
      let panStep = 0;
      if (which === 'pan' || which === 'pan-during') {
        // One wheel pan with nothing else moving: how far the gesture alone moves the boards.
        const b0 = await rect(BOARD);
        await pan();
        await p.settle(400);
        panStep = (await rect(BOARD)).y - b0.y;
        check(Math.abs(panStep) >= 10, `${tag}: a wheel pans the wall (${panStep.toFixed(1)} px)`);
      }
      if (which === 'zoom') {
        const b0 = await rect(BOARD);
        await zoomIn();
        await p.settle(400);
        check((await rect(BOARD)).w > b0.w * 1.05, `${tag}: a zoom before the notice takes`);
      }
      if (which === 'pin') {
        await p.click(PIN);
        await p.settle(500);
        check(await p.guest(`return !!doc.querySelector('.dc-pin[aria-expanded="true"], .dc-thread, .dc-card-thread, [role="dialog"]')`), `${tag}: a pin's thread is open`);
      }

      // The notice appears (and its words change from "Adding" to "Added" on the way).
      const edgeBefore = await edge();
      const boardBefore = await rect(BOARD);
      await record(1_100);
      await p.guest(DROP);
      let zoomPoint = null;
      if (which === 'pan-during' || which === 'zoom-during') {
        await sleep(50);
        if (which === 'pan-during') await pan();
        else zoomPoint = await zoomIn();
      }
      await checkSoon(noticeUp, `${tag}: the notice appears above the wall`);
      const shownAt = Date.now();
      await p.settle(1_100);
      const appear = await frames();
      const edgeWith = await edge();
      const boardWith = await rect(BOARD);
      if (which === 'pan-during') {
        judgeNet('pan while the edge slides down', boardWith, boardBefore.y + panStep);
        judgeFrames('appears', appear, [boardBefore.y, boardBefore.y + panStep], edgeBefore, edgeWith);
      } else if (which === 'zoom-during') {
        const expected = zoomedTop(boardBefore, boardWith, zoomPoint);
        check(boardWith.w > boardBefore.w * 1.05, `${tag}: the zoom while the edge slides down took (x${(boardWith.w / boardBefore.w).toFixed(2)})`);
        judgeNet('zoom while the edge slides down', boardWith, expected);
        judgeFrames('appears', appear, [boardBefore.y, expected], edgeBefore, edgeWith);
      } else {
        judgeFrames('appears', appear, [boardBefore.y], edgeBefore, edgeWith);
        check(Math.abs(boardWith.w - boardBefore.w) < 0.01, `${tag}: the zoom holds while the notice comes`);
      }
      check(appear.some((frame) => frame.text.startsWith('Added')), `${tag}: the frames cover the notice's words changing to "Added"`);
      if (which === 'untouched' || which === 'pin' || which === 'zoom') await p.shot(`${tag}-notice`);

      // While it is up: pan (the camera for the leave is one the user moved after the notice came).
      if (which === 'zoom') {
        const b0 = await rect(BOARD);
        await pan();
        await p.settle(400);
        check(Math.abs((await rect(BOARD)).y - b0.y) >= 10, `${tag}: a pan while the notice is up moves the wall`);
      }

      // The notice goes on its own; record from just before it leaves. The pointer stays off it (it holds while hovered).
      const edgeUp = await edge();
      await sleep(Math.max(0, NOTICE_MS - (Date.now() - shownAt) - 1_500));
      const boardUp = await rect(BOARD);
      // A drag on the empty wall at its left edge, begun before the notice goes and held still while the edge slides.
      const hold = { x: wall.x + 5, y: edgeUp + (wall.h - (edgeUp - edgeBefore)) * 0.5 };
      const mouse = (type, y) => p.send('Input.dispatchMouseEvent', { type, x: hold.x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
      const drag = which === 'pan-during' && kind !== 'phone';
      if (drag) {
        await mouse('mousePressed', hold.y);
        await mouse('mouseMoved', hold.y + 12);
        await sleep(150);
        check(Math.abs((await rect(BOARD)).y - (boardUp.y + 12)) <= 1, `${tag}: a drag on the empty wall pans it (12 px)`);
      }
      await record(4_000);
      zoomPoint = null;
      if (which === 'zoom-during' || (which === 'pan-during' && !drag)) {
        await p.waitFor(`return !doc.querySelector('.dc-notices .oc-sdk-banner')`, 'the notice to start going', 5_000);
        await sleep(40);
        if (which === 'zoom-during') zoomPoint = await zoomIn();
        else await pan();
      }
      await checkSoon(async () => !(await noticeUp()), `${tag}: the notice leaves`, 5_000);
      await p.settle(900);
      if (drag) {
        // Held still all through the slide: nothing moved. Then 20 px more, and let go.
        await mouse('mouseMoved', hold.y + 32);
        await mouse('mouseReleased', hold.y + 32);
        await p.settle(300);
      }
      const leave = await frames();
      const boardAfter = await rect(BOARD);
      if (which === 'zoom-during') {
        const expected = zoomedTop(boardUp, boardAfter, zoomPoint);
        check(boardAfter.w > boardUp.w * 1.05, `${tag}: the zoom while the edge slides up took (x${(boardAfter.w / boardUp.w).toFixed(2)})`);
        judgeNet('zoom while the edge slides up', boardAfter, expected);
        judgeFrames('leaves', leave, [boardUp.y, expected], edgeUp, edgeBefore);
      } else if (drag) {
        judgeNet('a drag held while the edge slides up, then 20 px more', boardAfter, boardUp.y + 32);
        judgeFrames('leaves', leave, [boardUp.y + 12, boardUp.y + 32], edgeUp, edgeBefore);
      } else if (which === 'pan-during') {
        judgeNet('pan while the edge slides up', boardAfter, boardUp.y + panStep);
        judgeFrames('leaves', leave, [boardUp.y, boardUp.y + panStep], edgeUp, edgeBefore);
      } else {
        judgeFrames('leaves', leave, [boardUp.y], edgeUp, edgeBefore);
        check(Math.abs(boardAfter.w - boardUp.w) < 0.01, `${tag}: the zoom holds when the notice goes`);
      }
      await p.close();
      await sleep(100);
    }
  }
};
