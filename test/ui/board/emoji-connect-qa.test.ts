// QA regression tests for PR 6b (emoji picker, Connect to…): hostile `char` values in an `emoji` item read from disk
// never become markup in the SVG the checks and thumbnails are drawn from and stay bounded; every emoji of the bundled
// list, in every skin tone, is one the place op accepts; what host storage holds for recents is checked; a hostile
// search query is literal and cheap; Connect to…'s keyboard order on a 3,000 item page leaves out what is already joined.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseBoard } from '../../../src/shared/board/parse.ts';
import { buildScene } from '../../../src/shared/board/scene/build.ts';
import { sceneToSvg } from '../../../src/shared/board/scene/svg-backend.ts';
import { checkTarget, pickOrder } from '../../../src/ui/model/board/connect-pick-model.ts';
import { SKIN_TONES, emojiList, newEmojiOps, readRecents, searchEmoji, withTone } from '../../../src/ui/model/board/emoji-model.ts';
import { TEST_LOOK } from '../../shared/board/scene-fixtures.ts';
import { page } from '../../shared/board/helpers.ts';

const hostile: [string, unknown][] = [
  ['a 100,000 character string', 'x'.repeat(100_000)],
  ['markup', '<img src=x onerror=alert(1)>'],
  ['a NUL', 'a\u0000b'],
  ['bidi overrides', '‮evil‬'],
  ['a 1,000 code point joiner chain', Array.from({ length: 1000 }, () => '\u{1F468}').join('‍')],
  ['a lone high surrogate', '\uD83D'],
  ['surrogates the wrong way round', '\uDE00\uD83D'],
  ['a plain word', 'hello'],
  ['empty', ''],
  ['a number', 42],
  ['an object', { a: 1 }],
  ['entities', '&amp;<'],
  ['a CDATA end', ']]><script>'],
];

test('a hostile emoji char from disk never becomes markup in the scene SVG and stays bounded', () => {
  for (const [name, char] of hostile) {
    const text = JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'P', items: [{ id: 'e1', type: 'emoji', char, x: 0, y: 0, w: 64, h: 64 }] }] });
    const result = parseBoard(text);
    if (!result.ok) continue; // refused as a whole: nothing is drawn
    const svg = sceneToSvg(buildScene(result.board, 'pg_1', null, TEST_LOOK), new Map(), new Map(), {});
    assert.doesNotMatch(svg, /<img|<script|onerror/i, name);
    assert.ok(svg.length < 20_000, `${name}: the SVG is ${svg.length} characters`);
    assert.ok(!svg.includes('\u0000'), `${name}: a NUL reached the SVG`);
  }
});

test('every bundled emoji, in every skin tone, is one the place op accepts', () => {
  const refused: string[] = [];
  for (const entry of emojiList()) {
    for (const tone of SKIN_TONES) {
      const char = withTone(entry, tone.id);
      if (newEmojiOps(page('pg_1', []), char, { x: 0, y: 0 }, [], () => false) === null) refused.push(`${entry.name} in tone ${tone.id}`);
    }
  }
  assert.equal(refused.length, 0, refused.slice(0, 5).join(', '));
});

test('recents from host storage: 10,000 entries, junk and markup are cut to what this build knows', () => {
  assert.deepEqual(readRecents(Array.from({ length: 10_000 }, () => '\u{1F600}')), ['\u{1F600}']);
  assert.deepEqual(readRecents('{not json'), []);
  assert.deepEqual(readRecents({ length: 5, 0: '\u{1F600}' }), []);
  assert.deepEqual(readRecents([null, 1, {}, '<b>', 'grinning face', '\u{1F600}']), ['\u{1F600}']);
});

test('a hostile search query is literal and answers at once', () => {
  for (const query of ['.*', '[', '\\', '$^', '(?:', '<img src=x>', '   ', 'a'.repeat(100_000), '‮'.repeat(500)]) {
    const start = performance.now();
    const hits = searchEmoji(query);
    assert.ok(performance.now() - start < 100, JSON.stringify(query.slice(0, 10)));
    assert.ok(hits.every((hit) => !/[<>]/.test(hit.char)));
  }
  assert.equal(searchEmoji('.*').length, 0, 'no regular expression');
});

test('Connect to… on a 3,000 item page: the order leaves out the start and what it already joins, every entry is pickable', () => {
  const items: Record<string, unknown>[] = [];
  for (let i = 0; i < 2700; i += 1) items.push({ id: `s${i}`, type: 'sticky', x: (i % 60) * 220, y: Math.floor(i / 60) * 220, w: 200, h: 200, text: `n${i}`, color: 'yellow' });
  for (let i = 0; i < 300; i += 1) items.push({ id: `c${i}`, type: 'connector', from: { item: 's0' }, to: { item: `s${i + 1}` } });
  const pg = page('pg_1', items);
  const order = pickOrder(pg, 's0');
  assert.equal(order.length, 2700 - 1 - 300);
  assert.ok(!order.includes('s0') && !order.includes('s1') && !order.includes('s300') && order.includes('s301'));
  for (const id of order.slice(0, 50)) assert.ok(checkTarget(pg, 's0', id).ok, id);
});
