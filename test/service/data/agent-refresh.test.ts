// The refresh chat (documentation/specs/phase-5-data-plan.md §5.3, T16; AD-D10 steps 1 to 9), over real page files and
// approvals. OpenChamber is a fake: no chat is ever started and no model is asked.
//
// Mutations that must turn these red (each was run, see the T16 report): start a new chat every time; send while waiting;
// a new chat after any failed call; send again after no answer; skip the last look at `incoming/`; no stop for a message
// that was on its way; build the text from the approvals of the click; take an earlier turn's end; run a query on open.

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { ApprovalView, DataPageResponse, RefreshResponse, RefreshRunView } from '../../../src/shared/api.ts';
import type { DataLive, SourceKind } from '../../../src/shared/data/types.ts';
import { NO_PROJECT_SENTENCE, PROJECT_CHANGED_SENTENCE, PROJECT_MOVED, PROJECT_UNSIGNED_SENTENCE } from '../../../src/shared/data/project-link.ts';
import { DATA_AGENT_STATUS_POLL_MS, DATA_AGENT_WAIT_MS } from '../../../src/shared/limits.ts';
import { registerDesignsRoutes } from '../../../src/service/routes/designs.ts';
import { ensureArtifactStore } from '../../../src/service/artifacts/store.ts';
import { createActivityTracker } from '../../../src/service/activity.ts';
import type { HostCalls, HostSessionProblem, StartSessionResult, TurnEventType } from '../../../src/service/context.ts';
import { AGENT_SENTENCES, createAgentRefresh, noRowsSentence, type AgentRefresh } from '../../../src/service/data/agent-refresh.ts';
import { readDataKey } from '../../../src/service/data/key.ts';
import { macOf } from '../../../src/service/data/live.ts';
import { AGENT_ON_CLICK, RUN_GONE } from '../../../src/service/data/refresh.ts';
import { createTurnEvents, type TurnEvents } from '../../../src/service/turn-events.ts';
import { serveData, SLUG, type DataRig } from './data-fixtures.ts';

const KINDS: SourceKind[] = ['file', 'saved', 'calc', 'web', 'agent'];
const PROJECT = '/home/you/shop';
const COLUMNS = [
  { name: 'region', type: 'text' },
  { name: 'revenue', type: 'number' },
];
const agentSet = (id = 'orders', over: Record<string, unknown> = {}) => ({ id, title: id === 'orders' ? 'Orders' : id, columns: COLUMNS, source: { kind: 'agent', tool: 'warehouse_query', language: 'sql', query: `select region, revenue from ${id}`, ...over } });
const definition = (datasets: unknown[]) => ({ schema: 'design-chamber/data@1', datasets, parts: [] });

type Status = 'idle' | 'busy' | 'waiting' | HostSessionProblem;
/** OpenChamber, as far as the refresh chat goes. `hold` keeps the next start or send unanswered until it is called. */
const fakeHost = () => {
  const fake = {
    started: [] as Parameters<HostCalls['startSession']>[0][],
    sent: [] as { sessionId: string; prompt: string }[],
    stopped: [] as string[],
    asked: [] as string[],
    status: 'idle' as Status,
    start: null as Exclude<StartSessionResult['code'], 'started'> | null,
    send: 'sent' as 'sent' | HostSessionProblem,
    hold: null as Promise<void> | null,
    calls: {} as HostCalls,
  };
  fake.calls = {
    setInstructions: async () => 'unavailable',
    setMark: async () => 'unavailable',
    startSession: async (input) => {
      fake.started.push(input);
      const sessionId = `ses_refresh_${fake.started.length}`;
      const code = fake.start;
      if (fake.hold !== null) await fake.hold;
      return code === null ? { code: 'started', sessionId } : { code };
    },
    sendToSession: async (sessionId, prompt) => {
      fake.sent.push({ sessionId, prompt });
      const answer = fake.send;
      if (fake.hold !== null) await fake.hold;
      return answer;
    },
    sessionStatus: async (sessionId) => {
      fake.asked.push(sessionId);
      return fake.status;
    },
    stopSession: async (sessionId) => (fake.stopped.push(sessionId), 'stopped'),
  };
  return fake;
};

type Rig = {
  rig: DataRig;
  host: ReturnType<typeof fakeHost>;
  agent: AgentRefresh;
  clock: { now: number };
  /** What the last look at `incoming/` finds: T17's place. */
  ingest: { run: () => void; count: number };
  ask: (ids?: string[], values?: Record<string, string | number>) => Promise<string>;
  run: (id: string) => RefreshRunView;
  event: (type: TurnEventType, sessionId?: string, at?: number) => void;
  tick: () => Promise<void>;
};

