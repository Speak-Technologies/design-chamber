// Gaps while Alt is held (documentation/specs/borrowed-features.md, item 4, on a board): with something selected, the
// distances to the item under the pointer are drawn on the board in board units; over one item that holds the other,
// the inset on each side. Over the selection itself, the insets to the section it is in. Drawn only, nothing is saved.
// Nothing shows while words are being written: in the board's text editor or any text field.

import { measure } from '../model/measure-model.ts';
import { frameAabb, unionBox, type Box, type Point } from '../model/board/geometry.ts';
import type { DistanceLine } from '../model/snap-model.ts';
import { isTyping } from './input/pointer-input.ts';
import type { OrganiseHost, OrganisePart } from './organise-host.ts';
import { readChromeTheme } from './render/chrome-theme.ts';

const LABEL_FONT = '600 11px system-ui, sans-serif';
/** The end ticks of a line, half their length, screen px. */
const TICK = 4;

export const mountGaps = (host: OrganiseHost): OrganisePart => {
  const { view } = host;
  const surface = view.element;
  const doc = surface.ownerDocument;
  const win = doc.defaultView ?? window;
  let held = false;
  /** Where the pointer rests on the board, surface px; null off it or with a button down. */
  let at: Point | null = null;
  let lines: DistanceLine[] = [];

  const boxOf = (id: string): Box | null => {
    const frame = view.itemFrame(id);
    return frame === undefined ? null : frameAabb(frame);
  };

  /** The board's text editor is open (its bar may have the keyboard), or a text field anywhere has it. */
  const writing = (): boolean => isTyping(doc.activeElement) || view.domLayer.querySelector('.dc-wb-editor') !== null;

  const find = (): DistanceLine[] => {
    if (!held || at === null || view.tool() !== 'select' || writing()) return [];
    const picked = host.selection();
    const from = unionBox(picked.flatMap((id) => boxOf(id) ?? []));
    const hit = from === null ? null : view.hitTest(at);
    if (from === null || hit === null) return [];
    let id: string | undefined = hit.id;
    if (picked.includes(id)) {
      const holder = view.item(id)?.in;
      id = typeof holder === 'string' && view.item(holder)?.type === 'section' ? holder : undefined;
    }
    const to = id === undefined ? null : boxOf(id);
    return to === null ? [] : measure(from, to);
  };

  const refresh = (): void => {
    const next = find();
    const was = lines.map((line) => JSON.stringify(line)).join();
    lines = next;
    if (next.map((line) => JSON.stringify(line)).join() === was) return;
    if (next.length === 0) delete surface.dataset.gaps;
    else surface.dataset.gaps = next.map((line) => line.value).join(',');
    view.requestOverlay();
  };

  const draw = (ctx: CanvasRenderingContext2D): void => {
    if (lines.length === 0) return;
    const theme = readChromeTheme(doc.documentElement, win);
    ctx.save();
    ctx.lineWidth = 1;
    ctx.font = LABEL_FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const line of lines) {
      const a = view.toScreen({ x: line.x1, y: line.y1 });
      const b = view.toScreen({ x: line.x2, y: line.y2 });
      const flat = line.y1 === line.y2;
      ctx.strokeStyle = theme.accent;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      for (const end of [a, b]) {
        ctx.moveTo(end.x - (flat ? 0 : TICK), end.y - (flat ? TICK : 0));
        ctx.lineTo(end.x + (flat ? 0 : TICK), end.y + (flat ? TICK : 0));
      }
      ctx.stroke();
      const text = String(line.value);
      const w = ctx.measureText(text).width + 8;
      const x = (a.x + b.x) / 2 + (flat ? 0 : w / 2 + 4);
      const y = (a.y + b.y) / 2 - (flat ? 11 : 0);
      ctx.fillStyle = theme.surface;
      ctx.fillRect(x - w / 2, y - 8, w, 16);
      ctx.strokeRect(x - w / 2, y - 8, w, 16);
      ctx.fillStyle = theme.accent;
      ctx.fillText(text, x, y);
    }
    ctx.restore();
  };

  const onPointer = (event: PointerEvent): void => {
    const box = surface.getBoundingClientRect();
    held = event.altKey;
    at = event.pointerType === 'touch' || event.buttons !== 0 ? null : { x: event.clientX - box.left, y: event.clientY - box.top };
    refresh();
  };
  const onLeave = (): void => {
    at = null;
    refresh();
  };
  const onKey = (event: KeyboardEvent): void => {
    if (isTyping(event.target)) {
      held = false;
      refresh();
      return;
    }
    // Any other key ends it: Alt+arrow moves between shapes.
    held = event.type === 'keydown' ? event.key === 'Alt' : event.key === 'Alt' ? false : held;
    const had = lines.length > 0;
    refresh();
    // A bare Alt opens the browser's menu on some systems.
    if (event.key === 'Alt' && (had || lines.length > 0)) event.preventDefault();
  };
  const onBlur = (): void => {
    held = false;
    refresh();
  };

  surface.addEventListener('pointermove', onPointer);
  surface.addEventListener('pointerdown', onPointer);
  surface.addEventListener('pointerleave', onLeave);
  win.addEventListener('keydown', onKey, true);
  win.addEventListener('keyup', onKey, true);
  win.addEventListener('blur', onBlur);
  const stop = view.addOverlay?.(draw);

  return {
    update: refresh,
    // The board can move under a pointer that rests.
    follow: refresh,
    dispose: () => {
      surface.removeEventListener('pointermove', onPointer);
      surface.removeEventListener('pointerdown', onPointer);
      surface.removeEventListener('pointerleave', onLeave);
      win.removeEventListener('keydown', onKey, true);
      win.removeEventListener('keyup', onKey, true);
      win.removeEventListener('blur', onBlur);
      stop?.();
      delete surface.dataset.gaps;
    },
  };
};
