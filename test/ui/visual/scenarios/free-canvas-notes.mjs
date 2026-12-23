// Visual scenario for notes, stickies, sections and arrows on the free canvas (Phase 4 C-2, AD-C6), on the coffee canvas.
// The full-screen page at 1400 px, dark and light:
//  1. an empty wall: the bottom row has note, sticky, section and arrow;
//  2. N writes a note in place and Ctrl+Enter saves it as one layout edit; S does the same for a sticky;
//  3. every sticky colour keeps text contrast of at least 4.5:1 in this theme (computed from what the browser painted);
//  4. the agent's notes (design.json) show with the Agent mark; the user edits one: it goes to noteEdits and the agent's later
//     text no longer shows; an https link in a note is a link that asks before it opens;
//  5. an empty note on blur is removed; Escape cancels what was typed;
//  6. an arrow from a note to a board, its label, its shape;
//  7. a section made around the selected boards, dragged: the boards go with it in the same edit;
//  8. a locked note does not move; a failed save puts the text back in the editor; Undo takes a note away;
//  9. Reorder on an arranged wall says the arranged boards stayed put;
// 10. a note removed over a layout another window changed refreshes and says so; a locked note says it must be unlocked to delete it;
// 11. a middle click or a drag of a note's link opens nothing; a note nudge then leaving at once is still saved.
// And the rail at 320 and 480 px and a phone: the notes show, and nothing on them can be changed.
// DC_NOTES_ONLY=<tag regex> limits the variants while iterating.

const SLUG = 'coffee-subscription';

const AGENT_NOTES = [
  { id: 'agent-1', kind: 'note', text: 'Is **Pricing** clear? See [the plan notes](https://example.com/plans).\n- one price\n- no surprises', at: { x: 0, y: -520 } },
  { id: 'agent-2', kind: 'sticky', text: 'Agent sticky', color: 'blue', at: { x: 900, y: -520 } },
];

