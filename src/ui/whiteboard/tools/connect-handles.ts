// What the Select tool offers for connecting (WB AD-17): a selected item has a dot outside each side to drag a
// connector from, and a selected connector has a handle on each end to drag onto another item, or off it. Both use the
// Connector tool's snapping and target highlight, and draw the line as it will be saved.

import { connectDotPoints, CONNECT_DOT_HIT_PX, CONNECT_DOT_MIN_PX } from '../../model/board/tools/handles.ts';
import { DRAG_START_PX } from '../../model/board/tools/create.ts';
import { endJson, findConnectTarget, sideAnchors, tooShortToKeep, type EndSpec, type Side } from '../../model/board/tools/connect.ts';
import type { BoardConnectorRoute, BoardItem } from '../../../shared/board/schema.ts';
import { boxContains, frameAabb, type Point } from '../../model/board/geometry.ts';
import type { BoardGrab, BoardPointer, BoardTool, BoardView } from '../render/board-view-types.ts';
import { createConnectorTool, drawConnectTarget } from './connector-tool.ts';
import type { ToolHost } from './tool-host.ts';

const DOT_PX = 5;
const END_PX = 6;
/** A finger's reach for an end handle. */
const END_HIT_COARSE_PX = 22;
/** Types that get no connect dots: a line, a group, a drawing, and a mind map (its topics have their own buttons). */
const NO_DOTS = new Set(['connector', 'group', 'mindmap', 'stroke']);

export type ConnectHandlesOptions = {
  host: ToolHost;
  route: () => BoardConnectorRoute;
  /** Whether the Select tool is the one the user has on (not Comment or Connect to…). */
  selecting: () => boolean;
  /** A touch screen: no dots (Connect to… does that there), bigger end handles. */
  coarse: boolean;
};

