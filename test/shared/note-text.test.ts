// Note text (AD-C6): the output is a block tree of data. Mutations tried: allow a javascript: scheme in
// noteLinkUrl, remove the NOTE_PARSE_MAX cut, remove control-character stripping.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  cleanNoteText,
  NOTE_BLOCKS_MAX,
  NOTE_LINK_TEXT_MAX,
  NOTE_LIST_ITEMS_MAX,
  NOTE_PARSE_MAX,
  NOTE_RUNS_MAX,
  parseNoteText,
  type NoteBlock,
  type NoteRun,
} from '../../src/shared/note-text.ts';

const runsOf = (tree: { blocks: NoteBlock[] }): NoteRun[] =>
  tree.blocks.flatMap((block) => (block.kind === 'paragraph' ? block.runs : block.items.flat()));

const BAD_CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/;

/** Every string the tree holds. */
const allText = (tree: { blocks: NoteBlock[] }): string[] => runsOf(tree).flatMap((run) => (run.kind === 'break' ? [] : run.kind === 'link' ? [run.text, run.url] : [run.text]));

/** The tree has only the fixed vocabulary and nothing a renderer could mistake for a tag name or an attribute. */
const assertShape = (tree: { blocks: NoteBlock[]; truncated: boolean }): void => {
  assert.deepEqual(Object.keys(tree).sort(), ['blocks', 'truncated']);
  assert.ok(tree.blocks.length <= NOTE_BLOCKS_MAX);
  assert.ok(runsOf(tree).length <= NOTE_RUNS_MAX + NOTE_LIST_ITEMS_MAX * NOTE_BLOCKS_MAX);
  for (const block of tree.blocks) {
    assert.ok(block.kind === 'paragraph' || block.kind === 'list');
    if (block.kind === 'list') assert.ok(block.items.length >= 1 && block.items.length <= NOTE_LIST_ITEMS_MAX);
  }
  for (const run of runsOf(tree)) {
    assert.ok(['text', 'code', 'link', 'break'].includes(run.kind));
    if (run.kind === 'link') assert.match(run.url, /^https?:\/\/[^\s]+$/i);
  }
  for (const text of allText(tree)) assert.doesNotMatch(text, BAD_CONTROL);
};

test('plain text is one paragraph with one text run', () => {
  assert.deepEqual(parseNoteText('Hello there'), { blocks: [{ kind: 'paragraph', runs: [{ kind: 'text', text: 'Hello there' }] }], truncated: false });
});

test('blank input and a non-string give no blocks', () => {
  assert.deepEqual(parseNoteText(''), { blocks: [], truncated: false });
  assert.deepEqual(parseNoteText('  \n \n'), { blocks: [], truncated: false });
  assert.deepEqual(parseNoteText(42 as unknown as string), { blocks: [], truncated: false });
});

test('paragraphs split on a blank line, a single line break is a break run', () => {
  const tree = parseNoteText('one\ntwo\n\nthree');
  assert.deepEqual(tree.blocks, [
    { kind: 'paragraph', runs: [{ kind: 'text', text: 'one' }, { kind: 'break' }, { kind: 'text', text: 'two' }] },
    { kind: 'paragraph', runs: [{ kind: 'text', text: 'three' }] },
  ]);
});

test('bold, italic, code and a link', () => {
  const tree = parseNoteText('a **b** _c_ *d* `e` [f](https://example.com/x)');
  assert.deepEqual(runsOf(tree), [
    { kind: 'text', text: 'a ' },
    { kind: 'text', text: 'b', bold: true },
    { kind: 'text', text: ' ' },
    { kind: 'text', text: 'c', italic: true },
    { kind: 'text', text: ' ' },
    { kind: 'text', text: 'd', italic: true },
    { kind: 'text', text: ' ' },
    { kind: 'code', text: 'e' },
    { kind: 'text', text: ' ' },
    { kind: 'link', text: 'f', url: 'https://example.com/x' },
  ]);
});

