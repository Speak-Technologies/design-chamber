// Visual scenario for T11 (saved rows on a data page): the real panel and page apps with the data type on (`?ship=data`)
// and the saved-rows page of the fake data backend (fake-data.ts: seedSaved). Walks, at page 1400 and rail 320 and 480
// (dark and light) and the phone:
//   table     the editable card with its chip, Add row and cells by column type; charts follow a saved value at once
//   controls  a cell opens the control for its type (number, list of allowed values, yes/no box, date, text); Escape cancels
//   keyboard  arrows move between cells, Enter edits, Escape cancels with focus back on the cell
//   delete    deleting a row offers Undo for 30 seconds; Undo puts it back
//   conflict  a 409 keeps what the user typed and shows the agent's version beside it; Save again applies it
//   offline   a service that is down keeps the typed value in the cell and sends it when the route works again
//   limit     at 5,000 rows Add row is off and says why
//   phone     a row opens in a sheet; Save writes it, Delete removes it and offers Undo
// DATA_SAVED=<part> runs one part (development only).

const DATA = 'window.frames[0].__dcFake.data';

export const run = async ({ PHONE, openPage, check, checkSoon, sleep, straight }) => {
  const only = process.env.DATA_SAVED ?? '';
  const part = (name) => only === '' || only === name;
  const ROWS = '.dc-saved-part tr[data-row-id]';
  const cell = (rowId, col) => `.dc-saved-part tr[data-row-id="${rowId}"] td[data-col-index="${col}"]`;
  const cellBtn = (rowId, col) => `${cell(rowId, col)} .dc-saved-cellbtn`;
  const control = (rowId, col) => `${cell(rowId, col)} .dc-saved-control`;

  const openSaved = async ({ surface, width, height = 900, theme, label, device = null, slug = 'quarter-targets' }) => {
    const p = await openPage({
      width,
      height,
      surface,
      theme,
      label,
      query: '&ship=data',
      storage: { 'library-view:page': 'tiles' },
      ...(device ? { device } : {}),
    });
    await p.host(`${DATA}.seedSaved(); ${DATA}.seedSavedFull(); true`);
    await p.waitFor(`return !!doc.querySelector('[data-slug="${slug}"]')`, `the ${slug} page in the library`);
    await p.click(`[data-slug="${slug}"] button`);
    await p.waitFor('return !!doc.querySelector(".dc-saved-part")', 'the saved table');
    await p.waitFor('return doc.querySelectorAll(".dc-saved-part tr[data-row-id]").length > 0', 'saved rows', 20000);
    await sleep(350);
    return p;
  };
  const queries = async (p) => (await p.host(`${DATA}.counts()`)).query;
  const lastPatchBody = (p) => p.routeLastBody('PATCH /data/:slug/saved/:dataset');
  const rowText = (p, rowId, col) => p.guest(`return doc.querySelector('${cellBtn(rowId, col)}')?.textContent ?? null`);
  const savedLog = (p) => p.host(`${DATA}.savedLog()`);
  const noSideways = async (p, tag) => {
    check(await p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth + 1'), `${tag}: the page does not scroll sideways`);
  };
  const editCell = async (p, rowId, col, text) => {
    await p.click(cellBtn(rowId, col));
    await p.waitFor(`return !!doc.querySelector('${control(rowId, col)}')`, `the editor in row ${rowId} column ${col}`);
    await p.type(control(rowId, col), text);
    await p.key('Enter');
    await sleep(300);
  };

  const surfaces = [
    { name: 'page-1400', surface: 'page', width: 1400, themes: ['dark', 'light'] },
    { name: 'rail-320', surface: 'panel', width: 320, themes: ['light', 'dark'] },
    { name: 'rail-480', surface: 'panel', width: 480, themes: ['dark', 'light'] },
  ];

  if (part('pick')) {
    for (const s of surfaces) {
      for (const theme of s.themes) {
        const tag = `${s.name}-${theme}-data-saved`;
        console.log(tag);
        const p = await openSaved({ ...s, theme, label: tag });
        check(await p.guest('return doc.querySelectorAll(".dc-saved-part tr[data-row-id]").length === 5'), `${tag}: five rows are shown`);
        const headers = await p.guest('return [...doc.querySelectorAll(".dc-saved-table th")].map((n) => n.textContent.trim()).join("|")');
        check(headers.startsWith('Region|Target|Owner|Status|Done|Review'), `${tag}: the columns are labelled (${headers})`);
        check(await p.guest('const c = doc.querySelector(".dc-saved-chip"); return !!c && c.textContent === "You can edit this"'), `${tag}: the card says it can be edited`);
        check(await p.guest('const b = doc.querySelector(".dc-saved-add"); return !!b && b.textContent.includes("Add row") && !b.disabled'), `${tag}: Add row is offered`);
        check(await p.guest('return [...doc.querySelectorAll(".dc-saved-table td[data-type=number], .dc-saved-table td[data-type=money]")].some((n) => n.textContent.includes("450,000"))'), `${tag}: a money cell reads as money`);
        await noSideways(p, tag);
        const beforeQueries = await queries(p);
        await editCell(p, 's_aaaaaaaaaa', 1, '500000');
        await checkSoon(async () => (await rowText(p, 's_aaaaaaaaaa', 1))?.includes('500,000'), `${tag}: the typed target is saved in the EU row`);
        await checkSoon(async () => (await queries(p)) > beforeQueries, `${tag}: the numbers ask again after an edit`);
        const targetPatch = await lastPatchBody(p);
        check(targetPatch?.ops?.[0]?.op === 'set' && targetPatch.ops[0].column === 'target' && targetPatch.ops[0].value === '500000', `${tag}: the set op reaches the service (${JSON.stringify(targetPatch?.ops)})`);
        await checkSoon(async () => (await p.guest('return doc.querySelector(".dc-data-part[data-part=total-target] .dc-data-mark")?.getAttribute("aria-label") ?? ""')).includes('1,230,000'), `${tag}: the total follows the saved row at once`);
        await p.shot(`${tag}-01-table`);

        // A control for each column type.
        await p.click(cellBtn('s_bbbbbbbbbb', 3));
        await p.waitFor(`return doc.querySelector('${control('s_bbbbbbbbbb', 3)}')?.tagName === 'SELECT'`, 'the allowed-values list');
        const options = await p.guest(`return [...doc.querySelector(${JSON.stringify(control('s_bbbbbbbbbb', 3))}).options].map((o) => o.value).join("|")`);
        check(options === '|On track|At risk|Behind', `${tag}: the allowed status is a list (${options})`);
        await p.guest(`const s = doc.querySelector(${JSON.stringify(control('s_bbbbbbbbbb', 3))}); s.value = 'Behind'; s.dispatchEvent(new Event('change', { bubbles: true })); return true`);
        await checkSoon(async () => (await rowText(p, 's_bbbbbbbbbb', 3)) === 'Behind', `${tag}: picking an allowed value saves it`);
        check((await lastPatchBody(p))?.ops?.[0]?.value === 'Behind', `${tag}: the select sends its value`);

        await p.click(cellBtn('s_bbbbbbbbbb', 4));
        await sleep(250);
        check(await p.guest(`return doc.querySelector('${cellBtn('s_bbbbbbbbbb', 4)}')?.getAttribute('aria-checked') === 'true'`), `${tag}: a yes/no cell toggles with its box`);
        check((await lastPatchBody(p))?.ops?.[0]?.value === true, `${tag}: the yes/no cell sends true`);

        await p.click(cellBtn('s_cccccccccc', 5));
        await p.waitFor(`return doc.querySelector('${control('s_cccccccccc', 5)}')?.type === 'date'`, 'a date picker');
        await p.key('Escape');
        await sleep(200);
        check(!(await p.guest(`return !!doc.querySelector('${control('s_cccccccccc', 5)}')`)), `${tag}: Escape leaves a date cell without saving`);

        await p.click(cellBtn('s_cccccccccc', 2));
        await p.waitFor(`return doc.querySelector('${control('s_cccccccccc', 2)}')?.type === 'text'`, 'a text box');
        check(await p.guest(`return doc.querySelector('${control('s_cccccccccc', 2)}').value === 'Jon'`), `${tag}: the text box starts with the cell value`);
        await p.key('Escape');
        await sleep(150);

        // Keyboard: arrows, Enter, Escape.
        await p.guest(`doc.querySelector('${cellBtn('s_dddddddddd', 0)}').focus(); return true`);
        await p.key('ArrowRight');
        check(await p.guest(`return doc.activeElement?.closest('td')?.dataset.colIndex === '1' && doc.activeElement.closest('tr')?.dataset.rowId === 's_dddddddddd'`), `${tag}: ArrowRight moves to the next cell`);
        await p.key('ArrowDown');
        check(await p.guest(`return doc.activeElement?.closest('tr')?.dataset.rowId === 's_eeeeeeeeee'`), `${tag}: ArrowDown moves to the next row`);
        await p.key('Home');
        check(await p.guest(`return doc.activeElement?.closest('td')?.dataset.colIndex === '0'`), `${tag}: Home goes to the row's first cell`);
        // Headless Chrome only turns Enter into a button's click when the key event carries its text.
        await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 });
        await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter' });
        await p.waitFor(`return doc.activeElement?.classList.contains('dc-saved-control')`, 'Enter to open the editor');
        await p.key('Escape');
        await sleep(150);
        check(await p.guest(`return doc.activeElement?.classList.contains('dc-saved-cellbtn') && doc.activeElement.closest('td')?.dataset.colIndex === '0'`), `${tag}: Escape closes the editor and focus is back on the cell`);

        // Delete with Undo.
        await p.click(`.dc-saved-part tr[data-row-id="s_eeeeeeeeee"] .dc-saved-del`);
        await checkSoon(async () => (await p.guest('return doc.querySelectorAll(".dc-saved-part tr[data-row-id]").length')) === 4, `${tag}: deleting takes the row away`);
        await p.waitFor('return !!doc.querySelector(".dc-saved-undo button")', 'the Undo notice');
        const undoText = await p.guest('return doc.querySelector(".dc-saved-undo").textContent');
        check(straight(undoText).includes('Row removed: LATAM'), `${tag}: Undo names the removed row (${straight(undoText)})`);
        await p.shot(`${tag}-02-deleted`);
        const undoId = (await savedLog(p)).undos.length;
        await p.click('.dc-saved-undo button', { text: 'Undo' });
        await checkSoon(async () => (await p.guest('return doc.querySelectorAll(".dc-saved-part tr[data-row-id]").length')) === 5, `${tag}: Undo puts the row back`);
        check((await savedLog(p)).undos.length === undoId + 1, `${tag}: Undo is sent to the service`);
        await sleep(300);

        // 409: the agent changed the file behind the window; the draft stays and the agent's version sits beside it.
        await p.host(`${DATA}.agentEditSaved('quarter-targets', 'targets', 's_aaaaaaaaaa', 'target', 999999); true`);
        await editCell(p, 's_aaaaaaaaaa', 1, '777000');
        await p.waitFor('return !!doc.querySelector(".dc-saved-agent")', 'the conflict note');
        const conflictCell = straight(await p.guest(`return doc.querySelector('${cell('s_aaaaaaaaaa', 1)}').textContent`));
        check(conflictCell.includes('777,000') && /Agent.s version: .*999,999/.test(conflictCell), `${tag}: the user's value and the agent's version sit together (${conflictCell})`);
        const conflictBar = straight(await p.guest('return doc.querySelector(".dc-saved-status").textContent'));
        check(conflictBar.includes('The agent changed these rows while you were editing'), `${tag}: the conflict says what happened (${conflictBar})`);
        await p.shot(`${tag}-03-conflict`);
        const queriesBeforeAgain = await queries(p);
        await p.click('.dc-saved-message button', { text: 'Save again' });
        await checkSoon(async () => !(await p.guest('return !!doc.querySelector(".dc-saved-agent")')), `${tag}: Save again clears the conflict`);
        await checkSoon(async () => (await rowText(p, 's_aaaaaaaaaa', 1))?.includes('777,000'), `${tag}: Save again saves the typed value`);
        await checkSoon(async () => (await queries(p)) > queriesBeforeAgain && !(await p.guest('return !!doc.querySelector(".dc-saved-cellbtn[data-draft=pending]")')), `${tag}: the retried save settles`);

        // Offline: the typed value stays in the cell and is sent when the route answers again.
        await p.host('window.frames[0].__dcFake.route("PATCH /data/:slug/saved/:dataset", { throws: "The service is down." }); true');
        const queriesBeforeOffline = await queries(p);
        await editCell(p, 's_cccccccccc', 2, 'Jonny');
        await checkSoon(async () => straight(await p.guest('return doc.querySelector(".dc-saved-status").textContent')).includes("service isn't running"), `${tag}: it says the service is not running`);
        check(straight((await rowText(p, 's_cccccccccc', 2)) ?? '') === 'Jonny', `${tag}: the typed value stays in the cell while the service is down`);
        await p.shot(`${tag}-04-offline`);
        await p.host('window.frames[0].__dcFake.clearRoutes(); true');
        await checkSoon(async () => (await rowText(p, 's_cccccccccc', 2)) === 'Jonny' && !(await p.guest(`return doc.querySelector('${cellBtn('s_cccccccccc', 2)}')?.dataset.draft`)), `${tag}: the value is sent when the service comes back`, 12000);
        await checkSoon(async () => (await queries(p)) > queriesBeforeOffline, `${tag}: the numbers follow after the offline save`);
        check((await lastPatchBody(p))?.ops?.[0]?.value === 'Jonny', `${tag}: the offline save carried the typed value`);

        // Add row: a blank row is saved and appears in the table.
        const beforeAdd = await p.guest('return doc.querySelectorAll(".dc-saved-part tr[data-row-id]").length');
        await p.click('.dc-saved-add');
        await checkSoon(async () => (await p.guest('return doc.querySelectorAll(".dc-saved-part tr[data-row-id]").length')) === beforeAdd + 1, `${tag}: Add row adds a row`);
        check((await lastPatchBody(p))?.ops?.[0]?.op === 'add', `${tag}: Add row sends an add op`);
        const lastRow = await p.guest('const rows = [...doc.querySelectorAll(".dc-saved-part tr[data-row-id]")]; const last = rows[rows.length - 1]; return { cells: [...last.querySelectorAll(".dc-saved-cellbtn")].map((b) => b.textContent), rowId: last.dataset.rowId };');
        check(lastRow.cells.length === 6 && lastRow.cells.every((text) => text === ''), `${tag}: the new row is blank (${JSON.stringify(lastRow.cells)})`);
        check(await p.guest(`return doc.activeElement?.closest('tr')?.dataset.rowId === ${JSON.stringify(lastRow.rowId)}`), `${tag}: focus goes to the new row`);
        await p.close();
      }
    }
  }

  if (part('limit')) {
    console.log('page-1400-dark-data-saved-limit');
    const tag = 'page-1400-dark-data-saved';
    const p = await openSaved({ surface: 'page', width: 1400, height: 900, theme: 'dark', label: `${tag}-limit`, slug: 'saved-full' });
    await checkSoon(async () => (await p.guest('return doc.querySelector(".dc-saved-add")?.disabled === true')), `${tag}: Add row is off at 5,000 rows`);
    const why = await p.guest('return doc.querySelector(".dc-saved-why")?.textContent ?? ""');
    check(why === 'This table is full: 5,000 rows is the limit.', `${tag}: Add row says why it is off (${why})`);
    check(await p.guest('return doc.querySelector(".dc-saved-add")?.getAttribute("aria-describedby") === doc.querySelector(".dc-saved-why")?.id'), `${tag}: the reason is tied to the button for a screen reader`);
    await p.shot(`${tag}-05-full`);
    await p.close();
  }

  if (part('phone')) {
    console.log('phone-390-light-data-saved');
    const tag = 'phone-390-light-data-saved';
    const p = await openSaved({ surface: 'panel', width: PHONE.width, height: PHONE.height, theme: 'light', label: tag, device: PHONE.device });
    await noSideways(p, tag);
    const phoneTable = () => p.guest(`
      const part = doc.querySelector('.dc-saved-part');
      const th = part?.querySelector('th');
      const box = part?.querySelector('.dc-saved-scroll');
      const rows = [...(part?.querySelectorAll('tbody tr[data-row-id]') ?? [])];
      const edge = th?.getBoundingClientRect().bottom ?? 0;
      const top = box?.getBoundingClientRect().top ?? 0;
      const clipped = rows.filter((r) => { const b = r.getBoundingClientRect(); return b.bottom > top + 1 && b.top < edge - 1; }).length;
      return { h: Math.round(part?.getBoundingClientRect().height ?? 0), rows: rows.length, clipped };
    `);
    const before = await phoneTable();
    check(before.h >= 300 && before.clipped === 0, `${tag}: the phone table is tall enough and no row sits under the header (${JSON.stringify(before)})`);
    await p.shot(`${tag}-01-table`);
    await p.click(cellBtn('s_aaaaaaaaaa', 2));
    await p.waitFor('return !!doc.querySelector(".dc-saved-sheet .dc-saved-sheet-form")', 'the row sheet');
    const fills = await p.guest('const r = doc.querySelector(".dc-saved-sheet .dc-sheet-panel").getBoundingClientRect(); return r.height >= doc.documentElement.clientHeight - 2');
    check(fills, `${tag}: the row sheet fills the screen`);
    const labels = await p.guest('return [...doc.querySelectorAll(".dc-saved-sheet .oc-sdk-field-label")].map((n) => n.textContent).join("|")');
    check(labels === 'Region|Target|Owner|Status|Done|Review', `${tag}: the sheet has a field per column (${labels})`);
    await p.shot(`${tag}-02-sheet`);
    await p.type('.dc-saved-sheet input[id$="-2"]', 'Sammy');
    await p.click('.dc-saved-sheet .dc-sheet-foot button', { text: 'Save' });
    await checkSoon(async () => !(await p.guest('return !!doc.querySelector(".dc-saved-sheet")')), `${tag}: Save closes the sheet`);
    await checkSoon(async () => (await rowText(p, 's_aaaaaaaaaa', 2)) === 'Sammy', `${tag}: the row shows the saved value`);
    await p.click(cellBtn('s_eeeeeeeeee', 0));
    await p.waitFor('return !!doc.querySelector(".dc-saved-sheet .dc-saved-sheet-delete")', 'the row sheet again');
    await p.click('.dc-saved-sheet .dc-saved-sheet-delete');
    await checkSoon(async () => !(await p.guest('return !!doc.querySelector(".dc-saved-sheet")')), `${tag}: Delete closes the sheet`);
    await checkSoon(async () => (await p.guest('return doc.querySelectorAll(".dc-saved-part tr[data-row-id]").length')) === 4, `${tag}: the row is gone`);
    await p.waitFor('return !!doc.querySelector(".dc-saved-undo button")', 'the Undo notice on the phone');
    await p.shot(`${tag}-03-deleted`);
    await p.click('.dc-saved-undo button', { text: 'Undo' });
    await checkSoon(async () => (await p.guest('return doc.querySelectorAll(".dc-saved-part tr[data-row-id]").length')) === 5, `${tag}: Undo puts the row back`);
    await p.click('.dc-saved-add');
    await checkSoon(async () => (await phoneTable()).rows === 6, `${tag}: Add row adds a sixth row`);
    await checkSoon(async () => (await p.guest('return doc.querySelector(".dc-saved-sheet .oc-sdk-field-label") !== null')), `${tag}: and opens it to be filled in`);
    await p.shot(`${tag}-04-add-sheet`);
    await p.click('.dc-saved-sheet .dc-sheet-foot button', { text: 'Cancel' });
    await checkSoon(async () => !(await p.guest('return !!doc.querySelector(".dc-saved-sheet")')), `${tag}: Cancel closes it`);
    await sleep(700);
    const after = await phoneTable();
    check(after.clipped === 0, `${tag}: after Add row no row sits under the header (${JSON.stringify(after)})`);
    await p.shot(`${tag}-04-added`);
    await p.close();
  }
};
