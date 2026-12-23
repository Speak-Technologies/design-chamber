// Visual scenario for issue #54 (the wall at a far zoom on a phone): a canvas with many screens at Phone and Laptop,
// zoomed out to the floor, on a 390 x 844 phone page and on the 1400 px desktop page, dark and light. Every board's
// placeholder (Paused, Loading) stays inside its board and never wraps a word one letter per line. On the phone, the ask
// bar of a design with no chat starts one with a chip url OpenChamber 2.10 and newer take.
// A frame that never starts names the step it stopped at; a device that starts no blob frame still shows every screen.

const SLUG = 'coffee-subscription';
const q = JSON.stringify;

/** Boards whose placeholder text overflows the board or breaks a word across lines (one letter per line). */
const brokenPlaceholders = (p) =>
  p.guest(`return [...doc.querySelectorAll('.dc-board')].filter((b) => b.getClientRects().length).flatMap((b) => {
    const box = b.getBoundingClientRect();
    return [...b.querySelectorAll('.dc-placeholder-inner > *')].filter((n) => n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden' && getComputedStyle(n).display !== 'none').flatMap((n) => {
      const r = n.getBoundingClientRect();
      const out = r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1;
      // A word broken per letter: a text line far taller than wide.
      const narrow = n.matches('p') && r.width > 0 && r.height > r.width * 2.5 && (n.textContent ?? '').length > 3;
      return out || narrow ? [b.dataset.board + ' ' + (n.className || n.tagName) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) + ' in ' + Math.round(box.width) + 'x' + Math.round(box.height)] : [];
    });
  })`);

