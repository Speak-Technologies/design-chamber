// Visual scenario for the chat blocks (feat/chat-blocks, documentation/specs/phase-1-5-sdk-2-7.md §U7,
// §U8, §12.2): DesignCard (loading, canvas, page, no Chrome, preview not ready, not found, bad
// arguments, service down, Open and Comment, the rail not available) and DirectionPick (three
// options, a missing and a no-Chrome option, a pick, the answer replayed, a note, no options, an
// answer the host refuses, four options, the keyboard). Light and dark, at chat widths 360 and 640.
// Then the card for every other type (a whiteboard, a data page, a design system, an unknown item) and a problem the
// service answered with, at the rail's 320 and at 640.
// Then the phone (390 x 844): the card's Open that cannot open, DirectionPick, a SystemAsk that cannot reach the
// service, and how often an unanswered SystemAsk asks once its ticket has expired or while the service is down.
// `helpers` is what the other scenarios use: openPage, check, sleep.

const CARD = (slug) => ({ name: 'DesignCard', args: { slug } });
const PICK = (options, slugs, question = 'Which direction should the pricing page take?', answered = null) => ({ name: 'DirectionPick', args: { question, options, slugs }, answered });
const THREE = PICK('Warm and editorial|Clean product grid|Habit-style cards', 'coffee-subscription|northwind-pricing|habit-tracker');
const REFUSED = 'Couldn’t send your choice. Type it in the chat instead.';

export const run = async (helpers) => {
  for (const theme of ['dark', 'light']) {
    for (const width of [360, 640]) {
      await designCard(helpers, width, theme);
      await directionPick(helpers, width, theme);
    }
  }
  for (const theme of ['dark', 'light']) for (const width of [320, 640]) await otherTypes(helpers, width, theme);
  for (const theme of ['dark', 'light']) await phone(helpers, theme);
  await asking(helpers);
  await slowPreview(helpers);
  await themeSwitch(helpers);
};

/** The frame's height follows the block: the last `resize` equals the root's height. */
const sized = async (p, check, tag) => {
  await p.settle(200);
  const root = await p.guest('return Math.ceil(doc.getElementById("root").getBoundingClientRect().height)');
  const frame = await p.host('parseInt(document.getElementById("g").style.height, 10)');
  check(root > 40 && frame === root, `${tag}: the frame is as tall as the block (${frame} px for ${root} px)`);
};

const fitsWidth = (p) => p.guest('return doc.documentElement.scrollWidth <= win.innerWidth');

