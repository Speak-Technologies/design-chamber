// The "kept yours" list (documentation/specs/phase-5-watch.md, part 5, Shapes): what the guard kept of the user's edits
// while the agent worked. The router has already checked the bearer token and refused encoded separators and NUL.
//
// Stubs until B3: after the checks each answers "Not built yet." and nothing is read or written.

import type { KeptResponse } from '../../shared/api.ts';
import { ensureArtifactStore } from '../artifacts/store.ts';
import type { ServiceContext } from '../context.ts';
import type { Router } from '../http.ts';
import { notBuilt } from './whiteboards.ts';

/**
 * Registers:
 * - 'GET /designs/:slug/kept'
 * - 'POST /designs/:slug/kept'
 *
 * Both start with `assertKnownType`: the slug pattern, the folder inside the designs root (404 when there is none), then
 * a type this build knows (else 409). Designs, boards and data pages all pass.
 */
export function registerKeptRoutes(router: Router, ctx: ServiceContext): void {
  router.on('GET /designs/:slug/kept', async ({ params }): Promise<KeptResponse> => {
    await ensureArtifactStore(ctx).assertKnownType(params.slug);
    return notBuilt();
  });

  router.on('POST /designs/:slug/kept', async ({ params }): Promise<KeptResponse> => {
    await ensureArtifactStore(ctx).assertKnownType(params.slug);
    return notBuilt();
  });
}
