// An open drawer and anything floating (the wall's row of buttons, the drawing tools and their options, Find, Map, Ask, the message box, the whiteboard's tools,
// a board's buttons) never cover each other: every drawer of a canvas, a whiteboard and a design system, at 316 and
// 480 px, short and tall, with a mouse and on a tablet, as it opens, with the message box open and after a resize.
// A drawer at full height covers the view above it whole, so there nothing may show through or over it.
// DC_FLOATS_ONLY=<tag regex> limits the variants while iterating.

const SLUG = 'coffee-subscription';
const TABLET = { formFactor: 'tablet', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 0, left: 0 }, keyboard: 0 };

/** The canvas's drawing tools, the row of the tool's options and the notices over them (tool-row.ts). */
const TOOLS = ['.dc-tool-row .dc-wb-toolbar', '.dc-tool-row .dc-wb-ask', '.dc-tool-row .dc-wb-format', '.dc-tool-row .dc-wb-notice'];

const CANVAS = {
  main: '.dc-design-main',
  column: '.dc-wall-col',
  floats: ['.dc-wall-bar select', '.dc-wall-bar button', '.dc-ask-launch', '.dc-minimap-show', '.dc-minimap-map', '.dc-arrange-bar', '.dc-floor-hint[data-shown="true"]', '.dc-ask:not([data-dc-ghost]) .dc-ask-box', ...TOOLS],
};
const BOARD = {
  main: '.dc-wb-frame-main',
  column: '.dc-wb-stage',
  floats: ['.dc-wb-ask', '.dc-wb-zoom', '.dc-wb-toolbar', '.dc-wb-format', '.dc-wb-top > *', '.dc-wb-frame > .dc-ask:not([data-dc-ghost]) .dc-ask-box'],
};
const SYSTEM = {
  main: '.dc-syspg-body',
  column: '.dc-syspg-stage',
  floats: ['.dc-syspg-view', '.dc-syspg-askbtn', '.dc-syspg-stage .dc-bc-tools button', '.dc-syspg-stage > .dc-ask:not([data-dc-ghost]) .dc-ask-box'],
};

