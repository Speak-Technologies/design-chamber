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
/**
 * A set of labels cut to their rooms. `distinct` is false when some label had to be left out ('') because every cut
 * of it that fits could also stand for another name of the set.
 */
export type LabelSetFit = { fitted: FittedText[]; distinct: boolean };

/**
 * The share of its room a set's label leaves free. The drawn font (the system sans, not the face these widths come
 * from) measures up to about 3% wider on names and numbers (Noto Sans in Chrome), so a label judged to fit exactly
 * would run a pixel or two past a card's edge.
 */
export const FIT_SLACK = 0.04;

/**
 * Whether the drawn `label` abbreviates `name`, the rule a reader (and the visual check) goes by: split at "…", its
 * pieces appear in `name` in order, the first at the name's start unless the label starts with "…", the last at its
 * end unless the label ends with "…", and the label is shorter than the name. A label without "…" abbreviates nothing
 * (it is a whole name).
 */
export const abbreviates = (label: string, name: string): boolean => {
  if (label.length >= name.length || !label.includes(ELLIPSIS)) return false;
  const pieces = label.split(ELLIPSIS);
  const last = pieces.length - 1;
  let at = 0;
  for (let k = 0; k <= last; k += 1) {
    const piece = pieces[k] ?? '';
    if (piece === '') continue;
    if (k === 0) {
      if (!name.startsWith(piece)) return false;
      at = piece.length;
    } else if (k === last) {
      if (name.length - piece.length < at || !name.endsWith(piece)) return false;
      at = name.length;
    } else {
      const found = name.indexOf(piece, at);
      if (found < 0) return false;
      at = found + piece.length;
    }
  }
  return true;
};

/** The first index of `sorted` (code unit order) not before `key`. */
const lowerBound = (sorted: readonly string[], key: string): number => {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((sorted[mid] ?? '') < key) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

/**
 * The most names one cut is compared with (see `standsForAnother`): past it (a chart of thousands whose names all hold
 * the same run) the cut is taken as one that could stand for another, which is never wrong to draw less of.
 */
const LOOKALIKE_SCAN_MAX = 400;

/** A set's names in one string, each after a NUL, and where each starts: to find the names holding a run quickly. */
type Haystack = { text: string; starts: number[] };
const haystackOf = (sorted: readonly string[]): Haystack => {
  const starts: number[] = [];
  let text = '';
  for (const name of sorted) {
    text += '\u0000';
    starts.push(text.length);
    text += name;
  }
  return { text, starts };
};

/**
 * Whether the cut `text` of `own` could also stand for another name of the set (`sorted`, held in `hay`). Only a name
 * holding its longest piece can, so only those are compared, one by one, up to `LOOKALIKE_SCAN_MAX` of them.
 */
const standsForAnother = (text: string, own: string, sorted: readonly string[], hay: Haystack): boolean => {
  const anchor = text.split(ELLIPSIS).reduce((a, b) => (b.length > a.length ? b : a), '');
  if (anchor === '') return sorted.some((name) => name !== own);
  let scanned = 0;
  let at = hay.text.indexOf(anchor);
  while (at >= 0) {
    // The name this run is in: the last one starting at or before it.
    let lo = 0;
    let hi = hay.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if ((hay.starts[mid] ?? 0) <= at) lo = mid;
      else hi = mid - 1;
    }
    const name = sorted[lo] ?? '';
    scanned += 1;
    if (scanned > LOOKALIKE_SCAN_MAX || (name !== own && abbreviates(text, name))) return true;
    // On from the next name: one name is compared once.
    const next = hay.starts[lo + 1];
    if (next === undefined) break;
    at = hay.text.indexOf(anchor, next);
  }
  return false;
};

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

/** One way of drawing a name: the text, the characters of the name it keeps, and whether it is a run from inside it. */
type Form = { text: string; kept: number; inside?: true };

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

/** The longest common start of two cluster lists. */
const commonStart = (a: readonly string[], b: readonly string[]): number => {
  let k = 0;
  while (k < a.length && k < b.length && a[k] === b[k]) k += 1;
  return k;
};

