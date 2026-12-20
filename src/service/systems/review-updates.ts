// Review updates (documentation/specs/phase-4-library-and-canvas-technical.md §L A5, §M, §N): bring many
// designs onto a system's newest revision at once, with one Undo for the batch.
//
//   plan (GET):    every design whose copy names this system at an older revision. Each one's fingerprint
//                  (COPY.json + the design's tokens.css stamp, and design.json without comments) is kept in
//                  memory with the root and the revision, so a design that changes before Apply is skipped.
//   apply (POST):  one design at a time, through the single update path (`LinkService.link`, reason
//                  `system-update`): its own version first on the design's own chain, the copy staged and
//                  swapped in by rename, the user's stamp checked on the chain. So a failure in one design
//                  leaves that design as it was, and never stops the others. Skipped designs carry a sentence.
//   undo (POST):   each updated design's own Undo, a restore of the version taken first, only while its
//                  tracked files are still the ones the update left; any other design is named and left.
//
// A root change ends every plan and batch: designs not reached yet are skipped, and an Undo afterwards is
// refused with "Your Designs folder changed." Batches live in memory for 30 minutes (lost on a restart).
// Containment: designs are reached only through the store (`store.dir`: slug pattern + `resolveInside`),
// the system only through the system store; no body carries a path, and nothing here writes a file itself.

import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import type { ReviewUpdateResult, ReviewUpdatesBody, ReviewUpdatesResponse, ReviewUpdatesUndoBody, ReviewUpdatesUndoResponse, ReviewUpdatesView } from '../../shared/api.ts';
import { DESIGN_JSON_FILE } from '../../shared/design-json.ts';
import { REVIEW_UPDATES_APPLY_MAX, REVIEW_UPDATES_ROWS, SLUG_PATTERN } from '../../shared/limits.ts';
import {
  linkDraftMessage,
  REVIEW_PLAN_STALE_MESSAGE,
  REVIEW_ROOT_CHANGED_MESSAGE,
  REVIEW_ROOT_CHANGED_REASON,
  REVIEW_UNDO_GONE_MESSAGE,
  reviewChangedReason,
  reviewDesignGoneReason,
  reviewFailedReason,
  reviewNotListedReason,
  reviewSystemMovedMessage,
  reviewUndoChangedReason,
  reviewUndoFailedReason,
  reviewUpToDateReason,
} from '../../shared/review-updates-text.ts';
import { overridesOf, tokenDiff } from '../../shared/system-copy.ts';
import type { DesignStore, Logger, ServiceContext, SettingsStore } from '../context.ts';
import { readTokensFile, type TokensFile } from '../edits/ops-tokens.ts';
import { ApiError } from '../http.ts';
import { resolveInside } from '../paths.ts';
import { readCopyRecord } from '../store.ts';
import { computeTree, ensureVersionsService, trackedHashOf, type VersionsService } from '../versions.ts';
import { designSystemStamp, ensureLinkService, type LinkService } from './link.ts';
import { ensureSystemStore, type SystemStore } from './store.ts';

/** How long a plan and a batch's Undo last (§L A5). */
export const REVIEW_UPDATES_TTL_MS = 30 * 60_000;
/** Batches kept at once; the oldest goes first. */
const BATCHES_MAX = 20;
const BATCH_ID_PATTERN = /^[a-f0-9]{24}$/;

// ---- body validation (the boundary) ----

const isRec = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export const parseReviewUpdatesBody = (body: unknown): ReviewUpdatesBody => {
  if (!isRec(body)) throw new ApiError('bad-request', 'The update request must be a JSON object.');
  const { revision, slugs } = body;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) throw new ApiError('bad-request', 'Say which revision of the design system you reviewed.');
  if (!Array.isArray(slugs) || slugs.length === 0) throw new ApiError('bad-request', 'Choose at least one design to update.');
  if (slugs.length > REVIEW_UPDATES_APPLY_MAX) throw new ApiError('bad-request', `Update up to ${REVIEW_UPDATES_APPLY_MAX} designs at a time.`);
  if (!slugs.every((slug): slug is string => typeof slug === 'string' && SLUG_PATTERN.test(slug))) throw new ApiError('bad-request', 'That list names something that is not a design.');
  return { revision, slugs: [...new Set(slugs)] };
};

export const parseReviewUpdatesUndoBody = (body: unknown): ReviewUpdatesUndoBody => {
  if (!isRec(body) || typeof body.batchId !== 'string' || !BATCH_ID_PATTERN.test(body.batchId)) throw new ApiError('bad-request', 'Say which update to undo.');
  return { batchId: body.batchId };
};

// ---- the service ----

