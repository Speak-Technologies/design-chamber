// css-edit (documentation/specs/phase-4-library-and-canvas-technical.md AD-H2, §J.2 T1, T3, T4, T7, T9; §Q row
// `css-edit`): a shared rule's declarations change and nothing else; the reader refuses what it can't read with
// certainty; hostile values never reach the file; the re-read must come back as the plan.
// Mutations named in §Q: skip the re-read (the "re-read refuses" rows go red); allow `}` in a value.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  cssRegionsOf,
  declarationChanges,
  findRule,
  isDesignStylesheetRel,
  listRules,
  ruleIndexFor,
  normaliseSelector,
  planRuleEdit,
  readDeclarations,
  verifyRuleEdit,
  type RuleChange,
  type RulePlan,
} from '../../src/shared/css-edit.ts';

const set = (prop: string, value: string): RuleChange => ({ set: [{ prop, value }], remove: [] });
const ok = (result: ReturnType<typeof planRuleEdit>): RulePlan => {
  assert.equal(typeof result, 'object', `expected a plan, got ${String(result)}`);
  return result as RulePlan;
};

describe('normaliseSelector', () => {
  test('white space, combinators and commas read one way', () => {
    assert.equal(normaliseSelector('.a>.b ,  .c'), '.a > .b, .c');
    assert.equal(normaliseSelector('  .a\n  +\t.b~.c '), '.a + .b ~ .c');
    assert.equal(normaliseSelector('.a /* note */ .b'), '.a .b');
    assert.equal(normaliseSelector('li:nth-child( 2n+1 )'), 'li:nth-child(2n+1)');
    assert.equal(normaliseSelector('a[title="x > y"]'), 'a[title="x > y"]');
    assert.equal(normaliseSelector('.a\\>b'), '.a\\>b');
  });

  test('hostile text stays linear: 400 KB of commas, spaces, brackets or letters outside ASCII', () => {
    const run = (text: string): string => text.repeat(Math.ceil(400_000 / text.length));
    const pairs = 400_000 / 10;
    for (const text of [run('.a,'), run('a '), run(':not(.a)'), run('é '), run('a>'), run('[a="b"] '), run('\\ '), run('/**/a'), '[a=b '.repeat(pairs) + ']'.repeat(pairs)]) {
      const started = performance.now();
      normaliseSelector(text);
      assert.ok(performance.now() - started < 1_000, `${text.slice(0, 8)} took ${Math.round(performance.now() - started)} ms`);
    }
  });

  test('the same answer as building the text a character at a time', () => {
    // The reader as it was before it was made linear, word for word.
    const isWs = (char: string): boolean => char !== '' && ' \t\n\r\f'.includes(char);
    const stringEnd = (text: string, at: number): number => {
      for (let i = at + 1; i < text.length; i += 1) {
        const char = text.charAt(i);
        if (char === '\\') i += 1;
        else if (char === '\n' || char === '\r' || char === '\f') return -1;
        else if (char === text.charAt(at)) return i + 1;
      }
      return -1;
    };
    const slow = (raw: string): string => {
      let out = '';
      let depth = 0;
      let space = false;
      let i = 0;
      const flushSpace = (): void => {
        if (space && out !== '' && !out.endsWith(' ') && !out.endsWith('(') && !out.endsWith('[')) out += ' ';
        space = false;
      };
      while (i < raw.length) {
        const char = raw.charAt(i);
        if (char === '/' && raw.charAt(i + 1) === '*') {
          const end = raw.indexOf('*/', i + 2);
          i = end === -1 ? raw.length : end + 2;
          space = true;
          continue;
        }
        if (char === '"' || char === "'") {
          const end = stringEnd(raw, i);
          const stop = end === -1 ? raw.length : end;
          flushSpace();
          out += raw.slice(i, stop);
          i = stop;
          continue;
        }
        if (char === '\\') {
          flushSpace();
          out += raw.slice(i, i + 2);
          i += 2;
          continue;
        }
        if (isWs(char)) {
          space = true;
          i += 1;
          continue;
        }
        if (depth === 0 && (char === '>' || char === '+' || char === '~' || char === ',')) {
          out = out.trimEnd();
          out += char === ',' ? ', ' : ` ${char} `;
          space = false;
          i += 1;
          continue;
        }
        if (char === ')' || char === ']') {
          space = false;
          out = out.trimEnd();
          out += char;
          depth = Math.max(0, depth - 1);
          i += 1;
          continue;
        }
        flushSpace();
        out += char;
        if (char === '(' || char === '[') depth += 1;
        i += 1;
      }
      return out.trim();
    };
    const parts = ['.a', 'b', ' ', '  ', '\n', '\t', '\f', ',', '>', '+', '~', '(', ')', '[', ']', ':not(', '"', "'", '"x > y"', "'  '", '\\', '\\ ', '\\,', '/*', '*/', '/* c */', '/', 'é', '\u00a0', '\ufeff', '\u2028', '漢', '😀', '=', '&'];
    let seed = 7;
    const pick = (): string => {
      seed = (seed * 48_271) % 2_147_483_647;
      return parts[seed % parts.length] ?? '';
    };
    for (let n = 0; n < 60_000; n += 1) {
      const text = Array.from({ length: 1 + (n % 16) }, pick).join('');
      assert.equal(normaliseSelector(text), slow(text), JSON.stringify(text));
    }
  });
});

