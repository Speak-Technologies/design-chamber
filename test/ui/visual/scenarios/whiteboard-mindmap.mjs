// Dev scenario for WP-W4-B (mind maps on the board). Mounts the board view with the tools and the screen reader's
// mirror (test/ui/board/mindmap/harness-entry.ts, bundled here) over the panel and page guests, then:
// - pictures at rail 320 and 480 and the 1400 page, dark and light: a map with a topic selected and its toggle, a new
//   topic being typed, a topic dragged onto another, the three layouts, the ⋯ menu, and on a phone the floating bar;
// - on the page, the checks: M and a click make a central topic ready for typing, the keys (Tab, Enter, Shift+Enter,
//   Shift+Tab, the arrows, Alt+arrows, Ctrl+., F2, a letter, Delete, Escape) each make one undo step or move the
//   selection, typing keys (Enter, Tab, Escape) and an IME composition, the caps refused with the spec's sentences,
//   drags onto a topic, between siblings and off the map, an outline pasted and copied, the menu, the tree a screen
//   reader reads, a hostile map drawn as text, and a 500-topic map panned at CPU x4 within the frame budget.

import path from 'node:path';

import { build } from 'esbuild';

const LIMIT = 'This mind map has 500 topics, the most it can hold.';
const DEPTH = "This mind map can't go deeper than 32 levels.";

