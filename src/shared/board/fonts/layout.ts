// Text layout for the whiteboard (documentation/specs/phase-4-whiteboard-technical.md AD-2 "Text layout without a
// browser"). Pure and deterministic: no DOM, no canvas `measureText`, no `Intl`, no locale. Widths come from the
// bundled fonts' own metrics (metrics.generated.ts), so the editor, the `dc check` pictures, thumbnails and exports
// all break a line in the same place, and a sticky that clips in one clips in all of them.
//
// What it does:
// - Grapheme clusters (a base character with its combining marks, variation selectors, emoji modifiers, tags,
//   ZWJ sequences and flag pairs) are never split.
// - Line breaking is UAX 14 in a reduced form: a break after spaces, after hyphens (not before a digit: "-5"), on
//   both sides of an em dash, before and after CJK ideographs and emoji (not before closing or after opening CJK
//   punctuation), after a zero width space; never at a no-break space or word joiner; never inside a word unless the
//   word alone is wider than the line, then by cluster. Spaces at a line end hang (they take no width).
// - Widths: the face's advance; a character it lacks takes the bundled sans's advance in the same style (every
//   renderer names that face second in its font stack, faces.ts `boardFontStack`); still missing: CJK, fullwidth
//   forms and emoji 1 em, anything else 0.6 em (shaped scripts such as Arabic or Devanagari may wrap slightly
//   differently from what the system draws, Risk R-5). No kerning, no ligatures (every renderer turns them off).
// - Direction, basic: a paragraph is right to left when its first strong character is (Hebrew, Arabic and the other
//   RTL blocks), else left to right. Lines break in logical order; the spans of an RTL line are placed from the
//   right and each span carries `dir`, so the renderer's own bidi run order handles mixed text inside a span.
//   Embedding, override and isolate controls and the directional marks are removed (they would let text reorder
//   itself differently in each renderer).
// - Rich text (AD-4 `Text`): bold, italic, code (the mono face), underline, strike, links and mentions per run;
//   bullet, numbered and check lists with indent 0 to 4; a `\n` inside a run is a line break.
// - `fitText`: a sticky's shrink-then-grow (AD-4 `fit: "auto"`). Sizes come from a fixed ladder, so the result
//   is stable while the user types: adding text at the end never makes the text bigger.

import { BOARD_RUNS_MAX, BOARD_TEXT_MAX, BOARD_TEXT_SIZE_MAX, BOARD_TEXT_SIZE_MIN } from '../../limits.ts';
import type { BoardFont, BoardRichBlockType, RichText } from '../schema.ts';
import { faceIdOf, type FaceId } from './faces.ts';
import { faceMetrics, type FaceMetrics } from './metrics.ts';

/** Line height as a multiple of the size, unless the style sets its own. */
export const LINE_HEIGHT = 1.3;
/** One indent level of a list, in em. */
export const INDENT_EM = 1.25;
/** The column a list marker sits in, in em. */
export const MARKER_EM = 1.25;
/** A tab is this many spaces of its face. */
export const TAB_SPACES = 4;
/** The width, in em, of a character no bundled face covers (CJK and emoji: `WIDE_EM`). */
export const FALLBACK_EM = 0.6;
export const WIDE_EM = 1;
/** The side of a checklist box, in em. */
export const CHECK_BOX_EM = 0.8;
/** Each `fitText` step is this share of the one before. */
export const FIT_STEP = 0.9;

export type TextDir = 'ltr' | 'rtl';
export type TextAlign = 'left' | 'center' | 'right';

export type LayoutStyle = {
  font: BoardFont;
  /** Board units (pixels at 100%). */
  size: number;
  /** The weight and slant of the whole text; a run's `b` and `i` add to it. */
  bold?: boolean;
  italic?: boolean;
  /** Multiple of `size`; default `LINE_HEIGHT`. */
  lineHeight?: number;
  /** Default: left for a left-to-right paragraph, right for a right-to-left one. */
  align?: TextAlign;
  /** Default `auto`: from each paragraph's first strong character. */
  dir?: 'auto' | TextDir;
  /** When set, `overflow` says the text is taller than this. */
  maxHeight?: number;
};