describe('listRules', () => {
  test('rules in order, with their place among same-selector rules and the at-rules around them', () => {
    const css = '.card { color: red }\n@media (max-width: 600px) {\n  .card { color: blue }\n}\n@font-face { font-family: X; src: url(x.woff2) }\n@import "x.css";\n.card{margin:0}';
    const rules = listRules(css, 'css');
    assert.ok(rules);
    assert.deepEqual(rules.map((rule) => [rule.selector, rule.index, rule.context.join('|')]), [
      ['.card', 0, ''],
      ['.card', 1, '@media (max-width: 600px)'],
      ['.card', 2, ''],
    ]);
  });

  test('a screen file reads its <style> blocks in order, never a template, noscript, svg or non-CSS one', () => {
    const html = [
      '<html><head><style>.a{color:red}</style><style type="text/less">.b{color:red}</style></head>',
      '<body><template><style>.c{color:red}</style></template><noscript><style>.d{color:red}</style></noscript>',
      '<svg><style>.e{fill:red}</style></svg><style TYPE=" Text/CSS ">.a{color:blue}</style></body></html>',
    ].join('');
    const rules = listRules(html, 'html');
    assert.ok(rules);
    assert.deepEqual(rules.map((rule) => `${rule.selector}#${rule.index}`), ['.a#0', '.a#1']);
  });

  test('a nested rule is listed but marked, and its inner rules are not listed', () => {
    const rules = listRules('.a { color: red; &:hover { color: blue } }', 'css');
    assert.ok(rules);
    assert.equal(rules.length, 1);
    assert.equal(rules[0]?.nested, true);
  });

  test('anything it cannot read with certainty makes the file unreadable', () => {
    for (const css of [
      '.a { color: red',
      '.a { color: red } }',
      '/* open comment .a { color: red }',
      '.a { content: "open }',
      '.a; .b { color: red }',
      '.a { color: red; } {',
      `${'@media x {'.repeat(17)}.a{color:red}${'}'.repeat(17)}`,
      '.a { background: url(x.png }',
    ]) {
      assert.equal(listRules(css, 'css'), null, css);
    }
  });

  test('comments, strings and escapes hide no brace', () => {
    const rules = listRules('.a { content: "}" } /* } */ .b\\{ { color: red } .c { content: \'{\' }', 'css');
    assert.ok(rules);
    assert.deepEqual(rules.map((rule) => rule.selector), ['.a', '.b\\{', '.c']);
  });

  test('<!-- and --> around a style block are read as nothing', () => {
    const rules = listRules('<style><!--\n.a { color: red }\n--></style>', 'html');
    assert.deepEqual(rules?.map((rule) => rule.selector), ['.a']);
  });

  test('cssRegionsOf a .css file is the whole text', () => {
    assert.deepEqual(cssRegionsOf('.a{}', 'css'), [[0, 4]]);
  });
});

