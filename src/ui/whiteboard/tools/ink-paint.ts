// How a stroke in progress is painted on the active layer (WB AD-13, W3): the pen's points as a smooth line at the
// brush's width in screen px, with a width per segment when the pen reports pressure. It is the live line only: once
// the stroke is saved the scene draws it (the same width, opacity and ends, `ink/stroke.ts`), so the two read alike.
// A highlighter is painted see-through here (the active layer has nothing under it to multiply with); the saved one
// multiplies in the scene. The tool's cursor and marks use the host's chrome colours, not this.

import type { BrushSpec } from '../../../shared/board/ink/brushes.ts';
import { liveCurve, liveWidthPx, livePressure } from '../../model/board/draw-model.ts';
import type { Point } from '../../model/board/geometry.ts';
import type { BoardView } from '../render/board-view-types.ts';

export type InkPoint = { x: number; y: number; p: number };

export type LiveLine = {
  points: readonly InkPoint[];
  brush: BrushSpec;
  /** The nominal width, board units. */
  width: number;
  /** A CSS colour (from the board's look, so it follows light and dark). */
  colour: string;
  /** 0 to 1: a fade (the settled line while the real one arrives). */
  alpha?: number;
};

/** Paint the line. `ctx` is on the active layer in surface px. */
export const paintLiveLine = (ctx: CanvasRenderingContext2D, view: BoardView, line: LiveLine): void => {
  const first = line.points[0];
  if (first === undefined) return;
  const scale = view.camera().scale;
  ctx.save();
  ctx.globalAlpha = Math.min(1, Math.max(0, (line.alpha ?? 1) * line.brush.opacity));
  ctx.strokeStyle = line.colour;
  ctx.fillStyle = line.colour;
  ctx.lineCap = line.brush.cap;
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);
  const screen = line.points.map((p) => view.toScreen(p));
  if (line.points.length === 1) {
    const r = liveWidthPx(line.brush, line.width, first.p, scale) / 2;
    const at = screen[0] as Point;
    ctx.beginPath();
    ctx.arc(at.x, at.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }
  if (livePressure(line.brush, line.points)) {
    // A width per segment, joined with round caps, so the line swells and thins with the pen's pressure.
    ctx.lineCap = 'round';
    for (let i = 1; i < screen.length; i += 1) {
      const a = screen[i - 1] as Point;
      const b = screen[i] as Point;
      const pressure = ((line.points[i - 1] as InkPoint).p + (line.points[i] as InkPoint).p) / 2;
      ctx.lineWidth = liveWidthPx(line.brush, line.width, pressure, scale);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }
  ctx.lineWidth = liveWidthPx(line.brush, line.width, 0.5, scale);
  ctx.beginPath();
  liveCurve(screen).forEach((step, i) => {
    if (i === 0) ctx.moveTo(step.to.x, step.to.y);
    else if (step.control === null) ctx.lineTo(step.to.x, step.to.y);
    else ctx.quadraticCurveTo(step.control.x, step.control.y, step.to.x, step.to.y);
  });
  ctx.stroke();
  ctx.restore();
};
