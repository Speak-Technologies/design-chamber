// "Connect to…" (click only): the rules of choosing the other end of a connector. Who can be picked and why a pick is
// refused, the reading order the keyboard walks (Find's list), the step with Tab and the arrows, when the button is
// offered, and the one `add` a pick makes with the last connector style.
// Mutations that must turn it red (each was run): the item itself allowed as a target; a connector allowed as a target;
// an item in a hidden section pickable or in the order; "already connected" read both ways (the other direction refused);
// a locked item refused (the decision is that it is allowed); the order sorted by id, not by place; Tab not wrapping at the
// end; the button offered for two selected items or for a connector; the connector made with the default style, not the
// last one; side and `at` written on the ends (the end must slide); two ends named the same item.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { orderedItems } from '../../../src/shared/board/find.ts';
import { applyOps } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import type { BoardItem } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import {
  CONNECT_ARIA,
  CONNECT_LABEL,
  CONNECT_TITLE,
  PICK_CANCEL,
  PICK_CANCELLED,
  PICK_GONE,
  PICK_KEYS_SENTENCE,
  PICK_NONE_YET,
  PICK_SENTENCE,
  PICK_SENTENCE_TOUCH,
  READ_ONLY_SENTENCE,
  alreadyConnected,
  canStartFrom,
  checkTarget,
  connectPickOps,
  connectable,
  madeSentence,
  pickOrder,
  stepPick,
} from '../../../src/ui/model/board/connect-pick-model.ts';
import { DEFAULT_TOOL_STYLE, type ConnectorStyle } from '../../../src/ui/model/board/tools/style.ts';
import { board, page } from '../../shared/board/helpers.ts';

