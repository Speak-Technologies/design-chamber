import assert from 'node:assert/strict';
import { test } from 'node:test';

import { applyLayoutPatch, checkPatch, LAYOUT_SCHEMA, layoutOfJson, type LayoutJson } from '../../src/shared/layout-json.ts';
import {
  addSeen,
  alignMoves,
  arrangeSurface,
  boxFrom,
  cameraCentredOn,
  distributeMoves,
  fromMap,
  groupPatch,
  lockPatch,
  lockWants,
  mapGeometry,
  marqueeHits,
  moveOffReason,
  movePatch,
  newChipKeys,
  NEW_SEEN_MAX,
  nextGroupId,
  offsetMoves,
  pickBoard,
  PLAY_REASON,
  readSeen,
  seenWhenArranging,
  TIDY_LOCKED_REASON,
  TIDY_OFF_REASON,
  tidyPlan,
  tidySentence,
  toMap,
  toolbarSpot,
  ungroupPatch,
  viewRect,
  VIEWING_REASON,
  withGroups,
  type ArrangeItem,
} from '../../src/ui/model/arrange-model.ts';
import { arrangeKeyAction, arrangePressAction } from '../../src/ui/model/wall-input.ts';

const item = (key: string, x: number, y: number, w = 100, h = 80, locked = false): ArrangeItem => ({ key, box: { x, y, w, h }, locked });
const layout = (extra: Partial<LayoutJson> = {}): LayoutJson => ({ schema: LAYOUT_SCHEMA, ...extra });

/** Apply a UI patch the way the service does, to prove every patch here is one the service accepts. */
const applied = (base: LayoutJson | null, patch: unknown): LayoutJson | null => {
  const raw = base === null ? null : (JSON.parse(JSON.stringify(base)) as Parameters<typeof applyLayoutPatch>[0]);
  return layoutOfJson(applyLayoutPatch(raw, checkPatch(patch)).raw);
};

test('arrangeSurface: only the full-screen page of a canvas arranges; the rail, a phone, a page design and Present only show', () => {
  assert.equal(arrangeSurface({ compact: false, phone: false, kind: 'canvas', present: false }), 'edit');
  assert.equal(arrangeSurface({ compact: true, phone: false, kind: 'canvas', present: false }), 'display');
  assert.equal(arrangeSurface({ compact: false, phone: true, kind: 'canvas', present: false }), 'display');
  assert.equal(arrangeSurface({ compact: false, phone: false, kind: 'page', present: false }), 'display');
  assert.equal(arrangeSurface({ compact: false, phone: false, kind: 'canvas', present: true }), 'display');
});

test('moveOffReason: an old version first, then Play; Edit on the current design moves', () => {
  assert.equal(moveOffReason({ viewing: true, mode: 'play' }), VIEWING_REASON);
  assert.equal(moveOffReason({ viewing: false, mode: 'play' }), PLAY_REASON);
  assert.equal(moveOffReason({ viewing: false, mode: 'edit' }), null);
});

test('pickBoard: a click replaces the selection, Shift adds or takes out', () => {
  assert.deepEqual(pickBoard(['a:x@l'], 'a:y@l', false), ['a:y@l']);
  assert.deepEqual(pickBoard(['a:x@l'], 'a:y@l', true), ['a:x@l', 'a:y@l']);
  assert.deepEqual(pickBoard(['a:x@l', 'a:y@l'], 'a:x@l', true), ['a:y@l']);
});

test('withGroups: a selected member brings its whole group on this wall, and nothing from another wall', () => {
  const groups = [
    { id: 'group-1', wall: 'main', members: ['a:x@l', 'a:y@l'] },
    { id: 'group-2', wall: 'other', members: ['a:x@l', 'a:z@l'] },
  ];
  assert.deepEqual(withGroups(['a:x@l'], groups, 'main'), ['a:x@l', 'a:y@l']);
  assert.deepEqual(withGroups(['a:q@l'], groups, 'main'), ['a:q@l']);
});

