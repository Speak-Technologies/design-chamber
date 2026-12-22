// The clear layer's input (rail-parity-and-canvas-tools.md, "`input: { target, wants }`"): the board listens on the wall
// that holds it and takes a press only when `wants` says so. Two fingers, the wheel, the middle button and everything it
// does not want stay the wall's. Driven with a small stand-in for the DOM: what matters is who gets which event.

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { createBoardInput, type InputSink } from '../../../src/ui/whiteboard/input/pointer-input.ts';

type Listener = { type: string; fn: (event: FakeEvent) => void; capture: boolean };
type FakeEvent = Record<string, unknown> & { target: FakeNode; stopped: boolean; prevented: boolean };

class FakeNode {
  parent: FakeNode | null;
  name: string;
  listeners: Listener[] = [];
  captured = new Set<number>();
  released: number[] = [];
  clientWidth = 800;
  clientHeight = 600;
  ownerDocument: FakeDocument;
  constructor(name: string, parent: FakeNode | null, doc: FakeDocument) {
    this.name = name;
    this.parent = parent;
    this.ownerDocument = doc;
  }
  addEventListener(type: string, fn: (event: FakeEvent) => void, options?: boolean | { capture?: boolean }): void {
    this.listeners.push({ type, fn, capture: options === true || (typeof options === 'object' && options.capture === true) });
  }
  removeEventListener(type: string, fn: (event: FakeEvent) => void): void {
    this.listeners = this.listeners.filter((entry) => entry.type !== type || entry.fn !== fn);
  }
  contains(other: unknown): boolean {
    for (let at = other instanceof FakeNode ? other : null; at !== null; at = at.parent) if (at === this) return true;
    return false;
  }
  closest(): FakeNode | null {
    return null;
  }
  focus(): void {
    this.ownerDocument.activeElement = this;
  }
  getBoundingClientRect(): { left: number; top: number } {
    return { left: 0, top: 0 };
  }
  setPointerCapture(id: number): void {
    this.captured.add(id);
  }
  hasPointerCapture(id: number): boolean {
    return this.captured.has(id);
  }
  releasePointerCapture(id: number): void {
    this.captured.delete(id);
    this.released.push(id);
  }
}

class FakeDocument extends FakeNode {
  activeElement: FakeNode | null = null;
  defaultView = { addEventListener: () => undefined, removeEventListener: () => undefined, HTMLElement: FakeNode };
  constructor() {
    super('document', null, null as unknown as FakeDocument);
  }
}

/** Runs an event through the tree as a browser does: capture down, then bubble up, `stopPropagation` ending it. */
const send = (node: FakeNode, type: string, props: Record<string, unknown> = {}): FakeEvent => {
  const event: FakeEvent = {
    type, target: node, stopped: false, prevented: false, button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true, clientX: 10, clientY: 10, timeStamp: 0, detail: 1,
    shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, pressure: 0.5, deltaX: 0, deltaY: 0, deltaMode: 0,
    ...props,
    preventDefault() { event.prevented = true; },
    stopPropagation() { event.stopped = true; },
  };
  const path: FakeNode[] = [];
  for (let at: FakeNode | null = node; at !== null; at = at.parent) path.push(at);
  for (const [phase, nodes] of [[true, [...path].reverse()], [false, path]] as const) {
    for (const at of nodes) {
      if (event.stopped) return event;
      for (const entry of [...at.listeners]) if (entry.type === type && entry.capture === phase) entry.fn(event);
    }
  }
  return event;
};

let doc: FakeDocument;
let wall: FakeNode;
let board: FakeNode;
let layer: FakeNode;
let field: FakeNode;
let log: string[];
let wallHeard: string[];
let wanted: boolean;

const sink: InputSink = {
  handTool: () => false,
  panBy: () => log.push('pan'),
  wheelZoom: () => log.push('zoom'),
  wheelPan: () => log.push('wheel'),
  pinch: () => log.push('pinch'),
  gesture: () => undefined,
  toolDown: () => log.push('down'),
  toolMove: () => log.push('move'),
  toolUp: () => log.push('up'),
  toolCancel: () => log.push('cancel'),
  hover: (p) => log.push(p === null ? 'out' : 'hover'),
  doubleClick: () => log.push('double'),
  contextMenu: () => log.push('menu'),
  spaceChanged: () => log.push('space'),
};

beforeEach(() => {
  Object.assign(globalThis, { Element: FakeNode, Node: FakeNode });
  doc = new FakeDocument();
  doc.ownerDocument = doc;
  wall = new FakeNode('wall', doc, doc);
  board = new FakeNode('board', wall, doc);
  layer = new FakeNode('layer', wall, doc);
  field = new FakeNode('field', layer, doc);
  log = [];
  wallHeard = [];
  wanted = false;
  // The wall's own listeners, there first, as in the app.
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'dblclick', 'contextmenu', 'keydown']) wall.addEventListener(type, () => wallHeard.push(type));
  createBoardInput(layer as unknown as HTMLElement, sink, { target: wall as unknown as HTMLElement, wants: () => wanted });
});

