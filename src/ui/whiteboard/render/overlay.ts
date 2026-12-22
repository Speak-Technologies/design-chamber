// The active layer's chrome (WB AD-14): hover outline, selection outlines and frame, handles (with hover), the
// marquee, snap guides and the lock mark. Drawn in screen px from board points through the camera, so lines stay
// one crisp width at every zoom. Colours come from the host theme (chrome-theme.ts).

import { toScreen, type Camera } from '../../model/board/camera.ts';
import { frameCorners, type Box, type Frame, type Point } from '../../model/board/geometry.ts';
import type { SnapGuide } from '../../model/board/snap.ts';
import { HANDLE_DRAW_PX, handlePoints, type HandleId } from '../../model/board/transform.ts';
import type { ViewItem } from '../../model/board/view-items.ts';
import type { ChromeTheme } from './chrome-theme.ts';

export type OverlayState = {
  hover: ViewItem | null;
  /** Selected items as they are drawn now (moved during a drag). */
  selected: readonly ViewItem[];
  /** The selection frame with handles, or null (nothing framed, or handles hidden while moving). */
  frame: Frame | null;
  /** A picked pencil line gets a box round it: seen from far out, an outline along a thin line can't be told from the line. */
  boxLines?: boolean;
  showHandles: boolean;
  hoverHandle: HandleId | null;
  activeHandle: HandleId | null;
  coarse: boolean;
  marquee: Box | null;
  guides: readonly SnapGuide[];
};

const polygon = (ctx: CanvasRenderingContext2D, pts: readonly Point[]): void => {
  ctx.beginPath();
  pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
};

const outlineItem = (ctx: CanvasRenderingContext2D, camera: Camera, item: ViewItem): void => {
  if (item.hit.kind === 'line') {
    const pts = item.hit.points.map((p) => toScreen(camera, p));
    ctx.save();
    // A label sits on its line: the outline stops at its box instead of striking the words through.
    if (item.labelBox !== undefined) {
      const at = toScreen(camera, item.labelBox);
      ctx.beginPath();
      ctx.rect(-1e5, -1e5, 2e5, 2e5);
      ctx.rect(at.x, at.y, item.labelBox.w * camera.scale, item.labelBox.h * camera.scale);
      ctx.clip('evenodd');
    }
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();
    ctx.restore();
    return;
  }
  polygon(ctx, frameCorners(item.frame).map((p) => toScreen(camera, p)));
  ctx.stroke();
  if (item.hit.kind === 'section') {
    const t = item.hit.title;
    const a = toScreen(camera, { x: t.x, y: t.y });
    ctx.strokeRect(a.x, a.y, t.w * camera.scale, t.h * camera.scale);
  }
};

/** The room between a pencil line and the box round it, screen px. */
const LINE_BOX_PX = 6;

const boxLine = (ctx: CanvasRenderingContext2D, camera: Camera, { frame }: ViewItem): void => {
  const pad = LINE_BOX_PX / camera.scale;
  polygon(ctx, frameCorners({ ...frame, x: frame.x - pad, y: frame.y - pad, w: frame.w + pad * 2, h: frame.h + pad * 2 }).map((p) => toScreen(camera, p)));
  ctx.stroke();
};

/** A small padlock beside the item's top-right corner, so a locked item reads as locked when selected. */
const lockMark = (ctx: CanvasRenderingContext2D, at: Point, theme: ChromeTheme): void => {
  const x = at.x + 6;
  const y = at.y - 18;
  ctx.save();
  ctx.fillStyle = theme.surface;
  ctx.strokeStyle = theme.accent;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(x - 3, y - 3, 18, 18, 4);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.roundRect(x + 2, y + 6, 8, 6, 1);
  ctx.fillStyle = theme.accent;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x + 6, y + 6, 2.6, Math.PI, 0);
  ctx.stroke();
  ctx.restore();
};

