// The design canvas's bottom row as data and rules (documentation/specs/rail-parity-and-canvas-tools.md, Part T): its
// tools, their letters, the colours a new drawing starts with, and whose turn it is on Ctrl or ⌘+Z. Pure.
//
// The row is the whiteboard's own bar given another list (`ToolSet`). Text, Pencil, Eraser, Shapes, Arrow and Table draw
// in `drawings.json`; Note, Sticky note and Section are the notes layer's and stay in `layout.json`.

import { DEFAULT_DRAW, type DrawState } from './board/draw-model.ts';
import { DEFAULT_TOOL_STYLE, type ToolStyle } from './board/tools/style.ts';
import { shortcutLetter, toolKeys } from './board/tools/tool-keys.ts';
import { ASK, SHAPES, type ToolDef, type ToolSet } from '../whiteboard/chrome/toolbar-model.ts';
import type { Palettes, ToolId } from '../whiteboard/chrome/port.ts';

type Point = { x: number; y: number };

const TOOLS: readonly ToolDef[] = [
  { id: 'select', label: 'Select', key: 'V', icon: 'cursor', edits: false },
  { id: 'hand', label: 'Hand', key: 'H', icon: 'hand', edits: false },
  { id: 'text', label: 'Text', key: 'T', icon: 'text', edits: true },
  { id: 'note', label: 'Note', key: 'N', icon: 'note', edits: true, options: false },
  { id: 'sticky', label: 'Sticky note', key: 'S', icon: 'sticky', edits: true, options: false },
  { id: 'section', label: 'Section', key: 'Shift+S', icon: 'section', edits: true, options: false },
  // P is Present on the canvas, so the pencil takes Shift.
  { id: 'draw', label: 'Pencil', key: 'Shift+P', icon: 'draw', edits: true },
  { id: 'eraser', label: 'Eraser', key: 'E', icon: 'eraser', edits: true },
  { id: 'shape', label: 'Shapes', key: 'R', icon: 'shape-rect', edits: true },
  { id: 'connector', label: 'Arrow', key: 'Shift+L', icon: 'route-straight', edits: true, options: false },
  { id: 'table', label: 'Table', key: 'Shift+T', icon: 'table', edits: true },
];

/** The tools that write drawings (`allowed` of the whiteboard's tools). */
export const DRAWING_TOOLS: ReadonlySet<ToolId> = new Set<ToolId>(['text', 'draw', 'eraser', 'shape', 'connector', 'table']);

export type NoteTool = 'note' | 'sticky' | 'section';
/** The tools whose item the notes layer makes. */
export const isNoteTool = (id: ToolId): id is NoteTool => id === 'note' || id === 'sticky' || id === 'section';

const only = (ids: readonly ToolId[], tools: readonly ToolDef[]): ToolId[] => ids.filter((id) => tools.some((tool) => tool.id === id));

/** `drawings` false: the service has no drawings (an older one), so only what the canvas had before is offered. */
export const canvasToolSet = (input: { drawings: boolean; insert: NonNullable<ToolSet['insert']> }): ToolSet => {
  const tools = input.drawings ? TOOLS : TOOLS.filter((tool) => !DRAWING_TOOLS.has(tool.id) || tool.id === 'connector');
  const rail = input.drawings ? (['select', 'text', 'sticky', 'draw', 'shape'] as const) : (['select', 'note', 'sticky', 'connector'] as const);
  return {
    label: 'Canvas tools',
    tools,
    rail: { narrow: only(rail, tools), regular: only(rail, tools), wide: only(['select', 'hand', ...rail.slice(1)], tools) },
    // O, D and Shift+R belong to no shape here: R takes the last one, the menu has the rest.
    shapes: SHAPES.map((shape) => ({ ...shape, key: '' })),
    connectors: [],
    ask: ASK,
    insert: input.insert,
  };
};

const LETTERS = toolKeys(canvasToolSet({ drawings: true, insert: { label: 'Add', icon: 'plus', entries: () => [], pick: () => undefined } }));

export type CanvasKeyAction = { kind: 'tool'; tool: ToolId } | { kind: 'ask' };

