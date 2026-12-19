// One handoff per design, from Start to its result (technical design AD-12): the bundle is the service's `handoff`
// export job, followed through `export/export-jobs.ts`; once it is done this window starts the coding chat with the
// prompt the user read (`startHandoffChat`, never the service). Module wide, so closing the sheet does not stop it:
// the viewer's notice shows the same run, and a run that ends with nobody looking says so in a host toast.
//
// The sheet and the notice listen per design; the words are `model/handoff-model.ts`.

import { startHandoffChat } from '../../guest/handoff-chat.ts';
import type { ExportJobBody } from '../../shared/api.ts';
import { client, guestHost, host } from '../guest.ts';
import { errorText } from '../components/dom.ts';
import { afterPoll, plainLine, runToast, type RunMode, type RunState } from '../model/handoff-model.ts';
import { cancelExport, markSeen, recheck, startExport, trackedJob, watchExports } from '../export/export-jobs.ts';

type Entry = { run: RunState; title: string; stopWatch: (() => void) | null };

const runs = new Map<string, Entry>();
const listeners = new Map<string, Set<() => void>>();

const notify = (slug: string): void => {
  for (const listener of [...(listeners.get(slug) ?? [])]) listener();
};

const watched = (slug: string): boolean => (listeners.get(slug)?.size ?? 0) > 0;

/** The run of this design, or null when there is none (or it was dismissed). */
export const runOf = (slug: string): RunState | null => runs.get(slug)?.run ?? null;

/** Hear about this design's run (the sheet and the viewer's notice). */
export const onRun = (slug: string, listener: () => void): (() => void) => {
  let set = listeners.get(slug);
  if (!set) {
    set = new Set();
    listeners.set(slug, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
  };
};

/** The run has ended: stop following the job; with nobody looking, a toast says how it ended and the run goes. */
const settle = (slug: string): void => {
  const entry = runs.get(slug);
  if (!entry) return;
  entry.stopWatch?.();
  entry.stopWatch = null;
  if (watched(slug)) return;
  const said = runToast(entry.run, entry.title);
  runs.delete(slug);
  if (said) void host.toast(said.copy ? { kind: said.kind, message: said.message, copy: { text: said.copy }, dismiss: true } : { kind: said.kind, message: said.message, dismiss: said.kind === 'error' });
};

const startChat = async (slug: string): Promise<void> => {
  const entry = runs.get(slug);
  if (!entry || entry.run.phase !== 'starting' || entry.run.jobId === null || entry.run.projectDirectory === null) return;
  const run = entry.run;
  notify(slug);
  try {
    const result = await startHandoffChat(
      { host: guestHost.client, client },
      { slug, jobId: run.jobId ?? '', title: entry.title, prompt: run.prompt, projectDirectory: run.projectDirectory ?? '' },
    );
    // Anything but `sent` is a chat that exists but is empty: never "Started" (QA note on WP-I).
    entry.run = { ...entry.run, phase: result.sent === 'sent' ? 'started' : 'not-sent', sessionId: result.sessionId, recorded: result.view !== null };
  } catch (error) {
    entry.run = { ...entry.run, phase: 'start-failed', error: plainLine(errorText(error), 400) };
  }
  if (runs.get(slug) !== entry) return;
  settle(slug);
  notify(slug);
};

/** A poll of the job moved it on. */
const step = (slug: string): void => {
  const entry = runs.get(slug);
  if (!entry || entry.run.phase !== 'preparing' || entry.run.jobId === null) return;
  const tracked = trackedJob(entry.run.jobId);
  if (!tracked) return;
  const next = afterPoll(entry.run, tracked);
  // The job's own "Saved" toast is not for a handoff: this run says how it went.
  if (next.phase !== 'preparing') markSeen(tracked.job.id);
  entry.run = next;
  if (next.phase === 'starting') void startChat(slug);
  else if (next.phase !== 'preparing') settle(slug);
  notify(slug);
};

export type BeginInput = {
  slug: string;
  title: string;
  mode: RunMode;
  /** Chat: the chosen project (also the token map's, B16-2). ZIP: the chosen one or null. */
  projectDirectory: string | null;
  projectName: string | null;
  prompt: string;
  onlyChanged: boolean;
  hadPrevious: boolean;
};

/** Start making the bundle. Rejects with the service's sentence (already running, nothing to hand off, design gone). */
export const beginHandoff = async (input: BeginInput): Promise<void> => {
  const body: ExportJobBody = { kind: 'handoff', slug: input.slug, options: { projectDirectory: input.projectDirectory, onlyChanged: input.onlyChanged, zip: input.mode === 'zip' } };
  const job = await startExport(body);
  runs.get(input.slug)?.stopWatch?.();
  const entry: Entry = {
    title: input.title,
    stopWatch: null,
    run: {
      mode: input.mode,
      phase: 'preparing',
      jobId: job.id,
      tracked: null,
      projectDirectory: input.projectDirectory,
      projectName: input.projectName,
      prompt: input.prompt.trim(),
      sessionId: null,
      recorded: false,
      error: null,
      path: null,
      notes: [],
      hadPrevious: input.hadPrevious,
    },
  };
  runs.set(input.slug, entry);
  // While this listens, the job tracker treats the design as looked at and leaves the ending to `settle`.
  entry.stopWatch = watchExports(input.slug, () => step(input.slug));
  step(input.slug);
  notify(input.slug);
};

/** Start the chat again on the same bundle (after "Couldn't start the chat"). */
export const retryStart = (slug: string): void => {
  const entry = runs.get(slug);
  if (!entry || entry.run.phase !== 'start-failed') return;
  entry.run = { ...entry.run, phase: 'starting', error: null };
  void startChat(slug);
};

/** Stop making the bundle; the job's next poll says it was cancelled. Rejects only when the service can't be reached. */
export const cancelHandoff = async (slug: string): Promise<void> => {
  const id = runs.get(slug)?.run.jobId;
  if (!id) return;
  const pending = cancelExport(id);
  notify(slug);
  await pending;
};

/** "Check again" while the service was silent. */
export const recheckHandoff = (slug: string): void => {
  const id = runs.get(slug)?.run.jobId;
  if (id) recheck(id);
};

/** Forget an ended run (Done, Dismiss, Hand off again). A run still going is kept. */
export const dismissRun = (slug: string): void => {
  const entry = runs.get(slug);
  if (!entry) return;
  if (entry.run.phase === 'preparing' || entry.run.phase === 'starting') return;
  entry.stopWatch?.();
  runs.delete(slug);
  notify(slug);
};
