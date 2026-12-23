// Visual scenario for the New dialog's Create blank: New ▾ → Whiteboard… → Create blank makes an empty board and opens
// it with no chat, from the page's tile, the New ▾ menu on the page and the rail (320 and 480), the empty Whiteboards
// list and the first run. Then: a double press makes one board, a sticky drawn on it is saved, a refusal keeps the
// dialog and the words typed, the second board takes the next name, and the ⋯ menu renames it and moves it to the
// trash. Other types don't show the button. Light and dark, and a phone.

const FAKE = 'window.frames[0].__dcFake.whiteboards';
const ROOT = 'C:\\Users\\you\\Documents\\Designs';
const EMPTY = { 'GET /systems': { status: 200, body: { systems: [], total: 0, max: 50 } }, 'GET /designs': { status: 200, body: { root: ROOT, designs: [], loose: { files: [], total: 0 }, projectFolders: [] } } };

const creates = (p) => p.host(`${FAKE}.creates()`);
const opened = async (p, what) => {
  await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', what);
  await p.settle(400);
};
const boardTitle = (p) => p.guest('return doc.querySelector(".dc-wb-title")?.textContent ?? null');
const back = async (p) => {
  await p.guest('doc.querySelector(".dc-wb-bar button").click(); return true');
  await p.waitFor('return !doc.querySelector(".dc-wb-frame")', 'the library again');
  await p.settle(300);
};
const noOverflow = (p) => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
const openNewMenu = async (p) => {
  await p.guest('[...doc.querySelectorAll("button")].find((n) => n.textContent.trim() === "New").click(); return true');
  await p.waitFor('return [...doc.querySelectorAll("[role=menuitem]")].some((n) => /Whiteboard/.test(n.textContent))', 'Whiteboard in New');
  await p.settle(200);
};
const dialogOpen = async (p) => {
  await p.waitFor('return [...doc.querySelectorAll("[role=dialog] button")].some((b) => b.textContent.trim() === "Create blank" && b.offsetParent !== null)', 'the New whiteboard dialog');
  await p.settle(300);
};
const openDialog = async (p) => {
  await openNewMenu(p);
  await p.click('[role=menuitem]', { text: 'Whiteboard…' });
  await dialogOpen(p);
};
const createBlank = (p) => p.click('[role=dialog] button', { text: 'Create blank' });
const createBlankShown = (p) => p.guest('return [...doc.querySelectorAll("[role=dialog] button")].some((b) => b.textContent.trim() === "Create blank" && b.offsetParent !== null)');
const footFits = (p) => p.guest('const panel = doc.querySelector("[role=dialog]").getBoundingClientRect(); return [...doc.querySelectorAll("[role=dialog] .dc-sheet-foot button")].every((b) => { const r = b.getBoundingClientRect(); return r.width === 0 || (r.left >= panel.left - 1 && r.right <= panel.right + 1 && b.scrollWidth <= b.clientWidth + 1); })');
const itemMenu = async (p, slug, label) => {
  await p.guest(`doc.querySelector('[data-slug="${slug}"] button[aria-label^="Actions for"]').click(); return true`);
  await p.waitFor('return !!doc.querySelector("[role=menuitem]")', 'the item menu');
  await p.settle(200);
  if (label) await p.click('[role=menuitem]', { text: label });
};

