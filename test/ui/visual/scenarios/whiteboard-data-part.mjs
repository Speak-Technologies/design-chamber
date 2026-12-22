// Visual scenario for data parts on a whiteboard (WP-D7, documentation/specs/phase-4-data-technical.md AD-D18), on the
// real editor over the fake board and data routes:
//   look     a number, a chart, a small one, a table with more rows than its box, a part that is gone, a page that is gone and a ref that is no
//            link, beside a sticky note; each picture is asked for once
//   open     Open on the toolbar and a double click open the data page
//   change   move, resize (one new picture, at the size it ends at), duplicate, delete, undo
//   paste    a part link pasted on the board; the same words with Ctrl+Shift+V stay words
//   follow   the page's data changes: one new picture for a burst; the part taken off the page: the sentence
//   present  the board in Present
//   box      Insert, Diagram or outline: the way in on a phone (rail 320 and 480 too)
// Light and dark. WB_PART=<part> runs one part (development only).

const ITEM = 'window.frames[0].__dcFake.whiteboards';
const DATA = 'window.frames[0].__dcFake.data';
const ED = 'win.__dcBoardEditor';
const PICTURE = 'GET /data/:slug/parts/:part/picture';
const LINK = 'dc-part:store-performance#revenue';

const part = (id, x, y, w, h, ref) => ({ id, type: 'data-part', x, y, w, h, ref });
const BOARD = JSON.stringify({
  schema: 'design-chamber/board@1',
  pages: [
    {
      id: 'p_data',
      title: 'Numbers',
      items: [
        { id: 'st_note', type: 'sticky', x: 0, y: 0, w: 200, h: 200, text: 'Ask why orders dipped' },
        part('dp_chart', 240, 0, 480, 320, 'store-performance#orders-by-day'),
        part('dp_number', 760, 0, 320, 200, 'store-performance#revenue'),
        part('dp_table', 1100, 0, 480, 320, 'store-performance#orders-table'),
        part('dp_small', 760, 230, 150, 90, 'store-performance#revenue'),
        part('dp_gone', 0, 360, 320, 200, 'store-performance#nothing-here'),
        part('dp_nopage', 360, 360, 320, 200, 'no-such-page#revenue'),
        part('dp_bad', 720, 360, 320, 200, '../../secret#revenue'),
      ],
    },
  ],
});

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.WB_PART ?? '';
  const wants = (name) => only === '' || only === name;

  const open = async (surface, width, height, theme, label, extra = {}) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' }, ...extra });
    await p.host(`${ITEM}.seed(); ${DATA}.seed(); ${ITEM}.agentWrite('blank-board', ${JSON.stringify(BOARD)}); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"blank-board\\"]")', 'the board in the library');
    await p.click('[data-slug="blank-board"] button');
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', 'the board to load');
    await sleep(500);
    return p;
  };
  const asked = (p) => p.routeHits(PICTURE);
  const file = async (p) => (await p.host(`${ITEM}.board('blank-board')`))?.pages?.[0]?.items ?? [];
  const frameOf = (p, id) => p.guest(`return JSON.parse(JSON.stringify(${ED}.view.itemFrame(${JSON.stringify(id)}) ?? null))`);
  const camera = async (p, box, pad = 70) => {
    await p.guest(`const v = ${ED}.view; const r = v.element.getBoundingClientRect(); const s = Math.min((r.width - 24) / ${box.w}, (r.height - ${2 * pad}) / ${box.h}, 1); v.setCamera({ x: r.width / 2 - ${box.x + box.w / 2} * s, y: r.height / 2 - ${box.y + box.h / 2} * s, scale: s }); return true`);
    await sleep(500);
  };
  const select = async (p, ...ids) => {
    await p.guest(`${ED}.view.setSelection(${JSON.stringify(ids)}); return true`);
    await sleep(250);
  };
  const at = (p, x, y) => p.guest(`const v = ${ED}.view; const s = v.toScreen({ x: ${x}, y: ${y} }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
  const mouse = (p, type, x, y, more = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...more });
  const drag = async (p, from, to) => {
    await mouse(p, 'mouseMoved', from.x, from.y, { buttons: 0 });
    await mouse(p, 'mousePressed', from.x, from.y);
    for (let n = 1; n <= 12; n += 1) await mouse(p, 'mouseMoved', from.x + ((to.x - from.x) * n) / 12, from.y + ((to.y - from.y) * n) / 12);
    await mouse(p, 'mouseReleased', to.x, to.y);
    await sleep(350);
  };
  const undo = async (p) => {
    await p.guest(`${ED}.doc.undo(); return true`);
    await sleep(300);
  };
  const paste = (p, text, plain = false) =>
    p.guest(`const dt = new DataTransfer(); dt.setData('text/plain', ${JSON.stringify(text)}); const el = doc.querySelector('.dc-wb-surface'); el.focus({ preventScroll: true });
      ${plain ? "el.dispatchEvent(new KeyboardEvent('keydown', { key: 'V', code: 'KeyV', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));" : ''}
      const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }); el.dispatchEvent(e); return e.defaultPrevented`);
  const types = async (p) => p.guest(`return ${ED}.view.page().items.map((i) => i.type).sort().join(',')`);
  const notices = (p) => p.guest('return [...doc.querySelectorAll(".dc-wb-notice")].map((n) => n.textContent).join(" | ")');
  const ALL = { x: 0, y: 0, w: 1580, h: 560 };

  for (const theme of ['dark', 'light']) {
    if (wants('look') || wants('change')) {
      const tag = `page-1400-${theme}-wb-data-part`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await camera(p, ALL);
      // Two of revenue at two sizes, the chart, the table, the gone part and the gone page; the ref that is no link asks nothing.
      await checkSoon(async () => (await asked(p)) === 6, `${tag}: each part is asked for once, a bad ref never (${await asked(p)})`);
      await sleep(500);
      const names = await p.guest('return [...doc.querySelectorAll("[role=application] [aria-label^=\\"Data part\\"]")].map((n) => n.getAttribute("aria-label"))');
      check(names.length === 7, `${tag}: a screen reader hears each one (${names.join(' | ')})`);
      await p.shot(`${tag}-1-board`);
      await camera(p, { x: 1090, y: 0, w: 500, h: 320 });
      await p.shot(`${tag}-1-table`);
      await camera(p, ALL);
      await select(p, 'dp_chart');
      check(await p.guest('return !!doc.querySelector("[data-key=data-part-open]")'), `${tag}: Open is on the selected part's toolbar`);
      await p.shot(`${tag}-2-selected`);
      await select(p, 'dp_bad');
      check((await p.guest('return doc.querySelector("[data-key=data-part-open]")?.getAttribute("aria-disabled")')) === 'true', `${tag}: Open is off for a ref that is no link`);

      // Resize: the picture stays while it goes, then one new one at the size it ended at.
      await select(p, 'dp_chart');
      const before = await asked(p);
      const frame = await frameOf(p, 'dp_chart');
      const corner = await at(p, frame.x + frame.w, frame.y + frame.h);
      const grown = { x: corner.x - 90, y: corner.y - 60 };
      await mouse(p, 'mouseMoved', corner.x, corner.y, { buttons: 0 });
      await mouse(p, 'mousePressed', corner.x, corner.y);
      for (let n = 1; n <= 12; n += 1) {
        await mouse(p, 'mouseMoved', corner.x + ((grown.x - corner.x) * n) / 12, corner.y + ((grown.y - corner.y) * n) / 12);
        await sleep(30);
      }
      await p.shot(`${tag}-3-resizing`);
      await mouse(p, 'mouseReleased', grown.x, grown.y);
      await sleep(700);
      await checkSoon(async () => {
        const saved = (await file(p)).find((item) => item.id === 'dp_chart');
        return saved.w < 480 && saved.h < 320;
      }, `${tag}: the new size is saved`);
      const reads = (await asked(p)) - before;
      check(reads >= 1 && reads <= 2, `${tag}: a resize asks for one new picture, not one a move (${reads})`);
      await p.shot(`${tag}-4-resized`);
      await undo(p);

      const number = await frameOf(p, 'dp_number');
      const middle = await at(p, number.x + number.w / 2, number.y + number.h / 2);
      await select(p);
      await drag(p, middle, { x: middle.x + 40, y: middle.y + 30 });
      await checkSoon(async () => (await file(p)).find((item) => item.id === 'dp_number')?.x > number.x, `${tag}: dragging it saves its place`);
      await undo(p);
      await select(p, 'dp_number');
      await p.key('d', { code: 'KeyD', ctrl: true, focus: '.dc-wb-surface' });
      await checkSoon(async () => (await types(p)).split(',').filter((type) => type === 'data-part').length === 8, `${tag}: Ctrl+D makes another`);
      await undo(p);
      await select(p, 'dp_number');
      await p.key('Delete', { focus: '.dc-wb-surface' });
      await checkSoon(async () => (await types(p)).split(',').filter((type) => type === 'data-part').length === 6, `${tag}: Delete takes it away`);
      await undo(p);
      check((await types(p)).split(',').filter((type) => type === 'data-part').length === 7, `${tag}: and Undo brings it back`);
      await p.close();
    }

    if (wants('open')) {
      const tag = `page-1400-${theme}-wb-data-part-open`;
      for (const way of ['button', 'double click', 'gone']) {
        const p = await open('page', 1400, 900, theme, `${tag}-${way}`);
        await camera(p, ALL);
        await sleep(400);
        if (way === 'button') {
          await select(p, 'dp_chart');
          await p.click('[data-key=data-part-open]');
        } else {
          const box = await frameOf(p, way === 'gone' ? 'dp_nopage' : 'dp_chart');
          const spot = await at(p, box.x + box.w / 2, box.y + box.h / 2);
          await mouse(p, 'mouseMoved', spot.x, spot.y, { buttons: 0 });
          for (const clickCount of [1, 2]) {
            await mouse(p, 'mousePressed', spot.x, spot.y, { clickCount });
            await mouse(p, 'mouseReleased', spot.x, spot.y, { clickCount });
          }
        }
        if (way === 'gone') {
          await checkSoon(async () => (await notices(p)) !== '', `${tag}: a page that is gone says so`);
          console.log(`  ${await notices(p)}`);
          check((await p.host('JSON.stringify(window.__host.surfacesOpened)')) === '[]', `${tag}: and opens nothing`);
          await p.shot(`${tag}-gone`);
        } else await checkSoon(async () => (await p.host('JSON.stringify(window.__host.surfacesOpened)')) === '["plugin:design-chamber"]', `${tag}: ${way} opens the data page`);
        await p.close();
      }
    }

    if (wants('paste')) {
      const tag = `page-1400-${theme}-wb-data-part-paste`;
      const p = await open('page', 1400, 900, theme, tag);
      await p.host(`${ITEM}.agentWrite('blank-board', JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'p_1', title: 'One', items: [] }] })); true`);
      await checkSoon(async () => (await types(p)) === '', `${tag}: an empty board`);
      const box = await p.guest('const r = doc.querySelector(".dc-wb-surface").getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }');
      await mouse(p, 'mouseMoved', box.x + box.w / 2, box.y + 200, { buttons: 0 });
      check(await paste(p, LINK), `${tag}: the paste is taken`);
      await checkSoon(async () => (await types(p)) === 'data-part', `${tag}: a part link is the part (${await types(p)})`);
      await checkSoon(async () => (await asked(p)) >= 1, `${tag}: and its picture is asked for`);
      await sleep(400);
      await p.shot(`${tag}-1-pasted`);
      await checkSoon(async () => (await file(p)).find((item) => item.type === 'data-part')?.ref === 'store-performance#revenue', `${tag}: the board keeps the link, not the numbers`);
      await undo(p);
      await paste(p, LINK, true);
      await checkSoon(async () => (await types(p)) === 'sticky', `${tag}: pasted as plain text it stays words (${await types(p)})`);
      await p.close();
    }

    if (wants('follow')) {
      const tag = `page-1400-${theme}-wb-data-part-follow`;
      const p = await open('page', 1400, 900, theme, tag);
      await camera(p, ALL);
      await checkSoon(async () => (await asked(p)) === 6, `${tag}: six pictures`);
      await sleep(700);
      const before = await asked(p);
      await p.host(`${DATA}.agentWrite('support-desk', 'Support desk')`);
      await sleep(700);
      check((await asked(p)) === before, `${tag}: another data page changing asks for nothing`);
      await p.host(`${DATA}.agentWrite('store-performance', 'Store performance', { nudge: 40 }); ${DATA}.agentWrite('store-performance', 'Store performance', { nudge: 80 })`);
      await sleep(1_200);
      check((await asked(p)) === before + 5, `${tag}: a burst of changes reads that page's five pictures once each (${(await asked(p)) - before})`);
      await p.host(`${DATA}.dropPart('store-performance', 'orders-by-day')`);
      await sleep(1_000);
      await p.shot(`${tag}-1-part-dropped`);
      check((await p.guest(`return ${ED}.view.page().items.length`)) === 8, `${tag}: the item stays on the board`);
      await p.close();
    }

    if (wants('present')) {
      const tag = `page-1400-${theme}-wb-data-part-present`;
      const p = await open('page', 1400, 900, theme, tag);
      await camera(p, ALL);
      await p.click('.dc-wb-bar button', { text: 'Present' });
      await p.waitFor('return !!doc.querySelector(".dc-wb-frame[data-presenting]")', 'Present');
      await sleep(900);
      await p.shot(`${tag}-1`);
      const box = await frameOf(p, 'dp_chart');
      const spot = await at(p, box.x + box.w / 2, box.y + box.h / 2);
      for (const clickCount of [1, 2]) {
        await mouse(p, 'mousePressed', spot.x, spot.y, { clickCount });
        await mouse(p, 'mouseReleased', spot.x, spot.y, { clickCount });
      }
      await sleep(300);
      check((await p.host('JSON.stringify(window.__host.surfacesOpened)')) === '[]', `${tag}: a double click while presenting leaves the show alone`);
      await p.close();
    }

    if (wants('box')) {
      for (const [surface, width, height, extra] of [['panel', 320, 720, {}], ['panel', 480, 720, {}], ['panel', PHONE.width, PHONE.height, { device: PHONE.device }]]) {
        const tag = `${extra.device === undefined ? 'rail' : 'phone'}-${width}-${theme}-wb-data-part`;
        console.log(tag);
        const p = await open(surface, width, height, theme, tag, extra);
        await camera(p, { x: 220, y: 0, w: 520, h: 320 }, 150);
        await sleep(500);
        await p.shot(`${tag}-1-board`);
        await select(p, 'dp_chart');
        check(await p.guest('const b = doc.querySelector("[data-key=data-part-open]"); if (!b) return false; const r = b.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= win.innerWidth + 1'), `${tag}: Open is on the toolbar, inside the window`);
        await p.shot(`${tag}-2-selected`);
        await select(p);
        await p.click('.dc-wb-tool[data-tool=insert]');
        await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem]")', 'the Insert menu');
        await p.click('.dc-popup [role=menuitem]', { text: 'Diagram or outline…' });
        await p.waitFor('return !!doc.querySelector(".dc-wb-diagram-text")', 'the box');
        await p.type('.dc-wb-diagram-text', LINK);
        await sleep(300);
        const buttons = await p.guest('return [...doc.querySelectorAll(".dc-wb-diagram-sheet .dc-sheet-foot button")].map((b) => b.textContent).join("|")');
        check(buttons === 'Add data part', `${tag}: the box offers the part (${buttons})`);
        check(await p.guest('return doc.documentElement.scrollWidth <= win.innerWidth'), `${tag}: nothing is wider than the window`);
        await p.shot(`${tag}-3-box`);
        await p.click('.dc-wb-diagram-sheet [data-choice=text]');
        await checkSoon(async () => (await types(p)).split(',').filter((type) => type === 'data-part').length === 8, `${tag}: and adds it`);
        await sleep(700);
        await p.shot(`${tag}-4-added`);
        await camera(p, { x: 1090, y: 0, w: 500, h: 320 }, 150);
        await p.shot(`${tag}-5-table`);
        await p.close();
      }
    }
  }
};