/**
 * Every way to draw `g` cut to `room` (px), best first, given the `p` words its set shares at the start and the `s`
 * at the end, and `differs`, the cluster where it first differs from the name nearest it:
 * 1. the shared end dropped whole for "…" ("Customer 3…");
 * 2. as much of the shared start as fits, "…", its own words, then as much of the shared end as fits ("Cust… 3…");
 * 3. the end cut ("Customer 3 w…");
 * 4. less of the shared start and more of the shared end ("Cus… 3 w…": the word after its own closes it, so it can't
 *    be read as 30 to 39);
 * 5. "…" and its own words on ("…3 with…");
 * 6. runs of its clusters as long as fit with "…" for what is left out, from the word where it differs, then nearer
 *    its start, then further on ("…r 3 wi…").
 * A generator: the caller stops at the first that will do. Clusters are never split.
 */
function* formsOf(g: Glyphs, room: number, size: number, mW: number, p: number, s: number, differs: number): Generator<Form> {
  const n = g.clusters.length;
  const fit = (em: number, markers: number): boolean => em * size + markers * mW <= room + 0.01;
  const span = (a: number, b: number): number => (g.pre[b] ?? 0) - (g.pre[a] ?? 0);
  const join = (a: number, b: number): string => g.clusters.slice(a, b).join('');
  const form = (text: string): Form => ({ text, kept: clustersOf(text.split(ELLIPSIS).join('')).length });
  const ownEnd = s > 0 ? (g.ends[g.ends.length - 1 - s] ?? n) : n;
  const pEnd = p > 0 ? (g.ends[p - 1] ?? 0) : 0;
  const own = p > 0 ? pEnd + 1 : 0;
  // 1.
  if (s > 0 && fit(span(0, ownEnd), 1)) yield form(`${join(0, ownEnd)}${ELLIPSIS}`);
  /** 2 and 4: `h` clusters of the shared start, "…", its own words, and as much of the shared end as fits. */
  const middle = (h: number): Form | null => {
    const from = h > 0 ? pEnd : own;
    const base = span(0, h) + span(from, ownEnd);
    if (!fit(base, ownEnd < n ? 2 : 1)) return null;
    let e = ownEnd;
    while (e < n && fit(base + span(ownEnd, e + 1), e + 1 < n ? 2 : 1)) e += 1;
    const head = join(0, h).trimEnd();
    const tail = e < n ? `${join(ownEnd, e).trimEnd()}${ELLIPSIS}` : join(ownEnd, e);
    return form(`${head}${ELLIPSIS}${head === '' ? join(own, ownEnd) : join(from, ownEnd)}${tail}`);
  };
  let hMax = -1;
  if (p > 0) {
    for (let h = 0; h < pEnd && fit(span(0, h) + span(h > 0 ? pEnd : own, ownEnd), ownEnd < n ? 2 : 1); h += 1) hMax = h;
    const best = hMax >= 0 ? middle(hMax) : null;
    if (best !== null) yield best;
  }
  // 3.
  let k = 0;
  while (k < n && fit(span(0, k + 1), 1)) k += 1;
  if (k > 0) yield form(`${join(0, k).trimEnd()}${ELLIPSIS}`);
  // 4.
  if (p > 0 && s > 0) {
    for (let h = hMax - 1; h >= 0; h -= 1) {
      const f = middle(h);
      if (f !== null) yield f;
    }
  }
  // 5.
  if (p > 0) {
    if (fit(span(own, n), 1)) yield form(`${ELLIPSIS}${join(own, n)}`);
    else {
      let e = own;
      while (e < n && fit(span(own, e + 1), 2)) e += 1;
      if (e > own) yield form(`${ELLIPSIS}${join(own, e).trim()}${ELLIPSIS}`);
    }
  }
  // 6.
  const at = Math.min(Math.max(0, n - 1), Math.max(0, differs));
  const wordStart = [...g.starts].reverse().find((a) => a <= at) ?? 0;
  const order = [wordStart, at];
  for (let a = at - 1; a >= 0; a -= 1) order.push(a);
  for (let a = at + 1; a < n; a += 1) order.push(a);
  const seen = new Set<number>();
  for (const a of order) {
    if (seen.has(a)) continue;
    seen.add(a);
    const lead = a > 0 ? 1 : 0;
    // The furthest end that fits: the whole rest with no closing "…", else the most with one (halving: widths only grow).
    let b: number;
    if (fit(span(a, n), lead)) b = n;
    else {
      let lo = a;
      let hi = n - 1;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (fit(span(a, mid), lead + 1)) lo = mid;
        else hi = mid - 1;
      }
      b = lo;
    }
    if (b <= a || (a === 0 && b === n)) continue;
    // A space kept beside "…" is where a word starts or ends: "… 1 w…" can't be read as 11.
    yield { ...form(`${lead > 0 ? ELLIPSIS : ''}${join(a, b)}${b < n ? ELLIPSIS : ''}`), inside: true };
  }
}

