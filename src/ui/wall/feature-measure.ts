// Feature mount (seam S9): gaps inside a screen while Alt is held (documentation/specs/borrowed-features.md, item 4).
// With one element selected in Edit, holding Alt measures from it to whatever the pointer is over: the gaps to another element,
// the insets inside an element that holds it, and over the element itself the insets to its parent. Read only: it asks the frame
// what is under the pointer (frame-probe.ts) and draws; the frame's numbers are never part of a write.

import type { HitElement } from '../../shared/bridge-protocol.ts';
import type { Rect } from '../../shared/types.ts';
import { createScope, h } from '../components/dom.ts';
import { clipLine, measure } from '../model/measure-model.ts';
import type { DistanceLine } from '../model/snap-model.ts';
import { frameToScreen } from '../model/wall-model.ts';
import { hitAt } from './frame-probe.ts';
import type { FeatureMount } from './view-context.ts';
import type { WallPick } from './wall.ts';
import type { Board } from './wall-types.ts';

/** Controls over the wall: a pointer on one of them is not over the design. */
const CHROME = '.dc-pop, .dc-label, .dc-pin, .dc-seltoolbar, .dc-editor, .dc-arrange-bar, .dc-minimap, .dc-note, button';

/** Inputs that take no words. */
const WORDLESS = new Set(['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit']);

/** A field with words in it keeps Alt for the typing (AltGr, word jumps). An empty one, as a pick's comment box is, does not. */
const typing = (): boolean => {
  const at = document.activeElement;
  if (at instanceof HTMLTextAreaElement || at instanceof HTMLSelectElement) return at.value !== '';
  if (at instanceof HTMLInputElement) return !WORDLESS.has(at.type) && at.value !== '';
  return at instanceof HTMLElement && at.isContentEditable && (at.textContent ?? '') !== '';
};

/** Where the pointer is, in a board's frame px. */
type Spot = { board: Board; x: number; y: number };

