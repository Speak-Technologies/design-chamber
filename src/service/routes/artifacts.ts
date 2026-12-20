// Artifact routes (documentation/specs/phase-4-library-and-canvas-technical.md §A.4 Create, §E row 1). The
// router has already checked the bearer token before a handler runs.
//
// T0 stub: `POST /artifacts` answers "Not built yet." until WP-L1 replaces the handler (the body validated
// with strict keys, the type refused unless shipped, the slug minted in the one namespace, every file
// written through `resolveInside` and an atomic rename). Nothing here reads or writes a file.

import type { CreateArtifactResponse } from '../../shared/api.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError, type Router } from '../http.ts';

const notBuilt = (): never => {
  throw new ApiError('internal', 'Not built yet.');
};

/**
 * Registers:
 * - 'POST /artifacts'
 */
export function registerArtifactsRoutes(router: Router, _ctx: ServiceContext): void {
  router.on('POST /artifacts', async (): Promise<CreateArtifactResponse> => notBuilt());
}
