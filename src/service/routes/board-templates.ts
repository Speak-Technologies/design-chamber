// Board template routes (documentation/specs/phase-4-whiteboard-technical.md §5 rows 15 to 17, AD-22). Root routes
// with no item (contract §A.11 item 8). The router has already checked the bearer token and refused encoded
// separators and NUL in `:templateId`.
//
// W-T0 stubs: each answers "Not built yet." until W6 replaces it (templates stored under
// `<root>/.chamber/board-templates/<id>.json`, the fragment validated with `parseFragment`). Nothing is read or written.

import type { BoardTemplatesResponse, BoardTemplateView, OkResponse } from '../../shared/api.ts';
import type { ServiceContext } from '../context.ts';
import type { Router } from '../http.ts';
import { notBuilt } from './whiteboards.ts';

/**
 * Registers:
 * - 'GET /board-templates'
 * - 'POST /board-templates'
 * - 'DELETE /board-templates/:templateId'
 */
export function registerBoardTemplatesRoutes(router: Router, _ctx: ServiceContext): void {
  router.on('GET /board-templates', async (): Promise<BoardTemplatesResponse> => notBuilt());
  router.on('POST /board-templates', async (): Promise<BoardTemplateView> => notBuilt());
  router.on('DELETE /board-templates/:templateId', async (): Promise<OkResponse> => notBuilt());
}
