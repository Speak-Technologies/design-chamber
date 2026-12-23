// Find and replace on the canvas (documentation/specs/phase-4-library-and-canvas-technical.md AD-H7, threat T5;
// WP-C6). Pure: the page runs `findInSource` over each screen's source to list and step through the matches, the
// service runs `planReplace` again on the bytes it is about to change, and the harness fake runs both.
//
// What is searched (T5): text the browser shows, one text node at a time. A text node is a run of characters
// between two pieces of markup inside an element that has an explicit end tag, is not inert (not in `<head>`, a
// template, a noscript, and not a raw-text element: script, style, textarea, title, xmp, iframe, noembed,
// noframes, plaintext) and is not foreign (svg, math). A tag, a comment, a CDATA section or a stray end tag always
// ends a text node, so a match never spans an element boundary, and nothing in an attribute, a comment, a script or
// a style is ever found. Character references are decoded first (`&amp;` is found by `&`), and a text node holding
// a reference the scanner can't decode is left out whole (`unreadable` counts them).
//
// How text compares:
//   - literally, never as a pattern: `.*` finds a dot and a star;
//   - a run of ASCII whitespace (spaces, tabs, line breaks, CRLF) is one space, as the browser shows it, so
//     "Sign in" finds "Sign\n    in"; a no-break space also reads as a space;
//   - without Match case, each character is lower-cased on its own with the locale-free one-to-one mapping
//     (`toLowerCase`), and a character whose lower case is longer is kept as it is: "İ" finds only "İ", "I" finds
//     "i" and never the dotless "ı" (no Turkish rules), "ß" finds only "ß" and "ẞ" (never "ss");
//   - the source is never normalised; the query is tried as typed and in its NFC and NFD forms, so "é" typed one
//     way finds it written the other way;
//   - a match never begins or ends inside a character: not next to a combining mark or a zero-width joiner;
//   - Whole word: no letter, digit, mark or underscore right before or after the match (only checked at an end of
//     the query that is itself such a character).
//
// Replace writes the replacement as text (`escapeText`: & < > escaped), only inside the matched run of one text
// node, and re-scans the result (`verifyReplace`): every element in the same place with the same tags and parents,
// every byte outside the replaced runs the same, and every text node reading exactly as expected. A replacement
// that would join an `&` or `<` already in the text into a reference or a tag fails that check and is refused.
//
// Bounds: at most `FIND_MATCHES_MAX` matches (then `capped`), and a comparison budget that ends the search early
// (also `capped`). A query longer than `PLAIN_SEARCH_MAX` is searched with a table (Knuth-Morris-Pratt), because the
// engine's own `indexOf` compares almost the whole query at almost every place of a text made to nearly match. So a
// hostile query over a 2 MB screen, or a 5 MB drawings file, takes time in line with its size.

import { bodyOf } from './element-target.ts';
import { ELEMENT_DEPTH_MAX, SOURCE_TEXT_MAX, TEXT_EDIT_MAX } from './limits.ts';
import { commentLikeEnd, decodeText, escapeText, scanHtml, tagLikeEnd, type DecodedText, type Range, type ScanTree } from './source-edit.ts';

/** Matches one search answers (per screen, per note); past it the search says `capped` and Replace refuses. */
export const FIND_MATCHES_MAX = 10_000;
/** Characters a query or a replacement may hold (the text editor's own cap). */
export const FIND_TEXT_MAX = TEXT_EDIT_MAX;
/** Characters compared, at most, before one search gives up (`capped`). */
export const FIND_WORK_MAX = 50_000_000;

export type FindOptions = { matchCase: boolean; wholeWord: boolean };

export type FindMatch = {
  /** Raw source offsets [from, to) of the matched run (UTF-16 code units, as the scanner counts). */
  from: number;
  to: number;
  /** The scan index of the element the text node sits in. */
  element: number;
  /** That element as the frame's `highlight` and a lock's anchor name it (`body > p:nth-of-type(2)`); null outside `<body>` or too deep. */
  selector: string | null;
  /** The matched text as the page shows it (references decoded). */
  text: string;
  /** In a locked part (the element or one around it): Replace leaves it as it is. */
  locked: boolean;
};

