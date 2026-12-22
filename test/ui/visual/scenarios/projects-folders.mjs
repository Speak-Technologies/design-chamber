// Visual scenario for Phase 2.5 G1 (projects and folders in the designs list): the page library's sidebar (projects,
// No project, folders, drop targets, inline create and rename, delete with Undo), the cards' project line, the rail's
// Show select, the Add to folder dialog, the remembered view and the "folders couldn't load" state. Folders are labels:
// the fake backend never moves a design. `helpers`: openPage, check, checkSoon, listReady, thumbsReady.


/** The Type select's options as { label: count }: on the rail it sits in Filters, opened first and closed again. */
const typeHints = async (p) => {
  const rail = await p.guest('return !!doc.querySelector(".dc-filters-btn")');
  const wasOpen = rail && (await p.guest('return doc.querySelector(".dc-filters-btn")?.getAttribute("aria-expanded") === "true"'));
  if (rail && !wasOpen) {
    await p.click('.dc-filters-btn');
    await p.waitFor('return doc.querySelector(".dc-rail-filter-area")?.hidden === false', 'the Filters area');
  }
  await p.click('.dc-type-select button');
  await p.waitFor('return !!doc.querySelector(".oc-sdk-popup [role=option]")', 'the type options');
  const hints = await p.guest('return JSON.stringify(Object.fromEntries([...doc.querySelectorAll(".oc-sdk-popup [role=option]")].map((n) => [n.querySelector(".oc-sdk-option-label")?.textContent.trim(), n.querySelector(".oc-sdk-option-hint")?.textContent.trim() ?? ""])))');
  await p.key('Escape');
  await p.settle(150);
  if (rail && !wasOpen) await p.click('.dc-filters-btn');
  await p.settle(150);
  return JSON.parse(hints);
};
/** The rail's Show select and folder actions sit in Filters: open the area first. */
const openFilters = async (p) => {
  if ((await p.guest('return doc.querySelector(".dc-filters-btn")?.getAttribute("aria-expanded")')) !== 'true') {
    await p.click('.dc-filters-btn');
    await p.waitFor('return doc.querySelector(".dc-rail-filter-area")?.hidden === false', 'the Filters area');
  }
};
const FAKE = 'window.frames[0].__dcFake';
const SHOP = 'C:\\Users\\you\\work\\shop';
const APP_WORK = 'C:\\Users\\you\\work\\app';
const APP_PERSONAL = 'C:\\Users\\you\\personal\\app';

/** Give the sample designs different projects so the list has something to group. */
const groupSamples = async (h, p, tag) => {
  await p.host(`${FAKE}.setProject('northwind-pricing', ${JSON.stringify(SHOP)})`);
  await p.host(`${FAKE}.setProject('habit-tracker', ${JSON.stringify(SHOP)})`);
  await p.host(`${FAKE}.setProject('onboarding-flow', ${JSON.stringify(APP_WORK)})`);
  await p.host(`${FAKE}.setProject('launch-announcement', ${JSON.stringify(APP_PERSONAL)})`);
  await p.host(`${FAKE}.setProject('invoice-template', null)`);
  await p.host(`${FAKE}.setMissingProjects([${JSON.stringify(APP_PERSONAL)}])`);
  // The page lists its projects in the sidebar; the rail has no list of them until Show opens, so it just waits for the events to land.
  if (await p.guest('return !!doc.querySelector(".dc-side")')) await h.checkSoon(() => p.guest('return doc.querySelectorAll(".dc-side-row[data-scope^=project]").length >= 4'), `${tag}: the sample designs group into projects`);
  else await p.settle(900);
};

const dragCard = (p, slug, folderScope) =>
  p.guest(`
    const dt = new win.DataTransfer();
    const card = doc.querySelector('.dc-card[data-slug="${slug}"]');
    const row = doc.querySelector('.dc-side-row[data-scope="${folderScope}"]');
    if (!card || !row) return false;
    const fire = (target, type) => target.dispatchEvent(new win.DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
    fire(card, 'dragstart');
    fire(row, 'dragenter');
    fire(row, 'dragover');
    const over = row.dataset.drop === 'over';
    fire(row, 'drop');
    fire(card, 'dragend');
    return over;`);

/** Opens the sidebar when it is closed (narrow pages close it after a choice). */
const ensureSidebar = async (p) => {
  if ((await p.guest('return doc.querySelector(".dc-library-body").dataset.sidebar')) === 'closed') {
    await p.click('.dc-library-bar .dc-iconbtn[aria-label="Projects, folders and design systems"]');
    await p.settle(150);
  }
};

const noOverflow = (p) => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
const gridSlugs = (p) => p.guest('return [...doc.querySelectorAll(".dc-card[data-slug], .dc-row[data-slug]")].map((n) => n.dataset.slug).sort()');
const toastTexts = (p) => p.host('JSON.stringify(window.__host.toasts.map((t) => t.message))');

// ---------------------------------------------------------------- the page library