export type LaidSpan = {
  text: string;
  /** Left edge, from the box's left. */
  x: number;
  width: number;
  face: FaceId;
  size: number;
  dir: TextDir;
  underline: boolean;
  strike: boolean;
  code: boolean;
  /** The run's link as written (renderers check it with `safeLink` before using it), or null. */
  link: string | null;
  mention: boolean;
};

export type LaidMarker =
  | { kind: 'bullet' | 'number'; text: string; x: number; width: number; face: FaceId }
  | { kind: 'check'; checked: boolean; x: number; width: number; box: { x: number; y: number; w: number; h: number } };

export type LaidLine = {
  /** Top of the line box, from the box's top. */
  top: number;
  /** Baseline, from the box's top. */
  baseline: number;
  height: number;
  /** Left and width of the drawn content (trailing spaces excluded). */
  left: number;
  width: number;
  dir: TextDir;
  spans: LaidSpan[];
  /** On the first line of a list item only. */
  marker: LaidMarker | null;
  /** Which paragraph (rich block, or line of a plain string) the line belongs to. */
  block: number;
  /** A checked checklist item (renderers may dim or strike it). */
  checked: boolean;
};

export type TextLayout = {
  lines: LaidLine[];
  /** The widest line plus its indent: the width an auto-width text needs. */
  width: number;
  height: number;
  /** The box width the lines were aligned in (the given width, or `width` when there was none). */
  boxWidth: number;
  size: number;
  lineHeight: number;
  /** Taller than `style.maxHeight`, or text past the caps was left out. */
  overflow: boolean;
  /** A word had to be split because it alone was wider than the line. */
  broken: boolean;
  /** Text past `BOARD_TEXT_MAX` characters or `BOARD_RUNS_MAX` runs was left out. */
  truncated: boolean;
  /** Every face the spans and markers use (with the sans of the same style when it stood in), sorted. */
  faces: FaceId[];
};

// ---- characters ----

const ZWJ = 0x200d;
const ZWSP = 0x200b;

const inRanges = (cp: number, ranges: readonly number[]): boolean => {
  for (let i = 0; i + 1 < ranges.length; i += 2) {
    const lo = ranges[i] ?? 0;
    if (cp < lo) return false;
    if (cp <= (ranges[i + 1] ?? 0)) return true;
  }
  return false;
};

