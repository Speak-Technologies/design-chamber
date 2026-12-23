// The port the rest of the whiteboard editor uses (WP-W1-E1 for E2 tools and E3 chrome): a `BoardView` draws one
// board page on the canvas and turns input into selection changes and board operations. It never writes anything:
// changes leave through the callbacks, and the doc's next page comes back through `setPage`.

import type { BoardGrid, BoardItem, BoardOp, BoardPage } from '../../../shared/board/schema.ts';
import type { Camera } from '../../model/board/camera.ts';
import type { Box, Frame, Point } from '../../model/board/geometry.ts';
import type { PointerKind } from '../../model/board/gesture.ts';
import type { HitResult } from '../../model/board/hit.ts';
import type { ScenePort } from './scene-port.ts';

/** A pointer as a tool sees it: surface px and board units. */
export type BoardPointer = {
  id: number;
  kind: PointerKind;
  button: number;
  buttons: number;
  screen: Point;
  world: Point;
  shift: boolean;
  alt: boolean;
  /** Ctrl on Windows and Linux, Cmd on macOS. */
  mod: boolean;
  pressure: number;
  time: number;
  /** Board-unit points since the last event, oldest first (smooth strokes). */
  coalesced: Point[];
  /** The pressure of each point of `coalesced` (same length), where the device reports one. Absent: use `pressure`. */
  pressures?: number[];
};

/**
 * A tool's hook into the board (WP-W1-E2). `down` returns true to take the gesture; `move`, `up` and `cancel` then
 * come to it until the pointer is released. Panning (Space, the middle button, two fingers, a touch near a pen)
 * never reaches a tool.
 */
export type BoardTool = {
  id: string;
  /** CSS cursor while idle over the board. */
  cursor?: string;
  down: (p: BoardPointer, view: BoardView) => boolean;
  move?: (p: BoardPointer, view: BoardView) => void;
  up?: (p: BoardPointer, view: BoardView) => void;
  cancel?: (view: BoardView) => void;
  hover?: (p: BoardPointer | null, view: BoardView) => void;
  /** Draw on the active layer. `ctx` is in surface px; map board points with `view.toScreen`. */
  drawOverlay?: (ctx: CanvasRenderingContext2D, view: BoardView) => void;
  /** Keys before the board's own; true when used. */
  key?: (event: KeyboardEvent, view: BoardView) => boolean;
};

/**
 * Handles the Select tool shows on the selection that start a gesture of their own (a connect dot, a connector's end
 * handle). Asked before the Select tool while it is the view's tool.
 */
export type BoardGrab = {
  /** The tool that takes this press, or null to leave it to Select. */
  take: (p: BoardPointer, view: BoardView) => BoardTool | null;
  /** The cursor over a handle, or null. */
  hover: (p: BoardPointer | null, view: BoardView) => string | null;
  /** Draw the handles on the active layer (surface px). Not called while a gesture moves things. */
  draw: (ctx: CanvasRenderingContext2D, view: BoardView) => void;
};

export type BoardOpLabel = 'move' | 'resize' | 'rotate' | 'nudge';

export type BoardViewCallbacks = {
  /** One transaction (one undo step): a drag, a resize, a turn, a nudge. */
  onOps?: (ops: BoardOp[], label: BoardOpLabel) => void;
  onSelectionChange?: (ids: readonly string[]) => void;
  onCameraChange?: (camera: Camera) => void;
  /** Delete or Backspace with a selection: the unlocked ids. */
  onDelete?: (ids: readonly string[]) => void;
  /** Ctrl/Cmd+D (offset 24, 24) or an Alt-drag (offset where it was dropped). */
  onDuplicate?: (ids: readonly string[], offset: { dx: number; dy: number }) => void;
  /** A double-click on an item, or a tap on the one selected item (touch): edit it. */
  onActivate?: (id: string, world: Point) => void;
  /** Right click, or a touch long press. */
  onContextMenu?: (at: { screen: Point; world: Point; id: string | null }) => void;
  /** These were asked for (a selection made here, in Find, in Layers) while something is held back: show them now. */
  onReach?: (ids: readonly string[]) => void;
  /** The host's theme went light or dark: the board redrew in the other rendering of its palette (the colour picker follows). */
  onSchemeChange?: (scheme: 'light' | 'dark') => void;
};

