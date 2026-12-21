// The formula parser (documentation/specs/phase-4-data-technical.md AD-D6): recursive descent with one function per
// precedence level, into a plain tree. Nothing is ever turned into code.
//
// One grammar serves formulas, measures and conditions: comparisons, `in`, `is blank`, `and`, `or` and `not` sit
// above the arithmetic, so a bracket can hold either and the binder (bind.ts) says when a yes/no test is used as a
// number or the other way round.
//
// Caps, all checked before the next node is made: at most `DATA_FORMULA_NODES_MAX` nodes, a tree at most
// `DATA_FORMULA_DEPTH_MAX` deep, and brackets, calls, minus signs and `not` nested at most as deep, checked before the
// parser goes one level further down (so its own stack stays short). A flat chain at one level (`a + b - c ...`,
// `a * b ...`, `p and q ...`, `p or q ...`) counts as one level however long it is: the parser walks it in a loop, and
// the node cap is what bounds it. The text's length is checked by the tokenizer before anything else.

import { DATA_FORMULA_DEPTH_MAX, DATA_FORMULA_NODES_MAX } from '../../limits.ts';
import { stripInvisible } from '../../display-text.ts';
import { FormulaError, tokenize, type Operator, type Token } from './lex.ts';

export type FnName =
  | 'sum'
  | 'count'
  | 'countDistinct'
  | 'avg'
  | 'median'
  | 'min'
  | 'max'
  | 'share'
  | 'pctChange'
  | 'ratio'
  | 'runningTotal'
  | 'rank'
  | 'abs'
  | 'round'
  | 'first'
  | 'last';

/** The functions a formula may call, by lower-case name. A `Map`, so a name like `constructor` is simply not in it. */
export const FUNCTIONS: ReadonlyMap<string, FnName> = new Map<string, FnName>([
  ['sum', 'sum'],
  ['count', 'count'],
  ['countdistinct', 'countDistinct'],
  ['avg', 'avg'],
  ['median', 'median'],
  ['min', 'min'],
  ['max', 'max'],
  ['share', 'share'],
  ['pctchange', 'pctChange'],
  ['ratio', 'ratio'],
  ['runningtotal', 'runningTotal'],
  ['rank', 'rank'],
  ['abs', 'abs'],
  ['round', 'round'],
  ['first', 'first'],
  ['last', 'last'],
]);

/** Arguments one call may take. */
export const FORMULA_ARGS_MAX = 4;

export type CmpOp = '=' | '!=' | '<' | '<=' | '>' | '>=';
export type ArithOp = '+' | '-' | '*' | '/';
export type Literal = { t: 'num'; v: number; text: string; at: number } | { t: 'str'; v: string; at: number };

export type Ast =
  | Literal
  /** `qual.name` (dataset.column) or a bare name. */
  | { t: 'ref'; name: string; qual: string | null; at: number }
  | { t: 'neg'; e: Ast; at: number }
  | { t: 'bin'; op: ArithOp; l: Ast; r: Ast; at: number }
  | { t: 'call'; fn: FnName; args: { e: Ast; where: Ast | null }[]; at: number }
  | { t: 'cmp'; op: CmpOp; l: Ast; r: Ast; at: number }
  | { t: 'in'; e: Ast; list: Literal[]; at: number }
  | { t: 'blank'; e: Ast; not: boolean; at: number }
  | { t: 'and' | 'or'; l: Ast; r: Ast; at: number }
  | { t: 'not'; e: Ast; at: number };

/** A name as an error message may quote it: invisible characters removed, at most 40 characters. */
export const shownName = (name: string): string => {
  const clean = stripInvisible(name).replace(/[\u0000-\u001f\u007f-\u009f]/g, '');
  return clean.length > 40 ? `${clean.slice(0, 39)}...` : clean;
};

const describe = (token: Token): string => {
  switch (token.k) {
    case 'end':
      return 'the end of the formula';
    case 'num':
      return `the number ${token.text}`;
    case 'str':
      return 'a text in quotes';
    case 'name':
      return `"${shownName(token.v)}"`;
    case 'kw':
      return `"${token.v}"`;
    default:
      return `"${token.v}"`;
  }
};

const CMP_OPS: ReadonlySet<Operator> = new Set<Operator>(['=', '!=', '<', '<=', '>', '>=']);

type P = { n: Ast; d: number };

class Parser {
  private readonly tokens: Token[];
  private pos = 0;
  private nodes = 0;
  private nest = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private peek(): Token {
    // The token list always ends with `end`, and `pos` never passes it.
    return this.tokens[this.pos] ?? (this.tokens[this.tokens.length - 1] as Token);
  }

  private take(): Token {
    const token = this.peek();
    if (token.k !== 'end') this.pos += 1;
    return token;
  }

  private isOp(value: Operator): boolean {
    const token = this.peek();
    return token.k === 'op' && token.v === value;
  }

  private isKw(value: string): boolean {
    const token = this.peek();
    return token.k === 'kw' && token.v === value;
  }

