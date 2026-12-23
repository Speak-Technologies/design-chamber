// The artboards: one `Board` per screen × viewport (a single board on a page). Owns the layout,
// each board's DOM (frame, placeholder, label, hover outline), the frame slots, loading and
// unloading frames by the live budget, and the saved-version compare frame.
//
// `paintLabel` is the one place an artboard's status (loading, not written, blocked files, the
// saved version on show) is rendered.
//
// The Present stage (`presentation: 'present'`) never blanks between screens: the screen that was on show stays over the
// new one until that one is ready, then fades out (120 ms, none under reduced motion), and the next and previous screens
// wait loaded out of sight, within the wall's live budget, so most moves swap at once. A screen that waited while the design's
// saved page data changed is loaded again as it comes on stage (the old one stays up meanwhile), and one that has never been
// on stage cannot change that data (`../model/present-data-model.ts`).
//
// Phase 2 directions (§6.3): screens the agent marked as directions of another screen draw as one row,
// Current first, all at one viewport, under a header ("Pricing · 3 directions", Show at, ⋯). The page
// and the rail of a computer or tablet keep them on one line, a phone lays them out as a 2×2 grid (`directionColumns`). Each written board
// carries "Keep this one" (a button where the label has room, else a ⋯ menu item); the press is only reported.
//
// Flow rows (documentation/specs/flow-rows-technical.md §3.4): the steps of one flow draw as one numbered line, left to
// right, at one size, under a header ("Checkout · 4 steps", Show at, ⋯) built like a direction row's. Chevrons in the
// labels layer sit in the gaps between steps and hide when the gap is too small on screen. Every step's label carries ⋯;
// only the first step's label drags the flow. A flow whose step has directions is paused: its steps are ordinary rows and
// that step's direction header says so in a muted line.
//
// Row groups (documentation/specs/row-marks-technical.md §3.4): screens the agent set side by side draw as one row at one size
// under a header ("Home · 3 screens", Show at, ⋯) built like a flow's. Labels carry the screen title only: no number, no
// chevron, no Keep. The page and the rail of a computer or tablet keep one line (or wrap at the row's `rowColumns`), a phone wraps at 2 per line. Every member's
// label carries ⋯; only the first member's label drags the row. A row whose member has directions is paused like a flow.

import { mountSelect, mountSpinner, type SelectHandle } from '@openchamber/sdk/ui';

import { trackPins } from '../../guest/anchoring.ts';
import { stallSentence } from '../../guest/frame-trace.ts';
import { artboardBox, layoutWall, unionBoxes, type Box, type WallArtboard, type WallLayout as AgentLayout } from '../../guest/camera.ts';
import { artboardIdOf, type FrameToPageMessage } from '../../shared/bridge-protocol.ts';
import { ARTBOARD_LABEL_HEIGHT, FRAME_UNLOAD_MARGIN, PAGE_FILL_VIEWPORT_ID, WALL_GAP } from '../../shared/limits.ts';
import type { Comment, Screen, Viewport } from '../../shared/types.ts';
import { emptyRowGroups, planWall, rowScreenIdsOf, type FlowRowPlan, type RowGroupPlan, type WallPlan } from '../../shared/wall-rows.ts';
import { boardKeyOf, placeBoards, unitKeyOf, unitsOf, type PlaceBox, type PlacedBoard, type Placement } from '../../shared/wall-place.ts';
import { DEFAULT_WALL, resolveWalls } from '../../shared/walls.ts';
import type { LayoutJson } from '../../shared/layout-json.ts';
import { createListeners } from '../model/listeners.ts';
import { append, h } from '../components/dom.ts';
import { currentDevice } from '../components/device.ts';
import { icon } from '../components/icons.ts';
import { btn, iconBtn, openMenu } from '../components/kit.ts';
import {
  boardLabel,
  DIRECTION_LINE_ROOM,
  directionColumns,
  headRoomFor,
  keepLabel,
  keepState,
  PAUSED_LINE_ROOM,
  rowTitle,
  spaceGroupRows,
  wallRows,
  type DirectionRowPlan,
  type KeepState,
} from '../model/directions-model.ts';
import { chevronSpots, flowMenuLabel, flowRowTitle, pausedLine, showAtForComment, stepLabel, stepMenuLabel } from '../model/flow-rows-model.ts';
import { artboardLabel, viewportLabel } from '../model/format.ts';
import { createStageData } from '../model/present-data-model.ts';
import { PRESENT_HOLD_MS, PRESENT_READY_TIMEOUT_MS, PRESENT_SWAP_FADE_MS, PRESENT_TIMEOUT_ERROR, presentPreloadCount } from '../model/present-model.ts';
import { memberMenuLabel, rowGroupTitle, rowMemberLabel, rowMenuLabel, rowPausedLine } from '../model/row-marks-model.ts';
import { hasFullTools, keepAsButton } from '../model/surface-model.ts';
import { boardAt, LABEL_TOUCH_REACH, labelWidth, liveBoards, WALL_READY_TIMEOUT_MS, type Point } from '../model/wall-model.ts';
import { GHOST_HEIGHT, ghostFull, ghostVisible, type DragRow } from '../model/screens-model.ts';
import type { CameraController } from './camera-controller.ts';
import { createFrameSlot, type FrameSlot } from './frame-slot.ts';
import { copyFrameReport } from './frame-report.ts';
import type { PinLayer } from './pin-layer.ts';
import type { PopoverLayer } from './popover-layer.ts';
import { postMode, type WallContext } from './wall-context.ts';
import type { Artboard, Board, BoardLookup, Rect, ScreenMenuPress, WallLayout } from './wall-types.ts';

export type { Artboard, Board } from './wall-types.ts';

/** A wall frame that never says `ready` shows Try again and how far it got (issue #54); a late `ready` still shows the screen. */
const WALL_READY_TIMEOUT = { ms: WALL_READY_TIMEOUT_MS, stalled: stallSentence, recover: true };

export type BoardSet = BoardLookup & {
  get: (id: string) => Board | undefined;
  /** The first board; a page has exactly one. */
  first: () => Board | undefined;
  /**
   * Present stage: the screen a viewer sees right now (null for a page's own entry), which is the old one until the new one
   * has taken over. Undefined when the stage has no board.
   */
  shownScreen: () => string | null | undefined;
  /** The board a comment was made on. */
  forComment: (comment: Comment) => Board | undefined;
  /**
   * A comment made at a size its direction or flow row is not shown at: switch that row's Show at to the comment's size (saved
   * like a choice in the select) and lay the wall out again. False when no board is missing or the row cannot show that size.
   */
  showComment: (comment: Comment) => boolean;
  /** The bounds of everything on the wall, world px. */
  bounds: () => Rect;
  /** Screen rows in list order, world px: each one's label top and lowest frame edge (what a drag drops between). */
  rows: () => DragRow[];
  /** One screen's whole row (labels and frames), world px, or null when it has no board. */
  rowBox: (screenId: string) => Rect | null;
  /** Whether this board is the first (left-most shown) of its screen's row: the one that carries the ⋯ menu and the drag. */
  isFirstOfRow: (board: Board) => boolean;
  /** A screen and, when it is a direction row's original, a flow's first step or a row's first member, the rest of its row: every screen that moves with it. */
  rowScreenIds: (screenId: string) => Set<string>;
  /** The flow or row group whose wall row this id is (its first screen's), as the drag chip names it, or null for any other row. */
  groupRowOf: (rowId: string) => { kind: 'flow' | 'row'; name: string; count: number } | null;
  /** Recompute the layout: add, resize and remove boards to match the design (or the page's stage). */
  rebuild: () => void;
  /** The "+ Screen" board's words and state again, after a change that placed no board anew. */
  paintGhost: () => void;
  /** Load the board's frame (and its compare frame) for the version on show. Does nothing for a paused board. */
  load: (board: Board) => Promise<void>;
  /** Back to the board's own screen, scrolled to the top, and reload. */
  reset: (board: Board) => void;
  /** Repaint the board's placeholder and label. */
  paint: (board: Board) => void;
  /** Render the board's label row: its name and every status chip. */
  paintLabel: (board: Board) => void;
  /** Position every label for the current camera. */
  placeLabels: () => void;
  /**
   * Seam S5 (Phase 1, build strip): the sources (screen ids; null = the page) whose boards the
   * agent just wrote, or null for none. `data-recent="true"` goes on those boards and comes off
   * the rest; a board that stays lit restarts its fade.
   */
  markRecent: (sources: ReadonlySet<string | null> | null) => void;
  /** The sources last passed to `markRecent`. */
  recent: () => ReadonlySet<string | null> | null;
  /** Load or pause frames by the live budget on the next animation frame. */
  queueSync: () => void;
  /** Present stage: the boards loaded beside the one on show (hidden, inert); a reload or a version change reaches them too. */
  spares: () => Board[];
  /**
   * Watch the agent build: boards (by `a:` key) that keep today's placeholder until their step. Their frames load as ever;
   * nothing on them can be pressed, hovered, picked, snapped to or listed.
   */
  setHeld: (keys: ReadonlySet<string>) => void;
  isHeld: (board: Board) => boolean;
  heldKeys: () => ReadonlySet<string>;
  /** A board by its `a:` key, held or not. */
  byKey: (key: string) => Board | undefined;
  /** The user reached for these boards (centred, found, moved, asked about): the held ones are reported to `onReach`. */
  reach: (boards: Iterable<Board>) => void;
  onReach: (listener: (keys: readonly string[]) => void) => () => void;
  onHeld: (listener: () => void) => () => void;
  /** Present stage: every board that is not the one on show (the old screen while it is held or fades, and the spares). */
  offStage: () => Board[];
  /**
   * The free canvas (documentation/features/free-canvas.md): how the open wall was placed at the last layout. Null on a page,
   * the Present stage and a page design.
   */
  arrangement: () => Arrangement | null;
  /** Show boards moved by these offsets (world px) without saving anything, by board key (`a:` or `r:`); null puts every board back. */
  preview: (moves: ReadonlyMap<string, { dx: number; dy: number }> | null) => void;
  /** Mark these boards (by key) as selected for arranging; an `r:` key marks its header and the members that move with it. */
  markPicked: (keys: ReadonlySet<string>) => void;
  /** Draw these boards (by key, as for `markPicked`) above the others while they are held in a drag; an empty set puts them back. */
  markLifted: (keys: ReadonlySet<string>) => void;
  /** Called after every layout (a rebuild), so the arrange controller can refresh what it knows. Returns the unsubscribe function. */
  onLayout: (listener: () => void) => () => void;
  /** A grouped row's header element by row id (the handle a whole row moves by). */
  headEl: (rowId: string) => HTMLElement | undefined;
  /** The boards (by key) that show a New chip: placed in the new lane and not seen yet. */
  setFresh: (keys: ReadonlySet<string>) => void;
  /**
   * Present stage: a write was accepted into the design's saved page data. `writerId` is the board of this wall whose frame
   * made it (null: another wall or window). Every other board now shows old data and is loaded again before it is on show.
   */
  dataChanged: (writerId: string | null) => void;
  dispose: () => void;
};

