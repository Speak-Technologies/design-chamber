// Finding one value of a text file again in another copy of it (documentation/specs/phase-5-watch.md, part 5, "Text
// adapter"). By structure, not by the characters around it: in repeated cards or rules those are the same everywhere.
//
// A value belongs to a block: the smallest element around it that is a part of the page of its own (it stands right in
// the page's body or main, or has two more texts in it), or its CSS rule. The place in the other copy is certain when
//   - the whole block stands there once, and stood once in the file it was taken from: the same tags, attributes and
//     texts, with any spacing, where a value the user holds may be any text it has had. A card, one of several of its
//     kind, also needs texts or attributes no other has, in both files, that the user didn't type, and nothing they typed
//     in it may stand in another: two of those, or one with all that stands beside it whole (in a long
//     list, the eight before it and the eight after it); or
//   - the agent changed something else in the block, three of its other texts still stand in one block of that kind and
//     nowhere else, and the block's own part with the value in it stands there once, whole; or
//   - the agent changed what is around it, but the nearest part of the page with a name of its own (a tag with a class or
//     an id, or the only one of its tag) still has more than half of its other texts and a neighbour it had, or half and
//     both, and in it the smallest element with the value stands once, as the same one of its kind or beside one it was
//     beside; or
//   - it is a declaration of the one rule with that selector, by its property.
// In a page the place must also be in the user's own row or card (`isOwnRow`), whatever found it.
// A name that stood twice in any copy of the file seen while the value is held (`twins`) names nothing from then on.
// Everything the value is remembered by must name the same place. Anything else is null, never a guess. Pure.

import { readRules, cssRegionsOf } from '../css-edit.ts';
import { scanHtml } from '../source-edit.ts';

/** The characters `[start, end)` of a text. */
export type Place = { start: number; end: number };
/** A value held in the same file: where it stands, and every text it has had, the user's own last. */
export type Holding = Place & { known: readonly string[] };
/** A stretch of source: what is written as such, null for the value itself, or the texts another held value has had (the user's last). */
type Part = string | null | string[];
/** What stands before and after a row, nearest first: the stamp of each one's source, one for each text the held values in it have had. */
export type Run = [string[][], string[][]];
/**
 * One element around a value, from the smallest up. `alone`: no other of its tag beside it. `slot`: it has a class or an id
 * none of those has. `bare`: nothing in it but the value. `label`: its first text. `signs`: what stands in it and nowhere else.
 */
export type Level = { tag: string; name: string; alone: boolean; slot: boolean; bare: boolean; label: string; signs: string[]; nth: [number, number]; prev: Part[] | null; next: Part[] | null };
/** What finds a value again, and (in a page) the elements around it, which say whether it is still the same row. `gone`: older words of it that stood nowhere else. `lone`: nor did the user's. */
export type Mark = Shape & { levels: Level[]; gone: string[]; lone: boolean };
export type Shape =
  | { by: 'block'; in: string; parts: Part[]; signs: string[]; olds: string[]; alone: boolean; prev: Part[] | null; next: Part[] | null; row?: Part[] | null; run?: Run | null }
  | { by: 'home'; name: string; signs: string[]; beside: (Part[] | null)[]; parts: Part[]; nth: [number, number]; prev: Part[] | null; next: Part[] | null }
  | { by: 'texts'; tag: string; texts: string[]; parts: Part[] }
  | { by: 'name'; in: string; selector: string; prop: string };

/** A block longer than this is not remembered: its value is then lost when the agent saves over it. */
const BLOCK_CHARS_MAX = 6_000;
const PARTS_MAX = 101;
/** Nor is a longer part of the page looked through for it. */
const HOME_CHARS_MAX = 4 * BLOCK_CHARS_MAX;
const TEXTS_MIN = 2;
const VOUCH_MIN = 3;
/** A longer name (a list of classes, a selector) is not used as one. */
const NAME_CHARS_MAX = 300;
/** The names that stand twice in one file; past it none is believed. */
const TWINS_MAX = 1_000;
const ALL_TWINS = '*';
/** The rows on each side that say a row of a long list is the same one, and how many different ones there are at least. */
export const RUN = 8;
const TEXTS_KEPT = 24;
const TEXT_CHARS_MAX = 200;
/** Characters compared for one file, so a held.json someone else wrote can't keep the service busy. */
const BUDGET = 60_000_000;
/** What a page has one of. */
const FRAMES: ReadonlySet<string> = new Set(['html', 'head', 'body', 'main']);

type Block = Place & { kind: 'element' | 'rule'; tag: string; selector: string; parent: Block | null; prev: Block | null; next: Block | null };
/** Each block with the ones right before and after it in the same parent. */
const chain = (blocks: Block[]): Block[] => {
  const last = new Map<Block | null, Block>();
  for (const block of blocks) {
    const prev = last.get(block.parent);
    if (prev !== undefined) [prev.next, block.prev] = [block, prev];
    last.set(block.parent, block);
  }
  return blocks;
};
type Outline = { blocks: Block[]; elements: Block[]; rules: Block[] };

