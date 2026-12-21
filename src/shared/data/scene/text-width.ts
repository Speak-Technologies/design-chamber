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

/** One label of a set: its name, the room it is cut to, and a value drawn whole after it (a donut's share). */
export type SetLabel = { text: string; room: number; value?: string };
/** A set of labels cut to their rooms; `distinct` false when some had to be left out ('') to keep the rest apart. */
export type LabelSetFit = { fitted: FittedText[]; distinct: boolean };

/** A name as clusters, with the running width (em) of its first k clusters and where its words start and end. */
type Glyphs = { clusters: string[]; pre: number[]; starts: number[]; ends: number[] };
const glyphsOf = (text: string, weight: number): Glyphs => {
  const { clusters, ems } = clusterEms(text, weight);
  const pre = [0];
  for (const e of ems) pre.push((pre[pre.length - 1] ?? 0) + e);
  const starts = [0];
  const ends: number[] = [];
  clusters.forEach((c, i) => {
    if (c !== ' ') return;
    ends.push(i);
    starts.push(i + 1);
  });
  ends.push(clusters.length);
  return { clusters, pre, starts, ends };
};

/** One way of drawing a name: the text and the characters of the name it keeps. */
type Form = { text: string; kept: number };

/**
 * The words every name of `names` (two or more, told apart) starts and ends with, as counts: each name keeps at least
 * one word of its own between them.
 */
const sharedWords = (names: readonly Glyphs[]): { p: number; s: number } => {
  if (names.length < 2) return { p: 0, s: 0 };
  const wordsOf = (g: Glyphs): string[] => g.starts.map((a, k) => g.clusters.slice(a, g.ends[k]).join(''));
  const lists = names.map(wordsOf);
  const fewest = Math.min(...lists.map((w) => w.length));
  const first = lists[0] ?? [];
  let p = 0;
  while (p < fewest - 1 && lists.every((w) => w[p] === first[p])) p += 1;
  let s = 0;
  while (p + s < fewest - 1 && lists.every((w) => w[w.length - 1 - s] === first[first.length - 1 - s])) s += 1;
  return { p, s };
};

/**
 * The ways to draw `g` in `room` (px) when it must be cut, given the `p` words it shares at its start and the `s` at
 * its end with the labels it is drawn beside, best first: the shared end dropped whole for "…" ("Customer 3…",
 * "Zeta…"); the start of the shared words, "…", its own words and "…" for the shared end ("Cust… 3…"); its own words
 * and on ("…3 with…", cut at the end when they don't fit). With nothing shared, the end cut alone.
 */
const sharedForms = (g: Glyphs, room: number, size: number, mW: number, p: number, s: number): Form[] => {
  const n = g.clusters.length;
  const fit = (em: number, markers: number): boolean => em * size + markers * mW <= room + 0.01;
  const span = (a: number, b: number): number => (g.pre[b] ?? 0) - (g.pre[a] ?? 0);
  const join = (a: number, b: number): string => g.clusters.slice(a, b).join('');
  /** The most clusters from `a` that fit with `markers` ellipses. */
  const most = (a: number, markers: number): number => {
    let b = a;
    while (b < n && fit(span(a, b + 1), markers)) b += 1;
    return b;
  };
  const forms: Form[] = [];
  const add = (text: string): void => {
    const kept = clustersOf(text.split(ELLIPSIS).join('')).length;
    if (kept > 0 && textWidth(text, size) <= room + 0.01 && !forms.some((f) => f.text === text)) forms.push({ text, kept });
  };
  const ownEnd = s > 0 ? (g.ends[g.ends.length - 1 - s] ?? n) : n;
  // The shared end dropped whole, while everything before it fits.
  if (s > 0 && fit(span(0, ownEnd), 1)) add(`${join(0, ownEnd)}${ELLIPSIS}`);
  if (p === 0) {
    const k = most(0, 1);
    if (k > 0) add(`${join(0, k).trimEnd()}${ELLIPSIS}`);
    return forms;
  }
  const pEnd = g.ends[p - 1] ?? 0;
  const own = pEnd + 1;
  // As much of the shared start as fits, "…", its own words, "…" for the shared end.
  const tail = s > 0 ? 1 : 0;
  if (fit(span(own, ownEnd), 1 + tail)) {
    let h = 0;
    while (h + 1 < pEnd && fit(span(0, h + 1) + span(pEnd, ownEnd), 1 + tail)) h += 1;
    const head = join(0, h).trimEnd();
    add(`${head}${ELLIPSIS}${head === '' ? join(own, ownEnd) : join(pEnd, ownEnd)}${tail > 0 ? ELLIPSIS : ''}`);
  }
  // "…" and its own words on, cut at the end when they don't fit.
  if (fit(span(own, n), 1)) add(`${ELLIPSIS}${join(own, n)}`);
  else {
    const k = most(own, 2);
    if (k > own) add(`${ELLIPSIS}${join(own, k).trim()}${ELLIPSIS}`);
  }
  return forms;
};