const designCard = async ({ openPage, check }, width, theme) => {
  const base = `blocks-card-${width}-${theme}`;
  const open = (label, block, routes = null) => openPage({ width, height: 700, surface: 'block', theme, label: `${base}-${label}`, block, routes });
  const ready = (p) => p.waitFor('return !!doc.querySelector(".dcb-card[data-state=ready] .dcb-preview[data-state=ready], .dcb-card[data-state=ready] .dcb-preview[data-state=note]")', 'the card and its preview');
  console.log(base);

  // ---- loading: the design read is held
  let p = await open('loading', CARD('coffee-subscription'), { 'GET /designs/:slug': { delayMs: 60_000, body: {} } });
  await p.waitFor('return !!doc.querySelector(".dcb-card[data-state=loading]")', 'the loading card');
  await p.settle(250);
  await p.shot(`${base}-1-loading`);
  await p.close();

  // ---- a canvas with issues: preview, screens, the badge, Open and Comment
  p = await open('canvas', CARD('coffee-subscription'));
  await ready(p);
  const canvas = await p.guest(`return {
    title: doc.querySelector('.dcb-card-title')?.textContent,
    kind: doc.querySelector('.dcb-kind')?.textContent,
    line: doc.querySelector('.dcb-card-line')?.textContent,
    badge: doc.querySelector('.dcb-checks .oc-sdk-badge')?.textContent ?? doc.querySelector('.dcb-checks [aria-hidden]')?.textContent,
    said: doc.querySelector('.dcb-checks .dcb-sr')?.textContent,
    img: doc.querySelector('.dcb-preview img')?.getAttribute('src')?.slice(0, 22),
    buttons: [...doc.querySelectorAll('.dcb-actions button')].map((b) => b.textContent.trim()),
    primary: doc.querySelector('.dcb-actions button[data-emphasis=primary]')?.textContent.trim(),
  }`);
  check(canvas.title === 'Coffee subscription' && canvas.kind === 'Canvas', `${base}: title and kind`);
  check(canvas.line === 'Screens: Home, Pricing, Checkout', `${base}: the screens line (${canvas.line})`);
  check(/^\d+ issues?$|^No issues$|^Checking$/.test(canvas.badge ?? '') && (canvas.said ?? '').startsWith('Checks: '), `${base}: the viewer's badge with its words (${canvas.badge} / ${canvas.said})`);
  check(canvas.img === 'data:image/png;base64,', `${base}: the preview is a data: PNG`);
  check(JSON.stringify(canvas.buttons) === '["Open","Comment","Present"]' && canvas.primary === 'Open', `${base}: Open (filled), Comment and Present`);
  check(!(await p.guest('return !!doc.querySelector("iframe")')), `${base}: no design HTML in the block`);
  check((await p.host('JSON.stringify(window.__host.surfacesOpened)')) === '[]', `${base}: nothing opens before a click`);
  check(await fitsWidth(p), `${base}: nothing wider than the chat column`);
  await sized(p, check, base);
  await p.shot(`${base}-2-canvas`);

  await p.click('.dcb-actions button', { text: 'Open' });
  await p.settle(150);
  check((await p.host('JSON.stringify(window.__host.surfacesOpened)')) === '["plugin:design-chamber"]', `${base}: Open opens the rail`);
  await p.click('.dcb-actions button', { text: 'Comment' });
  await p.settle(150);
  check((await p.host('window.__host.surfacesOpened.length')) === 2, `${base}: Comment opens the rail too`);
  // Where the rail cannot open (no project, or a host without it): a sentence, and the card stays.
  await p.host('window.__host.openSurfaceFails = "NO_DIRECTORY"');
  await p.click('.dcb-actions button', { text: 'Open' });
  // The toast lands after the open-request take-back, so wait for it rather than a fixed settle (was flaky).
  let toastSeen = false;
  for (let i = 0; i < 30 && !toastSeen; i += 1) {
    toastSeen = (await p.host('JSON.stringify(window.__host.toasts.map((t) => t.message))')).includes('Open Design Chamber from the rail to see it.');
    if (!toastSeen) await p.settle(100);
  }
  check(toastSeen, `${base}: the rail not here says so`);
  await p.waitFor('return !!doc.querySelector(".dcb-card[data-state=ready]") && !doc.querySelector(".dcb-actions button[aria-busy=true]")', 'the card ready again', 3000).catch(() => undefined);
  check(await p.guest('return !!doc.querySelector(".dcb-card[data-state=ready]") && !doc.querySelector(".dcb-actions button[aria-busy=true]")'), `${base}: the card stays, buttons ready again`);
  await p.shot(`${base}-3-not-here`);
  await p.close();

  // ---- a page, with its viewports
  p = await open('page', CARD('northwind-pricing'));
  await ready(p);
  const line = await p.guest('return doc.querySelector(".dcb-card-line")?.textContent');
  check(line === 'Viewports: Laptop', `${base}: a page lists its viewports (${line})`);
  await p.shot(`${base}-4-page`);
  await p.close();

  // ---- no Chrome: the kind icon and a sentence
  p = await open('nochrome', CARD('invoice-template'));
  await ready(p);
  check((await p.guest('return doc.querySelector(".dcb-preview-text")?.textContent')) === 'No preview without Chrome', `${base}: no Chrome says so`);
  await p.shot(`${base}-5-no-chrome`);
  await p.close();

  // ---- the preview is still being made: a spinner in the preview, the rest of the card ready
  p = await open('pending', CARD('onboarding-flow'));
  await p.waitFor('return !!doc.querySelector(".dcb-card[data-state=ready] .dcb-preview[data-state=loading]")', 'the pending preview');
  await p.settle(200);
  await p.shot(`${base}-6-preview-pending`);
  await p.close();

  // ---- the design is gone
  p = await open('gone', CARD('pricing-z'));
  await p.waitFor('return !!doc.querySelector(".dcb-notice")', 'the gone notice');
  check((await p.guest('return doc.querySelector(".dcb-notice-text")?.textContent')) === 'This design is no longer in your Designs folder.', `${base}: a missing design says so`);
  check(!(await p.guest('return !!doc.querySelector("button")')), `${base}: no buttons on a missing design`);
  await sized(p, check, `${base}-gone`);
  await p.shot(`${base}-7-gone`);
  await p.close();

  // ---- arguments that do not name a design folder
  p = await open('badargs', CARD('../etc'));
  await p.waitFor('return !!doc.querySelector(".dcb-notice")', 'the bad-args notice');
  check((await p.guest('return doc.querySelector(".dcb-notice-text")?.textContent')) === 'This card doesn’t point to a design.', `${base}: bad arguments say so`);
  await p.shot(`${base}-8-bad-args`);
  await p.close();

  // ---- the service does not answer, then Try again works
  p = await open('down', CARD('coffee-subscription'), { 'GET /designs/:slug': NO_ANSWER });
  await p.waitFor('return !!doc.querySelector(".dcb-notice button")', 'the service-down notice');
  check((await p.guest('return doc.querySelector(".dcb-notice-text")?.textContent')) === 'Design Chamber isn’t responding.', `${base}: the service down says so`);
  await p.shot(`${base}-9-service-down`);
  await p.route('GET /designs/:slug', null);
  await p.click('.dcb-notice button', { text: 'Try again' });
  await ready(p);
  check(true, `${base}: Try again loads the card`);
  await p.close();
};

