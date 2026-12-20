// A key a design frame forwards, replayed through the wall's real frame-message handler (KI-51): a
// plain wall key reaches the shortcut table (P starts Present), but a Ctrl or Cmd combination never
// does, the same as the wall's own keydown (`input-controller.ts`), so Ctrl+P inside a frame is the
// browser's print, not Present, and Ctrl+0 or Ctrl+= is not a wall zoom.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BRIDGE_PROTOCOL_VERSION, BRIDGE_WALL_KEYS, type BridgeKey, type FrameToPageMessage } from '../../src/shared/bridge-protocol.ts';
import { createFrameMessageHandler, type FrameMessageStore } from '../../src/ui/wall/frame-messages.ts';
import type { CameraController } from '../../src/ui/wall/camera-controller.ts';
import type { HitController } from '../../src/ui/wall/hit-controller.ts';
import type { PickLayer } from '../../src/ui/wall/pick-layer.ts';
import type { PopoverLayer } from '../../src/ui/wall/popover-layer.ts';
import type { WallContext } from '../../src/ui/wall/wall-context.ts';
import type { Board } from '../../src/ui/wall/wall-types.ts';

const rig = (): { handle: (message: FrameToPageMessage) => void; shortcuts: Array<[string, boolean]> } => {
  const shortcuts: Array<[string, boolean]> = [];
  const ctx = { options: {}, present: false } as unknown as WallContext; // Safe: the key case reads only `present` (off: no stage).
  const unused = {} as unknown as CameraController & HitController & PopoverLayer & PickLayer; // Safe: the key case touches none of them.
  const handler = createFrameMessageHandler(
    ctx,
    {
      camera: unused,
      hit: unused,
      popovers: unused,
      picks: unused,
      load: async () => undefined,
      shortcut: (key, shift) => {
        shortcuts.push([key, shift]);
        return true;
      },
      storage: () => undefined,
    },
    {} as FrameMessageStore, // Safe: no key reads a source.
  );
  const board = {} as Board; // Safe: the key case never reads the board.
  return { handle: (message) => handler(board, message), shortcuts };
};

const key = (k: BridgeKey, over: { ctrl?: boolean; meta?: boolean; shift?: boolean } = {}): FrameToPageMessage => ({
  dc: BRIDGE_PROTOCOL_VERSION,
  type: 'key',
  artboardId: 'home@laptop',
  nonce: 'n0nce',
  key: k,
  ctrl: over.ctrl ?? false,
  meta: over.meta ?? false,
  shift: over.shift ?? false,
});

test('a plain forwarded P reaches the wall shortcuts (it starts Present there)', () => {
  const r = rig();
  r.handle(key('p'));
  r.handle(key('P', { shift: true }));
  assert.deepEqual(r.shortcuts, [
    ['p', false],
    ['P', true],
  ]);
});

test('Ctrl+P or Cmd+P from a frame is never a wall shortcut (KI-51)', () => {
  // Mutation: dropping the ctrl/meta check turns this red.
  const r = rig();
  r.handle(key('p', { ctrl: true }));
  r.handle(key('p', { meta: true }));
  r.handle(key('P', { ctrl: true, shift: true }));
  assert.deepEqual(r.shortcuts, []);
});

test('no wall key from a frame acts with Ctrl or Cmd held, as on the wall itself', () => {
  for (const held of [{ ctrl: true }, { meta: true }]) {
    const r = rig();
    for (const k of BRIDGE_WALL_KEYS) r.handle(key(k, held));
    assert.deepEqual(r.shortcuts, [], JSON.stringify(held));
  }
  // Positive control: the same keys plain reach the table (Space excepted: it would stick as a hold-to-pan).
  const plain = rig();
  for (const k of BRIDGE_WALL_KEYS) plain.handle(key(k));
  assert.deepEqual(
    plain.shortcuts.map(([k]) => k),
    BRIDGE_WALL_KEYS.filter((k) => k !== ' '),
  );
});
