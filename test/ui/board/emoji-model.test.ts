// The emoji picker's view model (requirement spec "Stickers and emoji"): the bundled list's shape and size budget, search
// (literal, accent and case blind, capped, hostile queries), skin tones, recents kept in storage, the virtual grid's rows
// and keys, and the `add` that places an emoji (an existing `emoji` item: no new kind, nothing an older build can't read).
// Mutations that must turn it red (each was run): the size budget raised past 150 KB; a duplicate emoji in the list; the
// query cap removed (a 100,000 character query took seconds); the query read as a regular expression (".*" matching all);
// accents not stripped ("pinata"); a name match ranked below a search word match ("sun"); the tone modifier put after the
// whole sequence; a tone applied to an emoji that has none; recents not de-duplicated or not capped; a saved tone of 9
// accepted; the grid rendering more than RENDER_MAX cells; Down on the last row going past the end; an emoji placed on
// top of the last one at the same spot; a text that is not an emoji accepted by `newEmojiOps`.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { applyOps } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { buildScene } from '../../../src/shared/board/scene/build.ts';
import { sceneToSvg } from '../../../src/shared/board/scene/svg-backend.ts';
import type { BoardPage } from '../../../src/shared/board/schema.ts';
import {
  EMOJI_CHAR_MAX,
  EMOJI_GROUPS,
  EMOJI_SIZE,
  OVERSCAN_ROWS,
  QUERY_MAX,
  RECENTS_MAX,
  RENDER_MAX,
  RESULTS_MAX,
  SKIN_TONES,
  columnsFor,
  drawable,
  emojiList,
  emojiOfGroup,
  emptySearchSentence,
  lookupEmoji,
  moveCell,
  newEmojiOps,
  newReleases,
  normalise,
  pushRecent,
  queryWords,
  readRecents,
  readTone,
  rowCountOf,
  searchEmoji,
  visibleRows,
  withTone,
  type GridKey,
} from '../../../src/ui/model/board/emoji-model.ts';
import type { ToolItem } from '../../../src/ui/model/board/tools/create.ts';
import { TEST_LOOK, boardOf } from '../../shared/board/scene-fixtures.ts';
import { board, page } from '../../shared/board/helpers.ts';

const DATA_FILE = fileURLToPath(new URL('../../../src/ui/whiteboard/emoji/emoji-data.generated.ts', import.meta.url));
const byName = (name: string) => emojiList().find((entry) => entry.name === name);
const names = (query: string, limit = 10): string[] => searchEmoji(query, emojiList(), limit).map((entry) => entry.name);

describe('the bundled list', () => {
  const list = emojiList();

  test('is the full standard set, in nine groups, each with emoji', () => {
    assert.ok(list.length >= 1500 && list.length <= 2200, `${list.length} emoji`);
    assert.equal(EMOJI_GROUPS.length, 9);
    for (const group of EMOJI_GROUPS) assert.ok(emojiOfGroup(group.id).length > 0, `${group.label} has emoji`);
  });

  test('every entry has a character, a name and a group; none repeats', () => {
    const seen = new Set<string>();
    for (const entry of list) {
      assert.ok(entry.char.length > 0, 'a character');
      assert.ok(entry.name.length > 0, `${entry.char} has a name`);
      assert.ok(entry.group >= 0 && entry.group < EMOJI_GROUPS.length, `${entry.name} has a group`);
      assert.doesNotMatch(entry.name + entry.words, /[\t\n\r—]/, `${entry.name}: no tab, line break or em dash`);
      assert.ok(!seen.has(entry.char), `${entry.name} appears once`);
      seen.add(entry.char);
    }
  });

  test('is small: the data file stays under 150 KB', () => {
    const bytes = readFileSync(DATA_FILE).byteLength;
    assert.ok(bytes < 150_000, `the data file is ${bytes} bytes`);
  });

  test('no emoji, in any tone, is longer than the scene draws (16 units)', () => {
    for (const entry of list) {
      assert.ok(entry.char.length <= EMOJI_CHAR_MAX, `${entry.name} is ${entry.char.length} long`);
      for (const tone of [1, 2, 3, 4, 5]) assert.ok(withTone(entry, tone).length <= EMOJI_CHAR_MAX, `${entry.name} in tone ${tone}`);
    }
  });

  test('every emoji is found again by its own character, with or without a tone', () => {
    for (const entry of list) {
      assert.equal(lookupEmoji(entry.char)?.name, entry.name, entry.name);
      assert.equal(lookupEmoji(withTone(entry, 3))?.name, entry.name, `${entry.name} in a tone`);
    }
    assert.equal(lookupEmoji('<script>'), null);
    assert.equal(lookupEmoji(''), null);
    assert.equal(lookupEmoji('x'.repeat(100)), null);
  });

  test('the newer releases are flagged, and the older ones are not', () => {
    const releases = newReleases(list);
    assert.ok(releases.length >= 3 && releases.every((release) => release >= 13), releases.join(','));
    assert.equal(byName('grinning face')?.version, null);
    assert.deepEqual(
      drawable(list, () => true).length,
      list.length,
    );
    const without = drawable(list, (release) => release < releases[0]!);
    assert.ok(without.length < list.length && without.every((entry) => entry.version !== releases[0]));
  });
});

