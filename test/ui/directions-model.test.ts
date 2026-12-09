import assert from 'node:assert/strict';
import { test } from 'node:test';

import { layoutWall } from '../../src/guest/camera.ts';
import type { Screen, Viewport } from '../../src/shared/types.ts';
import { NO_CHOICES, planWall, rowScreenIdsOf, wallRowPlans } from '../../src/shared/wall-rows.ts';
import {
  boardLabel,
  DIRECTION_HEAD_ROOM,
  DIRECTION_HEAD_ROOM_RAIL,
  DIRECTION_LINE_ROOM,
  directionColumns,
  directionsOffReason,
  directionsOnly,
  headRoomFor,
  keepLabel,
  keepRequest,
  keepState,
  keptNotice,
  moveRowToGap,
  PAUSED_LINE_ROOM,
  pickViewport,
  planDirections,
  readDirectionViewports,
  rowIdOf,
  rowTitle,
  rowViewports,
  spaceDirectionRows,
  spaceGroupRows,
  wallRows,
  type KeepInput,
} from '../../src/ui/model/directions-model.ts';

const LAPTOP: Viewport = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };
const PHONE: Viewport = { id: 'phone', label: 'Phone', width: 390, height: 844 };
const VIEWPORTS = [LAPTOP, PHONE];

const screen = (id: string, over: Partial<Screen> = {}): Screen => ({ id, title: id[0]?.toUpperCase() + id.slice(1), file: `screens/${id}.html`, ...over });
const member = (id: string, of: string, letter: 'A' | 'B' | 'C' | 'D', name: string): Screen => screen(id, { direction: { of, letter, name } });

const home = screen('home');
const pricing = screen('pricing');
const checkout = screen('checkout');
const pricingA = member('pricing-a', 'pricing', 'A', 'Bold');
const pricingB = member('pricing-b', 'pricing', 'B', 'Editorial');
const pricingC = member('pricing-c', 'pricing', 'C', 'Cards');
const LIST = [home, pricing, checkout, pricingA, pricingB, pricingC];

const planOf = (screens: readonly Screen[], chosen: Record<string, string> = {}) => planDirections(screens, VIEWPORTS, (of) => chosen[of]);

// ---- the rows ----

test('a marked screen is part of its original\'s row, the original comes first, members in letter order', () => {
  const plan = planOf([home, pricing, pricingC, pricingA, checkout]);
  const row = plan.rows.get('pricing');
  assert.ok(row);
  assert.deepEqual(row.members.map((one) => one.id), ['pricing-a', 'pricing-c']);
  assert.equal(plan.memberOf.get('pricing-a'), 'pricing');
  assert.equal(plan.memberOf.get('pricing'), undefined, 'the original is not a member');
});

test('a screen list with no marks has no rows and the wall rows are the screens', () => {
  const plan = planOf([home, pricing]);
  assert.equal(plan.rows.size, 0);
  assert.deepEqual(wallRows([home, pricing], directionsOnly(plan)), [
    { id: 'home', title: 'Home' },
    { id: 'pricing', title: 'Pricing' },
  ]);
});

test('wallRows puts a direction row where its original is and gives a member no row of its own', () => {
  const rows = wallRows(LIST, directionsOnly(planOf(LIST)));
  assert.equal(rows.length, 3);
  const second = rows[1];
  assert.ok(second && 'group' in second);
  assert.equal(second.group.of.id, 'pricing');
  assert.deepEqual(second.group.members.map((one) => one.id), ['pricing-a', 'pricing-b', 'pricing-c']);
  assert.equal(second.viewport.id, 'laptop');
});

test('the row shows the first of the original\'s viewports, or the one the user chose', () => {
  assert.equal(planOf(LIST).rows.get('pricing')?.viewport.id, 'laptop');
  assert.equal(planOf(LIST, { pricing: 'phone' }).rows.get('pricing')?.viewport.id, 'phone');
  assert.equal(planOf(LIST, { pricing: 'tv' }).rows.get('pricing')?.viewport.id, 'laptop', 'an unknown id shows the first');
});

