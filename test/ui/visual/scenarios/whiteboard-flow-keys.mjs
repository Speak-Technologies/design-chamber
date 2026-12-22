// Building a chart from the keyboard, with real key events on the built editor: Ctrl+arrow adds a connected shape,
// Alt+arrow moves between shapes, Enter types in the new one, a held key adds one, and plain arrows still nudge.

const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';
const VK = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Enter: 13, Escape: 27 };
const ALT = 1;
const CTRL = 2;

export const run = async ({ openPage, check, sleep }) => {
  for (const [surface, width, height, theme] of [
    ['page', 1400, 900, 'light'],
    ['page', 1400, 900, 'dark'],
    ['panel', 320, 780, 'light'],
    ['panel', 320, 780, 'dark'],
  ]) {
    const tag = `${surface === 'panel' ? 'rail' : 'page'}-${width}-${theme}-flow`;
    console.log(tag);
    const p = await openPage({ width, height, surface, theme, label: tag, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' } });
    await p.host(`${ITEM}.seed(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"sprint-retro\\"]")', 'the boards in the library');
    await p.click('[data-slug="sprint-retro"] button');
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', 'the board to load');
    await sleep(300);

    const narrow = width < 400;
    const scale = narrow ? 0.4 : 0.8;
    const stage = async (items, cx, cy) => {
      await p.guest(`const e = ${ED}; const page = e.view.page(); e.tools.editor.close(); e.view.setSelection([]);
        const out = e.doc.apply([...page.items.map((i) => ({ op: 'remove', id: i.id })).reverse(), ...${JSON.stringify(items)}.map((item) => ({ op: 'add', page: page.id, item }))], 'Set up');
        return JSON.stringify(out)`);
      await sleep(300);
      await p.guest(`const v = ${ED}.view; const r = v.element.getBoundingClientRect(); v.setCamera({ x: r.width / 2 - ${cx} * ${scale}, y: r.height / 2 - ${cy} * ${scale}, scale: ${scale} }); return true`);
      await sleep(350);
    };
    const select = async (ids) => {
      await p.guest(`${ED}.view.setSelection(${JSON.stringify(ids)}); doc.querySelector('.dc-wb-surface').focus(); return true`);
      await sleep(200);
    };
    const press = async (key, modifiers = 0, autoRepeat = false, wait = 350) => {
      const base = { key, code: key, modifiers, windowsVirtualKeyCode: VK[key] };
      await p.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, autoRepeat, ...(key === 'Enter' ? { text: '\r' } : {}) });
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
      await sleep(wait);
    };
    const items = () => p.guest(`return JSON.parse(JSON.stringify(${ED}.view.page().items))`);
    const picked = () => p.guest(`return [...${ED}.view.selection()]`);
    const said = () => p.guest('return doc.querySelector(".dc-sr-only[role=status]")?.textContent ?? ""');
    const inView = (id) => p.guest(`const v = ${ED}.view; const f = v.itemFrame(${JSON.stringify(id)}); const a = v.toScreen({ x: f.x, y: f.y }); const b = v.toScreen({ x: f.x + f.w, y: f.y + f.h }); const s = v.size(); return a.x >= 0 && a.y >= 0 && b.x <= s.width && b.y <= s.height`);
    const overlapping = async () => {
      const boxes = (await items()).filter((i) => i.type !== 'connector');
      return boxes.some((a, n) => boxes.slice(n + 1).some((b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h));
    };

    // One press, one sticky and one arrow, one undo.
    await stage([{ id: 'a', type: 'sticky', x: 0, y: 0, w: 200, h: 200, color: 'yellow', text: 'Start here' }], 100, 100);
    await select(['a']);
    await press('ArrowRight', CTRL);
    let now = await items();
    const first = now.find((i) => i.type === 'sticky' && i.id !== 'a');
    await check(now.length === 3 && first?.x === 300 && first?.y === 0 && first?.color === 'yellow' && first?.text === undefined, `${tag}: Ctrl+Right adds one sticky beside it (${JSON.stringify(now)})`);
    await check((await picked())[0] === first?.id, `${tag}: the new sticky is selected`);
    await check(await inView(first.id), `${tag}: the new sticky is in view`);
    await check((await said()).startsWith('Added a connected sticky note to the right'), `${tag}: it is announced (${await said()})`);
    await p.shot(`${tag}-01-added-right`);
    await p.guest(`${ED}.doc.undo(); return true`);
    await sleep(300);
    await check((await items()).length === 1, `${tag}: one undo takes both away`);
    await p.guest(`${ED}.doc.redo(); return true`);
    await sleep(300);

    // Enter types in the new one.
    await select([first.id]);
    await press('Enter');
    await p.send('Input.insertText', { text: 'Then this' });
    await sleep(200);
    await p.shot(`${tag}-02-typing`);
    await press('Escape');
    now = await items();
    await check(JSON.stringify(now.find((i) => i.id === first.id)?.text ?? '').includes('Then this'), `${tag}: Enter then types in it`);

    // Again from the same source, the next free places; the keys held down add one.
    await select(['a']);
    await press('ArrowRight', CTRL);
    await select(['a']);
    await press('ArrowRight', CTRL);
    await select(['a']);
    await press('ArrowDown', CTRL);
    await check((await items()).filter((i) => i.type === 'sticky').length === 5 && !(await overlapping()), `${tag}: every new one finds a free place`);
    const before = (await items()).length;
    await press('ArrowRight', CTRL, true);
    await check((await items()).length === before, `${tag}: a held key adds nothing more`);
    await p.guest(`${ED}.view.fit('all'); return true`);
    await sleep(500);
    await p.shot(`${tag}-03-branches`);

    // There and back.
    await select(['a']);
    await press('ArrowRight', ALT);
    await check((await picked())[0] === first.id, `${tag}: Alt+Right goes to the one in line (${await picked()})`);
    await check((await said()).startsWith('Sticky'), `${tag}: the landing is announced (${await said()})`);
    await p.shot(`${tag}-04-moved`);
    await press('ArrowDown', ALT, false);
    const below = (await picked())[0];
    await check(below !== first.id && below !== 'a', `${tag}: Alt+Down goes to the sister below`);
    await press('ArrowUp', ALT, true);
    await check((await picked())[0] === first.id, `${tag}: and back up, a held key too`);
    await press('ArrowLeft', ALT);
    await check((await picked())[0] === 'a', `${tag}: Alt+Left goes back`);
    await press('ArrowLeft', ALT);
    await check((await picked())[0] === 'a' && (await said()) === 'Nothing to the left.', `${tag}: nothing further, and it says so (${await said()})`);

    // Plain arrows still nudge.
    const x = (await items()).find((i) => i.id === 'a').x;
    await press('ArrowRight');
    await check((await items()).find((i) => i.id === 'a').x === x + 1, `${tag}: a plain arrow still nudges`);

    // A grid with no arrows, then shapes: down adds a diamond under a diamond, in view under reduced motion at once.
    const grid = [];
    for (let r = 0; r < 3; r += 1) for (let c = 0; c < 3; c += 1) grid.push({ id: `n${r}${c}`, type: 'shape', shape: 'diamond', x: c * 260, y: r * 200, w: 160, h: 100, color: 'blue' });
    await stage(grid, 340, 250);
    await select(['n11']);
    for (const [there, back, id] of [['ArrowRight', 'ArrowLeft', 'n12'], ['ArrowDown', 'ArrowUp', 'n21'], ['ArrowLeft', 'ArrowRight', 'n10'], ['ArrowUp', 'ArrowDown', 'n01']]) {
      await press(there, ALT);
      const at = (await picked())[0];
      await press(back, ALT);
      await check(at === id && (await picked())[0] === 'n11', `${tag}: ${there} and back on the grid (${at})`);
    }
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await select(['n21']);
    await press('ArrowDown', CTRL, false, 60);
    now = await items();
    const under = now.find((i) => i.type === 'shape' && !/^n\d\d$/.test(i.id));
    await check(under?.shape === 'diamond' && under.y === 600 && under.x === 260, `${tag}: Ctrl+Down adds a diamond under it (${JSON.stringify(under)})`);
    await check(await inView(under.id), `${tag}: in view at once under reduced motion`);
    await sleep(300);
    await p.shot(`${tag}-05-grid-added`);
    await p.send('Emulation.setEmulatedMedia', { features: [] });
  }
};
