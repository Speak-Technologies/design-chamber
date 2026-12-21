// QA round 4 (PR 6b): the phone's Pages sheet with many pages. The sheet must stay on the screen with its header and
// close button in reach, and its list must scroll to the first page. 390 and 320 px wide, portrait and a short
// landscape (390 x 300), dark and light, with the on-screen keyboard up, and the current page in view on open.
const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';
const SLUG = 'links-board';
const board = (count) => JSON.stringify({ schema: 'design-chamber/board@1', pages: Array.from({ length: count }, (_, n) => ({ id: `q_${n}`, title: `Page ${n + 1}`, items: [{ id: `qi_${n}`, type: 'sticky', x: 80, y: 80, w: 200, h: 200, text: `Note ${n}` }] })) });
const CASES = [
  { name: 'phone-390-dark', width: 390, height: 844, theme: 'dark', keyboard: 320, current: true },
  { name: 'phone-390-light', width: 390, height: 844, theme: 'light' },
  { name: 'phone-320-dark', width: 320, height: 844, theme: 'dark' },
  { name: 'phone-320-light', width: 320, height: 844, theme: 'light' },
  { name: 'phone-390x300-dark', width: 390, height: 300, theme: 'dark' },
  { name: 'phone-390x300-light', width: 390, height: 300, theme: 'light' },
];
export const run = async ({ PHONE, openPage, check, sleep }) => {
  for (const item of CASES) {
    const tag = `${item.name}-qa-sheet`;
    console.log(tag);
    const p = await openPage({ ...PHONE, width: item.width, height: item.height, surface: 'panel', theme: item.theme, label: tag, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' } });
    await p.host(`${ITEM}.seed(); ${ITEM}.seedOrganise(); true`);
    await p.waitFor(`return !!doc.querySelector("[data-slug=\\"${SLUG}\\"]")`, 'the boards in the library');
    await p.click(`[data-slug="${SLUG}"] button`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false"', 'the board to load');
    await sleep(300);
    const uncoverTrigger = async () => {
      // On a very short screen the agent-write notice can sit over the top row; dismiss it the way a tap on its close does.
      const covered = await p.guest('const t = doc.querySelector(".dc-pg-trigger"); const r = t.getBoundingClientRect(); const hit = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!hit && !t.contains(hit) && !!hit.closest(".dc-wb-notice")');
      if (covered) {
        await p.click('.dc-wb-notice-close');
        await sleep(200);
      }
    };
    for (const count of [5, 10, 14, 20, 50]) {
      await p.host(`${ITEM}.agentWrite(${JSON.stringify(SLUG)}, ${JSON.stringify(board(count))}); true`);
      await sleep(700);
      await uncoverTrigger();
      await p.click('.dc-pg-trigger');
      await sleep(500);
      const m = await p.guest(`const sheet = doc.querySelector('.dc-pg-panel').closest('.dc-sheet'); const panel = sheet.querySelector('.dc-sheet-panel'); const body = sheet.querySelector('.dc-sheet-body'); const head = sheet.querySelector('.dc-sheet-head'); const first = doc.querySelector('.dc-pg-item[data-id="q_0"]');
        first.scrollIntoView({ block: 'nearest' }); const fr = first.getBoundingClientRect(); const pr = panel.getBoundingClientRect(); const hr = head?.getBoundingClientRect();
        const hit = doc.elementFromPoint(fr.left + fr.width / 2, fr.top + fr.height / 2);
        return { vh: innerHeight, panelTop: Math.round(pr.top), panelH: Math.round(pr.height), headTop: hr ? Math.round(hr.top) : null, bodyScroll: body.scrollHeight, bodyClient: body.clientHeight, firstTop: Math.round(fr.top), firstReached: first.contains(hit), max: getComputedStyle(panel).maxHeight, cap: sheet.style.getPropertyValue('--dc-sheet-max') }`);
      check(m.panelTop >= 0 && m.headTop !== null && m.headTop >= 0, `${tag}: with ${count} pages the sheet and its header stay on the screen (${JSON.stringify(m)})`);
      check(m.firstReached, `${tag}: with ${count} pages the first page can be scrolled to and pressed (top ${m.firstTop})`);
      await p.shot(`${tag}-${count}`);
      await p.guest('doc.querySelector(".dc-pg-panel").dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return true');
      await sleep(400);
      if (await p.guest('return !!doc.querySelector(".dc-pg-panel")')) { await p.click('.dc-pg-trigger'); await sleep(400); }
    }
    // The current page comes into view when the sheet opens, even far down a 50 page list, with the keyboard focus on it.
    if (item.current) {
      await p.click('.dc-pg-trigger');
      await sleep(500);
      await p.guest('const row = doc.querySelector(\'.dc-pg-row[data-id="q_30"]\'); row?.scrollIntoView({ block: "center" }); return !!row');
      await sleep(150);
      await p.click('.dc-pg-row[data-id="q_30"] .dc-pg-item');
      await sleep(500);
      await p.click('.dc-pg-trigger');
      await sleep(500);
      const cur = await p.guest(`const row = doc.querySelector('.dc-pg-row[data-current="true"]'); const body = doc.querySelector('.dc-sheet-body'); const rr = row?.getBoundingClientRect(); const br = body?.getBoundingClientRect();
        const cy = rr ? (rr.top + rr.bottom) / 2 : null;
        return { id: row?.dataset.id ?? null, inView: rr !== undefined && br !== undefined && cy >= br.top && cy <= br.bottom, focus: doc.activeElement?.dataset?.id ?? null }`);
      check(cur.id === 'q_30' && cur.inView, `${tag}: the current page is scrolled into view when the sheet opens (${JSON.stringify(cur)})`);
      check(cur.focus === 'q_30', `${tag}: keyboard focus lands on the current page (${cur.focus})`);
      await p.guest('doc.querySelector(".dc-pg-panel").dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return true');
      await sleep(400);
    }
    // The keyboard up lifts the sheet above it and the header stays on the screen.
    if (item.keyboard) {
      await p.click('.dc-pg-trigger');
      await sleep(500);
      await p.host(`window.__host.setDevice(${JSON.stringify({ ...PHONE.device, keyboard: item.keyboard })}); true`);
      await p.settle(700);
      const k = await p.guest('const sheet = doc.querySelector(".dc-pg-panel").closest(".dc-sheet"); const panel = sheet.querySelector(".dc-sheet-panel"); const head = sheet.querySelector(".dc-sheet-head"); const pr = panel.getBoundingClientRect(); const hr = head.getBoundingClientRect(); const body = sheet.querySelector(".dc-sheet-body"); return { vh: innerHeight, top: Math.round(pr.top), bottom: Math.round(pr.bottom), headTop: Math.round(hr.top), scrolls: body.scrollHeight > body.clientHeight }');
      check(k.top >= 0 && k.headTop >= 0, `${tag}: with the keyboard up the sheet and its header stay on the screen (${JSON.stringify(k)})`);
      check(k.bottom <= k.vh - item.keyboard + 1 && k.scrolls, `${tag}: with the keyboard up the sheet sits above it and its list scrolls (${JSON.stringify(k)})`);
      await p.shot(`${tag}-keyboard`);
      await p.host(`window.__host.setDevice(${JSON.stringify({ ...PHONE.device, keyboard: 0 })}); true`);
      await p.settle(400);
    }
    await p.close();
  }
};