// Sorted [lo, hi] pairs.
const EXTEND = [0x0300, 0x036f, 0x0483, 0x0489, 0x0591, 0x05bd, 0x0610, 0x061a, 0x064b, 0x065f, 0x0670, 0x0670, 0x06d6, 0x06dc, 0x06df, 0x06e4, 0x0e31, 0x0e31, 0x0e34, 0x0e3a, 0x0e47, 0x0e4e, 0x1ab0, 0x1aff, 0x1dc0, 0x1dff, 0x200c, 0x200c, 0x20d0, 0x20ff, 0xfe00, 0xfe0f, 0xfe20, 0xfe2f, 0x1f3fb, 0x1f3ff, 0xe0020, 0xe007f, 0xe0100, 0xe01ef];
const ZERO_WIDTH = [0x00ad, 0x00ad, 0x034f, 0x034f, 0x180e, 0x180e, 0x200b, 0x200d, 0x2060, 0x2064, 0xfe00, 0xfe0f, 0xfeff, 0xfeff, 0xe0000, 0xe007f, 0xe0100, 0xe01ef];
/** Removed before layout: directional marks and the embedding, override and isolate controls. */
const BIDI_CONTROLS = [0x061c, 0x061c, 0x200e, 0x200f, 0x202a, 0x202e, 0x2066, 0x2069];
const WIDE = [0x1100, 0x115f, 0x231a, 0x231b, 0x2329, 0x232a, 0x2e80, 0x303e, 0x3041, 0x33ff, 0x3400, 0x4dbf, 0x4e00, 0x9fff, 0xa000, 0xa4cf, 0xa960, 0xa97f, 0xac00, 0xd7a3, 0xf900, 0xfaff, 0xfe10, 0xfe19, 0xfe30, 0xfe6f, 0xff00, 0xff60, 0xffe0, 0xffe6, 0x16fe0, 0x18aff, 0x1b000, 0x1b2ff, 0x1f000, 0x1faff, 0x20000, 0x3fffd];
const EMOJI = [0x1f000, 0x1faff];
const REGIONAL = [0x1f1e6, 0x1f1ff];
/** CJK closing punctuation: no break before it. */
const CLOSING = [0x3001, 0x3002, 0x3009, 0x3009, 0x300b, 0x300b, 0x300d, 0x300d, 0x300f, 0x300f, 0x3011, 0x3011, 0x3015, 0x3015, 0x3017, 0x3017, 0x3019, 0x3019, 0x301b, 0x301b, 0x30fc, 0x30fc, 0xff01, 0xff01, 0xff09, 0xff09, 0xff0c, 0xff0c, 0xff0e, 0xff0e, 0xff1a, 0xff1b, 0xff1f, 0xff1f, 0xff3d, 0xff3d, 0xff5d, 0xff5d];
/** CJK opening punctuation: no break after it. */
const OPENING = [0x3008, 0x3008, 0x300a, 0x300a, 0x300c, 0x300c, 0x300e, 0x300e, 0x3010, 0x3010, 0x3014, 0x3014, 0x3016, 0x3016, 0x3018, 0x3018, 0x301a, 0x301a, 0xff08, 0xff08, 0xff3b, 0xff3b, 0xff5b, 0xff5b];
const SPACES = [0x0009, 0x0009, 0x0020, 0x0020, 0x1680, 0x1680, 0x2000, 0x2006, 0x2008, 0x200a, 0x205f, 0x205f, 0x3000, 0x3000];
/** No break on either side. */
const GLUE = [0x00a0, 0x00a0, 0x2007, 0x2007, 0x2060, 0x2060, 0x202f, 0x202f, 0xfeff, 0xfeff];
const HYPHENS = [0x002d, 0x002d, 0x00ad, 0x00ad, 0x058a, 0x058a, 0x2010, 0x2010, 0x2012, 0x2013];
const EM_DASH = 0x2014;
const RTL = [0x0590, 0x08ff, 0xfb1d, 0xfdff, 0xfe70, 0xfefe, 0x10800, 0x10fff, 0x1e800, 0x1efff];
const LTR = [0x0041, 0x005a, 0x0061, 0x007a, 0x00aa, 0x00aa, 0x00b5, 0x00b5, 0x00ba, 0x00ba, 0x00c0, 0x00d6, 0x00d8, 0x00f6, 0x00f8, 0x02b8, 0x0370, 0x03ff, 0x0400, 0x058f, 0x0900, 0x1fff, 0x2c00, 0x2dff, 0x3040, 0x9fff, 0xa000, 0xd7ff, 0xf900, 0xfaff, 0xff21, 0xff3a, 0xff41, 0xff5a, 0x10000, 0x107ff, 0x20000, 0x3fffd];

const isControl = (cp: number): boolean => (cp < 0x20 && cp !== 0x09) || (cp >= 0x7f && cp <= 0x9f);

/** The text with what layout drops removed: carriage returns, C0 and C1 controls but tab and line feed, bidi controls. */
const clean = (text: string): string => {
  let out = '';
  for (const char of text) {
    const cp = char.codePointAt(0) ?? 0;
    if (cp === 0x0a) out += char;
    else if (isControl(cp) || inRanges(cp, BIDI_CONTROLS)) continue;
    else out += char;
  }
  return out;
};

/** Grapheme-like clusters (see the file comment). Fixed rules, so every engine and Unicode version agrees. */
export const clustersOf = (text: string): string[] => {
  const cps = Array.from(text);
  const out: string[] = [];
  let i = 0;
  while (i < cps.length) {
    let cluster = cps[i] ?? '';
    const base = cluster.codePointAt(0) ?? 0;
    i += 1;
    if (inRanges(base, REGIONAL) && i < cps.length && inRanges(cps[i]?.codePointAt(0) ?? 0, REGIONAL)) {
      cluster += cps[i] ?? '';
      i += 1;
    }
    while (i < cps.length) {
      const cp = cps[i]?.codePointAt(0) ?? 0;
      if (inRanges(cp, EXTEND)) {
        cluster += cps[i] ?? '';
        i += 1;
      } else if (cp === ZWJ) {
        cluster += cps[i] ?? '';
        i += 1;
        if (i < cps.length) {
          cluster += cps[i] ?? '';
          i += 1;
        }
      } else break;
    }
    out.push(cluster);
  }
  return out;
};

