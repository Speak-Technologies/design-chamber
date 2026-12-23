// The Select tool's gesture machine (WB AD-14, requirement spec "Selection model" and "Moving, arranging, editing"):
// press, then either a click (select, Shift toggles, a tap on a selected item asks to edit it) or a drag past the
// threshold (move the selection, Alt duplicates; resize or turn by a handle; a marquee on empty board or inside a
// section). While dragging it only previews; the change is one commit on release, and Escape cancels. Pure: points
// and modifiers in, a preview and effects out. The input layer feeds it; the view applies the effects.

import { boxFromCorners, boxHasPoint, centerOf, frameAabb, roundUnit, unionBox, type Box, type Frame, type Point } from './geometry.ts';
import { boxSelect, hitTest, type HitResult } from './hit.ts';
import type { SpatialIndex } from './grid-index.ts';
import { dragThreshold } from '../wall-input.ts';
import { clickSelect, clickTarget, marqueeSelect, movableIds, type Selection } from './select.ts';
import { nearestCandidates, snapMove, snapResize, SNAP_PX, type SnapGuide } from './snap.ts';
import { handleAt, handleCursor, changeFrames, moveFrame, resizeFrame, rotateBy, selectionFrame, type FrameChange, type HandleId, type ResizeHandle, type SelectionFrame } from './transform.ts';
import { withDescendants, withGroupMembers, type ItemTable } from './view-items.ts';
import type { PointerKind } from './gesture.ts';

export type ToolPointer = {
  world: Point;
  screen: Point;
  kind: PointerKind;
  shift: boolean;
  alt: boolean;
  /** Ctrl on Windows and Linux, Cmd on macOS: moves without snapping. */
  mod: boolean;
};

export type SelectToolDeps = {
  table: () => ItemTable;
  index: () => SpatialIndex;
  /** Items a press takes by their outline only (`HitOptions.edgeOnly`). */
  edgeOnly?: ((id: string) => boolean) | undefined;
  selection: () => Selection;
  scale: () => number;
  readOnly: () => boolean;
  /** The grid's step in board units when the grid is on, else null. */
  grid: () => number | null;
  /** Boxes to snap to: items near the view, without `exclude`. */
  candidates: (exclude: ReadonlySet<string>) => Box[];
};

export type SelectCommit = {
  kind: 'move' | 'resize' | 'rotate';
  /** Final frames, by id (board units, rounded). */
  frames: Map<string, Frame>;
  starts: Map<string, Frame>;
  /** A move's offset, for items that move by points (a connector's free ends). */
  delta: { dx: number; dy: number } | null;
  /** The same for a resize or a turn of several items, or of a group. */
  change?: FrameChange;
};

export type SelectEffect =
  | { type: 'select'; selection: Selection }
  | { type: 'commit'; commit: SelectCommit }
  | { type: 'duplicate'; ids: string[]; dx: number; dy: number }
  /** A tap on an already selected item (touch), or a double-click: open it (edit text, enter a group). */
  | { type: 'activate'; id: string; world: Point };

export type SelectPreview = {
  /** Frames drawn instead of the stored ones while dragging. */
  frames: ReadonlyMap<string, Frame>;
  /** A move's offset, for connectors' free ends. */
  delta: { dx: number; dy: number } | null;
  /** The same for a resize or a turn of several items, or of a group. */
  change?: FrameChange;
  guides: readonly SnapGuide[];
  marquee: Box | null;
  activeHandle: HandleId | null;
  /** Handles are hidden while moving. */
  handles: boolean;
  /** Alt-drag shows copies; the originals stay drawn. */
  duplicate: boolean;
};

export const IDLE_PREVIEW: SelectPreview = Object.freeze({ frames: new Map(), delta: null, guides: [], marquee: null, activeHandle: null, handles: true, duplicate: false });

type Press = { kind: 'press'; at: ToolPointer; hit: HitResult | null; handle: HandleId | null; target: string | null; wasSelected: boolean; toggle: string | null; before: Selection };
type Moving = { kind: 'moving'; at: ToolPointer; ids: Set<string>; starts: Map<string, Frame>; startBox: Box; duplicate: boolean; roots: string[] };
type Resizing = { kind: 'resizing'; at: ToolPointer; handle: ResizeHandle; sf: SelectionFrame; starts: Map<string, Frame> };
type Rotating = { kind: 'rotating'; at: ToolPointer; sf: SelectionFrame; starts: Map<string, Frame> };
type Marquee = { kind: 'marquee'; at: ToolPointer; base: Selection; before: Selection };
type State = { kind: 'idle' } | Press | Moving | Resizing | Rotating | Marquee;

