// The headline number (documentation/specs/phase-4-data-technical.md AD-D2, AD-D14, AD-D24): the value as large as
// fits (a fixed ladder of sizes, so it is stable), the comparison as a signed change with an arrow and its label
// (coloured good or bad by `goodWhen`, never by colour alone), an optional target with a progress bar and an
// optional sparkline. A missing value writes "n/a", never 0. A value never ends in an ellipsis: it steps down the size
// ladder to `FONT.valueMin`, then is written compact (€284.5M) at the largest size that fits, then compact below
// `FONT.valueMin` as far as `FONT_MIN` (a long unit); its mark always holds the whole figure. Only a value that fits
// at none of those is cut, and marked for the check's `data-number-clipped`. A compare that can't be worked out says
// why in words under the n/a line. Pure.

import { DATA_CHART_POINTS_MAX, DATA_LABEL_MAX } from '../../limits.ts';
import type { TraceRef } from '../types.ts';
import { cleanFormat, sparkPath, type Box, type PartLayout } from './charts.ts';
import { formatChange, formatValue, NA, type FormatOptions } from './format.ts';
import { asText, ASCENT, FONT, FONT_MIN, LINE, paint, textLine } from './prims.ts';
import { linearScale } from './scale.ts';
import { clampValue } from './ticks.ts';
import { cleanText, textWidth } from './text-width.ts';
import type { NumberInput, SceneMark, ScenePrim, SceneSlot } from './types.ts';

/** A reason is one plain sentence; longer ones are cut before drawing. */
const REASON_MAX = 200;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? clampValue(v) : null);

/** The size ladder for the value: each step 0.9 of the one before, from `max` down to `FONT.valueMin`. */
export const valueLadder = (max: number): number[] => {
  const out: number[] = [];
  for (let size = Math.max(FONT.valueMin, Math.min(FONT.valueMax, max)); size > FONT.valueMin; size = Math.floor(size * 0.9)) out.push(size);
  out.push(FONT.valueMin);
  return out;
};

/**
 * Why a compare can't be worked out, in words, when the engine gave none: the base was 0 ("last month was 0") or is
 * missing ("no value last month"). Nothing when the number itself is missing (the card already says n/a).
 */
const missingWords = (value: number | null, base: number | null, label: string): string => {
  if (value === null) return '';
  if (base === 0) return `${label === '' ? 'the compared value' : label} was 0`;
  if (base === null) return label === '' ? 'no compared value' : `no value ${label}`;
  return '';
};

/** The compare line's words: the change (or n/a), what it is compared with, its colour slot and the reason when missing. */
const compareWords = (compare: NonNullable<NumberInput['compare']>, value: number | null, o: FormatOptions): { text: string; parts: string[]; slot: SceneSlot; reason: string } => {
  const label = cleanText(compare.label, DATA_LABEL_MAX);
  const base = num(compare.value);
  const change = formatChange(value, base, o.locale);
  const goodWhen = compare.goodWhen === 'down' ? 'down' : 'up';
  if (change === null) {
    // The engine's own sentence wins; else the words for the two cases that have an answer.
    const given = cleanText(typeof compare.reason === 'string' ? compare.reason : '', REASON_MAX);
    return { text: `${NA} vs ${label}`, parts: [NA, `vs ${label}`], slot: 'muted', reason: given !== '' ? given : missingWords(value, base, label) };
  }
  const arrow = change.sign > 0 ? '▲' : change.sign < 0 ? '▼' : '';
  // `up` is the good colour and `down` the bad one, whichever way the number moved.
  const good = change.sign === 0 ? null : (change.sign > 0) === (goodWhen === 'up');
  const head = `${arrow === '' ? '' : `${arrow} `}${change.text}`;
  return { text: `${head} vs ${label}`, parts: [head, `vs ${label}`], slot: good === null ? 'muted' : good ? 'up' : 'down', reason: '' };
};

