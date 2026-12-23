// Visual scenario for Watch the agent build on a whiteboard (documentation/specs/phase-5-watch.md, C1): the real board
// editor over the fake service, the agent saving board.json as a whole. Every frame of a playback is looked at: the
// colour in the middle of each new item is read off the board's own canvases, so an item that shows before its turn, or
// blinks after it, fails here. Walks:
//   play     10 items in one save: one by one, none early, none blinking; the bar's words and the pointer; what waits
//            can't be pressed, marqueed or picked with Select all; a selection, an edit of the section round it and the
//            text editor show it at once; the board on disk and the user's save are complete meanwhile
//   same     the places, arrow routes and pixels after a playback are those of a board that was never played
//   empty    an empty board: the camera follows the work until the user takes it
//   turn     a linked chat: the bar's lines, Pass 2, Finished and Watch again; the notice waits for the playback; a map's new topics
//   tools    paused with things held: an arrow, a new shape and a moved item take no notice of them, Connect to… does not
//            stop on them, a held video has no play button and the minimap leaves them out; each comes back on release
//   broken   an error in the playback shows everything
//   leave    Skip, Stop watching, another page and Present show everything
//   small    the rail at 320 and 480 and a phone, dark and light, and reduced motion
//   perf     3,000 items in one save (part 6 of the spec)
// WATCH_BOARD=<part> runs one part (development only).

const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';
const PROJECT_DIR = 'C:\\Users\\you\\Documents\\GitHub\\ember-oak';
const SESSION = 'ses_board';

