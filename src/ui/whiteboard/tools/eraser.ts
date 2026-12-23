// The Eraser tool (E): drag over drawn strokes to take them whole; hold Alt (Option) to cut a stroke where the eraser
// passes instead (requirement spec "Draw"). It only ever names strokes, never a sticky, shape, connector or picture,
// and leaves a locked stroke alone. A ring shows the eraser's reach at the pointer and every stroke it would take is
// outlined before you let go; letting go makes ONE transaction, so one Undo brings back everything the drag erased.
// The ring is wider for a finger than for a mouse or a pen, in screen px, so it reaches the same at any zoom.

import { createEraseSession, eraserRadius, strokesAt, type EraseSession } from '../../model/board/erase-model.ts';
import { readStroke } from '../../../shared/board/ink/stroke.ts';
import type { BoardItem } from '../../../shared/board/schema.ts';
import { visibleItems } from '../../../shared/board/visible.ts';
import type { Point } from '../../model/board/geometry.ts';
import type { BoardPointer, BoardTool, BoardView } from '../render/board-view-types.ts';
import type { ToolHost } from './tool-host.ts';

type Going = { pointer: number; session: EraseSession; kind: BoardPointer['kind']; at: Point };

export const createEraserTool = (host: ToolHost): BoardTool => {
  const view = host.view;
  let going: Going | null = null;
  let hover: { at: Point; kind: BoardPointer['kind']; ids: string[] } | null = null;

  const radiusFor = (kind: BoardPointer['kind'], v: BoardView): number => eraserRadius(v.camera().scale, kind);

  /** What is on the board: a hidden drawing is not there to be rubbed out. */
  const items = (): readonly BoardItem[] => {
    const page = view.page();
    return page === null ? [] : visibleItems(page).filter((item) => view.isHeld?.(item.id) !== true);
  };

  /** An outline round a stroke (screen px, in the host's accent), thicker than the line so it reads on any colour. */
  const outline = (ctx: CanvasRenderingContext2D, v: BoardView, id: string, alpha: number, dashed: boolean): void => {
    const item = v.item(id);
    const g = item === undefined ? null : readStroke(item);
    if (g === null) return;
    const theme = host.theme();
    ctx.save();
    ctx.strokeStyle = theme.accent;
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(6, g.width * v.camera().scale + 6);
    ctx.setLineDash(dashed ? [2, 6] : []);
    ctx.beginPath();
    g.points.forEach((pt, i) => {
      const s = v.toScreen(pt);
      if (i === 0) ctx.moveTo(s.x, s.y);
      else ctx.lineTo(s.x, s.y);
    });
    if (g.points.length === 1) {
      const s = v.toScreen(g.points[0] as Point);
      ctx.lineTo(s.x + 0.01, s.y);
    }
    ctx.stroke();
    ctx.restore();
  };

  const reset = (): void => {
    going = null;
    view.requestOverlay();
  };

  const step = (p: BoardPointer, v: BoardView): void => {
    if (going === null) return;
    const radius = radiusFor(going.kind, v);
    const path = [...p.coalesced, p.world];
    for (const pt of path) going.session.move(pt, radius, p.alt);
    going.at = p.world;
    v.requestOverlay();
  };

  return {
    id: 'eraser',
    cursor: 'crosshair',
    down: (p, v) => {
      if (host.readOnly() || (p.button !== 0 && p.button !== 5)) return false;
      if (host.editor.isOpen()) host.editor.close('commit');
      going = { pointer: p.id, session: createEraseSession(items()), kind: p.kind, at: p.world };
      hover = null;
      step({ ...p, coalesced: [] }, v);
      return true;
    },
    move: (p, v) => step(p, v),
    up: (p, v) => {
      const g = going;
      going = null;
      if (g === null) return;
      g.session.move(p.world, radiusFor(g.kind, v), p.alt);
      const page = v.page();
      if (page !== null && !g.session.empty()) {
        const ops = g.session.ops(page.id, host.taken);
        if (ops.length > 0) {
          host.commit(ops, g.session.label());
          const count = g.session.marked().length + g.session.cut().size;
          host.announce?.(count === 1 ? 'Erased 1 drawing.' : `Erased ${count} drawings.`);
        }
      }
      v.requestOverlay();
    },
    cancel: () => reset(),
    hover: (p, v) => {
      if (going !== null) return;
      if (p === null) {
        if (hover !== null) {
          hover = null;
          v.requestOverlay();
        }
        return;
      }
      // Marks only what a click here would take, and never on a read-only board.
      const ids = host.readOnly() ? [] : strokesAt(items(), p.world, radiusFor(p.kind, v));
      hover = { at: p.world, kind: p.kind, ids };
      v.requestOverlay();
    },
    key: (e) => {
      if (e.key !== 'Escape' || e.isComposing) return false;
      if (going !== null) {
        reset();
        return true;
      }
      host.done();
      return true;
    },
    drawOverlay: (ctx, v) => {
      const theme = host.theme();
      const state = going !== null ? { at: going.at, kind: going.kind } : hover;
      if (going !== null) {
        for (const id of going.session.marked()) outline(ctx, v, id, 0.55, true);
        for (const id of going.session.cut().keys()) outline(ctx, v, id, 0.4, true);
      } else if (hover !== null) for (const id of hover.ids) outline(ctx, v, id, 0.4, false);
      if (state === null) return;
      const at = v.toScreen(state.at);
      const r = radiusFor(state.kind, v) * v.camera().scale;
      ctx.save();
      ctx.fillStyle = theme.selection;
      ctx.strokeStyle = theme.accent;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(at.x, at.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    },
  };
};
