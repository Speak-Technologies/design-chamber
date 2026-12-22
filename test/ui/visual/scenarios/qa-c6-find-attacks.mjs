// QA round 1 of WP-C6 UI (Find and Replace): attacks on the bar. (1) An option pressed and Replace pressed before the search runs again:
// the request must carry the options the list was found with, or Replace must wait. (2) A screen that is not written yet is not a screen
// that "couldn't be searched", and a canvas whose screens are all unwritten does not blame the local service. (3) A double press sends one.
// (4) Hostile words are text.

const BAR = '.dc-find';
const ITEMS = '.dc-find .dc-find-item';
const EDITS = 'POST /designs/:slug/edits';
const SAVED = { edit: { id: 'e_qa0001', label: 'Replaced "bag" with "pack" in 1 place', files: ['screens/home.html'], undoable: true }, version: null, coalesced: false, stamps: { file: 'x' } };

export const run = async (helpers) => {
  const { openPage, check, checkSoon, listReady, thumbsReady, wallReady, straight } = helpers;
  const tag = 'page-1400-dark-qa-find';
  const open = async (label, routes) => {
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label, ...(routes ? { routes } : {}) });
    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p);
    await thumbsReady(p);
    await p.click('.dc-card[data-slug="coffee-subscription"] .dc-card-main');
    await wallReady(p, 6);
    await p.settle(700);
    await p.click('.dc-find-button');
    await p.waitFor(`return !!doc.querySelector('${BAR}') && !doc.querySelector('${BAR}').hidden`, 'the Find bar');
    return p;
  };
  const textOf = (p, selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? null`);

  // ---------------------------------------------------------------- 1. the option race
  {
    const html = '<!doctype html><html><body><main><p>bagel</p><p>bag one</p><p>bag two</p></main></body></html>';
    const p = await open(`${tag}-race`, { 'GET /designs/:slug/source': { body: { text: html, bytes: html.length, sha256: 'f'.repeat(64), utf8: true, link: false } } });
    await p.guest(`const s = doc.querySelector('.dc-find-scope'); s.value = 'screen'; s.dispatchEvent(new Event('change', { bubbles: true })); return true`);
    await p.type('.dc-find-input[data-find=find]', 'bag');
    await checkSoon(async () => (await p.guest(`return doc.querySelectorAll('${ITEMS}').length`)) === 3, `${tag}: three places (bagel, bag one, bag two)`);
    await p.type('.dc-find-input[data-find=replace]', 'pack');
    // Step to the second place: "bag one", index 1 in the list found WITHOUT Whole word.
    await p.click('.dc-find-step[aria-label="Next match"]');
    await p.click('.dc-find-step[aria-label="Next match"]');
    await checkSoon(async () => straight((await textOf(p, '.dc-find-position')) ?? '') === '2 of 3', `${tag}: on the second place`);
    const selected = await p.guest(`return doc.querySelector('${ITEMS}[aria-selected="true"]')?.textContent ?? ''`);
    console.log(`  selected row: ${selected}`);
    await p.route(EDITS, { body: SAVED });
    // Whole word, then Replace at once (a quick second click, inside the 220 ms the search waits for typing).
    await p.guest(`const b = [...doc.querySelectorAll('${BAR} .oc-sdk-btn')].find((n) => n.textContent.trim() === 'Whole word'); b.click(); const r = [...doc.querySelectorAll('${BAR} .oc-sdk-btn')].find((n) => n.textContent.trim() === 'Replace'); r.click(); return { disabled: r.disabled }`);
    await p.settle(800);
    const body = await p.routeLastBody(EDITS);
    console.log(`  sent: ${JSON.stringify(body)}`);
    // Under Whole word the places are "bag one" (0) and "bag two" (1): index 1 is "bag two", not the selected "bag one".
    check(body === null || body === undefined || body.wholeWord === false, `${tag}: Replace sends the options the selected place was found with (sent wholeWord ${body?.wholeWord} at index ${body?.at?.index}: under those options index ${body?.at?.index} is "bag two", while "bag one" was selected)`);
    await p.close();
  }

  // ---------------------------------------------------------------- 1b. the same for Replace all while the list is still being searched
  {
    const html = '<!doctype html><html><body><main><p>Bag</p><p>bag</p></main></body></html>';
    const p = await open(`${tag}-race-all`, { 'GET /designs/:slug/source': { body: { text: html, bytes: html.length, sha256: 'f'.repeat(64), utf8: true, link: false } } });
    await p.type('.dc-find-input[data-find=find]', 'bag');
    await checkSoon(async () => /Replace all \(\d+\)/.test(straight((await textOf(p, '.dc-find-all')) ?? '')), `${tag}: Replace all counts`);
    const label = straight((await textOf(p, '.dc-find-all')) ?? '');
    await p.type('.dc-find-input[data-find=replace]', 'pack');
    await p.route(EDITS, { body: SAVED });
    const state = await p.guest(`const b = [...doc.querySelectorAll('${BAR} .oc-sdk-btn')].find((n) => n.textContent.trim() === 'Match case'); b.click(); const r = doc.querySelector('.dc-find-all'); const was = { disabled: r.disabled, label: r.textContent.trim() }; r.click(); return was`);
    await p.settle(800);
    const body = await p.routeLastBody(EDITS);
    console.log(`  before: ${label}; at the press: ${JSON.stringify(state)}; sent: ${JSON.stringify(body)?.slice(0, 220)}`);
    check(body === null || body === undefined || body.matchCase === false, `${tag}: Replace all sends the options its count was found with (sent matchCase ${body?.matchCase} with expectCount ${body?.expectCount})`);
    await p.close();
  }

  // ---------------------------------------------------------------- 2. unwritten screens
  {
    const p = await open(`${tag}-unwritten`);
    await p.guest(`win.__dcFake.unwriteScreen('coffee-subscription', 'checkout'); return true`);
    await p.settle(800);
    await p.type('.dc-find-input[data-find=find]', 'bag');
    await p.settle(1500);
    const lines = straight((await p.guest(`return [...doc.querySelectorAll('.dc-find-lines p')].map((n) => n.textContent).join(' | ')`)) ?? '');
    console.log(`  lines with one screen unwritten: ${lines}`);
    check(!/couldn.t search these screens/.test(lines), `${tag}: a screen the agent has not written yet is not "couldn't be searched" (${lines})`);
    await p.shot(`${tag}-unwritten-one`);
    await p.guest(`win.__dcFake.unwriteScreen('coffee-subscription', 'home'); win.__dcFake.unwriteScreen('coffee-subscription', 'pricing'); return true`);
    await p.settle(1500);
    await p.type('.dc-find-input[data-find=find]', 'bags');
    await p.settle(1500);
    const state = straight((await textOf(p, '.dc-find-empty')) ?? '');
    console.log(`  every screen unwritten: ${state}`);
    check(!/local service/.test(state), `${tag}: a canvas with no written screens does not blame the local service (${state})`);
    await p.shot(`${tag}-unwritten-all`);
    await p.close();
  }

  // ---------------------------------------------------------------- 3. double press, hostile words
  {
    const p = await open(`${tag}-double`);
    await p.type('.dc-find-input[data-find=find]', 'bag');
    await checkSoon(async () => /Replace all \(6\)/.test(straight((await textOf(p, '.dc-find-all')) ?? '')), `${tag}: six places`);
    await p.type('.dc-find-input[data-find=replace]', 'pack');
    await p.settle(300);
    await p.route(EDITS, { delayMs: 800, body: SAVED });
    await p.guest(`const r = doc.querySelector('.dc-find-all'); r.click(); r.click(); r.click(); return true`);
    await p.settle(1800);
    check((await p.routeHits(EDITS)) === 1, `${tag}: three fast presses send one Replace all (${await p.routeHits(EDITS)})`);
    await p.clearRoutes();
    for (const word of ['‮gab', 'a\u0000b', '<b>bag</b>', '.*', 'é']) {
      await p.guest(`const f = doc.querySelector('.dc-find-input[data-find=find]'); f.value = ${JSON.stringify(word)}; f.dispatchEvent(new Event('input', { bubbles: true })); return true`);
      await p.settle(700);
      const said = straight((await p.guest(`return doc.querySelector('${BAR}').textContent`)) ?? '');
      console.log(`  ${JSON.stringify(word)}: ${(await textOf(p, '.dc-find-empty')) ?? (await textOf(p, '.dc-find-live'))}`);
      check((await p.guest(`return doc.querySelectorAll('${BAR} b, ${BAR} img').length`)) === 0 && !said.includes('‮'), `${tag}: ${JSON.stringify(word)} stays text, no bidi control drawn`);
    }
    await p.guest(`const f = doc.querySelector('.dc-find-input[data-find=find]'); f.value = 'x'.repeat(100000); f.dispatchEvent(new Event('input', { bubbles: true })); return true`);
    await p.settle(700);
    check(/too long/.test(straight((await textOf(p, '.dc-find-empty')) ?? '')), `${tag}: 100,000 characters says too long`);
    await p.shot(`${tag}-hostile`);
    await p.close();
  }
};
