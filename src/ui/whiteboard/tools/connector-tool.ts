// The Connector and Line tools (WP-W1-E2, WB AD-17): drag from one item to another. While the pointer is near an
// item it shows the target: the item's outline and its four side anchors, the one the end will keep filled. An end
// on an item attaches to it, so the connector follows the item when either moves; an end on empty board stays free.
// A click makes nothing. The connector is one transaction, then the tool hands back to Select. A drag from a selected
// item's connect dot (connect-handles.ts) is this tool too, with its start given.

import { DRAG_START_PX } from '../../model/board/tools/create.ts';
import { connectorOps, endJson, endPoint, findConnectTarget, targetOutline, tooShortToKeep, type ConnectTarget, type EndSpec } from '../../model/board/tools/connect.ts';
import { createRouter, lineWidthOf } from '../../../shared/board/route.ts';
import { arrowGap, connectorPath, gapTips } from '../../../shared/board/scene/shapes.ts';
import type { BoardConnectorRoute, BoardItem } from '../../../shared/board/schema.ts';
import type { Point } from '../../model/board/geometry.ts';
import type { ConnectorChoice } from '../chrome/port.ts';
import type { BoardPointer, BoardTool, BoardView } from '../render/board-view-types.ts';
import type { ChromeTheme } from '../render/chrome-theme.ts';
import { strokePolygon, tracePath, type ToolHost } from './tool-host.ts';

/** The step a newly drawn connector makes; a copy or a paste has words of its own. */
export const ADD_CONNECTOR = 'Add connector';

const ANCHOR_DOT_PX = 4.5;

