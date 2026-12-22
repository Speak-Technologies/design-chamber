// Visual scenario for the References drawer, the drop layer and paste (Phase 3 WP-F, documentation/specs/phase-3-technical.md
// AD-15, phase-3-ways-out.md item 17): page 1400, rail 480 and 320, dark and light, and a phone at 390.
//
//   open: the toolbar's References button on the page, More actions → References on the rail · an empty folder says what to
//   do · a drop (the layer over the viewer, then rows; a deck, a Word file and a huge picture are refused with their reason)
//   · a note per file saved on blur, the counter near 500 · Remove then Undo, and Undo after the window · Tell the agent
//   only writes in the ask bar (nothing is sent) · a pasted picture is added under a dated name, pasted text does nothing
//   · the 50 file limit turns Add off with the reason · a read that fails keeps a way to try again (and the list on screen
//   when it was already shown) · the service going away half way through an add
//
// Files arrive the way a drop delivers them (a `drop` event with a DataTransfer of File objects), which is the code path the
// picker also ends in. DC_REFS_ONLY=<tag regex> limits the variants.

const SLUG = 'coffee-subscription';
const OTHER = 'northwind-pricing';
const MB = 1024 * 1024;
const MENU = '.dc-popup[role="menu"]';

const fileCode = ([name, size, type]) => `new win.File([new win.Uint8Array(${size})], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} })`;
const dt = (specs) => `const dt = new win.DataTransfer(); ${specs.map((spec) => `dt.items.add(${fileCode(spec)});`).join(' ')}`;

const LOGO = ['logo.png', 4_000, 'image/png'];
const SHOT = ['checkout-screenshot.png', 90_000, 'image/png'];
const BRIEF = ['brief.pdf', 80_000, 'application/pdf'];
const DECK = ['launch-deck.pptx', 120_000, 'application/vnd.ms-powerpoint'];
const WORD = ['notes.docx', 10_000, 'application/msword'];
const HUGE = ['hero-photo.png', 11 * MB, 'image/png'];

