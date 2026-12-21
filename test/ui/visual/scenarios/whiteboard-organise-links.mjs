// Visual scenario for WP-W5 item links on a whiteboard: the real board editor over the fake whiteboard routes
// (fake-organise-boards.ts, `seedOrganise()`: the 'links-board' with a link to an item on the same page, to an item on
// another page, to a page, to a web address and to a target that is gone). Walks:
//   chips     a chip at the top right corner of each linked item, named for where it goes; a click on a same page link
//             selects and zooms to the item; an other page link switches page; a page link opens the page; a web link
//             asks first and never opens a javascript: address; a broken link says so, Copy link copies, Remove link is
//             one Undo step
//   add       the Link button by keys only (F6, arrows, Enter, type, Enter), Escape gives focus back, the list filters,
//             a refused address keeps the input and says why, a locked item says why it can't take a link
//   keys      Alt+Enter follows the selected item's link, Alt+Ctrl+L copies a link to it (nothing for several items)
//   rail      the dialog and the chips at 320 and 480 px; phone 390 px (44 px chips and rows)
//   motion    reduced motion: no chip transition; forced colours: the chip keeps its border, a broken one is dashed
//   perf      the 3,000-item board with 60 linked items at CPU x4: p95 frame time while panning and zooming
// Light and dark. WB_LINKS=<part> runs one part (development only).

