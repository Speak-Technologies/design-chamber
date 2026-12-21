// Visual scenario for the Properties panel (Phase 4 C-5a, hand styling): page 1400, rail 320 and 480, phone 390,
// dark and light. On the coffee canvas: pick a part, Properties from the selection toolbar opens the panel (the dock on
// the page, the sheet on the rail), the values the frame reported with labels and descriptions, an arrow step, a
// hostile value refused next to its field with Apply off, Esc putting every value back, Enter applying one style edit
// (notice with Undo, the keyboard back on the wall), a stale refusal that keeps the values with Reload and try again,
// and a part a script made (the source does not hold it) blocked with Ask the agent filling the ask bar. The phone
// has no Properties (D-C5). The harness backend answers edits with "not built yet", so the scenario answers the
// write, the Undo, the stale refusal and the script-made file itself (`p.route`), as edit-text.mjs does. DC_PROPS_ONLY=<tag regex> limits the variants while iterating.

import { coffeeHome } from '../fake-docs.ts';

const VARIANTS = [
  ['page', 1400, 'dark'],
  ['page', 1400, 'light'],
  ['rail', 320, 'dark'],
  ['rail', 320, 'light'],
  ['rail', 480, 'dark'],
  ['rail', 480, 'light'],
  ['phone', 390, 'dark'],
  ['phone', 390, 'light'],
];

const TOOLBAR = '.dc-seltoolbar';
const BODY = '.dc-props-body';
const FIELD = (prop) => `${BODY} .dc-prop[data-prop="${prop}"] input.dc-prop-input`;
const APPLY = '.dc-props-foot .oc-sdk-btn[data-variant=default]';
const SAVED = { edit: { id: 'e_visual_style1', label: 'Style updated in Home', files: ['screens/home.html'], undoable: true }, version: null, coalesced: false, stamps: { file: 'x' } };

