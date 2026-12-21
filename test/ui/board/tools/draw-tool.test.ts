// The Draw and Eraser tools driven by pointer events on a fake board view (WP-W3 UI): a stroke is one commit, Escape
// drops it, a locked section refuses, a pen's eraser end hands over, reduced motion settles at once. No DOM: the view,
// host and window are small fakes with only what the tools touch.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { BoardItem, BoardOp, BoardPage } from '../../../../src/shared/board/schema.ts';
import { lightLook } from '../../../../src/shared/board/scene/look.ts';
import { DEFAULT_DRAW, LOCKED_SECTION_SENTENCE, STROKE_TOO_BIG_SENTENCE, withDraw, type DrawState } from '../../../../src/ui/model/board/draw-model.ts';
import type { ToolItem } from '../../../../src/ui/model/board/tools/create.ts';
import type { BoardPointer, BoardTool, BoardView } from '../../../../src/ui/whiteboard/render/board-view-types.ts';
import { createDrawTool } from '../../../../src/ui/whiteboard/tools/draw.ts';
import { createEraserTool } from '../../../../src/ui/whiteboard/tools/eraser.ts';
import type { ToolHost } from '../../../../src/ui/whiteboard/tools/tool-host.ts';

type Rig = {
  tool: BoardTool;
  commits: Array<{ ops: BoardOp[]; label: string }>;
  said: string[];
  done: number[];
  overlays: number;
  frames: Array<() => void>;
  setItems: (items: BoardItem[]) => void;
};

const theme = { mode: 'light' as const, background: '#fff', grid: '#ccc', accent: '#00f', focus: '#00f', selection: '#00f', surface: '#fff', hover: '#00f', guide: '#f0f', muted: '#888', forced: false };

const rig = (make: (host: ToolHost, view: BoardView) => BoardTool, options: { reduced?: boolean; items?: BoardItem[]; toolItems?: ToolItem[]; scale?: number; state?: () => DrawState } = {}): Rig => {
  let items = options.items ?? [];
  const frames: Array<() => void> = [];
  const win = {
    matchMedia: () => ({ matches: options.reduced === true }),
    performance: { now: () => 0 },
    requestAnimationFrame: (fn: () => void) => frames.push(fn),
    cancelAnimationFrame: () => undefined,
  };
  const out = { commits: [] as Rig['commits'], said: [] as string[], done: [] as number[], overlays: 0 };
  const view = {
    element: { ownerDocument: { defaultView: win } },
    camera: () => ({ x: 0, y: 0, scale: options.scale ?? 1 }),
    page: (): BoardPage => ({ id: 'p1', title: 'Page 1', items }),
    requestOverlay: () => {
      out.overlays += 1;
    },
    item: (id: string) => items.find((item) => item.id === id),
    itemFrame: () => undefined,
    toScreen: (p: { x: number; y: number }) => p,
  } as unknown as BoardView;
  const host = {
    view,
    readOnly: () => false,
    items: () => options.toolItems ?? [],
    style: () => ({}),
    taken: (id: string) => items.some((item) => item.id === id),
    grid: () => null,
    commit: (ops: BoardOp[], label: string) => out.commits.push({ ops, label }),
    made: () => undefined,
    editor: { isOpen: () => false, close: () => undefined },
    theme: () => theme,
    look: () => lightLook,
    say: (text: string) => out.said.push(text),
    announce: () => undefined,
    done: () => out.done.push(1),
  } as unknown as ToolHost;
  const tool = make(host, view);
  return {
    tool,
    commits: out.commits,
    said: out.said,
    done: out.done,
    get overlays() {
      return out.overlays;
    },
    frames,
    setItems: (next) => {
      items = next;
    },
  };
};

const pointer = (x: number, y: number, over: Partial<BoardPointer> = {}): BoardPointer => ({ id: 1, kind: 'mouse', button: 0, buttons: 1, screen: { x, y }, world: { x, y }, shift: false, alt: false, mod: false, pressure: 0.5, time: 0, coalesced: [], ...over });

/** Press, drag through `points` (each with a few coalesced samples) and lift. */
const stroke = (r: Rig, view: BoardView | null, points: Array<[number, number]>, over: Partial<BoardPointer> = {}): void => {
  const [first, ...rest] = points;
  assert.ok(first);
  const v = view ?? ({ camera: () => ({ x: 0, y: 0, scale: 1 }), requestOverlay: () => undefined, toScreen: (p: unknown) => p, page: () => null } as unknown as BoardView);
  assert.equal(r.tool.down?.(pointer(first[0], first[1], over), v), true);
  for (const [x, y] of rest) r.tool.move?.(pointer(x, y, { ...over, coalesced: [{ x: x - 1, y: y - 0.5 }, { x: x - 0.5, y: y - 0.25 }] }), v);
  const last = points[points.length - 1] as [number, number];
  r.tool.up?.(pointer(last[0], last[1], { ...over, buttons: 0 }), v);
};

