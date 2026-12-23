// Arranging boards on the free canvas (documentation/features/free-canvas.md, technical AD-C2, AD-C3, AD-C5): drag a
// board or a grouped row by its header, Shift+click and Shift+drag to select, arrows to nudge, snapping with guides, Alt
// distances, and the requests that align, group, lock and tidy. Nothing here writes: every change leaves as one layout
// patch through `onRequest`, and the design view's arrange feature sends it, shows its notice and its Undo.
//
// The wall built this controller only where boards can be arranged (the full-screen page of a canvas, not on a phone);
// on the rail and a phone it is made `display` only: the arrangement shows, nothing moves, and the minimap still reads it.
//
// Input order: these listeners are on the surface in the capture phase, so they hear a press before the input controller
// does. A press they take (a board to move, a box to draw) never reaches it; a click on a board that did not drag is
// passed to the hit controller as the comment click it always was.

import { fitBox } from '../../guest/camera.ts';
import type { LayoutPatchOp, LayoutReason } from '../../shared/api.ts';
import type { LayoutGroup } from '../../shared/layout-json.ts';
import { NUDGE_COMMIT_MS } from '../../shared/limits.ts';
import { unitKeyOf } from '../../shared/wall-place.ts';
import { h } from '../components/dom.ts';
import {
  ALIGN_OFF_REASON,
  alignMoves,
  boardCount,
  boxFrom,
  DISTRIBUTE_OFF_REASON,
  distributeMoves,
  GROUP_OFF_REASON,
  groupPatch,
  LOCKED_ONE,
  LOCKED_SOME,
  lockPatch,
  lockWants,
  marqueeHits,
  moveOffReason,
  movePatch,
  pickBoard,
  tidyPlan,
  UNGROUP_OFF_REASON,
  ungroupPatch,
  unionRect,
  viewRect,
  withGroups,
  type AlignHow,
  type ArrangeItem,
  type Move,
  type Rect as ModelRect,
} from '../model/arrange-model.ts';
import { createListeners } from '../model/listeners.ts';
import { keysInside } from '../model/note-model.ts';
import { distanceLines, snapMove, SNAP_SCREEN_PX, type SnapGuide } from '../model/snap-model.ts';
import { arrangeKeyAction, arrangePressAction, dragThreshold, isDrag } from '../model/wall-input.ts';
import { screenToFrame, type Point } from '../model/wall-model.ts';
import type { Arrangement, BoardSet } from './board-set.ts';
import type { CameraController } from './camera-controller.ts';
import type { HitController } from './hit-controller.ts';
import type { PopoverLayer } from './popover-layer.ts';
import type { ReorderController } from './reorder-controller.ts';
import type { WallContext } from './wall-context.ts';
import type { Board, Rect } from './wall-types.ts';

/** What the selection toolbar and the keys ask for. */
export type ArrangeAction =
  | { type: 'align'; how: AlignHow }
  | { type: 'distribute'; axis: 'horizontal' | 'vertical' }
  | { type: 'group' }
  | { type: 'ungroup' }
  | { type: 'lock' }
  /** `whole`: the whole wall, whatever is selected (the wall's own Tidy up and its right-click menu). */
  | { type: 'tidy'; whole?: boolean }
  | { type: 'fit-selection' }
  | { type: 'select-all' }
  | { type: 'clear' };

/**
 * One layout change for the arrange feature to send. `locked`: Tidy up's count of locked boards that stayed. `label`: what the
 * notice says when it went through ("Locked 2 boards"); none for a drag or a nudge, which speak for themselves.
 */
export type ArrangeRequest = { patch: LayoutPatchOp[]; reason: LayoutReason; locked?: number; count: number; label?: string };

export type ArrangeSeam = {
  /** True where boards move (the full-screen page of a canvas, not a phone). False: the arrangement only shows. */
  editable: boolean;
  /** The selected boards' keys (`a:` and `r:`), in the order they were picked. */
  selection: () => readonly string[];
  /** The selection's box on the surface (px), labels and headers included, or null with nothing selected. */
  selectionBox: () => Rect | null;
  /** Whether the selected boards are all locked (the Lock button then says Unlock). */
  selectionLocked: () => boolean;
  /** The selection changed, the boards were laid out again or the camera moved. Returns the unsubscribe function. */
  onChange: (listener: () => void) => () => void;
  onRequest: (listener: (request: ArrangeRequest) => void) => () => void;
  /** Something the user asked for cannot happen (a locked board, nothing to tidy): one plain sentence. */
  onRefusal: (listener: (sentence: string) => void) => () => void;
  act: (action: ArrangeAction) => void;
  /** Why an action is off right now, or null when it is on. */
  offReason: (action: ArrangeAction) => string | null;
  /** A request failed: every board goes back to where the wall last laid it out (eased, 120 ms). */
  revert: () => void;
  /** Placement of the open wall, or null on a page. */
  arrangement: () => Arrangement | null;
  /** The New chips (board keys); the feature works them out from what the user has seen. */
  setFresh: (keys: ReadonlySet<string>) => void;
  /** The minimap's picture: every board and header block, agent notes, and the view, world px. */
  map: () => { boards: ModelRect[]; notes: ModelRect[]; drawings: readonly ModelRect[]; view: ModelRect };
  /** Centre the view on a world point at the same zoom (the minimap's click and drag). */
  centreOn: (point: Point) => void;
  // What the notes layer needs of the arranging (documentation/features/free-canvas.md, notes): it saves through the same request
  // pipeline (one layout edit, the notice with Undo, the shared undo slot, the revert on a failed save), and reads and previews boards.
  /**
   * The drawings' say in a selection box. `start`: a box begins; `take`: whether they take this one (world px, and how many
   * screens it holds whole), and the screens are let go. Returns the way to stop.
   */
  onBox: (taker: BoxTaker) => () => void;
  /** Send a layout change the notes layer made: saved, announced and undone exactly like a move. */
  submit: (request: ArrangeRequest) => void;
  /** A save failed and the boards went back: the notes go back too. Returns the unsubscribe function. */
  onRevert: (listener: () => void) => () => void;
  /** The live box of an `a:` or `r:` item, world px, a drag or a nudge in progress included; null for a key the wall does not have. */
  boxOf: (key: string) => ModelRect | null;
  /** Every top-level board (a plain board, a pulled-out member, a grouped row) with its box as it shows now. */
  tops: () => { key: string; box: ModelRect; locked: boolean }[];
  /**
   * A change of the user's takes these (`a:` and `r:` keys, and whatever is centred in the box) with it: any the watch
   * playback still holds is shown first, so it is in `tops()` and moves with the rest.
   */
  reachHeld: (keys: readonly string[], box: ModelRect | null) => void;
  /** The board key under a point of the surface (px), or null. */
  keyAt: (point: Point) => string | null;
  /**
   * Move boards by an offset together with other layout ops (a section carrying its boards): one request. False when nothing was
   * sent (a locked board, nothing to change). `hooks: false` leaves section membership as the caller wrote it.
   */
  moveKeys: (keys: readonly string[], dx: number, dy: number, extra: LayoutPatchOp[], reason: LayoutReason, label?: string, hooks?: boolean) => boolean;
  /** Show boards moved by these offsets (a section being dragged) without saving; null goes back to what is saved or on its way. */
  preview: (moves: ReadonlyMap<string, { dx: number; dy: number }> | null) => void;
  /** Draw snap guides for a drag of the notes layer's (world px); an empty list clears them. */
  guides: (guides: readonly SnapGuide[]) => void;
  /**
   * Ops to add to every move of boards (a drop, a nudge, an align): `finals` is where each moved key ends up. The notes layer
   * keeps the sections' members. Returns the unsubscribe function.
   */
  addPatchHook: (hook: (finals: ReadonlyMap<string, ModelRect>) => LayoutPatchOp[]) => () => void;
  /** A board is in the hand (a drag is on). */
  holding: () => boolean;
  /** Send a nudge burst still waiting for its pause now. The feature calls it first when it unmounts, while it still listens. */
  flush: () => void;
  dispose: () => void;
};

