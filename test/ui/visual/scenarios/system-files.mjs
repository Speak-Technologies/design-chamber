// Visual scenario for Phase 4 PR 5 (WP-S-F): the Files view, Ask about this and component groups on the design system page.
// Page at 1400 px (the whole flow), the rail at 320 and 480 px and the phone at 390 px (counts only, the page is where it is
// managed), a touch run at 390 px, light and dark. States: loading, empty, error with Try again, read only, a system with
// more files than are listed, right to left and hostile names, and 1,000 files (scrolling at CPU x4). Step counts are
// asserted: trash one unused file 3, trash a used file 4, ask about a file 2, new group 2, move a component 2.
// DC_FILES_ONLY=<tag regex> limits the variants.

const FAKE = 'window.frames[0].__dcFake';
const text = (p, selector) => p.guest(`return (doc.querySelector(${JSON.stringify(selector)})?.textContent ?? '').replace(/\\s+/g, ' ').trim()`);
const noOverflow = (p) => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
const pageLog = async (p) => JSON.parse(await p.host(`JSON.stringify(${FAKE}.systems.pageLog())`));
const moves = async (p) => JSON.parse(await p.host(`JSON.stringify(${FAKE}.systemFiles.log())`));
const surfaceName = (surface) => (surface === 'panel' ? 'rail' : 'page');
const ROW = (section) => `.dc-syspg-row[data-focus-key="row:${section}"]`;
const MB = 1024 * 1024;

const p95 = (list) => {
  if (list.length === 0) return 0;
  const sorted = [...list].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
};

const row = (path, bytes, more = {}) => ({ path, kind: more.kind ?? 'picture', bytes, stamp: { size: bytes, mtime: '2026-12-01T10:00:00.000Z' }, uses: [], usedBy: [], usedByCount: 0, movable: true, ...more });
const seedFiles = (p, files, more = {}) => p.host(`${FAKE}.systemFiles.seed('tidepool', ${JSON.stringify(files)}, ${JSON.stringify(more)}); true`);

const component = (id, name) => ({ id, name, purpose: `${name} does one job.`, note: '', variants: [], sizes: [], states: [], tokens: [], source: null, example: null, undefinedTokens: [], layout: null });
const COMPONENTS = [component('button', 'Button'), component('card', 'Card'), component('input', 'Input'), component('modal', 'Modal'), component('tabs', 'Tabs')];
const seedComponents = (p, groups) => p.host(`${FAKE}.systems.patchDetail('tidepool', { components: ${JSON.stringify(COMPONENTS)}, componentGroups: ${JSON.stringify(groups)} }); true`);

const openSystem = async (h, p, surface, tag) => {
  if (surface === 'panel') await p.click('.dc-rail-head .dc-iconbtn[aria-label="Design systems"]');
  else await p.click('.dc-library-bar .oc-sdk-btn', { text: 'Design systems' });
  await h.checkSoon(() => p.guest('return doc.querySelectorAll(".dc-sys[data-id]").length >= 5'), `${tag}: the list is up`);
  await p.click('.dc-sys[data-id="tidepool"] .dc-sys-main');
  await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-syspg[data-state=\\"ready\\"]")'), `${tag}: the system page loads`);
  await p.settle(500);
};

const showSection = async (h, p, section, tag) => {
  const folded = await p.guest(`return doc.querySelector(${JSON.stringify(ROW(section))})?.offsetParent === null`);
  if (folded) {
    const area = section === 'assets' ? 'brand' : section === 'colours' ? 'foundations' : 'components';
    await p.guest(`const head = doc.querySelector('.dc-syspg-area[data-area="${area}"] .dc-syspg-area-head'); head?.click(); return !!head`);
    await p.settle(200);
  }
  await p.click(ROW(section));
  await p.settle(300);
};

const showFiles = async (h, p, tag, state = 'ready') => {
  await showSection(h, p, 'assets', tag);
  await h.checkSoon(() => p.guest(`return doc.querySelector(".dc-fv")?.dataset.state === ${JSON.stringify(state)}`), `${tag}: the Files view is ${state}`);
  await p.guest('doc.querySelector(".dc-fv")?.scrollIntoView({ block: "start" })');
  await p.settle(200);
};

const names = (p) => p.guest('return [...doc.querySelectorAll(".dc-fv-row .dc-fv-name")].map((n) => n.textContent).join("|")');
const count = (p) => p.guest('return doc.querySelectorAll(".dc-fv-row").length');
const press = async (p, selector, opts = {}) => {
  await p.guest(`const n = doc.querySelector(${JSON.stringify(selector)}); n?.scrollIntoView({ block: 'center' }); return !!n`);
  await p.settle(120);
  await p.click(selector, opts);
};
const rowOf = (file) => `.dc-fv-row[data-ask-about="${file}"]`;
const pickBox = (file) => `${rowOf(file)} .dc-fv-check`;
const inView = (p, selector) => p.guest(`const n = doc.querySelector(${JSON.stringify(selector)}); n?.scrollIntoView({ block: 'center' }); return !!n`);

