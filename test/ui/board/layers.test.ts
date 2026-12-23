// The layers list's rules (documentation/specs/borrowed-features.md section 2): front first, what each row is called,
// what hides it, and the operations its buttons and drags make.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { BoardItem, BoardPage } from '../../../src/shared/board/schema.ts';
import { applyOps } from '../../../src/shared/board/ops.ts';
import { dragPlan, hiddenChangeOps, hiddenMoveOps, hideOps, layerRows, lockOps, renameOps, stepTarget } from '../../../src/ui/model/board/layers.ts';

const page = (items: unknown[]): BoardPage => ({ id: 'p', title: 'P', items: items as BoardItem[] });
const s = (id: string, more: Record<string, unknown> = {}) => ({ id, type: 'sticky', x: 0, y: 0, w: 100, h: 100, text: id, ...more });
const ids = (p: BoardPage, closed: string[] = []) => layerRows(p, new Set(closed)).map((r) => r.id);
const row = (p: BoardPage, id: string) => {
  const found = layerRows(p, new Set()).find((r) => r.id === id);
  assert.ok(found, id);
  return found;
};
const after = (p: BoardPage, ops: Parameters<typeof applyOps>[1]): BoardPage => {
  const applied = applyOps({ schema: 'design-chamber/board@1', pages: [p] }, ops);
  return applied.board.pages[0] as BoardPage;
};

const SAMPLE = page([
  s('a'),
  { id: 'sec', type: 'section', x: 0, y: 0, w: 900, h: 900, title: 'This week' },
  s('m1', { in: 'sec' }),
  s('m2', { in: 'sec' }),
  { id: 'g', type: 'group' },
  s('g1', { in: 'g' }),
  s('b'),
  s('g2', { in: 'g' }),
  { id: 'link', type: 'connector', from: { item: 'm1' }, to: { item: 'm2' } },
]);

describe('rows', () => {
  test('front first, what a section or group holds under it, a group where its front member is', () => {
    assert.deepEqual(ids(SAMPLE), ['link', 'g', 'g2', 'g1', 'b', 'sec', 'm2', 'm1', 'a']);
    assert.deepEqual(layerRows(SAMPLE, new Set()).map((r) => r.depth), [0, 0, 1, 1, 0, 0, 1, 1, 0]);
    assert.equal(row(SAMPLE, 'sec').holds, 2);
    assert.equal(row(SAMPLE, 'g').holds, 2);
    assert.equal(row(SAMPLE, 'm1').parent, 'sec');
  });

  test('a closed section keeps what it holds out of the list', () => {
    assert.deepEqual(ids(SAMPLE, ['sec', 'g']), ['link', 'g', 'b', 'sec', 'a']);
  });

  test('a loop of holders still lists each item once', () => {
    const loop = page([{ id: 'x', type: 'group', in: 'y' }, { id: 'y', type: 'group', in: 'x' }, s('z', { in: 'x' })]);
    assert.deepEqual([...ids(loop)].sort(), ['x', 'y', 'z']);
  });

  test('a name given, else a title, else its words, else its kind; control characters are not shown', () => {
    const p = page([
      s('n', { layerName: 'Pricing' }),
      s('t', { text: 'Ship it' }),
      { id: 'r', type: 'shape', shape: 'rect', x: 0, y: 0, w: 10, h: 10 },
      { id: 'sec', type: 'section', title: 'Plan', layerName: 'ignored' },
      s('dirty', { layerName: 'a\u202eb' }),
    ]);
    assert.equal(row(p, 'n').label, 'Pricing');
    assert.equal(row(p, 't').label, 'Ship it');
    assert.equal(row(p, 'r').label, 'Shape');
    assert.equal(row(p, 'sec').label, 'Plan');
    assert.equal(row(p, 'dirty').label, 'ab');
  });

  test('what hides a row: itself, what holds it, or what a line is attached to', () => {
    const p = page([
      { id: 'sec', type: 'section', title: 'S', hidden: true },
      s('in', { in: 'sec' }),
      s('own', { hidden: true }),
      s('free'),
      { id: 'line', type: 'connector', from: { item: 'own' }, to: { item: 'free' } },
    ]);
    assert.deepEqual([row(p, 'sec').hidden, row(p, 'sec').hiddenBy], [true, null]);
    assert.deepEqual([row(p, 'in').hidden, row(p, 'in').hiddenBy], [false, 'sec']);
    assert.deepEqual([row(p, 'own').hidden, row(p, 'own').hiddenBy], [true, null]);
    assert.equal(row(p, 'line').hiddenBy, 'own');
    assert.equal(row(p, 'free').hiddenBy, null);
  });
});

