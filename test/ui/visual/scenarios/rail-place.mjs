// Visual scenario for "keep your place" and "open from Work Status" in the rail (Phase 1.5 §3.2, §3.8):
// a reload of the frame (what an extension update does) reopens the design that was open, goes back to
// the list when the design is gone or the user had gone back, and an open request wins over the
// remembered design; an open request with intent "comment" starts the design in Edit with Comment pressed.
// The frame reload keeps the host page, so the host's storage survives it, as the real host's does.
// `helpers` is what the other scenarios use: openPage, check, listReady, wallReady, thumbsReady, sleep.

const PLACE = 'place:panel';

export const run = async (helpers) => {
  await reload(helpers);
  await storedStates(helpers);
  await openRequests(helpers);
  await systemReplacesDesign(helpers);
  await laterOpenWins(helpers);
};

const SYSTEM_CHIP = JSON.stringify({ providerId: 'design-chamber', id: 'system:field-notes', title: 'Field notes', url: '', text: 'Write this design system.', data: { system: 'field-notes' } });
/** What `.dc-app` has on screen, by first class: a single name when a single view is in the window. */
const onScreen = (p) => p.guest('return [...doc.querySelector(".dc-app").children].filter((n) => n.getClientRects().length > 0).map((n) => n.classList[0]).join("|")');

const inViewer = (p) => p.guest('return !!doc.querySelector(".dc-toolbar-compact") && doc.querySelector(".dc-list-view")?.hidden === true');
const title = (p) => p.guest('return doc.querySelector(".dc-toolbar-compact .dc-title-text")?.textContent?.trim() ?? null');
const reloadFrame = async (p) => {
  await p.host('document.getElementById("g").contentWindow.location.reload()');
  await p.settle(300);
  await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount again');
};

const reload = async ({ openPage, check, checkSoon, listReady, wallReady }) => {
  const tag = 'rail-place-reload-360-dark';
  const p = await openPage({ width: 360, height: 700, surface: 'panel', theme: 'dark', label: tag });
  console.log(tag);
  await listReady(p);
  check(!(await inViewer(p)), `${tag}: it starts on the list when nothing was open`);
  await p.click('.dc-row[data-slug="northwind-pricing"] .dc-row-main');
  await wallReady(p, 1);
  await checkSoon(async () => (await p.host('JSON.stringify(window.__host.storageGet("place:panel"))')) === '{"slug":"northwind-pricing"}', `${tag}: opening a design remembers it`);

  await reloadFrame(p);
  await p.waitFor('return !!doc.querySelector(".dc-toolbar-compact .dc-title-text")', 'the design to reopen');
  check((await title(p)) !== null && (await inViewer(p)), `${tag}: a reload reopens the design that was open (${await title(p)})`);

  await p.click('.dc-toolbar-compact .dc-iconbtn[aria-label="Back to designs"]');
  await checkSoon(async () => (await p.host('window.__host.storageGet("place:panel")')) === null, `${tag}: going back to the list forgets it`);
  await reloadFrame(p);
  await listReady(p);
  check(!(await inViewer(p)), `${tag}: a reload after going back stays on the list`);
  await p.close();
};

const storedStates = async ({ openPage, check, listReady, wallReady }) => {
  const gone = 'rail-place-gone-320-light';
  const p = await openPage({ width: 320, height: 700, surface: 'panel', theme: 'light', label: gone, storage: { [PLACE]: { slug: 'long-gone-design' } } });
  console.log(gone);
  await listReady(p);
  await p.settle(500);
  check(!(await inViewer(p)), `${gone}: a design that is gone leaves you on the list`);
  check(await p.guest('return !doc.querySelector("[role=alert]") && !doc.body.textContent.includes("gone")'), `${gone}: and says nothing`);
  check((await p.host('window.__host.toasts.length')) === 0, `${gone}: no toast`);
  check((await p.host('window.__host.storageGet("place:panel")')) === null, `${gone}: the stale place is forgotten`);
  await p.close();

  const here = 'rail-place-restore-480-dark';
  const q = await openPage({ width: 480, height: 700, surface: 'panel', theme: 'dark', label: here, storage: { [PLACE]: { slug: 'coffee-subscription' } } });
  console.log(here);
  await q.waitFor('return !!doc.querySelector(".dc-toolbar-compact .dc-title-text")', 'the remembered design to open');
  await wallReady(q, 2);
  check((await inViewer(q)) && (await title(q)) === 'Coffee subscription', `${here}: the remembered canvas opens on start (${await title(q)})`);
  await q.close();
};

