// The donut (documentation/specs/phase-4-data-technical.md AD-D2, AD-D7): at most eight slices in all (the palette's
// eight slots, so no colour repeats): the seven largest and, when there are more, the smallest grouped as one muted
// "Other (N groups)" whose mark names its members; a legend with each slice's share (so colour is never the only way
// to tell slices apart) and the total in the middle, which shrinks and then goes compact but never ends in an
// ellipsis. Missing, zero and negative values are not drawn and are counted in a note. Pure.

import { DATA_DONUT_SLICES_MAX, DATA_LABEL_MAX } from '../../limits.ts';
import type { TraceRef } from '../types.ts';
import { cleanFormat, shiftGroup, type Box, type PartLayout } from './charts.ts';
import { formatValue, safeLocale, safeTimeZone, type FormatOptions } from './format.ts';
import { seriesSlot } from './palette.ts';
import { asText, ASCENT, FONT, LEGEND, LEGEND_LINE_H, LEGEND_MIN_CHARS, messageGroup, paint, textLine, type LegendEntry } from './prims.ts';
import { clampValue } from './ticks.ts';
import { FIT_SLACK, cleanText, fitLabelSet, textWidth } from './text-width.ts';
import { SERIES_SLOTS, type DonutInput, type PathCommand, type SceneGroup, type SceneMark, type ScenePrim, type SceneSlot } from './types.ts';

const TAU = Math.PI * 2;

/** Slices drawn in all: one per series slot, so a colour never repeats in one chart. */
const SLICES_SHOWN = SERIES_SLOTS.length;
/** Members of Other a mark names before "and N more", and the characters of one member's name. */
const MEMBERS_LISTED = 4;
const MEMBER_NAME_MAX = 28;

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
 * A donut's legend names this many entries (eight and Other) before "+N more". A donut draws eight slices at most,
 * so every one is named.
 */
export const DONUT_LEGEND_MAX = 9;
/** The least ring (its outer diameter, CSS px) the plan grows a card for: a legend never squeezes it under this. */
export const DONUT_RING_MIN = 120;
/** The ring's square is its diameter plus this (2 px each side). */
const RING_PAD = 4;
/** In a picture too short for every entry, the ring keeps this square, or half the height up to the minimum ring. */
const RING_FLOOR = 32;
/** Between the ring and a legend under it, and beside it. */
const BELOW_GAP = 8;
const SIDE_GAP = 12;
/** The widest a legend beside the ring gets, and an entry's label in it: room for a long name and its share. */
const SIDE_LEGEND_MAX = 220;
const LABEL_MAX = SIDE_LEGEND_MAX - LEGEND.swatch - LEGEND.gap;

/**
 * A legend entry: `label` is its name and share together (its natural width), `name` and `share` the two parts (only
 * the name is ever cut); `other` marks the Other slice, which is always named and always last.
 */
type DonutEntry = LegendEntry & { name: string; share: string; other: boolean };

/**
 * An entry's natural width: swatch, gap and its label (up to `LABEL_MAX`), with the `FIT_SLACK` a label set keeps
 * free, so a label given its natural width is drawn whole.
 */
const entryWidth = (e: LegendEntry): number => LEGEND.swatch + LEGEND.gap + Math.min(LABEL_MAX, textWidth(e.label, FONT.legend) / (1 - FIT_SLACK));

/** The first `k` entries in order, Other (the last entry) always among them when it is there. */
const pickShown = (entries: readonly DonutEntry[], k: number): number[] => {
  const n = entries.length;
  const count = Math.max(0, Math.min(n, k));
  if (count === n) return entries.map((_, i) => i);
  if (count === 0) return [];
  const all = Array.from({ length: count }, (_, i) => i);
  return entries[n - 1]?.other === true ? [...all.slice(0, count - 1), n - 1] : all;
};

/** Where each legend entry goes: a grid of `columns` (row by row), or one row of natural widths when only one fits. */
type LegendPlan = {
  cells: { entry: number; row: number; x: number; room: number }[];
  more: { left: number; row: number; x: number; room: number } | null;
  /** Rows drawn, "+N more" included. */
  rows: number;
  /** Entries named. */
  shown: number;
};