const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';
const BAD = "That link can't be used. Use a web address starting with http or https, or pick a page or item on this board.";

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.WB_LINKS ?? '';
  const part = (name) => only === '' || only === name;

  const open = async (surface, width, height, theme, label, extra = {}) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' }, ...extra });
    await p.host(`${ITEM}.seed(); ${ITEM}.seedOrganise(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"links-board\\"]")', 'the organising boards in the library');
    return p;
  };
  const openBoard = async (p, slug) => {
    await p.click(`[data-slug="${slug}"] button`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-frame")', `the board editor for ${slug}`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', `${slug} to load`);
    await sleep(300);
  };
  const center = async (p, x, y, scale) => {
    await p.guest(`const v = ${ED}.view; const r = v.element.getBoundingClientRect(); v.setCamera({ x: r.width / 2 - ${x} * ${scale}, y: r.height / 2 - ${y} * ${scale}, scale: ${scale} }); return true`);
    await sleep(300);
  };
  const chips = (p) =>
    p.guest(`return [...doc.querySelectorAll('.dc-wb-link-chip')].map((n) => { const r = n.getBoundingClientRect(); return { id: n.dataset.item, text: n.textContent, label: n.getAttribute('aria-label'), state: n.dataset.state, compact: n.dataset.compact, x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; })`);
  const chipOf = async (p, id) => (await chips(p)).find((c) => c.id === id);
  const pageOf = (p) => p.guest(`return ${ED}.view.page()?.id ?? null`);
  const selection = (p) => p.guest(`return [...${ED}.view.selection()]`);
  const linkOf = (p, id) => p.guest(`return ${ED}.view.item(${JSON.stringify(id)})?.link ?? null`);
  const select = async (p, ids) => {
    await p.guest(`${ED}.view.setSelection(${JSON.stringify(ids)}); return true`);
    await sleep(250);
  };
  const hostLog = (p) => p.host('({ opened: [...window.__host.opened], clipboard: [...window.__host.clipboard] })');
  const said = (p) => p.guest('return [...doc.querySelectorAll(".dc-wb-notice, .dc-wb-frame-notices *, [role=status]")].map((n) => n.textContent).join(" | ")');
  const noticeText = (p) => p.guest('return [...doc.querySelectorAll(".dc-wb-notice-text")].map((n) => n.textContent).join(" | ")');
  const toPage = async (p, title) => {
    await p.click('.dc-wb-tab', { text: title });
    await checkSoon(async () => (await p.guest(`return ${ED}.view.page()?.title`)) === title, `the ${title} page is showing`);
    await sleep(200);
  };
  /** One real key to whatever has focus (no refocusing between keys). */
  const press = async (p, key, mods = {}) => {
    const modifiers = (mods.alt ? 1 : 0) | (mods.ctrl ? 2 : 0) | (mods.shift ? 8 : 0);
    const codes = { Enter: 13, Tab: 9, Escape: 27, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, F6: 117 };
    const base = { key, code: mods.code ?? key, windowsVirtualKeyCode: codes[key] ?? (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0), modifiers };
    await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
    if (key === 'Enter' && !mods.alt) await p.send('Input.dispatchKeyEvent', { type: 'char', ...base, text: '\r' });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    await sleep(150);
  };
  const at = (p) =>
    p.guest(`const a = doc.activeElement; const s = getComputedStyle(a); const surface = doc.querySelector('.dc-wb-surface');
      return { board: a === surface, key: a.dataset.key ?? '', tag: a.tagName, cls: a.className, label: a.getAttribute('aria-label') ?? '', ring: a !== surface && a.matches(':focus-visible') && (s.outlineStyle !== 'none' || s.boxShadow !== 'none'),
        sel: ${ED}.view.selection(), dialog: !!doc.querySelector('.dc-pop') }`);
  const focusBoard = (p) => p.guest('doc.querySelector(".dc-wb-surface").focus(); return true');
  const dialog = (p) =>
    p.guest(`const pop = doc.querySelector('.dc-pop'); if (!pop) return null; const r = pop.getBoundingClientRect(); const list = [...pop.querySelectorAll('[role=option]')];
      const err = pop.querySelector('.dc-wb-link-error'); const input = pop.querySelector('.dc-wb-link-input');
      return { title: pop.querySelector('.dc-pop-title')?.textContent, rows: list.map((n) => n.getAttribute('aria-label')), active: list.findIndex((n) => n.getAttribute('aria-selected') === 'true'),
        error: err && !err.hidden ? err.textContent : null, hint: pop.querySelector('.dc-wb-link-hint:not([hidden])')?.textContent ?? null, invalid: input?.getAttribute('aria-invalid') ?? null,
        value: input?.value, focused: doc.activeElement === input, left: r.left, right: r.right, top: r.top, bottom: r.bottom, vw: innerWidth, vh: innerHeight,
        save: [...pop.querySelectorAll('button')].filter((b) => b.textContent === 'Save').map((b) => ({ disabled: b.disabled, title: b.title }))[0] ?? null,
        remove: [...pop.querySelectorAll('button')].some((b) => b.textContent === 'Remove link'), current: pop.querySelector('.dc-wb-link-current')?.textContent ?? null }`);
  const openLinkDialog = async (p, id) => {
    await select(p, [id]);
    await p.waitFor('return !!doc.querySelector(".dc-wb-format:not([hidden]) [data-key=link]")', 'the Link button');
    await p.click('.dc-wb-format [data-key=link]');
    await p.waitFor('return !!doc.querySelector(".dc-pop .dc-wb-link-input")', 'the link dialog');
    await sleep(150);
  };
  const doc = (p) => p.guest(`return ${ED}.doc.state().board`);

  for (const theme of ['dark', 'light']) {
    // ------------------------------------------------------------ chips
    if (part('chips')) {
      const tag = `page-1400-${theme}-wb-links-chips`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'links-board');
      await center(p, 680, 310, 0.85);
      await checkSoon(async () => (await chips(p)).length === 5, `${tag}: five linked items wear five chips`);
      const all = await chips(p);
      const byId = Object.fromEntries(all.map((c) => [c.id, c]));
      check(byId.ln_same?.text === 'Pricing note' && byId.ln_same?.label === 'Go to Pricing note', `${tag}: a same page link names the item (${byId.ln_same?.text}, ${byId.ln_same?.label})`);
      check(byId.ln_other?.text === 'Roadmap' && byId.ln_other?.label === 'Go to Q1: ship the board on Roadmap', `${tag}: a link to another page names that page (${byId.ln_other?.text}, ${byId.ln_other?.label})`);
      check(byId.ln_page?.text === 'Roadmap' && byId.ln_page?.label === 'Go to page Roadmap', `${tag}: a page link names the page (${byId.ln_page?.label})`);
      check(byId.ln_web?.text === 'example.com' && byId.ln_web?.label === 'Open web link example.com', `${tag}: a web link names the host (${byId.ln_web?.label})`);
      check(byId.ln_broken?.label === 'Link target was removed' && byId.ln_broken?.state === 'broken', `${tag}: a broken link says so (${byId.ln_broken?.label})`);
      // A chip sits on its item's top right corner, above the top edge.
      const corner = await p.guest(`const v = ${ED}.view; const f = v.itemFrame('ln_same'); const s = v.toScreen({ x: f.x + f.w, y: f.y }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
      check(Math.abs(byId.ln_same.right - corner.x) <= 2 && byId.ln_same.bottom <= corner.y + 1 && byId.ln_same.bottom >= corner.y - 12, `${tag}: the chip hangs on the item's top right corner (chip ${Math.round(byId.ln_same.right)},${Math.round(byId.ln_same.bottom)} corner ${Math.round(corner.x)},${Math.round(corner.y)})`);
      check(!(await chipOf(p, 'ln_plain')) && !(await chipOf(p, 'ln_locked')), `${tag}: items without a link wear no chip`);
      await p.shot(`${tag}-01-board`);

      // A pointer press on a chip is not a board gesture: nothing moved, nothing marqueed.
      const before = await p.guest(`return JSON.stringify(${ED}.view.page().items.map((i) => [i.id, i.x, i.y]))`);
      // Same page: selects the item and zooms to it.
      await p.click('.dc-wb-link-chip[data-item="ln_same"]');
      await checkSoon(async () => (await selection(p)).join() === 'ln_target', `${tag}: a same page link selects the item it names`);
      await sleep(900);
      const zoom = await p.guest(`const v = ${ED}.view; const f = v.itemFrame('ln_target'); const s = v.toScreen({ x: f.x + f.w / 2, y: f.y + f.h / 2 }); const r = v.element.getBoundingClientRect(); return { scale: v.camera().scale, dx: s.x - r.width / 2, dy: s.y - r.height / 2 }`);
      check(zoom.scale > 0.85 && Math.abs(zoom.dx) < 120 && Math.abs(zoom.dy) < 120, `${tag}: and the camera lands on it (scale ${zoom.scale.toFixed(2)}, off centre ${Math.round(zoom.dx)},${Math.round(zoom.dy)})`);
      check((await p.guest(`return JSON.stringify(${ED}.view.page().items.map((i) => [i.id, i.x, i.y]))`)) === before, `${tag}: a press on a chip moved nothing`);
      await p.shot(`${tag}-02-same-page`);

      // Another page: the page switches and the item is selected.
      await center(p, 680, 310, 0.85);
      await p.click('.dc-wb-link-chip[data-item="ln_other"]');
      await checkSoon(async () => (await pageOf(p)) === 'p_road' && (await selection(p)).join() === 'ln_road', `${tag}: a link to another page's item switches page and selects it`);
      await sleep(700);
      await p.shot(`${tag}-03-other-page`);
      await toPage(p, 'Start here');
      await center(p, 680, 310, 0.85);
      // A page link.
      await p.click('.dc-wb-link-chip[data-item="ln_page"]');
      await checkSoon(async () => (await pageOf(p)) === 'p_road' && (await selection(p)).length === 0, `${tag}: a page link opens the page with nothing selected`);
      await toPage(p, 'Start here');
      await center(p, 680, 310, 0.85);

      // A web link asks first.
      await p.click('.dc-wb-link-chip[data-item="ln_web"]');
      await p.waitFor('return !!doc.querySelector(".dc-sheet[data-variant=dialog]")', 'the confirm dialog');
      check((await hostLog(p)).opened.length === 0, `${tag}: a web link opens nothing before it is confirmed`);
      await p.shot(`${tag}-04-web-confirm`);
      await p.click('.dc-sheet button', { text: 'Cancel' });
      await sleep(250);
      check((await hostLog(p)).opened.length === 0, `${tag}: Cancel opens nothing`);
      await p.click('.dc-wb-link-chip[data-item="ln_web"]');
      await p.waitFor('return !!doc.querySelector(".dc-sheet[data-variant=dialog]")', 'the confirm dialog again');
      await p.click('.dc-sheet button', { text: 'Open in browser' });
      await checkSoon(async () => (await hostLog(p)).opened.join() === 'https://example.com/docs', `${tag}: confirmed, the browser gets exactly the stored address`);

      // A broken link: the sentence, Copy link, Remove link as one Undo step.
      await p.click('.dc-wb-link-chip[data-item="ln_broken"]');
      await p.waitFor('return !!doc.querySelector(".dc-pop")', 'the broken link popover');
      const pop = await p.guest('const pop = doc.querySelector(".dc-pop"); return { title: pop.querySelector(".dc-pop-title").textContent, body: pop.querySelector(".dc-wb-link-note")?.textContent, buttons: [...pop.querySelectorAll(".dc-pop-foot button")].map((b) => b.textContent) }');
      check(pop.title === 'Link target was removed' && pop.body === 'This item was deleted.' && pop.buttons.join() === 'Remove link,Copy link', `${tag}: a broken link says it, and offers Remove link and Copy link (${JSON.stringify(pop)})`);
      await p.shot(`${tag}-05-broken`);
      await p.click('.dc-pop-foot button', { text: 'Copy link' });
      await checkSoon(async () => (await hostLog(p)).clipboard.at(-1) === '#item:ln_gone', `${tag}: Copy link writes the link text`);
      check(/Link copied\. Paste it into a Link box\./.test(await said(p)), `${tag}: and says it was copied (${await said(p)})`);
      await p.click('.dc-wb-link-chip[data-item="ln_broken"]');
      await p.waitFor('return !!doc.querySelector(".dc-pop")', 'the broken link popover again');
      const undoBefore = await p.guest(`return ${ED}.doc.state().canUndo`);
      await p.click('.dc-pop-foot button', { text: 'Remove link' });
      await checkSoon(async () => (await linkOf(p, 'ln_broken')) === null, `${tag}: Remove link takes the link off`);
      await checkSoon(async () => !(await chipOf(p, 'ln_broken')), `${tag}: and its chip goes`);
      await p.guest(`${ED}.doc.undo(); return true`);
      await checkSoon(async () => (await linkOf(p, 'ln_broken')) === '#item:ln_gone', `${tag}: one Undo puts the link back (it could undo: ${undoBefore})`);
      await checkSoon(async () => !!(await chipOf(p, 'ln_broken')), `${tag}: with its chip`);
      await p.close();
    }

    // ------------------------------------------------------------ add
    if (part('add')) {
      const tag = `page-1400-${theme}-wb-links-add`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'links-board');
      await center(p, 680, 310, 0.85);

      // The Link button, by keys only.
      await select(p, ['ln_plain']);
      await focusBoard(p);
      let keys = 0;
      const tap = async (key, mods) => {
        keys += 1;
        await press(p, key, mods);
      };
      await tap('F6');
      let now = await at(p);
      check(!now.board && now.ring, `${tag}: F6 puts focus on the toolbar with a ring (${now.key || now.label})`);
      for (let n = 0; n < 8 && now.key !== 'link'; n += 1) {
        await tap('ArrowRight');
        now = await at(p);
      }
      check(now.key === 'link' && now.label === 'Add link', `${tag}: the arrows reach the Link button, named "Add link" (${now.key}, ${now.label})`);
      await p.shot(`${tag}-01-toolbar`);
      await tap('Enter');
      await p.waitFor('return !!doc.querySelector(".dc-pop .dc-wb-link-input")', 'the dialog');
      now = await at(p);
      check(now.cls.includes('dc-wb-link-input'), `${tag}: Enter opens the dialog with focus in its field`);
      let d = await dialog(p);
      check(d.title === 'Link' && d.rows.some((r) => r === 'Roadmap page') && d.rows.some((r) => r === 'Q1: ship the board on Roadmap'), `${tag}: it lists pages and items, each saying where (${d.rows.slice(0, 4).join(' | ')})`);
      check(!d.rows.includes('No link yet on Start here'), `${tag}: the item itself is not offered`);
      await p.shot(`${tag}-02-dialog`);
      // Search filters.
      await p.type('.dc-wb-link-input', 'q');
      d = await dialog(p);
      check(d.rows.length > 0 && d.rows.length < 6 && d.rows.every((r) => /q/i.test(r)), `${tag}: typing narrows the list (${d.rows.join(' | ')})`);
      await p.type('.dc-wb-link-input', 'zzzzzz');
      d = await dialog(p);
      check(d.rows.length === 0 && /Start a web address with https:\/\//.test(d.hint ?? '') && d.save?.disabled === true && /Pick a page or item/.test(d.save?.title ?? ''), `${tag}: nothing matching says what to try, and Save says what is missing (${d.hint}, ${d.save?.title})`);
      await p.shot(`${tag}-03-no-match`);
      // Hand typed addresses that are not http(s) are refused, the input is kept and nothing is stored.
      for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'ftp://example.com/x', 'https://exa mple.com']) {
        await p.type('.dc-wb-link-input', bad);
        await press(p, 'Enter');
        d = await dialog(p);
        check(d !== null && d.error === BAD && d.invalid === 'true' && d.value === bad, `${tag}: "${bad}" is refused with the plain sentence and kept in the field (${d?.error})`);
        check((await linkOf(p, 'ln_plain')) === null, `${tag}: and nothing was stored for it`);
      }
      check((await hostLog(p)).opened.length === 0, `${tag}: no address was ever opened`);
      await p.shot(`${tag}-04-refused`);
      // Escape closes and focus goes back to the Link button.
      await p.guest('doc.querySelector(".dc-wb-link-input").focus(); return true');
      await tap('Escape');
      now = await at(p);
      check(!now.dialog && now.key === 'link', `${tag}: Escape closes the dialog and focus is back on the Link button (${now.key})`);
      // Open again by keys: Enter, type, Down, Enter.
      await tap('Enter');
      await p.waitFor('return !!doc.querySelector(".dc-pop .dc-wb-link-input")', 'the dialog again');
      await p.type('.dc-wb-link-input', 'ship');
      d = await dialog(p);
      check(d.rows.join() === 'Q1: ship the board on Roadmap' && d.active === 0, `${tag}: a search for "ship" leaves the Roadmap item, highlighted (${d.rows.join(' | ')})`);
      await tap('ArrowDown');
      await tap('Enter');
      await checkSoon(async () => (await linkOf(p, 'ln_plain')) === '#item:ln_road', `${tag}: Enter links the item to the other page's item`);
      now = await at(p);
      check(!now.dialog && now.key === 'link', `${tag}: the dialog closed and focus is on the Link button (${now.key})`);
      check(now.label === 'Link: Q1: ship the board on Roadmap', `${tag}: the button now says where it goes (${now.label})`);
      console.log(`  flow: add a link to another page's item by keys: ${keys} key presses (F6, arrows to Link, Enter, Down, Enter, plus typing the search)`);
      await checkSoon(async () => (await chipOf(p, 'ln_plain'))?.text === 'Roadmap', `${tag}: the item wears a chip that names the page`);
      await p.shot(`${tag}-05-linked`);
      // One Undo step.
      await p.guest(`${ED}.doc.undo(); return true`);
      await checkSoon(async () => (await linkOf(p, 'ln_plain')) === null, `${tag}: one Undo takes it off again`);
      await p.guest(`${ED}.doc.redo(); return true`);
      await checkSoon(async () => (await linkOf(p, 'ln_plain')) === '#item:ln_road', `${tag}: and Redo puts it back`);
      // Change it with the mouse: the highlight starts on the current link; Remove link.
      await openLinkDialog(p, 'ln_plain');
      d = await dialog(p);
      check(d.remove && /Linked to Q1: ship the board on Roadmap/.test(d.current ?? ''), `${tag}: the dialog says where it links now and offers Remove link (${d.current})`);
      check(d.rows[d.active] === 'Q1: ship the board on Roadmap', `${tag}: the list starts on the current link (${d.rows[d.active]})`);
      await p.shot(`${tag}-06-change`);
      await p.click('.dc-pop-foot button', { text: 'Remove link' });
      await checkSoon(async () => (await linkOf(p, 'ln_plain')) === null, `${tag}: Remove link in the dialog takes it off`);
      // A web address that parses is offered as "Link to this web address".
      await openLinkDialog(p, 'ln_plain');
      await p.type('.dc-wb-link-input', 'https://example.org/page');
      d = await dialog(p);
      check(d.rows.join() === 'Link to this web address https://example.org/page', `${tag}: a typed address is offered as one row (${d.rows.join(' | ')})`);
      await press(p, 'Enter');
      await checkSoon(async () => (await linkOf(p, 'ln_plain')) === 'https://example.org/page', `${tag}: Enter links to the web address`);
      check((await hostLog(p)).opened.length === 0, `${tag}: saving a link never opens it`);

      // A locked item keeps the button, switched off, with the reason.
      await select(p, ['ln_locked']);
      await p.waitFor('return !!doc.querySelector(".dc-wb-format:not([hidden]) [data-key=link]")', 'the Link button on a locked item');
      const locked = await p.guest('const b = doc.querySelector(".dc-wb-format [data-key=link]"); return { disabled: b.getAttribute("aria-disabled"), title: b.title }');
      check(locked.disabled === 'true' && locked.title === 'Unlock it to add a link.', `${tag}: a locked item says why it can't take a link (${locked.title})`);
      await p.click('.dc-wb-format [data-key=link]');
      await sleep(250);
      check(!(await p.guest('return !!doc.querySelector(".dc-pop")')), `${tag}: pressing it opens nothing`);
      await checkSoon(async () => /Unlock it to add a link\./.test(await noticeText(p)), `${tag}: and says the reason in the notices band`);
      // Many items, a connector: no Link button.
      await select(p, ['ln_same', 'ln_plain']);
      check(!(await p.guest('return !!doc.querySelector(".dc-wb-format [data-key=link]")')), `${tag}: several items have no Link button`);
      await p.close();
    }

    // ------------------------------------------------------------ keys
    if (part('keys')) {
      const tag = `page-1400-${theme}-wb-links-keys`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'links-board');
      await center(p, 680, 310, 0.85);
      await select(p, ['ln_same']);
      await focusBoard(p);
      await press(p, 'Enter', { alt: true });
      await checkSoon(async () => (await selection(p)).join() === 'ln_target', `${tag}: Alt+Enter follows the selected item's link`);
      await center(p, 680, 310, 0.85);
      await select(p, ['ln_plain']);
      await focusBoard(p);
      await press(p, 'Enter', { alt: true });
      check(/This item has no link\./.test(await said(p)), `${tag}: Alt+Enter on an item with no link says so (${await said(p)})`);
      await select(p, ['ln_web']);
      await focusBoard(p);
      await press(p, 'Enter', { alt: true });
      await p.waitFor('return !!doc.querySelector(".dc-sheet[data-variant=dialog]")', 'the confirm dialog from Alt+Enter');
      check((await hostLog(p)).opened.length === 0, `${tag}: Alt+Enter on a web link asks first`);
      await p.click('.dc-sheet button', { text: 'Cancel' });
      await select(p, ['ln_broken']);
      await focusBoard(p);
      await press(p, 'Enter', { alt: true });
      await p.waitFor('return !!doc.querySelector(".dc-pop")', 'the broken link popover from Alt+Enter');
      check((await p.guest('return document.querySelector(".dc-pop .dc-pop-title")?.textContent ?? doc.querySelector(".dc-pop .dc-pop-title")?.textContent')) === 'Link target was removed', `${tag}: Alt+Enter on a broken link opens its sentence`);
      await press(p, 'Escape');
      // Alt+Ctrl+L copies a link to the selected item.
      await select(p, ['ln_target']);
      await focusBoard(p);
      await press(p, 'l', { alt: true, ctrl: true, code: 'KeyL' });
      await checkSoon(async () => (await hostLog(p)).clipboard.at(-1) === '#item:ln_target', `${tag}: Alt+Ctrl+L copies a link to the selected item`);
      check(/Link copied\. Paste it into a Link box\./.test(await said(p)), `${tag}: and says "Link copied. Paste it into a Link box."`);
      const copies = (await hostLog(p)).clipboard.length;
      await select(p, ['ln_target', 'ln_plain']);
      await focusBoard(p);
      await press(p, 'l', { alt: true, ctrl: true, code: 'KeyL' });
      await sleep(250);
      check((await hostLog(p)).clipboard.length === copies, `${tag}: with several items selected nothing is copied`);
      // The key is not taken while typing in the dialog's field.
      await openLinkDialog(p, 'ln_plain');
      await p.guest('doc.querySelector(".dc-wb-link-input").focus(); return true');
      await press(p, 'Enter', { alt: true });
      check(await p.guest('return !!doc.querySelector(".dc-pop .dc-wb-link-input")'), `${tag}: Alt+Enter in the dialog's field does not follow a link`);
      await p.close();
    }

    // ------------------------------------------------------------ rail
    if (part('rail')) {
      for (const width of theme === 'dark' ? [320, 480] : [320]) {
        const tag = `rail-${width}-${theme}-wb-links`;
        console.log(tag);
        const p = await open('panel', width, 760, theme, tag);
        await openBoard(p, 'links-board');
        await center(p, 680, 310, width < 400 ? 0.3 : 0.4);
        await sleep(200);
        // Below 35% the chips step aside; at 40% they show.
        if (width >= 400) {
          await checkSoon(async () => (await chips(p)).length >= 3, `${tag}: chips show on the rail at 40%`);
          await p.shot(`${tag}-01-chips`);
        } else {
          check((await chips(p)).length === 0 || (await p.guest('return doc.querySelector(".dc-wb-link-layer")?.hidden')) === true, `${tag}: chips step aside below 35% zoom (${(await chips(p)).length})`);
          await center(p, 680, 310, 0.5);
          await checkSoon(async () => (await chips(p)).length >= 2, `${tag}: and come back at 50%`);
          await p.shot(`${tag}-01-chips`);
        }
        await openLinkDialog(p, 'ln_plain');
        const d = await dialog(p);
        check(d !== null && d.left >= 0 && d.right <= d.vw && d.top >= 0 && d.bottom <= d.vh, `${tag}: the dialog sits inside the rail (${Math.round(d.left)}..${Math.round(d.right)} of ${d.vw}, ${Math.round(d.top)}..${Math.round(d.bottom)} of ${d.vh})`);
        await p.shot(`${tag}-02-dialog`);
        await press(p, 'Escape');
        await p.close();
      }
    }
  }

  // ------------------------------------------------------------ phone
  if (part('phone')) {
    for (const theme of ['dark', 'light']) {
      const tag = `phone-390-${theme}-wb-links`;
      console.log(tag);
      const p = await open('panel', PHONE.width, PHONE.height, theme, tag, { device: PHONE.device });
      await openBoard(p, 'links-board');
      await center(p, 680, 310, 0.5);
      await checkSoon(async () => (await chips(p)).length >= 2, `${tag}: chips show on the phone`);
      const all = await chips(p);
      check(all.every((c) => c.w >= 44 && c.h >= 44), `${tag}: every chip is a 44 px target (${all.map((c) => `${Math.round(c.w)}x${Math.round(c.h)}`).join(' ')})`);
      await p.shot(`${tag}-01-chips`);
      await openLinkDialog(p, 'ln_plain');
      const rowH = await p.guest('const r = doc.querySelector(".dc-pop [role=option]").getBoundingClientRect(); const i = doc.querySelector(".dc-wb-link-input").getBoundingClientRect(); return [r.height, i.height]');
      check(rowH[0] >= 44 && rowH[1] >= 44, `${tag}: list rows and the field are 44 px (${rowH})`);
      const d = await dialog(p);
      check(d.left >= 0 && d.right <= d.vw && d.bottom <= d.vh, `${tag}: the dialog fits the phone (${Math.round(d.left)}..${Math.round(d.right)} of ${d.vw}, bottom ${Math.round(d.bottom)} of ${d.vh})`);
      await p.shot(`${tag}-02-dialog`);
      await p.close();
    }
  }

  // ------------------------------------------------------------ motion and colours
  if (part('motion')) {
    {
      const tag = 'page-1400-dark-wb-links-reduced';
      console.log(tag);
      const p = await open('page', 1400, 900, 'dark', tag);
      await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await openBoard(p, 'links-board');
      await center(p, 680, 310, 0.85);
      await checkSoon(async () => (await chips(p)).length === 5, `${tag}: chips show`);
      const motion = await p.guest('const cs = getComputedStyle(doc.querySelector(".dc-wb-link-chip")); return cs.transitionDuration + " " + cs.animationName');
      check(/^0s\b/.test(motion) && /none$/.test(motion), `${tag}: no chip transition or animation under reduced motion (${motion})`);
      await p.send('Emulation.setEmulatedMedia', { features: [] });
      await p.close();
    }
    {
      const tag = 'page-1400-dark-wb-links-forced';
      console.log(tag);
      const p = await open('page', 1400, 900, 'dark', tag);
      await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
      await openBoard(p, 'links-board');
      await center(p, 680, 310, 0.85);
      await checkSoon(async () => (await chips(p)).length === 5, `${tag}: chips show`);
      const border = await p.guest('const ok = getComputedStyle(doc.querySelector(".dc-wb-link-chip[data-state=ok]")); const bad = getComputedStyle(doc.querySelector(".dc-wb-link-chip[data-state=broken]")); return { ok: ok.borderTopStyle + " " + ok.borderTopWidth, bad: bad.borderTopStyle + " " + bad.borderTopWidth }');
      check(border.ok === 'solid 1px' && border.bad === 'dashed 1px', `${tag}: a chip keeps its border and a broken one is dashed (${JSON.stringify(border)})`);
      await openLinkDialog(p, 'ln_plain');
      await p.shot(`${tag}-01-dialog`);
      await p.send('Emulation.setEmulatedMedia', { features: [] });
      await p.close();
    }
  }

  // ------------------------------------------------------------ perf
  if (part('perf')) {
    const tag = 'page-1400-dark-wb-links-perf';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await openBoard(p, 'reference-board');
    await center(p, 1500, 1000, 0.45);
    await p.waitFor(`const s = ${ED}.view.stats(); const a = s.tiles.drawn; return new Promise((r) => setTimeout(() => r(${ED}.view.stats().tiles.drawn === a ? true : null), 250))`, 'tiles to settle', 30000);
    await p.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const p95 = (list) => [...list].sort((a, b) => a - b)[Math.max(0, Math.ceil(list.length * 0.95) - 1)] ?? 0;
    const gesture = (kind, ms) =>
      p.guest(`
        const v = ${ED}.view; const el = v.element; const r = el.getBoundingClientRect(); const gaps = []; let last = 0; const start = performance.now(); let i = 0; let chipMax = 0; let chipMin = 1e9;
        return new Promise((resolve) => {
          const step = (t) => {
            if (last) gaps.push(t - last);
            last = t; i += 1;
            const phase = Math.sin(i / 20);
            const ev = ${JSON.stringify(kind)} === 'pan'
              ? new WheelEvent('wheel', { deltaX: 14 * phase, deltaY: 9 * Math.cos(i / 30), clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true })
              : new WheelEvent('wheel', { deltaY: 3 * phase, ctrlKey: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true });
            el.dispatchEvent(ev);
            const c = doc.querySelectorAll('.dc-wb-link-chip').length; chipMax = Math.max(chipMax, c); chipMin = Math.min(chipMin, c);
            if (performance.now() - start < ${ms}) requestAnimationFrame(step); else setTimeout(() => resolve({ gaps, chipMax, chipMin, scale: v.camera().scale }), 300);
          };
          requestAnimationFrame(step);
        });`);
    // The same gestures with no chip on the board: what the board costs by itself at this zoom.
    const base = {};
    for (const kind of ['pan', 'zoom']) {
      const r = await gesture(kind, 3000);
      base[kind] = p95(r.gaps);
      console.log(`  ${kind} at CPU x4, no links yet: p95 ${base[kind].toFixed(1)} ms`);
    }
    await p.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await center(p, 1500, 1000, 0.45);
    await sleep(500);
    // Link 60 of the items in view to another item, through the editor (one undo step).
    const linked = await p.guest(`
      const v = ${ED}.view; const r = v.element.getBoundingClientRect(); const items = v.page().items;
      const on = items.filter((i) => { const f = v.itemFrame(i.id); if (!f || i.type === 'connector' || i.lock) return false; const s = v.toScreen({ x: f.x + f.w, y: f.y }); return s.x > 0 && s.y > 0 && s.x < r.width && s.y < r.height; });
      const pick = on.filter((_, n) => n % Math.max(1, Math.floor(on.length / 60)) === 0).slice(0, 60);
      const target = items.find((i) => i.type !== 'connector' && !pick.includes(i))?.id;
      ${ED}.doc.apply(pick.map((i) => ({ op: 'set', id: i.id, props: { link: '#item:' + target } })), 'Add link');
      return { inView: on.length, linked: pick.length };`);
    await sleep(600);
    const n = await p.guest('return doc.querySelectorAll(".dc-wb-link-chip").length');
    console.log(`  items in view ${linked.inView}, linked ${linked.linked}, chips in the DOM ${n}`);
    check(n > 20 && n <= 60, `${tag}: chips are drawn for the linked items in view and never more than 60 (${n})`);
    await p.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    if (process.env.WB_LINKS_PROF) await p.guest(`win.__prof = {}; const orig = win.requestAnimationFrame.bind(win); win.requestAnimationFrame = (cb) => orig((t) => { const s = performance.now(); cb(t); const d = performance.now() - s; const e = (win.__prof[cb.name || 'anon'] ??= { n: 0, sum: 0, max: 0 }); e.n += 1; e.sum += d; e.max = Math.max(e.max, d); }); return true`);
    for (const kind of ['pan', 'zoom']) {
      const r = await gesture(kind, 4000);
      if (process.env.WB_LINKS_PROF) console.log('  PROF', JSON.stringify(await p.guest('return win.__prof')));
      const gap = p95(r.gaps);
      console.log(`  ${kind} at CPU x4 with chips on: ${r.gaps.length} frames, frame interval p95 ${gap.toFixed(1)} ms, chips in the DOM ${r.chipMin}..${r.chipMax}, scale ${r.scale.toFixed(2)}`);
      check(gap <= 20, `${tag}: ${kind} frame p95 ${gap.toFixed(1)} ms <= 20 at CPU x4`);
      check(r.chipMax <= 60, `${tag}: ${kind} never put more than 60 chips in the DOM (${r.chipMax})`);
    }
    await p.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await p.shot(`${tag}-01`);
    await p.close();
  }
};
