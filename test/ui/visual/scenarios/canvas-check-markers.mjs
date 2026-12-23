// Check findings as markers on the design wall (documentation/specs/borrowed-features.md, item 5a) and the card's
// Use --token (5b, the harness's fake edit). Real clicks and keys: markers at the corner of their element or screen, merged
// when zoomed out, pinned to the edge when off screen, the card, the token button with Undo, Show on the wall, Play.

const BADGE = '.dc-checks-badge';
const MARK = '.dc-checkmark';
const CARD = '.dc-checkcard';
const COLOUR = '#b4532a';
/** A token's dark value as a long formula, with markup in it that must stay words. */
const DARK = 'color-mix(in srgb, <b>var(--ink)</b> 30%, light-dark(#111111, #eeeeee))';

const finding = (code, screen, over = {}) => ({ code, file: `screens/${screen}.html`, screen, viewport: null, ...over });
const EXTRA = [
  finding('ref-missing', 'home', { detail: 'assets/steam.png', selector: 'h1' }),
  finding('system-colour-token', 'home', { params: { system: 'Ember', name: 'Home', colour: COLOUR, tokens: ['--accent'], fix: '--accent', fixDark: DARK } }),
  finding('doc-title', 'checkout', { selector: '.not-in-this-screen' }),
];
const NOTE = finding('token-hardcoded', 'home', { params: { count: 4, colour: COLOUR, fix: '--brand-500', fixDark: DARK } });

// DC_CHECKS_ONLY=<regex of canvas, page, touch> limits the parts while iterating.
export const run = async (helpers) => {
  const wanted = (part) => !process.env.DC_CHECKS_ONLY || new RegExp(process.env.DC_CHECKS_ONLY).test(part);
  for (const theme of wanted('canvas') ? ['dark', 'light'] : []) {
    await canvas(helpers, { surface: 'page', width: 1400, theme });
    await canvas(helpers, { surface: 'panel', width: 320, theme });
  }
  if (wanted('page')) await page(helpers, { theme: 'light' });
  if (wanted('touch')) await touch(helpers, { theme: 'dark' });
};

