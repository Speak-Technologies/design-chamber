// drawings.json, the canvas's own drawings (documentation/specs/rail-parity-and-canvas-tools.md, Part T): an empty
// file, the page of a wall, its bounds, and which changes a save may make.
// Mutations that must turn it red: allow a sticky; allow a page for a wall that is not there; drop the world limit on
// a line's free end; allow `topic-add`; return bounds from the stored boxes only.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseBoard, parseOps } from '../../src/shared/board/parse.ts';
import type { BoardFile, BoardOp } from '../../src/shared/board/schema.ts';
import { serializeBoard } from '../../src/shared/board/serialize.ts';
import { checkDrawingOps, createDrawingsHeld, DRAWING_PLACE_MESSAGE, DRAWING_TYPE_MESSAGE, DRAWING_TYPES, DRAWING_WALL_MESSAGE, DRAWINGS_FILE, drawingsBounds, drawingsForWall, emptyDrawings } from '../../src/shared/drawings.ts';
import { LAYOUT_ID_PATTERN } from '../../src/shared/layout-json.ts';
import { BOARD_ID_PATTERN, WORLD_HALF } from '../../src/shared/limits.ts';

const WALLS = ['main', 'flows'];
const add = (type: string, extra: Record<string, unknown> = {}, page = 'main'): BoardOp => ({ op: 'add', page, item: { id: 'd_1', type, x: 0, y: 0, w: 100, h: 60, ...extra } as never });
const ok = (op: BoardOp, walls: readonly string[] = WALLS): void => assert.deepEqual(checkDrawingOps([op], walls), { ok: true }, JSON.stringify(op));
const refused = (op: BoardOp, message: string, walls: readonly string[] = WALLS): void => assert.deepEqual(checkDrawingOps([op], walls), { ok: false, message }, JSON.stringify(op));

test('an empty drawings file is a board the parser reads, with the default wall and nothing on it', () => {
  assert.equal(DRAWINGS_FILE, 'drawings.json');
  const parsed = parseBoard(serializeBoard(emptyDrawings()));
  assert.ok(parsed.ok);
  assert.equal(parsed.problems.length, 0);
  assert.deepEqual(parsed.board.pages, [{ id: 'main', title: 'Main', items: [] }]);
  const mine = emptyDrawings();
  mine.pages.length = 0;
  assert.equal(emptyDrawings().pages.length, 1, 'each call answers its own object');
});

test('every wall id is a board page id', () => {
  for (const id of ['main', 'a', `a${'b'.repeat(40)}`, 'flow-2']) {
    assert.match(id, LAYOUT_ID_PATTERN);
    assert.match(id, BOARD_ID_PATTERN);
  }
});

test('drawingsForWall answers the page whose id is the wall, else null', () => {
  const file = emptyDrawings();
  assert.equal(drawingsForWall(file, 'main'), file.pages[0]);
  assert.equal(drawingsForWall(file, 'flows'), null);
  assert.equal(drawingsForWall(file, 'constructor'), null);
});

test('drawingsBounds holds everything drawn, a turned shape and a line between two drawings included; null for nothing', () => {
  const page = (items: unknown[]): BoardFile['pages'][number] => {
    const parsed = parseBoard(JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'main', title: 'Main', items }] }));
    assert.ok(parsed.ok);
    return parsed.board.pages[0] as BoardFile['pages'][number];
  };
  assert.equal(drawingsBounds(page([])), null);
  const flat = drawingsBounds(page([{ id: 'a', type: 'shape', shape: 'rect', x: 100, y: 100, w: 200, h: 20 }]));
  assert.ok(flat !== null && flat.x <= 100 && flat.y <= 100 && flat.x + flat.w >= 300 && flat.y + flat.h >= 120);
  assert.ok(flat.h < 60);
  const turned = drawingsBounds(page([{ id: 'a', type: 'shape', shape: 'rect', x: 100, y: 100, w: 200, h: 20, rotation: 90 }]));
  assert.ok(turned !== null && turned.h >= 200, 'a turned shape is as tall as it is drawn');
  const line = drawingsBounds(page([{ id: 'k', type: 'connector', from: { x: -500, y: 0 }, to: { x: 700, y: 40 } }]));
  assert.ok(line !== null && line.x <= -500 && line.x + line.w >= 700, 'a line has no box of its own and is still held');
});

test('the six drawing types can be added to a wall; every other type is refused', () => {
  assert.deepEqual([...DRAWING_TYPES], ['text', 'shape', 'table', 'stroke', 'connector', 'group']);
  for (const type of DRAWING_TYPES) ok(add(type));
  for (const type of ['sticky', 'section', 'image', 'video', 'embed', 'mindmap', 'sticker', 'emoji', 'widget', 'hologram', 'constructor', '']) refused(add(type), DRAWING_TYPE_MESSAGE);
  refused({ op: 'add', page: 'main', item: { id: 'x' } } as never, DRAWING_TYPE_MESSAGE);
});

test('a page is a wall: an add, a move and a new page need one the canvas has', () => {
  ok(add('text', {}, 'flows'));
  refused(add('text', {}, 'gone'), DRAWING_WALL_MESSAGE);
  ok({ op: 'move-to-page', id: 'd_1', page: 'flows' });
  refused({ op: 'move-to-page', id: 'd_1', page: 'gone' }, DRAWING_WALL_MESSAGE);
  ok({ op: 'page-add', page: { id: 'flows', title: 'Flows', parent: null }, index: 1 });
  refused({ op: 'page-add', page: { id: 'gone', title: 'Gone', parent: null }, index: 1 }, DRAWING_WALL_MESSAGE);
  refused({ op: 'page-add', page: { id: 'flows', title: 'Flows', parent: 'main' }, index: 1 }, DRAWING_WALL_MESSAGE);
  refused(add('text'), DRAWING_WALL_MESSAGE, []);
});

