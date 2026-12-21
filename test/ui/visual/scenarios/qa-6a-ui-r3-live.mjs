// QA round 3 of WP-C5b UI (PR 6a), on the REAL built service through live-run.mjs (it skips itself otherwise): where a Code
// draft ends up when the agent rewrites the stylesheet under it. Each case starts from a fresh file and a fresh draft.
//   R5.  the agent duplicates the exact text of the draft's rule: nothing is written into either copy by a guess.
//   R6.  the agent adds a rule of the selector above AND rewrites the draft's rule; Reload and try again; Save: which rule is written.
//   R7.  the agent deletes the rule above the draft's rule: the draft follows its rule.
//   R8.  the agent changes the selector of the draft's rule: stale, the draft is kept until Reload.
//   R9.  the agent rewrites the rule, then puts the old file back: Save lands in the right rule.
//   R10. Revert while the stale sentence shows: what the box then shows.
//   R11. the agent removes the draft's rule: Reload and try again, and where the typed text went.
// Run: node test/ui/visual/live-run.mjs '^qa-6a-ui-r3-live$' --out <scratch>
import { readFile, writeFile } from 'node:fs/promises';

const SLUG = 'live-coffee';
const ROWS = '.dc-layers .dc-layer';
const TEXT = '.dc-code-text';
const SAVE = '.dc-code-foot .oc-sdk-btn[data-variant=default]';
const BUTTONS = '.dc-code-foot button, .dc-code-note button';

const TWO = '/* site */\n.lead {\n  font-size: 16px;\n}\n@media (min-width: 1px) {\n  .lead {\n    color: rgb(200, 0, 0);\n  }\n}\n';

