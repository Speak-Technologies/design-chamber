// The export job engine (documentation/specs/phase-3-technical.md AD-1, §10, §14). Every long-running
// way out (pictures, the whole wall, PDF, and later PPTX, the handoff bundle and URL capture) runs as a
// job: `start` answers at once with the job's view, the guest polls it, `cancel` stops it. Jobs live in
// memory only.
//
// Rules: one job per design per lane (a second is 409); one job running per lane at a time (capture
// has its own lane so it never waits behind a long PDF), at most `EXPORT_JOBS_QUEUED_MAX` waiting
// (then 409); while any job runs the thumbnail queue starts nothing new; closing the viewer does not
// cancel; finished jobs stay listed for `EXPORT_JOBS_KEPT_MS`. A job past `EXPORT_JOB_BUDGET_MS`
// finishes with what is done (the kinds pass the deadline to the render loop). Cancel aborts the
// browser and the job removes its staging; it is idempotent. A design removed or a root change
// stops its jobs with "This design was deleted while exporting." and nothing is written.
//
// The kinds are registered handlers (`ExportKindHandler`): `prepare` validates and plans before the
// job is queued (a refused plan is a 422 with its sentence), `run` does the work under the job's
// signal and answers the result. This file owns the lifecycle; `runners.ts` the picture kinds.

import { randomBytes } from 'node:crypto';

import { BOARD_EXPORT_KINDS, DATA_EXPORT_KINDS, type BoardExportKind, type DataExportKind, type ExportJobBody, type ExportJobView, type ExportKind, type ExportPlanBody, type ExportPlanResponse } from '../../shared/api.ts';
import { EXPORT_JOB_BUDGET_MS, EXPORT_JOB_ID_PATTERN, EXPORT_JOBS_KEPT_MS, EXPORT_JOBS_QUEUED_MAX } from '../../shared/limits.ts';
import type { ChangeHub, Logger } from '../context.ts';
import { ApiError } from '../http.ts';
import { DeliveryError } from './deliver.ts';
import { PictureTooLarge } from './png-stream.ts';

export const BUSY_SENTENCE = 'An export of this design is already running.';
export const QUEUE_FULL_SENTENCE = 'Too many exports are waiting. Try again when one finishes.';
export const DELETED_SENTENCE = 'This design was deleted while exporting.';
export const SHUTDOWN_SENTENCE = 'Design Chamber is shutting down, so the export stopped. Export again after it restarts.';
export const NOTHING_RENDERED_SENTENCE = 'Nothing could be rendered. Run Check to see why.';
export const FILE_TOO_LARGE_SENTENCE = 'This export would be over 500 MB. Export fewer screens or use 1x.';
export const UNEXPECTED_SENTENCE = "The export stopped because something went wrong. Try again, and if it keeps happening, run Check.";
export const NOT_AVAILABLE_SENTENCE = "This kind of export isn't available in this version of Design Chamber yet.";
/** What a board or data kind answers until the package that builds it registers its handler (C23). */
export const NOT_BUILT_YET_SENTENCE = 'Not built yet.';

/** A job failed with a sentence the notice shows as it is. `code` goes to the log. */
export class JobFailed extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'JobFailed';
    this.code = code;
  }
}

/** Why a job's signal was aborted. */
export type AbortReason = 'cancel' | 'deleted' | 'shutdown';

export type JobFailure = { screen: string; viewport: string; reason: string };
/** What a finished run answers: the file (or null), its size, the artboards that failed, and the notes. */
export type JobOutcome = { path: string | null; bytes: number; failed: JobFailure[]; notes: string[] };

/** What a running job's handler is given. */
export type JobRun = {
  id: string;
  slug: string;
  signal: AbortSignal;
  /** `clock()` time by which the job should end with what is done (`EXPORT_JOB_BUDGET_MS` from its start). */
  deadlineAt: number;
  /** Report progress: "Exporting 3 of 12 pictures". */
  progress: (done: number, total: number, label: string) => void;
};

/** A prepared job: its title, first progress line, and the work itself. */
export type PreparedJob = {
  title: string;
  total: number;
  label: string;
  run: (job: JobRun) => Promise<JobOutcome>;
};