/** A finger (tablet, coarse pointer): every marker is a 44 px target, and where two targets meet the nearer marker wins. */
const touch = async ({ openPage, check, checkSoon, listReady, wallReady, thumbsReady }, { theme }) => {
  const tag = `check-markers-touch-${theme}`;
  const p = await openPage({ width: 1024, height: 768, surface: 'page', theme, label: tag, device: { formFactor: 'tablet', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 0, left: 0 }, keyboard: 0 } });
  console.log(tag);
  await listReady(p);
  await thumbsReady(p);
  // Two small parts side by side, so their two markers can be brought close by zooming.
  await p.route('GET /designs/:slug/render/chunk', { body: '<!doctype html><html><head><style>body{margin:0;height:800px;background:#fff}div{position:absolute;top:300px;width:60px;height:60px;background:#c7d2fe}#one{left:440px}#two{left:540px}</style></head><body><div id="one"></div><div id="two"></div></body></html>' });
  await p.click('.dc-card[data-slug="coffee-subscription"] .dc-card-main');
  await wallReady(p, 2);
  await p.settle(600);
  await p.host(`window.frames[0].__dcFake.checks.setExtra('coffee-subscription', ${JSON.stringify([finding('doc-title', 'home', { selector: '#one' }), finding('doc-lang', 'home', { selector: '#two' })])})`);
  const pair = () =>
    p.guest(`const all = [...doc.querySelectorAll('${MARK}')].map((el) => { const r = el.getBoundingClientRect(); return { name: el.getAttribute('aria-label'), edge: el.dataset.edge === 'true', x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
      const one = all.findIndex((m) => !m.edge && m.name.includes('no <title>') && m.name.includes('home.html')); const two = all.findIndex((m) => !m.edge && m.name.includes('no lang') && m.name.includes('home.html'));
      if (one < 0 || two < 0) return null; const [a, b] = [all[Math.min(one, two)], all[Math.max(one, two)]]; return { a, b, gap: Math.hypot(a.x - b.x, a.y - b.y) };`);
  await checkSoon(() => p.guest(`return doc.querySelectorAll('${MARK}').length > 0`), `${tag}: markers show`);
  let close = await pair();
  for (let step = 0; step < 16 && !(close !== null && close.gap >= 26 && close.gap < 40); step += 1) {
    const at = await p.guest(`const r = doc.querySelector('.dc-board iframe').getBoundingClientRect(); return { x: r.x + r.width * 0.39, y: r.y + r.height * 0.4 };`);
    await p.wheel(at.x, at.y, 0, close !== null && close.gap >= 40 ? 40 : -40, { ctrl: true });
    await p.settle(400);
    close = await pair();
  }
  check(close !== null && close.gap >= 26 && close.gap < 40, `${tag}: two markers stand close (${close?.gap})`);
  if (close === null) return;
  const { a, b, gap } = close;
  const expanded = (name) => p.guest(`return doc.querySelector('${MARK}[aria-label=${JSON.stringify(name)}]')?.getAttribute('aria-expanded') === 'true'`);
  /** A point this far from `from`, towards (or with a minus, away from) `to`. */
  const towards = (from, to, by) => ({ x: from.x + ((to.x - from.x) / gap) * by, y: from.y + ((to.y - from.y) / gap) * by });
  await p.shot(`${tag}-1-close`);
  // Outside the 24 px box, inside the 44 px target.
  const out = towards(a, b, -18);
  await p.tap(out.x, out.y);
  await checkSoon(() => expanded(a.name), `${tag}: a tap just beside a marker opens it`);
  await p.key('Escape');
  await p.settle(600);
  // Nearer the first one, but under the second one's target.
  const near = towards(a, b, gap / 2 - 2);
  await p.tap(near.x, near.y);
  await checkSoon(() => expanded(a.name), `${tag}: between two markers the nearer one is pressed`);
};

