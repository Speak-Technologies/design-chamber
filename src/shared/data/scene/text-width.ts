// The one text-width estimator both data backends lay out with (documentation/specs/phase-4-data-technical.md AD-D2):
// a per-character advance table at 1 em, scaled by size, so the window and the check cut a long label at the same
// place and the DOM backend never measures. The table is the shipped board sans (Inter, `board/fonts/metrics.ts`),
// regular and bold; a character it lacks is 1 em when wide (CJK, emoji), else 0.6 em, as the board's layout does.
// The drawn font is the system sans (no font file in the check), so widths are an estimate the check then measures.
//
// Pure: no DOM, no Node, no `Intl`.

import { faceMetrics, type FaceMetrics } from '../../board/fonts/metrics.ts';
import { clustersOf, FALLBACK_EM, WIDE_EM } from '../../board/fonts/layout.ts';

/** The ellipsis a cut label ends with. */
export const ELLIPSIS = '…';

/**
 * Hard cap on the characters of any one string before it is measured or drawn. A title is at most
 * `DATA_LABEL_MAX` (120) and a summary `DATA_SUMMARY_MAX` (300); this guards a result that ignored them.
 */
export const SCENE_TEXT_MAX = 300;

// C0 and C1 controls, line and paragraph separators and every bidi control: drawn text is one line in one direction.
const CONTROLS = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;
// Lone surrogates (a string cut in the middle of a pair).
const LONE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

const WIDE_RANGES: readonly (readonly [number, number])[] = [
  [0x1100, 0x115f],
  [0x2e80, 0x303e],
  [0x3041, 0x33ff],
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xa000, 0xa4cf],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe30, 0xfe6f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x1f000, 0x1faff],
  [0x20000, 0x3fffd],
];
const isWide = (cp: number): boolean => WIDE_RANGES.some(([a, b]) => cp >= a && cp <= b);
const isMark = (cp: number): boolean => (cp >= 0x0300 && cp <= 0x036f) || (cp >= 0xfe00 && cp <= 0xfe0f) || cp === 0x200d || (cp >= 0x1f3fb && cp <= 0x1f3ff);

/**
 * `value` as one line of display text: not a string becomes '', controls and bidi controls removed, runs of white
 * space one space, trimmed, and at most `max` characters (never splitting a surrogate pair).
 */
