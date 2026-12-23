// parseBoard, parseFragment and parseOps (whiteboard technical design AD-4, §12 item 7, §16 "Malformed or huge").
// Each fatal problem is fatal and each tolerated one a warning with its id and line; hostile files are refused before
// any work is spent on them; prototype-named ids are ordinary; nothing recurses over agent depth.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  BOARD_FILE_BYTES_MAX,
  BOARD_GROUP_DEPTH_MAX,
  BOARD_ITEMS_MAX,
  BOARD_MAP_DEPTH_MAX,
  BOARD_MAP_TOPICS_MAX,
  BOARD_PAGES_MAX,
  BOARD_RUNS_MAX,
  BOARD_TEXT_MAX,
} from '../../../src/shared/limits.ts';
import { BOARD_FRAGMENT_SCHEMA, type BoardProblem, isBoardColor, parseBoard, parseFragment, parseOps, utf8Length } from '../../../src/shared/board/parse.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { board, page, parsed, randomBoard, text } from './helpers.ts';

const fatalOf = (value: unknown): BoardProblem => {
  const result = parseBoard(typeof value === 'string' ? value : text(value));
  if (result.ok) throw new Error('expected a fatal problem');
  return result.fatal;
};

const warningsOf = (value: unknown): BoardProblem[] => {
  const result = parseBoard(typeof value === 'string' ? value : text(value));
  if (!result.ok) throw new Error(`expected the board to parse: ${result.fatal.message}`);
  return result.problems;
};

const sticky = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id, type: 'sticky', text: 'hi', ...extra });
const one = (...items: Record<string, unknown>[]): unknown => board([page('p1', items)]);

describe('parseBoard: a good board', () => {
  test('parses with no problems and counts pages, items and topics', () => {
    const result = parseBoard(text(board([page('p1', [sticky('a'), { id: 'm', type: 'mindmap', root: { id: 't1', text: 'r', children: [{ id: 't2', text: 'c' }] } }]), page('p2', [])])));
    assert.ok(result.ok);
    assert.deepEqual(result.problems, []);
    assert.deepEqual(result.counts, { pages: 2, items: 2, topics: 2 });
    assert.equal(result.readOnly, false);
    assert.equal(result.schemaVersion, 1);
  });

  test('strips a BOM', () => {
    assert.ok(parseBoard(`\ufeff${text(one(sticky('a')))}`).ok);
  });

  test('every random board parses', () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const result = parseBoard(text(randomBoard(seed)));
      assert.ok(result.ok, `seed ${seed}: ${result.ok ? '' : result.fatal.message}`);
    }
  });

  test('a newer schema opens read only with a warning', () => {
    const result = parseBoard(text({ schema: 'design-chamber/board@2', pages: [page('p1', [])] }));
    assert.ok(result.ok);
    assert.equal(result.readOnly, true);
    assert.equal(result.schemaVersion, 2);
    assert.equal(result.problems[0]?.code, 'board-newer');
  });

  test('exactly BOARD_ITEMS_MAX items is allowed', () => {
    const items = Array.from({ length: BOARD_ITEMS_MAX }, (_, n) => ({ id: `s${n}`, type: 'sticky' }));
    assert.ok(parseBoard(text(one(...items))).ok);
  });
});

