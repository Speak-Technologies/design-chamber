// Find and replace in a canvas's drawings (documentation/specs/rail-parity-and-canvas-tools.md, Part T, T6): which words
// are found, that a replace changes only those words' bytes in drawings.json, and that hostile text stays linear.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { parseBoard } from '../../src/shared/board/parse.ts';
import type { BoardFile } from '../../src/shared/board/schema.ts';
import { findInDrawings, planDrawingsReplace, type DrawingsReplacePlan } from '../../src/shared/find-drawings.ts';
import { findInSource, findInText, FIND_MATCHES_MAX, FIND_TEXT_MAX } from '../../src/shared/find-text.ts';

const plain = { matchCase: false, wholeWord: false };
const board = (text: string): BoardFile => {
  const parsed = parseBoard(text);
  assert.ok(parsed.ok, parsed.ok ? '' : parsed.fatal.message);
  return parsed.board;
};
const planned = (text: string, find: string, replace: string, walls: readonly string[] = ['main'], options = plain, only?: number): DrawingsReplacePlan => {
  const plan = planDrawingsReplace(text, walls, find, replace, options, only);
  assert.ok(typeof plan === 'object', String(plan));
  return plan;
};

// Written the way an agent might: odd spacing, CRLF, escapes, a repeated key, keys and a type this build doesn't know.
const FILE = [
  '\ufeff{ "schema" : "design-chamber/board@1",\r\n\t"future": {"text": "Sign in"},',
  '  "pages": [',
  '    {"id":"main","title":"Sign in wall","items":[',
  '      {"type":"text","id":"t1","x":0,"y":0, "text" : "Caf\\u00e9: sign\\u0020in \\"now\\"\\nSign in", "note":"Sign in"},',
  '      {"id":"s1","type":"shape","x":0,"y":200,"text":"old Sign in","text":{"blocks":[{"type":"p","runs":[{"t":"Si","b":true},{"t":"gn"},{"t":" in here","i":true}]},{"type":"p","runs":[{"t":"Ask "},{"t":"Sign in","mention":{"page":"main"}}]}]}},',
  '      {"id":"tb","type":"table","x":0,"y":400,"rows":[["Sign in", 12.0, null],[{"text":"sign in","fill":"yellow"}, 1, "x"]]},',
  '      {"id":"c1","type":"connector","from":{"item":"t1"},"to":{"item":"s1"},"label":"Sign in"},',
  '      {"id":"st","type":"sticky","x":900,"y":0,"text":"Sign in"},',
  '      {"id":"lk","type":"text","x":0,"y":800,"lock":true,"text":"Sign in"},',
  '      {"id":"zz","type":"hologram","text":"Sign in"}',
  '    ]},',
  '    {"id":"second","title":"Second","items":[{"id":"t2","type":"text","x":0,"y":0,"text":"Sign in"}]}',
  '  ]}\r\n',
].join('\r\n');

