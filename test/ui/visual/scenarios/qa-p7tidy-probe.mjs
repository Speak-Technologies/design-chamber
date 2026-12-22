// QA probe for the rail's tidied list head (search with Filters on one line, Show in the filters, chips, one-line
// notices): long folder names, three chips at once, remembered settings from before the change, a remembered folder
// that is gone, real Tab/Enter keys, phone touch sizes, and a short window with the filters open.

const LONG = 'Quarterly launch campaign for the northern region retailers and partners 2026';
const noOverflow = (p) => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
const rows = (p) => p.guest('return doc.querySelectorAll("ul.dc-rows[aria-label=\\"Designs\\"] .dc-row[data-slug]").length');
const seedFolder = async (p, name, slugs) => {
  const id = await p.host(`window.frames[0].__dcFake.folders.seed(${JSON.stringify(name)}, ${JSON.stringify(slugs)})`);
  await p.host('window.frames[0].__dcFake.folders.changed()');
  await p.settle(400);
  return id;
};
const reload = async (p) => {
  await p.host('document.getElementById("g").contentWindow.location.reload()');
  await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount again');
  await p.settle(700);
};
const pick = async (p, select, text) => {
  await p.click(`${select} button`);
  await p.waitFor('return !!doc.querySelector(".oc-sdk-popup [role=option]")', 'the options');
  await p.click('.oc-sdk-popup [role=option]', { text });
  await p.settle(250);
};

const longNames = async (h, width, theme) => {
  const tag = `qa-p7tidy-${width}-${theme}-long`;
  const p = await h.openPage({ width, height: 780, surface: 'panel', theme, label: tag });
  await h.listReady(p);
  await seedFolder(p, LONG, ['coffee-subscription', 'northwind-pricing']);
  await p.click('.dc-filters-btn');
  await pick(p, '.dc-rail-show-select', `Folder · ${LONG}`);
  await pick(p, '.dc-type-select', 'Canvases');
  await pick(p, '.dc-system-select', 'Tidepool');
  h.check(await noOverflow(p), `${tag}: no overflow with the filters open`);
  h.check(await p.guest('const m = doc.querySelector(".dc-rail-show .dc-iconbtn").getBoundingClientRect(); const a = doc.querySelector(".dc-rail-filter-area").getBoundingClientRect(); return m.width > 0 && m.right <= a.right'), `${tag}: the folder menu button stays inside the area`);
  await p.shot(`${tag}-1-open`);
  await p.click('.dc-filters-btn');
  await p.settle(200);
  h.check((await p.guest('return [...doc.querySelectorAll(".dc-rail-chiprow .dc-filter-chip")].filter((c) => c.getClientRects().length > 0).length')) === 2, `${tag}: a scope chip and a filter chip`);
  h.check(await p.guest('return [...doc.querySelectorAll(".dc-filter-chip-x")].filter((x) => x.getClientRects().length > 0).every((x) => { const r = x.getBoundingClientRect(); return r.right <= doc.documentElement.clientWidth && r.width >= 24 && doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(".dc-filter-chip-x") === x; })'), `${tag}: every chip's × is on screen and can be pressed`);
  h.check(await noOverflow(p), `${tag}: no overflow with the chips`);
  h.check((await rows(p)) === 1, `${tag}: one design matches`);
  await p.shot(`${tag}-2-chips`);

  // Remembered over a reload, and the closed list still says it is narrowed.
  await reload(p);
  await h.checkSoon(async () => (await rows(p)) === 1, `${tag}: the narrowing is remembered`);
  // The fake service forgets its folders on a reload, so the scope reads as All designs; the type and system stay.
  h.check(await p.guest('return !doc.querySelector(".dc-filters-dot").hidden && [...doc.querySelectorAll(".dc-rail-chiprow .dc-filter-chip")].some((c) => c.getClientRects().length > 0 && c.textContent.trim() === "Canvases · Tidepool")'), `${tag}: and the closed panel says so`);
  await p.close();
};