export type SelectTool = {
  down: (p: ToolPointer) => SelectEffect[];
  move: (p: ToolPointer) => SelectEffect[];
  up: (p: ToolPointer) => SelectEffect[];
  /** Escape or a lost pointer: drop the gesture, nothing is saved. */
  cancel: () => SelectEffect[];
  /** A double-click: enter a group or open the item. */
  doubleClick: (p: ToolPointer) => SelectEffect[];
  preview: () => SelectPreview;
  busy: () => boolean;
  /** What the pointer is over when no button is down, and the cursor that goes with it. */
  hover: (p: ToolPointer) => { id: string | null; handle: HandleId | null; cursor: string };
  /** The cursor during a gesture, or null when idle. */
  cursor: () => string | null;
};

const coarseOf = (kind: PointerKind): boolean => kind === 'touch';

const framesOf = (table: ItemTable, ids: Iterable<string>): Map<string, Frame> => {
  const out = new Map<string, Frame>();
  for (const id of ids) {
    const item = table.byId.get(id);
    if (item) out.set(id, { ...item.frame });
  }
  return out;
};

const rounded = (frames: ReadonlyMap<string, Frame>): Map<string, Frame> => {
  const out = new Map<string, Frame>();
  for (const [id, f] of frames) out.set(id, { x: roundUnit(f.x), y: roundUnit(f.y), w: roundUnit(f.w), h: roundUnit(f.h), rotation: roundUnit(f.rotation) });
  return out;
};

const RESIZE_EDGES: Record<ResizeHandle, { x: 0 | 2 | null; y: 0 | 2 | null }> = {
  nw: { x: 0, y: 0 },
  n: { x: null, y: 0 },
  ne: { x: 2, y: 0 },
  e: { x: 2, y: null },
  se: { x: 2, y: 2 },
  s: { x: null, y: 2 },
  sw: { x: 0, y: 2 },
  w: { x: 0, y: null },
};