/** What the canvas draws for a picture or a video's poster now (the media layer's answer, never a URL from the file). */
export type PictureDraw =
  | { kind: 'image'; image: CanvasImageSource; width: number; height: number }
  /** Not read yet: the tinted box with its name. */
  | { kind: 'loading' }
  /** The file is gone: a calm box that says which file. */
  | { kind: 'missing' }
  /** The file is there but can't be shown (not a picture this build reads). */
  | { kind: 'broken' };

/** Where the canvas gets pictures (W2 media layer). Asking starts the read; `mediaChanged` says when to draw again. */
export type PictureSource = {
  /** A picture at about `screenPx` device pixels wide: the best level ready now (a sharper one is fetched meanwhile). */
  picture: (rel: string, screenPx: number) => PictureDraw;
  /** A video's poster frame. */
  poster: (rel: string) => PictureDraw;
};

export type BoardViewOptions = BoardViewCallbacks & {
  /** The scene behind the canvas (default: the shared scene, `board-scene.ts`); a test may give another. */
  scene?: ScenePort;
  /** Pictures and posters (absent: every picture is its placeholder box). */
  media?: PictureSource;
  /** The height the bars floating over the board take at its top and foot (px), so Fit shows nothing under them. */
  clearance?: () => { top: number; bottom: number };
  /** A clear layer over other content: no background and no grid (default: the board paints both). */
  transparent?: boolean;
  /** Share another surface's input instead of owning it (default: the board owns every press, wheel and its camera). */
  input?: SharedBoardInput;
};

/**
 * The board as a layer over a surface that has its own presses, wheel and camera (the design canvas's wall). The board
 * listens on that surface and takes a press only when `wants` says so. Two fingers, the wheel, Ctrl+wheel, the middle
 * button and Space always stay the surface's, and so does the camera: the board follows `setCamera` and never fits.
 */
export type SharedBoardInput = {
  /** The surface; the board's host must be inside it. */
  target: HTMLElement;
  /** Whether the board takes the press, double click, menu or hover here. `at`: surface px, for `BoardView.catches`. */
  wants: (at: Point, event: PointerEvent | MouseEvent) => boolean;
  /** The board would like to bring something into view (a new shape, the text being typed): move the surface's camera. */
  moveCamera?: (camera: Camera) => void;
};

export type BoardViewStats = {
  /** The time each of the last frames took to draw, ms, oldest first (at most 600). */
  frames: number[];
  /** Frames drawn since the view was made. */
  frameTotal: number;
  /** Gaps between the last animation frames, ms. */
  intervals: number[];
  tiles: { tiles: number; drawn: number; lastTileMs: number; maxTileMs: number };
  items: number;
  /** Items whose box is in view now. */
  visible: number;
  level: number;
  dpr: number;
};

