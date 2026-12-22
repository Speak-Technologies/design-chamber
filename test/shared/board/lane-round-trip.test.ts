// QA round 2 of the diagram import: a connector's `lane` survives every way a board is changed, and the skipped Mermaid
// lines leave nothing behind. Mutations that must turn it red: skip `lane` in ops.ts `withProps`; end a skipped statement at a
// `;` inside quotes (mermaid.ts `statementEnd`).

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { importText } from '../../../src/shared/board/import/index.ts';
import { applyOps, applyWithInverse } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import { rebase } from '../../../src/shared/board/rebase.ts';
import type { BoardFile } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { board, page } from './helpers.ts';

const shape = (id: string, x: number, y: number) => ({ id, type: 'shape', shape: 'rect', x, y, w: 100, h: 60 });
const laned = (): BoardFile => board([page('pg_1', [shape('a', 0, 0), shape('b', 0, 600), { id: 'c', type: 'connector', from: { item: 'a', side: 'right' }, to: { item: 'b', side: 'right', at: 0.3 }, route: 'elbow', lane: 3 }] as never)]);
const link = (file: BoardFile): Record<string, unknown> => file.pages[0]?.items.find((item) => item.id === 'c') as unknown as Record<string, unknown>;

test('lane is kept through save, a move, a style edit with its undo, a delete with its undo, and a merge', () => {
  const start = laned();
  const read = parseBoard(serializeBoard(start));
  assert.ok(read.ok);
  assert.equal(link(read.board).lane, 3);

  const moved = applyOps(start, [{ op: 'set', id: 'a', props: { x: 40 } }]).board;
  assert.equal(link(moved).lane, 3);

  const relabelled = applyOps(start, [{ op: 'set', id: 'c', props: { label: 'retry' } }]).board;
  assert.equal(link(relabelled).lane, 3);

  for (const op of [{ op: 'set', id: 'c', props: { route: 'curved', lane: null } }, { op: 'remove', id: 'c' }] as const) {
    const done = applyWithInverse(start, [op]);
    assert.equal(link(done.board)?.lane, undefined);
    assert.deepEqual(link(applyOps(done.board, done.inverse).board), link(start));
  }

  // The agent moved a shape while the user's label edit was waiting.
  const merged = rebase(start, moved, [{ id: 't', ops: [{ op: 'set', id: 'c', props: { label: 'retry' } }] }] as never);
  assert.equal(link(merged.board).lane, 3);
  assert.equal(link(merged.board).label, 'retry');
});

test('nothing in a skipped line reaches the board or the note', () => {
  const source = `flowchart TD
  a --> b
  click a href "javascript:evil()" "evil ; evil --> evil2" _blank
  click b "https://evil.example/?q=1;evil3 --> evil4"
  classDef evil font-family:"evil;evil5 --> evil6"
  linkStyle default stroke:evil
  style b fill:evil`;
  const start = board([page('pg_1', [])]);
  const result = importText(source, { board: start, page: 'pg_1' });
  assert.ok(result.ok);
  assert.equal(/evil/.test(JSON.stringify([result.ops, result.notes])), false);
  assert.equal(result.ops.length, 3);
});