const firstCp = (cluster: string): number => cluster.codePointAt(0) ?? 0;

const isEmojiCluster = (cluster: string): boolean => {
  const base = firstCp(cluster);
  if (inRanges(base, EMOJI)) return true;
  // A text symbol asked for in emoji presentation (U+FE0F), or a keycap (#️⃣).
  for (const char of cluster) if (char === '️' || char === '⃣') return true;
  return false;
};

/** The face a character is measured with: the run's face, else the sans of the same style, else none. */
const measureCp = (cp: number, face: FaceMetrics, sans: FaceMetrics): { em: number; sans: boolean } => {
  if (cp === 0x09) return { em: TAB_SPACES * (face.advance(0x20) ?? sans.advance(0x20) ?? 0.25), sans: false };
  if (inRanges(cp, ZERO_WIDTH)) return { em: 0, sans: false };
  const own = face.advance(cp);
  if (own !== undefined) return { em: own, sans: false };
  const fallback = sans.advance(cp);
  if (fallback !== undefined) return { em: fallback, sans: true };
  if (inRanges(cp, EXTEND)) return { em: 0, sans: false };
  return { em: inRanges(cp, WIDE) ? WIDE_EM : FALLBACK_EM, sans: false };
};

// ---- the input as paragraphs of styled clusters ----

type RunStyle = { face: FaceId; underline: boolean; strike: boolean; code: boolean; link: string | null; mention: boolean };

type Atom = { text: string; em: number; run: number; space: boolean; sans: boolean };

type Paragraph = {
  atoms: Atom[];
  runs: RunStyle[];
  block: number;
  /** First line of a block (gets the marker). */
  first: boolean;
  kind: BoardRichBlockType;
  indent: number;
  checked: boolean;
  /** For `oli`: its number. */
  number: number;
};

type Source = { paragraphs: Paragraph[]; truncated: boolean };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

type RawRun = { t: string; b: boolean; i: boolean; u: boolean; s: boolean; code: boolean; link: string | null; mention: boolean };
type RawBlock = { kind: BoardRichBlockType; indent: number; checked: boolean; runs: RawRun[] };

const BLOCK_KINDS: ReadonlySet<string> = new Set(['p', 'li', 'oli', 'check']);

/** The text as blocks, cut at the caps. Agent data is untrusted: anything malformed reads as nothing. */
const readBlocks = (text: RichText | null | undefined): { blocks: RawBlock[]; truncated: boolean } => {
  let budget = BOARD_TEXT_MAX;
  let runBudget = BOARD_RUNS_MAX;
  let truncated = false;
  const take = (t: string): string => {
    if (t.length <= budget) {
      budget -= t.length;
      return t;
    }
    truncated = true;
    // Never cut a surrogate pair in half.
    let cut = budget;
    const code = t.charCodeAt(cut - 1);
    if (cut > 0 && code >= 0xd800 && code <= 0xdbff) cut -= 1;
    budget = 0;
    return t.slice(0, Math.max(0, cut));
  };
  const plain = (t: string): RawRun => ({ t: take(t), b: false, i: false, u: false, s: false, code: false, link: null, mention: false });
  if (typeof text === 'string') return { blocks: [{ kind: 'p', indent: 0, checked: false, runs: [plain(text)] }], truncated };
  if (!isRecord(text) || !Array.isArray(text.blocks)) return { blocks: [], truncated: false };
  const blocks: RawBlock[] = [];
  for (const raw of text.blocks as unknown[]) {
    if (budget === 0 || runBudget === 0) {
      truncated = true;
      break;
    }
    if (!isRecord(raw)) continue;
    const kind = typeof raw.type === 'string' && BLOCK_KINDS.has(raw.type) ? (raw.type as BoardRichBlockType) : 'p';
    const indent = typeof raw.indent === 'number' && Number.isInteger(raw.indent) ? Math.min(4, Math.max(0, raw.indent)) : 0;
    const runs: RawRun[] = [];
    for (const run of Array.isArray(raw.runs) ? (raw.runs as unknown[]) : []) {
      if (runBudget === 0 || budget === 0) {
        truncated = true;
        break;
      }
      if (!isRecord(run) || typeof run.t !== 'string') continue;
      runBudget -= 1;
      runs.push({
        t: take(run.t),
        b: run.b === true,
        i: run.i === true,
        u: run.u === true,
        s: run.s === true,
        code: run.code === true,
        link: typeof run.link === 'string' ? run.link : null,
        mention: isRecord(run.mention),
      });
    }
    blocks.push({ kind, indent, checked: kind === 'check' && raw.checked === true, runs });
  }
  return { blocks, truncated };
};

