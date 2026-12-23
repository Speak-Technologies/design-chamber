// Visual scenario for the fixes after the browser test of PR 5 (the design system page where room is short):
//   1. The cover is a one-line strip in the rail and on a phone (a tap opens the rest) and the full card on the page, so the
//      list of sections keeps its room: at the rail 320 and 480 px (700 px tall) and the phone 390 x 844, at least four whole
//      section rows show without scrolling and the list is at least as tall as it was before the cover (196 px).
//   2. A phone on its side (844 x 390, 667 x 375, 932 x 430): the board and the sections sit side by side, the message box is
//      shut until Ask is tapped, the review is one row, the list is 150 px or more and every section can be reached.
// Light and dark. DC_COMPACT_ONLY=<tag regex> limits the variants.

const FAKE = 'window.frames[0].__dcFake';
const text = (p, selector) => p.guest(`return (doc.querySelector(${JSON.stringify(selector)})?.textContent ?? '').replace(/\\s+/g, ' ').trim()`);
const noOverflow = (p) => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
const pageLog = async (p) => JSON.parse(await p.host(`JSON.stringify(${FAKE}.systems.pageLog())`));
const visible = (p, selector) => p.guest(`const n = doc.querySelector(${JSON.stringify(selector)}); return !!n && n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden'`);
const BASE_SCROLL = 196;
const PHONE_DEVICE = { formFactor: 'phone', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 34, left: 0 }, keyboard: 0 };
const SIDE_DEVICE = { formFactor: 'phone', pointer: 'coarse', insets: { top: 0, right: 34, bottom: 0, left: 34 }, keyboard: 0 };

const openSystem = async (h, p, surface, tag) => {
  if (surface === 'panel') await p.click('.dc-rail-head .dc-iconbtn[aria-label="Design systems"]');
  else await p.click('.dc-library-bar .oc-sdk-btn', { text: 'Design systems' });
  await h.checkSoon(() => p.guest('return doc.querySelectorAll(".dc-sys[data-id]").length >= 5'), `${tag}: the list is up`);
  await p.click('.dc-sys[data-id="tidepool"] .dc-sys-main');
  await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-syspg[data-state=\\"ready\\"]")'), `${tag}: the system page loads`);
  await p.settle(600);
};

/** A finger on the middle of the first element that matches (scrolled into view first), or the mouse when the page has none. */
const touch = async (p, selector, coarse, opts = {}) => {
  const r = await p.rect(selector, opts.nth ?? 0, opts.text ?? null);
  if (r === null) throw new Error(`nothing to press: ${selector}`);
  await p.settle(60);
  if (coarse) await p.tap(r.x + r.w / 2, r.y + r.h / 2);
  else await p.clickAt(r.x + r.w / 2, r.y + r.h / 2);
  await p.settle(opts.wait ?? 200);
};

/** What the scroll box shows: its size, how many section rows are whole inside it, the head, the cover strip. */
/** The rail of a computer docks a section under the board, over the list: close it to get the list back. */
const shut = async (p) => {
  if (!(await p.guest('return !!doc.querySelector(".dc-syspg .dc-dock:not([hidden])")'))) return;
  await p.click('.dc-syspg .dc-dock .dc-sheet-head .dc-iconbtn');
  await p.settle(500);
};

const measure = (p) =>
  p.guest(`
    const box = (n) => { if (!n || !n.getClientRects().length) return null; const r = n.getBoundingClientRect(); return { t: r.top, b: r.bottom, l: r.left, r: r.right, w: r.width, h: r.height }; };
    const sc = box(doc.querySelector('.dc-syspg-scroll'));
    const rows = [...doc.querySelectorAll('.dc-syspg-row')].filter((n) => n.getClientRects().length);
    const whole = rows.filter((n) => { const r = n.getBoundingClientRect(); return r.top >= sc.t - 0.5 && r.bottom <= sc.b + 0.5; }).length;
    const head = box(doc.querySelector('.dc-syspg-panelhead'));
    return { scroll: sc, whole, head, headWhole: head !== null && head.t >= sc.t - 0.5 && head.b <= sc.b + 0.5, cover: box(doc.querySelector('.dc-cover')), toggle: box(doc.querySelector('.dc-cover-toggle')), vh: win.innerHeight };`);

