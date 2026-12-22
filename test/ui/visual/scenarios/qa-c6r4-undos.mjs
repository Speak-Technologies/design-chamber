// QA round 4 of WP-C6 UI: the find card's strip has an Undo of its own, beside the wall's Ctrl/Cmd+Z slot and every other notice's Undo. On the REAL
// built service (`node test/ui/visual/live-run.mjs qa-c6r4-undos --out <scratch folder>`; it skips itself without DC_LIVE_*). Each case presses the strip's
// Undo when it is late, stale or not the newest edit, and compares the files on disk byte for byte: it may only ever put back its own edit, or refuse.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const SLUG = 'live-coffee';
const FILES = ['home', 'pricing', 'checkout'];
const MENU = '.oc-sdk-popup';
const STRIP = '.dc-find-toast';

export const run = async (h) => {
  if (!process.env.DC_LIVE_PORT || !process.env.DC_LIVE_TOKEN || !process.env.DC_LIVE_ROOT) {
    console.log('qa-c6r4-undos: DC_LIVE_PORT, DC_LIVE_TOKEN and DC_LIVE_ROOT are not set, skipping');
    return;
  }
  const { check, checkSoon, straight } = h;
  const fileOf = (name) => path.join(process.env.DC_LIVE_ROOT, SLUG, 'screens', `${name}.html`);
  const disk = async () => Object.fromEntries(await Promise.all(FILES.map(async (name) => [name, await readFile(fileOf(name), 'utf8')])));
  const same = (a, b) => FILES.every((name) => a[name] === b[name]);
  const guides = () => readFile(path.join(process.env.DC_LIVE_ROOT, SLUG, 'layout.json'), 'utf8').then((text) => JSON.parse(text).guides ?? {}, () => ({}));
  const p = await h.openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label: 'c6r4-undos', query: '&live=1&session=ses_live' });
  const text = async (selector) => straight((await p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? ''`)) ?? '');
  const openDesign = async () => {
    await p.click(`.dc-card[data-slug="${SLUG}"] .dc-card-main, .dc-row[data-slug="${SLUG}"] .dc-row-main`);
    await h.wallReady(p, 3);
    await p.settle(900);
  };
  const openFind = async () => {
    await p.click('.dc-find-button');
    await p.waitFor(`return !!doc.querySelector('.dc-find') && !doc.querySelector('.dc-find').hidden`, 'the Find card');
  };
  const search = async (find, replace) => {
    await p.type('.dc-find-input[data-find=find]', find);
    await p.type('.dc-find-input[data-find=replace]', replace);
    await p.settle(900);
    await p.waitFor(`return !doc.querySelector('.dc-find-all').disabled`, 'the search');
  };
  /** Step to a place and press Replace; answers the files before and after. */
  const replaceOne = async () => {
    const before = await disk();
    if (!/ of /.test(await text('.dc-find-position'))) await p.click('.dc-find-step[aria-label="Next match"]');
    await p.waitFor(`return !doc.querySelector('.dc-find-one').disabled`, 'Replace to be on');
    await p.click('.dc-find-one');
    await checkSoon(async () => !same(await disk(), before), '    (a Replace one reached the disk)');
    await p.settle(900);
    return { before, after: await disk() };
  };
  const pressUndo = async () => {
    await p.click(`${STRIP} button`, { text: 'Undo' });
    await p.settle(900);
  };
  const undoKey = async () => {
    await p.key('z', { code: 'KeyZ', ctrl: true, focus: '.dc-wall' });
    await p.settle(900);
  };
  const undoButtons = () => p.guest(`return doc.querySelectorAll('${STRIP} .dc-edit-notice button').length`);

  await p.waitFor('return doc.querySelectorAll(".dc-row[data-slug], .dc-card[data-slug]").length >= 1', 'the list', 30000);
  await h.thumbsReady(p);
  await openDesign();
  await openFind();
  await search('month', 'week');

  // 1. Replace, Ctrl+Z, then the strip's Undo: a stale one, refused, nothing written
  let e = await replaceOne();
  await undoKey();
  check(same(await disk(), e.before), '1. Ctrl+Z puts the file back');
  console.log(`  strip after Ctrl+Z: "${await text(STRIP)}"; the view's notices: "${await text('.dc-notices:not(.dc-find-toast)')}"`);
  await p.shot('1-after-key-undo');
  if ((await undoButtons()) > 0 && /Undo/.test(await text(`${STRIP} button`))) {
    await pressUndo();
    console.log(`  the stale Undo said: "${await text(STRIP)}"`);
    check(same(await disk(), e.before), '1. the strip Undo after Ctrl+Z writes nothing');
    await p.shot('1-stale-refused');
    await p.click(`${STRIP} button`, { text: 'Dismiss' });
    await p.settle(200);
    check((await text(STRIP)) === '', '1. Dismiss empties the strip');
  }

  // 2. Replace A, Ctrl+Z, Replace B: the strip's Undo is B's
  e = await replaceOne();
  const second = await replaceOne();
  check((await undoButtons()) === 1, `2. two Replaces leave one Undo (${await undoButtons()})`);
  await pressUndo();
  check(same(await disk(), second.before), '2. after a second Replace the strip Undo reverts the second only');
  // Now Ctrl+Z: the slot is empty, so the first one stays
  await undoKey();
  check(same(await disk(), second.before), '2. Ctrl+Z after the strip Undo does nothing more (one slot)');

  // 3. Replace one, then Replace all, then the strip's Undo: all of the second, none of the first
  const beforeAll = await disk();
  await p.waitFor(`return !doc.querySelector('.dc-find-all').disabled`, 'Replace all');
  await p.click('.dc-find-all');
  await checkSoon(async () => !same(await disk(), beforeAll), '3. Replace all reached the disk');
  await p.settle(900);
  await pressUndo();
  check(same(await disk(), beforeAll), '3. the strip Undo after Replace all puts back exactly what Replace all changed');

  // 4. Replace, the agent then writes the SAME file: refused, the agent's words stay
  e = await replaceOne();
  const touched = FILES.find((name) => e.before[name] !== e.after[name]);
  await writeFile(fileOf(touched), e.after[touched].replace('</body>', '<p>Agent was here</p></body>'));
  const agent = await disk();
  await p.settle(1500);
  await pressUndo();
  check(same(await disk(), agent), '4. the strip Undo never writes over what the agent wrote since');
  console.log(`  refused with: "${await text(STRIP)}"`);
  check(/changed after your edit/.test(await text(STRIP)), '4. and it says so');
  await p.shot('4-agent-refused');
  await p.click(`${STRIP} button`, { text: 'Dismiss' });

  // 5. Replace, the agent writes ANOTHER file: only the Replace goes back
  e = await replaceOne();
  const mine = FILES.find((name) => e.before[name] !== e.after[name]);
  const other = FILES.find((name) => name !== mine);
  await writeFile(fileOf(other), e.after[other].replace('</body>', '<p>Agent elsewhere</p></body>'));
  const elsewhere = await disk();
  await p.settle(1500);
  await pressUndo();
  const five = await disk();
  check(five[mine] === e.before[mine] && five[other] === elsewhere[other], "5. the strip Undo puts its own file back and leaves the agent's other file alone");

  // 6. Replace, then another hand edit (guides) with a notice of its own: two Undos on show, each undoes its own
  e = await replaceOne();
  await p.click('.dc-find-close');
  await p.settle(300);
  check((await undoButtons()) === 1, '6. closing Find keeps the strip and its Undo');
  await p.click('.dc-label-menu[aria-label^="Actions for screen Pricing"]');
  await p.click(`${MENU} [role=menuitem]`, { text: 'Show layout guides' });
  await checkSoon(async () => (await guides())['pricing@laptop'] !== undefined, '6. the guide is on disk');
  await p.settle(400);
  await p.shot('6-two-undos');
  await pressUndo();
  check(same(await disk(), e.before) && (await guides())['pricing@laptop'] !== undefined, '6. the older strip Undo reverts the Replace, not the newer guide');
  await undoKey();
  check(same(await disk(), e.before) && (await guides())['pricing@laptop'] === undefined, '6. and Ctrl+Z still has the guide to undo');

  // 7. an old version on show: Undo is off and says why
  await openFind();
  e = await replaceOne();
  await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Versions' });
  await p.waitFor('return !!doc.querySelector(".dc-version")', 'the versions list');
  await p.click('.dc-version .oc-sdk-btn', { text: 'View', nth: 0 });
  await p.waitFor('return !!doc.querySelector(".dc-viewing")', 'the viewing banner');
  await p.settle(300);
  const off = await p.guest(`const b = doc.querySelector('${STRIP} button'); return b ? { off: b.disabled, text: doc.querySelector('${STRIP}').textContent } : null`);
  console.log(`  viewing: ${JSON.stringify(off)}`);
  check(off === null || off.off, '7. the strip Undo is off while an old version is on show');
  await p.shot('7-viewing');
  check(same(await disk(), e.after), '7. nothing was written');

  // 8. leave the design with the strip on show: it goes with the view, and comes back with nothing
  const errors = await p.guest(`win.__qaTimers = 0; return doc.querySelectorAll('${STRIP}').length`);
  check(errors === 1, `8. one strip in the open design (${errors})`);
  await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Library' });
  await p.waitFor(`return !!doc.querySelector('.dc-card[data-slug="${SLUG}"], .dc-row[data-slug="${SLUG}"]')`, 'the list');
  check((await p.guest(`return doc.querySelectorAll('${STRIP}, .dc-find').length`)) === 0, '8. leaving the design removes the strip and the card');
  await openDesign();
  check((await p.guest(`return doc.querySelectorAll('${STRIP}').length`)) === 1 && (await text(STRIP)) === '', '8. back in the design there is one strip, empty');
  await undoKey();
  check(same(await disk(), e.after), '8. and Ctrl+Z undoes nothing from the last visit');
  await p.close();
};