/** The open wall as `placeBoards` placed it (AD-C2), with what the arrange controller needs to turn a drag into stored positions. */
export type Arrangement = {
  /** The wall id positions are stored under (the first resolved wall until walls ship). */
  wall: string;
  placement: Placement;
  /** Each grouped row's agent box (its header and every cell, pulled out or not): an `r:` position is this box's top-left moved. */
  unitAgent: ReadonlyMap<string, PlaceBox>;
  /** Each grouped row's header as the agent placed it, so the row's current offset is its header's. */
  agentHeads: ReadonlyMap<string, PlaceBox>;
  /** Board key (`a:<screen>@<viewport>`) by artboard id, and each placed board by artboard id. */
  keyOf: ReadonlyMap<string, string>;
  placed: ReadonlyMap<string, PlacedBoard>;
  /** Board keys of grouped rows' members the user moved on their own (they no longer move with their row). */
  pulled: ReadonlySet<string>;
};

export type BoardSetDeps = {
  camera: CameraController;
  pins: PinLayer;
  popovers: PopoverLayer;
  /** A frame sent a message; the wall's message handler decides what it means. */
  onFrameMessage: (board: Board, message: FrameToPageMessage) => void;
  /** The ⋯ button of a screen's label was pressed. */
  onScreenMenu: (press: ScreenMenuPress) => void;
  /** The "+ Screen" board was pressed. */
  onGhost: (anchor: HTMLElement) => void;
};

/** Smallest gap above a row (screen px) that still shows its label. */
const LABEL_GAP_MIN = 18;

/**
 * A grouped row's header: its title, "Show at" and the row's ⋯ menu, plus (on a direction row whose screen is a member of a paused
 * flow or row) the muted paused line. It lives in the labels layer, so it keeps one size at every zoom. `kind` and `key` are read
 * when the select or the ⋯ is used, so a row id that turns from a flow or a row into a direction row (its screen got directions)
 * keeps one header.
 */
type GroupHead = {
  kind: 'directions' | 'flow' | 'row';
  /** The flow's or row's key (a flow or row head) or the original's id (a direction head): what Show at is saved under. */
  key: string;
  root: HTMLElement;
  title: HTMLElement;
  paused: HTMLElement;
  selectHost: HTMLElement;
  select: SelectHandle;
  menu: HTMLButtonElement;
};

/** Screen px of the chevron between two steps (its icon size). */
const ARROW_SIZE = 12;

const emptyPlan = (): WallPlan => ({ directions: { rows: new Map(), memberOf: new Map() }, flows: { rows: new Map(), stepOf: new Map(), paused: new Map() }, rowGroups: emptyRowGroups() });

/**
 * Present stage: what a board that is not the one on show (the screen fading out, a spare loading beside it) may still pass
 * on. Keys, swipes and activity are Present's own (a frame keeps focus for a moment while it leaves); `ready` only gets the
 * mode reply, and a `storage-batch` is saved only from a document that has been on stage (`stageData.accepts`): the screen
 * that just left may still finish a save, a spare loaded out of sight may not start one. Everything that acts on the wall (a
 * hit, a link, a wheel, a scroll, an external link) is the board on show's alone.
 */
const OFF_STAGE_MESSAGES: ReadonlySet<FrameToPageMessage['type']> = new Set(['ready', 'key', 'swipe', 'activity', 'storage-batch']);

/** What a Present stage board is doing: on show, fading out over the new one, or loaded beside it out of sight. */
type StageRole = 'current' | 'leaving' | 'fading' | 'spare';

const reducedMotion = (): boolean => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const sameRect = (a: Rect, b: Rect): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/** Screen px between a header's foot and the label strip under it. */
const HEAD_GAP = 6;
/** Screen px the label strip sits above its frame (see `placeLabel`). */
const LABEL_LIFT = 26;
/** On a coarse pointer a label's controls reach above its line (`LABEL_TOUCH_REACH`, sizes.css): headers keep clear. */
const labelReach = (): number => (currentDevice().coarse ? LABEL_TOUCH_REACH : 0);

const toRect = (box: Box): Rect => ({ x: box.x, y: box.y, w: box.width, h: box.height });

/** A cell moved (and sized) to a placed box, label strip and frame together; the same cell when nothing changed. */
const moveCell = (cell: WallArtboard, box: PlaceBox): WallArtboard => {
  const agent = artboardBox(cell);
  if (box.x === agent.x && box.y === agent.y && box.width === agent.width && box.height === agent.height) return cell;
  const labelHeight = cell.label.height;
  return {
    ...cell,
    label: { x: box.x, y: box.y, width: box.width, height: labelHeight },
    frame: { x: box.x, y: box.y + labelHeight, width: box.width, height: Math.max(1, box.height - labelHeight) },
  };
};

/** The agent layout with every board at its placed box; the "+ Screen" board goes under everything, at the left edge. */
const placedLayout = (agent: AgentLayout, placement: Placement): AgentLayout => {
  const byKey = new Map(placement.boards.map((board) => [board.key, board] as const));
  const artboards = agent.artboards.map((cell) => {
    const placed = cell.screen === null ? undefined : byKey.get(boardKeyOf(cell.screen, cell.viewport.id));
    return placed === undefined ? cell : moveCell(cell, placed.box);
  });
  const shown = unionBoxes([...artboards.map(artboardBox), ...placement.heads.values()]);
  const ghost = agent.ghost && shown !== null ? { ...agent.ghost, box: { ...agent.ghost.box, x: shown.x, y: shown.y + shown.height + WALL_GAP } } : agent.ghost;
  const bounds = unionBoxes([...artboards.map(artboardBox), ...placement.heads.values(), ...(ghost ? [ghost.box] : [])]);
  return { artboards, ...(ghost ? { ghost } : {}), bounds };
};

/** What the arrange controller needs besides the placement: each grouped row's agent box and header, and the board keys. */
const arrangementOf = (wall: string, placement: Placement, cells: readonly WallArtboard[], agentHeads: ReadonlyMap<string, Box>, plan: WallPlan, stored: LayoutJson | null): Arrangement => {
  const unitOf = unitsOf(plan);
  const members = new Map<string, Box[]>();
  const keyOf = new Map<string, string>();
  for (const cell of cells) {
    if (cell.screen === null) continue;
    keyOf.set(cell.id, boardKeyOf(cell.screen, cell.viewport.id));
    const rowId = unitOf.get(cell.screen);
    if (rowId === undefined) continue;
    members.set(rowId, [...(members.get(rowId) ?? []), artboardBox(cell)]);
  }
  const unitAgent = new Map<string, PlaceBox>();
  for (const [rowId, boxes] of members) {
    const head = agentHeads.get(rowId);
    const box = unionBoxes([...boxes, ...(head === undefined ? [] : [head])]);
    if (box !== null) unitAgent.set(rowId, box);
  }
  const byKey = new Map(placement.boards.map((board) => [board.key, board] as const));
  const placed = new Map<string, PlacedBoard>();
  const pulled = new Set<string>();
  for (const [id, key] of keyOf) {
    const board = byKey.get(key);
    if (board === undefined) continue;
    placed.set(id, board);
    if (board.unit !== null && stored?.boards?.[key]?.wall === wall) pulled.add(key);
  }
  return { wall, placement, unitAgent, agentHeads, keyOf, placed, pulled };
};