test('bold and italic can share a stretch, code holds no markup', () => {
  assert.deepEqual(runsOf(parseNoteText('**a *b* c**')), [
    { kind: 'text', text: 'a ', bold: true },
    { kind: 'text', text: 'b', bold: true, italic: true },
    { kind: 'text', text: ' c', bold: true },
  ]);
  assert.deepEqual(runsOf(parseNoteText('`**x** [y](https://a.co)`')), [{ kind: 'code', text: '**x** [y](https://a.co)' }]);
});

test('unclosed or stray markers stay as written, snake_case is not italic', () => {
  assert.deepEqual(runsOf(parseNoteText('**open and 2 * 3 and snake_case_name')), [{ kind: 'text', text: '**open and 2 * 3 and snake_case_name' }]);
  assert.deepEqual(runsOf(parseNoteText('a ` b')), [{ kind: 'text', text: 'a ` b' }]);
  assert.deepEqual(runsOf(parseNoteText('[x](https://a.co')), [{ kind: 'text', text: '[x](https://a.co' }]);
});

test('lists: bullets, numbers, a change of kind starts a new list, items are flat', () => {
  const tree = parseNoteText('- one\n- **two**\n1. three\n2) four\n\n  - not nested');
  assert.equal(tree.blocks.length, 3);
  assert.deepEqual(tree.blocks[0], { kind: 'list', ordered: false, items: [[{ kind: 'text', text: 'one' }], [{ kind: 'text', text: 'two', bold: true }]] });
  assert.equal(tree.blocks[1]?.kind === 'list' && tree.blocks[1].ordered, true);
  assert.equal(tree.blocks[2]?.kind, 'list');
});

test('a list item is capped and the note says it was cut', () => {
  const tree = parseNoteText(Array.from({ length: 60 }, (_, i) => `- item ${i}`).join('\n'));
  const list = tree.blocks[0];
  assert.equal(list?.kind === 'list' && list.items.length, NOTE_LIST_ITEMS_MAX);
  assert.equal(tree.truncated, true);
});

test('links: only http and https become links, the rest stays written text', () => {
  for (const url of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,hi', 'file:///etc/passwd', 'mailto:a@b.co', '/relative', '//evil.example', 'vbscript:x']) {
    const tree = parseNoteText(`[click](${url})`);
    assert.ok(!runsOf(tree).some((run) => run.kind === 'link'), url);
    assert.equal(allText(tree).join(''), `[click](${url})`);
  }
  assert.ok(runsOf(parseNoteText('[a](http://example.com)')).some((run) => run.kind === 'link'));
});

test('link text is cut at NOTE_LINK_TEXT_MAX', () => {
  const link = runsOf(parseNoteText(`[${'x'.repeat(900)}](https://example.com)`)).find((run) => run.kind === 'link');
  assert.equal(link?.kind === 'link' && link.text.length, NOTE_LINK_TEXT_MAX);
});

test('HTML-looking input is plain text, kept as characters', () => {
  const html = '<script>alert(1)</script><img src=x onerror=alert(1)> <b>x</b> &lt;i&gt; &#x3C;';
  const tree = parseNoteText(html);
  assertShape(tree);
  assert.equal(tree.blocks.length, 1);
  assert.deepEqual(runsOf(tree), [{ kind: 'text', text: html }]);
});

test('control, invisible and bidi characters and lone surrogates are removed, the line break stays', () => {
  const dirty = 'a\u0000b\u0007c‮d​e⁦f﻿g\u007fh\u0085i\ud800j\tk\r\nl';
  const tree = parseNoteText(dirty);
  assertShape(tree);
  assert.equal(cleanNoteText(dirty), 'abcdefgh\ni' + 'j k\nl');
  assert.deepEqual(runsOf(tree).filter((run) => run.kind !== 'break').map((run) => run.kind === 'text' && run.text), ['abcdefgh', 'ij k', 'l']);
});

