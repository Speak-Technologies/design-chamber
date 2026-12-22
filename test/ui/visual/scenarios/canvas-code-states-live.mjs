// The Code panel's out-of-date states on the REAL service (through live-run.mjs; it skips itself otherwise), photographed at the
// rail's 320 px and the full-screen page, dark and light: "This file changed" with the draft kept and Save off, the typed text given
// back in Your text after Reload and try again, the box after Revert under the sentence, and "The design didn't answer" with the
// draft kept (when the agent's write moves the part from under the point that was pressed).
// Run: node test/ui/visual/live-run.mjs '^canvas-code-states-live$' --out <scratch>   (DC_STATES_ONLY=<tag regex> limits the variants)
import { writeFile } from 'node:fs/promises';

const SLUG = 'live-coffee';
const ROWS = '.dc-layers .dc-layer';
const TEXT = '.dc-code-text';
const SAVE = '.dc-code-foot .oc-sdk-btn[data-variant=default]';
const BUTTONS = '.dc-code-foot button, .dc-code-note button, .dc-code-left button';
const TWO = '/* site */\n.lead {\n  font-size: 16px;\n}\n@media (min-width: 1px) {\n  .lead {\n    color: rgb(200, 0, 0);\n  }\n}\n';
const VARIANTS = [
  ['page', 1400, 'dark'],
  ['page', 1400, 'light'],
  ['rail', 320, 'dark'],
  ['rail', 320, 'light'],
];

