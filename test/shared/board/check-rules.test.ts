// The board check's rules (documentation/specs/phase-4-whiteboard-technical.md AD-26 "Findings", §19.1 check-rules
// row): each finding code fires on its positive fixture and not on its negative one (overlap exemptions; contrast in
// the dark rendering only; a free end at 23 and 25 units; far at 39,999 and 40,001; tiny text at 9 and 10; a clipped
// fixed sticky); at most 5 of a code then "and N more"; ordered and deterministic; a 3,000-item stack stays bounded.
// Mutations that must turn it red: check light only; `>` vs `>=` at a threshold; exempt nothing from overlap.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { BOARD_RULE_CODES, boardFindings, boardModel, isMoreFinding, lineIndexOf, parseFindings, planPagesOf, segmentCrosses, type PlaceFn } from '../../../src/shared/board/check-rules.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import type { BoardFile, BoardItem } from '../../../src/shared/board/schema.ts';
import { CHECK_FINDINGS_PER_CODE } from '../../../src/shared/limits.ts';
import type { CheckCode, CheckFindingData } from '../../../src/shared/types.ts';
import { LOOKS, sticky } from './check-rules-fixtures.ts';
import { TEST_LOOK, boardOf } from './scene-fixtures.ts';

const findingsOf = (items: BoardItem[], place?: PlaceFn): CheckFindingData[] => {
  const board = boardOf(items);
  const text = serializeBoard(board);
  return boardFindings(boardModel(board, TEST_LOOK, place), LOOKS, lineIndexOf(text));
};
const codes = (findings: readonly CheckFindingData[], code: CheckCode): CheckFindingData[] => findings.filter((f) => f.code === code);
const only = (items: BoardItem[], code: CheckCode, place?: PlaceFn): CheckFindingData[] => codes(findingsOf(items, place), code);

describe('board-drawing', () => {
  const art = (id: string, paths: Record<string, unknown>[], layer: Record<string, unknown> = {}, x = 0): BoardItem =>
    ({ id, type: 'illustration', x, y: 0, w: 100, h: 100, layers: [{ name: 'one', visible: true, paths, ...layer }] }) as unknown as BoardItem;
  const good = 'M0 0 L100 0 L100 100 Z';

  test('a path that can\'t be read: one warning for the item, naming the layer, the path and why', () => {
    const hit = only([art('il_1', [{ d: good }, { d: 'M0 0 K5 5' }, { d: 'oops' }])], 'board-drawing');
    assert.equal(hit.length, 1);
    assert.deepEqual(hit[0]?.board?.ids, ['il_1']);
    assert.equal(hit[0]?.params?.field, 'path');
    assert.equal(hit[0]?.detail, 'Layer 1, path 2: The path data has something that is not a path command at character 6.');
  });

  test('a colour name the board doesn\'t know: one warning naming each once; palette names, hex and tokens pass', () => {
    const hit = only([art('il_1', [{ d: good, fill: 'crimson', stroke: 'teal' }, { d: good, fill: 'crimson' }])], 'board-drawing');
    assert.equal(hit.length, 1);
    assert.equal(hit[0]?.params?.field, 'colour');
    assert.equal(hit[0]?.detail, '"crimson", "teal"');
    assert.equal(only([art('il_2', [{ d: good, fill: 'terracotta', stroke: 'yellow' }, { d: good, fill: '#123456', stroke: 'token:--brand' }])], 'board-drawing').length, 0);
    assert.equal(only([art('il_3', [{ d: good }], { recolor: 'mauve' })], 'board-drawing')[0]?.detail, '"mauve"');
  });

  test('what is not drawn is not reported: a hidden layer, a colour a recolour replaces', () => {
    assert.equal(only([art('il_1', [{ d: 'oops', fill: 'crimson' }], { visible: false })], 'board-drawing').length, 0);
    assert.equal(only([art('il_2', [{ d: good, fill: 'crimson' }], { recolor: 'blue' })], 'board-drawing').length, 0);
  });

  test('both faults make one warning, and many colours are counted, not listed', () => {
    const paths = ['aa', 'bb', 'cc', 'dd', 'ee'].map((fill) => ({ d: good, fill }));
    assert.equal(only([art('il_1', paths)], 'board-drawing')[0]?.detail, '"aa", "bb", "cc" and 2 more');
    const both = only([art('il_2', [{ d: good, fill: 'crimson' }, { d: 'oops' }])], 'board-drawing');
    assert.equal(both.length, 1);
    assert.equal(both[0]?.params?.field, 'path');
  });

  test('past 5 drawings: one "and N more"', () => {
    const many = Array.from({ length: CHECK_FINDINGS_PER_CODE + 3 }, (_, n) => art(`il_${n}`, [{ d: 'oops' }], {}, n * 200));
    const hit = only(many, 'board-drawing');
    assert.equal(hit.length, CHECK_FINDINGS_PER_CODE + 1);
    assert.ok(isMoreFinding(hit.at(-1) as CheckFindingData));
    assert.equal(hit.at(-1)?.params?.count, 3);
  });
});