const sticky = (id: string, x: number, y: number, more: Record<string, unknown> = {}): Record<string, unknown> => ({ id, type: 'sticky', x, y, w: 200, h: 200, text: id, color: 'yellow', ...more });
const line = (id: string, from: string, to: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({ id, type: 'connector', from: { item: from }, to: { item: to }, ...more });
const frame = (x: number, y: number) => ({ x, y, w: 200, h: 200, rotation: 0 });
const taken = (): boolean => false;

/** A page: a, b, c in a row, d below them, a locked note, a hidden section holding h, a section holding s1 and s2, a group. */
const fixture = () =>
  page('pg_1', [
    sticky('a', 0, 0),
    sticky('b', 300, 0),
    sticky('c', 600, 0),
    sticky('d', 0, 400),
    sticky('locked', 300, 400, { lock: true }),
    { id: 'hid', type: 'section', x: 0, y: 900, w: 500, h: 400, title: 'Hidden', hidden: true },
    sticky('h', 20, 920, { in: 'hid' }),
    { id: 'sec', type: 'section', x: 700, y: 400, w: 600, h: 400, title: 'Section' },
    sticky('s1', 720, 440, { in: 'sec' }),
    sticky('s2', 960, 440, { in: 'sec' }),
    { id: 'grp', type: 'group', members: ['a', 'b'] },
    line('c1', 'a', 'b'),
  ]);

describe('who can be picked', () => {
  const p = fixture();

  test('another item is ok', () => {
    assert.deepEqual(checkTarget(p, 'a', 'c'), { ok: true });
    assert.deepEqual(checkTarget(p, 'a', 'd'), { ok: true });
  });

  test('a section is ok, and so is an item in a section', () => {
    assert.deepEqual(checkTarget(p, 'a', 'sec'), { ok: true });
    assert.deepEqual(checkTarget(p, 'a', 's1'), { ok: true });
  });

  test('the item itself is refused, with a sentence', () => {
    const r = checkTarget(p, 'a', 'a');
    assert.ok(!r.ok);
    assert.match(r.sentence, /itself/);
  });

  test('a connector and a group are refused', () => {
    const one = checkTarget(p, 'a', 'c1');
    const two = checkTarget(p, 'a', 'grp');
    assert.ok(!one.ok && /line/i.test(one.sentence));
    assert.ok(!two.ok && /group/i.test(two.sentence));
  });

  test('an item inside a hidden section is refused, the section itself is not', () => {
    const r = checkTarget(p, 'a', 'h');
    assert.ok(!r.ok);
    assert.match(r.sentence, /hidden section/);
    assert.deepEqual(checkTarget(p, 'a', 'hid'), { ok: true });
  });

  test('an item the page does not have (another page, or gone) is refused', () => {
    const r = checkTarget(p, 'a', 'zzz');
    assert.ok(!r.ok);
    assert.match(r.sentence, /isn’t on this page/);
    assert.ok(!checkTarget(p, 'a', '__proto__').ok);
    assert.ok(!checkTarget(p, 'a', '').ok);
  });

  test('two items already joined from this one to that one are refused; the other way round is a new connector', () => {
    const r = checkTarget(p, 'a', 'b');
    assert.ok(!r.ok);
    assert.match(r.sentence, /already connected/);
    assert.deepEqual(checkTarget(p, 'b', 'a'), { ok: true });
    assert.ok(alreadyConnected(p, 'a', 'b'));
    assert.ok(!alreadyConnected(p, 'b', 'a'));
  });

  test('a free end or a point end is not a connection to an item', () => {
    const q = page('pg_1', [sticky('a', 0, 0), sticky('b', 300, 0), { id: 'free', type: 'connector', from: { item: 'a' }, to: { x: 500, y: 500 } }, { id: 'weird', type: 'connector', from: 'a', to: null }]);
    assert.ok(!alreadyConnected(q, 'a', 'b'));
    assert.deepEqual(checkTarget(q, 'a', 'b'), { ok: true });
  });

  test('a locked item is a fine target, as it is for the Connector tool: a lock keeps it from being changed, a new connector changes nothing in it', () => {
    assert.deepEqual(checkTarget(p, 'a', 'locked'), { ok: true });
    assert.deepEqual(checkTarget(p, 'locked', 'a'), { ok: true });
    const q = page('pg_1', [{ id: 'lsec', type: 'section', x: 0, y: 0, w: 500, h: 500, lock: true }, sticky('in', 20, 20, { in: 'lsec' }), sticky('out', 600, 0)]);
    assert.deepEqual(checkTarget(q, 'out', 'in'), { ok: true });
  });

  test('which kinds a connector can end on', () => {
    for (const type of ['sticky', 'text', 'shape', 'section', 'image', 'table', 'mindmap', 'sticker', 'emoji', 'stroke']) assert.ok(connectable(type), type);
    for (const type of ['connector', 'group']) assert.ok(!connectable(type), type);
  });
});

describe('the keyboard order', () => {
  const p = fixture();
  const boxes = new Map(p.items.filter((item) => typeof item.x === 'number').map((item) => [item.id, { x: Number(item.x), y: Number(item.y), w: Number(item.w ?? 200), h: Number(item.h ?? 200) }] as const));

  test('is the reading order Find walks: rows from the top, left to right, a section then what it holds', () => {
    const order = pickOrder(p, 'zzz', boxes);
    const find = orderedItems(p, { boxes }).map((entry) => entry.item.id);
    // The same walk, less what a connector cannot end on (the connector and the group).
    assert.deepEqual(order, find.filter((id) => id !== 'c1' && id !== 'grp'));
    assert.deepEqual(order.slice(0, 4), ['a', 'b', 'c', 'd']);
    assert.ok(order.indexOf('sec') < order.indexOf('s1') && order.indexOf('s1') < order.indexOf('s2'));
  });

  test('leaves out the item it starts from, connectors, groups, what a hidden section holds and what is already joined', () => {
    const order = pickOrder(p, 'a', boxes);
    assert.ok(!order.includes('a') && !order.includes('c1') && !order.includes('grp') && !order.includes('h'));
    assert.ok(!order.includes('b'), 'a to b is already a connector');
    assert.ok(order.includes('hid'), 'the hidden section itself is on the board');
    assert.ok(order.includes('locked'));
  });

  test('every item in it is one checkTarget accepts', () => {
    for (const from of ['a', 'b', 'd', 's1']) for (const id of pickOrder(p, from, boxes)) assert.deepEqual(checkTarget(p, from, id), { ok: true }, `${from} to ${id}`);
  });

  test('an item without a place comes last, in file order', () => {
    const q = page('pg_1', [{ id: 'loose', type: 'sticky', text: 'x' }, sticky('a', 0, 0), sticky('b', 300, 0)]);
    const order = pickOrder(q, 'zzz', new Map([['a', { x: 0, y: 0, w: 200, h: 200 }], ['b', { x: 300, y: 0, w: 200, h: 200 }]]));
    assert.deepEqual(order, ['a', 'b', 'loose']);
  });

  test('works without boxes (the file placed them) and on a page of hostile ids', () => {
    assert.ok(pickOrder(p, 'a').length > 0);
    const hostile = page('pg_1', [sticky('__proto__', 0, 0), sticky('constructor', 300, 0), { id: 'x'.repeat(5000), type: 'sticky', x: 0, y: 300 }]);
    assert.equal(pickOrder(hostile, 'nope').length, 3);
  });

  test('the one-pass set leaves out only the targets joined from this item, the same as the per-item scan', () => {
    const q = page('pg_1', [
      sticky('a', 0, 0),
      sticky('b', 300, 0),
      sticky('c', 600, 0),
      sticky('d', 900, 0),
      line('l1', 'a', 'b'),
      line('l2', 'b', 'c'),
      line('l3', 'a', 'd'),
      line('l4', 'a', 'd'),
      { id: 'lfree', type: 'connector', from: { item: 'a' }, to: { x: 500, y: 500 } },
      line('lother', 'd', 'a'),
    ]);
    const order = pickOrder(q, 'a');
    assert.deepEqual(order, ['c']);
    assert.ok(!order.includes('b') && !order.includes('d'));
    assert.ok(order.includes('c'), 'b to c is not a connector from a');
    assert.deepEqual(pickOrder(q, 'b'), ['a', 'd']);
    for (const from of ['a', 'b', 'c', 'd']) {
      for (const to of ['a', 'b', 'c', 'd']) {
        if (from === to) continue;
        assert.equal(alreadyConnected(q, from, to), q.items.some((item) => item.type === 'connector' && JSON.stringify(item.from) === JSON.stringify({ item: from }) && JSON.stringify(item.to) === JSON.stringify({ item: to })), `${from} to ${to}`);
      }
    }
  });
});

describe('Tab and the arrow keys', () => {
  const order = ['a', 'b', 'c'];

  test('the first press lands on the first item (the last one going back), then they step', () => {
    assert.equal(stepPick(order, null, 1), 'a');
    assert.equal(stepPick(order, null, -1), 'c');
    assert.equal(stepPick(order, 'a', 1), 'b');
    assert.equal(stepPick(order, 'b', -1), 'a');
  });

  test('past either end it goes round, so the keyboard is never stuck', () => {
    assert.equal(stepPick(order, 'c', 1), 'a');
    assert.equal(stepPick(order, 'a', -1), 'c');
  });

  test('an item that left the list, or an empty list, is handled', () => {
    assert.equal(stepPick(order, 'gone', 1), 'a');
    assert.equal(stepPick(order, 'gone', -1), 'c');
    assert.equal(stepPick([], null, 1), null);
    assert.equal(stepPick([], 'a', -1), null);
    assert.equal(stepPick(['only'], 'only', 1), 'only');
  });
});

describe('when the button is offered', () => {
  const p = fixture();
  const item = (id: string): BoardItem => p.items.find((one) => one.id === id) as BoardItem;

  test('for one item a connector can start from', () => {
    assert.ok(canStartFrom([item('a')]));
    assert.ok(canStartFrom([item('sec')]));
    assert.ok(canStartFrom([item('locked')]));
  });

  test('not for nothing, two items, a connector or a group', () => {
    assert.ok(!canStartFrom([]));
    assert.ok(!canStartFrom([item('a'), item('b')]));
    assert.ok(!canStartFrom([item('c1')]));
    assert.ok(!canStartFrom([item('grp')]));
  });
});

describe('the connector a pick makes', () => {
  const p = fixture();
  const last: ConnectorStyle = { route: 'curved', start: 'circle', end: 'filled', color: 'red', weight: 4, style: 'dashed' };

  test('one add from the first item to the second, both ends sliding on their items', () => {
    const made = connectPickOps(p, { id: 'a', frame: frame(0, 0) }, { id: 'c', frame: frame(600, 0) }, DEFAULT_TOOL_STYLE.connector, taken);
    assert.equal(made.ops.length, 1);
    const op = made.ops[0];
    assert.ok(op?.op === 'add' && op.page === 'pg_1');
    assert.deepEqual(op.item.from, { item: 'a' });
    assert.deepEqual(op.item.to, { item: 'c' });
    assert.equal(op.item.type, 'connector');
    assert.match(made.id, /^connector_\d+$/);
  });

  test('takes the last connector style: route, ends, colour, weight and dash', () => {
    const made = connectPickOps(p, { id: 'a', frame: frame(0, 0) }, { id: 'c', frame: frame(600, 0) }, last, taken);
    const op = made.ops[0];
    assert.ok(op?.op === 'add');
    assert.equal(op.item.route, 'curved');
    assert.deepEqual(op.item.heads, { start: 'circle', end: 'filled' });
    assert.deepEqual(op.item.line, { color: 'red', weight: 4, style: 'dashed' });
  });

  test('the default style is the arrow at right angles', () => {
    const made = connectPickOps(p, { id: 'a', frame: frame(0, 0) }, { id: 'c', frame: frame(600, 0) }, DEFAULT_TOOL_STYLE.connector, taken);
    const op = made.ops[0];
    assert.ok(op?.op === 'add');
    assert.equal(op.item.route, 'elbow');
    assert.deepEqual(op.item.heads, { start: 'none', end: 'arrow' });
    assert.ok(!('line' in op.item));
  });

  test('a new id each time, never one the board has', () => {
    const made = connectPickOps(p, { id: 'a', frame: frame(0, 0) }, { id: 'c', frame: frame(600, 0) }, DEFAULT_TOOL_STYLE.connector, (id) => id === 'connector_1');
    assert.equal(made.id, 'connector_2');
  });

  test('the board takes it as one step, it is then "already connected", and a save and read keeps it', () => {
    const made = connectPickOps(p, { id: 'a', frame: frame(0, 0) }, { id: 'c', frame: frame(600, 0) }, last, taken);
    const result = applyOps(board([p]), made.ops);
    assert.deepEqual(result.skipped, []);
    const after = result.board.pages[0];
    assert.ok(after !== undefined && alreadyConnected(after, 'a', 'c'));
    assert.ok(!checkTarget(after, 'a', 'c').ok);
    const reread = parseBoard(serializeBoard(result.board));
    assert.ok(reread.ok);
    assert.deepEqual(reread.problems, []);
    const saved = reread.board.pages[0]?.items.find((one) => one.id === made.id);
    assert.deepEqual(saved?.from, { item: 'a' });
    assert.deepEqual(saved?.to, { item: 'c' });
  });
});

describe('the words', () => {
  test('say what to do, in plain words, no em dash', () => {
    assert.equal(PICK_SENTENCE, 'Click the item to connect to. Esc to cancel.');
    assert.equal(PICK_SENTENCE_TOUCH, 'Tap the item to connect to.');
    assert.match(PICK_KEYS_SENTENCE, /Tab/);
    assert.match(PICK_KEYS_SENTENCE, /Enter/);
    for (const text of [PICK_SENTENCE, PICK_SENTENCE_TOUCH, PICK_KEYS_SENTENCE, PICK_CANCEL, PICK_CANCELLED, PICK_GONE, PICK_NONE_YET, READ_ONLY_SENTENCE, CONNECT_LABEL, CONNECT_ARIA, CONNECT_TITLE, madeSentence('Sticky: a', 'Sticky: b')]) {
      assert.doesNotMatch(text, /—/);
      assert.ok(text.length > 0);
    }
    assert.equal(CONNECT_LABEL, 'Connect to…');
    assert.equal(madeSentence('Sticky: a', 'Sticky: b'), 'Connected Sticky: a to Sticky: b.');
  });

  test('no word of typing or searching: the pick is by click', () => {
    for (const text of [PICK_SENTENCE, PICK_SENTENCE_TOUCH, PICK_KEYS_SENTENCE, CONNECT_LABEL, CONNECT_ARIA, CONNECT_TITLE]) assert.doesNotMatch(text, /type to|search|find a/i);
  });
});
