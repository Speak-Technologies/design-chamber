// The tool list as an input (rail-parity-and-canvas-tools.md, "How the whiteboard's code is reused"): the design canvas
// gives the toolbar, the key table and the formatting row its own tools, order and key labels, and the whiteboard's own
// list is only the default. Each test names what it protects.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { toolGate } from '../../../src/ui/model/board/tools/allowed.ts';
import { toolKeyAction, toolKeys, toolKeyTable, type ToolKeyInput } from '../../../src/ui/model/board/tools/tool-keys.ts';
import { optionTool } from '../../../src/ui/whiteboard/chrome/tool-options.ts';
import { BOARD_TOOL_SET, connectorDef, rowFolds, SHAPES, shapeDef, shapeTileKeys, toolbarPlan, toolDef, TOOLS, type ToolSet } from '../../../src/ui/whiteboard/chrome/toolbar-model.ts';
import { TILE_KEYS } from '../../../src/ui/model/board/shapes-menu-model.ts';

/** A list shaped like the design canvas's row. */
const canvas: ToolSet = {
  label: 'Canvas tools',
  tools: [
    { id: 'select', label: 'Select', key: 'V', icon: 'cursor', edits: false },
    { id: 'hand', label: 'Hand', key: 'H', icon: 'hand', edits: false },
    { id: 'text', label: 'Text', key: 'T', icon: 'text', edits: true },
    { id: 'note', label: 'Note', key: 'N', icon: 'text', edits: true },
    { id: 'sticky', label: 'Sticky', key: 'S', icon: 'sticky', edits: true },
    { id: 'draw', label: 'Pencil', key: 'Shift+P', icon: 'draw', edits: true },
    { id: 'shape', label: 'Shapes', key: 'R', icon: 'shape-rect', edits: true },
    { id: 'connector', label: 'Arrow', key: 'Shift+L', icon: 'connector', edits: true, options: false },
  ],
  rail: { narrow: ['select', 'text', 'sticky', 'draw', 'shape'], regular: ['select', 'text', 'sticky', 'draw', 'shape'], wide: ['select', 'hand', 'text', 'note', 'sticky', 'draw', 'shape'] },
  shapes: SHAPES.map((shape) => ({ ...shape, key: '' })),
  connectors: [],
  ask: { label: 'Ask the agent', key: 'A', icon: 'sparkle' },
};

const press = (letter: string, shift = false): ToolKeyInput => ({ key: shift ? letter.toUpperCase() : letter, code: `Key${letter.toUpperCase()}`, shift, ctrl: false, meta: false, alt: false, typing: false, composing: false, repeat: false });

test('a tool list of its own decides the row, its order and what goes under More tools, at every width', () => {
  assert.deepEqual(toolbarPlan('page', 1400, 'edit', canvas), { row: canvas.tools.map((tool) => tool.id), more: [] });
  assert.deepEqual(toolbarPlan('rail', 320, 'edit', canvas), { row: ['select', 'text', 'sticky', 'draw', 'shape'], more: ['hand', 'note', 'connector'] });
  assert.deepEqual(toolbarPlan('rail', 480, 'edit', canvas), { row: ['select', 'hand', 'text', 'note', 'sticky', 'draw', 'shape'], more: ['connector'] });
  assert.deepEqual(toolbarPlan('page', 1400, 'view', canvas), { row: ['select', 'hand'], more: [] });
});

test('with no list given the plan is the whiteboard’s own', () => {
  for (const [layout, width] of [['page', 1400], ['rail', 320], ['rail', 400], ['rail', 480], ['phone', 390]] as const) assert.deepEqual(toolbarPlan(layout, width, 'edit'), toolbarPlan(layout, width, 'edit', BOARD_TOOL_SET));
  assert.deepEqual(BOARD_TOOL_SET.tools, TOOLS);
  assert.ok(!TOOLS.some((tool) => tool.id === 'note'), 'the whiteboard has no Note tool');
});