/** The tool a key picks on the canvas, or null: the key is the wall's, the boards' or nobody's. The caller has checked that nothing is being typed. */
export const canvasKeyAction = (input: { key: string; code: string; shift: boolean; ctrl: boolean; meta: boolean; alt: boolean; repeat: boolean }): CanvasKeyAction | null => {
  if (input.ctrl || input.meta || input.alt || input.repeat) return null;
  const letter = shortcutLetter(input.key, input.code);
  if (letter === '') return null;
  // The whiteboard's letter for a section works here too.
  if (letter === 'f' && !input.shift) return { kind: 'tool', tool: 'section' };
  const found = LETTERS.get(`${input.shift ? 'shift+' : ''}${letter}`);
  if (found === undefined) return null;
  return found.kind === 'ask' ? { kind: 'ask' } : { kind: 'tool', tool: found.tool };
};

/** The canvas's colours: a shape is red to begin with, so the shapes' colours have that red too, first. */
export const canvasPalettes = (palettes: Palettes): Palettes => ({ ...palettes, block: [...palettes.ink.filter((swatch) => swatch.name === RED), ...palettes.block] });

/** The board's red: it reads on light and dark screens, where ink that follows the app's theme would vanish on one of them. */
const RED = 'terracotta';

export const CANVAS_STYLE: ToolStyle = Object.freeze({
  ...DEFAULT_TOOL_STYLE,
  // A wall is mostly seen far out: words, arrows and lines start big enough to read there.
  text: { ...DEFAULT_TOOL_STYLE.text, color: RED, size: 'xl' },
  // Only the outline: a shape is mostly drawn round something on a screen.
  shape: { ...DEFAULT_TOOL_STYLE.shape, color: RED, fill: 'hollow' },
  connector: { ...DEFAULT_TOOL_STYLE.connector, color: RED, route: 'straight', weight: 4 },
  line: { ...DEFAULT_TOOL_STYLE.line, color: RED, weight: 4 },
}) as ToolStyle;

export const CANVAS_DRAW: DrawState = Object.freeze({ ...DEFAULT_DRAW, ink: RED, width: 'thick' });

/**
 * What one Ctrl or ⌘+Z takes back. `edit`: the last board edit of this view, with the newest number a drawing step had when it was
 * made (0 before the first); `drawn`: the number of the newest drawing step still there. Drawing steps made after the edit go
 * first, then the edit, then the rest. The numbers only grow, so an older step that is now the newest (the edit changed the drawing
 * of the one after it, which drops that step) is not taken for a new one.
 */
export const undoTarget = (edit: { id: string; after: number } | null, drawn: number | null): 'edit' | 'draw' | 'none' => {
  if (edit === null) return drawn === null ? 'none' : 'draw';
  return drawn !== null && drawn > edit.after ? 'draw' : 'edit';
};

/** Ctrl or ⌘+Z found nothing to take back, and steps the user made were dropped. */
export const STEPS_LOST_TEXT = 'Nothing left to undo. Steps on a drawing can’t be undone once Replace, the agent or another view has changed it.';

/**
 * What a selection box takes, when it holds this many drawings and this many screens whole. A screen is caught by touching it,
 * and most drawings lie on one, so a box round drawings that only cuts into the screen takes the drawings. Never both: they are
 * in two files and do not move together.
 */
export const boxPicks = (input: { drawings: number; wholeScreens: number }): 'drawings' | 'screens' => (input.drawings > 0 && input.wholeScreens === 0 ? 'drawings' : 'screens');

export type ArrowEndSpec = Point | { item: string };
/** The two boards or notes an arrow joins, when neither end is on a drawing or a bare spot; else null (it is a drawing). */
export const arrowEnds = (ends: { from: ArrowEndSpec; to: ArrowEndSpec }, keyAt: (point: Point) => string | null): { from: string; to: string } | null => {
  if ('item' in ends.from || 'item' in ends.to) return null;
  const from = keyAt(ends.from);
  const to = keyAt(ends.to);
  return from === null || to === null || from === to ? null : { from, to };
};