export const mount: FeatureMount = (ctx) => {
  const { wall } = ctx;
  const scope = createScope();
  const clip = h('div', { class: 'dc-measure-clip' });
  const labels = h('div', null);
  const layer = h('div', { class: 'dc-measure', 'aria-hidden': 'true', hidden: true }, clip, labels);
  wall.overlay.append(layer);

  /** The selected element: the last pick, until the selection goes or its frame loads again. */
  let pick: WallPick | null = null;
  /** The last mouse or pen place over the wall, client px. */
  let pointer: { clientX: number; clientY: number } | null = null;
  let held = false;
  /** An arrow key was pressed (Alt+arrows move the part): nothing more until Alt is let go. */
  let muted = false;
  /** The place to ask about next; `asking` while a question is out. */
  let wanted: Spot | null = null;
  let asking = false;

  /** Everything off the screen. `wanted` goes too, so an answer on its way is dropped. */
  const clear = (): void => {
    wanted = null;
    layer.hidden = true;
    clip.replaceChildren();
    labels.replaceChildren();
  };

  const stop = (): void => {
    held = false;
    muted = false;
    delete wall.overlay.dataset.measure;
    clear();
  };

  const draw = (board: Board, element: HitElement | null): void => {
    clear();
    if (pick === null || element === null) return;
    const itself = element.selector === pick.element.selector;
    // Over the selection itself: out to its own parent. A part that sits straight in <body> has none.
    const target: Rect | null = itself ? (element.container ?? null) : element.rect;
    if (target === null) return;
    const lines: DistanceLine[] = measure(itself ? element.rect : pick.element.rect, target);
    const view = wall.getCamera();
    const area = board.art.rect;
    const origin = frameToScreen(view, area, { x: 0, y: 0 });
    clip.style.transform = `translate(${origin.x}px, ${origin.y}px)`;
    clip.style.width = `${area.w * view.scale}px`;
    clip.style.height = `${area.h * view.scale}px`;
    /** A frame's document px as px inside the clip (the board's own corner on screen). */
    const at = (x: number, y: number): { x: number; y: number } => ({ x: (x - board.scroll.x) * view.scale, y: (y - board.scroll.y) * view.scale });
    const corner = at(target.x, target.y);
    clip.append(h('div', { class: 'dc-measure-outline', style: `transform: translate(${corner.x}px, ${corner.y}px); width: ${target.w * view.scale}px; height: ${target.h * view.scale}px` }));
    const visible = { x: board.scroll.x, y: board.scroll.y, w: area.w, h: area.h };
    for (const line of lines) {
      const shown = clipLine(line, visible);
      if (shown === null) continue;
      const from = at(shown.x1, shown.y1);
      const to = at(shown.x2, shown.y2);
      const axis = line.y1 === line.y2 ? 'x' : 'y';
      const length = axis === 'x' ? to.x - from.x : to.y - from.y;
      clip.append(h('div', { class: 'dc-measure-line', 'data-axis': axis, style: `transform: translate(${from.x}px, ${from.y}px); ${axis === 'x' ? 'width' : 'height'}: ${length}px` }));
      const label = h('span', { class: 'dc-measure-value', 'data-axis': axis }, `${line.value} px`);
      label.style.left = `${origin.x + (from.x + to.x) / 2}px`;
      label.style.top = `${origin.y + (from.y + to.y) / 2}px`;
      labels.append(label);
    }
    layer.hidden = false;
    spread();
  };

  /** A few pixels apart on screen, two numbers would cover each other (a small screen on a zoomed-out wall): the later one moves down. */
  const spread = (): void => {
    const placed: DOMRect[] = [];
    for (const label of labels.children) {
      if (!(label instanceof HTMLElement)) continue;
      let box = label.getBoundingClientRect();
      for (let step = 1; step <= 4 && placed.some((other) => other.left < box.right && box.left < other.right && other.top < box.bottom && box.top < other.bottom); step += 1) {
        label.style.marginTop = `${step * (box.height + 1)}px`;
        box = label.getBoundingClientRect();
      }
      placed.push(box);
    }
  };

  /** One question at a time; an answer for a place the pointer has left is dropped and the new place asked. */
  const ask = (): void => {
    const spot = wanted;
    if (spot === null || asking) return;
    asking = true;
    void hitAt(spot.board, spot).then((element) => {
      asking = false;
      if (wanted === spot) draw(spot.board, element);
      else ask();
    });
  };

  /** Measure at the pointer's place, or clear when there is nothing to measure there. */
  const measureHere = (): void => {
    if (!held || muted) return;
    if (pick === null || pointer === null || drawing() || wall.el.dataset.mode !== 'edit' || ctx.viewing() !== null) return clear();
    // Asked now, not on the pointer's event: the card has stepped back by this point (canvas-measure.css).
    if (document.elementFromPoint(pointer.clientX, pointer.clientY)?.closest(CHROME)) return clear();
    const under = wall.frameAt(pointer);
    // Another board is another document.
    if (under === null || under.board !== pick.board) return clear();
    const { board, frame } = under;
    if (frame.x < 0 || frame.y < 0 || frame.x > board.art.rect.w || frame.y > board.art.rect.h) return clear();
    wanted = { board, x: frame.x, y: frame.y };
    ask();
  };

  /** A drawing tool is on or a drawing's text is being typed: Alt is theirs. */
  const drawing = (): boolean => wall.el.dataset.drawing !== undefined;

  /** Alt is down: take over from the gaps between boards (canvas-measure.css) and measure. */
  const engage = (): void => {
    if (pick === null || drawing() || wall.el.dataset.mode !== 'edit' || typing()) return;
    held = true;
    wall.overlay.dataset.measure = 'true';
  };

  const drop = (): void => {
    pick = null;
    stop();
  };

  scope.add(
    wall.onPick((next) => {
      stop();
      pick = next;
    }),
  );
  scope.add(
    wall.onSelection((event) => {
      if (event.type === 'selected') return;
      const was = pick;
      stop();
      // A check marker or a Layers row closes the comment box and rings the part again in one go: it is still picked then.
      queueMicrotask(() => {
        if (was !== null && pick === was && was.board.selected.hidden) drop();
      });
    }),
  );
  scope.add(
    wall.onFrameReady((board) => {
      if (board === pick?.board) drop();
    }),
  );
  // The camera or a frame's scroll moved: the lines would be in the wrong place. The next pointer move draws them again.
  scope.add(wall.onMoved(clear));
  scope.add(ctx.onDetail(clear));
  const resized = new ResizeObserver(clear);
  resized.observe(wall.el);
  scope.add(() => resized.disconnect());

  scope.listen<PointerEvent>(
    wall.el,
    'pointermove',
    (event) => {
      const usable = event.pointerType !== 'touch' && event.buttons === 0;
      pointer = usable ? { clientX: event.clientX, clientY: event.clientY } : null;
      if (!event.altKey) {
        if (held) stop();
        return;
      }
      if (!held) engage();
      measureHere();
    },
    { capture: true },
  );
  scope.listen<PointerEvent>(wall.el, 'pointerleave', () => {
    pointer = null;
    clear();
  });
  scope.listen<PointerEvent>(wall.el, 'pointerdown', clear, { capture: true });
  scope.listen<WheelEvent>(wall.el, 'wheel', clear, { capture: true, passive: true });
  scope.listen<KeyboardEvent>(
    window,
    'keydown',
    (event) => {
      if (event.key.startsWith('Arrow')) {
        if (held) {
          muted = true;
          clear();
        }
        return;
      }
      if (event.key !== 'Alt' || event.repeat || pick === null || pointer === null || drawing() || typing()) return;
      // Windows and Linux would move focus to the menu bar.
      event.preventDefault();
      engage();
      measureHere();
    },
    { capture: true },
  );
  scope.listen<KeyboardEvent>(
    window,
    'keyup',
    (event) => {
      if (event.key !== 'Alt' || !held) return;
      event.preventDefault();
      stop();
    },
    { capture: true },
  );
  scope.listen(window, 'blur', stop);

  return () => {
    stop();
    scope.dispose();
    layer.remove();
  };
};
