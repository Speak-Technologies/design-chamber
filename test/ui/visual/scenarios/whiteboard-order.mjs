// Visual scenario for stacking order on a whiteboard (bring to front, bring forward, send backward, send to back), on
// the real board editor over the fake service, driven with real mouse and key presses:
//   menu     Order in the selected item's toolbar, four entries with their keys; each move lands in the file and is one
//            Undo step
//   keys     ] [ Ctrl+] Ctrl+[, AltGr typing the bracket, "Nothing is in front of this.", brackets are text while typing
//   section  brought to front with its notes and the arrow between them; a note sent to back stays above its section
//   locked   the menu entries are off and say why
//   rail     the button and its menu at 320 and 480 px
// Light and dark.

const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';

const sticky = (id, x, y, text, color, more = {}) => ({ id, type: 'sticky', x, y, w: 200, h: 200, text, color, ...more });

const BOARD = {
  schema: 'design-chamber/board@1',
  pages: [
    {
      id: 'p_order',
      title: 'Order',
      items: [
        sticky('bk', 0, 0, 'Back note', 'yellow'),
        sticky('mid', 90, 70, 'Middle note', 'green'),
        sticky('tp', 180, 140, 'Top note', 'blue'),
        sticky('lk', 0, 440, 'Locked note', 'gray', { lock: true }),
        { id: 'sec', type: 'section', x: 460, y: 0, w: 640, h: 520, title: 'This week', color: 'green' },
        sticky('m1', 500, 70, 'First task', 'pink', { in: 'sec' }),
        sticky('m2', 590, 160, 'Second task', 'orange', { in: 'sec' }),
        sticky('m3', 860, 290, 'Third task', 'purple', { in: 'sec' }),
        { id: 'other', type: 'section', x: 760, y: 60, w: 560, h: 420, title: 'Later', color: 'blue' },
        { id: 'link', type: 'connector', from: { item: 'm1' }, to: { item: 'm3' }, route: 'straight', heads: { start: 'none', end: 'arrow' } },
      ],
    },
  ],
};
const START = BOARD.pages[0].items.map((item) => item.id).join(' ');

const VK = { ']': 221, '[': 219, z: 90, Escape: 27 };
const CODE = { ']': 'BracketRight', '[': 'BracketLeft', z: 'KeyZ', Escape: 'Escape' };

