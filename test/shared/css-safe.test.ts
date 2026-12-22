// css-safe (documentation/specs/phase-4-library-and-canvas-technical.md §J.2 T1, T3, T4; §Q row
// `css-safe`): the hostile table (every value must be refused, with the problem named), the values
// the Properties panel writes (every one accepted), a property test that nothing accepted can close a
// declaration, a block, a `<style>` element or an attribute, and the strict and tolerant readers.
// Mutation named in §Q: allow `}` inside an unquoted value; the `}` rows and the property test go red.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { checkUrl, checkValue, isSafeProperty, isSafeValue, parseDeclarations, readStyleAttribute, serializeDeclarations } from '../../src/shared/css-safe.ts';
import { CSS_VALUE_MAX } from '../../src/shared/limits.ts';
import { scanHtml, startTagAttributes, decodeAttrValue } from '../../src/shared/source-edit.ts';
import { escapeAttribute } from '../../src/shared/style-edit.ts';

/** Every row must be refused; `problem` is the start of the sentence it must name (T1, T3, T4). */
const HOSTILE: [value: string, problem: string][] = [
  // T1: closing the declaration, the block, the style element or the attribute.
  ['red; } body { display: none', 'can\'t contain "}"'],
  ['red;background:url(x.png)', 'can\'t contain ";"'],
  ['red }', 'can\'t contain "}"'],
  ['{', 'can\'t contain "{"'],
  ['red</style><script>alert(1)</script>', 'can\'t contain "<"'],
  ['</style>', 'can\'t contain "<"'],
  ['red" onmouseover="alert(1)', 'can\'t use "alert()"'],
  ['red" onmouseover=x', "has a quote that isn't closed"],
  ['a > b', 'can\'t contain ">"'],
  ['"unclosed', "has a quote that isn't closed"],
  ["'unclosed", "has a quote that isn't closed"],
  ['calc(1px', "has a bracket that isn't closed"],
  ['calc(1px))', "has a bracket that isn't closed"],
  ['[a', "has a bracket that isn't closed"],
  // Escapes of the refused characters (a backslash is refused outright).
  ['red\\7d body\\7b', 'can\'t contain "\\"'],
  ['\\3c /style\\3e', 'can\'t contain "\\"'],
  ['\\00007d', 'can\'t contain "\\"'],
  ['u\\rl(http://x)', 'can\'t contain "\\"'],
  ['"\\"', 'can\'t contain "\\"'],
  ['\\65 xpression(alert(1))', 'can\'t contain "\\"'],
  // Comments and comment tricks.
  ['red /* } */', 'can\'t contain "}"'],
  ['red /* x */', "can't contain a comment"],
  ['red/**/', "can't contain a comment"],
  ['expr/**/ession(alert(1))', "can't contain a comment"],
  ['red */', "can't contain a comment"],
  ['<!-- red -->', 'can\'t contain "<"'],
  // Control characters, NUL, line breaks, invisible characters.
  ['red\nbody{}', "can't contain line breaks or invisible characters"],
  ['red\r', "can't contain line breaks or invisible characters"],
  ['red\u0000', "can't contain line breaks or invisible characters"],
  ['red\u000c', "can't contain line breaks or invisible characters"],
  ['red\u0085', "can't contain line breaks or invisible characters"],
  ['red ', "can't contain line breaks or invisible characters"],
  ['red‮', "can't contain line breaks or invisible characters"],
  ['red​', "can't contain line breaks or invisible characters"],
  ['﻿red', "can't contain line breaks or invisible characters"],
  ['red\ud800', "can't contain line breaks or invisible characters"],
  ['red\t', "can't contain line breaks or invisible characters"],
  // T3: remote fetches and tracking.
  ['url(https://evil.example/t.png)', "can't load files from the internet"],
  ['url("http://evil.example/t.png")', "can't load files from the internet"],
  ["url('//evil.example/t.png')", "can't load files from the internet"],
  ['URL(HTTPS://evil.example/a.png)', "can't load files from the internet"],
  ['url( https://evil.example/a.png )', "can't load files from the internet"],
  ['linear-gradient(red, blue), url(https://x.example/a.png)', "can't load files from the internet"],
  ['var(--x, url(https://x.example/a.png))', "can't load files from the internet"],
  ['image-set(url(a.png) 1x)', 'can\'t use "image-set()"'],
  ['-webkit-image-set(url(a.png) 1x)', 'can\'t use "-webkit-image-set()"'],
  ['@import url(a.css)', 'can\'t contain "@"'],
  ['url(file:///etc/passwd)', "can't use this kind of address"],
  ['url(blob:abc)', "can't use this kind of address"],
  ['url(/etc/passwd)', "can't point outside the design"],
  ['url(../../outside.png)', "can't point outside the design"],
  ['url(%2e%2e/%2e%2e/x.png)', "can't use this address"],
  ['url(a.png?track=1)', 'can\'t contain "?"'],
  ['url(a.png#frag)', "can't use this address"],
  ['url(data:image/svg+xml;base64,PHN2Zz4=)', 'can only hold a png, jpeg, webp or gif picture as data'],
  ['url(data:text/html,hi)', 'can only hold a png, jpeg, webp or gif picture as data'],
  ['url("a b.png")', "can't use this address"],
  ['url(a.png', "has an address that isn't closed"],
  // T4: script through CSS.
  ['expression(alert(1))', 'can\'t use "expression"'],
  ['EXPRESSION(alert(1))', 'can\'t use "expression"'],
  ['url(javascript:alert(1))', 'can\'t use "javascript"'],
  ['"javascript:alert(1)"', 'can\'t use "javascript"'],
  ['url(vbscript:x)', 'can\'t use "vbscript"'],
  ['-moz-binding', 'can\'t use "-moz-binding"'],
  ['attr(data-x)', 'can\'t use "attr()"'],
  ['element(#x)', 'can\'t use "element()"'],
  ['env(safe-area-inset-top)', 'can\'t use "env()"'],
  ['ｕｒｌ(https://x.example/a.png)', 'can\'t use "ｕｒｌ()"'],
  [`${'f'.repeat(500)}(1)`, `can't use "${'f'.repeat(40)}…()"`],
  // Other characters no value needs.
  ['red !important', 'can\'t contain "!"'],
  ['a=b', 'can\'t contain "="'],
  ['`x`', 'can\'t contain "`"'],
  ['&lt;', 'can\'t contain "&"'],
  ['$x', 'can\'t contain "$"'],
  // Nesting, size, emptiness, padding.
  [`${'calc('.repeat(9)}1px${')'.repeat(9)}`, 'has too many functions inside each other'],
  [`${'('.repeat(9)}1${')'.repeat(9)}`, 'has too many functions inside each other'],
  ['x'.repeat(CSS_VALUE_MAX + 1), 'is too long'],
  ['', 'is empty'],
  ['   ', 'is empty'],
  [' red', "can't start or end with a space"],
];

