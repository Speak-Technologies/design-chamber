// Hidden items and layer names (documentation/specs/borrowed-features.md section 2): which items a page hides, and that the
// drawing, Present, the check and the file agree on it.
// Mutations that must turn it red: hide a hidden section itself; keep a connector to a hidden item; let a loop of holders
// hide the one that says so; route a line round a hidden item; make a wrong value fatal.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { boardFindings, boardModel, planPagesOf } from '../../../src/shared/board/check-rules.ts';
import { applyOps } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import { SECTION_TITLE_BAND } from '../../../src/shared/board/placement.ts';
import { boardPresentSequence } from '../../../src/shared/board/present.ts';
import { createRouter } from '../../../src/shared/board/route.ts';
import { buildScene, frameOf, type Scene, type ScenePrim } from '../../../src/shared/board/scene/build.ts';
import type { BoardItem, BoardPage } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { heldCounts, hiddenIds, revealIds, visibleItems } from '../../../src/shared/board/visible.ts';
import { BOARD_TITLE_MAX } from '../../../src/shared/limits.ts';
import { LOOKS } from './check-rules-fixtures.ts';
import { board, int, page, parsed, rng } from './helpers.ts';
import { TEST_LOOK } from './scene-fixtures.ts';

const sticky = (id: string, x: number, more: Record<string, unknown> = {}): Record<string, unknown> => ({ id, type: 'sticky', x, y: 100, w: 100, h: 100, text: `words of ${id}`, ...more });
const line = (id: string, from: string, to: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({ id, type: 'connector', from: { item: from }, to: { item: to }, ...more });
const sec = (id: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({ id, type: 'section', title: `Title ${id}`, x: 0, y: 0, w: 600, h: 400, ...more });
const hiddenIn = (items: Record<string, unknown>[]): string[] => [...hiddenIds(page('p1', items))].sort();
const sceneOf = (items: Record<string, unknown>[]): Scene => {
  const one = page('p1', items);
  return buildScene(board([one]), 'p1', null, TEST_LOOK, { route: createRouter(one) });
};
const wordsOf = (prims: readonly ScenePrim[]): string[] => prims.flatMap((prim) => (prim.kind === 'group-clip' ? wordsOf(prim.prims) : prim.kind === 'text' ? [prim.layout.lines.map((l) => l.spans.map((s) => s.text).join('')).join(' ')] : []));

describe('hiddenIds', () => {
  test('an item, what a group or a section holds at any depth, and the lines to them; a hidden section stays', () => {
    assert.deepEqual(hiddenIn([sticky('a', 0), sticky('b', 200)]), []);
    assert.deepEqual(hiddenIn([sticky('a', 0, { hidden: true }), sticky('b', 200), sticky('c', 400), line('ab', 'a', 'b'), line('bc', 'b', 'c')]), ['a', 'ab']);
    assert.deepEqual(hiddenIn([{ id: 'g', type: 'group', hidden: true }, { id: 'g2', type: 'group', in: 'g' }, sticky('a', 0, { in: 'g2' }), sticky('b', 200)]), ['a', 'g', 'g2']);
    assert.deepEqual(hiddenIn([sec('s', { hidden: true }), sec('in', { in: 's' }), sticky('a', 0, { in: 'in' }), sticky('b', 900), line('sb', 's', 'b'), line('ab', 'a', 'b')]), ['a', 'ab', 'in']);
    assert.deepEqual(hiddenIn([{ id: 'g', type: 'group', hidden: true }, sec('s', { in: 'g', hidden: true }), sticky('a', 0, { in: 's' })]), ['a', 'g', 's']);
  });

  test('a mind map takes its topics and the lines that end on one with it', () => {
    const map = { id: 'm', type: 'mindmap', x: 0, y: 0, hidden: true, root: { id: 't0', text: 'Root', children: [{ id: 't1', text: 'Topic' }] } };
    assert.deepEqual(hiddenIn([map, sticky('a', 900), line('l', 't1', 'a')]), ['l', 'm', 't0', 't1']);
  });

  test('only true hides; a holder that is no section or group holds nothing; odd entries are no throw', () => {
    assert.deepEqual(hiddenIn([sticky('a', 0, { hidden: 'true' }), sticky('b', 0, { hidden: 1 }), sticky('c', 0, { hidden: false })]), []);
    assert.deepEqual(hiddenIn([sticky('a', 0, { hidden: true }), sticky('b', 0, { in: 'a' }), sticky('c', 0, { in: 'gone' })]), ['a']);
    assert.deepEqual([...hiddenIds({ id: 'p', title: '', items: [null, 3, { id: 4 }, { id: 'x', type: 'sticky', hidden: true }] } as unknown as BoardPage)], ['x']);
    assert.deepEqual([...hiddenIds({ id: 'p', title: '' } as unknown as BoardPage)], []);
  });

  test('a loop of holders ends: each one is inside the others, never inside itself', () => {
    const loop = (more: Record<string, Record<string, unknown>>): string[] => hiddenIn([...['a', 'b', 'c'].map((id, n) => ({ id, type: 'section', in: ['b', 'c', 'a'][n], ...more[id] })), sticky('x', 0, { in: 'b' })]);
    assert.deepEqual(loop({}), []);
    assert.deepEqual(loop({ a: { hidden: true } }), ['b', 'c', 'x']);
    assert.deepEqual(loop({ a: { hidden: true }, b: { hidden: true } }), ['a', 'b', 'c', 'x']);
    assert.deepEqual(hiddenIn([{ id: 'a', type: 'section', in: 'a', hidden: true }]), []);
  });

  test('the same answer as walking up from every item, on 300 random boards', () => {
    const random = rng(7);
    for (let n = 0; n < 300; n += 1) {
      const count = int(random, 1, 14);
      const items = Array.from({ length: count }, (_, at): Record<string, unknown> => ({ id: `i${at}`, type: ['sticky', 'section', 'group', 'section'][int(random, 0, 3)], ...(random() < 0.7 ? { in: `i${int(random, 0, count)}` } : {}), ...(random() < 0.25 ? { hidden: true } : {}) }));
      const byId = new Map(items.map((item) => [item.id, item]));
      const slow = items.filter((item) => {
        if (item.hidden === true && item.type !== 'section') return true;
        const seen = new Set([item.id]);
        for (let at = byId.get(item.in); at !== undefined && at.type !== 'sticky' && !seen.has(at.id); at = byId.get(at.in)) {
          if (at.hidden === true) return true;
          seen.add(at.id);
        }
        return false;
      });
      assert.deepEqual(hiddenIn(items), slow.map((item) => String(item.id)).sort(), JSON.stringify(items));
    }
  });

  test('worked out once per page, and quick on a chain and a loop of 20,000', () => {
    const one = page('p1', [sticky('a', 0, { hidden: true }), sticky('b', 0)]);
    assert.equal(hiddenIds(one), hiddenIds(one));
    assert.deepEqual(visibleItems(one).map((item) => item.id), ['b']);
    const plain = page('p1', [sticky('a', 0)]);
    assert.equal(visibleItems(plain), plain.items);
    for (const last of [undefined, 'g0']) {
      const items = Array.from({ length: 20_000 }, (_, n) => ({ id: `g${n}`, type: 'group', ...(n < 19_999 ? { in: `g${n + 1}` } : last === undefined ? {} : { in: last }), ...(n === 19_999 ? { hidden: true } : {}) }));
      const started = performance.now();
      assert.equal(hiddenIn(items).length, 20_000);
      assert.ok(performance.now() - started < 1_000);
    }
  });

  test('heldCounts: at any depth, groups left out, a loop ends', () => {
    const items = page('p1', [sec('s'), { id: 'g', type: 'group', in: 's' }, sticky('a', 0, { in: 'g' }), sticky('b', 0, { in: 'g' }), sticky('c', 0, { in: 's' })]).items;
    assert.deepEqual([...heldCounts(items)].sort(), [['g', 2], ['s', 3]]);
    assert.deepEqual([...heldCounts([{ id: 'a', type: 'section', in: 'b' }, { id: 'b', type: 'section', in: 'a' }] as BoardItem[])].sort(), [['a', 1], ['b', 1]]);
  });
});

describe('the drawing', () => {
  test('hidden items have no node, no words and no room in the bounds, and lines go straight where they were', () => {
    const between = [sticky('a', 0), sticky('mid', 300, { hidden: true, y: 90, h: 120 }), sticky('b', 600), line('ab', 'a', 'b', { route: 'elbow' })];
    const scene = sceneOf([...between, sticky('far', 9_000, { hidden: true }), line('af', 'a', 'far')]);
    assert.deepEqual(scene.items.map((node) => node.id), ['a', 'b', 'ab']);
    assert.ok((scene.bounds?.w ?? 0) < 800);
    assert.doesNotMatch(JSON.stringify(scene), /words of (?:mid|far)/);
    const without = sceneOf(between.filter((item) => item.id !== 'mid'));
    assert.deepEqual(scene.items.at(-1)?.prims, without.items.at(-1)?.prims, 'the line does not go round what is not there');
  });

  test('a hidden section is its title and its count in a strip where its top was, and its lines end on the strip', () => {
    const items = [sec('s', { hidden: true }), sticky('a', 20, { in: 's' }), sticky('b', 200, { in: 's' }), sticky('out', 900), line('l', 's', 'out')];
    const scene = sceneOf(items);
    assert.deepEqual(scene.items.map((node) => node.id), ['s', 'out', 'l']);
    const strip = scene.items[0];
    assert.deepEqual(strip?.box, { x: 0, y: 0, w: 600, h: SECTION_TITLE_BAND });
    assert.deepEqual(wordsOf(strip?.prims ?? []), ['Title s', '2 items']);
    assert.deepEqual(wordsOf(sceneOf([sec('s', { hidden: true }), sticky('a', 0, { in: 's' })]).items[0]?.prims ?? []), ['Title s', '1 item']);
    assert.ok((scene.items[2]?.tips?.[0].y ?? 999) <= SECTION_TITLE_BAND);
    // The stored box is kept for when it is shown again.
    assert.deepEqual(frameOf(items[0] as BoardItem), { x: 0, y: 0, w: 600, h: 400 });
    assert.deepEqual(wordsOf(sceneOf([sec('s')]).items[0]?.prims ?? []), ['Title s']);
  });

  test('a turned hidden section keeps its strip on its own top edge', () => {
    const strip = sceneOf([sec('s', { hidden: true, rotation: 90, x: 0, y: 0, w: 600, h: 400 })]).items[0];
    // Turned a quarter clockwise, the top edge is the right one: x 500, y from -100 to 500.
    const bounds = strip === undefined ? null : { right: strip.box.x + strip.box.w / 2 + SECTION_TITLE_BAND / 2, middle: strip.box.y + strip.box.h / 2 };
    assert.deepEqual(bounds, { right: 500, middle: 200 });
  });

  test('a narrow strip never puts the count over the title', () => {
    for (const w of [20, 60, 110, 160]) {
      const node = sceneOf([sec('s', { hidden: true, w, title: 'A long title that never fits' }), sticky('a', 0, { in: 's' })]).items[0];
      const boxes = (node?.prims ?? []).flatMap((prim) => (prim.kind === 'group-clip' ? [{ x: prim.x, w: prim.w }] : prim.kind === 'text' ? [{ x: prim.x, w: prim.layout.width }] : []));
      for (const box of boxes) assert.ok(box.x >= 0 && box.x + box.w <= w + 0.01, `${w}: ${JSON.stringify(boxes)}`);
      if (boxes.length === 2) assert.ok((boxes[0]?.x ?? 0) + (boxes[0]?.w ?? 0) <= (boxes[1]?.x ?? 0) + 0.01, `${w}: ${JSON.stringify(boxes)}`);
    }
  });
});

test('Present: hidden sections are no step, a section with its contents hidden is its strip, and with none left the page is', () => {
  const steps = (items: Record<string, unknown>[], extra: Record<string, unknown> = {}) => boardPresentSequence(board([page('p1', items, extra)]), 'p1').map((step) => [step.section, step.box?.h ?? null]);
  const group = { id: 'g', type: 'group', hidden: true };
  assert.deepEqual(steps([group, sec('a'), sec('b', { in: 'g', x: 700 }), sec('c', { hidden: true, x: 1_400 }), sec('d', { in: 'c', x: 1_420 })], { present: ['b', 'd', 'a'] }), [['a', 400], ['c', SECTION_TITLE_BAND]]);
  assert.deepEqual(steps([group, sec('b', { in: 'g' })]), [[null, null]]);
});

test('the check reports nothing about hidden items, and plans no picture of them', () => {
  const items = [
    sec('s', { hidden: true }),
    sticky('a', 20, { in: 's' }),
    sticky('on', 20, { in: 's' }),
    sticky('out', 5_000, { in: 's' }),
    sticky('lone', 60_000, { hidden: true }),
    sticky('ok', 900),
    line('l', 'ok', 'lone'),
    { id: 'g', type: 'group', hidden: true },
    sec('empty', { in: 'g', x: 2_000 }),
  ];
  const model = boardModel(parsed(board([page('p1', items)])), LOOKS.light);
  assert.deepEqual(boardFindings(model, LOOKS, () => undefined).map((finding) => [finding.code, finding.board?.ids]), []);
  const plan = planPagesOf(model)[0];
  assert.deepEqual([plan?.itemCount, plan?.sections.map((one) => one.id), plan?.loose.map((one) => one.id)], [2, ['s'], ['ok']]);
});

describe('the file', () => {
  test('hidden and layerName round-trip on every kind of item, in one order, before lock', () => {
    const items = [
      { layerName: 'Hero', lock: true, hidden: true, future: 1, ...sticky('a', 0) },
      { layerName: 'Odd', hidden: false, id: 'u', type: 'from-later' },
      { hidden: true, ...sec('s'), lock: true },
    ];
    const written = serializeBoard(parsed(board([page('p1', items)])));
    assert.match(written, /"text":"words of a","hidden":true,"layerName":"Hero","lock":true,"future":1\}/);
    assert.match(written, /"hidden":false,"layerName":"Odd"\}/);
    assert.match(written, /"title":"Title s","hidden":true,"lock":true\}/);
    assert.equal(serializeBoard(parsed(written)), written);
  });

  test('a value that is no yes or no, or no name, is a warning: the board opens, the item shows and the value is kept', () => {
    const items = [sticky('a', 0, { hidden: 'yes' }), sec('s', { hidden: 1, y: 900 }), sticky('b', 200, { layerName: 5 }), sticky('c', 400, { layerName: 'x'.repeat(BOARD_TITLE_MAX + 1) }), sticky('d', 600, { layerName: 'a\u202eb' }), sticky('ok', 800, { hidden: false, layerName: 'x'.repeat(BOARD_TITLE_MAX) })];
    const result = parseBoard(JSON.stringify(board([page('p1', items)])));
    assert.ok(result.ok);
    assert.deepEqual(result.problems.map((problem) => [problem.id, problem.code, problem.fatal]), [
      ['a', 'board-unknown-value', false],
      ['s', 'board-unknown-value', false],
      ['b', 'board-unknown-value', false],
      ['c', 'board-unknown-value', false],
      ['d', 'board-controls', false],
    ]);
    assert.equal(hiddenIds(result.board.pages[0] as BoardPage).size, 0);
    assert.equal(parsed(serializeBoard(result.board)).pages[0]?.items[0]?.hidden, 'yes');
  });

  test('an op hides an item and names it, and one that takes the keys away shows it again', () => {
    const start = parsed(board([page('p1', [sticky('a', 0)])]));
    const hidden = applyOps(start, [{ op: 'set', id: 'a', props: { hidden: true, layerName: 'Hero' } }]).board;
    assert.deepEqual([...hiddenIds(hidden.pages[0] as BoardPage)], ['a']);
    assert.equal(hidden.pages[0]?.items[0]?.layerName, 'Hero');
    assert.equal(serializeBoard(applyOps(hidden, [{ op: 'set', id: 'a', props: { hidden: null, layerName: null } }]).board), serializeBoard(start));
  });
});

