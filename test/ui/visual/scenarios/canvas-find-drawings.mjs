// Find and replace in what was drawn over a canvas (rail-parity-and-canvas-tools.md, Part T, T6), with real clicks and keys:
// words drawn by hand are listed as "Drawing on <wall>" (also the ones not saved yet), stepping brings the drawing into view and picks
// it, Replace moves on past what it wrote, Replace all covers screens and drawings in one edit with one Undo, a locked drawing stays,
// "This screen" leaves drawings out, and a phone looks without changing anything.
// What Ctrl+Z takes back after Replace all or a moved screen, when the words that changed were the newest drawing; and Replace over
// words that could not be saved.
// DC_FINDD_ONLY=<tag regex> limits the variants while iterating.

const SLUG = 'coffee-subscription';
const q = (value) => JSON.stringify(value);
const BAR = '.dc-find';
const ITEMS = '.dc-find .dc-find-item';
const EDITS = 'POST /designs/:slug/edits';
const VARIANTS = [
  ['page', 1400, 'dark'],
  ['page', 1400, 'light'],
  ['rail', 320, 'light'],
  ['rail', 480, 'dark'],
  ['phone', 390, 'light'],
];
const text = (id, words, x, y, extra = {}) => ({ id, type: 'text', x, y, w: 520, text: words, color: 'terracotta', size: 'xl', ...extra });
/** Far from the screens, so a step has to move the wall to it; and a locked one. */
const FAR = [text('text_far', 'Far bag', 5200, 2600), text('text_locked', 'Locked bag', 200, 1400, { lock: true })];

