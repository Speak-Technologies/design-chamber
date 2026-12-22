// QA scenario for WP-W5 (organise) on a hostile board and with a second writer: the real board editor over the fake
// whiteboard routes. What it holds:
//   hostile   a board file with 50 pages whose titles are HTML and bidi text, items named `__proto__` and `constructor`,
//             links to itself, in a loop, to a missing item, in another board's style and to a javascript: address:
//             nothing in it runs or becomes markup, the chips are plain buttons, a web link asks first
//   find      a query that is HTML, and one of 100,000 characters; the board changing under an open search
//   undo      deleting a page that holds a link's target breaks the chip, and one Undo brings the page, its items and
//             the link back
//   races     the agent deletes a page while its delete question is open, and while the Move to page menu is open
//   rail      50 pages at 320 px: the top row and the Pages panel stay inside the rail
// WB_HOSTILE=<part> runs one part (development only).

const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';
const SLUG = 'links-board';
const XSS = '<img src=x onerror="window.__pwned=1">';

const hostileBoard = () => {
  const pages = [];
  for (let n = 0; n < 50; n += 1) {
    const title = n === 0 ? XSS : n % 4 === 1 ? `‮gnp.exe ${n}` : n % 4 === 2 ? `${'W'.repeat(190)} ${n}` : n % 4 === 3 ? `<b onclick="window.__pwned=2">page ${n}</b>` : `Page ${n}`;
    const parent = n >= 2 && n <= 3 ? `p_${n - 1}` : undefined;
    pages.push({ id: `p_${n}`, title, ...(parent ? { parent } : {}), items: n === 49 ? [{ id: 'far', type: 'sticky', x: 80, y: 80, w: 200, h: 200, text: 'Far away note' }] : [] });
  }
  pages[0].items = [
    { id: 'h_self', type: 'sticky', x: 60, y: 80, w: 200, h: 200, text: 'Links to itself', link: '#item:h_self' },
    { id: 'h_a', type: 'sticky', x: 320, y: 80, w: 200, h: 200, text: `${XSS} cycle-a`, link: '#item:h_b' },
    { id: 'h_b', type: 'sticky', x: 580, y: 80, w: 200, h: 200, text: 'cycle-b needle', link: '#item:h_a' },
    { id: 'h_gone', type: 'sticky', x: 840, y: 80, w: 200, h: 200, text: 'Target is gone', link: '#item:nope' },
    { id: 'h_far', type: 'sticky', x: 60, y: 340, w: 200, h: 200, text: 'To the last page', link: '#item:far' },
    { id: 'h_web', type: 'sticky', x: 320, y: 340, w: 200, h: 200, text: 'Web', link: 'https://evil.example/<script>window.__pwned=4</script>' },
    { id: 'h_js', type: 'sticky', x: 580, y: 340, w: 200, h: 200, text: 'Script address', link: 'javascript:window.__pwned=3' },
    { id: 'h_other', type: 'sticky', x: 840, y: 340, w: 200, h: 200, text: 'Another board', link: 'other-board#item:h_a' },
    { id: '__proto__', type: 'sticky', x: 60, y: 600, w: 200, h: 200, text: 'Named proto', link: '#item:constructor' },
    { id: 'constructor', type: 'sticky', x: 320, y: 600, w: 200, h: 200, text: 'Named constructor', link: '#item:__proto__' },
    { id: 'h_sec', type: 'section', x: 560, y: 580, w: 520, h: 260, title: `‮${XSS}` },
  ];
  return JSON.stringify({ schema: 'design-chamber/board@1', pages });
};

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.WB_HOSTILE ?? '';
  const part = (name) => only === '' || only === name;

  const open = async (surface, width, height, theme, label, extra = {}) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' }, ...extra });
    await p.host(`${ITEM}.seed(); ${ITEM}.seedOrganise(); true`);
    await p.waitFor(`return !!doc.querySelector("[data-slug=\\"${SLUG}\\"]")`, 'the organising boards in the library');
    await p.click(`[data-slug="${SLUG}"] button`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', 'the board to load');
    await sleep(300);
    return p;
  };
  const agentWrite = async (p, text) => {
    await p.host(`${ITEM}.agentWrite(${JSON.stringify(SLUG)}, ${JSON.stringify(text)}); true`);
    await sleep(700);
  };
  const boardText = (p) => p.host(`JSON.stringify(${ITEM}.board(${JSON.stringify(SLUG)}))`);
  const pwned = async (p) => ({ guest: await p.guest('return win.__pwned ?? null'), host: await p.host('window.__pwned ?? null'), markup: await p.guest('return doc.querySelectorAll("img[src=x], b[onclick], script:not([src])").length') });
  const chips = (p) => p.guest("return [...doc.querySelectorAll('.dc-wb-link-chip')].map((n) => ({ id: n.dataset.item, text: n.textContent, label: n.getAttribute('aria-label'), state: n.dataset.state, kids: n.querySelectorAll('img, b, script').length }))");
  const select = async (p, ids) => {
    await p.guest(`${ED}.view.setSelection(${JSON.stringify(ids)}); return true`);
    await sleep(250);
  };
  const pageId = (p) => p.guest(`return ${ED}.view.page()?.id ?? null`);
  const notices = (p) => p.guest('return [...doc.querySelectorAll(".dc-wb-notice-text")].map((n) => n.textContent).join(" | ")');
  const key = async (p, k, mods = {}) => {
    const modifiers = (mods.alt ? 1 : 0) | (mods.ctrl ? 2 : 0) | (mods.shift ? 8 : 0);
    const base = { key: k, code: mods.code ?? k, windowsVirtualKeyCode: mods.vk ?? (k.length === 1 ? k.toUpperCase().charCodeAt(0) : k === 'Escape' ? 27 : k === 'Enter' ? 13 : 0), modifiers };
    await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    await sleep(200);
  };
  const focusBoard = (p) => p.guest('doc.querySelector(".dc-wb-surface").focus(); return true');
  const findCount = (p) => p.guest('const c = doc.querySelector(".dc-wb-find-count"); const m = doc.querySelector(".dc-wb-find-msg-text"); return { open: !doc.querySelector(".dc-wb-find-panel")?.hidden, count: c && !c.hidden ? c.textContent : "", msg: m?.textContent ?? "" }');
  const setQuery = (p, text) => p.guest(`const i = doc.querySelector('.dc-wb-find-input'); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new win.Event('input', { bubbles: true })); return true`);

  // ---------------------------------------------------------------- hostile board
  if (part('hostile')) {
    for (const theme of ['dark']) {
      const tag = `page-1400-${theme}-wb-hostile`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await agentWrite(p, hostileBoard());
      const screen = await p.guest('const s = doc.querySelector(".dc-wb-screen"); return s && !s.hidden ? s.textContent : null');
      check(screen === null, `${tag}: the hostile board opens (no error screen: ${screen})`);
      await p.guest(`${ED}.view.fit('page'); return true`);
      await sleep(500);
      let bad = await pwned(p);
      check(bad.guest === null && bad.host === null && bad.markup === 0, `${tag}: nothing in the file ran or became markup (${JSON.stringify(bad)})`);
      const list = await chips(p);
      console.log(`  chips: ${JSON.stringify(list)}`);
      const by = (id) => list.find((c) => c.id === id);
      check(list.every((c) => c.kids === 0), `${tag}: every chip is plain text`);
      check(by('h_gone')?.state === 'broken', `${tag}: a link to a missing item is a broken chip (${by('h_gone')?.label})`);
      check(by('h_js') === undefined && by('h_other') === undefined, `${tag}: a javascript: address and another board's link get no chip`);
      check(by('__proto__')?.state === 'ok' && by('constructor')?.state === 'ok', `${tag}: items named __proto__ and constructor link to each other (${by('__proto__')?.label} / ${by('constructor')?.label})`);
      check(by('h_far')?.state === 'ok', `${tag}: a chip to an item on another page names the page (${by('h_far')?.text})`);
      await p.shot(`${tag}-01-board`);

      const follow = async (id) => {
        await select(p, [id]);
        await focusBoard(p);
        await key(p, 'Enter', { alt: true });
        await sleep(400);
      };
      const center = async (x, y) => {
        await p.guest(`const v = ${ED}.view; const r = v.element.getBoundingClientRect(); v.setCamera({ x: r.width / 2 - ${x}, y: r.height / 2 - ${y}, scale: 1 }); return true`);
        await sleep(400);
      };
      // A link to itself in the file: following it stays here.
      await follow('h_self');
      check((await pageId(p)) === 'p_0' && JSON.stringify(await p.guest(`return [...${ED}.view.selection()]`)) === '["h_self"]', `${tag}: a link to itself goes nowhere else`);
      // The loop: one hop each.
      await follow('h_a');
      check(JSON.stringify(await p.guest(`return [...${ED}.view.selection()]`)) === '["h_b"]', `${tag}: a link in a loop is followed one hop`);
      // An item with a javascript: address or another board's link has nothing to follow.
      await follow('h_js');
      check(/no link/i.test(await notices(p)) && (await pwned(p)).guest === null, `${tag}: Alt+Enter on a javascript: address says there is no link (${await notices(p)})`);
      // The web link asks first, and its address is text.
      await select(p, []);
      await center(420, 440);
      await p.click('.dc-wb-link-chip[data-item="h_web"]');
      await sleep(400);
      const ask = await p.guest('const d = doc.querySelector(".dc-sheet[data-variant=dialog]"); return d ? { title: d.querySelector(".dc-sheet-title")?.textContent, body: d.querySelector(".dc-path")?.textContent, scripts: d.querySelectorAll("script").length } : null');
      check(ask !== null && ask.scripts === 0 && (ask.body ?? '').includes('<script>'), `${tag}: the web link asks first and shows the address as text (${JSON.stringify(ask)})`);
      const opened = await p.host('[...window.__host.opened]');
      check(opened.length === 0, `${tag}: nothing opened before the answer (${JSON.stringify(opened)})`);
      await key(p, 'Escape');
      await sleep(300);
      // The other page.
      await follow('h_far');
      await checkSoon(async () => (await pageId(p)) === 'p_49', `${tag}: a link to an item on another page switches page`);
      check(JSON.stringify(await p.guest(`return [...${ED}.view.selection()]`)) === '["far"]', `${tag}: and selects the item`);

      // The Pages panel.
      await p.click('.dc-pg-trigger');
      await sleep(400);
      const panel = await p.guest('const rows = [...doc.querySelectorAll(".dc-pg-item")]; const pop = doc.querySelector(".dc-pop"); const r = pop?.getBoundingClientRect(); return { rows: rows.length, first: rows[0]?.querySelector(".dc-pg-title")?.textContent, kids: doc.querySelectorAll(".dc-pg-tree img, .dc-pg-tree b").length, bottom: r?.bottom, vh: innerHeight, addOff: [...(pop?.querySelectorAll("button") ?? [])].find((b) => b.textContent.includes("Add page"))?.getAttribute("aria-disabled") }');
      check(panel.rows === 50 && panel.kids === 0 && (panel.first ?? '').includes('<img'), `${tag}: the panel lists 50 pages and an HTML title is text (${JSON.stringify(panel)})`);
      check(panel.bottom <= panel.vh, `${tag}: the panel with 50 pages stays on screen (${panel.bottom} of ${panel.vh})`);
      check(panel.addOff === 'true', `${tag}: Add page is off at the 50 page cap`);
      const bidi = await p.guest('return [...doc.querySelectorAll(".dc-pg-title")].some((n) => /[\\u202a-\\u202e\\u2066-\\u2069]/.test(n.textContent))');
      check(!bidi, `${tag}: no bidi control reaches a page row`);
      await p.shot(`${tag}-02-panel`);
      await key(p, 'Escape');
      bad = await pwned(p);
      check(bad.guest === null && bad.host === null && bad.markup === 0, `${tag}: still nothing ran (${JSON.stringify(bad)})`);
      await p.close();
    }
  }

  // ---------------------------------------------------------------- find
  if (part('find')) {
    const tag = 'page-1400-dark-wb-hostile-find';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await agentWrite(p, hostileBoard());
    await focusBoard(p);
    await key(p, 'f', { ctrl: true, code: 'KeyF' });
    await checkSoon(async () => (await findCount(p)).open, `${tag}: Ctrl+F opens the bar`);
    await setQuery(p, '<img src=x onerror');
    await checkSoon(async () => /^1 of 2$/.test((await findCount(p)).count), `${tag}: an HTML query is found as text (the note and the section title)`);
    let bad = await pwned(p);
    check(bad.guest === null && bad.host === null && bad.markup === 0, `${tag}: and nothing ran (${JSON.stringify(bad)})`);
    for (const query of ['(a+)+$', "' OR 1=1 --", '.*']) {
      await setQuery(p, query);
      await sleep(400);
      const seen = await findCount(p);
      check(seen.count === '' && /No matches/.test(seen.msg), `${tag}: ${query} is plain text and finds nothing (${JSON.stringify(seen)})`);
    }
    const began = Date.now();
    await setQuery(p, 'needle'.repeat(17000));
    await sleep(600);
    const long = await findCount(p);
    console.log(`  a 102,000 character query: ${JSON.stringify(long)} after ${Date.now() - began} ms`);
    check(long.open, `${tag}: a 102,000 character query leaves the bar working`);
    await setQuery(p, 'needle');
    await checkSoon(async () => /^1 of 1$/.test((await findCount(p)).count), `${tag}: needle is found once`);
    // The board changes under the search: the match goes.
    const without = JSON.parse(hostileBoard());
    without.pages[0].items = without.pages[0].items.filter((item) => item.id !== 'h_b');
    await agentWrite(p, JSON.stringify(without));
    await checkSoon(async () => /No matches/.test((await findCount(p)).msg), `${tag}: the agent removes the match and the bar says no matches`);
    // And comes back on another page: all pages finds it and the jump switches page.
    without.pages[49].items.push({ id: 'far2', type: 'sticky', x: 400, y: 80, w: 200, h: 200, text: 'needle on the last page' });
    await agentWrite(p, JSON.stringify(without));
    await p.click('.dc-wb-find-link').catch(() => undefined);
    await sleep(500);
    console.log(`  after Search all pages: ${JSON.stringify(await findCount(p))}, page ${await pageId(p)}`);
    await checkSoon(async () => (await pageId(p)) === 'p_49', `${tag}: a match on another page is jumped to`);
    await p.close();
  }

  // ---------------------------------------------------------------- undo of a page delete
  if (part('undo')) {
    const tag = 'page-1400-dark-wb-hostile-undo';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    const before = await p.guest(`return JSON.stringify(${ED}.doc.state().board)`);
    const stateOf = async (id) => (await chips(p)).find((c) => c.id === id)?.state;
    check((await stateOf('ln_other')) === 'ok' && (await stateOf('ln_page')) === 'ok', `${tag}: the links to the Roadmap page and its item are whole`);
    await p.click('.dc-pg-trigger');
    await sleep(300);
    await p.click('.dc-pg-row[data-id="p_road"] .dc-pg-more');
    await sleep(200);
    await p.click('.dc-popup [role="menuitem"]', { text: 'Delete page' });
    await sleep(300);
    const question = await p.guest('return doc.querySelector(".dc-sheet[data-variant=dialog] .dc-confirm-body")?.textContent ?? null');
    console.log(`  the question: ${question}`);
    await p.click('.dc-sheet[data-variant=dialog] button', { text: 'Delete page' });
    await checkSoon(async () => (await stateOf('ln_other')) === 'broken' && (await stateOf('ln_page')) === 'broken', `${tag}: with the page deleted both chips say the target was removed`);
    await p.shot(`${tag}-01-broken`);
    await focusBoard(p);
    await key(p, 'z', { ctrl: true, code: 'KeyZ' });
    await checkSoon(async () => (await stateOf('ln_other')) === 'ok' && (await stateOf('ln_page')) === 'ok', `${tag}: one Undo brings the page back and the links work again`);
    const after = await p.guest(`return JSON.stringify(${ED}.doc.state().board)`);
    check(after === before, `${tag}: the board is exactly as it was (pages, items and links)`);
    // Undo of making a link, and of deleting its target.
    await select(p, ['ln_target']);
    await key(p, 'Delete', { vk: 46 });
    await checkSoon(async () => (await stateOf('ln_same')) === 'broken', `${tag}: deleting a link's target breaks the chip`);
    await focusBoard(p);
    await key(p, 'z', { ctrl: true, code: 'KeyZ' });
    await checkSoon(async () => (await stateOf('ln_same')) === 'ok', `${tag}: Undo brings the target back and the chip works`);
    await p.close();
  }

  // ---------------------------------------------------------------- two writers
  if (part('races')) {
    const tag = 'page-1400-dark-wb-hostile-races';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    const original = await boardText(p);
    const gone = JSON.parse(original);
    gone.pages = gone.pages.filter((page) => page.id !== 'p_road');
    // The delete question is open when the agent deletes the page.
    await p.click('.dc-pg-trigger');
    await sleep(300);
    await p.click('.dc-pg-row[data-id="p_road"] .dc-pg-more');
    await sleep(200);
    await p.click('.dc-popup [role="menuitem"]', { text: 'Delete page' });
    await sleep(300);
    await agentWrite(p, JSON.stringify(gone));
    await p.click('.dc-sheet[data-variant=dialog] button', { text: 'Delete page' });
    await sleep(600);
    const dialog = await p.guest('const d = doc.querySelector(".dc-sheet[data-variant=dialog]"); return d ? d.textContent : null');
    console.log(`  the dialog after the agent deleted the page: ${dialog}`);
    check(dialog !== null && /gone/i.test(dialog), `${tag}: confirming a delete of a page the agent already deleted says it is gone`);
    await key(p, 'Escape');
    await sleep(300);
    if (await p.guest('return !!doc.querySelector(".dc-sheet[data-variant=dialog]")')) await p.click('.dc-sheet[data-variant=dialog] button', { text: 'Cancel' }).catch(() => undefined);
    const pagesNow = await p.guest(`return ${ED}.doc.state().board.pages.map((page) => page.id)`);
    check(pagesNow.length === 1, `${tag}: the board has the agent's one page (${pagesNow.join(',')})`);

    // The Move to page menu is open when the agent deletes the target.
    await agentWrite(p, original);
    await select(p, ['ln_plain']);
    await p.click('[data-key="move-to-page"]');
    await sleep(300);
    const menu = await p.guest('return [...doc.querySelectorAll(".dc-popup [role=menuitem]")].map((n) => n.textContent)');
    console.log(`  Move to page offers: ${JSON.stringify(menu)}`);
    await agentWrite(p, JSON.stringify(gone));
    const still = await p.guest('return !!doc.querySelector(".dc-popup [role=menuitem]")');
    if (still) await p.click('.dc-popup [role="menuitem"]', { nth: 0 });
    await sleep(600);
    const said = await notices(p);
    console.log(`  menu still open: ${still}; notices: ${said}`);
    const where = await p.guest(`return ${ED}.doc.state().board.pages.map((page) => page.id + ':' + page.items.some((item) => item.id === 'ln_plain'))`);
    check(where.join(',') === 'p_start:true', `${tag}: the item stays on its page when the target page is gone (${where.join(',')})`);
    check(!still || /gone/i.test(said), `${tag}: and the board says the page is gone (${said})`);
    await p.close();
  }

  // ---------------------------------------------------------------- the Pages button beside a long strip
  if (part('squeeze')) {
    const plain = (count) => JSON.stringify({ schema: 'design-chamber/board@1', pages: Array.from({ length: count }, (_, n) => ({ id: `q_${n}`, title: `Page ${n + 1}`, items: [{ id: `qi_${n}`, type: 'sticky', x: 80, y: 80, w: 200, h: 200, text: `Note ${n}` }] })) });
    for (const width of (process.env.WB_SQUEEZE_WIDTHS ?? '320,480,1400').split(',').map(Number)) {
      const theme = process.env.WB_SQUEEZE_THEME ?? 'dark';
      const phone = width === PHONE.width;
      const tag = `${width > 600 ? 'page' : phone ? 'phone' : 'rail'}-${width}-${theme}-wb-squeeze`;
      console.log(tag);
      const p = await open(width > 600 ? 'page' : 'panel', width, phone ? PHONE.height : 900, theme, tag, phone ? { device: PHONE.device } : {});
      for (const count of [3, 6, 12, 50]) {
        await agentWrite(p, plain(count));
        // One change of the user's own, so Undo is on.
        await p.guest(`${ED}.doc.apply([{ op: 'set', id: 'qi_0', props: { x: 90 + ${count} } }], 'Move'); return true`);
        await sleep(400);
        const row = await p.guest(`const box = (n) => { if (!n) return null; const r = n.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), y: Math.round(r.top + r.height / 2) }; };
          const undo = [...doc.querySelectorAll('.dc-wb-history button')].find((b) => (b.getAttribute('aria-label') ?? '').startsWith('Undo'));
          const u = box(undo); const top = u ? doc.elementFromPoint((u.left + u.right) / 2, u.y) : null;
          return { button: box(doc.querySelector('.dc-pg-trigger')), undo: u, off: undo?.disabled ?? null, hit: top === undo || undo?.contains(top) ? 'undo' : (top?.closest('button')?.className ?? top?.className ?? 'nothing') }`);
        check(row.button !== null && row.undo !== null && row.button.right <= row.undo.left, `${tag}: with ${count} pages the Pages button stays clear of Undo (Pages ${row.button?.left}..${row.button?.right}, Undo ${row.undo?.left}..${row.undo?.right})`);
        check(row.off === false && row.hit === 'undo', `${tag}: with ${count} pages a press in the middle of Undo reaches Undo (it reaches: ${row.hit})`);
        if (count === 50 || count === 12) await p.shot(`${tag}-${count}-pages`);
      }
      // The real press, on the longest strip: Undo takes the move back and the Pages panel stays shut.
      const undo = await p.guest("const b = [...doc.querySelectorAll('.dc-wb-history button')].find((n) => (n.getAttribute('aria-label') ?? '').startsWith('Undo')); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }");
      await p.clickAt(undo.x, undo.y);
      await sleep(500);
      const after = await p.guest(`return { x: ${ED}.view.item('qi_0')?.x ?? null, panel: !!doc.querySelector('.dc-pg-panel') }`);
      check(after.x !== 140 && !after.panel, `${tag}: a click on Undo undoes the last move (to x 140) and does not open Pages (x ${after.x}, Pages panel open: ${after.panel})`);
      await p.close();
    }
  }

  // ---------------------------------------------------------------- the rail with 50 pages
  if (part('rail')) {
    for (const width of [320]) {
      const tag = `rail-${width}-dark-wb-hostile`;
      console.log(tag);
      const p = await open('panel', width, 900, 'dark', tag);
      await agentWrite(p, hostileBoard());
      const top = await p.guest('return [...doc.querySelectorAll(".dc-wb-top > *")].filter((n) => n.getClientRects().length).map((n) => { const r = n.getBoundingClientRect(); return { cls: n.className.split(" ")[0], left: Math.round(r.left), right: Math.round(r.right) }; })');
      check(top.every((box) => box.left >= 0 && box.right <= width), `${tag}: the top row with 50 pages stays inside the rail (${JSON.stringify(top)})`);
      await p.shot(`${tag}-01-top`);
      await p.click('.dc-pg-trigger');
      await sleep(400);
      const panel = await p.guest('const pop = doc.querySelector(".dc-pop"); const r = pop?.getBoundingClientRect(); const body = pop?.querySelector(".dc-pop-body"); return r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom, vh: innerHeight, scrolls: body ? body.scrollHeight > body.clientHeight : null, rows: pop.querySelectorAll(".dc-pg-item").length, wide: [...pop.querySelectorAll(".dc-pg-row")].filter((n) => n.getBoundingClientRect().right > r.right + 1).length } : null');
      check(panel !== null && panel.left >= 0 && panel.right <= width && panel.bottom <= panel.vh && panel.rows === 50 && panel.wide === 0, `${tag}: the Pages panel fits the rail and holds 50 rows (${JSON.stringify(panel)})`);
      // The last row by keys.
      await key(p, 'End', { vk: 35 });
      const last = await p.guest('const a = doc.activeElement; const pop = doc.querySelector(".dc-pop"); const r = a.getBoundingClientRect(); const pr = pop.getBoundingClientRect(); return { id: a.dataset.id, inView: r.top >= pr.top && r.bottom <= pr.bottom }');
      check(last.id === 'p_49' && last.inView, `${tag}: End reaches the last page row and it scrolls into view (${JSON.stringify(last)})`);
      await p.shot(`${tag}-02-panel`);
      await p.close();
    }
  }
};
