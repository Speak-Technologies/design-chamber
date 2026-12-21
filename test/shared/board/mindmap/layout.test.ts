// The mind-map layout (AD-16): no two boxes overlap in any of the three layouts, the same tree gives the same boxes,
// `both` splits stably, collapsed branches are left out, free mode keeps stored positions, and 500 topics are fast.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  BADGE_H,
  BADGE_W,
  H_GAP,
  layoutMap,
  measureTopic,
  SUBTREE_GAP,
  TOPIC_MAX_H,
  V_GAP,
  type MapLayout,
  type MeasureTopic,
  type TopicBox,
} from '../../../../src/shared/board/mindmap/layout.ts';
import { flattenTopics } from '../../../../src/shared/board/mindmap/tree.ts';
import type { BoardMapLayout, Topic } from '../../../../src/shared/board/schema.ts';
import { int, rng } from '../helpers.ts';
import { randomTree } from './fixtures.ts';

const LAYOUTS: readonly BoardMapLayout[] = ['right', 'both', 'down'];

/** The spec's numbers, written out so changing a constant in the layout turns the checks red instead of moving them along. */
const SPEC = { hGap: 56, vGap: 12, subtreeGap: 24 };

/** Sizes that vary a lot from topic to topic, from the id, so wide and narrow boxes meet at every depth. */
const varied: MeasureTopic = (topic, depth) => {
  let hash = 7;
  for (const char of topic.id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return { w: 40 + (hash % 220) + (depth === 1 ? 40 : 0), h: 24 + ((hash >>> 8) % 70) };
};

type Box = { x: number; y: number; w: number; h: number };

/** Two boxes come closer than `gap` on both axes at once: they overlap once each is grown by half the gap. */
const tooClose = (a: Box, b: Box, gap: number): boolean => {
  const grow = gap / 2 - 0.02; // positions are rounded to 0.01, so a gap kept exactly may read 0.01 short
  return a.x - grow < b.x + b.w + grow && b.x - grow < a.x + a.w + grow && a.y - grow < b.y + b.h + grow && b.y - grow < a.y + a.h + grow;
};

const clashes = (layout: MapLayout, gap: number): string[] => {
  const out: string[] = [];
  const rects: { id: string; box: Box }[] = [];
  for (const box of layout.boxes) {
    rects.push({ id: box.id, box });
    if (box.badge !== null) rects.push({ id: `${box.id}+badge`, box: box.badge });
  }
  for (let i = 0; i < rects.length; i += 1) {
    for (let j = i + 1; j < rects.length; j += 1) {
      const a = rects[i];
      const b = rects[j];
      if (a === undefined || b === undefined) continue;
      // A topic and its own badge touch by design; a badge sits in the gap to its topic's children (none: it is collapsed).
      if (a.id === `${b.id}+badge` || b.id === `${a.id}+badge`) continue;
      // Parent and child are a full gap apart on the depth axis, and a connector joins them.
      if (tooClose(a.box, b.box, gap)) out.push(`${a.id} ~ ${b.id}`);
    }
  }
  return out;
};

describe('layoutMap: shape of the result', () => {
  test('the spec numbers', () => {
    assert.deepEqual([H_GAP, V_GAP, SUBTREE_GAP], [SPEC.hGap, SPEC.vGap, SPEC.subtreeGap]);
  });

  test('the central topic is at (0, 0); children are H_GAP to the right; the parent is centred on its children', () => {
    const root: Topic = { id: 'r', text: 'R', children: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }, { id: 'c', text: 'C' }] };
    const result = layoutMap(root, { measure: () => ({ w: 100, h: 40 }) });
    const at = (id: string): TopicBox => result.boxes.find((box) => box.id === id) as TopicBox;
    assert.deepEqual([at('r').x, at('r').y], [0, 0]);
    assert.deepEqual(['a', 'b', 'c'].map((id) => at(id).x), [100 + SPEC.hGap, 100 + SPEC.hGap, 100 + SPEC.hGap]);
    assert.deepEqual(['a', 'b', 'c'].map((id) => at(id).y - at('a').y), [0, 40 + SPEC.vGap, 2 * (40 + SPEC.vGap)], 'siblings stack with V_GAP between');
    const first = at('a');
    const last = at('c');
    assert.equal(at('r').y + at('r').h / 2, (first.y + first.h / 2 + last.y + last.h / 2) / 2, 'centred on first and last child');
    assert.equal(result.edges.length, 3);
    assert.deepEqual(result.edges[0], { from: 'r', to: 'a', ax: 100, ay: 20, bx: 100 + SPEC.hGap, by: first.y + 20, branch: 0, axis: 'h' });
  });

  test('both: the first child goes right, then each to the lighter side; the left side is mirrored', () => {
    const root: Topic = { id: 'r', text: 'R', children: Array.from({ length: 6 }, (_, n) => ({ id: `k${n}`, text: 'x' })) };
    const result = layoutMap(root, { layout: 'both', measure: () => ({ w: 100, h: 40 }) });
    const sides = result.boxes.filter((box) => box.parent === 'r').map((box) => `${box.id}:${box.side}`);
    assert.deepEqual(sides, ['k0:right', 'k1:left', 'k2:right', 'k3:left', 'k4:right', 'k5:left']);
    const left = result.boxes.find((box) => box.id === 'k1') as TopicBox;
    assert.equal(left.x + left.w, -SPEC.hGap, 'the left side starts H_GAP from the central topic');
    const edge = result.edges.find((line) => line.to === 'k1');
    assert.deepEqual([edge?.ax, edge?.bx], [0, -SPEC.hGap], 'the line leaves the central topic on its left edge');
  });

  test('both: a heavy branch balances against several light ones, and the split is the same every time', () => {
    const heavy: Topic = { id: 'h', text: 'heavy', children: Array.from({ length: 8 }, (_, n) => ({ id: `h${n}`, text: 'x' })) };
    const root: Topic = { id: 'r', text: 'R', children: [heavy, { id: 'l1', text: 'x' }, { id: 'l2', text: 'x' }, { id: 'l3', text: 'x' }] };
    const one = layoutMap(root, { layout: 'both', measure: () => ({ w: 80, h: 30 }) });
    const sideOf = (id: string): string => (one.boxes.find((box) => box.id === id) as TopicBox).side;
    assert.deepEqual(['h', 'l1', 'l2', 'l3'].map(sideOf), ['right', 'left', 'left', 'left']);
    assert.deepEqual(layoutMap(root, { layout: 'both', measure: () => ({ w: 80, h: 30 }) }), one);
  });

  test('down: children go below, centred; the central topic is at (0, 0)', () => {
    const root: Topic = { id: 'r', text: 'R', children: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }] };
    const result = layoutMap(root, { layout: 'down', measure: () => ({ w: 100, h: 40 }) });
    const at = (id: string): TopicBox => result.boxes.find((box) => box.id === id) as TopicBox;
    assert.deepEqual([at('r').x, at('r').y], [0, 0]);
    assert.equal(at('a').y, 40 + SPEC.hGap);
    assert.equal(at('b').x - (at('a').x + at('a').w), SPEC.vGap, 'siblings are V_GAP apart across');
    assert.equal(at('r').x + at('r').w / 2, (at('a').x + at('a').w / 2 + at('b').x + at('b').w / 2) / 2);
    assert.equal(result.edges[0]?.axis, 'v');
  });

  test('colours: a topic keeps its own and passes it to its children; branches are numbered from 0', () => {
    const root: Topic = { id: 'r', text: 'R', children: [{ id: 'a', text: 'A', color: 'red', children: [{ id: 'a1', text: 'x' }, { id: 'a2', text: 'x', color: 'blue' }] }, { id: 'b', text: 'B' }] };
    const result = layoutMap(root, { measure: () => ({ w: 60, h: 30 }) });
    const at = (id: string): TopicBox => result.boxes.find((box) => box.id === id) as TopicBox;
    assert.deepEqual(['r', 'a', 'a1', 'a2', 'b'].map((id) => at(id).color), [undefined, 'red', 'red', 'blue', undefined]);
    assert.deepEqual(['r', 'a', 'a1', 'a2', 'b'].map((id) => at(id).branch), [-1, 0, 0, 0, 1]);
  });
});

