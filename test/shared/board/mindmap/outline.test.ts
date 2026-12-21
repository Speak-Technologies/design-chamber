// The mind-map outline (AD-16): Markdown bullets out and back, special characters, text as data, hostile input.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { BOARD_MAP_DEPTH_MAX, BOARD_MAP_TOPICS_MAX, BOARD_TEXT_MAX } from '../../../../src/shared/limits.ts';
import { escapeOutline, fromOutline, OUTLINE_LINES_MAX, outlineLines, toOutline, unescapeOutline } from '../../../../src/shared/board/mindmap/outline.ts';
import { flattenTopics } from '../../../../src/shared/board/mindmap/tree.ts';
import { parseBoard } from '../../../../src/shared/board/parse.ts';
import type { Topic } from '../../../../src/shared/board/schema.ts';
import { board, int, page, pick, rng } from '../helpers.ts';
import { randomTree } from './fixtures.ts';

/** Topic words only, by shape: what a round trip must keep (ids are new). */
const words = (topic: Topic): string => {
  const text = typeof topic.text === 'string' ? topic.text : '';
  const kids = topic.children ?? [];
  return kids.length === 0 ? JSON.stringify(text) : `${JSON.stringify(text)}[${kids.map(words).join(',')}]`;
};

const SMALL: Topic = {
  id: 'r',
  text: 'Launch v2',
  children: [
    { id: 'a', text: 'Audience', children: [{ id: 'a1', text: 'Developers' }, { id: 'a2', text: 'Designers' }] },
    { id: 'b', text: 'Budget' },
  ],
};

describe('toOutline', () => {
  test('Markdown bullets, two spaces per level, the central topic first', () => {
    assert.equal(toOutline(SMALL), '- Launch v2\n  - Audience\n    - Developers\n    - Designers\n  - Budget\n');
  });

  test('escapes *, _, backticks, [, ] and the backslash; nothing else', () => {
    assert.equal(escapeOutline('a*b_c`d[e]f\\g'), 'a\\*b\\_c\\`d\\[e\\]f\\\\g');
    assert.equal(escapeOutline('plain: text, #1 & <b>'), 'plain: text, #1 & <b>');
    assert.equal(toOutline({ id: 'r', text: '**bold** and `code` and [link](x)' }), '- \\*\\*bold\\*\\* and \\`code\\` and \\[link\\](x)\n');
  });

  test('several lines of words continue under the bullet; rich text reads as its plain words; empty is a bare dash', () => {
    const rich = { blocks: [{ type: 'p', runs: [{ t: 'Hello ', b: true }, { t: 'world', i: true }] }, { type: 'li', runs: [{ t: 'second' }] }] } as never;
    const out = toOutline({ id: 'r', text: 'one\n\n  two  ', children: [{ id: 'x', text: rich }, { id: 'y', text: '' }] });
    assert.equal(out, '- one\n  two\n  - Hello world\n    second\n  -\n');
  });

  test('text is data: control and bidi characters are removed; a topic that looks like a command stays words', () => {
    const out = toOutline({ id: 'r', text: 'rm -rf /\u001b[31m ‮gnp.exe\u0000', children: [{ id: 'x', text: '- not a bullet\n# not a heading' }] });
    assert.ok(!/[\u0000-\u0008\u000b-\u001f‮]/.test(out));
    assert.equal(out, '- rm -rf /[31m gnp.exe\n  - - not a bullet\n    # not a heading\n'.replace('/[31m', '/\\[31m'));
  });

  test('bounded: topics past the cap, words past the cap and lines past the cap', () => {
    const wide: Topic = { id: 'r', text: 'R', children: Array.from({ length: 3_000 }, (_, n) => ({ id: `k${n}`, text: 'x' })) };
    assert.equal(toOutline(wide).split('\n').length - 1, BOARD_MAP_TOPICS_MAX);
    const result = outlineLines(wide);
    assert.equal(result.truncated, true);
    assert.equal(outlineLines({ id: 'r', text: 'y'.repeat(20_000) }).lines[0]?.text.length, BOARD_TEXT_MAX);
    const multi: Topic = { id: 'r', text: 'R', children: Array.from({ length: 400 }, (_, n) => ({ id: `k${n}`, text: Array.from({ length: 40 }, () => 'l').join('\n') })) };
    assert.equal(toOutline(multi).split('\n').length - 1, OUTLINE_LINES_MAX);
    assert.equal(toOutline(multi, { maxLines: 10 }).split('\n').length - 1, 10);
    assert.equal(toOutline(null), '');
  });

  test('never ends a cut on half of an emoji', () => {
    const lines = outlineLines({ id: 'r', text: '🙂'.repeat(10) }, { maxChars: 5 }).lines;
    assert.equal(lines[0]?.text, '🙂🙂');
  });
});