const walk = async (h, surface, width, theme) => {
  const tag = `${surface === 'page' ? 'page' : 'rail'}-${width}-${theme}-blank-board`;
  console.log(tag);
  const p = await h.openPage({ width, height: surface === 'page' ? 900 : 780, surface, theme, label: tag, storage: { 'library-view:page': 'tiles' } });
  await h.listReady(p);

  // New ▾: one Whiteboard entry, nothing cut.
  await openNewMenu(p);
  const labels = await p.guest('return [...doc.querySelectorAll("[role=menuitem] .oc-sdk-option-label")].map((n) => n.textContent.trim())');
  h.check(labels.filter((l) => /whiteboard/i.test(l)).join() === 'Whiteboard…', `${tag}: one Whiteboard entry in New (${labels.join(', ')})`);
  h.check(await p.guest('return [...doc.querySelectorAll("[role=menuitem] .oc-sdk-option-label")].every((n) => n.scrollWidth <= n.clientWidth + 1)'), `${tag}: no label in New is cut`);
  if (surface === 'page') h.check(await p.guest('const n = [...doc.querySelectorAll(".dc-make-name")]; return n.filter((x) => /whiteboard/i.test(x.textContent)).length === 1 && n.every((x) => x.scrollWidth <= x.clientWidth)'), `${tag}: one Whiteboard tile, every tile shows its whole name`);
  await p.shot(`${tag}-1-menu`);
  await p.click('[role=menuitem]', { text: 'Whiteboard…' });
  await dialogOpen(p);
  h.check(await footFits(p), `${tag}: the footer's three buttons fit`);
  h.check(await noOverflow(p), `${tag}: the dialog has no horizontal overflow`);
  await p.shot(`${tag}-1-dialog`);
  await createBlank(p);
  await opened(p, 'the blank board from New');
  h.check((await boardTitle(p)) === 'New whiteboard', `${tag}: it opens as New whiteboard (${await boardTitle(p)})`);
  h.check(await p.guest('return !doc.querySelector("[role=dialog]")'), `${tag}: the dialog is gone`);
  const sent = (await creates(p))[0];
  h.check(sent.type === 'whiteboard' && sent.brief === '' && sent.sessionId === undefined, `${tag}: a board with no brief and no chat (${JSON.stringify(sent)})`);
  h.check(await noOverflow(p), `${tag}: no horizontal overflow`);
  await p.shot(`${tag}-2-opened`);

  // Ready to draw: the sticky tool, a press on the board (above the empty board's hint), saved to the file.
  await p.guest('win.__dcBoardEditor.tools.setTool("sticky"); return true');
  const at = await p.guest('const r = win.__dcBoardEditor.view.element.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height * 0.3 }');
  await p.clickAt(at.x, at.y);
  await p.settle(300);
  await p.send('Input.insertText', { text: 'First idea' });
  await p.key('Escape');
  await h.checkSoon(async () => (await p.host(`${FAKE}.board("new-whiteboard")`))?.pages[0].items[0]?.text === 'First idea', `${tag}: a sticky and its words are saved`);
  await p.shot(`${tag}-3-drawn`);
  await back(p);
  h.check(await p.guest('return !!doc.querySelector("[data-slug=\\"new-whiteboard\\"]")'), `${tag}: the board is in the list`);

  // A double press makes one more, with the next name.
  if (surface === 'page') {
    await p.click('.dc-make-tile[data-type="whiteboard"]');
    await dialogOpen(p);
  } else await openDialog(p);
  await p.guest('const b = [...doc.querySelectorAll("[role=dialog] button")].find((n) => n.textContent.trim() === "Create blank"); b.click(); b.click(); return true');
  await opened(p, 'the second board');
  await h.sleep(400);
  h.check((await creates(p)).length === 2 && (await boardTitle(p)) === 'New whiteboard 2', `${tag}: a double press makes one board, New whiteboard 2 (${(await creates(p)).length}, ${await boardTitle(p)})`);
  await back(p);

  // ⋯: Rename, then Delete.
  await itemMenu(p, 'new-whiteboard-2');
  await p.shot(`${tag}-4-item-menu`);
  await p.click('[role=menuitem]', { text: 'Rename' });
  await p.waitFor('return !!doc.querySelector("[role=dialog] input")', 'the rename dialog');
  await p.type('[role=dialog] input', 'Sprint ideas');
  await p.settle(300);
  await p.shot(`${tag}-5-rename`);
  await p.click('[role=dialog] button', { text: 'Save name' });
  await h.checkSoon(() => p.guest('return /Sprint ideas/.test(doc.querySelector("[data-slug=\\"new-whiteboard-2\\"]")?.textContent ?? "") && !doc.querySelector("[role=dialog]")'), `${tag}: the new name shows in the list`);
  await itemMenu(p, 'new-whiteboard-2', 'Delete…');
  await p.waitFor('return [...doc.querySelectorAll("[role=dialog] button, [role=alertdialog] button")].some((b) => b.textContent.trim() === "Move to trash")', 'the delete question');
  await p.settle(300);
  h.check(await p.guest('return /Delete this whiteboard\\?/.test(doc.body.textContent) && /Sprint ideas/.test([...doc.querySelectorAll("[role=dialog], [role=alertdialog]")].pop().textContent)'), `${tag}: it asks about this whiteboard by name`);
  await p.shot(`${tag}-6-delete`);
  await p.click('[role=dialog] button, [role=alertdialog] button', { text: 'Move to trash' });
  await h.checkSoon(() => p.guest('return !doc.querySelector("[data-slug=\\"new-whiteboard-2\\"]") && !!doc.querySelector("[data-slug=\\"new-whiteboard\\"]")'), `${tag}: only that board left the list`);

  // A refusal: the dialog stays with the words typed and says why, and the next press works.
  const why = `Design Chamber is not allowed to write to ${ROOT}. Pick a folder you own, for example in Documents.`;
  await p.host(`${FAKE}.failCreates(${JSON.stringify(why)}); true`);
  await openDialog(p);
  await p.type('[role=dialog] textarea', 'A retro board');
  await createBlank(p);
  await h.checkSoon(() => p.guest('return /Couldn’t make the whiteboard\\. Design Chamber is not allowed to write to/.test([...doc.querySelectorAll("[role=dialog] [role=alert]")].map((n) => n.textContent).join(" "))'), `${tag}: a refusal says why in the dialog`);
  h.check(await p.guest('return doc.querySelector("[role=dialog] textarea").value === "A retro board" && !doc.querySelector(".dc-wb-frame") && [...doc.querySelectorAll("[role=dialog] .dc-sheet-foot button")].every((b) => !b.disabled)'), `${tag}: the dialog keeps what was typed and its buttons work`);
  h.check(await footFits(p), `${tag}: the footer still fits after a refusal`);
  await p.settle(300);
  await p.shot(`${tag}-7-refused`);
  await p.host(`${FAKE}.failCreates(null); true`);
  await createBlank(p);
  await opened(p, 'the board after a refusal');
  await back(p);

  // Only a whiteboard has it.
  await openNewMenu(p);
  await p.click('[role=menuitem]', { text: 'Canvas…' });
  await p.waitFor('return !!doc.querySelector("[role=dialog] textarea")', 'the New design dialog');
  await p.settle(300);
  h.check(!(await createBlankShown(p)), `${tag}: a canvas has no Create blank`);
  await p.close();
};