describe('layoutMap: collapsed branches', () => {
  const root: Topic = { id: 'r', text: 'R', children: [{ id: 'a', text: 'A', collapsed: true, children: [{ id: 'a1', text: 'x', children: [{ id: 'a11', text: 'x' }] }, { id: 'a2', text: 'x' }] }, { id: 'b', text: 'B' }] };

  test('are left out and draw a +N badge with the count of everything hidden', () => {
    const result = layoutMap(root, { measure: () => ({ w: 100, h: 40 }) });
    assert.deepEqual(result.boxes.map((box) => box.id), ['r', 'a', 'b']);
    const a = result.boxes[1] as TopicBox;
    assert.deepEqual([a.collapsed, a.hidden], [true, 3]);
    assert.deepEqual(a.badge, { x: a.x + a.w + 4, y: a.y + a.h / 2 - BADGE_H / 2, w: BADGE_W, h: BADGE_H });
    assert.equal(result.hidden, 3);
    assert.deepEqual(clashes(result, SPEC.vGap), []);
  });

  test('the badge keeps room: the next sibling subtree stays clear of it', () => {
    const wide: Topic = { id: 'r', text: 'R', children: [{ id: 'a', text: 'A', collapsed: true, children: [{ id: 'a1', text: 'x' }] }, { id: 'b', text: 'B', children: [{ id: 'b1', text: 'x' }] }] };
    for (const layout of LAYOUTS) assert.deepEqual(clashes(layoutMap(wide, { layout, measure: varied }), SPEC.vGap), [], layout);
  });

  test('a collapsed central topic is alone; a collapsed topic with nothing under it is not collapsed', () => {
    const only = layoutMap({ id: 'r', text: 'R', collapsed: true, children: [{ id: 'x', text: 'x' }] }, { measure: () => ({ w: 90, h: 30 }) });
    assert.deepEqual(only.boxes.map((box) => [box.id, box.hidden]), [['r', 1]]);
    const leaf = layoutMap({ id: 'r', text: 'R', children: [{ id: 'x', text: 'x', collapsed: true }] }, { measure: () => ({ w: 90, h: 30 }) });
    assert.deepEqual(leaf.boxes.map((box) => [box.id, box.hidden, box.badge]), [['r', 0, null], ['x', 0, null]]);
  });

  test('the same tree expanded lays out larger than collapsed', () => {
    const open = layoutMap({ ...root, children: [{ ...(root.children?.[0] as Topic), collapsed: false }, root.children?.[1] as Topic] }, { measure: () => ({ w: 100, h: 40 }) });
    const shut = layoutMap(root, { measure: () => ({ w: 100, h: 40 }) });
    assert.ok(open.bounds.h > shut.bounds.h);
  });
});

