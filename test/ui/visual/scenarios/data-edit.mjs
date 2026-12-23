// Visual scenario for T13 (hand edits and comment pins on a data page): the real panel and page apps with the data type
// on (`?ship=data`) and the Store performance page of the fake data backend. Walks, at page 1400 (dark and light), rail
// 320 and 480 and the phone:
//   rename    double-click a title, type, Enter; Escape leaves it as it was
//   menu      the part's ⋯: Rename, Show as, Hide part, Move up and down, Comment, Download data (CSV), Ask the agent
//   comment   a comment typed while the agent writes the page is kept; the pin sits on its number
//   show as   a bar chart shown as a line keeps the pin on the same number
//   moved     a comment about a number that isn't there sits on the part and says "moved"
//   send      the list names each comment's part, point and value; Send goes to the chat
//   hide      Hide part offers Undo and the page's menu brings it back
// DATA_EDIT=<part> runs one part (development only).

const DATA = 'window.frames[0].__dcFake.data';
const PART = 'revenue-by-region';
const CARD = `.dc-data-part[data-part="${PART}"]`;

export const run = async ({ PHONE, openPage, check, checkSoon, sleep, menuItem }) => {
  const open = async ({ surface, width, height = 900, theme, label, device = null }) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=data', storage: { 'library-view:page': 'tiles' }, ...(device ? { device } : {}) });
    await p.host(`${DATA}.seed(); true`);
    await p.waitFor('return !!doc.querySelector(\'[data-slug="store-performance"]\')', 'the page in the library');
    await p.click('[data-slug="store-performance"] button');
    await p.waitFor(`return !!doc.querySelector('${CARD} .dc-data-mark')`, 'the bar chart', 20000);
    await sleep(400);
    return p;
  };
  const menu = async (p) => {
    await p.guest(`doc.querySelector('${CARD}').scrollIntoView({ block: 'center' }); return true`);
    await sleep(150);
    await p.click(`${CARD} .dc-data-part-more`);
    await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem], .dc-popup button")', 'the part menu');
    await sleep(200);
  };
  const items = (p) => p.guest('return [...doc.querySelectorAll(".dc-popup button")].map((n) => n.textContent.trim()).join("|")');
  const pick = async (p, text) => {
    await p.click('.dc-popup button', { text });
    await sleep(250);
  };
  const title = (p) => p.guest(`return doc.querySelector('${CARD} .dc-data-part-title').textContent`);
  const pins = (p) => p.guest('return [...doc.querySelectorAll(".dc-data-pin")].map((n) => `${n.textContent}:${n.dataset.detached}`).join("|")');
  const nearMark = (p) =>
    p.guest(`const pin = doc.querySelector(".dc-data-pin").getBoundingClientRect(); const at = { x: pin.left + pin.width / 2, y: pin.top + pin.height / 2 };
      return [...doc.querySelectorAll('${CARD} .dc-data-mark')].some((m) => { const r = m.getBoundingClientRect(); return Math.abs(r.left + r.width / 2 - at.x) < 3 && Math.abs(r.top - at.y) < 3; })`);

  const surfaces = [
    { name: 'page-1400', surface: 'page', width: 1400, themes: ['dark', 'light'] },
    { name: 'rail-320', surface: 'panel', width: 320, themes: ['light', 'dark'] },
    { name: 'rail-480', surface: 'panel', width: 480, themes: ['dark', 'light'] },
  ];

  for (const s of surfaces) {
    for (const theme of s.themes) {
      const tag = `${s.name}-${theme}-data-edit`;
      console.log(tag);
      const p = await open({ ...s, theme, label: tag });

      await menu(p);
      const listed = await items(p);
      for (const word of ['Rename', 'Show as', 'Hide part', 'Move up', 'Move down', 'Comment', 'Download data (CSV)', 'Ask the agent', 'Show rows']) check(listed.includes(word), `${tag}: the menu has ${word} (${listed})`);
      await p.shot(`${tag}-01-menu`);
      await p.key('Escape');
      await sleep(150);

      // Comment on the part's menu, typed while the agent writes the page.
      await menu(p);
      await pick(p, 'Comment');
      await p.waitFor('return !!doc.querySelector(".dc-data-pin-card textarea")', 'the composer');
      await p.type('.dc-data-pin-card textarea', 'Split this by month');
      await p.host(`${DATA}.agentWrite('store-performance', 'Store performance, updated'); true`);
      await sleep(900);
      check(await p.guest('return doc.querySelector(".dc-data-pin-card textarea")?.value === "Split this by month"'), `${tag}: typed words survive the agent writing the page`);
      await p.shot(`${tag}-02-composer`);
      await p.click('.dc-data-pin-card button', { text: 'Add comment' });
      await checkSoon(async () => (await pins(p)) === '1:false', `${tag}: the comment has a pin on its part`);

      // A comment on one number: right click a bar.
      await p.guest(`const m = doc.querySelectorAll('${CARD} .dc-data-mark')[2]; m.scrollIntoView({ block: 'center' }); m.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); return true`);
      await p.waitFor('return !!doc.querySelector(".dc-popup button")', 'the number menu');
      check((await items(p)).includes('Comment'), `${tag}: a number's menu has Comment`);
      await pick(p, 'Comment');
      await p.waitFor('return !!doc.querySelector(".dc-data-pin-card textarea")', 'the composer for a number');
      await p.type('.dc-data-pin-card textarea', 'Why so low?');
      await p.click('.dc-data-pin-card button', { text: 'Add comment' });
      await checkSoon(async () => (await pins(p)) === '1:false|2:false', `${tag}: two pins`);
      await sleep(300);
      await p.guest('const b = doc.querySelectorAll(".dc-data-pin")[1]; b.parentElement.prepend(b); return true');
      check(await nearMark(p), `${tag}: the second pin sits on its bar`);
      await p.shot(`${tag}-03-pins`);

      // Shown as a line, the pin stays on the same number.
      await menu(p);
      await pick(p, 'Show as');
      check((await items(p)).includes('Line chart'), `${tag}: Show as lists a line chart (${await items(p)})`);
      await pick(p, 'Line chart');
      await checkSoon(async () => (await p.guest(`return doc.querySelector('${CARD}').dataset.kind`)) === 'line', `${tag}: the part is a line chart now`);
      await sleep(700);
      check((await pins(p)).split('|').every((one) => one.endsWith(':false')), `${tag}: no pin says moved after Show as (${await pins(p)})`);
      await p.guest('const all = [...doc.querySelectorAll(".dc-data-pin")]; const b = all.find((n) => n.textContent === "2"); b.parentElement.prepend(b); return true');
      check(await nearMark(p), `${tag}: the second pin follows its point on the line`);
      await p.shot(`${tag}-04-line`);

      // A number that isn't there: the pin sits on the part and says moved.
      await p.host(`${DATA}.putComment('store-performance', { part: '${PART}', point: { series: 'Web', x: 'Antarctica', row: null }, label: 'Antarctica, Web' }, 'Where did this go?'); true`);
      await checkSoon(async () => (await pins(p)).includes('3:true'), `${tag}: the third pin is marked as moved (${await pins(p)})`);
      check(await p.guest('return doc.querySelector(".dc-data-pin-moved")?.textContent === "moved"'), `${tag}: it says moved in words`);
      await p.guest(`doc.querySelector('${CARD}').scrollIntoView({ block: 'center' }); return true`);
      await sleep(250);
      await p.shot(`${tag}-05-moved`);

      // A pin opens its thread.
      await p.click('.dc-data-pin[data-comment]', { text: '2' });
      await p.waitFor('return !!doc.querySelector(".dc-data-pin-card .dc-pin-badge")', 'the thread');
      await sleep(200);
      await p.shot(`${tag}-06-thread`);
      await p.key('Escape');
      await sleep(250);

      // The list, and Send.
      if (s.surface === 'page') await p.click('.dc-data-comments-btn');
      else {
        await p.click('.dc-data-bar button[aria-label="More actions"]');
        await sleep(250);
        await pick(p, 'Comments (3)');
      }
      await p.waitFor('return !!doc.querySelector(".dc-data-comments-sheet li")', 'the comments list');
      await sleep(350);
      const rows = await p.guest('return [...doc.querySelectorAll(".dc-data-comments-sheet .dc-comment-where")].map((n) => n.textContent).join("|")');
      check(rows.includes('Revenue by region and channel') && rows.includes('now ') && rows.includes('moved'), `${tag}: each row names its part, point and value (${rows})`);
      await p.shot(`${tag}-07-list`);
      await p.click('.dc-data-comments-sheet .dc-sheet-foot button');
      await checkSoon(async () => (await p.host(`${DATA}.commentLog('store-performance')`)).comments.every((c) => c.status === 'sent'), `${tag}: Send marks the comments sent`);
      await p.click('.dc-data-comments-sheet .dc-sheet-head button');
      await sleep(350);

      // Rename in place.
      await p.guest(`const t = doc.querySelector('${CARD} .dc-data-part-title'); t.scrollIntoView({ block: 'center' }); t.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return true`);
      await p.waitFor(`return !!doc.querySelector('${CARD} .dc-data-rename-field')`, 'the title field');
      await p.shot(`${tag}-08-rename`);
      await p.type(`${CARD} .dc-data-rename-field`, 'Orders by region');
      await p.key('Enter');
      await checkSoon(async () => (await title(p)) === 'Orders by region', `${tag}: the new title is saved`);
      check(!(await p.guest(`return !!doc.querySelector('${CARD} .dc-data-rename')`)), `${tag}: the field closes`);
      await p.guest(`doc.querySelector('${CARD} .dc-data-part-title').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return true`);
      await p.waitFor(`return !!doc.querySelector('${CARD} .dc-data-rename-field')`, 'the title field again');
      await p.type(`${CARD} .dc-data-rename-field`, 'Thrown away');
      await p.key('Escape');
      await sleep(250);
      check((await title(p)) === 'Orders by region', `${tag}: Escape keeps the old title`);

      // Hide, then bring it back from the page's menu.
      await menu(p);
      await pick(p, 'Hide part');
      await checkSoon(async () => !(await p.guest(`return !!doc.querySelector('${CARD}')`)), `${tag}: the part is hidden`);
      await sleep(300);
      await p.shot(`${tag}-09-hidden`);
      await p.click('.dc-data-bar button[aria-label="More actions"]');
      await sleep(250);
      check((await items(p)).includes('Show “Orders by region”'), `${tag}: the page's menu brings it back (${await items(p)})`);
      await p.click('.dc-popup button', { text: 'Show “Orders by region”' });
      await checkSoon(async () => p.guest(`return !!doc.querySelector('${CARD}')`), `${tag}: the part is back`);
      check(await p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth + 1'), `${tag}: the page does not scroll sideways`);
      await p.close();
    }
  }

  const tag = 'phone-dark-data-edit';
  console.log(tag);
  const p = await open({ surface: 'panel', ...PHONE, theme: 'dark', label: tag });
  await menu(p);
  check(await p.guest('return doc.querySelector(".dc-data-view").dataset.layout === "phone"'), `${tag}: the phone layout is on`);
  await p.shot(`${tag}-01-menu`);
  await pick(p, 'Comment');
  await p.waitFor('return !!doc.querySelector(".dc-data-pin-card textarea")', 'the composer on the phone');
  await sleep(300);
  await p.shot(`${tag}-02-composer`);
  check(await p.guest('const r = doc.querySelector(".dc-data-pin-card").getBoundingClientRect(); return doc.documentElement.clientHeight - r.bottom <= 12 && r.left >= 0 && r.right <= doc.documentElement.clientWidth'), `${tag}: the card sits on the bottom edge`);
  await p.type('.dc-data-pin-card textarea', 'Make this monthly');
  await p.click('.dc-data-pin-card button', { text: 'Add comment' });
  await checkSoon(async () => (await pins(p)) === '1:false', `${tag}: the pin is on its part`);
  await sleep(350);
  await p.shot(`${tag}-03-pin`);

  // A text part has no title row: its own ⋯ and a double-tap edit the words.
  const TEXT = '.dc-data-part[data-part="intro"]';
  await p.click('.dc-data-bar button[aria-label="Back to the list"]');
  await p.waitFor('return !!doc.querySelector(\'[data-slug="support-desk"]\')', 'the library again');
  await p.click('[data-slug="support-desk"] button');
  await p.waitFor(`return !!doc.querySelector('${TEXT} .dc-data-text')`, 'the text part', 20000);
  {
    await p.guest(`const t = doc.querySelector('${TEXT}'); t.scrollIntoView({ block: 'center' }); t.querySelector('.dc-data-part-body').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return true`);
    await p.waitFor(`return !!doc.querySelector('${TEXT} .dc-data-rename-field')`, 'the text field');
    await sleep(200);
    await p.shot(`${tag}-04-text`);
    check(await p.guest(`const b = doc.querySelector('${TEXT} .dc-data-rename-actions button:last-child'); const r = b.getBoundingClientRect(); return b.contains(doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))`), `${tag}: Save is not clipped by the small card`);
    await p.type(`${TEXT} .dc-data-rename-field`, 'Sales held up well.');
    await p.click(`${TEXT} .dc-data-rename-actions button`, { text: 'Save' });
    await checkSoon(async () => (await p.guest(`return doc.querySelector('${TEXT} .dc-data-rename') === null`)), `${tag}: the new words are saved and the field closes`);
    await sleep(300);
    await p.shot(`${tag}-05-text-saved`);
  }
  await p.close();
};
