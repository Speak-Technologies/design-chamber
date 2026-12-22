// Visual scenario for Phase 4 V1 (library types): the "Make something new" tile row (one roving-tabindex group,
// arrows and Home/End, Hide and Show remembered under library-make-row:page), the Type select that replaced the
// kind tabs (list-type:page, read once from the old list-tab:page, a remembered type this build lacks falling back
// to All types), the count line, Other with the calm unknown-type card, Sort Opened, the List view's Type column,
// Something else in the New dialog (a chip with anyType and no kind), the first-run tiles, the rail's Type select
// and unknown rows at 320 and 480, and the phone's 44 px tiles. Light and dark.

const FAKE = 'window.frames[0].__dcFake';
const ROOT = 'C:\\Users\\you\\Documents\\Designs';

const noOverflow = (p) => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
const storageGet = (p, key) => p.host(`JSON.stringify(window.__host.storageGet(${JSON.stringify(key)}) ?? null)`);
const reload = async (p) => {
  await p.host('document.getElementById("g").contentWindow.location.reload()');
  await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount again');
  await p.settle(500);
};
const pickOption = async (p, select, text) => {
  await p.click(`${select} button`);
  await p.waitFor('return !!doc.querySelector(".oc-sdk-popup [role=option]")', 'the select options');
  await p.click('.oc-sdk-popup [role=option]', { text });
  await p.settle(250);
};
const countLine = (p) => p.guest('return doc.querySelector(".dc-page-count")?.textContent?.trim() ?? null');
const typeLabel = (p) => p.guest('return doc.querySelector(".dc-type-select button")?.getAttribute("aria-label") ?? null');
const itemCount = (p) => p.guest('return doc.querySelectorAll(".dc-row[data-slug], .dc-card[data-slug]").length');
const focusedTile = (p) => p.guest('const a = doc.activeElement; return a?.classList.contains("dc-make-tile") ? a.querySelector(".dc-make-name")?.textContent : null');

const UPDATED = '2026-10-29T10:00:00.000Z';
const addOthers = async (p) => {
  await p.host(`${FAKE}.artifacts.add(${JSON.stringify({ type: 'unknown', slug: 'q4-storyboard', declared: 'storyboard', title: 'Q4 storyboard', reason: 'newer', updated: UPDATED })})`);
  await p.host(`${FAKE}.artifacts.add(${JSON.stringify({ type: 'unknown', slug: 'broken-folder', declared: null, title: null, reason: 'unreadable', updated: '2026-10-02T10:00:00.000Z' })})`);
  await p.settle(500);
};