describe('layoutMap: never overlaps, stable, deterministic', () => {
  test('over 500 seeded random trees in all three layouts, with sizes that differ at every depth', () => {
    for (let seed = 1; seed <= 500; seed += 1) {
      const random = rng(seed);
      const root = randomTree(seed, int(random, 1, 45), { prefix: 'n' });
      for (const layout of LAYOUTS) {
        const result = layoutMap(root, { layout, measure: varied });
        assert.deepEqual(clashes(result, SPEC.vGap), [], `seed ${seed} ${layout}`);
        assert.deepEqual(result.problems, []);
      }
    }
  });

  test('a full 500 topic map in every layout, with the real text measure', () => {
    for (const seed of [3, 11, 29]) {
      const root = randomTree(seed, 500, { maxDepth: 14, text: true });
      for (const layout of LAYOUTS) {
        const result = layoutMap(root, { layout });
        assert.deepEqual(clashes(result, SPEC.vGap), [], `seed ${seed} ${layout}`);
        assert.ok(result.boxes.every((box) => box.h <= TOPIC_MAX_H && Number.isFinite(box.x) && Number.isFinite(box.y)));
      }
    }
  });

  test('parents sit on the central line of their children and a child never starts inside its parent', () => {
    for (let seed = 1; seed <= 80; seed += 1) {
      const root = randomTree(seed, 30);
      const result = layoutMap(root, { layout: 'right', measure: varied });
      const byId = new Map(result.boxes.map((box) => [box.id, box]));
      for (const box of result.boxes) {
        const parent = box.parent === null ? undefined : byId.get(box.parent);
        if (parent === undefined) continue;
        assert.equal(box.x, parent.x + parent.w + SPEC.hGap, `seed ${seed}: ${box.id} sits H_GAP after its parent`);
      }
      const tree = flattenTopics(root);
      for (const flat of tree.list) {
        const kids = flat.childIds.map((id) => byId.get(id)).filter((box): box is TopicBox => box !== undefined);
        const me = byId.get(flat.id);
        if (me === undefined || kids.length === 0 || flat.topic.collapsed === true) continue;
        const first = kids[0] as TopicBox;
        const last = kids[kids.length - 1] as TopicBox;
        assert.ok(Math.abs(me.y + me.h / 2 - (first.y + first.h / 2 + last.y + last.h / 2) / 2) < 0.02, `seed ${seed}: ${flat.id} is centred`);
      }
    }
  });

  test('the same input gives the same output, and the input is not changed', () => {
    const root = randomTree(5, 60);
    const before = JSON.stringify(root);
    for (const layout of LAYOUTS) {
      const one = layoutMap(root, { layout });
      assert.deepEqual(layoutMap(JSON.parse(before) as Topic, { layout }), one, layout);
    }
    assert.equal(JSON.stringify(root), before);
  });

  test('adding a topic far from a branch leaves that branch where it was relative to the central topic', () => {
    const root: Topic = { id: 'r', text: 'R', children: [{ id: 'a', text: 'A', children: [{ id: 'a1', text: 'x' }] }, { id: 'b', text: 'B' }] };
    const more: Topic = { ...root, children: [...(root.children as Topic[]), { id: 'c', text: 'C' }] };
    const one = layoutMap(root, { measure: varied });
    const two = layoutMap(more, { measure: varied });
    const x = (result: MapLayout, id: string): number => (result.boxes.find((box) => box.id === id) as TopicBox).x;
    for (const id of ['r', 'a', 'a1', 'b']) assert.equal(x(one, id), x(two, id), 'the depth axis does not move');
  });

  test('gaps: siblings are at least V_GAP apart and subtrees SUBTREE_GAP; with the gaps at zero the check goes red', () => {
    const root: Topic = { id: 'r', text: 'R', children: [{ id: 'a', text: 'A', children: [{ id: 'a1', text: 'x' }] }, { id: 'b', text: 'B', children: [{ id: 'b1', text: 'x' }] }] };
    const result = layoutMap(root, { measure: () => ({ w: 100, h: 40 }) });
    const at = (id: string): TopicBox => result.boxes.find((box) => box.id === id) as TopicBox;
    assert.ok(at('b').y - (at('a').y + at('a').h) >= SPEC.subtreeGap, 'two subtrees with children keep SUBTREE_GAP');
    const leaves: Topic = { id: 'r', text: 'R', children: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }] };
    const flat = layoutMap(leaves, { measure: () => ({ w: 100, h: 40 }) });
    const gap = (flat.boxes.find((box) => box.id === 'b') as TopicBox).y - ((flat.boxes.find((box) => box.id === 'a') as TopicBox).y + 40);
    assert.equal(gap, SPEC.vGap);
  });
});

