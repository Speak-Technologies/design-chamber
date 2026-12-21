// Visual scenario for WP-W5 find and replace on a whiteboard: the real board editor over the fake service and the
// organising sample boards (test/ui/visual/fake-organise-boards.ts, `whiteboards.seedOrganise()`). Walks:
//   find      Ctrl+F opens the bar with the cursor in it, a word is typed and counted ("1 of 9"), Enter and Shift+Enter
//             step and wrap, the board selects and shows each match, a search over all pages switches pages, Esc gives
//             the keys back to the board with the match selected
//   options   Match case, Whole word, an accent, "No matches on this page." with Search all pages, "No matches."
//   replace   Ctrl+H opens Replace; Replace changes one match, Replace all every one on the page (a locked note is left
//             alone and counted), each one undo step, the file ends up right
//   cap       600 notes: "1 of 500+" and the plain sentence about narrowing the search
//   rail      320 and 480 px, light and dark: the bar fits and covers neither the top row nor the format row
//   phone     390 px, coarse pointer: 44 px targets, stacked rows
//   motion    reduced motion: the bar does not slide and the camera jumps
//   forced    forced colours: the bar keeps its borders and its focus ring
//   perf      the 3,000-item board with the bar open at CPU x4: p95 frame interval while stepping and while panning
// Light and dark. WB_FIND=<part> runs one part (development only).