const pageWalk = async (h, theme) => {
  const tag = `page-1400-${theme}`;
  const p = await h.openPage({ width: 1400, height: 900, surface: 'page', theme, label: tag, storage: { 'library-view:page': 'tiles' } });
  await h.listReady(p);

  // The tile row: seven tiles in library order, one tab stop, arrows and Home/End move along it.
  h.check(
    await p.guest('return JSON.stringify([...doc.querySelectorAll(".dc-make-tile .dc-make-name")].map((n) => n.textContent)) === JSON.stringify(["Canvas", "Page", "Design system", "Data", "Whiteboard", "Blank whiteboard", "Something else"])'),
    `${tag}: the tile row lists Canvas, Page, Design system, Data, Whiteboard, Blank whiteboard, then Something else`,
  );
  h.check(await p.guest('return [...doc.querySelectorAll(".dc-make-tile")].filter((t) => t.tabIndex === 0).length === 1 && doc.querySelector(".dc-make-tiles")?.getAttribute("role") === "toolbar"'), `${tag}: the tiles are one roving-tabindex toolbar`);
  h.check(await p.guest('return [...doc.querySelectorAll(".dc-make-tile")].every((t) => (t.getAttribute("aria-label") || "").length > 10)'), `${tag}: every tile has a full accessible name`);
  await p.guest('doc.querySelector(".dc-make-tile[tabindex=\\"0\\"]").focus(); return true');
  await p.key('ArrowRight');
  h.check((await focusedTile(p)) === 'Page', `${tag}: ArrowRight moves to Page (${await focusedTile(p)})`);
  await p.key('End');
  h.check((await focusedTile(p)) === 'Something else', `${tag}: End moves to the last tile`);
  await p.key('Home');
  h.check((await focusedTile(p)) === 'Canvas', `${tag}: Home moves to the first tile`);
  h.check(await p.guest('return [...doc.querySelectorAll(".dc-make-tile")].filter((t) => t.tabIndex === 0).length === 1 && doc.activeElement.tabIndex === 0'), `${tag}: the focused tile is the one tab stop`);
  await p.guest('doc.activeElement.blur(); return true');

  // The plates: every tile wears a mark at 16 px in a plate, each with a shape (never colour alone).
  h.check(await p.guest('return [...doc.querySelectorAll(".dc-make-tile .dc-type-plate svg")].every((s) => s.getBoundingClientRect().width >= 16)'), `${tag}: tile marks draw at 16 px or more`);
  h.check(await p.guest('return [...doc.querySelectorAll(".dc-card[data-slug] .dc-card-thumb > .dc-type-plate")].length >= 6'), `${tag}: every card carries its type plate`);

  // The count line and Other with the unknown-type card.
  h.check((await countLine(p)) === '11 items: 6 designs, 5 systems', `${tag}: the count line (${await countLine(p)})`);
  h.check((await typeLabel(p)) === 'Type: All types', `${tag}: the Type select reads All types (${await typeLabel(p)})`);
  await addOthers(p);
  await h.checkSoon(async () => (await countLine(p)) === '13 items: 6 designs, 5 systems, 2 other', `${tag}: two other items join the count (${await countLine(p)})`);
  await p.click('.dc-type-select button');
  await p.waitFor('return !!doc.querySelector(".oc-sdk-popup [role=option]")', 'the type options');
  h.check(
    await p.guest('const o = [...doc.querySelectorAll(".oc-sdk-popup [role=option]")].map((n) => n.textContent.trim()); return o[0].startsWith("All types") && o.some((t) => t.startsWith("Canvases")) && o.some((t) => t.startsWith("Design systems")) && o[o.length - 1].startsWith("Other")'),
    `${tag}: the Type options run All types, each type, then Other`,
  );
  await p.shot(`${tag}-1-type-options`);
  await p.click('.oc-sdk-popup [role=option]', { text: 'Other' });
  await h.checkSoon(async () => (await itemCount(p)) === 2, `${tag}: Other shows the two unknown items`);
  h.check(await p.guest('const c = doc.querySelector(".dc-unknown-card[data-slug=\\"q4-storyboard\\"] .dc-card-main"); return !!c && c.tagName !== "BUTTON" && /Made with a newer Design Chamber\\. Update to open it\\./.test(c.getAttribute("aria-label"))'), `${tag}: the unknown card is not a button and says how to open it`);
  h.check(await p.guest('return !doc.querySelector(".dc-unknown-card .oc-sdk-alert, .dc-unknown-card [data-tone=error]")'), `${tag}: the unknown card is calm, not an error`);
  h.check((await storageGet(p, 'list-type:page')) === '"other"', `${tag}: the type is written to list-type:page`);
  await p.shot(`${tag}-2-other`);

  // A type filter marks its tile; the old key is never written.
  await pickOption(p, '.dc-type-select', 'Canvases');
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-make-tile[aria-current=true] .dc-make-name")?.textContent === "Canvas"'), `${tag}: the Canvas tile is current while the library shows canvases`);
  h.check((await storageGet(p, 'list-tab:page')) === 'null', `${tag}: the old list-tab key is not written`);
  await p.shot(`${tag}-3-canvases`);
  await pickOption(p, '.dc-type-select', 'All types');

  // Hide eases the row away and is remembered; Show brings it back.
  await p.click('.dc-make-toggle');
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-make")?.dataset.folded === "true" && doc.querySelector(".dc-make-toggle")?.textContent === "Show"'), `${tag}: Hide folds the row`);
  h.check((await storageGet(p, 'library-make-row:page')) === '"hidden"', `${tag}: Hide is written to library-make-row:page`);
  await p.settle(300);
  h.check(await p.guest('return doc.querySelector(".dc-make-clip").getBoundingClientRect().height < 2'), `${tag}: the folded row takes no height`);
  await reload(p);
  await h.listReady(p);
  h.check(await p.guest('return doc.querySelector(".dc-make")?.dataset.folded === "true" && !doc.querySelector(".dc-make")?.dataset.animate'), `${tag}: Hide survives a reload without animating in`);
  await p.click('.dc-make-toggle');
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-make")?.dataset.folded === "false"'), `${tag}: Show unfolds the row`);

  // Sort Opened: never-opened items say so; opening one records it.
  await pickOption(p, '.dc-sort-select', 'Opened');
  await h.checkSoon(() => p.guest('return [...doc.querySelectorAll(".dc-card-time")].some((n) => n.textContent.trim().endsWith("· Not opened yet"))'), `${tag}: Opened says Not opened yet for items never opened`);
  h.check((await storageGet(p, 'list-sort:page')) === '"opened"', `${tag}: Opened is written to list-sort:page`);

  // The List view's Type column.
  await p.click('.dc-view-toggle-btn[aria-label="View as list"]');
  await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-list-head-type") && doc.querySelectorAll(".dc-list-row .dc-row-type .dc-type-plate").length >= 6'), `${tag}: the List view has a Type column with a plate on every row`);
  h.check(await noOverflow(p), `${tag}: no horizontal overflow in List view`);
  await p.shot(`${tag}-4-list-type-column`);
  await pickOption(p, '.dc-sort-select', 'Updated');
  await p.click('.dc-view-toggle-btn[aria-label="View as tiles"]');

  // New ▾ lists Something else after a line.
  await p.click('.dc-library-bar .oc-sdk-btn', { text: 'New' });
  await p.waitFor('return !!doc.querySelector(".oc-sdk-popup [role=menuitem], .oc-sdk-menu [role=menuitem]")', 'the New menu');
  h.check(await p.guest('const items = [...doc.querySelectorAll("[role=menuitem]")].map((n) => n.textContent.trim()); return items.length === 7 && items[items.length - 1].startsWith("Something else") && !!doc.querySelector(".oc-sdk-popup .oc-sdk-separator")'), `${tag}: New lists the types, a line, then Something else`);
  h.check(await p.guest('return [...doc.querySelectorAll(".oc-sdk-popup .oc-sdk-option-label")].every((n) => n.scrollWidth <= n.clientWidth + 1)'), `${tag}: no New label is cut off by its hint`);
  await p.shot(`${tag}-5-new-menu`);
  await p.key('Escape');

  // Something else: the dialog asks for words and sends a chip with no kind.
  await p.click('.dc-make-tile', { text: 'Something else' });
  await p.waitFor('return !!doc.querySelector(".dc-sheet textarea")', 'the New dialog');
  h.check(await p.guest('return [...doc.querySelectorAll(".dc-sheet button")].some((b) => b.textContent.trim() === "Ask the agent")'), `${tag}: the dialog's button reads Ask the agent`);
  await p.click('.dc-sheet button', { text: 'Ask the agent' });
  await h.checkSoon(() => p.guest('return /so the agent can pick the type/.test(doc.querySelector(".dc-sheet")?.textContent ?? "")'), `${tag}: an empty brief says what is missing`);
  await p.shot(`${tag}-6-something-else`);
  await p.type('.dc-sheet textarea', 'A whiteboard for the launch retro');
  await p.click('.dc-sheet button', { text: 'Ask the agent' });
  await h.checkSoon(async () => (await p.host(`JSON.stringify(${FAKE}.artifacts.anyTypeChips().map((c) => [c.anyType, c.kind ?? null, c.brief]))`)) === JSON.stringify([[true, null, 'A whiteboard for the launch retro']]), `${tag}: the chip carries anyType, no kind, and the brief`);
  await p.close();
};