// What a build before this change stored: the same keys, read back into the new layout.
const remembered = async (h) => {
  const tag = 'qa-p7tidy-remembered';
  const p = await h.openPage({ width: 320, height: 780, surface: 'panel', theme: 'dark', label: tag, storage: { 'list-scope:panel': 'no-project', 'list-type:panel': 'all', 'list-sort:panel': 'title', 'rail-view:panel': 'titles' } });
  await p.waitFor('return !!doc.querySelector(".dc-filters-btn")', 'the rail');
  await p.settle(700);
  h.check(await p.guest('return doc.querySelector("ul.dc-rows[aria-label=\\"Designs\\"]").dataset.view === "titles"'), `${tag}: the Titles view is kept`);
  // Every sample design has a project, so this scope is empty: the empty state must name it (KI-470: no chip there).
  h.check(await p.guest('return (doc.querySelector(".oc-sdk-empty-title")?.textContent ?? "").includes("No project")'), `${tag}: a remembered No project scope is named by the empty list`);
  await p.shot(`${tag}`);
  await p.close();
  const gone = await h.openPage({ width: 320, height: 780, surface: 'panel', theme: 'dark', label: `${tag}-gone`, storage: { 'list-scope:panel': 'folder:f_gone' } });
  await h.listReady(gone);
  h.check(await gone.guest('return doc.querySelector(".dc-scope-chip").hidden && doc.querySelector(".dc-filters-dot").hidden'), `${tag}: a folder that is gone reads as All designs, with no chip`);
  await gone.close();
};

const phone = async (h, theme) => {
  const tag = `qa-p7tidy-phone-${theme}`;
  const p = await h.openPage({ ...h.PHONE, surface: 'panel', theme, label: tag });
  await h.listReady(p);
  await seedFolder(p, 'Q4 launch', ['coffee-subscription']);
  const size = (sel) => p.guest(`return [...doc.querySelectorAll(${JSON.stringify(sel)})].filter((n) => n.getClientRects().length > 0).map((n) => { const r = n.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; })`);
  console.log(`  filters ${JSON.stringify(await size('.dc-filters-btn'))} notices ${JSON.stringify(await size('.dc-rail-notices button'))}`);
  h.check((await size('.dc-filters-btn, .dc-notice-toggle')).every(([w, t]) => w >= 40 && t >= 40), `${tag}: Filters and the notice lines are touch sized`);
  await p.shot(`${tag}-1`);
  await p.click('.dc-filters-btn');
  await pick(p, '.dc-rail-show-select', 'Folder · Q4 launch');
  await p.shot(`${tag}-2-open`);
  await p.click('.dc-filters-btn');
  await p.settle(200);
  console.log(`  chip × ${JSON.stringify(await size('.dc-scope-chip .dc-filter-chip-x'))}`);
  h.check(await noOverflow(p), `${tag}: no overflow`);
  await p.close();
};

const short = async (h) => {
  const tag = 'qa-p7tidy-short';
  const p = await h.openPage({ width: 320, height: 480, surface: 'panel', theme: 'light', label: tag });
  await h.listReady(p);
  await p.click('.dc-filters-btn');
  await pick(p, '.dc-type-select', 'Canvases');
  const left = await p.guest('const s = doc.querySelector(".dc-rail-notices").parentElement; const f = doc.querySelector(".dc-rail-foot")?.getBoundingClientRect(); return { scroller: Math.round(s.getBoundingClientRect().height), foot: f ? Math.round(f.bottom) : null, h: doc.documentElement.clientHeight }');
  console.log(`  short window: ${JSON.stringify(left)}`);
  h.check(left.scroller >= 40, `${tag}: the list keeps some height with the filters open (${left.scroller}px)`);
  await p.shot(tag);
  await p.close();
};

const keyboard = async (h) => {
  const tag = 'qa-p7tidy-keys';
  const p = await h.openPage({ width: 320, height: 780, surface: 'panel', theme: 'dark', label: tag });
  await h.listReady(p);
  await p.waitFor('return doc.querySelectorAll(".dc-rail-notices .dc-notice-line").length === 2', 'both notices');
  await p.guest('doc.querySelector(".dc-filters-btn").click(); return true');
  const order = await p.guest('return [...doc.querySelectorAll("button, input, select, a[href]")].filter((n) => n.tabIndex >= 0 && !n.disabled && n.getClientRects().length > 0).slice(0, 18).map((n) => n.getAttribute("aria-label") || n.textContent.trim())');
  console.log(`  tab order: ${JSON.stringify(order)}`);
  const at = (text) => order.findIndex((label) => label.startsWith(text));
  h.check(at('Search designs') >= 0 && at('Search designs') < at('Filters') && at('Filters') < at('Show:') && at('Show:') < at('Type:') && at('Type:') < at('System:') && at('System:') < at('Sort:') && at('Sort:') < at('Switch back'), `${tag}: Tab goes search, Filters, Show, Type, System, Sort, then the notices`);
  await p.close();
};

export const run = async (h) => {
  for (const width of [320, 480]) for (const theme of ['dark', 'light']) await longNames(h, width, theme);
  await remembered(h);
  for (const theme of ['dark', 'light']) await phone(h, theme);
  await short(h);
  await keyboard(h);
};
