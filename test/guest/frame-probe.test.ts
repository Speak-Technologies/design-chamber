// Issue #54's frame self-test (`probeFrameKinds`): three hidden frames of our own, sandboxed `allow-scripts` only, answer
// with a crypto nonce; only the frame of that kind may answer for it, and every frame is gone when the test ends.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { FRAME_PROBE_TIMEOUT_MS, probeFrameKinds } from '../../src/guest/frame-trace.ts';

type FakeFrame = {
  attrs: Map<string, string>;
  style: { cssText: string };
  src: string;
  srcdoc: string;
  attached: boolean;
  contentWindow: object | null;
  setAttribute: (name: string, value: string) => void;
  remove: () => void;
};

test('the self-test takes an answer only from its own frame with its nonce, and removes every frame when it ends', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const listeners = new Set<(event: { data: unknown; source: unknown }) => void>();
  let randomCalls = 0;
  const frames: FakeFrame[] = [];
  const win = {
    crypto: {
      getRandomValues: (bytes: Uint8Array) => {
        randomCalls += 1;
        return globalThis.crypto.getRandomValues(bytes);
      },
    },
    addEventListener: (_type: string, listener: (event: { data: unknown; source: unknown }) => void) => void listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: { data: unknown; source: unknown }) => void) => void listeners.delete(listener),
  };
  const doc = {
    defaultView: win,
    body: { append: (frame: FakeFrame) => ((frame.attached = true), frames.push(frame)) },
    createElement: (): FakeFrame => {
      const frame: FakeFrame = {
        attrs: new Map(),
        style: { cssText: '' },
        src: '',
        srcdoc: '',
        attached: false,
        contentWindow: {},
        setAttribute: (name, value) => void frame.attrs.set(name, value),
        remove: () => {
          frame.attached = false;
          frame.contentWindow = null;
        },
      };
      return frame;
    },
  };
  const send = (data: unknown, source: unknown) => {
    for (const listener of [...listeners]) listener({ data, source });
  };

  const running = probeFrameKinds(doc as unknown as Document);
  assert.equal(frames.length, 3);
  assert.equal(randomCalls, 1, 'the nonce comes from crypto.getRandomValues');
  for (const frame of frames) assert.equal(frame.attrs.get('sandbox'), 'allow-scripts', 'allow-scripts only, never allow-same-origin');
  const [blobFrame, srcdocFrame, dataFrame] = frames as [FakeFrame, FakeFrame, FakeFrame];
  assert.match(blobFrame.src, /^blob:/);
  assert.match(dataFrame.src, /^data:text\/html/);
  const nonce = /dcFrameProbe:"([0-9a-f]{16})"/.exec(srcdocFrame.srcdoc)?.[1];
  assert.ok(nonce, 'a 16 hex digit nonce in our own document');

  t.mock.timers.tick(30);
  send({ dcFrameProbe: nonce, kind: 'blob' }, srcdocFrame.contentWindow); // right nonce, another probe frame
  send({ dcFrameProbe: nonce, kind: 'blob' }, {}); // right nonce, a design frame or any other window
  send({ dcFrameProbe: 'not-it', kind: 'srcdoc' }, srcdocFrame.contentWindow); // its own frame, wrong nonce
  send({ dcFrameProbe: nonce, kind: 'srcdoc' }, srcdocFrame.contentWindow);
  t.mock.timers.tick(10);
  send({ dcFrameProbe: nonce, kind: 'data' }, dataFrame.contentWindow);

  t.mock.timers.tick(FRAME_PROBE_TIMEOUT_MS);
  const result = await running;
  assert.equal(result.blob, null, 'no spoofed answer counts for the blob frame');
  assert.equal(result.srcdoc, 30);
  assert.equal(result.data, 40);
  assert.equal(frames.filter((frame) => frame.attached).length, 0, 'every probe frame removed');
  assert.equal(listeners.size, 0, 'the message listener is gone, so a late answer reaches nothing');
  assert.equal(probeFrameKinds(doc as unknown as Document), running, 'once per page load');
});
