// QA of f39b44eb in the real editor: open, Present and a tick; growing after an edit; duplicate as the first edit.
import { readFileSync } from 'node:fs';
import path from 'node:path';
const WB = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';
export const run = async ({ openPage, check, sleep, root }) => {
  const open = async (board, label) => {
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'light', label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' } });
    await p.host(`${WB}.seed(); ${WB}.agentWrite('blank-board', ${JSON.stringify(board)}); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"blank-board\\"]")', 'board'); await p.click('[data-slug="blank-board"] button');
    await p.waitFor(`return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && ${ED}?.view.page() !== null`, 'load'); await sleep(600); return p;
  };
  const file = (p) => p.host(`(() => { const b = ${WB}.boards; const v = b.get('blank-board'); return typeof v === 'string' ? v : JSON.stringify(v); })()`);
  const frames = (p) => p.guest(`const v = ${ED}.view; return Object.fromEntries(v.page().items.filter((i) => i.type !== 'connector').map((i) => { const f = v.itemFrame(i.id); return [i.id, f ? [f.x, f.y, f.w, f.h].map(Math.round) : null]; }))`);
  const text = readFileSync(path.join(root, 'rules/examples/whiteboard-mindmap/board.json'), 'utf8');
  const write = (p, t) => p.host(`${WB}.agentWrite('blank-board', ${JSON.stringify(t)}); true`);
  const nudge = async (p, id) => { await p.guest(`${ED}.view.element.focus(); ${ED}.view.setSelection(['${id}']); return true`); await sleep(150); await p.key('ArrowRight'); await sleep(2500); };
  for (const edited of [false, true]) {
    const board = JSON.parse(text); board.pages[0].items.push({ id: 'tb', type: 'table', rows: [['Task', 'Who'], ['Copy', 'Ana']] });
    const p = await open(JSON.stringify(board), `grow ${edited}`);
    const before = await file(p);
    if (edited) await nudge(p, 'st_demo'); else { await sleep(3000); check((await file(p)) === before, 'opening writes nothing'); }
    const now = JSON.parse(await file(p));
    for (let n = 1; n <= 4; n += 1) now.pages[0].items.push({ id: `ag_${n}`, type: 'sticky', in: 'sec_ideas', text: `Added by the agent ${n}`, color: 'pink' });
    const tb = now.pages[0].items.find((i) => i.id === 'tb'); for (let n = 0; n < 6; n += 1) tb.rows.push([`Row ${n}`, 'Ben']);
    await write(p, JSON.stringify(now)); await sleep(1500);
    const f = await frames(p); check(f.ag_4[1] + f.ag_4[3] <= f.sec_ideas[1] + f.sec_ideas[3] && f.tb[3] === 320, `edited first: ${edited}; the section and the table grow for what the agent adds`); console.log(edited, 'section', f.sec_ideas, 'added', f.ag_1, f.ag_4, 'table', f.tb);
    await p.key('1', { shift: true, code: 'Digit1' }); await sleep(600); await p.shot(`grow-${edited}`);
    await p.close();
  }
  for (const id of ['tx_title', 'st_demo', 'mm_launch']) {
    const p = await open(text, `dup ${id}`); const b = await frames(p);
    await p.guest(`${ED}.view.element.focus(); ${ED}.view.setSelection(['${id}']); return true`); await sleep(200);
    await p.key('d', { code: 'KeyD', ctrl: true }); await sleep(900);
    const a = await frames(p); const fresh = Object.keys(a).filter((k) => !(k in b));
    const vis = await p.guest(`const v = ${ED}.view; const r = v.element.getBoundingClientRect(); const f = v.itemFrame('${fresh[0]}'); const s = v.toScreen({ x: f.x, y: f.y }); return { x: Math.round(s.x), y: Math.round(s.y), W: Math.round(r.width), H: Math.round(r.height), sel: [...v.selection()] }`).catch((e) => String(e));
    check(vis.x < vis.W && vis.y < vis.H - 60, `the copy of ${id} is on screen`);
    console.log('dup', id, b[id], '->', fresh, fresh.map((k) => a[k]), JSON.stringify(vis));
    check(Object.keys(b).every((k) => k === 'sec_ideas' || JSON.stringify(a[k]) === JSON.stringify(b[k])), 'duplicate moved nothing else');
    await p.shot(`dup-${id}`); await p.close();
  }
  const p = await open(JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'p', title: 'P', items: [{ id: 'sec', type: 'section', title: 'One' }, { id: 'list', type: 'widget', widget: 'checklist', in: 'sec', tasks: [{ text: 'A' }, { text: 'B' }] }, { id: 'st', type: 'sticky', in: 'sec', text: 'n', lock: true }] }] }), 'tick');
  const b = await frames(p); const was = await file(p);
  await p.click('.dc-wb-bar button', { text: 'Present' }); await sleep(900); await p.key('ArrowRight'); await sleep(2000);
  check((await file(p)) === was, 'presenting writes nothing');
  await p.guest('doc.querySelector(".dc-wb-present-control").click(); return true'); await sleep(2500);
  check(JSON.stringify(await frames(p)) === JSON.stringify(b), 'a tick in Present moves nothing');
  const f = JSON.parse(await file(p)); console.log(JSON.stringify(f.pages[0].items)); check(f.pages[0].items[1].tasks[0].done === true, 'tick saved');
  await p.key('Escape'); await sleep(500); await p.guest(`${ED}.view.element.focus(); return true`); await p.key('z', { code: 'KeyZ', ctrl: true }); await sleep(2500);
  check(JSON.parse(await file(p)).pages[0].items[1].tasks[0].done !== true && JSON.stringify(await frames(p)) === JSON.stringify(b), 'Undo takes back the tick, nothing moves');
  await p.close();
};