const legacyKeys = async (h) => {
  const tag = 'page-1400-dark-legacy';
  const p = await h.openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label: tag, storage: { 'list-tab:page': 'page' } });
  await p.waitFor('return doc.querySelectorAll(".dc-row[data-slug], .dc-card[data-slug]").length >= 1', 'the library to list');
  await p.settle(400);
  h.check((await typeLabel(p)) === 'Type: Pages', `${tag}: the old Pages tab reads back as the Pages type (${await typeLabel(p)})`);
  await p.close();
  const tag2 = 'page-1400-dark-unshipped';
  const q = await h.openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label: tag2, storage: { 'list-type:page': 'storyboard', 'list-tab:page': 'page' } });
  await h.listReady(q);
  h.check((await typeLabel(q)) === 'Type: All types', `${tag2}: a remembered type this build lacks falls back to All types (${await typeLabel(q)})`);
  await q.close();
};

const firstRun = async (h, theme) => {
  const tag = `page-1400-${theme}-first-run`;
  const p = await h.openPage({ width: 1400, height: 900, surface: 'page', theme, label: tag, routes: { 'GET /systems': { status: 200, body: { systems: [], total: 0, max: 50 } }, 'GET /designs': { status: 200, body: { root: ROOT, designs: [], loose: { files: [], total: 0 }, projectFolders: [] } } } });
  await p.waitFor('return !!doc.querySelector(".oc-sdk-empty-title")', 'the first-run state');
  await p.settle(400);
  h.check(await p.guest('return doc.querySelector(".oc-sdk-empty-title")?.textContent?.trim() === "Nothing here yet"'), `${tag}: the first-run title`);
  h.check(await p.guest('return doc.querySelectorAll(".dc-empty-first-run .dc-make-tile").length === 7 && !doc.querySelector(".dc-empty-first-run .dc-make-toggle")'), `${tag}: the empty state offers the seven tiles, which can't be hidden`);
  h.check(await p.guest('const row = [...doc.querySelectorAll(".dc-make")].find((m) => !m.closest(".dc-empty-first-run")); return !row || row.hidden'), `${tag}: the row above the toolbar steps aside`);
  await p.shot(`${tag}`);
  await p.close();
};

