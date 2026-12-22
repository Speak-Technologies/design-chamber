// Whiteboard routes (documentation/specs/phase-4-whiteboard-technical.md §5 rows 1 to 3 and 22 to 24). The router
// has already checked the bearer token and refused encoded separators and NUL in every path parameter.
//
// Every handler starts with the whiteboard guard (`assertWhiteboard`: the slug pattern and containment, the folder's
// classification, `assertKnownType`, then the type), so a page, a canvas, another type's item and a whiteboard in a
// build that does not ship the type are refused before anything past the classification is read.
//
// Built (WP-W1-B): the board read, its chunks and the patch (src/service/whiteboard/board-store.ts: bounded reads,
// no link followed, version first, compare-and-swap on the base hash). Still "Not built yet.": the embed routes (W8).

import type { BoardPatchResponse, BoardReadResponse, OkResponse, RenderChunkResponse, RenderMeta } from '../../shared/api.ts';
import { SHA256_PATTERN } from '../../shared/limits.ts';
import { ensureArtifactStore, readArtifactState, typedCommentsOf, type KnownItem } from '../artifacts/store.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError, type Router } from '../http.ts';
import { ensureBoardStore } from '../whiteboard/board-store.ts';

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
 * For a route that serves designs and boards alike (`POST /designs/:slug/prompt`, the hand-changes clear): the
 * whiteboard at `slug`, or null for a design or another type's item. Null too when no folder is there or the name
 * is not a slug, so the caller's own path answers with its own sentence. An item this build can't use (a whiteboard
 * while the type is not shipped, an unreadable artifact.json) is refused here with its 409: it is never a design.
 */
export const whiteboardOrNull = async (ctx: ServiceContext, slug: string): Promise<KnownItem | null> => {
  try {
    const item = await ensureArtifactStore(ctx).assertKnownType(slug);
    return item.as === 'artifact' && item.type === 'whiteboard' ? item : null;
  } catch (error) {
    if (error instanceof ApiError && (error.code === 'not-found' || error.code === 'bad-slug')) return null;
    throw error;
  }
};

/** The `key` and `n` of a chunk request, for a board and for a canvas's drawings. */
export const chunkQuery = (query: URLSearchParams): { key: string; n: number } => {
  const key = query.get('key') ?? '';
  if (!SHA256_PATTERN.test(key)) throw new ApiError('bad-request', 'That is not a board key.');
  const rawN = query.get('n') ?? '';
  if (!/^[0-9]{1,9}$/.test(rawN)) throw new ApiError('bad-request', 'That is not a chunk number.');
  return { key, n: Number(rawN) };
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
  router.on('GET /whiteboards/:slug/board', async ({ params, query }): Promise<BoardReadResponse> => {
    const board = await assertWhiteboard(ctx, params.slug);
    const fallback = query.get('fallback');
    if (fallback !== null && fallback !== 'last-good') throw new ApiError('bad-request', 'The fallback can only be "last-good".');
    const read = await ensureBoardStore(ctx).read(board, { lastGood: fallback === 'last-good' });
    // The comments (AD-20) live in the service's own state, whatever board.json holds: read bounded, never through a link.
    const state = await readArtifactState(board.dir);
    return { ...read, comments: typedCommentsOf(board.adapter, state?.comments ?? []) };
  });

  router.on('GET /whiteboards/:slug/board/chunk', async ({ params, query }): Promise<RenderChunkResponse> => {
    // The slug is guarded even though the key names the text: one board's chunk is never read through another's route.
    const board = await assertWhiteboard(ctx, params.slug);
    const { key, n } = chunkQuery(query);
    return ensureBoardStore(ctx).chunk(board, key, n);
  });

  router.on('POST /whiteboards/:slug/board/patch', async ({ params, body }): Promise<BoardPatchResponse> => {
    const board = await assertWhiteboard(ctx, params.slug);
    return ensureBoardStore(ctx).patch(board, body);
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
