// The port between the board editor and its chrome (WP-W1-E3): everything the toolbar, the formatting row, the page
// strip, the notices and the pin layer need to know (`ChromeState`) and everything they ask for (`ChromeActions`).
// The editor (board view, tools, the doc and its sync) fills the state and answers the actions; the chrome never
// reads the file, never writes it and never touches the canvas. In the visual harness a fake plays the editor.
//
// Nothing here is markup: titles, item text and reasons are agent-written data and reach the DOM only through
// `textContent` and attributes.

import type { StylePatch } from '../../model/board/tools/style.ts';
import type { TypedComment } from '../../../shared/artifact-types.ts';
import type { IconName } from '../../components/icons.ts';
import type { BoardConnectorRoute, BoardFont, BoardId, BoardItem, BoardOp, BoardWidgetKind } from '../../../shared/board/schema.ts';
import type { DrawState } from '../../model/board/draw-model.ts';
import type { MenuShape } from '../../model/board/shapes-menu-model.ts';
import { palettesFor } from './palettes.ts';

/** Where the board is drawn: the full-screen page, the rail (320 to 480 px) or the phone. */
export type BoardLayout = 'page' | 'rail' | 'phone';

/** `edit`: everything. `view`: the type registry's view mode, no control that changes the board. */
export type ChromeMode = 'edit' | 'view';

/** The tools the toolbar can pick. `note` is the design canvas's (its row, `ToolSet`); the whiteboard has no such tool. */
export type ToolId = 'select' | 'hand' | 'text' | 'sticky' | 'section' | 'shape' | 'connector' | 'mindmap' | 'table' | 'comment' | 'draw' | 'eraser' | 'stickers' | 'note';

/** What the Shapes tool draws: any shape of the menu (a kind, or a circle). */
export type ShapeChoice = MenuShape;
export type ConnectorChoice = 'connector' | 'line';

export type SaveState = { kind: 'saved' } | { kind: 'saving' } | { kind: 'waiting' } | { kind: 'failed'; reason: string };

/** One board page in menu order; `depth` is how far it is nested (0 to `BOARD_PAGE_DEPTH_MAX` - 1). */
export type PageEntry = { id: BoardId; title: string; depth: number };

/** One palette colour as a button shows it: the name the file stores, the words, and the CSS colour of its current rendering. */
export type Swatch = { name: string; label: string; css: string };

/** The two palettes (requirement spec "Colour palette"): blocks for stickies, shapes and sections; ink for text and lines. */
export type Palettes = { block: readonly Swatch[]; ink: readonly Swatch[] };

/**
 * What a clash was about, for the clash list. `kept`: the user removed the item and the agent changed it, so it is
 * still there. `not-applied`: a change of the user's no longer fits the board (a cap, a loop of sections) and was left out.
 */
export type ClashField = 'position' | 'size' | 'text' | 'style' | 'removed' | 'kept' | 'not-applied';
export type ClashEntry = { id: BoardId; label: string; fields: readonly ClashField[] };

export type ChromeNotice =
  /** The agent's change landed (AD-9). `undoable` is false once the notice's Undo ran or the base is gone. */
  | { kind: 'agent-change'; id: string; count: number; /** How many of `count` are new. */ added?: number; pageId: BoardId; pageTitle: string; clashes: readonly ClashEntry[]; undoable: boolean; prunedUndo: boolean }
  /** The agent's change was reverted item by item; the version before it can come back (`restore`). */
  | { kind: 'agent-undone'; id: string; count: number }
  /** Another Design Chamber view of the same board saved something on an item this view was changing. */
  | { kind: 'other-view'; id: string; clashes: readonly ClashEntry[] }
  | { kind: 'save-failed'; id: string; reason: string }
  /** The file does not parse or breaks the rules (AD-9). `line` is 1-based or null. */
  | { kind: 'broken-file'; id: string; reason: string; line: number | null; hasLastGood: boolean; canRestore: boolean }
  /** An item (or topic) the agent removed while it was typed in: `label` is what it was, `words` the start of what was typed. */
  | { kind: 'removed-editing'; id: string; label: string; words?: string }
  | { kind: 'newer-schema'; id: string }
  | { kind: 'info'; id: string; text: string; tone: 'info' | 'warning' };

