// The wall: an infinite pan/zoom surface of artboards (screens × viewports), each a sandboxed
// design frame. Used by the full-screen canvas page (P2), the page viewer (P6) and the compact
// rail viewer (R2). This file is only the wiring: it builds the controllers below in dependency
// order and exposes them as the `WallHandle`.
//
// `presentation: 'page'` is the same machinery with one frame shown like a browser tab: no pan,
// no zoom, no label row. The frame fills the stage (Full width) or sits at a viewport's width,
// shrunk to fit and centred; the camera comes from `pageCamera`. Pins work the same way.
//
// Modules (all in this folder unless noted; imports point one way, later wiring uses `late`):
//   wall-types.ts         Board, Artboard, WallOptions: the types everything shares
//   wall-context.ts       shared state (design, mode, version, page view…) and read-only getters
//   camera-controller.ts  pan/zoom state, fit, page layout, surface size, covered insets
//   popover-layer.ts      the open composer or thread card
//   pin-layer.ts          pins and count badges
//   hit-controller.ts     hover outlines and click-to-comment hit tests
//   pick-layer.ts         a picked element: what the frame and the file say about editing its text
//   board-set.ts          artboards: layout, frames, placeholders, labels (status), live budget
//   frame-messages.ts     what a message from a design frame does
//   input-controller.ts   keyboard, wheel, pointer; decisions come from ../model/wall-input.ts

import type { Camera } from '../../guest/camera.ts';
import { anchorStatesOf } from '../../guest/anchoring.ts';
import type { StorageBatch } from '../../guest/bridge/storage-shim.ts';
import { createSourceCache } from '../../guest/source-cache.ts';
import type { DesignDetailResponse } from '../../shared/api.ts';
import type { AnchorState } from '../../shared/types.ts';
import type { BridgeMode, FrameToPageMessage, StyleDecl, TokenVar } from '../../shared/bridge-protocol.ts';
import { createBoardSet } from './board-set.ts';
import { createCameraController, type CameraController, type CameraHooks } from './camera-controller.ts';
import { createFrameMessageHandler } from './frame-messages.ts';
import { setSlotTokens, slotTokens } from '../model/slot-seed.ts';
import { createHitController } from './hit-controller.ts';
import { createInspectLayer, type InspectAnswer } from './inspect-layer.ts';
import { mountFloorHint } from './floor-hint.ts';
import { createInputController, type InputController } from './input-controller.ts';
import { createPickLayer } from './pick-layer.ts';
import { createPinLayer } from './pin-layer.ts';
import { createPopoverLayer } from './popover-layer.ts';
import { createReorderController } from './reorder-controller.ts';
import { createListeners } from '../model/listeners.ts';
import { playMoveTarget } from '../model/links-model.ts';
import { viewStateOf, type ViewFocus } from '../model/view-report-model.ts';
import { reportWall } from '../components/view-report.ts';
import { panBy } from '../../guest/camera.ts';
import { revealPan } from '../model/screens-model.ts';
import { screenToFrame } from '../model/wall-model.ts';
import { feed, store } from '../guest.ts';
import { createWallContext, late, postMode } from './wall-context.ts';
import { createArrangeController, type ArrangeSeam } from './arrange-controller.ts';
import { createNotesLayer, type NotesSeam } from './notes-layer.ts';
import { createLinkCards } from './link-card.ts';
import { arrangeSurface, unionRect } from '../model/arrange-model.ts';
import { hasFullTools } from '../model/surface-model.ts';
import { currentDevice } from '../components/device.ts';
import type { Rect, Board, BoardLookup, ScreenMenuPress, ScreenMove, WallOptions, WallPick, WallSelection, WallSelectionEvent } from './wall-types.ts';
import type { PickCheck } from '../model/edit-text-model.ts';

export type { ScreenMenuPress, ScreenMove, WallOptions, WallPick, WallSelection, WallSelectionEvent } from './wall-types.ts';