test('Show at offers the original\'s own viewports; a choice it does not have shows the first', () => {
  const phoneOnly = screen('pricing', { viewports: ['phone'] });
  assert.deepEqual(rowViewports(phoneOnly, VIEWPORTS).map((one) => one.id), ['phone']);
  assert.deepEqual(rowViewports(screen('x', { viewports: ['gone'] }), VIEWPORTS).map((one) => one.id), ['laptop', 'phone'], 'a subset that matches nothing falls back to all');
  const plan = planOf([phoneOnly, member('pricing-a', 'pricing', 'A', 'Bold')], { pricing: 'laptop' });
  assert.equal(plan.rows.get('pricing')?.viewport.id, 'phone');
  assert.equal(pickViewport([], 'laptop'), null);
});

test('the page keeps one row, the rail a grid of two columns', () => {
  assert.equal(directionColumns(false), undefined);
  assert.equal(directionColumns(true), 2);
});

// ---- names ----

test('the row title counts the directions and says one in the singular', () => {
  assert.equal(rowTitle('Pricing', 3), 'Pricing · 3 directions');
  assert.equal(rowTitle('Pricing', 1), 'Pricing · 1 direction');
});

test('Current carries its viewport, a direction its letter and the agent\'s short name', () => {
  assert.deepEqual(boardLabel(pricing, LAPTOP), { name: 'Current', detail: 'Laptop 1280×800', full: 'Current · Laptop 1280×800' });
  assert.deepEqual(boardLabel(pricingB, LAPTOP), { name: 'B', detail: 'Editorial', full: 'B · Editorial' });
});

test('the Keep button\'s accessible name starts with its visible words', () => {
  assert.equal(keepLabel(pricing, 'Pricing'), 'Keep this one: the current Pricing');
  assert.equal(keepLabel(pricingA, 'Pricing'), 'Keep this one: direction A, Bold');
});

// ---- Keep this one ----

const keepInput = (over: Partial<KeepInput> = {}): KeepInput => ({ viewing: false, designJson: 'ok', listInvalid: false, editing: true, busy: false, written: true, ...over });

test('Keep is on for a written board in Edit mode', () => {
  assert.deepEqual(keepState(keepInput()), { shown: true, disabled: false, reason: null });
});

test('a board that is not written yet cannot be kept, and says so', () => {
  assert.deepEqual(keepState(keepInput({ written: false })), { shown: true, disabled: true, reason: 'Not written yet.' });
});

test('an old version on show and Play mode hide Keep; the row keeps its layout', () => {
  assert.equal(keepState(keepInput({ viewing: true })).shown, false);
  assert.equal(keepState(keepInput({ editing: false })).shown, false);
});

test('a running request turns every Keep off without a reason of its own (the pressed board spins)', () => {
  assert.deepEqual(keepState(keepInput({ busy: true })), { shown: true, disabled: true, reason: null });
});

test('a design.json that cannot be changed turns Keep off with the sentence the screen menu uses', () => {
  const missing = keepState(keepInput({ designJson: 'missing' }));
  assert.equal(missing.disabled, true);
  assert.match(missing.reason ?? '', /no design\.json/);
  assert.equal(keepState(keepInput({ designJson: 'invalid' })).disabled, true);
  assert.equal(keepState(keepInput({ listInvalid: true })).disabled, true);
});

test('Try 3 directions is off for an original that has directions and for a direction', () => {
  const plan = planOf(LIST);
  const titleOf = (id: string): string => LIST.find((one) => one.id === id)?.title ?? id;
  assert.equal(directionsOffReason('pricing', plan, titleOf), 'This screen already has directions. Keep one first.');
  assert.equal(directionsOffReason('pricing-b', plan, titleOf), 'This is a direction of Pricing. Keep one first.');
  assert.equal(directionsOffReason('home', plan, titleOf), null);
});

