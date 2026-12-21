// WP-W4-B: the mind map's pure model (keys, arrows, drops, the tidy slide, the screen reader's tree, the map edits, the
// ⋯ menu, the geometry the drawing and the hit tests share, and a map's move through the select tool's commit).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { BOARD_MAP_TOPICS_MAX } from '../../../../src/shared/limits.ts';
import { measureTopic } from '../../../../src/shared/board/mindmap/layout.ts';
import { outlineLines } from '../../../../src/shared/board/mindmap/outline.ts';
import { applyOps } from '../../../../src/shared/board/ops.ts';
import { flattenTopics } from '../../../../src/shared/board/mindmap/tree.ts';
import type { BoardFile, BoardItem, BoardOp, Topic } from '../../../../src/shared/board/schema.ts';
import { lightLook as look } from '../../../../src/shared/board/scene/look.ts';
import { opsForCommit } from '../../../../src/ui/model/board/commit-ops.ts';
import { MAP_HINT, topicLabel, treeItems, treeLabel, TREE_NODES_MAX } from '../../../../src/ui/model/board/mindmap/a11y.ts';
import { DETACH_MARGIN, dropEdit, dropTarget } from '../../../../src/ui/model/board/mindmap/drop.ts';
import { convertToStickies, keptTopicOps, mapSettingOps, newMapOps, pageTopicIds, pasteOutline, remintMapCopies, remintTopics, topicIdsOf } from '../../../../src/ui/model/board/mindmap/edits.ts';
import { badgeAt, badgeLabel, frameOffset, mapGeometry, topicAt, togglePoint } from '../../../../src/ui/model/board/mindmap/geometry.ts';
import { keyInputOf, mapKeyAction, typingKeyAction, type MapKeyInput } from '../../../../src/ui/model/board/mindmap/keys.ts';
import { mapMenu, runMapMenu } from '../../../../src/ui/model/board/mindmap/menu.ts';
import { topicToward } from '../../../../src/ui/model/board/mindmap/nav.ts';
import { BRANCH_COLOURS, mapScene, movedGeometry } from '../../../../src/ui/model/board/mindmap/scene.ts';
import { cornersOf, easeOut, tweenAt, tweenStarts } from '../../../../src/ui/model/board/mindmap/tween.ts';
import { commitFromNudge } from '../../../../src/ui/model/board/nudge.ts';
import { board, item } from '../helpers.ts';
import { bigRoot, hostileRoot, launchMap, launchRoot, layoutsPage, t } from './fixtures.ts';

const input = (over: Partial<MapKeyInput>): MapKeyInput => ({ key: '', code: '', shift: false, alt: false, mod: false, other: false, composing: false, repeat: false, ...over });
const fileOf = (items: BoardItem[]): BoardFile => ({ schema: 'design-chamber/board@1', pages: [{ id: 'p', title: 'P', items }] }) as BoardFile;
const apply = (items: BoardItem[], ops: BoardOp[]): BoardItem[] => {
  const result = applyOps(fileOf(items), ops);
  assert.deepEqual(result.skipped, [], 'no operation is skipped');
  return result.board.pages[0]?.items ?? [];
};

