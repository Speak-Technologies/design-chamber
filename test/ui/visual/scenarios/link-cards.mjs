// Visual scenario for link cards on the free canvas (documentation/features/free-canvas.md "Link cards", AD-C8), on the
// coffee canvas. The full-screen page at 1400 px, dark and light:
//  1. Add > Add link card opens a picker of the other designs, with search;
//  2. a page card runs in the artboard frame (`sandbox="allow-scripts"`, a blob document); a canvas card shows its picture;
//  3. cards to itself, to a canvas that links back, to a missing design and with a web address as target: no card inside a
//     card, the missing one says so and can be removed, the web address is ignored;
//  4. move, resize, lock, arrow, remove with the keyboard, Play mode, Open;
//  5. the designs list failing shows in the card and the picker, with Try again.
// And the rail at 320 and 480 px and a phone: cards show and open, and cannot be added or removed.
// DC_LINKS_ONLY=<tag regex> limits the variants while iterating.

const SLUG = 'coffee-subscription';

const card = (id, target, x, y, extra = {}) => ({ id, kind: 'link', wall: 'main', x, y, w: 1280, h: 800, ...extra, target });
const layout = (notes) => JSON.stringify({ schema: 'design-chamber/layout@1', notes });

export const run = async (helpers) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, straight } = helpers;
  const only = process.env.DC_LINKS_ONLY ? new RegExp(process.env.DC_LINKS_ONLY) : null;
  const q = (value) => JSON.stringify(value);

  const open = async (tag, size, surface, theme, notes = null) => {
    const p = await openPage({ ...size, surface, theme, label: tag });
    await listReady(p);
    await thumbsReady(p);
    if (notes !== null) await p.guest(`win.__dcFake.layout.set(${q(SLUG)}, ${q(layout(notes))}); return true`);
    const row = (await p.guest(`return !!doc.querySelector('.dc-row[data-slug="${SLUG}"]')`)) ? `.dc-row[data-slug="${SLUG}"] .dc-row-main` : `.dc-card[data-slug="${SLUG}"] .dc-card-main`;
    await p.click(row);
    await wallReady(p, surface === 'panel' ? 1 : 6);
    await p.settle(700);
    return p;
  };

  const tools = (p) => {
    const count = (selector) => p.guest(`return doc.querySelectorAll(${q(selector)}).length`);
    const text = (selector) => p.guest(`return doc.querySelector(${q(selector)})?.textContent?.trim() ?? null`);
    const box = (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }`);
    const visible = (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); return !!n && !n.hidden && n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden'`);
    const sent = () => p.guest('return win.__dcFake.layout.sent()');
    const notes = async () => JSON.parse((await p.guest(`return win.__dcFake.layout.text(${q(SLUG)})`)) ?? '{}').notes ?? [];
    const attr = (selector, name) => p.guest(`return doc.querySelector(${q(selector)})?.getAttribute(${q(name)}) ?? null`);
    const tuck = () => p.guest(`const n = doc.querySelector('.dc-notices'); if (n) n.style.visibility = 'hidden'; return true`);
    const untuck = () => p.guest(`const n = doc.querySelector('.dc-notices'); if (n) n.style.visibility = ''; return true`);
    const fit = async () => {
      await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
      await p.settle(700);
    };
    const refresh = async () => {
      await p.guest(`win.__dcFake.writeFile(${q(SLUG)}, 'design.json'); return true`);
      await p.settle(600);
    };
    return { count, text, box, visible, sent, notes, attr, tuck, untuck, fit, refresh };
  };
  const of = (id) => `.dc-note[data-key="l:${id}"]`;
  const centre = (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

  // ------------------------------------------------------------------------------------------ the page
  for (const theme of ['dark', 'light']) {
    const tag = `page-1400-${theme}-links`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await open(tag, { width: 1400, height: 900 }, 'page', theme);
    const { count, text, box, visible, sent, notes, attr, tuck, untuck, fit, refresh } = tools(p);

    // 1. the picker
    await p.click('.dc-tool-row [data-tool="insert"]');
    await checkSoon(() => visible('.dc-popup'), `${tag}: + opens its menu`);
    check(straight((await text('.dc-popup')) ?? '').includes('Link card'), `${tag}: it offers a link card`);
    await p.click('.dc-popup [role="menuitem"]', { text: 'Link card' });
    await checkSoon(async () => (await count('.dc-linkpick-row')) >= 4, `${tag}: the picker lists the designs`);
    const titles = await p.guest(`return [...doc.querySelectorAll('.dc-linkpick-title')].map((n) => n.textContent)`);
    check(!titles.includes('Coffee subscription'), `${tag}: not the canvas itself (${titles.join(', ')})`);
    check(await p.guest(`return doc.activeElement?.closest('.dc-search') !== null && doc.activeElement.tagName === 'INPUT'`), `${tag}: the search has the focus`);
    await p.settle(700);
    await p.shot(`${tag}-1a-picker`);
    await p.send('Input.insertText', { text: 'north' });
    await checkSoon(async () => (await count('.dc-linkpick-row')) === 1, `${tag}: search narrows the list`);
    await p.send('Input.insertText', { text: 'zzz' });
    await checkSoon(async () => (await text('.dc-linkpick-say')) === 'No designs match your search.', `${tag}: and says when nothing matches`);
    await p.shot(`${tag}-1b-no-match`);
    await p.guest(`const i = doc.querySelector('.dc-sheet .dc-search input'); i.select(); return true`);
    await p.send('Input.insertText', { text: 'north' });
    await checkSoon(async () => (await count('.dc-linkpick-row')) === 1, `${tag}: the search is back`);

    // 2. a page card, live
    await p.click('.dc-linkpick-row', { text: 'Northwind' });
    await checkSoon(async () => (await sent()) === 1, `${tag}: picking a design saves one layout edit`);
    const first = (await notes())[0];
    check(first?.id === 'link-1' && first.kind === 'link' && first.wall === 'main' && first.target === 'northwind-pricing', `${tag}: layout.json holds the card (${q(first)})`);
    await checkSoon(async () => (await count(of('link-1'))) === 1, `${tag}: the card shows`);
    await checkSoon(async () => (await attr(`${of('link-1')} .dc-linkcard-view`, 'data-live')) === 'true', `${tag}: and its page runs`);
    check((await count('.dc-sheet')) === 0, `${tag}: the picker is closed`);
    const frame = `${of('link-1')} iframe.dc-frame`;
    check((await attr(frame, 'sandbox')) === 'allow-scripts', `${tag}: the frame is sandbox="allow-scripts" and nothing more (${await attr(frame, 'sandbox')})`);
    check((await attr(frame, 'allow')) === '' && (await attr(frame, 'tabindex')) === '-1', `${tag}: no permissions, not in the tab order`);
    check(((await attr(frame, 'src')) ?? '').startsWith('blob:'), `${tag}: fed like an artboard frame`);
    check(await p.guest(`const f = doc.querySelector(${q(frame)}); try { return f.contentDocument === null; } catch { return true; }`), `${tag}: the wall cannot reach into it, nor it into the wall`);
    check((await text(`${of('link-1')} .dc-linkcard-title`)) === 'Northwind pricing page' && (await text(`${of('link-1')} .dc-linkcard-kind`)) === 'Page', `${tag}: its title and type`);
    check(await p.guest(`return doc.activeElement?.dataset.key === 'l:link-1'`), `${tag}: the new card is selected and focused`);
    await checkSoon(() => visible('.dc-notes-bar'), `${tag}: with its toolbar`);
    await p.settle(500);
    await p.shot(`${tag}-2a-page-card`);
    check(await p.guest(`return getComputedStyle(doc.querySelector(${q(frame)})).pointerEvents === 'none'`), `${tag}: in Edit the card takes the press, not the page`);

    // a canvas card: its picture, never a frame or a wall inside
    await p.key('Escape', { focus: of('link-1') });
    await p.click('.dc-tool-row [data-tool="insert"]');
    await p.click('.dc-popup [role="menuitem"]', { text: 'Link card' });
    await checkSoon(async () => (await count('.dc-linkpick-row')) >= 4, `${tag}: the picker again`);
    await p.click('.dc-linkpick-row', { text: 'Habit tracker' });
    await checkSoon(async () => (await count(of('link-2'))) === 1, `${tag}: the canvas card shows`);
    await checkSoon(async () => (await count(`${of('link-2')} .dc-thumb img`)) === 1, `${tag}: as its picture`);
    check((await count(`${of('link-2')} iframe.dc-frame`)) === 0, `${tag}: with no running frame`);

    // 3. the awkward targets
    const awkward = [
      card('link-1', 'northwind-pricing', 0, -1100),
      card('link-2', 'habit-tracker', 1400, -1100),
      card('link-3', 'onboarding-flow', 2800, -1100),
      card('link-4', 'gone-design', 4200, -1100),
      card('link-5', SLUG, 0, -2100),
      card('link-6', 'https://evil.example/', 1400, -2100),
      card('link-7', '../secrets', 2800, -2100),
      card('link-8', 'from-newer', 4200, -2100),
    ];
    // A folder a newer build made: in the library, but no page or canvas.
    await p.guest(`win.__dcFake.artifacts.add({ slug: 'from-newer', type: 'unknown', declared: 'hologram', title: 'From a newer build', reason: 'newer', updated: '2026-01-01T00:00:00.000Z' }); return true`);
    await p.guest(`win.__dcFake.layout.set('habit-tracker', ${q(layout([card('link-1', SLUG, 0, -1100)]))}); win.__dcFake.layout.set(${q(SLUG)}, ${q(layout(awkward))}); return true`);
    await refresh();
    await tuck();
    await fit();
    await checkSoon(async () => (await count('.dc-note[data-kind="link"]')) === 6, `${tag}: six cards; the web address and the path are ignored (${await count('.dc-note[data-kind="link"]')})`);
    check((await count('.dc-linkcard .dc-linkcard')) === 0, `${tag}: no card inside a card, though Habit tracker links back`);
    check((await count(`${of('link-5')} iframe.dc-frame`)) === 0 && (await count(`${of('link-2')} iframe.dc-frame`)) === 0, `${tag}: a canvas, itself too, is never run`);
    await checkSoon(async () => (await text(`${of('link-4')} .dc-linkcard-say`)) === 'This design isn’t there any more.', `${tag}: a missing design says so`);
    check((await text(`${of('link-3')} .dc-linkcard-say`)) === 'Waiting for the agent.', `${tag}: an unwritten one waits`);
    await checkSoon(async () => (await text(`${of('link-8')} .dc-linkcard-say`)) === 'A card can only show a page or a canvas.', `${tag}: another kind of item says it can't be shown`);
    check((await count(`${of('link-8')} iframe`)) === 0 && (await text(`${of('link-8')} .dc-linkcard-title`)) === 'From a newer build', `${tag}: by name, with no frame`);
    check(await p.guest(`return [...doc.querySelectorAll('.dc-note[data-kind="link"] iframe')].every((f) => f.getAttribute('sandbox') === 'allow-scripts' || f.getAttribute('sandbox') === '')`), `${tag}: every frame in a card is sandboxed`);
    await p.settle(900);
    await p.shot(`${tag}-3a-all-cards`);
    await p.click(`${of('link-4')} .dc-linkcard-plate button`);
    await checkSoon(async () => !(await notes()).some((note) => note.id === 'link-4'), `${tag}: Remove card takes it off`);
    await untuck();
    await checkSoon(async () => ((await text('.dc-notices')) ?? '').includes('Removed the link card'), `${tag}: with a notice and Undo`);
    await p.shot(`${tag}-3b-removed`);
    await tuck();

    // 4. move, resize, lock, arrow, keyboard, Play, Open
    // Wide enough to be over the size at which a page runs once the whole wall is in view.
    await p.guest(`win.__dcFake.layout.set(${q(SLUG)}, ${q(layout([card('link-1', 'northwind-pricing', 0, -1500, { w: 1920, h: 1200 })]))}); return true`);
    await refresh();
    await fit();
    await checkSoon(async () => (await attr(`${of('link-1')} .dc-linkcard-view`, 'data-live')) === 'true', `${tag}: one card again, running`);
    const at = (await notes())[0];
    const before = await box(of('link-1'));
    await p.drag(before.x + before.w / 2, before.y + before.h / 2, before.x + before.w / 2 + 60, before.y + before.h / 2 - 30);
    await checkSoon(async () => (await notes())[0].x > at.x && (await notes())[0].y < at.y, `${tag}: dragging the card moves it`);
    await p.settle(500);
    const moved = (await notes())[0];
    const handle = await box(`${of('link-1')} .dc-note-handle[data-corner="se"]`);
    check(handle !== null, `${tag}: a selected card has resize handles`);
    await p.drag(centre(handle).x, centre(handle).y, centre(handle).x + 60, centre(handle).y + 30);
    await checkSoon(async () => (await notes())[0].w > moved.w, `${tag}: dragging a corner resizes it`);
    await p.settle(500);
    const sized = (await notes())[0];
    await p.key('ArrowRight', { focus: of('link-1'), shift: true });
    await checkSoon(async () => (await notes())[0].x === sized.x + 10, `${tag}: the arrow keys move it`);
    await p.settle(400);
    await p.key('L', { focus: of('link-1'), ctrl: true, shift: true });
    await checkSoon(async () => (await attr(of('link-1'), 'data-locked')) === 'true', `${tag}: Ctrl+Shift+L locks it`);
    const locked = await sent();
    await p.key('Delete', { focus: of('link-1') });
    await p.settle(400);
    check((await sent()) === locked, `${tag}: a locked card is not deleted`);
    await p.key('L', { focus: of('link-1'), ctrl: true, shift: true });
    await checkSoon(async () => (await attr(of('link-1'), 'data-locked')) === 'false', `${tag}: and unlocks`);

    await p.click('.dc-notes-bar .oc-sdk-btn', { text: 'Arrow' });
    await checkSoon(() => visible('.dc-arrow-pick'), `${tag}: an arrow can start at a card`);
    const home = await box('.dc-board[data-board="home@laptop"]');
    await p.clickAt(home.x + home.w / 2, home.y + home.h / 2);
    await checkSoon(async () => (await notes()).some((note) => note.kind === 'arrow' && note.from === 'l:link-1'), `${tag}: and is saved from the card to the board`);
    await checkSoon(() => visible('.dc-arrow'), `${tag}: and drawn`);
    await p.settle(400);
    await p.shot(`${tag}-4a-arrow`);

    // Play: the page inside takes input; Open stays
    await p.click('.dc-toolbar button', { text: 'Play' });
    await checkSoon(() => p.guest(`return getComputedStyle(doc.querySelector(${q(frame)})).pointerEvents === 'auto'`), `${tag}: in Play the page takes input`);
    check(await visible(`${of('link-1')} .dc-linkcard-open`), `${tag}: Open stays on the card`);
    await p.click('.dc-toolbar button', { text: 'Edit' });
    await p.settle(500);

    // remove with the keyboard, the arrow goes with it
    await p.key('Delete', { focus: of('link-1') });
    await checkSoon(async () => (await notes()).length === 0, `${tag}: Delete removes the card and its arrow`);
    await untuck();
    await checkSoon(async () => ((await text('.dc-notices')) ?? '').includes('Removed the link card'), `${tag}: the delete has its own notice`);
    await p.click('.dc-notices .oc-sdk-btn', { text: 'Undo' });
    await checkSoon(async () => (await notes()).length === 2, `${tag}: Undo brings both back`);
    // The fake writes the file without the change event the service's watcher sends.
    await refresh();
    await tuck();
    await checkSoon(async () => (await count(of('link-1'))) === 1, `${tag}: the card shows again`);

    // Open. The selected card's toolbar sits above its title bar, so both can be pressed.
    await p.settle(500);
    await p.clickAt(centre(await box(of('link-1'))).x, centre(await box(of('link-1'))).y);
    await checkSoon(() => visible('.dc-notes-bar'), `${tag}: pressed, the card is selected`);
    const bar = await box('.dc-notes-bar');
    const head = await box(`${of('link-1')} .dc-linkcard-head`);
    check(bar.y + bar.h <= head.y + 1 || bar.y >= head.y + head.h, `${tag}: the toolbar does not cover the card's title (${Math.round(bar.y + bar.h)} above ${Math.round(head.y)})`);
    await p.shot(`${tag}-4b-selected`);
    await p.click(`${of('link-1')} .dc-linkcard-open`);
    await checkSoon(async () => (await count('.dc-note[data-kind="link"]')) === 0 && ((await text('.dc-app')) ?? '').includes('Northwind pricing page'), `${tag}: Open shows the design`);
    await p.shot(`${tag}-4c-opened`);
    await p.close();
  }

  // ------------------------------------------------------------------------------------------ the list failing
  for (const theme of ['dark']) {
    const tag = `page-1400-${theme}-links-errors`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme, label: tag });
    const { count, text, attr, visible, fit } = tools(p);
    await listReady(p);
    await thumbsReady(p);
    await p.guest(`win.__dcFake.layout.set(${q(SLUG)}, ${q(layout([card('link-1', 'northwind-pricing', 0, -1100)]))}); return true`);
    await p.route('GET /designs', { status: 500, body: { error: { code: 'internal', message: 'The disk is full.' } } });
    await p.click(`.dc-card[data-slug="${SLUG}"] .dc-card-main`);
    await wallReady(p, 6);
    await p.settle(700);
    await fit();
    await checkSoon(async () => straight((await text(`${of('link-1')} .dc-linkcard-say`)) ?? '') === "Couldn't load your designs.", `${tag}: the card says the list failed`);
    await p.shot(`${tag}-1-card`);
    await p.click('.dc-tool-row [data-tool="insert"]');
    await p.click('.dc-popup [role="menuitem"]', { text: 'Link card' });
    await checkSoon(async () => (await count('.dc-sheet .dc-banner')) === 1, `${tag}: so does the picker`);
    await p.shot(`${tag}-2-picker`);
    await p.route('GET /designs', { delayMs: 3000, status: 500, body: { error: { code: 'internal', message: 'The disk is full.' } } });
    await p.click('.dc-sheet .oc-sdk-btn', { text: 'Try again' });
    await checkSoon(() => visible('.dc-sheet .dc-loading'), `${tag}: Try again shows it is loading`);
    await p.route('GET /designs', null);
    await checkSoon(async () => (await count('.dc-sheet .dc-banner')) === 1, `${tag}: and fails again`, 9000);
    await p.click('.dc-sheet .oc-sdk-btn', { text: 'Try again' });
    await checkSoon(async () => (await count('.dc-linkpick-row')) >= 4, `${tag}: then lists the designs`);
    await p.key('Escape', { focus: '.dc-sheet .dc-search input' });
    await checkSoon(async () => (await count('.dc-sheet')) === 0, `${tag}: Escape closes the picker`);
    await p.click(`${of('link-1')} .dc-linkcard-plate button`, { text: 'Try again' });
    await checkSoon(async () => (await attr(`${of('link-1')} .dc-linkcard-view`, 'data-live')) === 'true', `${tag}: the card recovers`);
    await p.close();
  }

  // ------------------------------------------------------------------------------------------ a page that never starts, and the other ways to open
  for (const theme of ['dark']) {
    const tag = `page-1400-${theme}-links-open`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme, label: tag });
    const { count, text, attr, visible, fit } = tools(p);
    const reopen = async () => {
      await p.click(`.dc-card[data-slug="${SLUG}"] .dc-card-main`);
      await wallReady(p, 6);
      await p.settle(700);
      await fit();
      await checkSoon(async () => (await count(of('link-1'))) === 1, `${tag}: the card is on the canvas`);
    };
    const opened = async () => (await count('.dc-note[data-kind="link"]')) === 0 && ((await text('.dc-app')) ?? '').includes('Northwind pricing page');
    const back = () => p.guest(`[...doc.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Library')?.click(); return true`);
    await listReady(p);
    await thumbsReady(p);
    await p.guest(`win.__dcFake.stallFrames('northwind-pricing', true); win.__dcFake.layout.set(${q(SLUG)}, ${q(layout([card('link-1', 'northwind-pricing', 0, -1500, { w: 1920, h: 1200 })]))}); return true`);
    await reopen();
    await checkSoon(async () => (await text(`${of('link-1')} .dc-linkcard-say`)) === 'This design didn’t load.', `${tag}: a page that never starts says so`, 16000);
    check((await count(`${of('link-1')} .dc-thumb`)) === 1, `${tag}: over its picture`);
    await p.shot(`${tag}-1-failed`);
    await p.guest(`win.__dcFake.stallFrames('northwind-pricing', false); return true`);
    await p.click(`${of('link-1')} .dc-linkcard-plate button`, { text: 'Try again' });
    await checkSoon(async () => (await attr(`${of('link-1')} .dc-linkcard-view`, 'data-live')) === 'true', `${tag}: Try again runs it`);
    await p.key('Enter', { focus: of('link-1') });
    await checkSoon(opened, `${tag}: Enter on the card opens the design`);
    await back();
    await checkSoon(() => visible(`.dc-card[data-slug="${SLUG}"]`), `${tag}: Back is the designs list`);
    await reopen();
    await p.guest(`doc.querySelector(${q(of('link-1'))}).dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return true`);
    await checkSoon(opened, `${tag}: a double-click opens it too`);
    await p.close();
  }

  // ------------------------------------------------------------------------------------------ the rail and a phone
  const narrow = [
    { name: 'rail-320', size: { width: 320, height: 780 } },
    { name: 'rail-480', size: { width: 480, height: 780 } },
    { name: 'phone', size: PHONE },
  ];
  for (const { name, size } of narrow) {
    for (const theme of ['dark', 'light']) {
      const tag = `${name}-${theme}-links`;
      if (only && !only.test(tag)) continue;
      console.log(tag);
      const p = await open(tag, size, 'panel', theme, [card('link-1', 'northwind-pricing', 0, -1100), card('link-2', 'habit-tracker', 1400, -1100), card('link-3', 'gone-design', 2800, -1100)]);
      const { count, text, box, visible, attr } = tools(p);
      await checkSoon(async () => (await count('.dc-note[data-kind="link"]')) === 3, `${tag}: the cards show`);
      check((await count('.dc-tool-row')) === (name === 'phone' ? 0 : 1), `${tag}: ${name === 'phone' ? 'there is no bottom row' : 'the rail has the bottom row'}`);
      await p.shot(`${tag}-1-fit`);
      // Zoom in on the first card (Ctrl+wheel over it) until it is a readable size.
      for (let step = 0; step < 20; step += 1) {
        const r = await box(of('link-1'));
        if (r.w >= 220) break;
        const at = centre(r);
        await p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: -60, modifiers: 2 });
        await p.settle(120);
      }
      // Then pan it into view, its title bar included.
      const wall = await box('.dc-wall');
      const shown = await box(of('link-1'));
      await p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: wall.x + wall.w / 2, y: wall.y + wall.h / 2, deltaX: shown.x - wall.x - 16, deltaY: shown.y - wall.y - 90 });
      await p.settle(400);
      await checkSoon(async () => (await attr(`${of('link-1')} .dc-linkcard-view`, 'data-live')) === 'true', `${tag}: zoomed in, the page runs`);
      check((await attr(`${of('link-1')} iframe.dc-frame`, 'sandbox')) === 'allow-scripts', `${tag}: sandboxed`);
      check(await visible(`${of('link-1')} .dc-linkcard-open`), `${tag}: with Open`);
      if (name === 'phone') check((await count('.dc-note-handle')) === 0 && (await count('.dc-linkcard-plate button')) === 0, `${tag}: nothing to change it with`);
      await p.settle(600);
      await p.shot(`${tag}-2-card`);
      const openButton = await box(`${of('link-1')} .dc-linkcard-open`);
      if (name === 'phone') {
        check(openButton.h >= 40, `${tag}: Open is big enough for a finger (${openButton.h})`);
        await p.tap(centre(openButton).x, centre(openButton).y);
      } else await p.clickAt(centre(openButton).x, centre(openButton).y);
      await checkSoon(async () => (await count('.dc-note[data-kind="link"]')) === 0 && ((await text('.dc-app')) ?? '').includes('Northwind pricing page'), `${tag}: Open shows the design`);
      await p.close();
    }
  }
};
