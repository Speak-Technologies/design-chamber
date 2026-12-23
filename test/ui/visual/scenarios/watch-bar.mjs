// The watch bar, the agent's pointer and the Settings switch (documentation/specs/phase-5-watch.md, task B2): every row
// of the bar's state table at 320, 480 and 1400 px and on a phone, focus when a control goes, what is read out, the
// button at the edge, reduced motion and forced colours. The bar is mounted by the harness (watch-bench.ts) on an open
// design. Default: dark and light once each per size; DC_WATCH_ALL=1 runs every size in both.

const COFFEE = 'coffee-subscription';
const PHONE = { formFactor: 'phone', pointer: 'coarse', insets: { top: 47, right: 0, bottom: 34, left: 0 }, keyboard: 0 };
const CONFIGS = [
  { surface: 'page', width: 1400, theme: 'dark' },
  { surface: 'page', width: 1400, theme: 'light' },
  { surface: 'panel', width: 320, theme: 'light' },
  { surface: 'panel', width: 480, theme: 'dark' },
  { surface: 'panel', width: 390, theme: 'light', phone: true },
];
const ALL = [...CONFIGS, { surface: 'panel', width: 320, theme: 'dark' }, { surface: 'panel', width: 480, theme: 'light' }, { surface: 'panel', width: 390, theme: 'dark', phone: true }];

const step = (key, name, at, over = {}) => ({ id: 's2-5', kind: 'add', hold: [at], at: [at], words: { key, name, count: 1 }, ...over });

const open = async (h, { surface, width, theme, phone = false, storage = null }, label) => {
  const p = await h.openPage({ width, height: surface === 'page' ? 900 : 780, surface, theme, label, storage, device: phone ? PHONE : null });
  await h.listReady(p);
  // A thumbnail that lands late moves the rows, and the click then opens the neighbour.
  await h.thumbsReady(p);
  await p.click(surface === 'page' ? `.dc-card[data-slug="${COFFEE}"] .dc-card-main` : `.dc-row[data-slug="${COFFEE}"] .dc-row-main`);
  await h.wallReady(p, 2);
  await p.settle(500);
  await p.guest(`win.__w = win.__dcWatch.mount(${surface === 'panel'}); return true`);
  return p;
};