const toParagraphs = (text: RichText | null | undefined, style: LayoutStyle): Source => {
  const { blocks, truncated } = readBlocks(text);
  const sans = (bold: boolean, italic: boolean): FaceMetrics => faceMetrics(faceIdOf('sans', bold, italic));
  const paragraphs: Paragraph[] = [];
  // Numbered lists count per indent level; any other block at or below a level restarts that level's count.
  const counters: number[] = [0, 0, 0, 0, 0];
  blocks.forEach((block, blockIndex) => {
    let number = 0;
    if (block.kind === 'oli') {
      counters[block.indent] = (counters[block.indent] ?? 0) + 1;
      for (let level = block.indent + 1; level < counters.length; level += 1) counters[level] = 0;
      number = counters[block.indent] ?? 1;
    } else for (let level = block.indent; level < counters.length; level += 1) counters[level] = 0;
    const runs: RunStyle[] = [];
    let current: Paragraph = { atoms: [], runs, block: blockIndex, first: true, kind: block.kind, indent: block.indent, checked: block.checked, number };
    const out: Paragraph[] = [current];
    block.runs.forEach((run) => {
      const bold = style.bold === true || run.b;
      const italic = style.italic === true || run.i;
      const face = faceIdOf(run.code ? 'mono' : style.font, bold, italic);
      const metrics = faceMetrics(face);
      const fallback = sans(bold, italic);
      const runIndex = runs.length;
      runs.push({ face, underline: run.u, strike: run.s, code: run.code, link: run.link, mention: run.mention });
      const lines = clean(run.t).split('\n');
      lines.forEach((line, lineIndex) => {
        if (lineIndex > 0) {
          current = { atoms: [], runs, block: blockIndex, first: false, kind: block.kind, indent: block.indent, checked: block.checked, number };
          out.push(current);
        }
        for (const cluster of clustersOf(line)) {
          const base = firstCp(cluster);
          let em = 0;
          let usedSans = false;
          if (isEmojiCluster(cluster)) em = WIDE_EM;
          else
            for (const char of cluster) {
              const measured = measureCp(char.codePointAt(0) ?? 0, metrics, fallback);
              em += measured.em;
              usedSans ||= measured.sans;
            }
          // A tab reaches the renderers as the spaces it was measured as, so it draws the same width everywhere.
          current.atoms.push({ text: base === 0x09 ? ' '.repeat(TAB_SPACES) : cluster, em, run: runIndex, space: inRanges(base, SPACES), sans: usedSans });
        }
      });
    });
    paragraphs.push(...out);
  });
  return { paragraphs, truncated };
};

// ---- breaking ----

const canBreakBetween = (prev: Atom, next: Atom): boolean => {
  const a = firstCp(prev.text);
  const b = firstCp(next.text);
  if (inRanges(a, GLUE) || inRanges(b, GLUE)) return false;
  if (next.space) return false;
  if (prev.space || a === ZWSP) return true;
  if (inRanges(a, HYPHENS)) {
    if (a === 0x2d && b >= 0x30 && b <= 0x39) return false;
    return !inRanges(b, HYPHENS);
  }
  if (a === EM_DASH || b === EM_DASH) return !(a === EM_DASH && b === EM_DASH);
  const wideA = inRanges(a, WIDE) || isEmojiCluster(prev.text);
  const wideB = inRanges(b, WIDE) || isEmojiCluster(next.text);
  if (inRanges(b, CLOSING) || inRanges(a, OPENING)) return false;
  return wideA || wideB;
};

