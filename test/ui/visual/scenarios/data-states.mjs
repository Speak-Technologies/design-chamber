// Visual scenario for Phase 5 T18: run states, held rows, Apply and refresh, a restart and Duplicate, at page 1400,
// rail 320 and phone 390. Every route is the fake's (fake-data-live.ts).

const FAKE = 'window.frames[0].__dcFake';
const LIVE = `${FAKE}.dataLive`;
const STORE = 'store-performance';
const FILTERED = 'regional-sales';
const ROWS_QUERY = 'select region, sum(revenue) as revenue\nfrom orders\nwhere day >= :since and refunded = false\ngroup by region\norder by revenue';

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const SIZES = [
    { name: 'page-1400', surface: 'page', width: 1400, height: 900, theme: 'dark' },
    { name: 'rail-320', surface: 'panel', width: 320, height: 780, theme: 'light' },
    { name: 'phone-390', surface: 'panel', width: PHONE.width, height: PHONE.height, device: PHONE.device, theme: 'dark' },
  ];
  const open = async (s, slug, label) => {
    const p = await openPage({ width: s.width, height: s.height, surface: s.surface, theme: s.theme, label, query: '&ship=data&sources=all', storage: { 'library-view:page': 'tiles' }, ...(s.device ? { device: s.device } : {}) });
    await p.host(`${FAKE}.data.${slug === FILTERED ? 'seedFilters' : 'seed'}(); true`);
    await p.waitFor(`return !!doc.querySelector('[data-slug="${slug}"]')`, 'the data pages in the library');
    await p.click(`[data-slug="${slug}"] button`);
    await p.waitFor('const v = doc.querySelector(".dc-data-view"); return !!v && v.dataset.phase === "ready"', 'the data page');
    await sleep(500);
    return p;
  };
  const call = (p, code) => p.host(`${LIVE}.${code}; true`);
  const card = (id) => `.dc-data-live[data-source="${id}"]`;
  const buttons = (p, id) => p.guest(`return [...doc.querySelectorAll(${JSON.stringify(`${card(id)} .dc-data-source-actions button`)})].map((b) => b.textContent.trim()).join('|')`);
  const text = (p, selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`);
  const fits = async (p, sheet, tag) => check(await p.guest(`const b = doc.querySelector(${JSON.stringify(`${sheet} .dc-sheet-body`)}); const edge = b.getBoundingClientRect().right; return b.scrollWidth <= b.clientWidth + 1 && [...doc.querySelectorAll(${JSON.stringify(`${sheet} button`)})].filter((n) => n.getClientRects().length > 0).every((n) => n.getBoundingClientRect().right <= edge + 2)`), `${tag}: nothing sticks out sideways`);
  const press = (p, selector, label) => p.guest(`const b = [...doc.querySelectorAll(${JSON.stringify(selector)})].find((n) => n.getClientRects().length > 0 && n.textContent.trim() === ${JSON.stringify(label)}); if (!b || b.disabled) return false; b.click(); return true`);

  for (const s of SIZES) {
    const tag = `${s.name}-${s.theme}-data-states`;
    console.log(tag);
    const p = await open(s, STORE, tag);
    // A card over a source that is loading for the first time: it says so and offers Stop, never a chat turn.
    await p.host(`${FAKE}.data.unload(${JSON.stringify(STORE)}, ["revenue", "orders-count"], "Quotas"); true`);
    await call(p, `sources(${JSON.stringify(STORE)}, [{ id: "quotas", title: "Quotas", kind: "agent", status: "refreshing" }])`);
    const cards = () => p.guest('return [...doc.querySelectorAll(".dc-data-part[data-part=revenue], .dc-data-part[data-part=orders-count]")].map((c) => `${c.querySelector(".dc-data-part-message p")?.textContent}|${[...c.querySelectorAll(".dc-data-part-message button")].map((b) => b.textContent.trim()).join("+")}`).join(" ; ")');
    await checkSoon(async () => (await cards()) === 'Loading Quotas…|Stop ; Loading Quotas…|Stop', `${tag}: a loading card says so and offers Stop`);
    await p.shot(`${tag}-00-loading-card`);
    await press(p, '.dc-data-part[data-part=revenue] button', 'Stop');
    await checkSoon(async () => (await cards()).startsWith("Couldn't load Quotas"), `${tag}: Stop on the card ends the run (${await cards()})`);
    await p.host(`${FAKE}.data.unload(${JSON.stringify(STORE)}, [], ""); true`);
    await call(p, `sources(${JSON.stringify(STORE)}, ${JSON.stringify([
      { id: 'quotas', title: 'Quotas', kind: 'agent', status: 'refreshing', acceptedAt: new Date().toISOString() },
      { id: 'costs', title: 'Costs', kind: 'agent', status: 'held', acceptedAt: new Date().toISOString() },
      { id: 'churn', title: 'Churn', kind: 'agent', status: 'stale', certifiedIn: '/work/shop', acceptedAt: new Date(Date.now() - 2 * 86_400_000).toISOString() },
    ])})`);
    await call(p, `held(${JSON.stringify(STORE)}, "costs", ${JSON.stringify(ROWS_QUERY)})`);
    await call(p, `settle(${JSON.stringify(STORE)}, "quotas", "waiting-user")`);
    await p.guest('doc.querySelector(".dc-data-sources-btn").click(); return true');
    await p.waitFor(`return !!doc.querySelector('${card('costs')}')`, 'the live cards');
    await sleep(600);
    await checkSoon(async () => (await buttons(p, 'quotas')) === 'Open chat|Stop', `${tag}: waiting offers the chat and Stop`);
    check(/waiting for your OK in chat/.test(await text(p, card('quotas'))), `${tag}: and says so`);
    check((await buttons(p, 'costs')) === 'Review rows…', `${tag}: held rows offer their review`);
    check(await p.guest('return [...doc.querySelectorAll(".dc-data-live > .dc-data-source-note")].every((n) => n.scrollWidth <= n.clientWidth + 1)'), `${tag}: no note is cut off`);
    check(/Certified in shop/.test(await text(p, card('churn'))), `${tag}: certified names its project`);
    await fits(p, '.dc-data-sources-sheet', tag);
    await p.shot(`${tag}-01-cards`);
    await call(p, `settle(${JSON.stringify(STORE)}, "quotas", "long")`);
    await checkSoon(async () => (await buttons(p, 'quotas')) === 'Keep waiting|Open chat|Stop', `${tag}: a long run can be waited for`);
    await p.shot(`${tag}-02-long`);
    await call(p, `restart(${JSON.stringify(STORE)})`);
    await checkSoon(async () => /restarted while refreshing\. Refresh again\./.test(await text(p, card('quotas'))), `${tag}: a restart is said on the card`);
    await p.shot(`${tag}-03-restart`);

    await press(p, `${card('costs')} button`, 'Review rows…');
    await p.waitFor('return !!doc.querySelector(".dc-held-sheet .dc-held-text")', 'the held review');
    await sleep(900);
    check((await p.guest('return doc.querySelectorAll(".dc-held-line[data-differs=true] .dc-held-sign").length')) >= 2, `${tag}: differing lines carry a sign`);
    await fits(p, '.dc-held-sheet', `${tag} held`);
    await p.shot(`${tag}-04-held`);
    await call(p, `held(${JSON.stringify(STORE)}, "costs", "select 1", true)`);
    await press(p, '.dc-held-sheet .dc-sheet-foot button', 'Use these rows');
    await checkSoon(async () => (await p.guest('return [...doc.querySelectorAll(".dc-held-foot button")].filter((b) => b.getClientRects().length > 0).map((b) => b.textContent.trim()).join("|")')) === 'Discard|Review again', `${tag}: after a 409 only Review again and Discard`);
    await p.shot(`${tag}-05-held-409`);
    await press(p, '.dc-held-foot button', 'Review again');
    await sleep(900);
    await press(p, '.dc-held-foot button', 'Discard');
    await checkSoon(() => p.guest('return !doc.querySelector(".dc-held-sheet:not([data-dc-ghost])")'), `${tag}: Discard closes the review`);

    // The approval changes while the rows are on show: what Use does changes, so it is drawn and read again.
    const long = (last) => `${Array.from({ length: 60 }, (_, i) => `  , sum(column_${i})`).join('\n')}\n${last}`;
    await call(p, `sources(${JSON.stringify(STORE)}, [{ id: "costs", title: "Costs", kind: "agent", status: "held", acceptedAt: new Date().toISOString() }])`);
    await call(p, `rewrite(${JSON.stringify(STORE)}, "costs", ${JSON.stringify(long('from orders'))})`);
    await call(p, `held(${JSON.stringify(STORE)}, "costs", ${JSON.stringify(long('from orders'))})`);
    await p.waitFor(`return [...doc.querySelectorAll('${card('costs')} button')].some((b) => b.textContent.trim() === 'Review rows…')`, 'the held card again');
    await press(p, `${card('costs')} button`, 'Review rows…');
    await p.waitFor('return !!doc.querySelector(".dc-held-sheet .dc-held-text")', 'the held review again');
    await sleep(900);
    const useOff = () => p.guest('return [...doc.querySelectorAll(".dc-held-sheet:not([data-dc-ghost]) .dc-held-foot button")].find((b) => b.textContent.trim() === "Use these rows")?.disabled');
    const toEnd = () => p.guest('const b = doc.querySelector(".dc-held-sheet:not([data-dc-ghost]) .dc-sheet-body"); b.scrollTop = b.scrollHeight; return true');
    check((await useOff()) === false, `${tag}: approved query, Use is ready`);
    for (const [state, what] of [['declined', 'declined elsewhere'], ['pending', 'changed once more']]) {
      await call(p, `decide(${JSON.stringify(STORE)}, "costs", "${state}")`);
      await checkSoon(async () => /approval changed/.test(await text(p, '.dc-held-sheet .dc-sheet-body')), `${tag}: ${what}, the sheet says so`);
      await sleep(900);
      check(/also approves/.test(await text(p, '.dc-held-sheet .dc-approve-caution')), `${tag}: ${what}, using would now approve`);
      check((await useOff()) === true, `${tag}: ${what}, Use waits for the text to be read again`);
      await toEnd();
      await checkSoon(async () => (await useOff()) === false, `${tag}: ${what}, ready once read`);
    }
    await p.shot(`${tag}-05b-held-approval`);
    await p.close();

    const f = await open(s, FILTERED, `${tag}-filters`);
    await call(f, `sources(${JSON.stringify(FILTERED)}, ${JSON.stringify([{ id: 'sales', title: 'Sales', kind: 'agent', status: 'stale', acceptedAt: new Date().toISOString() }])})`);
    await call(f, `asks(${JSON.stringify(FILTERED)}, "region", "sales", "region")`);
    await sleep(900);
    await f.guest('doc.querySelector(".dc-data-sources-btn")?.click() ?? [...doc.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "More actions").click(); return true');
    await f.waitFor(`return !!doc.querySelector('${card('sales')}')`, 'the sales card');
    check(/uses a model turn/.test(await text(f, card('sales'))), `${tag}: the model turn line before the first agent refresh`);
    await f.guest('doc.querySelector(".dc-data-sources-sheet .dc-sheet-head button").click(); return true');
    await sleep(500);
    if (s.surface === 'page') {
      await f.click('.dc-data-fchip[data-key="f:region"] .dc-data-fchip-main');
      await sleep(400);
      await f.click('.dc-data-fpop .dc-data-ed-row', { text: 'EU' });
    } else {
      await f.click('.dc-data-filters-btn');
      await sleep(400);
      await f.click('.dc-data-fsec[data-filter="region"] .dc-data-ffield');
      await sleep(400);
      await f.click('.dc-data-fsheet .dc-data-fsec[data-filter="region"] .dc-data-ed-row', { text: 'EU' });
      await sleep(500);
      await f.shot(`${tag}-06-sheet`);
      await fits(f, '.dc-data-fsheet', `${tag} filter sheet`);
      check(await f.guest('return [...doc.querySelectorAll(".dc-data-fsheet .dc-sheet-foot button")].filter((b) => b.getClientRects().length > 0).every((b) => b.getBoundingClientRect().right <= doc.documentElement.clientWidth + 1 && b.getBoundingClientRect().left >= -1)'), `${tag}: every button of the filter sheet is on screen`);
      await press(f, '.dc-data-fsheet button', 'Show results');
    }
    await sleep(700);
    const refreshes = async () => (await f.host(`${LIVE}.log()`)).refreshes;
    check((await refreshes()).length === 0, `${tag}: picking a source filter asks for nothing`);
    check(/Nothing changes until you press it/.test(await text(f, '.dc-data-ask')), `${tag}: and says so`);
    await f.shot(`${tag}-07-pending`);
    await press(f, '.dc-data-ask button', 'Apply and refresh');
    await checkSoon(async () => (await refreshes()).length === 1, `${tag}: Apply and refresh asks once`);
    check(JSON.stringify((await refreshes())[0]) === JSON.stringify({ datasets: ['sales'], reason: 'click', agent: null, params: { region: 'EU' } }), `${tag}: with the value`);
    check(/numbers stay as they are/.test(await text(f, '.dc-data-ask')), `${tag}: the old numbers stay while it runs`);
    await f.shot(`${tag}-08-running`);
    await call(f, `settle(${JSON.stringify(FILTERED)}, "sales", "done")`);
    await checkSoon(() => f.guest('return doc.querySelector(".dc-data-ask")?.hidden === true'), `${tag}: applied once the rows are in`);
    const chip = () => text(f, '.dc-data-fchip[data-key="f:region"]');
    check(/EU/.test(await chip()) && !/\(/.test(await chip()), `${tag}: the chip says what was loaded`);

    await f.guest('[...doc.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "More actions").click(); return true');
    await sleep(400);
    await press(f, '[role=menuitem]', 'Duplicate…');
    await sleep(600);
    check(await f.guest('return /Duplicate data page/.test(doc.body.textContent) && /Keep approvals/.test(doc.body.textContent)'), `${tag}: Duplicate asks for a name and about approvals`);
    await f.click('.oc-sdk-check-label', { text: 'Keep approvals' });
    await checkSoon(() => f.guest('return doc.querySelector(".oc-sdk-check")?.getAttribute("aria-checked") === "true"'), `${tag}: clicking the words ticks Keep approvals`);
    await f.click('.oc-sdk-check-label', { text: 'Keep approvals' });
    await checkSoon(() => f.guest('return doc.querySelector(".oc-sdk-check")?.getAttribute("aria-checked") === "false"'), `${tag}: clicking the words again unticks it`);
    await f.shot(`${tag}-09-duplicate`);
    await call(f, 'holdDuplicate()');
    await press(f, '.dc-sheet-foot button', 'Duplicate');
    await sleep(300);
    await press(f, '.dc-sheet-foot button', 'Cancel');
    await sleep(500);
    await call(f, 'releaseDuplicate()');
    await checkSoon(async () => (await f.host('JSON.stringify(window.__host.toasts.map((t) => t.message))')).includes('Made Regional sales copy.'), `${tag}: a cancelled Duplicate still says the copy was made`);
    await sleep(600);
    check(await f.guest('const v = doc.querySelector(".dc-data-view"); return !!v && v.dataset.phase === "ready" && /Regional sales/.test(doc.body.textContent)'), `${tag}: and stays on this page`);

    // Another window, nothing stored: the applied value comes from the rows' record.
    const other = await open({ ...s, ...(s.surface === 'page' ? { name: 'rail-480', surface: 'panel', width: 480 } : { name: 'page-1400', surface: 'page', width: 1400, height: 900, device: undefined }) }, FILTERED, `${tag}-other`);
    await call(other, `sources(${JSON.stringify(FILTERED)}, [{ id: "sales", title: "Sales", kind: "agent", status: "fresh", acceptedAt: new Date().toISOString(), loadedWith: [{ name: "region", value: "EU", changed: true }] }])`);
    await call(other, `asks(${JSON.stringify(FILTERED)}, "region", "sales", "region")`);
    await checkSoon(async () => /Region[: ]*EU/.test(await text(other, '.dc-data-fchip[data-key="f:region"]')), `${tag}: the other view says Region: EU`);
    check(await other.guest('return !doc.querySelector(".dc-data-ask") || doc.querySelector(".dc-data-ask").hidden'), `${tag}: and has nothing to apply there`);
    await other.shot(`${tag}-10-other-view`);
    await other.close();
    await f.close();
  }
};
