// The design canvas's bottom row as rules (documentation/specs/rail-parity-and-canvas-tools.md, Part T): which tools it
// has, their letters, that no letter means two things, what an older service leaves out, whose turn it is on Ctrl+Z,
// the colour a new drawing starts with, and that saving a drawing reloads no screen.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { affectedSources } from '../../src/guest/store.ts';
import { INK_COLOURS } from '../../src/shared/board/scene/look.ts';
import { DRAWING_TYPES } from '../../src/shared/drawings.ts';
import { arrowEnds, CANVAS_DRAW, CANVAS_STYLE, canvasKeyAction, boxPicks, canvasToolSet, DRAWING_TOOLS, isNoteTool, undoTarget } from '../../src/ui/model/canvas-tools-model.ts';
import { toolGate } from '../../src/ui/model/board/tools/allowed.ts';
import { strokeStyleOf } from '../../src/ui/model/board/draw-model.ts';
import { partKeyAction } from '../../src/ui/model/properties-look-model.ts';
import { arrangeKeyAction, wallKeyAction } from '../../src/ui/model/wall-input.ts';
import { toolbarPlan } from '../../src/ui/whiteboard/chrome/toolbar-model.ts';

const insert = { label: 'Add', icon: 'plus' as const, entries: () => [], pick: () => undefined };
const set = canvasToolSet({ drawings: true, insert });
const key = (name: string, over: Partial<Parameters<typeof canvasKeyAction>[0]> = {}) =>
  canvasKeyAction({ key: over.shift ? name.toUpperCase() : name, code: `Key${name.toUpperCase()}`, shift: false, ctrl: false, meta: false, alt: false, repeat: false, ...over });

test('the row, in the order of the spec', () => {
  assert.deepEqual(set.tools.map((tool) => tool.label), ['Select', 'Hand', 'Text', 'Note', 'Sticky note', 'Section', 'Pencil', 'Eraser', 'Shapes', 'Arrow', 'Table']);
});

test('a narrow rail keeps the tools used most; the rest are under More tools, none lost', () => {
  for (const width of [320, 400, 480]) {
    const plan = toolbarPlan('rail', width, 'edit', set);
    for (const id of ['select', 'text', 'sticky', 'draw', 'shape'] as const) assert.ok(plan.row.includes(id), `${id} at ${width}`);
    assert.equal(plan.row.length + plan.more.length, set.tools.length);
  }
});

test('under a finger the narrow row keeps one tool less, so Ask stays in it; Shapes is under More tools', () => {
  const plan = toolbarPlan('rail', 320, 'edit', set, true);
  assert.deepEqual(plan.row, ['select', 'text', 'sticky', 'draw']);
  assert.ok(plan.more.includes('shape'));
  assert.deepEqual(toolbarPlan('rail', 480, 'edit', set, true), toolbarPlan('rail', 480, 'edit', set));
});

test('an older service has no drawings: the row keeps what the canvas had before', () => {
  const old = canvasToolSet({ drawings: false, insert });
  assert.deepEqual(old.tools.map((tool) => tool.id), ['select', 'hand', 'note', 'sticky', 'section', 'connector']);
  const plan = toolbarPlan('rail', 320, 'edit', old);
  assert.equal(plan.row.every((id) => old.tools.some((tool) => tool.id === id)), true);
});

test('each letter picks its tool', () => {
  const expected: [string, boolean, string][] = [
    ['v', false, 'select'], ['h', false, 'hand'], ['t', false, 'text'], ['r', false, 'shape'], ['t', true, 'table'], ['e', false, 'eraser'],
    ['n', false, 'note'], ['s', false, 'sticky'], ['s', true, 'section'], ['f', false, 'section'], ['p', true, 'draw'], ['l', true, 'connector'],
  ];
  for (const [letter, shift, tool] of expected) assert.deepEqual(key(letter, { shift }), { kind: 'tool', tool }, `${shift ? 'Shift+' : ''}${letter}`);
  assert.deepEqual(key('a'), { kind: 'ask' });
});

test('P is Present on the canvas, Shift+H flips a part, and a letter with Ctrl, Cmd or Alt is never a tool', () => {
  assert.equal(key('p'), null);
  assert.equal(key('h', { shift: true }), null);
  assert.equal(key('v', { shift: true }), null);
  for (const mod of ['ctrl', 'meta', 'alt'] as const) for (const letter of ['v', 't', 's', 'a', 'l']) assert.equal(key(letter, { [mod]: true, shift: letter === 'l' }), null);
  assert.equal(key('t', { repeat: true }), null);
});

test('a letter on a keyboard with other letters goes by its place', () => {
  assert.deepEqual(canvasKeyAction({ key: 'е', code: 'KeyT', shift: false, ctrl: false, meta: false, alt: false, repeat: false }), { kind: 'tool', tool: 'text' });
});