  private expectOp(value: Operator, what: string): void {
    const token = this.peek();
    if (token.k !== 'op' || token.v !== value) throw new FormulaError(`Expected ${what} but found ${describe(token)}`, token.at);
    this.take();
  }

  /** Counts one node and checks the tree's depth, before the node is made. */
  private make<T extends Ast>(at: number, children: readonly P[], build: () => T): P {
    this.nodes += 1;
    if (this.nodes > DATA_FORMULA_NODES_MAX) throw new FormulaError(`This formula is too long: at most ${DATA_FORMULA_NODES_MAX} parts`, at);
    let d = 0;
    for (const child of children) if (child.d > d) d = child.d;
    d += 1;
    if (d > DATA_FORMULA_DEPTH_MAX) throw new FormulaError(`This formula is nested too deeply: at most ${DATA_FORMULA_DEPTH_MAX} levels`, at);
    return { n: build(), d };
  }

  /**
   * The next link of a flat chain at one level: the chain adds one level, not one per link, so it is as deep as its
   * deepest term plus one. `left` is the chain so far (one level over its terms) or, at the first link, its first term.
   */
  private link(at: number, first: P, left: P, right: P, build: () => Ast): P {
    return this.make(at, [{ n: left.n, d: left === first ? first.d : left.d - 1 }, right], build);
  }

  /** One level further down (a bracket, a call, a minus sign, `not`), checked before the parser goes there. */
  private enter(at: number): void {
    this.nest += 1;
    if (this.nest > DATA_FORMULA_DEPTH_MAX) throw new FormulaError(`This formula is nested too deeply: at most ${DATA_FORMULA_DEPTH_MAX} levels`, at);
  }

  private leave(): void {
    this.nest -= 1;
  }

  parseAll(): Ast {
    const result = this.or();
    const token = this.peek();
    if (token.k !== 'end') {
      if (token.k === 'op' && token.v === ')') throw new FormulaError('This closing bracket has no opening one', token.at);
      throw new FormulaError(`Design Chamber didn't expect ${describe(token)} here`, token.at);
    }
    return result.n;
  }

  private or(): P {
    const first = this.and();
    let left = first;
    while (this.isKw('or')) {
      const at = this.take().at;
      const right = this.and();
      const l = left;
      left = this.link(at, first, l, right, () => ({ t: 'or', l: l.n, r: right.n, at }));
    }
    return left;
  }

  private and(): P {
    const first = this.not();
    let left = first;
    while (this.isKw('and')) {
      const at = this.take().at;
      const right = this.not();
      const l = left;
      left = this.link(at, first, l, right, () => ({ t: 'and', l: l.n, r: right.n, at }));
    }
    return left;
  }

  private not(): P {
    if (this.isKw('not')) {
      const at = this.take().at;
      this.enter(at);
      const inner = this.not();
      this.leave();
      return this.make(at, [inner], () => ({ t: 'not', e: inner.n, at }));
    }
    return this.compare();
  }

  private compare(): P {
    const left = this.add();
    const token = this.peek();
    let out: P = left;
    if (token.k === 'op' && CMP_OPS.has(token.v)) {
      this.take();
      const right = this.add();
      const op = token.v as CmpOp; // one of CMP_OPS, checked above
      out = this.make(token.at, [left, right], () => ({ t: 'cmp', op, l: left.n, r: right.n, at: token.at }));
    } else if (token.k === 'kw' && token.v === 'in') {
      this.take();
      this.expectOp('(', 'an opening bracket after "in"');
      const list: Literal[] = [];
      const parts: P[] = [left];
      for (;;) {
        const literal = this.literal();
        list.push(literal.n as Literal);
        parts.push(literal);
        if (this.isOp(',')) {
          this.take();
          continue;
        }
        break;
      }
      this.expectOp(')', 'a comma or a closing bracket in the "in" list');
      out = this.make(token.at, parts, () => ({ t: 'in', e: left.n, list, at: token.at }));
    } else if (token.k === 'kw' && token.v === 'is') {
      this.take();
      let negated = false;
      if (this.isKw('not')) {
        this.take();
        negated = true;
      }
      const blank = this.peek();
      if (blank.k !== 'kw' || blank.v !== 'blank') throw new FormulaError(`Expected "blank" after "is" but found ${describe(blank)}`, blank.at);
      this.take();
      out = this.make(token.at, [left], () => ({ t: 'blank', e: left.n, not: negated, at: token.at }));
    }
    const after = this.peek();
    if (out !== left && after.k === 'op' && CMP_OPS.has(after.v)) {
      throw new FormulaError('Compare two values at a time; join tests with "and"', after.at);
    }
    return out;
  }

  /** A number (with an optional minus sign) or a text in quotes, for an `in` list. */
  private literal(): P {
    const token = this.peek();
    if (token.k === 'op' && token.v === '-') {
      this.take();
      const number = this.peek();
      if (number.k !== 'num') throw new FormulaError(`Expected a number after the minus sign but found ${describe(number)}`, number.at);
      this.take();
      return this.make(token.at, [], () => ({ t: 'num', v: -number.v, text: `-${number.text}`, at: token.at }));
    }
    if (token.k === 'num') {
      this.take();
      return this.make(token.at, [], () => ({ t: 'num', v: token.v, text: token.text, at: token.at }));
    }
    if (token.k === 'str') {
      this.take();
      return this.make(token.at, [], () => ({ t: 'str', v: token.v, at: token.at }));
    }
    throw new FormulaError(`An "in" list holds only numbers and text in quotes, not ${describe(token)}`, token.at);
  }