const firstRun = async (h, surface, width, theme) => {
  const tag = `${surface === 'page' ? 'page' : 'rail'}-${width}-${theme}-blank-board-first-run`;
  console.log(tag);
  const p = await h.openPage({ width, height: surface === 'page' ? 900 : 780, surface, theme, label: tag, routes: EMPTY });
  await p.waitFor('return !!doc.querySelector(".oc-sdk-empty-title")', 'the first run');
  await p.settle(400);
  h.check(await noOverflow(p), `${tag}: no horizontal overflow`);
  await p.shot(tag);
  if (surface === 'page') await p.click('.dc-empty-first-run .dc-make-tile[data-type="whiteboard"]');
  else await p.click('.oc-sdk-empty button', { text: 'New whiteboard' });
  await dialogOpen(p);
  await createBlank(p);
  await h.checkSoon(async () => (await creates(p)).length === 1, `${tag}: Create blank makes a board from the empty state`);
  await p.close();
};

const emptyType = async (h, surface, width, theme) => {
  const tag = `${surface === 'page' ? 'page' : 'rail'}-${width}-${theme}-blank-board-none-yet`;
  console.log(tag);
  const p = await h.openPage({ width, height: surface === 'page' ? 900 : 780, surface, theme, label: tag, storage: { [`list-type:${surface}`]: 'whiteboard' } });
  await p.waitFor('return /No whiteboards yet\\./.test(doc.querySelector(".oc-sdk-empty-title")?.textContent ?? "")', 'No whiteboards yet');
  await p.settle(400);
  await p.shot(tag);
  await p.click('.oc-sdk-empty button', { text: 'New whiteboard' });
  await dialogOpen(p);
  await createBlank(p);
  await opened(p, 'the board from the empty list');
  h.check((await creates(p)).length === 1, `${tag}: New whiteboard then Create blank makes the board`);
  await p.close();
};

const phone = async (h, theme) => {
  const tag = `phone-390-${theme}-blank-board`;
  console.log(tag);
  const p = await h.openPage({ ...h.PHONE, surface: 'panel', theme, label: tag });
  await h.listReady(p);
  await openNewMenu(p);
  await p.shot(`${tag}-1-menu`);
  await p.click('[role=menuitem]', { text: 'Whiteboard…' });
  await dialogOpen(p);
  h.check(await footFits(p), `${tag}: the footer's buttons fit on a phone`);
  await p.shot(`${tag}-1-dialog`);
  await createBlank(p);
  await opened(p, 'the board on the phone');
  await p.shot(`${tag}-2-opened`);
  await back(p);
  await itemMenu(p, 'new-whiteboard');
  const rows = await p.guest('return [...doc.querySelectorAll("[role=menuitem]")].map((n) => n.textContent.trim())');
  h.check(JSON.stringify(rows) === JSON.stringify(['Rename', 'Delete…']), `${tag}: a phone's ⋯ has Rename and Delete, not the computer's folder (${rows.join(', ')})`);
  await p.close();
};

export const run = async (h) => {
  for (const theme of ['dark', 'light']) {
    await walk(h, 'page', 1400, theme);
    for (const width of [320, 480]) await walk(h, 'panel', width, theme);
    for (const [surface, width] of [['page', 1400], ['panel', 320]]) {
      await firstRun(h, surface, width, theme);
      await emptyType(h, surface, width, theme);
    }
    await phone(h, theme);
  }
};
