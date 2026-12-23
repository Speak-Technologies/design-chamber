// Finding one value of a text file again in another copy of it (documentation/specs/phase-5-watch.md, part 5, "Text
// adapter"). By structure, not by the characters around it: in repeated cards or rules those are the same everywhere.
//
// A value belongs to a block: the smallest element around it that is a part of the page of its own (it stands right in
// the page's body or main, or has two more texts in it), or its CSS rule. The place in the other copy is certain when
//   - the whole block stands there once, and stood once in the file it was taken from: the same tags, attributes and
//     texts, with any spacing, where a value the user holds may be any text it has had. Where it is one of several of its
//     kind (cards, rules) more is asked: a card has texts or attributes no other has, in both files, that the user didn't
//     type, and nothing they typed in it stands in another; with two of those it is next to one of the two it was next
//     to, with one it is between both. A rule is the only one with its selector, stands between the same two, and one
//     of those is unchanged; or
//   - the agent changed something else in the block, three of its other texts still stand in one block of that kind and
//     nowhere else, and the block's own part with the value in it stands there once, whole; or
//   - it is a declaration of the one rule with that selector: a custom property by its name, another one when three
//     other declarations of the rule, and more than half of them, are as they were.
// Everything the value is remembered by must name the same place. Anything else is null, never a guess. Pure.

import { readRules, cssRegionsOf } from '../css-edit.ts';
import { scanHtml } from '../source-edit.ts';

/** The characters `[start, end)` of a text. */
export type Place = { start: number; end: number };
/** A value held in the same file: where it stands, and every text it has had, the user's own last. */
export type Holding = Place & { known: readonly string[] };
/** A stretch of source: what is written as such, null for the value itself, or the texts another held value has had (the user's last). */
type Part = string | null | string[];
export type Mark =
  | { by: 'block'; in: string; parts: Part[]; signs: string[]; olds: string[]; alone: boolean; prev: Part[] | null; next: Part[] | null; beside?: (Part[] | null)[] }
  | { by: 'texts'; tag: string; texts: string[]; parts: Part[] }
  | { by: 'name'; in: string; selector: string; prop: string; others: string[] };

/** A block longer than this is not remembered: its value is then lost when the agent saves over it. */
const BLOCK_CHARS_MAX = 6_000;
const PARTS_MAX = 101;
const TEXTS_MIN = 2;
const VOUCH_MIN = 3;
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
    let texts = [''];
    let at = block.start;
    for (const one of held.filter((other) => within(other, block))) {
      if (one.start < at || texts.length * one.known.length > 64) return true;
      texts = texts.flatMap((head) => one.known.map((words) => head + text.slice(at, one.start) + words));
      at = one.end;
    }
    return texts.some((head) => {
      const whole = head + text.slice(at, block.end);
      return readParts(whole, 0, whole.length, parts, known, work) !== null;
    });
  });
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
const isAlike = (text: string, block: Block | null, parts: readonly Part[] | null, work: Work): boolean => (block === null && parts === null) || isSame(text, block, parts, work);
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
const isOwn = (prop: string): boolean => prop.startsWith('--');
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
const oldsOf = (text: string, block: Block, value: Holding, others: readonly Holding[]): string[] => {
  const now = new Map<string, number>();
  for (const one of [value, ...others]) if (within(one, block)) now.set(plain(text.slice(one.start, one.end)), 1);
  return [...value.known.slice(0, -1), ...others.flatMap((one) => (within(one, block) ? one.known.slice(0, 1) : []))].map(plain).filter((old) => old.length > 1 && old.length <= TEXT_CHARS_MAX && (textCounts(text).get(old) ?? 0) === (now.get(old) ?? 0));
};
const blockMark = (text: string, block: Block, parts: Part[], value: Holding, others: readonly Holding[], elsewhere = block.kind === 'rule' ? new Set<string>() : signsElsewhere(text, block, others)): Mark => ({ by: 'block', in: scopeOf(block), parts, alone: isAlone(text, block), olds: block.kind === 'rule' ? [] : oldsOf(text, block, value, others).filter((one) => !elsewhere.has(one)), signs: block.kind === 'rule' ? [] : [...new Set(signsOf(text, block, [value, ...others]))].filter((one) => one.length <= TEXT_CHARS_MAX && textCounts(text).get(one) === 1 && !elsewhere.has(one)).slice(0, TEXTS_KEPT), prev: partsOfHead(text, block.prev, others), next: partsOfHead(text, block.next, others), ...(block.kind === 'rule' ? { beside: [block.prev, block.next].map((one) => (one === null ? null : partsOf(text, one, null, others))) } : {}) });