/**
 * The donut's legend in at most `maxRows` rows of `LEGEND_LINE_H`, `columns` across `width`. Every entry is named
 * (up to `DONUT_LEGEND_MAX`) when the rows allow; otherwise the rows that fit less one are filled, Other kept last,
 * and "+N more" takes the last row on its own, so it never sits on an entry. With a single row, entries sit side by
 * side at their own widths and "+N more" follows them.
 */
const planLegend = (entries: readonly DonutEntry[], width: number, columns: number, maxRows: number): LegendPlan => {
  const n = entries.length;
  const room = Math.max(0, width);
  const rowsMax = Math.max(0, Math.floor(Number.isFinite(maxRows) ? maxRows : 0));
  if (n === 0 || rowsMax === 0 || room < LEGEND.swatch + LEGEND.gap + 8) return { cells: [], more: null, rows: 0, shown: 0 };
  const cols = Math.max(1, Math.floor(columns));
  const colW = cols === 1 ? room : (room - (cols - 1) * LEGEND.between) / cols;
  const labelRoom = Math.max(0, Math.min(LABEL_MAX, colW - LEGEND.swatch - LEGEND.gap));
  const grid = (shown: readonly number[]): LegendPlan['cells'] => shown.map((entry, j) => ({ entry, row: Math.floor(j / cols), x: (j % cols) * (colW + LEGEND.between), room: labelRoom }));
  const named = Math.min(n, DONUT_LEGEND_MAX);
  const rowsAll = Math.ceil(named / cols) + (named < n ? 1 : 0);
  if (rowsAll <= rowsMax) {
    const shown = pickShown(entries, named);
    const left = n - shown.length;
    return { cells: grid(shown), more: left > 0 ? { left, row: rowsAll - 1, x: 0, room } : null, rows: rowsAll, shown: shown.length };
  }
  if (rowsMax >= 2) {
    const shown = pickShown(entries, (rowsMax - 1) * cols);
    return { cells: grid(shown), more: { left: n - shown.length, row: rowsMax - 1, x: 0, room }, rows: rowsMax, shown: shown.length };
  }
  // One row: as many entries as fit beside "+N more".
  const widths = entries.map(entryWidth);
  for (let k = named; k >= 0; k -= 1) {
    const shown = pickShown(entries, k);
    const left = n - shown.length;
    const cells: LegendPlan['cells'] = [];
    let x = 0;
    for (const entry of shown) {
      const w = widths[entry] ?? 0;
      cells.push({ entry, row: 0, x, room: Math.max(0, Math.min(LABEL_MAX, room - x - LEGEND.swatch - LEGEND.gap, w - LEGEND.swatch - LEGEND.gap)) });
      x += w + LEGEND.between;
    }
    const moreW = left > 0 ? textWidth(`+${left} more`, FONT.legend) : 0;
    const used = left > 0 ? x + moreW : x - LEGEND.between;
    if (used <= room + 0.01 || k === 0) {
      const at = Math.max(0, Math.min(x, room - moreW));
      return { cells, more: left > 0 ? { left, row: 0, x: at, room: Math.max(0, room - at) } : null, rows: 1, shown: shown.length };
    }
  }
  return { cells: [], more: null, rows: 0, shown: 0 };
};

/**
 * The legend drawn from its plan, its top left at `x`, `y`. The names are cut as one set (`fitLabelSet`) against
 * `names`, every slice's name (those grouped as Other too), so no kept name could stand for another slice's, and each
 * share is drawn whole after its name.
 */
