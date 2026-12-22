// Find and replace's pure half (documentation/specs/phase-4-library-and-canvas-technical.md AD-H7, threat T5;
// WP-C6): text nodes only (never a script, style, textarea, title, attribute, comment, CDATA, template, noscript,
// head or svg), never across an element boundary, references decoded, whitespace as the browser shows it, literal
// queries, the case and Unicode rules, whole word, the caps, locks, and the replacement written as text and
// re-scanned. Mutations proved: drop the inert check, drop the text-node split at comments, write the replacement
// unescaped, drop the structure re-scan, drop the lock prefix rule.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { stepsOfIndex, targetSelector } from '../../src/shared/element-target.ts';
import { findInSource, findInText, findTextProblem, FIND_MATCHES_MAX, FIND_TEXT_MAX, lockedBy, planReplace, replaceInText, selectorsOf, type FindOptions, type ReplacePlan } from '../../src/shared/find-text.ts';
import { SOURCE_TEXT_MAX } from '../../src/shared/limits.ts';
import { decodeText, scanHtml } from '../../src/shared/source-edit.ts';

const LOOSE: FindOptions = { matchCase: false, wholeWord: false };
const CASE: FindOptions = { matchCase: true, wholeWord: false };
const WORD: FindOptions = { matchCase: false, wholeWord: true };

const page = (body: string, head = '<title>Home</title>'): string => `<!doctype html>\n<html>\n<head>${head}</head>\n<body>\n${body}\n</body>\n</html>\n`;
const count = (source: string, find: string, options: FindOptions = LOOSE): number => findInSource(source, find, options).matches.length;
const planned = (result: ReplacePlan | string): ReplacePlan => {
  assert.equal(typeof result, 'object', `refused: ${String(result)}`);
  return result as ReplacePlan;
};

