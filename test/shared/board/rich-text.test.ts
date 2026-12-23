// The rich text model (whiteboard technical design AD-15, §12 item 3): marks, blocks, Markdown shortcuts, clipping,
// plain text, and the one link rule.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  applyMark,
  clipRuns,
  fromBlocks,
  hasMark,
  indentBlocks,
  markdownShortcut,
  runsToPlain,
  safeLink,
  setLink,
  textSize,
  toBlocks,
  toggleBlock,
  toggleMark,
} from '../../../src/shared/board/rich-text.ts';
import type { RichText } from '../../../src/shared/board/schema.ts';

const rich = (...blocks: { type: string; runs: Record<string, unknown>[] }[]): RichText => ({ blocks }) as RichText;
const blocksOf = (value: RichText): unknown => (typeof value === 'string' ? value : value.blocks);

describe('safeLink', () => {
  test('keeps http, https and board links only', () => {
    for (const ok of ['https://example.com', 'http://example.com/a?b=c#d', '#page:p_1', '#item:st-8f2k']) assert.equal(safeLink(ok), ok);
    const bad = [
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'data:text/html,<script>',
      'file:///etc/passwd',
      'blob:https://x/y',
      'vbscript:x',
      '//example.com',
      '/relative',
      'https://user:pass@example.com',
      'https://exa mple.com',
      `https://example.com/${String.fromCharCode(0x202e)}`,
      '#page:',
      '#item:has space',
      '#other:x',
      `https://${'a'.repeat(3000)}.com`,
      '',
      42,
    ];
    for (const href of bad) assert.equal(safeLink(href), null, String(href));
  });
});

describe('marks', () => {
  test('applyMark splits runs at the range and merges back when cleared', () => {
    const bold = applyMark('hello world', { start: 0, end: 5 }, 'b', true);
    assert.deepEqual(blocksOf(bold), [{ type: 'p', runs: [{ t: 'hello', b: true }, { t: ' world' }] }]);
    assert.equal(hasMark(bold, { start: 0, end: 5 }, 'b'), true);
    assert.equal(hasMark(bold, { start: 0, end: 6 }, 'b'), false);
    const plain = applyMark(bold, { start: 0, end: 11 }, 'b', false);
    assert.equal(plain, 'hello world', 'back to a plain string once nothing needs blocks');
  });

  test('toggleMark across blocks, offsets counting the line break', () => {
    const value = toggleMark('ab\ncd', { start: 1, end: 4 }, 'i');
    assert.deepEqual(blocksOf(value), [
      { type: 'p', runs: [{ t: 'a' }, { t: 'b', i: true }] },
      { type: 'p', runs: [{ t: 'c', i: true }, { t: 'd' }] },
    ]);
    assert.equal(runsToPlain(value), 'ab\ncd');
  });

  test('a split run keeps its unknown keys on both halves', () => {
    const value = applyMark(rich({ type: 'p', runs: [{ t: 'abcd', glow: 2 }] }), { start: 1, end: 3 }, 'u', true);
    assert.deepEqual(blocksOf(value), [{ type: 'p', runs: [{ t: 'a', glow: 2 }, { t: 'bc', glow: 2, u: true }, { t: 'd', glow: 2 }] }]);
  });

  test('never splits a surrogate pair', () => {
    const value = applyMark('a🙂b', { start: 2, end: 4 }, 'b', true);
    assert.deepEqual(blocksOf(value), [{ type: 'p', runs: [{ t: 'a' }, { t: '🙂b', b: true }] }]);
  });

  test('setLink accepts safe links only', () => {
    assert.equal(setLink('click me', { start: 0, end: 5 }, 'javascript:alert(1)'), null);
    const linked = setLink('click me', { start: 0, end: 5 }, 'https://example.com');
    assert.ok(linked !== null);
    assert.deepEqual(blocksOf(linked), [{ type: 'p', runs: [{ t: 'click', link: 'https://example.com' }, { t: ' me' }] }]);
  });
});