export type FindResult = {
  /** In document order. */
  matches: FindMatch[];
  /** More than `FIND_MATCHES_MAX` matches, or the comparison budget ran out: the list is not complete. */
  capped: boolean;
  /** Text nodes left out because a reference in them can't be decoded. */
  unreadable: number;
};

/** A character a query or replacement may not hold: line breaks and other controls (tab is fine), bidi embeddings, overrides and isolates, lone surrogates. */
const BAD_CHARACTER = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

/** Why a query or replacement can't be used, or null: 'empty' (nothing but whitespace, query only), 'long', 'characters'. */
export const findTextProblem = (value: string, kind: 'find' | 'replace'): 'empty' | 'long' | 'characters' | null => {
  if (value.length > FIND_TEXT_MAX) return 'long';
  if (BAD_CHARACTER.test(value)) return 'characters';
  if (kind === 'find' && /^[\t\n\f\r \u00a0]*$/.test(value)) return 'empty';
  return null;
};

// ---- text nodes ----

type Segment = { element: number; from: number; to: number; decoded: DecodedText | null };

const isAsciiWs = (code: number): boolean => code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d;
const isAsciiLetter = (code: number): boolean => (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);

/** Whether text directly inside this element is shown text a find may reach (see the file comment). */
const holdsText = (tree: ScanTree, index: number): boolean => {
  const element = tree.elements[index];
  return element !== undefined && element.endTag !== null && !element.inert && !element.foreign && element.tag !== 'html' && element.tag !== 'head';
};

/** Split raw[from, to) at every piece of markup the text decoder would skip (comments, CDATA, stray tags). */
const splitAtMarkup = (raw: string, from: number, to: number, element: number, out: Segment[]): void => {
  let start = from;
  let at = raw.indexOf('<', from);
  while (at !== -1 && at < to) {
    let end = -1;
    if (raw.startsWith('<!', at) || raw.startsWith('<?', at)) end = commentLikeEnd(raw, at, to);
    else if (raw.startsWith('</', at) || isAsciiLetter(raw.charCodeAt(at + 1))) end = tagLikeEnd(raw, at, to);
    if (end === -1) {
      at = raw.indexOf('<', at + 1);
      continue;
    }
    out.push({ element, from: start, to: at, decoded: decodeText(raw, start, at) });
    start = end;
    at = raw.indexOf('<', end);
  }
  out.push({ element, from: start, to, decoded: decodeText(raw, start, to) });
};

/** Every text node a find may reach, in document order (empty ones included, so a replace that empties one keeps the count). */
const textSegmentsOf = (tree: ScanTree): Segment[] => {
  const out: Segment[] = [];
  tree.elements.forEach((element, index) => {
    if (!holdsText(tree, index)) return;
    let at = element.inner[0];
    for (const child of element.childElements) {
      const inner = tree.elements[child];
      if (inner === undefined) continue;
      splitAtMarkup(tree.text, at, inner.startTag[0], index, out);
      at = inner.endTag?.[1] ?? inner.inner[1];
    }
    splitAtMarkup(tree.text, at, element.inner[1], index, out);
  });
  return out.sort((a, b) => a.from - b.from);
};

// ---- folding ----

type Folded = { text: string; map: Range[] };

const foldChar = (char: string, matchCase: boolean): string => {
  if (matchCase) return char;
  const lower = char.toLowerCase();
  return lower.length === char.length ? lower : char;
};

/** The comparable form of a text: whitespace runs as one space, a no-break space as a space, case folded; `map` gives each unit's range in `text`. */
const fold = (text: string, matchCase: boolean): Folded => {
  let out = '';
  const map: Range[] = [];
  let i = 0;
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (isAsciiWs(code)) {
      const start = i;
      while (i < text.length && isAsciiWs(text.charCodeAt(i))) i += 1;
      out += ' ';
      map.push([start, i]);
      continue;
    }
    if (code === 0xa0) {
      out += ' ';
      map.push([i, i + 1]);
      i += 1;
      continue;
    }
    const point = text.codePointAt(i) ?? code;
    const width = point > 0xffff ? 2 : 1;
    const folded = foldChar(text.slice(i, i + width), matchCase);
    for (let k = 0; k < folded.length; k += 1) map.push([i, i + width]);
    out += folded;
    i += width;
  }
  return { text: out, map };
};