/** The module itself, over a real page whose queries were approved through the real routes. */
const agentRig = async (t: TestContext, datasets: ReturnType<typeof agentSet>[] = [agentSet()], options: { project?: string | null } = {}): Promise<Rig> => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const rig = await serveData(t, { definition: definition(datasets), files: {}, kinds: KINDS });
  await ensureArtifactStore(rig.ctx).patch(SLUG, { projectDirectory: options.project === undefined ? PROJECT : options.project });
  await approve(rig, datasets.map((one) => one.id));
  const host = fakeHost();
  const clock = { now: Date.parse('2026-12-22T10:00:00.000Z') };
  const ingest = { run: () => undefined as void, count: 0 };
  let last: Promise<unknown> = Promise.resolve();
  const agent = createAgentRefresh({
    keyFile: rig.keyFile,
    now: () => clock.now,
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
    host: host.calls,
    locate: async () => ({ slug: SLUG, dir: rig.dir }),
    locked: (_slug, fn) => {
      const next = last.then(fn, fn);
      last = next.catch(() => undefined);
      return next;
    },
    emit: () => undefined,
    ingestNow: async () => {
      ingest.count += 1;
      ingest.run();
    },
  });
  t.after(() => agent.stopAll());
  const run = (id: string): RefreshRunView => {
    const found = agent.list(SLUG).find((one) => one.id === id);
    assert.ok(found, id);
    return found;
  };
  return {
    rig,
    host,
    agent,
    clock,
    ingest,
    run,
    ask: async (ids = datasets.map((one) => one.id), values = {}) => {
      const { approvals } = await liveOf(rig);
      agent.start({ slug: SLUG, dir: rig.dir }, ids.map((dataset) => ({ dataset, hash: approvals[dataset]?.hash ?? '', values })), 'click', 'build');
      // Safe: `start` has just put it first.
      return (agent.list(SLUG)[0] as RefreshRunView).id;
    },
    event: (type, sessionId = 'ses_refresh_1', at = clock.now) => agent.onSession({ id: 'evt', type, at, session: { id: sessionId, parentId: null }, project: { directory: PROJECT }, linked: [] }),
    tick: async () => {
      const before = host.asked.length;
      t.mock.timers.tick(DATA_AGENT_STATUS_POLL_MS);
      await until('the look', () => host.asked.length > before);
      await settledSteps();
    },
  };
};

const settledSteps = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 15));
const until = async (what: string, check: () => boolean | Promise<boolean>): Promise<void> => {
  for (let i = 0; i < 500; i += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`never happened: ${what}`);
};
const approvalsOf = async (rig: DataRig): Promise<ApprovalView[]> => ((await rig.call('GET', `/data/${SLUG}/approvals`)).json as { approvals: ApprovalView[] }).approvals;
const approve = async (rig: DataRig, ids: string[], refreshNow = false): Promise<void> => {
  const list = await approvalsOf(rig);
  const answer = await rig.call('POST', `/data/${SLUG}/approvals`, { decisions: ids.map((dataset) => ({ dataset, hash: list.find((one) => one.dataset === dataset)?.hash, decision: 'approve' })), refreshNow, agent: 'build', project: list[0]?.project });
  assert.equal(answer.status, 200, answer.text);
};
const liveOf = async (rig: DataRig): Promise<DataLive> => JSON.parse(await readFile(path.join(rig.dir, '.chamber', 'data', 'live.json'), 'utf8')) as DataLive;
const states = (run: RefreshRunView): string[] => run.datasets.map((one) => one.state);
const messages = (run: RefreshRunView): (string | null)[] => run.datasets.map((one) => one.message);
const isState = (r: Rig, id: string, state: string) => until(`${id} is ${state}`, () => states(r.run(id)).every((one) => one === state));
/** A whole refresh whose rows came. */
const refreshed = async (r: Rig, sessionId = 'ses_refresh_1'): Promise<string> => {
  const id = await r.ask();
  await isState(r, id, 'running');
  for (const { id: dataset } of r.run(id).datasets) r.agent.settle(SLUG, id, dataset, 'done');
  r.event('turn-finished', sessionId);
  await settledSteps();
  return id;
};

test('the first refresh starts "Refresh: <title>" in the project, says what was approved, and the next one uses the same chat', async (t) => {
  const r = await agentRig(t);
  const id = await r.ask();
  assert.deepEqual(states(r.run(id)), ['queued']);
  await isState(r, id, 'running');
  const [start] = r.host.started;
  assert.deepEqual([start?.title, start?.directory, start?.agent, r.host.started.length, r.host.sent.length], ['Refresh: Sales', PROJECT, 'build', 1, 0]);
  const { approvals, refreshChat } = await liveOf(r.rig);
  for (const words of [id, 'select region, revenue from orders', approvals.orders?.hash ?? '?', path.join(r.rig.dir, 'incoming', 'orders.json')]) assert.ok(start?.prompt.includes(words), words);
  assert.deepEqual(refreshChat, { sessionId: 'ses_refresh_1', startedAt: new Date(r.clock.now).toISOString(), project: PROJECT });
  assert.deepEqual([r.run(id).kind, r.run(id).sessionId, r.run(id).deadline], ['agent', 'ses_refresh_1', new Date(r.clock.now + DATA_AGENT_WAIT_MS).toISOString()]);
  assert.deepEqual([...(r.agent.openRuns(SLUG).get(id) ?? [])], [['orders', { hash: approvals.orders?.hash, params: [] }]]);
  r.agent.settle(SLUG, id, 'orders', 'done');
  assert.deepEqual([states(r.run(id)), r.agent.openRuns(SLUG).size, r.run(id).deadline], [['done'], 0, null]);
  r.event('turn-finished');

  await refreshed(r);
  await refreshed(r);
  assert.deepEqual([r.host.started.length, r.host.sent.map((one) => one.sessionId)], [1, ['ses_refresh_1', 'ses_refresh_1']]);
});

