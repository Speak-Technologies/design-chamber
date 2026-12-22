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

  // ---------------------------------------------------------------- D. Replace on A, the picker cancelled, Replace on B, a file chosen: B is replaced
  await p.key('Escape');
  await p.type('.dc-layers-filter', 'img');
  await checkSoon(async () => (await p.guest(`return [...doc.querySelectorAll('${ROWS} .dc-layer-name')].filter((n) => n.textContent === 'img').length`)) === 2, `${tag}: the two pictures have a row each`);
  const imgs = await p.guest(`return [...doc.querySelectorAll('${ROWS}')].filter((r) => r.querySelector('.dc-layer-name')?.textContent === 'img').map((r) => Number(r.dataset.at))`);
  const EDITS = 'POST /designs/:slug/edits';
  await p.route(EDITS, { body: { edit: { id: 'e_qa_media1', label: 'Picture replaced in Home', files: ['screens/home.html'], undoable: false }, version: null, coalesced: false, stamps: { file: 'x' } } });
  // The picker's own dialog cannot be driven here: its click does nothing, and a cancelled dialog fires no event.
  await p.guest(`doc.querySelector('.dc-media-input').click = () => undefined; return true`);
  const replaceOn = async (index, label) => {
    await p.click(`${ROWS}[data-at="${imgs[index]}"] .dc-layer-label`);
    await checkSoon(() => p.guest('return [...doc.querySelectorAll(".dc-selected")].some((n) => !n.hidden && n.getClientRects().length > 0)'), `${tag}: ${label} is ringed`);
    await p.settle(600);
    const box = await p.guest('const n = [...doc.querySelectorAll(".dc-selected")].find((one) => !one.hidden && one.getClientRects().length > 0); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }');
    if (box) await p.clickAt(box.x + box.w / 2, box.y + box.h / 2);
    await p.waitFor(`return !!doc.querySelector('${TOOLBAR} [data-action=replace]')`, 'Replace in the toolbar', 15000);
    await p.click(`${TOOLBAR} [data-action=replace]`);
    await p.settle(300);
  };
  const choose = () => p.guest(`return (async () => {
    const input = doc.querySelector('.dc-media-input');
    const canvas = doc.createElement('canvas'); canvas.width = 8; canvas.height = 8;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const data = new DataTransfer(); data.items.add(new File([blob], 'qa.png', { type: 'image/png' }));
    input.files = data.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    return true; })()`);
  const sent = async (before) => {
    await checkSoon(async () => (await p.routeHits(EDITS)) === before + 1, `${tag}: one edit was sent`, 15000);
    const body = await p.routeLastBody(EDITS);
    return JSON.stringify(body?.target?.steps ?? null);
  };
  let hits = await p.routeHits(EDITS);
  await replaceOn(0, 'picture A');
  await choose();
  const targetA = await sent(hits);
  hits += 1;
  await p.settle(500);
  await replaceOn(1, 'picture B');
  await choose();
  const targetB = await sent(hits);
  hits += 1;
  check(targetA !== targetB, `${tag}: the two pictures are different targets`);
  await p.settle(500);
  // Replace on A, the dialog cancelled (nothing is chosen), Replace on B, and now a file is chosen.
  await replaceOn(0, 'picture A (cancelled)');
  await replaceOn(1, 'picture B');
  await choose();
  const target = await sent(hits);
  check(target === targetB, `${tag}: D. after a cancelled picker on A, the file chosen for B replaces B (${target === targetA ? 'A was replaced' : target === targetB ? 'B' : 'neither'})`);
  await p.clearRoutes();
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
  // A phone has no Layers button: the drawer is in the ⋯ menu.
  await t.click('.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]');
  await t.waitFor(`return !!doc.querySelector('.oc-sdk-popup [role=menuitem]')`, 'the menu');
  await t.click('.oc-sdk-popup [role=menuitem]', { text: 'Layers' });
  await t.waitFor(`return !!doc.querySelector('${ROWS}')`, 'the layer rows', 15000);
  const sizes = await t.guest(`const out = []; for (const n of doc.querySelectorAll('.dc-layers-sheet button, .dc-layers-sheet [role=tab], .dc-layers-sheet input, .dc-layers-sheet select')) { if (n.closest('[hidden]') || n.getClientRects().length === 0) continue; const r = n.getBoundingClientRect(); if (r.width < 43.5 || r.height < 43.5) out.push((n.className || n.tagName) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height)); } return [...new Set(out)].join(' | ')`);
  console.log(`  phone controls under 44 px: ${sizes || 'none'}`);
  await t.close();
};