test('a press the board does not want is the wall’s, untouched', () => {
  const event = send(board, 'pointerdown');
  assert.deepEqual(log, []);
  assert.deepEqual(wallHeard, ['pointerdown']);
  assert.ok(!event.prevented && wall.captured.size === 0);
  assert.equal(doc.activeElement, null, 'the keyboard stays where it was');
});

test('a press it wants never reaches the wall, is marked as taken, and its drag is the board’s to the end', () => {
  wanted = true;
  const event = send(board, 'pointerdown');
  // A later point it would not want: the gesture is already its own.
  wanted = false;
  send(wall, 'pointermove');
  send(wall, 'pointerup', { buttons: 0 });
  assert.deepEqual(log, ['down', 'move', 'up']);
  assert.ok(!wallHeard.includes('pointerdown'));
  assert.ok(event.prevented, 'other capture listeners on the wall can tell');
  assert.equal(doc.activeElement, layer, 'its keys go to the board');
});

test('the wall’s own capture listeners, there first, already see the press marked as taken, so arranging leaves it and the finger count stays right', () => {
  const seen: unknown[] = [];
  const open = new FakeNode('open wall', doc, doc);
  open.addEventListener('pointerdown', (event) => seen.push(event.prevented), true);
  // The layer comes after them, as a feature mounted on an open wall does.
  const late = new FakeNode('late', open, doc);
  createBoardInput(late as unknown as HTMLElement, sink, { target: open as unknown as HTMLElement, wants: () => wanted });
  send(open, 'pointerdown');
  wanted = true;
  send(open, 'pointerdown');
  assert.deepEqual(seen, [false, true]);
  // A press outside the wall is nobody's here.
  log = [];
  send(new FakeNode('panel', doc, doc), 'pointerdown');
  assert.deepEqual(log, []);
});

test('the click that ends a taken press reaches nobody; the next one does', () => {
  const clicks: string[] = [];
  board.addEventListener('click', () => clicks.push('click'));
  wanted = true;
  send(board, 'pointerdown');
  send(board, 'pointerup');
  send(board, 'click');
  assert.deepEqual(clicks, []);
  wanted = false;
  send(board, 'pointerdown');
  send(board, 'click');
  assert.deepEqual(clicks, ['click']);
});

test('a second finger ends what the first was drawing and hands both to the wall, still captured', () => {
  wanted = true;
  send(board, 'pointerdown', { pointerType: 'touch', pointerId: 7 });
  send(wall, 'pointerdown', { pointerType: 'touch', pointerId: 8, isPrimary: false });
  assert.deepEqual(log, ['down', 'cancel']);
  assert.deepEqual(wallHeard, ['pointerdown'], 'the wall hears the second finger');
  assert.deepEqual(wall.released, [], 'the first finger’s moves keep coming to the wall');
  send(wall, 'pointermove', { pointerType: 'touch', pointerId: 7 });
  assert.deepEqual(log, ['down', 'cancel']);
});

test('a second finger on a drawing while the first one pans the wall starts nothing', () => {
  send(board, 'pointerdown', { pointerType: 'touch', pointerId: 7 });
  wanted = true;
  send(board, 'pointerdown', { pointerType: 'touch', pointerId: 8, isPrimary: false });
  assert.deepEqual(log, []);
  // Both up: one finger draws again.
  for (const pointerId of [7, 8]) send(wall, 'pointerup', { pointerType: 'touch', pointerId });
  send(board, 'pointerdown', { pointerType: 'touch', pointerId: 9 });
  assert.deepEqual(log, ['down']);
});

test('the wheel, Ctrl+wheel, the middle button and Space are the wall’s even with a tool on', () => {
  wanted = true;
  send(board, 'wheel', { deltaY: 40 });
  const zoom = send(board, 'wheel', { deltaY: 40, ctrlKey: true });
  send(board, 'pointerdown', { button: 1 });
  send(layer, 'keydown', { key: ' ' });
  assert.deepEqual(log, []);
  assert.deepEqual(wallHeard, ['wheel', 'wheel', 'pointerdown', 'keydown']);
  assert.ok(!zoom.prevented);
});

test('a press in the board’s own text field stays in the field: neither the board nor the wall acts', () => {
  wanted = true;
  const event = send(field, 'pointerdown');
  send(field, 'dblclick');
  assert.deepEqual(log, []);
  assert.deepEqual(wallHeard, []);
  assert.ok(!event.prevented, 'the caret goes where it was pressed');
});

test('hover, double click and the menu follow the same rule', () => {
  send(board, 'pointermove', { buttons: 0 });
  send(board, 'dblclick');
  send(board, 'contextmenu', { button: 2 });
  assert.deepEqual(log, ['out']);
  assert.deepEqual(wallHeard, ['pointermove', 'dblclick', 'contextmenu']);
  wanted = true;
  wallHeard = [];
  send(board, 'pointermove', { buttons: 0 });
  send(board, 'dblclick');
  send(board, 'contextmenu', { button: 2 });
  assert.deepEqual(log, ['out', 'hover', 'double', 'menu']);
  assert.deepEqual(wallHeard, ['pointermove'], 'the wall still follows the pointer');
});
