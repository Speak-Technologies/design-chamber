// Visual scenario for the Code panel (Phase 4 WP-C5b UI): the CSS behind a part, as text with line numbers. Select a part from the Layers
// row, open the Code tab; typing previews on the part and writes nothing; a hostile line (an import, a remote url, 20,001 characters)
// is refused next to the text with its line and Save off; Tab puts spaces in and Esc then Tab leaves (no keyboard trap); Save is ONE css
// edit with ONE Undo; a stale answer keeps the text and offers Reload and try again; Revert puts the text back. A phone reads and cannot
// save. DC_CODE_ONLY=<tag regex> limits the variants while iterating.

const VARIANTS = [
  ['page', 1400, 'dark'],
  ['page', 1400, 'light'],
  ['rail', 320, 'dark'],
  ['rail', 480, 'light'],
  ['phone', 390, 'dark'],
];

const ROWS = '.dc-layers .dc-layer';
const TEXT = '.dc-code-text';
const SAVE = '.dc-code-foot .oc-sdk-btn[data-variant=default]';
const SAVED = { edit: { id: 'e_visual_css1', label: 'Style updated in Home', files: ['screens/home.html'], undoable: true }, version: null, coalesced: false, stamps: { file: 'x' } };

export const run = async (helpers) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, straight } = helpers;
  const only = process.env.DC_CODE_ONLY ? new RegExp(process.env.DC_CODE_ONLY) : null;

  for (const [kind, width, theme] of VARIANTS) {
    const tag = `${kind}-${width}-${theme}-code`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const rail = kind === 'rail';
    const phone = kind === 'phone';
    const p = phone
      ? await openPage({ ...PHONE, surface: 'page', theme, label: tag })
      : await openPage({ width, height: rail ? 780 : 900, surface: rail ? 'panel' : 'page', theme, label: tag });
    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p);
    await thumbsReady(p);
    await p.click(rail || phone ? '.dc-row[data-slug="coffee-subscription"] .dc-row-main' : '.dc-card[data-slug="coffee-subscription"] .dc-card-main');
    await wallReady(p, rail || phone ? 2 : 6);
    await p.settle(700);

    const text = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? null`);
    const value = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.value ?? null`);
    const visible = (selector) => p.guest(`const n = doc.querySelector(${JSON.stringify(selector)}); return !!n && !n.hidden && !n.closest('[hidden]') && n.getClientRects().length > 0`);
    const disabled = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.disabled ?? null`);
    const noOverflow = () => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
    const hits = () => p.routeHits('POST /designs/:slug/edits');

    if (rail || phone) {
      const wall = await p.rect('.dc-wall');
      const paused = await p.rect('.dc-board[data-board="home@laptop"]');
      await p.wheel(paused.x + paused.w / 2, paused.y + paused.h / 2, 0, paused.y + paused.h / 2 - (wall.y + wall.h / 2));
      await p.waitFor('return doc.querySelector(\'.dc-board[data-board="home@laptop"]\')?.dataset.state === "ready"', 'Home to load after panning to it', 20000);
      await p.settle(500);
    } else {
      await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
      const home0 = await p.rect('.dc-board[data-board="home@laptop"]');
      await p.wheel(home0.x + home0.w / 2, home0.y + home0.h / 2, 0, -130, { ctrl: true });
      await p.settle(500);
    }

    // 1. a part picked from its Layers row, then the Code tab
    // A phone has no Layers button (its toolbar rows have no room): the drawer is in the ⋯ menu.
    if (phone) {
      await p.click('.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]');
      await p.waitFor(`return !!doc.querySelector('.oc-sdk-popup [role=menuitem]')`, 'the menu');
      await p.click('.oc-sdk-popup [role=menuitem]', { text: 'Layers' });
    } else await p.click('.oc-sdk-btn', { text: 'Layers' });
    await p.waitFor(`return !!doc.querySelector('${ROWS}')`, 'the layer rows', 15000);
    await p.type('.dc-layers-filter', 'Small-batch');
    await checkSoon(async () => (await p.guest(`return [...doc.querySelectorAll('${ROWS} .dc-layer-name')].some((n) => n.textContent === 'p')`)), `${tag}: the filter finds the paragraph`);
    const at = await p.guest(`const row = [...doc.querySelectorAll('${ROWS}')].find((r) => r.querySelector('.dc-layer-name')?.textContent === 'p'); return row ? Number(row.dataset.at) : null`);
    await p.click(`${ROWS}[data-at="${at}"] .dc-layer-label`);
    await checkSoon(() => p.guest(`return doc.querySelectorAll('${ROWS}[aria-selected="true"]').length === 1`), `${tag}: the row is selected`);
    await p.settle(400);
    await p.click('.dc-layers-tabs [role=tab]', { text: 'Code' });
    await p.waitFor(`return !!doc.querySelector(${JSON.stringify(TEXT)}) && !doc.querySelector(${JSON.stringify(TEXT)}).closest('[hidden]')`, 'the Code text', 15000);
    await checkSoon(async () => ((await value(TEXT)) ?? '').includes(':'), `${tag}: the text holds the part's CSS (${JSON.stringify((await value(TEXT)) ?? '').slice(0, 60)})`);
    check(straight((await text('.dc-sheet-title')) ?? '') === 'Code', `${tag}: the drawer is titled Code`);
    check(((await text('.dc-code-title')) ?? '').startsWith('p'), `${tag}: the panel names the part (${await text('.dc-code-title')})`);
    check(straight((await text('.dc-code-where')) ?? '') === 'On Home', `${tag}: and where it is`);
    check(await p.guest(`return doc.querySelectorAll('.dc-code-gutter .dc-code-line').length >= 1 && !!doc.querySelector('${TEXT}').getAttribute('aria-label')`), `${tag}: line numbers and a label for the text`);
    check(await noOverflow(), `${tag}: no horizontal overflow`);
    await p.shot(`${tag}-1-open`);

    if (phone) {
      check(await p.guest(`return doc.querySelector(${JSON.stringify(TEXT)}).readOnly === true`), `${tag}: the text is read only on a phone`);
      check(await disabled(SAVE), `${tag}: and Save is off`);
      await p.shot(`${tag}-2-read-only`);
      await p.close();
      continue;
    }

    const original = await value(TEXT);

    // 2. typing previews and writes nothing; Save is on for a valid change
    await p.route('POST /designs/:slug/edits', { body: SAVED });
    await p.route('POST /designs/:slug/edits/:id/undo', { body: { files: ['screens/home.html'], stamps: {}, version: null } });
    check(await disabled(SAVE), `${tag}: Save is off before any change`);
    await p.type(TEXT, 'color: rgb(200, 30, 30);\nletter-spacing: 3px;');
    await checkSoon(async () => !(await disabled(SAVE)), `${tag}: a valid change turns Save on`);
    check((await hits()) === 0, `${tag}: typing wrote nothing`);
    check(await visible('.dc-code-hint'), `${tag}: the hint says the preview is not saved`);
    await p.settle(250);
    await p.shot(`${tag}-2-preview`);

    // 3. refusals next to the text, with the line named, and Save off
    for (const [what, code, start] of [
      ['a remote url', 'color: red;\nbackground: url(https://evil.example/x.png);', 'Line 2:'],
      ['an import', '@import "other.css";', 'Line 1:'],
    ]) {
      await p.type(TEXT, code);
      await checkSoon(async () => straight((await text('.dc-code-note')) ?? '').startsWith(start), `${tag}: ${what} is refused with its line (${straight((await text('.dc-code-note')) ?? '')})`);
      check(await disabled(SAVE), `${tag}: and Save is off`);
      check(await p.guest(`return !!doc.querySelector('.dc-code-line[data-error="true"]')`), `${tag}: the line is marked in the gutter, not by colour alone (bold and in the note)`);
    }
    await p.shot(`${tag}-3-refused`);
    await p.guest(`const t = doc.querySelector(${JSON.stringify(TEXT)}); t.focus(); t.value = 'a: ' + 'x'.repeat(20001) + ';'; t.dispatchEvent(new Event('input', { bubbles: true })); return true`);
    await checkSoon(async () => straight((await text('.dc-code-note')) ?? '').includes('20,000'), `${tag}: over 20,000 characters says the cap`);
    check(await disabled(SAVE), `${tag}: Save stays off`);

    // 4. Tab puts spaces in; Esc then Tab leaves the box
    await p.type(TEXT, 'color: red;');
    await p.guest(`const t = doc.querySelector(${JSON.stringify(TEXT)}); t.focus(); t.setSelectionRange(0, 0); return true`);
    await p.key('Tab', { focus: TEXT });
    await checkSoon(async () => ((await value(TEXT)) ?? '').startsWith('  color'), `${tag}: Tab puts two spaces in`);
    await p.key('Escape', { focus: TEXT });
    await p.key('Tab', { focus: TEXT });
    check(await p.guest(`return doc.activeElement !== doc.querySelector(${JSON.stringify(TEXT)})`), `${tag}: Esc then Tab leaves the box`);
    check((await text('.dc-code-hint')) !== null && straight((await text('.dc-code-hint')) ?? '').length > 0, `${tag}: the way out is said`);

    // 5. Revert puts the text back and the preview goes
    await p.click('.dc-code-foot .oc-sdk-btn', { text: 'Revert' });
    await checkSoon(async () => (await value(TEXT)) === original, `${tag}: Revert puts the text back`);

    // 6. Save is one write with one Undo
    await p.type(TEXT, 'color: rgb(200, 30, 30);');
    await checkSoon(async () => !(await disabled(SAVE)), `${tag}: Save is on again`);
    await p.click(SAVE);
    await p.waitFor('return !!doc.querySelector(".dc-edit-notice")', 'the style notice', 15000);
    check((await hits()) === 1, `${tag}: one Save is one write`);
    check(await p.guest(`return [...doc.querySelectorAll(".dc-edit-notice .oc-sdk-btn")].some((b) => b.textContent.trim() === "Undo")`), `${tag}: with Undo`);
    await p.shot(`${tag}-4-saved`);
    await p.click('.dc-edit-notice .oc-sdk-btn', { text: 'Undo' });
    await checkSoon(async () => ((await text('.dc-notices .oc-sdk-banner-title')) ?? '') === 'Undone', `${tag}: Undo ends as Undone`);
    await p.clearRoutes();

    // 7. a stale answer keeps the text and offers Reload and try again
    await p.type(TEXT, 'color: rgb(10, 90, 40);');
    await checkSoon(async () => !(await disabled(SAVE)), `${tag}: Save is on for the stale case`);
    await p.route('POST /designs/:slug/edits', { status: 409, body: { error: 'stale', message: 'raw service wording' } });
    await p.click(SAVE);
    await checkSoon(async () => straight((await text('.dc-code-note')) ?? '') === 'This file changed while you were editing. Nothing was saved.', `${tag}: stale says what happened (${straight((await text('.dc-code-note')) ?? '')})`);
    check((await value(TEXT)) === 'color: rgb(10, 90, 40);', `${tag}: the text is kept`);
    check(await visible('.dc-code-foot .oc-sdk-btn:not([data-variant=default])'), `${tag}: and the way out is offered`);
    await p.shot(`${tag}-5-stale`);
    await p.clearRoutes();

    // 8. a design too big to keep a version of: the service's sentence, no retry loop
    await p.route('POST /designs/:slug/edits', { status: 422, body: { error: 'invalid', message: 'Design Chamber could not save a version first. This design is too large to keep a version (100 MB).' } });
    await p.click(SAVE);
    await checkSoon(async () => ((await text('.dc-code-note')) ?? '').includes('too large to keep a version'), `${tag}: the service sentence for a design past the cap`);
    const sent = await hits();
    await p.settle(600);
    check((await hits()) === sent, `${tag}: and nothing is sent again by itself`);
    check((await value(TEXT)) === 'color: rgb(10, 90, 40);', `${tag}: the text is kept`);
    await p.clearRoutes();
    await p.close();
  }
};
