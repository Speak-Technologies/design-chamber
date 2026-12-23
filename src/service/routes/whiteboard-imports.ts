// Board ZIP import routes (documentation/specs/phase-4-whiteboard-technical.md §5 rows 18 to 21, AD-22). Root routes
// with no item (contract §A.11 item 8). The router has already checked the bearer token and refused encoded
// separators and NUL in `:uploadId` and `:index`.
//
// W-T0 stubs: each answers "Not built yet." until W6 replaces it (a disk-backed upload, `:uploadId` by
// `MEDIA_UPLOAD_ID_PATTERN`, the bounded ZIP reader, staging under `<root>/.chamber/import-<rand>/`, the
// `board-import` job). Nothing is read or written.

import type { ExportJobResponse, MediaUploadChunkResponse, MediaUploadStartResponse, OkResponse } from '../../shared/api.ts';
import type { ServiceContext } from '../context.ts';
import type { Router } from '../http.ts';
import { notBuilt } from './whiteboards.ts';

/**
 * Registers:
 * - 'POST /whiteboard-imports'
 * - 'PUT /whiteboard-imports/:uploadId/:index'
 * - 'POST /whiteboard-imports/:uploadId/finish'
 * - 'DELETE /whiteboard-imports/:uploadId'
 */
export function registerWhiteboardImportsRoutes(router: Router, _ctx: ServiceContext): void {
  router.on('POST /whiteboard-imports', async (): Promise<MediaUploadStartResponse> => notBuilt());
  router.on('PUT /whiteboard-imports/:uploadId/:index', async (): Promise<MediaUploadChunkResponse> => notBuilt());
  router.on('POST /whiteboard-imports/:uploadId/finish', async (): Promise<ExportJobResponse> => notBuilt());
  router.on('DELETE /whiteboard-imports/:uploadId', async (): Promise<OkResponse> => notBuilt());
}