export const run = async (helpers) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, straight } = helpers;
  const only = process.env.DC_PROPS_ONLY ? new RegExp(process.env.DC_PROPS_ONLY) : null;

  for (const [kind, width, theme] of VARIANTS) {
    const tag = `${kind}-${width}-${theme}-props`;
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
    // The light variants show a design with no system linked: its own tokens.css feeds the token pickers.
    const linked = theme === 'dark';
    if (!linked) await p.guest('win.__dcFake.designSystem.unlink("coffee-subscription", "none")');
    await p.click(rail || phone ? '.dc-row[data-slug="coffee-subscription"] .dc-row-main' : '.dc-card[data-slug="coffee-subscription"] .dc-card-main');
    await wallReady(p, rail || phone ? 2 : 6);
    await p.settle(700);

    const text = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? null`);
    const visible = (selector) => p.guest(`const n = doc.querySelector(${JSON.stringify(selector)}); return !!n && !n.hidden && !n.closest('[hidden]') && n.getClientRects().length > 0`);
    const attr = (selector, name) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.getAttribute(${JSON.stringify(name)}) ?? null`);
    const value = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.value ?? null`);
    const noOverflow = () => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');

    if (!rail && !phone) {
      await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
      const home0 = await p.rect('.dc-board[data-board="home@laptop"]');
      await p.wheel(home0.x + home0.w / 2, home0.y + home0.h / 2, 0, -130, { ctrl: true });
      await p.settle(500);
    }
    if (rail || phone) {
      // As in edit-text.mjs: pan Home to the centre so its frame is one of the live ones.
      const wall = await p.rect('.dc-wall');
      const paused = await p.rect('.dc-board[data-board="home@laptop"]');
      await p.wheel(paused.x + paused.w / 2, paused.y + paused.h / 2, 0, paused.y + paused.h / 2 - (wall.y + wall.h / 2));
      await p.waitFor('return doc.querySelector(\'.dc-board[data-board="home@laptop"]\')?.dataset.state === "ready"', 'Home to load after panning to it', 20000);
      await p.settle(500);
    }

    // Click a grid of points over the board until the toolbar names an element whose label matches `want`.
    const pickWhere = async (want, rows = null) => {
      const board = await p.rect('.dc-board[data-board="home@laptop"]');
      for (const fy of rows ?? [0.46, 0.5, 0.54, 0.42, 0.58, 0.62, 0.38, 0.66, 0.7, 0.3, 0.78, 0.86, 0.22, 0.16]) {
        for (const fx of [0.3, 0.12, 0.45, 0.6, 0.78]) {
          await p.clickAt(board.x + board.w * fx, board.y + board.h * fy);
          await p.settle(260);
          const name = await attr(`${TOOLBAR} [role=toolbar]`, 'aria-label');
          if (name && want.test(name)) return name;
          // On the rail with the sheet open a click shows the part in the panel, with no card and no toolbar: its title
          // names it (b "Ember & Oak" for the toolbar's Actions for b 'Ember & Oak').
          if (rail && !name && (await visible(BODY))) {
            for (let i = 0; i < 8; i += 1) {
              const title = straight((await text('.dc-props-title')) ?? '').replace(/"/g, "'");
              if (want.test(`Actions for ${title}`)) return `Actions for ${title}`;
              await p.settle(200);
            }
          }
          if (await visible('.dc-composer')) {
            await p.key('Escape', { focus: '.dc-composer textarea' });
            await p.settle(120);
          }
        }
      }
      return null;
    };

    if (phone) {
      // D-C5: a phone views, comments and presents. No Properties in the toolbar, no panel.
      const name = await pickWhere(/^Actions for /);
      check(name !== null, `${tag}: a tap shows the toolbar (${name})`);
      check(!(await p.guest(`return !!doc.querySelector('${TOOLBAR} [data-action=properties]')`)), `${tag}: no Properties on a phone`);
      check(!(await p.guest(`return !!doc.querySelector('${BODY}')`)), `${tag}: no Properties panel on a phone`);
      await p.shot(`${tag}-1-no-properties`);
      await p.close();
      continue;
    }

    // 1. Properties in the toolbar opens the panel for the picked part
    const name = await pickWhere(/^Actions for (p|h3|h2) '/);
    check(name !== null, `${tag}: a click on text shows the toolbar (${name})`);
    check((await p.guest(`return [...doc.querySelectorAll('${TOOLBAR} .oc-sdk-btn')].map((b) => b.getAttribute('aria-label')).join('|')`)) === 'Edit text|Properties|Code|Link to…|Comment|Ask agent', `${tag}: Properties sits after Edit text (Link to… follows Code on a canvas)`);
    await p.click(`${TOOLBAR} [data-action=properties]`);
    await p.waitFor(`return !!doc.querySelector(${JSON.stringify(FIELD('font-size'))})`, 'the Properties fields', 15000);
    await p.settle(300);
    check(!(await visible(TOOLBAR)), `${tag}: the toolbar steps aside for the panel`);
    check(((await text('.dc-props-title')) ?? '').length > 0, `${tag}: the panel names the part (${await text('.dc-props-title')})`);
    check(straight((await text('.dc-props-where')) ?? '') === 'On Home', `${tag}: and says where it is`);
    const fontSize = await value(FIELD('font-size'));
    check(/^\d+(\.\d+)?px$/.test(fontSize ?? ''), `${tag}: the size shows the frame's value (${fontSize})`);
    // ARIA: every text field has its label and describes its error and note lines.
    check(
      await p.guest(`return [...doc.querySelectorAll('${BODY} input.dc-prop-input')].every((i) => !!doc.querySelector('label[for="' + i.id + '"]') && (i.getAttribute('aria-describedby') ?? '').split(' ').every((id) => !!doc.getElementById(id)))`),
      `${tag}: every field has a label and real descriptions`,
    );
    check(await p.guest(`return [...doc.querySelectorAll('${BODY} .dc-prop-select button')].every((b) => !!b.getAttribute('aria-labelledby'))`), `${tag}: every list names itself`);
    check(await p.guest(`return doc.querySelector(${JSON.stringify(APPLY)}).disabled`), `${tag}: Apply is off before any change`);
    check(straight((await attr(APPLY, 'title')) ?? '') === 'Change a value to apply it.', `${tag}: and says what is missing`);
    check(await noOverflow(), `${tag}: no horizontal overflow with the panel`);
    await p.shot(`${tag}-1-open`);
    // Forced colours: every text field keeps a visible edge, as the lists and buttons beside it do.
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
    await p.settle(150);
    const edges = await p.guest(`return [...doc.querySelectorAll('${BODY} input.dc-prop-input')].filter((i) => i.getClientRects().length).map((i) => { const s = getComputedStyle(i); return s.borderTopStyle + ' ' + s.borderTopWidth; })`);
    check(edges.length >= 3 && edges.every((edge) => edge === 'solid 1px'), `${tag}: in forced colours every text field has a border (${edges.join(', ')})`);
    if (theme === 'dark') await p.shot(`${tag}-1b-forced-colours`);
    await p.send('Emulation.setEmulatedMedia', { features: [] });
    await p.settle(150);

    // 2. arrows step the size, with the unit kept; Shift steps ten
    await p.key('ArrowUp', { focus: FIELD('font-size') });
    const stepped = await value(FIELD('font-size'));
    check(stepped === `${Number.parseFloat(fontSize) + 1}px`, `${tag}: ArrowUp steps 1px (${fontSize} to ${stepped})`);
    await p.key('ArrowUp', { shift: true, focus: FIELD('font-size') });
    check((await value(FIELD('font-size'))) === `${Number.parseFloat(fontSize) + 11}px`, `${tag}: Shift+ArrowUp steps 10px`);
    check(!(await p.guest(`return doc.querySelector(${JSON.stringify(APPLY)}).disabled`)), `${tag}: Apply is on with a valid change`);
    check(await p.guest(`return doc.querySelector('${BODY} .dc-prop[data-prop="font-size"]').dataset.changed === 'true'`), `${tag}: the changed field is marked`);

    // 3. a hostile value: refused next to its field, Apply off with the reason
    await p.type(FIELD('color'), 'url(https://evil.test/x.png)');
    await checkSoon(async () => ((await text(`${BODY} .dc-prop[data-prop="color"] .dc-prop-error`)) ?? '').startsWith('This value '), `${tag}: a value from the internet is refused next to the field`);
    check((await attr(FIELD('color'), 'aria-invalid')) === 'true', `${tag}: the field is marked invalid`);
    check(await p.guest(`return doc.querySelector(${JSON.stringify(APPLY)}).disabled`), `${tag}: Apply is off while a value is refused`);
    check(straight((await text('.dc-props-note')) ?? '') === 'Fix the value marked above first.', `${tag}: the note says what to fix`);
    await p.shot(`${tag}-2-invalid`);
    // Enter with a refused value writes nothing and keeps the keyboard on the field.
    await p.route('POST /designs/:slug/edits', { status: 500, body: 'nothing may be written with a refused value' });
    await p.key('Enter', { focus: FIELD('color') });
    await p.settle(200);
    check(!(await p.guest('return !!doc.querySelector(".dc-edit-notice")')) && (await p.routeHits('POST /designs/:slug/edits')) === 0, `${tag}: Enter with a refused value writes nothing`);
    check(await p.guest(`return doc.activeElement === doc.querySelector(${JSON.stringify(FIELD('color'))})`), `${tag}: and the keyboard stays on the field to fix`);
    await p.clearRoutes();

    // 4. Esc puts every value back
    await p.key('Escape', { focus: FIELD('color') });
    await checkSoon(async () => (await value(FIELD('font-size'))) === fontSize, `${tag}: Esc puts the size back`);
    check(!(await visible(`${BODY} .dc-prop[data-prop="color"] .dc-prop-error`)), `${tag}: and the refusal goes`);
    check(await visible(BODY), `${tag}: the panel stays open after putting back`);

    // 4b. a value the browser would drop for that property is refused by its field
    await p.type(FIELD('font-size'), 'banana');
    await checkSoon(async () => straight((await text(`${BODY} .dc-prop[data-prop="font-size"] .dc-prop-error`)) ?? '') === "This value doesn't work for size.", `${tag}: banana is not a size`);
    check(await p.guest(`return doc.querySelector(${JSON.stringify(APPLY)}).disabled`), `${tag}: and Apply stays off`);
    await p.key('Escape', { focus: FIELD('font-size') });

    // 4c. the swatch is drawn from the value: a clear fill shows clear (the checkerboard), a named colour gets the picker
    const fillOf = (prop) => p.guest(`return doc.querySelector('${BODY} .dc-prop[data-prop="${prop}"] .dc-prop-swatch-fill')?.style.backgroundColor ?? null`);
    const pickerOff = (prop) => p.guest(`return doc.querySelector('${BODY} .dc-prop[data-prop="${prop}"] .dc-prop-picker')?.disabled ?? null`);
    check(/^rgba\(0, 0, 0, 0\)$/.test((await fillOf('background-color')) ?? ''), `${tag}: a clear fill is drawn clear, not black (${await fillOf('background-color')})`);
    await p.type(FIELD('color'), 'red');
    await checkSoon(async () => ((await fillOf('color')) ?? '').includes('255, 0, 0') && (await pickerOff('color')) === false, `${tag}: a named colour is drawn and the picker works with it`);
    await p.type(FIELD('color'), 'var(--nope)');
    await checkSoon(async () => (await pickerOff('color')) === true, `${tag}: a var() turns the picker off`);
    await p.key('Escape', { focus: FIELD('color') });

    // 5. Enter applies one style edit: notice with Undo, the keyboard back on the wall
    await p.route('POST /designs/:slug/edits', { body: SAVED });
    await p.route('POST /designs/:slug/edits/:id/undo', { body: { files: ['screens/home.html'], stamps: {}, version: null } });
    await p.type(FIELD('color'), 'rgb(200, 30, 30)');
    await p.key('Enter', { focus: FIELD('color') });
    await p.waitFor('return !!doc.querySelector(".dc-edit-notice")', 'the style notice', 15000);
    check((await p.routeHits('POST /designs/:slug/edits')) === 1, `${tag}: one Apply is one write`);
    check(((await text('.dc-edit-notice .oc-sdk-banner-title')) ?? '').startsWith('Style updated in'), `${tag}: the notice says the style changed (${await text('.dc-edit-notice .oc-sdk-banner-title')})`);
    check(await p.guest('return [...doc.querySelectorAll(".dc-edit-notice .oc-sdk-btn")].some((b) => b.textContent.trim() === "Undo")'), `${tag}: with Undo`);
    await checkSoon(() => p.guest('return doc.activeElement === doc.querySelector(".dc-wall")'), `${tag}: the keyboard is back on the wall`);
    await p.shot(`${tag}-3-applied`);
    await p.click('.dc-edit-notice .oc-sdk-btn', { text: 'Undo' });
    await checkSoon(async () => ((await text('.dc-notices .oc-sdk-banner-title')) ?? '') === 'Undone', `${tag}: Undo ends as Undone`);
    await p.clearRoutes();

    // 6. a stale refusal keeps the values and offers Reload and try again
    await checkSoon(async () => (await value(FIELD('font-size'))) !== null && !(await p.guest(`return doc.querySelector(${JSON.stringify(FIELD('font-size'))}).disabled`)), `${tag}: the panel is ready again`, 15000);
    await p.type(FIELD('font-size'), '30px');
    await p.route('POST /designs/:slug/edits', { status: 409, body: { error: 'stale', message: 'raw service wording' } });
    await p.click(APPLY);
    await checkSoon(async () => straight((await text('.dc-props-note')) ?? '') === 'This file changed while you were editing. Nothing was saved.', `${tag}: stale says the exact sentence`);
    check((await value(FIELD('font-size'))) === '30px', `${tag}: the typed value is kept after a refusal`);
    check(await visible('.dc-props-foot .oc-sdk-btn[data-variant=outline]'), `${tag}: Reload and try again is offered`);
    await p.shot(`${tag}-4-stale`);
    // Reload and try again reads the file afresh and applies the kept values once more: one more write.
    await p.route('POST /designs/:slug/edits', { body: SAVED });
    const beforeRetry = await p.routeHits('POST /designs/:slug/edits');
    await p.click('.dc-props-foot .oc-sdk-btn', { text: 'Reload and try again' });
    await checkSoon(async () => (await p.routeHits('POST /designs/:slug/edits')) === beforeRetry + 1, `${tag}: Reload and try again applies the values again, once`);
    await checkSoon(async () => straight((await text('.dc-props-note')) ?? '') !== 'This file changed while you were editing. Nothing was saved.', `${tag}: and the refusal goes`);

    // 6b. the frame loads again while a write is on its way: once it settles, the panel selects the part in the new
    // document, so a later preview still lands on it
    await p.route('POST /designs/:slug/edits', { delayMs: 2500, body: SAVED });
    await checkSoon(async () => !(await p.guest(`return doc.querySelector(${JSON.stringify(FIELD('font-size'))}).disabled`)), `${tag}: ready for the slow write`, 15000);
    await p.type(FIELD('font-size'), '24px');
    await p.key('Enter', { focus: FIELD('font-size') });
    await p.guest('win.__dcFake.writeFile("coffee-subscription", "screens/home.html")');
    await checkSoon(async () => !(await p.guest(`return doc.querySelector(${JSON.stringify(FIELD('font-size'))})?.disabled ?? true`)), `${tag}: the panel is ready after the slow write`, 15000);
    await p.settle(800);
    check(!(await visible('.dc-props-state .dc-banner')), `${tag}: the part is found again in the new document`);
    await p.type(FIELD('font-size'), '44px');
    await p.settle(500);
    await p.shot(`${tag}-4b-preview-after-reload`);
    await p.key('Escape', { focus: FIELD('font-size') });
    await p.clearRoutes();

    // 6c. clicking another part with a valid typed value and a refused one: the valid one is written once, the refused one
    // goes back, and the new part says once what wasn't saved
    await p.route('POST /designs/:slug/edits', { body: SAVED });
    await p.type(FIELD('letter-spacing'), '2px');
    await p.type(FIELD('font-size'), 'banana');
    await checkSoon(() => visible(`${BODY} .dc-prop[data-prop="font-size"] .dc-prop-error`), `${tag}: banana is refused next to Size`);
    const beforeMove = await p.routeHits('POST /designs/:slug/edits');
    const h1 = await pickWhere(/^Actions for h1 /);
    check(h1 !== null, `${tag}: the headline is clicked (${h1})`);
    await checkSoon(async () => ((await text('.dc-props-title')) ?? '').startsWith('h1'), `${tag}: the panel moves to the headline (${await text('.dc-props-title')})`);
    check((await p.routeHits('POST /designs/:slug/edits')) === beforeMove + 1, `${tag}: the typed letter spacing was written once for the first part, without the refused size`);
    // A click on a part with the sheet open shows it in the panel with no comment card: the two would hide the whole wall.
    if (rail) await checkSoon(async () => !(await p.guest("return !!doc.querySelector('.dc-pop.dc-composer')")), `${tag}: on the rail the click opens no comment card while the sheet is open`);
    await checkSoon(async () => straight((await text('.dc-props-note')) ?? '').startsWith("Size wasn't saved."), `${tag}: the headline's panel says once what wasn't saved (${await text('.dc-props-note')})`);
    await p.clearRoutes();

    // ---- Stage 2: contrast, tokens, copy and paste the look, flip, move, resize ----
    const hits = () => p.routeHits('POST /designs/:slug/edits');
    const footNote = async () => straight((await text('.dc-props-note')) ?? '');
    const ready = () => checkSoon(async () => !(await p.guest(`return doc.querySelector(${JSON.stringify(FIELD('font-size'))})?.disabled ?? true`)), `${tag}: the panel is ready`, 15000);
    await ready();

    // 8. contrast in words next to the colour field. The headline has no fill of its own: it is measured over the fills
    // behind it (a transparent div and section on the page's coloured body, #2b1d14 on #f6efe6 is 14.28 to 1), then over
    // its own typed fill.
    const contrast = `${BODY} .dc-prop[data-prop="color"] .dc-prop-contrast`;
    await checkSoon(async () => straight((await text(contrast)) ?? '') === 'Good contrast (14.2 to 1)', `${tag}: a part with no fill of its own is measured over the fills behind it (${await text(contrast)})`);
    await p.type(FIELD('background-color'), '#ffffff');
    await p.type(FIELD('color'), '#999999');
    await checkSoon(async () => straight((await text(contrast)) ?? '') === 'Poor contrast (2.8 to 1). Aim for 3 or more.' || straight((await text(contrast)) ?? '') === 'Poor contrast (2.8 to 1). Aim for 4.5 or more.', `${tag}: poor contrast in words (${await text(contrast)})`);
    await p.type(FIELD('color'), '#1d2423');
    await checkSoon(async () => ((await text(contrast)) ?? '').startsWith('Good contrast ('), `${tag}: good contrast in words (${await text(contrast)})`);
    await p.shot(`${tag}-7-contrast`);
    // A fill of currentcolor is the text's own colour (1 to 1), never read as black.
    await p.type(FIELD('background-color'), 'currentcolor');
    await checkSoon(async () => straight((await text(contrast)) ?? '').startsWith('Poor contrast (1 to 1).'), `${tag}: currentcolor as the fill is the text colour (${await text(contrast)})`);
    await p.key('Escape', { focus: FIELD('color') });

    // 9. tokens: the linked system's colours (dark variants) or, with no system, the design's own tokens.css (light), listed
    // with swatches under where they come from; choosing one writes var(--name); a raw equal value offers it
    const tok = linked ? '--brand' : '--color-accent';
    const raw = linked ? '#2F6F6A' : '#B4532A';
    const tokensButton = `${BODY} .dc-prop[data-prop="color"] .dc-prop-with-tokens .dc-iconbtn`;
    await checkSoon(() => visible(tokensButton), `${tag}: the colour field has a token list`);
    await p.click(tokensButton);
    await checkSoon(() => visible(`${BODY} .dc-prop[data-prop="color"] .dc-prop-token[data-token="${tok}"]`), `${tag}: ${tok} is listed`);
    check(await visible(`${BODY} .dc-prop[data-prop="color"] .dc-prop-token[data-token="${tok}"] .dc-prop-swatch`), `${tag}: with its swatch`);
    const from = straight((await text(`${BODY} .dc-prop[data-prop="color"] .dc-prop-tokens-from`)) ?? '');
    check(from === (linked ? 'From Tidepool' : 'From this design'), `${tag}: the list says where the tokens come from (${from})`);
    check((await attr(tokensButton, 'aria-expanded')) === 'true', `${tag}: the token button says it is open`);
    if (rail) check(!(await p.guest("return !!doc.querySelector('.dc-pop.dc-composer')")), `${tag}: on the rail no comment card sits over the wall with the sheet open`);
    await p.shot(`${tag}-8-tokens`);
    // A finger: every token row is a 44 px target.
    await p.guest('doc.documentElement.dataset.dcPointer = "coarse"');
    const rowHeights = await p.guest(`return [...doc.querySelectorAll('${BODY} .dc-prop[data-prop="color"] .dc-prop-token')].map((n) => n.getBoundingClientRect().height)`);
    check(rowHeights.length > 0 && rowHeights.every((one) => one >= 44), `${tag}: token rows are 44 px for a finger (${rowHeights.join(', ')})`);
    await p.shot(`${tag}-8b-tokens-coarse`);
    await p.guest('doc.documentElement.dataset.dcPointer = "fine"');
    await p.click(`${BODY} .dc-prop[data-prop="color"] .dc-prop-token[data-token="${tok}"]`);
    await checkSoon(async () => (await value(FIELD('color'))) === `var(${tok})`, `${tag}: choosing ${tok} writes var(${tok}) (${await value(FIELD('color'))})`);
    await checkSoon(async () => /contrast \(\d/.test((await text(contrast)) ?? ''), `${tag}: the contrast line reads the token's colour (${await text(contrast)})`);
    await p.key('Escape', { focus: FIELD('color') });
    await p.type(FIELD('color'), raw);
    await checkSoon(async () => straight((await text(`${BODY} .dc-prop[data-prop="color"] .dc-prop-same`)) ?? '').startsWith(`Same as ${tok}. Use the token?`), `${tag}: a raw value equal to ${tok} offers the token`);
    await p.click(`${BODY} .dc-prop[data-prop="color"] .dc-prop-same .oc-sdk-btn`);
    await checkSoon(async () => (await value(FIELD('color'))) === `var(${tok})`, `${tag}: Use the token writes var(${tok})`);
    await p.key('Escape', { focus: FIELD('color') });

    // 10. copy the headline's look, paste it on the paragraph: one write
    await p.route('POST /designs/:slug/edits', { body: SAVED });
    await p.click(`${BODY} .dc-prop-look .oc-sdk-btn`, { text: 'Copy look' });
    await checkSoon(async () => (await footNote()).startsWith('Look copied.'), `${tag}: Copy look says so (${await footNote()})`);
    check((await attr(`${BODY} .dc-prop-look .oc-sdk-btn`, 'aria-keyshortcuts')) === 'Control+Alt+C Meta+Alt+C', `${tag}: Copy look names its keys`);
    // Close the panel (on the rail its sheet covers the lower board), click the paragraph, and paste with the keys: the
    // panel opens on the paragraph and pastes in one write.
    const closePanel = async () => {
      await p.key('\\', { code: 'Backslash', ctrl: true, focus: '.dc-wall' });
      await checkSoon(async () => !(await visible(BODY)), `${tag}: Ctrl+\\ closes the panel`);
    };
    await closePanel();
    const para = await pickWhere(/^Actions for p '/);
    check(para !== null, `${tag}: the paragraph is clicked (${para})`);
    const beforePaste = await hits();
    await p.key('v', { code: 'KeyV', ctrl: true, alt: true, focus: '.dc-wall' });
    await checkSoon(async () => ((await text('.dc-props-title')) ?? '').startsWith('p '), `${tag}: Ctrl+Alt+V opens the panel on the paragraph (${await text('.dc-props-title')})`);
    await checkSoon(async () => (await hits()) === beforePaste + 1, `${tag}: and pastes the look in one write`);
    await p.settle(400);
    check((await hits()) === beforePaste + 1, `${tag}: and only one`);

    // 11. Shift+H flips the part (one write) and does not turn the pan tool on
    await ready();
    const beforeFlip = await hits();
    await p.key('H', { code: 'KeyH', shift: true, focus: '.dc-wall' });
    await checkSoon(async () => (await hits()) === beforeFlip + 1, `${tag}: Shift+H flips the part in one write`);
    check((await p.guest('return doc.querySelector(".dc-wall").dataset.tool ?? "none"')) !== 'pan', `${tag}: and the pan tool stays off`);
    check((await attr(`${BODY} .dc-prop-group[data-group="effects"] .oc-sdk-btn`, 'aria-keyshortcuts')) === 'Shift+H', `${tag}: Flip horizontally names Shift+H`);

    // 12. Alt+arrows on a part in the normal flow: the sentence, nothing written
    await ready();
    const beforeMoveKey = await hits();
    await p.key('ArrowLeft', { alt: true, focus: '.dc-wall' });
    await checkSoon(async () => (await footNote()).startsWith('This part sits in the normal flow'), `${tag}: a part in the normal flow can't be moved by pixels (${await footNote()})`);
    check((await hits()) === beforeMoveKey, `${tag}: and nothing is written`);
    // Arrows in a text field stay the field's.
    const sizeBefore = await value(FIELD('font-size'));
    await p.key('ArrowUp', { alt: true, focus: FIELD('font-size') });
    check((await footNote()) === '' || !(await footNote()).startsWith('This part sits'), `${tag}: Alt+arrows in a field are the field's`);
    await p.key('Escape', { focus: FIELD('font-size') });
    check((await value(FIELD('font-size'))) === sizeBefore, `${tag}: Esc puts the field back`);

    // 13. resize: after a paste and a flip the part's box is not known until the frame loads the written file and reports
    // it; then the handles come back with no click. A drag from the right edge is one write, and Alt+Shift+arrows are one
    // write after a pause.
    await ready();
    check(!(await visible('.dc-resize')), `${tag}: no handles on a box a write may have changed`);
    // The routed writes leave the fake's file as it was: say it changed, so the frame loads it again as after a real write.
    await p.guest('win.__dcFake.writeFile("coffee-subscription", "screens/home.html")');
    await checkSoon(() => visible('.dc-resize'), `${tag}: the handles come back once the frame reports the part's box, no click`);
    // Close, click the part and open the panel again: on the rail the view moves the part clear of the sheet.
    await closePanel();
    await pickWhere(/^Actions for p '/);
    await p.click(`${TOOLBAR} [data-action=properties]`);
    await ready();
    await checkSoon(() => visible('.dc-resize'), `${tag}: the resize handles show on the part`);
    // A part in the flow is resized from its right and bottom; at a small zoom a side too short for three handles keeps only its corner.
    const shownHandles = await p.guest('return [...doc.querySelectorAll(".dc-resize-handle")].filter((n) => !n.hidden).map((n) => n.dataset.handle)');
    check(shownHandles.includes('se') && shownHandles.every((one) => ['e', 's', 'se'].includes(one)), `${tag}: a part in the flow is resized from its right and bottom (${shownHandles.join(' ')})`);
    await p.shot(`${tag}-9-handles`);
    const grab = shownHandles.includes('e') ? 'e' : 'se';
    const east = await p.rect(`.dc-resize-handle[data-handle="${grab}"]`);
    const ex = east.x + east.w / 2;
    const ey = east.y + east.h / 2;
    check(await p.guest(`return doc.elementFromPoint(${ex}, ${ey})?.dataset?.handle === '${grab}'`), `${tag}: the ${grab} handle is on top, clear of the sheet on the rail`);
    const beforeDrag = await hits();
    await p.drag(ex, ey, ex - 40, ey);
    await checkSoon(async () => (await hits()) === beforeDrag + 1, `${tag}: a handle drag is one write`);
    await p.settle(400);
    check((await hits()) === beforeDrag + 1, `${tag}: and only one`);
    await ready();
    const beforeKeys = await hits();
    for (let i = 0; i < 3; i += 1) await p.key('ArrowRight', { alt: true, shift: true, focus: '.dc-wall' });
    await p.settle(900);
    check((await hits()) === beforeKeys + 1, `${tag}: three Alt+Shift+arrow presses are one write (${(await hits()) - beforeKeys})`);
    await p.clearRoutes();

    // The file the scenario serves as Home for the next two steps (render and source alike), and back to the fake's own.
    const serve = async (html) => {
      if (html === null) await p.clearRoutes();
      else {
        await p.route('GET /designs/:slug/render/chunk', { body: html });
        await p.route('GET /designs/:slug/source', { body: { text: html, bytes: html.length, sha256: `src:${html.length}:${html.indexOf('Roast to order')}`, utf8: true, link: false }, delayMs: 700 });
      }
      await p.route('POST /designs/:slug/edits', { body: SAVED });
    };
    const reloadHome = async () => {
      await p.guest('win.__dcFake.writeFile("coffee-subscription", "screens/home.html")');
      await p.settle(400);
      await p.waitFor('return doc.querySelector(\'.dc-board[data-board="home@laptop"]\')?.dataset.state === "ready"', 'Home to load again', 20000);
      await p.settle(400);
    };
    const home = coffeeHome();
    const brand = '<b>Ember &amp; Oak</b>';
    const navList = home.slice(home.indexOf('<ul>'), home.indexOf('</ul>') + 5);
    check(home.includes(`<nav>${brand}${navList}`), `${tag}: the harness Home's nav is the brand, then its links`);

    // 14. Alt+arrows on a part in a flex row (the nav's brand name): it swaps with its neighbour in one element edit, a
    // second press while the file is read again does nothing (never the old base), and the panel follows the part to its
    // new place in the new document.
    await closePanel();
    // Bring Home's top (its nav) into the wall's view, below the wall's own bars.
    const homeTop = await p.rect('.dc-board[data-board="home@laptop"]');
    const wallBox = await p.rect('.dc-wall');
    if (homeTop.y < wallBox.y + 80) {
      await p.wheel(homeTop.x + homeTop.w / 2, wallBox.y + wallBox.h / 2, 0, homeTop.y - (wallBox.y + 80));
      await p.settle(500);
    }
    const card = await pickWhere(/^Actions for b 'Ember/, [0.045, 0.035, 0.055]);
    check(card !== null, `${tag}: the brand name in the nav is clicked (${card})`);
    await p.click(`${TOOLBAR} [data-action=properties]`);
    await ready();
    const boxBefore = await p.rect('.dc-resize');
    // A comment begun on it stays open through the swap (a card holding text is kept through moves): its ring goes too.
    if (!rail) {
      // A click on the part with the panel open opens its comment card on the page.
      const partBox = await p.rect('.dc-resize');
      // Clear of the handles on its right and bottom edges.
      await p.clickAt(partBox.x + partBox.w * 0.25, partBox.y + partBox.h * 0.3);
      await p.settle(300);
    }
    const drafted = !rail && (await visible('.dc-composer textarea'));
    check(rail || drafted, `${tag}: a comment can be begun on the part with the panel open`);
    if (drafted) await p.type('.dc-composer textarea', 'Make this bolder');
    await serve(home.replace(`<nav>${brand}${navList}`, `<nav>${navList}${brand}`));
    const beforeSwap = await hits();
    await p.key('ArrowRight', { alt: true, focus: '.dc-wall' });
    await p.settle(150);
    await p.key('ArrowRight', { alt: true, focus: '.dc-wall' });
    await checkSoon(async () => (await hits()) === beforeSwap + 1, `${tag}: Alt+Right swaps the part in one write`);
    await p.settle(1200);
    check((await hits()) === beforeSwap + 1, `${tag}: a second press while the file is read again writes nothing (${(await hits()) - beforeSwap})`);
    await reloadHome();
    await ready();
    await checkSoon(async () => straight((await text('.dc-props-title')) ?? '').startsWith('b "Ember'), `${tag}: the panel stays on the brand name (${await text('.dc-props-title')})`);
    // The ring is looked at the moment the handles have moved: it is never left around another part meanwhile.
    const ringOf = () =>
      p.guest(`const n = doc.querySelector('.dc-board[data-board="home@laptop"] .dc-selected'); if (!n || n.hidden || n.closest('[hidden]')) return null; const r = n.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };`);
    const centreOf = async (selector) => {
      const r = await p.rect(selector);
      return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    };
    const ringOnHandles = async () => {
      const ring = await ringOf();
      const handles = await centreOf('.dc-resize');
      return { ok: ring !== null && Math.abs(ring.x - handles.x) < 4 && Math.abs(ring.y - handles.y) < 4, ring, handles };
    };
    await checkSoon(async () => (await visible('.dc-resize')) && (await p.rect('.dc-resize')).x > boxBefore.x + 5, `${tag}: its handles moved with it to its new place`);
    const ringNow = await ringOnHandles();
    check(ringNow.ok, `${tag}: and the selection ring with them, at once (${JSON.stringify(ringNow)})`);
    // The wall moves: the open card (and its copy of the box) follows, and the ring stays on the moved part.
    const wallCentre = await centreOf('.dc-wall');
    await p.wheel(wallCentre.x, wallCentre.y, 0, 40);
    await p.settle(400);
    const ringMoved = await ringOnHandles();
    check(ringMoved.ok, `${tag}: and stays with them after the wall moves (${JSON.stringify(ringMoved)})`);
    if (drafted) {
      check(await visible('.dc-composer textarea'), `${tag}: the comment begun on it is still open`);
      await p.key('Escape', { focus: '.dc-composer textarea' });
      await p.settle(200);
    }
    await p.shot(`${tag}-10-swapped`);

    // 15. Alt+arrows on a part placed absolutely: 1 px a press by its own left, previewed, one write after a pause; Esc
    // during a run puts it back with nothing written.
    const badge =
      '<p id="badge" class="sans" style="position:absolute;left:560px;top:118px;margin:0;padding:8px 16px;background:#fffaf3;border-radius:999px;font-size:14px">Ships every Tuesday</p>' +
      // White text over a dark block placed behind it as its own element: the colours behind it in the page are light.
      '<div style="position:absolute;left:540px;top:640px;width:360px;height:64px;background:#111;pointer-events:none"></div><p class="sans" style="position:absolute;left:560px;top:656px;margin:0;color:#fff;font-size:22px">Fresh every week</p>';
    await serve(home.replace('</body>', `${badge}</body>`));
    await reloadHome();
    await closePanel();
    const placed = await pickWhere(/^Actions for p 'Ships every Tuesday/, [0.16, 0.17, 0.18]);
    check(placed !== null, `${tag}: the placed badge is clicked (${placed})`);
    await p.click(`${TOOLBAR} [data-action=properties]`);
    await ready();
    check((await value(FIELD('left'))) === '560px', `${tag}: the badge's left is 560px (${await value(FIELD('left'))})`);
    check((await p.guest('return [...doc.querySelectorAll(".dc-resize-handle")].filter((n) => !n.hidden).length')) >= 3, `${tag}: a placed part has handles on its sides too`);
    const beforeNudge = await hits();
    for (let i = 0; i < 3; i += 1) await p.key('ArrowRight', { alt: true, focus: '.dc-wall' });
    await checkSoon(async () => (await value(FIELD('left'))) === '563px', `${tag}: three presses preview 3 px (${await value(FIELD('left'))})`);
    await p.settle(1500);
    check((await hits()) === beforeNudge + 1, `${tag}: and are written once (${(await hits()) - beforeNudge})`);
    const beforeEsc = await hits();
    await p.key('ArrowDown', { alt: true, focus: '.dc-wall' });
    await p.key('Escape', { focus: '.dc-wall' });
    await p.settle(900);
    check((await hits()) === beforeEsc, `${tag}: Esc during a run writes nothing`);
    check((await value(FIELD('top'))) === '118px', `${tag}: and puts the badge back (${await value(FIELD('top'))})`);
    await p.shot(`${tag}-11-nudged`);
    // 16. Contrast says it can't measure white text over a dark block that is not around it, never a number.
    await closePanel();
    const shaded = await pickWhere(/^Actions for p 'Fresh every week/, [0.83, 0.835, 0.84]);
    check(shaded !== null, `${tag}: the text over the dark block is clicked (${shaded})`);
    await p.click(`${TOOLBAR} [data-action=properties]`);
    await ready();
    await checkSoon(
      async () => straight((await text(contrast)) ?? '') === "Contrast can't be measured here: a picture, an effect or another layer changes how this text looks.",
      `${tag}: no number over a block placed behind the text (${await text(contrast)})`,
    );
    await p.shot(`${tag}-12-not-plain`);
    await serve(null);
    await p.clearRoutes();
    await reloadHome();

    // 7. a part the file does not hold (a script made it): blocked, Ask the agent fills the ask bar
    await p.route('GET /designs/:slug/source', { body: { text: '<!doctype html><html><head><title>x</title></head><body><p>Something else</p></body></html>', bytes: 80, sha256: 'f'.repeat(64), utf8: true, link: false } });
    // Close and pick again so the panel reads the (routed) file afresh.
    await p.key('\\', { code: 'Backslash', ctrl: true, focus: '.dc-wall' });
    await checkSoon(async () => !(await visible(BODY)), `${tag}: Ctrl+\\ closes the panel`);
    await pickWhere(/^Actions for (p|h3|h2) '/);
    await p.click(`${TOOLBAR} [data-action=properties]`);
    await checkSoon(async () => straight((await text('.dc-props-state')) ?? '').includes('made or moved by a script'), `${tag}: a part a script made says so (${await text('.dc-props-state')})`);
    check(await p.guest(`return [...doc.querySelectorAll('${BODY} input.dc-prop-input')].every((i) => i.disabled)`), `${tag}: and its fields are off`);
    await p.shot(`${tag}-5-script-made`);
    await p.click('.dc-props-state .oc-sdk-btn', { text: 'Ask the agent' });
    await checkSoon(() => p.guest('return doc.activeElement === doc.querySelector(".dc-ask-input")'), `${tag}: Ask the agent focuses the ask bar`);
    const asked = (await value('.dc-ask-input')) ?? '';
    check(asked.length > 0 && !asked.includes('<'), `${tag}: the ask bar names the part in words, no markup (${asked})`);
    check(!(await visible(BODY)), `${tag}: the panel steps aside for the ask bar`);
    await p.shot(`${tag}-6-ask`);
    await p.clearRoutes();
    await p.close();
  }
};
