// The donut (documentation/specs/phase-4-data-technical.md AD-D2, AD-D7): at most `DATA_DONUT_SLICES_MAX` slices
// plus Other, a legend with each slice's share (so colour is never the only way to tell slices apart) and the total
// in the middle. Missing, zero and negative values are not drawn and are counted in a note. Pure.

import { DATA_DONUT_SLICES_MAX, DATA_LABEL_MAX } from '../../limits.ts';
import type { TraceRef } from '../types.ts';
import { cleanFormat, shiftGroup, type Box, type PartLayout } from './charts.ts';
import { formatValue, type FormatOptions } from './format.ts';
import { seriesSlot } from './palette.ts';
import { asText, ASCENT, FONT, LEGEND, LEGEND_LINE_H, messageGroup, paint, textLine, type LegendEntry } from './prims.ts';
import { clampValue } from './ticks.ts';
import { cleanText, textWidth } from './text-width.ts';
import type { DonutInput, PathCommand, SceneGroup, SceneMark, ScenePrim, SceneSlot } from './types.ts';

const TAU = Math.PI * 2;

const point = (cx: number, cy: number, r: number, angle: number): [number, number] => [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];

/** One ring slice from `a0` to `a1` (radians, clockwise from the top). A whole ring is two halves. */
const slicePath = (cx: number, cy: number, outer: number, inner: number, a0: number, a1: number): PathCommand[] => {
  if (a1 - a0 >= TAU - 1e-6) {
    const mid = a0 + Math.PI;
    return [...slicePath(cx, cy, outer, inner, a0, mid), ...slicePath(cx, cy, outer, inner, mid, a0 + TAU)];
  }
  const large: 0 | 1 = a1 - a0 > Math.PI ? 1 : 0;
  const [ox0, oy0] = point(cx, cy, outer, a0);
  const [ox1, oy1] = point(cx, cy, outer, a1);
  const [ix1, iy1] = point(cx, cy, inner, a1);
  const [ix0, iy0] = point(cx, cy, inner, a0);
  return [['M', ox0, oy0], ['A', outer, outer, 0, large, 1, ox1, oy1], ['L', ix1, iy1], ['A', inner, inner, 0, large, 0, ix0, iy0], ['Z']];
};

const grouped = (n: number, locale: string): string => {
  try {
    return new Intl.NumberFormat(locale).format(n);
  } catch {
    return String(n);
  }
};

/**
 * The donut's legend in `maxRows` rows of `LEGEND_LINE_H` (never more than fit). With `column` each entry has its own
 * row (the legend beside the ring); otherwise entries flow left to right and wrap at `width`. When entries are left
 * over, the list is clipped to the rows that fit minus one and "+N more" takes the last row on its own, so it never
 * sits on an entry. `lines` is the rows every entry would have needed, for the check's crowded-legend estimate.
 */