const SECTIONS_HEAD = /^Sections\s*(\d+) of 13 reviewed$/;

// ---------------------------------------------------------------------------------------------- 1. upright: the rail, the phone, the page
const upright = async (h, name, view, theme) => {
  const tag = `compact-${name}-${theme}`;
  const surface = view.surface;
  const coarse = view.device !== undefined && view.device !== null;
  const p = await h.openPage({ width: view.width, height: view.height, surface, theme, label: tag, device: view.device ?? null });
  console.log(tag);
  await h.listReady(p);
  await openSystem(h, p, surface, tag);
  const narrowPage = surface === 'page' && view.width <= 620;
  if (narrowPage) {
    await p.click('.dc-syspg-mobile button', { text: 'Sections' });
    await p.settle(300);
  }
  const m = await measure(p);
  const strip = surface === 'panel' || narrowPage;

  if (strip) {
    h.check(m.scroll !== null && m.scroll.h >= BASE_SCROLL, `${tag}: the sections list is at least as tall as before the cover (${Math.round(m.scroll?.h ?? 0)} px, wanted ${BASE_SCROLL})`);
    h.check(m.whole >= 4, `${tag}: at least four whole section rows show without scrolling (${m.whole})`);
    const head = await text(p, '.dc-syspg-panelhead');
    const found = SECTIONS_HEAD.exec(head);
    h.check(found !== null && m.headWhole, `${tag}: the head says "Sections N of 13 reviewed" and is whole (${head})`);
    h.check(await p.guest('return [...doc.querySelectorAll(".dc-syspg-row")].some((n) => n.getClientRects().length && n.textContent.includes("Overview"))'), `${tag}: the Overview row is there`);
    // the cover is one line, and a tap opens the rest
    h.check(m.cover !== null && m.cover.h <= (coarse ? 45 : 37), `${tag}: the cover is one line (${Math.round(m.cover?.h ?? 0)} px)`);
    h.check(m.toggle !== null && m.toggle.h >= (coarse ? 43.5 : 30) && m.toggle.w >= 120, `${tag}: the strip is its own button, ${coarse ? '44' : 'at least 30'} px tall (${Math.round(m.toggle?.w ?? 0)}x${Math.round(m.toggle?.h ?? 0)})`);
    h.check((await text(p, '.dc-cover-name')) === 'Tidepool' && (await visible(p, '.dc-cover-name')), `${tag}: the strip shows the name`);
    h.check(!(await visible(p, '.dc-cover-desc')) && !(await visible(p, '.dc-cover-plates')), `${tag}: the line about the system and its colours wait behind the tap`);
    h.check((await p.guest('return doc.querySelector(".dc-cover-toggle")?.getAttribute("aria-expanded")')) === 'false', `${tag}: the toggle says it is closed`);
    await p.shot(`${tag}-1-strip`);
    await touch(p, '.dc-cover-toggle', coarse);
    h.check((await p.guest('return doc.querySelector(".dc-cover")?.dataset.open')) === 'true' && (await visible(p, '.dc-cover-desc')) && (await visible(p, '.dc-cover-plates')), `${tag}: a tap opens the cover (its line and colours show)`);
    h.check((await p.guest('return doc.querySelector(".dc-cover-toggle")?.getAttribute("aria-expanded")')) === 'true', `${tag}: and the toggle says it is open`);
    await p.shot(`${tag}-2-cover-open`);
    // press open, press shut, with nothing redrawn in between: the button reads its own state, not the one it was drawn with
    const coverState = () => p.guest('return doc.querySelector(".dc-cover")?.dataset.open');
    await touch(p, '.dc-cover-toggle', coarse);
    h.check((await coverState()) === 'false' && !(await visible(p, '.dc-cover-desc')), `${tag}: the next press shuts it`);
    const byKey = await p.guest('const b = doc.querySelector(".dc-cover-toggle"); b.focus(); b.click(); const a = doc.querySelector(".dc-cover").dataset.open; b.click(); return [a, doc.querySelector(".dc-cover").dataset.open, b.getAttribute("aria-expanded")].join()');
    h.check(byKey === 'true,false,false', `${tag}: and it goes open and shut again from the keyboard's click (${byKey})`);
    await touch(p, '.dc-cover-toggle', coarse);
    // a repaint of the panel (another section on show) does not close it
    await p.guest('const r = [...doc.querySelectorAll(".dc-syspg-row")].find((n) => n.getClientRects().length && n.textContent.includes("Colours")); r?.click(); return !!r');
    await p.settle(600);
    await shut(p);
    h.check((await p.guest('return doc.querySelector(".dc-cover")?.dataset.open')) === 'true', `${tag}: the cover stays open when another section is picked`);
    await touch(p, '.dc-cover-toggle', coarse);
    h.check((await p.guest('return doc.querySelector(".dc-cover")?.dataset.open')) === 'false' && !(await visible(p, '.dc-cover-desc')), `${tag}: a second tap shuts it`);
    // the strip is a real button the keyboard can reach and a screen reader can name
    const kb = await p.guest('const b = doc.querySelector(".dc-cover-toggle"); b.focus(); return { tag: b.tagName, type: b.type, tab: b.tabIndex, focused: doc.activeElement === b, name: b.getAttribute("aria-label") || "", disabled: b.disabled }');
    h.check(kb.tag === 'BUTTON' && kb.type === 'button' && kb.tab >= 0 && kb.focused && !kb.disabled && kb.name.length > 3, `${tag}: the strip is a named button the keyboard can reach (${JSON.stringify(kb)})`);
    if (surface === 'panel') {
      h.check((await visible(p, '.dc-syspg-railactions')) && !(await visible(p, '.dc-syspg-askbtn')), `${tag}: upright, the rail keeps its buttons and has no Ask button`);
      await p.openAsk();
      await p.settle(400);
      const ask = await p.guest('const r = doc.querySelector(".dc-ask").getBoundingClientRect(); return { t: r.top, b: r.bottom, h: r.height, vh: win.innerHeight }');
      h.check(ask.h > 40 && ask.b <= ask.vh, `${tag}: upright, the message box opens at the foot of the stage`);
    }
  } else {
    // the full page keeps the card
    h.check(m.cover !== null && m.cover.h > 60, `${tag}: the page shows the whole cover (${Math.round(m.cover?.h ?? 0)} px)`);
    h.check(!(await visible(p, '.dc-cover-toggle')), `${tag}: with no toggle on the page`);
    h.check((await visible(p, '.dc-cover-desc')) && (await visible(p, '.dc-cover-plates')), `${tag}: its line and colours show`);
    const mark = await p.guest('const r = doc.querySelector(".dc-cover-mark").getBoundingClientRect(); return r.width');
    h.check(mark >= 55, `${tag}: the mark is its full size (${mark})`);
    await p.shot(`${tag}-1-cover`);
  }
  h.check(await noOverflow(p), `${tag}: nothing scrolls sideways`);
  await p.close();
};

