// QA of c8202b99: a section that grows never covers what is not in it, and the check sees the page the editor draws.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { missingPlacementOps } from '../../../src/shared/board/placement.ts';
import { placedPage } from '../../../src/shared/board/present.ts';
import { boardModel } from '../../../src/shared/board/check-rules.ts';
import { applyOps } from '../../../src/shared/board/ops.ts';
import type { BoardFile, BoardItem, BoardPage } from '../../../src/shared/board/schema.ts';
import { randomBoard } from './helpers.ts';
import { TEST_LOOK } from './scene-fixtures.ts';

const st = (id: string, section: string): BoardItem => ({ id, type: 'sticky', text: id, in: section }) as BoardItem;
const pageWith = (items: BoardItem[]): BoardPage => ({ id: 'p', title: 'P', items }) as BoardPage;
/** The page after the editor saved its places. */
const saved = (page: BoardPage): BoardPage => applyOps({ schema: 'design-chamber/board@1', pages: [page] } as BoardFile, missingPlacementOps(page)).board.pages[0] as BoardPage;
const boxOf = (page: BoardPage, id: string) => { const i = placedPage(page).items.find((item) => item.id === id) as BoardItem; return { x: Number(i.x), y: Number(i.y), w: Number(i.w ?? (i.type === 'section' ? 800 : 200)), h: Number(i.h ?? (i.type === 'section' ? 600 : 200)) }; };
const meet = (a: ReturnType<typeof boxOf>, b: ReturnType<typeof boxOf>): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

for (const arrange of ['grid', 'row', 'column'] as const) {
  for (const extra of [1, 2, 5, 9]) {
    test(`two sections without sizes, places saved, ${extra} added to the first (${arrange}): it does not cover the second`, () => {
      const page = saved(pageWith([{ id: 'A', type: 'section', arrange } as BoardItem, ...[1, 2, 3, 4, 5, 6].map((n) => st(`a${n}`, 'A')), { id: 'B', type: 'section' } as BoardItem, ...[1, 2, 3].map((n) => st(`b${n}`, 'B'))]));
      const before = boxOf(page, 'B');
      const next = { ...page, items: [...page.items, ...Array.from({ length: extra }, (_, n) => st(`n${n}`, 'A'))] };
      assert.deepEqual(boxOf(next, 'B'), before, 'Risks stays');
      assert.equal(meet(boxOf(next, 'A'), before), false, `${JSON.stringify(boxOf(next, 'A'))} covers ${JSON.stringify(before)}`);
    });
  }
}

test('the check sees every section where and as big as the editor draws it', () => {
  let sections = 0;
  for (let seed = 1; seed <= 300; seed += 1) {
    const board = randomBoard(seed);
    for (const page of board.pages) for (const cut of ['none', 'size', 'half']) {
      const items = page.items.map((item, n) => { const next = { ...item } as BoardItem; if (cut !== 'none' && item.type === 'section') { delete next.w; if (cut === 'size') delete next.h; } if (cut === 'half' && n % 2 === 0) { delete next.x; delete next.y; } return next; });
      const one = { ...page, items } as BoardPage;
      const drawn = new Map(placedPage(one).items.map((item) => [item.id, item]));
      const seen = boardModel({ ...board, pages: [one] }, TEST_LOOK).pages[0]!;
      for (const item of one.items) if (item.type === 'section') {
        const a = drawn.get(item.id)!; const b = seen.items.get(item.id)!; sections += 1;
        assert.deepEqual([b.x, b.y, b.w, b.h], [a.x, a.y, a.w, a.h], `seed ${seed} ${cut} ${item.id}`);
      }
    }
  }
  assert.ok(sections > 300, String(sections));
});
