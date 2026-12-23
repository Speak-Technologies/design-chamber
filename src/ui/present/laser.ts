// The laser pointer while presenting (documentation/specs/borrowed-features.md, item 6): hold L, or turn it on with the
// bar's button, and a dot follows the pointer with a trail that is gone a second later. While it is on, a transparent layer
// of ours covers the stage, so the design gets no pointer and a swipe changes no screen. Local only: nothing is saved or sent.
// Animation frames run only while there is a trail to fade; under reduced motion there is the dot and no trail.

import { h } from '../components/dom.ts';
import { LASER_TRAIL_MS, trailOf, type LaserPoint } from '../model/laser-model.ts';

export type Laser = {
  /** L went down; `release` when it comes up. Letting go leaves it on if the button had turned it on. */
  hold: () => void;
  release: () => void;
  /** The bar's button. */
  toggle: () => void;
  /** Off altogether, held or not (Esc, Comment armed). */
  off: () => void;
  active: () => boolean;
  /** Forget the trail (another screen is on the stage). */
  clear: () => void;
  dispose: () => void;
};

/** Far more than a second of pointer events; a guard, not a limit anyone meets. */
const POINTS_MAX = 600;

const calm = (): boolean => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export const createLaser = (stage: HTMLElement, options: { onChange: (active: boolean) => void }): Laser => {
  const canvas = h('canvas', { class: 'dc-laser-trail' });
  const dot = h('span', { class: 'dc-laser-dot', hidden: true });
  const layer = h('div', { class: 'dc-laser', 'aria-hidden': 'true', 'data-on': 'false', hidden: true }, canvas, dot);
  stage.append(layer);
  let held = false;
  let latched = false;
  let shown = false;
  let points: LaserPoint[] = [];
  let newStroke = true;
  let frame = 0;

  const active = (): boolean => held || latched;
  const context = (): CanvasRenderingContext2D | null => canvas.getContext('2d');
  const wipe = (): void => {
    const paint = context();
    if (!paint) return;
    paint.setTransform(1, 0, 0, 1, 0, 0);
    paint.clearRect(0, 0, canvas.width, canvas.height);
  };
  const stopFrames = (): void => {
    if (frame !== 0) cancelAnimationFrame(frame);
    frame = 0;
  };
  const clear = (): void => {
    stopFrames();
    points = [];
    newStroke = true;
    wipe();
    if (!active()) layer.hidden = true;
  };

  /** The canvas at the layer's size in device pixels; a new size starts clean. */
  const fit = (): void => {
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(layer.clientWidth * ratio);
    const height = Math.round(layer.clientHeight * ratio);
    if (width === canvas.width && height === canvas.height) return;
    canvas.width = width;
    canvas.height = height;
    clear();
  };

  const draw = (): void => {
    frame = 0;
    const now = performance.now();
    wipe();
    points = points.filter((point) => now - point.t < LASER_TRAIL_MS);
    const paint = context();
    const trail = trailOf(points, now);
    if (paint) {
      const ratio = window.devicePixelRatio || 1;
      paint.setTransform(ratio, 0, 0, ratio, 0, 0);
      // The theme's colour, read as it is now (it follows a theme switch).
      paint.strokeStyle = getComputedStyle(canvas).color;
      // Drawn solid (the canvas itself is see-through): see-through steps would leave a darker bead at every joint.
      paint.lineCap = 'round';
      let last = trail[0];
      for (const point of trail.slice(1)) {
        if (!point.start && last) {
          paint.lineWidth = point.width;
          paint.beginPath();
          paint.moveTo(last.x, last.y);
          paint.lineTo(point.x, point.y);
          paint.stroke();
        }
        last = point;
      }
    }
    if (points.length > 0) frame = requestAnimationFrame(draw);
    else if (!active()) layer.hidden = true;
  };

  /** The dot goes to the pointer; a move also lays the trail. */
  const follow = (event: PointerEvent, trail: boolean): void => {
    if (!active()) return;
    const box = layer.getBoundingClientRect();
    const x = event.clientX - box.left;
    const y = event.clientY - box.top;
    dot.hidden = false;
    dot.style.transform = `translate(${x}px, ${y}px)`;
    if (!trail || calm()) return;
    points.push({ x, y, t: performance.now(), ...(newStroke ? { start: true } : {}) });
    if (points.length > POINTS_MAX) points.shift();
    newStroke = false;
    if (frame === 0) frame = requestAnimationFrame(draw);
  };
  const away = (): void => {
    dot.hidden = true;
    newStroke = true;
  };

  layer.addEventListener('pointerover', (event) => follow(event, false));
  layer.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    newStroke = true;
    follow(event, true);
  });
  layer.addEventListener('pointermove', (event) => follow(event, true));
  layer.addEventListener('pointerup', (event) => {
    if (event.pointerType === 'touch') away();
  });
  layer.addEventListener('pointercancel', away);
  layer.addEventListener('pointerleave', away);

  const change = (next: () => void): void => {
    const was = active();
    next();
    const on = active();
    if (on === was) return;
    layer.dataset.on = on ? 'true' : 'false';
    if (on) {
      layer.hidden = false;
      fit();
    } else {
      dot.hidden = true;
      newStroke = true;
      // The trail fades out on its own; with none left (or no motion) the layer goes now.
      if (calm() || points.length === 0) clear();
    }
    options.onChange(on);
  };
  const release = (): void => change(() => (held = false));

  const resized = new ResizeObserver(() => {
    if (!layer.hidden) fit();
  });
  resized.observe(layer);
  const onKeyUp = (event: KeyboardEvent): void => {
    if (event.key === 'l' || event.key === 'L') release();
  };
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('blur', release);

  return {
    hold: () => change(() => (held = true)),
    release,
    // The button shows the laser as on, so a press then puts it away: also after a hold whose key-up never came.
    toggle: () =>
      change(() => {
        latched = !active();
        held = false;
      }),
    off: () =>
      change(() => {
        held = false;
        latched = false;
      }),
    active,
    clear,
    dispose: () => {
      stopFrames();
      resized.disconnect();
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', release);
      layer.remove();
    },
  };
};