describe('skin tones', () => {
  test('the modifier goes after the first character, and the variation selector goes', () => {
    assert.equal(withTone({ char: '\u{1F44B}', tone: true }, 3), '\u{1F44B}\u{1F3FD}');
    assert.equal(withTone({ char: '\u{1F3CB}️', tone: true }, 5), '\u{1F3CB}\u{1F3FF}');
    assert.equal(withTone({ char: '\u{1F3C3}‍♂️', tone: true }, 2), '\u{1F3C3}\u{1F3FC}‍♂️');
  });

  test('an emoji without tones, tone 0 and a tone that does not exist stay as they are', () => {
    assert.equal(withTone({ char: '\u{1F600}', tone: false }, 3), '\u{1F600}');
    assert.equal(withTone({ char: '\u{1F44B}', tone: true }, 0), '\u{1F44B}');
    assert.equal(withTone({ char: '\u{1F44B}', tone: true }, 9), '\u{1F44B}');
    assert.equal(withTone({ char: '\u{1F44B}', tone: true }, -1), '\u{1F44B}');
  });

  test('about three hundred emoji take a tone, never a face or a flag', () => {
    const toned = emojiList().filter((entry) => entry.tone);
    assert.ok(toned.length > 200 && toned.length < 450, `${toned.length}`);
    assert.ok(!byName('grinning face')?.tone);
    assert.ok(byName('waving hand')?.tone);
    assert.ok(toned.every((entry) => entry.group === 1 || entry.group === 6 || entry.group === 0 || entry.group === 4 || entry.group === 5 || entry.group === 7 || entry.group === 8), 'in the groups people live in');
    for (const entry of toned) assert.ok(withTone(entry, 1).includes('\u{1F3FB}'), entry.name);
  });

  test('the five tones and the default are named', () => {
    assert.equal(SKIN_TONES.length, 6);
    assert.deepEqual(SKIN_TONES.map((tone) => tone.id), [0, 1, 2, 3, 4, 5]);
    assert.ok(SKIN_TONES.every((tone) => tone.label.length > 0));
  });

  test('a saved tone is a whole number 0 to 5, else the default', () => {
    for (const good of [0, 1, 3, 5]) assert.equal(readTone(good), good);
    for (const bad of [6, 9, -1, 2.5, '3', NaN, null, undefined, {}, [], Infinity]) assert.equal(readTone(bad), 0);
  });
});

