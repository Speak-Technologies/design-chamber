// "Use this token", the pure half (documentation/specs/borrowed-features.md, item 5b). A risk surface: this plans a write
// to the user's screen, so every "never" of the spec has its own test here, byte for byte.
// Mutation proved: drop the `--` check in `colourPlacesOf` and "a custom property definition" goes red.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, test } from 'node:test';

import { FIND_MATCHES_MAX } from '../../src/shared/find-text.ts';
import { colourKey, planTokenUse, setsToken, tokenFixer, usedColours, type LoadedTokens } from '../../src/shared/token-use.ts';

const HEX = '#1f6feb';
const TOKEN = '--brand-500';
const page = (css: string, body = '<p>Hi</p>'): string => `<!doctype html><html><head><style>${css}</style></head><body>${body}</body></html>`;
const planned = (source: string, locks: string[] = [], colour = HEX) => {
  const plan = planTokenUse(source, colour, TOKEN, locks);
  assert.ok(typeof plan === 'object', `refused: ${String(plan)}`);
  return plan;
};
/** The colour here is never replaced: next to one that is, only that one changes. */
const never = (name: string, css: string, body?: string): void => {
  test(`never: ${name}`, () => {
    assert.equal(planTokenUse(page(css, body), HEX, TOKEN, []), 'none');
    const both = planned(page(`.ok { color: ${HEX}; } ${css}`, body));
    assert.equal(both.count, 1);
    assert.equal(both.text, page(`.ok { color: var(${TOKEN}); } ${css}`, body));
  });
};

describe('planTokenUse: what it changes', () => {
  test('declarations in style blocks and style attributes, in shorthands and functions, any hex case', () => {
    const css = (c: string, d: string): string => `a { color: ${c}; border: 1px solid ${d} !important }\n@media (min-width: 40em) { .b { background: linear-gradient(90deg, ${c} 0%, rgba(0,0,0,.2)), url(x.png); } }`;
    const body = (c: string): string => `<p style="color:${c}">a</p><i style='fill: ${c}'>b</i><b style=color:${c}>c</b><svg><path style="stroke:${c}"/></svg>`;
    const plan = planned(page(css(HEX, '#1F6FEB'), body(HEX)));
    const v = `var(${TOKEN})`;
    assert.equal(plan.text, page(css(v, v), body(v)));
    assert.equal(plan.count, 7);
    assert.equal(plan.locked, 0);
    assert.equal(plan.splices.length, 7);
  });

  test('rgb() is compared by its numbers, never with the spaces dropped', () => {
    assert.equal(planned(page('a { color: rgb( 1 , 11 , 1 ); }'), [], 'rgb(1,11,1)').text, page(`a { color: var(${TOKEN}); }`));
    assert.equal(planTokenUse(page('a { color: rgb(11 1 1); }'), 'rgb(1 11 1)', TOKEN, []), 'none');
    assert.notEqual(colourKey('rgb(1 11 1)'), colourKey('rgb(11 1 1)'));
  });

  test('CRLF, a BOM and every other byte stay', () => {
    const source = `\uFEFF${page(`a {\r\n\tcolor : ${HEX} ;\r\n}\r\n/* é 漢 */`)}\r\n`;
    assert.equal(planned(source).text, source.replace(HEX, () => `var(${TOKEN})`));
  });

  test('a longer hash or name that starts the same is another value', () => {
    assert.equal(planTokenUse(page(`a { color: ${HEX}ff; background: ${HEX}-x; } b { x: a${HEX}é; }`), HEX, TOKEN, []), 'none');
  });
});