describe('planRuleEdit', () => {
  test('sets a value in a multi-line rule, keeping the layout and every other byte', () => {
    const css = '/* site */\n.card {\n  color: red;\n  margin: 0 !important;\n}\n.other { color: red }\n';
    const plan = ok(planRuleEdit(css, 'css', '.card', 0, set('color', 'blue')));
    assert.equal(plan.text, '/* site */\n.card {\n  margin: 0 !important;\n  color: blue;\n}\n.other { color: red }\n');
    assert.deepEqual(plan.before, [{ prop: 'color', value: 'red' }]);
    assert.equal(plan.splice.from, css.indexOf('{') + 1);
  });

  test('adds and removes in a one-line rule and inside @media, at the right indent', () => {
    assert.equal(ok(planRuleEdit('.a { color: red }', 'css', '.a', 0, set('gap', '4px'))).text, '.a { color: red; gap: 4px; }');
    assert.equal(ok(planRuleEdit('.a{color:red}', 'css', '.a', 0, set('gap', '4px'))).text, '.a{color:red; gap: 4px;}');
    assert.equal(ok(planRuleEdit('.a {}', 'css', '.a', 0, set('gap', '4px'))).text, '.a { gap: 4px; }');
    assert.equal(ok(planRuleEdit('@media x {\n  .a {\n    color: red;\n  }\n}', 'css', '.a', 0, set('gap', '4px'))).text, '@media x {\n  .a {\n    color: red;\n    gap: 4px;\n  }\n}');
    assert.equal(ok(planRuleEdit('.a {\n  color: red;\n}', 'css', '.a', 0, { set: [], remove: ['color'] })).text, '.a {\n}');
    assert.equal(ok(planRuleEdit('.a {\r\n  color: red;\r\n}', 'css', '.a', 0, set('gap', '1px'))).text, '.a {\r\n  color: red;\r\n  gap: 1px;\r\n}');
  });

  test('the occurrence index picks the rule, and a selector written another way still finds it', () => {
    const css = '.a>.b { color: red }\n.a > .b { color: green }';
    const plan = ok(planRuleEdit(css, 'css', '.a  >  .b', 1, set('color', 'blue')));
    assert.equal(plan.text, '.a>.b { color: red }\n.a > .b { color: blue; }');
    assert.equal(planRuleEdit(css, 'css', '.a > .b', 2, set('color', 'blue')), 'not-found');
    assert.equal(planRuleEdit(css, 'css', '.zzz', 0, set('color', 'blue')), 'not-found');
  });

  test('a rule in a screen file\'s <style> is edited and the element tree stays the same', () => {
    const html = '<html><head><style>\n  .card { color: red; }\n</style></head><body><p class="card">Hi</p></body></html>';
    const plan = ok(planRuleEdit(html, 'html', '.card', 0, set('color', 'blue')));
    assert.equal(plan.text, '<html><head><style>\n  .card { color: blue; }\n</style></head><body><p class="card">Hi</p></body></html>');
  });

  test('replace swaps the whole list (the Code panel), comments included, and refuses a nested rule', () => {
    const plan = ok(planRuleEdit('.a {\n  /* old */\n  color: red;\n}', 'css', '.a', 0, { replace: [{ prop: 'color', value: 'blue' }, { prop: 'gap', value: '2px' }] }));
    assert.equal(plan.text, '.a {\n  color: blue;\n  gap: 2px;\n}');
    assert.equal(planRuleEdit('.a { color: red; &:hover { color: blue } }', 'css', '.a', 0, { replace: [] }), 'nested');
  });

  test('refusals: unreadable file, unreadable body, no change', () => {
    assert.equal(planRuleEdit('.a { color: red', 'css', '.a', 0, set('color', 'blue')), 'unreadable-file');
    assert.equal(planRuleEdit('.a { color: red; /* x */ }', 'css', '.a', 0, set('color', 'blue')), 'unreadable');
    assert.equal(planRuleEdit('.a { *zoom: 1 }', 'css', '.a', 0, set('color', 'blue')), 'unreadable');
    assert.equal(planRuleEdit('.a { color: blue }', 'css', '.a', 0, set('color', 'blue')), 'no-change');
  });

  // T1, T3, T4: a value that would close the rule, open another, leave the <style>, load from the web or run
  // script is never written, whatever the caller checked first.
  test('hostile values are refused as not exact, and nothing is planned', () => {
    const hostile = [
      'red } body { background: red',
      'red; color: blue',
      'red</style><script>alert(1)</script>',
      'url(https://example.com/x.png)',
      'url(//example.com/x.png)',
      'url(../../outside.png)',
      'expression(alert(1))',
      'red \\7d body{',
      '@import url(x.css)',
      'red /* } */',
      'javascript:alert(1)',
      'red !important',
      `${'a'.repeat(2_001)}`,
    ];
    for (const value of hostile) {
      for (const kind of ['css', 'html'] as const) {
        const text = kind === 'css' ? '.a { color: red }' : '<style>.a { color: red }</style>';
        assert.equal(planRuleEdit(text, kind, '.a', 0, set('color', value)), 'not-exact', `${kind}: ${value}`);
        assert.equal(planRuleEdit(text, kind, '.a', 0, { replace: [{ prop: 'color', value }] }), 'not-exact', `${kind} replace: ${value}`);
      }
    }
    for (const prop of ['behavior', '-moz-binding', 'color;x', '}', 'a b']) {
      assert.equal(planRuleEdit('.a { color: red }', 'css', '.a', 0, set(prop, 'red')), 'not-exact', prop);
    }
  });

  test('a url() inside the design resolves from the stylesheet\'s own folder', () => {
    assert.equal(typeof planRuleEdit('.a {}', 'css', '.a', 0, set('background-image', 'url(../assets/x.png)'), 'css'), 'object');
    assert.equal(planRuleEdit('.a {}', 'css', '.a', 0, set('background-image', 'url(../assets/x.png)'), ''), 'not-exact');
  });

  test('a huge selector is matched only as itself', () => {
    const long = `.${'x'.repeat(5_000)}`;
    const css = `${long} { color: red }`;
    assert.equal(typeof planRuleEdit(css, 'css', long, 0, set('color', 'blue')), 'object');
    assert.equal(planRuleEdit(css, 'css', long.slice(0, 300), 0, set('color', 'blue')), 'not-found');
  });
});

