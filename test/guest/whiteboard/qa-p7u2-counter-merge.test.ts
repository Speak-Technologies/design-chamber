// QA round 2 of the widgets fix, on an open board: a section and its counter duplicated while the agent takes the same
// ids, then Undo and Redo after the merge, and what lands in the file.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { BoardFile, BoardItem, BoardOp } from '../../../src/shared/board/schema.ts';
import { counterReading } from '../../../src/shared/board/widgets.ts';
import { duplicateOps } from '../../../src/ui/model/board/tools/item-ops.ts';
import { createRig, viewIsFile } from './rig.ts';

const SECTION = { id: 'section_1', type: 'section', title: 'Votes', x: 0, y: 0, w: 600, h: 400 };
const NOTE = { id: 'sticky_1', type: 'sticky', x: 20, y: 60, w: 100, h: 100, in: 'section_1' };
const COUNTER = { id: 'widget_1', type: 'widget', widget: 'counter', x: 300, y: 60, w: 240, h: 160, in: 'section_1', section: 'section_1' };
const start = (items: object[]): BoardFile => ({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'Votes', items: items as BoardItem[] }] });
// The agent adds an empty section of its own under the id the copy was about to use.
const AGENT: BoardOp[] = [{ op: 'add', page: 'pg_1', item: { id: 'section_2', type: 'section', title: 'Agent', x: 0, y: 900, w: 300, h: 300 } }];

const copied = async (items: object[], ids: string[], agent: BoardOp[] = AGENT) => {
  const rig = createRig(start(items));
  const doc = await rig.open();
  const page = rig.file().pages[0];
  assert.ok(page);
  const before = new Set(page.items.map((item) => item.id));
  doc.apply(duplicateOps(page, ids, { dx: 700, dy: 0 }, (id) => before.has(id)).ops, 'Duplicate');
  if (agent.length > 0) rig.agent(agent);
  await rig.deliver();
  await rig.drain(doc);
  const all = (): BoardItem[] => rig.file().pages[0]?.items ?? [];
  const copy = (): (BoardItem & { section?: string }) | undefined => all().find((item) => item.type === 'widget' && !before.has(item.id)) as never;
  const reads = (): unknown => {
    const item = copy();
    return item === undefined ? null : counterReading(all(), item);
  };
  return { rig, doc, reads };
};
const WANT = { count: 1, caption: 'Sticky notes and stickers in Votes' };

test('the copied counter counts the copy after a merge renamed it', async () => {
  const { rig, doc, reads } = await copied([SECTION, NOTE, COUNTER], ['section_1']);
  assert.deepEqual(reads(), WANT);
  viewIsFile(doc.state(), rig);
});

test('Undo takes the copy away and Redo brings it back, still counting itself', async () => {
  const { rig, doc, reads } = await copied([SECTION, NOTE, COUNTER], ['section_1'], []);
  assert.deepEqual(reads(), WANT);
  assert.equal(doc.undo(), true);
  await rig.drain(doc);
  assert.equal(reads(), null);
  assert.equal(doc.redo(), true);
  await rig.drain(doc);
  assert.deepEqual(reads(), WANT);
});

test('KI-428: Undo still takes a copied section away after a merge renamed it', { todo: 'KI-428: what is inside the renamed section reads as the agent\u2019s change' }, async () => {
  const { doc } = await copied([SECTION, NOTE], ['section_1']);
  assert.equal(doc.undo(), true);
});

test('KI-427: a counter lower in the stack than its section', { todo: 'KI-427: the rename comes after the counter was added' }, async () => {
  const { in: _in, ...loose } = COUNTER;
  const { reads } = await copied([loose, SECTION, NOTE], ['widget_1', 'section_1']);
  assert.deepEqual(reads(), WANT);
});
