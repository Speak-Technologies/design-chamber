// Visual scenario for the attach dialog (documentation/specs/phase-3-technical.md AD-16, WP-G): the + menu's window,
// as a desktop dialog (560 px) and full screen on a phone (390 px, coarse pointer), dark and light.
//
//   the add flow: this chat's design already chosen, files dropped (some refused with their reason), a note, Add, the
//   chip handed to the host and the window closing · a partial result · a design to pick when this chat has none, by
//   keyboard · a design with no references room · more files than room · no designs yet · a failed read with Try again
//   · loading · the service going away half way and Add trying again · Stop adding
//   a click on a chip: references (and Add more, Open the design), a design (handed to the rail), a window with no rail
//   keys: Esc, the Tab trap
//
// The file input cannot be filled from outside the page, so files arrive the way a drop delivers them: a `drop` event
// carrying a DataTransfer of File objects, which is the same code path (`takeFiles`) the picker uses.

const CONFIGS = [
  { tag: 'dialog-560-dark', width: 560, height: 760, theme: 'dark' },
  { tag: 'dialog-560-light', width: 560, height: 760, theme: 'light' },
  { tag: 'phone-390-dark', phone: true, theme: 'dark' },
  { tag: 'phone-390-light', phone: true, theme: 'light' },
];

const CHAT = 'ses_coffee';
const MB = 1024 * 1024;

const fileCode = ([name, size, type]) => `new win.File([new win.Uint8Array(${size})], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} })`;
const dropFiles = (p, specs) =>
  p.guest(`const dt = new win.DataTransfer(); ${specs.map((spec) => `dt.items.add(${fileCode(spec)});`).join(' ')}
    doc.dispatchEvent(new win.DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true }));
    doc.dispatchEvent(new win.DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    return true`);
const pasteImage = (p, name, type) =>
  p.guest(`const dt = new win.DataTransfer(); dt.items.add(${fileCode([name, 400, type])}); doc.dispatchEvent(new win.ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return true`);

const LOGO = ['logo.png', 4_000, 'image/png'];
const BRIEF = ['brief.pdf', 80_000, 'application/pdf'];
const DECK = ['launch-deck.pptx', 120_000, 'application/vnd.ms-powerpoint'];
const HUGE = ['hero-photo.png', 11 * MB, 'image/png'];
const MOVIE = ['demo.mov', 5_000, 'video/quicktime'];

const attached = async (p) => JSON.parse(await p.host('JSON.stringify(window.__host.attached)'));
const closed = (p) => p.host('window.__host.closed');
const fileRows = (p) => p.guest('return [...doc.querySelectorAll(".at-file")].map((n) => ({ name: n.querySelector(".at-file-name").textContent, state: n.dataset.state, meta: n.querySelector(".at-file-meta").textContent }))');
const addLabel = (p) => p.guest('const b = [...doc.querySelectorAll(".at-foot .oc-sdk-btn")].find((n) => n.dataset.emphasis === "primary"); return b ? { label: b.textContent.trim(), disabled: b.disabled } : null');
const hintText = (p) => p.guest('return doc.querySelector(".at-hint")?.textContent ?? null');
const noOverflow = (p) => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
const chooseTitle = (p) => p.guest('return doc.querySelector(".at-chosen .at-name")?.textContent ?? null');
// Add stays off while the design's references are still being counted, so a click waits for it to come on.
const clickAdd = async (p) => {
  await p.waitFor('const b = doc.querySelector(".at-foot .oc-sdk-btn[data-emphasis=primary]"); return !!b && !b.disabled', 'Add to be on');
  await p.click('.at-foot .oc-sdk-btn[data-emphasis="primary"]');
};
const themeBackground = (p) => p.guest('return getComputedStyle(doc.body).backgroundColor');

