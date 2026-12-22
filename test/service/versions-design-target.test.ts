// Designs and items of other types share the change hub: the design versions target only takes designs, so a
// whiteboard's change never reaches the design snapshot (which failed with `versions.auto-failed`).

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createChangeHub } from '../../src/service/changes.ts';
import { ApiError } from '../../src/service/http.ts';
import type { DesignStore } from '../../src/service/context.ts';
import { designVersionTarget, type VersionTargetChange } from '../../src/service/versions.ts';

test('the design versions target ignores changes to items of other types', async () => {
  const hub = createChangeHub('vd');
  // Only the folder lookup is used here: it refuses what is not a design.
  const store = {
    dir: async (slug: string) => {
      if (slug !== 'shop') throw new ApiError('conflict', 'That is not a design.');
      return slug;
    },
  } as unknown as DesignStore;
  const changes: VersionTargetChange[] = [];
  designVersionTarget(store, hub).onContentChange((change) => changes.push(change));
  hub.emit({ slug: 'board', kind: 'files', files: ['board.json'] });
  hub.emit({ slug: 'shop', kind: 'files', files: ['index.html'] });
  await new Promise((resolve) => setTimeout(resolve, 20));
  // What is still wanted for each slug after its changes: the board's is dropped, the design's stands.
  assert.deepEqual(Object.fromEntries(changes.map((change) => [change.type === 'reset' ? '' : change.key, change.type])), { board: 'removed', shop: 'content' });
});
