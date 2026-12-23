// The "kept yours" list (documentation/specs/phase-5-watch.md, part 5, Shapes): what the guard kept of the user's edits
// while the agent worked. The router has already checked the bearer token and refused encoded separators and NUL.

import type { KeptResponse } from '../../shared/api.ts';
import { ensureArtifactStore } from '../artifacts/store.ts';
import type { ServiceContext } from '../context.ts';
import { ensureGuard } from '../guard/guard.ts';
import type { Router } from '../http.ts';

/**
 * Registers:
 * - 'GET /designs/:slug/kept': the list, newest first
 * - 'POST /designs/:slug/kept': "Use the agent's" or "Dismiss" one line, or "Dismiss all"; answers the list as it is then
 *
 * Both start with `assertKnownType`: the slug pattern, the folder inside the designs root (404 when there is none), then
 * a type this build knows (else 409). Designs, boards and data pages all pass.
 */
export function registerKeptRoutes(router: Router, ctx: ServiceContext): void {
  const guard = ensureGuard(ctx);

  router.on('GET /designs/:slug/kept', async ({ params }): Promise<KeptResponse> => {
    await ensureArtifactStore(ctx).assertKnownType(params.slug);
    return guard.list(params.slug);
  });

  router.on('POST /designs/:slug/kept', async ({ params, body }): Promise<KeptResponse> => {
    await ensureArtifactStore(ctx).assertKnownType(params.slug);
    return guard.act(params.slug, body);
  });
}