export const run = async ({ PHONE, openPage, check, checkSoon }) => {
  for (const config of CONFIGS) {
    const size = config.phone ? PHONE : { width: config.width, height: config.height };
    const open = (extra = {}) => openPage({ ...size, surface: 'attach', theme: config.theme, mount: '.dc-attach', ...extra });
    const tag = (name) => `attach-${config.tag}-${name}`;
    const label = (name) => `${config.tag}: ${name}`;

    // ------------------------------------------------------------ the add flow, this chat's design chosen
    {
      const p = await open({ label: tag('add'), query: `&session=${CHAT}` });
      console.log(tag('add'));
      await p.waitFor('return !!doc.querySelector(".at-chosen")', 'the chosen design');
      await p.settle(300);
      check((await chooseTitle(p)) === 'Coffee subscription', label('this chat’s design is already chosen'));
      check(await p.guest('return !!doc.querySelector(".at-chosen .at-here")'), label('it says it is from this chat'));
      check((await addLabel(p))?.disabled === true && /Choose or drop a file/.test(await hintText(p)), label('Add is off and says what is missing'));
      check(await noOverflow(p), label('no horizontal overflow'));
      check((await themeBackground(p)) === (config.theme === 'dark' ? 'rgb(18, 15, 14)' : 'rgb(253, 252, 250)'), label('the host theme paints the dialog'));
      await p.shot(tag('1-start'));

      await dropFiles(p, [LOGO, BRIEF, DECK, HUGE, MOVIE]);
      await p.waitFor('return doc.querySelectorAll(".at-file").length === 5', 'five rows');
      const rows = await fileRows(p);
      check(rows.filter((row) => row.state === 'refused').length === 3, label('three files are refused with their reason, before anything is sent'));
      check(rows.find((row) => row.name === 'launch-deck.pptx')?.meta.includes('Save the deck as PDF first, then add it.'), label('a deck says to save it as PDF first'));
      check(rows.find((row) => row.name === 'hero-photo.png')?.meta.includes('Pictures can be up to 10 MB.'), label('a picture over 10 MB says so'));
      check(rows.find((row) => row.name === 'demo.mov')?.meta.includes('Not a picture, PDF or text file'), label('another type says what is taken'));
      check(rows.filter((row) => row.state === 'refused').every((row) => !row.meta.includes(row.name)), label('a refusal does not say the file name again, it is right above'));
      check((await addLabel(p))?.label === 'Add 2 files' && (await addLabel(p))?.disabled === false, label('Add counts the two files that can go'));
      check(await p.guest('return [...doc.querySelectorAll(".at-file-meta .dc-icon")].length >= 3'), label('a refusal has an icon as well as colour'));

      await pasteImage(p, 'image.png', 'image/png');
      await checkSoon(async () => (await fileRows(p)).some((row) => /^pasted-\d{8}-\d{6}\.png$/.test(row.name)), label('a pasted picture joins the list with a dated name'));
      await p.guest('doc.querySelector(".at-file .at-icon-btn")?.focus(); return true');
      await p.type('.at-note', 'Match the header on the first one');
      await p.settle(250);
      check(await noOverflow(p), label('no horizontal overflow with files listed'));
      await p.shot(tag('2-files'));

      // Remove a refused row.
      await p.click('.at-file[data-state="refused"] .at-icon-btn');
      await checkSoon(async () => (await fileRows(p)).length === 5, label('Remove takes a file out of the list'));

      await clickAdd(p);
      await p.waitFor('return !!doc.querySelector(".at-result")', 'the result (some files were refused)');
      await p.settle(300);
      const chips = await attached(p);
      check(chips.length === 1, label('one chip goes to the composer'));
      const chip = chips[0];
      check(chip?.providerId === 'design-chamber' && /^refs:coffee-subscription:\d+$/.test(chip.id), label('the chip is ours and unique to this add'));
      check(chip?.title === 'Reference for Coffee subscription: 3 files', label(`the chip is titled with the count (${chip?.title})`));
      check(chip?.data?.role === 'references' && chip.data.slug === 'coffee-subscription' && chip.data.names.length === 3, label('its data names the design, the role and the files'));
      check(/references\/logo\.png, note: "Match the header on the first one"/.test(chip?.text ?? '') && /Read them before your next change\./.test(chip?.text ?? ''), label('its text lists each path with the note, and says to read them'));
      check(!/\u2014/.test(chip?.text ?? ''), label('the chip text has no em dash'));
      check((await closed(p)) === 0, label('some files were refused, so the window stays to say so'));
      check(await p.guest('return doc.querySelectorAll(".at-result .at-reflist")[1]?.textContent.includes("Pictures can be up to 10 MB.")'), label('the result lists what was not added and why'));
      check(await noOverflow(p), label('no horizontal overflow in the result'));
      await p.shot(tag('3-partial-result'));
      await p.click('.at-foot .oc-sdk-btn', { text: 'Done' });
      await checkSoon(async () => (await closed(p)) === 1, label('Done closes the window'));
      await p.close();
    }

    // ------------------------------------------------------------ everything goes in: the window closes by itself
    {
      const p = await open({ label: tag('all-in'), query: `&session=${CHAT}` });
      console.log(tag('all-in'));
      await p.waitFor('return !!doc.querySelector(".at-chosen")', 'the chosen design');
      await dropFiles(p, [LOGO, BRIEF]);
      await p.waitFor('return doc.querySelectorAll(".at-file").length === 2', 'two rows');
      await clickAdd(p);
      await checkSoon(async () => (await closed(p)) === 1 && (await attached(p)).length === 1, label('every file in: one chip, and the window closes itself'));
      check((await p.host('window.__host.toasts.map((t) => t.message)')).some((m) => m === 'Added 2 files to Coffee subscription.'), label('a toast says what happened'));
      check(await p.guest('return win.__dcFake.references.names("coffee-subscription").join(",")') === 'logo.png,brief.pdf', label('the files are in the design’s references folder'));
      check(await p.guest('return win.__dcFake.references.notes().length === 2'), label('the notes reached the service (empty here)'));
      await p.close();
    }

    // ------------------------------------------------------------ no design for this chat: pick one, by keyboard
    {
      const p = await open({ label: tag('pick'), query: '&session=none' });
      console.log(tag('pick'));
      await p.waitFor('return !!doc.querySelector(".at-list .at-list-row")', 'the design list');
      await p.settle(300);
      check(await p.guest('return doc.querySelectorAll(".at-list-row").length >= 5'), label('the picker lists the designs, newest first'));
      check((await addLabel(p))?.disabled === true && (await hintText(p)) === 'Choose a design first.', label('Add is off and says to choose a design'));
      check(await p.guest('return doc.querySelector(".at-files") === null || doc.querySelector(".at-files").hidden'), label('no file list yet'));
      await p.shot(tag('4-pick'));
      await p.type('.oc-sdk-search input', 'pricing');
      await checkSoon(async () => (await p.guest('return [...doc.querySelectorAll(".at-list-row .at-name")].map((n) => n.textContent)')).every((t) => /pricing/i.test(t)), label('searching narrows the list'));
      await p.key('ArrowDown', { focus: '.oc-sdk-search input' });
      await checkSoon(() => p.guest('return doc.activeElement?.classList.contains("at-list-row")'), label('Down arrow moves from the search into the list'));
      // A row is a native button, so Enter activates it in a real browser; a synthesized keydown does not, so the click stands in.
      await p.guest('doc.activeElement.click(); return true');
      await checkSoon(async () => (await chooseTitle(p)) !== null, label('choosing a row folds the list away'));
      check(await p.guest('return doc.activeElement?.dataset.role === "choose"'), label('focus moves on to Choose files'));
      await p.shot(tag('5-picked'));
      await p.click('.at-chosen .oc-sdk-btn', { text: 'Change' });
      await p.waitFor('return !!doc.querySelector(".at-list")', 'the picker again');
      await p.key('Escape');
      await checkSoon(async () => (await chooseTitle(p)) !== null, label('Esc folds the picker back to the chosen design instead of closing'));
      check((await closed(p)) === 0, label('and the window stays open'));
      await p.close();
    }

    // ------------------------------------------------------------ a design with 50 references already
    {
      const p = await open({ label: tag('limit'), query: `&session=${CHAT}` });
      console.log(tag('limit'));
      await p.waitFor('return !!doc.querySelector(".at-chosen")', 'the chosen design');
      await p.guest(`win.__dcFake.references.seed("coffee-subscription", Array.from({ length: 50 }, (_, i) => ["ref-" + i + ".png", 1000])); return true`);
      await p.click('.at-chosen .oc-sdk-btn', { text: 'Change' });
      await p.click('.at-list-row[data-slug="coffee-subscription"]');
      await p.waitFor('return /50 of 50 references used/.test(doc.querySelector(".at-chosen")?.textContent ?? "")', 'the count');
      await dropFiles(p, [LOGO]);
      await p.waitFor('return doc.querySelectorAll(".at-file").length === 1', 'a row');
      check((await addLabel(p))?.disabled === true && /already has 50 references/.test(await hintText(p)), label('a full folder keeps Add off and says why'));
      await p.shot(tag('6-full'));
      await p.guest('win.__dcFake.references.seed("coffee-subscription", Array.from({ length: 48 }, (_, i) => ["ref-" + i + ".png", 1000])); return true');
      await p.click('.at-chosen .oc-sdk-btn', { text: 'Change' });
      await p.click('.at-list-row[data-slug="coffee-subscription"]');
      await p.waitFor('return /48 of 50 references used/.test(doc.querySelector(".at-chosen")?.textContent ?? "")', 'the count');
      await dropFiles(p, [['b.png', 400, 'image/png'], ['c.png', 400, 'image/png'], ['d.png', 400, 'image/png']]);
      await p.waitFor('return doc.querySelectorAll(".at-file").length === 4', 'four rows');
      const rows = await fileRows(p);
      check(rows.filter((row) => row.state === 'refused').length === 2 && (await addLabel(p))?.label === 'Add 2 files', label('past the room, the first two go and the rest say the design holds 50'));
      await p.shot(tag('7-over-room'));
      await p.close();
    }

    // ------------------------------------------------------------ no designs, a failed read, loading
    {
      const p = await open({ label: tag('empty'), query: '&session=none', routes: { 'GET /designs': { status: 200, body: { root: 'C:\\Designs', designs: [], loose: { files: [], total: 0 }, projectFolders: [] } } } });
      console.log(tag('empty'));
      await p.waitFor('return !!doc.querySelector(".at-empty")', 'the empty state');
      await p.settle(250);
      check(/No designs to add to yet/.test(await p.guest('return doc.querySelector(".at-empty").textContent')) && /\/design or \/page/.test(await p.guest('return doc.querySelector(".at-empty").textContent')), label('no designs says what to do next'));
      check(await p.guest('return [...doc.querySelectorAll(".at-foot .oc-sdk-btn")].filter((n) => n.getClientRects().length > 0).map((n) => n.textContent.trim()).join("|")') === 'Close', label('only Close is offered'));
      await p.shot(tag('8-no-designs'));
      await p.close();
    }
    {
      const p = await open({ label: tag('error'), query: '&session=none', routes: { 'GET /designs': { status: 500, body: { error: 'internal', message: 'The local service didn’t answer.' } } } });
      console.log(tag('error'));
      await p.waitFor('return !!doc.querySelector(".at-section .oc-sdk-banner")', 'the error banner');
      await p.settle(250);
      check(/couldn’t read your designs/i.test(await p.guest('return doc.querySelector(".oc-sdk-banner").textContent')), label('a failed read says what happened'));
      await p.shot(tag('9-read-failed'));
      await p.clearRoutes();
      await p.click('.oc-sdk-banner .oc-sdk-btn', { text: 'Try again' });
      await p.waitFor('return !!doc.querySelector(".at-list .at-list-row")', 'the list after Try again');
      check(true, label('Try again reads the designs'));
      await p.close();
    }
    {
      const p = await open({ label: tag('loading'), query: '&session=none', mount: '.dc-attach', routes: { 'GET /designs': { status: 200, body: { root: 'C:\\Designs', designs: [], loose: { files: [], total: 0 }, projectFolders: [] }, delayMs: 120000 } } });
      console.log(tag('loading'));
      await p.waitFor('return !!doc.querySelector(".at-skel")', 'the skeleton');
      await p.settle(200);
      check(await p.guest('return doc.querySelector(".at-skel").getAttribute("aria-label") === "Reading your designs"'), label('loading is a skeleton of the list, named for a screen reader'));
      await p.shot(tag('10-loading'));
      await p.close();
    }

    // ------------------------------------------------------------ the service goes away half way; Add tries again
    {
      const p = await open({ label: tag('down'), query: `&session=${CHAT}` });
      console.log(tag('down'));
      await p.waitFor('return !!doc.querySelector(".at-chosen")', 'the chosen design');
      await dropFiles(p, [LOGO, BRIEF]);
      await p.waitFor('return doc.querySelectorAll(".at-file").length === 2', 'two rows');
      await p.route('POST /uploads', { throws: 'down' });
      await clickAdd(p);
      await checkSoon(async () => (await fileRows(p)).every((row) => row.state === 'failed'), label('a service that does not answer fails the files, in the list'));
      check((await closed(p)) === 0 && (await attached(p)).length === 0, label('nothing is attached and the window stays'));
      check((await fileRows(p))[0]?.meta.includes('Add tries it again.'), label('each failed file says Add tries it again'));
      check((await addLabel(p))?.disabled === false, label('Add is on again, with the files kept'));
      await p.shot(tag('11-service-down'));
      await p.clearRoutes();
      await clickAdd(p);
      await checkSoon(async () => (await closed(p)) === 1 && (await attached(p)).length === 1, label('Add again: both go in, one chip, the window closes'));
      await p.close();
    }

    // ------------------------------------------------------------ Stop adding
    {
      const p = await open({ label: tag('stop'), query: `&session=${CHAT}` });
      console.log(tag('stop'));
      await p.waitFor('return !!doc.querySelector(".at-chosen")', 'the chosen design');
      await dropFiles(p, [LOGO, BRIEF, ['notes.md', 900, 'text/markdown']]);
      await p.waitFor('return doc.querySelectorAll(".at-file").length === 3', 'three rows');
      await p.route('PUT /uploads/:id/:index', { delayMs: 1500 });
      await clickAdd(p);
      await p.waitFor('return /Adding 1 of 3/.test(doc.querySelector(".at-foot .oc-sdk-btn[data-emphasis=primary]")?.textContent ?? "")', 'the progress label');
      check(await p.guest('return doc.querySelector(".at-foot .oc-sdk-btn[data-emphasis=primary]").getAttribute("aria-busy") === "true"'), label('Add shows it is busy'));
      check((await p.guest('return [...doc.querySelectorAll(".at-foot .oc-sdk-btn")].map((n) => n.textContent.trim())')).includes('Stop adding'), label('Cancel becomes Stop adding'));
      await p.shot(tag('12-adding'));
      await p.click('.at-foot .oc-sdk-btn', { text: 'Stop adding' });
      await p.clearRoutes();
      await p.waitFor('return !!doc.querySelector(".at-result")', 'the result after stopping');
      check((await attached(p)).length === 1 && (await attached(p))[0].data.names.length === 1, label('what went in is on a chip; the rest was not tried'));
      check(await p.guest('return doc.querySelectorAll(".at-result .at-reflist")[1]?.textContent.includes("You stopped before this one.")'), label('the result says which files were not tried'));
      await p.click('.at-foot .oc-sdk-btn', { text: 'Add more files' });
      await p.waitFor('return doc.querySelectorAll(".at-file").length === 2', 'the two files that were not tried are back in the list');
      check(true, label('Add more files brings the untried ones back'));
      await p.close();
    }

    // ------------------------------------------------------------ the chip failed to attach
    {
      const p = await open({ label: tag('chip-fails'), query: `&session=${CHAT}` });
      console.log(tag('chip-fails'));
      await p.waitFor('return !!doc.querySelector(".at-chosen")', 'the chosen design');
      await p.host('window.__host.failAttach = "The composer is not available."');
      await dropFiles(p, [LOGO]);
      await p.waitFor('return doc.querySelectorAll(".at-file").length === 1', 'a row');
      await clickAdd(p);
      await p.waitFor('return !!doc.querySelector(".at-result .oc-sdk-banner")', 'the chip warning');
      check(/files are in, but the chip isn’t on your message/.test(await p.guest('return doc.querySelector(".at-result .oc-sdk-banner").textContent')), label('the files are in but the chip failed: it says so'));
      await p.shot(tag('13-chip-failed'));
      await p.host('window.__host.failAttach = null');
      await p.click('.at-result .oc-sdk-btn', { text: 'Put the chip on my message' });
      await checkSoon(async () => (await closed(p)) === 1, label('Put the chip on my message retries and closes'));
      await p.close();
    }

    // ------------------------------------------------------------ a click on one of our chips
    const refsChip = { providerId: 'design-chamber', id: 'refs:coffee-subscription:1', title: 'Reference for Coffee subscription: 2 files', url: 'https://design-chamber.invalid/coffee-subscription', data: { slug: 'coffee-subscription', role: 'references', names: ['logo.png', 'brief.pdf'] } };
    const refsQuery = `&session=${CHAT}&item=${encodeURIComponent(JSON.stringify(refsChip))}`;
    const view = (name, bytes, type, note = '') => ({ name, path: `references/${name}`, bytes, type, note, source: null, added: '2026-12-19T10:00:00.000Z' });
    const FOLDER = { references: [view('logo.png', 4000, 'png', 'Match the header on this one'), view('brief.pdf', 80000, 'pdf'), view('old-mock.png', 20000, 'png', 'The version we are replacing')], more: 0, totalBytes: 104000, folder: 'C:\\Users\\you\\Documents\\Designs\\coffee-subscription\\references' };
    {
      const p = await open({ label: tag('chip-refs'), query: refsQuery, routes: { 'GET /designs/:slug/references': { status: 200, body: FOLDER } } });
      console.log(tag('chip-refs'));
      await p.waitFor('return !!doc.querySelector(".at-reflist")', 'the references list');
      await p.settle(300);
      const heading = await p.guest('return doc.querySelector(".at-title").textContent');
      check(heading === 'References for Coffee subscription', label(`a references chip shows that design's references (${heading})`));
      const labels = await p.guest('return [...doc.querySelectorAll(".at-body .at-label")].map((n) => n.textContent)');
      check(labels.join('|') === 'From this chip|Also in this design', label('the files from the chip come first, the others are named as the rest'));
      check(await p.guest('return doc.querySelector(".at-ref-note")?.textContent === "Match the header on this one"'), label('each file shows its note'));
      check((await closed(p)) === 0 && (await attached(p)).length === 0, label('opening a references chip adds nothing and does not close'));
      check(await noOverflow(p), label('no horizontal overflow in the references view'));
      await p.shot(tag('14-chip-references'));
      await p.click('.at-foot .oc-sdk-btn', { text: 'Add more files' });
      await p.waitFor('return !!doc.querySelector(".at-chosen")', 'the add flow, from Add more files');
      check((await chooseTitle(p)) === 'Coffee subscription', label('Add more files opens the add flow on the same design'));
      await p.close();
    }
    {
      const p = await open({ label: tag('chip-refs-down'), query: refsQuery, routes: { 'GET /designs/:slug/references': { status: 500, body: { error: 'internal', message: 'The local service didn’t answer.' } } } });
      console.log(tag('chip-refs-down'));
      await p.waitFor('return !!doc.querySelector(".at-body .oc-sdk-banner")', 'the read failure');
      await p.settle(300);
      check(await p.guest('return /logo\\.png/.test(doc.querySelector(".at-body").textContent) && /Notes and sizes can’t be read/.test(doc.querySelector(".at-body").textContent)'), label('a folder that can’t be read falls back to the chip’s own names, and says so'));
      await p.shot(tag('14b-chip-references-failed'));
      await p.close();
    }
    {
      const p = await open({ label: tag('chip-refs-gone'), query: `&session=${CHAT}&item=${encodeURIComponent(JSON.stringify({ ...refsChip, data: { ...refsChip.data, slug: 'deleted-design' } }))}` });
      console.log(tag('chip-refs-gone'));
      await p.waitFor('return !!doc.querySelector(".at-body .oc-sdk-banner")', 'the gone notice');
      check(await p.guest('return /no longer in your Designs folder/.test(doc.querySelector(".oc-sdk-banner").textContent) && [...doc.querySelectorAll(".at-foot .oc-sdk-btn")].filter((n) => n.disabled).length === 2'), label('a design that has gone says so and turns off Add more and Open'));
      await p.close();
    }
    const designChip = { providerId: 'design-chamber', id: 'design:coffee-subscription', title: 'Coffee subscription', url: '', data: { slug: 'coffee-subscription', kind: 'canvas' } };
    {
      // A design chip is handed to the rail before anything is drawn, so only the empty root is there to wait for.
      const p = await open({ mount: '#root', label: tag('chip-design'), query: `&item=${encodeURIComponent(JSON.stringify(designChip))}` });
      console.log(tag('chip-design'));
      await checkSoon(async () => (await closed(p)) === 1, label('a design chip is handed to the rail and the dialog closes'));
      check((await p.host('window.__host.surfacesOpened')).includes('plugin:design-chamber'), label('the rail is the surface that opened'));
      await p.close();
    }
    {
      const p = await open({ label: tag('chip-no-rail'), query: `&item=${encodeURIComponent(JSON.stringify(designChip))}&openSurfaceFails=NO_DIRECTORY` });
      console.log(tag('chip-no-rail'));
      await p.waitFor('return /Open the Designs panel/.test(doc.querySelector(".at-lede")?.textContent ?? "")', 'the notice');
      await p.settle(300);
      check(/Open the Designs panel to see this design\./.test(await p.guest('return doc.querySelector(".at-lede").textContent')), label('a window with no rail says to open the Designs panel'));
      check((await closed(p)) === 0, label('and does not close itself'));
      await p.shot(tag('15-no-rail'));
      await p.close();
    }

    // ------------------------------------------------------------ keys
    {
      const p = await open({ label: tag('keys'), query: `&session=${CHAT}` });
      console.log(tag('keys'));
      await p.waitFor('return !!doc.querySelector(".at-chosen")', 'the chosen design');
      await dropFiles(p, [LOGO]);
      await p.waitFor('const b = doc.querySelector(".at-foot .oc-sdk-btn[data-emphasis=primary]"); return !!b && !b.disabled', 'Add to be on');
      const STOPS = 'const stops = [...doc.querySelectorAll("button, textarea, input")].filter((n) => !n.disabled && !n.hidden && n.getClientRects().length && n.tabIndex >= 0);';
      // The last control is Add, so Tab from it must come round to the first (Change).
      check(await p.guest(`${STOPS} return stops.at(-1) === doc.querySelector(".at-foot .oc-sdk-btn[data-emphasis=primary]")`), label('Add is the last stop in the dialog'));
      await p.key('Tab', { focus: '.at-foot .oc-sdk-btn[data-emphasis="primary"]' });
      check(await p.guest(`${STOPS} return doc.activeElement === stops[0] && stops[0].textContent.trim() === "Change"`), label('Tab from the last control goes round to the first'));
      await p.key('Tab', { shift: true });
      check(await p.guest('return doc.activeElement?.dataset.emphasis === "primary"'), label('Shift+Tab from the first goes round to the last'));
      await p.key('Escape');
      await checkSoon(async () => (await closed(p)) === 1, label('Esc closes the window'));
      await p.close();
    }
  }
};
