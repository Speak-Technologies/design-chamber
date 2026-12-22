// QA round 2 of the video controls (6a): what a board's frame is told when it goes out of sight and comes back.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PageMessageBody } from '../../src/guest/frame-channel.ts';
import { frameModeOf } from '../../src/ui/model/wall-input.ts';
import { postMode } from '../../src/ui/wall/wall-context.ts';

type Ctx = Parameters<typeof postMode>[0];
type Target = Parameters<typeof postMode>[1];

/** What the frame hears with the wall in `mode`; `keys` as the Present stage has them. */
const told = (mode: 'edit' | 'play' | 'present', away: boolean, keys?: 'sequence' | 'scroll'): PageMessageBody[] => {
  const sent: PageMessageBody[] = [];
  const ctx = { options: { present: keys ? { keys } : undefined }, frameMode: (board?: { away: boolean } | null) => frameModeOf(mode, false, board?.away === true) } as unknown as Ctx;
  postMode(ctx, { away, main: { post: (message: PageMessageBody) => sent.push(message) } } as unknown as Target);
  return sent;
};

test('postMode: the stage gives its own key set back, a page its scroll set', () => {
  for (const keys of ['sequence', 'scroll'] as const) assert.deepEqual(told('present', false, keys), [{ type: 'set-mode', mode: 'present', keys }]);
});

test('postMode: a frame out of sight is told Edit without keys (the bridge refuses keys beside Edit)', () => {
  assert.deepEqual(told('present', true, 'sequence'), [{ type: 'set-mode', mode: 'edit' }]);
  assert.deepEqual(told('play', false), [{ type: 'set-mode', mode: 'play' }]);
});
