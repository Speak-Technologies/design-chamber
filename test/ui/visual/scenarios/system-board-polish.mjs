// Visual scenario for the design systems board polish (KI-42 and KI-43): rail 320 and 480 and page 1400, dark and light.
// A click on a card in the board's Screens row opens that screen in the Screens view (the rail shows the one screen, the page
// fits the wall to it), and a send into a busy chat leaves the comments open with a Mark sent action until the user presses it.
// DC_SYSPOLISH_ONLY=<tag regex> limits the variants. (KI-35 and KI-36 are the board's generated markup: generator tests.)

const FAKE = 'window.frames[0].__dcFake';
const surfaceName = (surface) => (surface === 'panel' ? 'rail' : 'page');
const text = (p, selector) => p.guest(`return (doc.querySelector(${JSON.stringify(selector)})?.textContent ?? '').replace(/\\s+/g, ' ').trim()`);
const noOverflow = (p) => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
const current = async (p, id) => JSON.parse(await p.host(`JSON.stringify(${FAKE}.systemComments.current(${JSON.stringify(id)}))`));

const evaluateIn = (url, expression) =>
  new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.onerror = () => reject(new Error('probe socket failed'));
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id !== 1) return;
      socket.close();
      resolve(message.result?.result?.value);
    };
  });

/** Where an entry is inside the board frame (frame pixels), scrolled into view first; read through the frame's own target. */
const entryInFrame = async (h, entry) => {
  const targets = await (await fetch(`http://127.0.0.1:${h.debugPort}/json/list`)).json();
  const expression = `(() => { const n = document.querySelector('[data-dc-entry="${entry}"]'); if (!n) return null; n.scrollIntoView({ block: 'center' }); const r = n.getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 40), y: r.top + Math.min(r.height / 2, 20) }; })()`;
  for (const target of targets.filter((candidate) => candidate.type === 'iframe' && candidate.webSocketDebuggerUrl)) {
    const found = await evaluateIn(target.webSocketDebuggerUrl, expression).catch(() => null);
    if (found) return found;
  }
  return null;
};

const clickEntry = async (h, p, entry) => {
  await entryInFrame(h, entry);
  await p.settle(300);
  const at = await entryInFrame(h, entry);
  if (at === null) return false;
  const frame = await p.rect('.dc-sys-board iframe');
  await p.clickAt(frame.x + at.x, frame.y + at.y);
  return true;
};

const openSystem = async (h, p, surface, id, tag) => {
  if (surface === 'panel') await p.click('.dc-rail-head .dc-iconbtn[aria-label="Design systems"]');
  else await p.click('.dc-library-bar .oc-sdk-btn', { text: 'Design systems' });
  await h.checkSoon(() => p.guest('return doc.querySelectorAll(".dc-sys[data-id]").length >= 5'), `${tag}: the list is up`);
  await p.click(`.dc-sys[data-id="${id}"] .dc-sys-main`);
  await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-syspg[data-state=\\"ready\\"]")'), `${tag}: the system page loads`);
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-sys-board")?.dataset.state === "ready"'), `${tag}: the board is drawn`);
  await p.settle(500);
};

const flow = async (h, surface, width, theme) => {
  const tag = `syspolish-${surfaceName(surface)}-${width}-${theme}`;
  const p = await h.openPage({ width, height: surface === 'panel' ? 900 : 860, surface, theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  // Harbor's chat is the selected one and it is working, so a send goes to its message box (set before the page reads Harbor).
  await p.host(`${FAKE}.systems.setSession('harbor', 'ses_polish')`);
  await p.host('window.__host.setSession("ses_polish")');
  await p.settle(300);
  await p.host('window.__host.setBusy(true)');
  await openSystem(h, p, surface, 'harbor', tag);

  // ---- KI-42: a card in the Screens row opens its screen in the Screens view
  h.check(await p.guest('return doc.querySelector(".dc-syspg")?.dataset.stageView === "board"'), `${tag}: the stage starts on the board`);
  h.check(await clickEntry(h, p, 'screen:checkout'), `${tag}: the Checkout card is on the board`);
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-syspg")?.dataset.stageView === "screens"'), `${tag}: a click on a screen card switches to the Screens view`);
  if (surface === 'panel') {
    await h.checkSoon(async () => (await p.guest('return doc.querySelector(".dc-sysscr")?.dataset.view')) === 'wall' && (await text(p, '.dc-sysscr-count')) !== '' , `${tag}: the rail opens that screen on its own`);
  }
  await p.settle(600);
  h.check(await noOverflow(p), `${tag}: nothing scrolls sideways on the Screens view`);
  await p.shot(`${tag}-1-screen-opened`);

  // ---- KI-43: a busy chat gets the text in its message box and the comments stay open
  await p.click('.dc-syspg-view', { text: 'Board' });
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-syspg")?.dataset.stageView === "board"'), `${tag}: back on the board`);
  await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-bc-foot [data-focus-key=\\"send-all\\"]:not(:disabled)")'), `${tag}: Send comments is ready`);
  const open = (await current(p, 'harbor')).filter((entry) => entry.status === 'open').map((entry) => entry.id);
  h.check(open.length > 0, `${tag}: harbor has open comments to send`);
  await p.click('.dc-bc-foot [data-focus-key="send-all"]');
  await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-bc-waiting")'), `${tag}: the notice above Send comments says where the text is`);
  h.check((await text(p, '.dc-bc-waiting')).startsWith('Added to the chat’s message box. Send it there, then mark these sent.'), `${tag}: the notice reads as asked (${await text(p, '.dc-bc-waiting')})`);
  h.check(JSON.parse(await p.host('JSON.stringify(window.__host.composes.length)')) === 1, `${tag}: the text went to the message box once`);
  h.check((await current(p, 'harbor')).filter((entry) => entry.status === 'open').length === open.length, `${tag}: every comment is still open`);
  h.check((await p.host('JSON.stringify(window.__host.toasts.map((t) => t.message))')).includes('Added to the chat’s message box'), `${tag}: the toast says the same`);
  h.check(await noOverflow(p), `${tag}: nothing scrolls sideways with the notice up`);
  await p.shot(`${tag}-2-in-message-box`);
  await p.click('.dc-bc-waiting .oc-sdk-btn');
  await h.checkSoon(async () => (await current(p, 'harbor')).filter((entry) => open.includes(entry.id)).every((entry) => entry.status === 'sent'), `${tag}: Mark sent reads them Sent`);
  await h.checkSoon(() => p.guest('return !doc.querySelector(".dc-bc-waiting")'), `${tag}: the notice goes once they are marked`);
  await p.shot(`${tag}-3-marked`);
  await p.close();
};

export const run = async (h) => {
  const only = process.env.DC_SYSPOLISH_ONLY ? new RegExp(process.env.DC_SYSPOLISH_ONLY) : null;
  for (const theme of ['dark', 'light']) {
    for (const [surface, width] of [['panel', 320], ['panel', 480], ['page', 1400]]) {
      if (only && !only.test(`${surfaceName(surface)}-${width}-${theme}`)) continue;
      await flow(h, surface, width, theme);
    }
  }
};
