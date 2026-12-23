// Visual scenario for diagrams and outlines brought onto a whiteboard (W9's screen half), on the real editor:
//   menu    a pasted flowchart, outline and mind map open the menu at the pointer; each choice is one undo step
//   keep    Escape, a press elsewhere and Present keep the words; ordinary words and Ctrl+Shift+V open no menu
//   refused an unsupported diagram, a broken one and skipped styling lines say so; a read-only board takes nothing
//   files   a dropped .mmd goes straight on, a dropped .md asks
//   box     Insert, Diagram or outline: the way in by typing, pasting or opening a file (page, rail 320 and 480, phone)
// Light and dark. WB_DIAGRAM=<part> runs one part (development only).

const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';

const FLOW = 'flowchart TD\n  start([New order]) --> paid{Paid?}\n  paid -->|yes| pack[Pack the box]\n  paid -->|no| chase[Send a reminder]\n  chase --> paid';
const OUTLINE = '# Launch week\n- Write the docs\n  - Getting started\n  - Screenshots\n- Tell people\n# After\n- Read the feedback\n- Fix the top three';
const MIND = 'mindmap\n  root((Trip))\n    Flights\n      Outbound\n      Return\n    Rooms';

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.WB_DIAGRAM ?? '';
  const part = (name) => only === '' || only === name;

  const open = async (surface, width, height, theme, label, extra = {}) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' }, ...extra });
    await p.host(`${ITEM}.seed(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"blank-board\\"]")', 'the boards in the library');
    return p;
  };
  const openBoard = async (p, slug = 'blank-board') => {
    await p.click(`[data-slug="${slug}"] button`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-frame")', `the board editor for ${slug}`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', `${slug} to load`);
    await sleep(300);
  };
  const items = (p) => p.guest(`return JSON.parse(JSON.stringify(${ED}.view.page()?.items ?? []))`);
  const types = async (p) => (await items(p)).map((item) => item.type).sort().join(',');
  const count = async (p, type) => (await items(p)).filter((item) => item.type === type).length;
  const plain = (value) => (typeof value === 'string' ? value : (value?.blocks ?? []).map((b) => (b.runs ?? []).map((r) => r.t).join('')).join('\n'));
  const notices = (p) => p.guest('return [...doc.querySelectorAll(".dc-wb-notice")].map((n) => n.textContent).join(" | ")');
  const menu = (p) => p.guest('const m = doc.querySelector(".dc-popup[role=menu]"); return m ? { title: m.querySelector("[data-kind=title]")?.textContent ?? "", foot: m.querySelector("[data-kind=foot]")?.textContent ?? "", rows: [...m.querySelectorAll("[role=menuitem]")].map((n) => n.textContent), focused: doc.activeElement === m, box: (({ left, top, right, bottom }) => ({ left, top, right, bottom }))(m.getBoundingClientRect()), view: { w: win.innerWidth, h: win.innerHeight } } : null');
  const paste = (p, text) =>
    p.guest(`const dt = new DataTransfer(); dt.setData('text/plain', ${JSON.stringify(text)}); const el = doc.querySelector('.dc-wb-surface'); el.focus({ preventScroll: true }); const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }); el.dispatchEvent(e); return e.defaultPrevented`);
  const undo = async (p) => {
    await p.guest(`${ED}.doc.undo(); return true`);
    await sleep(200);
  };
  const clear = async (p) => {
    await p.guest(`const doc_ = ${ED}.doc; const page = ${ED}.view.page(); if (page.items.length) doc_.apply([...page.items].reverse().map((i) => ({ op: 'remove', id: i.id })), 'Delete'); ${ED}.view.setSelection([]); return true`);
    await sleep(200);
  };
  const press = async (p, x, y) => {
    for (const [type, buttons] of [['mouseMoved', 0], ['mousePressed', 1], ['mouseReleased', 0]]) await p.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 });
    await sleep(150);
  };
  const key = async (p, name, code = name) => {
    await p.key(name, { code });
    await sleep(150);
  };
  const fits = (m) => m !== null && m.box.left >= 0 && m.box.top >= 0 && m.box.right <= m.view.w + 1 && m.box.bottom <= m.view.h + 1;

  for (const theme of ['dark', 'light']) {
    if (part('menu')) {
      const tag = `page-1400-${theme}-wb-diagram-menu`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p);
      const box = await p.guest('const r = doc.querySelector(".dc-wb-surface").getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }');
      // Open board above the empty board's template strip (over the strip the pointer counts as off the board).
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x + 300, y: box.y + 110 });
      check(await paste(p, FLOW), `${tag}: the paste is taken`);
      await sleep(200);
      let m = await menu(p);
      check(m?.title === 'This looks like a flowchart' && m.rows.join('|') === 'Add as shapes and links|Keep as text', `${tag}: a flowchart offers shapes or text (${JSON.stringify(m?.rows)})`);
      check(m?.focused === true && m.foot === 'Esc keeps it as text.', `${tag}: the menu has the keyboard and says what Esc does`);
      check(m !== null && Math.abs(m.box.left - (box.x + 300)) < 6 && Math.abs(m.box.top - (box.y + 114)) < 8, `${tag}: it opens at the pointer (${JSON.stringify(m?.box)})`);
      check((await items(p)).length === 0, `${tag}: nothing is added before a choice`);
      await p.shot(`${tag}-01-flowchart-menu`);
      await key(p, 'Enter');
      await checkSoon(async () => (await count(p, 'shape')) === 4 && (await count(p, 'connector')) === 4, `${tag}: Enter adds four shapes and four links`);
      check(await p.guest(`return ${ED}.view.selection().length === 8`), `${tag}: they are selected`);
      await sleep(500);
      await p.shot(`${tag}-02-flowchart-added`);
      await undo(p);
      check((await items(p)).length === 0, `${tag}: one Undo takes the whole diagram away`);

      await paste(p, OUTLINE);
      await sleep(200);
      m = await menu(p);
      check(m?.rows.join('|') === 'Add as a mind map|Add as stickies in sections|Keep as text', `${tag}: an outline offers a map, stickies or text (${JSON.stringify(m?.rows)})`);
      await p.shot(`${tag}-03-outline-menu`);
      await key(p, 'ArrowDown');
      await key(p, 'Enter');
      await checkSoon(async () => (await count(p, 'section')) === 2 && (await count(p, 'sticky')) === 6, `${tag}: arrows and Enter pick stickies in sections (${await types(p)})`);
      await sleep(500);
      await p.shot(`${tag}-04-stickies`);
      await undo(p);
      check((await items(p)).length === 0, `${tag}: one Undo takes the sections and stickies away`);

      await paste(p, MIND);
      await sleep(200);
      check((await menu(p))?.rows.join('|') === 'Add as a mind map|Keep as text', `${tag}: a Mermaid mind map offers a mind map or text`);
      await p.click('.dc-popup [role=menuitem]', { text: 'Add as a mind map' });
      await checkSoon(async () => (await types(p)) === 'mindmap', `${tag}: a click adds one native mind map`);
      await sleep(600);
      await p.shot(`${tag}-05-mindmap`);
      await p.close();
    }

    if (part('keep')) {
      const tag = `page-1400-${theme}-wb-diagram-keep`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p);
      await paste(p, OUTLINE);
      await sleep(150);
      await key(p, 'Escape');
      await checkSoon(async () => (await types(p)) === 'sticky' && plain((await items(p))[0].text) === OUTLINE, `${tag}: Escape keeps every word on one sticky`);
      check((await menu(p)) === null, `${tag}: and the menu is gone`);
      check(await p.guest('return doc.activeElement?.classList.contains("dc-wb-surface")'), `${tag}: the keyboard is back on the board`);
      await undo(p);
      check((await items(p)).length === 0, `${tag}: one Undo`);

      await paste(p, OUTLINE);
      await sleep(150);
      await paste(p, FLOW);
      await sleep(200);
      check((await types(p)) === 'sticky' && plain((await items(p))[0].text) === OUTLINE && (await menu(p))?.title === 'This looks like a flowchart', `${tag}: a second paste keeps the first words and asks about its own`);
      await key(p, 'Escape');
      await checkSoon(async () => (await count(p, 'sticky')) === 2, `${tag}: and both are kept`);
      await clear(p);

      await paste(p, FLOW);
      await sleep(150);
      await press(p, 1200, 500);
      await checkSoon(async () => (await types(p)) === 'sticky' && plain((await items(p))[0].text) === FLOW, `${tag}: a press elsewhere keeps the words`);
      await clear(p);

      await paste(p, FLOW);
      await sleep(150);
      await p.guest(`${ED}.view.setSelection([]); return true`);
      await p.click('.dc-wb-bar button', { text: 'Present' });
      await sleep(400);
      check((await types(p)) === 'sticky', `${tag}: Present with the menu open keeps the words first`);
      const held = (await items(p)).length;
      await paste(p, FLOW);
      await sleep(200);
      check((await menu(p)) === null && (await items(p)).length === held, `${tag}: a paste while presenting adds nothing and asks nothing`);
      await key(p, 'Escape');
      await sleep(300);
      await clear(p);

      for (const text of ['See you at ten.', 'graph of the sales\nfor Q3', 'Hi all,\n\n- the build is green\n- docs are in\n\nThanks']) {
        await paste(p, text);
        await sleep(200);
        check((await menu(p)) === null && (await types(p)) === 'sticky' && plain((await items(p))[0].text) === text, `${tag}: ordinary words paste as before (${JSON.stringify(text.slice(0, 20))})`);
        await clear(p);
      }
      // Ctrl+Shift+V asks for a sticky per line: no menu.
      await p.guest(`const el = doc.querySelector('.dc-wb-surface'); el.focus(); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'V', code: 'KeyV', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); return true`);
      await paste(p, '- one\n- two\n- three');
      await sleep(200);
      check((await menu(p)) === null && (await count(p, 'sticky')) === 3, `${tag}: Ctrl+Shift+V makes a sticky per line with no menu`);
      await p.close();
    }

    if (part('refused')) {
      const tag = `page-1400-${theme}-wb-diagram-refused`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p);
      const sequence = 'sequenceDiagram\n  Alice->>Bob: Hello';
      await paste(p, sequence);
      await sleep(200);
      check((await menu(p)) === null && (await types(p)) === 'sticky' && plain((await items(p))[0].text) === sequence, `${tag}: an unsupported diagram goes on as text`);
      check((await notices(p)).includes('Design Chamber can import Mermaid flowcharts and mind maps only. It went on as a sticky note instead.'), `${tag}: with its sentence (${await notices(p)})`);
      await p.shot(`${tag}-01-unsupported`);
      await clear(p);
      const broken = 'flowchart TD\n  a[Open --> b';
      await paste(p, broken);
      await sleep(150);
      await key(p, 'Enter');
      await sleep(200);
      check((await types(p)) === 'sticky' && plain((await items(p))[0].text) === broken, `${tag}: a diagram with a mistake keeps its words`);
      check((await notices(p)).includes('Line 2: a shape is not closed.'), `${tag}: and names the line (${await notices(p)})`);
      await clear(p);
      await paste(p, `${FLOW}\n  classDef hot fill:#f00\n  class pack hot`);
      await sleep(150);
      await key(p, 'Enter');
      await checkSoon(async () => (await count(p, 'shape')) === 4, `${tag}: the diagram is added without its styling`);
      check((await notices(p)).includes('Left out 1 "classDef" line and 1 "class" line'), `${tag}: the skipped lines are said (${await notices(p)})`);
      await sleep(400);
      await p.shot(`${tag}-02-skipped`);
      await p.guest('doc.querySelector(".dc-wb-bar button").click(); return true');
      await p.waitFor('return !doc.querySelector(".dc-wb-frame")', 'the library again');
      await openBoard(p, 'newer-board');
      const before = (await items(p)).length;
      await paste(p, FLOW);
      await sleep(200);
      check((await menu(p)) === null && (await items(p)).length === before, `${tag}: a read-only board asks nothing and takes nothing`);
      check((await notices(p)).includes('This board can’t be changed, so nothing was pasted.'), `${tag}: and says so (${await notices(p)})`);
      await p.close();
    }

    if (part('files')) {
      const tag = `page-1400-${theme}-wb-diagram-files`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p);
      const drop = (list) =>
        p.guest(`const dt = new DataTransfer(); for (const [name, text] of ${JSON.stringify(list)}) dt.items.add(new File([text], name)); const el = doc.querySelector('.dc-wb-surface'); const r = el.getBoundingClientRect(); const at = { dataTransfer: dt, bubbles: true, cancelable: true, clientX: r.left + 420, clientY: r.top + 300 }; for (const type of ['dragenter', 'dragover', 'drop']) el.dispatchEvent(new DragEvent(type, at)); return true`);
      await drop([['orders.mmd', FLOW]]);
      await checkSoon(async () => (await count(p, 'shape')) === 4, `${tag}: a dropped .mmd becomes shapes with no menu`);
      check((await menu(p)) === null, `${tag}: no menu for .mmd`);
      await clear(p);
      await drop([['week.md', OUTLINE]]);
      await p.waitFor('return !!doc.querySelector(".dc-popup[role=menu]")', 'the menu for a dropped .md');
      check((await menu(p))?.rows.length === 3, `${tag}: a dropped .md outline asks how`);
      await p.shot(`${tag}-01-md-menu`);
      await key(p, 'Enter');
      await checkSoon(async () => (await types(p)) === 'mindmap', `${tag}: and becomes a mind map`);
      await clear(p);
      await drop([['chat.mmd', 'sequenceDiagram\n a->>b: x']]);
      await sleep(300);
      check((await items(p)).length === 0 && (await notices(p)).includes('chat.mmd: Design Chamber can import Mermaid flowcharts and mind maps only.'), `${tag}: an unsupported file is refused by name (${await notices(p)})`);
      await drop([['prose.md', 'Just some words.']]);
      await sleep(300);
      check((await items(p)).length === 0 && (await notices(p)).includes('prose.md has no diagram or outline in it'), `${tag}: a .md of prose says why nothing came`);
      await drop([['huge.md', `- one\n- two\n${'x'.repeat(120_000)}`]]);
      await sleep(400);
      check((await items(p)).length === 0 && (await notices(p)).includes('huge.md: That is too long to import.'), `${tag}: a file past the limit says so and adds nothing (${await notices(p)})`);
      await drop([['a.mmd', MIND], ['b.mmd', FLOW]]);
      await checkSoon(async () => (await types(p)) === 'mindmap', `${tag}: of two files the first goes on`);
      check((await notices(p)).includes('One diagram or outline goes on at a time'), `${tag}: and the other is named as left out`);
      await p.close();
    }

    if (part('box')) {
      for (const [surface, width, height, extra] of [['page', 1400, 900, {}], ['panel', 320, 720, {}], ['panel', 480, 720, {}], ['panel', PHONE.width, PHONE.height, { device: PHONE.device }]]) {
        const phone = extra.device !== undefined;
        const tag = `${phone ? 'phone' : surface === 'page' ? 'page' : 'rail'}-${width}-${theme}-wb-diagram-box`;
        console.log(tag);
        const p = await open(surface, width, height, theme, tag, extra);
        await openBoard(p);
        // The paste menu stays inside a narrow window.
        await paste(p, OUTLINE);
        await sleep(200);
        const m = await menu(p);
        check(fits(m), `${tag}: the paste menu is inside the window (${JSON.stringify(m?.box)})`);
        if (phone) check(m?.foot === 'Tap anywhere else to keep it as text.', `${tag}: a touch screen is told how to keep the text`);
        await p.shot(`${tag}-00-menu`);
        await key(p, 'Escape');
        await sleep(200);
        await clear(p);

        await p.click('.dc-wb-tool[data-tool=insert]');
        await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem]")', 'the Insert menu');
        await p.click('.dc-popup [role=menuitem]', { text: 'Diagram or outline…' });
        await p.waitFor('return !!doc.querySelector(".dc-wb-diagram-text")', 'the box');
        await sleep(300);
        const buttons = () => p.guest('return [...doc.querySelectorAll(".dc-wb-diagram-sheet .dc-sheet-foot button")].map((b) => b.textContent + (b.disabled ? " (off)" : ""))');
        check((await buttons()).join('|') === 'Add as text (off)', `${tag}: empty, the button is off (${await buttons()})`);
        check(await p.guest('return [...doc.querySelectorAll(".dc-wb-diagram-sheet .dc-sheet-foot button")].every((b) => win.getComputedStyle(b).visibility === "hidden")'), `${tag}: and is not shown before anything is typed`);
        await p.shot(`${tag}-01-empty`);
        await p.type('.dc-wb-diagram-text', OUTLINE);
        await sleep(200);
        check((await buttons()).join('|') === 'Add as text|Add stickies|Add mind map', `${tag}: an outline offers three ways (${await buttons()})`);
        check(await p.guest('const s = doc.querySelector(".dc-wb-diagram-sheet .dc-sheet-panel").getBoundingClientRect(); return s.left >= 0 && s.right <= win.innerWidth + 1 && s.top >= 0 && s.bottom <= win.innerHeight + 1'), `${tag}: the box fits the window`);
        await p.shot(`${tag}-02-outline`);
        // Closed by accident: the words are still there.
        await key(p, 'Escape');
        await sleep(200);
        check((await items(p)).length === 0, `${tag}: closing the box adds nothing`);
        await p.click('.dc-wb-tool[data-tool=insert]');
        await p.click('.dc-popup [role=menuitem]', { text: 'Diagram or outline…' });
        await p.waitFor('return !!doc.querySelector(".dc-wb-diagram-text")', 'the box again');
        check((await p.guest('return doc.querySelector(".dc-wb-diagram-text").value')) === OUTLINE, `${tag}: and keeps what was typed`);
        // A mistake stays in the box with its sentence.
        await p.type('.dc-wb-diagram-text', 'flowchart TD\n  a[Open --> b');
        await sleep(150);
        await p.click('.dc-wb-diagram-sheet [data-choice=shapes]');
        await sleep(200);
        check((await p.guest('return doc.querySelector(".dc-wb-diagram-sheet .dc-form-error").textContent')).startsWith('Line 2: a shape is not closed.'), `${tag}: a mistake is said in the box`);
        check((await p.guest('return doc.querySelector(".dc-wb-diagram-text").value')).includes('a[Open'), `${tag}: and the words stay`);
        await p.shot(`${tag}-03-mistake`);
        // A file from the device.
        await p.guest(`const input = doc.querySelector('.dc-wb-diagram-sheet input[type=file]'); const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(FLOW)}], 'orders.mmd')); input.files = dt.files; input.dispatchEvent(new Event('change')); return true`);
        await checkSoon(async () => (await buttons()).join('|') === 'Add as text|Add shapes', `${tag}: an opened file fills the box`);
        const boxText = () => p.guest('return doc.querySelector(".dc-wb-diagram-text").value');
        await p.shot(`${tag}-03b-file`);
        await p.click('.dc-wb-diagram-file button', { text: 'Put my text back' });
        await checkSoon(async () => (await boxText()) === 'flowchart TD\n  a[Open --> b', `${tag}: the typed words the file replaced come back`);
        await p.guest(`const input = doc.querySelector('.dc-wb-diagram-sheet input[type=file]'); const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(FLOW)}], 'orders.mmd')); input.files = dt.files; input.dispatchEvent(new Event('change')); return true`);
        await checkSoon(async () => (await boxText()) === FLOW, `${tag}: and the file opens again`);
        await p.click('.dc-wb-diagram-sheet [data-choice=shapes]');
        await checkSoon(async () => (await count(p, 'shape')) === 4, `${tag}: Add shapes puts them on the board`);
        await sleep(300);
        const hidden = await p.guest(`const v = ${ED}.view; const r = v.element.getBoundingClientRect(); const tops = [...doc.querySelectorAll('.dc-wb-top')].map((n) => n.getBoundingClientRect()).filter((b) => b.height > 0).map((b) => b.bottom); const bottoms = [...doc.querySelectorAll('.dc-wb-bottom')].map((n) => n.getBoundingClientRect()).filter((b) => b.height > 0).map((b) => b.top); return v.page().items.filter((i) => i.type === 'shape').filter((i) => { const a = v.toScreen({ x: i.x, y: i.y }); const b = v.toScreen({ x: i.x + i.w, y: i.y + i.h }); return r.left + a.x < r.left || r.left + b.x > r.right || r.top + a.y < Math.max(r.top, ...tops) || r.top + b.y > Math.min(r.bottom, ...bottoms); }).map((i) => i.text)`);
        check(hidden.length === 0, `${tag}: every new shape is in view, clear of the bars (hidden: ${JSON.stringify(hidden)})`);
        check(!(await p.guest('return !!doc.querySelector(".dc-wb-diagram-sheet")')), `${tag}: the box closes`);
        await sleep(500);
        await p.shot(`${tag}-04-added`);
        await undo(p);
        check((await items(p)).length === 0, `${tag}: one Undo`);
        await p.close();
      }
    }
  }
};
