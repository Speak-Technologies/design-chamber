// Visual scenario for Watch the agent build on a canvas (documentation/specs/phase-5-watch.md, C2): the coffee canvas over
// the fake service, the agent listing new screens and saving them. Every frame of a playback is looked at, so a screen that
// shows before its turn, or blinks after it, fails here. Walks:
//   play     the pointer waits by Shipping while the host says its file is being written; the save plays one size at a
//            time; a held screen has no buttons, takes no press, is not selected or in the minimap; a double click on its
//            name shows it; the frame is shown once and never taken away
//   same     frames are loaded and reloaded the same number of times with watching off, with 12 screens on the wall
//   modes    Play and Present hold nothing
//   small    the rail at 320, light
//   section  a section moved, resized, drawn or grouped round a waiting screen takes it along, as with watching off
//   camera   a camera the user moved, before the first save or with the toolbar, stays for the rest of the turn
//   mine     a picked screen or one with the user's arrow is not held; Watch again leaves what the user moved
//   drawings a canvas with drawings on it, at full page and in the rail: screens still play; what the agent draws is there
//            at once, not held, and the playback ends by saying so; on the full page the notice about them covers
//            nothing of the watch bar or the Kept button, during play or after the turn
// WATCH_CANVAS=<part> runs one part (development only).

const SLUG = 'coffee-subscription';
const SESSION = 'ses_coffee';
const FAKE = 'win.__dcFake';