export const run = async (helpers) => {
  const { PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, sleep } = helpers;
  const only = process.env.DC_REFS_ONLY ? new RegExp(process.env.DC_REFS_ONLY) : null;
  const variants = [
    ['page', 1400, 'dark', true],
    ['page', 1400, 'light', false],
    ['rail', 480, 'dark', false],
    ['rail', 320, 'dark', true],
    ['rail', 320, 'light', false],
    ['phone', 390, 'dark', false],
  ];

  for (const [kind, width, theme, full] of variants) {
    const tag = `${kind}-${width}-${theme}-references`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const page = kind === 'page';
    const phone = kind === 'phone';
    const p = phone ? await openPage({ ...PHONE, surface: 'page', theme, label: tag }) : await openPage({ width, height: page ? 900 : 780, surface: page ? 'page' : 'panel', theme, label: tag });

    const q = (selector) => JSON.stringify(selector);
    const fake = (expr) => p.guest(`return win.__dcFake.references.${expr}`);
    const text = (selector) => p.guest(`return doc.querySelector(${q(selector)})?.textContent?.trim() ?? null`);
    const visible = (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); return !!n && !n.hidden && n.getClientRects().length > 0 && getComputedStyle(n).display !== 'none'`);
    const noOverflow = () => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
    const names = () => p.guest('return [...doc.querySelectorAll(".dc-ref .dc-ref-name")].map((n) => n.textContent)');
    const drawerOpen = () => visible('.dc-refs');
    const noticeText = () => text('.dc-notices .oc-sdk-banner-title');
    const dropFiles = (specs) =>
      p.guest(`${dt(specs)}
        doc.dispatchEvent(new win.DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true }));
        doc.dispatchEvent(new win.DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
        return true`);
    const paste = (specs, plain = null) =>
      p.guest(`const dt = new win.DataTransfer(); ${specs.map((spec) => `dt.items.add(${fileCode(spec)});`).join(' ')} ${plain === null ? '' : `dt.setData('text/plain', ${JSON.stringify(plain)});`}
        doc.dispatchEvent(new win.ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return true`);
    const openDrawer = async () => {
      // The slot also holds Layers and Find, so name the button.
      if (page) await p.click('.dc-references-slot .oc-sdk-btn', { text: 'References' });
      else {
        await p.click('.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]');
        await p.waitFor(`return !!doc.querySelector(${q(MENU)})`, 'the menu');
        await p.click(`${MENU} [role=menuitem]`, { text: 'References' });
      }
      await p.waitFor('return !!doc.querySelector(".dc-refs")', 'the References drawer');
      await p.settle(250);
    };
    const closeDrawer = async () => {
      await p.click('.dc-sheet .dc-sheet-head .dc-iconbtn[aria-label^="Close references"]');
      await checkSoon(async () => !(await drawerOpen()), `${tag}: the drawer closes`);
    };
    const open = async (slug = SLUG) => {
      await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
      await listReady(p);
      await thumbsReady(p);
      if (phone) await p.waitFor('return doc.querySelector(".dc-app")?.dataset.variant === "phone-page"', 'the phone layout');
      await p.click(page ? `.dc-card[data-slug="${slug}"] .dc-card-main` : `.dc-row[data-slug="${slug}"] .dc-row-main`);
      await wallReady(p, page ? 1 : 1);
      await p.settle(400);
    };

    await open();

    // ---- 1. the entry and the empty folder
    if (page) {
      const slot = await p.guest(`return [...doc.querySelectorAll('.dc-references-slot .oc-sdk-btn')].filter((n) => n.getClientRects().length > 0).map((n) => n.textContent.trim()).join('|')`);
      check(slot.split('|').filter((label) => label === 'References').length === 1, `${tag}: the toolbar has one button saying References (${slot})`);
    } else {
      await p.click('.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]');
      await p.waitFor(`return !!doc.querySelector(${q(MENU)})`, 'the menu');
      const labels = await p.guest(`return [...doc.querySelectorAll('${MENU} [role=menuitem] .oc-sdk-option-label')].map((n) => n.textContent).join('|')`);
      check(labels.includes('References'), `${tag}: More actions lists References (${labels})`);
      await p.key('Escape', { focus: MENU });
    }
    await openDrawer();
    // Keyboard: opening moves focus into the drawer, Esc closes it at once (no Tab first), and focus goes back to what opened it.
    const where = await p.guest(`const a = doc.activeElement; return a ? (a.getAttribute('aria-label') || a.textContent.trim() || a.tagName).slice(0, 40) + ' in ' + (a.closest('.dc-sheet-panel') ? 'the drawer' : 'the app') : 'nothing'`);
    check(where.endsWith('in the drawer'), `${tag}: opening moves focus into the drawer (${where})`);
    await p.key('Escape');
    await checkSoon(async () => !(await drawerOpen()), `${tag}: Esc closes it without a Tab first`);
    const back = await p.guest(`const a = doc.activeElement; return a ? (a.getAttribute('aria-label') || a.textContent.trim() || a.tagName).slice(0, 40) : 'nothing'`);
    check(page ? back.startsWith('References') : back === 'More actions', `${tag}: and focus goes back to what opened it (${back})`);
    await openDrawer();
    check((await text('.dc-sheet-title')) === 'References', `${tag}: the drawer is titled References`);
    check((await text('.dc-refs-empty-title')) === 'No references yet', `${tag}: an empty folder says so`);
    check(((await text('.dc-refs-empty-body')) ?? '').startsWith('Drop screenshots, logos or a PDF here'), `${tag}: and says what to do`);
    check((await p.guest('return [...doc.querySelectorAll(".dc-refs-actions .oc-sdk-btn")].map((n) => n.textContent.trim()).join("|")')) === 'Add files…|Capture a web page…', `${tag}: Add files and Capture are offered`);
    check(await p.guest('return doc.querySelector(".dc-refs-foot .oc-sdk-btn").disabled'), `${tag}: Tell the agent is off with nothing to tell about`);
    check(await noOverflow(), `${tag}: no horizontal overflow`);
    await p.shot(`${tag}-1-empty`);
    // After the first read, a repaint never shows the loading skeleton again (rows would flash away under a note being typed).
    await p.guest(`win.__skel = false; new win.MutationObserver(() => { if (doc.querySelector('.dc-refs-skel')) win.__skel = true; }).observe(doc.querySelector('.dc-refs-list'), { childList: true, subtree: true }); return true`);

    // ---- 2. a drop: the layer, then rows and the refusals
    await p.guest(`${dt([LOGO])} window.__dragTimer = win.setInterval(() => doc.dispatchEvent(new win.DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true })), 80); doc.dispatchEvent(new win.DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true })); return true`);
    await checkSoon(() => visible('.dc-refdrop'), `${tag}: a drag with files raises the drop layer`);
    const scrim = JSON.parse(await p.guest(`const layer = doc.querySelector('.dc-refdrop'); const card = layer.querySelector('.dc-refdrop-card'); const bg = getComputedStyle(layer).backgroundColor; const m = bg.match(/[\\d.]+/g) || []; return JSON.stringify({ bg, alpha: bg.startsWith('rgba') ? Number(m.at(-1)) : (bg.includes('/') ? Number(bg.split('/')[1].replace(')', '')) : 1), dashed: getComputedStyle(card).borderTopStyle, shadow: getComputedStyle(card).boxShadow !== 'none' })`));
    console.log(`  ${tag}: drop scrim ${scrim.bg}, alpha ${scrim.alpha}`);
    check(scrim.dashed === 'dashed' && scrim.shadow, `${tag}: the 'Drop files' card is still the obvious target (dashed edge, lifted)`);
    if (theme === 'light') check(scrim.alpha <= 0.25, `${tag}: the light scrim leaves the wall readable (alpha ${scrim.alpha})`);
    await p.shot(`${tag}-drop-layer`);
    check(((await text('.dc-refdrop-title')) ?? '').startsWith('Drop to add as references to Coffee subscription'), `${tag}: it names the design (${await text('.dc-refdrop-title')})`);
    // What is on top, not only that it is shown: the drawer (a sheet) is open here, and the layer must paint over it (KI-53).
    const onTop = await p.guest(`const card = doc.querySelector('.dc-refdrop-card'); const r = card.getBoundingClientRect(); const top = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { layer: !!top && !!top.closest('.dc-refdrop'), sheet: doc.querySelector('.dc-sheet') !== null }`);
    check(onTop.layer, `${tag}: the drop layer is what is on top at its card, over ${onTop.sheet ? 'the open drawer' : 'the wall'}`);
    check(onTop.sheet, `${tag}: and a sheet really was open under it`);
    await p.shot(`${tag}-2-drop-layer`);
    await p.guest('win.clearInterval(window.__dragTimer); return true');
    await checkSoon(async () => !(await visible('.dc-refdrop')), `${tag}: the layer goes by itself when the drag leaves`);

    await dropFiles([LOGO, SHOT, BRIEF, DECK, WORD, HUGE]);
    await p.waitFor('return doc.querySelectorAll(".dc-ref").length === 3', 'three references');
    check(JSON.stringify((await names()).sort()) === JSON.stringify(['brief.pdf', 'checkout-screenshot.png', 'logo.png']), `${tag}: the three good files are listed (${await names()})`);
    const result = await p.guest('return [...doc.querySelectorAll(".dc-refs-status .oc-sdk-banner-title, .dc-refs-lines li")].map((n) => n.textContent.trim())');
    check(result[0] === 'Added 3 references. 3 files weren’t added:', `${tag}: the result says how many went in (${result[0]})`);
    check(result.includes('launch-deck.pptx: Save the deck as PDF first, then add it.'), `${tag}: a deck is named, then says to save it as PDF first (${result.join(' / ')})`);
    check(result.some((line) => line.startsWith('notes.docx: Not a picture, PDF or text file')), `${tag}: a Word file says what is taken`);
    check(result.some((line) => line.startsWith('hero-photo.png: Too large.')), `${tag}: a huge picture says so`);
    check((await fake('names("coffee-subscription")')).length === 3, `${tag}: only the three reached the service`);
    check(((await text('.dc-refs-used')) ?? '').startsWith('3 of 50 files'), `${tag}: the room used is shown (${await text('.dc-refs-used')})`);
    check(await noOverflow(), `${tag}: no horizontal overflow with rows`);
    await p.shot(`${tag}-3-listed`);

    // ---- 3. a note per file
    const noteArea = '.dc-ref[data-name="logo.png"] .dc-ref-note';
    await p.type(noteArea, 'Use the mark only, not the wordmark.');
    await p.guest(`doc.querySelector(${q(noteArea)}).blur(); return true`);
    await checkSoon(async () => (await fake('noteOf("coffee-subscription", "logo.png")')) === 'Use the mark only, not the wordmark.', `${tag}: the note is saved when the box loses focus`);
    await checkSoon(async () => (await text('.dc-ref[data-name="logo.png"] .dc-ref-note-hint')) === 'Saved', `${tag}: and says Saved`);
    if (full) {
      await p.type(noteArea, 'x'.repeat(470));
      check(((await text('.dc-ref[data-name="logo.png"] .dc-ref-counter')) ?? '') === '470 of 500', `${tag}: near the cap a counter shows (${await text('.dc-ref[data-name="logo.png"] .dc-ref-counter')})`);
      await p.shot(`${tag}-4-note-counter`);
      // The box lost focus for the picture, which saved the long note; Escape puts back whatever is saved.
      await p.type(noteArea, 'a draft that is not wanted');
      // Dispatched here, not typed: a synthesized Escape that lands on the sheet instead closes it, which is another test's business.
      await p.guest(`const a = doc.querySelector(${q(noteArea)}); a.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); return true`);
      const saved = await fake('noteOf("coffee-subscription", "logo.png")');
      check((await p.guest(`return doc.querySelector(${q(noteArea)})?.value ?? null`)) === saved, `${tag}: Escape puts the saved note back`);
      await p.type(noteArea, 'Use the mark only, not the wordmark.');
      await p.guest(`doc.querySelector(${q(noteArea)}).blur(); return true`);
      await checkSoon(async () => (await fake('noteOf("coffee-subscription", "logo.png")')) === 'Use the mark only, not the wordmark.', `${tag}: and a short note saves again`);
    }

    // ---- 4. Remove, Undo, and Undo after the window
    await p.click('.dc-ref[data-name="checkout-screenshot.png"] .dc-ref-remove');
    await p.waitFor('return doc.querySelectorAll(".dc-ref").length === 2', 'the file to go');
    check(((await text('.dc-refs-status .oc-sdk-banner-title')) ?? '') === 'Removed checkout-screenshot.png.', `${tag}: Remove says what went and offers Undo`);
    await p.shot(`${tag}-5-removed`);
    check(await p.guest('return doc.activeElement?.textContent?.trim() === "Undo"'), `${tag}: focus moves to Undo after a Remove, so the keyboard is not left nowhere`);
    await p.click('.dc-refs-status .oc-sdk-btn', { text: 'Undo' });
    await p.waitFor('return doc.querySelectorAll(".dc-ref").length === 3', 'the file to come back');
    check(true, `${tag}: Undo brings it back`);
    await checkSoon(async () => await p.guest('return doc.activeElement?.closest(".dc-ref")?.dataset.name === "checkout-screenshot.png"'), `${tag}: and focus goes to the file that came back`);
    await p.click('.dc-ref[data-name="brief.pdf"] .dc-ref-remove');
    await p.waitFor('return doc.querySelectorAll(".dc-ref").length === 2', 'the second file to go');
    await p.guest('win.__dcFake.references.expireUndo(); return true');
    await p.click('.dc-refs-status .oc-sdk-btn', { text: 'Undo' });
    await checkSoon(async () => ((await text('.dc-refs-status .oc-sdk-banner-title')) ?? '').startsWith('That can’t be undone any more.'), `${tag}: Undo after the window says so (${await text('.dc-refs-status .oc-sdk-banner-title')})`);
    await p.shot(`${tag}-6-undo-gone`);

    // ---- 5. Tell the agent: words in the ask bar, nothing sent
    await p.click('.dc-refs-foot .oc-sdk-btn', { text: 'Tell the agent' });
    check(((await text('.dc-refs-tell-hint')) ?? '').includes('Nothing has been sent yet.'), `${tag}: it says nothing has been sent`);
    check((await fake('told()')) === 0, `${tag}: nothing reached the service`);
    if (!phone) {
      if (page) await closeDrawer();
      const written = await p.guest('return doc.querySelector(".dc-ask-input")?.value ?? null');
      check(typeof written === 'string' && /^I added (a reference|\d+ references)[,:] /.test(written) && written.endsWith('before your next change.'), `${tag}: the ask bar holds the sentence (${written})`);
      check(await p.guest('return doc.querySelector(".dc-ask .oc-sdk-btn[data-emphasis=primary]") !== null'), `${tag}: Send is still the person's to press`);
      await p.shot(`${tag}-7-told`);
      if (page) await openDrawer();
    }

    // ---- 6. paste: a picture is added, text is not
    if (!phone) {
      const before = (await names()).length;
      await paste([], 'just some words');
      await p.settle(300);
      check((await names()).length === before, `${tag}: pasted text adds nothing`);
      await paste([['image.png', 3_000, 'image/png']]);
      await checkSoon(async () => (await names()).some((name) => /^pasted-\d{8}-\d{6}\.png$/.test(name)), `${tag}: a pasted picture is added as pasted-<date>-<time>.png (${await names()})`);
    }

    // ---- 6b. a paste into a field is the person's text, even with a picture on the clipboard (cells copied from a sheet)
    if (!phone) {
      const before = (await names()).length;
      const prevented = await p.guest(`const target = doc.querySelector('.dc-ask-input'); target.focus(); const dt = new win.DataTransfer(); dt.items.add(${fileCode(['cells.png', 3_000, 'image/png'])}); dt.setData('text/plain', 'a\\tb\\n1\\t2');
        const event = new win.ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true, composed: true }); target.dispatchEvent(event); return event.defaultPrevented`);
      await p.settle(400);
      check(prevented === false, `${tag}: a paste into the ask bar is left to the field (its text is not cancelled)`);
      check((await names()).length === before, `${tag}: and no picture was added from it`);
    }

    // ---- 6c. a design that posts drag-files with no drag cannot hold the layer up
    if (full) {
      const layerUp = () => visible('.dc-refdrop');
      const clear = () => p.guest(`const r = doc.documentElement.getBoundingClientRect(); const top = doc.elementFromPoint(r.width / 2, r.height / 2); return !top || !top.closest('.dc-refdrop')`);
      const frameSays = () =>
        p.guest(`const frame = [...doc.querySelectorAll('iframe:not(.dc-thumb-frame)')].find((f) => f.src.startsWith('blob:'));
          if (!frame) return false;
          return win.fetch(frame.src).then((r) => r.text()).then((text) => {
            const init = JSON.parse(/window\\.__DC=(\\{[^\\n]*\\});\\n/.exec(text)[1]);
            win.dispatchEvent(new win.MessageEvent('message', { data: { dc: 1, type: 'drag-files', artboardId: init.artboardId, nonce: init.nonce }, source: frame.contentWindow }));
            return true;
          })`);
      check(await frameSays(), `${tag}: a drag-files message from the design frame is delivered (harness)`);
      await checkSoon(layerUp, `${tag}: the message raises the layer at first`);
      for (let i = 0; i < 14; i += 1) {
        await frameSays();
        await p.settle(150);
      }
      check(!(await layerUp()), `${tag}: a flood of messages with no real drag does not hold the layer up past a second`);
      check(await clear(), `${tag}: nothing of the layer is over the viewer, so a click gets through`);
      await frameSays();
      await p.settle(200);
      check(!(await layerUp()), `${tag}: and the messages are ignored for a while after that`);
      // A real drag (this document's own drag events) raises it, and the first pointer move or Esc takes it away.
      const realDrag = `${dt([LOGO])} doc.dispatchEvent(new win.DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true })); return true`;
      await p.guest(realDrag);
      await checkSoon(layerUp, `${tag}: a real drag still raises the layer after the flood`);
      await p.guest(`doc.dispatchEvent(new win.PointerEvent('pointermove', { bubbles: true })); return true`);
      await checkSoon(async () => !(await layerUp()), `${tag}: a pointer move takes the layer away (no pointer reaches the page during a real drag)`);
      await p.guest(realDrag);
      await checkSoon(layerUp, `${tag}: raised again`);
      await p.guest(`doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true`);
      await checkSoon(async () => !(await layerUp()), `${tag}: Esc takes the layer away`);
      check(await drawerOpen(), `${tag}: and only the layer: the drawer under it stays open`);
    }

    // ---- 7. the limit
    if (full) {
      await p.guest(`win.__dcFake.references.seed('coffee-subscription', Array.from({ length: 50 }, (_, i) => ['ref-' + String(i + 1).padStart(2, '0') + '.png', 5000]));`);
      await closeDrawer();
      await openDrawer();
      await checkSoon(async () => (await names()).length === 50, `${tag}: fifty references are listed`);
      check(await p.guest('return doc.querySelector(".dc-refs-actions .oc-sdk-btn").disabled'), `${tag}: Add files is off at fifty`);
      check(((await text('.dc-refs-reason')) ?? '').includes('already has 50 references'), `${tag}: and says why (${await text('.dc-refs-reason')})`);
      await p.shot(`${tag}-8-limit`);
      await p.guest(`win.__dcFake.references.seed('coffee-subscription', [['logo.png', 4000, 'Use the mark only.'], ['brief.pdf', 80000]]);`);
    }

    // ---- 8. a failed read
    if (full) {
      await closeDrawer();
      await p.guest(`win.__dcFake.references.fail('GET /designs/:slug/references', 'The Design Chamber service did not answer. Try again.'); return true`);
      await openDrawer();
      await checkSoon(async () => ((await text('.dc-refs .oc-sdk-banner-title')) ?? '') === 'Couldn’t read the references', `${tag}: a failed read says so`);
      check(await p.guest('return [...doc.querySelectorAll(".dc-refs .oc-sdk-btn")].some((n) => n.textContent.trim() === "Try again")'), `${tag}: and offers Try again`);
      await p.shot(`${tag}-9-read-failed`);
      await p.guest(`win.__dcFake.references.fail('GET /designs/:slug/references', null); return true`);
      await p.click('.dc-refs .oc-sdk-btn', { text: 'Try again' });
      await p.waitFor('return doc.querySelectorAll(".dc-ref").length === 2', 'the list after Try again');
      check(true, `${tag}: Try again brings the list back`);

      // ---- 9. the service goes away half way through an add
      await p.guest(`win.__dcFake.references.fail('POST /designs/:slug/references', 'The Design Chamber service did not answer. Try again.'); return true`);
      await dropFiles([LOGO, SHOT]);
      await checkSoon(async () => ((await text('.dc-refs-status .oc-sdk-banner-title')) ?? '') === 'Nothing was added', `${tag}: an add that fails says nothing was added`);
      check(await p.guest('return doc.querySelectorAll(".dc-ref").length === 2'), `${tag}: the list is as it was`);
      await p.shot(`${tag}-10-add-failed`);
      await p.guest(`win.__dcFake.references.fail('POST /designs/:slug/references', null); return true`);
    }

    check(!(await p.guest('return win.__skel === true')), `${tag}: the list never fell back to the loading skeleton after it was first shown`);

    await p.close();
    await sleep(100);
  }
};