describe('board-overlap', () => {
  test('two stickies sharing half their area overlap; a quarter does not', () => {
    const hit = only([sticky('st_1', 0, 0), sticky('st_2', 100, 0)], 'board-overlap');
    assert.equal(hit.length, 1);
    assert.deepEqual(hit[0]?.board?.ids, ['st_1', 'st_2']);
    assert.equal(hit[0]?.board?.page, 'pg_1');
    assert.equal(hit[0]?.screen, 'pg_1');
    assert.equal(hit[0]?.file, 'board.json');
    assert.equal(hit[0]?.viewport, null);
    assert.equal(only([sticky('st_1', 0, 0), sticky('st_2', 150, 0)], 'board-overlap').length, 0);
  });

  test('the 30% line: exactly 30% of the smaller one is not reported, just over it is', () => {
    // Two 200 x 200 stickies: a shift of 140 shares 60 x 200 = 30% of 40,000; 139 shares 30.5%.
    assert.equal(only([sticky('st_1', 0, 0), sticky('st_2', 140, 0)], 'board-overlap').length, 0);
    assert.equal(only([sticky('st_1', 0, 0), sticky('st_2', 139, 0)], 'board-overlap').length, 1);
  });

  test('exemptions: its own section, a decoration, connectors and strokes, two items the user placed', () => {
    const section: BoardItem = { id: 'sec_1', type: 'section', title: 'S', x: 0, y: 0, w: 800, h: 600 };
    assert.equal(only([section, sticky('st_1', 10, 60, { in: 'sec_1' })], 'board-overlap').length, 0);
    assert.equal(only([sticky('st_1', 0, 0), { id: 'em_1', type: 'emoji', char: 'x', x: 10, y: 10, w: 150, h: 150 }], 'board-overlap').length, 0);
    assert.equal(only([sticky('st_1', 0, 0), { id: 'dt_1', type: 'dot', x: 10, y: 10, w: 150, h: 150 }], 'board-overlap').length, 0);
    assert.equal(only([sticky('st_1', 0, 0, { by: 'user' }), sticky('st_2', 50, 0, { by: 'user' })], 'board-overlap').length, 0);
    // One by the user is still reported.
    assert.equal(only([sticky('st_1', 0, 0, { by: 'user' }), sticky('st_2', 50, 0)], 'board-overlap').length, 1);
    // An item on a section it is not in is reported.
    assert.equal(only([section, sticky('st_1', 10, 60)], 'board-overlap').length, 1);
  });
});