const scenario = async (config, h) => {
  const { surface, width, theme, phone } = config;
  const tag = `watch-${phone ? 'phone' : surface === 'page' ? 'page' : 'rail'}-${width}-${theme}`;
  console.log(tag);
  const full = surface === 'page';
  const p = await open(h, config, tag);
  const check = (ok, what) => h.check(ok, `${tag}: ${what}`);
  const w = (code) => p.guest(`win.__w.${code}; return true`);
  const text = () => p.guest('return doc.querySelector(".dc-watch .dc-build-text").textContent');
  const live = () => p.guest('return doc.querySelector(".dc-watch .dc-build-live").textContent.trim()');
  const shown = () => p.guest('return [...doc.querySelectorAll(".dc-watch [data-watch-control]")].filter((n) => n.getClientRects().length > 0).map((n) => n.dataset.watchControl).join(" ")');
  const press = (name) => p.click(`.dc-watch [data-watch-control="${name}"]`);
  const focused = () => p.guest('return doc.activeElement?.closest("[data-watch-control]")?.dataset.watchControl ?? (doc.activeElement?.closest(".dc-wall") ? "wall" : doc.activeElement?.tagName)');
  const inside = async (what) => {
    const fits = await p.guest(`const s = doc.querySelector(".dc-stage").getBoundingClientRect(); const b = doc.querySelector(".dc-watch > .dc-build").getBoundingClientRect(); const outer = b.left >= s.left && b.right <= s.right; const kids = [...doc.querySelectorAll(".dc-watch [data-watch-control]")].filter((n) => n.getClientRects().length > 0).every((n) => { const r = n.getBoundingClientRect(); return r.left >= b.left && r.right <= b.right + 0.5 && r.top >= b.top && r.bottom <= b.bottom; }); return outer && kids && doc.documentElement.scrollWidth <= doc.documentElement.clientWidth`);
    check(fits, `${what}: the bar and its buttons fit`);
  };
  const boards = await p.guest('return [...doc.querySelectorAll(".dc-board")].map((n) => n.dataset.board)');

  check((await p.guest('return doc.querySelector(".dc-watch > .dc-build").dataset.phase')) === 'hidden', 'nothing shows while nothing happens');

  // the agent works, nothing to play
  await w('working()');
  await p.settle(300);
  check((await shown()) === 'more', `working: only the menu (${await shown()})`);
  // The short bar says its short words.
  check((await live()) === (full ? 'The agent is working' : 'Agent is working'), `working is said ("${await live()}")`);
  await inside('working');
  await p.shot(`${tag}-1-working`);

  // a save plays
  const five = step('screen', 'Checkout', boards[1]);
  await w(`bar.saved([${JSON.stringify(step('section', null, 'x', { words: { key: 'section', name: null, count: 2 } }))}, ${JSON.stringify(step('note', null, 'y', { words: { key: 'note', name: null, count: 8 } }))}])`);
  await w(`set({ phase: 'playing', step: ${JSON.stringify(five)}, at: 5, of: 10, waiting: 6, pass: 2, added: 24 })`);
  await w(`step(${JSON.stringify(step('screen', 'Home', boards[0]))}, 0)`);
  await w(`step(${JSON.stringify(five)}, 300)`);
  await p.settle(330);
  await w(`pointer.arrived([${JSON.stringify(boards[1])}])`);
  await p.settle(420);
  check((await text()) === (full ? 'Pass 2: Adding the Checkout screen' : 'Adding the Checkout screen'), `playing reads right ("${await text()}")`);
  check((await shown()) === (full ? 'pause speed skip stop' : 'pause more'), `playing has its controls (${await shown()})`);
  check((await live()) === 'The agent added 2 sections and 8 notes.', `one sentence for the save ("${await live()}")`);
  await inside('playing');
  await p.shot(`${tag}-2-playing`);
  const wide = await p.guest('return doc.querySelector(".dc-watch > .dc-build").offsetWidth');
  await w(`set({ step: ${JSON.stringify(step('note', null, boards[0]))}, at: 6 })`);
  check((await p.guest('return doc.querySelector(".dc-watch > .dc-build").offsetWidth')) === wide, 'the bar keeps its width from step to step');
  check((await live()) === 'The agent added 2 sections and 8 notes.', 'a step is not read out');
  check(await p.guest('const t = doc.querySelector(".dc-watch .dc-build-text"); return t.scrollWidth <= t.clientWidth'), 'short words are whole');

  // a long, hostile name: the count goes first, then the words are cut
  await w(`set({ step: ${JSON.stringify(step('screen', `Sign \u202Eup ${'and choose a plan '.repeat(8)}`, boards[0]))} })`);
  await p.settle(100);
  await inside('a long name');
  check(!/[\u202A-\u202E]/.test(await text()), 'no bidi control in the words');
  await p.shot(`${tag}-3-long-name`);
  await w(`set({ step: ${JSON.stringify(five)}, at: 5 })`);

  // pause, and focus that follows the button it turns into
  await press('pause');
  await w('set({ waiting: 12 })');
  await p.settle(200);
  check((await text()) === (full ? 'Paused. 12 changes waiting' : 'Paused. 12 waiting'), `paused reads right ("${await text()}")`);
  check((await focused()) === 'play', `focus moves from Pause to Play (${await focused()})`);
  await inside('paused');
  await p.shot(`${tag}-4-paused`);
  await press('play');
  check((await focused()) === 'pause', `and back (${await focused()})`);

  // speed
  if (full) await p.click('.dc-watch-speed button', { text: '2×' });
  else {
    await press('more');
    await p.settle(250);
    await p.shot(`${tag}-5-menu`);
    await p.click('.dc-popup [role="menuitem"]', { text: 'Play at 2×' });
  }
  check((await p.guest('return win.__w.calls.at(-1)')) === 'speed 2', '2× reaches the player');

  // what needs the user wins over the playback, which goes on behind
  for (const [name, over, words, controls] of [
    ['question', { activity: 'waiting-question', turnSeen: true }, full ? 'The agent is asking you something in the chat' : 'Agent has a question', 'open-chat'],
    ['permission', { activity: 'waiting-permission', turnSeen: true }, full ? 'The agent needs your OK in the chat' : 'Agent needs your OK', 'open-chat'],
    ['failed', { activity: 'idle', turnSeen: true, outcome: 'failed' }, full ? 'The agent stopped with an error' : 'Agent stopped', 'open-chat dismiss'],
    ['offline', { feedDownSince: 1, visible: true }, full ? 'Reconnecting to the local service' : 'Reconnecting', ''],
  ]) {
    await w(`agent(${JSON.stringify(over)})`);
    await p.settle(150);
    check((await text()) === words && (await shown()) === controls, `${name} wins ("${await text()}", ${await shown()})`);
    await inside(name);
    if (name === 'question' || name === 'failed') await p.shot(`${tag}-6-${name}`);
  }
  await w('working()');
  check((await text()).endsWith('Adding the Checkout screen'), 'the playback is still there after');

  // skip, while the agent still works: focus goes on to a control that is there
  if (full) await press('skip');
  else {
    await press('more');
    await p.click('.dc-popup [role="menuitem"]', { text: 'Skip to end' });
  }
  check((await focused()) === 'more', `focus after Skip is on the menu (${await focused()})`);

  // the turn ends
  await w(`set({ phase: 'playing', step: ${JSON.stringify(five)}, turn: 'ended', at: 10 })`);
  await w('agent({ activity: "idle", turnSeen: true })');
  await w("set({ phase: 'idle', step: null, canReplay: true })");
  await p.settle(200);
  check((await text()) === 'Finished. 24 items added' && (await shown()) === 'again', `finished ("${await text()}", ${await shown()})`);
  check((await live()) === 'The agent has finished. 24 items added.', `the end is said once ("${await live()}")`);
  await inside('finished');
  await p.shot(`${tag}-7-finished`);
  if (full && theme === 'dark') {
    await p.guest('doc.activeElement.blur(); return true');
    await p.hover('.dc-watch [data-watch-control="again"]');
    await h.sleep(8600);
    check((await text()).startsWith('Finished'), 'finished stays while hovered');
    await p.move(700, 700);
    await p.waitFor('return doc.querySelector(".dc-watch > .dc-build").dataset.phase === "hidden"', 'finished to go', 9500);
  }

  // stop watching, from the working strip
  await w('working()');
  await w("set({ phase: 'playing', turn: 'started', at: 5 })");
  if (full) await press('stop');
  else {
    await press('more');
    await p.click('.dc-popup [role="menuitem"]', { text: 'Stop watching' });
  }
  await p.settle(200);
  check((await text()) === (full ? 'Watching is off. New work just appears.' : 'Watching is off'), `just turned off ("${await text()}")`);
  check((await shown()) === 'turn-on' && (await focused()) === 'turn-on', `focus is on turning it on again (${await focused()})`);
  check(await p.guest('return win.__w.calls.includes("skip")'), 'what was left to play is shown');
  check((await p.host('JSON.stringify(window.__host.storageGet("watch"))')) === '{"on":false,"speed":2}', 'the choice is saved');
  await inside('off');
  await p.shot(`${tag}-8-just-off`);
  await p.waitFor('return !!doc.querySelector(".dc-watch [data-watch-control=watch]:not([hidden])")', 'the strip with Watch', 8000);
  check((await focused()) === 'watch', `focus is on Watch (${await focused()})`);
  await inside('watching off');
  await p.shot(`${tag}-9-off`);
  if (phone) check(await p.guest('return [...doc.querySelectorAll(".dc-watch button")].filter((n) => n.getClientRects().length > 0).every((n) => n.offsetWidth >= 44 && n.offsetHeight >= 44)'), 'a finger has 44 px');
  await press('watch');
  check((await shown()) === 'more', `Watch turns it on again (${await shown()})`);

  // the agent is somewhere else: no camera move, a button at that edge
  await p.guest(`const real = doc.querySelector('.dc-board[data-board="${boards[0]}"]'); const el = real.cloneNode(false); el.dataset.board = 'far'; el.style.transform = 'translate(9000px, 100px)'; el.style.left = '9000px'; real.after(el); return true`);
  await w(`step(${JSON.stringify(step('note', null, 'far'))}, 0)`);
  await p.settle(300);
  const edge = await p.guest('const e = doc.querySelector(".dc-agent-edge"); const s = doc.querySelector(".dc-stage").getBoundingClientRect(); const r = e.getBoundingClientRect(); return { shown: !e.hidden, side: e.dataset.side, fits: r.left >= s.left && r.right <= s.right && r.top >= s.top && r.bottom <= s.bottom, words: e.textContent }');
  check(edge.shown && edge.side === 'right' && edge.fits && edge.words === 'Agent is over here', `the edge button (${JSON.stringify(edge)})`);
  check(await p.guest('const probe = doc.createElement("i"); probe.style.color = "var(--oc-primary-fg)"; doc.querySelector(".dc-agent-layer").append(probe); const want = getComputedStyle(probe).color; probe.remove(); return getComputedStyle(doc.querySelector(".dc-agent-edge")).color === want'), 'its words are in the colour made for the accent');
  await p.shot(`${tag}-10-over-here`);
  await p.click('.dc-agent-edge');
  check((await p.guest('return win.__w.went.length')) === 1, 'the edge button takes you there');
  await p.close();
};