export type WallHandle = {
  el: HTMLElement;
  /** The layer over the wall where cards float (surface px); the edit feature puts its toolbar and editor here. */
  overlay: HTMLElement;
  /** The surface's size in CSS px. */
  size: () => { width: number; height: number };
  setDetail: (detail: DesignDetailResponse) => void;
  setMode: (mode: BridgeMode) => void;
  /** The Present stage went up over this wall, or came down: under it the frames run in Edit, so nothing the user started plays on unseen. */
  setCovered: (covered: boolean) => void;
  setHiddenViewports: (ids: readonly string[]) => void;
  /** Page presentation: show Full width (`PAGE_FILL_VIEWPORT_ID`) or one viewport's width. */
  setPageView: (id: string) => void;
  /** Ids of comments whose element was not found in the current document. */
  detachedIds: () => ReadonlySet<string>;
  /** Anchor state of every pin a loaded artboard has placed, for the revision prompt. */
  anchorStates: () => Record<string, AnchorState>;
  /** Remote URLs the loaded documents referenced (blocked inside designs). */
  externalRefs: () => string[];
  /** Show a saved version (read only); `compare` splits each artboard: version left, current right. */
  setVersion: (version: string | null, compare: boolean) => void;
  setShowPins: (show: boolean) => void;
  /** Reload the artboards of these sources (screen ids; null = the page); all when omitted. Unwritten or failed artboards always retry. */
  reload: (sources?: ReadonlySet<string | null>) => void;
  zoomStep: (factor: number) => void;
  zoomReset: () => void;
  fit: () => void;
  /** Fit again unless the user moved the camera (the covered area changed). */
  refit: () => void;
  getCamera: () => Camera;
  /** Where the drawings are (world px), for Fit and the map. */
  setDrawn: (boxes: () => readonly Rect[]) => void;
  /** The drawings changed: the map draws again. */
  drawnChanged: () => void;
  /** Walls: show a camera kept for this wall, or fit the wall when there is none (null). */
  setCamera: (camera: Camera | null) => void;
  /** Bring a comment's pin into view and open its thread. */
  focusComment: (id: string) => void;
  focus: () => void;
  /**
   * Seam S4 (ask bar): the element selection changed (`selected`, `commented`, `cleared`). The
   * listener list is live now; the events start firing when the ask branch fills in `popover-layer`.
   * Returns the unsubscribe function.
   */
  onSelection: (listener: (event: WallSelectionEvent) => void) => () => void;
  /** Seam S4: forget the selected element (the ask bar's chip was removed). */
  clearSelection: () => void;
  /**
   * Edit text (Phase 2 §3.5), read-only seams: an element was picked (click, or double-click for `edit`).
   * The wall asks the frame and reads the file; nothing here writes.
   */
  onPick: (listener: (pick: WallPick) => void) => () => void;
  /** The camera or a frame's scroll moved: anchored chrome follows (or closes). */
  onMoved: (listener: () => void) => () => void;
  /** Ctrl/⌘+Z was pressed on the wall. */
  onUndoEdit: (listener: () => void) => () => void;
  /** The picked element's box in surface px at the current camera. */
  pickBox: (pick: WallPick) => Rect;
  /** Ask the frame and the file again at the pick's point (after a stale refusal). */
  recheckPick: (pick: WallPick) => Promise<PickCheck>;
  /** Outline the picked element, or hide the outline with `null`. */
  ringPick: (pick: WallPick | null) => void;
  /** Let the picked part go, however it was picked (a press, a Layers row): its card when it is empty, its outline. A card with words in it keeps its part. */
  dropPick: () => void;
  /**
   * Properties (Phase 4 AD-H3, AD-H4), read only like `onPick`: ask the pick's frame for its report on the element (it also
   * names the element a preview goes on), show a live preview on it (`null` clears it; values already checked by the
   * caller), and hear when a board's frame loads again (its preview and report are gone). Nothing here writes.
   */
  inspectPick: (pick: WallPick) => Promise<InspectAnswer>;
  previewStyle: (pick: WallPick, decls: readonly StyleDecl[] | null) => void;
  onFrameReady: (listener: (board: Board) => void) => () => void;
  /**
   * Layers (Phase 4 WP-C5b), read only like `onPick`: the live board that shows this screen (a page's one board is screen null), and
   * a click at a frame point as if the user had pressed there (the composer and the pick start as they do for a press).
   */
  boardOf: (screen: string | null) => Board | null;
  clickAt: (board: Board, frame: { x: number; y: number }) => void;
  /** The live board under a client point and that point in its frame px; null when none is there or its frame isn't ready. */
  frameAt: (client: { clientX: number; clientY: number }) => { board: Board; frame: { x: number; y: number } } | null;
  /** Open the comment composer for a pick, or focus it when it is already open. */
  openComment: (pick: WallPick) => void;
  /** The open comment card, if any (the toolbar sits next to it). */
  cardEl: () => HTMLElement | null;
  /** The open card holds unsaved text: it stays through moves, and so does what is shown with it. */
  cardHasDraft: () => boolean;
  /** The selection toolbar, placed with the comment card so neither covers the other; null when it goes. */
  setCardCompanion: (toolbar: HTMLElement | null) => void;
  /** Close the open comment card unless it holds text the user typed. */
  closeEmptyCard: () => void;
  /** Close the open card whatever it holds. */
  closeCard: () => void;
  /** The part of an open comment composer moved (a swap, a relocate): its ring and card follow the pick's new box. */
  moveCardAnchor: (pick: WallPick) => void;
  /** The inline editor opened or closed: while it is open the wall ignores presses and hover. */
  setEditing: (editing: boolean) => void;
  /**
   * Tweaks preview (Phase 2 §4.4): wear these custom properties on every frame, on top of tokens.css, without a reload;
   * `[]` clears. Posts once per animation frame however fast a slider moves; a frame that loads later reads it too.
   */
  setTokenPreview: (vars: readonly TokenVar[]) => void;
  /**
   * Saved page data (Phase 2 §8.4): a frame that shows the live design wrote to its `localStorage`. The listener gets the board's id and the
   * batch; the saved-page-data controller keeps the one store. Nothing from an old version's frame arrives here.
   */
  onStorageBatch: (listener: (boardId: string, batch: StorageBatch) => void) => () => void;
  /**
   * Sizes (Phase 4 C-4), read only: a frame reported how tall its document is (`ready`, then `size` when it changes). The listener gets the
   * board's id and the document height in px; the print page strip counts pages from it. Advisory (a design can forge it for its own board).
   */
  onDocHeight: (listener: (boardId: string, docHeight: number) => void) => () => void;
  /** Push accepted changes to the live design's other ready frames (`storage-sync`); the writer's own board is skipped. */
  syncStorage: (batch: StorageBatch, exceptBoardId: string | null) => void;
  /** Seam S5 (build strip): highlight the boards of these sources (screen ids; null = the page); null clears. */
  markRecent: (sources: ReadonlySet<string | null> | null) => void;
  /**
   * Watch the agent build: boards (by `a:` key) kept on their placeholder until their step (board-set.ts). `boardByKey` finds
   * any board, held ones too; `onReach` reports held boards the user reached for; `onHeld` says the set changed.
   */
  setHeld: (keys: ReadonlySet<string>) => void;
  heldKeys: () => ReadonlySet<string>;
  boardByKey: (key: string) => Board | undefined;
  onReach: (listener: (keys: readonly string[]) => void) => () => void;
  onHeld: (listener: () => void) => () => void;
  /**
   * Screen management (Phase 2 §5.4), read-only seams like `onPick`: the wall reports a press on a screen's ⋯ button, on the
   * "+ Screen" board, and a label dropped in a new place; the screens feature turns them into requests.
   */
  onScreenMenu: (listener: (press: ScreenMenuPress) => void) => () => void;
  onGhost: (listener: (anchor: HTMLElement) => void) => () => void;
  /** The canvas's row: ask for a new screen from another button than the "+ Screen" board; the box opens at `anchor`. */
  askForScreen: (anchor: HTMLElement) => void;
  /** The canvas's row: the Hand tool on or off. */
  setPanTool: (on: boolean) => void;
  /** The canvas's drawings: called on every camera change, in the frame that moves the boards. */
  onCamera: (listener: (camera: Camera) => void) => () => void;
  onReorder: (listener: (move: ScreenMove) => void) => () => void;
  /**
   * The free canvas (Phase 4 C-1): the boards as arranged, the selection, and the layout changes the user asks for (the
   * arrange feature sends them). Null on a page and on the Present stage. `editable` is false on the rail and a phone.
   */
  arrange: ArrangeSeam | null;
  /**
   * Notes, stickies, sections and arrows (Phase 4 C-2): drawn from the placement on every surface, changed only where
   * `editable` (the full-screen page of a canvas). Null where `arrange` is.
   */
  notes: NotesSeam | null;
  /** A screen action is running: the ⋯ buttons and dragging are off, and the screen it is about (if any) shows progress. */
  setScreensBusy: (busy: { id: string | null } | null) => void;
  /** Pan the least that shows a screen's whole row (a moved or copied one); no zoom change. */
  revealScreen: (id: string) => void;
  /**
   * Show links and Play from here (Phase 4 WP-C6), read only: the layer the connectors are drawn in (world px, under the camera's
   * transform), every board with where it stands (`art.rect`, `scroll`, `live`), and a camera move to a screen's board (the one at
   * `viewport` when it has one). `focusScreen` is false when no board shows that screen.
   */
  world: HTMLElement;
  boardList: () => Board[];
  focusScreen: (id: string, viewport?: string) => boolean;
  /** The screen the user last centred or picked an element on, or null: where Present starts (AD-10). */
  selectedScreen: () => string | null;
  /** Present stage: the target changed (another step or size); lay the one frame out again, back on the target's own screen. */
  setPresentTarget: () => void;
  /** Present stage: the screen on show right now. The old one stays until the new one is ready, so this can trail the target. */
  presentShown: () => string | null | undefined;
  /** Present stage, Comment's one armed click: ask the frame what is at this client point and open the composer on it. False off the screen. */
  commentAt: (client: { clientX: number; clientY: number }) => boolean;
  /** Present stage: open a comment's card on the one board (a pick from a folded group's list). */
  openPin: (id: string) => void;
  dispose: () => void;
};

