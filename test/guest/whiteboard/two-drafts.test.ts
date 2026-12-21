// QA round 2 regression (drop into test/guest/whiteboard/, imports are relative to that folder).
// Two views closed with unsaved changes: their drafts are merged against each other, not only against the file.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { GuestRequest } from '@openchamber/sdk';

import type { BoardFile, BoardItem } from '../../../src/shared/board/schema.ts';
import { createRig, itemOf, setText, settle, START } from './rig.ts';

const isPatch = (request: GuestRequest): boolean => request.method === 'POST' && request.path.endsWith('/board/patch');
const A = 'w_viewAAAAAAAA';
const B = 'w_viewBBBBBBBB';
const C = 'w_viewCCCCCCCC';
const TABLE: BoardFile = { ...START, pages: [{ ...START.pages[0], id: 'pg_1', items: [...(START.pages[0]?.items ?? []), { id: 'tb_1', type: 'table', x: 0, y: 400, w: 300, h: 100, rows: [['a', 'b'], [1, 2]], cols: [{ w: 100 }, { w: 120 }] } as unknown as BoardItem] }] } as BoardFile;

test('the same sticky typed in two views, both closed unsaved: one text is in the file and the other is listed, whatever the key order', async () => {
  for (const [first, second] of [[A, B], [B, A]] as const) {
    const rig = createRig();
    rig.intercept = (request) => (isPatch(request) ? 'drop' : undefined);
    const one = await rig.open({ writer: first });
    const two = await rig.open({ writer: second });
    one.apply([setText('st_1', 'typed in one view')], 'Edit');
    two.apply([setText('st_1', 'typed in the other')], 'Edit');
    await settle();
    one.dispose();
    two.dispose();
    // Their closing saves meet the same dropped connection.
    await settle();
    rig.intercept = null;
    const again = await rig.open({ writer: C });
    const listed = again.state().notices.flatMap((notice) => (notice.kind === 'agent-change' || notice.kind === 'other-view' ? notice.clashes.map((clash) => clash.id) : []));
    assert.deepEqual(listed, ['st_1'], 'the text that did not win is listed with Use mine');
    assert.ok(again.state().notices.every((notice) => notice.kind !== 'info' || !/were put back and are being saved/.test(notice.text)), 'never "put back" when one of them was not');
    await rig.drain(again);
    assert.match(String(itemOf(rig.file(), 'st_1')?.text), /^typed in/);
  }
});

test('one row insert held by two closed views is applied once', async () => {
  const rig = createRig(TABLE);
  rig.intercept = (request) => (isPatch(request) ? 'drop' : undefined);
  const b = await rig.open({ writer: B });
  b.apply([{ op: 'rows', id: 'tb_1', at: 1, insert: 1, remove: 0, data: [['x', 'y']] }], 'Insert a row');
  await settle();
  const a = await rig.open({ writer: A }); // takes B's unsaved row in while B is still open; neither can save
  await settle();
  b.apply([setText('st_2', 'more in B')], 'Edit'); // B writes its draft again, row included
  await settle();
  a.dispose();
  b.dispose();
  rig.intercept = null;
  const again = await rig.open({ writer: C });
  await rig.drain(again);
  assert.deepEqual(itemOf(rig.file(), 'tb_1')?.rows, [['a', 'b'], ['x', 'y'], [1, 2]]);
});
