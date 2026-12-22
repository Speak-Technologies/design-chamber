// Visual scenario for the whiteboard's layers list, on the real board editor over the fake service, driven with real
// mouse, key and touch presses:
//   list     the Layers button opens the panel (beside the board on the page, a bottom sheet on the rail and phone),
//            front first, what a section or group holds under it; a click selects and brings into view, Shift adds, a
//            selection on the board marks and reveals its row
//   toggles  hide and lock are one Undo step each; a hidden item is not drawn, clicked or picked by Ctrl+A; a section
//            that hides what it holds is its title and a count, and carries it when moved
//   names    F2 and double click rename, Enter saves, Esc cancels, empty goes back to the automatic name
//   order    drag a row, Alt+Up and Alt+Down, by keyboard alone
//   big      3,000 items stay smooth (measured)
// Light and dark.

const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';

const sticky = (id, x, y, text, color, more = {}) => ({ id, type: 'sticky', x, y, w: 200, h: 200, text, color, ...more });

const BOARD = {
  schema: 'design-chamber/board@1',
  pages: [
    {
      id: 'p_layers',
      title: 'Plans',
      items: [
        sticky('far', 2600, 1800, 'Far away idea', 'gray'),
        sticky('bk', 0, 0, 'Back note', 'yellow'),
        { id: 'sec', type: 'section', x: 460, y: 0, w: 640, h: 520, title: 'This week', color: 'green' },
        sticky('m1', 500, 70, 'First task', 'pink', { in: 'sec' }),
        sticky('m2', 760, 250, 'Second task', 'orange', { in: 'sec' }),
        { id: 'grp', type: 'group' },
        sticky('g1', 0, 300, 'Grouped one', 'blue', { in: 'grp' }),
        sticky('g2', 220, 300, 'Grouped two', 'blue', { in: 'grp' }),
        sticky('tp', 180, 120, 'Top note with a very long name that has to be cut off in a narrow panel', 'blue'),
        { id: 'link', type: 'connector', from: { item: 'm1' }, to: { item: 'm2' }, route: 'straight', heads: { start: 'none', end: 'arrow' } },
      ],
    },
  ],
};
const LIST = 'link tp grp g2 g1 sec m2 m1 bk far';