test('no key of the row means something else on the canvas (Hand is the wall’s own H)', () => {
  for (let i = 0; i < 26; i += 1) for (const shift of [false, true]) {
    const letter = String.fromCharCode(97 + i);
    if (key(letter, { shift }) === null) continue;
    const input = { key: shift ? letter.toUpperCase() : letter, code: `Key${letter.toUpperCase()}`, shift, ctrl: false, meta: false, alt: false };
    const wall = wallKeyAction({ ...input, pageMode: false });
    if (letter === 'h') assert.equal(wall?.type, 'toggle-pan-tool');
    else assert.equal(wall, null, `${shift ? 'Shift+' : ''}${letter} on the wall`);
    for (const hasSelection of [true, false]) assert.equal(arrangeKeyAction({ ...input, hasSelection, cardOpen: false, inField: false }), null, `${letter} on boards`);
    assert.equal(partKeyAction(input), null, `${shift ? 'Shift+' : ''}${letter} on a part`);
  }
});

test('the drawing tools make only what the drawings file may hold; notes, stickies and sections are the notes layer’s', () => {
  const gate = toolGate(DRAWING_TOOLS);
  for (const type of ['text', 'shape', 'table', 'stroke', 'connector', 'group']) assert.ok(gate.item(type) && (DRAWING_TYPES as readonly string[]).includes(type));
  for (const type of ['sticky', 'section', 'mindmap', 'image', 'sticker']) assert.equal(gate.item(type), false);
  assert.deepEqual((['note', 'sticky', 'section', 'text', 'draw'] as const).map(isNoteTool), [true, true, true, false, false]);
});

test('new drawings start in the whiteboard’s red, so they read on a light and a dark screen', () => {
  const red = 'terracotta';
  assert.ok((INK_COLOURS as readonly string[]).includes(red));
  assert.deepEqual([CANVAS_STYLE.text.color, CANVAS_STYLE.shape.color, CANVAS_STYLE.connector.color, CANVAS_STYLE.line.color], [red, red, red, red]);
  assert.equal(CANVAS_STYLE.shape.fill, 'hollow');
  assert.equal(CANVAS_STYLE.sticky.color, null);
  // Big enough to read on a wall seen far out.
  assert.deepEqual([CANVAS_STYLE.text.size, CANVAS_STYLE.connector.weight, CANVAS_DRAW.width], ['xl', 4, 'thick']);
  assert.equal(strokeStyleOf(CANVAS_DRAW).color, red);
  assert.equal(strokeStyleOf({ ...CANVAS_DRAW, brush: 'highlighter' }).color, 'yellow');
});

test('Ctrl+Z takes back whichever came last: draw, move a board, draw', () => {
  // Drawing steps are numbered as they are made. An edit remembers the newest number there was when it was made.
  const edit = { id: 'move-1', after: 1 };
  assert.equal(undoTarget(edit, 2), 'draw');
  assert.equal(undoTarget(edit, 1), 'edit');
  assert.equal(undoTarget(null, 1), 'draw');
  assert.equal(undoTarget(null, null), 'none');
  // An edit before anything was drawn.
  assert.equal(undoTarget({ id: 'move-2', after: 0 }, 1), 'draw');
  assert.equal(undoTarget({ id: 'move-2', after: 0 }, null), 'edit');
});

test('an older drawing step is not newer than an edit because the steps between them were dropped', () => {
  // Line (1), text (2), Replace all. The replace changed the text, so step 2 is dropped and step 1 is the newest left.
  // Mutation: compare with `!==` instead of `>`: the line goes and the replace stays.
  assert.equal(undoTarget({ id: 'replace-1', after: 2 }, 1), 'edit');
  assert.equal(undoTarget({ id: 'replace-1', after: 2 }, null), 'edit');
  // Drawn after the replace: that goes first.
  assert.equal(undoTarget({ id: 'replace-1', after: 2 }, 3), 'draw');
});

test('an arrow between two screens or notes is the canvas’s own; any end on a drawing or a bare spot makes it a drawing', () => {
  const at = (x: number, y: number) => ({ x, y });
  const keys = (point: { x: number }) => (point.x < 100 ? 'a:home' : point.x < 200 ? 'a:shop' : null);
  assert.deepEqual(arrowEnds({ from: at(10, 0), to: at(150, 0) }, keys), { from: 'a:home', to: 'a:shop' });
  assert.equal(arrowEnds({ from: at(10, 0), to: at(50, 0) }, keys), null);
  assert.equal(arrowEnds({ from: at(10, 0), to: at(500, 0) }, keys), null);
  assert.equal(arrowEnds({ from: { item: 'shape_1' }, to: at(150, 0) }, keys), null);
});

test('a saved drawing reloads no screen', () => {
  assert.deepEqual(affectedSources({ kind: 'canvas', screens: [] }, ['drawings.json']), []);
});

test('a selection box: drawings inside it, unless it goes round a whole screen; then the screens, as before', () => {
  assert.equal(boxPicks({ drawings: 2, wholeScreens: 0 }), 'drawings', 'a box that only cuts into a screen to reach the drawings on it');
  assert.equal(boxPicks({ drawings: 2, wholeScreens: 1 }), 'screens');
  assert.equal(boxPicks({ drawings: 0, wholeScreens: 0 }), 'screens');
});