/** The least a value steps down to so its compare line can take two lines. */
const VALUE_FLOOR = 24;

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

  // The compare line: one line when it fits the width whole; two (the change, then "vs <label>") when it does not and
  // the box has room for both; a missing compare also draws its reason in words when there is one and room for it.
  const cmp = compare === null ? null : compareWords(compare, value, o);
  let valueMax = Math.min(FONT.valueMax, Math.max(FONT.valueMin, box.h * 0.5));
  const reasonH = Math.ceil(FONT.value * LINE);
  // A short card (a phone's row of two numbers): the value steps down, to no less than VALUE_FLOOR, so a compare too
  // wide for one line gets its second line instead of being cut to "…", and a missing compare keeps its reason.
  if (cmp !== null) {
    const twoLines = cmp.parts.length === 2 && textWidth(cmp.text, FONT.compare) > width;
    const needs = compareH * (twoLines ? 2 : 1) + (cmp.reason !== '' ? reasonH : 0);
    const fits = Math.floor(Math.floor(box.h - 2 - needs) / 1.15);
    if ((twoLines || cmp.reason !== '') && fits < valueMax && fits >= VALUE_FLOOR) valueMax = fits;
  }
  let room = box.h - Math.ceil(valueMax * 1.15) - 2;
  let compareLines = 0;
  let showReason = false;
  if (cmp !== null && room >= compareH) {
    compareLines = cmp.parts.length === 2 && room >= compareH * 2 && textWidth(cmp.text, FONT.compare) > width ? 2 : 1;
    room -= compareH * compareLines;
    showReason = cmp.reason !== '' && room >= reasonH;
    if (showReason) room -= reasonH;
  }
  const showTarget = target !== null && room >= targetH;
  if (showTarget) room -= targetH;
  const showSpark = sparkValues !== null && sparkValues.some((v) => v !== null) && room >= sparkMin + 4;

  // The value, as large as fits: the whole figure down the ladder to FONT.valueMin, then the compact one (it always has
  // fewer characters) down the same ladder, then compact below FONT.valueMin for a figure with a long unit.
  const compactText = formatValue(value, format, { ...o, compact: true });
  const fitted = ((): { text: string; size: number } | null => {
    const ladder = valueLadder(valueMax);
    const below: number[] = [];
    for (let s = FONT.valueMin - 1; s >= FONT_MIN; s -= 1) below.push(s);
    const tries: { text: string; sizes: number[] }[] = [{ text: valueText, sizes: ladder }];
    if (compactText !== valueText) tries.push({ text: compactText, sizes: [...ladder, ...below] });
    else tries[0] = { text: valueText, sizes: [...ladder, ...below] };
    for (const t of tries) {
      const size = t.sizes.find((step) => textWidth(t.text, step, 700) <= width);
      if (size !== undefined) return { text: t.text, size };
    }
    return null;
  })();
  const size = fitted?.size ?? FONT.valueMin;
  const valueLine = textLine(fitted?.text ?? valueText, box.x, box.y + size * ASCENT + 2, width, { size, weight: 700, slot: value === null ? 'muted' : 'text' });
  const valueClipped = valueLine.cut;
  const valueRef: TraceRef = { part: input.part, slot: 'value', key: {} };
  if (valueLine.text !== '') {
    items.push({ t: 'group', k: 'value', children: [{ ...asText(valueLine), ref: valueRef }] });
  }
  const title = cleanText(input.title, DATA_LABEL_MAX);
  marks.push({ ref: valueRef, x: box.x, y: box.y, w: Math.min(width, Math.max(1, valueLine.w)), h: Math.min(box.h, size * 1.15), label: title, value: valueText });
  let y = box.y + Math.ceil(size * 1.15) + 2;

  if (compareLines > 0 && cmp !== null && compare !== null) {
    const base = num(compare.value);
    const label = cleanText(compare.label, DATA_LABEL_MAX);
    const ref: TraceRef = { part: input.part, slot: 'compare', key: {} };
    const lines: ScenePrim[] = [];
    let drawnW = 1;
    const write = (text: string, top: number, size: number, slot: SceneSlot): void => {
      const line = textLine(text, box.x, top + size * ASCENT, width, { size, slot });
      if (line.text === '') return;
      lines.push({ ...asText(line), ref });
      drawnW = Math.max(drawnW, line.w);
    };
    if (compareLines === 2) {
      write(cmp.parts[0] ?? '', y, FONT.compare, cmp.slot);
      write(cmp.parts[1] ?? '', y + compareH, FONT.compare, cmp.slot);
    } else write(cmp.text, y, FONT.compare, cmp.slot);
    let h = compareH * compareLines;
    if (showReason) {
      write(cmp.reason, y + h, FONT.value, 'muted');
      h += reasonH;
    }
    if (lines.length > 0) items.push({ t: 'group', k: 'value', children: lines });
    marks.push({ ref, x: box.x, y, w: Math.min(width, drawnW), h, label: label === '' ? 'Compared' : label, value: formatValue(base, format, o) });
    y += h;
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