test('the Keep request names the original and every direction with the file the wall shows of it', () => {
  const plan = planOf(LIST);
  const row = plan.rows.get('pricing');
  assert.ok(row);
  const request = keepRequest({
    stamp: 'sha-1',
    row,
    keep: 'pricing-b',
    files: {
      pricing: { exists: true, size: 10, mtime: '2026-11-01T00:00:00.000Z' },
      'pricing-a': { exists: true, size: 20, mtime: '2026-11-01T00:00:01.000Z' },
      'pricing-b': { exists: true, size: 30, mtime: '2026-11-01T00:00:02.000Z' },
      'pricing-c': { exists: false, size: 0, mtime: null },
    },
  });
  assert.deepEqual(request, {
    op: 'keep-direction',
    screens: 'sha-1',
    of: 'pricing',
    keep: 'pricing-b',
    files: [
      { id: 'pricing', file: { size: 10, mtime: '2026-11-01T00:00:00.000Z' } },
      { id: 'pricing-a', file: { size: 20, mtime: '2026-11-01T00:00:01.000Z' } },
      { id: 'pricing-b', file: { size: 30, mtime: '2026-11-01T00:00:02.000Z' } },
      { id: 'pricing-c', file: null },
    ],
  });
});

test('a direction missing from the wall\'s file list is named with a null stamp, never left out', () => {
  const row = planOf(LIST).rows.get('pricing');
  assert.ok(row);
  const request = keepRequest({ stamp: 's', row, keep: 'pricing', files: { pricing: { exists: true, size: 1, mtime: null } } });
  assert.deepEqual(request.files.map((entry) => entry.id), ['pricing', 'pricing-a', 'pricing-b', 'pricing-c']);
  assert.equal(request.files[1]?.file, null);
});

test('the notice reads as one sentence from the service\'s label and detail', () => {
  assert.deepEqual(keptNotice({ id: 'e1', label: 'Kept B for "Pricing"', detail: 'The others are in the trash.', undoable: true }), { id: 'e1', label: 'Kept B for "Pricing". The others are in the trash.', undoable: true });
  assert.equal(keptNotice({ id: 'e2', label: 'Kept the current "Pricing"', undoable: false }).label, 'Kept the current "Pricing"');
});

// ---- saved view settings ----

test('the saved viewport choices keep only text values', () => {
  assert.deepEqual(readDirectionViewports({ pricing: 'phone', bad: 3, other: null }), { pricing: 'phone' });
  assert.deepEqual(readDirectionViewports(['phone']), {});
  assert.deepEqual(readDirectionViewports(undefined), {});
});

// ---- room on the wall ----

const laidOut = (screens: readonly Screen[], columns?: number) => {
  const plan = planOf(screens);
  const placed = layoutWall(wallRows(screens, directionsOnly(plan)), VIEWPORTS, columns === undefined ? {} : { directionColumns: columns });
  return { plan, placed, spaced: spaceDirectionRows(placed, plan) };
};

test('without a direction row the layout is returned as it is', () => {
  const { placed, spaced } = laidOut([home, checkout]);
  assert.equal(spaced.layout, placed);
  assert.equal(spaced.heads.size, 0);
});

test('a row\'s header gets room above it, and the rows below it move down by that room', () => {
  const { placed, spaced } = laidOut(LIST);
  const before = (id: string) => placed.artboards.find((cell) => cell.screen === id && cell.viewport.id === 'laptop');
  const after = (id: string) => spaced.layout.artboards.find((cell) => cell.screen === id && cell.viewport.id === 'laptop');
  assert.equal(after('home')?.frame.y, before('home')?.frame.y, 'the row above is where it was');
  assert.equal(after('pricing')?.frame.y, (before('pricing')?.frame.y ?? 0) + DIRECTION_HEAD_ROOM);
  assert.equal(after('checkout')?.frame.y, (before('checkout')?.frame.y ?? 0) + DIRECTION_HEAD_ROOM, 'the row below moved by the same room');
  const head = spaced.heads.get('pricing');
  assert.ok(head);
  assert.equal(head.height, DIRECTION_HEAD_ROOM);
  assert.equal(head.y + head.height, after('pricing')?.label.y, 'the header strip ends where the first label begins');
});