describe('findInSource: what is searched', () => {
  test('a visible text node is found, with its raw range, element and selector', () => {
    const source = page('<main><p>Please Sign in</p></main>');
    const [match, ...rest] = findInSource(source, 'sign in', LOOSE).matches;
    assert.equal(rest.length, 0);
    assert.ok(match);
    assert.equal(source.slice(match.from, match.to), 'Sign in');
    assert.equal(match.text, 'Sign in');
    assert.equal(match.selector, 'body > main:nth-of-type(1) > p:nth-of-type(1)');
    assert.equal(match.locked, false);
  });

  test('never inside a script, style, textarea, title, attribute, comment, CDATA, template, noscript, head, svg or math', () => {
    const body = [
      '<p title="Sign in" data-x="Sign in">Sign in</p>',
      '<script>const label = "Sign in";</script>',
      '<style>.a::after { content: "Sign in"; }</style>',
      '<textarea>Sign in</textarea>',
      '<!-- Sign in -->',
      '<![CDATA[ Sign in ]]>',
      '<template><p>Sign in</p></template>',
      '<noscript><p>Sign in</p></noscript>',
      '<svg><text>Sign in</text></svg>',
      '<math><mi>Sign in</mi></math>',
      '<xmp>Sign in</xmp>',
      '<iframe>Sign in</iframe>',
      '<img alt="Sign in">',
    ].join('\n');
    const source = page(body, '<title>Sign in</title><meta name="x" content="Sign in">');
    const matches = findInSource(source, 'Sign in', LOOSE).matches;
    assert.equal(matches.length, 1, 'only the paragraph text');
    const only = matches[0];
    assert.ok(only);
    assert.equal(source.slice(only.from - 1, only.to + 4), '>Sign in</p>');
  });

  test('a match never spans an element boundary, a comment or a stray end tag', () => {
    assert.equal(count(page('<p>Sign <b>in</b></p>'), 'Sign in'), 0);
    assert.equal(count(page('<p>Sign<!-- x -->in</p>'), 'Signin'), 0);
    assert.equal(count(page('<p>Sign</span>in</p>'), 'Signin'), 0);
    assert.equal(count(page('<p>Sign<br>in</p>'), 'Signin'), 0);
    // Each side is still found on its own.
    assert.equal(count(page('<p>Sign <b>in</b></p>'), 'Sign'), 1);
    assert.equal(count(page('<p>Sign <b>in</b></p>'), 'in', WORD), 1);
  });

  test('text in an element without an explicit end tag is left out (the browser may place it elsewhere)', () => {
    assert.equal(count(page('<p>Sign in<p>Other</p>'), 'Sign in'), 0);
    assert.equal(count(page('<ul><li>Sign in</li></ul>'), 'Sign in'), 1);
  });

  test('whitespace reads as the browser shows it: a run (CRLF, tabs) is one space, a no-break space is a space', () => {
    assert.equal(count(page('<p>Sign\n      in</p>'), 'Sign in'), 1);
    assert.equal(count(page('<p>Sign\r\n\tin</p>'), 'Sign in'), 1);
    assert.equal(count(page('<p>Sign&nbsp;in</p>'), 'Sign in'), 1);
    assert.equal(count(page('<p>Sign in</p>'), 'Sign   in'), 1, 'the query collapses too');
  });

  test('references are decoded: "&" finds &amp; and &#38;, "&amp;" finds only the visible text &amp;', () => {
    const source = page('<p>Fish &amp; chips &#38; peas</p><p>Write &amp;amp; here</p>');
    const amps = findInSource(source, '&', CASE).matches;
    assert.equal(amps.length, 3);
    assert.deepEqual(amps.map((one) => source.slice(one.from, one.to)), ['&amp;', '&#38;', '&amp;']);
    const literal = findInSource(source, '&amp;', CASE).matches;
    assert.equal(literal.length, 1);
    assert.equal(literal[0] && source.slice(literal[0].from, literal[0].to), '&amp;amp;');
    assert.equal(count(page('<p>a &lt;b&gt; c</p>'), '<b>'), 1);
  });

  test('a text node with a reference that cannot be decoded is left out and counted', () => {
    const result = findInSource(page('<p>R&D Sign in</p><p>Sign in</p>'), 'Sign in', LOOSE);
    assert.equal(result.matches.length, 1);
    assert.equal(result.unreadable, 1);
  });

  test('the query is literal, never a pattern', () => {
    assert.equal(count(page('<p>a.*b (x) [y] $1 \\d</p>'), '.*'), 1);
    assert.equal(count(page('<p>axb</p>'), 'a.b'), 0);
    assert.equal(count(page('<p>a.*b (x) [y] $1 \\d</p>'), '(x) [y] $1 \\d'), 1);
  });

  test('find text with markup in it finds only text that reads that way', () => {
    assert.equal(count(page('<p>Use &lt;script&gt; tags</p><script>x</script>'), '<script>'), 1);
    assert.equal(count(page('<p>a --&gt; b</p><!-- c -->'), '-->'), 1);
    assert.equal(count(page('<p>say "hi" and \'bye\'</p>'), '"hi" and \'bye\''), 1);
  });
});