test('changes to what is there are allowed; mind map topics, page nesting and whole-file keys are not', () => {
  const fine: BoardOp[] = [
    { op: 'set', id: 'd_1', props: { text: 'Hi', x: 5 } },
    { op: 'remove', id: 'd_1' },
    { op: 'z', id: 'd_1', index: 0 },
    { op: 'cells', id: 'd_1', cells: [{ r: 0, c: 0, value: 'a' }] },
    { op: 'rows', id: 'd_1', at: 0, insert: 1, remove: 0 },
    { op: 'cols', id: 'd_1', at: 0, insert: 0, remove: 1 },
    { op: 'page-set', id: 'main', props: { title: 'Home' } },
    { op: 'page-remove', id: 'flows' },
    { op: 'page-move', id: 'flows', parent: null, index: 0 },
  ];
  // Every op here has the shape a patch may carry, so this test speaks about ops that can really arrive.
  assert.ok(parseOps(fine).ok);
  assert.deepEqual(checkDrawingOps(fine, WALLS), { ok: true });
  const not: BoardOp[] = [
    { op: 'topic-add', map: 'm', parent: 'r', index: 0, topic: { id: 't', text: 'x' } },
    { op: 'topic-set', map: 'm', id: 't', props: { text: 'x' } },
    { op: 'topic-remove', map: 'm', id: 't' },
    { op: 'topic-move', map: 'm', id: 't', parent: 'r', index: 0 },
    { op: 'board-set', props: { title: 'x' } },
    { op: 'page-move', id: 'flows', parent: 'main', index: 0 },
  ];
  for (const op of not) assert.equal(checkDrawingOps([op], WALLS).ok, false, op.op);
  assert.equal(checkDrawingOps([{ op: 'explode' } as never], WALLS).ok, false, 'an op nobody knows');
  // One bad op refuses the whole list, wherever it stands.
  assert.equal(checkDrawingOps([...fine, ...not.slice(0, 1)], WALLS).ok, false);
});

test('a drawing stays on the wall: positions and the free ends of a line are within the world', () => {
  ok(add('text', { x: WORLD_HALF, y: -WORLD_HALF }));
  refused(add('text', { x: WORLD_HALF + 1 }), DRAWING_PLACE_MESSAGE);
  refused(add('text', { y: -WORLD_HALF - 1 }), DRAWING_PLACE_MESSAGE);
  refused({ op: 'set', id: 'd_1', props: { x: 2 * WORLD_HALF } }, DRAWING_PLACE_MESSAGE);
  ok({ op: 'set', id: 'd_1', props: { from: { item: 'd_2' }, to: { x: 5, y: 5 } } });
  refused({ op: 'set', id: 'd_1', props: { to: { x: 0, y: WORLD_HALF * 1.5 } } }, DRAWING_PLACE_MESSAGE);
  refused(add('connector', { from: { x: -WORLD_HALF * 3, y: 0 }, to: { item: 'd_2' } }), DRAWING_PLACE_MESSAGE);
});

test('what the file held may be put back, by id, type and exact place, and nothing else', () => {
  const held = createDrawingsHeld();
  const file = (...items: unknown[]): BoardFile => ({ ...emptyDrawings(), pages: [{ id: 'main', title: 'Main', items: items as never }] });
  held.note(file({ id: 's', type: 'sticky', x: 0, y: 0 }, { id: 'far', type: 'text', x: 150_000, y: 0 }, { id: 'c', type: 'connector', from: { x: 0, y: -200_000 }, to: { item: 'far' } }));
  held.note(file({ id: 'far', type: 'text', x: 0, y: 160_000 }));
  const judged = (op: unknown) => checkDrawingOps([op as BoardOp], WALLS, held).ok;
  const add = (id: string, type: string, extra: Record<string, unknown> = {}) => ({ op: 'add', page: 'main', item: { id, type, x: 0, y: 0, ...extra } });
  const set = (id: string, props: Record<string, unknown>) => ({ op: 'set', id, props });
  for (const yes of [add('s', 'sticky'), add('s', 'sticky', { x: 5 }), set('far', { x: 150_000 }), set('far', { y: 160_000 }), add('far', 'text', { x: 150_000 }), set('c', { from: { x: 0, y: -200_000 } })]) assert.equal(judged(yes), true, JSON.stringify(yes));
  for (const no of [add('s2', 'sticky'), add('s', 'image'), add('far', 'sticky'), add('s', 'sticky', { x: 150_000 }), set('far', { x: 150_001 }), set('far', { y: 150_000 }), set('d', { x: 150_000 }), set('c', { to: { x: 0, y: -200_000 } }), { op: 'add', page: 'gone', item: { id: 's', type: 'sticky' } }]) assert.equal(judged(no), false, JSON.stringify(no));
  // It never grows without end: the items seen longest ago are forgotten first.
  held.note(file(...Array.from({ length: 5_000 }, (_, n) => ({ id: `n_${n}`, type: 'sticky' }))));
  assert.equal(judged(add('s', 'sticky')), false);
  assert.equal(judged(add('n_0', 'sticky')), true);
});
