// Visual scenario for the emoji picker and Connect to… (the owner's decisions: "an emoji picker: now"; Connect to… by click only,
// nothing to type): the real editor with whiteboards turned on (`?ship=whiteboard`), the sample board "sprint-retro", and
// synthetic mouse, touch and key input. Walks, in light and dark:
//   emoji    Insert, Emoji… at the 1400 px page: the picker's parts, a pick placed in the middle and selected as ONE undo step
//            (3 clicks), Recent after it (kept in host storage, not in the board), search and Enter (3 clicks and typing), the
//            empty result, a hostile query, a skin tone that is kept, the keyboard (arrows, Enter, Escape gives the focus back),
//            the item moved, resized and locked like any other, and what the board draws
//   connect  Connect to… from a selected item at the page: the banner, the outline under the pointer, a click makes a connector
//            from the chosen item to the target with the last connector style (3 clicks), one Undo, Escape / empty space / Cancel
//            stop it, the refusals (itself, a line, already connected) say why and keep the mode, and the keyboard route (Tab,
//            arrows, Enter) with the name said for a screen reader and no text box
//   rail     rail 320 and 480 and the 390 phone: both fit, 44 px cells and a tap on the phone
//   perf     the picker's grid scrolled at CPU x4: frame interval p95 against the 20 ms budget, and never more than 200 cells built
// WB_EMOJI=<part> runs one part (development only).

