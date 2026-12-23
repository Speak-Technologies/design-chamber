// Visual scenario for Phase 4 WP-S-C (Review updates): the page at 1400 px and the rail at 320 and 480 px, light and
// dark. The system page's More menu offers "Review updates (5 designs)" only when designs are out of date; the sheet
// lists them with a tick each (all ticked), says in plain words what each would change, Update runs it a few at a time
// with a progress bar, a skipped design is named with its reason, Undo puts the batch back (one design refused with its
// sentence), closing the sheet leaves a notice with Undo, a failure part way names how far it got, and the empty, error
// and root-changed states each say their sentence. DC_REVIEW_ONLY=<tag regex> limits the variants.

const FAKE = 'window.frames[0].__dcFake';
const SHEET = '.dc-review';
const text = (p, selector) => p.guest(`return (doc.querySelector(${JSON.stringify(selector)})?.textContent ?? '').replace(/\\s+/g, ' ').trim()`);
const noOverflow = (p) => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
const surfaceName = (surface) => (surface === 'panel' ? 'rail' : 'page');
const menuItem = (p, label) => p.click('.dc-popup [role="menuitem"]', { text: label });
const menuLabels = (p) => p.guest('return [...doc.querySelectorAll(".dc-popup [role=\\"menuitem\\"]")].map((n) => n.textContent.trim()).join("|")');
const hook = (p, call) => p.host(`${FAKE}.reviewUpdates.${call}`);
const log = async (p) => JSON.parse(await p.host(`JSON.stringify(${FAKE}.reviewUpdates.log())`));
const sheetOpen = (p) => p.guest(`return !!doc.querySelector(${JSON.stringify(SHEET)})`);
const footButtons = (p) => p.guest(`return [...doc.querySelectorAll("${SHEET} .dc-sheet-foot .oc-sdk-btn")].map((b) => b.textContent.trim()).join("|")`);

const openList = async (p, surface) => {
  if (surface === 'panel') await p.click('.dc-rail-head .dc-iconbtn[aria-label="Design systems"]');
  else await p.click('.dc-library-bar .oc-sdk-btn', { text: 'Design systems' });
};

const openSystem = async (h, p, surface, id, tag) => {
  await openList(p, surface);
  await h.checkSoon(() => p.guest('return doc.querySelectorAll(".dc-sys[data-id]").length >= 5'), `${tag}: the list is up`);
  await p.click(`.dc-sys[data-id="${id}"] .dc-sys-main`);
  await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-syspg[data-state=\\"ready\\"]")'), `${tag}: the system page loads`);
  await p.settle(500);
};

const openSheet = async (h, p, tag, label = 'Review updates (') => {
  await p.click('.dc-syspg-tools .dc-iconbtn[aria-label="More"]');
  await p.settle(200);
  console.log('  menu:', await menuLabels(p));
  await menuItem(p, label);
  await h.checkSoon(() => sheetOpen(p), `${tag}: the sheet opens`);
};

const reviewReady = (h, p, tag) => h.checkSoon(() => p.guest(`return !!doc.querySelector("${SHEET} .dc-review-row[data-slug]")`), `${tag}: the designs are listed`);
const foot = (p) => text(p, `${SHEET} .dc-sheet-foot`);

