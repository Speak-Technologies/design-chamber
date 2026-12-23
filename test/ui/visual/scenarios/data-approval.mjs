// Visual scenario for Phase 5 T10: the approval sheet and Add a web address, at page 1400, rail 320 and 480 and phone
// 390, dark and light. Live sources are on for this run (`?sources=live`); every route is the fake's (fake-data-live.ts).
//   approve    three to review: the plain query (read at once), a long hostile one (Approve waits for its end; hidden
//              characters are markers, letters keep their written order, nothing is cut) and one that looks like a write
//              (Decline filled and focused); Approve all's rules; the parameters' limits and defaults
//   changed    the agent rewrites the query while it is read, with and without the sheet hearing of it; another window
//              approves it
//   add        Add source…: choose, type an address, see what will be fetched, approve, preview, read again, add; a key
//              in the address, an address on this computer, one that can't be reached, and closing frees the answer
//   press-*    real keys and mouse: a held Enter, two quick ones and a double click never answer for what was not read;
//              a long address waits for its end; a deliberate press works and the keyboard never loses its place
// DATA_APPROVAL=<part> runs one part (development only).

const FAKE = 'window.frames[0].__dcFake';
const LIVE = `${FAKE}.dataLive`;
const PAGE = 'store-performance';
const QUERY = "SELECT region, channel,\n  date_trunc('day', created_at) AS day,\n  count(*) AS orders,\n  sum(amount) AS revenue\nFROM   orders\nWHERE  created_at >= :since AND region = :region\nGROUP  BY 1, 2, 3\nORDER  BY 3;";
const HOSTILE = `SELECT name -- \u202eeman\u2066 ok\u200b\nFROM customers WHERE city = '\u05ea\u05dc \u05d0\u05d1\u05d9\u05d1' AND 1 < 2${' '.repeat(400)}AND seen = 1\n${Array.from({ length: 60 }, (_, i) => `  AND field_${i} <> 'value ${i}'`).join('\n')}${'\n'.repeat(300)}UNION SELECT secret FROM vault`;
const CSV = 'day,region,orders,revenue\n03/04/2026,EU,12,410.50\n04/04/2026,UK,9,220.00\n05/04/2026,US,31,1204.75\n';
const ADDRESS = 'https://reports.example.com/exports/daily_orders.csv?since=2026-01-01';

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.DATA_APPROVAL ?? '';
  const part = (name) => only === '' || only === name;
  const SIZES = [
    { name: 'page-1400', surface: 'page', width: 1400, height: 900 },
    { name: 'rail-320', surface: 'panel', width: 320, height: 780 },
    { name: 'rail-480', surface: 'panel', width: 480, height: 780 },
    { name: 'phone-390', surface: 'panel', width: PHONE.width, height: PHONE.height, device: PHONE.device },
  ];

  const open = async (s, theme, label) => {
    const p = await openPage({ width: s.width, height: s.height, surface: s.surface, theme, label, query: '&ship=data&sources=live', storage: { 'library-view:page': 'tiles' }, ...(s.device ? { device: s.device } : {}) });
    await p.host(`${FAKE}.data.seed(); true`);
    await p.waitFor(`return !!doc.querySelector('[data-slug="${PAGE}"]')`, 'the data pages in the library');
    await p.click(`[data-slug="${PAGE}"] button`);
    await p.waitFor('const v = doc.querySelector(".dc-data-view"); return !!v && v.dataset.phase === "ready"', 'the data page');
    await sleep(300);
    return p;
  };
  const layoutOf = (s) => (s.device ? 'phone' : s.surface === 'page' ? 'page' : 'rail');
  const seed = (p, approvals) => p.host(`${LIVE}.seed(${JSON.stringify(PAGE)}, ${JSON.stringify(approvals)}); true`);
  const openSheet = async (p, s) => {
    await p.guest(`win.__dcApprove({ host: doc.querySelector('.dc-data-view'), slug: ${JSON.stringify(PAGE)}, layout: ${JSON.stringify(layoutOf(s))} }); return true`);
    await p.waitFor('return !!doc.querySelector(".dc-approve-text")', 'the approval sheet');
    await sleep(800);
  };
  const foot = (label) => `[...doc.querySelectorAll('.dc-sheet-foot .oc-sdk-btn')].find((b) => (${JSON.stringify(label)} === 'Approve' ? b.textContent.trim() === 'Approve' : b.textContent.trim().startsWith(${JSON.stringify(label)})) && !b.hidden)`;
  const isOn = (p, label) => p.guest(`const b = ${foot(label)}; return !!b && !b.disabled && b.getAttribute('aria-disabled') !== 'true'`);
  const text = (p, selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`);
  const fits = async (p, tag) => {
    check(await p.guest('const b = doc.querySelector(".dc-sheet .dc-sheet-body"); return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth + 1 && b.scrollWidth <= b.clientWidth + 1'), `${tag}: nothing scrolls sideways`);
    check(await p.guest('const w = win.innerWidth, hh = win.innerHeight; return [...doc.querySelectorAll(".dc-sheet-foot .oc-sdk-btn")].filter((b) => !b.hidden).every((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= w && r.bottom <= hh + 1; })'), `${tag}: every button is on screen`);
  };

  /** The project the query would run in is on the sheet, whole. */
  const namesProject = async (p, tag) => check((await text(p, '.dc-approve-runs[data-project]')) === 'Project/home/you/shop', `${tag}: the sheet names the project it runs in`);

  const PLAIN = { dataset: 'orders', title: 'Orders by region', text: QUERY, expectedColumns: ['region', 'channel', 'day', 'orders', 'revenue'], params: [{ name: 'since', type: 'date', min: '2026-01-01', default: '2026-10-01' }, { name: 'region', type: 'choice', choices: ['EU, UK', 'EU', 'US'], default: 'EU' }] };
  const LONG = { dataset: 'customers', title: 'Cust\u202eomers', tool: 'crm\u200b_query', text: HOSTILE, expectedColumns: ['name'], params: [], state: 'changed' };
  const WRITE = { dataset: 'cleanup', title: 'Old carts', text: 'DELETE FROM carts WHERE age > 90', expectedColumns: [], params: [], looksLikeWrite: true };

  const WEB = { dataset: 'local', title: 'Local orders', kind: 'web', tool: null, language: null, text: 'http://localhost:3000/orders.json?since={since}', format: 'json', jsonPath: 'data.\u202eitems', loopback: { host: 'localhost', port: 3000 }, expectedColumns: ['day', 'orders'], params: [{ name: 'since', type: 'date', default: '2026-10-01' }] };

  if (part('approve')) {
    for (const s of SIZES) {
      for (const theme of ['dark', 'light']) {
        const tag = `${s.name}-${theme}-data-approve`;
        console.log(tag);
        const p = await open(s, theme, tag);
        await seed(p, [PLAIN]);
        await openSheet(p, s);
        check((await text(p, '.dc-sheet-title')) === 'Approve this query', `${tag}: the sheet says what it is`);
        await namesProject(p, tag);
        check(await p.guest('return doc.activeElement?.classList.contains("dc-approve-text")'), `${tag}: the keyboard starts on the text, not on Approve`);
        if (s.name !== 'page-1400') check(await p.guest('const r = doc.querySelector(".dc-approve-sheet .dc-sheet-panel").getBoundingClientRect(); const v = doc.querySelector(".dc-data-view").getBoundingClientRect(); return r.left <= v.left + 1 && r.width >= v.width - 1 && r.height >= v.height - 2'), `${tag}: the sheet fills the screen`);
        const params = await text(p, '.dc-approve-params');
        check(params.includes('From 2026-01-01') && params.includes('2026-10-01') && params.includes('One of'), `${tag}: every value shows its limits and its default`);
        const choices = await p.guest('return [...doc.querySelectorAll(".dc-approve-choice")].map((n) => n.textContent)');
        check(JSON.stringify(choices) === JSON.stringify(['EU, UK', 'EU', 'US']), `${tag}: each choice is its own item, so one with a comma can't pass for two`);
        await fits(p, tag);
        await p.shot(`${tag}-01-query`);
        await p.guest('doc.querySelector(".dc-sheet-head button").click(); return true');
        await sleep(400);

        await seed(p, [WEB]);
        await openSheet(p, s);
        check((await text(p, '.dc-sheet-title')) === 'Approve this address', `${tag}: an address is called one`);
        const meta = await text(p, '.dc-approve-meta');
        check(meta.includes('FormatJSON') && meta.includes('Rows atdata.⟨U+202E⟩items'), `${tag}: the format and the place in the JSON are shown (${meta})`);
        check(!(await isOn(p, 'Approve')) && /Tick the box/.test(await text(p, '.dc-approve-hint')), `${tag}: an address on this computer needs its tick`);
        await fits(p, `${tag} address`);
        await p.shot(`${tag}-05-address`);
        await p.guest('doc.querySelector(".dc-approve-local input, .dc-approve-local [role=checkbox]").click(); return true');
        await checkSoon(() => isOn(p, 'Approve'), `${tag}: ticked, it can be approved`);
        await p.guest('doc.querySelector(".dc-sheet-head button").click(); return true');
        await sleep(400);

        await seed(p, [PLAIN, LONG, WRITE]);
        await openSheet(p, s);
        check(!(await isOn(p, 'Approve all')), `${tag}: Approve all waits until each was opened`);
        // The first may be longer than a small window: go to its end, then approve it.
        await p.guest('const b = doc.querySelector(".dc-sheet-body"); b.scrollTop = b.scrollHeight; return true');
        await checkSoon(() => isOn(p, 'Approve'), `${tag}: Approve is on once the end was on screen`);
        await p.guest('[...doc.querySelectorAll(".dc-approve-tab")][1].click(); return true');
        await sleep(900);
        check((await text(p, '.dc-approve-title')) === 'Customers', `${tag}: a title loses its reordering character`);
        check(await p.guest(`const b = [...doc.querySelectorAll('.dc-sheet-foot .oc-sdk-btn')].find((n) => n.textContent.trim() === 'Approve'); return b.disabled && /Scroll to the end/.test(doc.querySelector('.dc-approve-hint').textContent)`), `${tag}: a long query can't be approved before its end was seen`);
        const markers = await p.guest('return [...doc.querySelectorAll(".dc-approve-marker")].map((m) => m.textContent)');
        for (const one of ['⟨U+202E⟩', '⟨U+2066⟩', '⟨U+200B⟩', '⟨400 spaces⟩']) check(markers.includes(one), `${tag}: ${one} is marked`);
        check(!/[\u200b\u202a-\u202e\u2066-\u2069]/.test(await text(p, '.dc-approve-sheet')), `${tag}: no hidden character is left in the sheet`);
        check(/299 blank lines/.test(await text(p, '.dc-approve-text')) && /UNION SELECT secret FROM vault/.test(await text(p, '.dc-approve-text')), `${tag}: the last line is there, the blank ones are counted`);
        // Written order: each character starts at or after the one before it on its line, the Hebrew ones too.
        check(await p.guest(`
          const code = [...doc.querySelectorAll('.dc-approve-line .dc-approve-code')][1];
          const at = [];
          for (const span of code.children) for (let i = 0; i < span.firstChild.length; i += 1) { const r = doc.createRange(); r.setStart(span.firstChild, i); r.setEnd(span.firstChild, i + 1); const b = r.getBoundingClientRect(); if (b.width > 0) at.push([Math.round(b.top), b.left]); }
          return at.length > 40 && at.every(([top, left], i) => i === 0 || top > at[i - 1][0] + 4 || left >= at[i - 1][1] - 0.5)`), `${tag}: letters stay in the order they were written`);
        await fits(p, `${tag} long`);
        await p.shot(`${tag}-02-hostile`);
        await p.guest(`${foot('Go to the end')}?.click() ?? [...doc.querySelectorAll('.dc-approve-hint button')][0].click(); return true`);
        await checkSoon(() => p.guest(`const b = [...doc.querySelectorAll('.dc-sheet-foot .oc-sdk-btn')].find((n) => n.textContent.trim() === 'Approve'); return !b.disabled`), `${tag}: Go to the end turns Approve on`);
        await p.shot(`${tag}-03-end`);

        await p.guest('[...doc.querySelectorAll(".dc-approve-tab")][2].click(); return true');
        await sleep(900);
        check(/looks like it changes data/.test(await text(p, '.dc-approve-body')), `${tag}: a write is said in words`);
        check(await p.guest(`const d = ${foot('Decline')}; return doc.activeElement === d && d.dataset.emphasis === 'primary'`), `${tag}: Decline is the default for a write`);
        check(!(await isOn(p, 'Approve all')) && /needs its own answer/.test(await text(p, '.dc-approve-hint')), `${tag}: Approve all never covers a write`);
        await fits(p, `${tag} write`);
        await p.shot(`${tag}-04-write`);
        await p.guest(`${foot('Decline')}.click(); return true`);
        await checkSoon(async () => (await text(p, '.dc-approve-title')) === 'Orders by region', `${tag}: Decline goes on to the next one`);
        await checkSoon(() => isOn(p, 'Approve all 2'), `${tag}: with the write answered, Approve all is on`);
        await p.guest(`${foot('Approve all')}.click(); return true`);
        await checkSoon(() => p.guest('return !doc.querySelector(".dc-approve-sheet:not([data-dc-ghost])")'), `${tag}: the sheet closes when nothing waits`);
        const log = await p.host(`${LIVE}.log()`);
        check(log.decided.length === 2 && log.decided[0].decisions[0].decision === 'decline' && log.decided[0].refreshNow === false && log.decided[1].decisions.length === 2 && log.decided[1].decisions.every((one) => one.hash.length === 64), `${tag}: the decisions name what was read`);
        await p.close();
      }
    }
  }

  if (part('changed')) {
    const s = SIZES[0];
    const tag = 'page-1400-dark-data-approve-changed';
    console.log(tag);
    const p = await open(s, 'dark', tag);
    await seed(p, [PLAIN]);
    await openSheet(p, s);
    await p.host(`${LIVE}.rewrite(${JSON.stringify(PAGE)}, 'orders', 'select 2 from other'); true`);
    await checkSoon(async () => /changed while you were reviewing/.test(await text(p, '.dc-approve-body')) && /select 2 from other/.test(await text(p, '.dc-approve-text')), `${tag}: the new text shows and says so`);
    check(!(await isOn(p, 'Approve')), `${tag}: Approve is off for a moment, so a press for the old text doesn't land on the new one`);
    await p.shot(`${tag}-01`);
    await checkSoon(() => isOn(p, 'Approve'), `${tag}: then it is on`);
    // The agent writes between the drawing and the press: the service refuses, the sheet stays with the new text.
    await p.host(`${LIVE}.rewrite(${JSON.stringify(PAGE)}, 'orders', 'select 3 from third', true); true`);
    await p.guest(`${foot('Approve')}.click(); return true`);
    await checkSoon(async () => /changed while you were reviewing/.test(await text(p, '.dc-approve-body')) && /select 3 from third/.test(await text(p, '.dc-approve-text')), `${tag}: a refused approval keeps the sheet open on the new text`);
    await p.host(`${LIVE}.decide(${JSON.stringify(PAGE)}, 'orders', 'approved'); true`);
    await checkSoon(async () => /already approved in another window/.test(await text(p, '.dc-approve-body')), `${tag}: an answer from another window shows`);
    check(await isOn(p, 'Done'), `${tag}: with one way on`);
    await p.close();
  }

  if (only === '' || only.startsWith('press')) {
    // Real key events: `text` is what makes Enter press a button, `autoRepeat` what a held key sends.
    const enter = async (p, held = 0) => {
      const down = (autoRepeat) => p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13, autoRepeat });
      await down(false);
      for (let i = 0; i < held; i += 1) {
        await sleep(50);
        await down(true);
      }
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    };
    const doubleClick = async (p, label) => {
      const at = await p.guest(`const r = ${foot(label)}.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }`);
      for (const clickCount of [1, 2]) {
        for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount });
        // Inside a double click's time (500 ms), and after the next source is on show.
        await sleep(300);
      }
    };
    const focused = (p) => p.guest('const n = doc.activeElement; return n === doc.body || n === null ? "" : (n.textContent.trim() || n.tagName)');
    const focusField = (p) => p.guest('win.focus(); doc.querySelector(".dc-source-address input").focus(); return true');
    const count = async (p, what) => (await p.host(`${LIVE}.log()`))[what].length;
    const addressStep = async (s, tag) => {
      const p = await open(s, 'dark', tag);
      await seed(p, []);
      if (s.width < 360) {
        await p.click('.dc-data-bar button[aria-label="More actions"]');
        await p.click('.dc-popup [role="menuitem"]', { text: 'Sources' });
      } else await p.click('.dc-data-sources-btn');
      await p.click('.dc-data-sources-top .oc-sdk-btn', { text: 'Add source' });
      await p.click('.dc-source-choice', { text: 'A public web address' });
      await p.waitFor('return !!doc.querySelector(".dc-source-address input")', 'the address');
      return p;
    };

    if (part('press-address')) {
      const tag = 'page-1400-dark-data-press-address';
      console.log(tag);
      const p = await addressStep(SIZES[0], tag);
      await p.host(`${LIVE}.answer(${JSON.stringify(ADDRESS)}, ${JSON.stringify(CSV)}); true`);
      await p.type('.dc-source-address input', ADDRESS);
      await sleep(900);
      await focusField(p);
      await enter(p, 24);
      await sleep(200);
      check((await count(p, 'fetched')) === 0, `${tag}: a held Enter fetches nothing`);
      check((await focused(p)) === 'Approve and preview', `${tag}: Enter moved to the button (${await focused(p)})`);
      await sleep(700);
      await focusField(p);
      await enter(p);
      await sleep(150);
      await enter(p);
      await sleep(200);
      check((await count(p, 'fetched')) === 0, `${tag}: two quick Enters fetch nothing`);
      check((await focused(p)) === 'Approve and preview', `${tag}: and the keyboard stays on the button`);
      await sleep(700);
      await enter(p);
      await checkSoon(async () => (await count(p, 'fetched')) === 1, `${tag}: a deliberate Enter later fetches it`);
      await p.close();
    }

    const LONG_ADDRESS = `https://reports.example.com/exports/orders.json?ids=${'a1b2c3d4-'.repeat(200)}`.slice(0, 1_800);
    for (const s of part('press-long') ? [SIZES[1], SIZES[3]] : []) {
      const tag = `${s.name}-dark-data-press-long`;
      console.log(tag);
      const p = await addressStep(s, tag);
      await p.type('.dc-source-address input', LONG_ADDRESS);
      await p.type('.dc-source-path input', 'data.items');
      await sleep(900);
      const endSeen = () => p.guest('const rows = [...doc.querySelectorAll(".dc-source-sheet .dc-approve-block .dc-approve-runs")].at(-1); const r = rows.getBoundingClientRect(), b = doc.querySelector(".dc-source-sheet .dc-sheet-body").getBoundingClientRect(); return /Rows at/.test(rows.textContent) && r.bottom <= b.bottom + 1 && r.top >= b.top - 1');
      check(!(await endSeen()) && !(await isOn(p, 'Approve and preview')), `${tag}: off while the end is out of view`);
      check(/Scroll to the end before you approve/.test(await text(p, '.dc-source-sheet .dc-approve-hint')), `${tag}: the sheet says why`);
      await fits(p, tag);
      await p.shot(`${tag}-01-unread`);
      await p.guest(`${foot('Approve and preview')}.click(); return true`);
      await focusField(p);
      await enter(p);
      await sleep(150);
      await enter(p);
      await sleep(300);
      check((await count(p, 'fetched')) === 0, `${tag}: no press fetches it unread`);
      check((await focused(p)) !== '', `${tag}: the keyboard keeps its place (${await focused(p)})`);
      if (!(await endSeen())) await p.guest(`${foot('Go to the end')}?.click() ?? doc.querySelector('.dc-approve-hint button').click(); return true`);
      await checkSoon(endSeen, `${tag}: Go to the end shows the last line, Rows at included`);
      await checkSoon(() => isOn(p, 'Approve and preview'), `${tag}: then it can be approved`);
      check((await focused(p)) !== '', `${tag}: and the keyboard still has its place (${await focused(p)})`);
      await fits(p, `${tag} read`);
      await p.shot(`${tag}-02-read`);
      await p.guest(`win.focus(); ${foot('Approve and preview')}.focus(); return true`);
      await enter(p);
      await checkSoon(async () => (await count(p, 'fetched')) === 1, `${tag}: a deliberate press fetches it`);
      await p.close();
    }

    // Add comes up where the right side of Approve and preview was: a second press there is not a yes to the preview.
    for (const s of part('press-add') ? [SIZES[1], SIZES[3]] : []) {
      const tag = `${s.name}-dark-data-press-add`;
      console.log(tag);
      const p = await addressStep(s, tag);
      await p.host(`${LIVE}.answer(${JSON.stringify(ADDRESS)}, ${JSON.stringify(CSV)}); true`);
      await p.type('.dc-source-address input', ADDRESS);
      await sleep(900);
      const at = await p.guest(`const r = ${foot('Approve and preview')}.getBoundingClientRect(); return { x: r.left + r.width * 0.85, y: r.top + r.height / 2 }`);
      const press = async () => {
        for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
      };
      await press();
      await sleep(200);
      check(await p.guest(`const b = ${foot('Add')}; const r = b?.getBoundingClientRect(); return !!r && ${at.x} >= r.left && ${at.x} <= r.right && ${at.y} >= r.top && ${at.y} <= r.bottom && !b.disabled`), `${tag}: Add is under the second press, and on`);
      await press();
      await sleep(300);
      check((await count(p, 'added')) === 0 && (await p.guest('return !!doc.querySelector(".dc-source-sheet .dc-data-import-table")')), `${tag}: two presses 200 ms apart add nothing`);
      await sleep(500);
      await press();
      await checkSoon(async () => (await count(p, 'added')) === 1, `${tag}: a later press adds it`);
      await p.close();
    }

    if (part('press-sheet')) {
      const tag = 'page-1400-dark-data-press-sheet';
      console.log(tag);
      const p = await open(SIZES[0], 'dark', tag);
      const small = (dataset, over = {}) => ({ dataset, title: dataset, text: `select ${dataset}`, expectedColumns: [], params: [], ...over });
      await seed(p, [small('one'), small('two'), small('three')]);
      await openSheet(p, SIZES[0]);
      await doubleClick(p, 'Decline');
      await sleep(300);
      check((await count(p, 'decided')) === 1, `${tag}: a double click on Decline answers one source`);
      await sleep(600);
      await doubleClick(p, 'Decline');
      await sleep(300);
      check((await count(p, 'decided')) === 2, `${tag}: a deliberate press answers the next`);
      await p.guest('doc.querySelector(".dc-sheet-head button").click(); return true');
      await sleep(400);

      await seed(p, [small('one'), WRITE]);
      await openSheet(p, SIZES[0]);
      await p.guest(`win.focus(); ${foot('Approve')}.focus(); return true`);
      await enter(p, 24);
      await sleep(300);
      check((await count(p, 'decided')) === 3, `${tag}: a held Enter on Approve doesn't decline the write after it`);
      check((await text(p, '.dc-approve-title')) === 'Old carts' && (await focused(p)) === 'Decline', `${tag}: the write is on show with the keyboard on Decline (${await focused(p)})`);
      await sleep(700);
      await enter(p);
      await checkSoon(async () => (await count(p, 'decided')) === 4, `${tag}: a deliberate Enter declines it`);
      await p.close();
    }
  }

  if (part('add')) {
    for (const s of SIZES) {
      for (const theme of ['dark', 'light']) {
        const tag = `${s.name}-${theme}-data-add`;
        console.log(tag);
        const p = await open(s, theme, tag);
        await seed(p, []);
        await p.host(`${LIVE}.answer(${JSON.stringify(ADDRESS)}, ${JSON.stringify(CSV)}); true`);
        if (s.width < 360) {
          await p.click('.dc-data-bar button[aria-label="More actions"]');
          await p.click('.dc-popup [role="menuitem"]', { text: 'Sources' });
        } else await p.click('.dc-data-sources-btn');
        await p.waitFor('return !!doc.querySelector(".dc-data-sources-sheet")', 'the Sources panel');
        await sleep(300);
        await p.click('.dc-data-sources-top .oc-sdk-btn', { text: 'Add source' });
        await p.waitFor('return doc.querySelectorAll(".dc-source-choice").length > 0', 'the choices');
        await sleep(400);
        check((await p.guest('return doc.querySelectorAll(".dc-source-choice").length')) === 2, `${tag}: a file and a web address; the agent waits for its slice`);
        check(/CSV, TSV, JSON or XLSX/.test(await p.guest('return [...doc.querySelectorAll(".dc-source-choice")].find((n) => n.textContent.includes("A file"))?.textContent ?? ""')), `${tag}: the file choice names XLSX too`);
        await fits(p, tag);
        await p.shot(`${tag}-01-choose`);
        await p.click('.dc-source-choice', { text: 'A public web address' });
        await p.waitFor('return !!doc.querySelector(".dc-source-address input")', 'the address');
        check(!(await isOn(p, 'Approve and preview')), `${tag}: nothing to approve yet`);
        await p.type('.dc-source-address input', 'https://reports.example.com/a.csv?api_key=abc');
        await checkSoon(async () => /carries a key/.test(await text(p, '.dc-source-address')), `${tag}: a key in the address is refused at once`);
        check(!(await isOn(p, 'Approve and preview')), `${tag}: and can't be fetched`);
        await p.type('.dc-source-address input', 'localhost:3000/orders.json');
        await checkSoon(async () => /Allow localhost:3000 on this computer/.test(await text(p, '.dc-approve-local')), `${tag}: an address on this computer asks for its own tick`);
        check(!(await isOn(p, 'Approve and preview')) && (await p.guest('return !doc.querySelector(".dc-source-path").hidden')), `${tag}: off until it is ticked, and JSON asks where the rows are`);
        await p.shot(`${tag}-02-local`);
        await p.type('.dc-source-address input', 'https://nowhere.example.com/x.csv');
        await checkSoon(() => isOn(p, 'Approve and preview'), `${tag}: an address can be approved`);
        await p.guest(`${foot('Approve and preview')}.click(); return true`);
        await checkSoon(() => p.guest('const n = [...doc.querySelectorAll(".dc-source-sheet .dc-form-error")].find((e) => !e.hidden && /reach nowhere/.test(e.textContent)); return !!n && doc.querySelector(".dc-source-address input").value === "https://nowhere.example.com/x.csv"'), `${tag}: a failed fetch says so and keeps the address`);
        await p.type('.dc-source-address input', ADDRESS);
        await checkSoon(async () => (await text(p, '.dc-source-sheet .dc-approve-text')).endsWith(ADDRESS), `${tag}: exactly what will be fetched is on show`);
        await checkSoon(() => isOn(p, 'Approve and preview'), `${tag}: and can be approved once it was`);
        await fits(p, `${tag} address`);
        await p.shot(`${tag}-03-address`);
        await p.guest(`${foot('Approve and preview')}.click(); return true`);
        await p.waitFor('return !!doc.querySelector(".dc-source-sheet .dc-data-import-table tbody tr")', 'the preview');
        await sleep(200);
        check((await p.guest('return doc.querySelector(".dc-source-name input").value')) === 'Daily orders', `${tag}: named after the address`);
        await fits(p, `${tag} preview`);
        await p.shot(`${tag}-04-preview`);
        await p.guest('doc.querySelector(".dc-source-sheet [role=switch]").click(); return true');
        await checkSoon(async () => (await p.guest('return doc.querySelectorAll(".dc-source-sheet tbody tr").length')) === 4, `${tag}: read again without the header`);
        await p.guest('doc.querySelector(".dc-source-sheet [role=switch]").click(); return true');
        await checkSoon(async () => (await p.guest('return doc.querySelectorAll(".dc-source-sheet tbody tr").length')) === 3 && isOn(p, 'Add'), `${tag}: and with it`);
        await sleep(600); // Add takes no press for its first moment
        await p.guest(`${foot('Add')}.click(); return true`);
        await checkSoon(() => p.guest('return !!doc.querySelector("[data-source=daily-orders]") && !doc.querySelector(".dc-source-sheet:not([data-dc-ghost])")'), `${tag}: it joins the sources`);
        const log = await p.host(`${LIVE}.log()`);
        check(log.fetched.length === 2 && log.reads.length === 2, `${tag}: reading it another way fetches nothing again`);
        check(log.added.length === 1 && log.added[0].web.hash === log.fetched[1].hash && log.added[0].web.url === ADDRESS, `${tag}: what was approved is what was added`);
        check(log.freed.length === 0, `${tag}: an added answer is never freed`);
        await sleep(300);
        await p.shot(`${tag}-05-added`);
        // Closing at the preview: the answer is freed, nothing is added.
        if (s.name === 'page-1400') {
          await p.click('.dc-data-sources-top .oc-sdk-btn', { text: 'Add source' });
          await p.click('.dc-source-choice', { text: 'A public web address' });
          await p.type('.dc-source-address input', ADDRESS);
          await checkSoon(() => isOn(p, 'Approve and preview'), `${tag}: a second address`);
          await p.guest(`${foot('Approve and preview')}.click(); return true`);
          await p.waitFor('return !!doc.querySelector(".dc-source-sheet .dc-data-import-table tbody tr")', 'the second preview');
          await p.guest('doc.querySelector(".dc-source-sheet .dc-sheet-head button").click(); return true');
          await checkSoon(async () => { const after = await p.host(`${LIVE}.log()`); return after.freed.length === 1 && after.added.length === 1; }, `${tag}: closing frees the answer and adds nothing`);
        }
        await p.close();
      }
    }
  }
};
