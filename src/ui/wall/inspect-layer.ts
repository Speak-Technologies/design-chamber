// The Properties panel's read side on the wall (Phase 4 AD-H3, AD-H4, §J.1): ask a board's frame what the element at a
// point is (`inspect` → `inspect-result`) and show a live style preview on it (`preview-style`). Nothing here writes: the
// report is advice that only fills the panel (the frame channel already checked its shape and size; the feature cleans
// it before showing it), and a preview changes the frame's inline style, never a file. The preview's values were checked
// on the page (`previewDeclsOf`) by the caller before they reach `preview`; the bridge checks them again.

import type { InspectReport, StyleDecl } from '../../shared/bridge-protocol.ts';
import { createListeners } from '../model/listeners.ts';
import type { Point } from '../model/wall-model.ts';
import type { Board } from './wall-types.ts';

/** How long the frame has to answer an `inspect` (the same wait as Edit text's probe). */
export const INSPECT_TIMEOUT_MS = 4000;

/** What a frame said: a report, nothing under the point, or no answer in time. */
export type InspectAnswer = { kind: 'report'; report: InspectReport } | { kind: 'nothing' } | { kind: 'no-answer' };

export type InspectLayer = {
  inspect: (board: Board, point: Point) => Promise<InspectAnswer>;
  /** A frame answered (`frame-messages.ts`): settles the request for that board and point. */
  onResult: (board: Board, message: { x: number; y: number; report: InspectReport | null }) => void;
  /** Preview these declarations on the element the last `inspect` named; null clears the preview. One message per frame of animation. */
  preview: (board: Board, decls: readonly StyleDecl[] | null) => void;
  /** A board's frame (re)loaded and said `ready`: a preview or a report it held is gone. */
  onReady: (listener: (board: Board) => void) => () => void;
  notifyReady: (board: Board) => void;
  dispose: () => void;
};

type Pending = { board: Board; point: Point; finish: (answer: InspectAnswer) => void };

/** The clock the layer runs on: the browser's by default, a fake one in tests. */
export type InspectScheduler = {
  frame: (run: () => void) => number;
  cancelFrame: (id: number) => void;
  timer: (run: () => void, ms: number) => number;
  cancelTimer: (id: number) => void;
};

const browserClock = (): InspectScheduler => ({
  frame: (run) => requestAnimationFrame(run),
  cancelFrame: (id) => cancelAnimationFrame(id),
  timer: (run, ms) => window.setTimeout(run, ms),
  cancelTimer: (id) => window.clearTimeout(id),
});

export const createInspectLayer = (clock: InspectScheduler = browserClock()): InspectLayer => {
  const pending = new Set<Pending>();
  const ready = createListeners<[Board]>();
  // The latest preview per board, sent on the next animation frame so a held arrow key posts once per frame.
  const queued = new Map<Board, readonly StyleDecl[] | null>();
  let frame = 0;

  const flush = (): void => {
    frame = 0;
    for (const [board, decls] of queued) board.main.post(decls === null ? { type: 'preview-style', clear: true } : { type: 'preview-style', decls: [...decls] });
    queued.clear();
  };

  return {
    inspect: (board, point) =>
      new Promise((resolve) => {
        let done = false;
        const entry: Pending = {
          board,
          point,
          finish: (answer) => {
            if (done) return;
            done = true;
            clock.cancelTimer(timer);
            pending.delete(entry);
            resolve(answer);
          },
        };
        const timer = clock.timer(() => entry.finish({ kind: 'no-answer' }), INSPECT_TIMEOUT_MS);
        pending.add(entry);
        // A preview still waiting for its frame would land after the new selection; drop it, the inspect resets the frame's.
        queued.delete(board);
        board.main.post({ type: 'inspect', x: point.x, y: point.y });
      }),
    onResult: (board, message) => {
      for (const entry of [...pending]) {
        if (entry.board === board && entry.point.x === message.x && entry.point.y === message.y) entry.finish(message.report === null ? { kind: 'nothing' } : { kind: 'report', report: message.report });
      }
    },
    preview: (board, decls) => {
      queued.set(board, decls);
      if (frame === 0) frame = clock.frame(flush);
    },
    onReady: ready.add,
    notifyReady: (board) => ready.emit(board),
    dispose: () => {
      clock.cancelFrame(frame);
      frame = 0;
      queued.clear();
      for (const entry of [...pending]) entry.finish({ kind: 'no-answer' });
    },
  };
};
