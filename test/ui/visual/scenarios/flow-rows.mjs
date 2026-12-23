// Visual scenario for flow rows (U1, documentation/specs/flow-rows-technical.md §3.3 to §3.5): page 1400 and rail 320 and
// 480, dark and light. Per variant, on the coffee canvas (Home, Pricing, Checkout, linked to the chat), the agent marks a
// flow "Subscribe": Home, Pricing, Checkout and a fourth step Done that is not written yet. Then: the row (one line at one
// size, numbered labels, chevrons that hide when the gap is under 16 px, the header "Subscribe · 4 steps" with Show at and
// ⋯), the step menu and the header menu with their reasons, Show at Phone and back, a comment made at Phone that switches
// the flow to Phone, the "+ Screen" ask naming the flow's last step, a flow whose steps share only one size (Show at hidden),
// a 6-step phone flow at rail 320 (Fit shows all six numbers), Move down and Undo (a plain screen below), the drag of the whole
// flow by its first label (page only), Duplicate a step (it joins as the next step), Move to trash a step (the rest renumber) and
// Undo, a second flow trashed down to one step (a normal row, the band's sentence), a paused flow (a step with directions: rows and
// the muted line, Keep brings the flow back), a full 20-step flow (Fit shows every step, Duplicate off with the cap reason), and a
// direction row's comment made at another size (picking it switches that row's Show at).
// DC_FLOWS_ONLY=<tag regex> limits the variants while iterating.

const VARIANTS = [
  ['page', 1400, 'dark'],
  ['page', 1400, 'light'],
  ['rail', 320, 'dark'],
  ['rail', 320, 'light'],
  ['rail', 480, 'dark'],
  ['rail', 480, 'light'],
];

const SLUG = 'coffee-subscription';
const MENU = '.dc-popup[role="menu"]';
const BOX = '.dc-ask-pop';
const FLOW_HEAD = '.dc-direction-head[data-kind="flow"]';
const DIR_HEAD = '.dc-direction-head[data-kind="directions"]';
const STEPS = ['home', 'pricing', 'checkout', 'done'];

