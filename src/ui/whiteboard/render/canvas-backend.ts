// The Canvas 2D backend (WB AD-2): draws an item's scene primitives (the shared scene's, the same ones the SVG backend
// writes) with the context already set to board units. Text is `fillText` per laid-out span, in the bundled faces with
// kerning off, so a string is only ever drawn as text and lines break where `fonts/layout.ts` broke them. Paths are
// built once into `Path2D` and kept with their primitive. Below 30% zoom text becomes bars except titles still 12 px
// or more on screen (AD-13). Pictures are a tinted box with their name until picture loading lands.

import { boardFontStack, faceInfo, type FaceId } from '../../../shared/board/fonts/faces.ts';
import type { LaidLine } from '../../../shared/board/fonts/layout.ts';
import { checkTick, spanDecorations, type PathCommand, type Paint, type SceneText, type Stroke } from '../../../shared/board/scene/build.ts';
import { centerOf, type Box } from '../../model/board/geometry.ts';
import type { ItemScene, ScenePrim } from './scene-port.ts';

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
  /** What a picture is drawn as until it loads: the look's placeholder fill and ink. */
  picture: { fill: Paint; ink: Paint };
  /** The area being drawn (board units): an item drawn in parts draws only the parts that meet it. */
  area?: Box;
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

// ---- text ----

const fontStrings = new Map<string, string>();
/** The CSS font for a face at a size: our own family, then the bundled sans, then the generic (faces.ts `boardFontStack`). */
const fontOf = (face: FaceId, size: number): string => {
  const key = `${face}|${size}`;
  const known = fontStrings.get(key);
  if (known !== undefined) return known;
  const info = faceInfo(face);
  const made = `${info?.italic === true ? 'italic ' : ''}${info?.weight ?? 400} ${size}px ${boardFontStack(info?.font ?? 'sans')}`;
  if (fontStrings.size > 500) fontStrings.clear();
  fontStrings.set(key, made);
  return made;
};

const drawBars = (ctx: CanvasRenderingContext2D, prim: SceneText, scale: number): void => {
  const size = prim.layout.size;
  ctx.fillStyle = prim.paint;
  const alpha = ctx.globalAlpha;
  ctx.globalAlpha = alpha * 0.35;
  const h = size * 0.6;
  // One path for every bar; rounded ends only where they are big enough to see.
  ctx.beginPath();
  const round = h * scale >= 4;
  for (const line of prim.layout.lines) {
    if (line.width <= 0) continue;
    if (round) ctx.roundRect(prim.x + line.left, prim.y + line.baseline - size * 0.7, line.width, h, h / 2);
    else ctx.rect(prim.x + line.left, prim.y + line.baseline - size * 0.7, line.width, h);
  }
  ctx.fill();
  ctx.globalAlpha = alpha;
};

const drawLine = (ctx: CanvasRenderingContext2D, prim: SceneText, line: LaidLine): void => {
  const layout = prim.layout;
  const baseline = prim.y + line.baseline;
  const marker = line.marker;
  if (marker !== null) {
    if (marker.kind === 'check') {
      const box = { x: prim.x + marker.box.x, y: prim.y + marker.box.y, w: marker.box.w, h: marker.box.h };
      const width = Math.max(0.5, layout.size * 0.08);
      ctx.strokeStyle = prim.paint;
      ctx.lineWidth = width;
      ctx.setLineDash([]);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.roundRect(box.x, box.y, box.w, box.h, box.w * 0.2);
      ctx.stroke();
      if (marker.checked) {
        ctx.lineWidth = width * 1.5;
        ctx.beginPath();
        for (const c of checkTick(box)) {
          if (c[0] === 'M') ctx.moveTo(c[1], c[2]);
          else if (c[0] === 'L') ctx.lineTo(c[1], c[2]);
        }
        ctx.stroke();
      }
    } else {
      ctx.fillStyle = prim.paint;
      ctx.font = fontOf(marker.face, layout.size);
      ctx.fillText(marker.text, prim.x + marker.x, baseline);
    }
  }
  for (const span of line.spans) {
    if (span.text === '') continue;
    const paint = span.link !== null || span.mention ? prim.linkPaint : prim.paint;
    ctx.fillStyle = paint;
    ctx.font = fontOf(span.face, span.size);
    if (span.dir === 'rtl') {
      // Right to left: the text runs leftwards from the span's right end.
      ctx.direction = 'rtl';
      ctx.textAlign = 'right';
      ctx.fillText(span.text, prim.x + span.x + span.width, baseline);
      ctx.direction = 'ltr';
      ctx.textAlign = 'left';
    } else ctx.fillText(span.text, prim.x + span.x, baseline);
    for (const bar of spanDecorations(span, line.baseline)) ctx.fillRect(prim.x + bar.x, prim.y + bar.y, bar.w, bar.h);
  }
};

