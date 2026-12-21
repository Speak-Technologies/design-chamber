// The part of the chrome's port that the board view (WP-W1-E1) answers by itself: zoom, fit, the Select and Hand tools,
// and where an item is for the pins. What needs the doc (undo, pages, formatting operations, notices) or the other
// tools (Sticky, Text, Shapes, ...) is the editor's, and it fills the rest of `ChromeActions`.

import type { BoardView } from '../render/board-view-types.ts';
import type { ChromeActions, ChromeState, PinHost, ToolId } from './port.ts';

type ViewPart = Pick<BoardView, 'zoomBy' | 'setCamera' | 'camera' | 'fit' | 'setTool' | 'toScreen' | 'itemFrame' | 'element'>;

export const viewPinHost = (view: Pick<BoardView, 'toScreen' | 'itemFrame' | 'camera'>): PinHost => ({
  toScreen: (world) => view.toScreen(world),
  itemFrame: (id) => view.itemFrame(id),
  scale: () => view.camera().scale,
});

/** The actions the view can do alone. `setTool` handles Select and Hand and hands every other tool to `onTool`. */
export const viewActions = (view: ViewPart, onTool: (tool: ToolId, option?: string) => void): Pick<ChromeActions, 'zoomBy' | 'zoomTo' | 'fit' | 'setTool'> => ({
  zoomBy: (factor, at) => view.zoomBy(factor, at),
  zoomTo: (scale) => {
    const camera = view.camera();
    if (camera.scale > 0) view.zoomBy(scale / camera.scale);
  },
  fit: (what) => view.fit(what),
  setTool: (tool, option) => {
    if (tool === 'select' || tool === 'hand') view.setTool(tool);
    else onTool(tool, option);
  },
});

/** What the chrome shows of the view's camera: whole-board zoom as a number (1 = 100%). */
export const zoomOf = (view: Pick<BoardView, 'camera'>): ChromeState['zoom'] => view.camera().scale;
