// GET /status/designs (documentation/specs/phase-1-5-sdk-2-7.md §U5.3): the rows of the Work
// Status section, for the frame's project and chat. The picking and the per-row state live in
// `../status-designs.ts`, which keeps its own `hub.subscribe` so compose.ts is untouched.
// `directory` and `session` are compared with what the design index holds and never reach the disk.

import type { StatusDesignsResponse } from '../../shared/api.ts';
import { ensureItemChecks } from '../artifacts/checks.ts';
import { ensureArtifactStore } from '../artifacts/store.ts';
import { ensureChecksService } from '../check/service.ts';
import type { ServiceContext } from '../context.ts';
import type { Router } from '../http.ts';
import { createStatusDesigns } from '../status-designs.ts';

/**
 * Registers:
 * - 'GET /status/designs'
 */
export function registerStatusRoutes(router: Router, ctx: ServiceContext): void {
  const status = createStatusDesigns(ctx, {
    checksFor: async (slug) => {
      const item = await ensureArtifactStore(ctx).assertKnownType(slug);
      return item.as === 'design' ? ensureChecksService(ctx).get(slug) : ensureItemChecks(ctx).get(item);
    },
    items: async () => {
      const store = ensureArtifactStore(ctx);
      const listed = new Set<string>(store.registry.types.filter((spec) => spec.shipped && spec.capabilities.mentions).map((spec) => spec.id));
      return (await store.list()).flatMap((item) => (item.type !== 'unknown' && listed.has(item.type) ? [item] : []));
    },
  });
  router.on('GET /status/designs', ({ query }): Promise<StatusDesignsResponse> => {
    const directory = query.get('directory');
    const session = query.get('session');
    return status.answer({ ...(directory === null ? {} : { directory }), ...(session === null ? {} : { session }) });
  });
}