describe('what to show before a jump', () => {
  const at = (items: unknown[]) => ({ id: 'p', title: 'P', items }) as never;

  test('every hidden holder and the item itself, outermost first; a hidden section itself is already on view', () => {
    const page = at([{ id: 's', type: 'section', hidden: true }, { id: 'g', type: 'group', in: 's', hidden: true }, { id: 'a', type: 'sticky', in: 'g', hidden: true }, { id: 'b', type: 'sticky' }]);
    assert.deepEqual(revealIds(page, 'a'), ['s', 'g', 'a']);
    assert.deepEqual(revealIds(page, 's'), []);
    assert.deepEqual(revealIds(page, 'b'), []);
    assert.deepEqual(revealIds(page, 'gone'), []);
  });

  test('a line needs what it is attached to, on a topic too; loops end', () => {
    const page = at([
      { id: 'a', type: 'sticky', hidden: true },
      { id: 'm', type: 'mindmap', hidden: true, root: { id: 't1', text: 'r', children: [] } },
      { id: 'l', type: 'connector', from: { item: 'a' }, to: { item: 't1' } },
      { id: 'x', type: 'connector', from: { item: 'y' }, to: { item: 'y' } },
      { id: 'y', type: 'connector', from: { item: 'x' }, to: { item: 'x' } },
    ]);
    assert.deepEqual(revealIds(page, 'l'), ['a', 'm']);
    assert.deepEqual(revealIds(page, 'x'), []);
  });
});
