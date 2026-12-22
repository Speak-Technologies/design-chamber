// Visual scenario for WP-D2 (filters, click to filter and visible formulas on a data page): the real panel and page apps
// with the data type on (`?ship=data`) and the regional-sales page of the fake data backend (fake-data.ts: 240 orders,
// four filters, and a query that answers from them the way the engine does). Walks, at page 1400 and rail 320 and 480
// (dark and light) and the phone:
//   pick      a chip opens its editor (a popover on the page, a bottom sheet on the rail and phone), a pick applies, the
//             query runs again with that value, the numbers change, the live region says what the page is filtered by
//   click     a bar, a slice and a table cell filter by what they show (a menu on a touch screen); a second click undoes
//             it; a click with no filter aimed at its column is a dashed chip; Reset is one click
//   keyboard  Enter opens a chip, arrows move, Space picks, Escape closes with focus back on the chip
//   words     a search and a date range say why they were not sent; a filter the page lost and a value the data lost say
//             "No longer available" with a clear; no rows says so and offers Reset
//   formula   the part menu's Formula shows the words, the formula as written and the engine's reason
//   offline   a failed query keeps the old drawing and the chosen filters
//   motion    reduced motion: chips appear without animation
// DATA_FILTERS=<part> runs one part (development only).

const DATA = 'window.frames[0].__dcFake.data';

