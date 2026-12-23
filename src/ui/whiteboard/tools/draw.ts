// The Draw tool (P): pen, marker, crayon, brush and highlighter by mouse, touch and stylus (requirement spec "Draw",
// WB AD-18). Pressing starts a stroke, moving adds points (all the coalesced ones, so a fast pen leaves no corners),
// and lifting finishes it: the shared ink code thins and smooths the points and makes ONE `add`, so one stroke is one
// undo step. While the pen is down the line is painted live on the active layer, one frame behind the pen at most; on
// release it settles into the smoothed line in place (the ends never move) and is held there until the board shows
// the saved stroke, so nothing blinks. A tap makes a dot. Escape stops a stroke; Escape with none going back to Select.
//
// Palm rejection is the input layer's: while a pen is down or was seen in the last 500 ms a finger only pans, and a
// second finger turns a stroke in progress into a pinch (the input cancels the tool, and the stroke is dropped). With
// no pen about, one finger draws, as the spec's phone section says. A pen's eraser end or side button erases for that
// stroke (the Eraser tool takes the gesture). A section the stroke starts in owns it; a locked one refuses with its
// own sentence.

import { BRUSHES, type BrushSpec } from '../../../shared/board/ink/brushes.ts';
import { drawStroke } from '../../../shared/board/ink/ops.ts';
import { readStroke } from '../../../shared/board/ink/stroke.ts';
import type { BoardOp } from '../../../shared/board/schema.ts';
import { createCollector, isTap, LOCKED_SECTION_SENTENCE, MIN_POINT_PX, penErases, settleLine, settleMs, strokeOwner, strokeStyleOf, STROKE_TOO_BIG_SENTENCE, tapPoints, usesPressure, type Collector, type DrawState } from '../../model/board/draw-model.ts';
import type { Point } from '../../model/board/geometry.ts';
import type { BoardPointer, BoardTool } from '../render/board-view-types.ts';
import { paintLiveLine, type InkPoint } from './ink-paint.ts';
import type { ToolHost } from './tool-host.ts';

export type DrawDeps = {
  /** The brush, width and colour the next stroke takes. */
  state: () => DrawState;
  /** The tool a pen's eraser end hands the gesture to. */
  eraser?: BoardTool;
};

type Going = {
  pointer: number;
  collector: Collector;
  style: ReturnType<typeof strokeStyleOf>;
  brush: BrushSpec;
  section: string | undefined;
  /** The press, board units (a tap's dot goes here). */
  start: Point;
};

/** A saved stroke held on the active layer until the board shows it. */
type Settling = { id: string; since: number; live: InkPoint[]; finished: InkPoint[]; brush: BrushSpec; width: number; colour: string; morph: boolean; frame: number };

/** How long a saved stroke may be held for the board to show it before the tool lets go. */
const HOLD_MAX_MS = 3000;

