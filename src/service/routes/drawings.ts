// The canvas's own drawings (documentation/specs/rail-parity-and-canvas-tools.md, Part T, Routes). The router has
// already checked the bearer token and refused encoded separators and NUL in the path parameter. Every handler starts
// with `assertCanvas`, so a page, a whiteboard, another type's item, an item this build doesn't know and a folder that
// is no design are refused before anything past the classification is read.

import type { BoardPatchResponse, BoardReadResponse, RenderChunkResponse } from '../../shared/api.ts';
import { ensureArtifactStore } from '../artifacts/store.ts';
import type { ServiceContext } from '../context.ts';
import { ensureDrawingsStore } from '../drawings/store.ts';
import { drawingsChunkAt, readDrawingsAt } from '../drawings/version.ts';
import { ApiError, type Router } from '../http.ts';
import type { BoardTarget } from '../whiteboard/board-store.ts';
import { chunkQuery } from './whiteboards.ts';

/** A drawings route asked for a page design, a whiteboard or another type's item. */
export const NOT_A_CANVAS_MESSAGE = 'Only a canvas can be drawn on.';

/**
 * The canvas at `slug`. `assertKnownType` checks the slug pattern, keeps the folder inside the designs root and refuses
 * an item this build can't use (409); a missing folder is 404; anything that is not a canvas design is 409.
 */
export const assertCanvas = async (ctx: ServiceContext, slug: string): Promise<BoardTarget> => {
  const item = await ensureArtifactStore(ctx).assertKnownType(slug);
  if (item.as !== 'design') throw new ApiError('conflict', NOT_A_CANVAS_MESSAGE);
  const record = await ctx.store.get(slug);
  if (record.design.kind !== 'canvas') throw new ApiError('conflict', NOT_A_CANVAS_MESSAGE);
  return { slug, dir: record.path };
};

/**
 * Registers:
 * - 'GET /designs/:slug/drawings'
 * - 'GET /designs/:slug/drawings/chunk'
 * - 'POST /designs/:slug/drawings/patch'
 */
export function registerDrawingsRoutes(router: Router, ctx: ServiceContext): void {
  router.on('GET /designs/:slug/drawings', async ({ params, query }): Promise<BoardReadResponse> => {
    const canvas = await assertCanvas(ctx, params.slug);
    const fallback = query.get('fallback');
    if (fallback !== null && fallback !== 'last-good') throw new ApiError('bad-request', 'The fallback can only be "last-good".');
    const version = query.get('version');
    if (version !== null) return readDrawingsAt(ctx, canvas.slug, version);
    // Pins on a canvas are the design's own comments, never part of this answer.
    return { ...(await ensureDrawingsStore(ctx).read(canvas, { lastGood: fallback === 'last-good' })), comments: [] };
  });

  router.on('GET /designs/:slug/drawings/chunk', async ({ params, query }): Promise<RenderChunkResponse> => {
    const canvas = await assertCanvas(ctx, params.slug);
    const { key, n } = chunkQuery(query);
    const version = query.get('version');
    return version === null ? ensureDrawingsStore(ctx).chunk(canvas, key, n) : drawingsChunkAt(ctx, canvas.slug, version, key, n);
  });

  router.on('POST /designs/:slug/drawings/patch', async ({ params, body }): Promise<BoardPatchResponse> => {
    const canvas = await assertCanvas(ctx, params.slug);
    return ensureDrawingsStore(ctx).patch(canvas, body);
  });
}
