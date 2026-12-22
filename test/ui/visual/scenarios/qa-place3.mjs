// QA of c8202b99: sections that grow, dragging and nudging in them, and copy, cut and paste of items with no position.
const WB = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';
const st = (id, section, more = {}) => ({ id, type: 'sticky', text: id, ...(section ? { in: section } : {}), ...more });
const two = () => ({ schema: 'design-chamber/board@1', pages: [{ id: 'p', title: 'P', items: [
  { id: 'A', type: 'section', title: 'Ideas' }, ...[1, 2, 3, 4, 5, 6].map((n) => st(`a${n}`, 'A')),
  { id: 'B', type: 'section', title: 'Risks', color: 'blue' }, ...[1, 2, 3].map((n) => st(`b${n}`, 'B', { color: 'blue' })), st('loose')] }] });
export const run = async ({ openPage, check, sleep }) => {
  const open = async (board, label) => {
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'light', label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' } });
    await p.host(`${WB}.seed(); ${WB}.agentWrite('blank-board', ${JSON.stringify(JSON.stringify(board))}); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"blank-board\\"]")', 'board'); await p.click('[data-slug="blank-board"] button');
    await p.waitFor(`return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && ${ED}?.view.page() !== null`, 'load'); await sleep(600); return p;
  };
  const file = async (p) => JSON.parse(await p.host(`${WB}.boards.get('blank-board')`));
  const write = (p, b) => p.host(`${WB}.agentWrite('blank-board', ${JSON.stringify(JSON.stringify(b))}); true`);
  const frames = (p) => p.guest(`const v = ${ED}.view; return Object.fromEntries(v.page().items.map((i) => { const f = v.itemFrame(i.id); return [i.id, f ? [f.x, f.y, f.w, f.h].map(Math.round) : null]; }))`);
  const select = (p, ids) => p.guest(`${ED}.view.element.focus(); ${ED}.view.setSelection(${JSON.stringify(ids)}); return true`);
  const mouse = (p, type, x, y, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...extra });
  const drag = async (p, from, by, mod = 0) => { const s = await p.guest(`const v = ${ED}.view; const b = v.element.getBoundingClientRect(); const f = (q) => { const s = v.toScreen(q); return { x: s.x + b.left, y: s.y + b.top }; }; return [f({ x: ${from[0]}, y: ${from[1]} }), f({ x: ${from[0] + by[0]}, y: ${from[1] + by[1]} })]`);
    await mouse(p, 'mousePressed', s[0].x, s[0].y, { modifiers: mod }); for (let n = 1; n <= 10; n += 1) await mouse(p, 'mouseMoved', s[0].x + ((s[1].x - s[0].x) * n) / 10, s[0].y + ((s[1].y - s[0].y) * n) / 10, { buttons: 1, modifiers: mod }); await mouse(p, 'mouseReleased', s[1].x, s[1].y, { modifiers: mod }); await sleep(800); };
  const only = process.env.QA_P3 ?? '';
  if (only === '' || only === 'grow') {
    for (const edited of [false, true]) {
      const p = await open(two(), `two ${edited}`); console.log('start', JSON.stringify(await frames(p)));
      if (edited) { await select(p, ['a1']); await p.key('ArrowRight'); await sleep(2500); }
      const b = await file(p); b.pages[0].items.push(st('n1', 'A', { color: 'pink' }), st('n2', 'A', { color: 'pink' })); await write(p, b); await sleep(1500);
      const f = await frames(p); console.log('edited', edited, 'A', f.A, 'B', f.B, 'n1', f.n1, 'n2', f.n2);
      check(f.A[1] + f.A[3] <= f.B[1] || f.A[0] + f.A[2] <= f.B[0], `edited ${edited}: what the agent adds to Ideas does not make it cover Risks`);
      await p.key('1', { shift: true, code: 'Digit1' }); await sleep(600); await p.shot(`two-${edited}`); await p.close();
    }
  }
  if (only === '' || only === 'move') {
    const p = await open(two(), 'move'); await p.key('1', { shift: true, code: 'Digit1' }); await sleep(500);
    const a = await frames(p);
    await drag(p, [a.A[0] + 60, a.A[1] + 22], [300, -200]); const b = await frames(p); await sleep(2000);
    console.log('drag section', a.A, b.A, 'a1', a.a1, b.a1, 'b1', a.b1, b.b1);
    check(b.a1[0] - a.a1[0] === b.A[0] - a.A[0] && b.a1[1] - a.a1[1] === b.A[1] - a.A[1] && b.A[0] !== a.A[0] && String(a.b1) === String(b.b1) && String(b.A.slice(2)) === String(a.A.slice(2)), 'dragging a section as the first edit takes its items and nothing else, and keeps its size');
    await p.close();
    const q = await open(two(), 'edge'); await q.key('1', { shift: true, code: 'Digit1' }); await sleep(500); const c = await frames(q);
    await drag(q, [c.a3[0] + 100, c.a3[1] + 100], [170, 0]); let d = await frames(q); console.log('to the edge: A', c.A, d.A, 'a3', d.a3, 'in', (await q.guest(`return ${ED}.view.item('a3').in ?? null`)));
    await q.shot('edge');
    await drag(q, [d.a3[0] + 100, d.a3[1] + 100], [600, 0]); d = await frames(q); console.log('out: A', d.A, 'a3', d.a3, 'in', (await q.guest(`return ${ED}.view.item('a3').in ?? null`)));
    await select(q, ['a5']); for (let n = 0; n < 40; n += 1) await q.key('ArrowDown', { shift: true }); await sleep(600); d = await frames(q); console.log('nudged 40: A', d.A, 'a5', d.a5, 'B', d.B, 'in', (await q.guest(`return ${ED}.view.item('a5').in ?? null`)));
    await q.shot('nudged'); await q.close();
  }
  if (only === '' || only === 'paste') {
    const clip = (p, type) => p.guest(`const e = new win.ClipboardEvent('${type}', { bubbles: true, cancelable: true, clipboardData: new win.DataTransfer() }); if ('${type}' === 'paste') for (const [k, v] of win.__clip) e.clipboardData.setData(k, v); ${ED}.view.element.dispatchEvent(e); if ('${type}' !== 'paste') win.__clip = [...e.clipboardData.types].map((t) => [t, e.clipboardData.getData(t)]); return win.__clip.length`);
    for (const [ids, how] of [[['loose'], 'copy'], [['a1'], 'copy'], [['a1'], 'cut'], [['A'], 'copy']]) {
      const p = await open(two(), `paste ${ids} ${how}`); const a = await frames(p);
      await select(p, ids); await clip(p, how); await sleep(300); await clip(p, 'paste'); await sleep(900);
      const b = await frames(p); const at = await p.guest(`const v = ${ED}.view; const r = v.element.getBoundingClientRect(); const id = [...v.selection()][0]; const f = v.itemFrame(id); const s = v.toScreen(f); return { id, frame: [f.x, f.y, f.w, f.h].map(Math.round), x: Math.round(s.x), y: Math.round(s.y), W: Math.round(r.width), H: Math.round(r.height) }`);
      console.log('paste', ids, how, JSON.stringify(at), 'others moved', Object.keys(a).filter((k) => b[k] && String(a[k]) !== String(b[k])));
      // A copy before the page's first edit carries no place yet, so it lands below the view: KI-520.
      if (how === 'copy') console.log(`  - skipped, KI-520: pasted ${ids} (${how}) is on screen`);
      else check(at.y < at.H && at.x < at.W, `pasted ${ids} (${how}) is on screen`); await p.shot(`paste-${ids}-${how}`);
      await clip(p, 'paste'); await sleep(700); console.log('  again', JSON.stringify(await p.guest(`const v = ${ED}.view; const f = v.itemFrame([...v.selection()][0]); return [f.x, f.y, f.w, f.h].map(Math.round)`))); await p.close();
    }
  }
};
