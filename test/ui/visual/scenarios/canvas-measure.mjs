// Gaps inside a screen while Alt is held (documentation/specs/borrowed-features.md, item 4), with the real mouse and keys on a
// screen whose CSS distances are known: the gaps to another part, the insets inside the part that holds it, over the part itself
// the insets to its parent, at three zooms and in a scrolled page. Lines go when Alt is let go, the window loses focus, the
// camera or the frame moves, an arrow key is pressed, and never for a board on its own or a part on another board.

const VARIANTS = [
  ['page', 1400, 'dark'],
  ['page', 1400, 'light'],
  ['rail', 320, 'dark'],
  ['rail', 320, 'light'],
];

const SLUG = 'coffee-subscription';
const VALUES = '.dc-measure:not([hidden]) .dc-measure-value';
// Boxes in CSS px of the screen. In #panel (600x300): #a (40,30 120x60), #b 50 px to its right, #c diagonally below it (170 px
// across and 60 px down), #tiny (10,10 40x20) inside #a.
const DESIGN = `<!doctype html><html><head><style>
body{margin:0;height:2400px;font:28px sans-serif;background:#fff;color:#123}
div{position:absolute;box-sizing:border-box}
#panel{left:40px;top:40px;width:600px;height:300px;background:#eef2ff}
#a{left:40px;top:30px;width:120px;height:60px;background:#c7d2fe}
#tiny{left:10px;top:10px;width:40px;height:20px;background:#a5b4fc}
#b{left:210px;top:30px;width:100px;height:60px;background:#bbf7d0}
#c{left:330px;top:150px;width:100px;height:50px;background:#fde68a}
#low{left:80px;top:1300px;width:800px;height:400px;background:#eef2ff}
#d{left:60px;top:50px;width:200px;height:120px;background:#c7d2fe}
#e{left:330px;top:50px;width:200px;height:120px;background:#bbf7d0}
</style></head><body>
<div id="panel"><div id="a"><div id="tiny"></div></div><div id="b"></div><div id="c"></div></div>
<div id="low"><div id="d"></div><div id="e"></div></div>
</body></html>`;