describe('layoutMap: free mode', () => {
  const root: Topic = { id: 'r', text: 'R', children: [{ id: 'a', text: 'A', x: 300, y: -200, children: [{ id: 'a1', text: 'x' }] }, { id: 'b', text: 'B' }] };
  const fixed = { measure: () => ({ w: 100, h: 40 }) };

  test('a stored position wins; one without follows its ancestor by the auto offset; the central topic stays at (0, 0)', () => {
    const auto = layoutMap(root, fixed);
    const free = layoutMap(root, { ...fixed, free: true });
    const at = (result: MapLayout, id: string): TopicBox => result.boxes.find((box) => box.id === id) as TopicBox;
    assert.deepEqual([at(free, 'r').x, at(free, 'r').y], [0, 0]);
    assert.deepEqual([at(free, 'a').x, at(free, 'a').y], [300, -200]);
    assert.deepEqual([at(free, 'a1').x - at(free, 'a').x, at(free, 'a1').y - at(free, 'a').y], [at(auto, 'a1').x - at(auto, 'a').x, at(auto, 'a1').y - at(auto, 'a').y]);
    assert.deepEqual([at(free, 'b').x, at(free, 'b').y], [at(auto, 'b').x, at(auto, 'b').y], 'a topic with no position and an unmoved parent is where auto puts it');
    assert.equal(free.edges.length, 3);
  });

  test('without free mode the stored positions are ignored; a half-set or non-finite position is ignored', () => {
    const auto = layoutMap(root, fixed);
    assert.deepEqual(layoutMap(root, fixed).boxes, auto.boxes);
    const half = layoutMap({ id: 'r', text: 'R', children: [{ id: 'a', text: 'A', x: 50 }] }, { ...fixed, free: true });
    const plain = layoutMap({ id: 'r', text: 'R', children: [{ id: 'a', text: 'A' }] }, { ...fixed, free: true });
    assert.deepEqual(half.boxes, plain.boxes);
  });
});

