// The Canvas 2D backend (WB AD-2): draws an item's scene primitives (the shared scene's, the same ones the SVG backend
// writes) with the context already set to board units. Text is `fillText` per laid-out span, in the bundled faces with
// kerning off, so a string is only ever drawn as text and lines break where `fonts/layout.ts` broke them. Paths are
// built once into `Path2D` and kept with their primitive. Below 30% zoom text becomes bars except titles still 12 px
// or more on screen (AD-13). Pictures come from the media layer (`DrawOptions.media`) at a level of detail for their
// size on screen; until one is decoded it is a tinted box with its name, and a file that is gone says so.

import { boardFontStack, faceInfo, type FaceId } from '../../../shared/board/fonts/faces.ts';
import type { LaidLine } from '../../../shared/board/fonts/layout.ts';
import { checkTick, spanDecorations, type PathCommand, type Paint, type SceneText, type Stroke } from '../../../shared/board/scene/build.ts';
import { HALO_SHARE } from '../../../shared/board/scene/look.ts';
import { centerOf, type Box } from '../../model/board/geometry.ts';
import type { PictureDraw, PictureSource } from './board-view-types.ts';
import type { ItemScene, ScenePrim } from './scene-port.ts';

/** Below this zoom, body text is drawn as bars (AD-13). */
export const TEXT_BAR_SCALE = 0.3;
/** A title keeps its letters while its on-screen size is at least this (px). */
export const TITLE_MIN_PX = 12;
/** Below this on-screen size any text is a bar, whatever the zoom. */
export const TEXT_MIN_PX = 3;
/** Below this on-screen size text is not drawn at all (a bar would be under a pixel). */
export const TEXT_HIDE_PX = 1.5;
/** The thinnest edge round words over a screen, screen px (both sides together). */
const HALO_MIN_PX = 2.5;