test('a new chat starts only when OpenChamber says the old one is gone', async (t) => {
  const r = await agentRig(t);
  await refreshed(r);
  const cases: [HostSessionProblem, string][] = [['no-answer', AGENT_SENTENCES.silent], ['limited', AGENT_SENTENCES.limited], ['refused', AGENT_SENTENCES.refused], ['unavailable', AGENT_SENTENCES.unavailable]];
  for (const [problem, sentence] of cases) {
    for (const where of ['status', 'send'] as const) {
      r.host.status = where === 'status' ? problem : 'idle';
      r.host.send = where === 'send' ? problem : 'sent';
      const before = r.host.sent.length;
      const id = await r.ask();
      await isState(r, id, 'failed');
      // A message nobody answered for may have been read, and is not sent again.
      assert.deepEqual([messages(r.run(id)), r.host.sent.length - before, r.host.started.length], [[where === 'send' && problem === 'no-answer' ? AGENT_SENTENCES.unsure : sentence], where === 'send' ? 1 : 0, 1], `${where} ${problem}`);
    }
  }
  assert.equal((await liveOf(r.rig)).refreshChat?.sessionId, 'ses_refresh_1');
  r.host.status = 'gone';
  await refreshed(r, 'ses_refresh_2');
  assert.deepEqual([r.host.started.length, (await liveOf(r.rig)).refreshChat?.sessionId], [2, 'ses_refresh_2']);
  // Deleted between the look and the message.
  r.host.status = 'idle';
  r.host.send = 'gone';
  await refreshed(r, 'ses_refresh_3');
  assert.deepEqual([r.host.started.length, (await liveOf(r.rig)).refreshChat?.sessionId], [3, 'ses_refresh_3']);
});

test('a start nobody answered is not sent again, says so, and rows that come for it still count', async (t) => {
  const r = await agentRig(t);
  r.host.start = 'no-answer';
  const id = await r.ask();
  await isState(r, id, 'failed');
  await settledSteps();
  t.mock.timers.tick(DATA_AGENT_STATUS_POLL_MS * 5);
  await settledSteps();
  assert.deepEqual([messages(r.run(id)), r.host.started.length, r.host.asked.length], [["Couldn't tell if the refresh started. Check the chat."], 1, 0]);
  const { history, refreshChat } = await liveOf(r.rig);
  assert.deepEqual([history[0]?.what, history[0]?.result, refreshChat], ['failed', 'no-answer', null]);
  assert.deepEqual([...r.agent.openRuns(SLUG).keys()], [id]);
  r.agent.settle(SLUG, id, 'orders', 'done');
  assert.deepEqual([states(r.run(id)), r.agent.failures(SLUG).size, r.agent.openRuns(SLUG).size], [['done'], 0, 0]);
  // Any other answer is a plain no, and its rows are not waited for.
  r.host.start = 'limited';
  const next = await r.ask();
  await isState(r, next, 'failed');
  assert.deepEqual([messages(r.run(next)), r.agent.openRuns(SLUG).size], [['Too many refreshes this hour. Try again later.'], 0]);
});

test('a busy or waiting chat is refused with the chat to open, and nothing is sent to it', async (t) => {
  const r = await agentRig(t);
  await refreshed(r);
  for (const status of ['busy', 'waiting'] as const) {
    r.host.status = status;
    const id = await r.ask();
    await isState(r, id, 'failed');
    assert.deepEqual([messages(r.run(id)), r.run(id).sessionId, r.host.sent.length, r.host.started.length], [['The refresh chat is busy. Try again when it finishes.'], 'ses_refresh_1', 0, 1], status);
  }
});

test('two sources clicked at once start one chat: the second is refused as busy', async (t) => {
  const r = await agentRig(t, [agentSet(), agentSet('costs')]);
  r.host.status = 'busy';
  const [first, second] = [await r.ask(['orders']), await r.ask(['costs'])];
  await isState(r, first, 'running');
  await isState(r, second, 'failed');
  assert.deepEqual([messages(r.run(second)), r.host.started.length, r.agent.running(SLUG, 'orders'), r.agent.running(SLUG, 'costs')], [[AGENT_SENTENCES.busy], 1, true, false]);
});

test('Stop ends the run at once, stops the turn, and its late rows are thrown away for an hour', async (t) => {
  const r = await agentRig(t);
  const id = await r.ask();
  await isState(r, id, 'running');
  assert.equal(r.agent.stop(SLUG, id), true);
  assert.deepEqual([states(r.run(id)), r.host.stopped, [...r.agent.stopped()], r.agent.openRuns(SLUG).size], [['cancelled'], ['ses_refresh_1'], [id], 0]);
  r.agent.settle(SLUG, id, 'orders', 'done');
  assert.deepEqual(states(r.run(id)), ['cancelled']);
  // No event comes for a stopped turn; one that does changes nothing.
  r.event('turn-finished');
  await settledSteps();
  assert.deepEqual([states(r.run(id)), r.ingest.count, r.agent.failures(SLUG).size], [['cancelled'], 0, 0]);
  assert.deepEqual([r.agent.stop(SLUG, id), r.host.stopped.length, r.agent.stop(SLUG, 'r_zzzzzzzzzzzzzzzz')], [true, 1, false]);
  r.clock.now += 60 * 60_000;
  assert.equal(r.agent.stopped().size, 0);
});

