// Visual scenario for the DataCard chat block (documentation/specs/phase-4-data.md BD-4, phase-4-data-technical.md
// AD-D18): one part of a data page in an agent's reply. Every state (loading, a number, a chart, a stale part, a part
// whose source failed, empty / no rows / too much, the part gone, the data page gone, a newer build's folder, the
// service down and Try again, hostile arguments), Open, the keyboard, following the page (one picture per burst of
// changes, the part dropped, the page removed), a theme switch, reduced motion and forced colours. At chat widths 320
// and 480, dark and light, then a phone (390 x 844) and a phone on its side (844 x 390).
// The blocks run their real entry (src/ui/blocks/main.ts) on the fake service; the sample data pages are seeded after the
// frame is up (`data.seed()`), and the card is handed its call with `setBlock`.

const CARD = (slug, part) => ({ name: 'DataCard', args: { slug, part } });
const DATA = 'window.frames[0].__dcFake.data';
const PICTURE = 'GET /data/:slug/parts/:part/picture';
const QUERY = 'POST /data/:slug/query';
const PAGE = 'GET /data/:slug';
const GONE_PART = 'This part isn’t there any more.';
const GONE_PAGE = 'This data page isn’t here any more.';
const STALE = 'These numbers may be out of date.';
const DOWN = { status: 500, body: { error: 'internal', message: 'The local service didn’t answer.' } };
const NEWER = { status: 409, body: { error: 'conflict', message: 'This item was made by a newer version of Design Chamber.' } };
const HELD = { delayMs: 60_000, body: {} };

// DATA_CARD=<width>-<theme> runs one rail pass only, DATA_CARD=following the following pass only (development only).
export const run = async (helpers) => {
  const only = process.env.DATA_CARD ?? '';
  if (only === 'following') return following(helpers);
  if (only === 'landscape') return landscape(helpers);
  for (const theme of ['dark', 'light']) {
    for (const width of [320, 480]) if (only === '' || only === `${width}-${theme}`) await rail(helpers, width, theme);
  }
  if (only !== '') return;
  for (const theme of ['dark', 'light']) await phone(helpers, theme);
  await landscape(helpers);
  await following(helpers);
  await themeSwitch(helpers);
  await preferences(helpers);
};

/** The frame's height follows the block: the last `resize` equals the root's height. */
const sized = async (p, check, tag) => {
  await p.settle(200);
  const root = await p.guest('return Math.ceil(doc.getElementById("root").getBoundingClientRect().height)');
  const frame = await p.host('parseInt(document.getElementById("g").style.height, 10)');
  check(root > 40 && frame === root, `${tag}: the frame is as tall as the block (${frame} px for ${root} px)`);
  return root;
};

const fitsWidth = (p) => p.guest('return doc.documentElement.scrollWidth <= win.innerWidth');

/** Opens a block frame with the sample data pages seeded, then hands it `call` (null: nothing yet). */
const openCard = async ({ openPage }, spec, call, routes = null) => {
  const p = await openPage({ surface: 'block', ...spec, routes });
  // `#root` is in the static HTML: wait until the frame's script has run and heard its first `ready`, so the fake service
  // it seeds is the one the card will ask.
  await p.waitFor('return !!doc.documentElement.dataset.dcForm', 'the block frame to start');
  await p.host(`${DATA}.seed()`);
  if (call) await p.setBlock(call);
  return p;
};

const READY = '.dcb-data[data-state=ready] .dcb-data-pic[data-state=ready] img';
const waitReady = async (p, what = 'the picture') => {
  try {
    await p.waitFor(`return !!doc.querySelector(${JSON.stringify(READY)})`, what, 20000);
  } catch (error) {
    const seen = await p.guest('return doc.getElementById("root").innerHTML.slice(0, 600)').catch(() => '(frame gone)');
    const hits = await Promise.all([PICTURE, PAGE, QUERY].map((key) => p.routeHits(key).catch(() => '?')));
    const drawn = await p.host(`${DATA}.pictureCount()`).catch(() => '?');
    const list = await p.guest('return doc.documentElement.dataset.dcForm').catch(() => '?');
    throw new Error(`${error.message}; picture/page/query hits ${hits.join('/')}, pictures drawn ${drawn}, form ${list}; the frame held: ${seen.slice(0, 120)}`);
  }
};
const noButtons = (p) => p.guest('return doc.querySelectorAll("button").length === 0');
const text = (p, sel) => p.guest(`return doc.querySelector(${JSON.stringify(sel)})?.textContent ?? null`);
const src = (p) => p.guest(`return doc.querySelector(".dcb-data-pic img")?.getAttribute("src") ?? null`);
const surfaces = (p) => p.host('JSON.stringify(window.__host.surfacesOpened)');

