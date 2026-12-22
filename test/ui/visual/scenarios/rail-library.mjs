// Rail parity for the library (rail-parity-and-canvas-tools.md, rows 21 and 29): on a computer and a tablet the
// rail lists design systems with the page's actions (open, the ⋯ menu, the designs that use one, the Design
// systems type, both views) by click and by key, at 320, 400 and 480, light and dark. A phone's list is unchanged.

const FAKE = 'window.frames[0].__dcFake';

const noOverflow = (p) => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
const count = (p, selector) => p.guest(`return doc.querySelectorAll(${JSON.stringify(selector)}).length`);
const menuLabels = (p) => p.guest('return [...doc.querySelectorAll(".oc-sdk-popup [role=option], .oc-sdk-popup [role=menuitem]")].map((n) => n.textContent.trim()).join("|")');
const pickOption = async (p, select, label) => {
  await p.click(`${select} button`);
  await p.waitFor('return !!doc.querySelector(".oc-sdk-popup [role=option]")', 'the select options');
  await p.click('.oc-sdk-popup [role=option]', { text: label });
  await p.settle(250);
};
const openFilters = async (p) => {
  if ((await p.guest('return doc.querySelector(".dc-filters-btn")?.getAttribute("aria-expanded")')) !== 'true') await p.click('.dc-filters-btn');
  await p.waitFor('return doc.querySelector(".dc-rail-filter-area")?.hidden === false', 'the Filters area');
};
const backFromSystem = async (h, p, tag) => {
  await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-syspg[data-state=\\"ready\\"]")'), `${tag}: the system opens in the rail`);
  await p.click('.dc-syspg .dc-iconbtn[aria-label="Back to designs"]');
  await h.checkSoon(() => p.guest('return !doc.querySelector(".dc-syspg") && !doc.querySelector(".dc-sys-view")'), `${tag}: Back returns to the library`);
};
/** A real Enter on a focused control. `p.key` sends no character with it, and Chrome presses a button only when one comes. */
const pressEnter = async (p, selector) => {
  await p.guest(`doc.querySelector(${JSON.stringify(selector)}).focus(); return true`);
  const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
  await p.send('Input.dispatchKeyEvent', { type: 'keyDown', ...key, text: '\r' });
  await p.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
  await p.settle(200);
};
const link = async (p) => {
  await p.host(`${FAKE}.designSystem.link('launch-announcement', 'harbor')`);
  await p.host(`${FAKE}.designSystem.link('habit-tracker', 'harbor')`);
  await p.settle(500);
};

