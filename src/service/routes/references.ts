// References routes (documentation/specs/phase-3-technical.md §4 rows 8 to 14, AD-15). The router has
// already checked the bearer token and refused encoded separators and NUL in `:slug` before a handler
// runs.
//
// T0 stub: every route answers "Not built yet." until WP-E replaces the handlers with the references
// store (`src/service/references/store.ts`: the slug through the store, every name cleaned and joined
// with `resolveInside(designDir, ['references', name])`, links refused, never a replace). Nothing here
// reads or writes a file.

import type { AddReferenceResponse, OkResponse, ReferencePreviewResponse, ReferencesResponse, RemoveReferenceResponse } from '../../shared/api.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError, type Router } from '../http.ts';

const notBuilt = (): never => {
  throw new ApiError('internal', 'Not built yet.');
};

/**
 * Registers:
 * - 'GET /designs/:slug/references'
 * - 'POST /designs/:slug/references'
 * - 'PATCH /designs/:slug/references'
 * - 'GET /designs/:slug/references/preview'
 * - 'POST /designs/:slug/references/remove'
 * - 'POST /designs/:slug/references/undo'
 * - 'POST /designs/:slug/references/told'
 */
export function registerReferencesRoutes(router: Router, _ctx: ServiceContext): void {
  router.on('GET /designs/:slug/references', async (): Promise<ReferencesResponse> => notBuilt());
  router.on('POST /designs/:slug/references', async (): Promise<AddReferenceResponse> => notBuilt());
  router.on('PATCH /designs/:slug/references', async (): Promise<ReferencesResponse> => notBuilt());
  router.on('GET /designs/:slug/references/preview', async (): Promise<ReferencePreviewResponse> => notBuilt());
  router.on('POST /designs/:slug/references/remove', async (): Promise<RemoveReferenceResponse> => notBuilt());
  router.on('POST /designs/:slug/references/undo', async (): Promise<ReferencesResponse> => notBuilt());
  router.on('POST /designs/:slug/references/told', async (): Promise<OkResponse> => notBuilt());
}