export const run = async (helpers) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, straight } = helpers;
  const only = process.env.DC_FINDD_ONLY ? new RegExp(process.env.DC_FINDD_ONLY) : null;

  for (const [kind, width, theme] of VARIANTS) {
    const tag = `${kind}-${width}-${theme}-find-drawings`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const rail = kind === 'rail';
    const phone = kind === 'phone';
    const p = phone
      ? await openPage({ ...PHONE, surface: 'page', theme, label: tag })
      : await openPage({ width, height: rail ? 780 : 900, surface: rail ? 'panel' : 'page', theme, label: tag });
    const file = async () => (await p.guest(`return win.__dcFake.drawings.text(${q(SLUG)})`)) ?? '';
    const items = async () => JSON.parse((await file()) || '{"pages":[]}').pages.flatMap((page) => page.items);
    const seed = (list) => p.guest(`win.__dcFake.drawings.agentWrite(${q(SLUG)}, ${q(JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'main', title: 'Main', items: list }] }))}); return true`);
    await listReady(p);
    await thumbsReady(p);
    if (phone) await seed([text('text_near', 'Bag of beans', 260, 560), ...FAR]);
    await p.click(rail || phone ? `.dc-row[data-slug="${SLUG}"] .dc-row-main` : `.dc-card[data-slug="${SLUG}"] .dc-card-main`);
    await wallReady(p, rail || phone ? 2 : 6);
    await p.settle(700);

    const said = async (selector) => straight((await p.guest(`return doc.querySelector(${q(selector)})?.textContent?.trim() ?? ''`)) ?? '');
    const groups = () => p.guest(`return [...doc.querySelectorAll('.dc-find .dc-find-group-name')].map((n) => n.textContent)`);
    const camera = () => p.guest('return doc.querySelector(".dc-wall-world").style.transform');
    const openFind = async () => {
      if (phone) {
        await p.click('.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]');
        await p.waitFor(`return !!doc.querySelector('.oc-sdk-popup [role=menuitem]')`, 'the menu');
        await p.click('.oc-sdk-popup [role=menuitem]', { text: 'Find and replace' });
      } else await p.key('f', { ctrl: true });
      await p.waitFor(`return !!doc.querySelector('${BAR}') && !doc.querySelector('${BAR}').hidden`, 'the Find bar');
    };
    const find = async (word) => p.type('.dc-find-input[data-find=find]', word);
    /** Step with Next until the chosen row is in the group of drawings and names these words. */
    const stepTo = async (words) => {
      for (let n = 0; n < 14; n += 1) {
        const at = await p.guest(`return doc.querySelector('${ITEMS}[aria-selected="true"]')?.getAttribute('aria-label') ?? ''`);
        if (at.startsWith('Drawing on') && at.includes(words)) return true;
        await p.click('.dc-find-step[aria-label="Next match"]');
        await p.settle(150);
      }
      return false;
    };

    if (!phone) {
      // Words drawn by hand, and Find asked for while they are still being typed: nothing saved yet.
      // A point of the first screen with no comment pin on it.
      const spot = await p.guest(`const wall = doc.querySelector('.dc-wall').getBoundingClientRect(); const r = [...doc.querySelectorAll('.dc-board:not([data-ghost])')].map((n) => n.getBoundingClientRect()).find((b) => b.right > wall.left + 60 && b.top < wall.bottom - 160);
        const left = Math.max(r.left, wall.left), top = Math.max(r.top, wall.top), right = Math.min(r.right, wall.right), bottom = Math.min(r.bottom, wall.bottom - 90);
        for (let fy = 0.62; fy < 0.95; fy += 0.08) for (let fx = 0.15; fx < 0.8; fx += 0.1) {
          const x = left + (right - left) * fx, y = top + (bottom - top) * fy;
          if (![...doc.querySelectorAll('.dc-pin')].some((pin) => { const b = pin.getBoundingClientRect(); return x > b.left - 24 && x < b.right + 24 && y > b.top - 24 && y < b.bottom + 24; })) return { x, y };
        }
        return { x: left + 20, y: bottom - 20 }`);
      await p.key('t', { focus: '.dc-wall' });
      await p.clickAt(spot.x, spot.y);
      await p.settle(250);
      await p.send('Input.insertText', { text: 'Bag of beans' });
      await p.settle(100);
    }
    await openFind();
    await find('bag');
    await checkSoon(async () => (await groups()).some((name) => name.startsWith('Drawing on')), `${tag}: the drawn words are listed (${(await groups()).join(' | ')})`);
    if (!phone) {
      check((await said('.dc-find-live')) === '6 places on 2 screens, 1 place in drawings', `${tag}: and counted (${await said('.dc-find-live')})`);
      // The agent adds a far one and a locked one while the bar is open: the list follows.
      const wrote = (await items())[0];
      check(wrote?.text === 'Bag of beans', `${tag}: the words were saved before the search (${wrote?.text})`);
      await seed([wrote, ...FAR]);
    }
    await checkSoon(async () => (await said('.dc-find-live')) === '6 places on 2 screens, 3 places in drawings', `${tag}: screens and drawings are counted, the agent's too (${await said('.dc-find-live')})`);
    check((await said('.dc-find-lines')).includes('1 place in locked parts will stay'), `${tag}: the locked drawing is said to stay (${await said('.dc-find-lines')})`);
    await p.shot(`${tag}-1-found`);

    // Stepping brings the far drawing into view.
    const before = await camera();
    check(await stepTo('Far'), `${tag}: Next reaches the far drawing`);
    await checkSoon(async () => (await camera()) !== before, `${tag}: the wall moved to it`);
    await p.settle(500);
    if (!phone) await checkSoon(async () => (await said('.dc-ask-chip, .dc-composer-chip')) !== '' || (await p.guest('return !!doc.querySelector(".dc-tool-row .dc-wb-format")?.getClientRects().length')), `${tag}: and it is picked`);
    if (!phone) {
      const seen = await p.guest(`const card = doc.querySelector('${BAR}').getBoundingClientRect(); const row = doc.querySelector('.dc-tool-row .dc-wb-bottom').getBoundingClientRect(); const wall = doc.querySelector('.dc-wall').getBoundingClientRect();
        // Drawn on a canvas element, so where it is comes from the wall's camera: the far text's own place, one line high.
        const m = new win.DOMMatrix(getComputedStyle(doc.querySelector('.dc-wall-world')).transform); const left = wall.left + m.e + 5200 * m.a, top = wall.top + m.f + 2600 * m.a; const r = { left, top, right: left + 520 * m.a, bottom: top + 40 * m.a }; const foot = row.top;
        const across = r.left < card.right && r.right > card.left; const clear = !across || r.top >= card.bottom - 1 || r.bottom <= card.top + 1;
        return clear && r.top >= wall.top - 1 && r.bottom <= foot + 1 ? '' : JSON.stringify({ card: [card.top, card.bottom], drawing: [r.left, r.top, r.right, r.bottom], foot })`);
      check(seen === '', `${tag}: clear of the Find card and the tools ${seen}`);
    }
    await p.shot(`${tag}-2-jumped`);
    check(await stepTo('Locked'), `${tag}: Next reaches the locked drawing`);
    await p.settle(400);
    if (!phone) check((await p.guest(`return doc.querySelector('.dc-find-one').disabled`)) === true && (await said('.dc-find-lines')).includes('This drawing is locked'), `${tag}: Replace is off on it and says why (${await said('.dc-find-lines')})`);
    await p.shot(`${tag}-3-locked`);

    await p.type('.dc-find-input[data-find=replace]', 'bags');
    await p.settle(300);
    const start = await file();
    if (phone) {
      check((await p.guest(`return [...doc.querySelectorAll('.dc-find-one, .dc-find-all')].every((b) => b.disabled)`)) === true, `${tag}: Replace and Replace all are off on a phone`);
      await p.key('Enter', { focus: '.dc-find-input[data-find=replace]' });
      await p.settle(300);
      check((await p.routeHits(EDITS)) === 0 && (await file()) === start, `${tag}: nothing changed`);
      await p.shot(`${tag}-4-phone`);
      await p.close();
      continue;
    }

    // Replace one on a drawing moves on past what it wrote.
    check(await stepTo('beans'), `${tag}: back to the first drawing`);
    // The seed above was the agent's own write, so its notice is up; Design Chamber's writes must not add to it.
    const notice = () => p.guest('return doc.querySelector(".dc-wb-notice")?.textContent ?? ""');
    const noticeBefore = await notice();
    await checkSoon(async () => (await p.guest(`return doc.querySelector('.dc-find-one').disabled`)) === false, `${tag}: Replace is ready`);
    await p.click('.dc-find-one');
    await checkSoon(async () => (await items()).some((item) => item.text === 'bags of beans'), `${tag}: Replace wrote the drawn words`, 12000);
    await checkSoon(async () => (await p.guest(`return doc.querySelector('${ITEMS}[aria-selected="true"]')?.getAttribute('aria-label') ?? ''`)).includes('Locked'), `${tag}: and moved on to the next drawing`);
    await p.settle(900);
    check((await notice()) === noticeBefore, `${tag}: the write is not told as the agent's (${await notice()})`);
    await p.shot(`${tag}-5-one`);

    // Replace all: screens and drawings in one edit, one Undo.
    await p.type('.dc-find-input[data-find=find]', 'bag');
    await p.type('.dc-find-input[data-find=replace]', 'pack');
    await checkSoon(async () => (await said('.dc-find-all')) === 'Replace all (8)', `${tag}: Replace all counts both (${await said('.dc-find-all')})`);
    // Off while the words typed last are still being searched.
    await p.settle(600);
    await checkSoon(async () => (await p.guest(`return doc.querySelector('.dc-find-all').disabled`)) === false, `${tag}: Replace all is ready`);
    const mid = await file();
    const hits = await p.routeHits(EDITS);
    await p.click('.dc-find-all');
    await checkSoon(async () => (await items()).some((item) => item.text === 'Far pack'), `${tag}: Replace all reached the drawings`, 12000);
    const body = await p.routeLastBody(EDITS);
    check((await p.routeHits(EDITS)) === hits + 1 && body.expectCount === 8 && body.files.some((f) => f.file === 'drawings.json') && body.files.length === 3 && JSON.stringify(body.drawings) === '["main"]', `${tag}: one edit over screens and drawings (${JSON.stringify(body).slice(0, 200)})`);
    check((await items()).some((item) => item.text === 'Locked bag'), `${tag}: the locked drawing kept its words`);
    await p.waitFor('return !!doc.querySelector(".dc-edit-notice")', 'the replace notice');
    await p.settle(600);
    await p.shot(`${tag}-6-all`);
    await p.click('.dc-edit-notice .oc-sdk-btn', { text: 'Undo' });
    await checkSoon(async () => (await file()) === mid, `${tag}: one Undo puts the drawings back`, 12000);
    await checkSoon(async () => (await said('.dc-find-live')).startsWith('6 places on 2 screens, 3 places in drawings'), `${tag}: and the list has them again (${await said('.dc-find-live')})`, 12000);

    // A drawing on another wall: added by hand, then found from Main under All walls.
    if (kind === 'page' && theme === 'dark') {
      await p.key('Escape', { focus: '.dc-find-input[data-find=find]' });
      await p.click('.dc-wall-add');
      await p.type('.dc-wall-input', 'Admin');
      await p.key('Enter', { focus: '.dc-wall-input' });
      await p.settle(900);
      const wallId = await p.guest(`return win.__dcFake.walls.state(${q(SLUG)}).find((w) => w.name === 'Admin')?.id ?? null`);
      check(wallId !== null, `${tag}: a second wall`);
      const now = JSON.parse(await file());
      now.pages.push({ id: wallId, title: 'Admin', items: [text('text_admin', 'Admin bag', 3000, 1800)] });
      await p.guest(`win.__dcFake.drawings.agentWrite(${q(SLUG)}, ${q(JSON.stringify(now))}); return true`);
      const open = () => p.guest(`return doc.querySelector('.dc-wall-tab-button[aria-selected="true"]')?.textContent ?? ''`);
      await p.click('.dc-wall-tab-button', { text: 'Main' });
      await p.settle(500);
      await openFind();
      await p.guest(`const s = doc.querySelector('.dc-find-scope'); s.value = 'all'; s.dispatchEvent(new Event('change', { bubbles: true })); return true`);
      await checkSoon(async () => (await said('.dc-find-live')).includes('4 places in drawings'), `${tag}: All walls counts the other wall's drawing too`);
      await p.settle(400);
      check(await stepTo('Admin bag'), `${tag}: Next reaches it`);
      await checkSoon(async () => (await open()).includes('Admin'), `${tag}: its wall opens (${await open()})`);
      await checkSoon(async () => !!(await p.guest('return !!doc.querySelector(".dc-tool-row .dc-wb-format")?.getClientRects().length')), `${tag}: with the drawing picked`);
      await p.settle(500);
      check((await said('.dc-find-position')) !== '' && (await p.guest(`return doc.querySelector('${ITEMS}[aria-selected="true"]')?.getAttribute('aria-label') ?? ''`)).includes('Admin bag'), `${tag}: and the step stays on it`);
      const clear = await p.guest('const f = doc.querySelector(".dc-tool-row .dc-wb-format")?.getBoundingClientRect(); return f ? f.top : null');
      check(clear !== null, `${tag}: the formatting bar is up`);
      await p.shot(`${tag}-7-other-wall`);
      await p.click('.dc-wall-tab-button', { text: 'Main' });
      await p.settle(600);
    }

    // This screen leaves drawings out.
    await p.guest(`const s = doc.querySelector('.dc-find-scope'); s.value = 'screen'; s.dispatchEvent(new Event('change', { bubbles: true })); return true`);
    await checkSoon(async () => !(await groups()).some((name) => name.startsWith('Drawing on')) && /^\d+ places? on 1 screen$/.test(await said('.dc-find-live')), `${tag}: This screen has no drawings (${await said('.dc-find-live')})`);
    await p.close();
  }

  // ---------------------------------------------------------------- the order of Undo, and unsaved words

  const variant = async (tag, fn) => {
    if (only && !only.test(tag)) return;
    console.log(tag);
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label: tag });
    await listReady(p);
    await thumbsReady(p);
    await p.click(`.dc-card[data-slug="${SLUG}"] .dc-card-main`);
    await wallReady(p, 6);
    await p.settle(700);
    const items = async () => JSON.parse((await p.guest(`return win.__dcFake.drawings.text(${q(SLUG)})`)) ?? '{"pages":[]}').pages.flatMap((page) => page.items);
    const t = {
      items,
      words: async () => (await items()).map((item) => item.text ?? item.type).join(', '),
      said: async (selector) => straight((await p.guest(`return [...doc.querySelectorAll(${q(selector)})].map((n) => n.textContent.trim()).join(' | ')`)) ?? ''),
      layout: () => p.guest(`return win.__dcFake.layout.text(${q(SLUG)})`),
      write: async (list) => {
        await p.guest(`win.__dcFake.drawings.agentWrite(${q(SLUG)}, ${q(JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'main', title: 'Main', items: list }] }))}); return true`);
        await p.settle(800);
      },
      board: (at) => p.guest(`const wall = doc.querySelector('.dc-wall').getBoundingClientRect(); const r = [...doc.querySelectorAll('.dc-board:not([data-ghost])')].map((n) => n.getBoundingClientRect()).filter((b) => b.right > wall.left + 60 && b.left < wall.right - 60 && b.top < wall.bottom - 160)[${at}];
        const x = Math.max(r.left, wall.left), y = Math.max(r.top, wall.top); return { x, y, w: Math.min(r.right, wall.right) - x, h: Math.min(r.bottom, wall.bottom - 90) - y }`),
      line: async (dy = 30) => {
        const count = (await items()).length;
        const b = await t.board(1);
        await p.key('P', { shift: true, code: 'KeyP', focus: '.dc-wall' });
        await p.drag(b.x + 10, b.y + dy, b.x + 60, b.y + dy + 4, { steps: 10 });
        await p.key('Escape');
        await checkSoon(async () => (await items()).length === count + 1, `${tag}: a line is drawn`);
      },
      text: async (words) => {
        const b = await t.board(0);
        await p.key('t', { focus: '.dc-wall' });
        await p.clickAt(b.x + b.w * 0.3, b.y + b.h * 0.5);
        await p.settle(300);
        await p.send('Input.insertText', { text: words });
        await p.settle(100);
        await p.key('Escape');
        await checkSoon(async () => (await t.words()).includes(words), `${tag}: "${words}" is written`);
        await p.key('Escape');
        await p.settle(600);
      },
      find: async (find, replace) => {
        await p.key('f', { ctrl: true });
        await p.waitFor(`return !!doc.querySelector('${BAR}') && !doc.querySelector('${BAR}').hidden`, 'the Find bar');
        await p.type('.dc-find-input[data-find=find]', find);
        await p.type('.dc-find-input[data-find=replace]', replace);
        await p.settle(1200);
        await checkSoon(async () => (await p.guest(`return doc.querySelector('.dc-find-all').disabled`)) === false, `${tag}: Replace all is ready`, 12000);
      },
      closeFind: () => p.key('Escape', { focus: '.dc-find-input[data-find=find]' }),
      undo: async () => {
        await p.key('z', { ctrl: true, code: 'KeyZ', focus: '.dc-wall' });
        await p.settle(1000);
      },
    };
    await fn(p, t, tag);
    await p.close();
  };

  await variant('page-undo-after-replace', async (p, t, tag) => {
    await t.line();
    await t.text('bag of tea');
    await t.find('bag', 'sack');
    await p.click('.dc-find-all');
    await checkSoon(async () => (await t.words()) === 'stroke, sack of tea', `${tag}: Replace all wrote it`, 12000);
    await p.settle(900);
    await t.closeFind();
    await t.line(60);
    await t.undo();
    check((await t.words()) === 'stroke, sack of tea', `${tag}: a line drawn after the replace goes first (${await t.words()})`);
    await t.undo();
    check((await t.words()) === 'stroke, bag of tea', `${tag}: then the replace, and the older line stays (${await t.words()})`);
    await t.undo();
    check((await t.words()) === 'bag of tea', `${tag}: then the older line (${await t.words()})`);
    await t.undo();
    check((await t.words()) === 'bag of tea' && (await t.said('.dc-notices')).includes('Nothing left to undo.'), `${tag}: the text's own step was dropped by the replace, and the wall says so (${await t.said('.dc-notices')})`);
    await p.shot(`${tag}-nothing-left`);
  });

  await variant('page-undo-clears-replaced', async (p, t, tag) => {
    await t.text('bag of tea');
    await t.find('bag', 'sack');
    await p.click('.dc-find-all');
    await checkSoon(async () => (await t.said('.dc-find-toast')).includes('Replaced'), `${tag}: the notice says what was replaced`, 12000);
    await t.undo();
    await checkSoon(async () => (await t.words()) === 'bag of tea', `${tag}: Ctrl+Z took it back (${await t.words()})`);
    await checkSoon(async () => (await t.said('.dc-find-toast')) === '', `${tag}: and the notice with its Undo is gone (${await t.said('.dc-find-toast')})`);
    check(!(await t.said('.dc-find')).includes('Replaced'), `${tag}: the card doesn't say it either`);
    await p.shot(`${tag}-gone`);
  });

  await variant('page-undo-after-move', async (p, t, tag) => {
    await t.line();
    await t.text('bag of tea');
    const before = await t.layout();
    const b = await t.board(1);
    await p.drag(b.x + b.w * 0.5, b.y + b.h - 12, b.x + b.w * 0.5 + 90, b.y + b.h + 6, { steps: 10 });
    await checkSoon(async () => (await t.layout()) !== before, `${tag}: a screen is moved`);
    await p.settle(700);
    const moved = await t.layout();
    await t.write((await t.items()).map((item) => (item.text === 'bag of tea' ? { ...item, text: 'the agent wrote this' } : item)));
    await checkSoon(async () => (await t.words()) === 'stroke, the agent wrote this', `${tag}: the agent changed the last drawing`);
    await t.undo();
    check((await t.layout()) !== moved && (await t.words()) === 'stroke, the agent wrote this', `${tag}: one Ctrl+Z puts the screen back and leaves the older line (${await t.words()})`);
    await p.shot(`${tag}-back`);
  });

  await variant('page-replace-unsaved', async (p, t, tag) => {
    const PATCH = 'POST /designs/:slug/drawings/patch';
    await t.text('bag of tea');
    await p.route(PATCH, { status: 500, body: { error: { code: 'internal', message: 'The disk is full.' } } });
    // Unsaved: the text nudged while no save goes out.
    const x = (await t.items())[0].x;
    const b = await t.board(0);
    await p.clickAt(b.x + b.w * 0.3 + 6, b.y + b.h * 0.5);
    await p.key('ArrowRight');
    await checkSoon(async () => (await t.said('.dc-wb-notice')).includes('Not saved'), `${tag}: the drawing's save failed (${await t.said('.dc-wb-notice')})`, 8000);
    await t.find('bag', 'sack');
    const hits = await p.routeHits(EDITS);
    await p.click('.dc-find-all');
    await checkSoon(async () => (await t.said('.dc-find')).includes('Nothing was replaced, because your last changes to the drawings aren'), `${tag}: Replace all says why nothing was replaced`, 9000);
    check((await p.routeHits(EDITS)) === hits && (await t.words()) === 'bag of tea', `${tag}: and sent nothing (${await t.words()})`);
    await p.shot(`${tag}-refused`);
    await p.route(PATCH, null);
    await p.click('.dc-wb-notice[data-kind=save-failed] .dc-wb-notice-btn-main');
    await checkSoon(async () => (await t.items())[0].x !== x, `${tag}: Try again saves the change`, 8000);
    // The list is found again on its own once the save went through, so one more press is enough.
    await p.settle(1500);
    await checkSoon(async () => (await p.guest(`return doc.querySelector('.dc-find-all').disabled`)) === false, `${tag}: Replace all is ready again`, 12000);
    await p.click('.dc-find-all');
    await checkSoon(async () => (await t.words()) === 'sack of tea', `${tag}: and now it replaces (${await t.words()})`, 12000);
    check((await t.items())[0].x !== x && !(await t.said('.dc-wb-notice')).includes('other'), `${tag}: the change made meanwhile is kept, with nothing said about another view (${await t.said('.dc-wb-notice')})`);
    await p.shot(`${tag}-replaced`);
  });
};
