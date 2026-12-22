const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';
export const run = async ({ openPage, check, sleep }) => {
  // Phase 3's Present, the same press to the end.
  {
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label: 'design-present' });
    await sleep(1500);
    await p.click('.dc-card[data-slug="coffee-subscription"] .dc-card-main');
    await p.waitFor('return doc.querySelectorAll(\'.dc-board[data-state="ready"]\').length >= 3', 'the wall', 20000);
    await p.click('.dc-present-entry .oc-sdk-btn', { text: 'Present' });
    await p.waitFor('return !!doc.querySelector(".dc-present .dc-board[data-present=current][data-state=ready]")', 'the stage', 20000);
    await sleep(2000);
    for (let i = 0; i < 40; i += 1) { if (await p.guest('return doc.querySelector(".dc-present-nav").lastElementChild.disabled')) break; await p.click('.dc-present-nav button:last-child'); }
    await sleep(300);
    console.log('  design Present at the end:', await p.guest('return doc.querySelector(".dc-present-counter").textContent + " " + doc.activeElement.tagName'));
    await p.key('Escape'); await sleep(400);
    check(!(await p.guest('return !!doc.querySelector(".dc-present")')), 'design Present: Escape still leaves after Next was pressed to the last screen');
    await p.close();
  }
  const open = async (label) => {
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' } });
    await p.host(`${ITEM}.seed(); true`);
    await p.click('[data-slug="sprint-retro"] button');
    await p.waitFor('return doc.querySelector(".dc-wb-chrome")?.getAttribute("aria-busy") === "false"', 'load');
    await sleep(400);
    return p;
  };
  // Cancel pressed while the board is being saved for the export (a save that works), and the same without Cancel.
  for (const cancel of [false, true]) {
    const p = await open(`save-cancel-${cancel}`);
    await p.click('.dc-wb-bar button', { text: 'Export' });
    await sleep(300);
    await p.guest(`${ED}.tools.duplicateItems(['st_ship'], { dx: 10, dy: 10 }); const foot = [...doc.querySelectorAll('.dc-wb-export-sheet .dc-sheet-foot button')]; foot.at(-1).click(); ${cancel ? 'foot[0].click();' : ''} return true`);
    await sleep(2500);
    const n = await p.host('window.frames[0].__dcFake.exports.started().length');
    if (cancel) check(n === 0, `Cancel while the board is being saved starts no export (${n} started)`);
    else check(n === 1, `control: without Cancel the export starts once the save lands (${n})`);
    await p.close();
  }
  // The save gets no answer: the sheet says so and keeps the choices.
  {
    const p = await open('save-fails');
    await p.click('.dc-wb-bar button', { text: 'Export' });
    await sleep(300);
    await p.route('POST /whiteboards/:slug/board/patch', { throws: 'no answer' });
    await p.guest(`${ED}.tools.duplicateItems(['st_ship'], { dx: 10, dy: 10 }); return true`);
    await p.click('.dc-wb-export-sheet button', { text: 'Export PNG' });
    await sleep(2000);
    check((await p.guest('return doc.querySelector(".dc-wb-export-sheet .dc-form-error")?.textContent ?? ""')).includes('saved yet'), 'a failed save keeps the sheet and says why');
    await p.close();
  }
  // A menu open in Present: Escape closes the menu, then Present. And a comment pin.
  {
    const p = await open('menu');
    await p.click('.dc-wb-bar button', { text: 'Present' });
    await sleep(600);
    await p.click('.dc-wb-present [aria-label="More present options"]');
    await sleep(200);
    await p.key('Escape'); await sleep(300);
    check(await p.guest('return !doc.querySelector("[role=menu]") && !!doc.querySelector(".dc-wb-frame[data-presenting]")'), 'Escape closes only the menu');
    await p.key('Escape'); await sleep(300);
    check(!(await p.guest('return !!doc.querySelector(".dc-wb-frame[data-presenting]")')), 'a second Escape leaves Present');
    await p.close();
  }
};