describe('a file that imports a design file', () => {
  // The preview inlines a local @import into the same sheet, so a rule's place there is not its place in the file.
  test('is refused for rule edits; a web address or another scheme is not inlined, so it is not', () => {
    for (const css of ['@import "base.css";\n.a { color: red }', "@import url(./x.css) screen;\n.a { color: red }", '@import url( "../x.css" );.a{color:red}', '@import /* c */ "x.css";.a{color:red}', '@media print { @import "x.css"; } .a{color:red}']) {
      assert.equal(planRuleEdit(css, 'css', '.a', 0, set('color', 'blue')), 'imports', css);
    }
    assert.equal(planRuleEdit('<style>@import "../css/a.css"; .a{color:red}</style>', 'html', '.a', 0, set('color', 'blue')), 'imports');
    for (const css of ['@import url(https://fonts.example.com/x.css);\n.a { color: red }', '@import "//cdn.example.com/x.css"; .a{color:red}', '@import url(data:text/css,x); .a{color:red}']) {
      assert.equal(typeof planRuleEdit(css, 'css', '.a', 0, set('color', 'blue')), 'object', css);
    }
  });
});

describe('ruleIndexFor (the page picks the rule the frame reported)', () => {
  const css = '.a { color: red; margin: 0 }\n.a { color: blue }\n@media x { .a { margin: 0; color: green } }';
  test('the one rule with the same selector and the same properties', () => {
    assert.equal(ruleIndexFor(css, 'css', '.a', ['color']), 1);
    assert.equal(ruleIndexFor(css, 'css', '.a', ['margin']), null);
    assert.equal(ruleIndexFor('.a{color:red}', 'css', '.a', ['COLOR']), 0);
  });
  test('null when two match, none match, the file imports one or can\'t be read', () => {
    assert.equal(ruleIndexFor(css, 'css', '.a', ['margin', 'color']), null);
    assert.equal(ruleIndexFor(css, 'css', '.b', ['color']), null);
    assert.equal(ruleIndexFor('@import "x.css"; .a{color:red}', 'css', '.a', ['color']), null);
    assert.equal(ruleIndexFor('.a{color:red', 'css', '.a', ['color']), null);
  });
});

