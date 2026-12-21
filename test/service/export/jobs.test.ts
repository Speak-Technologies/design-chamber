// WP-A2a: the export job engine's lifecycle (src/service/export/jobs.ts, AD-1, §10), with fake kinds.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BOARD_EXPORT_KINDS, DATA_EXPORT_KINDS, type ExportJobBody, type ExportJobView, type ExportPlanBody } from '../../../src/shared/api.ts';
import { EXPORT_JOBS_KEPT_MS, EXPORT_JOBS_QUEUED_MAX } from '../../../src/shared/limits.ts';
import type { ChangeEvent } from '../../../src/shared/types.ts';
import type { Logger } from '../../../src/service/context.ts';
import { ApiError } from '../../../src/service/http.ts';
import { ensureExportJobs } from '../../../src/service/export/engine.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { DeliveryError } from '../../../src/service/export/deliver.ts';
import { BUSY_SENTENCE, createExportJobs, DELETED_SENTENCE, JobFailed, NOT_AVAILABLE_SENTENCE, NOT_BUILT_YET_SENTENCE, notBuiltKinds, QUEUE_FULL_SENTENCE, SHUTDOWN_SENTENCE, UNEXPECTED_SENTENCE, WAYS_OUT_KINDS, type ExportKindHandler, type JobRun } from '../../../src/service/export/jobs.ts';

type Gate = { run: JobRun; release: (outcome?: Error) => void };

const harness = (options: { budgetMs?: number } = {}) => {
  const listeners = new Set<(event: ChangeEvent) => void>();
  const disposers: (() => void | Promise<void>)[] = [];
  const logs: { level: string; event: string; fields?: Readonly<Record<string, unknown>> }[] = [];
  const log: Logger = {
    info: (event, fields) => void logs.push({ level: 'info', event, fields }),
    warn: (event, fields) => void logs.push({ level: 'warn', event, fields }),
    error: (event, fields) => void logs.push({ level: 'error', event, fields }),
  };
  let time = 1_000_000;
  let paused = 0;
  let pauseCalls = 0;
  const gates: Gate[] = [];
  const handler: ExportKindHandler = {
    lane: 'export',
    prepare: async (body) => ({
      title: `Design ${body.slug}`,
      total: 3,
      label: 'Waiting',
      run: (run) =>
        new Promise((resolve, reject) => {
          const gate: Gate = {
            run,
            release: (error) => (error ? reject(error) : resolve({ path: `/out/${body.slug}.png`, bytes: 10, failed: [], notes: [] })),
          };
          run.signal.addEventListener('abort', () => reject(new Error('aborted by signal')));
          gates.push(gate);
        }),
    }),
    plan: async () => ({ browser: 'ready', artboards: 3, files: 1, pages: 0, estimateBytes: 1, refusal: null, skipped: { unwritten: [], missingSize: [] } }),
  };
  const jobs = createExportJobs({
    hub: { subscribe: (listener) => (listeners.add(listener), () => listeners.delete(listener)) },
    log,
    onDispose: (fn) => disposers.push(fn),
    pauseThumbnails: () => {
      paused += 1;
      pauseCalls += 1;
      return () => {
        paused -= 1;
      };
    },
    handlers: { png: handler, capture: { ...handler, lane: 'capture' } },
    clock: () => time,
    ...(options.budgetMs !== undefined ? { budgetMs: options.budgetMs } : {}),
  });
  const emit = (event: Omit<ChangeEvent, 'seq'>): void => {
    for (const listener of listeners) listener({ seq: 1, ...event });
  };
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
  return {
    jobs,
    gates,
    logs,
    emit,
    settle,
    paused: () => paused,
    pauseCalls: () => pauseCalls,
    advance: (ms: number) => void (time += ms),
    dispose: async () => {
      for (const fn of disposers.reverse()) await fn();
    },
  };
};

const png = (slug: string): ExportJobBody => ({ kind: 'png', slug, options: { what: { scope: 'all' }, viewports: ['laptop'], length: 'visible', scale: 2 } });
const stateOf = (view: ExportJobView): string => view.state;