const outlines: { text: string; css: boolean; outline: Outline }[] = [];
const outlineOf = (text: string, css: boolean): Outline => {
  const known = outlines.find((one) => one.css === css && one.text === text);
  if (known !== undefined) return known.outline;
  const tree = css ? null : scanHtml(text);
  const elements: Block[] = [];
  for (const one of tree?.elements ?? []) elements.push({ kind: 'element', start: one.startTag[0], end: one.endTag?.[1] ?? one.inner[1], tag: one.tag, selector: '', parent: elements[one.parent] ?? null, prev: null, next: null });
  chain(elements);
  const rules = chain((readRules(text, tree === null ? cssRegionsOf(text, 'css') : cssRegionsOf(text, 'html', tree)) ?? []).map((rule): Block => ({ kind: 'rule', start: rule.prelude[0], end: rule.close + 1, tag: rule.context.join(' / '), selector: rule.selector, parent: null, prev: null, next: null })));
  const outline = { blocks: [...elements, ...rules], elements, rules };
  outlines.unshift({ text, css, outline });
  outlines.length = Math.min(outlines.length, 3);
  return outline;
};

const isSpace = (code: number): boolean => code === 32 || (code >= 9 && code <= 13);
/** Where `part` ends in `text` from `at`, any run of spaces the same as any other; -1 when it isn't there. */
const readPart = (text: string, at: number, part: string): number => {
  let n = at;
  for (let k = 0; k < part.length; k += 1) {
    const code = part.charCodeAt(k);
    if (!isSpace(code)) {
      if (text.charCodeAt(n) !== code) return -1;
      n += 1;
    } else {
      if (!isSpace(text.charCodeAt(n))) return -1;
      while (isSpace(text.charCodeAt(n))) n += 1;
      while (isSpace(part.charCodeAt(k + 1))) k += 1;
    }
  }
  return n;
};

/** How much looking is left. `held.json` can hold anything, so all the values of one pass share one; past it they are lost. */
export type Work = { left: number };
export const workOfPass = (): Work => ({ left: 4 * BUDGET });
/** The value's place when `parts` read as exactly `[from, to)`. */
const readParts = (text: string, from: number, to: number, parts: readonly Part[], known: readonly string[], work: Work): { place: Place | null } | null => {
  const read = (at: number, n: number): { place: Place | null } | null => {
    const part = parts[n];
    if (part === undefined) return at === to ? { place: null } : null;
    if (typeof part === 'string') {
      const end = readPart(text, at, part);
      work.left -= end === -1 ? 16 : part.length;
      return end === -1 || end > to || work.left < 0 ? null : read(end, n + 1);
    }
    for (const one of part === null ? known : longestFirst(part)) {
      if ((work.left -= 8) < 0) return null;
      if (!text.startsWith(one, at)) continue;
      const rest = read(at + one.length, n + 1);
      if (rest !== null) return part === null ? { place: { start: at, end: at + one.length } } : rest;
    }
    return null;
  };
  return read(from, 0);
};
const longestFirst = (texts: readonly string[]): string[] => [...new Set(texts)].sort((a, b) => b.length - a.length);

/** The source of `[from, to)` with the held values as holes; null when one of them is only partly in it. */
const partsOf = (text: string, { start: from, end: to }: Place, value: Place | null, others: readonly Holding[]): Part[] | null => {
  const holes: (Place & { known: Part })[] = value === null ? [] : [{ start: value.start, end: value.end, known: null }];
  for (const one of others) {
    if (one.end < from || one.start > to || (value !== null && one.start === value.start && one.end === value.end)) continue;
    if (one.start < from || one.end > to || (value !== null && one.start < value.end && one.end > value.start)) return null;
    holes.push({ start: one.start, end: one.end, known: [...one.known] });
  }
  holes.sort((a, b) => a.start - b.start || a.end - b.end);
  const parts: Part[] = [];
  let at = from;
  for (const hole of holes) {
    if (hole.start < at) return null;
    parts.push(text.slice(at, hole.start), hole.known);
    at = hole.end;
  }
  parts.push(text.slice(at, to));
  return parts.length > PARTS_MAX || parts.reduce((sum, part) => sum + (part ?? '').length, 0) > BLOCK_CHARS_MAX ? null : parts;
};

const scopeOf = (block: Block): string => (block.kind === 'rule' ? `rule ${block.tag}` : (block.parent?.tag ?? ''));
/** Every place where a block with these parts stands, two at most. */
const standing = (text: string, blocks: readonly Block[], scope: string | null, parts: readonly Part[], known: readonly string[], work: Work): (Place & { block: Block })[] => {
  const found: (Place & { block: Block })[] = [];
  for (const block of blocks) {
    if (scope !== null && scopeOf(block) !== scope) continue;
    const place = readParts(text, block.start, block.end, parts, known, work)?.place;
    if (place != null) found.push({ ...place, block });
    if (found.length > 1) break;
  }
  return found;
};