test('marqueeHits and boxFrom: a box from any two corners catches the boards it touches', () => {
  const items = [item('a', 0, 0), item('b', 300, 0), item('c', 0, 300)];
  assert.deepEqual(boxFrom({ x: 150, y: 150 }, { x: -10, y: -10 }), { x: -10, y: -10, w: 160, h: 160 });
  assert.deepEqual(marqueeHits(items, boxFrom({ x: 50, y: 40 }, { x: 320, y: 60 })), ['a', 'b']);
  assert.deepEqual(marqueeHits(items, boxFrom({ x: 150, y: 150 }, { x: 160, y: 160 })), []);
});

test('movePatch: whole px inside the world, a kept size, nothing for a board that did not move', () => {
  const items = [item('a:home@laptop', 0, 0, 1280, 828), item('a:home@phone', 1400, 0, 390, 872)];
  const base = layout({ boards: { 'a:home@phone': { wall: 'main', x: 1400, y: 0, w: 500 } } });
  const patch = movePatch(base, 'main', [{ key: 'a:home@laptop', x: 10.6, y: -3.2 }, { key: 'a:home@phone', x: 1400, y: 0 }], items);
  assert.deepEqual(patch, [{ set: ['boards', 'a:home@laptop'], value: { wall: 'main', x: 11, y: -3 } }]);
  const kept = movePatch(base, 'main', [{ key: 'a:home@phone', x: 1500, y: 20 }], items);
  assert.deepEqual(kept, [{ set: ['boards', 'a:home@phone'], value: { wall: 'main', x: 1500, y: 20, w: 500 } }]);
  assert.deepEqual(movePatch(null, 'main', [{ key: 'a:home@laptop', x: 0, y: 0 }], items), [], 'an agent board left where it was stays the agent’s');
  const far = movePatch(null, 'main', [{ key: 'a:home@laptop', x: 1e9, y: -1e9 }], items);
  assert.deepEqual(far, [{ set: ['boards', 'a:home@laptop'], value: { wall: 'main', x: 100_000 - 1280, y: -100_000 } }]);
  assert.equal(applied(null, far)?.boards?.['a:home@laptop']?.x, 100_000 - 1280, 'the service accepts it');
});

test('offsetMoves: the selected items move together', () => {
  assert.deepEqual(offsetMoves([item('a', 0, 0), item('b', 10, 10), item('c', 50, 50)], ['a', 'c'], 5, -5), [
    { key: 'a', x: 5, y: -5 },
    { key: 'c', x: 55, y: 45 },
  ]);
});

test('alignMoves: every edge and centre lines up on the selection, only boards that move are returned', () => {
  const items = [item('a', 0, 0, 100, 100), item('b', 200, 50, 50, 50)];
  assert.deepEqual(alignMoves(items, 'left'), [{ key: 'b', x: 0, y: 50 }]);
  assert.deepEqual(alignMoves(items, 'right'), [{ key: 'a', x: 150, y: 0 }]);
  assert.deepEqual(alignMoves(items, 'centre'), [
    { key: 'a', x: 75, y: 0 },
    { key: 'b', x: 100, y: 50 },
  ]);
  assert.deepEqual(alignMoves(items, 'top'), [{ key: 'b', x: 200, y: 0 }]);
  assert.deepEqual(alignMoves(items, 'middle'), [{ key: 'b', x: 200, y: 25 }]);
  assert.deepEqual(alignMoves(items, 'bottom'), []);
  assert.deepEqual(alignMoves([item('a', 0, 0)], 'left'), [], 'one board has nothing to line up with');
});

test('distributeMoves: equal gaps, the outer boards stay, fewer than three changes nothing', () => {
  const items = [item('c', 500, 0, 100), item('a', 0, 0, 100), item('b', 120, 30, 100)];
  assert.deepEqual(distributeMoves(items, 'horizontal'), [{ key: 'b', x: 250, y: 30 }]);
  assert.deepEqual(distributeMoves(items.slice(0, 2), 'horizontal'), []);
  const tall = [item('a', 0, 0, 10, 100), item('b', 0, 110, 10, 100), item('c', 0, 400, 10, 100)];
  assert.deepEqual(distributeMoves(tall, 'vertical'), [{ key: 'b', x: 0, y: 200 }]);
});

