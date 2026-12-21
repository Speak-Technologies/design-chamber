// What "Code changed" says and when it is asked (Phase 4 A6, library and canvas design §L): a hint on a design system
// that was made from a project's code, when `GET /systems/:id/code-changed` says the code moved since. It is a hint and
// nothing more: it never blocks, never re-syncs, and when the service can't answer it shows nothing. Pure: the ask
// is handed in, so a test can pin the "once per system per page load" rule and every sentence.

import type { CodeChangedResponse } from '../../shared/api.ts';
import type { SystemSummary } from '../../shared/types.ts';
import { folderName } from './format.ts';

export const CODE_CHANGED_LABEL = 'Code changed';
export const CODE_CHANGED_TITLE = 'The project’s code changed since this system was built. Open it to check.';
export const CHECK_AGAIN_LABEL = 'Check again';

/** Only a Ready system that was made from a project's code has recorded files to compare; one that can't be read has none to trust. */
export const codeChangedEligible = (summary: Pick<SystemSummary, 'status' | 'unreadable' | 'sources'>): boolean =>
  summary.status === 'ready' && summary.unreadable === null && summary.sources.code !== null;

/** The system page's one line. The project is named when the service names it, by its folder. */
export const codeChangedLine = (answer: Pick<CodeChangedResponse, 'project'>): string => {
  const project = answer.project === null ? '' : folderName(answer.project).trim();
  return `${project === '' ? 'The project’s code' : project} changed since this system was built.`;
};

/** A row's accessible name with the hint added at the end, so a screen reader hears what a sighted user sees. */
export const codeChangedAria = (label: string): string => `${label} ${CODE_CHANGED_LABEL}.`;

// ---------------------------------------------------------------- asking once

/** `undefined`: not asked yet. `null`: the service could not answer, so nothing is shown. */
export type CodeChangedCache = {
  peek: (id: string) => CodeChangedResponse | null | undefined;
  /** The answer for a system: from the cache once it has one, else one request (shared by every row asking at once). */
  ask: (id: string) => Promise<CodeChangedResponse | null>;
  /** Ask again now (the page's Check again, or after a re-sync). A failed ask keeps the answer already known and says `failed`; the newest answer wins. */
  recheck: (id: string) => Promise<{ answer: CodeChangedResponse | null; failed: boolean }>;
};

/** `onAnswer` hears every answer the cache keeps (not a failure), so a row that is still on screen can follow a Check again. */
export const createCodeChangedCache = (request: (id: string) => Promise<CodeChangedResponse>, onAnswer: (id: string, answer: CodeChangedResponse) => void = () => undefined): CodeChangedCache => {
  const answers = new Map<string, CodeChangedResponse | null>();
  const asking = new Map<string, Promise<{ answer: CodeChangedResponse | null; failed: boolean }>>();
  const newest = new Map<string, number>();

  const start = (id: string): Promise<{ answer: CodeChangedResponse | null; failed: boolean }> => {
    const ticket = (newest.get(id) ?? 0) + 1;
    newest.set(id, ticket);
    const settled = new Promise<CodeChangedResponse>((resolve) => resolve(request(id))).then(
      (answer) => ({ answer, failed: false as const }),
      () => ({ answer: null, failed: true as const }),
    );
    const done = settled.then((result) => {
      // An older answer that lands after a newer one is dropped; a failure never wipes an answer already known.
      if (newest.get(id) === ticket) {
        if (!result.failed) {
          answers.set(id, result.answer);
          onAnswer(id, result.answer);
        } else if (!answers.has(id)) answers.set(id, null);
      }
      return { answer: answers.get(id) ?? null, failed: result.failed };
    });
    asking.set(id, done);
    void done.then(() => {
      if (asking.get(id) === done) asking.delete(id);
    });
    return done;
  };

  return {
    peek: (id) => answers.get(id),
    ask: (id) => (answers.has(id) ? Promise.resolve(answers.get(id) ?? null) : (asking.get(id) ?? start(id)).then((result) => result.answer)),
    recheck: (id) => start(id),
  };
};

// ---------------------------------------------------------------- the rows and tiles that follow an answer

/** Something on a page that may have been drawn again since: only its `isConnected` is read. */
type Anchored = { isConnected: boolean };

export type WatcherSet<W extends Anchored & { id: string }> = {
  /** Follow a row or tile. A sweep is scheduled to run a moment later: a tile is built before it is put on the page, so it can't be judged on the spot. */
  add: (watcher: W) => void;
  /** Drop every watcher whose anchor has left the page. */
  prune: () => void;
  /** The watchers of one system that are still on the page (the rest are dropped on the way). */
  of: (id: string) => W[];
  size: () => number;
};

/** How long a new row or tile has to be put on the page before a sweep may drop it. */
export const WATCHER_SWEEP_MS = 250;

/**
 * The rows and tiles waiting for an answer. A library repaint draws its tiles again and the old ones are never told, so the
 * set sweeps them out itself: once after each burst of additions (`later` runs the sweep), and whenever an answer is applied.
 */
export const createWatcherSet = <W extends Anchored & { id: string }>(later: (sweep: () => void) => void = (sweep) => void setTimeout(sweep, WATCHER_SWEEP_MS)): WatcherSet<W> => {
  const all = new Set<W>();
  let queued = false;
  const prune = (): void => {
    for (const watcher of [...all]) if (!watcher.isConnected) all.delete(watcher);
  };
  return {
    add: (watcher) => {
      all.add(watcher);
      if (queued) return;
      queued = true;
      later(() => {
        queued = false;
        prune();
      });
    },
    prune,
    of: (id) => {
      prune();
      return [...all].filter((watcher) => watcher.id === id);
    },
    size: () => all.size,
  };
};
