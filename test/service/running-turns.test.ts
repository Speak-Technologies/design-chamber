// The turns kept across a restart (src/service/running-turns.ts).

import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { test, type TestContext } from 'node:test';

import { createActivityTracker } from '../../src/service/activity.ts';
import type { Logger, TurnEventType } from '../../src/service/context.ts';
import { keepRunningTurns, parseRunningTurns } from '../../src/service/running-turns.ts';
import { ACTIVITY_WORKING_EXPIRY_MS } from '../../src/shared/limits.ts';
import { useTmpRoot } from '../helpers/tmp-root.ts';

const NOW = 1_800_000_000_000;
const setup = async (t: TestContext) => {
  const tmp = await useTmpRoot(t, 'dc-turns-');
  const file = tmp.at('data/running-turns.json');
  const clock = { now: NOW };
  const logs: string[] = [];
  const push = (event: string, fields?: unknown): void => void logs.push(JSON.stringify([event, fields]));
  const log: Logger = { info: push, warn: push, error: push };
  const start = () => keepRunningTurns(createActivityTracker({ now: () => clock.now }), { file, log, now: () => clock.now });
  return { tmp, file, clock, logs, start };
};
const event = (sessionId: string, type: TurnEventType, at = NOW) => ({ sessionId, type, at, directory: '/home/you/shop' });

test('a running turn is there after a restart, with its own start time, and goes with its finish, its failure or its age', async (t) => {
  const rig = await setup(t);
  const first = await rig.start();
  for (const id of ['ses_a', 'ses_b', 'ses_c']) first.activity.record(event(id, 'turn-started', NOW - 5_000));
  first.activity.record(event('ses_b', 'turn-finished'));
  first.activity.record(event('ses_c', 'turn-failed'));
  await first.idle();
  assert.deepEqual(JSON.parse(await readFile(rig.file, 'utf8')), { v: 1, turns: [{ sessionId: 'ses_a', at: NOW - 5_000 }] }, 'ids and times only');

  const second = await rig.start();
  assert.deepEqual(second.forGuard.working().map(({ sessionId, at }) => [sessionId, at]), [['ses_a', NOW - 5_000]]);
  assert.equal(second.forGuard.of('ses_b'), null);

  rig.clock.now = NOW - 5_000 + ACTIVITY_WORKING_EXPIRY_MS + 1;
  assert.equal(second.forGuard.of('ses_a'), null);
  assert.deepEqual((await rig.start()).forGuard.working(), []);
});

test('a file that is broken, too large or full of nonsense gives no turn, and the next one is kept', async (t) => {
  const rig = await setup(t);
  await mkdir(rig.tmp.at('data'), { recursive: true });
  for (const text of ['{"v":1,"turns":', '[]', 'null', '{"v":2,"turns":[{"sessionId":"ses_a","at":1800000000000}]}', ' '.repeat(300 * 1024)]) {
    await writeFile(rig.file, text);
    const turns = await rig.start();
    assert.deepEqual(turns.forGuard.working(), []);
    turns.activity.record(event('ses_a', 'turn-started'));
    await turns.idle();
    assert.equal((await rig.start()).forGuard.of('ses_a')?.state, 'working');
  }
  const bad = [{ sessionId: 'ses_a', at: NOW + 3_600_000 }, { sessionId: 'a\nb', at: NOW }, { sessionId: '', at: NOW }, { sessionId: 'x'.repeat(201), at: NOW }, { sessionId: 'ses_a', at: '1' }, null, 7];
  assert.deepEqual(parseRunningTurns(JSON.stringify({ v: 1, turns: [...bad, { sessionId: 'ses_ok', at: NOW }] }), NOW), [{ sessionId: 'ses_ok', at: NOW }]);
});

test('a folder that can’t be written: the turns still count for as long as the service runs, and no id is logged', async (t) => {
  const rig = await setup(t);
  await writeFile(rig.tmp.at('data'), 'a file where the folder goes');
  const turns = await rig.start();
  turns.activity.record(event('ses_a', 'turn-started'));
  turns.activity.record(event('ses_b', 'turn-started'));
  await turns.idle();
  assert.equal(turns.activity.working().length, 2);
  assert.equal(rig.logs.length, 1);
  assert.ok(!rig.logs.join().includes('ses_'));
});

test('a turn from the file is for the guard only until an event of that chat speaks of it, and is kept meanwhile', async (t) => {
  const rig = await setup(t);
  const first = await rig.start();
  first.activity.record(event('ses_a', 'turn-started', NOW - 5_000));
  first.activity.record(event('ses_b', 'turn-started', NOW - 5_000));
  await first.idle();

  const second = await rig.start();
  assert.equal(second.activity.of('ses_a'), null, 'Work Status and the marks do not call a chat working on hearsay');
  assert.deepEqual(second.activity.working(), []);
  assert.equal(second.forGuard.of('ses_a')?.state, 'working');
  second.activity.record(event('ses_a', 'turn-finished'));
  assert.equal(second.forGuard.of('ses_a')?.state, 'done');
  await second.idle();

  const third = await rig.start();
  assert.deepEqual(third.forGuard.working().map(({ sessionId }) => sessionId), ['ses_b'], 'another chat’s event does not lose it');
  third.activity.record(event('ses_b', 'turn-started'));
  assert.deepEqual(third.activity.working().map(({ sessionId }) => sessionId), ['ses_b']);
  assert.equal(third.forGuard.working().length, 1, 'counted once');
});
