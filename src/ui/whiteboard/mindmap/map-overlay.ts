// What a mind map draws on the board's active layer (WB AD-16): the selected topic's ring, the topic under the pointer,
// the collapse toggle of a topic with children, a dragged topic's ghost and where it would land (the target topic
// lit, a line between siblings, a dashed ghost away from the map), and a map sliding into its new layout. Lines and
// rings are in screen px, so they stay crisp at every zoom; their colours are the host's (chrome-theme.ts), the map's
// own colours are content (the scene's look).

import type { SceneLook } from '../../../shared/board/scene/build.ts';
import type { Camera } from '../../model/board/camera.ts';
import type { Box, Point } from '../../model/board/geometry.ts';
import type { DropTarget } from '../../model/board/mindmap/drop.ts';
import type { MapGeometry, TopicGeo } from '../../model/board/mindmap/geometry.ts';
import { drawItem } from '../render/canvas-backend.ts';
import type { ChromeTheme } from '../render/chrome-theme.ts';
import type { ItemScene } from '../render/scene-port.ts';

/** The collapse toggle: its radius on screen and its gap from the topic's edge (board units). */
export const TOGGLE_PX = 8;
export const TOGGLE_GAP = 12;

type ToScreen = (p: Point) => Point;

const screenBox = (toScreen: ToScreen, b: Box): Box => {
  const a = toScreen({ x: b.x, y: b.y });
  const c = toScreen({ x: b.x + b.w, y: b.y + b.h });
  return { x: a.x, y: a.y, w: c.x - a.x, h: c.y - a.y };
};

const roundedRect = (ctx: CanvasRenderingContext2D, b: Box, r: number): void => {
  ctx.beginPath();
  ctx.roundRect(b.x, b.y, Math.max(0, b.w), Math.max(0, b.h), Math.max(0, Math.min(r, b.w / 2, b.h / 2)));
};

const radiusOf = (topic: TopicGeo, scale: number): number => (topic.shape === 'pill' ? (topic.box.h * scale) / 2 : 10 * Math.min(1, scale));

/** A ring around a topic, `out` px outside it. */
export const ringTopic = (ctx: CanvasRenderingContext2D, toScreen: ToScreen, scale: number, topic: TopicGeo, theme: ChromeTheme, strong: boolean): void => {
  const b = screenBox(toScreen, topic.box);
  const out = strong ? 4 : 3;
  const box = { x: b.x - out, y: b.y - out, w: b.w + out * 2, h: b.h + out * 2 };
  ctx.save();
  ctx.setLineDash([]);
  if (strong && !theme.forced) {
    ctx.strokeStyle = theme.focus;
    ctx.lineWidth = 4;
    roundedRect(ctx, box, radiusOf(topic, scale) + out);
    ctx.stroke();
  }
  ctx.strokeStyle = strong || theme.forced ? theme.accent : theme.hover;
  if (!strong && !theme.forced) ctx.globalAlpha = 0.7;
  ctx.lineWidth = strong ? 2 : 1.5;
  roundedRect(ctx, box, radiusOf(topic, scale) + out);
  ctx.stroke();
  ctx.restore();
};

/** The collapse toggle: a small circle with a minus, just past the edge the topic's children leave from. */
export const drawToggle = (ctx: CanvasRenderingContext2D, at: Point, theme: ChromeTheme, hot: boolean): void => {
  ctx.save();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.arc(at.x, at.y, TOGGLE_PX, 0, Math.PI * 2);
  ctx.fillStyle = hot ? theme.accent : theme.surface;
  ctx.fill();
  ctx.strokeStyle = theme.accent;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(at.x - 4, at.y);
  ctx.lineTo(at.x + 4, at.y);
  ctx.strokeStyle = hot ? theme.surface : theme.accent;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
};

export type DragDraw = { topic: TopicGeo; ghost: Box; target: DropTarget; geo: MapGeometry };

/** A dragged topic: its ghost at the pointer and where it would land. */
export const drawDrag = (ctx: CanvasRenderingContext2D, toScreen: ToScreen, scale: number, drag: DragDraw, theme: ChromeTheme): void => {
  const target = drag.target;
  ctx.save();
  ctx.setLineDash([]);
  if (target.kind === 'child') {
    const over = drag.geo.byId.get(target.target);
    if (over !== undefined) {
      const b = screenBox(toScreen, over.box);
      const box = { x: b.x - 5, y: b.y - 5, w: b.w + 10, h: b.h + 10 };
      ctx.fillStyle = theme.selection;
      roundedRect(ctx, box, radiusOf(over, scale) + 5);
      ctx.fill();
      ctx.strokeStyle = theme.accent;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
  } else if (target.kind === 'between') {
    const a = toScreen(target.line.a);
    const b = toScreen(target.line.b);
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  // The ghost: the topic's outline where it would go, dashed when it leaves the map.
  const g = screenBox(toScreen, drag.ghost);
  ctx.globalAlpha = 0.9;
  ctx.fillStyle = theme.selection;
  roundedRect(ctx, g, radiusOf(drag.topic, scale));
  ctx.fill();
  ctx.strokeStyle = theme.accent;
  ctx.lineWidth = 1.5;
  if (target.kind === 'detach') ctx.setLineDash([6, 4]);
  ctx.stroke();
  ctx.restore();
};

/** A map drawn in board units over the tiles (its slide into a new layout). */
export const drawMapScene = (ctx: CanvasRenderingContext2D, camera: Camera, scene: ItemScene, look: SceneLook): void => {
  ctx.save();
  ctx.transform(camera.scale, 0, 0, camera.scale, camera.x, camera.y);
  const scale = ctx.getTransform().a;
  drawItem(ctx, scene, { scale, shadows: false, picture: look.placeholder });
  ctx.restore();
};