test('a job runs, reports progress and finishes with its file; thumbnails pause while it runs', async () => {
  const h = harness();
  const started = await h.jobs.start(png('shop'));
  assert.match(started.id, /^j_[A-Za-z0-9_-]{8,40}$/);
  await h.settle();
  assert.equal(h.paused(), 1);
  const gate = h.gates[0];
  assert.ok(gate);
  gate.run.progress(2, 3, 'Exporting 3 of 3 pictures');
  assert.deepEqual(h.jobs.get(started.id).progress, { done: 2, total: 3, label: 'Exporting 3 of 3 pictures' });
  assert.equal(stateOf(h.jobs.get(started.id)), 'running');
  gate.release();
  await h.settle();
  const done = h.jobs.get(started.id);
  assert.equal(done.state, 'done');
  assert.deepEqual(done.result, { path: '/out/shop.png', bytes: 10, failed: [], notes: [] });
  assert.ok(done.finished !== null);
  assert.equal(h.paused(), 0, 'thumbnails resume when nothing runs');
});

test('a second export of the same design is refused while the first is queued or running', async () => {
  const h = harness();
  await h.jobs.start(png('shop'));
  await assert.rejects(h.jobs.start(png('shop')), (error: unknown) => error instanceof ApiError && error.code === 'conflict' && error.message === BUSY_SENTENCE);
  // Another design queues behind it, one runs at a time.
  const other = await h.jobs.start(png('blog'));
  await h.settle();
  assert.equal(h.jobs.get(other.id).state, 'queued');
  assert.equal(h.gates.length, 1);
  h.gates[0]?.release();
  await h.settle();
  assert.equal(h.jobs.get(other.id).state, 'running');
  assert.equal(h.gates.length, 2);
  assert.equal(h.paused(), 1, 'the pause carries over from one job to the next');
  h.gates[1]?.release();
  await h.settle();
  assert.equal(h.paused(), 0);
  // Once done, the same design can export again.
  await h.jobs.start(png('shop'));
});

test('two starts for one design at the same moment: the first to finish preparing wins', async () => {
  const h = harness();
  const results = await Promise.allSettled([h.jobs.start(png('shop')), h.jobs.start(png('shop'))]);
  assert.deepEqual(results.map((result) => result.status).sort(), ['fulfilled', 'rejected']);
  const refused = results.find((result) => result.status === 'rejected');
  assert.ok(refused?.status === 'rejected' && refused.reason instanceof ApiError && refused.reason.message === BUSY_SENTENCE);
  assert.equal(h.jobs.list().length, 1);
});

test('at most EXPORT_JOBS_QUEUED_MAX wait; the next is refused', async () => {
  const h = harness();
  await h.jobs.start(png('d-run'));
  await h.settle();
  for (let i = 0; i < EXPORT_JOBS_QUEUED_MAX; i += 1) await h.jobs.start(png(`d-${i}`));
  await assert.rejects(h.jobs.start(png('d-over')), (error: unknown) => error instanceof ApiError && error.code === 'conflict' && error.message === QUEUE_FULL_SENTENCE);
});

test('capture has its own lane, so it never waits behind an export', async () => {
  const h = harness();
  await h.jobs.start(png('shop'));
  const capture = await h.jobs.start({ kind: 'capture', slug: 'shop', options: { url: 'https://example.com', allowLoopback: false, sizes: 'default' } });
  await h.settle();
  assert.equal(h.jobs.get(capture.id).state, 'running');
});

test('cancel stops a running job, is idempotent, and a queued job is cancelled without running', async () => {
  const h = harness();
  const first = await h.jobs.start(png('shop'));
  const second = await h.jobs.start(png('blog'));
  await h.settle();
  h.jobs.cancel(second.id);
  assert.equal(h.jobs.get(second.id).state, 'cancelled');
  h.jobs.cancel(first.id);
  h.jobs.cancel(first.id);
  await h.settle();
  assert.equal(h.jobs.get(first.id).state, 'cancelled');
  assert.equal(h.jobs.get(first.id).result, null);
  assert.equal(h.gates.length, 1, 'the cancelled queued job never ran');
  assert.equal(h.paused(), 0);
  // Unknown and malformed ids are already as cancelled as they can be.
  h.jobs.cancel('j_doesnotexist1');
  h.jobs.cancel('../../etc');
  assert.ok(h.logs.some((line) => line.event === 'export.cancelled'));
});