/** Values the Properties panel and the token pickers write: every one accepted. */
const ACCEPTED: string[] = [
  'red',
  '#1a73e8',
  '#1A73E8CC',
  'rgb(26 115 232)',
  'rgb(0 0 0 / 0.2)',
  'oklch(70% 0.1 250)',
  'color-mix(in srgb, var(--brand-500) 40%, white)',
  'var(--space-4)',
  'var(--brand-500, #1a73e8)',
  'calc(100% - 2rem)',
  'calc((100% - 2rem) / 3)',
  'clamp(1rem, 2vw, 2rem)',
  '16px',
  '-0.02em',
  '1.5',
  '"Inter", system-ui, sans-serif',
  "'Noto Sans JP', sans-serif",
  '"ヒラギノ角ゴ", sans-serif',
  '0 1px 2px rgb(0 0 0 / 0.2), 0 4px 12px rgb(0 0 0 / 0.1)',
  'linear-gradient(135deg, #ff7a18 0%, #af002d 100%)',
  'radial-gradient(circle at 20% 30%, red, transparent 60%)',
  '-1 1',
  '45deg',
  'blur(4px) saturate(1.2)',
  'drop-shadow(0 2px 4px rgb(0 0 0 / 0.3))',
  'repeat(3, minmax(0, 1fr))',
  '[full-start] 1fr [full-end]',
  'cubic-bezier(0.2, 0, 0, 1)',
  'url(../assets/hero.png)',
  'url("../assets/hero.png")',
  'url(data:image/png;base64,iVBORw0KGgo=)',
  'url("data:image/webp;base64,UklGRg==")',
  'center / cover no-repeat url(../assets/a.webp)',
  '16px/1.5 "Inter"',
  'none',
  'inherit',
];