const WORD = /[\p{L}\p{N}\p{M}_]/u;
const JOINS = /[\p{M}\u200d]/u;
const pointAt = (text: string, at: number): string => (at < 0 || at >= text.length ? '' : String.fromCodePoint(text.codePointAt(at) ?? 0));
const pointBefore = (text: string, at: number): string => {
  if (at <= 0) return '';
  const low = text.charCodeAt(at - 1);
  const start = at >= 2 && low >= 0xdc00 && low <= 0xdfff && text.charCodeAt(at - 2) >= 0xd800 && text.charCodeAt(at - 2) <= 0xdbff ? at - 2 : at - 1;
  return pointAt(text, start);
};

/** The query's comparable forms: as typed, NFC and NFD, each folded (duplicates dropped). */
const queriesOf = (find: string, matchCase: boolean): Query[] =>
  [...new Set([find, find.normalize('NFC'), find.normalize('NFD')].map((one) => fold(one, matchCase).text))].filter((one) => one.length > 0).map((text) => ({ text, indexIn: searcherOf(text) }));

type Hit = { from: number; to: number };
type Budget = { left: number };

/** Longer queries are searched with a table; up to this, `indexOf` compares at most this many characters a place. */
const PLAIN_SEARCH_MAX = 32;

/** `text.indexOf(query, from)` for one query, never comparing a character of the text more than twice. */
const searcherOf = (query: string): ((text: string, from: number) => number) => {
  if (query.length <= PLAIN_SEARCH_MAX) return (text, from) => text.indexOf(query, from);
  // `back[n]`: how much of the query's start the first `n + 1` characters also end with.
  const back = new Int32Array(query.length);
  for (let n = 1, k = 0; n < query.length; n += 1) {
    while (k > 0 && query.charCodeAt(n) !== query.charCodeAt(k)) k = back[k - 1] ?? 0;
    if (query.charCodeAt(n) === query.charCodeAt(k)) k += 1;
    back[n] = k;
  }
  return (text, from) => {
    for (let n = from, k = 0; n < text.length; n += 1) {
      while (k > 0 && text.charCodeAt(n) !== query.charCodeAt(k)) k = back[k - 1] ?? 0;
      if (text.charCodeAt(n) === query.charCodeAt(k)) k += 1;
      if (k === query.length) return n - k + 1;
    }
    return -1;
  };
};

type Query = { text: string; indexIn: (text: string, from: number) => number };

/** Non-overlapping hits of the queries in one text (decoded offsets), by the rules in the file comment. */
const hitsIn = (text: string, queries: readonly Query[], options: FindOptions, budget: Budget): Hit[] => {
  const folded = fold(text, options.matchCase);
  const found: Hit[] = [];
  for (const { text: query, indexIn } of queries) {
    const firstWord = WORD.test(pointAt(query, 0));
    const lastWord = WORD.test(pointBefore(query, query.length));
    let from = 0;
    for (;;) {
      if (budget.left <= 0) return found;
      const at = indexIn(folded.text, from);
      if (at === -1) break;
      budget.left -= query.length;
      const first = folded.map[at];
      const last = folded.map[at + query.length - 1];
      if (first === undefined || last === undefined) break;
      const start = first[0];
      const end = last[1];
      const inside = JOINS.test(pointAt(text, start)) || JOINS.test(pointAt(text, end)) || pointBefore(text, start) === '\u200d';
      const word = options.wholeWord && ((firstWord && WORD.test(pointBefore(folded.text, at))) || (lastWord && WORD.test(pointAt(folded.text, at + query.length))));
      if (inside || word) {
        from = at + 1;
        continue;
      }
      found.push({ from: start, to: end });
      from = at + query.length;
    }
  }
  if (queries.length < 2) return found;
  // Several forms: the earliest, then the longest, never two that overlap.
  found.sort((a, b) => a.from - b.from || b.to - a.to);
  const kept: Hit[] = [];
  for (const hit of found) if (kept.length === 0 || hit.from >= (kept.at(-1)?.to ?? 0)) kept.push(hit);
  return kept;
};

// ---- selectors (the frame's path, for highlight and locks) ----

/**
 * The selector `targetSelector(stepsOfIndex(tree, index))` answers (element-target.ts), memoised for a whole scan: a
 * table's rows written straight in it get the `tbody` step the browser adds. Null outside `<body>` or past
 * `ELEMENT_DEPTH_MAX` steps.
 */
