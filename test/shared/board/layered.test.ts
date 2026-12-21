// The layered layout (whiteboard technical design AD-24): cycles broken, ranks follow edges, deterministic, no two
// boxes overlap, and big inputs stay fast.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { LAYERED_NODE_GAP, LAYERED_RANK_GAP, layoutLayered, type LayeredEdge, type LayeredNode } from '../../../src/shared/board/layered.ts';
import { int, rng } from './helpers.ts';

const nodes = (ids: string[], w = 100, h = 50): LayeredNode[] => ids.map((id) => ({ id, w, h }));

describe('layoutLayered', () => {
  test('a chain goes down rank by rank, and right when asked', () => {
    const down = layoutLayered(nodes(['a', 'b', 'c']), [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }], 'down');
    assert.deepEqual([...down.ranks.values()], [0, 1, 2]);
    assert.deepEqual(down.positions.get('b'), { x: 0, y: 50 + LAYERED_RANK_GAP });
    assert.equal(down.height, 50 * 3 + LAYERED_RANK_GAP * 2);
    const right = layoutLayered(nodes(['a', 'b']), [{ from: 'a', to: 'b' }], 'right');
    assert.deepEqual(right.positions.get('b'), { x: 100 + LAYERED_RANK_GAP, y: 0 });
  });

  test('a cycle is broken by reversing the back edge, never hanging', () => {
    const result = layoutLayered(nodes(['a', 'b', 'c']), [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'a' }], 'down');
    assert.equal(result.reversed, 1);
    assert.deepEqual([result.ranks.get('a'), result.ranks.get('b'), result.ranks.get('c')], [0, 1, 2]);
  });

  test('every edge goes from a lower rank to a higher one after cycle breaking, over random graphs', () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const random = rng(seed);
      const count = int(random, 1, 40);
      const list = Array.from({ length: count }, (_, n) => ({ id: `n${n}`, w: int(random, 20, 200), h: int(random, 20, 120) }));
      const edges: LayeredEdge[] = Array.from({ length: int(random, 0, count * 2) }, () => ({ from: `n${int(random, 0, count - 1)}`, to: `n${int(random, 0, count - 1)}` }));
      const result = layoutLayered(list, edges, seed % 2 === 0 ? 'down' : 'right');
      assert.equal(result.positions.size, count);
      // No two boxes overlap.
      const boxes = list.map((node) => ({ ...(result.positions.get(node.id) ?? { x: 0, y: 0 }), w: node.w, h: node.h }));
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          const a = boxes[i] as (typeof boxes)[number];
          const b = boxes[j] as (typeof boxes)[number];
          assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `seed ${seed}: ${i} and ${j}`);
        }
      }
      // Ranks: an edge that was not reversed always goes down a rank or more.
      let backwards = 0;
      for (const edge of edges) {
        if (edge.from === edge.to) continue;
        if ((result.ranks.get(edge.from) ?? 0) >= (result.ranks.get(edge.to) ?? 0)) backwards += 1;
      }
      assert.ok(backwards <= result.reversed + edges.length - new Set(edges.map((e) => `${e.from}>${e.to}`)).size, `seed ${seed}`);
      // Deterministic.
      assert.deepEqual(layoutLayered(list, edges, seed % 2 === 0 ? 'down' : 'right'), result);
    }
  });

  test('boxes in one rank keep the node gap and the rank is centred', () => {
    const result = layoutLayered(nodes(['root', 'l', 'r']), [{ from: 'root', to: 'l' }, { from: 'root', to: 'r' }], 'down');
    const l = result.positions.get('l');
    const r = result.positions.get('r');
    assert.ok(l !== undefined && r !== undefined);
    assert.equal(Math.abs(r.x - l.x), 100 + LAYERED_NODE_GAP);
    assert.equal(result.positions.get('root')?.x, (result.width - 100) / 2);
  });

  test('unknown ids, self loops and bad sizes are ignored; 3,000 nodes are fast', () => {
    const result = layoutLayered([{ id: 'a', w: Number.NaN, h: -5 }], [{ from: 'a', to: 'a' }, { from: 'a', to: 'ghost' }], 'down');
    assert.deepEqual(result.positions.get('a'), { x: 0, y: 0 });
    const big = Array.from({ length: 3_000 }, (_, n) => ({ id: `n${n}`, w: 100, h: 40 }));
    const chain = big.slice(1).map((node, n) => ({ from: `n${n}`, to: node.id }));
    const start = performance.now();
    layoutLayered(big, chain, 'down');
    assert.ok(performance.now() - start < 2_000);
  });
});