/** The target an end would snap to: the item's outline and its four anchors, the one in use filled. */
export const drawConnectTarget = (ctx: CanvasRenderingContext2D, view: BoardView, target: ConnectTarget, theme: ChromeTheme): void => {
  ctx.save();
  ctx.strokeStyle = theme.accent;
  ctx.lineWidth = 2;
  ctx.setLineDash([]);
  strokePolygon(ctx, view, targetOutline(target));
  for (const anchor of target.anchors) {
    const s = view.toScreen(anchor.point);
    const chosen = target.side === anchor.side && target.at === 0.5;
    ctx.beginPath();
    ctx.arc(s.x, s.y, chosen ? ANCHOR_DOT_PX + 1.5 : ANCHOR_DOT_PX, 0, Math.PI * 2);
    ctx.fillStyle = chosen ? theme.accent : theme.surface;
    ctx.fill();
    ctx.stroke();
  }
  // An end kept somewhere else along a side shows where.
  if (target.side !== 'auto' && target.at !== 0.5) {
    const s = view.toScreen(target.point);
    ctx.beginPath();
    ctx.arc(s.x, s.y, ANCHOR_DOT_PX + 1.5, 0, Math.PI * 2);
    ctx.fillStyle = theme.accent;
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
};

export const createConnectorTool = (host: ToolHost, choice: () => ConnectorChoice, route?: () => BoardConnectorRoute, startAt?: () => EndSpec | null): BoardTool => {
  let start: { end: EndSpec; screen: Point } | null = null;
  let current: EndSpec | null = null;
  let hover: ConnectTarget | null = null;
  let dragging = false;
  /** The page's router for the preview, made when a drag starts (the line is drawn the way it will be saved). */
  let router: ReturnType<typeof createRouter> | null = null;

  const targetAt = (p: BoardPointer, exclude: string | null): EndSpec => {
    // Ctrl (Cmd on a Mac) held: the end stays where it is put.
    const target = p.mod ? null : findConnectTarget(p.world, host.items(), host.view.camera().scale, exclude);
    return target === null ? { point: p.world } : { target };
  };

  const reset = (view: BoardView): void => {
    start = null;
    current = null;
    dragging = false;
    router = null;
    view.requestOverlay();
  };

  // The Connector tool runs the way the toolbar says (straight, right angles or curved); a Line is always straight.
  const style = () => (choice() === 'line' ? host.style().line : { ...host.style().connector, ...(route !== undefined ? { route: route() } : {}) });

  const drawHead = (ctx: CanvasRenderingContext2D, tip: Point, from: Point): void => {
    const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
    const len = 10;
    ctx.beginPath();
    ctx.moveTo(tip.x - len * Math.cos(angle - 0.45), tip.y - len * Math.sin(angle - 0.45));
    ctx.lineTo(tip.x, tip.y);
    ctx.lineTo(tip.x - len * Math.cos(angle + 0.45), tip.y - len * Math.sin(angle + 0.45));
    ctx.stroke();
  };

  return {
    id: 'connector',
    cursor: 'crosshair',
    hover: (p, view) => {
      if (start !== null) return;
      const next = p === null || p.mod ? null : findConnectTarget(p.world, host.items(), view.camera().scale);
      const changed = next?.id !== hover?.id || next?.side !== hover?.side || next?.at !== hover?.at;
      hover = next;
      if (changed) view.requestOverlay();
    },
    down: (p) => {
      if (host.readOnly() || p.button !== 0) return false;
      if (host.editor.isOpen()) host.editor.close('commit');
      const end = startAt?.() ?? targetAt(p, null);
      start = { end, screen: p.screen };
      const page = host.view.page();
      router = page === null ? null : createRouter(page);
      current = null;
      dragging = false;
      hover = null;
      return true;
    },
    move: (p, view) => {
      if (start === null) return;
      if (!dragging && Math.hypot(p.screen.x - start.screen.x, p.screen.y - start.screen.y) < DRAG_START_PX) return;
      dragging = true;
      current = targetAt(p, 'target' in start.end ? start.end.target.id : null);
      view.requestOverlay();
    },
    up: (p, view) => {
      if (start === null) return;
      const page = view.page();
      const first = start.end;
      const last = dragging ? targetAt(p, 'target' in first ? first.target.id : null) : null;
      reset(view);
      // A click, or a drag that never left where it began, makes nothing: the tool stays armed.
      if (page === null || last === null || tooShortToKeep(first, last)) return;
      const made = connectorOps(page, first, last, style(), host.taken);
      host.commit(made.ops, choice() === 'line' ? 'Add line' : ADD_CONNECTOR);
      host.done();
      host.made(made.id, 'select');
    },
    cancel: (view) => reset(view),
    key: (e, view) => {
      if (e.key !== 'Escape' || e.isComposing) return false;
      if (start !== null) {
        reset(view);
        return true;
      }
      host.done();
      return true;
    },
    drawOverlay: (ctx, view) => {
      const theme = host.theme();
      if (start === null) {
        if (hover !== null) drawConnectTarget(ctx, view, hover, theme);
        return;
      }
      if ('target' in start.end) drawConnectTarget(ctx, view, start.end.target, theme);
      if (current === null || tooShortToKeep(start.end, current)) return;
      if ('target' in current) drawConnectTarget(ctx, view, current.target, theme);
      const from = endPoint(start.end, 'point' in current ? current.point : current.target.point);
      const to = endPoint(current, from);
      // The same route the scene will draw once it is saved (around items for an elbow, a true curve).
      const made = style();
      const preview: BoardItem = { id: 'preview', type: 'connector', from: endJson(start.end), to: endJson(current), route: made.route };
      const routed = router?.({ ...preview, heads: { start: made.start, end: made.end }, line: { weight: made.weight ?? 2 } } as BoardItem, from, to) ?? { points: [from, to], curved: false };
      const points = routed.points.map((pt) => ({ ...pt }));
      if (points.length < 2) return;
      // The same stop short of an item as the scene's.
      gapTips(points, ['target' in start.end && made.start !== 'none', 'target' in current && made.end !== 'none'], arrowGap(lineWidthOf(made.weight)));
      ctx.save();
      ctx.strokeStyle = theme.accent;
      ctx.lineWidth = 2;
      ctx.setLineDash([]);
      tracePath(ctx, view, connectorPath(points, routed.curved));
      ctx.stroke();
      const screen = points.map((pt) => view.toScreen(pt));
      const [a, b, y, z] = [screen[0], screen[1], screen[screen.length - 2], screen[screen.length - 1]] as [Point, Point, Point, Point];
      if (made.start !== 'none') drawHead(ctx, a, b);
      if (made.end !== 'none') drawHead(ctx, z, y);
      ctx.restore();
    },
  };
};