export const createDrawTool = (host: ToolHost, deps: DrawDeps): BoardTool => {
  const view = host.view;
  const win = view.element.ownerDocument.defaultView ?? window;
  let going: Going | null = null;
  let settling: Settling | null = null;
  let hover: Point | null = null;
  let delegate: BoardTool | null = null;

  const colourOf = (name: string): string => host.look().paint(name, 'stroke');

  const reduced = (): boolean => typeof win.matchMedia === 'function' && win.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const stopSettling = (): void => {
    if (settling === null) return;
    win.cancelAnimationFrame(settling.frame);
    settling = null;
    view.requestOverlay();
  };

  const tickSettling = (): void => {
    const s = settling;
    if (s === null) return;
    s.frame = 0;
    const now = win.performance.now();
    const shown = view.item(s.id) !== undefined && view.itemFrame(s.id) !== undefined;
    const settled = now - s.since >= (s.morph ? settleMs(reduced()) : 0);
    // Let go only once the saved stroke is on the board and the line has finished settling.
    if ((shown && settled && now - s.since > 32) || now - s.since > HOLD_MAX_MS) {
      settling = null;
      view.requestOverlay();
      return;
    }
    view.requestOverlay();
    s.frame = win.requestAnimationFrame(tickSettling);
  };

  const reset = (): void => {
    going = null;
    delegate = null;
    view.requestOverlay();
  };

  const finish = (p: BoardPointer): void => {
    const g = going;
    going = null;
    if (g === null) return;
    g.collector.add(p.world.x, p.world.y, p.pressure);
    const page = view.page();
    if (page === null) {
      view.requestOverlay();
      return;
    }
    const scale = view.camera().scale;
    const tap = isTap(g.collector.reach() * scale, g.collector.count());
    const raw = tap ? tapPoints(g.start, g.brush, g.style.width) : g.collector.flat();
    const made = drawStroke(page.id, raw, g.style, host.taken, { zoom: scale, brush: g.brush, ...(g.section !== undefined ? { section: g.section } : {}) });
    if (made === null) {
      // Not even a point could be saved: the line was too big for the board's limits.
      if (raw.length > 0) host.say?.(STROKE_TOO_BIG_SENTENCE, 'warning');
      view.requestOverlay();
      return;
    }
    const added = made.ops.find((op): op is Extract<BoardOp, { op: 'add' }> => op.op === 'add');
    const saved = added === undefined ? null : readStroke(added.item);
    host.commit(made.ops, `Draw with ${g.brush.label.toLowerCase()}`);
    if (saved === null) {
      view.requestOverlay();
      return;
    }
    const live: InkPoint[] = g.collector.points();
    const finished: InkPoint[] = saved.points;
    stopSettling();
    // A pen with pressure keeps its width per point, so it is held as saved; the rest morph from the live line.
    const morph = !g.collector.pressure() && !reduced() && !tap;
    settling = { id: made.id, since: win.performance.now(), live, finished, brush: g.brush, width: g.style.width, colour: colourOf(g.style.color), morph, frame: 0 };
    settling.frame = win.requestAnimationFrame(tickSettling);
    view.requestOverlay();
  };

  const feed = (p: BoardPointer, g: Going): void => {
    p.coalesced.forEach((pt, i) => g.collector.add(pt.x, pt.y, p.pressures?.[i] ?? p.pressure));
    g.collector.add(p.world.x, p.world.y, p.pressure);
  };

  return {
    id: 'draw',
    cursor: 'crosshair',
    down: (p, v) => {
      if (host.readOnly()) return false;
      // The pen's eraser end (or side button) erases for this stroke only.
      if (penErases({ kind: p.kind, button: p.button, buttons: p.buttons }) && deps.eraser !== undefined) {
        delegate = deps.eraser;
        if (delegate.down(p, v)) return true;
        delegate = null;
        return false;
      }
      if (p.button !== 0) return false;
      if (host.editor.isOpen()) host.editor.close('commit');
      const owner = strokeOwner(host.items(), p.world);
      if (owner.kind === 'locked') {
        host.say?.(LOCKED_SECTION_SENTENCE, 'info');
        return false;
      }
      const style = strokeStyleOf(deps.state());
      const brush = BRUSHES[style.brush];
      const collector = createCollector({ pen: usesPressure(p.kind), step: MIN_POINT_PX / Math.max(1e-6, v.camera().scale) });
      going = { pointer: p.id, collector, style, brush, section: owner.kind === 'section' ? owner.id : undefined, start: p.world };
      collector.add(p.world.x, p.world.y, p.pressure);
      hover = null;
      v.requestOverlay();
      return true;
    },
    move: (p, v) => {
      if (delegate !== null) {
        delegate.move?.(p, v);
        return;
      }
      if (going === null) return;
      feed(p, going);
      // A line this long ends where it is (the pen stays usable: the next press starts a new one), instead of the rest of the
      // drag collapsing into one straight segment.
      if (going.collector.full()) {
        finish(p);
        return;
      }
      v.requestOverlay();
    },
    up: (p, v) => {
      if (delegate !== null) {
        const d = delegate;
        delegate = null;
        d.up?.(p, v);
        return;
      }
      finish(p);
    },
    cancel: (v) => {
      if (delegate !== null) {
        const d = delegate;
        delegate = null;
        d.cancel?.(v);
        return;
      }
      reset();
    },
    hover: (p, v) => {
      if (going !== null) return;
      hover = p === null ? null : p.world;
      v.requestOverlay();
    },
    key: (e, v) => {
      if (e.key !== 'Escape' || e.isComposing) return false;
      if (delegate !== null) {
        const d = delegate;
        delegate = null;
        d.cancel?.(v);
        return true;
      }
      if (going !== null) {
        reset();
        return true;
      }
      host.done();
      return true;
    },
    drawOverlay: (ctx, v) => {
      const state = deps.state();
      const style = strokeStyleOf(state);
      const brush = BRUSHES[style.brush];
      if (delegate !== null) {
        delegate.drawOverlay?.(ctx, v);
        return;
      }
      if (settling !== null) {
        const s = settling;
        const t = s.morph ? Math.min(1, (win.performance.now() - s.since) / Math.max(1, settleMs(reduced()))) : 1;
        const line: InkPoint[] = s.morph && t < 1 ? settleLine(s.live, s.finished, t).map((pt, i, all) => ({ x: pt.x, y: pt.y, p: (s.finished[Math.min(s.finished.length - 1, Math.round((i / Math.max(1, all.length - 1)) * (s.finished.length - 1)))] as InkPoint).p })) : s.finished;
        paintLiveLine(ctx, v, { points: line, brush: s.brush, width: s.width, colour: s.colour });
      }
      if (going !== null) {
        paintLiveLine(ctx, v, { points: going.collector.points(), brush: going.brush, width: going.style.width, colour: colourOf(going.style.color) });
        return;
      }
      if (hover !== null) {
        // The brush tip: a ring as wide as the line will be, in the host's accent so it reads on any ink.
        const at = v.toScreen(hover);
        const theme = host.theme();
        const radius = Math.max(2, (style.width * v.camera().scale) / 2);
        ctx.save();
        ctx.strokeStyle = theme.accent;
        ctx.lineWidth = 1;
        ctx.globalAlpha = 0.8;
        ctx.beginPath();
        ctx.arc(at.x, at.y, radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    },
  };
};