const openRequests = async ({ openPage, check, checkSoon, wallReady }) => {
  const request = (slug, intent) => ({ 'DELETE /open-request': { status: 200, body: { request: { slug, intent, created: new Date().toISOString() } } } });

  const tag = 'rail-place-request-360-dark';
  const p = await openPage({ width: 360, height: 700, surface: 'panel', theme: 'dark', label: tag, storage: { [PLACE]: { slug: 'coffee-subscription' } }, routes: request('northwind-pricing', 'comment') });
  console.log(tag);
  await p.waitFor('return !!doc.querySelector(".dc-toolbar-compact .dc-title-text")', 'a design to open');
  await wallReady(p, 1);
  await p.settle(500);
  check((await title(p)) === 'Northwind pricing page', `${tag}: an open request wins over the remembered design (${await title(p)})`);
  check(await p.guest('return [...doc.querySelectorAll(".dc-toolbar-compact [aria-pressed=true]")].some((n) => (n.textContent || "").includes("Comment"))'), `${tag}: intent "comment" opens a page with Comment pressed`);
  await p.shot(tag);
  await checkSoon(async () => (await p.host('JSON.stringify(window.__host.storageGet("place:panel"))')) === '{"slug":"northwind-pricing"}', `${tag}: the requested design is the one remembered`);
  await p.close();

  const view = 'rail-place-request-view-360-dark';
  const v = await openPage({ width: 360, height: 700, surface: 'panel', theme: 'dark', label: view, routes: request('northwind-pricing', 'view') });
  console.log(view);
  await v.waitFor('return !!doc.querySelector(".dc-toolbar-compact .dc-title-text")', 'a design to open');
  await wallReady(v, 1);
  check(await v.guest('return ![...doc.querySelectorAll(".dc-toolbar-compact [aria-pressed=true]")].some((n) => (n.textContent || "").includes("Comment"))'), `${view}: intent "view" keeps a page in Play`);
  await v.close();

  // A design system asked for before the list loads: the remembered design must not replace its page.
  const system = 'rail-place-request-system-360-dark';
  const s = await openPage({
    width: 360,
    height: 700,
    surface: 'panel',
    theme: 'dark',
    label: system,
    storage: { [PLACE]: { slug: 'coffee-subscription' } },
    routes: { 'DELETE /open-request': { status: 200, body: { request: { system: 'field-notes', target: 'page', created: new Date().toISOString() } } } },
  });
  console.log(system);
  await s.waitFor('return !!doc.querySelector(".dc-syspg")', 'the system page');
  await s.settle(1500);
  check(await s.guest('return !!doc.querySelector(".dc-syspg") && !doc.querySelector(".dc-toolbar-compact .dc-title-text")'), `${system}: the requested system stays, the remembered design does not replace it`);
  await s.shot(system);
  await s.close();
};