const donutLegend = (entries: readonly LegendEntry[], x: number, y: number, width: number, maxRows: number, column: boolean): { group: SceneGroup; height: number; lines: number } => {
  const size = FONT.legend;
  const lineH = LEGEND_LINE_H;
  const room = Math.max(0, width);
  const rowsMax = Math.max(0, Math.floor(Number.isFinite(maxRows) ? maxRows : 0));
  const natural = entries.map((e) => LEGEND.swatch + LEGEND.gap + Math.min(LEGEND.labelMax, textWidth(e.label, size)));
  const rows: number[][] = [];
  let used = 0;
  natural.forEach((w, i) => {
    if (rows.length === 0 || column || (used > 0 && used + w > room)) {
      rows.push([]);
      used = 0;
    }
    rows[rows.length - 1]?.push(i);
    used += w + LEGEND.between;
  });
  const children: SceneGroup['children'] = [];
  const empty = { group: { t: 'group', k: 'legend', children } satisfies SceneGroup, height: 0, lines: rows.length };
  if (rowsMax === 0 || room < LEGEND.swatch + LEGEND.gap + 8) return empty;

  const baseline = (top: number): number => top + (lineH - size) / 2 + size * ASCENT + 1;
  const draw = (row: number[], top: number, endAt: number): number => {
    let cx = 0;
    let count = 0;
    for (const i of row) {
      const entry = entries[i];
      if (entry === undefined) continue;
      const labelRoom = Math.max(0, Math.min(LEGEND.labelMax, endAt - cx - LEGEND.swatch - LEGEND.gap));
      if (labelRoom <= 0 && count > 0) break;
      const sx = x + cx;
      if (entry.line === true) children.push({ t: 'line', x1: sx, y1: top + lineH / 2, x2: sx + LEGEND.swatch, y2: top + lineH / 2, stroke: paint(entry.slot), width: 2 });
      else children.push({ t: 'rect', x: sx, y: top + (lineH - LEGEND.swatch) / 2, w: LEGEND.swatch, h: LEGEND.swatch, rx: 2, fill: paint(entry.slot) });
      const label = textLine(entry.label, sx + LEGEND.swatch + LEGEND.gap, baseline(top), labelRoom, { size, slot: 'text' });
      children.push(asText(label));
      // The next entry starts after what was really drawn (a cut label is shorter than its natural width).
      cx += LEGEND.swatch + LEGEND.gap + label.w + LEGEND.between;
      count += 1;
    }
    return count;
  };
  const more = (left: number, top: number, at: number): void => {
    const text = `+${left} more`;
    const start = Math.min(at, Math.max(0, room - textWidth(text, size)));
    children.push(asText(textLine(text, x + start, baseline(top), Math.max(0, room - start), { size, slot: 'muted' })));
  };

  let height = 0;
  if (rows.length <= rowsMax) {
    rows.forEach((row, r) => draw(row, y + r * lineH, room));
    height = rows.length * lineH;
  } else if (rowsMax >= 2) {
    // The last row is "+N more" on its own.
    let drawn = 0;
    rows.slice(0, rowsMax - 1).forEach((row, r) => {
      drawn += draw(row, y + r * lineH, room);
    });
    more(entries.length - drawn, y + (rowsMax - 1) * lineH, 0);
    height = rowsMax * lineH;
  } else {
    // One row: the entries that fit, then "+N more" after them on the same row.
    const first = rows[0] ?? [];
    const fits: number[] = [];
    let cx = 0;
    for (const i of first) {
      const w = natural[i] ?? 0;
      const after = entries.length - fits.length - 1;
      const reserve = after > 0 ? textWidth(`+${after} more`, size) + LEGEND.between : 0;
      if (cx + w + reserve > room) break;
      fits.push(i);
      cx += w + LEGEND.between;
    }
    const drawn = draw(fits, y, room);
    more(entries.length - drawn, y, cx);
    height = lineH;
  }
  return { group: { t: 'group', k: 'legend', children }, height, lines: rows.length };
};