const drawLegend = (entries: readonly DonutEntry[], names: readonly string[], plan: LegendPlan, x: number, y: number): SceneGroup => {
  const size = FONT.legend;
  const lineH = LEGEND_LINE_H;
  const baseline = (top: number): number => top + (lineH - size) / 2 + size * ASCENT + 1;
  const children: SceneGroup['children'] = [];
  const cuts = fitLabelSet(plan.cells.map((cell) => ({ text: entries[cell.entry]?.name ?? '', value: entries[cell.entry]?.share ?? '', room: cell.room })), size, LEGEND_MIN_CHARS, { set: [...names, ...entries.map((e) => e.name)] }).fitted;
  for (const [k, cell] of plan.cells.entries()) {
    const entry = entries[cell.entry];
    if (entry === undefined) continue;
    const top = y + cell.row * lineH;
    const sx = x + cell.x;
    children.push({ t: 'rect', x: sx, y: top + (lineH - LEGEND.swatch) / 2, w: LEGEND.swatch, h: LEGEND.swatch, rx: 2, fill: paint(entry.slot) });
    children.push(asText(textLine(entry.label, sx + LEGEND.swatch + LEGEND.gap, baseline(top), cell.room, { size, slot: 'text', fitted: cuts[k] })));
  }
  if (plan.more !== null) children.push(asText(textLine(`+${plan.more.left} more`, x + plan.more.x, baseline(y + plan.more.row * lineH), plan.more.room, { size, slot: 'muted' })));
  return { t: 'group', k: 'legend', children };
};

/** How the ring and its legend share a box: the legend beside the ring (one column) or under it (a grid). */
type DonutFit = {
  side: boolean;
  /** Where the legend's entries go. */
  plan: LegendPlan;
  /** The ring's square: its room across and down (the ring is the smaller less `RING_PAD`). */
  ringW: number;
  ringH: number;
  /** Rows every entry needs in this layout, for the check's crowded-legend estimate. */
  lines: number;
};

/** Legend columns under the ring: as many of the widest entry as fit across, one at least. */
const columnsUnder = (entries: readonly DonutEntry[], width: number): number => {
  const widest = Math.max(0, ...entries.map(entryWidth));
  return Math.max(1, Math.min(entries.length, Math.floor((width + LEGEND.between) / (widest + LEGEND.between))));
};

const ringOf = (fit: DonutFit): number => Math.min(fit.ringW, fit.ringH) - RING_PAD;
/** Every entry named (up to the cap) and a ring of at least the minimum. */
const fitWhole = (fit: DonutFit, n: number): boolean => fit.plan.shown === Math.min(n, DONUT_LEGEND_MAX) && ringOf(fit) >= DONUT_RING_MIN - 1e-6;

/**
 * The one choice of where a donut's legend goes in a box `w` by `h`, for the drawing and (through `donutShape`) the
 * plan. A layout that names every entry around a ring of `DONUT_RING_MIN` or more wins, the bigger ring first; else
 * the one naming the most, then the bigger ring. Under the ring the legend is a grid of as many columns as its widest
 * entry allows, and takes rows while the ring keeps `RING_FLOOR` (or half the height, up to the minimum ring).
 */
const fitDonut = (entries: readonly DonutEntry[], w: number, h: number): DonutFit => {
  const n = entries.length;
  const columns = columnsUnder(entries, w);
  const floor = Math.max(RING_FLOOR, Math.min(DONUT_RING_MIN + RING_PAD, h / 2));
  const belowPlan = planLegend(entries, w, columns, Math.floor((h - BELOW_GAP - floor) / LEGEND_LINE_H));
  const below: DonutFit = {
    side: false,
    plan: belowPlan,
    ringW: w,
    ringH: h - (belowPlan.rows > 0 ? belowPlan.rows * LEGEND_LINE_H + BELOW_GAP : 0),
    lines: Math.ceil(n / columns),
  };
  const legendW = Math.min(SIDE_LEGEND_MAX, Math.max(0, ...entries.map(entryWidth)));
  if (w - legendW - SIDE_GAP < RING_FLOOR || legendW < LEGEND.swatch + LEGEND.gap + 8) return below;
  const side: DonutFit = { side: true, plan: planLegend(entries, legendW, 1, Math.floor(h / LEGEND_LINE_H)), ringW: w - legendW - SIDE_GAP, ringH: h, lines: n };
  const rank = (fit: DonutFit): [number, number, number] => [fitWhole(fit, n) ? 1 : 0, fit.plan.shown, ringOf(fit)];
  const [a, b] = [rank(side), rank(below)];
  for (let i = 0; i < 3; i += 1) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0) ? side : below;
  return below;
};