const pageFlow = async (h, width, theme) => {
  const tag = `folders-page-${width}-${theme}`;
  const p = await h.openPage({ width, height: 900, surface: 'page', theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await h.thumbsReady(p);
  await groupSamples(h, p, tag);
  await p.settle(500);

  h.check((await p.guest('return doc.querySelector(".dc-library-body").dataset.sidebar')) === 'open', `${tag}: the sidebar is open at ${width} px`);

  const labels = await p.guest('return [...doc.querySelectorAll(".dc-side-row .dc-side-label")].map((n) => n.textContent)');
  h.check(labels[0] === 'All designs' && labels.includes('shop') && labels.includes('app · work') && labels.includes('app · personal') && labels.includes('No project'), `${tag}: All designs, projects (equal names get their parent), No project (${labels.join(' | ')})`);
  h.check(await p.guest('const r = doc.querySelector(".dc-side-row[data-scope*=personal] .dc-side-main"); return !!r && /Folder not found/.test(r.title) && /folder not found/.test(r.getAttribute("aria-label"))'), `${tag}: a project folder gone from disk still groups, with "Folder not found"`);
  h.check(await p.guest('const r = doc.querySelector(".dc-side-row[data-scope^=project][data-scope*=shop] .dc-side-main"); return r.title.includes("work\\\\shop") || r.title.includes("work/shop")'), `${tag}: the full project path is the tooltip`);
  h.check(await p.guest('return [...doc.querySelectorAll(".dc-side-title")].some((n) => n.textContent === "Folders") && !!doc.querySelector(".dc-side-hint")'), `${tag}: Folders heading with an empty hint before any folder`);
  h.check(await p.guest('return [...doc.querySelectorAll(".dc-card .dc-card-project-name")].some((n) => n.textContent === "ember-oak")'), `${tag}: cards show their project under the title`);
  h.check(await noOverflow(p), `${tag}: no horizontal overflow`);
  await p.shot(`${tag}-1-library`);

  // A project row filters the grid; search, tabs and counts work inside it; the card's project line goes.
  await p.click('.dc-side-main', { text: 'shop' });
  await h.checkSoon(async () => JSON.stringify(await gridSlugs(p)) === '["habit-tracker","northwind-pricing"]', `${tag}: the shop row shows only shop's designs`);
  h.check(await p.guest('return doc.querySelector(".dc-page-count")?.textContent === "shop · 2 designs" && !doc.querySelector(".dc-card-project")'), `${tag}: the count line names the view and the cards drop their project line inside it`);
  const shopHints = await typeHints(p);
  h.check(shopHints['All types'] === '2' && shopHints.Canvases === '1' && shopHints.Pages === '1', `${tag}: type counts follow the project (${JSON.stringify(shopHints)})`);
  h.check(String(await p.host('window.__host.storageGet("list-scope:page")')).startsWith('project:'), `${tag}: the chosen view is remembered (list-scope:page)`);
  await p.type('.dc-search input', 'zzz');
  await h.checkSoon(() => p.guest('return /No designs in shop match .zzz./.test(doc.querySelector(".dc-grid-message")?.textContent ?? "")'), `${tag}: an empty search names the project: No designs in shop match “zzz”.`);
  await p.shot(`${tag}-2-no-matches`);
  await p.type('.dc-search input', '');
  await p.settle(200);

  // New folder, inline: validation next to the field, then the row.
  await p.click('.dc-side-heading .oc-sdk-btn', { text: 'New folder' });
  await p.type('.dc-side-create input', '   ');
  await p.key('Enter', { focus: '.dc-side-create input' });
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-side-create-slot .dc-form-error")?.textContent === "Give the folder a name."'), `${tag}: a blank name is refused inline: Give the folder a name.`);
  await p.type('.dc-side-create input', 'x'.repeat(41));
  await p.key('Enter', { focus: '.dc-side-create input' });
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-side-create-slot .dc-form-error")?.textContent === "Keep the folder name to 40 characters or fewer."'), `${tag}: a 41 character name gets the service's sentence`);
  await p.type('.dc-side-create input', 'Q4 launch');
  await p.key('Enter', { focus: '.dc-side-create input' });
  await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-side-row[data-scope^=folder]") && doc.querySelector(".dc-side-create-slot").hidden'), `${tag}: Enter makes the folder and closes the field`);
  await p.click('.dc-side-heading .oc-sdk-btn', { text: 'New folder' });
  await p.type('.dc-side-create input', 'q4 LAUNCH');
  await p.key('Enter', { focus: '.dc-side-create input' });
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-side-create-slot .dc-form-error")?.textContent === "You already have a folder called Q4 launch."'), `${tag}: a duplicate name (any case) is refused with the folder's name`);
  await p.shot(`${tag}-3-new-folder-error`);
  await p.key('Escape', { focus: '.dc-side-create input' });
  await p.settle(150);
  h.check(await p.guest('return doc.querySelector(".dc-side-create-slot").hidden'), `${tag}: Escape closes the field`);
  await p.click('.dc-side-main', { text: 'All designs' });

  // Drag a card onto the folder, then add the same design to a second folder from its menu (multi-membership).
  const folderScope = await p.guest('return doc.querySelector(".dc-side-row[data-scope^=folder]").dataset.scope');
  const over = await dragCard(p, 'coffee-subscription', folderScope);
  h.check(over === true, `${tag}: a dragged card marks the folder row as the drop target`);
  await h.checkSoon(async () => /Added .Coffee subscription. to Q4 launch/.test(await toastTexts(p)), `${tag}: dropping says what happened`);
  await h.checkSoon(() => p.guest(`return /1$/.test(doc.querySelector('.dc-side-row[data-scope="${folderScope}"] .dc-side-count').textContent)`), `${tag}: the folder counts 1`);
  await dragCard(p, 'coffee-subscription', folderScope);
  await h.checkSoon(async () => /already in Q4 launch/.test(await toastTexts(p)), `${tag}: dropping it again says it is already there (nothing doubled)`);
  h.check((await p.guest(`return doc.querySelector('.dc-side-row[data-scope="${folderScope}"] .dc-side-count').textContent`)) === '1', `${tag}: still 1 after the second drop`);

  await p.click('.dc-side-heading .oc-sdk-btn', { text: 'New folder' });
  await p.type('.dc-side-create input', 'Explorations');
  await p.key('Enter', { focus: '.dc-side-create input' });
  await h.checkSoon(() => p.guest('return doc.querySelectorAll(".dc-side-row[data-scope^=folder]").length === 2'), `${tag}: a second folder`);

  await p.hover('.dc-card[data-slug="northwind-pricing"]');
  await p.click('.dc-card[data-slug="northwind-pricing"] .dc-card-more');
  await p.click('.dc-popup [role="menuitem"]', { text: 'Add to folder' });
  await p.waitFor('return !!doc.querySelector(".dc-sheet[data-variant=dialog] .dc-pick .oc-sdk-check")', 'the Add to folder dialog');
  await p.settle(250);
  h.check(await p.guest('const s = [...doc.querySelectorAll(".dc-pick-section .dc-pick-title")].map((n) => n.textContent); return JSON.stringify(s) === JSON.stringify(["Projects","Folders"])'), `${tag}: the dialog lists Projects then Folders (Phase 2.6)`);
  h.check(await p.guest('const f = [...doc.querySelectorAll(".dc-pick .oc-sdk-check")].filter((n) => n.closest("section").querySelector(".dc-pick-title").textContent === "Folders"); return f.length === 2 && f.every((n) => n.getAttribute("aria-checked") === "false")'), `${tag}: both folders listed, none ticked for this design`);
  h.check(await p.guest('const p = doc.querySelector(".dc-pick .oc-sdk-check[aria-disabled=true]"); return !!p && p.getAttribute("aria-checked") === "true" && /Automatic/.test(p.textContent)'), `${tag}: the design's own project is ticked and locked, and says why`);
  await p.shot(`${tag}-4-add-to-folder`);
  await p.click('.dc-pick .oc-sdk-check', { text: 'Explorations' });
  await h.checkSoon(() => p.guest('return [...doc.querySelectorAll(".dc-pick .oc-sdk-check")].find((n) => n.textContent.includes("Explorations"))?.getAttribute("aria-checked") === "true"'), `${tag}: ticking adds it at once`);
  await p.click('.dc-pick .oc-sdk-check', { text: 'Q4 launch' });
  await h.checkSoon(() => p.guest('const f = [...doc.querySelectorAll(".dc-pick-section")].find((s) => s.querySelector(".dc-pick-title").textContent === "Folders"); return [...f.querySelectorAll(".oc-sdk-check")].every((n) => n.getAttribute("aria-checked") === "true")'), `${tag}: a design can sit in two folders`);
  await p.click('.dc-sheet .oc-sdk-btn', { text: 'Done' });
  await p.settle(150);

  // The folder view, its menu entry, and the empty folder.
  await p.click(`.dc-side-row[data-scope="${folderScope}"] .dc-side-main`);
  await h.checkSoon(async () => JSON.stringify(await gridSlugs(p)) === '["coffee-subscription","northwind-pricing"]', `${tag}: the folder shows its two designs`);
  h.check(await p.guest('return !!doc.querySelector(".dc-side-row[data-selected=true] .dc-side-main[aria-current=true]")'), `${tag}: the selected row is marked for assistive tech, not only by colour`);
  await p.hover('.dc-card[data-slug="northwind-pricing"]');
  await p.click('.dc-card[data-slug="northwind-pricing"] .dc-card-more');
  h.check(await p.guest('return [...doc.querySelectorAll(".dc-popup [role=menuitem]")].some((n) => n.textContent === "Remove from Q4 launch")'), `${tag}: inside a folder the menu offers Remove from Q4 launch`);
  await p.shot(`${tag}-5-folder-menu`);
  await p.click('.dc-popup [role="menuitem"]', { text: 'Remove from Q4 launch' });
  await h.checkSoon(async () => JSON.stringify(await gridSlugs(p)) === '["coffee-subscription"]', `${tag}: removing leaves the design in All designs and out of the folder`);
  h.check(await p.guest('const r = doc.querySelector(".dc-side-row[data-scope^=project][data-scope*=shop] .dc-side-count"); return !!r && r.textContent === "2"'), `${tag}: removing from a folder never changes a project's designs`);

  await p.click('.dc-side-heading .oc-sdk-btn', { text: 'New folder' });
  await p.type('.dc-side-create input', 'Scratch');
  await p.key('Enter', { focus: '.dc-side-create input' });
  await h.checkSoon(() => p.guest('return doc.querySelectorAll(".dc-side-row[data-scope^=folder]").length === 3'), `${tag}: a third, empty folder`);
  await p.click('.dc-side-main', { text: 'Scratch' });
  await h.checkSoon(() => p.guest('return /No designs in Scratch yet/.test(doc.querySelector(".dc-grid-message")?.textContent ?? "") && /Drag designs here, or use Add to folder/.test(doc.querySelector(".dc-grid-message").textContent)'), `${tag}: an empty folder says what to do`);
  await p.shot(`${tag}-6-empty-folder`);

  // Rename inline, then delete with Undo.
  await p.click('.dc-side-row[data-scope^=folder] .dc-iconbtn', { nth: 2 });
  await p.click('.dc-popup [role="menuitem"]', { text: 'Rename' });
  await p.waitFor('return !!doc.querySelector(".dc-side-row-edit input")', 'the rename field');
  await p.type('.dc-side-row-edit input', 'Ideas');
  await p.key('Enter', { focus: '.dc-side-row-edit input' });
  await h.checkSoon(() => p.guest('return [...doc.querySelectorAll(".dc-side-label")].some((n) => n.textContent === "Ideas") && !doc.querySelector(".dc-side-row-edit")'), `${tag}: renaming inline keeps the folder`);
  h.check(await p.guest('return doc.querySelector(".dc-page-count")?.textContent === "Ideas · 0 designs"'), `${tag}: the open view follows the new name`);
  await p.click('.dc-side-row[data-selected=true] .dc-iconbtn');
  await p.click('.dc-popup [role="menuitem"]', { text: 'Delete folder' });
  await p.waitFor('return !!doc.querySelector(".dc-sheet[data-variant=dialog]")', 'the delete confirm (Phase 2.6)');
  h.check(await p.guest('const s = doc.querySelector(".dc-sheet"); return /Delete Ideas\\?/.test(s.querySelector(".dc-sheet-title").textContent) && /is empty\\. Deleting it changes nothing\\./.test(s.textContent)'), `${tag}: the confirm names the folder and says it is empty`);
  await p.shot(`${tag}-6b-delete-confirm`);
  await p.click('.dc-sheet .oc-sdk-btn', { text: 'Delete folder' });
  await p.waitFor('return !!doc.querySelector(".dc-undo-notice .oc-sdk-banner")', 'the Undo notice');
  await p.settle(250);
  h.check(!(await p.guest('return !!doc.querySelector(".dc-sheet[data-variant=dialog]")')), `${tag}: the confirm closes once the folder is gone`);
  h.check(await p.guest('const n = doc.querySelector(".dc-undo-notice"); return /Deleted Ideas\\./.test(n.textContent) && /It was empty/.test(n.textContent) && /Undo/.test(n.textContent) && n.getAttribute("aria-live") === "polite"'), `${tag}: the notice says what was deleted and offers Undo (live region)`);
  h.check(await p.guest('return doc.querySelector(".dc-side-row[data-selected=true] .dc-side-label")?.textContent === "All designs"'), `${tag}: the view falls back to All designs`);
  await p.shot(`${tag}-7-deleted-undo`);
  await p.click('.dc-undo-notice .oc-sdk-btn', { text: 'Undo' });
  await h.checkSoon(() => p.guest('return [...doc.querySelectorAll(".dc-side-label")].some((n) => n.textContent === "Ideas") && !doc.querySelector(".dc-undo-notice .oc-sdk-banner")'), `${tag}: Undo brings the folder back`);

  // A folder with designs: the confirm names what stays, the notice counts them and every design stays listed. (Undo returned the view to Ideas; go back to All designs.)
  await p.click('.dc-side-main', { text: 'All designs' });
  await p.click(`.dc-side-row[data-scope="${folderScope}"] .dc-iconbtn`);
  await p.click('.dc-popup [role="menuitem"]', { text: 'Delete folder' });
  await p.waitFor('return !!doc.querySelector(".dc-sheet[data-variant=dialog]")', 'the delete confirm');
  h.check(await p.guest('return /1 design is in Q4 launch\\. 1 of them is in no other folder; it stays in All designs\\./.test(doc.querySelector(".dc-sheet").textContent) && /Deleting a folder never deletes designs\\./.test(doc.querySelector(".dc-sheet").textContent)'), `${tag}: the confirm names the one design that loses its last folder, with the promise`);
  await p.click('.dc-sheet .oc-sdk-btn', { text: 'Delete folder' });
  await p.waitFor('return !!doc.querySelector(".dc-undo-notice .oc-sdk-banner")', 'the Undo notice');
  h.check(await p.guest('return /Its design is still in All designs\\./.test(doc.querySelector(".dc-undo-notice").textContent)'), `${tag}: the notice counts the designs that stay`);
  h.check((await p.guest('return doc.querySelectorAll(".dc-card[data-slug]").length')) === 6, `${tag}: every design is still listed`);
  await p.click('.dc-undo-notice .oc-sdk-btn', { text: 'Undo' });
  await h.checkSoon(() => p.guest(`return !!doc.querySelector('.dc-side-row[data-scope="${folderScope}"]')`), `${tag}: Undo restores the folder`);
  await p.settle(300);
  h.check(await noOverflow(p), `${tag}: no horizontal overflow at the end`);
  await p.shot(`${tag}-8-restored`);
  await p.close();
};

// Under 900 px the sidebar starts closed and floats over the grid when opened.
const pageNarrow = async (h) => {
  const tag = 'folders-page-800-light';
  const p = await h.openPage({ width: 800, height: 900, surface: 'page', theme: 'light', label: tag });
  console.log(tag);
  await h.listReady(p);
  await h.thumbsReady(p);
  await groupSamples(h, p, tag);
  await p.settle(400);
  h.check((await p.guest('return doc.querySelector(".dc-library-body").dataset.sidebar')) === 'closed', `${tag}: the sidebar starts closed under 900 px`);
  h.check(await noOverflow(p), `${tag}: no horizontal overflow`);
  await p.shot(`${tag}-1-collapsed`);
  await ensureSidebar(p);
  h.check(await p.guest('const s = doc.querySelector(".dc-side"); return getComputedStyle(s).position === "absolute" && s.getBoundingClientRect().width > 150 && !s.inert'), `${tag}: opened, the sidebar floats over the grid`);
  await p.shot(`${tag}-2-open`);
  await p.click('.dc-side-main', { text: 'shop' });
  await h.checkSoon(async () => JSON.stringify(await gridSlugs(p)) === '["habit-tracker","northwind-pricing"]', `${tag}: choosing a row filters the grid`);
  h.check((await p.guest('return doc.querySelector(".dc-library-body").dataset.sidebar')) === 'closed', `${tag}: and closes the floating sidebar`);
  await ensureSidebar(p);
  await p.key('Escape', { focus: '.dc-side-main' });
  await p.settle(150);
  h.check((await p.guest('return doc.querySelector(".dc-library-body").dataset.sidebar + ":" + (doc.activeElement?.getAttribute("aria-label") ?? "")')) === 'closed:Projects, folders and design systems', `${tag}: Escape closes it and focus returns to the button`);
  await p.shot(`${tag}-3-shop`);
  await p.close();
};

const pageRemembered = async (h) => {
  const tag = 'folders-page-1400-remember';
  const p = await h.openPage({ width: 1400, height: 900, surface: 'page', theme: 'light', label: tag, storage: { 'list-scope:page': 'no-project' } });
  console.log(tag);
  await p.waitFor('return !!doc.querySelector(".dc-side-row")', 'the sidebar');
  await groupSamples(h, p, tag);
  await h.checkSoon(async () => JSON.stringify(await gridSlugs(p)) === '["invoice-template"]', `${tag}: a remembered No project view opens on its designs`);
  await p.close();
  const bad = await h.openPage({ width: 1400, height: 900, surface: 'page', theme: 'light', label: `${tag}-bad`, storage: { 'list-scope:page': 'folder:../../etc' } });
  await h.listReady(bad);
  await bad.settle(400);
  h.check((await gridSlugs(bad)).length === 6 && (await bad.guest('return doc.querySelector(".dc-side-row[data-scope=all]").dataset.selected')) === 'true', `${tag}: an unknown remembered view reads as All designs`);
  await bad.close();
  const gone = await h.openPage({ width: 1400, height: 900, surface: 'page', theme: 'light', label: `${tag}-gone`, storage: { 'list-scope:page': 'folder:f_zzzzzzzzzz' } });
  await h.listReady(gone);
  await gone.settle(500);
  h.check((await gridSlugs(gone)).length === 6, `${tag}: a remembered folder that is gone reads as All designs`);
  await gone.close();
};

const pageFoldersFail = async (h, theme) => {
  const tag = `folders-page-1400-${theme}-fail`;
  const p = await h.openPage({ width: 1400, height: 900, surface: 'page', theme, label: tag, routes: { 'GET /folders': { status: 500, body: { error: 'internal', message: 'The folders list could not be read.' } } } });
  console.log(tag);
  await h.listReady(p);
  await groupSamples(h, p, tag);
  await h.checkSoon(() => p.guest('return /Folders couldn.t load\\. Try again\\./.test(doc.querySelector(".dc-side-note")?.textContent ?? "")'), `${tag}: the sidebar says folders couldn't load and offers Try again`);
  h.check((await gridSlugs(p)).length === 6 && (await p.guest('return doc.querySelectorAll(".dc-side-row[data-scope^=project]").length')) >= 3, `${tag}: designs and projects still list`);
  await p.shot(`${tag}-1-sidebar`);
  await p.clearRoutes();
  await p.click('.dc-side-note .oc-sdk-btn', { text: 'Try again' });
  await h.checkSoon(() => p.guest('return !doc.querySelector(".dc-side-note") && !!doc.querySelector(".dc-side-hint")'), `${tag}: Try again loads them`);
  await p.close();
};

// ---------------------------------------------------------------- the rail

const railFlow = async (h, width, theme, full) => {
  const tag = `folders-rail-${width}-${theme}`;
  const p = await h.openPage({ width, height: 780, surface: 'panel', theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await h.thumbsReady(p);
  await groupSamples(h, p, tag);
  await p.settle(400);

  h.check(await p.guest('const f = doc.querySelector(".dc-rail-filters"); return f.querySelectorAll(".dc-rail-show").length === 1 && !f.querySelector(".dc-tabs")'), `${tag}: one Show select, and the Type lives in Filters (no tab strip)`);
  h.check(await p.guest('return doc.querySelector(".dc-rail-show-select button").getAttribute("aria-label") === "Show: All designs"'), `${tag}: the select is named "Show: All designs"`);
  h.check(await noOverflow(p), `${tag}: no horizontal overflow`);
  await p.shot(`${tag}-1-list`);

  await openFilters(p);
  await p.click('.dc-rail-show-select button');
  await p.waitFor('return !!doc.querySelector(".oc-sdk-popup")', 'the Show options');
  const options = await p.guest('return [...doc.querySelectorAll(".oc-sdk-popup .oc-sdk-option-label")].map((n) => n.textContent)');
  h.check(options[0] === 'All designs' && options.includes('shop') && options.includes('No project'), `${tag}: Show lists All designs, each project, No project (${options.join(' | ')})`);
  await p.shot(`${tag}-2-show-open`);
  await p.click('.oc-sdk-popup .oc-sdk-option', { text: 'shop' });
  await h.checkSoon(async () => JSON.stringify(await gridSlugs(p)) === '["habit-tracker","northwind-pricing"]', `${tag}: choosing a project shows only its designs`);
  h.check(await p.guest('return !doc.querySelector(".dc-row-project")'), `${tag}: inside the project the rows drop their project line`);
  h.check(await p.guest('return /shop/.test(doc.querySelector(".dc-rail-show-select").textContent)'), `${tag}: the select shows the choice`);
  h.check(String(await p.host('window.__host.storageGet("list-scope:panel")')).startsWith('project:'), `${tag}: remembered as list-scope:panel`);
  await p.shot(`${tag}-3-project`);
  await p.click('.dc-rail-show-select button');
  await p.click('.oc-sdk-popup .oc-sdk-option', { text: 'All designs' });
  await h.checkSoon(async () => (await gridSlugs(p)).length === 6, `${tag}: back to All designs`);

  // Add to folder with New folder from a row menu.
  await p.hover('.dc-row[data-slug="coffee-subscription"]');
  await p.click('.dc-row[data-slug="coffee-subscription"] .dc-iconbtn');
  await p.click('.dc-popup [role="menuitem"]', { text: 'Add to folder' });
  await p.waitFor('return !!doc.querySelector(".dc-sheet[data-variant=dialog] .dc-pick-new-field input")', 'the Add to folder dialog with the name field (no folders yet)');
  await p.settle(200);
  h.check(await p.guest('return /No folders yet/.test(doc.querySelector(".dc-pick").textContent)'), `${tag}: with no folders the dialog says so and asks for a name`);
  h.check(await p.guest('return /Automatic/.test(doc.querySelector(".dc-pick").textContent) && !!doc.querySelector(".dc-pick .oc-sdk-check[aria-disabled=true]")'), `${tag}: the project the design was made for is listed, ticked and locked`);
  await p.shot(`${tag}-4-add-first-folder`);
  await p.type('.dc-pick-new-field input', 'a\tb');
  await p.click('.dc-sheet .oc-sdk-btn', { text: 'Create and add' });
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-pick-new-field")?.textContent.includes("line breaks or tabs")'), `${tag}: a tab in the name is refused next to the field`);
  await p.type('.dc-pick-new-field input', 'Q4 launch');
  await p.click('.dc-sheet .oc-sdk-btn', { text: 'Create and add' });
  await h.checkSoon(() => p.guest('const c = [...doc.querySelectorAll(".dc-pick .oc-sdk-check")].find((n) => n.textContent.includes("Q4 launch")); return c?.getAttribute("aria-checked") === "true"'), `${tag}: Create and add makes the folder and ticks it`);
  await h.checkSoon(() => p.guest('return /Added to Q4 launch\\./.test(doc.querySelector(".dc-pick-status")?.textContent ?? "")'), `${tag}: the status line says what happened`);
  await p.shot(`${tag}-5-added`);
  await p.click('.dc-sheet .oc-sdk-btn', { text: 'Done' });
  await p.settle(150);

  await p.click('.dc-rail-show-select button');
  await p.click('.oc-sdk-popup .oc-sdk-option', { text: 'Folder · Q4 launch' });
  await h.checkSoon(async () => JSON.stringify(await gridSlugs(p)) === '["coffee-subscription"]', `${tag}: the folder view lists its design`);
  h.check(await p.guest('return !doc.querySelector(".dc-rail-show .dc-iconbtn").hidden'), `${tag}: a folder view shows Folder actions`);
  await p.shot(`${tag}-6-folder`);
  await p.click('.dc-row[data-slug="coffee-subscription"] .dc-iconbtn');
  h.check(await p.guest('return [...doc.querySelectorAll(".dc-popup [role=menuitem]")].some((n) => n.textContent === "Remove from Q4 launch")'), `${tag}: the row menu offers Remove from Q4 launch`);
  await p.key('Escape');

  await p.click('.dc-rail-show .dc-iconbtn');
  await p.click('.dc-popup [role="menuitem"]', { text: 'Rename folder' });
  await p.waitFor('return !!doc.querySelector(".dc-sheet[data-variant=dialog] input")', 'the rename dialog');
  await p.type('.dc-sheet input', '   ');
  await p.click('.dc-sheet .oc-sdk-btn', { text: 'Save name' });
  await h.checkSoon(() => p.guest('return doc.querySelector(".dc-sheet")?.textContent.includes("Give the folder a name.")'), `${tag}: a blank rename is refused in the dialog`);
  await p.type('.dc-sheet input', 'Q4 push');
  await p.click('.dc-sheet .oc-sdk-btn', { text: 'Save name' });
  await h.checkSoon(() => p.guest('return /Q4 push/.test(doc.querySelector(".dc-rail-show-select").textContent) && !doc.querySelector(".dc-sheet")'), `${tag}: Save name renames it and the select follows`);

  await p.click('.dc-rail-show .dc-iconbtn');
  await p.click('.dc-popup [role="menuitem"]', { text: 'Delete folder' });
  await p.waitFor('return !!doc.querySelector(".dc-sheet[data-variant=dialog]")', 'the delete confirm');
  h.check(await p.guest('return /Delete Q4 push\\?/.test(doc.querySelector(".dc-sheet-title").textContent) && /Deleting a folder never deletes designs\\./.test(doc.querySelector(".dc-sheet").textContent)'), `${tag}: the confirm names the folder and the promise`);
  await p.click('.dc-sheet .oc-sdk-btn', { text: 'Delete folder' });
  await p.waitFor('return !!doc.querySelector(".dc-undo-notice .oc-sdk-banner")', 'the Undo notice');
  await p.settle(250);
  h.check(await p.guest('return /Deleted Q4 push\\./.test(doc.querySelector(".dc-undo-notice").textContent) && /still in All designs/.test(doc.querySelector(".dc-undo-notice").textContent)'), `${tag}: delete says what stays, with Undo`);
  h.check((await gridSlugs(p)).length === 6, `${tag}: back on All designs with every design listed`);
  await p.shot(`${tag}-7-deleted-undo`);
  await p.click('.dc-undo-notice .oc-sdk-btn', { text: 'Undo' });
  await h.checkSoon(() => p.guest('return !doc.querySelector(".dc-undo-notice .oc-sdk-banner")'), `${tag}: Undo clears the notice`);
  await p.click('.dc-rail-show-select button');
  const afterUndo = await p.guest('return [...doc.querySelectorAll(".oc-sdk-popup .oc-sdk-option-label")].map((n) => n.textContent)');
  h.check(afterUndo.includes('Folder · Q4 push'), `${tag}: Undo brought the folder back (${afterUndo.join(' | ')})`);
  await p.key('Escape');
  h.check(await noOverflow(p), `${tag}: no horizontal overflow at the end`);
  await p.close();
  if (!full) return;

  // The remembered view, on a new load.
  const again = await h.openPage({ width, height: 780, surface: 'panel', theme, label: `${tag}-again`, storage: { 'list-scope:panel': 'no-project' } });
  await again.waitFor('return !!doc.querySelector(".dc-rail-show-select")', 'the Show select');
  await groupSamples(h, again, tag);
  await h.checkSoon(async () => JSON.stringify(await gridSlugs(again)) === '["invoice-template"]', `${tag}: the rail opens on the remembered view`);
  await again.close();
};

const railFoldersFail = async (h, width, theme) => {
  const tag = `folders-rail-${width}-${theme}-fail`;
  const p = await h.openPage({ width, height: 780, surface: 'panel', theme, label: tag, routes: { 'GET /folders': { status: 500, body: { error: 'internal', message: 'The folders list could not be read.' } } } });
  console.log(tag);
  await h.listReady(p);
  await groupSamples(h, p, tag);
  await h.checkSoon(() => p.guest('const n = doc.querySelector(".dc-rail-folders-note"); return !n.hidden && /Folders couldn.t load\\. Try again\\./.test(n.textContent)'), `${tag}: the rail says folders couldn't load, with Try again`);
  h.check((await gridSlugs(p)).length === 6, `${tag}: designs still list`);
  await p.shot(`${tag}-1-note`);
  await p.close();
};

// ---------------------------------------------------------------- manual members (QA-L1)

const MYCHAMBA = 'C:\\Users\\you\\work\\mychamba';

/**
 * Designs filed under a project by hand (the registry's `projects`, not the design's own folder) reach the library:
 * a project with only manual members gets its row and Show entry, lists and counts them, and a filed design leaves No project.
 */
const manualFlow = async (h, surface, width, theme) => {
  const tag = `folders-manual-${surface === 'page' ? 'page' : 'rail'}-${width}-${theme}`;
  const p = await h.openPage({ width, height: surface === 'page' ? 900 : 780, surface, theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await h.thumbsReady(p);
  await groupSamples(h, p, tag);
  await p.settle(400);
  const noProjectBefore = surface === 'page' ? await p.guest('return doc.querySelector(".dc-side-row[data-scope=no-project] .dc-side-count")?.textContent ?? ""') : '';
  // Before: invoice-template is made for no project, and nobody filed anything under mychamba.
  if (surface === 'page') h.check(noProjectBefore === '1', `${tag}: No project starts with 1 design (invoice-template)`);
  await p.host(`${FAKE}.folders.seedProject(${JSON.stringify(MYCHAMBA)}, ['invoice-template', 'launch-announcement'])`);
  await p.host(`${FAKE}.folders.changed()`);
  await p.settle(500);

  if (surface === 'page') {
    await h.checkSoon(() => p.guest('return [...doc.querySelectorAll(".dc-side-row .dc-side-label")].some((n) => n.textContent === "mychamba")'), `${tag}: a project with only hand-filed designs gets a sidebar row`);
    h.check(await p.guest('const r = [...doc.querySelectorAll(".dc-side-row")].find((n) => n.querySelector(".dc-side-label")?.textContent === "mychamba"); return r?.querySelector(".dc-side-count")?.textContent === "2"'), `${tag}: it counts both filed designs`);
    h.check(await p.guest('return !doc.querySelector(".dc-side-row[data-scope=no-project]")'), `${tag}: invoice-template left No project, so the row is gone (nothing is made for no project now)`);
    h.check(await p.guest('const r = [...doc.querySelectorAll(".dc-side-row")].find((n) => n.querySelector(".dc-side-label")?.textContent === "app · personal"); return r?.querySelector(".dc-side-count")?.textContent === "1"'), `${tag}: a design made for one project and filed under another counts in both`);
    h.check(await p.guest('const c = doc.querySelector(".dc-card[data-slug=invoice-template] .dc-card-project"); return c?.querySelector(".dc-card-project-name")?.textContent === "mychamba" && c.dataset.filed === "true" && /Filed here by you/.test(c.title)'), `${tag}: the card of a design filed by hand shows that project, tooltip "Filed here by you"`);
    h.check(await p.guest('const c = doc.querySelector(".dc-card[data-slug=launch-announcement] .dc-card-project"); return c?.querySelector(".dc-card-project-name")?.textContent === "app · personal" && c.dataset.filed !== "true" && !/Filed here/.test(c.title)'), `${tag}: a design made for a project keeps that project on its card`);
    await p.click('.dc-side-main', { text: 'mychamba' });
  } else {
    await openFilters(p);
    await p.click('.dc-rail-show-select button');
    await p.waitFor('return !!doc.querySelector(".oc-sdk-popup .oc-sdk-option")', 'the Show options');
    const options = await p.guest('return [...doc.querySelectorAll(".oc-sdk-popup .oc-sdk-option")].map((n) => n.textContent.replace(/\\s+/g, " ").trim())');
    h.check(options.some((t) => /^mychamba\s*2$/.test(t)), `${tag}: Show lists mychamba with its 2 filed designs (${options.join(' | ')})`);
    h.check(!options.some((t) => t.startsWith('No project')), `${tag}: No project is gone from Show`);
    await p.click('.oc-sdk-popup .oc-sdk-option', { text: 'mychamba' });
  }
  await h.checkSoon(async () => JSON.stringify(await gridSlugs(p)) === '["invoice-template","launch-announcement"]', `${tag}: choosing mychamba lists the two filed designs`);
  h.check(await p.guest('return !doc.querySelector(".dc-card-project, .dc-row-project") || [...doc.querySelectorAll(".dc-card-project-name, .dc-row-project-name")].every((n) => n.textContent !== "mychamba")'), `${tag}: inside mychamba its own line goes`);
  h.check((await typeHints(p))['All types'] === '2', `${tag}: the type counts follow the filed designs`);
  await p.shot(`${tag}-1-mychamba`);

  // The menu of a design filed here: Move to folder… and Remove from mychamba. A derived member has neither (launch is made for app · personal).
  const rowOf = (slug) => (surface === 'page' ? `.dc-card[data-slug="${slug}"]` : `.dc-row[data-slug="${slug}"]`);
  await p.hover(rowOf('invoice-template'));
  await p.click(`${rowOf('invoice-template')} ${surface === 'page' ? '.dc-card-more' : '.dc-iconbtn'}`);
  await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem]")', 'the row menu');
  h.check(await p.guest('const m = [...doc.querySelectorAll(".dc-popup [role=menuitem]")].map((n) => n.textContent.trim()); return m.includes("Move to folder…") && m.includes("Remove from mychamba")'), `${tag}: a design filed here offers Move to folder… and Remove from mychamba`);
  await p.shot(`${tag}-2-menu`);
  await p.key('Escape');
  await p.settle(150);

  // Remove from mychamba: it leaves the project and, being made for none, returns to No project.
  await p.hover(rowOf('invoice-template'));
  await p.click(`${rowOf('invoice-template')} ${surface === 'page' ? '.dc-card-more' : '.dc-iconbtn'}`);
  await p.click('.dc-popup [role="menuitem"]', { text: 'Remove from mychamba' });
  await h.checkSoon(async () => JSON.stringify(await gridSlugs(p)) === '["launch-announcement"]', `${tag}: Remove from mychamba takes it out of the project's list`);
  await h.checkSoon(async () => /Removed .*Invoice.* from mychamba\./.test(await toastTexts(p)), `${tag}: it says what happened`);
  if (surface === 'page') await h.checkSoon(() => p.guest('return doc.querySelector(".dc-side-row[data-scope=no-project] .dc-side-count")?.textContent === "1"'), `${tag}: the design is back in No project`);
  await p.close();
};

export const run = async (helpers) => {
  await pageFlow(helpers, 1400, 'light');
  await pageFlow(helpers, 1400, 'dark');
  await pageNarrow(helpers);
  await pageRemembered(helpers);
  await pageFoldersFail(helpers, 'dark');
  for (const [width, theme] of [[320, 'dark'], [480, 'light']]) await railFlow(helpers, width, theme, true);
  for (const [width, theme] of [[320, 'light'], [480, 'dark']]) await railFlow(helpers, width, theme, false);
  await railFoldersFail(helpers, 320, 'light');
  await manualFlow(helpers, 'page', 1400, 'dark');
  await manualFlow(helpers, 'panel', 480, 'light');
};