describe('operations', () => {
  test('lock and hide turn on and off by removing the key', () => {
    assert.deepEqual(lockOps(s('a') as BoardItem), [{ op: 'set', id: 'a', props: { lock: true } }]);
    assert.deepEqual(lockOps(s('a', { lock: true }) as BoardItem), [{ op: 'set', id: 'a', props: { lock: null } }]);
    assert.deepEqual(hideOps(s('a', { hidden: true }) as BoardItem), [{ op: 'set', id: 'a', props: { hidden: null } }]);
  });

  test('a name goes to layerName, a section and a widget to their title, empty goes back to the automatic one', () => {
    assert.deepEqual(renameOps(s('a') as BoardItem, ' Plan '), [{ op: 'set', id: 'a', props: { layerName: 'Plan' } }]);
    assert.deepEqual(renameOps({ id: 'c', type: 'section', title: 'Old' } as BoardItem, 'New'), [{ op: 'set', id: 'c', props: { title: 'New' } }]);
    assert.deepEqual(renameOps(s('a', { layerName: 'x' }) as BoardItem, ''), [{ op: 'set', id: 'a', props: { layerName: null } }]);
    // The field opens with the label on show: saving it unchanged makes no name.
    assert.deepEqual(renameOps(s('a') as BoardItem, 'a'), []);
    assert.deepEqual(renameOps(s('a') as BoardItem, ''), []);
  });

  test('a drag puts a row where its sibling was', () => {
    const p = page([s('a'), s('b'), s('c'), s('d')]);
    const up = dragPlan(p, 'a', 'c');
    assert.ok(up.ok);
    assert.deepEqual(ids(after(p, up.ops)), ['d', 'a', 'c', 'b']);
    const down = dragPlan(p, 'd', 'b');
    assert.ok(down.ok);
    assert.deepEqual(ids(after(p, down.ops)), ['c', 'b', 'd', 'a']);
  });

  test('a drag moves a section with what it holds, and a group by its members', () => {
    const plan = dragPlan(SAMPLE, 'sec', 'g');
    assert.ok(plan.ok);
    assert.deepEqual(ids(after(SAMPLE, plan.ops)), ['link', 'sec', 'm2', 'm1', 'g', 'g2', 'g1', 'b', 'a']);
    const group = dragPlan(SAMPLE, 'g', 'a');
    assert.ok(group.ok);
    assert.deepEqual(ids(after(SAMPLE, group.ops)), ['link', 'b', 'sec', 'm2', 'm1', 'a', 'g', 'g2', 'g1']);
  });

  test('a locked row does not move, and only siblings are a target', () => {
    const p = page([s('a', { lock: true }), s('b')]);
    assert.equal(dragPlan(p, 'a', 'b').ok, false);
    assert.equal(dragPlan(SAMPLE, 'm1', 'a').ok, false);
    assert.equal(dragPlan(SAMPLE, 'm1', 'm1').ok, false);
  });

  test('Alt+Up and Alt+Down step to the next sibling, whatever it overlaps', () => {
    const rows = layerRows(SAMPLE, new Set());
    assert.equal(stepTarget(rows, 'sec', 'up'), 'b');
    assert.equal(stepTarget(rows, 'sec', 'down'), 'a');
    assert.equal(stepTarget(rows, 'm2', 'down'), 'm1');
    assert.equal(stepTarget(rows, 'm2', 'up'), null);
    const p = page([s('a'), s('b', { x: 900 })]);
    const plan = dragPlan(p, 'a', 'b');
    assert.ok(plan.ok);
    assert.deepEqual(ids(after(p, plan.ops)), ['a', 'b']);
  });

  test('moving a section or a group carries what it hides', () => {
    const p = page([{ id: 'sec', type: 'section', x: 10, y: 20, w: 400, h: 300, title: 'S', hidden: true }, s('in', { in: 'sec', x: 30, y: 80 }), { id: 'other', type: 'sticky', x: 0, y: 0 }, { id: 'g', type: 'group' }, s('g1', { in: 'g' }), s('g2', { in: 'g', hidden: true, x: 7, y: 8 })]);
    assert.deepEqual(hiddenMoveOps(p, [{ op: 'set', id: 'sec', props: { x: 15, y: 15 } }]), [{ op: 'set', id: 'in', props: { x: 35, y: 75 } }]);
    assert.deepEqual(hiddenMoveOps(p, [{ op: 'set', id: 'g1', props: { x: 4 } }]), [{ op: 'set', id: 'g2', props: { x: 11, y: 8 } }]);
    assert.deepEqual(hiddenMoveOps(p, [{ op: 'set', id: 'other', props: { x: 5, y: 5 } }]), []);
  });

  test('a hidden loose line goes with its group', () => {
    const p = page([{ id: 'g', type: 'group' }, s('a', { in: 'g' }), { id: 'loose', type: 'connector', from: { x: 0, y: 200 }, to: { x: 100, y: 200 }, in: 'g', hidden: true }]);
    assert.deepEqual(hiddenMoveOps(p, [{ op: 'set', id: 'a', props: { x: 100 } }]), [{ op: 'set', id: 'loose', props: { from: { x: 100, y: 200 }, to: { x: 200, y: 200 } } }]);
  });

  test('a line on the board in the group does not leave what it hides behind, and dragging one end moves nothing else', () => {
    const p = page([
      { id: 'g', type: 'group' },
      s('a', { in: 'g' }),
      s('b', { in: 'g', x: 200 }),
      { id: 'tie', type: 'connector', from: { item: 'a' }, to: { item: 'b' }, in: 'g' },
      { id: 'free', type: 'connector', from: { x: 0, y: 300 }, to: { x: 50, y: 300 }, in: 'g' },
      s('off', { in: 'g', hidden: true, x: 7, y: 8 }),
    ]);
    const shapes = [{ op: 'set', id: 'a', props: { x: 4 } }, { op: 'set', id: 'b', props: { x: 204 } }] as const;
    const line = { op: 'set', id: 'free', props: { from: { x: 4, y: 300 }, to: { x: 54, y: 300 } } } as const;
    assert.deepEqual(hiddenMoveOps(p, [...shapes, line]), [{ op: 'set', id: 'off', props: { x: 11, y: 8 } }]);
    const only = page([{ id: 'g', type: 'group' }, { id: 'free', type: 'connector', from: { x: 0, y: 0 }, to: { x: 50, y: 0 }, in: 'g' }, s('off', { in: 'g', hidden: true })]);
    assert.deepEqual(hiddenMoveOps(only, [{ op: 'set', id: 'free', props: { to: { x: 90, y: 0 } } }]), []);
    assert.deepEqual(hiddenMoveOps(only, [{ op: 'set', id: 'free', props: { from: { x: 5, y: 0 }, to: { x: 55, y: 0 } } }]), [{ op: 'set', id: 'off', props: { x: 5, y: 0 } }]);
  });

  // Each saved position is rounded to 0.01, so two members moved together can differ by a hair.
  const pair = (more: unknown[] = []) => page([{ id: 'g', type: 'group' }, s('a', { in: 'g', x: 7 }), s('b', { in: 'g', x: 310 }), s('off', { in: 'g', hidden: true, x: 100, y: 8 }), ...more]);
  const moved = [{ op: 'set', id: 'a', props: { x: 31.67 } }, { op: 'set', id: 'b', props: { x: 334.67 } }] as const;
  const followed = { op: 'set', id: 'off', props: { x: 124.67, y: 8 } };

  test('a group moved by a fraction takes what it hides, whatever the rounding', () => {
    assert.deepEqual(hiddenMoveOps(pair(), [...moved]), [followed]);
  });

  test('a loose line in that group, on the board or hidden, does not hold the hidden items back', () => {
    const ends = { from: { x: 7, y: 200 }, to: { x: 310, y: 200 } };
    const gone = { from: { x: 31.67, y: 200 }, to: { x: 334.67, y: 200 } };
    const shown = pair([{ id: 'free', type: 'connector', in: 'g', ...ends }]);
    assert.deepEqual(hiddenMoveOps(shown, [...moved, { op: 'set', id: 'free', props: gone }]), [followed]);
    const hidden = pair([{ id: 'free', type: 'connector', in: 'g', hidden: true, ...ends }]);
    assert.deepEqual(hiddenMoveOps(hidden, [...moved]), [followed, { op: 'set', id: 'free', props: gone }]);
  });

  test("a group's move comes from its members, never from the place it has stored", () => {
    const p = page([{ id: 'g', type: 'group', x: 45, y: 0 }, s('a', { in: 'g', x: 41 }), s('b', { in: 'g', x: 100 }), s('off', { in: 'g', hidden: true, x: 7, y: 8 })]);
    const ops = [{ op: 'set', id: 'g', props: { x: 79 } }, { op: 'set', id: 'a', props: { x: 81 } }, { op: 'set', id: 'b', props: { x: 140 } }] as const;
    assert.deepEqual(hiddenMoveOps(p, [...ops]), [{ op: 'set', id: 'off', props: { x: 47, y: 8 } }]);
  });

  test('resizing or turning a group takes what it hides with it', () => {
    const p = page([
      { id: 'g', type: 'group' },
      s('shown', { in: 'g' }),
      s('off', { in: 'g', hidden: true, x: 100, y: 0, w: 50, h: 50 }),
      { id: 'sec', type: 'section', x: 0, y: 100, w: 200, h: 200, title: 'S', hidden: true, in: 'g' },
      s('held', { in: 'sec', x: 20, y: 140, w: 40, h: 40 }),
      { id: 'line', type: 'connector', hidden: true, in: 'g', from: { x: 10, y: 20 }, to: { item: 'shown' } },
      s('elsewhere', { hidden: true }),
    ]);
    const bigger = { kind: 'scale', from: { x: 0, y: 0, w: 300, h: 300 }, to: { x: 0, y: 0, w: 600, h: 600 } } as const;
    assert.deepEqual(hiddenChangeOps(p, bigger, ['g', 'shown']), [
      { op: 'set', id: 'off', props: { x: 200, y: 0, w: 100, h: 100 } },
      { op: 'set', id: 'sec', props: { x: 0, y: 200, w: 400, h: 400 } },
      { op: 'set', id: 'held', props: { x: 40, y: 280, w: 80, h: 80 } },
      { op: 'set', id: 'line', props: { from: { x: 20, y: 40 } } },
    ]);
    const half = { kind: 'turn', about: { x: 150, y: 150 }, degrees: 180 } as const;
    assert.deepEqual(hiddenChangeOps(p, half, ['g'])[0], { op: 'set', id: 'off', props: { x: 150, y: 250, w: 50, h: 50, rotation: 180 } });
    // Without the group in the selection, a section resizes alone and nothing hidden moves.
    assert.deepEqual(hiddenChangeOps(p, bigger, ['shown']), []);
  });

  test('a drop with a row that is gone says so', () => {
    const p = page([s('a'), s('b')]);
    assert.deepEqual(dragPlan(p, 'a', 'gone'), { ok: false, message: 'That item was deleted.' });
    assert.deepEqual(dragPlan(p, 'gone', 'a'), { ok: false, message: 'That item was deleted.' });
  });

  test('3,000 items are listed quickly', () => {
    const p = page([{ id: 'sec', type: 'section', title: 'S' }, ...Array.from({ length: 3000 }, (_, n) => s(`i${n}`, n % 3 === 0 ? { in: 'sec' } : {}))]);
    const began = performance.now();
    assert.equal(layerRows(p, new Set()).length, 3001);
    assert.ok(performance.now() - began < 100);
  });
});