/** What the selection holds, as the formatting row and the a11y tree need it. */
export type ChromeSelection = { items: readonly BoardItem[] };

export type ChromeState = {
  layout: BoardLayout;
  mode: ChromeMode;
  /** The rail's width or the page's, px: the toolbar picks its row from it (WB §9 "Rail at 320 px"). */
  width: number;
  tool: ToolId;
  shape: ShapeChoice;
  connector: ConnectorChoice;
  /** The brush, width and colour of the next stroke (absent: the defaults). */
  draw?: DrawState;
  /** How a new connector runs: straight, at right angles or curved (absent: right angles). */
  route?: BoardConnectorRoute;
  /** The sticker the Stickers tool places (absent: the first). */
  sticker?: string;
  pages: readonly PageEntry[];
  pageId: BoardId | null;
  selection: ChromeSelection;
  palettes: Palettes;
  canUndo: boolean;
  canRedo: boolean;
  /** 1 = 100%. */
  zoom: number;
  /** The ask bar is open, or holds an unsent message: the toolbar's button shows it. */
  ask?: { open: boolean; draft: boolean };
  save: SaveState;
  notices: readonly ChromeNotice[];
  /** Comments of this board (all pages); the pin layer shows the current page's. */
  comments: readonly TypedComment[];
  showPins: boolean;
  /** The board is open but has nothing on this page. */
  empty: boolean;
  /** The first board is still coming: the thumbnail holds the place. */
  loading: boolean;
  /** A picture of the board to hold the place while it loads (a blob or data URL the editor made). */
  thumbnailUrl: string | null;
  /** The board can't be changed right now (broken file, newer schema, an old version on show): the reason, or null. */
  readOnlyReason: string | null;
};

export type FormatChange =
  | { control: 'color'; value: string }
  | { control: 'size'; value: string }
  | { control: 'font'; value: BoardFont }
  | { control: 'align'; value: 'left' | 'center' | 'right' };

/**
 * A button an organising part (Link, Arrange) puts in the selected item's toolbar (WP-W5). The row draws it after its
 * own controls, joins it to the keyboard route (F6 and the arrows) and presses it with `run`. `disabled`: the reason
 * in words, shown on a button that stays reachable (aria-disabled) and said when it is pressed.
 */
export type ExtraControl = {
  /** Stable name of the button (`data-key`): the row keeps focus on it when it draws again. */
  key: string;
  /** The words on the button; empty for an icon only button. */
  text: string;
  /** What a screen reader says. */
  aria: string;
  title?: string;
  icon?: IconName;
  /** The button opens a menu or a small dialog. */
  popup?: 'menu' | 'dialog';
  disabled?: string | null;
  /** Pressed: the control is on (a linked item). */
  pressed?: boolean;
  run: (anchor: HTMLElement) => void;
};

