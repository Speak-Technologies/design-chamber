// Types shared by the wall's modules. A leaf: it imports nothing from the other wall files, so
// every module can use `Board`, `Artboard` and `WallOptions` without a circular import.

import type { PinPlacement, PinTracker } from '../../guest/anchoring.ts';
import type { Camera, WallArtboard } from '../../guest/camera.ts';
import type { AskElement, CreateCommentBody, PatchCommentBody } from '../../shared/api.ts';
import type { FrameToPageMessage, HitElement, PresentKeys } from '../../shared/bridge-protocol.ts';
import type { Screen, Viewport } from '../../shared/types.ts';
import type { BtnHandle } from '../components/kit.ts';
import type { PickCheck } from '../model/edit-text-model.ts';
import type { Point } from '../model/wall-model.ts';
import type { CardHandle } from './comment-ui.ts';
import type { FrameSlot } from './frame-slot.ts';

export type Rect = { x: number; y: number; w: number; h: number };

/** One artboard as the wall draws it: the guest layout cell plus its screen and frame rect. */
export type Artboard = { id: string; screen: Screen | null; viewport: Viewport; rect: Rect; cell: WallArtboard };
/** `ghost`: the "+ Screen" board's box in world px, or null while it is not shown (Play, an old version, the cap, a page). */
export type WallLayout = { boards: Artboard[]; ghost: Rect | null; bounds: Rect };

export type WallOptions = {
  slug: string;
  compact: boolean;
  /**
   * `wall`: the pan/zoom canvas. `page`: one frame shown like a browser tab (a page design). `present`: the Present stage
   * (Phase 3 AD-10), one screen at one size scaled to fit, its frame in the bridge's present mode; `present` says which.
   */
  presentation: 'wall' | 'page' | 'present';
  /** Present presentation only: what the one frame shows, and who hears its messages first. */
  present?: PresentStageOptions;
  /** Page presentation: `PAGE_FILL_VIEWPORT_ID` (Full width) or a viewport id. */
  initialPageView?: string;
  /** Screen px of the wall's right edge a drawer currently covers (laid over it on narrow pages). */
  coveredRight?: () => number;
  /** Screen px of the wall's bottom edge something covers: the rail's Tweaks sheet, which leaves the wall live above it. */
  coveredBottom?: () => number;
  initialCamera: Camera | null;
  /**
   * Walls (Phase 4 AD-C4): the id of the wall that is open, read on every layout. The wall is fed only that wall's screens
   * (`model/walls-model.ts` `scopeDetail`); this names the wall the arrangement and the notes are placed on. Absent: the first.
   */
  openWall?: () => string | null;
  /** Walls: every screen of the canvas and the open wall's, for the "+ Screen" board (the wall is fed only the open wall). Null/absent: what it was fed. */
  screenCounts?: () => { all: number; open: number } | null;
  onScale: (scale: number) => void;
  onCameraSettled: (camera: Camera) => void;
  createComment: (body: CreateCommentBody) => Promise<void>;
  updateComment: (id: string, patch: PatchCommentBody) => Promise<void>;
  deleteComment: (id: string) => Promise<void>;
  /** Play mode asked to open an external URL; the page confirms with the user. */
  onExternal: (url: string) => void;
  onNotice: (message: string) => void;
  /** A click on an embedded data part in Play or Present (AD-D18): the frame's `ref` alone, checked again by the opener. */
  onOpenPart?: (ref: string) => void;
  /** A file drag is over a design frame (the bridge's `drag-files`): the viewer raises its drop layer (Phase 3 AD-15). */
  onDragFiles?: () => void;
  /** Anchor resolution finished or a frame changed state: detached pins and remote references may have changed. */
  onStatus: () => void;
  /**
   * Seam S6 (Phase 1, send one pin): send one open comment to the chat, saving `body` first when it was edited.
   * Nobody passes it yet; when set, `popover-layer.openThread` hands it to the thread card as `onSend`.
   */
  onSendComment?: (id: string, body: string) => Promise<void>;
  /**
   * Phase 2 directions (§6.3): the viewport id a direction row is shown at, by its original's screen id (undefined → the first of the
   * original's viewports), and the "Show at" select changing it. The view keeps the choice in `host.storage` `view:<slug>`.
   */
  directionViewport?: (of: string) => string | undefined;
  onDirectionViewport?: (of: string, viewportId: string) => void;
  /** The same for a flow row, by the flow's key (`FlowMark.key`): undefined → the first size every step shares. */
  flowViewport?: (key: string) => string | undefined;
  onFlowViewport?: (key: string, viewportId: string) => void;
  /** The same for a row group, by its key (`RowMark.key`), saved apart from flows so a "Home" row and a "Home" flow never share a size. */
  rowViewport?: (key: string) => string | undefined;
  onRowViewport?: (key: string, viewportId: string) => void;
  /** "Keep this one" was pressed on a direction row's board (the directions feature turns it into one request). */
  onKeepDirection?: (press: DirectionKeepPress) => void;
  /** P on the wall (or forwarded by a frame) with no modifier: start Present (Phase 3 AD-10). Absent: P does nothing. */
  onPresentKey?: () => void;
};

