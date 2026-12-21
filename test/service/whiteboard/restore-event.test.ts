// What the service says when a version of a board is restored. The open board (src/guest/whiteboard/doc.ts) tells a
// restore from the agent writing by exactly this shape, so the two are pinned together here and in
// test/guest/whiteboard/sync.test.ts ("a version restored").

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ensureArtifactVersions } from '../../../src/service/versions.ts';
import { ensureBoardStore } from '../../../src/service/whiteboard/board-store.ts';
import { setText, setupBoard, sha256, BOARD_TEXT, SLUG, WRITER } from './board-fixtures.ts';

test('a restore of a board says `files` with no file list, no origin and no writer; a save says who made it', async (t) => {
  const rig = await setupBoard(t);
  const versions = ensureArtifactVersions(rig.ctx);
  const manual = await versions.create(SLUG, 'manual');
  assert.ok(manual !== null);
  await ensureBoardStore(rig.ctx).patch({ slug: SLUG, dir: rig.dir }, { base: sha256(BOARD_TEXT), writer: WRITER, seq: 1, ops: [setText('st_1', 'Edited')] });
  const saved = rig.events.filter((event) => event.kind === 'files');
  assert.deepEqual(saved.map((event) => [event.origin, event.writer, event.files]), [['user', WRITER, ['board.json']]]);

  const before = rig.events.length;
  await versions.restore(SLUG, manual.id);
  const restored = rig.events.slice(before).filter((event) => event.kind === 'files');
  // The status line (src/service/status-designs.ts) reads a restore the same way: a `files` event with no list.
  assert.equal(restored.length, 1);
  const { seq: _seq, at: _at, ...event } = restored[0] as unknown as Record<string, unknown>;
  assert.deepEqual(event, { slug: SLUG, kind: 'files' });
});
