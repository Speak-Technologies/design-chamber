// "Use this token" (documentation/specs/borrowed-features.md, item 5b): one colour written by hand in a screen file
// becomes `var(<token>)` wherever that is safe. Pure, no Node imports: the service plans the write from the file's bytes,
// the live file check asks the same code whether to offer it.
//
// What is changed: the colour in a declaration's value, in the screen's own `<style>` blocks (read by css-edit.ts) and
// `style` attributes. What never is: a selector, a comment, a string, `url()`, a custom property's definition, the inside of
// `var()`, an at-rule's prelude or descriptors, a rule holding other rules, an attribute holding `&`, a script, a template,
// a locked part, and what shows only in dark (`asksForDark`), where `var()` would bring the token's dark value. A declaration
// the browser drops today (an escape hack, a missing `;`, an old vendor value) is left too: `var()` would make it count, and
// then the screen would look different. So is a property declared again in one rule, also as its shorthand or longhand.
//
// The result is read again before it is answered: the same elements and rules, and the same colours except the ones
// replaced. Only `var(<token>)` is ever inserted. The text is the agent's, so every scan is linear.

import { cleanDetail, COLOUR_PARAM, FINDING_NAME_MAX } from './checks.ts';
import { cssRegionsOf, readRules, type CssRule } from './css-edit.ts';
import { FIND_MATCHES_MAX, lockedBy, selectorsOf, type ReplaceSplice } from './find-text.ts';
import { CSS_PROPERTY_PATTERN, SOURCE_TEXT_MAX, SYSTEM_TOKEN_NAME_PATTERN } from './limits.ts';
import { decodeAttrValue, scanHtml, startTagAttributes, type ScanTree } from './source-edit.ts';
import { tokenValues } from './system-copy.ts';
import { isDarkContext, isLightContext } from './token-edit.ts';
import { scanTokens, type Declaration } from './tokens-css.ts';

/**
 * A colour as two places compare it: lower case, spaces only where they separate two numbers. `rgb(1, 2, 3)` and
 * `rgb(1,2,3)` are the same; `rgb(1 11 1)` and `rgb(11 1 1)` are not.
 */
export const colourKey = (value: string): string => value.trim().toLowerCase().replace(/\s+/g, ' ').replace(/ ?([(),/]) ?/g, '$1');

// ---- the colours in a declaration list ----

type Found = { from: number; to: number; key: string };

/** Longest colour literal `COLOUR_PARAM` takes: `hsla(` + 60 + `)`. */
const COLOUR_TEXT_MAX = 66;
const HEX_COLOUR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const OLD_VENDOR_VALUE = /(?:^|[^\w-])-(?:moz|ms|o)-/i;

/** `border`, a side of it, a part of it (`-color`), or both; never `border-radius`, `-collapse` or `-spacing`, which `border` leaves alone. */
const BORDER = /^border(?:-(top|right|bottom|left|(?:block|inline)(?:-(?:start|end))?))?(?:-(color|style|width|image(?:-(?:source|slice|width|outset|repeat))?))?$/;
const PHYSICAL_SIDE = /^(?:top|right|bottom|left)$/;
/** The other shorthands that hold a colour, with their longhands. */
const LONGHAND = /^(background|outline|text-decoration|text-emphasis|column-rule|mask|-webkit-text-stroke)-(?!offset$|blend-mode$)./;

/** Whether two border properties set something in common (`border-top` and `border-color` do, `border-top` and `border-left` don't). */
const bordersOverlap = (a: RegExpExecArray, b: RegExpExecArray): boolean => {
  const [, sideA, partA] = a;
  const [, sideB, partB] = b;
  const parts = partA === undefined || partB === undefined || partA === partB || partA === 'image' && partB.startsWith('image-') || partB === 'image' && partA.startsWith('image-');
  // A logical side (`inline-start`) is some physical one, which depends on the writing direction.
  return parts && (sideA === undefined || sideB === undefined || sideA === sideB || !PHYSICAL_SIDE.test(sideA) || !PHYSICAL_SIDE.test(sideB));
};