const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.WB_FIND ?? '';
  const part = (name) => only === '' || only === name;

  const open = async (surface, width, height, theme, label, extra = {}) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' }, ...extra });
    await p.host(`${ITEM}.seed(); ${ITEM}.seedOrganise(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"find-board\\"]")', 'the organising boards in the library');
    return p;
  };
  const openBoard = async (p, slug) => {
    await p.click(`[data-slug="${slug}"] button`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-frame")', `the board editor for ${slug}`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', `${slug} to load`);
    await sleep(300);
  };
  const fileBoard = (p, slug) => p.host(`${ITEM}.board(${JSON.stringify(slug)})`);
  const fileItem = async (p, slug, id) => {
    for (const page of (await fileBoard(p, slug))?.pages ?? []) for (const item of page.items) if (item.id === id) return item;
    return undefined;
  };
  const plain = (value) => (typeof value === 'string' ? value : (value?.blocks ?? []).map((b) => (b.runs ?? []).map((r) => r.t).join('')).join('\n'));
  const saved = (p, what) => checkSoon(async () => (await p.guest(`return ${ED}.doc.state().pending`)) === 0, `${what}: saved`);
  const p95 = (list) => {
    if (list.length === 0) return 0;
    const sorted = [...list].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  };
  const round = (n) => Math.round(n * 10) / 10;

  const barOpen = (p) => p.guest('return !!doc.querySelector(".dc-wb-find-panel:not([hidden])")');
  const countOf = (p) => p.guest('const c = doc.querySelector(".dc-wb-find-count"); return c && !c.hidden ? c.textContent : ""');
  const msgOf = (p) => p.guest('const m = doc.querySelector(".dc-wb-find-msg"); return m && !m.hidden ? m.querySelector(".dc-wb-find-msg-text").textContent : ""');
  const saidOf = (p) => p.guest('return doc.querySelector(".dc-wb-find .dc-sr-only")?.textContent ?? ""');
  const selectionOf = (p) => p.guest(`return [...${ED}.view.selection()]`);
  const pageOf = (p) => p.guest(`return ${ED}.view.page()?.id ?? null`);
  const focusInfo = (p) => p.guest('const a = doc.activeElement; return { cls: a?.className ?? "", label: a?.getAttribute?.("aria-label") ?? "" }');
  const findKey = (p) => p.key('f', { code: 'KeyF', ctrl: true, focus: '.dc-wb-surface' });
  /** Empty a field the way typing does (the harness's Backspace has no key code), so its input event runs. */
  const clearField = (p, selector) => p.guest(`const i = doc.querySelector(${JSON.stringify(selector)}); i.focus(); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); return true`);
  const typeFind = async (p, text) => {
    await p.type('.dc-wb-find-input', text);
  };
  const countIs = async (p, want, what) => {
    await checkSoon(async () => (await countOf(p)) === want, `${what}: the count reads "${want}"`);
    if ((await countOf(p)) !== want) console.log(`    (the count reads "${await countOf(p)}", the message "${await msgOf(p)}")`);
  };
  const linkShown = (p) => p.guest('const l = doc.querySelector(".dc-wb-find-link"); return !!l && !l.hidden');
  /** The item's box on screen, against the board's view and the bar. */
  const placed = (p, id) =>
    p.guest(`const v = ${ED}.view; const f = v.itemFrame(${JSON.stringify(id)}); if (!f) return null;
      const a = v.toScreen({ x: f.x, y: f.y }); const b = v.toScreen({ x: f.x + f.w, y: f.y + f.h }); const r = v.element.getBoundingClientRect();
      const bar = doc.querySelector('.dc-wb-find-panel'); const br = bar && !bar.hidden ? bar.getBoundingClientRect() : null;
      return { l: a.x, t: a.y, r: b.x, b: b.y, w: r.width, h: r.height, barBottom: br ? br.bottom - r.top : 0, scale: v.camera().scale }`);
  const inView = (box) => box !== null && box.l >= 0 && box.t >= box.barBottom - 1 && box.r <= box.w + 1 && box.b <= box.h + 1;
  const stepTo = async (p, key, shift, want, what) => {
    await p.key(key, { code: key, shift, focus: '.dc-wb-find-input' });
    await countIs(p, want, what);
  };

  for (const theme of ['dark', 'light']) {
    // ------------------------------------------------------------ find
    if (part('find')) {
      const tag = `page-1400-${theme}-wb-find`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'find-board');
      check(!(await barOpen(p)), `${tag}: the bar is not there until it is asked for`);
      await findKey(p);
      await checkSoon(() => barOpen(p), `${tag}: Ctrl+F opens the bar`);
      check((await focusInfo(p)).label === 'Find on the board', `${tag}: the cursor is in the field (${JSON.stringify(await focusInfo(p))})`);
      check(await p.guest('const i = doc.querySelector(".dc-wb-find-input"); return i.getAttribute("role") === "searchbox"'), `${tag}: the field is a search box`);
      check(!(await p.guest('return !!doc.querySelector(".dc-wb-find-replace:not([hidden])")')), `${tag}: Replace waits until it is asked for`);
      await p.shot(`${tag}-01-open`);
      await typeFind(p, 'launch');
      await countIs(p, '1 of 9', tag);
      check((await selectionOf(p)).length === 1 && (await selectionOf(p))[0] === 'tx_head', `${tag}: the first match in reading order is selected (${await selectionOf(p)})`);
      await sleep(500);
      await p.shot(`${tag}-02-first`);
      // The 3rd match: two Enters.
      await stepTo(p, 'Enter', false, '2 of 9', tag);
      await stepTo(p, 'Enter', false, '3 of 9', tag);
      await checkSoon(async () => (await selectionOf(p))[0] === 'st_a', `${tag}: the 3rd match is the sticky in the section (${await selectionOf(p)})`);
      await checkSoon(async () => (await saidOf(p)) === 'Match 3 of 9 on page Launch plan', `${tag}: a screen reader hears "Match 3 of 9 on page Launch plan" (${await saidOf(p)})`);
      await sleep(600);
      check(inView(await placed(p, 'st_a')), `${tag}: the 3rd match is on screen, clear of the bar (${JSON.stringify(await placed(p, 'st_a'))})`);
      await p.shot(`${tag}-03-third`);
      // Back, and wrap round at both ends.
      await stepTo(p, 'Enter', true, '2 of 9', tag);
      await stepTo(p, 'Enter', true, '1 of 9', tag);
      await stepTo(p, 'Enter', true, '9 of 9', `${tag} (Shift+Enter wraps to the last)`);
      await stepTo(p, 'Enter', false, '1 of 9', `${tag} (Enter wraps to the first)`);
      // The step buttons do the same.
      await p.click('.dc-wb-find-step[data-direction=next]');
      await countIs(p, '2 of 9', `${tag} (the Next button)`);
      await p.click('.dc-wb-find-step[data-direction=previous]');
      await countIs(p, '1 of 9', `${tag} (the Previous button)`);
      // The words of a table cell: the table is the match, and the camera goes to it.
      for (let n = 0; n < 7; n += 1) await p.key('Enter', { code: 'Enter', focus: '.dc-wb-find-input' });
      await countIs(p, '8 of 9', tag);
      check((await selectionOf(p))[0] === 'tb_dates', `${tag}: a match in a table cell selects the table (${await selectionOf(p)})`);
      await sleep(600);
      await p.shot(`${tag}-04-table`);
      // Every page: the last match is on the second page, and stepping there switches the page.
      await p.click('.dc-wb-find-opt[aria-label="Search all pages"]');
      await countIs(p, '8 of 10', `${tag} (all pages)`);
      await stepTo(p, 'Enter', false, '9 of 10', tag);
      await stepTo(p, 'Enter', false, '10 of 10', tag);
      await checkSoon(async () => (await pageOf(p)) === 'p_after', `${tag}: stepping to a match on another page switches the page (${await pageOf(p)})`);
      check((await selectionOf(p))[0] === 'st_after1', `${tag}: and selects it (${await selectionOf(p)})`);
      await checkSoon(async () => (await saidOf(p)) === 'Match 10 of 10 on page After launch', `${tag}: and says which page (${await saidOf(p)})`);
      await sleep(600);
      check(inView(await placed(p, 'st_after1')), `${tag}: the match on the other page is on screen`);
      await p.shot(`${tag}-05-other-page`);
      // Esc: the bar goes, the keys are the board's again, the match stays selected.
      await p.key('Escape', { focus: '.dc-wb-find-input' });
      await checkSoon(async () => !(await barOpen(p)), `${tag}: Esc closes the bar`);
      check((await focusInfo(p)).cls.includes('dc-wb-surface'), `${tag}: and focus is back on the board (${JSON.stringify(await focusInfo(p))})`);
      check((await selectionOf(p))[0] === 'st_after1', `${tag}: with the match still selected`);
      // The word is kept when it opens again, selected so a new word replaces it.
      await findKey(p);
      await checkSoon(() => barOpen(p), `${tag}: Ctrl+F opens it again`);
      check(await p.guest('const i = doc.querySelector(".dc-wb-find-input"); return i.value === "launch" && i.selectionStart === 0 && i.selectionEnd === 6'), `${tag}: with the last word kept and selected`);
      await p.close();
    }

    // ------------------------------------------------------------ options
    if (part('options')) {
      const tag = `page-1400-${theme}-wb-find-options`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'find-board');
      await findKey(p);
      await typeFind(p, 'launch');
      await countIs(p, '1 of 9', tag);
      await p.click('.dc-wb-find-opt[aria-label="Whole word"]');
      await countIs(p, '1 of 8', `${tag} (Whole word leaves Relaunching out)`);
      check((await p.guest('return doc.querySelector(".dc-wb-find-opt[aria-label=\\"Whole word\\"]").getAttribute("aria-pressed")')) === 'true', `${tag}: Whole word shows it is on`);
      await p.click('.dc-wb-find-opt[aria-label="Whole word"]');
      await p.click('.dc-wb-find-opt[aria-label="Match case"]');
      await countIs(p, '1 of 3', `${tag} (Match case keeps the three that are lower case)`);
      await p.click('.dc-wb-find-opt[aria-label="Match case"]');
      await typeFind(p, 'cafe');
      await countIs(p, '1 of 2', `${tag} (cafe finds Café and cafe)`);
      check((await selectionOf(p))[0] === 'st_b', `${tag}: both are in one sticky`);
      // Nothing on this page: the sentence, and the way out.
      await typeFind(p, 'retro');
      await checkSoon(async () => (await msgOf(p)).startsWith('No matches on this page.'), `${tag}: "No matches on this page." (${await msgOf(p)})`);
      check(await linkShown(p), `${tag}: with Search all pages beside it`);
      check((await countOf(p)) === '', `${tag}: and no count`);
      await p.shot(`${tag}-01-none-here`);
      await p.click('.dc-wb-find-link');
      await countIs(p, '1 of 1', `${tag} (Search all pages)`);
      await checkSoon(async () => (await pageOf(p)) === 'p_after', `${tag}: Search all pages brings the match on the other page into view (${await pageOf(p)})`);
      await typeFind(p, 'zzzz');
      await checkSoon(async () => (await msgOf(p)) === 'No matches.', `${tag}: over all pages it says "No matches." (${await msgOf(p)})`);
      check(!(await linkShown(p)), `${tag}: with nothing more to offer`);
      await p.shot(`${tag}-02-none`);
      // An empty field says nothing at all.
      await p.type('.dc-wb-find-input', 'x');
      await clearField(p, '.dc-wb-find-input');
      await checkSoon(async () => (await msgOf(p)) === '' && (await countOf(p)) === '', `${tag}: an empty field says nothing`);
      await p.close();
    }

    // ------------------------------------------------------------ replace
    if (part('replace')) {
      const tag = `page-1400-${theme}-wb-find-replace`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'find-board');
      const before = JSON.stringify((await fileBoard(p, 'find-board')).pages);
      await p.key('h', { code: 'KeyH', ctrl: true, focus: '.dc-wb-surface' });
      await checkSoon(async () => (await p.guest('return !!doc.querySelector(".dc-wb-find-replace:not([hidden])")')), `${tag}: Ctrl+H opens the bar with Replace`);
      await typeFind(p, 'launch');
      await countIs(p, '1 of 9', tag);
      check(await p.guest('return doc.querySelector(".dc-wb-find-act[aria-label=\\"Replace\\"]").disabled === false'), `${tag}: Replace is ready once there is a match`);
      await p.type('.dc-wb-find-with', 'start');
      await p.shot(`${tag}-01-ready`);
      // Replace one: the current match only, then the next one is current.
      await p.click('.dc-wb-find-act[aria-label="Replace"]');
      await saved(p, `${tag}: one replaced`);
      check(plain((await fileItem(p, 'find-board', 'tx_head')).text) === 'start plan', `${tag}: Replace changed the current match (${plain((await fileItem(p, 'find-board', 'tx_head')).text)})`);
      check(plain((await fileItem(p, 'find-board', 'sec_launch')).title) === 'Launch week', `${tag}: and no other`);
      await checkSoon(async () => (await countOf(p)).endsWith('of 8'), `${tag}: eight are left (${await countOf(p)})`);
      check((await msgOf(p)) === 'Replaced 1 in 1 item.', `${tag}: it says what it did (${await msgOf(p)})`);
      await p.guest(`${ED}.doc.undo(); return true`);
      await saved(p, `${tag}: undo`);
      check(JSON.stringify((await fileBoard(p, 'find-board')).pages) === before, `${tag}: one Undo puts the board back exactly`);
      await checkSoon(async () => (await countOf(p)).endsWith('of 9'), `${tag}: and the count follows (${await countOf(p)})`);
      // Replace all: every match on the page but the locked one, one undo step.
      await p.click('.dc-wb-find-act[aria-label="Replace all"]');
      await saved(p, `${tag}: all replaced`);
      await checkSoon(async () => (await msgOf(p)) === 'Replaced 8 in 7 items. Skipped 1 in a locked item.', `${tag}: the summary is in plain words (${await msgOf(p)})`);
      check(plain((await fileItem(p, 'find-board', 'st_lock')).text) === 'Locked launch note', `${tag}: the locked note is untouched`);
      check(plain((await fileItem(p, 'find-board', 'st_b')).text) === 'Café start party and the cafe menu', `${tag}: words are replaced inside a longer text (${plain((await fileItem(p, 'find-board', 'st_b')).text)})`);
      check(plain((await fileItem(p, 'find-board', 'st_after1')).text) === 'Launch retro on Friday', `${tag}: the other page is left alone when only this page was searched`);
      const cells = (await fileItem(p, 'find-board', 'tb_dates')).rows.flat().map((c) => plain(typeof c === 'object' && c !== null && 'text' in c ? c.text : c));
      check(cells.includes('start review') && cells.includes('start'), `${tag}: table cells are replaced (${cells})`);
      await p.shot(`${tag}-02-all`);
      await p.guest(`${ED}.doc.undo(); return true`);
      await saved(p, `${tag}: undo all`);
      check(JSON.stringify((await fileBoard(p, 'find-board')).pages) === before, `${tag}: one Undo puts back all eight`);
      // Replace with nothing deletes the words.
      await clearField(p, '.dc-wb-find-with');
      await p.click('.dc-wb-find-act[aria-label="Replace all"]');
      await saved(p, `${tag}: replaced with nothing`);
      check(plain((await fileItem(p, 'find-board', 'st_a')).text) === ' email goes out Tuesday', `${tag}: an empty replacement removes the words (${JSON.stringify(plain((await fileItem(p, 'find-board', 'st_a')).text))})`);
      await p.guest(`${ED}.doc.undo(); return true`);
      await saved(p, `${tag}: undo`);
      // The place was on the locked note when the replace ran, and it stays there after the Undo: Enter in the
      // replacement field replaces the current match, and a locked one says why nothing changed.
      await p.type('.dc-wb-find-with', 'go');
      await countIs(p, '7 of 9', `${tag} (the place stays on the same words through the replace and its Undo)`);
      await p.key('Enter', { code: 'Enter', focus: '.dc-wb-find-with' });
      await checkSoon(async () => (await msgOf(p)) === 'Nothing was replaced. Skipped 1 in a locked item.', `${tag}: a locked match is not replaced and the bar says why (${await msgOf(p)})`);
      check(plain((await fileItem(p, 'find-board', 'st_lock')).text) === 'Locked launch note', `${tag}: the locked note is still as it was`);
      // Enter steps on to an unlocked match, and Enter in the replacement field replaces it.
      await p.key('Enter', { code: 'Enter', focus: '.dc-wb-find-input' });
      await countIs(p, '8 of 9', tag);
      await p.key('Enter', { code: 'Enter', focus: '.dc-wb-find-with' });
      await saved(p, `${tag}: Enter replaced one`);
      await checkSoon(async () => (await msgOf(p)) === 'Replaced 1 in 1 item.', `${tag}: Enter in the replacement field replaces the current match (${await msgOf(p)})`);
      await p.close();
    }

    // ------------------------------------------------------------ cap
    if (part('cap')) {
      const tag = `page-1400-${theme}-wb-find-cap`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'many-board');
      await findKey(p);
      await typeFind(p, 'note');
      await countIs(p, '1 of 500+', tag);
      check((await msgOf(p)) === 'More matches than shown. Narrow the search.', `${tag}: the plain sentence about narrowing the search (${await msgOf(p)})`);
      await p.key('Enter', { code: 'Enter', shift: true, focus: '.dc-wb-find-input' });
      await countIs(p, '500 of 500+', `${tag} (Shift+Enter wraps to the last shown)`);
      await sleep(600);
      await p.shot(`${tag}-01-cap`);
      await typeFind(p, 'note 600');
      await countIs(p, '1 of 1', `${tag} (a narrower search)`);
      check((await msgOf(p)) === '', `${tag}: and the sentence goes`);
      await p.close();
    }

    // ------------------------------------------------------------ rail
    if (part('rail')) {
      for (const width of [320, 480]) {
        const tag = `rail-${width}-${theme}-wb-find`;
        console.log(tag);
        const p = await open('panel', width, 780, theme, tag);
        await openBoard(p, 'find-board');
        await findKey(p);
        await checkSoon(() => barOpen(p), `${tag}: Ctrl+F opens the bar`);
        await typeFind(p, 'launch');
        await countIs(p, '1 of 9', tag);
        const boxes = () =>
          p.guest(`const r = (el) => { if (!el || el.hidden) return null; const b = el.getBoundingClientRect(); return b.width === 0 ? null : { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
            const f = doc.querySelector('.dc-wb-frame'); const fr = f.getBoundingClientRect();
            return { frame: { l: fr.left, r: fr.right, t: fr.top, b: fr.bottom }, bar: r(doc.querySelector('.dc-wb-find-panel')),
              others: [...doc.querySelectorAll('.dc-wb-top > *, .dc-wb-format, .dc-wb-notice, .dc-wb-zoom, .dc-wb-toolbar')].map((n) => ({ cls: n.className, box: r(n) })).filter((x) => x.box) };`);
        const hit = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
        let m = await boxes();
        check(m.bar !== null && m.bar.l >= m.frame.l && m.bar.r <= m.frame.r, `${tag}: the bar fits the rail (${JSON.stringify(m.bar)} in ${m.frame.l}..${m.frame.r})`);
        check(m.others.every((o) => !hit(m.bar, o.box)), `${tag}: it covers neither the top row nor the toolbar (${m.others.filter((o) => hit(m.bar, o.box)).map((o) => o.cls)})`);
        await p.shot(`${tag}-01-find`);
        // With an item selected the format row is on show: the bar stays clear of it.
        await sleep(500);
        m = await boxes();
        check(m.others.every((o) => !hit(m.bar, o.box)), `${tag}: with an item selected it still covers nothing (${m.others.filter((o) => hit(m.bar, o.box)).map((o) => o.cls)})`);
        await p.shot(`${tag}-02-selected`);
        // Replace row and the longest message.
        await p.click('.dc-wb-find-expand');
        await p.type('.dc-wb-find-with', 'start');
        await p.click('.dc-wb-find-act[aria-label="Replace all"]');
        await saved(p, `${tag}: replaced`);
        await sleep(300);
        m = await boxes();
        check(m.bar.l >= m.frame.l && m.bar.r <= m.frame.r, `${tag}: with Replace and the summary it still fits (${JSON.stringify(m.bar)})`);
        check(m.others.every((o) => !hit(m.bar, o.box)), `${tag}: and covers nothing (${m.others.filter((o) => hit(m.bar, o.box)).map((o) => o.cls)})`);
        await p.shot(`${tag}-03-replaced`);
        await typeFind(p, 'retro');
        await sleep(300);
        await p.shot(`${tag}-04-none`);
        await p.close();
      }
    }

    // ------------------------------------------------------------ phone
    if (part('phone')) {
      const tag = `phone-390-${theme}-wb-find`;
      console.log(tag);
      const p = await open('panel', PHONE.width, PHONE.height, theme, tag, { device: PHONE.device });
      await openBoard(p, 'find-board');
      await findKey(p);
      await checkSoon(() => barOpen(p), `${tag}: Ctrl+F opens the bar`);
      await typeFind(p, 'launch');
      await countIs(p, '1 of 9', tag);
      await p.click('.dc-wb-find-expand');
      const small = await p.guest('return [...doc.querySelectorAll(".dc-wb-find button:not([hidden]), .dc-wb-find input")].filter((n) => n.getBoundingClientRect().width > 0).map((n) => ({ name: n.getAttribute("aria-label"), h: Math.round(n.getBoundingClientRect().height) })).filter((x) => x.h < 44)');
      check(small.length === 0, `${tag}: every button and field is 44 px tall (${JSON.stringify(small)})`);
      const fits = await p.guest('const b = doc.querySelector(".dc-wb-find-panel").getBoundingClientRect(); return b.left >= 0 && b.right <= window.innerWidth');
      check(fits, `${tag}: the bar fits the phone`);
      await p.shot(`${tag}-01-find`);
      await p.close();
    }
  }

  // ------------------------------------------------------------ a match inside a mind map topic
  if (part('topic')) {
    const tag = 'page-1400-dark-wb-find-topic';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await openBoard(p, 'topic-board');
    await findKey(p);
    await typeFind(p, 'zebra');
    await countIs(p, '1 of 2', tag);
    const focus = () => p.guest(`return ${ED}.tools.mindmap.focus()`);
    await checkSoon(async () => JSON.stringify(await focus()) === '{"map":"mm_plan","topic":"tp_a1"}', `${tag}: a match in a topic selects that topic of its map (${JSON.stringify(await focus())})`);
    await stepTo(p, 'Enter', false, '2 of 2', tag);
    await checkSoon(async () => (await focus()) === null && (await selectionOf(p))[0] === 'st_far', `${tag}: the next match, a sticky, leaves no topic selected (${JSON.stringify(await focus())})`);
    await p.shot(`${tag}-01`);
    await p.close();
  }

  // ------------------------------------------------------------ reduced motion
  if (part('motion')) {
    const tag = 'page-1400-dark-wb-find-motion';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await openBoard(p, 'find-board');
    await findKey(p);
    await checkSoon(() => barOpen(p), `${tag}: Ctrl+F opens the bar`);
    check((await p.guest('return getComputedStyle(doc.querySelector(".dc-wb-find-panel")).animationName')) === 'none', `${tag}: the bar does not slide in under reduced motion`);
    await typeFind(p, 'launch');
    await countIs(p, '1 of 9', tag);
    await p.guest(`${ED}.view.setCamera({ x: -3000, y: -3000, scale: 1 }); return true`);
    await sleep(200);
    await p.key('Enter', { code: 'Enter', focus: '.dc-wb-find-input' });
    await countIs(p, '2 of 9', tag);
    await sleep(60);
    check(inView(await placed(p, 'sec_launch')), `${tag}: the camera has already moved to the match (${JSON.stringify(await placed(p, 'sec_launch'))})`);
    await p.close();
  }

  // ------------------------------------------------------------ forced colours
  if (part('forced')) {
    const tag = 'page-1400-dark-wb-find-forced';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
    await openBoard(p, 'find-board');
    await findKey(p);
    await checkSoon(() => barOpen(p), `${tag}: Ctrl+F opens the bar`);
    await typeFind(p, 'launch');
    await countIs(p, '1 of 9', tag);
    const border = await p.guest('const cs = getComputedStyle(doc.querySelector(".dc-wb-find-panel")); return cs.borderTopStyle + " " + cs.borderTopWidth');
    check(border.startsWith('solid') && border !== 'solid 0px', `${tag}: the bar keeps its border (${border})`);
    await p.click('.dc-wb-find-opt[aria-label="Match case"]');
    const pressed = await p.guest('const cs = getComputedStyle(doc.querySelector(".dc-wb-find-opt[aria-pressed=true]")); return cs.outlineStyle + " " + cs.outlineWidth');
    check(pressed.startsWith('solid') && pressed !== 'solid 0px', `${tag}: a toggle that is on shows it without colour (${pressed})`);
    await p.key('Tab', { code: 'Tab', focus: '.dc-wb-find-input' });
    const ring = await p.guest('const a = doc.activeElement; const cs = getComputedStyle(a); return (a.getAttribute("aria-label") ?? a.className) + " " + a.matches(":focus-visible") + " " + cs.outlineStyle + " " + cs.outlineWidth');
    check(/ true solid [1-9]/.test(ring), `${tag}: a focused button has a ring (${ring})`);
    await p.shot(`${tag}-01`);
    await p.close();
  }

  // ------------------------------------------------------------ perf
  if (part('perf')) {
    const tag = 'page-1400-dark-wb-find-perf';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await p.host(`${ITEM}.seed(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"reference-board\\"]")', 'the reference board in the library');
    await openBoard(p, 'reference-board');
    await p.guest(`${ED}.view.setCamera({ x: 40, y: 20, scale: 0.155 }); return true`);
    await p.waitFor(`const s = ${ED}.view.stats(); const a = s.tiles.drawn; return new Promise((r) => setTimeout(() => r(${ED}.view.stats().tiles.drawn === a ? true : null), 250))`, 'tiles to settle', 30000);
    await p.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const gaps = (kind, ms) =>
      p.guest(`
        const v = ${ED}.view; const el = v.element; const r = el.getBoundingClientRect(); const input = doc.querySelector('.dc-wb-find-input');
        const out = []; let last = 0; let i = 0; const start = performance.now();
        return new Promise((resolve) => {
          const step = (t) => {
            if (last) out.push(t - last);
            last = t; i += 1;
            if (${JSON.stringify(kind)} === 'step') { if (i % 8 === 0) input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: (i / 8) % 2 === 0, bubbles: true, cancelable: true })); }
            else el.dispatchEvent(new WheelEvent('wheel', { deltaX: 14 * Math.sin(i / 20), deltaY: 9 * Math.cos(i / 30), clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true }));
            if (performance.now() - start < ${ms}) requestAnimationFrame(step); else setTimeout(() => resolve(out), 400);
          };
          requestAnimationFrame(step);
        });`);
    const base = p95(await gaps('pan', 3000));
    console.log(`  pan with the bar closed at CPU x4 (the same machine, for comparison): frame interval p95 ${round(base)} ms`);
    await p.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await findKey(p);
    await checkSoon(() => barOpen(p), `${tag}: Ctrl+F opens the bar on 3,000 items`);
    const t0 = Date.now();
    await typeFind(p, 'pilot');
    await checkSoon(async () => /^\d+ of 500\+$/.test(await countOf(p)), `${tag}: the search finishes (${await countOf(p)})`, 20000);
    console.log(`  3,000 items, "pilot": ${await countOf(p)} after ${Date.now() - t0} ms (typing wait included)`);
    await p.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    for (const kind of ['step', 'pan']) {
      const list = await gaps(kind, 4000);
      const gap = p95(list);
      console.log(`  ${kind} with the bar open at CPU x4: ${list.length} frames, frame interval p95 ${round(gap)} ms`);
      check(gap <= 20, `${tag}: ${kind} frame p95 ${round(gap)} ms <= 20 at CPU x4`);
    }
    await p.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await sleep(500);
    await p.shot(`${tag}-01`);
    await p.close();
  }
};
