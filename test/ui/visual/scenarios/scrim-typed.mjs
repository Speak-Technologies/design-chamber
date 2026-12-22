// A press on the dimmed area closes a dialog only while nothing in it has been edited (openSheet, components/kit.ts):
// New design and Hand off, with a mouse on the full-screen page and a finger on a phone's panel. Close, Cancel and Escape
// still close an edited one, and an untouched one still closes from the dimmed area.

const DIALOG = '.dc-sheet[data-variant="dialog"]:not([data-dc-ghost])';
const TEXT = 'My own words, which took five minutes to write';

export const run = async ({ PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, sleep }) => {
  for (const phone of [false, true]) {
    const tag = phone ? 'phone-390-dark-scrim' : 'page-1400-dark-scrim';
    console.log(tag);
    const size = phone ? PHONE : { width: 1400, height: 900 };
    const p = await openPage({ ...size, surface: phone ? 'panel' : 'page', theme: 'dark', label: tag, storage: { 'library-view:page': 'tiles' } });
    await listReady(p);
    await thumbsReady(p);

    const isOpen = () => p.guest(`return !!doc.querySelector('${DIALOG}')`);
    const closed = (message) => checkSoon(async () => !(await isOpen()), `${tag}: ${message}`);
    /**
     * A click, or a finger's tap, on a spot of the dimmed area with no control under it: on a phone, the click that
     * follows a closing tap reaches whatever is underneath.
     */
    const pressDimmed = async () => {
      const at = await p.guest(`const scrim = doc.querySelector('${DIALOG} .dc-sheet-scrim');
        for (let y = 4; y < 300; y += 4) for (let x = 4; x < win.innerWidth; x += 8) {
          if (doc.elementFromPoint(x, y) === scrim && !doc.elementsFromPoint(x, y).some((n) => n.closest('button, a, input, select, textarea, [role="button"]'))) return { x, y };
        }
        return null`);
      check(at !== null, `${tag}: there is dimmed area to press`);
      const { x, y } = at ?? { x: 4, y: 4 };
      await (phone ? p.tap(x, y) : p.clickAt(x, y));
      await sleep(350);
      await p.landed();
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
  }
};
