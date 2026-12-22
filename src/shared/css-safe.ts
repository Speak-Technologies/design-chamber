// The CSS values and declarations Design Chamber writes by hand (documentation/specs/
// phase-4-library-and-canvas-technical.md AD-H2, §J.2 T1, T3 and T4). Pure, no Node imports: the
// page checks a value before it previews or sends it, and the service checks it again, on the file
// it will write, before anything is planned.
//
// The rule is an allowlist, not a filter: a value is accepted only when every character is one a
// value needs, every function is one the panel writes, and every `url()` names a picture inside the
// design. So nothing accepted can close its declaration (`;`), its block (`}`), its `<style>`
// element (`<`) or its attribute (the attribute is always double-quoted and escaped by the writer),
// and nothing can reach the network or run script. A backslash is refused outright, so no CSS
// escape (`\7d`, `\3c`, `\000075rl(`) can spell a refused character or name.

import { CSS_DECLARATIONS_MAX, CSS_EDIT_TEXT_MAX, CSS_PROPERTY_PATTERN, CSS_VALUE_MAX } from './limits.ts';

/** A value's verdict: `problem` ends the sentence "a value …", as in `can't contain "}"`. */
export type ValueCheck = { ok: true } | { ok: false; problem: string };

/** One declaration as Design Chamber writes it: a checked property name and a checked value. */
export type CssDeclaration = { prop: string; value: string };

/** Functions nested deeper than this are refused (no real value needs more). */
export const CSS_FUNCTION_DEPTH_MAX = 8;

/** Properties that ran script in old browsers; refused by name whatever the value. */
const DENIED_PROPERTIES: ReadonlySet<string> = new Set(['behavior', '-ms-behavior', '-moz-binding', '-webkit-binding', 'binding']);

/** Words refused anywhere in a value, whatever the case (old script hooks and URL schemes). */
const DENIED_WORDS: readonly string[] = ['expression', 'javascript', 'vbscript', 'livescript', '-moz-binding', 'behavior'];

/**
 * The functions a value may call: colours, maths, gradients, transforms, filters, easing, grid
 * and shapes. `url` is read separately. Everything else (`attr()`, `image-set()`, `element()`,
 * `env()`, `paint()`, `expression()`, `-webkit-` forms) is refused.
 */
/** How much of a refused function's name the sentence repeats. */
const FUNCTION_NAME_SHOWN_MAX = 40;

const ALLOWED_FUNCTIONS: ReadonlySet<string> = new Set([
  'rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'color', 'color-mix', 'light-dark',
  'var', 'calc', 'min', 'max', 'clamp', 'round', 'mod', 'rem', 'abs', 'sign',
  'linear-gradient', 'radial-gradient', 'conic-gradient', 'repeating-linear-gradient', 'repeating-radial-gradient', 'repeating-conic-gradient',
  'translate', 'translatex', 'translatey', 'translatez', 'translate3d', 'scale', 'scalex', 'scaley', 'scalez', 'scale3d',
  'rotate', 'rotatex', 'rotatey', 'rotatez', 'rotate3d', 'skew', 'skewx', 'skewy', 'matrix', 'matrix3d', 'perspective',
  'blur', 'brightness', 'contrast', 'drop-shadow', 'grayscale', 'hue-rotate', 'invert', 'opacity', 'saturate', 'sepia',
  'cubic-bezier', 'steps', 'linear',
  'repeat', 'minmax', 'fit-content',
  'inset', 'circle', 'ellipse', 'polygon',
]);

/** Characters no value needs, refused anywhere (inside quotes too). */
const REFUSED_CHARACTERS: ReadonlySet<string> = new Set(['{', '}', '<', '>', '\\', '@', '!', '`', '$', '^', '|', '~', '&', '?']);

/** Characters a value may hold only inside a quoted string (a data address, a font name with a semicolon). */
const QUOTED_ONLY: ReadonlySet<string> = new Set([';', '=']);