test('on the page the cells share one line; in the rail\'s grid the second line gets room of its own', () => {
  const page = laidOut(LIST).spaced.layout.artboards.filter((cell) => cell.screen?.startsWith('pricing') && cell.viewport.id === 'laptop');
  assert.equal(new Set(page.map((cell) => cell.frame.y)).size, 1);
  const rail = laidOut(LIST, 2);
  const cells = rail.spaced.layout.artboards.filter((cell) => cell.screen?.startsWith('pricing') && cell.viewport.id === 'laptop');
  const lineOf = (id: string) => rail.placed.artboards.find((cell) => cell.screen === id && cell.viewport.id === 'laptop');
  const byId = (id: string) => cells.find((cell) => cell.screen === id);
  assert.equal(byId('pricing')?.frame.y, byId('pricing-a')?.frame.y, 'Current and A share the first line');
  assert.equal((byId('pricing-b')?.frame.y ?? 0) - (byId('pricing')?.frame.y ?? 0), (lineOf('pricing-b')?.frame.y ?? 0) - (lineOf('pricing')?.frame.y ?? 0) + DIRECTION_LINE_ROOM);
});

test('the bounds include the header, so Fit shows it', () => {
  const { spaced } = laidOut(LIST);
  const head = spaced.heads.get('pricing');
  assert.ok(head && spaced.layout.bounds);
  assert.ok(spaced.layout.bounds.y <= head.y);
  assert.ok(spaced.layout.bounds.y + spaced.layout.bounds.height >= head.y + head.height);
});

test('a direction row first on the wall puts its header above the wall\'s top', () => {
  const screens = [pricing, pricingA];
  const { spaced } = laidOut(screens);
  assert.equal(spaced.heads.get('pricing')?.y, 0);
  assert.equal(spaced.layout.bounds?.y, 0);
});

test('the ghost row moves down with everything above it', () => {
  const plan = planOf(LIST);
  const placed = layoutWall(wallRows(LIST, directionsOnly(plan)), VIEWPORTS, { ghost: { width: 1280, height: 240 } });
  const spaced = spaceDirectionRows(placed, plan);
  assert.ok(placed.ghost && spaced.layout.ghost);
  assert.equal(spaced.layout.ghost.box.y, placed.ghost.box.y + DIRECTION_HEAD_ROOM);
});

test('two direction rows each reserve their own header', () => {
  const screens = [pricing, pricingA, home, member('home-a', 'home', 'A', 'Quiet')];
  const { spaced } = laidOut(screens);
  const first = spaced.heads.get('pricing');
  const second = spaced.heads.get('home');
  assert.ok(first && second);
  assert.ok(second.y >= first.y + first.height, 'the second header is below the first row');
});

// ---- moving a row ----

test('a row dropped between two others goes there, with its directions right after it', () => {
  const order = LIST.map((one) => one.id); // home, pricing, checkout, pricing-a, pricing-b, pricing-c
  const rowIds = ['home', 'pricing', 'checkout'];
  assert.deepEqual(moveRowToGap(order, rowIds, 'pricing', new Set(['pricing', 'pricing-a', 'pricing-b', 'pricing-c']), 3), ['home', 'checkout', 'pricing', 'pricing-a', 'pricing-b', 'pricing-c']);
  assert.deepEqual(moveRowToGap(order, rowIds, 'checkout', new Set(['checkout']), 1), ['home', 'checkout', 'pricing', 'pricing-a', 'pricing-b', 'pricing-c']);
});

test('dropping a row where it already is changes nothing', () => {
  const order = ['a', 'b', 'c'];
  assert.equal(moveRowToGap(order, order, 'b', new Set(['b']), 1), null);
  assert.equal(moveRowToGap(order, order, 'b', new Set(['b']), 2), null);
  assert.equal(moveRowToGap(order, order, 'b', new Set(['b']), 9), null);
  assert.equal(moveRowToGap(order, order, 'zzz', new Set(['zzz']), 0), null);
});

