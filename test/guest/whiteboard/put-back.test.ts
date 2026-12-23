// The guard's put-back as the open board sees it (documentation/specs/phase-5-watch.md, part 5): the user saved on top of
// an agent's save, so the service put the user's earlier edits back in the same request. The event about it comes before
// the answer to the save. The editor must end on the file, with nothing unsaved and no word about the agent.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { applyOps } from '../../../src/shared/board/ops.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import type { ChangeEvent } from '../../../src/shared/types.ts';
import { createRig, itemOf, moveTo, setText, settle, sha, SLUG, viewIsFile, WRITER } from './rig.ts';

test('a put-back whose event comes before the answer to the user’s own save: the editor ends on its content', async () => {
  const rig = createRig();
  let tell: (events: ChangeEvent[]) => void = () => assert.fail('not subscribed');
  const doc = await rig.open({
    changes: (listener) => {
      tell = (events) => listener({ reset: false, events });
      return () => undefined;
    },
  });
  let saved = '';
  rig.between = (request) => {
    if (request.method !== 'POST' || saved !== '') return;
    saved = sha(rig.text());
    const back = serializeBoard(applyOps(rig.file(), [setText('st_1', 'Mine, from before')]).board);
    rig.service.whiteboards.boards.set(SLUG, back);
    const event: Omit<ChangeEvent, 'seq'> = { slug: SLUG, kind: 'files', files: ['board.json'], origin: 'user' };
    tell([{ ...event, seq: 1, sha: sha(back) }, { ...event, seq: 2, writer: WRITER, sha: saved }]);
  };
  assert.deepEqual(doc.apply([moveTo('st_2', 900, 0)], 'Move'), { ok: true, changed: true });
  assert.equal(await doc.flush(), true);
  await rig.clock.advance(5_000);
  await settle();
  assert.notEqual(saved, '');
  assert.ok(viewIsFile(doc.state(), rig));
  assert.equal(itemOf(doc.state().board, 'st_1')?.text, 'Mine, from before');
  assert.equal(itemOf(doc.state().board, 'st_2')?.x, 900);
  assert.equal(doc.state().pending, 0);
  assert.deepEqual(doc.state().notices, []);
  assert.equal(rig.patches().length, 1, 'nothing is sent again');

  doc.apply([setText('st_3', 'After')], 'Text');
  assert.equal(await doc.flush(), true);
  assert.ok(viewIsFile(doc.state(), rig));
  assert.equal(rig.patchAnswers.at(-1)?.status, 200);
  doc.dispose();
});
