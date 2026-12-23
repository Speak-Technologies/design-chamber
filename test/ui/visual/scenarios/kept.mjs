// "Kept yours" (documentation/specs/phase-5-watch.md, task C4): the button under the watch bar and its drawer on a page,
// in the rail at 320 and 480 px and on a phone, dark and light. The bar is mounted by the harness (watch-bench.ts) and
// the guard is played by the fake (`window.frames[0].__dcFake.kept.set`).

const COFFEE = 'coffee-subscription';
const PHONE = { formFactor: 'phone', pointer: 'coarse', insets: { top: 47, right: 0, bottom: 34, left: 0 }, keyboard: 0 };
const CONFIGS = [
  { surface: 'page', width: 1400, theme: 'dark' },
  { surface: 'page', width: 1400, theme: 'light' },
  { surface: 'panel', width: 320, theme: 'dark' },
  { surface: 'panel', width: 320, theme: 'light' },
  { surface: 'panel', width: 480, theme: 'dark' },
  { surface: 'panel', width: 390, theme: 'light', phone: true },
];

const entry = (id, words, where, over = {}) => ({ id, at: '2026-01-01T10:00:00.000Z', state: 'kept', what: { kind: 'item', where, words }, canUseAgents: true, ...over });
const list = (over = {}) => ({ entries: [], more: 0, stopped: false, dropped: false, ...over });
const MIXED = list({
  entries: [
    entry('e_1', 'Buy oat milk for the tasting', 'Launch plan'),
    entry('e_2', 'Headline', 'Home', { state: 'lost', canUseAgents: false }),
    entry('e_3', 'sticky', 'Launch plan', { canUseAgents: false }),
  ],
});
const LONG = list({ entries: Array.from({ length: 30 }, (_, n) => entry(`e_${n}`, `A rather long note about step ${n} of the sign up flow`, 'Sign up and onboarding')), more: 12 });