test('groupPatch and ungroupPatch: a board leaves its old group, a group of one goes, the patch is one the service takes', () => {
  const groups = [{ id: 'group-1', wall: 'main', members: ['a:x@l', 'a:y@l', 'a:z@l'] }];
  const patch = groupPatch(groups, 'main', ['a:x@l', 'a:q@l']);
  assert.deepEqual(patch, [
    { set: ['groups', 'group-1'], value: { id: 'group-1', wall: 'main', members: ['a:y@l', 'a:z@l'] } },
    { set: ['groups', 'group-2'], value: { id: 'group-2', wall: 'main', members: ['a:x@l', 'a:q@l'] } },
  ]);
  const next = applied(layout({ groups }), patch);
  assert.equal(next?.groups?.length, 2);
  assert.equal(groupPatch(groups, 'main', ['a:x@l']), null);
  const shrink = groupPatch([{ id: 'group-1', wall: 'main', members: ['a:x@l', 'a:y@l'] }], 'main', ['a:x@l', 'a:q@l']);
  assert.deepEqual(shrink?.[0], { remove: ['groups', 'group-1'] });
  assert.deepEqual(ungroupPatch(groups, ['a:y@l']), [{ remove: ['groups', 'group-1'] }]);
  assert.equal(ungroupPatch(groups, ['a:none@l']), null);
  assert.equal(nextGroupId([{ id: 'group-1', wall: 'main', members: [] }, { id: 'group-3', wall: 'main', members: [] }]), 'group-2');
});

test('lockPatch and lockWants: the toggle locks a mixed selection, unlocks a locked one, and an empty list is removed', () => {
  assert.equal(lockWants(['a:x@l'], ['a:x@l', 'a:y@l']), true);
  assert.equal(lockWants(['a:x@l', 'a:y@l'], ['a:x@l']), false);
  assert.deepEqual(lockPatch(['a:x@l'], ['a:x@l', 'a:y@l'], true), [{ set: ['locks', 'boards'], value: ['a:x@l', 'a:y@l'] }]);
  assert.deepEqual(lockPatch(['a:x@l'], ['a:x@l'], false), [{ remove: ['locks', 'boards'] }]);
  assert.equal(lockPatch(['a:x@l'], ['a:x@l'], true), null);
  assert.deepEqual(applied(null, lockPatch([], ['r:home'], true))?.locks?.boards, ['r:home']);
});

test('tidyPlan: off with its reason on an untouched wall, locked boards stay and are counted, a selection tidies only itself', () => {
  assert.deepEqual(tidyPlan(null, 'main'), { off: TIDY_OFF_REASON });
  const base = layout({
    boards: { 'a:x@l': { wall: 'main', x: 1, y: 1 }, 'a:y@l': { wall: 'main', x: 2, y: 2 }, 'a:z@l': { wall: 'other', x: 3, y: 3 } },
    locks: { boards: ['a:y@l'] },
  });
  assert.deepEqual(tidyPlan(base, 'main'), { patch: [{ remove: ['boards', 'a:x@l'] }], locked: 1 });
  assert.deepEqual(tidyPlan(base, 'main', ['a:y@l']), { off: TIDY_LOCKED_REASON });
  assert.equal(tidySentence(0), 'Back to the agent’s layout.');
  assert.equal(tidySentence(2), 'Back to the agent’s layout. 2 locked boards stayed put.');
  assert.equal(tidySentence(1), 'Back to the agent’s layout. 1 locked board stayed put.');
});

