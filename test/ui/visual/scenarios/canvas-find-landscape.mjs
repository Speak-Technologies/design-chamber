// Visual scenario: Find and replace on a phone turned on its side (WP-C6 UI, browser-test fix). At 844 x 390, 667 x 375 and 932 x 430, dark and light, with a
// finger, the wall has about a hundred pixels, so the card used to be a 90 to 140 px box with the fields, the buttons, the note and every result spilling
// out of it over the message box and past the bottom of the screen. Now it is a sheet in two columns (the title, Close and the Find field at the top of
// the controls, the results beside them), each column scrolls inside the sheet, and the message box gives way while the sheet is open.
// Each case checks real rectangles, not words: every control and every result row, once scrolled to, lies inside the sheet; the sheet lies inside the
// window; it does not touch the message box or its Send button; the title, Close and the Find field are in view with the controls scrolled to the end;
// every control and row is a 44 px target; the last of the results can be reached and tapped; one tap on Close gives the wall and the message box back.
// DC_FIND_LAND_ONLY=<tag regex> limits the variants while iterating.

const SIZES = [
  [844, 390],
  [667, 375],
  [932, 430],
];
const THEMES = ['dark', 'light'];
// One place (a word that is in one screen only) and forty-two (fourteen on each of the wall's three screens: a source that answers every screen alike).
const CASES = [
  { id: 'one', word: 'harvest', places: 1 },
  { id: 'many', word: 'bag', places: 42 },
];

const BAR = '.dc-find';

