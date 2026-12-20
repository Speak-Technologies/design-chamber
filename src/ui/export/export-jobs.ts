// The export jobs this guest knows about (AD-1): started here, or found running when a viewer opens. One poll loop
// per job, module wide, so a job keeps being followed when its viewer closes or the user opens another design; when
// it ends with no viewer of its design open, the result goes to a host toast instead of a notice.
//
// Every request is the service's: this only starts, follows and cancels. Cancel is idempotent on both sides.

import type { ExportJobBody, ExportJobView } from '../../shared/api.ts';
import { EXPORT_POLL_MS } from '../../shared/limits.ts';
import { client, host, isServiceError } from '../guest.ts';
import { finishedToast, type TrackedState } from '../model/export-sheet-model.ts';

type Listener = () => void;

type Entry = TrackedState & {
  /** What started it here, so "Export again" can repeat it; null for a job found in the service's list. */
  body: ExportJobBody | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  failures: number;
  /** A viewer showed its finished state (or the user dismissed it): it is not shown again on the next open. */
  seen: boolean;
};

/** Polls that fail in a row before the notice says the service is silent. It keeps trying after that, slower. */
const SILENT_AFTER = 3;
const SILENT_POLL_MS = 4_000;

const entries = new Map<string, Entry>();
const listeners = new Map<string, Set<Listener>>();

const active = (job: ExportJobView): boolean => job.state === 'queued' || job.state === 'running';

const notify = (slug: string): void => {
  for (const listener of [...(listeners.get(slug) ?? [])]) listener();
};

const watched = (slug: string): boolean => (listeners.get(slug)?.size ?? 0) > 0;

const finish = (entry: Entry): void => {
  clearTimeout(entry.timer);
  entry.timer = undefined;
  if (watched(entry.job.slug)) return;
  // Nobody is looking at this design: say it in a host toast, once. A handoff says how it ended itself (src/ui/handoff).
  if (entry.seen || entry.job.kind === 'handoff' || entry.job.kind === 'capture') return;
  const said = finishedToast(entry.job);
  if (said === null) return;
  entry.seen = true;
  void host.toast(said.copy ? { kind: said.kind, message: said.message, copy: { text: said.copy }, dismiss: true } : { kind: said.kind, message: said.message, dismiss: said.kind === 'error' });
};

const schedule = (entry: Entry, ms: number): void => {
  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => void poll(entry.job.id), ms);
};

const poll = async (id: string): Promise<void> => {
  const entry = entries.get(id);
  if (!entry || !active(entry.job) || entry.lost) return;
  try {
    const { job } = await client.call('GET /export-jobs/:jobId', { params: { jobId: id } });
    entry.job = job;
    entry.failures = 0;
    entry.silent = false;
  } catch (error) {
    if (isServiceError(error, 'not-found')) {
      entry.lost = true;
      notify(entry.job.slug);
      finish(entry);
      return;
    }
    entry.failures += 1;
    entry.silent = entry.failures >= SILENT_AFTER;
  }
  notify(entry.job.slug);
  if (active(entry.job)) schedule(entry, entry.silent ? SILENT_POLL_MS : EXPORT_POLL_MS);
  else finish(entry);
};

const track = (job: ExportJobView, body: ExportJobBody | null): Entry => {
  const known = entries.get(job.id);
  if (known) {
    known.job = job;
    return known;
  }
  const entry: Entry = { job, lost: false, silent: false, cancelling: false, body, timer: undefined, failures: 0, seen: false };
  entries.set(job.id, entry);
  if (active(job)) schedule(entry, EXPORT_POLL_MS);
  return entry;
};

/**
 * The newest job of a design that a viewer should show: running or queued first, else a finished one not seen yet.
 * Not a handoff: its progress and result are the handoff notice's (src/ui/handoff/design-handoff.ts).
 * Not a capture either: it reports in the References drawer, or its own notice when that is closed (src/ui/capture).
 */
export const currentJob = (slug: string): TrackedState | null => {
  const mine = [...entries.values()].filter((entry) => entry.job.slug === slug && entry.job.kind !== 'handoff' && entry.job.kind !== 'capture');
  const running = mine.find((entry) => active(entry.job) && !entry.lost);
  if (running) return running;
  const unseen = mine.filter((entry) => !entry.seen).sort((a, b) => b.job.started.localeCompare(a.job.started));
  return unseen[0] ?? null;
};

/** A job this guest follows, by id; null when it is not known here. */
export const trackedJob = (id: string): TrackedState | null => entries.get(id) ?? null;

/** True while this design has a job queued or running. */
/** A capture has its own lane in the service, so it does not make an export wait. */
export const isBusy = (slug: string): boolean => [...entries.values()].some((entry) => entry.job.slug === slug && entry.job.kind !== 'capture' && active(entry.job) && !entry.lost);

/** The body that started this job here, for "Export again"; null for a job found in the list. */
export const bodyOf = (id: string): ExportJobBody | null => entries.get(id)?.body ?? null;

/** Start an export. Rejects with the service's sentence (busy, queue full, too large, no browser, design gone). */
export const startExport = async (body: ExportJobBody): Promise<ExportJobView> => {
  const { job } = await client.call('POST /export-jobs', { body });
  track(job, body);
  notify(job.slug);
  return job;
};

/** Cancel: safe to press twice (the second press finds it cancelling and does nothing). Rejects only when the service can't be reached. */
export const cancelExport = async (id: string): Promise<void> => {
  const entry = entries.get(id);
  if (!entry || entry.cancelling || !active(entry.job)) return;
  entry.cancelling = true;
  notify(entry.job.slug);
  try {
    await client.call('DELETE /export-jobs/:jobId', { params: { jobId: id } });
    await poll(id);
  } catch (error) {
    entry.cancelling = false;
    notify(entry.job.slug);
    throw error;
  }
};

/** A viewer showed this job's result, or the user dismissed it. */
export const markSeen = (id: string): void => {
  const entry = entries.get(id);
  if (!entry || active(entry.job)) return;
  entry.seen = true;
};

/** Ask the service again now (the notice's "Check again" while it was silent). */
export const recheck = (id: string): void => {
  const entry = entries.get(id);
  if (!entry) return;
  entry.failures = 0;
  entry.silent = false;
  notify(entry.job.slug);
  void poll(id);
};

/** A viewer of `slug` is open: hear about its jobs. Also reads the service's list once, so a job started elsewhere shows. */
export const watchExports = (slug: string, listener: Listener): (() => void) => {
  let set = listeners.get(slug);
  if (!set) {
    set = new Set();
    listeners.set(slug, set);
  }
  set.add(listener);
  void client.call('GET /export-jobs').then(
    ({ jobs }) => {
      let changed = false;
      for (const job of jobs) {
        if (job.slug !== slug || entries.has(job.id)) continue;
        track(job, null);
        changed = true;
      }
      if (changed) notify(slug);
    },
    // The list is a convenience: the jobs this guest started are followed anyway.
    () => undefined,
  );
  return () => {
    set?.delete(listener);
  };
};