test('Stop while the message is on its way: the turn is stopped once OpenChamber has it, and the chat is kept for next time', async (t) => {
  const r = await agentRig(t);
  let release = (): void => undefined;
  r.host.hold = new Promise((resolve) => (release = resolve));
  const id = await r.ask();
  await until('the start', () => r.host.started.length === 1);
  r.agent.stop(SLUG, id);
  assert.deepEqual([states(r.run(id)), r.host.stopped], [['cancelled'], []]);
  release();
  await until('the stop', () => r.host.stopped.length === 1);
  assert.deepEqual([r.host.stopped, (await liveOf(r.rig)).refreshChat?.sessionId], [['ses_refresh_1'], 'ses_refresh_1']);
});

test('a finished turn: one last look for rows, then each source without them fails and says so', async (t) => {
  const r = await agentRig(t, [agentSet(), agentSet('costs')]);
  const id = await r.ask();
  await isState(r, id, 'running');
  // The end of the turn before this one, delivered late, says nothing about it.
  r.event('turn-finished', 'ses_refresh_1', r.clock.now - 1);
  r.event('turn-finished', 'ses_other');
  await settledSteps();
  assert.deepEqual([states(r.run(id)), r.ingest.count], [['running', 'running'], 0]);
  r.ingest.run = () => r.agent.settle(SLUG, id, 'costs', 'done');
  r.event('turn-finished');
  await until('the end', () => states(r.run(id))[0] === 'failed');
  assert.deepEqual([states(r.run(id)), messages(r.run(id))[0], r.ingest.count], [['failed', 'done'], noRowsSentence('Orders'), 1]);
  const { history } = await liveOf(r.rig);
  assert.deepEqual(history.filter((one) => one.what === 'failed').map((one) => [one.dataset, one.by, one.result]), [['orders', 'click', 'no-rows']]);
  assert.equal(r.agent.failures(SLUG).get('orders'), noRowsSentence('Orders'));

  const failed = await r.ask(['orders']);
  await isState(r, failed, 'running');
  r.event('turn-failed');
  await isState(r, failed, 'failed');
  assert.deepEqual(messages(r.run(failed)), [AGENT_SENTENCES.turnFailed]);
});

test('a turn that ends before its start is answered is still heard', async (t) => {
  const r = await agentRig(t);
  let release = (): void => undefined;
  r.host.hold = new Promise((resolve) => (release = resolve));
  const id = await r.ask();
  await until('the start', () => r.host.started.length === 1);
  r.event('turn-started');
  r.event('turn-finished');
  release();
  await isState(r, id, 'failed');
  assert.deepEqual([messages(r.run(id)), r.ingest.count], [[noRowsSentence('Orders')], 1]);
});

test('waiting for the user, late, Keep waiting, a lost end and a deleted chat are all seen by looking', async (t) => {
  const r = await agentRig(t);
  const id = await r.ask();
  await isState(r, id, 'running');
  r.host.status = 'waiting';
  await r.tick();
  assert.deepEqual([states(r.run(id)), messages(r.run(id))], [['waiting-user'], ['The agent is waiting for you in chat.']]);
  r.host.status = 'busy';
  await r.tick();
  assert.deepEqual([states(r.run(id)), messages(r.run(id))], [['running'], [null]]);
  r.clock.now += DATA_AGENT_WAIT_MS;
  await r.tick();
  assert.deepEqual([states(r.run(id)), messages(r.run(id))], [['long'], ["The agent hasn't finished."]]);
  assert.equal(r.agent.wait(SLUG, id), true);
  assert.deepEqual([states(r.run(id)), r.run(id).deadline], [['running'], new Date(r.clock.now + DATA_AGENT_WAIT_MS).toISOString()]);
  assert.equal(r.agent.wait(SLUG, 'r_zzzzzzzzzzzzzzzz'), false);
  // OpenChamber drops events after a failed delivery: a chat twice found idle is done.
  r.host.status = 'idle';
  await r.tick();
  assert.deepEqual(states(r.run(id)), ['running']);
  await r.tick();
  // A failed end writes its history line to the disk before it says so, however long the disk takes.
  await isState(r, id, 'failed');
  assert.equal(r.ingest.count, 1);
  const looks = r.host.asked.length;
  t.mock.timers.tick(DATA_AGENT_STATUS_POLL_MS * 4);
  await settledSteps();
  assert.equal(r.host.asked.length, looks, 'a finished run is not watched');

  const gone = await r.ask();
  await isState(r, gone, 'running');
  r.host.status = 'gone';
  await r.tick();
  await isState(r, gone, 'failed');
  assert.deepEqual(messages(r.run(gone)), [AGENT_SENTENCES.chatGone]);
});

test('a turn over before the first look, with its end lost, is not waited for until it is late', async (t) => {
  const r = await agentRig(t);
  const id = await r.ask();
  await isState(r, id, 'running');
  for (let look = 0; look < 9; look += 1) await r.tick();
  assert.deepEqual(states(r.run(id)), ['running'], 'it may not have begun');
  await r.tick();
  // The end takes a last look at the rows and writes to the disk before it says so.
  await isState(r, id, 'failed');
  assert.deepEqual([messages(r.run(id)), r.ingest.count], [[noRowsSentence('Orders')], 1]);
});