/** The longest common start of two cluster lists. */
const commonStart = (a: readonly string[], b: readonly string[]): number => {
  let k = 0;
  while (k < a.length && k < b.length && a[k] === b[k]) k += 1;
  return k;
};

/**
 * More ways to draw `g` in `room` when its best way reads like another label's: a run of its clusters as long as fits,
 * with "…" for what is left out at either side, starting at the word where it first differs from `others` (then
 * nearer its start, then further on).
 */
const windowForms = (g: Glyphs, others: readonly Glyphs[], room: number, size: number, mW: number): Form[] => {
  const n = g.clusters.length;
  const span = (a: number, b: number): number => (g.pre[b] ?? 0) - (g.pre[a] ?? 0);
  const differs = Math.min(Math.max(0, n - 1), Math.max(0, ...others.map((o) => commonStart(g.clusters, o.clusters))));
  const wordStart = [...g.starts].reverse().find((a) => a <= differs) ?? 0;
  const order = [wordStart, differs];
  for (let a = differs - 1; a >= 0; a -= 1) order.push(a);
  for (let a = differs + 1; a < n; a += 1) order.push(a);
  const forms: Form[] = [];
  const seen = new Set<string>();
  for (const a of order) {
    if (seen.has(String(a))) continue;
    seen.add(String(a));
    const lead = a > 0 ? 1 : 0;
    // The furthest end that fits: the whole rest with no closing "…", else the most with one (halving: widths only grow).
    let b: number;
    if (span(a, n) * size + lead * mW <= room + 0.01) b = n;
    else {
      let lo = a;
      let hi = n - 1;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (span(a, mid) * size + (lead + 1) * mW <= room + 0.01) lo = mid;
        else hi = mid - 1;
      }
      b = lo;
    }
    let from = a;
    let to = b;
    if (lead > 0) while (from < to && g.clusters[from] === ' ') from += 1;
    if (to < n) while (to > from && g.clusters[to - 1] === ' ') to -= 1;
    if (to <= from || (from === 0 && to === n)) continue;
    const text = `${lead > 0 ? ELLIPSIS : ''}${g.clusters.slice(from, to).join('')}${to < n ? ELLIPSIS : ''}`;
    if (textWidth(text, size) > room + 0.01 || forms.some((f) => f.text === text)) continue;
    forms.push({ text, kept: to - from });
  }
  return forms;
};

/**
 * The labels of one chart (an axis's kept categories, a legend's entries), each cut to its room so no two drawn ones
 * read the same unless their names are the same. The one cut every category and legend label goes through, in the
 * window and the check alike:
 * - a label that fits is whole;
 * - one that must be cut drops what every label of the set shares first, the words they all start and end with, with
 *   "…" in their place ("Cust… 3…" for "Customer 3 with a longer name"), and only then is cut at the end ("…3 wi…");
 *   a way that keeps `minChars` (the ellipses not counted) is taken over one that doesn't, else the one keeping most;
 * - a label whose cut still reads like another's (they share more than whole words) is drawn another way: what its
 *   group of look-alikes shares dropped, then a run of its own characters with "…" around it, the first free one;
 * - a label left with no way that reads differently is '' and `distinct` is false: an axis that thins keeps fewer.
 * Clusters are never split. `value` (a donut's share) follows its label after a space and is always whole: only the
 * name is cut. Pure; bounded (a label's ways are worked out only when it collides).
 */