describe('keys (AD-16, AD-18)', () => {
  test('a selected topic: Tab, Shift+Tab, Enter, Shift+Enter, F2, Space, a letter, Delete, the arrows, Alt+arrows, Ctrl+., Escape', () => {
    assert.deepEqual(mapKeyAction(input({ key: 'Tab' })), { kind: 'add-child' });
    assert.deepEqual(mapKeyAction(input({ key: 'Tab', shift: true })), { kind: 'outdent' });
    assert.deepEqual(mapKeyAction(input({ key: 'Enter' })), { kind: 'add-sibling', where: 'after' });
    assert.deepEqual(mapKeyAction(input({ key: 'Enter', shift: true })), { kind: 'add-sibling', where: 'before' });
    assert.deepEqual(mapKeyAction(input({ key: 'F2' })), { kind: 'edit', caret: 'end' });
    assert.deepEqual(mapKeyAction(input({ key: ' ' })), { kind: 'edit', caret: 'end' });
    assert.deepEqual(mapKeyAction(input({ key: 'h' })), { kind: 'edit', caret: 'all' });
    assert.deepEqual(mapKeyAction(input({ key: 'é' })), { kind: 'edit', caret: 'all' });
    assert.deepEqual(mapKeyAction(input({ key: 'Delete' })), { kind: 'delete' });
    assert.deepEqual(mapKeyAction(input({ key: 'Backspace' })), { kind: 'delete' });
    assert.deepEqual(mapKeyAction(input({ key: 'ArrowLeft' })), { kind: 'go', direction: 'left' });
    assert.deepEqual(mapKeyAction(input({ key: 'ArrowUp', alt: true })), { kind: 'reorder', to: 'up' });
    assert.deepEqual(mapKeyAction(input({ key: 'ArrowDown', alt: true })), { kind: 'reorder', to: 'down' });
    assert.deepEqual(mapKeyAction(input({ key: '.', mod: true })), { kind: 'toggle' });
    assert.deepEqual(mapKeyAction(input({ key: '>', code: 'Period', mod: true })), { kind: 'toggle' }, 'the place of the key counts too');
    assert.deepEqual(mapKeyAction(input({ key: 'Escape' })), { kind: 'leave' });
  });

  test('nothing acts while an IME composes; held keys repeat only the arrows; other shortcuts go to the board', () => {
    for (const key of ['Enter', 'Tab', 'Escape', 'a', 'Process']) assert.equal(mapKeyAction(input({ key, composing: true })), null, key);
    assert.equal(mapKeyAction(input({ key: 'Process' })), null);
    assert.equal(mapKeyAction(input({ key: 'Tab', repeat: true })), null);
    assert.deepEqual(mapKeyAction(input({ key: 'ArrowDown', repeat: true })), { kind: 'go', direction: 'down' });
    assert.equal(mapKeyAction(input({ key: 'c', mod: true })), null, 'Ctrl+C is the clipboard');
    assert.equal(mapKeyAction(input({ key: 'z', mod: true })), null, 'Ctrl+Z is undo');
    assert.equal(mapKeyAction(input({ key: '.', other: true })), null);
    assert.equal(mapKeyAction(input({ key: 'ArrowLeft', shift: true })), null);
  });

  test('typing: Enter finishes and adds a sibling, Tab a child, Escape finishes; Shift+Enter and composing are the field\'s', () => {
    assert.deepEqual(typingKeyAction(input({ key: 'Enter' })), { kind: 'finish-and-add', add: 'sibling' });
    assert.deepEqual(typingKeyAction(input({ key: 'Tab' })), { kind: 'finish-and-add', add: 'child' });
    assert.deepEqual(typingKeyAction(input({ key: 'Escape' })), { kind: 'finish' });
    assert.equal(typingKeyAction(input({ key: 'Enter', shift: true })), null);
    assert.equal(typingKeyAction(input({ key: 'Enter', composing: true })), null);
    assert.equal(typingKeyAction(input({ key: 'Tab', composing: true })), null);
    assert.equal(typingKeyAction(input({ key: 'a' })), null);
  });

  test('keyInputOf reads Cmd as the modifier on a Mac and Ctrl elsewhere; keyCode 229 is composing', () => {
    const base = { key: '.', code: 'Period', shiftKey: false, altKey: false, ctrlKey: false, metaKey: true, isComposing: false, repeat: false, keyCode: 190 };
    assert.equal(keyInputOf(base, true).mod, true);
    assert.equal(keyInputOf(base, false).mod, false);
    assert.equal(keyInputOf(base, false).other, true);
    assert.equal(keyInputOf({ ...base, metaKey: false, keyCode: 229 }, false).composing, true);
  });
});