test('an approval taken back while OpenChamber is asked about the chat sends nothing', async (t) => {
  const r = await agentRig(t);
  await refreshed(r);
  const { sessionStatus } = r.host.calls;
  r.host.calls.sessionStatus = async (sessionId) => {
    await r.rig.call('DELETE', `/data/${SLUG}/approvals/orders`);
    return sessionStatus(sessionId);
  };
  const id = await r.ask();
  await isState(r, id, 'failed');
  assert.deepEqual([messages(r.run(id)), r.host.sent.length, r.host.started.length], [[AGENT_SENTENCES.approvalGone], 0, 1]);
});

test('more than one message holds: the next goes when the turn ends and the chat is idle, with the approvals of that moment', async (t) => {
  const long = (id: string) => agentSet(id, { query: `select region, revenue from ${id} -- ${'x'.repeat(19_000)}` });
  const r = await agentRig(t, [long('a'), long('b'), long('c'), long('d'), long('e')]);
  const id = await r.ask();
  await until('the first message', () => states(r.run(id))[0] === 'running');
  const first = states(r.run(id)).filter((one) => one === 'running').length;
  assert.ok(first >= 1 && first < 4, `${first} in the first message`);
  assert.deepEqual([states(r.run(id)).slice(first).every((one) => one === 'queued'), r.host.sent.length], [true, 0]);
  await r.rig.call('DELETE', `/data/${SLUG}/approvals/e`);
  for (const { id: dataset, state } of r.run(id).datasets) if (state === 'running') r.agent.settle(SLUG, id, dataset, 'done');
  r.host.status = 'busy';
  r.event('turn-finished');
  await until('a look at the chat', () => r.host.asked.length === 1);
  await settledSteps();
  assert.equal(r.host.sent.length, 0, 'the chat is still finishing');
  r.host.status = 'idle';
  await r.tick();
  await until('the second message', () => r.host.sent.length === 1);
  await settledSteps();
  assert.deepEqual([states(r.run(id))[first], states(r.run(id))[4], messages(r.run(id))[4]], ['running', 'failed', AGENT_SENTENCES.approvalGone]);
  assert.deepEqual([r.host.started.length, r.host.sent[0]?.prompt.includes('dataset e'), r.host.sent[0]?.prompt.includes(id)], [1, false, true]);
});

test('a query changed after the click is not run, and a page with no project says what to do', async (t) => {
  const r = await agentRig(t);
  const { approvals } = await liveOf(r.rig);
  await r.rig.tmp.write(`${SLUG}/data.json`, definition([agentSet('orders', { query: 'drop table orders' })]));
  r.agent.start({ slug: SLUG, dir: r.rig.dir }, [{ dataset: 'orders', hash: approvals.orders?.hash ?? '', values: {} }], 'click', null);
  const [run] = r.agent.list(SLUG);
  await isState(r, run?.id ?? '', 'failed');
  assert.deepEqual([messages(r.run(run?.id ?? '')), r.host.started], [[AGENT_SENTENCES.changed], []]);

  const alone = await agentRig(t2(t), [agentSet()], { project: null });
  const id = await alone.ask();
  await isState(alone, id, 'failed');
  assert.deepEqual([messages(alone.run(id)), alone.host.started], [["This data page isn't linked to a project, so the agent can't refresh it. Link it to a project, then try again."], []]);
});
/** The same test with its timers mocked already. */
const t2 = (t: TestContext): TestContext => (t.mock.timers.reset(), t);

test('another designs folder forgets the runs, and a start answered after that is stopped', async (t) => {
  const r = await agentRig(t);
  let release = (): void => undefined;
  r.host.hold = new Promise((resolve) => (release = resolve));
  await r.ask();
  await until('the start', () => r.host.started.length === 1);
  await r.agent.stopAll();
  assert.deepEqual([r.agent.list(SLUG), r.agent.openRuns(SLUG).size], [[], 0]);
  release();
  await until('the stop', () => r.host.stopped.length === 1);
});

// ---- through the routes ----

const served = async (t: TestContext, datasets: unknown[], options: { kinds?: SourceKind[]; more?: NonNullable<Parameters<typeof serveData>[1]>['more'] } = {}) => {
  const host = fakeHost();
  const none = async (): Promise<never[]> => [];
  // The real queue, with no design linked to any chat.
  const turns: TurnEvents = createTurnEvents({
    index: { all: () => [], get: () => null, bySession: () => [], ready: async () => true, dispose: async () => undefined },
    versions: { turn: none },
    activity: createActivityTracker(),
    hub: { emit: () => assert.fail('no design is linked') },
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
  });
  t.after(() => turns.dispose());
  let looks = 0;
  const rig = await serveData(t, { definition: definition(datasets), files: {}, kinds: options.kinds ?? KINDS, hostCalls: host.calls, turns, ingestNow: async () => void (looks += 1), ...(options.more === undefined ? {} : { more: options.more }) });
  await ensureArtifactStore(rig.ctx).patch(SLUG, { projectDirectory: PROJECT });
  const refresh = async (body: Record<string, unknown>) => rig.call('POST', `/data/${SLUG}/refresh`, { datasets: 'all', reason: 'click', agent: null, ...body });
  const page = async () => (await rig.call('GET', `/data/${SLUG}`)).json as DataPageResponse;
  return { rig, host, turns, refresh, page, looks: () => looks };
};