const walk = async (h, width, theme, device = null) => {
  const tag = `rail-library-${device ? 'tablet-' : ''}${width}-${theme}`;
  const p = await h.openPage({ width, height: 800, surface: 'panel', theme, label: tag, device });
  console.log(tag);
  await h.listReady(p);
  await h.thumbsReady(p);
  await link(p);
  await h.checkSoon(async () => (await count(p, '.dc-rows > .dc-libsys')) === 5, `${tag}: the five design systems are rows among the designs`);
  h.check((await count(p, '.dc-rows > .dc-libsys .dc-sys-name > .dc-type-plate')) === 5, `${tag}: every system row carries its type mark`);
  h.check(await noOverflow(p), `${tag}: no horizontal overflow`);
  await p.shot(`${tag}-1-all`);

  // No lift on hover: the row stays where it is and only its background changes; its menu appears.
  const row = '.dc-libsys[data-id="juniper"]';
  await p.guest(`doc.querySelector('${row}').scrollIntoView({ block: 'center' }); return true`);
  await p.settle(200);
  const before = await p.rect(row);
  await p.hover(`${row} .dc-sys-title`);
  await p.settle(300);
  const after = await p.rect(row);
  h.check(Math.abs(before.y - after.y) < 0.5 && (await p.guest(`return doc.defaultView.getComputedStyle(doc.querySelector('${row}')).transform === 'none'`)), `${tag}: hovering a system row does not lift it`);
  await p.shot(`${tag}-2-hover`);

  // The ⋯ menu is the page's, and Preview living page works.
  await p.click(`${row} .dc-iconbtn`);
  await h.checkSoon(async () => (await menuLabels(p)) === 'Open|Preview living page|Show in folder', `${tag}: the menu has the page's entries (${await menuLabels(p)})`);
  await p.shot(`${tag}-3-menu`);
  await p.click('.oc-sdk-popup [role=option], .oc-sdk-popup [role=menuitem]', { text: 'Preview living page' });
  await backFromSystem(h, p, `${tag} preview`);
  await h.checkSoon(() => p.guest('return doc.activeElement?.closest("[data-id]")?.dataset.id === "juniper"'), `${tag}: focus returns to the system's row`);

  // Keyboard: Enter on the row opens it.
  await pressEnter(p, '.dc-libsys[data-id="harbor"] .dc-sys-main');
  await backFromSystem(h, p, `${tag} keyboard`);
  await h.checkSoon(() => p.guest('return doc.activeElement?.closest("[data-id]")?.dataset.id === "harbor"'), `${tag}: focus returns after a keyboard open`);

  // Used by: the list filtered to the system, its row leading.
  await p.click('.dc-libsys[data-id="harbor"] .dc-sys-used');
  await h.checkSoon(async () => (await count(p, '.dc-rows > .dc-libsys')) === 1 && (await count(p, '.dc-rows > .dc-row[data-slug]')) === 2, `${tag}: the used-by link shows the system and its two designs`);
  h.check(await p.guest('return doc.querySelector(".dc-rows > li")?.dataset.lead === "true"'), `${tag}: the system leads the filtered list`);
  await p.shot(`${tag}-4-used-by`);
  await p.click('.dc-filter-chip-x');
  await h.checkSoon(async () => (await count(p, '.dc-rows > .dc-libsys')) === 5, `${tag}: the chip's × shows everything again`);

  // The Type list has Design systems, chosen by key.
  await openFilters(p);
  await pickOption(p, '.dc-type-select', 'Design systems');
  await h.checkSoon(async () => (await count(p, '.dc-rows > .dc-libsys')) === 5 && (await count(p, '.dc-rows > .dc-row[data-slug]')) === 0, `${tag}: the Design systems type lists systems only`);
  h.check(await noOverflow(p), `${tag}: no horizontal overflow with Filters open`);
  await p.shot(`${tag}-5-type-systems`);

  // Titles view: one line each, with the same menu.
  await p.click('.dc-view-toggle-btn[data-view="titles"]');
  await h.checkSoon(async () => (await count(p, '.dc-rows > .dc-row-titles[data-id]')) === 5, `${tag}: Titles draws a line per system`);
  h.check(await p.guest(`return [...doc.querySelectorAll(".dc-rows > .dc-row-titles")].every((r) => r.getBoundingClientRect().height <= ${device ? 48 : 36})`), `${tag}: each is one line`);
  h.check(await noOverflow(p), `${tag}: no horizontal overflow in Titles`);
  await p.shot(`${tag}-6-titles`);
  await p.click('.dc-row-titles[data-id="juniper"] .dc-iconbtn');
  await h.checkSoon(async () => (await menuLabels(p)) === 'Open|Preview living page|Show in folder', `${tag}: the Titles menu matches (${await menuLabels(p)})`);
  await p.key('Escape');
  await p.settle(200);
  await p.click('.dc-row-titles[data-id="juniper"] .dc-row-main');
  await backFromSystem(h, p, `${tag} titles`);
  await h.checkSoon(() => p.guest('return doc.activeElement?.closest("[data-id]")?.dataset.id === "juniper"'), `${tag}: focus returns to the Titles row`);

  // The rest of the page's list: New, folders, filing a design.
  await openFilters(p);
  await pickOption(p, '.dc-type-select', 'All types');
  await p.click('.dc-view-toggle-btn[data-view="list"]');
  await p.click('.dc-rail-head .oc-sdk-btn', { text: 'New' });
  await h.checkSoon(async () => /Design system/.test(await menuLabels(p)), `${tag}: New offers every type, design systems too`);
  await p.key('Escape');
  await p.settle(200);
  await p.click('.dc-rail-show-select button');
  await h.checkSoon(async () => /New folder/.test(await menuLabels(p)), `${tag}: Show offers New folder`);
  await p.key('Escape');
  await p.settle(200);
  await p.hover('.dc-row[data-slug="coffee-subscription"]');
  await p.click('.dc-row[data-slug="coffee-subscription"] > .dc-iconbtn');
  await h.checkSoon(async () => /Add to folder/.test(await menuLabels(p)), `${tag}: a design can be filed into several folders`);
  await p.close();
};

