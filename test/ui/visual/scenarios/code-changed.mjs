// Visual scenario for Phase 4 A6 (Code changed): the small hint that a project's code moved since a design system was built.
// A mark beside the name on a Design systems list row (the rail at 320 and 480 px and the page, light and dark); a chip over the plate's corner on a library tile (page); one calm line on the system page
// with Check again; and the quiet cases (a service that can't answer, a system that isn't made from code). The rule that
// matters most is checked in numbers: with the hint on, no row and no tile is taller than with it off, and no system
// name is narrower. `helpers`: openPage, check, checkSoon, listReady, thumbsReady.

const FAKE = 'window.frames[0].__dcFake';
const KEY = 'GET /systems/:id/code-changed';
const SHOP = 'C:\\Users\\you\\work\\shop';
const CHANGED = { status: 200, body: { changed: true, project: SHOP, files: 3 } };
const UNCHANGED = { status: 200, body: { changed: false, project: SHOP, files: 0 } };
const UNANSWERED = { status: 500, body: { error: 'internal', message: 'The project could not be read.' } };

const surfaceName = (surface) => (surface === 'panel' ? 'rail' : 'page');
const noOverflow = (p) => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
const text = (p, selector) => p.guest(`return (doc.querySelector(${JSON.stringify(selector)})?.textContent ?? '').replace(/\\s+/g, ' ').trim()`);
const count = (p, selector) => p.guest(`return doc.querySelectorAll(${JSON.stringify(selector)}).length`);
const toastTexts = (p) => p.host('JSON.stringify(window.__host.toasts.map((t) => t.message))');
const row = (id) => `.dc-sys[data-id="${id}"]`;

const openList = async (p, surface) => {
  if (surface === 'panel') await p.click('.dc-rail-head .dc-iconbtn[aria-label="Design systems"]');
  else await p.click('.dc-library-bar .oc-sdk-btn', { text: 'Design systems' });
};

/** Two more Ready systems made from code, so a row with no badge and a row with one are on screen. */
const seedMore = (p) =>
  p.host(`(() => {
    const book = ${FAKE}.systems;
    const harbor = book.current().find((s) => s.id === 'harbor');
    const made = (id, name, over) => ({ ...harbor, id, name, changesToReview: false, pinnedFor: [], usedBy: 1, depth: null, swatches: ['#0f766e', '#134e4a', '#f59e0b'], updated: new Date(Date.now() - 4 * 86400000).toISOString(), sources: { code: { directory: 'C:\\\\Users\\\\you\\\\work\\\\' + id, lastScan: new Date().toISOString(), partial: false }, brand: 0, description: false }, ...over });
    book.seed([...book.current(), made('orchard', 'Orchard', {}), made('meadow', 'Meadow', { isDefault: true })]);
  })()`);

const listUp = async (h, p, surface, tag) => {
  await openList(p, surface);
  await h.checkSoon(() => p.guest('return doc.querySelectorAll(".dc-sys[data-id]").length >= 7'), `${tag}: the list shows the seven systems`);
  await p.settle(350);
};

/** Each row's height and its name's width, for the "no taller, no narrower" comparison. */
const rowSizes = (p) => p.guest('return JSON.stringify(Object.fromEntries([...doc.querySelectorAll(".dc-sys[data-id]")].map((n) => [n.dataset.id, [n.offsetHeight, n.querySelector(".dc-sys-title").clientWidth]])))').then(JSON.parse);
const tileSizes = (p) => p.guest('return JSON.stringify(Object.fromEntries([...doc.querySelectorAll(".dc-sys-tile")].map((n) => [n.dataset.systemId, [n.offsetHeight, n.querySelector(".dc-card-title").clientWidth]])))').then(JSON.parse);

const notWorse = (before, after) => Object.keys(before).filter((id) => after[id] === undefined || after[id][0] > before[id][0] || after[id][1] < before[id][1] - 0.5);

// ---------------------------------------------------------------- the list's rows