export const run = async ({ openPage, check, checkSoon, sleep }) => {
  const open = async (surface, width, height, theme, label) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' } });
    await p.host(`${ITEM}.seed(); ${ITEM}.seedOrganise(); ${ITEM}.agentWrite('align-board', ${JSON.stringify(JSON.stringify(BOARD))}); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"align-board\\"]")', 'the board in the library');
    await p.click('[data-slug="align-board"] button');
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', 'the board to load');
    await sleep(400);
    await p.guest(`${ED}.view.fit('page'); return true`);
    await sleep(500);
    return p;
  };

  const order = async (p) => (await p.host(`${ITEM}.board('align-board')`)).pages[0].items.map((item) => item.id).join(' ');
  const saved = async (p, what) => {
    await sleep(150);
    await checkSoon(async () => (await p.guest(`return ${ED}.doc.state().pending`)) === 0, `${what}: saved`);
  };
  const selection = (p) => p.guest(`return ${ED}.view.selection().join(' ')`);
  /** A real click at a board point. */
  const clickBoard = async (p, x, y) => {
    const surface = await p.rect('.dc-wb-surface');
    const at = await p.guest(`return ${ED}.view.toScreen({ x: ${x}, y: ${y} })`);
    await p.clickAt(surface.x + at.x, surface.y + at.y);
    await sleep(250);
  };
  const pickAt = async (p, x, y, id, tag) => {
    await p.key('Escape', { focus: '.dc-wb-surface' });
    await clickBoard(p, x, y);
    check((await selection(p)) === id, `${tag}: a click selects ${id} (${await selection(p)})`);
  };
  const press = async (p, key, { ctrl = false, alt = false, code = CODE[key], keyName = key } = {}) => {
    await p.guest('doc.querySelector(".dc-wb-surface").focus(); return true');
    const modifiers = (alt ? 1 : 0) | (ctrl ? 2 : 0);
    const event = { key: keyName, code, modifiers, windowsVirtualKeyCode: VK[key] };
    await p.send('Input.dispatchKeyEvent', { type: ctrl || alt ? 'rawKeyDown' : 'keyDown', ...event, ...(ctrl || alt ? {} : { text: keyName }) });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
    await sleep(350);
  };
  const undo = async (p, tag) => {
    await press(p, 'z', { ctrl: true });
    await saved(p, `${tag}: undo`);
  };
  const said = (p) => p.guest('return [...doc.querySelectorAll("[aria-live], .dc-wb-notice, .dc-wb-frame-notices *")].map((n) => n.textContent).join(" | ")');
  const orderButton = '.dc-wb-fmt[data-key="order"]';
  const openMenu = async (p) => {
    await p.waitFor(`return !!doc.querySelector('${orderButton}')`, 'the Order button');
    await p.click(orderButton);
    await p.waitFor('return !!doc.querySelector(".dc-popup[role=menu]")', 'the Order menu');
    await sleep(250);
  };
  const menuRows = (p) => p.guest('return [...doc.querySelectorAll(".dc-popup [role=menuitem]")].map((n) => [n.textContent, n.getAttribute("aria-disabled")])');
  const pickMenu = async (p, name) => {
    await openMenu(p);
    await p.click('.dc-popup [role="menuitem"]', { text: name });
    await sleep(400);
  };
  const is = async (p, expected, what) => {
    const now = await order(p);
    check(now === expected, `${what} (${now})`);
  };

  for (const theme of ['light', 'dark']) {
    const tag = `page-1400-${theme}-wb-order`;
    console.log(tag);
    const p = await open('page', 1400, 900, theme, tag);
    await p.shot(`${tag}-01-start`);

    // ---------------------------------------------------------- menu
    await pickAt(p, 30, 30, 'bk', tag);
    await openMenu(p);
    const rows = await menuRows(p);
    check(rows.length === 4 && rows.every(([, off]) => off !== 'true'), `${tag}: the menu has four entries, all on (${rows.map(([t]) => t).join(', ')})`);
    check(/Bring to front\]/.test(rows[0][0]) && /Send to back\[/.test(rows[3][0]) && /Ctrl\+\]/.test(rows[1][0]), `${tag}: the entries show their keys`);
    await p.shot(`${tag}-02-menu`);
    await p.key('Escape');

    await pickMenu(p, 'Bring to front');
    await saved(p, `${tag}: front`);
    await is(p, 'mid tp lk sec m1 m2 m3 other link bk', `${tag}: Bring to front puts the note last`);
    check(/Brought to the front\./.test(await said(p)), `${tag}: it is announced`);
    await p.shot(`${tag}-03-front`);
    await undo(p, tag);
    await is(p, START, `${tag}: one Undo puts it back`);

    await pickAt(p, 30, 30, 'bk', tag);
    await pickMenu(p, 'Bring forward');
    await saved(p, `${tag}: forward`);
    await is(p, 'mid bk tp lk sec m1 m2 m3 other link', `${tag}: Bring forward steps past one overlapping note`);
    await pickMenu(p, 'Send backward');
    await saved(p, `${tag}: backward`);
    await is(p, START, `${tag}: Send backward steps back`);

    // ---------------------------------------------------------- keys
    await pickAt(p, 30, 30, 'bk', tag);
    await press(p, ']');
    await saved(p, `${tag}: ]`);
    await is(p, 'mid tp lk sec m1 m2 m3 other link bk', `${tag}: ] brings to front`);
    await press(p, '[');
    await saved(p, `${tag}: [`);
    await is(p, START, `${tag}: [ sends to back`);
    await press(p, ']', { ctrl: true });
    await saved(p, `${tag}: Ctrl+]`);
    await is(p, 'mid bk tp lk sec m1 m2 m3 other link', `${tag}: Ctrl+] brings forward`);
    await press(p, '[', { ctrl: true });
    await saved(p, `${tag}: Ctrl+[`);
    await is(p, START, `${tag}: Ctrl+[ sends backward`);
    // AltGr on Windows: Ctrl and Alt are both down and the key is a number, but it types a bracket.
    await press(p, ']', { ctrl: true, alt: true, code: 'Digit9' });
    await saved(p, `${tag}: AltGr ]`);
    await is(p, 'mid tp lk sec m1 m2 m3 other link bk', `${tag}: a bracket typed with AltGr brings to front`);
    await press(p, ']');
    check(/Nothing is in front of this\./.test(await said(p)), `${tag}: at the front it says nothing is in front`);
    await p.shot(`${tag}-04-nothing-in-front`);
    await undo(p, tag);
    await is(p, START, `${tag}: and the press that did nothing is not an Undo step`);

    // ---------------------------------------------------------- section
    await pickAt(p, 480, 480, 'sec', tag);
    await p.shot(`${tag}-05-section-under`);
    await press(p, ']');
    await saved(p, `${tag}: section front`);
    check(!/Nothing is in front of this/.test(await p.guest('return doc.querySelector(".dc-wb-frame").textContent')), `${tag}: the old sentence is gone once a move works`);
    await is(p, 'bk mid tp lk other sec m1 m2 m3 link', `${tag}: the section comes to the front with its notes and their arrow`);
    await p.shot(`${tag}-06-section-front`);
    await press(p, '[');
    await saved(p, `${tag}: section back`);
    await is(p, 'sec m1 m2 m3 bk mid tp lk other link', `${tag}: the section goes to the back in one piece`);
    check(!/to the front/.test(await p.guest('return doc.querySelector(".dc-wb-frame").textContent')), `${tag}: no sentence about an earlier move is left on screen`);
    await p.shot(`${tag}-07-section-back`);
    await undo(p, tag);
    await undo(p, tag);
    await is(p, START, `${tag}: two Undos put the section back`);

    await pickAt(p, 610, 340, 'm2', tag);
    await press(p, '[');
    await saved(p, `${tag}: member back`);
    await is(p, 'bk mid tp lk sec m2 m1 m3 other link', `${tag}: a note sent to back stays above its section`);
    await p.shot(`${tag}-08-member-back`);
    await undo(p, tag);

    // ---------------------------------------------------------- locked
    await pickAt(p, 60, 520, 'lk', tag);
    await openMenu(p);
    const locked = await menuRows(p);
    check(locked.length === 4 && locked.every(([, off]) => off === 'true'), `${tag}: a locked note has the four entries off`);
    check(/This item is locked\. Unlock it first\./.test(await p.guest('return doc.querySelector(".dc-popup[role=menu]").textContent')), `${tag}: and the menu says why once`);
    await p.shot(`${tag}-09-locked`);
    await p.key('Escape');
    await press(p, ']');
    check(/This item is locked\. Unlock it first\./.test(await said(p)), `${tag}: the key says why`);
    await is(p, START, `${tag}: and nothing moves`);

    // ---------------------------------------------------------- typing
    await pickAt(p, 30, 30, 'bk', tag);
    const surface = await p.rect('.dc-wb-surface');
    const at = await p.guest(`return ${ED}.view.toScreen({ x: 40, y: 40 })`);
    for (const clickCount of [1, 2]) {
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: surface.x + at.x, y: surface.y + at.y, button: 'left', buttons: 1, clickCount });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: surface.x + at.x, y: surface.y + at.y, button: 'left', buttons: 0, clickCount });
    }
    await p.waitFor('return doc.activeElement?.tagName === "TEXTAREA" || !!doc.activeElement?.isContentEditable', 'the text editor');
    await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ']', code: 'BracketRight', text: ']', windowsVirtualKeyCode: 221 });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ']', code: 'BracketRight', windowsVirtualKeyCode: 221 });
    await sleep(250);
    check(/\]/.test(await p.guest('const a = doc.activeElement; return a.value ?? a.textContent')), `${tag}: while typing a bracket is text`);
    await is(p, START, `${tag}: and the order is unchanged`);
    await p.close();
  }

  // ------------------------------------------------------------ rail
  for (const theme of ['light', 'dark']) {
    for (const width of [320, 480]) {
      const tag = `rail-${width}-${theme}-wb-order`;
      console.log(tag);
      const p = await open('panel', width, 760, theme, tag);
      await pickAt(p, 30, 30, 'bk', tag);
      await p.waitFor(`return !!doc.querySelector('${orderButton}')`, 'the Order button');
      await p.guest(`doc.querySelector('${orderButton}').scrollIntoView({ inline: 'nearest', block: 'nearest' }); return true`);
      await sleep(300);
      await p.shot(`${tag}-01-toolbar`);
      await openMenu(p);
      await p.shot(`${tag}-02-menu`);
      const box = await p.guest('const r = doc.querySelector(".dc-popup[role=menu]").getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: window.innerWidth, h: window.innerHeight }');
      check(box.l >= 0 && box.r <= box.w + 1 && box.t >= 0 && box.b <= box.h + 1, `${tag}: the menu is inside the panel`);
      await p.click('.dc-popup [role="menuitem"]', { text: 'Bring to front' });
      await saved(p, `${tag}: front`);
      await is(p, 'mid tp lk sec m1 m2 m3 other link bk', `${tag}: Bring to front works in the rail`);
      await p.shot(`${tag}-03-front`);
      await p.close();
    }
  }
};
