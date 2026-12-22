// QA round 4: the same boards on two builds. An agent's sticky must not land on a mind map beside the section it grows.
const WB = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';
const st = (id, s) => ({ id, type: 'sticky', text: id, ...(s ? { in: s } : {}) });
const sec = (id, title, n, color) => [{ id, type: 'section', title, color }, ...Array.from({ length: n }, (_, k) => st(`${id}${k + 1}`, id))];
const map = { id: 'mm', type: 'mindmap', layout: 'both', root: { id: 'r', text: 'Launch v2', children: ['People', 'Product', 'Risks', 'Money'].map((t, n) => ({ id: `t${n}`, text: t, children: [{ id: `u${n}`, text: `About ${t}` }] })) } };
const table = { id: 'tb', type: 'table', rows: [['Task', 'Who'], ['Copy', 'Ana'], ['Ads', 'Ben']] };
const BOARDS = { map: [...sec('A', 'Ideas', 6, 'yellow'), map], mixed: [{ id: 'tx', type: 'text', text: 'Launch plan', size: 'l' }, map, ...sec('A', 'Ideas', 6, 'yellow'), table, ...sec('B', 'Risks', 4, 'blue')] };
export const run = async ({ openPage, check, sleep }) => {
  for (const [name, items] of Object.entries(BOARDS)) {
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'light', label: name, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' } });
    await p.host(`${WB}.seed(); ${WB}.agentWrite('blank-board', ${JSON.stringify(JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'p', title: 'P', items }] }))}); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"blank-board\\"]")', 'board'); await p.click('[data-slug="blank-board"] button');
    await p.waitFor(`return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && ${ED}?.view.page() !== null`, 'load'); await sleep(600);
    // Two user edits: nudged right and back.
    await p.guest(`${ED}.view.element.focus(); ${ED}.view.setSelection(['A1']); return true`); await sleep(200); await p.key('ArrowRight'); await p.key('ArrowLeft'); await sleep(2500);
    for (let n = 1; n <= 3; n += 1) { const b = JSON.parse(await p.host(`${WB}.boards.get('blank-board')`)); b.pages[0].items.push({ ...st(`new ${n}`.replace(' ', '_'), 'A'), color: 'pink' }); await p.host(`${WB}.agentWrite('blank-board', ${JSON.stringify(JSON.stringify(b))}); true`); await sleep(900); }
    const f = await p.guest(`const v = ${ED}.view; return Object.fromEntries(v.page().items.map((i) => { const f = v.itemFrame(i.id); return [i.id, f ? { x: f.x, y: f.y, w: f.w, h: f.h } : null]; }))`);
    const meet = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    console.log(name, 'A', JSON.stringify(f.A), 'map', JSON.stringify(f.mm), 'new_1', JSON.stringify(f.new_1), 'B', JSON.stringify(f.B));
    check([1, 2, 3].every((n) => !meet(f[`new_${n}`], f.mm)), `${name}: no new sticky lands on the mind map`);
    await p.guest(`${ED}.view.setSelection([]); return true`); await p.guest('doc.querySelector(".dc-wb-chrome [aria-label=\\"Close\\"], .dc-wb-chrome [aria-label=\\"Dismiss\\"]")?.click(); return true'); await p.key('1', { shift: true, code: 'Digit1' }); await sleep(700); await p.shot(`r4-${name}`); await p.close();
  }
};