  private add(): P {
    const first = this.mul();
    let left = first;
    for (;;) {
      const token = this.peek();
      if (token.k !== 'op' || (token.v !== '+' && token.v !== '-')) return left;
      this.take();
      const right = this.mul();
      const l = left;
      const op = token.v;
      left = this.link(token.at, first, l, right, () => ({ t: 'bin', op, l: l.n, r: right.n, at: token.at }));
    }
  }

  private mul(): P {
    const first = this.unary();
    let left = first;
    for (;;) {
      const token = this.peek();
      if (token.k !== 'op' || (token.v !== '*' && token.v !== '/')) return left;
      this.take();
      const right = this.unary();
      const l = left;
      const op = token.v;
      left = this.link(token.at, first, l, right, () => ({ t: 'bin', op, l: l.n, r: right.n, at: token.at }));
    }
  }

  private unary(): P {
    if (this.isOp('-')) {
      const at = this.take().at;
      this.enter(at);
      const inner = this.unary();
      this.leave();
      return this.make(at, [inner], () => ({ t: 'neg', e: inner.n, at }));
    }
    return this.primary();
  }

  private primary(): P {
    const token = this.take();
    switch (token.k) {
      case 'num':
        return this.make(token.at, [], () => ({ t: 'num', v: token.v, text: token.text, at: token.at }));
      case 'str':
        return this.make(token.at, [], () => ({ t: 'str', v: token.v, at: token.at }));
      case 'op':
        if (token.v === '(') {
          this.enter(token.at);
          const inner = this.or();
          this.expectOp(')', 'a closing bracket');
          this.leave();
          return inner;
        }
        if (token.v === ')') throw new FormulaError('This closing bracket has no opening one', token.at);
        throw new FormulaError(`Expected a number, a name or a bracket but found ${describe(token)}`, token.at);
      case 'name':
        if (this.isOp('(')) return this.call(token);
        if (this.isOp('.')) {
          this.take();
          const column = this.take();
          if (column.k !== 'name') throw new FormulaError(`Expected a column name after "${shownName(token.v)}." but found ${describe(column)}`, column.at);
          if (this.isOp('(')) throw new FormulaError(`"${shownName(column.v)}" can't be called like a function`, this.peek().at);
          return this.make(token.at, [], () => ({ t: 'ref', name: column.v, qual: token.v, at: token.at }));
        }
        return this.make(token.at, [], () => ({ t: 'ref', name: token.v, qual: null, at: token.at }));
      case 'kw':
        throw new FormulaError(`"${token.v}" can't start a value; a column called ${token.v} goes in backticks`, token.at);
      default:
        throw new FormulaError('The formula ends too early', token.at);
    }
  }

  private call(name: Token & { k: 'name' }): P {
    const fn = name.quoted ? undefined : FUNCTIONS.get(name.v.toLowerCase());
    if (fn === undefined) throw new FormulaError(`Design Chamber doesn't know a function called "${shownName(name.v)}"`, name.at);
    this.expectOp('(', 'an opening bracket');
    this.enter(name.at);
    const args: { e: Ast; where: Ast | null }[] = [];
    const parts: P[] = [];
    if (!this.isOp(')')) {
      for (;;) {
        if (args.length >= FORMULA_ARGS_MAX) throw new FormulaError(`${fn} takes at most ${FORMULA_ARGS_MAX} values`, this.peek().at);
        const arg = this.or();
        parts.push(arg);
        let where: Ast | null = null;
        if (this.isKw('where')) {
          this.take();
          const cond = this.or();
          parts.push(cond);
          where = cond.n;
        }
        args.push({ e: arg.n, where });
        if (this.isOp(',')) {
          this.take();
          continue;
        }
        break;
      }
    }
    this.expectOp(')', `a comma or a closing bracket after the values of ${fn}`);
    this.leave();
    return this.make(name.at, parts, () => ({ t: 'call', fn, args, at: name.at }));
  }
}

/** The tree of a formula or condition. Throws `FormulaError` with a plain sentence and a position. */
export const parseFormula = (text: string): Ast => {
  const tokens = tokenize(text);
  if (tokens.length === 1) throw new FormulaError('This formula is empty', 0);
  return new Parser(tokens).parseAll();
};

export type ParseResult = { ok: true; ast: Ast } | { ok: false; error: FormulaError };

/** `parseFormula` that answers instead of throwing. */
export const tryParseFormula = (text: string): ParseResult => {
  try {
    return { ok: true, ast: parseFormula(text) };
  } catch (error) {
    if (error instanceof FormulaError) return { ok: false, error };
    return { ok: false, error: new FormulaError("This formula can't be read", 0) };
  }
};
