// A built-in widget as scene primitives (WP-W8): a card with its words and controls, drawn by the same primitives as
// everything else, so exports and check pictures show it too (a timer at its full length there, since its countdown
// lives only on the computer that started it). Words from the file go through the text layout like any item's.

import type { LayoutStyle, TextLayout } from '../fonts/layout.ts';
import type { BoardItem, RichText } from '../schema.ts';
import {
  CHECKLIST_TOP,
  checklistHeight,
  counterReading,
  formatClock,
  tasksOf,
  timerRunLabel,
  timerSecondsOf,
  WIDGET_PAD,
  WIDGET_ROW,
  widgetControls,
  widgetKind,
  widgetTitle,
  type TimerShown,
} from '../widgets.ts';
import type { Paint, SceneLook, ScenePrim, SceneText } from './build.ts';
import { checkMarkPath, roundedRectPath, type Box } from './shapes.ts';

export type WidgetDeps = {
  look: SceneLook;
  layout: (text: RichText, style: LayoutStyle, width: number | null) => TextLayout;
  /** The board page's items, for a counter. */
  items: () => readonly BoardItem[];
  /** This computer's countdown; absent in exports and before a timer is started. */
  timer?: TimerShown;
};

/** `box` is the drawn box: a checklist grows to hold its rows. */
export type WidgetPrims = { prims: ScenePrim[]; box: Box };

const clamp = (n: number, low: number, high: number): number => Math.min(high, Math.max(low, n));

