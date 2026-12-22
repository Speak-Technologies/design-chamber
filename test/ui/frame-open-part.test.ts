// `open-part` from a design frame, replayed through the wall's real frame-message handler (AD-D18): in Play and Present
// the wall hands the page's opener the message's `ref` and nothing else; in Edit mode, or with no opener, it does
// nothing. The opener (`guest/open-part.ts`) checks the ref again before anything opens.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BRIDGE_PROTOCOL_VERSION, type BridgeMode, type FrameToPageMessage } from '../../src/shared/bridge-protocol.ts';
import { createFrameMessageHandler, type FrameMessageStore } from '../../src/ui/wall/frame-messages.ts';
import type { CameraController } from '../../src/ui/wall/camera-controller.ts';
import type { HitController } from '../../src/ui/wall/hit-controller.ts';
import type { PickLayer } from '../../src/ui/wall/pick-layer.ts';
import type { PopoverLayer } from '../../src/ui/wall/popover-layer.ts';
import type { WallContext } from '../../src/ui/wall/wall-context.ts';
import type { Board } from '../../src/ui/wall/wall-types.ts';

const rig = (mode: BridgeMode, withOpener = true): { handle: (message: FrameToPageMessage) => void; opened: unknown[][] } => {
  const opened: unknown[][] = [];
  const options = withOpener ? { onOpenPart: (...args: unknown[]) => opened.push(args) } : {};
  // Safe: the open-part case reads only `present`, `frameMode` and `options.onOpenPart`.
  const ctx = { options, present: false, frameMode: () => mode } as unknown as WallContext;
  const unused = {} as unknown as CameraController & HitController & PopoverLayer & PickLayer; // Safe: the case touches none of them.
  const handler = createFrameMessageHandler(
    ctx,
    { camera: unused, hit: unused, popovers: unused, picks: unused, load: async () => undefined, shortcut: () => false, storage: () => undefined },
    {} as FrameMessageStore, // Safe: open-part reads no source.
  );
  const board = {} as Board; // Safe: the case never reads the board.
  return { handle: (message) => handler(board, message), opened };
};

const openPart = (extra: Record<string, unknown> = {}): FrameToPageMessage =>
  // Safe: extra fields stand for a forged message the channel let through; the handler must not pass them on.
  ({ dc: BRIDGE_PROTOCOL_VERSION, type: 'open-part', artboardId: 'home@laptop', nonce: 'n0nce', ref: 'sales#revenue', ...extra }) as FrameToPageMessage;

test('open-part in Play and Present hands the opener the ref alone', () => {
  for (const mode of ['play', 'present'] as const) {
    const r = rig(mode);
    r.handle(openPart({ slug: '../other', href: 'x' }));
    assert.equal(r.opened.length, 1, mode);
    assert.equal(r.opened[0]?.length, 1, `${mode}: one argument`);
    assert.equal(r.opened[0]?.[0], 'sales#revenue', `${mode}: the ref string, not the message`);
  }
});

test('open-part in Edit mode, or with no opener, does nothing', () => {
  const edit = rig('edit');
  edit.handle(openPart());
  assert.equal(edit.opened.length, 0);
  assert.doesNotThrow(() => rig('play', false).handle(openPart()));
});