// A design system asked for while a design is open takes its place. Calling the system page directly left both in the
// window, half each.
const systemReplacesDesign = async ({ openPage, check, checkSoon, listReady, thumbsReady, wallReady }) => {
  const late = 'rail-place-late-system-360-dark';
  const p = await openPage({
    width: 360,
    height: 700,
    surface: 'panel',
    theme: 'dark',
    label: late,
    storage: { [PLACE]: { slug: 'coffee-subscription' } },
    routes: { 'DELETE /open-request': { status: 200, delayMs: 2500, body: { request: { system: 'field-notes', target: 'page', created: new Date().toISOString() } } } },
  });
  console.log(late);
  await p.waitFor('return !!doc.querySelector(".dc-toolbar-compact .dc-title-text")', 'the remembered design to open');
  check((await title(p)) === 'Coffee subscription', `${late}: the remembered design is open before the request answers (${await title(p)})`);
  await p.waitFor('return !!doc.querySelector(".dc-syspg")', 'the system page');
  await p.settle(1000);
  check((await onScreen(p)) === 'dc-syspg', `${late}: the system page is the only view in the window (${await onScreen(p)})`);
  await p.shot(late);
  await p.click('.dc-syspg .dc-iconbtn[aria-label="Back to designs"]');
  await checkSoon(async () => (await onScreen(p)) === 'dc-list-view', `${late}: Back shows the list alone`);
  await p.close();

  const page = 'rail-place-chip-system-page-1400-light';
  const q = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'light', label: page });
  console.log(page);
  await listReady(q);
  await q.click('.dc-card[data-slug="coffee-subscription"] .dc-card-main');
  await wallReady(q, 6);
  await q.host(`window.__host.setItem(${SYSTEM_CHIP})`);
  await q.waitFor('return !!doc.querySelector(".dc-syspg")', 'the system page');
  await q.settle(500);
  check((await onScreen(q)) === 'dc-syspg', `${page}: a system chip over an open design leaves the system page alone in the window (${await onScreen(q)})`);
  await q.shot(page);
  await q.click('.dc-syspg-top .oc-sdk-btn', { text: 'Library' });
  await q.settle(500);
  check((await onScreen(q)).split('|').every((name) => name.startsWith('dc-library')) && !(await q.guest('return !!doc.querySelector(".dc-syspg, .dc-design")')), `${page}: Back shows the library alone (${await onScreen(q)})`);
  await q.close();

  // Unsaved tweaks ask first, as going Back does.
  const tweaks = 'rail-place-chip-system-tweaks-480-dark';
  const t = await openPage({ width: 480, height: 780, surface: 'panel', theme: 'dark', label: tweaks });
  console.log(tweaks);
  await listReady(t);
  await thumbsReady(t);
  await t.click('.dc-row[data-slug="coffee-subscription"] .dc-row-main');
  await wallReady(t, 2);
  await t.settle(500);
  await t.click('.dc-tweaks-btn');
  await t.waitFor('return !!doc.querySelector(".dc-knob[data-knob=\\"--radius\\"] input[type=range]")', 'the radius slider');
  await t.settle(250);
  await t.key('End', { focus: '.dc-knob[data-knob="--radius"] input[type=range]' });
  await t.settle(300);
  const asks = () => t.guest('return doc.querySelector(".dc-sheet[data-variant=\\"dialog\\"] .dc-sheet-title")?.textContent?.trim() === "Save your tweaks?"');
  const chip = async () => {
    // The same chip twice in a row is one click to the frame: clear it first.
    await t.host('window.__host.setItem(null)');
    await t.host(`window.__host.setItem(${SYSTEM_CHIP})`);
  };
  await chip();
  await checkSoon(asks, `${tweaks}: a system chip with unsaved tweaks asks "Save your tweaks?"`);
  await t.click('.dc-sheet[data-variant="dialog"] .oc-sdk-btn', { text: 'Keep editing' });
  await t.settle(500);
  check(!(await t.guest('return !!doc.querySelector(".dc-syspg")')) && (await title(t)) === 'Coffee subscription', `${tweaks}: Keep editing stays on the design (${await onScreen(t)})`);
  await chip();
  await checkSoon(asks, `${tweaks}: and the next chip asks again`);
  await t.click('.dc-sheet[data-variant="dialog"] .oc-sdk-btn', { text: 'Discard' });
  await t.waitFor('return !!doc.querySelector(".dc-syspg")', 'the system page');
  await t.settle(500);
  check((await onScreen(t)) === 'dc-syspg', `${tweaks}: Discard leaves the system page alone in the window (${await onScreen(t)})`);
  await t.click('.dc-syspg .dc-iconbtn[aria-label="Back to designs"]');
  await checkSoon(async () => (await onScreen(t)) === 'dc-list-view', `${tweaks}: Back shows the list alone`);
  await t.close();
};

// A design the list does not hold yet waits for its type (up to 4 s). A system or a build opened meanwhile is the newer
// ask: the design must not land on top of it when the wait ends.
const laterOpenWins = async ({ openPage, check, listReady }) => {
  const chip = (id, data) => JSON.stringify({ providerId: 'design-chamber', id, title: 'Chip', url: '', text: 'Open it.', data });
  const unknown = chip('design:not-in-the-list', { slug: 'not-in-the-list' });
  const later = [
    { what: 'system', item: SYSTEM_CHIP, view: 'dc-syspg' },
    { what: 'build', item: chip('system-build:sb_000000000001', { build: 'sb_000000000001' }), view: 'dc-build-view' },
  ];
  for (const [kind, surface, width, height, theme] of [['rail', 'panel', 360, 700, 'dark'], ['page', 'page', 1400, 900, 'light']]) {
    for (const { what, item, view } of later) {
      const tag = `${kind}-place-loading-design-then-${what}-${width}-${theme}`;
      const p = await openPage({ width, height, surface, theme, label: tag });
      console.log(tag);
      await listReady(p);
      await p.host(`window.__host.setItem(${unknown})`);
      await p.settle(700);
      await p.host(`window.__host.setItem(${item})`);
      await p.settle(6000);
      check((await onScreen(p)) === view, `${tag}: the ${what} opened last is the only view in the window (${await onScreen(p)})`);
      await p.close();
    }
  }
};