export const cleanText = (value: unknown, max: number = SCENE_TEXT_MAX): string => {
  if (typeof value !== 'string') return '';
  // Cut early: a 1 MB string is never scanned whole.
  const head = value.length > max * 4 ? value.slice(0, max * 4) : value;
  const flat = head.replace(/[\t\n\r\u2028\u2029]+/g, ' ').replace(CONTROLS, '').replace(LONE, '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(flat);
  return chars.length > max ? chars.slice(0, max).join('').trimEnd() : flat;
};

let regular: FaceMetrics | null = null;
let bold: FaceMetrics | null = null;
const faceFor = (weight: number): FaceMetrics => {
  if (weight >= 600) return (bold ??= faceMetrics('sans-bold'));
  return (regular ??= faceMetrics('sans-regular'));
};

const clusterEm = (cluster: string, face: FaceMetrics): number => {
  const cp = cluster.codePointAt(0) ?? 0;
  if (isMark(cp)) return 0;
  const own = face.advance(cp);
  if (own !== undefined) return own;
  return isWide(cp) ? WIDE_EM : FALLBACK_EM;
};

/** Advances in em of each cluster of `text`. */
const clusterEms = (text: string, weight: number): { clusters: string[]; ems: number[] } => {
  const face = faceFor(weight);
  const clusters = clustersOf(text);
  return { clusters, ems: clusters.map((c) => clusterEm(c, face)) };
};

/** Estimated width in CSS px of `text` at `size` px. */
export const textWidth = (text: string, size: number, weight: number = 400): number => {
  if (text === '' || !(size > 0)) return 0;
  const { ems } = clusterEms(text, weight);
  let em = 0;
  for (const value of ems) em += value;
  return em * size;
};

export type FittedText = { text: string; full: string; cut: boolean; w: number };

/**
 * `text` cut to fit `maxWidth` at `size`: whole when it fits, else the longest run of whole clusters followed by an
 * ellipsis, else '' (not even the ellipsis fits). `full` keeps the text before the cut.
 */
export const fitText = (text: string, maxWidth: number, size: number, weight: number = 400): FittedText => {
  const full = text;
  if (text === '' || !(size > 0)) return { text: '', full, cut: false, w: 0 };
  const room = Number.isFinite(maxWidth) ? Math.max(0, maxWidth) : 0;
  const { clusters, ems } = clusterEms(text, weight);
  let total = 0;
  for (const value of ems) total += value;
  if (total * size <= room + 0.01) return { text, full, cut: false, w: total * size };
  const ellipsis = clusterEm(ELLIPSIS, faceFor(weight)) * size;
  if (ellipsis > room) return { text: '', full, cut: true, w: 0 };
  let used = ellipsis;
  let count = 0;
  for (const value of ems) {
    if (used + value * size > room + 0.01) break;
    used += value * size;
    count += 1;
  }
  const kept = clusters.slice(0, count).join('').trimEnd();
  const out = `${kept}${ELLIPSIS}`;
  return { text: out, full, cut: true, w: textWidth(out, size, weight) };
};

/** A middle cut and the two parts it keeps. */
type MiddleCut = { fitted: FittedText; head: string; tail: string };

const middleCut = (text: string, maxWidth: number, size: number, keepStart: number, weight: number): MiddleCut => {
  const whole = fitText(text, maxWidth, size, weight);
  if (!whole.cut || whole.text === '') return { fitted: whole, head: whole.text, tail: '' };
  const room = Number.isFinite(maxWidth) ? Math.max(0, maxWidth) : 0;
  const { clusters, ems } = clusterEms(text, weight);
  const n = clusters.length;
  let used = clusterEm(ELLIPSIS, faceFor(weight)) * size;
  let start = 0;
  const startMax = Math.max(0, Math.min(n, Math.floor(Number.isFinite(keepStart) ? keepStart : 0)));
  while (start < startMax && used + (ems[start] ?? 0) * size <= room + 0.01) used += (ems[start++] ?? 0) * size;
  let end = 0;
  while (start + end < n && used + (ems[n - 1 - end] ?? 0) * size <= room + 0.01) used += (ems[n - 1 - end++] ?? 0) * size;
  const head = clusters.slice(0, start).join('').trimEnd();
  const tail = clusters.slice(n - end).join('').trimStart();
  const out = `${head}${ELLIPSIS}${tail}`;
  return { fitted: { text: out, full: text, cut: true, w: textWidth(out, size, weight) }, head, tail };
};

/**
 * `text` cut from the middle to fit `maxWidth`: up to `keepStart` clusters of its start, the ellipsis, then as much of
 * its end as fits ("Cus…r 12"). Whole when it fits; '' when not even the ellipsis does. `keepStart` 0 keeps the end
 * alone ("…r 12"). The start loses a trailing space and the end a leading one, as an end cut does.
 */
export const fitTextMiddle = (text: string, maxWidth: number, size: number, keepStart: number, weight: number = 400): FittedText => middleCut(text, maxWidth, size, keepStart, weight).fitted;

/** One label to cut: its text and the room it is cut to. */
export type DistinctLabel = { text: string; room: number };

/** Rounds of re-cutting `fitDistinct` does at most (each moves every label that can't be told apart one way further). */
const DISTINCT_ROUNDS = 64;
/** Past this many labels only cuts that read exactly the same are told apart (the full check is one name against all). */
const DISTINCT_FULL_CHECK_MAX = 200;

/**
 * The labels of one chart, each cut to its room so they can be told apart: no drawn cut could stand for another
 * label's name (a cut "S…E" stands for every name that starts with S and ends with E, so "Custom…" stands for every
 * "Customer N"), and no two read the same. Each is cut at the end as `fitText` does; a label that can't be told apart
 * is cut from the middle instead: start and end kept with "…" between, the start getting half of what the end cut
 * kept, then less and less of it so more of the end (where names that share a start differ) shows. A way of cutting
 * that keeps `minChars` (the ellipsis not counted) is tried before one that doesn't. Only a cut label moves, and the
 * same name twice (the data repeats it) is left as it is. Pure; bounded.
 */
export const fitDistinct = (labels: readonly DistinctLabel[], size: number, minChars: number, weight: number = 400): FittedText[] => {
  const ends: MiddleCut[] = labels.map((l) => {
    const fitted = fitText(l.text, l.room, size, weight);
    return { fitted, head: fitted.cut ? fitted.text.slice(0, -ELLIPSIS.length) : fitted.text, tail: '' };
  });
  // The ways each label can be cut, worked out only for a label that moves: the end cut first, then middle cuts from
  // half the start down to none, those keeping `minChars` first.
  const ways = new Map<number, MiddleCut[]>();
  const waysOf = (i: number): MiddleCut[] => {
    let list = ways.get(i);
    if (list === undefined) {
      const first = ends[i];
      const label = labels[i];
      list = first === undefined ? [] : [first];
      if (first !== undefined && label !== undefined) {
        const middles: MiddleCut[] = [];
        const seen = new Set([first.fitted.text]);
        for (let keep = Math.floor(keptChars(first.fitted) / 2); keep >= 0; keep -= 1) {
          const cut = middleCut(label.text, label.room, size, keep, weight);
          if (cut.fitted.text === '' || seen.has(cut.fitted.text)) continue;
          seen.add(cut.fitted.text);
          middles.push(cut);
        }
        list.push(...middles.filter((m) => keptChars(m.fitted) >= minChars), ...middles.filter((m) => keptChars(m.fitted) < minChars));
      }
      ways.set(i, list);
    }
    return list;
  };
  const pick = labels.map(() => 0);
  const chosen = (i: number): MiddleCut | undefined => (pick[i] === 0 ? ends[i] : waysOf(i)[pick[i] ?? 0]);
  const full = labels.length <= DISTINCT_FULL_CHECK_MAX;
  /** Whether label `i`'s cut could be another label's name, or reads the same as another label of another name. */
  const unclear = (i: number, byText: ReadonlyMap<string, number[]>): boolean => {
    const mine = chosen(i);
    if (mine === undefined || !mine.fitted.cut || mine.fitted.text === '') return false;
    const name = mine.fitted.full;
    if ((byText.get(mine.fitted.text) ?? []).some((j) => chosen(j)?.fitted.full !== name)) return true;
    if (!full) return false;
    return labels.some((l, j) => j !== i && l.text !== name && (chosen(j)?.fitted.text ?? '') !== '' && l.text.startsWith(mine.head) && l.text.endsWith(mine.tail));
  };
  for (let round = 0; round < DISTINCT_ROUNDS; round += 1) {
    const byText = new Map<string, number[]>();
    labels.forEach((_, i) => {
      const text = chosen(i)?.fitted.text ?? '';
      if (text === '') return;
      const same = byText.get(text);
      if (same === undefined) byText.set(text, [i]);
      else same.push(i);
    });
    const moving = labels.map((_, i) => i).filter((i) => unclear(i, byText) && (pick[i] ?? 0) < waysOf(i).length - 1);
    if (moving.length === 0) break;
    for (const i of moving) pick[i] = (pick[i] ?? 0) + 1;
  }
  return labels.map((_, i) => chosen(i)?.fitted ?? { text: '', full: labels[i]?.text ?? '', cut: false, w: 0 });
};

/** How many characters (clusters) of `full` survived a cut: the check's "cut to under 4 characters" rule. */
export const keptChars = (fitted: FittedText): number => {
  if (!fitted.cut) return clustersOf(fitted.full).length;
  if (fitted.text === '') return 0;
  return Math.max(0, clustersOf(fitted.text).length - 1);
};
