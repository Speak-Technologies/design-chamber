// The view models behind Draw, Eraser, the shape menu, stickers and curved connectors (WP-W3 UI). Pure: no DOM.

import assert from 'node:assert/strict';
import { INK_RAW_POINTS_MAX } from '../../../../src/shared/board/ink/points.ts';
import { describe, test } from 'node:test';

import { BRUSHES } from '../../../../src/shared/board/ink/brushes.ts';
import { drawStroke } from '../../../../src/shared/board/ink/ops.ts';
import { applyOps, invertOps } from '../../../../src/shared/board/ops.ts';
import type { BoardFile, BoardItem, BoardOp, BoardPage } from '../../../../src/shared/board/schema.ts';
import { SHAPE_MENU } from '../../../../src/shared/board/scene/shapes.ts';
import { PEN_PALM_MS, downRoute } from '../../../../src/ui/model/board/gesture.ts';
import {
  colourChoices,
  createCollector,
  DEFAULT_DRAW,
  isTap,
  LOCKED_SECTION_SENTENCE,
  liveWidthPx,
  MIN_POINT_PX,
  penErases,
  settleMs,
  strokeOwner,
  strokeStyleOf,
  tapPoints,
  withDraw,
} from '../../../../src/ui/model/board/draw-model.ts';
import { createEraseSession, eraserRadius, strokesAt } from '../../../../src/ui/model/board/erase-model.ts';
import { groupedTiles, groupStarts, keepsSquare, kindOf, moveTile, rowsFor, swapOps, tileRows } from '../../../../src/ui/model/board/shapes-menu-model.ts';
import { newStickerOps, stickerClickBox, stickerDragBox, stickerTiles } from '../../../../src/ui/model/board/sticker-model.ts';
import { findConnectTarget } from '../../../../src/ui/model/board/tools/connect.ts';
import type { ToolItem } from '../../../../src/ui/model/board/tools/create.ts';
import { toolKeyAction, toolKeyTable, type ToolKeyInput } from '../../../../src/ui/model/board/tools/tool-keys.ts';
import { optionKinds, shownRoute, sharedShape } from '../../../../src/ui/whiteboard/chrome/tool-options.ts';
import { itemLabel, labelContext } from '../../../../src/ui/whiteboard/a11y-model.ts';
import { TOOLS } from '../../../../src/ui/whiteboard/chrome/toolbar-model.ts';

const key = (over: Partial<ToolKeyInput>): ToolKeyInput => ({ key: '', code: '', shift: false, ctrl: false, meta: false, alt: false, typing: false, composing: false, repeat: false, ...over });
const tool = (id: string, type: string, x: number, y: number, w: number, h: number, z = 0, extra: Partial<ToolItem> = {}): ToolItem => ({ id, type, frame: { x, y, w, h, rotation: 0 }, z, locked: false, parent: null, ...extra });
const page = (items: BoardItem[]): BoardPage => ({ id: 'p1', title: 'Page 1', items });
const file = (p: BoardPage): BoardFile => ({ schema: 'design-chamber/board@1', pages: [p] });
const run = (p: BoardPage, ops: readonly BoardOp[]): BoardPage => {
  const result = applyOps(file(p), ops);
  assert.deepEqual(result.skipped, [], 'every operation applies');
  return result.board.pages[0] as BoardPage;
};
const line = (id: string, y: number): BoardItem => {
  const made = drawStroke('p1', [0, y, 0.5, 100, y, 0.5, 200, y, 0.5], { brush: 'pen', color: 'ink', width: 4 }, () => false, {});
  assert.ok(made);
  const add = made.ops[0];
  assert.equal(add?.op, 'add');
  return { ...(add as Extract<BoardOp, { op: 'add' }>).item, id } as BoardItem;
};