export type ExportKindHandler = {
  /** `capture` runs in its own lane (AD-1); everything else shares the export lane. */
  lane: 'export' | 'capture';
  /** Validate and plan (throws `ApiError`: 404, 422 with the plan's sentence); nothing is written. */
  prepare: (body: ExportJobBody) => Promise<PreparedJob>;
  /** `POST /designs/:slug/export-plan` for this kind; absent for kinds that have no plan route. */
  plan?: (body: ExportPlanBody) => Promise<ExportPlanResponse>;
  /** A placeholder from `notBuiltKinds`: the package that builds the kind replaces it with `register`. */
  notBuilt?: true;
};

/** The whiteboard and data kinds typed since Phase 4 PR 3 and PR 4 (C23), in the dispatch table from PR 7 on. */
export type WaysOutKind = BoardExportKind | DataExportKind;
export const WAYS_OUT_KINDS: readonly WaysOutKind[] = Object.freeze([...BOARD_EXPORT_KINDS, ...DATA_EXPORT_KINDS]);

/**
 * One dispatch entry for each board and data kind. Each refuses with "Not built yet." before anything is read or
 * written; the work package that builds a kind (W6, D8) registers its own handler over its entry, so the table
 * always names every kind this build can be asked for.
 */
export const notBuiltKinds = (): Record<WaysOutKind, ExportKindHandler> => {
  const entry: ExportKindHandler = {
    lane: 'export',
    prepare: async () => {
      throw new ApiError('internal', NOT_BUILT_YET_SENTENCE);
    },
    notBuilt: true,
  };
  return Object.fromEntries(WAYS_OUT_KINDS.map((kind) => [kind, entry])) as Record<WaysOutKind, ExportKindHandler>;
};

export type ExportJobsDeps = {
  hub: Pick<ChangeHub, 'subscribe'>;
  log: Logger;
  onDispose: (fn: () => void | Promise<void>) => void;
  /** Stop the thumbnail queue from starting renders; answers the release (called once). */
  pauseThumbnails: () => () => void;
  handlers: Partial<Record<ExportKind, ExportKindHandler>>;
  clock?: () => number;
  now?: () => Date;
  budgetMs?: number;
};

export type ExportJobs = {
  plan: (slug: string, body: ExportPlanBody) => Promise<ExportPlanResponse>;
  start: (body: ExportJobBody) => Promise<ExportJobView>;
  list: () => ExportJobView[];
  get: (id: string) => ExportJobView;
  cancel: (id: string) => void;
  /** Register a kind built later (PPTX, handoff, capture), replacing none that exists. */
  register: (kind: ExportKind, handler: ExportKindHandler) => void;
};

type Job = {
  view: ExportJobView;
  lane: 'export' | 'capture';
  prepared: PreparedJob;
  controller: AbortController;
  abortReason: AbortReason | null;
  finishedAt: number | null;
  startedAt: number;
};

const newJobId = (): string => `j_${randomBytes(12).toString('base64url')}`;