describe('parseBoard: fatal problems', () => {
  test('not JSON, with the line', () => {
    const problem = fatalOf('{\n  "schema": "design-chamber/board@1",\n  "pages": [ oops ]\n}');
    assert.equal(problem.code, 'board-not-json');
    assert.match(problem.message, /line 3/);
  });

  test('5 MB + 1 byte is refused before JSON.parse runs', () => {
    const over = `${' '.repeat(BOARD_FILE_BYTES_MAX - 1)}{}`;
    assert.equal(utf8Length(over), BOARD_FILE_BYTES_MAX + 1);
    const real = JSON.parse;
    let called = false;
    JSON.parse = ((...args: Parameters<typeof JSON.parse>) => {
      called = true;
      return real(...args);
    }) as typeof JSON.parse;
    try {
      assert.equal(fatalOf(over).code, 'board-too-big');
    } finally {
      JSON.parse = real;
    }
    assert.equal(called, false);
  });

  test('bytes, not characters, are counted (multi-byte text at the edge)', () => {
    const fill = BOARD_FILE_BYTES_MAX - text(one(sticky('a', { text: '' }))).length;
    // Each "é" is 2 bytes, so half as many characters pass the byte cap by one byte.
    const body = text(one(sticky('a', { text: 'é'.repeat(Math.ceil((fill + 1) / 2)) })));
    assert.ok(body.length <= BOARD_FILE_BYTES_MAX);
    assert.equal(fatalOf(body).code, 'board-too-big');
  });

  test('wrong or missing schema', () => {
    assert.equal(fatalOf({ schema: 'design-chamber/board@x', pages: [] }).code, 'board-schema');
    assert.equal(fatalOf({ pages: [] }).code, 'board-schema');
    assert.equal(fatalOf([]).code, 'board-shape');
  });

  test('duplicate ids across items, pages and topics, with the line', () => {
    const items = board([page('p1', [sticky('a'), sticky('b')]), page('p2', [sticky('b')])]);
    const problem = fatalOf(serializeBoard(items));
    assert.equal(problem.code, 'board-duplicate-id');
    assert.equal(problem.id, 'b');
    assert.equal(problem.line, 16, 'the second appearance');
    assert.equal(fatalOf(board([page('a', [sticky('a')])])).code, 'board-duplicate-id');
    assert.equal(fatalOf(one({ id: 'm', type: 'mindmap', root: { id: 'm', text: 'x' } })).code, 'board-duplicate-id');
  });

  test('a missing or malformed id', () => {
    assert.equal(fatalOf(one({ type: 'sticky' })).code, 'board-id');
    assert.equal(fatalOf(one(sticky('has space'))).code, 'board-id');
    assert.equal(fatalOf(one(sticky('x'.repeat(65)))).code, 'board-id');
  });

  test('cycles: in chains, self membership, page parents', () => {
    const cycle = fatalOf(one({ id: 'g1', type: 'group', in: 'g2' }, { id: 'g2', type: 'group', in: 'g1' }));
    assert.equal(cycle.code, 'board-cycle');
    assert.equal(fatalOf(one({ id: 'g1', type: 'group', in: 'g1' })).code, 'board-cycle');
    assert.equal(fatalOf(board([page('p1', [], { parent: 'p2' }), page('p2', [], { parent: 'p1' })])).code, 'board-cycle');
  });

  test('a cycle message names the two things in the loop, or the one inside itself', () => {
    assert.equal(fatalOf(one({ id: 's1', type: 'section', in: 's2' }, { id: 's2', type: 'section', in: 's1' })).message, 'Items "s1" and "s2" are inside each other through "in".');
    // Found from an item outside the loop: the message still names the loop, not the item the walk started at.
    assert.equal(fatalOf(one({ id: 'k', type: 'sticky', in: 's1' }, { id: 's1', type: 'section', in: 's2' }, { id: 's2', type: 'section', in: 's1' })).message, 'Items "s1" and "s2" are inside each other through "in".');
    assert.equal(fatalOf(one({ id: 'g1', type: 'group', in: 'g1' })).message, 'Item "g1" is inside itself.');
    assert.equal(fatalOf(board([page('p1', [], { parent: 'p2' }), page('p2', [], { parent: 'p1' })])).message, 'Board pages "p1" and "p2" are under each other.');
    assert.equal(fatalOf(board([page('p1', [], { parent: 'p1' })])).message, 'Board page "p1" is under itself.');
  });

  test('numbers: too large, out of range, wrong type', () => {
    assert.equal(fatalOf('{"schema":"design-chamber/board@1","pages":[{"id":"p","title":"t","items":[{"id":"a","type":"sticky","x":1e999}]}]}').code, 'board-number');
    assert.equal(fatalOf(one(sticky('a', { x: 1_000_001 }))).code, 'board-number');
    assert.equal(fatalOf(one(sticky('a', { w: 0 }))).code, 'board-number');
    assert.equal(fatalOf(one(sticky('a', { rotation: 361 }))).code, 'board-number');
    for (const lane of [-1, 8, 1.5]) assert.equal(fatalOf(one({ id: 'c', type: 'connector', from: { x: 0, y: 0 }, to: { x: 9, y: 9 }, lane })).code, 'board-number');
    assert.equal(fatalOf(one(sticky('a', { x: '10' }))).code, 'board-shape');
    assert.equal(fatalOf(one({ id: 'st', type: 'stroke', points: [0, 0, 0.5, 2e6, 0, 0.5] })).code, 'board-number');
  });

  test('a non-finite number in an unknown key is fatal too (it would not survive a write)', () => {
    const problem = fatalOf('{"schema":"design-chamber/board@1","pages":[{"id":"p","title":"t","items":[{"id":"a","type":"sticky","extra":[-1e999]}]}]}');
    assert.equal(problem.code, 'board-number');
    assert.equal(problem.id, 'a');
    assert.equal(problem.message, '"a" has a number too large to use.');
  });

  test('3,001 items are refused before any item is looked at', () => {
    // Every item here is broken; the only problem reported is the count, so no item was walked.
    const items = Array.from({ length: BOARD_ITEMS_MAX + 1 }, () => ({ no: 'id' }));
    const result = parseBoard(text(one(...items)));
    assert.ok(!result.ok);
    assert.equal(result.fatal.code, 'board-cap');
    assert.match(result.fatal.message, /3,001 items/);
    assert.equal(result.problems.length, 1);
  });

  test('topics count towards the item cap', () => {
    const children = Array.from({ length: 10 }, (_, n) => ({ id: `t${n}`, text: 'x' }));
    const items = Array.from({ length: BOARD_ITEMS_MAX - 10 }, (_, n) => ({ id: `s${n}`, type: 'sticky' }));
    assert.equal(fatalOf(one(...items, { id: 'm', type: 'mindmap', root: { id: 'r', text: 'r', children } })).code, 'board-cap');
  });

  test('the other caps', () => {
    assert.equal(fatalOf(board(Array.from({ length: BOARD_PAGES_MAX + 1 }, (_, n) => page(`p${n}`, [])))).code, 'board-cap');
    assert.equal(fatalOf(board([])).code, 'board-shape');
    assert.equal(fatalOf(one(sticky('a', { text: 'x'.repeat(BOARD_TEXT_MAX + 1) }))).code, 'board-cap');
    const runs = Array.from({ length: BOARD_RUNS_MAX + 1 }, () => ({ t: 'a' }));
    assert.equal(fatalOf(one(sticky('a', { text: { blocks: [{ type: 'p', runs }] } }))).code, 'board-cap');
    const topics = Array.from({ length: BOARD_MAP_TOPICS_MAX }, (_, n) => ({ id: `t${n}`, text: 'x' }));
    assert.equal(fatalOf(one({ id: 'm', type: 'mindmap', root: { id: 'r', text: 'r', children: topics } })).code, 'board-cap');
    let deep: Record<string, unknown> = { id: 'leaf', text: 'x' };
    for (let n = 0; n < BOARD_MAP_DEPTH_MAX; n += 1) deep = { id: `d${n}`, text: 'x', children: [deep] };
    assert.equal(fatalOf(one({ id: 'm', type: 'mindmap', root: deep })).code, 'board-cap');
    assert.equal(fatalOf(one({ id: 's1', type: 'section' }, { id: 's2', type: 'section', in: 's1' }, { id: 's3', type: 'section', in: 's2' }, { id: 's4', type: 'section', in: 's3' })).code, 'board-cap');
    const groups = Array.from({ length: BOARD_GROUP_DEPTH_MAX + 1 }, (_, n) => ({ id: `g${n}`, type: 'group', ...(n > 0 ? { in: `g${n - 1}` } : {}) }));
    assert.equal(fatalOf(one(...groups)).code, 'board-cap');
    assert.equal(fatalOf(board([page('p1', []), page('p2', [], { parent: 'p1' }), page('p3', [], { parent: 'p2' }), page('p4', [], { parent: 'p3' })])).code, 'board-cap');
  });

  test('exactly the nesting caps are allowed', () => {
    assert.ok(parseBoard(text(one({ id: 's1', type: 'section' }, { id: 's2', type: 'section', in: 's1' }, { id: 's3', type: 'section', in: 's2' }))).ok);
    const groups = Array.from({ length: BOARD_GROUP_DEPTH_MAX }, (_, n) => ({ id: `g${n}`, type: 'group', ...(n > 0 ? { in: `g${n - 1}` } : {}) }));
    assert.ok(parseBoard(text(one(...groups))).ok);
  });

  test('100,000-deep nesting is fatal, not a crash', () => {
    const deep = `{"schema":"design-chamber/board@1","pages":[{"id":"p","title":"t","items":[{"id":"a","type":"sticky","x":${'['.repeat(100_000)}${']'.repeat(100_000)}}]}]}`;
    const problem = fatalOf(deep);
    assert.equal(problem.code, 'board-depth');
    const rich = `{"schema":"design-chamber/board@1","pages":[{"id":"p","title":"t","items":[{"id":"a","type":"sticky","text":{"blocks":[{"type":"p","runs":[{"t":"x","deep":${'{"a":'.repeat(50_000)}1${'}'.repeat(50_000)}}]}]}}]}]}`;
    assert.equal(fatalOf(rich).code, 'board-depth');
  });

  test('a known key of the wrong kind is fatal with its id', () => {
    const problem = fatalOf(one(sticky('a', { text: 42 })));
    assert.equal(problem.code, 'board-shape');
    assert.equal(problem.id, 'a');
    assert.equal(fatalOf(one({ id: 'c', type: 'connector', from: { item: 'a' } })).code, 'board-shape');
    assert.equal(fatalOf(one({ id: 'm', type: 'mindmap' })).code, 'board-shape');
    assert.equal(fatalOf(board([{ id: 'p', items: [] } as never])).code, 'board-shape');
  });

  test('messages carry no em dash and quote hostile text cleaned', () => {
    const problem = fatalOf({ schema: 'evil\u202eschema', pages: [] });
    assert.ok(!problem.message.includes('\u202e'));
    assert.ok(!problem.message.includes('\u2014'));
  });
});

