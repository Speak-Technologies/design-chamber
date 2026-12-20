// Whiteboard routes (documentation/specs/phase-4-whiteboard-technical.md §5 rows 1 to 3 and 22 to 24). The router
// has already checked the bearer token and refused encoded separators and NUL in every path parameter.
//
// W-T0 stubs: each handler runs the whiteboard guard (`assertWhiteboard`: the slug pattern and containment, the
// folder's classification, `assertKnownType`, then the type) and answers "Not built yet." until its slice
// replaces it: WP-W1-B the board read, chunk and patch; W8 the embed routes. Nothing past the classification is
// read and nothing is written.

import type { BoardPatchResponse, BoardReadResponse, OkResponse, RenderChunkResponse, RenderMeta } from '../../shared/api.ts';
import { ensureArtifactStore, type KnownItem } from '../artifacts/store.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError, type Router } from '../http.ts';

/** The sentence of a stub route; the same words every Phase 4 stub answers. */
export const NOT_BUILT_YET = 'Not built yet.';

/** A route whose slice has not landed: 500 `internal`, after the guard. */
export const notBuilt = (): never => {
  throw new ApiError('internal', NOT_BUILT_YET);
};

/** A whiteboard route asked for a page, a canvas or another type's item. */
export const NOT_A_WHITEBOARD_MESSAGE = "That item isn't a whiteboard.";

/**
 * Every `/whiteboards/:slug/...` route starts here (WB §5): `locate` checks the slug pattern and keeps it inside the
 * designs root; a folder that is no item is 404, an unknown or unreadable item (a whiteboard included, while the type
 * is not shipped in this build) 409 with its sentence, and a known item of another type, or a design, 409.
 */
export const assertWhiteboard = async (ctx: ServiceContext, slug: string): Promise<KnownItem> => {
  const item = await ensureArtifactStore(ctx).assertKnownType(slug);
  if (item.as !== 'artifact' || item.type !== 'whiteboard') throw new ApiError('conflict', NOT_A_WHITEBOARD_MESSAGE);
  return item;
};

/**
 * Registers:
 * - 'GET /whiteboards/:slug/board'
 * - 'GET /whiteboards/:slug/board/chunk'
 * - 'POST /whiteboards/:slug/board/patch'
 * - 'GET /whiteboards/:slug/embed'
 * - 'GET /whiteboards/:slug/embed/chunk'
 * - 'POST /whiteboards/:slug/embed/snapshot'
 */
export function registerWhiteboardsRoutes(router: Router, ctx: ServiceContext): void {
  router.on('GET /whiteboards/:slug/board', async ({ params }): Promise<BoardReadResponse> => {
    await assertWhiteboard(ctx, params.slug);
    return notBuilt();
  });

  router.on('GET /whiteboards/:slug/board/chunk', async ({ params }): Promise<RenderChunkResponse> => {
    await assertWhiteboard(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /whiteboards/:slug/board/patch', async ({ params }): Promise<BoardPatchResponse> => {
    await assertWhiteboard(ctx, params.slug);
    return notBuilt();
  });

  // W8, agent embeds: they stay unbuilt until the §15 check (owner decision Q-W2).
  router.on('GET /whiteboards/:slug/embed', async ({ params }): Promise<RenderMeta> => {
    await assertWhiteboard(ctx, params.slug);
    return notBuilt();
  });

  router.on('GET /whiteboards/:slug/embed/chunk', async ({ params }): Promise<RenderChunkResponse> => {
    await assertWhiteboard(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /whiteboards/:slug/embed/snapshot', async ({ params }): Promise<OkResponse> => {
    await assertWhiteboard(ctx, params.slug);
    return notBuilt();
  });
}
