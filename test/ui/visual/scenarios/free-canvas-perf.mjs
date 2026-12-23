// Performance gate for the free canvas (Phase 4 C-1, build plan C12): the page at 1400 px, a wall at its cap (40 screens at
// laptop and phone, 80 boards) with 500 agent notes, in dark. Three timed runs, each sampling every animation frame and
// every long task (PerformanceObserver "longtask") in the page frame:
//  1. drag one board in 90 small moves, then drop it (the save and the rebuild that follows are inside the window);
//  2. a selection of 12 boards dragged the same way (Shift+drag box first);
//  3. the minimap's view frame dragged across the map.
// Gate: p95 frame interval ≤ 20 ms and no long task over 50 ms in any run. The numbers are printed for the PR text.

const SLUG = 'coffee-subscription';

const notes = () =>
  Array.from({ length: 500 }, (_, index) => ({
    id: `n${index + 1}`,
    kind: index % 3 === 0 ? 'sticky' : 'note',
    text: `Note ${index + 1}`,
    // Beside the boards, in a block about as tall as the six first boards (Fit takes in the notes too, so a block far taller than the
    // boards would zoom the wall out until no board is drawn). The agent's own spots, in world px.
    at: { x: 2400 + (index % 25) * 200, y: Math.floor(index / 25) * 240 },
  }));

