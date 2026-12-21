// Whiteboard media routes (documentation/specs/phase-4-whiteboard-technical.md §5 rows 4 to 14, AD-11, AD-12). The
// router has already checked the bearer token and refused encoded separators and NUL in every path parameter.
//
// Every handler runs the whiteboard guard first (`assertWhiteboard`: a canvas, a page, another type's item or a board
// this build does not ship is refused before anything is read). Uploads are staged under the board's
// `.chamber/media-staging/` (`:uploadId` by `MEDIA_UPLOAD_ID_PATTERN` before any join); every `rel` is checked by
// `isBoardMediaRel` and resolved with `resolvePlainTarget`. The work is in src/service/whiteboard/media/.

import type { MediaAddResponse, MediaChunkResponse, MediaCleanResponse, MediaCopyResponse, MediaListResponse, MediaPreviewResponse, MediaUploadChunkResponse, MediaUploadStartResponse, OkResponse } from '../../shared/api.ts';
import type { ServiceContext } from '../context.ts';
import type { KnownItem } from '../artifacts/store.ts';
import { ApiError, type Router } from '../http.ts';
import { ensureBoardMedia } from '../whiteboard/media/compose.ts';
import { assertWhiteboard } from './whiteboards.ts';

/**
 * Registers:
 * - 'POST /whiteboards/:slug/media-uploads'
 * - 'PUT /whiteboards/:slug/media-uploads/:uploadId/:index'
 * - 'POST /whiteboards/:slug/media-uploads/:uploadId/finish'
 * - 'DELETE /whiteboards/:slug/media-uploads/:uploadId'
 * - 'GET /whiteboards/:slug/media'
 * - 'GET /whiteboards/:slug/media/list'
 * - 'GET /whiteboards/:slug/media/preview'
 * - 'PUT /whiteboards/:slug/media/poster'
 * - 'POST /whiteboards/:slug/media/clean'
 * - 'POST /whiteboards/:slug/media/clean/undo'
 * - 'POST /whiteboards/:slug/media/copy'
 */
/** The start-up sweep of each composed service (tests wait for it). */
const startupSweeps = new WeakMap<ServiceContext, Promise<void>>();
export const startupSweepOf = (ctx: ServiceContext): Promise<void> => startupSweeps.get(ctx) ?? Promise.resolve();

export function registerWhiteboardMediaRoutes(router: Router, ctx: ServiceContext): void {
  const media = (): ReturnType<typeof ensureBoardMedia> => ensureBoardMedia(ctx);
  // What a stopped service left in staging goes at start, without holding the start up (never awaited here).
  startupSweeps.set(
    ctx,
    media().uploads.sweepAtStart(ctx.settings.root(), async (slug) => (await assertWhiteboard(ctx, slug)).dir),
  );
  /** Every media route starts here: the board check, and uploads idle past their time are dropped. */
  const boardOf = async (slug: string): Promise<KnownItem> => {
    const board = await assertWhiteboard(ctx, slug);
    await media().uploads.expire().catch(() => undefined);
    return board;
  };

  router.on('POST /whiteboards/:slug/media-uploads', async ({ params, body }): Promise<MediaUploadStartResponse> => {
    const board = await boardOf(params.slug);
    return media().uploads.start(board, body);
  });

  router.on('PUT /whiteboards/:slug/media-uploads/:uploadId/:index', async ({ params, body }): Promise<MediaUploadChunkResponse> => {
    const board = await boardOf(params.slug);
    return media().uploads.chunk(board, params.uploadId, params.index, body);
  });

  router.on('POST /whiteboards/:slug/media-uploads/:uploadId/finish', async ({ params }): Promise<MediaAddResponse> => {
    const board = await boardOf(params.slug);
    return media().uploads.finish(board, params.uploadId);
  });

  router.on('DELETE /whiteboards/:slug/media-uploads/:uploadId', async ({ params }): Promise<OkResponse> => {
    const board = await boardOf(params.slug);
    await media().uploads.cancel(board, params.uploadId);
    return { ok: true };
  });

  router.on('GET /whiteboards/:slug/media', async ({ params, query }): Promise<MediaChunkResponse> => {
    const board = await boardOf(params.slug);
    return media().store.read(board, query);
  });

  router.on('GET /whiteboards/:slug/media/list', async ({ params }): Promise<MediaListResponse> => {
    const board = await boardOf(params.slug);
    return media().store.list(board);
  });

  router.on('GET /whiteboards/:slug/media/preview', async ({ params, query }): Promise<MediaPreviewResponse> => {
    const board = await boardOf(params.slug);
    return media().previews.preview(board, query);
  });

  router.on('PUT /whiteboards/:slug/media/poster', async ({ params, body }): Promise<OkResponse> => {
    const board = await boardOf(params.slug);
    return media().previews.poster(board, body);
  });

  router.on('POST /whiteboards/:slug/media/clean', async ({ params, body }): Promise<MediaCleanResponse> => {
    const board = await boardOf(params.slug);
    return media().store.clean(board, body);
  });

  router.on('POST /whiteboards/:slug/media/clean/undo', async ({ params, body }): Promise<OkResponse> => {
    const board = await boardOf(params.slug);
    return media().store.undo(board, body);
  });

  router.on('POST /whiteboards/:slug/media/copy', async ({ params, body }): Promise<MediaCopyResponse> => {
    const board = await boardOf(params.slug);
    const fromSlug = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as { fromSlug?: unknown }).fromSlug : undefined;
    if (typeof fromSlug !== 'string') throw new ApiError('bad-request', 'Say which board the files come from.');
    // The source is a whiteboard under the same root, guarded the same way (a design or another type is refused).
    const from = await assertWhiteboard(ctx, fromSlug);
    const { store, uploads } = media();
    return store.copy(board, from, body, (target) => uploads.stagePath(target));
  });
}