describe('board-text-clipped', () => {
  const long = 'This is a long piece of text that cannot fit into a small fixed sticky at all, no matter what.';
  test('a fixed sticky with too much text is cut; an auto one grows instead', () => {
    const hit = only([sticky('st_8f2k', 0, 0, { fit: 'fixed', h: 60, text: long })], 'board-text-clipped');
    assert.equal(hit.length, 1);
    assert.equal(hit[0]?.params?.field, 'fixed');
    assert.equal(hit[0]?.detail, 'This is a long piece of…');
    const text = serializeBoard(boardOf([sticky('st_8f2k', 0, 0, { fit: 'fixed', h: 60, text: long })]));
    assert.equal(hit[0]?.board?.line, text.split('\n').findIndex((line) => line.includes('"st_8f2k"')) + 1);
    assert.equal(only([sticky('st_8f2k', 0, 0, { h: 60, text: long })], 'board-text-clipped').length, 0);
  });

  test('the excerpt carries no bidi control and no invisible character', () => {
    const text = `\u202eReversed \u2066isolated\u2069 zero\u200bwi\u00ad\u180e\u2063\u3164\ufe0f\u{e0049}\u{e0067}dth \ufeffmark and a long tail of words that will not fit`;
    const hit = only([sticky('st_bidi', 0, 0, { fit: 'fixed', h: 40, text })], 'board-text-clipped');
    assert.equal(hit.length, 1);
    assert.ok(!/[\u202e\u2066\u2069\u200b\ufeff\u00ad\u180e\u2061-\u2064\u3164\ufe00-\ufe0f\u{e0000}-\u{e007f}]/u.test(hit[0]?.detail ?? ''), hit[0]?.detail);
    assert.match(hit[0]?.detail ?? '', /^Reversed isolated zerowi/);
  });

  test('a shape whose text does not fit is cut', () => {
    const hit = only([{ id: 'sh_1', type: 'shape', shape: 'rect', x: 0, y: 0, w: 60, h: 30, text: long }], 'board-text-clipped');
    assert.equal(hit[0]?.params?.field, 'shape');
  });
});

describe('board-text-tiny', () => {
  test('9 units is reported, 10 is not', () => {
    const at = (size: number): CheckFindingData[] => only([{ id: 'tx_1', type: 'text', text: 'small words', size, x: 0, y: 0 }], 'board-text-tiny');
    assert.equal(at(9).length, 1);
    assert.equal(at(9)[0]?.params?.px, 9);
    assert.equal(at(10).length, 0);
  });
});

describe('board-contrast', () => {
  test('a custom white sticky passes in light and fails in dark, and says dark', () => {
    const hit = only([sticky('st_w', 0, 0, { color: '#ffffff' })], 'board-contrast');
    assert.equal(hit.length, 1);
    assert.equal(hit[0]?.params?.scheme, 'dark');
    assert.equal(hit[0]?.params?.min, 4.5);
    assert.ok((hit[0]?.params?.ratio ?? 99) < 4.5);
  });

  test('a custom dark sticky fails in light', () => {
    const hit = only([sticky('st_k', 0, 0, { color: '#202020' })], 'board-contrast');
    assert.equal(hit[0]?.params?.scheme, 'light');
  });

  test('palette colours pass in both renderings', () => {
    for (const color of ['yellow', 'blue', 'green', 'gray', 'white']) assert.equal(only([sticky('st_p', 0, 0, { color })], 'board-contrast').length, 0, color);
  });

  test('a text item is read against its section', () => {
    const items: BoardItem[] = [
      { id: 'sec_1', type: 'section', title: 'S', x: 0, y: 0, w: 800, h: 600 },
      { id: 'tx_1', type: 'text', text: 'hello', color: '#f1f0ec', in: 'sec_1', x: 20, y: 80 },
    ];
    assert.equal(only(items, 'board-contrast').length, 1);
  });
});