const directionPick = async ({ openPage, check }, width, theme) => {
  const base = `blocks-pick-${width}-${theme}`;
  const open = (label, block) => openPage({ width, height: 700, surface: 'block', theme, label: `${base}-${label}`, block });
  const previews = (p, n) => p.waitFor(`return doc.querySelectorAll(".dcb-tile .dcb-preview:is([data-state=ready],[data-state=note],[data-state=missing])").length === ${n}`, 'the tile previews');
  const tiles = (p) => p.guest('return [...doc.querySelectorAll(".dcb-tile")].map((t) => ({ pressed: t.getAttribute("aria-pressed"), disabled: t.getAttribute("aria-disabled"), dimmed: t.hasAttribute("data-dimmed"), name: t.getAttribute("aria-label") }))');
  const caption = (p) => p.guest('return doc.querySelector(".dcb-caption")?.textContent');
  console.log(base);

  // ---- three options with previews, then a pick
  let p = await open('three', THREE);
  await previews(p, 3);
  check((await p.guest('return doc.querySelector(".dcb-tiles")?.getAttribute("role") === "group" && doc.querySelector(".dcb-tiles")?.getAttribute("aria-labelledby") === "dcb-question"')), `${base}: the tiles are a group named by the question`);
  check((await tiles(p)).map((t) => t.name).join(' / ') === 'A: Warm and editorial / B: Clean product grid / C: Habit-style cards', `${base}: tile names carry the letter`);
  check((await p.host('window.__host.blockAnswers.length')) === 0, `${base}: no answer before a click`);
  check(await fitsWidth(p), `${base}: nothing wider than the chat column`);
  await sized(p, check, base);
  await p.shot(`${base}-1-three`);
  await p.hover('.dcb-tile', { nth: 1 });
  await p.shot(`${base}-2-hover`);

  // Keyboard: arrows move along the group.
  await p.guest('doc.querySelectorAll(".dcb-tile")[0].focus()');
  await p.key('ArrowRight', { focus: '.dcb-tile[tabindex="0"]' });
  check((await p.guest('return [...doc.querySelectorAll(".dcb-tile")].indexOf(doc.activeElement)')) === 1, `${base}: ArrowRight moves to B`);
  await p.shot(`${base}-3-focus`);

  await p.host('window.__host.blockClick = true');
  await p.click('.dcb-tile', { nth: 1 });
  await p.waitFor('return doc.querySelector(".dcb-tile[aria-pressed=true]") !== null', 'the picked tile');
  check((await p.host('JSON.stringify(window.__host.blockAnswers)')) === '["B: Clean product grid (northwind-pricing)"]', `${base}: the click answers "B: <label> (<slug>)"`);
  check((await caption(p)) === 'You picked B.', `${base}: the caption says which`);
  const picked = await tiles(p);
  check(picked[1].pressed === 'true' && picked[0].dimmed && picked[2].dimmed && picked.every((t) => t.disabled === 'true'), `${base}: B marked, the others dimmed, all done`);
  await p.host('window.__host.blockClick = true');
  await p.click('.dcb-tile', { nth: 2 });
  await p.settle(150);
  check((await p.host('window.__host.blockAnswers.length')) === 1, `${base}: a second click does nothing`);
  await p.host('window.__host.blockClick = false');
  await p.shot(`${base}-4-picked`);
  await p.close();

  // ---- the answer replayed after a reload, and a note
  p = await open('replayed', PICK('Warm and editorial|Clean product grid|Habit-style cards', 'coffee-subscription|northwind-pricing|habit-tracker', undefined, 'C: Habit-style cards (renamed)'));
  await previews(p, 3);
  check((await tiles(p))[2].pressed === 'true' && (await caption(p)) === 'You picked C.', `${base}: a replayed answer marks its tile`);
  await p.close();
  p = await open('note', PICK('Warm and editorial|Clean product grid', 'coffee-subscription|northwind-pricing', undefined, 'Neither. Try the warm one with the grid layout.'));
  await previews(p, 2);
  check((await caption(p)) === 'You answered with a note.' && (await tiles(p)).every((t) => t.disabled === 'true' && t.pressed === 'false'), `${base}: a note answers, no tile marked`);
  await p.shot(`${base}-5-note`);
  await p.close();

  // ---- a missing design and one with no Chrome
  p = await open('missing', PICK('Warm and editorial|Sage invoice|Gone already', 'coffee-subscription|invoice-template|pricing-z'));
  await previews(p, 3);
  const notes = await p.guest('return [...doc.querySelectorAll(".dcb-tile .dcb-preview-text")].map((n) => n.textContent)');
  check(notes.includes('No preview without Chrome') && notes.includes('Not found'), `${base}: no Chrome and not found say so (${notes.join(', ')})`);
  check((await tiles(p))[2].name === 'C: Gone already. Not found in your Designs folder', `${base}: the missing tile says so to a screen reader`);
  await p.shot(`${base}-6-missing`);

  // The host refuses the answer (no click activation here): a toast, and the tiles open again.
  await p.click('.dcb-tile', { nth: 0 });
  await p.settle(250);
  check((await p.host('JSON.stringify(window.__host.toasts.map((t) => t.message))')).includes(REFUSED), `${base}: a refused answer says to type it`);
  check((await tiles(p)).every((t) => t.disabled === 'false' && t.pressed === 'false'), `${base}: the tiles open again after a refusal`);
  await p.close();

  // ---- four options
  p = await open('four', PICK('Warm|Grid|Cards|Plain', 'coffee-subscription|northwind-pricing|habit-tracker|launch-announcement', 'Pick a look for the launch page'));
  await previews(p, 4);
  check(await fitsWidth(p), `${base}: four tiles fit`);
  await sized(p, check, `${base}-four`);
  await p.shot(`${base}-7-four`);
  await p.close();

  // ---- not a question we can draw
  p = await open('invalid', PICK('Only one', 'coffee-subscription'));
  await p.waitFor('return !!doc.querySelector(".dcb-notice")', 'the invalid notice');
  check((await p.guest('return doc.querySelector(".dcb-notice-text")?.textContent')) === 'This question has no options to pick from.' && !(await p.guest('return !!doc.querySelector("button")')), `${base}: no options, no buttons`);
  await p.shot(`${base}-8-invalid`);
  await p.close();
};

