// Visual scenario for Watch the agent build on a canvas (documentation/specs/phase-5-watch.md, C2): the coffee canvas over
// the fake service, the agent listing new screens and saving them. Every frame of a playback is looked at, so a screen that
// shows before its turn, or blinks after it, fails here. Walks:
//   play     the pointer waits by Shipping while the host says its file is being written; the save plays one size at a
//            time; a held screen has no buttons, takes no press, is not selected or in the minimap; a double click on its
//            name shows it; the frame is shown once and never taken away
//   same     frames are loaded and reloaded the same number of times with watching off, with 12 screens on the wall
//   modes    Play and Present hold nothing
//   small    the rail at 320, light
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
        check(await press('Edit'), `${tag}: back to Edit`);
        await sleep(300);
      }
    }
    await p.close();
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
