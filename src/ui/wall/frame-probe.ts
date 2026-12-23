// Small questions the Layers panel and the drop ask a board's frame, each answered once or not at all (a timeout is "no answer"):
// what element is at a frame point (`hit-test`), where an element by its path is (`resolve-anchors`), and the highlight outline.
// Read only: nothing here writes, and every answer is advice (the frame's report is never the target of a write: the source decides).

import type { HitElement } from '../../shared/bridge-protocol.ts';
import type { Rect } from '../../shared/types.ts';
import type { Board } from './wall-types.ts';

/** How long a frame has to answer one of these. */
export const PROBE_WAIT_MS = 1500;

let seq = 0;

/** The element at a frame point (frame px), or null when nothing is there or the frame doesn't answer. */
export const hitAt = (board: Board, point: { x: number; y: number }): Promise<HitElement | null> =>
  new Promise((resolve) => {
    let done = false;
    const finish = (element: HitElement | null): void => {
      if (done) return;
      done = true;
      off();
      window.clearTimeout(timer);
      resolve(element);
    };
    const off = board.main.channel.subscribe((message) => {
      if (message.type === 'hit' && message.x === point.x && message.y === point.y) finish(message.element);
    });
    const timer = window.setTimeout(() => finish(null), PROBE_WAIT_MS);
    board.main.post({ type: 'hit-test', x: point.x, y: point.y });
  });

/** Where the element at `selector` is (document px), asked with the frame's own anchor lookup; null when it isn't there. */
export const rectOf = (board: Board, selector: string, tag: string): Promise<Rect | null> =>
  new Promise((resolve) => {
    seq += 1;
    const id = `dc-layer-${seq}`;
    let done = false;
    const finish = (rect: Rect | null): void => {
      if (done) return;
      done = true;
      off();
      window.clearTimeout(timer);
      resolve(rect);
    };
    const off = board.main.channel.subscribe((message) => {
      if (message.type !== 'anchors') return;
      const result = message.results.find((one) => one.id === id);
      if (result !== undefined) finish(result.found ? result.rect : null);
    });
    const timer = window.setTimeout(() => finish(null), PROBE_WAIT_MS);
    board.main.post({ type: 'resolve-anchors', anchors: [{ id, selector, text: '', html: `<${tag}>` }] });
  });

/** Outline an element in the frame (hover over a Layers row), or clear the outline with null. */
export const outline = (board: Board | null, selector: string | null): void => {
  board?.main.post({ type: 'highlight', selector });
};

/** The next scroll report from a frame (after a `scroll-to`), or null on a timeout: the new scroll offset in px. */
export const scrolled = (board: Board): Promise<{ x: number; y: number } | null> =>
  new Promise((resolve) => {
    let done = false;
    const finish = (at: { x: number; y: number } | null): void => {
      if (done) return;
      done = true;
      off();
      window.clearTimeout(timer);
      resolve(at);
    };
    const off = board.main.channel.subscribe((message) => {
      if (message.type === 'scroll') finish({ x: message.x, y: message.y });
    });
    const timer = window.setTimeout(() => finish(null), 400);
  });