export const run = async (helpers) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, straight } = helpers;
  const only = process.env.DC_NOTES_ONLY ? new RegExp(process.env.DC_NOTES_ONLY) : null;
  const q = (value) => JSON.stringify(value);

  const open = async (tag, size, surface, theme) => {
    const p = await openPage({ ...size, surface, theme, label: tag });
    await listReady(p);
    await thumbsReady(p);
    const card = (await p.guest(`return !!doc.querySelector('.dc-row[data-slug="${SLUG}"]')`)) ? `.dc-row[data-slug="${SLUG}"] .dc-row-main` : `.dc-card[data-slug="${SLUG}"] .dc-card-main`;
    await p.click(card);
    await wallReady(p, 6);
    await p.settle(600);
    return p;
  };

  const tools = (p) => {
    const fake = (expr) => p.guest(`return win.__dcFake.layout.${expr}`);
    return {
      fake,
      layoutText: async () => JSON.parse((await fake(`text(${q(SLUG)})`)) ?? 'null'),
      box: (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }`),
      visible: (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); return !!n && !n.hidden && n.getClientRects().length > 0`),
      count: (selector) => p.guest(`return doc.querySelectorAll(${q(selector)}).length`),
      text: (selector) => p.guest(`return doc.querySelector(${q(selector)})?.textContent?.trim() ?? null`),
      noticeTitle: () => p.guest(`return [...doc.querySelectorAll('.dc-notices .oc-sdk-banner-title')].map((n) => n.textContent.trim()).join(' | ')`),
      toasts: () => p.host(`[...document.querySelectorAll('#toasts .toast')].map((n) => n.textContent.trim()).join(' | ')`),
      refresh: async () => {
        await p.guest(`win.__dcFake.writeFile(${q(SLUG)}, 'design.json'); return true`);
        await p.settle(500);
      },
      type: async (text) => {
        await p.send('Input.insertText', { text });
        await p.settle(60);
      },
      drag: async (from, to, { steps = 8, pause = null } = {}) => {
        await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x, y: from.y });
        await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', buttons: 1, clickCount: 1 });
        for (let step = 1; step <= steps; step += 1) {
          await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + ((to.x - from.x) * step) / steps, y: from.y + ((to.y - from.y) * step) / steps, button: 'left', buttons: 1 });
          if (pause !== null && step === Math.ceil(steps / 2)) await pause();
        }
        await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', buttons: 0, clickCount: 1 });
        await p.settle(300);
      },
      dbl: async (x, y) => {
        await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        for (const clickCount of [1, 2]) {
          await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount });
          await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount });
        }
        await p.settle(200);
      },
    };
  };
  const centre = (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

  // ------------------------------------------------------------------------------------------ the page
  for (const theme of ['dark', 'light']) {
    const tag = `page-1400-${theme}-notes`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const p = await open(tag, { width: 1400, height: 900 }, 'page', theme);
    const { fake, layoutText, box, visible, count, text, noticeTitle, toasts, refresh, type, drag, dbl } = tools(p);

    // 1. an empty wall
    check((await count('.dc-note')) === 0, `${tag}: no notes to start with`);
    const inRow = await p.guest(`return [...doc.querySelectorAll('.dc-tool-row .dc-wb-tool')].map((n) => n.getAttribute('aria-label')).join(', ')`);
    check(['Note', 'Sticky note', 'Section', 'Arrow'].every((one) => inRow.includes(one)), `${tag}: the bottom row offers note, sticky, section and arrow (${inRow})`);
    await p.shot(`${tag}-1-row`);

    // 2. N writes a note in place
    await p.key('n', { focus: '.dc-wall' });
    await checkSoon(() => visible('.dc-note[data-draft="true"] textarea'), `${tag}: N opens a note to write in`);
    check(await p.guest('return doc.activeElement?.classList.contains("dc-note-edit") === true'), `${tag}: the cursor is in it`);
    await type('Check the price copy with **Sam**');
    await p.shot(`${tag}-2a-writing`);
    check((await fake('sent()')) === 0, `${tag}: nothing is sent while the user is typing`);
    await p.key('Enter', { ctrl: true });
    await checkSoon(async () => (await fake('sent()')) === 1, `${tag}: Ctrl+Enter saves one layout edit`);
    const first = (await layoutText())?.notes?.[0];
    check(first?.kind === 'note' && first.text === 'Check the price copy with **Sam**' && first.wall === 'main', `${tag}: layout.json holds the note on the Main wall (${JSON.stringify(first)})`);
    await checkSoon(async () => (await count('.dc-note[data-kind="note"]:not([data-draft])')) === 1, `${tag}: the note shows`);
    check((await p.guest('return doc.querySelector(".dc-note[data-kind=note] strong")?.textContent ?? null')) === 'Sam', `${tag}: its text is parsed, not shown as markup (bold Sam)`);
    await checkSoon(async () => straight(await noticeTitle()).includes('Added a note'), `${tag}: a notice says so with Undo (${await noticeTitle()})`);

    // S writes a sticky
    await p.key('s', { focus: '.dc-wall' });
    await checkSoon(() => visible('.dc-note[data-draft="true"] textarea'), `${tag}: S opens a sticky to write on`);
    await type('Ask about the annual plan');
    await p.key('Enter', { ctrl: true });
    await checkSoon(async () => (await layoutText())?.notes?.some((note) => note.kind === 'sticky') === true, `${tag}: the sticky is saved`);
    await checkSoon(async () => (await count('.dc-note[data-kind="sticky"]')) === 1, `${tag}: the sticky shows`);
    await p.shot(`${tag}-2b-note-and-sticky`);

    // 3. contrast: every colour, painted by the browser
    const layoutNow = await layoutText();
    const sticky = layoutNow.notes.find((note) => note.kind === 'sticky');
    const colours = ['yellow', 'orange', 'pink', 'green', 'blue', 'purple', 'gray'];
    const crowd = { ...layoutNow, notes: [...layoutNow.notes, ...colours.map((color, index) => ({ id: `tone-${color}`, kind: 'sticky', wall: 'main', x: sticky.x + 400 + index * 400, y: sticky.y + 600, w: 360, h: 360, text: `${color} sticky`, color }))] };
    await p.guest(`win.__dcFake.layout.set(${q(SLUG)}, ${q(JSON.stringify(crowd))}); return true`);
    await refresh();
    const ratios = await p.guest(`
      const canvas = doc.createElement('canvas'); canvas.width = canvas.height = 1;
      const cx = canvas.getContext('2d', { willReadFrequently: true });
      const rgb = (css) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = css; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2]]; };
      const lin = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
      const lum = ([r, gg, b]) => 0.2126 * lin(r) + 0.7152 * lin(gg) + 0.0722 * lin(b);
      const out = {};
      for (const el of doc.querySelectorAll('.dc-note[data-kind="sticky"]')) {
        const s = getComputedStyle(el);
        const bg = rgb(s.backgroundColor);
        const fg = rgb(s.color);
        const a = lum(bg), b = lum(fg);
        out[el.dataset.color + (el.dataset.key.startsWith('n:tone') ? '' : '-first')] = Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100;
      }
      return out;
    `);
    const worst = Math.min(...Object.values(ratios));
    check(Object.keys(ratios).length >= 7 && worst >= 4.5, `${tag}: every sticky colour has text contrast of at least 4.5:1 (lowest ${worst}; ${JSON.stringify(ratios)})`);
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
    await p.settle(500);
    await p.shot(`${tag}-3-sticky-colours`);
    await p.guest(`win.__dcFake.layout.set(${q(SLUG)}, ${q(JSON.stringify(layoutNow))}); return true`);
    await refresh();

    // 4. the agent's notes (the notice strip floats over the top of the wall: tuck it away so presses and pictures reach the notes)
    const tuckNotices = () => p.guest(`const n = doc.querySelector('.dc-notices'); if (n) n.style.visibility = 'hidden'; return true`);
    await tuckNotices();
    await p.guest(`win.__dcFake.layout.notes(${q(SLUG)}, ${q(AGENT_NOTES)}); return true`);
    await refresh();
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
    await p.settle(500);
    await checkSoon(async () => (await count('.dc-note[data-source="agent"]')) === 2, `${tag}: the agent's two notes show`);
    check((await text('.dc-note[data-source="agent"] .dc-note-chip')) === 'Agent', `${tag}: and carry the word Agent, not only a colour`);
    check(!(await visible('.dc-note[data-source="agent"] .dc-note-chip')), `${tag}: zoomed out the marks are left off so they do not cover the notes`);
    for (let step = 0; step < 6 && !(await visible('.dc-note[data-source="agent"] .dc-note-chip')); step += 1) {
      await p.click('.dc-toolbar [aria-label="Zoom in"]');
      await p.settle(250);
    }
    check(await visible('.dc-note[data-source="agent"] .dc-note-chip'), `${tag}: zoomed in the Agent mark shows`);
    await p.shot(`${tag}-4b-agent-mark`);
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
    await p.settle(500);
    check((await count('.dc-note[data-key="n:agent-1"] ul li')) === 2, `${tag}: its list is a list`);
    const link = await box('.dc-note[data-key="n:agent-1"] a.dc-note-link');
    check(link !== null && (await p.guest('return doc.querySelector(".dc-note-link").getAttribute("href")')) === 'https://example.com/plans', `${tag}: an https link is a link`);
    await p.shot(`${tag}-4a-agent-notes`);
    // At this zoom the link is a few px tall: press it the way a finger on a zoomed-in wall would.
    await p.guest(`doc.querySelector('.dc-note-link').click(); return true`);
    await checkSoon(() => p.guest(`return !!doc.querySelector('.dc-sheet-panel') && doc.querySelector('.dc-sheet-panel').textContent.includes('Open this link in your browser?')`), `${tag}: a link asks before it opens`);
    check((await p.host(`window.__host?.opened?.length ?? 0`)) === 0, `${tag}: and has not opened anything yet`);
    await p.click('.dc-sheet-panel .oc-sdk-btn', { text: 'Cancel' });
    await p.settle(250);
    // A middle click and a drag of the link would skip the question: both are refused.
    const refused = await p.guest(`const l = doc.querySelector('.dc-note-link'); const aux = new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }); l.dispatchEvent(aux); const drag = new Event('dragstart', { bubbles: true, cancelable: true }); l.dispatchEvent(drag); return [aux.defaultPrevented, drag.defaultPrevented]`);
    check(refused[0] && refused[1], `${tag}: a middle click and a drag of a link are refused (${refused.join(', ')})`);
    const sentAfterLinks = await fake('sent()');

    // edit the agent's note: it goes to noteEdits; the agent's own later text no longer shows
    const agentBox = await box('.dc-note[data-key="n:agent-1"]');
    await dbl(agentBox.x + agentBox.w - 12, agentBox.y + agentBox.h - 12);
    await checkSoon(() => visible('.dc-note[data-key="n:agent-1"] textarea'), `${tag}: a double-click edits the agent's note in place`);
    await p.guest(`const a = doc.querySelector('.dc-note[data-key="n:agent-1"] textarea'); a.select(); return true`);
    await type('Pricing is clear to me');
    await p.key('Enter', { ctrl: true });
    await checkSoon(async () => (await layoutText())?.noteEdits?.['agent-1']?.text === 'Pricing is clear to me', `${tag}: the change is saved under noteEdits, not in design.json`);
    check((await fake('sent()')) === sentAfterLinks + 1, `${tag}: as one edit`);
    await p.guest(`win.__dcFake.layout.notes(${q(SLUG)}, ${q(AGENT_NOTES.map((note) => (note.id === 'agent-1' ? { ...note, text: 'The agent rewrote this note' } : note)))}); return true`);
    await refresh();
    check(straight((await text('.dc-note[data-key="n:agent-1"] .dc-note-body')) ?? '') === 'Pricing is clear to me', `${tag}: the agent's later text is ignored once the user edited it`);

    // 5. empty on blur removes; Escape cancels
    const noteEl = await box('.dc-note[data-kind="note"][data-source="user"]');
    await dbl(noteEl.x + 10, noteEl.y + noteEl.h / 2);
    await checkSoon(() => visible('.dc-note[data-source="user"][data-kind="note"] textarea'), `${tag}: a double-click edits your note`);
    await type(' typed then cancelled');
    await p.key('Escape');
    await p.settle(300);
    check((await layoutText())?.notes?.find((note) => note.kind === 'note')?.text === 'Check the price copy with **Sam**', `${tag}: Escape cancels what was typed`);
    const notesBefore = (await layoutText()).notes.length;
    await dbl(noteEl.x + 10, noteEl.y + noteEl.h / 2);
    await p.guest(`const a = doc.querySelector('.dc-note[data-source="user"][data-kind="note"] textarea'); a.select(); return true`);
    await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace' });
    await p.guest(`doc.querySelector('.dc-wall').focus(); return true`);
    await checkSoon(async () => ((await layoutText())?.notes?.length ?? 0) === notesBefore - 1, `${tag}: an empty note on blur is removed`);

    // 6. an arrow from the sticky to a board
    const stickyBox = await box('.dc-note[data-kind="sticky"][data-source="user"]');
    // Above its middle: a screen's label may lie over it there, and labels keep their presses.
    await p.clickAt(stickyBox.x + stickyBox.w / 2, stickyBox.y + stickyBox.h * 0.3);
    await checkSoon(() => visible('.dc-notes-bar'), `${tag}: a press on a sticky selects it and shows its toolbar`);
    await p.shot(`${tag}-6a-selected`);
    await p.click('.dc-notes-bar .oc-sdk-btn', { text: 'Arrow' });
    await checkSoon(() => visible('.dc-arrow-pick'), `${tag}: Arrow starts choosing the other end`);
    check(straight((await text('.dc-notes-hint')) ?? '').startsWith('Now click'), `${tag}: with a hint (${await text('.dc-notes-hint')})`);
    const target = await box('.dc-board[data-board="home@laptop"]');
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: target.x + target.w / 2, y: target.y + target.h / 2 });
    await p.settle(150);
    await p.shot(`${tag}-6b-choosing`);
    await p.clickAt(target.x + target.w / 2, target.y + target.h / 2);
    await checkSoon(async () => (await layoutText())?.notes?.some((note) => note.kind === 'arrow') === true, `${tag}: the arrow is saved`);
    const arrow = (await layoutText()).notes.find((note) => note.kind === 'arrow');
    check(arrow.to === 'a:home@laptop' && arrow.from.startsWith('n:'), `${tag}: from the sticky to the board (${arrow.from} to ${arrow.to})`);
    await checkSoon(() => visible('.dc-arrow'), `${tag}: it is drawn`);
    check(await p.guest('return doc.querySelector(".dc-arrow-line").getAttribute("d").startsWith("M")'), `${tag}: as a path`);
    await p.guest(`doc.querySelector('.dc-arrow').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return true`);
    await checkSoon(() => visible('.dc-arrow-edit'), `${tag}: a double-click on the arrow edits its label`);
    await type('discuss');
    await p.key('Enter');
    await checkSoon(async () => (await layoutText())?.notes?.find((note) => note.kind === 'arrow')?.label === 'discuss', `${tag}: the label is saved`);
    await checkSoon(async () => (await text('.dc-arrow-label')) === 'discuss', `${tag}: and shown`);
    await p.guest(`doc.querySelector('.dc-arrow').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); return true`);
    await p.click('.dc-notes-bar .oc-sdk-btn', { text: 'Right angles' });
    await checkSoon(async () => (await layoutText())?.notes?.find((note) => note.kind === 'arrow')?.shape === 'elbow', `${tag}: Right angles saves the shape`);
    await p.shot(`${tag}-6c-arrow`);

    // 7. a section around two boards, dragged: the boards go with it in one edit
    await p.key('Escape', { focus: '.dc-wall' });
    const home = await box('.dc-board[data-board="home@laptop"]');
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: home.x + home.w / 2, y: home.y + home.h / 2, modifiers: 8 });
    await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: home.x + home.w / 2, y: home.y + home.h / 2, button: 'left', buttons: 1, clickCount: 1, modifiers: 8 });
    await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: home.x + home.w / 2, y: home.y + home.h / 2, button: 'left', buttons: 0, clickCount: 1, modifiers: 8 });
    await p.settle(200);
    await p.key('S', { focus: '.dc-wall', shift: true });
    await checkSoon(() => visible('.dc-note[data-draft="true"] input'), `${tag}: Shift+S names a new section`);
    await type('Landing');
    await p.key('Enter');
    await checkSoon(async () => (await layoutText())?.notes?.some((note) => note.kind === 'section') === true, `${tag}: the section is saved`);
    const section = (await layoutText()).notes.find((note) => note.kind === 'section');
    check(section.title === 'Landing' && section.members.includes('a:home@laptop'), `${tag}: it holds the selected board (${JSON.stringify(section.members)})`);
    await checkSoon(async () => (await text('.dc-note[data-kind="section"] .dc-note-title')) === 'Landing', `${tag}: its title shows`);
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
    await p.settle(500);
    await p.shot(`${tag}-7a-section`);
    // Zoomed far out, the title sits above the section, clear of what is inside it.
    let zoomedOut = 0;
    for (; zoomedOut < 8 && (await p.guest('return doc.querySelector(".dc-notes-back")?.dataset.far')) !== 'true'; zoomedOut += 1) {
      await p.click('.dc-toolbar [aria-label="Zoom out"]');
      await p.settle(250);
    }
    const farTitle = await box('.dc-note[data-kind="section"] .dc-note-title');
    const farSection = await box('.dc-note[data-kind="section"]');
    check(farTitle.y + farTitle.h <= farSection.y + 1, `${tag}: zoomed out the section title is above the section (${Math.round(farTitle.y + farTitle.h)} <= ${Math.round(farSection.y)})`);
    await p.shot(`${tag}-7c-section-far`);
    // Back to where it was, so the steps after find the wall as they left it.
    for (; zoomedOut > 0; zoomedOut -= 1) await p.click('.dc-toolbar [aria-label="Zoom in"]');
    await p.settle(500);
    const title = await box('.dc-note[data-kind="section"] .dc-note-title');
    const homeBefore = await box('.dc-board[data-board="home@laptop"]');
    const sentBeforeSection = await fake('sent()');
    // A note may lie over part of the title at this zoom: take it by a point where the title is what a pointer would hit.
    const grab = await p.guest(`const t = doc.querySelector('.dc-note[data-kind="section"] .dc-note-title'); const r = t.getBoundingClientRect(); const f = win.frameElement?.getBoundingClientRect() ?? { left: 0, top: 0 }; for (let dy = r.height - 2; dy > 0; dy -= 2) for (let dx = 2; dx < r.width; dx += 4) { const hit = doc.elementFromPoint(r.left + dx, r.top + dy); if (hit && t.contains(hit)) return { x: dx, y: dy }; } return null`);
    check(grab !== null, `${tag}: part of the section title can be taken hold of`);
    await drag({ x: title.x + grab.x, y: title.y + grab.y }, { x: title.x + grab.x + 70, y: title.y + grab.y + 50 });
    await checkSoon(async () => (await fake('sent()')) === sentBeforeSection + 1, `${tag}: dragging a section is one edit (${await fake('sent()')} after ${sentBeforeSection})`);
    const homeAfter = await box('.dc-board[data-board="home@laptop"]');
    check(Math.abs(homeAfter.x - homeBefore.x - 70) < 6 && Math.abs(homeAfter.y - homeBefore.y - 50) < 6, `${tag}: the board went with the section (${Math.round(homeAfter.x - homeBefore.x)}, ${Math.round(homeAfter.y - homeBefore.y)})`);
    const movedLayout = await layoutText();
    check(movedLayout.boards?.['a:home@laptop'] !== undefined && movedLayout.notes.find((note) => note.kind === 'section').x !== section.x, `${tag}: the section and the board are in the same layout.json`);
    await p.shot(`${tag}-7b-section-moved`);

    // 8. lock, a failed save, Undo
    const stickyNow = await box('.dc-note[data-kind="sticky"][data-source="user"]');
    await p.clickAt(stickyNow.x + stickyNow.w / 2, stickyNow.y + stickyNow.h * 0.3);
    await p.key('L', { focus: '.dc-note[data-kind="sticky"][data-source="user"]', ctrl: true, shift: true });
    await checkSoon(async () => (await layoutText())?.locks?.boards?.includes(`n:${sticky.id}`) === true, `${tag}: Ctrl+Shift+L locks the note`);
    await checkSoon(async () => (await p.guest(`return doc.querySelector('.dc-note[data-kind=sticky][data-source=user]').dataset.locked`)) === 'true', `${tag}: the note shows it is locked`);
    await p.shot(`${tag}-8-lock`);
    const sentLocked = await fake('sent()');
    await drag({ x: centre(stickyNow).x, y: stickyNow.y + stickyNow.h * 0.3 }, { x: centre(stickyNow).x + 80, y: stickyNow.y + stickyNow.h * 0.3 }, { steps: 5 });
    check((await fake('sent()')) === sentLocked && straight(await toasts()).includes('locked'), `${tag}: a locked note does not move and says why (${await toasts()})`);

    await p.key('Delete', { focus: '.dc-note[data-kind="sticky"][data-source="user"]' });
    await checkSoon(async () => straight(await toasts()).includes('This note is locked. Unlock it to delete it.'), `${tag}: deleting a locked note says to unlock it (${await toasts()})`);

    await p.guest(`win.__dcFake.layout.failNext('internal', 'The disk is full.'); return true`);
    await p.key('n', { focus: '.dc-wall' });
    await checkSoon(() => visible('.dc-note[data-draft="true"] textarea'), `${tag}: a new note opens for the failed-save check`);
    await type('Keep this text');
    await p.key('Enter', { ctrl: true });
    await checkSoon(async () => straight(await noticeTitle()).includes("Couldn't save the arrangement"), `${tag}: a failed save says so (${await noticeTitle()})`);
    await checkSoon(async () => (await p.guest('return doc.querySelector(".dc-note-edit")?.value ?? null')) === 'Keep this text', `${tag}: the note opens again with what was typed`);
    await p.shot(`${tag}-8a-failed`);
    await p.key('Escape');
    await p.settle(300);

    const before = (await layoutText()).notes.length;
    await p.key('n', { focus: '.dc-wall' });
    await checkSoon(() => visible('.dc-note[data-draft="true"] textarea'), `${tag}: another note`);
    await type('A note to undo');
    await p.key('Enter', { ctrl: true });
    await checkSoon(async () => (await layoutText()).notes.length === before + 1, `${tag}: it is saved`);
    await p.guest(`const n = doc.querySelector('.dc-notices'); if (n) n.style.visibility = ''; return true`);
    await p.click('.dc-notices .oc-sdk-btn', { text: 'Undo' });
    await tuckNotices();
    await checkSoon(async () => (await layoutText()).notes.length === before, `${tag}: Undo takes it away again`);
    await p.shot(`${tag}-8b-undone`);

    // 9. Reorder keeps arranged boards where they are, and says so
    await p.guest(`win.__dcFake.layout.set(${q(SLUG)}, ${q(JSON.stringify({ schema: 'design-chamber/layout@1', boards: { 'a:home@laptop': { wall: 'main', x: 0, y: 900 } } }))}); return true`);
    await refresh();
    // Below an 18 px gap only the top row keeps its labels, and Fit can land there: zoom in until Pricing's ⋯ is offered.
    const pricingMenu = () => p.guest(`return [...doc.querySelectorAll('.dc-label-menu[aria-label^="Actions for screen Pricing"]')].some((n) => n.getClientRects().length > 0)`);
    for (let step = 0; step < 4 && !(await pricingMenu()); step += 1) {
      await p.click('.dc-toolbar [aria-label="Zoom in"]');
      await p.settle(300);
    }
    await p.click('.dc-label-menu[aria-label^="Actions for screen Pricing"]');
    await checkSoon(() => visible('.dc-popup[role="menu"]'), `${tag}: a screen's menu opens`);
    await p.click('.dc-popup[role="menu"] [role="menuitem"]', { text: 'Move down' });
    await checkSoon(async () => straight(await noticeTitle()).includes('Order changed. Your arranged boards stayed put.'), `${tag}: Reorder says the arranged boards stayed put (${await noticeTitle()})`);

    // 10. two windows: a note removed over a layout another window changed refreshes and says so
    await p.key('n', { focus: '.dc-wall' });
    await checkSoon(() => visible('.dc-note[data-draft="true"] textarea'), `${tag}: a note for the two-windows check`);
    await type('Removed from a stale window');
    await p.key('Enter', { ctrl: true });
    await checkSoon(async () => (await layoutText())?.notes?.some((note) => note.text === 'Removed from a stale window') === true, `${tag}: it is saved`);
    await p.settle(400);
    const withNote = (await layoutText()).notes.length;
    // The other window moves a board: layout.json has a new hash this window has not seen.
    await p.guest(`const t = JSON.parse(win.__dcFake.layout.text(${q(SLUG)})); t.boards = { ...(t.boards ?? {}), 'a:checkout@phone': { wall: 'main', x: 3000, y: 3000 } }; win.__dcFake.layout.set(${q(SLUG)}, JSON.stringify(t)); return true`);
    const stale = await box('.dc-note[data-kind="note"][data-source="user"]:not([data-draft])');
    await p.clickAt(stale.x + stale.w / 2, stale.y + stale.h / 2);
    await p.key('Delete', { focus: '.dc-note[data-kind="note"][data-source="user"]:not([data-draft])' });
    await checkSoon(async () => straight(await p.guest(`return doc.querySelector('.dc-notices')?.textContent ?? ''`)).includes('The arrangement changed in another window. The wall shows it as it is now.'), `${tag}: a stale removal says the arrangement changed in another window`);
    check((await layoutText()).notes.length === withNote, `${tag}: and the note was not removed`);
    await p.shot(`${tag}-10-stale`);

    // 11. a note nudged, then the user goes back to the library within 400 ms: the move is still saved
    await p.key('Escape', { focus: '.dc-wall' });
    await p.settle(300);
    const noteNow = await box('.dc-note[data-kind="note"][data-source="user"]:not([data-draft])');
    await p.clickAt(noteNow.x + noteNow.w / 2, noteNow.y + noteNow.h * 0.3);
    const movedFrom = (await layoutText()).notes.find((note) => note.text === 'Removed from a stale window');
    const sentBeforeLeave = await fake('sent()');
    for (let i = 0; i < 5; i += 1) {
      await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, modifiers: 8 });
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, modifiers: 8 });
    }
    await p.guest(`[...doc.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Library')?.click(); return true`);
    await checkSoon(async () => (await fake('sent()')) === sentBeforeLeave + 1, `${tag}: leaving at once still sends the note's nudge`);
    const movedTo = (await layoutText()).notes.find((note) => note.text === 'Removed from a stale window');
    check(movedFrom !== undefined && movedTo !== undefined && movedTo.x - movedFrom.x === 50, `${tag}: and the saved note holds the move (x ${movedFrom?.x} to ${movedTo?.x})`);
    await p.close();
  }

  // ------------------------------------------------------------------------------------------ the rail and a phone
  const surfaces = [
    ['rail', { width: 320, height: 780 }, 'panel', 'dark'],
    ['rail', { width: 480, height: 780 }, 'panel', 'light'],
    ['phone', PHONE, 'page', 'dark'],
  ];
  for (const [kind, size, surface, theme] of surfaces) {
    const tag = `${kind}-${size.width}-${theme}-notes`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const layout = {
      schema: 'design-chamber/layout@1',
      notes: [
        { id: 'note-1', kind: 'note', wall: 'main', x: 0, y: -420, w: 640, h: 200, text: 'Your note, shown here and kept as it is', size: 'h2' },
        { id: 'sticky-1', kind: 'sticky', wall: 'main', x: 700, y: -420, w: 360, h: 360, text: 'A sticky', color: 'yellow' },
        { id: 'long-1', kind: 'note', wall: 'main', x: 0, y: -720, w: 640, h: 200, text: 'A long note that keeps on going past the end of its card. '.repeat(8), size: 'h3' },
        { id: 'arrow-1', kind: 'arrow', wall: 'main', from: 'n:note-1', to: 'a:home@laptop', shape: 'straight', label: 'look' },
      ],
    };
    const p = await openPage({ ...size, surface, theme, label: tag });
    await p.guest(`win.__dcFake.layout.set(${q(SLUG)}, ${q(JSON.stringify(layout))}); win.__dcFake.layout.notes(${q(SLUG)}, ${q(AGENT_NOTES)}); return true`);
    await listReady(p);
    await thumbsReady(p);
    const card = (await p.guest(`return !!doc.querySelector('.dc-row[data-slug="${SLUG}"]')`)) ? `.dc-row[data-slug="${SLUG}"] .dc-row-main` : `.dc-card[data-slug="${SLUG}"] .dc-card-main`;
    await p.click(card);
    await wallReady(p, 2);
    await p.settle(900);
    const { fake, count, visible } = tools(p);
    check((await count('.dc-note')) >= 4, `${tag}: the notes show (${await count('.dc-note')})`);
    check((await visible('.dc-tool-row')) === (kind !== 'phone'), `${tag}: ${kind === 'phone' ? 'there is no bottom row' : 'the rail has the bottom row'}`);
    if (kind === 'phone') {
      check((await count('.dc-note[data-interactive="true"]')) === 0, `${tag}: none of them can be changed here`);
      await p.key('n', { focus: '.dc-wall' });
      await p.settle(200);
      check((await count('.dc-note[data-draft]')) === 0 && (await fake('sent()')) === 0, `${tag}: N does nothing`);
      await p.guest(`const n = doc.querySelector('.dc-note[data-source="user"]'); n.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return true`);
      await p.settle(200);
      check((await count('.dc-note-edit')) === 0, `${tag}: a double-click does not open an editor`);
    } else {
      // The rail writes notes as the page does.
      check((await count('.dc-note[data-interactive="true"]')) > 0, `${tag}: they can be changed here`);
      await p.key('n', { focus: '.dc-wall' });
      await checkSoon(() => visible('.dc-note[data-draft="true"] textarea'), `${tag}: N opens a note to write in`);
      await p.shot(`${tag}-writing`);
      await p.key('Escape', { code: 'Escape' });
      await checkSoon(async () => (await count('.dc-note-edit')) === 0, `${tag}: Escape puts it away`);
    }
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' }).catch(() => undefined);
    await p.settle(500);
    // A note whose text runs past its card says so: the ellipsis mark, and the whole text as its tooltip
    check((await p.guest(`return doc.querySelector('.dc-note[data-key="n:long-1"]')?.dataset.clipped`)) === 'true', `${tag}: a long note is marked as cut off`);
    check((await p.guest(`return doc.querySelector('.dc-note[data-key="n:note-1"]')?.dataset.clipped`)) === 'false', `${tag}: a short one is not`);
    check((await p.guest(`return doc.querySelector('.dc-note[data-key="n:long-1"]')?.title.length ?? 0`)) > 300, `${tag}: the card's tooltip holds the whole text`);
    check((await p.guest(`return getComputedStyle(doc.querySelector('.dc-note[data-key="n:long-1"] .dc-note-body'), '::after').content`)).includes('\u2026'), `${tag}: the ellipsis shows`);
    await p.shot(`${tag}-notes`);
    await p.close();
  }
};
