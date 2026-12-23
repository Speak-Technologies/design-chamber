// Visual scenario for Phase 5 T15: live sources in the Sources panel, at page 1400, rail 320 and 480 and phone 390, dark
// and light. Both live kinds are on for this run (`?sources=all`); every route is the fake's (fake-data-live.ts).
//   states     every dataset status at once: a chip in words, a sentence and one way forward each; the one-time line;
//              the settings (stale after, for the page and each source, and refresh on open, off to start with)
//   refresh    the spy: opening, scrolling, filtering, resizing and a theme change ask for nothing; then Refresh, a double
//              click, Stop, a failure and an answer, with the old numbers' age; Refresh all and what it leaves out;
//              offline; an approval from Review…; the open rule asks once, when the page opens
//   folder     Show in folder (a file's card and the ⋯ menu) and Copy path (⋯): the page's own folder is what is sent
//   project    a query on a page with no project: why, Link to a project…, the user's projects, and Try again after
// DATA_SOURCES=<part> runs one part (development only).

const FAKE = 'window.frames[0].__dcFake';
const LIVE = `${FAKE}.dataLive`;
const STORE = 'store-performance';
/** The sample page with filters, for the spy. */
const FILTERED = 'regional-sales';

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.DATA_SOURCES ?? '';
  const part = (name) => only === '' || only === name;
  const SIZES = [
    { name: 'page-1400', surface: 'page', width: 1400, height: 900 },
    { name: 'rail-320', surface: 'panel', width: 320, height: 780 },
    { name: 'rail-480', surface: 'panel', width: 480, height: 780 },
    { name: 'phone-390', surface: 'panel', width: PHONE.width, height: PHONE.height, device: PHONE.device },
  ];
  let PAGE = STORE;
  const at = new Date();
  at.setHours(9, 14, 0, 0);
  const TODAY = at.toISOString();
  const OLD = new Date(Date.now() - 2 * 86_400_000).toISOString();

  /** `first`: live sources that are on the page before it is opened. */
  const open = async (s, theme, label, first = null) => {
    const p = await openPage({ width: s.width, height: s.height, surface: s.surface, theme, label, query: '&ship=data&sources=all', storage: { 'library-view:page': 'tiles' }, ...(s.device ? { device: s.device } : {}) });
    await p.host(`${FAKE}.data.${PAGE === FILTERED ? 'seedFilters' : 'seed'}(); true`);
    if (first !== null) await seed(p, first);
    await enter(p);
    return p;
  };
  const enter = async (p) => {
    await p.waitFor(`return !!doc.querySelector('[data-slug="${PAGE}"]')`, 'the data pages in the library');
    await p.click(`[data-slug="${PAGE}"] button`);
    await p.waitFor('const v = doc.querySelector(".dc-data-view"); return !!v && v.dataset.phase === "ready"', 'the data page');
    await sleep(500);
  };
  const seed = (p, sources, notice = false) => p.host(`${LIVE}.sources(${JSON.stringify(PAGE)}, ${JSON.stringify(sources)}, ${notice}); true`);
  const settle = (p, id, state, message = null) => p.host(`${LIVE}.settle(${JSON.stringify(PAGE)}, ${JSON.stringify(id)}, ${JSON.stringify(state)}, ${JSON.stringify(message)} ?? undefined); true`);
  const refreshes = async (p) => (await p.host(`${LIVE}.log()`)).refreshes;
  const openPanel = async (p, id) => {
    await p.guest('doc.querySelector(".dc-data-sources-btn").click(); return true');
    await p.waitFor(`return !!doc.querySelector('.dc-data-live[data-source="${id}"]')`, 'the live cards');
    await sleep(500);
  };
  const card = (id) => `.dc-data-live[data-source="${id}"]`;
  const says = (p, id) => p.guest(`const c = doc.querySelector(${JSON.stringify(card(id))}); return { status: c?.dataset.status, chip: c?.querySelector('.dc-data-chip')?.textContent, line: c?.querySelector('.dc-data-live-says, .dc-data-source-problem')?.textContent ?? '', error: c?.querySelector('.dc-data-source-error')?.textContent ?? '', action: c?.querySelector('[data-do=main]')?.textContent.trim() ?? null, off: c?.querySelector('[data-do=main]')?.disabled ?? null, focused: doc.activeElement === c?.querySelector('[data-do=main]') }`);
  const press = (p, id) => p.guest(`const b = doc.querySelector(${JSON.stringify(`${card(id)} [data-do=main]`)}); b.focus(); b.click(); return true`);
  const fits = async (p, tag) => check(await p.guest('const b = doc.querySelector(".dc-data-sources-sheet .dc-sheet-body"); const edge = b.getBoundingClientRect().right; return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth + 1 && b.scrollWidth <= b.clientWidth + 1 && [...b.querySelectorAll("button")].filter((n) => n.getClientRects().length > 0).every((n) => n.getBoundingClientRect().right <= edge + 1)'), `${tag}: nothing scrolls or sticks out sideways`);

  const ALL = [
    { id: 'orders-live', title: 'Orders', kind: 'agent', status: 'fresh', acceptedAt: new Date(Date.now() - 20_000).toISOString() },
    { id: 'signups', title: 'Signups', kind: 'web', status: 'stale', acceptedAt: OLD, usedBy: ['signups'] },
    { id: 'quotas', title: 'Quotas', kind: 'agent', status: 'refreshing', acceptedAt: TODAY },
    { id: 'refunds', title: 'Refunds', kind: 'web', status: 'failed', acceptedAt: TODAY },
    { id: 'churn', title: 'Churn', kind: 'agent', status: 'not-approved', acceptedAt: OLD },
    { id: 'visits', title: 'Visits from the marketing site by country and by campaign', kind: 'web', status: 'query-changed', acceptedAt: OLD },
    { id: 'costs', title: 'Costs', kind: 'agent', status: 'held', acceptedAt: TODAY },
    { id: 'leads', title: 'Leads', kind: 'web', status: 'declined', acceptedAt: OLD },
    { id: 'stock', title: 'Stock', kind: 'web', status: 'never-loaded' },
    { id: 'returns', title: 'Returns', kind: 'web', status: 'changed-outside', acceptedAt: TODAY },
    { id: 'rates', title: 'Rates', kind: 'web', status: 'unreadable', acceptedAt: TODAY },
  ];

  if (part('states')) {
    PAGE = STORE;
    for (const s of SIZES) {
      for (const theme of ['dark', 'light']) {
        const tag = `${s.name}-${theme}-data-sources-live`;
        console.log(tag);
        const p = await open(s, theme, tag);
        await seed(p, ALL, true);
        await openPanel(p, 'rates');
        const seen = [];
        for (const one of ALL) seen.push({ id: one.id, want: one.status, ...(await says(p, one.id)) });
        check(seen.every((one) => one.status === one.want && one.chip && one.line.length > 10 && one.action && !one.off), `${tag}: every status has its chip, sentence and way forward (${JSON.stringify(seen.filter((one) => !one.chip || !one.line || !one.action || one.off))})`);
        check(new Set(seen.map((one) => one.chip)).size === ALL.length && new Set(seen.map((one) => one.line)).size === ALL.length, `${tag}: no two statuses read the same`);
        check(await p.guest('return [...doc.querySelectorAll(".dc-data-live")].every((c) => c.querySelectorAll(".dc-data-source-actions button").length === 1)'), `${tag}: one action on each live card`);
        check(seen.find((one) => one.id === 'refunds').line === 'reports.example.com answered 503. Showing data from 09:14.', `${tag}: a failure keeps the old numbers and their age (${seen.find((one) => one.id === 'refunds').line})`);
        check(/stay until it’s done/.test(seen.find((one) => one.id === 'quotas').line), `${tag}: so does a refresh`);
        check(/saved in this data page’s folder/.test(await p.guest('const n = doc.querySelector(".dc-data-live-first"); return n.hidden ? "" : n.textContent')), `${tag}: the one-time line shows`);
        check(await p.guest('const c = doc.querySelector(".dc-data-meta .dc-data-chip"); return !c.hidden && c.textContent === "Refreshing" && !doc.querySelector(".dc-data-asof").hidden && doc.querySelectorAll(".dc-data-part").length > 5'), `${tag}: the page says Refreshing beside its As of, with its numbers still there`);
        await fits(p, tag);
        if (s.width === 320) check(await p.guest('return [...doc.querySelectorAll(".dc-data-source-head")].every((head) => { const chip = head.querySelector(".dc-data-chip"); return !chip || chip.getBoundingClientRect().top >= head.querySelector(".dc-data-source-title").getBoundingClientRect().bottom - 1; })'), `${tag}: the status sits under the name, not squeezing it`);
        if (s.device) {
          const small = await p.guest('return [...doc.querySelectorAll(".dc-data-sources-sheet button, .dc-data-sources-sheet summary")].filter((n) => n.getClientRects().length > 0 && n.getBoundingClientRect().height < 43.5).map((n) => (n.getAttribute("aria-label") ?? n.textContent).trim())');
          check(small.length === 0, `${tag}: every control is big enough for a finger (${small.join(', ')})`);
        }
        await p.shot(`${tag}-01-top`);
        await p.guest('const b = doc.querySelector(".dc-data-sources-sheet .dc-sheet-body"); b.scrollTop = b.scrollHeight * 0.45; return true');
        await sleep(200);
        await p.shot(`${tag}-02-middle`);
        await p.guest('const b = doc.querySelector(".dc-data-sources-sheet .dc-sheet-body"); b.scrollTop = 0; doc.querySelector(".dc-data-live-settings summary").click(); return true');
        await sleep(500);
        check((await p.guest('return doc.querySelector(".dc-data-live-settings summary").textContent')) === 'Stale after 1 hour · Refresh on open is off', `${tag}: the closed settings say what is set`);
        check(await p.guest('return doc.querySelectorAll(".dc-data-live-ages .oc-sdk-select").length === 11 && /web addresses when I open/.test(doc.querySelector(".dc-data-live-settings").textContent)'), `${tag}: an age for each source, and refresh on open names web addresses`);
        await fits(p, `${tag} settings`);
        await p.shot(`${tag}-03-settings`);
        await p.guest('const b = [...doc.querySelectorAll(".dc-data-live-first button")][0]; b.click(); return true');
        await checkSoon(() => p.guest('return doc.querySelector(".dc-data-live-first").hidden'), `${tag}: Got it puts the line away`);
        check((await refreshes(p)).length === 0, `${tag}: drawing every state asked for nothing`);
        await p.close();
      }
    }
  }

  if (part('unloaded')) {
    PAGE = 'support-desk';
    for (const [s, theme] of [[SIZES[0], 'dark'], [SIZES[3], 'light']]) {
      const tag = `${s.name}-${theme}-data-sources-unloaded`;
      console.log(tag);
      const p = await open(s, theme, tag);
      await seed(p, [{ id: 'tickets', title: 'Tickets', kind: 'web', status: 'never-loaded' }]);
      await sleep(700);
      const card = '.dc-data-part[data-part="csat"]';
      const label = await p.guest(`return doc.querySelector(${JSON.stringify(`${card} .dc-data-part-message button`)})?.textContent.trim() ?? ''`);
      check(label === 'Review', `${tag}: a source that was never loaded offers Review first (${label})`);
      check(await p.guest('return doc.querySelector(".dc-data-sources-btn")?.dataset.attention === "true"'), `${tag}: the Sources button shows its dot`);
      await p.guest(`doc.querySelector(${JSON.stringify(`${card} .dc-data-part-message button`)}).click(); return true`);
      await p.waitFor('return !!doc.querySelector(".dc-data-sources-sheet")', 'the Sources sheet from Review');
      await fits(p, tag);
      await p.shot(`${tag}-01-review`);
      await p.close();
    }
  }

  if (part('refresh')) {
    PAGE = FILTERED;
    for (const [s, theme] of [[SIZES[0], 'dark'], [SIZES[3], 'light']]) {
      const tag = `${s.name}-${theme}-data-sources-refresh`;
      console.log(tag);
      const some = [
        { id: 'signups', title: 'Signups', kind: 'web', status: 'stale', acceptedAt: TODAY },
        { id: 'quotas', title: 'Quotas', kind: 'agent', status: 'stale', acceptedAt: TODAY },
        { id: 'churn', title: 'Churn', kind: 'agent', status: 'not-approved', acceptedAt: TODAY },
      ];
      // On the page before it opens, with a stale approved web address: what the open rule would pick.
      const p = await open(s, theme, tag, some);
      check((await refreshes(p)).length === 0, `${tag}: opening the page refreshes nothing while the rule is off`);
      // The spy: everything that isn't a press.
      await p.guest('const box = [...doc.querySelectorAll(".dc-data-view *")].find((n) => n.scrollHeight > n.clientHeight + 50 && getComputedStyle(n).overflowY !== "visible"); if (box) { box.scrollTop = 600; box.scrollTop = 0; } return !!box');
      await p.host(`window.__host.setTheme(${JSON.stringify(theme === 'dark' ? 'light' : 'dark')}); true`);
      await sleep(500);
      await p.host(`window.__host.setTheme(${JSON.stringify(theme)}); true`);
      const queriesBefore = await p.host(`${FAKE}.data.counts().query`);
      const chip = '.dc-data-fchip[data-key="f:region"]';
      if (await p.guest(`return !!doc.querySelector(${JSON.stringify(chip)})`)) await p.click(chip);
      else {
        await p.click('.dc-data-filters-btn');
        await sleep(400);
        await p.click('.dc-data-fsec[data-filter="region"] .dc-data-ffield');
      }
      await sleep(400);
      await p.click('.dc-data-fpop .dc-data-ed-row, .dc-data-fsheet .dc-data-fsec[data-filter="region"] .dc-data-ed-row', { text: 'EU' });
      await sleep(900);
      if (await p.guest('return !!doc.querySelector(".dc-data-fsheet:not([data-dc-ghost])")')) await p.click('.dc-data-fsheet button', { text: 'Show results' });
      else await p.guest('doc.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return true');
      await sleep(400);
      const asks = await p.host(`${FAKE}.data.counts().query`);
      check(asks > queriesBefore, `${tag}: a filter was picked and the numbers were worked out again (${queriesBefore} to ${asks})`);
      await openPanel(p, 'signups');
      await p.guest('const b = doc.querySelector(".dc-data-sources-sheet .dc-sheet-body"); b.scrollTop = 400; b.scrollTop = 0; return true');
      await sleep(400);
      check((await refreshes(p)).length === 0, `${tag}: opening, scrolling, filtering and a theme change refresh nothing`);

      await press(p, 'signups');
      await checkSoon(async () => (await says(p, 'signups')).action === 'Stop', `${tag}: Refresh becomes Stop`);
      await p.guest(`doc.querySelector(${JSON.stringify(`${card('signups')} [data-do=main]`)}).click(); return true`);
      await sleep(250);
      const going = await says(p, 'signups');
      check(going.status === 'refreshing' && going.focused && going.line.includes('The numbers from 09:14 stay'), `${tag}: a double click doesn't stop it, the keyboard is on Stop and the old numbers stay (${JSON.stringify(going)})`);
      check(JSON.stringify(await refreshes(p)) === JSON.stringify([{ datasets: ['signups'], reason: 'click', agent: null }]), `${tag}: one press asks for that one source`);
      await p.shot(`${tag}-01-running`);
      await sleep(700);
      await press(p, 'signups');
      await checkSoon(async () => (await says(p, 'signups')).status === 'stale', `${tag}: Stop leaves it as it was`);
      const stopped = await says(p, 'signups');
      check(stopped.chip === 'Stopped' && stopped.line.startsWith('Stopped.'), `${tag}: and says Stopped rather than going back to Fresh (${JSON.stringify(stopped)})`);

      await press(p, 'signups');
      await checkSoon(async () => (await says(p, 'signups')).status === 'refreshing', `${tag}: refreshing again`);
      await settle(p, 'signups', 'failed', 'reports.example.com answered 503.');
      await checkSoon(async () => (await says(p, 'signups')).line === 'reports.example.com answered 503. Showing data from 09:14.', `${tag}: a failure says why and how old the numbers are`);
      check((await says(p, 'signups')).action === 'Try again', `${tag}: and offers Try again`);
      await press(p, 'signups');
      await checkSoon(async () => (await says(p, 'signups')).status === 'refreshing', `${tag}: tried again`);
      await settle(p, 'signups', 'done');
      await checkSoon(async () => (await says(p, 'signups')).chip === 'Fresh' && (await p.guest(`return doc.querySelector(${JSON.stringify(card('signups'))}).textContent`)).includes('Refreshed just now'), `${tag}: then it is fresh`);

      await p.guest('doc.querySelector(".dc-data-sources-all").click(); return true');
      await checkSoon(async () => (await p.guest('const a = doc.querySelector(".dc-data-live-answer"); return a.hidden ? "" : [...a.querySelectorAll("p, li")].map((n) => n.textContent).join("|")')) === 'Refreshing 2 sources. Left out:|Churn: Not approved for refresh.', `${tag}: Refresh all says what it left out and why`);
      await sleep(400);
      await fits(p, `${tag} all`);
      await p.shot(`${tag}-02-all`);
      await settle(p, 'signups', 'done');
      await settle(p, 'quotas', 'done');

      await sleep(400);
      const asked = (await refreshes(p)).length;
      await seed(p, some);
      await sleep(500);
      await p.guest('Object.defineProperty(win.navigator, "onLine", { configurable: true, get: () => false }); win.dispatchEvent(new win.Event("offline")); return true');
      await checkSoon(async () => (await says(p, 'signups')).line === 'You’re offline. Showing data from 09:14.', `${tag}: offline says so with the age of the numbers`);
      check((await says(p, 'signups')).off === true && (await says(p, 'quotas')).off === false, `${tag}: offline only the web address waits`);
      await p.guest('const a = doc.querySelector(".dc-data-live-answer button"); a?.click(); return true');
      await sleep(400);
      await p.shot(`${tag}-03-offline`);
      check((await refreshes(p)).length === asked, `${tag}: going offline asks for nothing`);
      await p.guest('Object.defineProperty(win.navigator, "onLine", { configurable: true, get: () => true }); win.dispatchEvent(new win.Event("online")); return true');
      await checkSoon(async () => (await says(p, 'signups')).off === false, `${tag}: back online it can be pressed`);
      check((await refreshes(p)).length === asked, `${tag}: and coming back asks for nothing`);

      await press(p, 'churn');
      await p.waitFor('return !!doc.querySelector(".dc-approve-text")', 'the approval sheet from Review');
      await sleep(900);
      check((await p.guest('return doc.querySelector(".dc-approve-title").textContent')) === 'Churn', `${tag}: Review… opens that source's sheet`);
      await p.shot(`${tag}-04-review`);
      await p.guest('const b = doc.querySelector(".dc-approve-sheet .dc-sheet-body"); b.scrollTop = b.scrollHeight; return true');
      await sleep(800);
      await p.guest('[...doc.querySelectorAll(".dc-approve-sheet .dc-sheet-foot .oc-sdk-btn")].find((b) => b.textContent.trim() === "Approve").click(); return true');
      await checkSoon(async () => (await says(p, 'churn')).status === 'refreshing', `${tag}: approved with Refresh now, it is on its way`);
      await settle(p, 'churn', 'done');
      await sleep(500);

      // The open rule: off so far; on, it asks once and only when the page opens.
      await p.guest('doc.querySelector(".dc-data-live-settings summary").click(); return true');
      await sleep(400);
      await p.guest('doc.querySelector(".dc-data-live-settings [role=switch], .dc-data-live-settings input[type=checkbox]").click(); return true');
      await checkSoon(() => p.guest('return /Refresh on open is on/.test(doc.querySelector(".dc-data-live-settings summary").textContent)'), `${tag}: Refresh on open is turned on`);
      check(JSON.stringify((await p.host(`${LIVE}.log()`)).settings) === JSON.stringify([{ refreshOnOpen: true }]), `${tag}: only that setting is sent`);
      const before = (await refreshes(p)).length;
      await seed(p, some);
      await sleep(700);
      check((await refreshes(p)).length === before, `${tag}: turning it on, or a later change, asks for nothing`);
      // One source's own age, and taking an approval back from its ⋯ menu.
      await p.guest('[...doc.querySelectorAll(".dc-data-live-ages .dc-data-live-control")].find((n) => n.textContent.includes("Signups")).querySelector("button").click(); return true');
      await p.waitFor('return !!doc.querySelector("[role=option]")', 'the ages to choose from');
      await p.guest('[...doc.querySelectorAll("[role=option]")].find((n) => n.textContent.trim() === "1 day").click(); return true');
      await checkSoon(async () => (await says(p, 'signups')).line.startsWith('Older than 1 day'), `${tag}: a source can have its own age`);
      check(JSON.stringify((await p.host(`${LIVE}.log()`)).settings.at(-1)) === JSON.stringify({ cacheAgeBySource: { signups: '1d' } }), `${tag}: only that source's age is sent`);
      await p.guest(`doc.querySelector(${JSON.stringify(`${card('quotas')} [data-do=more]`)}).click(); return true`);
      await sleep(400);
      const items = await p.guest('return [...doc.querySelectorAll("[role=menuitem]")].map((n) => n.textContent.trim())');
      check(items.join('|') === 'Show the query…|Remove approval|Remove source', `${tag}: the rest is in its ⋯ menu (${items.join('|')})`);
      await p.shot(`${tag}-05-menu`);
      await p.guest('[...doc.querySelectorAll("[role=menuitem]")].find((n) => n.textContent.trim() === "Remove approval").click(); return true');
      await checkSoon(async () => (await says(p, 'quotas')).status === 'not-approved', `${tag}: Remove approval asks for it again`);
      await seed(p, some);
      await sleep(500);
      await p.guest('doc.querySelector(".dc-data-sources-sheet .dc-sheet-head button").click(); return true');
      await sleep(500);
      await p.guest('[...doc.querySelectorAll("button")].find((b) => b.getClientRects().length > 0 && /^(Library|Back|All designs|Designs)/i.test((b.getAttribute("aria-label") ?? b.textContent).trim())).click(); return true');
      await enter(p);
      await sleep(600);
      const after = (await refreshes(p)).slice(before);
      check(JSON.stringify(after) === JSON.stringify([{ datasets: 'all', reason: 'open', agent: null }]), `${tag}: opening the page asks once, as an open (${JSON.stringify(after)})`);
      await openPanel(p, 'signups');
      check((await says(p, 'signups')).status === 'refreshing' && (await says(p, 'quotas')).status === 'stale', `${tag}: and only the web address runs`);
      await p.close();
    }
  }

  if (part('folder')) {
    PAGE = STORE;
    for (const [s, theme] of [[SIZES[0], 'light'], [SIZES[1], 'dark']]) {
      const tag = `${s.name}-${theme}-data-sources-folder`;
      console.log(tag);
      const p = await open(s, theme, tag);
      // The fake's designs folder (fake-backend.ts).
      const folder = `C:\\Users\\you\\Documents\\Designs\\${PAGE}`;
      const revealed = async () => JSON.parse(await p.host(`JSON.stringify(${FAKE}.systems.revealLog())`));
      const menu = async (label) => {
        await p.guest('doc.querySelector(\'.dc-data-view [aria-label="More actions"]\').click(); return true');
        await p.waitFor('return !!doc.querySelector("[role=menuitem]")', 'the menu');
        await p.guest(`[...doc.querySelectorAll('[role=menuitem]')].find((one) => one.textContent.trim() === ${JSON.stringify(label)}).click(); return true`);
      };
      await menu('Copy path');
      await checkSoon(async () => (await p.host('window.__host.clipboard.at(-1) ?? null')) === folder, `${tag}: Copy path copies the page's folder`);
      await menu('Show in folder');
      await checkSoon(async () => JSON.stringify(await revealed()) === JSON.stringify([{ path: folder }]), `${tag}: ⋯ Show in folder asks for the page's folder`);
      await p.guest('doc.querySelector(".dc-data-sources-btn")?.click(); return true');
      await p.waitFor('return [...doc.querySelectorAll(".dc-data-sources-sheet button")].some((b) => b.textContent.trim() === "Show in folder")', 'a file on its card');
      await p.guest('[...doc.querySelectorAll(".dc-data-sources-sheet button")].find((b) => b.textContent.trim() === "Show in folder").click(); return true');
      await checkSoon(async () => JSON.stringify(await revealed()) === JSON.stringify([{ path: folder }, { path: folder }]), `${tag}: so does the card's`);
      check(await p.guest('return !/Couldn’t/.test(doc.querySelector(".dc-data-sources-sheet").textContent)'), `${tag}: and nothing failed`);
      await p.close();
    }
  }

  if (part('project')) {
    PAGE = STORE;
    for (const [s, theme] of [[SIZES[0], 'light'], [SIZES[1], 'dark'], [SIZES[2], 'light'], [SIZES[3], 'dark']]) {
      const tag = `${s.name}-${theme}-data-sources-project`;
      console.log(tag);
      const p = await open(s, theme, tag);
      const reason = "This data page isn't linked to a project, so the agent can't refresh it. Link it to a project, then try again.";
      await seed(p, [{ id: 'quotas', title: 'Quotas', kind: 'agent', status: 'failed', acceptedAt: TODAY, reason }]);
      await openPanel(p, 'quotas');
      const link = `${card('quotas')} [data-do=link-project]`;
      check(/isn’t linked to a project/.test((await says(p, 'quotas')).line) && (await p.guest(`return doc.querySelector(${JSON.stringify(link)})?.textContent.trim()`)) === 'Link to a project…', `${tag}: the card says why and offers the way out`);
      await fits(p, tag);
      await p.shot(`${tag}-01-card`);
      await p.guest(`const b = doc.querySelector(${JSON.stringify(link)}); b.focus(); b.click(); return true`);
      await p.waitFor('return !!doc.querySelector("[role=menuitem]")', 'the projects');
      await sleep(300);
      await p.shot(`${tag}-02-projects`);
      const name = await p.guest('const one = doc.querySelector("[role=menuitem]"); const words = one.textContent.trim(); one.click(); return words');
      await checkSoon(async () => /^Linked to .+\. Try again to refresh\./.test((await says(p, 'quotas')).line), `${tag}: the pick is kept and the card says what is next (${name})`);
      check((await says(p, 'quotas')).focused && (await p.guest(`return doc.querySelector(${JSON.stringify(link)}) === null`)), `${tag}: Try again has the focus and the link is no longer offered`);
      check((await refreshes(p)).length === 0, `${tag}: linking asks the agent for nothing`);
      await p.shot(`${tag}-03-linked`);
      await p.close();
    }
  }
};