describe('outlineLines for the screen reader', () => {
  test('level, place among siblings, collapsed state and counts; hidden branches can be skipped', () => {
    const root: Topic = { ...SMALL, children: [{ ...(SMALL.children?.[0] as Topic), collapsed: true }, SMALL.children?.[1] as Topic] };
    const all = outlineLines(root).lines;
    assert.deepEqual(all.map((line) => [line.id, line.level, line.position, line.siblings]), [['r', 1, 1, 1], ['a', 2, 1, 2], ['a1', 3, 1, 2], ['a2', 3, 2, 2], ['b', 2, 2, 2]]);
    const a = all[1];
    assert.deepEqual([a?.collapsed, a?.children, a?.hidden], [true, 2, 2]);
    assert.deepEqual(outlineLines(root, { skipHidden: true }).lines.map((line) => line.id), ['r', 'a', 'b']);
  });
});

describe('fromOutline', () => {
  test('one top-level line is the central topic; indentation makes the levels', () => {
    const result = fromOutline('- Launch v2\n  - Audience\n    - Developers\n    - Designers\n  - Budget\n');
    assert.deepEqual(result.problems, []);
    assert.equal(words(result.root as Topic), words(SMALL));
    assert.equal(result.topics, 5);
    assert.deepEqual(flattenTopics(result.root).list.map((entry) => entry.id), ['t1', 't2', 't3', 't4', 't5']);
  });

  test('several top-level lines get a central topic of their own; a "# Title" is the central topic', () => {
    assert.equal(words(fromOutline('- One\n- Two\n  - Under').root as Topic), '"Mind map"["One","Two"["Under"]]');
    assert.equal(words(fromOutline('- One\n- Two', { rootText: 'Plan' }).root as Topic), '"Plan"["One","Two"]');
    assert.equal(words(fromOutline('# My ideas\n- One\n  - Two\n- Three').root as Topic), '"My ideas"["One"["Two"],"Three"]');
    assert.equal(words(fromOutline('## Heading ##\n- x').root as Topic), '"Heading"["x"]');
  });

  test('other bullet marks, numbers, tabs, plain lines, windows line ends and uneven indents', () => {
    assert.equal(words(fromOutline('* Top\n  + Two\n  1. Three\n  2) Four').root as Topic), '"Top"["Two","Three","Four"]');
    assert.equal(words(fromOutline('- Top\n\t- Tabbed\n\t\t- Deeper').root as Topic), '"Top"["Tabbed"["Deeper"]]');
    assert.equal(words(fromOutline('Top\n  child one\n  child two\n    grandchild').root as Topic), '"Top"["child one","child two"["grandchild"]]');
    assert.equal(words(fromOutline('- Top\r\n  - Child\r\n').root as Topic), '"Top"["Child"]');
    assert.equal(words(fromOutline('- Top\n      - Far in\n  - Back\n').root as Topic), '"Top"["Far in","Back"]');
    assert.equal(words(fromOutline('- A\n- B\n', {}).root as Topic), '"Mind map"["A","B"]');
  });

  test('lines under a bullet that have no bullet continue its words', () => {
    assert.equal(words(fromOutline('- Top\n  - First line\n    second line\n  - Next').root as Topic), '"Top"["First line\\nsecond line","Next"]');
  });

  test('escapes read back as the characters; foreign Markdown escapes work too', () => {
    assert.equal(unescapeOutline('a\\*b\\_c\\`d\\[e\\]f\\\\g\\!h'), 'a*b_c`d[e]f\\g!h');
    assert.equal(unescapeOutline('keeps \\n and a trailing \\'), 'keeps \\n and a trailing \\');
    assert.equal(words(fromOutline('- \\*star\\* [x] done').root as Topic), '"*star* [x] done"');
  });

  test('ids are new, unique, and avoid ids already on the board', () => {
    const result = fromOutline('- A\n  - B\n  - C', { idPrefix: 'mm', taken: (id) => id === 'mm2' || id === 'mm3_2' });
    assert.deepEqual(flattenTopics(result.root).list.map((entry) => entry.id), ['mm1', 'mm2_2', 'mm3']);
  });

  test('nothing to read: no root and a sentence', () => {
    for (const input of ['', '   \n\n', '﻿']) {
      const result = fromOutline(input);
      assert.equal(result.root, null);
      assert.deepEqual(result.problems, ['The outline has no lines to turn into topics.']);
    }
  });

  test('hostile: 3,001 lines keep 500 and say so; 40 levels keep 32 and say so; huge words are cut; controls are gone', () => {
    const many = fromOutline(`- Root\n${Array.from({ length: 3_000 }, (_, n) => `  - k${n}`).join('\n')}`);
    assert.equal(many.topics, BOARD_MAP_TOPICS_MAX);
    assert.deepEqual(many.problems, [`This outline has more than ${BOARD_MAP_TOPICS_MAX} topics, so 2,501 lines were left out.`]);
    assert.equal(flattenTopics(many.root).problems.length, 0);
    const deep = fromOutline(Array.from({ length: 40 }, (_, n) => `${'  '.repeat(n)}- level${n}`).join('\n'));
    assert.equal(flattenTopics(deep.root).list.length, BOARD_MAP_DEPTH_MAX);
    assert.deepEqual(deep.problems, [`This outline goes deeper than ${BOARD_MAP_DEPTH_MAX} levels, so 8 lines were left out.`]);
    const shifted = fromOutline(`- a\n- b\n${Array.from({ length: 40 }, (_, n) => `${'  '.repeat(n)}- d${n}`).join('\n')}`);
    assert.ok(flattenTopics(shifted.root).list.every((entry) => entry.depth <= BOARD_MAP_DEPTH_MAX), 'a central topic added on top still respects the cap');
    const huge = fromOutline(`- ${'w'.repeat(50_000)}`);
    assert.equal((huge.root?.text as string).length, BOARD_TEXT_MAX);
    assert.match(huge.problems[0] ?? '', /longer than 10,000 characters/);
    assert.ok(!/[\u0000-\u0008‮]/.test(JSON.stringify(fromOutline('- bad\u0000‮text').root)));
    assert.doesNotThrow(() => fromOutline('-'.repeat(100_000)));
    assert.doesNotThrow(() => fromOutline(Array.from({ length: 20_000 }, (_, n) => `${' '.repeat(n % 300)}- x`).join('\n')));
  });

  test('a 100 kB run of blanks inside a line is read at once, in a bullet and in a heading', () => {
    const gap = ' '.repeat(100_000);
    const started = performance.now();
    assert.equal((fromOutline(`- a${gap}b`).root?.text as string).length, 10_000);
    assert.equal(fromOutline(`#${gap}x`).root?.text, 'x');
    assert.equal((fromOutline(`# a${gap}b ##${gap}`).root?.text as string).length, 10_000);
    assert.equal(fromOutline(`- a${'\t'.repeat(100_000)}`).root?.text, 'a');
    // Milliseconds when linear; each of the first three alone took seconds before.
    assert.ok(performance.now() - started < 1_500, `${Math.round(performance.now() - started)} ms`);
  });

  test('a heading keeps hashes that are part of its words', () => {
    for (const [line, title] of [['# C#', 'C#'], ['# #', '#'], ['## a # b ##', 'a # b'], ['#  a  ##  ##', 'a  ##']] as const) {
      assert.equal(fromOutline(`${line}\n- x`).root?.text, title, line);
    }
    assert.equal(fromOutline('####### seven').root?.text, '####### seven');
  });

  test('a read outline is a map the board file accepts', () => {
    const result = fromOutline('# Plan\n- One\n  - Two\n- Three');
    const parsed = parseBoard(JSON.stringify(board([page('p1', [{ id: 'm', type: 'mindmap', root: result.root as never }])])));
    assert.equal(parsed.ok, true);
  });
});

