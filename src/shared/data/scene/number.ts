// The headline number (documentation/specs/phase-4-data-technical.md AD-D2, AD-D14, AD-D24): the value as large as
// fits (a fixed ladder of sizes, so it is stable), the comparison as a signed change with an arrow and its label
// (coloured good or bad by `goodWhen`, never by colour alone), an optional target with a progress bar and an
// optional sparkline. A missing value writes "n/a", never 0. A value that does not fit at the smallest size is cut
// with an ellipsis and marked for the check's `data-number-clipped`. Pure.

import { DATA_CHART_POINTS_MAX, DATA_LABEL_MAX } from '../../limits.ts';
import type { TraceRef } from '../types.ts';
import { cleanFormat, sparkPath, type Box, type PartLayout } from './charts.ts';
import { formatChange, formatValue, NA, type FormatOptions } from './format.ts';
import { asText, ASCENT, FONT, LINE, paint, textLine } from './prims.ts';
import { linearScale } from './scale.ts';
import { clampValue } from './ticks.ts';
import { cleanText, textWidth } from './text-width.ts';
import type { NumberInput, SceneMark, ScenePrim, SceneSlot } from './types.ts';

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? clampValue(v) : null);

/** The size ladder for the value: each step 0.9 of the one before, from `max` down to `FONT.valueMin`. */
export const valueLadder = (max: number): number[] => {
  const out: number[] = [];
  for (let size = Math.max(FONT.valueMin, Math.min(FONT.valueMax, max)); size > FONT.valueMin; size = Math.floor(size * 0.9)) out.push(size);
  out.push(FONT.valueMin);
  return out;
};