describe('geometry and the drawing', () => {
  const map = launchMap();
  const geo = mapGeometry(map);

  test('the central topic sits at the item\'s x, y; sizes are the shared measure\'s', () => {
    const root = geo.byId.get('t_root');
    assert.ok(root);
    assert.equal(root.box.x, 120);
    assert.equal(root.box.y, 260);
    for (const topic of geo.topics) {
      const size = measureTopic(topic.topic, topic.depth, topic.shape);
      assert.equal(topic.box.w, size.w, topic.id);
      assert.equal(topic.box.h, size.h, topic.id);
    }
  });

  test('a collapsed branch hides its topics and shows a +N badge; the geometry is cached per item', () => {
    assert.equal(geo.byId.has('t_script'), false);
    const video = geo.byId.get('t_video');
    assert.ok(video?.badge);
    assert.equal(video.hidden, 3);
    assert.equal(badgeLabel(3), '+3');
    assert.equal(badgeLabel(12_000), '+999');
    const b = video.badge;
    assert.equal(badgeAt(geo, { x: b.x + b.w / 2, y: b.y + b.h / 2 })?.id, 't_video');
    assert.equal(mapGeometry(map), geo, 'the same item gives the same geometry');
    assert.equal(geo.count, 15);
  });

  test('hit tests, toggles and the frame offset', () => {
    const price = geo.byId.get('t_price');
    assert.ok(price);
    assert.equal(topicAt(geo, { x: price.box.x + 2, y: price.box.y + 2 })?.id, 't_price');
    assert.equal(topicAt(geo, { x: geo.bounds.x - 400, y: geo.bounds.y })?.id, undefined);
    const toggle = togglePoint(geo, price, 10);
    assert.deepEqual(toggle, { x: price.box.x + price.box.w + 10, y: price.box.y + price.box.h / 2 });
    const leaf = geo.byId.get('t_free');
    assert.ok(leaf);
    assert.equal(togglePoint(geo, leaf, 10), null);
    const offset = frameOffset(map);
    assert.equal(geo.bounds.x - 120, offset.x);
    assert.equal(geo.bounds.y - 260, offset.y);
  });

  test('branch colours are the block palette without white, inherited down a branch', () => {
    assert.equal(BRANCH_COLOURS.includes('white'), false);
    const scene = mapScene(geo, look);
    assert.ok(scene.parts.length >= geo.topics.length, 'a part per topic at least');
    const price = geo.byId.get('t_price');
    const free = geo.byId.get('t_free');
    assert.equal(price?.branch, free?.branch);
  });

  test('a 500-topic map and a hostile one lay out within the caps without throwing', () => {
    const big = mapGeometry({ id: 'm', type: 'mindmap', x: 0, y: 0, root: bigRoot() } as BoardItem);
    assert.equal(big.count, BOARD_MAP_TOPICS_MAX);
    assert.equal(big.topics.length, BOARD_MAP_TOPICS_MAX);
    const hostile = mapGeometry({ id: 'h', type: 'mindmap', x: 0, y: 0, root: hostileRoot() } as BoardItem);
    assert.ok(hostile.byId.get('t_deep_32'));
    for (const topic of hostile.topics) assert.ok(Number.isFinite(topic.box.w) && topic.box.w > 0 && Number.isFinite(topic.box.h));
  });

  test('movedGeometry shifts the topics and the lines with them', () => {
    const corners = cornersOf(geo);
    const moved = movedGeometry(geo, new Map([...corners].map(([id, p]) => [id, { x: p.x + 10, y: p.y }])));
    assert.equal(moved.byId.get('t_price')?.box.x, (geo.byId.get('t_price')?.box.x ?? 0) + 10);
  });
});