/** What a design looked like when the list was made: changed since → skipped. */
type PlannedDesign = { title: string; stamp: string; fingerprint: string };
type Plan = { root: string; revision: number; at: number; designs: Map<string, PlannedDesign> };
type BatchEntry = { slug: string; title: string; before: string; afterTree: string };
type Batch = { systemId: string; root: string; at: number; entries: BatchEntry[] };

export type ReviewUpdatesDeps = {
  store: DesignStore;
  systems: SystemStore;
  link: LinkService;
  versions: VersionsService;
  settings: Pick<SettingsStore, 'root' | 'onRootChange'>;
  log: Logger;
  now?: () => number;
  /** Test seam: runs before each design of an apply or an Undo (a root switched mid-batch is proven through it). */
  beforeDesign?: (slug: string) => Promise<void>;
};

export type ReviewUpdatesService = {
  plan(systemId: string): Promise<ReviewUpdatesView>;
  apply(systemId: string, body: ReviewUpdatesBody): Promise<ReviewUpdatesResponse>;
  undo(systemId: string, body: ReviewUpdatesUndoBody): Promise<ReviewUpdatesUndoResponse>;
  /** Stop listening for root changes. */
  dispose(): void;
};

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export const createReviewUpdatesService = (deps: ReviewUpdatesDeps): ReviewUpdatesService => {
  const { store, systems, link, versions, settings, log } = deps;
  const now = deps.now ?? Date.now;
  const plans = new Map<string, Plan>();
  const batches = new Map<string, Batch>();
  /** Batches a root change ended: their Undo says why instead of "can't be undone". */
  const endedByRoot = new Map<string, number>();
  /** Bumped by every root change; a run compares the value it started with before each design. */
  let rootEpoch = 0;
  /** One batch per system at a time (apply and Undo), so two windows never interleave their designs. */
  const chains = new Map<string, Promise<unknown>>();

  const stopListening = settings.onRootChange(() => {
    rootEpoch += 1;
    plans.clear();
    for (const id of batches.keys()) endedByRoot.set(id, now());
    batches.clear();
  });

  const onChain = <T>(systemId: string, fn: () => Promise<T>): Promise<T> => {
    const run = (chains.get(systemId) ?? Promise.resolve()).then(fn, fn);
    const tail = run.catch(() => undefined);
    chains.set(systemId, tail);
    void tail.then(() => {
      if (chains.get(systemId) === tail) chains.delete(systemId);
    });
    return run;
  };

  const prune = (): void => {
    const cutoff = now() - REVIEW_UPDATES_TTL_MS;
    for (const [id, plan] of plans) if (plan.at < cutoff) plans.delete(id);
    for (const [id, batch] of batches) if (batch.at < cutoff) batches.delete(id);
    for (const [id, at] of endedByRoot) if (at < cutoff) endedByRoot.delete(id);
  };

  /**
   * A design's fingerprint: its copy and tokens stamp, and design.json as a version stores it (comments stripped).
   * `tokens` is the design's own tokens.css as read for the stamp (the list's counts reuse it).
   */
  const fingerprintOf = async (designDir: string): Promise<{ stamp: string; fingerprint: string; tokens: TokensFile }> => {
    const copy = await readCopyRecord(designDir);
    const tokens = await readTokensFile(designDir);
    const stamp = designSystemStamp(copy.kind === 'ok' ? copy.bytes : null, tokens.kind === 'read' ? tokens.bytes : null);
    const raw = await readFile(await resolveInside(designDir, [DESIGN_JSON_FILE])).catch(() => null);
    return { stamp, fingerprint: `${stamp}|${raw === null ? 'none' : trackedHashOf(DESIGN_JSON_FILE, raw)}`, tokens };
  };

  /** A tokens.css as text for the counts: null when absent, undefined when it can't be read (a link, too large). */
  const cssOf = (file: TokensFile): string | null | undefined => (file.kind === 'read' ? file.text : file.kind === 'absent' ? null : undefined);

  /**
   * The row's counts, as the single update's preview counts them (`GET /designs/:slug/system/preview`):
   * `changes` = tokens added, changed or removed between the design's copy and the system now; `kept` = the
   * design's own overrides of the system's tokens, which an update keeps. Neither when a file can't be read.
   */
  const countsOf = async (designDir: string, own: TokensFile, systemCss: string | null | undefined): Promise<{ changes?: number; kept?: number }> => {
    const designCss = cssOf(own);
    const copyCss = cssOf(await readTokensFile(designDir, ['system', 'tokens.css']).catch((): TokensFile => ({ kind: 'link' })));
    if (systemCss === undefined || designCss === undefined || copyCss === undefined) return {};
    const diff = tokenDiff(copyCss, systemCss);
    return { changes: diff.changed.length + diff.added.length + diff.removed.length, kept: overridesOf(systemCss, designCss).length };
  };

  /** The system's current revision, settled; 404 when gone, 422 for a draft (an update needs Ready, §5.4). */
  const readySystem = async (systemId: string): Promise<{ name: string; revision: number }> => {
    await systems.dir(systemId);
    await systems.settleRevision(systemId);
    const state = await systems.readState(systemId);
    if (state.status !== 'ready') throw new ApiError('invalid', linkDraftMessage(state.name));
    return { name: state.name, revision: state.revision.n };
  };

  const plan = async (systemId: string): Promise<ReviewUpdatesView> => {
    prune();
    const root = settings.root();
    const epoch = rootEpoch;
    const { revision } = await readySystem(systemId);
    // The system's tokens now, read once for every row's counts (a repo-backed system's snapshot, as a copy reads it).
    const systemCss = cssOf(await readTokensFile(await systems.filesDir(systemId)).catch((): TokensFile => ({ kind: 'link' })));
    const designs = new Map<string, PlannedDesign>();
    const rows: ReviewUpdatesView['rows'] = [];
    for (const summary of await store.list()) {
      if (summary.system?.id !== systemId) continue;
      try {
        const designDir = await store.dir(summary.slug);
        const copy = await readCopyRecord(designDir);
        if (copy.kind !== 'ok' || copy.record.id !== systemId || copy.record.revision >= revision) continue;
        const { stamp, fingerprint, tokens } = await fingerprintOf(designDir);
        designs.set(summary.slug, { title: summary.title, stamp, fingerprint });
        // Counts only for the rows shown: the rest are a number in `more`.
        const counts = rows.length < REVIEW_UPDATES_ROWS ? await countsOf(designDir, tokens, systemCss) : {};
        rows.push({ slug: summary.slug, title: summary.title, revision: copy.record.revision, ...counts });
      } catch (error) {
        // A design that went away or can't be read mid-list is simply not offered.
        log.warn('systems.review-updates.plan-skip', { slug: summary.slug, error: messageOf(error) });
      }
    }
    if (epoch !== rootEpoch || settings.root() !== root) throw new ApiError('stale', REVIEW_ROOT_CHANGED_MESSAGE);
    plans.set(systemId, { root, revision, at: now(), designs });
    return { revision, rows: rows.slice(0, REVIEW_UPDATES_ROWS), more: Math.max(0, rows.length - REVIEW_UPDATES_ROWS) };
  };

  /** One design of an apply: skipped with its reason, or updated through the single update path. */
  const applyOne = async (systemId: string, slug: string, planned: PlannedDesign, revision: number): Promise<{ result: ReviewUpdateResult; entry?: BatchEntry }> => {
    const skipped = (reason: string): { result: ReviewUpdateResult } => ({ result: { slug, state: 'skipped', reason } });
    let designDir: string;
    try {
      designDir = await store.dir(slug);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'not-found') return skipped(reviewDesignGoneReason(planned.title));
      throw error;
    }
    const current = await fingerprintOf(designDir);
    if (current.fingerprint !== planned.fingerprint) return skipped(reviewChangedReason(planned.title));
    try {
      // The stamp the user reviewed, checked again on the design's chain (a change after this line is still caught).
      const answer = await link.link(slug, { to: systemId, by: 'user', stamp: planned.stamp, reason: 'system-update', toRevision: revision });
      if (answer.before === null || answer.notice === 'unchanged') return skipped(reviewUpToDateReason(planned.title));
      const afterTree = (await computeTree(designDir)).treeHash;
      return { result: { slug, state: 'updated' }, entry: { slug, title: planned.title, before: answer.before.id, afterTree } };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.code === 'stale') return skipped(reviewChangedReason(planned.title));
        if (error.code === 'not-found') return skipped(reviewDesignGoneReason(planned.title));
        return skipped(error.message);
      }
      log.warn('systems.review-updates.design-failed', { slug, error: messageOf(error) });
      return skipped(reviewFailedReason(planned.title));
    }
  };

  const apply = (systemId: string, body: ReviewUpdatesBody): Promise<ReviewUpdatesResponse> =>
    onChain(systemId, async () => {
      prune();
      const planNow = plans.get(systemId);
      if (planNow === undefined || planNow.root !== settings.root()) throw new ApiError('stale', REVIEW_PLAN_STALE_MESSAGE);
      const system = await readySystem(systemId);
      if (body.revision !== planNow.revision || system.revision !== planNow.revision) throw new ApiError('stale', reviewSystemMovedMessage(system.name));

      const epoch = rootEpoch;
      const rootChanged = (): boolean => epoch !== rootEpoch || settings.root() !== planNow.root;
      const results: ReviewUpdateResult[] = [];
      const entries: BatchEntry[] = [];
      let ended = false;
      for (const slug of body.slugs) {
        if (!ended && deps.beforeDesign !== undefined) await deps.beforeDesign(slug);
        if (ended || rootChanged()) {
          ended = true;
          results.push({ slug, state: 'skipped', reason: REVIEW_ROOT_CHANGED_REASON });
          continue;
        }
        const planned = planNow.designs.get(slug);
        if (planned === undefined) {
          results.push({ slug, state: 'skipped', reason: reviewNotListedReason(slug) });
          continue;
        }
        const one = await applyOne(systemId, slug, planned, planNow.revision);
        results.push(one.result);
        if (one.entry === undefined) continue;
        entries.push(one.entry);
        // An updated design is not offered again by this list (its fingerprint moved); a skipped one can be retried.
        planNow.designs.delete(slug);
      }
      const batchId = randomBytes(12).toString('hex');
      if (ended || rootChanged()) endedByRoot.set(batchId, now());
      else if (entries.length > 0) {
        batches.set(batchId, { systemId, root: planNow.root, at: now(), entries });
        while (batches.size > BATCHES_MAX) {
          const oldest = batches.keys().next().value;
          if (oldest === undefined) break;
          batches.delete(oldest);
        }
      }
      log.info('systems.review-updates.applied', { system: systemId, updated: entries.length, skipped: results.length - entries.length, ended });
      return { batchId, results };
    });

  /** One design's Undo: refused when its tracked files moved past what the update left. */
  const undoOne = async (entry: BatchEntry): Promise<ReviewUpdateResult> => {
    const skipped = (reason: string): ReviewUpdateResult => ({ slug: entry.slug, state: 'skipped', reason });
    try {
      const designDir = await store.dir(entry.slug);
      if ((await computeTree(designDir)).treeHash !== entry.afterTree) return skipped(reviewUndoChangedReason(entry.title));
      // The restore keeps a restore point first, so even a change landing after the check above stays in Versions.
      await versions.restore(entry.slug, entry.before);
      return { slug: entry.slug, state: 'updated' };
    } catch (error) {
      if (error instanceof ApiError) return skipped(error.code === 'not-found' ? reviewDesignGoneReason(entry.title) : error.message);
      log.warn('systems.review-updates.undo-failed', { slug: entry.slug, error: messageOf(error) });
      return skipped(reviewUndoFailedReason(entry.title));
    }
  };

  const undo = (systemId: string, body: ReviewUpdatesUndoBody): Promise<ReviewUpdatesUndoResponse> =>
    onChain(systemId, async () => {
      prune();
      if (endedByRoot.has(body.batchId)) throw new ApiError('stale', REVIEW_ROOT_CHANGED_MESSAGE);
      const batch = batches.get(body.batchId);
      if (batch === undefined || batch.systemId !== systemId) throw new ApiError('not-found', REVIEW_UNDO_GONE_MESSAGE);
      if (batch.root !== settings.root()) {
        batches.delete(body.batchId);
        throw new ApiError('stale', REVIEW_ROOT_CHANGED_MESSAGE);
      }
      // Undo runs once: the batch is spent whatever each design answers.
      batches.delete(body.batchId);
      const epoch = rootEpoch;
      const results: ReviewUpdateResult[] = [];
      let ended = false;
      for (const entry of batch.entries) {
        if (!ended && deps.beforeDesign !== undefined) await deps.beforeDesign(entry.slug);
        if (ended || epoch !== rootEpoch || settings.root() !== batch.root) {
          ended = true;
          results.push({ slug: entry.slug, state: 'skipped', reason: REVIEW_ROOT_CHANGED_REASON });
          continue;
        }
        results.push(await undoOne(entry));
      }
      log.info('systems.review-updates.undone', { system: systemId, undone: results.filter((one) => one.state === 'updated').length, ended });
      return { results };
    });

  return { plan, apply, undo, dispose: stopListening };
};

// ---- the context accessor (the `ensureLinkService` pattern) ----

const instances = new WeakMap<ServiceContext, ReviewUpdatesService>();

export const ensureReviewUpdates = (ctx: ServiceContext): ReviewUpdatesService => {
  const existing = instances.get(ctx);
  if (existing !== undefined) return existing;
  const created = createReviewUpdatesService({
    store: ctx.store,
    systems: ensureSystemStore(ctx),
    link: ensureLinkService(ctx),
    versions: ensureVersionsService(ctx),
    settings: ctx.settings,
    log: ctx.log,
  });
  ctx.onDispose(() => created.dispose());
  instances.set(ctx, created);
  return created;
};
