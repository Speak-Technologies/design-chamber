// Op builders for drawing, run through the real `applyOps` and `parseBoard`: a stroke made from a hand-drawn line is
// a valid item, erasing removes it, restyling changes only the keys named, and undo gives the board back.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { addStickerOp, boardIsFull, cleanStyle, drawStroke, eraseStrokeOps, restyleStrokeOps, strokeItem, swapShapeOp } from '../../../src/shared/board/ink/ops.ts';
import { INK_POINTS_MAX } from '../../../src/shared/board/ink/points.ts';
import { findItem, applyOps, applyWithInverse, boardIds } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { eraseTargets } from '../../../src/shared/board/ink/erase.ts';
import { BOARD_ITEMS_MAX } from '../../../src/shared/limits.ts';
import { board, int, page, parsed, rng } from './helpers.ts';
import { flatOf, handStroke, HOSTILE } from './ink-helpers.ts';

const base = () => parsed(board([page('p1', [{ id: 'sec', type: 'section', x: 0, y: 0, w: 1000, h: 1000 }, { id: 'box', type: 'shape', shape: 'rect', x: 5, y: 5, w: 100, h: 60, text: 'keep' }])]));

describe('drawing a stroke', () => {
  test('a hand-drawn line becomes one valid add op; the board still parses, round trips, and the stroke reads back', () => {
    const start = base();
    const drawn = drawStroke('p1', flatOf(handStroke(7, 300)), { brush: 'pen', color: 'terracotta', width: 6 }, (id) => boardIds(start).has(id));
    assert.ok(drawn !== null);
    assert.equal(drawn.ops.length, 1);
    const after = applyOps(start, drawn.ops);
    assert.deepEqual(after.skipped, []);
    const reparsed = parseBoard(serializeBoard(after.board));
    assert.ok(reparsed.ok, 'the board with the stroke is valid');
    const found = findItem(after.board, drawn.id);
    const item = found?.item as unknown as { type: string; brush: string; color: string; width: number; points: number[]; x: number; y: number; by: string };
    assert.deepEqual([item.type, item.brush, item.color, item.width, item.by], ['stroke', 'pen', 'terracotta', 6, 'user']);
    assert.ok(item.points.length % 3 === 0 && item.points.length / 3 <= INK_POINTS_MAX);
    // The points are relative to x, y and never negative (x, y is the top left).
    assert.ok(item.points.filter((_, i) => i % 3 !== 2).every((n) => n >= 0));
  });

  test('a taken id is never reused, and a stroke over a section belongs to it', () => {
    const start = base();
    const first = drawStroke('p1', [0, 0, 0.5, 50, 50, 0.5], {}, (id) => boardIds(start).has(id), { section: 'sec' })!;
    const once = applyOps(start, first.ops).board;
    const second = drawStroke('p1', [0, 0, 0.5, 60, 60, 0.5], {}, (id) => boardIds(once).has(id))!;
    assert.notEqual(first.id, second.id);
    assert.equal((findItem(once, first.id)?.item as { in?: string }).in, 'sec');
  });

  test('nothing usable from the pen gives no op; a tap gives a dot; hostile numbers still give a valid board', () => {
    assert.equal(drawStroke('p1', [], {}, () => false), null);
    assert.equal(drawStroke('p1', [NaN, NaN, 0.5], {}, () => false), null);
    const dot = drawStroke('p1', [10, 10, 0.5], {}, () => false)!;
    assert.ok(applyOps(base(), dot.ops).skipped.length === 0);
    for (const bad of HOSTILE) {
      const out = drawStroke('p1', [0, 0, 0.5, bad, bad, bad, 40, 40, 0.5], { brush: bad as never, color: bad as never, width: bad as number }, () => false);
      if (out !== null) assert.ok(parseBoard(serializeBoard(applyOps(base(), out.ops).board)).ok);
    }
  });

  test('a stroke wider than an item may be makes no op, and any stroke that does make one is a valid board (1,000 seeds)', () => {
    assert.equal(drawStroke('p1', [-1e6, 0, 0.5, 1e6, 0, 0.5], {}, () => false), null);
    assert.equal(strokeItem('wide', [{ x: 0, y: 0, p: 1 }, { x: 200_001, y: 0, p: 1 }]), null);
    for (let seed = 1; seed <= 1000; seed += 1) {
      const random = rng(seed);
      const flat: number[] = [];
      for (let i = int(random, 1, 12); i > 0; i -= 1) flat.push((random() - 0.5) * 2 * 10 ** int(random, 0, 7), (random() - 0.5) * 2 * 10 ** int(random, 0, 7), random() * 1.4 - 0.2);
      const out = drawStroke('p1', flat, { width: random() * 500 }, () => false);
      if (out !== null) assert.ok(parseBoard(serializeBoard(applyOps(base(), out.ops).board)).ok, `seed ${seed}`);
    }
  });

  test('the style is cleaned: an unknown brush, a script as a colour or a width out of range never reach the file', () => {
    assert.deepEqual(cleanStyle({ brush: 'laser' as never, color: 'javascript:alert(1)', width: 1e9 }), { width: 200 });
    assert.deepEqual(cleanStyle({ brush: 'marker', color: '#FF8800', width: 0.01 }), { brush: 'marker', color: '#FF8800', width: 0.5 });
    assert.equal(strokeItem('bad id!', [{ x: 0, y: 0, p: 1 }]), null);
    assert.equal(strokeItem('ok', []), null);
  });

  test('a board at its item cap is full', () => {
    assert.equal(boardIsFull(BOARD_ITEMS_MAX - 1), false);
    assert.equal(boardIsFull(BOARD_ITEMS_MAX), true);
    assert.equal(boardIsFull(NaN), false);
  });
});