/** The Present stage's one frame (`presentation: 'present'`). */
export type PresentStageOptions = {
  /** The screen on stage (null: a page design's `index.html`) and the viewport id it is shown at. Read on every layout. */
  target: () => { screen: string | null; viewport: string };
  /** The key set the stage frame runs with: `sequence` on a canvas, `scroll` on a page design (B15-5). */
  keys: PresentKeys;
  /** A message from the stage frame, before the wall acts on it; true when Present used it and the wall should not. */
  onMessage: (message: FrameToPageMessage) => boolean;
  /** A folded group of pins was pressed: the stage cannot zoom in, so Present lists them (`anchor` is the badge). */
  onCluster: (ids: readonly string[], anchor: HTMLElement) => void;
  /** Screens to keep loaded beside the one on stage (at the same size), so a move swaps at once. Read on every layout. */
  neighbours?: () => readonly string[];
};

/** A press on "Keep this one": `of` is the row's original, `keep` the board's screen (`of` itself for Current). */
export type DirectionKeepPress = { of: string; keep: string };

/**
 * Seam S4 (Phase 1, ask bar): the element the user clicked to comment on. `key` is
 * `${artboardId}:${anchor.selector}`; `where` is the composer's own location label.
 */
export type WallSelection = { key: string; element: AskElement; tag: string; where: string };
export type WallSelectionEvent =
  | { type: 'selected'; selection: WallSelection }
  /** A comment was added on the selected element (same `key`): the element has a comment now. */
  | { type: 'commented'; key: string }
  | { type: 'cleared' };

/**
 * Phase 2 (Edit text): an element the user picked in Edit mode, with what the frame and the file say
 * about editing it. `check` settles once both answered (it never rejects); `purpose` is `edit` for a
 * double-click. Only the wall creates picks; the edit feature reads them and never writes through the wall.
 */
export type WallPick = {
  id: number;
  purpose: 'click' | 'edit';
  selection: WallSelection;
  board: Board;
  element: HitElement;
  /** Where the user clicked, in frame px (the probe is asked at the same point). */
  framePoint: Point;
  /** The screen the element is in (null on a page). */
  screen: string | null;
  check: Promise<PickCheck>;
};

export type Board = {
  art: Artboard;
  root: HTMLElement;
  placeholder: HTMLElement;
  overlay: HTMLElement;
  /** Where the board's pins go: a box of its size over the drawings on a wall, else `overlay`. */
  pinHost: HTMLElement;
  hover: HTMLElement;
  hoverTag: HTMLElement;
  selected: HTMLElement;
  label: HTMLElement;
  labelText: HTMLElement;
  labelStatus: HTMLElement;
  /** The ⋯ button of the screen menu: shown on a canvas row's first label in Edit mode (board-set decides). */
  menu: HTMLButtonElement;
  /** "Keep this one" on a direction row's board with room for it (else the ⋯ menu has it). Hidden on every other board. */
  keep: BtnHandle;
  main: FrameSlot;
  compare: FrameSlot | null;
  /** Screen the frame currently shows; differs from `art.screen` after play-mode navigation. */
  screenId: string | null;
  scroll: Point;
  tracker: PinTracker;
  placements: PinPlacement[];
  pins: Map<string, HTMLButtonElement>;
  /** Count badges standing in for pins that would overlap at this zoom. */
  clusters: HTMLButtonElement[];
  live: boolean;
  /** Present stage: kept loaded out of sight, beside the screen on show. Its frame runs in Edit until it comes back. */
  away: boolean;
};

/**
 * The user opened a screen's ⋯ menu; the screens feature draws it (the wall only reports the press). `part`: `flow` is a flow
 * row's header (`screenId` is its first step), `step` one step's label; `row` a row group's header (`screenId` is its first
 * member), `member` one member's label; absent is a screen row's or a direction row's menu.
 */
/** `viewport`: the size of the board whose ⋯ was pressed (a board's label); absent for a row's header. */
export type ScreenMenuPress = { screenId: string; anchor: HTMLElement; part?: 'flow' | 'step' | 'row' | 'member' | 'size'; viewport?: string };

/** A screen dropped into a new place by dragging its label: the whole new order, ids as the design lists them. */
export type ScreenMove = { id: string; order: string[] };

/** What the controllers built before the board set need from it (a narrow view, so they do not import it). */
export type BoardLookup = {
  values: () => IterableIterator<Board>;
  /** The artboard under a point of the wall surface (screen px), if any. */
  at: (point: Point) => Board | null;
};

/** The one open card (a composer or a comment thread) and the artboard it floats over. */
export type Popover = {
  card: CardHandle;
  board: Board;
  commentId: string | null;
  draftKey: string;
  /** A composer: the selection it is for, and how to move the box it is drawn against. */
  composer?: { key: string; move: (rect: Rect) => void };
};
