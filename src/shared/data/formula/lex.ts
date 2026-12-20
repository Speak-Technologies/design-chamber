// The formula tokenizer (documentation/specs/phase-4-data-technical.md AD-D6). Pure and hand-written: one pass over
// the characters, no regular expression built from the formula, nothing turned into code. The text's length is
// checked before the first character is read, so a long formula costs nothing.
//
// Tokens: numbers (`12`, `3.5`), text in double quotes (no escapes, no line break, at most 200 characters), names
// (`[A-Za-z_][A-Za-z0-9_]*`, or anything but a backtick or a line break inside backticks, at most 120 characters),
// the operators `+ - * / ( ) , . = != < <= > >=` and the words `where and or not in is blank` (any case; a column
// with one of those names goes in backticks). Anything else is a plain error with its position.

import { DATA_FORMULA_MAX } from '../../limits.ts';

export const FORMULA_STRING_MAX = 200;
export const FORMULA_NAME_MAX = 120;
/** A number literal has at most this many characters (digits and one dot). */
export const FORMULA_NUMBER_CHARS_MAX = 24;

export type Keyword = 'where' | 'and' | 'or' | 'not' | 'in' | 'is' | 'blank';
export type Operator = '+' | '-' | '*' | '/' | '(' | ')' | ',' | '.' | '=' | '!=' | '<' | '<=' | '>' | '>=';

/** `at` is the token's first character, counted from 1. */
export type Token =
  | { k: 'num'; v: number; text: string; at: number }
  | { k: 'str'; v: string; at: number }
  | { k: 'name'; v: string; quoted: boolean; at: number }
  | { k: 'op'; v: Operator; at: number }
  | { k: 'kw'; v: Keyword; at: number }
  | { k: 'end'; at: number };

/** A formula that can't be read or worked out: one plain sentence and the character it points at (from 1). */
export class FormulaError extends Error {
  readonly at: number;
  readonly reason: string;
  /** `hint` is a second sentence, after the position ("A name with a space goes in backticks."). */
  constructor(reason: string, at: number, hint?: string) {
    const base = reason.endsWith('.') ? reason.slice(0, -1) : reason;
    const after = hint === undefined ? '' : ` ${hint}`;
    super(at > 0 ? `${base} (character ${at}).${after}` : `${base}.${after}`);
    this.reason = `${base}.`;
    this.at = at;
  }
}

const KEYWORDS: ReadonlyMap<string, Keyword> = new Map([
  ['where', 'where'],
  ['and', 'and'],
  ['or', 'or'],
  ['not', 'not'],
  ['in', 'in'],
  ['is', 'is'],
  ['blank', 'blank'],
]);

const isDigit = (c: number): boolean => c >= 48 && c <= 57;
const isNameStart = (c: number): boolean => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
const isNamePart = (c: number): boolean => isNameStart(c) || isDigit(c);
const isSpace = (c: number): boolean => c === 32 || c === 9 || c === 10 || c === 13;