type Piece = { from: number; to: number };

/**
 * Greedy line breaking of one paragraph: `[from, to)` atom ranges per line, trailing spaces included in the range
 * (they hang). `width` null: no wrapping.
 */
const breakParagraph = (atoms: readonly Atom[], size: number, width: number | null): { lines: Piece[]; broken: boolean } => {
  if (atoms.length === 0) return { lines: [{ from: 0, to: 0 }], broken: false };
  // Segments: a word and the spaces after it, ending where a break is allowed.
  const segments: { from: number; to: number; ink: number; tail: number }[] = [];
  let from = 0;
  for (let k = 1; k <= atoms.length; k += 1) {
    const prev = atoms[k - 1];
    const next = atoms[k];
    if (next === undefined || (prev !== undefined && canBreakBetween(prev, next))) {
      let ink = 0;
      let tail = 0;
      for (let n = from; n < k; n += 1) {
        const atom = atoms[n];
        if (atom === undefined) continue;
        if (atom.space) tail += atom.em * size;
        else {
          ink += tail + atom.em * size;
          tail = 0;
        }
      }
      segments.push({ from, to: k, ink, tail });
      from = k;
    }
  }
  if (width === null) return { lines: [{ from: 0, to: atoms.length }], broken: false };
  const lines: Piece[] = [];
  let broken = false;
  let lineFrom = 0;
  let lineInk = 0; // drawn width so far, without the hanging spaces after it
  let lineTail = 0; // spaces after the last word on the line
  let empty = true;
  const close = (to: number): void => {
    lines.push({ from: lineFrom, to });
    lineFrom = to;
    lineInk = 0;
    lineTail = 0;
    empty = true;
  };
  for (const segment of segments) {
    if (!empty && lineInk + lineTail + segment.ink <= width) {
      lineInk += lineTail + segment.ink;
      lineTail = segment.tail;
      continue;
    }
    if (!empty) close(segment.from);
    if (segment.ink <= width) {
      lineInk = segment.ink;
      lineTail = segment.tail;
      empty = false;
      continue;
    }
    // The word alone is wider than the line: split it by cluster, at least one cluster a line.
    broken = true;
    let ink = 0;
    for (let n = segment.from; n < segment.to; n += 1) {
      const atom = atoms[n];
      if (atom === undefined) continue;
      const w = atom.em * size;
      if (atom.space) {
        lineTail += w;
        continue;
      }
      if (!empty && ink + lineTail + w > width) {
        close(n);
        ink = 0;
      }
      ink += lineTail + w;
      lineTail = 0;
      lineInk = ink;
      empty = false;
    }
  }
  if (!empty || lines.length === 0) lines.push({ from: lineFrom, to: atoms.length });
  return { lines, broken };
};

const paragraphDir = (atoms: readonly Atom[], wanted: LayoutStyle['dir']): TextDir => {
  if (wanted === 'ltr' || wanted === 'rtl') return wanted;
  for (const atom of atoms) {
    const cp = firstCp(atom.text);
    if (inRanges(cp, RTL)) return 'rtl';
    if (inRanges(cp, LTR)) return 'ltr';
  }
  return 'ltr';
};

const round = (n: number): number => Math.round(n * 1000) / 1000;

const safeSize = (size: number): number => (Number.isFinite(size) && size > 0 ? Math.min(size, BOARD_TEXT_SIZE_MAX * 10) : 16);

/** How many layouts have been made since the start: what a test reads to hold a caller to a bound on its work. */
export const layoutStats = { calls: 0 };

/**
 * Lays `text` out in a box `width` wide (null: no wrapping, as an auto-width text). Coordinates are in board units
 * from the box's top left. Same input, same output, on every surface.
 */