export const run = async ({ PHONE, openPage, check, checkSoon, sleep, straight }) => {
  const only = process.env.DATA_FILTERS ?? '';
  const part = (name) => only === '' || only === name;

  const open = async ({ surface, width, height = 900, theme, label, device = null, storage = null }) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=data', storage: { 'library-view:page': 'tiles', ...(storage ?? {}) }, ...(device ? { device } : {}) });
    await p.host(`${DATA}.seedFilters(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"regional-sales\\"]")', 'the regional sales page in the library');
    return p;
  };
  const allDrawn = (p) => p.waitFor('return !doc.querySelector(".dc-data-part[aria-busy=true]")', 'every part to draw', 20000);
  const ready = (p) =>
    p.waitFor('const v = doc.querySelector(".dc-data-view"); if (!v || v.dataset.phase !== "ready") return false; return ![...doc.querySelectorAll(".dc-data-part")].some((n) => n.dataset.state === "loading")', 'the parts to load', 20000);
  const openSales = async (p) => {
    await p.click('[data-slug="regional-sales"] button');
    await p.waitFor('return !!doc.querySelector(".dc-data-view")', 'the data view');
    await ready(p);
    await allDrawn(p);
    await sleep(250);
  };
  const back = async (p) => {
    await p.guest('doc.querySelector(".dc-data-bar button").click(); return true');
    await p.waitFor('return !doc.querySelector(".dc-data-view")', 'the library again');
    await sleep(200);
  };
  const lastQuery = (p) => p.host(`${DATA}.lastQuery()`);
  const queries = async (p) => (await p.host(`${DATA}.counts()`)).query;
  const partText = (p, id) => p.guest(`return doc.querySelector('.dc-data-part[data-part="${id}"] .dc-data-part-body')?.textContent ?? null`);
  // The Orders number as it is drawn (its mark's name is "Orders: 240. ...").
  const orders = async (p) => straight((await p.guest(`return doc.querySelector('.dc-data-part[data-part="orders-count"] .dc-data-mark')?.getAttribute('aria-label') ?? ''`)).replace(/^[^:]*: ([\d,]+).*$/, '$1'));
  const chip = (id) => `.dc-data-fchip[data-key="f:${id}"] .dc-data-fchip-main`;
  // What a filter is set to, as shown. A narrow rail has a chip only for a filter in use: no chip there is "off".
  const OFF = { region: 'All', plan: 'All', period: 'Any date', customer: 'Any text' };
  const chipText = async (p, id) => {
    const at = await p.guest(`return { text: doc.querySelector('.dc-data-fchip[data-key="f:${id}"] .dc-data-fchip-value')?.textContent ?? null, folds: !!doc.querySelector('.dc-data-filters-btn') }`);
    return at.text ?? (at.folds ? OFF[id] : null);
  };
  // Open a filter: its chip, or on a narrow rail, where it has none while it is off, the Filters sheet and its field.
  const openFilter = async (p, id) => {
    if (await p.guest(`return !!doc.querySelector(${JSON.stringify(chip(id))})`)) await p.click(chip(id));
    else {
      await p.click('.dc-data-filters-btn');
      await p.waitFor('return !!doc.querySelector(".dc-data-fsheet")', 'the Filters sheet');
      const field = `.dc-data-fsec[data-filter="${id}"] .dc-data-ffield`;
      if (await p.guest(`return !!doc.querySelector(${JSON.stringify(field)})`)) await p.click(field);
    }
    await p.waitFor(`return !!doc.querySelector('${editor}')`, `the ${id} editor`);
    await sleep(350);
  };
  const row = (id) => `.dc-data-fpop .dc-data-ed-row, .dc-data-fsheet .dc-data-fsec[data-filter="${id}"] .dc-data-ed-row`;
  const showResults = async (p) => {
    if (await p.guest('return !!doc.querySelector(".dc-data-fsheet:not([data-dc-ghost])")')) await p.click('.dc-data-fsheet button', { text: 'Show results' });
    await sleep(300);
  };
  const chip_text_wait = async (p) => {
    await sleep(600);
    return chipText(p, 'period');
  };
  // Headless Chrome only turns Enter into a button's click when the key event carries its text.
  const enter = async (p, selector) => {
    await p.guest(`doc.querySelector(${JSON.stringify(selector)}).focus(); return true`);
    await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter' });
    await sleep(120);
  };
  const resetBtn = '.dc-data-fchip[data-kind="reset"]:not([hidden]) button';
  const editor = '.dc-data-fpop, .dc-data-fsheet';
  const noSideways = async (p, tag) => {
    check(await p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth + 1'), `${tag}: the page does not scroll sideways`);
    check(await p.guest('const s = doc.querySelector(".dc-data-scroll"); return !s || s.scrollWidth <= s.clientWidth + 1'), `${tag}: the grid does not scroll sideways`);
    check(await p.guest('const f = doc.querySelector(".dc-data-filters"); return !f || f.scrollWidth <= f.clientWidth + 1'), `${tag}: the filter bar does not scroll sideways`);
  };
  const settled = async (p, before) => {
    await checkSoon(async () => (await queries(p)) > before, 'the numbers are asked for again');
    await sleep(500);
    await allDrawn(p);
  };

  const surfaces = [
    { name: 'page-1400', surface: 'page', width: 1400, themes: ['dark', 'light'] },
    { name: 'rail-320', surface: 'panel', width: 320, themes: ['light', 'dark'] },
    { name: 'rail-480', surface: 'panel', width: 480, themes: ['dark'] },
    { name: 'phone-390', surface: 'panel', width: PHONE.width, height: PHONE.height, device: PHONE.device, themes: ['light'] },
  ];

  // ------------------------------------------------------------ pick, click, reset
  if (part('pick')) {
    for (const s of surfaces) {
      for (const theme of s.themes) {
        const tag = `${s.name}-${theme}-data-filters`;
        console.log(tag);
        const compact = s.surface === 'panel';
        const touch = Boolean(s.device);
        const p = await open({ surface: s.surface, width: s.width, height: s.height ?? 900, theme, label: tag, device: s.device ?? null });
        await openSales(p);

        // The bar: one chip per filter, nothing narrowing, no Reset yet.
        const chips = await p.guest('return [...doc.querySelectorAll(".dc-data-fchip[data-key^=\\"f:\\"]")].map((n) => n.querySelector(".dc-data-fchip-label").textContent + ": " + n.querySelector(".dc-data-fchip-value").textContent)');
        if (compact) check(chips.length === 0, `${tag}: the filters fold into one button while none is in use (${chips.join(' | ')})`);
        else check(chips.length === 4 && chips[0] === 'Region: All' && chips[1] === 'Plan: All' && chips[2] === 'Period: Any date' && chips[3] === 'Customer: Any text', `${tag}: a chip for each filter says what it is set to (${chips.join(' | ')})`);
        check(await p.guest('const r = doc.querySelector(".dc-data-fchip[data-kind=reset]"); return !r || r.hidden'), `${tag}: Reset is not there while nothing narrows the page`);
        check(await p.guest(`return doc.querySelector('.dc-data-view > [role=status]').textContent.trim() === '7 parts ready.'`), `${tag}: the live region says the parts are ready`);
        if (compact) check(await p.guest('const b = doc.querySelector(".dc-data-filters-btn"); return !!b && b.getAttribute("aria-haspopup") === "dialog" && /Filters/.test(b.textContent)'), `${tag}: a Filters button on the rail`);
        if (!compact) check(await p.guest(`return doc.querySelector(${JSON.stringify(chip('region'))}).getAttribute('aria-label') === 'Region filter, all'`), `${tag}: the chip's name says what it is set to`);
        const all = await orders(p);
        await noSideways(p, tag);
        check(await p.guest('const c = doc.querySelector(".dc-data-part[data-part=share]"); return /n\\/a/.test(c.textContent) && /^These formulas use each other too many times/.test(c.querySelector(".dc-data-na-why")?.textContent ?? "")'), `${tag}: a number that can't be worked out says n/a and why`);
        await p.shot(`${tag}-01-bar`);

        // Pick a region: step 1 the chip, step 2 the value.
        let before = await queries(p);
        if (compact) {
          await p.click('.dc-data-filters-btn');
          await p.waitFor('return !!doc.querySelector(".dc-data-fsheet")', 'the Filters sheet');
          await sleep(350);
          check(await p.guest('return [...doc.querySelectorAll(".dc-data-ffield")].map((f) => f.textContent).join("|") === "All|All|Any date" && !!doc.querySelector(".dc-data-fsec[data-filter=customer] .dc-data-ed-search") && [...doc.querySelectorAll(".dc-data-ffold")].every((f) => f.hidden)'), `${tag}: the sheet holds a field for each filter, folded, and the search box`);
          await p.shot(`${tag}-02-sheet`);
          await p.key('Escape', { focus: '.dc-data-ffield' });
          await sleep(300);
          check(await p.guest('return doc.activeElement === doc.querySelector(".dc-data-filters-btn")'), `${tag}: Escape closes it, focus on the Filters button`);
        }
        await openFilter(p, 'region');
        check(await p.guest(`return !!doc.querySelector('${compact ? '.dc-data-fsheet' : '.dc-data-fpop'}')`), `${tag}: the chip opens ${compact ? 'a bottom sheet' : 'a popover'}`);
        check(await p.guest(`return [...doc.querySelectorAll(${JSON.stringify(row('region'))})].map((r) => r.textContent.trim()).join(',') === 'All,EU,UK,US,APAC,LATAM'`), `${tag}: the values come from the data`);
        if (touch || compact) check(await p.guest(`return [...doc.querySelectorAll(${JSON.stringify(row('region'))})].every((r) => r.getBoundingClientRect().height >= 43.5)`), `${tag}: every row is at least 44 px high`);
        await p.shot(`${tag}-02-open`);
        await p.click(row('region'), { text: 'EU' });
        await settled(p, before);
        check((await lastQuery(p)).filters.region === 'EU', `${tag}: the query ran again with Region EU (${JSON.stringify((await lastQuery(p)).filters)})`);
        check((await chipText(p, 'region')) === 'EU', `${tag}: the chip shows EU`);
        const eu = await orders(p);
        check(eu !== all && Number(eu.replace(/,/g, '')) < Number(all.replace(/,/g, '')), `${tag}: the numbers changed (${all} -> ${eu})`);
        check(await p.guest(`return doc.querySelector('.dc-data-view > [role=status]').textContent.includes('Filtered by Region: EU')`), `${tag}: the live region names the filter`);
        check(await p.guest('const r = doc.querySelector(".dc-data-fchip[data-kind=reset]"); return !!r && !r.hidden'), `${tag}: Reset shows now`);
        if (compact) {
          check(await p.guest('const f = doc.querySelector(".dc-data-fsec[data-filter=region]"); return f.querySelector(".dc-data-ffold").hidden && f.querySelector(".dc-data-ffield").textContent === "EU" && doc.activeElement === f.querySelector(".dc-data-ffield")'), `${tag}: picking one value folds its field, which says EU`);
          await showResults(p);
          check(await p.guest('return !doc.querySelector(".dc-data-fsheet") && doc.activeElement === doc.querySelector(".dc-data-filters-btn") && doc.querySelector(".dc-data-filters-btn").textContent === "Filters (1)"'), `${tag}: Show results closes the sheet; the button counts the filter`);
        } else {
          check(!(await p.guest(`return !!doc.querySelector('${editor}')`)), `${tag}: picking one value closes the editor`);
          check(await p.guest(`return doc.querySelector(${JSON.stringify(chip('region'))}) === doc.activeElement`), `${tag}: focus is back on the chip`);
        }
        await p.shot(`${tag}-03-picked`);

        // Reset: one click.
        before = await queries(p);
        await p.click(resetBtn);
        await settled(p, before);
        check((await orders(p)) === all && Object.keys((await lastQuery(p)).filters).length === 0, `${tag}: Reset puts everything back in one click`);
        check((await chipText(p, 'region')) === 'All', `${tag}: and the chip says All again`);

        // Click a bar: one click filters the page by that region (a touch screen offers a menu first).
        before = await queries(p);
        const bars = '.dc-data-part[data-part="revenue-by-region"] .dc-data-mark';
        await p.click(bars);
        if (touch) {
          await p.waitFor('return !!doc.querySelector("[role=menu]")', 'the mark menu');
          check(await p.guest('return [...doc.querySelectorAll("[role=menu] [role=menuitem]")].map((r) => r.textContent.trim()).join("|") === "Filter to EU|Filter to Pro|Where this number comes from|Show rows|Comment"'), `${tag}: a tap on a bar offers the filter, the working and the rows`);
          await p.shot(`${tag}-04-mark-menu`);
          await p.click('[role=menu] [role=menuitem]', { text: 'Filter to EU' });
        }
        await settled(p, before);
        check((await lastQuery(p)).filters.region === 'EU', `${tag}: a click on a bar filters by its region`);
        check(!(await p.guest('return !!doc.querySelector(".dc-data-trace")')), `${tag}: it did not open the trace`);
        check((await chipText(p, 'region')) === 'EU', `${tag}: the Region chip shows it`);
        await p.shot(`${tag}-05-bar-click`);
        // Undo by clicking it again (or Clear).
        before = await queries(p);
        await p.click(bars);
        if (touch) {
          await p.waitFor('return !!doc.querySelector("[role=menu]")', 'the mark menu again');
          check(await p.guest('return doc.querySelector("[role=menu] [role=menuitem]").textContent.includes("Clear the EU filter")'), `${tag}: the menu says it can be cleared`);
          await p.click('[role=menu] [role=menuitem]', { text: 'Clear the EU filter' });
        }
        await settled(p, before);
        check((await chipText(p, 'region')) === 'All', `${tag}: a second click undoes it`);

        // A slice sets the Plan filter (multi); a table cell with no filter aimed at its column is a dashed chip.
        before = await queries(p);
        await p.click('.dc-data-part[data-part="plan-mix"] .dc-data-mark');
        if (touch) {
          await p.waitFor('return !!doc.querySelector("[role=menu]")', 'the slice menu');
          await p.click('[role=menu] [role=menuitem]', { text: 'Filter to' });
        }
        await settled(p, before);
        check(Array.isArray((await lastQuery(p)).filters.plan) && (await lastQuery(p)).filters.plan.length === 1, `${tag}: a slice filters by its plan`);
        before = await queries(p);
        await p.click('.dc-data-part[data-part="orders-table"] .dc-data-mark');
        if (touch) {
          await p.waitFor('return !!doc.querySelector("[role=menu]")', 'the cell menu');
          await p.click('[role=menu] [role=menuitem]', { text: 'Filter to' });
        }
        await settled(p, before);
        const clicks = (await lastQuery(p)).clicks;
        check(clicks.length === 1 && clicks[0].column === 'customer', `${tag}: a table cell is a temporary click (${JSON.stringify(clicks)})`);
        check(await p.guest('const c = doc.querySelector(".dc-data-fchip[data-kind=click]"); return !!c && getComputedStyle(c).borderTopStyle === "dashed" && !!c.querySelector(".dc-data-fchip-clear")'), `${tag}: it shows as a dashed chip with its own clear`);
        await noSideways(p, tag);
        await p.shot(`${tag}-06-slice-and-cell`);
        // Its clear, then Reset.
        before = await queries(p);
        await p.click('.dc-data-fchip[data-kind=click] .dc-data-fchip-clear');
        await settled(p, before);
        check((await lastQuery(p)).clicks.length === 0, `${tag}: the chip's own clear takes the click off`);
        await p.click(resetBtn);
        await sleep(400);
        await allDrawn(p);

        // The trace stays reachable: a headline number traces; a bar's menu (Shift+click) offers it too.
        await p.click('.dc-data-part[data-part="revenue"] .dc-data-mark');
        await p.waitFor('return !!doc.querySelector(".dc-data-trace .dc-data-trace-value")', 'the trace of a number');
        check(await p.guest('return /SUM\\(sales.amount\\)/.test(doc.querySelector(".dc-data-trace").textContent)'), `${tag}: a headline number still opens its trace, with the formula as written`);
        await p.key('Escape', { focus: '.dc-data-trace button' });
        await sleep(200);

        // Story draws the same filtered numbers with the bar still there, and both choices are kept.
        before = await queries(p);
        await p.click('.dc-data-part[data-part="revenue-by-region"] .dc-data-mark');
        if (touch) {
          await p.waitFor('return !!doc.querySelector("[role=menu]")', 'the mark menu for the story');
          await p.click('[role=menu] [role=menuitem]', { text: 'Filter to EU' });
        }
        await settled(p, before);
        await p.click('.dc-data-views [role=tab]', { text: 'Story' });
        await p.waitFor('return !!doc.querySelector(".dc-story .dc-data-part[data-part=orders-count] .dc-data-mark")', 'the story');
        check(await p.guest(`return doc.querySelector('.dc-story [data-part="orders-count"] .dc-data-mark').getAttribute('aria-label').includes(': ${eu}')`), `${tag}: a story step's number follows the filters`);
        check((await chipText(p, 'region')) === 'EU', `${tag}: the bar says so in Story too`);
        await p.shot(`${tag}-07-story`);
        await back(p);
        await p.click('[data-slug="regional-sales"] button');
        await p.waitFor('return !!doc.querySelector(".dc-story .dc-data-part[data-part=orders-count] .dc-data-mark")', 'the story again');
        check((await chipText(p, 'region')) === 'EU', `${tag}: the view and the filters are both remembered`);
        await p.close();
      }
    }
  }

  // ------------------------------------------------------------ keyboard, a search, a date range
  if (part('keyboard')) {
    for (const [surface, width, theme, device] of [['page', 1400, 'dark', null], ['panel', 320, 'light', null]]) {
      const compact = surface === 'panel';
      const tag = `${surface === 'page' ? 'page-1400' : 'rail-320'}-${theme}-data-filters-keys`;
      console.log(tag);
      const p = await open({ surface, width, height: 900, theme, label: tag, device });
      await openSales(p);
      const before = await queries(p);

      // Enter opens the Plan chip; arrows move; Space picks; Escape closes with focus back on the chip.
      const opener = compact ? '.dc-data-filters-btn' : chip('plan');
      const box = `${compact ? '.dc-data-fsec[data-filter="plan"] ' : ''}.dc-data-ed-box`;
      await enter(p, opener);
      if (compact) {
        await p.waitFor('return !!doc.querySelector(".dc-data-fsheet")', 'the Filters sheet');
        await sleep(200);
        check(await p.guest('return doc.activeElement === doc.querySelector(".dc-data-ffield")'), `${tag}: focus starts on the first field`);
        await enter(p, '.dc-data-fsec[data-filter="plan"] .dc-data-ffield');
        await sleep(300);
        await p.guest(`doc.querySelector(${JSON.stringify(box)}).focus(); return true`);
      }
      await p.waitFor(`return !!doc.querySelector('${editor}')`, 'the plan editor');
      await sleep(150);
      check(await p.guest(`return !!doc.activeElement.closest('${editor}')`), `${tag}: focus moves into the editor`);
      const first = await p.guest('return (doc.activeElement.closest(".dc-data-ed-row") ?? doc.activeElement).textContent.trim()');
      await p.key('ArrowDown', { focus: box });
      const second = await p.guest('return doc.activeElement.closest(".dc-data-ed-row")?.textContent.trim() ?? null');
      check(first === 'Free' && second === 'Pro', `${tag}: an arrow moves to the next value (${first} -> ${second})`);
      await p.key(' ', { code: 'Space' });
      await settledMaybe(p, before, checkSoon, queries);
      check(JSON.stringify((await lastQuery(p)).filters.plan) === '["Pro"]', `${tag}: Space picks it (${JSON.stringify((await lastQuery(p)).filters)})`);
      check(await p.guest('return doc.querySelector(".dc-data-ed-count").textContent === "1 of 4 selected"'), `${tag}: the editor says how many are picked`);
      check((await chipText(p, 'plan')) === 'Pro', `${tag}: the chip shows Pro`);
      check(await p.guest(`return doc.querySelector(${JSON.stringify(chip('plan'))}).getAttribute('aria-label') === 'Plan filter, 1 of 4 selected'`), `${tag}: a screen reader hears "Plan filter, 1 of 4 selected"`);
      await p.shot(`${tag}-01-multi`);
      await p.key('Escape', { focus: box });
      await checkSoon(() => p.guest(`return !doc.querySelector('${editor}')`), `${tag}: Escape closes the editor`);
      await checkSoon(() => p.guest(`return doc.activeElement === doc.querySelector(${JSON.stringify(opener)})`), `${tag}: and focus is on what opened it`);

      // A search: a character the service would refuse is said before it is sent.
      let sent = await queries(p);
      await openFilter(p, 'customer');
      await p.type('.dc-data-ed-search', 'a;b');
      await sleep(500);
      check(await p.guest('const e = doc.querySelector(".dc-data-ed[data-kind=search] .dc-data-ed-error"); return !e.hidden && e.textContent.includes("letters, numbers")'), `${tag}: a search says which characters are allowed`);
      check((await queries(p)) === sent, `${tag}: and nothing was sent`);
      check(await p.guest('return doc.querySelector(".dc-data-ed-search").getAttribute("aria-invalid") === "true"'), `${tag}: the box is marked invalid`);
      await p.shot(`${tag}-02-search-refused`);
      await p.type('.dc-data-ed-search', 'north');
      await p.key('Enter', { focus: '.dc-data-ed-search' });
      await settledMaybe(p, sent, checkSoon, queries);
      check((await lastQuery(p)).filters.customer === 'north', `${tag}: Enter applies a search (${JSON.stringify((await lastQuery(p)).filters)})`);
      check((await chipText(p, 'customer')) === '“north”', `${tag}: the chip shows what it contains`);
      check(!(await p.guest(`return !!doc.querySelector('${editor}')`)), `${tag}: Enter closes it`);

      // A date range: out of order is said, a preset applies.
      sent = await queries(p);
      await openFilter(p, 'period');
      await p.waitFor('return !!doc.querySelector(".dc-data-ed-date")', 'the date range');
      await p.guest('const [a, b] = doc.querySelectorAll(".dc-data-ed-date"); const set = (el, v) => { el.value = v; el.dispatchEvent(new Event("change", { bubbles: true })); }; set(a, "2026-12-01"); set(b, "2026-11-01"); return true');
      await sleep(200);
      check(await p.guest('const e = doc.querySelector(".dc-data-ed[data-kind=date-range] .dc-data-ed-error"); return !e.hidden && e.textContent === "The start comes after the end."'), `${tag}: a range out of order says so`);
      await sleep(600);
      check(await p.guest('return [...doc.querySelectorAll(".dc-data-ed-date")].map((d) => d.value).join("|") === "2026-12-01|2026-11-01" && !doc.querySelector(".dc-data-ed[data-kind=date-range] .dc-data-ed-error").hidden'), `${tag}: the dates typed stay there to be put right, with the reason`);
      await p.shot(`${tag}-03-date-refused`);
      await p.click('.dc-data-ed-preset', { text: 'Last 30 days' });
      await settledMaybe(p, sent, checkSoon, queries);
      const period = (await lastQuery(p)).filters.period;
      check(period?.to === '2026-12-19' && period?.from <= period?.to, `${tag}: a quick range applies (${JSON.stringify(period)})`);
      await showResults(p);
      check(/ to /.test((await chipText(p, 'period')) ?? ''), `${tag}: the chip shows the dates`);
      await noSideways(p, tag);
      await p.shot(`${tag}-04-all-set`);

      // It is remembered: leave the page and open it again.
      await back(p);
      await openSales(p);
      const again = (await lastQuery(p)).filters;
      check(again.customer === 'north' && JSON.stringify(again.plan) === '["Pro"]' && again.period?.to === '2026-12-19', `${tag}: the filters are remembered for this page (${JSON.stringify(again)})`);
      check((await chipText(p, 'customer')) === '“north”', `${tag}: and the chips show them`);
      void compact;
      await p.close();
    }
  }

  // ------------------------------------------------------------ what the page lost, and no rows
  if (part('lost')) {
    for (const [surface, width, theme] of [['page', 1400, 'light'], ['panel', 320, 'dark']]) {
      const tag = `${surface === 'page' ? 'page-1400' : 'rail-320'}-${theme}-data-filters-lost`;
      console.log(tag);
      const p = await open({ surface, width, height: 900, theme, label: tag, storage: { [`data-view:${surface === 'page' ? 'page' : 'panel'}:regional-sales`]: { view: 'dashboard', filters: { region: 'Atlantis', 'old-one': 'x', plan: ['Pro', 'Gold'], period: { from: '2020-01-01', to: '2020-02-01' } } } } });
      await openSales(p);
      check(await p.guest('return doc.querySelector(".dc-data-view").dataset.phase === "ready" && doc.querySelectorAll(".dc-data-part").length === 7'), `${tag}: the page draws, not an error`);
      check((await chipText(p, 'region')) === 'No longer available', `${tag}: a value the data lost says so`);
      check(await p.guest('const c = doc.querySelector(".dc-data-fchip[data-key=\\"g:old-one\\"]"); return !!c && c.textContent.includes("No longer available") && !!c.querySelector(".dc-data-fchip-clear")'), `${tag}: a filter the page lost says so, with a clear`);
      check((await chip_text_wait(p)) === "That value isn’t allowed here.", `${tag}: a value the service refused shows its sentence on the chip`);
      check(await p.guest('return doc.querySelector(".dc-data-fchip[data-key=\\"f:period\\"]").dataset.tone === "warning"'), `${tag}: with a warning tone`);
      check((await chipText(p, 'plan')) === 'No longer available', `${tag}: a plan the data never had says it is no longer available`);
      await noSideways(p, tag);
      await p.shot(`${tag}-01-lost`);
      // Clear each: the page is back to all of it, and the other keys the host kept are left alone.
      let before = await queries(p);
      await p.click('.dc-data-fchip[data-key="g:old-one"] .dc-data-fchip-clear');
      await sleep(300);
      await p.click('.dc-data-fchip[data-key="f:region"] .dc-data-fchip-clear');
      await p.click('.dc-data-fchip[data-key="f:plan"] .dc-data-fchip-clear');
      await p.click('.dc-data-fchip[data-key="f:period"] .dc-data-fchip-clear');
      await settledMaybe(p, before, checkSoon, queries);
      check(await p.guest('return doc.querySelectorAll(".dc-data-fchip[data-tone=warning]").length === 0'), `${tag}: every one of them clears`);

      // No rows.
      before = await queries(p);
      await openFilter(p, 'customer');
      await p.type('.dc-data-ed-search', 'zzz');
      await p.key('Enter', { focus: '.dc-data-ed-search' });
      await settledMaybe(p, before, checkSoon, queries);
      await checkSoon(async () => (await p.guest('return [...doc.querySelectorAll(".dc-data-part")].filter((n) => n.dataset.state === "no-rows").length')) >= 6, `${tag}: parts say there are no rows`);
      check(await p.guest('return [...doc.querySelectorAll(".dc-data-part[data-state=no-rows]")].every((n) => /No rows match these filters\\./.test(n.textContent) && [...n.querySelectorAll("button")].some((b) => b.textContent.trim() === "Reset filters"))'), `${tag}: each says so and offers Reset filters`);
      await p.shot(`${tag}-02-no-rows`);
      before = await queries(p);
      await p.click('.dc-data-part[data-state=no-rows] .dc-data-part-message button', { text: 'Reset filters' });
      await settledMaybe(p, before, checkSoon, queries);
      await checkSoon(async () => (await p.guest('return [...doc.querySelectorAll(".dc-data-part")].every((n) => n.dataset.state === "ok")')), `${tag}: Reset on a part brings the rows back`);
      check((await chipText(p, 'customer')) === 'Any text', `${tag}: and clears the chip`);
      await p.close();
    }
  }

  // ------------------------------------------------------------ formulas
  if (part('formula')) {
    for (const [surface, width, theme] of [['page', 1400, 'dark'], ['panel', 320, 'light']]) {
      const compact = surface === 'panel';
      const tag = `${surface === 'page' ? 'page-1400' : 'rail-320'}-${theme}-data-formula`;
      console.log(tag);
      const p = await open({ surface, width, height: 900, theme, label: tag });
      await openSales(p);
      const menu = '.dc-data-part[data-part="revenue"] .dc-data-part-more';
      await p.click(menu);
      await p.waitFor('return !!doc.querySelector("[role=menu]")', 'the part menu');
      check(await p.guest('return [...doc.querySelectorAll("[role=menu] [role=menuitem]")].map((r) => r.textContent.trim()).join("|").endsWith("Ask the agent|Where this number comes from|Formula|Show rows|Copy part link")'), `${tag}: the part menu has a Formula row, after the hand edits`);
      await p.click('[role=menu] [role=menuitem]', { text: 'Formula' });
      await p.waitFor('return !!doc.querySelector(".dc-data-formula-card .dc-data-formula")', 'the formula card');
      check(await p.guest('const f = doc.querySelector(".dc-data-formula-card .dc-data-formula"); return f.querySelector(".dc-data-formula-name").textContent === "Revenue" && f.querySelector(".dc-data-formula-words").textContent === "The amount of every order added up." && f.querySelector(".dc-data-formula-code").textContent === "SUM(sales.amount)"'), `${tag}: it shows the words and the formula as written`);
      check(await p.guest('const c = doc.querySelector(".dc-data-formula-card"); return c.scrollWidth <= c.clientWidth + 1'), `${tag}: the card does not scroll sideways`);
      await p.shot(`${tag}-01-formula`);
      await p.key('Escape', { focus: '.dc-data-formula-card button' });
      await checkSoon(() => p.guest('return !doc.querySelector(".dc-data-formula-card")'), `${tag}: Escape closes it`);
      await checkSoon(() => p.guest(`return doc.activeElement === doc.querySelector(${JSON.stringify(menu)})`), `${tag}: and focus is back on the part's menu`);

      // A formula that can't be worked out says why, in the engine's words (the 2,000-part limit).
      await p.click('.dc-data-part[data-part="share"] .dc-data-part-more');
      await p.waitFor('return !!doc.querySelector("[role=menu]")', 'the part menu');
      await p.click('[role=menu] [role=menuitem]', { text: 'Formula' });
      await p.waitFor('return !!doc.querySelector(".dc-data-formula-card .dc-data-formula-reason")', 'the reason');
      check(await p.guest('return /more than 2,000 parts/.test(doc.querySelector(".dc-data-formula-reason").textContent) && doc.querySelector(".dc-data-formula-reason").textContent.startsWith("This can’t be worked out:")'), `${tag}: the 2,000-part sentence is shown`);
      await p.shot(`${tag}-02-reason`);
      void compact;
      await p.close();
    }
  }

  // ------------------------------------------------------------ the service is down, and reduced motion
  if (part('offline')) {
    const tag = 'rail-480-dark-data-filters-offline';
    console.log(tag);
    const p = await open({ surface: 'panel', width: 480, theme: 'dark', label: tag });
    await openSales(p);
    const drawn = await p.guest('return doc.querySelectorAll(".dc-data-part").length');
    const old = await orders(p);
    await p.host(`${DATA}.failQueries(1); true`);
    const before = await queries(p);
    await openFilter(p, 'region');
    await p.click(row('region'), { text: 'EU' });
    await sleep(900);
    check((await p.guest('return doc.querySelectorAll(".dc-data-part").length')) === drawn && (await orders(p)) === old, `${tag}: the old drawing stays when the question fails (${old})`);
    check((await chipText(p, 'region')) === 'EU', `${tag}: and the chip keeps the choice`);
    check((await p.host('(document.getElementById("toasts")?.textContent ?? "")')).includes('The numbers on show are from before'), `${tag}: a toast says the numbers are from before`);
    check(!(await p.guest('return doc.querySelector(".dc-data-view").hasAttribute("data-refreshing")')), `${tag}: it is not left looking busy`);
    void before;
    await p.shot(`${tag}-01-failed`);
    await p.close();
  }

  if (part('motion')) {
    const tag = 'page-1400-dark-data-filters-reduced-motion';
    console.log(tag);
    const p = await open({ surface: 'page', width: 1400, theme: 'dark', label: tag });
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await openSales(p);
    await p.click(chip('region'));
    await p.click('.dc-data-ed-row', { text: 'EU' });
    await sleep(300);
    check(await p.guest('const c = doc.querySelector(".dc-data-fchip-clear"); return !!c && getComputedStyle(c.closest(".dc-data-fchip")).animationName === "none"'), `${tag}: chips appear without an animation`);
    await p.host(`${DATA}.holdQueries(1200); true`);
    await p.click(chip('region'));
    await p.click('.dc-data-ed-row', { text: 'UK' });
    await sleep(500);
    check(await p.guest('return getComputedStyle(doc.querySelector(".dc-data-grid")).transitionDuration === "0s"'), `${tag}: the dim while it loads has no transition`);
    await p.close();
  }
};

/** Waits until the view asked again after the action, then lets the drawing settle (a pick may fire more than one query). */
const settledMaybe = async (p, before, checkSoon, queries) => {
  await checkSoon(async () => (await queries(p)) > before, 'the numbers are asked for again');
  await new Promise((resolve) => setTimeout(resolve, 600));
};