export const createWall = (options: WallOptions, initialDetail: DesignDetailResponse): WallHandle => {
  const ctx = createWallContext(options, initialDetail);
  const { pageMode, surface } = ctx;

  // Wiring order: context → camera → popovers → pins → hit → boards → input → frame messages.
  // These four are the only forward references; each is bound below, before the first use.
  const hooks = late<CameraHooks>('the camera hooks');
  const boardLookup = late<BoardLookup>('the board set');
  const input = late<InputController>('the input controller');
  const frameMessage = late<(board: Board, message: FrameToPageMessage) => void>('the frame message handler');

  // What the user has in view, told to the service so the agent can answer "this one" (components/view-report.ts).
  // The picture is decided by model/view-report-model.ts; the wall only says when it may have changed.
  let focused: ViewFocus | null = null;
  let selected: WallSelection | null = null;
  const reportView = (): void => {
    if (ctx.disposed) return;
    const { design } = ctx.detail;
    reportWall(
      viewStateOf({
        slug: options.slug,
        isPage: pageMode,
        mode: ctx.mode,
        pageView: ctx.pageView,
        screenIds: design.screens.map((screen) => screen.id),
        viewportIds: design.viewports.map((viewport) => viewport.id),
        focus: focused,
        selection: selected?.element ?? null,
      }),
    );
  };

  const cameraBase = createCameraController(ctx, hooks);
  // A page never zooms and Present has no zoom; the wall says when it can go no further out.
  const floorHint = pageMode ? null : mountFloorHint(ctx.overlay, ctx.scope);
  // A board centred by its label (or by a comment's pin) is the screen the user is looking at.
  const camera: CameraController = {
    ...cameraBase,
    focusBoard: (board) => {
      boards.reach([board]);
      cameraBase.focusBoard(board);
      focused = { screen: board.art.screen?.id ?? null, viewport: board.art.viewport.id };
      reportView();
    },
  };
  const selection = createListeners<[WallSelectionEvent]>();
  ctx.scope.add(
    selection.add((event) => {
      if (event.type === 'selected') selected = event.selection;
      else if (event.type === 'cleared' || selected?.key === event.key) selected = null;
      reportView();
    }),
  );
  const popovers = createPopoverLayer(ctx, camera, { emitSelection: selection.emit });
  // The source behind an Edit text check: one fetch per selection burst, dropped when the file changes (guest/source-cache.ts).
  const sources = createSourceCache({ load: (slug, screen) => store.loadSource(slug, screen) });
  ctx.scope.add(feed.subscribe((batch) => sources.applyChanges(batch)));
  ctx.scope.add(sources.clear);
  const picks = createPickLayer(ctx, {
    camera,
    warm: (screen) => void sources.get(options.slug, screen).catch(() => undefined),
    dropSources: sources.clear,
  });
  const inspect = createInspectLayer();
  const undoEdit = createListeners();
  const screenMenu = createListeners<[ScreenMenuPress]>();
  const ghostPress = createListeners<[HTMLElement]>();
  const reorders = createListeners<[ScreenMove]>();
  const cameraMoves = createListeners<[Camera]>();
  const storageBatches = createListeners<[string, StorageBatch]>();
  const docHeights = createListeners<[string, number]>();
  const pins = createPinLayer(ctx, camera, popovers, boardLookup);
  const hit = createHitController(ctx, { camera, popovers, picks, boards: boardLookup, isPanning: () => input().isPanning() });
  const boards = createBoardSet(ctx, {
    camera,
    pins,
    popovers,
    onFrameMessage: (board, message) => frameMessage()(board, message),
    onScreenMenu: screenMenu.emit,
    onGhost: ghostPress.emit,
  });
  boardLookup.bind(boards);
  const reorder = createReorderController(ctx, { camera, boards, onDrop: reorders.emit });
  hooks.bind({
    closePopover: () => {
      popovers.closeForMove();
      picks.notifyMoved();
    },
    clearHover: hit.clearHover,
    bounds: () => {
      const own = boards.bounds();
      return unionRect([...(own.w > 0 && own.h > 0 ? [own] : []), ...ctx.drawn()]) ?? own;
    },
    rebuildLayout: boards.rebuild,
    // Every camera change and wall resize comes through here: the labels, and the open card with its element.
    placeLabels: () => {
      boards.placeLabels();
      popovers.follow();
      arrange?.cameraMoved();
      cameraMoves.emit(camera.get());
    },
    atFloor: () => floorHint?.show(),
    scaleChanged: pins.scaleChanged,
    queueSync: boards.queueSync,
    boardHeld: () => arrange?.holding() ?? false,
  });
  // Before the input controller, so its listeners hear a press first (they are capture listeners either way).
  const arrange = pageMode
    ? null
    : createArrangeController(ctx, { camera, boards, popovers, hit, reorder }, arrangeSurface({ phone: !hasFullTools(currentDevice().form), kind: initialDetail.design.kind, present: ctx.present }) === 'edit');
  // Its keys go to the input controller made just below; a card's page can only send one long after.
  const links = arrange === null ? null : createLinkCards(ctx, camera, (key, shift) => void inputController.shortcut(key, shift));
  const notes = arrange === null || links === null ? null : createNotesLayer(ctx, { camera, boards, arrange, hit, popovers, links, onLink: options.onExternal });
  const inputController = createInputController(ctx, { camera, boards, popovers, hit, onUndoEdit: undoEdit.emit, reorder });
  input.bind(inputController);
  // Play from here (WP-C6): a link to a screen of the open wall moves the camera to its board (not on a phone, which swaps the frame).
  const playMove = (from: Board, href: string): boolean => {
    if (ctx.present || options.presentation !== 'wall') return false;
    const all = [...boards.values()];
    const id = playMoveTarget({ href, screens: ctx.screens(), onWall: new Set(all.flatMap((board) => (board.art.screen === null ? [] : [board.art.screen.id]))), compact: !hasFullTools(currentDevice().form) });
    if (id === null) return false;
    const shown = all.filter((board) => board.art.screen?.id === id);
    const to = shown.find((board) => board.art.viewport.id === from.art.viewport.id) ?? shown[0];
    if (to === undefined) return false;
    camera.focusBoard(to);
    return true;
  };
  // The handler reads sources through the view's cache and can reach nothing that writes (E1, see frame-messages.ts).
  frameMessage.bind(
    createFrameMessageHandler(ctx, { camera, hit, popovers, picks, load: boards.load, shortcut: inputController.shortcut, inspect, playMove: (from, href) => playMove(from, href), storage: (board, batch) => storageBatches.emit(board.art.id, batch), docHeight: (board, height) => docHeights.emit(board.art.id, height) }, { loadSource: (slug, screen) => sources.get(slug, screen ?? null) }),
  );

  boards.rebuild();
  camera.apply();
  reportView();

  let previewFrame = 0;
  let placedWall = options.openWall?.() ?? null;

  return {
    el: surface,
    overlay: ctx.overlay,
    size: ctx.size,
    setDetail: (next) => {
      // Another wall was opened (AD-C4): the boards, the arrangement and the notes are the other wall's, whatever its screens are.
      const wallNow = options.openWall?.() ?? null;
      const wallChanged = wallNow !== placedWall;
      placedWall = wallNow;
      const structureChanged =
        wallChanged ||
        JSON.stringify(next.design.screens) !== JSON.stringify(ctx.detail.design.screens) ||
        JSON.stringify(next.design.viewports) !== JSON.stringify(ctx.detail.design.viewports) ||
        next.design.kind !== ctx.detail.design.kind;
      // The user's arrangement (layout.json) or the agent's notes changed: the boards are placed again, the camera stays.
      const placementChanged = !structureChanged && ((next.layout?.sha ?? null) !== (ctx.detail.layout?.sha ?? null) || JSON.stringify(next.design.notes ?? null) !== JSON.stringify(ctx.detail.design.notes ?? null));
      ctx.detail = next;
      if (placementChanged) {
        boards.rebuild();
        camera.apply();
      }
      if (structureChanged) {
        boards.rebuild();
        if (ctx.surfaceSize.w > 0) camera.quietFit();
        camera.apply();
        reportView();
      }
      if (!structureChanged && !placementChanged) boards.paintGhost();
      pins.paintAll();
      for (const board of boards.values()) boards.paintLabel(board);
      popovers.refresh();
    },
    setMode: (next) => {
      if (next === ctx.mode) return;
      ctx.mode = next;
      surface.dataset.mode = ctx.mode;
      popovers.close();
      hit.clearHover();
      reportView();
      for (const board of boards.values()) {
        if (ctx.mode === 'edit' && board.screenId !== (board.art.screen?.id ?? null)) boards.reset(board);
        postMode(ctx, board);
        pins.paint(board);
      }
      // The "+ Screen" board and the screens' ⋯ buttons are Edit mode's (the camera stays where it is).
      boards.rebuild();
    },
    setCovered: (covered) => {
      if (covered === ctx.covered) return;
      ctx.covered = covered;
      for (const board of boards.values()) {
        postMode(ctx, board);
        board.compare?.post({ type: 'set-mode', mode: covered ? 'edit' : 'play' });
      }
      links?.sync();
    },
    setHiddenViewports: (ids) => {
      if (pageMode) return;
      ctx.hidden = new Set(ids);
      boards.rebuild();
      camera.quietFit();
      camera.apply();
    },
    setVersion: (next, nextCompare) => {
      ctx.version = next;
      ctx.compare = nextCompare && next !== null;
      surface.dataset.readonly = ctx.readOnly() ? 'true' : 'false';
      popovers.close();
      for (const board of [...boards.values(), ...boards.spares()]) {
        board.screenId = board.art.screen?.id ?? null;
        board.scroll = { x: 0, y: 0 };
        if (board.live) void boards.load(board);
        pins.paint(board);
      }
      // An old version has no "+ Screen" board, and its screen menus say so.
      boards.rebuild();
    },
    setPageView: (id) => {
      if (!pageMode || id === ctx.pageView) return;
      ctx.pageView = id;
      popovers.close();
      hit.clearHover();
      if (ctx.surfaceSize.w > 0) camera.layoutPage();
      reportView();
    },
    externalRefs: () => [...new Set([...boards.values()].flatMap((board) => board.main.meta()?.external ?? []))],
    detachedIds: () => {
      const ids = new Set<string>();
      for (const board of boards.values()) if (board.live) for (const placement of board.placements) if (placement.state === 'detached') ids.add(placement.commentId);
      return ids;
    },
    anchorStates: () => anchorStatesOf([...boards.values()].filter((board) => board.live).flatMap((board) => board.placements)),
    setShowPins: (show) => {
      ctx.showPins = show;
      for (const board of boards.values()) pins.paint(board);
    },
    reload: (sources) => {
      // The Present stage's spares too: a screen the agent rewrote while it waited out of sight must not swap in stale.
      for (const board of [...boards.values(), ...boards.spares()]) {
        const state = board.main.state();
        const affected = sources === undefined || sources.has(board.art.screen?.id ?? null) || state === 'missing' || state === 'error';
        if (affected && board.live) void boards.load(board);
      }
    },
    zoomStep: (factor) => {
      if (!pageMode) camera.zoomAtCentre(factor);
    },
    zoomReset: () => {
      if (!pageMode) camera.zoomReset();
    },
    fit: () => {
      if (!pageMode) camera.fit();
      else if (ctx.surfaceSize.w > 0) camera.layoutPage();
    },
    refit: () => {
      if (ctx.surfaceSize.w === 0) return;
      // A drawer opened or closed over the page: the frame makes room for it.
      if (pageMode) camera.layoutPage();
      else if (camera.quietFit()) camera.apply();
    },
    getCamera: () => camera.get(),
    setDrawn: (boxes) => {
      ctx.drawn = boxes;
    },
    drawnChanged: () => arrange?.cameraMoved(),
    setCamera: (next) => {
      if (pageMode) return;
      if (next === null) camera.fit();
      else camera.set(next, true);
    },
    focusComment: (id) => {
      const comment = ctx.comments().find((candidate) => candidate.id === id);
      if (!comment) return;
      if (pageMode) {
        const page = boards.first();
        if (!page) return;
        // Scroll the pinned element to the upper third of the frame, then open its thread.
        const placement = page.placements.find((entry) => entry.commentId === id);
        if (placement && page.main.state() === 'ready') page.main.post({ type: 'scroll-to', x: page.scroll.x, y: Math.max(0, placement.point.y - page.art.rect.h / 3) });
        setTimeout(() => {
          if (!ctx.disposed && boards.get(page.art.id) === page) popovers.openThread(page, id);
        }, 200);
        return;
      }
      // A comment made at a size its direction or flow row is not shown at: the row switches to that size first.
      const board = boards.forComment(comment) ?? (boards.showComment(comment) ? boards.forComment(comment) : undefined);
      if (!board) return;
      camera.focusBoard(board);
      setTimeout(() => {
        if (!ctx.disposed) popovers.openThread(board, id);
      }, 120);
    },
    focus: () => surface.focus({ preventScroll: true }),
    onSelection: selection.add,
    onPick: picks.onPick,
    onMoved: picks.onMoved,
    onUndoEdit: undoEdit.add,
    pickBox: picks.box,
    recheckPick: picks.recheck,
    ringPick: picks.ring,
    dropPick: () => {
      const open = popovers.current();
      if (open !== null && open.card.draft() !== null) return;
      popovers.clearSelection();
      picks.ring(null);
      if (selected !== null) selection.emit({ type: 'cleared' });
    },
    inspectPick: (pick) => inspect.inspect(pick.board, pick.framePoint),
    previewStyle: (pick, decls) => inspect.preview(pick.board, decls),
    onFrameReady: inspect.onReady,
    world: ctx.world,
    boardList: () => [...boards.values()].filter((board) => !boards.isHeld(board)),
    focusScreen: (id, viewport) => {
      const shown = [...boards.values()].filter((board) => board.art.screen?.id === id);
      const board = shown.find((one) => one.art.viewport.id === viewport) ?? shown[0];
      if (board === undefined) return false;
      camera.focusBoard(board);
      return true;
    },
    boardOf: (screen) => {
      // Asked for by name (Find, Layers): a held one is shown.
      const found = [...boards.values()].find((board) => board.live && board.main.state() === 'ready' && board.screenId === screen) ?? null;
      if (found !== null) boards.reach([found]);
      return found;
    },
    clickAt: (board, frame) => hit.requestHit(board, frame, 'click'),
    frameAt: (client) => {
      const at = ctx.local(client);
      const board = boards.at(at);
      return board === null || board.main.state() !== 'ready' ? null : { board, frame: screenToFrame(camera.get(), board.art.rect, at) };
    },
    openComment: (pick) => {
      const open = popovers.current();
      if (open?.commentId === null) open.card.focus();
      else popovers.openComposer(pick.board, pick.element, pick.framePoint);
    },
    cardEl: () => popovers.current()?.card.el ?? null,
    setCardCompanion: popovers.setCompanion,
    cardHasDraft: () => {
      const open = popovers.current();
      return open !== null && open.card.draft() !== null;
    },
    closeEmptyCard: () => popovers.clearSelection(),
    closeCard: () => popovers.close(),
    moveCardAnchor: (pick) => popovers.moveAnchor(pick.selection.key, pick.element.rect),
    setEditing: (editing) => {
      ctx.editing = editing;
      if (editing) hit.clearHover();
    },
    clearSelection: () => popovers.clearSelection(),
    markRecent: (sources) => boards.markRecent(sources),
    setHeld: boards.setHeld,
    heldKeys: boards.heldKeys,
    boardByKey: boards.byKey,
    onReach: boards.onReach,
    onHeld: boards.onHeld,
    setTokenPreview: (vars) => {
      setSlotTokens(options.slug, vars);
      if (previewFrame !== 0) return;
      previewFrame = requestAnimationFrame(() => {
        previewFrame = 0;
        if (ctx.disposed) return;
        const latest = [...slotTokens(options.slug)];
        for (const board of boards.values()) board.main.post({ type: 'set-tokens', vars: latest });
      });
    },
    onStorageBatch: storageBatches.add,
    onDocHeight: docHeights.add,
    syncStorage: (batch, exceptBoardId) => {
      // A frame that is still loading was seeded when its document was made; one on an old version has storage of its own.
      if (ctx.version !== null && !ctx.compare) return;
      // The Present stage counts the change: a `storage-sync` updates a frame's storage, not what the design has drawn from it,
      // so a screen that is not on show is loaded again before it is (board-set.ts). Its boards get the sync all the same, so
      // one that still saves on its way out writes over nothing newer.
      boards.dataChanged(exceptBoardId);
      for (const board of [...boards.values(), ...boards.offStage()]) {
        if (board.art.id !== exceptBoardId && board.main.state() === 'ready') board.main.post({ type: 'storage-sync', clear: batch.clear, changes: batch.changes });
      }
    },
    onScreenMenu: screenMenu.add,
    onGhost: ghostPress.add,
    askForScreen: ghostPress.emit,
    setPanTool: inputController.setPanTool,
    onCamera: cameraMoves.add,
    onReorder: reorders.add,
    arrange,
    notes,
    setScreensBusy: (busy) => {
      ctx.screensBusy = busy;
      // A screen action the user started: its screen is shown first.
      if (busy?.id != null) boards.reach([...boards.values()].filter((board) => board.art.screen?.id === busy.id));
      for (const board of boards.values()) boards.paintLabel(board);
    },
    revealScreen: (id) => {
      boards.reach([...boards.values()].filter((board) => board.art.screen?.id === id));
      const box = boards.rowBox(id);
      if (!box || ctx.surfaceSize.w === 0) return;
      const current = camera.get();
      const covered = camera.coveredInsets();
      const pan = revealPan(
        { x: current.x + box.x * current.scale, y: current.y + box.y * current.scale, w: box.w * current.scale, h: box.h * current.scale },
        { w: ctx.surfaceSize.w - covered.right, h: ctx.surfaceSize.h - covered.bottom },
        options.compact ? 12 : 32,
      );
      if (pan.dx !== 0 || pan.dy !== 0) camera.set(panBy(current, pan.dx, pan.dy), true);
    },
    selectedScreen: () => focused?.screen ?? selected?.element.screen ?? null,
    presentShown: () => boards.shownScreen(),
    setPresentTarget: () => {
      if (!ctx.present) return;
      popovers.close();
      if (ctx.surfaceSize.w > 0) camera.layoutPage();
      else boards.rebuild();
      // The same step again after a link opened another screen in its frame: back to the step's own screen.
      const board = boards.first();
      if (board && board.screenId !== (board.art.screen?.id ?? null)) boards.reset(board);
    },
    commentAt: (client) => {
      const at = ctx.local(client);
      const board = boards.at(at);
      if (!board || board.main.state() !== 'ready' || ctx.readOnly()) return false;
      hit.requestHit(board, screenToFrame(camera.get(), board.art.rect, at), 'click');
      return true;
    },
    openPin: (id) => {
      const board = boards.first();
      if (board) popovers.openThread(board, id);
    },
    dispose: () => {
      ctx.disposed = true;
      cancelAnimationFrame(previewFrame);
      setSlotTokens(options.slug, []);
      notes?.dispose();
      links?.dispose();
      arrange?.dispose();
      reorder.dispose();
      popovers.close();
      picks.dispose();
      inspect.dispose();
      camera.dispose();
      hit.dispose();
      ctx.scope.dispose();
      boards.dispose();
      surface.remove();
    },
  };
};