describe('findInSource: case, Unicode and whole word', () => {
  test('Match case', () => {
    assert.equal(count(page('<p>Sign in</p>'), 'SIGN IN', LOOSE), 1);
    assert.equal(count(page('<p>Sign in</p>'), 'SIGN IN', CASE), 0);
    assert.equal(count(page('<p>Sign in</p>'), 'Sign in', CASE), 1);
  });

  test('one-to-one lower case, no locale: I is i, never the dotless ı; İ is only İ; ß is never ss, ẞ is ß', () => {
    assert.equal(count(page('<p>istanbul</p>'), 'ISTANBUL'), 1);
    assert.equal(count(page('<p>ıstanbul</p>'), 'ISTANBUL'), 0);
    assert.equal(count(page('<p>İstanbul</p>'), 'İstanbul'), 1);
    assert.equal(count(page('<p>istanbul</p>'), 'İstanbul'), 0);
    assert.equal(count(page('<p>Straße</p>'), 'strasse'), 0);
    assert.equal(count(page('<p>Straße</p>'), 'STRAẞE'), 1);
    assert.equal(count(page('<p>ΣΟΦΙΑ</p>'), 'σοφια'), 1);
  });

  test('NFC and NFD find each other; a match never ends before a combining mark', () => {
    const nfd = 'Cafe\u0301';
    const nfc = 'Caf\u00e9';
    assert.equal(count(page(`<p>${nfd} open</p>`), nfc), 1);
    assert.equal(count(page(`<p>${nfc} open</p>`), nfd), 1);
    assert.equal(count(page(`<p>${nfd} open</p>`), 'Cafe'), 0, 'not the e without its accent');
    assert.equal(count(page('<p>👩\u200d💻 dev</p>'), '👩'), 0, 'not half of a joined emoji');
    assert.equal(count(page('<p>👩\u200d💻 dev</p>'), '💻'), 0, 'not the other half either');
  });

  test('Whole word', () => {
    assert.equal(count(page('<p>pin in tin in.</p>'), 'in', WORD), 2);
    assert.equal(count(page('<p>pin in tin in.</p>'), 'in', LOOSE), 4);
    assert.equal(count(page('<p>café cafe_x caf</p>'), 'caf', WORD), 1);
    assert.equal(count(page('<p>a-b a-bc</p>'), '-b', WORD), 1, 'only the word end of the query is checked');
  });
});

describe('findInSource: bounds', () => {
  test(`more than ${FIND_MATCHES_MAX} matches: capped`, () => {
    const result = findInSource(page(`<p>${'a '.repeat(FIND_MATCHES_MAX + 1)}</p>`), 'a', LOOSE);
    assert.equal(result.capped, true);
    assert.equal(result.matches.length, FIND_MATCHES_MAX);
    assert.equal(findInSource(page(`<p>${'a '.repeat(FIND_MATCHES_MAX)}</p>`), 'a', LOOSE).capped, false);
  });

  test('a near-2 MB screen with a hostile query finishes in bounded time', () => {
    const source = page(`<p>${'a'.repeat(1_900_000)}</p>`);
    const started = performance.now();
    assert.equal(count(source, `${'a'.repeat(FIND_TEXT_MAX - 1)}b`), 0);
    const words = findInSource(source, 'aa', WORD);
    assert.equal(words.matches.length, 0);
    assert.ok(performance.now() - started < 10_000, `took ${Math.round(performance.now() - started)} ms`);
  });

  test('a query or replacement past the cap, with controls, bidi or a lone surrogate is refused; whitespace alone is empty', () => {
    assert.equal(findTextProblem('x'.repeat(FIND_TEXT_MAX + 1), 'find'), 'long');
    assert.equal(findTextProblem('x'.repeat(1_000_000), 'replace'), 'long');
    assert.equal(findTextProblem('a\u0000b', 'replace'), 'characters');
    assert.equal(findTextProblem('a\nb', 'find'), 'characters');
    assert.equal(findTextProblem('a\u202eb', 'replace'), 'characters');
    assert.equal(findTextProblem('a\u2067b', 'find'), 'characters');
    assert.equal(findTextProblem('a\ud800b', 'replace'), 'characters');
    assert.equal(findTextProblem('  \t ', 'find'), 'empty');
    assert.equal(findTextProblem('', 'replace'), null, 'an empty replacement deletes');
    assert.equal(findTextProblem('Log\tin 😀 &<>"\'', 'replace'), null);
  });
});