test('for a list with no directions it agrees with moving one screen', () => {
  const order = ['a', 'b', 'c', 'd'];
  assert.deepEqual(moveRowToGap(order, order, 'd', new Set(['d']), 0), ['d', 'a', 'b', 'c']);
  assert.deepEqual(moveRowToGap(order, order, 'a', new Set(['a']), 4), ['b', 'c', 'd', 'a']);
  assert.deepEqual(moveRowToGap(order, order, 'b', new Set(['b']), 3), ['a', 'c', 'b', 'd']);
});

test('a screen with no row on the wall keeps its place in the list', () => {
  // "hidden" has no row (its viewports are all hidden), so it is not counted in the gaps.
  const order = ['a', 'hidden', 'b', 'c'];
  assert.deepEqual(moveRowToGap(order, ['a', 'b', 'c'], 'c', new Set(['c']), 1), ['a', 'hidden', 'c', 'b']);
});

test('a direction listed before its original still travels with it', () => {
  const order = ['pricing-a', 'home', 'pricing'];
  const moved = moveRowToGap(order, ['home', 'pricing'], 'pricing', new Set(['pricing', 'pricing-a']), 0);
  assert.deepEqual(moved, ['pricing', 'pricing-a', 'home']);
});

// ---- flows on the wall (flow rows, U1) ----

const step = (id: string, name: string): Screen => screen(id, { flow: { key: name.toLowerCase(), name } });
const cart = step('cart', 'Checkout');
const ship = step('ship', 'Checkout');
const pay = step('pay', 'Checkout');

test('wallRows draws a flow in its first step\'s place, one row for all its steps', () => {
  const list = [home, cart, ship, pay, checkout];
  const rows = wallRows(list, planWall(list, VIEWPORTS, NO_CHOICES));
  assert.equal(rows.length, 3);
  const flow = rows[1];
  assert.ok(flow && 'flow' in flow);
  assert.deepEqual(flow.flow.steps.map((one) => one.id), ['cart', 'ship', 'pay']);
  assert.equal(flow.viewport.id, 'laptop');
});

test('a paused flow (a step has directions) is ordinary rows, with the step as its direction row', () => {
  const list = [cart, ship, pay, member('ship-a', 'ship', 'A', 'Bold')];
  const plan = planWall(list, VIEWPORTS, NO_CHOICES);
  const rows = wallRows(list, plan);
  assert.equal(rows.length, 3);
  assert.ok(rows.every((row) => !('flow' in row)));
  assert.ok(rows[1] && 'group' in rows[1]);
  assert.equal(plan.flows.paused.get('ship')?.name, 'Checkout');
});

test('rowIdOf names a row by its screen, its original or its first step', () => {
  const list = [home, cart, ship, pricing, pricingA];
  const plan = planWall(list, VIEWPORTS, NO_CHOICES);
  assert.deepEqual(wallRowPlans(list, plan).map(rowIdOf), ['home', 'cart', 'pricing']);
});

test('spaceDirectionRows and spaceGroupRows agree on a wall with no flow', () => {
  const plan = planOf(LIST);
  const placed = layoutWall(wallRows(LIST, directionsOnly(plan)), VIEWPORTS);
  assert.deepEqual(spaceGroupRows(placed, directionsOnly(plan)), spaceDirectionRows(placed, plan));
  assert.deepEqual(spaceGroupRows(placed, planWall(LIST, VIEWPORTS, NO_CHOICES), DIRECTION_HEAD_ROOM, DIRECTION_LINE_ROOM, 999), spaceDirectionRows(placed, plan), 'paused room changes nothing without a paused flow');
});