describe('Draw: what a stroke takes', () => {
  test('a new board draws medium ink pen; the highlighter starts yellow, the others stay on the ink palette', () => {
    assert.deepEqual(strokeStyleOf(DEFAULT_DRAW), { brush: 'pen', color: 'ink', width: BRUSHES.pen.widths.medium });
    const hi = withDraw(DEFAULT_DRAW, { brush: 'highlighter' });
    assert.equal(strokeStyleOf(hi).color, 'yellow');
    assert.ok(colourChoices('highlighter').includes('yellow'));
    assert.ok(!colourChoices('pen').includes('yellow'));
  });

  test('width is one of three names, never a raw number; a colour the brush does not offer is ignored', () => {
    assert.equal(withDraw(DEFAULT_DRAW, { width: '13' }).width, 'medium');
    assert.equal(withDraw(DEFAULT_DRAW, { width: 'thick' }).width, 'thick');
    assert.equal(withDraw(DEFAULT_DRAW, { color: 'yellow' }).ink, 'ink', 'yellow is not an ink');
    assert.equal(withDraw(DEFAULT_DRAW, { brush: 'spray' }).brush, 'pen');
    assert.equal(withDraw(withDraw(DEFAULT_DRAW, { brush: 'highlighter' }), { color: 'pink' }).highlight, 'pink');
  });

  test('the highlighter has its own opacity and flat ends', () => {
    assert.ok(BRUSHES.highlighter.opacity < 1);
    assert.equal(BRUSHES.highlighter.cap, 'butt');
  });
});

describe('Draw: collecting points', () => {
  test('a mouse never reports pressure: every point is 0.5 whatever the event said', () => {
    const c = createCollector({ pen: false, step: 0 });
    c.add(0, 0, 0.9);
    c.add(5, 5, 0.1);
    assert.deepEqual(c.flat(), [0, 0, 0.5, 5, 5, 0.5]);
    assert.equal(c.pressure(), false);
  });

  test('the collector says it is full at the raw point cap, and the draw tool ends the line there', () => {
    const c = createCollector({ pen: false, step: 0 });
    for (let i = 0; i < INK_RAW_POINTS_MAX - 1; i += 1) c.add(i, 0, 0.5);
    assert.equal(c.full(), false);
    c.add(INK_RAW_POINTS_MAX, 0, 0.5);
    assert.equal(c.full(), true);
    c.add(INK_RAW_POINTS_MAX + 10, 0, 0.5);
    assert.equal(c.count(), INK_RAW_POINTS_MAX);
  });

  test('a pen with real pressure keeps it; a pen stuck at 0.5 or 0 does not count as pressure', () => {
    const real = createCollector({ pen: true, step: 0 });
    real.add(0, 0, 0.2);
    real.add(10, 0, 0.8);
    assert.equal(real.pressure(), true);
    assert.deepEqual(real.flat(), [0, 0, 0.2, 10, 0, 0.8]);
    const flat = createCollector({ pen: true, step: 0 });
    flat.add(0, 0, 0.5);
    flat.add(10, 0, 0.5);
    flat.add(20, 0, 0);
    assert.equal(flat.pressure(), false);
    assert.deepEqual(flat.flat().filter((_, i) => i % 3 === 2), [0.5, 0.5, 0.5]);
  });

  test('pressure floor: a light touch never draws thinner than the brush floor, and never under one pixel', () => {
    for (const brush of Object.values(BRUSHES)) {
      const nominal = brush.widths.thin;
      const w0 = liveWidthPx(brush, nominal, 0, 1);
      assert.ok(w0 >= Math.max(1, nominal * brush.floor - 1e-9), `${brush.id} at no pressure: ${w0}`);
    }
    assert.equal(liveWidthPx(BRUSHES.pen, 2, 0, 0.01), 1, 'zoomed far out the line stays one pixel');
    assert.ok(liveWidthPx(BRUSHES.pen, 4, 1, 1) > liveWidthPx(BRUSHES.pen, 4, 0.5, 1), 'more pressure, wider line');
  });

  test('points closer than a pixel are folded into the last one so the list stays short', () => {
    const c = createCollector({ pen: false, step: MIN_POINT_PX });
    c.add(0, 0, 0.5);
    for (let i = 1; i <= 100; i += 1) c.add(i * 0.001, 0, 0.5);
    assert.ok(c.count() <= 3, `${c.count()} points`);
  });

  test('a non-finite point is dropped, not stored', () => {
    const c = createCollector({ pen: false, step: 0 });
    c.add(Number.NaN, 0, 0.5);
    c.add(1, Number.POSITIVE_INFINITY, 0.5);
    assert.equal(c.count(), 0);
  });

  test('a tap makes a dot: a round brush as one point, a flat one as a short dash as wide as its line', () => {
    assert.equal(isTap(1, 4), true);
    assert.equal(isTap(40, 4), false);
    assert.equal(isTap(0, 1), true);
    assert.equal(tapPoints({ x: 10, y: 10 }, BRUSHES.pen, 4).length, 3);
    const dash = tapPoints({ x: 10, y: 10 }, BRUSHES.marker, 14);
    assert.equal(dash.length, 6);
    assert.equal((dash[3] as number) - (dash[0] as number), 14);
    const made = drawStroke('p1', tapPoints({ x: 10, y: 10 }, BRUSHES.pen, 4), { brush: 'pen', color: 'ink', width: 4 }, () => false, {});
    assert.ok(made, 'a single point is saved as a dot');
  });
});

