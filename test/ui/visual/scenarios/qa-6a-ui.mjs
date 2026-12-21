// QA round 1 of WP-C5b UI (PR 6a): the attacks the builder's scenarios do not walk, on the fake service with nothing mocked.
//   D. Replace pressed, the picker cancelled, Replace pressed again: one change listener, not two.
//   C. A finger: the controls of the Layers sheet that are under 44 px are printed.
// (A and B, the writes, are in qa-6a-ui-live.mjs: the harness backend does not apply hand edits.)
// Run: node test/ui/visual/shoot.mjs '^qa-6a-ui$' --out <scratch>

const ROWS = '.dc-layers .dc-layer';
const TEXT = '.dc-code-text';
const SAVE = '.dc-code-foot .oc-sdk-btn[data-variant=default]';
const TOOLBAR = '.dc-seltoolbar';

export const run = async (helpers) => {
  const { openPage, check, checkSoon, listReady, thumbsReady, wallReady, straight } = helpers;
  const tag = 'qa6aui';
  const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label: tag });
  await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
  await listReady(p);
  await thumbsReady(p);
  await p.click('.dc-card[data-slug="coffee-subscription"] .dc-card-main');
  await wallReady(p, 6);
  await p.settle(700);
  const text = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? null`);
  const value = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.value ?? null`);
  const disabled = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.disabled ?? null`);
  await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
  const home0 = await p.rect('.dc-board[data-board="home@laptop"]');
  await p.wheel(home0.x + home0.w / 2, home0.y + home0.h / 2, 0, -130, { ctrl: true });
  await p.settle(500);

  await p.click('.oc-sdk-btn', { text: 'Layers' });
  await p.waitFor(`return !!doc.querySelector('${ROWS}')`, 'the layer rows', 15000);
  await p.type('.dc-layers-filter', 'Small-batch');
  await checkSoon(async () => (await p.guest(`return [...doc.querySelectorAll('${ROWS} .dc-layer-name')].some((n) => n.textContent === 'p')`)), `${tag}: the filter finds the paragraph`);
  const rowAt = () => p.guest(`const row = [...doc.querySelectorAll('${ROWS}')].find((r) => r.querySelector('.dc-layer-name')?.textContent === 'p'); return row ? Number(row.dataset.at) : null`);
  const at = await rowAt();
  await p.click(`${ROWS}[data-at="${at}"] .dc-layer-label`);
  await checkSoon(() => p.guest(`return doc.querySelectorAll('${ROWS}[aria-selected="true"]').length === 1`), `${tag}: the row is selected`);
  await p.settle(400);

  // ---------------------------------------------------------------- D. Replace pressed, the picker cancelled, Replace pressed again
  await p.key('Escape');
  await p.type('.dc-layers-filter', 'img');
  await checkSoon(() => p.guest(`return [...doc.querySelectorAll('${ROWS} .dc-layer-name')].some((n) => n.textContent === 'img')`), `${tag}: the picture has a row`);
  const img = await p.guest(`const row = [...doc.querySelectorAll('${ROWS}')].find((r) => r.querySelector('.dc-layer-name')?.textContent === 'img'); return row ? Number(row.dataset.at) : null`);
  await p.guest(`const input = doc.querySelector('.dc-media-input'); const w = doc.defaultView; w.__qaAdds = 0; w.__qaRemoves = 0; const add = input.addEventListener.bind(input); const rem = input.removeEventListener.bind(input); input.addEventListener = (type, fn, o) => { if (type === 'change') w.__qaAdds += 1; add(type, fn, o); }; input.removeEventListener = (type, fn, o) => { if (type === 'change') w.__qaRemoves += 1; rem(type, fn, o); }; input.click = () => undefined; return true`);
  for (let round = 0; round < 2; round += 1) {
    await p.click(`${ROWS}[data-at="${img}"] .dc-layer-label`);
    await checkSoon(() => p.guest('return [...doc.querySelectorAll(".dc-selected")].some((n) => !n.hidden && n.getClientRects().length > 0)'), `${tag}: the picture is ringed (${round})`);
    await p.settle(600);
    const box = await p.guest('const n = [...doc.querySelectorAll(".dc-selected")].find((one) => !one.hidden && one.getClientRects().length > 0); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }');
    if (box) await p.clickAt(box.x + box.w / 2, box.y + box.h / 2);
    await p.waitFor(`return !!doc.querySelector('${TOOLBAR} [data-action=replace]')`, 'Replace in the toolbar', 15000);
    await p.click(`${TOOLBAR} [data-action=replace]`);
    await p.settle(400);
  }
  const live = await p.guest('const w = doc.defaultView; return w.__qaAdds - w.__qaRemoves');
  console.log(`  change listeners left on the file input after two Replace presses with the picker cancelled: ${live}`);
  check(live <= 1, `${tag}: D. a cancelled picker leaves no listener behind (${live} are live: the next file chosen goes to the part of the FIRST press)`);
  await p.close();

  // ---------------------------------------------------------------- C. a finger: every control in the Layers sheet is 44 px
  const { PHONE } = helpers;
  const t = await openPage({ ...PHONE, surface: 'page', theme: 'light', label: `${tag}-phone` });
  await t.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
  await listReady(t);
  await thumbsReady(t);
  await t.click('.dc-row[data-slug="coffee-subscription"] .dc-row-main');
  await wallReady(t, 2);
  await t.settle(700);
  await t.click('.oc-sdk-btn', { text: 'Layers' });
  await t.waitFor(`return !!doc.querySelector('${ROWS}')`, 'the layer rows', 15000);
  const sizes = await t.guest(`const out = []; for (const n of doc.querySelectorAll('.dc-layers-sheet button, .dc-layers-sheet [role=tab], .dc-layers-sheet input, .dc-layers-sheet select')) { if (n.closest('[hidden]') || n.getClientRects().length === 0) continue; const r = n.getBoundingClientRect(); if (r.width < 43.5 || r.height < 43.5) out.push((n.className || n.tagName) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height)); } return [...new Set(out)].join(' | ')`);
  console.log(`  phone controls under 44 px: ${sizes || 'none'}`);
  await t.close();
};
