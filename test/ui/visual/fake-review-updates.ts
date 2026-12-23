// Visual harness only: an in-memory Review updates book (Phase 4 WP-S-C) behind the three
// `/systems/:id/review-updates` routes, so the sheet can be screenshot-tested: a plan per system, designs that are skipped
// ("changed while you were reviewing"), a batch record for Undo, an Undo that refuses one design, a slow request (to see
// progress), a failure after the first request, and a root change. The real rules (version first, skip if changed,
// guarded undo) are the service's (test/service/systems/review-updates.test.ts); this answers the same shapes.

import type { ReviewUpdateResult, ReviewUpdatesBody, ReviewUpdatesResponse, ReviewUpdatesUndoBody, ReviewUpdatesUndoResponse, ReviewUpdatesView } from '../../../src/shared/api.ts';
import { ServiceError } from './service-error.ts';

type Row = ReviewUpdatesView['rows'][number] & { changes?: number; kept?: number };
type Plan = { revision: number; rows: Row[]; more: number };

const sampleRows = (): Row[] => [
  { slug: 'pricing', title: 'Pricing page', revision: 7, changes: 12, kept: 2 },
  { slug: 'checkout-flow', title: 'Checkout flow', revision: 6, changes: 14, kept: 0 },
  { slug: 'onboarding-flow', title: 'Onboarding flow', revision: 8, changes: 3, kept: 1 },
  { slug: 'dashboard', title: 'Dashboard with a very long working title that has to wrap on a narrow rail', revision: 5, changes: 1, kept: 0 },
  { slug: 'settings', title: 'Settings', revision: 8, changes: 0, kept: 3 },
];

export type FakeReviewUpdates = {
  handlers: {
    'GET /systems/:id/review-updates': (req: { params: Record<string, string> }) => Promise<ReviewUpdatesView> | ReviewUpdatesView;
    'POST /systems/:id/review-updates': (req: { params: Record<string, string>; body: ReviewUpdatesBody }) => Promise<ReviewUpdatesResponse>;
    'POST /systems/:id/review-updates/undo': (req: { params: Record<string, string>; body: ReviewUpdatesUndoBody }) => Promise<ReviewUpdatesUndoResponse>;
  };
  hooks: {
    /** The designs on an older revision of this system from now on (`null` goes back to the sample for Tidepool, none for the rest). */
    setPlan: (id: string, plan: { revision?: number; rows: Row[]; more?: number } | null) => void;
    /** `count` sample designs (a long plan, to see progress and the scroll). */
    longPlan: (id: string, count: number) => void;
    /** These designs answer "skipped" with this sentence the next time they are updated. */
    skipOnUpdate: (slugs: string[], reason: string) => void;
    /** Undo refuses these designs with this sentence. */
    refuseOnUndo: (slugs: string[], reason: string) => void;
    /** Every request answers after this many ms (so a scenario can look at the progress bar). */
    slow: (ms: number) => void;
    /** The apply request after this many answers fails with this sentence (0: the first one). `null` goes back to working. */
    failApplyAfter: (answers: number | null, message?: string) => void;
    /** Every route of the book answers this sentence until `null`. */
    failAll: (message: string | null) => void;
    /** The requests that reached the service, for a scenario's checks. */
    log: () => { gets: number; applies: ReviewUpdatesBody[]; undos: ReviewUpdatesUndoBody[] };
  };
};

