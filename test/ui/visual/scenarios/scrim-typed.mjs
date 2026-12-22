// A press on the dimmed area closes a dialog only while nothing in it has been edited (openSheet, components/kit.ts):
// New design and Hand off, with a mouse on the full-screen page and a finger on a phone's panel. Close, Cancel and Escape
// still close an edited one, and an untouched one still closes from the dimmed area. A file is an edit too, however it got
// in: New data page (dropped, chosen, pasted as rows, dropped on the Data tile) and New design system opened on brand files.

const DIALOG = '.dc-sheet[data-variant="dialog"]:not([data-dc-ghost])';
const TEXT = 'My own words, which took five minutes to write';
const ROWS = 'region,sales\nNorth,120\nSouth,95\n';
const DATA = '.dc-data-new-sheet';

/** Give a dialog a file as a person would: dropped on `target`, chosen in it (a file input), or pasted onto it as rows. */
const giveFile = (p, how, target, name = 'sales.csv', type = 'text/csv') =>
  p.guest(`
    const node = doc.querySelector(${JSON.stringify(target)});
    const dt = new win.DataTransfer();
    if (${JSON.stringify(how)} === 'paste') {
      dt.setData('text/plain', ${JSON.stringify(ROWS)});
      node.dispatchEvent(new win.ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      return true;
    }
    dt.items.add(new win.File([${JSON.stringify(ROWS)}], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} }));
    if (${JSON.stringify(how)} === 'choose') {
      node.files = dt.files;
      node.dispatchEvent(new win.Event('change', { bubbles: true }));
    } else node.dispatchEvent(new win.DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    return true`);