export const run = async (helpers) => {
  const { openPage, check, listReady, thumbsReady, wallReady } = helpers;
  const tag = 'page-1400-dark-perf';
  console.log(tag);
  const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label: tag });
  const q = (value) => JSON.stringify(value);
  await p.guest(`win.__dcFake.layout.notes(${q(SLUG)}, ${q(notes())}); return true`);
  await listReady(p);
  await thumbsReady(p);
  await p.click(`.dc-card[data-slug="${SLUG}"] .dc-card-main`);
  await wallReady(p, 6);
  await p.guest(`win.__dcFake.padScreens(${q(SLUG)}, 40); return true`);
  await p.settle(2500);
  // The "+ Screen" box is a .dc-board too.
  const boardCount = await p.guest('return doc.querySelectorAll(".dc-board:not(.dc-ghost)").length');
  const mapNotes = await p.guest('return doc.querySelectorAll(".dc-minimap-block[data-kind=note]").length');
  check(boardCount === 80, `${tag}: 80 boards on the wall (${boardCount})`);
  check(mapNotes === 500, `${tag}: 500 notes placed (the minimap draws ${mapNotes})`);
  // Close enough to grab a board: zoom in twice from Fit (the wall at the cap is tall).
  await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
  await p.settle(500);
  await p.click('.dc-toolbar [aria-label="Zoom in"]');
  await p.click('.dc-toolbar [aria-label="Zoom in"]');
  await p.settle(800);

  const start = () =>
    p.guest(`
      const perf = { frames: [], long: [], last: 0, on: true };
      win.__perf = perf;
      const tick = (t) => { if (!perf.on) return; if (perf.last) perf.frames.push(t - perf.last); perf.last = t; win.requestAnimationFrame(tick); };
      win.requestAnimationFrame(tick);
      win.__perfObserver = new win.PerformanceObserver((list) => { for (const entry of list.getEntries()) perf.long.push(entry.duration); });
      win.__perfObserver.observe({ type: 'longtask', buffered: false });
      return true;
    `);
  const stop = () =>
    p.guest(`
      win.__perf.on = false;
      win.__perfObserver.disconnect();
      const frames = win.__perf.frames.slice().sort((a, b) => a - b);
      const at = (share) => frames[Math.min(frames.length - 1, Math.floor(frames.length * share))] ?? 0;
      return { count: frames.length, p50: at(0.5), p95: at(0.95), max: frames[frames.length - 1] ?? 0, long: win.__perf.long };
    `);
  /** The centre of the first board fully on screen, by its data-board id (so the press lands on it). */
  const onScreen = () =>
    p.guest(`
      const wall = doc.querySelector('.dc-wall').getBoundingClientRect();
      const hit = [...doc.querySelectorAll('.dc-board')].find((n) => { const r = n.getBoundingClientRect(); return r.width > 20 && r.left > wall.left + 40 && r.right < wall.right - 300 && r.top > wall.top + 40 && r.bottom < wall.bottom - 40; });
      return hit ? hit.dataset.board : null;
    `);
  const centreOf = (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }`);
  const move = async (from, to, steps, mods = 0, release = true) => {
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x, y: from.y, modifiers: mods });
    await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', buttons: 1, clickCount: 1, modifiers: mods });
    for (let step = 1; step <= steps; step += 1) {
      const x = from.x + ((to.x - from.x) * step) / steps;
      const y = from.y + ((to.y - from.y) * step) / steps;
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1, modifiers: mods });
    }
    if (release) await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', buttons: 0, clickCount: 1, modifiers: mods });
  };
  const report = (name, result) => {
    const longest = result.long.length === 0 ? 0 : Math.max(...result.long);
    console.log(`  ${name}: ${result.count} frames, p50 ${result.p50.toFixed(1)} ms, p95 ${result.p95.toFixed(1)} ms, max ${result.max.toFixed(1)} ms; long tasks ${result.long.length} (longest ${longest.toFixed(0)} ms)`);
    check(result.count >= 20, `${tag}: ${name}: enough frames sampled (${result.count})`);
    check(result.p95 <= 20, `${tag}: ${name}: p95 frame ${result.p95.toFixed(1)} ms is within 20 ms`);
    check(longest <= 50, `${tag}: ${name}: no long task over 50 ms (longest ${longest.toFixed(0)} ms)`);
  };

  // 0. the observer sees a long task when there is one (an 80 ms busy loop), so "no long task" below means something
  await start();
  await p.guest('win.setTimeout(() => { const until = win.performance.now() + 80; while (win.performance.now() < until) {} }, 0); return true');
  await p.settle(300);
  const calibration = await stop();
  check(calibration.long.some((duration) => duration >= 70), `${tag}: the long-task observer works (saw ${calibration.long.map((d) => Math.round(d)).join(', ') || 'none'})`);

  // 1. one board
  const target = await onScreen();
  check(target !== null, `${tag}: a board is on screen to drag (${target})`);
  const one = await centreOf(`.dc-board[data-board="${target}"]`);
  await start();
  await move(one, { x: one.x + 220, y: one.y + 140 }, 90);
  await p.settle(1200);
  report('one board, drag and drop', await stop());
  const sentOne = await p.guest('return win.__dcFake.layout.sent()');
  check(sentOne === 1, `${tag}: the drop was saved inside the timed window (${sentOne})`);

  // 2. a dozen boards: a Shift+drag box over the top-left of the wall, then drag one of them
  const wall = await p.guest('const r = doc.querySelector(".dc-wall").getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }');
  // Over the boards that are on screen (the notes beside them widen the wall, so the box follows the boards, not a share of the wall).
  const span = await p.guest(`
    const wall = doc.querySelector('.dc-wall').getBoundingClientRect();
    const rects = [...doc.querySelectorAll('.dc-board')].map((n) => n.getBoundingClientRect()).filter((r) => r.width > 8 && r.left > wall.left && r.right < wall.right && r.top > wall.top + 20 && r.bottom < wall.bottom - 20);
    rects.sort((a, b) => a.top - b.top || a.left - b.left);
    const first = rects.slice(0, 14);
    return { left: Math.min(...first.map((r) => r.left)), right: Math.max(...first.map((r) => r.right)), bottom: Math.max(...first.map((r) => r.bottom)) };
  `);
  await move({ x: span.left - 12, y: wall.y + 8 }, { x: span.right + 12, y: span.bottom + 4 }, 12, 8);
  await p.settle(300);
  const picked = await p.guest('return doc.querySelectorAll(".dc-board[data-picked=true]").length');
  console.log(`  selection box picked ${picked} boards`);
  check(picked >= 6, `${tag}: the selection box picked several boards (${picked})`);
  // Some picked boards sit partly under the walls strip: take hold of one whose centre a pointer would hit.
  const held = await p.guest(`for (const n of doc.querySelectorAll('.dc-board[data-picked="true"]')) { const r = n.getBoundingClientRect(); const x = r.left + r.width / 2; const y = r.top + r.height / 2; if (doc.elementFromPoint(x, y)?.closest('.dc-board') === n) return { x, y }; } return null`);
  check(held !== null, `${tag}: a picked board can be taken hold of`);
  await start();
  await move(held, { x: held.x + 160, y: held.y + 120 }, 90);
  await p.settle(1200);
  report(`${picked} boards, drag and drop`, await stop());
  check((await p.guest('return win.__dcFake.layout.sent()')) === 2, `${tag}: the group drop was saved inside the timed window`);

  await p.shot(`${tag}-group-dropped`);

  // 3. the minimap frame (at the cap one map pixel is hundreds of wall pixels: a short drag)
  await p.key('Escape', { focus: '.dc-wall' });
  const frame = await centreOf('.dc-minimap-view');
  await start();
  await move(frame, { x: frame.x + 4, y: frame.y + 20 }, 90);
  await p.settle(600);
  report('minimap frame drag', await stop());
  await p.shot(`${tag}-after`);
  await p.close();
};