describe('Draw: one stroke is one undo step, and it belongs to a section', () => {
  const raw = Array.from({ length: 40 }, (_, i) => [i * 5, Math.sin(i / 3) * 20, 0.5]).flat();
  test('the stroke is ONE add op, so one Undo takes it away whole', () => {
    const made = drawStroke('p1', raw, { brush: 'pen', color: 'ink', width: 4 }, () => false, {});
    assert.ok(made);
    assert.equal(made.ops.length, 1);
    assert.equal(made.ops[0]?.op, 'add');
    const empty = page([]);
    const after = run(empty, made.ops);
    assert.equal(after.items.length, 1);
    const back = run(after, invertOps(file(empty), made.ops));
    assert.equal(back.items.length, 0);
  });

  test('a stroke too wide for the board is refused (null), so the tool can say so', () => {
    assert.equal(drawStroke('p1', [0, 0, 0.5, 900_000, 0, 0.5], { brush: 'pen', color: 'ink', width: 4 }, () => false, {}), null);
  });

  test('the section the stroke STARTS in owns it', () => {
    const items = [tool('s1', 'section', 0, 0, 400, 300, 0)];
    assert.deepEqual(strokeOwner(items, { x: 50, y: 50 }), { kind: 'section', id: 's1' });
    assert.deepEqual(strokeOwner(items, { x: 900, y: 900 }), { kind: 'none' });
    const made = drawStroke('p1', raw, { brush: 'pen', color: 'ink', width: 4 }, () => false, { section: 's1' });
    assert.equal((made?.ops[0] as Extract<BoardOp, { op: 'add' }>).item.in, 's1');
  });

  test('a locked section refuses with its own sentence', () => {
    const items = [tool('s1', 'section', 0, 0, 400, 300, 0, { locked: true })];
    assert.deepEqual(strokeOwner(items, { x: 50, y: 50 }), { kind: 'locked', id: 's1' });
    assert.match(LOCKED_SECTION_SENTENCE, /locked/);
    assert.ok(!LOCKED_SECTION_SENTENCE.includes('—'));
    const inner = [tool('outer', 'section', 0, 0, 500, 400, 0, { locked: true }), tool('inner', 'section', 20, 20, 200, 200, 1, { parent: 'outer' })];
    assert.equal(strokeOwner(inner, { x: 60, y: 60 }).kind, 'locked', 'a section inside a locked one is locked too');
  });
});

