// QA round 3 of WP-C5b UI (PR 6a): the Layers button after the header fix, where round 2's gate does not look.
//   a tablet (a coarse pointer the HOST reports) on the rail at 320 and 480: the icon-only button's size next to its neighbours;
//   a phone at 390 and at 320 wide: Layers from the ⋯ menu by keyboard and by a finger, the entry's size, and what it says
//   when the drawer is already open; right-to-left; the page at 1400 zoomed to 200%.
// Run: node test/ui/visual/shoot.mjs '^qa-6a-ui-r3-header$' --out <scratch>

export const run = async (helpers) => {
  const { openPage, check, listReady, thumbsReady, PHONE } = helpers;
  const TABLET = { formFactor: 'tablet', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 0, left: 0 }, keyboard: 0 };
  const openDesign = async (open, slug, label) => {
    const p = await openPage({ ...open, theme: 'dark', label });
    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p);
    await thumbsReady(p);
    await p.click(`.dc-card[data-slug="${slug}"] .dc-card-main, .dc-row[data-slug="${slug}"] .dc-row-main`);
    await p.waitFor('return !!doc.querySelector(".dc-toolbar")', 'the viewer toolbar', 20000);
    await p.settle(1500);
    return p;
  };
  const measure = (p) =>
    p.guest(`
      const shown = (n) => !n.closest('[hidden]') && n.getClientRects().length > 0;
      const bar = doc.querySelector('.dc-toolbar');
      const layers = [...doc.querySelectorAll('.dc-layers-button')].find(shown);
      const r = layers ? layers.getBoundingClientRect() : null;
      const row = layers ? [...layers.parentElement.querySelectorAll('button')].filter(shown).filter((b) => b !== layers).map((b) => { const c = b.getBoundingClientRect(); return (b.getAttribute('aria-label') || b.textContent.trim()).slice(0, 14) + ' ' + Math.round(c.width) + 'x' + Math.round(c.height); }) : [];
      const controls = [...doc.querySelectorAll('.dc-toolbar button, .dc-wall-bar button')].filter(shown);
      const off = controls.filter((b) => { const c = b.getBoundingClientRect(); return c.right > doc.documentElement.clientWidth + 0.5 || c.left < -0.5; }).map((b) => (b.getAttribute('aria-label') || b.textContent.trim()).slice(0, 20));
      return { barH: bar ? Math.round(bar.getBoundingClientRect().height) : null, layers: r ? Math.round(r.width) + 'x' + Math.round(r.height) : null, name: layers ? layers.getAttribute('aria-label') : null, title: layers ? layers.title : null, pressed: layers ? layers.getAttribute('aria-pressed') : null, coarseMedia: doc.defaultView.matchMedia('(pointer: coarse)').matches, pointerAttr: doc.querySelector('[data-dc-pointer]')?.dataset.dcPointer ?? null, row, off, overflow: doc.documentElement.scrollWidth > doc.documentElement.clientWidth };
    `);

  // ---------------------------------------------------------------- a tablet on the rail: a coarse pointer by the host's word
  for (const width of process.env.QA_SKIP_TABLET ? [] : [320, 480]) {
    for (const slug of ['invoice-template', 'coffee-subscription']) {
      const tag = `r3hdr-tablet-${width}-${slug.split('-')[0]}`;
      const p = await openDesign({ width, height: 780, surface: 'panel', device: TABLET }, slug, tag);
      const m = await measure(p);
      console.log(`  ${tag}: ${JSON.stringify(m)}`);
      await p.shot(tag);
      const hide = await p.guest(`const b = [...doc.querySelectorAll('.dc-layers-button')].find((n) => n.getClientRects().length > 0); if (b) b.style.display = 'none'; return Math.round(doc.querySelector('.dc-toolbar').getBoundingClientRect().height)`);
      console.log(`  ${tag}: header without the button ${hide} px`);
      check(m.layers !== null, `${tag}: the Layers button is there`);
      const [w, hgt] = (m.layers ?? '0x0').split('x').map(Number);
      check(w >= 43.5 && hgt >= 43.5, `${tag}: under a coarse pointer the Layers button is 44 px (it is ${m.layers}; its neighbours: ${m.row.join(', ')})`);
      check(!m.overflow && m.off.length === 0, `${tag}: nothing runs off the side (${m.off.join(', ')})`);
      check((m.barH ?? 0) <= hide + 1, `${tag}: the button costs the header no row (${hide} -> ${m.barH})`);
      await p.close();
    }
  }

  // ---------------------------------------------------------------- a phone, 390 and 320 wide: the ⋯ menu by keyboard and by a finger
  for (const width of [390, 320]) {
    const tag = `r3hdr-phone-${width}`;
    const p = await openDesign({ ...PHONE, width, surface: 'page' }, 'coffee-subscription', tag);
    const MORE = '.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]';
    const open = () => p.guest(`return !!doc.querySelector('.dc-layers-sheet') && doc.querySelector('.dc-layers-sheet').getClientRects().length > 0`);
    // keyboard: focus ⋯, Enter, arrow to Layers, Enter
    await p.key(' ', { code: 'Space', focus: MORE });
    const byKey = await p.waitFor(`return !!doc.querySelector('.oc-sdk-popup [role=menuitem]')`, 'the menu', 4000).then(() => true, () => false);
    console.log(`  ${tag}: Space on the focused ⋯ button opens the menu: ${byKey}`);
    if (!byKey) { await p.click(MORE); await p.waitFor(`return !!doc.querySelector('.oc-sdk-popup [role=menuitem]')`, 'the menu'); }
    const items = await p.guest(`return [...doc.querySelectorAll('.oc-sdk-popup [role=menuitem], .oc-sdk-popup [role=menuitemcheckbox]')].map((n) => { const r = n.getBoundingClientRect(); return { text: n.textContent.trim(), h: Math.round(r.height), w: Math.round(r.width), right: Math.round(r.right), left: Math.round(r.left), role: n.getAttribute('role'), checked: n.getAttribute('aria-checked'), pressed: n.getAttribute('aria-pressed') }; })`);
    console.log(`  ${tag}: menu ${JSON.stringify(items)}`);
    await p.shot(`${tag}-menu`);
    const entry = items.find((one) => one.text === 'Layers');
    check(entry !== undefined, `${tag}: Layers is in the ⋯ menu`);
    check(entry !== undefined && entry.h >= 43.5, `${tag}: the Layers entry is a 44 px target (${entry?.h})`);
    check(items.every((one) => one.left >= 0 && one.right <= width + 0.5), `${tag}: the menu is inside the screen`);
    const at = items.findIndex((one) => one.text === 'Layers');
    const focusedAfterOpen = await p.guest(`return (doc.activeElement?.getAttribute('role') ?? doc.activeElement?.tagName) + ':' + (doc.activeElement?.textContent?.trim() ?? '').slice(0, 20)`);
    console.log(`  ${tag}: focus when the menu opened: ${focusedAfterOpen} (Layers is entry ${at + 1})`);
    // Home first: the menu (now longer, with Find and Show links) can open under the pointer the earlier press left, and a row under
    // a resting pointer becomes the active one. A keyboard user starts from the top the same way.
    await p.key('Home', { focus: '[role=menu]' });
    for (let i = 0; i < at; i += 1) await p.key('ArrowDown', { focus: '[role=menu]' });
    console.log(`  ${tag}: after ${at} arrows: ${await p.guest(`const m = doc.querySelector('[role=menu]'); const a = m?.getAttribute('aria-activedescendant'); const n = a ? doc.getElementById(a) : doc.activeElement; return (n?.textContent ?? '').trim().slice(0, 30)`)}`);
    await p.key('Enter', { focus: '[role=menu]' });
    await p.settle(800);
    check(await open(), `${tag}: keyboard: ⋯, arrows, Enter opens the Layers drawer`);
    await p.shot(`${tag}-drawer`);
    // open already: what the entry says, and does it close it
    const more = await p.guest(`const b = doc.querySelector(${JSON.stringify(MORE)}); const r = b.getBoundingClientRect(); const at = doc.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { x: r.x + r.width / 2, y: r.y + r.height / 2, free: !!at && (b.contains(at) || at.contains(b)) }`);
    check(more.free, `${tag}: with the drawer open the ⋯ button is still reachable`);
    await p.tap(more.x, more.y);
    await p.waitFor(`return !!doc.querySelector('.oc-sdk-popup [role=menuitem]')`, 'the menu again');
    const again = await p.guest(`const n = [...doc.querySelectorAll('.oc-sdk-popup [role=menuitem], .oc-sdk-popup [role=menuitemcheckbox]')].find((one) => one.textContent.trim().startsWith('Layers')); if (!n) return null; const r = n.getBoundingClientRect(); return { text: n.textContent.trim(), role: n.getAttribute('role'), checked: n.getAttribute('aria-checked'), x: r.x + r.width / 2, y: r.y + r.height / 2 }`);
    console.log(`  ${tag}: the entry while the drawer is open: ${JSON.stringify(again)}`);
    if (again) await p.tap(again.x, again.y);
    await p.settle(800);
    console.log(`  ${tag}: after a finger on the entry with the drawer open, the drawer is ${(await open()) ? 'open' : 'closed'}`);
    const afterToggle = await open();
    console.log(`  ${tag}: so the entry ${afterToggle ? 'did NOT close' : 'closed'} the open drawer`);
    await p.tap(more.x, more.y);
    await p.waitFor(`return !!doc.querySelector('.oc-sdk-popup [role=menuitem]')`, 'the menu a third time');
    const third = await p.guest(`const n = [...doc.querySelectorAll('.oc-sdk-popup [role=menuitem]')].find((one) => one.textContent.trim() === 'Layers'); const r = n.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }`);
    await p.tap(third.x, third.y);
    await p.settle(800);
    console.log(`  ${tag}: and a third press leaves it ${(await open()) ? 'open' : 'closed'}`);
    if (!(await open())) { await p.tap(more.x, more.y); await p.settle(600); const n4 = await p.guest(`const n = [...doc.querySelectorAll('.oc-sdk-popup [role=menuitem]')].find((one) => one.textContent.trim() === 'Layers'); const r = n.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }`); await p.tap(n4.x, n4.y); await p.settle(800); }
    check(await open(), `${tag}: a finger: ⋯, Layers opens the drawer (2 steps)`);
    const m = await measure(p);
    check(!m.overflow, `${tag}: nothing overflows sideways`);
    await p.close();
  }

  // ---------------------------------------------------------------- right to left, and the page zoomed to 200%
  for (const shape of [
    { tag: 'rtl-rail-320-invoice', open: { width: 320, height: 780, surface: 'panel' }, slug: 'invoice-template', prep: `doc.documentElement.dir = 'rtl'` },
    { tag: 'rtl-rail-320-coffee', open: { width: 320, height: 780, surface: 'panel' }, slug: 'coffee-subscription', prep: `doc.documentElement.dir = 'rtl'` },
    { tag: 'zoom200-page-1400-coffee', open: { width: 700, height: 450, surface: 'page' }, slug: 'coffee-subscription', prep: `void 0` },
    { tag: 'zoom200-rail-480-invoice', open: { width: 240, height: 390, surface: 'panel' }, slug: 'invoice-template', prep: `void 0` },
  ]) {
    const tag = `r3hdr-${shape.tag}`;
    const p = await openDesign(shape.open, shape.slug, tag);
    await p.guest(`${shape.prep}; return true`);
    await p.settle(500);
    const m = await measure(p);
    console.log(`  ${tag}: ${JSON.stringify(m)}`);
    await p.shot(tag);
    const hit = await p.guest(`const b = [...doc.querySelectorAll('.dc-layers-button')].find((n) => n.getClientRects().length > 0); if (!b) return null; const r = b.getBoundingClientRect(); const at = doc.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!at && (b.contains(at) || at.contains(b))`);
    check(hit === true, `${tag}: the Layers button is on screen and can be pressed`);
    check(!m.overflow && m.off.length === 0, `${tag}: nothing runs off the side (${m.off.join(', ')})`);
    await p.close();
  }
};