describe('parseBoard: tolerated problems', () => {
  const codes = (problems: BoardProblem[]): string[] => problems.map((problem) => problem.code);

  test('an unknown item type is kept, reported once, and survives a write', () => {
    const result = parseBoard(text(one({ id: 'h1', type: 'hologram', beam: { power: 3 } }, { id: 'h2', type: 'hologram' })));
    assert.ok(result.ok);
    assert.deepEqual(result.unknownTypes, ['hologram']);
    assert.deepEqual(codes(result.problems), ['board-unknown-type', 'board-unknown-type']);
    assert.match(serializeBoard(result.board), /\{"id":"h1","type":"hologram","beam":\{"power":3\}\}/);
  });

  test('missing references are warnings with ids and lines', () => {
    const value = one(sticky('a', { in: 'gone' }), { id: 'c', type: 'connector', from: { item: 'a' }, to: { item: 'nope' } }, sticky('b', { link: '#item:nope' }), sticky('d', { in: 'a' }));
    const problems = warningsOf(serializeBoard(parsed(value)));
    assert.deepEqual(codes(problems), ['board-missing-ref', 'board-missing-ref', 'board-missing-ref', 'board-missing-ref']);
    assert.deepEqual(problems.map((problem) => [problem.id, problem.line]), [['a', 8], ['c', 9], ['b', 10], ['d', 11]]);
    assert.deepEqual(codes(warningsOf(board([page('p1', [sticky('a')], { present: ['a', 'zzz'], parent: 'nowhere' })]))), ['board-missing-ref', 'board-missing-ref', 'board-missing-ref']);
  });

  test('unsafe links, unknown closed-list values, odd colours and hidden characters', () => {
    assert.deepEqual(codes(warningsOf(one(sticky('a', { link: 'javascript:alert(1)' })))), ['board-link']);
    assert.deepEqual(codes(warningsOf(one({ id: 's', type: 'section', arrange: 'spiral' }))), ['board-unknown-value']);
    assert.deepEqual(codes(warningsOf(one(sticky('a', { color: 'red;background:url(x)' })))), ['board-color']);
    assert.deepEqual(codes(warningsOf(one(sticky('a', { text: 'abc\u202edef' })))), ['board-controls']);
    assert.deepEqual(codes(warningsOf(one(sticky('a', { text: 'two\nlines\tand a tab' })))), []);
  });

  test('isBoardColor', () => {
    for (const ok of ['yellow', 'light-blue', '#a0B1c2', 'token:--brand-500']) assert.ok(isBoardColor(ok), ok);
    for (const bad of ['#abc', 'red;x', 'url(x)', '', 'Yellow', 3]) assert.ok(!isBoardColor(bad), String(bad));
  });
});