export const run = async (helpers) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, straight } = helpers;
  const only = process.env.DC_FIND_LAND_ONLY ? new RegExp(process.env.DC_FIND_LAND_ONLY) : null;

  for (const [width, height] of SIZES) {
    for (const theme of THEMES) {
      for (const one of CASES) {
        const tag = `land-${width}x${height}-${theme}-${one.id}`;
        if (only && !only.test(tag)) continue;
        console.log(tag);
        const p = await openPage({ ...PHONE, width, height, surface: 'page', theme, label: tag });
        await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
        await listReady(p);
        await thumbsReady(p);
        if (one.places > 1) {
          const paras = Array.from({ length: 14 }, (_, at) => `<p>Order ${at}: one bag, long enough to be cut short in a narrow row of results</p>`).join('');
          const html = `<!doctype html><html><body><main>${paras}</main></body></html>`;
          await p.route('GET /designs/:slug/source', { body: { text: html, bytes: html.length, sha256: 'e'.repeat(64), utf8: true, link: false } });
        }
        await p.click('.dc-row[data-slug="coffee-subscription"] .dc-row-main');
        await wallReady(p, 2);
        await p.settle(700);

        const rects = (selector) => p.guest(`const n = doc.querySelector(${JSON.stringify(selector)}); if (!n || n.getClientRects().length === 0) return null; const r = n.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }`);
        // The box is asked for first, so that it has something to give way with.
        await p.openAsk();
        const stageBefore = await rects('.dc-stage');
        const askBefore = await rects('.dc-ask');
        check(stageBefore !== null && askBefore !== null && askBefore.h > 40, `${tag}: before Find the wall and the message box both have room (stage ${stageBefore?.h}, ask ${askBefore?.h})`);

        // 1. open Find from the menu (a phone has no Find button): menu, then the item
        await p.click('.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]');
        await p.waitFor(`return !!doc.querySelector('.oc-sdk-popup [role=menuitem]')`, 'the menu');
        await p.click('.oc-sdk-popup [role=menuitem]', { text: 'Find and replace' });
        await p.waitFor(`return !!doc.querySelector('${BAR}') && !doc.querySelector('${BAR}').hidden`, 'the Find card');
        await p.settle(300);
        await p.type('.dc-find-input[data-find=find]', one.word);
        const live = async () => straight((await p.guest(`return doc.querySelector('.dc-find-live')?.textContent ?? ''`)) ?? '');
        await checkSoon(async () => (await live()).startsWith(`${one.places} place`), `${tag}: ${one.places} place${one.places === 1 ? '' : 's'} found`, 15000);
        console.log(`  told: ${await live()}`);
        await p.settle(400);
        await p.shot(`${tag}-1-typed`);

        const card = await rects(BAR);
        check(card !== null, `${tag}: the card is on screen`);
        if (card === null) {
          await p.close();
          continue;
        }

        // 2. the card is inside the window and the page does not scroll
        check(card.x >= 0 && card.y >= 0 && card.r <= width + 0.5 && card.b <= height + 0.5, `${tag}: the card is inside the window (${Math.round(card.x)},${Math.round(card.y)} to ${Math.round(card.r)},${Math.round(card.b)} of ${width}x${height})`);
        check(await p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth && doc.documentElement.scrollHeight <= doc.documentElement.clientHeight + 1'), `${tag}: the page itself does not scroll`);
        check(card.h > height * 0.7, `${tag}: the card is a sheet, not a strip (${Math.round(card.h)} px of ${height})`);

        // 3. the message box has given way: nothing of it can be under the card or show through it
        const askOpen = await p.guest(`return [...doc.querySelectorAll('.dc-bottom-dock, .dc-ask, .dc-ask-box, .dc-ask-input, .dc-ask button')].filter((n) => n.getClientRects().length > 0).map((n) => { const r = n.getBoundingClientRect(); return { name: n.className.toString().slice(0, 24) || n.tagName, x: r.x, y: r.y, r: r.right, b: r.bottom }; })`);
        const hit = askOpen.filter((a) => a.x < card.r && a.r > card.x && a.y < card.b && a.b > card.y);
        check(hit.length === 0, `${tag}: the card does not overlap the message box or Send (${askOpen.length} of them on screen, ${hit.map((a) => a.name).join(', ')} overlap)`);

        // 4. every control and row can be reached by scrolling, and lies inside the card once it is
        const reach = await p.guest(`return (async () => {
          const card = doc.querySelector('${BAR}');
          const box = card.getBoundingClientRect();
          const inside = (r) => r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
          const bad = [];
          let seen = 0;
          const name = (n) => (n.getAttribute('aria-label') || n.textContent || n.className).toString().trim().slice(0, 26);
          const visible = (n) => n.getClientRects().length > 0 && !n.closest('[hidden]');
          // Everything that draws something, except the rows (they are a window; below) and the one-pixel live line.
          const all = [...card.querySelectorAll('input, select, button, p, h2, .dc-find-position, .dc-find-state')].filter((n) => visible(n) && !n.classList.contains('dc-find-live') && !n.closest('.dc-find-list'));
          for (const n of all) {
            n.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            seen += 1;
            const r = n.getBoundingClientRect();
            if (!inside(r)) bad.push('out: ' + name(n) + ' ' + Math.round(r.left) + ',' + Math.round(r.top) + ' to ' + Math.round(r.right) + ',' + Math.round(r.bottom) + ' in ' + Math.round(box.left) + ',' + Math.round(box.top) + ' to ' + Math.round(box.right) + ',' + Math.round(box.bottom));
            // Clipped by its own scroll box while scrolled to: its rect is cut by an ancestor that scrolls.
            for (let a = n.parentElement; a && a !== card.parentElement; a = a.parentElement) {
              const cs = getComputedStyle(a);
              if (!/(auto|scroll|hidden)/.test(cs.overflowY) && !/(auto|scroll|hidden)/.test(cs.overflowX)) continue;
              const ar = a.getBoundingClientRect();
              if (r.top < ar.top - 1 || r.bottom > ar.bottom + 1 || r.left < ar.left - 1 || r.right > ar.right + 1) { bad.push('cut: ' + name(n) + ' by ' + (a.className.toString().slice(0, 20))); break; }
            }
          }
          // The rows: scroll the list a page at a time and check each drawn row (and a group header) the same way.
          const list = card.querySelector('.dc-find-list');
          let rows = 0;
          const heights = new Set();
          if (list && visible(list)) {
            const lr = () => list.getBoundingClientRect();
            const steps = Math.ceil(list.scrollHeight / Math.max(1, list.clientHeight)) + 1;
            for (let s = 0; s < steps; s += 1) {
              list.scrollTop = s * list.clientHeight * 0.9;
              await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
              for (const row of list.querySelectorAll('.dc-find-item')) {
                const r = row.getBoundingClientRect();
                const l = lr();
                if (r.top >= l.top - 1 && r.bottom <= l.bottom + 1) {
                  rows += 1;
                  heights.add(Math.round(r.height));
                  if (!inside(r)) bad.push('row out: ' + name(row));
                }
              }
            }
            const lrect = lr();
            if (!inside(lrect)) bad.push('list out');
          }
          return { bad, seen, rows, heights: [...heights], scrollable: list ? list.scrollHeight > list.clientHeight + 1 : false, listH: list ? Math.round(list.clientHeight) : 0 };
        })()`);
        check(reach.seen > 8 && reach.bad.length === 0, `${tag}: ${reach.seen} controls and notes lie inside the card once scrolled to${reach.bad.length ? `; PROBLEMS: ${reach.bad.slice(0, 6).join(' | ')}` : ''}`);
        check(reach.rows >= Math.min(one.places, 1) && reach.bad.length === 0, `${tag}: result rows lie inside the card (${reach.rows} rows seen, heights ${reach.heights.join(',')}, list ${reach.listH} px, scrolls ${reach.scrollable})`);
        if (one.places > 10) check(reach.scrollable, `${tag}: many results scroll inside their own box`);
        check(reach.heights.every((h) => h >= 44), `${tag}: every result row is a 44 px target (${reach.heights.join(',')})`);

        // 5. every control is a 44 px target on a phone, in either direction
        const small = await p.guest(`return [...doc.querySelectorAll('${BAR} button, ${BAR} select, ${BAR} input')].filter((n) => n.getClientRects().length > 0 && !n.closest('[hidden]')).map((n) => { const r = n.getBoundingClientRect(); return { t: (n.getAttribute('aria-label') || n.textContent || n.className).toString().trim().slice(0, 20), w: Math.round(r.width), h: Math.round(r.height) }; }).filter((n) => n.h < 43.5 || n.w < 43.5)`);
        check(small.length === 0, `${tag}: every field and button is a 44 px target${small.length ? `; small: ${JSON.stringify(small)}` : ''}`);

        // 6. the title, Close and the Find field stay in view with the controls (and the whole card) scrolled to the end
        const pinned = await p.guest(`return (async () => {
          const card = doc.querySelector('${BAR}');
          for (const n of [card, card.querySelector('.dc-find-side')]) if (n) n.scrollTop = n.scrollHeight;
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const box = card.getBoundingClientRect();
          const where = (sel) => { const n = card.querySelector(sel); if (!n) return null; const r = n.getBoundingClientRect(); return { in: r.top >= box.top - 1 && r.bottom <= box.bottom + 1 && r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= 0 && r.bottom <= innerHeight, y: Math.round(r.top - box.top) }; };
          const scrolled = [card, card.querySelector('.dc-find-side')].some((n) => n && n.scrollTop > 0);
          return { close: where('.dc-find-close'), title: where('.dc-find-title'), field: where('.dc-find-input[data-find=find]'), scrolled };
        })()`);
        check(pinned.close?.in && pinned.title?.in && pinned.field?.in, `${tag}: the title, Close and the Find field are in view at the end of the controls (close ${JSON.stringify(pinned.close)}, field ${JSON.stringify(pinned.field)}, scrolled ${pinned.scrolled})`);
        await p.shot(`${tag}-2-scrolled`);

        // 7. many results: the last one can be reached and tapped with a finger
        if (one.places > 10) {
          const at = await p.guest(`return (async () => {
            const list = doc.querySelector('.dc-find-list');
            list.scrollTop = list.scrollHeight;
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const rows = [...list.querySelectorAll('.dc-find-item')];
            const last = rows[rows.length - 1];
            const r = last.getBoundingClientRect();
            const l = list.getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2, whole: r.top >= l.top - 1 && r.bottom <= l.bottom + 1, step: last.dataset.step, hitsRow: doc.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.dc-find-item') === last };
          })()`);
          check(at.whole && at.hitsRow && at.step === String(one.places - 1), `${tag}: the last of the results is in view and nothing is over it (step ${at.step} of ${one.places}, whole ${at.whole}, on top ${at.hitsRow})`);
          await p.tap(at.x, at.y);
          await p.settle(500);
          check((await p.guest(`return doc.querySelector('.dc-find-item[aria-selected=true]')?.dataset.step ?? null`)) === String(one.places - 1), `${tag}: a tap on the last result picks it`);
          check((await p.guest(`return doc.querySelector('.dc-find-position')?.textContent ?? ''`)).startsWith(`${one.places} of ${one.places}`), `${tag}: the stepper says ${one.places} of ${one.places}`);
        } else {
          const at = await p.guest(`const r = doc.querySelector('.dc-find-item').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }`);
          await p.tap(at.x, at.y);
          await p.settle(400);
          check((await p.guest(`return doc.querySelector('.dc-find-item[aria-selected=true]')?.dataset.step ?? null`)) === '0', `${tag}: a tap on the one result picks it`);
        }

        // 8. Replace is off on a phone and says why, in view inside the card
        check(await p.guest(`const n = doc.querySelector('.dc-find-note'); return !!n && !n.hidden && n.textContent.includes('computer')`), `${tag}: the note says replacing is on a computer`);

        // 9. one tap on Close gives the wall and the message box back; the second tap opens the message box
        const closeAt = await p.guest(`const r = doc.querySelector('.dc-find-close').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, onTop: doc.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.dc-find-close') !== null }`);
        check(closeAt.onTop, `${tag}: Close can be tapped (nothing is over it)`);
        await p.tap(closeAt.x, closeAt.y);
        await p.settle(500);
        check(await p.guest(`const n = doc.querySelector('${BAR}'); return !n || n.hidden || n.getClientRects().length === 0`), `${tag}: one tap on Close shuts the card`);
        const stageAfter = await rects('.dc-stage');
        const askAfter = await rects('.dc-ask');
        check(stageAfter !== null && Math.abs(stageAfter.h - stageBefore.h) <= 1, `${tag}: the wall has all its room again (${Math.round(stageAfter?.h ?? 0)} of ${Math.round(stageBefore.h)} px)`);
        check(askAfter !== null && askAfter.h > 40, `${tag}: the message box is back (${Math.round(askAfter?.h ?? 0)} px)`);
        if (askAfter !== null) {
          const box = await rects('.dc-ask-input');
          if (box !== null) await p.tap(box.x + box.w / 2, box.y + box.h / 2);
          await p.settle(300);
          check(await p.guest(`return doc.activeElement?.classList.contains('dc-ask-input') === true`), `${tag}: a second tap puts the cursor in the message box`);
        }
        await p.shot(`${tag}-3-closed`);
        await p.close();
      }
    }
  }
};
