import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { boxSelect, hitItem, hitTest, LINE_HIT_PX } from '../../../src/ui/model/board/hit.ts';
import {
  clickSelect,
  EMPTY_SELECTION,
  enterGroup,
  escapeSelection,
  marqueeSelect,
  movableIds,
  reconcileSelection,
  selectAll,
} from '../../../src/ui/model/board/select.ts';
import { buildItemTable, withDescendants } from '../../../src/ui/model/board/view-items.ts';
import { board, item, line } from './helpers.ts';

describe('board hit testing (AD-14)', () => {
  test('ellipse and diamond are hit inside their outline only, not in the box corners', () => {
    const ell = item({ id: 'e', x: 0, y: 0, w: 200, h: 100, hit: { kind: 'ellipse' } });
    assert.equal(hitItem(ell, { x: 100, y: 50 }, 0), 'body');
    assert.equal(hitItem(ell, { x: 5, y: 5 }, 0), null);
    const dia = item({ id: 'd', x: 0, y: 0, w: 200, h: 100, hit: { kind: 'diamond' } });
    assert.equal(hitItem(dia, { x: 100, y: 10 }, 0), 'body');
    assert.equal(hitItem(dia, { x: 20, y: 10 }, 0), null);
  });

  test('a turned item is hit in its own turned box', () => {
    const turned = item({ id: 't', x: 0, y: 0, w: 200, h: 20, rotation: 90 });
    // Turned a quarter about its centre (100, 10): it now runs from y -90 to 110 at x 90..110.
    assert.equal(hitItem(turned, { x: 100, y: -80 }, 0), 'body');
    assert.equal(hitItem(turned, { x: 10, y: 10 }, 0), null);
  });

  test('a line is hit within the tolerance, wider when zoomed out', () => {
    const { table, index } = board([line('c', [{ x: 0, y: 0 }, { x: 200, y: 0 }])]);
    assert.equal(hitTest(table, index, { x: 100, y: 1 + LINE_HIT_PX }, { scale: 1 })?.id, 'c');
    assert.equal(hitTest(table, index, { x: 100, y: 20 }, { scale: 1 }), null);
    assert.equal(hitTest(table, index, { x: 100, y: 20 }, { scale: 0.25 })?.id, 'c');
  });

  test('an empty outline over something else is hit on its line only, a little to both sides; its inside is what lies under it', () => {
    for (const kind of ['box', 'ellipse', 'diamond'] as const) {
      const { table, index } = board([item({ id: 'h', x: 0, y: 0, w: 400, h: 200, hit: { kind } })]);
      const options = { scale: 1, edgeOnly: (id: string) => id === 'h' };
      for (const x of [-5, 0, 5]) assert.equal(hitTest(table, index, { x, y: 100 }, options)?.id, 'h', `${kind} at ${x}`);
      for (const x of [-9, 9 + (kind === 'diamond' ? 4 : 0), 200]) assert.equal(hitTest(table, index, { x, y: 100 }, options), null, `${kind} at ${x}`);
      assert.equal(hitTest(table, index, { x: 20, y: 100 }, { ...options, scale: 0.25 })?.id, 'h', `${kind} far out`);
      assert.equal(hitTest(table, index, { x: 200, y: 100 }, { scale: 1 })?.id, 'h', `${kind} as the whiteboard hits it`);
    }
  });

  test('the top-most item wins; a section inside is a weak hit; skipped items are passed through', () => {
    const section = item({ id: 's', type: 'section', x: 0, y: 0, w: 400, h: 300, aabb: { x: 0, y: -24, w: 400, h: 324 }, hit: { kind: 'section', title: { x: 0, y: -24, w: 120, h: 24 } } });
    const a = item({ id: 'a', x: 20, y: 20, parent: 's' });
    const b = item({ id: 'b', x: 60, y: 60, parent: 's' });
    const { table, index } = board([section, a, b]);
    assert.deepEqual(hitTest(table, index, { x: 80, y: 80 }, { scale: 1 }), { id: 'b', part: 'body' });
    assert.deepEqual(hitTest(table, index, { x: 300, y: 250 }, { scale: 1 }), { id: 's', part: 'interior' });
    assert.deepEqual(hitTest(table, index, { x: 10, y: -10 }, { scale: 1 }), { id: 's', part: 'title' });
    assert.deepEqual(hitTest(table, index, { x: 80, y: 80 }, { scale: 1, skip: new Set(['b']) }), { id: 'a', part: 'body' });
  });

  test('a marquee takes what is inside it, or with touch what it touches; locked items stay out', () => {
    const { table, index } = board([item({ id: 'in', x: 10, y: 10, w: 50, h: 50 }), item({ id: 'half', x: 90, y: 10, w: 50, h: 50 }), item({ id: 'locked', x: 10, y: 70, w: 20, h: 20, locked: true })]);
    const box = { x: 0, y: 0, w: 110, h: 100 };
    assert.deepEqual(boxSelect(table, index, box, 'inside'), ['in']);
    assert.deepEqual(boxSelect(table, index, box, 'touch'), ['in', 'half']);
  });
});