/** A preview that never gets made: retried at 2, 5 and 10 s, then a sentence. Once, it takes 17 s. */
const slowPreview = async ({ openPage, check }) => {
  const tag = 'blocks-card-360-dark-not-ready';
  const p = await openPage({ width: 360, height: 700, surface: 'block', theme: 'dark', label: tag, block: CARD('onboarding-flow') });
  console.log(tag);
  await p.waitFor('return doc.querySelector(".dcb-preview-text")?.textContent === "Preview not ready yet"', 'the preview to give up', 25_000);
  check(true, `${tag}: a preview never made says it is not ready`);
  await p.shot(tag);
  await p.close();
};

/** The theme follows the host live while the block is on screen. */
const themeSwitch = async ({ openPage, check }) => {
  const tag = 'blocks-card-640-themeswitch';
  const p = await openPage({ width: 640, height: 700, surface: 'block', theme: 'dark', label: tag, block: CARD('coffee-subscription') });
  console.log(tag);
  await p.waitFor('return !!doc.querySelector(".dcb-card[data-state=ready]")', 'the card');
  const before = await p.guest('return getComputedStyle(doc.body).backgroundColor');
  await p.host('window.__host.setTheme("light")');
  await p.settle(200);
  const after = await p.guest('return getComputedStyle(doc.body).backgroundColor');
  check(before !== after && (await p.guest('return !!doc.querySelector(".dcb-card[data-state=ready] img")')), `${tag}: a theme switch repaints and keeps the card (${before} → ${after})`);
  await p.shot(tag);
  await p.close();
};

