// Dragging topics and keeping branch colours: a main branch keeps its colour when another is added, moved or removed,
// the gap between two siblings is a place to drop, and the words and the slot that say where a drop will land.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { V_GAP } from '../../../../src/shared/board/mindmap/layout.ts';
import { addChild, addSibling, deleteTopic, moveTopic, reorderTopic, type TopicEdit } from '../../../../src/shared/board/mindmap/tree.ts';
import { applyOps } from '../../../../src/shared/board/ops.ts';
import type { BoardFile, BoardItem, BoardOp } from '../../../../src/shared/board/schema.ts';
import { keepBranchColours } from '../../../../src/ui/model/board/mindmap/colours.ts';
import { dropTarget, landingOf } from '../../../../src/ui/model/board/mindmap/drop.ts';
import { mapGeometry } from '../../../../src/ui/model/board/mindmap/geometry.ts';
import { branchColour } from '../../../../src/ui/model/board/mindmap/scene.ts';
import { launchMap } from './fixtures.ts';

const fileOf = (items: BoardItem[]): BoardFile => ({ schema: 'design-chamber/board@1', pages: [{ id: 'p', title: 'P', items }] }) as BoardFile;

/** The map after an edit, with the colour pins the controller adds to the same step. */
const run = (map: BoardItem, edit: TopicEdit): BoardItem => {
  assert.ok(edit.ok);
  const ops: BoardOp[] = [...edit.ops, ...keepBranchColours(map, edit.ops)];
  const result = applyOps(fileOf([map]), ops);
  assert.deepEqual(result.skipped, []);
  return result.board.pages[0]?.items[0] as BoardItem;
};

/** The colour each topic is drawn in. */
const colours = (map: BoardItem): Record<string, string | undefined> => Object.fromEntries(mapGeometry(map).topics.map((topic) => [topic.id, branchColour(topic)]));

const ref = (map: BoardItem): { id: string; root: unknown } => ({ id: map.id, root: map.root });

describe('branch colours stay put', () => {
  const start = launchMap();
  const before = colours(start);

  const unchanged = (after: BoardItem, ids: readonly string[]): void => {
    const now = colours(after);
    for (const id of ids) assert.equal(now[id], before[id], `${id} keeps its colour`);
  };

  test('a topic dropped as a new main branch between two others', () => {
    const after = run(start, moveTopic(ref(start), 't_blog', 't_root', 1));
    unchanged(after, ['t_price', 't_mkt', 't_eng', 't_sup', 't_bill', 't_free']);
    assert.equal(colours(after).t_blog, before.t_blog, 'the moved topic keeps the colour it had');
  });

  test('a main branch moved under another one, and one deleted', () => {
    const moved = run(start, moveTopic(ref(start), 't_mkt', 't_sup'));
    unchanged(moved, ['t_price', 't_eng', 't_sup', 't_bill']);
    assert.equal(colours(moved).t_mkt, before.t_sup, 'it joins the branch it moved into');
    // The same after its colour was written down by an earlier move.
    const pinned = run(start, reorderTopic(ref(start), 't_mkt', 'up'));
    assert.equal(colours(run(pinned, moveTopic(ref(pinned), 't_mkt', 't_sup'))).t_mkt, before.t_sup);
    unchanged(run(start, deleteTopic(ref(start), 't_price')), ['t_mkt', 't_eng', 't_sup', 't_bill']);
  });

  test('a main branch moved up and down', () => {
    unchanged(run(start, reorderTopic(ref(start), 't_mkt', 'up')), ['t_price', 't_mkt', 't_eng', 't_sup']);
  });

  test('a new main branch takes a colour no other main branch has, and shifts none', () => {
    const after = run(start, addSibling(ref(start), 't_price', 't_new'));
    unchanged(after, ['t_price', 't_mkt', 't_eng', 't_sup']);
    const now = colours(after);
    assert.ok(![now.t_price, now.t_mkt, now.t_eng, now.t_sup].includes(now.t_new), `t_new is ${now.t_new}`);
  });

  test('an edit that shifts nothing writes no colour', () => {
    const edit = addChild(ref(start), 't_sup', 't_new');
    assert.ok(edit.ok);
    assert.deepEqual(keepBranchColours(start, edit.ops), []);
  });
});

describe('where a dragged topic lands', () => {
  const map = launchMap();
  const geo = mapGeometry(map);
  const box = (id: string) => {
    const topic = geo.byId.get(id);
    assert.ok(topic);
    return topic.box;
  };

  test('the gap between two siblings is a drop zone, not a dead spot', () => {
    const free = box('t_free');
    const target = dropTarget(geo, 't_blog', { x: free.x + free.w / 2, y: free.y + free.h + V_GAP / 2 });
    assert.equal(target.kind, 'between');
    assert.ok(target.kind === 'between' && target.parent === 't_price' && target.index === 1, JSON.stringify(target));
  });

  test('says the parent and the place in plain words', () => {
    assert.equal(landingOf(geo, 't_blog', { kind: 'child', target: 't_sup' })?.words, 'Add under "Support"');
    const team = box('t_team');
    const above = dropTarget(geo, 't_blog', { x: team.x + team.w / 2, y: team.y + 2 });
    assert.equal(landingOf(geo, 't_blog', above)?.words, 'Under "Pricing", before "Team plan"');
    const mkt = box('t_mkt');
    const main = dropTarget(geo, 't_blog', { x: mkt.x + mkt.w / 2, y: mkt.y + mkt.h - 2 });
    assert.equal(landingOf(geo, 't_blog', main)?.words, 'New main branch, after "Marketing"');
    assert.equal(landingOf(geo, 't_blog', { kind: 'none' })?.words, 'Stays where it is');
  });

  test('a child drop marks a free slot beside the target or under its last child', () => {
    const leaf = landingOf(geo, 't_blog', { kind: 'child', target: 't_sup' });
    assert.equal(leaf?.parent, 't_sup');
    assert.ok(leaf?.slot && leaf.slot.x > box('t_sup').x + box('t_sup').w, 'right of a leaf');
    const full = landingOf(geo, 't_blog', { kind: 'child', target: 't_price' });
    assert.ok(full?.slot && full.slot.y > box('t_ent').y + box('t_ent').h - 1, 'under the last child');
  });
});
