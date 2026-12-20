// URL capture (documentation/specs/phase-3-technical.md §4 row 15, AD-17). The router has already
// checked the bearer token before a handler runs. Two ways in, both the user's only (the agent has
// no token, the `dc` CLI has no capture command):
// - `POST /capture-check { url }`: the typed address judged with what its name resolves to now. No
//   page is loaded; the only network use is the name lookup. `confirm-local` asks the user before a
//   page on this computer.
// - the `capture` export job (`POST /export-jobs`), registered here on the job engine: it re-checks
//   the address, then loads it in a separate browser whose only route out is the egress proxy.

import os from 'node:os';

import type { CaptureCheckResponse } from '../../shared/api.ts';
import { resolveBrowser } from '../chrome.ts';
import { checkCapture, createCaptureKind, servicePortFromEnv, sweepCaptureLeftovers, type CaptureDeps } from '../capture/run.ts';
import type { ServiceContext } from '../context.ts';
import { ensureExportJobs } from '../export/engine.ts';
import { ApiError, type Router } from '../http.ts';
import { ensureReferences } from '../references/store.ts';

const BAD_BODY = "That capture request isn't one Design Chamber understands.";

/** Test seams (a fake lookup and connect, a browser, a short budget); production passes none. */
export type CaptureOverrides = Partial<Pick<CaptureDeps, 'lookup' | 'connect' | 'browserPath' | 'servicePort' | 'timeoutMs' | 'openBrowser' | 'tmpdir'>>;

const instances = new WeakMap<ServiceContext, CaptureDeps>();

/** One capture setup per context; a test calls it with its seams before the first capture. */
export const ensureCapture = (ctx: ServiceContext, overrides: CaptureOverrides = {}): CaptureDeps => {
  const existing = instances.get(ctx);
  if (existing !== undefined) return existing;
  const deps: CaptureDeps = {
    store: ctx.store,
    references: ensureReferences(ctx),
    log: ctx.log,
    browserPath: overrides.browserPath ?? (() => resolveBrowser(ctx.settings.read()).path),
    servicePort: overrides.servicePort ?? (() => servicePortFromEnv()),
    ...(overrides.lookup !== undefined ? { lookup: overrides.lookup } : {}),
    ...(overrides.connect !== undefined ? { connect: overrides.connect } : {}),
    ...(overrides.timeoutMs !== undefined ? { timeoutMs: overrides.timeoutMs } : {}),
    ...(overrides.openBrowser !== undefined ? { openBrowser: overrides.openBrowser } : {}),
    ...(overrides.tmpdir !== undefined ? { tmpdir: overrides.tmpdir } : {}),
  };
  instances.set(ctx, deps);
  return deps;
};

/** `{ url }` and nothing else; the address itself is judged by the policy, not here. */
const parseCheckBody = (body: unknown): string => {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new ApiError('bad-request', BAD_BODY);
  const record = body as Record<string, unknown>;
  if (Object.keys(record).some((key) => key !== 'url') || typeof record.url !== 'string') throw new ApiError('bad-request', BAD_BODY);
  if (record.url.length > 4_000) throw new ApiError('bad-request', 'That address is too long to capture.');
  return record.url;
};

/**
 * Registers:
 * - 'POST /capture-check'
 * and the `capture` kind of the export job engine (`POST /export-jobs`). At start, the folders of a
 * capture the service was stopped in the middle of are swept (KI-48).
 */
export function registerCaptureRoutes(router: Router, ctx: ServiceContext): void {
  // Not `ensureCapture`: a test sets its seams after registering. Old leftovers only, so a capture starting meanwhile keeps its own.
  void sweepCaptureLeftovers({ root: ctx.settings.root(), tmpdir: instances.get(ctx)?.tmpdir?.() ?? os.tmpdir() });
  router.on('POST /capture-check', async ({ body }): Promise<CaptureCheckResponse> => {
    const answer = await checkCapture(parseCheckBody(body), ensureCapture(ctx));
    return { verdict: answer.verdict, url: answer.url, message: answer.message };
  });
  // The kind reads its setup at each start, so a test's seams set after registering still apply.
  ensureExportJobs(ctx).register('capture', {
    lane: 'capture',
    prepare: (jobBody) => createCaptureKind(ensureCapture(ctx)).prepare(jobBody),
  });
}
