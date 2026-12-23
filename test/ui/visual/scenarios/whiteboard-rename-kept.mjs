// Visual scenario: renaming a board page while the agent edits the board. The Pages panel (phone, rail 320, full
// page) and the tab strip: the field keeps its text, caret and focus through the agent's other changes and nothing
// half typed reaches the file; the agent renaming that same page closes the field and its name stays.
export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const WB = 'window.frames[0].__dcFake.whiteboards';
  const SIZES = [
    ['phone', { ...PHONE, surface: 'page', theme: 'dark' }],
    ['rail 320', { width: 320, height: 780, surface: 'panel', theme: 'light' }],
    ['page', { width: 1400, height: 900, surface: 'page', theme: 'dark' }],
  ];
  const CHANGES = [
    ['a sticky added', `b.pages[0].items.push({ id: 'n_agent', type: 'sticky', x: 900, y: 600, w: 200, h: 200, color: 'pink', text: 'Agent note' })`],
    ['a page added', `b.pages.push({ id: 'p_agent', title: 'Agent page', items: [] })`],
    ['another page renamed', `b.pages[1].title = 'Agent renamed the other'`],
  ];
  const agent = async (p, code) => {
    // In a function of its own: a second `const` of the same name in one window is an error.
    check((await p.host(`(() => { const b = ${WB}.board('pages-board'); ${code}; ${WB}.agentWrite('pages-board', JSON.stringify(b)); return true; })()`)) === true, 'the agent wrote the board');
  };
  const title = (p) => p.host(`${WB}.board('pages-board').pages[0].title`);

  const boardNow = (p) => p.guest('return JSON.stringify(win.__dcBoardEditor.doc.state().board)');

  const openBoard = async (label, size) => {
    const p = await openPage({ ...size, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' } });
    await p.host(`${WB}.seed(); ${WB}.seedOrganise(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"pages-board\\"]")', 'boards', 30000);
    await p.click('[data-slug="pages-board"] button');
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', 'board', 30000);
    await sleep(800);
    return p;
  };
  const fromPanel = async (p) => {
    await p.click('.dc-pg-trigger');
    await sleep(600);
    await p.click('.dc-pg-row .dc-pg-more');
    await sleep(400);
    await p.click('.dc-popup [role=menuitem], .dc-sheet [role=menuitem]', { text: 'Rename' });
    await sleep(600);
  };
  const fromStrip = async (p) => {
    await p.guest('doc.querySelector(".dc-wb-tab-wrap[data-selected=true] .dc-wb-tab").focus(); return true');
    await p.key('F2', { focus: '.dc-wb-tab-wrap[data-selected=true] .dc-wb-tab' });
    await sleep(300);
  };
  const typeName = async (p, field, words) => {
    await p.guest(`const i = doc.querySelector(${JSON.stringify(field)}); i.focus(); i.select(); return true`);
    await p.send('Input.insertText', { text: words });
    await p.guest(`doc.querySelector(${JSON.stringify(field)}).setSelectionRange(2, 2); return true`);
    await sleep(300);
  };
  const state = (p, field) => p.guest(`const e = doc.querySelector(${JSON.stringify(field)}); return e ? { value: e.value, caret: e.selectionStart, focus: doc.activeElement === e } : null`);

  const walk = async (tag, size, open, field) => {
    const p = await openBoard(tag, size);
    const first = await title(p);
    await open(p);
    await typeName(p, field, 'Stage two');
    for (const [what, code] of CHANGES) {
      const before = await boardNow(p);
      await agent(p, code);
      await sleep(1600);
      check((await boardNow(p)) !== before, `${tag}: ${what} by the agent is on the open board`);
      const now = await state(p, field);
      check(now?.value === 'Stage two' && now.caret === 2 && now.focus === true, `${tag}: ${what} by the agent, and the field keeps its text, caret and focus (${JSON.stringify(now)})`);
      check((await title(p)) === first, `${tag}: ${what} by the agent, and nothing half typed is saved`);
    }
    await p.shot(`rename-kept-${tag.replaceAll(' ', '-')}`);
    // The agent renames the page being renamed: the field goes and the agent's name stands.
    await agent(p, `b.pages[0].title = 'Agent name'`);
    await p.waitFor(`return !doc.querySelector(${JSON.stringify(field)})`, `${tag}: the field closes on the agent's rename`);
    await sleep(1200);
    check((await title(p)) === 'Agent name', `${tag}: the agent's name stays in the file`);
    check((await p.guest('return doc.activeElement !== doc.body')) === true, `${tag}: and the focus is not lost`);
    // The field still works afterwards, and Enter saves what was typed.
    await p.key('F2', { focus: tag.startsWith('strip') ? '.dc-wb-tab-wrap[data-selected=true] .dc-wb-tab' : '.dc-pg-item[tabindex="0"]' });
    await sleep(400);
    await typeName(p, field, 'My name');
    await agent(p, `b.pages[0].items.push({ id: 'n_agent_2', type: 'sticky', x: 1200, y: 600, w: 200, h: 200, color: 'blue', text: 'Again' })`);
    await sleep(1600);
    await p.key('Enter', { focus: field });
    await checkSoon(async () => (await title(p)) === 'My name', `${tag}: Enter saves the typed name`);
    await p.close();
  };

  for (const [tag, size] of SIZES) await walk(`panel ${tag}`, size, fromPanel, '.dc-pg-rename');
  await walk('strip page', SIZES[2][1], fromStrip, '.dc-wb-tab-input');
};