/** The selectors that stand in a copy more than once: from then on they name no rule. */
export const twinRules = (text: string, css: boolean): string[] => {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const rule of outlineOf(text, css).rules) (seen.has(ruleName(rule)) ? twice : seen).add(ruleName(rule));
  return [...twice];
};
const ruleName = (rule: Block): string => `${scopeOf(rule)} | ${rule.selector}`;

/**
 * What tells `[start, end)` from everything else in its own file; none when nothing does. `others`: what else is held.
 * `twins`: selectors another copy has more than once.
 */
export const marksOf = (text: string, css: boolean, value: Holding, others: readonly Holding[], twins: ReadonlySet<string> = new Set()): Mark[] => {
  const { elements, rules } = outlineOf(text, css);
  const work: Work = { left: BUDGET };
  const rule = rules.find((one) => one.start < value.start && value.end < one.end);
  if (rule !== undefined) {
    if (twins.has(ruleName(rule))) return [];
    const marks: Mark[] = [];
    const parts = partsOf(text, rule, value, others);
    if (parts !== null && ruleOf(rules, scopeOf(rule), rule.selector) !== null && !hasTwin(text, rules, scopeOf(rule), parts, value, others, work)) marks.push(blockMark(text, rule, parts, value, others));
    const all = declarationsOf(text, rule) ?? [];
    const own = all.find((one) => one.start === value.start && one.end === value.end);
    if (own !== undefined && all.filter((one) => one.prop === own.prop).length === 1 && ruleOf(rules, scopeOf(rule), rule.selector) !== null) {
      const rest = all.filter((one) => one !== own && !others.some((other) => other.start < one.end && other.end > one.start)).map((one) => one.words);
      if (isOwn(own.prop) || rest.length >= VOUCH_MIN) marks.push({ by: 'name', in: scopeOf(rule), selector: rule.selector, prop: own.prop, others: isOwn(own.prop) ? [] : rest.slice(0, TEXTS_KEPT) });
    }
    return marks;
  }
  let owner: Block | null = null;
  for (const one of elements) if (within(value, one) && (one.start < value.start || value.end < one.end)) owner = one; // The last that holds it is the smallest.
  const holes = [value, ...others];
  for (let block = owner, part: Block | null = null; block !== null && !FRAMES.has(block.tag); part = block, block = block.parent) {
    if (block.end - block.start > 4 * BLOCK_CHARS_MAX) return [];
    const texts = textsOf(text, block, holes);
    if (!FRAMES.has(block.parent?.tag ?? '') && texts.length < TEXTS_MIN) continue;
    const marks: Mark[] = [];
    const parts = partsOf(text, block, value, others);
    if (parts !== null && !hasTwin(text, elements, scopeOf(block), parts, value, others, work)) marks.push(blockMark(text, block, parts, value, others));
    const inner = part === null ? null : partsOf(text, part, value, others);
    if (part !== null && inner !== null) {
      const here = block;
      const vouch = [...new Set(texts.filter((one) => one.length <= TEXT_CHARS_MAX))].filter((one) => textCounts(text).get(one) === 1 && !textsOf(text, part, holes).includes(one));
      if (vouch.length >= VOUCH_MIN && !hasTwin(text, elements.filter((one) => within(one, here)), null, inner, value, others, work)) marks.push({ by: 'texts', tag: block.tag, texts: vouch.slice(0, TEXTS_KEPT), parts: inner });
    }
    if (marks.length > 0) return marks;
  }
  return [];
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
/** Where one mark finds the value; 'two' when it could be more than one place. */
const findMark = (text: string, css: boolean, mark: Mark, known: readonly string[], mine: string | undefined, work: Work): Found | 'two' | null => {
  const { elements, rules } = outlineOf(text, css);
  if (mark.by === 'block') {
    const found = standing(text, mark.in.startsWith('rule ') ? rules : elements, mark.in, mark.parts, known, work);
    const [one] = found;
    if (found.length > 1) return 'two';
    if (one === undefined) return null;
    if (one.block.kind === 'rule' && rules.filter((other) => other.selector === one.block.selector && scopeOf(other) === mark.in).length > 1) return 'two';
    if (one.block.kind === 'rule') {
      const { prev, next } = one.block;
      if (!hasKin(one.block) && mark.prev === null && mark.next === null) return { ...one, sure: true };
      // A text the user typed is no proof: the agent can have written the same in another rule.
      const first = mark.parts.map((part) => (Array.isArray(part) ? part.slice(0, 1) : part));
      if (readParts(text, one.block.start, one.block.end, first, known, work) === null) return null;
      const same = [prev, next].some((rule, n) => rule !== null && mark.beside?.[n] != null && readParts(text, rule.start, rule.end, mark.beside[n] ?? [], [], work) !== null);
      return same && isAlike(text, prev, mark.prev, work) && isAlike(text, next, mark.next, work) ? { ...one, sure: true } : null;
    }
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
    // One sign can be chance: then both of its neighbours have to be the ones it had.
    return (signs > 1 && beside) || (isAlike(text, one.block.prev, mark.prev, work) && isAlike(text, one.block.next, mark.next, work)) ? { ...one, sure } : 'two';
  }
  if (mark.by === 'name') {
    const rule = ruleOf(rules, mark.in, mark.selector);
    const all = rule === null ? null : declarationsOf(text, rule);
    const own = all?.filter((one) => one.prop === mark.prop) ?? [];
    const same = mark.others.filter((one) => all?.some((other) => other.words === one) === true).length;
    return own.length !== 1 || (!isOwn(mark.prop) && (same < VOUCH_MIN || same * 2 <= mark.others.length)) || own[0] === undefined ? null : { ...own[0], sure: true };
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
  return marks.filter((mark) => mark.by === 'name' || !hasTwin(text, mark.by === 'block' && mark.in.startsWith('rule ') ? rules : elements, mark.by === 'block' ? mark.in : null, mark.parts, value, others, work));
};

/** The one place all the marks that say something name; 'two' when they name more. */
export const placeOf = (text: string, css: boolean, marks: readonly Mark[], known: readonly string[], work: Work = { left: BUDGET }): Found | 'two' | null => {
  const texts = longestFirst(known);
  let place: Found | null = null;
  for (const mark of marks) {
    const one = findMark(text, css, mark, texts, known.at(-1), work);
    if (work.left < 0) return null;
    if (one === 'two' || (one !== null && place !== null && (one.start !== place.start || one.end !== place.end))) return 'two';
    if (one !== null) place = { start: one.start, end: one.end, sure: one.sure || (place as Found | null)?.sure === true, beside: one.beside === true || (place as Found | null)?.beside === true };
  }
  return place;
};

/** What a value is written after, without spaces: the end of a tag, `href="`, `color:`. Empty: nothing names it. */
export const nearOf = (text: string, start: number): string => /(?:>|[\w-]+\s*=\s*["']?|[\w-]+\s*:)\s*$/.exec(text.slice(Math.max(0, start - 200), start))?.[0].replace(/\s+/g, '') ?? '';
/** Whether `words` stands anywhere in a text without spaces as a whole value written after `near`. */
export const standsAfter = (squeezed: string, near: string, words: string): boolean => {
  const all = near + words.replace(/\s+/g, '');
  for (let at = squeezed.indexOf(all); at !== -1; at = squeezed.indexOf(all, at + 1)) if ('<>;}"\''.includes(squeezed.charAt(at + all.length))) return true;
  return false;
};