// ---------------------------------------------------------------------------------------------- 2. a phone on its side
const SIDEWAYS = [
  ['844x390', 844, 390],
  ['667x375', 667, 375],
  ['932x430', 932, 430],
];

const sideways = async (h, size, width, height, theme) => {
  const tag = `compact-side-${size}-${theme}`;
  const p = await h.openPage({ width, height, surface: 'panel', theme, label: tag, device: SIDE_DEVICE });
  console.log(tag);
  await h.listReady(p);
  await openSystem(h, p, 'panel', tag);
  const m = await measure(p);
  h.check(m.scroll !== null && m.scroll.h >= 150, `${tag}: the sections list is 150 px or more (${Math.round(m.scroll?.h ?? 0)})`);
  h.check(m.scroll !== null && m.scroll.b <= m.vh + 0.5, `${tag}: and sits inside the window (ends at ${Math.round(m.scroll?.b ?? 0)} of ${m.vh})`);
  h.check(m.headWhole, `${tag}: the list starts with its head`);
  const board = await p.guest('const r = doc.querySelector(".dc-sys-board").getBoundingClientRect(); return { w: r.width, h: r.height }');
  h.check(board.h >= 200 && board.w >= 200, `${tag}: the board keeps real room (${Math.round(board.w)}x${Math.round(board.h)})`);
  h.check(await noOverflow(p), `${tag}: nothing scrolls sideways`);
  h.check(await p.guest('const b = doc.querySelector(".dc-syspg-body").getBoundingClientRect(); return b.bottom <= win.innerHeight + 0.5'), `${tag}: the page fits the window (nothing hangs below)`);
  await p.shot(`${tag}-1-open`);

  // ---- every section can be reached by scrolling the list
  const reach = await p.guest(`
    const sc = doc.querySelector('.dc-syspg-scroll');
    for (const head of doc.querySelectorAll('.dc-syspg-area-head')) if (head.getAttribute('aria-expanded') !== 'true') head.click();
    return new Promise((resolve) => setTimeout(() => {
      const out = { rows: 0, reached: 0, missed: [] };
      const box = sc.getBoundingClientRect();
      for (const n of doc.querySelectorAll('.dc-syspg-row')) {
        if (!n.getClientRects().length) continue;
        out.rows += 1;
        n.scrollIntoView({ block: 'nearest' });
        const r = n.getBoundingClientRect();
        if (r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5 && r.bottom <= win.innerHeight + 0.5) out.reached += 1;
        else out.missed.push(n.textContent.trim().slice(0, 20));
      }
      for (const n of doc.querySelectorAll('.dc-syspg-area-head')) {
        n.scrollIntoView({ block: 'nearest' });
        const r = n.getBoundingClientRect();
        out.rows += 1;
        if (r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5) out.reached += 1;
        else out.missed.push('area ' + n.textContent.trim().slice(0, 14));
      }
      out.scrolls = sc.scrollHeight > sc.clientHeight;
      resolve(out);
    }, 300));`);
  h.check(reach.rows >= 13 && reach.reached === reach.rows, `${tag}: every section and area is reachable by scrolling the list (${reach.reached} of ${reach.rows}${reach.missed.length ? `, missed ${reach.missed.join(', ')}` : ''})`);
  h.check(reach.scrolls, `${tag}: the list scrolls (it has more than it shows)`);
  await p.guest('doc.querySelector(".dc-syspg-scroll").scrollTop = 0; return true');
  await p.settle(150);

  // ---- the message box is shut until Ask is tapped
  h.check(!(await visible(p, '.dc-ask')), `${tag}: the message box is shut`);
  h.check(!(await visible(p, '.dc-ask-launch')), `${tag}: no second button over the board here`);
  const askBtn = await p.rect('.dc-syspg-askbtn');
  h.check(askBtn !== null && askBtn.h >= 43.5, `${tag}: Ask is in the head and is 44 px tall (${Math.round(askBtn?.h ?? 0)})`);
  let taps = 0;
  await touch(p, '.dc-syspg-askbtn', true, { wait: 450 });
  taps += 1;
  const open = await p.guest('const a = doc.querySelector(".dc-ask"); const r = a.getBoundingClientRect(); const i = doc.querySelector(".dc-ask-input").getBoundingClientRect(); return { opacity: getComputedStyle(a).opacity, inWindow: r.bottom <= win.innerHeight + 0.5 && r.top >= 0, h: r.height, focused: doc.activeElement === doc.querySelector(".dc-ask-input"), inputWhole: i.top >= r.top - 0.5 && i.bottom <= r.bottom + 0.5 && i.width > 100 }');
  h.check(open.opacity === '1' && open.inWindow && open.focused, `${tag}: one tap opens the box and puts the keyboard in it (${JSON.stringify(open)})`);
  h.check(open.h <= 80 && open.inputWhole, `${tag}: it opens as one row (${Math.round(open.h)} px tall)`);
  await p.shot(`${tag}-2-ask-open`);
  await p.type('.dc-ask-input', 'Make the buttons rounder');
  const send = await p.rect('.dc-ask .oc-sdk-btn', 0, 'Send');
  h.check(send !== null && send.h >= 43.5, `${tag}: Send is 44 px tall (${Math.round(send?.h ?? 0)})`);
  await touch(p, '.dc-ask .oc-sdk-btn', true, { text: 'Send', wait: 500 });
  taps += 1;
  await h.checkSoon(async () => (await pageLog(p)).asks.some((a) => a.purpose === 'ask' && (a.text ?? '').includes('Make the buttons rounder')), `${tag}: it sends (${taps} taps)`);
  h.check(taps <= 2, `${tag}: opening and sending takes at most 2 taps (${taps})`);
  // Ask in the head shuts it again
  await touch(p, '.dc-syspg-askbtn', true, { wait: 450 });
  await h.checkSoon(async () => !(await visible(p, '.dc-ask')), `${tag}: a second tap on Ask shuts the box`);

  // ---- the strip, the review and the head's buttons are fingers wide
  h.check(m.toggle !== null && m.toggle.h >= 43.5, `${tag}: the cover strip is 44 px tall (${Math.round(m.toggle?.h ?? 0)})`);
  const review = await p.guest('return [...doc.querySelectorAll(".dc-syspg-review .oc-sdk-btn")].map((n) => Math.round(n.getBoundingClientRect().height)).join(",")');
  h.check(review !== '' && review.split(',').every((v) => Number(v) >= 44), `${tag}: Looks good and Needs work are 44 px tall (${review})`);
  const foot = await p.guest('return Math.round(doc.querySelector(".dc-syspg-foot").getBoundingClientRect().height)');
  h.check(foot <= 76, `${tag}: the review is one row (${foot} px)`);
  h.check(!(await visible(p, '.dc-syspg-railactions')), `${tag}: the rail's two buttons are in More here`);
  const more = await p.rect('.dc-syspg-tools .dc-iconbtn[aria-label="More"]');
  h.check(more !== null && more.h >= 43.5 && more.w >= 43.5, `${tag}: More is 44 px (${Math.round(more?.w ?? 0)}x${Math.round(more?.h ?? 0)})`);
  await touch(p, '.dc-syspg-tools .dc-iconbtn[aria-label="More"]', true);
  await p.waitFor('return !!doc.querySelector("[role=menuitem]")', 'the menu');
  const items = await p.guest('return [...doc.querySelectorAll("[role=menuitem]")].map((n) => n.textContent.trim())');
  h.check(items.some((t) => /Back to draft|Mark ready/.test(t)) && items.includes('Continue in chat'), `${tag}: More carries the Ready button and Continue in chat (${items.join(' | ')})`);
  await p.shot(`${tag}-3-menu`);
  await p.key('Escape');
  await p.settle(200);
  await p.close();
};

export const run = async (h) => {
  const only = process.env.DC_COMPACT_ONLY ? new RegExp(process.env.DC_COMPACT_ONLY) : null;
  const go = (tag, fn) => (only && !only.test(tag) ? Promise.resolve() : fn());
  const upViews = [
    ['rail-320', { width: 320, height: 700, surface: 'panel' }],
    ['rail-480', { width: 480, height: 700, surface: 'panel' }],
    ['phone-390', { width: 390, height: 844, surface: 'panel', device: PHONE_DEVICE }],
    ['page-600', { width: 600, height: 800, surface: 'page' }],
    ['page-1400', { width: 1400, height: 900, surface: 'page' }],
  ];
  for (const theme of ['dark', 'light']) {
    for (const [name, view] of upViews) await go(`${name}-${theme}`, () => upright(h, name, view, theme));
    for (const [size, width, height] of SIDEWAYS) await go(`side-${size}-${theme}`, () => sideways(h, size, width, height, theme));
  }
};