export const selectorsOf = (tree: ScanTree): ((index: number) => string | null) => {
  const body = bodyOf(tree);
  const memo = new Map<number, string[] | null>();
  const under = new Map<number, Map<number, string[]>>();
  const partsUnder = (parent: number): Map<number, string[]> => {
    const cached = under.get(parent);
    if (cached !== undefined) return cached;
    const element = tree.elements[parent];
    const slots: ({ tag: string; index: number } | { tag: 'tbody'; rows: number[] })[] = [];
    for (const child of element?.childElements ?? []) {
      const tag = tree.elements[child]?.tag ?? '';
      const last = slots.at(-1);
      if (element?.tag === 'table' && tag === 'tr') {
        if (last !== undefined && 'rows' in last) last.rows.push(child);
        else slots.push({ tag: 'tbody', rows: [child] });
      } else slots.push({ tag, index: child });
    }
    const seen = new Map<string, number>();
    const parts = new Map<number, string[]>();
    for (const slot of slots) {
      const nth = (seen.get(slot.tag) ?? 0) + 1;
      seen.set(slot.tag, nth);
      if ('rows' in slot) slot.rows.forEach((row, at) => parts.set(row, [`tbody:nth-of-type(${nth})`, `tr:nth-of-type(${at + 1})`]));
      else parts.set(slot.index, [`${slot.tag}:nth-of-type(${nth})`]);
    }
    under.set(parent, parts);
    return parts;
  };
  const stepsOf = (index: number): string[] | null => {
    if (body === null || index === body) return null;
    const known = memo.get(index);
    if (known !== undefined) return known;
    const chain: number[] = [];
    let at = index;
    while (at !== body) {
      if (at === -1 || chain.length >= ELEMENT_DEPTH_MAX) {
        memo.set(index, null);
        return null;
      }
      chain.unshift(at);
      at = tree.elements[at]?.parent ?? -1;
    }
    const steps: string[] = [];
    let parent = body;
    for (const child of chain) {
      const part = partsUnder(parent).get(child);
      if (part === undefined) {
        memo.set(index, null);
        return null;
      }
      steps.push(...part);
      parent = child;
    }
    const answer = steps.length > ELEMENT_DEPTH_MAX ? null : steps;
    memo.set(index, answer);
    return answer;
  };
  return (index) => {
    const steps = stepsOf(index);
    return steps === null ? null : ['body', ...steps].join(' > ');
  };
};

/** Whether a part at `selector` is locked: a lock on it or on a part around it. */
export const lockedBy = (selector: string | null, locks: readonly string[]): boolean =>
  selector !== null && locks.some((lock) => selector === lock || selector.startsWith(`${lock} > `));

// ---- find ----

type InternalMatch = FindMatch & { segment: number; decodedFrom: number; decodedTo: number };

const findIn = (tree: ScanTree, find: string, options: FindOptions, locks: readonly string[]): { segments: Segment[]; matches: InternalMatch[]; capped: boolean; unreadable: number } => {
  const segments = textSegmentsOf(tree);
  const queries = queriesOf(find, options.matchCase);
  const selectorOf = selectorsOf(tree);
  const budget: Budget = { left: FIND_WORK_MAX };
  const matches: InternalMatch[] = [];
  let unreadable = 0;
  let capped = false;
  for (const [segmentIndex, segment] of segments.entries()) {
    if (segment.decoded === null) {
      unreadable += 1;
      continue;
    }
    if (queries.length === 0 || segment.decoded.text.length === 0) continue;
    const decoded = segment.decoded;
    for (const hit of hitsIn(decoded.text, queries, options, budget)) {
      const first = decoded.map[hit.from];
      const last = decoded.map[hit.to - 1];
      if (first === undefined || last === undefined) continue;
      if (matches.length >= FIND_MATCHES_MAX) {
        capped = true;
        break;
      }
      const selector = selectorOf(segment.element);
      matches.push({
        from: first[0],
        to: last[1],
        element: segment.element,
        selector,
        text: decoded.text.slice(hit.from, hit.to),
        locked: lockedBy(selector, locks),
        segment: segmentIndex,
        decodedFrom: hit.from,
        decodedTo: hit.to,
      });
    }
    if (capped || budget.left <= 0) {
      capped = true;
      break;
    }
  }
  return { segments, matches, capped, unreadable };
};