/** Reduced motion and forced colours, and Settings on both surfaces. */
const calm = async (h) => {
  const tag = 'watch-calm';
  console.log(tag);
  const p = await open(h, { surface: 'page', width: 1400, theme: 'dark' }, tag);
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const boards = await p.guest('return [...doc.querySelectorAll(".dc-board")].map((n) => n.dataset.board)');
  const first = step('screen', 'Home', boards[0]);
  const second = step('screen', 'Checkout', boards[1]);
  await p.guest(`win.__w.working(); win.__w.set({ phase: 'playing', step: ${JSON.stringify(second)}, at: 2, of: 4, pass: 1 }); win.__w.step(${JSON.stringify(first)}, 0); win.__w.step(${JSON.stringify(second)}, 2000); win.__w.pointer.arrived([${JSON.stringify(boards[1])}]); return true`);
  h.check(await p.guest('return doc.querySelector(".dc-agent-mover").getAnimations().length === 0'), `${tag}: the pointer jumps`);
  h.check(await p.guest('const r = doc.querySelector(".dc-agent-ring"); return r.getAnimations().length === 0 && getComputedStyle(r).opacity === "1"'), `${tag}: the ring stands still`);
  await h.sleep(1800);
  h.check(await p.guest('return doc.querySelectorAll(".dc-agent-ring").length === 0'), `${tag}: and goes after 1.6 s`);
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
  await p.guest(`win.__w.step(${JSON.stringify(first)}, 0); win.__w.pointer.arrived([${JSON.stringify(boards[0])}]); return true`);
  await p.settle(500);
  h.check(await p.guest('return getComputedStyle(doc.querySelector(".dc-agent-ring")).outlineStyle === "solid"'), `${tag}: forced colours keep the ring`);
  await p.shot(`${tag}-forced`);
  await p.close();
};