const FAKE = 'window.frames[0].__dcFake';

/** The card for the items that are not a page or canvas. Each opens on a service that is down, gets its item, then Try again. */
const otherTypes = async ({ openPage, check, checkSoon }, width, theme) => {
  const base = `blocks-card-types-${width}-${theme}`;
  console.log(base);
  const open = async (label, slug, setup) => {
    const p = await openPage({ width, height: 560, surface: 'block', theme, label: `${base}-${label}`, block: CARD(slug), routes: { 'GET /designs/:slug': NO_ANSWER } });
    await p.waitFor('return !!doc.querySelector(".dcb-notice button")', 'the service-down notice');
    if (setup) await p.host(`${setup}; true`);
    await p.route('GET /designs/:slug', null);
    await p.click('.dcb-notice button', { text: 'Try again' });
    await p.waitFor('return !!doc.querySelector(".dcb-card[data-state=ready] .dcb-preview:not([data-state=loading])")', `the ${label} card`);
    await p.settle(200);
    return p;
  };
  const read = (p) => p.guest(`return {
    title: doc.querySelector('.dcb-card-title')?.textContent,
    kind: doc.querySelector('.dcb-kind')?.textContent,
    line: doc.querySelector('.dcb-card-line')?.textContent ?? '',
    preview: doc.querySelector('.dcb-preview')?.dataset.state,
    buttons: [...doc.querySelectorAll('.dcb-actions button')].map((b) => b.textContent.trim()).join(),
  }`);
  const opens = async (p, tag) => {
    await p.click('.dcb-actions button', { text: 'Open' });
    await checkSoon(async () => (await p.host('window.__host.surfacesOpened.length')) === 1, `${tag}: Open opens the rail`);
    const left = await p.host(`JSON.stringify(${FAKE}.routeLastBody('POST /open-request'))`);
    check((await p.host('window.__host.toasts.length')) === 0, `${tag}: with no error`);
    return JSON.parse(left);
  };

  let p = await open('whiteboard', 'sprint-retro', `${FAKE}.whiteboards.seed()`);
  let card = await read(p);
  check(card.title === 'Sprint 14 retro' && card.kind === 'Whiteboard' && card.preview === 'ready' && card.buttons === 'Open,Present', `${base}: a whiteboard is its name, type, picture and buttons (${JSON.stringify(card)})`);
  check(await fitsWidth(p), `${base}: nothing wider than the chat column`);
  await sized(p, check, `${base}-whiteboard`);
  await p.shot(`${base}-1-whiteboard`);
  check((await opens(p, `${base}-whiteboard`)).slug === 'sprint-retro', `${base}: on that whiteboard`);
  await p.close();

  p = await open('data', 'store-performance', `${FAKE}.data.seed()`);
  card = await read(p);
  check(card.title === 'Store performance' && card.kind === 'Data' && card.buttons === 'Open,Present', `${base}: a data page (${JSON.stringify(card)})`);
  await p.shot(`${base}-2-data`);
  check((await opens(p, `${base}-data`)).slug === 'store-performance', `${base}: on that data page`);
  await p.close();

  p = await open('system', 'acme', null);
  card = await read(p);
  check(card.title === 'Acme' && card.kind === 'Design system' && card.preview === 'mark' && card.buttons === 'Open', `${base}: a design system (${JSON.stringify(card)})`);
  await p.shot(`${base}-3-system`);
  check((await opens(p, `${base}-system`)).system === 'acme', `${base}: Open goes to the system`);
  await p.close();

  const unknown = { type: 'unknown', slug: 'q4-storyboard', declared: 'storyboard', title: 'Q4 storyboard', reason: 'newer', updated: '2026-10-02T10:00:00.000Z' };
  p = await open('unknown', 'q4-storyboard', `${FAKE}.artifacts.add(${JSON.stringify(unknown)})`);
  card = await read(p);
  check(card.title === 'Q4 storyboard' && card.kind === 'Storyboard' && card.line === 'Made with a newer Design Chamber. Update to open it.' && card.buttons === '', `${base}: an unknown item says its name and why, with nothing to press (${JSON.stringify(card)})`);
  await p.shot(`${base}-4-unknown`);
  await p.close();

  // The service answered: its sentence, never "isn’t responding".
  p = await openPage({ width, height: 560, surface: 'block', theme, label: `${base}-problem`, block: CARD('sprint-retro'), routes: { 'GET /designs/:slug': { status: 400, body: { error: 'bad-path', message: 'Design Chamber can’t read your Designs folder. Check that this computer lets it open the folder.' } } } });
  await p.waitFor('return !!doc.querySelector(".dcb-notice button")', 'the problem notice');
  const said = await p.guest('return doc.querySelector(".dcb-notice").textContent');
  check(said.includes('This card couldn’t load.') && said.includes('can’t read your Designs folder') && !said.includes('responding'), `${base}: a real problem says what is wrong (${said})`);
  await p.shot(`${base}-5-problem`);
  await p.close();
};