export const widgetPrims = (item: BoardItem, frame: Box, deps: WidgetDeps): WidgetPrims | null => {
  const kind = widgetKind(item);
  if (kind === null) return null;
  const { look } = deps;
  const card = look.paint('white', 'section');
  const ink = look.inkOn(card);
  const quiet = look.placeholder.ink;
  const edge = look.edge !== undefined ? look.edge : look.paint('gray', 'section-line');
  const prims: ScenePrim[] = [];
  const tasks = kind === 'checklist' ? tasksOf(item) : [];
  const box: Box = kind === 'checklist' ? { ...frame, h: Math.max(frame.h, checklistHeight(tasks.length)) } : frame;
  prims.push({ kind: 'rect', ...box, radius: look.radius.section, fill: card, stroke: { paint: edge, width: look.lineWidth(1) }, ...(look.shadows ? { shadow: true } : {}) });

  const inside: ScenePrim[] = [];
  const text = (x: number, y: number, layout: TextLayout, paint: Paint): SceneText => ({ kind: 'text', x, y, layout, paint, linkPaint: look.link });
  /** A line or two centred across `area`, cut when longer. */
  const centred = (words: RichText, area: Box, style: LayoutStyle, paint: Paint): TextLayout => {
    const layout = deps.layout(words, { ...style, align: 'center', maxHeight: area.h }, Math.max(1, area.w));
    inside.push(text(area.x, area.y + Math.max(0, (area.h - layout.height) / 2), layout, paint));
    return layout;
  };
  const inner = { x: box.x + WIDGET_PAD, w: Math.max(1, box.w - WIDGET_PAD * 2) };

  if (kind === 'counter') {
    const title = widgetTitle(item);
    const reading = counterReading(deps.items(), item);
    const titleH = title === '' ? 0 : 24;
    const size = clamp(Math.min(box.h * 0.36, box.w * 0.3), 28, 72);
    const captionH = 36;
    const numberH = size * 1.3;
    let y = box.y + Math.max(8, (box.h - titleH - numberH - captionH) / 2);
    if (title !== '') centred(title, { x: inner.x, y, w: inner.w, h: titleH }, { font: 'sans', size: 16, bold: true }, ink);
    y += titleH;
    centred(String(reading.count), { x: inner.x, y, w: inner.w, h: numberH }, { font: 'sans', size, bold: true }, ink);
    centred(reading.caption, { x: inner.x, y: y + numberH, w: inner.w, h: captionH }, { font: 'sans', size: 13 }, quiet);
  } else if (kind === 'checklist') {
    const done = tasks.filter((task) => task.done).length;
    const tally = deps.layout(tasks.length === 0 ? '' : `${done} of ${tasks.length}`, { font: 'sans', size: 13 }, null);
    const titleWidth = Math.max(1, inner.w - tally.width - 8);
    const heading = deps.layout(widgetTitle(item) || 'Checklist', { font: 'sans', size: 17, bold: true, maxHeight: 24 }, titleWidth);
    inside.push(text(inner.x, box.y + 14, heading, ink));
    if (tasks.length > 0) inside.push(text(box.x + box.w - WIDGET_PAD - tally.width, box.y + 17, tally, quiet));
    const accent = look.paint('blue', 'line');
    if (tasks.length === 0) {
      const none = deps.layout('Nothing on the list yet', { font: 'sans', size: 14 }, inner.w);
      inside.push(text(inner.x, box.y + CHECKLIST_TOP + (WIDGET_ROW - none.height) / 2, none, quiet));
    }
    tasks.forEach((task, n) => {
      const top = box.y + CHECKLIST_TOP + n * WIDGET_ROW;
      const tick: Box = { x: inner.x, y: top + (WIDGET_ROW - 20) / 2, w: 20, h: 20 };
      if (task.done) {
        inside.push({ kind: 'path', commands: roundedRectPath(tick, 5), fill: accent });
        inside.push({ kind: 'path', commands: checkMarkPath(tick), stroke: { paint: card, width: 2.5 } });
      } else inside.push({ kind: 'path', commands: roundedRectPath(tick, 5), stroke: { paint: quiet, width: 1.5 } });
      const x = tick.x + tick.w + 10;
      const words: RichText = task.done ? { blocks: [{ type: 'p', runs: [{ t: task.text, s: true }] }] } : task.text;
      const line = deps.layout(words, { font: 'sans', size: 15, maxHeight: 40 }, Math.max(1, box.x + box.w - WIDGET_PAD - x));
      inside.push(text(x, top + Math.max(0, (WIDGET_ROW - line.height) / 2), line, task.done ? quiet : ink));
    });
  } else {
    const length = timerSecondsOf(item);
    const shown = deps.timer ?? { phase: 'idle' as const, seconds: length };
    const [run, reset] = widgetControls(item, box);
    const top = box.y + 10;
    const buttonsTop = run?.box.y ?? box.y + box.h - WIDGET_ROW - 12;
    const over = shown.phase === 'done';
    centred(over ? 'Time’s up' : widgetTitle(item) || (shown.phase === 'paused' ? 'Paused' : 'Timer'), { x: inner.x, y: top, w: inner.w, h: 22 }, { font: 'sans', size: 14, bold: over }, over ? look.paint('terracotta', 'text') : quiet);
    const room = Math.max(1, buttonsTop - top - 22 - 4);
    const size = clamp(Math.min(box.w * 0.22, room * 0.75), 20, 64);
    centred(formatClock(shown.seconds), { x: inner.x, y: top + 22, w: inner.w, h: room }, { font: 'mono', size, bold: true }, over ? look.paint('terracotta', 'text') : ink);
    for (const control of [run, reset]) {
      if (control === undefined) continue;
      const main = control.id === 'run';
      const fill = look.paint(main ? 'blue' : 'gray', 'shape');
      inside.push({ kind: 'path', commands: roundedRectPath(control.box, 8), fill, ...(look.edge !== undefined ? { stroke: { paint: look.edge, width: 1 } } : {}) });
      centred(main ? timerRunLabel(shown.phase) : 'Reset', control.box, { font: 'sans', size: 15, bold: main }, look.inkOn(fill));
    }
  }
  // A widget made very small keeps its words inside its card.
  prims.push({ kind: 'group-clip', ...box, prims: inside });
  return { prims, box };
};