// ---------------------------------------------------------------------------------------------- Files on the page
const filesFlow = async (h, theme) => {
  const tag = `files-page-1400-${theme}`;
  const p = await h.openPage({ width: 1400, height: 1000, surface: 'page', theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await openSystem(h, p, 'page', tag);
  await showFiles(h, p, tag);

  // ---- what is listed
  h.check((await count(p)) === 8, `${tag}: eight files are listed (${await count(p)})`);
  const totals = await text(p, '[data-testid=files-totals]');
  h.check(/^8 files, .+ of 256 MB$/.test(totals), `${tag}: the total says how much of 256 MB is used (${totals})`);
  h.check(await p.guest('return !!doc.querySelector(".dc-fv-track[role=img]")'), `${tag}: a bar shows the share of the limit`);
  const mark = await text(p, rowOf('mark.svg'));
  h.check(mark.includes('Used by 2 designs') && mark.includes('Logo'), `${tag}: a used file says which designs carry it (${mark})`);
  h.check((await text(p, rowOf('hero.png'))).includes('Not used'), `${tag}: an unused file says so`);
  h.check(await p.guest(`return !doc.querySelector(${JSON.stringify(pickBox('huge-capture.mov'))}) && !!doc.querySelector(${JSON.stringify(`${rowOf('huge-capture.mov')} .dc-fv-protected`)})`), `${tag}: a file that can't be moved shows as protected, with no checkbox`);
  h.check(await noOverflow(p), `${tag}: nothing scrolls sideways`);
  await p.shot(`${tag}-1-list`);

  // ---- the designs that carry a file, on tap
  await press(p, `${rowOf('mark.svg')} .dc-fv-usedby`);
  await h.checkSoon(async () => (await text(p, `${rowOf('mark.svg')} .dc-fv-designs`)).includes('Checkout'), `${tag}: Used by opens the designs (${await text(p, `${rowOf('mark.svg')} .dc-fv-designs`)})`);
  await p.shot(`${tag}-1b-used-by`);
  await press(p, `${rowOf('mark.svg')} .dc-fv-usedby`);

  // ---- search, kind and not used
  await p.type('.dc-fv-search input', 'hero');
  await h.checkSoon(async () => (await count(p)) === 2, `${tag}: search narrows the list (${await count(p)})`);
  await p.guest('const b = [...doc.querySelectorAll(".dc-fv-filterfoot .oc-sdk-btn")].find((n) => n.textContent.trim() === "Clear filters"); b?.click(); return !!b');
  await h.checkSoon(async () => (await count(p)) === 8, `${tag}: Clear filters brings every file back`);
  await press(p, '.dc-fv-unused');
  await h.checkSoon(async () => (await names(p)).includes('hero.png') && !(await names(p)).includes('mark.svg'), `${tag}: Not used hides used files`);
  h.check((await p.guest('return doc.querySelector(".dc-fv-unused")?.getAttribute("aria-pressed")')) === 'true', `${tag}: the toggle says it is on`);
  await press(p, '.dc-fv-unused');
  await h.checkSoon(async () => (await count(p)) === 8, `${tag}: and off again`);

  // ---- trash one unused file: 3 steps (pick it, Move to trash, done with Undo shown)
  let steps = 0;
  await press(p, pickBox('hero.png'));
  steps += 1;
  await h.checkSoon(async () => (await text(p, '.dc-fv-picked')) === '1 file picked', `${tag}: the bar counts the pick (${await text(p, '.dc-fv-picked')})`);
  await p.shot(`${tag}-2-picked`);
  await p.click('.dc-fv-bar .oc-sdk-btn', { text: 'Move 1 file to trash' });
  steps += 1;
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-fv-recent")?.hidden === false'), `${tag}: the move is confirmed on the page`);
  steps += 1;
  h.check(steps === 3, `${tag}: trashing one unused file takes 3 steps`);
  await h.checkSoon(async () => (await count(p)) === 7, `${tag}: the file leaves the list (${await count(p)})`);
  const recent = await text(p, '.dc-fv-recent');
  h.check(recent.includes('Moved hero.png to the trash') && recent.includes('Undo lasts 30 minutes'), `${tag}: it says what moved and how long Undo lasts (${recent})`);
  h.check(await p.guest('return [...doc.querySelectorAll(".dc-fv-recent .oc-sdk-btn")].some((b) => b.textContent.trim() === "Undo")'), `${tag}: Undo is there`);
  h.check(await p.guest('return [...doc.querySelectorAll(".dc-notices .oc-sdk-btn")].some((b) => b.textContent.trim() === "Undo")'), `${tag}: and in the usual notice`);
  h.check((await moves(p)).at(-1)?.confirmUsed === false, `${tag}: the first request does not confirm`);
  await p.guest('doc.querySelector(".dc-fv")?.scrollIntoView({ block: "start" })');
  await p.settle(200);
  await p.shot(`${tag}-3-moved`);
  await p.click('.dc-fv-recent .oc-sdk-btn', { text: 'Undo' });
  await h.checkSoon(async () => (await count(p)) === 8, `${tag}: Undo brings the file back`);

  // ---- trash a used file: 4 steps (pick, Move to trash, answer the question, done)
  steps = 0;
  await press(p, pickBox('mark.svg'));
  steps += 1;
  await p.click('.dc-fv-bar .oc-sdk-btn', { text: 'Move 1 file to trash' });
  steps += 1;
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-fv-ask")?.hidden === false'), `${tag}: a used file asks first`);
  const ask = await text(p, '.dc-fv-ask');
  h.check(ask.includes('mark.svg') && ask.includes('Remove it anyway?'), `${tag}: with the service's sentence (${ask})`);
  h.check(ask.includes('Checkout') && ask.includes('Pricing page'), `${tag}: naming the designs that use it`);
  h.check(!ask.includes("'") , `${tag}: with curly apostrophes`);
  h.check(await p.guest(`return doc.querySelector(${JSON.stringify(pickBox('mark.svg'))})?.checked === true`), `${tag}: the pick is kept while it asks`);
  h.check((await count(p)) === 8, `${tag}: nothing moved yet`);
  await p.shot(`${tag}-4-ask`);
  // Cancel, and the pick stays.
  await p.click('.dc-fv-ask .oc-sdk-btn', { text: 'Cancel' });
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-fv-ask")?.hidden === true'), `${tag}: Cancel closes the question`);
  h.check(await p.guest(`return doc.querySelector(${JSON.stringify(pickBox('mark.svg'))})?.checked === true`), `${tag}: and keeps the pick`);
  await p.click('.dc-fv-bar .oc-sdk-btn', { text: 'Move 1 file to trash' });
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-fv-ask")?.hidden === false'), `${tag}: asked again`);
  // Escape cancels too.
  await p.key('Escape', { focus: '.dc-fv-ask .oc-sdk-btn' });
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-fv-ask")?.hidden === true'), `${tag}: Escape closes the question`);
  await p.click('.dc-fv-bar .oc-sdk-btn', { text: 'Move 1 file to trash' });
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-fv-ask")?.hidden === false'), `${tag}: asked a third time`);
  await p.click('.dc-fv-ask .oc-sdk-btn', { text: 'Remove anyway' });
  steps += 1;
  await h.checkSoon(async () => (await count(p)) === 7, `${tag}: it moves once confirmed`);
  steps += 1;
  h.check(steps === 4, `${tag}: trashing a used file takes 4 steps`);
  h.check((await moves(p)).at(-1)?.confirmUsed === true, `${tag}: the confirmed request says so`);
  await p.click('.dc-fv-recent .oc-sdk-btn', { text: 'Undo' });
  await h.checkSoon(async () => (await count(p)) === 8, `${tag}: Undo brings it back`);

  // ---- several at once, with select all
  await press(p, '.dc-fv-allbox .dc-fv-check');
  await h.checkSoon(async () => (await text(p, '.dc-fv-picked')) === '7 files picked', `${tag}: select all picks what can be moved, not the protected file (${await text(p, '.dc-fv-picked')})`);
  await p.shot(`${tag}-5-select-all`);
  await p.click('.dc-fv-bar .oc-sdk-btn', { text: 'Clear' });
  h.check((await text(p, '.dc-fv-picked')) === 'Pick files to move them to the trash.', `${tag}: Clear empties the picks`);

  // ---- a changed file keeps the picks
  await press(p, pickBox('intro.mp4'));
  await p.host(`${FAKE}.systemFiles.staleNext(); true`);
  await p.click('.dc-fv-bar .oc-sdk-btn', { text: 'Move 1 file to trash' });
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-fv-alert")?.hidden === false'), `${tag}: a stale answer shows a sentence`);
  h.check((await text(p, '.dc-fv-alert')).includes('Nothing was moved'), `${tag}: ${await text(p, '.dc-fv-alert')}`);
  h.check(await p.guest(`return doc.querySelector(${JSON.stringify(pickBox('intro.mp4'))})?.checked === true`), `${tag}: the pick is kept after a stale answer`);
  await p.shot(`${tag}-6-stale`);
  await p.click('.dc-fv-alert .oc-sdk-btn', { text: 'Reload the files' });
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-fv-alert")?.hidden === true'), `${tag}: Reload the files clears it`);
  h.check(await p.guest(`return doc.querySelector(${JSON.stringify(pickBox('intro.mp4'))})?.checked === true`), `${tag}: and the pick survives the reload`);

  // ---- no version could be kept: the notice shows
  await p.host(`${FAKE}.systemFiles.noVersionNotice('This design system is too large to keep a version, so Undo covers the latest move for 30 minutes. After that, the files stay in the trash in your Designs folder.'); true`);
  await p.click('.dc-fv-bar .oc-sdk-btn', { text: 'Move 1 file to trash' });
  await h.checkSoon(() => p.guest('return !!doc.querySelector("[data-testid=files-version-notice]")'), `${tag}: the no version notice shows`);
  h.check((await text(p, '[data-testid=files-version-notice]')).includes('too large to keep a version'), `${tag}: with the service's words`);
  await p.guest('doc.querySelector(".dc-fv")?.scrollIntoView({ block: "start" })');
  await p.settle(200);
  await p.shot(`${tag}-7-no-version`);

  // ---- after 30 minutes the page says Undo is gone, plainly
  await p.guest('const real = win.Date.now.bind(win.Date); win.Date.now = () => real() + 31 * 60 * 1000; return true');
  await p.click('.dc-fv-recent .oc-sdk-btn', { text: 'Undo' });
  await h.checkSoon(async () => (await text(p, '.dc-fv-recent')).includes('Undo is no longer available'), `${tag}: after 30 minutes it says Undo is gone (${await text(p, '.dc-fv-recent')})`);
  h.check(await p.guest('return doc.querySelector(".dc-fv-recent")?.dataset.open !== "true" || ![...doc.querySelectorAll(".dc-fv-recent .oc-sdk-btn")].some((b) => b.textContent.trim() === "Undo")'), `${tag}: the Undo button is gone with it`);
  await p.shot(`${tag}-8-undo-gone`);
  await p.guest('win.Date.now = Object.getPrototypeOf(win.Date).now ?? win.Date.now; return true').catch(() => null);

  await p.close();
};

// ---------------------------------------------------------------------------------------------- Ask about this
const askFlow = async (h, theme) => {
  const tag = `files-ask-page-1400-${theme}`;
  const p = await h.openPage({ width: 1400, height: 1000, surface: 'page', theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await p.host(`${FAKE}.systems.setSession('tidepool', null); true`);
  await openSystem(h, p, 'page', tag);
  await showFiles(h, p, tag);

  // ---- ask about a file: 2 steps (its menu, Ask about this)
  let steps = 0;
  await press(p, `${rowOf('hero.png')} .dc-iconbtn`);
  steps += 1;
  await p.waitFor('return !!doc.querySelector("[role=menuitem]")', 'the row menu');
  await p.shot(`${tag}-1-row-menu`);
  const entries = await p.guest('return [...doc.querySelectorAll("[role=menuitem]")].map((n) => n.textContent.replace(/\\s+/g, " ").trim()).join("|")');
  h.check(entries.includes('Ask about this') && entries.includes('Move to trash'), `${tag}: the row menu offers both (${entries})`);
  await p.click('[role=menuitem]', { text: 'Ask about this' });
  steps += 1;
  await h.checkSoon(async () => (await p.guest('return doc.activeElement?.tagName')) === 'TEXTAREA', `${tag}: the keyboard is in the ask box`);
  const line = await p.guest('return doc.activeElement?.value');
  h.check(line === 'About hero.png in Tidepool: ', `${tag}: the line is ready to finish (${JSON.stringify(line)})`);
  h.check(steps === 2, `${tag}: asking about a file takes 2 steps`);
  h.check((await text(p, '.dc-ask-target')).includes('new chat'), `${tag}: with no chat the ask bar says sending starts a new one (${await text(p, '.dc-ask-target')})`);
  await p.shot(`${tag}-2-asked`);

  // ---- what the user already typed is kept
  await p.guest('const a = doc.activeElement; a.value = "Make it warmer"; a.dispatchEvent(new win.Event("input", { bubbles: true })); return true');
  await press(p, `${rowOf('old-hero.png')} .dc-iconbtn`);
  await p.click('[role=menuitem]', { text: 'Ask about this' });
  await h.checkSoon(async () => (await p.guest('return doc.activeElement?.value')).includes('About old-hero.png in Tidepool: '), `${tag}: a second ask adds a line`);
  h.check((await p.guest('return doc.activeElement?.value')).startsWith('Make it warmer'), `${tag}: and keeps what was typed`);

  // ---- Alt+Enter on a focused row asks about it
  await p.guest('const a = doc.activeElement; a.value = ""; a.dispatchEvent(new win.Event("input", { bubbles: true })); return true');
  await inView(p, pickBox('intro.mp4'));
  await p.key('Enter', { alt: true, focus: pickBox('intro.mp4') });
  await h.checkSoon(async () => (await p.guest('return doc.activeElement?.value')) === 'About intro.mp4 in Tidepool: ', `${tag}: Alt+Enter asks about the focused row (${JSON.stringify(await p.guest('return doc.activeElement?.value'))})`);

  // ---- a section
  await p.guest('const a = doc.activeElement; a.value = ""; a.dispatchEvent(new win.Event("input", { bubbles: true })); return true');
  await p.guest('doc.querySelector(".dc-syspg-scroll").scrollTop = 0; return true');
  await p.click('.dc-syspg-sectionask');
  await h.checkSoon(async () => (await p.guest('return doc.activeElement?.value')) === 'About the Assets section in Tidepool: ', `${tag}: the section head asks about the whole section (${JSON.stringify(await p.guest('return doc.activeElement?.value'))})`);

  await p.close();
};


// ---------------------------------------------------------------------------------------------- one chip per entry
const chipsFlow = async (h, theme) => {
  const tag = `files-chips-page-1400-${theme}`;
  const p = await h.openPage({ width: 1400, height: 1000, surface: 'page', theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await openSystem(h, p, 'page', tag);
  await showSection(h, p, 'colours', tag);
  const keys = JSON.parse(await p.guest('return JSON.stringify([...doc.querySelectorAll(".dc-sp-entry[data-entry^=\\"token:\\"]")].slice(0, 3).map((n) => n.dataset.entry))'));
  h.check(keys.length === 3, `${tag}: three token rows to ask about (${keys.join(', ')})`);
  const entry = (key) => `.dc-sp-entry[data-entry="${key}"]`;
  const chips = () => p.guest('return doc.querySelectorAll(".dc-ask-chip:not([hidden])").length');
  const asksBefore = (await pageLog(p)).asks.length;

  // ---- ask about a row: 2 steps (its menu, Ask about this), and the chip names the entry
  let steps = 0;
  await press(p, `${entry(keys[0])} .dc-sp-more`);
  steps += 1;
  await p.waitFor('return !!doc.querySelector("[role=menuitem]")', 'the row menu');
  await p.shot(`${tag}-1-row-menu`);
  await p.click('[role=menuitem]', { text: 'Ask about this' });
  steps += 1;
  await h.checkSoon(async () => (await chips()) === 1, `${tag}: one chip for the first row`);
  h.check(steps === 2, `${tag}: asking about a row takes 2 steps`);
  h.check((await text(p, '.dc-ask-chip .dc-chip-code')) === '<token>', `${tag}: the chip says what it is (${await text(p, '.dc-ask-chip .dc-chip-code')})`);
  h.check((await p.guest('return doc.activeElement?.tagName')) === 'TEXTAREA', `${tag}: the keyboard is in the ask box`);
  h.check((await p.guest('return doc.querySelector(".dc-ask-input").value')) === '', `${tag}: no line is typed for the user (the chip is the subject)`);

  // ---- a second row, then a third by Alt+Enter: a chip each
  await press(p, `${entry(keys[1])} .dc-sp-more`);
  await p.click('[role=menuitem]', { text: 'Ask about this' });
  await h.checkSoon(async () => (await chips()) === 2, `${tag}: a second row, a second chip`);
  await inView(p, `${entry(keys[2])} .dc-sp-more`);
  await p.key('Enter', { alt: true, focus: `${entry(keys[2])} .dc-sp-more` });
  await h.checkSoon(async () => (await chips()) === 3, `${tag}: Alt+Enter on a third row, a third chip (${await chips()})`);
  await p.key('Enter', { alt: true, focus: `${entry(keys[2])} .dc-sp-more` });
  await p.settle(200);
  h.check((await chips()) === 3, `${tag}: the same row again adds nothing`);
  h.check((await pageLog(p)).asks.length === asksBefore, `${tag}: nothing is sent until the user sends`);
  await p.guest('doc.querySelector(".dc-ask")?.scrollIntoView({ block: "end" }); return true');
  await p.shot(`${tag}-2-three-chips`);

  // ---- one × takes one chip off; the others stay
  await p.click('.dc-ask-extra .dc-iconbtn');
  await h.checkSoon(async () => (await chips()) === 2, `${tag}: the × of a chip removes that one`);
  await press(p, `${entry(keys[1])} .dc-sp-more`);
  await p.click('[role=menuitem]', { text: 'Ask about this' });
  await h.checkSoon(async () => (await chips()) === 3, `${tag}: and it can be added again`);

  // ---- Send: the first entry is the route's entry, every other key rides in the message
  await p.guest('const a = doc.querySelector(".dc-ask-input"); a.value = "Make these warmer"; a.dispatchEvent(new win.Event("input", { bubbles: true })); return true');
  await p.click('.dc-ask .oc-sdk-btn', { text: 'Send' });
  await h.checkSoon(async () => (await pageLog(p)).asks.length === asksBefore + 1, `${tag}: it is sent once`);
  const sent = (await pageLog(p)).asks.at(-1);
  h.check(sent.entry === keys[0], `${tag}: the agent gets the first entry's key (${sent.entry})`);
  h.check((sent.text ?? '').startsWith('Make these warmer') && (sent.text ?? '').includes(`Also about these entries: ${keys[2]}, ${keys[1]}`), `${tag}: and the others by key (${JSON.stringify(sent.text)})`);
  await h.checkSoon(async () => (await chips()) === 0, `${tag}: the chips go with the message`);

  // ---- Escape in the box clears every chip
  await press(p, `${entry(keys[0])} .dc-sp-more`);
  await p.click('[role=menuitem]', { text: 'Ask about this' });
  await press(p, `${entry(keys[1])} .dc-sp-more`);
  await p.click('[role=menuitem]', { text: 'Ask about this' });
  await h.checkSoon(async () => (await chips()) === 2, `${tag}: two chips again`);
  await p.key('Escape', { focus: '.dc-ask-input' });
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-ask").hidden === true'), `${tag}: Escape shuts the ask box`);
  h.check((await p.guest('return doc.querySelectorAll(".dc-ask-chip:not([hidden])").length')) === 2, `${tag}: and the chips stay attached`);
  h.check(await noOverflow(p), `${tag}: nothing scrolls sideways`);
  await p.close();
};


// ---------------------------------------------------------------------------------------------- chips and the row click, an entry the agent removes
const goneFlow = async (h, theme) => {
  const tag = `files-chips-gone-page-1400-${theme}`;
  const p = await h.openPage({ width: 1400, height: 1000, surface: 'page', theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await seedComponents(p, []);
  await openSystem(h, p, 'page', tag);
  await showSection(h, p, 'components', tag);
  const entry = (id) => `.dc-sp-entry[data-entry="component:${id}"]`;
  const chips = () => p.guest('return doc.querySelectorAll(".dc-ask-chip:not([hidden])").length');
  for (const id of ['button', 'card']) {
    await press(p, `${entry(id)} .dc-sp-more, ${entry(id)} .dc-cg-more`);
    await p.click('[role=menuitem]', { text: 'Ask about this' });
  }
  await h.checkSoon(async () => (await chips()) === 2, `${tag}: two components, two chips`);
  // a plain click on another row (to look at it) keeps the chips
  await p.click(`${entry('input')} .dc-sp-name`);
  await p.settle(300);
  h.check((await chips()) === 3, `${tag}: clicking another row adds its chip and keeps the others (${await chips()})`);
  // the agent removes one while it is attached
  await p.host(`${FAKE}.systems.patchDetail('tidepool', { components: ${JSON.stringify(COMPONENTS.filter((one) => one.id !== 'button'))}, componentGroups: [] }); ${FAKE}.systems.redrawScreens('tidepool'); true`);
  await h.checkSoon(async () => (await chips()) === 2, `${tag}: the chip of an entry that is gone goes too (${await chips()})`);
  const left = await p.guest('return [...doc.querySelectorAll(".dc-ask-chip:not([hidden]) .dc-ask-chip-text")].map((n) => n.textContent).join("|")');
  h.check(!left.includes('Button') && left.includes('Card'), `${tag}: the others stay (${left})`);
  await p.shot(`${tag}-1`);
  await p.close();
};

// ---------------------------------------------------------------------------------------------- states
const statesFlow = async (h, theme) => {
  const tag = `files-states-page-1400-${theme}`;
  const p = await h.openPage({ width: 1400, height: 900, surface: 'page', theme, label: tag });
  console.log(tag);
  await h.listReady(p);

  // loading: the first read is slow
  await p.host(`${FAKE}.systemFiles.slow(2500); true`);
  await openSystem(h, p, 'page', tag);
  await showSection(h, p, 'assets', tag);
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-fv")?.dataset.state === "loading"'), `${tag}: loading draws skeleton rows`);
  h.check((await p.guest('return doc.querySelectorAll(".dc-fv-skel").length')) >= 3, `${tag}: the skeleton is the shape of the list`);
  await p.guest('doc.querySelector(".dc-fv")?.scrollIntoView({ block: "start" })');
  await p.shot(`${tag}-1-loading`);
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-fv")?.dataset.state === "ready"'), `${tag}: then the list`);

  await p.close();
};

const errorFlow = async (h, theme) => {
  const tag = `files-error-page-1400-${theme}`;
  const p = await h.openPage({ width: 1400, height: 900, surface: 'page', theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await p.host(`${FAKE}.systemFiles.fail(true); true`);
  await openSystem(h, p, 'page', tag);
  await showFiles(h, p, tag, 'error');
  const message = await text(p, '.dc-fv-problem');
  h.check(message === 'The files could not be read.', `${tag}: the failure says what happened once, not twice (${message})`);
  await p.shot(`${tag}-1-error`);
  await p.host(`${FAKE}.systemFiles.fail(false); true`);
  await p.click('.dc-fv-message .oc-sdk-btn', { text: 'Try again' });
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-fv")?.dataset.state === "ready"'), `${tag}: Try again reads the list`);
  await p.close();
};

const emptyFlow = async (h, theme) => {
  const tag = `files-empty-page-1400-${theme}`;
  const p = await h.openPage({ width: 1400, height: 900, surface: 'page', theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await seedFiles(p, []);
  await openSystem(h, p, 'page', tag);
  await showFiles(h, p, tag, 'empty');
  const message = await text(p, '.dc-fv-emptystate');
  h.check(message.includes('No files yet') && message.includes('Drop'), `${tag}: it says what goes here and how to add it (${message})`);
  h.check(!(await p.guest('return !!doc.querySelector(".dc-fv-bar:not([hidden])")')), `${tag}: no trash controls with nothing to move`);
  await p.shot(`${tag}-1-empty`);
  await p.close();
};

const readOnlyFlow = async (h, theme) => {
  const tag = `files-readonly-page-1400-${theme}`;
  const p = await h.openPage({ width: 1400, height: 900, surface: 'page', theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await p.host(`${FAKE}.systems.setRepoHome('tidepool', 'fresh'); ${FAKE}.systemFiles.readOnly('tidepool', true); true`);
  await openSystem(h, p, 'page', tag);
  await showFiles(h, p, tag);
  h.check((await count(p)) === 8, `${tag}: a repo's files are listed`);
  h.check((await text(p, '[data-testid=files-locked]')).includes('lives in'), `${tag}: it says why they can't be moved (${await text(p, '[data-testid=files-locked]')})`);
  h.check((await p.guest('return doc.querySelectorAll(".dc-fv-row .dc-fv-check").length')) === 0, `${tag}: no checkboxes`);
  h.check(!(await p.guest('return !!doc.querySelector(".dc-fv-bar:not([hidden])")')), `${tag}: no Move to trash bar`);
  await press(p, `${rowOf('hero.png')} .dc-iconbtn`);
  await p.waitFor('return !!doc.querySelector("[role=menuitem]")', 'the row menu');
  const trash = await p.guest('const n = [...doc.querySelectorAll("[role=menuitem]")].find((e) => e.textContent.includes("Move to trash")); return n ? (n.getAttribute("aria-disabled") === "true" || n.disabled) : null');
  h.check(trash === true, `${tag}: the menu's Move to trash is off and still says why`);
  await p.key('Escape');
  await p.shot(`${tag}-1-readonly`);
  await p.close();
};

const cutFlow = async (h, theme) => {
  const tag = `files-cut-page-1400-${theme}`;
  const p = await h.openPage({ width: 1400, height: 900, surface: 'page', theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await p.host(`${FAKE}.systemFiles.seedMany('tidepool', 1000); true`);
  await openSystem(h, p, 'page', tag);
  const started = Date.now();
  await showFiles(h, p, tag);
  h.check(Date.now() - started < 6000, `${tag}: 1,000 files open without a long wait (${Date.now() - started} ms)`);
  h.check((await count(p)) === 1000, `${tag}: all 1,000 rows are in the list (${await count(p)})`);
  h.check(await p.guest('return !!doc.querySelector("[data-testid=files-cut]")'), `${tag}: the 1,000 file cap is said in a sentence`);
  h.check((await text(p, '[data-testid=files-cut]')).includes('1,000'), `${tag}: ${await text(p, '[data-testid=files-cut]')}`);
  h.check(await p.guest('return getComputedStyle(doc.querySelector(".dc-fv-row")).contentVisibility === "auto"'), `${tag}: rows paint only where they are seen`);
  // select all stops at 100 and says so
  await press(p, '.dc-fv-allbox .dc-fv-check');
  await h.checkSoon(async () => (await text(p, '.dc-fv-picked')) === '100 files picked', `${tag}: select all stops at 100 (${await text(p, '.dc-fv-picked')})`);
  h.check((await text(p, '.dc-fv-alert')).includes('Move up to 100 files'), `${tag}: and says so (${await text(p, '.dc-fv-alert')})`);
  await p.shot(`${tag}-1-capped`);
  await p.click('.dc-fv-bar .oc-sdk-btn', { text: 'Clear' });
  // scrolling 1,000 rows at CPU x4: three passes of 60 frames, about as many rows per frame as the assets list scrolls tiles (the frame interval is noisy on a shared machine), the median pass counts
  if (process.env.DC_EXP) await p.guest(`const st = doc.createElement('style'); st.textContent = ${JSON.stringify(process.env.DC_EXP)}; doc.head.append(st); return true`);
  await p.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const passes = [];
  for (let pass = 0; pass < 3; pass += 1) {
    await p.guest('const scroller = doc.querySelector(".dc-syspg-scroll"); const top = doc.querySelector(".dc-fv").getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop; scroller.scrollTop = top; return true');
    await p.settle(300);
    const frames = await p.guest(`return (async () => {
      const scroller = doc.querySelector('.dc-syspg-scroll');
      const times = [];
      let last = performance.now();
      for (let i = 0; i < 60; i += 1) {
        scroller.scrollTop += 120;
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const now = performance.now();
        times.push(now - last);
        last = now;
      }
      return times;
    })()`);
    passes.push(p95(frames));
  }
  await p.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const worst = [...passes].sort((a, b) => a - b)[1];
  console.log(`  frame interval p95 ${worst.toFixed(1)} ms (median of 3 passes: ${passes.map((n) => n.toFixed(1)).join(', ')}) over 60 frames each at CPU x4`);
  h.check(worst < 20, `${tag}: scrolling 1,000 files at CPU x4 keeps the frame interval p95 under 20 ms (${worst.toFixed(1)} ms)`);
  await p.shot(`${tag}-2-scrolled`);
  await p.close();
};

const bidiFlow = async (h, theme) => {
  const tag = `files-bidi-page-1400-${theme}`;
  const p = await h.openPage({ width: 1400, height: 900, surface: 'page', theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await seedFiles(p, [
    row('assets/media/صورة-الغلاف.png', 12_000),
    row('assets/media/ציור-שער.png', 14_000, { uses: [{ kind: 'token', name: '--hero' }], usedBy: [{ slug: 'x', title: 'דף הבית' }], usedByCount: 1 }),
    row('assets/media/evil\u202Egnp.png', 900),
    row('assets/media/\u200B\u2060\u200E', 900),
    row(`assets/media/${'long-name-'.repeat(12000)}.png`, 900),
    row('assets/media/..%2F..%2Fetc%2Fpasswd', 900, { kind: 'other' }),
    row('assets/media/<img src=x onerror=alert(1)>.png', 900),
  ]);
  await openSystem(h, p, 'page', tag);
  await showFiles(h, p, tag);
  const listed = await names(p);
  h.check(listed.includes('صورة-الغلاف.png') && listed.includes('ציור-שער.png'), `${tag}: right to left names are listed`);
  h.check(await p.guest('return [...doc.querySelectorAll(".dc-fv-name")].every((n) => n.getAttribute("dir") === "auto")'), `${tag}: each name sets its own direction`);
  h.check(!/[\u202E\u200E\u200F]/.test(listed), `${tag}: bidi controls are stripped from names`);
  h.check(listed.includes('evilgnp.png'), `${tag}: the override name reads as it is (${listed.slice(0, 120)})`);
  h.check((await p.guest('return [...doc.querySelectorAll(".dc-fv-name")].every((n) => n.textContent.length <= 90)')), `${tag}: a 100,000 character name is cut`);
  h.check(listed.includes('Unnamed file'), `${tag}: a name of nothing visible reads Unnamed file`);
  h.check(await p.guest('return !doc.querySelector(".dc-fv img, .dc-fv-name img")'), `${tag}: markup in a name stays text`);
  h.check(await noOverflow(p), `${tag}: nothing scrolls sideways`);
  await p.shot(`${tag}-1-names`);
  await p.close();
};

// ---------------------------------------------------------------------------------------------- the keyboard
const keyboardFlow = async (h, theme) => {
  const tag = `files-keys-page-1400-${theme}`;
  const p = await h.openPage({ width: 1400, height: 900, surface: 'page', theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await openSystem(h, p, 'page', tag);
  await showFiles(h, p, tag);
  const stops = await p.guest('return [...doc.querySelectorAll(".dc-fv-row .dc-fv-ctl")].filter((n) => n.tabIndex === 0).length');
  h.check(stops >= 2 && stops <= 4, `${tag}: the list is one row's worth of Tab stops (${stops})`);
  const first = await p.guest('return doc.querySelector(".dc-fv-row .dc-fv-check")?.getAttribute("data-focus-key")');
  await p.guest(`doc.querySelector('.dc-fv-row .dc-fv-check[tabindex="0"]')?.focus(); return true`);
  await p.key('ArrowDown', { focus: '.dc-fv-row .dc-fv-check[tabindex="0"]' });
  const moved = await p.guest('return doc.activeElement?.getAttribute("data-focus-key") ?? ""');
  h.check(moved.startsWith('fv:pick:') && moved !== first, `${tag}: an arrow key moves to the next row (${moved})`);
  await p.key(' ', { code: 'Space', focus: '.dc-fv-row .dc-fv-check[tabindex="0"]' });
  await h.checkSoon(async () => (await text(p, '.dc-fv-picked')) === '1 file picked', `${tag}: Space picks the focused row`);
  await p.key('Delete', { focus: '.dc-fv-row .dc-fv-check[tabindex="0"]' });
  await h.checkSoon(async () => (await count(p)) === 7, `${tag}: Delete moves the picks to the trash`);
  await p.shot(`${tag}-1-keys`);
  await p.close();
};

// ---------------------------------------------------------------------------------------------- component groups
const groupNames = (p) => p.guest('return [...doc.querySelectorAll(".dc-cg-title")].map((n) => n.textContent).join("|")');
const inGroup = (p, group) => p.guest(`return [...doc.querySelectorAll('.dc-cg-group[data-group="${group}"] .dc-sp-name')].map((n) => n.textContent).join('|')`);

const groupsFlow = async (h, theme) => {
  const tag = `groups-page-1400-${theme}`;
  const p = await h.openPage({ width: 1400, height: 1000, surface: 'page', theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await seedComponents(p, []);
  await openSystem(h, p, 'page', tag);
  await showSection(h, p, 'components', tag);
  await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-cg")'), `${tag}: the Components section draws`);
  h.check((await p.guest('return doc.querySelectorAll(".dc-cg .dc-sp-entry").length')) === 5, `${tag}: five components, still one list with no groups`);
  await p.shot(`${tag}-1-plain`);

  // ---- a new group: 2 steps (New group, name + Enter)
  let steps = 0;
  await press(p, '.dc-cg-bar .oc-sdk-btn', { text: 'New group' });
  steps += 1;
  await p.waitFor('return !!doc.querySelector(".dc-cg-input")', 'the name box');
  await p.type('.dc-cg-input', 'Other');
  await p.key('Enter', { focus: '.dc-cg-input' });
  await h.checkSoon(async () => (await text(p, '.dc-cg-problem')).length > 0, `${tag}: Other is refused inline`);
  h.check((await text(p, '.dc-cg-problem')).includes('Other is where components without a group wait'), `${tag}: with its sentence (${await text(p, '.dc-cg-problem')})`);
  h.check((await p.guest('return doc.querySelector(".dc-cg-input")?.value')) === 'Other', `${tag}: the typed name stays`);
  await p.shot(`${tag}-2-name-problem`);
  await p.type('.dc-cg-input', 'Actions');
  await p.key('Enter', { focus: '.dc-cg-input' });
  steps += 1;
  await h.checkSoon(async () => (await groupNames(p)).includes('Actions'), `${tag}: the group appears`);
  h.check(steps === 2, `${tag}: a new group takes 2 steps`);
  h.check((await groupNames(p)) === 'Actions|Other', `${tag}: Other holds the rest (${await groupNames(p)})`);
  await h.checkSoon(async () => (await text(p, '.dc-notices')).includes('Saved'), `${tag}: Saved shows with its Undo`);
  const sent = (await pageLog(p)).saves.at(-1);
  h.check(sent?.componentGroups?.length === 1 && sent.componentGroups[0].name === 'Actions' && !JSON.stringify(sent.componentGroups).includes('_other'), `${tag}: one save, never Other`);
  await p.click('.dc-notices .oc-sdk-btn', { text: 'Undo' });
  await h.checkSoon(async () => (await groupNames(p)) === '', `${tag}: Undo takes it back`);

  await p.close();
};

const SEEDED = [
  { id: 'actions', name: 'Actions', virtual: false, components: ['button'] },
  { id: 'surfaces', name: 'Surfaces', virtual: false, components: ['card', 'modal'] },
  { id: '_other', name: 'Other', virtual: true, components: ['input', 'tabs'] },
];

const openGroups = async (h, theme, kind, groups) => {
  const tag = `groups-${kind}-page-1400-${theme}`;
  const p = await h.openPage({ width: 1400, height: 1000, surface: 'page', theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await seedComponents(p, groups);
  await openSystem(h, p, 'page', tag);
  await showSection(h, p, 'components', tag);
  await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-cg")'), `${tag}: the Components section draws`);
  return { p, tag };
};

const manageFlow = async (h, theme) => {
  const { p, tag } = await openGroups(h, theme, 'manage', SEEDED);
  let steps = 0;
  await h.checkSoon(async () => (await groupNames(p)) === 'Actions|Surfaces|Other', `${tag}: groups in order, Other last (${await groupNames(p)})`);
  h.check((await inGroup(p, 'surfaces')) === 'Card|Modal', `${tag}: components sit under their group (${await inGroup(p, 'surfaces')})`);
  h.check(await noOverflow(p), `${tag}: nothing scrolls sideways`);
  await p.shot(`${tag}-3-grouped`);
  steps = 0;
  await press(p, '.dc-cg-group[data-group="_other"] .dc-sp-entry .dc-cg-more');
  steps += 1;
  await p.waitFor('return !!doc.querySelector("[role=menuitem]")', 'the component menu');
  await p.shot(`${tag}-4-component-menu`);
  const entries = await p.guest('return [...doc.querySelectorAll("[role=menuitem]")].map((n) => n.textContent.replace(/\\s+/g, " ").trim()).join("|")');
  h.check(entries.includes('Ask about this') && entries.includes('Move to Actions') && entries.includes('Move to Surfaces') && !entries.includes('Move to Other'), `${tag}: the menu offers the other groups (${entries})`);
  await p.click('[role=menuitem]', { text: 'Move to Actions' });
  steps += 1;
  await h.checkSoon(async () => (await inGroup(p, 'actions')).includes('Input'), `${tag}: the component moved (${await inGroup(p, 'actions')})`);
  h.check(steps === 2, `${tag}: moving a component takes 2 steps`);

  // ---- rename, reorder, delete
  await press(p, '.dc-cg-group[data-group="actions"] .dc-cg-head .dc-iconbtn');
  await p.click('[role=menuitem]', { text: 'Rename' });
  await p.waitFor('return !!doc.querySelector(".dc-cg-input")', 'the rename box');
  await p.type('.dc-cg-input', 'Buttons and inputs');
  await p.key('Enter', { focus: '.dc-cg-input' });
  await h.checkSoon(async () => (await groupNames(p)).startsWith('Buttons and inputs'), `${tag}: rename works (${await groupNames(p)})`);
  await press(p, '.dc-cg-group[data-group="actions"] .dc-cg-head .dc-iconbtn');
  await p.click('[role=menuitem]', { text: 'Move down' });
  await h.checkSoon(async () => (await groupNames(p)).startsWith('Surfaces|Buttons and inputs'), `${tag}: Move down reorders (${await groupNames(p)})`);
  await press(p, '.dc-cg-group[data-group="surfaces"] .dc-cg-head .dc-iconbtn');
  await p.click('[role=menuitem]', { text: 'Delete group' });
  await h.checkSoon(async () => !(await groupNames(p)).includes('Surfaces'), `${tag}: delete works`);
  h.check((await text(p, '.dc-notices')).includes('now in Other'), `${tag}: the notice says the components are in Other (${await text(p, '.dc-notices')})`);
  h.check((await inGroup(p, '_other')).includes('Card'), `${tag}: Card is in Other`);
  await p.shot(`${tag}-5-deleted`);
  await p.click('.dc-notices .oc-sdk-btn', { text: 'Undo' });
  await h.checkSoon(async () => (await groupNames(p)).includes('Surfaces'), `${tag}: Undo brings the group back`);

  // ---- Other can't be renamed, moved or deleted
  h.check(!(await p.guest('return !!doc.querySelector(".dc-cg-group[data-group=\\"_other\\"] .dc-cg-head .dc-iconbtn")')), `${tag}: Other has no group menu`);

  // ---- a stale save keeps the draft
  await p.host(`${FAKE}.systems.staleNext(); true`);
  await press(p, '.dc-cg-bar .oc-sdk-btn', { text: 'New group' });
  await p.waitFor('return !!doc.querySelector(".dc-cg-input")', 'the name box');
  await p.type('.dc-cg-input', 'Print');
  await p.key('Enter', { focus: '.dc-cg-input' });
  await h.checkSoon(async () => (await text(p, '.dc-cg-alert')).includes('changed while you were editing'), `${tag}: a stale save says so (${await text(p, '.dc-cg-alert')})`);
  h.check(!(await p.guest('return !!doc.querySelector(".dc-cg-problem")')), `${tag}: once, not twice`);
  h.check((await p.guest('return doc.querySelector(".dc-cg-input")?.value')) === 'Print', `${tag}: the draft stays`);
  h.check(await p.guest('return [...doc.querySelectorAll(".dc-cg-alert .oc-sdk-btn")].some((b) => b.textContent.trim() === "Reload and try again")'), `${tag}: with a way out`);
  await p.shot(`${tag}-6-stale`);
  await p.key('Escape', { focus: '.dc-cg-input' });
  await p.close();
};

const fullFlow = async (h, theme) => {
  const many = Array.from({ length: 24 }, (_, i) => ({ id: `g${i}`, name: `Group ${i + 1}`, virtual: false, components: i === 0 ? ['button'] : [] }));
  const { p, tag } = await openGroups(h, theme, 'full', [...many, { id: '_other', name: 'Other', virtual: true, components: ['card', 'input', 'modal', 'tabs'] }]);
  await h.checkSoon(() => p.guest('return !!doc.querySelector("[data-testid=component-groups-full]")'), `${tag}: 24 groups shows its sentence`);
  h.check((await text(p, '[data-testid=component-groups-full]')).includes('24'), `${tag}: ${await text(p, '[data-testid=component-groups-full]')}`);
  h.check(await p.guest('return [...doc.querySelectorAll(".dc-cg-bar .oc-sdk-btn")].find((b) => b.textContent.includes("New group"))?.disabled === true'), `${tag}: New group is off, and the sentence says why`);
  await p.shot(`${tag}-7-full`);
  await p.close();
};

const groupsReadOnlyFlow = async (h, theme) => {
  const tag = `groups-readonly-page-1400-${theme}`;
  const p = await h.openPage({ width: 1400, height: 900, surface: 'page', theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await seedComponents(p, [
    { id: 'actions', name: 'Actions', virtual: false, components: ['button'] },
    { id: '_other', name: 'Other', virtual: true, components: ['card', 'input', 'modal', 'tabs'] },
  ]);
  await p.host(`${FAKE}.systems.setRepoHome('tidepool', 'fresh'); true`);
  await openSystem(h, p, 'page', tag);
  await showSection(h, p, 'components', tag);
  await h.checkSoon(() => p.guest('return !!doc.querySelector("[data-testid=component-groups-locked]")'), `${tag}: a repo's groups say why they can't change`);
  h.check((await text(p, '[data-testid=component-groups-locked]')).includes('lives in'), `${tag}: ${await text(p, '[data-testid=component-groups-locked]')}`);
  h.check((await p.guest('return doc.querySelectorAll(".dc-cg-bar .oc-sdk-btn, .dc-cg-head .dc-iconbtn").length')) === 0, `${tag}: no manage controls`);
  h.check((await groupNames(p)) === 'Actions|Other', `${tag}: the groups are still shown (${await groupNames(p)})`);
  await p.shot(`${tag}-1-readonly`);
  await p.close();
};

// ---------------------------------------------------------------------------------------------- the rail and the phone
const railFlow = async (h, surface, width, theme, phone = false) => {
  const tag = phone ? `files-phone-390-${theme}` : `files-${surfaceName(surface)}-${width}-${theme}`;
  const p = await h.openPage(phone ? { ...h.PHONE, surface: 'page', theme, label: tag } : { width, height: 900, surface, theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await seedComponents(p, [
    { id: 'actions', name: 'Actions', virtual: false, components: ['button'] },
    { id: 'surfaces', name: 'Surfaces', virtual: false, components: ['card'] },
    { id: '_other', name: 'Other', virtual: true, components: ['input', 'modal', 'tabs'] },
  ]);
  if (phone) {
    await p.click('button', { text: 'Design systems' });
    await h.checkSoon(() => p.guest('return doc.querySelectorAll(".dc-sys[data-id]").length >= 5'), `${tag}: the list is up`);
    await p.click('.dc-sys[data-id="tidepool"] .dc-sys-main');
    await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-syspg[data-state=\\"ready\\"]")'), `${tag}: the system page loads`);
    await p.settle(500);
  } else await openSystem(h, p, surface, tag);
  const rows = await p.guest('return [...doc.querySelectorAll(".dc-syspg-row")].map((n) => n.textContent.replace(/\\s+/g, " ").trim()).join("|")');
  h.check(rows.includes('5 components, 2 groups'), `${tag}: the Components row says how many groups (${rows.slice(0, 200)})`);
  h.check(!(await p.guest('return !!doc.querySelector(".dc-fv, .dc-cg")')), `${tag}: the Files list and groups are managed on the page`);
  h.check(await noOverflow(p), `${tag}: nothing scrolls sideways`);
  // A phone says where to manage them; a computer's rail manages them itself, in the docked drawer (rail-systems.mjs).
  const hinted = await p.guest('return !!doc.querySelector(".dc-syspg-railhint")');
  h.check(hinted === phone, `${tag}: ${phone ? 'it says where to manage them' : 'nothing sends the user to the full page'}`);
  await p.guest(`doc.querySelector('.dc-syspg-area[data-area="components"]')?.scrollIntoView({ block: 'center' }); return true`);
  await p.settle(150);
  await p.shot(`${tag}-1-rows`);
  await p.close();
};

// ---------------------------------------------------------------------------------------------- a finger
const touchFlow = async (h, theme) => {
  const tag = `files-touch-390-${theme}`;
  const device = { formFactor: 'tablet', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 0, left: 0 }, keyboard: 0 };
  const p = await h.openPage({ width: 390, height: 844, surface: 'page', theme, label: tag, device });
  console.log(tag);
  await h.listReady(p);
  await seedComponents(p, [{ id: 'actions', name: 'Actions', virtual: false, components: ['button'] }, { id: '_other', name: 'Other', virtual: true, components: ['card', 'input', 'modal', 'tabs'] }]);
  await openSystem(h, p, 'page', tag);
  await p.click('.dc-syspg-mobile button', { text: 'Sections' });
  await p.settle(300);
  await showFiles(h, p, tag);
  const small = await p.guest('return [...doc.querySelectorAll(".dc-fv-row .dc-fv-pickwrap, .dc-fv-row .dc-iconbtn, .dc-fv-usedby, .dc-fv-allbox, .dc-fv-bar .oc-sdk-btn, .dc-fv-toolbar .oc-sdk-btn, .dc-fv-select .oc-sdk-trigger, .dc-fv-search input")].filter((n) => n.offsetParent && (n.getBoundingClientRect().height < 43.5 || n.getBoundingClientRect().width < 43.5)).map((n) => n.className + " " + Math.round(n.getBoundingClientRect().width) + "x" + Math.round(n.getBoundingClientRect().height)).join(", ")');
  h.check(small === '', `${tag}: file controls are 44px (${small})`);
  h.check(await noOverflow(p), `${tag}: nothing scrolls sideways`);
  await p.shot(`${tag}-1-files`);
  await press(p, pickBox('hero.png'));
  await p.shot(`${tag}-2-picked`);
  await press(p, `${rowOf('hero.png')} .dc-iconbtn`);
  await p.waitFor('return !!doc.querySelector("[role=menuitem]")', 'the row menu');
  h.check(await p.guest('return [...doc.querySelectorAll("[role=menuitem]")].every((n) => n.getBoundingClientRect().height >= 43.5)'), `${tag}: menu entries are 44px`);
  await p.click('[role=menuitem]', { text: 'Ask about this' });
  await h.checkSoon(async () => (await p.guest('return doc.activeElement?.tagName')) === 'TEXTAREA', `${tag}: asking moves to the ask box on a phone`);
  await p.shot(`${tag}-3-asked`);
  // components with groups
  await p.click('.dc-syspg-mobile button', { text: 'Sections' }).catch(() => null);
  await p.settle(300);
  await showSection(h, p, 'components', tag);
  await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-cg")'), `${tag}: the groups draw`);
  const small2 = await p.guest('return [...doc.querySelectorAll(".dc-cg .dc-iconbtn, .dc-cg-bar .oc-sdk-btn")].filter((n) => n.offsetParent && (n.getBoundingClientRect().height < 43.5 || n.getBoundingClientRect().width < 43.5)).length');
  h.check(small2 === 0, `${tag}: group controls are 44px (${small2} smaller)`);
  await p.shot(`${tag}-4-groups`);
  await p.close();
};

// ---------------------------------------------------------------------------------------------- the bar in a long list
// Fix for the browser test of PR 5: ticking a file deep in a long list left the count and Move to trash far above the screen.
// The bar sticks to the top of the scroll box while anything is picked. 30 and 200 files, a tablet with a finger, the page
// narrowed to 480 px and the page at 1400 px; the file ticked is the 21st of 30 and the 150th of 200.
const TABLET = { formFactor: 'tablet', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 0, left: 0 }, keyboard: 0 };
const manyFiles = (n) => Array.from({ length: n }, (_, i) => row(`assets/media/file-${String(i + 1).padStart(3, '0')}.png`, 5000 + i * 100));
const stickyFlow = async (h, theme, name, { width, height, device, total, pick }) => {
  const tag = `files-sticky-${name}-${theme}`;
  const coarse = device !== null;
  const p = await h.openPage({ width, height, surface: 'page', theme, label: tag, device });
  console.log(tag);
  await h.listReady(p);
  await seedFiles(p, manyFiles(total));
  await openSystem(h, p, 'page', tag);
  if (width <= 620) {
    await p.click('.dc-syspg-mobile button', { text: 'Sections' });
    await p.settle(300);
  }
  await showFiles(h, p, tag);
  h.check((await count(p)) === total, `${tag}: ${total} files are listed (${await count(p)})`);
  const target = `.dc-fv-row:nth-child(${pick}) .dc-fv-check`;
  await p.guest(`doc.querySelector(${JSON.stringify(target)})?.scrollIntoView({ block: 'center' }); return true`);
  await p.settle(300);
  const before = await p.guest(`const s = doc.querySelector('.dc-syspg-scroll'); const l = doc.querySelector('.dc-fv-list'); return { top: s.scrollTop, list: l.offsetTop, bar: doc.querySelector('.dc-fv-bar').offsetHeight }`);
  const at = await p.rect(target);
  h.check(at !== null, `${tag}: the ${pick}th file's box is on screen`);
  if (coarse) await p.tap(at.x + at.w / 2, at.y + at.h / 2);
  else await p.clickAt(at.x + at.w / 2, at.y + at.h / 2);
  await h.checkSoon(async () => (await text(p, '.dc-fv-picked')) === '1 file picked', `${tag}: the pick is counted (${await text(p, '.dc-fv-picked')})`);
  await p.settle(200);
  const after = await p.guest(`const s = doc.querySelector('.dc-syspg-scroll'); const l = doc.querySelector('.dc-fv-list'); return { top: s.scrollTop, list: l.offsetTop, bar: doc.querySelector('.dc-fv-bar').offsetHeight }`);
  h.check(Math.abs(after.top - before.top) < 1.5 && after.list === before.list && after.bar === before.bar, `${tag}: ticking moves nothing (scroll ${before.top} to ${after.top}, list ${before.list} to ${after.list}, bar ${before.bar} to ${after.bar})`);
  const geo = await p.guest(`
    const box = (n) => { const r = n.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
    const s = box(doc.querySelector('.dc-syspg-scroll'));
    const move = [...doc.querySelectorAll('.dc-fv-bar .oc-sdk-btn')].find((n) => /Move/.test(n.textContent));
    const m = move ? box(move) : null;
    const line = box(doc.querySelector('.dc-fv-picked'));
    const tick = box(doc.querySelector(${JSON.stringify(target)}));
    return { scroll: s, move: m, line, tick, vh: win.innerHeight, vw: win.innerWidth, label: move ? move.textContent.trim() : '' };`);
  const inside = (b) => b !== null && b.t >= geo.scroll.t - 0.5 && b.b <= geo.scroll.b + 0.5 && b.t >= -0.5 && b.b <= geo.vh + 0.5 && b.l >= -0.5 && b.r <= geo.vw + 0.5;
  h.check(geo.label === 'Move 1 file to trash', `${tag}: the button says Move 1 file to trash (${geo.label})`);
  h.check(inside(geo.move), `${tag}: the Move button is whole inside the scroll box and the window (${JSON.stringify(geo.move)} in ${JSON.stringify({ t: geo.scroll.t, b: geo.scroll.b, vh: geo.vh })})`);
  h.check(inside(geo.line), `${tag}: "1 file picked" is on screen`);
  h.check(geo.move !== null && geo.move.h >= (coarse ? 43.5 : 24), `${tag}: the Move target is ${coarse ? '44' : 'at least 24'} px tall (${geo.move?.h})`);
  const covers = geo.move !== null && geo.move.l < geo.tick.r && geo.tick.l < geo.move.r && geo.move.t < geo.tick.b && geo.tick.t < geo.move.b;
  h.check(!covers, `${tag}: the bar is not over the box that was ticked`);
  const barBox = await p.guest(`const r = doc.querySelector('.dc-fv-bar').getBoundingClientRect(); return { t: r.top, b: r.bottom }`);
  h.check(geo.tick.t >= barBox.b - 0.5, `${tag}: the ticked row sits under the bar, not behind it (box ${Math.round(geo.tick.t)}, bar ends ${Math.round(barBox.b)})`);
  await p.shot(`${tag}-1-picked`);
  // the last rows are not hidden by the bar
  await p.guest(`doc.querySelector('.dc-syspg-scroll').scrollTop = doc.querySelector('.dc-syspg-scroll').scrollHeight; return true`);
  await p.settle(250);
  const last = await p.guest(`const s = doc.querySelector('.dc-syspg-scroll').getBoundingClientRect(); const rows = doc.querySelectorAll('.dc-fv-row'); const r = rows[rows.length - 1].getBoundingClientRect(); const bar = doc.querySelector('.dc-fv-bar').getBoundingClientRect(); return { rowBottom: r.bottom, rowTop: r.top, scrollBottom: s.bottom, barBottom: bar.bottom, barTop: bar.top }`);
  h.check(last.rowBottom <= last.scrollBottom + 1 && (last.rowTop >= last.barBottom - 1 || last.rowBottom <= last.barTop + 1), `${tag}: the last row is whole and clear of the bar`);
  // back to the ticked row and move it: one tap, then Undo
  await p.guest(`doc.querySelector(${JSON.stringify(target)})?.scrollIntoView({ block: 'center' }); return true`);
  await p.settle(250);
  const go = await p.rect('.dc-fv-bar .oc-sdk-btn', 0, 'Move 1 file');
  h.check(go !== null, `${tag}: the Move button is still on screen after scrolling back`);
  if (coarse) await p.tap(go.x + go.w / 2, go.y + go.h / 2);
  else await p.clickAt(go.x + go.w / 2, go.y + go.h / 2);
  await h.checkSoon(async () => (await count(p)) === total - 1, `${tag}: one tap moves it (${await count(p)} files left)`);
  const undo = await p.guest(`const b = [...doc.querySelectorAll('.dc-notices .oc-sdk-btn')].find((n) => n.textContent.trim() === 'Undo'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, onScreen: r.top >= 0 && r.bottom <= win.innerHeight }`);
  h.check(undo !== null && undo.onScreen, `${tag}: Undo is on screen`);
  if (undo !== null) {
    if (coarse) await p.tap(undo.x, undo.y);
    else await p.clickAt(undo.x, undo.y);
  }
  await h.checkSoon(async () => (await count(p)) === total, `${tag}: Undo brings it back (${await count(p)})`);
  await p.close();
};

export const run = async (h) => {
  const only = process.env.DC_FILES_ONLY ? new RegExp(process.env.DC_FILES_ONLY) : null;
  const go = (tag, fn) => (only && !only.test(tag) ? Promise.resolve() : fn());
  for (const theme of ['light', 'dark']) {
    await go(`files-${theme}`, () => filesFlow(h, theme));
    await go(`ask-${theme}`, () => askFlow(h, theme));
    await go(`chips-${theme}`, () => chipsFlow(h, theme));
    await go(`chips-gone-${theme}`, () => goneFlow(h, theme));
    await go(`groups-${theme}`, () => groupsFlow(h, theme));
    await go(`manage-${theme}`, () => manageFlow(h, theme));
    for (const width of [320, 480]) await go(`rail-${width}-${theme}`, () => railFlow(h, 'panel', width, theme));
    await go(`phone-${theme}`, () => railFlow(h, 'page', 390, theme, true));
    await go(`touch-${theme}`, () => touchFlow(h, theme));
  }
  for (const [theme, name, setup] of [
    ['dark', 'tablet-30', { width: 768, height: 1024, device: TABLET, total: 30, pick: 21 }],
    ['light', 'tablet-200', { width: 768, height: 1024, device: TABLET, total: 200, pick: 150 }],
    ['dark', 'page-480-200', { width: 480, height: 800, device: null, total: 200, pick: 150 }],
    ['light', 'page-480-30', { width: 480, height: 800, device: null, total: 30, pick: 21 }],
    ['dark', 'page-1400-200', { width: 1400, height: 900, device: null, total: 200, pick: 150 }],
    ['light', 'page-1400-30', { width: 1400, height: 900, device: null, total: 30, pick: 21 }],
    ['dark', 'page-1400-touch-200', { width: 1400, height: 900, device: TABLET, total: 200, pick: 150 }],
  ])
    await go(`sticky-${name}-${theme}`, () => stickyFlow(h, theme, name, setup));
  await go('states-light', () => statesFlow(h, 'light'));
  await go('error-dark', () => errorFlow(h, 'dark'));
  await go('empty-dark', () => emptyFlow(h, 'dark'));
  await go('readonly-dark', () => readOnlyFlow(h, 'dark'));
  await go('full-dark', () => fullFlow(h, 'dark'));
  await go('groups-readonly-dark', () => groupsReadOnlyFlow(h, 'dark'));
  await go('bidi-light', () => bidiFlow(h, 'light'));
  await go('keys-dark', () => keyboardFlow(h, 'dark'));
  await go('many-dark', () => cutFlow(h, 'dark'));
};