describe('palm rejection and the pen eraser', () => {
  test('a finger only pans while a pen is down or was seen in the last 500 ms; with no pen it draws', () => {
    assert.equal(PEN_PALM_MS, 500);
    assert.equal(downRoute({ kind: 'touch', button: 0, space: false, hand: false, touches: 0, penRecent: true }), 'pan');
    assert.equal(downRoute({ kind: 'touch', button: 0, space: false, hand: false, touches: 0, penRecent: false }), 'tool');
    assert.equal(downRoute({ kind: 'touch', button: 0, space: false, hand: false, touches: 1, penRecent: false }), 'pinch');
    assert.equal(downRoute({ kind: 'pen', button: 0, space: false, hand: false, touches: 0, penRecent: true }), 'tool', 'the pen itself always draws');
  });

  test('only a pen switches to the eraser, by its eraser end (button 5) or its eraser bit (32)', () => {
    assert.equal(penErases({ kind: 'pen', button: 5, buttons: 0 }), true);
    assert.equal(penErases({ kind: 'pen', button: 0, buttons: 32 }), true);
    assert.equal(penErases({ kind: 'pen', button: 0, buttons: 1 }), false);
    assert.equal(penErases({ kind: 'mouse', button: 5, buttons: 32 }), false);
    assert.equal(penErases({ kind: 'touch', button: 0, buttons: 32 }), false);
  });
});

describe('reduced motion', () => {
  test('the settle from the live line to the saved one is instant under reduced motion and short otherwise', () => {
    assert.equal(settleMs(true), 0);
    assert.ok(settleMs(false) > 0 && settleMs(false) <= 150);
  });
});

describe('Eraser', () => {
  const items = [line('a', 0), line('b', 60), line('c', 400)];
  test('the eraser reaches a wider circle for a finger than for a mouse, and shrinks on board as you zoom in', () => {
    assert.ok(eraserRadius(1, 'touch') > eraserRadius(1, 'mouse'));
    assert.ok(eraserRadius(4, 'mouse') < eraserRadius(1, 'mouse'));
  });

  test('only the strokes inside the radius are named, and never a sticky or a shape', () => {
    const board: BoardItem[] = [...items, { id: 'sticky_1', type: 'sticky', x: 0, y: 0, w: 200, h: 200 } as BoardItem];
    const r = eraserRadius(1, 'mouse');
    assert.deepEqual(strokesAt(board, { x: 100, y: r / 2 }, r), ['a'], 'inside the radius, off the line');
    assert.deepEqual(strokesAt(board, { x: 100, y: r * 3 }, r), [], 'outside it');
    assert.deepEqual(strokesAt(board, { x: 100, y: 200 }, r), []);
  });

  test('a drag over several strokes is ONE batch: one Undo brings all of them back', () => {
    const s = createEraseSession(items);
    const r = eraserRadius(1, 'mouse');
    s.move({ x: 100, y: 0 }, r, false);
    s.move({ x: 100, y: 60 }, r, false);
    s.move({ x: 100, y: 30 }, r, false);
    assert.deepEqual(s.marked(), ['a', 'b']);
    assert.equal(s.label(), 'Erase 2 drawings');
    const ops = s.ops('p1', () => false);
    assert.deepEqual(ops.map((op) => op.op), ['remove', 'remove']);
    const before = page(items);
    const gone = run(before, ops);
    assert.deepEqual(gone.items.map((i) => i.id), ['c']);
    assert.equal(run(gone, invertOps(file(before), ops)).items.length, 3);
  });

  test('a fast drag that jumps over a thin line still takes it (the path is a segment, not a point)', () => {
    const s = createEraseSession(items);
    s.move({ x: 100, y: -200 }, eraserRadius(1, 'mouse'), false);
    s.move({ x: 100, y: 200 }, eraserRadius(1, 'mouse'), false);
    assert.deepEqual(s.marked(), ['a', 'b']);
  });

  test('a locked stroke is left alone', () => {
    const locked = { ...(items[0] as BoardItem), lock: true } as BoardItem;
    assert.deepEqual(strokesAt([locked], { x: 100, y: 0 }, eraserRadius(1, 'mouse')), []);
  });

  test('Alt cuts the stroke where the eraser passed: the ends stay, as new strokes, in one batch', () => {
    const s = createEraseSession(items);
    s.move({ x: 100, y: 0 }, 10, true);
    assert.equal(s.marked().length, 0);
    const ops = s.ops('p1', () => false);
    assert.equal(ops[0]?.op, 'remove');
    assert.ok(ops.filter((op) => op.op === 'add').length >= 2, 'two pieces are left');
    const before = page(items);
    const after = run(before, ops);
    assert.equal(after.items.filter((i) => i.type === 'stroke').length, 4);
    assert.equal(run(after, invertOps(file(before), ops)).items.length, 3);
  });

  test('nothing touched makes no ops', () => {
    const s = createEraseSession(items);
    s.move({ x: 100, y: 700 }, 10, false);
    assert.equal(s.empty(), true);
    assert.deepEqual(s.ops('p1', () => false), []);
  });
});

