// What changed between two boards (whiteboard technical design AD-9, AD-20): the diff, the notice's counts, the
// notice's item-by-item Undo, and the hand-changes ledger entry (moves counted, never listed; system ops excluded).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { boardHandEdits, diffBoards, diffIds, handEditsFromTxs, HAND_EDIT_ADDED_MAX, invertDiff, isEmptyDiff, mergeBoardHandEdit, quoteText, summarizeDiff } from '../../../src/shared/board/diff.ts';
import { applyOps, findItem, findTopic } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import { rebase } from '../../../src/shared/board/rebase.ts';
import type { BoardFile, BoardOp } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import type { BoardHandEdit } from '../../../src/shared/types.ts';
import { board, page, parsed, randomBoard, randomOps } from './helpers.ts';

const BASE = (): BoardFile =>
  parsed(
    board([
      page('ideas', [
        { id: 'a', type: 'sticky', text: 'Pricing', x: 0, y: 0, color: 'yellow' },
        { id: 'b', type: 'shape', shape: 'rect', text: 'B', x: 300, y: 0 },
        { id: 'c', type: 'sticky', text: 'Old note', x: 600, y: 0 },
        { id: 'm', type: 'mindmap', x: 0, y: 400, root: { id: 'r', text: 'Root', children: [{ id: 't1', text: 'One' }, { id: 't2', text: 'Two' }] } },
      ]),
      page('risks', [{ id: 'd', type: 'sticky', text: 'D' }]),
    ]),
  );

const after = (ops: BoardOp[], from: BoardFile = BASE()): BoardFile => {
  const result = applyOps(from, ops);
  assert.deepEqual(result.skipped, []);
  return result.board;
};

describe('diffBoards and summarizeDiff', () => {
  test('lists every change by id and counts items once per page', () => {
    const a = BASE();
    const b = after([
      { op: 'set', id: 'a', props: { text: 'Pricing tiers', x: 40 } },
      { op: 'remove', id: 'c' },
      { op: 'add', page: 'ideas', item: { id: 'n', type: 'sticky', text: 'new' } },
      { op: 'topic-set', map: 'm', id: 't1', props: { text: 'Uno' } },
      { op: 'topic-move', map: 'm', id: 't2', parent: 't1', index: 0 },
      { op: 'move-to-page', id: 'd', page: 'ideas' },
      { op: 'page-set', id: 'risks', props: { title: 'Risks and bets' } },
      { op: 'board-set', props: { settings: { grid: 'lines' } } },
    ]);
    const diff = diffBoards(a, b);
    assert.deepEqual(diff.items.added, [{ id: 'n', page: 'ideas', type: 'sticky' }]);
    assert.deepEqual(diff.items.removed, [{ id: 'c', page: 'ideas', type: 'sticky' }]);
    assert.deepEqual(
      diff.items.changed.map((change) => [change.id, change.keys, change.fromPage]),
      [
        ['a', ['text', 'x'], null],
        ['d', [], 'risks'],
      ],
    );
    assert.deepEqual(diff.topics.changed, [
      { map: 'm', id: 't1', keys: ['text'] },
      { map: 'm', id: 't2', keys: ['parent'] },
    ]);
    assert.deepEqual(diff.pages.changed, [{ id: 'risks', keys: ['title'] }]);
    assert.deepEqual(diff.board, ['settings']);
    const summary = summarizeDiff(diff, a, b);
    assert.equal(summary.total, 5, 'a, c, n, d and the map m');
    assert.equal(summary.busiest, 'ideas');
    assert.deepEqual(summary.pages.map((entry) => [entry.page, entry.count]), [['ideas', 5]]);
    assert.equal(summary.pageChanges, 1);
  });

  test('equal boards: an empty diff', () => {
    assert.ok(isEmptyDiff(diffBoards(BASE(), BASE())));
    assert.equal(summarizeDiff(diffBoards(BASE(), BASE()), BASE(), BASE()).busiest, null);
  });
});

/** Seeds for the property tests (DC_SEEDS raises it for a long local run). */
const SEEDS = Number(process.env.DC_SEEDS ?? 200);

