// URL capture check route (documentation/specs/phase-3-technical.md §4 row 15, AD-17). The router has
// already checked the bearer token before a handler runs. The capture itself is the `capture` export
// job (`POST /export-jobs`).
//
// T0 stub: the route answers "Not built yet." until WP-H replaces the handler with the address policy
// (`src/service/capture/address-policy.ts`). Nothing here resolves a name or opens a connection.

import type { CaptureCheckResponse } from '../../shared/api.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError, type Router } from '../http.ts';

const notBuilt = (): never => {
  throw new ApiError('internal', 'Not built yet.');
};

/**
 * Registers:
 * - 'POST /capture-check'
 */
export function registerCaptureRoutes(router: Router, _ctx: ServiceContext): void {
  router.on('POST /capture-check', async (): Promise<CaptureCheckResponse> => notBuilt());
}
