// QA round 1 of WP-C5b UI (PR 6a), on the REAL built service (`?live=1`) on a scratch designs root, like canvas-live.mjs: it does
// nothing unless DC_LIVE_PORT and DC_LIVE_TOKEN are set (a runner starts the service on a scratch root with a design `live-coffee`).
//   A. Code panel: Save a rule, then Undo. The box must show the file's text again (the Undo put it back).
//   B. A locked part must refuse Edit text (spec AD-H5: "The UI refuses edits on a locked element").

const SLUG = 'live-coffee';
const ROWS = '.dc-layers .dc-layer';
const TEXT = '.dc-code-text';
const SAVE = '.dc-code-foot .oc-sdk-btn[data-variant=default]';
const TOOLBAR = '.dc-seltoolbar';

export const run = async (h) => {
  if (!process.env.DC_LIVE_PORT || !process.env.DC_LIVE_TOKEN) {
    console.log('qa-6a-ui-live: DC_LIVE_PORT and DC_LIVE_TOKEN are not set, skipping');
    return;
  }
  const { check, checkSoon, straight } = h;
  const tag = 'qa6aui-live';
  const p = await h.openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label: tag, query: '&live=1&session=ses_qa' });
  const text = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? null`);
  const value = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.value ?? null`);
  const disabled = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.disabled ?? null`);
  await p.waitFor('return doc.querySelectorAll(".dc-row[data-slug], .dc-card[data-slug]").length >= 1', 'the list', 30000);
  await h.thumbsReady(p);
  await p.click(`.dc-card[data-slug="${SLUG}"] .dc-card-main, .dc-row[data-slug="${SLUG}"] .dc-row-main`);
  await h.wallReady(p, 2);
  await p.settle(900);
  await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
  await p.settle(500);
  await p.click('.oc-sdk-btn', { text: 'Layers' });
  await p.waitFor(`return !!doc.querySelector('${ROWS}')`, 'the real layer rows', 20000);
  const rowAt = () => p.guest(`const row = [...doc.querySelectorAll('${ROWS}')].find((r) => r.querySelector('.dc-layer-name')?.textContent === 'p'); return row ? Number(row.dataset.at) : null`);
  const at = await rowAt();
  await p.click(`${ROWS}[data-at="${at}"] .dc-layer-label`);
  await checkSoon(() => p.guest(`return doc.querySelectorAll('${ROWS}[aria-selected="true"]').length === 1`), `${tag}: the paragraph row is selected`);
  await p.settle(500);

  // ---------------------------------------------------------------- A. Save, then Undo
  await p.click('.dc-layers-tabs [role=tab]', { text: 'Code' });
  await p.waitFor(`return !!doc.querySelector(${JSON.stringify(TEXT)}) && !doc.querySelector(${JSON.stringify(TEXT)}).closest('[hidden]')`, 'the Code text', 20000);
  const rule = await p.guest(`const o = [...doc.querySelectorAll('.dc-code-piece option')].find((n) => n.value.startsWith('rule:')); return o ? o.value : null`);
  await p.guest(`const s = doc.querySelector('.dc-code-piece'); s.value = ${JSON.stringify(rule)}; s.dispatchEvent(new Event('change', { bubbles: true })); return true`);
  await checkSoon(async () => ((await value(TEXT)) ?? '').includes('font-size'), `${tag}: the rule's text is the real file's`);
  const original = await value(TEXT);
  console.log(`  the file's rule text: ${JSON.stringify(original)}`);
  await p.type(TEXT, 'font-size: 22px;\ncolor: rgb(40, 90, 50);');
  await checkSoon(async () => !(await disabled(SAVE)), `${tag}: Save is on`);
  await p.click(SAVE);
  await p.waitFor('return !!doc.querySelector(".dc-edit-notice")', 'the Save notice', 20000);
  await checkSoon(async () => ((await value(TEXT)) ?? '').includes('22px') && !(await p.guest(`return doc.querySelector(${JSON.stringify(TEXT)}).readOnly`)), `${tag}: after Save the box holds the saved text and can be typed into`, 8000);
  // Let the quiet re-reads after a Save finish (6 x 500 ms at most), as a user who reads the result before undoing would.
  await p.settle(6000);
  console.log(`  6 s after Save the box holds ${JSON.stringify(await value(TEXT))}; note: ${JSON.stringify(straight((await text('.dc-code-note')) ?? ''))}`);
  await p.click('.dc-edit-notice .oc-sdk-btn', { text: 'Undo' });
  await checkSoon(async () => ((await text('.dc-notices .oc-sdk-banner-title')) ?? '') === 'Undone', `${tag}: Undo ends as Undone`, 10000);
  await p.settle(6000);
  const afterUndo = await value(TEXT);
  console.log(`  after Undo the box holds ${JSON.stringify(afterUndo)}; read only: ${await p.guest(`return doc.querySelector(${JSON.stringify(TEXT)}).readOnly`)}; Save off: ${await disabled(SAVE)}; note: ${JSON.stringify(straight((await text('.dc-code-note')) ?? ''))}`);
  await p.shot(`${tag}-A-after-undo`);
  check(afterUndo === original, `${tag}: A. after Undo the Code box shows the file's text again (the box holds ${JSON.stringify(afterUndo)}, the file holds ${JSON.stringify(original)})`);

  // ---------------------------------------------------------------- A2. the agent rewrites the stylesheet while the panel is open, nothing typed
  if (process.env.DC_LIVE_ROOT) {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(`${process.env.DC_LIVE_ROOT}/${SLUG}/css/site.css`, '/* site */\n.lead {\n  font-size: 30px;\n  color: rgb(1, 2, 3);\n}\n');
    await p.settle(8000);
    const afterAgent = await value(TEXT);
    console.log(`  after the agent rewrote css/site.css the box holds ${JSON.stringify(afterAgent)}; read only: ${await p.guest(`return doc.querySelector(${JSON.stringify(TEXT)}).readOnly`)}; Save off: ${await disabled(SAVE)}; note: ${JSON.stringify(straight((await text('.dc-code-note')) ?? ''))}`);
    await p.shot(`${tag}-A2-after-agent-write`);
    check((afterAgent ?? '').includes('30px'), `${tag}: A2. after the agent rewrote the stylesheet the Code box shows the file's text (the box holds ${JSON.stringify(afterAgent)})`);
  }

  // ---------------------------------------------------------------- B. a locked part and Edit text
  await p.settle(2500);
  await p.click('.dc-layers-tabs [role=tab]', { text: 'Layers' });
  await p.settle(400);
  const at2 = await rowAt();
  await p.click(`${ROWS}[data-at="${at2}"] .dc-layer-toggle[data-kind="lock"]`);
  await checkSoon(async () => (await p.guest(`return doc.querySelector('${ROWS}[data-at="${at2}"]')?.dataset.locked`)) === 'true', `${tag}: the row is locked (a real layout edit)`, 10000);
  await p.settle(800);
  await p.click(`${ROWS}[data-at="${at2}"] .dc-layer-label`);
  await checkSoon(() => p.guest('return [...doc.querySelectorAll(".dc-selected")].some((n) => !n.hidden && n.getClientRects().length > 0)'), `${tag}: the locked part is ringed on the board`);
  await p.settle(600);
  const ring = await p.guest('const n = [...doc.querySelectorAll(".dc-selected")].find((one) => !one.hidden && one.getClientRects().length > 0); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }');
  // The left end of the ring: the agent's build chip can sit over its middle.
  if (ring) await p.clickAt(ring.x + 12, ring.y + ring.h / 2);
  await p.waitFor(`return !!doc.querySelector('${TOOLBAR} [data-action=edit]')`, 'the selection toolbar', 15000);
  await p.settle(2000);
  const editOff = await p.guest(`const b = doc.querySelector('${TOOLBAR} [data-action=edit]'); return b.disabled || b.getAttribute('aria-disabled') === 'true'`);
  console.log(`  locked part: Edit text is ${editOff ? 'off' : 'ON'}`);
  let wrote = false;
  if (!editOff) {
    await p.click(`${TOOLBAR} [data-action=edit]`);
    const opened = await p.waitFor('return !!doc.querySelector(".dc-editor")', 'the text editor', 6000).then(() => true, () => false);
    console.log(`  locked part: the text editor ${opened ? 'opened' : 'did not open'}`);
    if (opened) {
      const field = '.dc-editor textarea, .dc-editor [contenteditable="true"], .dc-editor [contenteditable="plaintext-only"], .dc-editor input';
      await p.type(field, 'QA wrote on a locked part');
      await p.key('Enter', { focus: field });
      wrote = await p.waitFor('return /Text/.test(doc.querySelector(".dc-edit-notice .oc-sdk-banner-title")?.textContent ?? "")', 'a text edit notice', 8000).then(() => true, () => false);
      console.log(`  locked part: notice ${JSON.stringify(await text('.dc-edit-notice .oc-sdk-banner-title'))}`);
      await p.shot(`${tag}-B-locked-edit-text`);
    }
  }
  check(!wrote, `${tag}: B. a locked part refuses Edit text (the words of a locked part were changed on disk)`);
  await p.close();
};