export const createBoardSet = (ctx: WallContext, deps: BoardSetDeps): BoardSet => {
  const { options, pageMode } = ctx;
  /** Labels drag, rows lie as on the page: a computer or a tablet, in the rail and on the page. */
  const fullTools = hasFullTools(currentDevice().form);
  const { camera, pins, popovers } = deps;
  const boards = new Map<string, Board>();
  let layout: WallLayout = { boards: [], ghost: null, bounds: { x: 0, y: 0, w: 0, h: 0 } };
  let syncQueued = false;
  let recent: ReadonlySet<string | null> | null = null;
  /** The "+ Screen" board: made when first needed, taken off the wall (not destroyed) while it is hidden. */
  let ghost: { root: HTMLElement; button: HTMLButtonElement } | null = null;

  /** The direction and flow rows of the screen list as last laid out, and each grouped row's header strip (world px) by its row id. */
  let plan: WallPlan = emptyPlan();
  let heads = new Map<string, Rect>();
  const headEls = new Map<string, GroupHead>();
  /** The chevrons between a flow's steps, by the flow row's id (its first step). */
  const arrowEls = new Map<string, HTMLElement[]>();

  // The free canvas: how the wall was placed, each board's artboard and each header as laid out (what a preview moves from), the
  // boards that show a New chip, and who hears about a new layout.
  let arrangement: Arrangement | null = null;
  let baseArt = new Map<string, Artboard>();
  let baseHeads = new Map<string, Rect>();
  let fresh: ReadonlySet<string> = new Set();
  const laidOut = createListeners();

  // Watch the agent build: what is held back, and who hears that the user reached for one of them.
  let held: ReadonlySet<string> = new Set();
  const reached = createListeners<[readonly string[]]>();
  const heldChanged = createListeners();
  const keyOfArt = (art: Artboard): string | null => (art.screen === null ? null : boardKeyOf(art.screen.id, art.viewport.id));
  const isHeld = (board: Board): boolean => {
    const key = keyOfArt(board.art);
    return key !== null && held.has(key);
  };
  const reach = (wanted: Iterable<Board>): void => {
    if (held.size === 0) return;
    const keys = [...wanted].flatMap((board) => (isHeld(board) ? [keyOfArt(board.art) ?? ''] : []));
    if (keys.length > 0) reached.emit(keys);
  };

  // Present stage only (documentation/features/present.md, "Moving between screens"). `boards` holds the one board on show;
  // these hold the rest, never in `boards`, so hit tests, pins, the live budget and every caller of `values()` see one board.
  /** Screens loaded beside the one on show, out of sight and inert, by artboard id (at most `presentPreloadCount`). */
  const spares = new Map<string, Board>();
  /** The screen that was on show, kept over the new one until that one is ready (or `PRESENT_HOLD_MS` has passed). */
  let leaving: Board | null = null;
  let holdTimer: ReturnType<typeof setTimeout> | null = null;
  /** Boards fading out (`PRESENT_SWAP_FADE_MS`), with the timer that then parks them. */
  const fading = new Map<Board, ReturnType<typeof setTimeout>>();
  /** Which stage boards show the saved page data as it is now, and which documents may write to it. */
  const stageData = createStageData<Board>();
  /** The document a board's frame holds right now, as its channel knows it ('' before the first one). */
  const docOf = (board: Board): string => board.main.channel.identity.nonce;

  const values = (): IterableIterator<Board> => boards.values();

  /** The row a board belongs to (Current or one of its directions), or null on an ordinary screen. */
  const directionOf = (board: Board): { row: DirectionRowPlan; current: boolean } | null => {
    const id = board.art.screen?.id;
    if (id === undefined) return null;
    const { rows, memberOf } = plan.directions;
    const row = rows.get(id) ?? rows.get(memberOf.get(id) ?? '');
    return row === undefined ? null : { row, current: row.root.id === id };
  };

  /** The flow a board is a step of and its place in it (0-based), or null. A paused flow's steps are ordinary rows: null. */
  const flowOf = (board: Board): { row: FlowRowPlan; index: number } | null => {
    const id = board.art.screen?.id;
    if (id === undefined) return null;
    const row = plan.flows.rows.get(plan.flows.stepOf.get(id) ?? '');
    if (row === undefined) return null;
    const index = row.steps.findIndex((step) => step.id === id);
    return index < 0 ? null : { row, index };
  };

  /** A flow row's id: its first step's. */
  const flowRowId = (row: FlowRowPlan): string => row.steps[0]?.id ?? '';

  /** The row group a board is a member of and its place in it (0-based), or null. A paused row's members are ordinary rows: null. */
  const rowGroupOf = (board: Board): { row: RowGroupPlan; index: number } | null => {
    const id = board.art.screen?.id;
    if (id === undefined) return null;
    const row = plan.rowGroups.rows.get(plan.rowGroups.memberOf.get(id) ?? '');
    if (row === undefined) return null;
    const index = row.members.findIndex((member) => member.id === id);
    return index < 0 ? null : { row, index };
  };

  /** A row group's id: its first member's. */
  const rowGroupId = (row: RowGroupPlan): string => row.members[0]?.id ?? '';

  /**
   * A canvas screen's row can have several viewports; the first shown carries the row's menu and drag (§5.4). A direction row's
   * first is Current, a flow's its first step, a row group's its first member (the later ones move with it, never on their own).
   */
  const isFirstOfRow = (board: Board): boolean => {
    const id = board.art.screen?.id;
    if (id === undefined) return false;
    if (plan.directions.memberOf.has(id)) return false;
    if (plan.directions.rows.has(id)) return true;
    const flowRow = plan.flows.stepOf.get(id);
    if (flowRow !== undefined) return flowRow === id;
    const groupRow = plan.rowGroups.memberOf.get(id);
    if (groupRow !== undefined) return groupRow === id;
    return !layout.boards.some((other) => other.screen?.id === id && other.cell.col < board.art.cell.col);
  };

  /** A screen id and, for a row's original or a flow's first step, the rest of its row: everything that moves with it. */
  const rowScreenIds = (screenId: string): Set<string> => new Set(rowScreenIdsOf(plan, screenId));

  /** Whether "Keep this one" is on offer on this board, and why not when it is off. */
  const keepStateOf = (board: Board): KeepState => {
    const id = board.art.screen?.id ?? '';
    const detail = ctx.detail;
    return keepState({
      viewing: ctx.readOnly(),
      designJson: detail.designJson,
      listInvalid: detail.warnings.some((warning) => warning.code === 'invalid-screens'),
      editing: ctx.mode === 'edit',
      busy: ctx.screensBusy !== null,
      written: detail.files.screens[id]?.exists === true,
    });
  };

  const pressKeep = (board: Board): void => {
    const row = directionOf(board)?.row;
    const keep = board.art.screen?.id;
    if (row !== undefined && keep !== undefined && !ctx.disposed && ctx.screensBusy === null) options.onKeepDirection?.({ of: row.root.id, keep });
  };

  /** The rail's ⋯ on a direction board: one entry, off with its reason inside it when the board cannot be kept. */
  const openKeepMenu = (board: Board): void => {
    const state = keepStateOf(board);
    openMenu(board.menu, [{ id: 'keep', label: 'Keep this one', disabled: state.disabled, ...(state.reason !== null ? { reason: state.reason } : {}) }], () => pressKeep(board));
  };

  // ---------------------------------------------------------------- painting

  const placeLabel = (board: Board): void => {
    if (pageMode) {
      // A page has no label row; its state shows in the placeholder and the view's notices.
      board.label.hidden = true;
      return;
    }
    const current = camera.get();
    const { rect } = board.art;
    const x = current.x + rect.x * current.scale;
    const y = current.y + rect.y * current.scale;
    const width = rect.w * current.scale;
    const next = layout.boards.reduce<number | null>((nearest, other) => (other.rect.x > rect.x && (nearest === null || other.rect.x < nearest) ? other.rect.x : nearest), null);
    board.label.style.transform = `translate(${x}px, ${y - LABEL_LIFT}px)`;
    // Never past the wall's right edge, so a long label ends in an ellipsis rather than a cut.
    board.label.style.width = `${Math.max(0, Math.min(labelWidth(rect, next, current.scale), Math.max(width, ctx.surfaceSize.w - x - 8)))}px`;
    // Labels sit in the gap above their row; below an 18 px gap only the top row keeps one. A label now carries the screen's
    // ⋯ menu and its drag, so it holds on down to where a rail 320 px wide fits three screens (about 20 px), its text still in the gap.
    // A direction row's boards always keep theirs: the wall reserves room for them (`spaceGroupRows`) and Keep lives there. A flow's
    // and a row group's too.
    const direction = directionOf(board);
    const flow = direction === null ? flowOf(board) : null;
    const group = direction === null && flow === null ? rowGroupOf(board) : null;
    const rowId = direction !== null ? direction.row.root.id : flow !== null ? flowRowId(flow.row) : group !== null ? rowGroupId(group.row) : null;
    const line = board.art.cell.line ?? 0;
    // A grouped row's own room above it (its header) or between its lines counts as gap, so its labels hold longer than a plain row's.
    const room = rowId === null ? 0 : line > 0 ? DIRECTION_LINE_ROOM : (heads.get(rowId)?.h ?? 0);
    const crowded = (board.art.cell.row > 0 || line > 0) && (ARTBOARD_LABEL_HEIGHT + WALL_GAP + room) * current.scale < LABEL_GAP_MIN;
    board.label.hidden = width < 32 || crowded;
    placeKeep(board);
  };

  /** The viewport a grouped row is shown at, or undefined when the row is gone from the plan. */
  const rowViewportOf = (rowId: string): Viewport | undefined => (plan.directions.rows.get(rowId) ?? plan.flows.rows.get(rowId) ?? plan.rowGroups.rows.get(rowId))?.viewport;

  /** A grouped row's header sits just above its first board's label strip (Current, step 1, or the first member), at one size whatever the zoom. */
  const placeHead = (rowId: string, head: GroupHead): void => {
    const viewport = rowViewportOf(rowId);
    const current = viewport === undefined ? undefined : boards.get(artboardIdOf(rowId, viewport.id));
    if (current === undefined) {
      head.root.hidden = true;
      return;
    }
    // Shown first: a hidden element has no height to measure.
    head.root.hidden = false;
    delete head.root.dataset.tight;
    const view = camera.get();
    const x = view.x + current.art.rect.x * view.scale;
    // Its width first (a narrow rail wraps the select under the title), then its height for where its foot sits.
    head.root.style.maxWidth = `${Math.max(0, ctx.surfaceSize.w - x - 8)}px`;
    // The gap above the label strip, on screen: the header may only use that. Zoomed far out it gives up Show at first (zoom in to
    // use it), then the paused line, and below one line it goes altogether.
    const above = heads.get(rowId);
    let room = above === undefined ? Infinity : (current.art.rect.y - (above.y - WALL_GAP)) * view.scale - LABEL_LIFT - labelReach() - HEAD_GAP;
    // The top row has no row over it, only the wall's edge: its header may use whatever space is free there, so a narrow rail
    // zoomed far out still names it without the rows standing further apart.
    if (layout.boards.every((art) => art.rect.y >= current.art.rect.y)) room = Math.max(room, view.y + current.art.rect.y * view.scale - LABEL_LIFT - labelReach() - HEAD_GAP);
    if (head.root.offsetHeight > room) head.root.dataset.tight = 'true';
    if (head.root.offsetHeight > room) head.root.dataset.tight = 'bare';
    if (head.root.offsetHeight > room) {
      head.root.hidden = true;
      return;
    }
    const y = view.y + current.art.rect.y * view.scale - LABEL_LIFT - labelReach() - head.root.offsetHeight - HEAD_GAP;
    // left/top, not a transform: the select's popup opens inside the header, and a transformed ancestor would become its fixed-position origin.
    head.root.style.left = `${x}px`;
    head.root.style.top = `${y}px`;
    // On a finger the ⋯'s target reaches above its line (sizes.css). Only as far as the free room, so a tap on the board above
    // stays the board's.
    const cut = Math.ceil(-head.menu.offsetTop - (room - head.root.offsetHeight));
    head.menu.style.clipPath = cut > 0 ? `inset(${cut}px 0 0)` : '';
  };

  /** The chevrons of every flow: centred in each gap between steps, on the frames' middle, hidden where the gap is too small on screen. */
  const placeArrows = (): void => {
    const view = camera.get();
    for (const [rowId, arrows] of arrowEls) {
      const row = plan.flows.rows.get(rowId);
      const steps = row === undefined ? [] : row.steps.map((step) => boards.get(artboardIdOf(step.id, row.viewport.id)));
      const cells = steps.flatMap((board) =>
        board === undefined ? [] : [{ left: view.x + board.art.rect.x * view.scale, right: view.x + (board.art.rect.x + board.art.rect.w) * view.scale, top: view.y + board.art.rect.y * view.scale, height: board.art.rect.h * view.scale }],
      );
      // A step without a board (it cannot happen while the plan and the boards agree) leaves the gaps unknown: no arrows rather than wrong ones.
      const spots = cells.length === steps.length ? chevronSpots(cells) : [];
      arrows.forEach((arrow, index) => {
        const spot = spots[index];
        arrow.hidden = spot === undefined || !spot.shown;
        if (spot !== undefined) arrow.style.transform = `translate(${Math.round(spot.x - ARROW_SIZE / 2)}px, ${Math.round(spot.y - ARROW_SIZE / 2)}px)`;
      });
    }
  };

  const placeHeads = (): void => {
    for (const [rowId, head] of headEls) placeHead(rowId, head);
    placeArrows();
  };

  const paintPlaceholder = (board: Board): void => {
    // A held board shows the loading placeholder until its step, however far its frame has got.
    const held = isHeld(board);
    const state = held && board.main.state() === 'ready' ? 'loading' : board.main.state();
    const file = ctx.fileOf(board.screenId);
    board.placeholder.replaceChildren();
    if (held) board.root.dataset.held = 'true';
    else delete board.root.dataset.held;
    board.placeholder.dataset.state = board.live ? state : 'idle';
    const inner = h('div', { class: 'dc-placeholder-inner' });
    if (!board.live || state === 'idle') {
      if (!board.live) append(inner, icon('layers', 20), h('p', { class: 'dc-placeholder-title' }, 'Paused'), h('p', { class: 'dc-placeholder-sub' }, 'Not loaded. Pan here to load it.'));
      else mountSpinner(inner, { label: 'Loading…' });
    } else if (state === 'loading') {
      mountSpinner(inner, { label: `Loading ${board.art.screen?.title ?? 'page'}…` });
    } else if (state === 'missing') {
      append(
        inner,
        icon('layers', 20),
        h('p', { class: 'dc-placeholder-title' }, `${file} isn’t written yet`),
        h('p', { class: 'dc-placeholder-sub' }, 'It appears here the moment your agent saves it.'),
      );
    } else if (state === 'error') {
      const retry = btn({ label: 'Try again', variant: 'outline', size: 'sm', onClick: () => void load(board) });
      append(inner, icon('warning', 20), h('p', { class: 'dc-placeholder-title' }, 'This didn’t load'), h('p', { class: 'dc-placeholder-sub' }, board.main.error() ?? ''), retry.el);
      // A frame that stalled (issue #54) offers its step report for a bug report.
      const stall = board.main.stall();
      if (stall !== null) {
        const copy = btn({ label: 'Copy details', variant: 'ghost', size: 'sm', icon: 'copy', onClick: () => { copy.set({ loading: true }); void copyFrameReport(stall).finally(() => copy.set({ loading: false })); } });
        append(inner, copy.el);
      }
    }
    board.placeholder.append(inner);
    board.root.dataset.state = board.live ? state : 'idle';
    board.pinHost.dataset.state = board.root.dataset.state;
  };

  /** `data-recent` on the board the agent just wrote (seam S5); the ring and its fade are styles.css. */
  const paintRecent = (board: Board): void => {
    if (recent !== null && recent.has(board.art.screen?.id ?? null)) board.root.dataset.recent = 'true';
    else delete board.root.dataset.recent;
  };

  const paintLabel = (board: Board): void => {
    paintRecent(board);
    const { art } = board;
    const name = art.screen ? `${art.screen.title} · ${viewportLabel(art.viewport)}` : viewportLabel(art.viewport);
    const navigated = board.screenId !== (art.screen?.id ?? null);
    const shown = navigated ? (ctx.screens().find((s) => s.id === board.screenId)?.title ?? board.screenId ?? '') : (art.screen?.title ?? ctx.detail.design.title);
    // A direction row's boards are named "Current" and "A · Bold", a flow's steps "1 · Cart", a row's members by their title alone
    // (until play mode walks the frame to another screen).
    const flow = !navigated && art.screen ? flowOf(board) : null;
    const member = !navigated && art.screen && flow === null ? rowGroupOf(board) : null;
    const text =
      directionOf(board) !== null && !navigated && art.screen
        ? boardLabel(art.screen, art.viewport)
        : flow !== null && art.screen
          ? stepLabel(flow.index, flow.row.steps.length, art.screen)
          : member !== null && art.screen
            ? rowMemberLabel(member.index, member.row.members.length, member.row.name, art.screen)
            : artboardLabel(shown, art.viewport, art.rect.w);
    // A step's number and title are read as "Step 2 of 4, Shipping"; the visible "2 · Shipping" is for the eye. A member's title
    // is read with its place in the row.
    const described = flow !== null || member !== null;
    const spoken = described ? h('span', { class: 'dc-sr-only' }, text.full) : null;
    const seen = { 'aria-hidden': described ? 'true' : null };
    board.labelText.replaceChildren(
      ...(spoken ? [spoken] : []),
      h('span', { class: 'dc-label-name', ...seen }, text.name),
      // No detail (a row member's label is its title alone): no separator and no empty span after the name.
      ...(text.detail === ''
        ? []
        : [h('span', { class: 'dc-label-sep', 'aria-hidden': 'true' }, '·'), h('span', { class: 'dc-label-dims', ...seen }, text.detail)]),
    );
    board.labelText.title = text.full;
    // A plain screen's size is a button that opens its sizes menu (Add, Change, Rename, Remove; sizes.css): the ⋯ opens the menu for
    // the first board only, and a screen's other sizes are reached from their own label.
    const dims = board.labelText.querySelector<HTMLElement>('.dc-label-dims');
    const screenId = art.screen?.id;
    if (dims !== null && screenId !== undefined && !described && directionOf(board) === null && !pageMode && ctx.detail.design.kind === 'canvas' && ctx.mode === 'edit') {
      dims.setAttribute('role', 'button');
      dims.tabIndex = 0;
      dims.dataset.sizes = 'true';
      dims.dataset.board = art.id;
      dims.title = `${text.full}. Change this size, or add, rename or remove one`;
      const press = (): void => {
        if (!ctx.disposed && ctx.screensBusy === null) deps.onScreenMenu({ screenId, anchor: dims, part: 'size', viewport: art.viewport.id });
      };
      // A press on the size is never the start of a label drag.
      dims.addEventListener('pointerdown', (event) => event.stopPropagation());
      dims.addEventListener('click', press);
      dims.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        event.stopPropagation();
        press();
      });
    }
    board.labelStatus.replaceChildren();
    const state = board.main.state();
    if (state === 'loading' && board.live) append(board.labelStatus, h('span', { class: 'dc-status dc-status-spin', role: 'status', 'aria-label': 'Loading' }));
    // A direction's board says so in its own placeholder and in Keep's reason; the label keeps its room for the name and Keep.
    if (state === 'missing' && directionOf(board) === null) append(board.labelStatus, h('span', { class: 'dc-status', 'data-tone': 'warning' }, 'Not written yet'));
    if (state === 'error') append(board.labelStatus, h('span', { class: 'dc-status', 'data-tone': 'error' }, 'Didn’t load'));
    const meta = board.main.meta();
    const problems = meta ? [...meta.blocked, ...meta.missing] : [];
    if (problems.length > 0) {
      append(
        board.labelStatus,
        h('span', { class: 'dc-status', 'data-tone': 'warning', title: `Blocked or missing:\n${problems.join('\n')}`, tabindex: '0', role: 'img', 'aria-label': `${problems.length} references blocked or missing: ${problems.join(', ')}` }, `${problems.length} blocked`),
      );
    }
    if (meta && meta.external.length > 0) {
      append(board.labelStatus, h('span', { class: 'dc-status', 'data-tone': 'warning', title: `Remote files are blocked inside designs:\n${meta.external.join('\n')}`, tabindex: '0', role: 'img', 'aria-label': `${meta.external.length} remote files blocked` }, `${meta.external.length} remote`));
    }
    if (board.screenId !== (art.screen?.id ?? null)) {
      append(
        board.labelStatus,
        iconBtn({ icon: 'reset', label: `Reset ${name} to its first screen`, size: 'sm', onClick: () => reset(board) }),
      );
    }
    if (ctx.version !== null) append(board.labelStatus, h('span', { class: 'dc-status', 'data-tone': 'info' }, ctx.compare ? `v${ctx.version.slice(1)} | current` : ctx.version));
    paintArrangeMarks(board);
    // A screen action in flight: the row it is about says so (the ⋯ buttons are off for the moment).
    if (ctx.screensBusy !== null && ctx.screensBusy.id !== null && ctx.screensBusy.id === art.screen?.id) {
      append(board.labelStatus, h('span', { class: 'dc-status dc-status-spin', role: 'status', 'aria-label': 'Working on this screen' }));
    }
    paintLabelMenu(board);
    // A held board has no buttons and is not dragged; its name stays.
    if (isHeld(board)) {
      board.label.dataset.held = 'true';
      board.label.dataset.draggable = 'false';
    } else delete board.label.dataset.held;
  };

  /**
   * The free canvas's marks on a label: a member moved out of its row carries its row's tag ("Checkout · step 2", agent text, so
   * text only), a locked board a lock, and a board the agent placed in the new lane a muted New chip until it is seen.
   */
  const paintArrangeMarks = (board: Board): void => {
    const placed = arrangement?.placed.get(board.art.id);
    if (placed === undefined) return;
    if (placed.groupTag !== null) append(board.labelStatus, h('span', { class: 'dc-status dc-arrange-tag', title: `Moved out of ${placed.groupTag}` }, placed.groupTag));
    if (placed.locked) append(board.labelStatus, h('span', { class: 'dc-arrange-lock', role: 'img', 'aria-label': 'Locked', title: 'Locked' }, icon('lock', 12)));
    if (fresh.has(placed.key)) append(board.labelStatus, h('span', { class: 'dc-status dc-arrange-new' }, 'New'));
  };

  /** The row's ⋯ sits in the header, not in a label: Edit mode on a canvas only. A direction row's is the screen menu, a flow's moves the flow. */
  const paintHeadMenu = (head: GroupHead, name: string): void => {
    head.menu.hidden = !(ctx.detail.design.kind === 'canvas' && ctx.mode === 'edit');
    head.menu.setAttribute('aria-label', name);
    head.menu.title = name;
    if (ctx.screensBusy !== null) head.menu.setAttribute('aria-disabled', 'true');
    else head.menu.removeAttribute('aria-disabled');
  };

  /** The ⋯ of a board's label: off (aria-disabled, so a focused button keeps focus) while a screen action runs. */
  const paintMenuBusy = (menu: HTMLButtonElement): void => {
    if (ctx.screensBusy !== null) menu.setAttribute('aria-disabled', 'true');
    else menu.removeAttribute('aria-disabled');
  };

  /**
   * A flow step's label: ⋯ on every step in Edit mode on a canvas (Duplicate, Move to trash, Try 3 directions…), page and rail
   * alike; on an old version the button stays with every entry off and the reason inside it, as on a normal row. Only the first
   * step's label drags, and only on the page: the whole flow moves (D13). No Keep: a flow is not a choice.
   */
  const paintFlowLabel = (board: Board, screen: Screen, flow: { row: FlowRowPlan; index: number }): void => {
    board.keep.el.hidden = true;
    delete board.label.dataset.direction;
    delete board.label.dataset.rowMember;
    board.label.dataset.flow = 'true';
    const shows = ctx.detail.design.kind === 'canvas' && ctx.mode === 'edit';
    board.menu.hidden = !shows;
    paintMenuBusy(board.menu);
    const name = stepMenuLabel(stepLabel(flow.index, flow.row.steps.length, screen));
    board.menu.setAttribute('aria-label', name);
    board.menu.title = name;
    board.label.dataset.draggable = shows && flow.index === 0 && fullTools && !ctx.readOnly() && ctx.screensBusy === null ? 'true' : 'false';
  };

  /**
   * A row member's label: ⋯ on every member in Edit mode on a canvas (Duplicate, Move to trash, Try 3 directions…), page and rail
   * alike, as on a flow step. Only the first member's label drags, and not on a phone: the whole row moves. No Keep: a row is
   * not a choice the wall makes for the user.
   */
  const paintMemberLabel = (board: Board, screen: Screen, member: { row: RowGroupPlan; index: number }): void => {
    board.keep.el.hidden = true;
    delete board.label.dataset.direction;
    delete board.label.dataset.flow;
    board.label.dataset.rowMember = 'true';
    const shows = ctx.detail.design.kind === 'canvas' && ctx.mode === 'edit';
    board.menu.hidden = !shows;
    paintMenuBusy(board.menu);
    const name = memberMenuLabel(rowMemberLabel(member.index, member.row.members.length, member.row.name, screen));
    board.menu.setAttribute('aria-label', name);
    board.menu.title = name;
    board.label.dataset.draggable = shows && member.index === 0 && fullTools && !ctx.readOnly() && ctx.screensBusy === null ? 'true' : 'false';
  };

  /** A direction board's "Keep this one": a button while its label is wide enough on screen, else the ⋯ menu's one entry. */
  const placeKeep = (board: Board): void => {
    if (board.label.dataset.direction !== 'true') return;
    const shown = board.label.dataset.keep === 'true';
    const button = shown && keepAsButton(currentDevice().form, Number.parseFloat(board.label.style.width) || 0);
    board.keep.el.hidden = !button;
    board.menu.hidden = !shown || button;
  };

  /**
   * A direction row's board: "Keep this one" in the label (`placeKeep`). Off with its reason when the board is not written yet; hidden while an old
   * version is on show and in Play. Only the original's label can be dragged (the group moves with its row).
   */
  const paintDirectionLabel = (board: Board, screen: Screen, direction: { row: DirectionRowPlan; current: boolean }): void => {
    const state = keepStateOf(board);
    const busy = ctx.screensBusy;
    const name = keepLabel(screen, direction.row.root.title);
    board.keep.set({ disabled: state.disabled, loading: busy !== null && busy.id === screen.id, title: state.reason ?? '' });
    board.keep.el.setAttribute('aria-label', state.reason !== null ? `${name}. ${state.reason}` : name);
    const menuName = `Actions for ${boardLabel(screen, board.art.viewport).full}`;
    board.menu.setAttribute('aria-label', menuName);
    board.menu.title = menuName;
    if (busy !== null) board.menu.setAttribute('aria-disabled', 'true');
    else board.menu.removeAttribute('aria-disabled');
    board.label.dataset.direction = 'true';
    board.label.dataset.keep = String(state.shown);
    placeKeep(board);
    delete board.label.dataset.flow;
    delete board.label.dataset.rowMember;
    board.label.dataset.draggable = direction.current && fullTools && state.shown && !ctx.readOnly() && busy === null ? 'true' : 'false';
    const head = headEls.get(direction.row.root.id);
    if (direction.current && head) paintHeadMenu(head, `Actions for screen ${direction.row.root.title}`);
  };

  /**
   * The screen menu's button and the drag handle of a row's first label. Edit mode on a canvas only (Play uses the
   * design like a prototype). On an old version the button stays, with every entry off and the reason inside it.
   * A label drags in the rail and on the page, not on a phone.
   */
  const paintLabelMenu = (board: Board): void => {
    const screen = board.art.screen;
    const direction = directionOf(board);
    if (direction !== null && screen !== null && !pageMode) {
      paintDirectionLabel(board, screen, direction);
      return;
    }
    const flow = screen !== null && !pageMode ? flowOf(board) : null;
    if (flow !== null && screen !== null) {
      paintFlowLabel(board, screen, flow);
      const head = flow.index === 0 ? headEls.get(screen.id) : undefined;
      if (head) paintHeadMenu(head, flowMenuLabel(flow.row.name));
      return;
    }
    const member = screen !== null && !pageMode ? rowGroupOf(board) : null;
    if (member !== null && screen !== null) {
      paintMemberLabel(board, screen, member);
      const head = member.index === 0 ? headEls.get(screen.id) : undefined;
      if (head) paintHeadMenu(head, rowMenuLabel(member.row.name));
      return;
    }
    board.keep.el.hidden = true;
    delete board.label.dataset.direction;
    delete board.label.dataset.flow;
    delete board.label.dataset.rowMember;
    const shows = !pageMode && screen !== null && ctx.detail.design.kind === 'canvas' && ctx.mode === 'edit' && isFirstOfRow(board);
    board.menu.hidden = !shows;
    // aria-disabled, not `disabled`: the button that just had focus keeps it while the request runs.
    paintMenuBusy(board.menu);
    if (screen !== null) {
      const name = `Actions for screen ${screen.title}`;
      board.menu.setAttribute('aria-label', name);
      board.menu.title = name;
    }
    board.label.dataset.draggable = shows && fullTools && !ctx.readOnly() && ctx.screensBusy === null ? 'true' : 'false';
  };

  const paint = (board: Board): void => {
    paintPlaceholder(board);
    paintLabel(board);
  };

  const setHeld = (next: ReadonlySet<string>): void => {
    if (next.size === held.size && [...next].every((key) => held.has(key))) return;
    const was = held;
    held = next;
    for (const board of boards.values()) {
      const key = keyOfArt(board.art);
      if (key === null || was.has(key) === next.has(key)) continue;
      // It fades in once its frame is ready, now or later (watch-canvas.css).
      if (next.has(key)) delete board.root.dataset.arriving;
      else board.root.dataset.arriving = 'true';
      paint(board);
    }
    // What lists or snaps to the boards reads them again.
    laidOut.emit();
    heldChanged.emit();
  };

  // ---------------------------------------------------------------- boards

  const sizeBoard = (board: Board): void => {
    const { rect } = board.art;
    board.root.style.transform = `translate(${rect.x}px, ${rect.y}px)`;
    board.root.style.width = `${rect.w}px`;
    board.root.style.height = `${rect.h}px`;
    if (board.pinHost !== board.overlay) {
      const { transform, width, height } = board.root.style;
      Object.assign(board.pinHost.style, { transform, width, height });
    }
    for (const slot of [board.main, board.compare]) {
      if (!slot) continue;
      slot.iframe.style.width = `${rect.w}px`;
      slot.iframe.style.height = `${rect.h}px`;
    }
    placeLabel(board);
  };

  const makeBoard = (art: Artboard): Board => {
    const labelText = h('span', { class: 'dc-label-text' });
    const labelStatus = h('span', { class: 'dc-label-status' });
    let self: Board | null = null;
    const menu = iconBtn({
      icon: 'more',
      label: 'Actions for screen',
      size: 'sm',
      onClick: () => {
        const screenId = self?.art.screen?.id;
        if (screenId === undefined || ctx.disposed || ctx.screensBusy !== null) return;
        // On a direction row's board the ⋯ holds Keep this one; the row's own screen menu is in its header. A flow step's ⋯ is the
        // step's menu, a row member's the member's.
        const viewport = self?.art.viewport.id;
        if (self && directionOf(self) !== null) openKeepMenu(self);
        else if (self && flowOf(self) !== null) deps.onScreenMenu({ screenId, anchor: menu, part: 'step', viewport });
        else if (self && rowGroupOf(self) !== null) deps.onScreenMenu({ screenId, anchor: menu, part: 'member', viewport });
        else deps.onScreenMenu({ screenId, anchor: menu, viewport });
      },
    });
    menu.classList.add('dc-label-menu');
    menu.hidden = true;
    const keep = btn({ label: 'Keep this one', variant: 'outline', size: 'xs', icon: 'check', onClick: () => void (self && pressKeep(self)) });
    keep.el.classList.add('dc-label-keep');
    keep.el.hidden = true;
    const label = h('div', { class: 'dc-label' }, labelText, labelStatus, keep.el, menu);
    const placeholder = h('div', { class: 'dc-placeholder' });
    const hoverTag = h('span', { class: 'dc-hover-tag' });
    const hover = h('div', { class: 'dc-hover', hidden: true }, hoverTag);
    const selected = h('div', { class: 'dc-selected', hidden: true });
    const overlayLayer = h('div', { class: 'dc-board-overlay' }, hover, selected);
    const root = h('div', { class: 'dc-board', 'data-board': art.id });
    const pinHost = ctx.pinWorld === null ? overlayLayer : h('div', { class: 'dc-board-pins', 'data-board': art.id });
    const main = createFrameSlot({
      slug: options.slug,
      artboardId: art.id,
      title: art.viewport.id === PAGE_FILL_VIEWPORT_ID && pageMode ? `${ctx.detail.design.title}, full width` : `${art.screen?.title ?? ctx.detail.design.title} at ${viewportLabel(art.viewport)}`,
      mode: () => ctx.frameMode(self),
      ...(ctx.present && options.present
        ? { keys: options.present.keys, readyTimeout: { ms: PRESENT_READY_TIMEOUT_MS, message: PRESENT_TIMEOUT_ERROR } }
        : { readyTimeout: WALL_READY_TIMEOUT }),
      scroll: () => self?.scroll ?? { x: 0, y: 0 },
      onState: () => {
        if (self && !ctx.disposed) {
          paint(self);
          options.onStatus();
          // The board on show settled (or started again): the old screen can go, and the spares may start loading.
          if (ctx.present && boards.get(self.art.id) === self) {
            settleSwap();
            syncSpares();
          }
        }
      },
    });
    const tracker = trackPins(main.channel, ctx.commentsOf(art));
    const board: Board = {
      art,
      root,
      placeholder,
      overlay: overlayLayer,
      pinHost,
      hover,
      hoverTag,
      selected,
      label,
      labelText,
      labelStatus,
      menu,
      keep,
      main,
      compare: null,
      screenId: art.screen?.id ?? null,
      scroll: { x: 0, y: 0 },
      tracker,
      placements: [],
      pins: new Map(),
      clusters: [],
      live: false,
      away: false,
    };
    self = board;
    tracker.subscribe((placements, scroll) => {
      board.placements = placements;
      board.scroll = scroll;
      pins.paint(board);
      // A kept comment card follows its element as the design scrolls, like the pins.
      if (popovers.current()?.board === board) popovers.follow();
      options.onStatus();
    });
    main.channel.subscribe((message) => {
      if (ctx.disposed) return;
      if (ctx.present && boards.get(board.art.id) !== board && !OFF_STAGE_MESSAGES.has(message.type)) return;
      // A screen that has not been on stage cannot change the saved page data; it is loaded again when it gets there.
      if (ctx.present && message.type === 'storage-batch' && !stageData.accepts(board, docOf(board))) return;
      deps.onFrameMessage(board, message);
    });
    root.append(board.main.iframe, placeholder, overlayLayer);
    root.addEventListener('animationend', (event) => {
      if (event.animationName === 'dc-watch-arrive') delete root.dataset.arriving;
    });
    ctx.world.append(root);
    ctx.pinWorld?.append(pinHost);
    ctx.labels.append(label);
    sizeBoard(board);
    return board;
  };

  const ensureCompare = (board: Board): FrameSlot => {
    if (board.compare) return board.compare;
    const slot = createFrameSlot({
      slug: options.slug,
      artboardId: board.art.id,
      title: `${board.art.screen?.title ?? ctx.detail.design.title} (saved version)`,
      mode: () => (ctx.covered ? 'edit' : 'play'),
      readyTimeout: WALL_READY_TIMEOUT,
      scroll: () => board.scroll,
      onState: () => paint(board),
    });
    slot.iframe.classList.add('dc-frame-compare');
    board.compare = slot;
    board.root.insertBefore(slot.iframe, board.placeholder);
    sizeBoard(board);
    return slot;
  };

  const dropCompare = (board: Board): void => {
    board.compare?.dispose();
    board.compare = null;
  };

  const disposeBoard = (board: Board): void => {
    board.tracker.dispose();
    board.main.dispose();
    board.compare?.dispose();
    board.root.remove();
    if (board.pinHost !== board.overlay) board.pinHost.remove();
    board.label.remove();
  };

  // ---------------------------------------------------------------- layout

  /** The page's one frame: the chosen viewport's width (or the stage's), as tall as the stage. */
  /** The page's one artboard for `screen` (null: the page itself) at the chosen viewport, laid out for the stage as it is now. */
  const pageArt = (screen: Screen | null): Artboard => {
    const geometry = camera.pageGeometry();
    const chosen = ctx.pageViewport();
    const viewport: Viewport = chosen ?? { id: PAGE_FILL_VIEWPORT_ID, label: 'Full width', width: geometry.frameW, height: geometry.frameH };
    const frame = { x: 0, y: 0, width: geometry.frameW, height: geometry.frameH };
    const id = artboardIdOf(screen?.id ?? null, viewport.id);
    const cell: WallArtboard = { id, screen: screen?.id ?? null, screenTitle: screen?.title ?? ctx.detail.design.title, viewport, row: 0, col: 0, frame, label: { x: 0, y: 0, width: frame.width, height: 0 } };
    return { id, screen, viewport, rect: toRect(frame), cell };
  };

  /** The page's one frame: the chosen viewport's width (or the stage's), as tall as the stage. */
  const pageLayout = (): WallLayout => {
    // The Present stage shows the screen it was asked for; a page (and a page design on stage) its one entry.
    const target = ctx.present ? (options.present?.target().screen ?? null) : null;
    const screen = target === null ? null : (ctx.screens().find((candidate) => candidate.id === target) ?? null);
    const art = pageArt(screen);
    return { boards: [art], ghost: null, bounds: art.rect };
  };

  // ---------------------------------------------------------------- the Present stage's moves

  /** Mark a stage board's role. Only the board on show is reachable: the rest are inert and hidden from screen readers. */
  const setRole = (board: Board, role: StageRole): void => {
    // A frame that has the keyboard and stops being the one on show hands it to the stage, so held arrow keys keep moving.
    if (role !== 'current' && board.root.contains(document.activeElement)) ctx.surface.focus({ preventScroll: true });
    board.root.dataset.present = role;
    board.root.inert = role !== 'current';
    if (role === 'current') board.root.removeAttribute('aria-hidden');
    else board.root.setAttribute('aria-hidden', 'true');
    // A spare waits in Edit, so a video the user started on it stops; on stage again it is back in present mode with its keys.
    const away = role === 'spare';
    if (away === board.away) return;
    board.away = away;
    postMode(ctx, board);
  };

  /** The artboard ids to keep loaded beside the one on show, nearest move first, within the live budget. */
  const wantedSpares = (): string[] => {
    const current = layout.boards[0];
    if (!ctx.present || current === undefined || current.screen === null) return [];
    const neighbours = options.present?.neighbours?.() ?? [];
    return neighbours.slice(0, presentPreloadCount(ctx.liveBudget)).map((screen) => artboardIdOf(screen, current.viewport.id));
  };

  /** A stage board that is no longer wanted on show: kept as a spare when it is one of the neighbours, otherwise gone. */
  const park = (board: Board): void => {
    const state = board.main.state();
    if (board.live && state !== 'error' && state !== 'idle' && !spares.has(board.art.id) && wantedSpares().includes(board.art.id)) {
      setRole(board, 'spare');
      spares.set(board.art.id, board);
      return;
    }
    if (board.root.contains(document.activeElement)) ctx.surface.focus({ preventScroll: true });
    disposeBoard(board);
  };

  const clearHold = (): void => {
    if (holdTimer !== null) clearTimeout(holdTimer);
    holdTimer = null;
  };

  /** The old screen fades out over the new one, then is parked. */
  const fadeLeaving = (): void => {
    clearHold();
    const board = leaving;
    if (board === null) return;
    leaving = null;
    setRole(board, 'fading');
    const timer = setTimeout(
      () => {
        fading.delete(board);
        if (!ctx.disposed) park(board);
      },
      reducedMotion() ? 0 : PRESENT_SWAP_FADE_MS,
    );
    fading.set(board, timer);
    // The stage has swapped: the bar's counter and name follow the picture, so they are told now.
    options.onStatus();
  };

  /** The board on show settled (ready, not written, failed): the old screen goes. While it loads, the old one stays. */
  const settleSwap = (): void => {
    if (leaving === null) return;
    const current = boards.values().next().value;
    const state = current?.main.state();
    if (current !== undefined && (state === 'loading' || state === 'idle') && sameRect(leaving.art.rect, current.art.rect)) return;
    fadeLeaving();
  };

  /** The board that was on show left `boards` for the screen at `next`: it stays over it while that one loads, when it has a picture in the same place. */
  const retire = (board: Board, next: Artboard | undefined): void => {
    if (popovers.current()?.board === board) popovers.close();
    if (leaving === null && next !== undefined && board.live && board.main.state() === 'ready' && sameRect(board.art.rect, next.rect)) {
      leaving = board;
      setRole(board, 'leaving');
      holdTimer = setTimeout(() => {
        holdTimer = null;
        if (!ctx.disposed) fadeLeaving();
      }, PRESENT_HOLD_MS);
      return;
    }
    park(board);
  };

  /** The board for `id` if Present still has it (the old screen, one fading, or a spare): a move back costs nothing. */
  const takeBack = (id: string): Board | null => {
    if (leaving !== null && leaving.art.id === id) {
      const board = leaving;
      leaving = null;
      clearHold();
      return board;
    }
    for (const [board, timer] of fading) {
      if (board.art.id !== id) continue;
      clearTimeout(timer);
      fading.delete(board);
      return board;
    }
    const spare = spares.get(id);
    if (spare !== undefined) spares.delete(id);
    return spare ?? null;
  };

  /**
   * Keep the spares in step with the board on show: drop the ones no longer next to it, lay the rest out at the stage's size,
   * and, once the one on show has settled (so they never slow it down), load the missing ones.
   */
  const syncSpares = (): void => {
    if (!ctx.present || ctx.disposed) return;
    const wanted = wantedSpares();
    for (const [id, spare] of spares) {
      if (wanted.includes(id)) continue;
      spares.delete(id);
      disposeBoard(spare);
    }
    for (const spare of spares.values()) {
      spare.art = pageArt(spare.art.screen);
      sizeBoard(spare);
    }
    const current = boards.values().next().value;
    const state = current?.main.state();
    if (current === undefined || state === 'loading' || state === 'idle' || ctx.surfaceSize.w === 0) return;
    for (const id of wanted) {
      if (spares.has(id) || boards.has(id) || leaving?.art.id === id || [...fading.keys()].some((board) => board.art.id === id)) continue;
      const screen = ctx.screens().find((candidate) => artboardIdOf(candidate.id, current.art.viewport.id) === id);
      if (screen === undefined) continue;
      const spare = makeBoard(pageArt(screen));
      setRole(spare, 'spare');
      spare.live = true;
      spares.set(id, spare);
      void load(spare);
    }
  };

  /** The "+ Screen" board: a dashed cell after the last row. Made on first use; it carries no frame. */
  const ghostBoard = (): { root: HTMLElement; button: HTMLButtonElement } => {
    if (ghost) return ghost;
    const button = h('button', { type: 'button', class: 'dc-ghost-add', 'aria-label': 'Add a screen' }, h('span', null, icon('plus', 14), 'Screen'));
    button.addEventListener('click', () => {
      // At a cap it stays, off, its sentence on it (`ghostFull`): a press does nothing.
      if (!ctx.disposed && button.getAttribute('aria-disabled') !== 'true') deps.onGhost(button);
    });
    const root = h('div', { class: 'dc-board dc-ghost', 'data-ghost': 'true' }, button);
    ghost = { root, button };
    return ghost;
  };

  /** The ghost adds a screen (`full` null) or, at a cap, stays off and says why: still focusable, so its sentence can be read. */
  const paintGhost = (full: string | null): void => {
    const { button } = ghostBoard();
    const wasFull = button.dataset.full === 'true';
    if ((full !== null) === wasFull && (full === null || button.getAttribute('aria-label') === full)) return;
    if (full === null) {
      delete button.dataset.full;
      button.removeAttribute('aria-disabled');
      button.removeAttribute('title');
      button.setAttribute('aria-label', 'Add a screen');
      button.replaceChildren(h('span', null, icon('plus', 14), 'Screen'));
    } else {
      button.dataset.full = 'true';
      button.setAttribute('aria-disabled', 'true');
      button.setAttribute('aria-label', full);
      button.title = full;
      button.replaceChildren(h('span', { class: 'dc-ghost-full' }, full));
    }
  };

  /** Show the ghost board in `box`, or take it off the wall (a focused button that goes hands the keyboard back to the wall). */
  const placeGhost = (box: Rect | null): void => {
    if (box === null) {
      if (ghost && ghost.root.isConnected) {
        const hadFocus = ghost.root.contains(document.activeElement);
        ghost.root.remove();
        if (hadFocus) ctx.surface.focus({ preventScroll: true });
      }
      return;
    }
    const { root } = ghostBoard();
    if (!root.isConnected) ctx.world.append(root);
    root.style.transform = `translate(${box.x}px, ${box.y}px)`;
    root.style.width = `${box.w}px`;
    root.style.height = `${box.h}px`;
  };

  // ---------------------------------------------------------------- row headers (directions and flows)

  const makeHead = (rowId: string, kind: GroupHead['kind'], key: string): GroupHead => {
    const title = h('span', { class: 'dc-direction-title' });
    const paused = h('span', { class: 'dc-row-paused', hidden: true });
    const selectHost = h('div', { class: 'dc-direction-select' });
    let self: GroupHead | null = null;
    const menu = iconBtn({
      icon: 'more',
      label: 'Actions for screen',
      size: 'sm',
      onClick: () => {
        if (ctx.disposed || ctx.screensBusy !== null || self === null) return;
        deps.onScreenMenu(self.kind === 'directions' ? { screenId: rowId, anchor: menu } : { screenId: rowId, anchor: menu, part: self.kind });
      },
    });
    menu.classList.add('dc-label-menu');
    // `dc-label`: a press on the header is not a press on the wall (no pan, no comment), like a press on any label.
    // The row's ⋯ stays with its title; a narrow header wraps Show at onto a line of its own, and the paused line under both.
    const root = h('div', { class: 'dc-label dc-direction-head', 'data-row-head': rowId, 'data-kind': kind }, h('span', { class: 'dc-direction-line' }, title, menu), selectHost, paused);
    const select = mountSelect(selectHost, {
      label: 'Show at',
      value: null,
      options: [],
      onChange: (id) => {
        if (self === null) return;
        // The choice is saved per design by the view; the row is laid out again at that size and fitted, since the size changed a lot.
        if (self.kind === 'flow') options.onFlowViewport?.(self.key, id);
        else if (self.kind === 'row') options.onRowViewport?.(self.key, id);
        else options.onDirectionViewport?.(rowId, id);
        rebuild();
        camera.fit();
      },
    });
    ctx.labels.append(root);
    self = { kind, key, root, title, paused, selectHost, select, menu };
    return self;
  };

  /** Show at with a row's sizes; one size to choose from is no choice, so the select goes (the header still says the row's name). */
  const paintShowAt = (head: GroupHead, value: Viewport, choices: readonly Viewport[]): void => {
    head.selectHost.hidden = choices.length < 2;
    head.select.update({ value: value.id, options: choices.map((viewport) => ({ id: viewport.id, label: viewport.label })) });
  };

  const paintDirectionHead = (head: GroupHead, row: DirectionRowPlan): void => {
    head.title.textContent = rowTitle(row.root.title, row.members.length);
    head.title.title = head.title.textContent;
    // The original is a member of a paused row or a step of a paused flow: the group comes back when one is kept, and the header
    // says so. A screen is never in both (the parser drops a flow step's row mark).
    const pausedRow = plan.rowGroups.paused.get(row.root.id);
    const pausedFlow = plan.flows.paused.get(row.root.id);
    const line = pausedRow !== undefined ? rowPausedLine(pausedRow.name) : pausedFlow !== undefined ? pausedLine(pausedFlow.name) : '';
    head.paused.hidden = line === '';
    head.paused.textContent = line;
    paintShowAt(head, row.viewport, row.options);
    paintHeadMenu(head, `Actions for screen ${row.root.title}`);
  };

  const paintFlowHead = (head: GroupHead, row: FlowRowPlan): void => {
    head.title.textContent = flowRowTitle(row.name, row.steps.length);
    head.title.title = head.title.textContent;
    head.paused.hidden = true;
    head.paused.textContent = '';
    paintShowAt(head, row.viewport, row.options);
    paintHeadMenu(head, flowMenuLabel(row.name));
  };

  const paintRowHead = (head: GroupHead, row: RowGroupPlan): void => {
    head.title.textContent = rowGroupTitle(row.name, row.members.length);
    head.title.title = head.title.textContent;
    head.paused.hidden = true;
    head.paused.textContent = '';
    paintShowAt(head, row.viewport, row.options);
    paintHeadMenu(head, rowMenuLabel(row.name));
  };

  /** One header per grouped row, kept across rebuilds by the row's id; a row that is gone takes its header with it. */
  const syncHeads = (): void => {
    for (const [rowId, head] of headEls) {
      if (plan.directions.rows.has(rowId) || plan.flows.rows.has(rowId) || plan.rowGroups.rows.has(rowId)) continue;
      head.select.dispose();
      head.root.remove();
      headEls.delete(rowId);
    }
    const headFor = (rowId: string, kind: GroupHead['kind'], key: string): GroupHead => {
      const known = headEls.get(rowId);
      if (known !== undefined) {
        known.kind = kind;
        known.key = key;
        known.root.dataset.kind = kind;
        return known;
      }
      const made = makeHead(rowId, kind, key);
      headEls.set(rowId, made);
      return made;
    };
    for (const row of plan.directions.rows.values()) paintDirectionHead(headFor(row.root.id, 'directions', row.root.id), row);
    for (const row of plan.flows.rows.values()) paintFlowHead(headFor(flowRowId(row), 'flow', row.key), row);
    for (const row of plan.rowGroups.rows.values()) paintRowHead(headFor(rowGroupId(row), 'row', row.key), row);
  };

  /** One chevron per gap of every flow row, made and dropped with the rows; `placeArrows` puts them in place. */
  const syncArrows = (): void => {
    for (const [rowId, arrows] of arrowEls) {
      const row = plan.flows.rows.get(rowId);
      const want = row === undefined ? 0 : row.steps.length - 1;
      while (arrows.length > want) arrows.pop()?.remove();
      if (want === 0) arrowEls.delete(rowId);
    }
    for (const row of plan.flows.rows.values()) {
      const rowId = flowRowId(row);
      const arrows = arrowEls.get(rowId) ?? [];
      while (arrows.length < row.steps.length - 1) {
        // Decorative: the step numbers carry the order for a screen reader.
        const arrow = h('span', { class: 'dc-flow-arrow', 'aria-hidden': 'true', hidden: true }, icon('chevron-right', ARROW_SIZE));
        ctx.labels.append(arrow);
        arrows.push(arrow);
      }
      arrowEls.set(rowId, arrows);
    }
  };

  /** What decides the "+ Screen" board: the whole canvas's count (the detail here holds the open wall's screens only) and the wall's. */
  const ghostInputNow = (): Parameters<typeof ghostFull>[0] => {
    const { design } = ctx.detail;
    const counts = options.screenCounts?.() ?? null;
    return { kind: design.kind, mode: ctx.mode, viewing: ctx.readOnly(), count: counts?.all ?? design.screens.length, wallCount: counts?.open ?? 0 };
  };

  const rebuild = (): void => {
    const { design } = ctx.detail;
    if (pageMode) {
      layout = pageLayout();
      plan = emptyPlan();
      heads = new Map();
      arrangement = null;
    } else {
      const visible = design.viewports.filter((viewport) => !ctx.hidden.has(viewport.id));
      plan = design.kind === 'page' ? emptyPlan() : planWall(design.screens, design.viewports, { direction: (of) => options.directionViewport?.(of), flow: (key) => options.flowViewport?.(key), row: (key) => options.rowViewport?.(key) });
      const rows = design.kind === 'page' ? [{ id: null, title: design.title }] : wallRows(design.screens, plan);
      const first = visible[0];
      const ghostInput = ghostInputNow();
      const full = ghostFull(ghostInput);
      const showGhost = first !== undefined && (ghostVisible(ghostInput) || full !== null);
      paintGhost(full);
      // The page's own layout in the rail too, so a board is in the same place on both. Only a phone folds a row of directions.
      const columns = directionColumns(!fullTools);
      const placed = layoutWall(rows, visible, { ...(showGhost ? { ghost: { width: first.width, height: GHOST_HEIGHT } } : {}), ...(columns !== undefined ? { directionColumns: columns } : {}) });
      // Room above each grouped row for its header (more when a long flow makes Fit zoom far out), and between the lines of a grid.
      // A phone takes the room from the page's layout, not from its own wrapped one, so its rows stand as far apart as the page's.
      const pagePlaced = columns === undefined ? placed : layoutWall(rows, visible, showGhost ? { ghost: { width: first.width, height: GHOST_HEIGHT } } : {});
      const headRoom = headRoomFor({ wallWidth: pagePlaced.bounds?.width ?? 0, hasLongRows: plan.flows.rows.size > 0 || plan.rowGroups.rows.size > 0 });
      const spaced = spaceGroupRows(placed, plan, headRoom, DIRECTION_LINE_ROOM, PAUSED_LINE_ROOM);
      let wall = spaced.layout;
      let headBoxes: ReadonlyMap<string, Box> = spaced.heads;
      arrangement = null;
      let notesBox: Box | null = null;
      if (design.kind === 'canvas' && !ctx.present) {
        // The free canvas (AD-C2, AD-C5): the user's positions over the agent layout. A wall nobody arranged keeps exactly the boxes
        // above; a phone keeps its two columns until something is arranged, then shows the page's geometry like the page does.
        const stored = ctx.detail.layout?.layout ?? null;
        const resolution = resolveWalls(design, stored);
        // The open wall (AD-C4); the first when none is named or the one named is gone.
        const asked = options.openWall?.() ?? null;
        const wallId = resolution.walls.find((one) => one.id === asked)?.id ?? resolution.walls[0]?.id ?? DEFAULT_WALL.id;
        const known = new Set(resolution.walls.map((one) => one.id));
        const notes = (design.notes ?? []).filter((note) => note.wall === undefined || !known.has(note.wall) || note.wall === wallId);
        const place = (geometry: typeof spaced): Placement =>
          placeBoards({
            wall: wallId,
            cells: geometry.layout.artboards.flatMap((cell) => (cell.screen === null ? [] : [{ screen: cell.screen, viewport: cell.viewport.id, box: artboardBox(cell) }])),
            heads: geometry.heads,
            plan,
            layout: stored,
            notes,
          });
        let geometry = spaced;
        let placement = place(spaced);
        if (columns !== undefined && placement.arrangedAny) {
          geometry = spaceGroupRows(pagePlaced, plan, headRoom, DIRECTION_LINE_ROOM, PAUSED_LINE_ROOM);
          placement = place(geometry);
        }
        arrangement = arrangementOf(wallId, placement, geometry.layout.artboards, geometry.heads, plan, stored);
        // Fit and the minimap see the notes too (a wall with none keeps exactly the bounds it had).
        notesBox = unionBoxes(placement.notes.map((note) => note.box));
        if (placement.arrangedAny) {
          wall = placedLayout(geometry.layout, placement);
          headBoxes = placement.heads;
        } else {
          wall = geometry.layout;
          headBoxes = geometry.heads;
        }
      }
      heads = new Map([...headBoxes].map(([id, box]) => [id, toRect(box)] as const));
      layout = {
        boards: wall.artboards.map((cell) => ({
          id: cell.id,
          screen: cell.screen === null ? null : (design.screens.find((screen) => screen.id === cell.screen) ?? null),
          viewport: cell.viewport,
          rect: toRect(cell.frame),
          cell,
        })),
        ghost: wall.ghost ? toRect(wall.ghost.box) : null,
        bounds: (() => {
          const all = notesBox === null ? wall.bounds : unionBoxes([...(wall.bounds ? [wall.bounds] : []), notesBox]);
          return all ? toRect(all) : { x: 0, y: 0, w: 0, h: 0 };
        })(),
      };
    }
    placeGhost(layout.ghost);
    const keep = new Set(layout.boards.map((art) => art.id));
    for (const [id, board] of boards) {
      if (!keep.has(id)) {
        boards.delete(id);
        // The Present stage keeps the old screen up until the new one is ready (and the neighbours loaded); the wall drops it.
        if (ctx.present) retire(board, layout.boards[0]);
        else {
          if (popovers.current()?.board === board) popovers.close();
          disposeBoard(board);
        }
      }
    }
    for (const art of layout.boards) {
      const existing = boards.get(art.id);
      if (existing) {
        const resized = existing.art.rect.w !== art.rect.w || existing.art.rect.h !== art.rect.h;
        existing.art = art;
        sizeBoard(existing);
        // A page frame just reflows at its new size, like a resized browser tab.
        if (resized && !pageMode) void load(existing);
      } else {
        const back = ctx.present ? takeBack(art.id) : null;
        if (back !== null) {
          back.art = art;
          sizeBoard(back);
          setRole(back, 'current');
          back.tracker.setComments(back.screenId === (art.screen?.id ?? null) ? ctx.commentsOf(art) : []);
          pins.paint(back);
          boards.set(art.id, back);
          // The saved page data changed while it waited (or it wrote out of sight): it shows old data, so it is loaded again
          // with the data as it is now. The screen that just left stays over it until then (`settleSwap`).
          if (stageData.promote(back, docOf(back)) === 'reload') void load(back);
        } else {
          const made = makeBoard(art);
          if (ctx.present) {
            setRole(made, 'current');
            // The first screen of Present has nothing to crossfade from: it fades in when it is ready (styles.css), as later ones do.
            if (leaving === null && fading.size === 0) made.root.dataset.enter = 'true';
          }
          boards.set(art.id, made);
        }
      }
    }
    baseArt = new Map(layout.boards.map((art) => [art.id, art] as const));
    baseHeads = new Map(heads);
    syncHeads();
    syncArrows();
    for (const board of boards.values()) paint(board);
    placeHeads();
    if (ctx.present) {
      settleSwap();
      syncSpares();
    }
    laidOut.emit();
  };

  // ---------------------------------------------------------------- the free canvas

  /** How far a preview moves this board: its own key's offset, else its row's when it still moves with the row. */
  const offsetOf = (id: string, moves: ReadonlyMap<string, { dx: number; dy: number }>): { dx: number; dy: number } | null => {
    if (arrangement === null) return null;
    const key = arrangement.keyOf.get(id);
    if (key === undefined) return null;
    const own = moves.get(key);
    if (own !== undefined) return own;
    const unit = arrangement.placed.get(id)?.unit ?? null;
    return unit === null || arrangement.pulled.has(key) ? null : (moves.get(unitKeyOf(unit)) ?? null);
  };

  const shiftArt = (art: Artboard, dx: number, dy: number): Artboard => ({
    ...art,
    rect: { x: art.rect.x + dx, y: art.rect.y + dy, w: art.rect.w, h: art.rect.h },
    cell: { ...art.cell, label: { ...art.cell.label, x: art.cell.label.x + dx, y: art.cell.label.y + dy }, frame: { ...art.cell.frame, x: art.cell.frame.x + dx, y: art.cell.frame.y + dy } },
  });

  const preview = (moves: ReadonlyMap<string, { dx: number; dy: number }> | null): void => {
    if (arrangement === null) return;
    for (const board of boards.values()) {
      const base = baseArt.get(board.art.id);
      if (base === undefined) continue;
      const offset = moves === null ? null : offsetOf(board.art.id, moves);
      const next = offset === null || (offset.dx === 0 && offset.dy === 0) ? base : shiftArt(base, offset.dx, offset.dy);
      if (board.art === next) continue;
      const moved = !sameRect(board.art.rect, next.rect);
      board.art = next;
      // Only the boards that move are touched, so a drag costs the same on a wall of 80 boards as on one of 2.
      if (moved) sizeBoard(board);
    }
    layout = { ...layout, boards: layout.boards.map((art) => boards.get(art.id)?.art ?? art) };
    // The user is moving it: nothing of theirs waits for the playback.
    if (moves !== null) reach([...boards.values()].filter((board) => board.art !== baseArt.get(board.art.id)));
    let headsMoved = false;
    const nextHeads = new Map<string, Rect>();
    for (const [rowId, box] of baseHeads) {
      const offset = moves?.get(unitKeyOf(rowId));
      const next = offset === undefined ? box : { x: box.x + offset.dx, y: box.y + offset.dy, w: box.w, h: box.h };
      const was = heads.get(rowId);
      if (was === undefined || !sameRect(was, next)) headsMoved = true;
      nextHeads.set(rowId, next);
    }
    heads = nextHeads;
    if (headsMoved) placeHeads();
  };

  /** Set (or clear) a `data-` flag on the boards and headers behind these keys; an `r:` key reaches its header and the members that move with it. */
  const markKeys = (flag: 'picked' | 'lifted', keys: ReadonlySet<string>): void => {
    for (const board of boards.values()) {
      const key = arrangement?.keyOf.get(board.art.id);
      const unit = arrangement?.placed.get(board.art.id)?.unit ?? null;
      const marked = key !== undefined && (keys.has(key) || (unit !== null && !(arrangement?.pulled.has(key) ?? false) && keys.has(unitKeyOf(unit))));
      if (marked) board.root.dataset[flag] = 'true';
      else delete board.root.dataset[flag];
      // A lifted board's label rides above the labels it passes over (and hides them), not only its frame.
      if (flag === 'lifted') {
        if (marked) board.label.dataset.lifted = 'true';
        else delete board.label.dataset.lifted;
      }
    }
    for (const [rowId, head] of headEls) {
      if (keys.has(unitKeyOf(rowId))) head.root.dataset[flag] = 'true';
      else delete head.root.dataset[flag];
    }
  };
  const markPicked = (keys: ReadonlySet<string>): void => markKeys('picked', keys);
  const markLifted = (keys: ReadonlySet<string>): void => markKeys('lifted', keys);

  /** A direction or flow row that could show the comment's size but shows another: switch it (see `BoardSet.showComment`). */
  const showComment = (comment: Comment): boolean => {
    if (pageMode || comment.screen === null) return false;
    const screenId = comment.screen;
    if (layout.boards.some((art) => art.screen?.id === screenId && art.viewport.id === comment.viewport)) return false;
    const change = showAtForComment(plan, comment);
    if (change === null) return false;
    // Saved like a choice in the row's Show at, so the row stays at the comment's size.
    if (change.kind === 'directions') options.onDirectionViewport?.(change.of, change.viewport);
    else if (change.kind === 'row') options.onRowViewport?.(change.key, change.viewport);
    else options.onFlowViewport?.(change.key, change.viewport);
    rebuild();
    return true;
  };

  // ---------------------------------------------------------------- loading

  async function load(board: Board): Promise<void> {
    if (!board.live) return;
    const file = ctx.fileOf(board.screenId);
    // Pins belong to the artboard's own screen: none while play mode shows another one.
    board.tracker.setComments(board.screenId === (board.art.screen?.id ?? null) ? ctx.commentsOf(board.art) : []);
    paint(board);
    // The document is made from the saved page data as it is now; a spare's is made out of sight.
    if (ctx.present) stageData.loading(board, docOf(board), spares.get(board.art.id) !== board);
    const tasks = [board.main.load(board.screenId, ctx.compare ? null : ctx.version, file)];
    if (ctx.compare && ctx.version !== null) tasks.push(ensureCompare(board).load(board.screenId, ctx.version, file));
    else dropCompare(board);
    board.root.dataset.compare = ctx.compare && ctx.version !== null ? 'true' : 'false';
    await Promise.all(tasks);
    paint(board);
  }

  const syncLive = (): void => {
    syncQueued = false;
    // A rail or page nobody can see loads nothing new and keeps what it has, so coming back is instant. A phone is left as it was.
    if (ctx.disposed || ctx.surfaceSize.w === 0 || (fullTools && document.visibilityState === 'hidden')) return;
    // The part of the wall a drawer or the rail's Tweaks sheet leaves in view: its centre is where the budget aims, so the boards the user sees stay live.
    const covered = camera.coveredInsets();
    const shown = { w: Math.max(0, ctx.surfaceSize.w - covered.right), h: Math.max(0, ctx.surfaceSize.h - covered.bottom) };
    // In screen order (the layout's), not the map's insertion order: a tie for the last live slot goes to the earlier screen.
    const ordered = layout.boards.flatMap((art) => boards.get(art.id) ?? []);
    const live = new Set(liveBoards(ordered.map((board) => ({ id: board.art.id, rect: board.art.rect })), camera.get(), shown, ctx.liveBudget, FRAME_UNLOAD_MARGIN).map((entry) => entry.id));
    for (const board of boards.values()) {
      const shouldLive = live.has(board.art.id);
      if (shouldLive && !board.live) {
        board.live = true;
        paint(board);
        if (board.main.state() === 'idle') void load(board);
      } else if (!shouldLive && board.live) {
        board.live = false;
        board.main.unload();
        board.compare?.unload();
        board.placements = [];
        paint(board);
      }
    }
  };

  ctx.scope.listen(document, 'visibilitychange', () => {
    if (document.visibilityState === 'visible') syncLive();
  });

  const reset = (board: Board): void => {
    board.screenId = board.art.screen?.id ?? null;
    board.scroll = { x: 0, y: 0 };
    void load(board);
  };

  const offStage = (): Board[] => [...(leaving === null ? [] : [leaving]), ...fading.keys(), ...spares.values()];

  return {
    values,
    at: (point: Point) => boardAt(camera.get(), [...boards.values()].filter((entry) => !isHeld(entry)).map((entry) => ({ rect: entry.art.rect, board: entry })), point)?.board ?? null,
    get: (id) => boards.get(id),
    first: () => boards.values().next().value,
    shownScreen: () => {
      const on = leaving ?? boards.values().next().value;
      return on === undefined ? undefined : (on.art.screen?.id ?? null);
    },
    forComment: (comment) =>
      layout.boards.map((art) => boards.get(art.id)).find((candidate) => candidate && candidate.art.screen?.id === (comment.screen ?? undefined) && candidate.art.viewport.id === comment.viewport) ??
      [...boards.values()].find((candidate) => comment.screen === null && candidate.art.viewport.id === comment.viewport),
    showComment,
    bounds: () => layout.bounds,
    rows: () => {
      const rows: DragRow[] = [];
      for (const screen of ctx.screens()) {
        // A direction is not a row of its own: it moves with its original. A flow's later step moves with its first, a row's later
        // member with its first.
        if (plan.directions.memberOf.has(screen.id)) continue;
        const flowRow = plan.flows.stepOf.get(screen.id);
        if (flowRow !== undefined && flowRow !== screen.id) continue;
        const groupRow = plan.rowGroups.memberOf.get(screen.id);
        if (groupRow !== undefined && groupRow !== screen.id) continue;
        const ids = rowScreenIds(screen.id);
        const own = layout.boards.filter((art) => art.screen !== null && ids.has(art.screen.id));
        if (own.length === 0) continue;
        // A grouped row's header is part of the row: a line dropped above it sits above the header.
        const head = heads.get(screen.id);
        rows.push({ id: screen.id, top: Math.min(...own.map((art) => art.cell.label.y), ...(head ? [head.y] : [])), bottom: Math.max(...own.map((art) => art.rect.y + art.rect.h)) });
      }
      return rows;
    },
    rowBox: (screenId) => {
      const ids = rowScreenIds(screenId);
      const own = layout.boards.filter((art) => art.screen !== null && ids.has(art.screen.id));
      if (own.length === 0) return null;
      const left = Math.min(...own.map((art) => art.rect.x));
      const head = heads.get(screenId);
      const top = Math.min(...own.map((art) => art.cell.label.y), ...(head ? [head.y] : []));
      return { x: left, y: top, w: Math.max(...own.map((art) => art.rect.x + art.rect.w)) - left, h: Math.max(...own.map((art) => art.rect.y + art.rect.h)) - top };
    },
    rowScreenIds,
    groupRowOf: (rowId) => {
      const flow = plan.flows.rows.get(rowId);
      if (flow !== undefined) return { kind: 'flow', name: flow.name, count: flow.steps.length };
      const row = plan.rowGroups.rows.get(rowId);
      return row === undefined ? null : { kind: 'row', name: row.name, count: row.members.length };
    },
    isFirstOfRow,
    rebuild,
    // Screens added on another wall change no board here, so no rebuild: the "+ Screen" board still says whether there is room.
    // Shown either way while it is full or has room, so only its words and its state change.
    paintGhost: () => {
      if (!pageMode && ghost !== null && ghost.root.isConnected) paintGhost(ghostFull(ghostInputNow()));
    },
    load,
    reset,
    paint,
    paintLabel,
    placeLabels: () => {
      for (const board of boards.values()) placeLabel(board);
      placeHeads();
    },
    markRecent: (sources) => {
      recent = sources;
      for (const board of boards.values()) {
        const wasLit = board.root.dataset.recent === 'true';
        paintRecent(board);
        if (wasLit && board.root.dataset.recent === 'true') {
          // Written again while still lit: take the attribute off for a frame so the fade starts over.
          delete board.root.dataset.recent;
          void board.root.offsetWidth;
          board.root.dataset.recent = 'true';
        }
      }
    },
    recent: () => recent,
    queueSync: () => {
      if (syncQueued) return;
      syncQueued = true;
      requestAnimationFrame(syncLive);
    },
    spares: () => [...spares.values()],
    setHeld,
    isHeld,
    heldKeys: () => held,
    byKey: (key) => [...boards.values()].find((board) => keyOfArt(board.art) === key),
    reach,
    onReach: reached.add,
    onHeld: heldChanged.add,
    offStage,
    arrangement: () => arrangement,
    preview,
    markPicked,
    markLifted,
    onLayout: laidOut.add,
    headEl: (rowId) => headEls.get(rowId)?.root,
    setFresh: (keys) => {
      fresh = keys;
      for (const board of boards.values()) paintLabel(board);
    },
    dataChanged: (writerId) => {
      if (!ctx.present) return;
      const writer = writerId === null ? undefined : (boards.get(writerId) ?? offStage().find((board) => board.art.id === writerId));
      stageData.changed(writer ?? null);
    },
    dispose: () => {
      for (const board of boards.values()) disposeBoard(board);
      boards.clear();
      clearHold();
      if (leaving !== null) disposeBoard(leaving);
      leaving = null;
      for (const [board, timer] of fading) {
        clearTimeout(timer);
        disposeBoard(board);
      }
      fading.clear();
      for (const spare of spares.values()) disposeBoard(spare);
      spares.clear();
      for (const head of headEls.values()) {
        head.select.dispose();
        head.root.remove();
      }
      headEls.clear();
      for (const arrows of arrowEls.values()) for (const arrow of arrows) arrow.remove();
      arrowEls.clear();
      ghost?.root.remove();
      ghost = null;
    },
  };
};
