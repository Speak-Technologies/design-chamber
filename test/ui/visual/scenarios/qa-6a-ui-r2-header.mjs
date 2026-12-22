// QA round 2 of WP-C5b UI (PR 6a), finding 5: where the Layers button sits and whether it costs the header a row.
// For a canvas and a single-page design, on the rail at 320 and 480, a phone at 390 and the page at 1400: the rows of the tools
// row WITH the Layers button and with it taken out of the layout (printed), and the button must be on screen and pressable.
// Run: node test/ui/visual/shoot.mjs '^qa-6a-ui-r2-header$' --out <scratch>

export const run = async (helpers) => {
  const { openPage, check, listReady, thumbsReady, PHONE } = helpers;
  const shapes = [
    { tag: 'rail-320', open: { width: 320, height: 780, surface: 'panel' } },
    { tag: 'rail-480', open: { width: 480, height: 780, surface: 'panel' } },
    { tag: 'phone-390', open: { ...PHONE, surface: 'page' } },
    { tag: 'phone-rail-390', open: { ...PHONE, surface: 'panel' } },
    { tag: 'page-1400', open: { width: 1400, height: 900, surface: 'page' } },
  ];
  for (const shape of shapes) {
    for (const slug of ['coffee-subscription', 'invoice-template']) {
      for (const theme of shape.tag === 'rail-320' ? ['dark', 'light'] : ['dark']) {
        const tag = `hdr-${shape.tag}-${theme}-${slug.split('-')[0]}`;
        const p = await openPage({ ...shape.open, theme, label: tag });
        await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
        await listReady(p);
        await thumbsReady(p);
        await p.click(`.dc-card[data-slug="${slug}"] .dc-card-main, .dc-row[data-slug="${slug}"] .dc-row-main`);
        await p.waitFor('return !!doc.querySelector(".dc-toolbar")', 'the viewer toolbar', 20000);
        await p.settle(1500);
        const measure = () =>
          p.guest(`
            const bar = doc.querySelector('.dc-toolbar');
            const tools = doc.querySelector('.dc-toolbar-tools');
            const shown = (n) => !n.closest('[hidden]') && n.getClientRects().length > 0;
            const tops = (root) => root ? [...new Set([...root.children].filter(shown).map((n) => Math.round(n.getBoundingClientRect().top / 8)))].length : 0;
            const layers = [...doc.querySelectorAll('.oc-sdk-btn')].find((b) => b.textContent.trim() === 'Layers' && shown(b));
            const r = layers ? layers.getBoundingClientRect() : null;
            const hit = r ? doc.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) : null;
            const controls = [...doc.querySelectorAll('.dc-toolbar button, .dc-wall-bar button')].filter(shown);
            const off = controls.filter((b) => { const c = b.getBoundingClientRect(); return c.right > doc.documentElement.clientWidth + 0.5 || c.left < -0.5; }).map((b) => (b.getAttribute('aria-label') || b.textContent.trim()).slice(0, 20));
            const covered = controls.filter((b) => { const c = b.getBoundingClientRect(); const at = doc.elementFromPoint(c.x + c.width / 2, c.y + c.height / 2); return !(at && (b.contains(at) || at.contains(b))); }).map((b) => (b.getAttribute('aria-label') || b.textContent.trim()).slice(0, 20));
            return {
              barH: bar ? Math.round(bar.getBoundingClientRect().height) : null,
              toolRows: tops(tools),
              layers: r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), where: layers.closest('.dc-wall-bar') ? 'wall row' : layers.closest('.dc-toolbar-tools') ? 'tools row' : 'toolbar', pressable: !!hit && (layers.contains(hit) || hit.contains(layers)) } : null,
              overflow: doc.documentElement.scrollWidth > doc.documentElement.clientWidth,
              off, covered,
              fit: [...doc.querySelectorAll('.dc-toolbar .oc-sdk-btn')].filter(shown).some((b) => /Fit/.test(b.textContent)),
              scale: (doc.querySelector('.dc-zoom-value, .dc-zoom-label, [data-zoom-label]')?.textContent ?? '').trim(),
            };
          `);
        const withButton = await measure();
        await p.shot(`${tag}`);
        await p.guest(`const b = [...doc.querySelectorAll('.oc-sdk-btn')].find((n) => n.textContent.trim() === 'Layers' && n.getClientRects().length > 0); if (b) b.style.display = 'none'; return true`);
        await p.settle(300);
        const without = await measure();
        console.log(`  ${tag}: with Layers ${JSON.stringify(withButton)}`);
        console.log(`  ${tag}: without    barH ${without.barH}, tool rows ${without.toolRows}`);
        if (shape.tag.startsWith('phone')) {
          // A phone's rows have no room for a button: Layers is an entry of the ⋯ menu, and the header is what it was.
          check(withButton.layers === null, `${tag}: a phone has no Layers button in its rows`);
          await p.click('.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]');
          await p.waitFor(`return !!doc.querySelector('.oc-sdk-popup [role=menuitem]')`, 'the menu');
          check(await p.guest(`return [...doc.querySelectorAll('.oc-sdk-popup [role=menuitem]')].some((n) => n.textContent.trim() === 'Layers')`), `${tag}: Layers is in the ⋯ menu`);
        } else check(withButton.layers !== null && withButton.layers.pressable, `${tag}: the Layers button is on screen and can be pressed`);
        check(!withButton.overflow && withButton.off.length === 0, `${tag}: nothing runs off the side (${withButton.off.join(', ')})`);
        check(withButton.covered.length === 0, `${tag}: no header control is covered by another (${withButton.covered.join(', ')})`);
        check(withButton.toolRows <= without.toolRows && (withButton.barH ?? 0) <= (without.barH ?? 0) + 1, `${tag}: the Layers button costs the header no row (tools rows ${without.toolRows} -> ${withButton.toolRows}, header ${without.barH} -> ${withButton.barH} px)`);
        await p.close();
      }
    }
  }
};
