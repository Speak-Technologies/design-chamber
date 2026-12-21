// Visual scenario for Replace picture and Crop (Phase 4 WP-C5b UI): on the picture low on the coffee Home. Pressing the picture shows
// Replace picture and Crop in the selection toolbar; a file from the picker goes up with a progress tile and is one `media` edit with
// one Undo; a design that would pass the version cap answers the service's sentence on the tile with the chosen file kept (Try again,
// Choose another file); a refusal for the part leaves the file; Crop opens on a double press, the arrow keys move the dot, Enter
// applies one edit, Esc writes nothing. DC_MEDIA_ONLY=<tag regex> limits the variants while iterating.

const VARIANTS = [
  ['page', 1400, 'dark'],
  ['rail', 480, 'light'],
  ['rail', 320, 'dark'],
];

const ROWS = '.dc-layers .dc-layer';
const TOOLBAR = '.dc-seltoolbar';
const TILE = '.dc-mediatile';
const CAP = 'This design would pass 100 MB, which is the most it can keep versions of. Remove a picture you no longer use, or pick a smaller one.';

export const run = async (helpers) => {
  const { openPage, check, checkSoon, listReady, thumbsReady, wallReady, straight } = helpers;
  const only = process.env.DC_MEDIA_ONLY ? new RegExp(process.env.DC_MEDIA_ONLY) : null;

  for (const [kind, width, theme] of VARIANTS) {
    const tag = `${kind}-${width}-${theme}-media`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const rail = kind === 'rail';
    const p = await openPage({ width, height: rail ? 780 : 900, surface: rail ? 'panel' : 'page', theme, label: tag });
    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p);
    await thumbsReady(p);
    await p.click(rail ? '.dc-row[data-slug="coffee-subscription"] .dc-row-main' : '.dc-card[data-slug="coffee-subscription"] .dc-card-main');
    await wallReady(p, rail ? 2 : 6);
    await p.settle(700);

    const text = (selector) => p.guest(`return doc.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? null`);
    const visible = (selector) => p.guest(`const n = doc.querySelector(${JSON.stringify(selector)}); return !!n && !n.hidden && !n.closest('[hidden]') && n.getClientRects().length > 0`);
    const hits = () => p.routeHits('POST /designs/:slug/edits');
    const noOverflow = () => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
    const toolbarLabels = () => p.guest(`return [...doc.querySelectorAll('${TOOLBAR} .oc-sdk-btn')].map((b) => b.getAttribute('aria-label')).join('|')`);
    // The picture is selected from its Layers row, then pressed where its ring is now: a point saved earlier can sit under another
    // part's toolbar once the board has moved (the coffee Home has a second picture in a section with its own toolbar).
    const pressPicture = async (why) => {
      const rowsShown = () => p.guest(`return [...doc.querySelectorAll('${ROWS}')].some((r) => r.getClientRects().length > 0)`);
      if (!(await rowsShown())) await p.click('.oc-sdk-btn', { text: 'Layers' });
      await p.waitFor(`return [...doc.querySelectorAll('${ROWS}')].some((r) => r.getClientRects().length > 0)`, `the layer rows (${why})`, 15000);
      if ((await p.guest(`return doc.querySelector('.dc-layers-filter')?.value ?? ''`)) !== 'img') await p.type('.dc-layers-filter', 'img');
      const row = await p.guest(`const row = [...doc.querySelectorAll('${ROWS}')].find((r) => r.querySelector('.dc-layer-name')?.textContent === 'img'); return row ? Number(row.dataset.at) : null`);
      await p.click(`${ROWS}[data-at="${row}"] .dc-layer-label`);
      await checkSoon(() => p.guest('return [...doc.querySelectorAll(".dc-selected")].some((n) => !n.hidden && n.getClientRects().length > 0)'), `${tag}: the row selects the picture again (${why})`);
      await p.settle(600);
      const box = await p.rect('.dc-selected');
      if (box) await p.clickAt(box.x + box.w / 2, box.y + box.h / 2);
      return box;
    };

    if (rail) {
      const wall = await p.rect('.dc-wall');
      const paused = await p.rect('.dc-board[data-board="home@laptop"]');
      await p.wheel(paused.x + paused.w / 2, paused.y + paused.h / 2, 0, paused.y + paused.h / 2 - (wall.y + wall.h / 2));
      await p.waitFor('return doc.querySelector(\'.dc-board[data-board="home@laptop"]\')?.dataset.state === "ready"', 'Home to load after panning to it', 20000);
      await p.settle(500);
    } else {
      await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
      const home0 = await p.rect('.dc-board[data-board="home@laptop"]');
      await p.wheel(home0.x + home0.w / 2, home0.y + home0.h / 2, 0, -130, { ctrl: true });
      await p.settle(500);
    }

    // 1. the picture is found from its Layers row (the frame scrolls to it), then pressed on the board
    await p.click('.oc-sdk-btn', { text: 'Layers' });
    await p.waitFor(`return !!doc.querySelector('${ROWS}')`, 'the layer rows', 15000);
    await p.type('.dc-layers-filter', 'img');
    await checkSoon(() => p.guest(`return [...doc.querySelectorAll('${ROWS} .dc-layer-name')].some((n) => n.textContent === 'img')`), `${tag}: the picture has a row`);
    check(await p.guest(`return [...doc.querySelectorAll('${ROWS}')].some((r) => (r.getAttribute('aria-label') ?? '').includes('picture'))`), `${tag}: the row says it is a picture`);
    const at = await p.guest(`const row = [...doc.querySelectorAll('${ROWS}')].find((r) => r.querySelector('.dc-layer-name')?.textContent === 'img'); return row ? Number(row.dataset.at) : null`);
    await p.click(`${ROWS}[data-at="${at}"] .dc-layer-label`);
    await checkSoon(() => p.guest('return [...doc.querySelectorAll(".dc-selected")].some((n) => !n.hidden && n.getClientRects().length > 0)'), `${tag}: the row selects the picture on the board`);
    await p.settle(500);
    await p.settle(400);
    const ring = await p.rect('.dc-selected');
    if (ring) await p.clickAt(ring.x + ring.w / 2, ring.y + ring.h / 2);
    await checkSoon(async () => (await toolbarLabels()).includes('Replace picture'), `${tag}: a press on the picture shows Replace picture (${await toolbarLabels()})`);
    check((await toolbarLabels()).includes('Crop'), `${tag}: and Crop`);
    check(await noOverflow(), `${tag}: no horizontal overflow`);
    await p.shot(`${tag}-1-toolbar`);

    // 2. a file from the picker: progress tile, one edit, one Undo
    // The harness backend answers edits with "not built yet", so the scenario answers the write and the Undo itself.
    const routeOk = async () => {
      await p.route('POST /designs/:slug/edits', { body: { edit: { id: 'e_visual_media1', label: 'Picture replaced in Home', files: ['screens/home.html'], undoable: true }, version: null, coalesced: false, stamps: { file: 'x' } } });
      await p.route('POST /designs/:slug/edits/:id/undo', { body: { files: ['screens/home.html'], stamps: {}, version: null } });
    };
    const choose = (name) =>
      p.guest(`return (async () => {
        const input = document.querySelector('.dc-media-input') || doc.querySelector('.dc-media-input');
        const canvas = doc.createElement('canvas'); canvas.width = 24; canvas.height = 24;
        const g = canvas.getContext('2d'); g.fillStyle = '#3d7a4f'; g.fillRect(0, 0, 24, 24);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
        const file = new File([blob], ${JSON.stringify(name)}, { type: 'image/png' });
        const data = new DataTransfer(); data.items.add(file);
        input.files = data.files; input.dispatchEvent(new Event('change', { bubbles: true }));
        return true; })()`);
    await routeOk();
    await p.click(`${TOOLBAR} [data-action=replace]`);
    await choose('green.png');
    await p.waitFor('return !!doc.querySelector(".dc-edit-notice")', 'the replace notice', 15000);
    check((await hits()) === 1, `${tag}: one Replace is one write`);
    check(((await text('.dc-edit-notice .oc-sdk-banner-title')) ?? '').length > 0, `${tag}: the notice names the edit (${await text('.dc-edit-notice .oc-sdk-banner-title')})`);
    check(await p.guest(`return [...doc.querySelectorAll(".dc-edit-notice .oc-sdk-btn")].some((b) => b.textContent.trim() === "Undo")`), `${tag}: with Undo`);
    check(!(await visible(TILE)), `${tag}: the tile is gone once it is in`);
    await p.shot(`${tag}-2-replaced`);
    await p.click('.dc-edit-notice .oc-sdk-btn', { text: 'Undo' });
    await checkSoon(async () => ((await text('.dc-notices .oc-sdk-banner-title')) ?? '') === 'Undone', `${tag}: Undo ends as Undone`);

    // 3. the design would pass the version cap: the service's sentence on the tile, the chosen file kept
    await p.clickAt(ring.x + ring.w / 2, ring.y + ring.h / 2);
    await checkSoon(async () => (await toolbarLabels()).includes('Replace picture'), `${tag}: the toolbar is back`);
    await p.route('POST /designs/:slug/edits', { status: 413, body: { error: 'too-large', message: CAP } });
    await p.click(`${TOOLBAR} [data-action=replace]`);
    await choose('huge-photo.png');
    await checkSoon(async () => straight((await text(`${TILE} .dc-mediatile-note`)) ?? '') === CAP, `${tag}: the tile says the service's sentence as it is`);
    check((await text(`${TILE} .dc-mediatile-title`)) === 'huge-photo.png', `${tag}: and keeps the chosen file's name (${await text(`${TILE} .dc-mediatile-title`)})`);
    check(await p.guest(`const names = [...doc.querySelectorAll('${TILE} .oc-sdk-btn')].filter((b) => !b.hidden).map((b) => b.textContent.trim()); return names.includes('Try again') && names.includes('Choose another file') && names.includes('Dismiss')`), `${tag}: with Try again, Choose another file and Dismiss`);
    check(await p.guest(`return !!doc.querySelector('${TILE} .dc-mediatile-note[role=alert]')`), `${tag}: announced to a screen reader`);
    await p.shot(`${tag}-3-over-cap`);
    const before = await hits();
    await p.click(`${TILE} .oc-sdk-btn`, { text: 'Try again' });
    await p.settle(150);
    await checkSoon(async () => (await hits()) === before + 1, `${tag}: Try again sends the same file once more (${before} to ${await hits()})`);
    await checkSoon(async () => straight((await text(`${TILE} .dc-mediatile-note`)) ?? '') === CAP, `${tag}: and the sentence is back`);
    await p.click(`${TILE} .oc-sdk-btn`, { text: 'Dismiss' });
    check(!(await visible(TILE)), `${tag}: Dismiss closes the tile`);
    await p.clearRoutes();
    await routeOk();

    // 4. Crop: a double press (or the toolbar), the arrow keys, Esc writes nothing, Enter writes one edit
    await pressPicture('before Crop');
    await checkSoon(async () => (await toolbarLabels()).includes('Crop'), `${tag}: the toolbar is back for Crop`);
    await p.click(`${TOOLBAR} [data-action=crop]`);
    await checkSoon(() => visible('.dc-crop-bar'), `${tag}: Crop opens its bar`);
    check(await visible('.dc-crop-dot'), `${tag}: with a focus dot`);
    check(await p.guest(`return doc.activeElement?.classList.contains('dc-crop-dot') ?? false`), `${tag}: the keyboard is on the dot`);
    await p.key('ArrowRight', { shift: true, focus: '.dc-crop-dot' });
    await p.key('ArrowDown', { focus: '.dc-crop-dot' });
    await p.shot(`${tag}-4-crop`);
    const writes = await hits();
    await p.key('Escape', { focus: '.dc-crop-dot' });
    await checkSoon(async () => !(await visible('.dc-crop-bar')), `${tag}: Esc closes Crop`);
    check((await hits()) === writes, `${tag}: and writes nothing`);
    await pressPicture('before Crop again');
    await checkSoon(async () => (await toolbarLabels()).includes('Crop'), `${tag}: the toolbar is back`);
    await p.click(`${TOOLBAR} [data-action=crop]`);
    await checkSoon(() => visible('.dc-crop-bar'), `${tag}: Crop opens again`);
    await p.key('ArrowLeft', { focus: '.dc-crop-dot' });
    await p.key('Enter', { focus: '.dc-crop-dot' });
    await p.waitFor('return !!doc.querySelector(".dc-edit-notice")', 'the crop notice', 15000);
    check(!(await visible('.dc-crop-bar')), `${tag}: Enter applies and closes`);
    check(await p.guest(`return [...doc.querySelectorAll(".dc-edit-notice .oc-sdk-btn")].some((b) => b.textContent.trim() === "Undo")`), `${tag}: the crop is one edit with Undo`);
    await p.close();
  }
};