const flow = async (h, surface, width, theme) => {
  const tag = `review-${surfaceName(surface)}-${width}-${theme}`;
  const p = await h.openPage({ width, height: 900, surface, theme, label: tag });
  console.log(tag);
  await h.listReady(p);

  // ---- a system with nothing out of date offers nothing
  await openSystem(h, p, surface, 'harbor', tag);
  await p.click('.dc-syspg-tools .dc-iconbtn[aria-label="More"]');
  h.check(!(await menuLabels(p)).includes('Review updates'), `${tag}: no designs out of date, no menu entry (${await menuLabels(p)})`);
  await p.key('Escape');
  await p.close();

  // ---- the entry, the review
  const q = await h.openPage({ width, height: 900, surface, theme, label: `${tag}-b` });
  await h.listReady(q);
  await openSystem(h, q, surface, 'tidepool', tag);
  await q.click('.dc-syspg-tools .dc-iconbtn[aria-label="More"]');
  h.check((await menuLabels(q)).includes('Review updates (5 designs)'), `${tag}: the menu offers Review updates (5 designs) (${await menuLabels(q)})`);
  await q.key('Escape');
  await q.settle(150);
  await openSheet(h, q, tag);
  await reviewReady(h, q, tag);
  await q.settle(300);
  const rows = await q.guest(`return doc.querySelectorAll("${SHEET} .dc-review-row[data-slug]").length`);
  h.check(rows === 5, `${tag}: five designs are listed (${rows})`);
  const ticked = await q.guest(`return [...doc.querySelectorAll("${SHEET} .dc-review-row [aria-checked]")].filter((n) => n.getAttribute("aria-checked") === "true").length`);
  h.check(ticked === 5, `${tag}: every design starts ticked (${ticked})`);
  const first = await text(q, `${SHEET} .dc-review-row[data-slug="pricing"]`);
  h.check(first.includes('Pricing page') && first.includes('12 tokens change, 2 overrides kept.') && first.includes('On revision 7. The system is at 9.'), `${tag}: a row says what changes in plain words (${first})`);
  h.check((await text(q, SHEET)).includes('Each design is saved as a version first'), `${tag}: it says each design is versioned first`);
  h.check((await foot(q)).includes('5 of 5 designs ticked.') && (await foot(q)).includes('Update 5 designs'), `${tag}: the footer counts the ticks (${await foot(q)})`);
  h.check(await noOverflow(q), `${tag}: nothing scrolls sideways`);
  await q.shot(`${tag}-1-review`);

  // ---- ticks
  await q.click(`${SHEET} .dc-review-row[data-slug="settings"] .oc-sdk-check`);
  await h.checkSoon(async () => (await foot(q)).includes('4 of 5 designs ticked.') && (await foot(q)).includes('Update 4 designs'), `${tag}: unticking one changes the footer and the button (${await foot(q)})`);
  await q.click(`${SHEET} .dc-review-grouphead .oc-sdk-btn`, { text: 'Tick all' });
  await h.checkSoon(async () => (await foot(q)).includes('Update 5 designs'), `${tag}: Tick all ticks them again`);
  await q.click(`${SHEET} .dc-review-grouphead .oc-sdk-btn`, { text: 'Untick all' });
  await h.checkSoon(async () => (await foot(q)).includes('Tick at least one design.'), `${tag}: nothing ticked says why Update is off (${await foot(q)})`);
  const disabled = await q.guest(`return [...doc.querySelectorAll("${SHEET} .dc-sheet-foot .oc-sdk-btn")].find((b) => b.textContent.includes("Update"))?.disabled === true`);
  h.check(disabled, `${tag}: Update is disabled with nothing ticked`);
  await q.shot(`${tag}-2-none`);
  await q.click(`${SHEET} .dc-review-grouphead .oc-sdk-btn`, { text: 'Tick all' });

  // ---- a failure on the first request keeps the ticks
  await hook(q, "failApplyAfter(0, 'The service did not answer. Try again.')");
  await q.click(`${SHEET} .dc-sheet-foot .oc-sdk-btn`, { text: 'Update 5 designs' });
  await h.checkSoon(async () => (await text(q, SHEET)).includes('The service did not answer. Try again.'), `${tag}: a failure says what happened (${await text(q, SHEET)})`);
  h.check((await text(q, SHEET)).includes('Nothing was changed') && (await foot(q)).includes('Update 5 designs'), `${tag}: nothing changed, the ticks are kept (${await foot(q)})`);
  h.check((await text(q, SHEET)).includes('Check the designs again'), `${tag}: a way forward is offered next to the failure`);
  await q.shot(`${tag}-3-failed`);
  await hook(q, 'failApplyAfter(null)');

  // ---- update: one design is skipped with its reason
  await hook(q, "skipOnUpdate(['pricing'], 'Pricing page changed while you were reviewing.')");
  await q.click(`${SHEET} .dc-sheet-foot .oc-sdk-btn`, { text: 'Update 5 designs' });
  await h.checkSoon(async () => (await text(q, SHEET)).includes('Updated 4 designs. 1 skipped.'), `${tag}: the result says how many were updated and skipped (${await text(q, SHEET)})`);
  const skipped = await text(q, `${SHEET} .dc-review-group[data-group="skipped"]`);
  h.check(skipped.includes('Pricing page') && skipped.includes('Pricing page changed while you were reviewing.'), `${tag}: the skipped design is named with its reason (${skipped})`);
  h.check((await footButtons(q)) === 'Undo|Done', `${tag}: the footer offers Undo and Done (${await footButtons(q)})`);
  const sent = (await log(q)).applies;
  h.check(sent.length === 2 && sent[1].revision === 9 && sent[1].slugs.length === 5, `${tag}: the retry went out as one request at the reviewed revision (${JSON.stringify(sent.at(-1))})`);
  h.check(await noOverflow(q), `${tag}: nothing scrolls sideways after the update`);
  await q.shot(`${tag}-4-updated`);

  // ---- undo: one design is refused with its sentence
  await hook(q, "refuseOnUndo(['checkout-flow'], 'Checkout flow changed since the update.')");
  await q.click(`${SHEET} .dc-sheet-foot .oc-sdk-btn`, { text: 'Undo' });
  await h.checkSoon(async () => (await text(q, SHEET)).includes('Put back 3 designs. 1 couldn’t be put back.'), `${tag}: undo says how many are back (${await text(q, SHEET)})`);
  h.check((await text(q, `${SHEET} .dc-review-group[data-group="undo-skipped"]`)).includes('Checkout flow changed since the update.'), `${tag}: the refused design is named with its sentence`);
  h.check((await footButtons(q)) === 'Done', `${tag}: after Undo only Done is left (${await footButtons(q)})`);
  await q.shot(`${tag}-5-undone`);
  await q.click(`${SHEET} .dc-sheet-foot .oc-sdk-btn`, { text: 'Done' });
  await h.checkSoon(async () => !(await sheetOpen(q)), `${tag}: Done closes the sheet`);
  await hook(q, 'refuseOnUndo([], "")');

  // ---- the menu count follows
  await q.click('.dc-syspg-tools .dc-iconbtn[aria-label="More"]');
  await h.checkSoon(async () => (await menuLabels(q)).includes('Review updates (4 designs)'), `${tag}: the count follows what is left (${await menuLabels(q)})`);
  await q.key('Escape');

  // ---- closing the sheet after an update leaves a notice with Undo
  await hook(q, 'skipOnUpdate([], "")');
  await hook(q, 'setPlan("tidepool", null)');
  await openSheet(h, q, tag);
  await reviewReady(h, q, tag);
  await q.click(`${SHEET} .dc-sheet-foot .oc-sdk-btn`, { text: 'Update 5 designs' });
  await h.checkSoon(async () => (await text(q, SHEET)).includes('Updated 5 designs.'), `${tag}: a clean run says Updated 5 designs`);
  await q.click(`${SHEET} .dc-sheet-foot .oc-sdk-btn`, { text: 'Done' });
  await h.checkSoon(async () => (await text(q, '.dc-notices')).includes('Updated 5 designs.'), `${tag}: the page keeps a notice after the sheet closes (${await text(q, '.dc-notices')})`);
  await q.shot(`${tag}-6-notice`);
  await q.click('.dc-notices .oc-sdk-btn', { text: 'Undo' });
  await h.checkSoon(async () => (await text(q, '.dc-notices')).includes('Put back 5 designs.'), `${tag}: Undo from the notice puts the batch back (${await text(q, '.dc-notices')})`);

  await q.settle(600);
  // ---- a long run: progress, then a failure part way names how far it got
  await hook(q, 'longPlan("tidepool", 12)');
  await hook(q, 'slow(700)');
  await hook(q, "failApplyAfter(1, 'The service did not answer. Try again.')");
  await openSheet(h, q, tag);
  await h.checkSoon(async () => (await q.guest(`return doc.querySelectorAll("${SHEET} .dc-review-row[data-slug]").length`)) === 12, `${tag}: twelve designs are listed`);
  await q.shot(`${tag}-7-long`);
  await q.click(`${SHEET} .dc-sheet-foot .oc-sdk-btn`, { text: 'Update 12 designs' });
  await h.checkSoon(() => q.guest(`return !!doc.querySelector("${SHEET} .oc-sdk-progress")`), `${tag}: a progress bar shows while it runs`);
  h.check((await text(q, SHEET)).includes('Updating 12 designs…'), `${tag}: the sentence says what is happening (${await text(q, SHEET)})`);
  h.check((await footButtons(q)).includes('Updating'), `${tag}: the button is busy and cannot be pressed twice`);
  await q.shot(`${tag}-8-running`);
  await h.checkSoon(async () => (await text(q, SHEET)).includes('5 of 12 done') || (await text(q, SHEET)).includes('Updated 5 of 12 designs.'), `${tag}: the bar counts finished designs (${await text(q, SHEET)})`);
  await h.checkSoon(async () => (await text(q, SHEET)).includes('Updated 5 of 12 designs. The service did not answer. Try again.'), `${tag}: a failure part way names how far it got (${await text(q, SHEET)})`);
  const notUpdated = await q.guest(`return doc.querySelectorAll("${SHEET} .dc-review-group[data-group='not-tried'] .dc-review-row").length`);
  h.check(notUpdated === 7, `${tag}: the other seven are named as not updated (${notUpdated})`);
  await q.shot(`${tag}-9-stopped`);
  await q.click(`${SHEET} .dc-sheet-foot .oc-sdk-btn`, { text: 'Done' });
  await hook(q, 'failApplyAfter(null)');
  await hook(q, 'slow(0)');

  // ---- closing while it runs stops after the group in flight and still offers Undo
  await hook(q, 'longPlan("tidepool", 12)');
  await hook(q, 'slow(500)');
  await openSheet(h, q, tag);
  await h.checkSoon(async () => (await q.guest(`return doc.querySelectorAll("${SHEET} .dc-review-row[data-slug]").length`)) === 12, `${tag}: twelve designs are listed again`);
  await q.click(`${SHEET} .dc-sheet-foot .oc-sdk-btn`, { text: 'Update 12 designs' });
  await h.checkSoon(() => q.guest(`return !!doc.querySelector("${SHEET} .oc-sdk-progress")`), `${tag}: it is running`);
  await q.key('Escape');
  await h.checkSoon(async () => !(await sheetOpen(q)), `${tag}: Escape closes the sheet while it runs`);
  await h.checkSoon(async () => (await text(q, '.dc-notices')).includes('Updated 5 designs.'), `${tag}: the run stops after the group in flight and the notice offers Undo (${await text(q, '.dc-notices')})`);
  const after = (await log(q)).applies.length;
  await q.settle(1500);
  h.check((await log(q)).applies.length === after, `${tag}: no further request went out after the sheet closed (${after} then ${(await log(q)).applies.length})`);
  await hook(q, 'slow(0)');

  // ---- nothing to update (the count on the page was stale)
  await hook(q, 'setPlan("tidepool", { rows: [] })');
  await openSheet(h, q, tag);
  await h.checkSoon(async () => (await text(q, SHEET)).includes('Every design is up to date with this system.'), `${tag}: nothing to update says so (${await text(q, SHEET)})`);
  h.check((await footButtons(q)) === 'Close', `${tag}: the empty sheet has one button`);
  await q.shot(`${tag}-10-empty`);
  await q.click(`${SHEET} .dc-sheet-foot .oc-sdk-btn`, { text: 'Close' });

  // ---- the service can't answer: the way forward is Try again
  await hook(q, 'setPlan("tidepool", null)');
  await hook(q, "failAll('The service did not answer. Try again.')");
  await openSheet(h, q, tag);
  await h.checkSoon(async () => (await text(q, SHEET)).includes('Couldn’t check the designs.'), `${tag}: a failed read says what happened (${await text(q, SHEET)})`);
  h.check((await footButtons(q)).includes('Try again') && (await text(q, SHEET)).includes('Nothing was changed.'), `${tag}: Try again is offered and nothing was changed`);
  await q.shot(`${tag}-11-error`);
  await hook(q, 'failAll(null)');
  await q.click(`${SHEET} .dc-sheet-foot .oc-sdk-btn`, { text: 'Try again' });
  await reviewReady(h, q, tag);
  h.check(true, `${tag}: Try again reads the designs again`);

  // ---- the Designs folder changed
  await hook(q, "failApplyAfter(0, 'Your Designs folder changed. Nothing was changed.')");
  await q.click(`${SHEET} .dc-sheet-foot .oc-sdk-btn`, { text: 'Update 5 designs' });
  await h.checkSoon(async () => (await text(q, SHEET)).includes('Your Designs folder changed. Nothing was changed.'), `${tag}: a root change says so (${await text(q, SHEET)})`);
  h.check((await footButtons(q)) === 'Close', `${tag}: a root change leaves only Close`);
  await q.shot(`${tag}-12-root`);
  await q.key('Escape');
  await h.checkSoon(async () => !(await sheetOpen(q)), `${tag}: Escape closes the sheet`);
  await hook(q, 'failApplyAfter(null)');
  await q.close();
};

export const run = async (h) => {
  const only = process.env.DC_REVIEW_ONLY ? new RegExp(process.env.DC_REVIEW_ONLY) : null;
  const go = (tag, fn) => (only && !only.test(tag) ? Promise.resolve() : fn());
  for (const theme of ['light', 'dark']) {
    await go(`page-1400-${theme}`, () => flow(h, 'page', 1400, theme));
    for (const width of [320, 480]) await go(`rail-${width}-${theme}`, () => flow(h, 'panel', width, theme));
  }
};