describe('board-connector-loose', () => {
  const target = sticky('st_a', 0, 0);
  const free = (x: number): BoardItem => ({ id: 'cn_1', type: 'connector', from: { item: 'st_a' }, to: { x, y: 100 } });
  test('a free end 25 units from every item is loose; 23 units is not', () => {
    assert.equal(only([target, free(225)], 'board-connector-loose').length, 1);
    assert.equal(only([target, free(223)], 'board-connector-loose').length, 0);
    assert.equal(only([target, free(225)], 'board-connector-loose')[0]?.params?.field, 'to');
  });

  test('an end naming a missing item is loose and names it', () => {
    const hit = only([target, { id: 'cn_2', type: 'connector', from: { item: 'st_a' }, to: { item: 'st_gone' } }], 'board-connector-loose');
    assert.deepEqual(hit[0]?.board?.ids, ['cn_2', 'st_gone']);
  });

  test('both ends free is loose', () => {
    const hit = only([target, { id: 'cn_3', type: 'connector', from: { x: 10, y: 10 }, to: { x: 100, y: 100 } }], 'board-connector-loose');
    assert.equal(hit[0]?.params?.field, 'both');
  });

  test('attached at both ends is not', () => {
    assert.equal(only([target, sticky('st_b', 600, 0), { id: 'cn_4', type: 'connector', from: { item: 'st_a' }, to: { item: 'st_b' } }], 'board-connector-loose').length, 0);
  });
});

describe('board-connector-crosses', () => {
  test('a line through an item it does not join; a section in the way does not count', () => {
    const items: BoardItem[] = [sticky('st_a', 0, 0), sticky('st_b', 1000, 0), sticky('st_c', 500, 0), { id: 'cn_1', type: 'connector', from: { item: 'st_a' }, to: { item: 'st_b' } }];
    const hit = only(items, 'board-connector-crosses');
    assert.deepEqual(hit[0]?.board?.ids, ['cn_1', 'st_c']);
    const clear: BoardItem[] = [sticky('st_a', 0, 0), sticky('st_b', 1000, 0), { id: 'sec_1', type: 'section', title: 'S', x: 300, y: -100, w: 500, h: 500 }, { id: 'cn_1', type: 'connector', from: { item: 'st_a' }, to: { item: 'st_b' } }];
    assert.equal(only(clear, 'board-connector-crosses').length, 0);
  });

  test('segmentCrosses: through, along the edge, beside', () => {
    const box = { x: 0, y: 0, w: 100, h: 100 };
    assert.equal(segmentCrosses({ x: -10, y: 50 }, { x: 110, y: 50 }, box), true);
    assert.equal(segmentCrosses({ x: -10, y: 0 }, { x: 110, y: 0 }, box), false);
    assert.equal(segmentCrosses({ x: -10, y: 150 }, { x: 110, y: 150 }, box), false);
  });
});

describe('board-far', () => {
  // st_a and st_b make the median box x 300 to 500; st_far's centre is at x + 100, so its distance is x - 400.
  const at = (x: number): CheckFindingData[] => only([sticky('st_a', 0, 0), sticky('st_b', 300, 0), sticky('st_far', x, 0)], 'board-far');
  test('40,001 units away is far; 39,999 is not', () => {
    const hit = at(40_401);
    assert.equal(hit.length, 1);
    assert.deepEqual(hit[0]?.board?.ids, ['st_far']);
    assert.equal(hit[0]?.params?.px, 40_401);
    assert.equal(at(40_399).length, 0);
  });
});

