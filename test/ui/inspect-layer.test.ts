// The Properties panel's read side on the wall (inspect-layer.ts; Phase 4 AD-H3, AD-H4): an inspect asks one frame
// about one point and settles on that frame's answer for that point only, or on no answer in time; a preview goes to
// the frame at most once per animation frame, the latest values win, and a new inspect drops a preview still waiting
// (it would land on the old selection's successor). Fake boards, a fake animation frame and fake timers.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { InspectReport } from '../../src/shared/bridge-protocol.ts';
import { createInspectLayer, INSPECT_TIMEOUT_MS, type InspectAnswer, type InspectScheduler } from '../../src/ui/wall/inspect-layer.ts';
import type { Board } from '../../src/ui/wall/wall-types.ts';

const fakeBoard = (): { board: Board; posted: unknown[] } => {
  const posted: unknown[] = [];
  const board = { main: { post: (message: unknown) => posted.push(message) } } as unknown as Board; // Safe: the layer only posts.
  return { board, posted };
};

const fakeScheduler = () => {
  let frames: Array<() => void> = [];
  const timers = new Map<number, { at: number; run: () => void }>();
  let now = 0;
  let next = 1;
  const scheduler: InspectScheduler = {
    frame: (run) => {
      frames.push(run);
      return frames.length;
    },
    cancelFrame: () => {
      frames = [];
    },
    timer: (run, ms) => {
      const id = next++;
      timers.set(id, { at: now + ms, run });
      return id;
    },
    cancelTimer: (id) => void timers.delete(id),
  };
  return {
    scheduler,
    runFrame: () => {
      const due = frames;
      frames = [];
      for (const run of due) run();
    },
    pendingFrames: () => frames.length,
    advance: (ms: number) => {
      now += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at <= now) {
          timers.delete(id);
          timer.run();
        }
      }
    },
  };
};

const REPORT = { target: { steps: [], id: null, className: '', textHead: '' }, computed: [], rules: [], ownStyle: null, layout: { parentDisplay: 'block', position: 'static' }, media: null } as unknown as InspectReport;

describe('inspect layer', () => {
  test('one preview message per animation frame, the latest values', () => {
    const clock = fakeScheduler();
    const layer = createInspectLayer(clock.scheduler);
    const { board, posted } = fakeBoard();
    layer.preview(board, [{ prop: 'color', value: 'red' }]);
    layer.preview(board, [{ prop: 'color', value: 'blue' }]);
    layer.preview(board, [{ prop: 'color', value: 'green' }]);
    assert.equal(posted.length, 0, 'nothing before the frame');
    assert.equal(clock.pendingFrames(), 1, 'one frame asked for');
    clock.runFrame();
    assert.deepEqual(posted, [{ type: 'preview-style', decls: [{ prop: 'color', value: 'green' }] }]);
    layer.preview(board, null);
    clock.runFrame();
    assert.deepEqual(posted.at(-1), { type: 'preview-style', clear: true });
  });

  test('a new inspect drops a preview still waiting for its frame', async () => {
    const clock = fakeScheduler();
    const layer = createInspectLayer(clock.scheduler);
    const { board, posted } = fakeBoard();
    layer.preview(board, [{ prop: 'color', value: 'red' }]);
    const asked = layer.inspect(board, { x: 10, y: 20 });
    clock.runFrame();
    assert.deepEqual(posted, [{ type: 'inspect', x: 10, y: 20 }], 'the old preview never lands on the new selection');
    layer.onResult(board, { x: 10, y: 20, report: REPORT });
    assert.deepEqual(await asked, { kind: 'report', report: REPORT });
  });

  test('an answer for another point or another board settles nothing; nothing under the point says so', async () => {
    const clock = fakeScheduler();
    const layer = createInspectLayer(clock.scheduler);
    const one = fakeBoard();
    const two = fakeBoard();
    let settled: InspectAnswer | null = null;
    void layer.inspect(one.board, { x: 1, y: 2 }).then((answer) => (settled = answer));
    layer.onResult(one.board, { x: 3, y: 2, report: REPORT });
    layer.onResult(two.board, { x: 1, y: 2, report: REPORT });
    await Promise.resolve();
    assert.equal(settled, null);
    layer.onResult(one.board, { x: 1, y: 2, report: null });
    await Promise.resolve();
    assert.deepEqual(settled, { kind: 'nothing' });
  });

  test('no answer in time settles as no-answer, and a late answer changes nothing', async () => {
    const clock = fakeScheduler();
    const layer = createInspectLayer(clock.scheduler);
    const { board } = fakeBoard();
    const asked = layer.inspect(board, { x: 1, y: 1 });
    clock.advance(INSPECT_TIMEOUT_MS - 1);
    let early: InspectAnswer | null = null;
    void asked.then((answer) => (early = answer));
    await Promise.resolve();
    assert.equal(early, null, 'not before the timeout');
    clock.advance(1);
    assert.deepEqual(await asked, { kind: 'no-answer' });
    layer.onResult(board, { x: 1, y: 1, report: REPORT });
    assert.deepEqual(await asked, { kind: 'no-answer' });
  });

  test('ready reaches every listener; dispose settles what waits and drops the queued preview', async () => {
    const clock = fakeScheduler();
    const layer = createInspectLayer(clock.scheduler);
    const { board, posted } = fakeBoard();
    const heard: Board[] = [];
    const off = layer.onReady((one) => heard.push(one));
    layer.notifyReady(board);
    off();
    layer.notifyReady(board);
    assert.deepEqual(heard, [board]);
    const asked = layer.inspect(board, { x: 5, y: 5 });
    posted.length = 0;
    layer.preview(board, [{ prop: 'color', value: 'red' }]);
    layer.dispose();
    clock.runFrame();
    assert.deepEqual(posted, []);
    assert.deepEqual(await asked, { kind: 'no-answer' });
  });
});
