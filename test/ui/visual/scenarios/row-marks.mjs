// Visual scenario for row marks (U1, documentation/specs/row-marks-technical.md §3.3 to §3.5, §16 Visual): page 1400 and rail
// 320 and 480, dark and light. Per variant, on the coffee canvas (Home, Pricing, Checkout, linked to the chat), the agent marks
// a row "Home" (Home, Home B · Editorial and Home C · Cards, which is not written yet), a flow "Checkout" (Pricing, Checkout)
// and a second row "Plans" (two plans). Then: the rows (one size, titles only, no numbers, chevrons or Keep; one line on the
// page, 2 per line on the rail), the member menu and the header menu with their reasons, Show at Phone and back, a comment made
// at Phone that switches the row, Move down and Undo, the drag of the whole row by its first label (page only), Duplicate a
// member (it joins the row next to it), Move to trash down to one member (a normal row, the band's sentence) and Undo, a paused
// row (a member with directions: rows and the muted line, Keep brings the row back), and a 12-member row with rowColumns 4
// (lines of 4 on the page, 2 per line on the rail, Duplicate off with the cap reason).
// DC_ROWS_ONLY=<tag regex> limits the variants while iterating.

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
const ROW_HEAD = '.dc-direction-head[data-kind="row"]';
const HOME_HEAD = `${ROW_HEAD}[data-row-head="home"]`;
const MEMBERS = ['home', 'home-b', 'home-c'];