describe('search', () => {
  test('finds by name and by search word, best match first', () => {
    assert.equal(names('thumbs up')[0], 'thumbs up');
    assert.ok(names('red heart').includes('red heart'));
    assert.equal(names('sun')[0], 'sun', 'the name that is the query beats names that only start with it');
    assert.ok(names('smile', 40).some((name) => name.includes('smil')));
    assert.ok(searchEmoji('earth').some((entry) => entry.name.startsWith('globe')), 'a search word');
  });

  test('is blind to case, accents, curly quotes and the order of the words', () => {
    assert.deepEqual(names('HEART'), names('heart'));
    assert.ok(names('pinata').includes('piñata'), 'an accent in the name is not needed in the query');
    assert.deepEqual(names('pin\u0303ata'), names('pinata'));
    assert.deepEqual(names('heart red', 50).sort(), names('red heart', 50).sort());
    assert.ok(searchEmoji("men's room").length > 0 && searchEmoji('men’s room').length > 0);
    assert.deepEqual(names('café'), names('cafe'));
    assert.deepEqual(names('héart'), names('heart'));
  });

  test('is literal: no regular expression, so a pattern finds nothing', () => {
    for (const pattern of ['.*', '.+', '[a-z]+', '(heart|star)', '^face', 'heart$', '\\w', '[', '?', 'a{1,2}', '\\']) assert.deepEqual(searchEmoji(pattern), [], pattern);
  });

  test('a bracket is the character it is: it matches the names that hold one', () => {
    assert.ok(names('(').length > 0 && names('(').every((name) => name.includes('(')));
  });

  test('markup is only text: it finds nothing and goes nowhere', () => {
    for (const html of ['<img src=x onerror=alert(1)>', '<script>alert(1)</script>', '"><svg onload=1>', '&lt;b&gt;']) assert.deepEqual(searchEmoji(html), [], html);
    assert.equal(emptySearchSentence('<b>x</b>'), 'No emoji match "<b>x</b>".');
  });

  test('empty and blank queries find nothing', () => {
    for (const blank of ['', ' ', '   \t\n', '​', '‮']) assert.deepEqual(searchEmoji(blank), [], JSON.stringify(blank));
  });

  test('a right to left mark or a zero width joiner in the query does not hide the word', () => {
    assert.deepEqual(names('‮heart‬'), names('heart'));
    assert.deepEqual(names('he‍art'), names('heart'));
    assert.deepEqual(searchEmoji('שלום'), []);
  });

  test('a 100,000 character query is cut and answers at once', () => {
    const long = 'heart '.repeat(20_000);
    const started = performance.now();
    const found = searchEmoji(long);
    const took = performance.now() - started;
    assert.ok(took < 200, `took ${took.toFixed(0)} ms`);
    assert.ok(queryWords(long).join(' ').length <= QUERY_MAX);
    assert.ok(found.length <= RESULTS_MAX);
    assert.deepEqual(searchEmoji('x'.repeat(100_000)), []);
    assert.ok(queryWords('\u{1F600}'.repeat(100_000)).join('').length <= QUERY_MAX * 2);
  });

  test('results are capped and never repeat', () => {
    const all = searchEmoji('a');
    assert.ok(all.length <= RESULTS_MAX && all.length > 50);
    assert.equal(new Set(all.map((entry) => entry.char)).size, all.length);
    assert.equal(searchEmoji('a', emojiList(), 5).length, 5);
    assert.equal(searchEmoji('a', emojiList(), 0).length, 0);
  });

  test('normalise gives one form for spaces and marks', () => {
    assert.equal(normalise('  Café\t \n Crème '), 'cafe creme');
    assert.equal(normalise('‘hi’'), "'hi'");
  });

  test('the sentence for no match keeps the query short', () => {
    assert.equal(emptySearchSentence('qqq'), 'No emoji match "qqq".');
    assert.ok(emptySearchSentence('z'.repeat(5000)).length < 60);
  });
});

describe('recent emoji', () => {
  test('the newest is first, an earlier copy goes, and only RECENTS_MAX stay', () => {
    assert.deepEqual(pushRecent(['a', 'b', 'c'], 'b'), ['b', 'a', 'c']);
    assert.deepEqual(pushRecent([], 'a'), ['a']);
    let list: string[] = [];
    for (let i = 0; i < 60; i += 1) list = pushRecent(list, String(i));
    assert.equal(list.length, RECENTS_MAX);
    assert.equal(list[0], '59');
  });

  test('what storage holds is checked: only emoji this build knows, no repeats, at most RECENTS_MAX', () => {
    const heart = byName('red heart')?.char ?? '';
    const up = withTone(byName('thumbs up') ?? { char: '', tone: false }, 4);
    assert.deepEqual(readRecents([heart, up, heart, '<img src=x>', 7, null, 'zzz', '']), [heart, up]);
    assert.deepEqual(readRecents('not a list'), []);
    assert.deepEqual(readRecents(undefined), []);
    assert.deepEqual(readRecents({ length: 3 }), []);
    const many = emojiList().slice(0, 100).map((entry) => entry.char);
    assert.equal(readRecents(many).length, RECENTS_MAX);
  });
});