export type BoxTaker = { start: () => void; take: (box: ModelRect, wholeScreens: number) => boolean };

export type ArrangeDeps = {
  camera: CameraController;
  boards: BoardSet;
  popovers: PopoverLayer;
  hit: HitController;
  reorder: Pick<ReorderController, 'active'>;
};

/** One thing that moves: `visual` is what the user sees (label strip and frame, or a row with its header); `origin` is what layout.json stores. */
type Item = { key: string; visual: ModelRect; origin: Point; size: { w: number; h: number }; locked: boolean };

/** How long a drop or a snap back eases (ms); none under reduced motion (CSS). */
const SETTLE_MS = 120;
/** Tidy up eases the boards home over this long (ms, `free-canvas.css`); none under reduced motion. */
const TIDY_MS = 200;
/** Tidy up stops waiting for the wall to be laid out again after this long (a refused or failed request). */
const TIDY_WAIT_MS = 4000;

const toModel = (box: { x: number; y: number; width: number; height: number }): ModelRect => ({ x: box.x, y: box.y, w: box.width, h: box.height });

export const createArrangeController = (ctx: WallContext, deps: ArrangeDeps, editable: boolean): ArrangeSeam & { cameraMoved: () => void } => {
  const { camera, boards, popovers, hit } = deps;
  const { surface, scope } = ctx;
  const changed = createListeners();
  const requests = createListeners<[ArrangeRequest]>();
  const refusals = createListeners<[string]>();
  const reverted = createListeners();
  const patchHooks: ((finals: ReadonlyMap<string, ModelRect>) => LayoutPatchOp[])[] = [];

  let selection: string[] = [];
  /** A press that may become a move (a board's body or a row's header) or a selection box (Shift on empty wall). */
  let press: { id: number; start: Point; key: string | null; board: Board | null; shift: boolean; kind: 'move' | 'marquee' | 'clear'; touch: boolean } | null = null;
  let drag: { id: number; start: Point; moving: Item[]; others: ModelRect[]; delta: Point } | null = null;
  let boxTaker: BoxTaker | null = null;
  let marquee: { id: number; start: Point; before: string[] } | null = null;
  /** Arrow presses not sent yet: they add up and leave as one patch `NUDGE_COMMIT_MS` after the last. */
  let nudge: { keys: string[]; dx: number; dy: number; timer: ReturnType<typeof setTimeout> } | null = null;
  /** A move sent and not yet in the detail: shown until the wall is laid out from a newer layout.json. */
  let pending: { moves: Map<string, { dx: number; dy: number }>; sha: string | null } | null = null;

  // The guides, distances and the selection box: one layer over the wall, surface px. Decorative: the moves are announced.
  const guideLayer = h('div', { class: 'dc-arrange-layer', 'aria-hidden': 'true' });
  const box = h('div', { class: 'dc-marquee', hidden: true });
  guideLayer.append(box);
  ctx.overlay.append(guideLayer);
  if (editable) surface.dataset.arrange = 'edit';

  const items = new Map<string, Item>();
  /** Top-level things: what Ctrl or ⌘+A selects, a box catches and snapping lines up with. */
  let tops: Item[] = [];

  const storedLayout = () => ctx.detail.layout?.layout ?? null;
  const groupsOn = (wall: string): LayoutGroup[] => (storedLayout()?.groups ?? []).filter((group) => group.wall === wall);
  const lockedKeys = (): string[] => [...(storedLayout()?.locks?.boards ?? [])];

  /** Rebuild the items from the placement: plain boards and pulled-out members by `a:`, each grouped row by `r:` with its header. */
  const readItems = (held: ReadonlySet<string> = boards.heldKeys()): void => {
    items.clear();
    tops = [];
    const arrangement = boards.arrangement();
    if (arrangement === null) return;
    const locks = new Set(lockedKeys());
    const { placement, unitAgent, agentHeads, pulled } = arrangement;
    // What the watch playback holds (`held`) is not there to pick, snap to or select yet.
    for (const board of placement.boards) {
      if (held.has(board.key)) continue;
      const visual = toModel(board.box);
      const item: Item = { key: board.key, visual, origin: { x: visual.x, y: visual.y }, size: { w: visual.w, h: visual.h }, locked: board.locked };
      items.set(board.key, item);
      if (board.unit === null || pulled.has(board.key)) tops.push(item);
    }
    for (const [rowId, agent] of unitAgent) {
      const head = placement.heads.get(rowId);
      const members = placement.boards.filter((board) => board.unit === rowId && !pulled.has(board.key));
      if (members.length > 0 && members.every((board) => held.has(board.key))) continue;
      const visual = unionRect([...members.map((board) => toModel(board.box)), ...(head === undefined ? [] : [toModel(head)])]);
      if (visual === null) continue;
      const agentHead = agentHeads.get(rowId);
      const offset = head !== undefined && agentHead !== undefined ? { x: head.x - agentHead.x, y: head.y - agentHead.y } : { x: 0, y: 0 };
      const key = unitKeyOf(rowId);
      const item: Item = { key, visual, origin: { x: agent.x + offset.x, y: agent.y + offset.y }, size: { w: agent.width, h: agent.height }, locked: locks.has(key) };
      items.set(key, item);
      tops.push(item);
    }
  };

  const toArrangeItem = (item: Item): ArrangeItem => ({ key: item.key, box: { x: item.origin.x, y: item.origin.y, w: item.size.w, h: item.size.h }, locked: item.locked });

  /** How far a key's item shows from where it was laid out: a drag, a nudge, or a move sent and not yet laid out. A row's members follow their row. */
  const offsetOf = (key: string): Point => {
    const direct = (one: string): Point | null => {
      if (drag !== null && drag.moving.some((item) => item.key === one)) return drag.delta;
      if (nudge !== null && nudge.keys.includes(one)) return { x: nudge.dx, y: nudge.dy };
      const sent = pending?.moves.get(one);
      return sent === undefined ? null : { x: sent.dx, y: sent.dy };
    };
    const own = direct(key);
    if (own !== null) return own;
    const unit = boards.arrangement()?.placement.boards.find((board) => board.key === key)?.unit ?? null;
    if (unit !== null && boards.arrangement()?.pulled.has(key) !== true) return direct(unitKeyOf(unit)) ?? { x: 0, y: 0 };
    return { x: 0, y: 0 };
  };

  const keyOfBoard = (board: Board): string | null => boards.arrangement()?.keyOf.get(board.art.id) ?? null;

  /** The top-level thing a board belongs to: its row while it moves with the row, else itself. */
  const topOf = (board: Board): Item | null => {
    const arrangement = boards.arrangement();
    const key = keyOfBoard(board);
    if (arrangement === null || key === null) return null;
    const unit = arrangement.placed.get(board.art.id)?.unit ?? null;
    return (unit !== null && !arrangement.pulled.has(key) ? items.get(unitKeyOf(unit)) : items.get(key)) ?? null;
  };

  const offNow = (): string | null => (!editable ? 'display' : ctx.editing ? 'editing' : moveOffReason({ viewing: ctx.readOnly(), mode: ctx.mode }));

  const setSelection = (next: readonly string[]): void => {
    const known = next.filter((key) => items.has(key));
    if (known.length === selection.length && known.every((key, index) => key === selection[index])) return;
    selection = known;
    boards.markPicked(new Set(selection));
    changed.emit();
  };

  /** The top-level things with their boxes as they show now. */
  const shownTops = (): { key: string; box: ModelRect; locked: boolean }[] =>
    tops.map((item) => {
      const offset = offsetOf(item.key);
      return { key: item.key, box: { x: item.visual.x + offset.x, y: item.visual.y + offset.y, w: item.visual.w, h: item.visual.h }, locked: item.locked };
    });

  const reachHeld = (keys: readonly string[], box: ModelRect | null): void => {
    if (boards.heldKeys().size === 0) return;
    // The wall as it is with nothing held, to find what the change takes along.
    readItems(new Set());
    const named = new Set(keys);
    const inside = new Set(box === null ? [] : keysInside(box, shownTops()));
    const wanted = [...boards.values()].filter((board) => {
      const key = keyOfBoard(board);
      const top = topOf(board);
      return (key !== null && named.has(key)) || (top !== null && (named.has(top.key) || inside.has(top.key)));
    });
    readItems();
    boards.reach(wanted);
  };

  /** The selection with the board groups it touches made whole, group mates the watch playback holds shown with it. */
  const withTheirGroups = (keys: readonly string[]): string[] => {
    const wall = boards.arrangement()?.wall;
    if (wall === undefined) return [...keys];
    const whole = withGroups(keys, groupsOn(wall), wall);
    reachHeld(whole, null);
    return whole;
  };

  // ---------------------------------------------------------------- drawing

  const toSurface = (rect: ModelRect): Rect => {
    const view = camera.get();
    return { x: view.x + rect.x * view.scale, y: view.y + rect.y * view.scale, w: rect.w * view.scale, h: rect.h * view.scale };
  };

  /** Guide and distance lines, kept by slot and faded in and out (CSS), so a guide that holds does not flicker. */
  const lineEls: HTMLElement[] = [];
  const labelEls: HTMLElement[] = [];
  const drawLines = (lines: readonly { x1: number; y1: number; x2: number; y2: number; kind: 'guide' | 'distance'; value?: number }[]): void => {
    const view = camera.get();
    while (lineEls.length < lines.length) {
      const line = h('div', { class: 'dc-guide' });
      guideLayer.append(line);
      lineEls.push(line);
    }
    lineEls.forEach((el, index) => {
      const line = lines[index];
      if (line === undefined) {
        el.dataset.shown = 'false';
        return;
      }
      const x1 = view.x + line.x1 * view.scale;
      const y1 = view.y + line.y1 * view.scale;
      const x2 = view.x + line.x2 * view.scale;
      const y2 = view.y + line.y2 * view.scale;
      const vertical = Math.abs(x2 - x1) < Math.abs(y2 - y1);
      el.dataset.kind = line.kind;
      el.dataset.axis = vertical ? 'y' : 'x';
      el.style.transform = `translate(${Math.min(x1, x2)}px, ${Math.min(y1, y2)}px)`;
      el.style.width = vertical ? '' : `${Math.abs(x2 - x1)}px`;
      el.style.height = vertical ? `${Math.abs(y2 - y1)}px` : '';
      el.dataset.shown = 'true';
    });
    const labelled = lines.filter((line) => line.value !== undefined);
    while (labelEls.length < labelled.length) {
      const label = h('span', { class: 'dc-distance' });
      guideLayer.append(label);
      labelEls.push(label);
    }
    labelEls.forEach((el, index) => {
      const line = labelled[index];
      if (line === undefined || line.value === undefined) {
        el.hidden = true;
        return;
      }
      el.hidden = false;
      el.textContent = `${line.value} px`;
      el.style.transform = `translate(${view.x + ((line.x1 + line.x2) / 2) * view.scale}px, ${view.y + ((line.y1 + line.y2) / 2) * view.scale}px) translate(-50%, -50%)`;
    });
  };
  const guideLines = (guides: readonly SnapGuide[]) =>
    guides.map((guide) => (guide.axis === 'x' ? { x1: guide.at, y1: guide.from, x2: guide.at, y2: guide.to, kind: 'guide' as const } : { x1: guide.from, y1: guide.at, x2: guide.to, y2: guide.at, kind: 'guide' as const }));
  const clearLines = (): void => drawLines([]);

  const drawMarquee = (rect: ModelRect | null): void => {
    box.hidden = rect === null;
    if (rect === null) return;
    const shown = toSurface(rect);
    box.style.transform = `translate(${shown.x}px, ${shown.y}px)`;
    box.style.width = `${shown.w}px`;
    box.style.height = `${shown.h}px`;
  };

  /** Ease the moved boards to where they settle (a drop, a snap back), then stop easing so a later drag follows the pointer exactly. */
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  const settle = (): void => {
    surface.dataset.settling = 'true';
    if (settleTimer !== null) clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      settleTimer = null;
      delete surface.dataset.settling;
    }, SETTLE_MS);
  };
  /**
   * Tidy up: the boards ease home once the saved arrangement is laid out. The easing is switched on before the request
   * leaves, so the layout that follows animates, and switched off `TIDY_MS` after it arrives (or when nothing arrives).
   */
  let tidyFrom: string | null = null;
  const tidyEase = (): void => {
    tidyFrom = ctx.detail.layout?.sha ?? '';
    surface.dataset.settling = 'tidy';
    if (settleTimer !== null) clearTimeout(settleTimer);
    settleTimer = setTimeout(tidyDone, TIDY_WAIT_MS);
  };
  const tidyDone = (): void => {
    tidyFrom = null;
    if (settleTimer !== null) clearTimeout(settleTimer);
    settleTimer = null;
    delete surface.dataset.settling;
  };

  // ---------------------------------------------------------------- sending

  const send = (request: ArrangeRequest): void => {
    if (request.patch.length === 0) return;
    requests.emit(request);
  };

  /**
   * Moves become one patch; the boards stay where they were put until the wall is laid out from the saved arrangement. `extra` ops
   * (a section carrying its boards) leave in the same request; the patch hooks add theirs (the sections a board was dropped in or out of).
   */
  const commitMoves = (moves: Move[], reason: LayoutReason, preview: Map<string, { dx: number; dy: number }>, label?: string, extra: LayoutPatchOp[] = [], hooks = true): boolean => {
    const arrangement = boards.arrangement();
    if (arrangement === null || moves.length === 0) return false;
    const moved = movePatch(storedLayout(), arrangement.wall, moves, [...items.values()].map(toArrangeItem));
    const finals = new Map<string, ModelRect>();
    for (const [key, offset] of preview) {
      const item = items.get(key);
      if (item !== undefined) finals.set(key, { x: item.visual.x + offset.dx, y: item.visual.y + offset.dy, w: item.visual.w, h: item.visual.h });
    }
    const added = hooks ? patchHooks.flatMap((hook) => hook(finals)) : [];
    const patch = [...moved, ...extra, ...added];
    if (patch.length === 0) {
      boards.preview(null);
      return false;
    }
    if (moved.length > 0) pending = { moves: preview, sha: ctx.detail.layout?.sha ?? null };
    send({ patch, reason, count: patch.length, ...(label !== undefined ? { label } : {}) });
    return true;
  };

  /** Moves for items given their new visual top-left: stored origins move by the same amount. */
  const movesFrom = (targets: readonly { key: string; x: number; y: number }[]): { moves: Move[]; preview: Map<string, { dx: number; dy: number }> } => {
    const moves: Move[] = [];
    const preview = new Map<string, { dx: number; dy: number }>();
    for (const target of targets) {
      const item = items.get(target.key);
      if (item === undefined) continue;
      const dx = Math.round(target.x - item.visual.x);
      const dy = Math.round(target.y - item.visual.y);
      moves.push({ key: item.key, x: item.origin.x + dx, y: item.origin.y + dy });
      preview.set(item.key, { dx, dy });
    }
    return { moves, preview };
  };

  /** Refuse a move of locked boards with the plain sentence; true when something is locked. */
  const refuseLocked = (keys: readonly string[]): boolean => {
    const locked = keys.filter((key) => items.get(key)?.locked === true);
    if (locked.length === 0) return false;
    refusals.emit(locked.length === 1 && keys.length === 1 ? LOCKED_ONE : LOCKED_SOME);
    return true;
  };

  // ---------------------------------------------------------------- actions

  const selectedItems = (): Item[] => selection.flatMap((key) => items.get(key) ?? []);

  const offReason = (action: ArrangeAction): string | null => {
    const off = offNow();
    if (off !== null && action.type !== 'fit-selection' && action.type !== 'clear') return off === 'display' || off === 'editing' ? 'Not available here.' : off;
    const count = selection.length;
    switch (action.type) {
      case 'align':
        return count < 2 ? ALIGN_OFF_REASON : null;
      case 'distribute':
        return count < 3 ? DISTRIBUTE_OFF_REASON : null;
      case 'group': {
        if (count < 2) return GROUP_OFF_REASON;
        // Exactly one whole group selected: grouping again would change nothing, and the toolbar offers Ungroup instead.
        const picked = new Set(selection);
        const whole = groupsOn(boards.arrangement()?.wall ?? '').some((group) => group.members.length === picked.size && group.members.every((member) => picked.has(member)));
        return whole ? 'These boards are already a group.' : null;
      }
      case 'ungroup': {
        const wall = boards.arrangement()?.wall ?? '';
        return ungroupPatch(groupsOn(wall), selection) === null ? UNGROUP_OFF_REASON : null;
      }
      case 'tidy': {
        const plan = tidyPlan(storedLayout(), boards.arrangement()?.wall ?? '', count > 0 && action.whole !== true ? tidyKeys() : undefined);
        return 'off' in plan ? plan.off : null;
      }
      case 'lock':
        return count === 0 ? 'Select a board to lock it.' : null;
      case 'fit-selection':
      case 'clear':
        return count === 0 ? 'Nothing is selected.' : null;
      case 'select-all':
        return tops.length === 0 ? 'There are no boards on this wall yet.' : null;
    }
  };

  /** The stored keys a Tidy up of the selection removes: the selection itself, and its rows' members moved on their own. */
  const tidyKeys = (): string[] => {
    const arrangement = boards.arrangement();
    const keys = new Set(selection);
    if (arrangement !== null) for (const board of arrangement.placement.boards) if (board.unit !== null && keys.has(unitKeyOf(board.unit))) keys.add(board.key);
    return [...keys];
  };

  const fitSelection = (): void => {
    const rect = unionRect(selectedItems().map((item) => item.visual));
    if (rect === null) return;
    camera.set(fitBox({ x: rect.x, y: rect.y, width: rect.w, height: rect.h }, { width: ctx.surfaceSize.w, height: ctx.surfaceSize.h }), true);
  };

  const act = (action: ArrangeAction): void => {
    const off = offReason(action);
    if (off !== null) {
      if (action.type !== 'clear') refusals.emit(off);
      return;
    }
    const wall = boards.arrangement()?.wall ?? '';
    switch (action.type) {
      case 'align':
      case 'distribute': {
        const chosen = selectedItems();
        if (refuseLocked(chosen.map((item) => item.key))) return;
        const visual = chosen.map((item) => ({ key: item.key, box: item.visual, locked: item.locked }));
        const targets = action.type === 'align' ? alignMoves(visual, action.how) : distributeMoves(visual, action.axis);
        if (targets.length === 0) {
          refusals.emit(action.type === 'align' ? 'They’re already lined up.' : 'They’re already spread out evenly.');
          return;
        }
        const { moves, preview } = movesFrom(targets);
        boards.preview(preview);
        settle();
        commitMoves(moves, 'align', preview, `${action.type === 'align' ? 'Lined up' : 'Spread out'} ${boardCount(chosen.length)}`);
        return;
      }
      case 'group': {
        const patch = groupPatch(groupsOn(wall), wall, selection);
        if (patch !== null) send({ patch, reason: 'group', count: selection.length, label: `Grouped ${boardCount(selection.length)}` });
        return;
      }
      case 'ungroup': {
        const patch = ungroupPatch(groupsOn(wall), selection);
        if (patch !== null) send({ patch, reason: 'group', count: selection.length, label: 'Ungrouped' });
        return;
      }
      case 'lock': {
        const locked = lockedKeys();
        const lock = lockWants(locked, selection);
        const patch = lockPatch(locked, selection, lock);
        if (patch !== null) send({ patch, reason: 'lock', count: selection.length, label: `${lock ? 'Locked' : 'Unlocked'} ${boardCount(selection.length)}` });
        return;
      }
      case 'tidy': {
        const plan = tidyPlan(storedLayout(), wall, selection.length > 0 && action.whole !== true ? tidyKeys() : undefined);
        if ('off' in plan) return;
        tidyEase();
        send({ patch: plan.patch, reason: 'tidy', locked: plan.locked, count: plan.patch.length });
        return;
      }
      case 'fit-selection':
        fitSelection();
        return;
      case 'select-all':
        setSelection(tops.map((item) => item.key));
        return;
      case 'clear':
        setSelection([]);
        return;
    }
  };

  // ---------------------------------------------------------------- pointer

  const local = (event: { clientX: number; clientY: number }): Point => {
    camera.followSurface();
    return ctx.local(event);
  };

  /** The drag starts: the selection (made whole by its groups) moves, unless a board in it is locked. */
  const beginDrag = (id: number, start: Point, key: string): boolean => {
    const keys = withTheirGroups(selection.includes(key) ? selection : [key]);
    if (refuseLocked(keys)) return false;
    setSelection(keys);
    const moving = keys.flatMap((one) => items.get(one) ?? []);
    if (moving.length === 0) return false;
    const movingKeys = new Set(keys);
    // A member pulled out of its row does not snap to the row it is leaving; a row does not snap to its own members.
    const others = tops.filter((item) => !movingKeys.has(item.key)).map((item) => item.visual);
    drag = { id, start, moving, others, delta: { x: 0, y: 0 } };
    try {
      surface.setPointerCapture(id);
    } catch {
      // The pointer is already up: its pointerup ends the drag.
    }
    surface.dataset.arranging = 'true';
    // The boards in the hand are drawn above the rest while they travel (a whole selection, a whole row).
    boards.markLifted(movingKeys);
    popovers.closeForMove();
    hit.clearHover();
    return true;
  };

  const dragTo = (at: Point, free: boolean): void => {
    if (drag === null) return;
    const view = camera.get();
    const raw = { x: (at.x - drag.start.x) / view.scale, y: (at.y - drag.start.y) / view.scale };
    const union = unionRect(drag.moving.map((item) => item.visual));
    if (union === null) return;
    const snapped = snapMove({ x: union.x + raw.x, y: union.y + raw.y, w: union.w, h: union.h }, drag.others, SNAP_SCREEN_PX / view.scale, !free);
    const delta = { x: Math.round(raw.x + snapped.dx), y: Math.round(raw.y + snapped.dy) };
    drawLines(guideLines(snapped.guides));
    if (delta.x === drag.delta.x && delta.y === drag.delta.y) return;
    drag.delta = delta;
    boards.preview(new Map(drag.moving.map((item) => [item.key, { dx: delta.x, dy: delta.y }] as const)));
    changed.emit();
  };

  const endDrag = (cancel: boolean): void => {
    if (drag === null) return;
    const { moving, delta } = drag;
    drag = null;
    delete surface.dataset.arranging;
    boards.markLifted(new Set());
    clearLines();
    settle();
    camera.released();
    if (cancel || (delta.x === 0 && delta.y === 0)) {
      boards.preview(pending?.moves ?? null);
      changed.emit();
      return;
    }
    const { moves, preview } = movesFrom(moving.map((item) => ({ key: item.key, x: item.visual.x + delta.x, y: item.visual.y + delta.y })));
    commitMoves(moves, 'move', preview);
    changed.emit();
  };

  /** A press on the wall: a board's body may move it, Shift on empty wall draws a box, a plain press on empty wall clears the selection. */
  scope.listen<PointerEvent>(
    surface,
    'pointerdown',
    (event) => {
      if (drag !== null || marquee !== null) {
        // Another finger while moving: the move stops where it is (a pinch belongs to the camera).
        if (event.pointerType === 'touch' && !event.isPrimary) endDrag(true);
        return;
      }
      press = null;
      // `defaultPrevented`: a layer over the wall (the drawings) took this press.
      if (event.defaultPrevented || offNow() !== null || deps.reorder.active() || !event.isPrimary) return;
      const target = event.target instanceof Element ? event.target : null;
      // A board's own handles (resize, and the responsive width grip that straddles its edge) keep their press.
      if (target?.closest('.dc-pop, .dc-label, .dc-pin, .dc-seltoolbar, .dc-editor, .dc-ghost-add, .dc-arrange-bar, .dc-arrange-hint, .dc-minimap, .dc-note, .dc-arrow, .dc-arrow-pick, .dc-notes-hint, .dc-resize, .dc-width-handle')) return;
      const at = local(event);
      const board = boards.at(at);
      const key = board === null ? null : keyOfBoard(board);
      const touch = event.pointerType === 'touch';
      const action = arrangePressAction({
        button: event.button,
        spaceDown: surface.dataset.tool === 'pan',
        panTool: surface.dataset.tool === 'pan',
        onBoard: board !== null && key !== null,
        shift: event.shiftKey,
        touch,
        selected: key !== null && selection.includes(key),
      });
      if (action === 'none') {
        // A plain press on empty wall pans (the input controller's); if it does not move, it clears the selection.
        if (board === null && event.button === 0 && selection.length > 0) press = { id: event.pointerId, start: at, key: null, board: null, shift: false, kind: 'clear', touch };
        return;
      }
      // Ours from here: the input controller never hears this press, so it starts no pan and no comment.
      event.stopImmediatePropagation();
      event.preventDefault();
      surface.focus({ preventScroll: true });
      press = { id: event.pointerId, start: at, key, board, shift: event.shiftKey, kind: action, touch };
      if (action === 'marquee') {
        marquee = { id: event.pointerId, start: at, before: [...selection] };
        boxTaker?.start();
        try {
          surface.setPointerCapture(event.pointerId);
        } catch {
          // Already up.
        }
      }
    },
    { capture: true },
  );

  scope.listen<PointerEvent>(
    surface,
    'pointermove',
    (event) => {
      const at = local(event);
      if (drag !== null && event.pointerId === drag.id) {
        event.stopImmediatePropagation();
        dragTo(at, event.ctrlKey || event.metaKey);
        return;
      }
      if (marquee !== null && event.pointerId === marquee.id) {
        event.stopImmediatePropagation();
        const view = camera.get();
        const world = (point: Point): Point => ({ x: (point.x - view.x) / view.scale, y: (point.y - view.y) / view.scale });
        const rect = boxFrom(world(marquee.start), world(at));
        drawMarquee(rect);
        const whole = tops.filter(({ visual: v }) => v.x >= rect.x && v.y >= rect.y && v.x + v.w <= rect.x + rect.w && v.y + v.h <= rect.y + rect.h).length;
        if (boxTaker?.take(rect, whole) === true) {
          setSelection([]);
          return;
        }
        const caught = marqueeHits(tops.map(toArrangeItem).map((item, index) => ({ ...item, box: tops[index]?.visual ?? item.box })), rect);
        setSelection([...marquee.before, ...caught.filter((key) => !marquee?.before.includes(key))]);
        return;
      }
      if (press !== null && event.pointerId === press.id && isDrag(press.start, at, dragThreshold(event.pointerType))) {
        const was = press;
        press = null;
        if (was.kind === 'move' && was.key !== null) {
          if (beginDrag(was.id, was.start, was.key)) {
            event.stopImmediatePropagation();
            dragTo(at, event.ctrlKey || event.metaKey);
          }
        }
        return;
      }
      // Alt held over another board with a selection: the gaps between them.
      if (event.altKey && selection.length > 0 && drag === null && event.pointerType !== 'touch') {
        const board = boards.at(at);
        const over = board === null ? null : topOf(board);
        const from = unionRect(selectedItems().map((item) => item.visual));
        if (over !== null && from !== null && !selection.includes(over.key)) {
          drawLines(distanceLines(from, over.visual).map((line) => ({ ...line, kind: 'distance' as const })));
          return;
        }
      }
      if (lineEls.some((el) => el.dataset.shown === 'true') && drag === null) clearLines();
    },
    { capture: true },
  );

  const endPointer = (event: PointerEvent): void => {
    if (drag !== null && event.pointerId === drag.id) {
      event.stopImmediatePropagation();
      endDrag(event.type === 'pointercancel');
      return;
    }
    if (marquee !== null && event.pointerId === marquee.id) {
      event.stopImmediatePropagation();
      marquee = null;
      press = null;
      drawMarquee(null);
      return;
    }
    const was = press;
    press = null;
    if (was === null || was.id !== event.pointerId || event.type !== 'pointerup') return;
    if (was.kind === 'clear') {
      setSelection([]);
      return;
    }
    if (was.kind !== 'move' || was.key === null) return;
    event.stopImmediatePropagation();
    if (was.board === null) {
      // A click on a row's header selects the row (Shift adds it or takes it out).
      setSelection(withTheirGroups(pickBoard(selection, was.key, was.shift)));
      return;
    }
    if (was.shift) {
      // Shift+click picks the board (or takes it out of the selection) instead of commenting.
      setSelection(withTheirGroups(pickBoard(selection, was.key, true)));
      return;
    }
    // A click that did not drag is the comment click it always was; it leaves the selection.
    setSelection([]);
    if (ctx.mode === 'edit' && !ctx.readOnly()) hit.requestHit(was.board, screenToFrame(camera.get(), was.board.art.rect, was.start), 'click');
  };
  scope.listen<PointerEvent>(surface, 'pointerup', endPointer, { capture: true });
  scope.listen<PointerEvent>(surface, 'pointercancel', endPointer, { capture: true });
  scope.listen<KeyboardEvent>(window, 'keyup', (event) => {
    if (event.key === 'Alt' && drag === null) clearLines();
  });

  // A grouped row moves by its header; a click on a header or a board's label selects it (Shift adds).
  const headPress = (event: PointerEvent): void => {
    const target = event.target instanceof Element ? event.target : null;
    const head = target?.closest<HTMLElement>('.dc-direction-head');
    if (head === null || head === undefined || event.button !== 0 || offNow() !== null || !event.isPrimary) return;
    const control = target?.closest('button, [tabindex], select, .oc-sdk-select');
    if (control && control !== head && head.contains(control)) return;
    const rowId = head.dataset.rowHead;
    if (rowId === undefined) return;
    const key = unitKeyOf(rowId);
    if (event.pointerType === 'touch' && !selection.includes(key)) return;
    event.preventDefault();
    press = { id: event.pointerId, start: local(event), key, board: null, shift: event.shiftKey, kind: 'move', touch: event.pointerType === 'touch' };
    try {
      surface.setPointerCapture(event.pointerId);
    } catch {
      // Already up.
    }
  };
  scope.listen<PointerEvent>(ctx.labels, 'pointerdown', headPress);
  scope.listen<MouseEvent>(ctx.labels, 'click', (event) => {
    if (offNow() !== null) return;
    const target = event.target instanceof Element ? event.target : null;
    const label = target?.closest<HTMLElement>('.dc-label');
    if (label === null || label === undefined || label.classList.contains('dc-direction-head')) return;
    const control = target?.closest('button, [tabindex]');
    if (control && control !== label && label.contains(control)) return;
    for (const board of boards.values()) {
      if (board.label !== label) continue;
      const key = keyOfBoard(board);
      if (key !== null) setSelection(withTheirGroups(pickBoard(selection, key, event.shiftKey)));
      return;
    }
  });
  // Every board is reachable with Tab: its label takes focus, and focusing it selects it, so the arrows move it.
  scope.listen<FocusEvent>(ctx.labels, 'focusin', (event) => {
    if (offNow() !== null) return;
    const label = event.target instanceof HTMLElement && event.target.classList.contains('dc-label') ? event.target : null;
    // Only a keyboard focus selects: a click on a label focuses it too, and the click decides then (Shift adds).
    if (label === null || !label.matches(':focus-visible')) return;
    for (const board of boards.values()) {
      if (board.label !== label) continue;
      const key = keyOfBoard(board);
      if (key !== null && !selection.includes(key)) setSelection(withTheirGroups([key]));
      return;
    }
  });

  // ---------------------------------------------------------------- keys

  const flushNudge = (): void => {
    if (nudge === null) return;
    const { keys, dx, dy, timer } = nudge;
    clearTimeout(timer);
    nudge = null;
    const { moves, preview } = movesFrom(keys.flatMap((key) => {
      const item = items.get(key);
      return item === undefined ? [] : [{ key, x: item.visual.x + dx, y: item.visual.y + dy }];
    }));
    commitMoves(moves, 'move', preview);
  };

  scope.listen<KeyboardEvent>(
    surface,
    'keydown',
    (event) => {
      if (offNow() !== null || drag !== null) return;
      const inField = event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement || (event.target instanceof HTMLElement && event.target.isContentEditable);
      // A control in a label or a header (⋯, Show at) keeps its own keys.
      const inControl = event.target instanceof HTMLElement && event.target !== surface && !event.target.classList.contains('dc-label') && event.target.closest('button, select, [role="combobox"], [role="listbox"]') !== null;
      const action = arrangeKeyAction({ key: event.key, code: event.code, shift: event.shiftKey, ctrl: event.ctrlKey, meta: event.metaKey, alt: event.altKey, hasSelection: selection.length > 0, cardOpen: popovers.current() !== null, inField: inField || inControl });
      if (action === null) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      switch (action.type) {
        case 'nudge': {
          const keys = nudge?.keys ?? withTheirGroups(selection);
          if (nudge === null && refuseLocked(keys)) return;
          const dx = (nudge?.dx ?? 0) + action.dx;
          const dy = (nudge?.dy ?? 0) + action.dy;
          if (nudge !== null) clearTimeout(nudge.timer);
          nudge = { keys, dx, dy, timer: setTimeout(flushNudge, NUDGE_COMMIT_MS) };
          boards.preview(new Map(keys.map((key) => [key, { dx, dy }] as const)));
          changed.emit();
          return;
        }
        case 'select-all':
        case 'clear':
          act({ type: action.type });
          return;
        case 'group':
        case 'ungroup':
        case 'lock':
        case 'fit-selection':
          act({ type: action.type });
          return;
      }
    },
    { capture: true },
  );

  // ---------------------------------------------------------------- layout

  const laid = (): void => {
    readItems();
    if (tidyFrom !== null && (ctx.detail.layout?.sha ?? '') !== tidyFrom) {
      tidyFrom = null;
      if (settleTimer !== null) clearTimeout(settleTimer);
      settleTimer = setTimeout(tidyDone, TIDY_MS);
    }
    // The saved arrangement has arrived (or another one): what was shown while it was on its way is no longer needed.
    if (pending !== null) {
      if ((ctx.detail.layout?.sha ?? null) !== pending.sha) pending = null;
      else boards.preview(pending.moves);
    }
    if (nudge !== null) boards.preview(new Map(nudge.keys.map((key) => [key, { dx: nudge?.dx ?? 0, dy: nudge?.dy ?? 0 }] as const)));
    // A board held in the hand stays in the hand when the wall is laid out again mid-drag (KI-72).
    if (drag !== null && (drag.delta.x !== 0 || drag.delta.y !== 0)) {
      const { delta, moving } = drag;
      boards.preview(new Map(moving.map((item) => [item.key, { dx: delta.x, dy: delta.y }] as const)));
    }
    const kept = selection.filter((key) => items.has(key));
    if (kept.length !== selection.length) selection = kept;
    boards.markPicked(new Set(selection));
    if (drag !== null) boards.markLifted(new Set(drag.moving.map((item) => item.key)));
    // Labels take focus with Tab only where boards move.
    for (const board of boards.values()) {
      if (editable && offNow() === null && !boards.isHeld(board)) board.label.tabIndex = 0;
      else board.label.removeAttribute('tabindex');
    }
    changed.emit();
  };
  scope.add(boards.onLayout(laid));
  laid();

  return {
    editable,
    selection: () => selection,
    holding: () => drag !== null,
    selectionBox: () => {
      const rect = unionRect(selectedItems().map((item) => {
        // Moved but not laid out yet: where it shows now.
        const offset = drag !== null && drag.moving.some((one) => one.key === item.key) ? drag.delta : nudge !== null && nudge.keys.includes(item.key) ? { x: nudge.dx, y: nudge.dy } : { x: 0, y: 0 };
        return { ...item.visual, x: item.visual.x + offset.x, y: item.visual.y + offset.y };
      }));
      if (rect === null) return null;
      // Labels and headers keep one size on screen (they are taller than their world strip when zoomed out): measured, not computed.
      const shown = toSurface(rect);
      const wallBox = ctx.surfaceRect();
      const picked = new Set(selection);
      const chrome = [...boards.values()]
        .filter((board) => board.root.dataset.picked === 'true' && !board.label.hidden)
        .map((board) => board.label.getBoundingClientRect())
        .concat([...picked].flatMap((key) => {
          const head = key.startsWith('r:') ? boards.headEl(key.slice(2)) : undefined;
          return head === undefined || head.hidden ? [] : [head.getBoundingClientRect()];
        }));
      const around = unionRect([shown, ...chrome.map((r) => ({ x: r.left - wallBox.left, y: r.top - wallBox.top, w: r.width, h: r.height }))]);
      return around;
    },
    selectionLocked: () => selection.length > 0 && !lockWants(lockedKeys(), selection),
    onChange: changed.add,
    onRequest: requests.add,
    onRefusal: refusals.add,
    act,
    offReason,
    revert: () => {
      pending = null;
      settle();
      boards.preview(null);
      changed.emit();
      reverted.emit();
    },
    arrangement: () => boards.arrangement(),
    cameraMoved: () => {
      if (marquee === null && drag === null) clearLines();
      changed.emit();
    },
    setFresh: (keys) => boards.setFresh(keys),
    map: () => {
      const arrangement = boards.arrangement();
      const view = viewRect(camera.get(), ctx.surfaceSize);
      if (arrangement === null) return { boards: [], notes: [], drawings: [], view };
      const shown = [...boards.values()].filter((board) => !boards.isHeld(board)).map((board) => ({ x: board.art.cell.label.x, y: board.art.cell.label.y, w: board.art.rect.w, h: board.art.rect.h + board.art.cell.label.height }));
      return { boards: shown, notes: arrangement.placement.notes.map((note) => toModel(note.box)), drawings: ctx.drawn(), view };
    },
    centreOn: (point) => {
      const view = camera.get();
      camera.set({ x: ctx.surfaceSize.w / 2 - point.x * view.scale, y: ctx.surfaceSize.h / 2 - point.y * view.scale, scale: view.scale }, true);
    },
    onBox: (taker) => {
      boxTaker = taker;
      return () => {
        if (boxTaker === taker) boxTaker = null;
      };
    },
    submit: send,
    onRevert: reverted.add,
    boxOf: (key) => {
      const item = items.get(key);
      if (item === undefined) return null;
      const offset = offsetOf(key);
      return { x: item.visual.x + offset.x, y: item.visual.y + offset.y, w: item.visual.w, h: item.visual.h };
    },
    tops: shownTops,
    reachHeld,
    keyAt: (point) => {
      const board = boards.at(point);
      return board === null ? null : keyOfBoard(board);
    },
    moveKeys: (keys, dx, dy, extra, reason, label, hooks = true) => {
      const chosen = keys.flatMap((key) => items.get(key) ?? []);
      if (refuseLocked(chosen.map((item) => item.key))) return false;
      if (chosen.length === 0 && extra.length === 0) return false;
      const { moves, preview } = movesFrom(chosen.map((item) => ({ key: item.key, x: item.visual.x + dx, y: item.visual.y + dy })));
      if (moves.length === 0) {
        if (extra.length === 0) return false;
        send({ patch: extra, reason, count: extra.length, ...(label !== undefined ? { label } : {}) });
        return true;
      }
      return commitMoves(moves, reason, preview, label, extra, hooks);
    },
    preview: (moves) => boards.preview(moves ?? pending?.moves ?? null),
    guides: (guides) => drawLines(guideLines(guides)),
    addPatchHook: (hook) => {
      patchHooks.push(hook);
      return () => {
        const at = patchHooks.indexOf(hook);
        if (at >= 0) patchHooks.splice(at, 1);
      };
    },
    flush: () => {
      if (nudge !== null) flushNudge();
    },
    dispose: () => {
      if (nudge !== null) flushNudge();
      if (settleTimer !== null) clearTimeout(settleTimer);
      guideLayer.remove();
    },
  };
};