export const run = async ({ openPage, check, sleep, listReady, thumbsReady, wallReady }) => {
  const only = process.env.WATCH_CANVAS ?? '';
  const part = (name) => only === '' || only === name;

  const open = async (surface, width, height, theme, tag, extra = {}) => {
    console.log(tag);
    const p = await openPage({ width, height, surface, theme, label: tag, ...extra, storage: { 'arrange-hint': true, ...(extra.storage ?? {}) } });
    await listReady(p);
    await thumbsReady(p);
    await p.click(surface === 'page' ? `.dc-card[data-slug="${SLUG}"] .dc-card-main` : `.dc-row[data-slug="${SLUG}"] .dc-row-main`);
    await wallReady(p, 2);
    await p.settle(700);
    return p;
  };
  const activity = (p, state, target) =>
    p.host(`window.__host.setActivity("${SESSION}", ${JSON.stringify(state)}, null, ${target === undefined ? 'undefined' : JSON.stringify({ name: 'write', target })})`);
  const list = (p, ids) => p.guest(`${FAKE}.addRow(${JSON.stringify(SLUG)}, null, ${JSON.stringify(ids.map((id) => ({ id, title: id[0].toUpperCase() + id.slice(1) })))}, 0); return true`);
  const write = (p, ids) => p.guest(`for (const id of ${JSON.stringify(ids)}) ${FAKE}.writeFile(${JSON.stringify(SLUG)}, 'screens/' + id + '.html'); return true`);
  const heldIds = (p) => p.guest('return [...doc.querySelectorAll(".dc-board[data-held]")].map((n) => n.dataset.board).sort()');
  const boardIds = (p, screen) => p.guest(`return [...doc.querySelectorAll(".dc-board[data-board^='${screen}']")].map((n) => n.dataset.board).sort()`);
  const barText = (p) => p.guest('return doc.querySelector(".dc-watch .dc-build-text")?.textContent ?? ""');
  const barButton = (p, name) =>
    p.guest(`const b = [...doc.querySelectorAll(".dc-watch button")].find((x) => x.getClientRects().length > 0 && (x.getAttribute("aria-label") || x.textContent).trim().startsWith(${JSON.stringify(name)})); if (!b) return false; b.click(); return true`);
  const pointer = (p) => p.guest('const n = doc.querySelector(".dc-agent"); if (n?.dataset.shown !== "true") return null; const r = n.getBoundingClientRect(); return { x: r.left, y: r.top }');
  const box = (p, selector) => p.guest(`const r = doc.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null`);
  const done = (p) => p.waitFor('return doc.querySelectorAll(".dc-board[data-held]").length === 0 && doc.querySelector(".dc-watch .dc-build")?.dataset.phase !== "playing"', 'the playback to end', 30000);

  /** Whether each of these boards shows its design, frame by frame from now (and from before it exists). */
  const watchFrames = (p, screens) =>
    p.guest(`
      const log = {}; win.__watchLog = log; win.__watchOn = true;
      const tick = (t) => {
        if (!win.__watchOn) return;
        for (const board of doc.querySelectorAll('.dc-board[data-board]')) {
          if (!${JSON.stringify(screens)}.some((s) => board.dataset.board.startsWith(s))) continue;
          const frame = board.querySelector('.dc-frame');
          const style = win.getComputedStyle(frame);
          const shown = style.visibility !== 'hidden' && Number(style.opacity) > 0.01 && win.getComputedStyle(board.querySelector('.dc-placeholder')).display === 'none';
          const entries = (log[board.dataset.board] ??= []);
          const held = board.dataset.held === 'true';
          const end = entries.at(-1);
          if (!end || end.shown !== shown || end.held !== held) entries.push({ t: Math.round(t), shown, held });
        }
        win.requestAnimationFrame(tick);
      };
      win.requestAnimationFrame(tick);
      return true;`);
  const framesSeen = (p) => p.guest('win.__watchOn = false; return win.__watchLog');

  // ------------------------------------------------------------ flow
  if (part('flow')) {
    const tag = 'page-1400-dark-watch-canvas-flow';
    const p = await open('page', 1400, 900, 'dark', tag);
    await activity(p, 'running');
    await p.guest(`${FAKE}.addFlow(${JSON.stringify(SLUG)}, 'Sign up', [{ id: 'one', title: 'One' }, { id: 'two', title: 'Two' }], 0); return true`);
    await p.waitFor('return !!doc.querySelector(".dc-board[data-board^=one]")', 'the listed flow');
    check((await boardIds(p, 'one')).join() === 'one@laptop', `${tag}: the flow shows one size (${await boardIds(p, 'one')})`);
    await p.guest(`win.__said = []; win.__saidAt = win.setInterval(() => { const t = doc.querySelector(".dc-watch .dc-build-text")?.textContent ?? ""; if (win.__said.at(-1) !== t) win.__said.push(t); }, 50); return true`);
    await write(p, ['one', 'two']);
    await p.waitFor('return doc.querySelectorAll(".dc-board[data-held]").length > 0', 'the flow to be held', 8000);
    await done(p);
    const said = await p.guest('win.clearInterval(win.__saidAt); return win.__said');
    check(said.some((text) => text.includes('Adding the Two screen')), `${tag}: each screen is added (${said.join(' | ')})`);
    check(!said.some((text) => text.includes('Phone')), `${tag}: and no step for a size that is not on show (${said.join(' | ')})`);
  }

  // ------------------------------------------------------------ play
  if (part('play')) {
    const tag = 'page-1400-dark-watch-canvas';
    const p = await open('page', 1400, 900, 'dark', tag);
    await activity(p, 'running');
    await list(p, ['shipping']);
    await p.waitFor('return !!doc.querySelector(".dc-board[data-board^=shipping]")', 'the listed screen');
    await activity(p, 'running', 'screens/shipping.html');
    await p.waitFor('return doc.querySelector(".dc-agent")?.dataset.shown === "true"', 'the pointer while the file is written', 8000);
    await p.settle(900);
    check((await heldIds(p)).length === 0, `${tag}: nothing is held before there is anything to show`);
    const at = await pointer(p);
    const screen = await box(p, '.dc-board[data-board="shipping@laptop"]');
    check(at !== null && at.x >= screen.x && at.x < screen.x + screen.w / 2 && at.y < screen.y + 4 && at.y > screen.y - 40, `${tag}: the pointer waits by Shipping's name, above its top left corner, before any save (${Math.round(at?.x)},${Math.round(at?.y)} for a screen at ${Math.round(screen.x)},${Math.round(screen.y)})`);
    await p.shot(`${tag}-01-writing`);

    await watchFrames(p, ['shipping']);
    await write(p, ['shipping']);
    await p.waitFor('return doc.querySelectorAll(".dc-board[data-held]").length > 0', 'the screen to be held', 8000);
    const ids = await boardIds(p, 'shipping');
    check(ids.length === 2 && (await heldIds(p)).length === 2, `${tag}: both sizes of Shipping wait at first (${await heldIds(p)})`);
    await barButton(p, 'Pause');
    await p.waitFor('return doc.querySelector(".dc-watch .dc-build")?.dataset.phase === "paused"', 'paused');
    await sleep(700);
    const waiting = await heldIds(p);
    check(waiting.length >= 1, `${tag}: Pause leaves the rest waiting (${waiting})`);
    await sleep(1500);
    check((await heldIds(p)).length === waiting.length, `${tag}: nothing more comes while paused`);
    const id = waiting[0];
    const held = await box(p, `.dc-board[data-board="${id}"]`);
    const inMap = () => p.guest('return doc.querySelectorAll(".dc-minimap-block[data-kind=board]").length');
    const total = await p.guest('return doc.querySelectorAll(".dc-board[data-board]").length');
    const map = await inMap();
    check(map > 0, `${tag}: there is a minimap`);
    check(map === total - waiting.length, `${tag}: the minimap leaves out what waits (${map} of ${total})`);
    check(await p.guest(`const l = [...doc.querySelectorAll(".dc-label[data-held]")]; return l.length === ${waiting.length} && l.every((n) => n.dataset.draggable === "false" && !n.hasAttribute("tabindex") && [...n.querySelectorAll("button, [role=button]")].every((b) => win.getComputedStyle(b).visibility === "hidden"))`), `${tag}: a held screen has no buttons, no drag and no tab stop`);
    await p.click(`.dc-board[data-board="${id}"]`);
    await p.settle(500);
    check(await p.guest('return !doc.querySelector(".dc-composer, .dc-card-composer") && !doc.querySelector(".dc-board[data-picked]")'), `${tag}: a press on it opens nothing and picks nothing`);
    await p.key('a', { code: 'KeyA', ctrl: true, focus: '.dc-wall' });
    await p.settle(300);
    check(await p.guest('return !doc.querySelector(".dc-board[data-held][data-picked]") && doc.querySelectorAll(".dc-board[data-picked]").length > 0'), `${tag}: Select all takes the rest and not the held ones`);
    await p.key('Escape', { focus: '.dc-wall' });
    check((await heldIds(p)).length === waiting.length, `${tag}: none of that shows them`);
    check(held !== null && (await p.guest(`return win.getComputedStyle(doc.querySelector('.dc-board[data-board="${id}"] .dc-frame')).visibility`)) === 'hidden', `${tag}: a held screen keeps its placeholder`);
    await p.shot(`${tag}-02-paused`);

    // Reaching for it (zoomed in so its name shows, a double click on the name centres it) shows it at once.
    for (let n = 0; n < 8 && (await p.guest('return [...doc.querySelectorAll(".dc-label[data-held]")].every((l) => l.hidden || !l.getClientRects().length)')); n += 1) {
      const to = await box(p, `.dc-board[data-board="${id}"]`);
      await p.wheel(to.x + to.w / 2, to.y + 2, 0, -120, { ctrl: true });
      await p.settle(250);
    }
    const name = await p.guest(`const i = [...doc.querySelectorAll(".dc-board[data-board]")].findIndex((n) => n.dataset.board === ${JSON.stringify(id)}); const r = doc.querySelectorAll(".dc-label:not(.dc-direction-head)")[i].querySelector(".dc-label-text").getBoundingClientRect(); return { x: r.left + 8, y: r.top + r.height / 2 }`);
    for (const clickCount of [1, 2]) {
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: name.x, y: name.y, button: 'left', clickCount });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: name.x, y: name.y, button: 'left', clickCount });
    }
    await p.settle(600);
    check(!(await heldIds(p)).includes(id), `${tag}: a double click on its name shows it (${await heldIds(p)})`);
    await p.shot(`${tag}-02b-reached`);
    await barButton(p, 'Play');
    await done(p);
    await p.settle(700);
    const log = await framesSeen(p);
    for (const [board, entries] of Object.entries(log)) {
      const early = entries.find((entry) => entry.shown && entry.held);
      const first = entries.findIndex((entry) => entry.shown);
      check(!early && first >= 0 && entries.slice(first).every((entry) => entry.shown) && !entries[0].shown, `${tag}: ${board} never shows early and never blinks (${entries.map((e) => `${e.shown ? 'on' : 'off'}${e.held ? '/held' : ''}`).join(' > ')})`);
    }
    check(Object.keys(log).length === 2, `${tag}: both sizes were watched`);
    await activity(p, 'idle');
    await p.waitFor('return /^Finished/.test(doc.querySelector(".dc-watch .dc-build-text")?.textContent ?? "")', 'Finished', 8000).catch(() => undefined);
    check(/^Finished/.test(await barText(p)), `${tag}: the bar says it is done ("${await barText(p)}")`);
    await p.shot(`${tag}-03-done`);

    // A second save of a turn, two screens: step by step.
    await activity(p, 'running');
    await list(p, ['receipt', 'thanks']);
    await write(p, ['receipt', 'thanks']);
    await p.waitFor('return doc.querySelectorAll(".dc-board[data-held]").length >= 3', 'the new screens to be held', 8000);
    await sleep(800);
    await p.shot(`${tag}-04-second-save`);
    check(await p.guest('return doc.querySelector(".dc-agent")?.dataset.shown === "true" || !!doc.querySelector(".dc-agent-edge:not([hidden])")'), `${tag}: the pointer goes with the work`);
    check(await barButton(p, 'Skip to end'), `${tag}: Skip to end is there`);
    check((await heldIds(p)).length === 0, `${tag}: Skip to end shows everything`);
    await p.close();
  }

  // ------------------------------------------------------------ same
  if (part('same')) {
    const counts = [];
    for (const on of [true, false]) {
      const tag = `page-1400-dark-watch-canvas-frames-${on ? 'on' : 'off'}`;
      const p = await open('page', 1400, 900, 'dark', tag, { storage: { watch: { on, speed: 2 } } });
      await p.guest(`${FAKE}.padScreens(${JSON.stringify(SLUG)}, 6); return true`);
      await p.waitFor('return doc.querySelectorAll(".dc-board").length >= 12', 'twelve boards', 15000);
      await p.settle(2500);
      await p.guest('win.__loads = 0; new win.MutationObserver((all) => { win.__loads += all.filter((m) => m.target.tagName === "IFRAME").length; }).observe(doc.querySelector(".dc-wall"), { subtree: true, attributeFilter: ["src", "srcdoc"] }); return true');
      await activity(p, 'running');
      await list(p, ['shipping', 'receipt']);
      await write(p, ['shipping', 'receipt']);
      await write(p, ['home']);
      await p.waitFor('return doc.querySelectorAll(".dc-board[data-board^=shipping], .dc-board[data-board^=receipt]").length === 4', 'the new screens');
      await sleep(400);
      if (on) await done(p);
      await p.settle(3000);
      counts.push(await p.guest('return win.__loads'));
      await p.close();
    }
    check(counts[0] === counts[1], `frames loaded and reloaded: ${counts[0]} with watching on, ${counts[1]} with it off`);
  }

  // ------------------------------------------------------------ modes
  if (part('modes')) {
    const tag = 'page-1400-dark-watch-canvas-modes';
    const p = await open('page', 1400, 900, 'dark', tag);
    const press = (name) => p.guest(`const b = [...doc.querySelectorAll(".dc-toolbar button")].find((x) => x.getClientRects().length > 0 && x.textContent.trim() === ${JSON.stringify(name)}); if (!b) return false; b.click(); return true`);
    for (const [screen, name] of [['shipping', 'Play'], ['receipt', 'Present']]) {
      await activity(p, 'running');
      await list(p, [screen]);
      await write(p, [screen]);
      await p.waitFor('return doc.querySelectorAll(".dc-board[data-held]").length > 0', 'held', 8000);
      check(await press(name), `${tag}: ${name} is pressed`);
      await sleep(300);
      check((await heldIds(p)).length === 0, `${tag}: ${name} holds nothing (${await heldIds(p)})`);
      if (name === 'Play') {
        // A save that arrives while playing is simply there.
        await list(p, ['thanks']);
        await write(p, ['thanks']);
        await sleep(600);
        check((await heldIds(p)).length === 0, `${tag}: a save during ${name} holds nothing`);
        // It wasn't played, and it is still in what this turn added: two screens, each at two sizes, as Edit counts them.
        await activity(p, 'idle');
        await p.waitFor('return !!doc.querySelector(".dc-watch [data-watch-control=again]:not([hidden])")', 'the finished bar', 8000);
        check(/\b4 items added/.test(await barText(p)), `${tag}: the total has both screens (${await barText(p)})`);
        check(await press('Edit'), `${tag}: back to Edit`);
        await sleep(300);
      }
    }
    await p.close();
  }

  // ------------------------------------------------------------ section, camera, mine
  const SHIPPING = '.dc-board[data-board="shipping@laptop"]';
  const SECTION = '.dc-note[data-kind="section"]';
  const layout = async (p) => JSON.parse((await p.guest(`return ${FAKE}.layout.text('${SLUG}')`)) ?? 'null');
  const setLayout = (p, parts) => p.guest(`${FAKE}.layout.set('${SLUG}', ${JSON.stringify(JSON.stringify({ schema: 'design-chamber/layout@1', ...parts }))}); return true`);
  const members = async (p) => JSON.stringify(((await layout(p))?.notes ?? []).filter((note) => note.kind === 'section').map((note) => [...note.members].sort()));
  const shiftClick = async (p, selector) => {
    const r = await box(p, selector);
    for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: r.x + r.w / 2, y: r.y + r.h / 2, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1, modifiers: 8 });
    await sleep(200);
  };
  /** Shipping listed and not written yet, in a running turn. */
  const listed = async (tag, on = true) => {
    const p = await open('page', 1400, 900, 'dark', tag, { storage: { watch: { on, speed: 1 } } });
    await activity(p, 'running');
    await list(p, ['shipping']);
    await p.waitFor(`return !!doc.querySelector('${SHIPPING}')`, 'the listed screen');
    await sleep(500);
    return p;
  };
  /** Saves it and leaves the playback paused, so what has not played yet stays held. */
  const saveAndPause = async (p) => {
    await write(p, ['shipping']);
    await p.waitFor('return doc.querySelectorAll(".dc-board[data-held]").length > 0', 'held', 8000);
    await barButton(p, 'Pause');
    await sleep(400);
  };
  const newSection = async (p) => {
    await p.key('S', { focus: '.dc-wall', shift: true });
    await p.waitFor('return !!doc.querySelector(".dc-note[data-draft=true] input")', 'the new section', 5000);
    await p.send('Input.insertText', { text: 'Later' });
    await p.key('Enter');
    await sleep(800);
    await p.key('Escape', { focus: '.dc-wall' });
  };
  /** A point of the section's title that nothing covers. */
  const titlePoint = (p) => p.guest(`const t = doc.querySelector('${SECTION} .dc-note-title'); const r = t.getBoundingClientRect(); for (let dy = r.height - 2; dy > 0; dy -= 2) for (let dx = 2; dx < r.width; dx += 4) { const hit = doc.elementFromPoint(r.left + dx, r.top + dy); if (hit && t.contains(hit)) return { x: r.left + dx, y: r.top + dy }; } return null`);

  if (part('section')) {
    const resized = [];
    for (const on of [true, false]) {
      const tag = `page-1400-dark-watch-canvas-section-${on ? 'on' : 'off'}`;
      let p = await listed(`${tag}-move`, on);
      await shiftClick(p, SHIPPING);
      await newSection(p);
      if (on) await saveAndPause(p);
      else await write(p, ['shipping']);
      await sleep(400);
      const before = { board: await box(p, SHIPPING), section: await box(p, SECTION) };
      const title = await titlePoint(p);
      await p.drag(title.x, title.y, title.x + 120, title.y + 20);
      await sleep(700);
      const after = { board: await box(p, SHIPPING), section: await box(p, SECTION) };
      const by = (key) => [after[key].x - before[key].x, after[key].y - before[key].y];
      check(by('section')[0] > 100 && Math.abs(by('board')[0] - by('section')[0]) <= 2 && Math.abs(by('board')[1] - by('section')[1]) <= 2, `${tag}: a moved section takes its screen (section ${by('section')}, screen ${by('board')})`);
      await p.close();

      p = await listed(`${tag}-resize`, on);
      await shiftClick(p, SHIPPING);
      await newSection(p);
      if (on) await saveAndPause(p);
      else await write(p, ['shipping']);
      await sleep(400);
      const at = await titlePoint(p);
      await p.clickAt(at.x, at.y);
      await sleep(400);
      const corner = await box(p, `${SECTION} .dc-note-handle[data-corner="se"], ${SECTION} .dc-note-handle:last-of-type`);
      await p.drag(corner.x + corner.w / 2, corner.y + corner.h / 2, corner.x + 40, corner.y + 20);
      await sleep(700);
      resized.push(await members(p));
      await p.close();
    }
    check(resized[0] === resized[1] && resized[0].includes('shipping@laptop'), `a resized section has the same screens with watching on and off (${resized.join(' / ')})`);

    // A section drawn where a waiting screen is takes it.
    let tag = 'page-1400-dark-watch-canvas-section-new';
    let p = await listed(tag);
    await saveAndPause(p);
    const [id] = await heldIds(p);
    const wallBox = await box(p, '.dc-wall');
    const screen = await box(p, `.dc-board[data-board="${id}"]`);
    await p.wheel(wallBox.x + wallBox.w / 2, wallBox.y + wallBox.h / 2, screen.x + screen.w / 2 - (wallBox.x + wallBox.w / 2), screen.y + screen.h / 2 - (wallBox.y + wallBox.h / 2));
    await p.settle(500);
    await newSection(p);
    check((await members(p)).includes(`a:${id}`), `${tag}: a new section round a waiting screen takes it (${await members(p)})`);
    await p.close();

    // A group moved by one of its screens takes the one still waiting.
    tag = 'page-1400-dark-watch-canvas-section-group';
    p = await listed(tag);
    await setLayout(p, { groups: [{ id: 'g1', wall: 'main', members: ['a:home@laptop', 'a:shipping@laptop'] }] });
    await list(p, ['shipping']);
    await sleep(700);
    await saveAndPause(p);
    const HOME = '.dc-board[data-board="home@laptop"]';
    const from = { home: await box(p, HOME), shipping: await box(p, SHIPPING) };
    check((await heldIds(p)).includes('shipping@laptop'), `${tag}: the group mate waits (${await heldIds(p)})`);
    await p.drag(from.home.x + 40, from.home.y + 60, from.home.x + 200, from.home.y + 60);
    await sleep(700);
    const to = { home: await box(p, HOME), shipping: await box(p, SHIPPING) };
    check(to.home.x - from.home.x > 100 && Math.abs(to.shipping.x - from.shipping.x - (to.home.x - from.home.x)) <= 2, `${tag}: the whole group moved (${to.home.x - from.home.x}, ${to.shipping.x - from.shipping.x})`);
    await p.close();
  }

  if (part('camera')) {
    const HOME = '.dc-board[data-board="home@laptop"]';
    for (const how of ['before-the-first-save', 'with-the-toolbar']) {
      const tag = `page-1400-dark-watch-canvas-camera-${how}`;
      const p = await open('page', 1400, 900, 'dark', tag);
      await p.guest(`for (const id of ['home', 'pricing', 'checkout']) ${FAKE}.unwriteScreen('${SLUG}', id); return true`);
      await sleep(700);
      await activity(p, 'running');
      await sleep(400);
      if (how === 'before-the-first-save') {
        for (let n = 0; n < 4; n += 1) await p.wheel(640, 420, 0, -120, { ctrl: true });
      } else {
        await write(p, ['home']);
        await p.waitFor('return doc.querySelectorAll(".dc-board[data-held]").length > 0', 'held', 8000);
        await done(p);
        await p.click('.dc-toolbar [aria-label="Zoom in"]');
        await p.click('.dc-toolbar [aria-label="Zoom in"]');
      }
      await sleep(500);
      const at = JSON.stringify(await box(p, HOME));
      await write(p, [how === 'before-the-first-save' ? 'home' : 'pricing']);
      await p.waitFor('return doc.querySelectorAll(".dc-board[data-held]").length > 0', 'held', 8000);
      await sleep(700);
      check(JSON.stringify(await box(p, HOME)) === at, `${tag}: the camera stays where the user put it`);
      await p.close();
    }
  }

  if (part('mine')) {
    let tag = 'page-1400-dark-watch-canvas-mine-picked';
    let p = await listed(tag);
    await shiftClick(p, SHIPPING);
    await saveAndPause(p);
    check((await heldIds(p)).join() === 'shipping@phone', `${tag}: a picked screen is not held (${await heldIds(p)})`);
    await p.close();

    tag = 'page-1400-dark-watch-canvas-mine-arrow';
    p = await listed(tag);
    await setLayout(p, { notes: [{ id: 'ar1', kind: 'arrow', wall: 'main', from: 'a:home@laptop', to: 'a:shipping@laptop', shape: 'elbow' }] });
    await list(p, ['shipping']);
    await sleep(700);
    await saveAndPause(p);
    check((await heldIds(p)).join() === 'shipping@phone', `${tag}: a screen with the user's arrow is not held (${await heldIds(p)})`);
    await p.close();

    tag = 'page-1400-dark-watch-canvas-mine-again';
    p = await listed(tag);
    await write(p, ['shipping']);
    await p.waitFor('return doc.querySelectorAll(".dc-board[data-held]").length > 0', 'held', 8000);
    await done(p);
    await sleep(500);
    const from = await box(p, SHIPPING);
    await p.drag(from.x + 60, from.y + 60, from.x + 200, from.y + 60);
    await sleep(700);
    await p.key('Escape', { focus: '.dc-wall' });
    await activity(p, 'idle');
    await sleep(1200);
    check(await barButton(p, 'Watch again'), `${tag}: Watch again is there`);
    await sleep(150);
    await barButton(p, 'Pause');
    await sleep(400);
    check((await heldIds(p)).join() === 'shipping@phone', `${tag}: Watch again leaves the screen the user moved (${await heldIds(p)})`);
    await p.close();
  }

  // ------------------------------------------------------------ drawings
  if (part('drawings')) {
    const mine = [
      { id: 'sh_mine', type: 'shape', shape: 'ellipse', x: 200, y: 200, w: 700, h: 300, color: 'terracotta', fill: 'hollow', text: 'Mine already' },
      { id: 'tx_mine', type: 'text', x: 260, y: 560, w: 700, text: 'Bigger button', color: 'terracotta', size: 'xl' },
    ];
    const theirs = { id: 'sh_agent', type: 'shape', shape: 'rect', x: 1100, y: 200, w: 500, h: 300, color: 'blue', fill: 'hollow', text: 'From the agent' };
    const draw = (p, items) => p.guest(`${FAKE}.drawings.agentWrite(${JSON.stringify(SLUG)}, ${JSON.stringify(JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'main', title: 'Main', items }] }))}); return true`);
    const drawn = (p) => p.guest('const n = doc.querySelector(".dc-draw-layer"); return !n || win.getComputedStyle(n).visibility === "hidden" ? "" : [...n.querySelectorAll(".dc-wb-a11y [aria-label]")].map((one) => one.getAttribute("aria-label")).join(" / ")');
    const keep = { entries: [{ id: 'e_1', at: '2026-01-01T10:00:00.000Z', state: 'kept', what: { kind: 'item', where: 'Home', words: 'Headline' }, canUseAgents: true }], more: 0, stopped: false, dropped: false };
    /** Which of these can't be pressed or read where they are: not there, or something else is on top of its middle. */
    const under = (p, things) =>
      p.guest(`return ${JSON.stringify(things)}.flatMap(([name, selector]) => {
        const el = [...doc.querySelectorAll(selector)].find((n) => n.getClientRects().length > 0 && win.getComputedStyle(n).visibility !== 'hidden');
        if (!el) return [name + ' is not there'];
        const r = el.getBoundingClientRect();
        const hit = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return el.contains(hit) ? [] : [name + ' is under ' + (hit?.className || hit?.nodeName)];
      })`);
    const noticed = (p) => p.guest('const n = [...doc.querySelectorAll(".dc-tool-row .dc-wb-notice")].find((x) => x.getClientRects().length > 0); return n?.textContent ?? ""');
    const WORDS = ['the words', '.dc-watch .dc-build-text'];
    const KEPT = ['Kept', '.dc-kept-pill'];
    for (const [surface, width, height, theme] of [['page', 1400, 900, 'dark'], ['page', 1000, 800, 'light'], ['panel', 480, 780, 'light'], ['panel', 320, 780, 'dark']]) {
      const tag = `${surface === 'panel' ? 'rail' : 'page'}-${width}-${theme}-watch-canvas-drawings`;
      const p = await open(surface, width, height, theme, tag);
      await draw(p, mine);
      await p.waitFor('return (doc.querySelector(".dc-draw-layer .dc-wb-a11y")?.textContent ?? "") !== "" || !!doc.querySelector(".dc-draw-layer .dc-wb-a11y [aria-label]")', 'the drawings', 8000);
      await activity(p, 'running');
      await list(p, ['shipping']);
      await p.waitFor('return !!doc.querySelector(".dc-board[data-board^=shipping]")', 'the listed screen');
      await p.guest(`win.__said = []; win.__saidAt = win.setInterval(() => { const t = doc.querySelector(".dc-watch .dc-build-text")?.textContent ?? ""; if (win.__said.at(-1) !== t) win.__said.push(t); }, 50); return true`);
      await p.guest(`${FAKE}.kept.set(${JSON.stringify(SLUG)}, ${JSON.stringify(keep)}); return true`);
      await write(p, ['shipping']);
      await draw(p, [...mine, theirs]);
      await p.waitFor('return doc.querySelectorAll(".dc-board[data-held]").length > 0', 'the screen to be held', 8000);
      await p.settle(400);
      if (surface === 'page') {
        check((await noticed(p)).includes('The agent added'), `${tag}: the notice about the drawings is up (${await noticed(p)})`);
        const hidden = await under(p, [WORDS, ['Pause', '.dc-watch [data-watch-control=pause]'], ['Skip', '.dc-watch [data-watch-control=skip], .dc-watch [data-watch-control=more]'], KEPT]);
        check(hidden.length === 0, `${tag}: while it plays, nothing of the bar or Kept is covered (${hidden.join(', ')})`);
      }
      const during = await drawn(p);
      check((await heldIds(p)).length > 0 && during.includes('From the agent') && during.includes('Mine already'), `${tag}: the screens wait and the drawings, the agent's new one too, are all there (${during})`);
      await p.shot(`${tag}-01-playing`);
      await done(p);
      const said = await p.guest('win.clearInterval(win.__saidAt); return win.__said');
      const screenAt = said.findIndex((text) => text.includes('Shipping'));
      // The last one: the bar may still say it from when the first drawings were put there.
      const notesAt = said.findLastIndex((text) => text.includes('Adding notes to the canvas'));
      check(screenAt >= 0 && notesAt > screenAt, `${tag}: the screen is played, then one step for what was drawn (${said.join(' | ')})`);
      check((await drawn(p)).includes('From the agent'), `${tag}: and it is still there afterwards`);
      if (surface === 'page') {
        await activity(p, 'idle');
        await p.waitFor('return !!doc.querySelector(".dc-watch [data-watch-control=again]:not([hidden])")', 'Watch again', 8000);
        await p.settle(400);
        check((await noticed(p)).includes('The agent added'), `${tag}: after the turn the notice is still up`);
        const hidden = await under(p, [WORDS, ['Watch again', '.dc-watch [data-watch-control=again]'], KEPT]);
        check(hidden.length === 0, `${tag}: and nothing of the bar or Kept is covered (${hidden.join(', ')})`);
      }
      await p.shot(`${tag}-02-done`);
      await p.close();
    }
  }

  // ------------------------------------------------------------ small
  if (part('small')) {
    const tag = 'rail-320-light-watch-canvas';
    const p = await open('panel', 320, 780, 'light', tag);
    await activity(p, 'running');
    await list(p, ['shipping']);
    await write(p, ['shipping']);
    await p.waitFor('return doc.querySelectorAll(".dc-board[data-held]").length > 0', 'held', 8000);
    await sleep(700);
    await p.shot(`${tag}-01-playing`);
    const over = await p.guest(`
      const bar = doc.querySelector('.dc-watch .dc-build').getBoundingClientRect();
      return [...doc.querySelectorAll('.dc-stage button')].filter((b) => !b.closest('.dc-watch') && !b.closest('.dc-wall-world, .dc-pin-world, .dc-wall-labels, .dc-checkmarks') && b.getClientRects().length > 0 && win.getComputedStyle(b).visibility !== 'hidden').map((b) => [b, b.getBoundingClientRect()]).filter(([, r]) => r.left < bar.right - 1 && r.right > bar.left + 1 && r.top < bar.bottom - 1 && r.bottom > bar.top + 1).map(([b]) => b.getAttribute('aria-label') || b.textContent.trim());`);
    check(over.length === 0, `${tag}: the bar covers no control (${over.join(', ')})`);
    check(await p.guest('return doc.documentElement.scrollWidth <= win.innerWidth'), `${tag}: nothing is wider than the frame`);
    await done(p);
    await sleep(500);
    await p.shot(`${tag}-02-done`);
    await p.close();
  }
};
