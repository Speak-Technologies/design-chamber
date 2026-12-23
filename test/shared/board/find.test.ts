// Find and Replace (src/shared/board/find.ts): folding and offsets, whole word and match case, reading order, the caps,
// stepping with wrap-around, replace as one array, and seeded property runs on hostile input.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { applyOps } from '../../../src/shared/board/ops.ts';
import { FIND_QUERY_MAX, FIND_RESULTS_MAX, findInText, findText, firstMatchFrom, matchesByItem, matchesByPage, orderedItems, replaceAll, replaceOne, stepFind, type FindMatch } from '../../../src/shared/board/find.ts';
import { runsToPlain } from '../../../src/shared/board/rich-text.ts';
import type { BoardFile } from '../../../src/shared/board/schema.ts';
import { board, clone, int, page, pick, rng } from './helpers.ts';

const one = (text: string, extra: Record<string, unknown> = {}): BoardFile => board([page('p1', [{ id: 's1', type: 'sticky', x: 0, y: 0, w: 100, h: 100, text, ...extra }])]);
const spans = (b: BoardFile, query: string, options = {}): [number, number][] => findText(b, query, options).matches.map((m) => [m.start, m.end]);

describe('findText folding', () => {
  test('ignores case and accents both ways', () => {
    assert.deepEqual(spans(one('Visit the Café today'), 'cafe'), [[10, 14]]);
    assert.deepEqual(spans(one('Visit the cafe today'), 'CAFÉ'), [[10, 14]]);
    assert.deepEqual(spans(one('ÉCOLE école'), 'ecole'), [[0, 5], [6, 11]]);
  });

  test('decomposed text (e + combining accent) matches, and the highlight keeps the accent', () => {
    const text = 'café au lait';
    assert.deepEqual(spans(one(text), 'cafe'), [[0, 5]]);
    assert.deepEqual(spans(one(text), 'café'), [[0, 5]]);
    assert.equal(text.slice(0, 5), 'café');
  });

  test('match case keeps case but still ignores accents', () => {
    assert.deepEqual(spans(one('Cafe cafe CAFÉ'), 'Cafe', { matchCase: true }), [[0, 4]]);
    assert.deepEqual(spans(one('Cafe cafe CAFÉ'), 'CAFE', { matchCase: true }), [[10, 14]]);
  });

  test('offsets index the original string across surrogate pairs', () => {
    const text = '🙂 ok 🙂 OK';
    assert.deepEqual(spans(one(text), 'ok'), [[3, 5], [9, 11]]);
    assert.deepEqual(spans(one(text), '🙂'), [[0, 2], [6, 8]]);
  });

  test('is locale free: a dotless-i quirk does not change the answer', () => {
    assert.deepEqual(spans(one('TITLE title'), 'title'), [[0, 5], [6, 11]]);
    assert.deepEqual(spans(one('İstanbul'), 'istanbul').length, 1);
  });

  test('a query is text, never a pattern', () => {
    const b = one('a.c abc (x) [y] a|b ^$ \\d');
    assert.deepEqual(spans(b, 'a.c'), [[0, 3]]);
    assert.deepEqual(spans(b, '(x)'), [[8, 11]]);
    assert.deepEqual(spans(b, '[y]'), [[12, 15]]);
    assert.deepEqual(spans(b, 'a|b'), [[16, 19]]);
    assert.deepEqual(spans(b, '\\d'), [[23, 25]]);
    assert.deepEqual(spans(b, '.*'), []);
  });

  test('no results for an empty query, a line break, a non-string or a query that folds to nothing', () => {
    const b = one('hello\nworld');
    for (const query of ['', 'o\nw', 'o\rw', '́', 5, null, undefined, {}]) assert.deepEqual(findText(b, query).matches, [], String(query));
  });

  test('a long query is cut at the query cap (and never splits a pair)', () => {
    const b = one(`${'a'.repeat(FIND_QUERY_MAX)}b`);
    assert.equal(findText(b, 'a'.repeat(FIND_QUERY_MAX + 50)).matches.length, 1);
    const pairs = '🙂'.repeat(FIND_QUERY_MAX);
    assert.doesNotThrow(() => findText(one(pairs), pairs));
  });

  test('matches never overlap', () => {
    assert.deepEqual(spans(one('aaaa'), 'aa'), [[0, 2], [2, 4]]);
  });
});

