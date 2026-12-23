// What the agent put inside something the user added this turn, and the user then changed, is the user's change too.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { boardAdapter, boardEditOf, type BoardEdit } from '../../../src/service/guard/board-adapter.ts';
import { applyOps } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import type { BoardFile, BoardOp } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';

const note = (id: string, text: string) => ({ id, type: 'sticky', x: 0, y: 0, w: 200, h: 200, text });
const START = parseBoard(JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'Ideas', items: [note('st_1', 'One'), { id: 'mm_1', type: 'mindmap', x: 0, y: 900, root: { id: 't_0', text: 'Root' } }] }] }));

/** The user adds `mine`; the agent reads that and adds `theirs` inside it; the user does `then` to it; the agent saves its copy from before that, with one more note. */
const run = (mine: BoardOp, theirs: BoardOp, then: BoardOp): string => {
  assert.ok(START.ok);
  let now: BoardFile = START.board;
  let held: BoardEdit[] = [];
  const user = (op: BoardOp, n: number): void => {
    const edit = boardEditOf(`e_0000000${n}`, n, now, [op]);
    assert.ok(edit !== null);
    held = boardAdapter.fold(held, edit);
    now = applyOps(now, [op]).board;
  };
  user(mine, 1);
  now = applyOps(now, [theirs]).board;
  assert.equal(boardAdapter.apply(serializeBoard(now), held).text, null);
  const copy = now;
  user(then, 2);
  const next = serializeBoard(applyOps(copy, [{ op: 'add', page: 'pg_1', item: note('st_z', 'More') as never }]).board);
  return boardAdapter.apply(next, held).text ?? next;
};
const page: BoardOp = { op: 'page-add', page: { id: 'pg_u', title: 'Mine', parent: null }, index: 1 };
const onPage: BoardOp = { op: 'add', page: 'pg_u', item: note('st_a', 'Agent words') as never };
const topic: BoardOp = { op: 'topic-add', map: 'mm_1', parent: 't_0', index: 0, topic: { id: 't_u', text: 'Mine' } };
const under: BoardOp = { op: 'topic-add', map: 'mm_1', parent: 't_u', index: 0, topic: { id: 't_a', text: 'Agent words' } };

test('the agent’s note on a page the user added: the user’s words on it stay', () => {
  const text = run(page, onPage, { op: 'set', id: 'st_a', props: { text: 'User words' } });
  assert.match(text, /User words/);
  assert.doesNotMatch(text, /Agent words/);
});
test('the agent’s note on a page the user added: the user’s removal stays', () => {
  assert.doesNotMatch(run(page, onPage, { op: 'remove', id: 'st_a' }), /Agent words/);
});
test('the agent’s topic under a topic the user added: the user’s words on it stay', () => {
  assert.match(run(topic, under, { op: 'topic-set', map: 'mm_1', id: 't_a', props: { text: 'User words' } }), /User words/);
});
test('the agent’s topic under a topic the user added: the user’s removal stays', () => {
  assert.doesNotMatch(run(topic, under, { op: 'topic-remove', map: 'mm_1', id: 't_a' }), /Agent words/);
});