const rowsFlow = async (h, surface, width, theme) => {
  const tag = `code-changed-list-${surfaceName(surface)}-${width}-${theme}`;
  const height = surface === 'panel' ? 820 : 900;
  console.log(tag);

  // The same list with the hint off: what the rows measure today.
  let p = await h.openPage({ width, height, surface, theme, label: `${tag}-off`, routes: { [KEY]: UNCHANGED } });
  await h.listReady(p);
  await seedMore(p);
  await listUp(h, p, surface, `${tag} (off)`);
  const off = await rowSizes(p);
  h.check((await count(p, '[data-code-changed]')) === 0, `${tag}: with "no change" answered, no row carries the mark`);
  await p.close();

  p = await h.openPage({ width, height, surface, theme, label: tag, routes: { [KEY]: CHANGED } });
  await h.listReady(p);
  await seedMore(p);
  await listUp(h, p, surface, tag);
  await h.checkSoon(() => p.guest('return doc.querySelectorAll("[data-code-changed]").length >= 4'), `${tag}: the marks arrive after the list is drawn`);
  await p.settle(250);

  const marked = await p.guest('return [...doc.querySelectorAll(".dc-sys[data-id]")].filter((n) => n.querySelector("[data-code-changed]")).map((n) => n.dataset.id).sort().join(",")');
  h.check(marked === 'juniper,meadow,orchard,tidepool', `${tag}: the four ready systems made from code carry the mark (${marked})`);
  h.check(await p.guest(`const m = doc.querySelector('${row('orchard')} .dc-sys-name [data-code-changed]'); return !!m && m.title === 'The project’s code changed since this system was built. Open it to check.' && m.getAttribute('aria-label') === 'Code changed' && !!m.querySelector('svg')`), `${tag}: it sits beside the name, with a glyph, the sentence as its tooltip and Code changed as its spoken name`);
  h.check((await text(p, `${row('tidepool')} .dc-sys-more`)).startsWith('+1') && !(await text(p, `${row('tidepool')} .dc-sys-line`)).includes('Code changed'), `${tag}: the badge line is untouched (Tidepool still folds to +1)`);
  h.check((await count(p, `${row('harbor')} [data-code-changed], ${row('field-notes')} [data-code-changed], ${row('acme')} [data-code-changed]`)) === 0, `${tag}: a system with no code source, and a draft, show nothing`);
  h.check((await p.guest(`return doc.querySelector('${row('orchard')} .dc-sys-main').getAttribute('aria-label')`)).endsWith('Code changed.'), `${tag}: the row's accessible name says it too`);
  h.check((await count(p, '[data-code-changed] .oc-sdk-btn, [data-code-changed] button')) === 0, `${tag}: it is a mark, not a control: nothing to tap, nothing to tab to`);
  h.check(await noOverflow(p), `${tag}: no horizontal overflow`);

  const on = await rowSizes(p);
  const worse = notWorse(off, on);
  h.check(worse.length === 0, `${tag}: no row is taller, no name narrower, than with the hint off${worse.length ? ` (${worse.map((id) => `${id} ${off[id]} to ${on[id]}`).join('; ')})` : ''}`);
  h.check((await p.routeHits(KEY)) === 4, `${tag}: the service was asked once for each of the four eligible systems (${await p.routeHits(KEY)})`);
  await p.shot(`${tag}-1-list`);

  // Leaving and coming back does not ask again: the answers are kept for the page load.
  await p.click(`${row('orchard')} .dc-sys-main`);
  await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-syspg[data-state=\\"ready\\"]")'), `${tag}: Orchard opens`);
  if (surface === 'panel') await p.click('.dc-syspg-head .dc-iconbtn[aria-label="Back to design systems"]');
  else await p.click('.dc-syspg-top .oc-sdk-btn', { text: 'Design systems' });
  await h.checkSoon(() => p.guest('return doc.querySelectorAll(".dc-sys[data-id]").length >= 7 && doc.querySelectorAll("[data-code-changed]").length >= 2'), `${tag}: back at the list, the marks are there at once`);
  h.check((await p.routeHits(KEY)) === 4, `${tag}: opening a system and coming back asked nothing more (${await p.routeHits(KEY)})`);
  await p.close();
};

// ---------------------------------------------------------------- the library's tiles