/**
 * The least height at which `fitDonut` names every entry around a ring of `DONUT_RING_MIN`: the smaller of a grid
 * under the ring and a column beside it, checked against `fitDonut` itself. 0 when nothing is drawn or the width
 * can't hold the ring.
 */
const donutNeed = (entries: readonly DonutEntry[], w: number): number => {
  const n = entries.length;
  if (n === 0 || !(w >= DONUT_RING_MIN + RING_PAD)) return 0;
  const named = Math.min(n, DONUT_LEGEND_MAX);
  const extra = named < n ? 1 : 0;
  const ring = DONUT_RING_MIN + RING_PAD;
  const candidates = [(Math.ceil(named / columnsUnder(entries, w)) + extra) * LEGEND_LINE_H + BELOW_GAP + ring];
  const legendW = Math.min(SIDE_LEGEND_MAX, Math.max(0, ...entries.map(entryWidth)));
  if (w - legendW - SIDE_GAP >= ring) candidates.push(Math.max((named + extra) * LEGEND_LINE_H, ring));
  const least = Math.ceil(Math.min(...candidates));
  for (let h = least; h <= least + 2 * ring; h += 1) if (fitWhole(fitDonut(entries, w, h), n)) return h;
  return 0;
};

/** Lays out a donut in `box`. */
export function layoutDonut(input: DonutInput, box: Box, o: FormatOptions): PartLayout {
  return donutLayout(input, box, o, null);
}

/** What a donut needs at a scene width, decided once for the plan and the drawing. */
export type DonutShape = {
  /** The legend's entries: one per slice drawn (eight at most: seven and Other). */
  entries: number;
  /**
   * The least scene height that names every entry (up to `DONUT_LEGEND_MAX`) around a ring of `DONUT_RING_MIN`, in
   * the layout the drawing picks at that height. 0 when there is nothing to draw.
   */
  minHeight: number;
};

/**
 * The one answer to how tall a donut must be at a scene width: `layoutDonut` lays out by the same `fitDonut` and the
 * plan (`planDataView`) sizes the card with this, so the card is as tall as the legend needs. Pure; never throws.
 */
export const donutShape = (input: DonutInput, width: number, options: { locale?: string; timeZone?: string } = {}): DonutShape => {
  const o: FormatOptions = { locale: safeLocale(options.locale), timeZone: safeTimeZone(options.timeZone) };
  const safe = typeof input === 'object' && input !== null ? input : ({} as DonutInput);
  let entries: readonly DonutEntry[] = [];
  donutLayout(safe, { x: 0, y: 0, w: 0, h: 0 }, o, (found) => {
    entries = found;
  });
  return { entries: entries.length, minHeight: donutNeed(entries, Number.isFinite(width) ? Math.max(0, width) : 0) };
};