export type BoardView = {
  /** The focusable board surface (E3 sets its role and label). */
  element: HTMLElement;
  /** A layer over the canvas for DOM the board needs (text editor, pins); `pointer-events: none` unless a child opts in. */
  domLayer: HTMLElement;
  setPage: (page: BoardPage, options?: { grid?: BoardGrid; readOnly?: boolean }) => void;
  page: () => BoardPage | null;
  camera: () => Camera;
  /** `now`: draw in this same frame, so a layer over other content never trails it (call it from the frame that moves that content). */
  setCamera: (camera: Camera, options?: { animate?: boolean; now?: boolean }) => void;
  zoomBy: (factor: number, at?: Point) => void;
  /** `clear`: px at the top and bottom of the view that something floats over, kept free of what is fitted. */
  fit: (what: 'page' | 'all' | 'selection', clear?: { top: number; bottom: number }) => void;
  /** The floating bars have just been drawn: a page that has only just opened is fitted clear of them. */
  refitOpen: () => void;
  selection: () => readonly string[];
  setSelection: (ids: readonly string[]) => void;
  setTool: (tool: BoardTool | 'select' | 'hand') => void;
  tool: () => string;
  /** The item whose text editor is open: the canvas leaves its text out. */
  setEditing: (id: string | null) => void;
  setReadOnly: (readOnly: boolean) => void;
  /**
   * Watch the agent build: items and topics not drawn yet. Everything else is as if they were: the page, places, routes,
   * export. They can't be hit, and an id the page does not have yet may be held before the page that brings it. An item
   * no longer held fades in. View state only: never written, never the file's `hidden`.
   */
  setHeld?: (ids: ReadonlySet<string>) => void;
  isHeld?: (id: string) => boolean;
  /** All of them: another set whenever it changes, so what is worked out from it can be kept until then. */
  held?: () => ReadonlySet<string>;
  /** The user went to one of these by a way of their own (a mind map topic): show it now. */
  reach?: (ids: readonly string[]) => void;
  /** Which rendering of the palette the board is drawn in now (follows the host theme). */
  scheme: () => 'light' | 'dark';
  item: (id: string) => BoardItem | undefined;
  itemFrame: (id: string) => Frame | undefined;
  /** A gesture is moving or shaping this item: it is drawn somewhere else than `itemFrame` says. */
  moving?: (id: string) => boolean;
  /** A connector's drawn end points, `from` then `to`. */
  lineEnds?: (id: string) => readonly [Point, Point] | undefined;
  /** The box behind a connector's label, where it is drawn. */
  labelBox?: (id: string) => Box | undefined;
  /** The path a connector is drawn along. */
  linePath?: (id: string) => readonly Point[] | undefined;
  /** The items wholly inside a box (board units), as a drag box takes them: locked and hidden ones are left out. */
  inBox?: (box: Box) => string[];
  hitTest: (screen: Point) => HitResult | null;
  /** Whether a press at `screen` would do something here: a tool is on, or an item, a handle or a connect dot is under it. */
  catches?: (screen: Point, event?: PointerEvent | MouseEvent) => boolean;
  toWorld: (screen: Point) => Point;
  toScreen: (world: Point) => Point;
  /** Redraw the active layer (a tool's overlay changed). */
  requestOverlay: () => void;
  /** Add handles to the selection (see `BoardGrab`). Returns the way to take them away. */
  addGrab?: (grab: BoardGrab) => () => void;
  /**
   * Draw this version of an item instead of the saved one while a gesture shapes it (null: the saved one again).
   * `keep`: it was just saved, so keep showing it until the changed page arrives.
   */
  previewItem?: (item: BoardItem | null, keep?: boolean) => void;
  /** Redraw everything (fonts loaded, the scene's palette changed). */
  redraw: () => void;
  /**
   * Draw on the active layer after the selection and the tool's overlay, whatever the tool (a mind map's focused topic,
   * its slide while it tidies up). `ctx` is in surface px, as for `BoardTool.drawOverlay`. Returns the way to stop.
   */
  addOverlay?: (draw: (ctx: CanvasRenderingContext2D) => void) => () => void;
  /** Build these items' scenes again although the items did not change (what the scene draws for them did). */
  refresh?: (ids: readonly string[]) => void;
  /**
   * Run `fn` after each frame the view draws. The view draws only when something changed (the camera, the page, its
   * size, the theme, the fonts), so what sits over the board (the text field) follows it with no frame loop of its
   * own. Returns the way to stop.
   */
  onFrame: (fn: () => void) => () => void;
  /** The media layer has a new picture or poster for these files: the tiles under the items that show them redraw. */
  mediaChanged?: (rels: readonly string[]) => void;
  /** The board's size in px as the view last measured it (kept from its own resize watch, so asking costs no layout). */
  size?: () => { width: number; height: number };
  stats: () => BoardViewStats;
  dispose: () => void;
};