const tilesFlow = async (h, theme) => {
  const tag = `code-changed-tiles-page-1400-${theme}`;
  console.log(tag);
  const open = async (label, answer) => {
    const p = await h.openPage({ width: 1400, height: 900, surface: 'page', theme, label, storage: { 'library-view:page': 'tiles' }, routes: { [KEY]: answer } });
    await h.listReady(p);
    await h.thumbsReady(p);
    await h.checkSoon(() => p.guest('return doc.querySelectorAll(".dc-sys-tile").length === 5'), `${label}: five system tiles`);
    await p.settle(500);
    return p;
  };
  let p = await open(`${tag}-off`, UNCHANGED);
  const off = await tileSizes(p);
  await p.close();

  p = await open(tag, CHANGED);
  await h.checkSoon(() => p.guest('return doc.querySelectorAll(".dc-sys-tile [data-code-changed]").length === 2'), `${tag}: two tiles carry the chip (Tidepool and Juniper, the ready systems made from code)`);
  const marked = await p.guest('return [...doc.querySelectorAll(".dc-sys-tile")].filter((t) => t.querySelector("[data-code-changed]")).map((t) => t.dataset.systemId).join(",")');
  h.check(marked === 'tidepool,juniper' || marked === 'juniper,tidepool', `${tag}: the chip is on ${marked} only`);
  h.check(await p.guest('const c = doc.querySelector(".dc-sys-tile [data-code-changed]"); return c.textContent.trim() === "Code changed" && c.closest(".dc-card-thumb") !== null && c.title.startsWith("The project’s code changed")'), `${tag}: it sits on the plate's corner and says Code changed, with the sentence as its tooltip`);
  h.check((await p.guest('return doc.querySelector(".dc-sys-tile[data-system-id=\\"tidepool\\"] .dc-card-main").getAttribute("aria-label")')).endsWith('Code changed.'), `${tag}: the tile's accessible name says it too`);
  const on = await tileSizes(p);
  const worse = notWorse(off, on);
  h.check(worse.length === 0, `${tag}: no tile is taller, no name narrower, than with the hint off${worse.length ? ` (${worse.map((id) => `${id} ${off[id]} to ${on[id]}`).join('; ')})` : ''}`);
  h.check(await noOverflow(p), `${tag}: no horizontal overflow`);
  await p.shot(`${tag}-1-tiles`);

  // The chip never covers what the tile does: a click on it opens the system like the rest of the plate.
  await p.click('.dc-sys-tile[data-system-id="juniper"] [data-code-changed]');
  await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-syspg")'), `${tag}: a click on the chip opens the system`);
  await p.close();
};

// ---------------------------------------------------------------- the system page