describe('selectors and locks', () => {
  test('selectorsOf answers what targetSelector(stepsOfIndex()) answers, tables and depth included', () => {
    const deep = `${'<div>'.repeat(70)}x${'</div>'.repeat(70)}`;
    const source = page(`<main><p>a</p><p>b <b>c</b></p></main><table><tr><td>1</td></tr><tr><td>2</td></tr><tbody><tr><td>3</td></tr></tbody><tr><td>4</td></tr></table><section><div><span>z</span></div></section>${deep}`);
    const tree = scanHtml(source);
    const ours = selectorsOf(tree);
    let compared = 0;
    tree.elements.forEach((_, index) => {
      const steps = stepsOfIndex(tree, index);
      const theirs = steps === null ? null : targetSelector({ steps, id: null, className: '', textHead: '' });
      assert.equal(ours(index), theirs, `element ${index} (${tree.elements[index]?.tag})`);
      compared += 1;
    });
    assert.ok(compared > 80);
  });

  test('a lock covers the part and everything inside it, never a sibling that shares a prefix', () => {
    assert.equal(lockedBy('body > div:nth-of-type(1) > p:nth-of-type(2)', ['body > div:nth-of-type(1)']), true);
    assert.equal(lockedBy('body > div:nth-of-type(1)', ['body > div:nth-of-type(1)']), true);
    assert.equal(lockedBy('body > div:nth-of-type(10) > p:nth-of-type(1)', ['body > div:nth-of-type(1)']), false);
    assert.equal(lockedBy(null, ['body > div:nth-of-type(1)']), false);
    // A hand-written lock without a position never covers a custom element whose name starts the same way.
    assert.equal(lockedBy('body > div-card:nth-of-type(1)', ['body > div']), false);
  });

  test('a match in a locked part is listed as locked and Replace leaves it', () => {
    const source = page('<div><p>Sign in</p></div><p>Sign in</p>');
    const result = findInSource(source, 'Sign in', LOOSE, ['body > div:nth-of-type(1)']);
    assert.deepEqual(result.matches.map((one) => one.locked), [true, false]);
    const plan = planned(planReplace(source, 'Sign in', 'Log in', LOOSE, ['body > div:nth-of-type(1)']));
    assert.equal(plan.count, 1);
    assert.equal(plan.locked, 1);
    assert.equal(plan.text, page('<div><p>Sign in</p></div><p>Log in</p>'));
  });
});

describe('planReplace: written as text, re-scanned', () => {
  test('hostile replacements are written as text and read back as typed', () => {
    for (const replace of ['<script>alert(1)</script>', '</style><img src=x onerror=alert(1)>', '-->', '"quoted" \'single\'', 'Fish & chips', '&amp;', '<!--', ']]>', '</p></body>', 'x'.repeat(FIND_TEXT_MAX)]) {
      const source = page('<p>Sign in</p><p>Keep</p><script>var a = 1;</script>');
      const plan = planned(planReplace(source, 'Sign in', replace, LOOSE));
      assert.equal(plan.count, 1);
      const after = scanHtml(plan.text);
      const before = scanHtml(source);
      assert.deepEqual(after.elements.map((one) => one.tag), before.elements.map((one) => one.tag), `same elements for ${replace.slice(0, 30)}`);
      const p = after.elements.find((one) => one.tag === 'p');
      assert.ok(p);
      assert.equal(decodeText(plan.text, p.inner[0], p.inner[1])?.text, replace);
      assert.equal(plan.text.includes(`<p>${replace}</p>`), !/[&<>]/.test(replace), 'only & < > are escaped');
    }
  });

  test('only the matched runs change: CRLF, the BOM, entities and markup elsewhere stay byte for byte', () => {
    const source = `\ufeff<!doctype html>\r\n<html>\r\n<body>\r\n  <p class="a">Hello &amp; Sign in</p>\r\n  <p>Sign\r\n  in &copy;</p>\r\n</body>\r\n</html>\r\n`;
    const plan = planned(planReplace(source, 'sign in', 'Log in', LOOSE));
    assert.equal(plan.count, 2);
    assert.equal(plan.text, source.replace('Sign in', 'Log in').replace('Sign\r\n  in', 'Log in'));
    assert.ok(plan.text.startsWith('\ufeff'));
  });

  test('a replacement that would join an & or a < already in the text into markup is refused', () => {
    assert.equal(planReplace(page('<p>Q& A</p>'), ' A', 'amp;', LOOSE), 'not-exact');
    assert.equal(planReplace(page('<p>x < y</p>'), ' y', 'b', LOOSE), 'not-exact');
    assert.equal(planReplace(page('<p>x < y</p>'), ' y', '!-- z', LOOSE), 'not-exact');
    // Without the stray character the same replacements are fine.
    assert.equal(planned(planReplace(page('<p>Q A</p>'), ' A', 'amp;', LOOSE)).count, 1);
  });

  test('more than the cap, or past the file cap, is refused before anything is built', () => {
    assert.equal(planReplace(page(`<p>${'a '.repeat(FIND_MATCHES_MAX + 1)}</p>`), 'a', 'b', LOOSE), 'too-many');
    assert.equal(planReplace(page(`<p>${'a '.repeat(500)}</p>`), 'a', 'x'.repeat(FIND_TEXT_MAX), LOOSE), 'too-large');
    assert.ok(500 * FIND_TEXT_MAX > SOURCE_TEXT_MAX);
  });

  test('no match: nothing to write', () => {
    const source = page('<p>Hello</p>');
    assert.deepEqual(planReplace(source, 'Sign in', 'x', LOOSE), { text: source, count: 0, locked: 0, splices: [] });
  });

  test('an empty replacement empties the run, and the text node count holds', () => {
    const plan = planned(planReplace(page('<p>Sign in</p>'), 'Sign in', '', LOOSE));
    assert.equal(plan.text, page('<p></p>'));
  });
});