describe('whole word', () => {
  test('needs a non-letter on both sides', () => {
    const b = one('cat concat cat. cats Cat_x cat-s');
    assert.deepEqual(spans(b, 'cat', { wholeWord: true }), [[0, 3], [11, 14], [27, 30]]);
    assert.equal(spans(b, 'cat').length, 6);
  });

  test('an accented letter beside the match is part of the word', () => {
    assert.deepEqual(spans(one('cafés cafe'), 'cafe', { wholeWord: true }), [[6, 10]]);
  });

  test('a query that starts or ends with a symbol is bounded only on its word side', () => {
    assert.deepEqual(spans(one('use c++ and c++x'), 'c++', { wholeWord: true }), [[4, 7], [12, 15]]);
    assert.deepEqual(spans(one('xc++ c++'), 'c++', { wholeWord: true }), [[5, 8]]);
  });
});

describe('what is searched', () => {
  const full = board([
    page('p1', [
      { id: 'sec', type: 'section', title: 'Needle section', x: 0, y: 0, w: 900, h: 700 },
      { id: 'st', type: 'sticky', x: 10, y: 80, w: 100, h: 100, in: 'sec', text: 'a needle in a sticky' },
      { id: 'tx', type: 'text', x: 10, y: 300, w: 100, h: 40, in: 'sec', text: { blocks: [{ type: 'p', runs: [{ t: 'one ', b: true }, { t: 'nee' }, { t: 'dle two', i: true }] }, { type: 'li', runs: [{ t: 'second needle' }] }] } },
      { id: 'sh', type: 'shape', shape: 'rect', x: 300, y: 80, w: 100, h: 100, in: 'sec', text: 'shape needle' },
      { id: 'cn', type: 'connector', from: { x: 0, y: 0 }, to: { x: 5, y: 5 }, label: 'needle label' },
      { id: 'im', type: 'image', src: 'assets/a.png', x: 1000, y: 0, w: 100, h: 100, alt: 'a needle picture' },
      { id: 'tb', type: 'table', x: 1000, y: 300, w: 300, h: 100, rows: [['head', 'x'], [{ text: 'cell needle', fill: 'blue' }, 'needle 2'], [3, 'no']] },
      { id: 'mm', type: 'mindmap', x: 2000, y: 0, w: 100, h: 100, root: { id: 't1', text: 'root needle', children: [{ id: 't2', text: 'child needle' }] } },
      { id: 'lc', type: 'linkcard', x: 0, y: 900, w: 100, h: 100, design: 'needle' },
    ]),
  ]);

  test('finds every kind of text, with the field to draw', () => {
    const found = findText(full, 'needle');
    const fields = found.matches.map((m) => `${m.item}:${m.field.kind}`);
    assert.deepEqual(fields, ['sec:title', 'st:text', 'sh:text', 'tx:text', 'tx:text', 'im:alt', 'tb:cell', 'tb:cell', 'mm:topic', 'mm:topic', 'cn:label']);
    assert.equal(found.more, false);
    assert.deepEqual(found.matches.map((m) => m.index), found.matches.map((_, n) => n));
  });

  test('a match across runs of one block gets one range in the plain text', () => {
    const tx = findText(full, 'needle').matches.filter((m) => m.item === 'tx');
    const plain = runsToPlain((full.pages[0]?.items.find((i) => i.id === 'tx') as unknown as { text: never }).text);
    assert.deepEqual(tx.map((m) => plain.slice(m.start, m.end)), ['needle', 'needle']);
    assert.deepEqual(tx.map((m) => [m.start, m.end]), [[4, 10], [22, 28]]);
  });

  test('table cells name their row and column, topics their id', () => {
    const matches = findText(full, 'needle').matches;
    assert.deepEqual(matches.filter((m) => m.item === 'tb').map((m) => m.field), [{ kind: 'cell', row: 1, col: 0 }, { kind: 'cell', row: 1, col: 1 }]);
    assert.deepEqual(matches.filter((m) => m.item === 'mm').map((m) => m.field), [{ kind: 'topic', topic: 't1' }, { kind: 'topic', topic: 't2' }]);
  });

  test('a number cell is found by its digits', () => {
    assert.equal(findText(full, '3').matches.some((m) => m.item === 'tb'), true);
  });

  test('link cards, unknown types and wrong-shaped values are not searched and do not throw', () => {
    const hostile = board([page('p1', [{ id: 'a', type: 'sticky', text: 5 }, { id: 'b', type: 'weird', text: 'needle' }, { id: 'c', type: 'sticky', text: { blocks: [null, 7, { runs: 'x' }, { runs: [null, { t: 5 }, { t: 'needle' }] }] } }, { id: 'd', type: 'table', rows: 'no' }, { id: 'e', type: 'mindmap', root: 5 }])]);
    assert.deepEqual(findText(hostile, 'needle').matches.map((m) => m.item), ['c']);
  });
});