test('a deleted design or a root change stops its jobs with the deleted sentence', async () => {
  const h = harness();
  const running = await h.jobs.start(png('shop'));
  const queued = await h.jobs.start(png('blog'));
  const untouched = await h.jobs.start(png('wiki'));
  await h.settle();
  h.emit({ slug: 'blog', kind: 'removed' });
  assert.equal(h.jobs.get(queued.id).state, 'failed');
  assert.equal(h.jobs.get(queued.id).error, DELETED_SENTENCE);
  h.emit({ slug: 'shop', kind: 'removed' });
  await h.settle();
  assert.equal(h.jobs.get(running.id).error, DELETED_SENTENCE);
  await h.settle();
  assert.equal(h.jobs.get(untouched.id).state, 'running');
  h.emit({ slug: null, kind: 'root' });
  await h.settle();
  assert.equal(h.jobs.get(untouched.id).error, DELETED_SENTENCE);
});

test('failures carry their own sentence; anything unexpected a generic one; logs hold no path', async () => {
  const h = harness();
  const cases: [string, Error, string][] = [
    ['a', new JobFailed('nothing-rendered', 'Nothing could be rendered. Run Check to see why.'), 'Nothing could be rendered. Run Check to see why.'],
    ['b', new DeliveryError("Couldn't save to /home/you/Downloads: the disk is full."), "Couldn't save to /home/you/Downloads: the disk is full."],
    ['c', new Error('ENOENT /home/you/secret/file.html'), UNEXPECTED_SENTENCE],
  ];
  for (const [slug, error, sentence] of cases) {
    const job = await h.jobs.start(png(slug));
    await h.settle();
    h.gates.at(-1)?.release(error);
    await h.settle();
    assert.equal(h.jobs.get(job.id).state, 'failed');
    assert.equal(h.jobs.get(job.id).error, sentence);
  }
  const text = JSON.stringify(h.logs);
  assert.ok(!text.includes('/home/you'), text);
  assert.ok(h.logs.some((line) => line.event === 'export.failed' && line.fields?.reason === 'save-failed'));
});

test('finished jobs stay listed for EXPORT_JOBS_KEPT_MS, then go', async () => {
  const h = harness();
  const job = await h.jobs.start(png('shop'));
  await h.settle();
  h.gates[0]?.release();
  await h.settle();
  h.advance(EXPORT_JOBS_KEPT_MS - 1);
  assert.equal(h.jobs.list().length, 1);
  h.advance(2);
  assert.equal(h.jobs.list().length, 0);
  assert.throws(() => h.jobs.get(job.id), (error: unknown) => error instanceof ApiError && error.code === 'not-found');
});

test('the run gets a deadline of its budget from when it started', async () => {
  const h = harness({ budgetMs: 5000 });
  await h.jobs.start(png('shop'));
  await h.settle();
  assert.equal(h.gates[0]?.run.deadlineAt, 1_000_000 + 5000);
});

test('an unregistered kind is not available; register adds one once', async () => {
  const h = harness();
  await assert.rejects(h.jobs.start({ kind: 'pptx', slug: 'shop', options: { viewport: 'laptop', includeDirections: false, notes: false } }), (error: unknown) => error instanceof ApiError && error.message === NOT_AVAILABLE_SENTENCE);
  assert.throws(() => h.jobs.register('png', { lane: 'export', prepare: async () => { throw new Error('never'); } }));
});

test('shutdown stops every job and starts no more', async () => {
  const h = harness();
  const running = await h.jobs.start(png('shop'));
  const queued = await h.jobs.start(png('blog'));
  await h.settle();
  await h.dispose();
  await h.settle();
  assert.equal(h.jobs.get(running.id).error, SHUTDOWN_SENTENCE);
  assert.equal(h.jobs.get(queued.id).error, SHUTDOWN_SENTENCE);
  assert.equal(h.paused(), 0);
  await assert.rejects(h.jobs.start(png('wiki')), (error: unknown) => error instanceof ApiError && error.message === SHUTDOWN_SENTENCE);
});