test('a flow row gets a header above its first step, and the rows below it move down by that room', () => {
  const list = [home, cart, ship, pay, checkout];
  const plan = planWall(list, VIEWPORTS, NO_CHOICES);
  const placed = layoutWall(wallRows(list, plan), VIEWPORTS);
  const spaced = spaceGroupRows(placed, plan, 500);
  const before = (id: string) => placed.artboards.find((cell) => cell.screen === id && cell.viewport.id === 'laptop');
  const after = (id: string) => spaced.layout.artboards.find((cell) => cell.screen === id && cell.viewport.id === 'laptop');
  assert.equal(after('home')?.frame.y, before('home')?.frame.y);
  for (const id of ['cart', 'ship', 'pay']) assert.equal(after(id)?.frame.y, (before(id)?.frame.y ?? 0) + 500, `${id} moved by the header`);
  assert.equal(after('checkout')?.frame.y, (before('checkout')?.frame.y ?? 0) + 500);
  const head = spaced.heads.get('cart');
  assert.ok(head);
  assert.equal(head.height, 500);
  assert.equal(head.y + head.height, after('cart')?.label.y);
  assert.equal(spaced.heads.has('ship'), false, 'a later step has no header of its own');
});

test('a direction row whose original is a paused step gets the paused line\'s room on top of its header', () => {
  const list = [cart, ship, member('ship-a', 'ship', 'A', 'Bold'), pay];
  const plan = planWall(list, VIEWPORTS, NO_CHOICES);
  const placed = layoutWall(wallRows(list, plan), VIEWPORTS);
  const spaced = spaceGroupRows(placed, plan, DIRECTION_HEAD_ROOM, DIRECTION_LINE_ROOM, PAUSED_LINE_ROOM);
  assert.equal(spaced.heads.get('ship')?.height, DIRECTION_HEAD_ROOM + PAUSED_LINE_ROOM);
  const payBefore = placed.artboards.find((cell) => cell.screen === 'pay' && cell.viewport.id === 'laptop');
  const payAfter = spaced.layout.artboards.find((cell) => cell.screen === 'pay' && cell.viewport.id === 'laptop');
  assert.equal(payAfter?.frame.y, (payBefore?.frame.y ?? 0) + DIRECTION_HEAD_ROOM + PAUSED_LINE_ROOM);
});

test('headRoomFor keeps the base room without a flow, whatever the wall\'s width', () => {
  assert.equal(headRoomFor({ base: DIRECTION_HEAD_ROOM, compact: false, wallWidth: 40_000, hasLongRows: false }), DIRECTION_HEAD_ROOM);
  assert.equal(headRoomFor({ base: DIRECTION_HEAD_ROOM_RAIL, compact: true, wallWidth: 40_000, hasLongRows: false }), DIRECTION_HEAD_ROOM_RAIL);
});

test('headRoomFor grows with a flow wall\'s width so the header keeps its screen px at Fit', () => {
  // A 12-step laptop flow on the page: 12 × 1280 + 11 × 96 = 16,416 px wide; Fit gives about 1200 / 16416 of that.
  const page = headRoomFor({ base: DIRECTION_HEAD_ROOM, compact: false, wallWidth: 16_416, hasLongRows: true });
  assert.equal(page, Math.ceil((70 * 16_416) / 1200));
  assert.ok(page * (1200 / 16_416) >= 70, 'at Fit the room is at least 70 screen px');
  const rail = headRoomFor({ base: DIRECTION_HEAD_ROOM_RAIL, compact: true, wallWidth: 5_408, hasLongRows: true });
  assert.equal(rail, Math.ceil((96 * 5_408) / 272));
});

test('headRoomFor never goes below the base, and a wall with no width keeps the base', () => {
  assert.equal(headRoomFor({ base: DIRECTION_HEAD_ROOM, compact: false, wallWidth: 2_000, hasLongRows: true }), DIRECTION_HEAD_ROOM);
  assert.equal(headRoomFor({ base: DIRECTION_HEAD_ROOM_RAIL, compact: true, wallWidth: 1_000, hasLongRows: true }), DIRECTION_HEAD_ROOM_RAIL);
  assert.equal(headRoomFor({ base: 360, compact: false, wallWidth: 0, hasLongRows: true }), 360);
  assert.equal(headRoomFor({ base: 360, compact: false, wallWidth: Number.NaN, hasLongRows: true }), 360);
});

