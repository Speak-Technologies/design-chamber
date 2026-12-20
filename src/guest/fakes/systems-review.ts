// Fake routes for Review updates (documentation/specs/phase-4-library-and-canvas-technical.md §L A5, §E rows 3
// to 5), with the real service's rules and sentences (`src/shared/review-updates-text.ts`):
//   - GET lists the designs on an older revision of the system (≤ `REVIEW_UPDATES_ROWS`, then `more`) and
//     remembers each one's state, so Apply skips a design that changed since (`touch(slug)` makes one change);
//   - POST checks the body as the service does (400), refuses without a list or when the revision moved
//     (409 `stale`), and answers each design `updated` or `skipped` with its reason;
//   - Undo is once per batch, refuses a design changed since the update, and answers 404 when the batch is gone.
// This fake has no design systems of its own, so it keeps one: `acme` ("Acme", Ready, revision 4), with the
// fake's first three designs on revision 3 and sample `changes` and `kept` counts. A test or the harness changes it through the returned control.

import { REVIEW_UPDATES_APPLY_MAX, REVIEW_UPDATES_ROWS, SLUG_PATTERN } from '../../shared/limits.ts';
import type { ReviewUpdateResult, ReviewUpdatesView } from '../../shared/api.ts';
import {
  REVIEW_PLAN_STALE_MESSAGE,
  REVIEW_UNDO_GONE_MESSAGE,
  reviewChangedReason,
  reviewNotListedReason,
  reviewSystemMovedMessage,
  reviewUndoChangedReason,
} from '../../shared/review-updates-text.ts';
import type { FakeLane } from './lane.ts';

export type FakeReviewSystem = {
  name: string;
  status: 'draft' | 'ready';
  revision: number;
  /** slug → the revision its copy names. */
  designs: Map<string, number>;
  /** slug → the row's counts (tokens that differ from the system now, the design's overrides that stay); absent = none shown. */
  counts: Map<string, { changes: number; kept: number }>;
};

export type SystemsReviewFakes = {
  /** The fake's systems by id (a test may seed, move a revision on, or remove). */
  readonly systems: Map<string, FakeReviewSystem>;
  /** Simulate the agent or the user changing a design: a list or batch made before it no longer matches. */
  touch(slug: string): void;
};

const BATCH_ID_PATTERN = /^[a-f0-9]{24}$/;

export const register = (fake: FakeLane): SystemsReviewFakes => {
  const systems = new Map<string, FakeReviewSystem>();
  const seeded = [...fake.designs.keys()].slice(0, 3);
  if (seeded.length > 0) {
    systems.set('acme', {
      name: 'Acme',
      status: 'ready',
      revision: 4,
      designs: new Map(seeded.map((slug) => [slug, 3])),
      counts: new Map(seeded.map((slug, n) => [slug, { changes: 3 + n * 4, kept: n }])),
    });
  }

  /** Bumped by `touch`: what a design "looks like" for the changed-since checks. */
  const changes = new Map<string, number>();
  const stateOf = (slug: string): number => changes.get(slug) ?? 0;
  const plans = new Map<string, { revision: number; designs: Map<string, number> }>();
  const batches = new Map<string, { systemId: string; entries: { slug: string; from: number; state: number }[] }>();
  let nextBatch = 1;

  const systemOf = (id: string): FakeReviewSystem => {
    const system = systems.get(id);
    if (system === undefined) return fake.fail('not-found', 'That design system is no longer in your Designs folder.');
    if (system.status !== 'ready') return fake.fail('invalid', `${system.name} is a draft, so it can't be used for designs yet.`);
    return system;
  };
  const titleOf = (slug: string): string => fake.designs.get(slug)?.design.title ?? slug;

  fake.on('GET /systems/:id/review-updates', ({ params }) => {
    const id = params.id ?? '';
    const system = systemOf(id);
    const rows: ReviewUpdatesView['rows'] = [];
    const planned = new Map<string, number>();
    for (const [slug, revision] of system.designs) {
      if (revision >= system.revision || !fake.designs.has(slug)) continue;
      rows.push({ slug, title: titleOf(slug), revision, ...system.counts.get(slug) });
      planned.set(slug, stateOf(slug));
    }
    plans.set(id, { revision: system.revision, designs: planned });
    return { revision: system.revision, rows: rows.slice(0, REVIEW_UPDATES_ROWS), more: Math.max(0, rows.length - REVIEW_UPDATES_ROWS) };
  });

  fake.on('POST /systems/:id/review-updates', ({ params, body }) => {
    const id = params.id ?? '';
    const { revision, slugs } = body;
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) return fake.fail('bad-request', 'Say which revision of the design system you reviewed.');
    if (!Array.isArray(slugs) || slugs.length === 0) return fake.fail('bad-request', 'Choose at least one design to update.');
    if (slugs.length > REVIEW_UPDATES_APPLY_MAX) return fake.fail('bad-request', `Update up to ${REVIEW_UPDATES_APPLY_MAX} designs at a time.`);
    if (!slugs.every((slug): slug is string => typeof slug === 'string' && SLUG_PATTERN.test(slug))) return fake.fail('bad-request', 'That list names something that is not a design.');
    const plan = plans.get(id);
    if (plan === undefined) return fake.fail('stale', REVIEW_PLAN_STALE_MESSAGE);
    const system = systemOf(id);
    if (revision !== plan.revision || system.revision !== plan.revision) return fake.fail('stale', reviewSystemMovedMessage(system.name));

    const results: ReviewUpdateResult[] = [];
    const entries: { slug: string; from: number; state: number }[] = [];
    for (const slug of new Set(slugs)) {
      const planned = plan.designs.get(slug);
      if (planned === undefined) {
        results.push({ slug, state: 'skipped', reason: reviewNotListedReason(slug) });
        continue;
      }
      if (planned !== stateOf(slug)) {
        results.push({ slug, state: 'skipped', reason: reviewChangedReason(titleOf(slug)) });
        continue;
      }
      entries.push({ slug, from: system.designs.get(slug) ?? 0, state: stateOf(slug) });
      system.designs.set(slug, system.revision);
      plan.designs.delete(slug);
      results.push({ slug, state: 'updated' });
      fake.emit(slug, 'files', ['system/COPY.json', 'system/tokens.css'], 'user');
    }
    const batchId = (nextBatch++).toString(16).padStart(24, '0');
    if (entries.length > 0) batches.set(batchId, { systemId: id, entries });
    return { batchId, results };
  });

  fake.on('POST /systems/:id/review-updates/undo', ({ params, body }) => {
    const { batchId } = body;
    if (typeof batchId !== 'string' || !BATCH_ID_PATTERN.test(batchId)) return fake.fail('bad-request', 'Say which update to undo.');
    const batch = batches.get(batchId);
    const system = systems.get(params.id ?? '');
    if (batch === undefined || batch.systemId !== params.id || system === undefined) return fake.fail('not-found', REVIEW_UNDO_GONE_MESSAGE);
    batches.delete(batchId);
    const results: ReviewUpdateResult[] = batch.entries.map((entry) => {
      if (stateOf(entry.slug) !== entry.state || !fake.designs.has(entry.slug)) return { slug: entry.slug, state: 'skipped', reason: reviewUndoChangedReason(titleOf(entry.slug)) };
      system.designs.set(entry.slug, entry.from);
      fake.emit(entry.slug, 'files', ['system/COPY.json', 'system/tokens.css'], 'user');
      return { slug: entry.slug, state: 'updated' };
    });
    return { results };
  });

  return {
    systems,
    touch: (slug) => {
      changes.set(slug, stateOf(slug) + 1);
    },
  };
};