const drawText = (ctx: CanvasRenderingContext2D, prim: SceneText, scale: number): void => {
  const onScreen = prim.layout.size * scale;
  // Too small to show even as bars.
  if (onScreen < TEXT_HIDE_PX) return;
  const bars = onScreen < TEXT_MIN_PX || (scale < TEXT_BAR_SCALE && !(prim.title === true && onScreen >= TITLE_MIN_PX));
  if (bars) {
    drawBars(ctx, prim, scale);
    return;
  }
  // Advance widths only, as the layout measured them (no kerning; the faces carry no ligatures but Source Serif's).
  ctx.fontKerning = 'none';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  for (const line of prim.layout.lines) drawLine(ctx, prim, line);
};

// ---- pictures and placeholders ----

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

const drawBox = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, radius: number, fill: Paint, ink: Paint, scale: number): void => {
  roundRect(ctx, x, y, w, h, radius, scale);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 4]);
  ctx.stroke();
  ctx.setLineDash([]);
};

const drawPicture = (ctx: CanvasRenderingContext2D, prim: Extract<ScenePrim, { kind: 'image' | 'video-poster' }>, options: DrawOptions): void => {
  const { fill, ink } = options.picture;
  drawBox(ctx, prim.x, prim.y, prim.w, prim.h, prim.kind === 'image' ? prim.radius : 0, fill, ink, options.scale);
  const size = Math.min(16, prim.h / 3);
  if (options.skipText || size * options.scale < TEXT_MIN_PX * 2) return;
  ctx.fillStyle = ink;
  ctx.font = `500 ${size}px ${boardFontStack('sans')}`;
  ctx.fontKerning = 'none';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.save();
  ctx.beginPath();
  ctx.rect(prim.x, prim.y, prim.w, prim.h);
  ctx.clip();
  const label = prim.alt !== '' ? prim.alt : prim.kind === 'image' ? 'Picture' : 'Video';
  ctx.fillText(fitLabel(ctx, label, prim.w - size * 1.5), prim.x + prim.w / 2, prim.y + prim.h / 2);
  ctx.restore();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
};

export const drawPrimitive = (ctx: CanvasRenderingContext2D, prim: ScenePrim, options: DrawOptions): void => {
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
    case 'image':
    case 'video-poster':
      drawPicture(ctx, prim, options);
      return;
    case 'placeholder': {
      drawBox(ctx, prim.x, prim.y, prim.w, prim.h, 0, prim.fill, prim.ink, options.scale);
      if (options.skipText) return;
      ctx.save();
      ctx.beginPath();
      ctx.rect(prim.x, prim.y, prim.w, prim.h);
      ctx.clip();
      drawText(ctx, prim.text, options.scale);
      ctx.restore();
      return;
    }
    case 'group-clip': {
      ctx.save();
      ctx.beginPath();
      ctx.rect(prim.x, prim.y, prim.w, prim.h);
      ctx.clip();
      for (const child of prim.prims) drawPrimitive(ctx, child, options);
      ctx.restore();
      return;
    }
  }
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
  const area = options.area;
  if (scene.parts !== undefined && area !== undefined && !turned) {
    for (const part of scene.parts) {
      const b = part.box;
      if (b.x > area.x + area.w || b.y > area.y + area.h || b.x + b.w < area.x || b.y + b.h < area.y) continue;
      for (const prim of part.prims) drawPrimitive(ctx, prim, options);
    }
  } else for (const prim of scene.prims) drawPrimitive(ctx, prim, options);
  if (turned) ctx.restore();
};
