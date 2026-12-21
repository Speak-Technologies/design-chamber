// QA round 2 probe for the data page's Export menu (a failure is a finding, not a broken harness): the broken page's menu inside a
// 320 and 480 px panel, dark and light, by keyboard; a page that breaks, or is fixed, while the menu is open; a new page with nothing on it.
const DATA = 'window.frames[0].__dcFake.data';
const EXP = 'window.frames[0].__dcFake.exports';
export const run = async ({ openPage, check, sleep }) => {
  const open = async (o, slug) => {
    const p = await openPage({ height: 900, ...o, query: '&ship=data', storage: { 'library-view:page': 'tiles' } });
    await p.host(`${EXP}.setChrome('C:\\\\Chrome\\\\chrome.exe'); ${DATA}.seedStory(); true`);
    await p.waitFor(`return !!doc.querySelector('[data-slug="${slug}"]')`, 'the page in the list');
    await p.click(`[data-slug="${slug}"] button`);
    await p.waitFor('const v = doc.querySelector(".dc-data-view"); return !!v && v.dataset.phase === "ready"', 'the view', 20000);
    await sleep(1200);
    return p;
  };
  const trigger = (rail) => (rail ? '.dc-data-bar button[aria-label="More actions"]' : '.dc-data-export-btn');
  const menu = (p) => p.guest(`const m = doc.querySelector(".dc-popup"); if (!m) return null; const r = m.getBoundingClientRect();
    return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: win.innerWidth, h: win.innerHeight, side: m.scrollWidth - m.clientWidth,
      lead: m.querySelector(".dc-menu-note[data-kind=lead]")?.textContent ?? null,
      cut: [...m.querySelectorAll(".oc-sdk-option-label,.oc-sdk-option-hint,.dc-menu-note")].filter((n) => n.scrollWidth - n.clientWidth > 1).map((n) => n.textContent),
      active: m.querySelector("[data-active=true]")?.querySelector(".oc-sdk-option-label").textContent ?? null,
      rows: [...m.querySelectorAll("[role=menuitem]")].map((n) => (n.disabled || n.getAttribute("aria-disabled") === "true" ? "-" : "+") + n.querySelector(".oc-sdk-option-label").textContent) }`);
  const openByKey = async (p, rail) => {
    await p.guest(`doc.querySelector('${trigger(rail)}').focus(); return true`);
    await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await sleep(300);
  };
  const isExport = (row) => /CSV|Snapshot|PNG|PDF|ZIP|Picture/.test(row);
  const off = (list) => list.filter(isExport).filter((r) => r[0] === '-').length;
  const toast = (p) => p.host('return document.body.innerText').catch(() => '');

  for (const width of [320, 480]) for (const theme of ['dark', 'light']) {
    const tag = `rail-${width}-${theme}-qa-p7x2`;
    console.log(tag);
    const p = await open({ surface: 'panel', width, theme, label: tag }, 'launch-story');
    await p.host(`${DATA}.breakJson("launch-story", true); true`);
    await sleep(900);
    await openByKey(p, true);
    const m = await menu(p);
    console.log(`  ${JSON.stringify(m)}`);
    check(m.l >= 0 && m.r <= m.w && m.t >= 0 && m.b <= m.h && m.side <= 1 && m.cut.length === 0, `${tag}: the broken page's menu is inside the panel, nothing cut`);
    check(m.rows.filter(isExport).filter((r) => r[0] === '+').join() === '+Export ZIP', `${tag}: only the ZIP is on`);
    const stops = [];
    for (let i = 0; i < 12; i += 1) { await p.key('ArrowDown'); stops.push((await menu(p)).active); }
    check(stops.includes('Export ZIP') && !stops.some((s) => /CSV|Snapshot|PDF|Picture/.test(s ?? '')), `${tag}: arrows reach the ZIP and skip the off rows (${[...new Set(stops)].join(' | ')})`);
    await p.shot(`${tag}-broken`);
    await p.key('Escape');
    check(await p.guest('return doc.activeElement?.getAttribute("aria-label") === "More actions"'), `${tag}: Esc gives focus back`);
    await p.close();
  }

  for (const start of ['good', 'broken']) {
    const tag = `page-1400-qa-p7x2-open-${start}`;
    console.log(tag);
    const p = await open({ surface: 'page', width: 1400, theme: 'dark', label: tag }, 'launch-story');
    if (start === 'broken') { await p.host(`${DATA}.breakJson("launch-story", true); true`); await sleep(900); }
    await openByKey(p, false);
    const before = await menu(p);
    await p.host(`${DATA}.breakJson("launch-story", ${start === 'good'}); true`);
    await sleep(900);
    const after = await menu(p);
    console.log(`  before ${off(before.rows)} off, after (menu still open) ${after === null ? 'closed' : off(after.rows)} off, lead ${after?.lead}`);
    await p.key('Escape');
    await openByKey(p, false);
    const again = await menu(p);
    check(off(again.rows) === (start === 'good' ? again.rows.length - 1 : 0), `${tag}: opened again the rows are right (${again.rows.join(' | ')})`);
    await p.close();
  }

  {
    const tag = 'page-1400-qa-p7x2-new-page';
    const slug = process.env.QA_EMPTY ?? '';
    if (slug !== '') {
      const p = await open({ surface: 'page', width: 1400, theme: 'dark', label: tag }, slug);
      const said = await p.guest('return doc.querySelector(".dc-data-view").innerText.slice(0, 400)');
      await openByKey(p, false);
      const m = await menu(p);
      console.log(`  ${JSON.stringify(said)}\n  ${JSON.stringify(m)}`);
      await p.shot(`${tag}-menu`);
      check(m.rows.filter((r) => /Snapshot|PNG|PDF/.test(r)).every((r) => r[0] === '-'), `${tag}: a page with nothing on it offers no picture of nothing`);
      await p.close();
    }
  }
};
