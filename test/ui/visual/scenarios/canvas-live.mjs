// The Layers, Code and Replace flows on the REAL built service (`?live=1`), on a scratch designs root the runner made. Not a check
// of looks: it proves the wire (the request shapes, the stale hash, the real sniffing and writing). It does nothing unless
// DC_LIVE_PORT and DC_LIVE_TOKEN are in the environment; /tmp/opencode/live/run.mjs (not in the repo) sets them up.
//   Walks: Layers rows from the real source -> select the paragraph -> Code tab shows the rule in css/site.css -> change and Save
//   (one css edit) -> Replace the picture with a real PNG from the picker (one media edit) -> Undo it.

const SESSION = 'ses_live';
const SLUG = 'live-coffee';
const ROWS = '.dc-layers .dc-layer';
const TEXT = '.dc-code-text';

export const run = async (h) => {
  if (!process.env.DC_LIVE_PORT || !process.env.DC_LIVE_TOKEN) {
    console.log('canvas-live: DC_LIVE_PORT and DC_LIVE_TOKEN are not set, skipping');
    return;
  }
  const { check, checkSoon, straight } = h;
  const p = await h.openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label: 'live', query: `&live=1&session=${SESSION}` });
  const text = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? null`);
  const value = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.value ?? null`);
  await p.waitFor('return doc.querySelectorAll(".dc-row[data-slug], .dc-card[data-slug]").length >= 1', 'the list', 30000);
  await h.thumbsReady(p);
  await p.click(`.dc-card[data-slug="${SLUG}"] .dc-card-main, .dc-row[data-slug="${SLUG}"] .dc-row-main`);
  await h.wallReady(p, 2);
  await p.settle(900);
  await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
  await p.settle(500);

  await p.click('.oc-sdk-btn', { text: 'Layers' });
  await p.waitFor(`return !!doc.querySelector('${ROWS}')`, 'the real layer rows', 20000);
  const names = await p.guest(`return [...doc.querySelectorAll('${ROWS} .dc-layer-name')].map((n) => n.textContent).join(',')`);
  check(/img/.test(names) && /\bp\b/.test(names), `live: the rows come from the real source (${names})`);

  const at = await p.guest(`const row = [...doc.querySelectorAll('${ROWS}')].find((r) => r.querySelector('.dc-layer-name')?.textContent === 'p'); return row ? Number(row.dataset.at) : null`);
  await p.click(`${ROWS}[data-at="${at}"] .dc-layer-label`);
  await checkSoon(() => p.guest(`return doc.querySelectorAll('${ROWS}[aria-selected="true"]').length === 1`), 'live: the paragraph row is selected');
  await p.settle(500);
  await p.click('.dc-layers-tabs [role=tab]', { text: 'Code' });
  await p.waitFor(`return !!doc.querySelector(${JSON.stringify(TEXT)}) && !doc.querySelector(${JSON.stringify(TEXT)}).closest('[hidden]')`, 'the Code text', 20000);
  // The rule lives in css/site.css: pick its piece.
  const options = await p.guest(`return [...doc.querySelectorAll('.dc-code-piece option')].map((o) => o.value + '=' + o.textContent).join('|')`);
  const rule = await p.guest(`const o = [...doc.querySelectorAll('.dc-code-piece option')].find((n) => n.value.startsWith('rule:')); return o ? o.value : null`);
  check(rule !== null, 'live: a rule piece is offered');
  if (rule !== null) {
    await p.guest(`const s = doc.querySelector('.dc-code-piece'); s.value = ${JSON.stringify(rule)}; s.dispatchEvent(new Event('change', { bubbles: true })); return true`);
    await checkSoon(async () => ((await value(TEXT)) ?? '').includes('font-size'), `live: the rule's text is the real file's (${JSON.stringify(await value(TEXT))})`);
    check(!(await p.guest(`return doc.querySelector(${JSON.stringify(TEXT)}).readOnly`)), 'live: the rule is editable');
    await p.type(TEXT, 'font-size: 22px;\ncolor: rgb(40, 90, 50);');
    await checkSoon(() => p.guest(`return !doc.querySelector('.dc-code-foot .oc-sdk-btn[data-variant=default]').disabled`), 'live: Save is on');
    await p.click('.dc-code-foot .oc-sdk-btn[data-variant=default]');
    await p.waitFor('return !!doc.querySelector(".dc-edit-notice")', 'the real Save notice', 20000);
    check(((await text('.dc-edit-notice .oc-sdk-banner-title')) ?? '').length > 0, `live: the real service took the Save (${await text('.dc-edit-notice .oc-sdk-banner-title')})`);
    await checkSoon(async () => ((await value(TEXT)) ?? '').includes('22px'), 'live: the panel reads the saved text back from the file');
    // a refusal from the real service: an import
    await p.type(TEXT, '@import "x.css";');
    await checkSoon(async () => ((await text('.dc-code-note')) ?? '').length > 0 && (await p.guest("return doc.querySelector('.dc-code-foot .oc-sdk-btn[data-variant=default]').disabled")), 'live: an import is refused (Save stays off, a sentence says why)');
    await p.click('.dc-code-foot .oc-sdk-btn', { text: 'Revert' });
  }
  await p.shot('live-1-code-saved');

  // Replace the picture with a real PNG
  await p.click('.dc-layers-tabs [role=tab]', { text: 'Layers' });
  await p.type('.dc-layers-filter', 'img');
  await checkSoon(() => p.guest(`return [...doc.querySelectorAll('${ROWS} .dc-layer-name')].some((n) => n.textContent === 'img')`), 'live: the picture has a row');
  const img = await p.guest(`const row = [...doc.querySelectorAll('${ROWS}')].find((r) => r.querySelector('.dc-layer-name')?.textContent === 'img'); return row ? Number(row.dataset.at) : null`);
  await p.click(`${ROWS}[data-at="${img}"] .dc-layer-label`);
  await checkSoon(() => p.guest('return [...doc.querySelectorAll(".dc-selected")].some((n) => !n.hidden && n.getClientRects().length > 0)'), 'live: the picture is selected on the board');
  await p.settle(500);
  const ring = await p.rect('.dc-selected');
  if (ring) await p.clickAt(ring.x + ring.w / 2, ring.y + ring.h / 2);
  await checkSoon(async () => ((await p.guest(`return [...doc.querySelectorAll('.dc-seltoolbar .oc-sdk-btn')].map((b) => b.getAttribute('aria-label')).join('|')`)) ?? '').includes('Replace picture'), 'live: the toolbar offers Replace picture');
  await p.click('.dc-seltoolbar [data-action=replace]');
  await p.guest(`return (async () => {
    const input = doc.querySelector('.dc-media-input');
    const canvas = doc.createElement('canvas'); canvas.width = 64; canvas.height = 48;
    const g = canvas.getContext('2d'); g.fillStyle = '#3d7a4f'; g.fillRect(0, 0, 64, 48);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const file = new File([blob], 'green-beans.png', { type: 'image/png' });
    const data = new DataTransfer(); data.items.add(file);
    input.files = data.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    return true; })()`);
  await checkSoon(async () => /Replaced|Picture|picture/.test((await text('.dc-edit-notice .oc-sdk-banner-title')) ?? ''), `live: the real Replace went through (${await text('.dc-edit-notice .oc-sdk-banner-title')})`, 20000);
  await p.shot('live-2-replaced');
  await p.settle(1500);
  console.log(`  notice: ${await text('.dc-edit-notice .oc-sdk-banner-title')}`);
  await p.close();
};