describe('arrows on the drawn map', () => {
  test('right: left to the parent, right to the first child, up and down among siblings; a collapsed topic has no child', () => {
    const geo = mapGeometry(launchMap());
    assert.equal(topicToward(geo, 't_price', 'right'), 't_free');
    assert.equal(topicToward(geo, 't_free', 'left'), 't_price');
    assert.equal(topicToward(geo, 't_free', 'down'), 't_team');
    assert.equal(topicToward(geo, 't_team', 'up'), 't_free');
    assert.equal(topicToward(geo, 't_free', 'up'), null);
    assert.equal(topicToward(geo, 't_root', 'right'), 't_price');
    assert.equal(topicToward(geo, 't_root', 'left'), null);
    assert.equal(topicToward(geo, 't_video', 'right'), null);
  });

  test('both sides mirror on the left; an org chart goes down to children and across to siblings', () => {
    const page = layoutsPage();
    const both = mapGeometry(page.items.find((entry) => entry.id === 'map_both') as BoardItem);
    const left = both.topics.find((topic) => topic.side === 'left' && topic.depth === 2);
    assert.ok(left);
    assert.equal(topicToward(both, 'b_root', 'left') !== null, true);
    assert.equal(topicToward(both, left.id, 'right'), 'b_root');
    const down = mapGeometry(page.items.find((entry) => entry.id === 'map_down') as BoardItem);
    assert.equal(topicToward(down, 'd_root', 'down'), 'd_a');
    assert.equal(topicToward(down, 'd_a', 'up'), 'd_root');
    assert.equal(topicToward(down, 'd_a', 'right'), 'd_b');
  });
});

describe('drops (AD-16 "Rearrange")', () => {
  const map = launchMap();
  const geo = mapGeometry(map);
  const ctx = { map: { id: map.id, root: map.root }, page: 'p', newMapId: () => 'map_new' };
  const mid = (id: string, fy = 0.5): { x: number; y: number } => {
    const box = geo.byId.get(id)?.box;
    assert.ok(box);
    return { x: box.x + box.w / 2, y: box.y + box.h * fy };
  };

  test('onto a topic: its last child, in one transaction', () => {
    const target = dropTarget(geo, 't_sup', mid('t_eng'));
    assert.deepEqual(target, { kind: 'child', target: 't_eng' });
    const edit = dropEdit(geo, 't_sup', target, ctx);
    assert.ok(edit.ok);
    const items = apply([map], edit.ops);
    const eng = flattenTopics(items[0]?.root).byId.get('t_eng');
    assert.deepEqual(eng?.childIds, ['t_bill', 't_onb', 't_sup']);
  });

  test('over the top quarter of a sibling: before it', () => {
    const target = dropTarget(geo, 't_ent', mid('t_free', 0.1));
    assert.equal(target.kind, 'between');
    const edit = dropEdit(geo, 't_ent', target, ctx);
    assert.ok(edit.ok);
    const items = apply([map], edit.ops);
    assert.deepEqual(flattenTopics(items[0]?.root).byId.get('t_price')?.childIds, ['t_ent', 't_free', 't_team']);
  });

  test('never into its own branch; the central topic never moves; away from the map detaches it as a new map', () => {
    assert.deepEqual(dropTarget(geo, 't_mkt', mid('t_blog')), { kind: 'none' });
    assert.deepEqual(dropTarget(geo, 't_root', mid('t_price')), { kind: 'none' });
    const away = { x: geo.bounds.x + geo.bounds.w + DETACH_MARGIN + 10, y: geo.bounds.y };
    const target = dropTarget(geo, 't_mkt', away);
    assert.equal(target.kind, 'detach');
    const edit = dropEdit(geo, 't_mkt', target, ctx);
    assert.ok(edit.ok);
    const items = apply([map], edit.ops);
    const made = items.find((entry) => entry.id === 'map_new');
    assert.equal((made?.root as Topic | undefined)?.id, 't_mkt');
    assert.equal(flattenTopics(items[0]?.root).byId.has('t_blog'), false);
  });

  test('a free map keeps a topic where it is let go, from the central topic\'s corner', () => {
    const free = launchMap({ free: true });
    const g = mapGeometry(free);
    const at = { x: g.bounds.x + 20, y: g.bounds.y + g.bounds.h - 4 };
    const target = dropTarget(g, 't_sup', at, { x: 400, y: 500 });
    assert.deepEqual(target, { kind: 'place', at: { x: 400, y: 500 } });
    const edit = dropEdit(g, 't_sup', target, { ...ctx, map: { id: free.id, root: free.root } });
    assert.ok(edit.ok);
    assert.deepEqual(edit.ops, [{ op: 'topic-set', map: 'map_launch', id: 't_sup', props: { x: 280, y: 240 } }]);
  });
});