describe('parseBoard: prototype-named ids and keys', () => {
  test('__proto__ and constructor are ordinary ids, and nothing is polluted', () => {
    const value = board([
      page('__proto__', [
        { id: 'constructor', type: 'section', title: 'S' },
        sticky('toString', { in: 'constructor' }),
        { id: 'hasOwnProperty', type: 'connector', from: { item: 'toString' }, to: { item: 'constructor' } },
      ]),
    ]);
    const result = parseBoard(text(value));
    assert.ok(result.ok, result.ok ? '' : result.fatal.message);
    assert.deepEqual(result.problems, []);
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
    const dup = fatalOf(board([page('p', [sticky('__proto__'), sticky('__proto__')])]));
    assert.equal(dup.code, 'board-duplicate-id');
  });

  test('a "__proto__" key on an item stays an own key through a round trip and pollutes nothing', () => {
    const raw = '{"schema":"design-chamber/board@1","pages":[{"id":"p","title":"t","items":[{"id":"a","type":"sticky","__proto__":{"polluted":true}}]}]}';
    const result = parseBoard(raw);
    assert.ok(result.ok);
    const item = result.board.pages[0]?.items[0] as Record<string, unknown>;
    assert.ok(Object.hasOwn(item, '__proto__'));
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
    assert.match(serializeBoard(result.board), /"__proto__":\{"polluted":true\}/);
  });
});

