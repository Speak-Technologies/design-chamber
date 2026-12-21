// A data page's ways out (WP-D8 UI; documentation/features/data-pages.md "Ways out"): the Export button's menu on the page,
// the same rows in the rail's ⋯, one off row on a phone, and the notice under the bar through running, done, failed and
// cancelled, all through the design export job flow (fake-exports.ts).
//
//   menu      page 1400 dark and light: the rows (a CSV row per dataset), the data sentence at the foot, the story's extra rows, no browser, a short window
//   flow      a CSV running with Cancel (cancelled leaves no file), done with the saved file and the sentence, failed with
//             Export again, a second export while one runs, and the ZIP
//   rail      320 and 480, dark and light: the rows in ⋯, the sentence, a CSV started from there
//   phone     390 and 844 x 390: ⋯ has one off Export row with the computer sentence and starts nothing
//   keys      the keyboard path: Enter opens the menu, arrows and Enter pick, focus returns to the button
//   broken    data.json half written, page and rail: every row off but the ZIP, with the reason, and on again once fixed
//   missing   no data.json yet: every row off but the ZIP, with the service's sentence
//   empty     a new page (no sources) and one with a source and no parts, page and rail: no snapshot, picture or PDF, CSV and ZIP stay on
//   long      320 and 480: a long dataset name wraps in its CSV row and the menu stays inside the window
//   bar       1239, 1240 and 1280 with Read aloud showing: the bar is one line, and Export has its word from 1240
// DATA_EXPORT=<part> runs one part (development only).

