// The donut (documentation/specs/phase-4-data-technical.md AD-D2, AD-D7): at most `DATA_DONUT_SLICES_MAX` slices
// plus Other, a legend with each slice's share (so colour is never the only way to tell slices apart) and the total
// in the middle. Missing, zero and negative values are not drawn and are counted in a note. Pure.

import { DATA_DONUT_SLICES_MAX, DATA_LABEL_MAX } from '../../limits.ts';
import type { TraceRef } from '../types.ts';
import { cleanFormat, shiftGroup, type Box, type PartLayout } from './charts.ts';
import { formatValue, type FormatOptions } from './format.ts';
import { seriesSlot } from './palette.ts';
import { asText, FONT, LEGEND_LINE_H, layoutLegend, messageGroup, paint, textLine } from './prims.ts';
import { clampValue } from './ticks.ts';
import { cleanText } from './text-width.ts';
import type { DonutInput, PathCommand, SceneMark, ScenePrim, SceneSlot } from './types.ts';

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
  // A side legend fits the box's height; one below leaves the ring at least 28 px.
  const legendLines = side ? Math.floor(box.h / LEGEND_LINE_H) : Math.floor((box.h - 8 - 28) / LEGEND_LINE_H);
  const legendProbe = layoutLegend(entries, 0, 0, legendW, legendLines);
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

  const legend = side ? layoutLegend(entries, box.x + ringRoom.w + 12, box.y + Math.max(0, (box.h - legendProbe.height) / 2), legendW, legendLines) : layoutLegend(entries, box.x, box.y + ringRoom.h + 8, box.w, legendLines);
  items.push(legend.group);
  return { items, marks, notes, description, state: 'ok', measures: { series: slices.length, legendLines: legend.lines } };
}