describe('invertDiff', () => {
  test('with no scope it gives the first board back exactly, over seeded random changes', () => {
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const a = parsed(randomBoard(seed));
      const b = applyOps(a, randomOps(a, seed * 11, 20)).board;
      const ops = invertDiff(a, b);
      const back = applyOps(b, ops);
      assert.deepEqual(back.skipped, [], `seed ${seed}`);
      assert.deepEqual(back.board, a, `seed ${seed}`);
      assert.deepEqual(invertDiff(a, a), [], `seed ${seed}: nothing to undo`);
    }
  });

  test("Undo in the notice reverts the agent's items only and keeps the user's later edits", () => {
    const base = BASE();
    const agent: BoardOp[] = [
      { op: 'set', id: 'a', props: { text: 'Agent text', color: 'pink' } },
      { op: 'remove', id: 'b' },
      { op: 'add', page: 'ideas', item: { id: 'agent-new', type: 'sticky', text: 'by agent' } },
      { op: 'topic-remove', map: 'm', id: 't2' },
    ];
    const theirs = after(agent, base);
    const scope = diffIds(diffBoards(base, theirs));
    const undo = invertDiff(base, theirs, scope);
    // Meanwhile the user edited another item and moved one of the agent's.
    const current = after([{ op: 'set', id: 'c', props: { text: 'user wrote this' } }], theirs);
    const merged = rebase(theirs, current, [{ id: 'undo', ops: undo }]);
    assert.deepEqual(merged.clashes, []);
    const result = merged.board;
    assert.equal((findItem(result, 'a')?.item as { text?: unknown }).text, 'Pricing');
    assert.equal((findItem(result, 'a')?.item as { color?: unknown }).color, 'yellow');
    assert.ok(findItem(result, 'b') !== null, 'the removed shape is back');
    assert.equal(findItem(result, 'agent-new'), null, 'the added sticky is gone');
    assert.equal(findTopic((findItem(result, 'm')?.item as { root: unknown }).root, 't2')?.parent?.id, 'r');
    assert.equal((findItem(result, 'c')?.item as { text?: unknown }).text, 'user wrote this', "the user's edit stays");
  });

  test('a mind map whose root the agent replaced (a new root id) gets its old tree back', () => {
    const a = BASE();
    const b = after([{ op: 'set', id: 'm', props: { root: { id: 'r2', text: 'New root', children: [{ id: 'u1', text: 'Fresh' }, { id: 't2', text: 'Two, kept' }] } } }], a);
    for (const scope of [undefined, new Set(['m']), new Set([...diffIds(diffBoards(a, b)), 'm'])]) {
      const ops = invertDiff(a, b, scope);
      // Mutation: leave the root out of a map's changed keys: no op comes back and the map stays as the agent left it.
      assert.ok(ops.length > 0, JSON.stringify(scope));
      const back = applyOps(b, ops);
      assert.deepEqual(back.skipped, []);
      assert.deepEqual(back.board, a, JSON.stringify(scope && [...scope]));
    }
  });

  test('a root swap whose old topics now live in another map brings back only what is free', () => {
    const a = after([{ op: 'add', page: 'risks', item: { id: 'm2', type: 'mindmap', root: { id: 'q', text: 'Other' } } }]);
    // The agent moved t1's topic into the other map under a new root there, and rebuilt `m` from scratch.
    const b = after(
      [
        { op: 'set', id: 'm', props: { root: { id: 'r2', text: 'New root' } } },
        { op: 'set', id: 'm2', props: { root: { id: 'q', text: 'Other', children: [{ id: 't1', text: 'One, moved' }] } } },
      ],
      a,
    );
    const back = applyOps(b, invertDiff(a, b, new Set(['m'])));
    assert.deepEqual(back.skipped, []);
    const root = (findItem(back.board, 'm')?.item as { root: unknown }).root;
    assert.equal(findTopic(root, 'r')?.topic.text, 'Root');
    assert.equal(findTopic(root, 't2')?.topic.text, 'Two');
    assert.equal(findTopic(root, 't1'), null, 'not a second copy of a topic that is in the other map');
    assert.ok(parseBoard(serializeBoard(back.board)).ok);
  });

  test('a scoped inverse touches nothing outside the scope', () => {
    for (let seed = 1; seed <= 100; seed += 1) {
      const a = parsed(randomBoard(seed));
      const b = applyOps(a, randomOps(a, seed * 5, 15)).board;
      const diff = diffBoards(a, b);
      const ids = [...diffIds(diff)];
      const scope = new Set(ids.filter((_, n) => n % 2 === 0));
      for (const op of invertDiff(a, b, scope)) {
        const touched = op.op === 'board-set' ? 'board' : op.op === 'topic-add' ? String(op.topic.id) : op.op === 'page-add' ? op.page.id : op.op === 'add' ? String(op.item.id) : (op as { id: string }).id;
        const map = op.op.startsWith('topic-') ? (op as { map: string }).map : null;
        assert.ok(scope.has(touched) || (map !== null && scope.has(map)), `seed ${seed}: ${JSON.stringify(op)}`);
      }
    }
  });
});

