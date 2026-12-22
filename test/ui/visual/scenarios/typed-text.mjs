// Text typed into one of the SDK kit's fields has to survive whatever is painted next: an error line, a disabled state, a
// blur. Every field here is typed into KEY BY KEY (`Input.insertText` puts the whole string in at once and hides a field
// that resets itself on each key), then something repaints it and the text is read back.

const DATA = 'window.frames[0].__dcFake.data';
const CHAT = 'ses_coffee';
const FAILED = { status: 500, body: { error: 'internal', message: 'The local service didn’t answer.' } };
const ROUND_ONE = { name: 'SystemAsk', args: { kind: 'interview-1', ticket: 'sb_abcdefghij12', systemId: '', proposalId: '', calls: '' } };

export const run = async ({ PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, sleep }) => {
  const q = (value) => JSON.stringify(value);
  const value = (p, selector) => p.guest(`return doc.querySelector(${q(selector)})?.value ?? null`);
  /** One key press per character, the field focused again before each (headless Chrome drops focus after a key). */
  const keys = async (p, selector, text) => {
    for (const ch of text) await p.key(ch, { focus: selector });
  };
  /** Give the kit field with this caption a mark to select it by (the kit gives its inputs no id). */
  const mark = (p, scope, caption, name) =>
    p.guest(`const field = [...doc.querySelectorAll(${q(`${scope} .oc-sdk-field`)})].find((n) => n.querySelector('.oc-sdk-field-label')?.textContent === ${q(caption)});
      field.querySelector('input, textarea').setAttribute('data-typed', ${q(name)}); return true`);
  const clickText = (p, selector, text) =>
    p.guest(`[...doc.querySelectorAll(${q(selector)})].find((n) => n.textContent.trim().startsWith(${q(text)})).click(); return true`);
  const keeps = async (p, selector, text, message) => {
    const now = await value(p, selector);
    check(now === text, `${message} (${q(now)})`);
  };

  // ------------------------------------------------------------ New data page: the question the agent reads
  {
    const tag = 'page-1400-dark-typed-question';
    console.log(tag);
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label: tag, query: '&ship=data', storage: { 'library-view:page': 'tiles' } });
    await p.host(`${DATA}.seed(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"store-performance\\"]")', 'the data pages');
    await p.click('.dc-make-tile[data-type="data"]');
    await p.waitFor('return !!doc.querySelector(".dc-data-new-sheet .dc-data-question textarea")', 'the New data page sheet');
    await sleep(300);
    const box = '.dc-data-new-sheet .dc-data-question textarea';
    const question = 'Which regions grew?';
    await keys(p, box, question);
    await keeps(p, box, question, `${tag}: the question box keeps every key`);
    await p.shot(`${tag}-1-typed`);
    await p.guest(`const input = doc.querySelector('.dc-data-new-sheet input[type=file]'); const dt = new win.DataTransfer();
      dt.items.add(new win.File(['date,region,units\\n2026-11-01,EU,3\\n2026-11-02,UK,5\\n'], 'sales.csv', { type: 'text/csv' }));
      input.files = dt.files; input.dispatchEvent(new win.Event('change', { bubbles: true })); return true`);
    await p.waitFor('return doc.querySelector(".dc-data-import")?.dataset.state === "ready"', 'the preview');
    await keeps(p, box, question, `${tag}: and still has it once the preview is in`);
    await p.click('.dc-data-new-sheet .dc-sheet-foot button', { text: 'Start' });
    await p.waitFor('return !!doc.querySelector(".dc-data-view[data-slug=sales]")', 'the new data page', 15000);
    const brief = (await p.host(`${DATA}.log()`)).creates.at(-1)?.brief;
    check(brief === question, `${tag}: the whole question reaches the agent (${q(brief)})`);
    await p.close();
  }

  // ------------------------------------------------------------ Settings: both path fields, typed into after an error
  {
    const tag = 'page-1400-light-typed-settings';
    console.log(tag);
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'light', label: tag });
    await listReady(p);
    await p.click('.dc-library-bar .dc-iconbtn[aria-label="Settings"]');
    await p.waitFor('return !!doc.querySelector(".dc-settings .oc-sdk-field")', 'Settings');
    await sleep(300);
    const chrome = '[data-typed="chrome"]';
    await clickText(p, '.dc-settings button', 'Test and save');
    await p.waitFor('return doc.querySelector(".dc-settings").textContent.includes("Enter the path of a browser to test.")', 'the browser field’s error');
    await mark(p, '.dc-settings', 'Use a different browser', 'chrome');
    await keys(p, chrome, '/opt/chromium');
    await keeps(p, chrome, '/opt/chromium', `${tag}: the browser path keeps every key after an error`);

    const folder = '[data-typed="folder"]';
    await p.route('PUT /settings', FAILED);
    await mark(p, '.dc-settings', 'Designs folder', 'folder');
    await p.type(folder, '/home/me/Elsewhere');
    await clickText(p, '.dc-settings button', 'Apply folder');
    await p.waitFor('return doc.querySelector(".dc-settings").textContent.includes("didn’t answer")', 'the folder field’s error');
    await mark(p, '.dc-settings', 'Designs folder', 'folder');
    await p.guest(`const i = doc.querySelector(${q(folder)}); i.focus(); i.setSelectionRange(i.value.length, i.value.length); return true`);
    await keys(p, folder, '-two');
    await keeps(p, folder, '/home/me/Elsewhere-two', `${tag}: the designs folder keeps every key after a refused path`);
    await p.shot(`${tag}-1-after-error`);
    await p.close();
  }

  // ------------------------------------------------------------ rail: rename a design, New folder, Rename folder, the picker
  {
    const tag = 'rail-360-dark-typed-dialogs';
    console.log(tag);
    const p = await openPage({ width: 360, height: 780, surface: 'panel', theme: 'dark', label: tag });
    await listReady(p);
    await thumbsReady(p);
    const rowMenu = async (item) => {
      await p.click('.dc-row[data-slug="coffee-subscription"] .dc-iconbtn');
      await p.click('.dc-popup [role="menuitem"]', { text: item });
      await p.waitFor('return !!doc.querySelector(".dc-sheet[data-variant=dialog] input, .dc-sheet[data-variant=dialog] .dc-pick")', `the ${item} dialog`);
      await sleep(250);
    };
    const DIALOG = '.dc-sheet[data-variant="dialog"]:not([data-dc-ghost])';
    const input = `${DIALOG} input`;
    const cancel = async () => {
      await clickText(p, `${DIALOG} button`, 'Cancel');
      await p.waitFor(`return !doc.querySelector(${q(DIALOG)})`, 'the dialog to close');
    };
    const failed = () => p.waitFor(`return doc.querySelector(${q(DIALOG)}).textContent.includes("didn’t answer")`, 'the refusal');

    // Rename design: a save that fails keeps what was typed.
    await rowMenu('Rename');
    await p.guest(`doc.querySelector(${q(input)}).select(); return true`);
    await keys(p, input, 'Morning beans');
    await keeps(p, input, 'Morning beans', `${tag}: Rename design takes every key`);
    await p.route('PATCH /designs/:slug', FAILED);
    await clickText(p, `${DIALOG} button`, 'Save name');
    await failed();
    await keeps(p, input, 'Morning beans', `${tag}: and keeps the name when the save fails`);
    await p.clearRoutes();
    await cancel();

    // Add to folder: the inline New folder field, through a blur and a failed create.
    await rowMenu('Add to folder');
    await p.guest(`const b = [...doc.querySelectorAll(${q(`${DIALOG} button`)})].find((n) => n.textContent.trim().startsWith('New folder')); if (b) b.click(); return true`);
    const pickName = `${DIALOG} .dc-pick-new-field input`;
    await p.waitFor(`return !!doc.querySelector(${q(pickName)})`, 'the inline folder name');
    await keys(p, pickName, 'Autumn');
    await p.guest(`doc.querySelector(${q(pickName)}).blur(); return true`);
    await keeps(p, pickName, 'Autumn', `${tag}: the picker's folder name survives leaving the field`);
    await p.route('POST /folders', FAILED);
    await clickText(p, `${DIALOG} button`, 'Create and add');
    await failed();
    await keeps(p, pickName, 'Autumn', `${tag}: and a create that fails`);
    await p.shot(`${tag}-1-picker-folder`);
    await p.clearRoutes();
    await p.key('Escape');
    await p.waitFor(`return !doc.querySelector(${q(DIALOG)})`, 'the picker to close');

    // New folder dialog, then Rename folder on the folder it makes.
    await p.click('.dc-filters-btn');
    await p.waitFor('return doc.querySelector(".dc-rail-filter-area")?.hidden === false', 'the Filters area');
    await sleep(300);
    const show = async (option) => {
      await p.click('.dc-rail-show-select button');
      await p.click('.oc-sdk-popup .oc-sdk-option', { text: option });
    };
    await show('New folder…');
    await p.waitFor(`return !!doc.querySelector(${q(input)})`, 'the New folder dialog');
    await sleep(250);
    await keys(p, input, 'Launch week');
    await p.route('POST /folders', FAILED);
    await clickText(p, `${DIALOG} button`, 'Create folder');
    await failed();
    await keeps(p, input, 'Launch week', `${tag}: New folder keeps the name when creating fails`);
    await p.clearRoutes();
    await clickText(p, `${DIALOG} button`, 'Create folder');
    await p.waitFor(`return !doc.querySelector(${q(DIALOG)})`, 'the folder to be made');
    await show('Folder · Launch week');
    await p.click('.dc-rail-show .dc-iconbtn');
    await p.click('.dc-popup [role="menuitem"]', { text: 'Rename folder' });
    await p.waitFor(`return !!doc.querySelector(${q(input)})`, 'the Rename folder dialog');
    await sleep(250);
    await p.guest(`doc.querySelector(${q(input)}).select(); return true`);
    await keys(p, input, 'Launch month');
    await p.route('PATCH /folders/:folderId', FAILED);
    await clickText(p, `${DIALOG} button`, 'Save name');
    await failed();
    await keeps(p, input, 'Launch month', `${tag}: Rename folder keeps the name when the save fails`);
    await p.clearRoutes();
    await cancel();

    // New canvas: the folder search has a Clear button, and Escape clears it before it closes the dialog.
    await p.click('.dc-rail-head .oc-sdk-btn', { text: 'New' });
    await p.click('.dc-popup [role="menuitem"]', { text: 'Canvas' });
    const search = `${DIALOG} .dc-pick-search input`;
    await p.waitFor(`return !!doc.querySelector(${q(search)})`, 'the folder search');
    await sleep(300);
    const clearShown = () => p.guest(`return doc.querySelector(${q(`${DIALOG} .dc-pick-search .oc-sdk-search`)}).dataset.active === 'true'`);
    await keys(p, search, 'lau');
    check(await clearShown(), `${tag}: the folder search offers Clear once there is text`);
    await p.key('Escape', { focus: search });
    await keeps(p, search, '', `${tag}: Escape clears the folder search`);
    check(await p.guest(`return !!doc.querySelector(${q(DIALOG)})`), `${tag}: and leaves the dialog open`);
    await p.close();
  }

  // ------------------------------------------------------------ the design system interview: the note
  for (const size of [{ width: 480, height: 700 }, { ...PHONE }]) {
    const tag = `block-${size.width}-dark-typed-note`;
    console.log(tag);
    const p = await openPage({ ...size, surface: 'block', theme: 'dark', label: tag, block: ROUND_ONE, routes: { 'GET /system-builds/:ticket': { status: 200, body: { state: 'waiting', project: null } } } });
    await p.waitFor('return !!doc.querySelector(".dcb-ask-note textarea")', 'the form');
    const note = '.dcb-ask-note textarea';
    await keys(p, note, 'Keep it calm');
    await p.guest('const option = [...doc.querySelectorAll(".dcb-opt-input")].find((n) => !n.checked); option.click(); return true');
    await sleep(150);
    await keeps(p, note, 'Keep it calm', `${tag}: the note survives picking an answer`);
    await p.shot(`${tag}-1`);
    await p.close();
  }

  // ------------------------------------------------------------ the attach window: searching for a design
  {
    const tag = 'attach-560-dark-typed-search';
    console.log(tag);
    const p = await openPage({ width: 560, height: 760, surface: 'attach', theme: 'dark', label: tag, mount: '.dc-attach', query: `&session=${CHAT}` });
    await p.waitFor('return !!doc.querySelector(".at-chosen")', 'the chosen design');
    await sleep(300);
    await p.click('.at-chosen .oc-sdk-btn', { text: 'Change' });
    await p.waitFor('return !!doc.querySelector(".oc-sdk-search input")', 'the search');
    const search = '.oc-sdk-search input';
    const rows = () => p.guest('return doc.querySelectorAll(".at-list-row").length');
    const all = await rows();
    await keys(p, search, 'coff');
    await keeps(p, search, 'coff', `${tag}: the search takes every key`);
    check((await rows()) < all, `${tag}: and narrows the list (${await rows()} of ${all})`);
    check(await p.guest('return doc.querySelector(".oc-sdk-search").dataset.active === "true"'), `${tag}: and offers Clear`);
    await p.click('.oc-sdk-search-clear');
    await keeps(p, search, '', `${tag}: Clear empties it`);
    await checkSoon(async () => (await rows()) === all, `${tag}: and the whole list is back`);
    await keys(p, search, 'coff');
    await p.key('Escape', { focus: search });
    await keeps(p, search, '', `${tag}: Escape empties it`);
    check(await p.guest('return !!doc.querySelector(".at-list")'), `${tag}: and the picker stays`);
    await p.key('Escape', { focus: search });
    await checkSoon(() => p.guest('return !!doc.querySelector(".at-chosen") && !doc.querySelector(".at-list")'), `${tag}: a second Escape folds the picker`);
    await p.close();
  }
};