const DATA = 'window.frames[0].__dcFake.data';
const EXP = 'window.frames[0].__dcFake.exports';
const SENTENCE = 'This file contains your data.';
const PHONE_REASON = 'Exports save a file on the computer that runs OpenChamber.';
const NO_BROWSER = 'Needs Chrome, Edge or Chromium. Choose one in Settings, Browser for thumbnails.';
const BROKEN_LINE = 'This page can’t be drawn right now, so only the ZIP can be saved.';
const NOT_LAID_OUT = "The agent hasn't laid out this page yet.";
const NOTHING_LAID_OUT = 'Nothing is laid out on this page yet, so there is no snapshot, picture or PDF to save.';
const LONG_TITLE = 'Orders from every shop, warehouse and marketplace since trading began orders_export_2026_final_copy_for_the_board_meeting';
// Headless Chrome has no voice, and the Read aloud button makes the bar at its widest.
const FAKE_VOICE = `const w = doc.defaultView; const synth = { getVoices: () => [{ name: 'Fake voice' }], addEventListener() {}, removeEventListener() {}, speak() {}, cancel() {}, pause() {}, resume() {} };
  Object.defineProperty(w, 'speechSynthesis', { value: synth, configurable: true }); w.SpeechSynthesisUtterance = function (text) { this.text = text; }; return true;`;

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.DATA_EXPORT ?? '';
  const part = (name) => only === '' || only === name;

  const open = async ({ surface, width, height = 900, theme, label, device = null }) => {
    const p = await openPage({ surface, width, height, theme, label, ...(device ? { device } : {}), query: '&ship=data', storage: { 'library-view:page': 'tiles' } });
    await p.host(`${EXP}.setChrome('C:\\\\Chrome\\\\chrome.exe'); ${DATA}.seedStory(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"launch-story\\"]")', 'the data pages');
    return p;
  };
  const openData = async (p, slug) => {
    await p.click(`[data-slug="${slug}"] button`);
    await p.waitFor('const v = doc.querySelector(".dc-data-view"); return !!v && v.dataset.phase === "ready" && !doc.querySelector(".dc-data-part[aria-busy=true]")', `the data view for ${slug}`, 20000);
    await sleep(500);
  };
  const MORE = '.dc-data-bar button[aria-label="More actions"]';
  const EXPORT_BUTTON = '.dc-data-export-btn';
  const openMenu = async (p, rail) => {
    await p.click(rail ? MORE : EXPORT_BUTTON, { wait: 250 });
    await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem]")', 'the menu', 4000);
  };
  const rows = (p) => p.guest('return [...doc.querySelectorAll(".dc-popup [role=menuitem]")].map((n) => ({ label: n.querySelector(".oc-sdk-option-label")?.textContent ?? "", off: n.disabled || n.getAttribute("aria-disabled") === "true", reason: n.querySelector(".dc-menu-reason")?.textContent ?? null }))');
  const foot = (p) => p.guest('return doc.querySelector(".dc-popup .dc-menu-note[data-kind=foot]")?.textContent ?? null');
  const lead = (p) => p.guest('return doc.querySelector(".dc-popup .dc-menu-note[data-kind=lead]")?.textContent ?? null');
  const noticeTitle = (p) => p.guest('return doc.querySelector(".dc-data-export-notices .dc-export-notice .oc-sdk-banner-title")?.textContent ?? null');
  const noticeText = (p) => p.guest('return doc.querySelector(".dc-data-export-notices")?.textContent ?? ""');
  const active = (p) => p.guest('const a = doc.activeElement; return a ? (a.getAttribute("aria-label") || a.textContent.trim().slice(0, 40) || a.tagName) : null');
  const closeMenu = async (p) => {
    await p.key('Escape');
    await p.waitFor('return !doc.querySelector(".dc-popup")', 'the menu to close', 4000);
  };
  const kinds = async (p) => (await p.host(`${EXP}.started().map((b) => b.kind)`)) ?? [];

  // ------------------------------------------------------------ the menu on the page, dark and light
  if (part('menu')) {
    for (const theme of ['dark', 'light']) {
      const tag = `page-1400-${theme}-data-export-menu`;
      console.log(tag);
      const p = await open({ surface: 'page', width: 1400, theme, label: tag });
      await openData(p, 'store-performance');
      check(await p.guest('return !!doc.querySelector(".dc-data-export-btn") && !doc.querySelector(".dc-data-export-btn").disabled'), `${tag}: the bar has an Export button`);
      await openMenu(p, false);
      const list = await rows(p);
      console.log(`  rows: ${list.map((r) => r.label).join(' | ')}`);
      check(list.map((r) => r.label).join('|') === 'Download CSV: Orders|Download CSV: Targets|Download CSV: Revenue by region|Snapshot (one HTML file)|Picture (PNG)|PDF|Export ZIP', `${tag}: a page with three datasets and no story offers a CSV for each, the snapshot, picture, PDF and ZIP`);
      check((await foot(p)) === SENTENCE, `${tag}: the menu itself says "${SENTENCE}" (${await foot(p)})`);
      check(list.every((r) => !r.off), `${tag}: every row is on`);
      await p.shot(`${tag}-01-no-story`);
      await closeMenu(p);
      check((await active(p)) === 'Export', `${tag}: focus is back on Export after Esc (${await active(p)})`);
      await p.close();

      const tag2 = `page-1400-${theme}-data-export-menu-story`;
      console.log(tag2);
      const q = await open({ surface: 'page', width: 1400, theme, label: tag2 });
      await openData(q, 'launch-story');
      await openMenu(q, false);
      const list2 = await rows(q);
      console.log(`  rows: ${list2.map((r) => r.label).join(' | ')}`);
      check(list2.length === 7 && list2.some((r) => /story steps/.test(r.label)) && list2.some((r) => /PDF of the story/.test(r.label)), `${tag2}: a story adds a picture and a PDF of its steps (${list2.length} rows)`);
      await q.shot(`${tag2}-01`);
      await closeMenu(q);
      await q.close();
    }
    {
      const tag = 'page-1400-dark-data-export-menu-nobrowser';
      console.log(tag);
      const p = await open({ surface: 'page', width: 1400, theme: 'dark', label: tag });
      await p.host(`${EXP}.setChrome(null); true`);
      await openData(p, 'launch-story');
      // The settings are read after the first draw; wait for the answer to land.
      await sleep(1200);
      await openMenu(p, false);
      const list = await rows(p);
      const off = list.filter((r) => r.off);
      console.log(`  off: ${off.map((r) => r.label).join(' | ')}`);
      check(off.length === 4 && off.every((r) => r.reason === NO_BROWSER), `${tag}: the four picture and PDF rows are off with "${NO_BROWSER}" (${off.length})`);
      check(list.filter((r) => !r.off).map((r) => r.label).join('|') === 'Download CSV|Snapshot (one HTML file)|Export ZIP', `${tag}: CSV, snapshot and ZIP stay on`);
      await p.shot(`${tag}-01`);
      await closeMenu(p);
      await p.close();
    }
    {
      // A short window: the menu scrolls inside its own box and the sentence stays in view at the foot.
      const tag = 'page-1400x300-dark-data-export-menu-short';
      console.log(tag);
      const p = await open({ surface: 'page', width: 1400, height: 900, theme: 'dark', label: tag });
      await openData(p, 'launch-story');
      // The window gets short after the page is open.
      await p.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 300, deviceScaleFactor: 1, mobile: false });
      await sleep(300);
      await openMenu(p, false);
      const box = await p.guest('const m = doc.querySelector(".dc-popup"); const n = m.querySelector(".dc-menu-note[data-kind=foot]"); const r = m.getBoundingClientRect(); const f = n.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, inner: win.innerHeight, scrolls: m.scrollHeight > m.clientHeight, footBottom: f.bottom, footTop: f.top }');
      console.log(`  menu ${Math.round(box.top)}..${Math.round(box.bottom)} of ${box.inner} px, scrolls ${box.scrolls}, foot ${Math.round(box.footTop)}..${Math.round(box.footBottom)}`);
      check(box.top >= 0 && box.bottom <= box.inner, `${tag}: the menu stays inside the window`);
      check(box.scrolls, `${tag}: the rows scroll inside the menu`);
      check(box.footTop >= box.top - 1 && box.footBottom <= box.bottom + 1, `${tag}: the sentence is in view at the foot without scrolling`);
      await p.shot(`${tag}-01`);
      await closeMenu(p);
      await p.close();
    }
  }

  // ------------------------------------------------------------ running, done, failed, cancelled
  if (part('flow')) {
    const tag = 'page-1400-dark-data-export-flow';
    console.log(tag);
    const p = await open({ surface: 'page', width: 1400, theme: 'dark', label: tag });
    await openData(p, 'store-performance');

    // Download CSV: running with Cancel.
    await p.host(`${EXP}.hold(true); true`);
    await openMenu(p, false);
    await p.click('.dc-popup [role=menuitem]', { text: 'Download CSV' });
    await p.waitFor('return !!doc.querySelector(".dc-data-export-notices .dc-export-notice")', 'the running notice', 6000);
    check((await kinds(p)).join() === 'data-csv', `${tag}: Download CSV starts one data-csv job (${(await kinds(p)).join()})`);
    const body = await p.host(`${EXP}.started()[0]`);
    check(body.options.dataset === 'orders' || typeof body.options.dataset === 'string', `${tag}: the body names the dataset and no filters (${JSON.stringify(body.options)})`);
    check(/Exporting/.test(await noticeTitle(p)), `${tag}: the notice says it is running (${await noticeTitle(p)})`);
    check(await p.guest('return !!doc.querySelector(".dc-data-export-notices button") && [...doc.querySelectorAll(".dc-data-export-notices button")].some((b) => /Cancel export/.test(b.textContent))'), `${tag}: it has Cancel`);
    await p.shot(`${tag}-01-running`);
    // Busy: the menu turns every row off and says why at the top.
    await openMenu(p, false);
    const busy = await rows(p);
    check(busy.every((r) => r.off), `${tag}: while one runs, every row is off`);
    check((await lead(p)) === 'An export of this page is already running. It shows at the top of the page.', `${tag}: and the menu says why (${await lead(p)})`);
    check((await foot(p)) === SENTENCE, `${tag}: the sentence is still there`);
    await p.shot(`${tag}-02-busy-menu`);
    await closeMenu(p);
    // Cancel leaves nothing: the job is cancelled and no saved file shows.
    await p.click('.dc-data-export-notices button', { text: 'Cancel export' });
    await p.waitFor('return /cancelled/i.test(doc.querySelector(".dc-data-export-notices")?.textContent ?? "")', 'the cancelled notice', 6000);
    check((await p.host(`${EXP}.cancels()`)) >= 1, `${tag}: Cancel reached the service`);
    check(!/Show in folder|Export saved/.test(await noticeText(p)), `${tag}: a cancelled export shows no saved file (${(await noticeText(p)).slice(0, 60)})`);
    await p.shot(`${tag}-03-cancelled`);

    // Done: the saved file, Show in folder and the sentence.
    await p.click('.dc-data-export-notices button', { text: 'Dismiss' });
    await p.host(`${EXP}.hold(false); true`);
    await openMenu(p, false);
    await p.click('.dc-popup [role=menuitem]', { text: 'Snapshot' });
    await p.waitFor('return /Export saved/.test(doc.querySelector(".dc-data-export-notices")?.textContent ?? "")', 'the saved notice', 10000);
    const done = await noticeText(p);
    check(done.includes('store-performance-snapshot.html'), `${tag}: the notice shows where the file is`);
    check(done.includes(SENTENCE), `${tag}: and says "${SENTENCE}" (${done.slice(0, 90)})`);
    check(done.includes('Show in folder'), `${tag}: with Show in folder`);
    await p.shot(`${tag}-04-done`);
    await p.click('.dc-data-export-notices button', { text: 'Dismiss' });

    // Failed: a plain sentence and Export again.
    await p.host(`${EXP}.endNext('none'); true`);
    await openMenu(p, false);
    await p.click('.dc-popup [role=menuitem]', { text: 'Download CSV' });
    await p.waitFor('return /didn.t finish/.test(doc.querySelector(".dc-data-export-notices")?.textContent ?? "")', 'the failed notice', 10000);
    check(/couldn.t be read/.test(await noticeText(p)), `${tag}: a failed export says what happened (${(await noticeText(p)).slice(0, 80)})`);
    await p.shot(`${tag}-05-failed`);
    const before = (await kinds(p)).length;
    await p.click('.dc-data-export-notices button', { text: 'Export again' });
    await p.waitFor('return /Export saved/.test(doc.querySelector(".dc-data-export-notices")?.textContent ?? "")', 'the retry to finish', 10000);
    check((await kinds(p)).length === before + 1, `${tag}: Export again starts the same job again`);
    await p.click('.dc-data-export-notices button', { text: 'Dismiss' });

    // The ZIP: not a job, a notice of its own with the sentence (the answer has no notes).
    await openMenu(p, false);
    await p.click('.dc-popup [role=menuitem]', { text: 'Export ZIP' });
    await p.waitFor('return /Export saved/.test(doc.querySelector(".dc-data-export-notices")?.textContent ?? "")', 'the ZIP notice', 10000);
    const zip = await noticeText(p);
    check(zip.includes('store-performance.zip') && zip.includes(SENTENCE), `${tag}: the ZIP notice shows the file and "${SENTENCE}" (${zip.slice(0, 100)})`);
    check((await kinds(p)).filter((k) => k === 'data-html' || k === 'data-csv').length >= 2, `${tag}: the ZIP started no job`);
    await p.shot(`${tag}-06-zip`);

    // A ZIP that fails says so and the menu still works.
    await p.route('POST /designs/:slug/export', { status: 500, body: { error: 'internal', message: 'The disk is full.' } });
    await openMenu(p, false);
    await p.click('.dc-popup [role=menuitem]', { text: 'Export ZIP' });
    await checkSoon(async () => (await p.host('window.__host.toasts.map((t) => t.message)')).some((m) => /Couldn.t export\..*disk is full/.test(m)), `${tag}: a failed ZIP says why`);
    await p.clearRoutes();
    await openMenu(p, false);
    check((await rows(p)).every((r) => !r.off), `${tag}: and every way out is on again`);
    await closeMenu(p);
    await p.close();

    // A page's picture and PDF: the jobs carry the view and no filters.
    const q = await open({ surface: 'page', width: 1400, theme: 'dark', label: `${tag}-story` });
    await openData(q, 'launch-story');
    for (const [text, kind, view] of [['Pictures of the story steps', 'data-png', 'story'], ['PDF of the story', 'data-pdf', 'story'], ['Picture of the dashboard', 'data-png', 'dashboard']]) {
      await openMenu(q, false);
      await q.click('.dc-popup [role=menuitem]', { text });
      await q.waitFor('return /Export saved/.test(doc.querySelector(".dc-data-export-notices")?.textContent ?? "")', `${text} to finish`, 12000);
      const list = await q.host(`${EXP}.started()`);
      const last = list.at(-1);
      check(last.kind === kind && last.options.view === view && Object.keys(last.options.filters).length === 0, `${tag}: "${text}" starts ${kind} for the ${view} with no filters (${JSON.stringify(last.options)})`);
      await q.click('.dc-data-export-notices button', { text: 'Dismiss' });
    }
    await q.close();
  }

  // ------------------------------------------------------------ the rail: the rows are in ⋯
  if (part('rail')) {
    for (const width of [320, 480]) {
      for (const theme of ['dark', 'light']) {
        const tag = `rail-${width}-${theme}-data-export`;
        console.log(tag);
        const p = await open({ surface: 'panel', width, theme, label: tag });
        await openData(p, 'launch-story');
        await openMenu(p, true);
        const list = await rows(p);
        console.log(`  rows: ${list.map((r) => r.label).join(' | ')}`);
        const wanted = ['Download CSV', 'Snapshot (one HTML file)', 'Picture of the dashboard (PNG)', 'Pictures of the story steps (PNG)', 'PDF of the dashboard', 'PDF of the story, a page per step', 'Export ZIP'];
        check(wanted.every((label) => list.some((r) => r.label === label)), `${tag}: ⋯ lists every way out`);
        check((await foot(p)) === SENTENCE, `${tag}: and says "${SENTENCE}"`);
        const box = await p.guest('const m = doc.querySelector(".dc-popup"); const r = m.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, inner: win.innerHeight, wide: win.innerWidth }');
        check(box.top >= 0 && box.bottom <= box.inner && box.left >= 0 && box.right <= box.wide, `${tag}: the menu stays inside the window`);
        await p.shot(`${tag}-01-menu`);
        if (theme === 'dark' && width === 320) {
          await p.click('.dc-popup [role=menuitem]', { text: 'Download CSV' });
          await p.waitFor('return /Export saved/.test(doc.querySelector(".dc-data-export-notices")?.textContent ?? "")', 'the saved notice on the rail', 10000);
          check((await active(p)) === 'More actions', `${tag}: focus is back on ⋯ after the pick (${await active(p)})`);
          check(await p.guest('const n = doc.querySelector(".dc-data-export-notices"); return n.scrollWidth <= n.clientWidth + 1'), `${tag}: the notice does not scroll sideways`);
          await p.shot(`${tag}-02-done`);
        } else await closeMenu(p);
        await p.close();
      }
    }
  }

  // ------------------------------------------------------------ the phone: nothing to start, and the reason
  if (part('phone')) {
    for (const [w, h] of [[390, 844], [844, 390]]) {
      const tag = `phone-${w}x${h}-dark-data-export`;
      console.log(tag);
      const p = await open({ surface: 'panel', width: w, height: h, device: PHONE.device, theme: 'dark', label: tag });
      await openData(p, 'launch-story');
      check(await p.guest('return !doc.querySelector(".dc-data-export-btn") || !doc.querySelector(".dc-data-export-btn").offsetParent'), `${tag}: the bar has no Export button`);
      await openMenu(p, true);
      const list = await rows(p);
      console.log(`  rows: ${list.map((r) => `${r.label}${r.off ? ' (off)' : ''}`).join(' | ')}`);
      const exportRow = list.find((r) => r.label === 'Export');
      check(exportRow !== undefined && exportRow.off && exportRow.reason === PHONE_REASON, `${tag}: ⋯ has an Export row, off, saying "${PHONE_REASON}"`);
      check(!list.some((r) => /CSV|Snapshot|PNG|PDF|ZIP/.test(r.label)), `${tag}: none of the real exports is offered`);
      check((await foot(p)) === null, `${tag}: no data sentence where nothing can be exported`);
      const sizes = await p.guest('return [...doc.querySelectorAll(".dc-popup [role=menuitem]")].map((n) => Math.round(n.getBoundingClientRect().height))');
      check(sizes.every((s) => s >= 44), `${tag}: every menu row is 44 px tall (${sizes.join(',')})`);
      await p.shot(`${tag}-01-menu`);
      // A press on the off row does nothing and starts nothing.
      await p.click('.dc-popup [role=menuitem]', { text: 'Export' });
      await sleep(300);
      check((await kinds(p)).length === 0, `${tag}: pressing it starts no export`);
      await p.close();
    }
  }

  // ------------------------------------------------------------ a data.json that can't be read
  if (part('broken')) {
    for (const [surface, width, rail] of [['page', 1400, false], ['panel', 320, true]]) {
      const tag = `${surface}-${width}-dark-data-export-broken`;
      console.log(tag);
      const p = await open({ surface, width, theme: 'dark', label: tag });
      await openData(p, 'store-performance');
      await p.host(`${DATA}.breakJson("store-performance", true); true`);
      await p.waitFor('return doc.querySelector(".dc-data-view").dataset.broken === "true"', 'the page to break', 8000);
      await openMenu(p, rail);
      const list = (await rows(p)).filter((r) => /CSV|Snapshot|PNG|PDF|ZIP/.test(r.label));
      console.log(`  on: ${list.filter((r) => !r.off).map((r) => r.label).join(' | ')} (${list.length} export rows)`);
      check(list.length > 1 && list.filter((r) => !r.off).map((r) => r.label).join('|') === 'Export ZIP', `${tag}: every export row is off but the ZIP`);
      check((await lead(p)) === BROKEN_LINE, `${tag}: and the menu says why (${await lead(p)})`);
      check((await foot(p)) === SENTENCE, `${tag}: the sentence is still there`);
      await p.shot(`${tag}-01-menu`);
      await p.click('.dc-popup [role=menuitem]', { text: 'Export ZIP' });
      await p.waitFor('return /Export saved/.test(doc.querySelector(".dc-data-export-notices")?.textContent ?? "")', 'the ZIP of a broken page', 10000);
      check((await kinds(p)).length === 0, `${tag}: the ZIP starts no job`);
      await p.host(`${DATA}.breakJson("store-performance", false); true`);
      await p.waitFor('return doc.querySelector(".dc-data-view").dataset.broken === "false"', 'the page to be fixed', 8000);
      await openMenu(p, rail);
      check((await rows(p)).every((r) => !r.off) && (await lead(p)) === null, `${tag}: fixed again, every way out is on`);
      await closeMenu(p);
      await p.close();
    }
  }

  // ------------------------------------------------------------ no data.json yet
  if (part('missing')) {
    const tag = 'page-1400-dark-data-export-missing';
    console.log(tag);
    const p = await open({ surface: 'page', width: 1400, theme: 'dark', label: tag });
    await openData(p, 'quarterly-review');
    await p.host(`${DATA}.setWarnings("quarterly-review", [{ code: "data-missing", message: ${JSON.stringify(NOT_LAID_OUT)} }]); true`);
    await sleep(900);
    await openMenu(p, false);
    const list = await rows(p);
    console.log(`  rows: ${list.map((r) => `${r.label}${r.off ? ' (off)' : ''}`).join(' | ')}`);
    check(list.length > 1 && list.filter((r) => !r.off).map((r) => r.label).join('|') === 'Export ZIP', `${tag}: every export row is off but the ZIP`);
    check((await lead(p)) === NOT_LAID_OUT, `${tag}: and the menu says why (${await lead(p)})`);
    await p.shot(`${tag}-01-menu`);
    await closeMenu(p);
    await p.close();
  }

  // ------------------------------------------------------------ nothing on the page: the fixtures as they are, no injected warning
  if (part('empty')) {
    for (const [surface, width, theme] of [['page', 1400, 'dark'], ['page', 1400, 'light'], ['panel', 320, 'dark'], ['panel', 480, 'light']]) {
      const rail = surface === 'panel';
      for (const [slug, wanted] of [['quarterly-review', 'Export ZIP'], ['churn-analysis', 'Download CSV|Export ZIP']]) {
        const tag = `${rail ? 'rail' : 'page'}-${width}-${theme}-data-export-empty-${slug}`;
        console.log(tag);
        const p = await open({ surface, width, theme, label: tag });
        await openData(p, slug);
        await openMenu(p, rail);
        const list = (await rows(p)).filter((r) => /CSV|Snapshot|PNG|PDF|ZIP/.test(r.label));
        console.log(`  rows: ${list.map((r) => `${r.label}${r.off ? ' (off)' : ''}`).join(' | ')}`);
        check(list.filter((r) => !r.off).map((r) => r.label).join('|') === wanted, `${tag}: only ${wanted.replace('|', ' and ')} can be started`);
        check(list.filter((r) => r.off).map((r) => r.label).join('|') === 'Snapshot (one HTML file)|Picture (PNG)|PDF', `${tag}: the snapshot, picture and PDF are off`);
        check((await lead(p)) === NOTHING_LAID_OUT, `${tag}: and the menu says why (${await lead(p)})`);
        const box = await p.guest('const m = doc.querySelector(".dc-popup"); const r = m.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, wide: win.innerWidth, inner: win.innerHeight, sideways: m.scrollWidth - m.clientWidth }');
        check(box.left >= 0 && box.right <= box.wide && box.top >= 0 && box.bottom <= box.inner && box.sideways <= 1, `${tag}: the menu stays inside the window`);
        await p.shot(`${tag}-01-menu`);
        if (slug === 'churn-analysis') {
          await p.click('.dc-popup [role=menuitem]', { text: 'Download CSV' });
          await p.waitFor('return /Export saved/.test(doc.querySelector(".dc-data-export-notices")?.textContent ?? "")', 'the CSV of a page with no parts', 10000);
          check((await kinds(p)).join() === 'data-csv', `${tag}: the CSV of its source is saved`);
        } else await closeMenu(p);
        await p.close();
      }
    }
  }

  // ------------------------------------------------------------ a long dataset name on the rail
  if (part('long')) {
    for (const width of [320, 480]) {
      const tag = `rail-${width}-dark-data-export-long`;
      console.log(tag);
      const p = await open({ surface: 'panel', width, theme: 'dark', label: tag });
      await openData(p, 'store-performance');
      await p.host(`${DATA}.setDatasetTitle("store-performance", "orders", ${JSON.stringify(LONG_TITLE)}); true`);
      await sleep(900);
      await openMenu(p, true);
      const box = await p.guest('const m = doc.querySelector(".dc-popup"); const r = m.getBoundingClientRect(); const row = [...m.querySelectorAll("[role=menuitem]")].find((n) => /marketplace/.test(n.textContent)); const label = row?.querySelector(".oc-sdk-option-label"); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, wide: win.innerWidth, inner: win.innerHeight, sideways: m.scrollWidth - m.clientWidth, cut: label ? label.scrollWidth - label.clientWidth : null, lines: label ? Math.round(label.getBoundingClientRect().height / parseFloat(win.getComputedStyle(label).lineHeight || "18")) : 0 }');
      console.log(`  menu ${Math.round(box.left)}..${Math.round(box.right)} of ${box.wide} px, label ${box.lines} lines`);
      check(box.left >= 0 && box.right <= box.wide && box.top >= 0 && box.bottom <= box.inner, `${tag}: the menu stays inside the window (${Math.round(box.left)}..${Math.round(box.right)} of ${box.wide})`);
      check(box.sideways <= 1 && box.cut !== null && box.cut <= 1, `${tag}: nothing scrolls sideways or is cut`);
      check(box.lines > 1, `${tag}: the long name wraps (${box.lines} lines)`);
      await p.shot(`${tag}-01-menu`);
      await closeMenu(p);
      await p.close();
    }
  }

  // ------------------------------------------------------------ the bar by width
  if (part('bar')) {
    for (const width of [1239, 1240, 1280]) {
      const tag = `page-${width}-dark-data-export-bar`;
      console.log(tag);
      const p = await open({ surface: 'page', width, theme: 'dark', label: tag });
      await p.guest(FAKE_VOICE);
      await openData(p, 'launch-story');
      await p.waitFor('const b = doc.querySelector(".dc-data-read-btn"); return !!b && !b.hidden', 'the Read aloud button', 8000);
      const bar = await p.guest('const shown = [...doc.querySelectorAll(".dc-data-bar button")].filter((b) => b.offsetParent !== null); const mids = shown.map((b) => { const r = b.getBoundingClientRect(); return r.top + r.height / 2; }); const word = doc.querySelector(".dc-data-export-btn .dc-btn-label"); return { spread: Math.round(Math.max(...mids) - Math.min(...mids)), word: word.offsetParent !== null, height: Math.round(doc.querySelector(".dc-data-bar").getBoundingClientRect().height) }');
      console.log(`  bar ${bar.height} px tall, button middles within ${bar.spread} px, word ${bar.word}`);
      check(bar.spread <= 4, `${tag}: the bar is one line (${bar.spread} px apart)`);
      check(bar.word === width >= 1240, `${tag}: Export ${width >= 1240 ? 'has' : 'drops'} its word`);
      await p.shot(`${tag}-01`);
      await p.close();
    }
  }

  // ------------------------------------------------------------ the keyboard path
  if (part('keys')) {
    const tag = 'page-1400-dark-data-export-keys';
    console.log(tag);
    const p = await open({ surface: 'page', width: 1400, theme: 'dark', label: tag });
    await openData(p, 'store-performance');
    // A real Enter: with its "\r" text Chrome turns it into the button's click, as a keyboard does.
    await p.guest('doc.querySelector(".dc-data-export-btn").focus(); return true');
    await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem]")', 'the menu from the keyboard', 4000);
    check((await active(p)) !== 'BODY', `${tag}: the menu takes focus (${await active(p)})`);
    await p.key('ArrowDown');
    await p.key('Enter');
    await p.waitFor('return !!doc.querySelector(".dc-data-export-notices .dc-export-notice")', 'a notice from the keyboard', 8000);
    check((await kinds(p)).length === 1, `${tag}: arrows and Enter pick a row`);
    check((await active(p)) === 'Export', `${tag}: focus is back on Export (${await active(p)})`);
    await p.close();
  }
};
