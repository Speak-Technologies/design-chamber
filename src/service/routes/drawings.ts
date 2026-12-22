// The canvas's own drawings (documentation/specs/rail-parity-and-canvas-tools.md, Part T, Routes). The router has
// already checked the bearer token and refused encoded separators and NUL in the path parameter. Every handler starts
// with `assertCanvas`, so a page, a whiteboard, another type's item, an item this build doesn't know and a folder that
// is no design are refused before anything past the classification is read.

import type { BoardPatchResponse, BoardReadResponse, RenderChunkResponse } from '../../shared/api.ts';
import { ensureArtifactStore } from '../artifacts/store.ts';
import type { DesignRecord, ServiceContext } from '../context.ts';
import { ApiError, type Router } from '../http.ts';
import { notBuilt } from './whiteboards.ts';

/** A drawings route asked for a page design, a whiteboard or another type's item. */
export const NOT_A_CANVAS_MESSAGE = 'Only a canvas can be drawn on.';

/**
 * The canvas at `slug`. `assertKnownType` checks the slug pattern, keeps the folder inside the designs root and refuses
 * an item this build can't use (409); a missing folder is 404; anything that is not a canvas design is 409.
 */
export const assertCanvas = async (ctx: ServiceContext, slug: string): Promise<DesignRecord> => {
  const item = await ensureArtifactStore(ctx).assertKnownType(slug);
  if (item.as !== 'design') throw new ApiError('conflict', NOT_A_CANVAS_MESSAGE);
  const record = await ctx.store.get(slug);
  if (record.design.kind !== 'canvas') throw new ApiError('conflict', NOT_A_CANVAS_MESSAGE);
  return record;
};

/**
 * Registers:
 * - 'GET /designs/:slug/drawings'
 * - 'GET /designs/:slug/drawings/chunk'
 * - 'POST /designs/:slug/drawings/patch'
 */
export function registerDrawingsRoutes(router: Router, ctx: ServiceContext): void {
  router.on('GET /designs/:slug/drawings', async ({ params }): Promise<BoardReadResponse> => {
    await assertCanvas(ctx, params.slug);
    return notBuilt();
  });

  router.on('GET /designs/:slug/drawings/chunk', async ({ params }): Promise<RenderChunkResponse> => {
    await assertCanvas(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /designs/:slug/drawings/patch', async ({ params }): Promise<BoardPatchResponse> => {
    await assertCanvas(ctx, params.slug);
    return notBuilt();
  });
}
