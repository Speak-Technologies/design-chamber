// Small builders every data part layout shares (documentation/specs/phase-4-data-technical.md AD-D2): text lines cut
// to fit, the legend, the empty message, sizes. Pure.

import { fitLabelSet, fitText, keptChars, textWidth, type FittedText } from './text-width.ts';
import type { SceneGroup, SceneMeasures, ScenePaint, SceneSlot, SceneText, TextAnchor } from './types.ts';

/** Text sizes in CSS px. Nothing in a scene is drawn under `FONT_MIN` (the check flags under 10 px). */
export const FONT = Object.freeze({ title: 13, tick: 11, axisTitle: 11, legend: 12, value: 11, table: 12, compare: 13, message: 13, valueMax: 44, valueMin: 20 });
export const FONT_MIN = 10;
/** Line box as a multiple of the size. */
export const LINE = 1.3;
/** The share of the size above the baseline (cap and ascenders), for placing a baseline in a box. */
export const ASCENT = 0.78;
/** The legend's swatch side and gaps. */
export const LEGEND = Object.freeze({ swatch: 10, gap: 6, between: 14, linesMax: 3, labelMax: 160 });
/** Labels a cut leaves under this many characters make an axis unreadable (AD-D24 `data-axis-unreadable`). */
export const READABLE_CHARS = 4;

export const paint = (slot: SceneSlot, opacity?: number): ScenePaint => (opacity === undefined ? { slot } : { slot, opacity });

/**
 * One text line at `x`, baseline `y`, cut to `maxWidth` with an ellipsis. The anchor decides which side of `x` the
 * text grows from, and the caller keeps `maxWidth` inside the frame on that side. `fitted` is a cut already made for
 * this text and width (`fitLabelSet`), drawn as it is.
 */
export const textLine = (
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  opts: { size: number; weight?: 400 | 700; anchor?: TextAnchor; slot?: SceneSlot; fitted?: FittedText },
): SceneText & { kept: number } => {
  const weight = opts.weight ?? 400;
  const fitted = opts.fitted ?? fitText(text, maxWidth, opts.size, weight);
  return {
    t: 'text',
    x,
    y,
    text: fitted.text,
    full: fitted.full,
    cut: fitted.cut,
    size: opts.size,
    weight,
    anchor: opts.anchor ?? 'start',
    fill: paint(opts.slot ?? 'text'),
    w: fitted.w,
    kept: keptChars(fitted),
  };
};

/** Drops the layout-only `kept` count before a text goes into a scene. */
export const asText = (line: SceneText & { kept?: number }): SceneText => {
  const { kept: _kept, ...text } = line;
  return text;
};

export const emptyMeasures = (): SceneMeasures => ({ titleCut: false, legendLines: 0, axisUnreadable: false, valueClipped: false, columns: null, series: 0, minFontPx: FONT_MIN });

export type LegendEntry = { label: string; slot: SceneSlot; line?: boolean };

/** The height of one legend line. */
export const LEGEND_LINE_H = Math.ceil(FONT.legend * LINE) + 2;
/** A legend's cut name keeps this many characters where it can (as a category label does). */
export const LEGEND_MIN_CHARS = 6;
/** A chart's legend wraps to at most this many lines, so every series is named; past them it ends "+N more". */
export const CHART_LEGEND_LINES_MAX = 4;

/**
 * A chart's legend: entries flow left to right and wrap at `width`; at most `maxLines` lines (never more than
 * `CHART_LEGEND_LINES_MAX`) are drawn, the last ending with "+N more" only when entries are left. `lines` is how many
 * lines every entry would have needed, for the check's crowded-legend estimate and the plan's card height. The names
 * drawn are cut as one set (`fitLabelSet`), each in the room its end cut took, so no two read the same.
 */
