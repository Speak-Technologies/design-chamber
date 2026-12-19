// The export notice in a design's viewer (requirement spec §14, Shared rules "Progress and cancel"): progress with
// Cancel while a job runs or waits, then the result with Show in folder (partial failures listed, notes such as the
// wall's scale), or the plain sentence of a failure with the way on. It lives in the view's notices region, so it is
// read out politely; the running count is read at the start, each quarter and the end, never at every step.
// It reattaches on open: a job still running, or one that finished while the viewer was closed, shows again.

import { mountProgress, type ProgressHandle } from '@openchamber/sdk/ui';

import { reveal, toast } from '../components/actions.ts';
import { errorText, h } from '../components/dom.ts';
import { bannerWithActions, btn, type BtnHandle } from '../components/kit.ts';
import type { NoticesHandle } from '../components/notices.ts';
import { noticeOf, progressAnnouncement, type ExportNotice, type NoticeAction, type TrackedState } from '../model/export-sheet-model.ts';
import { bodyOf, cancelExport, currentJob, markSeen, recheck, startExport, trackedJob, watchExports } from './export-jobs.ts';

/** How long a clean "Export saved" stays (it holds while the pointer or focus is on it). */
const SAVED_NOTICE_MS = 15_000;
const CANCELLED_NOTICE_MS = 6_000;

export type ExportNoticesOptions = {
  slug: string;
  notices: NoticesHandle;
  /** "Run check" after nothing could be rendered: opens the Checks badge. */
  onRunCheck: () => void;
  /** Where focus goes when the notice that had it goes away. */
  focusWall: () => void;
};

export type ExportNoticesHandle = { dispose: () => void };