describe('the tidy slide (180 ms)', () => {
  test('topics slide from where they were; a new topic grows out of its parent; the end is the layout', () => {
    const before = mapGeometry(launchMap());
    const root = launchRoot();
    root.children?.[0]?.children?.push(t('t_new', 'New'));
    const after = mapGeometry(launchMap({ root }));
    const starts = tweenStarts(cornersOf(before), after);
    assert.deepEqual(starts.get('t_new'), cornersOf(before).get('t_price'));
    const end = tweenAt(starts, after, 1);
    for (const topic of after.topics) assert.deepEqual(end.get(topic.id), { x: topic.box.x, y: topic.box.y });
    const begin = tweenAt(starts, after, 0);
    assert.deepEqual(begin.get('t_free'), cornersOf(before).get('t_free'));
    assert.equal(easeOut(0), 0);
    assert.equal(easeOut(1), 1);
    assert.ok(easeOut(0.5) > 0.5, 'eases out');
  });
});

describe('the screen reader\'s tree (AD-19)', () => {
  test('items carry level, place among siblings, expanded and a spoken name', () => {
    const items = treeItems(launchRoot(), 't_team');
    const team = items.find((entry) => entry.id === 't_team');
    assert.deepEqual(team, { id: 't_team', level: 3, position: 2, siblings: 3, expanded: null, label: 'Team plan, level 3, 2 of 3' });
    const video = items.find((entry) => entry.id === 't_video');
    assert.equal(video?.expanded, false);
    assert.equal(video?.label, 'Launch video, level 3, 2 of 2, collapsed, 3 children');
    assert.equal(items.some((entry) => entry.id === 't_script'), false, 'hidden topics are not in the tree');
    const price = items.find((entry) => entry.id === 't_price');
    assert.equal(price?.label, 'Pricing, level 2, 1 of 4, 3 children');
    assert.equal(price?.expanded, true);
    assert.equal(items[0]?.label, 'Central topic: Launch plan, 4 branches');
    assert.equal(treeLabel('Launch plan', 15), 'Mind map: Launch plan, 15 topics');
    assert.equal(MAP_HINT, 'Tab adds a branch, Enter adds a sibling');
  });

  test('a 500-topic map keeps at most 200 nodes: the focus, its ancestors and its neighbours', () => {
    const root = bigRoot();
    const lines = outlineLines(root, { skipHidden: true }).lines;
    const deep = lines[lines.length - 1];
    assert.ok(deep);
    const items = treeItems(root, deep.id);
    assert.equal(items.length, TREE_NODES_MAX);
    assert.ok(items.some((entry) => entry.id === deep.id));
    assert.equal(items[0]?.id, 't_1', 'the central topic stays as an ancestor');
  });

  test('hostile words are cut and cleaned', () => {
    const items = treeItems(hostileRoot(), 't_huge');
    const huge = items.find((entry) => entry.id === 't_huge');
    assert.ok(huge && huge.label.length < 140);
    // Direction controls never reach a name (they would turn the words around for the listener).
    const root = items[0];
    assert.ok(root && !/[\u202a-\u202e\u2066-\u2069]/.test(root.label), root?.label);
    assert.equal(topicLabel({ id: 'x', text: '', level: 2, position: 1, siblings: 1, children: 0, collapsed: false } as never), 'Empty topic, level 2, 1 of 1');
  });
});