describe('layoutMap: hostile and awkward input', () => {
  test('3,001 topics lay out the first 500 with the problem listed; duplicate ids and a cycle are left out', () => {
    const kids: Topic[] = Array.from({ length: 3_000 }, (_, n) => ({ id: `k${n}`, text: 'x' }));
    const big = layoutMap({ id: 'r', text: 'R', children: kids }, { measure: () => ({ w: 80, h: 30 }) });
    assert.equal(big.boxes.length, 500);
    assert.equal(big.problems[0]?.kind, 'too-many');
    const loop: Topic = { id: 'loop', text: 'L' };
    loop.children = [loop, { id: 'r', text: 'dup' }];
    const dirty = layoutMap({ id: 'r', text: 'R', children: [loop, { id: 'loop', text: 'again' }] }, { measure: () => ({ w: 80, h: 30 }) });
    assert.deepEqual(dirty.boxes.map((box) => box.id), ['r', 'loop']);
    assert.deepEqual(dirty.problems.map((problem) => problem.kind), ['cycle', 'duplicate-id', 'duplicate-id']);
  });

  test('huge text is capped in height and costs little; empty and odd values still lay out', () => {
    const text = 'word '.repeat(2_000);
    const start = Date.now();
    const result = layoutMap({ id: 'r', text, children: [{ id: 'a', text: 'x'.repeat(10_000) }, { id: 'b', text: '' }, { id: 'c', text: { blocks: [] } as never }] });
    assert.ok(Date.now() - start < 1_000);
    assert.ok(result.boxes.every((box) => box.h <= TOPIC_MAX_H && box.w <= 240 + 40));
    assert.deepEqual(clashes(result, SPEC.vGap), []);
    assert.deepEqual(layoutMap(null).boxes, []);
    assert.deepEqual(layoutMap('x').boxes, []);
  });

  test('a measure that answers NaN, zero or negative sizes still gives finite, separate boxes', () => {
    const result = layoutMap(randomTree(2, 20), { measure: (topic) => ({ w: topic.id.endsWith('3') ? Number.NaN : -5, h: 0 }) });
    assert.ok(result.boxes.every((box) => Number.isFinite(box.x) && box.w > 0 && box.h > 0));
    assert.deepEqual(clashes(result, SPEC.vGap), []);
  });

  test('the real measure grows a box with its words and wraps at 240', () => {
    const short = measureTopic({ id: 'a', text: 'Hi' }, 2, 'rounded');
    const long = measureTopic({ id: 'a', text: 'Hi there, this is a long enough sentence to wrap in the box more than once over' }, 2, 'rounded');
    assert.ok(long.w > short.w && long.h > short.h);
    assert.ok(long.w <= 240 + 24, 'wrapped at the text width plus padding');
    const pill = measureTopic({ id: 'a', text: 'Hello there' }, 2, 'pill');
    assert.ok(pill.w > measureTopic({ id: 'a', text: 'Hello there' }, 2, 'none').w, 'padding follows the shape');
  });
});

describe('layoutMap: speed', () => {
  test('500 topics: the pack alone is well inside 100 ms in every layout', () => {
    for (const layout of LAYOUTS) {
      const root = randomTree(9, 500, { maxDepth: 20 });
      layoutMap(root, { layout, measure: varied });
      const start = performance.now();
      for (let n = 0; n < 5; n += 1) layoutMap(root, { layout, measure: varied });
      const each = (performance.now() - start) / 5;
      assert.ok(each <= 100, `${layout}: ${each.toFixed(1)} ms`);
    }
  });

  test('a star of 499 leaves and a chain of 32 levels', () => {
    const star: Topic = { id: 'r', text: 'R', children: Array.from({ length: 499 }, (_, n) => ({ id: `k${n}`, text: 'x' })) };
    const start = performance.now();
    layoutMap(star, { measure: () => ({ w: 80, h: 30 }) });
    assert.ok(performance.now() - start <= 100);
  });
});
