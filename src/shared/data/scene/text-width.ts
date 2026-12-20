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

/** How many characters (clusters) of `full` survived a cut: the check's "cut to under 4 characters" rule. */
export const keptChars = (fitted: FittedText): number => {
  if (!fitted.cut) return clustersOf(fitted.full).length;
  if (fitted.text === '') return 0;
  return Math.max(0, clustersOf(fitted.text).length - 1);
};
