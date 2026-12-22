// WP-C6 UI on the REAL built service (`?live=1`), on a scratch designs root a runner made (it does nothing unless DC_LIVE_PORT, DC_LIVE_TOKEN and
// DC_LIVE_ROOT are set; the runner is `node test/ui/visual/live-run.mjs c6-ui-live --out <scratch folder>`, which seeds the design `live-coffee` with Home, Pricing and Checkout).
// It proves the wire, not the look: Find "month" (6 places on 3 screens) and Replace all with "week", the three files on disk, Undo puts every file
// back byte for byte; Link to… on a Home paragraph writes data-dc-goto and Show links draws a line for it; Show layout guides writes
// layout.json `guides` and Hide takes the key away.
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const SESSION = 'ses_live';
const SLUG = 'live-coffee';
const FILES = ['home', 'pricing', 'checkout'];
const MENU = '.oc-sdk-popup';
const TOOLBAR = '.dc-seltoolbar';

export const run = async (h) => {
  if (!process.env.DC_LIVE_PORT || !process.env.DC_LIVE_TOKEN || !process.env.DC_LIVE_ROOT) {
    console.log('c6-ui-live: DC_LIVE_PORT, DC_LIVE_TOKEN and DC_LIVE_ROOT are not set, skipping');
    return;
  }
  const { check, checkSoon, straight } = h;
  const read = (name) => readFile(path.join(process.env.DC_LIVE_ROOT, SLUG, 'screens', `${name}.html`), 'utf8');
  const readLayout = () => readFile(path.join(process.env.DC_LIVE_ROOT, SLUG, 'layout.json'), 'utf8').then((text) => JSON.parse(text), () => null);
  const original = Object.fromEntries(await Promise.all(FILES.map(async (name) => [name, await read(name)])));
  const p = await h.openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label: 'c6-live', query: `&live=1&session=${SESSION}` });
  const text = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? null`);
  const count = (selector) => p.guest(`return doc.querySelectorAll(${JSON.stringify(selector)}).length`);
  await p.waitFor('return doc.querySelectorAll(".dc-row[data-slug], .dc-card[data-slug]").length >= 1', 'the list', 30000);
  await h.thumbsReady(p);
  await p.click(`.dc-card[data-slug="${SLUG}"] .dc-card-main, .dc-row[data-slug="${SLUG}"] .dc-row-main`);
  await h.wallReady(p, 3);
  await p.settle(900);
  await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
  await p.settle(600);

  // 1. Find and Replace all across three screens
  await p.click('.dc-find-button');
  await p.waitFor(`return !!doc.querySelector('.dc-find') && !doc.querySelector('.dc-find').hidden`, 'the Find bar');
  await p.guest(`const s = doc.querySelector('.dc-find-scope'); if (s) { s.value = [...s.options].find((o) => /wall/i.test(o.textContent))?.value ?? s.value; s.dispatchEvent(new Event('change', { bubbles: true })); } return true`);
  await p.type('.dc-find-input[data-find=find]', 'month');
  await checkSoon(async () => straight((await text('.dc-find-live')) ?? '') === '6 places on 3 screens', `live: the real sources have month in 6 places on 3 screens (${await text('.dc-find-live')})`, 20000);
  await p.type('.dc-find-input[data-find=replace]', 'week');
  await p.settle(300);
  check(straight((await text('.dc-find-all')) ?? '') === 'Replace all (6)', `live: the button says how many (${await text('.dc-find-all')})`);
  await p.click('.dc-find-all');
  await checkSoon(async () => straight((await text('.dc-edit-notice')) ?? '').includes('Replaced'), `live: the notice says it replaced (${await text('.dc-edit-notice')})`, 20000);
  const after = Object.fromEntries(await Promise.all(FILES.map(async (name) => [name, await read(name)])));
  const weeks = FILES.map((name) => (after[name].match(/week/g) ?? []).length);
  check(!FILES.some((name) => /month/.test(after[name].replace(/<title>.*<\/title>/, ''))) && weeks.join(',') === '3,3,1', `live: the three files on disk say week where they said month (week counts ${weeks.join(',')}; Home has the one in the heading)`);
  check(FILES.every((name) => after[name] === original[name].replaceAll('month', 'week')), 'live: each file is exactly the old file with month changed to week, nothing else moved');
  await p.shot('live-1-replaced');
  await p.click('.dc-edit-notice button', { text: 'Undo' });
  await checkSoon(async () => (await Promise.all(FILES.map(async (name) => (await read(name)) === original[name]))).every(Boolean), 'live: Undo puts all three files back byte for byte', 20000);
  await p.key('Escape', { focus: '.dc-find-input[data-find=find]' });
  await p.settle(500);

  // 2. Link to…: a Home paragraph, to Pricing
  const home = await p.rect('.dc-board[data-board="home@laptop"]');
  await p.wheel(home.x + 20, home.y + 20, 0, -400, { ctrl: true });
  await p.settle(700);
  const board = await p.rect('.dc-board[data-board="home@laptop"]');
  let picked = null;
  for (const fy of [0.1, 0.13, 0.16, 0.19, 0.07, 0.22, 0.25, 0.04, 0.3]) {
    for (const fx of [0.05, 0.1, 0.16, 0.24, 0.32]) {
      await p.clickAt(board.x + board.w * fx, board.y + board.h * fy);
      await p.settle(300);
      const name = await p.guest(`return doc.querySelector('${TOOLBAR} [role=toolbar]')?.getAttribute('aria-label') ?? null`);
      if (name && /^Actions for p '/.test(name)) { picked = name; break; }
    }
    if (picked) break;
  }
  check(picked !== null, `live: a click on a paragraph shows the toolbar (${picked})`);
  await p.waitFor(`return !!doc.querySelector('${TOOLBAR} [data-action=link]') && !doc.querySelector('${TOOLBAR} [data-action=link]').disabled`, 'Link to…');
  await p.click(`${TOOLBAR} [data-action=link]`);
  await p.waitFor(`return !!doc.querySelector('${MENU} [role=menuitem]')`, 'the screen list', 20000);
  const items = await p.guest(`return [...doc.querySelectorAll('${MENU} [role=menuitem]')].map((n) => n.textContent.trim())`);
  check(items.length === 3, `live: the list is the three screens (${items.join(' | ')})`);
  await p.click(`${MENU} [role=menuitem]`, { text: 'Pricing' });
  await checkSoon(async () => /data-dc-goto="pricing"/.test(await read('home')), 'live: Home now has data-dc-goto="pricing" on disk', 20000);
  const linked = await read('home');
  check((linked.match(/data-dc-goto/g) ?? []).length === 1 && linked.replace(/ data-dc-goto="pricing"/, '') === original.home, 'live: nothing else in the file moved');
  await checkSoon(async () => straight((await text('.dc-edit-notice')) ?? '').includes('Linked'), `live: the notice says it linked (${await text('.dc-edit-notice')})`);
  await p.shot('live-2-linked');
  // Show links draws a line for it
  await p.click('.dc-iconbtn[aria-label="More actions"]');
  await p.waitFor(`return !!doc.querySelector('${MENU} [role=menuitem]')`, 'the menu');
  await p.click(`${MENU} [role=menuitem]`, { text: 'Show links' });
  await checkSoon(async () => Number(await p.guest(`return doc.querySelector('.dc-links-svg')?.dataset.lines ?? 0`)) >= 1, `live: Show links draws a line for the real link (${await p.guest(`return doc.querySelector('.dc-links-svg')?.dataset.lines ?? 0`)})`, 20000);
  await p.shot('live-3-show-links');

  // 3. a guide
  await p.click('.dc-label-menu[aria-label^="Actions for screen Pricing"]');
  await p.waitFor(`return !!doc.querySelector('${MENU} [role=menuitem]')`, 'the screen menu');
  await p.click(`${MENU} [role=menuitem]`, { text: 'Show layout guides' });
  await checkSoon(async () => (await readLayout())?.guides?.['pricing@laptop'] !== undefined, 'live: layout.json now holds the guide for pricing@laptop', 20000);
  const guide = (await readLayout())?.guides?.['pricing@laptop'];
  check(guide && guide.columns === 12 && guide.gutter === 24 && guide.margin === 32, `live: with the default numbers (${JSON.stringify(guide)})`);
  check((await count('.dc-guides')) === 1, `live: the bands are drawn (${await count('.dc-guides')})`);
  await p.shot('live-4-guides');
  await p.settle(400);
  await p.click('.dc-label-menu[aria-label^="Actions for screen Pricing"]');
  await p.waitFor(`return !!doc.querySelector('${MENU} [role=menuitem]')`, 'the screen menu');
  await p.click(`${MENU} [role=menuitem]`, { text: 'Hide layout guides' });
  await checkSoon(async () => (await readLayout())?.guides?.['pricing@laptop'] === undefined, 'live: Hide takes the key out of layout.json', 20000);
  check((await count('.dc-guides')) === 0, 'live: and the bands are gone');
  await p.close();
};