const rail = async (helpers, width, theme) => {
  const { check, checkSoon } = helpers;
  const base = `datacard-${width}-${theme}`;
  const open = (label, call, routes = null) => openCard(helpers, { width, height: 700, theme, label: `${base}-${label}` }, call, routes);
  console.log(base);

  // ---- loading: the picture is held; the shape of the card is already there
  let p = await open('loading', CARD('store-performance', 'revenue'), { [PICTURE]: HELD });
  await p.waitFor('return !!doc.querySelector(".dcb-data[data-state=loading]")', 'the loading card');
  await p.settle(250);
  const loading = await p.guest(`return {
    busy: doc.querySelector('.dcb-data').getAttribute('aria-busy'),
    label: doc.querySelector('.dcb-data').getAttribute('aria-label'),
    box: Math.round(doc.querySelector('.dcb-data-pic').getBoundingClientRect().height),
    bars: doc.querySelectorAll('.dcb-skel').length,
    buttons: doc.querySelectorAll('button').length,
  }`);
  check(loading.busy === 'true' && loading.label === 'Loading data part' && loading.bars === 2 && loading.buttons === 0 && loading.box >= 100, `${base}: loading is a busy card the shape of the final one (${JSON.stringify(loading)})`);
  await p.shot(`${base}-1-loading`);
  await p.close();

  // ---- a headline number: picture, age, Open
  p = await open('number', CARD('store-performance', 'revenue'));
  await waitReady(p, `the picture (step 1)`);
  const number = await p.guest(`return {
    img: doc.querySelector('.dcb-data-pic img').getAttribute('src').slice(0, 26),
    alt: doc.querySelector('.dcb-data-pic img').getAttribute('alt'),
    name: doc.getElementById(doc.querySelector('.dcb-data').getAttribute('aria-labelledby'))?.textContent,
    asOf: doc.querySelector('.dcb-data-asof')?.textContent,
    note: doc.querySelector('.dcb-data-note').hidden,
    buttons: [...doc.querySelectorAll('button')].map((b) => b.textContent.trim()),
    primary: doc.querySelector('button[data-emphasis=primary]')?.textContent.trim(),
    described: doc.querySelector('button')?.getAttribute('aria-describedby') === doc.querySelector('.dcb-data').getAttribute('aria-labelledby'),
    pic: doc.querySelector('.dcb-data-pic').getBoundingClientRect().toJSON(),
    frames: doc.querySelectorAll('#root iframe, #root script, #root object, #root embed').length,
  }`);
  check(number.img === 'data:image/svg+xml;base64,' && number.name === 'Revenue', `${base}: the picture is a data: SVG and the card is named by the part (${number.name})`);
  check(/^Revenue/.test(number.alt) && number.alt.length > 'Revenue'.length, `${base}: the picture has a text alternative with its number (${number.alt})`);
  check(/^As of \d{1,2} \w{3} \d{4}, \d\d:\d\d$|^As of \w{3} \d{1,2}, \d{4}, \d\d:\d\d$/.test(number.asOf ?? ''), `${base}: how old the numbers are (${number.asOf})`);
  check(number.note === true, `${base}: nothing else to say when the part is fine`);
  check(JSON.stringify(number.buttons) === '["Open"]' && number.primary === 'Open' && number.described, `${base}: one filled Open, described by the part's name`);
  check(number.pic.height <= 200 && number.pic.width <= width, `${base}: the picture is at most 200 px tall and fits (${Math.round(number.pic.width)} x ${Math.round(number.pic.height)})`);
  check(number.frames === 0, `${base}: no frame or script in the block`);
  check((await surfaces(p)) === '[]', `${base}: nothing opens before a click`);
  check(await fitsWidth(p), `${base}: nothing wider than the chat column`);
  check((await p.host(`${DATA}.pictureCount()`)) === 1, `${base}: one picture drawn`);
  const height = await sized(p, check, base);
  check(height <= 330, `${base}: a short card (${height} px)`);
  await p.shot(`${base}-2-number`);
  await p.click('button', { text: 'Open' });
  await checkSoon(async () => (await surfaces(p)) === '["plugin:design-chamber"]', `${base}: Open opens Design Chamber`);
  await p.host('window.__host.openSurfaceFails = "UNSUPPORTED"');
  await p.click('button', { text: 'Open' });
  await checkSoon(async () => (await p.host('JSON.stringify(window.__host.toasts.map((t) => t.message))')).includes('Open Design Chamber from the rail to see it.'), `${base}: Open where there is no rail says where to go`);
  await p.close();

  // ---- a chart
  p = await open('chart', CARD('store-performance', 'orders-by-day'));
  await waitReady(p, `the picture (step 2)`);
  const alt = await p.guest('return doc.querySelector(".dcb-data-pic img").getAttribute("alt")');
  check(/^Orders by day/.test(alt), `${base}: a chart's alternative starts with its title (${alt.slice(0, 80)})`);
  await sized(p, check, `${base}-chart`);
  await p.shot(`${base}-3-chart`);
  await p.close();

  // ---- stale numbers
  p = await open('stale', CARD('store-performance', 'refund-rate'));
  await waitReady(p, `the picture (step 3)`);
  await checkSoon(async () => (await text(p, '.dcb-data-note')) === STALE, `${base}: a stale part says the numbers may be out of date`);
  check((await p.guest('return doc.querySelector(".dcb-data-note").getAttribute("role")')) === 'status', `${base}: and it is read out politely`);
  check(/^As of /.test((await text(p, '.dcb-data-asof')) ?? ''), `${base}: with the age of the last good read`);
  await p.shot(`${base}-4-stale`);
  await p.close();

  // ---- the source failed: the sentence the part carries, Open still there
  const failed = { part: 'first-reply', state: 'error', message: 'Couldn’t load tickets.csv: the file was being written.', asOf: null, stale: false, data: null };
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160" viewBox="0 0 320 160" role="img" aria-label="First reply time"><title>First reply time</title><desc></desc><rect width="320" height="160" fill="#888"/></svg>';
  p = await open('error', CARD('support-desk', 'first-reply'), {
    [PICTURE]: { body: { svg, asOf: null, title: 'First reply time', state: 'error' } },
    [QUERY]: { body: { results: [failed], formulas: [], filterOptions: {}, readAloud: [], rejected: [] } },
  });
  await waitReady(p, `the picture (step 4)`);
  await checkSoon(async () => (await text(p, '.dcb-data-note')) === 'Couldn’t load tickets.csv: the file was being written.', `${base}: a failed source says why in plain words`);
  check((await text(p, '.dcb-data-asof')) === '' && (await p.guest('return doc.querySelector(".dcb-data-asof").hidden')), `${base}: and shows no age`);
  check((await p.guest('return [...doc.querySelectorAll("button")].map((b) => b.textContent.trim()).join()')) === 'Open', `${base}: Open stays`);
  await p.shot(`${base}-5-source-failed`);
  await p.close();

  // ---- empty, no rows, too much
  for (const [part, line] of [['csat', 'This part has nothing to show yet.'], ['by-agent', 'There are no rows to show.'], ['all-tickets', 'This part is too big to show here. Open the data page to see it.']]) {
    p = await open(`state-${part}`, CARD('support-desk', part));
    await waitReady(p, `the picture (step 5)`);
    await checkSoon(async () => (await text(p, '.dcb-data-note')) === line, `${base}: ${part} says "${line}"`);
    if (part === 'all-tickets') await p.shot(`${base}-6-too-much`);
    await p.close();
  }

  // ---- the part is gone: one sentence, no button at all
  p = await open('part-gone', CARD('store-performance', 'no-such-part'));
  await p.waitFor('return !!doc.querySelector(".dcb-notice")', 'the part-gone notice');
  check((await text(p, '.dcb-notice-text')) === GONE_PART && (await noButtons(p)), `${base}: a part that is gone says so and has no buttons`);
  await sized(p, check, `${base}-part-gone`);
  await p.shot(`${base}-7-part-gone`);
  await p.close();

  // ---- the data page is gone
  p = await open('page-gone', CARD('no-such-page', 'revenue'));
  await p.waitFor('return !!doc.querySelector(".dcb-notice")', 'the page-gone notice');
  check((await text(p, '.dcb-notice-text')) === GONE_PAGE && (await noButtons(p)), `${base}: a data page that is gone says so and has no buttons`);
  await p.shot(`${base}-8-page-gone`);
  await p.close();

  // ---- a folder of a newer build: the service's own sentence, nothing to press
  p = await open('newer', CARD('store-performance', 'revenue'), { [PICTURE]: NEWER });
  await p.waitFor('return !!doc.querySelector(".dcb-notice")', 'the newer-build notice');
  check((await text(p, '.dcb-notice-text')) === 'This item was made by a newer version of Design Chamber.' && (await noButtons(p)), `${base}: another build's folder says so and has no buttons`);
  await p.close();

  // ---- the service is down: Try again reads once more
  p = await open('down', CARD('store-performance', 'revenue'), { [PICTURE]: DOWN, [QUERY]: DOWN, [PAGE]: DOWN });
  await p.waitFor('return !!doc.querySelector(".dcb-notice button")', 'the service-down notice');
  check((await text(p, '.dcb-notice-text')) === 'Design Chamber isn’t responding.', `${base}: a service that does not answer says so`);
  await p.shot(`${base}-9-down`);
  await p.clearRoutes();
  await p.click('.dcb-notice button', { text: 'Try again' });
  await waitReady(p, 'the card after Try again');
  check(true, `${base}: Try again brings the card back`);
  await p.close();

  // ---- hostile arguments: refused at the door, the service is never asked
  for (const [slug, part] of [['../etc', 'revenue'], ['store-performance', '../x'], ['', 'revenue'], ['store-performance', '']]) {
    p = await open('hostile', CARD(slug, part));
    await p.waitFor('return !!doc.querySelector(".dcb-notice")', 'the refusal');
    check((await text(p, '.dcb-notice-text')) === 'This card doesn’t point to a part of a data page.' && (await noButtons(p)), `${base}: ${JSON.stringify([slug, part])} is refused with a plain sentence`);
    const asked = (await p.routeHits(PICTURE)) + (await p.routeHits(QUERY)) + (await p.routeHits(PAGE));
    check(asked === 0 && (await p.host(`${DATA}.pictureCount()`)) === 0, `${base}: ${JSON.stringify([slug, part])} never reached the service (${asked} requests)`);
    await p.close();
  }
};

