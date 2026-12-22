// QA round 4 of the saved places: new items keep clear of a mind map beside the section that grows for them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { missingPlacementOps } from '../../../src/shared/board/placement.ts';
import { placedPage } from '../../../src/shared/board/present.ts';
import { applyOps } from '../../../src/shared/board/ops.ts';
import { mapGeometry } from '../../../src/ui/model/board/mindmap/geometry.ts';
import type { BoardFile, BoardItem, BoardPage } from '../../../src/shared/board/schema.ts';

const st = (id: string): BoardItem => ({ id, type: 'sticky', in: 'A', text: id }) as BoardItem;

test('a sticky added to a section does not land on the mind map under it, and the section does not cover the map', () => {
  const map = { id: 'mm', type: 'mindmap', layout: 'both', root: { id: 'r', text: 'Launch', children: ['a', 'b', 'c', 'd'].map((t) => ({ id: `t${t}`, text: `Branch ${t}`, children: [{ id: `u${t}`, text: 'About this branch of it' }] })) } } as unknown as BoardItem;
  const page = { id: 'p', title: 'P', items: [{ id: 'A', type: 'section' } as BoardItem, ...[1, 2, 3, 4, 5, 6].map((n) => st(`a${n}`)), map] } as BoardPage;
  const saved = applyOps({ schema: 'design-chamber/board@1', pages: [page] } as BoardFile, missingPlacementOps(page)).board.pages[0] as BoardPage;
  const items = new Map(placedPage({ ...saved, items: [...saved.items, st('n1'), st('n2')] }).items.map((item) => [item.id, item]));
  const at = mapGeometry(items.get('mm') as BoardItem).bounds;
  assert.ok(at.y > 600, 'the map is under the section');
  for (const id of ['n1', 'n2', 'A']) {
    const box = items.get(id) as BoardItem;
    const [x, y, w, h] = [Number(box.x), Number(box.y), Number(box.w), Number(box.h)];
    // Mutation: take a map's x and y from its size record, as `{ x, y, ...footprint(item) }` does.
    assert.ok(x >= at.x + at.w || x + w <= at.x || y >= at.y + at.h || y + h <= at.y, `${id} at ${x},${y} ${w}x${h} meets the map at ${JSON.stringify(at)}`);
  }
});
