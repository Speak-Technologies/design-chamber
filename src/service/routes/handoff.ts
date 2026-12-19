// Handoff routes (documentation/specs/phase-3-technical.md §4 rows 6 and 7, AD-12, AD-13). The router
// has already checked the bearer token and refused encoded separators and NUL in `:slug` before a
// handler runs. The bundle itself is built by the `handoff` export job (`POST /export-jobs`).
//
// T0 stub: every route answers "Not built yet." until WP-I replaces the handlers (the slug through the
// store, `.chamber/handoff.json` through `resolveInside` and `writeFileAtomic`). Nothing here reads or
// writes a file.

import type { HandoffViewResponse } from '../../shared/api.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError, type Router } from '../http.ts';

const notBuilt = (): never => {
  throw new ApiError('internal', 'Not built yet.');
};

/**
 * Registers:
 * - 'GET /designs/:slug/handoff'
 * - 'POST /designs/:slug/handoff/started'
 */
export function registerHandoffRoutes(router: Router, _ctx: ServiceContext): void {
  router.on('GET /designs/:slug/handoff', async (): Promise<HandoffViewResponse> => notBuilt());
  router.on('POST /designs/:slug/handoff/started', async (): Promise<HandoffViewResponse> => notBuilt());
}