const quietLog: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };
const bare = (handlers: Parameters<typeof createExportJobs>[0]['handlers']) => createExportJobs({ hub: { subscribe: () => () => undefined }, log: quietLog, onDispose: () => undefined, pauseThumbnails: () => () => undefined, handlers });

// ---- Phase 4 PR 7, T0-7 (C23): the board and data kinds are in the dispatch table, refused until their packages build them ----

test('every board and data kind has a dispatch entry that answers "Not built yet."', async () => {
  assert.deepEqual([...WAYS_OUT_KINDS], [...BOARD_EXPORT_KINDS, ...DATA_EXPORT_KINDS]);
  assert.equal(WAYS_OUT_KINDS.length, 9);
  const table = notBuiltKinds();
  assert.deepEqual(Object.keys(table).sort(), [...WAYS_OUT_KINDS].sort());
  const jobs = bare(table);
  for (const kind of WAYS_OUT_KINDS) {
    const body = { kind, slug: 'shop', options: {} } as unknown as ExportJobBody;
    await assert.rejects(jobs.start(body), (error: unknown) => error instanceof ApiError && error.code === 'internal' && error.message === NOT_BUILT_YET_SENTENCE, kind);
    await assert.rejects(jobs.plan('shop', body as unknown as ExportPlanBody), (error: unknown) => error instanceof ApiError && error.message === NOT_AVAILABLE_SENTENCE, `${kind} has no plan`);
  }
  assert.equal(NOT_BUILT_YET_SENTENCE, 'Not built yet.');
  assert.equal(jobs.list().length, 0);
});

test('a placeholder is replaced by the package that builds the kind, and only once', async () => {
  const jobs = bare(notBuiltKinds());
  const built: ExportKindHandler = { lane: 'export', prepare: async () => ({ title: 'Board', total: 1, label: 'Going', run: async () => ({ path: null, bytes: 0, failed: [], notes: [] }) }) };
  jobs.register('board-png', built);
  const view = await jobs.start({ kind: 'board-png', slug: 'shop', options: {} } as unknown as ExportJobBody);
  assert.equal(view.kind, 'board-png');
  assert.throws(() => jobs.register('board-png', built), /already registered/);
  await assert.rejects(jobs.start({ kind: 'board-pdf', slug: 'shop', options: {} } as unknown as ExportJobBody), (error: unknown) => error instanceof ApiError && error.message === NOT_BUILT_YET_SENTENCE);
});

test('the real engine keeps board-import not built, has the other board kinds and the data kinds, and keeps the picture kinds', async (t) => {
  const tmp = await useTmpRoot(t);
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const jobs = ensureExportJobs(ctx, { browserPath: () => null });
  // WP-W6 registered the board kinds; there is no ZIP import (owner, 2026-12-21).
  for (const kind of BOARD_EXPORT_KINDS) {
    await assert.rejects(jobs.start({ kind, slug: 'shop', options: {} } as unknown as ExportJobBody), (error: unknown) => error instanceof ApiError && (error.message === NOT_BUILT_YET_SENTENCE) === (kind === 'board-import'), kind);
  }
  // WP-D8 registered the data kinds: each answers for itself (here, with no data routes, that data pages can't be exported).
  for (const kind of DATA_EXPORT_KINDS) {
    await assert.rejects(jobs.start({ kind, slug: 'shop', options: {} } as unknown as ExportJobBody), (error: unknown) => error instanceof ApiError && error.message !== NOT_BUILT_YET_SENTENCE, kind);
  }
  // A kind that is built keeps its own answer: a design that is not there is a 404, not "Not built yet.".
  await assert.rejects(jobs.start({ kind: 'handoff', slug: 'shop', options: { projectDirectory: null, onlyChanged: false, zip: false } }), (error: unknown) => error instanceof ApiError && error.message !== NOT_BUILT_YET_SENTENCE && error.message !== NOT_AVAILABLE_SENTENCE);
});