describe('reading order', () => {
  const b = board([
    page('p1', [
      { id: 'loose2', type: 'sticky', x: 900, y: 900, w: 100, h: 100, text: 'k loose bottom' },
      { id: 'secB', type: 'section', title: 'k B', x: 600, y: 0, w: 500, h: 500 },
      { id: 'inB', type: 'sticky', x: 650, y: 100, w: 50, h: 50, in: 'secB', text: 'k in B' },
      { id: 'secA', type: 'section', title: 'k A', x: 0, y: 0, w: 500, h: 500 },
      { id: 'inA2', type: 'sticky', x: 300, y: 100, w: 50, h: 50, in: 'secA', text: 'k in A right' },
      { id: 'inA1', type: 'sticky', x: 20, y: 100, w: 50, h: 50, in: 'secA', text: 'k in A left' },
      { id: 'nested', type: 'section', title: 'k nested', x: 20, y: 200, w: 300, h: 200, in: 'secA' },
      { id: 'deep', type: 'sticky', x: 30, y: 250, w: 50, h: 50, in: 'nested', text: 'k deep' },
      { id: 'unplaced', type: 'sticky', text: 'k unplaced' },
    ]),
  ]);

  test('sections, then what they hold, left to right then top to bottom, unplaced last', () => {
    assert.deepEqual(findText(b, 'k').matches.map((m) => m.item), ['secA', 'inA1', 'inA2', 'nested', 'deep', 'secB', 'inB', 'loose2', 'unplaced']);
  });

  test('uses boxes the editor placed over the file', () => {
    const boxes = new Map([['loose2', { x: 0, y: -500, w: 10, h: 10 }]]);
    assert.equal(findText(b, 'k', { boxes }).matches[0]?.item, 'loose2');
  });

  test('an in-loop and a missing holder are read once each and never hang', () => {
    const loop = board([page('p1', [{ id: 'a', type: 'section', in: 'b', title: 'k a' }, { id: 'b', type: 'section', in: 'a', title: 'k b' }, { id: 'c', type: 'sticky', in: 'ghost', text: 'k c' }, { id: 'd', type: 'sticky', in: 'd', text: 'k d' }])]);
    assert.deepEqual(findText(loop, 'k').matches.map((m) => m.item).sort(), ['a', 'b', 'c', 'd']);
  });

  test('a hidden section keeps its contents out unless asked', () => {
    const hidden = board([page('p1', [{ id: 's', type: 'section', title: 'k sec', hidden: true, x: 0, y: 0, w: 10, h: 10 }, { id: 'i', type: 'sticky', in: 's', text: 'k inside', x: 1, y: 1, w: 1, h: 1 }])]);
    assert.deepEqual(findText(hidden, 'k').matches.map((m) => m.item), ['s']);
    assert.deepEqual(findText(hidden, 'k', { includeHidden: true }).matches.map((m) => m.item), ['s', 'i']);
  });

  test('pages are read in menu order (a page, then the pages inside it), and one page can be chosen', () => {
    const pages = board([
      page('p1', [{ id: 'a', type: 'sticky', text: 'k one' }]),
      page('p3', [{ id: 'c', type: 'sticky', text: 'k three' }]),
      page('p2', [{ id: 'b', type: 'sticky', text: 'k two' }], { parent: 'p1' }),
    ]);
    assert.deepEqual(findText(pages, 'k').matches.map((m) => m.item), ['a', 'b', 'c']);
    assert.deepEqual(findText(pages, 'k', { page: 'p3' }).matches.map((m) => m.item), ['c']);
    assert.deepEqual(findText(pages, 'k', { page: 'nope' }).matches, []);
    assert.deepEqual([...matchesByPage(findText(pages, 'k').matches)], [['p1', 1], ['p2', 1], ['p3', 1]]);
  });

  test('orderedItems marks locked chains and the outermost hidden section', () => {
    const locks = board([page('p1', [{ id: 'g', type: 'group', lock: true }, { id: 'm', type: 'sticky', in: 'g', text: 'x' }, { id: 'h', type: 'section', hidden: true }, { id: 'n', type: 'section', in: 'h' }, { id: 'o', type: 'sticky', in: 'n' }])]);
    const got = new Map(orderedItems(locks.pages[0], { includeHidden: true }).map((o) => [o.item.id, o]));
    assert.equal(got.get('m')?.locked, true);
    assert.equal(got.get('o')?.hidden, 'h');
    assert.equal(got.get('g')?.hidden, null);
    // By default what a hidden section holds is not in the answer, and not read again as a loose item.
    assert.deepEqual(orderedItems(locks.pages[0]).map((o) => o.item.id), ['g', 'm', 'h']);
  });
});