describe('verifyRuleEdit (the re-read)', () => {
  const css = '.a { color: red }\n.b { color: red }';
  const rules = () => listRules(css, 'css') ?? [];
  const good = (): RulePlan => ok(planRuleEdit(css, 'css', '.a', 0, set('color', 'blue')));

  test('the planned edit reads back', () => {
    assert.equal(verifyRuleEdit(css, 'css', rules(), good()), true);
  });

  test('re-read refuses a body that opens another rule', () => {
    const plan = good();
    const replacement = ' color: blue } .c { color: red ';
    const forged: RulePlan = { ...plan, text: css.slice(0, plan.splice.from) + replacement + css.slice(plan.splice.to), splice: { ...plan.splice, replacement } };
    assert.equal(verifyRuleEdit(css, 'css', rules(), forged), false);
  });

  test('re-read refuses a body that reads back differently from the plan', () => {
    const plan = good();
    const replacement = ' color: green; ';
    const forged: RulePlan = { ...plan, text: css.slice(0, plan.splice.from) + replacement + css.slice(plan.splice.to), splice: { ...plan.splice, replacement } };
    assert.equal(verifyRuleEdit(css, 'css', rules(), forged), false);
  });

  test('re-read refuses a change outside the body', () => {
    const plan = good();
    const forged: RulePlan = { ...plan, text: `${plan.text} ` };
    assert.equal(verifyRuleEdit(css, 'css', rules(), forged), false);
  });

  test('in a screen file, re-read refuses a body that leaves the <style>', () => {
    const html = '<style>.a { color: red }</style><p>x</p>';
    const htmlRules = listRules(html, 'html') ?? [];
    const plan = ok(planRuleEdit(html, 'html', '.a', 0, set('color', 'blue')));
    const replacement = ' color: blue; </style><script>x()</script><style> ';
    const text = html.slice(0, plan.splice.from) + replacement + html.slice(plan.splice.to);
    assert.equal(verifyRuleEdit(html, 'html', htmlRules, { ...plan, text, splice: { ...plan.splice, replacement } }), false);
  });

  // QA round 1 of PR 6a: each forged plan below gets past every other check, so removing the one it names turns it red.
  test('re-read refuses `{`, `}`, `<` or a backslash in the spliced text, even where the rules read back the same', () => {
    const commented = '/* x */ .a { color: red }';
    const plan = ok(planRuleEdit(commented, 'css', '.a', 0, set('color', 'blue')));
    const at = commented.indexOf('x');
    for (const replacement of ['{', '}', '<', '\\']) {
      const text = commented.slice(0, at) + replacement + commented.slice(at + 1);
      const forged: RulePlan = { ...plan, text, splice: { from: at, to: at + 1, replacement }, after: [{ prop: 'color', value: 'red' }] };
      assert.equal(verifyRuleEdit(commented, 'css', listRules(commented, 'css') ?? [], forged), false, replacement);
    }
  });

  test('in a screen file, re-read refuses a splice that changes an element, even without a `<`', () => {
    const html = '<p title="a">x</p><style>.a { color: red }</style>';
    const plan = ok(planRuleEdit(html, 'html', '.a', 0, set('color', 'blue')));
    const at = html.indexOf('"a"') + 1;
    const replacement = 'a" hidden x="';
    const text = html.slice(0, at) + replacement + html.slice(at + 1);
    const forged: RulePlan = { ...plan, text, splice: { from: at, to: at + 1, replacement }, after: [{ prop: 'color', value: 'red' }] };
    assert.equal(verifyRuleEdit(html, 'html', listRules(html, 'html') ?? [], forged), false);
  });
});

describe('readDeclarations', () => {
  test('keeps each declaration as written, refuses what it cannot read', () => {
    assert.deepEqual(readDeclarations(' color:red ; background: url("a;b.png") '), [
      { raw: 'color:red', prop: 'color', key: 'color', value: 'red' },
      { raw: 'background: url("a;b.png")', prop: 'background', key: 'background', value: 'url("a;b.png")' },
    ]);
    for (const body of ['color: red; }', 'color: "open', 'color: red\\;', 'nocolon', 'color: (red', '/* c */ color: red']) assert.equal(readDeclarations(body), null, body);
    assert.deepEqual(readDeclarations('/* c */ color: red', true)?.map((decl) => decl.value), ['red']);
    assert.equal(readDeclarations('content: "/*"; color: red', true), null);
  });
});

describe('declarationChanges', () => {
  test('lists each property whose value moved', () => {
    assert.deepEqual(declarationChanges([{ prop: 'color', value: 'red' }, { prop: 'gap', value: '1px' }], [{ prop: 'color', value: 'blue' }, { prop: 'gap', value: '1px' }, { prop: 'margin', value: '0' }]), [
      { prop: 'color', before: 'red', after: 'blue' },
      { prop: 'margin', before: '', after: '0' },
    ]);
  });
});

describe('isDesignStylesheetRel (T7)', () => {
  test('the design\'s own .css files only', () => {
    for (const rel of ['site.css', 'css/site.css', 'styles/a/b.css', 'Site.CSS']) assert.equal(isDesignStylesheetRel(rel), true, rel);
    for (const rel of [
      'tokens.css', 'TOKENS.CSS', 'assets/theme.css', 'Assets/theme.css', 'system/base.css', 'System/base.css', 'references/x.css', 'handoff/x.css', '.chamber/x.css', '.versions/v1/a.css',
      '../other/site.css', 'css/../../x.css', '/abs/site.css', 'C:/x.css', 'css\\site.css', 'site.html', 'css/', 'con.css', 'css/NUL.css', 'aux/x.css',
      'css./x.css', 'a b.css', `${'a/'.repeat(8)}x.css`, `${'x'.repeat(300)}.css`, 'café.css', 'site.css\u0000',
    ]) assert.equal(isDesignStylesheetRel(rel), false, rel);
  });
});

describe('findRule', () => {
  test('finds by normalised selector and index', () => {
    const rules = listRules('.a{} .a{}', 'css') ?? [];
    assert.equal(findRule(rules, '.a', 1)?.open, 7);
  });
});
