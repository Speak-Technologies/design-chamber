// Faults a user walk found: the board went black for a frame when the ask box resized it, Undo after naming a new mind
// map topic left it blank, dragging a map by its central topic left its ring and + buttons behind, and on a short touch
// screen the open ask box left almost no canvas. WB_POLISH=<flash|map|touch> runs one part (development only).

import { build } from 'esbuild';

export const run = async ({ openPage, check, checkSoon, sleep, root }) => {
  const geometry = (await build({
    stdin: { contents: "import { mapGeometry } from './src/ui/model/board/mindmap/geometry.ts'; window.__mm = { mapGeometry };", resolveDir: root, loader: 'ts' },
    bundle: true, format: 'iife', platform: 'browser', target: ['es2022'], write: false, logLevel: 'warning',
  })).outputFiles[0].text;
  const only = process.env.WB_POLISH ?? '';
  const part = (name) => only === '' || only === name;
  const ED = 'win.__dcBoardEditor';
  const MAP = 'map_launch';

  const openBoard = async (tag) => {
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'light', label: tag, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' } });
    await p.host('window.frames[0].__dcFake.whiteboards.seed(); true');
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"sprint-retro\\"]")', 'the boards');
    await p.click('[data-slug="sprint-retro"] button');
    await p.waitFor('const c = doc.querySelector(".dc-wb-chrome"); return !!c && !c.hidden && c.getAttribute("aria-busy") === "false"', 'the board');
    await sleep(500);
    return p;
  };

  // ---- the ask box resizes the board: no frame may show a cleared canvas ----
  if (part('flash')) {
    const tag = 'page-1400-light-wb-polish-flash';
    console.log(tag);
    const p = await openBoard(tag);
    // This observer is made after the board's own, so it is told after it, just before the frame is painted: what the
    // picture canvas holds now is what the user sees. A cleared canvas reads black.
    await p.guest(`
      const base = doc.querySelector('.dc-wb-surface canvas');
      win.__seen = { resizes: 0, blank: 0 };
      new win.ResizeObserver(() => {
        const d = base.getContext('2d').getImageData(Math.round(base.width / 4), Math.round(base.height / 4), 1, 1).data;
        win.__seen.resizes += 1;
        if (d[0] + d[1] + d[2] === 0) win.__seen.blank += 1;
      }).observe(base.parentElement);
      return true;`);
    await sleep(200);
    await p.guest('win.__seen = { resizes: 0, blank: 0 }; return true');
    await p.openAsk();
    await sleep(600);
    await p.click('.dc-ask-close');
    await sleep(600);
    const seen = await p.guest('return win.__seen');
    check(seen.resizes >= 2, `${tag}: opening and closing the box resizes the board (${JSON.stringify(seen)})`);
    check(seen.blank === 0, `${tag}: no frame shows a cleared canvas (${JSON.stringify(seen)})`);
    await p.close();
  }

  // ---- the mind map ----
  if (part('map')) {
    const tag = 'page-1400-light-wb-polish-map';
    console.log(tag);
    const p = await openBoard(tag);
    await p.guest(`const s = doc.createElement('script'); s.textContent = ${JSON.stringify(geometry)}; doc.head.append(s); return true`);
    await p.guest('const tab = [...doc.querySelectorAll("button, [role=tab]")].find((b) => b.textContent.trim() === "Risks"); tab?.click(); return !!tab');
    await checkSoon(() => p.guest(`return !!${ED}.view.item(${JSON.stringify(MAP)})`), `${tag}: the Risks page shows the map`);
    await sleep(400);
    const geo = `win.__mm.mapGeometry(${ED}.view.item(${JSON.stringify(MAP)}))`;
    const box = (id) => p.guest(`const v = ${ED}.view; const t = ${geo}.byId.get(${JSON.stringify(id)}); if (!t) return null; const a = v.toScreen({ x: t.box.x, y: t.box.y }); const b = v.toScreen({ x: t.box.x + t.box.w, y: t.box.y + t.box.h }); const r = v.element.getBoundingClientRect(); return { x: r.left + a.x, y: r.top + a.y, w: b.x - a.x, h: b.y - a.y }`);
    const words = () => p.guest(`return ${geo}.topics.map((t) => (typeof t.topic.text === 'string' ? t.topic.text : (t.topic.text?.blocks ?? []).map((b) => (b.runs ?? []).map((r) => r.t).join('')).join(' ')))`);
    const mouse = (type, x, y, buttons = 0) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: 1 });
    const click = async (x, y) => {
      await mouse('mouseMoved', x, y);
      await mouse('mousePressed', x, y, 1);
      await mouse('mouseReleased', x, y);
      await sleep(400);
    };
    const key = async (k, vk) => {
      await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: vk, ...(k === 'Enter' ? { text: '\r' } : {}) });
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: vk });
      await sleep(450);
    };
    const pick = async (id) => {
      const b = await box(id);
      await click(b.x + b.w / 2, b.y + b.h / 2);
    };
    const away = async () => {
      const r = await p.guest(`const r = ${ED}.view.element.getBoundingClientRect(); return { x: r.left, y: r.top, h: r.height }`);
      await click(r.x + 40, r.y + r.h - 140);
    };
    const press = async (name) => {
      await p.guest(`doc.querySelector('button[aria-label^=${name}]').click(); return true`);
      await sleep(600);
    };
    await p.guest(`${ED}.view.fit('all'); return true`);
    await sleep(700);
    const ids = await p.guest(`return ${geo}.topics.map((t) => ({ id: t.id, parent: t.parent }))`);
    const rootId = ids.find((t) => t.parent === null).id;
    const branch = ids.find((t) => t.parent === rootId).id;
    const before = await words();

    // Tab adds a topic, its name is typed, a press elsewhere keeps it: that is one thing to the person who did it.
    for (const how of ['click away', 'Enter']) {
      await pick(branch);
      await key('Tab', 9);
      await p.send('Input.insertText', { text: 'Fresh topic' });
      await sleep(200);
      if (how === 'Enter') await key('Enter', 13);
      await away();
      check((await words()).includes('Fresh topic'), `${tag}: ${how}: the new topic is there`);
      await press('Undo');
      const after = await words();
      check(after.length === before.length && !after.includes('Fresh topic') && !after.includes(''), `${tag}: ${how}: one Undo takes the new topic away, none is left blank (${before.length} topics before, now ${after.length}, blank ${after.includes('')})`);
      await press('Redo');
      const again = await words();
      check(again.length === before.length + 1 && again.includes('Fresh topic') && !again.includes(''), `${tag}: ${how}: Redo brings it back with its name`);
      await press('Undo');
    }

    // Drag the whole map by its central topic: nothing of its chrome stays where it was.
    await pick(rootId);
    const was = await box(rootId);
    const shownPlus = () => p.guest('return [...doc.querySelectorAll(".dc-wb-map-plus")].filter((b) => !b.hidden && b.getClientRects().length).map((b) => Math.round(b.getBoundingClientRect().left))');
    /** Painted pixels of the top layer along the ring's place round the box the topic had. */
    const ringAt = (b) => p.guest(`
      const v = ${ED}.view; const top = [...v.element.querySelectorAll('canvas')][1]; const r = top.getBoundingClientRect(); const k = top.width / r.width; const ink = top.getContext('2d');
      let painted = 0;
      for (let x = ${b.x} - 4; x <= ${b.x + b.w} + 4; x += 2) for (const y of [${b.y} - 3, ${b.y} - 2, ${b.y + b.h} + 2, ${b.y + b.h} + 3]) if (ink.getImageData(Math.round((x - r.left) * k), Math.round((y - r.top) * k), 1, 1).data[3] > 40) painted += 1;
      return painted;`);
    const plusBefore = await shownPlus();
    check(plusBefore.length > 0 && (await ringAt(was)) > 10, `${tag}: the central topic picked has its ring and + buttons (${plusBefore.length}, ${await ringAt(was)})`);
    const from = { x: was.x + was.w / 2, y: was.y + was.h / 2 };
    await mouse('mouseMoved', from.x, from.y);
    await mouse('mousePressed', from.x, from.y, 1);
    for (let i = 1; i <= 10; i += 1) await mouse('mouseMoved', from.x + 26 * i, from.y, 1);
    await sleep(300);
    await p.shot(`${tag}-central-drag`);
    const left = { ring: await ringAt(was), plus: (await shownPlus()).filter((x) => plusBefore.includes(x)).length };
    check(left.ring === 0 && left.plus === 0, `${tag}: while the map is dragged no ring or + button stays behind (${JSON.stringify(left)})`);
    await mouse('mouseReleased', from.x + 260, from.y);
    await sleep(700);
    const now = await box(rootId);
    check(now.x > was.x + 200 && (await ringAt(now)) > 10 && (await shownPlus()).length > 0, `${tag}: and they are back round it where it lands`);
    await p.close();
  }

  // ---- a short touch screen: the open ask box leaves the designs their room ----
  if (part('touch')) {
    for (const [width, height, formFactor] of [[844, 390, 'phone'], [667, 375, 'phone'], [1024, 600, 'tablet']]) {
      const tag = `panel-${width}x${height}-wb-polish-touch`;
      console.log(tag);
      const p = await openPage({ width, height, surface: 'panel', theme: 'light', label: tag, device: { formFactor, pointer: 'coarse', insets: { top: 0, right: 0, bottom: 21, left: 0 }, keyboard: 0 } });
      await p.waitFor('return !!doc.querySelector("[data-slug=\\"coffee-subscription\\"]")', 'the list');
      await p.click('[data-slug="coffee-subscription"] .dc-row-main');
      await p.waitFor('return doc.querySelectorAll(".dc-board").length > 0', 'the wall');
      await sleep(900);
      const at = await p.guest('const r = doc.querySelector(".dc-ask-launch").getBoundingClientRect(); const o = g.getBoundingClientRect(); return [o.left + r.left + r.width / 2, o.top + r.top + r.height / 2]');
      await p.tap(...at);
      await checkSoon(() => p.guest('const a = doc.querySelector(".dc-ask"); return !!a && !a.hidden'), `${tag}: a tap opens the box`);
      await sleep(600);
      const fit = await p.guest(`
        const tall = (s) => Math.round(doc.querySelector(s).getBoundingClientRect().height);
        const inside = (s) => { const n = doc.querySelector(s); const r = n.getBoundingClientRect(); return r.width >= 44 && r.height >= 44 && r.left >= -0.5 && r.right <= win.innerWidth + 0.5 && r.bottom <= win.innerHeight + 0.5; };
        return { box: tall('.dc-ask'), stage: tall('.dc-stage'), input: inside('.dc-ask-input'), send: inside('.dc-ask-foot > .oc-sdk-btn'), close: inside('.dc-ask-close') };`);
      check(fit.box <= 80, `${tag}: the box is one row (${JSON.stringify(fit)})`);
      check(fit.input && fit.send && fit.close, `${tag}: field, Send and close are all there, at touch size (${JSON.stringify(fit)})`);
      await p.shot(tag);
      await p.close();
    }
  }
};