/** A character as an error message may quote it: printable ASCII as itself, anything else by its code point. */
export const shownChar = (text: string, index: number): string => {
  const code = text.codePointAt(index) ?? 0;
  if (code >= 33 && code <= 126 && code !== 34 && code !== 96) return `"${String.fromCharCode(code)}"`;
  return `U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
};

/** Tokens of a formula, ending with `end`. Throws `FormulaError` on anything it can't read. */
export const tokenize = (text: string): Token[] => {
  if (typeof text !== 'string') throw new FormulaError('This formula is empty.', 0);
  if (text.length > DATA_FORMULA_MAX) throw new FormulaError(`This formula is longer than ${DATA_FORMULA_MAX} characters.`, 0);
  const out: Token[] = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text.charCodeAt(i);
    const at = i + 1;
    if (isSpace(c)) {
      i += 1;
      continue;
    }
    if (isDigit(c)) {
      let j = i;
      while (j < n && isDigit(text.charCodeAt(j))) j += 1;
      if (j < n && text.charCodeAt(j) === 46 && j + 1 < n && isDigit(text.charCodeAt(j + 1))) {
        j += 1;
        while (j < n && isDigit(text.charCodeAt(j))) j += 1;
      }
      if (j < n && isNameStart(text.charCodeAt(j))) throw new FormulaError(`A number runs into a name: put a space or an operator between them`, at);
      const literal = text.slice(i, j);
      if (literal.length > FORMULA_NUMBER_CHARS_MAX) throw new FormulaError(`This number is too long to read`, at);
      const value = Number(literal);
      if (!Number.isFinite(value)) throw new FormulaError(`This number is too large`, at);
      out.push({ k: 'num', v: value, text: literal, at });
      i = j;
      continue;
    }
    if (isNameStart(c)) {
      let j = i;
      while (j < n && isNamePart(text.charCodeAt(j))) j += 1;
      const name = text.slice(i, j);
      if (name.length > FORMULA_NAME_MAX) throw new FormulaError(`This name is longer than ${FORMULA_NAME_MAX} characters`, at);
      const keyword = KEYWORDS.get(name.toLowerCase());
      out.push(keyword === undefined ? { k: 'name', v: name, quoted: false, at } : { k: 'kw', v: keyword, at });
      i = j;
      continue;
    }
    if (c === 96) {
      // `name with spaces`
      let j = i + 1;
      while (j < n && text.charCodeAt(j) !== 96 && text.charCodeAt(j) !== 10 && text.charCodeAt(j) !== 13) j += 1;
      if (j >= n || text.charCodeAt(j) !== 96) throw new FormulaError('A name in backticks isn\'t closed', at);
      const name = text.slice(i + 1, j);
      if (name.length === 0) throw new FormulaError('A name in backticks is empty', at);
      if (name.length > FORMULA_NAME_MAX) throw new FormulaError(`This name is longer than ${FORMULA_NAME_MAX} characters`, at);
      out.push({ k: 'name', v: name, quoted: true, at });
      i = j + 1;
      continue;
    }
    if (c === 34) {
      let j = i + 1;
      while (j < n && text.charCodeAt(j) !== 34 && text.charCodeAt(j) !== 10 && text.charCodeAt(j) !== 13) j += 1;
      if (j >= n || text.charCodeAt(j) !== 34) throw new FormulaError('A text in quotes isn\'t closed', at);
      const value = text.slice(i + 1, j);
      if (value.length > FORMULA_STRING_MAX) throw new FormulaError(`A text in quotes is longer than ${FORMULA_STRING_MAX} characters`, at);
      out.push({ k: 'str', v: value, at });
      i = j + 1;
      continue;
    }
    const next = i + 1 < n ? text.charCodeAt(i + 1) : -1;
    let op: Operator | null = null;
    let width = 1;
    switch (c) {
      case 43:
        op = '+';
        break;
      case 45:
        op = '-';
        break;
      case 42:
        op = '*';
        break;
      case 47:
        op = '/';
        break;
      case 40:
        op = '(';
        break;
      case 41:
        op = ')';
        break;
      case 44:
        op = ',';
        break;
      case 46:
        op = '.';
        break;
      case 61:
        op = '=';
        break;
      case 33:
        if (next === 61) {
          op = '!=';
          width = 2;
        }
        break;
      case 60:
        op = next === 61 ? '<=' : '<';
        width = next === 61 ? 2 : 1;
        break;
      case 62:
        op = next === 61 ? '>=' : '>';
        width = next === 61 ? 2 : 1;
        break;
      default:
        break;
    }
    if (op === null) throw new FormulaError(`Design Chamber can't read ${shownChar(text, i)} in a formula`, at);
    out.push({ k: 'op', v: op, at });
    i += width;
  }
  out.push({ k: 'end', at: n + 1 });
  return out;
};