const pageFlow = async (h, surface, width, theme) => {
  const tag = `code-changed-system-${surfaceName(surface)}-${width}-${theme}`;
  const height = surface === 'panel' ? 900 : 900;
  console.log(tag);
  const p = await h.openPage({ width, height, surface, theme, label: tag, routes: { [KEY]: CHANGED } });
  await h.listReady(p);
  await seedMore(p);
  await listUp(h, p, surface, tag);
  await p.click(`${row('orchard')} .dc-sys-main`);
  await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-syspg[data-state=\\"ready\\"]")'), `${tag}: the system page loads`);
  await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-syspg-codechanged")'), `${tag}: the line shows`);
  await p.settle(500);
  const line = await text(p, '.dc-syspg-codechanged');
  h.check(line === 'shop changed since this system was built.Check again', `${tag}: one calm sentence with one action (${line})`);
  h.check((await count(p, '.dc-syspg-codechanged .oc-sdk-btn')) === 1 && (await count(p, '.dc-syspg-codechanged .oc-sdk-btn[data-emphasis=primary]')) === 0, `${tag}: Check again is the only control and is not the primary action`);
  // The system's cover leads the panel, so the line is the next thing: nothing else above it, Sections right under it, in view without scrolling.
  h.check(await p.guest('const l = doc.querySelector(".dc-syspg-codechanged"); const all = [...l.parentElement.children]; return all.slice(0, all.indexOf(l)).every((n) => n.classList.contains("dc-cover")) && l.nextElementSibling?.classList.contains("dc-syspg-panelhead") === true && l.getBoundingClientRect().bottom <= win.innerHeight'), `${tag}: the line is at the top of the panel, under the cover only, above Sections`);
  h.check(await noOverflow(p), `${tag}: no horizontal overflow`);
  // A touch screen gets a 44 px target for it (the app's own coarse-pointer rule for buttons).
  h.check(await p.guest('doc.documentElement.dataset.dcPointer = "coarse"; const b = doc.querySelector(".dc-syspg-codechanged .oc-sdk-btn"); const ok = b.getBoundingClientRect().height >= 44; delete doc.documentElement.dataset.dcPointer; return ok'), `${tag}: on a coarse pointer Check again is at least 44 px tall`);
  await p.shot(`${tag}-1-line`);
  const hits = await p.routeHits(KEY);
  h.check(hits === 4, `${tag}: the page used the answer the list already had (${hits} requests in all)`);

  // Check again, and the service can't answer: it says so, and the line stays.
  await p.route(KEY, { throws: 'offline' });
  await p.click('.dc-syspg-codechanged .oc-sdk-btn', { text: 'Check again' });
  await h.checkSoon(async () => (await toastTexts(p)).includes('Couldn’t check the code right now. Try again in a moment.'), `${tag}: a Check again that can't be answered says so`);
  h.check((await count(p, '.dc-syspg-codechanged')) === 1, `${tag}: the hint stays while the answer is unknown`);

  // Check again, and nothing changed: the line goes and a toast says why.
  await p.route(KEY, UNCHANGED);
  await p.click('.dc-syspg-codechanged .oc-sdk-btn', { text: 'Check again' });
  await h.checkSoon(async () => (await count(p, '.dc-syspg-codechanged')) === 0, `${tag}: Check again with no change removes the line`);
  await h.checkSoon(async () => (await toastTexts(p)).includes('The code hasn’t changed since this system was built.'), `${tag}: and says the code hasn't changed`);
  await p.shot(`${tag}-2-cleared`);

  // The list follows the newest answer.
  if (surface === 'panel') await p.click('.dc-syspg-head .dc-iconbtn[aria-label="Back to design systems"]');
  else await p.click('.dc-syspg-top .oc-sdk-btn', { text: 'Design systems' });
  await h.checkSoon(() => p.guest('return doc.querySelectorAll(".dc-sys[data-id]").length >= 7'), `${tag}: back at the list`);
  await h.checkSoon(async () => (await count(p, `${row('orchard')} [data-code-changed]`)) === 0 && (await count(p, `${row('meadow')} [data-code-changed]`)) === 1, `${tag}: Orchard's mark is gone with the answer; Meadow's stays`);

  // A system that isn't made from code has no line and costs no request.
  const before = await p.routeHits(KEY);
  await p.click(`${row('harbor')} .dc-sys-main`);
  await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-syspg[data-state=\\"ready\\"]")'), `${tag}: Harbor opens`);
  await p.settle(400);
  h.check((await count(p, '.dc-syspg-codechanged')) === 0 && (await p.routeHits(KEY)) === before, `${tag}: Harbor (brand files and a description) shows no line and asked nothing`);
  await p.close();
};

// ---------------------------------------------------------------- when it can't be known

const quietFlow = async (h, surface, width, theme) => {
  const tag = `code-changed-quiet-${surfaceName(surface)}-${width}-${theme}`;
  console.log(tag);
  const p = await h.openPage({ width, height: surface === 'panel' ? 820 : 900, surface, theme, label: tag, routes: { [KEY]: UNANSWERED } });
  await h.listReady(p);
  await seedMore(p);
  await listUp(h, p, surface, tag);
  await p.settle(500);
  h.check((await count(p, '[data-code-changed]')) === 0 && (await text(p, `${row('tidepool')} .dc-sys-more`)).startsWith('+1'), `${tag}: when the service can't answer, no row changes (Tidepool still folds to +1)`);
  h.check(JSON.parse(await toastTexts(p)).length === 0, `${tag}: and nothing is said about it`);
  h.check((await p.routeHits(KEY)) === 4, `${tag}: a failed answer is not asked again on the next render (${await p.routeHits(KEY)})`);
  await p.click(`${row('orchard')} .dc-sys-main`);
  await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-syspg[data-state=\\"ready\\"]")'), `${tag}: the system page still opens`);
  await p.settle(400);
  h.check((await count(p, '.dc-syspg-codechanged')) === 0 && JSON.parse(await toastTexts(p)).length === 0, `${tag}: with no answer there is no line and no message`);
  await p.close();
};

export const run = async (h) => {
  for (const theme of ['dark', 'light']) {
    for (const width of [320, 480]) {
      await rowsFlow(h, 'panel', width, theme);
    }
    await rowsFlow(h, 'page', 1400, theme);
    await tilesFlow(h, theme);
  }
  await pageFlow(h, 'panel', 320, 'dark');
  await pageFlow(h, 'panel', 480, 'light');
  await pageFlow(h, 'page', 1400, 'dark');
  await pageFlow(h, 'page', 1400, 'light');
  await quietFlow(h, 'panel', 320, 'light');
  await quietFlow(h, 'page', 1400, 'dark');
};