test('routes: Approve with Refresh now and a click ask the agent; its turn ends the run; Stop, wait and a run it does not know', async (t) => {
  const s = await served(t, [agentSet()]);
  assert.deepEqual((await s.refresh({})).json, { runs: [], skipped: [{ dataset: 'orders', reason: 'not-approved', message: 'Not approved for refresh.' }] });
  const badName = await s.rig.call('POST', `/data/${SLUG}/approvals`, { decisions: [{ dataset: 'orders', hash: (await approvalsOf(s.rig))[0]?.hash, decision: 'approve' }], refreshNow: true, agent: 'build; rm', project: PROJECT });
  assert.deepEqual([badName.status, (await approvalsOf(s.rig))[0]?.state], [400, 'pending']);
  await approve(s.rig, ['orders'], true);
  await until('the start', async () => (await s.page()).runs[0]?.datasets[0]?.state === 'running');
  assert.deepEqual([s.host.started[0]?.directory, s.host.started[0]?.agent, (await s.page()).datasets[0]?.status], [PROJECT, 'build', 'refreshing']);
  assert.deepEqual(((await s.refresh({})).json as RefreshResponse).skipped.map((one) => one.reason), ['running']);
  s.turns.take({ id: 'evt', type: 'turn-finished', at: Date.now() + 1, session: { id: 'ses_refresh_1', parentId: null }, project: { directory: PROJECT }, linked: [] });
  await until('the end', async () => (await s.page()).datasets[0]?.status === 'failed');
  assert.deepEqual([(await s.page()).datasets[0]?.reason, s.looks()], [noRowsSentence('Orders'), 1]);
  // Rows on their way are not the agent writing: only `data` changes.
  assert.deepEqual([...new Set(s.rig.events.filter((one) => one.kind !== 'design').map((one) => one.kind))], ['data']);

  const { runs } = (await s.refresh({ datasets: ['orders'] })).json as RefreshResponse;
  const runId = runs[0]?.id ?? '';
  await until('the message', () => s.host.sent.length === 1);
  assert.equal((await s.rig.call('POST', `/data/${SLUG}/refresh/${runId}/wait`)).status, 200);
  assert.deepEqual((await s.rig.call('DELETE', `/data/${SLUG}/refresh/${runId}`)).json, { ok: true });
  assert.deepEqual(((await s.rig.call('GET', `/data/${SLUG}/refresh`)).json as RefreshResponse).runs[0]?.datasets, [{ id: 'orders', state: 'cancelled', message: null }]);
  const unknown = await s.rig.call('POST', `/data/${SLUG}/refresh/r_zzzzzzzzzzzzzzzz/wait`);
  assert.deepEqual([unknown.status, (unknown.json as { message: string }).message], [404, RUN_GONE]);
  // Every one of these routes asks for the token first.
  for (const [method, url] of [['POST', 'refresh'], ['DELETE', `refresh/${runId}`], ['POST', `refresh/${runId}/wait`]] as const) assert.equal((await s.rig.call(method, `/data/${SLUG}/${url}`, method === 'POST' ? {} : undefined, null)).status, 401);
});

test('routes: a query never runs because the page was opened, nor in a build that offers no agent sources', async (t) => {
  const s = await served(t, [agentSet()]);
  await approve(s.rig, ['orders']);
  assert.equal((await s.rig.call('PATCH', `/data/${SLUG}/settings`, { refreshOnOpen: true })).status, 200);
  assert.deepEqual((await s.refresh({ reason: 'open' })).json, { runs: [], skipped: [] });
  assert.deepEqual((await s.refresh({ reason: 'open', datasets: ['orders'] })).json, { runs: [], skipped: [{ dataset: 'orders', reason: 'not-live', message: AGENT_ON_CLICK }] });
  const off = await served(t, [agentSet()], { kinds: ['file', 'saved', 'calc', 'web'] });
  await approve(off.rig, ['orders'], true);
  assert.equal(((await off.refresh({})).json as RefreshResponse).skipped[0]?.reason, 'not-live');
  await settledSteps();
  assert.deepEqual([s.host.started, s.host.asked, off.host.started], [[], [], []]);
});

test('routes: a chosen value reaches the request and the run; one outside its approved rule is refused', async (t) => {
  const s = await served(t, [agentSet('orders', { params: [{ name: 'region', type: 'choice', choices: ['EU', 'US'], default: 'EU' }] })]);
  await approve(s.rig, ['orders']);
  assert.equal((await s.refresh({ params: { region: 'APAC' } })).status, 422);
  assert.equal((await s.refresh({ params: { country: 'US' } })).status, 400);
  assert.equal(s.host.started.length, 0);
  assert.equal((await s.refresh({ params: { region: 'US' } })).status, 200);
  await until('the start', () => s.host.started.length === 1);
  assert.match(s.host.started[0]?.prompt ?? '', /region = "US" \(choice\)/);
});

