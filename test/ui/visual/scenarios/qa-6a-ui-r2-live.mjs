// QA round 2 of WP-C5b UI (PR 6a), on the REAL built service through live-run.mjs (it skips itself otherwise):
//   R1. A draft in the Code box survives the agent rewriting an UNRELATED rule of the same stylesheet.
//   R2. A draft in the Code box when the agent rewrites THAT rule: what the panel says, and what Save writes (printed).
//   R3. Two rules of one selector; the agent adds a third above while a draft is typed for the second: Save writes nothing (round 3).
//   R4. Edit text open on a part that is then locked from outside (layout.json): Save refuses and keeps the words.
// Run: node test/ui/visual/live-run.mjs '^qa-6a-ui-r2-live$' --out <scratch>
import { readFile, writeFile, readdir } from 'node:fs/promises';

const SLUG = 'live-coffee';
const ROWS = '.dc-layers .dc-layer';
const TEXT = '.dc-code-text';
const SAVE = '.dc-code-foot .oc-sdk-btn[data-variant=default]';
const TOOLBAR = '.dc-seltoolbar';

export const run = async (h) => {
  if (!process.env.DC_LIVE_PORT || !process.env.DC_LIVE_TOKEN || !process.env.DC_LIVE_ROOT) {
    console.log('qa-6a-ui-r2-live: DC_LIVE_PORT, DC_LIVE_TOKEN and DC_LIVE_ROOT are not set, skipping');
    return;
  }
  const { check, checkSoon, straight } = h;
  const tag = 'qa6ar2-live';
  const dir = `${process.env.DC_LIVE_ROOT}/${SLUG}`;
  const css = `${dir}/css/site.css`;
  const p = await h.openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label: tag, query: '&live=1&session=ses_qa2' });
  const text = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? null`);
  const value = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.value ?? null`);
  const disabled = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.disabled ?? null`);
  const state = async () => `box ${JSON.stringify(await value(TEXT))}; read only: ${await p.guest(`return doc.querySelector(${JSON.stringify(TEXT)})?.readOnly`)}; Save off: ${await disabled(SAVE)}; note: ${JSON.stringify(straight((await text('.dc-code-note')) ?? ''))}; buttons: ${await p.guest(`return [...doc.querySelectorAll('.dc-code-foot button, .dc-code-note button')].filter((b) => !b.hidden && b.getClientRects().length).map((b) => b.textContent.trim()).join(',')`)}`;
  const options = () => p.guest(`return [...doc.querySelectorAll('.dc-code-piece option')].map((o) => o.value).join('  ')`);
  const pickPiece = async (id) => p.guest(`const s = doc.querySelector('.dc-code-piece'); s.value = ${JSON.stringify(id)}; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value`);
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
  await p.click('.dc-layers-tabs [role=tab]', { text: 'Code' });
  await p.waitFor(`return !!doc.querySelector(${JSON.stringify(TEXT)}) && !doc.querySelector(${JSON.stringify(TEXT)}).closest('[hidden]')`, 'the Code text', 20000);
  console.log(`  pieces: ${await options()}`);
  const rule = await p.guest(`const o = [...doc.querySelectorAll('.dc-code-piece option')].find((n) => n.value.startsWith('rule:')); return o ? o.value : null`);
  await pickPiece(rule);
  await checkSoon(async () => ((await value(TEXT)) ?? '').includes('font-size'), `${tag}: the rule's text is the real file's`);

  // ---------------------------------------------------------------- R1. a draft, and the agent rewrites an unrelated rule
  await p.type(TEXT, 'font-size: 18px;');
  await p.settle(400);
  await writeFile(css, '/* site */\n.lead {\n  font-size: 16px;\n}\nh1 {\n  margin: 0;\n}\n');
  await p.settle(7000);
  console.log(`  R1 after an unrelated rule was added: ${await state()}`);
  check((await value(TEXT)) === 'font-size: 18px;' && !(await p.guest(`return doc.querySelector(${JSON.stringify(TEXT)}).readOnly`)), `${tag}: R1. the typed draft is kept and can still be typed into after the agent changed another rule`);
  check(!(await disabled(SAVE)), `${tag}: R1. and Save is still on`);

  // ---------------------------------------------------------------- R2. a draft, and the agent rewrites THAT rule
  await writeFile(css, '/* site */\n.lead {\n  font-size: 40px;\n  letter-spacing: 1px;\n}\nh1 {\n  margin: 0;\n}\n');
  await p.settle(7000);
  console.log(`  R2 after the agent rewrote the rule under the draft: ${await state()}`);
  await p.shot(`${tag}-R2-draft-and-agent-rewrite`);
  check((await value(TEXT)) === 'font-size: 18px;', `${tag}: R2. the draft is kept when the agent rewrites the rule it is for`);
  check(straight((await text('.dc-code-note')) ?? '').startsWith('This file changed'), `${tag}: R2. the panel says the file changed`);
  if (!(await disabled(SAVE))) {
    await p.click(SAVE);
    await p.settle(5000);
    console.log(`  R2 after Save: ${await state()}; notice: ${JSON.stringify(await text('.dc-edit-notice .oc-sdk-banner-title'))}`);
  }
  console.log(`  R2 the file now:\n${await readFile(css, 'utf8')}`);
  check((await readFile(css, 'utf8')).includes('letter-spacing: 1px'), `${tag}: R2. Save did not write over the agent's new declarations`);

  // ---------------------------------------------------------------- R3. two rules of one selector; the agent adds a third above
  await p.settle(3000);
  await writeFile(css, '/* site */\n.lead {\n  font-size: 16px;\n}\n@media (min-width: 1px) {\n  .lead {\n    color: rgb(200, 0, 0);\n  }\n}\n');
  await p.settle(8000);
  // Round 3: the R1/R2 draft's rule now has a second rule of its selector, so the draft can't be proven and is stale: Reload and
  // try again gives it back in Your text, and the panel takes the new file.
  const reloaded = await p.guest(`const b = [...doc.querySelectorAll('.dc-code-foot button')].find((n) => !n.hidden && n.getClientRects().length && n.textContent.trim() === 'Reload and try again'); if (b) b.click(); return !!b`);
  if (reloaded) await p.settle(6000);
  console.log(`  R3 pieces: ${await options()}`);
  const second = await p.guest(`const o = [...doc.querySelectorAll('.dc-code-piece option')].filter((n) => n.value.startsWith('rule:css/site.css|.lead|')); return o.length === 2 ? o.map((n) => n.value) : null`);
  check(second !== null, `${tag}: R3. two rules of the selector .lead are offered`);
  if (second !== null) {
    let mine = null;
    for (const id of second) {
      await pickPiece(id);
      await p.settle(500);
      if (((await value(TEXT)) ?? '').includes('200')) mine = id;
    }
    await pickPiece(mine);
    await p.settle(500);
    console.log(`  R3 the colour rule is ${mine}: ${await state()}`);
    await p.type(TEXT, 'color: rgb(0, 0, 200);');
    await p.settle(400);
    await writeFile(css, '/* site */\n.lead {\n  margin: 0;\n}\n.lead {\n  font-size: 16px;\n}\n@media (min-width: 1px) {\n  .lead {\n    color: rgb(200, 0, 0);\n  }\n}\n');
    await p.settle(8000);
    console.log(`  R3 after the agent added a .lead rule above: pieces ${await options()}; active ${await p.guest(`return doc.querySelector('.dc-code-piece').value`)}; ${await state()}; inside: ${JSON.stringify(await text('.dc-code-context'))}`);
    await p.shot(`${tag}-R3-same-selector`);
    if (!(await disabled(SAVE))) {
      await p.click(SAVE);
      await p.settle(5000);
    }
    const now = await readFile(css, 'utf8');
    console.log(`  R3 the file after Save:\n${now}`);
    const wrong = now.includes('font-size: 16px') === false && now.includes('200, 0, 0');
    // Round 3 changed this: a rule of the selector added above can't be proven to leave the draft's rule as it was, so the draft
    // is stale (Save off) and nothing is written; Reload and try again would give it back in Your text (qa-6a-ui-r3-live R6).
    check(!wrong && !now.includes('rgb(0, 0, 200)') && now.includes('font-size: 16px') && now.includes('margin: 0'), `${tag}: R3. nothing of the draft was written into any rule, and the agent's rules are untouched`);
    console.log(`  R3 RESULT: ${wrong ? 'the draft typed for the colour rule was written into the FONT-SIZE rule (font-size is gone, the colour rule is untouched)' : 'the draft went into the colour rule, or nothing was written'}`);
  }

  // ---------------------------------------------------------------- R4. Edit text open, then the part is locked from outside
  await p.settle(2000);
  await p.click('.dc-layers-tabs [role=tab]', { text: 'Layers' });
  await p.settle(600);
  const at2 = await rowAt();
  const lockButton = `${ROWS}[data-at="${at2}"] .dc-layer-toggle[data-kind="lock"]`;
  await p.click(lockButton);
  await checkSoon(async () => (await p.guest(`return doc.querySelector('${ROWS}[data-at="${at2}"]')?.dataset.locked`)) === 'true', `${tag}: the row is locked`, 10000);
  await p.settle(1200);
  const files = await readdir(dir);
  console.log(`  R4 files of the design: ${files.join(', ')}`);
  const lockedLayout = await readFile(`${dir}/layout.json`, 'utf8').catch(() => null);
  check(lockedLayout !== null && lockedLayout.includes('elements'), `${tag}: R4. the lock is in layout.json`);
  await p.click(lockButton);
  await checkSoon(async () => (await p.guest(`return doc.querySelector('${ROWS}[data-at="${at2}"]')?.dataset.locked`)) === 'false', `${tag}: unlocked again`, 10000);
  await p.settle(1200);
  await p.click(`${ROWS}[data-at="${at2}"] .dc-layer-label`);
  await p.settle(800);
  const ring = await p.guest('const n = [...doc.querySelectorAll(".dc-selected")].find((one) => !one.hidden && one.getClientRects().length > 0); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }');
  if (ring) await p.clickAt(ring.x + 12, ring.y + ring.h / 2);
  await p.waitFor(`return !!doc.querySelector('${TOOLBAR} [data-action=edit]')`, 'the selection toolbar', 15000);
  await p.settle(1500);
  await p.click(`${TOOLBAR} [data-action=edit]`);
  const opened = await p.waitFor('return !!doc.querySelector(".dc-editor")', 'the text editor', 8000).then(() => true, () => false);
  check(opened, `${tag}: R4. an unlocked part opens the text editor`);
  if (opened && lockedLayout !== null) {
    const field = '.dc-editor textarea, .dc-editor [contenteditable="true"], .dc-editor [contenteditable="plaintext-only"], .dc-editor input';
    await p.type(field, 'QA typed, then it was locked');
    const html0 = await readFile(`${dir}/screens/home.html`, 'utf8');
    await writeFile(`${dir}/layout.json`, lockedLayout);
    await p.settle(5000);
    await p.key('Enter', { focus: field });
    await p.settle(4000);
    const html1 = await readFile(`${dir}/screens/home.html`, 'utf8');
    const says = straight((await text('.dc-editor')) ?? '');
    console.log(`  R4 the editor after Enter on a part locked meanwhile: open ${await p.guest('return !!doc.querySelector(".dc-editor")')}; says ${JSON.stringify(says.slice(0, 300))}; value ${JSON.stringify(await value(field))}`);
    await p.shot(`${tag}-R4-locked-while-editing`);
    check(html0 === html1, `${tag}: R4. nothing was written to the screen of a part locked while its editor was open`);
    check(/Unlock it to change it\. Your text is still here\./.test(says), `${tag}: R4. the editor says the part is locked and that the words are kept`);
  }
  await p.close();
};