/**
 * Control and invisible characters: C0 (line breaks, tab and NUL included), DEL, C1, format
 * characters (bidi overrides, zero-width marks, the BOM), line and paragraph separators, and a
 * lone surrogate half.
 */
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|\p{Cs}/u;

/** A picture written inline: base64 png, jpeg, webp or gif only (no SVG, no other type). */
const DATA_PICTURE = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]*={0,2}$/;

/** A design-relative path a `url()` may name: plain ASCII segments, nothing to decode. */
const PLAIN_PATH = /^[A-Za-z0-9._\-/]+$/;

const isIdentChar = (char: string): boolean => /[A-Za-z0-9_-]/.test(char) || char.charCodeAt(0) > 0x7f;

const refuse = (problem: string): ValueCheck => ({ ok: false, problem });

/** A property Design Chamber may write: a lower-case standard name or a custom property, never a script hook. */
export const isSafeProperty = (prop: string): boolean => CSS_PROPERTY_PATTERN.test(prop) && !DENIED_PROPERTIES.has(prop);

/** A custom property keeps its case; every other name compares lower-cased. */
export const propertyKey = (prop: string): string => (prop.startsWith('--') ? prop : prop.toLowerCase());

/**
 * Where a `url()` may point (T3): a png, jpeg, webp or gif written inline, or a path that stays
 * inside the design once resolved against `baseDir` (the design-relative folder of the file the
 * value is written into, '' for the design's top). Never another scheme, a host, a root path, a
 * query, a fragment or a percent escape (which a browser would decode into `..`).
 */