// Mutations: refuse `projectDirectory` for a data page again; drop `isDirectory` or `isChatFolder` from `linkedProjectOf`.
test('routes: a page with no project says how to link one, and once the user links it the agent is asked there', async (t) => {
  const s = await served(t, [agentSet()], { more: registerDesignsRoutes });
  const link = (body: unknown, token?: string | null, slug = SLUG) => s.rig.call('PATCH', `/designs/${slug}`, body, token);
  const state = () => readFile(path.join(s.rig.dir, '.chamber', 'artifact-state.json'), 'utf8');
  await ensureArtifactStore(s.rig.ctx).patch(SLUG, { projectDirectory: null });
  await approve(s.rig, ['orders'], true);
  await until('the refusal', async () => (await s.page()).datasets[0]?.status === 'failed');
  assert.deepEqual([(await s.page()).datasets[0]?.reason, s.host.started], [NO_PROJECT_SENTENCE, []]);

  // Only a real folder that can be a project: nothing else is written.
  const elsewhere = await realpath(await mkdtemp(path.join(os.tmpdir(), 'dc-link-')));
  t.after(() => rm(elsewhere, { recursive: true, force: true }));
  const project = path.join(elsewhere, 'shop');
  const chat = path.join(elsewhere, 'chats', '2026-12-23', 'session-abc');
  const file = path.join(elsewhere, 'notes.txt');
  await mkdir(project);
  await mkdir(chat, { recursive: true });
  await writeFile(file, 'x');
  const before = await state();
  for (const projectDirectory of ['', 'shop', '../shop', '/', 5, null, ['/tmp'], `${project}\0`, 'x'.repeat(9000), path.join(elsewhere, 'gone'), file, chat, s.rig.tmp.root, s.rig.dir]) {
    const answer = await link({ projectDirectory });
    assert.deepEqual([answer.status, (answer.json as { error: string }).error], [400, 'bad-path'], JSON.stringify(projectDirectory)?.slice(0, 80));
  }
  assert.equal((await link({ projectDirectory: project, sessionId: 'has space' })).status, 400);
  assert.equal((await link({ projectDirectory: project, extra: 1 })).status, 400);
  for (const token of [null, 'wrong']) assert.equal((await link({ projectDirectory: project }, token)).status, 401);
  assert.ok((await link({ projectDirectory: project }, undefined, '..%2f..%2fetc')).status >= 400);
  assert.equal(await state(), before);

  const linked = await link({ projectDirectory: project });
  assert.equal(linked.status, 200, linked.text);
  assert.equal((linked.json as { artifact: { projectDirectory: string } }).artifact.projectDirectory, project);
  await s.refresh({ datasets: ['orders'] });
  await until('the start', () => s.host.started.length === 1);
  assert.equal(s.host.started[0]?.directory, project);
});

// ---- the approval names the project the refresh chat runs in ----

/** A page with one query, approved while the page was linked to `project`: "a", "b" or none. Both are real folders. */
const inProject = async (t: TestContext, project: 'a' | null) => {
  const s = await served(t, [agentSet()], { more: registerDesignsRoutes });
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), 'dc-projects-')));
  t.after(() => rm(home, { recursive: true, force: true }));
  const [a, b] = [path.join(home, 'a'), path.join(home, 'b')];
  await mkdir(a);
  await mkdir(b);
  const stateFile = path.join(s.rig.dir, '.chamber', 'artifact-state.json');
  /** What the agent, or a file copied over it, can do. */
  const edit = async (projectDirectory: string | null) => writeFile(stateFile, JSON.stringify({ ...(JSON.parse(await readFile(stateFile, 'utf8')) as object), projectDirectory }));
  const link = async (projectDirectory: string) => {
    const answer = await s.rig.call('PATCH', `/designs/${SLUG}`, { projectDirectory });
    assert.equal(answer.status, 200, answer.text);
  };
  await edit(project === null ? null : a);
  await approve(s.rig, ['orders']);
  /** A refresh that is asked for, and what it did: how many chats were started and messages sent in all. */
  const ask = async () => {
    const before = s.host.started.length + s.host.sent.length;
    const { skipped } = (await s.refresh({ datasets: ['orders'] })).json as RefreshResponse;
    // One that is taken up ends in a message or a refusal, however busy the computer is; the others are over by now.
    if (skipped.length === 0) await until('the refresh is asked or refused', async () => s.host.started.length + s.host.sent.length > before || (await s.page()).runs[0]?.datasets[0]?.state === 'failed');
    await settledSteps();
    return [skipped.map((one) => [one.reason, one.message]), s.host.started.length, s.host.sent.length];
  };
  const card = async () => {
    const one = (await s.page()).datasets[0];
    return [one?.status, one?.reason, (await approvalsOf(s.rig))[0]?.state];
  };
  /** One whole refresh, so the page has a refresh chat. */
  const chat = async () => {
    await s.refresh({ datasets: ['orders'] });
    await until('the start', () => s.host.started.length === 1);
    await until('the chat', async () => (await liveOf(s.rig)).refreshChat !== null);
    s.turns.take({ id: 'evt', type: 'turn-finished', at: Date.now() + 1, session: { id: 'ses_refresh_1', parentId: null }, project: { directory: a }, linked: [] });
    await until('the end', async () => (await s.page()).datasets[0]?.status === 'failed');
  };
  return { ...s, a, b, edit, link, ask, card, chat };
};
const ASK_AGAIN = [[['changed', PROJECT_CHANGED_SENTENCE]], 0, 0];

test('project: another folder in the state file starts nothing, and the page asks for approval again', async (t) => {
  const s = await inProject(t, 'a');
  await s.edit(s.b);
  assert.deepEqual(await s.card(), ['query-changed', PROJECT_CHANGED_SENTENCE, 'changed']);
  assert.deepEqual(await s.ask(), ASK_AGAIN);
  // The approval was for the first folder, and holds there.
  await s.edit(s.a);
  assert.deepEqual((await s.card())[2], 'approved');
  await s.chat();
  await s.edit(s.b);
  assert.deepEqual(await s.ask(), [ASK_AGAIN[0], 1, 0], 'nor is the old chat messaged');
  assert.equal(s.host.started[0]?.directory, s.a);
});