/** Notes each property a list declares; answers whether it, its shorthand or one of its longhands was declared before. */
const createDeclared = (): ((name: string) => boolean) => {
  const seen = new Set<string>();
  /** Few: `BORDER` matches a fixed list of names. */
  const borders = new Map<string, RegExpExecArray>();
  return (name) => {
    let before = seen.has(name) || seen.has(`${name}-*`);
    seen.add(name);
    const shorthand = LONGHAND.exec(name)?.[1];
    if (shorthand !== undefined) {
      before ||= seen.has(shorthand);
      seen.add(`${shorthand}-*`);
    }
    const border = BORDER.exec(name);
    if (border !== null) {
      before ||= [...borders.values()].some((one) => bordersOverlap(one, border));
      borders.set(name, border);
    }
    return before;
  };
};

const isNameChar = (code: number): boolean =>
  (code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || code === 0x2d || code === 0x5f || code >= 0x80;

const nameEnd = (text: string, from: number, to: number): number => {
  let i = from;
  while (i < to && isNameChar(text.charCodeAt(i))) i += 1;
  return i;
};

/** Just past a comment or string that opens at `at`; `at` itself when none does; -1 when it is not closed before `to`. */
const pastQuiet = (text: string, at: number, to: number): number => {
  const char = text.charAt(at);
  if (char === '/' && text.charAt(at + 1) === '*') {
    const end = text.slice(at + 2, to).indexOf('*/');
    return end === -1 ? -1 : at + 2 + end + 2;
  }
  if (char !== '"' && char !== "'") return at;
  for (let i = at + 1; i < to; i += 1) {
    const inner = text.charAt(i);
    if (inner === '\\') i += 1;
    else if (inner === '\n' || inner === '\r' || inner === '\f') return -1;
    else if (inner === char) return i + 1;
  }
  return -1;
};

/** The `)` that closes the `(` at `open`; -1 when there is none before `to`. */
const closingParen = (text: string, open: number, to: number): number => {
  let depth = 0;
  for (let i = open; i < to; ) {
    const next = pastQuiet(text, i, to);
    if (next === -1) return -1;
    if (next !== i) {
      i = next;
      continue;
    }
    const char = text.charAt(i);
    if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += char === '\\' ? 2 : 1;
  }
  return -1;
};

/**
 * Every colour in the values of the declarations in `[from, to)` that may be replaced. Null when the list can't be read
 * with certainty: an unclosed string, comment or bracket, or a brace.
 */
const coloursIn = (text: string, from: number, to: number): Found[] | null => {
  const out: Found[] = [];
  let mine: Found[] = [];
  const wasDeclared = createDeclared();
  let nameFrom = from;
  let colon = -1;
  let skip = false;
  let depth = 0;
  const end = (at: number): void => {
    if (colon !== -1) {
      const name = text.slice(nameFrom, colon).replace(/\/\*[\s\S]*?\*\//g, ' ').trim().toLowerCase();
      // Declared before in this list: a browser that can't read this value uses the earlier one, and with `var()` it would not.
      const again = wasDeclared(name);
      if (!again && !skip && !name.startsWith('--') && CSS_PROPERTY_PATTERN.test(name) && !OLD_VENDOR_VALUE.test(text.slice(colon + 1, at))) for (const one of mine) out.push(one);
    }
    mine = [];
    nameFrom = at + 1;
    colon = -1;
    skip = false;
  };
  for (let i = from; i < to; ) {
    const next = pastQuiet(text, i, to);
    if (next === -1) return null;
    if (next !== i) {
      // A comment before the name is not part of it.
      if (colon === -1 && text.slice(nameFrom, i).trim() === '') nameFrom = next;
      i = next;
      continue;
    }
    const code = text.charCodeAt(i);
    const char = text.charAt(i);
    if (char === '{' || char === '}') return null;
    if (char === '\\') {
      skip = true;
      i += 2;
      continue;
    }
    if (char === ';' && depth === 0) end(i);
    else if (char === ':' && depth === 0) {
      if (colon === -1) colon = i;
      else skip = true;
    } else if (char === '(' || char === '[') depth += 1;
    else if (char === ')' || char === ']') {
      depth -= 1;
      if (depth < 0) return null;
    } else if (char === '#') {
      const stop = nameEnd(text, i + 1, to);
      // Right after a word or number (`solid#1f6feb`) `var(` would join onto it, so that one is left.
      const joined = i > from && isNameChar(text.charCodeAt(i - 1));
      if (colon !== -1 && !joined && HEX_COLOUR.test(text.slice(i, Math.min(stop, i + 10)))) mine.push({ from: i, to: stop, key: colourKey(text.slice(i, stop)) });
      i = stop;
      continue;
    } else if (isNameChar(code)) {
      const stop = nameEnd(text, i, to);
      if (stop < to && text.charAt(stop) === '(') {
        const name = text.slice(i, Math.min(stop, i + 11)).toLowerCase();
        // `light-dark()`: its second colour shows only in dark.
        if (name === 'var' || name === 'url' || name === 'element' || name === 'light-dark') {
          const close = closingParen(text, stop, to);
          if (close === -1) return null;
          i = close + 1;
          continue;
        }
        if (name === 'rgb' || name === 'rgba' || name === 'hsl' || name === 'hsla') {
          const close = text.slice(stop, Math.min(to, i + COLOUR_TEXT_MAX)).indexOf(')');
          const literal = close === -1 ? '' : text.slice(i, stop + close + 1);
          if (COLOUR_PARAM.test(literal)) {
            if (colon !== -1) mine.push({ from: i, to: i + literal.length, key: colourKey(literal) });
            i += literal.length;
            continue;
          }
        }
      }
      i = stop;
      continue;
    }
    i += 1;
  }
  if (depth !== 0) return null;
  end(to);
  return out;
};

/** An unquoted `url()` holding a quote, a bracket or a comment's start: a browser reads it in a way the rule reader does not. */
const hasOddUrl = (css: string): boolean => {
  const opener = /url\(\s*/gi;
  for (let open = opener.exec(css); open !== null; open = opener.exec(css)) {
    const first = css.charAt(opener.lastIndex);
    if (first === '"' || first === "'") continue;
    const close = css.indexOf(')', opener.lastIndex);
    if (close === -1) return false;
    if (/["'(]|\/\*/.test(css.slice(opener.lastIndex, close))) return true;
    opener.lastIndex = close;
  }
  return false;
};

// ---- what shows only in dark ----

/** A class, an id, an attribute or its value that names a theme: `dark`, `is-dark`, `theme--dark`, `v-theme--dark`, `dark-mode`, `data-dark`, `darkMode`. Not `btn-dark`. */
const THEME_NAME = /^(?:(?:data|is|(?:v-)?theme|mode|(?:color-)?scheme)[-_]{1,2})?(dark|light)(?:[-_]{0,2}(?:mode|theme|scheme))?$/i;
/** An attribute that holds a theme's name: `data-theme`, `data-bs-theme`, `data-mode`, `data-color-scheme`. Not `data-model`. */
const THEME_ATTRIBUTE = /(?:theme|mode|scheme)(?![a-z])/i;
/** In such an attribute the word counts anywhere in the value: `acme-dark`, `dark-blue`. Not `darker`. */
const THEME_WORD = { dark: /(?<![a-z0-9])dark(?![a-z0-9])/i, light: /(?<![a-z0-9])light(?![a-z0-9])/i };
/**
 * Escapes, strings, `:not(`, brackets, commas, a media `not`, a feature's `: dark)`, classes and ids (escapes included) and plain
 * attribute selectors. Escapes come first: a quote written `\"` opens no string, and many of them would each be searched to the end.
 */
const THEME_PARTS =
  /\\.|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|:not\(|[(),]|(?<=^|[\s(,])not(?=\s)|:\s*(dark|light)\s*(?=\))|[.#]((?:[\w-]|[^\x00-\x7f]|\\.)+)|\[\s*([\w-]+)\s*(?:[~|^$*]?=\s*(?:"([^"\\]*)"|'([^'\\]*)'|([\w-]+))\s*(?:[is]\s*)?)?\]/gis;

/**
 * Whether a selector or a media condition asks for dark, or for "not light". One such part is enough (`.a, .dark .b`, `dark or print`):
 * leaving a colour as written never changes how a screen looks. `text` has its white space collapsed.
 */
const asksForDark = (text: string): boolean => {
  const outer: boolean[] = [];
  let negated = false;
  for (const part of text.matchAll(THEME_PARTS)) {
    const [whole, feature, name, attribute, doubleQuoted, singleQuoted, bare] = part;
    const lower = whole.toLowerCase();
    if (lower === '(' || lower === ':not(') {
      outer.push(negated);
      if (lower !== '(') negated = !negated;
    } else if (lower === ')') negated = outer.pop() ?? false;
    else if (lower === ',') negated = outer.length > 0 && negated;
    else if (lower === 'not') negated = !negated;
    else {
      const wanted = negated ? 'light' : 'dark';
      const value = doubleQuoted ?? singleQuoted ?? bare;
      if (THEME_NAME.exec(feature ?? name ?? value ?? attribute ?? '')?.[1]?.toLowerCase() === wanted) return true;
      if (attribute !== undefined && value !== undefined && THEME_ATTRIBUTE.test(attribute) && THEME_WORD[wanted].test(value)) return true;
    }
  }
  return false;
};

/**
 * Answers whether a rule is for dark, by a condition around it or by its selector. `isDarkContext` answers for token definitions:
 * only a `:root` right inside the plain dark media query. A screen's rules are any selector, under any mix of conditions.
 */
const createShowsInDark = (): ((rule: CssRule) => boolean) => {
  // Each condition is read once, however many rules it holds.
  const known = new Map<string, boolean>();
  const isDark = (prelude: string): boolean => {
    let dark = known.get(prelude);
    if (dark === undefined) known.set(prelude, (dark = /^@(?:media|container|scope)\b/.test(prelude) && asksForDark(prelude)));
    return dark;
  };
  return (rule) => rule.context.some(isDark) || asksForDark(rule.selector);
};

// ---- the colours in a screen ----

type ColourPlace = Found & { /** The scan index of the element it is written on, or of its `<style>`. */ element: number };
type Read = { tree: ScanTree; rules: CssRule[]; places: ColourPlace[] };

/** Every colour of a screen that may be replaced, in document order; null when a `<style>` can't be read with certainty. */
const colourPlacesOf = (source: string): Read | null => {
  const tree = scanHtml(source);
  const regions = cssRegionsOf(source, 'html', tree);
  if (regions.some(([from, to]) => hasOddUrl(source.slice(from, to)))) return null;
  const rules = readRules(source, regions);
  if (rules === null) return null;
  const styleAt = new Map(tree.elements.flatMap((element, index) => (element.tag === 'style' ? [[element.inner[0], index] as const] : [])));
  /** The `<style>`s whose `media` is for dark, or can't be read. */
  const darkStyles = new Set(
    [...styleAt.values()].filter((index) => {
      const media = startTagAttributes(source, tree.elements[index]?.startTag[0] ?? 0)?.find((attr) => attr.name === 'media')?.value;
      if (media === undefined || media === null) return false;
      const text = decodeAttrValue(source.slice(media[0], media[1]));
      return text === null || asksForDark(text.replace(/\s+/g, ' '));
    }),
  );
  const showsInDark = createShowsInDark();
  const places: ColourPlace[] = [];
  let region = 0;
  for (const rule of rules) {
    while (rule.open >= (regions[region]?.[1] ?? Infinity)) region += 1;
    const element = styleAt.get(regions[region]?.[0] ?? -1) ?? -1;
    if (darkStyles.has(element) || showsInDark(rule)) continue;
    // A rule holding other rules answers null here (its braces), so it is left alone.
    for (const found of coloursIn(source, rule.open + 1, rule.close) ?? []) places.push({ ...found, element });
  }
  tree.elements.forEach((element, index) => {
    if (element.inert) return;
    const value = startTagAttributes(source, element.startTag[0])?.find((attr) => attr.name === 'style')?.value;
    if (value === undefined || value === null) return;
    const text = source.slice(value[0], value[1]);
    if (text.includes('&') || hasOddUrl(text)) return;
    for (const found of coloursIn(source, value[0], value[1]) ?? []) places.push({ ...found, element: index });
  });
  places.sort((a, b) => a.from - b.from);
  return { tree, rules, places };
};

// ---- the plan ----

export type TokenUsePlan = {
  /** Raw splices on the source, in order, never overlapping. */
  splices: ReplaceSplice[];
  /** The whole new source. */
  text: string;
  /** Places changed. */
  count: number;
  /** Places left as they are because they are in a locked part. */
  locked: number;
};

/**
 * 'unreadable': a `<style>` can't be read with certainty; 'none': the colour is nowhere it may be changed; 'locked': only in
 * locked parts; 'too-many': past `FIND_MATCHES_MAX`; 'too-large': the file would pass `SOURCE_TEXT_MAX`; 'not-exact': the
 * result did not read back as planned.
 */
export type TokenUseRefusal = 'unreadable' | 'none' | 'locked' | 'too-many' | 'too-large' | 'not-exact';

/**
 * The same selectors under the same conditions, in order. Compared piece by piece: rules share the text of a condition around them,
 * and joining it for each would copy a long one thousands of times.
 */
const sameRules = (before: readonly CssRule[], after: readonly CssRule[]): boolean =>
  before.length === after.length &&
  before.every((a, index) => {
    const b = after[index];
    return b !== undefined && a.selector === b.selector && a.context.length === b.context.length && a.context.every((prelude, depth) => prelude === b.context[depth]);
  });

/** Every element and rule where it was, and the colours the same but for the ones replaced. */
const readsBack = (before: Read, replaced: ReadonlySet<ColourPlace>, text: string): boolean => {
  const after = colourPlacesOf(text);
  if (after === null || after.tree.elements.length !== before.tree.elements.length) return false;
  const sameElements = before.tree.elements.every((a, index) => {
    const b = after.tree.elements[index];
    return b !== undefined && a.tag === b.tag && a.parent === b.parent && a.inert === b.inert && a.foreign === b.foreign && (a.endTag === null) === (b.endTag === null);
  });
  if (!sameElements || !sameRules(before.rules, after.rules)) return false;
  const left = before.places.filter((place) => !replaced.has(place));
  return left.length === after.places.length && left.every((place, index) => place.key === after.places[index]?.key && place.element === after.places[index]?.element);
};

/** Plan `colour` → `var(<token>)` in one screen's source. `locks` are the selectors of its locked parts. */
export const planTokenUse = (source: string, colour: string, token: string, locks: readonly string[]): TokenUsePlan | TokenUseRefusal => {
  if (!SYSTEM_TOKEN_NAME_PATTERN.test(token)) return 'none';
  const read = colourPlacesOf(source);
  if (read === null) return 'unreadable';
  const key = colourKey(colour);
  const matches = read.places.filter((place) => place.key === key);
  if (matches.length === 0) return 'none';
  if (matches.length > FIND_MATCHES_MAX) return 'too-many';
  const selectorOf = selectorsOf(read.tree);
  const isLocked = (index: number): boolean => {
    if (locks.length === 0) return false;
    const selector = selectorOf(index);
    // An element too deep to name can't be shown to be outside a locked part. `html`, `head`, `body` and what is in the head have no name either.
    if (selector === null) return !['html', 'body'].includes(read.tree.elements[index]?.tag ?? '') && read.tree.elements[index]?.inert === false;
    return lockedBy(selector, locks);
  };
  const open = matches.filter((place) => !isLocked(place.element));
  const locked = matches.length - open.length;
  if (open.length === 0) return 'locked';
  const replacement = `var(${token})`;
  const splices = open.map(({ from, to }) => ({ from, to, replacement }));
  if (splices.reduce((sum, splice) => sum + replacement.length - (splice.to - splice.from), source.length) > SOURCE_TEXT_MAX) return 'too-large';
  let text = '';
  let at = 0;
  for (const splice of splices) {
    text += source.slice(at, splice.from) + splice.replacement;
    at = splice.to;
  }
  text += source.slice(at);
  return readsBack(read, new Set(open), text) ? { splices, text, count: open.length, locked } : 'not-exact';
};

// ---- when a token is safe ----

/** What a screen loads that says what a token is worth. A file it does not load is null, so its tokens don't exist here. */
export type LoadedTokens = {
  /** `system/tokens.css`, the design's copy of its system. */
  system: string | null;
  /** The design's own `tokens.css`. */
  design: string | null;
  /** The design's own file comes after the system's, so its value wins. */
  designLast: boolean;
  /** Every other stylesheet and script of the design the screen loads. */
  others: readonly string[];
};

/** Whether a text gives `token` a value: a definition (`--x: …`), `@property --x`, or its name as a string (`setProperty('--x', …)`). */
export const setsToken = (text: string, token: string): boolean => {
  // Linear: many tokens inside one comment share its end and what follows it. The last search for a comment's end answers every
  // later start before it, and a walk stops at a comment's end an earlier walk went on from (that one did not reach a `:`).
  let searchedFrom = -1;
  let foundAt = -1;
  const closeAfter = (from: number): number => {
    if (searchedFrom !== -1 && from >= searchedFrom && (foundAt === -1 || from <= foundAt)) return foundAt;
    searchedFrom = from;
    foundAt = text.indexOf('*/', from);
    return foundAt;
  };
  const walked = new Set<number>();
  for (let at = text.indexOf(token); at !== -1; at = text.indexOf(token, at + token.length)) {
    const before = text.charAt(at - 1);
    let i = at + token.length;
    if (isNameChar(text.charCodeAt(i)) || (at > 0 && isNameChar(text.charCodeAt(at - 1)))) continue;
    if ((before === '"' || before === "'" || before === '`') && text.charAt(i) === before) return true;
    if (/@property\s+$/i.test(text.slice(Math.max(0, at - 40), at))) return true;
    for (;;) {
      while (/\s/.test(text.charAt(i))) i += 1;
      if (!text.startsWith('/*', i)) break;
      const end = closeAfter(i + 2);
      if (end === -1 || walked.has(end)) break;
      walked.add(end);
      i = end + 2;
    }
    if (text.charAt(i) === ':') return true;
  }
  return false;
};

/** The token to use in place of a colour, and what it is worth in dark (one line, a formula as written) when that is not its light value. */
export type TokenFix = { fix: string; fixDark?: string };

const FIXES_MAX = 2;
/** Tokens with one value looked at before giving up. */
const SAME_VALUE_MAX = 20;

/**
 * Which token may stand in for a colour on this screen, asked by the check before it offers one and by the service before it
 * writes. Its light value, after the design's own overrides, is that colour; the screen loads the file that defines it; nothing
 * else the screen loads gives it another value; and there is a place to use it. The first of two such tokens; null for more
 * than two (which one is meant is a guess) and for none.
 */
export const tokenFixer = (source: string, loaded: LoadedTokens): ((colour: string) => TokenFix | null) => {
  let keys: ReadonlySet<string> | null = null;
  const usable = (): ReadonlySet<string> => (keys ??= new Set((colourPlacesOf(source)?.places ?? []).map((place) => place.key)));
  /** Every definition of a name, in the order the screen applies them. */
  const declared = new Map<string, (Declaration & { text: string })[]>();
  for (const css of loaded.designLast ? [loaded.system, loaded.design] : [loaded.design, loaded.system]) {
    if (css === null) continue;
    for (const declaration of scanTokens(css)) {
      const one = { ...declaration, text: css.slice(declaration.from, declaration.to) };
      const list = declared.get(one.name);
      if (list === undefined) declared.set(one.name, [one]);
      else list.push(one);
    }
  }
  const system = tokenValues(loaded.system);
  const design = tokenValues(loaded.design);
  const lightOf = (name: string): string | null => {
    const theirs = system.get(name)?.light ?? null;
    const own = design.get(name)?.light ?? null;
    if (own === null || theirs === null) return own ?? theirs;
    return loaded.designLast || colourKey(own) === colourKey(theirs) ? own : null;
  };
  /** Set for the whole page, in light or by the dark media query, and nowhere else: a `.dark` or `[data-theme]` value can be the one showing. */
  const plain = (one: Declaration): boolean => !one.important && !one.broken && (isLightContext(one.context, 'system') || isDarkContext(one.context, 'system'));
  const byColour = new Map<string, string[]>();
  for (const name of new Set([...system.keys(), ...design.keys()])) {
    const light = lightOf(name);
    if (light === null || !COLOUR_PARAM.test(light) || !SYSTEM_TOKEN_NAME_PATTERN.test(name)) continue;
    const key = colourKey(light);
    const names = byColour.get(key);
    if (names === undefined) byColour.set(key, [name]);
    else names.push(name);
  }
  return (colour) => {
    const key = colourKey(colour);
    const names = byColour.get(key);
    if (names === undefined || names.length > SAME_VALUE_MAX || !usable().has(key)) return null;
    const safe: string[] = [];
    for (const name of names) {
      if (!(declared.get(name) ?? []).every(plain) || setsToken(source, name) || loaded.others.some((text) => setsToken(text, name))) continue;
      safe.push(name);
      if (safe.length > FIXES_MAX) return null;
    }
    const [fix] = safe;
    if (fix === undefined) return null;
    // In dark the light definitions apply too, with the same weight, so the last of all is the one showing.
    const dark = declared.get(fix)?.at(-1)?.text ?? '';
    const fixDark = colourKey(dark) === key ? '' : cleanDetail(dark, FINDING_NAME_MAX);
    return { fix, ...(fixDark === '' ? {} : { fixDark }) };
  };
};

/** The colours of a screen that may be replaced, as first written, most used first. */
export const usedColours = (source: string): string[] => {
  const counts = new Map<string, { shown: string; count: number }>();
  for (const place of colourPlacesOf(source)?.places ?? []) {
    const entry = counts.get(place.key) ?? { shown: source.slice(place.from, place.to), count: 0 };
    entry.count += 1;
    counts.set(place.key, entry);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count).map((entry) => entry.shown);
};
