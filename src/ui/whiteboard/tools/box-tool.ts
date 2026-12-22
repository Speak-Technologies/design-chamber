// The tools that make an item from a box (WP-W1-E2): Sticky note, Text, the shapes and Section. A click makes the item
// at its default size centred on the point (a text starts where it was clicked); a drag draws its box, which snaps to
// other items and the grid like a resize (Shift keeps it square, Alt draws from the centre, Ctrl/Cmd stops snapping).
// The new item is one transaction, then the tool hands back to Select: a sticky opens for typing, a section for its
// title, a text is typed first and made only when it has words.

import { SNAP_PX } from '../../model/board/snap.ts';
import { clickBox, DRAG_START_PX, dragBox, newItemOps, type CreateKind, type NewItem } from '../../model/board/tools/create.ts';
import type { Box, Point } from '../../model/board/geometry.ts';
import { roundUnit } from '../../model/board/geometry.ts';
import type { SnapGuide } from '../../model/board/snap.ts';
import type { RichText } from '../../../shared/board/schema.ts';
import type { ShapeChoice } from '../chrome/port.ts';
import type { BoardPointer, BoardTool, BoardView } from '../render/board-view-types.ts';
import { shapeGeometry } from '../../../shared/board/scene/shapes.ts';
import { keepsSquare, kindOf } from '../../model/board/shapes-menu-model.ts';
import { drawGuides, snapCandidates, tracePath, type ToolHost } from './tool-host.ts';

const LABELS: Readonly<Record<CreateKind, string>> = { sticky: 'Add sticky note', text: 'Add text', shape: 'Add shape', section: 'Add section' };

/** The board's id for each tool (the toolbar's `ToolId`). */
export const boxToolId = (kind: CreateKind): string => kind;

export const createBoxTool = (kind: CreateKind, host: ToolHost, shape: () => ShapeChoice): BoardTool => {
  let start: { world: Point; screen: Point } | null = null;
  let dragging = false;
  let preview: Box | null = null;
  let guides: SnapGuide[] = [];
  let candidates: Box[] = [];

  const reset = (view: BoardView): void => {
    start = null;
    dragging = false;
    preview = null;
    guides = [];
    view.requestOverlay();
  };

  const boxFrom = (p: BoardPointer): { box: Box; guides: SnapGuide[] } | null => {
    if (start === null) return null;
    const scale = host.view.camera().scale;
    return dragBox({ kind, start: start.world, now: p.world, keepRatio: p.shift || (kind === 'shape' && keepsSquare(shape())), fromCenter: p.alt, threshold: p.mod ? 0 : SNAP_PX / scale, grid: host.grid(), candidates });
  };

  const make = (box: Box, dragged: boolean, at: Point): void => {
    const view = host.view;
    const page = view.page();
    if (page === null) return;
    if (kind === 'text') {
      // A text exists once it has words: the editor opens at the point, and typing makes the item.
      const style = host.style().text;
      host.done();
      const words = (text: RichText, measured: Box): NewItem | null => {
        const current = view.page();
        return current === null ? null : newItemOps({ kind: 'text', page: current, box: measured, dragged, style: host.style(), items: host.items(), taken: host.taken, text });
      };
      host.editor.open({
        kind: 'new-text',
        at: dragged ? { x: box.x, y: box.y } : { x: roundUnit(at.x), y: roundUnit(at.y) },
        width: dragged ? box.w : null,
        style: { size: style.size, font: style.font, color: style.color },
        ops: (text, measured) => words(text, measured)?.ops ?? [],
        create: (text, measured) => {
          const made = words(text, measured);
          if (made === null) return;
          host.commit(made.ops, LABELS.text);
          host.made(made.id, 'select');
        },
      });
      return;
    }
    const made = newItemOps({ kind, page, box, dragged, ...(kind === 'shape' ? { shape: shape() } : {}), style: host.style(), items: host.items(), taken: host.taken });
    host.commit(made.ops, LABELS[kind]);
    host.done();
    host.made(made.id, kind === 'sticky' ? 'edit' : kind === 'section' ? 'edit-all' : 'select');
  };

  return {
    id: kind,
    cursor: kind === 'text' ? 'text' : 'crosshair',
    down: (p) => {
      if (host.readOnly() || p.button !== 0) return false;
      if (host.editor.isOpen()) host.editor.close('commit');
      start = { world: p.world, screen: p.screen };
      dragging = false;
      candidates = snapCandidates(host.items());
      return true;
    },
    move: (p, view) => {
      if (start === null) return;
      if (!dragging && Math.hypot(p.screen.x - start.screen.x, p.screen.y - start.screen.y) < DRAG_START_PX) return;
      dragging = true;
      const next = boxFrom(p);
      if (next === null) return;
      preview = next.box;
      guides = next.guides;
      view.requestOverlay();
    },
    up: (p, view) => {
      if (start === null) return;
      const box = dragging ? (boxFrom(p)?.box ?? null) : clickBox(kind, start.world, kind === 'shape' ? shape() : undefined);
      const at = start.world;
      const dragged = dragging;
      reset(view);
      if (box !== null) make(box, dragged, at);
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
      if (preview === null) return;
      const theme = host.theme();
      const a = view.toScreen({ x: preview.x, y: preview.y });
      const w = preview.w * view.camera().scale;
      const hgt = preview.h * view.camera().scale;
      ctx.save();
      ctx.strokeStyle = theme.accent;
      ctx.fillStyle = theme.selection;
      ctx.lineWidth = 1.5;
      ctx.setLineDash(kind === 'text' || kind === 'section' ? [6, 4] : []);
      const outline = kind === 'shape' ? shapeGeometry(kindOf(shape()), preview) : null;
      if (outline !== null) tracePath(ctx, view, outline.path);
      else {
        ctx.beginPath();
        ctx.roundRect(a.x, a.y, w, hgt, kind === 'section' ? 8 * view.camera().scale : 2);
      }
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      if (guides.length > 0) drawGuides(ctx, view, guides, theme);
    },
  };
};
