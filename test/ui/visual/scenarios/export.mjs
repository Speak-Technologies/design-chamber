// Visual scenario for picture export (Phase 3 WP-B, documentation/specs/phase-3-ways-out.md §14, technical design AD-1,
// §8): page 1400, rail 480 and 320, dark and light, and a phone at 390. On the coffee canvas: the entry (the toolbar's
// Export menu on the page, More actions on the rail), the sheet (What, Sizes, Length, Scale, the summary, no sideways
// scroll), Whole wall and its scale, no size ticked, the running notice with Cancel pressed twice, the saved notice with
// Show in folder and the " (2)" name, a partial result, nothing rendered with Run check, the PDF sheet with Include
// comments, a board's ⋯ in one click, a saved version from the Versions drawer (B14-3), and a page design in one click.
// The full walk of the other states (busy, queue full, too large, service silent, restarted, deleted, Chrome missing)
// runs on page-1400-dark and rail-320-dark. A phone shows none of the entries. DC_EXPORT_ONLY=<tag regex> limits variants.

const SLUG = 'coffee-subscription';
const PAGE_SLUG = 'northwind-pricing';
const MENU = '.dc-popup[role="menu"]';
const SHEET = '.dc-export-sheet';

export const run = async (helpers) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, sleep } = helpers;
  const only = process.env.DC_EXPORT_ONLY ? new RegExp(process.env.DC_EXPORT_ONLY) : null;
  const variants = [
    ['page', 1400, 'dark', true],
    ['page', 1400, 'light', false],
    ['rail', 480, 'dark', false],
    ['rail', 480, 'light', false],
    ['rail', 320, 'dark', true],
    ['rail', 320, 'light', false],
    ['phone', 390, 'dark', false],
  ];

  for (const [kind, width, theme, full] of variants) {
    const tag = `${kind}-${width}-${theme}-export`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const page = kind === 'page';
    const phone = kind === 'phone';
    const p = phone
      ? await openPage({ ...PHONE, surface: 'page', theme, label: tag })
      : await openPage({ width, height: page ? 900 : 780, surface: page ? 'page' : 'panel', theme, label: tag });

    const q = (selector) => JSON.stringify(selector);
    const fake = (expr) => p.guest(`return win.__dcFake.exports.${expr}`);
    const text = (selector) => p.guest(`return doc.querySelector(${q(selector)})?.textContent?.trim() ?? null`);
    const visible = (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); return !!n && !n.hidden && n.getClientRects().length > 0 && getComputedStyle(n).display !== 'none'`);
    const noOverflow = () => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
    const sheetFits = () => p.guest(`const s = doc.querySelector('${SHEET} .dc-sheet-panel'); if (!s) return false; const r = s.getBoundingClientRect(); return r.left >= -0.5 && r.right <= win.innerWidth + 0.5 && s.scrollWidth <= s.clientWidth + 1 && s.querySelector('.dc-sheet-body').scrollWidth <= s.querySelector('.dc-sheet-body').clientWidth + 1`);
    const menuLabels = () => p.guest(`return [...doc.querySelectorAll('${MENU} [role=menuitem] .oc-sdk-option-label')].map((n) => n.textContent).join('|')`);
    const notice = () => text('.dc-export-notice .oc-sdk-banner-title');
    const summary = () => text(`${SHEET} .dc-export-summary`);
    const openMenuFor = async () => {
      if (page) await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Export' });
      else await p.click('.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]');
      await p.waitFor(`return !!doc.querySelector(${q(MENU)})`, 'the menu');
    };
    const openSheetFor = async (which) => {
      await openMenuFor();
      await p.click(`${MENU} [role=menuitem]`, { text: page ? (which === 'pdf' ? 'PDF…' : 'Pictures (PNG)…') : which === 'pdf' ? 'Export PDF…' : 'Export pictures…' });
      await p.waitFor(`return !!doc.querySelector('${SHEET} .dc-export-radio')`, 'the export sheet');
      await checkSoon(async () => !((await summary()) ?? '').startsWith('Working'), `${tag}: the sheet's summary arrives`);
    };
    const pickRadio = (label) => p.click(`${SHEET} .dc-export-option`, { text: label });
    const pressExport = () => p.click(`${SHEET} .dc-sheet-foot .oc-sdk-btn[data-emphasis="primary"]`);
    const closeSheet = () => p.click(`${SHEET} .dc-sheet-foot .oc-sdk-btn`, { text: 'Cancel' });
    const waitNotice = async (prefix, what) => {
      await checkSoon(async () => ((await notice()) ?? '').startsWith(prefix), `${tag}: ${what}`, 10000);
      const said = await notice();
      if (!(said ?? '').startsWith(prefix)) console.log(`    notice reads: ${said}`);
    };
    const dismiss = async () => {
      if (await visible('.dc-export-notice .oc-sdk-btn[data-variant="ghost"]')) await p.click('.dc-export-notice .oc-sdk-btn', { text: 'Dismiss' });
      await checkSoon(async () => !(await visible('.dc-export-notice')), `${tag}: the notice goes`);
    };

    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p);
    await thumbsReady(p);
    if (phone) await p.waitFor('return doc.querySelector(".dc-app")?.dataset.variant === "phone-page"', 'the phone layout');
    await p.click(page ? `.dc-card[data-slug="${SLUG}"] .dc-card-main` : `.dc-row[data-slug="${SLUG}"] .dc-row-main`);
    await wallReady(p, page ? 6 : 1);
    await p.settle(400);

    // ---- a phone: nothing to export from here
    if (phone) {
      await openMenuFor();
      const labels = await menuLabels();
      check(!/Export pictures|Export PDF|Export ZIP|Export slides/.test(labels), `${tag}: More actions has no export entries (${labels})`);
      await p.shot(`${tag}-0-menu`);
      await p.key('Escape', { focus: MENU });
      await p.close();
      await sleep(100);
      continue;
    }

    // ---- 1. the entry
    await openMenuFor();
    const labels = await menuLabels();
    // Hand off… (Phase 3 item 16) closes the menu after a separator.
    if (page) check(labels === 'Export ZIP|Export screen as HTML…|Pictures (PNG)…|PDF…|Slides (PPTX)…|Hand off…', `${tag}: Export lists ZIP, HTML, then Pictures, PDF and Slides (${labels})`);
    else check(labels.includes('Export screen as HTML…|Export pictures…|Export PDF…|Export slides…'), `${tag}: More actions has Export pictures…, Export PDF… and Export slides… after the HTML export (${labels})`);
    await p.shot(`${tag}-1-menu`);
    await p.key('Escape', { focus: MENU });

    // ---- 2. the sheet
    await openSheetFor('png');
    check(await sheetFits(), `${tag}: the sheet fits with no sideways scroll`);
    check(await noOverflow(), `${tag}: no horizontal overflow`);
    check((await text(`${SHEET} .dc-sheet-title`)) === 'Export pictures', `${tag}: titled Export pictures`);
    check(((await summary()) ?? '') === '6 pictures in one ZIP, about 8.4 MB', `${tag}: the summary counts 3 screens at 2 sizes (${await summary()})`);
    await p.shot(`${tag}-2-sheet`);

    await pickRadio('Whole wall');
    await checkSoon(async () => ((await summary()) ?? '').includes('at 32% so it fits'), `${tag}: Whole wall says its scale (${await summary()})`);
    check(!(await visible(`${SHEET} [data-look="checks"]`)), `${tag}: Whole wall hides Sizes`);
    await p.shot(`${tag}-3-wall`);
    await pickRadio('Every screen');
    await p.click(`${SHEET} .dc-export-check[data-size="laptop"] .oc-sdk-check`);
    await p.click(`${SHEET} .dc-export-check[data-size="phone"] .oc-sdk-check`);
    await checkSoon(async () => (await text(`${SHEET} .dc-export-problem`)) === 'Tick at least one size.', `${tag}: no size ticked says so`);
    check(await p.guest(`return doc.querySelector('${SHEET} .dc-sheet-foot .oc-sdk-btn[data-emphasis="primary"]').disabled`), `${tag}: and Export is off`);
    await p.shot(`${tag}-4-no-size`);
    await p.click(`${SHEET} .dc-export-check[data-size="laptop"] .oc-sdk-check`);
    await p.click(`${SHEET} .dc-export-check[data-size="phone"] .oc-sdk-check`);
    await checkSoon(async () => ((await summary()) ?? '').startsWith('6 pictures'), `${tag}: ticked again, the summary is back`);

    // ---- 3. running, Cancel pressed twice
    await p.guest('win.__dcFake.exports.hold(true)');
    await pressExport();
    await checkSoon(async () => !(await visible(SHEET)), `${tag}: the sheet closes once the export starts`);
    await waitNotice('Exporting pictures…', 'the progress notice says what is being made');
    check(((await text('.dc-export-notice .oc-sdk-progress-label')) ?? '').includes('Picture 1 of 6'), `${tag}: and the bar says how far, in other words (${await text('.dc-export-notice .oc-sdk-progress-label')})`);
    check(await visible('.dc-export-notice .oc-sdk-progress, .dc-export-notice .dc-export-progress'), `${tag}: with a progress bar`);
    check(await noOverflow(), `${tag}: no horizontal overflow with the notice`);
    await p.shot(`${tag}-5-running`);
    await p.click('.dc-export-notice .oc-sdk-btn', { text: 'Cancel export' });
    await p.guest(`doc.querySelector('.dc-export-notice .oc-sdk-btn')?.click()`);
    await p.guest('win.__dcFake.exports.hold(false)');
    await waitNotice('Export cancelled.', 'Cancel says Export cancelled.');
    check((await fake('cancels()')) === 1, `${tag}: a second press sends nothing more (${await fake('cancels()')} cancel)`);
    await p.shot(`${tag}-6-cancelled`);
    await dismiss().catch(() => undefined);

    // ---- 4. saved, then saved again with " (2)"
    for (const round of [1, 2]) {
      await openSheetFor('png');
      await pressExport();
      await waitNotice('Export saved', `round ${round} ends in Export saved`);
      if (round === 1) await dismiss();
    }
    const path = await text('.dc-export-notice .dc-export-path');
    check(path?.endsWith('coffee-subscription-pictures (2).zip') ?? false, `${tag}: the second file gets " (2)" (${path})`);
    check(await visible('.dc-export-notice .oc-sdk-btn[data-variant="default"]'), `${tag}: Show in folder is there`);
    await p.shot(`${tag}-7-saved`);
    await p.click('.dc-export-notice .oc-sdk-btn', { text: 'Show in folder' });
    await dismiss();

    // ---- 5. a partial result, then nothing rendered
    await p.guest(`win.__dcFake.exports.endNext('partial')`);
    await openSheetFor('png');
    await pressExport();
    await waitNotice('Saved, 2 pictures couldn’t be made', 'a partial result names the count');
    await p.click('.dc-export-details summary');
    await p.settle(150);
    check(((await text('.dc-export-details ul')) ?? '').includes('Checkout at Phone'), `${tag}: the details list which ones`);
    await p.shot(`${tag}-8-partial`);
    await dismiss();
    await p.guest(`win.__dcFake.exports.endNext('none')`);
    await openSheetFor('png');
    await pressExport();
    await waitNotice('Nothing was saved', 'nothing rendered says so');
    check(((await text('.dc-export-notice .dc-export-lines')) ?? '') === 'Nothing could be rendered. Run Check to see why.', `${tag}: with the service's sentence`);
    check(await visible('.dc-export-notice .oc-sdk-btn[data-variant="default"]'), `${tag}: and Run check`);
    await p.shot(`${tag}-9-nothing`);
    await dismiss();

    // ---- 6. the PDF sheet
    await openSheetFor('pdf');
    check((await text(`${SHEET} .dc-sheet-title`)) === 'Export PDF', `${tag}: titled Export PDF`);
    check(!(await p.guest(`return [...doc.querySelectorAll('${SHEET} .dc-export-option-label')].some((n) => n.textContent === 'Whole wall')`)), `${tag}: no Whole wall for a PDF`);
    check(await visible(`${SHEET} .dc-export-comments`), `${tag}: Include comments is offered`);
    check(!(await p.guest(`return doc.querySelector('${SHEET} .dc-export-comments .oc-sdk-check')?.getAttribute('aria-checked') !== 'false'`)), `${tag}: off by default`);
    check(((await summary()) ?? '').startsWith('1 PDF, 6 pages'), `${tag}: the PDF summary (${await summary()})`);
    await p.shot(`${tag}-10-pdf`);
    await closeSheet();

    // ---- 6b. slides (PPTX): Size, two switches, the pictures note; three clicks from the page, in the Export menu
    await openMenuFor();
    await p.click(`${MENU} [role=menuitem]`, { text: page ? 'Slides (PPTX)…' : 'Export slides…' });
    await p.waitFor(`return !!doc.querySelector('${SHEET} .dc-export-select')`, 'the slides sheet');
    await checkSoon(async () => !((await summary()) ?? '').startsWith('Working'), `${tag}: the slides summary arrives`);
    check((await text(`${SHEET} .dc-sheet-title`)) === 'Export slides', `${tag}: titled Export slides`);
    check((await summary()) === '3 slides at Laptop (1280 × 800)', `${tag}: the summary counts slides at the size (${await summary()})`);
    check(((await text(`${SHEET} .dc-export-note`)) ?? '') === 'Slides are pictures of each screen. Text isn’t editable in PowerPoint.', `${tag}: and says they are pictures`);
    check(!(await p.guest(`return !!doc.querySelector('${SHEET} .dc-export-option, ${SHEET} [data-look="checks"], ${SHEET} .dc-export-comments')`)), `${tag}: none of the picture choices show`);
    check((await p.guest(`return [...doc.querySelectorAll('${SHEET} .dc-export-switches .oc-sdk-check')].map((n) => n.getAttribute('aria-checked')).join()`)) === 'false,true', `${tag}: Include directions is off and Speaker notes is on`);
    check(await sheetFits(), `${tag}: the slides sheet fits with no sideways scroll`);
    await p.shot(`${tag}-10b-slides`);
    // The Size select is the kit's; a native pick through its listbox is covered by the model tests, here the switches and the request.
    await p.click(`${SHEET} .dc-export-switches .dc-export-check:nth-child(1) .oc-sdk-check`);
    await p.click(`${SHEET} .dc-export-switches .dc-export-check:nth-child(2) .oc-sdk-check`);
    await pressExport();
    await waitNotice('Export saved', 'the slides export saves');
    const deck = (await fake('started()')).at(-1);
    check(deck.kind === 'pptx' && deck.options.viewport === 'laptop' && deck.options.includeDirections === true && deck.options.notes === false, `${tag}: the request carries size, directions and notes (${JSON.stringify(deck?.options)})`);
    check(((await text('.dc-export-notice .dc-export-lines')) ?? '').includes('Text isn’t editable in PowerPoint') || ((await text('.dc-export-notice .dc-export-lines')) ?? '').includes("Text isn't editable in PowerPoint"), `${tag}: the saved notice repeats the pictures note`);
    check(((await text('.dc-export-notice .dc-export-path')) ?? '').endsWith('.pptx'), `${tag}: the file is a .pptx`);
    await p.shot(`${tag}-10c-slides-saved`);
    await dismiss();
    // Next time the sheet starts where this one ended.
    await openMenuFor();
    await p.click(`${MENU} [role=menuitem]`, { text: page ? 'Slides (PPTX)…' : 'Export slides…' });
    await p.waitFor(`return !!doc.querySelector('${SHEET} .dc-export-select')`, 'the slides sheet again');
    await p.settle(200);
    check((await p.guest(`return [...doc.querySelectorAll('${SHEET} .dc-export-switches .oc-sdk-check')].map((n) => n.getAttribute('aria-checked')).join()`)) === 'true,false', `${tag}: the switches come back as they were left`);
    await closeSheet();

    // ---- 7. a board's ⋯, one click
    const before = (await fake('started()')).length;
    // The screen menu shows in Edit mode, on each row's first board.
    await p.guest(`[...doc.querySelectorAll('[role=tab]')].find((n) => n.textContent.trim() === 'Edit')?.click()`);
    await p.click('.dc-label-menu[aria-label^="Actions for screen"]:not([hidden])');
    await p.waitFor(`return !!doc.querySelector(${q(MENU)})`, "the board's menu");
    const boardLabels = await menuLabels();
    check(boardLabels.endsWith('Export picture|Export PDF'), `${tag}: a board's ⋯ ends with Export picture and Export PDF (${boardLabels})`);
    await p.shot(`${tag}-11-board-menu`);
    await p.click(`${MENU} [role=menuitem]`, { text: 'Export picture' });
    await waitNotice('Export saved', 'one click saves');
    await p.settle(800);
    const boardToasts = JSON.parse(await p.host('JSON.stringify(window.__host.toasts.map((t) => t.message))'));
    check(!boardToasts.some((t) => /Couldn.t export|already running/.test(t)), `${tag}: Export picture on a board's ⋯ shows no export error beside the saved notice (${boardToasts.join(' | ')})`);
    const last = (await fake('started()')).at(-1);
    check((await fake('started()')).length === before + 1 && last.options.what.scope === 'screens' && last.options.viewports.length === 1 && last.options.scale === 2 && last.options.length === 'full', `${tag}: that screen at that size, 2x, full length (${JSON.stringify(last?.options)})`);
    await dismiss();

    // ---- 8. a saved version (B14-3)
    if (page) await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Versions' });
    else await p.click('.dc-toolbar-compact .dc-iconbtn[aria-label="Versions"]');
    await p.waitFor('return !!doc.querySelector(".dc-version-more")', 'a version row');
    await p.click('.dc-version-more');
    await p.waitFor(`return !!doc.querySelector(${q(MENU)})`, "a version's menu");
    await p.click(`${MENU} [role=menuitem]`, { text: 'Export pictures…' });
    await p.waitFor(`return !!doc.querySelector('${SHEET} .dc-export-radio')`, 'the version sheet');
    check(/^Export pictures of v\d+$/.test((await text(`${SHEET} .dc-sheet-title`)) ?? ''), `${tag}: the sheet names the version (${await text(`${SHEET} .dc-sheet-title`)})`);
    await p.settle(300);
    await p.shot(`${tag}-12-version`);
    await pressExport();
    await waitNotice('Export saved', 'the version export saves');
    check(/^v\d+$/.test((await fake('started()')).at(-1)?.version ?? ''), `${tag}: the request names the version`);
    check(!(await visible('.dc-sheet[data-variant="full"]')), `${tag}: on the rail the Versions sheet goes so the notice shows`);
    await dismiss();
    if (page && (await visible('.dc-dock'))) await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Versions' });

    // ---- 9. the other states, on one page and one rail
    if (full) {
      // Busy: a job of this design is running.
      await p.guest('win.__dcFake.exports.hold(true)');
      await openSheetFor('png');
      await pressExport();
      await waitNotice('Exporting', 'a held job runs');
      await openSheetFor('png');
      check(((await summary()) ?? '').startsWith('An export of this design is already running.'), `${tag}: busy says so (${await summary()})`);
      check((await text(`${SHEET} .dc-sheet-foot .oc-sdk-btn[data-emphasis="primary"]`)) === 'Exporting…', `${tag}: and the button reads Exporting…`);
      await p.shot(`${tag}-13-busy`);
      await closeSheet();
      await p.guest(`doc.querySelector('.dc-export-notice .oc-sdk-btn')?.click()`);
      await p.guest('win.__dcFake.exports.hold(false)');
      await waitNotice('Export cancelled.', 'the busy job is cancelled');
      await dismiss().catch(() => undefined);

      // Queue full: the start is refused, the choices stay.
      await p.route('POST /export-jobs', { status: 409, body: { error: 'conflict', message: 'Too many exports are waiting. Try again when one finishes.' } });
      await openSheetFor('png');
      await p.click(`${SHEET} .dc-export-option`, { text: 'Visible area' });
      await pressExport();
      await checkSoon(async () => (await text(`${SHEET} .dc-export-outcome .dc-form-error:not(.dc-export-problem)`)) === 'Too many exports are waiting. Try again when one finishes.', `${tag}: queue full is said in the sheet`);
      check(await p.guest(`return [...doc.querySelectorAll('${SHEET} .dc-export-option')].find((n) => n.textContent.includes('Visible area'))?.dataset.on === 'true'`), `${tag}: the choices are kept`);
      await p.shot(`${tag}-14-queue-full`);
      await p.route('POST /export-jobs', null);
      await closeSheet();

      // Too large: refused before any work.
      await p.guest(`win.__dcFake.exports.refuse('too-large')`);
      await openSheetFor('png');
      check(((await summary()) ?? '') === 'This export would be over 500 MB. Export fewer screens or use 1x.', `${tag}: too large says why (${await summary()})`);
      check(await p.guest(`return doc.querySelector('${SHEET} .dc-sheet-foot .oc-sdk-btn[data-emphasis="primary"]').disabled`), `${tag}: and Export is off`);
      await p.shot(`${tag}-15-too-large`);
      await closeSheet();
      await p.guest(`win.__dcFake.exports.refuse(null)`);

      // The service stops answering mid-export, then the job is gone (a restart).
      await p.guest('win.__dcFake.exports.hold(true)');
      await openSheetFor('png');
      await pressExport();
      await waitNotice('Exporting', 'a job runs');
      await p.route('GET /export-jobs/:jobId', { throws: 'The Design Chamber service did not answer.' });
      await checkSoon(async () => ((await text('.dc-export-notice .dc-export-lines')) ?? '').startsWith('Design Chamber’s service isn’t answering'), `${tag}: a silent service is said plainly`, 12000);
      await p.shot(`${tag}-16-silent`);
      await p.guest('win.__dcFake.exports.restart()');
      await p.route('GET /export-jobs/:jobId', null);
      await p.click('.dc-export-notice .oc-sdk-btn', { text: 'Check again' });
      await waitNotice('Export stopped', 'a job the service forgot says it stopped');
      check(((await text('.dc-export-notice .dc-export-lines')) ?? '') === 'The export stopped because Design Chamber restarted. Export again.', `${tag}: with the restart sentence`);
      await p.shot(`${tag}-17-lost`);
      await p.guest('win.__dcFake.exports.hold(false)');
      await p.click('.dc-export-notice .oc-sdk-btn', { text: 'Export again' });
      await waitNotice('Export saved', 'Export again works');
      await p.settle(1600);
      check(((await notice()) ?? '').startsWith('Export saved'), `${tag}: the stopped job does not come back once the new one is saved`);
      await dismiss();

      // Deleted while exporting.
      await p.guest(`win.__dcFake.exports.endNext('deleted')`);
      await openSheetFor('pdf');
      await pressExport();
      await waitNotice('Export didn’t finish', 'a deleted design ends the export');
      check(((await text('.dc-export-notice .dc-export-lines')) ?? '') === 'This design was deleted while exporting.', `${tag}: with the plain sentence`);
      await p.shot(`${tag}-18-deleted`);
      await dismiss();

      // Chrome missing: the entries are off with the reason (Settings is read again on open).
      await p.guest('win.__dcFake.exports.setChrome(null)');
      await p.guest(`doc.querySelector('.dc-toolbar .oc-sdk-btn, .dc-toolbar-compact .dc-iconbtn[aria-label="Back to designs"]')?.click()`);
      await listReady(p);
      await p.click(page ? `.dc-card[data-slug="${SLUG}"] .dc-card-main` : `.dc-row[data-slug="${SLUG}"] .dc-row-main`);
      await wallReady(p, 1);
      await p.settle(400);
      await openMenuFor();
      const reason = await p.guest(`return [...doc.querySelectorAll('${MENU} .dc-menu-reason')].map((n) => n.textContent)`);
      check(reason.length === 3 && reason.every((line) => line === 'Needs Chrome, Edge or Chromium. Choose one in Settings, Browser for thumbnails.'), `${tag}: the picture, PDF and slides entries are off with the reason (${reason.join(' / ')})`);
      check(await p.guest(`return [...doc.querySelectorAll('${MENU} [role=menuitem]')].some((n) => /ZIP/.test(n.textContent) && n.getAttribute('aria-disabled') !== 'true')`), `${tag}: ZIP still works`);
      await p.shot(`${tag}-19-no-chrome`);
      await p.key('Escape', { focus: MENU });
      await p.guest(`win.__dcFake.exports.setChrome('C:/chrome.exe')`);
    }

    // ---- 10. a page design with one size: one click
    if (page || width === 480) {
      await p.guest(`doc.querySelector('.dc-toolbar .oc-sdk-btn, .dc-toolbar-compact .dc-iconbtn[aria-label="Back to designs"]')?.click()`);
      await listReady(p);
      await p.click(page ? `.dc-card[data-slug="${PAGE_SLUG}"] .dc-card-main` : `.dc-row[data-slug="${PAGE_SLUG}"] .dc-row-main`);
      await wallReady(p, 1);
      await p.settle(300);
      await openMenuFor();
      const pageLabels = await menuLabels();
      check(page ? pageLabels.includes('Picture (PNG)|PDF') : pageLabels.includes('Export picture|Export PDF'), `${tag}: a page with one size has no "…" (${pageLabels})`);
      await p.click(`${MENU} [role=menuitem]`, { text: page ? 'Picture (PNG)' : 'Export picture' });
      check(!(await visible(SHEET)), `${tag}: no sheet for one size`);
      await waitNotice('Export saved', 'a page saves in one click');
      check(((await text('.dc-export-notice .dc-export-path')) ?? '').endsWith('northwind-pricing.png'), `${tag}: named after the page`);
      check(await noOverflow(), `${tag}: no horizontal overflow`);
      await p.shot(`${tag}-20-page-design`);
    }

    await p.close();
    await sleep(100);
  }
};