export const run = async (helpers) => {
  const { openPage, check, checkSoon, listReady, thumbsReady, wallReady, sleep } = helpers;
  const only = process.env.DC_ROWS_ONLY ? new RegExp(process.env.DC_ROWS_ONLY) : null;

  for (const [kind, width, theme] of VARIANTS) {
    const tag = `${kind}-${width}-${theme}-rows`;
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
    const board = (id, viewport = 'laptop') => `.dc-board[data-board="${id}@${viewport}"]`;
    const box = (selector) => p.guest(`const n = doc.querySelector(${q(selector)}); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }`);
    const inWall = (selector) =>
      p.guest(`const n = doc.querySelector(${q(selector)}); const w = doc.querySelector('.dc-wall').getBoundingClientRect(); if (!n || n.hidden) return false; const r = n.getBoundingClientRect(); return r.width > 0 && r.left >= w.left - 1 && r.right <= w.right + 1 && r.top >= w.top - 1 && r.bottom <= w.bottom + 1`);
    const title = (head = HOME_HEAD) => text(`${head} .dc-direction-title`);
    const heads = () => p.guest(`return [...doc.querySelectorAll(${q(ROW_HEAD)})].map((n) => n.querySelector('.dc-direction-title').textContent).join('|')`);
    /** The tooltip of each member label of a row, by its place in the row (the visible text is the title alone). */
    const memberNames = (prefix = 'home') =>
      p.guest(
        `return [...doc.querySelectorAll('.dc-label[data-row-member="true"] .dc-label-text')].filter((n) => n.title.includes(' in row ') && n.title.split(' in row ')[1].toLowerCase() === ${q(prefix)}).map((n) => [Number(/, screen (\\d+) of /.exec(n.title)?.[1] ?? 0), n.title]).sort((a, b) => a[0] - b[0]).map((e) => e[1]).join('|')`,
      );
    /** The boards of these screens (at Laptop) read top to bottom, then left to right, in this order. */
    const inReadingOrder = async (ids) => {
      const rects = await Promise.all(ids.map((id) => box(board(id))));
      return rects.every((r, i) => r !== null && (i === 0 || r.y > rects[i - 1].y + 1 || (Math.abs(r.y - rects[i - 1].y) <= 1 && r.x > rects[i - 1].x)));
    };
    const memberMenu = (name) => `.dc-label-menu[aria-label^=${q(`Actions for ${name}, screen `)}]`;
    const entries = () => p.guest(`return [...doc.querySelectorAll('${MENU} [role=menuitem]')].map((n) => n.querySelector('.oc-sdk-option-label').textContent).join('|')`);
    const reasonOf = (id) => p.guest(`const row = doc.querySelector('${MENU} [role=menuitem][id$="-${id}"]'); return row?.getAttribute('aria-disabled') === 'true' ? (row.querySelector('.dc-menu-reason')?.textContent ?? '') : null`);
    const closeMenu = async () => {
      await p.key('Escape', { focus: MENU });
      await checkSoon(async () => !(await visible(MENU)), `${tag}: Escape closes the menu`);
    };
    const fit = async () => {
      await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
      await p.settle(500);
    };
    /** Headers on the wall, shown or not: zoomed far out a rail hides a lower row's, as the page does at that zoom. */
    const headCount = (selector) => p.guest(`return doc.querySelectorAll(${q(selector)}).length`);
    /** Zoom in about a row's first board until its header shows. */
    const reachHead = async (head, first) => {
      for (let attempt = 0; attempt < 8 && !((await visible(head)) && (await inWall(head))); attempt += 1) {
        const corner = await box(board(first));
        if (corner === null) break;
        await p.wheel(Math.max(4, corner.x + 4), Math.max(4, corner.y - 4), 0, -80, { ctrl: true });
        await p.settle(250);
      }
    };
    await p.waitFor('return (doc.querySelector(".dc-build")?.dataset.phase ?? "hidden") === "hidden"', 'the build strip to clear', 15000).catch(() => undefined);

    // 1. the agent lays out the wall: the Home row (Home C not written yet), the Checkout flow, the Plans row
    check((await count(ROW_HEAD)) === 0, `${tag}: no row header before the marks`);
    await p.guest(`win.__dcFake.addRow(${q(SLUG)}, 'Home', [{ id: 'home' }, { id: 'home-b', title: 'Home B · Editorial' }, { id: 'home-c', title: 'Home C · Cards' }], 1)`);
    await p.guest(`win.__dcFake.addFlow(${q(SLUG)}, 'Checkout', [{ id: 'pricing' }, { id: 'checkout' }], 0)`);
    await p.guest(`win.__dcFake.addRow(${q(SLUG)}, 'Plans', [{ id: 'plan-a', title: 'Plans A · Monthly' }, { id: 'plan-b', title: 'Plans B · Yearly' }], 2)`);
    await checkSoon(async () => (await headCount(ROW_HEAD)) === 2, `${tag}: two row headers appear`);
    await fit();
    check((await heads()) === 'Home · 3 screens|Plans · 2 screens', `${tag}: the headers read "Home · 3 screens" and "Plans · 2 screens" (${await heads()})`);
    check((await headCount('.dc-direction-head[data-kind="flow"]')) === 1, `${tag}: the flow keeps its own header`);
    check((await count('.dc-board[data-board^="home"][data-board$="@phone"]')) === 0, `${tag}: the row shows one size, not one board per size`);
    check((await memberNames()) === 'Home, screen 1 of 3 in row Home|Home B · Editorial, screen 2 of 3 in row Home|Home C · Cards, screen 3 of 3 in row Home', `${tag}: members in list order (${await memberNames()})`);
    check((await text('.dc-label[data-row-member="true"] .dc-label-name')) === 'Home', `${tag}: a label is the title alone`);
    check((await p.guest(`return doc.querySelectorAll('.dc-label[data-row-member="true"] .dc-label-sep, .dc-label[data-row-member="true"] .dc-label-dims').length`)) === 0, `${tag}: no separator and no number after the title`);
    check(await p.guest(`return [...doc.querySelectorAll('.dc-label[data-row-member="true"] .dc-sr-only')].some((n) => n.textContent === 'Home B · Editorial, screen 2 of 3 in row Home')`), `${tag}: a screen reader hears the member's place in the row`);
    check((await count('.dc-label-keep')) === 0, `${tag}: no Keep on a row`);
    check((await p.guest(`return doc.querySelectorAll('.dc-flow-arrow').length`)) === 1, `${tag}: only the flow has a chevron`);
    const boxes = await Promise.all(MEMBERS.map((id) => box(board(id))));
    if (rail) {
      check(Math.abs(boxes[0].y - boxes[1].y) < 1 && boxes[2].y > boxes[0].y + boxes[0].h, `${tag}: the rail wraps the row at 2 per line`);
      check(Math.abs(boxes[2].x - boxes[0].x) < 1, `${tag}: the second line starts under the first member`);
    } else {
      check(boxes.every((b) => Math.abs(b.y - boxes[0].y) < 1) && boxes.every((b, i) => i === 0 || b.x > boxes[i - 1].x), `${tag}: the page keeps the row on one line, left to right`);
    }
    for (const id of MEMBERS) check(await inWall(board(id)), `${tag}: ${id} is on the wall after Fit`);
    check(await inWall(HOME_HEAD), `${tag}: the header is on the wall at Fit`);
    check(await p.guest(`return doc.querySelector(${q(HOME_HEAD)}).getBoundingClientRect().bottom <= doc.querySelector(${q(board('home'))}).getBoundingClientRect().top`), `${tag}: the header sits above the row`);
    check(await p.guest(`const r = doc.querySelector('${HOME_HEAD} .oc-sdk-trigger'); return !!r && r.textContent.trim() === 'Laptop'`), `${tag}: Show at says Laptop (the first size every member has)`);
    check((await text(`${board('home-c')} .dc-placeholder-title`))?.includes('isn’t written yet') ?? false, `${tag}: Home C shows the "isn't written yet" board in its place`);
    check(await noOverflow(), `${tag}: no horizontal overflow`);
    await p.shot(`${tag}-1-rows`);

    // 2. a member's menu: Duplicate, Move to trash, Try 3 directions… (a member does not move on its own)
    await p.click(memberMenu('Home B · Editorial'));
    await p.waitFor(`return !!doc.querySelector(${q(MENU)})`, 'the member menu');
    // Still no Move up or Move down on a member. Layout guides are offered on the full-screen page only.
    const memberEntries = ['Duplicate', 'Move to trash', 'Try 3 directions…', 'Sizes…', 'Play from here', ...(rail ? [] : ['Show layout guides']), 'Export picture', 'Export PDF'].join('|');
    check((await entries()) === memberEntries, `${tag}: the member menu (${await entries()})`);
    await p.shot(`${tag}-2-member-menu`);
    await closeMenu();
    await p.click(memberMenu('Home C · Cards'));
    await p.waitFor(`return !!doc.querySelector(${q(MENU)})`, 'the menu of Home C');
    check((await reasonOf('duplicate')) === 'Nothing to copy until the agent writes this screen.', `${tag}: Home C cannot be copied yet, and says why`);
    await closeMenu();

    // 3. the header's menu moves the whole row; it is the first row, so Move up says so
    await p.click(`${HOME_HEAD} .dc-label-menu`);
    await p.waitFor(`return !!doc.querySelector(${q(MENU)})`, 'the row menu');
    check((await entries()) === 'Move up|Move down', `${tag}: the row menu holds the moves (${await entries()})`);
    check((await reasonOf('up')) === 'This row is already at the top.', `${tag}: Move up says the row is already at the top`);
    check(await p.guest(`return doc.querySelector('${HOME_HEAD} .dc-label-menu').getAttribute('aria-label') === 'Actions for the Home row'`), `${tag}: the header's ⋯ names the row`);
    await p.shot(`${tag}-3-row-menu`);
    await closeMenu();
    const PLANS_HEAD = `${ROW_HEAD}[data-row-head="plan-a"]`;
    await reachHead(PLANS_HEAD, 'plan-a');
    await p.click(`${PLANS_HEAD} .dc-label-menu`);
    await p.waitFor(`return !!doc.querySelector(${q(MENU)})`, 'the Plans menu');
    check((await reasonOf('down')) === 'This row is already at the bottom.', `${tag}: the last row says it is already at the bottom`);
    await closeMenu();
    await fit();

    // 4. Show at: Phone for every member, then back. Zoomed out on the rail the header gives up Show at first (as every grouped
    // row's does), so the user zooms in on the row's corner (Ctrl + wheel around the pointer) until Show at fits.
    const TRIGGER = `${HOME_HEAD} .oc-sdk-trigger`;
    const reachShowAt = async () => {
      if ((await visible(TRIGGER)) && (await inWall(TRIGGER))) return;
      check(rail, `${tag}: only the rail hides Show at at Fit`);
      for (let attempt = 0; attempt < 10; attempt += 1) {
        if ((await visible(TRIGGER)) && (await inWall(TRIGGER))) break;
        const corner = (await box(`${board('home', 'phone')}`)) ?? (await box(board('home')));
        if (corner === null) break;
        await p.wheel(Math.max(4, corner.x + 4), Math.max(4, corner.y - 4), 0, -240, { ctrl: true });
        await p.settle(250);
      }
      check((await visible(TRIGGER)) && (await inWall(TRIGGER)), `${tag}: zoomed in on the row, its header has room for Show at`);
    };
    const pickSize = async (label) => {
      await reachShowAt();
      // Every press is guarded by presence, so a press lost while the camera settles costs another attempt, never a throw.
      await p.retry(
        async () => {
          if (!(await visible('.oc-sdk-popup [role=option]'))) {
            await reachShowAt();
            await p.click(TRIGGER);
            await p.settle(200);
          }
          if (await visible('.oc-sdk-popup [role=option]')) await p.click('.oc-sdk-popup [role=option]', { text: label });
        },
        async () => !!(await box(board('home-b', label === 'Phone' ? 'phone' : 'laptop'))),
        `Show at ${label}`,
      );
    };
    await reachShowAt();
    await p.click(TRIGGER);
    await p.waitFor(`return !!doc.querySelector('.oc-sdk-popup [role=option]')`, 'the Show at options');
    const sizes = await p.guest(`return [...doc.querySelectorAll('.oc-sdk-popup [role=option]')].map((n) => n.textContent.trim()).join('|')`);
    check(sizes === 'Laptop|Phone', `${tag}: Show at offers the sizes every member shares (${sizes})`);
    await pickSize('Phone');
    await checkSoon(async () => (await count('.dc-board[data-board^="home"][data-board$="@laptop"]')) === 0, `${tag}: every member switched to Phone`);
    await p.settle(400);
    for (const id of MEMBERS) check(await inWall(board(id, 'phone')), `${tag}: ${id} is on the wall at Phone`);
    check(!!(await box(board('plan-a'))), `${tag}: the Plans row keeps its own size`);
    await p.shot(`${tag}-4-phone`);
    await pickSize('Laptop');
    await checkSoon(async () => !!(await box(board('home-b'))), `${tag}: back to Laptop`);

    // 5. a comment made on Home at Phone: choosing it switches the Home row to Phone and opens it
    await p.retry(
      async () => {
        if (!(await visible('.dc-comments-tabs'))) await p.click(rail ? '.dc-compact-actions .dc-comments-chip' : '.dc-toolbar .oc-sdk-btn', rail ? {} : { text: 'Comments' });
        if (!(await visible('.dc-comments-tabs'))) return;
        await p.click('.dc-comments-tabs [role=tab]', { text: 'Sent' });
        if (await p.guest(`return [...doc.querySelectorAll('.dc-comment-main')].some((n) => n.textContent.includes('Looks good on phone'))`)) await p.click('.dc-comment-main', { text: 'Looks good on phone' });
      },
      async () => !!(await box(board('home', 'phone'))),
      'the Home row at Phone for the comment',
    );
    await checkSoon(() => visible('.dc-thread'), `${tag}: and the comment opens on its board`);
    check(await p.guest(`const r = doc.querySelector('${HOME_HEAD} .oc-sdk-trigger'); return !!r && r.textContent.trim() === 'Phone'`), `${tag}: the row's Show at says Phone`);
    await p.shot(`${tag}-5-comment-at-phone`);
    await p.key('Escape');
    if (!rail) await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Comments' }).catch(() => undefined);
    await fit();
    await pickSize('Laptop');
    await checkSoon(async () => !!(await box(board('home-b'))), `${tag}: Laptop again`);

    // 6. Move down: the whole row passes the flow; Undo
    await p.click(`${HOME_HEAD} .dc-label-menu`);
    await p.click(`${MENU} [role=menuitem]`, { text: 'Move down' });
    await checkSoon(async () => /Home row/.test((await noticeText()) ?? ''), `${tag}: the notice names the row (${await noticeText()})`);
    await checkSoon(async () => ((await box(board('pricing')))?.y ?? 0) < ((await box(board('home')))?.y ?? 0), `${tag}: the flow is above the row now`);
    check(await inReadingOrder(MEMBERS), `${tag}: the members kept their order`);
    await p.shot(`${tag}-6-moved`);
    await p.click('.dc-notices .dc-edit-notice .oc-sdk-btn', { text: 'Undo' });
    await checkSoon(async () => ((await box(board('home')))?.y ?? 0) < ((await box(board('pricing')))?.y ?? 0), `${tag}: Undo puts the row back on top`);

    if (!rail) {
      // 7. drag: only the first member's label drags, and the chip names the row
      await p.settle(400);
      const handles = await p.guest(`return [...doc.querySelectorAll('.dc-label[data-row-member="true"]')].filter((n) => n.dataset.draggable === 'true').map((n) => n.querySelector('.dc-label-name').textContent).join('|')`);
      check(handles.split('|').sort().join('|') === 'Home|Plans A · Monthly', `${tag}: only each row's first label is a drag handle (${handles})`);
      const handle = await p.rect('.dc-label[data-row-member="true"][data-draggable="true"] .dc-label-text', 0, 'Home, screen 1');
      const target = await p.rect(board('plan-a'));
      const downX = handle.x + 12;
      const downY = handle.y + handle.h / 2;
      const toY = target.y + target.h + 40;
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: downX, y: downY });
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: downX, y: downY, button: 'left', buttons: 1, clickCount: 1 });
      for (let step = 1; step <= 6; step += 1) await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: downX + step * 4, y: downY + ((toY - downY) * step) / 6, button: 'left', buttons: 1 });
      await p.settle(150);
      check((await text('.dc-drag-chip')) === 'Home row3 screens', `${tag}: the chip names the row (${await text('.dc-drag-chip')})`);
      check((await p.guest(`return doc.querySelectorAll('.dc-board[data-dragging="true"]').length`)) === 3, `${tag}: all three members are lifted`);
      await p.shot(`${tag}-7-drag`);
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: downX + 24, y: toY, button: 'left', buttons: 0, clickCount: 1 });
      await checkSoon(async () => /Home row/.test((await noticeText()) ?? ''), `${tag}: the drop says the row moved (${await noticeText()})`);
      await checkSoon(async () => ((await box(board('plan-a')))?.y ?? 0) < ((await box(board('home')))?.y ?? 0), `${tag}: the row is below Plans`);
      await p.click('.dc-notices .dc-edit-notice .oc-sdk-btn', { text: 'Undo' });
      await checkSoon(async () => ((await box(board('home')))?.y ?? 0) < ((await box(board('plan-a')))?.y ?? 0), `${tag}: Undo puts it back`);
    } else {
      check(await p.guest(`return [...doc.querySelectorAll('.dc-label[data-row-member="true"]')].every((n) => n.dataset.draggable !== 'true')`), `${tag}: the rail does not drag`);
    }

    // 8. Duplicate a member: the copy joins the row right after it
    await p.settle(300);
    await p.click(memberMenu('Home B · Editorial'));
    await p.click(`${MENU} [role=menuitem]`, { text: 'Duplicate' });
    await checkSoon(async () => (await title()) === 'Home · 4 screens', `${tag}: the copy joins the row (${await title()})`);
    await checkSoon(async () => (await noticeText()) === 'Duplicated Home B · Editorial', `${tag}: the notice says "Duplicated Home B · Editorial" (${await noticeText()})`);
    check((await memberNames()).includes('Home B · Editorial copy, screen 3 of 4 in row Home'), `${tag}: the copy sits next to its original (${await memberNames()})`);
    await p.shot(`${tag}-8-duplicated`);
    await p.click('.dc-notices .dc-edit-notice .oc-sdk-btn', { text: 'Undo' });
    await checkSoon(async () => (await title()) === 'Home · 3 screens', `${tag}: Undo takes the copy away`);

    // 9. Move to trash down to one member: Plans is a normal row, and the band says why; Undo brings the row back
    await p.settle(300);
    // On the rail the minimap floats over the bottom right of the wall. If it lies on this ⋯, put it away as a user would.
    const underMap = await p.guest(`const n = doc.querySelector(${q(memberMenu('Plans B · Yearly'))}); if (!n) return false; const r = n.getBoundingClientRect(); return !!doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('.dc-minimap')`);
    if (underMap) {
      await p.click('.dc-minimap [aria-label="Hide the minimap"]');
      await p.settle(200);
    }
    await p.click(memberMenu('Plans B · Yearly'));
    await p.click(`${MENU} [role=menuitem]`, { text: 'Move to trash' });
    await checkSoon(async () => (await headCount(ROW_HEAD)) === 1, `${tag}: one member left is no row`);
    check(!!(await box(board('plan-a'))) && !!(await box(board('plan-a', 'phone'))), `${tag}: Plans A is a normal row again, at both sizes`);
    await p.guest(`win.__dcFake.setWarnings(${q(SLUG)}, [{ code: 'row-single-screen', field: 'screens[5].row', message: 'Row "Plans" has only one screen, so it shows as a normal screen. Add the other screens or remove the mark.' }])`);
    await checkSoon(async () => ((await text('.dc-warnings')) ?? '').includes('Row "Plans" has only one screen'), `${tag}: the band says why`);
    await p.shot(`${tag}-9-one-member`);
    await p.click('.dc-notices .dc-edit-notice .oc-sdk-btn', { text: 'Undo' });
    await checkSoon(async () => (await p.guest(`return doc.querySelectorAll(${q(ROW_HEAD)}).length`)) === 2, `${tag}: Undo brings the Plans row back (${await heads()})`);
    await p.shot(`${tag}-9-undone`);
    await p.guest(`win.__dcFake.setWarnings(${q(SLUG)}, [])`);

    // 10. a paused row: Home B gets directions, the row shows as rows with the muted line; Keep brings it back
    await p.guest(`win.__dcFake.setWarnings(${q(SLUG)}, [{ code: 'row-paused', field: 'screens[1].row', message: 'Row "Home" shows as separate rows while screen "home-b" has directions. It comes back when the user keeps one.' }])`);
    await p.guest(`win.__dcFake.addDirections(${q(SLUG)}, 'home-b', 2, 2)`);
    await checkSoon(async () => !(await visible(HOME_HEAD)) && (await p.guest(`return doc.querySelectorAll('.dc-direction-head[data-kind="directions"]').length`)) === 1, `${tag}: the row pauses into rows`);
    await fit();
    check(!!(await box(board('home', 'phone'))), `${tag}: Home is an ordinary row again, at both sizes`);
    const pausedLine = 'Part of the Home row, shown as rows until you keep a direction.';
    check(await p.guest(`return [...doc.querySelectorAll('.dc-row-paused')].some((n) => n.textContent === ${q(pausedLine)})`), `${tag}: Home B's direction header has the paused line`);
    check(!((await text('.dc-warnings')) ?? '').includes('separate rows'), `${tag}: the band leaves the paused note to the wall`);
    await p.guest(`const t = [...doc.querySelectorAll('.dc-label[data-direction="true"] .dc-label-text')].find((n) => n.title.startsWith('Current')); t.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    await checkSoon(async () => (await count('.dc-row-paused')) === 1, `${tag}: the paused line shows once the row is zoomed in`);
    await p.shot(`${tag}-10-paused`);
    await fit();
    if (rail) {
      // The rail's labels are small at Fit: zoom in on B (a double-click on its label), then use its ⋯.
      await p.guest(`const t = [...doc.querySelectorAll('.dc-label[data-direction="true"] .dc-label-text')].find((n) => n.title.startsWith('B ')); t.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
      await p.settle(600);
      await p.click('.dc-label-menu[aria-label^="Actions for B"]');
      await p.click(`${MENU} [role=menuitem]`, { text: 'Keep this one' });
    } else await p.click('.dc-label-keep[aria-label^="Keep this one: direction B"]');
    await checkSoon(async () => (await title()) === 'Home · 3 screens', `${tag}: keeping B brings the row back`);
    await p.guest(`win.__dcFake.setWarnings(${q(SLUG)}, [])`);
    check((await memberNames()).startsWith('Home, screen 1 of 3 in row Home|Home B · Editorial, screen 2 of 3'), `${tag}: Home B is the second member again (${await memberNames()})`);
    check(await inReadingOrder(MEMBERS), `${tag}: and the boards read in that order`);

    // 11. a full row (20 members, ROW_SCREENS_MAX) with rowColumns 4: lines of 4 on the page, 2 per line on the rail; Duplicate off with the cap reason
    const tabs = Array.from({ length: 20 }, (_, n) => `{ id: 'tab-${n + 1}', title: 'Tab ${n + 1}' }`).join(', ');
    await p.guest(`win.__dcFake.addRow(${q(SLUG)}, 'Tabs', [${tabs}], 20, 4)`);
    const TABS_HEAD = `${ROW_HEAD}[data-row-head="tab-1"]`;
    await checkSoon(async () => (await title(TABS_HEAD)) === 'Tabs · 20 screens', `${tag}: twenty members (${await title(TABS_HEAD)})`);
    // Focus the Tabs row: double-click its first label, as a user would.
    await p.guest(`const t = [...doc.querySelectorAll('.dc-label[data-row-member="true"] .dc-label-text')].find((n) => n.title.startsWith('Tab 1,')); t.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    await p.settle(600);
    const tops = await p.guest(`return Array.from({ length: 20 }, (_, n) => doc.querySelector('.dc-board[data-board="tab-' + (n + 1) + '@laptop"]')?.getBoundingClientRect().top ?? null)`);
    const lines = new Set(tops.map((y) => Math.round(y ?? -1))).size;
    check(lines === (rail ? 10 : 5), `${tag}: ${rail ? '2 per line on the rail (10 lines)' : 'rowColumns 4 makes 5 lines on the page'} (${lines} lines)`);
    await fit();
    check(await noOverflow(), `${tag}: no horizontal overflow`);
    await p.shot(`${tag}-11-full`);
    const onScreen = await p.guest(`const w = doc.querySelector('.dc-wall').getBoundingClientRect(); const b = [...doc.querySelectorAll('.dc-label-menu[aria-label^="Actions for Tab "]')].find((n) => { const r = n.getBoundingClientRect(); return !n.hidden && r.width > 0 && r.left >= w.left && r.right <= w.right && r.top >= w.top && r.bottom <= w.bottom; }); return b?.getAttribute('aria-label') ?? null`);
    check(onScreen !== null, `${tag}: a member's ⋯ is on screen (${onScreen})`);
    await p.click(`.dc-label-menu[aria-label=${q(onScreen ?? '')}]`);
    await p.waitFor(`return !!doc.querySelector(${q(MENU)})`, 'a member menu');
    check((await reasonOf('duplicate')) === 'A row holds up to 20 screens.', `${tag}: Duplicate is off with "A row holds up to 20 screens." (${await reasonOf('duplicate')})`);
    await p.shot(`${tag}-11-cap`);
    await closeMenu();
    await p.close();
  }
};