export const createExportJobs = (deps: ExportJobsDeps): ExportJobs => {
  const clock = deps.clock ?? Date.now;
  const now = deps.now ?? (() => new Date());
  const budgetMs = deps.budgetMs ?? EXPORT_JOB_BUDGET_MS;
  const handlers = new Map<ExportKind, ExportKindHandler>(Object.entries(deps.handlers) as [ExportKind, ExportKindHandler][]);
  const jobs = new Map<string, Job>();
  const queues: Record<'export' | 'capture', Job[]> = { export: [], capture: [] };
  const running: Record<'export' | 'capture', Job | null> = { export: null, capture: null };
  let releaseThumbnails: (() => void) | null = null;
  let disposed = false;

  const handlerFor = (kind: ExportKind): ExportKindHandler => {
    const handler = handlers.get(kind);
    if (handler === undefined) throw new ApiError('invalid', NOT_AVAILABLE_SENTENCE);
    return handler;
  };

  const prune = (): void => {
    const cutoff = clock() - EXPORT_JOBS_KEPT_MS;
    for (const [id, job] of jobs) if (job.finishedAt !== null && job.finishedAt < cutoff) jobs.delete(id);
  };

  const snapshot = (job: Job): ExportJobView => structuredClone(job.view);

  const syncThumbnails = (): void => {
    const busy = running.export !== null || running.capture !== null;
    if (busy && releaseThumbnails === null) releaseThumbnails = deps.pauseThumbnails();
    if (!busy && releaseThumbnails !== null) {
      const release = releaseThumbnails;
      releaseThumbnails = null;
      release();
    }
  };

  const finish = (job: Job, patch: Pick<ExportJobView, 'state' | 'result' | 'error'>): void => {
    job.view = { ...job.view, ...patch, finished: now().toISOString() };
    job.finishedAt = clock();
  };

  const failureOf = (error: unknown): { code: string; message: string } => {
    if (error instanceof JobFailed) return { code: error.code, message: error.message };
    if (error instanceof DeliveryError) return { code: 'save-failed', message: error.message };
    if (error instanceof PictureTooLarge) return { code: 'too-large', message: FILE_TOO_LARGE_SENTENCE };
    if (error instanceof ApiError) return { code: error.code, message: error.message };
    return { code: 'unexpected', message: UNEXPECTED_SENTENCE };
  };

  const runJob = async (job: Job): Promise<void> => {
    job.view = { ...job.view, state: 'running' };
    job.startedAt = clock();
    const deadlineAt = job.startedAt + budgetMs;
    try {
      const outcome = await job.prepared.run({
        id: job.view.id,
        slug: job.view.slug,
        signal: job.controller.signal,
        deadlineAt,
        progress: (done, total, label) => {
          if (job.finishedAt === null) job.view = { ...job.view, progress: { done, total, label } };
        },
      });
      // A handler checks the signal before it places a file; an abort that comes after the file is in
      // place is too late to undo it, so the job reports what it saved rather than a cancel that wasn't.
      finish(job, { state: 'done', result: { path: outcome.path, bytes: outcome.bytes, failed: outcome.failed, notes: outcome.notes }, error: null });
      deps.log.info('export.done', { job: job.view.id, kind: job.view.kind, slug: job.view.slug, bytes: outcome.bytes, failed: outcome.failed.length, ms: clock() - job.startedAt });
    } catch (error) {
      const reason = job.abortReason;
      if (reason === 'cancel') {
        finish(job, { state: 'cancelled', result: null, error: null });
        deps.log.info('export.cancelled', { job: job.view.id, kind: job.view.kind, slug: job.view.slug, ms: clock() - job.startedAt });
        return;
      }
      const failure = reason === 'deleted' ? { code: 'deleted', message: DELETED_SENTENCE } : reason === 'shutdown' ? { code: 'shutdown', message: SHUTDOWN_SENTENCE } : failureOf(error);
      finish(job, { state: 'failed', result: null, error: failure.message });
      // Never a path, a URL or file contents: the id, kind, slug, a code and the time it took.
      deps.log.warn('export.failed', { job: job.view.id, kind: job.view.kind, slug: job.view.slug, reason: failure.code, ms: clock() - job.startedAt });
      if (failure.code === 'unexpected') {
        // The error's name and its Node code (ENOSPC, EIO), never its message or a path.
        const code = (error as NodeJS.ErrnoException | null)?.code;
        deps.log.error('export.unexpected', { job: job.view.id, error: error instanceof Error ? error.name : 'unknown', ...(typeof code === 'string' && /^[A-Z0-9_]{1,32}$/.test(code) ? { code } : {}) });
      }
    }
  };

  const kick = (lane: 'export' | 'capture'): void => {
    if (disposed || running[lane] !== null) return;
    const next = queues[lane].shift();
    if (next === undefined) {
      syncThumbnails();
      return;
    }
    running[lane] = next;
    syncThumbnails();
    void runJob(next).finally(() => {
      running[lane] = null;
      kick(lane);
      syncThumbnails();
    });
  };

  /** Abort a job that is queued or running. A queued one is finished here; a running one finishes when its work notices. */
  const abortJob = (job: Job, reason: AbortReason): void => {
    if (job.finishedAt !== null || job.abortReason !== null) return;
    job.abortReason = reason;
    const queue = queues[job.lane];
    const at = queue.indexOf(job);
    if (at >= 0) {
      queue.splice(at, 1);
      if (reason === 'cancel') finish(job, { state: 'cancelled', result: null, error: null });
      else finish(job, { state: 'failed', result: null, error: reason === 'deleted' ? DELETED_SENTENCE : SHUTDOWN_SENTENCE });
      return;
    }
    job.controller.abort(reason);
  };

  const off = deps.hub.subscribe((event) => {
    if (event.kind === 'root') {
      for (const job of jobs.values()) abortJob(job, 'deleted');
      return;
    }
    if (event.kind === 'removed' && event.slug !== null) {
      for (const job of jobs.values()) if (job.view.slug === event.slug) abortJob(job, 'deleted');
    }
  });

  deps.onDispose(() => {
    disposed = true;
    off();
    for (const job of jobs.values()) abortJob(job, 'shutdown');
    if (releaseThumbnails !== null) releaseThumbnails();
    releaseThumbnails = null;
  });

  const find = (id: string): Job => {
    if (!EXPORT_JOB_ID_PATTERN.test(id)) throw new ApiError('not-found', 'That export is not running any more.');
    prune();
    const job = jobs.get(id);
    if (job === undefined) throw new ApiError('not-found', 'That export is not running any more.');
    return job;
  };

  return {
    plan: async (slug, body) => {
      const handler = handlerFor(body.kind);
      if (handler.plan === undefined) throw new ApiError('invalid', NOT_AVAILABLE_SENTENCE);
      if (body.slug !== slug) throw new ApiError('bad-request', 'The design in the address and in the body must be the same.');
      return handler.plan(body);
    },

    start: async (body) => {
      if (disposed) throw new ApiError('internal', SHUTDOWN_SENTENCE);
      const handler = handlerFor(body.kind);
      const lane = handler.lane;
      prune();
      const busy = (): boolean => [...jobs.values()].some((job) => job.lane === lane && job.view.slug === body.slug && job.finishedAt === null);
      if (busy()) throw new ApiError('conflict', BUSY_SENTENCE);
      if (queues[lane].length >= EXPORT_JOBS_QUEUED_MAX) throw new ApiError('conflict', QUEUE_FULL_SENTENCE);
      const prepared = await handler.prepare(body);
      // A second start for the same design may have been prepared at the same time: the first to get here wins.
      if (busy()) throw new ApiError('conflict', BUSY_SENTENCE);
      if (queues[lane].length >= EXPORT_JOBS_QUEUED_MAX) throw new ApiError('conflict', QUEUE_FULL_SENTENCE);
      if (disposed) throw new ApiError('internal', SHUTDOWN_SENTENCE);
      const job: Job = {
        view: {
          id: newJobId(),
          kind: body.kind,
          slug: body.slug,
          title: prepared.title,
          state: 'queued',
          progress: { done: 0, total: prepared.total, label: prepared.label },
          result: null,
          error: null,
          started: now().toISOString(),
          finished: null,
        },
        lane,
        prepared,
        controller: new AbortController(),
        abortReason: null,
        finishedAt: null,
        startedAt: clock(),
      };
      jobs.set(job.view.id, job);
      queues[lane].push(job);
      kick(lane);
      return snapshot(job);
    },

    list: () => {
      prune();
      return [...jobs.values()].map(snapshot);
    },

    get: (id) => snapshot(find(id)),

    cancel: (id) => {
      // Idempotent: an unknown, expired or finished job is already as cancelled as it can be.
      if (!EXPORT_JOB_ID_PATTERN.test(id)) return;
      const job = jobs.get(id);
      if (job !== undefined) abortJob(job, 'cancel');
    },

    register: (kind, handler) => {
      if (handlers.get(kind)?.notBuilt !== true && handlers.has(kind)) throw new Error(`An export handler for "${kind}" is already registered.`);
      handlers.set(kind, handler);
    },
  };
};