/** The donut laid out in `box`; with `onEntries`, only its legend entries are worked out and handed over. */
function donutLayout(input: DonutInput, box: Box, o: FormatOptions, onEntries: ((entries: readonly DonutEntry[]) => void) | null): PartLayout {
  const format = cleanFormat(input.format);
  const notes: string[] = [];
  const raw = Array.isArray(input.slices) ? input.slices.filter((s) => typeof s === 'object' && s !== null) : [];
  /** `key` is the group's name as the engine wrote it (what a trace ref names); `label` what the slice shows. */
  type Slice = { label: string; key: string; markLabel: string; value: number; slot: SceneSlot; other: boolean; members: string[] };
  type Entry = { label: string; key: string; value: number; index: number };
  const positives: Entry[] = [];
  let skipped = 0;
  const given = typeof input.other === 'number' && Number.isFinite(input.other) && input.other > 0 ? clampValue(input.other) : 0;
  const givenCount = typeof input.otherCount === 'number' && Number.isFinite(input.otherCount) && input.otherCount >= 1 ? Math.floor(input.otherCount) : null;
  raw.forEach((s, i) => {
    const v = s.value;
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
      skipped += 1;
      return;
    }
    const key = cleanText(s.label, DATA_LABEL_MAX);
    positives.push({ label: key || `Slice ${i + 1}`, key, value: clampValue(v), index: positives.length });
  });
  // At most eight slices in all. Another group is needed (the engine's, or too many here) → seven are named and the
  // smallest are grouped with it; ties keep the earlier one named. The named ones keep the order they came in.
  const keepN = given > 0 || positives.length > SLICES_SHOWN ? SLICES_SHOWN - 1 : SLICES_SHOWN;
  const keep = new Set(positives.length <= keepN ? positives.map((e) => e.index) : [...positives].sort((a, b) => b.value - a.value || a.index - b.index).slice(0, keepN).map((e) => e.index));
  const kept = positives.filter((e) => keep.has(e.index));
  const folded = positives.filter((e) => !keep.has(e.index)).sort((a, b) => b.value - a.value || a.index - b.index);
  const slices: Slice[] = kept.map((e, i) => ({ label: e.label, key: e.key, markLabel: e.label, value: e.value, slot: seriesSlot(i), other: false, members: [] }));
  const other = folded.reduce((sum, e) => clampValue(sum + e.value), given);
  if (folded.length > 0) notes.push(`Showing the ${kept.length} largest slices; the other ${grouped(folded.length, o.locale)} are grouped as Other.`);
  if (skipped > 0) notes.push(`${grouped(skipped, o.locale)} ${skipped === 1 ? 'slice has' : 'slices have'} no value above zero and ${skipped === 1 ? "isn't" : "aren't"} drawn.`);
  if (other > 0) {
    // The groups in Other: the ones grouped here plus the engine's (its count when it gave one, else at least one more).
    const exact = given === 0 || givenCount !== null;
    const count = folded.length + (given === 0 ? 0 : (givenCount ?? 1));
    const name = count <= 1 || (folded.length === 0 && !exact) ? 'Other' : `Other (${grouped(count, o.locale)}${exact ? '' : '+'} groups)`;
    const listed = folded.slice(0, MEMBERS_LISTED).map((e) => {
      const member = cleanText(e.label, MEMBER_NAME_MAX);
      return `${member}${Array.from(e.label).length > Array.from(member).length ? '…' : ''} ${formatValue(e.value, format, { ...o, compact: true })}`;
    });
    const rest = count - listed.length;
    const last = listed[listed.length - 1] ?? '';
    const members = listed.length === 0 ? '' : rest > 0 ? `: ${listed.join(', ')} and ${grouped(rest, o.locale)}${exact ? '' : '+'} more` : listed.length > 1 ? `: ${listed.slice(0, -1).join(', ')} and ${last}` : `: ${last}`;
    // The groups it stands for, by the names the engine gave them, so its trace adds up exactly those (largest first).
    slices.push({ label: name, key: 'Other', markLabel: `${name}${members}`, value: other, slot: 'muted', other: true, members: folded.map((e) => e.key) });
  }
  const description = `Donut chart, ${slices.length} ${slices.length === 1 ? 'slice' : 'slices'}.`;
  // Shares are worked out on a scaled copy, so a sum of huge values never overflows.
  const biggest = Math.max(0, ...slices.map((s) => s.value));
  const total = slices.reduce((sum, s) => sum + s.value / (biggest || 1), 0) * (biggest || 1);
  const scaledTotal = slices.reduce((sum, s) => sum + s.value / (biggest || 1), 0);
  if (slices.length === 0 || !(scaledTotal > 0)) {
    return { items: [shiftGroup(messageGroup('No values to draw.', box.w, box.h), box)], marks: [], notes, description, state: 'empty', measures: { series: 0 } };
  }

  const shareText = (v: number): string => formatValue(v / (biggest || 1) / scaledTotal, { type: 'percent' }, o);
  const entries: DonutEntry[] = slices.map((s) => ({ label: `${s.label} ${shareText(s.value)}`, name: s.label, share: shareText(s.value), slot: s.slot, other: s.other }));
  if (onEntries !== null) {
    onEntries(entries);
    return { items: [], marks: [], notes, description, state: 'ok', measures: {} };
  }
  // The legend beside the ring or under it, as `fitDonut` decides (the plan grew the card by the same answer).
  const fit = fitDonut(entries, box.w, box.h);
  const ringRoom = { w: fit.ringW, h: fit.ringH };
  const outer = Math.max(0, Math.min(ringRoom.w, ringRoom.h) / 2 - 2);
  if (outer < 12) {
    return { items: [shiftGroup(messageGroup('Too small to draw.', box.w, box.h), box)], marks: [], notes, description, state: 'empty', measures: { series: slices.length } };
  }
  const inner = outer * 0.6;
  // Beside the ring, the legend keeps close to it and the two are centred together in the box.
  const ringSide = Math.min(ringRoom.w, ringRoom.h);
  const lead = fit.side ? (ringRoom.w - ringSide) / 2 : 0;
  const cx = box.x + (fit.side ? lead + ringSide / 2 : ringRoom.w / 2);
  const cy = box.y + ringRoom.h / 2;

  const plot: ScenePrim[] = [];
  const marks: SceneMark[] = [];
  let angle = -Math.PI / 2;
  for (const s of slices) {
    const sweep = (s.value / (biggest || 1) / scaledTotal) * TAU;
    const a1 = angle + sweep;
    const ref: TraceRef = s.other
      ? { part: input.part, slot: 'point', key: { x: 'Other', members: [...new Set(s.members)].slice(0, DATA_DONUT_SLICES_MAX), ...(given > 0 ? { rest: true as const } : {}) } }
      : { part: input.part, slot: 'point', key: { x: s.key } };
    plot.push({ t: 'path', d: slicePath(cx, cy, outer, inner, angle, a1), fill: paint(s.slot), ref });
    const [mx, my] = point(cx, cy, (outer + inner) / 2, angle + sweep / 2);
    const m = Math.min(10, outer - inner);
    marks.push({ ref, x: mx - m / 2, y: my - m / 2, w: m, h: m, label: s.markLabel, value: `${formatValue(s.value, format, o)} (${shareText(s.value)})` });
    angle = a1;
  }
  const items: ScenePrim[] = [{ t: 'group', k: 'plot', children: plot }];

  // The total in the middle, when the hole is big enough to read it. The text shrinks to fit (down to FONT.value), then
  // is written compact with no decimals; it is never cut with an ellipsis, and when even that does not fit nothing is
  // drawn there. The mark always holds the whole figure.
  if (inner * 2 > 36) {
    const room = inner * 1.7;
    const top = Math.max(FONT.value, Math.min(20, inner * 0.5));
    const sizes = [top];
    for (let size = Math.ceil(top) - 1; size >= FONT.value; size -= 1) sizes.push(size);
    let centre: { text: string; size: number } | null = null;
    for (const digits of [undefined, 0]) {
      const text = formatValue(total, format, digits === undefined ? { ...o, compact: true } : { ...o, compact: true, digits });
      const size = sizes.find((step) => textWidth(text, step, 700) <= room);
      if (size !== undefined) {
        centre = { text, size };
        break;
      }
    }
    const ref: TraceRef = { part: input.part, slot: 'value', key: {} };
    const whole = formatValue(total, format, o);
    if (centre !== null) {
      const line = textLine(centre.text, cx, cy + centre.size * 0.35, room, { size: centre.size, weight: 700, anchor: 'middle', slot: 'text' });
      items.push({ t: 'group', k: 'value', children: [{ ...asText(line), ref }] });
      marks.push({ ref, x: cx - line.w / 2, y: cy - centre.size * 0.7, w: line.w, h: centre.size, label: 'Total', value: whole });
    } else {
      const side_ = Math.min(room, inner * 1.2);
      marks.push({ ref, x: cx - side_ / 2, y: cy - top * 0.7, w: side_, h: top, label: 'Total', value: whole });
    }
  }

  const legendH = fit.plan.rows * LEGEND_LINE_H;
  const sliceNames = positives.map((e) => e.label);
  items.push(fit.side ? drawLegend(entries, sliceNames, fit.plan, box.x + lead + ringSide + SIDE_GAP, box.y + Math.max(0, (box.h - legendH) / 2)) : drawLegend(entries, sliceNames, fit.plan, box.x, box.y + ringRoom.h + BELOW_GAP));
  return { items, marks, notes, description, state: 'ok', measures: { series: slices.length, legendLines: fit.lines } };
}