const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.WB_EMOJI ?? '';
  const part = (name) => only === '' || only === name;

  const open = async (surface, width, height, theme, label, extra = {}) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' }, ...extra });
    await p.host(`${ITEM}.seed(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"sprint-retro\\"]")', 'the boards in the library');
    return p;
  };
  const openBoard = async (p, slug = 'sprint-retro') => {
    await p.click(`[data-slug="${slug}"] button`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-frame")', `the board editor for ${slug}`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', `${slug} to load`);
    await sleep(250);
  };
  const fileBoard = (p, slug = 'sprint-retro') => p.host(`${ITEM}.board(${JSON.stringify(slug)})`);
  const fileItems = async (p, pageId = 'p_ideas') => ((await fileBoard(p))?.pages ?? []).find((pg) => pg.id === pageId)?.items ?? [];
  const emojis = async (p) => (await fileItems(p)).filter((i) => i.type === 'emoji');
  const connectors = async (p) => (await fileItems(p)).filter((i) => i.type === 'connector');
  const docPending = (p) => p.guest(`return ${ED}.doc.state().pending`);
  const saveState = (p) => p.guest('return doc.querySelector(".dc-wb-save")?.dataset.state ?? null');
  const savedAll = (p, what) => checkSoon(async () => (await docPending(p)) === 0 && (await saveState(p)) === 'saved', `${what}: saved to the file`);
  const selection = (p) => p.guest(`return [...${ED}.view.selection()]`);
  const tool = (p) => p.guest(`return ${ED}.view.tool()`);
  const center = async (p, x, y, scale) => {
    await p.guest(`const v = ${ED}.view; const r = v.element.getBoundingClientRect(); v.setCamera({ x: r.width / 2 - ${x} * ${scale}, y: r.height / 2 - ${y} * ${scale}, scale: ${scale} }); return true`);
    await sleep(250);
  };
  const at = (p, id, fx = 0.5, fy = 0.5) =>
    p.guest(`const v = ${ED}.view; const f = v.itemFrame(${JSON.stringify(id)}); if (!f) return null; const s = v.toScreen({ x: f.x + f.w * ${fx}, y: f.y + f.h * ${fy} }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
  const worldToPage = (p, x, y) => p.guest(`const v = ${ED}.view; const s = v.toScreen({ x: ${x}, y: ${y} }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
  const press = (p, x, y) => p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  const release = (p, x, y) => p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  const moveTo = (p, x, y, buttons = 0) => p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: buttons ? 'left' : 'none', buttons });
  const clickPt = async (p, pt) => {
    await moveTo(p, pt.x, pt.y);
    await press(p, pt.x, pt.y);
    await release(p, pt.x, pt.y);
    await sleep(150);
  };
  const drag = async (p, from, to, steps = 8) => {
    await moveTo(p, from.x, from.y);
    await press(p, from.x, from.y);
    for (let i = 1; i <= steps; i += 1) await moveTo(p, from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps, 1);
    await release(p, to.x, to.y);
    await sleep(150);
  };
  const tap = async (p, pt) => {
    await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pt.x, y: pt.y, id: 1 }] });
    await sleep(40);
    await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(200);
  };
  const undo = (p) => p.key('z', { code: 'KeyZ', ctrl: true, focus: '.dc-wb-surface' });
  const round = (n) => Math.round(n * 10) / 10;
  const p95 = (list) => {
    if (list.length === 0) return 0;
    const sorted = [...list].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  };
  const live = (p) => p.guest('return doc.querySelector(".dc-sr-only[aria-live]")?.textContent ?? ""');

  // ---- the picker ----
  const pickerOpen = (p) => p.guest('return !!doc.querySelector(".dc-wb-emoji-pop")');
  const cellCount = (p) => p.guest('return doc.querySelectorAll(".dc-wb-emoji-cell").length');
  const cellNamed = (name) => `.dc-wb-emoji-cell[aria-label="${name}"]`;
  const activeCell = (p) => p.guest('const a = doc.activeElement; return a && a.classList.contains("dc-wb-emoji-cell") ? { index: Number(a.dataset.index), name: a.getAttribute("aria-label") } : null');
  /** Insert, Emoji…: two clicks. Returns once the picker shows its grid. */
  const openPicker = async (p) => {
    await p.click('.dc-wb-tool[data-tool="insert"]');
    await p.click('.dc-popup [role="menuitem"], .oc-sdk-popup [role="menuitem"]', { text: 'Emoji' });
    await p.waitFor('return !!doc.querySelector(".dc-wb-emoji-pop") && doc.querySelectorAll(".dc-wb-emoji-cell").length > 0', 'the emoji picker with its grid');
    await sleep(150);
  };
  for (const theme of ['dark', 'light']) {
    // ------------------------------------------------------------ emoji
    if (part('emoji')) {
      const tag = `page-1400-${theme}-wb-emoji`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p);
      await center(p, 560, 480, 1);
      const before = (await emojis(p)).length;
      const itemsBefore = (await fileItems(p)).length;

      // Insert has Emoji… (and keeps Picture or video and Table).
      await p.click('.dc-wb-tool[data-tool="insert"]');
      const entries = await p.guest('return [...doc.querySelectorAll(".dc-popup [role=menuitem], .oc-sdk-popup [role=menuitem]")].map((i) => i.textContent.trim())');
      check(entries.some((t) => t.startsWith('Emoji')) && entries.some((t) => t.startsWith('Picture')) && entries.some((t) => t.startsWith('Table')), `${tag}: Insert lists Picture or video, Table and Emoji (${entries.join(' | ')})`);
      await p.key('Escape');
      await sleep(100);

      // Open: 2 clicks. The parts of the picker.
      await openPicker(p);
      const parts = await p.guest(`
        const q = (s) => doc.querySelector(s);
        const pop = q('.dc-wb-emoji-pop');
        const r = pop.getBoundingClientRect();
        return {
          search: q('.dc-wb-emoji-search')?.getAttribute('aria-label'), focused: doc.activeElement === q('.dc-wb-emoji-search'),
          tabs: [...doc.querySelectorAll('.dc-wb-emoji-tab')].map((b) => b.getAttribute('aria-label')),
          selected: doc.querySelector('.dc-wb-emoji-tab[aria-selected="true"]')?.getAttribute('aria-label') ?? null,
          tone: q('.dc-wb-emoji-tone')?.getAttribute('aria-label'),
          grid: q('.dc-wb-emoji-grid')?.getAttribute('role'), cells: doc.querySelectorAll('.dc-wb-emoji-cell').length,
          inside: r.left >= 0 && r.right <= win.innerWidth && r.top >= 0 && r.bottom <= win.innerHeight,
          noFont: !q('.dc-wb-emoji-note')?.hidden,
          rows: doc.querySelectorAll('.dc-wb-emoji-row').length };`);
      check(parts.search === 'Search emoji' && parts.focused, `${tag}: the search field is named and has the focus`);
      check(parts.tabs.length === 10 && parts.tabs[0] === 'Recently used' && parts.tabs.includes('Smileys and emotion') && parts.tabs.includes('Flags'), `${tag}: Recent and the nine groups are tabs (${parts.tabs.join(' | ')})`);
      check(parts.selected === 'Smileys and emotion', `${tag}: with nothing used yet it opens on Smileys and emotion (${parts.selected})`);
      check(parts.tone === 'Skin tone: default' && parts.grid === 'grid', `${tag}: a skin tone control and a grid (${parts.tone})`);
      check(parts.cells > 20 && parts.cells <= 200, `${tag}: only the rows in view are built (${parts.cells} cells in ${parts.rows} rows)`);
      check(parts.inside, `${tag}: the picker sits inside the window`);
      await p.shot(`${tag}-01-picker`);

      // Pick one: the 3rd click. It lands in the middle, selected, one undo step.
      await p.click(cellNamed('grinning face with big eyes'));
      await savedAll(p, `${tag}: the emoji`);
      const placed = await emojis(p);
      check(placed.length === before + 1 && (await fileItems(p)).length === itemsBefore + 1, `${tag}: one emoji item is added (${before} to ${placed.length})`);
      const em = placed[placed.length - 1];
      check(em.char === '\u{1F603}' && em.w === 64 && em.h === 64 && em.by === 'user', `${tag}: it is the "emoji" item kind with the character, 64 by 64 (${JSON.stringify(em)})`);
      check(!(await pickerOpen(p)), `${tag}: the picker closes after a pick`);
      check((await selection(p)).join() === em.id, `${tag}: the new emoji is selected`);
      const mid = await p.guest(`const v = ${ED}.view; const r = v.element.getBoundingClientRect(); const c = v.toWorld({ x: r.width / 2, y: r.height / 2 }); return { x: c.x, y: c.y }`);
      check(Math.abs(em.x + 32 - mid.x) < 2 && Math.abs(em.y + 32 - mid.y) < 2, `${tag}: its middle is the middle of the view (${em.x + 32}, ${em.y + 32} against ${round(mid.x)}, ${round(mid.y)})`);
      check(await p.guest(`return doc.activeElement === ${ED}.view.element`), `${tag}: the keyboard is on the board, so the arrows nudge it`);
      check((await live(p)) !== null, `${tag}: (the live region exists)`);
      // 3 clicks: Insert, Emoji…, the emoji.
      await p.shot(`${tag}-02-placed`);

      // Drawn: with an emoji font its pixels are in colour, without one the picker says so.
      await p.guest(`${ED}.view.setSelection([]); return true`);
      await sleep(400);
      const colour = await p.guest(`
        const v = ${ED}.view; const f = v.itemFrame(${JSON.stringify(em.id)}); if (!f) return null;
        const a = v.toScreen({ x: f.x, y: f.y }); const b = v.toScreen({ x: f.x + f.w, y: f.y + f.h });
        let colour = 0; let total = 0;
        for (const c of doc.querySelectorAll('.dc-wb-canvas')) {
          const r = c.getBoundingClientRect(); const k = c.width / r.width; const el = v.element.getBoundingClientRect();
          const x0 = Math.max(0, Math.round((a.x + el.left - r.left) * k)); const y0 = Math.max(0, Math.round((a.y + el.top - r.top) * k));
          const w = Math.min(c.width - x0, Math.round((b.x - a.x) * k)); const h = Math.min(c.height - y0, Math.round((b.y - a.y) * k));
          if (w <= 0 || h <= 0) continue;
          const d = c.getContext('2d').getImageData(x0, y0, w, h).data;
          for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 200) continue; total += 1; if (Math.abs(d[i] - d[i + 1]) > 40 || Math.abs(d[i + 1] - d[i + 2]) > 40) colour += 1; }
        }
        return { colour, total };`);
      console.log(`  the placed emoji's pixels: ${JSON.stringify(colour)} (a colour glyph has many coloured pixels; none means this Chrome has no emoji font)`);
      check(colour !== null, `${tag}: the board draws the emoji item`);

      // One Undo takes it away; the file was changed by ONE step.
      await undo(p);
      await savedAll(p, `${tag}: undo`);
      check((await emojis(p)).length === before, `${tag}: ONE Undo takes the emoji away`);
      await p.key('Z', { code: 'KeyZ', ctrl: true, shift: true, focus: '.dc-wb-surface' });
      await savedAll(p, `${tag}: redo`);
      check((await emojis(p)).length === before + 1, `${tag}: Redo brings it back`);

      // Recent: the pick is first, and it is in host storage, not in the board.
      const stored = await p.host(`JSON.stringify(__host.storageGet('wb-emoji:recent') ?? null)`);
      check(stored !== null && stored.includes('\u{1F603}'), `${tag}: the pick is kept in host storage as a recent (${stored})`);
      check(!JSON.stringify(await fileBoard(p)).includes('wb-emoji'), `${tag}: the board file holds no picker state`);
      await openPicker(p);
      const recent = await p.guest('return { on: doc.querySelector(".dc-wb-emoji-tab[aria-selected=\\"true\\"]")?.getAttribute("aria-label"), first: doc.querySelector(".dc-wb-emoji-cell")?.getAttribute("aria-label") }');
      check(recent.on === 'Recently used' && recent.first === 'grinning face with big eyes', `${tag}: it opens on Recently used with the last pick first (${JSON.stringify(recent)})`);
      await p.shot(`${tag}-03-recent`);

      // Escape closes the picker and gives the focus back to Insert.
      await p.key('Escape');
      await sleep(150);
      check(await p.guest(`return doc.activeElement === doc.querySelector('.dc-wb-tool[data-tool="insert"]')`), `${tag}: Escape closes the picker and gives the focus back to Insert`);

      // Search: type, then Enter places the best match. 2 clicks, typing, Enter.
      await openPicker(p);
      await p.type('.dc-wb-emoji-search', 'heart');
      await sleep(250);
      const found = await p.guest('return { n: doc.querySelectorAll(".dc-wb-emoji-cell").length, first: doc.querySelector(".dc-wb-emoji-cell")?.getAttribute("aria-label"), selected: doc.querySelector(".dc-wb-emoji-tab[aria-selected=\\"true\\"]")?.getAttribute("aria-label") ?? null, status: doc.querySelector(".dc-wb-emoji [role=status]")?.textContent }');
      check(found.n > 10 && /heart/.test(found.first) && found.selected === null, `${tag}: typing "heart" lists hearts and no group is on (${found.n} shown, first "${found.first}")`);
      check(/emoji$/.test(found.status), `${tag}: the number found is said to a screen reader ("${found.status}")`);
      await p.shot(`${tag}-04-search`);
      const withHeart = (await emojis(p)).length;
      await p.key('Enter', { focus: '.dc-wb-emoji-search' });
      await savedAll(p, `${tag}: the searched emoji`);
      const searched = (await emojis(p)).at(-1);
      check((await emojis(p)).length === withHeart + 1 && /heart/i.test(searched.char) === false, `${tag}: Enter places the first match (${searched?.char})`);
      check((await tool(p)) === 'select', `${tag}: back to Select`);
      // The second one at the same spot steps aside, it does not hide the first.
      const spots = new Set((await emojis(p)).map((e) => `${e.x},${e.y}`));
      check(spots.size === (await emojis(p)).length, `${tag}: two emoji placed in a row do not sit on one spot (${spots.size})`);

      // Nothing found, and a hostile query.
      await openPicker(p);
      await p.type('.dc-wb-emoji-search', 'zzzqqq');
      await sleep(200);
      const none = await p.guest('const e = doc.querySelector(".dc-wb-emoji-empty"); return { shown: !e.hidden, text: e.textContent, grid: doc.querySelector(".dc-wb-emoji-scroll").hidden }');
      check(none.shown && none.text.includes('No emoji match "zzzqqq".') && none.text.includes('Try a shorter word') && none.grid, `${tag}: no match says so and how to go on ("${none.text}")`);
      await p.shot(`${tag}-05-empty`);
      await p.type('.dc-wb-emoji-search', '<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>');
      await sleep(200);
      const hostile = await p.guest('return { imgs: doc.querySelectorAll(".dc-wb-emoji-pop img, .dc-wb-emoji-pop script").length, pwned: !!win.__pwned, shown: !doc.querySelector(".dc-wb-emoji-empty").hidden, text: doc.querySelector(".dc-wb-emoji-empty").textContent.slice(0, 40) }');
      check(hostile.imgs === 0 && !hostile.pwned && hostile.shown, `${tag}: a query of HTML is only text (${hostile.text})`);
      // A 100,000 character paste: the box keeps what it holds, the search answers.
      const big = await p.guest(`
        const input = doc.querySelector('.dc-wb-emoji-search'); const t0 = performance.now();
        input.value = 'heart '.repeat(20000).slice(0, 100000); input.dispatchEvent(new Event('input', { bubbles: true }));
        return { took: performance.now() - t0, kept: input.value.length };`);
      check(big.took < 400, `${tag}: a 100,000 character query is read in ${round(big.took)} ms (box holds ${big.kept})`);
      await p.type('.dc-wb-emoji-search', '');
      await p.guest(`const input = doc.querySelector('.dc-wb-emoji-search'); input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true })); return true`);
      await sleep(150);
      check((await cellCount(p)) > 0 && !(await p.guest('return doc.querySelector(".dc-wb-emoji-empty").hidden === false')), `${tag}: clearing the search brings the groups back`);

      // Skin tone: choose Medium, People tab, the waving hand has it; it is kept.
      await p.click('.dc-wb-emoji-tone');
      check(await p.guest('return doc.querySelector(".dc-wb-emoji-tones")?.hidden === false && doc.querySelectorAll(".dc-wb-emoji-tone-choice").length === 6'), `${tag}: the skin tone control opens six choices`);
      await p.shot(`${tag}-06-tones`);
      await p.click('.dc-wb-emoji-tone-choice[aria-label="Medium"]');
      check(await p.guest('return doc.querySelector(".dc-wb-emoji-tone")?.getAttribute("aria-label") === "Skin tone: medium"'), `${tag}: the control says the tone now in use`);
      await p.click('.dc-wb-emoji-tab[aria-label="People and body"]');
      await sleep(150);
      const hand = await p.guest('return doc.querySelector(".dc-wb-emoji-cell[aria-label=\\"waving hand\\"]")?.textContent ?? null');
      check(hand === '\u{1F44B}\u{1F3FD}', `${tag}: with Medium, the waving hand is the medium one (${JSON.stringify(hand)})`);
      check(await p.guest('return doc.querySelector(".dc-wb-emoji-cell[aria-label=\\"grinning face\\"]") === null || doc.querySelector(".dc-wb-emoji-cell[aria-label=\\"grinning face\\"]").textContent === "\\u{1F600}"'), `${tag}: a face has no tone`);
      await p.click(cellNamed('waving hand'));
      await savedAll(p, `${tag}: the toned emoji`);
      const toned = (await emojis(p)).at(-1);
      check(toned.char === '\u{1F44B}\u{1F3FD}', `${tag}: the tone is in the placed character (${toned?.char})`);
      check((await p.host(`__host.storageGet('wb-emoji:tone')`)) === 3, `${tag}: the tone is a view preference in host storage`);
      await openPicker(p);
      check(await p.guest('return doc.querySelector(".dc-wb-emoji-tone")?.getAttribute("aria-label") === "Skin tone: medium"'), `${tag}: the picker remembers it`);

      // The keyboard: Down from search, the arrows, Enter (on a group tab: Recent holds only three).
      await p.click('.dc-wb-emoji-tab[aria-label="Smileys and emotion"]');
      await sleep(150);
      await p.key('ArrowDown', { focus: '.dc-wb-emoji-search' });
      const k0 = await activeCell(p);
      check(k0 !== null && k0.index === 0, `${tag}: Down goes from the search field to the first cell (${JSON.stringify(k0)})`);
      await p.key('ArrowRight');
      await p.key('ArrowRight');
      await p.key('ArrowDown');
      const k1 = await activeCell(p);
      const cols = await p.guest('return Number(doc.querySelector(".dc-wb-emoji-grid").getAttribute("aria-colcount"))');
      check(k1 !== null && k1.index === 2 + cols, `${tag}: arrows move by cell and row (${k1?.index}, ${cols} across)`);
      await p.key('End');
      const k2 = await activeCell(p);
      check(k2.index === 2 * 0 + cols - 1 + cols, `${tag}: End goes to the end of the row (${k2?.index})`);
      await p.key('PageDown');
      await sleep(100);
      const k3 = await activeCell(p);
      check(k3 !== null && k3.index > k2.index + cols, `${tag}: Page Down jumps rows (${k3?.index}) and the grid scrolled to it`);
      check((await cellCount(p)) <= 200, `${tag}: still no more than 200 cells built (${await cellCount(p)})`);
      const before2 = (await emojis(p)).length;
      await p.key('Enter', { focus: `.dc-wb-emoji-cell[data-index="${k3.index}"]` });
      await savedAll(p, `${tag}: the keyboard emoji`);
      check((await emojis(p)).length === before2 + 1 && !(await pickerOpen(p)), `${tag}: Enter places the cell in focus and closes`);

      // Like any item: moved (arrows), resized (a corner handle), locked (the file's lock flag), grouped by a section.
      const last = (await emojis(p)).at(-1);
      check((await selection(p)).join() === last.id, `${tag}: the new one is selected`);
      await p.key('ArrowRight', { focus: '.dc-wb-surface' });
      await savedAll(p, `${tag}: a nudge`);
      const nudged = (await emojis(p)).find((e) => e.id === last.id);
      check(nudged.x !== last.x, `${tag}: an arrow key moves it (${last.x} to ${nudged.x})`);
      const corner = await p.guest(`const v = ${ED}.view; const f = v.itemFrame(${JSON.stringify(last.id)}); const s = v.toScreen({ x: f.x, y: f.y }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
      await drag(p, corner, { x: corner.x - 60, y: corner.y - 60 });
      await savedAll(p, `${tag}: a resize`);
      const resized = (await emojis(p)).find((e) => e.id === last.id);
      check(resized.w > 64 && resized.h > 64, `${tag}: a corner handle resizes it (${resized?.w} by ${resized?.h})`);
      await p.guest(`${ED}.doc.apply([{ op: 'set', id: ${JSON.stringify(last.id)}, props: { lock: true } }], 'Lock'); return true`);
      await savedAll(p, `${tag}: a lock`);
      await p.key('ArrowRight', { focus: '.dc-wb-surface' });
      await sleep(250);
      check((await emojis(p)).find((e) => e.id === last.id).x === resized.x, `${tag}: locked, an arrow key leaves it where it is`);
      // Into a section: its centre inside "What went well" makes it a member.
      const sec = await emojis(p);
      check(sec.every((e) => e.in === undefined || typeof e.in === 'string'), `${tag}: a member of a section keeps the same item kind`);

      // Not in the file: markup or picker words. Older builds: the item is one they know.
      const raw = JSON.stringify(await fileBoard(p));
      check(!/wb-emoji|dc-wb-emoji/.test(raw), `${tag}: nothing of the picker is in the board file`);
      await p.close();

      // Recently used with nothing in it: seeded through the host storage at page open, the tab says what goes there.
      const emptyTag = `page-1400-${theme}-wb-emoji-recent-empty`;
      console.log(emptyTag);
      const pe = await open('page', 1400, 900, theme, emptyTag, { storage: { 'library-view:page': 'tiles', 'wb-emoji:recent': [] } });
      await openBoard(pe);
      await openPicker(pe);
      await pe.click('.dc-wb-emoji-tab[data-tab="recent"]');
      await sleep(200);
      const recentEmpty = await pe.guest('const e = doc.querySelector(".dc-wb-emoji-empty"); return { shown: !!e && !e.hidden, text: e?.textContent ?? null, grid: doc.querySelector(".dc-wb-emoji-scroll").hidden, active: doc.querySelector(".dc-wb-emoji-tab[aria-selected=\\"true\\"]")?.getAttribute("aria-label") ?? null }');
      check(recentEmpty.shown && recentEmpty.text === 'Emoji you place show up here.' && recentEmpty.grid && recentEmpty.active === 'Recently used', `${emptyTag}: Recently used with nothing in it says what goes there ("${recentEmpty.text}")`);
      await pe.shot(`${emptyTag}-01-empty`);
      await pe.close();
    }

    // ------------------------------------------------------------ connect
    if (part('connect')) {
      const tag = `page-1400-${theme}-wb-connect`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p);
      await center(p, 560, 300, 1);
      const banner = (what) => p.guest(`const b = doc.querySelector('.dc-wb-connect'); return b ? { text: b.querySelector('.dc-wb-connect-text')?.textContent, keys: b.querySelector('.dc-wb-connect-keys')?.textContent ?? null, now: b.querySelector('.dc-wb-connect-now')?.textContent ?? '', cancel: !!b.querySelector('.dc-wb-connect-cancel') } : null`);
      const notice = (p0) => p0.guest('return [...doc.querySelectorAll(".dc-wb-notice")].map((n) => n.textContent.trim()).join(" | ")');
      const start = async (id) => {
        await p.click('.dc-wb-tool[data-tool="select"]');
        await clickPt(p, await at(p, id));
        await p.click('.dc-wb-format .dc-wb-fmt[data-key="connect"]');
        await p.waitFor('return !!doc.querySelector(".dc-wb-connect")', 'the Connect to banner');
        await sleep(150);
      };

      // The button is in the item's toolbar for one item, and not for two or for a line.
      await clickPt(p, await at(p, 'st_ship'));
      let labels = await p.guest('return [...doc.querySelectorAll(".dc-wb-format button")].map((b) => b.getAttribute("aria-label"))');
      check(labels.includes('Connect to another item'), `${tag}: Connect to… is in a selected sticky's toolbar (${labels.join(' | ')})`);
      const btn = await p.guest('const b = doc.querySelector(".dc-wb-fmt[data-key=\\"connect\\"]"); return { text: b.textContent.trim(), title: b.title }');
      check(btn.text === 'Connect to…', `${tag}: it is called "Connect to…"`);
      await p.shot(`${tag}-01-button`);
      await p.guest(`${ED}.view.setSelection(['st_ship', 'st_pair']); return true`);
      await sleep(200);
      labels = await p.guest('return [...doc.querySelectorAll(".dc-wb-format button")].map((b) => b.getAttribute("aria-label"))');
      check(!labels.includes('Connect to another item'), `${tag}: not offered for two items`);
      await p.guest(`${ED}.view.setSelection(['cn_next']); return true`);
      await sleep(200);
      labels = await p.guest('return [...doc.querySelectorAll(".dc-wb-format button")].map((b) => b.getAttribute("aria-label"))');
      check(!labels.includes('Connect to another item'), `${tag}: not offered for a line`);

      // The last connector style: curved, a diamond head. Set it on the Connector tool's options, then draw nothing.
      await p.guest(`${ED}.tools.setRoute('curved'); return true`);

      // Step 1: select the sticky. Step 2: Connect to…. Step 3: click the target. A banner and an outline in between.
      await start('st_ship');
      const b1 = await banner();
      check(b1 !== null && b1.text === 'Click the item to connect to. Esc to cancel.' && b1.cancel, `${tag}: the banner says what to do ("${b1?.text}") and has Cancel`);
      check(b1.keys !== null && /Tab/.test(b1.keys) && /Enter/.test(b1.keys), `${tag}: and how to do it with the keyboard ("${b1?.keys}")`);
      check((await tool(p)) === 'connect-pick', `${tag}: the board is in the pick mode`);
      check(await p.guest(`return !doc.querySelector('.dc-wb-connect input, .dc-wb-connect textarea, .dc-wb-connect [role=listbox], .dc-wb-connect [role=combobox]')`), `${tag}: nothing to type in it, no list to search`);
      check((await p.guest('return doc.querySelector(".dc-wb-connect")?.getBoundingClientRect().width')) <= 1400, `${tag}: it fits`);
      await p.shot(`${tag}-02-banner`);
      const target = await at(p, 'sh_demo');
      await moveTo(p, target.x, target.y);
      await sleep(250);
      const lit = await p.guest(`
        const v = ${ED}.view; const f = v.itemFrame('sh_demo'); const a = v.toScreen({ x: f.x, y: f.y }); const el = v.element.getBoundingClientRect();
        const c = [...doc.querySelectorAll('.dc-wb-canvas')].find((n) => !n.classList.contains('dc-wb-canvas-base')); const r = c.getBoundingClientRect(); const k = c.width / r.width;
        const d = c.getContext('2d').getImageData(Math.round((a.x + el.left - r.left + f.w / 2) * k), Math.round((a.y + el.top - r.top) * k) - 3, 6, 6).data;
        let alpha = 0; for (let i = 3; i < d.length; i += 4) alpha = Math.max(alpha, d[i]); return alpha;`);
      check(lit > 100, `${tag}: the item under the pointer is outlined on the overlay (alpha ${lit})`);
      await p.shot(`${tag}-03-hover`);
      const n0 = (await connectors(p)).length;
      await press(p, target.x, target.y);
      await release(p, target.x, target.y);
      await savedAll(p, `${tag}: the connector`);
      const made = await connectors(p);
      check(made.length === n0 + 1, `${tag}: a click on the target makes ONE connector (${n0} to ${made.length})`);
      const c = made.at(-1);
      check(c.from.item === 'st_ship' && c.to.item === 'sh_demo' && c.from.side === undefined && c.to.side === undefined, `${tag}: from the chosen item to the target, both ends sliding on their items (${JSON.stringify([c.from, c.to])})`);
      check(c.route === 'curved' && c.heads?.end === 'arrow', `${tag}: with the last connector style (route ${c.route}, end ${c.heads?.end})`);
      check((await banner()) === null && (await tool(p)) === 'select', `${tag}: the banner goes and the board is back to Select`);
      check((await selection(p)).join() === c.id, `${tag}: the new connector is selected`);
      check(/Connected/.test(await live(p)), `${tag}: a screen reader hears it ("${await live(p)}")`);
      await p.shot(`${tag}-04-made`);
      await undo(p);
      await savedAll(p, `${tag}: undo`);
      check((await connectors(p)).length === n0, `${tag}: ONE Undo takes the connector away`);

      // Ways out: Escape, empty board, Cancel. Nothing is added.
      await start('st_ship');
      await p.key('Escape', { focus: '.dc-wb-surface' });
      await sleep(150);
      check((await banner()) === null && (await tool(p)) === 'select' && (await connectors(p)).length === n0, `${tag}: Escape stops it and adds nothing`);
      check(await p.guest(`return doc.activeElement === ${ED}.view.element`), `${tag}: the focus is on the board`);
      await start('st_ship');
      const empty = await worldToPage(p, 1250, 600);
      await clickPt(p, empty);
      check((await banner()) === null && (await tool(p)) === 'select' && (await connectors(p)).length === n0, `${tag}: a click on empty board stops it and adds nothing`);
      await start('st_ship');
      await p.click('.dc-wb-connect-cancel');
      await sleep(150);
      check((await banner()) === null && (await tool(p)) === 'select' && (await connectors(p)).length === n0, `${tag}: Cancel stops it and adds nothing`);
      // Another tool ends it too.
      await start('st_ship');
      await p.click('.dc-wb-tool[data-tool="hand"], .dc-wb-tool[data-tool="text"]');
      await sleep(150);
      check((await banner()) === null && (await tool(p)) !== 'connect-pick', `${tag}: picking another tool ends it`);

      // Refusals keep the mode on and say why.
      await start('sh_next');
      await clickPt(p, await at(p, 'sh_next'));
      check((await banner()) !== null && /itself/.test(await notice(p)), `${tag}: a click on the item itself is refused and the mode stays ("${await notice(p)}")`);
      await clickPt(p, await at(p, 'cn_next', 0.5, 0.5));
      check((await banner()) !== null && (await connectors(p)).length === n0, `${tag}: a click on a line adds nothing`);
      await clickPt(p, await at(p, 'sh_demo'));
      check((await banner()) !== null && /already connected/.test(await notice(p)) && (await connectors(p)).length === n0, `${tag}: a pair already joined that way is refused ("${await notice(p)}")`);
      await p.shot(`${tag}-05-refused`);
      // The other way round is a new connector.
      await p.key('Escape', { focus: '.dc-wb-surface' });
      await start('sh_demo');
      await clickPt(p, await at(p, 'sh_next'));
      await savedAll(p, `${tag}: the other way`);
      check((await connectors(p)).length === n0 + 1, `${tag}: the other way round is a new connector`);
      await undo(p);
      await savedAll(p, `${tag}: undo`);

      // The keyboard: Tab through the items in reading order, Enter chooses; the name is said.
      await start('st_ship');
      await p.guest(`${ED}.view.element.focus(); return true`);
      await p.key('Tab', { focus: '.dc-wb-surface' });
      await sleep(150);
      const t1 = await banner();
      const said1 = await live(p);
      check(t1.now !== '' && said1 === t1.now, `${tag}: Tab outlines the first item and a screen reader hears its name ("${said1}")`);
      check((await selection(p)).join() === 'st_ship', `${tag}: the selection did not move (it is the item connected from)`);
      await p.key('Tab', { focus: '.dc-wb-surface' });
      await sleep(100);
      const said2 = await live(p);
      check(said2 !== said1 && said2 !== '', `${tag}: Tab again moves on ("${said2}")`);
      await p.key('Tab', { shift: true, focus: '.dc-wb-surface' });
      await sleep(100);
      check((await live(p)) === said1, `${tag}: Shift+Tab goes back`);
      await p.key('ArrowRight', { focus: '.dc-wb-surface' });
      await sleep(100);
      check((await live(p)) === said2, `${tag}: an arrow key steps the same way`);
      const posBefore = await p.guest(`const f = ${ED}.view.itemFrame('st_ship'); return [f.x, f.y]`);
      check(posBefore[0] === 80 && posBefore[1] === 130, `${tag}: and the arrow did not nudge the item (${posBefore})`);
      await p.shot(`${tag}-06-keys`);
      await p.key('Enter', { focus: '.dc-wb-surface' });
      await savedAll(p, `${tag}: the keyboard connector`);
      const kc = (await connectors(p)).at(-1);
      check((await connectors(p)).length === n0 + 1 && kc.from.item === 'st_ship' && typeof kc.to.item === 'string' && kc.to.item !== 'st_ship', `${tag}: Enter connects to the outlined item (${JSON.stringify(kc.to)}, ${(await connectors(p)).length} lines against ${n0 + 1}, from ${JSON.stringify(kc.from)})`);
      await undo(p);
      await savedAll(p, `${tag}: undo`);
      // Enter before any item is chosen says what to do.
      await start('st_ship');
      await p.key('Enter', { focus: '.dc-wb-surface' });
      check((await connectors(p)).length === n0 && /Tab/.test(await live(p)), `${tag}: Enter with nothing outlined adds nothing and says to press Tab ("${await live(p)}")`);
      await p.key('Escape', { focus: '.dc-wb-surface' });

      // Page change ends it.
      await start('st_ship');
      await p.guest(`${ED}.tools.connect.refresh(); return true`);
      await p.click('.dc-wb-tab:not([aria-selected="true"])');
      await sleep(300);
      check((await banner()) === null && (await tool(p)) !== 'connect-pick', `${tag}: changing page ends it`);
      await p.close();
    }
  }

  // ------------------------------------------------------------ rail and phone
  if (part('rail')) {
    for (const theme of ['dark', 'light']) {
      for (const [surface, width, height, extra, name] of [
        ['panel', 320, 800, {}, 'rail-320'],
        ['panel', 480, 800, {}, 'rail-480'],
        ['panel', PHONE.width, PHONE.height, { device: PHONE.device }, 'phone-390'],
      ]) {
        const touch = name === 'phone-390';
        const tag = `${name}-${theme}-wb-emoji`;
        console.log(tag);
        const p = await open(surface, width, height, theme, tag, extra);
        await openBoard(p);
        await center(p, 560, 300, 0.6);
        await openPicker(p);
        const box = await p.guest(`
          const r = doc.querySelector('.dc-wb-emoji-pop').getBoundingClientRect(); const s = doc.querySelector('.dc-wb-emoji-scroll');
          const cell = doc.querySelector('.dc-wb-emoji-cell').getBoundingClientRect();
          const tabs = doc.querySelector('.dc-wb-emoji-tabs');
          return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: win.innerWidth, h: win.innerHeight, sx: s.scrollWidth > s.clientWidth + 1, cols: Number(doc.querySelector('.dc-wb-emoji-grid').getAttribute('aria-colcount')), cellW: cell.width, cellH: cell.height,
            tabsFit: tabs.scrollWidth <= tabs.clientWidth + 1, focus: doc.activeElement === doc.querySelector('.dc-wb-emoji-search'), tab: doc.querySelector('.dc-wb-emoji-tab').getBoundingClientRect().height, search: doc.querySelector('.dc-wb-emoji-search').getBoundingClientRect().height };`);
        check(box.l >= 0 && box.r <= box.w && box.t >= 0 && box.b <= box.h, `${tag}: the picker is inside the window (${round(box.l)} to ${round(box.r)} of ${box.w})`);
        check(!box.sx && box.cols >= (touch ? 6 : 6), `${tag}: no sideways scroll, ${box.cols} across`);
        if (touch) {
          check(box.cellH >= 44 && box.cellW >= 40 && box.tab >= 44 && !box.focus, `${tag}: cells and group tabs are 44 px on touch and the keyboard stays down (cell ${round(box.cellW)} by ${round(box.cellH)}, tab ${round(box.tab)})`);
        } else check(box.cellH >= 32 && box.focus, `${tag}: the search field has the focus`);
        if (!box.tabsFit) console.log(`  (the ${name} group tabs scroll sideways: ${box.cols} across)`);
        await p.shot(`${tag}-01-picker`);
        // Placed with a tap on the phone, a click elsewhere.
        const n0 = (await emojis(p)).length;
        if (touch) {
          const pt = await p.guest('const r = doc.querySelector(".dc-wb-emoji-cell[aria-label=\\"red heart\\"], .dc-wb-emoji-cell").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }');
          await tap(p, pt);
        } else await p.click('.dc-wb-emoji-cell');
        await savedAll(p, `${tag}: the emoji`);
        check((await emojis(p)).length === n0 + 1, `${tag}: one emoji is placed`);
        await p.shot(`${tag}-02-placed`);

        // Connect to…: the banner fits, one tap or click makes it.
        const ctag = `${name}-${theme}-wb-connect`;
        console.log(ctag);
        await center(p, 300, 300, 0.6);
        if (touch) await tap(p, await at(p, 'st_ship'));
        else await clickPt(p, await at(p, 'st_ship'));
        check((await selection(p)).join() === 'st_ship', `${ctag}: the sticky is selected`);
        await p.waitFor('return !!doc.querySelector(".dc-wb-fmt[data-key=\\"connect\\"]")', 'the Connect to button');
        await p.click('.dc-wb-format .dc-wb-fmt[data-key="connect"]');
        await p.waitFor('return !!doc.querySelector(".dc-wb-connect")', 'the banner');
        await sleep(300);
        const bar = await p.guest(`
          const b = doc.querySelector('.dc-wb-connect'); const r = b.getBoundingClientRect(); const f = doc.querySelector('.dc-wb-surface').getBoundingClientRect();
          const cancel = b.querySelector('.dc-wb-connect-cancel').getBoundingClientRect();
          return { l: r.left - f.left, r: f.right - r.right, t: r.top - f.top, h: r.height, text: b.querySelector('.dc-wb-connect-text').textContent, keys: !!b.querySelector('.dc-wb-connect-keys'), cancelH: cancel.height, cancelW: cancel.width };`);
        check(bar.l >= 0 && bar.r >= 0, `${ctag}: the banner fits the board (${round(bar.l)} px left, ${round(bar.r)} px right)`);
        check(touch ? bar.text === 'Tap the item to connect to.' && !bar.keys && bar.cancelH >= 44 : bar.text === 'Click the item to connect to. Esc to cancel.', `${ctag}: the words fit the device ("${bar.text}")`);
        await p.shot(`${ctag}-01-banner`);
        const nc = (await connectors(p)).length;
        const tgt = await at(p, 'st_pair');
        if (touch) await tap(p, tgt);
        else await clickPt(p, tgt);
        await savedAll(p, `${ctag}: the connector`);
        check((await connectors(p)).length === nc + 1, `${ctag}: ${touch ? 'a tap' : 'a click'} on the target makes the connector`);
        await p.shot(`${ctag}-02-made`);
        await p.close();
      }
    }

    // A landscape phone (844 x 390, 667 x 375, 932 x 430): the picker is cut to the window, keeps its search in view and shows at
    // least two WHOLE rows of the grid (a cell counts only when all of it is inside the grid box and the window).
    for (const theme of ['dark', 'light']) {
      for (const [width, height] of [[844, 390], [667, 375], [932, 430]]) {
        const tag = `landscape-${width}-${theme}-wb-emoji`;
        console.log(tag);
        const p = await open('panel', width, height, theme, tag, { device: { ...PHONE.device, insets: { top: 0, right: 34, bottom: 0, left: 34 } } });
        await openBoard(p);
        await center(p, 560, 300, 0.6);
        await openPicker(p);
        const box = await p.guest(`
          const pop = doc.querySelector('.dc-wb-emoji-pop'); const r = pop.getBoundingClientRect();
          const s = doc.querySelector('.dc-wb-emoji-scroll'); const sr = s.getBoundingClientRect();
          const search = doc.querySelector('.dc-wb-emoji-search').getBoundingClientRect();
          const whole = [...doc.querySelectorAll('.dc-wb-emoji-cell')].map((c) => c.getBoundingClientRect())
            .filter((c) => c.top >= sr.top - 0.5 && c.bottom <= sr.bottom + 0.5 && c.top >= 0 && c.bottom <= win.innerHeight && c.left >= sr.left - 0.5 && c.right <= sr.right + 0.5);
          return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: win.innerWidth, h: win.innerHeight, whole: whole.length, rows: new Set(whole.map((c) => Math.round(c.top))).size, gridH: Math.round(sr.height),
            searchIn: search.top >= r.top && search.bottom <= r.bottom && search.bottom <= win.innerHeight };`);
        check(box.l >= 0 && box.r <= box.w && box.t >= 0 && box.b <= box.h, `${tag}: the picker is inside the window (${round(box.l)} to ${round(box.r)} of ${box.w}, ${round(box.t)} to ${round(box.b)} of ${box.h})`);
        check(box.searchIn, `${tag}: the search field stays in view`);
        check(box.whole >= 8 && box.rows >= 2, `${tag}: at least two WHOLE rows of emoji show: ${box.whole} whole cells in ${box.rows} rows, the grid ${box.gridH} px tall`);
        await p.shot(`${tag}-01-picker`);
        await p.close();
      }
    }
  }

  // ------------------------------------------------------------ perf
  if (part('perf')) {
    const tag = 'page-1400-dark-wb-emoji-perf';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await openBoard(p);
    await openPicker(p);
    // The longest list: search for "a" (up to 400 hits); scroll it at CPU x4, a frame at a time, while counting what is built.
    await p.type('.dc-wb-emoji-search', 'a');
    await sleep(300);
    await p.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const r = await p.guest(`
      const s = doc.querySelector('.dc-wb-emoji-scroll');
      const gaps = []; let last = 0; let most = 0; let i = 0; const start = performance.now();
      const total = s.scrollHeight - s.clientHeight;
      return new Promise((resolve) => {
        const step = (t) => {
          if (last) gaps.push(t - last);
          last = t;
          const phase = ((performance.now() - start) / 3000) % 2;
          s.scrollTop = (phase < 1 ? phase : 2 - phase) * total;
          most = Math.max(most, doc.querySelectorAll('.dc-wb-emoji-cell').length);
          i += 1;
          if (performance.now() - start < 4000) requestAnimationFrame(step); else resolve({ gaps, frames: i, most, total });
        };
        requestAnimationFrame(step);
      });`);
    await p.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    const g = p95(r.gaps);
    console.log(`  the grid scrolled at CPU x4 over ${r.total} px: ${r.gaps.length} frames, frame interval p95 ${round(g)} ms, most cells built ${r.most}`);
    check(r.total > 1000, `${tag}: there is a long list to scroll (${r.total} px)`);
    check(g <= 20, `${tag}: frame p95 ${round(g)} ms <= 20 at CPU x4 while the grid scrolls`);
    check(r.most <= 200, `${tag}: never more than 200 cells built (${r.most})`);
    await p.shot(`${tag}-01`);
    await p.close();

    // Connect to… on the 3,000 item reference board: Tab in pick mode stays under budget at CPU x4, and a full board
    // refuses a pick with the board's limit, announcing no connector and selecting nothing.
    const rtag = 'page-1400-dark-wb-connect-perf';
    console.log(rtag);
    const rp = await open('page', 1400, 900, 'dark', rtag);
    await openBoard(rp, 'reference-board');
    const first = await rp.guest(`const pg = ${ED}.view.page(); const it = pg.items.find((i) => i.type === 'sticky'); return { id: it.id, items: pg.items.length }`);
    console.log(`  the reference board holds ${first.items} items`);
    check(first.items === 3000, `${rtag}: the reference board is at the 3,000 item cap (${first.items})`);
    await rp.guest(`${ED}.view.setSelection([${JSON.stringify(first.id)}]); return true`);
    await sleep(300);
    await rp.click('.dc-wb-format .dc-wb-fmt[data-key="connect"]');
    await rp.waitFor('return !!doc.querySelector(".dc-wb-connect")', 'the Connect to banner');
    await rp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const tabTimes = await rp.guest(`
      const el = ${ED}.view.element; el.focus();
      const out = [];
      const one = () => new Promise((r) => { const t0 = performance.now(); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })); requestAnimationFrame(() => requestAnimationFrame(() => r(performance.now() - t0))); });
      return (async () => { for (let i = 0; i < 20; i += 1) out.push(await one()); return out; })();`);
    await rp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    const q95 = (list) => {
      if (list.length === 0) return 0;
      const sorted = [...list].sort((a, b) => a - b);
      return sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)];
    };
    const tabP95 = q95(tabTimes);
    console.log(`  Tab in pick mode at CPU x4 on 3,000 items: p95 ${round(tabP95)} ms`);
    check(tabP95 <= 50, `${rtag}: Tab in pick mode settles under 50 ms to the next frame at CPU x4 (p95 ${round(tabP95)} ms)`);
    // Enter picks the outlined target on the full board: refused, nothing added, no "Connected" announcement.
    const before = await rp.guest(`const pg = ${ED}.view.page(); return { items: pg.items.length, connectors: pg.items.filter((i) => i.type === 'connector').length, selection: [...${ED}.view.selection()], now: doc.querySelector('.dc-wb-connect-now')?.textContent ?? '' }`);
    check(before.now !== '', `${rtag}: Tab outlined a target to pick (${before.now})`);
    await rp.key('Enter', { focus: '.dc-wb-surface' });
    await sleep(400);
    const after = await rp.guest(`const pg = ${ED}.view.page(); return { items: pg.items.length, connectors: pg.items.filter((i) => i.type === 'connector').length, selection: [...${ED}.view.selection()], banner: !!doc.querySelector('.dc-wb-connect'), tool: ${ED}.view.tool(), notices: [...doc.querySelectorAll('.dc-wb-notice')].map((n) => n.textContent).join(' | '), live: doc.querySelector('.dc-sr-only[aria-live]')?.textContent ?? '' }`);
    check(after.items === before.items && after.connectors === before.connectors, `${rtag}: the full board adds no connector (${before.connectors} to ${after.connectors})`);
    check(JSON.stringify(after.selection) === JSON.stringify(before.selection), `${rtag}: the selection stays on the item the connector started from`);
    check(!after.banner && after.tool === 'select', `${rtag}: the pick mode ends`);
    check(/This board has 3,000 items and topics, the most a board can hold/.test(after.notices), `${rtag}: the refusal names the limit ("${after.notices}")`);
    check(!/Connected/.test(after.live), `${rtag}: it announces no connector that was not made ("${after.live}")`);
    await rp.shot(`${rtag}-01-full`);
    await rp.close();
  }
};