export function layoutNumber(input: NumberInput, box: Box, o: FormatOptions): PartLayout {
  const format = cleanFormat(input.format);
  const value = num(input.value);
  const items: ScenePrim[] = [];
  const marks: SceneMark[] = [];
  const notes: string[] = [];
  const valueText = formatValue(value, format, o);
  const width = Math.max(0, box.w);

  // What fits, top to bottom: the value, then the compare line, the target and the sparkline as room allows.
  const compareH = Math.ceil(FONT.compare * LINE);
  const targetH = Math.ceil(FONT.value * LINE) + 8;
  const sparkMin = 24;
  const compare = input.compare !== null && typeof input.compare === 'object' ? input.compare : null;
  const target = input.target !== null && typeof input.target === 'object' ? input.target : null;
  const sparkValues = input.sparkline !== null && typeof input.sparkline === 'object' && Array.isArray(input.sparkline.values) ? input.sparkline.values.slice(0, DATA_CHART_POINTS_MAX).map(num) : null;
  if (sparkValues !== null && input.sparkline !== null && input.sparkline !== undefined && input.sparkline.values.length > DATA_CHART_POINTS_MAX) {
    notes.push(`The sparkline shows the first ${DATA_CHART_POINTS_MAX} points.`);
  }

  const valueMax = Math.min(FONT.valueMax, Math.max(FONT.valueMin, box.h * 0.5));
  let room = box.h - Math.ceil(valueMax * 1.15) - 2;
  const showCompare = compare !== null && room >= compareH;
  if (showCompare) room -= compareH;
  const showTarget = target !== null && room >= targetH;
  if (showTarget) room -= targetH;
  const showSpark = sparkValues !== null && sparkValues.some((v) => v !== null) && room >= sparkMin + 4;

  // The value, as large as fits.
  let size: number = FONT.valueMin;
  for (const step of valueLadder(valueMax)) {
    if (textWidth(valueText, step, 700) <= width) {
      size = step;
      break;
    }
  }
  const valueLine = textLine(valueText, box.x, box.y + size * ASCENT + 2, width, { size, weight: 700, slot: value === null ? 'muted' : 'text' });
  const valueClipped = valueLine.cut;
  const valueRef: TraceRef = { part: input.part, slot: 'value', key: {} };
  if (valueLine.text !== '') {
    items.push({ t: 'group', k: 'value', children: [{ ...asText(valueLine), ref: valueRef }] });
  }
  const title = cleanText(input.title, DATA_LABEL_MAX);
  marks.push({ ref: valueRef, x: box.x, y: box.y, w: Math.min(width, Math.max(1, valueLine.w)), h: Math.min(box.h, size * 1.15), label: title, value: valueText });
  let y = box.y + Math.ceil(size * 1.15) + 2;

  if (showCompare && compare !== null) {
    const base = num(compare.value);
    const label = cleanText(compare.label, DATA_LABEL_MAX);
    const change = formatChange(value, base, o.locale);
    const goodWhen = compare.goodWhen === 'down' ? 'down' : 'up';
    let slot: SceneSlot = 'muted';
    let text = `${NA} vs ${label}`;
    if (change !== null) {
      const arrow = change.sign > 0 ? '▲' : change.sign < 0 ? '▼' : '';
      // `up` is the good colour and `down` the bad one, whichever way the number moved.
      const good = change.sign === 0 ? null : (change.sign > 0) === (goodWhen === 'up');
      slot = good === null ? 'muted' : good ? 'up' : 'down';
      text = `${arrow === '' ? '' : `${arrow} `}${change.text} vs ${label}`;
    }
    const line = textLine(text, box.x, y + FONT.compare * ASCENT, width, { size: FONT.compare, slot });
    const ref: TraceRef = { part: input.part, slot: 'compare', key: {} };
    if (line.text !== '') items.push({ t: 'group', k: 'value', children: [{ ...asText(line), ref }] });
    marks.push({ ref, x: box.x, y, w: Math.min(width, Math.max(1, line.w)), h: compareH, label: label === '' ? 'Compared' : label, value: formatValue(base, format, o) });
    y += compareH;
  }

  if (showTarget && target !== null) {
    const goal = num(target.value);
    const label = cleanText(target.label ?? '', DATA_LABEL_MAX) || 'Target';
    const share = value !== null && goal !== null && goal !== 0 ? value / goal : null;
    const shareText = share === null || !Number.isFinite(share) ? '' : ` (${formatValue(share, { type: 'percent' }, o)})`;
    const line = textLine(`${label}: ${formatValue(goal, format, o)}${shareText}`, box.x, y + FONT.value * ASCENT, width, { size: FONT.value, slot: 'muted' });
    const ref: TraceRef = { part: input.part, slot: 'target', key: {} };
    if (line.text !== '') items.push({ t: 'group', k: 'value', children: [{ ...asText(line), ref }] });
    const barY = y + Math.ceil(FONT.value * LINE) + 2;
    const filled = share === null || !Number.isFinite(share) ? 0 : Math.min(1, Math.max(0, share));
    items.push({ t: 'group', k: 'plot', children: [
      { t: 'rect', x: box.x, y: barY, w: width, h: 4, rx: 2, fill: paint('grid') },
      { t: 'rect', x: box.x, y: barY, w: width * filled, h: 4, rx: 2, fill: paint('series-1'), ref },
    ] });
    marks.push({ ref, x: box.x, y, w: Math.min(width, Math.max(1, line.w)), h: targetH, label, value: formatValue(goal, format, o) });
    y += targetH;
  }

  if (showSpark && sparkValues !== null) {
    const sparkBox: Box = { x: box.x, y: y + 4, w: width, h: Math.max(0, box.y + box.h - y - 4) };
    const present = sparkValues.filter((v): v is number => v !== null);
    const lo = Math.min(...present);
    const hi = Math.max(...present);
    const pad = 3;
    const ys = linearScale(lo, hi, sparkBox.y + sparkBox.h - pad, sparkBox.y + pad);
    const n = sparkValues.length;
    const step = n > 1 ? (sparkBox.w - pad * 2) / (n - 1) : 0;
    const drawn = sparkPath(input.part, { name: title, values: sparkValues, slot: 'series-1' }, (i) => (n > 1 ? sparkBox.x + pad + i * step : sparkBox.x + sparkBox.w / 2), ys, sparkBox, pad, null, o);
    items.push(...drawn.items);
    marks.push(...drawn.marks);
  }

  return { items, marks, notes, description: value === null ? 'Headline number, no value.' : 'Headline number.', state: 'ok', measures: { valueClipped, series: 0 } };
}