export const layoutLegend = (entries: readonly LegendEntry[], x: number, y: number, width: number, maxLines: number = CHART_LEGEND_LINES_MAX): { group: SceneGroup; height: number; lines: number } => {
  const size = FONT.legend;
  const lineH = LEGEND_LINE_H;
  const room = Math.max(0, width);
  const linesMax = Math.min(CHART_LEGEND_LINES_MAX, Math.max(0, Math.floor(Number.isFinite(maxLines) ? maxLines : 0)));
  const widths = entries.map((e) => LEGEND.swatch + LEGEND.gap + Math.min(LEGEND.labelMax, textWidth(e.label, size)));
  let lines = entries.length === 0 ? 0 : 1;
  let used = 0;
  for (const w of widths) {
    if (used > 0 && used + w > room) {
      lines += 1;
      used = 0;
    }
    used += w + LEGEND.between;
  }
  const children: SceneGroup['children'] = [];
  if (linesMax === 0 || room < LEGEND.swatch + LEGEND.gap + 8) return { group: { t: 'group', k: 'legend', children }, height: 0, lines };
  let line = 0;
  let cx = 0;
  let drawn = 0;
  /** Where the entries drawn on the last line allowed end, so "+N more" follows them. */
  let lastLineEnd = 0;
  const baseline = (top: number): number => top + (lineH - size) / 2 + size * ASCENT + 1;
  // Each name's place in `children` (after its swatch), filled once the names are cut as a set.
  const placed: { at: number; label: string; x: number; y: number; room: number }[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const w = widths[i] ?? 0;
    if (entry === undefined) continue;
    if (cx > 0 && cx + w > room) {
      line += 1;
      cx = 0;
    }
    if (line >= linesMax) break;
    const left = entries.length - i - 1;
    const isLastLine = line === linesMax - 1;
    // Keep room for "+N more" on the last line when entries will be left over: not when the rest all fit on it.
    let restW = cx;
    for (let j = i; j < entries.length; j += 1) restW += (widths[j] ?? 0) + (j > i ? LEGEND.between : 0);
    const moreW = isLastLine && left > 0 && restW > room ? textWidth(`+${left} more`, size) + LEGEND.between : 0;
    if (isLastLine && left > 0 && cx > 0 && cx + w + moreW > room) break;
    const labelRoom = Math.max(0, Math.min(LEGEND.labelMax, room - cx - LEGEND.swatch - LEGEND.gap - moreW));
    const top = y + line * lineH;
    const sx = x + cx;
    if (entry.line === true) {
      children.push({ t: 'line', x1: sx, y1: top + lineH / 2, x2: sx + LEGEND.swatch, y2: top + lineH / 2, stroke: paint(entry.slot), width: 2 });
    } else {
      children.push({ t: 'rect', x: sx, y: top + (lineH - LEGEND.swatch) / 2, w: LEGEND.swatch, h: LEGEND.swatch, rx: 2, fill: paint(entry.slot) });
    }
    const fitted = fitText(entry.label, labelRoom, size);
    placed.push({ at: children.length, label: entry.label, x: sx + LEGEND.swatch + LEGEND.gap, y: baseline(top), room: fitted.cut ? fitted.w : labelRoom });
    children.push({ t: 'group', k: 'legend', children: [] });
    // The next entry starts after what is really drawn (a cut label is shorter than its natural width).
    cx += LEGEND.swatch + LEGEND.gap + fitted.w + LEGEND.between;
    if (isLastLine) lastLineEnd = cx;
    drawn += 1;
  }
  // The names cut as a set, each in the room its own cut took, so nothing moves.
  const cuts = fitLabelSet(placed.map((p) => ({ text: p.label, room: p.room })), size, LEGEND_MIN_CHARS, { set: entries.map((e) => e.label) }).fitted;
  placed.forEach((p, k) => {
    children[p.at] = asText(textLine(p.label, p.x, p.y, p.room, { size, slot: 'text', fitted: cuts[k] }));
  });
  const rest = entries.length - drawn;
  if (rest > 0) {
    const lastLine = Math.min(line, linesMax - 1);
    const label = `+${rest} more`;
    // After the last line's entries (its room was kept for it), even when the next entry broke to a line past it.
    const at = Math.min(lastLineEnd, Math.max(0, room - textWidth(label, size)));
    children.push(asText(textLine(label, x + at, baseline(y + lastLine * lineH), Math.max(0, room - at), { size, slot: 'muted' })));
  }
  const usedLines = entries.length === 0 ? 0 : Math.min(linesMax, line + 1);
  return { group: { t: 'group', k: 'legend', children }, height: usedLines * lineH, lines };
};

/** One centred muted line, for a part with nothing to draw. */
export const messageGroup = (message: string, width: number, height: number): SceneGroup => {
  const size = FONT.message;
  const line = textLine(message, width / 2, height / 2 + size * 0.35, Math.max(0, width - 16), { size, anchor: 'middle', slot: 'muted' });
  return { t: 'group', k: 'message', children: [asText(line)] };
};