describe('parseFragment', () => {
  const fragment = (value: Record<string, unknown>): string => text({ schema: BOARD_FRAGMENT_SCHEMA, items: [], ...value });

  test('accepts items, topics and assets by the file rules', () => {
    const result = parseFragment(fragment({ items: [sticky('a', { in: 'elsewhere' })], topics: [{ id: 't', text: 'x' }], assets: [{ rel: 'assets/a.png', sha: 'a'.repeat(64) }], source: 'my-board' }));
    assert.ok(result.ok);
    assert.equal(result.fragment.items.length, 1);
    assert.equal(result.fragment.topics.length, 1);
  });

  test('refuses what the file refuses, and other copies', () => {
    assert.ok(!parseFragment(fragment({ items: [sticky('a', { x: 1e7 })] })).ok);
    assert.ok(!parseFragment(fragment({ items: [sticky('a'), sticky('a')] })).ok);
    assert.ok(!parseFragment(text({ items: [] })).ok);
    assert.ok(!parseFragment('not json').ok);
    assert.ok(!parseFragment(fragment({ assets: [{ rel: 'a', sha: 'nope' }] })).ok);
    assert.ok(!parseFragment(fragment({ source: '../up' })).ok);
  });
});

describe('parseOps', () => {
  test('accepts every op kind with its keys', () => {
    const ops = [
      { op: 'add', page: 'p', item: { id: 'a', type: 'sticky' }, index: 0 },
      { op: 'set', id: 'a', props: { x: 1, color: null } },
      { op: 'remove', id: 'a' },
      { op: 'z', id: 'a', index: 3 },
      { op: 'move-to-page', id: 'a', page: 'p2' },
      { op: 'topic-add', map: 'm', parent: 't', index: 0, topic: { id: 't2', text: 'x' } },
      { op: 'topic-set', map: 'm', id: 't2', props: { text: 'y' } },
      { op: 'topic-remove', map: 'm', id: 't2' },
      { op: 'topic-move', map: 'm', id: 't2', parent: 't', index: 1 },
      { op: 'cells', id: 'tb', cells: [{ r: 0, c: 1, value: 'x' }] },
      { op: 'rows', id: 'tb', at: 1, insert: 1, remove: 0, data: [['a', 'b']] },
      { op: 'cols', id: 'tb', at: 0, insert: 0, remove: 1 },
      { op: 'page-add', page: { id: 'p3', title: 'New', parent: null }, index: 1 },
      { op: 'page-set', id: 'p3', props: { title: 'Renamed' } },
      { op: 'page-remove', id: 'p3' },
      { op: 'page-move', id: 'p2', parent: null, index: 0 },
      { op: 'board-set', props: { settings: { grid: 'lines' } } },
    ];
    const result = parseOps(ops);
    assert.ok(result.ok, result.ok ? '' : result.message);
  });

  test('refuses extra keys, unknown ops, protected and prototype keys, bad ids and indexes', () => {
    const bad: unknown[] = [
      { op: 'set', id: 'a', props: { x: 1 }, system: true },
      { op: 'explode', id: 'a' },
      { op: 'set', id: 'a', props: { id: 'b' } },
      { op: 'set', id: 'a', props: { type: 'text' } },
      JSON.parse('{"op":"set","id":"a","props":{"__proto__":{"x":1}}}'),
      { op: 'set', id: 'a', props: {} },
      { op: 'remove', id: '../x' },
      { op: 'z', id: 'a', index: -1 },
      { op: 'z', id: 'a', index: 1.5 },
      { op: 'board-set', props: { pages: [] } },
      { op: 'page-set', id: 'p', props: { items: [] } },
      { op: 'topic-set', map: 'm', id: 't', props: { children: [] } },
      { op: 'rows', id: 't', at: 0, insert: 0, remove: 0 },
      { op: 'rows', id: 't', at: 0, insert: 2, remove: 0, data: [[1]] },
      { op: 'page-add', page: { id: 'p', title: 't', parent: null, items: [] }, index: 0 },
    ];
    for (const op of bad) assert.ok(!parseOps([op]).ok, JSON.stringify(op));
    assert.ok(!parseOps({}).ok);
    assert.ok(!parseOps(Array.from({ length: 5_001 }, () => ({ op: 'remove', id: 'a' }))).ok);
  });

  test('refuses deep values', () => {
    let deep: unknown = 1;
    for (let n = 0; n < 1_000; n += 1) deep = [deep];
    assert.ok(!parseOps([{ op: 'set', id: 'a', props: { x: deep } }]).ok);
  });
});