const phone = async (helpers, theme) => {
  const { check, checkSoon, PHONE } = helpers;
  const base = `datacard-phone-390-${theme}`;
  const open = (label, call, routes = null) => openCard(helpers, { ...PHONE, theme, label: `${base}-${label}` }, call, routes);
  console.log(base);

  let p = await open('card', CARD('store-performance', 'orders-by-day'));
  await waitReady(p, `the picture (step 6)`);
  check((await p.guest('return doc.documentElement.dataset.dcForm + " " + doc.documentElement.dataset.dcPointer')) === 'phone coarse', `${base}: the frame knows it is on a phone`);
  const open44 = await p.guest('return [...doc.querySelectorAll("button")].map((b) => Math.round(b.getBoundingClientRect().height))');
  check(open44.length === 1 && open44[0] >= 44, `${base}: Open is 44 px tall (${open44})`);
  check(await fitsWidth(p), `${base}: nothing wider than the phone`);
  await sized(p, check, base);
  await p.shot(`${base}-1-chart`);
  await p.host('window.__host.openSurfaceFails = "UNSUPPORTED"');
  await p.click('button', { text: 'Open' });
  await checkSoon(async () => (await p.host('JSON.stringify(window.__host.toasts.map((t) => t.message))')).includes('Design Chamber can’t open here yet. Open it from the More menu in your chats list.'), `${base}: Open that cannot open points at the More menu`);
  await p.close();

  p = await open('down', CARD('store-performance', 'revenue'), { [PICTURE]: DOWN, [PAGE]: DOWN, [QUERY]: DOWN });
  await p.waitFor('return !!doc.querySelector(".dcb-notice button")', 'the service-down notice');
  check((await text(p, '.dcb-notice-text')) === 'Design Chamber isn’t responding on your computer. Try again in a moment.', `${base}: a card says the service is on the computer`);
  await p.shot(`${base}-2-down`);
  await p.close();

  p = await open('gone', CARD('store-performance', 'no-such-part'));
  await p.waitFor('return !!doc.querySelector(".dcb-notice")', 'the part-gone notice');
  check((await text(p, '.dcb-notice-text')) === GONE_PART && (await noButtons(p)), `${base}: the part is gone, no buttons`);
  await p.shot(`${base}-3-gone`);
  await p.close();
};