describe('map edits', () => {
  test('a new map is one add with a central topic', () => {
    const ops = newMapOps({ page: 'p', id: 'map_1', rootId: 't_1', at: { x: 10, y: 20 }, text: 'Main idea' });
    const items = apply([], ops);
    assert.equal(items.length, 1);
    assert.equal(items[0]?.type, 'mindmap');
    assert.deepEqual(items[0]?.root, { id: 't_1', text: 'Main idea' });
  });

  test('copies of maps take fresh topic ids, none shared between copies or with the board', () => {
    const add = (id: string): BoardOp => ({ op: 'add', page: 'p', item: { ...launchMap(), id } as never });
    const taken = pageTopicIds([launchMap()]);
    const ops = remintMapCopies([add('copy_1'), add('copy_2')], (id) => taken.has(id));
    const rootOf = (op: BoardOp | undefined): unknown => (op !== undefined && op.op === 'add' ? op.item.root : null);
    const first = topicIdsOf(rootOf(ops[0]));
    const second = topicIdsOf(rootOf(ops[1]));
    assert.equal(first.length, 15);
    for (const id of [...first, ...second]) assert.equal(taken.has(id), false, id);
    assert.equal(new Set([...first, ...second]).size, 30);
    const again = remintTopics(launchRoot(), () => false);
    assert.equal(topicIdsOf(again).length, 15);
  });

  test('a pasted outline adds its branches under the topic in one transaction; too deep says so', () => {
    const map = launchMap();
    const result = pasteOutline({ id: map.id, root: map.root }, 't_eng', '- QA\n  - Test plan\n- Docs', () => false);
    assert.ok(result.edit.ok);
    assert.equal(result.added, 3);
    const items = apply([map], result.edit.ops);
    const tree = flattenTopics(items[0]?.root);
    const eng = tree.byId.get('t_eng');
    assert.equal(eng?.childIds.length, 4);
    const full = pasteOutline({ id: 'm', root: bigRoot() }, 't_2', '- One more', () => false);
    assert.equal(full.edit.ok, false);
    const deep = pasteOutline({ id: 'h', root: hostileRoot() }, 't_deep_31', '- a\n  - b\n    - c', () => false);
    assert.equal(deep.edit.ok, false);
    if (!deep.edit.ok) assert.equal(deep.edit.message, "This mind map can't go deeper than 32 levels.");
  });

  test('settings change only what differs, and a default clears the key', () => {
    const map = launchMap();
    assert.deepEqual(mapSettingOps(map, { layout: 'right' }), []);
    assert.deepEqual(mapSettingOps(map, { layout: 'both' }), [{ op: 'set', id: 'map_launch', props: { layout: 'both' } }]);
    assert.deepEqual(mapSettingOps(launchMap({ layout: 'down' }), { layout: 'right' }), [{ op: 'set', id: 'map_launch', props: { layout: null } }]);
    assert.deepEqual(mapSettingOps(map, { branchStyle: 'elbow', topicShape: 'pill' }), [{ op: 'set', id: 'map_launch', props: { branchStyle: 'elbow', topicShape: 'pill' } }]);
  });

  test('convert to stickies: one sticky per topic, every branch open, the map removed, all in one transaction', () => {
    const map = launchMap();
    const made = convertToStickies(map, 'p', () => false);
    const items = apply([map], made.ops);
    assert.equal(items.some((entry) => entry.id === 'map_launch'), false);
    assert.equal(items.filter((entry) => entry.type === 'sticky').length, 15);
  });
});

describe('the ⋯ menu', () => {
  test('offers what would change something; read-only keeps collapse and copy only', () => {
    const ids = (entries: ReturnType<typeof mapMenu>): string[] => entries.flatMap((entry) => ('id' in entry ? [entry.id] : []));
    const all = ids(mapMenu(launchMap(), { readOnly: false, branch: null }));
    assert.equal(all.includes('layout-right'), false, 'the layout in use is left out');
    assert.ok(all.includes('layout-both') && all.includes('free') && all.includes('copy-outline') && all.includes('convert') && all.includes('ask'));
    const ro = ids(mapMenu(launchMap(), { readOnly: true, branch: null }));
    assert.deepEqual(ro, ['collapse-all', 'expand-all', 'level-1', 'level-2', 'level-3', 'copy-outline']);
    const branch = mapMenu(launchMap(), { readOnly: false, branch: 'Pricing' }).find((entry) => 'id' in entry && entry.id === 'ask');
    assert.equal(branch && 'label' in branch ? branch.label : '', 'Ask the agent to expand this branch');
  });

  test('each choice is one transaction or a job for the controller', () => {
    const map = launchMap();
    const level1 = runMapMenu(map, 'level-1');
    assert.equal(level1.kind, 'ops');
    if (level1.kind === 'ops') {
      const items = apply([map], level1.ops);
      const shut = flattenTopics(items[0]?.root).list.filter((entry) => entry.topic.collapsed === true).map((entry) => entry.id).sort();
      assert.deepEqual(shut, ['t_eng', 't_mkt', 't_price', 't_video']);
    }
    const expand = runMapMenu(map, 'expand-all');
    assert.equal(expand.kind, 'ops');
    if (expand.kind === 'ops') assert.equal(flattenTopics(apply([map], expand.ops)[0]?.root).list.some((entry) => entry.topic.collapsed === true), false);
    assert.deepEqual(runMapMenu(map, 'layout-down'), { kind: 'ops', ops: [{ op: 'set', id: 'map_launch', props: { layout: 'down' } }], label: 'Change mind map layout' });
    assert.deepEqual(runMapMenu(map, 'copy-outline'), { kind: 'copy-outline' });
    assert.deepEqual(runMapMenu(map, 'nonsense'), { kind: 'none' });
  });
});