export function layoutText(text: RichText | null | undefined, style: LayoutStyle, width: number | null): TextLayout {
  layoutStats.calls += 1;
  const size = safeSize(style.size);
  const lineHeight = size * (typeof style.lineHeight === 'number' && Number.isFinite(style.lineHeight) && style.lineHeight > 0 ? style.lineHeight : LINE_HEIGHT);
  const boxWidthIn = width === null || !Number.isFinite(width) ? null : Math.max(0, width);
  const { paragraphs, truncated } = toParagraphs(text, style);
  const baseFace = faceMetrics(faceIdOf(style.font, style.bold === true, style.italic === true));
  const faces = new Set<FaceId>();
  let broken = false;

  type Pending = { para: Paragraph; piece: Piece; dir: TextDir; indent: number; ink: number };
  const pending: Pending[] = [];
  for (const para of paragraphs) {
    const listed = para.kind !== 'p';
    const indent = (para.indent * INDENT_EM + (listed ? MARKER_EM : 0)) * size;
    const available = boxWidthIn === null ? null : Math.max(0, boxWidthIn - indent);
    const result = breakParagraph(para.atoms, size, available);
    broken ||= result.broken;
    const dir = paragraphDir(para.atoms, style.dir);
    for (const piece of result.lines) {
      let end = piece.to;
      while (end > piece.from && para.atoms[end - 1]?.space === true) end -= 1;
      let ink = 0;
      for (let n = piece.from; n < end; n += 1) ink += (para.atoms[n]?.em ?? 0) * size;
      pending.push({ para, piece: { from: piece.from, to: end }, dir, indent, ink });
    }
  }
  if (paragraphs.length === 0) {
    return { lines: [], width: 0, height: 0, boxWidth: boxWidthIn ?? 0, size, lineHeight, overflow: truncated, broken: false, truncated, faces: [] };
  }

  const contentWidth = pending.reduce((max, line) => Math.max(max, line.indent + line.ink), 0);
  const boxWidth = boxWidthIn ?? contentWidth;
  const ascent = baseFace.ascent * size;
  const descent = baseFace.descent * size;
  const lines: LaidLine[] = pending.map((line, index) => {
    const top = index * lineHeight;
    const baseline = top + (lineHeight - (ascent + descent)) / 2 + ascent;
    const align: TextAlign = style.align ?? (line.dir === 'rtl' ? 'right' : 'left');
    const room = Math.max(0, boxWidth - line.indent - line.ink);
    const offset = align === 'left' ? 0 : align === 'right' ? room : room / 2;
    // Left to right: indent on the left. Right to left: indent on the right, so content sits in [0, box - indent].
    const left = line.dir === 'ltr' ? line.indent + offset : offset;
    // Spans: consecutive atoms of one run, in logical order; placed from the left (ltr) or the right (rtl).
    const spans: LaidSpan[] = [];
    let cursor = 0;
    for (let n = line.piece.from; n < line.piece.to; n += 1) {
      const atom = line.para.atoms[n];
      if (atom === undefined) continue;
      const w = atom.em * size;
      const last = spans[spans.length - 1];
      const run = line.para.runs[atom.run];
      if (run === undefined) continue;
      if (atom.sans) faces.add(faceIdOf('sans', run.face.includes('bold'), run.face.includes('italic')));
      if (last !== undefined && sameRun(line.para.runs, atom.run, spanRun.get(last))) {
        last.text += atom.text;
        last.width += w;
      } else {
        const span: LaidSpan = { text: atom.text, x: cursor, width: w, face: run.face, size, dir: line.dir, underline: run.underline, strike: run.strike, code: run.code, link: run.link, mention: run.mention };
        spanRun.set(span, atom.run);
        spans.push(span);
        faces.add(run.face);
      }
      cursor += w;
    }
    for (const span of spans) {
      span.x = round(line.dir === 'ltr' ? left + span.x : left + line.ink - span.x - span.width);
      span.width = round(span.width);
    }
    let marker: LaidMarker | null = null;
    if (line.para.first && line.para.kind !== 'p') {
      const indentStart = line.para.indent * INDENT_EM * size;
      const column = MARKER_EM * size;
      const markerX = line.dir === 'ltr' ? indentStart : boxWidth - indentStart - column;
      if (line.para.kind === 'check') {
        const side = CHECK_BOX_EM * size;
        const boxX = line.dir === 'ltr' ? markerX : markerX + column - side;
        marker = { kind: 'check', checked: line.para.checked, x: round(markerX), width: round(column), box: { x: round(boxX), y: round(baseline - side * 0.85), w: round(side), h: round(side) } };
      } else {
        const label = line.para.kind === 'li' ? '•' : `${line.para.number}.`;
        let em = 0;
        for (const char of label) em += measureCp(char.codePointAt(0) ?? 0, baseFace, baseFace).em;
        const w = em * size;
        const textX = line.dir === 'ltr' ? markerX : markerX + column - w;
        marker = { kind: line.para.kind === 'li' ? 'bullet' : 'number', text: label, x: round(textX), width: round(w), face: baseFace.id };
        faces.add(baseFace.id);
      }
    }
    return {
      top: round(top),
      baseline: round(baseline),
      height: round(lineHeight),
      left: round(left),
      width: round(line.ink),
      dir: line.dir,
      spans,
      marker,
      block: line.para.block,
      checked: line.para.checked,
    };
  });
  const height = round(lines.length * lineHeight);
  const overflow = truncated || (typeof style.maxHeight === 'number' && Number.isFinite(style.maxHeight) && height > style.maxHeight + 1e-6);
  return { lines, width: round(contentWidth), height, boxWidth: round(boxWidth), size, lineHeight: round(lineHeight), overflow, broken, truncated, faces: [...faces].sort() };
}