const canvas = async ({ openPage, check, checkSoon, listReady, wallReady, thumbsReady }, { surface, width, theme }) => {
  const rail = surface === 'panel';
  const tag = `check-markers-${rail ? 'rail' : 'page'}-${width}-${theme}`;
  const p = await openPage({ width, height: rail ? 780 : 900, surface, theme, label: tag });
  console.log(tag);
  await listReady(p);
  await thumbsReady(p);
  const item = rail ? '.dc-row[data-slug="coffee-subscription"]' : '.dc-card[data-slug="coffee-subscription"]';
  const open = async () => {
    await p.guest(`doc.querySelector('${item}')?.scrollIntoView({ block: 'center' })`);
    await p.click(`${item} ${rail ? '.dc-row-main' : '.dc-card-main'}`);
    await wallReady(p, 2);
    await p.settle(500);
  };
  await open();
  await p.host(`window.frames[0].__dcFake.checks.setExtra('coffee-subscription', ${JSON.stringify(EXTRA)})`);

  const marks = () =>
    p.guest(`const layer = doc.querySelector('.dc-checkmarks'); if (!layer || layer.hidden) return [];
      const wall = doc.querySelector('.dc-wall').getBoundingClientRect();
      return [...layer.querySelectorAll('${MARK}')].map((el) => { const r = el.getBoundingClientRect(); return { name: el.getAttribute('aria-label'), severity: el.dataset.severity, edge: el.dataset.edge === 'true', count: Number(el.querySelector('.dc-checkmark-count')?.textContent ?? 1), tag: el.tagName, x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), inside: r.left >= wall.left - 1 && r.right <= wall.right + 1 && r.top >= wall.top - 1 && r.bottom <= wall.bottom + 1 }; });`);
  const total = async () => (await marks()).reduce((sum, one) => sum + one.count, 0);
  /** The toolbar's own Fit: the whole wall in view again, wherever focus is. */
  const fit = async () => {
    await p.click('.dc-group .oc-sdk-btn', { text: 'Fit' });
    await p.settle(500);
  };
  /** Zoom towards the Home laptop board's heading until its finding has a marker of its own (on a narrow rail they merge at Fit). */
  const toHeading = async () => {
    await fit();
    for (let step = 0; step < 14; step += 1) {
      // Zoomed in far enough that the finding has a marker of its own and its board is live (a narrow rail unloads small ones).
      if (step >= 3 && (await marks()).some((one) => !one.edge && one.name.startsWith('1 error: screens/home.html links to a file'))) return;
      const at = await p.guest(`const r = doc.querySelector('.dc-board iframe').getBoundingClientRect(); return { x: r.x + r.width * 0.3, y: r.y + r.height * 0.4 };`);
      await p.wheel(at.x, at.y, 0, -100, { ctrl: true });
      await p.settle(300);
    }
  };
  const issues = () => p.guest(`return Number(/(\\d+) issue/.exec(doc.querySelector('${BADGE}')?.getAttribute('aria-label') ?? '')?.[1] ?? 0)`);
  const nameOf = async (test) => {
    await checkSoon(async () => (await marks()).some(test), `${tag}: the marker is there`);
    return (await marks()).find(test)?.name;
  };
  const press = (name) => p.click(`${MARK}[aria-label=${JSON.stringify(name)}]`);
  const key = async (value, times = 1) => {
    for (let index = 0; index < times; index += 1) await p.key(value, { focus: '.dc-wall' });
    await p.settle(400);
  };

  await checkSoon(async () => (await issues()) === 6 && (await total()) === 6, `${tag}: every counted finding with a screen is in a marker (${await total()} of ${await issues()})`);
  let now = await marks();
  check(now.length > 1 && now.every((one) => one.tag === 'BUTTON' && /(error|warning)/.test(one.name) && one.inside), `${tag}: the markers are named buttons inside the wall (${JSON.stringify(now.map((one) => one.name))})`);
  await p.shot(`${tag}-1-fit`);
  // On its element: the h1 finding's marker is at the h1's top right, not at the board's.
  await toHeading();
  const onHeading = await p.guest(`const b = [...doc.querySelectorAll('.dc-board')][0].querySelector('iframe').getBoundingClientRect(); const m = [...doc.querySelectorAll('${MARK}')].find((el) => el.getAttribute('aria-label').includes('home.html links to a file'))?.getBoundingClientRect(); return m ? { dx: Math.round(b.right - (m.x + 12)), dy: Math.round((m.y + 12) - b.top) } : null;`);
  check(onHeading !== null && onHeading.dx > 8 && onHeading.dy > 8, `${tag}: the element's marker sits on the element, inside the board (${JSON.stringify(onHeading)})`);
  await p.shot(`${tag}-1-element`);
  await fit();

  // Tab goes marker to marker in the order they are in the wall.
  await p.guest(`doc.querySelector('${MARK}').focus()`);
  await p.key('Tab');
  check(await p.guest(`const all = [...doc.querySelectorAll('${MARK}')]; return doc.activeElement === all[1]`), `${tag}: Tab moves to the next marker`);

  await key('-', 8);
  now = await marks();
  check(now.some((one) => one.count > 1) && (await total()) === 6, `${tag}: zoomed out the markers merge with a count and none is lost (${JSON.stringify(now.map((one) => one.count))})`);
  await p.shot(`${tag}-2-zoomed-out`);

  await fit();
  await key('+', 8);
  for (let step = 0; step < 12 && !(await marks()).some((one) => one.edge); step += 1) await key('+');
  now = await marks();
  check(now.some((one) => one.edge) && (await total()) === 6 && now.every((one) => one.inside), `${tag}: zoomed in, the ones off screen are pinned to the edge (${JSON.stringify(now.map((one) => [one.edge, one.count, one.inside, one.x, one.y]))})`);
  await p.shot(`${tag}-2b-zoomed-in`);
  await p.shot(`${tag}-3-zoomed-in`);
  const pin = await nameOf((one) => one.edge);
  if (pin !== undefined) {
    const camera = () => p.guest(`return doc.querySelector('.dc-world')?.style.transform ?? doc.querySelector('.dc-wall').firstElementChild.style.transform`);
    const before = await camera();
    await press(pin);
    await checkSoon(async () => (await camera()) !== before && (await p.guest(`return !!doc.querySelector('${CARD}')`)), `${tag}: pressing an edge pin moves the camera there and opens its card`);
    await p.settle(600);
    await p.shot(`${tag}-4-after-pin`);
    await p.key('Escape');
  }
  await fit();

  // The card on one element: the sentence, the element selected, Escape gives focus back.
  await toHeading();
  const heading = await nameOf((one) => one.name.startsWith('1 error: screens/home.html links to a file'));
  await press(heading);
  await checkSoon(() => p.guest(`return doc.querySelector('${CARD}')?.textContent.includes('home.html links to a file') && !doc.querySelector('${CARD} .oc-sdk-btn[title*="var("]')`), `${tag}: the card says the sentence and offers no token where there is none`);
  await checkSoon(() => p.guest(`return [...doc.querySelectorAll('.dc-board .dc-selected')].some((el) => el.getClientRects().length > 0 && el.getBoundingClientRect().width > 0)`), `${tag}: pressing the marker selects its element`);
  await checkSoon(() => p.guest(`return !!doc.activeElement?.closest('${CARD}') && !doc.querySelector('.dc-pop textarea, .dc-composer textarea')`), `${tag}: focus is in the card and no empty comment box stays`);
  await p.shot(`${tag}-5-card`);
  check(await p.guest(`const c = doc.querySelector('${CARD}').getBoundingClientRect(); const w = doc.querySelector('.dc-wall').getBoundingClientRect(); return c.left >= w.left && c.right <= w.right + 1 && c.top >= w.top && c.bottom <= w.bottom + 1`), `${tag}: the card fits the wall`);
  await p.key('Escape');
  await checkSoon(() => p.guest(`return !doc.querySelector('${CARD}') && doc.activeElement?.getAttribute('aria-label') === ${JSON.stringify(heading)}`), `${tag}: Escape closes the card and focus goes back to the marker`);

  // Use --accent: one request, the notice with Undo, the finding gone.
  await fit();
  const colour = await nameOf((one) => one.name.includes('from the internet'));
  await press(colour);
  await p.waitFor(`return !!doc.querySelector('${CARD} .oc-sdk-btn[title*="var("]')`, 'the token button');
  await p.shot(`${tag}-6-token-card`);
  check(await p.guest(`return doc.querySelector('${CARD} .oc-sdk-btn[title*="var("]').textContent.trim() === 'Use --accent'`), `${tag}: the button names the token`);
  const dark = await p.guest(`const button = doc.querySelector('${CARD} .oc-sdk-btn[title*="var("]'); const line = button.closest('.dc-checkcard-item').querySelector('.dc-checkcard-dark'); if (!line) return null;
    const r = line.getBoundingClientRect(); return { text: line.textContent, inside: line.children.length, below: r.top >= button.getBoundingClientRect().bottom - 1, lines: r.height / parseFloat(win.getComputedStyle(line).lineHeight) };`);
  check(dark !== null && dark.text === `Dark mode value: ${DARK}` && dark.inside === 0 && dark.below && dark.lines > 0.9 && dark.lines < 2.2, `${tag}: one line under the button gives the dark value as words, two lines high at most (${JSON.stringify(dark)})`);
  await p.click(`${CARD} .oc-sdk-btn[title*="var("]`);
  await checkSoon(() => p.guest(`return [...doc.querySelectorAll('.dc-notices .oc-sdk-banner, .oc-sdk-banner')].some((el) => /Used --accent in \\d+ places? in Home\\./.test(el.textContent))`), `${tag}: the notice says what was done`);
  const sent = await p.routeLastBody('POST /designs/:slug/edits');
  check(sent?.op === 'use-token' && sent.screen === 'home' && sent.colour === COLOUR && sent.token === '--accent' && typeof sent.base === 'string', `${tag}: the request is the use-token op (${JSON.stringify(sent)})`);
  await p.shot(`${tag}-7-used`);
  await p.click('.oc-sdk-banner .oc-sdk-btn', { text: 'Undo' });
  await checkSoon(() => p.guest(`return [...doc.querySelectorAll('.oc-sdk-banner')].some((el) => el.textContent.includes('Undone'))`), `${tag}: Undo takes it back`);

  // A colour of the design's own tokens.css is a note: it has no marker, so the Checks list carries the button.
  const extra = (findings) => p.host(`window.frames[0].__dcFake.checks.setExtra('coffee-subscription', ${JSON.stringify(findings)})`);
  await extra(EXTRA);
  await p.settle(1500);
  const before = await total();
  await extra([...EXTRA, NOTE]);
  await p.click(BADGE);
  await p.waitFor('return !!doc.querySelector(".dc-checks-group summary")', 'the notes group');
  await p.settle(400);
  check((await total()) === before, `${tag}: a note still has no marker (${before}, then ${await total()})`);
  await p.click('.dc-checks-group summary', { text: 'Notes' });
  const ROW = '.dc-checks-item .oc-sdk-btn[title*="var("]';
  await p.waitFor(`return !!doc.querySelector('${ROW}')`, 'the button on the note');
  await p.settle(400);
  await p.shot(`${tag}-9-note`);
  const row = await p.guest(`const button = doc.querySelector('${ROW}'); const line = button.closest('.dc-checks-item').querySelector('.dc-checkcard-dark'); return { button: button.textContent.trim(), dark: line?.textContent ?? null };`);
  check(row.button === 'Use --brand-500' && row.dark === `Dark mode value: ${DARK}`, `${tag}: the note names the token and its dark value (${JSON.stringify(row)})`);
  await p.click(ROW);
  await checkSoon(() => p.guest(`return !doc.querySelector('.dc-checks-panel') && [...doc.querySelectorAll('.oc-sdk-banner')].some((el) => /Used --brand-500 in /.test(el.textContent))`), `${tag}: one press uses the token, closes the list and says so`);
  const noted = await p.routeLastBody('POST /designs/:slug/edits');
  check(noted?.op === 'use-token' && noted.screen === 'home' && noted.colour === COLOUR && noted.token === '--brand-500' && typeof noted.base === 'string', `${tag}: with the same request as the card (${JSON.stringify(noted)})`);
  await p.click('.oc-sdk-banner .oc-sdk-btn', { text: 'Undo' });
  await checkSoon(() => p.guest(`return [...doc.querySelectorAll('.oc-sdk-banner')].some((el) => el.textContent.includes('Undone'))`), `${tag}: and Undo takes it back`);

  // Show on the wall: off hides them, is remembered, on brings them back.
  const openChecks = async () => {
    await p.click(BADGE);
    await p.waitFor(`return !!doc.querySelector('.dc-checks-wall .oc-sdk-switch, .dc-checks-wall [role=switch], .dc-checks-wall input')`, 'the switch');
    await p.settle(250);
  };
  const flip = () => p.click('.dc-checks-wall [role=switch], .dc-checks-wall input, .dc-checks-wall button');
  await openChecks();
  await p.shot(`${tag}-8-switch`);
  await flip();
  await p.key('Escape');
  await checkSoon(async () => (await marks()).length === 0, `${tag}: Show on the wall off hides the markers`);
  await p.click(rail ? '.dc-toolbar-compact .dc-iconbtn[aria-label="Back to designs"]' : '.dc-toolbar .oc-sdk-btn', rail ? {} : { text: 'Library' });
  await listReady(p);
  await open();
  await p.settle(600);
  check((await marks()).length === 0, `${tag}: the choice is remembered`);
  await openChecks();
  await flip();
  await p.key('Escape');
  await checkSoon(async () => (await marks()).length > 0, `${tag}: on again, they are back`);

  // Hidden in Play.
  const play = rail ? '.dc-toolbar-compact [role=tab]' : '.dc-mode [role=tab]';
  await p.click(play, { text: 'Play' });
  await checkSoon(async () => (await marks()).length === 0, `${tag}: no markers in Play`);
  await p.click(play, { text: 'Edit' });
  await checkSoon(async () => (await marks()).length > 0, `${tag}: back in Edit they show`);
};