describe('sections', () => {
  const section: BoardItem = { id: 'sec_ideas', type: 'section', title: 'Ideas', x: 0, y: 0, w: 800, h: 600 };
  test('an item half outside its section is reported; a quarter is not', () => {
    const hit = only([section, sticky('st_3', 700, 100, { in: 'sec_ideas' })], 'board-outside-section');
    assert.deepEqual(hit[0]?.board?.ids, ['st_3', 'sec_ideas']);
    assert.equal(hit[0]?.board?.section, 'sec_ideas');
    assert.equal(only([section, sticky('st_3', 650, 100, { in: 'sec_ideas' })], 'board-outside-section').length, 0);
  });

  test('a section without a size is checked as big as it is drawn: it grows to the items in it, placed or not', () => {
    const grows: BoardItem = { id: 'sec_ideas', type: 'section', title: 'Ideas', x: 0, y: 0 };
    // Mutation: draw it at the default 800 by 600: the sticky is reported.
    assert.deepEqual(only([grows, sticky('st_3', 100, 900, { in: 'sec_ideas' })], 'board-outside-section'), []);
  });

  test('an empty section is a note', () => {
    assert.deepEqual(only([section], 'board-section-empty')[0]?.board?.ids, ['sec_ideas']);
    assert.equal(only([section, sticky('st_1', 10, 60, { in: 'sec_ideas' })], 'board-section-empty').length, 0);
  });

  test('a sized section whose placed items reach past it is too small, with its member count', () => {
    const members = [sticky('st_1', 0, 0, { in: 'sec_ideas' }), { id: 'st_2', type: 'sticky', text: 'b', in: 'sec_ideas' } as BoardItem];
    const spill: PlaceFn = () => new Map([['st_2', { x: 900, y: 0, w: 200, h: 200 }]]);
    const fits: PlaceFn = () => new Map([['st_2', { x: 300, y: 100, w: 200, h: 200 }]]);
    const hit = only([section, ...members], 'board-section-small', spill);
    assert.equal(hit[0]?.params?.count, 2);
    assert.equal(only([section, ...members], 'board-section-small', fits).length, 0);
    // An item the agent placed outside is outside-section, not section-small.
    assert.equal(only([section, sticky('st_9', 900, 0, { in: 'sec_ideas' })], 'board-section-small').length, 0);
  });
});

describe('placement', () => {
  test('items without a position are placed as the editor places them, so they overlap nothing and sit inside their section', () => {
    const items: BoardItem[] = [
      { id: 'sec_ideas', type: 'section', title: 'Ideas', x: 0, y: 0 },
      ...Array.from({ length: 6 }, (_, n) => ({ id: `st_${n}`, type: 'sticky', text: `idea ${n}`, in: 'sec_ideas' }) as BoardItem),
      ...Array.from({ length: 4 }, (_, n) => ({ id: `fr_${n}`, type: 'sticky', text: `free ${n}` }) as BoardItem),
    ];
    const found = findingsOf(items);
    for (const code of ['board-overlap', 'board-outside-section', 'board-section-small', 'board-section-empty', 'board-far'] as const) assert.deepEqual(codes(found, code), [], code);
  });
});

describe('caps, order and hostile input', () => {
  test('at most 5 of a code, then one "and N more" entry with the count', () => {
    const items = Array.from({ length: 8 }, (_, n) => sticky(`st_${n}`, n * 1000, 0, { color: '#ffffff' }));
    const hit = only(items, 'board-contrast');
    assert.equal(hit.length, CHECK_FINDINGS_PER_CODE + 1);
    const last = hit[hit.length - 1];
    assert.ok(last !== undefined && isMoreFinding(last));
    assert.equal(last?.params?.count, 3);
    assert.deepEqual(hit.slice(0, 5).map((f) => f.board?.ids[0]), ['st_0', 'st_1', 'st_2', 'st_3', 'st_4']);
  });

  test('findings come in the code order, and the same board gives the same list', () => {
    const items = [sticky('st_1', 0, 0, { color: '#ffffff' }), sticky('st_2', 50, 0), { id: 'sec_x', type: 'section', title: 'x', x: 5000, y: 0, w: 100, h: 100 } as BoardItem];
    const first = findingsOf(items);
    assert.deepEqual(first, findingsOf(items));
    const order = first.map((f) => BOARD_RULE_CODES.indexOf(f.code));
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
  });

  test('3,000 stickies in one stack: bounded findings, under 3 s', () => {
    const items = Array.from({ length: 3000 }, (_, n) => sticky(`st_${n}`, 0, 0, { text: '' }));
    const started = performance.now();
    const hit = only(items, 'board-overlap');
    const ms = performance.now() - started;
    assert.equal(hit.length, CHECK_FINDINGS_PER_CODE + 1);
    assert.equal(hit[hit.length - 1]?.params?.count, (3000 * 2999) / 2 - CHECK_FINDINGS_PER_CODE);
    assert.ok(ms < 3000, `${Math.round(ms)} ms`);
  });

  test('ids that would not be safe never reach a finding', () => {
    // The parser refuses such ids; the rule layer still filters them if a caller hands one in.
    const hit = only([sticky('st_1', 0, 0), { id: 'cn_1', type: 'connector', from: { item: 'st_1' }, to: { item: '../x' } }], 'board-connector-loose');
    assert.deepEqual(hit[0]?.board?.ids, ['cn_1']);
  });
});