export const checkUrl = (url: string, baseDir: string): ValueCheck => {
  if (url === '') return refuse('has an empty address');
  if (/^data:/i.test(url)) return DATA_PICTURE.test(url) ? { ok: true } : refuse('can only hold a png, jpeg, webp or gif picture as data');
  if (url.startsWith('//') || /^(?:https?|wss?|ftp):/i.test(url)) return refuse("can't load files from the internet");
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(url)) return refuse("can't use this kind of address");
  if (url.startsWith('/')) return refuse("can't point outside the design");
  if (!PLAIN_PATH.test(url) || url.endsWith('/')) return refuse("can't use this address");
  const segments = baseDir === '' ? [] : baseDir.split('/');
  for (const segment of url.split('/')) {
    if (segment === '') return refuse("can't use this address");
    if (segment === '.') continue;
    if (segment === '..') {
      if (segments.length === 0) return refuse("can't point outside the design");
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  return segments.length === 0 ? refuse("can't use this address") : { ok: true };
};

/** The address inside `url(` starting at `from` (just after the parenthesis), and where the call ends. */
const readUrl = (value: string, from: number): { url: string; end: number } | { problem: string } => {
  let i = from;
  while (value.charAt(i) === ' ') i += 1;
  const quote = value.charAt(i);
  if (quote === '"' || quote === "'") {
    const close = value.indexOf(quote, i + 1);
    if (close === -1) return { problem: "has a quote that isn't closed" };
    const url = value.slice(i + 1, close);
    let j = close + 1;
    while (value.charAt(j) === ' ') j += 1;
    if (value.charAt(j) !== ')') return { problem: "has an address that isn't closed" };
    return { url, end: j + 1 };
  }
  const close = value.indexOf(')', i);
  if (close === -1) return { problem: "has an address that isn't closed" };
  const url = value.slice(i, close).replace(/ +$/, '');
  if (/[ "'(]/.test(url)) return { problem: "can't use this address" };
  return { url, end: close + 1 };
};

/**
 * Whether `value` may be written as one declaration's value (T1, T3, T4). `baseDir` resolves a
 * `url()` path (the folder of the file the value goes into). The checks run in a fixed order, so the
 * same value always names the same problem.
 */
export const checkValue = (value: string, baseDir = ''): ValueCheck => {
  if (value.trim() === '') return refuse('is empty');
  if (value.length > CSS_VALUE_MAX) return refuse('is too long');
  if (INVISIBLE.test(value)) return refuse("can't contain line breaks or invisible characters");
  if (value !== value.trim()) return refuse("can't start or end with a space");
  for (const char of value) if (REFUSED_CHARACTERS.has(char)) return refuse(`can't contain "${char}"`);
  if (value.includes('/*') || value.includes('*/')) return refuse("can't contain a comment");
  const lower = value.toLowerCase();
  for (const word of DENIED_WORDS) if (lower.includes(word)) return refuse(`can't use "${word}"`);

  const open: string[] = [];
  let i = 0;
  while (i < value.length) {
    const char = value.charAt(i);
    if (char === '"' || char === "'") {
      const close = value.indexOf(char, i + 1);
      if (close === -1) return refuse("has a quote that isn't closed");
      i = close + 1;
      continue;
    }
    if (QUOTED_ONLY.has(char)) return refuse(`can't contain "${char}"`);
    if (char === '(' || char === '[') {
      open.push(char);
      if (open.length > CSS_FUNCTION_DEPTH_MAX) return refuse('has too many functions inside each other');
      i += 1;
      continue;
    }
    if (char === ')' || char === ']') {
      if (open.pop() !== (char === ')' ? '(' : '[')) return refuse("has a bracket that isn't closed");
      i += 1;
      continue;
    }
    if (isIdentChar(char)) {
      let j = i;
      while (j < value.length && isIdentChar(value.charAt(j))) j += 1;
      if (value.charAt(j) === '(') {
        const name = value.slice(i, j).toLowerCase();
        if (name === 'url') {
          const read = readUrl(value, j + 1);
          if ('problem' in read) return refuse(read.problem);
          const url = checkUrl(read.url, baseDir);
          if (!url.ok) return url;
          i = read.end;
          continue;
        }
        // The name is echoed in the sentence, so a long one is cut (QA C5a #6).
        if (!ALLOWED_FUNCTIONS.has(name)) return refuse(`can't use "${name.length > FUNCTION_NAME_SHOWN_MAX ? `${name.slice(0, FUNCTION_NAME_SHOWN_MAX)}…` : name}()"`);
        open.push('(');
        if (open.length > CSS_FUNCTION_DEPTH_MAX) return refuse('has too many functions inside each other');
        i = j + 1;
        continue;
      }
      i = j;
      continue;
    }
    i += 1;
  }
  return open.length === 0 ? { ok: true } : refuse("has a bracket that isn't closed");
};

/** `checkValue` as a yes or no. */
export const isSafeValue = (value: string, baseDir = ''): boolean => checkValue(value, baseDir).ok;

/** `prop: value` pairs joined by `; `, the one spelling Design Chamber writes. */
export const serializeDeclarations = (decls: readonly CssDeclaration[]): string => decls.map((decl) => `${decl.prop}: ${decl.value}`).join('; ');

/** Split CSS declaration text at the `;` outside quotes and brackets; each piece with the 1-based line it starts on. */
const splitAtSemicolons = (text: string): { pieces: { text: string; line: number }[] } | { line: number; problem: string } => {
  const pieces: { text: string; line: number }[] = [];
  let line = 1;
  let pieceLine = 1;
  let start = 0;
  let quote = '';
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const char = text.charAt(i);
    if (char === '\n') {
      if (quote !== '') return { line, problem: "has a quote that isn't closed" };
      line += 1;
      continue;
    }
    if (quote !== '') {
      if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === '(' || char === '[') depth += 1;
    else if (char === ')' || char === ']') {
      depth -= 1;
      if (depth < 0) return { line, problem: "has a bracket that isn't closed" };
    } else if (char === ';' && depth === 0) {
      pieces.push({ text: text.slice(start, i), line: pieceLine });
      start = i + 1;
      pieceLine = line;
    }
  }
  if (quote !== '') return { line, problem: "has a quote that isn't closed" };
  if (depth !== 0) return { line, problem: "has a bracket that isn't closed" };
  pieces.push({ text: text.slice(start), line: pieceLine });
  return { pieces };
};

/** The line a piece's first non-blank character sits on. */
const firstLineOf = (piece: { text: string; line: number }): number => {
  const lead = /^\s*/.exec(piece.text)?.[0] ?? '';
  return piece.line + (lead.match(/\n/g)?.length ?? 0);
};

export type ParsedDeclarations = { ok: true; decls: CssDeclaration[] } | { ok: false; line: number; sentence: string };

/**
 * Declarations a person typed (the Code panel, a pasted set of properties), checked strictly: every
 * property passes `isSafeProperty`, every value `checkValue`, no comment and no `!important`.
 * A refusal names its line: `Line 3: a value can't contain "}".` Line breaks (LF or CRLF) may only
 * separate declarations.
 */
export const parseDeclarations = (text: string, baseDir = ''): ParsedDeclarations => {
  const fail = (line: number, sentence: string): ParsedDeclarations => ({ ok: false, line, sentence: `Line ${line}: ${sentence}` });
  if (text.length > CSS_EDIT_TEXT_MAX) return fail(1, "that's too long to save here.");
  const normalised = text.replace(/\r\n/g, '\n');
  const split = splitAtSemicolons(normalised);
  if ('problem' in split) return fail(split.line, `a value ${split.problem}.`);
  const decls: CssDeclaration[] = [];
  for (const piece of split.pieces) {
    if (piece.text.trim() === '') continue;
    const line = firstLineOf(piece);
    const body = piece.text.trim();
    if (body.includes('\n')) return fail(line, 'a declaration has to fit on one line.');
    if (body.includes('/*') || body.includes('*/')) return fail(line, "a comment can't be saved here.");
    for (const char of body) if (REFUSED_CHARACTERS.has(char)) return fail(line, `a value can't contain "${char}".`);
    const colon = body.indexOf(':');
    if (colon === -1) return fail(line, 'each line needs a property, a colon and a value.');
    const prop = propertyKey(body.slice(0, colon).trim());
    const value = body.slice(colon + 1).trim();
    if (!isSafeProperty(prop)) return fail(line, `"${prop.slice(0, 40)}" isn't a property Design Chamber can write.`);
    const check = checkValue(value, baseDir);
    if (!check.ok) return fail(line, `a value ${check.problem}.`);
    decls.push({ prop, value });
    if (decls.length > CSS_DECLARATIONS_MAX) return fail(line, 'there are too many declarations to save here.');
  }
  return { ok: true, decls };
};

/** One declaration of an element's existing `style` attribute, read tolerantly (its value is kept as written). */
export type ExistingDeclaration = { prop: string; key: string; value: string };

/**
 * The declarations of a `style` attribute already in the file (its decoded value), so untouched ones
 * can be written back as they were. Null when the text can't be read with certainty: a comment, a
 * backslash, a brace, a control character other than white space, an unclosed quote or bracket, a
 * piece without a colon, or a property name outside `CSS_PROPERTY_PATTERN` (an old `*zoom` hack).
 * Its values are the agent's, so they are not held to `checkValue`; the writer escapes them.
 */
export const readStyleAttribute = (text: string): ExistingDeclaration[] | null => {
  if (text.includes('/*') || text.includes('*/') || /[\\{}]/.test(text)) return null;
  if (/[\u0000-\u0008\u000b\u000e-\u001f\u007f-\u009f]/.test(text)) return null;
  const split = splitAtSemicolons(text.replace(/[\r\f\t]/g, ' '));
  if ('problem' in split) return null;
  const decls: ExistingDeclaration[] = [];
  for (const piece of split.pieces) {
    const body = piece.text.trim();
    if (body === '') continue;
    const colon = body.indexOf(':');
    if (colon === -1) return null;
    const prop = body.slice(0, colon).trim();
    const key = propertyKey(prop);
    if (!CSS_PROPERTY_PATTERN.test(key)) return null;
    decls.push({ prop, key, value: body.slice(colon + 1).trim() });
  }
  return decls;
};