describe('planTokenUse: what it never changes', () => {
  never('a selector', '#1f6feb { margin: 0; } a[href="#1f6feb"] { margin: 0; }');
  never('a comment', '/* #1f6feb */ b { margin: 0; /* color: #1f6feb; */ padding: 0 /* #1f6feb */; }');
  never('a string', 'b::after { content: "#1f6feb"; quotes: \'#1f6feb\' "x"; }');
  never('url()', 'b { background: url(#1f6feb); mask: url("#1f6feb"); }');
  never('a custom property definition', ':root { --mine: #1f6feb; } b { --other : 1px solid #1f6feb; }');
  never('a var() fallback', 'b { color: var(--x, #1f6feb); border-color: var(--x, var(--y, #1f6feb)); }');
  never('an at-rule prelude', '@supports (color: #1f6feb) { b { margin: 0; } } @container style(--x: #1f6feb) { b { margin: 0; } }');
  never('an at-rule descriptor', '@property --c { syntax: "<color>"; inherits: true; initial-value: #1f6feb; } @font-face { font-family: x; src: local(x); color: #1f6feb; }');
  never('keyframes', '@keyframes k { from { color: #1f6feb; } }');
  never('a nested rule', '.card { color: #1f6feb; &:hover { color: #1f6feb; } }');
  never('a declaration written with an escape', 'b { color: #1f6feb\\9; }');
  never('a declaration the browser drops: a missing semicolon, an old vendor value', 'b { color: #1f6feb margin: 0; } i { filter: progid:X(a=#1f6feb); } u { background: -moz-linear-gradient(#1f6feb, red); }');
  never('a hash written straight after a word, which var( would join', 'b { border: 1px solid#1f6feb; outline: 2px#1f6feb; }', '<p style="border: 1px solid#1f6feb">a</p><p style="outline:solid 2px#1f6feb">b</p>');
  never('a property declared earlier in the same rule or attribute', 'b { background: red; background: #1f6feb 5; } i { Color: red; margin: 0; color/* x */: #1f6feb; }', '<p style="color:red;color:#1f6feb">a</p>');

  test('a hash after a comma, a bracket, a colon or a comment, and the first of two declarations, still change', () => {
    const css = (c: string): string => `a { background: linear-gradient(red 5%,${c},${c}); color:${c}; border: 1px solid/**/${c}; } b { color: ${c}; color: red; } i { color: ${c}; }`;
    const plan = planned(page(css(HEX), `<p style="color:${HEX}">x</p>`));
    assert.equal(plan.text, page(css(`var(${TOKEN})`), `<p style="color:var(${TOKEN})">x</p>`));
  });

  for (const [first, second] of [['background', 'background-color'], ['background-color', 'background'], ['background-image', 'background'], ['border', 'border-color'], ['border-color', 'border'], ['border-top', 'border-color'], ['border-top-color', 'border-top'], ['border', 'border-left'], ['border-block', 'border-top'], ['outline', 'outline-color'], ['text-decoration-color', 'text-decoration']]) {
    never(`${second} after ${first}`, `b { ${first}: red; ${second}: #1f6feb; }`);
  }

  test('a property that only shares a name with an earlier one still changes', () => {
    for (const [first, second] of [['border-radius', 'border'], ['border', 'border-radius'], ['border-collapse', 'border-color'], ['border-top', 'border-bottom'], ['border-style', 'border-color'], ['stroke-width', 'stroke'], ['color-scheme', 'color'], ['outline-offset', 'outline'], ['border', 'background']]) {
      const css = (c: string): string => `b { ${first}: 0; ${second}: 1px solid ${c}; }`;
      assert.equal(planned(page(css(HEX))).text, page(css(`var(${TOKEN})`)), `${second} after ${first}`);
    }
  });

  never('an attribute holding &', 'b { margin: 0; }', '<p style="color: #1f6feb; content: &quot;x&quot;">a</p>');
  never('an attribute that cannot be read', 'b { margin: 0; }', '<p style="color: #1f6feb; width: calc(1px">a</p><p style="color: #1f6feb } x">a</p>');
  never('a script, other attributes, text and html comments', 'b { margin: 0; }', '<script>const c = "color: #1f6feb"; el.innerHTML = \'<p style="color:#1f6feb">\';</script><a href="#1f6feb" data-c="#1f6feb">#1f6feb</a><font color="#1f6feb">x</font><!-- <p style="color:#1f6feb"> -->');
  never('a template or an SVG style block', 'b { margin: 0; }', '<template><style>p { color: #1f6feb; }</style><p style="color: #1f6feb">x</p></template><svg><style>path { fill: #1f6feb; }</style></svg>');

  test('never: a locked part, or anything inside it; the rest changes and the locked places are counted', () => {
    const body = (c: string): string => `<div style="color:${c}"><p style="color:#1f6feb">a</p></div><div style="color:#1f6feb"><b style="color:#1f6feb">b</b></div>`;
    const locks = ['body > div:nth-of-type(1) > p:nth-of-type(1)', 'body > div:nth-of-type(2)'];
    const plan = planned(page('', body(HEX)), locks);
    assert.equal(plan.text, page('', body(`var(${TOKEN})`)));
    assert.deepEqual([plan.count, plan.locked], [1, 3]);
    assert.equal(planTokenUse(page('', body(HEX)), HEX, TOKEN, ['body > div:nth-of-type(1)', 'body > div:nth-of-type(2)']), 'locked');
  });
});