test('New chips: boards in the new lane that were not seen; the seen list is checked and capped', () => {
  const boards = [
    { key: 'a:x@l', origin: 'new-lane' },
    { key: 'a:y@l', origin: 'new-lane' },
    { key: 'a:z@l', origin: 'agent' },
  ];
  assert.deepEqual([...newChipKeys(boards, ['a:y@l'])], ['a:x@l']);
  assert.deepEqual(readSeen(['a', 3, null, 'b']), ['a', 'b']);
  assert.deepEqual(readSeen('nope'), []);
  const many = Array.from({ length: NEW_SEEN_MAX }, (_, n) => `k${n}`);
  const next = addSeen(many, ['k0', 'new']);
  assert.equal(next.length, NEW_SEEN_MAX);
  assert.equal(next[next.length - 1], 'new');
  assert.equal(next[next.length - 2], 'k0', 'a seen key moves to the newest end');
});

test('New chips: a board displaced by the user\'s own move is known, a board the agent adds later is New', () => {
  // The wall before the move: three boards, none seen yet (a first arrange).
  const before = [{ key: 'a:x@l' }, { key: 'a:y@l' }, { key: 'a:z@l' }];
  const seen = seenWhenArranging([], before, new Set());
  assert.deepEqual(seen, ['a:x@l', 'a:y@l', 'a:z@l']);
  // The user dropped x on y's spot: y is now in the new lane, and the agent has added w.
  const after = [
    { key: 'a:x@l', origin: 'arranged' },
    { key: 'a:y@l', origin: 'new-lane' },
    { key: 'a:z@l', origin: 'agent' },
    { key: 'a:w@l', origin: 'new-lane' },
  ];
  assert.deepEqual([...newChipKeys(after, seen)], ['a:w@l'], 'only the board the agent added carries New');
  // Arranging again keeps a board that still carries its chip unseen, and adds the rest.
  const fresh = new Set(['a:w@l']);
  assert.deepEqual(seenWhenArranging(seen, after, fresh), null, 'nothing new to remember when everything else is known');
  assert.deepEqual(seenWhenArranging(seen, [...after, { key: 'a:v@l' }], fresh), [...seen, 'a:v@l']);
  assert.ok(!seenWhenArranging(seen, after, fresh)?.includes('a:w@l'));
  // Without a baseline (a wall arranged before this build) every unseen new-lane board still shows New.
  assert.deepEqual([...newChipKeys(after, [])].sort(), ['a:w@l', 'a:y@l']);
});

test('toolbarSpot: above the selection when it fits, else below, never over it while either side has room', () => {
  const surface = { w: 1000, h: 800 };
  const bar = { w: 300, h: 36 };
  assert.deepEqual(toolbarSpot({ x: 400, y: 200, w: 200, h: 100 }, bar, surface), { x: 350, y: 152, side: 'above' });
  const low = toolbarSpot({ x: 400, y: 10, w: 200, h: 100 }, bar, surface);
  assert.equal(low.side, 'below');
  assert.ok(low.y >= 110, 'below the selection');
  const full = toolbarSpot({ x: 0, y: 4, w: 1000, h: 790 }, bar, surface);
  assert.ok(full.x >= 8 && full.y >= 8, 'kept inside the surface');
  assert.equal(toolbarSpot({ x: 950, y: 300, w: 40, h: 40 }, bar, surface).x, 692, 'kept off the right edge');
  // A selection as tall as the surface (no room above or below) gets the bar beside it, level with the part in view, never over it.
  const tall = toolbarSpot({ x: 500, y: -40, w: 250, h: 900 }, bar, surface);
  assert.equal(tall.side, 'left', 'more room on the left');
  assert.ok(tall.x + bar.w <= 500 && tall.y >= 8 && tall.y + bar.h <= surface.h - 8, 'left of the selection, inside the surface');
  const tallLeft = toolbarSpot({ x: 40, y: 0, w: 250, h: 800 }, bar, surface);
  assert.equal(tallLeft.side, 'right');
  assert.ok(tallLeft.x >= 290, 'right of the selection');
});