export const run = async ({ openPage, check, listReady, thumbsReady, wallReady }) => {
  const only = process.env.DC_FLOATS_ONLY ? new RegExp(process.env.DC_FLOATS_ONLY) : null;
  const q = (value) => JSON.stringify(value);
  const variant = async (tag, options, run) => {
    if (only && !only.test(tag)) return;
    console.log(tag);
    const p = await openPage({ surface: 'panel', theme: 'light', label: tag, ...options });
    await run(p, tag);
    await p.close();
  };

  /** Everything that floats or sits above the drawer, and what is wrong with each. */
  const probe = (p, spec) =>
    p.guest(`const main = doc.querySelector(${q(spec.main)}); const dock = main?.querySelector(':scope > .dc-dock'); const col = doc.querySelector(${q(spec.column)});
      const shut = !dock || !dock.querySelector('.dc-sheet') || !dock.getClientRects().length;
      if (shut && !${q(spec.noDrawer ?? false)}) return { drawer: null, bad: ['no drawer is open'] };
      const d = shut ? { top: main.getBoundingClientRect().bottom, bottom: main.getBoundingClientRect().bottom, height: 0 } : dock.getBoundingClientRect(); const c = col.getBoundingClientRect(); const full = main.dataset.drawer === 'full';
      const els = [...new Set(${q(spec.floats)}.flatMap((s) => [...doc.querySelectorAll(s)]))].filter((n) => { const r = n.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(n).visibility !== 'hidden' && !n.closest('[data-dc-ghost], [hidden]') && !(dock && dock.contains(n)); });
      const name = (n) => (n.getAttribute('aria-label') || n.textContent.trim() || n.className).replace(/\\s+/g, ' ').slice(0, 22);
      const bad = [];
      for (const n of els) {
        const r = n.getBoundingClientRect();
        const hit = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        const inside = r.top + r.height / 2 >= d.top && r.top + r.height / 2 <= d.bottom;
        if (full) { if (inside && hit && !dock.contains(hit)) bad.push(name(n) + ' shows over the full drawer'); continue; }
        // The whiteboard's message box sits under the drawer, not over it: only a real overlap counts.
        if (r.bottom > d.top + 1 && r.top < d.bottom - 1) bad.push(name(n) + ' is under the drawer by ' + Math.round(r.bottom - d.top));
        else if (col.contains(n) && r.bottom <= d.top + 1 && (r.top < c.top - 1 || r.left < c.left - 1 || r.right > c.right + 1)) bad.push(name(n) + ' sticks out above by ' + Math.round(c.top - r.top));
        else if (!n.matches(':disabled') && !(hit && (n.contains(hit) || hit.contains(n)))) bad.push(name(n) + ' is covered by ' + String((hit?.closest('button') ?? hit)?.className).slice(0, 30));
      }
      if (!full) for (let i = 0; i < els.length; i += 1) for (let j = i + 1; j < els.length; j += 1) {
        const [a, b] = [els[i], els[j]];
        if (a.contains(b) || b.contains(a)) continue;
        const [x, y] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
        if (Math.min(x.right, y.right) - Math.max(x.left, y.left) > 1 && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 1) bad.push(name(a) + ' overlaps ' + name(b));
      }
      return { drawer: full ? 'full' : 'part', dock: Math.round(d.height), room: main.clientHeight, bad };`);

  const verify = async (p, spec, tag) => {
    const got = await probe(p, spec);
    check(got.bad.length === 0, `${tag}: clear (${got.drawer} ${got.dock ?? 0} of ${got.room ?? 0})${got.bad.length ? ` ${got.bad.slice(0, 4).join('; ')}` : ''}`);
    return got;
  };
  const resize = async (p, height) => {
    await p.host(`document.getElementById('g').style.height = '${height}px'`);
    await p.settle(700);
  };
  const askButton = (p) => p.guest('const n = [...doc.querySelectorAll(".dc-ask-launch, .dc-wb-ask, .dc-syspg-askbtn")].find((b) => b.getClientRects().length && !b.hidden); if (!n) return false; const r = n.getBoundingClientRect(); const at = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!at && n.contains(at)');
  const typed = (p) => p.guest('const n = doc.querySelector(".dc-ask:not([data-dc-ghost]):not([hidden]) .dc-ask-input"); if (!n) return null; const r = n.getBoundingClientRect(); return doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === n');

  /** One drawer's round: as it opens, shorter and back, half height asked for, then the message box in it. */
  const round = async (p, spec, tag, { height, open, close, ask = true }) => {
    if ((await open()) === false) return check(false, `${tag}: could not be opened`);
    await p.settle(900);
    const first = await verify(p, spec, `${tag} on open`);
    await p.shot(`rail-floats-${tag}`);
    await resize(p, Math.round(height * 0.7));
    await verify(p, spec, `${tag} shrunk`);
    await resize(p, height);
    await verify(p, spec, `${tag} grown back`);
    // From full height the bar's button asks for half: what is above must still be clear of it.
    if (first.drawer === 'full' && (await p.guest(`return doc.querySelector(${q(spec.main)})?.dataset.drawer === 'full'`))) {
      await p.click(`${spec.main} .dc-drawer-toggle`);
      await p.settle(700);
      await verify(p, spec, `${tag} half asked for`);
    }
    if (ask && (await askButton(p))) {
      await p.openAsk();
      await p.settle(800);
      await verify(p, spec, `${tag} with the message box`);
      const seen = await typed(p);
      check(seen !== false, `${tag}: what is typed can be seen (${seen})`);
      await p.shot(`rail-floats-${tag}-ask`);
      await resize(p, Math.round(height * 0.7));
      await verify(p, spec, `${tag} with the message box, shrunk`);
      await resize(p, height);
      await verify(p, spec, `${tag} with the message box, grown back`);
      await p.guest('const b = doc.querySelector(".dc-ask:not([data-dc-ghost]):not([hidden]) .dc-ask-close"); b?.click(); return true');
      await p.settle(600);
    }
    await close();
    await p.settle(700);
  };

  /** With a drawer open: a board picked (its toolbar), and Find. */
  const overlays = async (p, tag, open, close) => {
    await open();
    await p.settle(900);
    if ((await p.guest('return doc.querySelector(".dc-design-main").dataset.drawer')) === 'part') {
      const spot = () => p.guest('const s = doc.querySelector(".dc-stage").getBoundingClientRect(); const n = [...doc.querySelectorAll(".dc-board[data-board]")].find((b) => { const r = b.getBoundingClientRect(); return r.top >= s.top && r.top + 12 <= s.bottom && r.left >= s.left && r.right <= s.right && r.width > 24; }); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: Math.min(r.top + r.height / 2, s.top + s.height / 2) }');
      const card = () => p.guest('const main = doc.querySelector(".dc-design-main"); const dock = main.querySelector(":scope > .dc-dock").getBoundingClientRect(); const c = [...doc.querySelectorAll(".dc-pop, .dc-checkcard")].find((n) => n.getClientRects().length); if (!c) return null; const r = c.getBoundingClientRect(); return { drawer: main.dataset.drawer, under: main.dataset.drawer === "part" && r.bottom > dock.top + 1, height: Math.round(r.height), needs: Math.min(150, c.scrollHeight) }');
      // A press on a board opens a card or a composer; a small drag picks it and brings its toolbar.
      let at = await spot();
      if (at) {
        await p.clickAt(at.x, at.y);
        await p.settle(900);
        const open = await card();
        if (open) {
          check(!open.under && open.height >= open.needs, `${tag}: the card a press opens can be read above the drawer (${q(open)})`);
          await p.shot(`rail-floats-${tag.replace(': ', '-')}-card`);
          await p.key('Escape');
          await p.settle(600);
        }
      }
      at = await spot();
      if (at) {
        await p.drag(at.x, at.y, at.x + 14, at.y + 10);
        await p.settle(900);
        if (await p.guest('return doc.querySelector(".dc-arrange-bar:not(.dc-notes-bar)")?.getClientRects().length > 0')) {
          await p.shot(`rail-floats-${tag.replace(': ', '-')}-picked`);
          await verify(p, CANVAS, `${tag} with a board picked`);
        } else console.log(`${tag}: no board toolbar to check`);
        await p.key('Escape');
        await p.settle(400);
      }
      if (await p.guest('return doc.querySelector(".dc-find-button")?.getClientRects().length > 0')) {
        await p.click('.dc-find-button');
        await p.settle(900);
        const found = await p.guest('const main = doc.querySelector(".dc-design-main"); const dock = main.querySelector(":scope > .dc-dock").getBoundingClientRect(); const find = doc.querySelector(".dc-find"); if (!find || find.hidden) return null; const f = find.getBoundingClientRect(); const input = find.querySelector(".dc-find-input").getBoundingClientRect(); const at = doc.elementFromPoint(input.left + input.width / 2, input.top + input.height / 2); return { drawer: main.dataset.drawer, under: main.dataset.drawer === "part" && getComputedStyle(main.querySelector(":scope > .dc-dock")).visibility !== "hidden" && f.bottom > dock.top + 1, typed: !!at && at.classList.contains("dc-find-input") }');
        check(found !== null && !found.under && found.typed, `${tag}: Find is clear of the drawer and its field in sight (${q(found)})`);
        await p.shot(`rail-floats-${tag.replace(': ', '-')}-find`);
        await p.key('Escape');
        await p.settle(500);
        check(await p.guest('return getComputedStyle(doc.querySelector(".dc-design-main > .dc-dock")).visibility === "visible"'), `${tag}: the drawer is back after Find`);
      }
    }
    await close();
    await p.settle(700);
  };

  /** The drawing tools with their options, a drawing in the hand's box, and Find over them: with no drawer, then with one open. */
  const tools = async (p, tag, open, close) => {
    const here = { ...CANVAS, floats: [...CANVAS.floats, '.dc-find'], noDrawer: true };
    const free = () => p.guest('const w = doc.querySelector(".dc-wall").getBoundingClientRect(); const row = doc.querySelector(".dc-tool-row .dc-wb-bottom").getBoundingClientRect(); for (let y = w.top + 14; y < row.top - 14; y += 10) for (let x = w.left + 24; x < w.right - 80; x += 16) { const at = doc.elementFromPoint(x, y); if (at && at.closest(".dc-wall") && !at.closest(".dc-pin, .dc-checkmark, button")) return { x, y }; } return null');
    for (const drawer of [false, true]) {
      const name = `${tag}-tools${drawer ? '-drawer' : ''}`;
      if (drawer) {
        await open();
        await p.settle(900);
        if ((await p.guest('return doc.querySelector(".dc-design-main").dataset.drawer')) !== 'part') continue;
      }
      await verify(p, here, `${name}: at rest`);
      await p.click('.dc-tool-row .dc-wb-tool[data-tool="text"]');
      await p.settle(600);
      await verify(p, here, `${name}: a tool on`);
      await p.shot(`rail-floats-${name}`);
      const at = await free();
      if (at) {
        await p.clickAt(at.x, at.y);
        await p.settle(300);
        await p.send('Input.insertText', { text: drawer ? 'Two' : 'One' });
        await p.key('Escape');
        await p.settle(700);
        await verify(p, here, `${name}: a drawing picked`);
        await p.shot(`rail-floats-${name}-picked`);
      } else console.log(`${name}: no free place to draw`);
      await p.key('Escape');
      await p.key('v', { focus: '.dc-wall' });
      await p.settle(300);
      await p.key('f', { ctrl: true });
      await p.settle(900);
      await verify(p, here, `${name}: Find open`);
      await p.shot(`rail-floats-${name}-find`);
      await p.key('Escape', { focus: '.dc-find-input' });
      await p.settle(500);
      if (drawer) await close();
      else if (await askButton(p)) {
        await p.openAsk();
        await p.settle(800);
        await verify(p, here, `${name}: the message box`);
        await p.guest('doc.querySelector(".dc-ask:not([data-dc-ghost]):not([hidden]) .dc-ask-close")?.click(); return true');
      }
      await p.settle(700);
    }
  };

  const closeSheet = (p, spec) => async () => {
    await p.guest(`doc.querySelector(${q(`${spec.main} > .dc-dock .dc-sheet-head .dc-iconbtn[aria-label^="Close"]`)})?.click() ?? doc.querySelector(${q(`${spec.main} > .dc-dock .dc-sheet-head .dc-iconbtn`)})?.click(); return true`);
  };
  const press = (p, selector, options) => async () => {
    const there = await p.guest(`return [...doc.querySelectorAll(${q(selector)})].some((n) => n.getClientRects().length > 0)`);
    if (!there) return false;
    await p.click(selector, options);
    return true;
  };
  const fromMenu = (p, label) => async () => {
    await p.click('.dc-toolbar [aria-label="More actions"]');
    await p.settle(400);
    const there = await p.guest(`return [...doc.querySelectorAll('.dc-popup [role^="menuitem"]')].some((n) => n.textContent.trim() === ${q(label)})`);
    if (!there) {
      await p.key('Escape');
      return false;
    }
    await p.click('.dc-popup [role^="menuitem"]', { text: label });
    return true;
  };

  // A tablet's keyboard takes the lower half of the rail while words are being drawn, then while the drawing is picked: what is
  // typed stays in sight, and the tools and their options neither cover it nor leave the wall. With no drawer, then with one.
  for (const width of [320, 480]) {
    for (const drawer of [false, true]) {
      await variant(`keyboard-${width}${drawer ? '-drawer' : ''}`, { width, height: 780, device: TABLET }, async (p, tag) => {
        const here = { ...CANVAS, floats: [...CANVAS.floats, '.dc-find', '.dc-hint', '.dc-arrange-hint', '.dc-draw-layer .dc-wb-editor-bar'], noDrawer: true };
        await listReady(p);
        await thumbsReady(p);
        await p.click(`.dc-row[data-slug="${SLUG}"] .dc-row-main`);
        await wallReady(p, 2);
        if (drawer) {
          await p.click('.dc-layers-button');
          await p.settle(900);
        }
        await p.click('.dc-tool-row .dc-wb-tool[data-tool="text"]');
        await p.settle(300);
        const at = await p.guest('const w = doc.querySelector(".dc-stage").getBoundingClientRect(); const row = doc.querySelector(".dc-tool-row .dc-wb-bottom").getBoundingClientRect(); const top = w.top + 16, end = row.top - 16; for (let y = top + (end - top) * 0.6; y > top; y -= 8) for (let x = w.left + 24; x < w.right - 90; x += 16) { const at = doc.elementFromPoint(x, y); if (at && at.closest(".dc-wall") && !at.closest(".dc-pin, .dc-checkmark, button")) return { x, y }; } return null');
        if (!at) return check(false, `${tag}: no free place to draw`);
        await p.clickAt(at.x, at.y);
        await p.settle(300);
        await p.send('Input.insertText', { text: 'Typed' });
        const state = () => p.guest('const n = doc.activeElement; const r = n.getBoundingClientRect(); const s = doc.querySelector(".dc-stage").getBoundingClientRect(); const x = r.left + Math.min(r.width / 2, 20), y = r.top + r.height / 2; const hit = doc.elementFromPoint(x, y); return { field: n.matches("textarea, input") || n.isContentEditable, seen: !!hit && (n.contains(hit) || hit.contains(n)) && y > s.top && y < s.bottom, at: [Math.round(r.top), Math.round(r.bottom)], stage: [Math.round(s.top), Math.round(s.bottom)], by: String(hit?.className).slice(0, 40) }');
        for (const height of [540, 440]) {
          await resize(p, height);
          const got = await state();
          check(got.field && got.seen, `${tag}: at ${height} px what is typed is in sight (${q(got)})`);
          await verify(p, here, `${tag}: typing at ${height} px`);
          await p.shot(`rail-floats-${tag}-typing-${height}`);
        }
        await p.key('Escape');
        await p.settle(700);
        await verify(p, here, `${tag}: the drawing picked at 440 px`);
        await p.shot(`rail-floats-${tag}-picked`);
        await resize(p, 780);
        await verify(p, here, `${tag}: the keyboard gone`);
        check(await p.guest('return doc.querySelector(".dc-tool-row .dc-wb-toolbar").checkVisibility({ visibilityProperty: true })'), `${tag}: the tools are back`);
        await p.shot(`rail-floats-${tag}-after`);
      });
    }
  }

  for (const [device, kind] of [[null, 'mouse'], [TABLET, 'tablet']]) {
    for (const width of [316, 480]) {
      for (const height of [472, 760]) {
        const size = `${kind}-${width}x${height}`;
        const options = { width, height, ...(device ? { device } : {}) };

        await variant(`canvas-${size}`, options, async (p, tag) => {
          await listReady(p);
          await thumbsReady(p);
          await p.click(`.dc-row[data-slug="${SLUG}"] .dc-row-main`);
          await wallReady(p, 2);
          const close = closeSheet(p, CANVAS);
          const drawers = {
            comments: press(p, '.dc-comments-chip'),
            versions: press(p, '.dc-versions-btn'),
            layers: press(p, '.dc-layers-button'),
            references: fromMenu(p, 'References'),
            tweaks: async () => (await press(p, '.dc-tweaks-btn')()) || fromMenu(p, 'Tweaks')(),
          };
          for (const [name, open] of Object.entries(drawers)) await round(p, CANVAS, `${tag}-${name}`, { height, open, close });
          await overlays(p, `${tag}: comments`, drawers.comments, close);
          await tools(p, tag, drawers.layers, close);
          // The message box first, then a drawer over the same view.
          if (await askButton(p)) {
            await p.openAsk();
            await p.settle(600);
            await press(p, '.dc-comments-chip')();
            await p.settle(900);
            await verify(p, CANVAS, `${tag}: Comments opened over the message box`);
            await resize(p, Math.round(height * 0.7));
            await verify(p, CANVAS, `${tag}: and shrunk`);
          }
        });

        await variant(`board-${size}`, { ...options, query: '&ship=whiteboard' }, async (p, tag) => {
          await p.host('window.frames[0].__dcFake.whiteboards.seed(); window.frames[0].__dcFake.whiteboards.seedOrganise(); true');
          await p.waitFor('return !!doc.querySelector(`[data-slug="align-board"]`)', 'the board listed');
          await p.click('[data-slug="align-board"] button');
          await p.waitFor('return doc.querySelector(".dc-wb-chrome")?.getAttribute("aria-busy") === "false"', 'the board to load');
          await p.settle(800);
          const close = closeSheet(p, BOARD);
          await round(p, BOARD, `${tag}-comments`, { height, open: press(p, '.dc-toolbar-compact [aria-label^="Comments"]'), close });
          await round(p, BOARD, `${tag}-versions`, { height, open: press(p, '.dc-toolbar-compact [aria-label^="Versions"]'), close });
          await round(p, BOARD, `${tag}-layers`, { height, open: press(p, '.dc-wl-trigger'), close });
        });

        await variant(`system-${size}`, options, async (p, tag) => {
          await listReady(p);
          await p.click('.dc-rail-head .dc-iconbtn[aria-label="Design systems"]');
          await p.waitFor('return doc.querySelectorAll(".dc-sys[data-id]").length >= 5', 'the systems');
          await p.click('.dc-sys[data-id="harbor"] .dc-sys-main');
          await p.waitFor('return !!doc.querySelector(".dc-syspg[data-state=\\"ready\\"]")', 'harbor');
          await p.settle(600);
          await round(p, SYSTEM, `${tag}-colours`, { height, open: press(p, '.dc-syspg-row[data-focus-key="row:colours"]'), close: closeSheet(p, SYSTEM) });
        });
      }
    }
  }
};