const wave = (n = 40): Array<[number, number]> => Array.from({ length: n }, (_, i) => [i * 5, Math.sin(i / 3) * 20] as [number, number]);

const makeDraw = (state: () => DrawState = () => DEFAULT_DRAW) => (host: ToolHost) => {
  const eraser = createEraserTool(host);
  return createDrawTool(host, { state, eraser });
};

const viewOf = (r: Rig): BoardView => ({ camera: () => ({ x: 0, y: 0, scale: 1 }), requestOverlay: () => undefined, toScreen: (p: unknown) => p, page: () => ({ id: 'p1', title: 'P', items: [] }), item: () => undefined, itemFrame: () => undefined }) as unknown as BoardView & { r?: Rig };

describe('the Draw tool', () => {
  test('a stroke is ONE commit with ONE add op, worded for the undo list', () => {
    const r = rig(makeDraw());
    stroke(r, viewOf(r), wave());
    assert.equal(r.commits.length, 1);
    assert.equal(r.commits[0]?.ops.length, 1);
    assert.equal(r.commits[0]?.ops[0]?.op, 'add');
    assert.equal(r.commits[0]?.label, 'Draw with pen');
    const item = (r.commits[0]?.ops[0] as Extract<BoardOp, { op: 'add' }>).item;
    assert.equal(item.type, 'stroke');
    assert.equal(item.brush, 'pen');
    assert.equal(item.color, 'ink');
  });

  test('the brush, colour and width come from the options at the moment of the press', () => {
    let state = DEFAULT_DRAW;
    const r = rig(makeDraw(() => state));
    state = withDraw(withDraw(DEFAULT_DRAW, { brush: 'highlighter' }), { width: 'thick' });
    stroke(r, viewOf(r), wave());
    const item = (r.commits[0]?.ops[0] as Extract<BoardOp, { op: 'add' }>).item;
    assert.equal(item.brush, 'highlighter');
    assert.equal(item.color, 'yellow');
    assert.equal(r.commits[0]?.label, 'Draw with highlighter');
  });

  test('Escape in the middle of a stroke drops it: nothing is committed, even when the pen is then lifted', () => {
    const r = rig(makeDraw());
    const v = viewOf(r);
    r.tool.down?.(pointer(0, 0), v);
    r.tool.move?.(pointer(30, 10), v);
    assert.equal(r.tool.key?.({ key: 'Escape', isComposing: false } as KeyboardEvent, v), true);
    r.tool.up?.(pointer(60, 10, { buttons: 0 }), v);
    assert.equal(r.commits.length, 0);
    assert.equal(r.done.length, 0, 'the first Escape stops the line; the tool stays on');
  });

  test('Escape with no stroke going back to Select', () => {
    const r = rig(makeDraw());
    assert.equal(r.tool.key?.({ key: 'Escape', isComposing: false } as KeyboardEvent, viewOf(r)), true);
    assert.equal(r.done.length, 1);
  });

  test('a cancelled gesture (a second finger turning it into a pinch) drops the stroke', () => {
    const r = rig(makeDraw());
    const v = viewOf(r);
    r.tool.down?.(pointer(0, 0, { kind: 'touch' }), v);
    r.tool.move?.(pointer(30, 10, { kind: 'touch' }), v);
    r.tool.cancel?.(v);
    r.tool.up?.(pointer(60, 10, { kind: 'touch', buttons: 0 }), v);
    assert.equal(r.commits.length, 0);
  });

  test('a tap makes a dot', () => {
    const r = rig(makeDraw());
    stroke(r, viewOf(r), [[50, 50]]);
    assert.equal(r.commits.length, 1);
    const item = (r.commits[0]?.ops[0] as Extract<BoardOp, { op: 'add' }>).item;
    assert.equal(item.type, 'stroke');
  });

  test('a flat brush taps as a short dash, not nothing', () => {
    const r = rig(makeDraw(() => withDraw(DEFAULT_DRAW, { brush: 'marker' })));
    stroke(r, viewOf(r), [[50, 50]]);
    assert.equal(r.commits.length, 1);
  });

  test('a pen with real pressure saves it; a mouse never does', () => {
    const pen = rig(makeDraw());
    const v = viewOf(pen);
    pen.tool.down?.(pointer(0, 0, { kind: 'pen', pressure: 0.2 }), v);
    for (let i = 1; i < 30; i += 1) pen.tool.move?.(pointer(i * 6, i % 5, { kind: 'pen', pressure: 0.2 + i * 0.02 }), v);
    pen.tool.up?.(pointer(180, 0, { kind: 'pen', pressure: 0.7, buttons: 0 }), v);
    const penItem = (pen.commits[0]?.ops[0] as Extract<BoardOp, { op: 'add' }>).item;
    const triples = penItem.points as number[];
    const pressures = new Set(triples.filter((_, i) => i % 3 === 2));
    assert.ok(pressures.size > 3, 'a pen keeps a spread of pressures');

    const mouse = rig(makeDraw());
    const mv = viewOf(mouse);
    mouse.tool.down?.(pointer(0, 0, { pressure: 0.9 }), mv);
    wave().forEach(([x, y], i) => mouse.tool.move?.(pointer(x, y, { pressure: 0.2 + (i % 7) * 0.1 }), mv));
    mouse.tool.up?.(pointer(195, 0, { pressure: 0.3, buttons: 0 }), mv);
    const mouseItem = (mouse.commits[0]?.ops[0] as Extract<BoardOp, { op: 'add' }>).item;
    const mp = new Set((mouseItem.points as number[]).filter((_, i) => i % 3 === 2));
    assert.equal(mp.size, 1, 'one pressure for a mouse');
  });

  test('every coalesced sample is kept, so a fast pen leaves no corners', () => {
    const withCo = rig(makeDraw());
    const v = viewOf(withCo);
    withCo.tool.down?.(pointer(0, 0), v);
    // One event that carries 40 samples along a curve.
    const co = Array.from({ length: 40 }, (_, i) => ({ x: i * 4, y: Math.sin(i / 4) * 30 }));
    withCo.tool.move?.(pointer(160, 0, { coalesced: co }), v);
    withCo.tool.up?.(pointer(160, 0, { buttons: 0 }), v);
    const without = rig(makeDraw());
    without.tool.down?.(pointer(0, 0), v);
    without.tool.move?.(pointer(160, 0), v);
    without.tool.up?.(pointer(160, 0, { buttons: 0 }), v);
    const n = (r: Rig): number => ((r.commits[0]?.ops[0] as Extract<BoardOp, { op: 'add' }>).item.points as number[]).length;
    assert.ok(n(withCo) > n(without), `${n(withCo)} points with the samples, ${n(without)} without`);
  });

  test('a stroke too big for the board says so in a plain sentence and commits nothing', () => {
    const r = rig(makeDraw());
    stroke(r, viewOf(r), [[0, 0], [150_000, 0], [300_000, 10]]);
    assert.equal(r.commits.length, 0);
    assert.deepEqual(r.said, [STROKE_TOO_BIG_SENTENCE]);
  });

  test('a stroke that starts in a locked section is refused with the section sentence; one that starts in an open section belongs to it', () => {
    const locked = rig(makeDraw(), { toolItems: [{ id: 's1', type: 'section', frame: { x: 0, y: 0, w: 400, h: 300, rotation: 0 }, z: 0, locked: true, parent: null }] });
    assert.equal(locked.tool.down?.(pointer(50, 50), viewOf(locked)), false);
    assert.deepEqual(locked.said, [LOCKED_SECTION_SENTENCE]);
    assert.equal(locked.commits.length, 0);

    const open = rig(makeDraw(), { toolItems: [{ id: 's1', type: 'section', frame: { x: 0, y: 0, w: 4000, h: 3000, rotation: 0 }, z: 0, locked: false, parent: null }] });
    stroke(open, viewOf(open), wave());
    assert.equal((open.commits[0]?.ops[0] as Extract<BoardOp, { op: 'add' }>).item.in, 's1');
  });

  test('a read-only board draws nothing', () => {
    const r = rig((host, view) => createDrawTool({ ...host, readOnly: () => true } as ToolHost, { state: () => DEFAULT_DRAW }));
    assert.equal(r.tool.down?.(pointer(0, 0), viewOf(r)), false);
  });

  test('only the main button draws; a pen\'s eraser end hands the gesture to the eraser (and erases, not draws)', () => {
    const r = rig(makeDraw());
    assert.equal(r.tool.down?.(pointer(0, 0, { button: 2 }), viewOf(r)), false);
    const target: BoardItem = { id: 'st_1', type: 'stroke', x: 0, y: 0, w: 200, h: 1, brush: 'pen', color: 'ink', width: 4, points: [0, 0, 0.5, 100, 0, 0.5, 200, 0, 0.5] } as BoardItem;
    const e = rig(makeDraw(), { items: [target] });
    const v = {
      ...viewOf(e),
      page: () => ({ id: 'p1', title: 'P', items: [target] }),
    } as unknown as BoardView;
    assert.equal(e.tool.down?.(pointer(100, 0, { kind: 'pen', button: 5, buttons: 32 }), v), true);
    e.tool.up?.(pointer(100, 0, { kind: 'pen', button: 5, buttons: 0 }), v);
    assert.equal(e.commits.length, 1);
    assert.equal(e.commits[0]?.ops[0]?.op, 'remove');
  });

  test('reduced motion: the saved line is shown at once; otherwise it settles from the live line to the smoothed one', () => {
    const paint = (reduced: boolean): string => {
      const r = rig(makeDraw(), { reduced });
      stroke(r, viewOf(r), wave());
      const seen: number[] = [];
      const ctx = new Proxy({} as Record<string, unknown>, {
        get: (_t, name) => (...args: unknown[]) => {
          if (name === 'moveTo' || name === 'lineTo' || name === 'quadraticCurveTo') seen.push(...args.map((n) => Math.round((n as number) * 100) / 100));
        },
        set: () => true,
      }) as unknown as CanvasRenderingContext2D;
      r.tool.drawOverlay?.(ctx, viewOf(r));
      return seen.join(',');
    };
    const calm = paint(true);
    const lively = paint(false);
    assert.ok(calm.length > 0 && lively.length > 0, 'both draw the held line');
    assert.notEqual(calm, lively, 'with motion the first frame is the live line; without it the finished one');
  });
});