export const createSelectTool = (deps: SelectToolDeps): SelectTool => {
  let state: State = { kind: 'idle' };
  let preview: SelectPreview = IDLE_PREVIEW;

  const handlesShown = (): boolean => !deps.readOnly();

  const frameNow = (): SelectionFrame | null => {
    const table = deps.table();
    const sel = deps.selection();
    const sf = selectionFrame(table, sel.ids);
    if (!sf) return null;
    // A frame with a locked item in it shows no handles, nor one with a section that is only its title.
    return sel.ids.some((id) => table.byId.get(id)?.locked === true || table.byId.get(id)?.collapsed === true) ? null : sf;
  };

  const startDrag = (press: Press, p: ToolPointer): SelectEffect[] => {
    const table = deps.table();
    const sel = deps.selection();
    if (press.handle !== null) {
      const sf = frameNow();
      if (!sf || deps.readOnly()) return [];
      const starts = framesOf(table, withGroupMembers(table, sel.ids));
      if (press.handle === 'rotate') state = { kind: 'rotating', at: press.at, sf, starts };
      else state = { kind: 'resizing', at: press.at, handle: press.handle, sf, starts };
      return move(p);
    }
    if (press.hit !== null && press.hit.part !== 'interior') {
      if (deps.readOnly()) {
        state = { kind: 'idle' };
        return [];
      }
      const roots = movableIds(table, sel.ids);
      if (roots.length === 0) {
        state = { kind: 'idle' };
        return [];
      }
      const ids = withDescendants(table, roots);
      const starts = framesOf(table, ids);
      const startBox = unionBox(roots.map((id) => table.byId.get(id)?.aabb).filter((b) => b !== undefined)) ?? { x: 0, y: 0, w: 0, h: 0 };
      state = { kind: 'moving', at: press.at, ids, starts, startBox, duplicate: p.alt, roots };
      return move(p);
    }
    const base: Selection = p.shift ? sel : { ids: [], scope: sel.scope };
    state = { kind: 'marquee', at: press.at, base, before: press.before };
    return move(p);
  };

  const move = (p: ToolPointer): SelectEffect[] => {
    const table = deps.table();
    const scale = Math.max(deps.scale(), 1e-6);
    const threshold = SNAP_PX / scale;
    switch (state.kind) {
      case 'idle':
        return [];
      case 'press': {
        const d = Math.hypot(p.screen.x - state.at.screen.x, p.screen.y - state.at.screen.y);
        return d > dragThreshold(p.kind) ? startDrag(state, p) : [];
      }
      case 'moving': {
        let dx = p.world.x - state.at.world.x;
        let dy = p.world.y - state.at.world.y;
        let guides: SnapGuide[] = [];
        if (!p.mod) {
          const moved = { ...state.startBox, x: state.startBox.x + dx, y: state.startBox.y + dy };
          const snap = snapMove(moved, nearestCandidates(moved, deps.candidates(state.ids)), { threshold, grid: deps.grid() });
          dx += snap.dx;
          dy += snap.dy;
          guides = snap.guides;
        }
        const frames = new Map<string, Frame>();
        for (const [id, f] of state.starts) frames.set(id, moveFrame(f, dx, dy));
        preview = { frames, delta: { dx, dy }, guides, marquee: null, activeHandle: null, handles: false, duplicate: state.duplicate };
        return [];
      }
      case 'resizing': {
        const sf = state.sf;
        const corner = state.handle.length === 2;
        const proportional = p.shift !== (sf.aspect && corner);
        let frame = resizeFrame(sf.frame, state.handle, p.world, { proportional, fromCenter: p.alt, minW: sf.minW, minH: sf.minH });
        let guides: SnapGuide[] = [];
        if (!p.mod && !proportional && !p.alt && sf.frame.rotation % 360 === 0) {
          const exclude = new Set(state.starts.keys());
          const snap = snapResize(frame, RESIZE_EDGES[state.handle], nearestCandidates(frame, deps.candidates(exclude)), { threshold, grid: deps.grid() });
          const e = RESIZE_EDGES[state.handle];
          const x = e.x === 0 ? frame.x + snap.dx : frame.x;
          const y = e.y === 0 ? frame.y + snap.dy : frame.y;
          const w = e.x === 0 ? frame.w - snap.dx : e.x === 2 ? frame.w + snap.dx : frame.w;
          const h = e.y === 0 ? frame.h - snap.dy : e.y === 2 ? frame.h + snap.dy : frame.h;
          if (w >= sf.minW && h >= sf.minH) {
            frame = { x, y, w, h, rotation: frame.rotation };
            guides = snap.guides;
          }
        }
        lastChange = sf.single === null ? { kind: 'scale', from: sf.frame, to: frame } : null;
        const frames = lastChange === null ? new Map([[sf.single as string, frame]]) : changeFrames(lastChange, state.starts);
        preview = { frames, delta: null, guides, marquee: null, activeHandle: state.handle, handles: true, duplicate: false, ...(lastChange !== null ? { change: lastChange } : {}) };
        return [];
      }
      case 'rotating': {
        const sf = state.sf;
        const angle = rotateBy(sf.frame, state.at.world, p.world, p.shift);
        lastChange = sf.single === null ? { kind: 'turn', about: centerOf(sf.frame), degrees: angle } : null;
        const frames = lastChange === null ? new Map([[sf.single as string, { ...sf.frame, rotation: angle }]]) : changeFrames(lastChange, state.starts);
        preview = { frames, delta: null, guides: [], marquee: null, activeHandle: 'rotate', handles: true, duplicate: false, ...(lastChange !== null ? { change: lastChange } : {}) };
        return [];
      }
      case 'marquee': {
        const box = boxFromCorners(state.at.world, p.world);
        const taken = boxSelect(table, deps.index(), box, p.alt ? 'touch' : 'inside');
        preview = { ...IDLE_PREVIEW, marquee: box };
        return [{ type: 'select', selection: marqueeSelect(table, state.base, taken, false) }];
      }
    }
  };

  const finish = (): void => {
    state = { kind: 'idle' };
    preview = IDLE_PREVIEW;
  };

  const up = (p: ToolPointer): SelectEffect[] => {
    const table = deps.table();
    const sel = deps.selection();
    const s = state;
    finish();
    switch (s.kind) {
      case 'idle':
        return [];
      case 'press': {
        if (s.handle !== null) return [];
        if (s.hit === null) return p.shift || sel.ids.length === 0 ? [] : [{ type: 'select', selection: { ids: [], scope: sel.scope } }];
        if (s.hit.part === 'interior') return [{ type: 'select', selection: clickSelect(table, sel, s.hit.id, p.shift) }];
        if (s.toggle !== null) return [{ type: 'select', selection: clickSelect(table, sel, s.toggle, true) }];
        if (s.wasSelected && s.target !== null) {
          if (!p.shift && sel.ids.length > 1) return [{ type: 'select', selection: { ids: [s.target], scope: sel.scope } }];
          if (p.kind === 'touch' && sel.ids.length === 1) return [{ type: 'activate', id: s.target, world: p.world }];
        }
        return [];
      }
      case 'moving': {
        const frames = new Map<string, Frame>();
        // The last move holds the snapped offset: the drop lands where it was shown.
        const dx = lastDelta?.dx ?? p.world.x - s.at.world.x;
        const dy = lastDelta?.dy ?? p.world.y - s.at.world.y;
        lastDelta = null;
        if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return [];
        if (s.duplicate) return [{ type: 'duplicate', ids: s.roots, dx: roundUnit(dx), dy: roundUnit(dy) }];
        for (const [id, f] of s.starts) frames.set(id, moveFrame(f, dx, dy));
        return [{ type: 'commit', commit: { kind: 'move', frames: rounded(frames), starts: s.starts, delta: { dx: roundUnit(dx), dy: roundUnit(dy) } } }];
      }
      case 'resizing':
      case 'rotating': {
        const frames = lastFrames;
        lastFrames = null;
        if (!frames || frames.size === 0) return [];
        return [{ type: 'commit', commit: { kind: s.kind === 'resizing' ? 'resize' : 'rotate', frames: rounded(frames), starts: s.starts, delta: null, ...(lastChange !== null ? { change: lastChange } : {}) } }];
      }
      case 'marquee':
        return [];
    }
  };

  // What the last move showed, kept for the release (finish() clears the preview first).
  let lastDelta: { dx: number; dy: number } | null = null;
  let lastFrames: ReadonlyMap<string, Frame> | null = null;
  let lastChange: FrameChange | null = null;
  const remember = (): void => {
    lastDelta = preview.delta;
    lastFrames = preview.frames.size > 0 ? preview.frames : null;
  };

  return {
    down: (p) => {
      const table = deps.table();
      const sel = deps.selection();
      const scale = deps.scale();
      lastDelta = null;
      lastFrames = null;
      const sf = handlesShown() ? frameNow() : null;
      const handle = sf ? handleAt(sf.frame, p.world, scale, coarseOf(p.kind)) : null;
      if (handle !== null) {
        state = { kind: 'press', at: p, hit: null, handle, target: null, wasSelected: true, toggle: null, before: sel };
        preview = { ...IDLE_PREVIEW, activeHandle: handle };
        return [];
      }
      const hit = hitTest(table, deps.index(), p.world, { scale, tolerancePx: coarseOf(p.kind) ? 12 : undefined, edgeOnly: deps.edgeOnly });
      if (hit !== null && hit.part !== 'interior') {
        const target = clickTarget(table, hit.id, sel.scope);
        const wasSelected = sel.ids.includes(target);
        state = { kind: 'press', at: p, hit, handle: null, target, wasSelected, toggle: wasSelected && p.shift ? target : null, before: sel };
        if (!wasSelected) return [{ type: 'select', selection: clickSelect(table, sel, hit.id, p.shift) }];
        return [];
      }
      // Inside the selection frame of several items, a press drags them (FigJam and Miro do the same).
      if (sf && sel.ids.length > 1 && boxHasPoint(frameAabb(sf.frame), p.world)) {
        const first = sel.ids[0] ?? null;
        state = { kind: 'press', at: p, hit: first === null ? null : { id: first, part: 'body' }, handle: null, target: null, wasSelected: true, toggle: null, before: sel };
        return [];
      }
      state = { kind: 'press', at: p, hit, handle: null, target: null, wasSelected: false, toggle: null, before: sel };
      return [];
    },
    move: (p) => {
      const out = move(p);
      remember();
      return out;
    },
    up: (p) => up(p),
    cancel: () => {
      const s = state;
      finish();
      lastDelta = null;
      lastFrames = null;
      if (s.kind === 'marquee') return [{ type: 'select', selection: s.before }];
      return [];
    },
    doubleClick: (p) => {
      const table = deps.table();
      const hit = hitTest(table, deps.index(), p.world, { scale: deps.scale(), edgeOnly: deps.edgeOnly });
      if (hit === null) return [];
      return [{ type: 'activate', id: hit.id, world: p.world }];
    },
    preview: () => preview,
    busy: () => state.kind !== 'idle',
    hover: (p) => {
      const table = deps.table();
      const scale = deps.scale();
      const sf = handlesShown() ? frameNow() : null;
      const handle = sf ? handleAt(sf.frame, p.world, scale, coarseOf(p.kind)) : null;
      if (handle !== null && sf) return { id: null, handle, cursor: handleCursor(handle, sf.frame.rotation) };
      const hit = hitTest(table, deps.index(), p.world, { scale, edgeOnly: deps.edgeOnly });
      if (hit === null || hit.part === 'interior') return { id: null, handle: null, cursor: 'default' };
      const sel = deps.selection();
      const target = clickTarget(table, hit.id, sel.scope);
      const movable = sel.ids.includes(target) && table.byId.get(target)?.locked === false && !deps.readOnly();
      return { id: target, handle: null, cursor: movable ? 'move' : 'default' };
    },
    cursor: () => {
      switch (state.kind) {
        case 'moving':
          return 'move';
        case 'rotating':
          return 'grabbing';
        case 'resizing':
          return handleCursor(state.handle, state.sf.frame.rotation);
        case 'marquee':
          return 'crosshair';
        default:
          return null;
      }
    },
  };
};
