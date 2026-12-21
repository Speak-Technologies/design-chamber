// Visual scenario for Find and replace (Phase 4 WP-C6 UI): the bar over the wall. Open it (button or Ctrl+F), type a word, see the places by
// screen with the match in context, step through them, Replace all in four steps (open, find, replace with, press), one Undo; refusals show
// the service's own sentence (stale offers Search again, a budget refusal is shown as it is); nothing found, a hostile query and a long
// list (1,000+ places draw a window of rows, frame p95 under 20 ms at CPU x4). A phone looks through the matches and cannot replace.
// DC_FIND_ONLY=<tag regex> limits the variants while iterating.

const VARIANTS = [
  ['page', 1400, 'dark'],
  ['page', 1400, 'light'],
  ['rail', 320, 'dark'],
  ['rail', 480, 'light'],
  ['phone', 390, 'dark'],
];

const BAR = '.dc-find';
const ITEMS = '.dc-find .dc-find-item';
const GROUPS = '.dc-find .dc-find-group';
const EDITS = 'POST /designs/:slug/edits';

export const run = async (helpers) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, straight } = helpers;
  const only = process.env.DC_FIND_ONLY ? new RegExp(process.env.DC_FIND_ONLY) : null;

  for (const [kind, width, theme] of VARIANTS) {
    const tag = `${kind}-${width}-${theme}-find`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const rail = kind === 'rail';
    const phone = kind === 'phone';
    const p = phone
      ? await openPage({ ...PHONE, surface: 'page', theme, label: tag })
      : await openPage({ width, height: rail ? 780 : 900, surface: rail ? 'panel' : 'page', theme, label: tag });
    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p);
    await thumbsReady(p);
    await p.click(rail || phone ? '.dc-row[data-slug="coffee-subscription"] .dc-row-main' : '.dc-card[data-slug="coffee-subscription"] .dc-card-main');
    await wallReady(p, rail || phone ? 2 : 6);
    await p.settle(700);

    const text = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? null`);
    const count = (selector) => p.guest(`return doc.querySelectorAll(${JSON.stringify(selector)}).length`);
    const visible = (selector) => p.guest(`const n = doc.querySelector(${JSON.stringify(selector)}); return !!n && !n.hidden && !n.closest('[hidden]') && n.getClientRects().length > 0`);
    const disabled = (selector, nth = 0) => p.guest(`return doc.querySelectorAll(${JSON.stringify(selector)})[${nth}]?.disabled ?? null`);
    const noOverflow = () => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
    const hits = () => p.routeHits(EDITS);
    const live = async () => straight((await text('.dc-find-live')) ?? '');
    const insideStage = () => p.guest(`const bar = doc.querySelector('${BAR}').getBoundingClientRect(); const stage = doc.querySelector('.dc-stage').getBoundingClientRect(); return bar.left >= stage.left - 1 && bar.right <= stage.right + 1 && bar.top >= stage.top - 1 && bar.bottom <= stage.bottom + 1`);
    let steps = 0;
    const step = async (action) => {
      steps += 1;
      await action();
    };

    // 1. opening: one press, the keyboard lands in the Find field, the bar names itself
    if (phone) {
      await step(async () => {
        await p.click('.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]');
        await p.waitFor(`return !!doc.querySelector('.oc-sdk-popup [role=menuitem]')`, 'the menu');
        await p.click('.oc-sdk-popup [role=menuitem]', { text: 'Find and replace' });
      });
    } else await step(() => p.click('.dc-find-button'));
    await p.waitFor(`return !!doc.querySelector('${BAR}') && !doc.querySelector('${BAR}').hidden`, 'the Find bar');
    await p.settle(250);
    check(await visible(BAR), `${tag}: the bar is open`);
    check((await p.guest(`return doc.activeElement?.getAttribute('data-find')`)) === 'find', `${tag}: the keyboard is in the Find field`);
    check(await p.guest(`return !!doc.querySelector('${BAR}').getAttribute('aria-labelledby') && doc.querySelector('${BAR}').getAttribute('role') === 'search'`), `${tag}: the bar is a named search landmark`);
    check(await p.guest(`return [...doc.querySelectorAll('${BAR} input, ${BAR} select, ${BAR} button')].filter((n) => !n.closest('[hidden]')).every((n) => !!(n.getAttribute('aria-label') || n.textContent.trim()))`), `${tag}: every control is named`);
    check(straight((await text('.dc-find-empty')) ?? '').startsWith('Type what to find'), `${tag}: empty says what to type (${straight((await text('.dc-find-empty')) ?? '').slice(0, 40)})`);
    check(await insideStage(), `${tag}: the bar sits inside the wall`);
    check(await noOverflow(), `${tag}: no horizontal overflow`);
    check(await p.guest(`return doc.querySelector('.dc-find-live').getAttribute('aria-live') === 'polite'`), `${tag}: counts are announced politely`);
    const scopeLabels = await p.guest(`return [...doc.querySelectorAll('.dc-find-scope option')].map((o) => o.textContent)`);
    check(JSON.stringify(scopeLabels) === JSON.stringify(['This screen', 'This wall']), `${tag}: the scopes are This screen and This wall, and All walls only when there are several walls (${scopeLabels})`);
    await p.shot(`${tag}-1-open`);

    // 2. a word: places by screen, the match in context
    await step(() => p.type('.dc-find-input[data-find=find]', 'bag'));
    await checkSoon(async () => (await live()) === '6 places on 2 screens', `${tag}: the count is told (${await live()})`);
    check((await count(GROUPS)) === 2 && (await count(ITEMS)) === 6, `${tag}: two screens, six places (${await count(GROUPS)} groups, ${await count(ITEMS)} rows)`);
    check(await p.guest(`return [...doc.querySelectorAll('${ITEMS}')].every((r) => r.querySelector('mark')?.textContent.toLowerCase() === 'bag' && !!r.getAttribute('aria-label'))`), `${tag}: each row marks the match and is named`);
    check(await p.guest(`return doc.querySelector('${ITEMS}').textContent.length < 200 && !doc.querySelector('${BAR} img, ${BAR} script, ${BAR} style')`), `${tag}: the context is short plain text`);
    check(await p.guest(`return doc.querySelector('.dc-find-list').getAttribute('role') === 'listbox'`), `${tag}: the list is a listbox`);
    await p.shot(`${tag}-2-found`);

    // 3. stepping: Next and Previous wrap, the position is told
    await p.click('.dc-find-step[aria-label="Next match"]');
    await checkSoon(async () => straight((await text('.dc-find-position')) ?? '') === '1 of 6', `${tag}: Next goes to the first place (${await text('.dc-find-position')})`);
    check((await count(`${ITEMS}[aria-selected="true"]`)) === 1, `${tag}: and it is the selected row`);
    await p.click('.dc-find-step[aria-label="Previous match"]');
    await checkSoon(async () => straight((await text('.dc-find-position')) ?? '') === '6 of 6', `${tag}: Previous from the first wraps to the last`);
    await p.click('.dc-find-step[aria-label="Next match"]');
    await checkSoon(async () => straight((await text('.dc-find-position')) ?? '') === '1 of 6', `${tag}: Next from the last wraps to the first`);
    await p.settle(400);
    await p.shot(`${tag}-3-stepped`);

    // 4. a replacement, and the buttons that say what they will do
    await step(() => p.type('.dc-find-input[data-find=replace]', 'pack'));
    await p.settle(200);

    if (phone) {
      check((await disabled('.dc-find-all')) === true, `${tag}: Replace all is off on a phone`);
      check(straight((await text('.dc-find-note')) ?? '').startsWith('Replacing text is on a computer'), `${tag}: and says why`);
      check((await hits()) === 0, `${tag}: nothing was written`);
      await p.shot(`${tag}-4-phone`);
      // Close with Escape
      await p.key('Escape', { focus: '.dc-find-input[data-find=find]' });
      await checkSoon(async () => !(await visible(BAR)), `${tag}: Escape closes the bar`);
      await p.close();
      continue;
    }

    check(straight((await text('.dc-find-all')) ?? '') === 'Replace all (6)', `${tag}: the button says how many (${await text('.dc-find-all')})`);
    check(await p.guest(`return [...doc.querySelectorAll('${BAR} .oc-sdk-btn')].filter((b) => !b.closest('[hidden]')).every((b) => b.getBoundingClientRect().height >= 24)`), `${tag}: buttons are a real size`);
    await p.shot(`${tag}-4-ready`);

    // 5. a stale answer keeps the words and offers Search again
    await p.route(EDITS, { status: 409, body: { error: 'stale', message: 'A file changed since you searched. Search again; nothing was replaced.' } });
    await p.click('.dc-find-all');
    await checkSoon(async () => straight((await text('.dc-find-refusal')) ?? '') === 'A file changed since you searched. Search again; nothing was replaced.', `${tag}: stale shows the service sentence (${await text('.dc-find-refusal')})`);
    check(await visible('.dc-find-refusal-row .oc-sdk-btn'), `${tag}: Search again is offered`);
    check((await p.guest(`return doc.querySelector('.dc-find-input[data-find=find]').value`)) === 'bag' && (await p.guest(`return doc.querySelector('.dc-find-input[data-find=replace]').value`)) === 'pack', `${tag}: what was typed is kept`);
    await p.shot(`${tag}-5-stale`);
    await p.click('.dc-find-refusal-row .oc-sdk-btn', { text: 'Search again' });
    await checkSoon(async () => !(await visible('.dc-find-refusal-row')) && (await live()) === '6 places on 2 screens', `${tag}: Search again searches again and clears the sentence`);

    // 6. a budget refusal is shown as it is, once
    const budget = 'That’s too much text to undo in one step. Replace in fewer screens at a time, or replace one place at a time.';
    await p.route(EDITS, { status: 413, body: { error: 'too-large', message: budget } });
    const before = await hits();
    await p.click('.dc-find-all');
    await checkSoon(async () => straight((await text('.dc-find-refusal')) ?? '') === straight(budget), `${tag}: a budget refusal is shown as the service said it`);
    check(!(await visible('.dc-find-refusal-row .oc-sdk-btn')), `${tag}: with no Search again (searching again would not help)`);
    await p.settle(500);
    check((await hits()) === before + 1, `${tag}: and nothing is sent again by itself`);
    await p.clearRoutes();

    // 7. Replace all is one write with the count it showed; one Undo
    await step(() => p.click('.dc-find-all'));
    await p.waitFor('return !!doc.querySelector(".dc-edit-notice")', `the replace notice (${await text('.dc-find-refusal')} / ${await text('.dc-notices')})`, 15000).catch(async (error) => {
      await p.shot(`${tag}-x-no-notice`);
      throw error;
    });
    const body = await p.routeLastBody(EDITS);
    check(body?.op === 'replace-text' && body.expectCount === 6 && body.files.length === 2 && body.files.every((f) => /^screens\/.+\.html$/.test(f.file) && typeof f.base === 'string') && body.find === 'bag' && body.replace === 'pack', `${tag}: one replace-text edit with expectCount 6 over two files (${JSON.stringify(body).slice(0, 160)})`);
    check(await p.guest(`return [...doc.querySelectorAll(".dc-edit-notice .oc-sdk-btn")].some((b) => b.textContent.trim() === "Undo")`), `${tag}: with Undo in the notices`);
    check(steps === 4, `${tag}: find a word and replace it everywhere took ${steps} steps (open, find, replace with, press)`);
    await checkSoon(async () => (await count(ITEMS)) === 0 && straight((await text('.dc-find-empty')) ?? '').startsWith('Nothing matches'), `${tag}: the list now has nothing to find`);
    await p.shot(`${tag}-6-replaced`);
    await p.click('.dc-edit-notice .oc-sdk-btn', { text: 'Undo' });
    await checkSoon(async () => ((await text('.dc-notices .oc-sdk-banner-title')) ?? '') === 'Undone', `${tag}: Undo ends as Undone`);
    await checkSoon(async () => (await count(ITEMS)) === 6, `${tag}: and the places are back in the list`, 12000);

    // 8. nothing found, and a hostile word is text
    await p.type('.dc-find-input[data-find=find]', 'zebra');
    await checkSoon(async () => straight((await text('.dc-find-empty')) ?? '') === 'Nothing matches “zebra”.', `${tag}: nothing found says so (${await text('.dc-find-empty')})`);
    check((await disabled('.dc-find-all')) === true, `${tag}: and Replace all is off`);
    await p.shot(`${tag}-7-none`);
    await p.type('.dc-find-input[data-find=find]', '<img src=x onerror=alert(1)>');
    await p.settle(500);
    check((await count(`${BAR} img`)) === 0, `${tag}: a hostile word makes no element`);
    await p.type('.dc-find-input[data-find=find]', 'x'.repeat(5001));
    await checkSoon(async () => straight((await text('.dc-find-empty')) ?? '').includes('too long'), `${tag}: a word that is too long says so (${straight((await text('.dc-find-empty')) ?? '').slice(0, 50)})`);
    check((await disabled('.dc-find-all')) === true, `${tag}: and Replace all is off`);

    // 9. scope: This screen is narrower than This wall
    await p.type('.dc-find-input[data-find=find]', 'bag');
    await checkSoon(async () => (await live()) === '6 places on 2 screens', `${tag}: back to six places`);
    await p.guest(`const s = doc.querySelector('.dc-find-scope'); s.value = 'screen'; s.dispatchEvent(new Event('change', { bubbles: true })); return true`);
    await checkSoon(async () => /^[1-5] places? on 1 screen$/.test(await live()), `${tag}: This screen narrows it (${await live()})`);
    await p.guest(`const s = doc.querySelector('.dc-find-scope'); s.value = 'wall'; s.dispatchEvent(new Event('change', { bubbles: true })); return true`);
    await checkSoon(async () => (await live()) === '6 places on 2 screens', `${tag}: This wall widens it again`);

    // 9b. Replace one "bag" with "bags" three times: the replacement holds the found text, so the step must move past what was written
    // ("n of 6" goes 2, 3, 4) and not stay on it: a step that stayed would edit the same place again ("bagss") on the next press.
    {
      await p.type('.dc-find-input[data-find=replace]', 'bags');
      await checkSoon(async () => (await count(ITEMS)) === 6, `${tag}: six places before the one-by-one replace`);
      await p.click('.dc-find-step[aria-label="Next match"]');
      await checkSoon(async () => straight((await text('.dc-find-position')) ?? '') === '1 of 6', `${tag}: on the first place`);
      for (let press = 1; press <= 3; press += 1) {
        await checkSoon(async () => (await disabled('.dc-find-one')) === false, `${tag}: Replace is ready for press ${press}`, 12000);
        // A DOM click: each replace adds a notice that moves the card, and a click at coordinates read a moment earlier can miss the button.
        await p.guest(`doc.querySelector('.dc-find-one').click(); return true`);
        await checkSoon(async () => (await disabled('.dc-find-one')) === false && straight((await text('.dc-find-position')) ?? '') === `${press + 1} of 6`, `${tag}: press ${press} moves the step on to ${press + 1} of 6, not back onto the place it wrote (${await text('.dc-find-position')})`, 12000);
      }
      await p.shot(`${tag}-9b-one-by-one`);
    }

    // 10. Escape closes and gives the keyboard back to the Find button; Ctrl+F opens it again with the word selected
    await p.key('Escape', { focus: '.dc-find-input[data-find=find]' });
    await checkSoon(async () => !(await visible(BAR)), `${tag}: Escape closes the bar`);
    check(await p.guest(`return doc.activeElement?.classList.contains('dc-find-button')`), `${tag}: and the keyboard goes back to the Find button`);
    await p.key('f', { ctrl: true, focus: '.dc-find-button' });
    await checkSoon(async () => visible(BAR), `${tag}: Ctrl+F opens it again`);
    check((await p.guest(`return doc.activeElement?.getAttribute('data-find')`)) === 'find', `${tag}: with the keyboard in the Find field`);


    await p.close();

    // 11. a long list is a window: thousands of places draw a few rows and scroll smoothly (its own page, so the long source is the first one read)
    if (kind === 'page' && theme === 'dark') {
      const q = await openPage({ width, height: 900, surface: 'page', theme, label: `${tag}-long` });
      await q.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
      await listReady(q);
      await thumbsReady(q);
      const paras = Array.from({ length: 1100 }, (_, at) => `<p>Order ${at}: one bag, two bags</p>`).join('');
      const html = `<!doctype html><html><body><main>${paras}</main></body></html>`;
      await q.route('GET /designs/:slug/source', { body: { text: html, bytes: html.length, sha256: 'e'.repeat(64), utf8: true, link: false } });
      await q.click('.dc-card[data-slug="coffee-subscription"] .dc-card-main');
      await wallReady(q, 6);
      await q.settle(500);
      await q.click('.dc-find-button');
      await q.waitFor(`return !!doc.querySelector('${BAR}') && !doc.querySelector('${BAR}').hidden`, 'the Find bar');
      await q.type('.dc-find-input[data-find=find]', 'bag');
      await checkSoon(async () => /^[\d,]{5,} places on 3 screens$/.test(straight((await q.guest(`return doc.querySelector('.dc-find-live')?.textContent ?? ''`)) ?? '')), `${tag}: a long list is counted (${await q.guest(`return doc.querySelector('.dc-find-live')?.textContent ?? ''`)})`, 20000);
      const drawn = await q.guest(`return doc.querySelectorAll('${ITEMS}').length`);
      const tall = await q.guest(`return doc.querySelector('.dc-find-list').scrollHeight`);
      check(drawn > 0 && drawn < 60, `${tag}: thousands of places draw ${drawn} rows`);
      check(tall > 50000, `${tag}: the list is as tall as all of them (${tall} px)`);
      await q.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      const frames = await q.guest(`return (async () => {
        const list = doc.querySelector('.dc-find-list');
        const gaps = [];
        let last = performance.now();
        let at = 0;
        await new Promise((resolve) => {
          const tick = (now) => {
            gaps.push(now - last);
            last = now;
            list.scrollTop = 2000 + ((at * 6 * 36) % (list.scrollHeight - list.clientHeight - 4000));
            at += 1;
            if (at < 90) requestAnimationFrame(tick); else resolve(null);
          };
          requestAnimationFrame(tick);
        });
        gaps.shift();
        gaps.sort((a, b) => a - b);
        return { p95: gaps[Math.floor(gaps.length * 0.95)], max: gaps[gaps.length - 1], n: gaps.length };
      })()`);
      await q.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      console.log(`  results scroll at CPU x4: p95 ${frames.p95.toFixed(1)} ms, max ${frames.max.toFixed(1)} ms over ${frames.n} frames`);
      check(frames.p95 < 20, `${tag}: a fast scroll of the long list at CPU x4 has frame p95 ${frames.p95.toFixed(1)} ms (under 20)`);
      await q.shot(`${tag}-8-long`);
      await q.close();
    }
  }
};
