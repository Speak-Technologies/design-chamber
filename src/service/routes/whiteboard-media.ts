// Whiteboard media routes (documentation/specs/phase-4-whiteboard-technical.md §5 rows 4 to 14, AD-11, AD-12). The
// router has already checked the bearer token and refused encoded separators and NUL in every path parameter.
//
// W-T0 stubs: each handler runs the whiteboard guard and answers "Not built yet." until W2 replaces it (uploads
// staged under `.chamber/media-staging/`, `:uploadId` by `MEDIA_UPLOAD_ID_PATTERN`, every `rel` by `isSafeRel` and
// `resolvePlainTarget`). Nothing past the classification is read and nothing is written.

import type { MediaAddResponse, MediaChunkResponse, MediaCleanResponse, MediaCopyResponse, MediaListResponse, MediaPreviewResponse, MediaUploadChunkResponse, MediaUploadStartResponse, OkResponse } from '../../shared/api.ts';
import type { ServiceContext } from '../context.ts';
import type { Router } from '../http.ts';
import { assertWhiteboard, notBuilt } from './whiteboards.ts';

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
export function registerWhiteboardMediaRoutes(router: Router, ctx: ServiceContext): void {
  router.on('POST /whiteboards/:slug/media-uploads', async ({ params }): Promise<MediaUploadStartResponse> => {
    await assertWhiteboard(ctx, params.slug);
    return notBuilt();
  });

  router.on('PUT /whiteboards/:slug/media-uploads/:uploadId/:index', async ({ params }): Promise<MediaUploadChunkResponse> => {
    await assertWhiteboard(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /whiteboards/:slug/media-uploads/:uploadId/finish', async ({ params }): Promise<MediaAddResponse> => {
    await assertWhiteboard(ctx, params.slug);
    return notBuilt();
  });

  router.on('DELETE /whiteboards/:slug/media-uploads/:uploadId', async ({ params }): Promise<OkResponse> => {
    await assertWhiteboard(ctx, params.slug);
    return notBuilt();
  });

  router.on('GET /whiteboards/:slug/media', async ({ params }): Promise<MediaChunkResponse> => {
    await assertWhiteboard(ctx, params.slug);
    return notBuilt();
  });

  router.on('GET /whiteboards/:slug/media/list', async ({ params }): Promise<MediaListResponse> => {
    await assertWhiteboard(ctx, params.slug);
    return notBuilt();
  });

  router.on('GET /whiteboards/:slug/media/preview', async ({ params }): Promise<MediaPreviewResponse> => {
    await assertWhiteboard(ctx, params.slug);
    return notBuilt();
  });

  router.on('PUT /whiteboards/:slug/media/poster', async ({ params }): Promise<OkResponse> => {
    await assertWhiteboard(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /whiteboards/:slug/media/clean', async ({ params }): Promise<MediaCleanResponse> => {
    await assertWhiteboard(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /whiteboards/:slug/media/clean/undo', async ({ params }): Promise<OkResponse> => {
    await assertWhiteboard(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /whiteboards/:slug/media/copy', async ({ params }): Promise<MediaCopyResponse> => {
    await assertWhiteboard(ctx, params.slug);
    return notBuilt();
  });
}