describe('board selection model', () => {
  const group = item({ id: 'g', type: 'group', x: 0, y: 0, w: 300, h: 300 });
  const g1 = item({ id: 'g1', parent: 'g' });
  const g2 = item({ id: 'g2', x: 150, parent: 'g' });
  const free = item({ id: 'f', x: 400 });
  const locked = item({ id: 'l', x: 600, locked: true });
  const { table } = board([group, g1, g2, free, locked]);

  test('a click replaces; Shift adds and removes; a grouped item selects its group', () => {
    let sel = clickSelect(table, EMPTY_SELECTION, 'f', false);
    assert.deepEqual(sel.ids, ['f']);
    sel = clickSelect(table, sel, 'g1', true);
    assert.deepEqual(sel.ids, ['g', 'f']);
    sel = clickSelect(table, sel, 'f', true);
    assert.deepEqual(sel.ids, ['g']);
  });

  test('a double-click enters the group, Escape clears then leaves it', () => {
    let sel = enterGroup(table, EMPTY_SELECTION, 'g2');
    assert.deepEqual(sel, { ids: ['g2'], scope: 'g' });
    // Inside the group a click picks its members.
    assert.deepEqual(clickSelect(table, sel, 'g1', false).ids, ['g1']);
    const cleared = escapeSelection(table, sel);
    assert.deepEqual(cleared, { ids: [], scope: 'g' });
    sel = cleared ?? sel;
    assert.deepEqual(escapeSelection(table, sel), { ids: ['g'], scope: null });
    assert.equal(escapeSelection(table, EMPTY_SELECTION), null);
  });

  test('select all skips locked items and the members a group stands for', () => {
    assert.deepEqual(selectAll(table, EMPTY_SELECTION).ids, ['g', 'f']);
  });

  test('a marquee with Shift adds; the selection reads in z-order', () => {
    const sel = marqueeSelect(table, { ids: ['f'], scope: null }, ['g2'], true);
    assert.deepEqual(sel.ids, ['g', 'f']);
  });

  test('after the page changes, gone ids drop out and the same selection object is kept when nothing changed', () => {
    const sel = { ids: ['f', 'gone'], scope: 'missing' };
    assert.deepEqual(reconcileSelection(table, sel), { ids: ['f'], scope: null });
    const same = { ids: ['f'], scope: null };
    assert.equal(reconcileSelection(table, same), same);
  });

  test('only unlocked items move; descendants come along; a cycle cannot loop', () => {
    assert.deepEqual(movableIds(table, ['f', 'l']), ['f']);
    assert.deepEqual([...withDescendants(table, ['g'])].sort(), ['g', 'g1', 'g2']);
    const loop = buildItemTable([item({ id: 'x', type: 'group', parent: 'y' }), item({ id: 'y', type: 'group', parent: 'x' })]);
    assert.deepEqual([...withDescendants(loop, ['x'])].sort(), ['x', 'y']);
  });
});
