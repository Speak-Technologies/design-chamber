// The Review updates sheet of a design system (Phase 4 WP-S-C, library and canvas design §L A5): when a system
// changes, list the designs still on an older revision, say in plain words what each would change, let the user tick
// which to update, run it with real progress, name every skipped design with its reason, and offer one Undo for the
// whole run. Nothing is written until the user presses Update; the service versions each design first and keeps its
// own values. Every title and reason comes from files an agent wrote or from the service, so all of it is set with
// `textContent`, never as markup.

import { mountCheckbox, mountProgress, type CheckboxHandle, type ProgressHandle } from '@openchamber/sdk/ui';

import type { ReviewUpdateResult, ReviewUpdatesView } from '../../shared/api.ts';
import { toServiceError } from '../../guest/service-client.ts';
import { createScope, h } from '../components/dom.ts';
import { banner, btn, loadingRow, openSheet, type BtnHandle } from '../components/kit.ts';
import { client } from '../guest.ts';
import {
  EMPTY_HINT,
  EMPTY_SENTENCE,
  KEPT_LINE,
  STOPPED_HINT,
  UNDO_LASTS,
  allToggleLabel,
  applyBodies,
  changeSentence,
  defaultTicks,
  fromLine,
  loadingLabel,
  moreSentence,
  outcomeOf,
  pickedSlugs,
  progressLabel,
  runningSentence,
  resultSentence,
  rowLabel,
  selectionLine,
  setAll,
  setTick,
  sheetSubtitle,
  sheetTitle,
  stoppedSentence,
  tickState,
  titleOf,
  undoSentence,
  type Outcome,
} from '../model/review-updates-model.ts';
import { ROOT_CHANGED_SENTENCE } from '../model/resync-model.ts';

/** What stays after a run: the page offers Undo for it when the sheet is gone. */
export type ReviewBatch = { batchIds: string[]; outcome: Outcome; sentence: string; titles: ReadonlyMap<string, string> };

export type ReviewUpdatesOptions = {
  id: string;
  systemName: string;
  compact: boolean;
  /** Designs were updated or put back: the page asks again how many are out of date. */
  onChanged: () => void;
  /** The sheet closed with an update the user can still undo (closed by hand, or while it was running). */
  onClosedWithBatch: (batch: ReviewBatch) => void;
};

/** Undo every request of a run, one after the other. Designs put back before a failure stay put back. */
export const undoReviewBatches = async (id: string, batchIds: readonly string[]): Promise<{ results: ReviewUpdateResult[]; failure: string | null }> => {
  const results: ReviewUpdateResult[] = [];
  for (const batchId of batchIds) {
    try {
      const answer = await client.call('POST /systems/:id/review-updates/undo', { params: { id }, body: { batchId } });
      results.push(...answer.results);
    } catch (error) {
      return { results, failure: toServiceError(error).message };
    }
  }
  return { results, failure: null };
};

type Phase = 'loading' | 'error' | 'root-changed' | 'empty' | 'review' | 'running' | 'done';

