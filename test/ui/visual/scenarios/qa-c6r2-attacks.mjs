// QA round 2 of WP-C6 UI (Find and Replace): the "Replace waits while a search is pending" gate attacked from the keyboard
// (Enter in the Replace field calls Replace one directly), a slow and a failing re-read (is Replace stuck off?), an old version on
// show, and Replace one pressed with a real mouse three times (does the button stay where the pointer is?).

const BAR = '.dc-find';
const ITEMS = '.dc-find .dc-find-item';
const EDITS = 'POST /designs/:slug/edits';
const SOURCE = 'GET /designs/:slug/source';
const SAVED = { edit: { id: 'e_qa0002', label: 'Replaced "bag" with "pack" in 1 place', files: ['screens/home.html'], undoable: true }, version: null, coalesced: false, stamps: { file: 'x' } };
const HTML = '<!doctype html><html><body><main><p>bagel</p><p>bag one</p><p>bag two</p></main></body></html>';
const srcBody = { text: HTML, bytes: HTML.length, sha256: 'f'.repeat(64), utf8: true, link: false };

export const run = async (helpers) => {
  const { openPage, check, checkSoon, listReady, thumbsReady, wallReady, straight } = helpers;
  const open = async (label, { width = 1400, rail = false, theme = 'dark', routes } = {}) => {
    const p = await openPage({ width, height: rail ? 780 : 900, surface: rail ? 'panel' : 'page', theme, label, ...(routes ? { routes } : {}) });
    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p);
    await thumbsReady(p);
    await p.click(rail ? '.dc-row[data-slug="coffee-subscription"] .dc-row-main' : '.dc-card[data-slug="coffee-subscription"] .dc-card-main');
    await wallReady(p, rail ? 2 : 6);
    await p.settle(700);
    await p.click('.dc-find-button');
    await p.waitFor(`return !!doc.querySelector('${BAR}') && !doc.querySelector('${BAR}').hidden`, 'the Find bar');
    return p;
  };
  const textOf = (p, selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? null`);
  const enterInReplace = (p) => p.guest(`const r = doc.querySelector('.dc-find-input[data-find=replace]'); r.focus(); r.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); return true`);
  const toggle = (p, name) => p.guest(`[...doc.querySelectorAll('${BAR} .oc-sdk-btn')].find((n) => n.textContent.trim() === ${JSON.stringify(name)}).click(); return true`);

  // ---------------------------------------------------------------- A. Enter in the Replace field inside the typing window
  {
    const tag = 'page-1400-dark-qa2-enter';
    const p = await open(tag, { routes: { [SOURCE]: { body: srcBody } } });
    await p.guest(`const s = doc.querySelector('.dc-find-scope'); s.value = 'screen'; s.dispatchEvent(new Event('change', { bubbles: true })); return true`);
    await p.type('.dc-find-input[data-find=find]', 'bag');
    await checkSoon(async () => (await p.guest(`return doc.querySelectorAll('${ITEMS}').length`)) === 3, `${tag}: three places`);
    await p.type('.dc-find-input[data-find=replace]', 'pack');
    await p.click('.dc-find-step[aria-label="Next match"]');
    await checkSoon(async () => straight((await textOf(p, '.dc-find-position')) ?? '') === '1 of 3', `${tag}: on "bagel"`);
    await p.route(EDITS, { body: SAVED });
    // Whole word (to leave "bagel" alone), then Enter in the Replace field at once.
    await toggle(p, 'Whole word');
    const off = await p.guest(`return doc.querySelector('.dc-find-one').disabled`);
    await enterInReplace(p);
    await p.settle(800);
    const body = await p.routeLastBody(EDITS);
    console.log(`  Replace button disabled at the press: ${off}; sent: ${JSON.stringify(body)}`);
    check((await p.routeHits(EDITS)) === 0, `${tag}: Enter in the Replace field waits for the search like the button does (sent ${JSON.stringify(body)})`);
    await p.close();
  }

  // ---------------------------------------------------------------- B. Enter while the files are being read slowly
  {
    const tag = 'page-1400-dark-qa2-slow';
    const p = await open(tag, { routes: { [SOURCE]: { body: srcBody } } });
    await p.guest(`const s = doc.querySelector('.dc-find-scope'); s.value = 'screen'; s.dispatchEvent(new Event('change', { bubbles: true })); return true`);
    await p.type('.dc-find-input[data-find=find]', 'bag');
    await checkSoon(async () => (await p.guest(`return doc.querySelectorAll('${ITEMS}').length`)) === 3, `${tag}: three places`);
    await p.type('.dc-find-input[data-find=replace]', 'pack');
    await p.click('.dc-find-step[aria-label="Next match"]');
    await p.route(EDITS, { body: SAVED });
    await p.route(SOURCE, { delayMs: 3000, body: srcBody });
    // The agent writes Home: the quiet re-search reads it again (a new stamp, so no cache), slowly.
    await p.guest(`win.__dcFake.writeFile('coffee-subscription', 'screens/home.html'); return true`);
    await p.settle(900);
    const quiet = await p.guest(`return { off: doc.querySelector('.dc-find-one').disabled, title: doc.querySelector('.dc-find-all').title, lines: [...doc.querySelectorAll('.dc-find-lines p')].map((n) => n.textContent).join(' | '), live: doc.querySelector('.dc-find-live').textContent }`);
    console.log(`  during a slow quiet re-read: ${JSON.stringify(quiet)}`);
    await p.shot(`${tag}-quiet-reading`);
    await enterInReplace(p);
    await p.settle(300);
    console.log(`  Enter during the quiet re-read sent: ${JSON.stringify(await p.routeLastBody(EDITS))?.slice(0, 160)}`);
    check((await p.routeHits(EDITS)) === 0, `${tag}: Enter during the quiet re-read waits like the button`);
    await p.settle(3500);
    await p.route(EDITS, { body: SAVED });
    await toggle(p, 'Whole word');
    await p.settle(600);
    const state = await p.guest(`return { off: doc.querySelector('.dc-find-one').disabled, status: doc.querySelector('.dc-find-empty, .dc-find-status')?.textContent ?? '', lines: [...doc.querySelectorAll('.dc-find-lines p')].map((n) => n.textContent).join(' | ') }`);
    console.log(`  while reading: ${JSON.stringify(state)}`);
    await enterInReplace(p);
    await p.settle(600);
    console.log(`  sent while reading: ${JSON.stringify(await p.routeLastBody(EDITS))}`);
    check((await p.routeHits(EDITS)) === 0, `${tag}: Enter in the Replace field during a slow re-read sends nothing`);
    await p.shot(`${tag}-reading`);
    await checkSoon(async () => (await p.guest(`return doc.querySelectorAll('${ITEMS}').length`)) === 2, `${tag}: Whole word finds two`, 8000);
    await p.click('.dc-find-step[aria-label="Next match"]');
    await checkSoon(async () => (await p.guest(`return doc.querySelector('.dc-find-one').disabled`)) === false, `${tag}: Replace comes back on after the slow read`, 6000);
    // Now the read fails: Replace must not stay off with "Searching" forever.
    await p.route(SOURCE, { status: 500, body: { error: 'internal', message: 'Boom.' } });
    await p.guest(`win.__dcFake.writeFile('coffee-subscription', 'screens/home.html'); return true`);
    await toggle(p, 'Match case');
    await p.settle(1500);
    const failed = await p.guest(`return { off: doc.querySelector('.dc-find-one').disabled, allOff: doc.querySelector('.dc-find-all').disabled, title: doc.querySelector('.dc-find-all').title, text: doc.querySelector('${BAR}').textContent.replace(/\\s+/g, ' ').slice(0, 400) }`);
    console.log(`  after a failed read: ${JSON.stringify(failed)}`);
    check(!/Searching/.test(failed.title), `${tag}: after a failed read Replace is not held as "Searching" (${failed.title})`);
    await p.route(SOURCE, { body: srcBody });
    await toggle(p, 'Match case');
    await checkSoon(async () => (await p.guest(`return doc.querySelectorAll('${ITEMS}').length`)) === 2, `${tag}: a way forward: changing an option searches again`, 6000);
    await p.close();
  }

  // ---------------------------------------------------------------- C. an old version on show: Enter in the Replace field
  {
    const tag = 'page-1400-light-qa2-viewing';
    const p = await open(tag, { theme: 'light' });
    await p.type('.dc-find-input[data-find=find]', 'bag');
    await checkSoon(async () => /Replace all \(6\)/.test(straight((await textOf(p, '.dc-find-all')) ?? '')), `${tag}: six places`);
    await p.type('.dc-find-input[data-find=replace]', 'pack');
    await p.click('.dc-find-step[aria-label="Next match"]');
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Versions' });
    await p.waitFor('return !!doc.querySelector(".dc-version")', 'the versions list');
    await p.click('.dc-version .oc-sdk-btn', { text: 'View', nth: 1 });
    await p.waitFor('return !!doc.querySelector(".dc-viewing")', 'the viewing banner');
    await p.settle(500);
    const before = await p.routeHits(EDITS);
    const barOpen = await p.guest(`return !doc.querySelector('${BAR}').hidden`);
    if (!barOpen) await p.click('.dc-find-button');
    await p.settle(300);
    const off = await p.guest(`return doc.querySelector('.dc-find-one').disabled`);
    await enterInReplace(p);
    await p.settle(800);
    const after = await p.routeHits(EDITS);
    console.log(`  viewing: bar open ${barOpen}, button off ${off}, edits ${before} -> ${after}, body ${JSON.stringify(await p.routeLastBody(EDITS))?.slice(0, 200)}`);
    check(after === before, `${tag}: Enter in the Replace field on an old version writes nothing (${after - before} sent)`);
    await p.close();
  }

  // ---------------------------------------------------------------- D. Replace one with a real mouse, three times; the button stays put
  for (const [rail, width, theme] of [[false, 1400, 'dark'], [true, 320, 'light']]) {
    const tag = `${rail ? 'rail' : 'page'}-${width}-${theme}-qa2-mouse`;
    const p = await open(tag, { rail, width, theme });
    await p.type('.dc-find-input[data-find=find]', 'bag');
    await checkSoon(async () => (await p.guest(`return doc.querySelectorAll('${ITEMS}').length`)) === 6, `${tag}: six places`);
    await p.type('.dc-find-input[data-find=replace]', 'bags');
    await p.click('.dc-find-step[aria-label="Next match"]');
    const rects = [];
    for (let n = 1; n <= 3; n += 1) {
      await checkSoon(async () => (await p.guest(`return doc.querySelector('.dc-find-one').disabled`)) === false, `${tag}: ready for press ${n}`, 12000);
      const r = await p.guest(`const b = doc.querySelector('.dc-find-one').getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y)]`);
      rects.push(r);
      await p.clickAt(r[0] + 10, r[1] + 8);
      await checkSoon(async () => straight((await textOf(p, '.dc-find-position')) ?? '') === `${n + 1} of 6`, `${tag}: a mouse press ${n} at where the button was a moment ago moves the step to ${n + 1} of 6 (${await textOf(p, '.dc-find-position')})`, 12000);
      const live = straight((await textOf(p, '.dc-find-live')) ?? '');
      if (n === 1) console.log(`  live region after a press: ${live}`);
      const focus = await p.guest(`return doc.activeElement?.className ?? null`);
      if (n === 1) console.log(`  focus after a press: ${focus}`);
    }
    const after = await p.guest(`const b = doc.querySelector('.dc-find-one').getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y)]`);
    console.log(`  Replace button at each press: ${JSON.stringify(rects)}, after: ${JSON.stringify(after)}`);
    await p.shot(`${tag}-after-three`);
    await p.close();
  }
};