test('the minimap: the world fits, map and world points round-trip, a click centres the view at the same zoom', () => {
  const camera = { x: -100, y: -50, scale: 0.5 };
  const view = viewRect(camera, { w: 1000, h: 600 });
  assert.deepEqual(view, { x: 200, y: 100, w: 2000, h: 1200 });
  const geometry = mapGeometry({ x: 0, y: 0, w: 4000, h: 1000 }, view, { w: 200, h: 120 });
  const mapped = toMap(geometry, { x: 0, y: 0, w: 4000, h: 1000 });
  assert.ok(mapped.x >= 0 && mapped.x + mapped.w <= 200 + 1e-9 && mapped.y >= 0, 'the boards are on the map');
  const back = fromMap(geometry, { x: mapped.x + mapped.w / 2, y: mapped.y + mapped.h / 2 });
  assert.ok(Math.abs(back.x - 2000) < 1e-6 && Math.abs(back.y - geometry.world.y - (geometry.top + mapped.h / 2 - geometry.top) / geometry.scale + geometry.world.y) < 1e-6);
  assert.deepEqual(cameraCentredOn({ x: 2000, y: 500 }, 0.5, { w: 1000, h: 600 }), { x: -500, y: 50, scale: 0.5 });
  assert.deepEqual(mapGeometry(null, view, { w: 200, h: 120 }).world, view, 'an empty wall shows the view alone');
});

test('arrangePressAction: a mouse moves any board, a finger only a selected one, Shift on empty wall draws a box, pan keys win', () => {
  const base = { button: 0, spaceDown: false, panTool: false, onBoard: true, shift: false, touch: false, selected: false };
  assert.equal(arrangePressAction(base), 'move');
  assert.equal(arrangePressAction({ ...base, touch: true }), 'none');
  assert.equal(arrangePressAction({ ...base, touch: true, selected: true }), 'move');
  assert.equal(arrangePressAction({ ...base, onBoard: false }), 'none');
  assert.equal(arrangePressAction({ ...base, onBoard: false, shift: true }), 'marquee');
  assert.equal(arrangePressAction({ ...base, spaceDown: true }), 'none');
  assert.equal(arrangePressAction({ ...base, panTool: true }), 'none');
  assert.equal(arrangePressAction({ ...base, button: 1 }), 'none');
});

test('arrangeKeyAction: arrows nudge a selection (Shift 10), the group, lock and select keys, Escape only without a card', () => {
  const key = (k: string, extra: Partial<Parameters<typeof arrangeKeyAction>[0]> = {}) =>
    arrangeKeyAction({ key: k, code: '', shift: false, ctrl: false, meta: false, alt: false, hasSelection: true, cardOpen: false, inField: false, ...extra });
  assert.deepEqual(key('ArrowLeft'), { type: 'nudge', dx: -1, dy: 0 });
  assert.deepEqual(key('ArrowDown', { shift: true }), { type: 'nudge', dx: 0, dy: 10 });
  assert.deepEqual(key('ArrowUp', { alt: true }), { type: 'nudge', dx: 0, dy: -1 }, 'Alt+arrows, the spec’s form, nudge too');
  assert.equal(key('ArrowLeft', { hasSelection: false }), null, 'no selection: the wall pans as before');
  assert.deepEqual(key('g', { ctrl: true }), { type: 'group' });
  assert.deepEqual(key('G', { meta: true, shift: true }), { type: 'ungroup' });
  assert.deepEqual(key('L', { ctrl: true, shift: true }), { type: 'lock' });
  assert.equal(key('l', { ctrl: true }), null, 'Ctrl+L alone is not ours');
  assert.deepEqual(key('a', { ctrl: true, hasSelection: false }), { type: 'select-all' });
  assert.deepEqual(key('Escape'), { type: 'clear' });
  assert.equal(key('Escape', { cardOpen: true }), null, 'the open card closes first');
  assert.deepEqual(key('@', { code: 'Digit2', shift: true }), { type: 'fit-selection' });
  assert.equal(key('ArrowLeft', { inField: true }), null);
  assert.equal(key('p'), null, 'P stays Present’s');
  assert.equal(key('z', { ctrl: true }), null, 'Ctrl+Z stays the undo key');
});
