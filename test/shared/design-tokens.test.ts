// A design's own tokens.css read for the Properties panel's token pickers (Phase 4 WP-C5a,
// `designTokensOf` in src/shared/system-copy.ts): only `:root` and `html` scope, the browser's winner per
// name, every value through the hand-styling value check, at most 200, and hostile files never crash,
// never pass an unsafe value and never echo anything but a checked name and value.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { checkValue } from '../../src/shared/css-safe.ts';
import { DESIGN_TOKEN_NAME, DESIGN_TOKENS_FILE_MAX, DESIGN_TOKENS_MAX, designTokensOf } from '../../src/shared/system-copy.ts';

const names = (css: string | null): string[] => designTokensOf(css).map((token) => token.name);

/** Every token is a safe name and a value the hand-styling check accepts, at most 200 characters. */
const allSafe = (css: string): void => {
  const tokens = designTokensOf(css);
  assert.ok(tokens.length <= DESIGN_TOKENS_MAX);
  for (const token of tokens) {
    assert.match(token.name, DESIGN_TOKEN_NAME);
    assert.ok(token.value.length <= 200, token.name);
    assert.equal(checkValue(token.value).ok, true, `${token.name}: ${token.value}`);
    assert.deepEqual(Object.keys(token), ['name', 'value']);
  }
};

describe('designTokensOf: what counts', () => {
  test(':root and html scope only; the last value wins where the name was first set', () => {
    const css = [
      ':root { --brand: #1a73e8; --gap: 8px; }',
      'html { --radius: 6px; }',
      ':root { --brand: tomato; }',
      '@media (prefers-color-scheme: dark) { :root { --brand: black; --dark-only: 1px; } }',
      '@supports (display: grid) { html { --grid: 1px; } }',
      '.theme-ocean { --ocean: blue; }',
      ':root.dark { --dark: 1px; }',
      'body { --body: 1px; }',
      ':root, html { --listed: 1px; }',
    ].join('\n');
    assert.deepEqual(designTokensOf(css), [
      { name: '--brand', value: 'tomato' },
      { name: '--gap', value: '8px' },
      { name: '--radius', value: '6px' },
    ]);
  });

  test('!important holds against a later plain value, as in the browser; values are trimmed, !important left off', () => {
    assert.deepEqual(designTokensOf(':root { --a: red !important; --a: blue; --b:   2px  ; }'), [{ name: '--a', value: 'red' }, { name: '--b', value: '2px' }]);
  });

  test('no file, an empty file, a file over the cap: none', () => {
    assert.deepEqual(designTokensOf(null), []);
    assert.deepEqual(designTokensOf(''), []);
    assert.deepEqual(designTokensOf(`:root { --a: 1px; }${' '.repeat(DESIGN_TOKENS_FILE_MAX)}`), []);
  });

  test('a BOM, CRLF line ends and comments between declarations are read', () => {
    assert.deepEqual(names('﻿:root {\r\n  /* brand */\r\n  --brand: #123;\r\n  --space-2: 0.5rem; /* small */\r\n}\r\n'), ['--brand', '--space-2']);
  });
});

describe('designTokensOf: hostile files', () => {
  test('a value that could escape, load or run is left out whole, the rest kept', () => {
    const css = [
      ':root {',
      '  --ok: #fff;',
      '  --smuggle: red; } body { background: url(https://evil.example/x.png) } :root { --after: 1px;',
      '  --remote: url(http://evil.example/a.png);',
      '  --remote2: url("//evil.example/a.png");',
      '  --script: expression(alert(1));',
      '  --js: url(javascript:alert(1));',
      '  --escape: \\7d red;',
      '  --tag: </style><script>alert(1)</script>;',
      '  --brace: { color: red };',
      '  --comment: red /* note */ blue;',
      '  --long: ' + 'a'.repeat(201) + ';',
      '  --control: red\u0007;',
      '  --bidi: red‮;',
      '  --open: "unterminated',
      '}',
    ].join('\n');
    allSafe(css);
    const got = names(css);
    assert.ok(got.includes('--ok'));
    for (const bad of ['--remote', '--remote2', '--script', '--js', '--escape', '--tag', '--brace', '--comment', '--long', '--control', '--bidi', '--open']) assert.equal(got.includes(bad), false, bad);
    assert.equal(JSON.stringify(designTokensOf(css)).includes('evil.example'), false);
  });

  test('@import, @font-face and other at-rules never add a token', () => {
    const css = '@import url("https://evil.example/t.css");\n@import "other.css";\n@font-face { --f: 1px; font-family: X; src: url(x.woff2); }\n@layer base { :root { --layered: 1px; } }\n:root { --a: 1px; }';
    assert.deepEqual(names(css), ['--a']);
  });

  test('names: the safe pattern only; prototype names are plain entries, never object keys', () => {
    const css = ':root { --__proto__: red; --constructor: 1px; --toString: 2px; --ok-1_x: 3px; --é: 1px; --' + 'n'.repeat(65) + ': 1px; color: red; --: 1px; --a\\:b: 1px; }';
    const tokens = designTokensOf(css);
    assert.deepEqual(tokens.map((token) => token.name), ['--__proto__', '--constructor', '--toString', '--ok-1_x']);
    assert.equal(Object.getPrototypeOf(tokens[0]), Object.prototype);
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
  });

  test('1,000 variables and duplicates: at most 200 distinct names, the first 200 in order, a later duplicate still updates', () => {
    const many = Array.from({ length: 1000 }, (_, at) => `--v${at}: ${at}px;`).join(' ');
    const css = `:root { ${many} --v3: 99px; }`;
    const tokens = designTokensOf(css);
    assert.equal(tokens.length, DESIGN_TOKENS_MAX);
    assert.equal(tokens[0]?.name, '--v0');
    assert.equal(tokens.at(-1)?.name, `--v${DESIGN_TOKENS_MAX - 1}`);
    assert.deepEqual(tokens[3], { name: '--v3', value: '99px' });
  });

  test('a later unsafe value of a name removes it (the browser would use that one)', () => {
    assert.deepEqual(names(':root { --a: red; --b: 1px; } :root { --a: url(http://x.example/a.png); }'), ['--b']);
  });

  test('unterminated rules, stray braces and garbage never throw', () => {
    for (const css of [':root { --a: red', ':root { --a: red; ', '} } :root { --a: 1px; }', '{{{{', ':root { --a: (1px; }', `:root { --a: "x\n; }`, '/* never closed :root { --a: 1px; }', '@media { :root { --x: 1 } }', '\u0000:root{--a:1px}', 'x'.repeat(10_000)]) {
      assert.doesNotThrow(() => designTokensOf(css), css.slice(0, 40));
      allSafe(css);
    }
    assert.deepEqual(names('} } :root { --a: 1px; }'), ['--a']);
    assert.deepEqual(names('@media { :root { --x: 1 } }'), []);
  });
});
