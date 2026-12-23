// What a mind map draws on the board's active layer (WB AD-16): the selected topic's ring, the topic under the pointer,
// the collapse toggle of a topic with children, a dragged branch at the pointer and where it would land (the new parent
// ringed, an empty slot or a line between siblings, a dashed outline away from the map), and a map sliding into its new
// layout. Lines and
// rings are in screen px, so they stay crisp at every zoom; their colours are the host's (chrome-theme.ts), the map's
// own colours are content (the scene's look).

import type { SceneLook } from '../../../shared/board/scene/build.ts';
import type { Camera } from '../../model/board/camera.ts';
import type { Box, Point } from '../../model/board/geometry.ts';
import type { DropTarget, Landing } from '../../model/board/mindmap/drop.ts';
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

export type DragDraw = {
  topic: TopicGeo;
  geo: MapGeometry;
  target: DropTarget;
  /** Where the dragged topic's box is now, at the pointer (board units). */
  ghost: Box;
  /** The dragged topic with its branch, drawn at the pointer. */
  carried: ItemScene;
  /** The dragged topic and everything under it, where they still are. */
  sources: TopicGeo[];
  landing: Landing | null;
};

/** A dashed link from the parent-to-be to where the topic will appear (screen px). */
const link = (ctx: CanvasRenderingContext2D, from: Box, to: Box): void => {
  const right = to.x + to.w / 2 >= from.x + from.w / 2;
  const below = to.y > from.y + from.h && to.x < from.x + from.w && to.x + to.w > from.x;
  const a = below ? { x: from.x + from.w / 2, y: from.y + from.h } : { x: right ? from.x + from.w : from.x, y: from.y + from.h / 2 };
  const b = below ? { x: to.x + to.w / 2, y: to.y } : { x: right ? to.x : to.x + to.w, y: to.y + to.h / 2 };
  const dx = below ? 0 : (b.x - a.x) / 2;
  const dy = below ? (b.y - a.y) / 2 : 0;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.bezierCurveTo(a.x + dx, a.y + dy, b.x - dx, b.y - dy, b.x, b.y);
  ctx.stroke();
};

/**
 * A dragged topic: where it was fades, the parent-to-be is ringed with a dashed link to the empty slot or the line
 * between two siblings, and the branch itself follows the pointer.
 */
export const drawDrag = (ctx: CanvasRenderingContext2D, camera: Camera, toScreen: ToScreen, drag: DragDraw, theme: ChromeTheme, look: SceneLook): void => {
  const scale = camera.scale;
  const target = drag.target;
  const parent = drag.landing?.parent ? drag.geo.byId.get(drag.landing.parent) : undefined;
  ctx.save();
  ctx.setLineDash([]);
  // Where it was: washed out, so it reads as lifted.
  ctx.save();
  ctx.globalAlpha = 0.65;
  ctx.fillStyle = look.background;
  for (const source of drag.sources) {
    const b = screenBox(toScreen, source.box);
    roundedRect(ctx, { x: b.x - 2, y: b.y - 2, w: b.w + 4, h: b.h + 4 }, radiusOf(source, scale) + 2);
    ctx.fill();
  }
  ctx.restore();
  const around = (topic: TopicGeo): Box => {
    const b = screenBox(toScreen, topic.box);
    return { x: b.x - 5, y: b.y - 5, w: b.w + 10, h: b.h + 10 };
  };
  if (parent !== undefined) {
    const box = around(parent);
    if (target.kind === 'child') {
      ctx.fillStyle = theme.selection;
      roundedRect(ctx, box, radiusOf(parent, scale) + 5);
      ctx.fill();
    }
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 2.5;
    roundedRect(ctx, box, radiusOf(parent, scale) + 5);
    ctx.stroke();
  }
  // The branch at the pointer.
  ctx.save();
  ctx.globalAlpha = 0.88;
  drawMapScene(ctx, camera, drag.carried, look);
  ctx.restore();
  const g = screenBox(toScreen, drag.ghost);
  ctx.strokeStyle = theme.accent;
  ctx.lineWidth = 1.5;
  if (target.kind === 'detach') ctx.setLineDash([6, 4]);
  roundedRect(ctx, { x: g.x - 3, y: g.y - 3, w: g.w + 6, h: g.h + 6 }, radiusOf(drag.topic, scale) + 3);
  ctx.stroke();
  // Where it will land, over the carried branch so the pointer never hides it.
  ctx.strokeStyle = theme.accent;
  if (drag.landing?.slot && parent !== undefined) {
    const slot = screenBox(toScreen, drag.landing.slot);
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 2;
    roundedRect(ctx, slot, radiusOf(drag.topic, scale));
    ctx.stroke();
    link(ctx, around(parent), slot);
  }
  if (target.kind === 'between') {
    const a = toScreen(target.line.a);
    const b = toScreen(target.line.b);
    if (parent !== undefined) {
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 2;
      link(ctx, around(parent), { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y });
    }
    ctx.setLineDash([]);
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.fillStyle = theme.accent;
    for (const end of [a, b]) {
      ctx.beginPath();
      ctx.arc(end.x, end.y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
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
