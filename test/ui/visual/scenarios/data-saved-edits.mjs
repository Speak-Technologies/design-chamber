// Visual scenario for the saved-rows table's hard cases (the review of T11, 2026-12-23), on the fake data backend:
//   typing    a value typed slowly right after another save is saved whole; the agent's save mid-word keeps the field, its
//             text, its caret and its focus, and saves nothing; a date typed key by key is saved once
//   leave     tapping Library or Back with a field open saves it, or says why not
//   same      a cell opened and left as it was sends nothing, on the page and field by field in the phone's row sheet
//   bad       "50-0" keeps the field open and says why
//   sha       an edit begun after the agent's rows are on screen is no conflict; one begun before is
//   rows      150 rows: a page at a time, a row of the second page can be edited, an added row is shown and focused, also
//             when the filter hides it
//   empty     the last row deleted keeps the table, Add row and Undo
// DATA_SAVED=<part> runs one part (development only).

const DATA = 'window.frames[0].__dcFake.data';
const A = 's_aaaaaaaaaa';
const C = 's_cccccccccc';
const D = 's_dddddddddd';

export const run = async ({ PHONE, openPage, check, checkSoon, sleep, straight }) => {
  const only = process.env.DATA_SAVED ?? '';
  const part = (name) => only === '' || only === name;
  const cell = (rowId, col) => `.dc-saved-part tr[data-row-id="${rowId}"] td[data-col-index="${col}"]`;
  const btn = (rowId, col) => `${cell(rowId, col)} .dc-saved-cellbtn`;
  const control = (rowId, col) => `${cell(rowId, col)} .dc-saved-control`;
  const open = async ({ surface = 'page', width = 1400, height = 900, theme = 'light', label, slug = 'quarter-targets', device }) => {
    const p = await openPage({ surface, width, height, theme, label, query: '&ship=data', storage: { 'library-view:page': 'tiles' }, ...(device ? { device } : {}) });
    await p.host(`${DATA}.seedSaved(); ${DATA}.seedSavedMany?.(); true`);
    await p.waitFor(`return !!doc.querySelector('[data-slug="${slug}"]')`, `the ${slug} page in the library`);
    await p.click(`[data-slug="${slug}"] button`);
    await p.waitFor('return doc.querySelectorAll(".dc-saved-part tr[data-row-id]").length > 0', 'saved rows', 20000);
    await sleep(400);
    return p;
  };
  const writes = async (p) => (await p.host(`${DATA}.savedLog()`)).patches.filter((one) => one.ops.length > 0).flatMap((one) => one.ops);
  const status = async (p) => straight(await p.guest('return doc.querySelector(".dc-saved-status")?.textContent ?? ""'));
  const text = (p, rowId, col) => p.guest(`return doc.querySelector('${btn(rowId, col)}')?.textContent ?? null`);
  const type = async (p, value, gap = 0) => {
    for (const ch of value) {
      await p.send('Input.dispatchKeyEvent', { type: 'char', text: ch });
      if (gap > 0) await sleep(gap);
    }
  };
  const openCell = async (p, rowId, col) => {
    await p.click(btn(rowId, col));
    await p.waitFor(`return !!doc.querySelector('${control(rowId, col)}')`, `the field in ${rowId} ${col}`);
  };
  const field = (p, rowId, col) => p.guest(`const i = doc.querySelector('${control(rowId, col)}'); return i === null ? null : { value: i.value, focused: doc.activeElement === i, same: i === win.__dcField, caret: i.type === 'text' ? i.selectionStart : null }`.replace('win.', 'doc.defaultView.'));
  const hold = (p, rowId, col) => p.guest(`doc.defaultView.__dcField = doc.querySelector('${control(rowId, col)}'); return true`);
  const agentSaves = (p, value = 999999) => p.host(`${DATA}.agentEditSaved('quarter-targets', 'targets', '${A}', 'target', ${value}); ${DATA}.agentWrite('quarter-targets', 'Quarter targets'); true`);

  if (part('typing')) {
    for (const gap of [40, 80, 140]) {
      const tag = `page-1400-light-data-saved-type-${gap}`;
      console.log(tag);
      const p = await open({ label: tag });
      await openCell(p, C, 2);
      await type(p, 'Bob', gap);
      await p.click(btn(A, 1));
      await type(p, '1250000', gap);
      await p.key('Enter');
      await sleep(900);
      const ops = await writes(p);
      check(JSON.stringify(ops.map((op) => op.value)) === '["Bob","1250000"]', `${tag}: both values are saved whole, once each (${JSON.stringify(ops)})`);
      check((await text(p, A, 1))?.includes('1,250,000'), `${tag}: the cell shows what was typed`);
      await p.close();
    }
    const tag = 'page-1400-dark-data-saved-midword';
    console.log(tag);
    const p = await open({ label: tag, theme: 'dark' });
    await openCell(p, C, 2);
    await hold(p, C, 2);
    await type(p, 'Halfway');
    await p.key('ArrowLeft');
    await p.key('ArrowLeft');
    await p.key('ArrowLeft');
    await agentSaves(p);
    await checkSoon(async () => (await text(p, A, 1))?.includes('999,999'), `${tag}: the agent's row is drawn around the open field`);
    const kept = await field(p, C, 2);
    check(kept?.value === 'Halfway' && kept.focused && kept.same && kept.caret === 4, `${tag}: the field, its text, caret and focus are the same (${JSON.stringify(kept)})`);
    check((await writes(p)).length === 0, `${tag}: nothing is saved mid-word`);
    await p.shot(`${tag}`);
    await type(p, '-');
    await p.key('Tab');
    await checkSoon(async () => (await text(p, C, 2)) === 'Half-way', `${tag}: Tab saves the whole word`);
    await sleep(500);
    check((await writes(p)).length === 1, `${tag}: with one save (${JSON.stringify(await writes(p))})`);
    check(await p.guest(`return doc.activeElement?.closest('td')?.dataset.colIndex === '3'`), `${tag}: Tab goes to the next cell`);
    // Another write of the page while a field is open, then the user leaves the field.
    await openCell(p, D, 2);
    await type(p, 'Kept');
    await p.host(`${DATA}.agentWrite('quarter-targets', 'Quarter targets', { nudge: 1 }); true`);
    await sleep(500);
    check((await field(p, D, 2))?.value === 'Kept', `${tag}: another agent write leaves the text`);
    await p.click('.dc-data-title');
    await p.guest('doc.activeElement?.blur(); return true');
    await checkSoon(async () => (await text(p, D, 2)) === 'Kept' && (await writes(p)).length === 2, `${tag}: leaving the field saves it`);
    // A date is typed part by part; only the finished one is saved.
    const before = (await writes(p)).length;
    await openCell(p, C, 5);
    await p.key('ArrowRight');
    await p.key('ArrowRight');
    for (const ch of '2027') {
      await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, code: `Digit${ch}`, text: ch, windowsVirtualKeyCode: ch.charCodeAt(0) });
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch, code: `Digit${ch}` });
      await sleep(80);
    }
    check((await writes(p)).length === before, `${tag}: a year half typed is not saved`);
    await p.key('Enter');
    await sleep(500);
    const dates = (await writes(p)).slice(before);
    check(dates.length === 1 && dates[0].value === '2027-12-10', `${tag}: Enter saves the whole date (${JSON.stringify(dates)})`);
    await p.close();
  }

  if (part('leave')) {
    // A finger lifts and the page is gone in the same task, before the field's blur is looked at: leaving saves what was typed.
    const tapBack = async (p) => {
      const at = await p.guest('const b = [...doc.querySelectorAll("button")].find((x) => x.textContent.trim() === "Library" || x.getAttribute("aria-label") === "Back to the list").getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }');
      const frame = await p.host('(() => { const r = document.querySelector("iframe").getBoundingClientRect(); return { x: r.x, y: r.y }; })()');
      await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at.x + frame.x, y: at.y + frame.y }] });
      await sleep(70);
      await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await p.waitFor('return !doc.querySelector(".dc-saved-part")', 'the page is left');
      await sleep(700);
    };
    const toasts = async (p) => straight(await p.host('document.getElementById("toasts")?.textContent ?? ""'));
    for (const s of [{ name: 'page-1400', theme: 'light' }, { name: 'rail-480', surface: 'panel', width: 480, theme: 'dark' }]) {
      const tag = `${s.name}-${s.theme}-data-saved-leave`;
      console.log(tag);
      const typed = async (value) => {
        const p = await open({ ...s, label: tag });
        await p.send('Emulation.setTouchEmulationEnabled', { enabled: true });
        await openCell(p, A, 1);
        await type(p, value, 60);
        await sleep(300);
        return p;
      };
      let p = await typed('1250000');
      await tapBack(p);
      check(JSON.stringify((await writes(p)).map((op) => [op.row, op.column, op.value])) === JSON.stringify([[A, 'target', '1250000']]), `${tag}: leaving with the field open saves it once (${JSON.stringify(await writes(p))})`);
      check((await toasts(p)) === '', `${tag}: and needs no words (${await toasts(p)})`);
      await p.click('[data-slug="quarter-targets"] button');
      await checkSoon(async () => (await text(p, A, 1))?.includes('1,250,000'), `${tag}: it is there on the way back`);
      await p.close();

      p = await typed('1250000');
      await p.key('Escape');
      await sleep(100);
      await tapBack(p);
      check((await writes(p)).length === 0, `${tag}: Escape still cancels`);
      await p.close();

      p = await typed('50-0');
      await tapBack(p);
      check((await writes(p)).length === 0 && (await toasts(p)).includes("Your last change to “Quarter targets” wasn't saved. What you typed doesn't fit that column."), `${tag}: a value the column can't hold is not saved, and that is said (${await toasts(p)})`);
      await p.close();

      p = await typed('777000');
      await p.host(`${DATA}.agentEditSaved('quarter-targets', 'targets', '${A}', 'target', 111111); true`);
      await tapBack(p);
      check((await toasts(p)).includes("Your last change to “Quarter targets” wasn't saved. The agent changed these rows while you were editing."), `${tag}: the agent's newer value wins, and that is said (${await toasts(p)})`);
      await p.close();
    }
  }

  if (part('same')) {
    const tag = 'page-1400-light-data-saved-same';
    console.log(tag);
    const p = await open({ label: tag });
    for (const [col, how] of [[1, 'Enter'], [5, 'Tab'], [2, 'blur'], [3, 'blur']]) {
      await openCell(p, C, col);
      await sleep(300);
      if (how === 'blur') await p.guest('doc.activeElement?.blur(); return true');
      else await p.key(how);
      await sleep(250);
      check((await field(p, C, col)) === null, `${tag}: column ${col} closes on ${how}`);
    }
    check((await writes(p)).length === 0, `${tag}: nothing is sent for cells left as they were (${JSON.stringify(await writes(p))})`);

    const bad = 'page-1400-light-data-saved-bad';
    await openCell(p, A, 1);
    await type(p, '50-0');
    await p.key('Enter');
    await sleep(300);
    check((await field(p, A, 1))?.focused === true, `${bad}: the field stays open`);
    check((await status(p)).includes("That isn't a number, so it wasn't saved"), `${bad}: it says why (${await status(p)})`);
    check((await writes(p)).length === 0, `${bad}: nothing is saved`);
    await p.shot(bad);
    await p.key('Escape');
    await sleep(200);
    check((await text(p, A, 1))?.includes('450,000') && (await status(p)) === '', `${bad}: Escape keeps the old value`);
    await p.close();

    const phone = 'phone-390-light-data-saved-same';
    console.log(phone);
    const q = await open({ surface: 'panel', width: PHONE.width, height: PHONE.height, device: PHONE.device, label: phone });
    await q.click(btn(A, 2));
    await q.waitFor('return !!doc.querySelector(".dc-saved-sheet-form")', 'the row sheet');
    await q.type('.dc-saved-sheet input[id$="-2"]', 'Sammy');
    await q.host(`${DATA}.agentEditSaved('quarter-targets', 'targets', '${A}', 'target', 999999); true`);
    await q.click('.dc-saved-sheet .dc-sheet-foot button', { text: 'Save' });
    await q.waitFor('return doc.querySelector(".dc-saved-sheet-message")?.hidden === false', 'the conflict');
    check((await q.guest('return doc.querySelector(".dc-saved-sheet input[id$=\\"-1\\"]").value')) === '999999', `${phone}: a field left alone shows the agent's value`);
    await q.shot(`${phone}-conflict`);
    await q.click('.dc-saved-sheet .dc-sheet-foot button', { text: 'Save' });
    await checkSoon(async () => !(await q.guest('return !!doc.querySelector(".dc-saved-sheet")')), `${phone}: the second Save closes the sheet`);
    const sent = await writes(q);
    check(sent.length === 2 && sent.every((op) => op.column === 'owner'), `${phone}: only Owner is ever sent (${JSON.stringify(sent)})`);
    await checkSoon(async () => (await text(q, A, 1))?.includes('999,999') && (await text(q, A, 2)) === 'Sammy', `${phone}: both changes are kept`);
    await q.click(btn(C, 2));
    await q.waitFor('return !!doc.querySelector(".dc-saved-sheet-form")', 'the row sheet again');
    await q.click('.dc-saved-sheet .dc-sheet-foot button', { text: 'Save' });
    await sleep(400);
    check((await writes(q)).length === 2, `${phone}: Save with nothing changed sends nothing`);
    await q.close();
  }

  if (part('sha')) {
    const tag = 'page-1400-light-data-saved-sha';
    console.log(tag);
    const p = await open({ label: tag });
    await agentSaves(p);
    await checkSoon(async () => (await text(p, A, 1))?.includes('999,999'), `${tag}: the agent's rows are on screen`);
    await openCell(p, D, 2);
    await type(p, 'Zed');
    await p.key('Enter');
    await sleep(700);
    check((await status(p)) === '' && (await text(p, D, 2)) === 'Zed', `${tag}: an edit begun after that is no conflict (${await status(p)})`);
    await openCell(p, A, 1);
    await type(p, '777000');
    await agentSaves(p, 111111);
    await sleep(900);
    await p.key('Enter');
    await checkSoon(async () => (await status(p)).includes('The agent changed these rows while you were editing'), `${tag}: a change to the row during the edit is a conflict`);
    check(straight(await p.guest(`return doc.querySelector('${cell(A, 1)}').textContent`)).includes("Agent's version: €111,111"), `${tag}: with the agent's version beside it`);
    await p.click('.dc-saved-message button', { text: 'Save again' });
    await checkSoon(async () => (await text(p, A, 1))?.includes('777,000') && (await status(p)) === '', `${tag}: Save again saves it`);
    await p.close();
  }

  if (part('rows')) {
    for (const s of [{ name: 'page-1400', theme: 'dark' }, { name: 'rail-320', surface: 'panel', width: 320, theme: 'light' }, { name: 'rail-480', surface: 'panel', width: 480, theme: 'dark' }, { name: 'phone-390', surface: 'panel', width: PHONE.width, height: PHONE.height, device: PHONE.device, theme: 'light' }]) {
      const tag = `${s.name}-${s.theme}-data-saved-rows`;
      console.log(tag);
      const p = await open({ ...s, label: tag, slug: 'saved-many' });
      const foot = () => p.guest('const f = doc.querySelector(".dc-saved-foot"); return f === null || f.hidden ? "" : f.textContent');
      const count = () => p.guest('return doc.querySelectorAll(".dc-saved-part tr[data-row-id]").length');
      check((await foot()) === 'Rows 1 to 100 of 150', `${tag}: it says which rows are shown (${await foot()})`);
      check(await p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth + 1'), `${tag}: the page does not scroll sideways`);
      await p.guest('doc.querySelector(".dc-saved-part").scrollIntoView({ block: "center" }); return true');
      await p.shot(`${tag}-01-first`);
      await p.click('.dc-saved-pager button[aria-label="Next rows"]');
      check((await foot()) === 'Rows 101 to 150 of 150' && (await count()) === 50, `${tag}: Next rows shows the rest`);
      check(await p.guest('return doc.activeElement?.getAttribute("aria-label") === "Previous rows"'), `${tag}: the focus stays on the pager`);
      // The focused cell is drawn again with every write of the page; that must not scroll the table back to it.
      if (s.name !== 'phone-390') {
        const at = () => p.guest('const b = doc.querySelector(".dc-saved-scroll"); return `${Math.round(b.scrollLeft)},${Math.round(b.scrollTop)}`');
        await p.guest('doc.querySelector(".dc-saved-part tr[data-row-id] .dc-saved-cellbtn").focus(); const b = doc.querySelector(".dc-saved-scroll"); b.scrollLeft = 9999; b.scrollTop = 400; doc.querySelector(".dc-saved-part tr[data-row-id]").__old = true; return true');
        const before = await at();
        await p.host(`${DATA}.agentWrite('saved-many', 'Many targets'); true`);
        await checkSoon(async () => p.guest('return doc.querySelector(".dc-saved-part tr[data-row-id]").__old !== true'), `${tag}: the rows are drawn again`);
        check((await at()) === before && before !== '0,0', `${tag}: the table stays where the user scrolled it (${before} then ${await at()})`);
        check(await p.guest('return doc.activeElement?.classList.contains("dc-saved-cellbtn") === true'), `${tag}: and the cell keeps the focus`);
      }
      const last = `s_m${(149).toString(36).padStart(9, '0')}`;
      check((await text(p, last, 1))?.includes('1,149') && (await text(p, last, 6))?.includes('Dec 23'), `${tag}: a row of the second page reads like the others`);
      if (s.name !== 'phone-390') {
        await openCell(p, last, 2);
        await type(p, 'Last one');
        await p.key('Enter');
        await checkSoon(async () => (await text(p, last, 2)) === 'Last one', `${tag}: a row of the second page is edited`);
        // Rows must not move while a save is on its way or lands: a click meant for this row would open another.
        const tops = await p.guest(`const v = doc.defaultView; const box = doc.querySelector('.dc-saved-scroll'); const seen = new Set(); const look = () => { box.scrollTop = 99999; seen.add(Math.round(doc.querySelector('.dc-saved-part tr[data-row-id="${last}"]').getBoundingClientRect().top)); }; look(); const eye = new v.MutationObserver(look); eye.observe(doc.querySelector('.dc-saved-part'), { childList: true, subtree: true, characterData: true }); doc.querySelector('${btn(last, 4)}').click(); return new Promise((done) => v.setTimeout(() => { eye.disconnect(); done([...seen]); }, 900))`);
        check(tops.length === 1, `${tag}: the rows stay put while a save lands (${JSON.stringify(tops)})`);
        await openCell(p, last, 6);
        const was = (await field(p, last, 6)).value;
        check(/T\d{2}:\d{2}:45$/.test(was), `${tag}: a time shows its seconds (${was})`);
        const next = was.replace(/T\d{2}:\d{2}/, 'T09:30');
        const wall = await p.guest(`const i = doc.querySelector('${control(last, 6)}'); i.value = '${next}'; i.dispatchEvent(new Event('input', { bubbles: true })); return new Date('${next}').toISOString().replace('.000', '')`);
        await p.key('Enter');
        await sleep(400);
        check((await writes(p)).at(-1).value === wall, `${tag}: an edited time keeps its zone and seconds (${JSON.stringify((await writes(p)).at(-1))}, ${wall})`);
        await p.click('.dc-saved-pager button[aria-label="Previous rows"]');
      }
      const added = async (what) => {
        await checkSoon(async () => (await p.guest(`const a = doc.activeElement; const tr = a?.closest?.('.dc-saved-part tr[data-row-id]'); if (!tr) return false; const r = a.getBoundingClientRect(); const s = doc.querySelector('.dc-saved-scroll').getBoundingClientRect(); return !tr.dataset.rowId.startsWith('s_m') && r.top >= s.top - 1 && r.bottom <= s.bottom + 1 && [...tr.querySelectorAll('.dc-saved-cellbtn')].every((b) => b.textContent === '')`)), `${tag}: ${what}`);
      };
      await p.click('.dc-saved-add');
      await added('the added row is on show and focused');
      await sleep(600);
      await added('and stays so once the numbers are back');
      check((await foot()) === 'Rows 101 to 151 of 151', `${tag}: it is counted (${await foot()})`);
      if (s.name === 'page-1400') {
        await p.click('.dc-data-fchip[data-key="f:region"] .dc-data-fchip-main');
        await p.waitFor('return !!doc.querySelector(".dc-data-fpop .dc-data-ed-row")', 'the Region values');
        await sleep(300);
        await p.click('.dc-data-fpop .dc-data-ed-row', { text: 'UK' });
        await checkSoon(async () => (await count()) === 50, `${tag}: the filter leaves 50 rows`);
        await p.key('Escape');
        await sleep(300);
        await p.click('.dc-saved-add');
        await added('a row the filter hides is on show and focused too');
        await sleep(600);
        await added('and stays');
        check(straight(await foot()) === "The row you added doesn't match the filters. It stays here until you change them.", `${tag}: it says why it is there (${await foot()})`);
        await p.shot(`${tag}-02-filtered`);
      }
      await p.close();
    }
  }

  if (part('empty')) {
    for (const s of [{ name: 'page-1400', theme: 'light' }, { name: 'rail-320', surface: 'panel', width: 320, theme: 'dark' }]) {
      const tag = `${s.name}-${s.theme}-data-saved-empty`;
      console.log(tag);
      const p = await open({ ...s, label: tag });
      const count = () => p.guest('return doc.querySelectorAll(".dc-saved-part tr[data-row-id]").length');
      for (let left = 4; left >= 0; left -= 1) {
        await p.click('.dc-saved-part tr[data-row-id] .dc-saved-del');
        await checkSoon(async () => (await count()) === left, `${tag}: ${left} rows left`);
        await sleep(300);
      }
      await sleep(500);
      check(await p.guest('const b = doc.querySelector(".dc-saved-add"); return !!b && !b.disabled'), `${tag}: Add row is still there with no rows`);
      check(straight(await p.guest('return doc.querySelector(".dc-saved-empty-row")?.textContent ?? ""')) === 'No rows yet. Use Add row to add the first one.', `${tag}: it says how to add the first row`);
      check(await p.guest('const r = doc.createRange(); r.selectNodeContents(doc.querySelector(".dc-saved-empty-row td")); const t = r.getBoundingClientRect(); const s = doc.querySelector(".dc-saved-scroll").getBoundingClientRect(); return t.left >= s.left && t.right <= s.right'), `${tag}: the sentence is not cut off`);
      await p.guest('doc.querySelector(".dc-saved-part")?.scrollIntoView({ block: "center" }); return true');
      await p.shot(tag);
      await p.click('.dc-saved-undo button', { text: 'Undo' });
      await checkSoon(async () => (await count()) === 1, `${tag}: Undo puts the last row back`);
      await p.click('.dc-saved-part tr[data-row-id] .dc-saved-del');
      await checkSoon(async () => (await count()) === 0, `${tag}: and it goes again`);
      await p.click('.dc-saved-add');
      await checkSoon(async () => (await count()) === 1, `${tag}: Add row starts the table again`);
      await p.close();
    }
  }
};