export const run = async (h) => {
  if (!process.env.DC_LIVE_PORT || !process.env.DC_LIVE_TOKEN || !process.env.DC_LIVE_ROOT) {
    console.log('qa-6a-ui-r3-live: DC_LIVE_PORT, DC_LIVE_TOKEN and DC_LIVE_ROOT are not set, skipping');
    return;
  }
  const { check, checkSoon, straight } = h;
  const tag = 'qa6ar3-live';
  const css = `${process.env.DC_LIVE_ROOT}/${SLUG}/css/site.css`;
  const p = await h.openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label: tag, query: '&live=1&session=ses_qa3' });
  const text = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? null`);
  const value = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.value ?? null`);
  const disabled = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.disabled ?? null`);
  const buttons = () => p.guest(`return [...doc.querySelectorAll(${JSON.stringify(BUTTONS)})].filter((b) => !b.hidden && b.getClientRects().length && !b.disabled).map((b) => b.textContent.trim())`);
  const note = async () => straight((await text('.dc-code-note')) ?? '');
  const active = () => p.guest(`return doc.querySelector('.dc-code-piece')?.value ?? null`);
  const options = () => p.guest(`return [...doc.querySelectorAll('.dc-code-piece option')].map((o) => o.value)`);
  const state = async () => `active ${await active()}; box ${JSON.stringify(await value(TEXT))}; read only: ${await p.guest(`return doc.querySelector(${JSON.stringify(TEXT)})?.readOnly`)}; Save off: ${await disabled(SAVE)}; note: ${JSON.stringify(await note())}; buttons: ${(await buttons()).join(',')}; pieces: ${(await options()).join('  ')}`;
  const pickPiece = async (id) => p.guest(`const s = doc.querySelector('.dc-code-piece'); s.value = ${JSON.stringify(id)}; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value`);
  const press = async (label) => {
    if (!(await buttons()).includes(label)) return false;
    await p.guest(`const b = [...doc.querySelectorAll(${JSON.stringify(BUTTONS)})].find((n) => !n.hidden && n.getClientRects().length && !n.disabled && n.textContent.trim() === ${JSON.stringify(label)}); b.click(); return true`);
    await p.settle(600);
    return true;
  };
  const agent = async (body, wait = 7000) => {
    await writeFile(css, body);
    await p.settle(wait);
  };
  /** A fresh file and no draft anywhere; then the piece whose text has `has` is chosen. */
  const fresh = async (body, has) => {
    await agent(body, 7000);
    await press('Reload and try again');
    await p.settle(2500);
    for (const id of await options()) {
      await pickPiece(id);
      await p.settle(300);
      await press('Revert');
    }
    await p.settle(500);
    let mine = null;
    for (const id of await options()) {
      await pickPiece(id);
      await p.settle(400);
      if (((await value(TEXT)) ?? '').includes(has)) mine = id;
    }
    if (mine !== null) await pickPiece(mine);
    await p.settle(400);
    return mine;
  };
  const file = () => readFile(css, 'utf8');
  const only = (process.env.QA_ONLY ?? '').split(',').filter(Boolean);
  const on = (name) => only.length === 0 || only.includes(name);

  await p.waitFor('return doc.querySelectorAll(".dc-row[data-slug], .dc-card[data-slug]").length >= 1', 'the list', 30000);
  await h.thumbsReady(p);
  await p.click(`.dc-card[data-slug="${SLUG}"] .dc-card-main, .dc-row[data-slug="${SLUG}"] .dc-row-main`);
  await h.wallReady(p, 2);
  await p.settle(900);
  await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
  await p.settle(500);
  await p.click('.oc-sdk-btn', { text: 'Layers' });
  await p.waitFor(`return !!doc.querySelector('${ROWS}')`, 'the real layer rows', 20000);
  const at = await p.guest(`const row = [...doc.querySelectorAll('${ROWS}')].find((r) => r.querySelector('.dc-layer-name')?.textContent === 'p'); return row ? Number(row.dataset.at) : null`);
  await p.click(`${ROWS}[data-at="${at}"] .dc-layer-label`);
  await checkSoon(() => p.guest(`return doc.querySelectorAll('${ROWS}[aria-selected="true"]').length === 1`), `${tag}: the paragraph row is selected`);
  await p.settle(500);
  await p.click('.dc-layers-tabs [role=tab]', { text: 'Code' });
  await p.waitFor(`return !!doc.querySelector(${JSON.stringify(TEXT)}) && !doc.querySelector(${JSON.stringify(TEXT)}).closest('[hidden]')`, 'the Code text', 20000);

  // ---------------------------------------------------------------- R5. the agent duplicates the draft's rule, text and all
  if (on('R5')) {
    const mine = await fresh(TWO, '200');
    console.log(`  R5 start: ${await state()}`);
    await p.type(TEXT, 'color: rgb(0, 0, 200);');
    await p.settle(400);
    await agent('/* site */\n.lead {\n  font-size: 16px;\n}\n@media (min-width: 1px) {\n  .lead {\n    color: rgb(200, 0, 0);\n  }\n}\n@media (min-width: 2px) {\n  .lead {\n    color: rgb(200, 0, 0);\n  }\n}\n');
    console.log(`  R5 after the agent duplicated the colour rule (${mine}): ${await state()}`);
    await p.shot(`${tag}-R5-duplicate`);
    const kept = (await value(TEXT)) === 'color: rgb(0, 0, 200);';
    if (!(await disabled(SAVE))) {
      await p.click(SAVE);
      await p.settle(5000);
    }
    const now = await file();
    console.log(`  R5 after Save: ${await state()}\n  R5 file:\n${now}`);
    check(!now.includes('rgb(0, 0, 200)'), `${tag}: R5. with two identical rules nothing was written by a guess`);
    check(now.includes('font-size: 16px'), `${tag}: R5. the font-size rule is untouched`);
    console.log(`  R5 the draft is ${kept ? 'still in the box' : 'NOT in the box any more'}`);
  }

  // ---------------------------------------------------------------- R6. a rule added above AND the draft's rule rewritten; Reload and try again; Save
  if (on('R6')) {
    const mine = await fresh(TWO, '200');
    await p.type(TEXT, 'color: rgb(0, 0, 200);');
    await p.settle(400);
    await agent('/* site */\n.lead {\n  margin: 0;\n}\n.lead {\n  font-size: 16px;\n}\n@media (min-width: 1px) {\n  .lead {\n    color: rgb(9, 9, 9);\n  }\n}\n');
    console.log(`  R6 after the agent added a rule above and rewrote the colour rule (${mine}): ${await state()}`);
    check((await note()).startsWith('This file changed'), `${tag}: R6. the panel says the file changed`);
    const reloaded = await press('Reload and try again');
    await p.settle(4000);
    console.log(`  R6 after Reload and try again (${reloaded}): ${await state()}; inside: ${JSON.stringify(await text('.dc-code-context'))}`);
    await p.shot(`${tag}-R6-reload`);
    if (!(await disabled(SAVE))) {
      await p.click(SAVE);
      await p.settle(5000);
    }
    const now = await file();
    console.log(`  R6 after Save: ${await state()}\n  R6 file:\n${now}`);
    check(now.includes('font-size: 16px') && now.includes('margin: 0'), `${tag}: R6. after Reload and try again, Save did not write the colour draft into ANOTHER rule (font-size ${now.includes('font-size: 16px') ? 'kept' : 'GONE'}, margin ${now.includes('margin: 0') ? 'kept' : 'GONE'})`);
  }

  // ---------------------------------------------------------------- R7. the rule above is deleted: the draft follows
  if (on('R7')) {
    await fresh(TWO, '200');
    await p.type(TEXT, 'color: rgb(0, 0, 200);');
    await p.settle(400);
    await agent('/* site */\n@media (min-width: 1px) {\n  .lead {\n    color: rgb(200, 0, 0);\n  }\n}\nh1 {\n  margin: 0;\n}\n');
    console.log(`  R7 after the agent deleted the rule above: ${await state()}`);
    await p.settle(8000);
    console.log(`  R7 eight seconds later: ${await state()}`);
    check((await value(TEXT)) === 'color: rgb(0, 0, 200);', `${tag}: R7. the draft is kept`);
    if (!(await disabled(SAVE))) {
      await p.click(SAVE);
      await p.settle(5000);
    }
    const now = await file();
    console.log(`  R7 after Save: ${await state()}`);
    console.log(`  R7 file:\n${now}`);
    let later = now;
    for (let round = 0; round < 3 && !later.includes('rgb(0, 0, 200)'); round += 1) {
      const pressed = await press('Reload and try again');
      await p.settle(6000);
      console.log(`  R7 Reload and try again, round ${round} (${pressed}): ${await state()}`);
      if (!(await disabled(SAVE))) { await p.click(SAVE); await p.settle(5000); }
      later = await file();
      console.log(`  R7 after that Save: ${await state()}`);
    }
    await p.shot(`${tag}-R7-after-reloads`);
    check(later.includes('rgb(0, 0, 200)') && !later.includes('200, 0, 0') && later.includes('margin: 0'), `${tag}: R7. the draft reached the colour rule (at once, or after Reload and try again)`);
  }

  // ---------------------------------------------------------------- R8. the selector of the draft's rule changes
  if (on('R8')) {
    await fresh(TWO, '200');
    await p.type(TEXT, 'color: rgb(0, 0, 200);');
    await p.settle(400);
    await agent('/* site */\n.lead {\n  font-size: 16px;\n}\n@media (min-width: 1px) {\n  p.lead {\n    color: rgb(200, 0, 0);\n  }\n}\n');
    console.log(`  R8 after the agent changed the selector to p.lead: ${await state()}`);
    check((await value(TEXT)) === 'color: rgb(0, 0, 200);', `${tag}: R8. the draft is kept`);
    check((await note()).startsWith('This file changed'), `${tag}: R8. the panel says the file changed`);
    if (!(await disabled(SAVE))) {
      await p.click(SAVE);
      await p.settle(5000);
    }
    const now = await file();
    check(now.includes('font-size: 16px') && now.includes('200, 0, 0') && !now.includes('0, 0, 200'), `${tag}: R8. Save wrote nothing`);
    await press('Reload and try again');
    await p.settle(4000);
    console.log(`  R8 after Reload and try again: ${await state()}`);
    if (!(await disabled(SAVE))) {
      await p.click(SAVE);
      await p.settle(5000);
    }
    const later = await file();
    console.log(`  R8 file after Reload and Save:\n${later}`);
    check(later.includes('font-size: 16px'), `${tag}: R8. after Reload, Save did not put the colour draft into the font-size rule`);
  }

  // ---------------------------------------------------------------- R9. the agent rewrites, then puts the old file back
  if (on('R9')) {
    await fresh(TWO, '200');
    await p.type(TEXT, 'color: rgb(0, 0, 200);');
    await p.settle(400);
    await agent('/* site */\n.lead {\n  font-size: 16px;\n}\n@media (min-width: 1px) {\n  .lead {\n    color: rgb(1, 1, 1);\n  }\n}\n');
    console.log(`  R9 after the rewrite: ${await state()}`);
    await agent(TWO);
    console.log(`  R9 after the agent put the old file back: ${await state()}`);
    if (!(await disabled(SAVE))) {
      await p.click(SAVE);
      await p.settle(5000);
    }
    const now = await file();
    console.log(`  R9 after Save: ${await state()}\n  R9 file:\n${now}`);
    check(now.includes('font-size: 16px') && now.includes('rgb(0, 0, 200)'), `${tag}: R9. the file is as it was, so Save wrote the draft into the colour rule`);
    check(!(await note()).startsWith('This file changed'), `${tag}: R9. and the file-changed sentence is gone after the Save`);
  }

  // ---------------------------------------------------------------- R10. Revert while the stale sentence shows
  if (on('R10')) {
    await fresh(TWO, '200');
    await p.type(TEXT, 'color: rgb(0, 0, 200);');
    await p.settle(400);
    await agent('/* site */\n.lead {\n  font-size: 16px;\n}\n@media (min-width: 1px) {\n  .lead {\n    color: rgb(1, 1, 1);\n  }\n}\n');
    await press('Revert');
    await p.settle(3000);
    console.log(`  R10 after Revert under the stale sentence: ${await state()}`);
    const shown = await value(TEXT);
    await p.type(TEXT, 'color: rgb(0, 0, 200);');
    await p.settle(400);
    if (!(await disabled(SAVE))) { await p.click(SAVE); await p.settle(5000); }
    console.log(`  R10 then typed and Save: ${await state()}\n  R10 file:\n${await file()}`);
    check((await file()).includes('1, 1, 1'), `${tag}: R10. a Save from the out of date box wrote nothing over the agent's rule`);
    check((shown ?? '').includes('1, 1, 1'), `${tag}: R10. after Revert the box shows the rule as the file has it now (it showed ${JSON.stringify(shown)})`);
  }

  // ---------------------------------------------------------------- R11. the draft's rule is removed; Reload and try again
  if (on('R11')) {
    await fresh(TWO, '200');
    await p.type(TEXT, 'color: rgb(0, 0, 200);');
    await p.settle(400);
    await agent('/* site */\n.lead {\n  font-size: 16px;\n}\n');
    console.log(`  R11 after the agent removed the colour rule: ${await state()}`);
    check((await value(TEXT)) === 'color: rgb(0, 0, 200);', `${tag}: R11. the draft is kept while the sentence shows`);
    await press('Reload and try again');
    await p.settle(4000);
    console.log(`  R11 after Reload and try again: ${await state()}`);
    const all = [];
    for (const id of await options()) {
      await pickPiece(id);
      await p.settle(300);
      all.push(`${id}=${JSON.stringify(await value(TEXT))}`);
    }
    console.log(`  R11 boxes: ${all.join(' | ')}`);
    if (!(await disabled(SAVE))) {
      await p.click(SAVE);
      await p.settle(5000);
    }
    const now = await file();
    check(now.includes('font-size: 16px') && !now.includes('0, 0, 200'), `${tag}: R11. nothing of the draft was written into the rule that is left`);
  }
  // ---------------------------------------------------------------- R12. the draft's rule (the FIRST of two) is removed; Reload and try again; Save
  if (on('R12')) {
    await fresh(TWO, 'font-size');
    console.log(`  R12 start: ${await state()}`);
    await p.type(TEXT, 'font-size: 99px;');
    await p.settle(400);
    await agent('/* site */\n@media (min-width: 1px) {\n  .lead {\n    color: rgb(200, 0, 0);\n  }\n}\n');
    console.log(`  R12 after the agent removed the font-size rule: ${await state()}`);
    await press('Reload and try again');
    await p.settle(4000);
    console.log(`  R12 after Reload and try again: ${await state()}; inside: ${JSON.stringify(await text('.dc-code-context'))}`);
    await p.shot(`${tag}-R12-reload`);
    if (!(await disabled(SAVE))) { await p.click(SAVE); await p.settle(5000); }
    const now = await file();
    console.log(`  R12 file:\n${now}`);
    check(now.includes('200, 0, 0') && !now.includes('99px'), `${tag}: R12. the font-size draft was not written into the colour rule that is left`);
  }
  // ---------------------------------------------------------------- R7a/R7b. diagnostics for R7: no h1 rule; no draft
  if (on('R7a')) {
    await fresh(TWO, '200');
    await p.type(TEXT, 'color: rgb(0, 0, 200);');
    await p.settle(400);
    await agent('/* site */\n@media (min-width: 1px) {\n  .lead {\n    color: rgb(200, 0, 0);\n  }\n}\n', 9000);
    console.log(`  R7a draft, rule above deleted, nothing else: ${await state()}`);
    if (!(await disabled(SAVE))) { await p.click(SAVE); await p.settle(5000); }
    console.log(`  R7a after Save: ${await state()}\n${await file()}`);
  }
  if (on('R7b')) {
    await fresh(TWO, '200');
    await agent('/* site */\n@media (min-width: 1px) {\n  .lead {\n    color: rgb(200, 0, 0);\n  }\n}\n', 9000);
    console.log(`  R7b NO draft, rule above deleted: ${await state()}`);
  }
  await p.close();
};