export const run = async ({ PHONE, openPage, check, checkSoon, listReady, wallReady, scaleLabel }) => {
  for (const theme of ['dark', 'light']) {
    for (const { name, size, surface } of [
      { name: 'phone-390', size: PHONE, surface: 'page' },
      { name: 'page-1400', size: { width: 1400, height: 860 }, surface: 'page' },
    ]) {
      const tag = `android-zoom-${name}-${theme}`;
      const p = await openPage({ ...size, surface, theme, label: tag });
      console.log(tag);
      await listReady(p);
      await p.guest(`win.__dcFake.padScreens(${q(SLUG)}, 10)`);
      // The list sorts again once the design changed: wait, so the click lands on this design's row and not on its neighbour.
      await p.settle(600);
      const open = name === 'phone-390' ? `.dc-row[data-slug="${SLUG}"] .dc-row-main` : `.dc-card[data-slug="${SLUG}"]`;
      await p.click(open);
      await wallReady(p, 1);
      await p.settle(1200);
      const fit = await scaleLabel(p);
      const atFit = await brokenPlaceholders(p);
      check(atFit.length === 0, `${tag}: every placeholder fits its board at ${fit} (${atFit.slice(0, 4).join('; ')})`);
      await p.shot(`${tag}-fit`);
      for (let n = 0; n < 16; n += 1) {
        await p.click('button[aria-label="Zoom out"]');
        await p.settle(60);
      }
      await p.settle(900);
      const zoom = await scaleLabel(p);
      check(zoom === '5%', `${tag}: zoomed out to the floor (${zoom})`);
      const broken = await brokenPlaceholders(p);
      check(broken.length === 0, `${tag}: every placeholder fits its board at ${zoom} (${broken.slice(0, 4).join('; ')})`);
      await p.shot(`${tag}-far`);
      // Closer, as in the report (19%): a phone board is about 75 px wide there.
      for (let n = 0; n < 7; n += 1) {
        await p.click('button[aria-label="Zoom in"]');
        await p.settle(60);
      }
      await p.settle(900);
      const near = await scaleLabel(p);
      const atNear = await brokenPlaceholders(p);
      check(atNear.length === 0, `${tag}: every placeholder fits its board at ${near} (${atNear.slice(0, 4).join('; ')})`);
      await p.shot(`${tag}-near`);

      // The ask bar with no linked chat starts one carrying the design chip. The mock host refuses a chip url that is not
      // http(s) or an app link, as OpenChamber 2.10 and newer do ("URL must be http, https or an app link").
      if (name === 'phone-390') {
        await p.guest(`win.__dcFake.linkDesign(${q(SLUG)}, null)`);
        await p.waitFor('return doc.querySelector(".dc-ask-input")?.placeholder === "Ask the agent. This starts a new chat."', 'the ask bar to start a new chat', 6000);
        await p.openAsk();
        await p.type('.dc-ask-input', 'Not working');
        await p.click('.dc-ask .oc-sdk-btn');
        const started = async () => JSON.parse(await p.host('JSON.stringify(window.__host.sessionsStarted)'));
        await checkSoon(async () => (await started()).length > 0, `${tag}: the ask bar started a chat`);
        const last = (await started()).at(-1);
        check(last !== undefined && /^https:\/\/design-chamber\.invalid\/design\//.test(last.url), `${tag}: the chip url is one OpenChamber takes (${last?.url})`);
        check(!(await p.guest('return (doc.querySelector(".dc-ask")?.textContent ?? "").includes("URL must be")')), `${tag}: no "URL must be" error`);
        await p.shot(`${tag}-ask-sent`);
      }
      await p.close();
    }
  }

  // A frame that opens but never starts (on the Android app every frame stayed "Loading" for good): after the wall's
  // timeout it names the step it stopped at, with Try again and Copy details, and Try again shows the screen once the design can start.
  {
    const tag = 'android-zoom-page-1400-dark-stall';
    const p = await openPage({ width: 1400, height: 860, surface: 'page', theme: 'dark', label: tag });
    console.log(tag);
    await listReady(p);
    await p.guest(`win.__dcFake.stallFrames(${q(SLUG)}, true)`);
    await p.click(`.dc-card[data-slug="${SLUG}"]`);
    await p.waitFor('return !!doc.querySelector(".dc-board[data-state=\\"loading\\"]")', 'a board to start loading', 20000);
    await p.settle(1500);
    check(await p.guest('return !doc.querySelector(".dc-board[data-state=\\"error\\"]")'), `${tag}: still loading before the timeout`);
    await p.waitFor('return !!doc.querySelector(".dc-board[data-state=\\"error\\"]")', 'a stalled board to give up', 30000);
    const said = await p.guest('return doc.querySelector(".dc-board[data-state=\\"error\\"] .dc-placeholder")?.textContent ?? ""');
    check(said.includes('didn’t load') && said.includes('The frame loaded but has not answered.') && said.includes('Try again') && said.includes('Copy details'), `${tag}: the stalled board names the step it stopped at, with Try again and Copy details (${said})`);
    await p.shot(`${tag}-1-stalled`);
    await copiedReport(p, tag, check, checkSoon);
    await p.guest(`win.__dcFake.stallFrames(${q(SLUG)}, false)`);
    await p.click('.dc-board[data-state="error"] .dc-placeholder .oc-sdk-btn');
    await checkSoon(() => p.guest('return doc.querySelectorAll(".dc-board[data-state=\\"ready\\"]").length > 0'), `${tag}: Try again shows the screen`, 15000);
    await p.shot(`${tag}-2-retried`);
    await p.close();
  }

  // The same on the phone with a page design: the full-screen page view also stops spinning, names the step and copies the report.
  for (const theme of ['dark', 'light']) {
    const PAGE = 'invoice-template';
    const tag = `android-zoom-phone-390-${theme}-page-stall`;
    const p = await openPage({ ...PHONE, surface: 'page', theme, label: tag });
    console.log(tag);
    await listReady(p);
    await p.guest(`win.__dcFake.stallFrames(${q(PAGE)}, true)`);
    await p.click(`.dc-row[data-slug="${PAGE}"] .dc-row-main`);
    await p.waitFor('return !!doc.querySelector(".dc-board[data-state=\\"loading\\"]")', 'the page to start loading', 20000);
    await p.waitFor('return !!doc.querySelector(".dc-board[data-state=\\"error\\"]")', 'the stalled page to give up', 30000);
    const said = await p.guest('return doc.querySelector(".dc-board[data-state=\\"error\\"] .dc-placeholder")?.textContent ?? ""');
    check(said.includes('The frame loaded but has not answered.') && said.includes('Copy details'), `${tag}: the stalled page names the step it stopped at (${said})`);
    await p.shot(`${tag}-1-stalled`);
    await copiedReport(p, tag, check, checkSoon);
    await p.close();
  }

  // The device starts no blob frame (the cause of issue #54: the frame fires `load`, its script never runs). The harness
  // makes that real with a `frame-src` policy on the page that forbids `blob:` and `data:` frames. The first frame is fed
  // again as srcdoc and starts; after that every frame starts as srcdoc at once.
  for (const theme of ['dark', 'light']) {
    const PAGE = 'invoice-template';
    const tag = `android-zoom-phone-390-${theme}-no-blob`;
    const p = await openPage({ ...PHONE, surface: 'page', theme, label: tag, query: '&frames=no-blob' });
    console.log(tag);
    await listReady(p);
    const opened = Date.now();
    await p.click(`.dc-row[data-slug="${PAGE}"] .dc-row-main`);
    await checkSoon(() => p.guest('return doc.querySelectorAll(".dc-board[data-state=\\"ready\\"]").length > 0'), `${tag}: the page starts where blob frames are blocked`, 10000);
    const took = Date.now() - opened;
    check(took < 6000, `${tag}: it starts well before the 12 s stall (${took} ms)`);
    const fed = await p.guest('const f = doc.querySelector(".dc-board[data-state=\\"ready\\"] iframe.dc-frame"); return { src: f.getAttribute("src"), base: (f.getAttribute("srcdoc") ?? "").includes("<base href=\\"about:srcdoc\\">"), sandbox: f.getAttribute("sandbox") }');
    check(fed.src === null && fed.base === true, `${tag}: the frame holds a srcdoc document with the base, and no blob address (${JSON.stringify(fed)})`);
    check(fed.sandbox === 'allow-scripts', `${tag}: the frame is still allow-scripts only (${fed.sandbox})`);
    check(await p.guest('return !doc.querySelector(".dc-board[data-state=\\"error\\"]")'), `${tag}: no "This didn't load"`);
    await p.settle(600);
    await p.shot(`${tag}-1-page`);
    await p.close();
  }
  {
    const tag = 'android-zoom-page-1400-dark-no-blob';
    const p = await openPage({ width: 1400, height: 860, surface: 'page', theme: 'dark', label: tag, query: '&frames=no-blob' });
    console.log(tag);
    await listReady(p);
    // A live thumbnail (a design with no picture yet) runs no script, so it cannot say that it did not start: it is always srcdoc.
    await checkSoon(() => p.guest('return !!doc.querySelector(".dc-thumb[data-state=\\"ready\\"] iframe.dc-thumb-frame")'), `${tag}: a live thumbnail is shown`, 10000);
    const thumb = await p.guest('const f = doc.querySelector(".dc-thumb[data-state=\\"ready\\"] iframe.dc-thumb-frame"); return { src: f.getAttribute("src"), base: (f.getAttribute("srcdoc") ?? "").includes("<base href=\\"about:srcdoc\\">"), sandbox: f.getAttribute("sandbox") }');
    check(thumb.src === null && thumb.base === true && thumb.sandbox === '', `${tag}: the live thumbnail is a srcdoc frame that runs no script (${JSON.stringify(thumb)})`);
    await p.shot(`${tag}-0-list`);
    await p.click(`.dc-card[data-slug="${SLUG}"]`);
    await wallReady(p, 1);
    await checkSoon(() => p.guest('const b = [...doc.querySelectorAll(".dc-board")].filter((x) => x.dataset.state === "loading" || x.dataset.state === "ready"); return b.length > 1 && b.every((x) => x.dataset.state === "ready")'), `${tag}: every live screen of the wall starts`, 15000);
    const frames = await p.guest('return [...doc.querySelectorAll(".dc-board[data-state=\\"ready\\"] iframe.dc-frame")].map((f) => (f.getAttribute("src") === null && f.hasAttribute("srcdoc") && f.getAttribute("sandbox") === "allow-scripts"))');
    check(frames.length > 1 && frames.every(Boolean), `${tag}: ${frames.length} screens, each a srcdoc frame that is allow-scripts only`);
    check(await p.guest('return !doc.querySelector(".dc-board[data-state=\\"error\\"]")'), `${tag}: no screen gave up`);
    await p.shot(`${tag}-1-wall`);
    // A screen loaded after the page learned (the agent wrote a file): it starts as srcdoc at once, with no blob try first.
    await p.guest('win.__dcFeedSeen = []; new MutationObserver((list) => { for (const m of list) { const f = m.target; if (f.matches?.("iframe.dc-frame")) win.__dcFeedSeen.push(m.attributeName + ":" + (f.getAttribute(m.attributeName) ?? "").slice(0, 5)); } }).observe(doc.body, { subtree: true, attributes: true, attributeFilter: ["src", "srcdoc"] })');
    await p.guest(`win.__dcFake.writeFile(${q(SLUG)}, 'screens/checkout.html')`);
    await checkSoon(() => p.guest('return win.__dcFeedSeen.some((x) => x.startsWith("srcdoc:<"))'), `${tag}: a rewritten screen loads again`, 10000);
    await p.settle(1500);
    const seen = await p.guest('return win.__dcFeedSeen');
    check(!seen.some((x) => x.startsWith('src:blob')), `${tag}: no blob frame is tried once the page knows (${seen.join(' ')})`);
    check(await p.guest('return !doc.querySelector(".dc-board[data-state=\\"error\\"]") && doc.querySelectorAll(".dc-board[data-state=\\"ready\\"]").length > 1'), `${tag}: the screens are back`);
    await p.close();
  }

  // The design file never comes back (the host holds the request until its own 20 s timeout): the page stops spinning at
  // step 1 after 12 s, still offers Copy details when the host gives up, and Try again then shows it.
  {
    const PAGE = 'invoice-template';
    const tag = 'android-zoom-phone-390-dark-render-hangs';
    // From the first request: the phone list warms the newest page's render up before it is opened.
    const p = await openPage({ ...PHONE, surface: 'page', theme: 'dark', label: tag, routes: { 'GET /designs/:slug/render': { delayMs: 20000, throws: 'HOST_TIMEOUT' }, 'GET /health': { delayMs: 20000, throws: 'HOST_TIMEOUT' } } });
    console.log(tag);
    await listReady(p);
    await p.click(`.dc-row[data-slug="${PAGE}"] .dc-row-main`);
    await p.waitFor('return !!doc.querySelector(".dc-board[data-state=\\"error\\"]")', 'the page with no design file to give up', 30000);
    const said = await p.guest('return doc.querySelector(".dc-board[data-state=\\"error\\"] .dc-placeholder")?.textContent ?? ""');
    check(said.includes('Taking too long: the design file has not come back from the service.') && said.includes('Copy details'), `${tag}: the page says the design file is taking too long (${said})`);
    await p.shot(`${tag}-1-stalled`);
    // The host holds every service request here, /health included: Copy details still answers within a few seconds, and a
    // second tap while it works does not queue another copy.
    const clip = async () => JSON.parse(await p.host('JSON.stringify(window.__host.clipboard.length)'));
    const before = await clip();
    await p.guest(`const b = [...doc.querySelectorAll('.dc-board[data-state="error"] .dc-placeholder .oc-sdk-btn')].find((x) => x.textContent.includes('Copy details')); b.click(); b.click();`);
    check(await p.guest(`return [...doc.querySelectorAll('.dc-board[data-state="error"] .dc-placeholder .oc-sdk-btn')].find((x) => x.textContent.includes('Copy details'))?.dataset.loading === 'true'`), `${tag}: Copy details shows it is working`);
    await checkSoon(async () => (await clip()) > before, `${tag}: Copy details answers while the host holds requests`, 6000);
    await p.settle(1500);
    check((await clip()) === before + 1, `${tag}: two taps made one copy (${(await clip()) - before})`);
    check(JSON.parse(await p.host('JSON.stringify(window.__host.clipboard.at(-1))')).includes('Extension: unknown'), `${tag}: the service line says unknown`);
    await p.route('GET /designs/:slug/render', null);
    await p.waitFor('return !(doc.querySelector(".dc-board .dc-placeholder")?.textContent ?? "").includes("Taking too long")', 'the host to give up on the request', 20000);
    const after = await p.guest('return doc.querySelector(".dc-board[data-state=\\"error\\"] .dc-placeholder")?.textContent ?? ""');
    check(after.includes('Try again') && after.includes('Copy details'), `${tag}: after the host gives up, Try again and Copy details stay (${after})`);
    await p.click('.dc-board[data-state="error"] .dc-placeholder .oc-sdk-btn');
    await checkSoon(() => p.guest('return doc.querySelectorAll(".dc-board[data-state=\\"ready\\"]").length > 0'), `${tag}: Try again shows the page`, 15000);
    await p.close();
  }
};

/** Copy details puts the plain-text report on the clipboard: the stopped step, the self-test, and no address. */
const copiedReport = async (p, tag, check, checkSoon) => {
  const before = JSON.parse(await p.host('JSON.stringify(window.__host.clipboard.length)'));
  await p.guest(`[...doc.querySelectorAll('.dc-board[data-state="error"] .dc-placeholder .oc-sdk-btn')].find((b) => b.textContent.includes('Copy details')).click()`);
  await checkSoon(async () => JSON.parse(await p.host('JSON.stringify(window.__host.clipboard.length)')) > before, `${tag}: Copy details wrote to the clipboard`, 8000);
  const text = JSON.parse(await p.host('JSON.stringify(window.__host.clipboard.at(-1))'));
  check(text.includes('Stopped at: before frame answered ready') && text.includes('frame loaded:') && /Self-test \(tiny frames made the same way\): blob \d+ ms, srcdoc \d+ ms, data \d+ ms/.test(text), `${tag}: the report names the step and the self-test (${text.replace(/\n/g, ' | ')})`);
  check(!/https?:\/\//.test(text) && !text.includes(':\\') && !/\/home\/|\/Users\//.test(text), `${tag}: the report holds no address or path`);
};
