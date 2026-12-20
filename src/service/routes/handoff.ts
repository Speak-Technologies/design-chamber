// Handoff routes (documentation/specs/phase-3-technical.md §4 rows 6 and 7, AD-12, AD-13). The router
// has already checked the bearer token and refused encoded separators and NUL in `:slug` before a
// handler runs. The bundle itself is built by the `handoff` export job (`POST /export-jobs`,
// `handoff/build.ts`); these routes read what the sheet shows and record the chat the guest started.
//
// Every design path goes through the store (`assertSlug`, then a folder contained under the root);
// `.chamber/handoff.json` through `resolveInside` and `writeFileAtomic` (`handoff/record.ts`). The
// started body is closed: unknown keys, wrong types, a job id off its pattern or a relative project
// folder are a 400 before anything is read.

import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';

import type { HandoffStartedBody, HandoffViewResponse, HandoffWarning } from '../../shared/api.ts';
import { buildHandoffPrompt } from '../../shared/agent/handoff-prompt.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import { EXPORT_JOB_ID_PATTERN, SESSION_ID_MAX } from '../../shared/limits.ts';
import { resolveBrowser } from '../chrome.ts';
import { ensureChecksService } from '../check/service.ts';
import type { DesignRecord, Logger, ServiceContext } from '../context.ts';
import { defaultExportProbe, ensureExportJobs } from '../export/engine.ts';
import { bundlePathOf, builtHandoff, newestBuiltHandoff } from '../handoff/build.ts';
import { changedSince, planHandoff, screenChanges } from '../handoff/plan.ts';
import { ensureHandoffSessions, readHandoffRecord, writeHandoffRecord, type HandoffRecord } from '../handoff/record.ts';
import { BUNDLE_DIR, recoverHandoff } from '../handoff/swap.ts';
import { ApiError, type Router } from '../http.ts';
import { assertSlug, foldsCase, isSlug, resolveInside } from '../paths.ts';
import { readCopyRecord } from '../store.ts';
import { projectDirectoryOf } from './chat.ts';

const BAD_BODY = "That handoff request isn't one Design Chamber understands.";
export const HANDOFF_GONE_SENTENCE = "That handoff isn't there any more. Hand off again.";
export const RECORD_FAILED_SENTENCE = "The chat started, but Design Chamber couldn't remember it.";
/** Bundle entries looked at for "edited since"; a bundle is far smaller. */
const BUNDLE_WALK_MAX = 5000;

const refuse = (message: string = BAD_BODY): ApiError => new ApiError('bad-request', message);

/** `POST /designs/:slug/handoff/started`, checked to the last field. */
export const parseHandoffStarted = (body: unknown): HandoffStartedBody => {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw refuse();
  const value = body as Record<string, unknown>;
  const keys = ['jobId', 'sessionId', 'projectDirectory'];
  if (Object.keys(value).some((key) => !keys.includes(key) && key !== 'promptSent') || keys.some((key) => !Object.hasOwn(value, key))) throw refuse();
  // Optional (older guests send none): absent means the prompt was sent.
  if (value.promptSent !== undefined && typeof value.promptSent !== 'boolean') throw refuse();
  const promptSent = value.promptSent !== false;
  const { jobId, sessionId } = value;
  if (typeof jobId !== 'string' || !EXPORT_JOB_ID_PATTERN.test(jobId)) throw refuse();
  if (typeof sessionId !== 'string' || sessionId.length === 0 || sessionId.length > SESSION_ID_MAX || /\s/.test(sessionId) || stripDisplayControls(sessionId) !== sessionId) throw refuse();
  const projectDirectory = projectDirectoryOf(value.projectDirectory);
  if (projectDirectory === null) throw refuse('Choose a project for the coding chat.');
  // A path with a line break or a bidi control would be stored and shown back; no real folder needs one.
  if (stripDisplayControls(projectDirectory) !== projectDirectory) throw new ApiError('bad-path', 'The project folder must be an absolute path.');
  return { jobId, sessionId, projectDirectory, promptSent };
};

/** A handoff job of this design is queued or running (its swap must not be recovered under it). */
const handoffRunning = (ctx: ServiceContext, slug: string): boolean =>
  ensureExportJobs(ctx)
    .list()
    .some((job) => job.slug === slug && job.kind === 'handoff' && (job.state === 'queued' || job.state === 'running'));

/** Any file in `handoff/` changed after the last handoff was recorded (the user or an agent edited it). */
const bundleEdited = async (designDir: string, since: string): Promise<boolean> => {
  const after = Date.parse(since);
  if (Number.isNaN(after)) return false;
  const root = path.join(designDir, BUNDLE_DIR);
  const top = await lstat(root).catch(() => null);
  if (top === null || !top.isDirectory() || top.isSymbolicLink()) return false;
  const queue = [root];
  let seen = 0;
  while (queue.length > 0 && seen < BUNDLE_WALK_MAX) {
    const dir = queue.pop();
    if (dir === undefined) break;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      seen += 1;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) queue.push(full);
      else if (!entry.isFile()) return true; // a link or something else Design Chamber never writes there
      else if (((await lstat(full).catch(() => null))?.mtimeMs ?? 0) > after + 1000) return true;
    }
  }
  return false;
};

