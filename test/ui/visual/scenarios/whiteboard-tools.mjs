// Dev scenario for WP-W1-E2 (the board's tools and text editor). Mounts the board view with the tools
// (test/ui/board/tools/harness-entry.ts, bundled here) over the panel and page guests, then: pictures of each tool
// at work (a sticky being typed with its formatting bar, a shape drawn with snap guides, a connector's target and
// anchors, a text being typed, a new section's title) at rail 320 and 480 and the 1400 page, dark and light; and on
// the page, the checks: each tool makes one item in one undo step, the letters pick the tools, typing and undo,
// Escape saves like leaving the field, IME composition (CDP Input.imeSetComposition) is left alone by Enter and Escape, hostile and 20 KB
// pastes are plain text within the limit and say so, the editor follows pan and zoom, connectors snap to items and
// follow them, delete and duplicate.

import path from 'node:path';

import { build } from 'esbuild';

export const run = async ({ openPage, check, checkSoon, sleep, root }) => {
  // WB_E2=pictures|input runs one part (development only).
  const only = process.env.WB_E2 ?? '';
  const part = (name) => only === '' || only === name;
  const bundle = (await build({ entryPoints: [path.join(root, 'test', 'ui', 'board', 'tools', 'harness-entry.ts')], bundle: true, format: 'iife', platform: 'browser', target: ['es2022'], write: false, logLevel: 'warning' })).outputFiles[0].text;

  const open = async (surface, width, height, theme, label) => {
    const p = await openPage({ width, height, surface, theme, label });
    await p.guest(`const s = doc.createElement('script'); s.textContent = ${JSON.stringify(bundle)}; doc.head.append(s); return true`);
    await p.waitFor('return !!win.__wbt', 'the tools harness');
    return p;
  };
  const mount = async (p, name) => {
    await p.guest(`win.__wbt.mount(${JSON.stringify(name)}); return true`);
    await sleep(400);
  };
  const at = (p, id, fx = 0.5, fy = 0.5) =>
    p.guest(`const v = win.__wbt.view; const f = v.itemFrame(${JSON.stringify(id)}); const s = v.toScreen({ x: f.x + f.w * ${fx}, y: f.y + f.h * ${fy} }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
  const worldToPage = (p, x, y) => p.guest(`const v = win.__wbt.view; const s = v.toScreen({ x: ${x}, y: ${y} }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
  const press = (p, x, y, mods = 0) => p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, modifiers: mods });
  const release = (p, x, y, mods = 0) => p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1, modifiers: mods });
  const moveTo = (p, x, y, mods = 0, buttons = 1) => p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: buttons ? 'left' : 'none', buttons, modifiers: mods });
  const drag = async (p, from, to, { steps = 8, mods = 0, hold = false } = {}) => {
    await moveTo(p, from.x, from.y, mods, 0);
    await press(p, from.x, from.y, mods);
    for (let i = 1; i <= steps; i += 1) await moveTo(p, from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps, mods);
    if (!hold) await release(p, to.x, to.y, mods);
    await sleep(80);
  };
  const click = async (p, pt, mods = 0) => {
    await moveTo(p, pt.x, pt.y, mods, 0);
    await press(p, pt.x, pt.y, mods);
    await release(p, pt.x, pt.y, mods);
    await sleep(80);
  };
  const dblclick = async (p, pt) => {
    await moveTo(p, pt.x, pt.y, 0, 0);
    for (const count of [1, 2]) {
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', buttons: 1, clickCount: count });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', buttons: 0, clickCount: count });
    }
    await sleep(120);
  };
  const letter = (p, key, shift = false) => p.key(shift ? key.toUpperCase() : key, { code: `Key${key.toUpperCase()}`, shift, focus: '.dc-wb-surface' });
  const typeText = async (p, text) => {
    await p.send('Input.insertText', { text });
    await sleep(80);
  };
  const editorOpen = (p) => p.guest('return win.__wbt.tools.editor.isOpen()');
  const steps = (p) => p.guest('return win.__wbt.log.length');
  const lastStep = (p) => p.guest('return JSON.parse(JSON.stringify(win.__wbt.log.at(-1) ?? null))');
  const item = (p, id) => p.guest(`return JSON.parse(JSON.stringify(win.__wbt.page().items.find((i) => i.id === ${JSON.stringify(id)}) ?? null))`);
  const plain = (value) => (typeof value === 'string' ? value : (value?.blocks ?? []).map((b) => (b.runs ?? []).map((r) => r.t).join('')).join('\n'));
  /** Put board point (x, y) in the middle of the view at `scale`. */
  const focus = async (p, x, y, scale) => {
    await p.guest(`const v = win.__wbt.view; const r = v.element.getBoundingClientRect(); v.setCamera({ x: r.width / 2 - ${x} * ${scale}, y: r.height / 2 - ${y} * ${scale}, scale: ${scale} }); return true`);
    await sleep(250);
  };
  /** For the pictures: save what was typed and clear the selection, so the next picture shows only its own step. */
  const settle = async (p) => {
    await p.guest('win.__wbt.tools.editor.close(); win.__wbt.view.setSelection([]); return true');
    await sleep(150);
  };
  /** Leave the editor by clicking empty board (a blur commits). */
  const commitByClick = async (p) => {
    const r = await p.guest('const r = win.__wbt.view.element.getBoundingClientRect(); return { x: r.right - 12, y: r.top + 12 }');
    await click(p, r);
    await sleep(120);
  };

  // ---------------------------------------------------------------- pictures at every size and theme
  if (part('pictures'))
    for (const [surface, width, height] of [
      ['panel', 320, 780],
      ['panel', 480, 780],
      ['page', 1400, 900],
    ]) {
      for (const theme of ['dark', 'light']) {
        const tag = `${surface === 'panel' ? 'rail' : 'page'}-${width}-${theme}-wb-e2`;
        console.log(tag);
        const p = await open(surface, width, height, theme, tag);
        await mount(p, 'demo');
        // Each step is centred on its own part of the board, at a scale that reads at this width.
        const scale = width < 400 ? 0.42 : width < 1000 ? 0.6 : 1;

        // A sticky made with a click, typed, with its formatting bar.
        await focus(p, 300, 720, scale);
        await letter(p, 's');
        await click(p, await worldToPage(p, 160, 760));
        await checkSoon(() => editorOpen(p), `${tag}: a new sticky opens for typing`);
        await typeText(p, 'Plan the launch');
        await p.key('b', { code: 'KeyB', ctrl: true });
        await typeText(p, ' this week');
        await sleep(150);
        await p.shot(`${tag}-01-sticky-typing`);
        await settle(p);

        // A shape drawn with a drag, held: its outline and the snap guide to the ellipse above.
        await focus(p, 1410, 875, scale);
        await letter(p, 'r');
        const a = await worldToPage(p, 1500, 820);
        const b = await worldToPage(p, 1323, 930);
        await drag(p, a, b, { hold: true });
        await sleep(100);
        await p.shot(`${tag}-02-shape-drag`);
        await release(p, b.x, b.y);
        await settle(p);

        // The connector tool over a sticky: its outline and anchors.
        await focus(p, 940, 250, scale * 0.85);
        await letter(p, 'l', true);
        const target = await at(p, 'st_3', 0.98, 0.5);
        await moveTo(p, target.x, target.y, 0, 0);
        await sleep(150);
        await p.shot(`${tag}-03-connector-target`);
        // Drag to the rounded shape, held over it.
        const from = await at(p, 'st_3');
        const to = await at(p, 'sh_round');
        await drag(p, from, to, { hold: true });
        await sleep(100);
        await p.shot(`${tag}-04-connector-drag`);
        await release(p, to.x, to.y);
        await settle(p);

        // A text typed where it was clicked.
        await focus(p, 560, 700, scale);
        await letter(p, 't');
        await click(p, await worldToPage(p, 420, 660));
        await typeText(p, 'Launch checklist');
        await sleep(150);
        await p.shot(`${tag}-05-text-typing`);
        await settle(p);

        // A section drawn on empty board: its title selected for typing.
        await focus(p, 340, 1000, scale);
        await letter(p, 'f');
        await drag(p, await worldToPage(p, 40, 880), await worldToPage(p, 640, 1120));
        await checkSoon(() => editorOpen(p), `${tag}: a new section opens its title`);
        await sleep(150);
        await p.shot(`${tag}-06-section-title`);
        await settle(p);
        await p.guest('win.__wbt.view.setCamera({ x: 20, y: 60, scale: ' + scale * 0.45 + ' }); return true');
        await sleep(300);
        await p.shot(`${tag}-07-after`);
        await p.close();
      }
    }

  // ---------------------------------------------------------------- the checks (page, dark)
  if (part('input')) {
    const tag = 'page-1400-dark-wb-e2-input';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await mount(p, 'demo');
    // Board x 0 to 2720 and y -120 to 1680 on screen: the demo on the left and top, empty board right and below.
    await p.guest('win.__wbt.view.setCamera({ x: 40, y: 60, scale: 0.5 }); return true');
    await sleep(250);

    // The letters pick the tools (AD-18).
    for (const [key, shift, tool, option] of [
      ['t', false, 'text', null],
      ['s', false, 'sticky', null],
      ['f', false, 'section', null],
      ['o', false, 'shape', 'ellipse'],
      ['r', true, 'shape', 'rounded'],
      ['d', false, 'shape', 'diamond'],
      ['r', false, 'shape', 'diamond'],
      ['l', false, 'connector', 'line'],
      ['l', true, 'connector', 'connector'],
      ['h', false, 'hand', null],
      ['v', false, 'select', null],
    ]) {
      await letter(p, key, shift);
      const now = await p.guest('return win.__wbt.tool');
      check(now?.id === tool && (option === null || now.option === option), `${tag}: ${shift ? 'Shift+' : ''}${key.toUpperCase()} picks ${tool}${option ? ` (${option})` : ''} (${JSON.stringify(now)})`);
    }

    // Every tool makes one item in one transaction, and one undo takes it away.
    const makeOne = async (name, key, shift, act, type) => {
      const before = await steps(p);
      const count = await p.guest('return win.__wbt.page().items.length');
      await letter(p, key, shift);
      await act();
      await sleep(150);
      if (await editorOpen(p)) await commitByClick(p);
      const step = await lastStep(p);
      const added = step?.ops?.filter((op) => op.op === 'add') ?? [];
      check((await steps(p)) === before + 1 && added.length === 1 && added[0].item.type === type, `${tag}: ${name} is one transaction that adds one ${type} (${JSON.stringify(step?.ops?.map((o) => o.op))}, "${step?.label}")`);
      const id = added[0]?.item?.id;
      check((await p.guest('return win.__wbt.tool.id')) === 'select', `${tag}: after ${name} the tool is Select again`);
      check(await p.guest('return win.__wbt.undo()'), `${tag}: undo after ${name}`);
      check((await p.guest('return win.__wbt.page().items.length')) === count && !(await item(p, id)), `${tag}: one undo takes the ${type} away`);
      await p.guest('win.__wbt.redoStep(); return true');
      return id;
    };
    const stickyId = await makeOne('a sticky click', 's', false, async () => click(p, await worldToPage(p, 200, 800)), 'sticky');
    check((await item(p, stickyId))?.w === 200, `${tag}: a clicked sticky has the default size`);
    await makeOne('a rectangle drag', 'r', false, async () => drag(p, await worldToPage(p, 900, 640), await worldToPage(p, 1060, 760)), 'shape');
    await makeOne('an ellipse click', 'o', false, async () => click(p, await worldToPage(p, 1250, 700)), 'shape');
    await makeOne('a section drag', 'f', false, async () => drag(p, await worldToPage(p, 1500, 0), await worldToPage(p, 1800, 300)), 'section');
    await makeOne('a line', 'l', false, async () => drag(p, await worldToPage(p, 1500, 500), await worldToPage(p, 1700, 520)), 'connector');
    const textId = await makeOne(
      'a typed text',
      't',
      false,
      async () => {
        await click(p, await worldToPage(p, 420, 700));
        await typeText(p, 'Hello board');
      },
      'text',
    );
    check(plain((await item(p, textId))?.text) === 'Hello board', `${tag}: the text holds what was typed`);
    // A text tool click with nothing typed makes nothing.
    const quiet = await steps(p);
    await letter(p, 't');
    await click(p, await worldToPage(p, 420, 900));
    await commitByClick(p);
    check((await steps(p)) === quiet, `${tag}: an empty text is not made`);

    // Connectors snap to items and follow them.
    await letter(p, 'l', true);
    const s1 = await at(p, 'st_1');
    const rect = await at(p, 'sh_rect');
    await moveTo(p, s1.x, s1.y, 0, 0);
    await drag(p, s1, rect);
    await sleep(150);
    const cstep = await lastStep(p);
    const conn = cstep?.ops?.[0]?.item;
    check(conn?.type === 'connector' && conn.from?.item === 'st_1' && conn.to?.item === 'sh_rect' && conn.route === 'elbow' && conn.heads?.end === 'arrow', `${tag}: a connector drag attaches both ends (${JSON.stringify(conn)})`);
    // The rectangle moves (as another change would move it): the connector is redrawn to follow.
    const frameBefore = await p.guest(`return { ...win.__wbt.view.itemFrame(${JSON.stringify(conn?.id)}) }`);
    await p.guest(`const b = win.__wbt.board; const page = b.pages[0]; const items = page.items.map((i) => (i.id === 'sh_rect' ? { ...i, y: 20 } : i)); win.__wbt.board = { ...b, pages: [{ ...page, items }] }; win.__wbt.view.setPage(win.__wbt.board.pages[0]); return true`);
    await sleep(150);
    const frameAfter = await p.guest(`return { ...win.__wbt.view.itemFrame(${JSON.stringify(conn?.id)}) }`);
    check(JSON.stringify(frameBefore) !== JSON.stringify(frameAfter), `${tag}: the connector follows the item it is attached to`);

    // Typing into a sticky: one step on commit, undo puts the words back; Escape saves as leaving the field does.
    await click(p, await at(p, 'st_2'));
    await dblclick(p, await at(p, 'st_2'));
    await checkSoon(() => editorOpen(p), `${tag}: a double-click opens the sticky for typing`);
    await typeText(p, ' today');
    const typedSteps = await steps(p);
    await commitByClick(p);
    check((await steps(p)) === typedSteps + 1 && plain((await item(p, 'st_2'))?.text) === 'Onboarding checklist today', `${tag}: leaving the field saves the text in one step (${JSON.stringify(await lastStep(p))})`);
    await p.guest('win.__wbt.undo(); return true');
    check(plain((await item(p, 'st_2'))?.text) === 'Onboarding checklist', `${tag}: one undo puts the words back`);
    await click(p, await at(p, 'st_3'));
    await p.key('Enter', { focus: '.dc-wb-surface' });
    await checkSoon(() => editorOpen(p), `${tag}: Enter on the selected sticky opens it`);
    await typeText(p, ' and more');
    const cancelSteps = await steps(p);
    await p.key('Escape');
    check(!(await editorOpen(p)) && (await steps(p)) === cancelSteps + 1 && plain((await item(p, 'st_3'))?.text) === 'Ask five customers about churn and more', `${tag}: Escape keeps what was typed, in one step`);
    await p.guest('win.__wbt.undo(); return true');
    check(plain((await item(p, 'st_3'))?.text) === 'Ask five customers about churn', `${tag}: one undo takes it back`);

    // IME: Enter and Escape during a composition belong to the IME; the settled text is kept.
    await dblclick(p, await at(p, 'sh_ell'));
    await checkSoon(() => editorOpen(p), `${tag}: a shape opens for typing`);
    await p.send('Input.imeSetComposition', { text: 'にほ', selectionStart: 2, selectionEnd: 2 });
    await sleep(100);
    check((await p.guest('return doc.querySelector(".dc-wb-editor")?.dataset.composing ?? null')) === 'true', `${tag}: the editor knows an IME is composing`);
    await p.shot(`${tag}-01-ime-composing`);
    await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 229 });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 229 });
    await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
    await sleep(80);
    check(await editorOpen(p), `${tag}: Enter and Escape while composing leave the editor open`);
    await p.send('Input.insertText', { text: '日本' });
    await sleep(100);
    await commitByClick(p);
    const ell = plain((await item(p, 'sh_ell'))?.text);
    check(ell.includes('日本') && !ell.includes('にほ'), `${tag}: the composed text is what is saved (${JSON.stringify(ell)})`);

    // Hostile and huge pastes are plain text within the limit, and the editor says so.
    await dblclick(p, await at(p, 'st_1'));
    await checkSoon(() => editorOpen(p), `${tag}: the sticky opens again`);
    const hostile = '<img src=x onerror="window.__pwned=1">‮evil';
    await typeText(p, hostile + 'x'.repeat(20000));
    await sleep(200);
    const note = await p.guest('const n = doc.querySelector(".dc-wb-editor-note"); return n && !n.hidden ? n.textContent : null');
    check(note !== null && /limited to 10,000 characters/.test(note), `${tag}: a 20 KB paste says the text was cut (${note})`);
    await p.shot(`${tag}-02-cap-note`);
    await commitByClick(p);
    const capped = plain((await item(p, 'st_1'))?.text);
    check(capped.length <= 10000 && capped.includes('<img src=x') && !capped.includes('‮'), `${tag}: the saved text is plain, cleaned and within 10,000 characters (${capped.length})`);
    check((await p.guest('return !win.__pwned && doc.querySelectorAll(".dc-wb-surface img, .dc-wb-editor img").length === 0')) === true, `${tag}: nothing in the text became an element`);

    // The editor follows pan and zoom.
    await dblclick(p, await at(p, 'sh_rect'));
    await checkSoon(() => editorOpen(p), `${tag}: the rectangle opens for typing`);
    const r1 = await p.guest('const r = doc.querySelector(".dc-wb-editor").getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width }');
    await p.guest('const v = win.__wbt.view; const c = v.camera(); v.setCamera({ x: c.x + 50, y: c.y + 30, scale: c.scale * 1.5 }); return true');
    await sleep(200);
    const r2 = await p.guest('const r = doc.querySelector(".dc-wb-editor").getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width }');
    const target2 = await at(p, 'sh_rect', 0, 0);
    check(Math.abs(r2.w / r1.w - 1.5) < 0.05 && Math.abs(r2.x - target2.x) < 20, `${tag}: the editor zooms and moves with the board (${JSON.stringify({ r1, r2, target2 })})`);
    await p.key('Escape');

    // Delete and duplicate through the view's keys, one step each.
    await p.guest('win.__wbt.view.setCamera({ x: 0, y: 0, scale: 0.6 }); return true');
    await sleep(200);
    await click(p, await at(p, 'st_2'));
    const dupBefore = await steps(p);
    await p.key('d', { code: 'KeyD', ctrl: true, focus: '.dc-wb-surface' });
    await sleep(200);
    const dup = await lastStep(p);
    check((await steps(p)) === dupBefore + 1 && dup?.ops?.length === 1 && dup.ops[0].op === 'add' && dup.ops[0].item.type === 'sticky', `${tag}: Ctrl+D duplicates in one step (${dup?.label})`);
    await p.key('Delete', { focus: '.dc-wb-surface' });
    await sleep(200);
    const del = await lastStep(p);
    check(del?.ops?.[0]?.op === 'remove', `${tag}: Delete removes the selection in one step (${del?.label})`);

    // A section's title, then Delete on the section takes its contents too.
    await click(p, await at(p, 'sec_ideas', 0.5, 0.97));
    const sel = await p.guest('return [...win.__wbt.view.selection()]');
    if (sel.includes('sec_ideas')) {
      await p.key('Delete', { focus: '.dc-wb-surface' });
      await sleep(200);
      const gone = await p.guest('return ["sec_ideas", "st_1", "st_3", "st_4"].map((id) => !!win.__wbt.page().items.find((i) => i.id === id))');
      check(JSON.stringify(gone) === '[false,false,false,true]', `${tag}: deleting a section deletes what it holds, but not a locked item (${JSON.stringify(gone)})`);
    } else check(false, `${tag}: could not select the section (${JSON.stringify(sel)})`);
    check((await p.guest('return win.__wbt.skipped')) === 0, `${tag}: every operation the tools made applied`);
    await p.close();
  }
};