export const run = async ({ openPage, check, checkSoon, listReady, thumbsReady, wallReady }) => {
  const only = process.env.DC_MEASURE_ONLY ? new RegExp(process.env.DC_MEASURE_ONLY) : null;
  for (const [kind, width, theme] of VARIANTS) {
    if (only && !only.test(`${kind}-${width}-${theme}`)) continue;
    const rail = kind === 'rail';
    // The rail keeps only a few screens loaded: the second row is the one that is live when it opens.
    const HOME = `.dc-board[data-board="${rail ? 'pricing' : 'home'}@laptop"]`;
    const tag = `${kind}-${width}-${theme}-measure`;
    console.log(tag);
    const p = await openPage({ width, height: rail ? 780 : 900, surface: rail ? 'panel' : 'page', theme, label: tag });
    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p);
    await thumbsReady(p);
    await p.route('GET /designs/:slug/render/chunk', { body: DESIGN });
    await p.click(rail ? `.dc-row[data-slug="${SLUG}"] .dc-row-main` : `.dc-card[data-slug="${SLUG}"] .dc-card-main`);
    await wallReady(p, 2);
    await p.settle(800);

    const values = () => p.guest(`return [...doc.querySelectorAll('${VALUES}')].map((n) => parseInt(n.textContent, 10)).sort((a, b) => a - b).join(' ')`);
    const nothing = () => p.guest(`const n = doc.querySelector('.dc-measure'); return !n || n.hidden`);
    const press = (type, key = 'Alt', code = 'AltLeft', vk = 18, modifiers = 1) => p.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, modifiers: type === 'keyUp' && key === 'Alt' ? 0 : modifiers });
    const altDown = () => press('rawKeyDown');
    const altUp = () => press('keyUp');
    /** A node's box as it is. Not `p.rect`: that one scrolls the node into view, which would move the wall itself. */
    const boxOf = (selector) => p.guest(`const r = doc.querySelector('${selector}').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }`);
    /** A point of the screen's own CSS px, as a client point. */
    const at = async (x, y, board = HOME) => {
      const r = await boxOf(board);
      const scale = r.w / 1280;
      return { x: r.x + x * scale, y: r.y + y * scale };
    };
    const move = async (x, y, { alt = true, board = HOME } = {}) => {
      const to = await at(x, y, board);
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: to.x, y: to.y, modifiers: alt ? 1 : 0 });
      await p.settle(120);
    };
    const expect = async (want, what) => checkSoon(async () => (await values()) === want, `${tag}: ${what}: ${want || 'nothing'} (got "${await values()}")`);
    /** Press a part of the screen (the pick), then park the pointer on empty screen. */
    const pick = async (x, y) => {
      await p.guest('win.document.activeElement?.blur(); return true');
      const to = await at(x, y);
      await p.clickAt(to.x, to.y);
      await p.settle(900);
      await p.waitFor('return !!doc.querySelector(".dc-composer")', 'the comment card for the pick').catch(async (error) => {
        await p.shot(`${tag}-failed-pick`);
        throw error;
      });
      await p.settle(300);
    };

    // Screen coordinates of the fixture: #panel at (40,40), so #a is 80..200 x 70..130, #b 250..350, #c 370..470 x 190..240.
    // The points keep clear of the comment card under the pick, also at 200%.
    const A = [180, 120];
    const B = [300, 100];
    const C = [450, 220];
    const PANEL = [520, 250];
    const TINY = [100, 90];

    const zooms = rail ? [['fit', 0]] : [['100%', 0], ['200%', 3], ['25%', -6]];
    for (const [zoomName, steps] of zooms) {
      if (!rail) {
        await p.click('.dc-zoom-label');
        await p.settle(200);
        for (let i = 0; i < Math.abs(steps); i += 1) await p.click(steps > 0 ? '.dc-toolbar [aria-label="Zoom in"]' : '.dc-toolbar [aria-label="Zoom out"]', { wait: 60 });
        // Bring the top left of the home screen into view, clear of the card: pan with the wheel.
        for (let i = 0; i < 6; i += 1) {
          const r = await boxOf(HOME);
          const wall = await boxOf('.dc-wall');
          const dx = r.x - (wall.x + 60);
          const dy = r.y - (wall.y + 60);
          if (Math.abs(dx) < 4 && Math.abs(dy) < 4) break;
          await p.wheel(wall.x + wall.w / 2, wall.y + wall.h / 2, dx, dy);
          await p.settle(150);
        }
        await p.settle(400);
      }
      await pick(...A);
      await move(...B, { alt: false });
      await expect('', 'without Alt there are no lines');
      await altDown();
      await move(...B);
      await expect('50', `${zoomName}: the gap to the part beside it`);
      check(await p.guest(`const c = doc.querySelector('.dc-composer'); return getComputedStyle(c).pointerEvents === 'none' && Number(getComputedStyle(c).opacity) < 0.5`), `${tag}: the comment card steps back while measuring`);
      check(await p.guest(`return !!doc.querySelector('.dc-measure-outline') && doc.querySelector('.dc-measure').getAttribute('aria-hidden') === 'true'`), `${tag}: the other part is outlined, and the drawing is hidden from a screen reader`);
      if (zoomName !== '25%' || rail) await p.shot(`${tag}-${zoomName.replace('%', '')}-1-gap`);
      await move(...C);
      await expect('60 170', `${zoomName}: both gaps to a part diagonally below`);
      await move(...PANEL);
      await expect('30 40 210 440', `${zoomName}: the insets inside the part that holds it`);
      check(await p.guest(`const b = [...doc.querySelectorAll('${VALUES}')].map((n) => n.getBoundingClientRect()); return b.every((a, i) => b.every((c, j) => i === j || a.right <= c.left || c.right <= a.left || a.bottom <= c.top || c.bottom <= a.top))`), `${tag}: ${zoomName}: no number covers another`);
      await p.shot(`${tag}-${zoomName.replace('%', '')}-2-insets`);
      await move(...A);
      await expect('30 40 210 440', `${zoomName}: over the part itself, out to its parent`);
      await move(...TINY);
      await expect('10 10 30 70', `${zoomName}: over a part inside it, that part's insets`);
      await altUp();
      await expect('', `${zoomName}: letting Alt go takes the lines away`);
      await p.key('Escape', { focus: '.dc-composer textarea' });
      await checkSoon(async () => (await p.guest('return !doc.querySelector(".dc-composer")')) === true, `${tag}: the card closes`);
    }

    // ---------------------------------------------------------------- ways the lines go
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' }).catch(() => p.click('.dc-zoom-label'));
    await p.settle(500);
    await pick(...A);
    await altDown();
    await move(...B);
    await expect('50', 'lines before the window loses focus');
    await p.guest(`win.dispatchEvent(new win.Event('blur')); return true`);
    await expect('', 'the window losing focus takes them away');
    await altUp();
    await altDown();
    await move(...B);
    await expect('50', 'and they come back with Alt');
    // Alt pressed while the pointer is already there.
    await altUp();
    await move(...C, { alt: false });
    await altDown();
    await expect('60 170', 'pressing Alt with the pointer still shows them');
    // Last on this screen: Alt and an arrow is the shortcut that moves the part, so the screen loads again.
    await press('rawKeyDown', 'ArrowRight', 'ArrowRight', 39);
    await press('keyUp', 'ArrowRight', 'ArrowRight', 39);
    await expect('', 'an arrow key takes them away');
    await move(...B);
    await expect('', 'and they stay away until Alt is let go');
    await altUp();
    await p.settle(900);
    await pick(...A);
    await altDown();
    await move(...C);
    await expect('60 170', 'after picking again');
    const wallAt = await boxOf('.dc-wall');
    await p.wheel(wallAt.x + wallAt.w / 2, wallAt.y + wallAt.h / 2, 0, 40);
    await expect('', 'moving the camera takes them away');
    await altUp();

    if (!rail) {
      // Another board is another document; with no part picked, the gaps between boards are as before.
      await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' }).catch(() => undefined);
      await p.settle(500);
      await p.key('Escape', { focus: '.dc-wall' });
      await p.settle(300);
      await pick(...A);
      await altDown();
      await move(300, 200, { board: '.dc-board[data-board="pricing@laptop"]' });
      await p.settle(300);
      await expect('', 'a part on another board: nothing');
      check((await nothing()) === true, `${tag}: nothing is drawn over the other board`);
      await altUp();
      await p.key('Escape', { focus: '.dc-composer textarea' });
      await p.settle(300);
      const label = await boxOf(HOME);
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: label.x + 5, y: label.y + 5, modifiers: 8 });
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: label.x + label.w - 20, y: label.y + label.h - 20, button: 'left', buttons: 1, clickCount: 1, modifiers: 8 });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: label.x + label.w - 20, y: label.y + label.h - 20, button: 'left', buttons: 0, clickCount: 1, modifiers: 8 });
      await checkSoon(() => p.guest(`return doc.querySelector('${HOME}').dataset.picked === 'true'`), `${tag}: Shift+click selects the board`);
      await altDown();
      await move(300, 200, { board: '.dc-board[data-board="pricing@laptop"]' });
      await checkSoon(() => p.guest(`return [...doc.querySelectorAll('.dc-arrange-layer .dc-distance')].some((n) => !n.hidden && n.getClientRects().length > 0)`), `${tag}: with only boards selected, Alt still measures between boards`);
      await p.shot(`${tag}-3-boards`);
      await altUp();
    }
    check(await p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth'), `${tag}: no horizontal overflow`);
    await p.close();
  }

  // ---------------------------------------------------------------- a scrolled page design
  for (const theme of ['dark', 'light']) {
    if (only && !only.test(`scrolled-${theme}`)) continue;
    const tag = `page-1400-${theme}-measure-scrolled`;
    console.log(tag);
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme, label: tag });
    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p);
    await p.route('GET /designs/:slug/render/chunk', { body: DESIGN });
    await p.click('.dc-card[data-slug="northwind-pricing"] .dc-card-main');
    await wallReady(p, 1);
    await p.settle(800);
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Comment' });
    await p.settle(300);
    const frame = () => p.guest(`const r = doc.querySelector('.dc-board iframe').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }`);
    const at = async (x, y) => {
      const r = await frame();
      return { x: r.x + x, y: r.y + y };
    };
    const values = () => p.guest(`return [...doc.querySelectorAll('${VALUES}')].map((n) => parseInt(n.textContent, 10)).sort((a, b) => a - b).join(' ')`);
    const altKey = (type) => p.send('Input.dispatchKeyEvent', { type, key: 'Alt', code: 'AltLeft', windowsVirtualKeyCode: 18, modifiers: type === 'keyUp' ? 0 : 1 });
    const move = async (x, y) => {
      const to = await at(x, y);
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: to.x, y: to.y, modifiers: 1 });
      await p.settle(150);
    };
    const hover = await at(600, 300);
    // Scroll the design 1150 px down, then #d is at screen y 1300+50-1150 = 200.
    await p.wheel(hover.x, hover.y, 0, 1150);
    await p.settle(700);
    const d = await at(80 + 60 + 100, 1300 + 50 + 60 - 1150);
    await p.clickAt(d.x, d.y);
    await p.waitFor('return !!doc.querySelector(".dc-composer")', 'the card');
    await p.settle(300);
    await altKey('rawKeyDown');
    await move(80 + 330 + 100, 1300 + 50 + 60 - 1150);
    await checkSoon(async () => (await values()) === '70', `${tag}: the gap in a scrolled page is the CSS distance (got "${await values()}")`);
    await p.shot(`${tag}-1-gap`);
    // The design scrolls under the lines: they go.
    const still = await at(600, 500);
    await p.wheel(still.x, still.y, 0, 60);
    await checkSoon(async () => (await values()) === '', `${tag}: scrolling the frame takes the lines away (got "${await values()}")`);
    await altKey('keyUp');
    await p.close();
  }
};