test('moving a flow takes its steps along in order, next to each other, even when the agent split them', () => {
  const order = ['cart', 'home', 'ship', 'pay', 'checkout'];
  const list = [cart, home, ship, pay, checkout];
  const plan = planWall(list, VIEWPORTS, NO_CHOICES);
  const rowIds = wallRowPlans(list, plan).map(rowIdOf);
  assert.deepEqual(rowIds, ['cart', 'home', 'checkout']);
  assert.deepEqual(moveRowToGap(order, rowIds, 'cart', new Set(rowScreenIdsOf(plan, 'cart')), 3), ['home', 'checkout', 'cart', 'ship', 'pay']);
  assert.deepEqual(moveRowToGap(order, rowIds, 'home', new Set(['home']), 0), ['home', 'cart', 'ship', 'pay', 'checkout'], 'a row moved above the flow gathers it too');
});

// ---- row groups on the wall (row marks, U1) ----

const inRow = (id: string, name: string, columns?: number): Screen => screen(id, { row: { key: name.toLowerCase(), name, ...(columns === undefined ? {} : { columns }) } });
const homeA = inRow('home-a', 'Home');
const homeB = inRow('home-b', 'Home');
const homeC = inRow('home-c', 'Home');

test('wallRows draws a row group in its first member\'s place, one row for all its members, with its columns', () => {
  const list = [pricing, homeA, homeB, homeC, checkout];
  const rows = wallRows(list, planWall(list, VIEWPORTS, NO_CHOICES));
  assert.equal(rows.length, 3);
  const row = rows[1];
  assert.ok(row && 'rowGroup' in row);
  assert.deepEqual(row.rowGroup.members.map((one) => one.id), ['home-a', 'home-b', 'home-c']);
  assert.equal(row.rowGroup.columns, undefined, 'no rowColumns: one line');
  assert.equal(row.viewport.id, 'laptop');
  const wrapped = [inRow('home-a', 'Home', 2), homeB, homeC];
  const grid = wallRows(wrapped, planWall(wrapped, VIEWPORTS, NO_CHOICES))[0];
  assert.ok(grid && 'rowGroup' in grid);
  assert.equal(grid.rowGroup.columns, 2);
});

test('rowIdOf names a row group by its first member', () => {
  const list = [home, homeA, homeB, cart, ship];
  const plan = planWall(list, VIEWPORTS, NO_CHOICES);
  assert.deepEqual(wallRowPlans(list, plan).map(rowIdOf), ['home', 'home-a', 'cart']);
});

test('directionsOnly holds no row group', () => {
  const plan = directionsOnly(planOf(LIST));
  assert.equal(plan.rowGroups.rows.size, 0);
  assert.equal(plan.rowGroups.memberOf.size, 0);
  assert.equal(plan.rowGroups.paused.size, 0);
});

test('a row group gets a header above its first member, and the rows below it move down by that room', () => {
  const list = [home, homeA, homeB, homeC, checkout];
  const plan = planWall(list, VIEWPORTS, NO_CHOICES);
  const placed = layoutWall(wallRows(list, plan), VIEWPORTS);
  const spaced = spaceGroupRows(placed, plan, 500);
  const before = (id: string) => placed.artboards.find((cell) => cell.screen === id && cell.viewport.id === 'laptop');
  const after = (id: string) => spaced.layout.artboards.find((cell) => cell.screen === id && cell.viewport.id === 'laptop');
  assert.equal(after('home')?.frame.y, before('home')?.frame.y);
  for (const id of ['home-a', 'home-b', 'home-c']) assert.equal(after(id)?.frame.y, (before(id)?.frame.y ?? 0) + 500, `${id} moved by the header`);
  assert.equal(new Set(['home-a', 'home-b', 'home-c'].map((id) => after(id)?.frame.y)).size, 1, 'one line on the page');
  assert.equal(after('checkout')?.frame.y, (before('checkout')?.frame.y ?? 0) + 500);
  const head = spaced.heads.get('home-a');
  assert.ok(head);
  assert.equal(head.height, 500);
  assert.equal(head.y + head.height, after('home-a')?.label.y);
  assert.equal(spaced.heads.has('home-b'), false, 'a later member has no header of its own');
});

