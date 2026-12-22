// QA of f39b44eb: what saving the drawn places may not break. The first two tests are red until sizes stay out of the save.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRig, itemOf, moveTo, setText, settle } from './rig.ts';
import { placeMissing } from '../../../src/shared/board/placement.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import type { BoardFile, BoardItem, BoardOp } from '../../../src/shared/board/schema.ts';
const ex = (): BoardFile => { const p = parseBoard(readFileSync('rules/examples/whiteboard-mindmap/board.json','utf8')); assert.ok(p.ok); return p.board; };
import { defaultSize } from '../../../src/shared/board/placement.ts';
const frame = (b: BoardFile | null, id: string) => { const page = b!.pages.find((p) => p.items.some((i) => i.id === id))!; const i = page.items.find((x) => x.id === id)!; const p = placeMissing(page).get(id); const d = defaultSize(i); return { x: i.x ?? p?.x, y: i.y ?? p?.y, w: i.w ?? p?.w ?? d.w, h: i.h ?? p?.h ?? d.h }; };
const spill = (b: BoardFile | null) => { const page = b!.pages[0]!; const s = frame(b, 'sec_ideas') as any; return page.items.filter((i) => i.in === 'sec_ideas').filter((i) => { const f = frame(b, i.id) as any; return f.y + f.h > s.y + s.h || f.x + f.w > s.x + s.w; }).map((i) => i.id); };
const add = (n: number): BoardOp => ({ op: 'add', page: 'pg_main', item: { id: `ag_${n}`, type: 'sticky', in: 'sec_ideas', text: `Agent ${n}` } });
test('after one user edit a section without a size still grows for what the agent adds to it', async () => {
  const rig = createRig(ex()); const doc = await rig.open();
  doc.apply([setText('st_demo', 'Weekly demo!')], 'Edit'); await rig.drain(doc);
  rig.agent([add(1), add(2), add(3), add(4)]); await rig.deliver();
  assert.deepEqual(spill(doc.state().board), []);
  doc.dispose();
});
test('after one user edit a table without a size still grows for the rows the agent adds', async () => {
  const board = ex(); board.pages[0]!.items.push({ id: 'tb', type: 'table', rows: [['a', 'b'], ['c', 'd']] } as unknown as BoardItem);
  const rig = createRig(board); const doc = await rig.open(); const was = frame(doc.state().board, 'tb').h as number;
  doc.apply([setText('st_demo', 'Weekly demo!')], 'Edit'); await rig.drain(doc);
  rig.agent([{ op: 'set', id: 'tb', props: { rows: [['a', 'b'], ['c', 'd'], ['e', 'f'], ['g', 'h']] } }]); await rig.deliver();
  assert.equal(frame(doc.state().board, 'tb').h, was * 2);
  doc.dispose();
});
test('3000 unplaced + long queue: every save goes through', async () => {
  const items = Array.from({ length: 2999 }, (_, n) => ({ id: `s_${n}`, type: 'sticky', text: `n ${n}` })) as BoardItem[];
  const rig = createRig({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'B', items }] }); const doc = await rig.open();
  for (let n = 0; n < 5; n++) doc.apply(items.slice(0, 2900).map((i) => setText(i.id, `t${n}`)), 'E');
  await rig.drain(doc);
  assert.ok(rig.patchAnswers.every((a) => a.status === 200));
  assert.deepEqual([doc.state().pending, itemOf(rig.file(), 's_5')?.text, typeof itemOf(rig.file(), 's_2998')?.x], [0, 't4', 'number']);
  doc.dispose();
});
test('draft kept without places; agent rewrites meanwhile; user move survives', async () => {
  const items = Array.from({ length: 700 }, (_, n) => ({ id: `s_${n}`, type: 'sticky', text: `Sticky number ${n} with a few words on it` })) as BoardItem[];
  const rig = createRig({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'B', items }] }); const doc = await rig.open();
  doc.apply([setText('s_3', 'mine')], 'E'); doc.apply([moveTo('s_4', 9000, 9000)], 'M'); doc.apply([{ op: 'remove', id: 's_5' }], 'D'); await settle();
  rig.agent([moveTo('s_6', -5000, -5000), setText('s_7', 'agent')]);
  const again = await rig.open({ writer: 'w_otherview0002' }); await rig.drain(again); const f = rig.file();
  assert.deepEqual([itemOf(f, 's_3')?.text, itemOf(f, 's_4')?.x, itemOf(f, 's_5'), itemOf(f, 's_6')?.x, itemOf(f, 's_7')?.text], ['mine', 9000, null, -5000, 'agent']);
  again.dispose(); doc.dispose();
});
test('whole draft restored after another view moved an item and the agent another', async () => {
  const rig = createRig(ex()); const dead = await rig.open(); dead.apply([setText('st_demo', 'mine')], 'E'); await settle();
  const saved = structuredClone([...rig.draft.values]);
  // other view, own store: user moves st_call; agent moves map
  const other = await rig.open({ writer: 'w_otherview0003', draft: null as never }); other.apply([moveTo('st_call', 7000, 7000)], 'M'); await rig.drain(other); other.dispose();
  rig.agent([moveTo('mm_launch', -3000, -3000)]); rig.draft.values.clear(); for (const [k, v] of saved) rig.draft.values.set(k, v);
  const again = await rig.open({ writer: 'w_otherview0002' }); await rig.drain(again); const f = rig.file();
  assert.deepEqual([itemOf(f, 'st_demo')?.text, itemOf(f, 'st_call')?.x, itemOf(f, 'mm_launch')?.x], ['mine', 7000, -3000]);
  again.dispose(); dead.dispose();
});
test('agent moves the item the user edited in flight, partial positions, removal', async () => {
  const rig = createRig(ex()); const doc = await rig.open(); doc.apply([setText('st_demo', 'mine')], 'E');
  rig.agent([moveTo('st_demo', 1, 2), { op: 'set', id: 'st_call', props: { x: 77 } }, { op: 'remove', id: 'st_help' }]);
  await rig.clock.advance(2000); await rig.drain(doc); const f = rig.file();
  assert.deepEqual([itemOf(f, 'st_demo')?.text, itemOf(f, 'st_demo')?.x, itemOf(f, 'st_demo')?.y, itemOf(f, 'st_call')?.x, itemOf(f, 'st_help')], ['mine', 1, 2, 77, null]);
  doc.dispose();
});
