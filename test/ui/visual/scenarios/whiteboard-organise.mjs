// Visual scenario for WP-W5 organising a whiteboard: Arrange (align, distribute, tidy up) and the minimap, on the real
// board editor over the fake service and the organising sample boards (`whiteboards.seedOrganise()`). The find bar,
// item links and nested pages have their own scenarios (whiteboard-organise-find, -links, -pages). Walks:
//   arrange   five notes selected: Arrange in the toolbar, Align left, one undo step puts them all back; Alt+A, Alt+W,
//             Alt+H keys; Distribute needs three; Tidy up makes a grid in one step; a locked note disables the menu with
//             a sentence; one item has no Arrange
//   minimap   on by default on the page and from 400 px on the rail (a button below); a click moves the view, a drag
//             follows the pointer, arrows move it, Ctrl+Shift+M toggles; none on the phone
//   forced    forced colours keep the map's border and the view frame
//   perf      the 3,000-item board with the minimap on at CPU x4: p95 frame interval while panning
// Light and dark. WB_ORG=<part> runs one part (development only).

const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.WB_ORG ?? '';
  const part = (name) => only === '' || only === name;

  const open = async (surface, width, height, theme, label, extra = {}) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' }, ...extra });
    await p.host(`${ITEM}.seed(); ${ITEM}.seedOrganise(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"align-board\\"]")', 'the organising boards in the library');
    return p;
  };
  const openBoard = async (p, slug) => {
    await p.click(`[data-slug="${slug}"] button`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-frame")', `the board editor for ${slug}`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', `${slug} to load`);
    await sleep(300);
  };
  const fileBoard = (p, slug) => p.host(`${ITEM}.board(${JSON.stringify(slug)})`);
  const fileItem = async (p, slug, id) => {
    for (const page of (await fileBoard(p, slug))?.pages ?? []) for (const item of page.items) if (item.id === id) return item;
    return undefined;
  };
  const saved = (p, what) => checkSoon(async () => (await p.guest(`return ${ED}.doc.state().pending`)) === 0, `${what}: saved`);
  const p95 = (list) => {
    if (list.length === 0) return 0;
    const sorted = [...list].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  };
  const round = (n) => Math.round(n * 10) / 10;
  const select = async (p, ids) => {
    await p.guest(`${ED}.view.setSelection(${JSON.stringify(ids)}); return true`);
    await sleep(200);
  };
  const xs = async (p, ids) => Promise.all(ids.map(async (id) => (await fileItem(p, 'align-board', id))?.x));
  const ys = async (p, ids) => Promise.all(ids.map(async (id) => (await fileItem(p, 'align-board', id))?.y));
  const arrangeButton = '.dc-wb-fmt[data-key="arrange"]';
  const pick = async (p, name) => {
    await p.click(arrangeButton);
    await p.waitFor('return !!doc.querySelector(".dc-popup[role=menu]")', 'the Arrange menu');
    await p.click('.dc-popup [role="menuitem"], .dc-popup [role="menuitem"]', { text: name });
    await sleep(500);
  };
  const FIVE = ['al_1', 'al_2', 'al_3', 'al_4', 'al_5'];
  const minimap = (p) => p.guest('const m = doc.querySelector(".dc-wb-minimap"); return m && !m.hidden ? { w: m.clientWidth, h: m.clientHeight } : null');
  const cam = (p) => p.guest(`return ${ED}.view.camera()`);

  // ------------------------------------------------------------ arrange
  if (part('arrange')) {
    for (const theme of ['light', 'dark']) {
      const tag = `page-1400-${theme}-wb-organise-arrange`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'align-board');
      await p.guest(`${ED}.view.fit('page'); return true`);
      await sleep(400);
      const before = await xs(p, FIVE);

      await select(p, ['al_1']);
      check(!(await p.guest(`return !!doc.querySelector('${arrangeButton}')`)), `${tag}: one item has no Arrange button`);

      await select(p, FIVE);
      await p.waitFor(`return !!doc.querySelector('${arrangeButton}')`, 'the Arrange button');
      check((await p.guest(`return doc.querySelector('${arrangeButton}').getAttribute('aria-label')`)).startsWith('Arrange'), `${tag}: the button has a name`);
      await p.shot(`${tag}-01-selected`);
      await p.click(arrangeButton);
      await p.waitFor('return !!doc.querySelector(".dc-popup[role=menu]")', 'the Arrange menu');
      await p.shot(`${tag}-02-menu`);
      await p.key('Escape');

      await pick(p, 'Align left');
      await saved(p, `${tag}: align left`);
      const left = await xs(p, FIVE);
      check(left.every((x) => x === Math.min(...before)), `${tag}: Align left puts all five at x ${Math.min(...before)} (${left.join(', ')})`);
      await p.shot(`${tag}-03-aligned`);
      // One undo step.
      await p.key('z', { code: 'KeyZ', ctrl: true, focus: '.dc-wb-surface' });
      await saved(p, `${tag}: undo`);
      check(JSON.stringify(await xs(p, FIVE)) === JSON.stringify(before), `${tag}: one Undo puts all five back`);
      await p.key('z', { code: 'KeyZ', ctrl: true, shift: true, focus: '.dc-wb-surface' });
      await saved(p, `${tag}: redo`);

      // Alt keys.
      await select(p, FIVE);
      await p.key('w', { code: 'KeyW', alt: true, focus: '.dc-wb-surface' });
      await saved(p, `${tag}: Alt+W`);
      const tops = await ys(p, FIVE);
      check(tops.every((y) => y === tops[0]), `${tag}: Alt+W aligns the tops (${tops.join(', ')})`);
      await p.key('h', { code: 'KeyH', alt: true, focus: '.dc-wb-surface' });
      await saved(p, `${tag}: Alt+H`);
      const mids = await xs(p, FIVE);
      check(mids.every((x) => x === mids[0]), `${tag}: Alt+H centres them in one column (${mids.join(', ')})`);

      // Tidy up and distribute from a scattered start.
      await p.key('z', { code: 'KeyZ', ctrl: true, focus: '.dc-wb-surface' });
      await p.key('z', { code: 'KeyZ', ctrl: true, focus: '.dc-wb-surface' });
      await p.key('z', { code: 'KeyZ', ctrl: true, focus: '.dc-wb-surface' });
      await saved(p, `${tag}: back to scattered`);
      await select(p, FIVE);
      await pick(p, 'Tidy up');
      await saved(p, `${tag}: tidy`);
      const gx = [...new Set(await xs(p, FIVE))].sort((a, b) => a - b);
      const gy = [...new Set(await ys(p, FIVE))].sort((a, b) => a - b);
      check(gx.length >= 2 && gy.length >= 2, `${tag}: Tidy up makes a grid (${gx.length} columns, ${gy.length} rows)`);
      check(gx.slice(1).every((x, i) => x - gx[i] === 224), `${tag}: the columns are 24 apart (${gx.join(', ')})`);
      await p.shot(`${tag}-04-tidy`);
      await p.key('z', { code: 'KeyZ', ctrl: true, focus: '.dc-wb-surface' });
      await saved(p, `${tag}: undo tidy`);
      await select(p, ['al_1', 'al_2']);
      await p.click(arrangeButton);
      await p.waitFor('return !!doc.querySelector(".dc-popup[role=menu]")', 'the menu');
      const rows = await p.guest('return [...doc.querySelectorAll(".dc-popup [role=menuitem]")].map((n) => [n.textContent, n.getAttribute("aria-disabled")])');
      check(rows.some(([t, d]) => /Distribute horizontally/.test(t) && d === 'true' && /Select 3 or more/.test(t)), `${tag}: Distribute is off for two items and says why`);
      await p.shot(`${tag}-05-two-items`);
      await p.key('Escape');

      // A locked item.
      await select(p, ['al_1', 'al_2', 'al_lock']);
      await sleep(200);
      const lockedLabel = await p.guest(`return doc.querySelector('${arrangeButton}')?.getAttribute('aria-label') ?? null`);
      check(/locked/.test(lockedLabel ?? ''), `${tag}: with a locked note Arrange says it is unavailable (${lockedLabel})`);
      await p.click(arrangeButton);
      await sleep(250);
      check(/locked/.test(await p.guest('return [...doc.querySelectorAll(".dc-wb-notice, .dc-wb-frame-notices *")].map((n) => n.textContent).join(" | ")')), `${tag}: clicking it says the items are locked`);
      await p.shot(`${tag}-06-locked`);
      await p.close();
    }

    for (const [w, label] of [[320, 'rail-320'], [480, 'rail-480']]) {
      const tag = `${label}-light-wb-organise-arrange`;
      console.log(tag);
      const p = await open('panel', w, 760, 'light', tag);
      await openBoard(p, 'align-board');
      await select(p, FIVE);
      await sleep(300);
      check(await p.guest(`return !!doc.querySelector('${arrangeButton}')`), `${tag}: Arrange is in the toolbar`);
      await p.shot(`${tag}-01-toolbar`);
      await p.click(arrangeButton);
      await p.waitFor('return !!doc.querySelector(".dc-popup[role=menu]")', 'the menu');
      await p.shot(`${tag}-02-menu`);
      const box = await p.guest('const r = doc.querySelector(".dc-popup[role=menu]").getBoundingClientRect(); return { l: r.left, r: r.right, w: window.innerWidth }');
      check(box.l >= 0 && box.r <= box.w + 1, `${tag}: the menu is inside the panel (${Math.round(box.l)} to ${Math.round(box.r)} of ${box.w})`);
      await p.close();
    }
  }

  // ------------------------------------------------------------ minimap
  if (part('minimap')) {
    for (const theme of ['light', 'dark']) {
      const tag = `page-1400-${theme}-wb-organise-minimap`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'align-board');
      await checkSoon(async () => (await minimap(p)) !== null, `${tag}: the minimap is on by default on the page`);
      await p.guest(`${ED}.view.setCamera({ x: 20, y: 20, scale: 1.2 }); return true`);
      await sleep(400);
      await p.shot(`${tag}-01-on`);
      const toggle = '.dc-wb-minimap-toggle';
      check((await p.guest(`return doc.querySelector('${toggle}')?.getAttribute('aria-label')`)) === 'Hide minimap', `${tag}: the button says Hide minimap`);

      // A click centres the view on that point.
      const r = await p.rect('.dc-wb-minimap');
      const start = await cam(p);
      await p.clickAt(r.x + r.w * 0.8, r.y + r.h * 0.7);
      await sleep(300);
      const after = await cam(p);
      check(Math.abs(after.x - start.x) > 20 || Math.abs(after.y - start.y) > 20, `${tag}: a click on the map moves the view`);
      // Drag: the view follows to the left.
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x + r.w * 0.8, y: r.y + r.h * 0.5 });
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x + r.w * 0.8, y: r.y + r.h * 0.5, button: 'left', buttons: 1, clickCount: 1 });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x + r.w * 0.2, y: r.y + r.h * 0.5, button: 'left', buttons: 1 });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x + r.w * 0.2, y: r.y + r.h * 0.5, button: 'left', buttons: 0, clickCount: 1 });
      await sleep(300);
      const dragged = await cam(p);
      check(dragged.x > after.x + 20, `${tag}: dragging to the left shows what is further left (${Math.round(after.x)} to ${Math.round(dragged.x)})`);
      await p.shot(`${tag}-02-dragged`);

      // Keys on the focused map.
      check((await p.guest('return doc.activeElement?.classList.contains("dc-wb-minimap")')) === true, `${tag}: the map takes focus`);
      const k0 = await cam(p);
      await p.key('ArrowRight', { focus: '.dc-wb-minimap' });
      await sleep(500);
      const k1 = await cam(p);
      check(k1.x < k0.x - 50, `${tag}: Arrow right moves the view right (${Math.round(k0.x)} to ${Math.round(k1.x)})`);
      await p.key('Escape', { focus: '.dc-wb-minimap' });
      check((await p.guest('return doc.activeElement?.classList.contains("dc-wb-surface") ?? false')) === true, `${tag}: Escape returns to the board`);

      // Ctrl+Shift+M.
      await p.key('M', { code: 'KeyM', ctrl: true, shift: true, focus: '.dc-wb-surface' });
      await sleep(200);
      check((await minimap(p)) === null, `${tag}: Ctrl+Shift+M hides the map`);
      check((await p.guest(`return doc.querySelector('${toggle}')?.getAttribute('aria-label')`)) === 'Show minimap', `${tag}: and the button says Show minimap`);
      await p.click(toggle);
      await checkSoon(async () => (await minimap(p)) !== null, `${tag}: the button shows it again`);
      // An empty page has nothing to map, so no lone frame.
      const seen = () => p.guest('return getComputedStyle(doc.querySelector(".dc-wb-minimap")).visibility');
      await p.click('.dc-wb-tab-add');
      await p.key('Enter');
      await checkSoon(async () => (await seen()) === 'hidden', `${tag}: with nothing on the board the map is not drawn`);
      await p.shot(`${tag}-03-empty`);
      await p.close();
    }

    for (const [w, label] of [[320, 'rail-320'], [480, 'rail-480']]) {
      const tag = `${label}-dark-wb-organise-minimap`;
      console.log(tag);
      const p = await open('panel', w, 760, 'dark', tag);
      await openBoard(p, 'align-board');
      if (w >= 400) await p.click('.dc-wb-minimap-toggle');
      await checkSoon(async () => (await minimap(p)) === null, `${tag}: ${w >= 400 ? 'the button turns it off' : 'it starts as the button'}`);
      await p.shot(`${tag}-01-off`);
      await p.click('.dc-wb-minimap-toggle');
      await checkSoon(async () => (await minimap(p)) !== null, `${tag}: the button turns it on`);
      await sleep(300);
      await p.shot(`${tag}-02-on`);
      const box = await p.guest('const r = doc.querySelector(".dc-wb-minimap").getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, w: window.innerWidth }');
      check(box.l >= 0 && box.r <= box.w + 1 && box.t >= 0, `${tag}: the map is inside the panel`);
      await p.close();
    }

    {
      const tag = 'phone-390-light-wb-organise-minimap';
      console.log(tag);
      const p = await open('panel', PHONE.width, PHONE.height, 'light', tag, { device: PHONE.device });
      await openBoard(p, 'align-board');
      check((await p.guest('return !doc.querySelector(".dc-wb-minimap-toggle")')) === true, `${tag}: no minimap on the phone`);
      await p.shot(`${tag}-01`);
      await p.close();
    }
  }

  // ------------------------------------------------------------ forced colours
  if (part('forced')) {
    const tag = 'page-1400-dark-wb-organise-forced';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
    await openBoard(p, 'align-board');
    await checkSoon(async () => (await minimap(p)) !== null, `${tag}: the minimap shows`);
    await select(p, FIVE);
    await sleep(300);
    const style = await p.guest('const m = doc.querySelector(".dc-wb-minimap"); const v = doc.querySelector(".dc-wb-minimap-view"); const s = getComputedStyle(m); const t = getComputedStyle(v); return { mb: s.borderTopWidth, vb: t.borderTopWidth }');
    check(style.mb !== '0px' && style.vb !== '0px', `${tag}: the map and the view frame keep their borders (${style.mb}, ${style.vb})`);
    await p.shot(`${tag}-01`);
    await p.close();
  }

  // ------------------------------------------------------------ perf
  if (part('perf')) {
    const tag = 'page-1400-dark-wb-organise-perf';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await p.host(`${ITEM}.seed(); true`);
    await openBoard(p, 'reference-board');
    await checkSoon(async () => (await minimap(p)) !== null, `${tag}: the minimap is on over the 3,000 items`);
    await p.guest(`${ED}.view.setCamera({ x: 40, y: 20, scale: 0.155 }); return true`);
    await p.waitFor(`const s = ${ED}.view.stats(); const a = s.tiles.drawn; return new Promise((r) => setTimeout(() => r(${ED}.view.stats().tiles.drawn === a ? true : null), 250))`, 'tiles to settle', 30000);
    await p.shot(`${tag}-01`);
    await p.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const r = await p.guest(`
      const v = ${ED}.view;
      const el = v.element;
      const rect = el.getBoundingClientRect();
      const gaps = [];
      let last = 0;
      const start = performance.now();
      let i = 0;
      return new Promise((resolve) => {
        const step = (t) => {
          if (last) gaps.push(t - last);
          last = t;
          i += 1;
          el.dispatchEvent(new WheelEvent('wheel', { deltaX: 14 * Math.sin(i / 20), deltaY: 9 * Math.cos(i / 30), clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2, bubbles: true, cancelable: true }));
          if (performance.now() - start < 4000) requestAnimationFrame(step);
          else setTimeout(() => resolve({ gaps }), 400);
        };
        requestAnimationFrame(step);
      });`);
    const gap = p95(r.gaps);
    console.log(`  pan at CPU x4 with the minimap on: ${r.gaps.length} frames, frame interval p95 ${round(gap)} ms`);
    check(gap <= 20, `${tag}: pan frame p95 ${round(gap)} ms <= 20 at CPU x4 with the minimap on`);
    await p.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await p.close();
  }
};