/** A phone on its side: 844 x 390. The card must fit the height the host gives. */
const landscape = async (helpers) => {
  const { check, PHONE } = helpers;
  for (const theme of ['dark', 'light']) {
    const base = `datacard-landscape-844-${theme}`;
    console.log(base);
    const p = await openCard(helpers, { ...PHONE, width: 844, height: 390, theme, label: base }, CARD('store-performance', 'orders-by-day'));
    await waitReady(p, `the picture (step 7)`);
    const height = await sized(p, check, base);
    check(height <= 390, `${base}: the card is no taller than the screen (${height} px of 390)`);
    check(await fitsWidth(p), `${base}: nothing wider than the screen`);
    const pic = await p.guest('return Math.round(doc.querySelector(".dcb-data-pic").getBoundingClientRect().width)');
    check(pic <= 520, `${base}: the picture stays at most 520 px wide (${pic})`);
    await p.shot(`${base}-1-chart`);
    await p.close();
  }
};

/** Following the page: one picture per burst, the part taken away, the page removed. */
const following = async (helpers) => {
  const { check, checkSoon } = helpers;
  const base = 'datacard-following-480-dark';
  console.log(base);
  let p = await openCard(helpers, { width: 480, height: 700, theme: 'dark', label: base }, CARD('store-performance', 'orders-by-day'));
  await waitReady(p, `the picture (step 8)`);
  await p.settle(600);
  const first = await src(p);
  check((await p.host(`${DATA}.pictureCount()`)) === 1, `${base}: one picture so far, and the feed's first answer asks for nothing more`);
  // The agent writes the page twice in a row: one read for the burst.
  await p.host(`${DATA}.agentWrite('store-performance', 'Store performance', { nudge: 40 }); ${DATA}.agentWrite('store-performance', 'Store performance', { nudge: 80 })`);
  await checkSoon(async () => (await src(p)) !== first && (await src(p)) !== null, `${base}: the picture follows a change of the page's data`);
  await p.settle(900);
  const drawn = await p.host(`${DATA}.pictureCount()`);
  check(drawn === 2, `${base}: two changes in a burst drew one new picture, not two (${drawn} pictures)`);
  // Another page changing is not this card's business.
  await p.host(`${DATA}.agentWrite('support-desk', 'Support desk')`);
  await p.settle(900);
  check((await p.host(`${DATA}.pictureCount()`)) === drawn, `${base}: another data page changing draws nothing`);
  // The part is taken off the page: the card says so and shows no buttons.
  await p.host(`${DATA}.dropPart('store-performance', 'orders-by-day')`);
  await checkSoon(async () => (await text(p, '.dcb-notice-text')) === GONE_PART && (await noButtons(p)), `${base}: a part taken off the page turns into the part-gone card with no buttons`);
  await p.shot(`${base}-1-dropped`);
  await p.close();

  p = await openCard(helpers, { width: 480, height: 700, theme: 'dark', label: `${base}-removed` }, CARD('store-performance', 'revenue'));
  await waitReady(p, `the picture (step 9)`);
  await p.settle(600);
  await p.host(`${DATA}.remove('store-performance')`);
  await checkSoon(async () => (await text(p, '.dcb-notice-text')) === GONE_PAGE && (await noButtons(p)), `${base}: a data page removed turns into the page-gone card with no buttons`);
  await p.close();

  // A refresh that fails keeps the last picture and says so.
  p = await openCard(helpers, { width: 480, height: 700, theme: 'dark', label: `${base}-outage` }, CARD('store-performance', 'orders-by-day'));
  await waitReady(p, `the picture (step 10)`);
  await p.settle(600);
  const before = await src(p);
  await p.route(PICTURE, DOWN);
  await p.route(PAGE, DOWN);
  await p.host(`${DATA}.agentWrite('store-performance', 'Store performance', { nudge: 10 })`);
  await checkSoon(async () => (await text(p, '.dcb-data-note')) === 'Couldn’t update just now. This is the last picture.', `${base}: a failed refresh says the picture is the last one`);
  check((await src(p)) === before, `${base}: and keeps that picture on screen`);
  await p.shot(`${base}-2-outage`);
  await p.close();

  // The source fails on a later read: the last picture with good numbers stays, the sentence goes under it.
  p = await openCard(helpers, { width: 480, height: 700, theme: 'dark', label: `${base}-failed` }, CARD('store-performance', 'orders-by-day'));
  await waitReady(p, 'the picture (failed source)');
  await p.settle(600);
  const good = await src(p);
  const asOfGood = await text(p, '.dcb-data-asof');
  const failedSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="440" height="200" viewBox="0 0 440 200" role="img"><title>Orders by day</title><desc></desc></svg>';
  await p.route(PICTURE, { body: { svg: failedSvg, asOf: null, title: 'Orders by day', state: 'error' } });
  await p.route(QUERY, { body: { results: [{ part: 'orders-by-day', state: 'error', message: 'Couldn’t load orders.csv: the file was being written.', asOf: null, stale: false, data: null }], formulas: [], filterOptions: {}, readAloud: [], rejected: [] } });
  await p.host(`${DATA}.agentWrite('store-performance', 'Store performance', { nudge: 10 })`);
  await checkSoon(async () => (await text(p, '.dcb-data-note')) === 'Couldn’t load orders.csv: the file was being written.', `${base}: a failed source says why under the last good picture`);
  check((await src(p)) === good && (await text(p, '.dcb-data-asof')) === asOfGood, `${base}: and keeps that picture and its age`);
  await p.shot(`${base}-3-failed-source-kept`);
  await p.close();
};