export type ChromeActions = {
  /** Controls the organising parts add to the selected item's toolbar, for the items selected now. */
  extraControls?: (items: readonly BoardItem[]) => ExtraControl[];
  /** A passing sentence in the notices band (a control that can't act says why). */
  say?: (text: string) => void;
  setTool: (tool: ToolId, option?: ShapeChoice | ConnectorChoice) => void;
  /** Change the next stroke's brush, width or colour (names the board offers; anything else is ignored). */
  setDraw?: (patch: Partial<{ brush: string; width: string; color: string }>) => void;
  /** Change how new connectors run, and the selected connectors with them. */
  setRoute?: (route: BoardConnectorRoute) => void;
  /** The Stickers tool places this sticker next. */
  pickSticker?: (name: string) => void;
  /** Swap the selected shapes for another shape of the menu (one undo step). */
  swapShape?: (choice: ShapeChoice) => void;
  undo: () => void;
  redo: () => void;
  /** `at`: a point in board-surface px the zoom keeps still (a folded pin's spot); the view's centre when absent. */
  zoomBy: (factor: number, at?: { x: number; y: number }) => void;
  zoomTo: (scale: number) => void;
  fit: (what: 'page' | 'all' | 'selection') => void;
  selectPage: (id: BoardId) => void;
  addPage: () => void;
  renamePage: (id: BoardId, title: string) => void;
  deletePage: (id: BoardId) => void;
  /** Reorder: one place earlier or later among its siblings (the click alternative to dragging a tab). */
  movePage: (id: BoardId, direction: 'earlier' | 'later') => void;
  /** One undo step from the formatting row. */
  applyOps: (ops: BoardOp[], label: string) => void;
  /** A style of the selection that the next new item takes too (a connector's arrows, dashes and thickness). */
  applyStyle?: (patch: StylePatch) => void;
  /** Type the label of this connector. */
  editLabel?: (id: BoardId) => void;
  /** The ask bar opens with the board chip; the editor knows what the selection or view holds. */
  askAgent: () => void;
  /** The toolbar's Ask the agent: open the ask bar, or close it. */
  toggleAsk: () => void;
  /** A pin was pressed: the existing comment card or drawer opens. */
  openComment: (id: string) => void;
  retrySave: () => void;
  /** Notice actions (AD-9). `id` is the notice's id; `clash` the item id for one clash. */
  showChange: (noticeId: string) => void;
  undoAgentChange: (noticeId: string) => void;
  /** Put the user's values back for one clash, or for all of them when `itemId` is null. One undo step. */
  useMine: (noticeId: string, itemId: BoardId | null) => void;
  askToFix: (noticeId: string) => void;
  restoreLastGood: (noticeId: string) => void;
  putBack: (noticeId: string) => void;
  /** Every waiting "removed while you were editing" item back with its words, then Discard all for the words. */
  putBackAll: () => void;
  discardAllTyped: () => void;
  /** Redo in the "changes are undone" notice: the agent's changes back as one undo step; the notice goes. */
  redoAgentChange: (noticeId: string) => void;
  dismissNotice: (noticeId: string) => void;
  /** The selection bar on a touch screen: Duplicate and Delete what is selected, each one undo step. */
  duplicateSelection: () => void;
  deleteSelection: () => void;
  /** The keyboard goes to the board (a tool that makes an item was picked: Enter then makes it in the middle). */
  focusBoard: () => void;
  /** Insert, Picture or video: the file picker opens (called inside the click, so the browser lets it). Absent: no Insert menu entry. */
  insertMedia?: () => void;
  /** Insert, Diagram or outline: the box for pasted or opened Mermaid and outlines. Absent: no entry. */
  insertDiagram?: () => void;
  /** Insert, Emoji: put this emoji in the middle of the board, selected (one undo step). Absent: no Emoji entry in the Insert menu. */
  placeEmoji?: (char: string) => void;
  /** Insert, Template: the template picker opens. Absent: no Template entry. */
  insertTemplate?: () => void;
  /** Insert, Counter, Checklist or Timer: put one in the middle of the board, selected. Absent: no widget entries. */
  insertWidget?: (kind: BoardWidgetKind) => void;
  /** Replace file on the selected picture or video: the file picker opens (inside the click), the new file takes its place. */
  replaceMedia?: (id: BoardId) => void;
  /** Crop on the selected picture (the click alternative to a double-click). */
  cropMedia?: (id: BoardId) => void;
  /** The rail's read-only board: open the full-screen page on this board. Absent where there is no such page. */
  openInPage?: () => void;
};

/** The size of what the chrome shows pins over: the board view (it owns the camera and the item frames). */
export type PinHost = {
  /** Board-unit point to board-surface px. */
  toScreen: (world: { x: number; y: number }) => { x: number; y: number };
  /** An item's frame now (rotated box), or undefined when it is not on this page. */
  itemFrame: (id: string) => { x: number; y: number; w: number; h: number; rotation: number } | undefined;
  scale: () => number;
};

/** What a fresh chrome shows until the editor says which rendering the board is in (`palettesFor(view.scheme())`). */
export const DEFAULT_PALETTES: Palettes = palettesFor('light');