const scenario = async (config, h) => {
  const { surface, width, theme, phone = false } = config;
  const tag = `kept-${phone ? 'phone' : surface === 'page' ? 'page' : 'rail'}-${width}-${theme}`;
  console.log(tag);
  const p = await h.openPage({ width, height: surface === 'page' ? 900 : 780, surface, theme, label: tag, device: phone ? PHONE : null });
  const check = (ok, what) => h.check(ok, `${tag}: ${what}`);
  await h.listReady(p);
  await h.thumbsReady(p);
  await p.click(surface === 'page' ? `.dc-card[data-slug="${COFFEE}"] .dc-card-main` : `.dc-row[data-slug="${COFFEE}"] .dc-row-main`);
  await h.wallReady(p, 2);
  await p.settle(500);
  await p.guest(`win.__w = win.__dcWatch.mount(${surface === 'panel'}); win.__w.working(); return true`);

  const set = (next) => p.host(`window.frames[0].__dcFake.kept.set(${JSON.stringify(COFFEE)}, ${JSON.stringify(next)})`);
  const pill = () => p.guest('const b = doc.querySelector(".dc-kept-pill"); return b && b.getClientRects().length > 0 ? b.textContent : null');
  const said = () => p.guest('return doc.querySelector(".dc-kept-sheet:not([data-dc-ghost]) .dc-sheet-body")?.textContent ?? null');
  const lines = () => p.guest('return doc.querySelectorAll(".dc-kept-sheet:not([data-dc-ghost]) [data-line]").length');
  const focused = () => p.guest('return doc.activeElement?.dataset.keptFocus ?? (doc.activeElement?.classList.contains("dc-kept-pill") ? "pill" : doc.activeElement?.tagName)');
  const press = (key) => p.click(`.dc-kept-sheet:not([data-dc-ghost]) [data-kept-focus="${key}"]`);
  const openSheet = async () => {
    await p.click('.dc-kept-pill');
    await p.settle(450);
  };
  const fits = async (what) => {
    const ok = await p.guest(`const app = doc.querySelector(".dc-app").getBoundingClientRect(); return [...doc.querySelectorAll(".dc-kept-pill, .dc-kept-sheet:not([data-dc-ghost]) .dc-sheet-panel, .dc-kept-sheet:not([data-dc-ghost]) button")].filter((n) => n.getClientRects().length > 0).every((n) => { const r = n.getBoundingClientRect(); return r.left >= app.left - 0.5 && r.right <= app.right + 0.5; }) && doc.documentElement.scrollWidth <= doc.documentElement.clientWidth`);
    check(ok, `${what}: nothing is cut off at the sides`);
  };

  check((await pill()) === null, 'no button while nothing was kept');

  await set(MIXED);
  await p.settle(400);
  check((await pill()) === "Kept 2 of your changes, couldn’t keep 1", `the button (${await pill()})`);
  await fits('button');
  await p.shot(`${tag}-1-button`);

  await openSheet();
  check((await lines()) === 3, `three lines (${await lines()})`);
  const variant = await p.guest('return doc.querySelector(".dc-kept-sheet").dataset.variant');
  check(variant === (surface === 'page' ? 'side' : 'bottom'), `it comes from its edge (${variant})`);
  check((await said()).includes("Your change to “Headline” on Home couldn’t be kept"), 'the lost line reads as a sentence');
  check((await said()).includes("Undo won’t bring it back"), 'the missing Undo is said before it is pressed');
  await fits('list');
  if (phone) check(await p.guest('return [...doc.querySelectorAll(".dc-kept-sheet .oc-sdk-btn")].every((n) => n.offsetHeight >= 44)'), 'a finger has 44 px');
  await p.shot(`${tag}-2-list`);

  // offline, then 409, then it works
  await p.route('POST /designs/:slug/kept', { throws: 'The Design Chamber service did not answer. Try again.' });
  await press('use:e_1');
  await p.settle(300);
  check((await said()).includes('did not answer') && (await lines()) === 3, 'offline is said on the line, which stays');
  check((await focused()) === 'use:e_1', `focus stays on the button (${await focused()})`);
  await p.route('POST /designs/:slug/kept', { status: 409, body: { error: 'conflict', message: 'That part has changed since.' } });
  await press('use:e_1');
  await p.settle(400);
  check((await said()).includes('That part has changed since.'), 'a 409 is said on the line');
  await p.shot(`${tag}-3-changed-since`);
  await p.route('POST /designs/:slug/kept', null);
  await press('use:e_1');
  await p.settle(400);
  check((await lines()) === 2 && (await said()).includes("Now using the agent’s"), `swapped (${await lines()} lines)`);
  check((await pill()) === "Kept 1 of your changes, couldn’t keep 1", `the button follows (${await pill()})`);

  // a read that fails keeps the list and offers another go
  await p.route('GET /designs/:slug/kept', { throws: 'The Design Chamber service did not answer. Try again.' });
  await set(list({ entries: MIXED.entries.slice(1) }));
  await p.settle(400);
  check((await said()).includes('This list may be out of date.') && (await lines()) === 2, 'an unread list says so');
  await p.shot(`${tag}-4-offline`);
  await p.route('GET /designs/:slug/kept', null);
  await press('retry');
  await p.settle(400);
  check(!(await said()).includes('out of date'), 'Try again reads it');

  // Open Versions, and the keyboard
  await press('versions:e_2');
  await p.settle(400);
  check((await p.guest('return win.__w.calls.includes("open-versions")')) && (await said()) === null, 'Open Versions closes the drawer and opens them');
  await p.guest('doc.querySelector(".dc-kept-pill").focus(); return true');
  // Space: the harness's synthetic Enter makes no click.
  await p.key(' ', { code: 'Space' });
  await p.settle(450);
  check((await said()) !== null, 'the keyboard opens the list');
  await p.guest('doc.querySelector(".dc-kept-sheet [data-kept-focus]").focus(); return true');
  await p.key('Escape');
  await p.settle(450);
  check((await said()) === null && (await focused()) === 'pill', `Escape closes it and focus goes back (${await focused()})`);

  // the turn ends: the list stays
  await p.guest('win.__w.agent({ activity: "idle", turnSeen: true }); return true');
  await p.settle(300);
  check((await pill()) !== null, 'it stays after the turn');

  // both messages, with no lines
  await set(list({ stopped: true, dropped: true }));
  await p.settle(400);
  check((await pill()) === "Some of your changes aren’t protected", `the flags alone (${await pill()})`);
  await openSheet();
  check((await lines()) === 0 && (await said()).includes('stopped putting them back') && (await said()).includes('no longer protected'), 'both are said plainly');
  await fits('flags');
  await p.shot(`${tag}-5-flags`);
  await set(list({ stopped: true, entries: MIXED.entries.slice(0, 1) }));
  await p.settle(400);
  check((await lines()) === 1, 'stopped with a line');
  await p.shot(`${tag}-6-stopped-and-kept`);

  // more than fits
  await set(LONG);
  await p.settle(500);
  check((await pill()) === '42 of your changes to check' && (await said()).includes("12 more changes aren’t shown here."), 'more than fits is counted');
  check(await p.guest('const b = doc.querySelector(".dc-kept-sheet .dc-sheet-body"); return b.scrollHeight > b.clientHeight'), 'the list scrolls');
  await fits('long list');
  await p.shot(`${tag}-7-long`);

  // Dismiss all: the button goes and focus is not lost
  await press('all');
  await p.settle(500);
  check((await said()) === null && (await pill()) === null, 'Dismiss all clears it');
  check((await focused()) !== 'BODY', `focus is somewhere (${await focused()})`);
  await p.close();
};

export const run = async (h) => {
  for (const config of CONFIGS) await scenario(config, h);
};