describe('erasing and restyling strokes', () => {
  const withStrokes = () => {
    const start = base();
    const ids: string[] = [];
    let board0 = start;
    for (let i = 0; i < 3; i += 1) {
      const d = drawStroke('p1', [i * 100, 0, 0.5, i * 100 + 50, 40, 0.5], {}, (id) => boardIds(board0).has(id))!;
      ids.push(d.id);
      board0 = applyOps(board0, d.ops).board;
    }
    return { board: board0, ids };
  };

  test('erasing removes the strokes named and nothing else, and undo brings them back as they were', () => {
    const { board: b, ids } = withStrokes();
    const page0 = b.pages[0]!;
    const targets = eraseTargets(page0.items, [{ x: 25, y: 20 }], 30);
    assert.deepEqual(targets, [ids[0]]);
    const result = applyWithInverse(b, eraseStrokeOps(targets));
    assert.deepEqual(result.skipped, []);
    assert.equal(findItem(result.board, ids[0]!), null);
    assert.ok(findItem(result.board, 'box') !== null && findItem(result.board, ids[1]!) !== null);
    assert.deepEqual(applyOps(result.board, result.inverse).board, b);
  });

  test('erase ops are one per distinct valid id', () => {
    assert.deepEqual(eraseStrokeOps(['a', 'a', 'b', 'no way', '']), [{ op: 'remove', id: 'a' }, { op: 'remove', id: 'b' }]);
    assert.deepEqual(eraseStrokeOps([]), []);
  });

  test('restyling sets only the keys named; nothing valid gives no ops; geometry is untouched', () => {
    const { board: b, ids } = withStrokes();
    const ops = restyleStrokeOps(ids, { color: 'blue', width: 12 });
    assert.equal(ops.length, 3);
    const after = applyOps(b, ops);
    assert.deepEqual(after.skipped, []);
    for (const id of ids) {
      const was = findItem(b, id)!.item as unknown as Record<string, unknown>;
      const now = findItem(after.board, id)!.item as unknown as Record<string, unknown>;
      assert.deepEqual([now.color, now.width, now.brush], ['blue', 12, 'pen']);
      assert.deepEqual([now.points, now.x, now.y], [was.points, was.x, was.y]);
    }
    assert.deepEqual(restyleStrokeOps(ids, { brush: 'laser' as never, color: 'not a color!' }), []);
  });
});

describe('stickers and shape swaps', () => {
  test('a sticker op adds a valid sticker; an unknown name, a bad id and a bad position make no op', () => {
    const op = addStickerOp('p1', 'sk1', 'heart', 100.4, 200.6, 90)!;
    const after = applyOps(base(), [op]);
    assert.deepEqual(after.skipped, []);
    assert.ok(parseBoard(serializeBoard(after.board)).ok);
    assert.equal(addStickerOp('p1', 'sk1', 'unicorn', 0, 0), null);
    assert.equal(addStickerOp('p1', 'bad id', 'heart', 0, 0), null);
    assert.equal(addStickerOp('p1', 'sk1', 'heart', NaN, 0), null);
    assert.equal((addStickerOp('p1', 'sk1', 'heart', 0, 0, 1e9) as unknown as { item: { w: number } }).item.w, 2000);
  });

  test('swapping a shape sets only `shape`, so text and colours stay; an unknown kind makes no op', () => {
    const op = swapShapeOp('box', 'cloud')!;
    const after = applyOps(base(), [op]).board;
    const item = findItem(after, 'box')!.item as unknown as Record<string, unknown>;
    assert.deepEqual([item.shape, item.text, item.w], ['cloud', 'keep', 100]);
    assert.equal(swapShapeOp('box', 'banana'), null);
    assert.equal(swapShapeOp('bad id', 'cloud'), null);
  });
});