const warningsOf = async (ctx: ServiceContext, record: DesignRecord, plan: Awaited<ReturnType<typeof planHandoff>>, last: HandoffRecord | null): Promise<HandoffWarning[]> => {
  const warnings: HandoffWarning[] = plan.directions.map((one) => ({ kind: 'directions', screen: one.screen, count: one.count }));
  const open = record.design.comments.filter((comment) => comment.status === 'open').length;
  if (open > 0) warnings.push({ kind: 'open-comments', count: open });
  if (plan.unwritten.length > 0) warnings.push({ kind: 'unwritten', screens: plan.unwritten });
  try {
    const counts = (await ensureChecksService(ctx).get(record.slug)).counts;
    if (counts.errors + counts.warnings > 0) warnings.push({ kind: 'checks', count: counts.errors + counts.warnings });
  } catch {
    // No check yet or unreadable: nothing to warn about.
  }
  const sessionId = record.design.sessionId;
  if (sessionId !== null && ctx.activity.of(sessionId)?.state === 'working') warnings.push({ kind: 'agent-working' });
  if (last !== null && (await bundleEdited(record.path, last.at))) warnings.push({ kind: 'folder-edited' });
  const copy = await readCopyRecord(record.path).catch(() => ({ kind: 'invalid' as const }));
  if (copy.kind === 'invalid') warnings.push({ kind: 'system-damaged', system: 'its design system' });
  return warnings;
};

const viewOf = async (ctx: ServiceContext, slug: string): Promise<HandoffViewResponse> => {
  const record = await ctx.store.get(slug);
  if (record.designJson === 'invalid') throw new ApiError('invalid', "This design's design.json can't be read, so it can't be handed off. Ask the agent to fix it.");
  // A swap a restart interrupted is finished before anything reads the bundle, unless a build owns it now.
  if (!handoffRunning(ctx, slug)) await recoverHandoff(record.path).catch((error: unknown) => ctx.log.warn('handoff.recover-failed', { slug, error: error instanceof Error ? error.name : 'unknown' }));
  const plan = await planHandoff(record, foldsCase());
  const last = await readHandoffRecord(record.path);
  const changes = last === null ? null : screenChanges(plan, last);
  const anyChanged = changes !== null && changes.some((change) => change.state !== 'unchanged');
  const browser = resolveBrowser(ctx.settings.read()).path === null ? 'missing' : 'ready';
  const pictures = browser === 'ready';
  const open = record.design.comments.filter((comment) => comment.status === 'open').length;
  const bundlePath = bundlePathOf(record.path);
  const prompt = buildHandoffPrompt({
    title: record.design.title,
    bundlePath,
    viewports: record.design.viewports,
    // B16-1: Only what changed is on by default when anything changed since the last handoff.
    changedScreens: anyChanged ? plan.screens.filter((_, index) => changes[index]?.state !== 'unchanged').map((screen) => screen.title) : null,
    tokenMap: false,
    pictures,
    copy: pictures && defaultExportProbe() !== null,
    openComments: open,
  });
  return {
    prompt,
    bundlePath,
    warnings: await warningsOf(ctx, record, plan, last),
    last: last === null ? null : { at: last.at, projectDirectory: last.projectDirectory, sessionId: last.sessionId, promptSent: last.promptSent, changedSince: changedSince(plan, last) },
    changes: changes === null ? null : plan.screens.map((screen, index) => ({ screen: screen.title, state: changes[index]?.state ?? 'new' })),
    browser,
  };
};

/** Startup: finish or undo every handoff swap a restart interrupted (never under a running build: none run yet). */
export const recoverAllHandoffs = async (root: string, log: Logger): Promise<void> => {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory() || !isSlug(entry.name)) continue;
    try {
      await recoverHandoff(await resolveInside(root, [entry.name]));
    } catch (error) {
      log.warn('handoff.recover-failed', { slug: entry.name, error: error instanceof Error ? error.name : 'unknown' });
    }
  }
};

/**
 * Registers:
 * - 'GET /designs/:slug/handoff'
 * - 'POST /designs/:slug/handoff/started'
 */
export function registerHandoffRoutes(router: Router, ctx: ServiceContext): void {
  // Read lazily: a context without a root yet (a test's stub context) simply has nothing to recover.
  const recovered = Promise.resolve()
    .then(() => recoverAllHandoffs(ctx.settings.root(), ctx.log))
    .catch(() => undefined);
  ctx.onDispose(() => recovered);

  router.on('GET /designs/:slug/handoff', async ({ params }): Promise<HandoffViewResponse> => viewOf(ctx, assertSlug(params.slug)));

  router.on('POST /designs/:slug/handoff/started', async ({ params, body }): Promise<HandoffViewResponse> => {
    const slug = assertSlug(params.slug);
    const started = parseHandoffStarted(body);
    const built = builtHandoff(ctx, started.jobId);
    // Only the design's newest build: an older one's folder was replaced, so its files and version would be wrong.
    if (built === null || built.slug !== slug || newestBuiltHandoff(ctx, slug)?.jobId !== built.jobId) throw new ApiError('not-found', HANDOFF_GONE_SENTENCE);
    const designDir = await ctx.store.dir(slug);
    try {
      await writeHandoffRecord(designDir, { at: built.at, projectDirectory: started.projectDirectory, sessionId: started.sessionId, promptSent: started.promptSent ?? true, versionId: built.versionId, files: built.files, bundlePath: built.bundlePath });
    } catch (error) {
      ctx.log.error('handoff.record-failed', { slug, error: error instanceof Error ? error.name : 'unknown' });
      throw new ApiError('internal', RECORD_FAILED_SENTENCE);
    }
    ensureHandoffSessions(ctx.store).set(slug, started.sessionId);
    return viewOf(ctx, slug);
  });
}
