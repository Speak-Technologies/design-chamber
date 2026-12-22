// Visual scenario: words being typed on a whiteboard when the user leaves. The real board editor over the fake board
// routes; the mock host's storage outlives the frame, as the real host's does. For every field that takes words (sticky,
// new text, shape, connector label, mind map topic, table cell, page name in the strip and in the Pages panel,
// checklist, comment). Walks:
//   gone    the frame is taken out of the page while the field has the focus (the tab closed, the project changed, the
//           app reloaded or quit): no blur, and nothing the frame sends from then on arrives. The board opened again has
//           the words, and they are saved
//   click   a real click elsewhere in OpenChamber, then the frame is gone at once
//   switch  the host opens another item with the focus still in the field (no press, no blur): the words are on the board
//   cancel  Escape in a cell and in a page name in the strip: the words given up do not come back
//   emptied the frame goes away while a field is empty (cleared to type it again): the words that were there stay
//   rewritten   the agent changes the same thing while its field is open. Nothing typed: the agent's version stays,
//           whether the frame goes away or the field just closes. Something typed, frame gone: the agent's version
//           stays and the words are listed with Use mine
// WB_LEAVING=<part> runs one part (development only).

const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';

const BOARD = JSON.stringify({
  schema: 'design-chamber/board@1',
  pages: [
    {
      id: 'p_one',
      title: 'Workshop',
      items: [
        { id: 'st', type: 'sticky', x: 0, y: 0, w: 200, h: 200, text: 'Old sticky', color: 'yellow' },
        { id: 'sh', type: 'shape', shape: 'rect', x: 260, y: 0, w: 200, h: 110, text: 'Old shape', color: 'blue' },
        { id: 'sh2', type: 'shape', shape: 'rect', x: 640, y: 0, w: 200, h: 110, text: 'Next', color: 'blue' },
        { id: 'cn', type: 'connector', from: { item: 'sh' }, to: { item: 'sh2' }, label: 'Old label', heads: { end: 'arrow' } },
        { id: 'tb', type: 'table', x: 0, y: 260, w: 360, h: 120, header: { row: true }, rows: [['Region', 'Q1', 'Q2'], ['North', 120, 140], ['South', 90, 95]] },
        { id: 'mm', type: 'mindmap', x: 0, y: 520, layout: 'right', root: { id: 't_root', text: 'Old topic', children: [{ id: 't_a', text: 'Price' }] } },
        { id: 'w_list', type: 'widget', widget: 'checklist', x: 420, y: 260, w: 300, title: 'Before Friday', tasks: [{ text: 'Book the room' }, { text: 'Send the invites' }] },
        { id: 'sec', type: 'section', x: 780, y: 260, w: 300, h: 200, title: 'Old section' },
      ],
    },
    { id: 'p_two', title: 'Later', items: [] },
  ],
});