const phone = async (h, theme) => {
  const tag = `rail-library-phone-390-${theme}`;
  const p = await h.openPage({ ...h.PHONE, surface: 'page', theme, label: tag, storage: { 'list-type:panel': 'system' } });
  console.log(tag);
  await h.listReady(p);
  await p.settle(600);
  h.check((await count(p, '.dc-libsys')) === 0 && (await count(p, '.dc-rows > .dc-row[data-slug]')) >= 5, `${tag}: a phone lists designs only, a remembered Design systems type reading as All types`);
  h.check(await noOverflow(p), `${tag}: no horizontal overflow`);
  await openFilters(p);
  await p.click('.dc-type-select button');
  await p.waitFor('return !!doc.querySelector(".oc-sdk-popup [role=option]")', 'the type options');
  h.check(!(await menuLabels(p)).includes('Design systems'), `${tag}: the phone's Type list is as before`);
  await p.key('Escape');
  await p.shot(tag);
  await p.close();
};

const states = async (h) => {
  const tag = 'rail-library-320-states';
  const failed = await h.openPage({ width: 320, height: 780, surface: 'panel', theme: 'dark', label: tag, storage: { 'list-type:panel': 'system' }, routes: { 'GET /systems': { status: 500, body: { error: 'internal', message: 'The design systems list could not be read.' } } } });
  console.log(tag);
  await failed.waitFor('return !!doc.querySelector(".dc-rows .oc-sdk-empty-title")', 'the failed state');
  h.check(await failed.guest('return /Design systems didn.t load/.test(doc.querySelector(".dc-rows[aria-label=Designs]").textContent) && /Try again/.test(doc.querySelector(".dc-rows[aria-label=Designs]").textContent)'), `${tag}: a failed systems list says so and offers Try again`);
  await failed.shot(`${tag}-failed`);
  await failed.close();
  const empty = await h.openPage({ width: 320, height: 780, surface: 'panel', theme: 'light', label: tag, storage: { 'list-type:panel': 'system' }, routes: { 'GET /systems': { status: 200, body: { systems: [], total: 0, max: 50 } } } });
  await empty.waitFor('return !!doc.querySelector(".dc-rows .oc-sdk-empty-title")', 'the empty state');
  h.check(await empty.guest('return /No design systems yet/.test(doc.querySelector(".dc-rows[aria-label=Designs]").textContent)'), `${tag}: no systems yet says so and offers to make one`);
  await empty.shot(`${tag}-empty`);
  await empty.close();
};

const page = async (h, theme) => {
  const tag = `rail-library-page-1400-${theme}`;
  const p = await h.openPage({ width: 1400, height: 900, surface: 'page', theme, label: tag, storage: { 'library-view:page': 'tiles' } });
  console.log(tag);
  await h.listReady(p);
  await h.thumbsReady(p);
  h.check((await count(p, '.dc-sys-tile')) === 5, `${tag}: the page still shows its system tiles`);
  await p.shot(tag);
  await p.close();
};

export const run = async (h) => {
  for (const width of [320, 400, 480]) for (const theme of ['dark', 'light']) await walk(h, width, theme);
  await walk(h, 480, 'dark', { formFactor: 'tablet', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 0, left: 0 }, keyboard: 0 });
  await states(h);
  for (const theme of ['dark', 'light']) {
    await phone(h, theme);
    await page(h, theme);
  }
};