/**
 * Every match of `find` in a screen's source, in document order. `locks` are the selectors of the screen's locked
 * parts (layout.json `locks.elements` anchors for this screen); a match inside one is listed with `locked: true`.
 */
export const findInSource = (source: string, find: string, options: FindOptions, locks: readonly string[] = []): FindResult => {
  const found = findIn(scanHtml(source), find, options, locks);
  return { matches: found.matches.map(({ segment: _segment, decodedFrom: _from, decodedTo: _to, ...match }) => match), capped: found.capped, unreadable: found.unreadable };
};

// ---- replace ----

export type ReplaceSplice = { from: number; to: number; replacement: string };

export type ReplacePlan = {
  /** The whole new source (equal to the old one when nothing is replaced). */
  text: string;
  /** Places replaced. */
  count: number;
  /** Matches left as they are because they are in a locked part. */
  locked: number;
  /** Raw splices on the OLD source, in order, never overlapping. */
  splices: ReplaceSplice[];
};

/**
 * 'too-many': more than `FIND_MATCHES_MAX` matches (or the budget ran out); 'too-large': the file would pass
 * `SOURCE_TEXT_MAX`; 'not-exact': the re-scan disagreed. With `only`: 'missing' when there is no match at that
 * position, 'locked' when the match there is in a locked part.
 */
export type ReplaceRefusal = 'too-many' | 'too-large' | 'not-exact' | 'missing' | 'locked';

/**
 * Plan a Replace in one screen's source, re-scanned before it is answered: every unlocked match (Replace all), or
 * with `only` the one match at that position in `findInSource`'s list (locked matches counted, so the page's own
 * list index is the position).
 */
export const planReplace = (source: string, find: string, replace: string, options: FindOptions, locks: readonly string[] = [], only?: number): ReplacePlan | ReplaceRefusal => {
  const tree = scanHtml(source);
  const found = findIn(tree, find, options, locks);
  if (found.capped) return 'too-many';
  let open = found.matches.filter((match) => !match.locked);
  let locked = found.matches.length - open.length;
  if (only !== undefined) {
    const chosen = Number.isSafeInteger(only) && only >= 0 ? found.matches[only] : undefined;
    if (chosen === undefined) return 'missing';
    if (chosen.locked) return 'locked';
    open = [chosen];
    locked = 0;
  }
  if (open.length === 0) return { text: source, count: 0, locked, splices: [] };
  const replacement = escapeText(replace);
  const splices = open.map((match) => ({ from: match.from, to: match.to, replacement }));
  let length = source.length;
  for (const splice of splices) length += splice.replacement.length - (splice.to - splice.from);
  if (length > SOURCE_TEXT_MAX) return 'too-large';
  let text = '';
  let at = 0;
  for (const splice of splices) {
    text += source.slice(at, splice.from) + splice.replacement;
    at = splice.to;
  }
  text += source.slice(at);
  return verifyReplace(tree, found.segments, open, replace, text, splices) ? { text, count: open.length, locked, splices } : 'not-exact';
};