const railWalk = async (h, width, theme) => {
  const tag = `rail-${width}-${theme}`;
  const p = await h.openPage({ width, height: 780, surface: 'panel', theme, label: tag });
  await h.listReady(p);
  await addOthers(p);
  await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-unknown-row[data-slug=\\"q4-storyboard\\"]")'), `${tag}: the unknown item lists on the rail`);
  h.check(await p.guest('return !doc.querySelector(".dc-row[data-kind=system]")'), `${tag}: the rail lists no systems`);
  h.check(await p.guest('return [...doc.querySelectorAll(".dc-rows .dc-row[data-slug] .dc-row-title > .dc-type-plate")].length >= 6'), `${tag}: every rail row carries its plate`);
  h.check(await noOverflow(p), `${tag}: no horizontal overflow`);
  await p.shot(`${tag}-1-list`);
  if ((await p.guest('return doc.querySelector(".dc-filters-btn")?.getAttribute("aria-expanded")')) !== 'true') await p.click('.dc-filters-btn');
  await p.waitFor('return !!doc.querySelector(".dc-type-select button")', 'the Type select in Filters');
  await pickOption(p, '.dc-type-select', 'Other');
  await h.checkSoon(async () => (await itemCount(p)) === 2, `${tag}: Other shows the two unknown items`);
  h.check((await storageGet(p, 'list-type:panel')) === '"other"', `${tag}: the type is written to list-type:panel`);
  h.check(await noOverflow(p), `${tag}: no horizontal overflow with Filters open`);
  // The sentence carries the way out, so it is shown whole: it may wrap to two lines but is never cut by an ellipsis.
  h.check(
    await p.guest('const lines = [...doc.querySelectorAll(".dc-unknown-row .dc-row-meta.dc-unknown-line")]; return lines.length === 2 && lines.every((n) => n.scrollHeight <= n.clientHeight + 1 && n.scrollWidth <= n.clientWidth + 1)'),
    `${tag}: the unknown rows' sentences are not clipped`,
  );
  await p.shot(`${tag}-2-other`);
  await p.close();
};

const phone = async (h, theme) => {
  const tag = `phone-390-${theme}`;
  const p = await h.openPage({ ...h.PHONE, surface: 'page', theme, label: tag, storage: { 'library-view:page': 'tiles' } });
  await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app');
  await p.settle(800);
  const tiles = await p.guest('return doc.querySelectorAll(".dc-make-tile").length');
  if (tiles > 0) {
    h.check(await p.guest('return [...doc.querySelectorAll(".dc-make-tile")].every((t) => t.getBoundingClientRect().height >= 44)'), `${tag}: every tile is at least 44 px tall`);
  }
  h.check(await noOverflow(p), `${tag}: no horizontal overflow`);
  await p.shot(`${tag}`);
  await p.close();
};

export const run = async (h) => {
  for (const theme of ['dark', 'light']) await pageWalk(h, theme);
  await legacyKeys(h);
  for (const theme of ['dark', 'light']) await firstRun(h, theme);
  for (const width of [320, 480]) for (const theme of ['dark', 'light']) await railWalk(h, width, theme);
  for (const theme of ['dark', 'light']) await phone(h, theme);
  for (const theme of ['dark', 'light']) for (const [surface, width] of [['page', 1400], ['panel', 320]]) await pictures(h, surface, width, theme);
};

/** A whiteboard's own picture in the library: edge to edge on a card, with no dark line round it. */
const pictures = async (h, surface, width, theme) => {
  const tag = `${surface === 'page' ? 'page' : 'rail'}-${width}-${theme}-library-pictures`;
  console.log(tag);
  const p = await h.openPage({ width, height: 900, surface, theme, label: tag, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' } });
  await p.host(`${FAKE}.whiteboards.seed(); true`);
  await p.waitFor('return !!doc.querySelector("[data-slug=\\"sprint-retro\\"] [data-picture=ready]")', 'the whiteboard picture');
  await p.settle(300);
  const line = await p.guest('const s = win.getComputedStyle(doc.querySelector("[data-slug=\\"sprint-retro\\"] [data-picture=ready]")); return [s.borderLeftWidth, s.borderTopWidth].map(parseFloat)');
  h.check(line.every((px) => px <= (surface === 'page' ? 0 : 1)), `${tag}: no heavy line round the picture (${line})`);
  await p.guest('doc.querySelector("[data-slug=\\"sprint-retro\\"]").scrollIntoView({ block: "center" }); return true');
  await p.shot(tag);
  await p.close();
};