const NO_ANSWER = { throws: 'The Design Chamber service is not running.' };
const ROUND_ONE = { name: 'SystemAsk', args: { kind: 'interview-1', ticket: 'sb_abcdefghij12', systemId: '', proposalId: '', calls: '' } };
const DOWN = { status: 500, body: { error: 'internal', message: 'The local service didn’t answer.' } };

/** A picture with the toast in it (`shot` clears the toasts first). */
const toastShot = async (helpers, p, name) => {
  const { data } = await p.send('Page.captureScreenshot', { format: 'png' });
  (await import('node:fs')).writeFileSync(`${helpers.outDir}/${name}.png`, Buffer.from(data, 'base64'));
};

const phone = async (helpers, theme) => {
  const { openPage, check, checkSoon, PHONE } = helpers;
  const base = `blocks-phone-390-${theme}`;
  const open = (label, block, routes = null) => openPage({ ...PHONE, surface: 'block', theme, label: `${base}-${label}`, block, routes });
  const toasts = (p) => p.host('JSON.stringify(window.__host.toasts.map((t) => t.message))');
  console.log(base);

  let p = await open('card', CARD('coffee-subscription'));
  await p.waitFor('return !!doc.querySelector(".dcb-card[data-state=ready] .dcb-preview:is([data-state=ready],[data-state=note])")', 'the card');
  check((await p.guest('return doc.documentElement.dataset.dcForm + " " + doc.documentElement.dataset.dcPointer')) === 'phone coarse', `${base}: the frame knows it is on a phone`);
  const buttons = await p.guest('return [...doc.querySelectorAll(".dcb-actions button")].map((b) => ({ t: b.textContent.trim(), h: Math.round(b.getBoundingClientRect().height) }))');
  check(buttons.map((b) => b.t).join() === 'Open,Comment,Present' && buttons.every((b) => b.h >= 44), `${base}: Open, Comment and Present, 44 px tall (${JSON.stringify(buttons)})`);
  check(await fitsWidth(p), `${base}: nothing wider than the phone`);
  await sized(p, check, base);
  await p.shot(`${base}-1-card`);
  await p.click('.dcb-actions button', { text: 'Open' });
  await checkSoon(async () => (await p.host('window.__host.surfacesOpened.length')) === 1, `${base}: Open opens Design Chamber`);
  await p.host('window.__host.openSurfaceFails = "UNSUPPORTED"');
  await p.click('.dcb-actions button', { text: 'Open' });
  await checkSoon(async () => (await toasts(p)).includes('Design Chamber can’t open here yet. Open it from the More menu in your chats list.'), `${base}: Open that cannot open points at the More menu`);
  check(!(await toasts(p)).includes('rail'), `${base}: and never says "rail"`);
  await toastShot(helpers, p, `${base}-2-card-not-here`);
  await p.close();

  p = await open('card-down', CARD('coffee-subscription'), { 'GET /designs/:slug': NO_ANSWER });
  await p.waitFor('return !!doc.querySelector(".dcb-notice button")', 'the service-down notice');
  check((await p.guest('return doc.querySelector(".dcb-notice-text")?.textContent')) === 'Design Chamber isn’t responding on your computer. Try again in a moment.', `${base}: a card says the service is on the computer`);
  await p.shot(`${base}-3-card-down`);
  await p.close();

  p = await open('pick', THREE);
  await p.waitFor('return doc.querySelectorAll(".dcb-tile .dcb-preview:is([data-state=ready],[data-state=note])").length === 3', 'the tile previews');
  check(await fitsWidth(p), `${base}: DirectionPick fits the phone`);
  await sized(p, check, `${base}-pick`);
  await p.shot(`${base}-4-pick`);
  await p.close();

  p = await open('ask-down', ROUND_ONE, { 'GET /system-builds/:ticket': DOWN });
  await p.waitFor('return !!doc.querySelector(".dcb-ask-banner")', 'the service-down banner');
  const banner = await p.guest('return doc.querySelector(".dcb-ask-banner").textContent');
  check(banner.includes('on your computer') && !banner.includes('rail'), `${base}: SystemAsk says the service is on the computer (${banner})`);
  await p.shot(`${base}-5-ask-down`);
  await p.close();
};

