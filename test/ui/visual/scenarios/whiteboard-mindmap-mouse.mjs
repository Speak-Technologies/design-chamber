// Mind maps with a mouse, on the real app (a board in the fake backend): the + buttons for a child and a sibling, the
// bars that step aside while a branch topic is picked, Enter on an empty topic, dragging a branch (what is carried,
// where it says it lands, colours that stay), Fit clear of the floating bars and the view following a new topic. Every
// press is a real mouse or key event; pictures are taken mid-drag and mid-slide. Rail 320 and the page, light and dark.

import path from 'node:path';

import { build } from 'esbuild';

export const run = async ({ openPage, check, checkSoon, sleep, root }) => {
  const geometry = (await build({
    stdin: { contents: "import { mapGeometry } from './src/ui/model/board/mindmap/geometry.ts'; import { branchColour } from './src/ui/model/board/mindmap/scene.ts'; window.__mm = { mapGeometry, branchColour };", resolveDir: root, loader: 'ts' },
    bundle: true, format: 'iife', platform: 'browser', target: ['es2022'], write: false, logLevel: 'warning',
  })).outputFiles[0].text;
  const MAP = 'map_launch';
  const ED = 'win.__dcBoardEditor';

  const only = process.env.WB_MM ?? '';
  for (const [surface, width, height] of [['page', 1400, 900], ['panel', 320, 780]]) {
    for (const theme of ['light', 'dark']) {
      if (only !== '' && !`${surface}-${theme}`.includes(only)) continue;
      const tag = `${surface === 'panel' ? 'rail' : 'page'}-${width}-${theme}-wb-mm-mouse`;
      console.log(tag);
      const full = surface === 'page';
      const p = await openPage({ width, height, surface, theme, label: tag, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' } });
      await p.host('window.frames[0].__dcFake.whiteboards.seed(); true');
      await p.waitFor('return !!doc.querySelector("[data-slug=\\"sprint-retro\\"]")', 'the boards');
      await p.click('[data-slug="sprint-retro"] button');
      await p.waitFor('const c = doc.querySelector(".dc-wb-chrome"); return !!c && !c.hidden && c.getAttribute("aria-busy") === "false"', 'the board');
      await p.guest(`const s = doc.createElement('script'); s.textContent = ${JSON.stringify(geometry)}; doc.head.append(s); return true`);
      await sleep(300);
      await p.guest('const tab = [...doc.querySelectorAll("button, [role=tab]")].find((b) => b.textContent.trim() === "Risks"); tab?.click(); return !!tab');
      await checkSoon(() => p.guest(`return !!${ED}.view.item(${JSON.stringify(MAP)})`), `${tag}: the Risks page shows the map`);

      const geo = (id = MAP) => `win.__mm.mapGeometry(${ED}.view.item(${JSON.stringify(id)}))`;
      const boxOf = (topic) =>
        p.guest(`const v = ${ED}.view; const t = ${geo()}.byId.get(${JSON.stringify(topic)}); if (!t) return null; const a = v.toScreen({ x: t.box.x, y: t.box.y }); const b = v.toScreen({ x: t.box.x + t.box.w, y: t.box.y + t.box.h }); const r = v.element.getBoundingClientRect(); return { x: r.left + a.x, y: r.top + a.y, w: b.x - a.x, h: b.y - a.y }`);
      const point = async (topic, fx = 0.5, fy = 0.5) => {
        const b = await boxOf(topic);
        return { x: b.x + b.w * fx, y: b.y + b.h * fy };
      };
      const tree = () =>
        p.guest(`const gm = ${geo()}; return gm.topics.map((t) => ({ id: t.id, parent: t.parent, text: typeof t.topic.text === 'string' ? t.topic.text : (t.topic.text?.blocks ?? []).map((b) => (b.runs ?? []).map((r) => r.t).join('')).join(' '), colour: win.__mm.branchColour(t) ?? null, kids: gm.tree.byId.get(t.id).childIds }))`);
      const topic = async (id) => (await tree()).find((t) => t.id === id);
      const camera = (x, y, scale) =>
        p.guest(`const v = ${ED}.view; const r = v.element.getBoundingClientRect(); v.setCamera({ x: r.width / 2 - ${x} * ${scale}, y: r.height / 2 - ${y} * ${scale}, scale: ${scale} }); return true`);
      const centre = async (scale) => {
        const c = await p.guest(`const gm = ${geo()}; return { x: gm.bounds.x + gm.bounds.w / 2, y: gm.bounds.y + gm.bounds.h / 2 }`);
        await camera(c.x, c.y, scale);
        await sleep(300);
      };
      const mouse = (type, x, y, buttons = 0) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: 1 });
      const click = async (pt) => {
        await mouse('mouseMoved', pt.x, pt.y);
        await mouse('mousePressed', pt.x, pt.y, 1);
        await mouse('mouseReleased', pt.x, pt.y);
        await sleep(350);
      };
      const hold = async (from, to, steps = 10, shotName = null) => {
        await mouse('mouseMoved', from.x, from.y);
        await mouse('mousePressed', from.x, from.y, 1);
        for (let i = 1; i <= steps; i += 1) {
          await mouse('mouseMoved', from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps, 1);
          if (shotName && i === Math.ceil(steps / 2)) {
            await sleep(60);
            await p.shot(`${tag}-${shotName}-midway`);
          }
        }
        await sleep(120);
      };
      const release = async (at) => {
        await mouse('mouseReleased', at.x, at.y);
        await sleep(450);
      };
      const key = async (k, code = k, vk = 0) => {
        await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, ...(k === 'Enter' ? { text: '\r' } : {}) });
        await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
        await sleep(350);
      };
      const type = async (text) => {
        await p.send('Input.insertText', { text });
        await sleep(200);
      };
      const editing = () => p.guest('return !!doc.querySelector(".dc-wb-editor-input")');
      const plus = (which) =>
        p.guest(`const b = doc.querySelector('.dc-wb-map-plus[data-add="${which}"]'); if (!b || b.hidden) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, top: r.top, right: r.right, bottom: r.bottom }`);
      /** Topics, other than `own`, a button covers by more than a sliver. */
      const covered = async (rect, own) => {
        const out = [];
        for (const t of await tree()) {
          if (t.id === own) continue;
          const b = await boxOf(t.id);
          if (Math.min(rect.right, b.x + b.w) - Math.max(rect.left, b.x) > 2 && Math.min(rect.bottom, b.y + b.h) - Math.max(rect.top, b.y) > 2) out.push(t.id);
        }
        return out;
      };
      const shown = (selector) => p.guest(`const n = doc.querySelector(${JSON.stringify(selector)}); return !!n && !n.hidden && getComputedStyle(n).display !== 'none' && n.getBoundingClientRect().height > 0`);

      const scale = full ? 1 : 0.6;
      await centre(scale);

      // ---- a topic picked with the mouse: + buttons, no map box, no map bar
      await click(await point('t_mkt'));
      const child = await plus('child');
      const sibling = await plus('sibling');
      check(child !== null && sibling !== null, `${tag}: the picked topic shows + for a child and a sibling`);
      if (child && sibling) {
        check((await covered(child, 't_mkt')).length === 0, `${tag}: the child + covers no other topic (${await covered(child, 't_mkt')})`);
        check((await covered(sibling, 't_mkt')).length === 0, `${tag}: the sibling + covers no other topic (${await covered(sibling, 't_mkt')})`);
      }
      check(!(await shown('.dc-wb-format')), `${tag}: the bar for the whole map steps aside`);
      await p.shot(`${tag}-01-picked`);

      // ---- + child, typing, + still there; Escape
      let count = (await tree()).length;
      await click(await plus('child'));
      check(await editing(), `${tag}: + adds a child ready for typing`);
      await type('Podcast');
      check(!(await shown('.dc-wb-editor-bar')), `${tag}: no formatting bar while nothing is selected`);
      await p.shot(`${tag}-02-child-typing`);
      // Words selected: the bar is there to use.
      await p.guest('const i = doc.querySelector(".dc-wb-editor-input"); i.setSelectionRange(0, 3); i.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true })); return true');
      await sleep(150);
      check(await shown('.dc-wb-editor-bar'), `${tag}: the formatting bar shows for selected words`);
      await p.guest('const i = doc.querySelector(".dc-wb-editor-input"); i.setSelectionRange(7, 7); return true');
      // + sibling while still typing keeps the words and adds the next one.
      const next = await plus('sibling');
      check(next !== null, `${tag}: the + stays while typing`);
      if (next) await click(next);
      check((await tree()).some((t) => t.text === 'Podcast' && t.parent === 't_mkt'), `${tag}: the typed words are kept`);
      check(await editing(), `${tag}: and the sibling is ready for typing`);

      // ---- Enter and Tab on an empty topic leave nothing behind
      await p.guest('doc.querySelector(".dc-wb-editor-input")?.focus(); return true');
      await key('Enter', 'Enter', 13);
      check(!(await editing()), `${tag}: Enter on an empty topic finishes`);
      check((await tree()).length === count + 1, `${tag}: no blank bubble is left (${(await tree()).length} topics, ${count + 1} wanted)`);

      // ---- + on an empty new topic adds nothing and never acts on its parent; a double-click on + adds one topic
      await key('Escape', 'Escape', 27);
      await centre(scale);
      const madeSince = async (was) => (await tree()).filter((t) => !was.some((o) => o.id === t.id));
      const focused = () => p.guest(`return ${ED}.tools.mindmap.focus()?.topic ?? null`);
      const press = async (at, clickCount) => {
        await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', buttons: 1, clickCount });
        await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', buttons: 0, clickCount });
      };
      for (const which of ['sibling', 'child']) {
        await click(await point('t_blog'));
        const was = await tree();
        await click(await plus('sibling'));
        const [blank] = await madeSince(was);
        await p.guest('doc.querySelector(".dc-wb-editor-input").dataset.kept = "1"; return true');
        const again = await plus(which);
        check(again !== null, `${tag}: the + ${which} shows on the empty new topic`);
        if (again) await click(again);
        const made = await madeSince(was);
        check(made.length === 1 && made[0].id === blank?.id && made[0].parent === 't_mkt', `${tag}: + ${which} on an empty new topic adds nothing (${made.map((t) => `${t.id} under ${t.parent}`)})`);
        const kept = await p.guest('return doc.querySelector(".dc-wb-editor-input")?.dataset.kept === "1"');
        check(kept && (await focused()) === blank?.id, `${tag}: and it stays open, never taken back (+ ${which})`);
        await key('Escape', 'Escape', 27);
        check((await madeSince(was)).length === 0, `${tag}: Escape then takes it back (+ ${which})`);
        await key('Escape', 'Escape', 27);
      }
      for (const which of ['child', 'sibling']) {
        await click(await point('t_blog'));
        const was = await tree();
        const at = await plus(which);
        await mouse('mouseMoved', at.x, at.y);
        await press(at, 1);
        await sleep(100);
        await press(at, 2);
        await sleep(600);
        const made = await madeSince(was);
        const wanted = which === 'child' ? 't_blog' : 't_mkt';
        check(made.length === 1 && made[0].parent === wanted, `${tag}: a double-click on + ${which} adds one topic under ${wanted} (${made.map((t) => `${t.id} under ${t.parent}`)})`);
        check((await editing()) && (await focused()) === made[0]?.id, `${tag}: and it is the one open for typing (+ ${which})`);
        await key('Escape', 'Escape', 27);
        check((await madeSince(was)).length === 0, `${tag}: Escape then leaves no blank one (double-click + ${which})`);
        await key('Escape', 'Escape', 27);
      }

      // ---- drag a branch with children onto another topic
      await key('Escape', 'Escape', 27);
      await centre(full ? 1 : 0.5);
      let before = await tree();
      const colourBefore = Object.fromEntries(before.map((t) => [t.id, t.colour]));
      let from = await point('t_price');
      let to = await point('t_sup');
      await hold(from, to, 10, '03-drag-branch');
      const hint = () => p.guest('const h = doc.querySelector(".dc-wb-map-hint"); return h && !h.hidden ? h.textContent : null');
      check((await hint()) === 'Add under "Support"', `${tag}: the drag says where it lands (${await hint()})`);
      await p.shot(`${tag}-03-drag-branch-over`);
      await release(to);
      check((await topic('t_price'))?.parent === 't_sup', `${tag}: the branch lands under Support`);
      check((await topic('t_free'))?.parent === 't_price', `${tag}: with its topics`);
      for (const id of ['t_mkt', 't_eng', 't_sup']) check((await topic(id))?.colour === colourBefore[id], `${tag}: ${id} keeps its colour (${(await topic(id))?.colour} was ${colourBefore[id]})`);
      await p.shot(`${tag}-04-dropped`);
      await p.guest('doc.querySelector("button[aria-label^=Undo]")?.click(); return true');
      await sleep(30);
      await p.shot(`${tag}-04b-undo-sliding`);
      await sleep(500);
      check((await topic('t_price'))?.parent === 't_root', `${tag}: one undo puts it back`);
      if (full && theme === 'light') {
        // Reduced motion: the same move is already in place in the first frame.
        const motion = (value) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] });
        await motion('reduce');
        await p.guest('doc.querySelector("button[aria-label^=Redo]")?.click(); return true');
        await sleep(30);
        await p.shot(`${tag}-04c-redo-reduced-motion`);
        await sleep(400);
        await p.guest('doc.querySelector("button[aria-label^=Undo]")?.click(); return true');
        await sleep(400);
        await motion('');
        check((await topic('t_price'))?.parent === 't_root', `${tag}: redo and undo under reduced motion`);
      }

      // ---- drag to between two main branches: says so, the others keep their colours
      await centre(full ? 1 : 0.5);
      before = await tree();
      from = await point('t_blog');
      to = await point('t_eng', 0.5, 0.08);
      await hold(from, to, 10, '05-drag-between');
      check((await hint()) === 'New main branch, before "Engineering"', `${tag}: a new main branch is said before the drop (${await hint()})`);
      await p.shot(`${tag}-05-drag-between-over`);
      await release(to);
      const after = await tree();
      for (const t of before) if (t.parent === 't_root' || t.id === 't_blog') check(after.find((x) => x.id === t.id)?.colour === t.colour, `${tag}: ${t.id} keeps its colour after the reorder`);
      await p.shot(`${tag}-06-new-branch`);

      // ---- empty space beside the map: says the topic stays, or leaves as a new map
      await centre(full ? 0.8 : 0.4);
      from = await point('t_sup');
      const bounds = await p.guest(`const v = ${ED}.view; const gm = ${geo()}; const s = v.toScreen({ x: gm.bounds.x + gm.bounds.w + 140, y: gm.bounds.y + gm.bounds.h / 2 }); const r = v.element.getBoundingClientRect(); return { x: Math.min(r.left + s.x, r.right - 30), y: r.top + s.y }`);
      await hold(from, bounds, 8);
      await p.shot(`${tag}-07-drag-away`);
      await key('Escape', 'Escape', 27);
      await release(bounds);

      // ---- Fit keeps every topic clear of the floating bars
      await camera(0, 0, 2);
      await p.guest('doc.querySelector("button[aria-label=\\"Fit board to view\\"]")?.click(); return true');
      await sleep(700);
      const floor = await p.guest('const b = doc.querySelector(".dc-wb-bottom"); return b.getBoundingClientRect().top');
      const roof = await p.guest('const v = doc.querySelector(".dc-wb-surface"); return v.getBoundingClientRect().top');
      const lowest = await p.guest(`const v = ${ED}.view; const r = v.element.getBoundingClientRect(); const all = ${ED}.view.page().items; let low = 0; let high = 1e9; for (const item of all) { const f = v.itemFrame(item.id); if (!f) continue; low = Math.max(low, r.top + v.toScreen({ x: f.x, y: f.y + f.h }).y); high = Math.min(high, r.top + v.toScreen({ x: f.x, y: f.y }).y); } return { low, high }`);
      check(lowest.low <= floor + 1 && lowest.high >= roof - 1, `${tag}: Fit shows the whole page above the bars (lowest ${Math.round(lowest.low)}, bars at ${Math.round(floor)})`);
      await p.shot(`${tag}-08-fit`);

      // ---- Tab near the edge: the view follows the new topic, easing there
      const s = full ? 1 : 0.8;
      const onb = await p.guest(`const t = ${geo()}.byId.get('t_onb'); return { x: t.box.x + t.box.w, y: t.box.y + t.box.h / 2 }`);
      const size = await p.guest(`const r = ${ED}.view.element.getBoundingClientRect(); return { w: r.width, h: r.height }`);
      await camera(onb.x - (size.w / 2 - 20) / s, onb.y, s);
      await sleep(400);
      await click(await point('t_onb', 0.3));
      count = (await tree()).length;
      await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
      await sleep(60);
      await p.shot(`${tag}-09-tab-edge-mid`);
      await sleep(600);
      await type('At the edge');
      const field = await p.guest('const f = doc.querySelector(".dc-wb-editor"); if (!f) return null; const r = f.getBoundingClientRect(); const v = doc.querySelector(".dc-wb-surface").getBoundingClientRect(); return { left: r.left - v.left, right: v.right - r.right, top: r.top - v.top, bottom: v.bottom - r.bottom }');
      check(field !== null && field.left >= 24 && field.right >= 24 && field.top >= 0 && field.bottom >= 0, `${tag}: the new topic is in view (${JSON.stringify(field)})`);
      check((await tree()).length === count + 1, `${tag}: Tab added one topic`);
      await p.shot(`${tag}-10-tab-edge`);
      await key('Escape', 'Escape', 27);

      // ---- what is saved keeps the colours
      await sleep(1500);
      const saved = await p.host('JSON.stringify(window.frames[0].__dcFake.whiteboards.board("sprint-retro"))');
      check(typeof saved === 'string' && saved.includes('At the edge'), `${tag}: the map is saved`);
      const drawn = Object.fromEntries((await tree()).map((t) => [t.id, t.colour]));
      await p.guest('doc.querySelector(".dc-wb-bar button").click(); return true');
      await p.waitFor('return !doc.querySelector(".dc-wb-frame")', 'the library again');
      await p.click('[data-slug="sprint-retro"] button');
      await p.waitFor('const c = doc.querySelector(".dc-wb-chrome"); return !!c && !c.hidden && c.getAttribute("aria-busy") === "false"', 'the board again');
      await p.guest('const tab = [...doc.querySelectorAll("button, [role=tab]")].find((b) => b.textContent.trim() === "Risks"); tab?.click(); return true');
      await checkSoon(() => p.guest(`return !!${ED}.view.item(${JSON.stringify(MAP)})`), `${tag}: the page is open again`);
      const again = Object.fromEntries((await tree()).map((t) => [t.id, t.colour]));
      check(JSON.stringify(again) === JSON.stringify(drawn), `${tag}: every topic has the same colour after reopening`);
      await p.close();
    }
  }
};