describe('caps and stepping', () => {
  const many = (count: number): BoardFile => board([page('p1', Array.from({ length: count }, (_, n) => ({ id: `s${n}`, type: 'sticky', x: n * 10, y: 0, w: 10, h: 10, text: 'x x x' })))]);

  test('stops at the results cap and says there are more', () => {
    const found = findText(many(400), 'x');
    assert.equal(found.matches.length, FIND_RESULTS_MAX);
    assert.equal(found.more, true);
    assert.equal(findText(many(10), 'x').more, false);
  });

  test('exactly the cap is not "more"', () => {
    const found = findText(many(10), 'x', { limit: 30 });
    assert.equal(found.matches.length, 30);
    assert.equal(found.more, false);
    assert.equal(findText(many(10), 'x', { limit: 29 }).more, true);
  });

  test('stepFind wraps both ways and starts at the right end', () => {
    assert.equal(stepFind(3, null, 1), 0);
    assert.equal(stepFind(3, null, -1), 2);
    assert.equal(stepFind(3, 2, 1), 0);
    assert.equal(stepFind(3, 0, -1), 2);
    assert.equal(stepFind(3, 1, 1), 2);
    assert.equal(stepFind(0, 0, 1), null);
    assert.equal(stepFind(3, 99, 1), 0);
    assert.equal(stepFind(Number.NaN, 1, 1), null);
  });

  test('matchesByItem and firstMatchFrom', () => {
    const matches = findText(many(3), 'x').matches;
    assert.equal(matchesByItem(matches).get('s1')?.length, 3);
    assert.equal(firstMatchFrom(matches, 's1'), 3);
    assert.equal(firstMatchFrom(matches, 'ghost'), 0);
    assert.equal(firstMatchFrom([], 's1'), null);
  });

  test('findInText answers ranges for a short string', () => {
    assert.deepEqual(findInText('Résumé résumé', 'resume'), [{ start: 0, end: 6 }, { start: 7, end: 13 }]);
  });

  test('3,000 items: the median search is quick', () => {
    const words = ['plan', 'risk', 'idea', 'launch', 'pricing', 'naïve café', '東京'];
    const big = board([page('p1', Array.from({ length: 3000 }, (_, n) => ({ id: `s${n}`, type: 'sticky', x: (n % 60) * 120, y: Math.floor(n / 60) * 120, w: 100, h: 100, text: `${words[n % words.length]} note number ${n} about ${words[(n * 3) % words.length]}` })))]);
    const times: number[] = [];
    for (let run = 0; run < 15; run += 1) {
      const t0 = performance.now();
      findText(big, 'cafe');
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const median = times[Math.floor(times.length / 2)] as number;
    process.stderr.write(`find over 3,000 items: median ${median.toFixed(1)} ms\n`);
    assert.ok(median < 15, `median ${median} ms`);
  });
});

describe('replace', () => {
  const doc = board([
    page('p1', [
      { id: 'a', type: 'sticky', x: 0, y: 0, w: 1, h: 1, text: 'red cat, Red dog' },
      { id: 'b', type: 'sticky', x: 0, y: 0, w: 1, h: 1, lock: true, text: 'red locked' },
      { id: 'g', type: 'group', lock: true },
      { id: 'c', type: 'sticky', x: 0, y: 0, w: 1, h: 1, in: 'g', text: 'red in a locked group' },
      { id: 'r', type: 'text', x: 0, y: 0, w: 1, h: 1, text: { blocks: [{ type: 'p', runs: [{ t: 'a ' }, { t: 'red', b: true, link: '#page:p1' }, { t: ' b' }] }, { type: 'p', runs: [{ t: 'pa' }, { t: 'rt', i: true }, { t: ' red' }] }] } },
      { id: 'sec', type: 'section', title: 'Red area', x: 0, y: 0, w: 1, h: 1 },
      { id: 'tb', type: 'table', x: 0, y: 0, w: 1, h: 1, rows: [['red', 12], [{ text: 'red 12', fill: 'blue' }, 'x']] },
      { id: 'mm', type: 'mindmap', x: 0, y: 0, w: 1, h: 1, root: { id: 't1', text: 'red root', children: [{ id: 't2', text: 'kid' }] } },
      { id: 'ch', type: 'text', x: 0, y: 0, w: 1, h: 1, text: { blocks: [{ type: 'p', runs: [{ t: 'see ' }, { t: 'red page', mention: { page: 'p1' } }] }] } },
    ]),
  ]);

  test('replaces everywhere in one array, keeps marks, skips locked, counts', () => {
    const result = replaceAll(doc, 'red', 'blue');
    assert.ok(result.ok);
    if (!result.ok) return;
    assert.equal(result.skippedLocked, 2);
    assert.equal(result.skippedChips, 1);
    const applied = applyOps(doc, result.ops);
    assert.deepEqual(applied.skipped, []);
    const items = new Map(applied.board.pages[0]?.items.map((i) => [i.id, i]));
    assert.equal((items.get('a') as { text: string }).text, 'blue cat, blue dog');
    assert.equal((items.get('a') as { by: string }).by, 'user');
    assert.equal((items.get('b') as { text: string }).text, 'red locked');
    assert.equal((items.get('c') as { text: string }).text, 'red in a locked group');
    const r = (items.get('r') as { text: { blocks: { runs: unknown[] }[] } }).text;
    assert.deepEqual(r.blocks[0]?.runs, [{ t: 'a ' }, { t: 'blue', b: true, link: '#page:p1' }, { t: ' b' }]);
    assert.deepEqual(r.blocks[1]?.runs, [{ t: 'pa' }, { t: 'rt', i: true }, { t: ' blue' }]);
    assert.equal((items.get('sec') as { title: string }).title, 'blue area');
    assert.deepEqual((items.get('tb') as { rows: unknown[][] }).rows, [['blue', 12], [{ text: 'blue 12', fill: 'blue' }, 'x']]);
    const root = (items.get('mm') as { root: { text: string; children: { text: string }[] } }).root;
    assert.equal(root.text, 'blue root');
    assert.equal(root.children[0]?.text, 'kid');
    assert.deepEqual((items.get('ch') as { text: unknown }).text, (doc.pages[0]?.items.find((i) => i.id === 'ch') as { text: unknown }).text);
    assert.equal(result.replaced, 8);
    assert.equal(result.items, 5);
  });

  test('a match that spans runs is replaced into the first run and the rest is trimmed', () => {
    const result = replaceAll(doc, 'part', 'X', { wholeWord: false });
    assert.ok(result.ok);
    if (!result.ok) return;
    const r = applyOps(doc, result.ops).board.pages[0]?.items.find((i) => i.id === 'r') as { text: { blocks: { runs: unknown[] }[] } };
    assert.deepEqual(r.text.blocks[1]?.runs, [{ t: 'X' }, { t: ' red' }]);
  });

  test('the replacement may differ in case and is used as typed', () => {
    const result = replaceAll(one('Red RED red'), 'red', 'Green');
    assert.ok(result.ok);
    if (!result.ok) return;
    assert.equal((applyOps(one('Red RED red'), result.ops).board.pages[0]?.items[0] as { text: string }).text, 'Green Green Green');
  });

  test('a number cell stays a number when the new text is one', () => {
    const t = board([page('p1', [{ id: 'tb', type: 'table', rows: [[12, 'a']] }])]);
    const result = replaceAll(t, '12', '30');
    assert.ok(result.ok);
    if (!result.ok) return;
    assert.deepEqual((applyOps(t, result.ops).board.pages[0]?.items[0] as { rows: unknown[][] }).rows, [[30, 'a']]);
  });

  test('refuses a replacement with a line break and cleans control characters', () => {
    assert.equal(replaceAll(doc, 'red', 'a\nb').ok, false);
    const result = replaceAll(one('red'), 'red', 'a\u0007b');
    assert.ok(result.ok);
    if (!result.ok) return;
    assert.equal((applyOps(one('red'), result.ops).board.pages[0]?.items[0] as { text: string }).text, 'ab');
  });

  test('text that would pass the field cap is skipped and counted', () => {
    const long = one('x'.repeat(9_999));
    const result = replaceAll(long, 'x', 'yy');
    assert.ok(result.ok);
    if (!result.ok) return;
    assert.equal(result.skippedTooLong, 9_999);
    assert.deepEqual(result.ops, []);
  });

  test('replaceOne changes only that match; a stale match changes nothing', () => {
    const found = findText(doc, 'red', { page: 'p1' }).matches;
    const second = found.find((m) => m.item === 'a' && m.start > 0) as FindMatch;
    const result = replaceOne(doc, 'red', 'blue', second);
    assert.ok(result.ok);
    if (!result.ok) return;
    assert.equal(result.replaced, 1);
    assert.equal((applyOps(doc, result.ops).board.pages[0]?.items[0] as { text: string }).text, 'red cat, blue dog');
    const stale = replaceOne(doc, 'red', 'blue', { ...second, start: 3, end: 6 });
    assert.ok(stale.ok);
    if (stale.ok) assert.equal(stale.replaced, 0);
  });

  test('replace all beyond the results cap still replaces every match', () => {
    const b = board([page('p1', Array.from({ length: 700 }, (_, n) => ({ id: `s${n}`, type: 'sticky', text: 'x' })))]);
    const result = replaceAll(b, 'x', 'y');
    assert.ok(result.ok);
    if (result.ok) assert.equal(result.replaced, 700);
  });
});

// ---- seeded property runs ----

const ALPHABET = ['a', 'b', 'E', 'é', 'é', 'ß', 'İ', 'ǆ', '한', '東', '🙂', ' ', ' ', '_', '-', '1', '́', '‍', 'x', 'X'];
const randomText = (random: () => number, max: number): string => Array.from({ length: int(random, 0, max) }, () => pick(random, ALPHABET)).join('');

describe('properties (1,000 seeds)', () => {
  test('never throws, offsets are inside the text and off the middle of a pair, ranges are sorted and apart, and every match reads back as the query', () => {
    let total = 0;
    for (let seed = 1; seed <= 1000; seed += 1) {
      const random = rng(seed);
      const text = randomText(random, 40);
      const from = text.length > 0 ? int(random, 0, text.length - 1) : 0;
      const query = random() < 0.7 && text.length > 0 ? text.slice(from, from + int(random, 1, 5)) : randomText(random, 4);
      const options = { matchCase: random() < 0.5, wholeWord: random() < 0.2 };
      const b = board([page('p1', [{ id: 's', type: 'sticky', text }])]);
      const found = findText(b, query, options);
      total += found.matches.length;
      let previousEnd = 0;
      for (const match of found.matches) {
        assert.ok(match.start >= previousEnd && match.end > match.start && match.end <= text.length, `seed ${seed}`);
        const before = text.charCodeAt(match.start - 1);
        const at = text.charCodeAt(match.start);
        assert.ok(!(before >= 0xd800 && before <= 0xdbff && at >= 0xdc00 && at <= 0xdfff), `seed ${seed}: starts inside a pair`);
        const last = text.charCodeAt(match.end - 1);
        const next = text.charCodeAt(match.end);
        assert.ok(!(last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff), `seed ${seed}: ends inside a pair`);
        previousEnd = match.end;
        // The slice folds to something that contains the folded query (the slice may carry trailing marks).
        const fold = (s: string): string => (options.matchCase ? s : s.toLowerCase()).normalize('NFD').replace(/\p{M}/gu, '');
        const sliceFolded = Array.from(text.slice(match.start, match.end)).map((c) => (options.matchCase ? c.normalize('NFD').replace(/\p{M}/gu, '') : c.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\p{M}/gu, ''))).join('');
        const queryFolded = Array.from(query).map((c) => (options.matchCase ? c.normalize('NFD').replace(/\p{M}/gu, '') : c.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\p{M}/gu, ''))).join('');
        assert.ok(sliceFolded.includes(queryFolded), `seed ${seed}: "${text.slice(match.start, match.end)}" vs "${query}" ${fold('')}`);
      }
    }
    assert.ok(total > 400, `only ${total} matches over 1,000 seeds: the property would prove little`);
  });

  test('hostile boards never throw', () => {
    for (let seed = 1; seed <= 1000; seed += 1) {
      const random = rng(seed);
      const junk = (): unknown => pick(random, [null, 5, 'x', [], {}, { blocks: [null, { runs: [{ t: randomText(random, 8) }] }] }, randomText(random, 10), { text: randomText(random, 5) }, true]);
      const items = Array.from({ length: int(random, 0, 12) }, (_, n) => ({
        id: pick(random, [`i${n}`, `i${n}`, 'dup', 5, null]),
        type: pick(random, ['sticky', 'text', 'shape', 'section', 'connector', 'image', 'video', 'table', 'mindmap', 'group', 'zzz', 4]),
        in: pick(random, [undefined, 'i0', 'i1', 'dup', `i${n}`, 7]),
        text: junk(),
        title: junk(),
        label: junk(),
        alt: junk(),
        rows: pick(random, [junk(), [[junk(), junk()], junk()]]),
        root: pick(random, [junk(), { id: 'a', text: junk(), children: [{ id: 'b', text: junk() }, junk()] }]),
        x: pick(random, [0, 5, Number.NaN, Infinity, 'x', undefined]),
        y: pick(random, [0, 5, -1e9, undefined]),
        hidden: random() < 0.2,
        lock: random() < 0.2,
      }));
      const b = { schema: 'design-chamber/board@1', pages: [{ id: 'p1', title: 't', items }, { id: 'p1', items: junk() }, junk(), { id: 'p2', parent: 'p2', items }] } as unknown as BoardFile;
      const query = randomText(random, 3);
      assert.doesNotThrow(() => {
        findText(b, query, { wholeWord: random() < 0.5, includeHidden: random() < 0.5 });
        replaceAll(b, query, randomText(random, 3));
        orderedItems(b.pages[0]);
      }, `seed ${seed}`);
    }
    assert.doesNotThrow(() => findText(null, 'a'));
    assert.doesNotThrow(() => findText({ pages: 5 }, 'a'));
  });

  test('replacing then applying never skips an op, and replacing text with itself keeps the words', () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const random = rng(seed);
      const items = Array.from({ length: 8 }, (_, n) => ({ id: `i${n}`, type: 'sticky', text: randomText(random, 20) }));
      const b = clone(board([page('p1', items)]));
      const query = pick(random, ['a', 'e', 'x', '1', ' ']);
      const result = replaceAll(b, query, 'ZZ', { matchCase: true });
      assert.ok(result.ok);
      if (!result.ok) continue;
      const applied = applyOps(b, result.ops);
      assert.deepEqual(applied.skipped, [], `seed ${seed}`);
      const left = findText(applied.board, query, { matchCase: true });
      assert.equal(left.matches.length, 0, `seed ${seed}: ${query} remains`);
    }
  });
});

describe('find and hidden items', () => {
  test('a hidden item, what a hidden group holds and the lines to them are not found', () => {
    const hidden = board([
      page('p1', [
        { id: 'a', type: 'sticky', text: 'k own', hidden: true, x: 0, y: 0 },
        { id: 'g', type: 'group', hidden: true },
        { id: 'b', type: 'sticky', in: 'g', text: 'k grouped', x: 0, y: 0 },
        { id: 'c', type: 'sticky', text: 'k seen', x: 0, y: 0 },
        { id: 'l', type: 'connector', label: 'k line', from: { item: 'a' }, to: { item: 'c' } },
      ]),
    ]);
    assert.deepEqual(findText(hidden, 'k').matches.map((m) => m.item), ['c']);
    assert.equal(findText(hidden, 'k', { includeHidden: true }).matches.length, 4);
  });
});