describe('the virtual grid', () => {
  test('columns come from the width, never fewer than one', () => {
    assert.equal(columnsFor(288, 36), 8);
    assert.equal(columnsFor(300, 44), 6);
    assert.equal(columnsFor(10, 36), 1);
    assert.equal(columnsFor(0, 36), 8);
    assert.equal(columnsFor(NaN, 36), 8);
    assert.equal(columnsFor(100_000, 36), 24);
  });

  test('only the rows in view and a few around them are built, never more than RENDER_MAX cells', () => {
    assert.equal(RENDER_MAX, 200, 'the grid builds at most 200 cells');
    const count = 1923;
    for (const cols of [1, 3, 7, 8, 11, 24]) {
      const rows = rowCountOf(count, cols);
      for (let top = 0; top <= rows * 36; top += 37) {
        for (const height of [216, 264, 5000]) {
          const { first, last } = visibleRows(top, height, 36, rows, cols);
          assert.ok((last - first + 1) * cols <= 200 + cols, `${cols} cols, top ${top}: ${(last - first + 1) * cols} cells`);
          assert.ok(first >= 0 && last < rows, 'inside the grid');
        }
      }
    }
    const { first, last } = visibleRows(360, 216, 36, 200, 8);
    assert.equal(first, 10 - OVERSCAN_ROWS);
    assert.ok(last >= 10 + 6 - 1, 'the whole view is covered');
  });

  test('an empty grid and odd numbers build nothing', () => {
    assert.deepEqual(visibleRows(0, 200, 36, 0, 8), { first: 0, last: -1 });
    assert.ok(visibleRows(NaN, NaN, 36, 10, 8).last <= 9);
    assert.deepEqual(visibleRows(0, 200, 0, 10, 8), { first: 0, last: -1 });
    assert.equal(rowCountOf(0, 8), 0);
    assert.equal(rowCountOf(9, 8), 2);
  });

  test('the arrow keys move one cell or one row and stop at the edges', () => {
    const go = (at: number, key: GridKey, count = 20, cols = 8, ctrl = false): number => moveCell(at, key, count, cols, 3, ctrl);
    assert.equal(go(5, 'ArrowRight'), 6);
    assert.equal(go(5, 'ArrowLeft'), 4);
    assert.equal(go(0, 'ArrowLeft'), 0, 'no wrapping back');
    assert.equal(go(19, 'ArrowRight'), 19, 'no wrapping on');
    assert.equal(go(5, 'ArrowDown'), 13);
    assert.equal(go(13, 'ArrowUp'), 5);
    assert.equal(go(5, 'ArrowUp'), 5, 'the first row stays');
    assert.equal(go(15, 'ArrowDown'), 19, 'Down from the row above a short last row lands on its last cell');
    assert.equal(go(19, 'ArrowDown'), 19);
    assert.equal(go(10, 'Home'), 8);
    assert.equal(go(10, 'End'), 15);
    assert.equal(go(17, 'End'), 19, 'the last row is short');
    assert.equal(go(10, 'Home', 20, 8, true), 0);
    assert.equal(go(3, 'End', 20, 8, true), 19);
  });

  test('Page Up and Page Down jump the rows in view and keep the column', () => {
    assert.equal(moveCell(2, 'PageDown', 200, 8, 3), 26);
    assert.equal(moveCell(26, 'PageUp', 200, 8, 3), 2);
    assert.equal(moveCell(2, 'PageUp', 200, 8, 3), 2);
    assert.equal(moveCell(190, 'PageDown', 195, 8, 3), 194, 'the last row is short: the last cell');
  });

  test('no key ever leaves the grid', () => {
    const keys: GridKey[] = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'];
    for (const count of [1, 2, 7, 8, 9, 50]) {
      for (const cols of [1, 3, 8]) {
        for (let at = 0; at < count; at += 1) {
          for (const key of keys) {
            for (const ctrl of [false, true]) {
              const to = moveCell(at, key, count, cols, 4, ctrl);
              assert.ok(to >= 0 && to < count, `${key} from ${at} of ${count} in ${cols}: ${to}`);
            }
          }
        }
      }
    }
    assert.equal(moveCell(0, 'ArrowDown', 0, 8, 3), 0);
  });
});

