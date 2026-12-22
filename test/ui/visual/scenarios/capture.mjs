// Visual scenario for "Capture a web page" in the References drawer (Phase 3 WP-H, documentation/specs/phase-3-technical.md
// AD-17, phase-3-ways-out.md item 14): page 1400, rail 480 and 320, dark and light, and a phone at 390.
//
//   the form (address, size choice for a design with two sizes) · an empty address and an address with spaces say what to fix
//   · a private network address is refused with the service's sentence and the typed address stays · localhost asks first with
//   the exact words, Cancel goes back, "Capture it" starts · running with Cancel (pressed twice sends one) · done: the picture
//   is in the list with where it came from · a failure says why and keeps the address · the drawer closed while it runs: the
//   quiet notice carries on · Chrome missing turns Capture off with the reason
//
// DC_CAPTURE_ONLY=<tag regex> limits the variants.

const SLUG = 'coffee-subscription';
const MENU = '.dc-popup[role="menu"]';

export const run = async (helpers) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, sleep } = helpers;
  const only = process.env.DC_CAPTURE_ONLY ? new RegExp(process.env.DC_CAPTURE_ONLY) : null;
  const variants = [
    ['page', 1400, 'dark', true],
    ['page', 1400, 'light', false],
    ['rail', 480, 'dark', false],
    ['rail', 320, 'dark', true],
    ['rail', 320, 'light', false],
    ['phone', 390, 'dark', false],
  ];

  for (const [kind, width, theme, full] of variants) {
    const tag = `${kind}-${width}-${theme}-capture`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const page = kind === 'page';
    const phone = kind === 'phone';
    const p = phone ? await openPage({ ...PHONE, surface: 'page', theme, label: tag }) : await openPage({ width, height: page ? 900 : 780, surface: page ? 'page' : 'panel', theme, label: tag });

    const q = (selector) => JSON.stringify(selector);
    const text = (selector) => p.guest(`return doc.querySelector(${q(selector)})?.textContent?.trim() ?? null`);
    const visible = (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); return !!n && !n.hidden && n.getClientRects().length > 0 && getComputedStyle(n).display !== 'none'`);
    const noOverflow = () => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
    const bannerTitle = () => text('.dc-cap-state .oc-sdk-banner-title');
    const bannerBody = () => text('.dc-cap-state .oc-sdk-banner-body');
    const problem = () => text('.dc-cap-problem');
    const exportsFake = (expr) => p.guest(`return win.__dcFake.exports.${expr}`);
    const typeAddress = (value) => p.type('.dc-cap-input', value);
    const press = (label) => p.click('.dc-cap .oc-sdk-btn', { text: label });
    const openDrawer = async () => {
      // The slot also holds Layers and Find, so name the button.
      if (page) await p.click('.dc-references-slot .oc-sdk-btn', { text: 'References' });
      else {
        await p.click('.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]');
        await p.waitFor(`return !!doc.querySelector(${q(MENU)})`, 'the menu');
        await p.click(`${MENU} [role=menuitem]`, { text: 'References' });
      }
      await p.waitFor('return !!doc.querySelector(".dc-refs")', 'the References drawer');
      await p.settle(250);
    };
    const closeDrawer = async () => {
      await p.click('.dc-sheet .dc-sheet-head .dc-iconbtn[aria-label^="Close references"]');
      await checkSoon(async () => !(await visible('.dc-refs')), `${tag}: the drawer closes`);
    };
    const openCapture = async () => {
      await p.click('.dc-refs-actions .oc-sdk-btn', { text: 'Capture a web page' });
      await p.waitFor('return !!doc.querySelector(".dc-cap:not([hidden])")', 'the capture panel');
    };
    const openDesign = async () => {
      await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
      await listReady(p);
      await thumbsReady(p);
      if (phone) await p.waitFor('return doc.querySelector(".dc-app")?.dataset.variant === "phone-page"', 'the phone layout');
      await p.click(page ? `.dc-card[data-slug="${SLUG}"] .dc-card-main` : `.dc-row[data-slug="${SLUG}"] .dc-row-main`);
      await wallReady(p, 1);
      await p.settle(400);
    };

    await openDesign();
    await openDrawer();

    // ---- 1. the form
    await openCapture();
    check((await text('.dc-cap-title')) === 'Capture a web page', `${tag}: the panel is titled Capture a web page`);
    check(await visible('.dc-cap-input'), `${tag}: there is an address field`);
    check((await text('.dc-cap label')) === 'Web address', `${tag}: with a visible label, not only a placeholder`);
    check((await p.guest('return doc.querySelectorAll(".dc-cap-sizes .dc-export-option").length')) === 2, `${tag}: a design with two sizes offers one picture or one per size`);
    check(await noOverflow(), `${tag}: no horizontal overflow`);
    await p.shot(`${tag}-1-form`);

    // ---- 2. what to fix, before anything is asked of the service
    await press('Capture page');
    check((await problem()) === 'Type the web address to capture.', `${tag}: an empty address says what to do (${await problem()})`);
    await typeAddress('my page.com');
    await press('Capture page');
    check((await problem()) === 'A web address has no spaces.', `${tag}: spaces are named (${await problem()})`);
    await typeAddress('ftp://example.com/file');
    await press('Capture page');
    check((await problem()) === 'Only web addresses (http or https) can be captured.', `${tag}: another scheme is refused (${await problem()})`);

    // ---- 3. a private network address: the service's sentence, the address stays
    await typeAddress('192.168.1.5');
    await press('Capture page');
    await checkSoon(async () => ((await problem()) ?? '').includes('private network address'), `${tag}: a private address is refused (${await problem()})`);
    check((await p.guest('return doc.querySelector(".dc-cap-input").value')) === '192.168.1.5', `${tag}: and what was typed is still there`);
    check((await exportsFake('started().length')) === 0, `${tag}: nothing was started`);
    await p.shot(`${tag}-2-refused`);

    // ---- 4. localhost asks first
    await typeAddress('localhost:3000');
    await press('Capture page');
    await checkSoon(async () => (await bannerTitle()) === 'This is a page on this computer, like your running app. Capture it?', `${tag}: localhost asks the exact question (${await bannerTitle()})`);
    check(!(await p.guest('return doc.querySelector(".dc-cap-input").disabled === false')), `${tag}: the field waits while it asks`);
    check((await exportsFake('started().length')) === 0, `${tag}: nothing starts before the answer`);
    await p.shot(`${tag}-3-ask`);
    await p.click('.dc-cap-state .oc-sdk-btn', { text: 'Cancel' });
    check(await p.guest('return doc.querySelector(".dc-cap-input").disabled === false'), `${tag}: Cancel gives the field back`);

    // ---- 5. running, Cancel pressed twice
    await p.guest('win.__dcFake.exports.hold(true); return true');
    await typeAddress('localhost:3000');
    await press('Capture page');
    await checkSoon(async () => (await text('.dc-cap-actions .oc-sdk-btn:not([hidden])')) !== null && (await visible('.dc-cap-state .oc-sdk-banner')), `${tag}: the question is up`);
    await press('Capture it');
    await checkSoon(async () => (await bannerTitle()) === 'Capturing localhost:3000…', `${tag}: running names the host and port (${await bannerTitle()})`);
    check(await p.guest('return [...doc.querySelectorAll(".dc-cap-state .oc-sdk-btn")].some((n) => n.textContent.trim() === "Cancel capture")'), `${tag}: with Cancel capture`);
    check((await exportsFake('started()[0].options.allowLoopback')) === true, `${tag}: the job carries the localhost confirmation`);
    check(await p.guest('return [...doc.querySelectorAll(".dc-cap-actions .oc-sdk-btn")].some((n) => n.textContent.trim() === "Hide")'), `${tag}: while it runs the sheet button says Hide (it carries on in the notice)`);
    const attached = JSON.parse(await p.guest(`const bar = doc.querySelector('.dc-cap-state .dc-refs-bar'); const box = doc.querySelector('.dc-cap-state .dc-banner .oc-sdk-banner'); const b = bar.getBoundingClientRect(); const x = box.getBoundingClientRect(); const rgb = (c) => (c.match(/[\\d.]+/g) || []).slice(0, 3).map(Number); const lum = (c) => { const [r, g, bl] = rgb(c).map((v) => { const u = v / 255; return u <= 0.03928 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; }; return JSON.stringify({ gap: Math.round(b.top - x.bottom), h: Math.round(b.height), track: getComputedStyle(bar).backgroundColor, page: getComputedStyle(doc.querySelector('.dc-sheet-panel') || doc.body).backgroundColor, flush: Math.abs(b.left - x.left) < 1 && Math.abs(b.right - x.right) < 1 })`));
    console.log(`  ${tag}: capture bar ${JSON.stringify(attached)}`);
    check(attached.gap === 0 && attached.flush && attached.h >= 6, `${tag}: the bar is the bottom edge of the box, not a hairline below it (gap ${attached.gap}, ${attached.h} px)`);
    check(await p.guest('return doc.querySelector(".dc-cap-state .dc-refs-bar")?.dataset.indeterminate === "true"'), `${tag}: until the first picture is done the bar is moving, not stuck at nothing`);
    // A poll must not rebuild the panel: focus on Cancel capture stays through several polls.
    await p.guest(`const b = [...doc.querySelectorAll('.dc-cap-state .oc-sdk-btn')].find((n) => n.textContent.trim() === 'Cancel capture'); b.focus(); win.__capCancel = b; return true`);
    await sleep(2600);
    check(await p.guest('return win.__capCancel.isConnected && doc.activeElement === win.__capCancel'), `${tag}: keyboard focus stays on Cancel capture while it runs`);
    await p.shot(`${tag}-4-running`);
    await p.click('.dc-cap-state .oc-sdk-btn', { text: 'Cancel capture' });
    await p.guest(`[...doc.querySelectorAll('.dc-cap-state .oc-sdk-btn')].find((n) => n.textContent.trim() === 'Cancel capture')?.click(); return true`);
    await p.guest('win.__dcFake.exports.hold(false); return true');
    await checkSoon(async () => (await bannerTitle()) === 'Capture cancelled. Nothing was added.', `${tag}: Cancel says nothing was added (${await bannerTitle()})`);
    check((await exportsFake('cancels()')) === 1, `${tag}: a second press sends nothing more (${await exportsFake('cancels()')} cancel)`);
    await p.click('.dc-cap-state .oc-sdk-btn', { text: 'Capture another' });

    // ---- 6. done: a picture in the list, with where it came from
    await typeAddress('example.com/pricing?plan=pro');
    await press('Capture page');
    await checkSoon(async () => ((await bannerTitle()) ?? '').startsWith('Captured example.com'), `${tag}: the capture finishes (${await bannerTitle()})`, 10000);
    check((await bannerBody()) === 'The picture is in References.', `${tag}: and says where it went (${await bannerBody()})`);
    check(!((await bannerTitle()) ?? '').includes('plan=pro'), `${tag}: the query is never shown`);
    await checkSoon(async () => await p.guest('return [...doc.querySelectorAll(".dc-ref-meta")].some((n) => n.textContent.includes("captured from example.com/pricing, 1280 px wide"))'), `${tag}: the list says where the picture came from`);
    check((await exportsFake('started()[1].options.url')).startsWith('https://example.com/pricing'), `${tag}: the address went with https added`);
    check(!(await p.guest('return [...doc.querySelectorAll(".dc-cap-actions .oc-sdk-btn")].some((n) => n.textContent.trim() === "Hide")')), `${tag}: once it is done the same button says Close`);
    await p.shot(`${tag}-5-done`);

    // ---- 7. a failure keeps the address and says why
    await p.click('.dc-cap-state .oc-sdk-btn', { text: 'Capture another' });
    await typeAddress('timeout.example.com');
    await press('Capture page');
    await checkSoon(async () => (await bannerTitle()) === 'That page wasn’t captured', `${tag}: a failed capture says so (${await bannerTitle()})`, 10000);
    check(((await bannerBody()) ?? '').endsWith('it took too long.'), `${tag}: and the service says why (${await bannerBody()})`);
    await p.shot(`${tag}-6-failed`);
    // Try again runs the same address at once; Change address is the way back to the form.
    const startedBefore = await exportsFake('started().length');
    await p.click('.dc-cap-state .oc-sdk-btn', { text: 'Try again' });
    await checkSoon(async () => (await exportsFake('started().length')) === startedBefore + 1, `${tag}: Try again starts the capture again`);
    check(((await exportsFake(`started()[${startedBefore}].options.url`)) ?? '').includes('timeout.example.com'), `${tag}: with the same address`);
    await checkSoon(async () => (await bannerTitle()) === 'That page wasn’t captured', `${tag}: and it can fail again the same way (${await bannerTitle()})`, 10000);
    await p.click('.dc-cap-state .oc-sdk-btn', { text: 'Change address' });
    check((await p.guest('return doc.querySelector(".dc-cap-input").value')) === 'timeout.example.com', `${tag}: Change address brings the form back with the address kept`);

    // ---- 8. the drawer closed while it runs: the notice carries on
    if (full) {
      await p.guest('win.__dcFake.exports.hold(true); return true');
      await typeAddress('example.org');
      await press('Capture page');
      await checkSoon(async () => (await bannerTitle()) === 'Capturing example.org…', `${tag}: running again`);
      await closeDrawer();
      await checkSoon(async () => ((await text('.dc-notices .oc-sdk-banner-title')) ?? '') === 'Capturing example.org…', `${tag}: the notice shows the capture with the drawer closed (${await text('.dc-notices .oc-sdk-banner-title')})`);
      // KI-57: the notice moves in place; a poll must not rebuild it, so focus on its Cancel capture survives (drawer closed).
      await p.guest(`const b = [...doc.querySelectorAll('.dc-notices .oc-sdk-btn')].find((n) => n.textContent.trim() === 'Cancel capture'); if (!b) return false; b.focus(); win.__noticeCancel = b; return true`);
      await sleep(2600);
      check(await p.guest('return !!win.__noticeCancel && win.__noticeCancel.isConnected && doc.activeElement === win.__noticeCancel'), `${tag}: keyboard focus stays on the notice's Cancel capture across two polls`);
      await p.shot(`${tag}-7-notice-running`);
      await p.guest('win.__dcFake.exports.hold(false); return true');
      await checkSoon(async () => ((await text('.dc-notices .oc-sdk-banner-title')) ?? '') === 'Captured example.org', `${tag}: and the notice says it is done`, 10000);
      check(await p.guest('return [...doc.querySelectorAll(".dc-notices .oc-sdk-btn")].some((n) => n.textContent.trim() === "Tell the agent")'), `${tag}: with Tell the agent beside it`);
      await p.shot(`${tag}-8-notice-done`);
    }

    // ---- 9. Chrome missing turns Capture off, with the reason
    if (full) {
      await p.guest('win.__dcFake.exports.setChrome(null); return true');
      await p.click(page ? '.dc-toolbar .oc-sdk-btn' : '.dc-iconbtn[aria-label="Back to designs"]', page ? { text: 'Library' } : {});
      await listReady(p);
      await p.click(page ? `.dc-card[data-slug="${SLUG}"] .dc-card-main` : `.dc-row[data-slug="${SLUG}"] .dc-row-main`);
      await wallReady(p, 1);
      await p.settle(500);
      await openDrawer();
      check(await p.guest('return [...doc.querySelectorAll(".dc-refs-actions .oc-sdk-btn")].find((n) => n.textContent.includes("Capture"))?.disabled === true'), `${tag}: Capture is off without a browser`);
      check(((await text('.dc-refs-reason')) ?? '') === 'Needs Chrome, Edge or Chromium. Choose one in Settings, Browser for thumbnails.', `${tag}: and says what to do (${await text('.dc-refs-reason')})`);
      check(!(await p.guest('return [...doc.querySelectorAll(".dc-refs-actions .oc-sdk-btn")].find((n) => n.textContent.includes("Add files"))?.disabled')), `${tag}: Add files stays on`);
      await p.shot(`${tag}-9-no-browser`);
    }

    await p.close();
    await sleep(100);
  }
};
