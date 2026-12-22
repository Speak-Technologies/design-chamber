// QA regression scenario for PR 5's design system UI (WP-S-E and WP-S-F): hostile names in the service's own sentences,
// focus and announcements after a move, the component menu on a locked system, and upload edge cases. Each check names the
// rule it holds. DC_QA_ONLY=<tag regex> limits the flows.

const FAKE = 'window.frames[0].__dcFake';
const text = (p, selector) => p.guest(`return (doc.querySelector(${JSON.stringify(selector)})?.textContent ?? '')`);
const noOverflow = (p) => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
const pageLog = async (p) => JSON.parse(await p.host(`JSON.stringify(${FAKE}.systems.pageLog())`));
const moves = async (p) => JSON.parse(await p.host(`JSON.stringify(${FAKE}.systemFiles.log())`));
const ROW = (section) => `.dc-syspg-row[data-focus-key="row:${section}"]`;
const BIDI = /[‪-‮⁦-⁩‎‏؜]/;

const row = (path, bytes, more = {}) => ({ path, kind: more.kind ?? 'picture', bytes, stamp: { size: bytes, mtime: '2026-12-01T10:00:00.000Z' }, uses: [], usedBy: [], usedByCount: 0, movable: true, ...more });
const seedFiles = (p, files) => p.host(`${FAKE}.systemFiles.seed('tidepool', ${JSON.stringify(files)}, {}); true`);
const component = (id, name) => ({ id, name, purpose: `${name} does one job.`, note: '', variants: [], sizes: [], states: [], tokens: [], source: null, example: null, undefinedTokens: [], layout: null });
const COMPONENTS = [component('button', 'Button'), component('card', 'Card'), component('input', 'Input')];
const seedComponents = (p, groups) => p.host(`${FAKE}.systems.patchDetail('tidepool', { components: ${JSON.stringify(COMPONENTS)}, componentGroups: ${JSON.stringify(groups)} }); true`);

const openSystem = async (h, p, tag) => {
  await p.click('.dc-library-bar .oc-sdk-btn', { text: 'Design systems' });
  await h.checkSoon(() => p.guest('return doc.querySelectorAll(".dc-sys[data-id]").length >= 5'), `${tag}: the list is up`);
  await p.click('.dc-sys[data-id="tidepool"] .dc-sys-main');
  await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-syspg[data-state=\\"ready\\"]")'), `${tag}: the system page loads`);
  await p.settle(500);
};
const showSection = async (h, p, section) => {
  const folded = await p.guest(`return doc.querySelector(${JSON.stringify(ROW(section))})?.offsetParent === null`);
  if (folded) {
    const area = section === 'assets' ? 'brand' : section === 'colours' ? 'foundations' : 'components';
    await p.guest(`const head = doc.querySelector('.dc-syspg-area[data-area="${area}"] .dc-syspg-area-head'); head?.click(); return !!head`);
    await p.settle(200);
  }
  await p.click(ROW(section));
  await p.settle(300);
};
const press = async (p, selector, opts = {}) => {
  await p.guest(`const n = doc.querySelector(${JSON.stringify(selector)}); n?.scrollIntoView({ block: 'center' }); return !!n`);
  await p.settle(120);
  await p.click(selector, opts);
};
const rowOf = (name) => `.dc-fv-row[data-ask-about="${name}"]`;