describe('the hand-changes ledger (AD-20)', () => {
  test('counts moves and resizes, lists adds, text changes and deletes, per board page', () => {
    const a = BASE();
    const b = after([
      { op: 'set', id: 'a', props: { text: 'Pricing tiers' } },
      { op: 'set', id: 'b', props: { x: 999, y: 4 } },
      { op: 'set', id: 'c', props: { w: 400 } },
      { op: 'set', id: 'd', props: { color: 'blue', x: 1 } },
      { op: 'add', page: 'ideas', item: { id: 'n1', type: 'sticky', text: 'new one' } },
      { op: 'remove', id: 'c' },
      { op: 'topic-set', map: 'm', id: 't1', props: { text: 'Uno' } },
      { op: 'page-add', page: { id: 'later', title: 'Later', parent: null }, index: 2 },
      { op: 'page-set', id: 'risks', props: { title: 'Risks and bets' } },
    ]);
    const edits = boardHandEdits(a, b);
    const ideas = edits.find((edit) => edit.page === 'ideas');
    assert.deepEqual(ideas, {
      kind: 'board',
      page: 'ideas',
      pageTitle: 'Page ideas',
      added: [{ id: 'n1', type: 'sticky', text: 'new one' }],
      addedMore: 0,
      moved: 1,
      resized: 0,
      restyled: 0,
      text: [
        { id: 'a', before: 'Pricing', after: 'Pricing tiers' },
        { id: 't1', before: 'One', after: 'Uno' },
      ],
      textMore: 0,
      deleted: [{ id: 'c', text: 'Old note' }],
      deletedMore: 0,
      pages: { added: [], renamed: [], deleted: [] },
      imported: null,
    });
    const risks = edits.find((edit) => edit.page === 'risks');
    assert.equal(risks?.moved, 1);
    assert.equal(risks?.restyled, 1);
    assert.deepEqual(risks?.pages.renamed, [['Page risks', 'Risks and bets']]);
    assert.deepEqual(edits.find((edit) => edit.page === 'later')?.pages.added, ['Later']);
    // Moves are counted, never listed: no id of a moved item appears anywhere.
    assert.ok(!JSON.stringify(edits).includes('"b"'));
  });

  test("Design Chamber's placement never counts", () => {
    const a = BASE();
    const txs = [
      { ops: [{ op: 'set', id: 'a', props: { text: 'mine' } }] as BoardOp[] },
      { system: true, ops: [{ op: 'set', id: 'b', props: { x: 1, y: 2, w: 3, h: 4 } }, { op: 'set', id: 'c', props: { x: 5, y: 6 } }] as BoardOp[] },
    ];
    const [edit] = handEditsFromTxs(a, txs);
    assert.equal(edit?.moved, 0);
    assert.equal(edit?.resized, 0);
    assert.deepEqual(edit?.text, [{ id: 'a', before: 'Pricing', after: 'mine' }]);
    assert.deepEqual(handEditsFromTxs(a, [txs[1] as (typeof txs)[number]]), [], 'placement alone makes no entry');
  });

  test('lists fold into counts past their caps', () => {
    const adds: BoardOp[] = Array.from({ length: 25 }, (_, n) => ({ op: 'add', page: 'risks', item: { id: `s${n}`, type: 'sticky', text: `note ${n}` } }));
    const [edit] = boardHandEdits(BASE(), after(adds));
    assert.equal(edit?.added.length, HAND_EDIT_ADDED_MAX);
    assert.equal(edit?.addedMore, 5);
  });

  test('consecutive entries for one page merge', () => {
    const one = boardHandEdits(BASE(), after([{ op: 'set', id: 'a', props: { text: 'step one', x: 5 } }, { op: 'add', page: 'ideas', item: { id: 'tmp', type: 'sticky', text: 'temp' } }]))[0] as BoardHandEdit;
    const two = boardHandEdits(BASE(), after([{ op: 'set', id: 'a', props: { text: 'step two' } }, { op: 'remove', id: 'b' }]))[0] as BoardHandEdit;
    const gone: BoardHandEdit = { ...two, text: [{ id: 'a', before: 'step one', after: 'step two' }], deleted: [{ id: 'tmp', text: 'temp' }] };
    const merged = mergeBoardHandEdit(one, gone);
    assert.deepEqual(merged.text, [{ id: 'a', before: 'Pricing', after: 'step two' }]);
    assert.deepEqual(merged.added, [], 'added then deleted in one session is neither');
    assert.deepEqual(merged.deleted, []);
    assert.equal(merged.moved, 1);
    const back = mergeBoardHandEdit(one, { ...two, text: [{ id: 'a', before: 'step one', after: 'Pricing' }], deleted: [] });
    assert.deepEqual(back.text, [], 'a text changed back is not listed');
  });

  test('quotes are plain, one line, control-free and short', () => {
    assert.equal(quoteText('a‮b\n\nc'), 'ab c');
    assert.equal(quoteText({ blocks: [{ type: 'p', runs: [{ t: 'bold', b: true }] }] }), 'bold');
    const long = quoteText('x'.repeat(500));
    assert.ok(long.length <= 80 && long.endsWith('...'));
  });
});