/** Ten new things under the retro board: a section, three notes in it, two shapes, a title, a loose note, two arrows. */
const TEN = [
  { id: 'cn_b', type: 'connector', from: { item: 'nw_sh1' }, to: { item: 'nw_sh2' }, heads: { end: 'arrow' } },
  { id: 'cn_a', type: 'connector', from: { item: 'nw_1' }, to: { item: 'nw_sh1' }, heads: { end: 'arrow' } },
  { id: 'nw_sec', type: 'section', x: 40, y: 520, w: 760, h: 300, title: 'What to try next', color: 'blue' },
  { id: 'nw_1', type: 'sticky', x: 80, y: 570, w: 200, h: 200, text: 'One owner per release', color: 'yellow', in: 'nw_sec' },
  { id: 'nw_2', type: 'sticky', x: 320, y: 570, w: 200, h: 200, text: 'A demo every Friday', color: 'pink', in: 'nw_sec' },
  { id: 'nw_3', type: 'sticky', x: 560, y: 570, w: 200, h: 200, text: 'Fewer meetings', color: 'orange', in: 'nw_sec' },
  { id: 'nw_sh1', type: 'shape', shape: 'rounded', x: 900, y: 540, w: 200, h: 110, text: 'Pick an owner', color: 'green' },
  { id: 'nw_sh2', type: 'shape', shape: 'rect', x: 900, y: 730, w: 200, h: 110, text: 'Write it down', color: 'purple' },
  { id: 'nw_st', type: 'sticky', x: 1160, y: 540, w: 200, h: 200, text: 'Ask support what broke', color: 'green' },
  { id: 'nw_t', type: 'text', x: 1160, y: 780, w: 260, h: 48, text: 'Next sprint', size: 'l' },
];
const IDS = TEN.map((item) => item.id);

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.WATCH_BOARD ?? '';
  const part = (name) => only === '' || only === name;
  const p95 = (list) => [...list].sort((a, b) => a - b)[Math.max(0, Math.ceil(list.length * 0.95) - 1)] ?? 0;
  const round = (n) => Math.round(n * 10) / 10;

  const open = async (surface, width, height, theme, label, slug, extra = {}) => {
    console.log(label);
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' }, ...extra });
    await p.host(`${ITEM}.seed(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"sprint-retro\\"]")', 'the boards in the library');
    await openBoard(p, slug);
    return p;
  };
  const openBoard = async (p, slug) => {
    await p.click(`[data-slug="${slug}"] button`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', `${slug} to load`);
    await sleep(500);
  };
  const fileBoard = (p, slug) => p.host(`${ITEM}.board(${JSON.stringify(slug)})`);
  const agentWrite = async (p, slug, edit) => {
    const file = await fileBoard(p, slug);
    edit(file);
    await p.host(`${ITEM}.agentWrite(${JSON.stringify(slug)}, ${JSON.stringify(JSON.stringify(file))}); true`);
  };
  const addTen = (p) => agentWrite(p, 'sprint-retro', (file) => file.pages[0].items.push(...TEN));
  const held = (p, ids = IDS) => p.guest(`return ${JSON.stringify(ids)}.filter((id) => ${ED}.view.isHeld(id))`);
  const mode = (p) => p.guest('return doc.querySelector(".dc-watch .dc-build")?.dataset.phase ?? null');
  const barText = (p) => p.guest('return doc.querySelector(".dc-watch .dc-build-text")?.textContent ?? ""');
  const barButton = (p, name) => p.guest(`const b = [...doc.querySelectorAll(".dc-watch button")].find((x) => x.getClientRects().length > 0 && (x.getAttribute("aria-label") || x.textContent).trim().startsWith(${JSON.stringify(name)})); if (!b) return false; b.click(); return true`);
  const started = (p) => p.waitFor(`return ${JSON.stringify(IDS)}.some((id) => ${ED}.view.isHeld(id))`, 'the playback to start', 8000);
  const shown = (p, id) => p.waitFor(`return !${ED}.view.isHeld(${JSON.stringify(id)})`, `${id} to be shown`, 20000);
  const allShown = (p) => p.waitFor(`return !${JSON.stringify(IDS)}.some((id) => ${ED}.view.isHeld(id))`, 'everything to be shown', 30000);
  const bringTogether = (p, scale = 0.72) => p.guest(`const s = ${ED}.view.size(); ${ED}.view.setCamera({ scale: ${scale}, x: 40, y: 70 }); return s`);

  /** Reads the board's canvases on every frame from now: per id, the colours at its point and whether it was held. */
  const watchFrames = (p, points) =>
    p.guest(`
      const view = ${ED}.view;
      const canvases = [...view.element.querySelectorAll('canvas')].filter((c) => c.classList.contains('dc-wb-canvas'));
      const probe = doc.createElement('canvas'); probe.width = 1; probe.height = 1;
      const ctx = probe.getContext('2d', { willReadFrequently: true });
      const points = ${JSON.stringify(points)};
      const at = (id) => { const s = view.toScreen(points[id]); return s; };
      const read = (id) => {
        const s = at(id);
        ctx.clearRect(0, 0, 1, 1);
        const o = view.element.getBoundingClientRect();
        // The base canvas is larger than the view and moved by a transform.
        for (const c of canvases) { const r = c.getBoundingClientRect(); ctx.drawImage(c, (s.x + o.left - r.left) * (c.width / r.width), (s.y + o.top - r.top) * (c.height / r.height), 1, 1, 0, 0, 1, 1); }
        return [...ctx.getImageData(0, 0, 1, 1).data];
      };
      const log = Object.fromEntries(Object.keys(points).map((id) => [id, []]));
      win.__watchLog = log; win.__watchOn = true;
      const tick = (t) => {
        if (!win.__watchOn) return;
        for (const id of Object.keys(points)) { const colour = read(id).join(); const h = view.isHeld(id); const end = log[id].at(-1); if (!end || end.colour !== colour || end.held !== h) log[id].push({ t: Math.round(t), colour, held: h }); }
        win.requestAnimationFrame(tick);
      };
      // After the view's own frame, so what is read is what is shown.
      win.requestAnimationFrame(tick);
      return true;`);
  const framesSeen = (p) => p.guest('win.__watchOn = false; return win.__watchLog');

  // ------------------------------------------------------------ play
  if (part('play')) {
    const tag = 'page-1400-dark-watch-board';
    const p = await open('page', 1400, 900, 'dark', tag, 'sprint-retro');
    await bringTogether(p);
    await sleep(500);
    // Off the words: a corner of each note and shape.
    await watchFrames(p, { nw_sec: { x: 60, y: 805 }, nw_1: { x: 95, y: 750 }, nw_2: { x: 335, y: 750 }, nw_3: { x: 575, y: 750 }, nw_sh1: { x: 915, y: 640 }, nw_sh2: { x: 915, y: 830 }, nw_st: { x: 1175, y: 725 } });
    await addTen(p);
    await started(p);
    check((await held(p)).length === IDS.length, `${tag}: all ten wait at first (${(await held(p)).length})`);
    check((await fileBoard(p, 'sprint-retro')).pages[0].items.length === 18 && (await p.guest(`return ${ED}.doc.state().board.pages[0].items.length`)) === 18, `${tag}: the board itself is complete from the start`);
    check(await p.guest('return !doc.querySelector(".dc-wb-notices")?.textContent.includes("agent changed")'), `${tag}: the "agent changed" notice waits`);
    await shown(p, 'nw_1');
    await p.shot(`${tag}-01-playing`);
    const text = await barText(p);
    check(/note|section/i.test(text), `${tag}: the bar says what is being added ("${text}")`);
    check(await p.guest('return doc.querySelector(".dc-agent")?.dataset.shown === "true"'), `${tag}: the pointer is on the board`);
    check(await p.guest('return doc.querySelector(".dc-wb-stage").firstElementChild.classList.contains("dc-stage-overlay")'), `${tag}: the bar comes before the board in Tab order`);
    await barButton(p, 'Pause');
    await sleep(500);
    const waiting = await held(p);
    check(waiting.length >= 5 && waiting.includes('nw_st'), `${tag}: Pause leaves the rest waiting (${waiting.join(', ')})`);
    await sleep(1500);
    check((await held(p)).length === waiting.length, `${tag}: nothing more comes while paused`);
    await p.shot(`${tag}-02-paused`);

    // What waits is not there to be pressed.
    const hits = await p.guest(`const v = ${ED}.view; return ${JSON.stringify(waiting.filter((id) => !id.startsWith('cn')))}.map((id) => { const f = v.itemFrame(id); const h = v.hitTest(v.toScreen({ x: f.x + f.w / 2, y: f.y + f.h / 2 })); return h && h.id === id ? id : null; }).filter(Boolean)`);
    check(hits.length === 0, `${tag}: none of them can be hit (${hits.join(', ')})`);
    await p.guest(`${ED}.view.element.focus(); return true`);
    await p.key('a', { code: 'KeyA', ctrl: true, focus: '.dc-wb-surface' });
    await sleep(150);
    const all = await p.guest(`return ${ED}.view.selection()`);
    check(all.length > 0 && !all.some((id) => waiting.includes(id)), `${tag}: Select all takes what is shown (${all.length})`);
    check((await held(p)).length === waiting.length, `${tag}: and shows nothing new`);
    await p.guest(`${ED}.view.setSelection([]); return true`);
    const from = await p.guest(`const v = ${ED}.view; const a = v.toScreen({ x: 1145, y: 500 }); const b = v.toScreen({ x: 1440, y: 850 }); const r = v.element.getBoundingClientRect(); return { x1: a.x + r.left, y1: a.y + r.top, x2: b.x + r.left, y2: b.y + r.top }`);
    await p.drag(from.x1, from.y1, from.x2, from.y2);
    await sleep(150);
    check((await p.guest(`return ${ED}.view.selection().length`)) === 0 && (await held(p)).length === waiting.length, `${tag}: a marquee over them picks nothing`);

    // Reaching for one shows it.
    await p.guest(`${ED}.view.setSelection(['nw_st']); return true`);
    check(!(await held(p)).includes('nw_st') && (await p.guest(`return ${ED}.view.selection().join()`)) === 'nw_st', `${tag}: picking one in Layers or Find shows it at once`);
    await sleep(400);
    await p.shot(`${tag}-03-reached`);
    await p.guest(`${ED}.view.setSelection([]); ${ED}.doc.apply([{ op: 'set', id: 'nw_sec', props: { title: 'My own title' } }], 'Rename'); return true`);
    await sleep(100);
    const afterEdit = await held(p);
    check(!afterEdit.some((id) => ['nw_1', 'nw_2', 'nw_3'].includes(id)) && afterEdit.includes('nw_sh2'), `${tag}: an edit of a section shows what is in it, and only that (${afterEdit.join(', ')})`);
    await checkSoon(async () => (await fileBoard(p, 'sprint-retro')).pages[0].items.find((item) => item.id === 'nw_sec')?.title === 'My own title', `${tag}: the user's edit is saved while the playback is paused`);
    check((await fileBoard(p, 'sprint-retro')).pages[0].items.length === 18, `${tag}: and the save has every item`);
    await barButton(p, 'Play');
    await allShown(p);
    await sleep(700);
    const log = await framesSeen(p);

    for (const [id, list] of Object.entries(log)) {
      // Its own colour is the one it ends with: a section arriving under a note, or a marquee over it, is not the note.
      const own = list.at(-1).colour.split(',').map(Number);
      const isOwn = (one) => one.colour.split(',').every((v, n) => Math.abs(Number(v) - own[n]) <= 6);
      const early = list.some((one) => one.held && isOwn(one));
      const firstDrawn = list.findIndex(isOwn);
      const blink = list.slice(firstDrawn).some((one) => !isOwn(one));
      check(!early && !blink && firstDrawn > 0, `${tag}: ${id} came once, not early and without a blink${early || blink ? ` ${JSON.stringify(list)}` : ''}`);
    }
    await sleep(2500);
    check(await p.guest('return (doc.querySelector(".dc-wb-notices")?.textContent ?? "").length > 0'), `${tag}: the notice comes once everything is shown`);
    await p.shot(`${tag}-04-done`);
    await p.close();
  }

  // ------------------------------------------------------------ same
  if (part('same')) {
    const tag = 'page-1400-light-watch-board-same';
    const read = (p) =>
      p.guest(`
        const v = ${ED}.view;
        const where = v.page().items.map((item) => [item.id, v.itemFrame(item.id) ?? null, v.linePath(item.id) ?? null, v.labelBox(item.id) ?? null]);
        const canvas = v.element.querySelector('.dc-wb-canvas-base');
        return { where: JSON.stringify(where), picture: canvas.toDataURL('image/png') };`);
    const results = [];
    for (const on of [true, false]) {
      const p = await open('page', 1400, 900, 'light', `${tag}-${on ? 'on' : 'off'}`, 'sprint-retro', { storage: { 'library-view:page': 'tiles', watch: { on, speed: 1 } } });
      await bringTogether(p);
      const places = TEN.map(({ x, y, ...item }) => (item.id === 'nw_t' || item.id === 'nw_st' ? item : { ...item, ...(x === undefined ? {} : { x, y }) }));
      await agentWrite(p, 'sprint-retro', (file) => file.pages[0].items.push(...places));
      if (on) {
        await started(p);
        results.push(await read(p));
        await allShown(p);
      } else {
        await p.waitFor(`return !!${ED}.view.itemFrame('nw_t')`, 'the save to arrive');
        check((await held(p)).length === 0, `${tag}: with watching off it is all there at once`);
      }
      await sleep(1200);
      results.push(await read(p));
      await p.close();
    }
    const [during, after, off] = results;
    check(during.where === off.where, `${tag}: places and routes during the playback are those with watching off`);
    check(after.where === off.where, `${tag}: and after it`);
    check(after.picture === off.picture, `${tag}: the board is drawn the same, pixel for pixel`);
  }

  // ------------------------------------------------------------ empty
  if (part('empty')) {
    const tag = 'page-1400-dark-watch-board-empty';
    const p = await open('page', 1400, 900, 'dark', tag, 'blank-board');
    await agentWrite(p, 'blank-board', (file) => file.pages[0].items.push(...TEN.slice(2, 6)));
    await started(p);
    await sleep(900);
    const inView = (id) => p.guest(`const v = ${ED}.view; const f = v.itemFrame(${JSON.stringify(id)}); const a = v.toScreen({ x: f.x, y: f.y }); const b = v.toScreen({ x: f.x + f.w, y: f.y + f.h }); const s = v.size(); return a.x >= 0 && a.y >= 0 && b.x <= s.width && b.y <= s.height`);
    check(await inView('nw_sec'), `${tag}: the camera shows the work on an empty board`);
    await p.shot(`${tag}-01`);
    await allShown(p);
    await agentWrite(p, 'blank-board', (file) => file.pages[0].items.push(...TEN.slice(6), ...TEN.slice(0, 2)));
    await started(p);
    await sleep(900);
    check(await inView('nw_t'), `${tag}: and follows a second save`);
    await p.guest(`const el = ${ED}.view.element; const r = el.getBoundingClientRect(); el.dispatchEvent(new win.WheelEvent('wheel', { deltaX: 60, clientX: r.left + 500, clientY: r.top + 400, bubbles: true, cancelable: true })); return true`);
    await sleep(400);
    const at = await p.guest(`return JSON.stringify(${ED}.view.camera())`);
    await agentWrite(p, 'blank-board', (file) => file.pages[0].items.push({ id: 'far', type: 'sticky', x: 4000, y: 3000, w: 200, h: 200, text: 'Far away', color: 'blue' }));
    await p.waitFor(`return !!${ED}.view.itemFrame('far')`, 'the third save');
    await sleep(900);
    check((await p.guest(`return JSON.stringify(${ED}.view.camera())`)) === at, `${tag}: a camera the user moved stays where it is`);
    await p.waitFor('return !!doc.querySelector(".dc-agent-edge:not([hidden])")', 'the edge button', 20000);
    await p.shot(`${tag}-02-edge`);
    await p.guest('doc.querySelector(".dc-agent-edge").click(); return true');
    await checkSoon(() => inView('far'), `${tag}: "Agent is over here" goes there`);
    await p.close();

    // A linked chat: a camera moved before the first save of the turn stays too.
    const q = await open('page', 1400, 900, 'dark', `${tag}-moved-first`, 'blank-board');
    const act = (what) => q.host(`window.__host.setActivity(${JSON.stringify(SESSION)}, ${JSON.stringify(what)}, null)`);
    await act('idle');
    await q.host(`${ITEM}.link("blank-board", ${JSON.stringify(SESSION)}, ${JSON.stringify(PROJECT_DIR)}); true`);
    await sleep(500);
    await act('running');
    await q.waitFor('return doc.querySelector(".dc-watch .dc-build")?.dataset.phase === "working"', 'the working line', 8000);
    await q.guest(`const el = ${ED}.view.element; const r = el.getBoundingClientRect(); el.dispatchEvent(new win.PointerEvent('pointerdown', { button: 1, clientX: r.left + 500, clientY: r.top + 400, bubbles: true })); el.dispatchEvent(new win.PointerEvent('pointerup', { button: 1, clientX: r.left + 500, clientY: r.top + 400, bubbles: true })); el.dispatchEvent(new win.WheelEvent('wheel', { deltaX: 60, clientX: r.left + 500, clientY: r.top + 400, bubbles: true, cancelable: true })); return true`);
    await sleep(400);
    const put = await q.guest(`return JSON.stringify(${ED}.view.camera())`);
    await agentWrite(q, 'blank-board', (file) => file.pages[0].items.push(...TEN.slice(2, 6)));
    await started(q);
    await sleep(900);
    check((await q.guest(`return JSON.stringify(${ED}.view.camera())`)) === put, `${tag}: a camera moved before the first save stays`);
    await q.close();
  }

  // ------------------------------------------------------------ turn
  if (part('turn')) {
    const tag = 'page-1400-light-watch-board-turn';
    const p = await open('page', 1400, 900, 'light', tag, 'sprint-retro');
    const activity = (what, outcome = null) => p.host(`window.__host.setActivity(${JSON.stringify(SESSION)}, ${JSON.stringify(what)}, ${JSON.stringify(outcome)})`);
    await bringTogether(p);
    await activity('idle');
    await p.host(`${ITEM}.link("sprint-retro", ${JSON.stringify(SESSION)}, ${JSON.stringify(PROJECT_DIR)}); true`);
    await sleep(500);
    await activity('running');
    await p.waitFor('return doc.querySelector(".dc-watch .dc-build")?.dataset.phase === "working"', 'the working line', 8000);
    await p.shot(`${tag}-01-working`);
    await agentWrite(p, 'sprint-retro', (file) => file.pages[0].items.push(...TEN.slice(2, 6)));
    await started(p);
    await allShown(p);
    await sleep(1200);
    await agentWrite(p, 'sprint-retro', (file) => file.pages[0].items.push(...TEN.slice(6), ...TEN.slice(0, 2)));
    await started(p);
    await sleep(300);
    check((await barText(p)).startsWith('Pass 2'), `${tag}: a second save is Pass 2 ("${await barText(p)}")`);
    await activity('idle', 'completed');
    await p.waitFor('return /^Finished/.test(doc.querySelector(".dc-watch .dc-build-text")?.textContent ?? "")', 'Finished', 20000);
    check((await barText(p)) === 'Finished. 10 items added', `${tag}: it says what was added ("${await barText(p)}")`);
    await sleep(500);
    await p.shot(`${tag}-02-finished`);
    // With "Kept yours" under the bar, the notice is out of its way: above the toolbar, as in the rail.
    const entry = (id, words) => ({ id, at: '2026-01-01T10:00:00.000Z', state: 'kept', what: { kind: 'item', where: 'Retro', words }, canUseAgents: true });
    await p.host(`window.frames[0].__dcFake.kept.set("sprint-retro", ${JSON.stringify({ entries: [entry('e_1', 'One'), entry('e_2', 'Two')], more: 0, stopped: false, dropped: false })}); true`);
    await p.waitFor('return (doc.querySelector(".dc-watch .dc-kept-pill")?.getClientRects().length ?? 0) > 0', 'the Kept button', 8000);
    await sleep(500);
    await p.shot(`${tag}-02b-kept`);
    const apart = await p.guest('const box = (s) => doc.querySelector(s).getBoundingClientRect(); const bar = box(".dc-watch .dc-build"); const kept = box(".dc-watch .dc-kept-pill"); const n = box(".dc-wb-notices"); const stage = box(".dc-wb-stage"); return { gap: bar.top - box(".dc-wb-top").bottom, kept: n.top - kept.bottom, tools: box(".dc-wb-bottom").top - n.bottom, low: n.top - stage.top - stage.height / 2, notice: n.height }');
    check(apart.gap >= 4 && apart.gap <= 14 && apart.notice > 0, `${tag}: the bar keeps its place (${JSON.stringify(apart)})`);
    check(apart.kept > 0 && apart.low > 0 && apart.tools >= 0, `${tag}: the notice covers neither the Kept button nor the top of the board (${JSON.stringify(apart)})`);
    check(await p.guest('return doc.querySelector(".dc-wb-notices").textContent.includes("The agent added 10 items on")'), `${tag}: and it says added`);
    // The user's own change is not taken away again.
    await p.guest(`${ED}.doc.apply([{ op: 'set', id: 'nw_st', props: { text: 'Mine now' } }], 'Edit text'); return true`);
    await p.guest(`const v = ${ED}.view; const setHeld = v.setHeld; win.__everHeld = new Set(); v.setHeld = (ids) => { for (const id of ids) win.__everHeld.add(id); setHeld(ids); }; return true`);
    check(await barButton(p, 'Watch again'), `${tag}: Watch again is there`);
    await sleep(200);
    const again = await held(p);
    check(again.length >= 8 && !again.includes('nw_st'), `${tag}: it plays the turn once more, but not what the user changed (${again.length})`);
    check(!(await p.guest('return win.__everHeld.has("nw_st")')), `${tag}: which is never taken off, not even for a moment`);
    await allShown(p);
    await sleep(3000);
    await agentWrite(p, 'sprint-retro', (file) => file.pages[0].items.push({ id: 'late', type: 'sticky', x: 1400, y: 100, w: 200, h: 200, text: 'Not a turn', color: 'gray' }));
    await p.waitFor(`return !!${ED}.view.itemFrame('late')`, 'the late save');
    check((await held(p, ['late'])).length === 0, `${tag}: a save while the chat is idle just appears`);

    // Topics of a map that is there already.
    await p.guest('const b = doc.querySelector(".dc-wb-top button"); b.click(); return true');
    await sleep(300);
    const went = await p.guest('const row = [...doc.querySelectorAll("button, [role=menuitem], [role=treeitem], [role=option]")].find((n) => n.getClientRects().length > 0 && /^\\s*(\\d+\\s*)?Risks/.test(n.textContent)); if (!row) return false; row.click(); return true');
    check(went, `${tag}: the Risks page opens`);
    await p.waitFor(`return ${ED}.view.page()?.id === 'p_risks'`, 'the Risks page', 5000);
    await p.key('Escape', { focus: '.dc-wb-surface' });
    await p.guest(`${ED}.view.fit('page'); return true`);
    await activity('running');
    await sleep(600);
    await agentWrite(p, 'sprint-retro', (file) => {
      const map = file.pages[1].items.find((item) => item.type === 'mindmap');
      map.root.children.push({ id: 'tp_new', text: 'Rollback plan', children: [{ id: 'tp_kid', text: 'Who decides' }] });
    });
    await p.waitFor(`return ${ED}.view.isHeld('tp_kid')`, 'the topics to wait', 8000);
    await p.waitFor(`return !${ED}.view.isHeld('tp_new')`, 'the first topic', 8000);
    await sleep(350);
    await p.shot(`${tag}-03-topics`);
    await p.waitFor(`return !${ED}.view.isHeld('tp_kid')`, 'the second topic', 8000);
    await sleep(500);
    await p.shot(`${tag}-04-topics-done`);
    await p.close();
  }

  // ------------------------------------------------------------ tools
  if (part('tools')) {
    const tag = 'page-1400-dark-watch-board-tools';
    const p = await open('page', 1400, 900, 'dark', tag, 'sprint-retro');
    await bringTogether(p);
    await p.host(`${ITEM}.media.agentAdd('sprint-retro', 'assets/clip.webm', new Uint8Array(64)); true`);
    const playButton = () => p.guest('return doc.querySelector(".dc-wb-play[data-item=nw_vid]") !== null');
    const mapInk = () => p.guest('const c = doc.querySelector(".dc-wb-minimap-canvas"); const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n += 1; return n');
    const onPage = (x, y) => p.guest(`const v = ${ED}.view; const s = v.toScreen({ x: ${x}, y: ${y} }); const o = v.element.getBoundingClientRect(); return [o.left + s.x, o.top + s.y]`);
    const drag = async (x0, y0, x1, y1) => {
      await p.drag(...(await onPage(x0, y0)), ...(await onPage(x1, y1)));
      await sleep(300);
    };
    const ids = async () => (await fileBoard(p, 'sprint-retro')).pages[0].items.map((item) => item.id);
    /** What `act` puts on the board, as it is saved. */
    const saved = async (act, what) => {
      const before = new Set(await ids());
      await act();
      await checkSoon(async () => (await ids()).some((id) => !before.has(id)), `${tag}: ${what} is saved`);
      return (await fileBoard(p, 'sprint-retro')).pages[0].items.find((item) => !before.has(item.id));
    };
    await agentWrite(p, 'sprint-retro', (file) => file.pages[0].items.push(...TEN, { id: 'nw_vid', type: 'video', x: 1160, y: 140, w: 320, h: 180, src: 'assets/clip.webm' }));
    await started(p);
    await barButton(p, 'Pause');
    await sleep(700);
    const waiting = await held(p, [...IDS, 'nw_vid']);
    check(waiting.length === 11, `${tag}: everything waits (${waiting.length})`);
    check(!(await playButton()), `${tag}: a video that waits has no play button`);
    const inkBefore = await mapInk();

    const tool = (name, option) => p.guest(`${ED}.view.setSelection([]); ${ED}.tools.setTool(${JSON.stringify(name)}${option ? `, ${JSON.stringify(option)}` : ''}); return true`);
    await tool('connector');
    const arrow = await saved(() => drag(850, 480, 1000, 595), 'the arrow');
    check(arrow?.type === 'connector' && arrow.to?.item === undefined && typeof arrow.to?.x === 'number', `${tag}: an arrow drawn to where a shape waits ends at a free point (${JSON.stringify(arrow?.to)})`);
    await tool('shape', 'rect');
    const shape = await saved(() => drag(100, 600, 240, 690), 'the shape');
    check(shape?.type === 'shape' && shape.in === undefined, `${tag}: a shape drawn where a section waits does not join it (${JSON.stringify(shape?.in)})`);
    await tool('select');
    await drag(1000, 420, 440, 700);
    await checkSoon(async () => (await fileBoard(p, 'sprint-retro')).pages[0].items.find((item) => item.id === 'sh_demo').y > 500, `${tag}: a shape is moved`);
    const moved = (await fileBoard(p, 'sprint-retro')).pages[0].items.find((item) => item.id === 'sh_demo');
    check(moved.in === undefined, `${tag}: nor does an item moved there (${JSON.stringify(moved.in)})`);
    check((await held(p, [...IDS, 'nw_vid'])).length === 11, `${tag}: and none of it shows what waits`);

    await p.guest(`${ED}.view.setSelection(['sh_next']); return true`);
    await sleep(200);
    check(await p.guest('const b = [...doc.querySelectorAll("button")].find((x) => x.getClientRects().length > 0 && /^Connect to/.test(x.textContent.trim() || x.getAttribute("aria-label") || "")); if (!b) return false; b.click(); return true'), `${tag}: Connect to… is there`);
    const stops = [];
    for (let n = 0; n < 14; n += 1) {
      await p.key('ArrowRight', { focus: '.dc-wb-surface' });
      stops.push(await p.guest('return doc.querySelector(".dc-wb-connect-now")?.textContent ?? ""'));
    }
    check(stops.some((name) => name !== '') && !stops.some((name) => /Pick an owner|Write it down|What to try next|One owner|support/.test(name)), `${tag}: Connect to… stops only on what is shown (${[...new Set(stops)].join(' | ')})`);
    await p.key('Escape', { focus: '.dc-wb-surface' });
    await p.guest(`${ED}.view.setSelection([]); return true`);
    await p.shot(`${tag}-01-paused`);

    const camera = await p.guest(`return JSON.stringify(${ED}.view.camera())`);
    await p.guest(`${ED}.view.setSelection(['nw_vid']); return true`);
    await checkSoon(playButton, `${tag}: its play button comes when it does`);
    check((await p.guest(`return JSON.stringify(${ED}.view.camera())`)) === camera, `${tag}: with no move of the camera`);
    await p.guest(`${ED}.view.setSelection([]); return true`);
    check(await barButton(p, 'Skip to end'), `${tag}: Skip to end`);
    await sleep(500);
    const inkAfter = await mapInk();
    check(inkAfter > inkBefore * 1.4, `${tag}: the minimap leaves out what waits and draws it on release (${inkBefore}, then ${inkAfter})`);
    await p.shot(`${tag}-02-shown`);
    await p.close();
  }

  // ------------------------------------------------------------ broken
  if (part('broken')) {
    const tag = 'page-1400-dark-watch-board-broken';
    const p = await open('page', 1400, 900, 'dark', tag, 'blank-board');
    for (const [name, spoil, mend] of [
      ['play', `v.__fit = v.fit; v.fit = () => { throw new Error('spoiled'); };`, 'v.fit = v.__fit;'],
      ['foreign', `v.__held = v.setHeld; let n = 0; v.setHeld = (ids) => { v.__held(ids); n += 1; if (n === 1) throw new Error('spoiled'); };`, 'v.setHeld = v.__held;'],
    ]) {
      // What the board says about it goes to the console, which the harness counts as a problem.
      await p.guest(`const v = ${ED}.view; win.__error = win.console.error; win.__said = 0; win.console.error = () => { win.__said += 1; }; ${spoil} return true`);
      await agentWrite(p, 'blank-board', (file) => file.pages[0].items.push({ id: `one_${name}`, type: 'sticky', x: 0, y: 0, w: 200, h: 200, text: name, color: 'blue' }, { id: `two_${name}`, type: 'sticky', x: 300, y: 0, w: 200, h: 200, text: name, color: 'pink' }));
      await p.waitFor(`return !!${ED}.view.itemFrame('two_${name}')`, 'the save');
      await sleep(150);
      check((await held(p, [`one_${name}`, `two_${name}`])).length === 0 && (await p.guest('return win.__said')) > 0, `${tag}: an error in ${name} shows everything, and is reported`);
      await p.guest(`const v = ${ED}.view; ${mend} win.console.error = win.__error; return true`);
    }
    await p.close();
  }

  // ------------------------------------------------------------ leave
  if (part('leave')) {
    const tag = 'page-1400-dark-watch-board-leave';
    const p = await open('page', 1400, 900, 'dark', tag, 'sprint-retro');
    await bringTogether(p);
    const drop = (ids) => agentWrite(p, 'sprint-retro', (file) => { file.pages[0].items = file.pages[0].items.filter((item) => !ids.includes(item.id)); });
    const again = async () => {
      await drop(IDS);
      await p.waitFor(`return !${ED}.view.itemFrame('nw_sec')`, 'the items to go');
      await sleep(200);
      await addTen(p);
      await started(p);
    };
    await addTen(p);
    await started(p);
    check(await barButton(p, 'Skip to end'), `${tag}: Skip to end is there`);
    check((await held(p)).length === 0, `${tag}: Skip to end shows everything`);
    await again();
    await p.guest('doc.querySelector(".dc-wb-stage").focus?.(); return true');
    await p.guest(`const b = [...doc.querySelectorAll("button")].find((x) => x.textContent.trim() === "Present"); b.click(); return true`);
    await sleep(200);
    check((await held(p)).length === 0, `${tag}: Present shows everything`);
    await sleep(500);
    await p.shot(`${tag}-01-present`);
    await p.key('Escape', { focus: '.dc-wb-surface' });
    await sleep(500);
    await again();
    const tab = (name) => p.guest(`const b = [...doc.querySelectorAll('.dc-wb-top button')].find((x) => x.textContent.trim() === ${JSON.stringify(name)}); b.click(); return true`);
    await tab('Risks');
    await p.waitFor(`return ${ED}.view.page()?.id === 'p_risks'`, 'the Risks page', 5000);
    await tab('Ideas');
    await p.waitFor(`return ${ED}.view.page()?.id === 'p_ideas'`, 'the Ideas page', 5000);
    check((await held(p)).length === 0, `${tag}: going to another page shows everything`);
    await again();
    check(await barButton(p, 'Stop watching'), `${tag}: Stop watching is there`);
    check((await held(p)).length === 0, `${tag}: Stop watching shows everything`);
    await sleep(300);
    await p.shot(`${tag}-02-off`);
    await drop(IDS);
    await p.waitFor(`return !${ED}.view.itemFrame('nw_sec')`, 'the items to go');
    await addTen(p);
    await p.waitFor(`return !!${ED}.view.itemFrame('nw_sec')`, 'the items');
    check((await held(p)).length === 0, `${tag}: and the next save just appears`);
    await p.close();
  }

  // ------------------------------------------------------------ small
  if (part('small')) {
    for (const theme of ['dark', 'light']) {
      for (const [surface, width, height, extra, name] of [['panel', 320, 800, {}, 'rail-320'], ['panel', 480, 800, {}, 'rail-480'], ['panel', PHONE.width, PHONE.height, { device: PHONE.device }, 'phone-390']]) {
        const tag = `${name}-${theme}-watch-board`;
        const p = await open(surface, width, height, theme, tag, 'sprint-retro', extra);
        await p.guest(`${ED}.view.setCamera({ scale: ${width / 1500}, x: 6, y: 120 }); return true`);
        await sleep(300);
        await addTen(p);
        await started(p);
        await shown(p, 'nw_2');
        await sleep(150);
        await p.shot(`${tag}-01-playing`);
        const over = await p.guest(`
          const bar = doc.querySelector('.dc-watch .dc-build').getBoundingClientRect();
          return [...doc.querySelectorAll('.dc-wb-stage button')].filter((b) => !b.closest('.dc-watch') && b.getClientRects().length > 0).map((b) => [b, b.getBoundingClientRect()]).filter(([, r]) => r.left < bar.right - 1 && r.right > bar.left + 1 && r.top < bar.bottom - 1 && r.bottom > bar.top + 1).map(([b]) => b.getAttribute('aria-label') || b.textContent.trim());`);
        check(over.length === 0, `${tag}: the bar covers no control (${over.join(', ')})`);
        check(await p.guest('return doc.documentElement.scrollWidth <= win.innerWidth'), `${tag}: nothing is wider than the frame`);
        await allShown(p);
        await p.close();
      }
    }
    const tag = 'page-1400-dark-watch-board-reduced';
    const p = await open('page', 1400, 900, 'dark', tag, 'sprint-retro');
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await bringTogether(p);
    await addTen(p);
    await started(p);
    await shown(p, 'nw_2');
    await p.shot(`${tag}-01`);
    check((await held(p)).length > 0, `${tag}: still step by step with reduced motion`);
    await allShown(p);
    await p.close();
  }

  // ------------------------------------------------------------ perf
  if (part('perf')) {
    const tag = 'page-1400-dark-watch-board-perf';
    const p = await open('page', 1400, 900, 'dark', tag, 'reference-board');
    const full = await fileBoard(p, 'reference-board');
    await agentWrite(p, 'reference-board', (file) => { file.pages[0].items = []; });
    await p.waitFor(`return ${ED}.view.page().items.length === 0`, 'an empty page', 20000);
    await sleep(800);
    await p.guest(`
      const view = ${ED}.view; const setHeld = view.setHeld; win.__release = []; win.__gaps = [];
      let last = 0; let from = 0;
      const tick = (t) => { if (win.__gapsOn) { if (last) win.__gaps.push(t - last); last = t; } win.requestAnimationFrame(tick); };
      win.requestAnimationFrame(tick);
      view.setHeld = (ids) => { const t = win.performance.now(); setHeld(ids); win.__release.push(win.performance.now() - t); };
      return true;`);
    await p.host(`${ITEM}.agentWrite("reference-board", ${JSON.stringify(JSON.stringify(full))}); true`);
    const first = full.pages[0].items.find((item) => item.type === 'section')?.id ?? full.pages[0].items[0].id;
    await p.waitFor(`return ${ED}.view.isHeld(${JSON.stringify(first)}) || ${ED}.view.page().items.length > 0`, 'the save', 20000);
    // Taking the save in is the board's own work, the same with watching off; the playback is what is timed.
    await sleep(700);
    await p.guest('win.__release.length = 0; win.__gapsOn = true; win.__t0 = win.performance.now(); return true');
    await sleep(4000);
    await p.shot(`${tag}-01`);
    await p.waitFor(`return doc.querySelector(".dc-watch .dc-build")?.dataset.phase !== "playing" && !${ED}.view.page().items.some((item) => ${ED}.view.isHeld(item.id))`, 'the playback to end', 30000);
    const r = await p.guest('win.__gapsOn = false; return { gaps: win.__gaps, release: win.__release, ms: win.performance.now() - win.__t0 }');
    console.log(`  3,000 items: ${round(r.ms / 1000)} s, ${r.gaps.length} frames, interval p95 ${round(p95(r.gaps))} ms (max ${round(Math.max(...r.gaps))}), a release p95 ${round(p95(r.release))} ms (max ${round(Math.max(...r.release))})`);
    check(p95(r.gaps) <= 17.5, `${tag}: frame interval p95 ${round(p95(r.gaps))} ms is a frame`);
    check(p95(r.release) < 8, `${tag}: a release takes ${round(p95(r.release))} ms, under 8`);
    check(r.ms < 14000, `${tag}: played in ${round(r.ms / 1000)} s`);
    await p.shot(`${tag}-02-done`);
    await p.close();
  }
};