/** A page design: the frame fills the stage, so there is no zoom; the markers follow the frame's scroll. */
const page = async ({ openPage, check, checkSoon, listReady, wallReady, thumbsReady }, { theme }) => {
  const tag = `check-markers-pagedesign-${theme}`;
  // A short window, so the page has somewhere to scroll.
  const p = await openPage({ width: 1400, height: 560, surface: 'page', theme, label: tag });
  console.log(tag);
  await listReady(p);
  await thumbsReady(p);
  await p.guest(`doc.querySelector('.dc-card[data-slug="northwind-pricing"]')?.scrollIntoView({ block: 'center' })`);
  await p.click('.dc-card[data-slug="northwind-pricing"] .dc-card-main');
  await wallReady(p, 1);
  await p.host(`window.frames[0].__dcFake.checks.setExtra('northwind-pricing', [{ code: 'ref-missing', file: 'index.html', screen: null, viewport: null, detail: 'assets/logo.png', selector: 'h1' }])`);
  await checkSoon(() => p.guest(`return doc.querySelectorAll('${MARK}').length === 1`), `${tag}: a page design shows its marker without pressing Comment`);
  await p.settle(500);
  await p.shot(`${tag}-1`);
  await p.click(MARK);
  await checkSoon(() => p.guest(`return doc.querySelector('${CARD}')?.textContent.includes('index.html links to a file') ?? false`), `${tag}: its card opens`);
  await p.settle(500);
  await p.shot(`${tag}-2-card`);
  await p.key('Escape');

  // The page scrolls inside its own frame: the marker goes with its element, and a press brings the element back.
  const at = await p.guest(`const r = doc.querySelector('.dc-wall').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };`);
  const top = () => p.guest(`return Math.round(doc.querySelector('${MARK}').getBoundingClientRect().y)`);
  const before = await top();
  await p.wheel(at.x, at.y, 0, 900);
  await checkSoon(() => p.guest(`return doc.querySelector('${MARK}')?.dataset.edge === 'true'`), `${tag}: scrolled past, the marker is pinned to the edge (it was at ${before})`);
  await p.shot(`${tag}-3-scrolled`);
  await p.click(MARK);
  await checkSoon(async () => (await p.guest(`return doc.querySelector('${MARK}')?.dataset.edge === 'false'`)) === true, `${tag}: pressing the pin scrolls the page back to its element`);
  await p.shot(`${tag}-4-back`);

  // The ring round the part the marker picked goes with it when the page scrolls.
  const ringTop = () => p.guest(`const el = [...doc.querySelectorAll('.dc-board .dc-selected')].find((one) => !one.hidden); return el ? Math.round(el.getBoundingClientRect().y) : null;`);
  await checkSoon(async () => (await ringTop()) !== null, `${tag}: the part is ringed`);
  await p.settle(600);
  const [ringWas, markWas] = [await ringTop(), await top()];
  await p.wheel(at.x, at.y, 0, 60);
  await p.settle(700);
  const [ringNow, markNow] = [await ringTop(), await top()];
  check(ringWas !== null && ringNow !== null && ringWas - ringNow >= 40, `${tag}: the ring moves with the page (${ringWas} -> ${ringNow}, marker ${markWas} -> ${markNow})`);
  await p.shot(`${tag}-5-ring`);
};