describe('checkValue: the hostile table', () => {
  test(`at least 40 hostile values, each refused with its problem named (${HOSTILE.length} rows)`, () => {
    assert.ok(HOSTILE.length >= 40);
    for (const [value, problem] of HOSTILE) {
      const check = checkValue(value, 'screens');
      assert.equal(check.ok, false, `accepted: ${JSON.stringify(value)}`);
      if (!check.ok) assert.equal(check.problem, problem, JSON.stringify(value));
      assert.equal(isSafeValue(value, 'screens'), false);
    }
  });

  test('the values the panel writes are accepted', () => {
    for (const value of ACCEPTED) assert.deepEqual(checkValue(value, 'screens'), { ok: true }, value);
  });

  test('a url() resolves against the file it goes into: the design top or screens/', () => {
    assert.deepEqual(checkUrl('assets/a.png', ''), { ok: true });
    assert.deepEqual(checkUrl('../assets/a.png', 'screens'), { ok: true });
    assert.equal(checkUrl('../assets/a.png', '').ok, false, 'from index.html, .. leaves the design');
    assert.equal(checkUrl('../../a.png', 'screens').ok, false);
    assert.equal(checkUrl('assets//a.png', '').ok, false);
    assert.equal(checkUrl('assets/', '').ok, false);
    assert.equal(checkUrl('.', '').ok, false);
    assert.equal(checkUrl('./assets/./a.png', '').ok, true);
  });

  test('properties: lower-case names and custom properties; script hooks and odd spellings refused', () => {
    for (const prop of ['color', 'font-size', '--brand-500', '-webkit-line-clamp', 'rotate', 'scale']) assert.equal(isSafeProperty(prop), true, prop);
    for (const prop of ['behavior', '-moz-binding', '-ms-behavior', 'Color', 'color;', 'color:', '*zoom', '_height', '', 'a'.repeat(70), '--x y']) assert.equal(isSafeProperty(prop), false, prop);
  });
});

/** Where the first unquoted character of `chars` sits in `value`, or -1 (quotes respected, nothing else). */
const unquotedIndex = (value: string, chars: string): number => {
  let quote = '';
  for (let i = 0; i < value.length; i += 1) {
    const char = value.charAt(i);
    if (quote !== '') {
      if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (chars.includes(char)) return i;
  }
  return quote === '' ? -1 : value.length;
};

/** A small deterministic generator (the property test must fail the same way every run). */
const random = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
};

const PIECES = ['red', ' ', '"', "'", ';', '}', '{', '<', '>', '\\', '/', '*', '(', ')', 'url(', 'calc(', 'var(--a', ')', ',', '#fff', '1px', ':', '=', '!', '@', 'http://', '../', 'a.png', '\n', 'data:image/png;base64,AA==', 'expression(', '[', ']', '-', '%', 'é'];

describe('property test: nothing accepted can break out', () => {
  test('20,000 random values: every accepted one stays one declaration in a block, in a <style> and in a style attribute', () => {
    const next = random(0x5eed);
    let accepted = 0;
    for (let run = 0; run < 20_000; run += 1) {
      const length = 1 + Math.floor(next() * 8);
      let value = '';
      for (let k = 0; k < length; k += 1) value += PIECES[Math.floor(next() * PIECES.length)] ?? '';
      if (!isSafeValue(value, 'screens')) continue;
      accepted += 1;
      // No brace, angle bracket or backslash anywhere; no `;` outside a string; quotes balanced; no comment.
      assert.equal(/[{}<>\\]/.test(value), false, value);
      assert.equal(unquotedIndex(value, ';'), -1, value);
      assert.equal(value.includes('/*') || value.includes('*/'), false, value);
      // In a <style> element: one rule, and the scan sees exactly the elements written around it.
      const sheet = `<style>p { color: ${value} }</style><p>x</p>`;
      assert.deepEqual(scanHtml(sheet).elements.map((element) => element.tag), ['style', 'p'], value);
      // In a style attribute: one element whose attribute reads back as exactly the declaration.
      const html = `<p style="${escapeAttribute(`color: ${value}`)}">x</p>`;
      const tree = scanHtml(html);
      assert.equal(tree.elements.length, 1, value);
      const attrs = startTagAttributes(html, 0);
      assert.equal(attrs?.length, 1, value);
      const attr = attrs?.[0];
      assert.ok(attr?.value, value);
      assert.equal(decodeAttrValue(html.slice(attr.value[0], attr.value[1])), `color: ${value}`, value);
      assert.deepEqual(readStyleAttribute(`color: ${value}`)?.map((decl) => decl.value), [value], value);
    }
    assert.ok(accepted > 200, `the generator must reach accepted values (${accepted})`);
  });
});