/**
 * The ways one label is tried before it is given up on (left out, so an axis thins): the plain cuts come first and the
 * runs from inside it nearest where it differs, so a label that has a free one finds it long before this.
 */
const FORMS_TRIED_MAX = 32;

/** A chart's names worked out once: sorted (code unit order), the words they share, and each one's glyphs. */
type NameSet = { sorted: string[]; hay: Haystack; members: Set<string>; shared: { p: number; s: number }; glyphs: Map<string, Glyphs>; weight: number; others: Map<string, boolean> };
/**
 * The sets already worked out, by the array the caller passed: an axis that thins asks again with the same names at
 * every step, and a chart can have thousands. Only a cache (same input, same answer); dropped with the array.
 */
const nameSets = new WeakMap<readonly string[], NameSet>();
const setOf = (set: readonly string[], labels: readonly SetLabel[], weight: number): NameSet => {
  const known = nameSets.get(set);
  if (known !== undefined && known.weight === weight && labels.every((l) => l.text === '' || known.members.has(l.text))) return known;
  const sorted = [...new Set([...set, ...labels.map((l) => l.text)].filter((t) => t !== ''))].sort();
  const glyphs = new Map(sorted.map((t) => [t, glyphsOf(t, weight)]));
  const made: NameSet = { sorted, hay: haystackOf(sorted), members: new Set(sorted), shared: sharedWords([...glyphs.values()]), glyphs, weight, others: new Map() };
  if (known === undefined) nameSets.set(set, made);
  return made;
};

/**
 * The labels of one chart (an axis's kept categories, a legend's entries), each cut to its room so a reader can tell
 * which name each stands for. The one cut every category and legend label goes through, in the window and the check:
 * - a label that fits (with `FIT_SLACK` to spare) is whole;
 * - one that must be cut is drawn the first way (`formsOf`) that abbreviates its own name and no other name of
 *   `set` (the chart's every name, kept or not: "Cust… 2…" would also stand for Customer 20 to 25), keeping
 *   `minChars` (the ellipses not counted) where it can, else the most; what the set shares is dropped first
 *   ("Cust… 3…", "Customer 3…"), then the end is cut; a run from inside the name ("…r 2 w…") only when none of those
 *   will do;
 * - at equal room, once one label drops the shared end, a label that fits drops it too ("Channel 4…" beside
 *   "Channel 5…"), where that still keeps `minChars`;
 * - a label every fitting cut of which could stand for another name is '' and `distinct` is false: an axis that thins
 *   keeps fewer. So no two drawn labels read the same unless their names are the same.
 * `judge`: only whether every label is drawn whole or keeping `minChars`, read apart: the answer for the first label
 * that isn't is `{ fitted: [], distinct: false }` at once (an axis that thins asks this at every step).
 * `value` (a donut's share) follows its label after a space and is always whole: only the name is cut. Pure; bounded
 * (only a label that must be cut has its ways worked out, and only until one will do).
 */
