// The Canvas 2D backend (WB AD-2): draws an item's scene primitives with the context already set to board units.
// Text is `fillText` per line, so a string is only ever drawn as text. Paths are built once into `Path2D` and kept
// with their primitive. Below 30% zoom text becomes bars except titles still 12 px or more on screen (AD-13).

import { centerOf } from '../../model/board/geometry.ts';
import type { ItemScene, PathCommand, ScenePrimitive, Stroke } from './scene-port.ts';

/** Below this zoom, body text is drawn as bars (AD-13). */
export const TEXT_BAR_SCALE = 0.3;
/** A title keeps its letters while its on-screen size is at least this (px). */
export const TITLE_MIN_PX = 12;
/** Below this on-screen size any text is a bar, whatever the zoom. */
export const TEXT_MIN_PX = 3;
/** Below this on-screen size text is not drawn at all (a bar would be under a pixel). */
export const TEXT_HIDE_PX = 1.5;

export type DrawOptions = {
  /** Board-to-device scale (zoom × device pixel ratio), for the level of detail. */
  scale: number;
  /** Drop shadows (off below 30% and while dragging, AD-13). */
  shadows: boolean;
  /** Skip text (the item's text editor is open over it). */
  skipText?: boolean;
};

const paths = new WeakMap<readonly PathCommand[], Path2D>();
const pathOf = (commands: readonly PathCommand[]): Path2D => {
  const cached = paths.get(commands);
  if (cached) return cached;
  const p = new Path2D();
  for (const c of commands) {
    switch (c[0]) {
      case 'M':
        p.moveTo(c[1], c[2]);
        break;
      case 'L':
        p.lineTo(c[1], c[2]);
        break;
      case 'Q':
        p.quadraticCurveTo(c[1], c[2], c[3], c[4]);
        break;
      case 'C':
        p.bezierCurveTo(c[1], c[2], c[3], c[4], c[5], c[6]);
        break;
      case 'Z':
        p.closePath();
        break;
    }
  }
  paths.set(commands, p);
  return p;
};

const applyStroke = (ctx: CanvasRenderingContext2D, stroke: Stroke): void => {
  ctx.strokeStyle = stroke.paint;
  ctx.lineWidth = stroke.width;
  ctx.setLineDash(stroke.dash ? [...stroke.dash] : []);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
};

const roundRect = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, scale: number): void => {
  ctx.beginPath();
  // A corner under half a pixel on screen is drawn square (cheaper, and looks the same).
  if (r * scale >= 0.5) ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
  else ctx.rect(x, y, w, h);
};

const withShadow = (ctx: CanvasRenderingContext2D, on: boolean, scale: number, draw: () => void): void => {
  if (!on) {
    draw();
    return;
  }
  ctx.save();
  // Shadow sizes are in device px whatever the transform, so scale them with the zoom.
  ctx.shadowColor = 'rgba(0, 0, 0, 0.18)';
  ctx.shadowBlur = 6 * scale;
  ctx.shadowOffsetY = 2 * scale;
  draw();
  ctx.restore();
};