describe('blocks', () => {
  test('toggleBlock turns touched lines into a list and back', () => {
    const list = toggleBlock('one\ntwo\nthree', { start: 1, end: 5 }, 'li');
    assert.deepEqual((blocksOf(list) as { type: string }[]).map((block) => block.type), ['li', 'li', 'p']);
    const back = toggleBlock(list, { start: 1, end: 5 }, 'li');
    assert.equal(back, 'one\ntwo\nthree');
    const check = toggleBlock('task', { start: 0, end: 0 }, 'check');
    assert.deepEqual(blocksOf(check), [{ type: 'check', runs: [{ t: 'task' }], checked: false }]);
  });

  test('indent stays within 0 to 4 and never on paragraphs', () => {
    let value = toggleBlock('a', { start: 0, end: 0 }, 'li');
    for (let n = 0; n < 9; n += 1) value = indentBlocks(value, { start: 0, end: 0 }, 1);
    assert.equal((blocksOf(value) as { indent?: number }[])[0]?.indent, 4);
    assert.equal(indentBlocks('a', { start: 0, end: 0 }, 1), 'a');
  });

  test('plain strings stay plain when nothing needs blocks', () => {
    assert.equal(fromBlocks(toBlocks('a\nb'), 'x'), 'a\nb');
    assert.equal(runsToPlain(rich({ type: 'li', runs: [{ t: 'x' }] }, { type: 'p', runs: [] })), 'x\n');
  });
});

describe('markdownShortcut', () => {
  test('list, numbered list and checklist at the start of a paragraph', () => {
    const li = markdownShortcut('- ', 2);
    assert.deepEqual(li && blocksOf(li.text), [{ type: 'li', runs: [] }]);
    assert.equal(li?.caret, 0);
    const oli = markdownShortcut('12. ', 4);
    assert.deepEqual(oli && blocksOf(oli.text), [{ type: 'oli', runs: [] }]);
    const check = markdownShortcut('[] ', 3);
    assert.deepEqual(check && blocksOf(check.text), [{ type: 'check', runs: [], checked: false }]);
    const done = markdownShortcut('x\n[x] ', 6);
    assert.deepEqual(done && blocksOf(done.text), [{ type: 'p', runs: [{ t: 'x' }] }, { type: 'check', runs: [], checked: true }]);
    assert.equal(markdownShortcut('a - ', 4), null);
  });

  test('bold and code right before the caret', () => {
    const bold = markdownShortcut('say **hi**', 10);
    assert.deepEqual(bold && blocksOf(bold.text), [{ type: 'p', runs: [{ t: 'say ' }, { t: 'hi', b: true }] }]);
    assert.equal(bold?.caret, 6);
    const code = markdownShortcut('run `ls` now', 8);
    assert.deepEqual(code && blocksOf(code.text), [{ type: 'p', runs: [{ t: 'run ' }, { t: 'ls', code: true }, { t: ' now' }] }]);
    assert.equal(code?.caret, 6);
    assert.equal(markdownShortcut('a ** b', 6), null);
  });
});

describe('clipRuns and textSize', () => {
  test('clips plain and rich text to the caps without splitting characters', () => {
    assert.equal(clipRuns('abcdef', 3), 'abc');
    assert.equal(clipRuns('ab🙂', 3), 'ab');
    const value = rich({ type: 'p', runs: [{ t: 'abc' }, { t: 'def', b: true }] }, { type: 'p', runs: [{ t: 'ghi' }] });
    assert.deepEqual(blocksOf(clipRuns(value, 4)), [{ type: 'p', runs: [{ t: 'abc' }, { t: 'd', b: true }] }]);
    assert.equal(clipRuns(value, 100, 1), 'abc');
    assert.equal(clipRuns(value, 100), value);
    assert.deepEqual(textSize(value), { chars: 10, runs: 3 });
  });
});