describe('placing an emoji', () => {
  const heart = '❤️';
  const empty = page('pg_1', []);
  const taken = (): boolean => false;
  const frame = (x: number, y: number, extra: Partial<ToolItem> = {}): ToolItem => ({ id: 'i', type: 'emoji', frame: { x, y, w: 64, h: 64, rotation: 0 }, z: 0, locked: false, parent: null, ...extra });

  test('one add of an emoji item, 64 by 64, its middle at the point, made by the user', () => {
    const made = newEmojiOps(empty, heart, { x: 500, y: 300 }, [], taken);
    assert.ok(made !== null);
    assert.equal(made.ops.length, 1);
    const op = made.ops[0];
    assert.ok(op !== undefined && op.op === 'add' && op.page === 'pg_1');
    assert.deepEqual({ ...op.item }, { id: made.id, type: 'emoji', char: heart, x: 468, y: 268, w: EMOJI_SIZE, h: EMOJI_SIZE, by: 'user' });
    assert.match(made.id, /^emoji_\d+$/);
  });

  test('lands in the section that holds it, and is no member of one that does not', () => {
    const section = { id: 'sec_1', type: 'section', frame: { x: 0, y: 0, w: 600, h: 400, rotation: 0 }, z: 0, locked: false, parent: null };
    const inside = newEmojiOps(empty, heart, { x: 300, y: 200 }, [section], taken);
    const outside = newEmojiOps(empty, heart, { x: 900, y: 900 }, [section], taken);
    const a = inside?.ops[0];
    const b = outside?.ops[0];
    assert.ok(a?.op === 'add' && a.item.in === 'sec_1');
    assert.ok(b?.op === 'add' && !('in' in b.item));
  });

  test('a second emoji at the same spot steps aside, many in a row all differ', () => {
    const at = { x: 500, y: 300 };
    const first = newEmojiOps(empty, heart, at, [], taken);
    const a = first?.ops[0];
    assert.ok(a?.op === 'add');
    const items: ToolItem[] = [frame(Number(a.item.x), Number(a.item.y))];
    const spots = new Set<string>([`${a.item.x},${a.item.y}`]);
    for (let n = 0; n < 12; n += 1) {
      const next = newEmojiOps(empty, heart, at, items, taken)?.ops[0];
      assert.ok(next?.op === 'add');
      const key = `${next.item.x},${next.item.y}`;
      assert.ok(!spots.has(key), `spot ${key} was free`);
      spots.add(key);
      items.push(frame(Number(next.item.x), Number(next.item.y)));
    }
  });

  test('only a bundled emoji is placed: text, markup, a name and a long string are refused', () => {
    for (const bad of ['', 'hello', '<img src=x onerror=alert(1)>', '"><svg>', 'x'.repeat(40), '\u{1F600}\u{1F600}', '\u{1F600}<b>']) assert.equal(newEmojiOps(empty, bad, { x: 0, y: 0 }, [], taken), null, JSON.stringify(bad));
    // Over the 16-unit scene cap: a face plus 20 skin-tone modifiers (42 units) is refused whatever lookupEmoji returns.
    assert.equal(newEmojiOps(empty, '\u{1F600}' + '\u{1F3FB}'.repeat(20), { x: 0, y: 0 }, [], taken), null);
  });

  test('an id is never one the board has', () => {
    const made = newEmojiOps(empty, heart, { x: 0, y: 0 }, [], (id) => id === 'emoji_1' || id === 'emoji_2');
    assert.equal(made?.id, 'emoji_3');
  });

  test('the board accepts it, keeps it through a save, and an older build reads it as the same kind', () => {
    const made = newEmojiOps(empty, '\u{1F44D}\u{1F3FD}', { x: 10, y: 10 }, [], taken);
    assert.ok(made !== null);
    const result = applyOps(board([empty]), made.ops);
    assert.deepEqual(result.skipped, [], 'the add was applied');
    const text = serializeBoard(result.board);
    const reread = parseBoard(text);
    assert.ok(reread.ok);
    const item = reread.board.pages[0]?.items[0];
    assert.equal(item?.type, 'emoji');
    assert.equal(item?.char, '\u{1F44D}\u{1F3FD}');
    assert.deepEqual(reread.problems, [], 'no warning of any kind');
    assert.deepEqual(reread.unknownTypes, [], 'an older build that has the emoji kind knows it');
  });

  test('exports draw it as text in the system font: the SVG holds the character and names no emoji font file', () => {
    const made = newEmojiOps(empty, heart, { x: 100, y: 100 }, [], taken);
    const op = made?.ops[0];
    assert.ok(op?.op === 'add');
    const item = op.item as unknown as Parameters<typeof boardOf>[0][number];
    const svg = sceneToSvg(buildScene(boardOf([item]), 'pg_1', null, TEST_LOOK), new Map(), new Map(), {});
    assert.match(svg, /<text[^>]*>[^<]*❤️[^<]*<\/text>/);
    assert.doesNotMatch(svg, /@font-face[^}]*emoji/i);
    assert.doesNotMatch(svg, /url\(/);
  });
});

test('the groups have a picture each for their tab', () => {
  assert.ok(EMOJI_GROUPS.every((group) => group.glyph.length > 0 && group.label.length > 0));
  assert.equal(new Set(EMOJI_GROUPS.map((group) => group.glyph)).size, EMOJI_GROUPS.length);
});

test('the page helper keeps the page type honest', () => {
  const p: BoardPage = page('pg_1', []);
  assert.equal(p.items.length, 0);
});
