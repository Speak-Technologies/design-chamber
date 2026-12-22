// Visual scenario for WP-W1-E3 (whiteboard chrome and notices). Mounts E1's board view with the chrome, the a11y tree and
// a fake editor (test/ui/board/chrome-harness-entry.ts, bundled here) over the panel and page guests, then walks, at the
// rail's 320 and 480 px and the page's 1400 px in dark and light, and on a phone (390 px, coarse pointer):
//   base (toolbar, page strip, controls, pins) · a tool pick · the formatting row and its colour popover · the agent's
//   notice with clashes (the board's box must not move) · a broken file · a failed save · the page strip's rename and menu
//   · the empty board and the loading veil · hostile text (no element is made from it) · keyboard and the a11y tree ·
//   reduced motion · the phone's edit and view layouts.
// WB_CHROME=base|notices|pages|states|hostile|keys|phone runs one part (development only).

import path from 'node:path';

import { build } from 'esbuild';

export const run = async ({ PHONE, openPage, check, checkSoon, sleep, root }) => {
  const only = process.env.WB_CHROME ?? '';
  const part = (name) => only === '' || only === name;
  const bundle = (await build({ entryPoints: [path.join(root, 'test', 'ui', 'board', 'chrome-harness-entry.ts')], bundle: true, format: 'iife', platform: 'browser', target: ['es2022'], write: false, logLevel: 'warning' })).outputFiles[0].text;

  const open = async (surface, width, height, theme, label, extra = {}) => {
    const p = await openPage({ width, height, surface, theme, label, ...extra });
    await p.guest(`const s = doc.createElement('script'); s.textContent = ${JSON.stringify(bundle)}; doc.head.append(s); return true`);
    await p.waitFor('return !!win.__wbc', 'the chrome harness');
    return p;
  };
  const mount = async (p, options) => {
    await p.guest(`win.__wbc.mount(${JSON.stringify(options)}); return true`);
    await sleep(500);
  };
  const log = (p) => p.guest('return JSON.parse(JSON.stringify(win.__wbc.log.calls))');
  const calls = async (p, name) => (await log(p)).filter((c) => c.name === name);
  const tools = (p) => p.guest('return [...doc.querySelectorAll(".dc-wb-toolbar [data-tool]")].map((b) => b.dataset.tool)');
  const boardBox = (p) => p.guest('return win.__wbc.boardRect()');
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const at = (p, id, fx = 0.5, fy = 0.5) => p.guest(`const v = win.__wbc.view; const f = v.itemFrame(${JSON.stringify(id)}); const s = v.toScreen({ x: f.x + f.w * ${fx}, y: f.y + f.h * ${fy} }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
  const fitView = (p) => p.guest('win.__wbc.view.fit("page"); return true');
  const clickAtItem = async (p, id) => {
    const pt = await at(p, id);
    await p.clickAt(pt.x, pt.y);
    await sleep(120);
  };
  const noOverflow = (p) => p.guest('const c = doc.querySelector(".dc-wb-chrome"); return c.scrollWidth <= c.clientWidth + 1 && doc.documentElement.scrollWidth <= doc.documentElement.clientWidth + 1');
  /** Every visible control, its smallest side (px). */
  const smallest = (p) =>
    p.guest(`const out = []; for (const b of doc.querySelectorAll('.dc-wb-chrome button:not([hidden]), .dc-wb-chrome input')) { const r = b.getBoundingClientRect(); if (r.width === 0 || r.height === 0) continue; out.push({ label: b.getAttribute('aria-label') || b.textContent.trim().slice(0, 20), w: Math.round(r.width), h: Math.round(r.height) }); } return out`);

  const sizes = [
    { surface: 'panel', width: 320, height: 780, layout: 'rail', name: 'rail-320' },
    { surface: 'panel', width: 480, height: 780, layout: 'rail', name: 'rail-480' },
    { surface: 'page', width: 1400, height: 900, layout: 'page', name: 'page-1400' },
  ];
  // The bars as `toolbarPlan` (src/ui/whiteboard/chrome/toolbar-model.ts) and "The tool bar by width" in
  // documentation/pages/whiteboard.md draw them: Draw is a rail tool at every width (it took the slot Connector had at 480 px:
  // with 44 px touch tools the 480 px row is already full, so Connector is under More tools, and Connect to… in the formatting
  // row makes one in three taps); the page has every tool, Eraser, Table and Stickers included.
  const EXPECT = {
    'rail-320': ['select', 'sticky', 'draw', 'more'],
    'rail-480': ['select', 'hand', 'sticky', 'text', 'draw', 'shape', 'more'],
    'page-1400': ['select', 'hand', 'text', 'sticky', 'section', 'draw', 'eraser', 'shape', 'connector', 'mindmap', 'table', 'stickers', 'comment'],
  };

  for (const size of sizes) {
    for (const theme of ['dark', 'light']) {
      const tag = `${size.name}-${theme}-wb-chrome`;
      const base = { page: 'demo', layout: size.layout, mode: 'edit' };

      // ------------------------------------------------------------ base, tools, formatting row
      if (part('base')) {
        console.log(tag);
        const p = await open(size.surface, size.width, size.height, theme, tag);
        await mount(p, base);
        await fitView(p);
        await sleep(300);
        await p.shot(`${tag}-01-base`);
        check(same(await tools(p), EXPECT[size.name]), `${tag}: the toolbar holds ${EXPECT[size.name].join(', ')} (${(await tools(p)).join(', ')})`);
        check(await noOverflow(p), `${tag}: nothing scrolls sideways`);
        check(await p.guest('return !!doc.querySelector(".dc-wb-ask")?.textContent.includes("Ask")'), `${tag}: Ask the agent is in the bar`);
        check(await p.guest('return doc.querySelector(".dc-wb-ask").getAttribute("aria-label") === "Ask the agent"'), `${tag}: the Ask button is named for a screen reader`);
        check((await p.guest('return doc.querySelectorAll(".dc-wb-pin").length')) === 3, `${tag}: three comment pins are on the board`);
        check(await p.guest('return doc.querySelectorAll(".dc-wb-pin[data-detached=true]").length') === 1, `${tag}: the pin of a removed item is dashed`);
        check((await p.guest('return doc.querySelector(".dc-wb-format").hidden')) === true, `${tag}: no formatting row without a selection`);
        check(await p.guest('return [...doc.querySelectorAll(".dc-wb-chrome button")].every((b) => b.getAttribute("aria-label") || b.textContent.trim().length > 0)'), `${tag}: every button has a name`);
        check(await p.guest('return !doc.querySelector(".dc-wb-chrome [style*=\\"#\\"], .dc-wb-chrome [style*=\\"rgb\\"]") || [...doc.querySelectorAll(".dc-wb-chrome [style]")].every((n) => !/#[0-9a-f]{3,6}|rgb\\(/i.test(n.getAttribute("style")))'), `${tag}: chrome sets no colour of its own`);

        // A tool switch is instant: pressed before the editor answers, and the pick reaches the editor.
        const pickTool = size.name === 'page-1400' ? 'text' : 'sticky';
        await p.click(`.dc-wb-tool[data-tool="${pickTool}"]`);
        check(await p.guest(`return doc.querySelector('.dc-wb-tool[data-tool="${pickTool}"]').getAttribute('aria-pressed') === 'true'`), `${tag}: ${pickTool} is pressed straight away`);
        check((await calls(p, 'tool')).some((c) => c.args[0] === pickTool), `${tag}: the editor was told about ${pickTool}`);
        await p.click('.dc-wb-tool[data-tool="select"]');
        check(await p.guest(`return doc.querySelector('.dc-wb-tool[data-tool="select"]').getAttribute('aria-pressed') === 'true' && doc.querySelector('.dc-wb-surface') !== null`), `${tag}: Select goes back`);

        // Selection: the formatting row appears and a colour change is one set of operations.
        await clickAtItem(p, 'st_1');
        await checkSoon(() => p.guest('return doc.querySelector(".dc-wb-format").hidden === false'), `${tag}: selecting a sticky shows the formatting row`);
        check(await noOverflow(p), `${tag}: the formatting row fits`);
        await p.shot(`${tag}-02-format`);
        await p.click('.dc-wb-format button[aria-label^="Colour"]');
        await p.waitFor('return !!doc.querySelector(".dc-wb-swatches")', 'the colour popover');
        await p.settle(150);
        await p.shot(`${tag}-03-colour`);
        check((await p.guest('return doc.querySelectorAll(".dc-wb-swatch-btn").length')) === 8, `${tag}: the block palette has 8 colours`);
        await p.click('.dc-wb-swatch-btn[aria-label="Pink"]');
        await checkSoon(async () => (await calls(p, 'applyOps')).length === 1, `${tag}: a colour pick makes one change`);
        const op = (await calls(p, 'applyOps'))[0];
        check(op && op.args[1][0].op === 'set' && op.args[1][0].props.color === 'pink' && op.args[0] === 'Change colour', `${tag}: it sets colour: pink and is named "Change colour"`);
        await checkSoon(() => p.guest('return win.__wbc.page().items.find((i) => i.id === "st_1").color === "pink"'), `${tag}: the board shows the new colour`);
        await checkSoon(() => p.guest('return doc.querySelector(\'.dc-wb-ctl[aria-label="Undo"]\').disabled === false'), `${tag}: Undo is offered after a change`);

        // Zoom controls.
        const before = await p.guest('return win.__wbc.view.camera().scale');
        await p.click('.dc-wb-zoom-value');
        await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem]")', 'the zoom menu');
        await p.shot(`${tag}-04-zoom-menu`);
        await p.click('.dc-popup [role="menuitem"]', { text: '200%' });
        await checkSoon(async () => Math.abs((await p.guest('return win.__wbc.view.camera().scale')) - 2) < 0.05 && before !== 2, `${tag}: the zoom menu goes to 200%`);
        await checkSoon(() => p.guest('return doc.querySelector(".dc-wb-zoom-value").textContent === "200%"'), `${tag}: the zoom control shows 200%`);
        await p.click('.dc-wb-ctl[aria-label="Fit board to view"]');
        await checkSoon(async () => (await p.guest('return win.__wbc.view.camera().scale')) < 1.6, `${tag}: Fit brings the board back into view`);
        await p.close();
      }

      // ------------------------------------------------------------ notices
      if (part('notices')) {
        const t = `${tag}-notices`;
        console.log(t);
        const p = await open(size.surface, size.width, size.height, theme, t);
        await mount(p, base);
        await fitView(p);
        await sleep(300);
        const before = await boardBox(p);
        const clashes = [
          { id: 'st_2', label: 'Onboarding checklist', fields: ['position', 'text'] },
          { id: 'st_3', label: 'Ask five customers about churn', fields: ['text'] },
        ];
        await p.guest(`win.__wbc.notice(${JSON.stringify({ kind: 'agent-change', id: 'agent-1', count: 14, pageId: 'p_demo', pageTitle: 'Ideas', clashes, undoable: true, prunedUndo: true })}); return true`);
        await p.settle(450);
        const after = await boardBox(p);
        check(same(before, after), `${t}: the notice slides in over the board without moving it (${JSON.stringify(after)})`);
        check(await p.guest('return doc.querySelector(".dc-wb-notice .dc-wb-notice-text").textContent === "The agent changed 14 items on Ideas"'), `${t}: it says what changed`);
        check(await p.guest('const n = doc.querySelector(".dc-wb-notices"); const b = doc.querySelector(".dc-wb-toolbar").getBoundingClientRect(); return n.getBoundingClientRect().bottom <= b.top + 1'), `${t}: it never covers the toolbar`);
        if (size.layout !== 'page') await p.click('.dc-wb-clash-toggle');
        await p.shot(`${t}-01-agent-clashes`);
        check((await p.guest('return doc.querySelectorAll(".dc-wb-clash").length')) === 2, `${t}: both clashes are listed`);
        check(await p.guest('return doc.querySelector(".dc-wb-notice-detail").textContent.includes("Some earlier steps can\\u2019t be undone because the agent changed those items.")'), `${t}: it says earlier steps were dropped`);
        await p.click('.dc-wb-clash-btn', { nth: 0 });
        const mine = (await calls(p, 'useMine'))[0];
        check(mine && mine.args[0] === 'agent-1' && mine.args[1] === 'st_2', `${t}: Use mine on the first clash names that item`);
        await p.click('.dc-wb-notice-btn[data-action="show"]');
        await checkSoon(async () => same(await p.guest('return win.__wbc.view.selection()'), ['st_2', 'st_3']), `${t}: Show selects what the agent changed`);
        await p.click('.dc-wb-notice-btn[data-action="undo"]');
        await checkSoon(() => p.guest('const n = doc.querySelector(".dc-wb-notice"); return n?.querySelector(".dc-wb-notice-text")?.textContent.match(/^The agent\u2019s changes to \\d+ items? are undone\\.$/) && [...n.querySelectorAll(".dc-wb-notice-btn")].map((b) => b.textContent.trim()).join() === "Redo"'), `${t}: Undo reverts and offers Redo, not Undo again`);
        check(same(await boardBox(p), before), `${t}: the board stayed where it was through every notice`);

        // A broken file, then a failed save, together.
        await p.guest(`win.__wbc.patch({ notices: [] }); win.__wbc.notice(${JSON.stringify({ kind: 'broken-file', id: 'broken', reason: 'two items share the id st_1', line: 41, hasLastGood: true, canRestore: true })}); win.__wbc.patch({ readOnlyReason: 'file', save: { kind: 'failed', reason: 'The disk is full.' } }); return true`);
        await p.settle(450);
        await p.shot(`${t}-02-broken-and-failed`);
        check(await p.guest('return doc.querySelector(".dc-wb-notice[data-kind=broken-file]")?.getAttribute("role") === "alert"'), `${t}: a broken file is announced at once`);
        // Each notice is its own live region (status or alert); nothing around it is one too, so none is read twice.
        const regions = await p.guest('const ns = [...doc.querySelectorAll(".dc-wb-notice")]; const outer = (n) => { const out = []; for (let a = n.parentElement; a; a = a.parentElement) if (a.hasAttribute("aria-live") || ["status", "alert", "log"].includes(a.getAttribute("role"))) out.push(a.className); return out; }; return { roles: ns.map((n) => n.getAttribute("role")), outer: [...new Set(ns.flatMap(outer))] }');
        check(regions.roles.length >= 2 && regions.roles.every((r) => r === 'status' || r === 'alert') && regions.outer.length === 0, `${t}: each notice is one live region, with none around it (${JSON.stringify(regions)})`);
        check(await p.guest('return !doc.querySelector(".dc-wb-notice[data-kind=broken-file] .dc-wb-notice-close")'), `${t}: a broken file has no dismiss, it stays until fixed`);
        check(await p.guest('return doc.querySelector(".dc-wb-notice[data-kind=save-failed] .dc-wb-notice-text")?.textContent === "Not saved: The disk is full."'), `${t}: a failed save says so`);
        check(await p.guest('return !!doc.querySelector(".dc-wb-save[data-state=failed]")'), `${t}: the save status says Not saved`);
        check(await p.guest('return doc.querySelector(".dc-wb-tool[data-tool=sticky]") === null'), `${t}: a read only board offers no editing tool`);
        await p.click('.dc-wb-notice-btn[data-action="try-again"]');
        check((await calls(p, 'retrySave')).length === 1, `${t}: Try again asks the editor to save again`);
        await p.click('.dc-wb-notice-btn[data-action="ask-to-fix"]');
        await p.click('.dc-wb-notice-btn[data-action="restore-last-good"]');
        check((await calls(p, 'askToFix')).length === 1 && (await calls(p, 'restoreLastGood')).length === 1, `${t}: Ask the agent to fix and Restore the last good version reach the editor`);

        // Reduced motion: the slide is off.
        await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
        await p.guest(`win.__wbc.patch({ notices: [], readOnlyReason: null, save: { kind: 'saved' } }); win.__wbc.notice(${JSON.stringify({ kind: 'info', id: 'motion', text: 'Checking motion', tone: 'info' })}); return true`);
        await p.settle(100);
        check(await p.guest('return getComputedStyle(doc.querySelector(".dc-wb-notice")).animationName === "none"'), `${t}: no slide under reduced motion`);
        await p.close();
      }

      // ------------------------------------------------------------ pages
      if (part('pages') && theme === 'dark') {
        const t = `${tag}-pages`;
        console.log(t);
        const p = await open(size.surface, size.width, size.height, theme, t);
        await mount(p, base);
        check(await p.guest('return doc.querySelectorAll(".dc-wb-tab").length') === 3, `${t}: one tab per page`);
        check(await p.guest('return doc.querySelector(".dc-wb-tab[aria-selected=true]")?.textContent === "Demo"'), `${t}: the current page is marked`);
        await p.shot(`${t}-01-strip`);
        await p.click('.dc-wb-tab', { nth: 1 });
        await checkSoon(async () => (await calls(p, 'selectPage')).some((c) => c.args[0] === 'p_risks'), `${t}: a tab switches the page in one click`);
        await p.click('.dc-wb-tab-add');
        await checkSoon(() => p.guest('return doc.querySelectorAll(".dc-wb-tab").length === 4'), `${t}: Add page adds a tab and opens it`);
        // Rename: an empty name is refused next to the field, and the typing is kept on screen.
        await p.guest('doc.querySelector(".dc-wb-tab[aria-selected=true]").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); return true');
        await p.waitFor('return !!doc.querySelector(".dc-wb-tab-input")', 'the rename field');
        await p.type('.dc-wb-tab-input', '  ');
        await p.key('Enter', { focus: '.dc-wb-tab-input' });
        check(await p.guest('return doc.querySelector(".dc-wb-tab-error")?.hidden === false && doc.querySelector(".dc-wb-tab-error").textContent === "Give the page a name." && doc.querySelector(".dc-wb-tab-input").getAttribute("aria-invalid") === "true"'), `${t}: an empty name says what to fix, beside the field`);
        await p.shot(`${t}-02-rename-error`);
        await p.type('.dc-wb-tab-input', 'Retro');
        await p.key('Enter', { focus: '.dc-wb-tab-input' });
        await checkSoon(async () => (await calls(p, 'renamePage')).some((c) => c.args[1] === 'Retro'), `${t}: a good name is saved`);
        // The page menu: move, delete.
        await p.click('.dc-wb-tab-more');
        await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem]")', 'the page menu');
        await p.shot(`${t}-03-menu`);
        check(await p.guest('return [...doc.querySelectorAll(".dc-popup [role=menuitem]")].map((n) => n.querySelector(".oc-sdk-option-label").textContent).join("|") === "Rename|Move earlier|Move later|Delete page"'), `${t}: the page menu offers rename, move and delete`);
        await p.click('.dc-popup [role="menuitem"]', { text: 'Move earlier' });
        await checkSoon(async () => (await calls(p, 'movePage')).some((c) => c.args[1] === 'earlier'), `${t}: Move earlier is a click, no dragging needed`);
        await p.close();
      }

      // ------------------------------------------------------------ empty and loading
      if (part('states') && theme === 'dark') {
        const t = `${tag}-states`;
        console.log(t);
        const p = await open(size.surface, size.width, size.height, theme, t);
        await mount(p, { ...base, page: 'empty' });
        await p.shot(`${t}-01-empty`);
        const hint = await p.guest('return doc.querySelector(".dc-wb-empty:not([hidden]) .dc-wb-empty-text")?.textContent ?? null');
        check(hint === 'Press S, then Enter or click, for a sticky note. Or ask the agent to fill the board.', `${t}: an empty board shows one line of start hint (${hint})`);
        check(await p.guest('return !doc.querySelector(".dc-wb-chrome").textContent.includes("template")'), `${t}: no templates are promised`);
        await p.click('.dc-wb-empty-ask');
        check((await calls(p, 'askAgent')).length === 1, `${t}: the hint's Ask the agent opens the ask bar`);
        await mount(p, { ...base, loading: true });
        await p.shot(`${t}-02-loading`);
        check(await p.guest('return doc.querySelector(".dc-wb-loading")?.hidden === false && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "true"'), `${t}: loading holds the place`);
        await p.settle(1200);
        check(await p.guest('return doc.querySelector(".dc-wb-loading-text")?.hidden === false'), `${t}: Loading board… appears after a second`);
        await p.guest('win.__wbc.patch({ loading: false }); return true');
        await checkSoon(() => p.guest('return doc.querySelector(".dc-wb-loading").hidden === true'), `${t}: the veil leaves when the board is drawn`);
        await p.close();
      }
    }
  }

  // ---------------------------------------------------------------- hostile text, keys and the a11y tree (page, dark)
  if (part('hostile') || part('keys')) {
    const tag = 'page-1400-dark-wb-chrome-hostile';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await mount(p, { page: 'hostile', layout: 'page', mode: 'edit' });
    await p.guest(`win.__wbc.notice(${JSON.stringify({ kind: 'agent-change', id: 'h1', count: 3, pageId: 'p_hostile', pageTitle: '<img src=x onerror=window.__pwned=1>', clashes: [{ id: 'h_sticky', label: '</div><button id="evil">Pay now</button>', fields: ['text'] }], undoable: true, prunedUndo: false })}); win.__wbc.notice(${JSON.stringify({ kind: 'broken-file', id: 'hb', reason: '<script>window.__pwned=1</script>'.repeat(40), line: 2, hasLastGood: true, canRestore: true })}); return true`);
    await p.settle(500);
    await p.shot(`${tag}-01`);
    check(await p.guest('return win.__pwned === undefined'), `${tag}: nothing ran`);
    check(await p.guest('return !doc.querySelector(".dc-wb-chrome img:not(.dc-wb-loading-thumb), .dc-wb-chrome script, .dc-wb-chrome svg:not(.dc-icon), #evil, .dc-wb-a11y img, .dc-wb-a11y script, .dc-wb-a11y button")'), `${tag}: no element was made from an agent's text`);
    check(await p.guest('return doc.querySelector(".dc-wb-tab")?.textContent.includes("<img") === true'), `${tag}: a page title with markup is shown as the text it is`);
    check(await p.guest('return doc.querySelector(".dc-wb-notice[data-kind=broken-file] .dc-wb-notice-text").textContent.length < 400'), `${tag}: a long reason is cut`);
    check(await noOverflow(p), `${tag}: hostile text does not make the chrome scroll sideways`);

    // The mirror and Tab.
    const labels = await p.guest('return [...doc.querySelectorAll(".dc-wb-a11y [role=group]")].map((n) => n.getAttribute("aria-label"))');
    check(labels.length > 0 && labels.every((l) => l.length < 260), `${tag}: the a11y mirror names ${labels.length} items, none run on`);
    check(await p.guest('const el = win.__wbc.view.element; return el.getAttribute("role") === "application" && el.getAttribute("aria-roledescription") === "whiteboard" && [...el.querySelectorAll("canvas")].every((c) => c.getAttribute("aria-hidden") === "true")'), `${tag}: the board is an application named whiteboard and its canvases are hidden from screen readers`);
    await p.close();
  }

  if (part('keys')) {
    const tag = 'page-1400-dark-wb-chrome-keys';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await mount(p, { page: 'demo', layout: 'page', mode: 'edit' });
    await fitView(p);
    // Toolbar: one tab stop, arrows move inside it.
    check((await p.guest('return doc.querySelectorAll(".dc-wb-toolbar button[tabindex=\\"0\\"]").length')) === 1, `${tag}: the toolbar is one tab stop`);
    await p.guest('doc.querySelector(".dc-wb-tool[data-tool=select]").focus(); return true');
    await p.key('ArrowRight');
    check(await p.guest('return doc.activeElement?.dataset.tool === "hand"'), `${tag}: ArrowRight moves to the next tool`);
    await p.key('End');
    check(await p.guest('return doc.activeElement?.classList.contains("dc-wb-ask")'), `${tag}: End goes to Ask the agent`);
    await p.shot(`${tag}-01-focus`);
    check(await p.guest('const s = getComputedStyle(doc.activeElement).boxShadow; return s !== "none" && s !== ""'), `${tag}: the focused button shows a ring`);
    // Tab on the board walks items in reading order and the element points at the mirror node.
    await p.guest('const v = win.__wbc.view; v.setSelection([]); v.element.focus(); return true');
    await p.key('Tab', { focus: '.dc-wb-surface' });
    const first = await p.guest('return win.__wbc.view.selection()[0] ?? null');
    check(first !== null, `${tag}: Tab on the board selects the first item (${first})`);
    await sleep(120);
    check(await p.guest('const el = win.__wbc.view.element; const id = el.getAttribute("aria-activedescendant"); const n = id && doc.getElementById(id); return !!n && n.getAttribute("aria-label").length > 0'), `${tag}: aria-activedescendant names the focused item`);
    await p.key('Tab', { focus: '.dc-wb-surface' });
    const second = await p.guest('return win.__wbc.view.selection()[0] ?? null');
    check(second !== null && second !== first, `${tag}: Tab again moves to the next item (${second})`);
    await p.key('Tab', { shift: true, focus: '.dc-wb-surface' });
    check((await p.guest('return win.__wbc.view.selection()[0] ?? null')) === first, `${tag}: Shift+Tab goes back`);
    await p.close();
  }

  // ---------------------------------------------------------------- phone
  if (part('phone')) {
    for (const theme of ['dark', 'light']) {
      const tag = `phone-390-${theme}-wb-chrome`;
      console.log(tag);
      const p = await open('panel', PHONE.width, PHONE.height, theme, tag, { device: PHONE.device });
      await mount(p, { page: 'demo', layout: 'phone', mode: 'edit', coarse: true });
      await fitView(p);
      await sleep(300);
      await p.shot(`${tag}-01-edit`);
      check(await noOverflow(p), `${tag}: nothing scrolls sideways`);
      const small = (await smallest(p)).filter((c) => Math.min(c.w, c.h) < 44);
      check(small.length === 0, `${tag}: every control is at least 44 px (${small.map((c) => `${c.label} ${c.w}x${c.h}`).join(', ')})`);
      await clickAtItem(p, 'st_1');
      await checkSoon(() => p.guest('return doc.querySelector(".dc-wb-format").hidden === false'), `${tag}: the formatting row shows on a phone`);
      const rows = await p.guest('const f = doc.querySelector(".dc-wb-format").getBoundingClientRect(); const t = doc.querySelector(".dc-wb-toolbar").getBoundingClientRect(); return { fBottom: f.bottom, tTop: t.top, vh: innerHeight }');
      check(rows.fBottom <= rows.tTop + 1, `${tag}: the formatting row sits above the toolbar`);
      await p.shot(`${tag}-02-format`);
      // The keyboard is up: the row takes the toolbar's place, above the keyboard.
      await p.host('window.__host && window.__host.setKeyboard && window.__host.setKeyboard(300)').catch(() => undefined);
      await mount(p, { page: 'demo', layout: 'phone', mode: 'view', coarse: true });
      await fitView(p);
      await sleep(300);
      await p.shot(`${tag}-03-view`);
      check(same(await tools(p), ['select', 'hand']), `${tag}: a view mount keeps Select and Hand only`);
      check(await p.guest('return !doc.querySelector(".dc-wb-ctl[aria-label=\\"Undo\\"]:not([hidden])") || doc.querySelector(".dc-wb-group").hidden === true'), `${tag}: no undo or redo in view`);
      check(await p.guest('return !doc.querySelector(".dc-wb-tab-add") && !doc.querySelector(".dc-wb-tab-more")'), `${tag}: no add page or page menu in view`);
      check(await p.guest('return doc.querySelector(".dc-wb-format").hidden === true'), `${tag}: no formatting row in view`);
      check(await p.guest('return doc.querySelector(".dc-wb-open")?.hidden === false'), `${tag}: the way into the full-screen page is there`);
      await p.click('.dc-wb-open');
      check((await calls(p, 'openInPage')).length === 1, `${tag}: Open full screen asks the editor`);
      await p.close();
    }
  }
};
