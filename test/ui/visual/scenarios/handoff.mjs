// Visual scenario for Hand off to a coding chat (Phase 3 WP-J, documentation/specs/phase-3-ways-out.md item 16,
// technical design AD-12 to AD-14): page 1400, rail 480 and 320, dark and light, and a phone at 390. On the coffee
// canvas: the entry (the page's toolbar button and Export menu, the rail's More actions), the sheet (project, Before
// you hand off, the prompt and its counter, no sideways scroll), Start with progress and the started result, the
// viewer's handoff line, then Only what changed on a second handoff. The other states (prompt not sent, chat refused,
// already running, bundle failed with the previous kept, Chrome missing, ZIP) run on page-1400-dark and rail-320-dark.
// DC_HANDOFF_ONLY=<tag regex> limits variants.

const SLUG = 'coffee-subscription';
const MENU = '.dc-popup[role="menu"]';
const SHEET = '.dc-handoff-sheet';
const PROJECT = 'C:\\Users\\you\\Documents\\GitHub\\ember-oak';

export const run = async (helpers) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, sleep } = helpers;
  const only = process.env.DC_HANDOFF_ONLY ? new RegExp(process.env.DC_HANDOFF_ONLY) : null;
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
    const tag = `${kind}-${width}-${theme}-handoff`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const page = kind === 'page';
    const phone = kind === 'phone';
    const p = phone
      ? await openPage({ ...PHONE, surface: 'page', theme, label: tag })
      : await openPage({ width, height: page ? 900 : 780, surface: page ? 'page' : 'panel', theme, label: tag });

    const q = (selector) => JSON.stringify(selector);
    const text = (selector) => p.guest(`return doc.querySelector(${q(selector)})?.textContent?.trim() ?? null`);
    const visible = (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); return !!n && !n.hidden && n.getClientRects().length > 0 && getComputedStyle(n).display !== 'none'`);
    const noOverflow = () => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
    const sheetFits = () => p.guest(`const s = doc.querySelector('${SHEET} .dc-sheet-panel'); if (!s) return false; const r = s.getBoundingClientRect(); return r.left >= -0.5 && r.right <= win.innerWidth + 0.5 && s.querySelector('.dc-sheet-body').scrollWidth <= s.querySelector('.dc-sheet-body').clientWidth + 1`);
    const menuLabels = () => p.guest(`return [...doc.querySelectorAll('${MENU} [role=menuitem] .oc-sdk-option-label')].map((n) => n.textContent).join('|')`);
    const footLabels = () => p.guest(`return [...doc.querySelectorAll('${SHEET} .dc-sheet-foot .oc-sdk-btn')].filter((n) => !n.hidden).map((n) => n.textContent.trim()).join('|')`);
    const runTitle = () => text(`${SHEET} .dc-handoff-run-title`);
    const primary = `${SHEET} .dc-sheet-foot .oc-sdk-btn[data-emphasis="primary"]`;
    const openMore = async () => {
      await p.click(page ? '.dc-toolbar .oc-sdk-btn' : '.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]', page ? { text: 'Export' } : undefined);
      await p.waitFor(`return !!doc.querySelector(${q(MENU)})`, 'the menu');
    };
    const openSheet = async () => {
      if (page) await p.click('.dc-handoff-slot .oc-sdk-btn');
      else {
        await openMore();
        await p.click(`${MENU} [role=menuitem]`, { text: 'Hand off…' });
      }
      await p.waitFor(`return !!doc.querySelector('${SHEET} .dc-handoff-prompt')`, 'the handoff sheet');
      await p.settle(200);
    };
    const closeSheet = async () => {
      if (await visible(SHEET)) await p.key('Escape', { focus: `${SHEET} .dc-sheet-panel` });
      await checkSoon(async () => !(await visible(SHEET)), `${tag}: the sheet closes`);
    };
    const waitRun = async (prefix, what) => {
      await checkSoon(async () => ((await runTitle()) ?? '').startsWith(prefix), `${tag}: ${what}`, 10000);
      const said = await runTitle();
      if (!(said ?? '').startsWith(prefix)) console.log(`    run reads: ${said}`);
    };
    const finish = async () => {
      if (await visible(SHEET)) await p.click(`${SHEET} .dc-sheet-foot .oc-sdk-btn`, { text: 'Done' }).catch(() => closeSheet());
      await checkSoon(async () => !(await visible(SHEET)), `${tag}: Done closes the sheet`);
    };

    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p);
    await thumbsReady(p);
    if (phone) await p.waitFor('return doc.querySelector(".dc-app")?.dataset.variant === "phone-page"', 'the phone layout');
    await p.click(page ? `.dc-card[data-slug="${SLUG}"] .dc-card-main` : `.dc-row[data-slug="${SLUG}"] .dc-row-main`);
    await wallReady(p, page ? 6 : 1);
    await p.settle(400);

    // ---- 1. the entry
    if (page) {
      check((await text('.dc-handoff-slot .oc-sdk-btn')) === 'Hand off', `${tag}: the toolbar has Hand off`);
      await openMore();
      check((await menuLabels()).endsWith('|Hand off…'), `${tag}: the Export menu ends with Hand off… (${await menuLabels()})`);
    } else {
      await openMore();
      const labels = await menuLabels();
      check(labels.includes('Hand off…'), `${tag}: More actions has Hand off… (${labels})`);
      if (!phone) check(labels.includes('Export PDF…|Export slides…|Hand off…'), `${tag}: right after the picture exports`);
    }
    await p.shot(`${tag}-1-entry`);
    await p.key('Escape', { focus: MENU });

    // ---- 2. the sheet
    await openSheet();
    check((await text(`${SHEET} .dc-sheet-title`)) === 'Hand off to a coding chat', `${tag}: titled Hand off to a coding chat`);
    check(await sheetFits(), `${tag}: the sheet fits with no sideways scroll`);
    check(await noOverflow(), `${tag}: no horizontal overflow`);
    check(((await p.guest(`return doc.querySelector('${SHEET} .dc-handoff-prompt').value`)) ?? '').startsWith('Please build the design'), `${tag}: the prompt is filled in`);
    check(((await text(`${SHEET} .dc-handoff-count`)) ?? '') !== '', `${tag}: with a counter`);
    const foot = await footLabels();
    check(phone ? foot === 'Cancel|Copy prompt|Start coding chat' : foot === 'Cancel|Copy prompt|Export ZIP|Start coding chat', `${tag}: the buttons (${foot})`);
    // Focus is in the form (the first control), as in the export sheets, so Close is the last stop of the Tab cycle in both.
    await checkSoon(() => p.guest(`const a = doc.activeElement; return !!a && a.classList.contains('oc-sdk-trigger') && !!a.closest('${SHEET}')`), `${tag}: focus lands on the Project control once the form is there`);
    const trigger = JSON.parse(await p.guest(`const t = doc.querySelector('${SHEET} .dc-handoff-project .oc-sdk-trigger'); const r = t.getBoundingClientRect(); return JSON.stringify({ name: t.getAttribute('aria-label'), labelledby: t.getAttribute('aria-labelledby'), h: Math.round(r.height), w: Math.round(r.width) })`));
    check(trigger.name === 'Project: ember-oak' && trigger.labelledby === null, `${tag}: the Project control is named with what it holds (${trigger.name})`);
    if (phone) check(trigger.h >= 44 && trigger.w >= 200, `${tag}: and is a 44 px target wide enough to read (${trigger.w} x ${trigger.h})`);
    if (kind !== 'page') {
      const rows = await p.guest(`return new Set([...doc.querySelectorAll('${SHEET} .dc-sheet-foot .oc-sdk-btn')].filter((n) => n.getClientRects().length > 0).map((n) => Math.round(n.getBoundingClientRect().top))).size`);
      check(rows <= 2, `${tag}: the footer is ${rows} rows (two at most)`);
    }
    check(!(await p.guest(`return doc.querySelector(${q(primary)}).disabled`)), `${tag}: Start is on with ember-oak chosen`);
    await p.shot(`${tag}-2-sheet`);
    await p.guest(`doc.querySelector('${SHEET} .dc-sheet-body').scrollTop = 9999`);
    await p.settle(100);
    await p.shot(`${tag}-2b-sheet-end`);

    // Copy prompt copies what is in the box.
    await p.click(`${SHEET} .dc-sheet-foot .oc-sdk-btn`, { text: 'Copy prompt' });
    await checkSoon(async () => (await p.host('window.__host.clipboard.length')) > 0, `${tag}: Copy prompt copies`);

    // An empty prompt turns Start off and says why.
    await p.guest(`const a = doc.querySelector('${SHEET} .dc-handoff-prompt'); a.dataset.was = a.value; a.value = '   '; a.dispatchEvent(new Event('input'))`);
    await checkSoon(async () => (await p.guest(`return doc.querySelector(${q(primary)}).disabled`)) && ((await text(`${SHEET} .dc-handoff-reason`)) ?? '') !== '', `${tag}: an empty prompt turns Start off with a reason (${await text(`${SHEET} .dc-handoff-reason`)})`);
    await p.shot(`${tag}-3-empty`);
    await p.guest(`const a = doc.querySelector('${SHEET} .dc-handoff-prompt'); a.value = a.dataset.was; a.dispatchEvent(new Event('input'))`);

    // ---- 3. Start: the bundle's progress, then the started result
    await p.guest('win.__dcFake.exports.hold(true)');
    await p.click(primary);
    await waitRun('Preparing handoff', 'Start shows the bundle being prepared');
    check(await visible(`${SHEET} .oc-sdk-progress, ${SHEET} .dc-export-progress`), `${tag}: with a progress bar`);
    check((await footLabels()).includes('Cancel handoff'), `${tag}: and Cancel handoff`);
    check(await p.guest(`return doc.querySelectorAll('.dc-notices .dc-handoff-notice').length === 0`), `${tag}: the viewer's own notice stays away while the sheet shows the run`);
    await p.shot(`${tag}-4-preparing`);
    await p.guest('win.__dcFake.exports.hold(false)');
    await waitRun('Started a coding chat in ember-oak', 'the chat starts once the bundle is ready');
    const chatTitle = await p.host('window.__host.sessionsStarted.at(-1)?.title');
    check((chatTitle ?? '').startsWith('Build: '), `${tag}: the chat is titled Build: <title> (${chatTitle})`);
    check((await footLabels()).includes('Open chat'), `${tag}: Open chat is offered (${await footLabels()})`);
    await p.shot(`${tag}-5-started`);
    await p.click(`${SHEET} .dc-sheet-foot .oc-sdk-btn`, { text: 'Open chat' });
    await checkSoon(async () => /^ses_started_/.test((await p.host('window.__host.sessionsOpened.at(-1)')) ?? ''), `${tag}: Open chat opens the coding chat`);
    await finish();

    // ---- 4. the viewer's line
    await checkSoon(async () => ((await text('.dc-handoff-strip-text')) ?? '') === 'Handed off to ember-oak', `${tag}: the viewer says Handed off to ember-oak (${await text('.dc-handoff-strip-text')})`);
    check(await noOverflow(), `${tag}: no horizontal overflow with the line`);
    await p.shot(`${tag}-6-line`);

    // ---- 5. Changed since handoff, and Only what changed
    await p.guest(`win.__dcFake.handoff.seed('${SLUG}', { projectDirectory: ${q(PROJECT)}, sessionId: 'ses_started_1', changed: ['Pricing'] })`);
    await p.close();
    await sleep(100);

    const p2 = phone
      ? await openPage({ ...PHONE, surface: 'page', theme, label: `${tag}-again` })
      : await openPage({ width, height: page ? 900 : 780, surface: page ? 'page' : 'panel', theme, label: `${tag}-again` });
    await p2.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p2);
    await thumbsReady(p2);
    if (phone) await p2.waitFor('return doc.querySelector(".dc-app")?.dataset.variant === "phone-page"', 'the phone layout');
    await p2.guest(`win.__dcFake.handoff.seed('${SLUG}', { projectDirectory: ${q(PROJECT)}, sessionId: 'ses_old', changed: ['Pricing'] })`);
    await p2.click(page ? `.dc-card[data-slug="${SLUG}"] .dc-card-main` : `.dc-row[data-slug="${SLUG}"] .dc-row-main`);
    await wallReady(p2, page ? 6 : 1);
    await p2.settle(400);
    const t2 = (selector) => p2.guest(`return doc.querySelector(${q(selector)})?.textContent?.trim() ?? null`);
    await checkSoon(async () => (await t2('.dc-handoff-strip-text')) === 'Changed since handoff', `${tag}: the line says Changed since handoff (${await t2('.dc-handoff-strip-text')})`);
    await p2.shot(`${tag}-7-changed`);
    await p2.click('.dc-handoff-strip .oc-sdk-btn', { text: 'Hand off again' });
    await p2.waitFor(`return !!doc.querySelector('${SHEET} .dc-handoff-prompt')`, 'the handoff sheet again');
    await p2.settle(250);
    check(await p2.guest(`return !!doc.querySelector('${SHEET} .dc-handoff-only')`), `${tag}: Only what changed is offered`);
    check(((await t2(`${SHEET} .dc-handoff-only`)) ?? '').length > 0, `${tag}: with what changed (${await t2(`${SHEET} .dc-handoff-only`)})`);
    await p2.shot(`${tag}-8-only-changed`);

    // ---- 5b. the host made the chat but left it empty (record promptSent false): the line never says "Handed off"
    const emptyChat = async () => {
      const p3 = phone
        ? await openPage({ ...PHONE, surface: 'page', theme, label: `${tag}-empty-chat` })
        : await openPage({ width, height: page ? 900 : 780, surface: page ? 'page' : 'panel', theme, label: `${tag}-empty-chat` });
      await p3.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
      await listReady(p3);
      await thumbsReady(p3);
      if (phone) await p3.waitFor('return doc.querySelector(".dc-app")?.dataset.variant === "phone-page"', 'the phone layout');
      await p3.guest(`win.__dcFake.handoff.seed('${SLUG}', { projectDirectory: ${q(PROJECT)}, sessionId: 'ses_empty', promptSent: false })`);
      await p3.click(page ? `.dc-card[data-slug="${SLUG}"] .dc-card-main` : `.dc-row[data-slug="${SLUG}"] .dc-row-main`);
      await wallReady(p3, page ? 6 : 1);
      await p3.settle(400);
      const t3 = (selector) => p3.guest(`return doc.querySelector(${q(selector)})?.textContent?.trim() ?? null`);
      await checkSoon(async () => (await t3('.dc-handoff-strip-text')) === 'Prompt not sent', `${tag}: an empty chat reads "Prompt not sent" (${await t3('.dc-handoff-strip-text')})`);
      check(!(((await t3('.dc-handoff-strip')) ?? '').includes('Handed off')), `${tag}: and never "Handed off"`);
      const labels = await p3.guest(`return [...doc.querySelectorAll('.dc-handoff-strip .oc-sdk-btn')].map((n) => n.textContent.trim()).join('|')`);
      check(labels === 'Open chat|Copy prompt', `${tag}: with Open chat and Copy prompt (${labels})`);
      const rows = await p3.guest(`const strip = doc.querySelector('.dc-handoff-strip'); const buttons = [...strip.querySelectorAll('.oc-sdk-btn')]; const tops = new Set(buttons.map((n) => Math.round(n.getBoundingClientRect().top))); return { oneLine: tops.size === 1 && strip.getBoundingClientRect().height < buttons[0].getBoundingClientRect().height + 16, overflow: strip.scrollWidth > strip.clientWidth + 1 }`);
      check(!rows.overflow && rows.oneLine, `${tag}: the line stays on one line, nothing overflows (${JSON.stringify(rows)})`);
      await p3.shot(`${tag}-6b-empty-chat`);
      await p3.click('.dc-handoff-strip .oc-sdk-btn', { text: 'Copy prompt' });
      await checkSoon(async () => (await p3.host('window.__host.clipboard.length')) > 0, `${tag}: Copy prompt copies the prompt`);
      await p3.close();
      await sleep(100);
    };

    if (!full) {
      await p2.key('Escape', { focus: `${SHEET} .dc-sheet-panel` });
      await p2.close();
      await sleep(100);
      await emptyChat();
      continue;
    }

    // ---- 6. the other states
    const runTitle2 = () => t2(`${SHEET} .dc-handoff-run-title`);
    const foot2 = () => p2.guest(`return [...doc.querySelectorAll('${SHEET} .dc-sheet-foot .oc-sdk-btn')].filter((n) => !n.hidden).map((n) => n.textContent.trim()).join('|')`);
    const wait2 = async (prefix, what) => {
      await checkSoon(async () => ((await runTitle2()) ?? '').startsWith(prefix), `${tag}: ${what}`, 10000);
      const said = await runTitle2();
      if (!(said ?? '').startsWith(prefix)) console.log(`    run reads: ${said}`);
    };
    const reopen = async () => {
      if (page) await p2.click('.dc-handoff-slot .oc-sdk-btn');
      else {
        await p2.click('.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]');
        await p2.waitFor(`return !!doc.querySelector(${q(MENU)})`, 'the menu');
        await p2.click(`${MENU} [role=menuitem]`, { text: 'Hand off…' });
      }
      await p2.waitFor(`return !!doc.querySelector('${SHEET} .dc-handoff-prompt')`, 'the form again');
      await p2.settle(250);
    };
    // A result with Hand off again uses it; one without (prompt not sent, started) is closed with Done and opened again.
    const again = async () => {
      const labels = await foot2();
      if (labels.includes('Hand off again')) {
        await p2.click(`${SHEET} .dc-sheet-foot .oc-sdk-btn`, { text: 'Hand off again' });
        await p2.waitFor(`return !!doc.querySelector('${SHEET} .dc-handoff-prompt')`, 'the form again');
        await p2.settle(250);
        return;
      }
      await p2.click(`${SHEET} .dc-sheet-foot .oc-sdk-btn`, { text: 'Done' });
      await checkSoon(async () => !(await p2.guest(`return !!doc.querySelector(${q(SHEET)})`)), `${tag}: Done closes the sheet`);
      await reopen();
    };

    // The prompt didn't go: never "Started", Copy prompt leads.
    await p2.host("window.__host.startSent = 'failed'");
    await p2.type(`${SHEET} .dc-handoff-prompt`, 'Build the pricing page first. My own words, not the default.');
    await p2.click(primary);
    await wait2('The prompt wasn’t sent', 'a prompt that did not go says so');
    check((await foot2()).includes('Copy prompt') && (await foot2()).includes('Open chat'), `${tag}: with Copy prompt and Open chat (${await foot2()})`);
    await p2.shot(`${tag}-9-not-sent`);
    await p2.host('window.__host.startSent = null');
    // The sheet is closed and the run panel gone: the viewer's own line copies the prompt that was written, not the default.
    await p2.click(`${SHEET} .dc-sheet-foot .oc-sdk-btn`, { text: 'Done' });
    await checkSoon(async () => !(await p2.guest(`return !!doc.querySelector(${q(SHEET)})`)), `${tag}: Done closes the sheet`);
    await checkSoon(async () => (await t2('.dc-handoff-strip-text')) === 'Prompt not sent', `${tag}: the line reads Prompt not sent (${await t2('.dc-handoff-strip-text')})`);
    await p2.host('window.__host.clipboard.length = 0');
    await p2.click('.dc-handoff-strip .oc-sdk-btn', { text: 'Copy prompt' });
    await checkSoon(async () => (await p2.host('window.__host.clipboard.join(" ")')).includes('My own words, not the default.'), `${tag}: the line's Copy prompt copies what was written (${await p2.host('window.__host.clipboard.join(" ").slice(0, 80)')})`);
    await reopen();

    // The host refuses the chat: the bundle is kept, Try again starts it.
    await p2.host("window.__host.failNext = 'start-session'");
    await p2.click(primary);
    await wait2('Couldn’t start the coding chat', 'a refused chat says so');
    await p2.shot(`${tag}-10-start-failed`);
    await p2.click(`${SHEET} .dc-sheet-foot .oc-sdk-btn`, { text: 'Try again' });
    await wait2('Started a coding chat', 'Try again starts it');
    await again();

    // The bundle fails: the sentence, and the previous folder kept.
    await p2.guest(`win.__dcFake.exports.endNext('save-failed')`);
    await p2.click(primary);
    await wait2('Couldn’t prepare the handoff', 'a failed bundle says so');
    await p2.shot(`${tag}-11-failed`);
    await again();

    // Already running: a held picture export of this design turns Start off with the busy sentence.
    await p2.guest('win.__dcFake.exports.hold(true)');
    await p2.click(primary);
    await wait2('Preparing handoff', 'a held handoff runs');
    await p2.click(`${SHEET} .dc-sheet-foot .oc-sdk-btn`, { text: 'Cancel handoff' });
    await p2.guest('win.__dcFake.exports.hold(false)');
    await wait2('Handoff stopped', 'Cancel stops it');
    check(((await t2(`${SHEET} .dc-handoff-run-lines`)) ?? '').includes('previous handoff folder is unchanged'), `${tag}: and says the previous folder is kept`);
    await p2.shot(`${tag}-12-stopped`);
    await again();

    // Chrome missing: a note, and the handoff still runs.
    await p2.guest('win.__dcFake.exports.setChrome(null)');
    await p2.key('Escape', { focus: `${SHEET} .dc-sheet-panel` });
    await p2.settle(200);
    await reopen();
    check(((await t2(`${SHEET} .dc-handoff-form`)) ?? '').includes('Pictures and copy need Chrome'), `${tag}: Chrome missing is a note, not a block`);
    await p2.shot(`${tag}-13-no-chrome`);

    // ZIP only.
    await p2.click(`${SHEET} .dc-sheet-foot .oc-sdk-btn`, { text: 'Export ZIP' });
    await wait2('Handoff bundle saved', 'the ZIP is saved');
    check(((await t2(`${SHEET} .dc-handoff-path`)) ?? '').endsWith('coffee-subscription-handoff.zip'), `${tag}: with the ZIP's path (${await t2(`${SHEET} .dc-handoff-path`)})`);
    await p2.shot(`${tag}-14-zip`);
    await p2.guest("win.__dcFake.exports.setChrome('C:\\\\Program Files\\\\Google\\\\Chrome\\\\Application\\\\chrome.exe')");
    await p2.close();
    await sleep(100);
    await emptyChat();
  }
};