const drawGuides = (ctx: CanvasRenderingContext2D, camera: Camera, guides: readonly SnapGuide[], theme: ChromeTheme): void => {
  ctx.save();
  ctx.strokeStyle = theme.guide;
  ctx.fillStyle = theme.guide;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  for (const g of guides) {
    if (g.kind === 'align') {
      const a = g.axis === 'x' ? toScreen(camera, { x: g.at, y: g.from }) : toScreen(camera, { x: g.from, y: g.at });
      const b = g.axis === 'x' ? toScreen(camera, { x: g.at, y: g.to }) : toScreen(camera, { x: g.to, y: g.at });
      ctx.beginPath();
      ctx.moveTo(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5);
      ctx.lineTo(Math.round(b.x) + 0.5, Math.round(b.y) + 0.5);
      ctx.stroke();
      for (const p of [a, b]) ctx.fillRect(Math.round(p.x) - 1.5, Math.round(p.y) - 1.5, 4, 4);
    } else {
      for (const gap of g.gaps) {
        const a = g.axis === 'x' ? toScreen(camera, { x: gap.from, y: gap.cross }) : toScreen(camera, { x: gap.cross, y: gap.from });
        const b = g.axis === 'x' ? toScreen(camera, { x: gap.to, y: gap.cross }) : toScreen(camera, { x: gap.cross, y: gap.to });
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        // End ticks across the gap.
        const tick = 4;
        if (g.axis === 'x') {
          ctx.moveTo(a.x, a.y - tick);
          ctx.lineTo(a.x, a.y + tick);
          ctx.moveTo(b.x, b.y - tick);
          ctx.lineTo(b.x, b.y + tick);
        } else {
          ctx.moveTo(a.x - tick, a.y);
          ctx.lineTo(a.x + tick, a.y);
          ctx.moveTo(b.x - tick, b.y);
          ctx.lineTo(b.x + tick, b.y);
        }
        ctx.stroke();
      }
    }
  }
  ctx.restore();
};

export const drawOverlay = (ctx: CanvasRenderingContext2D, camera: Camera, state: OverlayState, theme: ChromeTheme): void => {
  ctx.lineJoin = 'round';
  // Hover: a thin outline in the accent, lighter than a selection, so the item under the pointer is easy to find.
  if (state.hover && !state.selected.some((s) => s.id === state.hover?.id)) {
    ctx.save();
    ctx.strokeStyle = theme.forced ? theme.hover : theme.accent;
    if (!theme.forced) ctx.globalAlpha = 0.65;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([]);
    outlineItem(ctx, camera, state.hover);
    ctx.restore();
  }
  // Selection: each item outlined (a halo in the host's focus ring colour under a solid accent line).
  if (state.selected.length > 0) {
    ctx.save();
    ctx.setLineDash([]);
    if (!theme.forced) {
      ctx.strokeStyle = theme.focus;
      ctx.lineWidth = 4;
      for (const item of state.selected) outlineItem(ctx, camera, item);
    }
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = state.selected.length > 1 ? 1 : 1.5;
    for (const item of state.selected) outlineItem(ctx, camera, item);
    if (state.boxLines === true) for (const item of state.selected) if (item.type === 'stroke') boxLine(ctx, camera, item);
    for (const item of state.selected) {
      if (!item.locked) continue;
      const corners = frameCorners(item.frame).map((p) => toScreen(camera, p));
      const right = corners.reduce((best, p) => (p.x - p.y > best.x - best.y ? p : best), corners[0] ?? { x: 0, y: 0 });
      lockMark(ctx, right, theme);
    }
    ctx.restore();
  }
  // The frame around several items, and the handles.
  if (state.frame) {
    const corners = frameCorners(state.frame).map((p) => toScreen(camera, p));
    ctx.save();
    ctx.setLineDash([]);
    if (state.selected.length > 1) {
      ctx.strokeStyle = theme.accent;
      ctx.lineWidth = 1.5;
      polygon(ctx, corners);
      ctx.stroke();
    }
    if (state.showHandles) {
      const handles = handlePoints(state.frame, camera.scale, state.coarse);
      const rotate = handles.find((h) => h.id === 'rotate');
      const top = corners[0] && corners[1] ? { x: (corners[0].x + corners[1].x) / 2, y: (corners[0].y + corners[1].y) / 2 } : null;
      if (rotate && top) {
        const r = toScreen(camera, rotate.at);
        ctx.strokeStyle = theme.accent;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(top.x, top.y);
        ctx.lineTo(r.x, r.y);
        ctx.stroke();
      }
      const size = state.coarse ? HANDLE_DRAW_PX + 5 : HANDLE_DRAW_PX;
      for (const h of handles) {
        const p = toScreen(camera, h.at);
        const hot = h.id === state.hoverHandle || h.id === state.activeHandle;
        const s = hot ? size + 2 : size;
        ctx.fillStyle = hot ? theme.accent : theme.surface;
        ctx.strokeStyle = theme.accent;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        if (h.id === 'rotate') ctx.arc(p.x, p.y, s / 2 + 0.5, 0, Math.PI * 2);
        else {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate((state.frame.rotation * Math.PI) / 180);
          ctx.roundRect(-s / 2, -s / 2, s, s, 2);
          ctx.restore();
        }
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  }
  if (state.marquee) {
    const a = toScreen(camera, { x: state.marquee.x, y: state.marquee.y });
    const w = state.marquee.w * camera.scale;
    const h = state.marquee.h * camera.scale;
    ctx.save();
    ctx.fillStyle = theme.selection;
    ctx.fillRect(a.x, a.y, w, h);
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.strokeRect(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5, Math.round(w), Math.round(h));
    ctx.restore();
  }
  if (state.guides.length > 0) drawGuides(ctx, camera, state.guides, theme);
};