test('a row group on the rail wraps 2 per line, and its second line gets the line room', () => {
  const list = [homeA, homeB, homeC, checkout];
  const plan = planWall(list, VIEWPORTS, NO_CHOICES);
  const placed = layoutWall(wallRows(list, plan), VIEWPORTS, { directionColumns: 2 });
  const spaced = spaceGroupRows(placed, plan, DIRECTION_HEAD_ROOM_RAIL, DIRECTION_LINE_ROOM);
  const before = (id: string) => placed.artboards.find((cell) => cell.screen === id && cell.viewport.id === 'laptop');
  const after = (id: string) => spaced.layout.artboards.find((cell) => cell.screen === id && cell.viewport.id === 'laptop');
  assert.equal(after('home-a')?.frame.y, after('home-b')?.frame.y, 'A and B share the first line');
  assert.equal(after('home-c')?.line, 1, 'C starts the second line');
  assert.equal((after('home-c')?.frame.y ?? 0) - (after('home-a')?.frame.y ?? 0), (before('home-c')?.frame.y ?? 0) - (before('home-a')?.frame.y ?? 0) + DIRECTION_LINE_ROOM);
  // The row below moved by the header and the one extra line of room.
  assert.equal(after('checkout')?.frame.y, (before('checkout')?.frame.y ?? 0) + DIRECTION_HEAD_ROOM_RAIL + DIRECTION_LINE_ROOM);
});

test('a direction row whose original is a member of a paused row gets the paused line\'s room on top of its header', () => {
  const list = [homeA, homeB, member('home-b-a', 'home-b', 'A', 'Bold'), homeC];
  const plan = planWall(list, VIEWPORTS, NO_CHOICES);
  assert.equal(plan.rowGroups.rows.size, 0, 'the row is paused');
  assert.equal(plan.rowGroups.paused.get('home-b')?.name, 'Home');
  const placed = layoutWall(wallRows(list, plan), VIEWPORTS);
  const spaced = spaceGroupRows(placed, plan, DIRECTION_HEAD_ROOM, DIRECTION_LINE_ROOM, PAUSED_LINE_ROOM);
  assert.equal(spaced.heads.get('home-b')?.height, DIRECTION_HEAD_ROOM + PAUSED_LINE_ROOM);
  assert.equal(spaced.heads.has('home-a'), false, 'a paused row\'s other members are plain rows');
});

test('without a row group the spacing is what it was', () => {
  const plan = planOf(LIST);
  const placed = layoutWall(wallRows(LIST, directionsOnly(plan)), VIEWPORTS);
  assert.deepEqual(spaceGroupRows(placed, planWall(LIST, VIEWPORTS, NO_CHOICES)), spaceDirectionRows(placed, plan));
});

test('moving a row group takes its members along in order, next to each other, gathering a split row', () => {
  const list = [homeA, pricing, homeB, homeC, checkout];
  const order = list.map((one) => one.id);
  const plan = planWall(list, VIEWPORTS, NO_CHOICES);
  const rowIds = wallRowPlans(list, plan).map(rowIdOf);
  assert.deepEqual(rowIds, ['home-a', 'pricing', 'checkout']);
  assert.deepEqual(moveRowToGap(order, rowIds, 'home-a', new Set(rowScreenIdsOf(plan, 'home-a')), 3), ['pricing', 'checkout', 'home-a', 'home-b', 'home-c']);
  assert.deepEqual(moveRowToGap(order, rowIds, 'pricing', new Set(['pricing']), 0), ['pricing', 'home-a', 'home-b', 'home-c', 'checkout']);
});