test('project: approved in A and linked to B asks again, with and without a refresh chat, and then runs in B in a new chat', async (t) => {
  for (const withChat of [false, true]) {
    const s = await inProject(t, 'a');
    if (withChat) await s.chat();
    const before = s.host.started.length;
    await s.link(s.b);
    assert.deepEqual([await s.ask(), (await s.card()).slice(1), (await liveOf(s.rig)).refreshChat], [[ASK_AGAIN[0], before, 0], [PROJECT_CHANGED_SENTENCE, 'changed'], null]);
    assert.equal((await approvalsOf(s.rig))[0]?.project, s.b);
    await approve(s.rig, ['orders']);
    assert.deepEqual([await s.ask(), s.host.started.at(-1)?.directory], [[[], before + 1, 0], s.b]);
  }
});

test('project: taken out of the state file and then linked to B still asks again', async (t) => {
  const s = await inProject(t, 'a');
  await s.edit(null);
  assert.deepEqual(await s.ask(), ASK_AGAIN);
  await s.link(s.b);
  assert.deepEqual(await s.ask(), ASK_AGAIN);
});

test('project: approved with none, only the user\'s own pick counts, and it needs no new approval', async (t) => {
  const s = await inProject(t, null);
  await s.edit(s.b);
  assert.deepEqual(await s.ask(), ASK_AGAIN);
  await s.link(s.a);
  assert.deepEqual([await s.ask(), s.host.started[0]?.directory], [[[], 1, 0], s.a]);
  // The pick is the approval's project now, so the next one asks.
  await s.link(s.b);
  assert.deepEqual((await s.ask())[0], ASK_AGAIN[0]);
});

test('project: an approval from before it named one asks again, also after a pick', async (t) => {
  const s = await inProject(t, 'a');
  const file = path.join(s.rig.dir, '.chamber', 'data', 'live.json');
  const live = await liveOf(s.rig);
  delete live.approvals.orders?.project;
  const key = await readDataKey(s.rig.keyFile);
  assert.ok(key);
  await writeFile(file, JSON.stringify({ ...live, mac: macOf(key, SLUG, live) }));
  assert.deepEqual(await s.card(), ['query-changed', PROJECT_UNSIGNED_SENTENCE, 'changed']);
  await s.link(s.b);
  assert.deepEqual([(await s.ask()).slice(1), (await s.card())[2]], [[0, 0], 'changed']);
});

test('project: a decision made for another project than the page has now is refused, and so is one that names none', async (t) => {
  const s = await inProject(t, 'a');
  const [view] = await approvalsOf(s.rig);
  await s.edit(s.b);
  const decide = (more: object) => s.rig.call('POST', `/data/${SLUG}/approvals`, { decisions: [{ dataset: 'orders', hash: view?.hash, decision: 'approve' }], refreshNow: true, agent: null, ...more });
  const answer = await decide({ project: s.a });
  assert.deepEqual([answer.status, (answer.json as { message: string }).message], [409, PROJECT_MOVED]);
  for (const more of [{}, { project: 5 }, { project: '' }]) assert.equal((await decide(more)).status, 400);
  await settledSteps();
  assert.deepEqual([(await s.card())[2], s.host.started], ['changed', []]);
});

test('project: changed in the file after the click, while OpenChamber is asked about the chat, nothing is sent', async (t) => {
  const s = await inProject(t, 'a');
  await s.chat();
  const { sessionStatus } = s.host.calls;
  s.host.calls.sessionStatus = async (sessionId) => {
    await s.edit(s.b);
    return sessionStatus(sessionId);
  };
  assert.deepEqual((await s.ask()).slice(1), [1, 0]);
  assert.equal((await s.page()).runs[0]?.datasets[0]?.message, PROJECT_CHANGED_SENTENCE);
});

test('project: changed in the file and approved again there, the old chat gets nothing, whenever that happens', async (t) => {
  for (const when of ['before the click', 'while OpenChamber is asked about the chat']) {
    const s = await inProject(t, 'a');
    await s.chat();
    const move = async (): Promise<void> => {
      await s.edit(s.b);
      await approve(s.rig, ['orders']);
    };
    const { sessionStatus } = s.host.calls;
    if (when === 'before the click') await move();
    else
      s.host.calls.sessionStatus = async (sessionId) => {
        await move();
        return sessionStatus(sessionId);
      };
    assert.deepEqual((await s.ask())[0], [], when);
    assert.deepEqual([s.host.started[1]?.directory, s.host.sent.length], [s.b, 0], when);
    await until(`the new chat is saved, ${when}`, async () => (await liveOf(s.rig)).refreshChat?.project === s.b);
  }
});

test('project: a link that leads to a drive, the designs folder or a chat\'s own folder is no project', async (t) => {
  const s = await inProject(t, null);
  const chat = path.join(path.dirname(s.a), 'chats', '2026-10-26', 'session-1');
  await mkdir(chat, { recursive: true });
  for (const [at, target] of [path.parse(s.a).root, s.rig.tmp.root, s.rig.dir, chat].entries()) {
    const link = path.join(path.dirname(s.a), `link-${at}`);
    await symlink(target, link, 'junction');
    assert.equal((await s.rig.call('PATCH', `/designs/${SLUG}`, { projectDirectory: link })).status, 400, target);
  }
});
