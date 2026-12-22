// QA round 2 of the motion pass: real key presses in every field that changed, with nothing refocusing it in between.
export const run = async ({ PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, sleep }) => {
  const q = JSON.stringify, D = '.dc-sheet:not([data-dc-ghost])';
  const FAIL = { status: 500, body: { error: 'internal', message: 'The local service didn’t answer.' } };
  const st = (p) => p.guest('const a=doc.activeElement; return { v: a.value ?? null, at: a.selectionStart ?? null, tag: a.tagName }');
  const press = async (p, k) => { const vk = { Backspace: 8, Enter: 13, Escape: 27 }[k] ?? k.toUpperCase().charCodeAt(0); const text = k === 'Enter' ? '\r' : k.length === 1 ? k : undefined;
    await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, text, windowsVirtualKeyCode: vk }); await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: vk }); await sleep(12); };
  const keys = async (p, s) => { for (const c of s) await press(p, c); };
  const back = async (p, n) => { for (let i = 0; i < n; i++) await press(p, 'Backspace'); };
  const caret = (p, a, b = a) => p.guest(`doc.activeElement.setSelectionRange(${a}, ${b}); return true`);
  const is = async (p, want, msg) => { const s = await st(p); check(s.v === want, `${msg} (${q(s.v?.slice(-40))} caret ${s.at} in ${s.tag})`); };
  const touchAll = (p) => p.host('window.frames[0].__dcFake.writeFile("coffee-subscription", "screens/home.html"); true').catch((e) => console.log('  no writeFile', e.message));
  const btnText = (p, t) => p.guest(`[...doc.querySelectorAll('${D} button')].find(n=>n.textContent.trim().startsWith(${q(t)})).click(); return true`);
  const mid = async (p, base, tag) => { await caret(p, 3); await keys(p, 'xyz'); await is(p, `${base.slice(0, 3)}xyz${base.slice(3)}`, `${tag}: keys go in at the caret, mid word`); const s = await st(p); check(s.at === 6, `${tag}: and the caret stays there (${s.at})`); await back(p, 3); await is(p, base, `${tag}: Backspace takes them out again`); };

  { const t = 'question'; console.log(t);
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label: t, query: '&ship=data', storage: { 'library-view:page': 'tiles' } });
    await p.waitFor('return !!doc.querySelector(".dc-make-tile[data-type=\\"data\\"]")', 'tile');
    const open = async () => { await p.click('.dc-make-tile[data-type="data"]'); await p.waitFor(`return !!doc.querySelector('${D} .dc-data-question textarea')`, 'sheet'); await sleep(300); await p.click(`${D} .dc-data-question textarea`); };
    await open(); await keys(p, 'Which one?'); await is(p, 'Which one?', `${t}: typed`); await mid(p, 'Which one?', t);
    const invalid = () => p.guest(`return doc.querySelector('${D} .dc-data-question textarea').getAttribute('aria-invalid')`);
    await caret(p, 10); await p.send('Input.insertText', { text: 'a'.repeat(1989) }); await keys(p, 'bcd'); check((await invalid()) === 'true' && (await st(p)).v.length === 2002 && (await st(p)).v.endsWith('bcd'), `${t}: over the limit: error, text kept`);
    await keys(p, 'e'); check((await st(p)).v.endsWith('bcde'), `${t}: typing on under the error`); await back(p, 4); check((await invalid()) === 'false' && (await st(p)).v.length === 1999, `${t}: the error clears, text kept`);
    await press(p, 'Escape'); await sleep(400); await open(); await is(p, '', `${t}: reopened empty`);
    await p.close(); }

  { const t = 'dialogs'; console.log(t);
    const p = await openPage({ width: 480, height: 780, surface: 'panel', theme: 'dark', label: t });
    await listReady(p); await thumbsReady(p);
    const row = '.dc-row[data-slug="coffee-subscription"]';
    const menu = async (item) => { await p.click(`${row} .dc-iconbtn`); await p.click('.dc-popup [role=menuitem]', { text: item }); await p.waitFor(`return !!doc.querySelector('${D}')`, item); await sleep(400); };
    await menu('Rename'); await is(p, 'Coffee subscription', `${t}: rename starts on the name, focused`);
    await keys(p, 'Bean club'); await is(p, 'Bean club', `${t}: rename typed`); await mid(p, 'Bean club', t);
    await p.route('PATCH /designs/:slug', FAIL); await press(p, 'Enter'); await sleep(500); await is(p, 'Bean club', `${t}: a failed Enter keeps text and focus`);
    await caret(p, 9); await keys(p, ' two'); await is(p, 'Bean club two', `${t}: typing on while the error shows`);
    await touchAll(p); await keys(p, ' go'); await sleep(900); await is(p, 'Bean club two go', `${t}: a live refresh leaves it`); await keys(p, '!'); await is(p, 'Bean club two go!', `${t}: and typing goes on after it`);
    await press(p, 'Escape'); await sleep(400); await menu('Rename'); await is(p, 'Coffee subscription', `${t}: cancelled text does not come back`);
    await p.clearRoutes(); await keys(p, 'Bean club'); await press(p, 'Enter');
    await checkSoon(() => p.guest(`return doc.querySelector('${row}').textContent.includes('Bean club') && !doc.querySelector('${D}')`), `${t}: Enter saves what is on screen`);
    await menu('Rename'); await is(p, 'Bean club', `${t}: reopened with the new name`); await press(p, 'Escape'); await sleep(300);

    await menu('Add to folder');
    await btnText(p, 'New folder').catch(() => 0); await sleep(200); await p.click(`${D} .dc-pick-new-field input`);
    await press(p, 'Enter'); await sleep(100); check(await p.guest(`return doc.activeElement.getAttribute('aria-invalid')`) === 'true', `${t}: picker: empty name refused`);
    await keys(p, 'Autumn'); await is(p, 'Autumn', `${t}: picker: typed under the error`); await touchAll(p); await sleep(900); await is(p, 'Autumn', `${t}: picker: live refresh leaves it`); await mid(p, 'Autumn', `${t}: picker`);
    await press(p, 'Enter'); await checkSoon(() => p.guest(`return [...doc.querySelectorAll('${D} .dc-pick-folders-body li')].some(n=>n.textContent.includes('Autumn'))`), `${t}: picker: Enter makes the folder on screen`);
    await sleep(300); await btnText(p, 'New folder').catch(() => 0); await sleep(300); check((await p.guest(`return doc.querySelector('${D} .dc-pick-new-field input')?.value ?? null`)) === '', `${t}: picker: the next New folder starts empty`);
    await p.guest(`doc.querySelector('${D} [aria-label^="Close"]').click(); return true`); await sleep(400);

    await p.click('.dc-filters-btn'); await sleep(400);
    const show = async (o) => { await p.click('.dc-rail-show-select button'); await p.click('.oc-sdk-popup .oc-sdk-option', { text: o }); await sleep(400); };
    await show('New folder…'); await press(p, 'Enter'); await keys(p, 'Autumn'); await press(p, 'Enter'); await sleep(200);
    check(await p.guest('return doc.activeElement.getAttribute("aria-invalid")') === 'true', `${t}: New folder: a taken name is refused`); await is(p, 'Autumn', `${t}: New folder: and stays`);
    await keys(p, ' 2'); await is(p, 'Autumn 2', `${t}: New folder: typed on`); await press(p, 'Enter'); await checkSoon(() => p.guest(`return !doc.querySelector('${D}')`), `${t}: New folder: Enter makes it`);
    await sleep(400); await show('New folder…'); await is(p, '', `${t}: New folder: reopened empty`); await press(p, 'Escape'); await sleep(400);
    await show('Folder · Autumn 2');
    const rn = async () => { await p.click('.dc-rail-show .dc-iconbtn'); await p.click('.dc-popup [role=menuitem]', { text: 'Rename folder' }); await sleep(500); };
    await rn(); await keys(p, 'Autumn'); await press(p, 'Enter'); await sleep(150); await is(p, 'Autumn', `${t}: Rename folder: refused name stays`); await keys(p, ' 3'); await press(p, 'Escape'); await sleep(400);
    await rn(); await is(p, 'Autumn 2', `${t}: Rename folder: cancelled text does not come back`); await keys(p, 'Winter'); await press(p, 'Enter'); await checkSoon(() => p.guest(`return !doc.querySelector('${D}') && doc.body.textContent.includes('Winter')`), `${t}: Rename folder: Enter saves it`);
    await p.close(); }

  { const t = 'settings'; console.log(t);
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label: t }); await listReady(p);
    const open = async () => { await p.click('.dc-library-bar .dc-iconbtn[aria-label="Settings"]'); await p.waitFor('return !!doc.querySelector(".dc-settings .oc-sdk-field input")', 'settings'); await sleep(500); };
    const focus = (cap) => p.guest(`const f=[...doc.querySelectorAll('.dc-settings .oc-sdk-field')].find(n=>n.querySelector('.oc-sdk-field-label')?.textContent===${q(cap)}).querySelector('input'); f.focus(); f.setSelectionRange(f.value.length,f.value.length); return f.value`);
    await open(); const was = await focus('Designs folder');
    for (const [cap, base] of [['Designs folder', was], ['Use a different browser', '']]) {
      await focus(cap); await keys(p, '-abc'); await is(p, `${base}-abc`, `${t}: ${cap}: typed`); await mid(p, `${base}-abc`, `${t}: ${cap}`);
      await touchAll(p); await sleep(800); await is(p, `${base}-abc`, `${t}: ${cap}: live refresh`); }
    // a browser that is refused, then typed on; the folder draft must live through the repaints
    await p.route('PUT /settings', FAIL); await p.guest(`[...doc.querySelectorAll('.dc-settings button')].find(n=>n.textContent.trim()==='Test and save').click(); return true`); await sleep(500);
    check((await focus('Designs folder')) === `${was}-abc`, `${t}: the folder draft survives the browser's error`); await focus('Use a different browser'); await keys(p, 'de'); await is(p, '-abcde', `${t}: browser: typed on, error clears`); check(await p.guest('return doc.activeElement.getAttribute("aria-invalid")') === 'false', `${t}: browser: no error left`);
    await p.clearRoutes(); await p.guest('doc.querySelector(".dc-sheet [aria-label^=Close]").click(); return true'); await sleep(500); await open();
    check((await focus('Designs folder')) === was && (await focus('Use a different browser')) === '', `${t}: closed and reopened: the saved values, no draft`);
    await focus('Designs folder'); await keys(p, '-new'); await press(p, 'Enter'); await sleep(1200); check((await focus('Designs folder')) === `${was}-new`, `${t}: Enter applies the path on screen`);
    await p.close(); }

  { const t = 'note'; console.log(t);
    const p = await openPage({ width: 480, height: 1400, surface: 'block', theme: 'dark', label: t, block: { name: 'SystemAsk', args: { kind: 'interview-1', ticket: 'sb_abcdefghij12', systemId: '', proposalId: '', calls: '' } }, routes: { 'GET /system-builds/:ticket': { status: 200, body: { state: 'waiting', project: null } } } });
    await p.waitFor('return !!doc.querySelector(".dcb-ask-note textarea")', 'note');     await p.guest('doc.querySelector(".dcb-ask-note textarea").focus(); return true');
    await keys(p, 'Keep calm'); await mid(p, 'Keep calm', t); await sleep(3500); await is(p, 'Keep calm', `${t}: polling leaves it`);
    await p.guest('const o = [...doc.querySelectorAll(".dcb-opt-input")].find((n) => n.type === "radio" && !n.checked) ?? [...doc.querySelectorAll(".dcb-opt-input")].find((n) => !n.checked); o.click(); doc.querySelector(".dcb-ask-note textarea").focus(); return true'); await is(p, 'Keep calm', `${t}: an answer leaves it`); await keys(p, 's');
    await is(p, 'Keesp calm', `${t}: and take more keys`);
    await p.guest('[...doc.querySelectorAll("button")].find((n) => n.textContent.trim() === "Go with these").scrollIntoView({ block: "center" }); return true'); await sleep(200); await p.host('window.__host.blockClick = true'); await p.click('.dcb-ask-foot button'); await sleep(1200);
    const sent = JSON.parse(await p.host('JSON.stringify(window.__host.blockAnswers)')); check(sent.length === 1 && q(sent[0]).includes('Keesp calm'), `${t}: the answer carries the note on screen (${q(sent).slice(-120)})`);
    await p.close(); }

  { const t = 'attach'; console.log(t);
    const p = await openPage({ width: 560, height: 760, surface: 'attach', theme: 'dark', label: t, mount: '.dc-attach', query: '&session=ses_coffee' });
    await p.waitFor('return !!doc.querySelector(".at-chosen")', 'chosen'); await sleep(300);
    const change = async () => { await p.click('.at-chosen .oc-sdk-btn', { text: 'Change' }); await sleep(300); };
    await change(); await keys(p, 'zzz'); await is(p, 'zzz', `${t}: typed`); await p.click('.at-none button'); await is(p, '', `${t}: Clear search in the empty list clears the box`);
    await keys(p, 'coff'); await mid(p, 'coff', t); await p.guest('doc.querySelector(".at-list-row").click(); return true'); await sleep(500); await change(); await is(p, '', `${t}: picked, then Change: starts empty`);
    await p.close(); }
};