const settings = async (h, { surface, width, theme }) => {
  const tag = `watch-settings-${width}-${theme}`;
  console.log(tag);
  const p = await h.openPage({ width, height: 900, surface, theme, label: tag, storage: { watch: { on: false, speed: 2 } } });
  await h.listReady(p);
  await p.click('.dc-iconbtn[aria-label="Settings"], button[aria-label="Settings"]');
  const checked = () => p.guest('return doc.querySelector("[data-watch-setting] [role=switch]")?.getAttribute("aria-checked")');
  await p.waitFor('return doc.querySelector("[data-watch-setting] [role=switch]")?.getAttribute("aria-checked") === "false"', 'the saved choice');
  h.check(true, `${tag}: the choice survives a reload`);
  await p.click('[data-watch-setting] [role="switch"]');
  h.check((await checked()) === 'true', `${tag}: the switch turns on`);
  h.check((await p.host('JSON.stringify(window.__host.storageGet("watch"))')) === '{"on":true,"speed":2}', `${tag}: and is saved, with the speed kept`);
  await p.settle(200);
  await p.shot(tag);
  await p.close();
};

export const run = async (h) => {
  for (const config of process.env.DC_WATCH_ALL ? ALL : CONFIGS) await scenario(config, h);
  await calm(h);
  await settings(h, { surface: 'page', width: 1400, theme: 'dark' });
  await settings(h, { surface: 'panel', width: 320, theme: 'light' });
};