describe('planTokenUse: colours that show only in dark', () => {
  // `var()` would bring the token's dark value there, so the dark look would change.
  test('a light rule changes and the dark media rule beside it does not', () => {
    const css = (c: string): string => `.a { color: ${c}; } @media (prefers-color-scheme: dark) { .a { color: #ffffff; } }`;
    const plan = planned(page(css('#ffffff')), [], '#ffffff');
    assert.equal(plan.text, page(css(`var(${TOKEN})`)));
    assert.equal(plan.count, 1);
    assert.deepEqual(usedColours(page('@media (prefers-color-scheme: dark) { .a { color: #ffffff; } } .b { color: red; fill: #000; }')), ['#000'], 'not counted');
  });

  for (const prelude of [
    '@media (prefers-color-scheme: dark)',
    '@media screen and (min-width: 40em) and ( PREFERS-color-scheme : Dark )',
    '@media (prefers-color-scheme:/* x */dark), print',
    '@media not all and (prefers-color-scheme: light)',
    '@media (not (prefers-color-scheme: light)) and (min-width: 1px)',
    '@container style(--theme: dark)',
    '@scope (.dark)',
  ]) never(prelude, `${prelude} { .a { color: #1f6feb; } }`);
  never('dark media around or inside another condition', '@media (prefers-color-scheme: dark) { @supports (color: red) { .a { color: #1f6feb; } } } @media (min-width: 1px) { @layer x { @media (prefers-color-scheme: dark) { .a { color: #1f6feb; } } } }');
  for (const selector of ['.dark', '.dark .a', 'html.dark .a', '.site-header.is-dark .nav a', '.a, .dark .b', '.theme-dark .a', '.dark-mode .a', 'body.darkMode .a', '[data-theme=dark] .a', ":root[data-theme='dark'] .a", '[ data-mode = "DARK" i ] .a', '[data-bs-theme="dark"]', '[data-dark] .a', ':root:not([data-theme="light"]) .a', ':is(.x, .dark) .a', '.dark\\:x:where(.dark, .dark *)', '.theme--dark .a', '.v-theme--dark .a', '.color-scheme-dark .a', '#dark .a', '#theme-dark .a', '#dark:checked ~ .a', '[data-theme="acme-dark"] .a', '[data-theme=dark-blue] .a', '[data-mode="high contrast dark"] .a', "[data-color-scheme='dark_dimmed'] .a", '[theme~="dark"] .a', ':root:not([data-theme="acme-light"]) .a', 'html:not(.theme--light) .a', 'a\\"b .dark c\\"']) {
    never(`the dark selector ${selector}`, `${selector} { color: #1f6feb; }`);
  }
  never('light-dark()', 'b { color: light-dark(#fff, #1f6feb); }', '<p style="color: light-dark(#1f6feb, #000)">a</p>');

  test('a style element whose media is dark is left; one for screens is not', () => {
    const html = (media: string, c: string): string => page('', `<style media="${media}">.a { color: ${c}; }</style>`);
    for (const media of ['(prefers-color-scheme: dark)', 'screen and (prefers-color-scheme:&#32;dark)', '&nope; x']) assert.equal(planTokenUse(html(media, HEX), HEX, TOKEN, []), 'none', media);
    assert.equal(planned(html('screen', HEX)).text, html('screen', `var(${TOKEN})`));
  });

  test('rules that show in light, or only have dark in a name, still change', () => {
    for (const rule of ['@media (prefers-color-scheme: light) { .a', '@media not all and (prefers-color-scheme: dark) { .a', '@media (not (prefers-color-scheme: dark)) { .a', '@supports (color-scheme: dark) { .a']) {
      assert.equal(planned(page(`${rule} { color: ${HEX}; } }`)).count, 1, rule);
    }
    for (const selector of ['html:not(.dark) .a', '.light .a', '[data-theme=light] .a', '.btn-dark', '.darker', '.dark\\:x', '[title="a .dark b"]', '[href="/dark/x"]', '.x:not(.a, .dark)', '.text-dark', '.bg-dark', '.nav-dark-blue', '#btn-dark', '#darker', '[data-label="go dark"]', '[data-model="acme-dark"]', '[data-theme="darker"]', '[data-theme="acme-light"] .a', '[data-theme=ocean] .a', 'html:not([data-theme="acme-dark"]) .a', '.theme--light .a', '.a:not(.b) .c']) {
      assert.equal(planned(page(`${selector} { color: ${HEX}; }`)).count, 1, selector);
    }
  });
});

