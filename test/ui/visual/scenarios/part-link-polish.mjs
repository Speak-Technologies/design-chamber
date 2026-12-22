// Visual scenario for Copy part link and the PR 7 browser-test polish:
//   link    a data page part's ⋯ menu copies dc-part:<slug>#<part>, by mouse, keyboard and finger, and says why not
//   touch   on a phone each ⋯ is 44 px and nothing covers it
//   card    a chart in a chat card has the same gap either side
//   drop    an empty .mmd says so, and the next drop takes the old sentence away
//   present on a phone held upright, widget controls are full size under the slide; landscape and a desktop have none
//   open    a board is fitted again when the ask bar arrives, so its bottom is not hidden
// Light and dark, page 1400, rail 320 and 480, phone. PART_LINK=<part> runs one part (development only).

const DATA = 'window.frames[0].__dcFake.data';
const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';

const note = (id, x, y, color, text, inside) => ({ id, type: 'sticky', x, y, w: 200, h: 200, color, text, in: inside });
const list = (id, x, y, title, inside) => ({ id, type: 'widget', widget: 'checklist', x, y, w: 300, title, tasks: [{ text: 'Book the room', done: true }, { text: 'Send the invites to everyone who was at the last workshop' }], in: inside });
const SHOW = JSON.stringify({
  schema: 'design-chamber/board@1',
  pages: [
    {
      id: 'p_w',
      title: 'Workshop',
      items: [
        { id: 'sec_a', type: 'section', x: 0, y: 0, w: 640, h: 420, title: 'Agenda', color: 'gray' },
        note('n1', 30, 60, 'pink', 'Faster sign up', 'sec_a'),
        list('w_list', 310, 60, 'Before Friday', 'sec_a'),
        { id: 'w_timer', type: 'widget', widget: 'timer', x: 30, y: 230, w: 260, h: 176, title: 'Warm up', seconds: 90, in: 'sec_a' },
        { id: 'sec_b', type: 'section', x: 760, y: 0, w: 640, h: 420, title: 'Ideas', color: 'blue' },
        note('n2', 790, 60, 'green', 'Shorter stand-ups', 'sec_b'),
      ],
    },
  ],
});