export const fitLabelSet = (labels: readonly SetLabel[], size: number, minChars: number, weight: number = 400): LabelSetFit => {
  const mW = clusterEm(ELLIPSIS, faceFor(weight)) * size;
  const glyphs = new Map<string, Glyphs>();
  const glyphOf = (text: string): Glyphs => {
    let g = glyphs.get(text);
    if (g === undefined) {
      g = glyphsOf(text, weight);
      glyphs.set(text, g);
    }
    return g;
  };
  const rooms = labels.map((l) => {
    const value = l.value === undefined || l.value === '' ? '' : ` ${l.value}`;
    const room = Number.isFinite(l.room) ? Math.max(0, l.room) : 0;
    return Math.max(0, room - textWidth(value, size, weight));
  });
  const names = [...new Set(labels.map((l) => l.text).filter((t) => t !== ''))];
  const shared = sharedWords(names.map(glyphOf));
  const best = (forms: readonly Form[]): Form | undefined => forms.find((f) => f.kept >= minChars) ?? [...forms].sort((a, b) => b.kept - a.kept)[0];
  /** Each label's first choice: whole when it fits, else the best of its shared-words ways. */
  const first: (Form | null)[] = labels.map((l, i) => {
    const g = glyphOf(l.text);
    const room = rooms[i] ?? 0;
    if (g.clusters.length === 0) return null;
    if ((g.pre[g.clusters.length] ?? 0) * size <= room + 0.01) return { text: l.text, kept: g.clusters.length };
    return best(sharedForms(g, room, size, mW, shared.p, shared.s)) ?? null;
  });
  const owners = new Map<string, Set<string>>();
  first.forEach((f, i) => {
    if (f === null) return;
    const set = owners.get(f.text) ?? new Set<string>();
    set.add(labels[i]?.text ?? '');
    owners.set(f.text, set);
  });
  const chosen: (Form | null)[] = labels.map(() => null);
  const taken = new Map<string, string>();
  const colliding: number[] = [];
  first.forEach((f, i) => {
    if (f === null) return;
    if ((owners.get(f.text)?.size ?? 0) > 1) colliding.push(i);
    else {
      chosen[i] = f;
      taken.set(f.text, labels[i]?.text ?? '');
    }
  });
  let distinct = true;
  for (const i of colliding) {
    const name = labels[i]?.text ?? '';
    const f = first[i];
    if (f === null || f === undefined) continue;
    const g = glyphOf(name);
    const room = rooms[i] ?? 0;
    const look = [...(owners.get(f.text) ?? [])].filter((t) => t !== name).map(glyphOf);
    const group = sharedWords([g, ...look]);
    const more = [...sharedForms(g, room, size, mW, group.p, group.s), ...windowForms(g, look, room, size, mW)];
    // Ways keeping `minChars` in their order, then the shorter ones, those keeping most first.
    const ways = [f, ...more.filter((m) => m.kept >= minChars), ...more.filter((m) => m.kept < minChars).sort((a, b) => b.kept - a.kept)];
    const free = ways.find((w) => {
      const owner = taken.get(w.text);
      return owner === undefined || owner === name;
    });
    if (free === undefined) {
      distinct = false;
      continue;
    }
    chosen[i] = free;
    taken.set(free.text, name);
  }
  const fitted = labels.map((l, i): FittedText => {
    const value = l.value === undefined || l.value === '' ? '' : l.value;
    const full = value === '' ? l.text : l.text === '' ? value : `${l.text} ${value}`;
    const form = chosen[i];
    const name = form?.text ?? '';
    const text = value === '' ? name : name === '' ? value : `${name} ${value}`;
    const w = textWidth(text, size, weight);
    const room = Number.isFinite(l.room) ? Math.max(0, l.room) : 0;
    if (w > room + 0.01) return { text: '', full, cut: true, w: 0 };
    return { text, full, cut: text !== full, w };
  });
  return { fitted, distinct };
};

/**
 * How many characters (clusters) of `full` survived a cut, the ellipses the cut added not counted (a cut from both
 * sides has two): the check's "cut to under 4 characters" rule.
 */
export const keptChars = (fitted: FittedText): number => {
  if (!fitted.cut) return clustersOf(fitted.full).length;
  if (fitted.text === '') return 0;
  const added = Math.max(0, fitted.text.split(ELLIPSIS).length - fitted.full.split(ELLIPSIS).length);
  return Math.max(0, clustersOf(fitted.text).length - added);
};