describe('the shape menu', () => {
  test('every shape of the shared menu is a tile, in four groups, each with a name', () => {
    assert.ok(SHAPE_MENU.length >= 37);
    const groups = groupedTiles();
    assert.equal(groups.length, 4);
    assert.equal(groups.flatMap((g) => g.tiles).length, SHAPE_MENU.length);
    for (const entry of SHAPE_MENU) assert.ok(entry.label.length > 0);
  });

  test('arrow keys move one tile, up and down by column, and stop at the ends', () => {
    const rows = rowsFor([5, 3], 3);
    assert.deepEqual(rows, [[0, 1, 2], [3, 4], [5, 6, 7]]);
    assert.equal(moveTile(rows, 0, 'ArrowRight', [0, 5]), 1);
    assert.equal(moveTile(rows, 2, 'ArrowRight', [0, 5]), 3, 'reading order wraps to the next row');
    assert.equal(moveTile(rows, 0, 'ArrowLeft', [0, 5]), 0);
    assert.equal(moveTile(rows, 1, 'ArrowDown', [0, 5]), 4);
    assert.equal(moveTile(rows, 2, 'ArrowDown', [0, 5]), 4, 'a shorter row lands on its last tile');
    assert.equal(moveTile(rows, 1, 'ArrowUp', [0, 5]), 1, 'the top row stays');
    assert.equal(moveTile(rows, 4, 'Home', [0, 5]), 0);
    assert.equal(moveTile(rows, 4, 'End', [0, 5]), 7);
    assert.equal(moveTile(rows, 1, 'PageDown', [0, 5]), 5, 'Page Down goes to the next group');
    assert.equal(moveTile(rows, 6, 'PageUp', [0, 5]), 5);
    assert.equal(moveTile(rows, 5, 'PageUp', [0, 5]), 0);
  });

  test('every tile is reachable by the arrow keys at any width', () => {
    for (const cols of [1, 2, 4, 6, 9]) {
      const rows = tileRows(cols);
      const seen = new Set<number>([0]);
      let at = 0;
      for (let i = 0; i < 80; i += 1) {
        at = moveTile(rows, at, 'ArrowRight', groupStarts());
        seen.add(at);
      }
      assert.equal(seen.size, SHAPE_MENU.length, `${cols} columns`);
    }
  });

  test('swapping keeps text, colour and the connectors on the shape: only `shape` changes', () => {
    const shape = { id: 'shape_1', type: 'shape', shape: 'rect', x: 0, y: 0, w: 160, h: 100, color: 'blue', text: 'Hi' } as BoardItem;
    const ops = swapOps([shape], 'cloud');
    assert.deepEqual(ops, [{ op: 'set', id: 'shape_1', props: { shape: 'cloud' } }]);
    assert.deepEqual(swapOps([shape], 'rect'), []);
    assert.deepEqual(swapOps([{ ...shape, lock: true } as BoardItem], 'cloud'), [], 'a locked shape is left');
    assert.deepEqual(swapOps([{ id: 's', type: 'sticky' } as BoardItem], 'cloud'), [], 'only shapes swap');
  });

  test('a circle is a square ellipse: the kind is ellipse and a swap squares the box', () => {
    assert.equal(kindOf('circle'), 'ellipse');
    assert.equal(keepsSquare('circle'), true);
    const shape = { id: 'shape_1', type: 'shape', shape: 'ellipse', x: 0, y: 0, w: 160, h: 100 } as BoardItem;
    assert.deepEqual(swapOps([shape], 'circle'), [{ op: 'set', id: 'shape_1', props: { w: 100, h: 100 } }]);
  });
});