const drawText = (ctx: CanvasRenderingContext2D, prim: Extract<ScenePrimitive, { kind: 'text' }>, scale: number): void => {
  const onScreen = prim.size * scale;
  // Too small to show even as bars.
  if (onScreen < TEXT_HIDE_PX) return;
  const bars = onScreen < TEXT_MIN_PX || (scale < TEXT_BAR_SCALE && !(prim.title === true && onScreen >= TITLE_MIN_PX));
  if (bars) {
    ctx.fillStyle = prim.paint;
    const alpha = ctx.globalAlpha;
    ctx.globalAlpha = alpha * 0.35;
    const h = prim.size * 0.6;
    // One path for every bar; rounded ends only where they are big enough to see.
    ctx.beginPath();
    const round = h * scale >= 4;
    for (const line of prim.lines) {
      if (line.w <= 0) continue;
      if (round) ctx.roundRect(line.x, line.y - prim.size * 0.7, line.w, h, h / 2);
      else ctx.rect(line.x, line.y - prim.size * 0.7, line.w, h);
    }
    ctx.fill();
    ctx.globalAlpha = alpha;
    return;
  }
  ctx.fillStyle = prim.paint;
  ctx.font = `${prim.italic ? 'italic ' : ''}${prim.weight} ${prim.size}px ${prim.family}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  for (const line of prim.lines) if (line.text.length > 0) ctx.fillText(line.text, line.x, line.y);
};

export const drawPrimitive = (ctx: CanvasRenderingContext2D, prim: ScenePrimitive, options: DrawOptions): void => {
  switch (prim.kind) {
    case 'rect': {
      withShadow(ctx, options.shadows && prim.shadow === true, options.scale, () => {
        roundRect(ctx, prim.x, prim.y, prim.w, prim.h, prim.radius ?? 0, options.scale);
        if (prim.fill) {
          ctx.fillStyle = prim.fill;
          ctx.fill();
        }
      });
      if (prim.stroke) {
        roundRect(ctx, prim.x, prim.y, prim.w, prim.h, prim.radius ?? 0, options.scale);
        applyStroke(ctx, prim.stroke);
        ctx.stroke();
      }
      return;
    }
    case 'ellipse': {
      ctx.beginPath();
      ctx.ellipse(prim.x + prim.w / 2, prim.y + prim.h / 2, Math.max(0, prim.w / 2), Math.max(0, prim.h / 2), 0, 0, Math.PI * 2);
      if (prim.fill) {
        ctx.fillStyle = prim.fill;
        ctx.fill();
      }
      if (prim.stroke) {
        applyStroke(ctx, prim.stroke);
        ctx.stroke();
      }
      return;
    }
    case 'path': {
      const p = pathOf(prim.commands);
      if (prim.fill) {
        const fill = prim.fill;
        withShadow(ctx, options.shadows && prim.shadow === true, options.scale, () => {
          ctx.fillStyle = fill;
          ctx.fill(p);
        });
      }
      if (prim.stroke) {
        applyStroke(ctx, prim.stroke);
        ctx.stroke(p);
      }
      return;
    }
    case 'text':
      if (!options.skipText) drawText(ctx, prim, options.scale);
      return;
    case 'placeholder': {
      ctx.fillStyle = prim.fill;
      ctx.fillRect(prim.x, prim.y, prim.w, prim.h);
      ctx.strokeStyle = prim.ink;
      ctx.lineWidth = 1 / Math.max(options.scale, 1e-3);
      ctx.setLineDash([]);
      ctx.strokeRect(prim.x, prim.y, prim.w, prim.h);
      const size = Math.min(16, prim.h / 3);
      if (size * options.scale >= TEXT_MIN_PX * 2) {
        ctx.fillStyle = prim.ink;
        ctx.font = `500 ${size}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.save();
        ctx.beginPath();
        ctx.rect(prim.x, prim.y, prim.w, prim.h);
        ctx.clip();
        ctx.fillText(fitLabel(ctx, prim.label, prim.w - size * 1.5), prim.x + prim.w / 2, prim.y + prim.h / 2);
        ctx.restore();
      }
      return;
    }
  }
};

/** `label` cut to fit `width` with an ellipsis (labels are short: at most about 60 characters). */
const fitLabel = (ctx: CanvasRenderingContext2D, label: string, width: number): string => {
  if (ctx.measureText(label).width <= width) return label;
  const chars = [...label];
  for (let n = chars.length - 1; n > 0; n -= 1) {
    const cut = `${chars.slice(0, n).join('').trimEnd()}…`;
    if (ctx.measureText(cut).width <= width) return cut;
  }
  return '';
};

/** Draw one item: turned about its frame's centre when it has a rotation. */
export const drawItem = (ctx: CanvasRenderingContext2D, scene: ItemScene, options: DrawOptions): void => {
  const turned = scene.frame.rotation % 360 !== 0;
  if (turned) {
    ctx.save();
    const c = centerOf(scene.frame);
    ctx.translate(c.x, c.y);
    ctx.rotate((scene.frame.rotation * Math.PI) / 180);
    ctx.translate(-c.x, -c.y);
  }
  for (const prim of scene.prims) drawPrimitive(ctx, prim, options);
  if (turned) ctx.restore();
};