test('names and key labels come from the list given: the pencil is Shift+P, an arrow has no menu of its own', () => {
  assert.equal(toolDef('draw', canvas).label, 'Pencil');
  assert.equal(toolDef('draw', canvas).key, 'Shift+P');
  assert.equal(toolDef('draw').label, 'Draw');
  assert.equal(connectorDef('connector', canvas).label, 'Arrow');
  assert.equal(connectorDef('line').label, 'Line');
  // A shape with no letter of its own answers to the tool's: the last shape used.
  assert.equal(shapeDef('diamond', canvas).key, 'R');
  assert.equal(shapeDef('diamond').key, 'D');
  assert.equal(shapeDef('star', canvas).key, 'R');
});

test('the shape menu only names letters that work', () => {
  assert.deepEqual(shapeTileKeys(BOARD_TOOL_SET), TILE_KEYS);
  assert.deepEqual(shapeTileKeys(canvas), {});
});

test('the key table follows the list: P is free for Present, Shift+P draws, D and L do nothing', () => {
  const table = toolKeys(canvas);
  assert.equal(toolKeyAction(press('p'), table), null);
  assert.deepEqual(toolKeyAction(press('p', true), table), { kind: 'tool', tool: 'draw' });
  assert.deepEqual(toolKeyAction(press('n'), table), { kind: 'tool', tool: 'note' });
  assert.deepEqual(toolKeyAction(press('l', true), table), { kind: 'tool', tool: 'connector' });
  for (const letter of ['d', 'o', 'l', 'm', 'c']) assert.equal(toolKeyAction(press(letter), table), null, letter);
  assert.deepEqual(toolKeyAction(press('a'), table), { kind: 'ask' });
  // The default is untouched.
  assert.deepEqual(toolKeyAction(press('p')), { kind: 'tool', tool: 'draw' });
  assert.deepEqual([...toolKeys(BOARD_TOOL_SET)], [...toolKeyTable()]);
});

test('the formatting row shows a tool’s options only where the list says it has them', () => {
  assert.equal(optionTool('draw', canvas), 'draw');
  assert.equal(optionTool('connector', canvas), 'select', 'the canvas arrow has no route');
  assert.equal(optionTool('connector', BOARD_TOOL_SET), 'connector');
  assert.equal(optionTool('draw', BOARD_TOOL_SET), 'draw');
});

test('a gate with no list offers everything; with one, only its tools, always Select and Hand, and the items they make', () => {
  const open = toolGate(undefined);
  for (const tool of TOOLS) assert.ok(open.tool(tool.id), tool.id);
  assert.ok(open.item('mindmap') && open.item('image') && open.extras);
  const gate = toolGate(new Set(['text', 'shape', 'table', 'draw', 'eraser']));
  for (const id of ['select', 'hand', 'text', 'shape', 'table', 'draw', 'eraser'] as const) assert.ok(gate.tool(id), id);
  for (const id of ['sticky', 'section', 'mindmap', 'stickers', 'comment', 'connector', 'note'] as const) assert.ok(!gate.tool(id), id);
  assert.ok(gate.item('text') && gate.item('stroke') && gate.item('table'));
  assert.ok(!gate.item('mindmap') && !gate.item('sticky') && !gate.item('image') && !gate.item('sticker'));
  assert.ok(!gate.extras, 'no emoji or widget: no tool of the list makes them');
});

test('a list with a full row folds in a rail: its own Insert goes under More tools below 440 px, Ask is its icon below 360 px', () => {
  const full: ToolSet = { ...canvas, insert: { label: 'Add', icon: 'plus', entries: () => [], pick: () => undefined } };
  assert.deepEqual(rowFolds('rail', 320, full), { insert: true, ask: true });
  assert.deepEqual(rowFolds('rail', 400, full), { insert: true, ask: false });
  assert.deepEqual(rowFolds('rail', 480, full), { insert: false, ask: false });
  assert.deepEqual(rowFolds('page', 1400, full), { insert: false, ask: false });
  // The whiteboard's own row is as it was at every width.
  for (const width of [320, 400, 480]) assert.deepEqual(rowFolds('rail', width, BOARD_TOOL_SET), { insert: false, ask: false });
});