describe('findInDrawings', () => {
  test('text, shape labels, table cells and connector labels, with their wall and place; never another type, a key or a page title', () => {
    const { matches, capped } = findInDrawings(board(FILE), ['main'], 'sign in', plain);
    assert.equal(capped, false);
    assert.deepEqual(
      matches.map((one) => [one.item, one.place, one.from, one.to, one.text, one.locked]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      [
        ['c1', { kind: 'label' }, 0, 7, 'Sign in', false],
        ['lk', { kind: 'text' }, 0, 7, 'Sign in', true],
        ['s1', { kind: 'text' }, 0, 7, 'Sign in', false],
        ['t1', { kind: 'text' }, 6, 13, 'sign in', false],
        ['t1', { kind: 'text' }, 20, 27, 'Sign in', false],
        ['tb', { kind: 'cell', row: 0, col: 0 }, 0, 7, 'Sign in', false],
        ['tb', { kind: 'cell', row: 1, col: 0 }, 0, 7, 'sign in', false],
      ],
    );
    assert.ok(matches.every((one) => one.wall === 'main'));
  });

  test('only the walls asked for, in that order; a wall nobody drew on finds nothing', () => {
    assert.deepEqual(findInDrawings(board(FILE), ['second'], 'sign in', plain).matches.map((one) => one.item), ['t2']);
    assert.equal(findInDrawings(board(FILE), ['second', 'main'], 'sign in', plain).matches[0]?.item, 't2');
    assert.deepEqual(findInDrawings(board(FILE), ['nowhere'], 'sign in', plain).matches, []);
  });

  test('the options are the screens\' own: match case and whole word', () => {
    assert.equal(findInDrawings(board(FILE), ['second'], 'sign in', { matchCase: true, wholeWord: false }).matches.length, 0);
    assert.equal(findInDrawings(board(FILE), ['second'], 'sig', { matchCase: false, wholeWord: true }).matches.length, 0);
  });
});

describe('planDrawingsReplace', () => {
  test('changes the found words and no other byte', () => {
    const plan = planned(FILE, 'sign in', 'Log "in"');
    assert.equal(plan.count, 6);
    assert.equal(plan.locked, 1);
    const log = 'Log \\"in\\"';
    const expected = FILE.replace('sign\\u0020in \\"now\\"\\nSign in', `${log} \\"now\\"\\n${log}`)
      .replace('{"t":"Si","b":true},{"t":"gn"},{"t":" in here","i":true}', `{"t":"${log}","b":true},{"t":""},{"t":" here","i":true}`)
      .replace('["Sign in", 12.0', `["${log}", 12.0`)
      .replace('{"text":"sign in","fill"', `{"text":"${log}","fill"`)
      .replace('"label":"Sign in"', `"label":"${log}"`);
    assert.equal(plan.text, expected);
    // The splices alone give the same text.
    let text = '';
    let at = 0;
    for (const splice of plan.splices) {
      assert.ok(splice.from >= at, 'ascending and apart');
      text += FILE.slice(at, splice.from) + splice.replacement;
      at = splice.to;
    }
    assert.equal(text + FILE.slice(at), expected);
  });

  test('a number in a table stays a number when it still is one', () => {
    assert.equal(planned(FILE, '12', '15').text, FILE.replace('12.0', '15'));
    assert.equal(planned(FILE, '12', 'about 12').text, FILE.replace('12.0', '"about 12"'));
  });

  test('one place: the position in the list the search gives, locked ones counted', () => {
    const { matches } = findInDrawings(board(FILE), ['main', 'second'], 'sign in', plain);
    const last = matches.findIndex((one) => one.item === 't2');
    assert.equal(planned(FILE, 'sign in', 'Go', ['main', 'second'], plain, last).text, FILE.replace('"id":"t2","type":"text","x":0,"y":0,"text":"Sign in"', '"id":"t2","type":"text","x":0,"y":0,"text":"Go"'));
    assert.equal(planDrawingsReplace(FILE, ['main'], 'sign in', 'Go', plain, matches.findIndex((one) => one.locked)), 'locked');
    assert.equal(planDrawingsReplace(FILE, ['main'], 'sign in', 'Go', plain, 99), 'missing');
  });

  test('refuses what a drawing can\'t hold, a file it can\'t read and a newer one', () => {
    const one = (item: object): string => JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'main', title: 'Main', items: [item] }] });
    assert.equal(planDrawingsReplace(one({ id: 'a', type: 'text', text: 'Sign in' }), ['main'], 'sign in', ' ', plain), 'empty');
    assert.ok(typeof planDrawingsReplace(one({ id: 'a', type: 'shape', text: 'Sign in' }), ['main'], 'sign in', '', plain) === 'object', 'a shape may have no label');
    assert.equal(planDrawingsReplace(one({ id: 'a', type: 'text', text: 'ab'.repeat(5000) }), ['main'], 'ab', 'abc', plain), 'too-long');
    assert.equal(planDrawingsReplace(one({ id: 'a', type: 'table', rows: [['a'.repeat(1000)]] }), ['main'], 'aaaa', 'aaaaa', plain), 'too-long');
    assert.equal(planDrawingsReplace('{"schema":', ['main'], 'a', 'b', plain), 'unreadable');
    assert.equal(planDrawingsReplace(one({ id: 'a', type: 'text', text: 'a' }).replace('board@1', 'board@2'), ['main'], 'a', 'b', plain), 'newer');
  });

  test('an item called __proto__ or constructor is an ordinary one', () => {
    const text = '{"schema":"design-chamber/board@1","pages":[{"id":"constructor","title":"x","items":[{"id":"__proto__","type":"text","text":"bag","__proto__":{"text":"bag"}}]}]}';
    assert.equal(planned(text, 'bag', 'pack', ['constructor']).text, text.replace('"text":"bag"', '"text":"pack"'));
  });
});