// Which run a span was made from, while its line is being built (spans of two runs of one face stay apart, so a
// link or a mention is never merged into the text around it).
const spanRun = new WeakMap<LaidSpan, number>();
const sameRun = (runs: readonly RunStyle[], a: number, b: number | undefined): boolean => {
  if (b === undefined) return false;
  if (a === b) return true;
  const x = runs[a];
  const y = runs[b];
  return x !== undefined && y !== undefined && x.face === y.face && x.underline === y.underline && x.strike === y.strike && x.code === y.code && x.link === y.link && !x.mention && !y.mention;
};

// ---- shrink then grow ----

/** The sizes `fitText` tries, largest first: `size`, then each `FIT_STEP` of the last (to a quarter unit), then `min`. */
export const fitLadder = (size: number, min: number = BOARD_TEXT_SIZE_MIN): number[] => {
  const top = safeSize(size);
  const floor = Math.min(top, Math.max(1, Number.isFinite(min) ? min : BOARD_TEXT_SIZE_MIN));
  const sizes = [top];
  let next = Math.round(top * FIT_STEP * 4) / 4;
  while (next > floor) {
    if (next < (sizes[sizes.length - 1] ?? top)) sizes.push(next);
    next = Math.round(next * FIT_STEP * 4) / 4;
  }
  if ((sizes[sizes.length - 1] ?? top) > floor) sizes.push(floor);
  return sizes;
};

export type FitResult = {
  size: number;
  layout: TextLayout;
  /** The box height the text needs: the given height, or more when even the smallest size did not fit (grow). */
  height: number;
  shrunk: boolean;
  grew: boolean;
};

/**
 * A sticky's `fit: "auto"`: the largest size on the ladder at which the text fits the box without splitting a word;
 * when none does, the smallest size and a taller box. Stable while typing: text added at the end never fits at a
 * larger size than before, so the text only ever steps down as the user types and never flickers between sizes.
 */
export function fitText(text: RichText | null | undefined, style: LayoutStyle, box: { w: number; h: number }, minSize?: number): FitResult {
  const ladder = fitLadder(style.size, minSize);
  const boxH = Number.isFinite(box.h) ? Math.max(0, box.h) : 0;
  let layout: TextLayout | null = null;
  for (const size of ladder) {
    layout = layoutText(text, { ...style, size, maxHeight: boxH }, box.w);
    if (!layout.broken && !layout.overflow) return { size, layout, height: boxH, shrunk: size < (ladder[0] ?? size), grew: false };
  }
  // Even the smallest size does not fit: keep it and grow the box. `layout` is the smallest size's (the ladder is never empty).
  const last = layout ?? layoutText(text, { ...style, size: ladder[ladder.length - 1] ?? style.size }, box.w);
  const height = Math.max(boxH, last.height);
  return { size: last.size, layout: { ...last, overflow: last.truncated }, height, shrunk: ladder.length > 1, grew: height > boxH };
}