/** Review finding F4: an unanswered SystemAsk stops asking for a dead ticket, and asks less while the service is down. Takes about 40 s. */
const asking = async ({ openPage, check, sleep }) => {
  const tag = 'blocks-ask-polling';
  console.log(tag);
  // One page at a time: a tab behind another one is hidden, and a hidden frame never asks.
  const at = (label, answer) => openPage({ width: 480, height: 700, surface: 'block', theme: 'dark', label: `${tag}-${label}`, block: ROUND_ONE, routes: { 'GET /system-builds/:ticket': answer } });
  const hits = (p) => p.routeHits('GET /system-builds/:ticket');
  const focus = (p) => p.guest('win.dispatchEvent(new win.Event("focus"))');
  const seen = async (p) => check((await p.guest('return doc.visibilityState')) === 'visible', `${tag}: the frame is on screen`);

  let p = await at('live', { status: 200, body: { state: 'waiting', project: null } });
  await p.waitFor('return !!doc.querySelector(".dcb-q")', 'the form');
  await seen(p);
  await sleep(11_000);
  check((await hits(p)) === 3, `${tag}: an open question is asked every 5 s (${await hits(p)} reads in 11 s)`);
  await p.close();

  p = await at('expired', { status: 200, body: { state: 'expired' } });
  await p.waitFor('return doc.querySelector(".dcb-ask-banner")?.textContent.includes("expired")', 'the expired sentence');
  await seen(p);
  await sleep(11_000);
  await focus(p);
  await sleep(300);
  check((await hits(p)) === 1, `${tag}: an expired ticket is read once and never again, focus included (${await hits(p)})`);
  await p.shot(`${tag}-expired`);
  await p.close();

  p = await at('down', DOWN);
  await p.waitFor('return !!doc.querySelector(".dcb-ask-banner button")', 'the service-down banner');
  await seen(p);
  await sleep(17_000);
  check((await hits(p)) === 2, `${tag}: while the service is down the wait doubles (${await hits(p)} reads in 17 s, 4 at the usual pace)`);
  // Try again reads at once, and an answer that works puts the form back.
  await p.route('GET /system-builds/:ticket', { status: 200, body: { state: 'waiting', project: null } });
  await p.click('.dcb-ask-banner button', { text: 'Try again' });
  await p.waitFor('return !!doc.querySelector(".dcb-q")', 'the form after Try again', 3000);
  check(true, `${tag}: Try again brings the form back`);
  await p.close();
};