describe('hostile text stays linear', () => {
  const within = (ms: number, run: () => void): void => {
    const start = performance.now();
    run();
    const took = performance.now() - start;
    assert.ok(took < ms, `took ${Math.round(took)} ms`);
  };
  /** The near miss takes about as long as a query that is nowhere, on this machine: the better of two runs each. */
  const noSlower = (find: (query: string) => number): void => {
    const best = (query: string): number => {
      const runs = [0, 1].map(() => {
        const start = performance.now();
        assert.equal(find(query), 0);
        return performance.now() - start;
      });
      return Math.min(...runs);
    };
    const easy = best('zq');
    const hard = best(near);
    assert.ok(hard < easy * 4 + 50, `${Math.round(hard)} ms against ${Math.round(easy)} ms`);
  };
  /** Nearly matches everywhere: the worst case of a plain search. */
  const near = `${'a'.repeat(FIND_TEXT_MAX / 4)}b${'a'.repeat((FIND_TEXT_MAX / 4) * 3 - 1)}`;
  const full = (text: string, count: number): string =>
    JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'main', title: 'Main', items: Array.from({ length: count }, (_, n) => ({ id: `t${n}`, type: 'text', x: 0, y: n, text })) }] });

  test('a query that almost matches everywhere, over a full drawings file and over a large screen', () => {
    const file = board(full('a'.repeat(10_000), 480));
    noSlower((query) => findInDrawings(file, ['main'], query, plain).matches.length);
    const screen = `<body><p>${'a'.repeat(1_900_000)}</p></body>`;
    noSlower((query) => findInSource(screen, query, plain).matches.length);
  });

  test('the long-query search finds the same places as the plain one', () => {
    const long = 'abcab'.repeat(20);
    const text = `xx${long}${long}abc${long}`;
    const want: number[] = [];
    for (let at = text.indexOf(long); at !== -1; at = text.indexOf(long, at + long.length)) want.push(at);
    assert.ok(want.length >= 3);
    assert.deepEqual(findInText(text, long, { matchCase: true, wholeWord: false }).matches.map((one) => one.from), want);
  });

  test('a rich text of thousands of runs, each with matches, and every place of the cap replaced', () => {
    const runs = Array.from({ length: 2000 }, () => ({ t: 'a-' }));
    const text = JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'main', title: 'Main', items: Array.from({ length: 5 }, (_, n) => ({ id: `t${n}`, type: 'text', x: 0, y: n, text: { blocks: [{ type: 'p', runs }] } })) }] });
    within(3000, () => assert.equal(planned(text, 'a', 'b').count, FIND_MATCHES_MAX));
    assert.equal(planDrawingsReplace(full('a'.repeat(10_000), 2), ['main'], 'a', 'b', plain), 'too-many');
  });

  test('deep nesting is refused by the parser, never walked', () => {
    const deep = `{"schema":"design-chamber/board@1","x":${'['.repeat(100_000)}${']'.repeat(100_000)},"pages":[{"id":"main","title":"","items":[]}]}`;
    assert.equal(planDrawingsReplace(deep, ['main'], 'a', 'b', plain), 'unreadable');
  });
});