export function layoutDonut(input: DonutInput, box: Box, o: FormatOptions): PartLayout {
  const format = cleanFormat(input.format);
  const notes: string[] = [];
  const raw = Array.isArray(input.slices) ? input.slices.filter((s) => typeof s === 'object' && s !== null) : [];
  type Slice = { label: string; value: number; slot: SceneSlot; other: boolean };
  const slices: Slice[] = [];
  let skipped = 0;
  let other = typeof input.other === 'number' && Number.isFinite(input.other) && input.other > 0 ? clampValue(input.other) : 0;
  raw.forEach((s, i) => {
    const v = s.value;
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
      skipped += 1;
      return;
    }
    if (slices.length >= DATA_DONUT_SLICES_MAX) {
      other = clampValue(other + v);
      return;
    }
    slices.push({ label: cleanText(s.label, DATA_LABEL_MAX) || `Slice ${i + 1}`, value: clampValue(v), slot: seriesSlot(slices.length), other: false });
  });
  if (raw.length - skipped > DATA_DONUT_SLICES_MAX) notes.push(`Showing ${DATA_DONUT_SLICES_MAX} slices; the other ${grouped(raw.length - skipped - DATA_DONUT_SLICES_MAX, o.locale)} are added to Other.`);
  if (skipped > 0) notes.push(`${grouped(skipped, o.locale)} ${skipped === 1 ? 'slice has' : 'slices have'} no value above zero and ${skipped === 1 ? "isn't" : "aren't"} drawn.`);
  if (other > 0) slices.push({ label: 'Other', value: other, slot: 'muted', other: true });
  const description = `Donut chart, ${slices.length} ${slices.length === 1 ? 'slice' : 'slices'}.`;
  // Shares are worked out on a scaled copy, so a sum of huge values never overflows.
  const biggest = Math.max(0, ...slices.map((s) => s.value));
  const total = slices.reduce((sum, s) => sum + s.value / (biggest || 1), 0) * (biggest || 1);
  const scaledTotal = slices.reduce((sum, s) => sum + s.value / (biggest || 1), 0);
  if (slices.length === 0 || !(scaledTotal > 0)) {
    return { items: [shiftGroup(messageGroup('No values to draw.', box.w, box.h), box)], marks: [], notes, description, state: 'empty', measures: { series: 0 } };
  }

  const shareText = (v: number): string => formatValue(v / (biggest || 1) / scaledTotal, { type: 'percent' }, o);
  const entries = slices.map((s) => ({ label: `${s.label} ${shareText(s.value)}`, slot: s.slot }));
  const side = box.w >= box.h * 1.6 + 120;
  const legendW = side ? Math.min(220, box.w - box.h - 12) : box.w;
  // A side legend fits the box's height (a column, one entry a row); one below flows in up to three rows and leaves the ring at least 28 px.
  const legendLines = side ? Math.floor(box.h / LEGEND_LINE_H) : Math.min(LEGEND.linesMax, Math.floor((box.h - 8 - 28) / LEGEND_LINE_H));
  const legendProbe = donutLegend(entries, 0, 0, legendW, legendLines, side);
  const ringRoom = side ? { w: box.w - legendW - 12, h: box.h } : { w: box.w, h: box.h - (legendProbe.height > 0 ? legendProbe.height + 8 : 0) };
  const outer = Math.max(0, Math.min(ringRoom.w, ringRoom.h) / 2 - 2);
  if (outer < 12) {
    return { items: [shiftGroup(messageGroup('Too small to draw.', box.w, box.h), box)], marks: [], notes, description, state: 'empty', measures: { series: slices.length } };
  }
  const inner = outer * 0.6;
  const cx = box.x + ringRoom.w / 2;
  const cy = box.y + ringRoom.h / 2;

  const plot: ScenePrim[] = [];
  const marks: SceneMark[] = [];
  let angle = -Math.PI / 2;
  for (const s of slices) {
    const sweep = (s.value / (biggest || 1) / scaledTotal) * TAU;
    const a1 = angle + sweep;
    const ref: TraceRef = { part: input.part, slot: 'point', key: { x: s.label.slice(0, 120) } };
    plot.push({ t: 'path', d: slicePath(cx, cy, outer, inner, angle, a1), fill: paint(s.slot), ref });
    const [mx, my] = point(cx, cy, (outer + inner) / 2, angle + sweep / 2);
    const m = Math.min(10, outer - inner);
    marks.push({ ref, x: mx - m / 2, y: my - m / 2, w: m, h: m, label: s.label, value: `${formatValue(s.value, format, o)} (${shareText(s.value)})` });
    angle = a1;
  }
  const items: ScenePrim[] = [{ t: 'group', k: 'plot', children: plot }];

  // The total in the middle, when the hole is big enough to read it.
  const totalText = formatValue(total, format, { ...o, compact: true });
  if (inner * 2 > 36) {
    const valueSize = Math.max(FONT.value, Math.min(20, inner * 0.5));
    const line = textLine(totalText, cx, cy + valueSize * 0.35, inner * 1.7, { size: valueSize, weight: 700, anchor: 'middle', slot: 'text' });
    const ref: TraceRef = { part: input.part, slot: 'value', key: {} };
    if (line.text !== '') {
      items.push({ t: 'group', k: 'value', children: [{ ...asText(line), ref }] });
      marks.push({ ref, x: cx - line.w / 2, y: cy - valueSize * 0.7, w: line.w, h: valueSize, label: 'Total', value: formatValue(total, format, o) });
    }
  }

  const legend = side ? donutLegend(entries, box.x + ringRoom.w + 12, box.y + Math.max(0, (box.h - legendProbe.height) / 2), legendW, legendLines, true) : donutLegend(entries, box.x, box.y + ringRoom.h + 8, box.w, legendLines, false);
  items.push(legend.group);
  return { items, marks, notes, description, state: 'ok', measures: { series: slices.length, legendLines: legend.lines } };
}