export const createConnectHandles = ({ host, route, selecting, coarse }: ConnectHandlesOptions): BoardGrab => {
  /** The one item selected, when the handles may show for it. */
  const subject = (view: BoardView): BoardItem | null => {
    if (host.readOnly() || !selecting() || host.editor.isOpen()) return null;
    const ids = view.selection();
    const item = ids.length === 1 ? view.item(ids[0] as string) : undefined;
    return item === undefined || item.lock === true ? null : item;
  };

  /**
   * Whether a press at this spot is another item's (items close together): no dot is then drawn, hovered or taken
   * there. A line doesn't count (lines leave from these very sides), nor what the item lies on.
   */
  const covered = (view: BoardView, item: BoardItem, screen: Point): boolean => {
    const hit = view.hitTest(screen);
    if (hit === null || hit.id === item.id || hit.part === 'interior' || view.item(hit.id)?.type === 'connector') return false;
    const under = view.itemFrame(hit.id);
    const frame = view.itemFrame(item.id);
    return under === undefined || frame === undefined || !boxContains(frameAabb(under), frameAabb(frame));
  };

  const dotsOf = (view: BoardView, item: BoardItem): { side: Side; at: Point }[] => {
    if (coarse || NO_DOTS.has(item.type)) return [];
    const frame = view.itemFrame(item.id);
    const scale = view.camera().scale;
    if (frame === undefined || Math.max(frame.w, frame.h) * scale < CONNECT_DOT_MIN_PX) return [];
    return connectDotPoints(frame, scale).filter((dot) => !covered(view, item, view.toScreen(dot.at)));
  };

  const endsOf = (view: BoardView, item: BoardItem): { key: 'from' | 'to'; at: Point }[] => {
    const ends = item.type === 'connector' ? view.lineEnds?.(item.id) : undefined;
    return ends === undefined ? [] : [{ key: 'from', at: ends[0] }, { key: 'to', at: ends[1] }];
  };

  const near = <T extends { at: Point }>(view: BoardView, spots: readonly T[], screen: Point, radius: number): T | null => {
    let best: T | null = null;
    let bestD = radius;
    for (const spot of spots) {
      const s = view.toScreen(spot.at);
      const d = Math.hypot(s.x - screen.x, s.y - screen.y);
      if (d <= bestD) {
        best = spot;
        bestD = d;
      }
    }
    return best;
  };

  const endHit = (view: BoardView, item: BoardItem, p: BoardPointer) => near(view, endsOf(view, item), p.screen, coarse || p.kind === 'touch' ? END_HIT_COARSE_PX : CONNECT_DOT_HIT_PX + 2);
  const dotHit = (view: BoardView, item: BoardItem, p: BoardPointer) => (p.kind === 'touch' || covered(view, item, p.screen) ? null : near(view, dotsOf(view, item), p.screen, CONNECT_DOT_HIT_PX));

  /** Drag one end of a connector onto another item, or free on the board. */
  const endDrag = (id: string, key: 'from' | 'to'): BoardTool => {
    let began: Point | null = null;
    let next: EndSpec | null = null;

    const specAt = (p: BoardPointer, view: BoardView): EndSpec | null => {
      const item = view.item(id);
      if (item === undefined) return null;
      const other = (item as BoardItem & Record<'from' | 'to', unknown>)[key === 'from' ? 'to' : 'from'];
      const otherId = typeof other === 'object' && other !== null && 'item' in other && typeof other.item === 'string' ? other.item : null;
      // Ctrl (Cmd on a Mac) held: the end lets go and stays where it is put.
      const target = p.mod ? null : findConnectTarget(p.world, host.items(), view.camera().scale, otherId);
      if (target !== null) return { target };
      // Back inside the item the other end is on is not an end: the line would double back into it.
      const otherFrame = otherId === null ? undefined : view.itemFrame(otherId);
      if (otherFrame !== undefined && tooShortToKeep({ target: { id: otherId ?? '', side: 'auto', at: 0.5, point: p.world, anchors: [], frame: otherFrame } }, { point: p.world })) return null;
      return { point: p.world };
    };

    const stop = (view: BoardView): void => {
      began = null;
      next = null;
      view.previewItem?.(null);
      view.requestOverlay();
    };

    return {
      id: 'connector-end',
      down: (p) => {
        began = p.screen;
        next = null;
        return true;
      },
      move: (p, view) => {
        if (began === null) return;
        if (next === null && Math.hypot(p.screen.x - began.x, p.screen.y - began.y) < DRAG_START_PX) return;
        const spec = specAt(p, view);
        const item = view.item(id);
        if (item === undefined) return;
        next = spec ?? next;
        view.previewItem?.(spec === null ? null : ({ ...item, [key]: endJson(spec) } as BoardItem));
        view.requestOverlay();
      },
      up: (p, view) => {
        if (began === null) return;
        const spec = next === null ? null : specAt(p, view);
        if (spec === null) {
          stop(view);
          return;
        }
        // Held before the change, as a moved item is: the saved page ends the hold at once and the handles are back.
        view.previewItem?.(null, true);
        if (!host.commit([{ op: 'set', id, props: { [key]: endJson(spec) } }], 'Move connector end')) {
          stop(view);
          return;
        }
        began = null;
        next = null;
        view.requestOverlay();
      },
      cancel: (view) => stop(view),
      drawOverlay: (ctx, view) => {
        if (next !== null && 'target' in next) drawConnectTarget(ctx, view, next.target, host.theme());
      },
    };
  };

  const dotDrag = (item: BoardItem, side: Side): BoardTool | null => {
    const frame = host.view.itemFrame(item.id);
    if (frame === undefined) return null;
    const shape = item.type === 'shape' && typeof item.shape === 'string' ? item.shape : undefined;
    const anchors = sideAnchors(frame, shape);
    const point = anchors.find((a) => a.side === side)?.point;
    if (point === undefined) return null;
    const preset: EndSpec = { target: { id: item.id, side, at: 0.5, point, anchors, frame, ...(shape === undefined ? {} : { shape }) } };
    return createConnectorTool(host, () => 'connector', route, () => preset);
  };

  let hot: string | null = null;

  return {
    take: (p, view) => {
      if (p.button !== 0) return null;
      const item = subject(view);
      if (item === null) return null;
      const end = endHit(view, item, p);
      if (end !== null) return endDrag(item.id, end.key);
      const dot = dotHit(view, item, p);
      return dot === null ? null : dotDrag(item, dot.side);
    },
    hover: (p, view) => {
      const item = p === null ? null : subject(view);
      const end = item === null || p === null ? null : endHit(view, item, p);
      const dot = item === null || p === null || end !== null ? null : dotHit(view, item, p);
      const next = end !== null ? end.key : (dot?.side ?? null);
      if (next !== hot) {
        hot = next;
        view.requestOverlay();
      }
      return end !== null ? 'grab' : dot !== null ? 'crosshair' : null;
    },
    draw: (ctx, view) => {
      const item = subject(view);
      if (item === null) return;
      const theme = host.theme();
      ctx.save();
      ctx.setLineDash([]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = theme.accent;
      const circle = (at: Point, radius: number, fill: string): void => {
        const s = view.toScreen(at);
        ctx.beginPath();
        ctx.arc(s.x, s.y, radius, 0, Math.PI * 2);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.stroke();
      };
      for (const end of endsOf(view, item)) circle(end.at, END_PX, hot === end.key ? theme.accent : theme.surface);
      // Solid, so a dot never reads as the hollow turn handle above it. Under the pointer it gets a ring; it never moves.
      const dots = dotsOf(view, item);
      ctx.strokeStyle = theme.surface;
      for (const dot of dots) circle(dot.at, DOT_PX, theme.accent);
      const over = dots.find((dot) => dot.side === hot);
      if (over !== undefined) {
        const s = view.toScreen(over.at);
        ctx.strokeStyle = theme.accent;
        ctx.beginPath();
        ctx.arc(s.x, s.y, DOT_PX + 3, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    },
  };
};