export const createFakeReviewUpdates = (): FakeReviewUpdates => {
  const plans = new Map<string, Plan | null>();
  const batches = new Map<string, { id: string; slugs: string[] }>();
  const skips = new Map<string, string>();
  const refusals = new Map<string, string>();
  const log: ReturnType<FakeReviewUpdates['hooks']['log']> = { gets: 0, applies: [], undos: [] };
  let slowMs = 0;
  let failAfter: { answers: number; message: string } | null = null;
  let answered = 0;
  let failing: string | null = null;
  let batchN = 0;

  const planOf = (id: string): Plan => {
    if (!plans.has(id)) plans.set(id, id === 'tidepool' ? { revision: 9, rows: sampleRows(), more: 0 } : { revision: 1, rows: [], more: 0 });
    return plans.get(id) ?? { revision: 1, rows: [], more: 0 };
  };
  const wait = async (): Promise<void> => {
    if (failing !== null) throw new ServiceError('internal', failing);
    if (slowMs > 0) await new Promise((resolve) => setTimeout(resolve, slowMs));
  };

  return {
    handlers: {
      'GET /systems/:id/review-updates': async ({ params }) => {
        log.gets += 1;
        await wait();
        const plan = planOf(params.id ?? '');
        return { revision: plan.revision, rows: plan.rows.map((row) => ({ ...row })), more: plan.more };
      },
      'POST /systems/:id/review-updates': async ({ params, body }) => {
        const id = params.id ?? '';
        log.applies.push({ revision: body.revision, slugs: [...body.slugs] });
        await wait();
        if (failAfter !== null && answered >= failAfter.answers) throw new ServiceError('internal', failAfter.message);
        const plan = planOf(id);
        if (body.revision !== plan.revision) throw new ServiceError('stale', `${id} changed while you were reviewing. Open Review updates again.`);
        answered += 1;
        const results: ReviewUpdateResult[] = body.slugs.map((slug) => {
          const skip = skips.get(slug);
          return skip === undefined ? { slug, state: 'updated' } : { slug, state: 'skipped', reason: skip };
        });
        const updated = results.filter((result) => result.state === 'updated').map((result) => result.slug);
        plan.rows = plan.rows.filter((row) => !updated.includes(row.slug));
        batchN += 1;
        const batchId = `batch-${batchN}`;
        batches.set(batchId, { id, slugs: updated });
        return { batchId, results };
      },
      'POST /systems/:id/review-updates/undo': async ({ params, body }) => {
        log.undos.push({ batchId: body.batchId });
        await wait();
        const batch = batches.get(body.batchId);
        if (batch === undefined || batch.id !== (params.id ?? '')) throw new ServiceError('not-found', 'That update can no longer be undone. Undo lasts 30 minutes or until Design Chamber restarts.');
        const plan = planOf(batch.id);
        const results: ReviewUpdateResult[] = batch.slugs.map((slug) => {
          const refusal = refusals.get(slug);
          if (refusal !== undefined) return { slug, state: 'skipped', reason: refusal };
          plan.rows.push({ slug, title: sampleRows().find((row) => row.slug === slug)?.title ?? slug, revision: plan.revision - 2, changes: 4, kept: 0 });
          return { slug, state: 'updated' };
        });
        batches.delete(body.batchId);
        return { results };
      },
    },
    hooks: {
      setPlan: (id, plan) => {
        plans.set(id, plan === null ? null : { revision: plan.revision ?? 9, rows: plan.rows, more: plan.more ?? 0 });
        if (plan === null) plans.delete(id);
      },
      longPlan: (id, count) => {
        plans.set(id, {
          revision: 9,
          rows: Array.from({ length: count }, (_, at) => ({ slug: `design-${at + 1}`, title: `Design ${at + 1}`, revision: 5 + (at % 4), changes: 2 + (at % 9), kept: at % 3 })),
          more: 0,
        });
      },
      skipOnUpdate: (slugs, reason) => {
        skips.clear();
        for (const slug of slugs) skips.set(slug, reason);
      },
      refuseOnUndo: (slugs, reason) => {
        refusals.clear();
        for (const slug of slugs) refusals.set(slug, reason);
      },
      slow: (ms) => {
        slowMs = ms;
      },
      failApplyAfter: (answers, message = 'The service did not answer. Try again.') => {
        failAfter = answers === null ? null : { answers, message };
        answered = 0;
      },
      failAll: (message) => {
        failing = message;
      },
      log: () => ({ gets: log.gets, applies: log.applies.map((one) => ({ ...one })), undos: log.undos.map((one) => ({ ...one })) }),
    },
  };
};