describe('stickers', () => {
  test('the picker has the 14 stickers, each named', () => {
    const tiles = stickerTiles();
    assert.equal(tiles.length, 14);
    for (const t of tiles) assert.ok(t.label.length > 0);
  });

  test('a click centres the default size on the point; a drag makes a square', () => {
    const box = stickerClickBox({ x: 100, y: 100 });
    assert.deepEqual([box.x + box.w / 2, box.y + box.h / 2], [100, 100]);
    const drag = stickerDragBox({ x: 0, y: 0 }, { x: 200, y: 80 }, false);
    assert.equal(drag.w, drag.h);
  });

  test('a sticker is ONE add, inside the section under its centre; an unknown name makes nothing', () => {
    const items = [tool('s1', 'section', 0, 0, 400, 300, 0)];
    const name = stickerTiles()[0]?.name ?? '';
    const made = newStickerOps(page([]), name, stickerClickBox({ x: 100, y: 100 }), items, () => false);
    assert.ok(made);
    assert.equal(made.ops.length, 1);
    assert.equal((made.ops[0] as Extract<BoardOp, { op: 'add' }>).item.in, 's1');
    assert.equal(newStickerOps(page([]), 'nope', stickerClickBox({ x: 0, y: 0 }), [], () => false), null);
  });
});

