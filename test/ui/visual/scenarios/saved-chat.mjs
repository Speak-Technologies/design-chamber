// A message from an open item goes to the chat that item saved, even when the frame does not know the link at that
// moment. Unknown is never "no chat", which would start a new chat and link it over the saved one. The unknown here: the
// library list the frame holds lacks the open board or data page (a list read that caught its folder half written),
// and a design system that did not load. The service has the saved link all along.

const SAVED = 'ses_saved';
const FAKE = 'window.frames[0].__dcFake';
const EMPTY_LIST = { body: { root: '/home/you/Documents/Designs', designs: [], loose: { files: [], total: 0 }, artifacts: [] } };

export const run = async ({ openPage, check, checkSoon, listReady }) => {
  const open = (label, query = '') => openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label, query, storage: { 'library-view:page': 'tiles' } });

  /** Has the list read again with the open item missing from it, then lets the service answer in full once more. */
  const loseFromList = async (p, tag, change) => {
    await p.route('GET /designs', EMPTY_LIST);
    const before = await p.routeHits('GET /designs');
    await p.host(change);
    await checkSoon(async () => (await p.routeHits('GET /designs')) > before, `${tag}: the list is read without it`);
    await p.settle(400);
    await p.route('GET /designs', null);
  };

  const wentToSaved = async (p, tag) => {
    await checkSoon(() => p.host('window.__host.sessionsStarted.length + window.__host.sessionsOpened.length > 0'), `${tag}: the message goes somewhere`);
    check((await p.host('window.__host.sessionsStarted.length')) === 0, `${tag}: no new chat is started`);
    check(await p.host(`window.__host.sessionsOpened.includes("${SAVED}")`), `${tag}: the saved chat opens`);
  };

  const ask = async (p, words) => {
    await p.openAsk();
    await p.type('.dc-ask-input', words);
    await p.click('.dc-ask .oc-sdk-btn');
  };

  /** While the link is unknown the bar says nothing about a new chat. */
  const noPromise = async (p, tag) => {
    const line = await p.guest('return [...doc.querySelectorAll(".dc-ask")].map((n) => n.textContent).join(" | ")');
    console.log(`  bar: ${line}`);
    check(!/starts a new chat/i.test(line), `${tag}: the bar does not promise a new chat`);
  };

  const board = async (tag) => {
    const p = await open(tag, '&ship=whiteboard');
    await p.host(`${FAKE}.whiteboards.seed(); ${FAKE}.whiteboards.link('sprint-retro', '${SAVED}'); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"sprint-retro\\"]")', 'the board in the library');
    await p.click('[data-slug="sprint-retro"] button');
    await p.waitFor('return doc.querySelector(".dc-wb-chrome")?.getAttribute("aria-busy") === "false" && !!doc.querySelector(".dc-ask-input")', 'the board to load');
    await p.settle(400);
    await loseFromList(p, tag, `${FAKE}.whiteboards.agentWrite('sprint-retro', JSON.stringify(${FAKE}.whiteboards.board('sprint-retro'))); true`);
    return p;
  };

  {
    const tag = 'saved-chat-board-ask';
    console.log(tag);
    const p = await board(tag);
    await noPromise(p, tag);
    await ask(p, 'Group these notes');
    await wentToSaved(p, tag);
    await p.close();
  }
  {
    const tag = 'saved-chat-board-continue';
    console.log(tag);
    const p = await board(tag);
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Continue in chat' });
    await wentToSaved(p, tag);
    await p.close();
  }
  {
    const tag = 'saved-chat-data';
    console.log(tag);
    const p = await open(tag, '&ship=data');
    await p.host(`${FAKE}.data.seed(); ${FAKE}.data.link('store-performance', '${SAVED}'); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"store-performance\\"]")', 'the data page in the library');
    await p.click('[data-slug="store-performance"] button');
    await p.waitFor('return doc.querySelector(".dc-data-view")?.dataset.phase === "ready"', 'the data page to load');
    await p.host(`${FAKE}.data.breakJson('store-performance', true); true`);
    await p.waitFor('return !!doc.querySelector(".dc-data-problems:not([hidden]) .oc-sdk-btn")', 'the problem banner');
    await p.settle(400);
    await loseFromList(p, tag, `${FAKE}.data.agentWrite('store-performance', 'Store performance'); true`);
    await p.click('.dc-data-problems .oc-sdk-btn', { text: 'Ask the agent to fix it' });
    await wentToSaved(p, tag);
    await p.close();
  }
  {
    const tag = 'saved-chat-system';
    console.log(tag);
    const p = await open(tag);
    await listReady(p);
    await p.host(`${FAKE}.systems.setSession('tidepool', '${SAVED}'); true`);
    await p.click('.dc-library-bar .oc-sdk-btn', { text: 'Design systems' });
    await p.waitFor('return !!doc.querySelector("[data-id=tidepool]")', 'the systems list');
    await p.route('GET /systems/:id', { status: 500, body: { error: 'internal', message: 'The folder is being written.' } });
    await p.click('[data-id=tidepool] button');
    await p.waitFor('return doc.querySelector(".dc-syspg")?.dataset.state === "error"', 'the system that did not load');
    await noPromise(p, tag);
    await p.route('GET /systems/:id', null);
    await ask(p, 'Warm up the neutrals');
    await wentToSaved(p, tag);
    await p.close();
  }
};
