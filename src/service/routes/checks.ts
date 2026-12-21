// WP2 — GET /designs/:slug/checks, POST /designs/:slug/checks/run
// (documentation/specs/agent-render-and-check.md §3). The bearer check happens in the router
// before any handler; the slug goes through the store (pattern + containment). The run takes no
// input: its body must be empty or `{}` (`{ wall }` answers "Not built yet." until Phase 4 WP-C4).

import type { ChecksResponse, ChecksRunResponse } from '../../shared/api.ts';
import { ensureItemChecks } from '../artifacts/checks.ts';
import { ensureArtifactStore } from '../artifacts/store.ts';
import { ensureChecksService } from '../check/service.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError, type Router } from '../http.ts';

/**
 * Registers:
 * - 'GET /designs/:slug/checks'
 * - 'POST /designs/:slug/checks/run'
 */
export function registerChecksRoutes(router: Router, ctx: ServiceContext): void {
  // Phase 4 §A.4 Routes: classified first. An unknown item answers 409, a new type its own checks (or 409 without any).
  router.on('GET /designs/:slug/checks', async ({ params }): Promise<ChecksResponse> => {
    const item = await ensureArtifactStore(ctx).assertKnownType(params.slug);
    return item.as === 'design' ? ensureChecksService(ctx).get(params.slug) : ensureItemChecks(ctx).get(item);
  });

  router.on('POST /designs/:slug/checks/run', async ({ params, body }): Promise<ChecksRunResponse> => {
    const record = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
    const keys = record === null ? [] : Object.keys(record);
    // Phase 4 T0 (library and canvas AD-C4): `{ wall }` is in the contract; WP-C4 builds the per-wall run.
    if (record !== null && keys.length === 1 && keys[0] === 'wall' && typeof record.wall === 'string') throw new ApiError('internal', 'Not built yet.');
    const empty = body === undefined || (record !== null && keys.length === 0);
    if (!empty) throw new ApiError('bad-request', 'This request takes no input. Send an empty object.');
    const item = await ensureArtifactStore(ctx).assertKnownType(params.slug);
    return item.as === 'design' ? ensureChecksService(ctx).run(params.slug) : ensureItemChecks(ctx).run(item);
  });
}