export const openReviewUpdatesSheet = (hostEl: HTMLElement, options: ReviewUpdatesOptions): { close: () => void } => {
  const scope = createScope();
  let closed = false;
  const sheet = openSheet(hostEl, {
    title: sheetTitle(options.systemName),
    subtitle: sheetSubtitle(options.systemName),
    variant: 'dialog',
    onClose: () => {
      closed = true;
      scope.dispose();
      // Closing while it runs lets the request in flight finish; `run` then hands the batch over from there.
      if (phase !== 'running' && !undone) handOver();
    },
  });
  sheet.el.classList.add('dc-review');
  sheet.el.dataset.compact = options.compact ? 'true' : 'false';

  let phase: Phase = 'loading';
  let view: ReviewUpdatesView | null = null;
  let ticks: ReadonlySet<string> = new Set();
  let message = '';
  let applyProblem = '';
  /** A run in progress, or the last one. */
  let doneCount = 0;
  let total = 0;
  let results: ReviewUpdateResult[] = [];
  let batchIds: string[] = [];
  let stopped: string | null = null;
  let notTried: string[] = [];
  let undoing = false;
  let undone = false;
  let undoOutcome: Outcome | null = null;
  let undoFailure: string | null = null;
  let changed = false;
  let handed = false;
  let paintScope = createScope();
  scope.add(() => paintScope.dispose());
  let bar: ProgressHandle | null = null;

  const titles = (): Map<string, string> => new Map((view?.rows ?? []).map((row) => [row.slug, rowLabel(row)]));
  const titleFor = (slug: string): string => titleOf(view?.rows ?? [], slug);

  function handOver(): void {
    if (handed) return;
    const outcome = outcomeOf(results);
    if (outcome.updated.length === 0 || batchIds.length === 0) return;
    handed = true;
    options.onClosedWithBatch({ batchIds: [...batchIds], outcome, sentence: stopped ?? resultSentence(outcome), titles: titles() });
  }

  // ------------------------------------------------------------ the plan
  let ticket = 0;
  const load = async (): Promise<void> => {
    ticket += 1;
    const mine = ticket;
    phase = 'loading';
    paint();
    try {
      const next = await client.call('GET /systems/:id/review-updates', { params: { id: options.id } });
      if (closed || mine !== ticket) return;
      view = next;
      ticks = defaultTicks(next);
      phase = next.rows.length === 0 ? 'empty' : 'review';
      paint();
    } catch (error) {
      if (closed || mine !== ticket) return;
      message = toServiceError(error).message;
      phase = message === ROOT_CHANGED_SENTENCE ? 'root-changed' : 'error';
      paint();
    }
  };

  // ------------------------------------------------------------ the run
  let running = false;
  const run = async (): Promise<void> => {
    if (running || view === null) return;
    const current = view;
    const picked = pickedSlugs(ticks, current.rows);
    if (picked.length === 0) return;
    running = true;
    applyProblem = '';
    results = [];
    batchIds = [];
    stopped = null;
    notTried = [];
    undone = false;
    undoOutcome = null;
    undoFailure = null;
    handed = false;
    doneCount = 0;
    total = picked.length;
    phase = 'running';
    paint();
    const bodies = applyBodies(current.revision, picked);
    let failureText: string | null = null;
    let attempted = 0;
    for (const body of bodies) {
      if (closed) break;
      attempted += body.slugs.length;
      try {
        const answer = await client.call('POST /systems/:id/review-updates', { params: { id: options.id }, body });
        results.push(...answer.results);
        batchIds.push(answer.batchId);
        doneCount += body.slugs.length;
        changed = true;
        paintProgress();
      } catch (error) {
        failureText = toServiceError(error).message;
        attempted -= body.slugs.length;
        break;
      }
    }
    running = false;
    notTried = picked.slice(attempted);
    if (failureText !== null && results.length === 0) {
      // Nothing was written: back to the review with the ticks kept and the sentence next to the button.
      if (closed) return;
      if (failureText === ROOT_CHANGED_SENTENCE) {
        message = failureText;
        phase = 'root-changed';
      } else {
        applyProblem = failureText;
        phase = 'review';
      }
      paint();
      return;
    }
    const updatedCount = outcomeOf(results).updated.length;
    if (failureText !== null) stopped = stoppedSentence(updatedCount, total, failureText);
    else if (notTried.length > 0) stopped = `${resultSentence(outcomeOf(results))} Closed after ${doneCount} of ${total}. Open Review updates again to update the rest.`;
    if (closed) {
      options.onChanged();
      handOver();
      return;
    }
    phase = 'done';
    options.onChanged();
    paint();
  };

  const undo = async (): Promise<void> => {
    if (undoing || batchIds.length === 0) return;
    undoing = true;
    undoFailure = null;
    paint();
    const answer = await undoReviewBatches(options.id, batchIds);
    undoing = false;
    // Some designs may be back even when a later request failed: say what happened to the ones that were asked.
    if (answer.results.length > 0) {
      const outcome = outcomeOf(answer.results);
      undoOutcome = outcome;
      if (outcome.updated.length > 0) changed = true;
    }
    undoFailure = answer.failure;
    undone = answer.failure === null;
    options.onChanged();
    if (closed) return;
    paint();
  };

  // ------------------------------------------------------------ painting
  const close = (label: string, variant: 'outline' | 'default' = 'outline'): BtnHandle =>
    btn({ label, variant, ...(variant === 'default' ? { emphasis: 'primary' as const } : {}), onClick: () => sheet.close() });

  function paintProgress(): void {
    if (phase !== 'running' || bar === null) return;
    bar.update({ value: total === 0 ? 0 : Math.round((doneCount / total) * 100), label: progressLabel(doneCount, total) });
  }

  const nameList = (rows: Array<{ title: string; reason?: string }>, group: string): HTMLElement => {
    const list = h('ul', { class: 'dc-review-list', 'data-group': group });
    for (const row of rows) {
      const name = h('p', { class: 'dc-review-name' });
      name.textContent = row.title;
      const item = h('li', { class: 'dc-review-row', 'data-static': 'true' }, name);
      if (row.reason !== undefined) {
        const why = h('p', { class: 'dc-review-why' });
        why.textContent = row.reason;
        item.append(why);
      }
      list.append(item);
    }
    return list;
  };

  const section = (title: string, count: number, group: string, rows: Array<{ title: string; reason?: string }>): HTMLElement => {
    const headId = `dc-review-${group}`;
    return h(
      'section',
      { class: 'dc-review-group', 'data-group': group, 'aria-labelledby': headId },
      h('h3', { class: 'dc-review-title', id: headId }, title, h('span', { class: 'dc-review-count dc-muted' }, String(count))),
      nameList(rows, group),
    );
  };

  function paint(): void {
    paintScope.dispose();
    paintScope = createScope();
    bar = null;
    sheet.body.removeAttribute('inert');
    sheet.body.replaceChildren();
    sheet.foot.replaceChildren();
    const system = options.systemName;

    if (phase === 'loading') {
      sheet.body.append(loadingRow(loadingLabel(system)));
      sheet.foot.append(close('Cancel').el);
      return;
    }
    if (phase === 'root-changed') {
      sheet.body.append(h('p', { class: 'dc-form-error', role: 'alert' }, message));
      sheet.foot.append(close('Close').el);
      return;
    }
    if (phase === 'error') {
      sheet.body.append(h('div', { class: 'dc-review-stack' }, h('p', { class: 'dc-form-error', role: 'alert' }, `Couldn’t check the designs. ${message}`), h('p', { class: 'dc-muted' }, 'Nothing was changed.')));
      const again = btn({ label: 'Try again', variant: 'default', emphasis: 'primary', onClick: () => void load() });
      sheet.foot.append(close('Not now').el, again.el);
      queueMicrotask(() => again.el.focus());
      return;
    }
    if (phase === 'empty') {
      sheet.body.append(h('div', { class: 'dc-review-stack dc-review-empty' }, h('p', { class: 'dc-review-sentence', role: 'status' }, EMPTY_SENTENCE), h('p', { class: 'dc-muted' }, EMPTY_HINT)));
      sheet.foot.append(close('Close').el);
      return;
    }
    if (view === null) return;
    if (phase === 'running') return paintRunning();
    if (phase === 'done') return paintDone();
    paintReview(view);
  }

  function paintRunning(): void {
    const status = h('p', { class: 'dc-review-sentence', role: 'status' }, runningSentence(total));
    const holder = h('div', { class: 'dc-review-progress' });
    bar = mountProgress(holder, { value: 0, label: progressLabel(doneCount, total) });
    paintScope.add(() => bar?.dispose());
    sheet.body.append(h('div', { class: 'dc-review-stack' }, status, holder, h('p', { class: 'dc-muted' }, 'Closing this stops after the designs being updated now. Undo stays available.')));
    sheet.foot.append(btn({ label: 'Updating…', variant: 'default', emphasis: 'primary', loading: true, onClick: () => undefined }).el);
    paintProgress();
  }

  function paintDone(): void {
    const outcome = outcomeOf(results);
    const body = h('div', { class: 'dc-review-stack' });
    if (undoOutcome !== null || undoFailure !== null) {
      const back = undoOutcome ?? { updated: [], skipped: [] };
      body.append(h('p', { class: 'dc-review-sentence', role: 'status' }, undoFailure === null ? undoSentence(back) : `${undoSentence(back)} ${undoFailure}`));
      if (back.skipped.length > 0) body.append(section('Couldn’t be put back', back.skipped.length, 'undo-skipped', back.skipped.map((one) => ({ title: titleFor(one.slug), reason: one.reason }))));
      if (back.updated.length > 0) body.append(section('Put back', back.updated.length, 'undone', back.updated.map((slug) => ({ title: titleFor(slug) }))));
    } else {
      // A run that stopped says how far it got in one line (it already counts the updated); a finished one says the result.
      if (stopped !== null) body.append(h('p', { class: 'dc-form-error', role: 'alert' }, stopped));
      else body.append(h('p', { class: 'dc-review-sentence', role: 'status' }, resultSentence(outcome)));
      if (outcome.skipped.length > 0) body.append(section('Skipped', outcome.skipped.length, 'skipped', outcome.skipped.map((one) => ({ title: titleFor(one.slug), reason: one.reason }))));
      if (notTried.length > 0) body.append(section('Not updated', notTried.length, 'not-tried', notTried.map((slug) => ({ title: titleFor(slug) }))), h('p', { class: 'dc-muted dc-review-note' }, STOPPED_HINT));
      if (outcome.updated.length > 0) body.append(section('Updated', outcome.updated.length, 'updated', outcome.updated.map((slug) => ({ title: titleFor(slug) }))));
      if (outcome.updated.length > 0) body.append(h('p', { class: 'dc-muted dc-review-note' }, UNDO_LASTS));
    }
    sheet.body.append(body);
    const canUndo = batchIds.length > 0 && outcome.updated.length > 0 && !undone;
    const doneButton = close('Done', 'default');
    if (canUndo) sheet.foot.append(btn({ label: 'Undo', variant: 'outline', loading: undoing, onClick: () => void undo() }).el);
    sheet.foot.append(doneButton.el);
    if (undoing) sheet.body.setAttribute('inert', '');
    queueMicrotask(() => (undoing ? undefined : doneButton.el.focus()));
  }

  function paintReview(current: ReviewUpdatesView): void {
    const boxes = new Map<string, CheckboxHandle>();
    const rows = current.rows;
    const all = btn({ label: allToggleLabel(tickState(ticks, rows)), variant: 'ghost', size: 'xs', onClick: () => {
      ticks = setAll(rows, tickState(ticks, rows) !== 'all');
      sync();
    } });
    const selection = h('p', { class: 'dc-review-sel', 'aria-live': 'polite' });
    const apply = btn({ label: 'Update designs', variant: 'default', emphasis: 'primary', onClick: () => void run() });

    const sync = (): void => {
      for (const [slug, box] of boxes) box.update({ checked: ticks.has(slug) });
      all.set({ label: allToggleLabel(tickState(ticks, rows)) });
      const line = selectionLine(pickedSlugs(ticks, rows).length, rows.length);
      selection.textContent = line.text;
      selection.dataset.empty = String(!line.canApply);
      apply.set({ label: line.button, disabled: !line.canApply });
    };

    const list = h('ul', { class: 'dc-review-list', 'data-group': 'review' });
    for (const row of rows) {
      const holder = h('div', { class: 'dc-review-check' });
      const description = [changeSentence(row), fromLine(row, current.revision)].filter((part): part is string => part !== null).join(' ');
      const box: CheckboxHandle = mountCheckbox(holder, {
        label: rowLabel(row),
        description,
        checked: ticks.has(row.slug),
        onChange: (on) => {
          ticks = setTick(ticks, row.slug, on);
          sync();
        },
      });
      paintScope.add(() => box.dispose());
      boxes.set(row.slug, box);
      list.append(h('li', { class: 'dc-review-row', 'data-slug': row.slug }, holder));
    }

    const headId = 'dc-review-designs';
    const head = h('div', { class: 'dc-review-grouphead' }, h('h3', { class: 'dc-review-title', id: headId }, 'Designs', h('span', { class: 'dc-review-count dc-muted' }, String(rows.length))), all.el);
    if (applyProblem !== '') {
      const again = btn({ label: 'Check the designs again', variant: 'outline', size: 'sm', onClick: () => void load() });
      sheet.body.append(banner({ tone: 'error', title: 'Nothing was changed', body: applyProblem }), h('div', { class: 'dc-review-again' }, again.el));
    }
    sheet.body.append(h('p', { class: 'dc-muted dc-review-kept' }, KEPT_LINE), h('section', { class: 'dc-review-group', 'aria-labelledby': headId }, head, list));
    if (current.more > 0) sheet.body.append(h('p', { class: 'dc-muted dc-review-note' }, moreSentence(current.more)));
    sheet.foot.append(selection, close('Not now').el, apply.el);
    sync();
  }

  void load();
  return { close: sheet.close };
};
