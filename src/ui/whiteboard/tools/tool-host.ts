// What a creation tool needs from the editor around it (WP-W1-E2): the board view, the items as they are drawn, the
// style new items take, the board's id check, how to save one transaction, and what to do once an item is made.
// Also the small drawing helpers the tools' previews share: outlines and anchors in the host's chrome colours.

import type { BoardOp } from '../../../shared/board/schema.ts';
import type { PathCommand } from '../../../shared/board/scene/shapes.ts';
import type { SceneLook } from '../../../shared/board/scene/build.ts';
import { frameAabb, type Box, type Point } from '../../model/board/geometry.ts';
import type { SnapGuide } from '../../model/board/snap.ts';
import type { ToolItem } from '../../model/board/tools/create.ts';
import type { ToolStyle } from '../../model/board/tools/style.ts';
import type { BoardView } from '../render/board-view-types.ts';
import type { ChromeTheme } from '../render/chrome-theme.ts';
import type { TextEditor } from '../text-editor/text-editor.ts';

/** What happens to an item a tool has just made. */
export type AfterMake = 'select' | 'edit' | 'edit-all';

export type ToolHost = {
  view: BoardView;
  readOnly: () => boolean;
  /** Every item on the page as drawn now, bottom first. */
  items: () => ToolItem[];
  style: () => ToolStyle;
  taken: (id: string) => boolean;
  /** The grid's step in board units when snapping to it, else null. */
  grid: () => number | null;
  commit: (ops: BoardOp[], label: string) => boolean;
  /** Select the new item once the board shows it, and open its editor when asked. */
  made: (id: string, then: AfterMake) => void;
  editor: TextEditor;
  theme: () => ChromeTheme;
  /** The board's look as the view draws it now (the colours a stroke is painted with, light or dark). */
  look: () => SceneLook;
  /** A sentence the user sees (a locked section, a line too long to save). */
  say?: (text: string, tone: 'info' | 'warning') => void;
  /** A sentence for screen readers only. */
  announce?: (text: string) => void;
  /** The tool's job is done: back to Select. */
  done: () => void;
};

/** Other items' boxes, for snapping a new box (connectors and the item itself left out). */
export const snapCandidates = (items: readonly ToolItem[]): Box[] => items.filter((item) => item.type !== 'connector').map((item) => frameAabb(item.frame));

/** A board-unit polygon outlined on the active layer (which is in surface px). */
export const strokePolygon = (ctx: CanvasRenderingContext2D, view: BoardView, points: readonly Point[], close = true): void => {
  ctx.beginPath();
  points.forEach((p, i) => {
    const s = view.toScreen(p);
    if (i === 0) ctx.moveTo(s.x, s.y);
    else ctx.lineTo(s.x, s.y);
  });
  if (close) ctx.closePath();
  ctx.stroke();
};

/** Trace a shape outline given in board units on the active layer (in surface px); the caller fills or strokes it. */
export const tracePath = (ctx: CanvasRenderingContext2D, view: BoardView, commands: readonly PathCommand[]): void => {
  const at = (x: number, y: number): Point => view.toScreen({ x, y });
  ctx.beginPath();
  for (const c of commands) {
    if (c[0] === 'M') {
      const a = at(c[1], c[2]);
      ctx.moveTo(a.x, a.y);
    } else if (c[0] === 'L') {
      const a = at(c[1], c[2]);
      ctx.lineTo(a.x, a.y);
    } else if (c[0] === 'Q') {
      const a = at(c[1], c[2]);
      const b = at(c[3], c[4]);
      ctx.quadraticCurveTo(a.x, a.y, b.x, b.y);
    } else if (c[0] === 'C') {
      const a = at(c[1], c[2]);
      const b = at(c[3], c[4]);
      const d = at(c[5], c[6]);
      ctx.bezierCurveTo(a.x, a.y, b.x, b.y, d.x, d.y);
    } else ctx.closePath();
  }
};

/** Snap guides, drawn like the select tool's: thin lines in the guide colour with a dot at each end. */
export const drawGuides = (ctx: CanvasRenderingContext2D, view: BoardView, guides: readonly SnapGuide[], theme: ChromeTheme): void => {
  ctx.save();
  ctx.strokeStyle = theme.guide;
  ctx.fillStyle = theme.guide;
  ctx.lineWidth = 1;
  for (const g of guides) {
    if (g.kind !== 'align') continue;
    const a = view.toScreen(g.axis === 'x' ? { x: g.at, y: g.from } : { x: g.from, y: g.at });
    const b = view.toScreen(g.axis === 'x' ? { x: g.at, y: g.to } : { x: g.to, y: g.at });
    ctx.beginPath();
    ctx.moveTo(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5);
    ctx.lineTo(Math.round(b.x) + 0.5, Math.round(b.y) + 0.5);
    ctx.stroke();
    for (const p of [a, b]) ctx.fillRect(Math.round(p.x) - 1.5, Math.round(p.y) - 1.5, 4, 4);
  }
  ctx.restore();
};