describe('a map moved with the select tool', () => {
  test('a move sets the central topic\'s corner, never a size or a turn', () => {
    const map = launchMap();
    const geo = mapGeometry(map);
    const raw = new Map<string, BoardItem>([[map.id, map]]);
    const { table } = board([item({ id: map.id, type: 'mindmap', x: geo.bounds.x, y: geo.bounds.y, w: geo.bounds.w, h: geo.bounds.h })]);
    const ops = opsForCommit({ commit: commitFromNudge(table, [map.id], 30, -10), table, raw });
    assert.deepEqual(ops, [{ op: 'set', id: 'map_launch', props: { x: 150, y: 250 } }]);
  });
});

describe('the words typed in a topic go back with its map (KI-97)', () => {
  const mapWithout = (drop: string[]): BoardItem => {
    const strip = (topic: Topic): Topic => ({ ...topic, ...(topic.children ? { children: topic.children.filter((c) => !drop.includes(c.id)).map(strip) } : {}) });
    return launchMap({ root: strip(launchRoot()) });
  };
  const textOf = (ops: BoardOp[], map: BoardItem, id: string): unknown => {
    const file: BoardFile = { schema: 'design-chamber/board@1', pages: [{ id: 'p', title: '', items: [map] }] };
    const after = applyOps(file, ops).board.pages[0]?.items[0];
    const find = (topic: Topic | undefined): Topic | undefined => (topic === undefined ? undefined : topic.id === id ? topic : (topic.children ?? []).map(find).find((x) => x !== undefined));
    return find(after?.root as Topic)?.text;
  };

  test('the topic is still in the map: its text is set', () => {
    const map = launchMap();
    const ops = keptTopicOps(map, 't_price', 'Pricing v2', 't_root');
    assert.equal(textOf(ops, map, 't_price'), 'Pricing v2');
  });

  test('the topic was removed before the map: it comes back under its old parent with the words', () => {
    const map = mapWithout(['t_price']);
    const ops = keptTopicOps(map, 't_price', 'Pricing v2', 't_root');
    assert.equal(ops.length, 1);
    assert.equal(textOf(ops, map, 't_price'), 'Pricing v2');
  });

  test('and under the main topic when its parent is gone too', () => {
    const map = mapWithout(['t_price']);
    const ops = keptTopicOps(map, 't_free', 'Free for students', 't_price');
    assert.equal(textOf(ops, map, 't_free'), 'Free for students');
    const after = applyOps({ schema: 'design-chamber/board@1', pages: [{ id: 'p', title: '', items: [map] }] }, ops).board.pages[0]?.items[0]?.root as Topic;
    assert.ok(after.children?.some((c) => c.id === 't_free'), 'a child of the main topic');
  });

  test('not a map: nothing', () => {
    assert.deepEqual(keptTopicOps({ id: 'st', type: 'sticky', x: 0, y: 0 } as BoardItem, 't_price', 'x', 't_root'), []);
  });
});
