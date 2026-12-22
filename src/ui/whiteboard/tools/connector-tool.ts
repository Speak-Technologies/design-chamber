// The Connector and Line tools (WP-W1-E2, WB AD-17): drag from one item to another. While the pointer is near an
// item it shows the target: the item's outline and its four side anchors, the one the end will keep filled. An end
// on an item attaches to it, so the connector follows the item when either moves; an end on empty board stays free.
// A click makes a short arrow to the right. The connector is one transaction, then the tool hands back to Select.

import { DRAG_START_PX } from '../../model/board/tools/create.ts';
import { clickEnds, connectorOps, distinctEnds, endJson, endPoint, findConnectTarget, targetOutline, type ConnectTarget, type EndSpec } from '../../model/board/tools/connect.ts';
import { createRouter } from '../../../shared/board/route.ts';
import type { BoardConnectorRoute, BoardItem } from '../../../shared/board/schema.ts';
import type { Point } from '../../model/board/geometry.ts';
import type { ConnectorChoice } from '../chrome/port.ts';
import type { BoardPointer, BoardTool, BoardView } from '../render/board-view-types.ts';
import type { ChromeTheme } from '../render/chrome-theme.ts';
import { strokePolygon, type ToolHost } from './tool-host.ts';

const ANCHOR_DOT_PX = 4.5;

export const createConnectorTool = (host: ToolHost, choice: () => ConnectorChoice, route?: () => BoardConnectorRoute): BoardTool => {
  let start: { end: EndSpec; screen: Point } | null = null;
  let current: EndSpec | null = null;
  let hover: ConnectTarget | null = null;
  let dragging = false;
  /** The page's router for the preview, made when a drag starts (the line is drawn the way it will be saved). */
  let router: ReturnType<typeof createRouter> | null = null;

  const targetAt = (p: BoardPointer, exclude: string | null): EndSpec => {
    const target = findConnectTarget(p.world, host.items(), host.view.camera().scale, exclude);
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

  const drawTarget = (ctx: CanvasRenderingContext2D, view: BoardView, target: ConnectTarget, active: boolean, theme: ChromeTheme): void => {
    ctx.save();
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = active ? 2 : 1.5;
    ctx.setLineDash([]);
    strokePolygon(ctx, view, targetOutline(target));
    for (const anchor of target.anchors) {
      const s = view.toScreen(anchor.point);
      const chosen = active && target.side === anchor.side;
      ctx.beginPath();
      ctx.arc(s.x, s.y, chosen ? ANCHOR_DOT_PX + 1.5 : ANCHOR_DOT_PX, 0, Math.PI * 2);
      ctx.fillStyle = chosen ? theme.accent : theme.surface;
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  };

  return {
    id: 'connector',
    cursor: 'crosshair',
    hover: (p, view) => {
      if (start !== null) return;
      const next = p === null ? null : findConnectTarget(p.world, host.items(), view.camera().scale);
      const changed = (next?.id ?? null) !== (hover?.id ?? null) || (next?.side ?? null) !== (hover?.side ?? null);
      hover = next;
      if (changed) view.requestOverlay();
    },
    down: (p) => {
      if (host.readOnly() || p.button !== 0) return false;
      if (host.editor.isOpen()) host.editor.close('commit');
      const end = targetAt(p, null);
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
      const ends = dragging ? distinctEnds(first, targetAt(p, 'target' in first ? first.target.id : null), p.world) : clickEnds(first);
      reset(view);
      if (page === null) return;
      const made = connectorOps(page, ends.from, ends.to, style(), host.taken);
      host.commit(made.ops, choice() === 'line' ? 'Add line' : 'Add connector');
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
        if (hover !== null) drawTarget(ctx, view, hover, true, theme);
        return;
      }
      if ('target' in start.end) drawTarget(ctx, view, start.end.target, true, theme);
      if (current === null) return;
      if ('target' in current) drawTarget(ctx, view, current.target, true, theme);
      const from = endPoint(start.end, 'point' in current ? current.point : current.target.point);
      const to = endPoint(current, from);
      // The same route the scene will draw once it is saved (around items for an elbow).
      const preview: BoardItem = { id: 'preview', type: 'connector', from: endJson(start.end), to: endJson(current), route: style().route };
      const points = (router?.(preview, from, to).points ?? [from, to]).map((pt) => view.toScreen(pt));
      if (points.length < 2) return;
      ctx.save();
      ctx.strokeStyle = theme.accent;
      ctx.lineWidth = 2;
      ctx.setLineDash([]);
      ctx.beginPath();
      points.forEach((pt, i) => (i === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
      ctx.stroke();
      const b = points[points.length - 1];
      const prev = points[points.length - 2];
      if (style().end !== 'none' && b !== undefined && prev !== undefined) {
        const angle = Math.atan2(b.y - prev.y, b.x - prev.x);
        const len = 10;
        ctx.beginPath();
        ctx.moveTo(b.x - len * Math.cos(angle - 0.45), b.y - len * Math.sin(angle - 0.45));
        ctx.lineTo(b.x, b.y);
        ctx.lineTo(b.x - len * Math.cos(angle + 0.45), b.y - len * Math.sin(angle + 0.45));
        ctx.stroke();
      }
      ctx.restore();
    },
  };
};