describe('planTokenUse: refusals', () => {
  test('CSS that cannot be read with certainty changes nothing', () => {
    for (const css of [`a { color: ${HEX}; } /* open`, `a { color: ${HEX}; } }`, `a { color: ${HEX}; background: url(a'b); content: '${HEX}' ' '; }`, `a { color: ${HEX}; background: url(a/*b); } /* c */`]) {
      assert.equal(planTokenUse(page(css), HEX, TOKEN, []), 'unreadable', css);
    }
  });

  test('more places than one Replace may hold', () => {
    const many = (n: number): string => page(`a{color:${HEX}}`.repeat(n));
    assert.equal(planned(many(FIND_MATCHES_MAX)).count, FIND_MATCHES_MAX);
    assert.equal(planTokenUse(many(FIND_MATCHES_MAX + 1), HEX, TOKEN, []), 'too-many');
  });

  test('hostile text stays linear', () => {
    const started = performance.now();
    const n = 200_000;
    for (const text of ['a:b;', 'border-a:b;', 'background-a:b;', 'url(', 'rgb(', 'var(', '/*', `${TOKEN}/*`, '#1', '--', '<p style="', `<p style='rgb(`, 'a{', '"', '.dark\\\\', '[a=b ', ':not(', 'not ', '\\"', "\\'", '#dark\\"', '#theme--', '.v-theme--dark-', '[data-theme="dark- ', "[data-theme='", '[data-theme="a-dark-b\\"', '[data-theme=dark-', '[data-theme="darker"']) {
      const hostile = text.repeat(Math.floor(n / text.length));
      for (const source of [page(hostile), page('', hostile), page(`${hostile.replace(/[{};]/g, '')} { color: red; }`), page(`@media ${hostile.replace(/[{};]/g, '')} { a { color: red; } }`), page('', `<p style="${hostile.replaceAll('"', '')}">`)]) planTokenUse(source, HEX, TOKEN, ['body > p:nth-of-type(1)']);
      setsToken(hostile, TOKEN);
    }
    assert.ok(performance.now() - started < 8_000, `took ${Math.round(performance.now() - started)} ms`);
  });
});

describe('a long condition around thousands of rules or tokens', () => {
  // Run in a process of its own with a small heap: a copy of the condition for each rule ends that process, not the machine.
  const inSmallHeap = (body: string): string => {
    const url = JSON.stringify(new URL('../../src/shared/token-use.ts', import.meta.url).href);
    const script = `const { planTokenUse, tokenFixer } = await import(${url}); const long = 'x'.repeat(400_000); ${body}`;
    const run = spawnSync(process.execPath, ['--max-old-space-size=512', '--input-type=module', '-e', script], { encoding: 'utf8', timeout: 20_000 });
    assert.equal(run.status, 0, `ended with ${run.status ?? run.signal}: ${run.stderr.slice(-300)}`);
    return run.stdout.trim();
  };
  const CONDITIONS = { 'one condition': ['@media (min-width: 1px) and (${long}: 1) {', '}'], 'two, one inside the other': ['@media (${long}: 1) { @supports (color: red) {', '}}'] };

  for (const [name, [open, close]] of Object.entries(CONDITIONS)) {
    test(`planTokenUse keeps no copy for each rule: ${name}`, () => {
      const out = inSmallHeap(`const plan = planTokenUse(\`<style>${open}\${'a{b:c}'.repeat(4_000)} a{color:${HEX}}${close}</style>\`, '${HEX}', '${TOKEN}', []); console.log(plan.count ?? plan);`);
      assert.equal(out, '1');
    });

    test(`tokenFixer keeps no copy for each token: ${name}`, () => {
      const out = inSmallHeap(
        `const system = \`:root{${TOKEN}:${HEX}} ${open}:root{\${Array.from({ length: 4_000 }, (_, i) => '--t' + i + ':1px;').join('')}}${close}\`;` +
          `console.log(tokenFixer('<style>a{color:${HEX}}</style>', { system, design: null, designLast: true, others: [] })('${HEX}')?.fix);`,
      );
      assert.equal(out, TOKEN);
    });
  }

  test('tokenFixer does not read a long selector list again for each token', () => {
    const tokens = Array.from({ length: 4_000 }, (_, i) => `--t${i}:1px;`).join('');
    const css = `:root{${TOKEN}:${HEX}} ${'.a,'.repeat(130_000)}.b{${tokens}}`;
    const started = performance.now();
    assert.equal(tokenFixer(page(`a { color: ${HEX}; }`), { system: css, design: null, designLast: true, others: [] })(HEX)?.fix, TOKEN);
    // About 1.5 s here and 4 s on a slow CI runner; one read of the list for each token takes about 60 s here.
    assert.ok(performance.now() - started < 15_000, `took ${Math.round(performance.now() - started)} ms`);
  });
});