export const run = async (helpers) => {
  const { openPage, check, checkSoon, listReady, thumbsReady, wallReady, sleep } = helpers;
  const only = process.env.DC_FLOWS_ONLY ? new RegExp(process.env.DC_FLOWS_ONLY) : null;

  for (const [kind, width, theme] of VARIANTS) {
    const tag = `${kind}-${width}-${theme}-flows`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const rail = kind === 'rail';
    const p = await openPage({ width, height: rail ? 780 : 900, surface: rail ? 'panel' : 'page', theme, label: tag });

    await p.send('Page.navigate', { url: `${await p.host('location.href')}&session=ses_coffee` });
    await sleep(700);
    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p);
    await thumbsReady(p);
    await p.click(rail ? `.dc-row[data-slug="${SLUG}"] .dc-row-main` : `.dc-card[data-slug="${SLUG}"] .dc-card-main`);
    await wallReady(p, rail ? 2 : 6);
    await p.settle(500);

    const q = (selector) => JSON.stringify(selector);
    const text = (selector) => p.guest(`return doc.querySelector(${q(selector)})?.textContent?.trim() ?? null`);
    const visible = (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); return !!n && !n.hidden && n.getClientRects().length > 0`);
    const count = (selector) => p.guest(`return [...doc.querySelectorAll(${q(selector)})].filter((n) => !n.hidden && n.getClientRects().length > 0).length`);
    const noOverflow = () => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
    const noticeText = () => text('.dc-notices .oc-sdk-banner-title');
    const prompts = async () => JSON.parse(await p.host('JSON.stringify(window.__host.prompts)'));
    const board = (id, viewport = 'laptop') => `.dc-board[data-board="${id}@${viewport}"]`;
    const box = (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }`);
    const inWall = (selector) =>
      p.guest(`const n = doc.querySelector(${q(selector)}); const w = doc.querySelector('.dc-wall').getBoundingClientRect(); if (!n || n.hidden) return false; const r = n.getBoundingClientRect(); return r.width > 0 && r.left >= w.left - 1 && r.right <= w.right + 1 && r.top >= w.top - 1 && r.bottom <= w.bottom + 1`);
    const title = () => text(`${FLOW_HEAD} .dc-direction-title`);
    /** The tooltip of each step's label, left to right (the visible text is "1 · Home"). */
    const stepNames = () =>
      p.guest(`return [...doc.querySelectorAll('.dc-label[data-flow="true"] .dc-label-text')].map((n) => [n.getBoundingClientRect().left, n.title]).sort((a, b) => a[0] - b[0]).map((e) => e[1]).join('|')`);
    const stepMenu = (n, of, name) => `.dc-label-menu[aria-label="Actions for Step ${n} of ${of}, ${name}"]`;
    const entries = () => p.guest(`return [...doc.querySelectorAll('${MENU} [role=menuitem]')].map((n) => n.querySelector('.oc-sdk-option-label').textContent).join('|')`);
    const reasonOf = (id) => p.guest(`const row = doc.querySelector('${MENU} [role=menuitem][id$="-${id}"]'); return row?.getAttribute('aria-disabled') === 'true' ? (row.querySelector('.dc-menu-reason')?.textContent ?? '') : null`);
    /** Every chevron is shown exactly when its gap on screen is at least 16 px. */
    const arrowsAgree = () =>
      p.guest(`
        const arrows = [...doc.querySelectorAll('.dc-flow-arrow')];
        const row = ${q(STEPS)}.map((id) => [...doc.querySelectorAll('.dc-board[data-board^="' + id + '@"]')].find((n) => n.getClientRects().length)).filter(Boolean).map((n) => n.getBoundingClientRect()).sort((a, b) => a.left - b.left);
        const gaps = row.slice(1).map((r, i) => r.left - row[i].right);
        const shown = arrows.filter((a) => !a.hidden).length;
        return { arrows: arrows.length, shown, wanted: gaps.filter((g) => g >= 16).length, gaps: gaps.map((g) => Math.round(g)) };`);
    const closeMenu = async () => {
      await p.key('Escape', { focus: MENU });
      await checkSoon(async () => !(await visible(MENU)), `${tag}: Escape closes the menu`);
    };
    // The build strip's pill floats over the top label for a few seconds after a turn: let it go first.
    await p.waitFor('return (doc.querySelector(".dc-build")?.dataset.phase ?? "hidden") === "hidden"', 'the build strip to clear', 15000).catch(() => undefined);

    // 1. the agent marks a flow: Home, Pricing, Checkout and Done (not written yet)
    check((await count(FLOW_HEAD)) === 0, `${tag}: no flow header before the marks`);
    await p.guest(`win.__dcFake.addFlow(${q(SLUG)}, 'Subscribe', [{ id: 'home' }, { id: 'pricing' }, { id: 'checkout' }, { id: 'done', title: 'Done' }], 0)`);
    await checkSoon(() => visible(FLOW_HEAD), `${tag}: the flow's header appears`);
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
    await p.settle(500);
    check((await title()) === 'Subscribe · 4 steps', `${tag}: the header reads "Subscribe · 4 steps" (${await title()})`);
    check((await count('.dc-board[data-board$="@phone"]')) === 0, `${tag}: the flow shows one size, not one board per size`);
    check((await stepNames()) === 'Step 1 of 4, Home|Step 2 of 4, Pricing|Step 3 of 4, Checkout|Step 4 of 4, Done', `${tag}: the steps are numbered left to right (${await stepNames()})`);
    check((await text('.dc-label[data-flow="true"] .dc-label-name')) === '1', `${tag}: a label starts with its number`);
    const boxes = await Promise.all(STEPS.map((id) => box(board(id))));
    check(boxes.every((b) => b && Math.abs(b.y - boxes[0].y) < 1), `${tag}: one line, on the ${rail ? 'rail' : 'page'} too`);
    check(boxes.every((b, i) => i === 0 || b.x > boxes[i - 1].x), `${tag}: left to right in step order`);
    for (const id of STEPS) check(await inWall(board(id)), `${tag}: ${id} is on the wall after Fit (every step at once)`);
    check(await inWall(FLOW_HEAD), `${tag}: the header is on the wall at Fit`);
    check(await p.guest(`return doc.querySelector(${q(FLOW_HEAD)}).getBoundingClientRect().bottom <= doc.querySelector(${q(board('home'))}).getBoundingClientRect().top`), `${tag}: the header sits above the row`);
    check(await p.guest(`const r = doc.querySelector('${FLOW_HEAD} .oc-sdk-trigger'); return !!r && r.textContent.trim() === 'Laptop'`), `${tag}: Show at says Laptop (the first size every step has)`);
    check((await count('.dc-label-keep')) === 0, `${tag}: no Keep on a flow`);
    check((await text(`${board('done')} .dc-placeholder-title`))?.includes('isn’t written yet') ?? false, `${tag}: Done shows the "isn't written yet" board in its numbered place`);
    const arrows = await arrowsAgree();
    check(arrows.arrows === 3 && arrows.shown === arrows.wanted, `${tag}: three chevrons, shown only where the gap is at least 16 px (${JSON.stringify(arrows)})`);
    if (!rail) check(arrows.shown === 3, `${tag}: the page has room for every chevron`);
    check(await p.guest(`return [...doc.querySelectorAll('.dc-flow-arrow')].every((a) => a.getAttribute('aria-hidden') === 'true')`), `${tag}: the chevrons are hidden from screen readers`);
    check(await noOverflow(), `${tag}: no horizontal overflow`);
    await p.shot(`${tag}-1-row`);

    // 2. a step's menu: Duplicate, Move to trash, Try 3 directions… (a step does not move on its own)
    await p.click(stepMenu(2, 4, 'Pricing'));
    await p.waitFor(`return !!doc.querySelector(${q(MENU)})`, 'the step menu');
    // Still no Move up or Move down on a step.
    const stepEntries = ['Duplicate', 'Move to trash', 'Try 3 directions…', 'Sizes…', 'Play from here', 'Show layout guides', 'Export picture', 'Export PDF'].join('|');
    check((await entries()) === stepEntries, `${tag}: the step menu (${await entries()})`);
    await p.shot(`${tag}-2-step-menu`);
    await closeMenu();
    await p.click(stepMenu(4, 4, 'Done'));
    await p.waitFor(`return !!doc.querySelector(${q(MENU)})`, 'the menu of Done');
    check((await reasonOf('duplicate')) === 'Nothing to copy until the agent writes this screen.', `${tag}: Done cannot be copied yet, and says why`);
    await closeMenu();

    // 3. the header's menu moves the whole flow; it is the first row, so Move up says so
    await p.click(`${FLOW_HEAD} .dc-label-menu`);
    await p.waitFor(`return !!doc.querySelector(${q(MENU)})`, 'the flow menu');
    check((await entries()) === 'Move up|Move down', `${tag}: the flow menu holds the moves (${await entries()})`);
    check((await reasonOf('up')) === 'This flow is already at the top.', `${tag}: Move up says the flow is already at the top`);
    check(await p.guest(`return doc.querySelector('${FLOW_HEAD} .dc-label-menu').getAttribute('aria-label') === 'Actions for the Subscribe flow'`), `${tag}: the header's ⋯ names the flow`);
    await p.shot(`${tag}-3-flow-menu`);
    await closeMenu();

    // 4. Show at: Phone for every step, then back
    const pickSize = async (label) => {
      await p.retry(
        async () => {
          if (!(await visible('.oc-sdk-popup [role=option]'))) await p.click(`${FLOW_HEAD} .oc-sdk-trigger`);
          await p.click('.oc-sdk-popup [role=option]', { text: label });
        },
        async () => !!(await box(board('pricing', label === 'Phone' ? 'phone' : 'laptop'))),
        `Show at ${label}`,
      );
    };
    await p.click(`${FLOW_HEAD} .oc-sdk-trigger`);
    await p.waitFor(`return !!doc.querySelector('.oc-sdk-popup [role=option]')`, 'the Show at options');
    const sizes = await p.guest(`return [...doc.querySelectorAll('.oc-sdk-popup [role=option]')].map((n) => n.textContent.trim()).join('|')`);
    check(sizes === 'Laptop|Phone', `${tag}: Show at offers the sizes every step shares (${sizes})`);
    await pickSize('Phone');
    await checkSoon(async () => (await count('.dc-board[data-board$="@laptop"]')) === 0, `${tag}: every step switched to Phone`);
    await p.settle(400);
    for (const id of STEPS) check(await inWall(board(id, 'phone')), `${tag}: ${id} is on the wall at Phone`);
    const phoneArrows = await arrowsAgree();
    check(phoneArrows.shown === phoneArrows.wanted, `${tag}: chevrons at Phone follow the gap (${JSON.stringify(phoneArrows)})`);
    if (rail && width === 320) check((await count('.dc-label[data-flow="true"] .dc-label-name')) === 4, `${tag}: a phone flow at 320 px keeps its step numbers at Fit`);
    await p.shot(`${tag}-4-phone`);
    await pickSize('Laptop');
    await checkSoon(async () => !!(await box(board('pricing'))), `${tag}: back to Laptop`);

    // 5. a comment made at Phone: choosing it switches the flow to Phone and opens it
    await p.click(rail ? '.dc-compact-actions .dc-comments-chip' : '.dc-toolbar .oc-sdk-btn', rail ? {} : { text: 'Comments' });
    await p.waitFor('return !!doc.querySelector(".dc-comments-tabs")', 'the comments drawer');
    await p.click('.dc-comments-tabs [role=tab]', { text: 'Sent' });
    await p.click('.dc-comment-main', { text: 'Looks good on phone' });
    await checkSoon(async () => !!(await box(board('home', 'phone'))), `${tag}: the flow switched to Phone for the comment`);
    await checkSoon(() => visible('.dc-thread'), `${tag}: and the comment opens on its board`);
    await p.shot(`${tag}-5-comment-at-phone`);
    await p.key('Escape');
    if (!rail) await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Comments' }).catch(() => undefined);
    // The comment zoomed in on its board; Fit brings the header back into view.
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
    await p.settle(400);
    if (rail) {
      // The rail's drawer stays docked, as the page's panel does. The wall is shorter, so the header may keep only its title
      // and ⋯ until there is room above its board; closing the drawer brings Show at back.
      check(await visible(`${FLOW_HEAD} .dc-label-menu`), `${tag}: the flow keeps its ⋯ with the drawer open`);
      await p.click('.dc-compact-actions .dc-comments-chip');
      await p.settle(600);
      await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
      await p.settle(400);
      check(await visible(`${FLOW_HEAD} .oc-sdk-trigger`), `${tag}: the drawer closed, Show at is back`);
    }
    await pickSize('Laptop');
    await checkSoon(async () => !!(await box(board('pricing'))), `${tag}: Laptop again`);

    // 6. the "+ Screen" ask, when the last row is a flow, names the flow's last step
    const beforeAsk = (await prompts()).length;
    await p.click('.dc-ghost-add');
    await p.waitFor(`return !!doc.querySelector(${q(BOX)})`, 'the "+ Screen" box');
    const askWords = 'A thank-you screen that follows the last step.';
    await p.type(`${BOX} textarea`, askWords);
    await p.click(`${BOX} .oc-sdk-btn`, { text: 'Ask the agent' });
    await checkSoon(async () => !(await visible(BOX)), `${tag}: a sent ask closes the box`);
    const asked = (await prompts()).slice(beforeAsk).map((entry) => entry.text ?? '');
    check(asked.length === 1 && asked[0].includes('after "Done"') && asked[0].includes(askWords), `${tag}: the ask names the flow's last step, Done (${asked[0] ?? 'nothing sent'})`);
    await p.shot(`${tag}-6-add-screen`);

    // 7. a flow whose steps share only one size: Show at is hidden (one size to choose from is no choice)
    await p.guest(`win.__dcFake.addFlow(${q(SLUG)}, 'Subscribe', [{ id: 'done', title: 'Done', viewports: ['laptop'] }], 0)`);
    await checkSoon(async () => (await p.guest(`const n = doc.querySelector('${FLOW_HEAD} .dc-direction-select'); return !!n && n.hidden`)), `${tag}: Show at goes when the steps share only Laptop`);
    check((await title()) === 'Subscribe · 4 steps', `${tag}: the flow still reads "Subscribe · 4 steps" (${await title()})`);
    check(!!(await box(board('done'))) && !(await box(board('done', 'phone'))), `${tag}: Done shows at the one shared size`);
    await p.shot(`${tag}-7-one-size`);
    await p.guest(`win.__dcFake.addFlow(${q(SLUG)}, 'Subscribe', [{ id: 'done', title: 'Done', viewports: ['laptop', 'phone'] }], 0)`);
    await checkSoon(async () => !(await p.guest(`const n = doc.querySelector('${FLOW_HEAD} .dc-direction-select'); return !!n && n.hidden`)), `${tag}: Show at comes back when the steps share two sizes`);

    // 8. a 6-step phone flow at rail 320: Fit shows all six steps with their six numbers
    await p.guest(`win.__dcFake.addFlow(${q(SLUG)}, 'Subscribe', [{ id: 'ship', title: 'Ship' }, { id: 'confirm', title: 'Confirm' }], 2)`);
    await checkSoon(async () => (await title()) === 'Subscribe · 6 steps', `${tag}: six steps (${await title()})`);
    await pickSize('Phone');
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
    await p.settle(500);
    for (const id of [...STEPS, 'ship', 'confirm']) check(await inWall(board(id, 'phone')), `${tag}: ${id} is on the wall at Fit (all six at once)`);
    if (rail && width === 320) {
      check((await count('.dc-label[data-flow="true"] .dc-label-name')) === 6, `${tag}: a 6-step phone flow at 320 px keeps all six numbers at Fit`);
      const numbers = await p.guest(`return [...doc.querySelectorAll('.dc-label[data-flow="true"] .dc-label-name')].filter((n) => !n.hidden && n.getClientRects().length).map((n) => [n.getBoundingClientRect().left, n.textContent.trim()]).sort((a, b) => a[0] - b[0]).map((e) => e[1]).join('|')`);
      check(numbers === '1|2|3|4|5|6', `${tag}: the six numbers read 1 to 6 left to right (${numbers})`);
    }
    await p.shot(`${tag}-8-six-phone`);
    // Trash the two added steps to hand the next sections the 4-step flow back.
    await p.click(stepMenu(6, 6, 'Confirm'));
    await p.click(`${MENU} [role=menuitem]`, { text: 'Move to trash' });
    await checkSoon(async () => (await title()) === 'Subscribe · 5 steps', `${tag}: five steps after trashing Confirm`);
    await p.click(stepMenu(5, 5, 'Ship'));
    await p.click(`${MENU} [role=menuitem]`, { text: 'Move to trash' });
    await checkSoon(async () => (await title()) === 'Subscribe · 4 steps', `${tag}: back to four steps`);
    await pickSize('Laptop');
    await checkSoon(async () => !!(await box(board('pricing'))), `${tag}: Laptop again`);

    // 9. Move down: a plain screen below jumps the whole flow; Undo
    await p.guest(`win.__dcFake.padScreens(${q(SLUG)}, 5)`);
    await checkSoon(async () => !!(await box(board('extra-5'))), `${tag}: a plain screen below the flow`);
    await p.click(`${FLOW_HEAD} .dc-label-menu`);
    await p.click(`${MENU} [role=menuitem]`, { text: 'Move down' });
    await checkSoon(async () => /Subscribe flow/.test((await noticeText()) ?? ''), `${tag}: the notice names the flow (${await noticeText()})`);
    await checkSoon(async () => ((await box(board('extra-5')))?.y ?? 0) < ((await box(board('home')))?.y ?? 0), `${tag}: Extra 5 is above the flow now`);
    check((await stepNames()).startsWith('Step 1 of 4, Home|Step 2 of 4, Pricing'), `${tag}: the steps kept their order`);
    await p.shot(`${tag}-9-moved`);
    await p.click('.dc-notices .dc-edit-notice .oc-sdk-btn', { text: 'Undo' });
    await checkSoon(async () => ((await box(board('home')))?.y ?? 0) < ((await box(board('extra-5')))?.y ?? 0), `${tag}: Undo puts the flow back on top`);

    if (!rail) {
      // 10. drag: only the first step's label drags, and the chip names the flow
      await p.settle(400);
      check(await p.guest(`return [...doc.querySelectorAll('.dc-label[data-flow="true"]')].filter((n) => n.dataset.draggable === 'true').length === 1`), `${tag}: only the first step's label is a drag handle`);
      const handle = await p.rect('.dc-label[data-flow="true"][data-draggable="true"] .dc-label-text');
      const target = await p.rect(board('extra-5'));
      const downX = handle.x + 12;
      const downY = handle.y + handle.h / 2;
      const toY = target.y + target.h + 40;
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: downX, y: downY });
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: downX, y: downY, button: 'left', buttons: 1, clickCount: 1 });
      for (let step = 1; step <= 6; step += 1) await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: downX + step * 4, y: downY + ((toY - downY) * step) / 6, button: 'left', buttons: 1 });
      await p.settle(150);
      check((await text('.dc-drag-chip')) === 'Subscribe flow4 steps', `${tag}: the chip names the flow (${await text('.dc-drag-chip')})`);
      check((await p.guest(`return doc.querySelectorAll('.dc-board[data-dragging="true"]').length`)) === 4, `${tag}: all four steps are lifted`);
      await p.shot(`${tag}-10-drag`);
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: downX + 24, y: toY, button: 'left', buttons: 0, clickCount: 1 });
      await checkSoon(async () => /Subscribe flow/.test((await noticeText()) ?? ''), `${tag}: the drop says the flow moved (${await noticeText()})`);
      await checkSoon(async () => ((await box(board('extra-5')))?.y ?? 0) < ((await box(board('home')))?.y ?? 0), `${tag}: the flow is below Extra 5`);
      await p.click('.dc-notices .dc-edit-notice .oc-sdk-btn', { text: 'Undo' });
      await checkSoon(async () => ((await box(board('home')))?.y ?? 0) < ((await box(board('extra-5')))?.y ?? 0), `${tag}: Undo puts it back`);
    } else {
      check(await p.guest(`return [...doc.querySelectorAll('.dc-label[data-flow="true"]')].some((n) => n.dataset.draggable === 'true')`), `${tag}: the rail drags a flow too`);
    }

    // 11. Duplicate a step: the copy is the next step
    await p.settle(300);
    await p.click(stepMenu(3, 4, 'Checkout'));
    await p.click(`${MENU} [role=menuitem]`, { text: 'Duplicate' });
    await checkSoon(async () => (await title()) === 'Subscribe · 5 steps', `${tag}: the copy joins the flow (${await title()})`);
    await checkSoon(async () => (await noticeText()) === 'Duplicated Checkout', `${tag}: the notice says "Duplicated Checkout"`);
    check((await stepNames()).includes('Step 4 of 5, Checkout copy'), `${tag}: the copy is the next step (${await stepNames()})`);
    await p.shot(`${tag}-11-duplicated`);
    await p.click('.dc-notices .dc-edit-notice .oc-sdk-btn', { text: 'Undo' });
    await checkSoon(async () => (await title()) === 'Subscribe · 4 steps', `${tag}: Undo takes the copy away`);

    // 12. Move to trash a step: the rest renumber; Undo
    await p.settle(300);
    await p.click(stepMenu(2, 4, 'Pricing'));
    await p.click(`${MENU} [role=menuitem]`, { text: 'Move to trash' });
    await checkSoon(async () => (await title()) === 'Subscribe · 3 steps', `${tag}: three steps left`);
    check((await stepNames()) === 'Step 1 of 3, Home|Step 2 of 3, Checkout|Step 3 of 3, Done', `${tag}: the rest renumber (${await stepNames()})`);
    await p.click('.dc-notices .dc-edit-notice .oc-sdk-btn', { text: 'Undo' });
    await checkSoon(async () => (await title()) === 'Subscribe · 4 steps', `${tag}: Undo brings the step back`);

    // 13. a second flow, trashed down to one step: a normal row, and the band says why
    await p.guest(`win.__dcFake.addFlow(${q(SLUG)}, 'Account', [{ id: 'extra-5' }, { id: 'settings', title: 'Settings' }], 1)`);
    await checkSoon(async () => (await p.guest(`return doc.querySelectorAll(${q(FLOW_HEAD)}).length`)) === 2, `${tag}: two flows on one wall`);
    await p.settle(300);
    await p.click(stepMenu(2, 2, 'Settings'));
    await p.click(`${MENU} [role=menuitem]`, { text: 'Move to trash' });
    await checkSoon(async () => (await p.guest(`return doc.querySelectorAll(${q(FLOW_HEAD)}).length`)) === 1, `${tag}: one step left is no flow`);
    check(!!(await box(board('extra-5'))) && !!(await box(board('extra-5', 'phone'))), `${tag}: Extra 5 is a normal row again, at both sizes`);
    await p.guest(`win.__dcFake.setWarnings(${q(SLUG)}, [{ code: 'flow-single-step', field: 'screens[4].flow', message: 'Flow "Account" has only one screen, so it shows as a normal screen. Add the other steps or remove the mark.' }])`);
    await checkSoon(async () => ((await text('.dc-warnings')) ?? '').includes('Flow "Account" has only one screen'), `${tag}: the band says why`);
    await p.shot(`${tag}-13-one-step`);
    await p.guest(`win.__dcFake.setWarnings(${q(SLUG)}, [])`);

    // 14. a paused flow: Pricing gets directions, the flow shows as rows with the muted line; Keep brings it back
    await p.guest(`win.__dcFake.setWarnings(${q(SLUG)}, [{ code: 'flow-paused', field: 'screens[1].flow', message: 'Flow "Subscribe" shows as separate rows while screen "pricing" has directions. It comes back when the user keeps one.' }])`);
    await p.guest(`win.__dcFake.addDirections(${q(SLUG)}, 'pricing', 2, 2)`);
    await checkSoon(async () => (await count(FLOW_HEAD)) === 0 && (await p.guest(`return doc.querySelectorAll('.dc-direction-head[data-kind="directions"]').length`)) === 1, `${tag}: the flow pauses into rows`);
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
    await p.settle(500);
    check(!!(await box(board('home', 'phone'))), `${tag}: Home is an ordinary row again, at both sizes`);
    check(await p.guest(`return [...doc.querySelectorAll('.dc-row-paused')].some((n) => n.textContent === 'Part of Subscribe, shown as rows until you keep a direction.')`), `${tag}: Pricing's direction header has the paused line`);
    check(!((await text('.dc-warnings')) ?? '').includes('separate rows'), `${tag}: the band leaves the paused note to the wall`);
    await p.shot(`${tag}-14-paused`);
    // Zoomed far out the line gives way (after Show at); focusing the row's Current board brings it back.
    await p.guest(`const t = [...doc.querySelectorAll('.dc-label[data-direction="true"] .dc-label-text')].find((n) => n.title.startsWith('Current')); t.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    await checkSoon(() => visible('.dc-row-paused'), `${tag}: the paused line shows once the row is zoomed in`);
    await p.shot(`${tag}-14-paused-zoomed`);
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
    await p.settle(400);
    if (rail) {
      // B's ⋯ is in its label, which a 2×2 grid hides at the rail's fit-all zoom while the trash notice takes room. The notice
      // leaving does not re-zoom the wall on its own (camera-controller.ts, a height-only change); Fit then uses the room.
      const zoomWithNotice = await p.guest(`return doc.querySelector('.dc-wall-world').style.transform`);
      await checkSoon(async () => !(await p.guest(`return !!doc.querySelector('.dc-notices .dc-edit-notice')`)), `${tag}: the trash notice goes by itself`, 15000);
      await p.settle(300);
      const zoomAfter = await p.guest(`return doc.querySelector('.dc-wall-world').style.transform`);
      check(/scale\(([\d.]+)\)/.exec(zoomAfter)?.[1] === /scale\(([\d.]+)\)/.exec(zoomWithNotice)?.[1], `${tag}: the notice leaving keeps the zoom (${zoomWithNotice} then ${zoomAfter})`);
      await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
      await p.settle(400);
      // With this many rows Fit can still be too far out for B's label: go to the row the way a user would (double-click its first label).
      if (!(await visible('.dc-label-menu[aria-label^="Actions for B"]'))) {
        await p.guest(`const t = [...doc.querySelectorAll('.dc-label[data-direction="true"] .dc-label-text')].find((n) => n.title.startsWith('Current')); t.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
        await p.settle(600);
      }
      await p.click('.dc-label-menu[aria-label^="Actions for B"]');
      await p.click(`${MENU} [role=menuitem]`, { text: 'Keep this one' });
    } else await p.click('.dc-label-keep[aria-label^="Keep this one: direction B"]');
    await checkSoon(async () => (await title()) === 'Subscribe · 4 steps', `${tag}: keeping B brings the flow back`);
    await p.guest(`win.__dcFake.setWarnings(${q(SLUG)}, [])`);
    check((await stepNames()).startsWith('Step 1 of 4, Home|Step 2 of 4, Pricing'), `${tag}: Pricing is step 2 again`);
    await p.shot(`${tag}-14-kept`);

    // 15. a full flow (20 steps, FLOW_STEPS_MAX): Fit shows every one, Duplicate is off with the cap reason
    const more = Array.from({ length: 16 }, (_, n) => `{ id: 'step-${n + 5}', title: 'Step ${n + 5}' }`).join(', ');
    await p.guest(`win.__dcFake.addFlow(${q(SLUG)}, 'Subscribe', [${more}], 16)`);
    await checkSoon(async () => (await title()) === 'Subscribe · 20 steps', `${tag}: twenty steps (${await title()})`);
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
    await p.settle(600);
    // 20 laptop steps are about 27,400 px wide: the rail needs about 1 %, under the 5 % zoom floor, and Fit alone goes there.
    for (const id of ['home', 'step-20']) check(await inWall(board(id)), `${tag}: ${id} is on the wall after Fit`);
    if (!rail) check(await inWall(FLOW_HEAD), `${tag}: the header still shows at Fit on the page`);
    else check(Number.parseInt(await text('.dc-zoom-label'), 10) < 5, `${tag}: Fit goes below the zoom floor to show them (${await text('.dc-zoom-label')})`);
    const longArrows = await p.guest(`const a = [...doc.querySelectorAll('.dc-flow-arrow')]; return { total: a.length, shown: a.filter((n) => !n.hidden).length }`);
    check(longArrows.total === 19, `${tag}: nineteen gaps, nineteen chevrons made (${JSON.stringify(longArrows)})`);
    if (rail) check(longArrows.shown === 0, `${tag}: zoomed out on the rail, the chevrons give way (${longArrows.shown} shown)`);
    check(await noOverflow(), `${tag}: no horizontal overflow`);
    await p.shot(`${tag}-15-full`);
    // In the rail Fit goes so far out here that the labels give way, as any board under 32 px does: zooming in brings them
    // and their ⋯ back.
    if (rail) {
      const reach = () => p.guest(`const w = doc.querySelector('.dc-wall').getBoundingClientRect(); return [...doc.querySelectorAll('.dc-label-menu[aria-label^="Actions for Step "]')].some((n) => { const r = n.getBoundingClientRect(); return !n.hidden && r.width > 0 && r.left >= w.left && r.right <= w.right && r.top >= w.top && r.bottom <= w.bottom; })`);
      const zooms = [await text('.dc-zoom-label')];
      for (let press = 0; press < 12 && !(await reach()); press += 1) {
        await p.click('.dc-toolbar [aria-label="Zoom in"]');
        await p.settle(350);
        zooms.push(await text('.dc-zoom-label'));
      }
      check((await reach()) && zooms.length <= 7, `${tag}: a few presses of zoom in bring a step's ⋯ back (${zooms.join(', ')})`);
      // Zooming holds the middle of the wall: pan back to step 1, which has a screen to speak of (steps 5 to 20 are unwritten).
      const first = () => p.guest(`const w = doc.querySelector('.dc-wall').getBoundingClientRect(); const n = doc.querySelector('.dc-label-menu[aria-label^="Actions for Step 1 of "]'); const r = n?.getBoundingClientRect(); return !!r && !n.hidden && r.width > 0 && r.left >= w.left && r.right <= w.right`);
      const wall = await p.rect('.dc-wall');
      for (let turn = 0; turn < 30 && !(await first()); turn += 1) {
        await p.wheel(wall.x + wall.w / 2, wall.y + wall.h / 2, -120, 0);
        await p.settle(150);
      }
      check(await first(), `${tag}: panning brings step 1 back`);
    }
    // Any step on screen says the same: the flow is full.
    const onScreen = await p.guest(`const w = doc.querySelector('.dc-wall').getBoundingClientRect(); const b = [...doc.querySelectorAll('.dc-label-menu[aria-label^="Actions for Step "]')].find((n) => { const r = n.getBoundingClientRect(); return !n.hidden && r.width > 0 && r.left >= w.left && r.right <= w.right && r.top >= w.top && r.bottom <= w.bottom; }); return b?.getAttribute('aria-label') ?? null`);
    check(onScreen !== null, `${tag}: a step's ⋯ is on screen (${onScreen})`);
    await p.click(`.dc-label-menu[aria-label=${q(onScreen ?? '')}]`);
    await p.waitFor(`return !!doc.querySelector(${q(MENU)})`, 'a step menu');
    check((await reasonOf('duplicate')) === 'A flow holds up to 20 steps.', `${tag}: Duplicate is off with "A flow holds up to 20 steps." (${await reasonOf('duplicate')})`);
    await p.shot(`${tag}-15-cap`);
    await closeMenu();

    // 16. a direction row's comment made at another size: picking it switches that row's Show at (the flow kind is covered in 5).
    // Home is a step of the 20-step flow, so giving it directions pauses the flow and Home draws as a direction row.
    await p.guest(`win.__dcFake.addDirections(${q(SLUG)}, 'home', 2, 2)`);
    await checkSoon(async () => (await p.guest(`return doc.querySelectorAll('${DIR_HEAD}').length`)) >= 1, `${tag}: Home's direction row appears`);
    // Open the drawer, take the Sent tab and pick the comment; every press is guarded by presence and the whole thing retried,
    // so a loaded browser dropping a click only costs another attempt, never a throw.
    await p.retry(
      async () => {
        if (!(await visible('.dc-comments-tabs'))) await p.click(rail ? '.dc-compact-actions .dc-comments-chip' : '.dc-toolbar .oc-sdk-btn', rail ? {} : { text: 'Comments' });
        if (!(await visible('.dc-comments-tabs'))) return;
        await p.click('.dc-comments-tabs [role=tab]', { text: 'Sent' });
        if (await p.guest(`return [...doc.querySelectorAll('.dc-comment-main')].some((n) => n.textContent.includes('Looks good on phone'))`)) {
          await p.click('.dc-comment-main', { text: 'Looks good on phone' });
        }
      },
      async () => !!(await box(board('home', 'phone'))),
      'the direction row at Phone for the comment',
    );
    await checkSoon(async () => !!(await box(board('home', 'phone'))), `${tag}: the direction row switched to Phone for the comment`);
    await checkSoon(() => visible('.dc-thread'), `${tag}: and the comment opens on its board`);
    check(await p.guest(`const r = doc.querySelector('${DIR_HEAD} .oc-sdk-trigger'); return !!r && r.textContent.trim() === 'Phone'`), `${tag}: the direction row's Show at says Phone`);
    check(!(await box(board('home'))), `${tag}: Home no longer shows at Laptop`);
    check(!!(await box(board('home-a', 'phone'))) && !!(await box(board('home-b', 'phone'))), `${tag}: the directions follow the row to Phone`);
    await p.shot(`${tag}-16-direction-comment`);
    await p.close();
  }
};