export const mountExportNotices = (options: ExportNoticesOptions): ExportNoticesHandle => {
  let shownId: string | null = null;
  let node: HTMLElement | null = null;
  let shapeKey = '';
  let progress: ProgressHandle | null = null;
  let spoken: number | null = null;
  let live: HTMLElement | null = null;
  let cancelButton: BtnHandle | null = null;

  const clear = (): void => {
    const hadFocus = node?.contains(document.activeElement) ?? false;
    progress?.dispose();
    progress = null;
    options.notices.setTransient('export-job', null);
    node = null;
    shapeKey = '';
    spoken = null;
    cancelButton = null;
    if (hadFocus) options.focusWall();
  };

  const dismiss = (): void => {
    if (shownId) markSeen(shownId);
    shownId = null;
    clear();
  };

  const again = async (id: string): Promise<void> => {
    const body = bodyOf(id);
    if (!body) return;
    try {
      const job = await startExport(body);
      // The job this notice was about is done with; the paint the start caused may already show the new one.
      markSeen(id);
      shownId = job.id;
      paint();
    } catch (error) {
      toast('error', `Couldn’t export. ${errorText(error)}`);
    }
  };

  const actionButton = (action: NoticeAction, tracked: TrackedState, notice: ExportNotice): HTMLElement | null => {
    const id = tracked.job.id;
    switch (action) {
      case 'cancel': {
        const button = btn({
          label: tracked.cancelling ? 'Cancelling…' : 'Cancel export',
          variant: 'outline',
          size: 'xs',
          loading: tracked.cancelling,
          onClick: () =>
            void cancelExport(id).catch((error: unknown) => {
              toast('error', `Couldn’t cancel the export. ${errorText(error)}`);
            }),
        });
        cancelButton = button;
        return button.el;
      }
      case 'show':
        return notice.path ? btn({ label: 'Show in folder', variant: 'default', size: 'xs', icon: 'folder', onClick: () => void reveal(notice.path ?? '') }).el : null;
      case 'run-check':
        return btn({
          label: 'Run check',
          variant: 'default',
          size: 'xs',
          onClick: () => {
            dismiss();
            options.onRunCheck();
          },
        }).el;
      case 'again':
        return bodyOf(id) ? btn({ label: 'Export again', variant: 'outline', size: 'xs', onClick: () => void again(id) }).el : null;
      case 'recheck':
        return btn({ label: 'Check again', variant: 'outline', size: 'xs', onClick: () => recheck(id) }).el;
      case 'dismiss':
        return btn({ label: 'Dismiss', variant: 'ghost', size: 'xs', onClick: () => dismiss() }).el;
    }
  };

  const build = (tracked: TrackedState, notice: ExportNotice): HTMLElement => {
    const body: HTMLElement[] = [];
    if (notice.path) body.push(h('code', { class: 'dc-path dc-export-path', title: notice.path }, notice.path));
    if (notice.progress !== null) {
      const bar = h('div', { class: 'dc-export-progress' });
      progress = mountProgress(bar, { value: Math.round(notice.progress * 100), label: notice.step ?? notice.title });
      body.push(bar);
    }
    if (notice.lines.length > 0) body.push(h('ul', { class: 'dc-export-lines' }, ...notice.lines.map((line) => h('li', null, line))));
    if (notice.details.length > 0) {
      body.push(h('details', { class: 'dc-export-details' }, h('summary', null, notice.details.length === 1 ? 'Which one' : `Which ones (${notice.details.length})`), h('ul', null, ...notice.details.map((line) => h('li', null, line)))));
    }
    const actions = notice.actions.map((action) => actionButton(action, tracked, notice)).filter((el): el is HTMLElement => el !== null);
    const wrap = h('div', { class: 'dc-banner dc-export-notice', 'data-actions': 'stack', 'data-state': tracked.job.state });
    wrap.append(...bannerWithActions(notice.tone, notice.title, body, actions));
    // While it runs, the count changes every step: the title is kept out of the live region and a quiet line says it now and then.
    if (notice.progress !== null) {
      wrap.querySelector('.oc-sdk-banner-title')?.setAttribute('aria-live', 'off');
      live = h('span', { class: 'dc-sr-only' });
      wrap.append(live);
    } else live = null;
    return wrap;
  };

  const paint = (): void => {
    let tracked: TrackedState | null = currentJob(options.slug);
    // The job this view is showing stays until it is dismissed or fades, even once it counts as seen.
    if (shownId !== null && (tracked === null || tracked.job.id !== shownId)) {
      const shown = trackedJob(shownId);
      const faded = node !== null && !node.isConnected;
      const running = tracked !== null && !tracked.lost && (tracked.job.state === 'queued' || tracked.job.state === 'running');
      if (shown && !faded && !running) tracked = shown;
      else if (faded) shownId = null;
    }
    if (tracked === null) {
      if (node) clear();
      shownId = null;
      return;
    }
    shownId = tracked.job.id;
    const notice = noticeOf(tracked);
    const key = JSON.stringify([tracked.job.id, tracked.job.state, tracked.lost, tracked.silent, notice.progress === null, notice.tone, notice.path, notice.lines, notice.details, notice.actions, notice.progress === null ? notice.title : '']);
    if (key !== shapeKey || node === null || !node.isConnected) {
      const hadFocus = node?.contains(document.activeElement) ?? false;
      progress?.dispose();
      progress = null;
      shapeKey = key;
      node = build(tracked, notice);
      const ttl = notice.fades ? (tracked.job.state === 'cancelled' ? CANCELLED_NOTICE_MS : SAVED_NOTICE_MS) : undefined;
      options.notices.setTransient('export-job', node, ttl);
      if (tracked.lost || (notice.progress === null && tracked.job.state !== 'queued' && tracked.job.state !== 'running')) markSeen(tracked.job.id);
      if (hadFocus) {
        const next = node.querySelector<HTMLElement>('button:not([disabled])');
        if (next) next.focus({ preventScroll: true });
        else options.focusWall();
      }
    } else {
      // Same shape: the title and the bar move on in place, and Cancel keeps its focus.
      const title = node.querySelector('.oc-sdk-banner-title');
      if (title && title.textContent !== notice.title) title.textContent = notice.title;
      cancelButton?.set({ label: tracked.cancelling ? 'Cancelling…' : 'Cancel export', loading: tracked.cancelling });
    }
    if (notice.progress !== null) {
      progress?.update({ value: Math.round(notice.progress * 100), label: notice.step ?? notice.title });
      if (live && progressAnnouncement(spoken, notice.progress)) {
        live.textContent = notice.step === null ? notice.title : `${notice.title} ${notice.step}`;
        spoken = notice.progress;
      }
    }
  };

  const stop = watchExports(options.slug, paint);
  paint();
  return {
    dispose: () => {
      stop();
      progress?.dispose();
      progress = null;
      options.notices.setTransient('export-job', null);
    },
  };
};