export const run = async ({ openPage, check, checkSoon, sleep }) => {
  const only = process.env.WB_LEAVING ?? '';
  const part = (name) => only === '' || only === name;

  const seed = async (p, text = BOARD) => {
    await p.host(`${ITEM}.seed(); ${ITEM}.agentWrite('blank-board', ${JSON.stringify(text)}); true`);
    // A frame opened again goes back to the board by itself; the first one is opened from its tile.
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") || !!doc.querySelector("[data-slug=\\"blank-board\\"]")', 'the board in the library');
    await sleep(300);
    if (!(await p.guest('return !!doc.querySelector(".dc-wb-chrome")'))) await p.click('[data-slug="blank-board"] button');
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', 'the board to load');
    await sleep(400);
    await p.guest(`const v = ${ED}.view; v.setCamera({ x: 60, y: 90, scale: 0.9 }); return true`);
    await sleep(200);
  };
  const open = async (label) => {
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' } });
    await seed(p);
    return p;
  };
  const press = async (p, key) => {
    const codes = { Enter: 13, Escape: 27, F2: 113 };
    await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: key, windowsVirtualKeyCode: codes[key] });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: codes[key] });
    await sleep(150);
  };
  const point = (p, x, y) => p.guest(`const v = ${ED}.view; const s = v.toScreen({ x: ${x}, y: ${y} }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
  const edit = (id) => (p) => p.guest(`${ED}.tools.edit('${id}', 'all'); return true`);
  const cell = async (p) => {
    await p.guest(`${ED}.view.setSelection(['tb']); return true`);
    await p.key('Enter', { focus: '.dc-wb-surface' });
    await sleep(200);
    await press(p, 'F2');
  };
  const strip = async (p) => {
    await p.guest('doc.querySelector(".dc-wb-tab-wrap[data-page=p_one] .dc-wb-tab").focus(); return true');
    await press(p, 'F2');
  };

  const item = (file, id) => file.pages[0].items.find((i) => i.id === id);
  /** `agent`: the agent changes the same thing. `closes`: its change closes the field at once. `field`: what holds the focus once `open` ran. `at`: where the words are in the board. */
  const FIELDS = [
    { name: 'sticky text', open: edit('st'), field: '.dc-wb-editor-input', at: "items.find((i) => i.id === 'st').text", agent: (f) => (item(f, 'st').text = 'Agent words') },
    {
      name: 'new text',
      open: async (p) => {
        await p.guest(`${ED}.tools.setTool('text'); return true`);
        const at = await point(p, 900, 300);
        await p.clickAt(at.x, at.y);
        await sleep(200);
      },
      field: '.dc-wb-editor-input',
      at: "items.find((i) => i.type === 'text')?.text",
    },
    { name: 'shape text', open: edit('sh'), field: '.dc-wb-editor-input', at: "items.find((i) => i.id === 'sh').text", agent: (f) => (item(f, 'sh').text = 'Agent words') },
    { name: 'connector label', open: edit('cn'), field: '.dc-wb-editor-input', at: "items.find((i) => i.id === 'cn').label", agent: (f) => (item(f, 'cn').label = 'Agent words') },
    { name: 'section title', open: edit('sec'), field: '.dc-wb-editor-input', at: "items.find((i) => i.id === 'sec').title", agent: (f) => (item(f, 'sec').title = 'Agent words') },
    {
      name: 'mind map topic',
      open: async (p) => {
        await p.guest(`${ED}.view.setSelection(['mm']); ${ED}.tools.mindmap.setFocus({ map: 'mm', topic: 't_a' }); ${ED}.view.element.focus(); return true`);
        await press(p, 'F2');
        await p.guest('doc.querySelector(".dc-wb-editor-input")?.select(); return true');
      },
      field: '.dc-wb-editor-input',
      at: "items.find((i) => i.id === 'mm').root.children[0].text",
      agent: (f) => (item(f, 'mm').root.children[0].text = 'Agent words'),
    },
    { name: 'table cell', open: cell, field: '.dc-wb-cell-input', at: "items.find((i) => i.id === 'tb').rows[0][0]", drops: true, agent: (f) => (item(f, 'tb').rows[0][0] = 'Agent words') },
    { name: 'page name in the strip', open: strip, field: '.dc-wb-tab-input', at: null, drops: true, closes: true, agent: (f) => (f.pages[0].title = 'Agent words') },
    {
      name: 'page name in the Pages panel',
      open: async (p) => {
        await p.click('.dc-wb-pages-btn, .dc-pg-trigger, button[aria-label^="Pages"]');
        await p.waitFor('return !!doc.querySelector(".dc-pg-tree .dc-pg-item")', 'the Pages panel');
        await p.guest('doc.querySelector(".dc-pg-item[data-id=p_one]").focus(); return true');
        await press(p, 'F2');
      },
      field: '.dc-pg-rename',
      at: null,
      closes: true,
      agent: (f) => (f.pages[0].title = 'Agent words'),
    },
    {
      name: 'checklist item',
      open: async (p) => {
        await p.guest(`${ED}.view.setSelection(['w_list']); return true`);
        await p.click('[data-key="widget-list"]', { wait: 350 });
        await p.guest('const i = doc.querySelector(".dc-pop input[aria-label=\\"Item 2\\"]"); i.focus(); i.select(); return true');
      },
      field: '.dc-pop input[aria-label="Item 2"]',
      at: "items.find((i) => i.id === 'w_list').tasks[1].text",
      agent: (f) => {
        const list = item(f, 'w_list');
        list.tasks = [{ text: 'Book the room', done: true }, { text: 'Agent words' }, { text: 'Order lunch' }];
      },
    },
  ];
  const flat = (value) => (typeof value === 'string' ? value : Array.isArray(value) ? value.map((run) => (typeof run === 'string' ? run : (run?.t ?? run?.text ?? ''))).join('') : JSON.stringify(value ?? null));
  const read = (board, field) => (board === null || board === undefined ? null : field.at === null ? board.pages[0].title : flat(new Function('items', `return ${field.at}`)(board.pages[0].items)));
  const onBoard = async (p, field) => read(await p.guest(`return JSON.parse(JSON.stringify(${ED}?.doc.state().board ?? null))`), field);
  const inFile = async (p, field) => read(await p.host(`${ITEM}.board('blank-board')`), field);
  const WORDS = 'Typed just before leaving';

  const typeIn = async (p, field) => {
    await field.open(p);
    const ready = await p.guest(`const f = doc.querySelector(${JSON.stringify(field.field)}); if (!f || doc.activeElement !== f) return false; f.select(); return true`);
    check(ready === true, `${field.name}: the field is open and has the focus`);
    await p.send('Input.insertText', { text: WORDS });
  };
  const again = async (p, text = BOARD) => {
    await p.host('window.__host.mountFrame(); true');
    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app again');
    await seed(p, text);
  };

  if (part('gone')) {
    for (const field of FIELDS) {
      const p = await open(`leaving gone ${field.name}`);
      await typeIn(p, field);
      await sleep(700);
      check((await inFile(p, field)) !== WORDS, `${field.name}: not on the board while it is being typed`);
      await p.host('window.__host.removeFrame(); true');
      await sleep(200);
      await again(p);
      check((await onBoard(p, field)) === WORDS, `${field.name}: the frame went away and the board has the words when it opens again`);
      await checkSoon(async () => (await inFile(p, field)) === WORDS, `${field.name}: and they are saved`);
      await p.close();
    }
  }

  if (part('click')) {
    for (const field of FIELDS) {
      const p = await open(`leaving click ${field.name}`);
      await p.host(`document.body.insertAdjacentHTML('beforeend', '<button id="out" style="position:fixed;right:0;top:0;width:60px;height:30px;z-index:99">Chat</button>'); true`);
      await typeIn(p, field);
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 1370, y: 15, button: 'left', buttons: 1, clickCount: 1 });
      await sleep(80);
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 1370, y: 15, button: 'left', buttons: 0, clickCount: 1 });
      check((await p.host('document.activeElement.id')) === 'out', `${field.name}: the click took the focus out of the frame`);
      await p.host('window.__host.removeFrame(); true');
      await again(p);
      check((await onBoard(p, field)) === WORDS, `${field.name}: a click elsewhere, then the frame gone: the words are kept`);
      await p.close();
    }
  }

  if (part('switch')) {
    for (const field of FIELDS) {
      const p = await open(`leaving switch ${field.name}`);
      await typeIn(p, field);
      await p.guest('[...doc.querySelectorAll(".dc-wb-bar button")].find((b) => b.textContent.trim() === "Library").click(); return true');
      await checkSoon(async () => (await inFile(p, field)) === WORDS, `${field.name}: left with the focus still in the field, and the words are saved`);
      await p.close();
    }
  }

  if (part('cancel')) {
    for (const field of FIELDS.filter((one) => one.drops)) {
      const p = await open(`leaving cancel ${field.name}`);
      await typeIn(p, field);
      await sleep(700);
      await press(p, 'Escape');
      await sleep(700);
      await p.host('window.__host.removeFrame(); true');
      await again(p);
      check((await onBoard(p, field)) !== WORDS, `${field.name}: words given up with Escape do not come back`);
      check((await p.host('window.__host.storageKeys().filter((k) => k.startsWith("board-draft:")).length')) === 0, `${field.name}: and nothing is left in storage`);
      await p.close();
    }
  }

  if (part('rewritten')) {
    for (const field of FIELDS.filter((one) => one.agent !== undefined)) {
      const file = JSON.parse(BOARD);
      field.agent(file);
      const theirs = JSON.stringify(file);
      const change = async (p) => {
        await p.host(`${ITEM}.agentWrite('blank-board', ${JSON.stringify(theirs)}); true`);
        await checkSoon(async () => (await onBoard(p, field)) === 'Agent words' || field.closes === true, `${field.name}: the agent's change is on the open board`);
        await sleep(200);
      };
      const whole = async (p) => JSON.stringify(await p.guest(`return JSON.parse(JSON.stringify(${ED}.doc.state().board))`));
      const drafts = (p) => p.host('window.__host.storageKeys().filter((k) => k.startsWith("board-draft:")).length');
      // Nothing typed, one arrow key, frame gone.
      let p = await open(`leaving rewritten ${field.name}`);
      await field.open(p);
      await change(p);
      await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
      await sleep(700);
      check((await drafts(p)) === 0, `${field.name}: nothing typed, nothing in the draft`);
      await p.host('window.__host.removeFrame(); true');
      await again(p, theirs);
      check((await whole(p)) === theirs, `${field.name}: nothing typed when the frame went away, and the agent's version stays`);
      await p.close();
      // Nothing typed, and the field closes because the user leaves.
      p = await open(`leaving rewritten close ${field.name}`);
      await field.open(p);
      await change(p);
      await p.guest('doc.activeElement?.blur(); return true');
      if (field.name === 'checklist item') await p.click('.dc-pop-foot button', { text: 'Done' });
      await sleep(1500);
      check(JSON.stringify(await p.host(`${ITEM}.board('blank-board')`)) === theirs, `${field.name}: nothing typed when the field closed, and the agent's version stays`);
      await p.close();
      if (field.closes === true) continue;
      // Typed before and after the agent's change, frame gone.
      p = await open(`leaving rewritten typed ${field.name}`);
      await typeIn(p, field);
      await sleep(700);
      await change(p);
      await p.send('Input.insertText', { text: ' now' });
      await sleep(700);
      await p.host('window.__host.removeFrame(); true');
      await again(p, theirs);
      const got = await p.guest(`return JSON.parse(JSON.stringify({ board: ${ED}.doc.state().board, notices: ${ED}.doc.state().notices }))`);
      check(read(got.board, field) === 'Agent words', `${field.name}: typed into while the agent changed it, and the agent's version stays (${read(got.board, field)})`);
      if (field.name === 'checklist item') check(JSON.stringify(item(got.board, 'w_list').tasks) === JSON.stringify(item(file, 'w_list').tasks), `${field.name}: with the agent's own item and tick`);
      const notice = got.notices.find((one) => one.kind === 'agent-change' && one.clashes.length > 0);
      check(notice !== undefined, `${field.name}: and the words are listed`);
      if (notice !== undefined) {
        await p.guest(`return ${ED}.doc.useMine(${JSON.stringify(notice.id)}, null).ok`);
        check((await onBoard(p, field)) === `${WORDS} now`, `${field.name}: Use mine puts them on the board`);
      }
      await p.close();
    }
  }

  if (part('emptied')) {
    for (const field of FIELDS.filter((one) => ['sticky text', 'connector label', 'mind map topic', 'table cell'].includes(one.name))) {
      const p = await open(`leaving emptied ${field.name}`);
      const before = JSON.stringify(await p.host(`${ITEM}.board('blank-board')`));
      await typeIn(p, field);
      await sleep(700);
      await p.guest(`doc.querySelector(${JSON.stringify(field.field)}).select(); return true`);
      await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
      await sleep(700);
      check((await p.guest(`return doc.querySelector(${JSON.stringify(field.field)})?.value`)) === '', `${field.name}: the field is empty`);
      await p.host('window.__host.removeFrame(); true');
      await again(p);
      const after = JSON.stringify(await p.guest(`return JSON.parse(JSON.stringify(${ED}.doc.state().board))`));
      check(after === before, `${field.name}: emptied when the frame went away, and the words that were there stay`);
      await p.close();
    }
  }

  if (part('comment')) {
    const p = await open('leaving comment');
    const card = '.dc-wb-comments-card textarea';
    const compose = async () => {
      await p.guest(`${ED}.view.setSelection(['st']); ${ED}.tools.setTool('comment'); return true`);
      await p.key('Enter', { focus: '.dc-wb-surface' });
      await p.waitFor(`return !!doc.querySelector('${card}')`, 'the comment card');
      await sleep(200);
    };
    const words = () => p.guest(`return doc.querySelector('${card}')?.value ?? null`);
    await compose();
    await p.guest(`doc.querySelector('${card}').focus(); return true`);
    await p.send('Input.insertText', { text: WORDS });
    await sleep(700);
    await p.host('window.__host.removeFrame(); true');
    await again(p);
    await compose();
    check((await words()) === WORDS, 'comment: the frame went away and the same item’s card has the words again');
    // Cancel throws them away for good.
    await p.click('.dc-wb-comments-card button', { text: 'Cancel' });
    await sleep(700);
    await p.host('window.__host.removeFrame(); true');
    await again(p);
    await compose();
    check((await words()) === '', 'comment: words given up with Cancel do not come back');
    await p.close();
  }
};