const themeSwitch = async (helpers) => {
  const { check, checkSoon } = helpers;
  const tag = 'datacard-480-themeswitch';
  console.log(tag);
  const p = await openCard(helpers, { width: 480, height: 700, theme: 'dark', label: tag }, CARD('store-performance', 'orders-by-day'));
  await waitReady(p, `the picture (step 11)`);
  await p.settle(500);
  const before = await src(p);
  const bg = await p.guest('return getComputedStyle(doc.body).backgroundColor');
  await p.host('window.__host.setTheme("light")');
  await checkSoon(async () => (await src(p)) !== before, `${tag}: a theme switch draws the picture again in the new scheme`);
  check(bg !== (await p.guest('return getComputedStyle(doc.body).backgroundColor')), `${tag}: and the card repaints`);
  check((await p.host(`${DATA}.pictureCount()`)) === 2, `${tag}: one more picture, not a stream of them`);
  await p.shot(tag);
  await p.close();
};

/** Keyboard, reduced motion and forced colours. */
const preferences = async (helpers) => {
  const { check, checkSoon } = helpers;
  const tag = 'datacard-320-light-preferences';
  console.log(tag);
  let p = await openCard(helpers, { width: 320, height: 700, theme: 'light', label: tag }, CARD('store-performance', 'revenue'));
  await waitReady(p, `the picture (step 12)`);
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await p.settle(300);
  check(await p.guest('return doc.getAnimations().length === 0'), `${tag}: nothing animates under reduced motion`);
  await p.guest('doc.querySelector("button").focus(); return true');
  check(await p.guest('return doc.activeElement?.textContent.trim() === "Open"'), `${tag}: Open takes the keyboard focus`);
  await p.key(' ', { code: 'Space' });
  await checkSoon(async () => (await surfaces(p)) === '["plugin:design-chamber"]', `${tag}: Space on the focused Open opens Design Chamber (a real button)`);
  await p.close();

  p = await openCard(helpers, { width: 320, height: 700, theme: 'dark', label: `${tag}-forced` }, CARD('store-performance', 'revenue'), { [PICTURE]: HELD });
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
  await p.waitFor('return !!doc.querySelector(".dcb-data[data-state=loading]")', 'the loading card');
  await p.settle(300);
  check(await p.guest('return [...doc.querySelectorAll(".dcb-skel")].every((n) => parseFloat(getComputedStyle(n).borderTopWidth) >= 1)'), `${tag}: in forced colours the loading bars have an outline`);
  await p.shot(`${tag}-forced-loading`);
  await p.close();

  p = await openCard(helpers, { width: 320, height: 700, theme: 'dark', label: `${tag}-forced-ready` }, CARD('store-performance', 'refund-rate'));
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
  await waitReady(p, `the picture (step 13)`);
  await p.settle(300);
  check(await p.guest('const b = doc.querySelector("button"); const r = b.getBoundingClientRect(); return r.width > 40 && r.height > 20 && getComputedStyle(b).borderTopWidth !== "0px"'), `${tag}: in forced colours Open keeps its outline`);
  await p.shot(`${tag}-forced-ready`);
  await p.close();
};