export type DrawOptions = {
  /** Board-to-device scale (zoom × device pixel ratio), for the level of detail. */
  scale: number;
  /**
   * The items are marks over something else (the design canvas, mostly seen far out): a line is never thinner than this on
   * screen (device px), and words keep their letters down to `TEXT_MIN_PX`. Absent: the whiteboard's own rules.
   */
  minLine?: number;
  /** Drop shadows (off below 30% and while dragging, AD-13). */
  shadows: boolean;
  /** Skip text (the item's text editor is open over it). */
  skipText?: boolean;
  /** What a picture is drawn as until it loads: the look's placeholder fill and ink. */
  picture: { fill: Paint; ink: Paint };
  /** The area being drawn (board units): an item drawn in parts draws only the parts that meet it. */
  area?: Box;
  /** Decoded pictures and posters (absent: placeholders only). */
  media?: PictureSource;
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

const applyStroke = (ctx: CanvasRenderingContext2D, stroke: Stroke, options: DrawOptions): void => {
  ctx.strokeStyle = stroke.paint;
  ctx.lineWidth = options.minLine === undefined ? stroke.width : Math.max(stroke.width, options.minLine / options.scale);
  ctx.setLineDash(stroke.dash ? [...stroke.dash] : []);
  // A marker and a highlighter have flat ends; everything else is round.
  ctx.lineCap = stroke.cap === 'butt' ? 'butt' : 'round';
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

/** The words of a line as an edge (`SceneText.halo`); the stroke is set by the caller. */
const drawEdge = (ctx: CanvasRenderingContext2D, prim: SceneText, line: LaidLine): void => {
  const baseline = prim.y + line.baseline;
  const { marker } = line;
  if (marker !== null && marker.kind !== 'check') {
    ctx.font = fontOf(marker.face, prim.layout.size);
    ctx.strokeText(marker.text, prim.x + marker.x, baseline);
  }
  for (const span of line.spans) {
    if (span.text === '') continue;
    ctx.font = fontOf(span.face, span.size);
    const rtl = span.dir === 'rtl';
    ctx.direction = rtl ? 'rtl' : 'ltr';
    ctx.textAlign = rtl ? 'right' : 'left';
    ctx.strokeText(span.text, prim.x + span.x + (rtl ? span.width : 0), baseline);
  }
  ctx.direction = 'ltr';
  ctx.textAlign = 'left';
};

const drawText = (ctx: CanvasRenderingContext2D, prim: SceneText, { scale, minLine }: DrawOptions): void => {
  const onScreen = prim.layout.size * scale;
  // Too small to show even as bars.
  if (onScreen < TEXT_HIDE_PX) return;
  const bars = onScreen < TEXT_MIN_PX || (minLine === undefined && scale < TEXT_BAR_SCALE && !(prim.title === true && onScreen >= TITLE_MIN_PX));
  if (bars) {
    drawBars(ctx, prim, scale);
    return;
  }
  // Advance widths only, as the layout measured them (no kerning; the faces carry no ligatures but Source Serif's).
  ctx.fontKerning = 'none';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  if (prim.halo !== undefined) {
    // The edge under all the lines first, so one line's edge never covers another's letters. Wide enough to see far out.
    ctx.strokeStyle = prim.halo;
    ctx.lineJoin = 'round';
    ctx.setLineDash([]);
    ctx.lineWidth = Math.max(prim.layout.size * HALO_SHARE, HALO_MIN_PX / scale);
    for (const line of prim.layout.lines) drawEdge(ctx, prim, line);
  }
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

/** `at`: where the line sits, as a share of the box's height (a video's sits low, clear of the play mark the scene draws). */
const drawLabel = (ctx: CanvasRenderingContext2D, prim: { x: number; y: number; w: number; h: number }, label: string, ink: Paint, options: DrawOptions, at = 0.5): void => {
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
  ctx.fillText(fitLabel(ctx, label, prim.w - size * 1.5), prim.x + prim.w / 2, prim.y + Math.min(prim.h * at, prim.h - size));
  ctx.restore();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
};

/** The file's name from its `assets/...` path. */
const fileName = (rel: string): string => rel.slice(rel.lastIndexOf('/') + 1);

const drawPicture = (ctx: CanvasRenderingContext2D, prim: Extract<ScenePrim, { kind: 'image' | 'video-poster' }>, options: DrawOptions): void => {
  const { fill, ink } = options.picture;
  const radius = prim.kind === 'image' ? prim.radius : 0;
  const media = options.media;
  const shown: PictureDraw = media === undefined ? { kind: 'loading' } : prim.kind === 'image' ? media.picture(prim.rel, prim.w * options.scale) : media.poster(prim.rel);
  if (shown.kind === 'image' && shown.width > 0 && shown.height > 0) {
    const crop = prim.kind === 'image' && prim.crop !== null && prim.crop.w > 0 && prim.crop.h > 0 ? prim.crop : { x: 0, y: 0, w: 1, h: 1 };
    ctx.save();
    roundRect(ctx, prim.x, prim.y, prim.w, prim.h, radius, options.scale);
    ctx.clip();
    if (prim.kind === 'image' && (prim.flipX || prim.flipY)) {
      ctx.translate(prim.x + prim.w / 2, prim.y + prim.h / 2);
      ctx.scale(prim.flipX ? -1 : 1, prim.flipY ? -1 : 1);
      ctx.translate(-(prim.x + prim.w / 2), -(prim.y + prim.h / 2));
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(shown.image, crop.x * shown.width, crop.y * shown.height, crop.w * shown.width, crop.h * shown.height, prim.x, prim.y, prim.w, prim.h);
    ctx.restore();
    return;
  }
  drawBox(ctx, prim.x, prim.y, prim.w, prim.h, radius, fill, ink, options.scale);
  const kind = prim.kind === 'image' ? 'Picture' : 'Video';
  const label = shown.kind === 'missing' ? `Missing: ${prim.rel}` : shown.kind === 'broken' ? `${kind} can’t be shown: ${fileName(prim.rel)}` : prim.alt !== '' ? prim.alt : fileName(prim.rel) || kind;
  drawLabel(ctx, prim, label, ink, options, prim.kind === 'video-poster' ? 0.8 : 0.5);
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
        applyStroke(ctx, prim.stroke, options);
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
        applyStroke(ctx, prim.stroke, options);
        ctx.stroke();
      }
      return;
    }
    case 'path': {
      const p = pathOf(prim.commands);
      // A highlighter multiplies with what is under it, so ink shows through (the scene sets it only on a light board).
      if (prim.blend === 'multiply') {
        ctx.save();
        ctx.globalCompositeOperation = 'multiply';
      }
      if (prim.fill) {
        const fill = prim.fill;
        withShadow(ctx, options.shadows && prim.shadow === true, options.scale, () => {
          ctx.fillStyle = fill;
          ctx.fill(p);
        });
      }
      if (prim.stroke) {
        applyStroke(ctx, prim.stroke, options);
        ctx.stroke(p);
      }
      if (prim.blend === 'multiply') ctx.restore();
      return;
    }
    case 'text':
      if (!options.skipText) drawText(ctx, prim, options);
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
      drawText(ctx, prim.text, options);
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