test('a control character cannot split a scheme into a link or hide inside a url', () => {
  const tree = parseNoteText('[x](https://exa\u0000mple.com) [y](java​script:alert(1))');
  assertShape(tree);
  const links = runsOf(tree).filter((run) => run.kind === 'link');
  assert.deepEqual(links.map((run) => run.kind === 'link' && run.url), ['https://example.com']);
});

test('a 100 KB string is cut to NOTE_PARSE_MAX and says so', () => {
  const started = Date.now();
  const tree = parseNoteText('word '.repeat(20_000));
  assert.ok(Date.now() - started < 200);
  assert.equal(tree.truncated, true);
  assert.ok(allText(tree).join('').length <= NOTE_PARSE_MAX);
});

test('hostile shapes finish fast and stay inside the caps', () => {
  const inputs = [
    '*'.repeat(100_000),
    '_ '.repeat(50_000),
    '**a'.repeat(30_000),
    '['.repeat(100_000),
    '[a](' + 'b'.repeat(100_000),
    '`'.repeat(100_000),
    '- '.repeat(50_000),
    '\n'.repeat(100_000),
    '- a\n'.repeat(30_000),
    '[x](https://a.co)'.repeat(10_000),
    '**_**_**_'.repeat(10_000),
    '> '.repeat(50_000),
    '1. '.repeat(40_000),
  ];
  for (const input of inputs) {
    const started = Date.now();
    const tree = parseNoteText(input);
    assert.ok(Date.now() - started < 250, `${input.slice(0, 12)} took ${Date.now() - started} ms`);
    assertShape(tree);
  }
  // Inside the parse cap the quadratic shapes are still fast and bounded.
  for (const input of ['*_'.repeat(1_000), '[a](b'.repeat(400), '**a'.repeat(660), '`a'.repeat(1_000)]) {
    const started = Date.now();
    assertShape(parseNoteText(input));
    assert.ok(Date.now() - started < 100);
  }
});

test('deep nesting of markers and lines is flat data', () => {
  const tree = parseNoteText('**'.repeat(500) + 'x' + '*'.repeat(499) + '\n' + '  '.repeat(500) + '- deep');
  assertShape(tree);
  const depth = (value: unknown): number => (Array.isArray(value) ? 1 + Math.max(0, ...value.map(depth)) : value !== null && typeof value === 'object' ? 1 + Math.max(0, ...Object.values(value).map(depth)) : 0);
  assert.ok(depth(tree) <= 6, `depth ${depth(tree)}`);
});

test('the block cap cuts the rest and says so', () => {
  const tree = parseNoteText(Array.from({ length: 200 }, (_, i) => `p${i}`).join('\n\n'));
  assert.equal(tree.blocks.length, NOTE_BLOCKS_MAX);
  assert.equal(tree.truncated, true);
});

test('the run cap stops a note of many runs', () => {
  const tree = parseNoteText('`a`'.repeat(NOTE_PARSE_MAX / 3));
  assert.ok(runsOf(tree).length <= NOTE_RUNS_MAX);
  assert.equal(tree.truncated, true);
});

test('fuzz: whatever the input, the tree is data of the fixed shape and every link is http or https', () => {
  let seed = 99;
  const rand = (n: number): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % n;
  };
  const pieces = ['**', '*', '_', '__', '`', '[', ']', '(', ')', '](', 'https://a.co', 'javascript:', 'data:', 'file:', '<', '>', '&', '"', "'", '\n', '\n\n', '- ', '1. ', ' ', 'x', 'word', '\u0000', '‮', '​', '\ud800', '\t', '<script>', 'onerror='];
  for (let run = 0; run < 1500; run += 1) {
    let input = '';
    for (let n = rand(60) + 1; n > 0; n -= 1) input += pieces[rand(pieces.length)];
    assertShape(parseNoteText(input));
  }
});

test('the output is JSON-clean data: no functions, no prototype tricks', () => {
  const tree = parseNoteText('**a** __proto__ [x](https://a.co) constructor');
  assert.deepEqual(JSON.parse(JSON.stringify(tree)), tree);
});
