// What the bottom toolbar holds, per layout and mode (WB §9 "Host tokens by surface"; requirement spec "Bottom
// toolbar", "Rail"). One table says each tool's words, key and icon; `toolbarPlan` picks which tools sit in the row and
// which go under "More tools" for a width; `viewTools` is the short list a `view` mount keeps. Pure.
//
// Keys follow the requirement spec's shortcut table (S sticky, F section, R shape, Shift+L connector, L line, M mind
// map, Shift+T table, C comment, A ask). The key handler itself belongs to the tools (WP-W1-E2); this table only names them in tooltips.

import type { IconName } from '../../components/icons.ts';
import type { BoardLayout, ChromeMode, ConnectorChoice, ShapeChoice, ToolId } from './port.ts';

export type ToolDef = {
  id: ToolId;
  label: string;
  /** The key, as written in a tooltip ("V", "Shift+L"). */
  key: string;
  icon: IconName;
  /** A tool that changes the board: a `view` mount leaves it out. */
  edits: boolean;
};

export const TOOLS: readonly ToolDef[] = Object.freeze([
  { id: 'select', label: 'Select', key: 'V', icon: 'cursor', edits: false },
  { id: 'hand', label: 'Hand', key: 'H', icon: 'hand', edits: false },
  { id: 'text', label: 'Text', key: 'T', icon: 'text', edits: true },
  { id: 'sticky', label: 'Sticky note', key: 'S', icon: 'sticky', edits: true },
  { id: 'section', label: 'Section', key: 'F', icon: 'section', edits: true },
  { id: 'shape', label: 'Shapes', key: 'R', icon: 'shape-rect', edits: true },
  { id: 'connector', label: 'Connector', key: 'Shift+L', icon: 'connector', edits: true },
  { id: 'mindmap', label: 'Mind map', key: 'M', icon: 'mindmap', edits: true },
  { id: 'table', label: 'Table', key: 'Shift+T', icon: 'table', edits: true },
  { id: 'comment', label: 'Comment', key: 'C', icon: 'comment', edits: true },
]);

/** Insert is not a tool: it opens a menu with Picture or video (the file picker) and Table. */
export const INSERT = Object.freeze({ label: 'Insert', icon: 'image' as IconName, picture: 'Picture or video…' });

/** Ask the agent is not a tool: it opens the ask bar. */
export const ASK = Object.freeze({ label: 'Ask the agent', key: 'A', icon: 'sparkle' as IconName });

export const toolDef = (id: ToolId): ToolDef => TOOLS.find((tool) => tool.id === id) ?? TOOLS[0] ?? { id: 'select', label: 'Select', key: 'V', icon: 'cursor', edits: false };

export type ShapeDef = { id: ShapeChoice; label: string; key: string; icon: IconName };
export const SHAPES: readonly ShapeDef[] = Object.freeze([
  { id: 'rect', label: 'Rectangle', key: 'R', icon: 'shape-rect' },
  { id: 'rounded', label: 'Rounded rectangle', key: 'Shift+R', icon: 'shape-rounded' },
  { id: 'ellipse', label: 'Ellipse', key: 'O', icon: 'shape-ellipse' },
  { id: 'diamond', label: 'Diamond', key: 'D', icon: 'shape-diamond' },
]);

export type ConnectorDef = { id: ConnectorChoice; label: string; key: string; icon: IconName };
export const CONNECTORS: readonly ConnectorDef[] = Object.freeze([
  { id: 'connector', label: 'Connector', key: 'Shift+L', icon: 'connector' },
  { id: 'line', label: 'Line', key: 'L', icon: 'line' },
]);

export const shapeDef = (id: ShapeChoice): ShapeDef => SHAPES.find((shape) => shape.id === id) ?? SHAPES[0] ?? { id: 'rect', label: 'Rectangle', key: 'R', icon: 'shape-rect' };
export const connectorDef = (id: ConnectorChoice): ConnectorDef => CONNECTORS.find((entry) => entry.id === id) ?? CONNECTORS[0] ?? { id: 'connector', label: 'Connector', key: 'Shift+L', icon: 'connector' };

/** "Sticky note (S)", or with Cmd for a Mac key. Keys that start with Shift keep their spelling. */
export const hintOf = (label: string, key: string): string => `${label} (${key})`;

/** Narrow rails: below this the row keeps the tools a thumb reaches first (WB §9). */
export const RAIL_NARROW = 360;
/** Wide rails: from here Shapes and Connector join the row. */
export const RAIL_WIDE = 440;

export type ToolbarPlan = {
  /** In the row, in order. */
  row: readonly ToolId[];
  /** Under "More tools", in order. Empty: no More button. */
  more: readonly ToolId[];
};

const PAGE_ORDER: readonly ToolId[] = Object.freeze(['select', 'hand', 'text', 'sticky', 'section', 'shape', 'connector', 'mindmap', 'table', 'comment']);

/**
 * The row for a width. The page keeps every tool. The rail and the phone keep Select, Hand, Sticky and Text; at 480 px
 * Shapes and Connector join; below 360 px only Select and Sticky stay and Hand, Text and the rest go under More tools.
 * A `view` mount keeps Select and Hand and nothing that changes the board.
 */
export const toolbarPlan = (layout: BoardLayout, width: number, mode: ChromeMode): ToolbarPlan => {
  if (mode === 'view') return { row: ['select', 'hand'], more: [] };
  if (layout === 'page') return { row: PAGE_ORDER, more: [] };
  const row: ToolId[] = width < RAIL_NARROW ? ['select', 'sticky'] : width < RAIL_WIDE ? ['select', 'hand', 'sticky', 'text'] : ['select', 'hand', 'sticky', 'text', 'shape', 'connector'];
  const more = PAGE_ORDER.filter((id) => !row.includes(id));
  return { row, more };
};

/** The toolbar's accessible name and the sentence a screen reader gets when a tool is picked. */
export const toolAnnouncement = (id: ToolId, option?: ShapeChoice | ConnectorChoice): string => {
  if (id === 'shape') return `${shapeDef((option as ShapeChoice | undefined) ?? 'rect').label} tool. Click or drag on the board to draw it.`;
  if (id === 'connector') return `${connectorDef((option as ConnectorChoice | undefined) ?? 'connector').label} tool. Drag from one item to another.`;
  const hints: Record<ToolId, string> = {
    select: 'Select tool. Click an item to select it.',
    hand: 'Hand tool. Drag the board to move around it.',
    text: 'Text tool. Click the board to type.',
    sticky: 'Sticky note tool. Click the board to add a note.',
    section: 'Section tool. Drag to draw a section.',
    shape: '',
    connector: '',
    mindmap: 'Mind map tool. Click the board to start a map, then press Tab to add a branch.',
    table: 'Table tool. Click the board to add a table, then type in its cells.',
    comment: 'Comment tool. Click an item, or two corners of an area, to pin a comment there. Or select items and press Enter.',
  };
  return hints[id];
};

/** The zoom control's label: whole percent, never "0%". */
export const zoomLabel = (scale: number): string => `${Math.max(1, Math.round(scale * 100))}%`;

/** Whether a tool is the one on show (the shape and connector buttons show the last choice). */
export const isActiveTool = (current: ToolId, id: ToolId): boolean => current === id;