/** The re-scan (T2, T5): see the file comment. False refuses the plan. */
export const verifyReplace = (
  tree: ScanTree,
  segments: readonly { from: number; to: number; decoded: DecodedText | null }[],
  matches: readonly { segment: number; decodedFrom: number; decodedTo: number }[],
  replace: string,
  text: string,
  splices: readonly ReplaceSplice[],
): boolean => {
  const source = tree.text;
  // Every byte outside the splices the same, in order.
  let oldAt = 0;
  let newAt = 0;
  for (const splice of splices) {
    if (splice.from < oldAt || splice.to < splice.from) return false;
    const keep = splice.from - oldAt;
    if (text.slice(newAt, newAt + keep) !== source.slice(oldAt, splice.from)) return false;
    newAt += keep + splice.replacement.length;
    oldAt = splice.to;
  }
  if (text.slice(newAt) !== source.slice(oldAt) || text.length !== newAt + (source.length - oldAt)) return false;
  // Every element where it was, shifted by the splices before it.
  const shifts: { at: number; delta: number }[] = [];
  let delta = 0;
  for (const splice of splices) {
    delta += splice.replacement.length - (splice.to - splice.from);
    shifts.push({ at: splice.to, delta });
  }
  const shift = (position: number): number => {
    // Binary search: the last splice ending at or before `position`.
    let lo = 0;
    let hi = shifts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((shifts[mid]?.at ?? Infinity) <= position) lo = mid + 1;
      else hi = mid;
    }
    return position + (lo === 0 ? 0 : (shifts[lo - 1]?.delta ?? 0));
  };
  const again = scanHtml(text);
  if (again.elements.length !== tree.elements.length) return false;
  for (let i = 0; i < tree.elements.length; i += 1) {
    const a = tree.elements[i];
    const b = again.elements[i];
    if (a === undefined || b === undefined || a.tag !== b.tag || a.parent !== b.parent || a.inert !== b.inert || a.foreign !== b.foreign || a.hasComment !== b.hasComment) return false;
    if (b.startTag[0] !== shift(a.startTag[0]) || b.startTag[1] !== shift(a.startTag[1]) || b.inner[0] !== shift(a.inner[0]) || b.inner[1] !== shift(a.inner[1])) return false;
    if ((a.endTag === null) !== (b.endTag === null) || (a.endTag !== null && b.endTag !== null && (b.endTag[0] !== shift(a.endTag[0]) || b.endTag[1] !== shift(a.endTag[1])))) return false;
  }
  // Every text node reading exactly as expected: the old one with each match's run replaced by `replace`.
  const after = textSegmentsOf(again);
  if (after.length !== segments.length) return false;
  const bySegment = new Map<number, { decodedFrom: number; decodedTo: number }[]>();
  for (const match of matches) {
    const list = bySegment.get(match.segment) ?? [];
    list.push(match);
    bySegment.set(match.segment, list);
  }
  for (const [index, segment] of segments.entries()) {
    const now = after[index];
    if (now === undefined) return false;
    const list = bySegment.get(index);
    if (list === undefined) {
      if ((segment.decoded === null) !== (now.decoded === null)) return false;
      if (segment.decoded !== null && now.decoded !== null && segment.decoded.text !== now.decoded.text) return false;
      continue;
    }
    if (segment.decoded === null || now.decoded === null) return false;
    let expected = '';
    let at = 0;
    for (const match of list) {
      expected += segment.decoded.text.slice(at, match.decodedFrom) + replace;
      at = match.decodedTo;
    }
    expected += segment.decoded.text.slice(at);
    if (now.decoded.text !== expected) return false;
  }
  return true;
};

// ---- notes (plain text, never HTML) ----

export type TextFinder = {
  /** The matches in one text, line by line (a match never spans a line break). Fewer than there are once `spent`. */
  matchesIn(text: string): Hit[];
  /** The comparison budget all the texts share has run out: what was found is not complete. */
  spent(): boolean;
};

/** One search over many plain texts (notes, a canvas's drawings), with the same rules and one budget for all of them. */
export const createTextFinder = (find: string, options: FindOptions): TextFinder => {
  const queries = queriesOf(find, options.matchCase);
  const budget: Budget = { left: FIND_WORK_MAX };
  return {
    matchesIn: (text) => {
      const matches: Hit[] = [];
      if (queries.length === 0) return matches;
      let start = 0;
      for (const line of text.split('\n')) {
        if (budget.left <= 0) break;
        for (const hit of hitsIn(line, queries, options, budget)) matches.push({ from: start + hit.from, to: start + hit.to });
        start += line.length + 1;
      }
      return matches;
    },
    spent: () => budget.left <= 0,
  };
};

/** Matches in a note's text, line by line (a match never spans a line break), with the same rules. */
export const findInText = (text: string, find: string, options: FindOptions): { matches: { from: number; to: number }[]; capped: boolean } => {
  const finder = createTextFinder(find, options);
  const matches = finder.matchesIn(text);
  return matches.length > FIND_MATCHES_MAX ? { matches: matches.slice(0, FIND_MATCHES_MAX), capped: true } : { matches, capped: finder.spent() };
};

/** Replace every match in a note's text; null when there are too many to list. */
export const replaceInText = (text: string, find: string, replace: string, options: FindOptions): { text: string; count: number } | null => {
  const found = findInText(text, find, options);
  if (found.capped) return null;
  let out = '';
  let at = 0;
  for (const match of found.matches) {
    out += text.slice(at, match.from) + replace;
    at = match.to;
  }
  return { text: out + text.slice(at), count: found.matches.length };
};