const VK = { a: 65, z: 90, F2: 113, Backspace: 8, Delete: 46, Enter: 13, Escape: 27, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, ' ': 32 };

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const open = async (surface, width, height, theme, label, board = BOARD, more = {}) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' }, ...more });
    await p.host(`${ITEM}.seed(); ${ITEM}.seedOrganise(); ${ITEM}.agentWrite('align-board', ${JSON.stringify(JSON.stringify(board))}); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"align-board\\"]")', 'the board in the library');
    await p.click('[data-slug="align-board"] button');
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', 'the board to load');
    await sleep(400);
    await p.guest(`${ED}.view.fit('page'); return true`);
    await sleep(500);
    return p;
  };

  const items = async (p) => (await p.host(`${ITEM}.board('align-board')`)).pages[0].items;
  const one = async (p, id) => (await items(p)).find((item) => item.id === id);
  const saved = async (p, what) => {
    await sleep(150);
    await checkSoon(async () => (await p.guest(`return ${ED}.doc.state().pending`)) === 0, `${what}: saved`);
  };
  const rows = (p) => p.guest('return [...doc.querySelectorAll(".dc-wl-row")].map((n) => n.dataset.id).join(" ")');
  const selection = (p) => p.guest(`return ${ED}.view.selection().join(' ')`);
  const drawn = (p, id) => p.guest(`return ${ED}.view.itemFrame('${id}') !== undefined`);
  const row = (id) => `.dc-wl-row[data-id="${id}"]`;
  const button = (id, act) => `${row(id)} [data-act="${act}"]`;
  const openLayers = async (p) => {
    await p.click('.dc-wl-trigger');
    await p.waitFor('return !!doc.querySelector(".dc-wl-row")', 'the layers rows');
    await sleep(400);
  };
  const press = async (p, key, { ctrl = false, alt = false, shift = false, code = key } = {}) => {
    const modifiers = (alt ? 1 : 0) | (ctrl ? 2 : 0) | (shift ? 8 : 0);
    const event = { key, code, modifiers, windowsVirtualKeyCode: VK[key] ?? key.toUpperCase().charCodeAt(0) };
    await p.send('Input.dispatchKeyEvent', { type: ctrl || alt ? 'rawKeyDown' : 'keyDown', ...event, ...(key === 'Enter' ? { text: '\r' } : key === ' ' ? { text: ' ' } : {}) });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
    await sleep(250);
  };
  const undo = async (p, tag) => {
    await p.click('[aria-label^="Undo"]');
    await sleep(300);
    await saved(p, `${tag}: undo`);
  };
  const focused = (p) => p.guest('const a = doc.activeElement; return a?.closest(".dc-wl-row")?.dataset.id ?? a?.className ?? null');
  const clickBoard = async (p, x, y) => {
    const surface = await p.rect('.dc-wb-surface');
    const at = await p.guest(`return ${ED}.view.toScreen({ x: ${x}, y: ${y} })`);
    await p.clickAt(surface.x + at.x, surface.y + at.y);
    await sleep(250);
  };
  /** Where a board point is in the window. */
  const at = async (p, x, y) => {
    const surface = await p.rect('.dc-wb-surface');
    const s = await p.guest(`return ${ED}.view.toScreen({ x: ${x}, y: ${y} })`);
    return { x: surface.x + s.x, y: surface.y + s.y };
  };


  // ------------------------------------------------------------ the list under pressure
  // WB_LAYERS=range runs this part alone.
  const range = async () => {
    const tag = 'page-1400-light-wb-layers-range';
    console.log(tag);
    const notes = Array.from({ length: 120 }, (_, n) => sticky(`i${n}`, (n % 10) * 220, Math.floor(n / 10) * 220, `Note ${n}`, 'yellow'));
    const long = (items) => ({ ...BOARD, pages: [{ id: 'p_long', title: 'Long', items: [{ id: 'box', type: 'section', x: -900, y: 0, w: 640, h: 520, title: 'Box', color: 'gray' }, ...items] }] });
    const write = async (p, board) => {
      await p.host(`${ITEM}.agentWrite('align-board', ${JSON.stringify(JSON.stringify(board))}); true`);
      await sleep(1100);
    };
    let p = await open('page', 1400, 900, 'light', tag, long(notes));
    await openLayers(p);
    const list = await p.rect('.dc-wl-list');
    const mid = { x: list.x + list.w / 2, y: list.y + list.h / 2 };
    /** Rows right at the top and the foot of the list: nothing of what is in view is blank. */
    const filled = () => p.guest('const l = doc.querySelector(".dc-wl-list"); const b = l.getBoundingClientRect(); return [b.top + 6, b.bottom - 6].every((y) => !!doc.elementFromPoint(b.left + b.width / 2, y)?.closest(".dc-wl-row"))');
    const top = () => p.guest('return doc.querySelector(".dc-wl-list").scrollTop');
    const field = () => p.guest('const f = doc.querySelector(".dc-wl-field"); return { there: !!f, text: f?.value ?? null, focused: !!f && doc.activeElement === f }');
    const kept = async (what) => {
      const now = await field();
      check(now.there && now.focused && now.text === 'Half typ', `${tag}: ${what}, the field keeps its words and the keyboard (${JSON.stringify(now)})`);
      check((await one(p, 'i115')).layerName === undefined, `${tag}: ${what}, nothing is saved yet (${(await one(p, 'i115')).layerName})`);
    };

    // ---------------------------------------------------------- a name half typed
    await p.click(row('i115'));
    await sleep(500);
    await press(p, 'F2');
    await p.send('Input.insertText', { text: 'Half typ' });
    await write(p, long(notes.map((item) => (item.id === 'i3' ? { ...item, text: 'Changed by the agent' } : item))));
    await kept('after the agent changes another item');
    await p.wheel(mid.x, mid.y, 0, 2400);
    await sleep(500);
    check((await top()) > 1500, `${tag}: the list scrolled away from the row being named (${await top()})`);
    check(await filled(), `${tag}: with rows all over what is in view`);
    await kept('scrolled far away');
    await p.send('Input.insertText', { text: 'e name' });
    await press(p, 'Enter');
    await saved(p, `${tag}: name`);
    check((await one(p, 'i115')).layerName === 'Half type name' && (await field()).there === false, `${tag}: Enter saves the whole name (${(await one(p, 'i115')).layerName})`);

    // The agent puts the row being named into a closed section: its name is saved once and the field goes.
    await p.guest('doc.querySelector(".dc-wl-list").scrollTop = 1e6; return true');
    await sleep(400);
    await write(p, long(notes.map((item) => (item.id === 'i0' ? { ...item, in: 'box' } : item))));
    await p.guest('doc.querySelector(".dc-wl-list").scrollTop = 1e6; return true');
    await sleep(400);
    await p.click(button('box', 'fold'));
    await p.click(row('i1'));
    await sleep(400);
    await press(p, 'F2');
    await p.send('Input.insertText', { text: 'Tucked away' });
    await write(p, long(notes.map((item) => (item.id === 'i0' || item.id === 'i1' ? { ...item, in: 'box' } : item))));
    await saved(p, `${tag}: tucked`);
    check((await field()).there === false && (await one(p, 'i1')).layerName === 'Tucked away', `${tag}: a row that leaves the list saves its name and closes (${(await one(p, 'i1')).layerName})`);
    await write(p, long(notes));

    // ---------------------------------------------------------- dragging a row
    // On a fresh page, so a field left behind above cannot stand in the way.
    await p.close();
    p = await open('page', 1400, 900, 'light', tag, long(notes));
    await openLayers(p);
    const grab = await p.rect(`${row('i118')} .dc-wl-icon`);
    const move = (x, y) => p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 });
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: grab.x + 4, y: grab.y + 4 });
    await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: grab.x + 4, y: grab.y + 4, button: 'left', buttons: 1, clickCount: 1 });
    await move(grab.x + 4, grab.y + 30);
    await move(grab.x + 4, list.y + list.h - 8);
    const one0 = await top();
    await sleep(600);
    const one1 = await top();
    check((await p.guest('return doc.querySelector(".dc-wl-list").dataset.dragging')) === 'true', `${tag}: the row is being dragged`);
    check(one1 - one0 > 100, `${tag}: a row held still at the foot of the list scrolls it (${one0} -> ${one1})`);
    await move(grab.x + 4, mid.y);
    await sleep(200);
    const stopped = await top();
    await sleep(300);
    check((await top()) === stopped, `${tag}: and it stops away from the edge`);
    // What a wheel does with the pointer still: the list scrolls and no pointer event follows.
    await p.guest('doc.querySelector(".dc-wl-list").scrollTop += 1500; return true');
    await sleep(400);
    check((await top()) > stopped + 800 && (await filled()), `${tag}: the wheel during a drag leaves no blank list (${await top()})`);
    const lined = await p.guest(`const lines = [...doc.querySelectorAll(".dc-wl-row[data-drop=before], .dc-wl-row[data-drop=after]")]; const r = lines[0]?.getBoundingClientRect(); return { n: lines.length, under: !!r && r.top <= ${mid.y} && r.bottom >= ${mid.y} }`);
    check(lined.n === 1 && lined.under, `${tag}: and the line follows to the row now under the pointer (${JSON.stringify(lined)})`);
    await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: grab.x + 4, y: mid.y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(400);
    await saved(p, `${tag}: drop`);

    // ---------------------------------------------------------- Undo and Redo from a row
    await p.guest('doc.querySelector(".dc-wl-list").scrollTop = 0; return true');
    await write(p, long(notes));
    await p.click(button('i119', 'hide'));
    await saved(p, `${tag}: hide`);
    await press(p, 'z', { ctrl: true, code: 'KeyZ' });
    await saved(p, `${tag}: undo by key`);
    check((await one(p, 'i119')).hidden === undefined, `${tag}: Ctrl+Z on a row undoes`);
    await press(p, 'z', { ctrl: true, shift: true, code: 'KeyZ' });
    await saved(p, `${tag}: redo by key`);
    check((await one(p, 'i119')).hidden === true, `${tag}: and Ctrl+Shift+Z redoes`);
    await p.close();

    // ---------------------------------------------------------- one press while a name is being typed
    for (const touch of [false, true]) {
      const at = touch ? 'phone-390-light-wb-layers-onepress' : 'page-1400-light-wb-layers-onepress';
      console.log(at);
      const q = touch ? await open('panel', PHONE.width, PHONE.height, 'light', at, long(notes), { device: PHONE.device }) : await open('page', 1400, 900, 'light', at, long(notes));
      await openLayers(q);
      await q.guest(`const d = ${ED}.doc; const apply = d.apply; win.__saves = []; d.apply = (ops, label, how) => { win.__saves.push(label); return apply(ops, label, how); }; return true`);
      const saves = () => q.guest('return win.__saves.splice(0)');
      /** One real press and release, by mouse or by finger. */
      const press1 = async (selector) => {
        if (!touch) await q.click(selector);
        else {
          const r = await q.rect(selector);
          await q.tap(r.x + r.w / 2, r.y + r.h / 2);
        }
        await sleep(700);
      };
      const nameRow = async (id, text) => {
        await press1(`${row(id)} .dc-wl-icon`);
        await press(q, 'F2');
        await q.send('Input.insertText', { text });
        await saves();
      };

      await nameRow('i119', 'First name');
      await press1(`${row('i117')} .dc-wl-icon`);
      await saved(q, `${at}: pick away`);
      const picked = await q.guest(`return ${ED}.view.selection()`);
      check(JSON.stringify(picked) === '["i117"]', `${at}: one press on another row selects it (${JSON.stringify(picked)})`);
      const first = await saves();
      check((await one(q, 'i119')).layerName === 'First name' && JSON.stringify(first) === '["Rename layer"]', `${at}: and the name is saved once (${JSON.stringify(first)})`);
      check((await q.guest('return !!doc.querySelector(".dc-wl-field")')) === false, `${at}: and the field is gone`);

      await nameRow('i118', 'Second name');
      await press1(button('i116', 'hide'));
      await saved(q, `${at}: hide away`);
      check((await one(q, 'i116')).hidden === true, `${at}: one press on another row's Hide hides it`);
      const second = await saves();
      check((await one(q, 'i118')).layerName === 'Second name' && second.filter((label) => label === 'Rename layer').length === 1 && second.length === 2, `${at}: with the name saved once (${JSON.stringify(second)})`);
      await q.close();
    }

    // ---------------------------------------------------------- Comments and Layers side by side
    for (const [width, both] of [[1400, true], [1000, false]]) {
      const at = `page-${width}-light-wb-layers-docks`;
      console.log(at);
      const q = await open('page', width, 800, 'light', at);
      const state = () => q.guest('return { layers: doc.querySelector(".dc-wl-trigger").getAttribute("aria-expanded") === "true", comments: !!doc.querySelector(".dc-wb-comments") }');
      await openLayers(q);
      await q.click('.dc-wb-bar button', { text: 'Comments' });
      await sleep(700);
      let now = await state();
      check(now.comments && now.layers === both, `${at}: opening Comments ${both ? 'keeps Layers beside it' : 'closes Layers'} (${JSON.stringify(now)})`);
      if (!both) {
        await q.click('.dc-wl-trigger');
        await sleep(700);
        now = await state();
        check(now.layers && !now.comments, `${at}: and opening Layers closes Comments (${JSON.stringify(now)})`);
      }
      await q.shot(`${at}-01`);
      await q.close();
    }
  };
  if (process.env.WB_LAYERS === 'range') return range();

  await range();

  for (const theme of ['light', 'dark']) {
    const tag = `page-1400-${theme}-wb-layers`;
    console.log(tag);
    const p = await open('page', 1400, 900, theme, tag);
    await openLayers(p);
    check((await rows(p)) === LIST, `${tag}: front first, members under their section and group (${await rows(p)})`);
    const panel = await p.rect('.dc-wl-dock');
    const stage = await p.rect('.dc-wb-surface');
    check(panel.x >= stage.x + stage.w - 1, `${tag}: the panel is beside the board, not over it`);
    await p.shot(`${tag}-01-open`);

    // ---------------------------------------------------------- select
    await p.guest(`${ED}.view.setCamera({ x: 40, y: 80, scale: 1 }); return true`);
    await p.click(row('far'));
    await sleep(700);
    check((await selection(p)) === 'far', `${tag}: a click on a row selects its item (${await selection(p)})`);
    const onScreen = await at(p, 2700, 1900);
    check(onScreen.x > stage.x && onScreen.x < stage.x + stage.w && onScreen.y > stage.y && onScreen.y < stage.y + stage.h, `${tag}: and brings it into view (${JSON.stringify(onScreen)})`);
    await p.click(row('bk'));
    await sleep(600);
    const spot = await p.rect(`${row('tp')} .dc-wl-name`);
    for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: spot.x + 10, y: spot.y + spot.h / 2, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1, modifiers: 8 });
    await sleep(500);
    check((await selection(p)).split(' ').sort().join(' ') === 'bk tp', `${tag}: Shift and click adds a row (${await selection(p)})`);
    await p.shot(`${tag}-02-two-picked`);
    await p.guest(`${ED}.view.fit('page'); return true`);
    await sleep(600);
    await p.click(button('sec', 'fold'));
    check(!(await rows(p)).includes('m1'), `${tag}: a closed section keeps its items out of the list`);
    await clickBoard(p, 520, 90);
    await sleep(300);
    check((await selection(p)) === 'm1' && (await p.guest(`return doc.querySelector('${row('m1')}')?.getAttribute('aria-selected')`)) === 'true', `${tag}: picking it on the board opens the section and marks its row`);

    // ---------------------------------------------------------- hide
    await p.click(button('bk', 'hide'));
    await saved(p, `${tag}: hide`);
    check((await one(p, 'bk')).hidden === true && !(await drawn(p, 'bk')), `${tag}: hiding writes the file and takes the note off the board`);
    check((await rows(p)) === LIST, `${tag}: its row stays in the list`);
    await clickBoard(p, 20, 20);
    check((await selection(p)) === '', `${tag}: a click where it was picks nothing`);
    await p.guest('doc.querySelector(".dc-wb-surface").focus(); return true');
    await press(p, 'a', { ctrl: true, code: 'KeyA' });
    check(!(await selection(p)).split(' ').includes('bk'), `${tag}: Ctrl+A leaves it out (${await selection(p)})`);
    const spoken = await p.guest('return [...doc.querySelectorAll(".dc-wb-a11y [role=group]")].map((n) => n.getAttribute("aria-label")).join(" | ")');
    check(!spoken.includes('Back note') && spoken.includes('First task'), `${tag}: it is not read out`);
    await p.shot(`${tag}-03-hidden-note`);
    await undo(p, tag);
    check((await one(p, 'bk')).hidden === undefined && (await drawn(p, 'bk')), `${tag}: one Undo brings it back`);

    await p.click(button('grp', 'hide'));
    await saved(p, `${tag}: hide group`);
    check(!(await drawn(p, 'g1')) && !(await drawn(p, 'g2')), `${tag}: hiding a group hides its members`);
    await p.click(button('grp', 'hide'));
    await saved(p, `${tag}: show group`);
    check((await drawn(p, 'g1')) && (await drawn(p, 'g2')), `${tag}: and showing it brings them back`);

    // ---------------------------------------------------------- resize and turn a group with a hidden member
    await p.click(button('g2', 'hide'));
    await saved(p, `${tag}: hide one of the group`);
    await p.click(row('grp'));
    await sleep(700);
    const [was1, was2] = [await one(p, 'g1'), await one(p, 'g2')];
    const groupBox = () => p.guest(`return ${ED}.view.itemFrame('grp')`);
    let box = await groupBox();
    let grip = await at(p, box.x + box.w, box.y + box.h);
    let drop = await at(p, box.x + box.w * 1.5, box.y + box.h * 1.5);
    await p.drag(grip.x, grip.y, drop.x, drop.y);
    await saved(p, `${tag}: resize group`);
    const [big1, big2] = [await one(p, 'g1'), await one(p, 'g2')];
    const grown = big1.w / was1.w;
    check(grown > 1.3 && grown < 1.7 && (await drawn(p, 'g1')), `${tag}: a corner of a group resizes what it holds (${was1.w} -> ${big1.w})`);
    check(Math.abs(big2.w / was2.w - grown) < 0.02 && Math.abs(big2.x - big1.x - (was2.x - was1.x) * grown) < 1, `${tag}: and the hidden member keeps its place in it (${big2.x}, ${big2.w})`);
    check((await one(p, 'grp')).w === undefined, `${tag}: the group itself gets no size`);
    await p.shot(`${tag}-03b-group-resized`);
    box = await groupBox();
    grip = await at(p, box.x + box.w / 2, box.y);
    drop = await at(p, box.x + box.w / 2, box.y + box.h);
    // By the rotate handle, ROTATE_OFFSET_PX above the frame.
    await p.drag(grip.x, grip.y - 52, drop.x, drop.y + 52);
    await saved(p, `${tag}: turn group`);
    const [turned1, turned2] = [await one(p, 'g1'), await one(p, 'g2')];
    check(Math.abs(Math.abs(turned1.rotation ?? 0) - 180) < 3 && Math.abs((turned2.rotation ?? 0) - (turned1.rotation ?? 0)) < 0.1, `${tag}: turning a group turns its members, the hidden one too (${turned1.rotation}, ${turned2.rotation})`);
    check(turned2.x < turned1.x, `${tag}: which goes round to the other side (${turned1.x}, ${turned2.x})`);
    await p.shot(`${tag}-03c-group-turned`);
    await undo(p, tag);
    await undo(p, tag);
    await undo(p, tag);
    const [back1, back2] = [await one(p, 'g1'), await one(p, 'g2')];
    check(back1.w === was1.w && back2.x === was2.x && back2.hidden === undefined && back1.rotation === undefined, `${tag}: one Undo each puts it all back`);

    await p.click(button('sec', 'hide'));
    await saved(p, `${tag}: hide section`);
    check(!(await drawn(p, 'm1')) && !(await drawn(p, 'm2')) && !(await drawn(p, 'link')) && (await drawn(p, 'sec')), `${tag}: a section hides what it holds and the arrow, and stays`);
    check((await p.guest(`return ${ED}.view.itemFrame('sec').h`)) < 120, `${tag}: as its title strip`);
    await p.shot(`${tag}-04-section-hidden`);
    // Drag the strip: what it hides goes with it.
    const before = await one(p, 'm1');
    await p.guest(`${ED}.view.setSelection([]); return true`);
    const from = await at(p, 900, 20);
    const to = await at(p, 1000, 120);
    await p.drag(from.x, from.y, to.x, to.y);
    await saved(p, `${tag}: move hidden section`);
    const moved = await one(p, 'sec');
    const member = await one(p, 'm1');
    check(moved.x !== 460 && moved.h === 520, `${tag}: the section moved and kept its height (${moved.x}, ${moved.h})`);
    check(member.x - before.x === moved.x - 460 && member.y - before.y === moved.y - 0, `${tag}: its hidden notes went with it (${member.x}, ${member.y})`);
    await undo(p, tag);
    await p.click(button('sec', 'hide'));
    await saved(p, `${tag}: show section`);
    check((await drawn(p, 'm1')) && (await p.guest(`return ${ED}.view.itemFrame('sec').h`)) === 520, `${tag}: showing it brings everything back`);

    // ---------------------------------------------------------- a link to a hidden item
    const linked = { ...BOARD, pages: [{ ...BOARD.pages[0], items: BOARD.pages[0].items.map((item) => (item.id === 'bk' ? { ...item, link: '#item:g1' } : item.id === 'grp' || item.id === 'g1' ? { ...item, hidden: true } : item)) }] };
    await p.host(`${ITEM}.agentWrite('align-board', ${JSON.stringify(JSON.stringify(linked))}); true`);
    await sleep(900);
    await p.guest(`${ED}.view.setCamera({ x: 120, y: 160, scale: 1 }); return true`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-link-chip")', 'the link chip');
    await sleep(300);
    await p.click('.dc-wb-link-chip');
    await sleep(700);
    await saved(p, `${tag}: follow link`);
    check((await one(p, 'g1')).hidden === undefined && (await one(p, 'grp')).hidden === undefined && (await selection(p)) === 'g1', `${tag}: following it shows the item and its group, and selects it (${await selection(p)})`);
    await p.host(`${ITEM}.agentWrite('align-board', ${JSON.stringify(JSON.stringify(BOARD))}); true`);
    await sleep(900);
    await p.guest(`${ED}.view.fit('page'); return true`);
    await sleep(500);

    // ---------------------------------------------------------- lock
    await p.click(button('bk', 'lock'));
    await saved(p, `${tag}: lock`);
    check((await one(p, 'bk')).lock === true, `${tag}: Lock writes the file`);
    await p.click(row('bk'));
    await press(p, 'F2');
    check((await p.guest('return !!doc.querySelector(".dc-wl-field")')) === false, `${tag}: a locked item is not renamed`);
    await p.shot(`${tag}-05-locked`);
    await p.click(button('bk', 'lock'));
    await saved(p, `${tag}: unlock`);
    check((await one(p, 'bk')).lock === undefined, `${tag}: and unlocked again from the list`);

    // ---------------------------------------------------------- names
    await p.click(row('bk'));
    await press(p, 'F2');
    await p.waitFor('return !!doc.querySelector(".dc-wl-field")', 'the name field');
    await p.send('Input.insertText', { text: 'Pricing' });
    await p.shot(`${tag}-06-renaming`);
    await press(p, 'Enter');
    await saved(p, `${tag}: rename`);
    check((await one(p, 'bk')).layerName === 'Pricing', `${tag}: Enter saves the name (${(await one(p, 'bk')).layerName})`);
    check((await focused(p)) === 'bk', `${tag}: the keyboard stays on the row (${await focused(p)})`);
    await press(p, 'F2');
    await p.send('Input.insertText', { text: 'Nope' });
    await press(p, 'Escape');
    check((await one(p, 'bk')).layerName === 'Pricing' && !!(await p.guest('return !!doc.querySelector(".dc-wl-row")')), `${tag}: Esc cancels and leaves the panel open`);
    const name = await p.rect(`${row('bk')} .dc-wl-name`);
    for (const clickCount of [1, 2]) {
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: name.x + 8, y: name.y + name.h / 2, button: 'left', buttons: 1, clickCount });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: name.x + 8, y: name.y + name.h / 2, button: 'left', buttons: 0, clickCount });
    }
    await p.waitFor('return !!doc.querySelector(".dc-wl-field")', 'the name field on a double click');
    await p.guest('doc.querySelector(".dc-wl-field").select(); return true');
    await press(p, 'Backspace');
    await press(p, 'Enter');
    await saved(p, `${tag}: clear name`);
    check((await one(p, 'bk')).layerName === undefined, `${tag}: an empty name goes back to the automatic one`);
    // The agent deletes the item being renamed.
    await p.click(row('far'));
    await press(p, 'F2');
    const without = { ...BOARD, pages: [{ ...BOARD.pages[0], items: BOARD.pages[0].items.filter((item) => item.id !== 'far') }] };
    await p.host(`${ITEM}.agentWrite('align-board', ${JSON.stringify(JSON.stringify(without))}); true`);
    await p.waitFor('return !doc.querySelector(".dc-wl-field")', 'the field to close');
    check(/That item was deleted\./.test(await p.guest('return doc.body.textContent')), `${tag}: a deleted item closes the field and says so`);
    await p.host(`${ITEM}.agentWrite('align-board', ${JSON.stringify(JSON.stringify(BOARD))}); true`);
    await sleep(900);
    await p.guest(`${ED}.view.fit('page'); return true`);

    // ---------------------------------------------------------- order
    const grab = await p.rect(`${row('bk')} .dc-wl-icon`);
    const over = await p.rect(`${row('tp')} .dc-wl-icon`);
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: grab.x + 4, y: grab.y + 4 });
    await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: grab.x + 4, y: grab.y + 4, button: 'left', buttons: 1, clickCount: 1 });
    for (let step = 1; step <= 8; step += 1) await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: grab.x + 4, y: grab.y + 4 + ((over.y - grab.y) * step) / 8, button: 'left', buttons: 1 });
    await sleep(150);
    check((await p.guest(`return doc.querySelector('${row('tp')}').dataset.drop`)) === 'before', `${tag}: a line shows where the dragged row lands`);
    await p.shot(`${tag}-07-dragging`);
    await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: grab.x + 4, y: over.y + 4, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(400);
    await saved(p, `${tag}: drag`);
    check((await rows(p)) === 'link bk tp grp g2 g1 sec m2 m1 far', `${tag}: a dragged row lands where it was dropped (${await rows(p)})`);
    await undo(p, tag);
    check((await rows(p)) === LIST, `${tag}: one Undo puts it back (${await rows(p)})`);

    // ---------------------------------------------------------- keyboard alone
    await p.click('.dc-wl-trigger');
    await sleep(400);
    check((await p.guest('return !doc.querySelector(".dc-wl-row") || !!doc.querySelector("[data-dc-ghost]")')) === true, `${tag}: the button closes the panel`);
    await p.guest('doc.querySelector(".dc-wl-trigger").focus(); return true');
    await press(p, 'Enter');
    await p.waitFor('return !!doc.activeElement?.closest(".dc-wl-row")', 'the keyboard on a row');
    await press(p, 'Home');
    check((await focused(p)) === 'link', `${tag}: Home goes to the front row (${await focused(p)})`);
    await press(p, 'ArrowDown');
    await press(p, ' ', { code: 'Space' });
    check((await selection(p)) === 'tp', `${tag}: Space selects (${await selection(p)})`);
    await press(p, 'ArrowDown', { alt: true });
    await saved(p, `${tag}: Alt+Down`);
    check((await rows(p)) === 'link grp g2 g1 tp sec m2 m1 bk far', `${tag}: Alt+Down moves the row one step back (${await rows(p)})`);
    check((await focused(p)) === 'tp', `${tag}: and the keyboard stays on it (${await focused(p)})`);
    await press(p, 'ArrowUp', { alt: true });
    await saved(p, `${tag}: Alt+Up`);
    check((await rows(p)) === LIST, `${tag}: Alt+Up moves it forward again (${await rows(p)})`);
    await p.key('Tab');
    check((await p.guest('return doc.activeElement?.dataset.act')) === 'hide', `${tag}: Tab reaches the row's Hide button`);
    await press(p, 'Enter');
    await saved(p, `${tag}: hide by key`);
    const kept = await p.guest('const a = doc.activeElement; return `${a?.tagName}.${a?.className} ${a?.dataset.act} ${a?.closest(".dc-wl-row")?.dataset.id}`');
    check((await one(p, 'tp')).hidden === true && / hide tp$/.test(kept), `${tag}: Enter hides and the focus stays on the button (${kept}, ${(await one(p, 'tp')).hidden})`);
    await press(p, 'Enter');
    await saved(p, `${tag}: show by key`);
    await press(p, 'Escape');
    await sleep(300);
    check((await p.guest('return doc.activeElement?.classList.contains("dc-wl-trigger")')) === true, `${tag}: Esc closes the panel and gives the keyboard back`);

    // ---------------------------------------------------------- delete beside a hidden arrow
    const tucked = { ...BOARD, pages: [{ ...BOARD.pages[0], items: BOARD.pages[0].items.map((item) => (item.id === 'm2' ? { ...item, hidden: true } : item)) }] };
    await p.host(`${ITEM}.agentWrite('align-board', ${JSON.stringify(JSON.stringify(tucked))}); true`);
    await sleep(900);
    await p.guest(`${ED}.view.setSelection(['m1']); doc.querySelector(".dc-wb-surface").focus(); return true`);
    await press(p, 'Delete');
    await saved(p, `${tag}: delete`);
    const line = await one(p, 'link');
    check((await one(p, 'm1')) === undefined && line?.from?.item === undefined && Number.isFinite(line?.from?.x), `${tag}: a hidden arrow keeps a free end where the deleted item was (${JSON.stringify(line?.from)})`);
    await p.close();
  }

  // ------------------------------------------------------------ rail
  for (const theme of ['light', 'dark']) {
    for (const width of [320, 480]) {
      const tag = `rail-${width}-${theme}-wb-layers`;
      console.log(tag);
      const p = await open('panel', width, 760, theme, tag);
      await p.shot(`${tag}-00-button`);
      await openLayers(p);
      await p.shot(`${tag}-01-sheet`);
      const sheet = await p.guest('const r = doc.querySelector(".dc-wl-body").closest(".dc-sheet-panel").getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: innerWidth, h: innerHeight }');
      check(sheet.l >= 0 && sheet.r <= sheet.w + 1 && sheet.b <= sheet.h + 1 && sheet.t > sheet.h * 0.3, `${tag}: a sheet at the bottom, inside the panel (${JSON.stringify(sheet)})`);
      check((await p.guest('return doc.documentElement.scrollWidth <= innerWidth')) === true, `${tag}: nothing wider than the rail`);
      await p.guest(`${ED}.view.setCamera({ x: 0, y: 0, scale: 1 }); return true`);
      await p.click(row('far'), { dx: 60 });
      await sleep(800);
      const spot = await at(p, 2700, 1900);
      check(spot.y < sheet.t && spot.x > 0 && spot.x < width, `${tag}: a picked item comes into view above the sheet (${JSON.stringify(spot)})`);
      await p.shot(`${tag}-02-in-view`);
      await p.click(button('sec', 'hide'));
      await saved(p, `${tag}: hide section`);
      await p.guest(`${ED}.view.fit('page'); return true`);
      await sleep(600);
      await p.shot(`${tag}-03-section-hidden`);
      await p.close();
    }
  }

  // ------------------------------------------------------------ phone
  for (const theme of ['light', 'dark']) {
    const tag = `phone-390-${theme}-wb-layers`;
    console.log(tag);
    const p = await open('panel', PHONE.width, PHONE.height, theme, tag, BOARD, { device: PHONE.device });
    await openLayers(p);
    const sizes = await p.guest('return [...doc.querySelectorAll(".dc-wl-toggle")].slice(0, 2).map((n) => { const r = n.getBoundingClientRect(); return [r.width, r.height]; })');
    check(sizes.every(([w, h]) => w >= 44 && h >= 44), `${tag}: the buttons are 44 px for a finger (${JSON.stringify(sizes)})`);
    await p.shot(`${tag}-01-sheet`);
    const eye = await p.rect(button('tp', 'hide'));
    await p.tap(eye.x + eye.w / 2, eye.y + eye.h / 2);
    await sleep(500);
    await saved(p, `${tag}: tap hide`);
    check((await one(p, 'tp')).hidden === true, `${tag}: a tap hides`);
    const label = await p.rect(`${row('bk')} .dc-wl-icon`);
    await p.guest('const l = doc.querySelector(".dc-wl-list"); l.scrollTop = 0; return true');
    await p.tap(label.x + label.w / 2, label.y + label.h / 2);
    await sleep(600);
    await p.shot(`${tag}-02-picked`);
    await p.close();
  }

  // ------------------------------------------------------------ 3,000 items
  {
    const tag = 'page-1400-dark-wb-layers-3000';
    console.log(tag);
    const many = Array.from({ length: 3000 }, (_, n) => sticky(`i${n}`, (n % 60) * 220, Math.floor(n / 60) * 220, `Note ${n}`, 'yellow'));
    const p = await open('page', 1400, 900, 'dark', tag, { ...BOARD, pages: [{ id: 'p_many', title: 'Many', items: many }] });
    await p.waitFor(`return !!${ED}.view.page()`, 'the page');
    await sleep(1500);
    const opened = await p.guest('const t = performance.now(); doc.querySelector(".dc-wl-trigger").click(); const n = doc.querySelectorAll(".dc-wl-row").length; doc.querySelector(".dc-wl-list")?.offsetHeight; return { ms: performance.now() - t, n }');
    await sleep(600);
    const painted = await p.guest('return doc.querySelectorAll(".dc-wl-row").length');
    check(opened.ms < 150 && painted > 0 && painted < 80, `${tag}: opens in ${opened.ms.toFixed(1)} ms with ${painted} rows drawn`);
    const scroll = await p.guest('const l = doc.querySelector(".dc-wl-list"); const times = []; for (let i = 1; i <= 60; i += 1) { const t = performance.now(); l.scrollTop = i * 1300; l.dispatchEvent(new win.Event("scroll")); l.offsetHeight; times.push(performance.now() - t); } times.sort((a, b) => a - b); return { median: times[30], worst: times[59] }');
    check(scroll.median < 16 && scroll.worst < 50, `${tag}: scrolling draws in ${scroll.median.toFixed(1)} ms (worst ${scroll.worst.toFixed(1)})`);
    const picked = await p.guest(`const times = []; for (let i = 0; i < 10; i += 1) { const t = performance.now(); ${ED}.view.setSelection(['i' + (i * 290)]); times.push(performance.now() - t); } times.sort((a, b) => a - b); return { median: times[5], worst: times[9] }`);
    check(picked.median < 50, `${tag}: a selection is followed in ${picked.median.toFixed(1)} ms (worst ${picked.worst.toFixed(1)})`);
    const hid = await p.guest('const l = doc.querySelector(".dc-wl-list"); l.scrollTop = 0; l.dispatchEvent(new win.Event("scroll")); const t = performance.now(); doc.querySelector(".dc-wl-row [data-act=hide]").click(); return performance.now() - t');
    check(hid < 200, `${tag}: hiding one takes ${hid.toFixed(1)} ms`);
    await sleep(500);
    await p.shot(`${tag}-01`);
    await p.close();
  }
};