// ---- 1. the used-file question and the moved line carry the file's name: display controls out, like every other name
const sentencesFlow = async (h, theme) => {
  const tag = `qa-sentences-${theme}`;
  const p = await h.openPage({ width: 1400, height: 1000, surface: 'page', theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  const evil = 'assets/logos/logo‮gvs.exe';
  const long = `assets/logos/${'x'.repeat(240)}.svg`;
  await seedFiles(p, [
    row(evil, 1000, { uses: [{ kind: 'group', group: 'logos', name: 'Logos', position: 0 }] }),
    row(long, 1000, { uses: [{ kind: 'font', family: `Fam‮${'y'.repeat(200)}` }] }),
    row('assets/media/plain.png', 1000),
  ]);
  await openSystem(h, p, tag);
  await showSection(h, p, 'assets');
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-fv")?.dataset.state === "ready"'), `${tag}: the Files view is ready`);
  const shownName = await p.guest('return doc.querySelector(".dc-fv-row .dc-fv-name")?.textContent ?? ""');
  h.check(!BIDI.test(shownName), `${tag}: the row's name has no bidi control (control)`);
  // the question
  await press(p, `.dc-fv-row[data-ask-about="logogvs.exe"] .dc-fv-check`);
  await p.click('.dc-fv-bar .oc-sdk-btn', { text: 'Move 1 file to trash' });
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-fv-ask")?.hidden === false'), `${tag}: a used file asks first`);
  const question = await text(p, '.dc-fv-ask-q');
  h.check(!BIDI.test(question), `${tag}: the question draws the name without bidi controls (${JSON.stringify(question)})`);
  await p.shot(`${tag}-1-question`);
  await p.click('.dc-fv-ask .oc-sdk-btn', { text: 'Remove anyway' });
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-fv-recent")?.hidden === false'), `${tag}: the move is confirmed`);
  const moved = await text(p, '.dc-fv-recent-line');
  h.check(!BIDI.test(moved), `${tag}: the moved line draws the name without bidi controls (${JSON.stringify(moved)})`);
  const notice = await text(p, '.dc-notices');
  h.check(!BIDI.test(notice), `${tag}: the page notice draws the name without bidi controls (${JSON.stringify(notice.slice(0, 80))})`);
  // the live region says what happened
  h.check((await text(p, '.dc-fv-live')).startsWith('Moved'), `${tag}: the live region announces the move (${await text(p, '.dc-fv-live')})`);
  await p.shot(`${tag}-2-moved`);
  // a long name with a long family in the question: one line per name, no sideways scroll
  await p.guest('const r = [...doc.querySelectorAll(".dc-fv-row")].find((n) => (n.querySelector(".dc-fv-name")?.textContent ?? "").startsWith("xxx")); r?.scrollIntoView({ block: "center" }); r?.querySelector(".dc-fv-check")?.click(); return !!r');
  await p.settle(300);
  await p.click('.dc-fv-bar .oc-sdk-btn', { text: 'Move 1 file to trash' });
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-fv-ask")?.hidden === false'), `${tag}: the long one asks`);
  const longQ = await text(p, '.dc-fv-ask-q');
  h.check(longQ.length < 400, `${tag}: the question cuts long names (${longQ.length} characters)`);
  h.check(await noOverflow(p), `${tag}: nothing scrolls sideways`);
  await p.shot(`${tag}-3-long-question`);
  await p.close();
};

// ---- 2. focus after the list changes: keyboard Delete on a row, then Undo from the strip
const focusFlow = async (h, theme) => {
  const tag = `qa-focus-${theme}`;
  const p = await h.openPage({ width: 1400, height: 1000, surface: 'page', theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await openSystem(h, p, tag);
  await showSection(h, p, 'assets');
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-fv")?.dataset.state === "ready"'), `${tag}: the Files view is ready`);
  await p.guest(`doc.querySelector('${rowOf('hero.png')} .dc-fv-check')?.scrollIntoView({ block: 'center' }); return true`);
  await p.key('Delete', { focus: `${rowOf('hero.png')} .dc-fv-check` });
  await h.checkSoon(async () => (await p.guest(`return !doc.querySelector('${rowOf('hero.png')}')`)), `${tag}: Delete on a row moves it`);
  await p.settle(400);
  const where = await p.guest('const a = doc.activeElement; return a === doc.body || a === null ? "body" : (a.closest(".dc-fv") ? "files:" + (a.dataset.focusKey ?? a.className) : "elsewhere:" + a.className)');
  h.check(where.startsWith('files:'), `${tag}: after the row leaves, focus stays in the Files view (${where})`);
  // the trash button path
  await press(p, `${rowOf('old-hero.png')} .dc-fv-check`);
  await p.click('.dc-fv-bar .oc-sdk-btn', { text: 'Move 1 file to trash' });
  await h.checkSoon(async () => (await p.guest(`return !doc.querySelector('${rowOf('old-hero.png')}')`)), `${tag}: the button moves it`);
  await p.settle(400);
  const where2 = await p.guest('const a = doc.activeElement; return a === doc.body || a === null ? "body" : (a.closest(".dc-fv") ? "files:" + (a.dataset.focusKey ?? a.className) + (a.disabled ? " (disabled)" : "") : "elsewhere:" + a.className)');
  h.check(where2.startsWith('files:') && !where2.includes('disabled'), `${tag}: after Move to trash, focus is on something usable in the view (${where2})`);
  // Undo pressed twice: one undo reaches the service
  const before = (await pageLog(p)).undos.length;
  await p.guest('const b = [...doc.querySelectorAll(".dc-fv-recent .oc-sdk-btn")].find((n) => n.textContent.trim() === "Undo"); b?.click(); b?.click(); const c = [...doc.querySelectorAll(".dc-notices .oc-sdk-btn")].find((n) => n.textContent.trim() === "Undo"); c?.click(); return !!b');
  await p.settle(1500);
  const after = (await pageLog(p)).undos.length;
  h.check(after - before <= 1, `${tag}: Undo pressed three times undoes once (${after - before} page undos)`);
  h.check(await p.guest(`return !!doc.querySelector('${rowOf('old-hero.png')}')`), `${tag}: the file is back`);
  await p.shot(`${tag}-1`);
  await p.close();
};

// ---- 3. the component menu while groups are locked offers no moves
const lockedComponentsFlow = async (h, theme) => {
  const tag = `qa-locked-components-${theme}`;
  const p = await h.openPage({ width: 1400, height: 1000, surface: 'page', theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await seedComponents(p, [
    { id: 'actions', name: 'Actions', virtual: false, components: ['button'] },
    { id: '_other', name: 'Other', virtual: true, components: ['card', 'input'] },
  ]);
  await p.host(`${FAKE}.systems.setRepoHome('tidepool', 'fresh'); true`);
  await openSystem(h, p, tag);
  await showSection(h, p, 'components');
  await h.checkSoon(() => p.guest('return !!doc.querySelector("[data-testid=component-groups-locked]")'), `${tag}: the groups say they are locked`);
  const more = '.dc-cg-group[data-group="_other"] .dc-cg-more';
  if (await p.guest(`return !!doc.querySelector(${JSON.stringify(more)})`)) {
    await press(p, more);
    await p.waitFor('return !!doc.querySelector("[role=menuitem]")', 'the component menu');
    const entries = await p.guest('return [...doc.querySelectorAll("[role=menuitem]")].map((n) => n.textContent.replace(/\\s+/g, " ").trim() + (n.getAttribute("aria-disabled") === "true" ? "(off)" : "")).join("|")');
    h.check(!/Move to Actions(?!\(off\))/.test(entries), `${tag}: a locked system's component menu offers no live move (${entries})`);
    await p.shot(`${tag}-1-menu`);
    await p.key('Escape');
  }
  await p.close();
};

// ---- 4. uploads: a folder, an exe, an HTML name, 100 files, the service down mid-way then Try again
const drop = (p, groupId, files) =>
  p.guest(`return (async () => {
    const dt = new win.DataTransfer();
    for (const f of ${JSON.stringify(files)}) dt.items.add(new win.File([new Uint8Array(f.bytes)], f.name, { type: f.type }));
    const zone = doc.querySelector('.dc-ag-group[data-group="${groupId}"]') ?? doc.querySelector('.dc-ag-emptystate');
    if (!zone) return false;
    zone.dispatchEvent(new win.DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    return true;
  })()`);
const uploadsFlow = async (h, theme) => {
  const tag = `qa-uploads-${theme}`;
  const p = await h.openPage({ width: 1400, height: 1000, surface: 'page', theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await p.host(`${FAKE}.systems.patchDetail('tidepool', { assetGroups: [{ id: 'social', name: 'Social', tile: 's', virtual: false, items: [] }] }); true`);
  await openSystem(h, p, tag);
  await showSection(h, p, 'assets');
  await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-ag-group[data-group=social]")'), `${tag}: the group is drawn`);
  await drop(p, 'social', [
    { name: 'a folder', bytes: 0, type: '' },
    { name: 'setup.exe', bytes: 100, type: 'application/x-msdownload' },
    { name: '<img src=x onerror=alert(1)>.png', bytes: 100, type: 'image/png' },
  ]);
  await h.checkSoon(() => p.guest('return doc.querySelectorAll(".dc-ag-up[data-state=failed]").length >= 2'), `${tag}: the folder and the exe are refused`);
  const refusals = await p.guest('return [...doc.querySelectorAll(".dc-ag-up[data-state=failed] .dc-ag-problem")].map((n) => n.textContent).join("|")');
  h.check(/a folder/.test(refusals) && /setup\.exe/.test(refusals), `${tag}: each refusal names its file (${refusals})`);
  h.check(await p.guest('return !doc.querySelector(".dc-ag img[src=x]")'), `${tag}: an HTML name stays text`);
  await p.shot(`${tag}-1-refused`);
  for (let n = 0; n < 2; n += 1) await p.guest('const b = [...doc.querySelectorAll(".dc-ag-up[data-state=failed] .oc-sdk-btn")].find((x) => x.textContent.trim() === "Dismiss"); b?.click(); return !!b').catch(() => null);
  // the valid file of that drop (the one with the HTML name) is let finish first, so the service goes away on a quiet queue
  await h.checkSoon(() => p.guest('return !doc.querySelector(".dc-ag-up[data-state=sending], .dc-ag-up[data-state=queued]")'), `${tag}: the earlier drop has finished`);
  // the service goes away mid-upload: the row says so with Try again, and Try again lands it
  await p.route('PUT /uploads/:id/:index', { throws: 'Failed to fetch' });
  await drop(p, 'social', [{ name: 'clip.mp4', bytes: 120_000, type: 'video/mp4' }]);
  await h.checkSoon(() => p.guest('return [...doc.querySelectorAll(".dc-ag-up[data-state=failed]")].some((n) => n.textContent.includes("clip.mp4"))'), `${tag}: a failed upload shows`);
  h.check(await p.guest('return [...doc.querySelectorAll(".dc-ag-up[data-state=failed] .oc-sdk-btn")].some((b) => b.textContent.trim() === "Try again")'), `${tag}: with Try again`);
  await p.shot(`${tag}-2-down`);
  await p.clearRoutes();
  await p.guest('const b = [...doc.querySelectorAll(".dc-ag-up[data-state=failed] .oc-sdk-btn")].find((x) => x.textContent.trim() === "Try again"); b?.click(); return !!b');
  await h.checkSoon(() => p.guest('return [...doc.querySelectorAll(".dc-ag-group[data-group=social] .dc-ag-name")].some((n) => n.textContent === "clip.mp4")'), `${tag}: Try again lands it`);
  // 100 pictures in one drop: all queued, one at a time, none lost
  const many = Array.from({ length: 100 }, (_, i) => ({ name: `shot-${i}.png`, bytes: 64, type: 'image/png' }));
  const t0 = Date.now();
  await drop(p, 'social', many);
  await h.checkSoon(() => p.guest('return doc.querySelectorAll(".dc-ag-group[data-group=social] .dc-ag-tile").length >= 101 && !doc.querySelector(".dc-ag-up")'), `${tag}: 100 dropped pictures all land`, 120_000);
  console.log(`  100 pictures took ${Date.now() - t0} ms`);
  h.check(await noOverflow(p), `${tag}: nothing scrolls sideways`);
  await p.shot(`${tag}-3-hundred`);
  // leaving the page mid-upload: the staged upload is dropped
  await p.route('PUT /uploads/:id/:index', { delayMs: 700 });
  const deletesBefore = await p.routeHits('DELETE /uploads/:id');
  await drop(p, 'social', [{ name: 'long.mp4', bytes: 400_000, type: 'video/mp4' }]);
  await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-ag-up[data-state=sending]")'), `${tag}: the video is uploading`);
  const left = await p.guest('const b = [...doc.querySelectorAll(".dc-syspg .oc-sdk-btn")].find((n) => n.textContent.trim() === "Design systems"); b?.click(); return !!b');
  h.check(left, `${tag}: the page is left mid-upload`);
  await p.settle(3000);
  await p.clearRoutes();
  const deletes = (await p.routeHits('DELETE /uploads/:id')) - deletesBefore;
  h.check(deletes >= 1, `${tag}: leaving mid-upload drops what the service held (${deletes} DELETE)`);
  await p.close();
};

// ---- 5. the Ask line from hostile names: stripped and capped, nothing sent
const askFlow = async (h, theme) => {
  const tag = `qa-ask-${theme}`;
  const p = await h.openPage({ width: 1400, height: 1000, surface: 'page', theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await seedFiles(p, [row(`assets/media/a‮b​c\u{E0041}${'z'.repeat(5000)}.png`, 100)]);
  await openSystem(h, p, tag);
  await showSection(h, p, 'assets');
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-fv")?.dataset.state === "ready"'), `${tag}: ready`);
  const asksBefore = (await pageLog(p)).asks.length;
  await press(p, '.dc-fv-row .dc-iconbtn');
  await p.click('[role=menuitem]', { text: 'Ask about this' });
  await h.checkSoon(async () => (await p.guest('return doc.activeElement?.tagName')) === 'TEXTAREA', `${tag}: the ask box has the keyboard`);
  const line = await p.guest('return doc.activeElement?.value ?? ""');
  h.check(!/[‪-‮​\u{E0000}-\u{E007F}]/u.test(line), `${tag}: the line has no control or invisible characters`);
  h.check(line.length <= 120, `${tag}: the line is capped (${line.length})`);
  await p.settle(600);
  h.check((await pageLog(p)).asks.length === asksBefore, `${tag}: nothing is sent until the user sends`);
  await p.close();
};

// ---- 6. the Files list follows the agent's changes made while another section was on show
const staleFlow = async (h, theme) => {
  const tag = `qa-stale-list-${theme}`;
  const p = await h.openPage({ width: 1400, height: 1000, surface: 'page', theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await openSystem(h, p, tag);
  await showSection(h, p, 'assets');
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-fv")?.dataset.state === "ready"'), `${tag}: ready`);
  await showSection(h, p, 'colours');
  // the agent adds a file and the system changes (the feed tells the page)
  await seedFiles(p, [row('assets/media/hero.png', 812_400), row('assets/media/new-from-agent.png', 5000)]);
  // the watcher's own event for this system (patchDetail only nudges the list, not an open system page)
  await p.host(`${FAKE}.systems.redrawScreens('tidepool'); true`);
  await p.settle(1200);
  await showSection(h, p, 'assets');
  await p.settle(1200);
  const listed = await p.guest('return [...doc.querySelectorAll(".dc-fv-row .dc-fv-name")].map((n) => n.textContent).join("|")');
  h.check(listed.includes('new-from-agent.png'), `${tag}: back on Assets, the file the agent added is listed (${listed.slice(0, 160)})`);
  await p.shot(`${tag}-1`);
  await p.close();
};

// ---- 7. the component menu while an old version is on show offers no moves
const versionComponentsFlow = async (h, theme) => {
  const tag = `qa-version-components-${theme}`;
  const p = await h.openPage({ width: 1400, height: 1000, surface: 'page', theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await seedComponents(p, [
    { id: 'actions', name: 'Actions', virtual: false, components: ['button'] },
    { id: '_other', name: 'Other', virtual: true, components: ['card', 'input'] },
  ]);
  await openSystem(h, p, tag);
  await p.click('.oc-sdk-btn', { text: 'Versions' });
  await p.settle(800);
  const viewed = await p.guest('const b = [...doc.querySelectorAll(".oc-sdk-btn")].find((n) => n.textContent.trim() === "View"); b?.click(); return !!b');
  h.check(viewed, `${tag}: an old version can be viewed`);
  await p.settle(800);
  await p.key('Escape');
  await p.settle(300);
  await showSection(h, p, 'components');
  await h.checkSoon(() => p.guest('return !!doc.querySelector("[data-testid=component-groups-locked]")'), `${tag}: the groups say they are locked (${await text(p, '[data-testid=component-groups-locked]')})`);
  const savesBefore = (await pageLog(p)).saves.length;
  const more = '.dc-cg-group[data-group="_other"] .dc-cg-more';
  if (await p.guest(`return !!doc.querySelector(${JSON.stringify(more)})`)) {
    await press(p, more);
    await p.waitFor('return !!doc.querySelector("[role=menuitem]")', 'the component menu');
    const entries = await p.guest('return [...doc.querySelectorAll("[role=menuitem]")].map((n) => n.textContent.replace(/\\s+/g, " ").trim()).join("|")');
    await p.shot(`${tag}-1-menu`);
    if (entries.includes('Move to Actions')) {
      await p.click('[role=menuitem]', { text: 'Move to Actions' });
      await p.settle(1200);
    } else await p.key('Escape');
  }
  const saves = (await pageLog(p)).saves.slice(savesBefore);
  h.check(saves.length === 0, `${tag}: nothing is saved to the system while an old version is on show (${JSON.stringify(saves).slice(0, 160)})`);
  await p.shot(`${tag}-2-after`);
  await p.close();
};

// ---- 8. layout: zoom 200% (a 700 px page), forced colours, reduced motion, right to left
const layoutFlow = async (h, theme) => {
  const tag = `qa-layout-${theme}`;
  const p = await h.openPage({ width: 700, height: 900, surface: 'page', theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await p.host(`${FAKE}.systems.patchDetail('tidepool', { assetGroups: [{ id: 'logos', name: 'Logos', tile: 'm', virtual: true, items: [{ file: 'assets/logos/mark.svg', kind: 'picture', bytes: 2400, pages: null }] }, { id: 'social', name: 'Social', tile: 's', virtual: false, items: [{ file: 'assets/media/intro.mp4', kind: 'video', bytes: 40 * 1024 * 1024, pages: null }] }] }); true`);
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  await openSystem(h, p, tag);
  const sections = await p.guest('return !!doc.querySelector(".dc-syspg-mobile")');
  if (sections) await p.click('.dc-syspg-mobile button', { text: 'Sections' }).catch(() => null);
  await p.settle(300);
  await showSection(h, p, 'assets');
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-fv")?.dataset.state === "ready"'), `${tag}: ready at 700 px`);
  h.check(await noOverflow(p), `${tag}: nothing scrolls sideways at 700 px with forced colours`);
  await press(p, `${rowOf('hero.png')} .dc-fv-check`);
  await p.guest('doc.querySelector(".dc-ag")?.scrollIntoView({ block: "start" }); return true');
  await p.settle(300);
  await p.shot(`${tag}-1-groups-forced`);
  await p.guest('doc.querySelector(".dc-fv")?.scrollIntoView({ block: "start" }); return true');
  await p.settle(300);
  await p.shot(`${tag}-2-files-forced`);
  await p.send('Emulation.setEmulatedMedia', { features: [] });
  await p.guest('doc.documentElement.dir = "rtl"; return true');
  await p.settle(300);
  h.check(await noOverflow(p), `${tag}: nothing scrolls sideways right to left`);
  await p.shot(`${tag}-3-files-rtl`);
  await p.guest('doc.querySelector(".dc-ag")?.scrollIntoView({ block: "start" }); return true');
  await p.settle(300);
  await p.shot(`${tag}-4-groups-rtl`);
  await p.close();
};

export const run = async (h) => {
  const only = process.env.DC_QA_ONLY ? new RegExp(process.env.DC_QA_ONLY) : null;
  const go = (tag, fn) => (only && !only.test(tag) ? Promise.resolve() : fn());
  for (const theme of ['light']) {
    await go(`sentences-${theme}`, () => sentencesFlow(h, theme));
    await go(`focus-${theme}`, () => focusFlow(h, theme));
    await go(`locked-${theme}`, () => lockedComponentsFlow(h, theme));
    await go(`uploads-${theme}`, () => uploadsFlow(h, theme));
    await go(`ask-${theme}`, () => askFlow(h, theme));
    await go(`stale-${theme}`, () => staleFlow(h, theme));
    await go(`version-${theme}`, () => versionComponentsFlow(h, theme));
    await go(`layout-${theme}`, () => layoutFlow(h, theme));
  }
};