describe('the Eraser tool', () => {
  const strokeItem = (id: string, y: number): BoardItem => ({ id, type: 'stroke', x: 0, y, w: 200, h: 1, brush: 'pen', color: 'ink', width: 4, points: [0, 0, 0.5, 100, 0, 0.5, 200, 0, 0.5] }) as BoardItem;

  test('dragging over two strokes is ONE commit; letting go with nothing touched commits nothing', () => {
    const items = [strokeItem('a', 0), strokeItem('b', 60)];
    const r = rig((host) => createEraserTool(host), { items });
    const v = { ...viewOf(r), page: () => ({ id: 'p1', title: 'P', items }) } as unknown as BoardView;
    r.tool.down?.(pointer(100, 0), v);
    r.tool.move?.(pointer(100, 60), v);
    r.tool.up?.(pointer(100, 60, { buttons: 0 }), v);
    assert.equal(r.commits.length, 1);
    assert.deepEqual(r.commits[0]?.ops.map((op) => op.op), ['remove', 'remove']);
    assert.equal(r.commits[0]?.label, 'Erase 2 drawings');

    const none = rig((host) => createEraserTool(host), { items });
    none.tool.down?.(pointer(100, 400), v);
    none.tool.up?.(pointer(100, 400, { buttons: 0 }), v);
    assert.equal(none.commits.length, 0);
  });

  test('Escape in the middle of a drag erases nothing', () => {
    const items = [strokeItem('a', 0)];
    const r = rig((host) => createEraserTool(host), { items });
    const v = { ...viewOf(r), page: () => ({ id: 'p1', title: 'P', items }) } as unknown as BoardView;
    r.tool.down?.(pointer(100, 0), v);
    r.tool.key?.({ key: 'Escape', isComposing: false } as KeyboardEvent, v);
    r.tool.up?.(pointer(100, 0, { buttons: 0 }), v);
    assert.equal(r.commits.length, 0);
  });

  test('Alt cuts instead of taking whole', () => {
    const items = [strokeItem('a', 0)];
    const r = rig((host) => createEraserTool(host), { items });
    const v = { ...viewOf(r), page: () => ({ id: 'p1', title: 'P', items }) } as unknown as BoardView;
    r.tool.down?.(pointer(100, 0, { alt: true }), v);
    r.tool.up?.(pointer(100, 0, { alt: true, buttons: 0 }), v);
    assert.equal(r.commits.length, 1);
    assert.ok(r.commits[0]?.ops.some((op) => op.op === 'add'), 'the two ends are left');
  });

  test('it never takes a locked stroke or anything but strokes', () => {
    const items: BoardItem[] = [{ ...strokeItem('a', 0), lock: true } as BoardItem, { id: 'sticky_1', type: 'sticky', x: 0, y: 0, w: 300, h: 300 } as BoardItem];
    const r = rig((host) => createEraserTool(host), { items });
    const v = { ...viewOf(r), page: () => ({ id: 'p1', title: 'P', items }) } as unknown as BoardView;
    r.tool.down?.(pointer(100, 0), v);
    r.tool.up?.(pointer(100, 0, { buttons: 0 }), v);
    assert.equal(r.commits.length, 0);
  });
});