describe('connectors snap to the shape outline and say how they run', () => {
  const diamond = tool('d', 'shape', 0, 0, 200, 100, 0, { shape: 'diamond' });
  const rect = tool('r', 'shape', 0, 0, 200, 100, 0, { shape: 'rect' });

  test('the anchors of a diamond are its points; the same box as a plain item would have its sides', () => {
    const onDiamond = findConnectTarget({ x: 100, y: 0 }, [diamond], 1);
    assert.equal(onDiamond?.side, 'top');
    const top = onDiamond?.anchors.find((a) => a.side === 'top')?.point;
    assert.deepEqual(top, { x: 100, y: 0 });
    const right = onDiamond?.anchors.find((a) => a.side === 'right')?.point;
    assert.deepEqual(right, { x: 200, y: 50 });
    // A cloud's connection points are on its outline: its top is 12 units under its box's top, its left 20 in.
    const cloud = findConnectTarget({ x: 100, y: 12 }, [tool('c', 'shape', 0, 0, 200, 100, 0, { shape: 'cloud' })], 1);
    assert.equal(cloud?.side, 'top');
    assert.deepEqual(cloud?.anchors.find((a) => a.side === 'top')?.point, { x: 100, y: 12 });
    assert.equal(Math.round(cloud?.anchors.find((a) => a.side === 'left')?.point.x ?? -1), 20);
    // A triangle's left and right points are halfway in, where its sides are.
    const tri = findConnectTarget({ x: 100, y: 50 }, [tool('t', 'shape', 0, 0, 200, 100, 0, { shape: 'triangle' })], 1);
    assert.deepEqual(tri?.anchors.find((a) => a.side === 'right')?.point, { x: 150, y: 50 });
  });

  test('a rectangle keeps the side midpoints', () => {
    const onRect = findConnectTarget({ x: 100, y: 0 }, [rect], 1);
    assert.deepEqual(onRect?.anchors.find((a) => a.side === 'top')?.point, { x: 100, y: 0 });
  });

  test('the toolbar shows the route choice for the Connector tool and for selected connectors, never for the Line tool', () => {
    assert.deepEqual(optionKinds('connector', [], 'connector'), ['route']);
    assert.deepEqual(optionKinds('connector', [], 'line'), []);
    const conn = { id: 'c1', type: 'connector', route: 'curved' } as BoardItem;
    assert.deepEqual(optionKinds('select', [conn], 'connector'), ['route']);
    assert.deepEqual(optionKinds('select', [{ ...conn, lock: true } as BoardItem], 'connector'), [], 'a locked connector has none');
    assert.deepEqual(optionKinds('draw', [], 'connector'), ['draw']);
    assert.deepEqual(optionKinds('select', [{ id: 's', type: 'shape' } as BoardItem], 'connector'), ['shape']);
    assert.deepEqual(optionKinds('select', [conn, { id: 's', type: 'shape' } as BoardItem], 'connector'), []);
  });

  test('the shown route is the shared one, mixed when they differ', () => {
    const a = { id: 'a', type: 'connector', route: 'curved' } as BoardItem;
    const b = { id: 'b', type: 'connector', route: 'elbow' } as BoardItem;
    assert.equal(shownRoute([a], undefined), 'curved');
    assert.equal(shownRoute([a, b], undefined), null);
    assert.equal(shownRoute([], 'straight'), 'straight');
    assert.equal(shownRoute([{ id: 'c', type: 'connector' } as BoardItem], undefined), 'elbow', 'a connector with no route runs at right angles');
  });

  test('the shape shown for a selection is the shared kind', () => {
    const s = (shape: string): BoardItem => ({ id: shape, type: 'shape', shape }) as BoardItem;
    assert.equal(sharedShape([s('cloud'), s('cloud')]), 'cloud');
    assert.equal(sharedShape([s('cloud'), s('rect')]), null);
  });
});

describe('the keys', () => {
  test('P is Draw and E is the Eraser; Stickers has no letter and no letter is used twice', () => {
    assert.deepEqual(toolKeyAction(key({ key: 'p', code: 'KeyP' })), { kind: 'tool', tool: 'draw' });
    assert.deepEqual(toolKeyAction(key({ key: 'e', code: 'KeyE' })), { kind: 'tool', tool: 'eraser' });
    assert.equal(toolKeyAction(key({ key: 'p', code: 'KeyP', typing: true })), null, 'not while typing');
    assert.equal(toolKeyAction(key({ key: 'p', code: 'KeyP', ctrl: true })), null, 'Ctrl+P is the browser print');
    assert.equal(TOOLS.find((t) => t.id === 'stickers')?.key, '');
    const letters = TOOLS.map((t) => t.key).filter((k) => k !== '');
    assert.equal(new Set(letters).size, letters.length);
    assert.ok(toolKeyTable().size >= letters.length);
  });
});

describe('what a screen reader says', () => {
  test('a stroke is named by its brush and length, a sticker by its name', () => {
    const p = page([line('a', 0), { id: 'stk', type: 'sticker', name: stickerTiles()[0]?.name } as BoardItem]);
    const ctx = labelContext(p);
    assert.match(itemLabel(p.items[0] as BoardItem, ctx), /^Pen drawing, \d+ points?$/);
    assert.match(itemLabel(p.items[1] as BoardItem, ctx), /^Sticker: \w+/);
    assert.ok(!itemLabel(p.items[0] as BoardItem, ctx).includes('Unknown'));
  });
});