describe('round trip', () => {
  test('fromOutline(toOutline(map)) keeps the words and the shape over seeded random maps, including awkward characters', () => {
    const nasty = ['plain', '*', '**bold**', '_under_', '`tick`', '[link](x)', 'a\\b', '\\*', 'back\\', '#hash', '1. numbered', '- dash', '+ plus', 'line one\nline two', '[ ] box', 'emoji 🙂', '東京', 'a * b * c', '  padded  '];
    for (let seed = 1; seed <= 200; seed += 1) {
      const random = rng(seed);
      const tree = randomTree(seed, int(random, 1, 40));
      // Give every topic nasty words (trimmed, the way an outline holds them).
      const walk = (topic: Topic): Topic => ({ ...topic, text: pick(random, nasty), ...(topic.children === undefined ? {} : { children: topic.children.map(walk) }) });
      const source = walk(tree);
      const once = fromOutline(toOutline(source));
      assert.deepEqual(once.problems, [], `seed ${seed}`);
      const expected = (topic: Topic): Topic => ({ ...topic, text: (topic.text as string).split('\n').map((line) => line.trim()).filter((line) => line !== '').join('\n'), ...(topic.children === undefined ? {} : { children: topic.children.map(expected) }) });
      // A single topic outline reads back as itself; so does any tree with one central topic.
      assert.equal(words(once.root as Topic), words(expected(source)), `seed ${seed}`);
      // And writing what was read gives the same text.
      assert.equal(toOutline(once.root), toOutline(source), `seed ${seed}`);
    }
  });

  test('special characters survive in each position', () => {
    for (const text of ['*', '_', '`', '[', ']', '\\', '\\*', '**', '__', '[x](y)', '`a*b_c`', '*\\*']) {
      const result = fromOutline(toOutline({ id: 'r', text: 'R', children: [{ id: 'a', text }] }));
      assert.equal((result.root?.children?.[0]?.text as string), text, JSON.stringify(text));
    }
  });
});