// The same board with a wide first section, so a tablet draws its rows small too.
const WIDE = SHOW.replace('"id":"sec_a","type":"section","x":0,"y":0,"w":640', '"id":"sec_a","type":"section","x":-700,"y":0,"w":1340');
const TABLET = { formFactor: 'tablet', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 0, left: 0 }, keyboard: 0 };

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.PART_LINK ?? '';
  const part = (name) => only === '' || only === name;

  // ---- the data page
  const openData = async (surface, width, height, theme, label, extra = {}, slug = 'store-performance') => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=data', storage: { 'library-view:page': 'tiles' }, ...extra });
    await p.host(`${DATA}.seedStory(); true`);
    await p.waitFor(`return !!doc.querySelector('[data-slug="${slug}"]')`, 'the data pages in the library');
    await p.click(`[data-slug="${slug}"] button`);
    await p.waitFor('const v = doc.querySelector(".dc-data-view"); return !!v && v.dataset.phase === "ready" && ![...doc.querySelectorAll(".dc-data-part")].some((n) => n.dataset.state === "loading")', 'the parts to load', 20000);
    await sleep(300);
    return p;
  };
  const clipboard = (p) => p.host('window.__host.clipboard.at(-1) ?? ""');
  const toasts = (p) => p.host('JSON.stringify(window.__host.toasts.map((t) => t.message))');
  const menuRows = (p) => p.guest('return [...doc.querySelectorAll("[role=menu] [role=menuitem]")].map((n) => n.textContent)');
  // A button is only pressed by Enter when the key carries its text.
  const enter = async (p) => {
    await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await sleep(200);
  };
  const COPIED = 'Part link copied. Paste it into a chat to show this part in a design.';

  // ---- the board
  const openBoard = async (width, height, theme, label, extra = {}, surface = 'page', board = SHOW) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' }, ...extra });
    await p.host(`${ITEM}.seed(); ${ITEM}.agentWrite('blank-board', ${JSON.stringify(board)}); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"blank-board\\"]")', 'the board in the library');
    await p.click('[data-slug="blank-board"] button');
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', 'the board to load');
    await sleep(600);
    return p;
  };
  const present = async (p, surface) => {
    if (surface === 'page') await p.click('.dc-wb-bar button', { text: 'Present' });
    else {
      await p.click('.dc-wb-bar [aria-label="More board actions"]', { wait: 300 });
      await p.click('[role=menu] [role=menuitem]', { text: 'Present' });
    }
    await p.waitFor('return !!doc.querySelector(".dc-wb-frame[data-presenting]")', 'Present');
    await sleep(800);
  };
  const dock = (p) =>
    p.guest(`const d = doc.querySelector('.dc-wb-present-dock');
      if (!d || d.hidden) return null;
      const box = (n) => { const r = n.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
      return { box: box(d), view: { w: win.innerWidth, h: win.innerHeight }, scroll: d.scrollWidth <= d.clientWidth,
        buttons: [...d.querySelectorAll('button')].map((n) => ({ text: n.textContent, checked: n.getAttribute('aria-checked'), ...box(n) })),
        times: [...d.querySelectorAll('.dc-wb-dock-aside')].map((n) => n.textContent),
        bar: box(doc.querySelector('.dc-wb-present .dc-present-bar') ?? d), over: doc.querySelectorAll('.dc-wb-present-control').length };`);
  const tasks = (p) => p.host(`(${ITEM}.board('blank-board').pages[0].items.find((i) => i.id === 'w_list').tasks.map((t) => (t.done === true ? 'x' : '-')).join(''))`);
  const tapOn = async (p, selector, nth = 0) => {
    const r = await p.rect(selector, nth);
    await p.tap(r.x + r.w / 2, r.y + r.h / 2);
    await sleep(350);
  };

  for (const theme of ['dark', 'light']) {
    if (part('link')) {
      for (const [surface, width, height] of [['page', 1400, 900], ['panel', 320, 720], ['panel', 480, 720]]) {
        const tag = `${surface === 'page' ? 'page' : 'rail'}-${width}-${theme}-part-link`;
        console.log(tag);
        const p = await openData(surface, width, height, theme, tag);
        const more = '.dc-data-part[data-part="revenue"] .dc-data-part-more, .dc-data-part-more';
        await p.click(more, { wait: 300 });
        const rows = await menuRows(p);
        check(rows.at(-1) === 'Copy part link', `${tag}: the ⋯ menu ends with Copy part link (${rows.join('|')})`);
        await p.shot(`${tag}-01-menu`);
        await p.click('[role=menu] [role=menuitem]', { text: 'Copy part link', wait: 300 });
        const copied = await clipboard(p);
        check(/^dc-part:store-performance#[a-z0-9-]+$/.test(copied), `${tag}: the link is dc-part:<slug>#<part> (${copied})`);
        check((await toasts(p)).includes(COPIED), `${tag}: and it says Copied`);
        await p.shot(`${tag}-02-copied`);
        // By keyboard, on the last part.
        await p.dismissToasts();
        await p.guest('const all = [...doc.querySelectorAll(".dc-data-part-more")]; all.at(-1).focus(); return true');
        await enter(p);
        await p.waitFor('return !!doc.querySelector("[role=menu]")', 'the menu by keyboard');
        // Copy part link is the last row, after the hand edits.
        for (let n = 0; n < 12; n += 1) {
          if ((await p.guest('return doc.activeElement?.textContent ?? ""')) === 'Copy part link') break;
          await p.key('ArrowDown', { code: 'ArrowDown' });
        }
        await p.host('window.__host.clipboard.length = 0; true');
        await enter(p);
        await checkSoon(async () => /^dc-part:store-performance#/.test(await clipboard(p)), `${tag}: the keyboard copies it too (${await clipboard(p)})`);
        // A clipboard that refuses: says why, and hands the link over.
        await p.host('window.__host.clipboardFails = true; window.__host.toasts.length = 0; true');
        await p.click(more, { wait: 300 });
        await p.click('[role=menu] [role=menuitem]', { text: 'Copy part link', wait: 300 });
        await checkSoon(async () => (await toasts(p)).includes('Couldn’t reach the clipboard.'), `${tag}: a refused clipboard says why (${await toasts(p)})`);
        await p.close();
        // Story shows the same cards, so the same menu.
        const s = await openData(surface, width, height, theme, `${tag}-story`, {}, 'launch-story');
        await s.click('.dc-data-views button', { text: 'Story', wait: 600 });
        await s.click('.dc-data-part-more', { wait: 300 });
        await s.click('[role=menu] [role=menuitem]', { text: 'Copy part link', wait: 300 });
        check(/^dc-part:launch-story#[a-z0-9-]+$/.test(await clipboard(s)), `${tag}: Story copies it too (${await clipboard(s)})`);
        await s.close();
      }
    }

    if (part('touch')) {
      const tag = `phone-390-${theme}-part-link`;
      console.log(tag);
      const p = await openData('page', PHONE.width, PHONE.height, theme, tag, { device: PHONE.device });
      const hits = await p.guest(`return [...doc.querySelectorAll('.dc-data-part-more')].map((b) => {
        b.scrollIntoView({ block: 'center' });
        const r = b.getBoundingClientRect();
        const at = [[r.left + 3, r.top + 3], [r.right - 3, r.top + 3], [r.left + 3, r.bottom - 3], [r.right - 3, r.bottom - 3]];
        return { w: r.width, h: r.height, hit: at.filter(([x, y]) => b.contains(doc.elementFromPoint(x, y))).length, inside: r.right <= win.innerWidth };
      })`);
      check(hits.length > 0 && hits.every((h) => h.w >= 44 && h.h >= 44 && h.hit === 4 && h.inside), `${tag}: each ⋯ is 44 px and takes a tap at all four corners (${JSON.stringify(hits)})`);
      await p.guest('doc.querySelector(".dc-data-part-more").scrollIntoView({ block: "center" }); return true');
      await sleep(200);
      await p.shot(`${tag}-01-page`);
      const r = await p.rect('.dc-data-part-more');
      await p.tap(r.x + 4, r.y + r.h - 4);
      await p.waitFor('return !!doc.querySelector("[role=menu], .dc-sheet")', 'the menu by touch');
      await sleep(300);
      await p.shot(`${tag}-02-menu`);
      await tapOn(p, '[role=menuitem]', (await menuRows(p)).length > 0 ? (await menuRows(p)).indexOf('Copy part link') : 0);
      await checkSoon(async () => /^dc-part:store-performance#/.test(await clipboard(p)), `${tag}: a finger copies the link (${await clipboard(p)})`);
      await p.close();
    }

    if (part('card')) {
      for (const width of [320, 480]) {
        const tag = `rail-${width}-${theme}-card-gap`;
        console.log(tag);
        const p = await openPage({ width, height: 700, surface: 'block', theme, label: tag, query: '&ship=data' });
        await p.host(`${DATA}.seed(); true`);
        await p.host(`window.__host.setBlock(${JSON.stringify({ name: 'DataCard', args: { slug: 'store-performance', part: 'orders-by-day' } })}); true`);
        await p.waitFor('return !!doc.querySelector(".dcb-data[data-state=ready] .dcb-data-pic[data-state=ready] img")', 'the picture', 20000);
        await sleep(400);
        const gap = await p.guest('const c = doc.querySelector(".dcb-data").getBoundingClientRect(); const i = doc.querySelector(".dcb-data-pic").getBoundingClientRect(); return { left: i.left - c.left, right: c.right - i.right, h: i.height }');
        check(Math.abs(gap.left - gap.right) < 1.5 && gap.h <= 201, `${tag}: the picture has the same gap either side (${JSON.stringify(gap)})`);
        await p.shot(tag);
        await p.close();
      }
    }

    if (part('drop')) {
      const tag = `page-1400-${theme}-drop-empty`;
      console.log(tag);
      const p = await openBoard(1400, 900, theme, tag);
      const drop = (name, text) =>
        p.guest(`const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(text)}], ${JSON.stringify(name)})); const el = doc.querySelector('.dc-wb-surface'); const r = el.getBoundingClientRect(); const at = { dataTransfer: dt, bubbles: true, cancelable: true, clientX: r.left + 420, clientY: r.top + 300 }; for (const type of ['dragenter', 'dragover', 'drop']) el.dispatchEvent(new DragEvent(type, at)); return true`);
      const notices = () => p.guest('return [...doc.querySelectorAll(".dc-wb-notice")].map((n) => n.textContent).join(" | ")');
      await drop('empty.mmd', '  \n');
      await checkSoon(async () => (await notices()).includes('empty.mmd is empty.'), `${tag}: an empty .mmd says so (${await notices()})`);
      await p.shot(`${tag}-01-empty`);
      await drop('chat.mmd', 'sequenceDiagram\n a->>b: x');
      await checkSoon(async () => (await notices()).includes('chat.mmd:'), `${tag}: the next file has its own sentence`);
      // The old sentence closes by its height first, so it is still drawn for a moment.
      await checkSoon(async () => !(await notices()).includes('empty.mmd'), `${tag}: and the older one is gone (${await notices()})`);
      await p.close();
    }

    if (part('present')) {
      for (const [surface, width, height] of [['page', PHONE.width, PHONE.height], ['panel', 320, 640]]) {
        const tag = `phone-${width}-${theme}-present`;
        console.log(tag);
        const p = await openBoard(width, height, theme, tag, { device: PHONE.device }, surface);
        await present(p, 'panel');
        let d = await dock(p);
        check(d !== null && d.buttons.length === 4 && d.buttons.every((b) => b.h >= 44 && b.w >= 44 && b.l >= 0 && b.r <= d.view.w), `${tag}: Start, Reset and both rows are at least 44 px (${JSON.stringify(d?.buttons?.map((b) => [b.text, Math.round(b.w), Math.round(b.h)]))})`);
        check(d?.over === 0 && d.scroll === true, `${tag}: no second set of buttons over the slide, nothing sideways`);
        check(d.box.b <= d.bar.t + 1, `${tag}: the tray ends above the bar (${Math.round(d.box.b)} <= ${Math.round(d.bar.t)})`);
        await p.shot(`${tag}-01-tray`);
        const rowAt = d.buttons.findIndex((b) => b.checked === 'false');
        await tapOn(p, '.dc-wb-present-dock button', rowAt);
        await checkSoon(async () => (await tasks(p)) === 'xx', `${tag}: a tap on a row ticks it (${await tasks(p)})`);
        d = await dock(p);
        check(d.times.includes('2 of 2'), `${tag}: and the count follows (${d.times})`);
        const start = d.buttons.findIndex((b) => b.text === 'Start');
        await tapOn(p, '.dc-wb-present-dock button', start);
        await sleep(1300);
        d = await dock(p);
        check(d.buttons[start].text === 'Pause' && d.times.some((t) => /^01:2\d$/.test(t)), `${tag}: Start runs the timer (${d.buttons[start].text}, ${d.times})`);
        check((await p.guest('return doc.querySelector(".dc-wb-present .dc-present-counter")?.textContent ?? ""')).startsWith('1 '), `${tag}: still on the first section`);
        await p.shot(`${tag}-02-running`);
        // The next section has no widgets: the tray goes and the slide takes its room back.
        await p.key('ArrowRight', { code: 'ArrowRight' });
        await sleep(800);
        check((await dock(p)) === null, `${tag}: a section with no widgets has no tray`);
        await p.shot(`${tag}-03-no-widgets`);
        await p.key('ArrowLeft', { code: 'ArrowLeft' });
        await sleep(800);
        check((await dock(p))?.buttons.length === 4, `${tag}: and it comes back`);
        await p.close();
      }
      {
        const tag = `tablet-820-${theme}-present`;
        console.log(tag);
        const p = await openBoard(820, 1180, theme, tag, { device: TABLET }, 'page', WIDE);
        await present(p, 'page');
        const d = await dock(p);
        check(d !== null && d.buttons.every((b) => b.h >= 44), `${tag}: a tablet held upright gets the tray too`);
        check(d !== null && d.box.b <= d.bar.t + 1, `${tag}: and it ends above the floating bar (${JSON.stringify(d && [d.box.b, d.bar.t])})`);
        await p.shot(`${tag}-01-tray`);
        await p.close();
      }
      for (const [label, width, height, extra] of [['phone-844-landscape', 844, 390, { device: PHONE.device }], ['page-1400', 1400, 900, {}]]) {
        const tag = `${label}-${theme}-present-no-tray`;
        console.log(tag);
        const p = await openBoard(width, height, theme, tag, extra);
        await present(p, width === 1400 ? 'page' : 'panel');
        check((await dock(p)) === null, `${tag}: no tray`);
        check((await p.guest('return doc.querySelectorAll(".dc-wb-present-control").length')) > 0, `${tag}: the buttons stay on the slide`);
        await p.close();
      }
    }

    if (part('open')) {
      const tag = `page-1400-${theme}-open-fit`;
      console.log(tag);
      const p = await openBoard(1400, 700, theme, tag);
      const cameras = await p.guest(`return (async () => { const v = ${ED}.view; const a = { ...v.camera() }; v.fit('page'); await new Promise((r) => setTimeout(r, 900)); return { a, b: { ...v.camera() } }; })()`);
      check(Math.abs(cameras.a.scale - cameras.b.scale) < 0.005 && Math.abs(cameras.a.y - cameras.b.y) < 2, `${tag}: it opens already fitted to the room it has (${JSON.stringify(cameras)})`);
      await p.shot(tag);
      await p.close();
    }
  }
};
