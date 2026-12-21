// Visual scenario: the Find card does not move when Replace answers (WP-C6 UI, browser-test fix, KI-242). The first Replace used to put the edit
// notice in the view's notices region above the wall, which pushed the whole card down (50 px on the page, 78 px in the rail), so a second press at the
// same spot landed on the card and did nothing. The notice now shows in a strip over the foot of the wall, out of the layout.
// With real mouse presses at ONE point: three presses replace three places (three edits sent), the Replace button and the card do not move or change size,
// the strip is seen and is a polite live region, nothing of it covers Replace, Replace all or the card's head, and its Undo is on top and works.
// DC_REPLACE_ONLY=<tag regex> limits the variants while iterating.

const VARIANTS = [
  ['page', 1400, 'dark'],
  ['page', 1400, 'light'],
  ['rail', 320, 'dark'],
  ['rail', 320, 'light'],
  ['rail', 480, 'dark'],
  ['rail', 480, 'light'],
];

const BAR = '.dc-find';
const EDITS = 'POST /designs/:slug/edits';

export const run = async (helpers) => {
  const { openPage, check, checkSoon, listReady, thumbsReady, wallReady, straight } = helpers;
  const only = process.env.DC_REPLACE_ONLY ? new RegExp(process.env.DC_REPLACE_ONLY) : null;

  for (const [kind, width, theme] of VARIANTS) {
    const tag = `${kind}-${width}-${theme}-stable`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const rail = kind === 'rail';
    const p = await openPage({ width, height: rail ? 780 : 900, surface: rail ? 'panel' : 'page', theme, label: tag });
    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p);
    await thumbsReady(p);
    await p.click(rail ? '.dc-row[data-slug="coffee-subscription"] .dc-row-main' : '.dc-card[data-slug="coffee-subscription"] .dc-card-main');
    await wallReady(p, rail ? 2 : 6);
    await p.settle(700);

    await p.click('.dc-find-button');
    await p.waitFor(`return !!doc.querySelector('${BAR}') && !doc.querySelector('${BAR}').hidden`, 'the Find card');
    await p.type('.dc-find-input[data-find=find]', 'bag');
    await checkSoon(async () => straight((await p.guest(`return doc.querySelector('.dc-find-live')?.textContent ?? ''`)) ?? '').startsWith('6 places'), `${tag}: six places found`, 15000);
    await p.type('.dc-find-input[data-find=replace]', 'bags');
    await p.settle(400);
    // The step is on the first place; the Replace button waits for it.
    await p.click('.dc-find-step[aria-label="Next match"]');
    await p.waitFor(`return !doc.querySelector('.dc-find-one').disabled`, 'Replace to be on', 8000);
    await p.settle(300);

    const geometry = () => p.guest(`const b = doc.querySelector('.dc-find-one').getBoundingClientRect(); const a = doc.querySelector('.dc-find-all').getBoundingClientRect(); const c = doc.querySelector('${BAR}').getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, ay: a.y, cy: c.y, ch: c.height, cx: c.x, cw: c.width, wall: doc.querySelector('.dc-stage').getBoundingClientRect().y }`);
    const start = await geometry();
    const px = start.x + start.w / 2;
    const py = start.y + start.h / 2;
    const edits0 = await p.routeHits(EDITS);
    await p.shot(`${tag}-0-start`);
    console.log(`  Replace at ${Math.round(px)},${Math.round(py)}`);

    for (let press = 1; press <= 3; press += 1) {
      // A press on a button that is off (the list is being found again) does nothing by design, as a person waits for it.
      await p.waitFor(`return !doc.querySelector('.dc-find-one').disabled`, `Replace to be on before press ${press}`, 8000);
      const under = await p.guest(`return doc.elementFromPoint(${px}, ${py})?.closest('.dc-find-one') !== null`);
      check(under, `${tag}: before press ${press} the Replace button is under the pointer`);
      await p.clickAt(px, py);
      await checkSoon(async () => (await p.routeHits(EDITS)) === edits0 + press, `${tag}: press ${press} sends one edit (${(await p.routeHits(EDITS)) - edits0} sent)`, 8000);
      await p.settle(300);
      const now = await geometry();
      check(Math.abs(now.y - start.y) <= 1 && Math.abs(now.x - start.x) <= 1, `${tag}: after press ${press} the Replace button is where it was (dy ${Math.round(now.y - start.y)}, dx ${Math.round(now.x - start.x)})`);
      check(Math.abs(now.ay - start.ay) <= 1, `${tag}: Replace all has not moved either (dy ${Math.round(now.ay - start.ay)})`);
      check(Math.abs(now.cy - start.cy) <= 1 && Math.abs(now.ch - start.ch) <= 1 && Math.abs(now.cw - start.cw) <= 1 && Math.abs(now.cx - start.cx) <= 1, `${tag}: after press ${press} the card has not moved or changed size (dy ${Math.round(now.cy - start.cy)}, height ${Math.round(now.ch - start.ch)})`);
      check(Math.abs(now.wall - start.wall) <= 1, `${tag}: the wall has not moved (dy ${Math.round(now.wall - start.wall)})`);
      if (press === 1) await p.shot(`${tag}-1-after-first`);
    }
    check((await p.routeHits(EDITS)) - edits0 === 3, `${tag}: three presses at one point made three edits (${(await p.routeHits(EDITS)) - edits0})`);
    await p.shot(`${tag}-2-after-three`);

    // The notice: seen, read out, out of the way, and its Undo is the thing on top at its own place.
    const toast = await p.guest(`const t = doc.querySelector('.dc-find-toast'); if (!t) return null; const n = t.querySelector('.dc-edit-notice'); const r = t.getBoundingClientRect(); const box = (sel) => { const b = doc.querySelector(sel).getBoundingClientRect(); return { x: b.x, y: b.y, r: b.right, b: b.bottom }; }; const hit = (b) => r.left < b.r && r.right > b.x && r.top < b.b && r.bottom > b.y; const undo = [...t.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Undo'); const ur = undo?.getBoundingClientRect(); return { live: t.getAttribute('aria-live'), text: n?.textContent ?? '', visible: r.width > 0 && r.height > 0, inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, overOne: hit(box('.dc-find-one')), overAll: hit(box('.dc-find-all')), overHead: hit(box('.dc-find-head')), overField: hit(box('.dc-find-input[data-find=find]')), undo: ur ? { x: ur.x + ur.width / 2, y: ur.y + ur.height / 2, onTop: doc.elementFromPoint(ur.x + ur.width / 2, ur.y + ur.height / 2)?.closest('button') === undo, h: ur.height } : null, inNotices: !!doc.querySelector('.dc-notices:not(.dc-find-toast) .dc-edit-notice') }`);
    check(toast !== null && toast.visible && toast.inside && /Replaced/.test(toast.text), `${tag}: the notice is on screen and says what happened (${straight(toast?.text ?? '').slice(0, 60)})`);
    check(toast.live === 'polite', `${tag}: the notice is a polite live region (${toast.live})`);
    check(!toast.overOne && !toast.overAll && !toast.overHead && !toast.overField, `${tag}: the notice covers neither Replace, Replace all, the title nor the Find field (${JSON.stringify({ one: toast.overOne, all: toast.overAll, head: toast.overHead, field: toast.overField })})`);
    check(!toast.inNotices, `${tag}: it is not in the notices region above the wall`);
    check(toast.undo !== null && toast.undo.onTop, `${tag}: Undo is on top where it is drawn`);
    if (toast.undo !== null) {
      const undone0 = await p.routeHits('POST /designs/:slug/edits/:id/undo').catch(() => 0);
      await p.clickAt(toast.undo.x, toast.undo.y);
      await checkSoon(async () => /Undone/.test(await p.guest(`return doc.querySelector('.dc-find-toast')?.textContent ?? ''`)), `${tag}: Undo works and says Undone`, 8000);
      void undone0;
      const after = await geometry();
      check(Math.abs(after.y - start.y) <= 1 && Math.abs(after.cy - start.cy) <= 1, `${tag}: after Undo the card is still where it was (dy ${Math.round(after.cy - start.cy)})`);
    }
    await p.shot(`${tag}-3-after-undo`);
    await p.close();
  }
};
