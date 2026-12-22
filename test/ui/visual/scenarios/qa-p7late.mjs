// QA of the late PR 7 commits: editing a board whose items have no position must not make the board jump, and nothing
// but a widget can be changed while presenting. QA_P7LATE=<place|mouse|present> runs one part (development only).
import { readFileSync } from 'node:fs';
import path from 'node:path';

const WB = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';

export const run = async ({ openPage, check, checkSoon, sleep, root }) => {
  const only = process.env.QA_P7LATE ?? '';
  const open = async (board, label, width = 1400, height = 900) => {
    const p = await openPage({ width, height, surface: 'page', theme: 'light', label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' } });
    await p.host(`${WB}.seed(); ${WB}.agentWrite('blank-board', ${JSON.stringify(board)}); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"blank-board\\"]")', 'the board in the library');
    await p.click('[data-slug="blank-board"] button');
    await p.waitFor(`return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && ${ED}?.view.page() !== null`, 'the board to load');
    await sleep(600);
    return p;
  };
  const frames = (p) => p.guest(`const v = ${ED}.view; return Object.fromEntries(v.page().items.filter((i) => i.type !== 'connector').map((i) => { const f = v.itemFrame(i.id); return [i.id, f ? [Math.round(f.x), Math.round(f.y)] : null]; }))`);

  if (only === '' || only === 'place') {
    const p = await open(readFileSync(path.join(root, 'rules/examples/whiteboard-mindmap/board.json'), 'utf8'), 'qa p7late place');
    const before = await frames(p);
    await p.shot('qa-p7late-1-map-before');
    // Select the first topic by the keyboard and type a few topics under the central one, as a user would.
    await p.guest(`${ED}.view.element.focus(); ${ED}.view.setSelection(['mm_launch']); return true`);
    await sleep(200);
    await p.key('Enter');
    await sleep(300);
    const steps = [];
    for (let n = 0; n < 6; n += 1) {
      await p.key(n === 0 ? 'Tab' : 'Enter');
      await sleep(250);
      await p.send('Input.insertText', { text: `Topic ${n}` });
      await sleep(100);
      await p.key('Enter');
      await sleep(350);
      steps.push([(await frames(p)).mm_launch, (await frames(p)).sec_ideas]);
    }
    await p.key('Escape');
    await sleep(1500);
    const after = await frames(p);
    await p.shot('qa-p7late-2-map-after');
    console.log(`  map and section after each topic: ${JSON.stringify(steps)}`);
    check(JSON.stringify(before.sec_ideas) === JSON.stringify(after.sec_ideas) && JSON.stringify(before.st_demo) === JSON.stringify(after.st_demo), 'typing topics into a map with no position does not move the section and stickies next to it');
    await p.close();
  }

  if (only === '' || only === 'mouse') {
    const p = await open(readFileSync(path.join(root, 'rules/examples/whiteboard-mindmap/board.json'), 'utf8'), 'qa p7late mouse');
    const mouse = (type, x, y, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...extra });
    const r = await p.guest(`const v = ${ED}.view; const b = v.element.getBoundingClientRect(); const f = v.itemFrame('mm_launch'); const s = v.toScreen({ x: f.x, y: f.y }); return { x: s.x + b.left, y: s.y + b.top, scale: v.camera().scale, w: f.w, h: f.h }`);
    // The middle of the drawn central topic, read off the picture as a share of the map.
    const x = r.x + r.w * r.scale * 0.485; const y = r.y + r.h * r.scale * 0.58;
    await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y); await sleep(500);
    await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y); await sleep(500);
    await p.shot('qa-p7late-5-click-topic');
    await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y);
    await mouse('mousePressed', x, y, { clickCount: 2 }); await mouse('mouseReleased', x, y, { clickCount: 2 }); await sleep(600);
    const field = await p.guest('const b = doc.querySelector(".dc-wb-editor-input")?.getBoundingClientRect(); return b ? { left: b.left, right: b.right, top: b.top, bottom: b.bottom } : null');
    check(field !== null && x >= field.left && x <= field.right && y >= field.top - 80 && y <= field.bottom + 80, `a double click on a topic opens its field on the topic (${JSON.stringify(field)}, the topic is at ${Math.round(x)}, ${Math.round(y)})`);
    await p.shot('qa-p7late-6-double-click');
    await p.key('Escape'); await p.key('Escape'); await sleep(300);
    const before = await frames(p);
    const t = await p.guest(`const v = ${ED}.view; const b = v.element.getBoundingClientRect(); const s = v.toScreen({ x: 60, y: 20 }); return { x: s.x + b.left, y: s.y + b.top }`);
    await p.guest(`${ED}.view.setSelection([]); return true`);
    await mouse('mousePressed', t.x, t.y);
    for (let n = 1; n <= 8; n += 1) await mouse('mouseMoved', t.x, t.y - n * 5, { buttons: 1 });
    await mouse('mouseReleased', t.x, t.y - 40); await sleep(700);
    const { tx_title: from, ...others } = before;
    const { tx_title: to, ...othersAfter } = await frames(p);
    check(JSON.stringify(from) !== JSON.stringify(to), 'the title was dragged');
    check(JSON.stringify(others) === JSON.stringify(othersAfter), `dragging one item moves only that item (${JSON.stringify(others)} to ${JSON.stringify(othersAfter)})`);
    await p.shot('qa-p7late-7-drag-title');
    await p.close();
  }

  if (only === '' || only === 'present') {
    const board = { schema: 'design-chamber/board@1', pages: [{ id: 'p', title: 'P', items: [
      { id: 'sec', type: 'section', x: 0, y: 0, w: 900, h: 500, title: 'One' },
      { id: 'list', type: 'widget', widget: 'checklist', x: 30, y: 60, w: 300, title: 'List', tasks: [{ text: 'A' }, { text: 'B' }], in: 'sec' },
      { id: 'timer', type: 'widget', widget: 'timer', x: 360, y: 60, w: 260, h: 176, seconds: 90, in: 'sec' },
      { id: 'st', type: 'sticky', x: 650, y: 60, w: 200, h: 200, text: 'note', in: 'sec' },
      { id: 'mm', type: 'mindmap', x: 360, y: 300, root: { id: 'r', text: 'Root', children: [{ id: 'c', text: 'Child' }] }, in: 'sec' },
      { id: 'sec2', type: 'section', x: 1000, y: 0, w: 900, h: 500, title: 'Two' },
    ] }] };
    const p = await open(JSON.stringify(board), 'qa p7late present');
    const items = () => p.guest(`return JSON.stringify(${ED}.view.page().items)`);
    const at = (id, x, y) => p.guest(`const v = ${ED}.view; const f = v.itemFrame('${id}'); const s = v.toScreen({ x: f.x + ${x}, y: f.y + ${y} }); const r = v.element.getBoundingClientRect(); return { x: s.x + r.left, y: s.y + r.top }`);
    const mouse = (type, pt, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x: pt.x, y: pt.y, button: 'left', clickCount: 1, ...extra });
    const click = async (pt, clickCount = 1, button = 'left') => { await mouse('mousePressed', pt, { clickCount, button }); await mouse('mouseReleased', pt, { clickCount, button }); };
    const presenting = () => p.guest('return !!doc.querySelector(".dc-wb-frame[data-presenting]")');
    await p.click('.dc-wb-bar button', { text: 'Present' });
    await sleep(900);
    const start = await items();
    for (const pt of [await at('st', 100, 100), await at('mm', 20, 15), await at('list', 100, 25), await at('timer', 100, 40), await at('sec', 30, 20)]) {
      await click(pt); await click(pt, 2); await sleep(150);
      await click(pt, 1, 'right'); await sleep(100);
      for (const key of ['Delete', 'Backspace', 'z', 'x', 't', 'v']) await p.key(key, key.length === 1 ? { ctrl: 'zxv'.includes(key), text: key } : {});
    }
    check((await items()) === start, 'double clicks, right clicks and editing keys on every kind of item change nothing');
    check(await p.guest('return doc.querySelectorAll("[role=menu], .dc-popover, [contenteditable=true]").length === 0'), 'and open nothing');
    check(await presenting(), 'still presenting');
    // Editing keys from a focused widget button.
    await p.guest('doc.querySelector(".dc-wb-present-control").focus(); return true');
    for (const key of ['Delete', 'Backspace', 'a', 't']) await p.key(key, key.length === 1 ? { ctrl: key === 'a', text: key } : {});
    check((await items()) === start, 'editing keys on a widget’s button change nothing');
    // The agent writes while presenting; the row then ticks the new list.
    const next = structuredClone(board); next.pages[0].items[1].tasks.unshift({ text: 'New first' });
    await p.host(`${WB}.agentWrite('blank-board', ${JSON.stringify(JSON.stringify(next))}); true`);
    await checkSoon(() => p.guest('return doc.querySelector(".dc-wb-present-control").getAttribute("aria-label").startsWith("New first")'), 'an agent’s new row gets its button while presenting');
    await click(await at('list', 150, 52 + 22));
    await checkSoon(async () => JSON.parse(await items()).find((i) => i.id === 'list').tasks.map((t) => t.done === true).join() === 'true,false,false', 'a click then ticks the row that is drawn there');
    // The timer keeps running through leaving Present, and its notice is said on the board again.
    await click(await at('timer', 70, 176 - 34));
    await sleep(1300);
    await p.shot('qa-p7late-3-present');
    await p.key('Escape');
    await checkSoon(async () => !(await presenting()), 'Escape leaves');
    await sleep(1200);
    await p.guest(`${ED}.view.setSelection(['timer']); return true`);
    await checkSoon(() => p.guest('return doc.querySelector(\'[data-key="widget-run"]\')?.textContent === "Pause"'), 'the timer is still running after Present');
    check(await p.guest('return doc.querySelectorAll(".dc-wb-present-control").length === 0'), 'no button is left over the board');
    await p.guest(`${ED}.view.element.focus(); return true`);
    await p.key('z', { code: 'KeyZ', ctrl: true });
    await checkSoon(async () => JSON.parse(await items()).find((i) => i.id === 'list').tasks.every((t) => t.done !== true), 'one Undo takes back the tick and keeps the agent’s row');
    check(JSON.parse(await items()).find((i) => i.id === 'list').tasks.length === 3, 'the agent’s row stays');
    await p.shot('qa-p7late-4-after');
    await p.close();
  }
};