describe('tokenFixer: when a token is safe', () => {
  const loaded = (over: Partial<LoadedTokens> = {}): LoadedTokens => ({ system: ':root { --brand-500: #1F6FEB; }', design: null, designLast: true, others: [], ...over });
  const source = page(`a { color: ${HEX}; }`);
  const fix = (over: Partial<LoadedTokens> = {}, html = source, colour = HEX): string | null => tokenFixer(html, loaded(over))(colour)?.fix ?? null;

  test('the light value equals the colour', () => {
    assert.equal(fix(), TOKEN);
    assert.equal(fix({}, source, '#123456'), null);
    assert.equal(fix({ system: null, design: ':root { --own: #1f6feb; }' }), '--own');
  });

  test('a token that only matches in dark is not', () => {
    assert.equal(fix({ system: ':root { --brand-500: #fff; } @media (prefers-color-scheme: dark) { :root { --brand-500: #1f6feb; } }' }), null);
    assert.equal(fix({ system: '@media (prefers-color-scheme: dark) { :root { --brand-500: #1f6feb; } }' }), null);
    assert.equal(fix({ system: ':root { --brand-500: #1f6feb; } @media (prefers-color-scheme: dark) { :root { --brand-500: #58a6ff; } }' }), TOKEN, 'a dark value of its own is fine');
  });

  test('its dark value comes with it, after the overrides, only when it differs', () => {
    const DARK = (value: string): string => `@media (prefers-color-scheme: dark) { :root { --brand-500: ${value}; } }`;
    const light = ':root { --brand-500: #1f6feb; }';
    const darkOf = (over: Partial<LoadedTokens>): string | undefined => {
      const found = tokenFixer(source, loaded(over))(HEX);
      assert.equal(found?.fix, TOKEN);
      assert.equal(found !== null && 'fixDark' in found, found?.fixDark !== undefined);
      return found?.fixDark;
    };
    assert.equal(darkOf({}), undefined);
    assert.equal(darkOf({ system: light + DARK('#58a6ff') }), '#58a6ff');
    assert.equal(darkOf({ system: light + DARK('#1F6FEB') }), undefined, 'the same colour');
    assert.equal(darkOf({ system: light + DARK('#58a6ff'), design: DARK('#79c0ff') }), '#79c0ff', "the design's own");
    assert.equal(darkOf({ system: light + DARK('#58a6ff'), design: DARK('#79c0ff'), designLast: false }), '#58a6ff', "the system's file comes last");
    assert.equal(darkOf({ system: light + DARK('#58a6ff'), design: light }), undefined, 'a later light value also shows in dark');
    assert.equal(darkOf({ system: DARK('#58a6ff') + light }), undefined, 'the light value is written after it');
    assert.equal(darkOf({ system: light + DARK('var(--night)') }), 'var(--night)');
  });

  test('a colour only a dark rule holds is not offered', () => {
    assert.equal(fix({}, page(`@media (prefers-color-scheme: dark) { a { color: ${HEX}; } }`)), null);
    assert.equal(fix({}, page(`.dark a { color: ${HEX}; }`)), null);
  });

  test("the design's override decides, and only when it comes last", () => {
    assert.equal(fix({ design: ':root { --brand-500: #ff0000; }' }), null);
    assert.equal(fix({ system: ':root { --brand-500: #ff0000; }', design: ':root { --brand-500: #1f6feb; }' }), TOKEN);
    assert.equal(fix({ system: ':root { --brand-500: #ff0000; }', design: ':root { --brand-500: #1f6feb; }', designLast: false }), null);
  });

  test('a token the screen, another stylesheet or a script sets again is not', () => {
    assert.equal(fix({}, page(`.card { --brand-500 /* x */ : red; } a { color: ${HEX}; }`)), null);
    assert.equal(fix({}, page(`a { color: ${HEX}; }`, '<div style="--brand-500:red">x</div>')), null);
    assert.equal(fix({}, page(`a { color: ${HEX}; }`, '<script>r.style.setProperty("--brand-500", c)</script>')), null);
    assert.equal(fix({ others: ['.dark-card { --brand-500: red; }'] }), null);
    assert.equal(fix({ system: ':root { --brand-500: #1f6feb; } .card { --brand-500: red; }' }), null);
    assert.equal(fix({ others: ['b { color: var(--brand-500); --brand-500-soft: red; }'] }, page(`a { color: ${HEX}; background: var(--brand-500); }`)), TOKEN, 'using it, or a longer name, is not setting it');
  });

  test('a value under a class or an attribute theme is not a plain dark value', () => {
    for (const selector of ['.dark', ':root.dark', '[data-theme=dark]', ":root[data-theme='dark']"]) {
      const css = `:root { --brand-500: #1f6feb; } ${selector} { --brand-500: #58a6ff; }`;
      assert.equal(fix({ system: css }), null, selector);
      assert.equal(fix({ system: null, design: css }), null, selector);
    }
  });

  test('the first of two; three with the same value are not guessed between', () => {
    assert.equal(fix({ system: ':root { --a: #1f6feb; --b: #1f6feb; }' }), '--a');
    assert.equal(fix({ system: ':root { --a: #1f6feb; --b: #1f6feb; --c: #1f6feb; }' }), null);
    assert.equal(fix({ system: ':root { --a: #1f6feb; --b: #1f6feb; }' }, page(`:root { --a: red; } a { color: ${HEX}; }`)), '--b');
  });

  test('setsToken: linear on 1 MB of tokens inside one comment, whatever follows it', () => {
    const inside = '--b/*'.repeat(200_000) + '*/';
    const HOSTILE: Record<string, string> = {
      'one comment': inside,
      'then spaces': inside + ' '.repeat(500_000),
      'then comments': inside + '/**/'.repeat(125_000),
      'many comments, each holding a token': '/*--b/**/ '.repeat(100_000),
      'comments and an unclosed one': `${'--b/*'.repeat(100_000)}*/${'/**/'.repeat(100_000)}/*${'--b/*'.repeat(20_000)}`,
    };
    for (const [name, text] of Object.entries(HOSTILE)) {
      const started = performance.now();
      assert.equal(setsToken(text, '--b'), false, name);
      assert.equal(setsToken(`${text}:`, '--b'), name !== 'comments and an unclosed one', `${name}, then a colon`);
      assert.ok(performance.now() - started < 2_000, `${name} took ${Math.round(performance.now() - started)} ms`);
    }
  });

  test('setsToken: the same answer as walking every token on its own', () => {
    const slow = (text: string, token: string): boolean => {
      for (let at = text.indexOf(token); at !== -1; at = text.indexOf(token, at + token.length)) {
        if (/[A-Za-z0-9_-]/.test(text.charAt(at - 1)) || /[A-Za-z0-9_-]/.test(text.charAt(at + token.length))) continue;
        let i = at + token.length;
        for (;;) {
          while (text.charAt(i) === ' ') i += 1;
          const end = text.startsWith('/*', i) ? text.indexOf('*/', i + 2) : -1;
          if (end === -1) break;
          i = end + 2;
        }
        if (text.charAt(i) === ':') return true;
      }
      return false;
    };
    const parts = ['--b', '--b', '/*', '*/', '/', '*', ' ', ':', 'x', '/**/'];
    let seed = 7;
    const pick = (): string => {
      seed = (seed * 48_271) % 2_147_483_647;
      return parts[seed % parts.length] ?? '';
    };
    let yes = 0;
    for (let n = 0; n < 30_000; n += 1) {
      const text = Array.from({ length: 4 + (n % 12) }, pick).join('');
      const expected = slow(text, '--b');
      if (expected) yes += 1;
      assert.equal(setsToken(text, '--b'), expected, JSON.stringify(text));
    }
    assert.ok(yes > 3_000 && yes < 27_000, `both answers are covered: ${yes}`);
  });

  test('a formula is not a match, and nothing to change means nothing to offer', () => {
    assert.equal(fix({ system: ':root { --x: #1f6feb; --brand-500: var(--x); }' }), '--x');
    assert.equal(fix({}, page('b { color: var(--q, #1f6feb); }')), null);
  });
});