export const run = async ({ PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, sleep }) => {
  for (const phone of [false, true]) {
    const tag = phone ? 'phone-390-dark-scrim' : 'page-1400-dark-scrim';
    console.log(tag);
    const size = phone ? PHONE : { width: 1400, height: 900 };
    const p = await openPage({ ...size, surface: phone ? 'panel' : 'page', theme: 'dark', label: tag, storage: { 'library-view:page': 'tiles' } });
    await listReady(p);
    await thumbsReady(p);

    const isOpen = (on = p) => on.guest(`return !!doc.querySelector('${DIALOG}')`);
    const closed = (message, on = p) => checkSoon(async () => !(await isOpen(on)), `${tag}: ${message}`);
    /** A click, or a finger's tap, on the dimmed area. */
    const pressDimmed = async (on = p) => {
      const at = await on.guest(`const scrim = doc.querySelector('${DIALOG} .dc-sheet-scrim');
        for (let y = 4; y < 300; y += 4) for (let x = 4; x < win.innerWidth; x += 8) if (doc.elementFromPoint(x, y) === scrim) return { x, y };
        return null`);
      check(at !== null, `${tag}: there is dimmed area to press`);
      const { x, y } = at ?? { x: 4, y: 4 };
      await (phone ? on.tap(x, y) : on.clickAt(x, y));
      await sleep(350);
      await on.landed();
    };

    const walk = async (name, open, field) => {
      const value = () => p.guest(`return doc.querySelector('${DIALOG} ${field}')?.value ?? null`);
      const openAndType = async () => {
        await open();
        await p.type(`${DIALOG} ${field}`, TEXT);
      };

      await open();
      await pressDimmed();
      await closed(`${name}: an untouched dialog closes from the dimmed area`);

      await openAndType();
      await pressDimmed();
      check((await isOpen()) && (await value()) === TEXT, `${tag}: ${name}: an edited dialog stays open with its text`);
      check(await p.guest(`return doc.activeElement === doc.querySelector('${DIALOG} ${field}')`), `${tag}: ${name}: and the field keeps the focus`);
      await p.shot(`${tag}-${name.toLowerCase().replaceAll(' ', '-')}-kept`);
      await p.key('Escape');
      await closed(`${name}: Escape still closes it`);

      await openAndType();
      await p.click(`${DIALOG} .dc-sheet-head .dc-iconbtn`);
      await closed(`${name}: Close still closes it`);

      // A phone's Hand off has no Cancel: its footer leaves it to the Close button (styles.css).
      if (phone && name === 'Hand off') return;
      await openAndType();
      await p.click(`${DIALOG} .dc-sheet-foot .oc-sdk-btn`, { text: 'Cancel' });
      await closed(`${name}: Cancel still closes it`);
    };

    await walk(
      'New design',
      async () => {
        if (phone) {
          await p.click('.dc-rail-head .oc-sdk-btn', { text: 'New' });
          await p.click('.dc-popup[role="menu"] [role="menuitem"]', { text: 'Canvas' });
        } else await p.click('.dc-make-tile[data-type="canvas"]');
        await p.waitFor(`return !!doc.querySelector('${DIALOG} textarea')`, 'the New design dialog');
        await sleep(300);
        await p.landed();
      },
      'textarea',
    );

    const fileShown = () => p.guest(`const n = doc.querySelector('${DATA} .dc-data-file'); return !!n && !n.hidden`);
    // The phone's panel has no make tiles.
    for (const how of phone ? ['drop', 'choose', 'paste'] : ['drop', 'choose', 'paste', 'tile']) {
      if (how === 'tile') await giveFile(p, 'drop', '.dc-make-tile[data-type="data"]');
      else if (phone) {
        await p.click('.dc-rail-head .oc-sdk-btn', { text: 'New' });
        await p.click('.dc-popup[role="menu"] [role="menuitem"]', { text: 'Data' });
      } else await p.click('.dc-make-tile[data-type="data"]');
      await p.waitFor(`return !!doc.querySelector('${DATA} .dc-data-drop')`, 'the New data page dialog');
      await sleep(300);
      await p.landed();
      if (how !== 'tile') await giveFile(p, how, how === 'choose' ? `${DATA} input[type=file]` : `${DATA} .dc-sheet-panel`);
      await checkSoon(fileShown, `${tag}: New data page: the file is in (${how})`);
      await pressDimmed();
      const kept = (await isOpen()) && (await fileShown());
      check(kept, `${tag}: New data page: after a file by ${how}, the dialog and the file stay`);
      if (!kept) continue;
      await p.key('Escape');
      await closed(`New data page: Escape still closes it (${how})`);
    }

    await p.click('.dc-row[data-slug="coffee-subscription"] .dc-row-main, .dc-card[data-slug="coffee-subscription"] .dc-card-main');
    await wallReady(p, 1);
    await p.settle(500);
    await walk(
      'Hand off',
      async () => {
        if (phone) {
          await p.click('.dc-iconbtn[aria-label="More actions"]');
          await p.click('.dc-popup[role="menu"] [role="menuitem"]', { text: 'Hand off…' });
        } else await p.click('.dc-handoff-slot .oc-sdk-btn');
        await p.waitFor(`return !!doc.querySelector('${DIALOG} .dc-handoff-prompt')`, 'the handoff sheet');
        await sleep(300);
        await p.landed();
      },
      '.dc-handoff-prompt',
    );
    await p.close();

    // The empty systems list opens New design system on brand files, where a dropped logo is all the work there is.
    const q = await openPage({ ...size, surface: phone ? 'panel' : 'page', theme: 'dark', label: `${tag}-brand`, routes: { 'GET /systems': { status: 200, body: { systems: [], total: 0, max: 50 } } } });
    await listReady(q);
    if (phone) await q.click('.dc-rail-head .dc-iconbtn[aria-label="Design systems"]');
    else await q.click('.dc-library-bar .oc-sdk-btn', { text: 'Design systems' });
    await q.waitFor('return !!doc.querySelector(".dc-sys-empty")', 'the empty systems list');
    await q.settle(300);
    await q.click('.dc-sys-empty-actions .oc-sdk-btn', { text: 'From brand files…' });
    await q.waitFor('return !!doc.querySelector(".dc-newsys-drop")', 'the New design system dialog');
    await sleep(300);
    await q.landed();
    await giveFile(q, 'drop', '.dc-newsys-drop', 'logo.svg', 'image/svg+xml');
    const listed = () => q.guest(`return [...doc.querySelectorAll('.dc-newsys-file-name')].map((n) => n.textContent).join('|')`);
    await checkSoon(async () => (await listed()) === 'logo.svg', `${tag}: New design system: the dropped file is listed`);
    await pressDimmed(q);
    check((await isOpen(q)) && (await listed()) === 'logo.svg', `${tag}: New design system: after a dropped file, the dialog and the file stay`);
    await q.close();
  }
};
