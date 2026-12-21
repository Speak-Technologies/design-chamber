// Stickers (requirement spec "Stickers and emoji"): the picker (a popover of the 14 stickers, each with its name) and
// the Stickers tool. Pick a sticker, then click the board to drop it at the default size or drag to size it; it is
// one `add` (so one undo step), lands in the section under its centre, and is selected, so the usual handles resize
// it. A faint copy follows the pointer so you see what you are about to place. With the keyboard, Enter or Space puts
// it in the middle of the view and the arrow keys nudge it, as for every other item. The pictures are the shared
// sticker paths (`stickers.ts`), painted as paths: no file, no network, no emoji font.

import { stickerLayers } from '../../../shared/board/stickers.ts';
import { pathData } from '../../../shared/board/scene/svg-backend.ts';
import type { Box, Point } from '../../model/board/geometry.ts';
import { DRAG_START_PX } from '../../model/board/tools/create.ts';
import { newStickerOps, stickerClickBox, stickerDragBox, stickerTiles } from '../../model/board/sticker-model.ts';
import type { PopoverHandle } from '../../components/kit.ts';
import type { BoardTool, BoardView } from '../render/board-view-types.ts';
import { openTilePicker, svgPath, type PickerGroup } from './tile-picker.ts';
import { tracePath, type ToolHost } from './tool-host.ts';

export type StickerPickerOptions = {
  host: HTMLElement;
  anchor: HTMLElement;
  /** The sticker picked last, pressed in the grid. */
  current: string | null;
  coarse?: boolean;
  onPick: (name: string) => void;
  onClose?: () => void;
};

/** One group with every sticker drawn from its layers. Exported so a test can check each tile. */
export const stickerGroups = (current: string | null): PickerGroup[] => [
  {
    id: 'stickers',
    label: 'Stickers',
    tiles: stickerTiles().map((tile) => ({
      id: tile.name,
      label: tile.label,
      pressed: tile.name === current,
      draw: (svg, side) => {
        const layers = stickerLayers(tile.name, { x: 1, y: 1, w: side - 2, h: side - 2 });
        for (const layer of layers ?? []) {
          svg.append(
            svgPath(pathData(layer.commands), {
              fill: layer.fill ?? 'none',
              stroke: layer.stroke ?? 'none',
              'stroke-width': String(layer.strokeWidth),
              'stroke-linecap': 'round',
              'stroke-linejoin': 'round',
            }),
          );
        }
      },
    })),
  },
];

export const openStickerPicker = (options: StickerPickerOptions): PopoverHandle =>
  openTilePicker({
    host: options.host,
    anchor: options.anchor,
    title: 'Stickers',
    groups: stickerGroups(options.current),
    captions: true,
    ...(options.coarse === true ? { coarse: true } : {}),
    onPick: options.onPick,
    ...(options.onClose ? { onClose: options.onClose } : {}),
  });

// ---- the tool ----

/** Paint a sticker in `box` (board units) on the active layer, at `alpha`. */
const paintSticker = (ctx: CanvasRenderingContext2D, view: BoardView, name: string, box: Box, alpha: number): void => {
  const layers = stickerLayers(name, box);
  if (layers === null) return;
  const scale = view.camera().scale;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const layer of layers) {
    tracePath(ctx, view, layer.commands);
    if (layer.fill !== null) {
      ctx.fillStyle = layer.fill;
      ctx.fill();
    }
    if (layer.stroke !== null) {
      ctx.strokeStyle = layer.stroke;
      ctx.lineWidth = layer.strokeWidth * scale;
      ctx.stroke();
    }
  }
  ctx.restore();
};

export type StickerToolDeps = {
  /** The sticker the next click places. */
  sticker: () => string;
};

export const createStickerTool = (host: ToolHost, deps: StickerToolDeps): BoardTool => {
  let start: { world: Point; screen: Point } | null = null;
  let dragging = false;
  let preview: Box | null = null;
  let hover: Point | null = null;

  const reset = (view: BoardView): void => {
    start = null;
    dragging = false;
    preview = null;
    view.requestOverlay();
  };

  const place = (box: Box): void => {
    const page = host.view.page();
    if (page === null) return;
    const made = newStickerOps(page, deps.sticker(), box, host.items(), host.taken);
    if (made === null) return;
    host.commit(made.ops, 'Add sticker');
    host.done();
    host.made(made.id, 'select');
  };

  return {
    id: 'stickers',
    cursor: 'crosshair',
    down: (p) => {
      if (host.readOnly() || p.button !== 0) return false;
      if (host.editor.isOpen()) host.editor.close('commit');
      start = { world: p.world, screen: p.screen };
      dragging = false;
      return true;
    },
    move: (p, view) => {
      if (start === null) return;
      if (!dragging && Math.hypot(p.screen.x - start.screen.x, p.screen.y - start.screen.y) < DRAG_START_PX) return;
      dragging = true;
      preview = stickerDragBox(start.world, p.world, p.alt);
      view.requestOverlay();
    },
    up: (p, view) => {
      if (start === null) return;
      const box = dragging ? stickerDragBox(start.world, p.world, p.alt) : stickerClickBox(start.world);
      reset(view);
      place(box);
    },
    cancel: (view) => reset(view),
    hover: (p, view) => {
      if (start !== null) return;
      hover = p === null ? null : p.world;
      view.requestOverlay();
    },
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
      const name = deps.sticker();
      if (preview !== null) {
        paintSticker(ctx, view, name, preview, 0.85);
        return;
      }
      if (hover !== null && start === null) paintSticker(ctx, view, name, stickerClickBox(hover), 0.5);
    },
  };
};