describe('parseDeclarations: what a person types', () => {
  test('declarations over several lines, CRLF too, read in order', () => {
    const parsed = parseDeclarations('color: red;\r\n  font-size: 16px;\n--gap: 8px');
    assert.deepEqual(parsed, { ok: true, decls: [{ prop: 'color', value: 'red' }, { prop: 'font-size', value: '16px' }, { prop: '--gap', value: '8px' }] });
    assert.deepEqual(parseDeclarations('Color: RED'), { ok: true, decls: [{ prop: 'color', value: 'RED' }] });
    assert.deepEqual(parseDeclarations('content: "a;b"'), { ok: true, decls: [{ prop: 'content', value: '"a;b"' }] });
    assert.deepEqual(parseDeclarations(''), { ok: true, decls: [] });
  });

  test('a refusal names the line it is on', () => {
    assert.deepEqual(parseDeclarations('color: red;\nmargin: 0;\npadding: 1px }'), { ok: false, line: 3, sentence: 'Line 3: a value can\'t contain "}".' });
    assert.deepEqual(parseDeclarations('color: red;\n\nbackground: url(https://x.example/a.png)'), { ok: false, line: 3, sentence: "Line 3: a value can't load files from the internet." });
    assert.deepEqual(parseDeclarations('color: red /* x */'), { ok: false, line: 1, sentence: "Line 1: a comment can't be saved here." });
    assert.deepEqual(parseDeclarations('color red'), { ok: false, line: 1, sentence: 'Line 1: each line needs a property, a colon and a value.' });
    assert.deepEqual(parseDeclarations('behavior: url(a.htc)'), { ok: false, line: 1, sentence: 'Line 1: "behavior" isn\'t a property Design Chamber can write.' });
    assert.deepEqual(parseDeclarations('color: red !important'), { ok: false, line: 1, sentence: 'Line 1: a value can\'t contain "!".' });
    assert.deepEqual(parseDeclarations('content: "a\nb"'), { ok: false, line: 1, sentence: "Line 1: a value has a quote that isn't closed." });
    assert.deepEqual(parseDeclarations('color:\nred'), { ok: false, line: 1, sentence: 'Line 1: a declaration has to fit on one line.' });
  });

  test('serializeDeclarations writes the one spelling', () => {
    assert.equal(serializeDeclarations([{ prop: 'color', value: 'red' }, { prop: '--x', value: '1px' }]), 'color: red; --x: 1px');
    assert.equal(serializeDeclarations([]), '');
  });
});

describe('readStyleAttribute: the style already in the file', () => {
  test('reads what an agent writes, keeping each value as written', () => {
    assert.deepEqual(readStyleAttribute('color:red;FONT-SIZE: 12px ;  --Gap:4px;'), [
      { prop: 'color', key: 'color', value: 'red' },
      { prop: 'FONT-SIZE', key: 'font-size', value: '12px' },
      { prop: '--Gap', key: '--Gap', value: '4px' },
    ]);
    assert.deepEqual(readStyleAttribute('background: url("a;b.png") !important'), [{ prop: 'background', key: 'background', value: 'url("a;b.png") !important' }]);
    assert.deepEqual(readStyleAttribute(''), []);
    assert.deepEqual(readStyleAttribute('color: red;\n  margin: 0'), [
      { prop: 'color', key: 'color', value: 'red' },
      { prop: 'margin', key: 'margin', value: '0' },
    ]);
  });

  test('refuses what it cannot read with certainty', () => {
    for (const text of ['color: red /* x */', 'color: \\72 ed', 'color: red; }', '{', 'color: "red', 'color: calc(1px', 'nonsense', '*zoom: 1', 'color: red\u0000']) {
      assert.equal(readStyleAttribute(text), null, text);
    }
  });
});