export const run = async ({ PHONE, openPage, check, checkSoon, sleep, root }) => {
  // WB_W4B=pictures|input|perf runs one part (development only).
  const only = process.env.WB_W4B ?? '';
  const part = (name) => only === '' || only === name;
  const bundle = (await build({ entryPoints: [path.join(root, 'test', 'ui', 'board', 'mindmap', 'harness-entry.ts')], bundle: true, format: 'iife', platform: 'browser', target: ['es2022'], write: false, logLevel: 'warning' })).outputFiles[0].text;

  const open = async (surface, width, height, theme, label, device = null) => {
    const p = await openPage({ width, height, surface, theme, label, device });
    await p.guest(`const s = doc.createElement('script'); s.textContent = ${JSON.stringify(bundle)}; doc.head.append(s); return true`);
    await p.waitFor('return !!win.__wbm', 'the mind map harness');
    return p;
  };
  const mount = async (p, name) => {
    await p.guest(`win.__wbm.mount(${JSON.stringify(name)}); return true`);
    await sleep(400);
  };
  /** A topic's point on the page (fx, fy across its box). */
  const topicAt = (p, map, topic, fx = 0.5, fy = 0.5) =>
    p.guest(`
      const v = win.__wbm.view;
      const geo = win.__wbm.geometry(${JSON.stringify(map)});
      const t = geo && geo.topics.find((x) => x.id === ${JSON.stringify(topic)});
      if (!t) return null;
      const s = v.toScreen({ x: t.box.x + t.box.w * ${fx}, y: t.box.y + t.box.h * ${fy} });
      const r = v.element.getBoundingClientRect();
      return { x: r.left + s.x, y: r.top + s.y };`);
  const worldToPage = (p, x, y) => p.guest(`const v = win.__wbm.view; const s = v.toScreen({ x: ${x}, y: ${y} }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
  const press = (p, x, y, mods = 0, count = 1) => p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: count, modifiers: mods });
  const release = (p, x, y, mods = 0, count = 1) => p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: count, modifiers: mods });
  const moveTo = (p, x, y, mods = 0, buttons = 1) => p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: buttons ? 'left' : 'none', buttons, modifiers: mods });
  const drag = async (p, from, to, { steps = 10, hold = false } = {}) => {
    await moveTo(p, from.x, from.y, 0, 0);
    await press(p, from.x, from.y);
    for (let i = 1; i <= steps; i += 1) await moveTo(p, from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
    await sleep(60);
    if (!hold) await release(p, to.x, to.y);
    await sleep(120);
  };
  const click = async (p, pt) => {
    await moveTo(p, pt.x, pt.y, 0, 0);
    await press(p, pt.x, pt.y);
    await release(p, pt.x, pt.y);
    await sleep(120);
  };
  const dblclick = async (p, pt) => {
    await moveTo(p, pt.x, pt.y, 0, 0);
    for (const count of [1, 2]) {
      await press(p, pt.x, pt.y, 0, count);
      await release(p, pt.x, pt.y, 0, count);
    }
    await sleep(150);
  };
  const VK = { Escape: 27, Enter: 13, Tab: 9, ArrowRight: 39, ArrowLeft: 37, ArrowDown: 40, ArrowUp: 38, Delete: 46, Backspace: 8, F2: 113, ' ': 32, '.': 190 };
  /** A key with modifiers (alt 1, ctrl 2, meta 4, shift 8), focus put back on the board (or the field) first. */
  const key = async (p, k, { alt = false, ctrl = false, shift = false, code = null, field = false } = {}) => {
    await p.guest(`const el = ${field ? 'doc.querySelector(".dc-wb-editor-input")' : 'doc.querySelector(".dc-wb-surface")'}; if (el && doc.activeElement !== el) el.focus(); return true`);
    const modifiers = (alt ? 1 : 0) | (ctrl ? 2 : 0) | (shift ? 8 : 0);
    // Enter in the field carries its text, as a real key does, so a line break the field keeps is typed.
    const text = k.length === 1 && !ctrl && !alt ? k : k === 'Enter' && field ? '\r' : undefined;
    const vk = VK[k] ?? (k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0);
    await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: code ?? (k.length === 1 && /[a-z]/i.test(k) ? `Key${k.toUpperCase()}` : k === '.' ? 'Period' : k === ' ' ? 'Space' : k), modifiers, text, windowsVirtualKeyCode: vk });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: code ?? k, modifiers, windowsVirtualKeyCode: vk });
    await sleep(140);
  };
  const typeText = async (p, text) => {
    await p.send('Input.insertText', { text });
    await sleep(100);
  };
  const editorOpen = (p) => p.guest('return win.__wbm.tools.editor.isOpen()');
  const steps = (p) => p.guest('return win.__wbm.log.length');
  const lastStep = (p) => p.guest('return JSON.parse(JSON.stringify(win.__wbm.log.at(-1) ?? null))');
  const focusOf = (p) => p.guest('return win.__wbm.tools.mindmap.focus()');
  const selectTopic = async (p, map, topic) => {
    await p.guest(`win.__wbm.view.setSelection([${JSON.stringify(map)}]); win.__wbm.tools.mindmap.setFocus({ map: ${JSON.stringify(map)}, topic: ${JSON.stringify(topic)} }); win.__wbm.view.element.focus(); return true`);
    await sleep(120);
  };
  const plain = (value) => (typeof value === 'string' ? value : (value?.blocks ?? []).map((b) => (b.runs ?? []).map((r) => r.t).join('')).join('\n'));
  /** The map's topics as [id, text, depth, parent, index] from the harness's board. */
  const topics = (p, map) =>
    p.guest(`
      const item = win.__wbm.map(${JSON.stringify(map)});
      if (!item) return null;
      const out = [];
      const walk = (t, depth, parent, index) => { out.push({ id: t.id, text: t.text, depth, parent, index, collapsed: t.collapsed === true, kids: (t.children ?? []).map((c) => c.id) }); (t.children ?? []).forEach((c, i) => walk(c, depth + 1, t.id, i)); };
      walk(item.root, 1, null, 0);
      return out;`);
  const topicOf = async (p, map, id) => (await topics(p, map))?.find((x) => x.id === id) ?? null;
  const center = async (p, x, y, scale) => {
    await p.guest(`const v = win.__wbm.view; const r = v.element.getBoundingClientRect(); v.setCamera({ x: r.width / 2 - ${x} * ${scale}, y: r.height / 2 - ${y} * ${scale}, scale: ${scale} }); return true`);
    await sleep(250);
  };
  const fitMap = async (p, map, max = 1) => {
    await p.guest(`const v = win.__wbm.view; v.setSelection([${JSON.stringify(map)}]); v.fit('selection'); return true`);
    await sleep(400);
    if (max < 1) await p.guest(`const v = win.__wbm.view; const c = v.camera(); if (c.scale > ${max}) { const r = v.element.getBoundingClientRect(); const k = ${max} / c.scale; v.setCamera({ x: r.width / 2 - (r.width / 2 - c.x) * k, y: r.height / 2 - (r.height / 2 - c.y) * k, scale: ${max} }); } return true`);
    await sleep(250);
  };
  const noticeText = (p) => p.guest('const n = doc.querySelector(".dc-wb-map-note"); return n && !n.hidden ? n.textContent : null');


  // ---------------------------------------------------------------- pictures at every size and theme
  if (part('pictures'))
    for (const [surface, width, height] of [
      ['panel', 320, 780],
      ['panel', 480, 780],
      ['page', 1400, 900],
    ]) {
      for (const theme of ['dark', 'light']) {
        const tag = `${surface === 'panel' ? 'rail' : 'page'}-${width}-${theme}-wb-mindmap`;
        console.log(tag);
        const p = await open(surface, width, height, theme, tag);
        await mount(p, 'demo');
        const scale = width < 400 ? 0.55 : width < 1000 ? 0.7 : 1;
        await fitMap(p, 'map_launch', scale);
        await p.guest('win.__wbm.view.setSelection([]); return true');

        // A topic selected: its ring and collapse toggle.
        await click(p, await topicAt(p, 'map_launch', 't_price'));
        check((await focusOf(p))?.topic === 't_price', `${tag}: a click on a topic selects it`);
        await p.shot(`${tag}-01-topic-selected`);

        // Tab adds a child ready for typing.
        await key(p, 'Tab');
        await checkSoon(() => editorOpen(p), `${tag}: Tab opens the new topic for typing`);
        await typeText(p, 'Student discount');
        await sleep(120);
        await p.shot(`${tag}-02-new-topic-typing`);
        await key(p, 'Escape', { field: true });
        await sleep(300);

        // A topic dragged onto another, held: the target lights up.
        const from = await topicAt(p, 'map_launch', 't_sup');
        const to = await topicAt(p, 'map_launch', 't_eng');
        await drag(p, from, to, { hold: true });
        await sleep(120);
        await p.shot(`${tag}-03-drag-onto-topic`);
        await release(p, to.x, to.y);
        await sleep(400);
        await p.shot(`${tag}-04-after-drop`);

        // The ⋯ menu of the map.
        await p.guest('win.__wbm.view.setSelection(["map_launch"]); return true');
        await sleep(200);
        const more = await p.guest('const b = doc.querySelector(".dc-wb-map-more"); if (!b || b.hidden) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }');
        check(more !== null, `${tag}: the selected map shows its ⋯ button`);
        if (more) {
          await click(p, more);
          await sleep(200);
          await p.shot(`${tag}-05-map-menu`);
          await key(p, 'Escape', { code: 'Escape' });
        }

        // The three layouts side by side.
        await mount(p, 'layouts');
        await p.guest('const v = win.__wbm.view; v.fit("all"); return true');
        await sleep(500);
        await p.shot(`${tag}-06-layouts`);
        await p.close();
      }
    }

  // ---------------------------------------------------------------- the phone's bar
  if (part('pictures'))
    for (const theme of ['dark', 'light']) {
      const tag = `phone-390-${theme}-wb-mindmap`;
      console.log(tag);
      const p = await open('panel', PHONE.width, PHONE.height, theme, tag, PHONE.device);
      await mount(p, 'demo');
      await fitMap(p, 'map_launch', 0.6);
      await p.guest('win.__wbm.view.setSelection([]); return true');
      const tap = async (pt) => {
        await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pt.x, y: pt.y, id: 0 }] });
        await sleep(40);
        await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await sleep(250);
      };
      await tap(await topicAt(p, 'map_launch', 't_mkt'));
      await checkSoon(async () => (await focusOf(p))?.topic === 't_mkt', `${tag}: a tap on a topic selects it`);
      await sleep(200);
      const bar = await p.guest('const b = doc.querySelector(".dc-wb-map-bar"); if (!b || b.hidden) return null; return [...b.querySelectorAll("button")].filter((x) => !x.hidden).map((x) => { const r = x.getBoundingClientRect(); return { label: x.getAttribute("aria-label"), w: r.width, h: r.height }; })');
      check(Array.isArray(bar) && bar.length >= 4, `${tag}: the floating bar shows under the topic (${JSON.stringify(bar)})`);
      check(Array.isArray(bar) && bar.every((b) => b.w >= 44 && b.h >= 44), `${tag}: every bar button is a 44 px target`);
      await p.shot(`${tag}-01-phone-bar`);
      const before = await steps(p);
      await p.guest('[...doc.querySelectorAll(".dc-wb-map-bar button")].find((b) => b.getAttribute("aria-label") === "Add child").click(); return true');
      await checkSoon(() => editorOpen(p), `${tag}: Add child opens the new topic for typing`);
      check((await steps(p)) === before + 1, `${tag}: Add child is one step`);
      await typeText(p, 'Podcast');
      await p.shot(`${tag}-02-phone-typing`);
      await p.close();
    }

  // ---------------------------------------------------------------- the + buttons in the three layouts
  if (part('plus')) {
    const tag = 'page-1400-light-wb-mindmap-plus';
    console.log(tag);
    const p = await open('page', 1400, 900, 'light', tag);
    await mount(p, 'layouts');
    for (const [map, topic] of [['map_right', 'r_a'], ['map_both', 'b_b'], ['map_both', 'b_root'], ['map_down', 'd_a']]) {
      await fitMap(p, map, 1);
      await p.guest('win.__wbm.view.setSelection([]); return true');
      await click(p, await topicAt(p, map, topic));
      const found = await p.guest(`
        const v = win.__wbm.view; const geo = win.__wbm.geometry(${JSON.stringify(map)}); const r = v.element.getBoundingClientRect();
        const boxes = geo.topics.filter((t) => t.id !== ${JSON.stringify(topic)}).map((t) => { const a = v.toScreen({ x: t.box.x, y: t.box.y }); const b = v.toScreen({ x: t.box.x + t.box.w, y: t.box.y + t.box.h }); return { id: t.id, left: r.left + a.x, top: r.top + a.y, right: r.left + b.x, bottom: r.top + b.y }; });
        return [...doc.querySelectorAll('.dc-wb-map-plus')].filter((n) => !n.hidden).map((n) => { const b = n.getBoundingClientRect(); return { which: n.dataset.add, covers: boxes.filter((o) => Math.min(b.right, o.right) - Math.max(b.left, o.left) > 2 && Math.min(b.bottom, o.bottom) - Math.max(b.top, o.top) > 2).map((o) => o.id) }; });`);
      const want = topic.endsWith('_root') ? 1 : 2;
      check(found.length === want && found.every((f) => f.covers.length === 0), `${tag}: ${map} ${topic} shows ${want} + that cover no other topic (${JSON.stringify(found)})`);
      await p.shot(`${tag}-${map}-${topic}`);
    }
    await p.close();
  }

  // ---------------------------------------------------------------- the checks (page, dark)
  if (part('input')) {
    const tag = 'page-1400-dark-wb-mindmap-input';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await mount(p, 'empty');
    await p.guest('win.__wbm.view.setCamera({ x: 0, y: 0, scale: 1 }); return true');
    await sleep(200);

    // M and a click: a central topic, its words selected for typing; one step.
    await key(p, 'm');
    check((await p.guest('return win.__wbm.tool?.id')) === 'mindmap', `${tag}: M picks the Mind map tool`);
    await click(p, await worldToPage(p, 300, 400));
    await checkSoon(() => editorOpen(p), `${tag}: the click makes a central topic ready for typing`);
    check((await steps(p)) === 1 && (await lastStep(p))?.ops?.[0]?.item?.type === 'mindmap', `${tag}: making a map is one step (${(await lastStep(p))?.label})`);
    check((await p.guest('return win.__wbm.tool?.id')) === 'select', `${tag}: the tool is Select again`);
    const mapId = (await lastStep(p))?.ops?.[0]?.item?.id;
    const rootId = (await lastStep(p))?.ops?.[0]?.item?.root?.id;
    await typeText(p, 'Trip');
    // Tab while typing: the words are saved and a child is added, ready for typing.
    await key(p, 'Tab', { field: true });
    await checkSoon(() => editorOpen(p), `${tag}: Tab while typing adds a child and types in it`);
    check(plain((await topicOf(p, mapId, rootId))?.text) === 'Trip', `${tag}: the central topic holds what was typed`);
    await typeText(p, 'Flights');
    // Enter while typing: finishes and adds a sibling.
    await key(p, 'Enter', { field: true });
    await checkSoon(() => editorOpen(p), `${tag}: Enter while typing adds a sibling and types in it`);
    await typeText(p, 'Hotels');
    // Shift+Enter is a line break inside the topic.
    await key(p, 'Enter', { field: true, shift: true });
    await typeText(p, 'near the beach');
    await key(p, 'Escape', { field: true });
    await sleep(250);
    check(!(await editorOpen(p)), `${tag}: Escape finishes typing`);
    let tree = await topics(p, mapId);
    check(tree?.length === 3 && plain(tree[1].text) === 'Flights' && plain(tree[2].text) === 'Hotels\nnear the beach' && tree[2].parent === rootId, `${tag}: the map is Trip > Flights, Hotels (${JSON.stringify(tree?.map((x) => plain(x.text)))})`);
    check((await focusOf(p))?.topic === tree?.[2]?.id, `${tag}: Escape leaves the topic selected`);
    const labels = await p.guest('return win.__wbm.log.map((s) => s.label)');
    check(JSON.stringify(labels) === JSON.stringify(['Add mind map', 'Edit topic', 'Add topic', 'Edit topic', 'Add topic', 'Edit topic']), `${tag}: each gesture is its own step (${JSON.stringify(labels)})`);

    // The keys on the launch map.
    await mount(p, 'demo');
    await fitMap(p, 'map_launch', 1);
    await selectTopic(p, 'map_launch', 't_price');
    const go = async (k, want, opts = {}) => {
      await key(p, k, opts);
      const now = (await focusOf(p))?.topic;
      check(now === want, `${tag}: ${opts.alt ? 'Alt+' : ''}${k} goes to ${want} (${now})`);
    };
    await go('ArrowRight', 't_free');
    await go('ArrowDown', 't_team');
    await go('ArrowUp', 't_free');
    await go('ArrowLeft', 't_price');
    await go('ArrowLeft', 't_root');
    await go('ArrowRight', 't_price');
    await go('ArrowDown', 't_mkt');
    // Alt+Down: one step, Marketing goes below Engineering.
    let before = await steps(p);
    await key(p, 'ArrowDown', { alt: true });
    check((await steps(p)) === before + 1 && (await topicOf(p, 'map_launch', 't_mkt'))?.index === 2, `${tag}: Alt+Down moves a topic down among its siblings in one step`);
    await p.guest('win.__wbm.undo(); return true');
    check((await topicOf(p, 'map_launch', 't_mkt'))?.index === 1, `${tag}: one undo puts it back`);
    // Ctrl+. collapses and expands.
    await selectTopic(p, 'map_launch', 't_price');
    await key(p, '.', { ctrl: true });
    check((await topicOf(p, 'map_launch', 't_price'))?.collapsed === true, `${tag}: Ctrl+. collapses the branch`);
    await sleep(250);
    await p.shot(`${tag}-01-collapsed-badge`);
    await key(p, '.', { ctrl: true });
    check((await topicOf(p, 'map_launch', 't_price'))?.collapsed === false, `${tag}: Ctrl+. expands it again`);
    // A click on a +N badge expands its branch.
    const badge = await p.guest(`
      const v = win.__wbm.view; const geo = win.__wbm.geometry('map_launch'); const t = geo.topics.find((x) => x.id === 't_video');
      if (!t || !t.badge) return null; const s = v.toScreen({ x: t.badge.x + t.badge.w / 2, y: t.badge.y + t.badge.h / 2 }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y };`);
    check(badge !== null, `${tag}: the collapsed Launch video shows a +N badge`);
    if (badge) {
      before = await steps(p);
      await click(p, badge);
      check((await topicOf(p, 'map_launch', 't_video'))?.collapsed === false && (await steps(p)) === before + 1, `${tag}: a click on the badge expands the branch in one step`);
    }
    // Shift+Tab: the topic moves out a level.
    await selectTopic(p, 'map_launch', 't_team');
    await key(p, 'Tab', { shift: true });
    const team = await topicOf(p, 'map_launch', 't_team');
    check(team?.parent === 't_root', `${tag}: Shift+Tab moves a topic out a level (${JSON.stringify(team)})`);
    await p.guest('win.__wbm.undo(); return true');
    // Shift+Enter: a sibling above.
    await selectTopic(p, 'map_launch', 't_team');
    await key(p, 'Enter', { shift: true });
    await checkSoon(() => editorOpen(p), `${tag}: Shift+Enter adds a sibling above, ready for typing`);
    await key(p, 'Escape', { field: true });
    const kids = (await topicOf(p, 'map_launch', 't_price'))?.kids ?? [];
    check(kids.length === 4 && kids[2] === 't_team', `${tag}: the new sibling sits above Team plan (${JSON.stringify(kids)})`);
    await p.guest('win.__wbm.undo(); return true');
    // Enter on the central topic adds a child.
    await selectTopic(p, 'map_launch', 't_root');
    await key(p, 'Enter');
    await checkSoon(() => editorOpen(p), `${tag}: Enter on the central topic adds a child`);
    await key(p, 'Escape', { field: true });
    check(((await topicOf(p, 'map_launch', 't_root'))?.kids ?? []).length === 5, `${tag}: the central topic has a fifth branch`);
    await p.guest('win.__wbm.undo(); return true');
    // F2 edits; a letter starts editing with that letter.
    await selectTopic(p, 'map_launch', 't_sup');
    await key(p, 'F2');
    check(await editorOpen(p), `${tag}: F2 edits the topic`);
    await key(p, 'Escape', { field: true });
    await selectTopic(p, 'map_launch', 't_sup');
    await key(p, 'h');
    await checkSoon(() => editorOpen(p), `${tag}: a letter starts editing`);
    await typeText(p, 'elp desk');
    await key(p, 'Escape', { field: true });
    check(plain((await topicOf(p, 'map_launch', 't_sup'))?.text) === 'help desk', `${tag}: the letter replaces the words (${plain((await topicOf(p, 'map_launch', 't_sup'))?.text)})`);
    await p.guest('win.__wbm.undo(); return true');
    // Delete removes the branch in one step; undo brings it back.
    await selectTopic(p, 'map_launch', 't_mkt');
    before = await steps(p);
    await key(p, 'Delete');
    tree = await topics(p, 'map_launch');
    check((await steps(p)) === before + 1 && !tree.some((x) => ['t_mkt', 't_blog', 't_video', 't_script'].includes(x.id)), `${tag}: Delete removes the topic and its branch in one step`);
    check((await focusOf(p))?.topic === 't_eng', `${tag}: the next sibling is selected after a delete`);
    await p.guest('win.__wbm.undo(); return true');
    check((await topics(p, 'map_launch')).some((x) => x.id === 't_script'), `${tag}: one undo brings the branch back`);
    // Escape leaves the map, selecting it whole.
    await selectTopic(p, 'map_launch', 't_eng');
    await key(p, 'Escape');
    check((await focusOf(p)) === null && JSON.stringify(await p.guest('return win.__wbm.view.selection()')) === '["map_launch"]', `${tag}: Escape leaves the map and selects it whole`);
    // Enter on the selected map goes back in to the central topic.
    await key(p, 'Enter');
    check((await focusOf(p))?.topic === 't_root', `${tag}: Enter on a selected map selects its central topic`);

    // IME: Enter and Escape while composing in a topic are the IME's.
    await selectTopic(p, 'map_launch', 't_sup');
    await key(p, 'F2');
    await p.send('Input.imeSetComposition', { text: 'にほ', selectionStart: 2, selectionEnd: 2 });
    await sleep(100);
    before = await steps(p);
    for (const k of ['Enter', 'Tab', 'Escape']) {
      await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: 229 });
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: 229 });
    }
    await sleep(120);
    check((await editorOpen(p)) && (await steps(p)) === before, `${tag}: Enter, Tab and Escape while composing add nothing and leave the field open`);
    await p.send('Input.insertText', { text: '日本' });
    await key(p, 'Escape', { field: true });
    check(plain((await topicOf(p, 'map_launch', 't_sup'))?.text).includes('日本'), `${tag}: the composed words are kept`);
    await p.guest('win.__wbm.undo(); return true');

    // Drags: onto a topic makes it the last child; between siblings reorders; off the map detaches it.
    await p.guest('win.__wbm.view.setSelection([]); return true');
    before = await steps(p);
    await drag(p, await topicAt(p, 'map_launch', 't_sup'), await topicAt(p, 'map_launch', 't_eng'));
    let sup = await topicOf(p, 'map_launch', 't_sup');
    check(sup?.parent === 't_eng' && sup.index === 2 && (await steps(p)) === before + 1, `${tag}: a drop on a topic makes it the last child, one step (${JSON.stringify(sup)})`);
    await p.guest('win.__wbm.undo(); return true');
    await sleep(300);
    before = await steps(p);
    await drag(p, await topicAt(p, 'map_launch', 't_ent'), await topicAt(p, 'map_launch', 't_free', 0.5, 0.05));
    const price = await topicOf(p, 'map_launch', 't_price');
    check(JSON.stringify(price?.kids) === JSON.stringify(['t_ent', 't_free', 't_team']) && (await steps(p)) === before + 1, `${tag}: a drop above a sibling reorders, one step (${JSON.stringify(price?.kids)})`);
    await p.guest('win.__wbm.undo(); return true');
    await sleep(300);
    // Off the map: the hint shows while dragging, the drop makes a new map.
    await fitMap(p, 'map_launch', 0.5);
    await p.guest('win.__wbm.view.setSelection([]); return true');
    const blog = await topicAt(p, 'map_launch', 't_blog');
    const away = await p.guest(`const v = win.__wbm.view; const mg = win.__wbm.geometry('map_launch'); const s = v.toScreen({ x: mg.bounds.x + mg.bounds.w + 160, y: mg.bounds.y + mg.bounds.h / 2 }); const r = v.element.getBoundingClientRect(); return { x: r.left + Math.min(s.x, r.width - 40), y: r.top + s.y }`);
    await drag(p, blog, away, { hold: true });
    const hint = await p.guest('const h = doc.querySelector(".dc-wb-map-hint"); return h && !h.hidden ? h.textContent : null');
    check(hint === 'Let go to make it a new mind map', `${tag}: dragging off the map says what letting go does (${hint})`);
    await p.shot(`${tag}-02-detach-hint`);
    before = await steps(p);
    await release(p, away.x, away.y);
    await sleep(300);
    const maps = await p.guest('return win.__wbm.page().items.filter((i) => i.type === "mindmap").map((i) => ({ id: i.id, root: i.root.id }))');
    check(maps.length === 2 && maps.some((m) => m.root === 't_blog') && (await steps(p)) === before + 1, `${tag}: a drop on empty board makes a new map in one step (${JSON.stringify(maps)})`);
    await p.guest('win.__wbm.undo(); return true');
    await sleep(300);

    // Paste an outline under a topic; copy a branch as an outline.
    await selectTopic(p, 'map_launch', 't_eng');
    before = await steps(p);
    await p.guest(`const dt = new DataTransfer(); dt.setData('text/plain', '- QA\\n  - Test plan\\n  - Bug bash\\n- Docs'); win.__wbm.view.element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return true`);
    await sleep(200);
    const eng = await topicOf(p, 'map_launch', 't_eng');
    const engKids = await Promise.all((eng?.kids ?? []).map((id) => topicOf(p, 'map_launch', id)));
    check(engKids.map((x) => plain(x?.text)).join('|') === 'Billing|Onboarding flow|QA|Docs' && (await steps(p)) === before + 1, `${tag}: a pasted outline adds its branches in one step (${engKids.map((x) => plain(x?.text)).join('|')})`);
    await selectTopic(p, 'map_launch', 't_eng');
    const copied = await p.guest(`const dt = new DataTransfer(); win.__wbm.view.element.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true })); return dt.getData('text/plain')`);
    check(copied.startsWith('- Engineering\n  - Billing') && copied.includes('    - Test plan'), `${tag}: Ctrl+C on a topic copies its branch as an outline (${JSON.stringify(copied.slice(0, 80))})`);
    await p.guest('win.__wbm.undo(); return true');

    // The menu: Expand to level 1 shuts every branch below the first level, in one step.
    await p.guest('win.__wbm.view.setSelection(["map_launch"]); return true');
    await sleep(200);
    const more = await p.guest('const b = doc.querySelector(".dc-wb-map-more"); if (!b || b.hidden) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }');
    check(more !== null, `${tag}: the map's ⋯ shows when it is selected`);
    if (more) {
      await click(p, more);
      await sleep(200);
      const entries = await p.guest('return [...doc.querySelectorAll("[role=menuitem]")].map((n) => n.textContent.trim())');
      check(entries.includes('Expand to level 1') && entries.includes('Copy as outline') && entries.includes('Convert to stickies'), `${tag}: the menu offers collapse, copy and convert (${JSON.stringify(entries)})`);
      before = await steps(p);
      await p.guest('[...doc.querySelectorAll("[role=menuitem]")].find((n) => n.textContent.trim() === "Expand to level 1").click(); return true');
      await sleep(250);
      const shut = (await topics(p, 'map_launch')).filter((x) => x.collapsed).map((x) => x.id).sort();
      check((await steps(p)) === before + 1 && JSON.stringify(shut) === JSON.stringify(['t_eng', 't_mkt', 't_price', 't_video']), `${tag}: Expand to level 1 shows the first-level topics only (${JSON.stringify(shut)})`);
      await p.guest('win.__wbm.undo(); return true');
    }

    // The screen reader's tree.
    await selectTopic(p, 'map_launch', 't_team');
    await sleep(200);
    const a11y = await p.guest(`
      const el = win.__wbm.view.element;
      const tree = el.querySelector('[role=tree]');
      const active = el.getAttribute('aria-activedescendant');
      const node = active ? el.querySelector('#' + CSS.escape(active)) : null;
      const live = [...el.querySelectorAll('[aria-live=polite]')].map((n) => n.textContent);
      return { tree: tree ? { hidden: tree.hidden, label: tree.getAttribute('aria-label'), items: tree.querySelectorAll('[role=treeitem]').length } : null, node: node ? { role: node.getAttribute('role'), label: node.getAttribute('aria-label'), level: node.getAttribute('aria-level'), pos: node.getAttribute('aria-posinset'), size: node.getAttribute('aria-setsize') } : null, live };`);
    check(a11y.tree && !a11y.tree.hidden && a11y.tree.items >= 10, `${tag}: a selected topic shows the map as a tree (${JSON.stringify(a11y.tree)})`);
    check(a11y.node?.role === 'treeitem' && a11y.node.label === 'Team plan, level 3, 2 of 3' && a11y.node.level === '3' && a11y.node.pos === '2' && a11y.node.size === '3', `${tag}: the selected topic is the tree's active item (${JSON.stringify(a11y.node)})`);
    const hints = await p.guest(`return win.__wbm.spoken.filter((t) => t === 'Tab adds a branch, Enter adds a sibling').length`);
    check(hints === 1, `${tag}: the first focus of a map says how to grow it, once (${hints})`);
    await selectTopic(p, 'map_launch', 't_video');
    await key(p, '.', { ctrl: true });
    const video = await p.guest(`const el = win.__wbm.view.element; const n = el.querySelector('#' + CSS.escape(el.getAttribute('aria-activedescendant'))); return n ? n.getAttribute('aria-label') + '|' + n.getAttribute('aria-expanded') : null`);
    check(video === 'Launch video, level 3, 2 of 2, collapsed, 3 children|false', `${tag}: a collapsed topic says so (${video})`);

    // Caps: Tab at 500 topics and at depth 32 is refused with the spec's sentences.
    await mount(p, 'big');
    await fitMap(p, 'map_big', 0.4);
    await selectTopic(p, 'map_big', 't_2');
    before = await steps(p);
    await key(p, 'Tab');
    check((await steps(p)) === before && (await noticeText(p)) === LIMIT, `${tag}: Tab at 500 topics is refused with the spec's sentence (${await noticeText(p)})`);
    await key(p, 'Enter');
    check((await steps(p)) === before && !(await editorOpen(p)), `${tag}: Enter at 500 topics adds nothing`);
    await p.shot(`${tag}-03-limit`);
    await mount(p, 'hostile');
    await fitMap(p, 'map_hostile', 0.6);
    await selectTopic(p, 'map_hostile', 't_deep_32');
    await key(p, 'Tab');
    check((await noticeText(p)) === DEPTH, `${tag}: Tab at depth 32 is refused with the spec's sentence (${await noticeText(p)})`);
    const sinks = await p.guest('return doc.querySelectorAll(".dc-wb-surface img, .dc-wb-surface b, .dc-wb-dom-layer [onerror]").length');
    check(sinks === 0, `${tag}: topic text never becomes markup`);
    await p.guest('win.__wbm.view.fit("all"); return true');
    await sleep(500);
    await p.shot(`${tag}-04-hostile`);
    await p.close();
  }

  // ---------------------------------------------------------------- 500 topics at CPU x4
  if (part('perf')) {
    const tag = 'page-1400-dark-wb-mindmap-perf';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await mount(p, 'big');
    await p.guest('win.__wbm.view.fit("all"); return true');
    await sleep(800);
    const p95 = (list) => {
      const sorted = [...list].sort((a, b) => a - b);
      return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
    };
    await p.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const gesture = (kind, ms) =>
      p.guest(`
        const v = win.__wbm.view;
        const el = v.element;
        const r = el.getBoundingClientRect();
        const gaps = [];
        let last = 0;
        const start = performance.now();
        let i = 0;
        return new Promise((resolve) => {
          const step = (t) => {
            if (last) gaps.push(t - last);
            last = t;
            i += 1;
            const phase = Math.sin(i / 20);
            const ev = ${JSON.stringify(kind)} === 'pan'
              ? new WheelEvent('wheel', { deltaX: 14 * phase, deltaY: 9 * Math.cos(i / 30), clientX: r.left + 700, clientY: r.top + 450, bubbles: true, cancelable: true })
              : new WheelEvent('wheel', { deltaY: 6 * phase, ctrlKey: true, clientX: r.left + 700, clientY: r.top + 450, bubbles: true, cancelable: true });
            el.dispatchEvent(ev);
            if (performance.now() - start < ${ms}) requestAnimationFrame(step);
            else setTimeout(() => resolve({ gaps, scale: v.camera().scale }), 300);
          };
          requestAnimationFrame(step);
        });`);
    for (const [name, kind, scale] of [
      ['pan, whole map', 'pan', null],
      ['zoom, whole map', 'zoom', null],
      ['pan, full detail', 'pan', 0.8],
    ]) {
      if (scale !== null) {
        await p.send('Emulation.setCPUThrottlingRate', { rate: 1 });
        await center(p, 900, 0, scale);
        await sleep(600);
        await p.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      }
      const r = await gesture(kind, 4000);
      const gap = p95(r.gaps);
      console.log(`  ${name}: ${r.gaps.length} frames, frame interval p95 ${Math.round(gap * 10) / 10} ms`);
      check(gap <= 20, `${tag}: ${name} frame p95 ${Math.round(gap * 10) / 10} ms <= 20 at CPU x4`);
    }
    // Selecting a topic and moving along the tree on the big map stays quick.
    await p.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await p.shot(`${tag}-01-big-map`);
    await p.close();
  }
};