/** The source of a block with every text its held values (in order) have had; null when those are too many. */
const variantsOf = (text: string, block: Block, held: readonly Holding[]): string[] | null => {
  let texts = [''];
  let at = block.start;
  for (const one of held.filter((other) => within(other, block))) {
    if (one.start < at || texts.length * one.known.length > 64) return null;
    texts = texts.flatMap((head) => one.known.map((words) => head + text.slice(at, one.start) + words));
    at = one.end;
  }
  return texts.map((head) => head + text.slice(at, block.end));
};
/** A short stamp of a source, any run of spaces the same as any other (two 32-bit FNV-1a hashes). */
const stampOf = (source: string): string => {
  const words = source.replace(/\s+/g, ' ');
  let [a, b] = [0x811c9dc5, 0x1000193];
  for (let n = 0; n < words.length; n += 1) {
    a = Math.imul(a ^ words.charCodeAt(n), 0x1000193);
    b = Math.imul(b ^ words.charCodeAt(n), 0x5bd1e995) ^ (b >>> 15);
  }
  return `${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
};
const besideOf = (block: Block, side: 'prev' | 'next'): Block[] => {
  const out: Block[] = [];
  for (let one = block[side]; one !== null && out.length < RUN; one = one[side]) out.push(one);
  return out;
};
/** The rows around a row; null when there are too few, or one can't be told by its source. */
const runOf = (text: string, block: Block, held: readonly Holding[]): Run | null => {
  const rows = [besideOf(block, 'prev'), besideOf(block, 'next')] as const;
  if (rows[0].length + rows[1].length < RUN) return null;
  const [before, after] = rows.map((side) => side.map((one) => (one.end - one.start > BLOCK_CHARS_MAX ? null : (variantsOf(text, one, held)?.map(stampOf) ?? null))));
  const isWhole = (side: (string[] | null)[] | undefined): side is string[][] => side !== undefined && side.every((one) => one !== null);
  return isWhole(before) && isWhole(after) ? [before, after] : null;
};
/** Every row of the run stands where it stood, up to the end of the list, and enough of them differ from each other. */
const isRun = (text: string, block: Block, run: Run, work: Work): boolean => {
  const seen = new Set<string>();
  const isSide = (rows: readonly Block[], was: readonly string[][]): boolean =>
    rows.length === was.length &&
    rows.every((one, n) => {
      if (one.end - one.start > 2 * BLOCK_CHARS_MAX || (work.left -= one.end - one.start) < 0) return false;
      const stamp = stampOf(text.slice(one.start, one.end));
      seen.add(stamp);
      return was[n]?.includes(stamp) === true;
    });
  return isSide(besideOf(block, 'prev'), run[0]) && isSide(besideOf(block, 'next'), run[1]) && seen.size >= RUN;
};

/** Whether anything but the value's own block could be taken for it, now or when a held value goes back to an older text. */
const hasTwin = (text: string, blocks: readonly Block[], scope: string | null, parts: readonly Part[], value: Holding, others: readonly Holding[], work: Work): boolean => {
  const known = longestFirst(value.known);
  const held = [value, ...others].sort((a, b) => a.start - b.start);
  return blocks.some((block) => {
    if ((scope !== null && scopeOf(block) !== scope) || within(value, block)) return false;
    // The first held value that starts in it, by halves: nearly every block has none.
    let [low, high] = [0, held.length];
    while (low < high) {
      const half = (low + high) >> 1;
      if ((held[half]?.start ?? Infinity) < block.start) low = half + 1;
      else high = half;
    }
    if ((held[low]?.start ?? Infinity) > block.end) return readParts(text, block.start, block.end, parts, known, work) !== null;
    return variantsOf(text, block, held)?.some((whole) => readParts(whole, 0, whole.length, parts, known, work) !== null) ?? true;
  });
};

/** What an element is called: its tag with its class and id. */
const nameOf = (text: string, block: Block): string => {
  const tag = text.slice(block.start, text.indexOf('>', block.start) + 1);
  return [block.tag, ...[...tag.matchAll(/\s(?:class|id)\s*=\s*(?:"[^"]*"|'[^']*')/gi)].map(([all]) => all.replace(/\s+/g, ' ').trim())].join(' ');
};
const named: WeakMap<readonly Block[], Map<string, Block | null>> = new WeakMap();
/** The elements by name; null for a name two have. A bare tag is a name only when no other element has the tag at all. */
const byName = (text: string, elements: readonly Block[]): Map<string, Block | null> => {
  const known = named.get(elements);
  if (known !== undefined) return known;
  const map = new Map<string, Block | null>();
  const tags = new Map<string, number>();
  for (const one of elements) {
    const name = nameOf(text, one);
    tags.set(one.tag, (tags.get(one.tag) ?? 0) + 1);
    if (name !== one.tag) map.set(name, map.has(name) ? null : one);
  }
  for (const one of elements) if (nameOf(text, one) === one.tag || (tags.get(one.tag) ?? 0) > 1) map.set(one.tag, tags.get(one.tag) === 1 ? one : null);
  named.set(elements, map);
  return map;
};
const isTwin = (twins: ReadonlySet<string>, name: string): boolean => twins.has(ALL_TWINS) || twins.has(name);
const homeName = (name: string): string => `home | ${name}`;
/** Elements that are a row whatever their class says: one can take another's. */
const ROWS: ReadonlySet<string> = new Set(['tr', 'li', 'dt', 'dd', 'article', 'option']);
const classesOf = (text: string, block: Block): string[] => (/\sclass\s*=\s*["']([^"'<>]*)/i.exec(text.slice(block.start, text.indexOf('>', block.start)))?.[1] ?? '').split(/\s+/).filter(Boolean);
/** The others of its tag in the same parent. */
const kinOf = (block: Block): Block[] => {
  const out: Block[] = [];
  for (const side of ['prev', 'next'] as const) for (let one = block[side]; one !== null; one = one[side]) if (one.tag === block.tag) out.push(one);
  return out;
};
/** Its class tells it from the others of its tag there: none of those shares one, or it is the only one without. */
const isSlot = (text: string, block: Block, kin: readonly Block[]): boolean => {
  const own = classesOf(text, block);
  return (
    !ROWS.has(block.tag) &&
    kin.every((one) => {
      const its = classesOf(text, one);
      return own.length === 0 ? its.length > 0 : its.length > 0 && !its.some((name) => own.includes(name));
    })
  );
};
const plain = (words: string): string => words.replace(/\s+/g, ' ').trim();
const within = (inner: Place, outer: Place): boolean => inner.start >= outer.start && inner.end <= outer.end;
/** The texts between the tags of `[start, end)`, but for what stands in `holes`. */
const textsOf = (text: string, { start, end }: Place, holes: readonly Place[]): string[] => {
  const out: string[] = [];
  let at = start;
  while (at < end) {
    const open = text.indexOf('<', at);
    const stop = open === -1 || open > end ? end : open;
    const words = text.slice(at, stop).replace(/\s+/g, ' ').trim();
    if (words.length > 1 && !holes.some((hole) => hole.start < stop && hole.end > at)) out.push(words);
    const close = text.indexOf('>', stop);
    at = close === -1 || stop === end ? end : close + 1;
  }
  return out;
};

/** How a block begins: a rule's selector, an element's tag and first words. Enough to know a neighbour by. */
const headOf = (text: string, block: Block): Place => {
  if (block.kind === 'rule') return { start: block.start, end: text.indexOf('{', block.start) };
  let at = block.start;
  while (at < block.end) {
    const close = text.indexOf('>', at);
    const open = close === -1 ? -1 : text.indexOf('<', close);
    if (open === -1 || open >= block.end) break;
    if (text.slice(close + 1, open).trim() !== '') return { start: block.start, end: open };
    at = open;
  }
  return { start: block.start, end: block.end };
};
const partsOfHead = (text: string, block: Block | null, others: readonly Holding[]): Part[] | null => (block === null ? null : partsOf(text, headOf(text, block), null, others));
const isSame = (text: string, block: Block | null, parts: readonly Part[] | null, work: Work): boolean => {
  if (block === null || parts === null) return false;
  const head = headOf(text, block);
  return readParts(text, head.start, head.end, parts, [], work) !== null;
};
/** One of several of its kind: another rule, or an element with the same tag in the same parent. */
const hasKin = (block: Block): boolean => {
  if (block.kind === 'rule') return block.prev !== null || block.next !== null;
  for (let one = block.prev; one !== null; one = one.prev) if (one.tag === block.tag) return true;
  for (let one = block.next; one !== null; one = one.next) if (one.tag === block.tag) return true;
  return false;
};

/** No other it could be mistaken for: it has an id nothing else has, or it is the only one of its tag right in the body (or main, or head). */
const isAlone = (text: string, block: Block): boolean => {
  if (block.kind === 'rule') return false;
  const [, id] = /^<[^<>]*?\sid\s*=\s*("[^"<>]{2,}"|'[^'<>]{2,}')/i.exec(text.slice(block.start, block.start + 1000)) ?? [];
  return (id !== undefined && textCounts(text).get(id.replace(/\s+/g, ' ')) === 1) || (FRAMES.has(block.parent?.tag ?? '') && !hasKin(block));
};

type Declaration = { prop: string; words: string; start: number; end: number };
/** A rule's declarations and where their values stand; null when it can't be read for sure. Comments are passed over. */
const declarationsOf = (text: string, rule: Block): Declaration[] | null => {
  const open = text.indexOf('{', rule.start);
  const end = rule.end - 1;
  if (open === -1) return null;
  const out: Declaration[] = [];
  let from = open + 1;
  let quote = '';
  let depth = 0;
  for (let at = from; at <= end; at += 1) {
    const char = at === end ? ';' : text.charAt(at);
    if (char === '\\' || char === '{' || char === '}' || (at === end && (quote !== '' || depth !== 0))) return null;
    if (quote !== '') quote = char === quote ? '' : quote;
    else if (char === '"' || char === "'") quote = char;
    else if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    else if (text.startsWith('/*', at)) {
      const close = text.indexOf('*/', at + 2);
      // One in the middle of a declaration: not read.
      if (close === -1 || close > end || text.slice(from, at).trim() !== '') return null;
      at = close + 1;
      from = close + 2;
    } else if (char === ';' && depth === 0) {
      const piece = text.slice(from, at);
      const [head, prop = ''] = /^\s*([\w-]+)\s*:\s*/.exec(piece) ?? [];
      if (head === undefined && piece.trim() !== '') return null;
      if (head !== undefined) out.push({ prop, words: `${prop}:${piece.slice(head.length).replace(/\s+/g, ' ').trim()}`, start: from + head.length, end: from + Math.max(head.length, piece.trimEnd().length) });
      from = at + 1;
    }
  }
  return out;
};
/** The one rule with this selector. */
const ruleOf = (rules: readonly Block[], scope: string, selector: string): Block | null => {
  const found = rules.filter((rule) => rule.selector === selector && scopeOf(rule) === scope);
  return found.length === 1 ? (found[0] ?? null) : null;
};

/** What can tell one card from the next: its texts and attributes. */
const signsOf = (text: string, place: Place, holes: readonly Place[]): string[] => [
  ...textsOf(text, place, holes),
  ...[...text.slice(place.start, place.end).matchAll(/=\s*("[^"<>]{2,}"|'[^'<>]{2,}')/g)].filter((one) => !holes.some((hole) => hole.start < place.start + one.index + one[0].length && hole.end > place.start + one.index)).map(([, words = '']) => words.replace(/\s+/g, ' ')),
];
/** The texts and attributes the held values outside a block make, or made with an older text: one the user changed there is no
 *  sign of this block, as it stands there again in an older copy. */
const signsElsewhere = (text: string, block: Block, others: readonly Holding[]): Set<string> => new Set(others.flatMap((one) => (within(one, block) ? [] : signsAround(text, one))));
const around = new WeakMap<Holding, { text: string; signs: string[] }>();
const signsAround = (text: string, one: Holding): string[] => {
  const known = around.get(one);
  if (known?.text === text) return known.signs;
  const from = Math.max(text.lastIndexOf('<', one.start - 1), text.lastIndexOf('>', one.start - 1), 0);
  const close = text.slice(one.end, one.end + 4 * TEXT_CHARS_MAX).search(/[<>]/);
  const to = close === -1 ? one.end : one.end + close + 1;
  const signs = one.known.flatMap((words) => {
    const near = text.slice(from, one.start) + words + text.slice(one.end, to);
    return signsOf(near, { start: 0, end: near.length }, []);
  });
  around.set(one, { text, signs });
  return signs;
};
/** Older texts of the block's held values that stand nowhere else in this file: found again, they tell it too. */
const oldsOf = (text: string, block: Place, value: Holding, others: readonly Holding[]): string[] => {
  const now = new Map<string, number>();
  for (const one of [value, ...others]) if (within(one, block)) now.set(plain(text.slice(one.start, one.end)), 1);
  return [...value.known.slice(0, -1), ...others.flatMap((one) => (within(one, block) ? one.known.slice(0, 1) : []))].map(plain).filter((old) => old.length > 1 && old.length <= TEXT_CHARS_MAX && (textCounts(text).get(old) ?? 0) === (now.get(old) ?? 0));
};
const blockMark = (text: string, block: Block, parts: Part[], value: Holding, others: readonly Holding[]): Shape => {
  const head = { by: 'block' as const, in: scopeOf(block), parts, alone: isAlone(text, block), prev: partsOfHead(text, block.prev, others), next: partsOfHead(text, block.next, others) };
  if (block.kind === 'rule') return { ...head, olds: [], signs: [] };
  const elsewhere = signsElsewhere(text, block, others);
  const signs = [...new Set(signsOf(text, block, [value, ...others]))].filter((one) => one.length <= TEXT_CHARS_MAX && textCounts(text).get(one) === 1 && !elsewhere.has(one)).slice(0, TEXTS_KEPT);
  const olds = oldsOf(text, block, value, others).filter((one) => !elsewhere.has(one));
  if (signs.length > 1 || block.parent === null) return { ...head, olds, signs };
  const held = [value, ...others].sort((a, b) => a.start - b.start);
  return { ...head, olds, signs, row: partsOf(text, block.parent, null, held), run: runOf(text, block, held) };
};

/** The names that stand in a copy more than once, with those of the copies before it: from then on they name nothing. */
export const twinNames = (before: readonly string[], text: string, css: boolean): Set<string> => {
  const seen = new Set<string>();
  const twice = new Set<string>();
  const { elements, rules } = outlineOf(text, css);
  for (const rule of rules) (seen.has(ruleName(rule)) ? twice : seen).add(ruleName(rule));
  for (const [name, one] of byName(text, elements)) if (one === null) twice.add(homeName(name));
  const all = new Set([...before, ...[...twice].filter((name) => name.length <= NAME_CHARS_MAX)]);
  return all.has(ALL_TWINS) || all.size > TWINS_MAX ? new Set([ALL_TWINS]) : all;
};
const ruleName = (rule: Block): string => `${scopeOf(rule)} | ${rule.selector}`;
const isNamed = (rules: readonly Block[], rule: Block, twins: ReadonlySet<string>): boolean => ruleName(rule).length <= NAME_CHARS_MAX && !isTwin(twins, ruleName(rule)) && ruleOf(rules, scopeOf(rule), rule.selector) !== null;

/** The smallest element that holds a value, and those around it, up to what a page has one of. */
const pathOf = (elements: readonly Block[], value: Place): Block[] => {
  let owner: Block | null = null;
  for (const one of elements) if (within(value, one) && (one.start < value.start || value.end < one.end)) owner = one; // The last that holds it is the smallest.
  const out: Block[] = [];
  for (let one = owner; one !== null && !FRAMES.has(one.tag); one = one.parent) out.push(one);
  return out;
};
/** Words, not a number: a price or an amount moves from row to row. A letter comes before any digit. */
const isName = (sign: string): boolean => /^[^\p{L}\p{N}]*\p{L}/u.test(sign);
const levelsOf = (text: string, elements: readonly Block[], value: Holding, others: readonly Holding[]): Level[] => {
  const holes = [value, ...others];
  return pathOf(elements, value).map((one) => {
    const kin = kinOf(one);
    const isLong = one.end - one.start > HOME_CHARS_MAX;
    const elsewhere = signsElsewhere(text, one, others);
    const all = isLong ? [] : textsOf(text, one, holes);
    const signs = isLong ? [] : [...new Set(signsOf(text, one, holes))].filter((sign) => sign.length <= TEXT_CHARS_MAX && textCounts(text).get(sign) === 1 && !elsewhere.has(sign)).slice(0, TEXTS_KEPT);
    return {
      tag: one.tag, name: nameOf(text, one).slice(0, NAME_CHARS_MAX), alone: kin.length === 0, slot: isSlot(text, one, kin), bare: !isLong && all.length === 0, label: (all[0] ?? '').slice(0, TEXT_CHARS_MAX), signs,
      nth: nthOf(one), prev: partsOfHead(text, one.prev, others), next: partsOfHead(text, one.next, others),
    };
  });
};
/**
 * Whether the value found is still in the user's own row. One of several rows, cards or list items is known by what is written
 * in it: its first text, and a text or attribute no other has, neither typed by the user; none of those may stand in another.
 * One of the two beside it is still there too. A cell is known by its row, and one of a flat list (a `dd` after its `dt`) by the names right before and after it, as the
 * agent wrote them.
 */
const isOwnRow = (text: string, elements: readonly Block[], at: Place, levels: readonly Level[], typed: ReadonlySet<string>, work: Work): boolean => {
  const path = pathOf(elements, at);
  const counts = textCounts(text);
  if (levels.slice(path.length).some((one) => !one.alone)) return false;
  /** The last row its own words told. */
  let told: Block | null = null;
  /** The agent's own words, no number, and nowhere else. */
  const isTelling = (sign: string): boolean => isName(sign) && counts.get(sign) === 1 && ![...typed].some((mine) => mine !== '' && sign.includes(mine));
  for (let n = path.length - 1; n >= 0; n -= 1) {
    const [one, was] = [path[n], levels[n]];
    if (one === undefined) return false;
    const kin = kinOf(one);
    if (was === undefined || was.tag !== one.tag) {
      if (was === undefined && kin.length === 0) continue;
      return false;
    }
    if (was.alone && kin.length === 0) continue;
    if (was.slot && was.name === nameOf(text, one).slice(0, NAME_CHARS_MAX) && isSlot(text, one, kin)) continue;
    if ((work.left -= one.end - one.start) < 0) return false;
    const here = new Set(signsOf(text, one, []));
    const isTold = was.signs.some((sign) => here.has(sign) && isTelling(sign));
    // The agent can give another row that name: one of the two beside it, with a name no other has, is still there too, or it is still the first or the last.
    const isStill = (block: Block | null, parts: Part[] | null, nth: number): boolean => (parts === null || block === null ? nth === -1 && parts === null && block === null : isSame(text, block, parts, work) && signsOf(text, headOf(text, block), []).some((sign) => counts.get(sign) === 1));
    const isThere = isStill(one.prev, was.prev, was.nth[0] - 1) || isStill(one.next, was.next, was.nth[1] - 1);
    if (isTold && isThere && (was.label === '' || here.has(was.label)) && !was.signs.some((sign) => counts.has(sign) && !here.has(sign))) {
      told = one;
      continue;
    }
    if (!was.bare) return false;
    const nth = nthOf(one);
    if (told !== null && told === one.parent && (told.tag === 'tr' || told.tag === 'li') && nth[0] === was.nth[0] && nth[1] === was.nth[1]) continue;
    const isBeside = (block: Block | null, parts: Part[] | null): boolean => (block === null || parts === null ? block === null && parts === null : parts.every((part) => typeof part === 'string') && isSame(text, block, parts, work) && textsOf(text, headOf(text, block), []).concat(textsOf(text, block, [])).some(isTelling));
    if ((nth[0] !== was.nth[0] && nth[1] !== was.nth[1]) || (one.prev === null && one.next === null) || !isBeside(one.prev, was.prev) || !isBeside(one.next, was.next)) return false;
  }
  return true;
};

/** Which of its kind among its siblings: from the first, and from the last. */
const nthOf = (block: Block): [number, number] => {
  let [first, last] = [0, 0];
  for (let one = block.prev; one !== null; one = one.prev) if (one.tag === block.tag) first += 1;
  for (let one = block.next; one !== null; one = one.next) if (one.tag === block.tag) last += 1;
  return [first, last];
};
/** The smallest element with the value that stands once in the nearest part of the page with a name of its own. */
const homeMark = (text: string, elements: readonly Block[], owner: Block | null, value: Holding, others: readonly Holding[], twins: ReadonlySet<string>, work: Work): Shape | null => {
  const holes = [value, ...others];
  for (let part = owner; part !== null && !FRAMES.has(part.tag); part = part.parent) {
    const parts = partsOf(text, part, value, others);
    if (parts === null) return null;
    for (let home = part.parent; home !== null && !FRAMES.has(home.tag) && home.end - home.start <= HOME_CHARS_MAX; home = home.parent) {
      const here = home;
      const name = nameOf(text, here);
      const inner = text.indexOf('>', here.start);
      if (name.length > NAME_CHARS_MAX || isTwin(twins, homeName(name)) || byName(text, elements).get(name) !== here || holes.some((hole) => hole.start < inner && hole.end > here.start)) continue;
      if (hasTwin(text, elements.filter((one) => one !== here && within(one, here)), null, parts, value, others, work)) break;
      const elsewhere = signsElsewhere(text, here, others);
      const own = new Set(signsOf(text, part, []));
      const signs = [...new Set(signsOf(text, here, holes))].filter((one) => one.length <= TEXT_CHARS_MAX && textCounts(text).get(one) === 1 && !elsewhere.has(one) && !own.has(one) && !name.includes(one)).slice(0, TEXTS_KEPT);
      if (signs.length > 0) return { by: 'home', name, signs, beside: [partsOfHead(text, here.prev, others), partsOfHead(text, here.next, others)], parts, nth: nthOf(part), prev: partsOfHead(text, part.prev, others), next: partsOfHead(text, part.next, others) };
      break;
    }
  }
  return null;
};

/**
 * What tells `[start, end)` from everything else in its own file; none when nothing does. `others`: what else is held.
 * `twins`: the names another copy has more than once.
 */
export const marksOf = (text: string, css: boolean, value: Holding, others: readonly Holding[], twins: ReadonlySet<string> = new Set()): Mark[] => {
  const shapes = shapesOf(text, css, value, others, twins);
  const isRule = shapes.some((one) => one.by === 'name' || (one.by === 'block' && one.in.startsWith('rule ')));
  const levels = isRule || shapes.length === 0 ? [] : levelsOf(text, outlineOf(text, css).elements, value, others);
  const gone = isRule ? [] : oldsOf(text, value, value, []).filter(isName);
  const mine = plain(value.known.at(-1) ?? '');
  const lone = !isRule && (textCounts(text).get(mine) ?? 0) <= (plain(text.slice(value.start, value.end)) === mine ? 1 : 0);
  return shapes.map((one) => ({ ...one, levels, gone, lone }));
};
const shapesOf = (text: string, css: boolean, value: Holding, others: readonly Holding[], twins: ReadonlySet<string>): Shape[] => {
  const { elements, rules } = outlineOf(text, css);
  const work: Work = { left: BUDGET };
  const rule = rules.find((one) => one.start < value.start && value.end < one.end);
  if (rule !== undefined) {
    if (!isNamed(rules, rule, twins)) return [];
    const marks: Shape[] = [];
    const parts = partsOf(text, rule, value, others);
    if (parts !== null && !hasTwin(text, rules, scopeOf(rule), parts, value, others, work)) marks.push(blockMark(text, rule, parts, value, others));
    const all = declarationsOf(text, rule) ?? [];
    const own = all.find((one) => one.start === value.start && one.end === value.end);
    if (own !== undefined && all.filter((one) => one.prop === own.prop).length === 1) marks.push({ by: 'name', in: scopeOf(rule), selector: rule.selector, prop: own.prop });
    return marks;
  }
  let owner: Block | null = null;
  for (const one of elements) if (within(value, one) && (one.start < value.start || value.end < one.end)) owner = one; // The last that holds it is the smallest.
  const holes = [value, ...others];
  const home = homeMark(text, elements, owner, value, others, twins, work);
  const homes = home === null ? [] : [home];
  for (let block = owner, part: Block | null = null; block !== null && !FRAMES.has(block.tag); part = block, block = block.parent) {
    if (block.end - block.start > HOME_CHARS_MAX) return homes;
    const texts = textsOf(text, block, holes);
    if (!FRAMES.has(block.parent?.tag ?? '') && texts.length < TEXTS_MIN) continue;
    const marks: Shape[] = [];
    const parts = partsOf(text, block, value, others);
    if (parts !== null && !hasTwin(text, elements, scopeOf(block), parts, value, others, work)) marks.push(blockMark(text, block, parts, value, others));
    const inner = part === null ? null : partsOf(text, part, value, others);
    if (part !== null && inner !== null) {
      const here = block;
      const vouch = [...new Set(texts.filter((one) => one.length <= TEXT_CHARS_MAX))].filter((one) => textCounts(text).get(one) === 1 && !textsOf(text, part, holes).includes(one));
      if (vouch.length >= VOUCH_MIN && !hasTwin(text, elements.filter((one) => within(one, here)), null, inner, value, others, work)) marks.push({ by: 'texts', tag: block.tag, texts: vouch.slice(0, TEXTS_KEPT), parts: inner });
    }
    if (marks.length > 0) return [...marks, ...homes];
  }
  return homes;
};

const counts: { text: string; map: Map<string, number> }[] = [];
const textCounts = (text: string): Map<string, number> => {
  const known = counts.find((one) => one.text === text);
  if (known !== undefined) return known.map;
  const map = new Map<string, number>();
  for (const one of signsOf(text, { start: 0, end: text.length }, [])) map.set(one, (map.get(one) ?? 0) + 1);
  counts.unshift({ text, map });
  counts.length = Math.min(counts.length, 3);
  return map;
};

/** `sure`: more than the user's own words tells this place from the others. `beside`: if not, it still has a neighbour it had. */
export type Found = Place & { sure: boolean; beside?: boolean };
/** Where one mark finds the value; 'two' when it could be more than one place, 'maybe' when only another mark can say. */
const findMark = (text: string, css: boolean, mark: Shape, known: readonly string[], mine: string | undefined, twins: ReadonlySet<string>, work: Work): Found | 'two' | 'maybe' | null => {
  const { elements, rules } = outlineOf(text, css);
  if (mark.by === 'block') {
    const found = standing(text, mark.in.startsWith('rule ') ? rules : elements, mark.in, mark.parts, known, work);
    const [one] = found;
    if (found.length > 1) return 'two';
    if (one === undefined) return null;
    if (one.block.kind === 'rule') return isNamed(rules, one.block, twins) ? { ...one, sure: true } : 'two';
    if (mark.signs.some((sign) => textCounts(text).get(sign) !== 1)) return 'two';
    if (mark.alone && isAlone(text, one.block)) return { ...one, sure: true };
    const here = new Set(signsOf(text, one.block, []));
    const signs = new Set([...mark.signs, ...mark.olds.filter((old) => here.has(old) && textCounts(text).get(old) === 1)]).size;
    const sure = signs > 0;
    // What the user wrote in the block stands in another one.
    if (mark.parts.some((part) => Array.isArray(part) && textCounts(text).has(part.at(-1) ?? '') && !here.has(part.at(-1) ?? ''))) return 'two';
    const beside = isSame(text, one.block.prev, mark.prev, work) || isSame(text, one.block.next, mark.next, work);
    if (text.slice(one.start, one.end) === mine) return { ...one, sure, beside };
    if (!sure) return null;
    // One sign can be chance: then everything in the same parent has to be as it was, or in a long list the rows around it.
    const row = one.block.parent;
    const isRow = (): boolean => row !== null && mark.row != null && readParts(text, row.start, row.end, mark.row, [], work) !== null;
    return signs > 1 || (mark.run != null && isRun(text, one.block, mark.run, work)) || isRow() ? { ...one, sure } : 'maybe';
  }
  if (mark.by === 'name') {
    const rule = ruleOf(rules, mark.in, mark.selector);
    const all = rule === null ? null : declarationsOf(text, rule);
    const own = all?.filter((one) => one.prop === mark.prop) ?? [];
    return rule === null || !isNamed(rules, rule, twins) || own.length !== 1 || own[0] === undefined ? null : { ...own[0], sure: true };
  }
  if (mark.by === 'home') {
    const home = byName(text, elements).get(mark.name);
    if (home == null || isTwin(twins, homeName(mark.name)) || home.end - home.start > 2 * HOME_CHARS_MAX) return null;
    work.left -= home.end - home.start;
    const stand = new Set(signsOf(text, home, []));
    const same = mark.signs.filter((one) => stand.has(one) && textCounts(text).get(one) === 1).length;
    // Another part can take its name: one it stood next to says that it is this one, and with only half of its texts left, both.
    const sides = [isSame(text, home.prev, mark.beside[0] ?? null, work), isSame(text, home.next, mark.beside[1] ?? null, work)].filter(Boolean).length;
    if (sides === 0 || same * 2 < mark.signs.length || (same * 2 === mark.signs.length && sides < 2)) return null;
    const found = standing(text, elements.filter((one) => one !== home && within(one, home)), null, mark.parts, known, work);
    const [one] = found;
    if (found.length > 1) return 'two';
    if (one === undefined) return null;
    // The same words in another line of it can be the agent's own: it is still the same one from either end, or beside one it was beside.
    const nth = nthOf(one.block);
    return nth[0] === mark.nth[0] || nth[1] === mark.nth[1] || isSame(text, one.block.prev, mark.prev, work) || isSame(text, one.block.next, mark.next, work) ? { ...one, sure: true } : null;
  }
  // The texts of the block that still stand once: all of them in one block of its kind.
  const here = mark.texts.filter((one) => textCounts(text).get(one) === 1);
  if (here.length < VOUCH_MIN) return null;
  let home: Block | null = null;
  for (const one of elements) if (one.tag === mark.tag && here.every((words) => textsOf(text, one, []).includes(words))) home = one;
  const block = home;
  if (block === null) return null;
  const found = standing(text, elements.filter((one) => one !== block && within(one, block)), null, mark.parts, known, work);
  return found.length > 1 ? 'two' : found[0] === undefined ? null : { ...found[0], sure: true };
};

/** The marks that still hold in a newer copy where the value's place is known: they don't fit anything else there. */
export const stillTrue = (text: string, css: boolean, marks: readonly Mark[], value: Holding, others: readonly Holding[]): Mark[] => {
  const { elements, rules } = outlineOf(text, css);
  const work: Work = { left: BUDGET };
  return marks.filter((mark) => {
    if (mark.by === 'name') return true;
    const home = mark.by === 'home' ? (byName(text, elements).get(mark.name) ?? null) : null;
    if (mark.by === 'home') return home !== null && !hasTwin(text, elements.filter((one) => one !== home && within(one, home)), null, mark.parts, value, others, work);
    return !hasTwin(text, mark.by === 'block' && mark.in.startsWith('rule ') ? rules : elements, mark.by === 'block' ? mark.in : null, mark.parts, value, others, work);
  });
};

/** The one place all the marks that say something name; 'two' when they name more. `typed`: all the user's own words in the file. */
export const placeOf = (text: string, css: boolean, marks: readonly Mark[], known: readonly string[], twins: ReadonlySet<string> = new Set(), typed: ReadonlySet<string> = new Set(), work: Work = { left: BUDGET }): Found | 'two' | null => {
  const texts = longestFirst(known);
  let place: Found | null = null;
  let maybe = false;
  for (const mark of marks) {
    let one = findMark(text, css, mark, texts, known.at(-1), twins, work);
    if (one !== null && typeof one !== 'string' && mark.by !== 'name' && !(mark.by === 'block' && mark.in.startsWith('rule '))) {
      const isMine = text.slice(one.start, one.end) === known.at(-1);
      // In another row, or one that can't be told from the others: never written there. Nor is it the user's for sure while its old name stands.
      if (!isOwnRow(text, outlineOf(text, css).elements, one, mark.levels, typed, work)) one = isMine ? { ...one, sure: false } : 'maybe';
      // Theirs stands somewhere already: this may be another row with its old name and price.
      else if (!isMine && mark.lone && textCounts(text).has(plain(known.at(-1) ?? ''))) one = 'maybe';
      else if (isMine && mark.gone.some((old) => textCounts(text).has(old))) one = { ...one, sure: false };
    }
    if (work.left < 0) return null;
    if (one === 'maybe') maybe = true;
    else if (one === 'two' || (one !== null && place !== null && (one.start !== place.start || one.end !== place.end))) return 'two';
    else if (one !== null) place = { start: one.start, end: one.end, sure: one.sure || (place as Found | null)?.sure === true, beside: one.beside === true || (place as Found | null)?.beside === true };
  }
  return place === null && maybe ? 'two' : place;
};

/** What a value is written after, without spaces: the end of a tag, `href="`, `color:`. Empty: nothing names it. */
export const nearOf = (text: string, start: number): string => /(?:>|[\w-]+\s*=\s*["']?|[\w-]+\s*:)\s*$/.exec(text.slice(Math.max(0, start - 200), start))?.[0].replace(/\s+/g, '') ?? '';
/** Whether `words` stands anywhere in a text without spaces as a whole value written after `near`. */
export const standsAfter = (squeezed: string, near: string, words: string): boolean => {
  const all = near + words.replace(/\s+/g, '');
  for (let at = squeezed.indexOf(all); at !== -1; at = squeezed.indexOf(all, at + 1)) if ('<>;}"\''.includes(squeezed.charAt(at + all.length))) return true;
  return false;
};