describe('planReplace with one place (`only`, the Replace button)', () => {
  const source = page('<div><p>Sign in</p></div><p>Sign in</p><p>Sign in now</p>');
  const lock = ['body > div:nth-of-type(1)'];

  test('replaces only the match at that position in findInSource order (locked ones counted), nothing else', () => {
    assert.equal(findInSource(source, 'Sign in', LOOSE, lock).matches.length, 3);
    const plan = planned(planReplace(source, 'Sign in', 'Log in', LOOSE, lock, 2));
    assert.equal(plan.count, 1);
    assert.equal(plan.locked, 0);
    assert.equal(plan.text, page('<div><p>Sign in</p></div><p>Sign in</p><p>Log in now</p>'));
    assert.equal(planned(planReplace(source, 'Sign in', 'Log in', LOOSE, lock, 1)).text, page('<div><p>Sign in</p></div><p>Log in</p><p>Sign in now</p>'));
  });

  test('a locked place is refused, a position past the end is missing', () => {
    assert.equal(planReplace(source, 'Sign in', 'Log in', LOOSE, lock, 0), 'locked');
    assert.equal(planReplace(source, 'Sign in', 'Log in', LOOSE, lock, 3), 'missing');
    assert.equal(planReplace(source, 'Nope', 'Log in', LOOSE, lock, 0), 'missing');
    for (const only of [-1, 1.5, Number.NaN, Number.MAX_VALUE]) assert.equal(planReplace(source, 'Sign in', 'Log in', LOOSE, lock, only), 'missing', String(only));
  });

  test('the one place is written as text and re-scanned too', () => {
    const plan = planned(planReplace(source, 'Sign in', '</p><script>x</script>', LOOSE, [], 0));
    assert.equal(plan.text, page('<div><p>&lt;/p&gt;&lt;script&gt;x&lt;/script&gt;</p></div><p>Sign in</p><p>Sign in now</p>'));
    assert.equal(planReplace(page('<p>Q& A</p><p>Q& A</p>'), ' A', 'amp;', LOOSE, [], 1), 'not-exact');
  });
});

describe('notes: plain text, line by line', () => {
  test('a match never spans a line break; the same rules', () => {
    assert.deepEqual(findInText('Sign\nin', 'Sign in', LOOSE).matches, []);
    assert.deepEqual(findInText('a Sign in\nSIGN  in', 'sign in', LOOSE).matches, [{ from: 2, to: 9 }, { from: 10, to: 18 }]);
    assert.deepEqual(replaceInText('Sign in <b>now</b>\nSign in', 'Sign in', 'Log in', LOOSE), { text: 'Log in <b>now</b>\nLog in', count: 2 });
    assert.equal(replaceInText('a '.repeat(FIND_MATCHES_MAX + 1), 'a', 'b', LOOSE), null);
  });
});