describe('parseFindings', () => {
  test('a broken file is board-invalid with the problem and its line; a cap is board-cap', () => {
    const broken = parseFindings(parseBoard('{"schema":"design-chamber/board@1","pages":[{"id":"pg_1","title":"P","items":[\n{"id":"a","type":"sticky"},\n{"id":"a","type":"sticky"}]}]}'));
    assert.equal(broken.length, 1);
    assert.equal(broken[0]?.code, 'board-invalid');
    assert.match(broken[0]?.detail ?? '', /line 3/);
    const big = parseFindings(parseBoard(`{"schema":"design-chamber/board@1","pages":[${Array.from({ length: 60 }, (_, n) => `{"id":"p${n}","title":"P","items":[]}`).join(',')}]}`));
    assert.equal(big[0]?.code, 'board-cap');
  });

  test('not JSON at all, and a hostile deep nest, are findings, never a throw', () => {
    assert.equal(parseFindings(parseBoard('{ nope'))[0]?.code, 'board-invalid');
    assert.equal(parseFindings(parseBoard(`${'['.repeat(100_000)}${']'.repeat(100_000)}`))[0]?.code, 'board-invalid');
  });

  test('tolerated problems are board-problem on their page, at most 5 then the count', () => {
    const items = Array.from({ length: 7 }, (_, n) => `{"id":"u${n}","type":"wobble","x":0,"y":0}`).join(',\n');
    const found = parseFindings(parseBoard(`{"schema":"design-chamber/board@1","pages":[{"id":"pg_1","title":"P","items":[\n${items}]}]}`));
    assert.equal(found.length, 6);
    assert.equal(found[0]?.board?.page, 'pg_1');
    assert.deepEqual(found[0]?.board?.ids, ['u0']);
    assert.equal(found[0]?.board?.line, 2);
    assert.equal(found[5]?.params?.count, 2);
  });
});

describe('planPagesOf', () => {
  test('sections with their parents, and only items in no section as loose', () => {
    const board: BoardFile = boardOf([
      { id: 'sec_a', type: 'section', title: 'A', x: 0, y: 0, w: 800, h: 600 },
      { id: 'sec_b', type: 'section', title: 'B', in: 'sec_a', x: 20, y: 60, w: 300, h: 300 },
      sticky('st_in', 40, 80, { in: 'sec_b' }),
      sticky('st_out', 2000, 0),
      sticky('st_a', 2400, 0),
      { id: 'cn_1', type: 'connector', from: { item: 'st_out' }, to: { item: 'st_a' } },
    ]);
    const [page] = planPagesOf(boardModel(board, TEST_LOOK));
    assert.deepEqual(page?.sections.map((s) => [s.id, s.parent]), [
      ['sec_a', null],
      ['sec_b', 'sec_a'],
    ]);
    assert.deepEqual(page?.loose.map((l) => l.id), ['st_out', 'st_a']);
    assert.equal(page?.itemCount, 6);
  });
});