export const run = async (h) => {
  if (!process.env.DC_LIVE_PORT || !process.env.DC_LIVE_TOKEN || !process.env.DC_LIVE_ROOT) {
    console.log('canvas-code-states-live: DC_LIVE_PORT, DC_LIVE_TOKEN and DC_LIVE_ROOT are not set, skipping');
    return;
  }
  const { check, straight } = h;
  const css = `${process.env.DC_LIVE_ROOT}/${SLUG}/css/site.css`;
  const only = process.env.DC_STATES_ONLY ? new RegExp(process.env.DC_STATES_ONLY) : null;
  for (const [kind, width, theme] of VARIANTS) {
    const rail = kind === 'rail';
    const tag = `codestates-${kind}-${width}-${theme}`;
    if (only && !only.test(tag)) continue;
    await writeFile(css, TWO);
    const p = await h.openPage({ width, height: rail ? 780 : 900, surface: rail ? 'panel' : 'page', theme, label: tag, query: '&live=1&session=ses_states' });
    const value = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.value ?? null`);
    const note = async () => straight((await p.guest(`return doc.querySelector('.dc-code-note')?.textContent?.trim() ?? ''`)) ?? '');
    const left = () => p.guest(`const n = doc.querySelector('.dc-code-left-text'); return n && !n.closest('[hidden]') && n.getClientRects().length > 0 ? n.value : null`);
    const buttons = () => p.guest(`return [...doc.querySelectorAll(${JSON.stringify(BUTTONS)})].filter((b) => !b.hidden && b.getClientRects().length && !b.disabled).map((b) => b.textContent.trim())`);
    const press = async (label) => {
      if (!(await buttons()).includes(label)) return false;
      await p.guest(`const b = [...doc.querySelectorAll(${JSON.stringify(BUTTONS)})].find((n) => !n.hidden && n.getClientRects().length && !n.disabled && n.textContent.trim() === ${JSON.stringify(label)}); b.click(); return true`);
      await p.settle(600);
      return true;
    };
    const options = () => p.guest(`return [...doc.querySelectorAll('.dc-code-piece option')].map((o) => o.value)`);
    const pickPiece = (id) => p.guest(`const s = doc.querySelector('.dc-code-piece'); s.value = ${JSON.stringify(id)}; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value`);
    const agent = async (body) => {
      await writeFile(css, body);
      await p.settle(7000);
    };
    const overflow = () => p.guest(`const c = doc.querySelector('.dc-code'); const r = c.getBoundingClientRect(); return [...c.querySelectorAll('p, button, textarea')].filter((n) => n.getClientRects().length && !n.closest('[hidden]')).some((n) => { const b = n.getBoundingClientRect(); return b.right > r.right + 0.5 || b.left < r.left - 0.5; })`);
    const pickParagraph = async () => {
      await p.click('.dc-layers-tabs [role=tab]', { text: 'Layers' });
      await p.waitFor(`return !!doc.querySelector('${ROWS}')`, 'the layer rows', 20000);
      const at = await p.guest(`const row = [...doc.querySelectorAll('${ROWS}')].find((r) => r.querySelector('.dc-layer-name')?.textContent === 'p'); return row ? Number(row.dataset.at) : null`);
      await p.click(`${ROWS}[data-at="${at}"] .dc-layer-label`);
      await p.settle(1500);
      await p.click('.dc-layers-tabs [role=tab]', { text: 'Code' });
      await p.waitFor(`return !!doc.querySelector(${JSON.stringify(TEXT)}) && !doc.querySelector(${JSON.stringify(TEXT)}).closest('[hidden]')`, 'the Code text', 20000);
      await p.settle(1500);
    };
    const colourDraft = async () => {
      for (const id of await options()) {
        await pickPiece(id);
        await p.settle(300);
        if (((await value(TEXT)) ?? '').includes('200, 0, 0')) break;
      }
      await p.type(TEXT, 'color: rgb(0, 0, 200);');
      await p.settle(500);
    };

    await p.waitFor('return doc.querySelectorAll(".dc-row[data-slug], .dc-card[data-slug]").length >= 1', 'the list', 30000);
    await h.thumbsReady(p);
    await p.click(`.dc-card[data-slug="${SLUG}"] .dc-card-main, .dc-row[data-slug="${SLUG}"] .dc-row-main`);
    await h.wallReady(p, rail ? 1 : 2);
    await p.settle(900);
    if (!rail) await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
    await p.settle(500);
    await p.click('.oc-sdk-btn', { text: 'Layers' });
    await pickParagraph();

    // 1. the agent rewrites the rule under the draft: the sentence, the draft kept, Save off
    await colourDraft();
    await agent(TWO.replace('200, 0, 0', '1, 1, 1'));
    await p.shot(`${tag}-1-file-changed`);
    check((await note()).startsWith('This file changed') && (await value(TEXT)) === 'color: rgb(0, 0, 200);', `${tag}: the file-changed sentence with the draft kept`);
    check(await p.guest(`return doc.querySelector(${JSON.stringify(SAVE)})?.disabled === true`), `${tag}: Save is off`);
    check(!(await overflow()), `${tag}: nothing in the panel runs past its edge`);

    // 2. Reload and try again: the words in Your text, the box on the rule as it is now
    await press('Reload and try again');
    await p.settle(3000);
    await p.shot(`${tag}-2-your-text`);
    check(((await left()) ?? '').includes('0, 0, 200'), `${tag}: Your text holds the typed text`);
    check(!(await overflow()), `${tag}: Your text fits the panel`);
    await press('Dismiss');

    // 3. Revert under the sentence: the box shows the rule as the file has it now
    await colourDraft();
    await agent(TWO.replace('200, 0, 0', '2, 2, 2'));
    await press('Revert');
    await p.settle(3500);
    await p.shot(`${tag}-3-after-revert`);
    check(((await value(TEXT)) ?? '').includes('2, 2, 2'), `${tag}: after Revert the box shows the rule as it is now (${await value(TEXT)})`);

    // 4. the part moves from under the point that was pressed: the design doesn't answer, the draft stays, Save is off
    await writeFile(css, TWO);
    await p.settle(5000);
    await pickParagraph();
    await colourDraft();
    await agent('/* site */\n@media (min-width: 1px) {\n  .lead {\n    color: rgb(200, 0, 0);\n  }\n}\nh1 {\n  margin: 0;\n}\n');
    await p.settle(8000);
    const said = await note();
    console.log(`  ${tag}: after the part moved: ${JSON.stringify(said)}`);
    await p.shot(`${tag}-4-moved`);
    check(said.startsWith('The design didn') || said.startsWith('This file changed'), `${tag}: the panel says what happened`);
    check((await value(TEXT)) === 'color: rgb(0, 0, 200);', `${tag}: the draft is kept`);
    await p.close();
  }
};
