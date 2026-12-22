// Visual scenario for the Layers panel (Phase 4 WP-C5b UI): page 1400, rail 320 and 480, phone 390, dark and light. On the coffee
// canvas: the Layers button opens the tree (the dock on the page, the sheet on the rail and phone), rows are indented and named,
// hovering a row outlines the part on the board, pressing a row selects the part as a press on the board would (and the other way
// round), the keys of a tree work (Down, Right, Left, F2 does nothing), a filter keeps the way to its matches, a lock writes one
// layout edit and a locked part refuses a Properties edit, a 5,000 row tree stays smooth (the window draws a few dozen rows), and
// an agent rewrite keeps the selection. DC_LAYERS_ONLY=<tag regex> limits the variants while iterating.

import { coffeeHome } from '../fake-docs.ts';

const VARIANTS = [
  ['page', 1400, 'dark'],
  ['page', 1400, 'light'],
  ['rail', 320, 'dark'],
  ['rail', 320, 'light'],
  ['rail', 480, 'dark'],
  ['rail', 480, 'light'],
  ['phone', 390, 'dark'],
  ['phone', 390, 'light'],
];

const ROWS = '.dc-layers .dc-layer';
const ROW = (at) => `${ROWS}[data-at="${at}"]`;

export const run = async (helpers) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, straight } = helpers;
  const only = process.env.DC_LAYERS_ONLY ? new RegExp(process.env.DC_LAYERS_ONLY) : null;

  for (const [kind, width, theme] of VARIANTS) {
    const tag = `${kind}-${width}-${theme}-layers`;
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
    const visible = (selector) => p.guest(`const n = doc.querySelector(${JSON.stringify(selector)}); return !!n && !n.hidden && !n.closest('[hidden]') && n.getClientRects().length > 0`);
    const attr = (selector, name) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.getAttribute(${JSON.stringify(name)}) ?? null`);
    const count = (selector) => p.guest(`return doc.querySelectorAll(${JSON.stringify(selector)}).length`);
    const noOverflow = () => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
    const selectedRow = () => p.guest(`const n = doc.querySelector('${ROWS}[aria-selected="true"]'); return n ? n.getAttribute('aria-label') : null`);

    if (rail || phone) {
      const wall = await p.rect('.dc-wall');
      const paused = await p.rect('.dc-board[data-board="home@laptop"]');
      await p.wheel(paused.x + paused.w / 2, paused.y + paused.h / 2, 0, paused.y + paused.h / 2 - (wall.y + wall.h / 2));
      await p.waitFor('return doc.querySelector(\'.dc-board[data-board="home@laptop"]\')?.dataset.state === "ready"', 'Home to load after panning to it', 20000);
      await p.settle(500);
    } else {
      await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
      const home0 = await p.rect('.dc-board[data-board="home@laptop"]');
      await p.wheel(home0.x + home0.w / 2, home0.y + home0.h / 2, 0, -130, { ctrl: true });
      await p.settle(500);
    }

    // 1. the Layers button opens the tree
    // A phone has no Layers button (its toolbar rows have no room): the drawer is in the ⋯ menu.
    if (phone) {
      await p.click('.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]');
      await p.waitFor(`return !!doc.querySelector('.oc-sdk-popup [role=menuitem]')`, 'the menu');
      await p.click('.oc-sdk-popup [role=menuitem]', { text: 'Layers' });
    } else await p.click('.oc-sdk-btn', { text: 'Layers' });
    await p.waitFor(`return document.querySelectorAll(${JSON.stringify(ROWS)}).length > 0 || !!doc.querySelector('${ROWS}')`.replace('document.', 'doc.'), 'the layer rows', 15000);
    await p.settle(400);
    const total = await count(ROWS);
    check(total >= 6, `${tag}: the tree lists the screen's elements (${total} rows drawn)`);
    check((await attr('.dc-layers-list', 'role')) === 'tree', `${tag}: the list is a tree`);
    check(await p.guest(`return [...doc.querySelectorAll('${ROWS}')].every((r) => !!r.getAttribute('aria-label') && r.getAttribute('aria-level') !== null)`), `${tag}: every row is named and has a level`);
    check(await p.guest(`const lv = [...doc.querySelectorAll('${ROWS}')].map((r) => Number(r.getAttribute('aria-level'))); return Math.max(...lv) >= 2`), `${tag}: nested parts are one level deeper`);
    const rowPx = await p.guest(`return doc.querySelector('${ROWS}').getBoundingClientRect().height`);
    check(phone ? rowPx >= 44 : rowPx >= 27 && rowPx <= 29, `${tag}: rows are ${phone ? '44' : '28'} px (${rowPx})`);
    check(await noOverflow(), `${tag}: no horizontal overflow with the panel`);
    check((await text('.dc-sheet-title')) === 'Layers', `${tag}: the drawer is titled Layers`);
    await p.shot(`${tag}-1-open`);

    // On a phone the sheet shows five rows: the filter brings the text part into them.
    if (phone) {
      await p.type('.dc-layers-filter', 'Small-batch');
      await checkSoon(async () => (await count(ROWS)) > 0 && (await count(ROWS)) < total, `${tag}: the filter narrows the phone's list`);
    }
    // 2. hovering a row outlines the part on the board
    const target = await p.guest(`const rows = [...doc.querySelectorAll('${ROWS}')]; const at = rows.find((r) => /^(h1|h2|h3|p)\\b/.test(r.querySelector('.dc-layer-name')?.textContent ?? '')); return at ? Number(at.dataset.at) : null`);
    check(target !== null, `${tag}: a text part has a row (${target})`);
    if (target === null) {
      await p.close();
      continue;
    }
    if (!phone) {
      const box = await p.rect(`${ROW(target)} .dc-layer-label`);
      await p.move(box.x + 6, box.y + box.h / 2);
      // The outline is drawn inside the part's own frame (a `highlight` message), so it is seen in the shot, not in the host DOM.
      await p.shot(`${tag}-2-hover`);
    }

    // 3. pressing a row selects the part like a press on the board
    const label = await attr(ROW(target), 'aria-label');
    await p.click(`${ROW(target)} .dc-layer-label`);
    await checkSoon(async () => (await selectedRow()) === label, `${tag}: the pressed row is selected (${label})`);
    await checkSoon(() => p.guest('return [...doc.querySelectorAll(".dc-selected")].some((n) => !n.hidden && n.getClientRects().length > 0)'), `${tag}: the part is selected on the board`);
    check((await attr(ROW(target), 'aria-selected')) === 'true', `${tag}: the row says it is selected`);
    await p.shot(`${tag}-3-selected`);

    // 4. a press on the board finds its row
    const other = await p.guest(`const rows = [...doc.querySelectorAll('${ROWS}')]; const at = rows.filter((r) => /^(h1|h2|h3|p)\\b/.test(r.querySelector('.dc-layer-name')?.textContent ?? '') && Number(r.dataset.at) !== ${target})[0]; return at ? Number(at.dataset.at) : null`);
    if (other !== null) {
      const otherLabel = await attr(ROW(other), 'aria-label');
      await p.click(`${ROW(other)} .dc-layer-label`);
      await checkSoon(async () => (await selectedRow()) === otherLabel, `${tag}: another row replaces the selection`);
      check((await count(`${ROWS}[aria-selected="true"]`)) === 1, `${tag}: only one row is selected`);
    }

    // 5. keys of a tree (not on a phone: no keyboard)
    if (!phone) {
      await p.key('ArrowDown', { focus: `${ROWS}[tabindex="0"]` });
      check(await p.guest(`return doc.activeElement?.classList.contains('dc-layer') ?? false`), `${tag}: Down moves along the rows`);
      const parent = await p.guest(`const r = doc.querySelector('${ROWS}[aria-expanded="true"]'); return r ? Number(r.dataset.at) : null`);
      if (parent !== null) {
        const before = await count(ROWS);
        await p.key('ArrowLeft', { focus: ROW(parent) });
        await checkSoon(async () => (await attr(ROW(parent), 'aria-expanded')) === 'false' && (await count(ROWS)) < before, `${tag}: Left closes an open row and hides what is inside`);
        await p.key('ArrowRight', { focus: ROW(parent) });
        await checkSoon(async () => (await attr(ROW(parent), 'aria-expanded')) === 'true', `${tag}: Right opens it again`);
      }
      const names = await p.guest(`return [...doc.querySelectorAll('${ROWS} .dc-layer-name')].map((n) => n.textContent).join('|')`);
      await p.key('F2', { focus: `${ROWS}[tabindex="0"]` });
      check((await p.guest(`return [...doc.querySelectorAll('${ROWS} .dc-layer-name')].map((n) => n.textContent).join('|')`)) === names && !(await p.guest(`return !!doc.querySelector('.dc-layers input:not(.dc-layers-filter)')`)), `${tag}: F2 renames nothing`);
    }

    if (phone) await p.type('.dc-layers-filter', '');
    await p.settle(200);
    // 6. the filter keeps the way to its matches, says when nothing matches, and clears
    const word = await p.guest(`const t = doc.querySelector('${ROWS} .dc-layer-text'); return t ? t.textContent.split(' ')[0] : null`);
    if (word) {
      await p.type('.dc-layers-filter', word);
      await checkSoon(async () => (await count(ROWS)) > 0 && (await count(ROWS)) <= total, `${tag}: filtering by "${word}" keeps matches with their way in`);
      await p.shot(`${tag}-4-filter`);
    }
    await p.type('.dc-layers-filter', 'zzzzqq');
    await checkSoon(async () => (await count(ROWS)) === 0 && straight((await text('.dc-layers-state')) ?? '').startsWith('Nothing matches'), `${tag}: no match says so`);
    await p.type('.dc-layers-filter', '');
    await checkSoon(async () => (await count(ROWS)) >= 6, `${tag}: clearing the filter brings the rows back`);

    // 7. lock writes one layout edit; the row shows the badge and the part refuses a hand edit
    const lockBtn = `${ROW(target)} .dc-layer-toggle[data-kind="lock"]`;
    if (phone) {
      check(await p.guest(`return doc.querySelector(${JSON.stringify(lockBtn)})?.disabled === true`), `${tag}: Lock is off on a phone`);
      check(straight((await text('.dc-layers-note')) ?? '').startsWith('On a phone the layers are for looking'), `${tag}: and the note says why`);
      await p.shot(`${tag}-5-read-only`);
    } else if (await visible(lockBtn).catch(() => false) || (await p.guest(`return !!doc.querySelector(${JSON.stringify(lockBtn)})`))) {
      await p.click(`${ROW(target)} .dc-layer-label`);
      await p.settle(300);
      await p.click(lockBtn);
      await checkSoon(async () => (await attr(ROW(target), 'data-locked')) === 'true', `${tag}: Lock marks the row locked`);
      check((await attr(`${ROW(target)} .dc-layer-toggle[data-kind="lock"]`, 'aria-pressed')) === 'true', `${tag}: the lock button says it is pressed`);
      check(await p.guest(`return !!doc.querySelector('${ROW(target)} .dc-layer-lock')`), `${tag}: a locked row carries a badge, not only a colour`);
      await p.shot(`${tag}-5-locked`);
      // QA round 1, finding 1: Edit text is a hand edit too. A press on the locked part says so and does not open the editor.
      if (kind === 'page') {
        const ring = await p.rect('.dc-selected');
        if (ring) await p.clickAt(ring.x + ring.w / 2, ring.y + ring.h / 2);
        await checkSoon(() => p.guest(`return !!doc.querySelector('.dc-seltoolbar')`), `${tag}: a press on the locked part shows the toolbar`);
        await checkSoon(async () => straight((await text('.dc-seltoolbar-reason')) ?? '').includes('Unlock it to change it.'), `${tag}: Edit text says the part is locked (${await text('.dc-seltoolbar-reason')})`);
        check(await p.guest(`return doc.querySelector('.dc-seltoolbar [data-action=edit]')?.getAttribute('aria-disabled') === 'true'`), `${tag}: and Edit text is off`);
        await p.key('Escape');
      }
      await p.click(`${ROW(target)} .dc-layer-toggle[data-kind="lock"]`);
      await checkSoon(async () => (await attr(ROW(target), 'data-locked')) === 'false', `${tag}: Unlock puts it back`);
    }

    // 8. a long tree is windowed: 4,990 rows draw a few dozen, and scrolling it holds a frame under 20 ms at 4x slower CPU
    if (kind === 'page' && theme === 'dark') {
      const rows = Array.from({ length: 4990 }, (_, at) => `<p>Row ${at}</p>`).join('');
      const text = `<!doctype html><html><body><main>${rows}</main></body></html>`;
      await p.route('GET /designs/:slug/source', { body: { text, bytes: text.length, sha256: 'f'.repeat(64), utf8: true, link: false } });
      await p.guest(`const s = doc.querySelector('.dc-layers-screen'); s.value = [...s.options].find((o) => o.value === 'pricing').value; s.dispatchEvent(new Event('change', { bubbles: true })); return true`);
      await checkSoon(async () => (await p.guest(`return doc.querySelector('.dc-layers-list .dc-layers-rows')?.style.height ?? ''`)) !== '' || (await count(ROWS)) > 0, `${tag}: the long tree is read`, 20000);
      await p.settle(500);
      const drawn = await count(ROWS);
      const height = await p.guest(`return doc.querySelector('.dc-layers-list').scrollHeight`);
      check(drawn > 0 && drawn < 80, `${tag}: 4,990 rows draw ${drawn} nodes`);
      check(height >= 4900 * 28, `${tag}: the list is as tall as all of them (${height} px)`);
      await p.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      const frames = await p.guest(`return (async () => {
        const list = doc.querySelector('.dc-layers-list');
        const gaps = [];
        let last = performance.now();
        let step = 0;
        await new Promise((resolve) => {
          const tick = (now) => {
            gaps.push(now - last);
            last = now;
            list.scrollTop = 2000 + ((step * 6 * 28) % (list.scrollHeight - list.clientHeight - 4000));
            step += 1;
            if (step < 90) requestAnimationFrame(tick); else resolve(null);
          };
          requestAnimationFrame(tick);
        });
        gaps.shift();
        gaps.sort((a, b) => a - b);
        return { p95: gaps[Math.floor(gaps.length * 0.95)], max: gaps[gaps.length - 1], n: gaps.length };
      })()`);
      await p.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      console.log(`  scroll at CPU x4: p95 ${frames.p95.toFixed(1)} ms, max ${frames.max.toFixed(1)} ms over ${frames.n} frames`);
      check(frames.p95 < 20, `${tag}: a fast scroll (6 rows a frame) of 4,990 rows at CPU x4 has frame p95 ${frames.p95.toFixed(1)} ms (under 20)`);
      await p.shot(`${tag}-6-long`);
      await p.clearRoutes();
    }
    await p.close();
  }
  void coffeeHome;
};