export const fitLabelSet = (labels: readonly SetLabel[], size: number, minChars: number, options: { set?: readonly string[]; weight?: number; judge?: boolean } = {}): LabelSetFit => {
  const weight = options.weight ?? 400;
  const mW = clusterEm(ELLIPSIS, faceFor(weight)) * size;
  const { sorted, hay, shared, glyphs, others } = setOf(options.set ?? [], labels, weight);
  /** `standsForAnother`, asked once per cut and name of the set (an axis that thins asks for the same cuts again). */
  const another = (text: string, own: string): boolean => {
    const key = `${own}\u0000${text}`;
    let v = others.get(key);
    if (v === undefined) {
      v = standsForAnother(text, own, sorted, hay);
      others.set(key, v);
    }
    return v;
  };
  const glyphOf = (text: string): Glyphs => {
    let g = glyphs.get(text);
    if (g === undefined) {
      g = glyphsOf(text, weight);
      glyphs.set(text, g);
    }
    return g;
  };
  const roomOf = (l: SetLabel): number => (Number.isFinite(l.room) ? Math.max(0, l.room) : 0) * (1 - FIT_SLACK);
  const valueOf = (l: SetLabel): string => (l.value === undefined ? '' : l.value);
  const nameRooms = labels.map((l) => Math.max(0, roomOf(l) - (valueOf(l) === '' ? 0 : textWidth(` ${valueOf(l)}`, size, weight))));
  /** The cluster where `name` first differs from the names next to it in sorted order (the nearest look-alikes). */
  const differsAt = (name: string): number => {
    const at = lowerBound(sorted, name);
    const g = glyphOf(name).clusters;
    return Math.max(0, ...[sorted[at - 1], sorted[at + 1], sorted[at] === name ? undefined : sorted[at]].filter((o): o is string => o !== undefined).map((o) => commonStart(g, glyphOf(o).clusters)));
  };
  /** Whether a way of drawing `name` will do: it fits, abbreviates the name, and stands for no other name of the set. */
  const usable = (f: Form, name: string, room: number): boolean => textWidth(f.text, size, weight) <= room + 0.01 && abbreviates(f.text, name) && !another(f.text, name);
  let distinct = true;
  const choose = (l: SetLabel, i: number): Form | null => {
    const g = glyphOf(l.text);
    const room = nameRooms[i] ?? 0;
    if (g.clusters.length === 0) return null;
    if ((g.pre[g.clusters.length] ?? 0) * size <= room + 0.01) return { text: l.text, kept: g.clusters.length };
    let best: Form | null = null;
    let anyFit = false;
    let tried = 0;
    for (const f of formsOf(g, room, size, mW, shared.p, shared.s, differsAt(l.text))) {
      // A run from inside the name only when no plainer cut will do ("Busin…", not "…siness").
      if (f.inside === true && best !== null) return best;
      tried += 1;
      if (tried > FORMS_TRIED_MAX) break;
      if (textWidth(f.text, size, weight) > room + 0.01) continue;
      anyFit = true;
      if (!usable(f, l.text, room)) continue;
      if (f.kept >= minChars) return f;
      if (best === null || f.kept > best.kept) best = f;
    }
    if (best === null && anyFit) distinct = false;
    return best;
  };
  const chosen: (Form | null)[] = [];
  for (const [i, l] of labels.entries()) {
    const form = choose(l, i);
    // Only judging: the first label left out, or cut below `minChars`, settles it.
    if (options.judge === true && l.text !== '' && (form === null || (form.text !== l.text && form.kept < minChars))) return { fitted: [], distinct: false };
    chosen.push(form);
  }
  // At equal room, a whole label drops the shared end too once another of them does.
  if (shared.s > 0) {
    const roomKey = (l: SetLabel): number => Math.round(roomOf(l) * 100);
    const cutRooms = new Set(labels.filter((o, j) => (chosen[j]?.text ?? o.text) !== o.text).map(roomKey));
    labels.forEach((l, i) => {
      const mine = chosen[i];
      if (mine === null || mine === undefined || mine.text !== l.text || !cutRooms.has(roomKey(l))) return;
      const g = glyphOf(l.text);
      const ownEnd = g.ends[g.ends.length - 1 - shared.s] ?? g.clusters.length;
      const kept = g.clusters.slice(0, ownEnd);
      const drop: Form = { text: `${kept.join('')}${ELLIPSIS}`, kept: kept.length };
      if (drop.kept >= minChars && usable(drop, l.text, nameRooms[i] ?? 0)) chosen[i] = drop;
    });
  }
  const fitted = labels.map((l, i): FittedText => {
    const value = valueOf(l);
    const full = value === '' ? l.text : l.text === '' ? value : `${l.text} ${value}`;
    const name = chosen[i]?.text ?? '';
    const text = value === '' ? name : name === '' ? value : `${name} ${value}`;
    const w = textWidth(text, size, weight);
    if (w > roomOf(l) + 0.01) return { text: '', full, cut: true, w: 0 };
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
